/**
 * End-to-End Global Market Scan & Fail-Safe Multi-Pillar Trade Signal Engine
 * (src/workforce/global_signal_engine.js)
 *
 * Bridges Python FastAPI `/global-scan` + `/quant-signal` (yfinance + pandas + LightGBM)
 * with live Node runtime data (NSE indices, option chain, PCR, OI walls, 5m OFI/VPIN,
 * FII/DII, Moneycontrol news, strategy playbook & loss-investigation guardrails).
 *
 * STRICT SAFETY & HONESTY INVARIANTS:
 *   - Real directional `mlProbUp` comes ONLY from Python `/quant-signal` inference (NEVER fake 0.5 or AUC!).
 *   - Lot sizes & risk thresholds read dynamically from `loadStrategyConfig()`.
 *   - Missing/stale live option contract, premium, bid/ask spread, liquidity, VIX >= 25,
 *     weak 2Y Vault bucket, or repeated-loss limit ALWAYS downgrade BUY -> WAIT / SETUP_PENDING.
 *   - Global daily Yahoo Finance cues are separated clearly from live intraday execution evidence.
 */

import path from "path";
import { DASHBOARD_ROOT } from "../agent_platform/repository/project_indexer.js";
import {
  getIndexCandlesSnapshot,
  getMarketSnapshot,
  getOptionChainSnapshot,
  getOrderFlowSnapshot,
  getScannerDiagnostics,
} from "../agent_platform/tools/market_context_tools.js";
import { checkMlReportFreshness, fetchQuantSignalFromMlService, getLatestMlReport } from "../agent_platform/tools/ml_bridge.js";
import { hybridRagSearch } from "../agent_platform/repository/vector_rag_store.js";
import { chatWithFreeLLM, isLlmInCooldown } from "../core/ai_router.js";
import { readJsonSafe } from "../automation_agents/redactor.js";
import { loadLiveTradeMemory } from "../learning/learner.js";
import { loadStrategyConfig, validateLiveOptionEvidence } from "../trading/strategy.js";
import { STRATEGY_PLAYBOOK_FILE } from "../trading/strategy_library.js";
import { getSynapticWeights } from "./cognitive_brain.js";
import { recordIntelligenceEntry, TRACKER_CATEGORIES } from "./intelligence_tracker.js";
import { selectBestStrategyForMarket } from "./strategy_intelligence.js";
import { listLossInvestigations } from "./trade_loss_investigator.js";
import { getWorkforceDb } from "./workforce_db.js";

const ML_BASE_URL = process.env.ML_SERVICE_URL || "http://127.0.0.1:8010";
const FALLBACK_LOT_SIZES = { NIFTY: 65, BANKNIFTY: 30, SENSEX: 20 };

let _cachedGlobalScan = null;
let _cachedGlobalAt = 0;
let _cachedSignalBundle = null;
let _cachedSignalAt = 0;
const _briefCache = new Map();

function toIstDateString(val) {
  if (val == null) return null;
  const d = typeof val === "number" ? new Date(val) : new Date(String(val));
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
}

function resolveLotSize(symbol, cfg) {
  const sym = String(symbol || "NIFTY").toUpperCase();
  const pair = (cfg?.pairs || []).find((p) => String(p.symbol || "").toUpperCase() === sym);
  return Number(pair?.lotSize || FALLBACK_LOT_SIZES[sym] || 0);
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 12_000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function runPythonLossAnalysis(trade, globalScore = null) {
  return fetchJsonWithTimeout(`${ML_BASE_URL}/analyze-loss`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trade, global_score: globalScore }),
  }, 6000);
}

function buildNodeFallbackGlobalSnapshot(marketSnap = null) {
  const gapGlobal = readJsonSafe(path.join(DASHBOARD_ROOT, "data", "gap_predictions.json"), {});
  const rawCues = gapGlobal?.activePrediction?.globalCues || gapGlobal?.lastGlobalCues || [];
  const instruments = (Array.isArray(rawCues) ? rawCues : []).map((g) => ({
    key: g.key || g.symbol || g.label,
    label: g.label || g.key || "Global",
    ticker: g.yahoo || g.tvSymbol || g.key,
    group: g.group || "GLOBAL",
    inverse: Boolean(g.inverse),
    ok: g.last != null || g.price != null,
    price: g.last ?? g.price ?? null,
    chgPct: Number(g.pChange ?? g.chgPct ?? 0),
    weekChgPct: Number(g.weekChange ?? 0),
    indiaImpact: g.indiaImpact || (Number(g.pChange ?? 0) === 0 ? "FLAT" : (g.inverse ? (Number(g.pChange) > 0 ? "BEAR" : "BULL") : (Number(g.pChange) > 0 ? "BULL" : "BEAR"))),
  }));

  const vix = marketSnap?.macro?.indiaVix;
  if (vix != null && !instruments.some((x) => x.key === "INDIA_VIX")) {
    instruments.unshift({
      key: "INDIA_VIX",
      label: "India VIX",
      ticker: "^INDIAVIX",
      group: "INDIA",
      inverse: true,
      ok: true,
      price: Number(vix),
      chgPct: Number(marketSnap?.macro?.vixChangePct ?? 0),
      weekChgPct: 0,
      indiaImpact: Number(marketSnap?.macro?.vixChangePct ?? 0) > 2 ? "BEAR" : "FLAT",
    });
  }

  let score = 0;
  let count = 0;
  for (const it of instruments) {
    if (!it.ok || !Number.isFinite(it.chgPct)) continue;
    const clamped = Math.max(-3, Math.min(3, it.chgPct));
    score += it.inverse ? -clamped * 12 : clamped * 12;
    count += 1;
  }
  const finalScore = count > 0 ? Math.max(-100, Math.min(100, Math.round(score / Math.max(1, count / 4)))) : 0;
  const regime = finalScore >= 18 ? "RISK_ON" : (finalScore <= -18 ? "RISK_OFF" : "MIXED");

  return {
    ok: instruments.length > 0,
    engine: "node-gap-fallback",
    dataGranularity: "daily_context_only",
    cached: true,
    fetchedAt: new Date().toISOString(),
    totalTickers: instruments.length,
    liveCount: instruments.filter((i) => i.ok).length,
    globalScore: finalScore,
    regime,
    summaryHinglish: instruments.length
      ? `Global Mood (cached daily macro context): ${regime} (Score ${finalScore >= 0 ? "+" : ""}${finalScore}/100, ${instruments.filter((i) => i.ok).length} feeds).`
      : "Global live feed abhi idle hai — Python sidecar (port 8010) ya GLOBAL SCAN button chalao.",
    topBullDrivers: instruments.filter((i) => i.indiaImpact === "BULL").slice(0, 3),
    topBearDrivers: instruments.filter((i) => i.indiaImpact === "BEAR").slice(0, 3),
    instruments,
  };
}

