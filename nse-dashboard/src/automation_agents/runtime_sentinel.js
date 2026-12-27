/**
 * Agent 1 — Live Runtime Flight Recorder & Stuck-Loop Watchdog (runtime_sentinel.js)
 *
 * Captures REAL runtime output (zero hardcoded logs):
 *   - console.error / console.warn + unhandledRejection + uncaughtException (secret-redacted)
 *   - Every API call (HTTP status, latency ms, empty/stale warnings, exact error string)
 *   - Scanner ticks, learner/vault/gap/news jobs, AI router calls & failovers
 *   - Event-loop lag (ms), RSS memory (MB), and real STUCK detection
 *
 * Saves atomically to data/automation/runtime_telemetry_log.json (300-event ring buffer + deduped issues).
 */

import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import { ensureDir, readJsonSafe, redactSecrets, writeJsonAtomic } from "./redactor.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const AUTOMATION_DATA_DIR = path.resolve(__dirname, "..", "..", "data", "automation");
export const TELEMETRY_LOG_FILE = path.join(AUTOMATION_DATA_DIR, "runtime_telemetry_log.json");

const MAX_EVENTS = 300;
const MAX_ACTIVE_ISSUES = 80;
const SAVE_DEBOUNCE_MS = 2500;

let _hooksInstalled = false;
let _watchdogTimer = null;
let _lagTimer = null;
let _saveTimer = null;
let _dirty = false;
let _startedAt = Date.now();
let _lastLagCheck = Date.now();
let _eventLoopLagMs = 0;

let _state = {
  version: 1,
  startedAt: new Date().toISOString(),
  updatedAt: null,
  events: [],
  issues: {}, // fingerprint -> { id, category, source, severity, message, detail, count, firstSeen, lastSeen, lastSeenMs, okSinceError, recovered, recoveredAt, recoveryProof }
  sourceHealth: {}, // source -> { okCount, errCount, warnCount, consecOk, lastStatus, lastMs, lastAt, lastError }
  counters: {
    totalEvents: 0,
    apiOk: 0,
    apiErr: 0,
    scanOk: 0,
    scanErr: 0,
    aiOk: 0,
    aiErr: 0,
    consoleWarn: 0,
    consoleErr: 0,
  },
  jobs: {
    scanner: { status: "IDLE", startedAtMs: 0, lastFinishedAtMs: 0, lastDurationMs: 0, lastNote: "" },
    learner: { status: "IDLE", startedAtMs: 0, lastFinishedAtMs: 0, lastDurationMs: 0, lastNote: "" },
    vault: { status: "IDLE", startedAtMs: 0, lastFinishedAtMs: 0, lastDurationMs: 0, lastNote: "" },
    gap: { status: "IDLE", startedAtMs: 0, lastFinishedAtMs: 0, lastDurationMs: 0, lastNote: "" },
    news: { status: "IDLE", startedAtMs: 0, lastFinishedAtMs: 0, lastDurationMs: 0, lastNote: "" },
    orderflow: { status: "IDLE", startedAtMs: 0, lastFinishedAtMs: 0, lastDurationMs: 0, lastNote: "" },
  },
  stuckAlerts: [],
  worldPackets: [], // latest real movement packets for VirtualAgentWorld canvas
};

let _externalStatusGetters = {
  getScannerRunning: () => false,
  getLearnerState: () => null,
  getVaultState: () => null,
  onFatalException: null,
};

function makeFingerprint(category, source, message) {
  const normalized = redactSecrets(message || "")
    .replace(/\(node:\d+\)/gi, "(node:<PID>)")
    .replace(/\bpid[=:]\s*\d+\b/gi, "pid:<PID>")
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[^\s]*/g, "<TS>")
    .replace(/\b\d{2}:\d{2}:\d{2}\b/g, "<TIME>")
    .replace(/\b\d{3,}ms\b/g, "<MS>")
    .replace(/\b\d+\.\d+\b/g, "<NUM>")
    .slice(0, 140);
  return crypto.createHash("sha1").update(`${category}|${source}|${normalized}`).digest("hex").slice(0, 12);
}

function scheduleSave() {
  _dirty = true;
  if (_saveTimer) return;
  _saveTimer = setTimeout(() => {
    _saveTimer = null;
    flushSentinelLog();
  }, SAVE_DEBOUNCE_MS);
  if (_saveTimer.unref) _saveTimer.unref();
}

