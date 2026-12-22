/**
 * Unified Persistent Workforce Event Bus (src/workforce/event_bus.js)
 * Feeds the 3D AI Company Office & audit history from one real event stream.
 */

import { appendToJsonShard, queryJsonShard } from "../agent_platform/data_store/json_shard_store.js";
import { redactSecrets } from "../automation_agents/redactor.js";

const _listeners = new Set();

export function emitWorkforceEvent({ roleId, department = "", event = "STATUS", status = "IDLE", taskId = null, message = "" }) {
  const dayKey = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const rec = {
    id: `WEV_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    roleId: String(roleId || "CHIEF_ORCHESTRATOR"),
    department,
    event,
    status,
    taskId,
    message: redactSecrets(String(message || "")).slice(0, 320),
    ts: new Date().toISOString(),
  };
  try {
    appendToJsonShard("workforce_events", dayKey, rec, { maxItems: 600 });
  } catch { /* ignore shard write edge case */ }
  for (const fn of _listeners) {
    try { fn(rec); } catch { /* ignore subscriber error */ }
  }
  return rec;
}

export function getRecentWorkforceEvents(limit = 40) {
  const out = queryJsonShard("workforce_events", null, { limit });
  return out.records || [];
}

export function subscribeWorkforceEvents(fn) {
  if (typeof fn !== "function") return () => {};
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}
