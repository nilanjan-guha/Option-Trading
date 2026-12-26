/**
 * Durable SQLite Workforce Job Queue with Dependencies, Checkpoints,
 * 3-Level Pause/Stop Controls, Leases & Crash Recovery
 * (src/workforce/task_dispatcher.js)
 */

import { getRoleById, updateAgentState, AGENT_STATES } from "./agent_registry.js";
import { emitWorkforceEvent } from "./event_bus.js";
import { abortActiveJob, isExecutionPausedFor } from "./workforce_controls.js";
import { getWorkforceDb } from "./workforce_db.js";

export const JOB_STATES = {
  IDLE: "IDLE",
  PENDING: "PENDING",
  QUEUED: "QUEUED",
  RUNNING: "RUNNING",
  PAUSING: "PAUSING",
  PAUSED: "PAUSED",
  WAITING_DEPS: "WAITING_DEPS",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
  BLOCKED: "BLOCKED",
  CANCELLED: "CANCELLED",
};

const _memFallbackJobs = [];
let _memSeq = 1;

function nextJobId(db) {
  if (db) {
    const row = db.prepare("SELECT value FROM wf_meta WHERE key = 'next_job_seq'").get();
    const seq = row ? Number(row.value) : 1;
    db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES ('next_job_seq', ?)").run(String(seq + 1));
    return `JOB-${String(seq).padStart(4, "0")}`;
  }
  return `JOB-${String(_memSeq++).padStart(4, "0")}`;
}

