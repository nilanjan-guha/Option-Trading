/**
 * Autonomous Server Lifecycle & Safe Self-Restart Manager (automation_agents/server_lifecycle.js)
 *
 * Allows Agent-1 (Sentinel) & Agent-2 (Solver) to gracefully stop & restart Node.js
 * after saving & verifying a code patch — with strict production safety guards:
 *   1. Open-Trade Guard: NEVER auto-restarts while an active trade is open (defers cleanly).
 *   2. Cooldown & Hourly Cap: min 180s between auto-restarts, max 3/hour.
 *   3. Crash-Loop Rollback: if an autonomous restart fails to survive 35s, auto-rolls back
 *      the offending patch from backup on next boot and locks auto-restart into SAFE_MODE.
 *   4. Clean Port Release: flushes telemetry/dialogue logs and closes HTTP sockets before exit(42)
 *      under `scripts/supervisor.mjs` (or detached respawn when launched via raw `node`).
 */

import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { readJsonSafe, redactSecrets, writeJsonAtomic } from "./redactor.js";
import { flushSentinelLog, recordRuntimeEvent } from "./runtime_sentinel.js";
import { authorizePatchServiceCall } from "../agent_platform/policy_engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DASHBOARD_ROOT = path.resolve(__dirname, "..", "..");
export const LIFECYCLE_FILE = path.resolve(DASHBOARD_ROOT, "data", "automation", "server_lifecycle.json");
export const RESTART_EXIT_CODE = 42;

const MIN_AUTO_RESTART_COOLDOWN_MS = 180_000;
const MAX_RESTARTS_PER_HOUR = 3;
const CRASH_THRESHOLD_MS = 35_000;

let _httpServer = null;
let _getActiveTradesCount = () => 0;
let _rollbackFn = null;
let _deferredRestart = null;
let _deferredRestartToken = null;
let _bootStartedAtMs = Date.now();
let _heartbeatTimer = null;
let _restarting = false;

let _state = {
  version: 1,
  autoRestartEnabled: true,
  safeMode: false,
  safeModeReason: null,
  bootCount: 0,
  lastBootAt: null,
  lastHealthyHeartbeatAtMs: 0,
  lastRestartAt: null,
  lastRestartAtMs: 0,
  restartTimestamps: [],
  pendingRestartVerify: null,
  lastBootVerifyResult: null,
};

function loadLifecycleState() {
  const saved = readJsonSafe(LIFECYCLE_FILE, null);
  if (saved && typeof saved === "object") {
    _state = {
      ..._state,
      autoRestartEnabled: saved.autoRestartEnabled !== false,
      safeMode: Boolean(saved.safeMode),
      safeModeReason: saved.safeModeReason || null,
      bootCount: Number(saved.bootCount || 0),
      lastBootAt: saved.lastBootAt || null,
      lastHealthyHeartbeatAtMs: Number(saved.lastHealthyHeartbeatAtMs || 0),
      lastRestartAt: saved.lastRestartAt || null,
      lastRestartAtMs: Number(saved.lastRestartAtMs || 0),
      restartTimestamps: Array.isArray(saved.restartTimestamps) ? saved.restartTimestamps : [],
      pendingRestartVerify: saved.pendingRestartVerify || null,
      lastBootVerifyResult: saved.lastBootVerifyResult || null,
    };
  }
  return _state;
}

function saveLifecycleState() {
  try {
    writeJsonAtomic(LIFECYCLE_FILE, _state);
  } catch {
    // ignore disk errors
  }
}

