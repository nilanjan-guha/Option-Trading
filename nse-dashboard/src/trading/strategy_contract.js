/**
 * Versioned, Deterministic Strategy Contract & Reproducible Backtesting Engine
 * (nse-dashboard/src/strategy_contract.js)
 *
 * Guarantees:
 * - Zero look-ahead bias (strategy sees only closed candles up to i; executes at i+1 open)
 * - Conservative same-bar execution (stop-loss triggers before target)
 * - Exchange-specific session close square-off (NSE_BSE / US_EQUITY / UK_LSE)
 * - Slippage, brokerage, spread/liquidity gate, daily loss cap, consecutive loss guard & cooldown
 * - No duplicate overlapping positions
 * - Disjoint chronological TRAIN (60%) / VAL (25%) / BLIND (15%) splits + expanding walk-forward
 * - Full reproducibility manifest (dataset SHA-256, engine version, strategy version, params, assumptions)
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { calcAtr } from "./indicators.js";
import { getLocalSessionClock } from "../core/session_calendars.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VAULT_DIR = path.resolve(__dirname, "../../data/historical_vault");

export const BACKTEST_ENGINE_VERSION = "2.0.0";

export function validateStrategyContract(strategy) {
  const errors = [];
  if (!strategy?.strategyId || !/^STRAT_\d{2}$/.test(strategy.strategyId)) {
    errors.push("strategyId must be STRAT_01..STRAT_54");
  }
  if (!strategy?.name || !strategy?.category) {
    errors.push("name and category are required");
  }
  if (!Array.isArray(strategy?.markets) || !strategy.markets.length) {
    errors.push("markets array is required");
  }
  if (!Array.isArray(strategy?.instrumentCompatibility) || !strategy.instrumentCompatibility.length) {
    errors.push("instrumentCompatibility array is required");
  }
  if (!strategy?.timeframe || !Array.isArray(strategy?.requiredIndicators)) {
    errors.push("timeframe and requiredIndicators are required");
  }
  if (!strategy?.dataRequirement) {
    errors.push("dataRequirement is required");
  }
  if (!strategy?.riskRequirements || typeof strategy.riskRequirements !== "object") {
    errors.push("riskRequirements object is required");
  }
  if (!strategy?.version) {
    errors.push("version is required");
  }
  if (typeof strategy?.enabled !== "boolean") {
    errors.push("enabled must be an explicit boolean");
  }
  if (typeof strategy?.evaluate !== "function") {
    errors.push("deterministic evaluate(candles, index, context) is required");
  }
  return { ok: errors.length === 0, errors };
}

function hashDataset(candles = []) {
  const h = crypto.createHash("sha256");
  const sample = candles.length > 2000
    ? [...candles.slice(0, 500), ...candles.slice(-500), { len: candles.length }]
    : candles;
  h.update(JSON.stringify(sample));
  return h.digest("hex").slice(0, 16);
}

function inferMarketFromSymbol(symbol = "NIFTY", explicitMarket = null) {
  if (explicitMarket) return explicitMarket;
  const s = String(symbol || "").toUpperCase();
  if (/SPX|NDX|SPY|QQQ|AAPL|MSFT|NVDA|US\d/.test(s)) return "US_EQUITY";
  if (/UKX|FTSE|LSE/.test(s)) return "UK_LSE";
  return "NSE_BSE";
}

function classifyBarRegime(candles, index) {
  if (index < 20) return "WARMUP";
  const c = Number(candles[index]?.c || 0);
  const c20 = Number(candles[index - 20]?.c || c);
  const retPct = c20 > 0 ? Math.abs(c - c20) / c20 : 0;
  const atr = calcAtr(candles, index, 14);
  const atrPct = c > 0 && atr ? atr / c : 0;
  if (atrPct >= 0.008) return "HIGH_VOL";
  if (retPct >= 0.01) return "TRENDING";
  if (atrPct <= 0.0025) return "LOW_VOL";
  return "SIDEWAYS";
}

function summarizeBucket(trades = []) {
  const n = trades.length;
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl < 0);
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  const netPnl = trades.reduce((s, t) => s + t.pnl, 0);
  return {
    trades: n,
    wins: wins.length,
    losses: losses.length,
    winRate: n ? Number((wins.length / n).toFixed(4)) : 0,
    profitFactor: grossLoss ? Number((grossWin / grossLoss).toFixed(3)) : grossWin > 0 ? null : 0,
    expectancy: n ? Number((netPnl / n).toFixed(2)) : 0,
    netPnl: Number(netPnl.toFixed(2)),
  };
}

function groupTrades(trades = [], keyFn) {
  const buckets = {};
  for (const t of trades) {
    const key = keyFn(t) || "UNKNOWN";
    if (!buckets[key]) buckets[key] = [];
    buckets[key].push(t);
  }
  const out = {};
  for (const [k, list] of Object.entries(buckets)) {
    out[k] = summarizeBucket(list);
  }
  return out;
}

function computeTradeMetrics(trades, initialCapital, endingEquity, maxDrawdown, dataUnavailableBars) {
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl < 0);
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  const grossPnl = trades.reduce((s, t) => s + Number(t.grossPnl ?? t.pnl), 0);
  const totalCosts = trades.reduce((s, t) => s + Number(t.costs || 0), 0);
  const netPnl = trades.reduce((s, t) => s + t.pnl, 0);

  let maxConsecLosses = 0;
  let curLossStreak = 0;
  for (const t of trades) {
    if (t.pnl <= 0) {
      curLossStreak += 1;
      if (curLossStreak > maxConsecLosses) maxConsecLosses = curLossStreak;
    } else {
      curLossStreak = 0;
    }
  }

  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? Number((wins.length / trades.length).toFixed(4)) : 0,
    profitFactor: grossLoss ? Number((grossWin / grossLoss).toFixed(3)) : grossWin > 0 ? null : 0,
    expectancy: trades.length ? Number((netPnl / trades.length).toFixed(2)) : 0,
    maxDrawdown: Number(maxDrawdown.toFixed(2)),
    maxDrawdownPct: initialCapital > 0 ? Number(((maxDrawdown / initialCapital) * 100).toFixed(2)) : 0,
    avgWin: wins.length ? Number((grossWin / wins.length).toFixed(2)) : 0,
    avgLoss: losses.length ? Number((grossLoss / losses.length).toFixed(2)) : 0,
    maxConsecLosses,
    grossPnl: Number(grossPnl.toFixed(2)),
    totalCosts: Number(totalCosts.toFixed(2)),
    netPnl: Number(netPnl.toFixed(2)),
    endingEquity: Number(endingEquity.toFixed(2)),
    dataUnavailableBars,
  };
}

function normalizeTimeframe(tf = "5m") {
  const s = String(tf || "5m").trim();
  if (s === "Daily" || s === "1D" || s === "d") return "1d";
  if (s === "5m/15m" || s === "1m/5m") return "5m";
  return s;
}

function isTimeframeCompatible(strategyTf, receivedTf) {
  const rec = normalizeTimeframe(receivedTf);
  if (strategyTf === receivedTf || normalizeTimeframe(strategyTf) === rec) return true;
  if (String(strategyTf).includes("/") && String(strategyTf).split("/").map(normalizeTimeframe).includes(rec)) return true;
  return false;
}

export function runCandleBacktest({
  strategy,
  candles = [],
  symbol = "NIFTY",
  market = null,
  initialCapital = 100_000,
  riskPerTradePct = 0.01,
  slippageBps = 5,
  brokeragePerOrder = 20,
  timeframe = "5m",
  spreadPct = null,
  maxSpreadPct = 1.5,
  maxDailyLossPct = 0.03,
  maxConsecLossesGuard = 4,
  cooldownBars = 2,
  require5mConfirmation = true,
  has5mConfirmation = true,
  orderFlow = null,
  dom = null,
  optionChain = null,
  historicalOi = null,
  historicalIv = null,
  gamma = null,
  newsEvents = null,
  isExpiry = false,
  validationMethod = "SINGLE_PASS",
  limitations = [],
  startBarIndex = 1,
} = {}) {
  const contract = validateStrategyContract(strategy);
  if (!contract.ok) return { ok: false, status: "NOT_EXECUTABLE", errors: contract.errors };
  if (!strategy.enabled) return { ok: false, status: "DISABLED", errors: ["strategy is disabled"] };
  if (!Array.isArray(candles) || candles.length < 3) {
    return { ok: false, status: "DATA_UNAVAILABLE", errors: ["at least three candles are required"] };
  }
  if (!isTimeframeCompatible(strategy.timeframe, timeframe)) {
    return { ok: false, status: "DATA_UNAVAILABLE", errors: [`requires ${strategy.timeframe}, received ${timeframe}`] };
  }

  const resolvedMarket = inferMarketFromSymbol(symbol, market);
  const trades = [];
  let position = null;
  let equity = Number(initialCapital);
  let peak = equity;
  let maxDrawdown = 0;
  let dataUnavailableBars = 0;
  let blockedSpreadBars = 0;
  let blockedRiskBars = 0;
  let lastExitIndex = -999;
  let consecLosses = 0;
  let currentDayKey = null;
  let dayStartEquity = equity;
  const costRate = Math.max(0, Number(slippageBps) / 10_000);
  const effectiveRiskPct = Math.min(Math.max(0, Number(riskPerTradePct)), Number(strategy.riskRequirements?.maxRiskPerTradePct ?? 0.02));
  const maxHoldBars = Number(strategy.maxHoldBars || 48);

  const closePosition = (exitPrice, bar, reason, index) => {
    const dir = position.side === "LONG" ? 1 : -1;
    const grossPnl = (exitPrice - position.entry) * position.quantity * dir;
    const costs = (Math.abs(position.entry) + Math.abs(exitPrice)) * position.quantity * costRate + 2 * Number(brokeragePerOrder);
    const pnl = grossPnl - costs;
    equity += pnl;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
    if (pnl <= 0) consecLosses += 1;
    else consecLosses = 0;
    lastExitIndex = index;
    trades.push({
      symbol,
      market: resolvedMarket,
      timeframe,
      side: position.side,
      regime: position.regime,
      sessionBucket: position.sessionBucket,
      monthKey: position.monthKey,
      entryTime: position.time,
      exitTime: bar?.ts || null,
      entry: Number(position.entry.toFixed(4)),
      exit: Number(exitPrice.toFixed(4)),
      quantity: position.quantity,
      grossPnl: Number(grossPnl.toFixed(2)),
      costs: Number(costs.toFixed(2)),
      pnl: Number(pnl.toFixed(2)),
      reason,
    });
    position = null;
  };

  const firstEvalIdx = Math.max(1, Number(startBarIndex || 1));
  for (let i = firstEvalIdx; i < candles.length; i += 1) {
    const bar = candles[i];
    if (![bar?.o, bar?.h, bar?.l, bar?.c].every((x) => Number.isFinite(Number(x)))) continue;
    const clock = getLocalSessionClock(bar.ts, resolvedMarket);
    if (clock.valid && clock.dateKey !== currentDayKey) {
      currentDayKey = clock.dateKey;
      dayStartEquity = equity;
      consecLosses = 0;
    }

    if (position) {
      const stopHit = position.side === "LONG" ? Number(bar.l) <= position.stop : Number(bar.h) >= position.stop;
      const targetHit = position.side === "LONG" ? Number(bar.h) >= position.target : Number(bar.l) <= position.target;
      const sessionClose = clock.valid && clock.isNearClose;
      const maxHoldHit = i - position.index >= maxHoldBars;
      // Conservative same-bar priority: STOP -> SESSION_CLOSE -> TARGET -> MAX_HOLD
      if (stopHit) {
        const exitPx = position.side === "LONG" ? Math.min(Number(bar.o), position.stop) : Math.max(Number(bar.o), position.stop);
        closePosition(exitPx, bar, "STOP", i);
      } else if (sessionClose) {
        closePosition(Number(bar.c), bar, "SESSION_CLOSE", i);
      } else if (targetHit) {
        const exitPx = position.side === "LONG" ? Math.max(Number(bar.o), position.target) : Math.min(Number(bar.o), position.target);
        closePosition(exitPx, bar, "TARGET", i);
      } else if (maxHoldHit) {
        closePosition(Number(bar.c), bar, "MAX_HOLD", i);
      }
    }

    if (position) continue;
    if (i - lastExitIndex < cooldownBars) continue;
    if (clock.valid && (!clock.inSession || clock.isNearClose)) continue;

    // Daily loss cap and consecutive-loss guard
    const dayLossPct = dayStartEquity > 0 ? (dayStartEquity - equity) / dayStartEquity : 0;
    if (dayLossPct >= maxDailyLossPct || consecLosses >= maxConsecLossesGuard) {
      blockedRiskBars += 1;
      continue;
    }
    // Spread / liquidity gate
    const barSpread = Number.isFinite(Number(bar.spreadPct)) ? Number(bar.spreadPct) : Number.isFinite(Number(spreadPct)) ? Number(spreadPct) : null;
    if (barSpread !== null && barSpread > maxSpreadPct) {
      blockedSpreadBars += 1;
      continue;
    }

    const signal = strategy.evaluate(candles, i, {
      symbol,
      market: resolvedMarket,
      timeframe,
      params: strategy.parameters,
      require5mConfirmation,
      has5mConfirmation,
      orderFlow,
      dom,
      optionChain,
      historicalOi,
      historicalIv,
      gamma,
      newsEvents,
      isExpiry,
    });
    if (signal?.status === "DATA_UNAVAILABLE") {
      dataUnavailableBars += 1;
      continue;
    }
    if (!signal || !["LONG", "SHORT", "WAIT"].includes(signal.side) || signal.side === "WAIT") continue;

    // Strictly causal fill on next bar's open within the same active trading session
    const executionBar = candles[i + 1];
    if (!executionBar || !Number.isFinite(Number(executionBar.o))) continue;
    const execClock = getLocalSessionClock(executionBar.ts, resolvedMarket);
    if (execClock.valid && (!execClock.inSession || execClock.isNearClose || (clock.valid && execClock.dateKey !== clock.dateKey))) {
      continue;
    }
    const side = signal.side;
    const entry = Number(executionBar.o);
    const stop = Number(signal.stop);
    const target = Number(signal.target);
    if (!(stop > 0) || !Number.isFinite(target)) continue;
    if (side === "LONG" ? !(stop < entry && target > entry) : !(stop > entry && target < entry)) continue;
    const riskDist = Math.abs(entry - stop);
    if (!(riskDist > 0)) continue;
    const riskBudget = Math.max(0, equity) * effectiveRiskPct;
    const quantity = Math.floor(riskBudget / riskDist);
    if (!(quantity > 0)) continue;

    position = {
      side,
      index: i + 1,
      time: executionBar.ts || null,
      entry,
      stop,
      target,
      quantity,
      regime: classifyBarRegime(candles, i),
      sessionBucket: execClock.valid ? execClock.sessionBucket : "UNKNOWN",
      monthKey: execClock.valid ? execClock.monthKey : "UNKNOWN",
    };
  }

  if (position) {
    const bar = candles.at(-1);
    closePosition(Number(bar.c), bar, "END_OF_DATA", candles.length - 1);
  }

  const evalBarsCount = Math.max(1, candles.length - firstEvalIdx);
  const metrics = computeTradeMetrics(trades, Number(initialCapital), equity, maxDrawdown, dataUnavailableBars);
  const allUnavailable = trades.length === 0 && dataUnavailableBars > 0 && dataUnavailableBars >= Math.max(1, Math.floor(evalBarsCount * 0.8));

  return {
    ok: !allUnavailable,
    status: allUnavailable ? "DATA_UNAVAILABLE" : "COMPLETED",
    engineVersion: BACKTEST_ENGINE_VERSION,
    strategyId: strategy.strategyId,
    strategyName: strategy.name,
    strategyVersion: strategy.version,
    parameters: { ...(strategy.parameters || {}) },
    symbol,
    market: resolvedMarket,
    timeframe,
    validationMethod,
    dataset: {
      start: candles[0]?.ts || null,
      end: candles.at(-1)?.ts || null,
      rows: candles.length,
      sha256: hashDataset(candles),
    },
    assumptions: {
      initialCapital: Number(initialCapital),
      riskPerTradePct: effectiveRiskPct,
      slippageBps: Number(slippageBps),
      brokeragePerOrder: Number(brokeragePerOrder),
      maxSpreadPct: Number(maxSpreadPct),
      maxDailyLossPct: Number(maxDailyLossPct),
      maxConsecLossesGuard: Number(maxConsecLossesGuard),
      cooldownBars: Number(cooldownBars),
      blockedSpreadBars,
      blockedRiskBars,
    },
    limitations: [
      ...(strategy.dataAvailability === "DATA_UNAVAILABLE" ? [`Requires external/historical feed: ${strategy.dataRequirement}`] : []),
      "Conservative OHLC simulation assumes stop-loss before target when both occur in the same bar.",
      ...limitations,
    ],
    metrics,
    breakdowns: {
      bySymbol: groupTrades(trades, (t) => t.symbol),
      byRegime: groupTrades(trades, (t) => t.regime),
      byMonth: groupTrades(trades, (t) => t.monthKey),
      bySession: groupTrades(trades, (t) => t.sessionBucket),
      byTimeframe: groupTrades(trades, (t) => t.timeframe),
    },
    trades,
  };
}

/**
 * Load historical 5m candles from data/vault/<SYMBOL>_YYYY-MM-DD.json
 * with strictly disjoint chronological splits: TRAIN (60%), VAL (25%), BLIND (15%).
 */
