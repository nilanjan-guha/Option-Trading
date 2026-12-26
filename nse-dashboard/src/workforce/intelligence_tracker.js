/**
 * Unified Goal, Decision, Mistake-Guard & Research Tracker
 * (src/workforce/intelligence_tracker.js)
 *
 * Leaf module (zero circular deps with chief_orchestrator / autopilot / signals / loss investigator).
 * Persists a single chronological ledger in `wf_intelligence_ledger` (WAL SQLite with ring-buffer fallback)
 * covering live market signals, AI trade briefs, mistake-prevention guards, distilled web research,
 * bounded strategy evolutions, autopilot goal checks, and trade outcomes.
 */

import crypto from "crypto";
import { getVectorRagStats } from "../agent_platform/repository/vector_rag_store.js";
import { getStrategyCatalog } from "../trading/strategy_catalog.js";
import { MISSION_CHARTER, PRIMARY_MOTIVE_SHORT } from "./mission_charter.js";
import { getWorkforceDb } from "./workforce_db.js";

export const TRACKER_CATEGORIES = {
  SIGNAL_VERDICT: "SIGNAL_VERDICT",
  LIVE_TRADE_BRIEF: "LIVE_TRADE_BRIEF",
  MISTAKE_GUARD: "MISTAKE_GUARD",
  RESEARCH_SYNTHESIS: "RESEARCH_SYNTHESIS",
  STRATEGY_EVOLUTION: "STRATEGY_EVOLUTION",
  AUTOPILOT_GOAL_CHECK: "AUTOPILOT_GOAL_CHECK",
  TRADE_OUTCOME: "TRADE_OUTCOME",
};

const VALID_CATEGORIES = new Set(Object.values(TRACKER_CATEGORIES));
const _memEntries = [];
const MEM_CAP = 400;

function safeJsonParse(raw, fallback) {
  if (raw == null) return fallback;
  if (typeof raw === "object") return raw;
  try { return JSON.parse(raw); } catch { return fallback; }
}

function hydrateRow(row) {
  if (!row) return null;
  return {
    entryId: row.entry_id,
    category: row.category,
    symbol: row.symbol || "",
    roleId: row.role_id || "CHIEF_ORCHESTRATOR",
    title: row.title || "",
    summary: row.summary || "",
    status: row.status || "RECORDED",
    score: row.score == null ? null : Number(row.score),
    dedupeKey: row.dedupe_key || "",
    evidenceRefs: safeJsonParse(row.evidence_refs_json, []),
    meta: safeJsonParse(row.meta_json, {}),
    createdAt: row.created_at,
  };
}

/**
 * Record a structured intelligence event into the unified ledger.
 * Supports optional time-window deduplication via `dedupeKey` + `dedupeWindowMs`.
 */
