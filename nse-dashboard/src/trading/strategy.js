import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { ALL_STRATEGY_SETUPS, getPlaybookRule, loadStrategyPlaybook, resolveRuleForDirection } from "./strategy_library.js";
import { getSetupLiveEdge } from "../learning/market_behavior_learner.js";
import { evaluateHumanBrainDecision } from "../learning/market_mind.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const STRATEGY_CONFIG_FILE = path.join(__dirname, "..", "..", "data", "strategy_config.json");

export const DEFAULT_STRATEGY_CONFIG = {
  version: 1,
  pairs: [
    { symbol: "NIFTY", name: "NIFTY 50", exchange: "NSE", instrument_key: "NSE_INDEX|Nifty 50", yahoo_symbol: "^NSEI", step: 50, lotSize: 65 },
    { symbol: "BANKNIFTY", name: "BANK NIFTY", exchange: "NSE", instrument_key: "NSE_INDEX|Nifty Bank", yahoo_symbol: "^NSEBANK", step: 100, lotSize: 30 },
    { symbol: "SENSEX", name: "SENSEX", exchange: "BSE", instrument_key: "BSE_INDEX|SENSEX", yahoo_symbol: "^BSESN", step: 100, lotSize: 20 },
  ],
  minScore: 7,
  bodyMinRatio: 0.45,
  wickMinRatio: 0.30,
  volMult: 1.15,
  slAtrMult: 1.5,
  beTriggerR: 1.3,
  beLockR: 0.25,
  trailStepR: 2.0,
  trailAtrMult: 0.5,
  rrTarget: 3.5,
  minDelta: 0.22,
  maxSpreadPct: 0.025,
  pcrBullMin: 1.0,
  pcrBearMax: 0.85,
  stretchAtrMult: 1.5,
  bodyAtrMult: 1.8,
  extremeAtrMult: 2.8,
  fvgTolAtr: 0.3,
  middayPenalty: 2,
  stretchPenalty: 2,
  killzoneStart: 920,
  killzoneEnd: 1145,
  afternoonStart: 1315,
  afternoonEnd: 1515,
  judasStart: 930,
  judasEnd: 1045,
  minAtrFallbackPct: 0.04,
  minRiskFloorPct: 0.02,
  minBlockTrades: 4,
  minBlockNetR: -2,
  minBlockWinRate: 30,
  cooldownBars: 6,
  maxTradesPerDay: 5,
  maxRiskPerTradeRs: 3000,
  maxStopPct: 0.15,
  maxDailyLossRs: 4500,
  maxConsecLosses: 2,
  skipHour13: true,
  minMindConviction: 54,
  useKillzones: true,
  useHtfConfluence: true,
  allowedDirections: "BOTH",
  sessionFilter: "ALL",
  avoidOpenMins: 0,
  requireVwapSide: false,
  requireEmaAlignment: false,
  requireHtfTrendAlign: false,
  minOptBuyerPct: 0,
  minOptVolRatio: 0,
  requireOptAboveVwap: false,
  requireOptAboveEma20: false,
  requireOptOrbBreak: false,
  requireOptGreenBar: false,
  useTier2Breakouts: true,
  strikeMode: "ATM",
  slippagePct: 0.0025,
  brokeragePerTrade: 40,
  allowedSetups: ALL_STRATEGY_SETUPS,
  updatedAt: null,
};

let _cfgCache = { mtimeMs: 0, data: null };

function cloneStrategyConfig(cfg) {
  return {
    ...cfg,
    pairs: Array.isArray(cfg?.pairs) ? cfg.pairs.map((p) => ({ ...p })) : DEFAULT_STRATEGY_CONFIG.pairs.map((p) => ({ ...p })),
    allowedSetups: Array.isArray(cfg?.allowedSetups) ? [...cfg.allowedSetups] : [...ALL_STRATEGY_SETUPS],
  };
}

function isWithinTradingWindow(hhmm, cfg = DEFAULT_STRATEGY_CONFIG) {
  const avoidOpenMins = Math.max(0, Number(cfg.avoidOpenMins || 0));
  const openTotalMins = 9 * 60 + 15 + avoidOpenMins;
  const minStartHhmm = Math.floor(openTotalMins / 60) * 100 + (openTotalMins % 60);
  if (hhmm < Math.max(915, minStartHhmm) || hhmm >= 1515) return { ok: false, isMiddayChop: false };
  if (cfg.skipHour13 && hhmm >= 1300 && hhmm < 1400) return { ok: false, isMiddayChop: false };
  const sessionFilter = String(cfg.sessionFilter || "ALL").toUpperCase();
  if (sessionFilter === "MORNING_ONLY" && hhmm > 1145) return { ok: false, isMiddayChop: false };
  if (sessionFilter === "MID_AND_AFT" && hhmm < 1130) return { ok: false, isMiddayChop: false };
  if (sessionFilter === "AFTERNOON_ONLY" && hhmm < 1315) return { ok: false, isMiddayChop: false };
  const kzStart = cfg.killzoneStart ?? 920;
  const kzEnd = cfg.killzoneEnd ?? 1145;
  const aftStart = cfg.afternoonStart ?? 1315;
  const aftEnd = cfg.afternoonEnd ?? 1515;
  const isMiddayChop = Boolean(cfg.useKillzones && hhmm > kzEnd && hhmm < aftStart);
  const inKillzone = !cfg.useKillzones || (hhmm >= kzStart && hhmm <= kzEnd) || (hhmm >= aftStart && hhmm <= aftEnd);
  return { ok: inKillzone, isMiddayChop };
}

function isHtf15mClosedAt5m(htfTs, curr5mTs) {
  const hMs = Date.parse(htfTs);
  const cMs = Date.parse(curr5mTs);
  if (Number.isFinite(hMs) && Number.isFinite(cMs)) {
    // 15m candle at htfTs closes at htfTs + 15m; 5m candle curr5mTs closes at curr5mTs + 5m.
    // Hence 15m candle is closed by curr5mTs close iff hMs + 10m <= cMs.
    return hMs + 10 * 60_000 <= cMs;
  }
  return String(htfTs) < String(curr5mTs);
}

function getClosedOptionBarIdx(optList, targetTs = null) {
  if (!Array.isArray(optList) || !optList.length) return -1;
  if (targetTs) {
    const tMs = Date.parse(targetTs);
    if (Number.isFinite(tMs)) {
      for (let i = optList.length - 1; i >= 0; i -= 1) {
        const bMs = Date.parse(optList[i]?.ts);
        if (Number.isFinite(bMs) && bMs <= tMs) return i;
      }
      return -1;
    }
  }
  const lastIdx = optList.length - 1;
  const lastMs = Date.parse(optList[lastIdx]?.ts);
  if (optList.length >= 2 && Number.isFinite(lastMs) && Date.now() - lastMs < 300_000) {
    return optList.length - 2;
  }
  return lastIdx;
}

export function loadStrategyConfig() {
  try {
    if (fs.existsSync(STRATEGY_CONFIG_FILE)) {
      const stat = fs.statSync(STRATEGY_CONFIG_FILE);
      if (_cfgCache.data && _cfgCache.mtimeMs === stat.mtimeMs) {
        return cloneStrategyConfig(_cfgCache.data);
      }
      const parsed = JSON.parse(fs.readFileSync(STRATEGY_CONFIG_FILE, "utf8"));
      const rawPairs = Array.isArray(parsed.pairs) && parsed.pairs.length ? parsed.pairs : DEFAULT_STRATEGY_CONFIG.pairs;
      // Enrich saved pairs with default yahoo_symbol / name / exchange if missing
      const mergedPairs = rawPairs.map((p) => {
        const def = DEFAULT_STRATEGY_CONFIG.pairs.find((d) => d.symbol === p.symbol) || {};
        return { ...def, ...p };
      });
      const { slPct: _unused, ...rest } = parsed;
      const merged = {
        ...DEFAULT_STRATEGY_CONFIG,
        ...rest,
        pairs: mergedPairs,
      };
      // Keep global baseline allowedSetups synced with newly added strategies unless using a custom narrow list
      if (Array.isArray(merged.allowedSetups) && merged.allowedSetups.length >= 6) {
        for (const reqSetup of ALL_STRATEGY_SETUPS) {
          if (!merged.allowedSetups.includes(reqSetup)) merged.allowedSetups.push(reqSetup);
        }
      }
      // Enforce Parameter Sanity Constraints (prevent overfitting)
      merged.minScore = Math.max(5, Math.min(10, Math.round(Number(merged.minScore || 7))));
      merged.maxTradesPerDay = Math.max(3, Math.min(6, Math.round(Number(merged.maxTradesPerDay || 5))));
      merged.maxRiskPerTradeRs = Math.max(1000, Math.min(15000, Number(merged.maxRiskPerTradeRs || 3000)));
      merged.maxStopPct = Math.max(0.06, Math.min(0.35, Number(merged.maxStopPct || 0.15)));
      merged.maxDailyLossRs = Math.max(2000, Math.min(25000, Number(merged.maxDailyLossRs || 4500)));
      merged.maxConsecLosses = Math.max(1, Math.min(5, Math.round(Number(merged.maxConsecLosses || 2))));
      merged.minMindConviction = Math.max(40, Math.min(80, Math.round(Number(merged.minMindConviction || 54))));
      merged.slAtrMult = Math.max(1.0, Math.min(2.0, Number(merged.slAtrMult || 1.5)));
      merged.beTriggerR = Math.max(1.0, Math.min(1.5, Number(merged.beTriggerR || 1.25)));
      merged.trailStepR = Math.max(merged.beTriggerR + 0.4, Math.min(2.8, Number(merged.trailStepR || 1.9)));
      merged.rrTarget = Math.max(2.5, Math.min(4.5, Number(merged.rrTarget || 3.0)));
      _cfgCache = { mtimeMs: stat.mtimeMs, data: merged };
      return cloneStrategyConfig(merged);
    }
  } catch {
    // ignore
  }
  return cloneStrategyConfig(DEFAULT_STRATEGY_CONFIG);
}

export function saveStrategyConfig(cfg) {
  try {
    fs.writeFileSync(STRATEGY_CONFIG_FILE, JSON.stringify(cfg, null, 2), "utf8");
    const stat = fs.statSync(STRATEGY_CONFIG_FILE);
    _cfgCache = { mtimeMs: stat.mtimeMs, data: cfg };
  } catch {
    // ignore
  }
}

export function getConfigHash(cfg) {
  const { updatedAt, version, ...core } = cfg;
  return JSON.stringify(core);
}

let _learnedStatCache = { mtimeMs: 0, data: null };

function getLearnedStat(symbol, setupName, cfgHash) {
  try {
    const p = path.join(__dirname, "..", "..", "data", "learned_patterns.json");
    if (!fs.existsSync(p)) return null;
    const stat = fs.statSync(p);
    let data = _learnedStatCache.data;
    if (!data || _learnedStatCache.mtimeMs !== stat.mtimeMs) {
      data = JSON.parse(fs.readFileSync(p, "utf8"));
      _learnedStatCache = { mtimeMs: stat.mtimeMs, data };
    }
    // Ignore stale learned stats if config/pairs changed
    if (cfgHash && data.configHash && data.configHash !== cfgHash) return null;
    return (data.patterns || []).find((x) => x.symbol === symbol && x.setup === setupName) || null;
  } catch {
    return null;
  }
}

export function roundTick(price) {
  return Number((Math.round(Number(price) * 20) / 20).toFixed(2));
}

/**
 * Exact statutory NSE/BSE Option-Buying round-trip charges (Budget 2024+ rates) + realistic bid-ask slippage.
 */
export function calcRealNseOptionCharges(entry, exit, lotSize, slippagePerSide = 0.0025, brokerageRoundTrip = 40) {
  const e = Math.max(0, Number(entry || 0));
  const x = Math.max(0, Number(exit || 0));
  const qty = Math.max(1, Number(lotSize || 1));
  const buyVal = e * qty;
  const sellVal = x * qty;
  const turn = buyVal + sellVal;
  const stt = sellVal * 0.001; // 0.1% sell-side STT on options
  const exch = turn * 0.0003503; // NSE option txn charge
  const sebi = turn * 0.000001;
  const stamp = buyVal * 0.00003; // buy-side stamp duty
  const gst = (brokerageRoundTrip + exch + sebi) * 0.18;
  const slip = turn * slippagePerSide;
  return Number((brokerageRoundTrip + stt + exch + sebi + stamp + gst + slip).toFixed(2));
}

/**
 * Institutional Option Pricing & Hedge-First Edge Calculator:
 * computes intrinsic vs extrinsic Time Value, implied underlying move to breakeven vs remaining day ATR move,
 * Delta-Gamma-Theta target realism, real round-trip NSE charges, Net R:R, and Hedge-First Debit Spread hint.
 */
export function calcOptionEdgeMetrics({
  entry = 0,
  sl = 0,
  tp1 = 0,
  lotSize = 1,
  optDelta = 0.5,
  optTheta = 0,
  atrSpot = 0,
  spot = 0,
  strike = 0,
  step = 50,
  optType = "CE",
  slippagePct = 0.0025,
  brokeragePerTrade = 40,
  candleTs = "",
}) {
  const px = Math.max(0.05, Number(entry || 0));
  const riskPts = Math.max(0.5, px - Number(sl || 0));
  const rewardPts = Math.max(0, Number(tp1 || 0) - px);
  const deltaAbs = Math.max(0.15, Math.abs(Number(optDelta || 0.5)));
  const thetaAbs = Math.abs(Number(optTheta || 0));
  const intrinsic = optType === "CE" ? Math.max(0, Number(spot || 0) - Number(strike || 0)) : Math.max(0, Number(strike || 0) - Number(spot || 0));
  const timeValue = Math.max(0, px - intrinsic);
  const tvRatio = px > 0 ? Number((timeValue / px).toFixed(2)) : 0;
  const beMovePts = Number((timeValue / deltaAbs).toFixed(1));

  // Estimate remaining intraday 5m bars until 15:20 IST
  const hhmm = candleTs ? Number(String(candleTs).slice(11, 16).replace(":", "")) : 1100;
  const curMins = Math.floor(hhmm / 100) * 60 + (hhmm % 100);
  const barsLeft = Math.max(2, Math.min(48, Math.round((15 * 60 + 20 - curMins) / 5)));
  const expMoveRemainingPts = Number((Math.max(1, Number(atrSpot || 1)) * Math.sqrt(Math.min(barsLeft, 24))).toFixed(1));
  const beVsExpRatio = expMoveRemainingPts > 0 ? Number((beMovePts / expMoveRemainingPts).toFixed(2)) : 1;

  // Real net-of-cost profit & risk for 1 lot (including ~1.5h avg theta decay estimate)
  const chargesTp = calcRealNseOptionCharges(px, tp1, lotSize, slippagePct, brokeragePerTrade);
  const chargesSl = calcRealNseOptionCharges(px, sl, lotSize, slippagePct, brokeragePerTrade);
  const estThetaDecayPts = Number((thetaAbs * 0.22).toFixed(2));
  const netRewardRs = Math.round(rewardPts * lotSize - estThetaDecayPts * lotSize - chargesTp);
  const netRiskRs = Math.round(riskPts * lotSize + chargesSl);
  const netRrRatio = netRiskRs > 0 ? Number((netRewardRs / netRiskRs).toFixed(2)) : 0;

  const shortStrike = optType === "CE" ? Number(strike || 0) + Number(step || 50) * 2 : Number(strike || 0) - Number(step || 50) * 2;
  const needsHedgeSpread = netRiskRs > 2800 || (riskPts / px) > 0.14 || (tvRatio >= 0.72 && beVsExpRatio >= 0.75);
  const hedgeHint = needsHedgeSpread && shortStrike > 0 ? `Hedge: Sell ${shortStrike} ${optType} (Debit Spread)` : null;

  return {
    intrinsic: Number(intrinsic.toFixed(1)),
    timeValue: Number(timeValue.toFixed(1)),
    tvRatio,
    beMovePts,
    expMoveRemainingPts,
    beVsExpRatio,
    estThetaDecayPts,
    chargesTpRs: Math.round(chargesTp),
    chargesSlRs: Math.round(chargesSl),
    netRewardRs,
    netRiskRs,
    netRrRatio,
    needsHedgeSpread,
    hedgeHint,
  };
}

function toIstIsoString(unixSec) {
  const istMs = unixSec * 1000 + 5.5 * 3600_000;
  return new Date(istMs).toISOString().replace("Z", "+05:30");
}

