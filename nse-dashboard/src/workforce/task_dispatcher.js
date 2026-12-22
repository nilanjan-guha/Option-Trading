/**
 * Durable SQLite Workforce Job Queue with Dependencies, Leases & Crash Recovery
 * (src/workforce/task_dispatcher.js)
 */

import { emitWorkforceEvent } from "./event_bus.js";
import { getWorkforceDb } from "./workforce_db.js";

export const JOB_STATES = {
  QUEUED: "QUEUED",
  RUNNING: "RUNNING",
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
  try { payload = JSON.parse(row.payload_json || "{}"); } catch { payload = {}; }
  try { dependsOn = JSON.parse(row.depends_on_json || "[]"); } catch { dependsOn = []; }
  try { output = row.output_json ? JSON.parse(row.output_json) : null; } catch { output = null; }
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
}) {
  const now = new Date().toISOString();
  const db = getWorkforceDb();
  const jobId = nextJobId(db);
  const deps = Array.isArray(dependsOn) ? dependsOn.filter(Boolean) : [];
  const initStatus = JOB_STATES.QUEUED;

  if (db) {
    db.prepare(`
      INSERT INTO wf_jobs (job_id, workflow, role_id, title, payload_json, depends_on_json, priority, status, attempts, max_retries, lease_until, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)
    `).run(jobId, workflow, roleId, String(title || workflow), JSON.stringify(payload || {}), JSON.stringify(deps), Number(priority || 5), initStatus, Math.max(0, Number(maxRetries || 0)), now, now);
  } else {
    _memFallbackJobs.unshift({
      jobId, workflow, roleId, title: String(title || workflow), payload, dependsOn: deps, priority: Number(priority || 5), status: initStatus, attempts: 0, maxRetries, leaseUntil: 0, resultSummary: null, output: null, error: null, providerUsed: null, createdAt: now, updatedAt: now,
    });
  }

  emitWorkforceEvent({ roleId, event: "JOB_ASSIGNED", status: "IDLE", taskId: jobId, message: `Assigned ${jobId}: ${title}${deps.length ? ` (waits on ${deps.join(", ")})` : ""}` });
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

export function claimNextQueuedJob({ leaseMs = 90_000 } = {}) {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const db = getWorkforceDb();
  const all = listWorkforceJobs(80);
  const byId = new Map(all.map((j) => [j.jobId, j]));

  const ready = all
    .filter((j) => {
      if (j.status !== JOB_STATES.QUEUED) return false;
      if (!j.dependsOn?.length) return true;
      // Block if any dependency failed/blocked/cancelled; wait while pending/running
      return j.dependsOn.every((depId) => byId.get(depId)?.status === JOB_STATES.COMPLETED);
    })
    .sort((a, b) => a.priority - b.priority || Date.parse(a.createdAt) - Date.parse(b.createdAt));

  // Auto-block queued jobs whose upstream dependency terminally failed/blocked/cancelled
  for (const j of all) {
    if (j.status !== JOB_STATES.QUEUED || !j.dependsOn?.length) continue;
    const badDep = j.dependsOn.find((depId) => {
      const d = byId.get(depId);
      return d && [JOB_STATES.FAILED, JOB_STATES.BLOCKED, JOB_STATES.CANCELLED].includes(d.status);
    });
    if (badDep) {
      finishWorkforceJob(j.jobId, { ok: false, blocked: true, error: `Upstream dependency ${badDep} is ${byId.get(badDep)?.status}` });
    }
  }

  if (!ready.length) return null;
  const chosen = ready[0];
  if (db) {
    db.prepare(`
      UPDATE wf_jobs SET status = ?, attempts = attempts + 1, lease_until = ?, updated_at = ?
      WHERE job_id = ? AND status = ?
    `).run(JOB_STATES.RUNNING, nowMs + leaseMs, now, chosen.jobId, JOB_STATES.QUEUED);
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

export function cancelWorkforceJob(jobId) {
  const job = getWorkforceJob(jobId);
  if (!job) return { ok: false, error: "Job not found" };
  if ([JOB_STATES.COMPLETED, JOB_STATES.CANCELLED].includes(job.status)) {
    return { ok: false, error: `Job ${jobId} already in terminal state ${job.status}` };
  }
  const db = getWorkforceDb();
  const now = new Date().toISOString();
  if (db) {
    db.prepare("UPDATE wf_jobs SET status = ?, lease_until = 0, updated_at = ? WHERE job_id = ?").run(JOB_STATES.CANCELLED, now, jobId);
  } else {
    job.status = JOB_STATES.CANCELLED;
    job.updatedAt = now;
  }
  emitWorkforceEvent({ roleId: job.roleId, event: "JOB_BLOCKED", status: "BLOCKED", taskId: jobId, message: `Cancelled ${jobId} by operator` });
  return { ok: true, job: getWorkforceJob(jobId) };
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
    job.updatedAt = now;
  }
  emitWorkforceEvent({ roleId: job.roleId, event: "JOB_RECOVERED", status: "IDLE", taskId: jobId, message: `Re-queued ${jobId} for retry` });
  return { ok: true, job: getWorkforceJob(jobId) };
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
      emitWorkforceEvent({ roleId: j.roleId, event: "JOB_RECOVERED", status: nextStatus === JOB_STATES.QUEUED ? "IDLE" : "BLOCKED", taskId: j.jobId, message: `Recovered interrupted ${j.jobId} -> ${nextStatus}` });
      recovered.push(j.jobId);
    }
  }
  return recovered;
}

export function listWorkforceJobs(limit = 40) {
  const maxN = Math.min(150, Math.max(1, Number(limit || 40)));
  const db = getWorkforceDb();
  if (db) {
    return db.prepare("SELECT * FROM wf_jobs ORDER BY created_at DESC LIMIT ?").all(maxN).map(hydrateJob);
  }
  return _memFallbackJobs.slice(0, maxN);
}
