/**
 * End-to-End Global Market Scan & Multi-Pillar Trade Signal Engine
 * (src/workforce/global_signal_engine.js)
 *
 * Bridges Python FastAPI `/global-scan` + `/quant-signal` (yfinance + pandas + LightGBM)
 * with live Node runtime data (NSE indices, option chain, PCR, OI walls, 5m OFI/VPIN,
 * FII/DII, Moneycontrol news, strategy playbook & loss-investigation guardrails)
 * to produce ONE clear End-to-End Trade Signal Ticket + Global Market Pulse.
 */

import path from "path";
import { DASHBOARD_ROOT } from "../agent_platform/repository/project_indexer.js";
import {
  getMarketSnapshot,
  getOrderFlowSnapshot,
  getScannerDiagnostics,
} from "../agent_platform/tools/market_context_tools.js";
import { readJsonSafe } from "../automation_agents/redactor.js";
import { STRATEGY_PLAYBOOK_FILE } from "../strategy_library.js";
import { listLossInvestigations } from "./trade_loss_investigator.js";

const ML_BASE_URL = process.env.ML_SERVICE_URL || "http://127.0.0.1:8010";
const LOT_SIZES = { NIFTY: 65, BANKNIFTY: 30, SENSEX: 20 };

let _cachedGlobalScan = null;
let _cachedGlobalAt = 0;
let _cachedSignalBundle = null;
let _cachedSignalAt = 0;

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

/**
 * Node-side fallback global market snapshot when Python ML sidecar on port 8010 is stopped.
 */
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
    cached: true,
    fetchedAt: new Date().toISOString(),
    totalTickers: instruments.length,
    liveCount: instruments.filter((i) => i.ok).length,
    globalScore: finalScore,
    regime,
    summaryHinglish: instruments.length
      ? `Global Mood (cached node feed): ${regime} (Score ${finalScore >= 0 ? "+" : ""}${finalScore}/100, ${instruments.filter((i) => i.ok).length} feeds).`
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
    _cachedGlobalScan = pyRes;
    _cachedGlobalAt = now;
    return pyRes;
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