export function flushSentinelLog() {
  if (!_dirty) return;
  try {
    ensureDir(AUTOMATION_DATA_DIR);
    _state.updatedAt = new Date().toISOString();
    writeJsonAtomic(TELEMETRY_LOG_FILE, {
      version: 1,
      startedAt: _state.startedAt,
      updatedAt: _state.updatedAt,
      counters: _state.counters,
      jobs: _state.jobs,
      stuckAlerts: _state.stuckAlerts,
      sourceHealth: _state.sourceHealth,
      issues: _state.issues,
      events: _state.events.slice(0, MAX_EVENTS),
    });
    _dirty = false;
  } catch {
    // never crash live trading on log flush error
  }
}

export function loadSentinelStateFromDisk() {
  const saved = readJsonSafe(TELEMETRY_LOG_FILE, null);
  if (!saved || typeof saved !== "object") return;
  _state.events = Array.isArray(saved.events) ? saved.events.slice(0, MAX_EVENTS) : [];
  _state.issues = saved.issues && typeof saved.issues === "object" ? saved.issues : {};
  _state.sourceHealth = saved.sourceHealth && typeof saved.sourceHealth === "object" ? saved.sourceHealth : {};
  if (saved.counters) _state.counters = { ..._state.counters, ...saved.counters };
}

function inferStations(category, source) {
  const s = String(source || "").toUpperCase();
  if (category === "RESTART" || s.includes("LIFECYCLE")) return { from: "PATCH_LAB", to: "API_GATE" };
  if (category === "PATCH" || s.includes("PATCH")) return { from: "PATCH_LAB", to: "FIX_BOARD" };
  if (category === "SEARCH" || s.includes("SEARCH")) return { from: "AI_ROUTER", to: "MACRO_GAP" };
  if (category === "DIALOGUE" || s.includes("DIALOGUE") || s.includes("SOLVER")) return { from: "JSON_VAULT", to: "AI_ROUTER" };
  if (category === "AI" || s.includes("RAG")) return { from: "AI_ROUTER", to: "JSON_VAULT" };
  if (category === "LEARN" || category === "VAULT") return { from: "LEARN_LAB", to: "JSON_VAULT" };
  if (category === "GAP" || category === "NEWS" || s.includes("MACRO") || s.includes("FII") || s.includes("MC_")) {
    return { from: "MACRO_GAP", to: "JSON_VAULT" };
  }
  if (category === "SCAN" || s.includes("SCANNER")) return { from: "SCANNER", to: "JSON_VAULT" };
  if (s.includes("ORDERFLOW") || s.includes("L2")) return { from: "ORDERFLOW", to: "SCANNER" };
  if (category === "API" || s.includes("UPSTOX") || s.includes("YAHOO") || s.includes("GROWW")) {
    return { from: "API_GATE", to: "SCANNER" };
  }
  return { from: "SENTINEL", to: "JSON_VAULT" };
}

/**
 * Record any REAL runtime event (never pass fabricated/placeholder messages).
 */