export async function fetchIntradayCandles(yahooSym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=5m&range=5d`;
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(6500),
    });
    if (!r.ok) return [];
    const json = await r.json();
    const res = json?.chart?.result?.[0];
    const ts = res?.timestamp || [];
    const q = res?.indicators?.quote?.[0] || {};
    const candles = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      const v = q.volume?.[i] ?? 0;
      if (o != null && h != null && l != null && c != null) {
        candles.push({ ts: toIstIsoString(ts[i]), o, h, l, c, v });
      }
    }
    return candles;
  } catch {
    return [];
  }
}

export function computeEmaSeries(values, period) {
  const k = 2 / (period + 1);
  const out = new Array(values.length).fill(0);
  if (!values.length) return out;
  out[0] = values[0];
  for (let i = 1; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

export function precomputeIndicators(candles) {
  const closes = candles.map((c) => c.c);
  const vols = candles.map((c) => (c.v > 0 ? c.v : 1));
  const ema8 = computeEmaSeries(closes, 8);
  const ema20 = computeEmaSeries(closes, 20);
  const ema50 = computeEmaSeries(closes, 50);
  const ema200 = computeEmaSeries(closes, 200);
  const volEma20 = computeEmaSeries(vols, 20);

  const atr14 = new Array(candles.length).fill(0);
  const adx14 = new Array(candles.length).fill(20);
  const plusDi14 = new Array(candles.length).fill(20);
  const minusDi14 = new Array(candles.length).fill(20);
  let smoothPdm = 0;
  let smoothMdm = 0;
  let smoothTrAdx = 0;
  const vwapArr = new Array(candles.length).fill(0);
  const cvdArr = new Array(candles.length).fill(0);
  const barDeltaArr = new Array(candles.length).fill(0);
  const sessionOpenArr = new Array(candles.length).fill(0);
  const openRangeHighArr = new Array(candles.length).fill(0);
  const openRangeLowArr = new Array(candles.length).fill(0);
  const pdhArr = new Array(candles.length).fill(0);
  const pdlArr = new Array(candles.length).fill(0);
  const pdcArr = new Array(candles.length).fill(0);
  const dayHighArr = new Array(candles.length).fill(0);
  const dayLowArr = new Array(candles.length).fill(0);

  let trSum = 0;
  let tpVolSum = 0;
  let volSum = 0;
  let cvd = 0;
  let prevDay = "";
  let sessOpen = 0;
  let orHigh = 0;
  let orLow = 0;
  let openBars = 0;
  let pdh = 0;
  let pdl = 0;
  let pdc = 0;
  let currDayHigh = 0;
  let currDayLow = Infinity;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const day = String(c.ts).slice(0, 10);
    if (day !== prevDay) {
      if (prevDay !== "") {
        pdh = currDayHigh;
        pdl = currDayLow;
        pdc = candles[i - 1].c;
      }
      currDayHigh = c.h;
      currDayLow = c.l;
      tpVolSum = 0;
      volSum = 0;
      cvd = 0;
      prevDay = day;
      sessOpen = c.o;
      orHigh = c.h;
      orLow = c.l;
      openBars = 1;
    } else {
      currDayHigh = Math.max(currDayHigh, c.h);
      currDayLow = Math.min(currDayLow, c.l);
      if (openBars < 3) {
        orHigh = Math.max(orHigh, c.h);
        orLow = Math.min(orLow, c.l);
        openBars += 1;
      }
    }

    pdhArr[i] = pdh || currDayHigh;
    pdlArr[i] = pdl || currDayLow;
    pdcArr[i] = pdc || c.o;
    dayHighArr[i] = currDayHigh;
    dayLowArr[i] = currDayLow;
    sessionOpenArr[i] = sessOpen;
    openRangeHighArr[i] = orHigh;
    openRangeLowArr[i] = orLow;

    const prevC = i > 0 ? candles[i - 1].c : c.o;
    const tr = Math.max(c.h - c.l, Math.abs(c.h - prevC), Math.abs(c.l - prevC));
    if (i < 14) {
      trSum += tr;
      atr14[i] = trSum / (i + 1);
    } else {
      atr14[i] = (atr14[i - 1] * 13 + tr) / 14;
    }

    // Textbook Wilder ADX(14) +DI / -DI for objective Trend Impulse confirmation
    if (i >= 1) {
      const upMove = c.h - candles[i - 1].h;
      const dnMove = candles[i - 1].l - c.l;
      const pdm = upMove > dnMove && upMove > 0 ? upMove : 0;
      const mdm = dnMove > upMove && dnMove > 0 ? dnMove : 0;
      if (i <= 14) {
        smoothTrAdx += tr;
        smoothPdm += pdm;
        smoothMdm += mdm;
        if (i === 14 && smoothTrAdx > 0) {
          plusDi14[i] = (smoothPdm / smoothTrAdx) * 100;
          minusDi14[i] = (smoothMdm / smoothTrAdx) * 100;
          const diSum = Math.max(plusDi14[i] + minusDi14[i], 0.01);
          adx14[i] = (Math.abs(plusDi14[i] - minusDi14[i]) / diSum) * 100;
        }
      } else {
        smoothTrAdx = smoothTrAdx - smoothTrAdx / 14 + tr;
        smoothPdm = smoothPdm - smoothPdm / 14 + pdm;
        smoothMdm = smoothMdm - smoothMdm / 14 + mdm;
        if (smoothTrAdx > 0) {
          plusDi14[i] = (smoothPdm / smoothTrAdx) * 100;
          minusDi14[i] = (smoothMdm / smoothTrAdx) * 100;
          const diSum = Math.max(plusDi14[i] + minusDi14[i], 0.01);
          const dx = (Math.abs(plusDi14[i] - minusDi14[i]) / diSum) * 100;
          adx14[i] = (adx14[i - 1] * 13 + dx) / 14;
        }
      }
    }

    const spread = Math.max(c.h - c.l, 0.05);
    const v = c.v > 0 ? c.v : 1;
    const tp = (c.h + c.l + c.c) / 3;
    tpVolSum += tp * v;
    volSum += v;
    vwapArr[i] = volSum > 0 ? tpVolSum / volSum : tp;

    const buyerRatio = Math.max(0, Math.min(1, 0.5 + ((c.c - (c.h + c.l) * 0.5) / spread) * 0.5));
    const delta = v * buyerRatio - v * (1 - buyerRatio);
    barDeltaArr[i] = delta;
    cvd += delta;
    cvdArr[i] = cvd;
  }

  const dayCache = new Map();
  const regimeArr = new Array(candles.length).fill("RANGE");
  for (let i = 20; i < candles.length; i++) {
    const atr = Math.max(atr14[i], 0.5);
    const emaSlope = Math.abs(ema20[i] - ema20[i - 5]) / atr;
    const dayStr = String(candles[i].ts).slice(0, 10);
    let dow = dayCache.get(dayStr);
    if (dow === undefined) {
      dow = new Date(`${dayStr}T12:00:00Z`).getUTCDay();
      dayCache.set(dayStr, dow);
    }
    const hhmm = Number(String(candles[i].ts).slice(11, 16).replace(":", ""));
    if ((dow === 2 || dow === 4 || dow === 5) && hhmm >= 1330 && emaSlope < 0.8) {
      regimeArr[i] = "EXPIRY";
    } else {
      regimeArr[i] = emaSlope >= 0.65 ? "TRENDING" : "RANGE";
    }
  }

  return {
    ema8,
    ema20,
    ema50,
    ema200,
    volEma20,
    atr14,
    adx14,
    plusDi14,
    minusDi14,
    vwapArr,
    cvdArr,
    barDeltaArr,
    sessionOpenArr,
    openRangeHighArr,
    openRangeLowArr,
    pdhArr,
    pdlArr,
    pdcArr,
    dayHighArr,
    dayLowArr,
    regimeArr,
  };
}

/**
 * Institutional SMC + Order Flow + HTF signal detector at candle index `idx`.
 */
export function detectInstitutionalSignals(candles, ind, idx, cfg = DEFAULT_STRATEGY_CONFIG, htfList = []) {
  if (idx < 30) return [];
  if (cfg.ceRule || cfg.peRule) {
    const out = [];
    const baseDir = String(cfg.allowedDirections || "BOTH").toUpperCase();
    if ((baseDir === "BOTH" || baseDir === "BULLISH") && cfg.ceRule && cfg.ceRule.enabled !== false) {
      const bullCfg = { ...cfg, ...cfg.ceRule, ceRule: null, peRule: null, allowedDirections: "BULLISH" };
      out.push(...detectInstitutionalSignals(candles, ind, idx, bullCfg, htfList));
    }
    if ((baseDir === "BOTH" || baseDir === "BEARISH") && cfg.peRule && cfg.peRule.enabled !== false) {
      const bearCfg = { ...cfg, ...cfg.peRule, ceRule: null, peRule: null, allowedDirections: "BEARISH" };
      out.push(...detectInstitutionalSignals(candles, ind, idx, bearCfg, htfList));
    }
    out.sort((a, b) => (b.score || 0) - (a.score || 0));
    return out;
  }
  const curr = candles[idx];
  const prev = candles[idx - 1];
  const atr = Math.max(ind.atr14[idx], 0.5);
  const spread = Math.max(curr.h - curr.l, 0.05);
  const body = Math.abs(curr.c - curr.o);
  const upperWick = curr.h - Math.max(curr.o, curr.c);
  const lowerWick = Math.min(curr.o, curr.c) - curr.l;

  const ema8 = ind.ema8?.[idx] ?? ind.ema20[idx];
  const ema20 = ind.ema20[idx];
  const ema50 = ind.ema50[idx];
  const ema200 = ind.ema200[idx];
  const vwap = ind.vwapArr[idx];
  const delta = ind.barDeltaArr[idx];
  const cvd = ind.cvdArr[idx];
  const prevCvd = ind.cvdArr[idx - 1];

  const hhmm = Number(String(curr.ts).slice(11, 16).replace(":", ""));
  const winCheck = isWithinTradingWindow(hhmm, cfg);
  if (!winCheck.ok) return [];
  const isMiddayChop = winCheck.isMiddayChop;
  const adx = ind.adx14?.[idx] ?? 20;
  const plusDi = ind.plusDi14?.[idx] ?? 20;
  const minusDi = ind.minusDi14?.[idx] ?? 20;

  const intWindow = candles.slice(idx - 5, idx);
  const swgWindow = candles.slice(idx - 20, idx);
  const intHigh = Math.max(...intWindow.map((x) => x.h));
  const intLow = Math.min(...intWindow.map((x) => x.l));
  const swgHigh = Math.max(...swgWindow.map((x) => x.h));
  const swgLow = Math.min(...swgWindow.map((x) => x.l));

  const bullShift = curr.c > intHigh && prev.c <= intHigh;
  const bearShift = curr.c < intLow && prev.c >= intLow;

  const lowerAbsorb = lowerWick / spread >= cfg.wickMinRatio;
  const upperAbsorb = upperWick / spread >= cfg.wickMinRatio;
  const sfpBull = curr.l < intLow && curr.c > intLow && curr.c > curr.o;
  const sfpBear = curr.h > intHigh && curr.c < intHigh && curr.c < curr.o;
  const sweepLow = (curr.l < intLow && curr.c > intLow && lowerAbsorb) || (curr.l < swgLow && curr.c > swgLow && lowerAbsorb);
  const sweepHigh = (curr.h > intHigh && curr.c < intHigh && upperAbsorb) || (curr.h > swgHigh && curr.c < swgHigh && upperAbsorb);

  // Use true-range expansion when volume is 0 (index feeds)
  const hasVol = curr.v > 0;
  const volExpanded = hasVol ? curr.v >= ind.volEma20[idx] * cfg.volMult : spread >= atr * cfg.volMult;
  const isDisplacement = body / spread >= cfg.bodyMinRatio && volExpanded;

  const prev3Low = Math.min(candles[idx - 1].l, candles[idx - 2].l, candles[idx - 3].l);
  const prev3High = Math.max(candles[idx - 1].h, candles[idx - 2].h, candles[idx - 3].h);
  const bullAbsorb = curr.l <= prev3Low && (curr.c > curr.o || lowerWick >= spread * 0.35) && (delta > 0 || cvd > prevCvd);
  const bearAbsorb = curr.h >= prev3High && (curr.c < curr.o || upperWick >= spread * 0.35) && (delta < 0 || cvd < prevCvd);

  const cvdLow5 = Math.min(...ind.cvdArr.slice(idx - 5, idx));
  const priceLow5 = Math.min(...candles.slice(idx - 5, idx).map((x) => x.l));
  const bullCvdDiv = curr.l <= priceLow5 && cvd > cvdLow5;

  const cvdHigh5 = Math.max(...ind.cvdArr.slice(idx - 5, idx));
  const priceHigh5 = Math.max(...candles.slice(idx - 5, idx).map((x) => x.h));
  const bearCvdDiv = curr.h >= priceHigh5 && cvd < cvdHigh5;

  // Relaxed Trend Filter: allow reversals when price reclaims EMA50 or aligns with EMA200
  const bullTrend = curr.c > ema50 || (curr.c > ema200 && ema50 >= ema200);
  const bearTrend = curr.c < ema50 || (curr.c < ema200 && ema50 <= ema200);
  const bullPullback = bullTrend && (curr.l <= prev.l || curr.l <= ema20) && curr.c > curr.o && delta > 0 && curr.c > ema20;
  const bearPullback = bearTrend && (curr.h >= prev.h || curr.h >= ema20) && curr.c < curr.o && delta < 0 && curr.c < ema20;
  const bullEmaMom = curr.c > ema20 && curr.c > vwap && ema20 >= ema50 && body / spread >= 0.48 && curr.c > curr.o && delta > 0;
  const bearEmaMom = curr.c < ema20 && curr.c < vwap && ema20 <= ema50 && body / spread >= 0.48 && curr.c < curr.o && delta < 0;

  let bullFvgRetest = false;
  let bearFvgRetest = false;
  const fvgTol = cfg.fvgTolAtr ?? 0.3;
  for (let i = idx - 8; i < idx; i++) {
    if (i < 2) continue;
    const fvgBL = candles[i - 2].h;
    const fvgBH = candles[i].l;
    if (fvgBH > fvgBL && curr.l <= fvgBH + atr * fvgTol && curr.c >= fvgBL && curr.c > curr.o) {
      bullFvgRetest = true;
      break;
    }
    const fvgSH = candles[i - 2].l;
    const fvgSL = candles[i].h;
    if (fvgSH > fvgSL && curr.h >= fvgSL - atr * fvgTol && curr.c <= fvgSH && curr.c < curr.o) {
      bearFvgRetest = true;
      break;
    }
  }

  const rng = Math.max(swgHigh - swgLow, 0.5);
  const bullFib62 = swgHigh - rng * 0.62;
  const bullFib79 = swgHigh - rng * 0.79;
  const bearFib62 = swgLow + rng * 0.62;
  const bearFib79 = swgLow + rng * 0.79;
  const bullOte = bullTrend && curr.l <= bullFib62 && curr.l >= bullFib79 && curr.c > curr.o;
  const bearOte = bearTrend && curr.h >= bearFib62 && curr.h <= bearFib79 && curr.c < curr.o;

  // Judas Swing: after 3-bar opening range (09:15-09:30), sweep >= 0.2*ATR across session open + snapback
  const sessOpen = ind.sessionOpenArr[idx];
  const orLow = ind.openRangeLowArr[idx];
  const orHigh = ind.openRangeHighArr[idx];
  const judasStart = cfg.judasStart ?? 930;
  const judasEnd = cfg.judasEnd ?? 1045;
  const judasBull = hhmm >= judasStart && hhmm <= judasEnd && orLow <= sessOpen - atr * 0.2 && curr.c > sessOpen && curr.c > curr.o && delta > 0;
  const judasBear = hhmm >= judasStart && hhmm <= judasEnd && orHigh >= sessOpen + atr * 0.2 && curr.c < sessOpen && curr.c < curr.o && delta < 0;

  const stretchMult = cfg.stretchAtrMult || 1.5;
  const bodyMult = cfg.bodyAtrMult || 1.8;
  const extremeMult = cfg.extremeAtrMult || 2.8;
  const stretchedLong = curr.c > ema20 + atr * stretchMult || body > atr * bodyMult;
  const stretchedShort = curr.c < ema20 - atr * stretchMult || body > atr * bodyMult;
  const extremeLong = curr.c > ema20 + atr * extremeMult;
  const extremeShort = curr.c < ema20 - atr * extremeMult;

  let htfBonusBull = 0;
  let htfBonusBear = 0;
  let htfSwgHigh = 0;
  let htfSwgLow = 0;
  if (cfg.useHtfConfluence && htfList.length >= 10) {
    let hIdx = -1;
    for (let k = htfList.length - 1; k >= 1; k--) {
      if (isHtf15mClosedAt5m(htfList[k].ts, curr.ts)) {
        hIdx = k;
        break;
      }
    }
    if (hIdx >= 8) {
      const hWin = htfList.slice(hIdx - 8, hIdx);
      htfSwgHigh = Math.max(...hWin.map((x) => x.h));
      htfSwgLow = Math.min(...hWin.map((x) => x.l));
      const hPrev = htfList[hIdx - 1];
      if (curr.l < hPrev.l && curr.c > hPrev.l) htfBonusBull += 2;
      if (curr.h > hPrev.h && curr.c < hPrev.h) htfBonusBear += 2;
      const hMid = (hPrev.h + hPrev.l) * 0.5;
      if (curr.c > hMid) htfBonusBull += 1;
      else htfBonusBear += 1;
    }
  }

  // Real Key S/R Zones: PDH, PDL, PDC, Day High/Low, and 15m Swing High/Low
  const pdh = ind.pdhArr[idx];
  const pdl = ind.pdlArr[idx];
  const pdc = ind.pdcArr[idx];
  const dHigh = ind.dayHighArr[idx];
  const dLow = ind.dayLowArr[idx];
  const srTol = atr * 0.45;
  const nearBullLevels = [pdl, pdc, dLow, htfSwgLow].filter((lv) => lv > 0);
  const nearBearLevels = [pdh, pdc, dHigh, htfSwgHigh].filter((lv) => lv > 0);
  const atKeyBullSR = nearBullLevels.some((lv) => curr.l <= lv + srTol && curr.c >= lv - srTol * 0.5);
  const atKeyBearSR = nearBearLevels.some((lv) => curr.h >= lv - srTol && curr.c <= lv + srTol * 0.5);

  const bullMeanRev =
    (curr.l <= vwap - atr * 0.7 || (pdl > 0 && curr.l <= pdl + atr * 0.4) || curr.l <= dLow + atr * 0.35) &&
    curr.c > curr.o &&
    lowerWick >= upperWick &&
    curr.c <= vwap + atr * 0.45 &&
    body <= atr * 1.6;
  const bearMeanRev =
    (curr.h >= vwap + atr * 0.7 || (pdh > 0 && curr.h >= pdh - atr * 0.4) || curr.h >= dHigh - atr * 0.35) &&
    curr.c < curr.o &&
    upperWick >= lowerWick &&
    curr.c >= vwap - atr * 0.45 &&
    body <= atr * 1.6;

  // Pre-Move Volatility Compression Coil right before breakout/breakdown expansion
  const sqzSlice = candles.slice(idx - 2, idx + 1);
  const sqzRange = sqzSlice.length ? Math.max(...sqzSlice.map((x) => x.h)) - Math.min(...sqzSlice.map((x) => x.l)) : atr * 2;
  const isTightCoil = spread <= atr * 0.92 && sqzRange <= atr * 1.85;
  const bullCoilPre =
    isTightCoil &&
    curr.c >= vwap &&
    curr.c >= ema20 &&
    curr.c >= curr.o &&
    curr.c >= intHigh - atr * 0.42 &&
    curr.c <= intHigh + atr * 0.15 &&
    delta > 0;
  const bearCoilPre =
    isTightCoil &&
    curr.c <= vwap &&
    curr.c <= ema20 &&
    curr.c <= curr.o &&
    curr.c <= intLow + atr * 0.42 &&
    curr.c >= intLow - atr * 0.15 &&
    delta < 0;

  // First 15m ORB (09:15-09:30) High/Low -> Enhanced Two-Mode 5m Strategy:
  //   Mode A (Immediate Break with <2 sideways inside bars): DO NOT enter on raw break; wait for Pullback to ORB H/L + 5m confirmation candle
  //   Mode B (>=2 sideways 5m candles inside [orb15Low, orb15High] then Break): verify Volume/Range + Order Flow + Option Premium for entry
  const todayKey = String(curr.ts).slice(0, 10);
  let orb15High = orHigh;
  let orb15Low = orLow;
  if (hhmm >= 930 && htfList.length) {
    const first15 = htfList.find((hb) => String(hb.ts).slice(0, 10) === todayKey && String(hb.ts).slice(11, 16) === "09:15");
    if (first15 && first15.h > 0 && first15.l > 0) {
      orb15High = first15.h;
      orb15Low = first15.l;
    }
  }
  const orb15Range = Math.max(orb15High - orb15Low, atr * 0.6);
  const orbMaxOver = Math.min(Math.max(atr * 1.45, orb15Range * 0.65), Math.max(orb15Range * 0.95, atr * 2.0));
  const orbFreshBull = orb15High > 0 && curr.c > orb15High && curr.c <= orb15High + orbMaxOver;
  const orbFreshBear = orb15Low > 0 && curr.c < orb15Low && curr.c >= orb15Low - orbMaxOver;

  // Scan post-15m bars (09:30 .. idx-1) for prior breakouts, sideways consolidation inside ORB H-L, and first break index
  let priorOrbBullAttempts = 0;
  let priorOrbBearAttempts = 0;
  let firstOrbBullIdx = -1;
  let firstOrbBearIdx = -1;
  let orbStartIdx = -1;
  for (let k = Math.max(3, idx - 75); k < idx; k++) {
    const barK = candles[k];
    if (String(barK.ts).slice(0, 10) !== todayKey) continue;
    const hhK = Number(String(barK.ts).slice(11, 16).replace(":", ""));
    if (hhK < 930) continue;
    if (orbStartIdx < 0) orbStartIdx = k;
    if (barK.c > orb15High && firstOrbBullIdx < 0) firstOrbBullIdx = k;
    if (barK.c < orb15Low && firstOrbBearIdx < 0) firstOrbBearIdx = k;
    if (candles[k - 1].c <= orb15High && barK.c > orb15High) priorOrbBullAttempts += 1;
    if (candles[k - 1].c >= orb15Low && barK.c < orb15Low) priorOrbBearAttempts += 1;
  }

  let trailingSidewaysInside = 0;
  if (orbStartIdx >= 0) {
    for (let k = idx - 1; k >= orbStartIdx; k--) {
      const barK = candles[k];
      if (barK.c <= orb15High && barK.c >= orb15Low) {
        trailingSidewaysInside += 1;
      } else {
        break;
      }
    }
  }
  const hasSidewaysCoil = trailingSidewaysInside >= 2;

  // Case B: Sideways inside ORB box (>=2 closed 5m bars in [orb15Low, orb15High]), THEN break with Volume/Range + Order Flow
  const coiledVolBull = (hasVol ? curr.v >= ind.volEma20[idx] * Math.max(1.0, cfg.volMult || 1.0) : spread >= atr * 0.85) && delta > 0 && (cvd > prevCvd || bullAbsorb || body / spread >= 0.48);
  const coiledVolBear = (hasVol ? curr.v >= ind.volEma20[idx] * Math.max(1.0, cfg.volMult || 1.0) : spread >= atr * 0.85) && delta < 0 && (cvd < prevCvd || bearAbsorb || body / spread >= 0.48);

  const orb15AggBull =
    hhmm >= 940 &&
    hasSidewaysCoil &&
    priorOrbBullAttempts < 3 &&
    prev.c <= orb15High &&
    orbFreshBull &&
    curr.c > ema8 &&
    curr.c > vwap &&
    curr.c > curr.o &&
    body / spread >= 0.46 &&
    upperWick <= spread * 0.35 &&
    coiledVolBull;

  const orb15AggBear =
    hhmm >= 940 &&
    hasSidewaysCoil &&
    priorOrbBearAttempts < 3 &&
    prev.c >= orb15Low &&
    orbFreshBear &&
    curr.c < ema8 &&
    curr.c < vwap &&
    curr.c < curr.o &&
    body / spread >= 0.46 &&
    lowerWick <= spread * 0.35 &&
    coiledVolBear;

  // Case A (or post-break retest): Immediate/uncoiled ORB break happened earlier -> WAIT for pullback to ORB H/L + 5m confirmation candle!
  const bullPullNearOrb =
    Math.min(curr.l, prev.l) <= orb15High + atr * 0.45 ||
    (prev.c < prev.o && (candles[idx - 2]?.l ?? prev.l) <= orb15High + atr * 0.55);
  const bullPullConfirm =
    prev.c < prev.o
      ? curr.c > (prev.o + prev.c) * 0.5
      : curr.l <= orb15High + atr * 0.4 && curr.l < prev.c;
  const orb15PullBull =
    hhmm >= 935 &&
    firstOrbBullIdx >= 0 &&
    idx > firstOrbBullIdx &&
    priorOrbBullAttempts >= 1 &&
    priorOrbBullAttempts <= 3 &&
    bullPullNearOrb &&
    bullPullConfirm &&
    orbFreshBull &&
    curr.c > curr.o &&
    body / spread >= 0.38 &&
    curr.c > ema8 &&
    curr.c >= vwap &&
    delta > 0;

  const bearPullNearOrb =
    Math.max(curr.h, prev.h) >= orb15Low - atr * 0.45 ||
    (prev.c > prev.o && (candles[idx - 2]?.h ?? prev.h) >= orb15Low - atr * 0.55);
  const bearPullConfirm =
    prev.c > prev.o
      ? curr.c < (prev.o + prev.c) * 0.5
      : curr.h >= orb15Low - atr * 0.4 && curr.h > prev.c;
  const orb15PullBear =
    hhmm >= 935 &&
    firstOrbBearIdx >= 0 &&
    idx > firstOrbBearIdx &&
    priorOrbBearAttempts >= 1 &&
    priorOrbBearAttempts <= 3 &&
    bearPullNearOrb &&
    bearPullConfirm &&
    orbFreshBear &&
    curr.c < curr.o &&
    body / spread >= 0.38 &&
    curr.c < ema8 &&
    curr.c <= vwap &&
    delta < 0;

  // Case B fallback: Coiled sideways break without full displacement -> queue LIMIT_RETEST pullback on option chart
  // Case A: Immediate uncoiled breaks (<2 inside bars) NEVER enter raw or queue blind limits; they wait strictly for orb15PullBull/Bear
  const orb15WeakWaitBull =
    hhmm >= 940 &&
    hasSidewaysCoil &&
    priorOrbBullAttempts < 3 &&
    prev.c <= orb15High &&
    orbFreshBull &&
    !orb15AggBull &&
    curr.c > curr.o &&
    curr.c >= vwap &&
    delta > 0;
  const orb15WeakWaitBear =
    hhmm >= 940 &&
    hasSidewaysCoil &&
    priorOrbBearAttempts < 3 &&
    prev.c >= orb15Low &&
    orbFreshBear &&
    !orb15AggBear &&
    curr.c < curr.o &&
    curr.c <= vwap &&
    delta < 0;

  const isOrb15Bull = orb15AggBull || orb15PullBull || orb15WeakWaitBull;
  const isOrb15Bear = orb15AggBear || orb15PullBear || orb15WeakWaitBear;
  const orb15EntryModeBull = orb15WeakWaitBull ? "LIMIT_RETEST" : "CMP";
  const orb15EntryModeBear = orb15WeakWaitBear ? "LIMIT_RETEST" : "CMP";
  const orb15ModeTagBull = orb15AggBull
    ? `Sideways Coil (${trailingSidewaysInside} bars) -> Vol/Flow Breakout`
    : orb15PullBull
      ? "Pullback to 15m ORB High -> 5m Green Confirmation"
      : orb15WeakWaitBull
        ? `Sideways Coil (${trailingSidewaysInside} bars) -> Retest`
        : "";
  const orb15ModeTagBear = orb15AggBear
    ? `Sideways Coil (${trailingSidewaysInside} bars) -> Vol/Flow Breakdown`
    : orb15PullBear
      ? "Pullback to 15m ORB Low -> 5m Red Confirmation"
      : orb15WeakWaitBear
        ? `Sideways Coil (${trailingSidewaysInside} bars) -> Retest`
        : "";

  let bullScore = 0;
  if (bullShift) bullScore += 2;
  if (sweepLow) bullScore += 2;
  if (sfpBull) bullScore += 2;
  if (bullPullback) bullScore += 2;
  if (bullAbsorb) bullScore += 2;
  if (bullOte) bullScore += 2;
  if (bullCvdDiv) bullScore += 2;
  if (judasBull) bullScore += 2;
  if (bullMeanRev) bullScore += 2;
  if (bullEmaMom) bullScore += 2;
  if (bullCoilPre) bullScore += 2;
  if (isOrb15Bull) bullScore += 3;
  if (curr.c <= vwap || (curr.l <= vwap && curr.c > vwap)) bullScore += 1;
  if (bullFvgRetest) bullScore += 1;
  if (isDisplacement && curr.c > curr.o) bullScore += 1;
  if (delta > 0) bullScore += 1;
  if (atKeyBullSR) bullScore += 3;
  if (adx >= 22 && plusDi > minusDi) bullScore += 1;
  bullScore += htfBonusBull;

  let bearScore = 0;
  if (bearShift) bearScore += 2;
  if (sweepHigh) bearScore += 2;
  if (sfpBear) bearScore += 2;
  if (bearPullback) bearScore += 2;
  if (bearAbsorb) bearScore += 2;
  if (bearOte) bearScore += 2;
  if (bearCvdDiv) bearScore += 2;
  if (judasBear) bearScore += 2;
  if (bearMeanRev) bearScore += 2;
  if (bearEmaMom) bearScore += 2;
  if (bearCoilPre) bearScore += 2;
  if (isOrb15Bear) bearScore += 3;
  if (curr.c >= vwap || (curr.h >= vwap && curr.c < vwap)) bearScore += 1;
  if (bearFvgRetest) bearScore += 1;
  if (isDisplacement && curr.c < curr.o) bearScore += 1;
  if (delta < 0) bearScore += 1;
  if (atKeyBearSR) bearScore += 3;
  if (adx >= 22 && minusDi > plusDi) bearScore += 1;
  bearScore += htfBonusBear;

  const effMinScore = isMiddayChop ? cfg.minScore + (cfg.middayPenalty ?? 2) : cfg.minScore;
  const sPenalty = cfg.stretchPenalty ?? 2;
  const orderFlowBull = delta > 0 || bullAbsorb || bullCvdDiv;
  const orderFlowBear = delta < 0 || bearAbsorb || bearCvdDiv;
  const allowed = new Set(cfg.allowedSetups || DEFAULT_STRATEGY_CONFIG.allowedSetups);
  const allowedDirs = String(cfg.allowedDirections || "BOTH").toUpperCase();
  const allowBull = allowedDirs === "BOTH" || allowedDirs === "BULLISH";
  const allowBear = allowedDirs === "BOTH" || allowedDirs === "BEARISH";
  const vwapOkBull = !cfg.requireVwapSide || curr.c >= vwap;
  const vwapOkBear = !cfg.requireVwapSide || curr.c <= vwap;
  const emaOkBull = !cfg.requireEmaAlignment || (curr.c > ema20 && ema20 >= ema50) || (isOrb15Bull && curr.c > ema8);
  const emaOkBear = !cfg.requireEmaAlignment || (curr.c < ema20 && ema20 <= ema50) || (isOrb15Bear && curr.c < ema8);
  let htfTrendBull = true;
  let htfTrendBear = true;
  if (cfg.requireHtfTrendAlign && htfList.length >= 20) {
    let hLast = -1;
    for (let k = htfList.length - 1; k >= 0; k--) {
      if (isHtf15mClosedAt5m(htfList[k].ts, curr.ts)) {
        hLast = k;
        break;
      }
    }
    if (hLast >= 5) {
      const slice = htfList.slice(Math.max(0, hLast - 19), hLast + 1);
      const hEma = slice.reduce((s, x) => s + x.c, 0) / slice.length;
      htfTrendBull = htfList[hLast].c >= hEma;
      htfTrendBear = htfList[hLast].c <= hEma;
    }
  }
  const allowTier2 = cfg.useTier2Breakouts !== false;
  const out = [];

  // Two-Tier Threshold: Tier 1 (S/R sweep/rejection at PDH/PDL/15m S/R) uses minScore - 2
  const isBullTier1 = atKeyBullSR && (sfpBull || sweepLow || bullMeanRev);
  const isBearTier1 = atKeyBearSR && (sfpBear || sweepHigh || bearMeanRev);
  const bullThreshold = isBullTier1 ? Math.max(4, effMinScore - 2) : effMinScore;
  const bearThreshold = isBearTier1 ? Math.max(4, effMinScore - 2) : effMinScore;

  if (allowBull && vwapOkBull && emaOkBull && htfTrendBull && (allowTier2 || isBullTier1) && bullScore >= bullThreshold && !extremeLong && orderFlowBull && bullScore > bearScore) {
    let setupName = null;
    if (isOrb15Bull && allowed.has("15m ORB Break")) setupName = "15m ORB Break";
    else if (!stretchedLong && bullMeanRev && allowed.has("Range Mean Reversion")) setupName = "Range Mean Reversion";
    else if (!stretchedLong && bullCoilPre && allowed.has("Pre-Move Coil")) setupName = "Pre-Move Coil";
    else if (!stretchedLong && (sfpBull || sweepLow) && allowed.has("SFP Sweep")) setupName = "SFP Sweep";
    else if (!stretchedLong && judasBull && allowed.has("Judas Swing")) setupName = "Judas Swing";
    else if (!stretchedLong && bullEmaMom && allowed.has("EMA VWAP Momentum")) setupName = "EMA VWAP Momentum";
    else if (!stretchedLong && bullPullback && allowed.has("Trend Pullback")) setupName = "Trend Pullback";
    else if (!stretchedLong && bullOte && allowed.has("OTE Retrace")) setupName = "OTE Retrace";
    else if (!stretchedLong && bullFvgRetest && allowed.has("FVG / IFVG")) setupName = "FVG / IFVG";
    else if (bullShift && allowed.has("BOS Break")) setupName = "BOS Break";

    if (setupName) {
      const eType = setupName === "15m ORB Break" ? orb15EntryModeBull : (setupName === "BOS Break" ? "LIMIT_RETEST" : "CMP");
      out.push({
        name: setupName,
        tier: setupName === "15m ORB Break" || (atKeyBullSR && (sfpBull || sweepLow || bullMeanRev)) ? 1 : 2,
        entryType: eType,
        atKeySR: atKeyBullSR || setupName === "15m ORB Break",
        dir: "BULLISH",
        score: stretchedLong && setupName !== "15m ORB Break" ? bullScore - sPenalty : bullScore,
        vwap,
        orb15High,
        orb15Low,
        orb15Detail: setupName === "15m ORB Break" ? orb15ModeTagBull : "",
        support: setupName === "15m ORB Break" ? orb15High : nearBullLevels.length ? Math.min(...nearBullLevels) : intLow,
        resistance: nearBearLevels.length ? Math.max(...nearBearLevels) : intHigh,
        rvol: hasVol && ind.volEma20[idx] > 0 ? Number((curr.v / ind.volEma20[idx]).toFixed(2)) : Number((spread / atr).toFixed(2)),
      });
    }
  }

  if (allowBear && vwapOkBear && emaOkBear && htfTrendBear && (allowTier2 || isBearTier1) && bearScore >= bearThreshold && !extremeShort && orderFlowBear && bearScore > bullScore) {
    let setupName = null;
    if (isOrb15Bear && allowed.has("15m ORB Break")) setupName = "15m ORB Break";
    else if (!stretchedShort && bearMeanRev && allowed.has("Range Mean Reversion")) setupName = "Range Mean Reversion";
    else if (!stretchedShort && bearCoilPre && allowed.has("Pre-Move Coil")) setupName = "Pre-Move Coil";
    else if (!stretchedShort && (sfpBear || sweepHigh) && allowed.has("SFP Sweep")) setupName = "SFP Sweep";
    else if (!stretchedShort && judasBear && allowed.has("Judas Swing")) setupName = "Judas Swing";
    else if (!stretchedShort && bearEmaMom && allowed.has("EMA VWAP Momentum")) setupName = "EMA VWAP Momentum";
    else if (!stretchedShort && bearPullback && allowed.has("Trend Pullback")) setupName = "Trend Pullback";
    else if (!stretchedShort && bearOte && allowed.has("OTE Retrace")) setupName = "OTE Retrace";
    else if (!stretchedShort && bearFvgRetest && allowed.has("FVG / IFVG")) setupName = "FVG / IFVG";
    else if (bearShift && allowed.has("BOS Break")) setupName = "BOS Break";

    if (setupName) {
      const eType = setupName === "15m ORB Break" ? orb15EntryModeBear : (setupName === "BOS Break" ? "LIMIT_RETEST" : "CMP");
      out.push({
        name: setupName,
        tier: setupName === "15m ORB Break" || (atKeyBearSR && (sfpBear || sweepHigh || bearMeanRev)) ? 1 : 2,
        entryType: eType,
        atKeySR: atKeyBearSR || setupName === "15m ORB Break",
        dir: "BEARISH",
        score: stretchedShort && setupName !== "15m ORB Break" ? bearScore - sPenalty : bearScore,
        vwap,
        orb15High,
        orb15Low,
        orb15Detail: setupName === "15m ORB Break" ? orb15ModeTagBear : "",
        support: nearBullLevels.length ? Math.min(...nearBullLevels) : intLow,
        resistance: setupName === "15m ORB Break" ? orb15Low : nearBearLevels.length ? Math.max(...nearBearLevels) : intHigh,
        rvol: hasVol && ind.volEma20[idx] > 0 ? Number((curr.v / ind.volEma20[idx]).toFixed(2)) : Number((spread / atr).toFixed(2)),
      });
    }
  }

  return out;
}

export function detectSetupsAtBar(candles, idx) {
  const ind = precomputeIndicators(candles);
  return detectInstitutionalSignals(candles, ind, idx, loadStrategyConfig());
}

export function classifyRegime(candles, ind, idx) {
  if (!candles || idx < 20) return "RANGE";
  if (ind?.regimeArr?.[idx]) return ind.regimeArr[idx];
  const atr = Math.max(ind.atr14[idx], 0.5);
  const emaSlope = Math.abs(ind.ema20[idx] - ind.ema20[idx - 5]) / atr;
  const hhmm = Number(String(candles[idx].ts).slice(11, 16).replace(":", ""));
  const day = new Date(`${String(candles[idx].ts).slice(0, 10)}T12:00:00Z`).getUTCDay();
  if (day === 2 || day === 4 || day === 5) {
    if (hhmm >= 1330 && emaSlope < 0.8) return "EXPIRY";
  }
  return emaSlope >= 0.65 ? "TRENDING" : "RANGE";
}

function extractOptionContractMetrics(row, optType) {
  const isCe = optType === "CE";
  const ltp = isCe ? row?.ce_ltp : row?.pe_ltp;
  const optDelta = Math.abs(Number(isCe ? row?.ce_delta ?? 0.5 : row?.pe_delta ?? 0.5));
  const optTheta = Number(isCe ? row?.ce_theta ?? 0 : row?.pe_theta ?? 0);
  const optIv = Number(isCe ? row?.ce_iv ?? 0 : row?.pe_iv ?? 0);
  const optBid = Number(isCe ? row?.ce_bid ?? 0 : row?.pe_bid ?? 0);
  const optAsk = Number(isCe ? row?.ce_ask ?? 0 : row?.pe_ask ?? 0);
  const spreadPct = ltp > 0 && optAsk > optBid && optBid > 0 ? (optAsk - optBid) / Number(ltp) : 0;
  const instrumentKey = isCe ? row?.ce_instrument_key || null : row?.pe_instrument_key || null;
  return {
    strike: row?.strike,
    ltp,
    optDelta,
    optTheta,
    optIv,
    optBid,
    optAsk,
    spreadPct,
    instrumentKey,
  };
}

/** Final live-ticket evidence gate; offline/backtest callers do not opt in. */
export function validateLiveOptionEvidence({ symbol, optType, strike, instrumentKey, bid, ask, ltp, spreadPct, volume, expiry, fetchedAt, entry, sl, target, lotSize, maxSpreadPct = 0.04, maxQuoteAgeMs = 50_000 } = {}) {
  const reasons = [];
  if (!symbol || !["CE", "PE"].includes(String(optType || "").toUpperCase())) reasons.push("invalid option side");
  if (!(Number(strike) > 0)) reasons.push("missing strike");
  if (!instrumentKey) reasons.push("missing contract instrument key");
  if (!expiry || !/^\d{4}-\d{2}-\d{2}/.test(String(expiry))) reasons.push("missing/invalid expiry");
  else if (new Date(`${String(expiry).slice(0, 10)}T23:59:59+05:30`).getTime() < Date.now()) reasons.push("expired contract");
  if (!(Number(ltp) > 0)) reasons.push("missing live premium");
  if (!(Number(bid) > 0) || !(Number(ask) >= Number(bid))) reasons.push("missing/invalid bid ask");
  if (Number(spreadPct) > Number(maxSpreadPct)) reasons.push(`spread ${(Number(spreadPct) * 100).toFixed(2)}% exceeds limit`);
  if (!(Number(volume) > 0)) reasons.push("missing liquidity volume");
  const quoteMs = fetchedAt ? Date.parse(fetchedAt) : NaN;
  if (!Number.isFinite(quoteMs) || Date.now() - quoteMs > maxQuoteAgeMs) reasons.push("stale option quote");
  const risk = Number(entry) - Number(sl);
  const reward = Number(target) - Number(entry);
  if (!(risk > 0) || !(reward > 0) || reward / risk < 1) reasons.push("invalid entry stop or target risk reward");
  if (!(Number(lotSize) > 0)) reasons.push("missing lot size");
  return { ok: reasons.length === 0, reasons, status: reasons.length ? "WAIT" : "ELIGIBLE" };
}

/**
 * Analyze the Option Premium's own 5m candle chart S/R, S/R flips, Demand zones, and Volume Buyer Flow.
 * Used identically by both live analyzeIntradaySignal() and historical learner.js backtester.
 */
export function analyzeOptionChartStructure(optList, optInd = null, barIdx = -1, liveLtp = null, cfg = DEFAULT_STRATEGY_CONFIG, spotEntryHint = "CMP") {
  if (!optList || optList.length < 8) {
    const px = roundTick(liveLtp || 0);
    return {
      hasStructure: false,
      optSupport: px > 0 ? roundTick(px * 0.95) : null,
      optResistance: px > 0 ? roundTick(px * 1.08) : null,
      flippedSupport: null,
      buyerPct: 50,
      volRatio: 1,
      aboveVwap: true,
      optAtr: px * (cfg.minAtrFallbackPct ?? 0.04),
      optEma20: px,
      signalClose: px,
      entryMode: spotEntryHint === "LIMIT_RETEST" ? "WAIT_PULLBACK" : "IMMEDIATE_CMP",
      plannedEntry: px,
      entryZoneLow: px > 0 ? roundTick(px * 0.98) : null,
      entryZoneHigh: px,
      structureTag: "INSUFFICIENT OPT BARS",
      structureNote: "Using live premium ATR fallback",
      tooExtended: false,
    };
  }

  const ind = optInd || precomputeIndicators(optList);
  const idx = barIdx >= 0 ? Math.min(barIdx, optList.length - 1) : getClosedOptionBarIdx(optList, null);
  if (idx < 0) return analyzeOptionChartStructure([], null, -1, liveLtp, cfg, spotEntryHint);
  const curr = optList[idx];
  const prev = optList[Math.max(0, idx - 1)];
  const livePx = roundTick(liveLtp && liveLtp > 0 ? liveLtp : curr.c);
  const optAtr = Math.max(ind.atr14[idx] || curr.c * (cfg.minAtrFallbackPct ?? 0.04), 0.5);
  const optEma8 = ind.ema8?.[idx] || ind.ema20[idx] || curr.c;
  const optEma20 = ind.ema20[idx] || curr.c;
  const optVwap = ind.vwapArr[idx] || curr.c;
  const optVolEma = Math.max(ind.volEma20[idx] || 1, 1);
  const optOrbHigh = ind.openRangeHighArr?.[idx] || curr.h;
  const optOrbLow = ind.openRangeLowArr?.[idx] || curr.l;

  const winStart = Math.max(0, idx - 18);
  const priorBars = optList.slice(winStart, idx);
  const nearBars = optList.slice(Math.max(0, idx - 6), idx);
  const prevSupport = priorBars.length ? Math.min(...priorBars.map((b) => b.l)) : curr.l;
  const nearSupport = nearBars.length ? Math.min(...nearBars.map((b) => b.l)) : curr.l;
  const prevResistance = priorBars.length ? Math.max(...priorBars.map((b) => b.h)) : curr.h;
  const nearResistance = nearBars.length ? Math.max(...nearBars.map((b) => b.h)) : curr.h;

  // Buyer % weighted over last 3 option candles so we see real accumulation, not just 1 wick
  let bSum = 0;
  let wSum = 0;
  for (let b = Math.max(0, idx - 2); b <= idx; b++) {
    const bar = optList[b];
    const sp = Math.max(bar.h - bar.l, 0.05);
    const bRatio = Math.max(0, Math.min(1, 0.5 + ((bar.c - (bar.h + bar.l) * 0.5) / sp) * 0.5));
    const wt = b === idx ? 2 : 1;
    bSum += bRatio * wt;
    wSum += wt;
  }
  const buyerPct = Math.round((bSum / wSum) * 100);
  const volRatio = curr.v > 0 ? Number((curr.v / optVolEma).toFixed(2)) : 1.0;
  const aboveVwap = curr.c >= optVwap;

  // Detect Option Resistance Breakout OR Option 15m ORB High Breakout -> Flip to Support
  const brokeNearRes = curr.c > nearResistance && prev.c <= nearResistance;
  const brokeMajorRes = curr.c > prevResistance && prev.c <= prevResistance;
  const brokeOptOrb15 = optOrbHigh > optOrbLow && curr.c > optOrbHigh && prev.c <= optOrbHigh;
  const flippedRes = brokeMajorRes ? prevResistance : brokeNearRes ? nearResistance : brokeOptOrb15 ? optOrbHigh : null;

  // Detect Demand / FVG zone on option chart
  let demandLow = nearSupport;
  let demandHigh = roundTick(nearSupport + optAtr * 0.45);
  for (let k = Math.max(2, idx - 6); k <= idx; k++) {
    if (optList[k].l > optList[k - 2].h && optList[k - 1].c > optList[k - 1].o) {
      demandLow = optList[k - 2].h;
      demandHigh = optList[k].l;
    }
  }

  const spread = Math.max(curr.h - curr.l, 0.05);
  const optBody = Math.abs(curr.c - curr.o);
  const currBuyerPct = Math.round(Math.max(0, Math.min(1, 0.5 + ((curr.c - (curr.h + curr.l) * 0.5) / spread) * 0.5)) * 100);
  const upperWick = curr.h - Math.max(curr.o, curr.c);
  const wickyTop = upperWick / spread > 0.4;
  const distAboveSupport = livePx - Math.max(nearSupport, prevSupport);
  const strongBreakout = (brokeNearRes || brokeMajorRes || brokeOptOrb15) && curr.c > curr.o && optBody / spread >= 0.42 && volRatio >= 1.15 && (buyerPct >= 56 || currBuyerPct >= 66) && !wickyTop && aboveVwap && livePx >= optEma8;
  const stretched = livePx > optEma20 + optAtr * 0.6 || livePx > optEma8 + optAtr * 0.55 || livePx > curr.c + optAtr * 0.45;
  const tooExtended = livePx > curr.c + optAtr * 1.4 || distAboveSupport > optAtr * 3.5;

  let entryMode = "IMMEDIATE_CMP";
  let plannedEntry = livePx;
  let entryZoneLow = roundTick(Math.max(0.05, nearSupport));
  let entryZoneHigh = livePx;
  let structureTag = "STRUCTURAL ENTRY";
  let structureNote = `Opt Sup ₹${roundTick(nearSupport)} / Res ₹${roundTick(prevResistance)}`;

  if (flippedRes != null) {
    // Wait for pullback/retest onto flipped resistance->support / EMA8 instead of chasing exhausted climax breakouts (0% Vault WR)
    const chaseAboveFlip = livePx > flippedRes + optAtr * 0.45;
    if (spotEntryHint !== "LIMIT_RETEST" && !cfg.preferOptPullback && strongBreakout && !chaseAboveFlip && volRatio < 1.5 && livePx <= optEma8 + optAtr * 0.75) {
      entryMode = "IMMEDIATE_SUPPORT";
      plannedEntry = livePx;
      entryZoneLow = roundTick(flippedRes);
      entryZoneHigh = livePx;
      structureTag = brokeOptOrb15 ? "OPT 15M ORB HOLD (✓)" : "TIGHT RES BREAK (✓)";
      structureNote = `Opt Broke ₹${roundTick(flippedRes)} cleanly (${volRatio}x Vol, ${buyerPct}% Buyers, >EMA8 ₹${roundTick(optEma8)}) — Enter CMP`;
    } else {
      entryMode = "WAIT_RETEST";
      entryZoneLow = roundTick(Math.max(0.05, Math.min(flippedRes, optEma8) - optAtr * 0.25));
      entryZoneHigh = roundTick(Math.min(livePx - 0.05, Math.max(flippedRes, optEma8) + optAtr * 0.35));
      if (entryZoneHigh < entryZoneLow) entryZoneHigh = roundTick(flippedRes + optAtr * 0.2);
      plannedEntry = roundTick((entryZoneLow + entryZoneHigh) * 0.5);
      structureTag = brokeOptOrb15 ? "WAIT OPT 15M ORB PULLBACK" : "WAIT RES->SUP RETEST";
      structureNote = `Opt Broke ₹${roundTick(flippedRes)} (retest wait @ ₹${livePx}) — Wait Pullback ₹${entryZoneLow}–₹${entryZoneHigh}`;
    }
  } else {
    const activeSupport = nearSupport >= prevSupport ? nearSupport : prevSupport;
    const pullbackFloor = Math.max(activeSupport, optEma8 - optAtr * 0.25, optEma20 - optAtr * 0.25, demandLow);
    const zoneTop = roundTick(Math.max(pullbackFloor + optAtr * 0.35, demandHigh));
    if ((spotEntryHint === "LIMIT_RETEST" || cfg.preferOptPullback) && !tooExtended && zoneTop < livePx - 0.05) {
      entryMode = "WAIT_PULLBACK";
      entryZoneLow = roundTick(Math.max(0.05, pullbackFloor));
      entryZoneHigh = roundTick(Math.min(livePx - 0.05, zoneTop));
      if (entryZoneHigh < entryZoneLow) entryZoneHigh = roundTick(zoneTop);
      plannedEntry = roundTick((entryZoneLow + entryZoneHigh) * 0.5);
      structureTag = cfg.preferOptPullback ? "LEARNED OPT PULLBACK" : "WAIT OPT EMA8/SUP PULLBACK";
      structureNote = `Target Opt Pullback ₹${entryZoneLow}–₹${entryZoneHigh} (CMP ₹${livePx} · Sup ₹${roundTick(activeSupport)})`;
    } else if (livePx <= Math.max(optEma20, optEma8) + optAtr * 0.45 && (buyerPct >= 52 || currBuyerPct >= 58) && curr.c >= curr.o) {
      entryMode = "IMMEDIATE_SUPPORT";
      plannedEntry = livePx;
      entryZoneLow = roundTick(pullbackFloor);
      entryZoneHigh = zoneTop;
      structureTag = "SUPPORT / EMA8 BOUNCE";
      structureNote = `Holding Opt Support/EMA8 ₹${roundTick(optEma8)} (${buyerPct}% Buyers, ${volRatio}x Vol) — Enter CMP`;
    } else if (stretched && !tooExtended && zoneTop < livePx - 0.05) {
      entryMode = "WAIT_PULLBACK";
      entryZoneLow = roundTick(Math.max(0.05, pullbackFloor));
      entryZoneHigh = roundTick(Math.min(livePx - 0.05, zoneTop));
      if (entryZoneHigh < entryZoneLow) entryZoneHigh = roundTick(zoneTop);
      plannedEntry = roundTick((entryZoneLow + entryZoneHigh) * 0.5);
      structureTag = "WAIT SUPPORT PULLBACK";
      structureNote = `CMP ₹${livePx} stretched above Support ₹${roundTick(activeSupport)} — Limit Buy ₹${entryZoneLow}–₹${entryZoneHigh}`;
    }
  }

  return {
    hasStructure: true,
    optSupport: roundTick(nearSupport),
    optMajorSupport: roundTick(prevSupport),
    optResistance: roundTick(prevResistance),
    optNearResistance: roundTick(nearResistance),
    flippedSupport: flippedRes != null ? roundTick(flippedRes) : null,
    buyerPct,
    volRatio,
    aboveVwap,
    optAtr: Number(optAtr.toFixed(2)),
    optEma8: roundTick(optEma8),
    optEma20: roundTick(optEma20),
    optOrbHigh: roundTick(optOrbHigh),
    optOrbLow: roundTick(optOrbLow),
    aboveOptEma8: livePx >= optEma8,
    optOrbBreak: livePx >= optOrbHigh || (curr.l <= optOrbHigh + optAtr * 0.3 && curr.c >= optOrbHigh),
    signalClose: roundTick(curr.c),
    entryMode,
    plannedEntry,
    entryZoneLow,
    entryZoneHigh,
    structureTag,
    structureNote,
    tooExtended,
  };
}

/**
 * Dynamically classify index trend direction ("BULLISH" | "BEARISH" | "NEUTRAL")
 * from live 5m index structure (Spot vs VWAP / EMA20 / PDC) + dynamic constituent thrust.
 */
export function getMarketTrendBias(candles = [], idxQuote = null, constituentIntel = null) {
  let candleBias = "NEUTRAL";
  if (Array.isArray(candles) && candles.length >= 20) {
    const lastBarMs = new Date(candles[candles.length - 1].ts).getTime();
    const isForming = !isNaN(lastBarMs) && Date.now() - lastBarMs < 300_000 && candles.length >= 21;
    const idx = isForming ? candles.length - 2 : candles.length - 1;
    const curr = candles[idx];
    const ind = precomputeIndicators(candles);
    const vwap = ind.vwapArr[idx] || curr.c;
    const ema20 = ind.ema20[idx] || curr.c;
    const emaSlope = ema20 - ind.ema20[Math.max(0, idx - 3)];
    const pdc = ind.pdcArr[idx] || candles[0].o;
    const dayChg = curr.c - pdc;

    if (curr.c > vwap && curr.c >= ema20 && (emaSlope >= 0 || dayChg >= 0)) candleBias = "BULLISH";
    else if (curr.c < vwap && curr.c <= ema20 && (emaSlope <= 0 || dayChg <= 0)) candleBias = "BEARISH";
    else if (curr.c > vwap && dayChg > 0) candleBias = "BULLISH";
    else if (curr.c < vwap && dayChg < 0) candleBias = "BEARISH";
  }

  // If constituent heavyweights strongly confirm a breakout/thrust, strengthen or break neutral ties
  const fmb = constituentIntel?.futureMoveBias || "";
  const wChg = Number(constituentIntel?.weightedChangePct ?? 0);
  if (candleBias !== "NEUTRAL") return candleBias;
  if (fmb === "BULL_BREAKOUT_LOADING" || fmb === "BULLISH_THRUST" || wChg >= 0.15) return "BULLISH";
  if (fmb === "BEAR_BREAKDOWN_LOADING" || fmb === "BEARISH_PRESSURE" || wChg <= -0.15) return "BEARISH";

  const pct = Number(idxQuote?.pChange ?? 0);
  if (pct >= 0.05) return "BULLISH";
  if (pct <= -0.05) return "BEARISH";
  return "NEUTRAL";
}

function selectDynamicAtmOtmRow(ocRows, optType, optCandlesByKey, cfg) {
  const atmRow = ocRows.find((r) => r.tag === "ATM" || r.ce_tag === "ATM" || r.pe_tag === "ATM") || ocRows[Math.floor(ocRows.length / 2)];
  const atmStrike = Number(atmRow?.strike || 0);
  const isCe = optType === "CE";

  // ATM + 3 OTM strikes on the active option side only (never pick deep/wrong ITM side)
  let pool = ocRows.filter((r) => (isCe ? Number(r.strike) >= atmStrike : Number(r.strike) <= atmStrike));
  if (!pool.length) pool = ocRows.slice();
  pool.sort((a, b) => (isCe ? Number(a.strike) - Number(b.strike) : Number(b.strike) - Number(a.strike)));
  const candidates = pool.slice(0, 4); // [ATM, OTM1, OTM2, OTM3]

  const mode = String(cfg.strikeMode || "DYNAMIC_ATM_OTM").toUpperCase();
  if (mode === "ATM") return candidates[0];
  if (mode === "OTM1") return candidates[1] || candidates[0];
  if (mode === "OTM2") return candidates[2] || candidates[1] || candidates[0];
  if (mode === "OTM3") return candidates[3] || candidates[2] || candidates[0];

  const minDelta = cfg.minDelta ?? 0.22;
  const maxSpread = cfg.maxSpreadPct ?? 0.025;
  let bestRow = candidates[0];
  let bestRank = -Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const row = candidates[i];
    const m = extractOptionContractMetrics(row, optType);
    if (!m.ltp || Number(m.ltp) <= 0) continue;
    const candles = optCandlesByKey[`${row.strike}|${optType}`] || [];
    const st = candles.length >= 8 ? analyzeOptionChartStructure(candles, null, -1, m.ltp, cfg) : null;

    let rank = 0;
    if (m.optDelta >= minDelta) rank += 25;
    else rank -= 25;
    if (m.optDelta >= 0.35) rank += 10;
    if (m.spreadPct <= maxSpread) rank += 12;
    else if (m.spreadPct > maxSpread * 1.5) rank -= 30;
    if (st) {
      rank += (st.buyerPct - 50) * 0.6;
      rank += Math.min(st.volRatio, 4) * 8;
      if (st.aboveVwap) rank += 10;
      if (st.flippedSupport != null) rank += 16;
      if (st.entryMode === "IMMEDIATE_SUPPORT" || st.entryMode === "IMMEDIATE_BREAKOUT") rank += 12;
      if (st.tooExtended) rank -= 25;
    } else {
      // Slight preference toward ATM/OTM1 when historical option bars aren't loaded
      rank += (4 - i) * 3;
    }
    if (rank > bestRank) {
      bestRank = rank;
      bestRow = row;
    }
  }
  return bestRow;
}

/**
 * Compute per-strike Buyer vs Seller Liquidity Flow & Option S/R across the Option Chain.
 * Only scans ATM + 3 OTM on the active market direction (Left CE on Bullish, Right PE on Bearish).
 */
export function enrichOptionChainWithFlow(symbol, ocRows = [], optCandlesByKey = {}, cfg = DEFAULT_STRATEGY_CONFIG, trendBias = "NEUTRAL", atm = null) {
  const radar = [];
  const atmRow = ocRows.find((r) => r.tag === "ATM" || r.ce_tag === "ATM" || r.pe_tag === "ATM");
  const atmStrike = Number(atm || atmRow?.strike || 0);
  const bias = String(trendBias || "NEUTRAL").toUpperCase();

  const enriched = ocRows.map((r) => {
    const stPrice = Number(r.strike);
    const ceTag = atmStrike ? (stPrice < atmStrike ? "ITM" : stPrice === atmStrike ? "ATM" : "OTM") : (r.ce_tag || r.tag || "ATM");
    const peTag = atmStrike ? (stPrice > atmStrike ? "ITM" : stPrice === atmStrike ? "ATM" : "OTM") : (r.pe_tag || "ATM");
    const out = { ...r, ce_tag: ceTag, pe_tag: peTag };

    for (const side of ["CE", "PE"]) {
      const prefix = side === "CE" ? "ce" : "pe";
      const sideTag = side === "CE" ? ceTag : peTag;
      const inAtmOrOtm = sideTag === "ATM" || sideTag === "OTM";
      const sideAligned =
        side === "CE"
          ? bias === "BULLISH" || bias === "NEUTRAL"
          : bias === "BEARISH" || bias === "NEUTRAL";
      const activeScan = inAtmOrOtm && sideAligned;

      out[`${prefix}_active`] = activeScan;
      if (!activeScan) {
        out[`${prefix}_buyerPct`] = null;
        out[`${prefix}_volRatio`] = null;
        out[`${prefix}_surge`] = false;
        out[`${prefix}_support`] = null;
        out[`${prefix}_resistance`] = null;
        out[`${prefix}_flowTag`] = !inAtmOrOtm ? "ITM (SKIPPED)" : bias === "BULLISH" ? "PAUSED (BULL)" : "PAUSED (BEAR)";
        continue;
      }

      const ltp = r[`${prefix}_ltp`];
      const candles = optCandlesByKey[`${r.strike}|${side}`] || [];
      const st = candles.length >= 8 ? analyzeOptionChartStructure(candles, null, -1, ltp, cfg) : null;
      const oiChg = Number(r[`${prefix}_chg_oi`] || 0);
      const vol = Number(r[`${prefix}_vol`] || 0);
      const bid = Number(r[`${prefix}_bid`] || 0);
      const ask = Number(r[`${prefix}_ask`] || 0);
      const midSpread = bid > 0 && ask >= bid && ltp > 0 ? Math.max(0, Math.min(1, (ltp - bid) / Math.max(ask - bid, 0.05))) : 0.5;
      const buyerPct = st ? st.buyerPct : Math.round(45 + midSpread * 20 + (oiChg < 0 ? 10 : 0));
      const volRatio = st ? st.volRatio : 1.0;
      const surge = volRatio >= 1.35 && buyerPct >= 60;
      const flowTag = st?.flippedSupport
        ? "RES BREAK"
        : surge
          ? "BUYER SURGE"
          : buyerPct >= 62
            ? "ACCUMULATING"
            : buyerPct <= 38
              ? "SELL PRESSURE"
              : st?.entryMode === "IMMEDIATE_SUPPORT"
                ? "AT SUPPORT"
                : "BALANCED";

      out[`${prefix}_buyerPct`] = buyerPct;
      out[`${prefix}_volRatio`] = volRatio;
      out[`${prefix}_surge`] = surge;
      out[`${prefix}_support`] = st?.optSupport ?? null;
      out[`${prefix}_resistance`] = st?.optResistance ?? null;
      out[`${prefix}_flowTag`] = flowTag;

      if (ltp != null && Number(ltp) > 0) {
        const deltaAbs = Math.abs(Number(r[`${prefix}_delta`] ?? 0.5));
        const flowScore = Number((buyerPct * 0.6 + Math.min(volRatio, 4) * 15 + (st?.aboveVwap ? 12 : 0) + (deltaAbs >= 0.25 ? 8 : 0)).toFixed(1));
        radar.push({
          symbol,
          contract: `${symbol} ${r.strike} ${side}`,
          strike: r.strike,
          tag: sideTag,
          option_type: side,
          ltp: Number(ltp),
          vol,
          volRatio,
          buyerPct,
          surge,
          flowTag,
          flowScore,
          optSupport: st?.optSupport ?? null,
          optResistance: st?.optResistance ?? null,
        });
      }
    }
    return out;
  });

  radar.sort((a, b) => b.flowScore - a.flowScore);
  return { rows: enriched, radar };
}

export function analyzeIntradaySignal(symbol, candles, ocRows = [], htfCandles = [], optCandlesByKey = {}, macroContext = {}) {
  const cfg = loadStrategyConfig();
  const cfgHash = getConfigHash(cfg);
  if (!candles || candles.length < 35) {
    return {
      has_trade: false,
      symbol,
      trend: "CHOPPY",
      regime: "RANGE",
      confidence: "WAIT",
      setup: "NONE",
      action: "NO TRADE (INSUFFICIENT DATA)",
      hwBreakdown: [],
      entry: null,
      sl: null,
      tp1: null,
      tp2: null,
      tp3: null,
      stages: {
        stage1: "Waiting for 5m candles",
        stage2: "--",
        stage3: "--",
        stage4: "--",
      },
      reason: "Waiting for 5m candle data",
    };
  }

  // Evaluate last closed 5m candle when the latest bar is currently forming (< 5 min old)
  const lastBarMs = new Date(candles[candles.length - 1].ts).getTime();
  const isForming = !isNaN(lastBarMs) && Date.now() - lastBarMs < 300_000 && candles.length >= 36;
  const idx = isForming ? candles.length - 2 : candles.length - 1;
  const curr = candles[idx];

  // Stale-candle shield during live market hours (blocks overnight/frozen feeds)
  const nowIstParts = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }); // "YYYY-MM-DD HH:MM:SS"
  const todayIst = nowIstParts.slice(0, 10);
  const hhmmIst = Number(nowIstParts.slice(11, 16).replace(":", ""));
  const dayIst = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" })).getDay();
  const isLiveSession = dayIst >= 1 && dayIst <= 5 && hhmmIst >= 921 && hhmmIst <= 1530;
  const currMs = new Date(curr.ts).getTime();
  if (isLiveSession && (String(curr.ts).slice(0, 10) !== todayIst || (!isNaN(currMs) && Date.now() - currMs > 18 * 60_000))) {
    return {
      has_trade: false,
      symbol,
      trend: "WAITING",
      regime: "RANGE",
      confidence: "WAIT (STALE FEED)",
      setup: "NONE",
      action: "NO TRADE (AWAITING FRESH LIVE CANDLE)",
      candleTime: curr.ts,
      hwBreakdown: [],
      entry: null,
      sl: null,
      tp1: null,
      tp2: null,
      tp3: null,
      stages: {
        stage1: `Candle ${String(curr.ts).slice(0, 16)} is stale vs live IST ${nowIstParts.slice(11, 16)}`,
        stage2: "--",
        stage3: "Blocked stale feed entry",
        stage4: "Waiting for next fresh 5m Upstox candle",
      },
      reason: `Stale candle (${String(curr.ts).slice(11, 16)}) rejected during live market`,
    };
  }

  const ind = precomputeIndicators(candles);
  const regime = classifyRegime(candles, ind, idx);

  // Per-(Symbol, Regime) Playbook Rule Engine promoted by Evolution Agent
  const playbook = loadStrategyPlaybook();
  const regRule = getPlaybookRule(playbook, symbol, regime);
  if (regRule && regRule.enabled === false) {
    return {
      has_trade: false,
      symbol,
      trend: "CHOPPY",
      regime,
      confidence: "BLOCKED BY AGENT",
      setup: regRule.label || "REGIME LOCK",
      action: `NO TRADE (${symbol} ${regime} AUTO-PAUSED BY AGENT)`,
      spot: Number(curr.c.toFixed(2)),
      hwBreakdown: [],
      entry: null,
      sl: null,
      tp1: null,
      tp2: null,
      tp3: null,
      stages: {
        stage1: `Regime: ${regime} · Agent Lock Active`,
        stage2: regRule.reason || `${symbol} ${regime} blocked due to negative walk-forward expectancy`,
        stage3: "Zero trades permitted in this losing regime",
        stage4: "Protecting capital — waiting for profitable regime / index",
      },
      reason: regRule.reason || `${symbol} ${regime} auto-disabled by Evolution Agent`,
    };
  }

  const effCfg = regRule ? { ...cfg, ...regRule } : cfg;
  const setups = detectInstitutionalSignals(candles, ind, idx, effCfg, htfCandles);

  // Dynamic Macro Context: India VIX & Live Index Constituents (Zero hardcoded stock names)
  const vix = macroContext.indiaVix || null;
  const vixChgPct = Number(macroContext.vixChangePct ?? 0);
  const constIntel = macroContext.constituents?.[symbol] || null;
  const dynamicList = constIntel?.topHeavyweights?.length
    ? constIntel.topHeavyweights
    : Array.isArray(macroContext.heavyweights)
      ? macroContext.heavyweights
      : Object.entries(macroContext.heavyweights || {}).map(([sym, q]) => ({ symbol: sym, ...(q || {}) }));

  let hwBullCount = 0;
  let hwBearCount = 0;
  const hwBreakdown = [];
  for (const h of dynamicList.slice(0, 6)) {
    if (!h?.symbol) continue;
    const pct = Number(h.pChange ?? 0);
    if (pct >= 0.05) hwBullCount += 1;
    else if (pct <= -0.05) hwBearCount += 1;
    hwBreakdown.push({
      symbol: h.symbol,
      pChange: Number(pct.toFixed(2)),
      weightPct: h.weightPct ?? null,
      vwapDiffPct: h.vwapDiffPct ?? null,
      buyPct: h.buyPct ?? null,
      dir: pct >= 0 ? "BULL" : "BEAR",
    });
  }

  const giftNifty = macroContext.giftNifty || null;
  const mcNews = macroContext.moneycontrolNews || null;
  const giftBit = giftNifty?.last > 0 ? ` · GIFT ${Math.round(giftNifty.last)} (${giftNifty.pChange >= 0 ? "+" : ""}${giftNifty.pChange}%)` : "";
  const mcBit = mcNews?.sentimentBias ? ` · MC ${mcNews.sentimentBias}` : "";
  const stage1Text = `Regime: ${regime} · VIX ${vix ?? "--"} (${vixChgPct >= 0 ? "+" : ""}${vixChgPct.toFixed(2)}%) · FII/DII ${macroContext.fiiDiiBias || "--"}${giftBit}${mcBit}`;

  const validSetups = setups.filter((s) => {
    if (regRule && regRule.enabled !== false) return true;
    const st = getLearnedStat(symbol, s.name, cfgHash);
    if (st && st.trades >= (cfg.minBlockTrades ?? 4) && st.netR < (cfg.minBlockNetR ?? -2) && st.winRate < (cfg.minBlockWinRate ?? 30)) return false;
    return true;
  });
  let chosen = validSetups[0] || null;

  // Dynamic Constituent SMT & Future-Move Alignment Filter (prevents fake index breakouts)
  const wChg = Number(constIntel?.weightedChangePct ?? 0);
  const fmb = constIntel?.futureMoveBias || "";
  if (chosen && (hwBreakdown.length >= 2 || constIntel?.totalStocks >= 5)) {
    const bullBlocked = (wChg <= -0.15 || fmb === "BEAR_DIVERGENCE_TRAP") && hwBearCount > hwBullCount;
    const bearBlocked = (wChg >= 0.15 || fmb === "BULL_DIVERGENCE_TRAP") && hwBullCount > hwBearCount;
    if (chosen.dir === "BULLISH" && (bullBlocked || (hwBearCount > hwBullCount && hwBullCount === 0))) {
      chosen = null;
    } else if (chosen.dir === "BEARISH" && (bearBlocked || (hwBullCount > hwBearCount && hwBearCount === 0))) {
      chosen = null;
    } else if (chosen) {
      if (chosen.dir === "BULLISH" && (fmb === "BULL_BREAKOUT_LOADING" || fmb === "BULLISH_THRUST")) {
        chosen = { ...chosen, score: chosen.score + 1 };
      } else if (chosen.dir === "BEARISH" && (fmb === "BEAR_BREAKDOWN_LOADING" || fmb === "BEARISH_PRESSURE")) {
        chosen = { ...chosen, score: chosen.score + 1 };
      }
      if (chosen.dir === "BULLISH" && ((giftNifty?.pChange ?? 0) >= 0.2 || mcNews?.sentimentBias === "BULLISH")) {
        chosen = { ...chosen, score: chosen.score + 1 };
      } else if (chosen.dir === "BEARISH" && ((giftNifty?.pChange ?? 0) <= -0.2 || mcNews?.sentimentBias === "BEARISH")) {
        chosen = { ...chosen, score: chosen.score + 1 };
      }
    }
  }

  const totalCeOi = ocRows.reduce((s, r) => s + Number(r.ce_oi || 0), 0);
  const totalPeOi = ocRows.reduce((s, r) => s + Number(r.pe_oi || 0), 0);
  const totalCeChg = ocRows.reduce((s, r) => s + Number(r.ce_chg_oi || 0), 0);
  const totalPeChg = ocRows.reduce((s, r) => s + Number(r.pe_chg_oi || 0), 0);
  const pcr = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : null;

  const leaderNote = constIntel?.futureMoveSummary
    ? constIntel.futureMoveSummary
    : hwBreakdown.length
      ? `${hwBreakdown.slice(0, 4).map((h) => `${h.symbol} ${h.pChange >= 0 ? "✓" : "✗"}(${h.pChange}%)`).join(" ")}`
      : "S/R Scan";
  const stage2Text = `${leaderNote} · PCR ${pcr ?? "--"}`;

  // Live Pre-Move Breakout / Breakdown Anticipation:
  // STRICTLY honors playbook allowedSetups AND live counterfactual hit-rate so it never fires blindly
  if (!chosen && ocRows.length && idx >= 10) {
    const liveSpot = candles[candles.length - 1]?.c ?? curr.c;
    const atrNow = Math.max(ind.atr14[idx] || 1, 0.5);
    const vwapNow = ind.vwapArr[idx] || liveSpot;
    const emaNow = ind.ema20[idx] || liveSpot;
    const intWin = candles.slice(Math.max(0, idx - 5), idx + 1);
    const coilHigh = Math.max(...intWin.map((x) => x.h));
    const coilLow = Math.min(...intWin.map((x) => x.l));
    const allowedDirs = String(effCfg.allowedDirections || "BOTH").toUpperCase();
    const allowPreBull = allowedDirs === "BOTH" || allowedDirs === "BULLISH";
    const allowPreBear = allowedDirs === "BOTH" || allowedDirs === "BEARISH";
    const hhmmNow = Number(String(curr.ts).slice(11, 16).replace(":", ""));
    const winOk = isWithinTradingWindow(hhmmNow, effCfg).ok;
    const inActiveHours = winOk && hhmmNow >= 930 && hhmmNow < 1500;
    const preLiveEdge = getSetupLiveEdge(symbol, "Pre-Move Coil");
    const preBlockedLive = preLiveEdge?.tested >= 5 && Number(preLiveEdge?.hitRatePct ?? 100) < 35;

    let preDir = null;
    if (!preBlockedLive && inActiveHours) {
      if (
        allowPreBull &&
        fmb === "BULL_BREAKOUT_LOADING" &&
        liveSpot >= vwapNow &&
        liveSpot >= emaNow &&
        liveSpot >= coilHigh - atrNow * 0.25 &&
        liveSpot <= coilHigh + atrNow * 0.1
      ) {
        preDir = "BULLISH";
      } else if (
        allowPreBear &&
        fmb === "BEAR_BREAKDOWN_LOADING" &&
        liveSpot <= vwapNow &&
        liveSpot <= emaNow &&
        liveSpot <= coilLow + atrNow * 0.25 &&
        liveSpot >= coilLow - atrNow * 0.1
      ) {
        preDir = "BEARISH";
      }
    }

    if (preDir) {
      const preCfg = regRule ? { ...effCfg, ...(resolveRuleForDirection(regRule, preDir) || {}) } : effCfg;
      const preAllowedSetups = new Set(preCfg.allowedSetups || cfg.allowedSetups || []);
      if (preCfg.enabled !== false && preAllowedSetups.has("Pre-Move Coil") && isWithinTradingWindow(hhmmNow, preCfg).ok) {
        const preOptType = preDir === "BULLISH" ? "CE" : "PE";
        const candRow = selectDynamicAtmOtmRow(ocRows, preOptType, optCandlesByKey, preCfg);
        const candMetrics = extractOptionContractMetrics(candRow, preOptType);
        const candBars = optCandlesByKey[`${candMetrics.strike}|${preOptType}`] || [];
        const candClosedIdx = getClosedOptionBarIdx(candBars, curr.ts);
        if (candMetrics.ltp > 0 && candClosedIdx >= 7) {
          const candStruct = analyzeOptionChartStructure(candBars, null, candClosedIdx, candMetrics.ltp, preCfg, "CMP");
          if (
            !candStruct.tooExtended &&
            candStruct.buyerPct >= 62 &&
            candStruct.volRatio >= 1.25 &&
            candStruct.aboveVwap &&
            candStruct.aboveOptEma8 !== false
          ) {
            chosen = {
              name: "Pre-Move Coil",
              isPreMove: true,
              tier: 1,
              entryType: "CMP",
              atKeySR: true,
              dir: preDir,
              score: Math.max(preCfg.minScore || 7, 8),
              vwap: vwapNow,
              support: coilLow,
              resistance: coilHigh,
              rvol: candStruct.volRatio,
            };
          }
        }
      }
    }
  }

  if (!chosen || !ocRows.length) {
    const todayK = String(curr.ts).slice(0, 10);
    const curHhmm = Number(String(curr.ts).slice(11, 16).replace(":", ""));
    const first15Live = curHhmm >= 930 ? htfCandles.find((hb) => String(hb.ts).slice(0, 10) === todayK && String(hb.ts).slice(11, 16) === "09:15") : null;
    const oH = first15Live?.h > 0 ? first15Live.h : ind.openRangeHighArr[idx];
    const oL = first15Live?.l > 0 ? first15Live.l : ind.openRangeLowArr[idx];
    const prevBar = candles[Math.max(0, idx - 1)];
    const rawOrbBreakUp = curHhmm >= 930 && oH > 0 && prevBar.c <= oH && curr.c > oH;
    const rawOrbBreakDn = curHhmm >= 930 && oL > 0 && prevBar.c >= oL && curr.c < oL;
    const orbWaitNote = rawOrbBreakUp
      ? `WAIT ORB PULLBACK: Broke above 15m High ${oH.toFixed(1)} — awaiting pullback & 5m positive confirmation`
      : rawOrbBreakDn
        ? `WAIT ORB PULLBACK: Broke below 15m Low ${oL.toFixed(1)} — awaiting pullback & 5m negative confirmation`
        : null;
    return {
      has_trade: false,
      symbol,
      trend: rawOrbBreakUp ? "BULLISH" : rawOrbBreakDn ? "BEARISH" : "CHOPPY",
      regime,
      confidence: orbWaitNote ? "WAIT (ORB PULLBACK)" : "WAIT",
      setup: orbWaitNote ? "15m ORB Break" : "SCANNING",
      action: orbWaitNote || "NO TRADE (AWAITING SETUP)",
      spot: Number(curr.c.toFixed(2)),
      pcr,
      hwBreakdown,
      entry: null,
      sl: null,
      tp1: null,
      tp2: null,
      tp3: null,
      stages: {
        stage1: stage1Text,
        stage2: stage2Text,
        stage3: orbWaitNote || "Waiting for aligned setup + Heavyweight confirmation",
        stage4: orbWaitNote ? "No chasing raw 15m ORB break — tracking option & spot retest" : "Standing by — preserving capital",
      },
      reason: orbWaitNote || "",
    };
  }

  const trend = chosen.dir;
  const sideRule = regRule ? resolveRuleForDirection(regRule, trend) : null;
  const sideCfg = sideRule ? { ...effCfg, ...sideRule } : effCfg;
  const optType = trend === "BULLISH" ? "CE" : "PE";
  const atmIndex = ocRows.findIndex((r) => r.tag === "ATM" || r.ce_tag === "ATM" || r.pe_tag === "ATM");
  let chosenRow = selectDynamicAtmOtmRow(ocRows, optType, optCandlesByKey, sideCfg);

  let optMetrics = extractOptionContractMetrics(chosenRow, optType);
  const minDelta = sideCfg.minDelta ?? 0.22;
  const maxSpread = sideCfg.maxSpreadPct ?? 0.025;

  // Fallback to ATM strike if chosen OTM strike has weak Delta or wide illiquid spread
  if ((optMetrics.optDelta < minDelta || optMetrics.spreadPct > maxSpread) && atmIndex >= 0 && ocRows[atmIndex]) {
    chosenRow = ocRows[atmIndex];
    optMetrics = extractOptionContractMetrics(chosenRow, optType);
  }

  const { strike, ltp, optDelta, optTheta, optIv, optBid, optAsk, spreadPct, instrumentKey: optionInstrumentKey } = optMetrics;
  const pcrVal = pcr;

  if (spreadPct > maxSpread * 1.5 || optDelta < minDelta) {
    return {
      has_trade: false,
      symbol,
      trend,
      regime,
      score: chosen.score,
      confidence: "WAIT (GREEKS / SPREAD)",
      setup: chosen.name,
      action: `SKIPPED ILLIQUID: ${symbol} ${strike} ${optType} (Δ ${optDelta.toFixed(2)}, Spread ${(spreadPct * 100).toFixed(2)}%)`,
      strike,
      option_type: optType,
      option_instrument_key: optionInstrumentKey,
      liveLtp: ltp != null ? Number(ltp) : null,
      hwBreakdown,
      entry: null,
      sl: null,
      tp1: null,
      tp2: null,
      tp3: null,
      pcr: pcrVal,
      stages: {
        stage1: stage1Text,
        stage2: stage2Text,
        stage3: `Blocked: Δ ${optDelta.toFixed(2)} < ${minDelta} or Spread ${(spreadPct * 100).toFixed(2)}% > ${(maxSpread * 150).toFixed(1)}%`,
        stage4: "Protecting capital — avoiding illiquid/low-delta strike",
      },
      reason: `Blocked wide spread (${(spreadPct * 100).toFixed(2)}%) or low Delta (${optDelta.toFixed(2)})`,
    };
  }

  const oiAligned =
    trend === "BULLISH"
      ? totalPeChg > totalCeChg || (pcrVal !== null && pcrVal >= (cfg.pcrBullMin ?? 1.0))
      : totalCeChg > totalPeChg || (pcrVal !== null && pcrVal <= (cfg.pcrBearMax ?? 0.85));

  const learned = getLearnedStat(symbol, chosen.name, cfgHash);
  const liveBehavEdge = getSetupLiveEdge(symbol, chosen.name);
  const adjScore = Math.max(0, chosen.score + (liveBehavEdge.scoreDelta || 0));
  const aiBoost = (learned && learned.netR > 0 && learned.winRate >= 45) || (liveBehavEdge.scoreDelta > 0);
  const confidence = oiAligned && aiBoost ? `HIGH (SCORE ${adjScore}/19 · AI v${cfg.version})` : oiAligned || aiBoost ? `HIGH (SCORE ${adjScore}/19)` : `MEDIUM (SCORE ${adjScore}/19)`;
  const aiNote = learned ? ` · AI: ${learned.winRate}% Win (${learned.netR >= 0 ? `+${learned.netR}R` : `${learned.netR}R`})` : "";
  const behavNote = liveBehavEdge.tag ? ` · ${liveBehavEdge.tag}` : "";
  const orbNote = chosen.orb15Detail ? ` · ${chosen.orb15Detail}` : "";
  const reason = `Setup: ${chosen.name} (${regime})${orbNote} · Score ${adjScore}/19 · Spot ${curr.c.toFixed(2)} vs VWAP ${chosen.vwap.toFixed(2)} · PCR ${pcrVal ?? "--"}${aiNote}${behavNote}`;

  if (!ltp || Number(ltp) <= 0) {
    return {
      has_trade: false,
      symbol,
      trend,
      regime,
      confidence,
      setup: chosen.name,
      action: `${chosen.name} (${trend}) — Awaiting live ${optType} premium`,
      strike,
      option_type: optType,
      option_instrument_key: optionInstrumentKey,
      liveLtp: ltp != null ? Number(ltp) : null,
      hwBreakdown,
      entry: null,
      sl: null,
      tp1: null,
      tp2: null,
      tp3: null,
      stages: {
        stage1: stage1Text,
        stage2: stage2Text,
        stage3: `Awaiting live ${strike} ${optType} quote`,
        stage4: "Standing by",
      },
      reason,
    };
  }

  const entry = Number(Number(ltp).toFixed(2));
  const optList = optCandlesByKey[`${strike}|${optType}`] || [];
  const sideEdge = playbook?.indexOptionMatrix?.[`${symbol}|${optType}`] || null;
  const hasExplicitSide = Boolean(sideRule && sideRule !== regRule);
  const sideEffCfg = !hasExplicitSide && sideEdge
    ? {
        ...sideCfg,
        preferOptPullback: sideCfg.preferOptPullback || (sideEdge.bestEntryMode === "OPT_PULL_FILL"),
        requireOptEma8: sideCfg.requireOptEma8 || (sideEdge.bestOptAlign !== "OPT_LT_E8_REV" && sideEdge.bestOptAlign !== "ANY"),
      }
    : sideCfg;
  const optClosedIdx = getClosedOptionBarIdx(optList, curr.ts);
  const optStruct = analyzeOptionChartStructure(optList, null, optClosedIdx >= 0 ? optClosedIdx : -1, entry, sideEffCfg, chosen.entryType);
  const optAtr = optStruct.optAtr;
  const optEma20 = optStruct.optEma20;
  const optVolOk = optStruct.aboveVwap && optStruct.volRatio >= (sideEffCfg.volMult || 1.0);
  const optVwapNote = optStruct.aboveVwap ? "Opt>VWAP" : "Opt<VWAP";
  const signalOptClose = optStruct.signalClose || entry;

  const optSigBar = optClosedIdx >= 0 ? optList[optClosedIdx] : (optList.length ? optList[optList.length - 1] : null);
  const flowCheck = checkOptionFlowGenes(optSigBar, optStruct, sideEffCfg, chosen.name);
  if (!flowCheck.ok) {
    return {
      has_trade: false,
      symbol,
      trend,
      regime,
      score: chosen.score,
      confidence: "WAIT (OPT FLOW FILTER)",
      setup: chosen.name,
      action: `FILTERED BY RULE: ${symbol} ${strike} ${optType} (${flowCheck.reason})`,
      strike,
      option_type: optType,
      option_instrument_key: optionInstrumentKey,
      liveLtp: entry,
      hwBreakdown,
      entry: null,
      sl: null,
      tp1: null,
      tp2: null,
      tp3: null,
      pcr: pcrVal,
      stages: {
        stage1: stage1Text,
        stage2: stage2Text,
        stage3: `Blocked by Evolved Rule Filter: ${flowCheck.reason}`,
        stage4: "Standing by for stronger option buyer flow",
      },
      reason: `Evolved Playbook Filter blocked entry: ${flowCheck.reason}`,
    };
  }

  // Multi-factor Fake-Move / Bull-Bear Trap Validator (rejects manipulated spikes & OI traps)
  const trap = assessFakeMoveTrap(curr, ind.atr14[idx] || 1, trend, optList, optStruct, ocRows, optType, spreadPct, constIntel);
  if (trap.isFakeTrap) {
    return {
      has_trade: false,
      symbol,
      trend,
      regime,
      score: chosen.score,
      confidence: `WAIT (FAKE TRAP ${trap.trapScore}%)`,
      setup: chosen.name,
      action: `SKIPPED FAKE MOVE TRAP: ${symbol} ${strike} ${optType} (Trap ${trap.trapScore}% · ${trap.trapReasons[0] || "Divergence"})`,
      strike,
      option_type: optType,
      option_instrument_key: optionInstrumentKey,
      liveLtp: entry,
      hwBreakdown,
      fakeMoveRisk: trap.trapScore,
      entry: null,
      sl: null,
      tp1: null,
      tp2: null,
      tp3: null,
      pcr: pcrVal,
      stages: {
        stage1: stage1Text,
        stage2: stage2Text,
        stage3: `Blocked Fake Move (${trap.trapScore}%): ${trap.trapReasons.join(" · ")}`,
        stage4: "Trap shield active — avoiding false breakout/shakeout",
      },
      reason: `Blocked Fake Move Trap (${trap.trapScore}%): ${trap.trapReasons.join(" · ")}`,
    };
  }

  const isPendingPlan = optStruct.entryMode === "WAIT_PULLBACK" || optStruct.entryMode === "WAIT_RETEST";
  const isImmediate = !isPendingPlan;
  // Tight CMP entry window ceiling (max +5% or +0.55*ATR above signal close — prevents stale chasing)
  const cmpSlipCap = Math.min(signalOptClose * 0.05, Math.max(optAtr * 0.55, 2.0));
  const cmpMaxCap = roundTick(signalOptClose + cmpSlipCap);

  // Human Brain Anti-Chase Check: applies to ALL immediate modes as well as stretched structures
  const priceRanAway = optStruct.tooExtended || (isImmediate && entry > cmpMaxCap);
  if (priceRanAway) {
    return {
      has_trade: false,
      symbol,
      trend,
      regime,
      score: chosen.score,
      confidence: "WAIT (MISSED / RAN AWAY)",
      setup: chosen.name,
      action: `SKIPPED CHASE: ${symbol} ${strike} ${optType} (CMP ₹${entry} > Window Max ₹${cmpMaxCap})`,
      strike,
      option_type: optType,
      option_instrument_key: optionInstrumentKey,
      liveLtp: entry,
      candleTime: curr.ts,
      hwBreakdown,
      entry: null,
      sl: null,
      tp1: null,
      tp2: null,
      tp3: null,
      pcr: pcrVal,
      stages: {
        stage1: stage1Text,
        stage2: stage2Text,
        stage3: `Entry Window Closed: CMP ₹${entry} moved past max ₹${cmpMaxCap}`,
        stage4: "Missed window — protecting capital and waiting for pullback or next trade",
      },
      reason: `Option CMP ₹${entry} exceeded valid CMP window (max ₹${cmpMaxCap}) — waiting for pullback or next trade`,
    };
  }

  // Option Chain OI Walls (Highest PE OI = Support Wall, Highest CE OI = Resistance Wall)
  let maxPeRow = null;
  let maxCeRow = null;
  for (const r of ocRows) {
    if (!maxPeRow || Number(r.pe_oi || 0) > Number(maxPeRow.pe_oi || 0)) maxPeRow = r;
    if (!maxCeRow || Number(r.ce_oi || 0) > Number(maxCeRow.ce_oi || 0)) maxCeRow = r;
  }
  const oiWallNote = maxPeRow && maxCeRow ? ` · OI Sup ${maxPeRow.strike} / Res ${maxCeRow.strike}` : "";

  const plannedEntry = isPendingPlan ? optStruct.plannedEntry : entry;
  const pairObj = (cfg.pairs || []).find((p) => p.symbol === symbol);
  const pairLotSize = pairObj?.lotSize || 1;
  const pairStep = pairObj?.step || 50;
  let risk = Math.max(optAtr * (sideEffCfg.slAtrMult || effCfg.slAtrMult || 1.5), plannedEntry * (effCfg.minRiskFloorPct ?? 0.02));
  const maxRiskCapRs = Number(sideEffCfg.maxRiskPerTradeRs || effCfg.maxRiskPerTradeRs || 3000);
  const maxStopCapPct = Number(sideEffCfg.maxStopPct || effCfg.maxStopPct || 0.15);
  if (risk * pairLotSize > maxRiskCapRs) risk = maxRiskCapRs / pairLotSize;
  if (risk / plannedEntry > maxStopCapPct) risk = plannedEntry * maxStopCapPct;
  const sl = roundTick(Math.max(0.5, plannedEntry - risk));
  const effRisk = Math.max(plannedEntry - sl, risk * 0.6);
  const rr = chosen.tier === 2 ? Math.min(sideEffCfg.rrTarget || effCfg.rrTarget || 3.0, 3.0) : sideEffCfg.rrTarget || effCfg.rrTarget || 3.0;

  const entryWindowLow = isPendingPlan
    ? optStruct.entryZoneLow
    : roundTick(Math.max(sl + 0.5, Math.min(entry, optStruct.entryZoneLow || entry * 0.98)));
  const entryWindowHigh = isPendingPlan
    ? optStruct.entryZoneHigh
    : roundTick(Math.max(entry, cmpMaxCap));
  const invalidAbovePrice = isPendingPlan
    ? roundTick(plannedEntry + Math.max(effRisk * 1.35, plannedEntry * 0.08))
    : entryWindowHigh;

  const pbRank =
    (playbook.leaderboard || []).find(
      (r) => r.symbol === symbol && r.regime === regime && r.setup === chosen.name
    ) ||
    (playbook.leaderboard || []).find((r) => r.symbol === symbol && r.setup === chosen.name) ||
    null;

  // Live L2 Depth + 5m/1m Footprint Institutional Order-Flow Gate & Pre-Move Confluence Boost
  // (No-op during historical backtests where macroContext.orderFlowIntel is absent.)
  const ofIntel = macroContext?.orderFlowIntel?.[symbol] || null;
  let orderFlowConfirmed = false;
  let orderFlowBoost = 0;
  let orderFlowNote = "";
  if (ofIntel) {
    const isCE = optType === "CE";
    const ofScore = Number(ofIntel.netScore ?? 0);
    const futWall = ofIntel.futDepth?.wallEvent?.type || "";
    const futFp5 = ofIntel.futFootprint5m || null;
    const genContract = String(ofIntel.optContract || "");
    const genSide = /\bPE\b/i.test(genContract) ? "PE" : /\bCE\b/i.test(genContract) ? "CE" : null;
    const canUseGeneric = !genSide || genSide === optType;
    const optFp5 = isCE
      ? (ofIntel.ceFootprint5m || (canUseGeneric ? ofIntel.optFootprint5m : null))
      : (ofIntel.peFootprint5m || (canUseGeneric ? ofIntel.optFootprint5m : null));
    const optDp = isCE
      ? (ofIntel.ceDepth || (canUseGeneric ? ofIntel.optDepth : null))
      : (ofIntel.peDepth || (canUseGeneric ? ofIntel.optDepth : null));
    const strongOppose = isCE
      ? (ofScore <= -38 || futWall === "BID_WALL_EATEN_BREAKDOWN" || (futFp5?.signalBias === "BEARISH" && optDp?.bookBias === "HEAVY_SELLERS"))
      : (ofScore >= 38 || futWall === "ASK_WALL_EATEN_BREAKOUT" || (futFp5?.signalBias === "BULLISH" && optDp?.bookBias === "HEAVY_SELLERS"));
    if (strongOppose) {
      const oppWhy = futWall && ((isCE && futWall.includes("BID_WALL")) || (!isCE && futWall.includes("ASK_WALL")))
        ? futWall
        : `${ofIntel.verdict} (${ofScore >= 0 ? "+" : ""}${ofScore}) · ${futFp5?.pattern || optDp?.bookBias || "OPPOSING_FLOW"}`;
      return {
        has_trade: false,
        symbol,
        trend,
        regime,
        score: adjScore,
        confidence: "WAIT (ORDERFLOW OPPOSES)",
        setup: chosen.name,
        action: `BLOCKED BY L2/5m FLOW: ${symbol} ${strike} ${optType} (${oppWhy})`,
        strike,
        option_type: optType,
        option_instrument_key: optionInstrumentKey,
        liveLtp: entry,
        candleTime: curr.ts,
        hwBreakdown,
        fakeMoveRisk: Math.max(trap.trapScore, 65),
        orderFlowIntel: ofIntel,
        entry: null,
        sl: null,
        tp1: null,
        tp2: null,
        tp3: null,
        pcr: pcrVal,
        stages: {
          stage1: stage1Text,
          stage2: stage2Text,
          stage3: `Blocked by Institutional L2/5m Flow: ${oppWhy}`,
          stage4: "Avoiding fake breakout against smart-money order flow",
        },
        reason: `L2/5m Order Flow opposes ${optType}: ${oppWhy}`,
      };
    }

    const alignsFut = isCE
      ? (ofScore >= 24 || futWall === "ASK_WALL_EATEN_BREAKOUT" || futFp5?.signalBias === "BULLISH")
      : (ofScore <= -24 || futWall === "BID_WALL_EATEN_BREAKDOWN" || futFp5?.signalBias === "BEARISH");
    if (alignsFut) {
      orderFlowConfirmed = true;
      orderFlowBoost += 2;
      if (optFp5?.signalBias === "BULLISH") orderFlowBoost += 1;
      orderFlowNote = ` · OF✓ ${ofIntel.verdict} (${ofScore >= 0 ? "+" : ""}${ofScore})`;
    }
  }
  const finalScore = Math.max(0, Math.min(19, adjScore + orderFlowBoost));
  const finalConfidence = finalScore !== adjScore
    ? confidence.replace(`SCORE ${adjScore}/19`, `SCORE ${finalScore}/19`)
    : confidence;
  const finalBaseReason = finalScore !== adjScore
    ? reason.replace(`Score ${adjScore}/19`, `Score ${finalScore}/19`)
    : reason;

  const entryTag = isPendingPlan
    ? `WAIT PULLBACK ₹${entryWindowLow}–₹${entryWindowHigh} (Plan ₹${plannedEntry})`
    : `CMP WINDOW ₹${entryWindowLow}–₹${entryWindowHigh} @ ₹${entry}`;
  const stage3Text = `${strike} ${optType} · Δ ${optDelta.toFixed(2)} · θ ${optTheta.toFixed(1)} · Buyers ${optStruct.buyerPct}% · ${optStruct.volRatio}xVol · ${entryTag}${orderFlowNote}`;
  const tp1Price = roundTick(plannedEntry + effRisk * rr);
  const optionPricingEdge = calcOptionEdgeMetrics({
    entry: plannedEntry,
    sl,
    tp1: tp1Price,
    lotSize: pairLotSize,
    optDelta,
    optTheta,
    atrSpot: ind.atr14[idx] || 1,
    spot: curr.c,
    strike,
    step: pairStep,
    optType,
    slippagePct: cfg.slippagePct ?? 0.0025,
    brokeragePerTrade: cfg.brokeragePerTrade ?? 40,
    candleTs: curr.ts,
  });
  const mindDecision = evaluateHumanBrainDecision({
    symbol,
    setup: chosen.name,
    regime,
    trend,
    optType,
    spot: curr.c,
    vwap: chosen.vwap,
    ema20: ind.ema20[idx] || curr.c,
    entry: plannedEntry,
    sl,
    tp1: tp1Price,
    effRisk,
    lotSize: pairLotSize,
    optDelta,
    optTheta,
    spreadPct,
    optStruct,
    trap,
    ocRows,
    constIntel,
    macroContext,
    cfg: sideEffCfg,
    score: finalScore,
    candleTs: curr.ts,
    isPreMove: Boolean(chosen.isPreMove || chosen.name === "Pre-Move Coil"),
  });

  if (mindDecision.verdict !== "ENTER_NOW") {
    const prefix =
      mindDecision.verdict === "SKIP_TRAP"
        ? "SKIPPED FAKE MOVE TRAP"
        : mindDecision.verdict === "SKIP_RISK"
          ? "FILTERED BY RULE"
          : "WAIT (MIND CONVICTION)";
    return {
      has_trade: false,
      symbol,
      trend,
      regime,
      score: adjScore,
      confidence: `WAIT (${mindDecision.verdict} ${mindDecision.conviction}%)`,
      setup: chosen.name,
      action: `${prefix}: ${symbol} ${strike} ${optType} (${mindDecision.conviction}/100 · ${mindDecision.thesis})`,
      strike,
      option_type: optType,
      option_instrument_key: optionInstrumentKey,
      liveLtp: entry,
      candleTime: curr.ts,
      hwBreakdown,
      fakeMoveRisk: trap.trapScore,
      mindDecision,
      entry: null,
      sl: null,
      tp1: null,
      tp2: null,
      tp3: null,
      pcr: pcrVal,
      stages: {
        stage1: stage1Text,
        stage2: stage2Text,
        stage3: `Human-Brain ${mindDecision.verdict} (${mindDecision.conviction}/${mindDecision.requiredConviction}): ${mindDecision.thesis}`,
        stage4: mindDecision.waitFor,
      },
      reason: `${mindDecision.verdict} (${mindDecision.conviction}/100): ${mindDecision.thesis}`,
    };
  }

  const evidence = macroContext?.optionEvidence?.live
    ? validateLiveOptionEvidence({ symbol, optType, strike, instrumentKey: optionInstrumentKey, bid: optBid, ask: optAsk, ltp: entry, spreadPct, volume: optType === "CE" ? chosenRow?.ce_vol : chosenRow?.pe_vol, expiry: macroContext.optionEvidence.expiry, fetchedAt: macroContext.optionEvidence.fetchedAt, entry: plannedEntry, sl, target: tp1Price, lotSize: pairLotSize, maxSpreadPct: maxSpread * 1.5 })
    : { ok: true, status: "BACKTEST_OR_OFFLINE", reasons: [] };
  if (!evidence.ok) {
    return { has_trade: false, symbol, trend, regime, score: finalScore, confidence: "WAIT (OPTION EVIDENCE)", setup: chosen.name, action: `WAIT: ${symbol} ${strike} ${optType} (${evidence.reasons.join("; ")})`, strike, option_type: optType, option_instrument_key: optionInstrumentKey, liveLtp: entry, candleTime: curr.ts, hwBreakdown, optionEvidence: evidence, entry: null, sl: null, tp1: null, tp2: null, tp3: null, pcr: pcrVal, stages: { stage1: stage1Text, stage2: stage2Text, stage3: `Fail-closed option evidence gate: ${evidence.reasons.join("; ")}`, stage4: "Awaiting complete live contract evidence" }, reason: `Option evidence incomplete: ${evidence.reasons.join("; ")}` };
  }

  return {
    has_trade: true,
    isPreMove: Boolean(chosen.isPreMove || chosen.name === "Pre-Move Coil"),
    symbol,
    trend,
    regime,
    tier: chosen.tier,
    score: finalScore,
    orderFlowConfirmed,
    orderFlowVerdict: ofIntel?.verdict || null,
    orderFlowScore: ofIntel?.netScore ?? null,
    orderFlowClues: ofIntel?.clues || [],
    candleTime: curr.ts,
    playbookRank: pbRank
      ? {
          rank: pbRank.rank,
          grade: pbRank.grade,
          profitFactor: pbRank.profitFactor,
          winRate: pbRank.winRate,
          rankScore: pbRank.rankScore,
          profitableDaysPct: pbRank.profitableDaysPct,
          ruleLabel: regRule?.label || chosen.name,
        }
      : null,
    fakeMoveRisk: trap.trapScore,
    mindDecision,
    entryType: isPendingPlan ? optStruct.entryMode : "CMP",
    entryMode: optStruct.entryMode,
    confidence: `${finalConfidence} · MIND ${mindDecision.conviction}%${optVolOk ? " · VOL✓" : ""}${orderFlowConfirmed ? " · L2/5m✓" : ""}`,
    setup: chosen.name,
    action: isPendingPlan
      ? `PLAN ${symbol} ${strike} ${optType} (${optStruct.structureTag} · Target ₹${plannedEntry} in ₹${entryWindowLow}–₹${entryWindowHigh})`
      : `BUY ${symbol} ${strike} ${optType} (${chosen.name} · CMP ₹${entry} · Window ₹${entryWindowLow}–₹${entryWindowHigh})`,
    strike,
    option_type: optType,
    option_instrument_key: optionInstrumentKey,
    entry: plannedEntry,
    liveLtp: entry,
    entryZoneLow: entryWindowLow,
    entryZoneHigh: entryWindowHigh,
    invalidAbovePrice,
    optSupport: optStruct.optSupport,
    optResistance: optStruct.optResistance,
    flippedSupport: optStruct.flippedSupport,
    buyerPct: optStruct.buyerPct,
    volRatio: optStruct.volRatio,
    structureNote: optStruct.structureNote,
    greeks: { delta: Number(optDelta.toFixed(2)), theta: Number(optTheta.toFixed(1)), iv: Number(optIv.toFixed(1)), bid: optBid, ask: optAsk, spreadPct: Number((spreadPct * 100).toFixed(2)) },
    optionPricingEdge,
    optionEvidence: evidence,
    hwBreakdown,
    optAtr: Number(optAtr.toFixed(2)),
    optEma20: Number(optEma20.toFixed(2)),
    risk: Number(effRisk.toFixed(2)),
    sl,
    tp1: tp1Price,
    tp2: roundTick(plannedEntry + effRisk * (rr + 0.5)),
    tp3: roundTick(plannedEntry + effRisk * (rr + 1.0)),
    pcr: pcrVal,
    stages: {
      stage1: stage1Text,
      stage2: `${stage2Text} · ${optStruct.structureNote}${oiWallNote}`,
      stage3: `${stage3Text} · Mind ${mindDecision.conviction}/100 (Risk ₹${mindDecision.lotRiskRs})`,
      stage4: isPendingPlan
        ? `Agent watching live ticks for ₹${optStruct.entryZoneLow}–₹${optStruct.entryZoneHigh} trigger`
        : `Ready · Invalidation: ${mindDecision.invalidation}`,
    },
    reason: `${finalBaseReason}${orderFlowNote} · Net R:R ${optionPricingEdge.netRrRatio} (Fees ₹${optionPricingEdge.chargesTpRs}${optionPricingEdge.hedgeHint ? ` · ${optionPricingEdge.hedgeHint}` : ""}) · Mind ${mindDecision.conviction}/100 · ${optVwapNote}`,
  };
}

/**
 * Evaluate evolved option-flow gene filters identically across live signals and historical backtesting.
 */
export function checkOptionFlowGenes(optBar, optStruct, effCfg = {}, setupName = "") {
  if (effCfg.requireOptGreenBar && optBar && optBar.c <= optBar.o) {
    return { ok: false, reason: "Opt bar not green" };
  }
  if (optStruct?.hasStructure) {
    if (effCfg.requireOptEma8 && optStruct.aboveOptEma8 === false) {
      return { ok: false, reason: `Opt ₹${optStruct.signalClose} < EMA8 ₹${optStruct.optEma8}` };
    }
    if (setupName === "15m ORB Break") {
      const orbMinBuy = effCfg.minOptBuyerPct ?? 52;
      const orbMinVol = effCfg.minOptVolRatio ?? 1.0;
      const orbReqVwap = effCfg.requireOptAboveVwap ?? true;
      if ((optStruct.buyerPct ?? 50) < orbMinBuy) {
        return { ok: false, reason: `ORB Opt Buyers ${optStruct.buyerPct}% < ${orbMinBuy}%` };
      }
      if ((optStruct.volRatio ?? 1) < orbMinVol) {
        return { ok: false, reason: `ORB OptVol ${optStruct.volRatio}x < ${orbMinVol}x` };
      }
      if (orbReqVwap && !optStruct.aboveVwap) {
        return { ok: false, reason: "ORB Opt below VWAP" };
      }
      if (effCfg.requireOptEma8 && !optStruct.optOrbBreak && optStruct.aboveOptEma8 === false) {
        return { ok: false, reason: `Opt < ORB ₹${optStruct.optOrbHigh} & VWAP` };
      }
    }
    if ((effCfg.minOptBuyerPct || 0) > 0 && (optStruct.buyerPct ?? 50) < effCfg.minOptBuyerPct) {
      return { ok: false, reason: `Buyers ${optStruct.buyerPct}% < ${effCfg.minOptBuyerPct}%` };
    }
    if ((effCfg.minOptVolRatio || 0) > 0 && (optStruct.volRatio ?? 1) < effCfg.minOptVolRatio) {
      return { ok: false, reason: `OptVol ${optStruct.volRatio}x < ${effCfg.minOptVolRatio}x` };
    }
    if (effCfg.requireOptAboveVwap && !optStruct.aboveVwap) {
      return { ok: false, reason: "Option below VWAP" };
    }
    if (effCfg.requireOptAboveEma20 && optStruct.optEma20 > 0 && (optStruct.signalClose ?? 0) < optStruct.optEma20) {
      return { ok: false, reason: `Opt ₹${optStruct.signalClose} < EMA20 ₹${optStruct.optEma20}` };
    }
    if (effCfg.requireOptOrbBreak && !(optStruct.optOrbBreak && optStruct.aboveOptEma8)) {
      return { ok: false, reason: `Opt not above ORB ₹${optStruct.optOrbHigh} + EMA8` };
    }
  }
  return { ok: true, reason: "" };
}

/**
 * Multi-factor Fake-Move / Trap Validator (0-100 risk score).
 * Catches thin-volume spikes, constituent divergence, exhaustion wicks, and OI wall traps.
 */
export function assessFakeMoveTrap(spotCandle, spotAtr, setupDir, optList = [], optStruct = {}, ocRows = [], optType = "CE", spreadPct = 0, constIntel = null) {
  let trapScore = 0;
  const trapReasons = [];

  if (constIntel && constIntel.totalStocks >= 5) {
    const wChg = Number(constIntel.weightedChangePct || 0);
    const fmb = constIntel.futureMoveBias || "";
    if (setupDir === "BULLISH" && (wChg < -0.1 || fmb === "BEAR_DIVERGENCE_TRAP")) {
      trapScore += 30;
      trapReasons.push(`Constituents negative (${wChg}% wtd)`);
    } else if (setupDir === "BEARISH" && (wChg > 0.1 || fmb === "BULL_DIVERGENCE_TRAP")) {
      trapScore += 30;
      trapReasons.push(`Constituents positive (+${wChg}% wtd)`);
    }
  }

  if (optList.length >= 8 && optStruct) {
    const volRatio = Number(optStruct.volRatio ?? 1);
    const buyerPct = Number(optStruct.buyerPct ?? 50);
    if (volRatio < 0.75 || buyerPct <= 42) {
      trapScore += 25;
      trapReasons.push(`Weak opt flow (${buyerPct}% Buy, ${volRatio}x Vol)`);
    }
    const lastOpt = optList[optList.length - 1];
    if (lastOpt) {
      const optSp = Math.max(lastOpt.h - lastOpt.l, 0.05);
      const optUpWick = lastOpt.h - Math.max(lastOpt.o, lastOpt.c);
      if (optUpWick / optSp > 0.48) {
        trapScore += 20;
        trapReasons.push("Upper wick supply on option");
      }
    }
  }

  if (spotCandle) {
    const sp = Math.max(spotCandle.h - spotCandle.l, 0.05);
    const oppWick =
      setupDir === "BULLISH"
        ? spotCandle.h - Math.max(spotCandle.o, spotCandle.c)
        : Math.min(spotCandle.o, spotCandle.c) - spotCandle.l;
    if (oppWick / sp > 0.45 && Math.abs(spotCandle.c - spotCandle.o) < (spotAtr || 1) * 0.9) {
      trapScore += 20;
      trapReasons.push("Index rejection wick trap");
    }
  }

  if (ocRows.length && spotCandle) {
    let maxCe = null;
    let maxPe = null;
    let ceChgSum = 0;
    let peChgSum = 0;
    for (const r of ocRows) {
      ceChgSum += Number(r.ce_chg_oi || 0);
      peChgSum += Number(r.pe_chg_oi || 0);
      if (!maxCe || Number(r.ce_oi || 0) > Number(maxCe.ce_oi || 0)) maxCe = r;
      if (!maxPe || Number(r.pe_oi || 0) > Number(maxPe.pe_oi || 0)) maxPe = r;
    }
    if (optType === "CE" && maxCe && ceChgSum > peChgSum * 1.4 && spotCandle.c >= maxCe.strike * 0.997 && spotCandle.c <= maxCe.strike * 1.002) {
      trapScore += 20;
      trapReasons.push(`Heavy Call OI wall @ ${maxCe.strike}`);
    } else if (optType === "PE" && maxPe && peChgSum > ceChgSum * 1.4 && spotCandle.c <= maxPe.strike * 1.003 && spotCandle.c >= maxPe.strike * 0.998) {
      trapScore += 20;
      trapReasons.push(`Heavy Put OI support @ ${maxPe.strike}`);
    }
  }

  if (spreadPct > 0.018) {
    trapScore += 15;
    trapReasons.push(`Wide spread ${(spreadPct * 100).toFixed(2)}%`);
  }

  return {
    isFakeTrap: trapScore >= 50,
    trapScore: Math.min(100, trapScore),
    trapReasons,
  };
}

/**
 * Separate a FAKE SELLING SHAKEOUT DIP from REAL STRUCTURAL SELLING PRESSURE during an open option trade.
 */
export function classifyOptionSellingPressure({
  optBar,
  optEma20 = 0,
  optVwap = 0,
  optVolEma = 1,
  optSupport = 0,
  spotCurr = null,
  spotEma20 = null,
  spotVwap = null,
  constituentIntel = null,
  optionType = "CE",
}) {
  if (!optBar) {
    return { isRealDump: false, isFalseDip: false, sellScore: 0, buyerPct: 50, volRatio: 1, reasons: [] };
  }
  const sp = Math.max(optBar.h - optBar.l, 0.05);
  const buyerPct = Math.round(Math.max(0, Math.min(1, 0.5 + ((optBar.c - (optBar.h + optBar.l) * 0.5) / sp) * 0.5)) * 100);
  const volRatio = optVolEma > 0 && optBar.v > 0 ? Number((optBar.v / optVolEma).toFixed(2)) : 1.0;

  let sellScore = 0;
  const reasons = [];

  if (buyerPct <= 35 && optEma20 > 0 && optBar.c < optEma20) {
    sellScore += 30;
    reasons.push(`Opt<EMA20 & ${100 - buyerPct}% Sellers`);
  }
  if (volRatio >= 1.2 && optBar.c < optBar.o) {
    sellScore += 25;
    reasons.push(`High Sell Vol (${volRatio}x)`);
  }
  if (spotCurr && spotEma20 != null && spotVwap != null) {
    const spotBroken =
      optionType === "CE"
        ? spotCurr.c < spotEma20 && spotCurr.c < spotVwap
        : spotCurr.c > spotEma20 && spotCurr.c > spotVwap;
    if (spotBroken) {
      sellScore += 25;
      reasons.push("Spot broke EMA20+VWAP");
    }
  }
  if (constituentIntel?.totalStocks >= 5) {
    const wChg = Number(constituentIntel.weightedChangePct || 0);
    const constDump = optionType === "CE" ? wChg <= -0.1 : wChg >= 0.1;
    if (constDump) {
      sellScore += 20;
      reasons.push(`Constituents against (${wChg}%)`);
    }
  }

  const isWeakDip = buyerPct <= 40 || optBar.l < optEma20;
  const isFalseDip = isWeakDip && sellScore < 55 && (volRatio < 1.15 || (optSupport > 0 && optBar.c >= optSupport));

  return {
    isRealDump: sellScore >= 55,
    isFalseDip,
    sellScore,
    buyerPct,
    volRatio,
    reasons,
  };
}
