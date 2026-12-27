/**
 * Multi-JSON Sharded Market Store & Large-Dataset Query Adapter (No SQL Server Needed!)
 * (agent_platform/data_store/json_shard_store.js)
 *
 * Stores append/time-series records cleanly in sharded monthly/symbol JSON files under `data/shards/`
 * and provides lightweight paginated/filtered queries over large cached market JSON files
 * so AI agents inspect exact records without ever overflowing context windows.
 */

import fs from "fs";
import path from "path";
import { ensureDir, readJsonSafe, writeJsonAtomic } from "../../automation_agents/redactor.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";

export const DATA_DIR = path.join(DASHBOARD_ROOT, "data");
export const SHARDS_DIR = path.join(DATA_DIR, "shards");

function safeShardPath(namespace, key) {
  const cleanNs = String(namespace || "misc").replace(/[^a-zA-Z0-9_-]/g, "");
  const cleanKey = String(key || "default").replace(/[^a-zA-Z0-9_.-]/g, "");
  const dir = path.join(SHARDS_DIR, cleanNs);
  ensureDir(dir);
  return path.join(dir, `${cleanKey}.json`);
}

export function appendToJsonShard(namespace, key, record, { maxItems = 500, dedupeField = "id" } = {}) {
  const file = safeShardPath(namespace, key);
  const existing = readJsonSafe(file, []);
  const list = Array.isArray(existing) ? existing : [];
  if (dedupeField && record?.[dedupeField] != null) {
    const idx = list.findIndex((x) => x?.[dedupeField] === record[dedupeField]);
    if (idx >= 0) list[idx] = record;
    else list.unshift(record);
  } else {
    list.unshift(record);
  }
  const bounded = list.slice(0, maxItems);
  writeJsonAtomic(file, bounded);
  return { ok: true, file: path.relative(DASHBOARD_ROOT, file).replace(/\\/g, "/"), count: bounded.length };
}

export function queryJsonShard(namespace, key = null, { symbol = null, limit = 40, offset = 0 } = {}) {
  const dir = path.join(SHARDS_DIR, String(namespace || "misc").replace(/[^a-zA-Z0-9_-]/g, ""));
  if (!fs.existsSync(dir)) return { ok: true, shardFiles: [], total: 0, records: [] };

  const files = key
    ? [`${String(key).replace(/[^a-zA-Z0-9_.-]/g, "")}.json`].filter((f) => fs.existsSync(path.join(dir, f)))
    : fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort().reverse();

  let combined = [];
  for (const f of files.slice(0, 6)) {
    const arr = readJsonSafe(path.join(dir, f), []);
    if (Array.isArray(arr)) combined.push(...arr);
  }
  if (symbol) {
    const sym = String(symbol).toUpperCase();
    combined = combined.filter((r) => String(r?.symbol || "").toUpperCase() === sym);
  }
  const slice = combined.slice(Math.max(0, offset), Math.max(0, offset) + Math.min(120, Math.max(1, limit)));
  return { ok: true, shardFiles: files, total: combined.length, records: slice };
}

const _largeArtifactCache = new Map();