export function recordRuntimeEvent({
  category = "SYSTEM",
  source = "server",
  status = "INFO",
  ok = true,
  ms = null,
  message = "",
  detail = "",
  severity = null,
  meta = null,
} = {}) {
  const cleanMsg = redactSecrets(message).slice(0, 320);
  const cleanDetail = redactSecrets(detail).slice(0, 900);
  if (!cleanMsg) return null;

  const now = Date.now();
  const tsIst = new Date(now).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false });
  const sev = severity || (!ok ? (status === "STUCK" || status === "CRASH" ? "CRITICAL" : "HIGH") : status === "WARN" ? "MEDIUM" : "INFO");
  const entry = {
    id: `EV_${now}_${Math.random().toString(36).slice(2, 6)}`,
    tsMs: now,
    tsIst,
    category: String(category || "SYSTEM").toUpperCase(),
    source: String(source || "server"),
    status: String(status || (ok ? "OK" : "ERR")).toUpperCase(),
    ok: Boolean(ok),
    severity: sev,
    ms: ms != null ? Math.round(Number(ms)) : null,
    message: cleanMsg,
    detail: cleanDetail || undefined,
    meta: meta || undefined,
  };

  _state.events.unshift(entry);
  if (_state.events.length > MAX_EVENTS) _state.events.length = MAX_EVENTS;

  _state.counters.totalEvents += 1;
  if (entry.category === "API") {
    if (ok) _state.counters.apiOk += 1;
    else _state.counters.apiErr += 1;
  } else if (entry.category === "SCAN") {
    if (ok) _state.counters.scanOk += 1;
    else _state.counters.scanErr += 1;
  } else if (entry.category === "AI") {
    if (ok) _state.counters.aiOk += 1;
    else _state.counters.aiErr += 1;
  }
  if (entry.status === "WARN") _state.counters.consoleWarn += 1;
  if (!ok && entry.category === "ERROR") _state.counters.consoleErr += 1;

  // Per-source health tracking (powers auto OPEN -> FIXED_VERIFIED proof!)
  const prevSh = _state.sourceHealth[entry.source] || {
    okCount: 0,
    errCount: 0,
    warnCount: 0,
    consecOk: 0,
    lastStatus: "IDLE",
    lastMs: null,
    lastAt: null,
    lastError: null,
  };
  if (ok && entry.status !== "WARN") {
    prevSh.okCount += 1;
    prevSh.consecOk += 1;
  } else if (!ok) {
    prevSh.errCount += 1;
    prevSh.consecOk = 0;
    prevSh.lastError = cleanMsg;
  } else {
    prevSh.warnCount += 1;
  }
  prevSh.lastStatus = entry.status;
  prevSh.lastMs = entry.ms;
  prevSh.lastAt = tsIst;
  _state.sourceHealth[entry.source] = prevSh;

  // Track deduped issue records for failures & critical warnings
  if (!ok || entry.status === "STUCK" || entry.status === "TIMEOUT") {
    const fp = makeFingerprint(entry.category, entry.source, cleanMsg);
    const existing = _state.issues[fp];
    if (existing) {
      existing.count += 1;
      existing.lastSeen = new Date(now).toISOString();
      existing.lastSeenMs = now;
      existing.lastRawError = cleanMsg;
      existing.detail = cleanDetail || existing.detail;
      existing.okSinceError = 0;
      existing.recovered = false;
    } else {
      _state.issues[fp] = {
        id: fp,
        category: entry.category,
        source: entry.source,
        severity: sev,
        message: cleanMsg,
        lastRawError: cleanMsg,
        detail: cleanDetail || "",
        count: 1,
        firstSeen: new Date(now).toISOString(),
        lastSeen: new Date(now).toISOString(),
        lastSeenMs: now,
        okSinceError: 0,
        recovered: false,
        recoveredAt: null,
        recoveryProof: null,
      };
      // Prune oldest recovered issues if map grows past cap
      const keys = Object.keys(_state.issues);
      if (keys.length > MAX_ACTIVE_ISSUES) {
        keys
          .sort((a, b) => (_state.issues[a].lastSeenMs || 0) - (_state.issues[b].lastSeenMs || 0))
          .slice(0, keys.length - MAX_ACTIVE_ISSUES)
          .forEach((k) => { if (_state.issues[k].recovered) delete _state.issues[k]; });
      }
    }
  } else if (ok && entry.status !== "WARN") {
    // Healthy run on this source advances recovery proof for its open issues
    for (const iss of Object.values(_state.issues)) {
      if (iss.source === entry.source && !iss.recovered) {
        iss.okSinceError = (iss.okSinceError || 0) + 1;
        if (iss.okSinceError >= 2) {
          iss.recovered = true;
          iss.recoveredAt = new Date(now).toISOString();
          iss.recoveryProof = `${entry.source} returned ${entry.status} (${entry.ms ?? "--"}ms) x${iss.okSinceError} consecutively at ${tsIst} IST`;
        }
      }
    }
  }

  // Push animated packet for VirtualAgentWorld
  const route = inferStations(entry.category, entry.source);
  _state.worldPackets.unshift({
    id: entry.id,
    tsMs: now,
    from: route.from,
    to: route.to,
    ok: entry.ok,
    status: entry.status,
    label: `${entry.source}: ${entry.status}${entry.ms != null ? ` ${entry.ms}ms` : ""}`.slice(0, 38),
    category: entry.category,
  });
  if (_state.worldPackets.length > 24) _state.worldPackets.length = 24;

  scheduleSave();
  return entry;
}

