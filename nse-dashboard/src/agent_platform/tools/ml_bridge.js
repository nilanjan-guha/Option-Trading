/**
 * Optional Python ML Sidecar Bridge (agent_platform/tools/ml_bridge.js)
 *
 * Connects Node/MCP agents cleanly to the local FastAPI LightGBM service (`127.0.0.1:8010`)
 * AND reads the persisted multi-JSON training report without blocking when the ML sidecar is stopped.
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