export function setAutoRestartEnabled(enabled, { operatorToken = null } = {}) {
  const auth = authorizePatchServiceCall({ action: "lifecycle_toggle", operatorToken, persistAudit: true });
  if (!auth.allowed) {
    return { ok: false, blocked: true, error: auth.reason, ...getLifecycleSnapshot() };
  }
  loadLifecycleState();
  _state.autoRestartEnabled = Boolean(enabled);
  if (_state.autoRestartEnabled && _state.safeMode) {
    _state.safeMode = false;
    _state.safeModeReason = null;
  }
  saveLifecycleState();
  recordRuntimeEvent({
    category: "RESTART",
    source: "lifecycle",
    status: "INFO",
    ok: true,
    message: `Auto-restart ${_state.autoRestartEnabled ? "ENABLED" : "DISABLED"}`,
  });
  return getLifecycleSnapshot();
}

export function registerServerRuntime({ httpServer = null, getActiveTradesCount = null, rollbackFn = null } = {}) {
  if (httpServer) _httpServer = httpServer;
  if (typeof getActiveTradesCount === "function") _getActiveTradesCount = getActiveTradesCount;
  if (typeof rollbackFn === "function") _rollbackFn = rollbackFn;
}

/**
 * Boot-time crash-loop protection + post-restart verification.
 */
export function checkBootRecoveryAndVerify({ rollbackFn = null, onVerified = null } = {}) {
  if (typeof rollbackFn === "function") _rollbackFn = rollbackFn;
  loadLifecycleState();
  _bootStartedAtMs = Date.now();
  const prevBootMs = Date.parse(_state.lastBootAt || "") || 0;
  const prevAliveMs = prevBootMs > 0 && _state.lastHealthyHeartbeatAtMs >= prevBootMs
    ? _state.lastHealthyHeartbeatAtMs - prevBootMs
    : Infinity;

  _state.bootCount += 1;
  _state.lastBootAt = new Date(_bootStartedAtMs).toISOString();
  _state.lastHealthyHeartbeatAtMs = _bootStartedAtMs;

  const pending = _state.pendingRestartVerify;
  // Detect crash loop: if previous boot died in < 35s right after a patch without graceful restart
  if (pending && pending.bootConfirmed && prevAliveMs < CRASH_THRESHOLD_MS && !pending.cleanShutdown) {
    let rbDetail = "No patch rollback handler attached";
    if (_rollbackFn && pending.patchId) {
      const rb = _rollbackFn(pending.patchId);
      rbDetail = rb?.ok ? `Auto-rolled back ${pending.patchId} (${pending.targetFile})` : `Rollback failed: ${rb?.error || "unknown"}`;
    }
    _state.safeMode = true;
    _state.safeModeReason = `Boot failed <35s after ${pending.patchId || "patch"} — ${rbDetail}`;
    _state.pendingRestartVerify = null;
    _state.lastBootVerifyResult = {
      verifiedAt: new Date().toISOString(),
      status: "CRASH_LOOP_ROLLED_BACK",
      patchId: pending.patchId || null,
      message: _state.safeModeReason,
    };
    saveLifecycleState();
    recordRuntimeEvent({
      category: "RESTART",
      source: "lifecycle",
      status: "ROLLBACK",
      ok: false,
      severity: "CRITICAL",
      message: _state.safeModeReason,
    });
    if (typeof onVerified === "function") Promise.resolve(onVerified(_state.lastBootVerifyResult)).catch(() => {});
    return _state.lastBootVerifyResult;
  }

  if (pending) {
    pending.bootConfirmed = true;
    pending.cleanShutdown = false;
    saveLifecycleState();
    setTimeout(() => {
      try {
        loadLifecycleState();
        const cur = _state.pendingRestartVerify;
        if (!cur) return;
        const result = {
          verifiedAt: new Date().toISOString(),
          status: "POST_RESTART_VERIFIED",
          patchId: cur.patchId || null,
          targetFile: cur.targetFile || null,
          issueSource: cur.issueSource || null,
          message: `Reboot #${_state.bootCount} healthy (${Math.round((Date.now() - _bootStartedAtMs) / 1000)}s uptime)${cur.patchId ? ` · patch ${cur.patchId} (${cur.targetFile}) live` : ""}.`,
        };
        _state.lastBootVerifyResult = result;
        _state.pendingRestartVerify = null;
        saveLifecycleState();
        recordRuntimeEvent({
          category: "RESTART",
          source: "lifecycle",
          status: "OK",
          ok: true,
          message: result.message,
        });
        if (typeof onVerified === "function") Promise.resolve(onVerified(result)).catch(() => {});
      } catch {
        // ignore verification timer error
      }
    }, 38_000).unref?.();
  } else {
    saveLifecycleState();
  }

  if (!_heartbeatTimer) {
    _heartbeatTimer = setInterval(() => {
      _state.lastHealthyHeartbeatAtMs = Date.now();
      saveLifecycleState();
      flushDeferredRestartIfSafe();
    }, 10_000);
    if (_heartbeatTimer.unref) _heartbeatTimer.unref();
  }

  return _state.lastBootVerifyResult;
}

