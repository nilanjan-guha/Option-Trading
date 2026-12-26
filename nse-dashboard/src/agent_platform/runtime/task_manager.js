/**
 * Persistent Engineering Task, File-Lock Coordinator & Resumable Checkpoint Manager
 * (agent_platform/runtime/task_manager.js)
 */

import fs from "fs";
import path from "path";
import { ensureDir, readJsonSafe, redactSecrets, writeJsonAtomic } from "../../automation_agents/redactor.js";
import { TASK_STATES, STEP_STATES } from "../planner/task_contracts.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";
import { getGitContext } from "../repository/git_manager.js";

const TASKS_DIR = path.join(DASHBOARD_ROOT, "data", "automation", "engineering_tasks");
const INDEX_FILE = path.join(TASKS_DIR, "tasks_index.json");

const _tasks = new Map();
const _fileLocks = new Map(); // relPath -> { taskId, lockedAt }
let _indexLoaded = false;

function taskFile(taskId) {
  const safe = String(taskId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  return path.join(TASKS_DIR, `${safe}.json`);
}

function loadIndex() {
  if (_indexLoaded) return;
  _indexLoaded = true;
  ensureDir(TASKS_DIR);
  const idx = readJsonSafe(INDEX_FILE, { nextSeq: 1001, ids: [] });
  for (const id of idx.ids || []) {
    const t = readJsonSafe(taskFile(id), null);
    if (t && t.taskId) {
      // If server rebooted mid-step cleanly recover task into resumable checkpoint state instead of fake RUNNING
      if ([TASK_STATES.ANALYZING, TASK_STATES.IMPLEMENTING, TASK_STATES.TESTING, TASK_STATES.REVIEWING].includes(t.status)) {
        t.resumableFromStatus = t.resumableFromStatus || t.status;
        t.status = TASK_STATES.PAUSED;
        t.paused = true;
        t.stopReason = t.stopReason || "SERVER_RESTARTED";
        t.error = "Interrupted by server restart — checkpoint saved, ready to resume remaining steps.";
      }
      _tasks.set(t.taskId, t);
    }
  }
}

function saveIndex() {
  ensureDir(TASKS_DIR);
  const current = readJsonSafe(INDEX_FILE, { nextSeq: 1001, ids: [] });
  const ids = [..._tasks.values()]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 60)
    .map((t) => t.taskId);
  writeJsonAtomic(INDEX_FILE, { nextSeq: Math.max(1001, current.nextSeq || 1001, 1001 + _tasks.size), ids });
}