export function markJobStart(jobName, note = "") {
  if (!_state.jobs[jobName]) {
    _state.jobs[jobName] = { status: "RUNNING", startedAtMs: 0, lastFinishedAtMs: 0, lastDurationMs: 0, lastNote: "" };
  }
  _state.jobs[jobName].status = "RUNNING";
  _state.jobs[jobName].startedAtMs = Date.now();
  _state.jobs[jobName].lastNote = redactSecrets(note).slice(0, 120);
}

export function markJobEnd(jobName, ok = true, note = "", emitEvent = false, category = "SYSTEM") {
  const j = _state.jobs[jobName] || { status: "IDLE", startedAtMs: Date.now(), lastFinishedAtMs: 0, lastDurationMs: 0, lastNote: "" };
  const dur = j.startedAtMs > 0 ? Date.now() - j.startedAtMs : 0;
  j.status = ok ? "IDLE" : "ERROR";
  j.lastFinishedAtMs = Date.now();
  j.lastDurationMs = dur;
  j.lastNote = redactSecrets(note).slice(0, 140);
  j.startedAtMs = 0;
  _state.jobs[jobName] = j;
  if (emitEvent || !ok) {
    recordRuntimeEvent({
      category,
      source: jobName,
      status: ok ? "OK" : "ERR",
      ok,
      ms: dur,
      message: note || `${jobName} ${ok ? "completed" : "failed"}`,
    });
  }
}

export function installProcessHooks() {
  if (_hooksInstalled) return;
  _hooksInstalled = true;

  const origErr = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  let _inHook = false;

  console.error = (...args) => {
    origErr(...args);
    if (_inHook) return;
    _inHook = true;
    try {
      const msg = args.map((a) => (a instanceof Error ? `${a.message}` : String(a))).join(" ");
      const stack = args.find((a) => a instanceof Error)?.stack || "";
      recordRuntimeEvent({
        category: "ERROR",
        source: "console.error",
        status: "ERR",
        ok: false,
        severity: "HIGH",
        message: msg,
        detail: stack.slice(0, 700),
      });
    } finally {
      _inHook = false;
    }
  };

  console.warn = (...args) => {
    origWarn(...args);
    if (_inHook) return;
    _inHook = true;
    try {
      const msg = args.map((a) => String(a)).join(" ");
      recordRuntimeEvent({
        category: "SYSTEM",
        source: "console.warn",
        status: "WARN",
        ok: true,
        severity: "MEDIUM",
        message: msg,
      });
    } finally {
      _inHook = false;
    }
  };

  process.on("unhandledRejection", (reason) => {
    const msg = reason instanceof Error ? reason.message : String(reason);
    const stack = reason instanceof Error ? String(reason.stack || "") : "";
    recordRuntimeEvent({
      category: "ERROR",
      source: "unhandledRejection",
      status: "CRASH",
      ok: false,
      severity: "CRITICAL",
      message: msg,
      detail: stack.slice(0, 700),
    });
  });

  process.on("uncaughtException", (err) => {
    recordRuntimeEvent({
      category: "ERROR",
      source: "uncaughtException",
      status: "CRASH",
      ok: false,
      severity: "CRITICAL",
      message: err?.message || String(err),
      detail: String(err?.stack || "").slice(0, 700),
    });
    flushSentinelLog();
    if (typeof _externalStatusGetters.onFatalException === "function") {
      try {
        _externalStatusGetters.onFatalException(err);
      } catch {
        setTimeout(() => process.exit(1), 500);
      }
    } else {
      // Controlled shutdown instead of remaining alive in potentially corrupted state
      setTimeout(() => process.exit(1), 800);
    }
  });
}