export function canAutoRestart({ force = false } = {}) {
  loadLifecycleState();
  if (_restarting) return { allowed: false, reason: "Restart already in progress" };
  if (!_httpServer) return { allowed: false, reason: "HTTP server not bound (unit/audit context)" };
  if (!force && !_state.autoRestartEnabled) return { allowed: false, reason: "AUTO_RESTART disabled by toggle" };
  if (!force && _state.safeMode) return { allowed: false, reason: `SAFE_MODE active: ${_state.safeModeReason || "prior crash"}` };

  const openTrades = Number(_getActiveTradesCount?.() || 0);
  if (!force && openTrades > 0) {
    return { allowed: false, deferred: true, reason: `DEFERRED: ${openTrades} live trade(s) currently open` };
  }

  const now = Date.now();
  const recent = (_state.restartTimestamps || []).filter((ts) => now - ts < 3_600_000);
  if (!force && _state.lastRestartAtMs && now - _state.lastRestartAtMs < MIN_AUTO_RESTART_COOLDOWN_MS) {
    const leftSec = Math.ceil((MIN_AUTO_RESTART_COOLDOWN_MS - (now - _state.lastRestartAtMs)) / 1000);
    return { allowed: false, deferred: true, reason: `Restart cooldown (${leftSec}s left)` };
  }
  if (!force && recent.length >= MAX_RESTARTS_PER_HOUR) {
    return { allowed: false, deferred: true, reason: `Hourly auto-restart cap reached (${MAX_RESTARTS_PER_HOUR}/hr)` };
  }
  return { allowed: true };
}