export function acquireTaskFileLocks(taskId, relPaths = []) {
  const cleanPaths = [...new Set((relPaths || []).map((p) => String(p || "").replace(/\\/g, "/").replace(/^nse-dashboard\//, "")).filter(Boolean))];
  const conflicts = [];
  for (const p of cleanPaths) {
    const holder = _fileLocks.get(p);
    if (holder && holder.taskId !== taskId) {
      conflicts.push({ relPath: p, heldBy: holder.taskId });
    }
  }
  if (conflicts.length) {
    return {
      ok: false,
      conflicts,
      error: `File lock conflict: ${conflicts.map((c) => `${c.relPath} locked by ${c.heldBy}`).join(", ")}`,
    };
  }
  const lockedAt = new Date().toISOString();
  for (const p of cleanPaths) {
    _fileLocks.set(p, { taskId, lockedAt });
  }
  return { ok: true, locked: cleanPaths };
}

export function releaseTaskFileLocks(taskId) {
  let released = 0;
  for (const [p, holder] of [..._fileLocks.entries()]) {
    if (holder.taskId === taskId) {
      _fileLocks.delete(p);
      released += 1;
    }
  }
  return released;
}

export function getActiveFileLocks() {
  return [..._fileLocks.entries()].map(([relPath, v]) => ({ relPath, ...v }));
}

export function getEngineeringRemainingChecklist(task) {
  if (!task) return null;
  const steps = Array.isArray(task.steps) ? task.steps : [];
  const completedSteps = steps
    .filter((s) => s.status === STEP_STATES.COMPLETED || s.status === STEP_STATES.RECOVERED)
    .map((s) => ({ id: s.id, name: s.name, owner: s.owner, status: s.status }));
  const remainingSteps = steps
    .filter((s) => s.status !== STEP_STATES.COMPLETED && s.status !== STEP_STATES.RECOVERED && s.status !== STEP_STATES.SKIPPED)
    .map((s) => ({ id: s.id, name: s.name, owner: s.owner, status: s.status, error: s.error || null }));
  const plannedFiles = (task.contract?.affectedFiles || []).map((f) => f.relPath);
  const changedSet = new Set(task.filesChanged || []);
  const remainingFiles = plannedFiles.filter((f) => !changedSet.has(f));
  const autoRetryCount = Number(task.autoRetryCount || 0);
  const alwaysResumable = [TASK_STATES.PAUSED, TASK_STATES.WAITING_AI_QUOTA, TASK_STATES.PLAN_READY, TASK_STATES.QUEUED];
  const retryableFailed = [TASK_STATES.FAILED, TASK_STATES.BLOCKED];
  const isResumable =
    !task.cancelled &&
    remainingSteps.length > 0 &&
    (alwaysResumable.includes(task.status) || (retryableFailed.includes(task.status) && autoRetryCount < 2));

  return {
    taskId: task.taskId,
    status: task.status,
    stopReason: task.stopReason || null,
    assignedRoleId: task.assignedRoleId || null,
    workforceJobId: task.workforceJobId || null,
    autoRetryCount,
    completedCount: completedSteps.length,
    totalCount: steps.length,
    completedSteps,
    remainingSteps,
    nextStep: remainingSteps[0]?.name || null,
    filesChanged: task.filesChanged || [],
    remainingFiles,
    repairCheckpoint: task.repairCheckpoint || null,
    isResumable,
    lastCheckpointAt: task.lastCheckpointAt || task.updatedAt,
  };
}

export function createEngineeringTask({
  userRequest,
  classified,
  plan,
  assignedRoleId = null,
  workforceJobId = null,
  conversationId = null,
  executionMode = "standard",
}) {
  loadIndex();
  const curIdx = readJsonSafe(INDEX_FILE, { nextSeq: 1001, ids: [] });
  const seq = curIdx.nextSeq || (1001 + _tasks.size);
  const taskId = `TASK-${seq}`;

  const task = {
    taskId,
    status: TASK_STATES.QUEUED,
    userRequest: redactSecrets(userRequest),
    classified,
    assignedRoleId: assignedRoleId || null,
    workforceJobId: workforceJobId || null,
    conversationId: conversationId || null,
    executionMode: executionMode || "standard",
    steps: (plan?.steps || []).map((s) => ({
      ...s,
      status: STEP_STATES.PENDING,
      attempts: 0,
      ms: 0,
      outputSummary: null,
      error: null,
    })),
    activeStepId: null,
    filesInspected: [],
    filesChanged: [],
    edits: [],
    backups: [],
    contract: null,
    evidenceSnapshot: null,
    repairCheckpoint: null,
    diff: "",
    diffHash: null,
    baseCommit: null,
    baseFileHashes: {},
    testResults: null,
    reviewVerdict: null,
    prInfo: null,
    worktreePath: null,
    branchName: `agent/${taskId.toLowerCase()}`,
    paused: false,
    stopReason: null,
    resumableFromStatus: null,
    lastCheckpointAt: null,
    autoRetryCount: 0,
    cancelled: false,
    error: null,
    messages: [
      {
        id: `MSG_${Date.now()}_U`,
        sender: "USER",
        text: redactSecrets(userRequest),
        timestamp: new Date().toISOString(),
      },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  _tasks.set(taskId, task);
  writeJsonAtomic(INDEX_FILE, { nextSeq: seq + 1, ids: [taskId, ...(curIdx.ids || []).filter((x) => x !== taskId)].slice(0, 60) });
  writeJsonAtomic(taskFile(taskId), task);
  return task;
}

export function getEngineeringTask(taskId) {
  loadIndex();
  if (_tasks.has(taskId)) return _tasks.get(taskId);
  const fromDisk = readJsonSafe(taskFile(taskId), null);
  if (fromDisk) _tasks.set(taskId, fromDisk);
  return fromDisk;
}

export function listEngineeringTasks(limit = 25) {
  loadIndex();
  return [..._tasks.values()]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit)
    .map((t) => {
      const doneSteps = (t.steps || []).filter((s) => s.status === STEP_STATES.COMPLETED || s.status === STEP_STATES.RECOVERED).length;
      const totalSteps = (t.steps || []).length;
      return {
        taskId: t.taskId,
        status: t.status,
        stopReason: t.stopReason || null,
        assignedRoleId: t.assignedRoleId || null,
        workforceJobId: t.workforceJobId || null,
        intent: t.classified?.intent,
        userRequest: t.userRequest,
        completedSteps: doneSteps,
        totalSteps,
        remainingStepsCount: Math.max(0, totalSteps - doneSteps),
        filesInspectedCount: t.filesInspected?.length || 0,
        filesChangedCount: t.filesChanged?.length || 0,
        branchName: t.branchName,
        diffHash: t.diffHash || null,
        paused: Boolean(t.paused),
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      };
    });
}

export function listResumableEngineeringTasks(limit = 20) {
  loadIndex();
  return [..._tasks.values()]
    .sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt))
    .map((t) => getEngineeringRemainingChecklist(t))
    .filter((c) => c && c.isResumable)
    .slice(0, limit);
}

/**
 * A factual restart handoff for the Engineering Command Center.  This is
 * intentionally derived from persisted task files plus the live Git state:
 * a process restart must never turn an interrupted operation into a claimed
 * success.  Consumers can show this directly in the office UI or use it to
 * decide which task needs an explicit resume action.
 */
export function getEngineeringRecoverySnapshot(limit = 20) {
  loadIndex();
  const resumable = listResumableEngineeringTasks(limit);
  const blocked = [..._tasks.values()]
    .filter((t) => t.status === TASK_STATES.BLOCKED || t.status === TASK_STATES.FAILED || t.status === TASK_STATES.WAITING_AI_QUOTA)
    .sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt))
    .slice(0, limit)
    .map((t) => ({
      taskId: t.taskId,
      status: t.status,
      error: t.error || null,
      stopReason: t.stopReason || null,
      lastCheckpointAt: t.lastCheckpointAt || t.updatedAt || null,
      exactNextAction: t.activeStepId
        ? `Verify checkpoint then retry or resume step ${t.activeStepId}.`
        : "Inspect the saved task timeline and resume only after resolving the recorded blocker.",
    }));
  const next = resumable[0] || blocked[0] || null;

  return {
    generatedAt: new Date().toISOString(),
    persistence: {
      taskStore: path.relative(DASHBOARD_ROOT, TASKS_DIR).replace(/\\/g, "/"),
      indexFile: path.relative(DASHBOARD_ROOT, INDEX_FILE).replace(/\\/g, "/"),
      recoveryRule: "Interrupted active tasks are loaded as PAUSED and require an explicit resume.",
    },
    git: getGitContext(),
    resumable,
    blocked,
    exactNextAction: next
      ? `Verify Git state, inspect ${next.taskId}, then ${next.status === TASK_STATES.WAITING_AI_QUOTA ? "wait for provider availability and resume" : "resume from its last verified checkpoint"}.`
      : "Create or select an engineering task; no interrupted engineering task is awaiting recovery.",
  };
}

export function updateEngineeringTask(taskId, updater) {
  const t = getEngineeringTask(taskId);
  if (!t) return null;
  if (typeof updater === "function") updater(t);
  else Object.assign(t, updater);
  t.updatedAt = new Date().toISOString();
  _tasks.set(taskId, t);
  writeJsonAtomic(taskFile(taskId), t);
  saveIndex();
  return t;
}

export function appendTaskMessage(taskId, { sender, agentId = null, text, meta = null }) {
  return updateEngineeringTask(taskId, (t) => {
    t.messages.push({
      id: `MSG_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      sender,
      agentId: agentId || sender,
      text: redactSecrets(String(text || "")),
      meta: meta || null,
      timestamp: new Date().toISOString(),
    });
    if (t.messages.length > 100) t.messages = t.messages.slice(-100);
  });
}
