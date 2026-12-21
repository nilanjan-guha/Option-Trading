/**
 * Persistent Task Event Store & Server-Sent Events (SSE) Streamer
 * (agent_platform/runtime/event_manager.js)
 */

import fs from "fs";
import path from "path";
import { ensureDir, readJsonSafe, redactSecrets, writeJsonAtomic } from "../../automation_agents/redactor.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";

const TASKS_DIR = path.join(DASHBOARD_ROOT, "data", "automation", "engineering_tasks");
const _sseSubscribers = new Map(); // taskId -> Set<res>
const _eventCache = new Map(); // taskId -> Array<Event>

function eventsFile(taskId) {
  const safe = String(taskId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  return path.join(TASKS_DIR, `${safe}.events.json`);
}

export function loadTaskEvents(taskId) {
  if (_eventCache.has(taskId)) return _eventCache.get(taskId);
  const saved = readJsonSafe(eventsFile(taskId), []);
  const list = Array.isArray(saved) ? saved.slice(-300) : [];
  _eventCache.set(taskId, list);
  return list;
}

export function emitTaskEvent({
  taskId,
  agentId = "SYSTEM",
  event = "INFO",
  status = "ANALYZING",
  message = "",
  file = null,
  meta = null,
} = {}) {
  if (!taskId) return null;
  ensureDir(TASKS_DIR);
  const list = loadTaskEvents(taskId);
  const rec = {
    id: `EV_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    seq: list.length + 1,
    taskId,
    agentId,
    event,
    status,
    message: redactSecrets(String(message || "")).slice(0, 600),
    file: file ? String(file) : null,
    meta: meta || null,
    timestamp: new Date().toISOString(),
  };
  list.push(rec);
  if (list.length > 300) list.splice(0, list.length - 300);
  try { writeJsonAtomic(eventsFile(taskId), list); } catch { /* ignore */ }

  const subs = _sseSubscribers.get(taskId);
  if (subs && subs.size > 0) {
    const frame = `id: ${rec.seq}\nevent: task_event\ndata: ${JSON.stringify(rec)}\n\n`;
    for (const res of subs) {
      try { res.write(frame); } catch { /* drop broken stream on close */ }
    }
  }
  return rec;
}

export function subscribeTaskSse(taskId, req, res) {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  // Replay full persisted history so browser refresh recovers entire timeline cleanly
  const history = loadTaskEvents(taskId);
  for (const ev of history) {
    res.write(`id: ${ev.seq}\nevent: task_event\ndata: ${JSON.stringify(ev)}\n\n`);
  }

  if (!_sseSubscribers.has(taskId)) _sseSubscribers.set(taskId, new Set());
  _sseSubscribers.get(taskId).add(res);

  const ping = setInterval(() => {
    try { res.write(`event: ping\ndata: {"ts":"${new Date().toISOString()}"}\n\n`); } catch { /* ignore */ }
  }, 15_000);

  req.on("close", () => {
    clearInterval(ping);
    const set = _sseSubscribers.get(taskId);
    if (set) {
      set.delete(res);
      if (set.size === 0) _sseSubscribers.delete(taskId);
    }
  });
}

export function deleteTaskEvents(taskId) {
  _eventCache.delete(taskId);
  try {
    const f = eventsFile(taskId);
    if (fs.existsSync(f)) fs.unlinkSync(f);
  } catch { /* ignore */ }
}