export function recordIntelligenceEntry({
  category,
  symbol = "",
  roleId = "CHIEF_ORCHESTRATOR",
  title,
  summary = "",
  status = "RECORDED",
  score = null,
  evidenceRefs = [],
  meta = {},
  dedupeKey = "",
  dedupeWindowMs = 0,
} = {}) {
  const cat = String(category || "").toUpperCase();
  if (!VALID_CATEGORIES.has(cat)) {
    return { ok: false, error: `Invalid tracker category: ${cat}` };
  }
  const cleanTitle = String(title || "").trim().slice(0, 180);
  if (!cleanTitle) {
    return { ok: false, error: "title is required" };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const sym = String(symbol || "").trim().toUpperCase().slice(0, 24);
  const role = String(roleId || "CHIEF_ORCHESTRATOR").trim().toUpperCase().slice(0, 48);
  const cleanSummary = String(summary || "").trim().slice(0, 600);
  const cleanStatus = String(status || "RECORDED").trim().toUpperCase().slice(0, 40);
  const cleanScore = score != null && Number.isFinite(Number(score)) ? Number(score) : null;
  const cleanKey = String(dedupeKey || "").trim().slice(0, 140);
  const refs = Array.isArray(evidenceRefs) ? evidenceRefs.map((r) => String(r).slice(0, 160)).slice(0, 8) : [];
  const metaObj = meta && typeof meta === "object" ? meta : {};

  const db = getWorkforceDb();
  if (db) {
    try {
      if (cleanKey && dedupeWindowMs > 0) {
        const prev = db.prepare(
          "SELECT * FROM wf_intelligence_ledger WHERE dedupe_key = ? ORDER BY seq DESC LIMIT 1"
        ).get(cleanKey);
        if (prev?.created_at) {
          const prevMs = Date.parse(prev.created_at);
          if (Number.isFinite(prevMs) && nowMs - prevMs < dedupeWindowMs) {
            return { ok: true, deduped: true, entry: hydrateRow(prev) };
          }
        }
      }

      const entryId = `INT-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
      db.prepare(`
        INSERT INTO wf_intelligence_ledger (
          entry_id, category, symbol, role_id, title, summary, status, score,
          dedupe_key, evidence_refs_json, meta_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        entryId,
        cat,
        sym,
        role,
        cleanTitle,
        cleanSummary,
        cleanStatus,
        cleanScore,
        cleanKey,
        JSON.stringify(refs),
        JSON.stringify(metaObj),
        nowIso
      );

      return {
        ok: true,
        deduped: false,
        entry: {
          entryId,
          category: cat,
          symbol: sym,
          roleId: role,
          title: cleanTitle,
          summary: cleanSummary,
          status: cleanStatus,
          score: cleanScore,
          dedupeKey: cleanKey,
          evidenceRefs: refs,
          meta: metaObj,
          createdAt: nowIso,
        },
      };
    } catch (err) {
      return { ok: false, error: err?.message || "SQLite insert failed" };
    }
  }

  // In-memory ring buffer fallback
  if (cleanKey && dedupeWindowMs > 0) {
    const prev = _memEntries.find((e) => e.dedupeKey === cleanKey);
    if (prev && nowMs - Date.parse(prev.createdAt) < dedupeWindowMs) {
      return { ok: true, deduped: true, entry: prev };
    }
  }

  const entry = {
    entryId: `INT-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
    category: cat,
    symbol: sym,
    roleId: role,
    title: cleanTitle,
    summary: cleanSummary,
    status: cleanStatus,
    score: cleanScore,
    dedupeKey: cleanKey,
    evidenceRefs: refs,
    meta: metaObj,
    createdAt: nowIso,
  };
  _memEntries.unshift(entry);
  if (_memEntries.length > MEM_CAP) _memEntries.length = MEM_CAP;
  return { ok: true, deduped: false, entry };
}

/**
 * Query entries from the unified ledger ordered newest-first.
 */
export function listIntelligenceLedger({ category = null, symbol = null, limit = 50 } = {}) {
  const maxN = Math.min(200, Math.max(1, Number(limit || 50)));
  const cat = category ? String(category).trim().toUpperCase() : null;
  const sym = symbol ? String(symbol).trim().toUpperCase() : null;

  const db = getWorkforceDb();
  if (db) {
    try {
      const clauses = [];
      const params = [];
      if (cat && cat !== "ALL") {
        clauses.push("category = ?");
        params.push(cat);
      }
      if (sym) {
        clauses.push("symbol = ?");
        params.push(sym);
      }
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      params.push(maxN);
      return db.prepare(`SELECT * FROM wf_intelligence_ledger ${where} ORDER BY seq DESC LIMIT ?`).all(...params).map(hydrateRow);
    } catch {
      return [];
    }
  }

  return _memEntries
    .filter((e) => (!cat || cat === "ALL" || e.category === cat) && (!sym || e.symbol === sym))
    .slice(0, maxN);
}

/**
 * Build the unified Goal & Intelligence Tracker scorecard + grouped views.
 */
export function getIntelligenceTrackerSnapshot({ limit = 35 } = {}) {
  const db = getWorkforceDb();
  let totalTracked = 0;
  let signalsLogged = 0;
  let actionableSignals = 0;
  let mistakeGuardsActive = 0;
  let researchDistilled = 0;
  let strategyAttempts = 0;
  let strategiesImproved = 0;
  let autopilotChecks = 0;
  let lastActivityAt = null;

  if (db) {
    try {
      const counts = db.prepare("SELECT category, COUNT(*) AS cnt FROM wf_intelligence_ledger GROUP BY category").all();
      const map = Object.fromEntries(counts.map((r) => [r.category, Number(r.cnt || 0)]));
      totalTracked = Object.values(map).reduce((a, b) => a + b, 0);
      signalsLogged = (map.SIGNAL_VERDICT || 0) + (map.LIVE_TRADE_BRIEF || 0);
      mistakeGuardsActive = map.MISTAKE_GUARD || 0;
      researchDistilled = map.RESEARCH_SYNTHESIS || 0;
      strategyAttempts = map.STRATEGY_EVOLUTION || 0;
      autopilotChecks = map.AUTOPILOT_GOAL_CHECK || 0;

      const actRow = db.prepare(
        "SELECT COUNT(*) AS cnt FROM wf_intelligence_ledger WHERE category = 'SIGNAL_VERDICT' AND status IN ('BUY CE', 'BUY PE')"
      ).get();
      actionableSignals = Number(actRow?.cnt || 0);

      const impRow = db.prepare(
        "SELECT COUNT(*) AS cnt FROM wf_intelligence_ledger WHERE category = 'STRATEGY_EVOLUTION' AND status = 'APPROVED'"
      ).get();
      strategiesImproved = Number(impRow?.cnt || 0);

      const lastRow = db.prepare("SELECT created_at FROM wf_intelligence_ledger ORDER BY seq DESC LIMIT 1").get();
      lastActivityAt = lastRow?.created_at || null;
    } catch { /* non-blocking */ }
  } else {
    totalTracked = _memEntries.length;
    signalsLogged = _memEntries.filter((e) => e.category === "SIGNAL_VERDICT" || e.category === "LIVE_TRADE_BRIEF").length;
    actionableSignals = _memEntries.filter((e) => e.category === "SIGNAL_VERDICT" && (e.status === "BUY CE" || e.status === "BUY PE")).length;
    mistakeGuardsActive = _memEntries.filter((e) => e.category === "MISTAKE_GUARD").length;
    researchDistilled = _memEntries.filter((e) => e.category === "RESEARCH_SYNTHESIS").length;
    strategyAttempts = _memEntries.filter((e) => e.category === "STRATEGY_EVOLUTION").length;
    strategiesImproved = _memEntries.filter((e) => e.category === "STRATEGY_EVOLUTION" && e.status === "APPROVED").length;
    autopilotChecks = _memEntries.filter((e) => e.category === "AUTOPILOT_GOAL_CHECK").length;
    lastActivityAt = _memEntries[0]?.createdAt || null;
  }

  let ragStats = { totalChunks: 0, verifiedChunks: 0 };
  try {
    ragStats = getVectorRagStats() || ragStats;
  } catch { /* ignore */ }

  let strategyCount = 0;
  try {
    strategyCount = getStrategyCatalog().length;
  } catch { /* ignore */ }

  const activeMistakeGuards = listIntelligenceLedger({ category: TRACKER_CATEGORIES.MISTAKE_GUARD, limit: 8 });
  const recentTimeline = listIntelligenceLedger({ limit });
  const recentSignals = listIntelligenceLedger({ category: TRACKER_CATEGORIES.SIGNAL_VERDICT, limit: 10 });
  const recentResearch = listIntelligenceLedger({ category: TRACKER_CATEGORIES.RESEARCH_SYNTHESIS, limit: 8 });
  const recentStrategyRuns = listIntelligenceLedger({ category: TRACKER_CATEGORIES.STRATEGY_EVOLUTION, limit: 8 });

  return {
    goal: {
      primaryMotive: PRIMARY_MOTIVE_SHORT,
      advisoryOnly: true,
      charterVersion: MISSION_CHARTER.version,
      trackedStrategies: strategyCount,
    },
    scorecard: {
      totalTracked,
      signalsLogged,
      actionableSignals,
      mistakeGuardsActive,
      researchDistilled,
      strategiesImproved,
      strategyAttempts,
      verifiedRagChunks: Number(ragStats.verifiedChunks || 0),
      totalRagChunks: Number(ragStats.totalChunks || 0),
      autopilotChecks,
      lastActivityAt,
    },
    activeMistakeGuards,
    recentSignals,
    recentResearch,
    recentStrategyRuns,
    recentTimeline,
    updatedAt: new Date().toISOString(),
  };
}
