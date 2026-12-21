/**
 * Persistent Engineering Task & Resumable Session Manager (agent_platform/runtime/task_manager.js)
 */

import fs from "fs";
import path from "path";
import { ensureDir, readJsonSafe, redactSecrets, writeJsonAtomic } from "../../automation_agents/redactor.js";
import { TASK_STATES, STEP_STATES } from "../planner/task_contracts.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";

const TASKS_DIR = path.join(DASHBOARD_ROOT, "data", "automation", "engineering_tasks");
const INDEX_FILE = path.join(TASKS_DIR, "tasks_index.json");

const _tasks = new Map();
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
      // If server rebooted mid-step cleanly recover task into resumable BLOCKED state instead of fake RUNNING
      if (t.status === TASK_STATES.ANALYZING || t.status === TASK_STATES.IMPLEMENTING || t.status === TASK_STATES.TESTING || t.status === TASK_STATES.REVIEWING) {
        t.resumableFromStatus = t.resumableFromStatus || t.status;
        t.status = TASK_STATES.BLOCKED;
        t.paused = false;
        t.error = "Interrupted by server restart — ready to resume from last completed checkpoint.";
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
    .slice(0, 50)
    .map((t) => t.taskId);
  writeJsonAtomic(INDEX_FILE, { nextSeq: Math.max(1001, current.nextSeq || 1001, 1001 + _tasks.size), ids });
}

export function createEngineeringTask({ userRequest, classified, plan }) {
  loadIndex();
  const curIdx = readJsonSafe(INDEX_FILE, { nextSeq: 1001, ids: [] });
  const seq = curIdx.nextSeq || (1001 + _tasks.size);
  const taskId = `TASK-${seq}`;

  const task = {
    taskId,
    status: TASK_STATES.QUEUED,
    userRequest: redactSecrets(userRequest),
    classified,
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
    diff: "",
    diffHash: null,
    baseCommit: null,
    baseFileHashes: {},
    testResults: null,
    reviewVerdict: null,
    worktreePath: null,
    branchName: `agent/${taskId.toLowerCase()}`,
    paused: false,
    resumableFromStatus: null,
    lastCheckpointAt: null,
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
  writeJsonAtomic(INDEX_FILE, { nextSeq: seq + 1, ids: [taskId, ...(curIdx.ids || []).filter((x) => x !== taskId)].slice(0, 50) });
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
    .map((t) => ({
      taskId: t.taskId,
      status: t.status,
      intent: t.classified?.intent,
      userRequest: t.userRequest,
      filesInspectedCount: t.filesInspected?.length || 0,
      filesChangedCount: t.filesChanged?.length || 0,
      branchName: t.branchName,
      diffHash: t.diffHash || null,
      paused: Boolean(t.paused),
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    }));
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
