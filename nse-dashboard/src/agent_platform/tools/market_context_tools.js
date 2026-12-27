/**
 * Market & Strategy Learning Intelligence Context Tools (agent_platform/tools/market_context_tools.js)
 *
 * Bridges Agent A (Lead Engineer) & MCP Server to live trading state + historical/learning JSON shards
 * cleanly via dependency-injected getters (zero circular server imports).
 */

import fs from "fs";
import path from "path";
import { getRagTrackerSnapshot } from "../../automation_agents/rag_issue_agent.js";
import { getSentinelSnapshot } from "../../automation_agents/runtime_sentinel.js";
import { readJsonSafe } from "../../automation_agents/redactor.js";
import { learnerState, loadLearnedPatterns, loadLiveTradeMemory } from "../../learning/learner.js";
import { loadStrategyConfig } from "../../trading/strategy.js";
import { loadStrategyPlaybook } from "../../trading/strategy_library.js";
import { queryJsonShard, queryLargeMarketArtifact } from "../data_store/json_shard_store.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";
import { getObscuraStatus } from "./obscura_browser.js";

let _runtimeAccessors = {
  getScannerState: () => ({ lastScan: "--", results: {} }),
  getMacroContext: () => ({}),
  getOrderFlowIntel: () => ({}),
  getGrowwSnapshot: () => null,
  getGapSnapshot: () => null,
  getIndexCandles: () => [],
  getOptionChainRows: () => null,
};

export function registerTradingRuntimeAccessors(accessors = {}) {
  _runtimeAccessors = { ..._runtimeAccessors, ...accessors };
}

export function getIndexCandlesSnapshot(symbol = "NIFTY") {
  const sym = String(symbol || "NIFTY").toUpperCase();
  const bars = _runtimeAccessors.getIndexCandles?.(sym);
  return Array.isArray(bars) ? bars : [];
}

export function getOptionChainSnapshot(symbol = "NIFTY") {
  const sym = String(symbol || "NIFTY").toUpperCase();
  const oc = _runtimeAccessors.getOptionChainRows?.(sym);
  return oc && typeof oc === "object" ? oc : null;
}

export function getMarketSnapshot({ symbol = null } = {}) {
  const macro = _runtimeAccessors.getMacroContext?.() || {};
  const gap = _runtimeAccessors.getGapSnapshot?.() || null;
  const ds = queryLargeMarketArtifact("dataset_cache.json", { symbol });
  const sc = _runtimeAccessors.getScannerState?.() || { results: {} };
  const cfg = loadStrategyConfig();
  const symFilter = symbol ? String(symbol).toUpperCase() : null;
  const cfgSyms = (cfg?.pairs || []).map((p) => String(p.symbol).toUpperCase());
  const allSyms = [...new Set([...cfgSyms, ...Object.keys(sc?.results || {}).map((s) => String(s).toUpperCase())])];
  const targetSyms = symFilter ? [symFilter] : (allSyms.length ? allSyms : ["NIFTY", "BANKNIFTY", "SENSEX"]);
  const macroIndicesMap = new Map(
    (Array.isArray(macro?.indices) ? macro.indices : []).map((idx) => [String(idx.symbol || "").toUpperCase(), idx])
  );
  const indices = [];
  const spotsBySymbol = {};
  for (const s of targetSyms) {
    const sr = sc?.results?.[s];
    const oc = _runtimeAccessors.getOptionChainRows?.(s);
    const bars = _runtimeAccessors.getIndexCandles?.(s);
    const lastBar = Array.isArray(bars) && bars.length ? bars[bars.length - 1] : null;
    const mIdx = macroIndicesMap.get(s);
    const px = Number(sr?.spot ?? oc?.spot ?? lastBar?.c ?? mIdx?.last ?? 0);
    if (Number.isFinite(px) && px > 0) {
      spotsBySymbol[s] = px;
      indices.push({
        ...(mIdx || {}),
        symbol: s,
        last: px,
        regime: sr?.regime || mIdx?.regime || null,
        trendBias: oc?.trendBias || mIdx?.trendBias || null,
      });
    }
  }
  return {
    ok: true,
    ts: new Date().toISOString(),
    symbolFilter: symbol || "ALL",
    indices,
    spotsBySymbol,
    macro: {
      indiaVix: macro.indiaVix ?? null,
      vixChangePct: macro.vixChangePct ?? null,
      giftNifty: macro.giftNifty ?? null,
      fiiDiiBias: macro.fiiDiiBias ?? null,
      marketStatus: macro.marketStatus ?? null,
      heavyweightCount: Array.isArray(macro.heavyweights) ? macro.heavyweights.length : 0,
    },
    gapSummary: gap ? { window: gap.window, fixedPrediction: gap.fixedPrediction || gap.livePreview || null } : null,
    datasetSummary: ds.ok ? ds.summary : [],
  };
}

export function getDataSourceHealth() {
  const sent = getSentinelSnapshot(25);
  const rag = getRagTrackerSnapshot();
  return {
    ok: true,
    uptimeSec: sent.uptimeSec,
    memoryMb: sent.memoryMb,
    eventLoopLagMs: sent.eventLoopLagMs,
    counters: sent.counters,
    jobs: sent.jobs,
    stuckAlerts: sent.stuckAlerts,
    sourceHealth: sent.sourceHealth,
    obscura: getObscuraStatus(),
    openIssueCount: rag.openCount,
    openIssues: (rag.openIssues || []).slice(0, 6).map((i) => ({ source: i.source, status: i.status, count: i.count, message: i.message })),
  };
}