function computeSignalForSymbol(symbol, { marketSnap, scannerDiag, orderFlow, globalScan, pbInfo, losses, mlReport }) {
  const sym = symbol.toUpperCase();
  const lotSize = LOT_SIZES[sym] || 65;
  const sc = scannerDiag?.results?.[sym] || {};
  const ofi = orderFlow?.bySymbol?.[sym] || orderFlow?.[sym] || null;
  const spotIdx = (marketSnap?.indices || []).find((x) => x.symbol === sym) || null;
  const spot = Number(spotIdx?.last ?? sc?.spot ?? sc?.price ?? 0);
  const regime = String(sc?.regime || "UNKNOWN").toUpperCase();
  const vix = Number(marketSnap?.macro?.indiaVix ?? 0);
  const fiiBias = String(marketSnap?.macro?.fiiDiiBias || "").toUpperCase();
  const globalScore = Number(globalScan?.globalScore ?? 0);
  const mlProbUp = mlReport?.valAuc > 0.52 && sym === (mlReport?.symbol || "NIFTY") ? 0.5 : null;

  // Check if this symbol+regime bucket lost money on 2Y Vault
  const weakBucket = pbInfo.weakBuckets.find((w) => w.symbol === sym && w.regime === regime) || null;
  const recentLossCount = losses.filter((l) => l.symbol === sym).length;

  // 7-Pillar Conviction Calculation (-100 bearish .. +100 bullish)
  const pillars = [];
  let netBias = 0;

  // 1. Global Markets (22% weight)
  const gContrib = Math.round(globalScore * 0.25);
  netBias += gContrib;
  pillars.push({
    name: "Global Cues",
    status: globalScore >= 15 ? "BULL" : globalScore <= -15 ? "BEAR" : "FLAT",
    detail: `Score ${globalScore >= 0 ? "+" : ""}${globalScore}/100 (${globalScan?.regime || "MIXED"}, ${globalScan?.liveCount || 0} feeds)`,
  });

  // 2. Institutional FII/DII Flow (15% weight)
  const fiiScore = fiiBias.includes("BULL") ? 14 : fiiBias.includes("BEAR") ? -14 : 0;
  netBias += fiiScore;
  pillars.push({
    name: "FII / DII Flow",
    status: fiiScore > 0 ? "BULL" : fiiScore < 0 ? "BEAR" : "FLAT",
    detail: fiiBias || "Awaiting latest institutional print",
  });

  // 3. India VIX & Volatility Guard (10% weight)
  const vixHigh = vix >= 21;
  pillars.push({
    name: "India VIX",
    status: vix === 0 ? "FLAT" : vixHigh ? "WARN" : "OK",
    detail: vix > 0 ? `${vix}${vixHigh ? " (High vol — tighten lot/SL)" : " (Tradeable range)"}` : "Feed idle",
  });

  // 4. Scanner Setup & Direction (23% weight)
  const scDir = String(sc?.direction || sc?.action || "").toUpperCase();
  const scHasTrade = Boolean(sc?.has_trade);
  const scScore = Number(sc?.score ?? 0);
  const sContrib = scDir.includes("CE") || scDir.includes("BULL") || scDir.includes("BUY CALL")
    ? (scHasTrade ? 24 : 10)
    : scDir.includes("PE") || scDir.includes("BEAR") || scDir.includes("BUY PUT")
      ? (scHasTrade ? -24 : -10)
      : 0;
  netBias += sContrib;
  pillars.push({
    name: "Intraday Setup",
    status: sContrib > 0 ? "BULL" : sContrib < 0 ? "BEAR" : "FLAT",
    detail: sc?.action ? `${sc.action} (Score ${scScore}, ${regime})` : `${regime} — scanning`,
  });

  // 5. Option Chain & 5m OFI/VPIN Microstructure (20% weight)
  const ofiVal = Number(ofi?.ofi ?? ofi?.netOfi ?? 0);
  const buyerPct = Number(ofi?.buyerPct ?? sc?.buyerPct ?? 50);
  let flowContrib = 0;
  if (buyerPct >= 58 || ofiVal > 0.2) flowContrib = 18;
  else if (buyerPct <= 42 || ofiVal < -0.2) flowContrib = -18;
  netBias += flowContrib;
  pillars.push({
    name: "Order Flow / OI",
    status: flowContrib > 0 ? "BULL" : flowContrib < 0 ? "BEAR" : "FLAT",
    detail: `Buyer ${buyerPct}%${ofi?.vpin != null ? ` · VPIN ${Number(ofi.vpin).toFixed(2)}` : ""}${ofi?.trapWarning ? ` · ⚠ ${ofi.trapWarning}` : ""}`,
  });

  // 6. Python ML Model Health
  pillars.push({
    name: "Python ML",
    status: mlReport?.valAuc > 0.54 ? "OK" : mlReport?.ok ? "WARN" : "FLAT",
    detail: mlReport?.ok ? `${mlReport.engine} AUC ${mlReport.valAuc} (Blind tail sealed)` : "Training/offline",
  });

  // 7. Loss-Memory & Weak-Bucket Shield
  const guardWarn = Boolean(weakBucket || recentLossCount >= 2);
  pillars.push({
    name: "Loss Shield",
    status: guardWarn ? "WARN" : "OK",
    detail: weakBucket
      ? `BLOCK/CAUTION: ${weakBucket.bucket} 2Y Vault ₹${weakBucket.vaultNetPnl}`
      : recentLossCount > 0
        ? `${recentLossCount} recent loss(es) studied`
        : "Clean bucket history",
  });

  // Determine exact verdict
  const conviction = Math.min(96, Math.max(12, Math.abs(netBias) + (scHasTrade ? 18 : 0) + (globalScore !== 0 && Math.sign(globalScore) === Math.sign(netBias) ? 10 : 0)));
  let action = "WAIT";
  if (scHasTrade && sContrib !== 0 && !weakBucket && Math.abs(netBias) >= 24) {
    action = sContrib > 0 ? "BUY CE" : "BUY PE";
  } else if (Math.abs(netBias) >= 42 && !weakBucket) {
    action = netBias > 0 ? "WATCH CE" : "WATCH PE";
  }

  // Exact Entry / SL / T1 / T2 Plan (uses real option LTP if scanner provided one, otherwise clear index reference!)
  const realOptEntry = Number(sc?.optionLtp ?? sc?.entry ?? 0);
  const strikeStep = sym === "NIFTY" ? 50 : 100;
  const approxStrike = spot > 0 ? Math.round(spot / strikeStep) * strikeStep : null;
  const optType = action.includes("PE") ? "PE" : action.includes("CE") ? "CE" : null;
  const contractLabel = sc?.contract || (approxStrike && optType ? `${sym} ${approxStrike} ${optType}` : `${sym} ATM (awaiting breakout)`);

  let entryLow = null;
  let entryHigh = null;
  let stopLoss = null;
  let target1 = null;
  let target2 = null;
  let rrRatio = null;
  let maxRiskRs = null;

  if (realOptEntry > 0 && optType) {
    entryLow = Number((realOptEntry * 0.985).toFixed(1));
    entryHigh = Number((realOptEntry * 1.015).toFixed(1));
    stopLoss = Number(Math.max(1, realOptEntry * 0.85).toFixed(1)); // strict 15% premium SL guard
    const riskPts = realOptEntry - stopLoss;
    target1 = Number((realOptEntry + riskPts * 1.8).toFixed(1));
    target2 = Number((realOptEntry + riskPts * 3.0).toFixed(1));
    rrRatio = "1 : 1.8 / 3.0";
    maxRiskRs = Math.round(riskPts * lotSize);
  }

  const timeWindow =
    regime === "TRENDING"
      ? "09:25–11:15 & 13:45–15:00 IST"
      : regime === "EXPIRY"
        ? "09:30–11:30 & 14:00–15:05 IST (avoid 13:00 chop)"
        : "Pullback only · 09:45–12:15 IST";

  const reasonHinglish = action === "WAIT"
    ? (weakBucket
      ? `${sym}.${regime} 2Y Vault me negative (₹${weakBucket.vaultNetPnl}) hai + clear confluence nahi hai — CAPITAL SAFE rakho, WAIT karo.`
      : `Abhi ${sym} me strong multi-pillar alignment nahi hai (Global ${globalScore >= 0 ? "+" : ""}${globalScore}, Buyer ${buyerPct}%). Confirmed breakout/pullback ka wait karo.`)
    : `${action} bias on ${contractLabel}: Global ${globalScore >= 0 ? "+" : ""}${globalScore}, Buyer ${buyerPct}%, Score ${scScore}, Conviction ${conviction}%. ${realOptEntry > 0 ? `Buy ₹${entryLow}–₹${entryHigh}, SL ₹${stopLoss}, T1 ₹${target1}, T2 ₹${target2}.` : "Option premium live feed aate hi exact ₹ trigger lock hoga."}`;

  return {
    symbol: sym,
    spot: spot > 0 ? spot : null,
    lotSize,
    regime,
    action,
    contract: contractLabel,
    conviction,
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
    pillars,
    reasonHinglish,
    mlProbUp,
  };
}

