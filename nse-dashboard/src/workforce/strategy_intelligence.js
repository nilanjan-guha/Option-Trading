/**
 * Strategy Intelligence & Selection Engine (src/workforce/strategy_intelligence.js)
 *
 * Determines the current market regime and evaluates all eligible enabled strategies
 * from the 54-strategy library against live/historical evidence.
 *
 * Strict integrity rules:
 * - Never averages heuristic strategy scores into a fake probability.
 * - Only exposes `calibratedProbability` when backed by a fresh real ML `/quant-signal`.
 * - If eligible strategies conflict (LONG vs SHORT) or critical data is missing, returns WAIT.
 * - Never forces a daily trade.
 */

import { calcAtr } from "../trading/indicators.js";
import { getLocalSessionClock } from "../core/session_calendars.js";
import { getStrategyCatalog } from "../trading/strategy_catalog.js";

const REGIME_CATEGORIES = {
  TRENDING: new Set(["Trend Following", "Breakout", "Smart Money / ICT / SMC"]),
  BREAKOUT: new Set(["Breakout", "Trend Following", "Time and Event Based"]),
  SIDEWAYS: new Set(["Mean Reversion", "Reversal and Liquidity Sweep", "Options Specific"]),
  HIGH_VOL: new Set(["Reversal and Liquidity Sweep", "Breakout", "Options Specific", "Smart Money / ICT / SMC"]),
  LOW_VOL: new Set(["Mean Reversion", "Options Specific"]),
  EXPIRY: new Set(["Options Specific", "Time and Event Based", "Reversal and Liquidity Sweep"]),
  NEWS_EVENT: new Set(["Time and Event Based", "Reversal and Liquidity Sweep"]),
};

export function classifyMarketRegime({
  candles = [],
  vix = null,
  market = "NSE_BSE",
  isExpiry = false,
  newsEvents = null,
} = {}) {
  const n = Array.isArray(candles) ? candles.length : 0;
  if (n < 20) {
    return { regime: "INSUFFICIENT_DATA", confidence: null, reasons: ["Fewer than 20 candles available"] };
  }
  const idx = n - 1;
  const last = candles[idx];
  const prev20 = candles[idx - 20];
  const close = Number(last?.c || 0);
  const oldClose = Number(prev20?.c || close);
  const movePct = oldClose > 0 ? ((close - oldClose) / oldClose) * 100 : 0;
  const atr = calcAtr(candles, idx, 14);
  const atrPct = close > 0 && atr ? (atr / close) * 100 : 0;
  const clock = getLocalSessionClock(last?.ts || Date.now(), market);
  const reasons = [];

  if (Array.isArray(newsEvents) && newsEvents.some((e) => e?.highImpact)) {
    reasons.push("High-impact scheduled news event active");
    return { regime: "NEWS_EVENT", movePct: Number(movePct.toFixed(2)), atrPct: Number(atrPct.toFixed(2)), vix, sessionBucket: clock.sessionBucket, reasons };
  }
  if (isExpiry) {
    reasons.push("Expiry session active");
    return { regime: "EXPIRY", movePct: Number(movePct.toFixed(2)), atrPct: Number(atrPct.toFixed(2)), vix, sessionBucket: clock.sessionBucket, reasons };
  }
  if (Number.isFinite(Number(vix)) && Number(vix) >= 22) {
    reasons.push(`Elevated VIX (${Number(vix).toFixed(1)})`);
    return { regime: "HIGH_VOL", movePct: Number(movePct.toFixed(2)), atrPct: Number(atrPct.toFixed(2)), vix: Number(vix), sessionBucket: clock.sessionBucket, reasons };
  }
  if (clock.inOrb && Math.abs(movePct) >= 0.35) {
    reasons.push("Opening range expansion");
    return { regime: "BREAKOUT", movePct: Number(movePct.toFixed(2)), atrPct: Number(atrPct.toFixed(2)), vix, sessionBucket: clock.sessionBucket, reasons };
  }
  if (Math.abs(movePct) >= 0.55) {
    reasons.push(`20-bar directional move ${movePct.toFixed(2)}%`);
    return { regime: "TRENDING", movePct: Number(movePct.toFixed(2)), atrPct: Number(atrPct.toFixed(2)), vix, sessionBucket: clock.sessionBucket, reasons };
  }
  if (atrPct <= 0.14) {
    reasons.push(`Compressed ATR (${atrPct.toFixed(2)}%)`);
    return { regime: "LOW_VOL", movePct: Number(movePct.toFixed(2)), atrPct: Number(atrPct.toFixed(2)), vix, sessionBucket: clock.sessionBucket, reasons };
  }
  reasons.push(`Range-bound 20-bar drift (${movePct.toFixed(2)}%)`);
  return { regime: "SIDEWAYS", movePct: Number(movePct.toFixed(2)), atrPct: Number(atrPct.toFixed(2)), vix, sessionBucket: clock.sessionBucket, reasons };
}