export async function getGlobalMarketScan({ force = false } = {}) {
  const now = Date.now();
  if (!force && _cachedGlobalScan && now - _cachedGlobalAt < 120_000) {
    return _cachedGlobalScan;
  }

  const pyRes = await fetchJsonWithTimeout(`${ML_BASE_URL}/global-scan?force=${force ? "true" : "false"}`, {}, 15_000);
  if (pyRes?.ok && Array.isArray(pyRes.instruments) && pyRes.instruments.length > 0) {
    const tagged = { ...pyRes, dataGranularity: "daily_context_only" };
    _cachedGlobalScan = tagged;
    _cachedGlobalAt = now;
    return tagged;
  }

  const marketSnap = await Promise.resolve().then(() => getMarketSnapshot()).catch(() => null);
  const fallback = buildNodeFallbackGlobalSnapshot(marketSnap);
  if (fallback.instruments.length > 0) {
    _cachedGlobalScan = fallback;
    _cachedGlobalAt = now;
  }
  return fallback;
}

function loadPlaybookWarnings() {
  const pb = readJsonSafe(STRATEGY_PLAYBOOK_FILE, {});
  const warnings = [];
  for (const [sym, regs] of Object.entries(pb?.playbook || {})) {
    for (const [reg, slot] of Object.entries(regs || {})) {
      const pnl = Number(slot?.vaultStats?.netPnl ?? 0);
      if (pnl < 0) {
        warnings.push({
          bucket: `${sym}.${reg}`,
          symbol: sym,
          regime: reg,
          vaultNetPnl: Number(pnl.toFixed(2)),
          trades: slot?.vaultStats?.trades || 0,
        });
      }
    }
  }
  return {
    version: pb?.version || 1,
    vaultSummary: pb?.vaultPortfolioSummary || null,
    weakBuckets: warnings.sort((a, b) => a.vaultNetPnl - b.vaultNetPnl),
  };
}

function findVerifiedOptionRow(ocSnapshot, optType, strikeHint, spot, sym) {
  const rows = Array.isArray(ocSnapshot?.rows) ? ocSnapshot.rows : [];
  if (!rows.length || !optType) return null;
  const strikeStep = sym === "NIFTY" ? 50 : 100;
  const targetStrike = strikeHint || (spot > 0 ? Math.round(spot / strikeStep) * strikeStep : null);
  if (!targetStrike) return null;
  return rows.find((r) => Number(r.strike) === Number(targetStrike)) || null;
}