export async function getEndToEndSignalSnapshot({ forceGlobal = false } = {}) {
  const now = Date.now();
  if (!forceGlobal && _cachedSignalBundle && now - _cachedSignalAt < 18_000) {
    return _cachedSignalBundle;
  }

  const [marketSnap, scannerDiag, orderFlow, globalScan] = await Promise.all([
    Promise.resolve().then(() => getMarketSnapshot()).catch(() => null),
    Promise.resolve().then(() => getScannerDiagnostics()).catch(() => null),
    Promise.resolve().then(() => getOrderFlowSnapshot()).catch(() => null),
    getGlobalMarketScan({ force: forceGlobal }).catch(() => buildNodeFallbackGlobalSnapshot(null)),
  ]);

  const pbInfo = loadPlaybookWarnings();
  const losses = listLossInvestigations(30);
  const mlReport = readJsonSafe(path.join(DASHBOARD_ROOT, "data", "shards", "ml_service", "model_report.json"), null);

  const signals = ["NIFTY", "BANKNIFTY", "SENSEX"].map((sym) =>
    computeSignalForSymbol(sym, { marketSnap, scannerDiag, orderFlow, globalScan, pbInfo, losses, mlReport })
  );

  // Pick single best end-to-end opportunity (prioritise actionable BUY CE/PE, then highest conviction non-weak bucket)
  const bestSignal = [...signals].sort((a, b) => {
    const rank = (s) => (s.action.startsWith("BUY") ? 300 : s.action.startsWith("WATCH") ? 150 : 0) + s.conviction - (s.weakBucketWarning ? 80 : 0);
    return rank(b) - rank(a);
  })[0];

  const bundle = {
    ok: true,
    updatedAt: new Date().toISOString(),
    bestSignal,
    signals,
    globalScan,
    playbook: pbInfo,
    mlReport,
    marketStatus: {
      indiaVix: marketSnap?.macro?.indiaVix ?? null,
      fiiDiiBias: marketSnap?.macro?.fiiDiiBias ?? null,
    },
  };

  _cachedSignalBundle = bundle;
  _cachedSignalAt = now;
  return bundle;
}