export function getScannerDiagnostics({ symbol = null } = {}) {
  const sc = _runtimeAccessors.getScannerState?.() || { lastScan: "--", results: {} };
  const symUp = symbol ? String(symbol).toUpperCase() : null;
  const results = {};
  const entries = Object.entries(sc.results || {})
    .filter(([sym]) => !symUp || String(sym).toUpperCase() === symUp)
    .map(([sym, r]) => {
      const normalized = {
        ...(r || {}),
        symbol: sym,
        spot: r?.spot ?? null,
        regime: r?.regime ?? null,
        action: r?.action ?? null,
        score: r?.score ?? null,
        has_trade: Boolean(r?.has_trade ?? r?.hasTrade),
        hasTrade: Boolean(r?.has_trade ?? r?.hasTrade),
        orderFlowConfirmed: Boolean(r?.orderFlowConfirmed),
        confidence: r?.confidence ?? null,
        reason: r?.reason ?? null,
        activeTrade: r?.activeTrade ? { ...r.activeTrade } : null,
      };
      results[sym] = normalized;
      return normalized;
    });
  return { ok: true, lastScan: sc.lastScan, symbolCount: entries.length, results, diagnostics: entries };
}

export function getOrderFlowSnapshot({ symbol = null } = {}) {
  const map = _runtimeAccessors.getOrderFlowIntel?.() || {};
  const symUp = symbol ? String(symbol).toUpperCase() : null;
  const out = {};
  for (const [sym, intel] of Object.entries(map)) {
    if (symUp && String(sym).toUpperCase() !== symUp) continue;
    out[sym] = intel
      ? {
          ...intel,
          verdict: intel.verdict,
          netScore: intel.netScore,
          preMoveWatch: intel.preMoveWatch || null,
          futFootprint5m: intel.futFootprint5m ? { ...intel.futFootprint5m } : null,
          futDepth: intel.futDepth ? { ...intel.futDepth } : null,
        }
      : null;
  }
  return { ok: true, symbols: out };
}

export function getLearningState() {
  const cfg = loadStrategyConfig();
  const ds = queryLargeMarketArtifact("dataset_cache.json");
  const learned = loadLearnedPatterns();
  return {
    ok: true,
    learnerState: { ...learnerState },
    configVersion: cfg?.version || 1,
    activePairs: (cfg?.pairs || []).map((p) => `${p.symbol}(lot=${p.lotSize})`),
    riskGuards: {
      maxRiskPerTradeRs: cfg?.maxRiskPerTradeRs,
      maxStopPct: cfg?.maxStopPct,
      maxDailyLossRs: cfg?.maxDailyLossRs,
      maxConsecLosses: cfg?.maxConsecLosses,
      skipHour13: cfg?.skipHour13,
    },
    datasetCoverage: ds.ok ? ds.summary : [],
    learnedTotals: learned?.totals || null,
  };
}

export function getStrategyLeaderboard({ symbol = null } = {}) {
  const pb = loadStrategyPlaybook();
  const symUp = symbol ? String(symbol).toUpperCase() : null;
  const board = (pb?.leaderboard || []).filter((r) => !symUp || String(r.symbol).toUpperCase() === symUp);
  return {
    ok: true,
    playbookVersion: pb?.version || 1,
    updatedAt: pb?.updatedAt || null,
    vaultPortfolioSummary: pb?.vaultPortfolioSummary || null,
    leaderboard: board.slice(0, 12),
  };
}

export function getBacktestEvidence({ limit = 10 } = {}) {
  const resMem = readJsonSafe(path.join(DASHBOARD_ROOT, "data", "ai_research_memory.json"), {});
  const learned = loadLearnedPatterns();
  const exps = Array.isArray(resMem?.experiments) ? resMem.experiments.slice(0, limit) : [];
  return {
    ok: true,
    totalExperiments: exps.length,
    promotedExperiments: exps.filter((e) => e.promoted).length,
    recentExperiments: exps.map((e) => ({
      id: e.id || null,
      ts: e.ts || null,
      symbol: e.symbol || null,
      regime: e.regime || null,
      strategyId: e.strategyId || null,
      strategyName: e.strategyName || null,
      direction: e.direction || null,
      promoted: Boolean(e.promoted),
      recentNetPnl: e.recentNetPnl ?? e.recentPnl ?? null,
      profitFactor: e.profitFactor ?? e.pf ?? null,
      trades: e.trades ?? e.totalTrades ?? null,
      // Explicitly omit blind final holdout metrics from LLM inspection context (Stage 7 holdout guard!)
      walkForwardWinRate: e.winRate ?? null,
      summary: String(e.summary || e.reason || "").slice(0, 300),
    })),
    dailyPnlSample: (learned?.dailyPnl || []).slice(-10),
  };
}

export function getTradeOutcomeMemory({ symbol = null, limit = 15 } = {}) {
  const liveTrades = loadLiveTradeMemory();
  const symUp = symbol ? String(symbol).toUpperCase() : null;
  const filteredTrades = symUp ? liveTrades.filter((t) => String(t.symbol).toUpperCase() === symUp) : liveTrades;
  const behavior = queryLargeMarketArtifact("live_behavior_memory.json", { symbol, limit });
  const shardTrades = queryJsonShard("trade_outcomes", null, { symbol, limit });
  return {
    ok: true,
    liveTradesCount: filteredTrades.length,
    liveTrades: filteredTrades.slice(0, limit),
    shardedTradeOutcomes: shardTrades.records.slice(0, limit),
    behaviorSummary: behavior.ok ? behavior.preview : null,
  };
}

export function getVaultCoverage() {
  const manifest = queryLargeMarketArtifact("vault_manifest.json", { limit: 12 });
  return manifest.ok ? manifest : { ok: false, error: manifest.error || "vault manifest unavailable" };
}