export function triggerGracefulRestart({
  reason = "Verified code update",
  patchId = null,
  targetFile = null,
  issue = null,
  triggeredBy = "AUTONOMOUS_AGENT",
  operatorToken = null,
  force = false,
  delayMs = 1400,
} = {}) {
  const trustedInternal = ["AUTONOMOUS_AGENT", "RUNTIME_SENTINEL", "DEFERRED_RETRY"].includes(triggeredBy) && !force;
  if (!trustedInternal) {
    const auth = authorizePatchServiceCall({ action: "lifecycle_restart", operatorToken, persistAudit: true });
    if (!auth.allowed) {
      return { ok: false, blocked: true, reason: auth.reason };
    }
  }
  const gate = canAutoRestart({ force });
  if (!gate.allowed) {
    if (gate.deferred) {
      _deferredRestart = { reason, patchId, targetFile, issue, triggeredBy };
      _deferredRestartToken = operatorToken || _deferredRestartToken;
      recordRuntimeEvent({
        category: "RESTART",
        source: "lifecycle",
        status: "WARN",
        ok: true,
        message: `Server restart deferred (${gate.reason})`,
      });
    }
    return { ok: false, deferred: Boolean(gate.deferred), reason: gate.reason };
  }

  _restarting = true;
  _deferredRestart = null;
  _deferredRestartToken = null;
  const now = Date.now();
  loadLifecycleState();
  _state.lastRestartAt = new Date(now).toISOString();
  _state.lastRestartAtMs = now;
  _state.restartTimestamps = [...(_state.restartTimestamps || []).filter((t) => now - t < 3_600_000), now];
  _state.pendingRestartVerify = {
    patchId,
    targetFile,
    issueId: issue?.id || null,
    issueSource: issue?.source || null,
    issueMessage: redactSecrets(issue?.message || reason).slice(0, 180),
    triggeredBy,
    requestedAt: new Date(now).toISOString(),
    cleanShutdown: true,
    bootConfirmed: false,
  };
  saveLifecycleState();

  recordRuntimeEvent({
    category: "RESTART",
    source: "lifecycle",
    status: "RESTART",
    ok: true,
    message: `Stopping server & restarting (${triggeredBy}): ${redactSecrets(reason).slice(0, 140)}`,
  });
  flushSentinelLog();

  setTimeout(() => {
    let finished = false;
    const finishExit = () => {
      if (finished) return;
      finished = true;
      flushSentinelLog();
      if (process.env.NSE_SUPERVISED === "1") {
        process.exit(RESTART_EXIT_CODE);
      } else {
        // Standalone respawn: port is closed, spawn fresh node src/server.js detached
        try {
          const child = spawn(process.execPath, [path.join(DASHBOARD_ROOT, "src", "server.js")], {
            cwd: DASHBOARD_ROOT,
            detached: true,
            stdio: "ignore",
            windowsHide: true,
          });
          child.unref();
        } catch {
          // fallback: supervisor not running and spawn failed
        }
        setTimeout(() => process.exit(0), 300);
      }
    };

    const failSafeTimer = setTimeout(finishExit, 4500);
    try {
      _httpServer?.closeIdleConnections?.();
      _httpServer?.closeAllConnections?.();
      if (_httpServer?.close) {
        _httpServer.close(() => {
          clearTimeout(failSafeTimer);
          setTimeout(finishExit, 250);
        });
      } else {
        clearTimeout(failSafeTimer);
        finishExit();
      }
    } catch {
      clearTimeout(failSafeTimer);
      finishExit();
    }
  }, Math.max(400, delayMs));

  return { ok: true, restarting: true, supervised: process.env.NSE_SUPERVISED === "1", scheduledInMs: Math.max(400, delayMs) };
}

export function flushDeferredRestartIfSafe() {
  if (!_deferredRestart || _restarting) return null;
  const gate = canAutoRestart({ force: false });
  if (!gate.allowed) return null;
  const req = _deferredRestart;
  const tok = _deferredRestartToken;
  _deferredRestart = null;
  _deferredRestartToken = null;
  return triggerGracefulRestart({ ...req, operatorToken: tok, force: false, delayMs: 1200 });
}

export function getLifecycleSnapshot() {
  loadLifecycleState();
  const now = Date.now();
  const restarts1h = (_state.restartTimestamps || []).filter((t) => now - t < 3_600_000).length;
  const openTrades = Number(_getActiveTradesCount?.() || 0);
  return {
    supervised: process.env.NSE_SUPERVISED === "1",
    autoRestartEnabled: _state.autoRestartEnabled,
    safeMode: _state.safeMode,
    safeModeReason: _state.safeModeReason,
    restarting: _restarting,
    deferredRestart: Boolean(_deferredRestart),
    deferredReason: _deferredRestart ? (openTrades > 0 ? `${openTrades} trade open` : "cooldown") : null,
    bootCount: _state.bootCount,
    openTrades,
    uptimeSec: Math.round((now - _bootStartedAtMs) / 1000),
    restartsLastHour: restarts1h,
    maxRestartsPerHour: MAX_RESTARTS_PER_HOUR,
    lastRestartAt: _state.lastRestartAt,
    pendingRestartVerify: _state.pendingRestartVerify,
    lastBootVerifyResult: _state.lastBootVerifyResult,
  };
}
