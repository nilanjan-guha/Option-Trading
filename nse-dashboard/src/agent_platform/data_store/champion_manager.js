/**
 * Strategy Champion & Paper-Trading Promotion Gatekeeper
 * (agent_platform/data_store/champion_manager.js)
 *
 * Enforces realistic promotion lifecycle across multi-JSON shards (zero SQL):
 *   CANDIDATE -> BACKTESTED -> HOLDOUT_PASSED -> PAPER_TRADING -> CHAMPION
 * Rejects/demotes automatically on sample insufficiency, drawdown breach,
 * slippage blowout, or live-vs-backtest profit-factor drift.
 */

import path from "path";
import { appendToJsonShard, queryJsonShard } from "./json_shard_store.js";
import { ensureDir, readJsonSafe, writeJsonAtomic } from "../../automation_agents/redactor.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";

const STATE_FILE = path.join(DASHBOARD_ROOT, "data", "shards", "strategy_lifecycle.json");

export const PROMOTION_STAGES = {
  CANDIDATE: "CANDIDATE",
  BACKTESTED: "BACKTESTED",
  HOLDOUT_PASSED: "HOLDOUT_PASSED",
  PAPER_TRADING: "PAPER_TRADING",
  CHAMPION: "CHAMPION",
  REJECTED: "REJECTED",
};

function defaultState() {
  return {
    championId: null,
    championConfig: null,
    candidates: {},
    updatedAt: null,
  };
}

export function loadChampionLifecycleState() {
  ensureDir(path.dirname(STATE_FILE));
  const s = readJsonSafe(STATE_FILE, defaultState());
  if (!s.candidates) s.candidates = {};
  return s;
}

function saveState(st) {
  ensureDir(path.dirname(STATE_FILE));
  st.updatedAt = new Date().toISOString();
  writeJsonAtomic(STATE_FILE, st);
  return st;
}

function logTransition(candidate, fromStage, toStage, reason) {
  appendToJsonShard("strategy_promotions", "transitions", {
    id: `${candidate.candidateId}_${Date.now()}`,
    candidateId: candidate.candidateId,
    fromStage,
    toStage,
    reason,
    ts: new Date().toISOString(),
  });
}

