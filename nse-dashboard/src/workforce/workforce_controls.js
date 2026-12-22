/**
 * Real 3-Level Workforce Execution Controls & AbortController Registry
 * (src/workforce/workforce_controls.js)
 *
 * Distinct from visual 3D animation pause (`ANIM:ON/OFF`)!
 * Actually halts/aborts LLM calls, tool executions & scheduler claims at 3 levels:
 *   1. GLOBAL:     Pause All | Resume All | Emergency Stop
 *   2. DEPARTMENT: Pause / Resume any department
 *   3. EMPLOYEE:   Pause / Resume / Stop any individual employee
 */

import { emitWorkforceEvent } from "./event_bus.js";
import { getWorkforceDb } from "./workforce_db.js";

const DEFAULT_CONTROLS = {
  globalPaused: false,
  emergencyStopped: false,
  emergencyReason: null,
  pausedDepartments: [],
  pausedRoles: [],
};

let _memControls = { ...DEFAULT_CONTROLS };
const _activeControllers = new Map(); // jobId -> { controller, roleId, department, startedAt }

function loadControls() {
  const db = getWorkforceDb();
  if (!db) return { ..._memControls };
  try {
    const row = db.prepare("SELECT value_json FROM wf_controls WHERE key = 'controls'").get();
    if (!row?.value_json) return { ...DEFAULT_CONTROLS };
    const parsed = JSON.parse(row.value_json);
    return {
      globalPaused: Boolean(parsed.globalPaused),
      emergencyStopped: Boolean(parsed.emergencyStopped),
      emergencyReason: parsed.emergencyReason || null,
      pausedDepartments: Array.isArray(parsed.pausedDepartments) ? parsed.pausedDepartments : [],
      pausedRoles: Array.isArray(parsed.pausedRoles) ? parsed.pausedRoles : [],
    };
  } catch {
    return { ...DEFAULT_CONTROLS };
  }
}

function saveControls(next) {
  const clean = {
    globalPaused: Boolean(next.globalPaused),
    emergencyStopped: Boolean(next.emergencyStopped),
    emergencyReason: next.emergencyReason || null,
    pausedDepartments: [...new Set((next.pausedDepartments || []).filter(Boolean))],
    pausedRoles: [...new Set((next.pausedRoles || []).filter(Boolean))],
  };
  _memControls = clean;
  const db = getWorkforceDb();
  if (db) {
    try {
      db.prepare("INSERT OR REPLACE INTO wf_controls (key, value_json, updated_at) VALUES ('controls', ?, ?)").run(
        JSON.stringify(clean),
        new Date().toISOString()
      );
    } catch { /* ignore */ }
  }
  return clean;
}

export function registerActiveJobController(jobId, roleId, department, abortController) {
  _activeControllers.set(jobId, { controller: abortController, roleId, department, startedAt: new Date().toISOString() });
}

export function unregisterActiveJobController(jobId) {
  _activeControllers.delete(jobId);
}

export function abortActiveJob(jobId, reason = "Cancelled by operator") {
  const rec = _activeControllers.get(jobId);
  if (!rec) return false;
  try {
    rec.controller.abort(new Error(reason));
  } catch { /* ignore */ }
  _activeControllers.delete(jobId);
  return true;
}

export function abortMatchingControllers({ roleId = null, department = null, reason = "Paused/stopped by operator" } = {}) {
  let aborted = 0;
  for (const [jobId, rec] of [..._activeControllers.entries()]) {
    if ((roleId && rec.roleId !== roleId) || (department && rec.department !== department)) continue;
    try {
      rec.controller.abort(new Error(reason));
    } catch { /* ignore */ }
    _activeControllers.delete(jobId);
    aborted += 1;
  }
  return aborted;
}

export function isExecutionPausedFor(roleId = null, department = null) {
  const c = loadControls();
  if (c.emergencyStopped) return { paused: true, reason: c.emergencyReason || "Emergency Stop active", scope: "EMERGENCY" };
  if (c.globalPaused) return { paused: true, reason: "Global Workforce Pause active", scope: "GLOBAL" };
  if (department && c.pausedDepartments.includes(department)) {
    return { paused: true, reason: `Department paused: ${department}`, scope: "DEPARTMENT" };
  }
  if (roleId && c.pausedRoles.includes(roleId)) {
    return { paused: true, reason: `Employee paused: ${roleId}`, scope: "EMPLOYEE" };
  }
  return { paused: false, reason: null, scope: null };
}