export function evaluateWatchdogOnce(now = Date.now()) {
  const alerts = [];
  const sc = _state.jobs.scanner;
  const isScanFlag = Boolean(_externalStatusGetters.getScannerRunning?.());
  if (sc.status === "RUNNING" && sc.startedAtMs > 0 && now - sc.startedAtMs > 30_000) {
    alerts.push({
      source: "scanner",
      code: "SCANNER_STUCK",
      message: `Scanner running > ${Math.round((now - sc.startedAtMs) / 1000)}s without finishing (note: ${sc.lastNote || "fetching"})`,
    });
  } else if (sc.lastFinishedAtMs > 0 && now - sc.lastFinishedAtMs > 55_000 && !isScanFlag) {
    alerts.push({
      source: "scanner",
      code: "SCANNER_OVERDUE",
      message: `No scanner cycle completed in ${Math.round((now - sc.lastFinishedAtMs) / 1000)}s`,
    });
  }

  const lState = _externalStatusGetters.getLearnerState?.();
  if (lState?.isRunning && _state.jobs.learner.startedAtMs > 0 && now - _state.jobs.learner.startedAtMs > 240_000) {
    alerts.push({
      source: "learner",
      code: "LEARNER_STUCK",
      message: `Learner running > ${Math.round((now - _state.jobs.learner.startedAtMs) / 1000)}s (phase: ${lState.phase || "--"})`,
    });
  }

  const vState = _externalStatusGetters.getVaultState?.();
  if (vState?.isRunning && _state.jobs.vault.startedAtMs > 0 && now - _state.jobs.vault.startedAtMs > 180_000) {
    alerts.push({
      source: "vault",
      code: "VAULT_STUCK",
      message: `Vault batch running > ${Math.round((now - _state.jobs.vault.startedAtMs) / 1000)}s (phase: ${vState.phase || "--"})`,
    });
  }

  if (_eventLoopLagMs > 600) {
    alerts.push({
      source: "event-loop",
      code: "HIGH_EVENT_LOOP_LAG",
      message: `Node event loop lag spiked to ${_eventLoopLagMs}ms`,
    });
  }

  const prevCodes = new Set(_state.stuckAlerts.map((a) => a.code));
  for (const a of alerts) {
    if (!prevCodes.has(a.code)) {
      recordRuntimeEvent({
        category: "ERROR",
        source: a.source,
        status: "STUCK",
        ok: false,
        severity: "CRITICAL",
        message: `${a.code}: ${a.message}`,
      });
    }
  }
  // If a previously stuck source cleared, mark healthy recovery tick
  for (const prev of _state.stuckAlerts) {
    if (!alerts.some((a) => a.code === prev.code)) {
      recordRuntimeEvent({
        category: prev.source === "scanner" ? "SCAN" : "SYSTEM",
        source: prev.source,
        status: "OK",
        ok: true,
        message: `${prev.code} cleared — execution resumed normally`,
      });
    }
  }

  _state.stuckAlerts = alerts;
  return alerts;
}

export function startRuntimeSentinel(externalGetters = {}) {
  _externalStatusGetters = { ..._externalStatusGetters, ...externalGetters };
  loadSentinelStateFromDisk();
  installProcessHooks();
  _startedAt = Date.now();

  if (!_lagTimer) {
    _lastLagCheck = Date.now();
    _lagTimer = setInterval(() => {
      const now = Date.now();
      _eventLoopLagMs = Math.max(0, now - _lastLagCheck - 2000);
      _lastLagCheck = now;
    }, 2000);
    if (_lagTimer.unref) _lagTimer.unref();
  }

  if (!_watchdogTimer) {
    _watchdogTimer = setInterval(() => {
      evaluateWatchdogOnce(Date.now());
      flushSentinelLog();
    }, 5000);
    if (_watchdogTimer.unref) _watchdogTimer.unref();
  }

  recordRuntimeEvent({
    category: "SYSTEM",
    source: "sentinel",
    status: "OK",
    ok: true,
    message: `Agent-1 Runtime Sentinel started (PID ${process.pid})`,
  });
}

export function getSentinelSnapshot(eventLimit = 80) {
  const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  const openRaw = Object.values(_state.issues).filter((i) => !i.recovered);
  const recoveredRaw = Object.values(_state.issues).filter((i) => i.recovered);
  return {
    agent: "AGENT-1 SENTINEL",
    online: true,
    pid: process.pid,
    uptimeSec: Math.round((Date.now() - _startedAt) / 1000),
    memoryMb: memMb,
    eventLoopLagMs: _eventLoopLagMs,
    updatedAt: _state.updatedAt || new Date().toISOString(),
    counters: { ..._state.counters },
    jobs: _state.jobs,
    stuckAlerts: _state.stuckAlerts,
    openRawIssueCount: openRaw.length,
    recoveredRawIssueCount: recoveredRaw.length,
    sourceHealth: _state.sourceHealth,
    issues: _state.issues,
    recentEvents: _state.events.slice(0, eventLimit),
    worldPackets: _state.worldPackets.slice(0, 16),
  };
}

export function getRawIssuesMap() {
  return _state.issues;
}

export function clearSentinelForTest() {
  _state.events = [];
  _state.issues = {};
  _state.stuckAlerts = [];
  _state.worldPackets = [];
  _state.sourceHealth = {};
}