export function computeSignalForSymbol(
  symbol,
  {
    marketSnap = null,
    scannerDiag = null,
    orderFlow = null,
    globalScan = null,
    pbInfo = { weakBuckets: [] },
    losses = [],
    recentWins = [],
    mlReport = null,
    quantSignal = null,
    optionChain = null,
    strategyConfig = null,
    strategyIntel = null,
    mistakeGuards = null,
  } = {}
) {
  const cfg = strategyConfig || loadStrategyConfig();
  const sym = String(symbol || "NIFTY").toUpperCase();
  const lotSize = resolveLotSize(sym, cfg);
  const maxConsecLosses = Math.max(1, Number(cfg?.maxConsecLosses || 2));
  const maxSpreadPct = Number(cfg?.maxSpreadPct || 0.025);

  // Support both scannerDiag.results[sym] (legacy) and scannerDiag.diagnostics[] (market_context_tools shape)
  const scFromList = Array.isArray(scannerDiag?.diagnostics)
    ? scannerDiag.diagnostics.find((d) => String(d.symbol || "").toUpperCase() === sym)
    : null;
  const sc = scannerDiag?.results?.[sym] || scFromList || {};
  const ofi = orderFlow?.symbols?.[sym] || orderFlow?.bySymbol?.[sym] || orderFlow?.[sym] || null;
  const spotIdx = Array.isArray(marketSnap?.indices)
    ? marketSnap.indices.find((x) => String(x.symbol || "").toUpperCase() === sym)
    : null;
  const spot = Number(spotIdx?.last ?? optionChain?.spot ?? sc?.spot ?? sc?.price ?? 0);
  const regime = String(sc?.regime || "UNKNOWN").toUpperCase();
  const vix = Number(marketSnap?.macro?.indiaVix ?? 0);
  const fiiBias = String(marketSnap?.macro?.fiiDiiBias || "").toUpperCase();
  const globalScore = Number(globalScan?.globalScore ?? 0);

  // REAL directional ML probability ONLY from live `/quant-signal` inference — NEVER fake 0.5 or AUC!
  const mlFreshness = checkMlReportFreshness(mlReport);
  const mlProbUp = quantSignal?.ok && quantSignal.mlProbUp != null && mlFreshness.fresh
    ? Number(quantSignal.mlProbUp)
    : null;
  const mlTechScore = quantSignal?.ok && quantSignal.techScore != null ? Number(quantSignal.techScore) : null;

  const weakBucket = (pbInfo?.weakBuckets || []).find((w) => w.symbol === sym && w.regime === regime) || null;
  const todayIst = toIstDateString(Date.now());
  const symLosses = (losses || []).filter((l) => String(l.symbol || "").toUpperCase() === sym);
  const symWinTimes = (Array.isArray(recentWins) ? recentWins : [])
    .filter((w) => String(w?.symbol || "").toUpperCase() === sym && Number(w?.netPnl ?? w?.netLotPnl ?? w?.pnl ?? 0) > 0)
    .map((w) => {
      const ts = w.closedAt || w.exitTime || w.updatedAt || w.createdAt || w.ts;
      const ms = ts ? new Date(ts).getTime() : NaN;
      return { ms, istDay: ts ? toIstDateString(ts) : null };
    })
    .filter((w) => Number.isFinite(w.ms) && w.istDay === todayIst)
    .map((w) => w.ms);
  const latestTodayWinMs = symWinTimes.length ? Math.max(...symWinTimes) : null;

  const todayLosses = symLosses.filter((l) => {
    if (String(l.exitReason || "").toUpperCase() === "TRAILED_SL_HIT" && Number(l.grossPnl ?? 0) >= 0) {
      return false;
    }
    const rawTs = l.createdAt || l.updatedAt || l.ts || l.closedAt;
    if (!rawTs) return true; // minimal test records without timestamp still count as today
    if (toIstDateString(rawTs) !== todayIst) return false;
    if (latestTodayWinMs != null) {
      const lossMs = new Date(rawTs).getTime();
      if (Number.isFinite(lossMs) && lossMs < latestTodayWinMs) return false;
    }
    return true;
  });
  const recentLossCount = todayLosses.length;
  const historicalLossCount = symLosses.length;

  const pillars = [];
  const blockingReasons = [];
  let netBias = 0;
  const brainW = getSynapticWeights();

  // 1. Global Markets (daily macro context — NOT intraday trigger)
  const gContrib = Math.round(globalScore * 0.22 * brainW.global);
  netBias += gContrib;
  pillars.push({
    name: "Global Cues (Daily Context)",
    status: globalScore >= 15 ? "BULL" : globalScore <= -15 ? "BEAR" : "FLAT",
    detail: `Score ${globalScore >= 0 ? "+" : ""}${globalScore}/100 (${globalScan?.regime || "MIXED"}, ${globalScan?.liveCount || 0} feeds)`,
  });

  // 2. Institutional FII/DII Flow
  const fiiScore = Math.round((fiiBias.includes("BULL") ? 14 : fiiBias.includes("BEAR") ? -14 : 0) * brainW.fii);
  netBias += fiiScore;
  pillars.push({
    name: "FII / DII Flow",
    status: fiiScore > 0 ? "BULL" : fiiScore < 0 ? "BEAR" : "FLAT",
    detail: fiiBias || "Awaiting latest institutional print",
  });

  // 3. India VIX Risk Guard
  const vixExtreme = vix >= 25;
  const vixHigh = vix >= 21 && vix < 25;
  if (vixExtreme) blockingReasons.push(`Extreme India VIX (${vix} >= 25)`);
  pillars.push({
    name: "India VIX",
    status: vix === 0 ? "FLAT" : vixExtreme ? "BLOCK" : vixHigh ? "WARN" : "OK",
    detail: vix > 0
      ? `${vix}${vixExtreme ? " (BLOCKED — extreme vol >=25)" : vixHigh ? " (HIGH VOL — require higher score & half size)" : " (Tradeable range)"}`
      : "Feed idle",
  });

  // 4. Intraday Scanner Setup (5m confirmation)
  const scDir = String(sc?.direction || sc?.action || "").toUpperCase();
  const scHasTrade = Boolean(sc?.has_trade ?? sc?.hasTrade);
  const scScore = Number(sc?.score ?? 0);
  const sContrib = Math.round((scDir.includes("CE") || scDir.includes("BULL") || scDir.includes("BUY CALL")
    ? (scHasTrade ? 24 : 10)
    : scDir.includes("PE") || scDir.includes("BEAR") || scDir.includes("BUY PUT")
      ? (scHasTrade ? -24 : -10)
      : 0) * brainW.intraday);
  netBias += sContrib;
  pillars.push({
    name: "Intraday Setup (5m)",
    status: sContrib > 0 ? "BULL" : sContrib < 0 ? "BEAR" : "FLAT",
    detail: sc?.action ? `${sc.action} (Score ${scScore}, ${regime})` : `${regime} — scanning`,
  });

  // 5. Option Chain & 5m OFI/VPIN Microstructure
  const ofiVal = Number(ofi?.futDepth?.ofiNorm ?? ofi?.ofi ?? ofi?.netOfi ?? 0);
  const buyerPct = Number(ofi?.buyerPct ?? sc?.buyerPct ?? 50);
  let flowContrib = 0;
  if (buyerPct >= 58 || ofiVal > 0.2) flowContrib = Math.round(18 * brainW.orderflow);
  else if (buyerPct <= 42 || ofiVal < -0.2) flowContrib = Math.round(-18 * brainW.orderflow);
  netBias += flowContrib;
  pillars.push({
    name: "Order Flow / OI",
    status: flowContrib > 0 ? "BULL" : flowContrib < 0 ? "BEAR" : "FLAT",
    detail: `Buyer ${buyerPct}%${ofi?.vpin != null ? ` · VPIN ${Number(ofi.vpin).toFixed(2)}` : ""}${ofi?.trapWarning ? ` · ⚠ ${ofi.trapWarning}` : ""}`,
  });

  // 6. Real Python Directional ML Model Output
  if (mlProbUp != null) {
    const mlContrib = Math.round((mlProbUp - 0.5) * 32 * brainW.ml);
    netBias += mlContrib;
  }
  pillars.push({
    name: "Python ML (/quant-signal)",
    status: mlProbUp != null ? (mlProbUp >= 0.55 ? "BULL" : mlProbUp <= 0.45 ? "BEAR" : "FLAT") : mlReport?.ok ? "WARN" : "FLAT",
    detail: mlProbUp != null
      ? `probUp ${(mlProbUp * 100).toFixed(1)}% · tech ${mlTechScore ?? "--"} (${mlFreshness.ageHours}h old)`
      : (mlReport?.ok ? `Report only (${mlFreshness.reason}) — live /quant-signal offline/insufficient candles` : "ML sidecar offline"),
  });

  // 7. Loss-Memory & Weak-Bucket Hard Shield (today-IST consecutive losses ONLY; history informs warnings/research)
  const lossLimitHit = recentLossCount >= maxConsecLosses;
  if (weakBucket) blockingReasons.push(`Weak 2Y Vault bucket ${weakBucket.bucket} (₹${weakBucket.vaultNetPnl})`);
  if (lossLimitHit) blockingReasons.push(`Today's loss limit hit (${recentLossCount}/${maxConsecLosses} losses on ${sym})`);
  pillars.push({
    name: "Loss Shield",
    status: (weakBucket || lossLimitHit) ? "BLOCK" : recentLossCount > 0 ? "WARN" : "OK",
    detail: weakBucket
      ? `BLOCKED: ${weakBucket.bucket} 2Y Vault ₹${weakBucket.vaultNetPnl}`
      : lossLimitHit
        ? `BLOCKED: ${recentLossCount}/${maxConsecLosses} today · ${historicalLossCount} historical studied`
        : `${recentLossCount}/${maxConsecLosses} today · ${historicalLossCount} historical studied`,
  });

  // 8. Mistake Memory & 54-Strategy Regime Alignment
  const matchedStrat = strategyIntel?.selectedStrategy || null;
  const stratSide = String(matchedStrat?.side || "").toUpperCase();
  const isBullStrat = stratSide === "LONG" || stratSide === "BUY_CE" || stratSide === "CE";
  const isBearStrat = stratSide === "SHORT" || stratSide === "BUY_PE" || stratSide === "PE";
  const biasSign = sContrib !== 0 ? Math.sign(sContrib) : Math.sign(netBias);
  let stratAligned = false;
  let stratConflict = false;
  if (matchedStrat && (isBullStrat || isBearStrat)) {
    const stratSign = isBullStrat ? 1 : -1;
    if (biasSign !== 0 && stratSign === biasSign) {
      netBias += Math.round(stratSign * 8 * brainW.strategyMemory);
      stratAligned = true;
    } else if (biasSign !== 0 && stratSign !== biasSign) {
      netBias -= Math.round(biasSign * 10 * brainW.strategyMemory);
      stratConflict = true;
    } else {
      netBias += Math.round(stratSign * 6 * brainW.strategyMemory);
    }
  }

  const rawGuards = Array.isArray(mistakeGuards) ? mistakeGuards : [];
  const matchedMistakeGuards = rawGuards
    .slice(0, 3)
    .map((g) => ({
      id: g.chunkId || g.id || null,
      chunkId: g.chunkId || g.id || null,
      kind: g.meta?.kind || g.kind || "LESSON",
      severity: String(g.meta?.severity || (g.meta?.kind === "MISTAKE_GUARD" ? "HIGH" : "NORMAL")).toUpperCase(),
      text: String(g.text || g.snippet || "").replace(/\s+/g, " ").trim().slice(0, 180),
      score: Number.isFinite(Number(g.score)) ? Number(g.score) : null,
    }))
    .filter((g) => g.text.length > 0);

  const mistakeGuardCaution = matchedMistakeGuards.some((g) => g.severity === "HIGH");
  const p8Status = stratConflict || mistakeGuardCaution
    ? "WARN"
    : stratAligned
      ? (isBullStrat ? "BULL" : "BEAR")
      : matchedMistakeGuards.length > 0
        ? "OK"
        : "FLAT";
  const p8Parts = [];
  if (matchedStrat) {
    p8Parts.push(`${matchedStrat.name || matchedStrat.strategyId} (${stratSide}${stratConflict ? " · CONFLICT" : stratAligned ? " · ALIGNED" : ""})`);
  } else if (strategyIntel?.reason) {
    p8Parts.push(String(strategyIntel.reason).slice(0, 68));
  } else {
    p8Parts.push("No 54-strat trigger");
  }
  if (matchedMistakeGuards.length > 0) {
    p8Parts.push(`${matchedMistakeGuards.length} guard${matchedMistakeGuards.length > 1 ? "s" : ""}${mistakeGuardCaution ? " (HIGH caution)" : ""}`);
  }
  pillars.push({
    name: "Mistake Memory & 54-Strat",
    status: p8Status,
    detail: p8Parts.join(" · "),
  });

  // Heuristic conviction score (EXPLICITLY NOT a calibrated probability!)
  const convictionScore = Math.min(
    96,
    Math.max(12, Math.abs(netBias) + (scHasTrade ? 18 : 0) + (globalScore !== 0 && Math.sign(globalScore) === Math.sign(netBias) ? 8 : 0))
  );

  // Determine candidate option direction
  const candidateOptType = sContrib > 0 ? "CE" : sContrib < 0 ? "PE" : (netBias > 0 ? "CE" : netBias < 0 ? "PE" : null);
  const ocRow = findVerifiedOptionRow(optionChain, candidateOptType, sc?.strike, spot, sym);
  const isCe = candidateOptType === "CE";
  const realOptEntry = Number(sc?.optionLtp ?? sc?.entry ?? (ocRow ? (isCe ? ocRow.ce_ltp : ocRow.pe_ltp) : 0));
  const optBid = Number(sc?.bid ?? (ocRow ? (isCe ? ocRow.ce_bid : ocRow.pe_bid) : 0));
  const optAsk = Number(sc?.ask ?? (ocRow ? (isCe ? ocRow.ce_ask : ocRow.pe_ask) : 0));
  const optVol = Number(sc?.volume ?? (ocRow ? (isCe ? (ocRow.ce_vol ?? ocRow.ce_oi) : (ocRow.pe_vol ?? ocRow.pe_oi)) : 0));
  const optKey = sc?.option_instrument_key || (ocRow ? (isCe ? ocRow.ce_instrument_key : ocRow.pe_instrument_key) : null);
  const optStrike = sc?.strike || ocRow?.strike || null;
  const spreadPct = realOptEntry > 0 && optAsk >= optBid && optBid > 0 ? (optAsk - optBid) / realOptEntry : null;

  let entryLow = null;
  let entryHigh = null;
  let stopLoss = null;
  let target1 = null;
  let target2 = null;
  let rrRatio = null;
  let maxRiskRs = null;

  if (realOptEntry > 0 && candidateOptType) {
    const slCap = Number(cfg?.maxStopPct || 0.15);
    entryLow = Number((realOptEntry * 0.985).toFixed(1));
    entryHigh = Number((realOptEntry * 1.015).toFixed(1));
    stopLoss = Number(Math.max(1, realOptEntry * (1 - slCap)).toFixed(1));
    const riskPts = realOptEntry - stopLoss;
    target1 = Number((realOptEntry + riskPts * 1.8).toFixed(1));
    target2 = Number((realOptEntry + riskPts * 3.0).toFixed(1));
    rrRatio = "1 : 1.8 / 3.0";
    maxRiskRs = Math.round(riskPts * lotSize);
  }

  // Validate real option contract, expiry, premium, spread, liquidity & complete risk plan before ANY BUY verdict!
  const optionEvidence = candidateOptType
    ? validateLiveOptionEvidence({
        symbol: sym,
        optType: candidateOptType,
        strike: optStrike,
        instrumentKey: optKey,
        bid: optBid,
        ask: optAsk,
        ltp: realOptEntry,
        spreadPct,
        volume: optVol,
        expiry: optionChain?.expiry || sc?.expiry || null,
        fetchedAt: optionChain?.fetchedAt || sc?.fetchedAt || null,
        entry: realOptEntry,
        sl: stopLoss,
        target: target1,
        lotSize,
        maxSpreadPct,
      })
    : { ok: false, status: "WAIT", reasons: ["no directional option candidate"] };

  const minBiasThreshold = (vixHigh ? 38 : 24) + (mistakeGuardCaution ? 6 : 0);
  let action = "WAIT";

  if (blockingReasons.length > 0) {
    action = "WAIT";
  } else if (scHasTrade && sContrib !== 0 && Math.abs(netBias) >= minBiasThreshold) {
    if (optionEvidence.ok && realOptEntry > 0 && stopLoss > 0 && target1 > 0) {
      action = sContrib > 0 ? "BUY CE" : "BUY PE";
    } else {
      action = "SETUP_PENDING";
      blockingReasons.push(`Option evidence incomplete: ${optionEvidence.reasons.join("; ")}`);
    }
  } else if (Math.abs(netBias) >= 42) {
    action = netBias > 0 ? "WATCH CE" : "WATCH PE";
  }

  const strikeStep = sym === "NIFTY" ? 50 : 100;
  const approxStrike = optStrike || (spot > 0 ? Math.round(spot / strikeStep) * strikeStep : null);
  const contractLabel = sc?.contract || (approxStrike && candidateOptType ? `${sym} ${approxStrike} ${candidateOptType}` : `${sym} ATM (awaiting breakout)`);

  const timeWindow =
    regime === "TRENDING"
      ? "09:25–11:15 & 13:45–15:00 IST"
      : regime === "EXPIRY"
        ? "09:30–11:30 & 14:00–15:05 IST (avoid 13:00 chop)"
        : "Pullback only · 09:45–12:15 IST";

  const reasonHinglish = action === "WAIT"
    ? (blockingReasons.length
      ? `${sym} BLOCKED / WAIT: ${blockingReasons.join(" · ")}. Capital safe rakho.`
      : `Abhi ${sym} me strong multi-pillar alignment nahi hai (Global ${globalScore >= 0 ? "+" : ""}${globalScore}, Buyer ${buyerPct}%). Confirmed 5m setup ka wait karo.`)
    : action === "SETUP_PENDING"
      ? `${sym} setup active hai par live option contract/premium/spread verify nahi hua (${optionEvidence.reasons.join("; ")}) — isliye BUY lock nahi kiya, SETUP_PENDING hai.`
      : `${action} on ${contractLabel}: Global ${globalScore >= 0 ? "+" : ""}${globalScore}, Buyer ${buyerPct}%, Score ${scScore}, Heuristic ${convictionScore}%. ${realOptEntry > 0 ? `Buy ₹${entryLow}–₹${entryHigh}, SL ₹${stopLoss}, T1 ₹${target1}, T2 ₹${target2}.` : "Awaiting verified live premium."}`;

  return {
    symbol: sym,
    spot: spot > 0 ? spot : null,
    lotSize,
    regime,
    action,
    contract: contractLabel,
    conviction: convictionScore,
    convictionScore,
    convictionType: "HEURISTIC_SCORE", // explicitly NOT a calibrated win probability
    netBias,
    entryLow,
    entryHigh,
    stopLoss,
    target1,
    target2,
    rrRatio,
    maxRiskRs,
    timeWindow,
    weakBucketWarning: weakBucket,
    recentLossCount,
    historicalLossCount,
    lossLimitHit,
    blockingReasons,
    optionEvidence,
    expiry: optionEvidence?.expiry || optionChain?.expiry || sc?.expiry || null,
    instrumentKey: optionEvidence?.instrumentKey || optKey || null,
    optAsk: optAsk > 0 ? optAsk : null,
    liveOptionVerified: Boolean(optionEvidence.ok),
    globalContext: {
      granularity: globalScan?.dataGranularity || "daily_context_only",
      globalScore,
      regime: globalScan?.regime || "MIXED",
    },
    intradayExecutionEvidence: {
      scannerHasTrade: scHasTrade,
      scannerScore: scScore,
      hasVerifiedOptionQuote: Boolean(optionEvidence.ok),
      mlSignalConnected: Boolean(mlProbUp != null),
    },
    pillars,
    pillarStatuses: Object.fromEntries(
      pillars.map((p) => {
        const keyMap = [
          ["Global", "global"],
          ["FII", "fii"],
          ["India VIX", "vix"],
          ["Intraday", "intraday"],
          ["Order Flow", "orderflow"],
          ["Python ML", "ml"],
          ["Loss", "lossShield"],
          ["54-Strat", "strategyMemory"],
        ];
        const hit = keyMap.find(([pref]) => String(p.name || "").startsWith(pref));
        return hit ? [hit[1], p.status] : null;
      }).filter(Boolean)
    ),
    matchedStrategy: matchedStrat
      ? {
          strategyId: matchedStrat.strategyId,
          name: matchedStrat.name || matchedStrat.strategyId,
          side: stratSide,
          rankScore: matchedStrat.rankScore ?? null,
          validated: Boolean(matchedStrat.validated),
          historicalPf: matchedStrat.historicalPf ?? null,
          aligned: stratAligned,
          conflict: stratConflict,
        }
      : null,
    matchedMistakeGuards,
    mistakeGuardCaution,
    brainWeightsApplied: brainW,
    reasonHinglish,
    mlProbUp,
    mlTechScore,
    mlFreshness,
  };
}