function hydrateJob(row) {
  if (!row) return null;
  let payload = {};
  let dependsOn = [];
  let output = null;
  let pausedCheckpoint = null;
  try { payload = JSON.parse(row.payload_json || "{}"); } catch { payload = {}; }
  try { dependsOn = JSON.parse(row.depends_on_json || "[]"); } catch { dependsOn = []; }
  try { output = row.output_json ? JSON.parse(row.output_json) : null; } catch { output = null; }
  try { pausedCheckpoint = row.paused_checkpoint_json ? JSON.parse(row.paused_checkpoint_json) : null; } catch { pausedCheckpoint = null; }
  return {
    jobId: row.job_id,
    workflow: row.workflow,
    roleId: row.role_id,
    title: row.title,
    payload,
    dependsOn,
    priority: row.priority,
    status: row.status,
    attempts: row.attempts,
    maxRetries: row.max_retries,
    leaseUntil: row.lease_until || 0,
    resultSummary: row.result_summary,
    output,
    error: row.error,
    providerUsed: row.provider_used || null,
    conversationId: row.conversation_id || null,
    assignedByRoleId: row.assigned_by_role_id || "CHIEF_ORCHESTRATOR",
    pausedCheckpoint,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function enqueueWorkforceJob({
  workflow = "GENERAL",
  roleId,
  title,
  payload = {},
  dependsOn = [],
  priority = 5,
  maxRetries = 1,
  conversationId = null,
  assignedByRoleId = "CHIEF_ORCHESTRATOR",
  startPaused = false,
}) {
  const now = new Date().toISOString();
  const db = getWorkforceDb();
  const jobId = nextJobId(db);
  const deps = Array.isArray(dependsOn) ? dependsOn.filter(Boolean) : [];
  const initStatus = startPaused ? JOB_STATES.PAUSED : JOB_STATES.QUEUED;
  const convId = conversationId || `CONV-${workflow}-${jobId}`;

  if (db) {
    db.prepare(`
      INSERT INTO wf_jobs (
        job_id, workflow, role_id, title, payload_json, depends_on_json, priority, status,
        attempts, max_retries, lease_until, conversation_id, assigned_by_role_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?)
    `).run(
      jobId, workflow, roleId, String(title || workflow), JSON.stringify(payload || {}), JSON.stringify(deps),
      Number(priority || 5), initStatus, Math.max(0, Number(maxRetries || 0)), convId, assignedByRoleId, now, now
    );
  } else {
    _memFallbackJobs.unshift({
      jobId, workflow, roleId, title: String(title || workflow), payload, dependsOn: deps, priority: Number(priority || 5),
      status: initStatus, attempts: 0, maxRetries, leaseUntil: 0, resultSummary: null, output: null, error: null,
      providerUsed: null, conversationId: convId, assignedByRoleId, pausedCheckpoint: null, createdAt: now, updatedAt: now,
    });
  }

  emitWorkforceEvent({
    roleId,
    event: "JOB_ASSIGNED",
    status: initStatus === JOB_STATES.PAUSED ? AGENT_STATES.PAUSED : AGENT_STATES.PENDING,
    taskId: jobId,
    message: `Assigned ${jobId} (by ${assignedByRoleId}): ${title}${deps.length ? ` [waits: ${deps.join(", ")}]` : ""}`,
  });
  return getWorkforceJob(jobId);
}

export function getWorkforceJob(jobId) {
  const db = getWorkforceDb();
  if (db) {
    return hydrateJob(db.prepare("SELECT * FROM wf_jobs WHERE job_id = ?").get(jobId));
  }
  return _memFallbackJobs.find((j) => j.jobId === jobId) || null;
}

export function getDependencyOutputs(dependsOn = []) {
  const outputs = {};
  for (const depId of dependsOn || []) {
    const dep = getWorkforceJob(depId);
    if (dep) outputs[depId] = { roleId: dep.roleId, status: dep.status, summary: dep.resultSummary, output: dep.output };
  }
  return outputs;
}

export function saveJobCheckpoint(jobId, checkpoint = {}) {
  const db = getWorkforceDb();
  const now = new Date().toISOString();
  const cpJson = JSON.stringify({ ...checkpoint, savedAt: now });
  if (db) {
    db.prepare("UPDATE wf_jobs SET paused_checkpoint_json = ?, updated_at = ? WHERE job_id = ?").run(cpJson, now, jobId);
    return getWorkforceJob(jobId);
  }
  const j = _memFallbackJobs.find((x) => x.jobId === jobId);
  if (j) { j.pausedCheckpoint = { ...checkpoint, savedAt: now }; j.updatedAt = now; }
  return j || null;
}

export function claimNextQueuedJob({ leaseMs = 90_000, ignorePauseControls = false } = {}) {
  if (!ignorePauseControls) {
    const g = isExecutionPausedFor(null, null);
    if (g.paused) return null;
  }

  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const db = getWorkforceDb();
  const all = listWorkforceJobs(100);
  const byId = new Map(all.map((j) => [j.jobId, j]));

  // Auto-block queued/pending jobs whose upstream dependency terminally failed/blocked/cancelled
  for (const j of all) {
    if (![JOB_STATES.QUEUED, JOB_STATES.PENDING].includes(j.status) || !j.dependsOn?.length) continue;
    const badDep = j.dependsOn.find((depId) => {
      const d = byId.get(depId);
      return d && [JOB_STATES.FAILED, JOB_STATES.BLOCKED, JOB_STATES.CANCELLED].includes(d.status);
    });
    if (badDep) {
      finishWorkforceJob(j.jobId, { ok: false, blocked: true, error: `Upstream dependency ${badDep} is ${byId.get(badDep)?.status}` });
    }
  }

  const ready = all
    .filter((j) => {
      if (![JOB_STATES.QUEUED, JOB_STATES.PENDING].includes(j.status)) return false;
      if (!ignorePauseControls) {
        const role = getRoleById(j.roleId);
        if (isExecutionPausedFor(j.roleId, role?.department || null).paused) return false;
      }
      if (!j.dependsOn?.length) return true;
      return j.dependsOn.every((depId) => byId.get(depId)?.status === JOB_STATES.COMPLETED);
    })
    .sort((a, b) => a.priority - b.priority || Date.parse(a.createdAt) - Date.parse(b.createdAt));

  if (!ready.length) return null;
  const chosen = ready[0];
  if (db) {
    db.prepare(`
      UPDATE wf_jobs SET status = ?, attempts = attempts + 1, lease_until = ?, updated_at = ?
      WHERE job_id = ? AND status IN ('QUEUED', 'PENDING')
    `).run(JOB_STATES.RUNNING, nowMs + leaseMs, now, chosen.jobId);
    return getWorkforceJob(chosen.jobId);
  }
  chosen.status = JOB_STATES.RUNNING;
  chosen.attempts += 1;
  chosen.leaseUntil = nowMs + leaseMs;
  chosen.updatedAt = now;
  return chosen;
}

export function finishWorkforceJob(jobId, { ok = true, resultSummary = "", output = null, providerUsed = null, error = null, blocked = false } = {}) {
  const job = getWorkforceJob(jobId);
  if (!job) return null;
  const now = new Date().toISOString();
  let nextStatus = JOB_STATES.FAILED;
  if (ok) nextStatus = JOB_STATES.COMPLETED;
  else if (blocked) nextStatus = JOB_STATES.BLOCKED;
  else if (job.attempts <= job.maxRetries) nextStatus = JOB_STATES.QUEUED;

  const db = getWorkforceDb();
  if (db) {
    db.prepare(`
      UPDATE wf_jobs
      SET status = ?, result_summary = ?, output_json = ?, provider_used = ?, error = ?, lease_until = 0, updated_at = ?
      WHERE job_id = ?
    `).run(
      nextStatus,
      ok ? String(resultSummary || "Completed").slice(0, 500) : job.resultSummary,
      output != null ? JSON.stringify(output) : job.output ? JSON.stringify(job.output) : null,
      providerUsed || job.providerUsed || null,
      ok ? null : String(error || "Failed").slice(0, 400),
      now,
      jobId
    );
    return getWorkforceJob(jobId);
  }
  job.status = nextStatus;
  if (ok) {
    job.resultSummary = String(resultSummary || "Completed").slice(0, 500);
    job.error = null;
  } else {
    job.error = String(error || "Failed").slice(0, 400);
  }
  if (output != null) job.output = output;
  if (providerUsed) job.providerUsed = providerUsed;
  job.leaseUntil = 0;
  job.updatedAt = now;
  return job;
}

export function pauseWorkforceJob(jobId, checkpoint = null) {
  const job = getWorkforceJob(jobId);
  if (!job) return { ok: false, error: "Job not found" };
  if ([JOB_STATES.COMPLETED, JOB_STATES.CANCELLED, JOB_STATES.FAILED].includes(job.status)) {
    return { ok: false, error: `Cannot pause job in terminal state ${job.status}` };
  }
  const interrupted = abortActiveJob(jobId, `Paused ${jobId} by operator`);
  const nextStatus = JOB_STATES.PAUSED;
  const db = getWorkforceDb();
  const now = new Date().toISOString();
  const cpJson = checkpoint ? JSON.stringify({ ...checkpoint, savedAt: now }) : (job.pausedCheckpoint ? JSON.stringify(job.pausedCheckpoint) : null);
  if (db) {
    db.prepare("UPDATE wf_jobs SET status = ?, lease_until = 0, paused_checkpoint_json = ?, updated_at = ? WHERE job_id = ?").run(nextStatus, cpJson, now, jobId);
  } else {
    job.status = nextStatus;
    job.leaseUntil = 0;
    if (checkpoint) job.pausedCheckpoint = { ...checkpoint, savedAt: now };
    job.updatedAt = now;
  }
  updateAgentState(job.roleId, { status: AGENT_STATES.PAUSED, currentTaskId: jobId, lastAction: `Paused ${jobId} at checkpoint` });
  emitWorkforceEvent({ roleId: job.roleId, event: "JOB_PAUSED", status: AGENT_STATES.PAUSED, taskId: jobId, message: `Paused ${jobId}${interrupted ? " (in-flight aborted safely)" : ""}` });
  return { ok: true, interrupted, job: getWorkforceJob(jobId) };
}

export function resumeWorkforceJob(jobId) {
  const job = getWorkforceJob(jobId);
  if (!job) return { ok: false, error: "Job not found" };
  if (![JOB_STATES.PAUSED, JOB_STATES.BLOCKED, JOB_STATES.PAUSING].includes(job.status)) {
    return { ok: false, error: `Job ${jobId} is ${job.status}, not paused/blocked` };
  }
  const db = getWorkforceDb();
  const now = new Date().toISOString();
  if (db) {
    db.prepare("UPDATE wf_jobs SET status = ?, lease_until = 0, error = NULL, updated_at = ? WHERE job_id = ?").run(JOB_STATES.QUEUED, now, jobId);
  } else {
    job.status = JOB_STATES.QUEUED;
    job.error = null;
    job.leaseUntil = 0;
    job.updatedAt = now;
  }
  updateAgentState(job.roleId, { status: AGENT_STATES.PENDING, currentTaskId: jobId, lastAction: `Resumed ${jobId} from checkpoint` });
  emitWorkforceEvent({ roleId: job.roleId, event: "JOB_RESUMED", status: AGENT_STATES.PENDING, taskId: jobId, message: `Resumed ${jobId} from checkpoint` });
  return { ok: true, job: getWorkforceJob(jobId) };
}

export function cancelWorkforceJob(jobId) {
  const job = getWorkforceJob(jobId);
  if (!job) return { ok: false, error: "Job not found" };
  if ([JOB_STATES.COMPLETED, JOB_STATES.CANCELLED].includes(job.status)) {
    return { ok: false, error: `Job ${jobId} already in terminal state ${job.status}` };
  }
  const interrupted = abortActiveJob(jobId, `Cancelled ${jobId} by operator`);
  const db = getWorkforceDb();
  const now = new Date().toISOString();
  if (db) {
    db.prepare("UPDATE wf_jobs SET status = ?, lease_until = 0, error = 'Cancelled by operator', updated_at = ? WHERE job_id = ?").run(JOB_STATES.CANCELLED, now, jobId);
  } else {
    job.status = JOB_STATES.CANCELLED;
    job.leaseUntil = 0;
    job.error = "Cancelled by operator";
    job.updatedAt = now;
  }
  updateAgentState(job.roleId, { status: AGENT_STATES.IDLE, currentTaskId: null, lastAction: `Cancelled ${jobId}` });
  emitWorkforceEvent({ roleId: job.roleId, event: "JOB_CANCELLED", status: AGENT_STATES.CANCELLED, taskId: jobId, message: `Cancelled ${jobId}${interrupted ? " (aborted active call)" : ""}` });
  return { ok: true, interrupted, job: getWorkforceJob(jobId) };
}

export function retryWorkforceJob(jobId) {
  const job = getWorkforceJob(jobId);
  if (!job) return { ok: false, error: "Job not found" };
  const db = getWorkforceDb();
  const now = new Date().toISOString();
  if (db) {
    db.prepare("UPDATE wf_jobs SET status = ?, attempts = 0, error = NULL, lease_until = 0, updated_at = ? WHERE job_id = ?").run(JOB_STATES.QUEUED, now, jobId);
  } else {
    job.status = JOB_STATES.QUEUED;
    job.attempts = 0;
    job.error = null;
    job.leaseUntil = 0;
    job.updatedAt = now;
  }
  emitWorkforceEvent({ roleId: job.roleId, event: "JOB_RECOVERED", status: AGENT_STATES.PENDING, taskId: jobId, message: `Re-queued ${jobId} for retry` });
  return { ok: true, job: getWorkforceJob(jobId) };
}

export function stopEmployeeActiveJobs(roleId, reason = "Stopped by operator") {
  const jobs = listWorkforceJobs(120).filter((j) => j.roleId === roleId && [JOB_STATES.RUNNING, JOB_STATES.QUEUED, JOB_STATES.PENDING, JOB_STATES.PAUSED].includes(j.status));
  const cancelled = [];
  for (const j of jobs) {
    const out = cancelWorkforceJob(j.jobId);
    if (out.ok) cancelled.push(j.jobId);
  }
  updateAgentState(roleId, { status: AGENT_STATES.IDLE, currentTaskId: null, lastAction: reason });
  return { ok: true, cancelled };
}

/**
 * Crash recovery: reset interrupted RUNNING jobs (or expired leases) safely on startup.
 */
export function recoverInterruptedWorkforceJobs() {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const recovered = [];
  const all = listWorkforceJobs(120);
  for (const j of all) {
    if (j.status === JOB_STATES.RUNNING && (!j.leaseUntil || j.leaseUntil < nowMs)) {
      const nextStatus = j.attempts <= j.maxRetries ? JOB_STATES.QUEUED : JOB_STATES.BLOCKED;
      const db = getWorkforceDb();
      if (db) {
        db.prepare("UPDATE wf_jobs SET status = ?, lease_until = 0, error = ?, updated_at = ? WHERE job_id = ?")
          .run(nextStatus, "Recovered after restart/lease expiry", now, j.jobId);
      } else {
        j.status = nextStatus;
        j.leaseUntil = 0;
        j.error = "Recovered after restart/lease expiry";
      }
      emitWorkforceEvent({ roleId: j.roleId, event: "JOB_RECOVERED", status: nextStatus === JOB_STATES.QUEUED ? AGENT_STATES.PENDING : AGENT_STATES.BLOCKED, taskId: j.jobId, message: `Recovered interrupted ${j.jobId} -> ${nextStatus}` });
      recovered.push(j.jobId);
    }
  }
  return recovered;
}

export function listWorkforceJobs(limit = 50) {
  const maxN = Math.min(180, Math.max(1, Number(limit || 50)));
  const db = getWorkforceDb();
  if (db) {
    return db.prepare("SELECT * FROM wf_jobs ORDER BY created_at DESC LIMIT ?").all(maxN).map(hydrateJob);
  }
  return _memFallbackJobs.slice(0, maxN);
}
