/**
 * Weak 2Y Vault Bucket Rehabilitation Scanner (src/workforce/weak_bucket_rehab.js)
 *
 * Audits every negative 2Y Vault playbook bucket (`vaultStats.netPnl < 0`) and evaluates
 * eligible candle-compatible strategies from the 54-strategy library using walk-forward
 * validation with the 15% blind tail strictly sealed.
 * NEVER forces an unprofitable recommendation — returns `KEEP_BLOCKED_NO_EDGE` if no
 * candidate beats the blind-holdout profitability bar (netPnl > 0, PF >= 1.15, trades >= 3).
 */

import { upsertKnowledgeDocument } from "../agent_platform/repository/vector_rag_store.js";
import { readJsonSafe } from "../automation_agents/redactor.js";
import { getExecutableStrategy, getStrategyCatalog } from "../trading/strategy_catalog.js";
import { loadVaultCandlesForBacktest, runWalkForwardBacktest } from "../trading/strategy_contract.js";
import { STRATEGY_PLAYBOOK_FILE } from "../trading/strategy_library.js";
import { recordIntelligenceEntry, TRACKER_CATEGORIES } from "./intelligence_tracker.js";
import { getWorkforceDb } from "./workforce_db.js";

const META_KEY = "weak_bucket_rehab_latest";
let _memReport = null;

function readWeakBucketsFromPlaybook() {
  const pb = readJsonSafe(STRATEGY_PLAYBOOK_FILE, {});
  const out = [];
  for (const [symbol, regs] of Object.entries(pb?.playbook || {})) {
    for (const [regime, slot] of Object.entries(regs || {})) {
      const netPnl = Number(slot?.vaultStats?.netPnl ?? 0);
      if (netPnl < 0) {
        out.push({
          bucket: `${symbol}.${regime}`,
          symbol,
          regime,
          vaultNetPnl: Number(netPnl.toFixed(2)),
          trades: Number(slot?.vaultStats?.trades || 0),
        });
      }
    }
  }
  return out.sort((a, b) => a.vaultNetPnl - b.vaultNetPnl);
}