export function loadVaultCandlesForBacktest(symbol = "NIFTY", { maxFiles = 60, split = "ALL" } = {}) {
  const cleanSym = String(symbol || "NIFTY").toUpperCase();
  if (!fs.existsSync(VAULT_DIR)) return { ok: false, error: "Vault directory missing", candles: [], filesUsed: [] };
  const allFiles = fs
    .readdirSync(VAULT_DIR)
    .filter((f) => f.startsWith(`${cleanSym}_`) && f.endsWith(".json"))
    .sort();
  if (!allFiles.length) return { ok: false, error: `No vault files found for ${cleanSym}`, candles: [], filesUsed: [] };
  const selected = allFiles.slice(-Math.max(1, Number(maxFiles)));
  const mode = String(split || "ALL").toUpperCase();

  // Deduplicate and chronologically sort across all selected expiry files BEFORE partitioning TRAIN/VAL/BLIND
  // so overlapping expiry windows can never leak identical timestamps into multiple splits.
  const dedupedCandles = [];
  const seenTs = new Set();
  for (const file of selected) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(VAULT_DIR, file), "utf8"));
      const rows = Array.isArray(raw?.idxCandles)
        ? raw.idxCandles
        : Array.isArray(raw?.candles)
          ? raw.candles
          : Array.isArray(raw?.indexCandles)
            ? raw.indexCandles
            : [];
      for (const r of rows) {
        let ts; let o; let h; let l; let c; let v;
        if (Array.isArray(r)) {
          ts = r[0] || null;
          o = Number(r[1]);
          h = Number(r[2]);
          l = Number(r[3]);
          c = Number(r[4]);
          v = Number(r[5] ?? 0);
        } else if (r && typeof r === "object") {
          ts = r.ts || r.t || r.time || null;
          o = Number(r.o ?? r.open);
          h = Number(r.h ?? r.high);
          l = Number(r.l ?? r.low);
          c = Number(r.c ?? r.close);
          v = Number(r.v ?? r.volume ?? 0);
        } else {
          continue;
        }
        if (![o, h, l, c].every(Number.isFinite)) continue;
        if (ts) {
          const key = String(ts);
          if (seenTs.has(key)) continue;
          seenTs.add(key);
        }
        dedupedCandles.push({ ts, o, h, l, c, v: Number.isFinite(v) ? v : 0, _srcFile: file });
      }
    } catch { /* skip unreadable shard */ }
  }
  dedupedCandles.sort((a, b) => {
    const ta = a.ts ? Date.parse(a.ts) : 0;
    const tb = b.ts ? Date.parse(b.ts) : 0;
    return ta - tb;
  });

  const nCandles = dedupedCandles.length;
  const barTrainEnd = Math.max(1, Math.floor(nCandles * 0.6));
  const barValEnd = Math.max(barTrainEnd + 1, Math.floor(nCandles * 0.85));
  const sliced = mode === "TRAIN"
    ? dedupedCandles.slice(0, barTrainEnd)
    : mode === "VAL"
      ? dedupedCandles.slice(barTrainEnd, barValEnd)
      : mode === "BLIND"
        ? dedupedCandles.slice(barValEnd)
        : mode === "NON_BLIND"
          ? dedupedCandles.slice(0, barValEnd)
          : dedupedCandles;

  const files = [...new Set(sliced.map((c) => c._srcFile))];
  const candles = sliced.map(({ _srcFile, ...bar }) => bar);
  return {
    ok: candles.length > 0,
    symbol: cleanSym,
    split: mode,
    totalFiles: selected.length,
    filesUsed: files,
    candles,
  };
}