function readLargeArtifactCached(cleanName, absPath) {
  const stat = fs.statSync(absPath);
  const sizeKb = Math.round(stat.size / 1024);
  const cached = _largeArtifactCache.get(cleanName);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached;
  }
  const parsed = readJsonSafe(absPath, null);
  if (!parsed) return null;

  const entry = { mtimeMs: stat.mtimeMs, size: stat.size, sizeKb, parsed: null, datasetSummary: null, vaultSummary: null };
  if (cleanName === "dataset_cache.json") {
    const datasets = Array.isArray(parsed.datasets) ? parsed.datasets : [];
    entry.datasetSummary = {
      updatedAt: parsed.updatedAt || null,
      items: datasets.map((d) => ({
        symbol: d.symbol,
        candles5m: d.candles5m?.length || d.candles?.length || 0,
        candles15m: d.candles15m?.length || 0,
        optionStrikeCount: d.optionCandles ? Object.keys(d.optionCandles).length : 0,
        firstTs: d.candles5m?.[0]?.ts || d.candles?.[0]?.ts || null,
        lastTs: d.candles5m?.at(-1)?.ts || d.candles?.at(-1)?.ts || null,
      })),
    };
  } else if (cleanName === "vault_manifest.json") {
    const units = Object.values(parsed.units || {});
    entry.vaultSummary = {
      vaultRound: parsed.vaultRound || 1,
      vaultProgressPct: parsed.vaultProgressPct ?? 0,
      strategyScanPct: parsed.strategyScanPct ?? 0,
      totalUnits: parsed.totalUnits ?? units.length,
      completedUnits: units.filter((u) => u.status === "DONE" || u.status === "COMPLETE").length,
      pendingUnits: units.filter((u) => u.status === "PENDING").length,
      totalHistBars: parsed.totalHistBars || parsed.totalHistCandles || 0,
      unitsLite: units.map((u) => ({ id: u.id, symbol: u.symbol, expiry: u.expiry, status: u.status, bars: u.bars || 0 })),
    };
  } else {
    entry.parsed = parsed;
  }

  _largeArtifactCache.delete(cleanName);
  _largeArtifactCache.set(cleanName, entry);
  if (_largeArtifactCache.size > 8) {
    const oldest = _largeArtifactCache.keys().next().value;
    if (oldest) _largeArtifactCache.delete(oldest);
  }
  return entry;
}

/**
 * Bounded read-only queries against large market JSON artifacts (dataset_cache, vault_manifest, learned_patterns, etc.).
 * Uses an (mtimeMs, size) cache so multi-MB files do not stall the Node event loop on repeated reads.
 */
export function queryLargeMarketArtifact(artifactName, { symbol = null, limit = 15 } = {}) {
  const allowed = new Set([
    "dataset_cache.json",
    "vault_manifest.json",
    "learned_patterns.json",
    "gap_predictions.json",
    "live_behavior_memory.json",
    "live_trade_memory.json",
    "strategy_playbook.json",
    "strategy_config.json",
  ]);
  const cleanName = path.basename(String(artifactName || ""));
  if (!allowed.has(cleanName)) {
    return { ok: false, error: `Unsupported market artifact '${cleanName}'` };
  }
  const abs = path.join(DATA_DIR, cleanName);
  if (!fs.existsSync(abs)) return { ok: false, error: `${cleanName} not found on disk` };
  const entry = readLargeArtifactCached(cleanName, abs);
  if (!entry) return { ok: false, error: `Invalid JSON in ${cleanName}` };

  const { sizeKb } = entry;
  const symUp = symbol ? String(symbol).toUpperCase() : null;
  if (cleanName === "dataset_cache.json" && entry.datasetSummary) {
    const filtered = symUp
      ? entry.datasetSummary.items.filter((d) => String(d?.symbol || "").toUpperCase() === symUp)
      : entry.datasetSummary.items;
    return {
      ok: true,
      artifact: cleanName,
      sizeKb,
      updatedAt: entry.datasetSummary.updatedAt,
      seriesCount: filtered.length,
      summary: filtered,
    };
  }

  if (cleanName === "vault_manifest.json" && entry.vaultSummary) {
    const v = entry.vaultSummary;
    return {
      ok: true,
      artifact: cleanName,
      sizeKb,
      vaultRound: v.vaultRound,
      vaultProgressPct: v.vaultProgressPct,
      strategyScanPct: v.strategyScanPct,
      totalUnits: v.totalUnits,
      completedUnits: v.completedUnits,
      pendingUnits: v.pendingUnits,
      totalHistBars: v.totalHistBars,
      sampleUnits: v.unitsLite.slice(0, limit),
    };
  }

  const parsed = entry.parsed;
  if (Array.isArray(parsed)) {
    const rows = symUp ? parsed.filter((r) => String(r?.symbol || "").toUpperCase() === symUp) : parsed;
    return { ok: true, artifact: cleanName, sizeKb, total: rows.length, records: rows.slice(0, limit) };
  }

  return {
    ok: true,
    artifact: cleanName,
    sizeKb,
    keys: Object.keys(parsed),
    preview: JSON.parse(JSON.stringify(parsed, (k, v) => (Array.isArray(v) && v.length > limit ? v.slice(0, limit) : v))),
  };
}
