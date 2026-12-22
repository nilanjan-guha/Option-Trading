/**
 * Durable Multi-JSON Workforce Job Queue & Dispatcher (src/workforce/task_dispatcher.js)
 * Zero Redis/Docker needed — persists queued, active, retried, and completed jobs in data/shards/workforce_jobs/.
 */

import path from "path";
import { DASHBOARD_ROOT } from "../agent_platform/repository/project_indexer.js";
import { ensureDir, readJsonSafe, writeJsonAtomic } from "../automation_agents/redactor.js";
import { emitWorkforceEvent } from "./event_bus.js";

const QUEUE_FILE = path.join(DASHBOARD_ROOT, "data", "shards", "workforce_jobs_queue.json");

export const JOB_STATES = {
  QUEUED: "QUEUED",
  RUNNING: "RUNNING",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
  BLOCKED: "BLOCKED",
};

function loadQueue() {
  ensureDir(path.dirname(QUEUE_FILE));
  const q = readJsonSafe(QUEUE_FILE, { nextSeq: 1, jobs: [] });
  if (!Array.isArray(q.jobs)) q.jobs = [];
  return q;
}

function saveQueue(q) {
  ensureDir(path.dirname(QUEUE_FILE));
  q.jobs = q.jobs.slice(0, 120);
  writeJsonAtomic(QUEUE_FILE, q);
  return q;
}

export function enqueueWorkforceJob({ workflow = "GENERAL", roleId, title, payload = {}, priority = 5, maxRetries = 1 }) {
  const q = loadQueue();
  const jobId = `JOB-${String(q.nextSeq || 1).padStart(4, "0")}`;
  q.nextSeq = (q.nextSeq || 1) + 1;
  const job = {
    jobId,
    workflow,
    roleId,
    title: String(title || workflow),
    payload,
    priority: Number(priority || 5),
    status: JOB_STATES.QUEUED,
    attempts: 0,
    maxRetries: Math.max(0, Number(maxRetries || 0)),
    resultSummary: null,
    error: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  q.jobs.unshift(job);
  saveQueue(q);
  emitWorkforceEvent({ roleId, event: "JOB_QUEUED", status: "IDLE", taskId: jobId, message: `Queued ${jobId}: ${job.title}` });
  return job;
}

export function claimNextQueuedJob() {
  const q = loadQueue();
  const candidates = q.jobs
    .filter((j) => j.status === JOB_STATES.QUEUED)
    .sort((a, b) => a.priority - b.priority || Date.parse(a.createdAt) - Date.parse(b.createdAt));
  if (!candidates.length) return null;
  const job = candidates[0];
  job.status = JOB_STATES.RUNNING;
  job.attempts += 1;
  job.updatedAt = new Date().toISOString();
  saveQueue(q);
  return job;
}

export function finishWorkforceJob(jobId, { ok = true, resultSummary = "", error = null, blocked = false } = {}) {
  const q = loadQueue();
  const job = q.jobs.find((j) => j.jobId === jobId);
  if (!job) return null;
  if (ok) {
    job.status = JOB_STATES.COMPLETED;
    job.resultSummary = String(resultSummary || "Completed").slice(0, 400);
    job.error = null;
  } else if (blocked) {
    job.status = JOB_STATES.BLOCKED;
    job.error = String(error || "Blocked by policy/risk gate");
  } else if (job.attempts <= job.maxRetries) {
    job.status = JOB_STATES.QUEUED;
    job.error = String(error || "Retrying");
  } else {
    job.status = JOB_STATES.FAILED;
    job.error = String(error || "Failed");
  }
  job.updatedAt = new Date().toISOString();
  saveQueue(q);
  return job;
}

export function listWorkforceJobs(limit = 30) {
  const q = loadQueue();
  return q.jobs.slice(0, limit);
}