export async function getEndToEndSignalSnapshot({ forceGlobal = false, skipStaleRefresh = false } = {}) {
  const now = Date.now();
  if (!forceGlobal && _cachedSignalBundle && now - _cachedSignalAt < 18_000) {
    return _cachedSignalBundle;
  }

  const globalAgeMs = _cachedGlobalAt > 0 ? now - _cachedGlobalAt : Infinity;
  const shouldRefreshGlobal = forceGlobal || (!skipStaleRefresh && globalAgeMs > 90_000);

  const [marketSnap, scannerDiag, orderFlow, globalScan] = await Promise.all([
    Promise.resolve().then(() => getMarketSnapshot()).catch(() => null),
    Promise.resolve().then(() => getScannerDiagnostics()).catch(() => null),
    Promise.resolve().then(() => getOrderFlowSnapshot()).catch(() => null),
    getGlobalMarketScan({ force: shouldRefreshGlobal }).catch(() => buildNodeFallbackGlobalSnapshot(null)),
  ]);

  const strategyConfig = loadStrategyConfig();
  const pbInfo = loadPlaybookWarnings();
  const losses = listLossInvestigations(30);
  const mlReport = getLatestMlReport();
  const symbols = (strategyConfig?.pairs || []).map((p) => p.symbol);
  const targetSyms = symbols.length ? symbols : ["NIFTY", "BANKNIFTY", "SENSEX"];

  const signals = await Promise.all(
    targetSyms.map(async (sym) => {
      const candles = getIndexCandlesSnapshot(sym);
      const optionChain = getOptionChainSnapshot(sym);
      const quantSignal = candles.length >= 16
        ? await fetchQuantSignalFromMlService({ symbol: sym, candles }).catch(() => null)
        : null;
      const scFromList = Array.isArray(scannerDiag?.diagnostics)
        ? scannerDiag.diagnostics.find((d) => String(d.symbol || "").toUpperCase() === sym)
        : null;
      const scRegime = String(scannerDiag?.results?.[sym]?.regime || scFromList?.regime || "UNKNOWN").toUpperCase();
      let strategyIntel = null;
      if (candles.length >= 20) {
        try {
          strategyIntel = selectBestStrategyForMarket({
            symbol: sym,
            candles,
            vix: marketSnap?.macro?.indiaVix ?? null,
            optionChain,
            orderFlow: orderFlow?.symbols?.[sym] || orderFlow?.[sym] || null,
            mlQuantSignal: quantSignal?.ok
              ? { fresh: checkMlReportFreshness(mlReport).fresh, probUp: quantSignal.mlProbUp }
              : null,
          });
        } catch { strategyIntel = null; }
      }
      let mistakeGuards = [];
      try {
        const ragHits = hybridRagSearch(`${sym} ${scRegime} mistake loss guard filter avoid`, {
          topK: 3,
          namespaces: ["verified_knowledge", "strategy_insights"],
          autoSyncCode: false,
        });
        mistakeGuards = Array.isArray(ragHits?.hits) ? ragHits.hits : [];
      } catch { mistakeGuards = []; }
      let recentWins = [];
      try {
        const liveWins = (loadLiveTradeMemory() || []).filter((t) => Number(t?.netPnl ?? t?.pnl ?? 0) > 0);
        recentWins.push(...liveWins);
        const wfDb = getWorkforceDb();
        if (wfDb) {
          const shadowWins = wfDb.prepare(
            "SELECT symbol, net_pnl AS netPnl, closed_at AS closedAt FROM wf_shadow_trades WHERE status = 'CLOSED' AND net_pnl > 0 ORDER BY closed_at DESC LIMIT 30"
          ).all();
          recentWins.push(...shadowWins);
        }
      } catch { /* ignore */ }
      return computeSignalForSymbol(sym, {
        marketSnap,
        scannerDiag,
        orderFlow,
        globalScan,
        pbInfo,
        losses,
        recentWins,
        mlReport,
        quantSignal,
        optionChain,
        strategyConfig,
        strategyIntel,
        mistakeGuards,
      });
    })
  );

  const bestSignal = [...signals].sort((a, b) => {
    const rank = (s) => (s.action.startsWith("BUY") ? 350 : s.action === "SETUP_PENDING" ? 200 : s.action.startsWith("WATCH") ? 150 : 0) + s.conviction - (s.weakBucketWarning ? 80 : 0) - (s.lossLimitHit ? 80 : 0);
    return rank(b) - rank(a);
  })[0];

  const finalGlobalAgeSec = _cachedGlobalAt > 0 ? Math.round((Date.now() - _cachedGlobalAt) / 1000) : null;
  const bundle = {
    ok: true,
    updatedAt: new Date().toISOString(),
    dataFreshness: {
      globalAgeSec: finalGlobalAgeSec,
      generatedAt: new Date().toISOString(),
      isFresh: finalGlobalAgeSec !== null && finalGlobalAgeSec <= 120 && !globalScan?.cached,
    },
    bestSignal,
    signals,
    globalScan,
    playbook: pbInfo,
    mlReport,
    mlFreshness: checkMlReportFreshness(mlReport),
    marketStatus: {
      indiaVix: marketSnap?.macro?.indiaVix ?? null,
      fiiDiiBias: marketSnap?.macro?.fiiDiiBias ?? null,
    },
  };

  _cachedSignalBundle = bundle;
  _cachedSignalAt = now;

  // Record best live signal verdict in unified tracker (deduped 5 min per symbol+action+regime)
  if (bestSignal?.symbol) {
    try {
      recordIntelligenceEntry({
        category: TRACKER_CATEGORIES.SIGNAL_VERDICT,
        symbol: bestSignal.symbol,
        roleId: "MARKET_ANALYST",
        title: `${bestSignal.symbol} ${bestSignal.action} (${bestSignal.conviction}%)`,
        summary: bestSignal.reasonHinglish,
        status: bestSignal.action,
        score: bestSignal.conviction,
        dedupeKey: `sig:${bestSignal.symbol}:${bestSignal.action}:${bestSignal.regime}`,
        dedupeWindowMs: 300_000,
        evidenceRefs: [
          bestSignal.contract,
          bestSignal.regime,
          ...(bestSignal.matchedStrategy ? [bestSignal.matchedStrategy.strategyId] : []),
        ].filter(Boolean),
        meta: {
          contract: bestSignal.contract,
          spot: bestSignal.spot,
          regime: bestSignal.regime,
          liveOptionVerified: bestSignal.liveOptionVerified,
          entryLow: bestSignal.entryLow,
          entryHigh: bestSignal.entryHigh,
          stopLoss: bestSignal.stopLoss,
          target1: bestSignal.target1,
          mistakeGuardsCount: bestSignal.matchedMistakeGuards?.length || 0,
        },
      });
    } catch { /* non-blocking */ }
  }

  return bundle;
}