export function pauseAllWorkforce(reason = "Paused by operator") {
  const c = loadControls();
  const next = saveControls({ ...c, globalPaused: true });
  const aborted = abortMatchingControllers({ reason });
  emitWorkforceEvent({ roleId: "CHIEF_ORCHESTRATOR", department: "Executive Office", event: "WORKFORCE_PAUSED", status: "PAUSED", message: `PAUSE ALL: ${reason} (${aborted} active run(s) interrupted)` });
  return { ok: true, aborted, controls: getWorkforceControlsSnapshot() };
}

export function resumeAllWorkforce() {
  const c = loadControls();
  saveControls({ ...c, globalPaused: false, emergencyStopped: false, emergencyReason: null });
  emitWorkforceEvent({ roleId: "CHIEF_ORCHESTRATOR", department: "Executive Office", event: "WORKFORCE_RESUMED", status: "IDLE", message: "RESUME ALL: Workforce execution enabled from checkpoints" });
  return { ok: true, controls: getWorkforceControlsSnapshot() };
}

export function emergencyStopWorkforce(reason = "Emergency Stop triggered by operator") {
  const c = loadControls();
  saveControls({ ...c, globalPaused: true, emergencyStopped: true, emergencyReason: reason });
  const aborted = abortMatchingControllers({ reason });
  emitWorkforceEvent({ roleId: "CHIEF_ORCHESTRATOR", department: "Executive Office", event: "EMERGENCY_STOP", status: "BLOCKED", message: `EMERGENCY STOP: ${reason} (aborted ${aborted} active run(s))` });
  return { ok: true, aborted, controls: getWorkforceControlsSnapshot() };
}

export function pauseDepartment(department) {
  const dept = String(department || "").trim();
  if (!dept) return { ok: false, error: "Department required" };
  const c = loadControls();
  saveControls({ ...c, pausedDepartments: [...c.pausedDepartments, dept] });
  const aborted = abortMatchingControllers({ department: dept, reason: `Department ${dept} paused` });
  emitWorkforceEvent({ roleId: "CHIEF_ORCHESTRATOR", department: dept, event: "DEPARTMENT_PAUSED", status: "PAUSED", message: `Paused department: ${dept} (${aborted} active interrupted)` });
  return { ok: true, aborted, controls: getWorkforceControlsSnapshot() };
}

export function resumeDepartment(department) {
  const dept = String(department || "").trim();
  const c = loadControls();
  saveControls({ ...c, pausedDepartments: c.pausedDepartments.filter((d) => d !== dept) });
  emitWorkforceEvent({ roleId: "CHIEF_ORCHESTRATOR", department: dept, event: "DEPARTMENT_RESUMED", status: "IDLE", message: `Resumed department: ${dept}` });
  return { ok: true, controls: getWorkforceControlsSnapshot() };
}

export function pauseEmployee(roleId) {
  const rid = String(roleId || "").trim();
  if (!rid) return { ok: false, error: "roleId required" };
  const c = loadControls();
  saveControls({ ...c, pausedRoles: [...c.pausedRoles, rid] });
  const aborted = abortMatchingControllers({ roleId: rid, reason: `Employee ${rid} paused` });
  emitWorkforceEvent({ roleId: rid, event: "EMPLOYEE_PAUSED", status: "PAUSED", message: `Paused employee ${rid} (${aborted} active interrupted)` });
  return { ok: true, aborted, controls: getWorkforceControlsSnapshot() };
}

export function resumeEmployee(roleId) {
  const rid = String(roleId || "").trim();
  const c = loadControls();
  saveControls({ ...c, pausedRoles: c.pausedRoles.filter((r) => r !== rid) });
  emitWorkforceEvent({ roleId: rid, event: "EMPLOYEE_RESUMED", status: "IDLE", message: `Resumed employee ${rid}` });
  return { ok: true, controls: getWorkforceControlsSnapshot() };
}

export function getWorkforceControlsSnapshot() {
  const c = loadControls();
  return {
    ...c,
    activeInFlightCount: _activeControllers.size,
    activeJobIds: [..._activeControllers.keys()],
  };
}
