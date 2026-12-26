/**
 * Optional Python ML Sidecar Bridge (agent_platform/tools/ml_bridge.js)
 *
 * Connects Node/MCP agents cleanly to the local FastAPI LightGBM service (`127.0.0.1:8010`)
 * AND reads the persisted multi-JSON training report with freshness validation.
 */

import path from "path";
import { readJsonSafe } from "../../automation_agents/redactor.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";

const ML_REPORT_FILE = path.join(DASHBOARD_ROOT, "data", "shards", "ml_service", "model_report.json");
const ML_URL = process.env.ML_SERVICE_URL || "http://127.0.0.1:8010";

export function getLatestMlReport() {
  const rep = readJsonSafe(ML_REPORT_FILE, null);
  return rep || { ok: false, offlineReport: true, message: "Run `python -m ml_service.trainer` to generate ML report." };
}

export function checkMlReportFreshness(report, maxAgeHours = 168) {
  if (!report?.ok || !report?.trainedAt) {
    return { fresh: false, ageHours: null, reason: "Missing trainedAt timestamp or report unavailable" };
  }
  const trainedMs = Date.parse(report.trainedAt);
  if (!Number.isFinite(trainedMs)) {
    return { fresh: false, ageHours: null, reason: "Invalid trainedAt timestamp" };
  }
  const ageHours = Number(((Date.now() - trainedMs) / 3_600_000).toFixed(1));
  const fresh = ageHours >= 0 && ageHours <= maxAgeHours;
  return {
    fresh,
    ageHours,
    maxAgeHours,
    reason: fresh ? `Model fresh (${ageHours}h old)` : `Model stale (${ageHours}h > ${maxAgeHours}h)`,
  };
}

export async function getMlServiceHealth() {
  try {
    const res = await fetch(`${ML_URL}/health`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return { ok: false, online: false, status: res.status };
    const data = await res.json();
    return { ok: true, online: true, ...data };
  } catch (err) {
    return { ok: false, online: false, error: err?.message || "ML sidecar not running" };
  }
}

export async function scoreCandlesWithMlService(candles = []) {
  if (!Array.isArray(candles) || candles.length < 7) {
    return { ok: false, error: "Need at least 7 candles to score ML features" };
  }
  try {
    const res = await fetch(`${ML_URL}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candles }),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return { ok: false, error: `ML service HTTP ${res.status}` };
    return await res.json();
  } catch (err) {
    return { ok: false, online: false, report: getLatestMlReport(), error: err?.message || "ML sidecar offline" };
  }
}

/**
 * Call Python FastAPI `/quant-signal` with real symbol + candle bars.
 * NEVER substitutes validation AUC for a directional trade probability.
 */
export async function triggerMlRetrainIfNeeded({
  symbol = "NIFTY",
  maxFiles = 24,
  maxAgeHours = 24,
  force = false,
} = {}) {
  const prev = getLatestMlReport();
  const freshness = checkMlReportFreshness(prev, maxAgeHours);
  if (!force && freshness.fresh) {
    return { ok: true, skipped: true, reason: freshness.reason, freshness, report: prev };
  }
  const health = await getMlServiceHealth();
  if (!health?.online) {
    return { ok: false, online: false, skipped: true, reason: health?.error || "ML sidecar offline", freshness };
  }
  const prevAuc = prev?.metrics?.valAuc ?? prev?.valAuc ?? null;
  try {
    const res = await fetch(`${ML_URL}/train`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol: String(symbol || "NIFTY").toUpperCase(), max_files: Math.max(8, Number(maxFiles || 24)) }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      return { ok: false, online: true, trained: false, error: `ML /train HTTP ${res.status}`, previousAuc: prevAuc };
    }
    const data = await res.json();
    const newAuc = data?.metrics?.valAuc ?? data?.valAuc ?? null;
    return {
      ok: Boolean(data?.ok),
      online: true,
      trained: Boolean(data?.ok),
      previousAuc: prevAuc,
      newAuc,
      report: data,
    };
  } catch (err) {
    return { ok: false, online: true, trained: false, error: err?.message || "ML /train failed", previousAuc: prevAuc };
  }
}

export async function fetchQuantSignalFromMlService({ symbol = "NIFTY", candles = [] } = {}) {
  const report = getLatestMlReport();
  const freshness = checkMlReportFreshness(report);
  if (!Array.isArray(candles) || candles.length < 16) {
    return {
      ok: false,
      symbol: String(symbol || "NIFTY").toUpperCase(),
      mlProbUp: null,
      freshness,
      error: `Need >=16 candles for /quant-signal (got ${Array.isArray(candles) ? candles.length : 0})`,
    };
  }
  try {
    const res = await fetch(`${ML_URL}/quant-signal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol: String(symbol || "NIFTY").toUpperCase(), candles: candles.slice(-120) }),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) {
      return { ok: false, symbol, mlProbUp: null, freshness, error: `ML /quant-signal HTTP ${res.status}` };
    }
    const data = await res.json();
    return {
      ...data,
      mlProbUp: data?.mlProbUp != null && Number.isFinite(Number(data.mlProbUp)) ? Number(data.mlProbUp) : null,
      freshness,
    };
  } catch (err) {
    return {
      ok: false,
      online: false,
      symbol: String(symbol || "NIFTY").toUpperCase(),
      mlProbUp: null,
      freshness,
      error: err?.message || "ML sidecar offline",
    };
  }
}