export function selectBestStrategyForMarket({
  symbol = "NIFTY",
  market = "NSE_BSE",
  timeframe = "5m",
  candles = [],
  vix = null,
  optionChain = null,
  orderFlow = null,
  dom = null,
  historicalOi = null,
  historicalIv = null,
  gamma = null,
  newsEvents = null,
  isExpiry = false,
  sectorStrength = null,
  breadth = null,
  mlQuantSignal = null,
  require5mConfirmation = true,
  has5mConfirmation = true,
} = {}) {
  const regimeInfo = classifyMarketRegime({ candles, vix, market, isExpiry, newsEvents });
  const catalog = getStrategyCatalog();
  const baseResponse = {
    generatedAt: new Date().toISOString(),
    symbol,
    market,
    timeframe,
    regime: regimeInfo,
    sectorStrength,
    breadth,
    optionsDataAvailable: Boolean(optionChain?.rows?.length),
    calibratedProbability: mlQuantSignal?.fresh && Number.isFinite(Number(mlQuantSignal?.probUp))
      ? Number(mlQuantSignal.probUp)
      : null,
    probabilitySource: mlQuantSignal?.fresh && Number.isFinite(Number(mlQuantSignal?.probUp))
      ? "PYTHON_ML_QUANT_SIGNAL"
      : "UNAVAILABLE_NO_FRESH_MODEL_PREDICTION",
  };

  if (regimeInfo.regime === "INSUFFICIENT_DATA") {
    return {
      ...baseResponse,
      decision: "WAIT",
      selectedStrategy: null,
      reason: "Insufficient historical candles (<20) to classify regime or evaluate strategies.",
      longSignals: [],
      shortSignals: [],
      rejected: [],
    };
  }
  if (Number.isFinite(Number(vix)) && Number(vix) >= 25) {
    return {
      ...baseResponse,
      decision: "WAIT",
      selectedStrategy: null,
      reason: `Risk gate active: VIX ${Number(vix).toFixed(1)} >= 25 (extreme volatility).`,
      longSignals: [],
      shortSignals: [],
      rejected: [],
    };
  }

  const preferredCategories = REGIME_CATEGORIES[regimeInfo.regime] || REGIME_CATEGORIES.SIDEWAYS;
  const idx = candles.length - 1;
  const longSignals = [];
  const shortSignals = [];
  const rejected = [];

  for (const s of catalog) {
    if (!s.enabled) {
      rejected.push({ strategyId: s.strategyId, name: s.name, reason: "DISABLED" });
      continue;
    }
    if (!s.markets.includes(market)) {
      rejected.push({ strategyId: s.strategyId, name: s.name, reason: `NOT_FOR_${market}` });
      continue;
    }
    const sig = s.evaluate(candles, idx, {
      symbol,
      market,
      timeframe,
      params: s.parameters,
      require5mConfirmation,
      has5mConfirmation,
      optionChain,
      orderFlow,
      dom,
      historicalOi,
      historicalIv,
      gamma,
      newsEvents,
      isExpiry,
    });
    if (sig?.status === "DATA_UNAVAILABLE") {
      rejected.push({ strategyId: s.strategyId, name: s.name, reason: `DATA_UNAVAILABLE (${s.dataRequirement})` });
      continue;
    }
    if (!sig || sig.side === "WAIT") {
      rejected.push({ strategyId: s.strategyId, name: s.name, reason: sig?.reason || "NO_TRIGGER" });
      continue;
    }
    const isRegimeFit = preferredCategories.has(s.category);
    const validated = s.backtestStatus === "VALIDATED";
    const lastHist = Array.isArray(s.performanceHistory) && s.performanceHistory.length
      ? s.performanceHistory[s.performanceHistory.length - 1]
      : null;
    const histPf = Number(lastHist?.metrics?.profitFactor ?? 0);
    const histNet = Number(lastHist?.metrics?.netPnl ?? 0);
    const pfBonus = histPf >= 1.6 ? 5 : histPf >= 1.25 ? 3 : 0;
    const lossPenalty = lastHist && histNet < 0 ? -3 : 0;
    const entry = {
      strategyId: s.strategyId,
      name: s.name,
      category: s.category,
      version: s.version,
      side: sig.side,
      stop: sig.stop,
      target: sig.target,
      reason: sig.reason || s.entryRule,
      invalidation: s.invalidation,
      isRegimeFit,
      validated,
      historicalPf: lastHist ? Number(histPf.toFixed(2)) : null,
      historicalNetPnl: lastHist ? Number(histNet.toFixed(2)) : null,
      backtestStatus: s.backtestStatus,
      rankScore: (validated ? 10 : 0) + (isRegimeFit ? 5 : 0) + pfBonus + lossPenalty,
    };
    if (sig.side === "LONG") longSignals.push(entry);
    else if (sig.side === "SHORT") shortSignals.push(entry);
  }

  const regimeDiagnostics = {
    movePct: regimeInfo.movePct ?? null,
    atrPct: regimeInfo.atrPct ?? null,
    sessionBucket: regimeInfo.sessionBucket ?? null,
    evaluatedCount: catalog.length,
    alignedCount: longSignals.length + shortSignals.length,
    topCandidates: [...longSignals, ...shortSignals]
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, 4)
      .map((x) => ({ strategyId: x.strategyId, side: x.side, rankScore: x.rankScore, validated: x.validated, historicalPf: x.historicalPf })),
  };

  // Conflict rule: NEVER average opposing directional triggers — return WAIT!
  if (longSignals.length > 0 && shortSignals.length > 0) {
    return {
      ...baseResponse,
      decision: "WAIT",
      selectedStrategy: null,
      regimeDiagnostics,
      reason: `Directional conflict: ${longSignals.length} LONG vs ${shortSignals.length} SHORT strategies triggered simultaneously.`,
      longSignals,
      shortSignals,
      rejected: rejected.slice(0, 30),
    };
  }

  const active = [...longSignals, ...shortSignals].sort((a, b) => b.rankScore - a.rankScore);
  if (!active.length) {
    return {
      ...baseResponse,
      decision: "WAIT",
      selectedStrategy: null,
      regimeDiagnostics,
      reason: `No enabled strategy triggered for ${regimeInfo.regime} regime.`,
      longSignals,
      shortSignals,
      rejected: rejected.slice(0, 30),
    };
  }

  const best = active[0];
  const others = active.slice(1).map((o) => ({ strategyId: o.strategyId, name: o.name, reason: "LOWER_REGIME_OR_VALIDATION_PRIORITY" }));
  return {
    ...baseResponse,
    decision: "SELECT",
    selectedStrategy: best,
    regimeDiagnostics,
    supportingEvidence: [
      `Market regime: ${regimeInfo.regime}`,
      `Matched ${active.length} non-conflicting ${best.side} strategy signal(s).`,
      best.validated ? "Strategy has validated walk-forward + blind holdout history." : "Caution: strategy is not yet blind-holdout validated.",
      ...(best.historicalPf ? [`Recorded backtest PF=${best.historicalPf} (Net ₹${best.historicalNetPnl})`] : []),
      ...(mlQuantSignal?.fresh ? [`Fresh ML directional probUp=${Number(mlQuantSignal.probUp).toFixed(3)}`] : ["No fresh ML directional prediction attached — probability omitted."]),
    ],
    riskAssessment: {
      stop: best.stop,
      target: best.target,
      requireLiveOptionPremiumCheck: true,
      note: "Signal selection is NOT an order instruction; live option premium, spread & Risk Officer checks still apply.",
    },
    longSignals,
    shortSignals,
    rejected: [...others, ...rejected.slice(0, 20)],
  };
}