/**
 * Generates an evidence-grounded Live Market Multi-Agent Trade Brief (advisory/paper only).
 * Combines live 8-pillar telemetry, 54-strategy fit, RAG verified lessons & mistake guards,
 * and optional LLM synthesis with deterministic fallback when offline or cooling down.
 */
export async function generateLiveMarketTradeBrief({
  symbol = null,
  force = false,
  useLlm = true,
} = {}) {
  const symKey = String(symbol || "BEST").toUpperCase();
  const cached = _briefCache.get(symKey);
  if (!force && cached && Date.now() - cached.at < 45_000) {
    return cached.brief;
  }

  const bundle = await getEndToEndSignalSnapshot({ forceGlobal: force });
  const targetSym = symbol ? String(symbol).toUpperCase() : null;
  const sig = (targetSym
    ? (bundle.signals || []).find((s) => s.symbol === targetSym)
    : null) || bundle.bestSignal;

  if (!sig) {
    return { ok: false, error: "No live signal snapshot available" };
  }

  let ragLessons = [];
  try {
    const res = hybridRagSearch(`${sig.symbol} ${sig.regime} options entry risk mistake guard`, {
      topK: 3,
      namespaces: ["verified_knowledge", "strategy_insights", "internet_research"],
      autoSyncCode: false,
    });
    ragLessons = (res?.hits || []).map((h) => ({
      id: h.id,
      namespace: h.namespace,
      kind: h.meta?.kind || "KNOWLEDGE",
      text: String(h.text || h.snippet || "").replace(/\s+/g, " ").trim().slice(0, 180),
    }));
  } catch { ragLessons = []; }

  const invalidation = sig.stopLoss
    ? `Strict option SL ₹${sig.stopLoss} hit ya 5m structure reverse hone par turant exit.`
    : sig.blockingReasons?.length
      ? `Wait until blockers clear: ${sig.blockingReasons.slice(0, 2).join("; ")}.`
      : "5m reversal candle ya VIX spike >= 25 par setup invalid maano.";

  const structuredPlan = {
    advisoryOnly: true,
    symbol: sig.symbol,
    action: sig.action,
    contract: sig.contract,
    spot: sig.spot,
    regime: sig.regime,
    convictionHeuristic: sig.conviction,
    entryZone: sig.entryLow && sig.entryHigh ? `₹${sig.entryLow}–₹${sig.entryHigh}` : null,
    stopLoss: sig.stopLoss,
    target1: sig.target1,
    target2: sig.target2,
    rrRatio: sig.rrRatio,
    lotSize: sig.lotSize,
    maxRiskRs: sig.maxRiskRs,
    timeWindow: sig.timeWindow,
    invalidation,
    liveOptionVerified: Boolean(sig.liveOptionVerified),
    blockingReasons: sig.blockingReasons || [],
    matchedStrategy: sig.matchedStrategy || null,
    mistakeGuardChecklist: (sig.matchedMistakeGuards || []).map((g) => g.text),
    pillarsSummary: (sig.pillars || []).map((p) => `${p.name}: ${p.status} (${p.detail})`),
  };

  // Deterministic Devil's Advocate (Risk Officer) counter-check before surfacing any trade brief
  const istHhmm = Number(
    new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(11, 16).replace(":", "")
  );
  const counterReasons = [];
  if (sig.blockingReasons?.length) counterReasons.push(...sig.blockingReasons.slice(0, 2));
  if (sig.matchedStrategy?.conflict) counterReasons.push(`54-Strat conflict: ${sig.matchedStrategy.name} (${sig.matchedStrategy.side})`);
  if (sig.mistakeGuardCaution && sig.matchedMistakeGuards?.[0]?.text) {
    counterReasons.push(`High-severity mistake guard: ${sig.matchedMistakeGuards[0].text.slice(0, 120)}`);
  }
  if (Number(bundle.marketStatus?.indiaVix || 0) >= 21) {
    counterReasons.push(`Elevated India VIX (${bundle.marketStatus.indiaVix}) raises false-sweep & IV-crush risk`);
  }
  if (istHhmm >= 1230 && istHhmm <= 1345) {
    counterReasons.push("Midday theta-chop window (12:30–13:45 IST) — avoid low-momentum option buying");
  }
  if (!sig.liveOptionVerified) {
    counterReasons.push("Live option bid/ask spread or liquidity not yet verified — fail-closed against blind entry");
  }
  const devilsAdvocate = {
    roleId: "RISK_OFFICER",
    riskLevel: counterReasons.length >= 2 || sig.blockingReasons?.length || sig.mistakeGuardCaution ? "HIGH" : counterReasons.length === 1 ? "MEDIUM" : "LOW",
    counterReasons: counterReasons.length ? counterReasons : ["No major structural trap flagged — still obey strict SL & max risk cap"],
    noTradeCondition: invalidation,
  };

  let narrative = "";
  let providerUsed = "deterministic-fallback";
  let synthesizedByLlm = false;

  if (useLlm && !isLlmInCooldown()) {
    const sysPrompt =
      "You are the Lead Options Desk Strategist for an Indian NSE index options research desk (NIFTY, BANKNIFTY, SENSEX). " +
      "Write a crisp 4-5 line Hinglish + English advisory trade brief strictly grounded in the JSON evidence provided. " +
      "STRICT RULES: Never invent prices, strikes, win probabilities, or broker orders. Respect WAIT and SETUP_PENDING exactly. " +
      "Cover: (1) Market read, (2) Action & why, (3) Entry/SL/Target or blocker, (4) Devil's Advocate (Risk Officer) #1 counter-risk & invalidation. Always note advisory/paper-only.";
    const userPrompt = `LIVE EVIDENCE JSON:\n${JSON.stringify({
      globalRegime: bundle.globalScan?.regime,
      globalScore: bundle.globalScan?.globalScore,
      indiaVix: bundle.marketStatus?.indiaVix,
      fiiDiiBias: bundle.marketStatus?.fiiDiiBias,
      plan: structuredPlan,
      devilsAdvocate,
      ragLessons: ragLessons.map((r) => r.text),
    })}`;
    try {
      const llm = await chatWithFreeLLM({
        systemPrompt: sysPrompt,
        userPrompt,
        maxTokens: 320,
        temperature: 0.2,
        purpose: "live_trade_brief",
      });
      if (llm?.ok && String(llm.content || "").trim().length >= 30) {
        narrative = String(llm.content).trim().slice(0, 900);
        providerUsed = `${llm.provider || "llm"}/${llm.model || "auto"}`;
        synthesizedByLlm = true;
      }
    } catch { /* graceful deterministic fallback */ }
  }

  if (!narrative) {
    const guardLine = structuredPlan.mistakeGuardChecklist.length
      ? `Mistake Guard: ${structuredPlan.mistakeGuardChecklist[0].slice(0, 120)}`
      : "Mistake Guard: No active high-severity warnings for this regime.";
    const stratLine = structuredPlan.matchedStrategy
      ? `54-Strat Match: ${structuredPlan.matchedStrategy.name} (${structuredPlan.matchedStrategy.side}${structuredPlan.matchedStrategy.aligned ? ", ALIGNED" : structuredPlan.matchedStrategy.conflict ? ", CONFLICT" : ""}).`
      : "54-Strat Match: Waiting for clean regime confirmation.";
    narrative = [
      `[${sig.symbol} · ${sig.regime} · ${sig.action}] ${sig.reasonHinglish}`,
      stratLine,
      `Invalidation: ${invalidation}`,
      `${guardLine} (Advisory / Paper Only — no auto real-money order.)`,
    ].join(" ");
  }

  const brief = {
    ok: true,
    generatedAt: new Date().toISOString(),
    symbol: sig.symbol,
    action: sig.action,
    advisoryOnly: true,
    synthesizedByLlm,
    providerUsed,
    narrative,
    structuredPlan,
    devilsAdvocate,
    ragLessons,
  };

  _briefCache.set(symKey, { at: Date.now(), brief });
  if (_briefCache.size > 24) {
    const oldest = _briefCache.keys().next().value;
    if (oldest) _briefCache.delete(oldest);
  }

  try {
    recordIntelligenceEntry({
      category: TRACKER_CATEGORIES.LIVE_TRADE_BRIEF,
      symbol: sig.symbol,
      roleId: "MARKET_ANALYST",
      title: `Brief: ${sig.symbol} ${sig.action} (${synthesizedByLlm ? "LLM" : "Rule"})`,
      summary: narrative.slice(0, 320),
      status: sig.action,
      score: sig.conviction,
      dedupeKey: `brief:${sig.symbol}:${sig.action}:${sig.regime}`,
      dedupeWindowMs: 120_000,
      evidenceRefs: [providerUsed, sig.contract, ...(sig.matchedStrategy ? [sig.matchedStrategy.strategyId] : [])].filter(Boolean),
      meta: { synthesizedByLlm, providerUsed, liveOptionVerified: Boolean(sig.liveOptionVerified) },
    });
  } catch { /* non-blocking */ }

  return brief;
}