export function registerStrategyCandidate({
  candidateId,
  config,
  source = "meta-research",
  minPaperTrades = 5,
  maxDrawdownRs = 6000,
  maxAvgSlippagePts = 3.5,
  minPfDriftRatio = 0.65,
}) {
  const st = loadChampionLifecycleState();
  const id = String(candidateId || `CAND_${Date.now()}`);
  const cand = {
    candidateId: id,
    stage: PROMOTION_STAGES.CANDIDATE,
    source,
    config,
    gates: { minPaperTrades, maxDrawdownRs, maxAvgSlippagePts, minPfDriftRatio },
    backtestMetrics: null,
    validationMetrics: null,
    blindHoldoutMetrics: null,
    paperStats: {
      trades: 0,
      wins: 0,
      losses: 0,
      netPnl: 0,
      grossWin: 0,
      grossLoss: 0,
      peakPnl: 0,
      maxDrawdownRs: 0,
      totalSlippagePts: 0,
      avgSlippagePts: 0,
      profitFactor: 0,
    },
    rejectionReason: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  st.candidates[id] = cand;
  saveState(st);
  logTransition(cand, null, PROMOTION_STAGES.CANDIDATE, `Registered from ${source}`);
  return cand;
}

export function advanceToBacktested(candidateId, backtestMetrics = {}) {
  const st = loadChampionLifecycleState();
  const c = st.candidates[candidateId];
  if (!c) return { ok: false, error: "Candidate not found" };

  const trades = Number(backtestMetrics.trades || 0);
  const netPnl = Number(backtestMetrics.netPnl || 0);
  const pf = Number(backtestMetrics.profitFactor ?? backtestMetrics.pf ?? 0);

  if (trades < 10 || netPnl <= 0 || pf < 1.1) {
    const prev = c.stage;
    c.stage = PROMOTION_STAGES.REJECTED;
    c.backtestMetrics = backtestMetrics;
    c.rejectionReason = `Backtest gate failed (trades=${trades}, netPnl=${netPnl}, pf=${pf})`;
    saveState(st);
    logTransition(c, prev, PROMOTION_STAGES.REJECTED, c.rejectionReason);
    return { ok: false, candidate: c, reason: c.rejectionReason };
  }

  const prev = c.stage;
  c.stage = PROMOTION_STAGES.BACKTESTED;
  c.backtestMetrics = { trades, netPnl, profitFactor: pf, roiPct: Number(backtestMetrics.roiPct || 0) };
  c.updatedAt = new Date().toISOString();
  saveState(st);
  logTransition(c, prev, PROMOTION_STAGES.BACKTESTED, `Passed backtest (${trades}T, PF ${pf})`);
  return { ok: true, candidate: c };
}

export function advanceToHoldoutPassed(candidateId, { validationMetrics = null, blindHoldoutMetrics = null } = {}) {
  const st = loadChampionLifecycleState();
  const c = st.candidates[candidateId];
  if (!c) return { ok: false, error: "Candidate not found" };
  if (c.stage !== PROMOTION_STAGES.BACKTESTED) {
    return { ok: false, error: `Candidate must be BACKTESTED first (current: ${c.stage})` };
  }

  // Strictly reject when real validation or blind holdout evidence is missing (never substitute defaults!)
  const hasVal = Boolean(validationMetrics && typeof validationMetrics === "object" && validationMetrics.netPnl != null);
  const hasBlind = Boolean(blindHoldoutMetrics && typeof blindHoldoutMetrics === "object" && blindHoldoutMetrics.netPnl != null);
  const valOk = hasVal && Number(validationMetrics.netPnl) > 0 && Number(validationMetrics.pf ?? validationMetrics.profitFactor ?? 0) >= 1.0;
  const blindOk = hasBlind && Number(blindHoldoutMetrics.netPnl) > 0 && Number(blindHoldoutMetrics.pf ?? blindHoldoutMetrics.profitFactor ?? 0) >= 1.0;

  c.validationMetrics = validationMetrics;
  c.blindHoldoutMetrics = blindHoldoutMetrics;

  if (!valOk || !blindOk) {
    const prev = c.stage;
    c.stage = PROMOTION_STAGES.REJECTED;
    c.rejectionReason = `Holdout gate failed (hasVal=${hasVal}, valOk=${valOk}, hasBlind=${hasBlind}, blindHoldoutOk=${blindOk})`;
    saveState(st);
    logTransition(c, prev, PROMOTION_STAGES.REJECTED, c.rejectionReason);
    return { ok: false, candidate: c, reason: c.rejectionReason };
  }

  const prev = c.stage;
  c.stage = PROMOTION_STAGES.HOLDOUT_PASSED;
  c.updatedAt = new Date().toISOString();
  saveState(st);
  logTransition(c, prev, PROMOTION_STAGES.HOLDOUT_PASSED, "Passed BOTH OOS Validation & Untouched Blind Holdout");
  return { ok: true, candidate: c };
}

export function enterPaperTrading(candidateId) {
  const st = loadChampionLifecycleState();
  const c = st.candidates[candidateId];
  if (!c) return { ok: false, error: "Candidate not found" };
  if (c.stage !== PROMOTION_STAGES.HOLDOUT_PASSED) {
    return { ok: false, error: `Must pass Holdout before Paper Trading (current: ${c.stage})` };
  }
  const prev = c.stage;
  c.stage = PROMOTION_STAGES.PAPER_TRADING;
  c.updatedAt = new Date().toISOString();
  saveState(st);
  logTransition(c, prev, PROMOTION_STAGES.PAPER_TRADING, `Entered live Paper Trading (min ${c.gates.minPaperTrades} trades)`);
  return { ok: true, candidate: c };
}

export function recordPaperTradeOutcome(candidateId, { pnl = 0, slippagePts = 0 } = {}) {
  const st = loadChampionLifecycleState();
  const c = st.candidates[candidateId];
  if (!c) return { ok: false, error: "Candidate not found" };
  if (c.stage !== PROMOTION_STAGES.PAPER_TRADING && c.stage !== PROMOTION_STAGES.CHAMPION) {
    return { ok: false, error: `Candidate is in stage ${c.stage}, not PAPER_TRADING/CHAMPION` };
  }

  const ps = c.paperStats;
  const tradePnl = Number(pnl || 0);
  const slip = Math.max(0, Number(slippagePts || 0));
  ps.trades += 1;
  if (tradePnl > 0) {
    ps.wins += 1;
    ps.grossWin += tradePnl;
  } else {
    ps.losses += 1;
    ps.grossLoss += Math.abs(tradePnl);
  }
  ps.netPnl = Number((ps.netPnl + tradePnl).toFixed(2));
  ps.peakPnl = Math.max(ps.peakPnl, ps.netPnl);
  ps.maxDrawdownRs = Number(Math.max(ps.maxDrawdownRs, ps.peakPnl - ps.netPnl).toFixed(2));
  ps.totalSlippagePts = Number((ps.totalSlippagePts + slip).toFixed(2));
  ps.avgSlippagePts = Number((ps.totalSlippagePts / ps.trades).toFixed(2));
  ps.profitFactor = ps.grossLoss > 0
    ? Number((ps.grossWin / ps.grossLoss).toFixed(2))
    : ps.grossWin > 0 ? 9.99 : 0;

  const expectedPf = Math.max(1.0, Number(c.blindHoldoutMetrics?.pf || c.backtestMetrics?.profitFactor || 1.2));
  const driftRatio = Number((ps.profitFactor / expectedPf).toFixed(2));

  // Drift / drawdown / slippage auto-rejection
  const ddBreach = ps.maxDrawdownRs > c.gates.maxDrawdownRs;
  const slipBreach = ps.avgSlippagePts > c.gates.maxAvgSlippagePts;
  const driftFail = ps.trades >= c.gates.minPaperTrades && (ps.netPnl <= 0 || driftRatio < c.gates.minPfDriftRatio);

  if (ddBreach || slipBreach || driftFail) {
    const prev = c.stage;
    c.stage = PROMOTION_STAGES.REJECTED;
    c.rejectionReason = ddBreach
      ? `Drawdown breach (₹${ps.maxDrawdownRs} > ₹${c.gates.maxDrawdownRs})`
      : slipBreach
      ? `Slippage blowout (${ps.avgSlippagePts}pts > ${c.gates.maxAvgSlippagePts}pts)`
      : `Live PF drift (${ps.profitFactor} vs expected ${expectedPf}, ratio ${driftRatio} < ${c.gates.minPfDriftRatio}, netPnl ₹${ps.netPnl})`;
    if (st.championId === c.candidateId) {
      st.championId = null;
      st.championConfig = null;
    }
    saveState(st);
    logTransition(c, prev, PROMOTION_STAGES.REJECTED, c.rejectionReason);
    return { ok: false, promoted: false, rejected: true, candidate: c, reason: c.rejectionReason };
  }

  // Promote to CHAMPION once minimum paper sample size + quality gates pass
  let promoted = false;
  if (c.stage === PROMOTION_STAGES.PAPER_TRADING && ps.trades >= c.gates.minPaperTrades && ps.netPnl > 0 && driftRatio >= c.gates.minPfDriftRatio) {
    const prev = c.stage;
    c.stage = PROMOTION_STAGES.CHAMPION;
    st.championId = c.candidateId;
    st.championConfig = c.config;
    promoted = true;
    logTransition(c, prev, PROMOTION_STAGES.CHAMPION, `Promoted to CHAMPION after ${ps.trades} live paper trades (PF ${ps.profitFactor}, net +₹${ps.netPnl}, slip ${ps.avgSlippagePts}pts)`);
  }

  c.updatedAt = new Date().toISOString();
  saveState(st);
  return { ok: true, promoted, rejected: false, driftRatio, candidate: c };
}

export function recordLivePaperOutcomeForActiveChallengers({ pnl = 0, slippagePts = 0, symbol = "", tradeId = "" } = {}) {
  const st = loadChampionLifecycleState();
  const results = [];
  const activeIds = Object.values(st.candidates || {})
    .filter((c) => c.stage === PROMOTION_STAGES.PAPER_TRADING || c.stage === PROMOTION_STAGES.CHAMPION)
    .map((c) => c.candidateId);
  for (const cid of activeIds) {
    const r = recordPaperTradeOutcome(cid, { pnl, slippagePts });
    results.push({ candidateId: cid, ok: r.ok, promoted: Boolean(r.promoted), rejected: Boolean(r.rejected), reason: r.reason || null });
  }
  if (activeIds.length || tradeId) {
    appendToJsonShard("strategy_promotions", "paper_trades", {
      id: tradeId || `PT_${Date.now()}`,
      symbol,
      pnl: Number(pnl || 0),
      slippagePts: Number(slippagePts || 0),
      evaluatedCandidates: activeIds.length,
      ts: new Date().toISOString(),
    });
  }
  return { evaluated: results.length, results };
}

const CHAMPION_BACKUP_FILE = path.join(DASHBOARD_ROOT, "data", "shards", "champion_config_backup.json");

export function applyApprovedChampionConfig(candidateId, { currentConfig = null, saveConfigFn = null, operatorApproved = false } = {}) {
  if (!operatorApproved) {
    return { ok: false, blocked: true, error: "Explicit operator approval required to promote Champion into live strategy config" };
  }
  const st = loadChampionLifecycleState();
  const c = st.candidates[candidateId];
  if (!c || c.stage !== PROMOTION_STAGES.CHAMPION) {
    return { ok: false, error: `Candidate ${candidateId} is not a verified CHAMPION (current: ${c?.stage || "missing"})` };
  }
  if (currentConfig) {
    writeJsonAtomic(CHAMPION_BACKUP_FILE, { backedUpAt: new Date().toISOString(), candidateId, previousConfig: currentConfig });
  }
  const nextCfg = {
    ...(currentConfig || {}),
    ...(c.config || {}),
    pairs: currentConfig?.pairs || c.config?.pairs,
    championId: c.candidateId,
    version: (Number(currentConfig?.version || 1) + 1),
    promotedAt: new Date().toISOString(),
  };
  if (typeof saveConfigFn === "function") saveConfigFn(nextCfg);
  st.appliedChampionId = c.candidateId;
  st.appliedAt = new Date().toISOString();
  saveState(st);
  logTransition(c, PROMOTION_STAGES.CHAMPION, PROMOTION_STAGES.CHAMPION, `Applied verified CHAMPION ${c.candidateId} to live config v${nextCfg.version}`);
  return { ok: true, appliedChampionId: c.candidateId, config: nextCfg };
}

export function rollbackChampionConfig({ saveConfigFn = null, operatorApproved = false } = {}) {
  if (!operatorApproved) {
    return { ok: false, blocked: true, error: "Explicit operator approval required to rollback live Champion config" };
  }
  const backup = readJsonSafe(CHAMPION_BACKUP_FILE, null);
  if (!backup?.previousConfig) return { ok: false, error: "No Champion backup config available" };
  if (typeof saveConfigFn === "function") saveConfigFn(backup.previousConfig);
  const st = loadChampionLifecycleState();
  st.appliedChampionId = null;
  st.rolledBackAt = new Date().toISOString();
  saveState(st);
  appendToJsonShard("strategy_promotions", "history", {
    candidateId: backup.candidateId,
    fromStage: "CHAMPION_APPLIED",
    toStage: "ROLLED_BACK",
    reason: "Operator rolled back live config to previous backup",
    ts: new Date().toISOString(),
  });
  return { ok: true, restoredVersion: backup.previousConfig.version || null, config: backup.previousConfig };
}

export function getChampionSummary() {
  const st = loadChampionLifecycleState();
  const list = Object.values(st.candidates || {});
  return {
    championId: st.championId,
    appliedChampionId: st.appliedChampionId || null,
    championConfig: st.championConfig,
    totalCandidates: list.length,
    inPaperTrading: list.filter((c) => c.stage === PROMOTION_STAGES.PAPER_TRADING).map((c) => ({
      candidateId: c.candidateId,
      trades: c.paperStats.trades,
      netPnl: c.paperStats.netPnl,
      pf: c.paperStats.profitFactor,
    })),
    recentPromotions: queryJsonShard("strategy_promotions", { limit: 10 }),
    updatedAt: st.updatedAt,
  };
}
