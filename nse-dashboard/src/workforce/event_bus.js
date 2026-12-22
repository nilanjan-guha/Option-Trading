/**
 * Unified Persistent Workforce Event Bus & SSE Subscriber Bridge (src/workforce/event_bus.js)
 * Persists structured real events in SQLite (with JSON shard fallback) with sequential IDs.
 */

import { appendToJsonShard, queryJsonShard } from "../agent_platform/data_store/json_shard_store.js";
import { redactSecrets } from "../automation_agents/redactor.js";
import { getWorkforceDb } from "./workforce_db.js";

const _listeners = new Set();

export const WORKFORCE_EVENT_TYPES = [
  "JOB_ASSIGNED",
  "JOB_STARTED",
  "CONTEXT_RETRIEVED",
  "MODEL_REQUEST_STARTED",
  "TOOL_STARTED",
  "TOOL_COMPLETED",
  "AGENT_MESSAGE",
  "TRADE_CLOSED_WITH_LOSS",
  "LOSS_INVESTIGATION_COMPLETE",
  "WORKFORCE_PAUSED",
  "WORKFORCE_RESUMED",
  "EMERGENCY_STOP",
  "DEPARTMENT_PAUSED",
  "DEPARTMENT_RESUMED",
  "EMPLOYEE_PAUSED",
  "EMPLOYEE_RESUMED",
  "JOB_PAUSED",
  "JOB_RESUMED",
  "JOB_CANCELLED",
  "RESEARCH_FINDING_CREATED",
  "CODE_FILE_MODIFIED",
  "TEST_STARTED",
  "TEST_FAILED",
  "TEST_PASSED",
  "REVIEW_COMPLETED",
  "RISK_VETO",
  "APPROVAL_REQUIRED",
  "JOB_BLOCKED",
  "JOB_RECOVERED",
  "JOB_COMPLETED",
];

export function emitWorkforceEvent({
  roleId,
  department = "",
  event = "JOB_STARTED",
  status = "IDLE",
  taskId = null,
  message = "",
  meta = null,
}) {
  const ts = new Date().toISOString();
  const safeMsg = redactSecrets(String(message || "")).slice(0, 360);
  const eventId = `WEV_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const metaJson = JSON.stringify(meta || {});
  let seq = Date.now();

  const db = getWorkforceDb();
  if (db) {
    try {
      const info = db.prepare(`
        INSERT INTO wf_events (event_id, role_id, department, event, status, task_id, message, meta_json, ts)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(eventId, String(roleId || "CHIEF_ORCHESTRATOR"), department, event, status, taskId, safeMsg, metaJson, ts);
      seq = Number(info.lastInsertRowid || seq);
    } catch { /* ignore */ }
  } else {
    const dayKey = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    try { appendToJsonShard("workforce_events", dayKey, { id: eventId, seq, roleId, department, event, status, taskId, message: safeMsg, ts }, { maxItems: 500 }); } catch { /* ignore */ }
  }

  const rec = { id: eventId, seq, roleId: String(roleId || "CHIEF_ORCHESTRATOR"), department, event, status, taskId, message: safeMsg, meta: meta || {}, ts };
  for (const fn of _listeners) {
    try { fn(rec); } catch { /* ignore subscriber error */ }
  }
  return rec;
}

export function getRecentWorkforceEvents(limit = 50, { roleId = null, afterSeq = 0 } = {}) {
  const maxN = Math.min(150, Math.max(1, Number(limit || 50)));
  const db = getWorkforceDb();
  if (db) {
    const rows = roleId
      ? db.prepare(`
          SELECT seq, event_id AS id, role_id AS roleId, department, event, status, task_id AS taskId, message, meta_json AS metaJson, ts
          FROM wf_events
          WHERE role_id = ? AND seq > ?
          ORDER BY seq DESC
          LIMIT ?
        `).all(roleId, Number(afterSeq || 0), maxN)
      : db.prepare(`
          SELECT seq, event_id AS id, role_id AS roleId, department, event, status, task_id AS taskId, message, meta_json AS metaJson, ts
          FROM wf_events
          WHERE seq > ?
          ORDER BY seq DESC
          LIMIT ?
        `).all(Number(afterSeq || 0), maxN);
    return rows.map((r) => {
      let meta = {};
      try { meta = JSON.parse(r.metaJson || "{}"); } catch { meta = {}; }
      return { seq: r.seq, id: r.id, roleId: r.roleId, department: r.department, event: r.event, status: r.status, taskId: r.taskId, message: r.message, meta, ts: r.ts };
    });
  }
  return queryJsonShard("workforce_events", null, { limit: maxN }).records || [];
}

export function subscribeWorkforceEvents(fn) {
  if (typeof fn !== "function") return () => {};
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}