export function runWeakBucketRehabScan({
  maxVaultFiles = 28,
  maxCandidatesPerBucket = 10,
  customCandlesBySymbol = null,
} = {}) {
  let buckets = readWeakBucketsFromPlaybook();
  if (!buckets.length && customCandlesBySymbol) {
    buckets = Object.keys(customCandlesBySymbol).map((symbol) => ({
      bucket: `${symbol}.TRENDING`,
      symbol,
      regime: "TRENDING",
      vaultNetPnl: -1000,
      trades: 10,
    }));
  }

  const eligibleStrategies = getStrategyCatalog()
    .filter((s) => s.enabled && s.dataAvailability === "HISTORICAL_CANDLES_AVAILABLE")
    .slice(0, Math.max(3, Math.min(20, maxCandidatesPerBucket)));

  const candlesCache = new Map();
  const results = [];

  for (const b of buckets) {
    let candles = customCandlesBySymbol?.[b.symbol] || null;
    if (!candles) {
      if (!candlesCache.has(b.symbol)) {
        const loaded = loadVaultCandlesForBacktest(b.symbol, { maxFiles: maxVaultFiles, split: "ALL" });
        candlesCache.set(b.symbol, loaded?.ok && loaded.candles?.length >= 60 ? loaded.candles : []);
      }
      candles = candlesCache.get(b.symbol);
    }

    if (!candles || candles.length < 60) {
      results.push({
        ...b,
        recommendation: "KEEP_BLOCKED_NO_DATA",
        testedCount: 0,
        bestCandidate: null,
        note: `Insufficient candles (${candles?.length || 0}) for walk-forward rehab.`,
      });
      continue;
    }

    const tested = [];
    for (const st of eligibleStrategies) {
      const exec = getExecutableStrategy(st.strategyId);
      if (!exec) continue;
      try {
        const wf = runWalkForwardBacktest({
          strategy: exec,
          candles,
          symbol: b.symbol,
          timeframe: "5m",
          folds: 3,
        });
        if (!wf?.ok) continue;
        const bm = wf.blindMetrics || wf.metrics || {};
        const om = wf.oosMetrics || {};
        tested.push({
          strategyId: st.strategyId,
          name: st.name,
          category: st.category,
          blindTrades: Number(bm.trades || 0),
          blindNetPnl: Number(bm.netPnl || 0),
          blindPf: bm.profitFactor != null ? Number(bm.profitFactor) : null,
          oosNetPnl: Number(om.netPnl || 0),
        });
      } catch { /* skip broken candidate */ }
    }

    const passing = tested
      .filter((t) => t.blindTrades >= 3 && t.blindNetPnl > 0 && Number(t.blindPf || 0) >= 1.15)
      .sort((a, b2) => b2.blindNetPnl - a.blindNetPnl);

    const best = passing[0] || null;
    const recommendation = best ? "CANDIDATE_FOUND" : "KEEP_BLOCKED_NO_EDGE";
    results.push({
      ...b,
      recommendation,
      testedCount: tested.length,
      passingCount: passing.length,
      bestCandidate: best,
      topTested: [...tested].sort((a, b2) => b2.blindNetPnl - a.blindNetPnl).slice(0, 3),
    });
  }

  const report = {
    ok: true,
    scannedAt: new Date().toISOString(),
    bucketCount: results.length,
    candidatesFound: results.filter((r) => r.recommendation === "CANDIDATE_FOUND").length,
    keptBlocked: results.filter((r) => r.recommendation.startsWith("KEEP_BLOCKED")).length,
    buckets: results,
  };

  _memReport = report;
  const db = getWorkforceDb();
  if (db) {
    try {
      db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES (?, ?)").run(META_KEY, JSON.stringify(report));
    } catch { /* ignore */ }
  }

  const summary = results.map((r) =>
    `${r.bucket}: ${r.recommendation}${r.bestCandidate ? ` (${r.bestCandidate.strategyId} Blind ₹${r.bestCandidate.blindNetPnl}, PF ${r.bestCandidate.blindPf})` : ""}`
  ).join(" · ");

  try {
    upsertKnowledgeDocument({
      id: "weak_bucket_rehab_latest",
      namespace: "strategy_insights",
      sourcePath: "workforce/weak_bucket_rehab",
      kind: "STRATEGY_INSIGHT",
      text: `Weak 2Y Vault Bucket Rehab (${report.bucketCount} buckets, ${report.candidatesFound} candidate(s) passed blind holdout): ${summary}`,
      meta: { scannedAt: report.scannedAt, candidatesFound: report.candidatesFound },
      verified: false,
      qualityScore: 0.78,
    });
  } catch { /* non-blocking */ }

  recordIntelligenceEntry({
    category: TRACKER_CATEGORIES.STRATEGY_EVOLUTION,
    roleId: "BACKTEST_ENGINEER",
    title: `Weak Bucket Rehab (${report.candidatesFound}/${report.bucketCount} candidates)`,
    summary: summary || "No negative 2Y Vault buckets found.",
    status: report.candidatesFound > 0 ? "CANDIDATE_FOUND" : "KEEP_BLOCKED",
    score: report.candidatesFound,
    evidenceRefs: results.map((r) => r.bucket).slice(0, 6),
    meta: { bucketCount: report.bucketCount, candidatesFound: report.candidatesFound },
  });

  return report;
}

export function getLatestWeakBucketRehabReport() {
  if (_memReport) return _memReport;
  const db = getWorkforceDb();
  if (db) {
    try {
      const row = db.prepare("SELECT value FROM wf_meta WHERE key = ?").get(META_KEY);
      if (row?.value) {
        _memReport = JSON.parse(row.value);
        return _memReport;
      }
    } catch { /* ignore */ }
  }
  return null;
}