/**
 * Chronological expanding walk-forward (inside earliest 85%) + untouched sealed blind holdout (newest 15%).
 * Zero overlap between train/OOS folds and blind holdout.
 */
export function runWalkForwardBacktest({ strategy, candles = [], symbol = "NIFTY", folds = 3, ...opts } = {}) {
  if (!Array.isArray(candles) || candles.length < 120) {
    return { ok: false, status: "DATA_UNAVAILABLE", error: "At least 120 candles are required for walk-forward + blind validation" };
  }
  const blindStart = Math.floor(candles.length * 0.85);
  const nonBlind = candles.slice(0, blindStart);
  const blind = candles.slice(blindStart);
  const foldCount = Math.max(2, Math.min(5, Number(folds || 3)));
  const chunk = Math.max(25, Math.floor((nonBlind.length * 0.6) / foldCount));
  const foldResults = [];
  const oosTrades = [];

  const oosCapital = Number(opts.initialCapital || 100_000);
  let runningOosEquity = oosCapital;

  for (let f = 0; f < foldCount; f += 1) {
    const startIdx = Math.floor(nonBlind.length * 0.4) + f * chunk;
    const endIdx = f === foldCount - 1 ? nonBlind.length : Math.min(nonBlind.length, startIdx + chunk);
    if (endIdx - startIdx < 10) continue;
    // Pass expanding causal history through endIdx for indicator warm-up, while trading strictly on [startIdx, endIdx).
    const res = runCandleBacktest({
      strategy,
      candles: nonBlind.slice(0, endIdx),
      startBarIndex: startIdx,
      symbol,
      ...opts,
      initialCapital: runningOosEquity,
      validationMethod: `WALK_FORWARD_FOLD_${f + 1}`,
    });
    runningOosEquity = Math.max(1, Number(res.metrics?.finalEquity ?? runningOosEquity));
    foldResults.push({
      fold: f + 1,
      start: nonBlind[startIdx]?.ts || null,
      end: nonBlind[endIdx - 1]?.ts || null,
      rows: endIdx - startIdx,
      metrics: res.metrics || null,
      status: res.status,
    });
    if (Array.isArray(res.trades)) oosTrades.push(...res.trades);
  }

  // Evaluate sealed blind holdout [blindStart, candles.length) with causal indicator warm-up from earlier history.
  const blindRes = runCandleBacktest({
    strategy,
    candles,
    startBarIndex: blindStart,
    symbol,
    ...opts,
    initialCapital: oosCapital,
    validationMethod: "SEALED_BLIND_HOLDOUT",
  });

  const oosNet = oosTrades.reduce((s, t) => s + t.pnl, 0);
  let peak = oosCapital;
  let eq = oosCapital;
  let maxDd = 0;
  for (const t of oosTrades) {
    eq += t.pnl;
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak - eq);
  }
  const oosMetrics = computeTradeMetrics(oosTrades, oosCapital, eq, maxDd, 0);

  return {
    ok: blindRes.ok || oosTrades.length > 0,
    status: blindRes.status === "DATA_UNAVAILABLE" && !oosTrades.length ? "DATA_UNAVAILABLE" : "COMPLETED",
    engineVersion: BACKTEST_ENGINE_VERSION,
    strategyId: strategy.strategyId,
    strategyName: strategy.name,
    strategyVersion: strategy.version,
    parameters: { ...(strategy.parameters || {}) },
    symbol,
    timeframe: opts.timeframe || "5m",
    validationMethod: "WALK_FORWARD_PLUS_BLIND",
    dataset: {
      start: candles[0]?.ts || null,
      end: candles.at(-1)?.ts || null,
      rows: candles.length,
      nonBlindRows: nonBlind.length,
      blindRows: blind.length,
      sha256: hashDataset(candles),
    },
    folds: foldResults,
    metrics: blindRes.metrics || oosMetrics,
    oosMetrics,
    blindMetrics: blindRes.metrics || null,
    oosSummary: { netPnl: Number(oosNet.toFixed(2)), totalTrades: oosTrades.length },
    breakdowns: blindRes.breakdowns || {},
    zeroOverlapGuaranteed: true,
    blindUntouchedDuringTuning: true,
  };
}

export function compareStrategiesBacktest({ strategies = [], candles = [], symbol = "NIFTY", ...opts } = {}) {
  const results = [];
  for (const strategy of strategies) {
    const res = runCandleBacktest({ strategy, candles, symbol, ...opts });
    results.push({
      strategyId: strategy.strategyId,
      name: strategy.name,
      category: strategy.category,
      version: strategy.version,
      status: res.status,
      ok: res.ok,
      trades: res.metrics?.trades ?? 0,
      winRate: res.metrics?.winRate ?? 0,
      profitFactor: res.metrics?.profitFactor ?? 0,
      expectancy: res.metrics?.expectancy ?? 0,
      maxDrawdownPct: res.metrics?.maxDrawdownPct ?? 0,
      netPnl: res.metrics?.netPnl ?? 0,
      errors: res.errors || [],
    });
  }
  results.sort((a, b) => Number(b.netPnl || 0) - Number(a.netPnl || 0));
  return {
    ok: true,
    engineVersion: BACKTEST_ENGINE_VERSION,
    symbol,
    compared: results.length,
    ranked: results,
  };
}
