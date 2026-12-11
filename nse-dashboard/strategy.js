import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const STRATEGY_CONFIG_FILE = path.join(__dirname, "strategy_config.json");

export const DEFAULT_STRATEGY_CONFIG = {
  version: 1,
  pairs: [
    { symbol: "NIFTY", name: "NIFTY 50", exchange: "NSE", instrument_key: "NSE_INDEX|Nifty 50", yahoo_symbol: "^NSEI", step: 50, lotSize: 65 },
    { symbol: "BANKNIFTY", name: "BANK NIFTY", exchange: "NSE", instrument_key: "NSE_INDEX|Nifty Bank", yahoo_symbol: "^NSEBANK", step: 100, lotSize: 35 },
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
  minDelta: 0.40,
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
  cooldownBars: 8,
  maxTradesPerDay: 5,
  useKillzones: true,
  useHtfConfluence: true,
  strikeMode: "ATM",
  slippagePct: 0.002,
  brokeragePerTrade: 40,
  allowedSetups: ["SFP Sweep", "Trend Pullback", "OTE Retrace", "FVG / IFVG", "BOS Break", "Judas Swing"],
  updatedAt: null,
};

export function loadStrategyConfig() {
  try {
    if (fs.existsSync(STRATEGY_CONFIG_FILE)) {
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
      // Enforce Parameter Sanity Constraints (prevent overfitting)
      merged.slAtrMult = Math.max(1.0, Math.min(2.0, Number(merged.slAtrMult || 1.5)));
      merged.beTriggerR = Math.max(1.0, Math.min(1.5, Number(merged.beTriggerR || 1.3)));
      merged.trailStepR = Math.max(merged.beTriggerR + 0.4, Math.min(2.8, Number(merged.trailStepR || 2.0)));
      merged.rrTarget = Math.max(2.5, Math.min(4.5, Number(merged.rrTarget || 3.5)));
      return merged;
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_STRATEGY_CONFIG };
}

export function saveStrategyConfig(cfg) {
  try {
    fs.writeFileSync(STRATEGY_CONFIG_FILE, JSON.stringify(cfg, null, 2), "utf8");
  } catch {
    // ignore
  }
}

export function getConfigHash(cfg) {
  const { updatedAt, version, ...core } = cfg;
  return JSON.stringify(core);
}

function getLearnedStat(symbol, setupName, cfgHash) {
  try {
    const p = path.join(__dirname, "learned_patterns.json");
    if (!fs.existsSync(p)) return null;
    const data = JSON.parse(fs.readFileSync(p, "utf8"));
    // Ignore stale learned stats if config/pairs changed
    if (cfgHash && data.configHash && data.configHash !== cfgHash) return null;
    return (data.patterns || []).find((x) => x.symbol === symbol && x.setup === setupName) || null;
  } catch {
    return null;
  }
}

export async function fetchIntradayCandles(yahooSym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=5m&range=5d`;
  const r = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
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
      candles.push({ ts: new Date(ts[i] * 1000).toISOString(), o, h, l, c, v });
    }
  }
  return candles;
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
  const ema20 = computeEmaSeries(closes, 20);
  const ema50 = computeEmaSeries(closes, 50);
  const ema200 = computeEmaSeries(closes, 200);
  const volEma20 = computeEmaSeries(vols, 20);

  const atr14 = new Array(candles.length).fill(0);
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

  return {
    ema20,
    ema50,
    ema200,
    volEma20,
    atr14,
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
  };
}

/**
 * Institutional SMC + Order Flow + HTF signal detector at candle index `idx`.
 */
export function detectInstitutionalSignals(candles, ind, idx, cfg = DEFAULT_STRATEGY_CONFIG, htfList = []) {
  if (idx < 30) return [];
  const curr = candles[idx];
  const prev = candles[idx - 1];
  const atr = Math.max(ind.atr14[idx], 0.5);
  const spread = Math.max(curr.h - curr.l, 0.05);
  const body = Math.abs(curr.c - curr.o);
  const upperWick = curr.h - Math.max(curr.o, curr.c);
  const lowerWick = Math.min(curr.o, curr.c) - curr.l;

  const ema20 = ind.ema20[idx];
  const ema50 = ind.ema50[idx];
  const ema200 = ind.ema200[idx];
  const vwap = ind.vwapArr[idx];
  const delta = ind.barDeltaArr[idx];
  const cvd = ind.cvdArr[idx];
  const prevCvd = ind.cvdArr[idx - 1];

  const hhmm = Number(String(curr.ts).slice(11, 16).replace(":", ""));
  if (hhmm < 915 || hhmm >= 1515) return [];
  const kzStart = cfg.killzoneStart ?? 920;
  const kzEnd = cfg.killzoneEnd ?? 1145;
  const aftStart = cfg.afternoonStart ?? 1315;
  const aftEnd = cfg.afternoonEnd ?? 1515;
  const isMiddayChop = cfg.useKillzones && hhmm > kzEnd && hhmm < aftStart;
  const inKillzone = !cfg.useKillzones || (hhmm >= kzStart && hhmm <= kzEnd) || (hhmm >= aftStart && hhmm <= aftEnd);
  if (!inKillzone) return [];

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
      if (htfList[k].ts <= curr.ts) {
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

  let bullScore = 0;
  if (bullShift) bullScore += 2;
  if (sweepLow) bullScore += 2;
  if (sfpBull) bullScore += 2;
  if (bullPullback) bullScore += 2;
  if (bullAbsorb) bullScore += 2;
  if (bullOte) bullScore += 2;
  if (bullCvdDiv) bullScore += 2;
  if (judasBull) bullScore += 2;
  if (curr.c <= vwap || (curr.l <= vwap && curr.c > vwap)) bullScore += 1;
  if (bullFvgRetest) bullScore += 1;
  if (isDisplacement && curr.c > curr.o) bullScore += 1;
  if (delta > 0) bullScore += 1;
  if (atKeyBullSR) bullScore += 3;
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
  if (curr.c >= vwap || (curr.h >= vwap && curr.c < vwap)) bearScore += 1;
  if (bearFvgRetest) bearScore += 1;
  if (isDisplacement && curr.c < curr.o) bearScore += 1;
  if (delta < 0) bearScore += 1;
  if (atKeyBearSR) bearScore += 3;
  bearScore += htfBonusBear;

  const effMinScore = isMiddayChop ? cfg.minScore + (cfg.middayPenalty ?? 2) : cfg.minScore;
  const sPenalty = cfg.stretchPenalty ?? 2;
  const orderFlowBull = delta > 0 || bullAbsorb || bullCvdDiv;
  const orderFlowBear = delta < 0 || bearAbsorb || bearCvdDiv;
  const allowed = new Set(cfg.allowedSetups || DEFAULT_STRATEGY_CONFIG.allowedSetups);
  const out = [];

  // Two-Tier Threshold: Tier 1 (S/R sweep/rejection at PDH/PDL/15m S/R) uses minScore - 2
  const bullThreshold = atKeyBullSR && (sfpBull || sweepLow) ? Math.max(4, effMinScore - 2) : effMinScore;
  const bearThreshold = atKeyBearSR && (sfpBear || sweepHigh) ? Math.max(4, effMinScore - 2) : effMinScore;

  if (bullScore >= bullThreshold && !extremeLong && orderFlowBull && bullScore > bearScore) {
    let setupName = null;
    if (!stretchedLong && (sfpBull || sweepLow) && allowed.has("SFP Sweep")) setupName = "SFP Sweep";
    else if (!stretchedLong && judasBull && allowed.has("Judas Swing")) setupName = "Judas Swing";
    else if (!stretchedLong && bullPullback && allowed.has("Trend Pullback")) setupName = "Trend Pullback";
    else if (!stretchedLong && bullOte && allowed.has("OTE Retrace")) setupName = "OTE Retrace";
    else if (!stretchedLong && bullFvgRetest && allowed.has("FVG / IFVG")) setupName = "FVG / IFVG";
    else if (bullShift && allowed.has("BOS Break")) setupName = "BOS Break";

    if (setupName) {
      out.push({
        name: setupName,
        tier: atKeyBullSR && (sfpBull || sweepLow) ? 1 : 2,
        entryType: setupName === "BOS Break" ? "LIMIT_RETEST" : "CMP",
        atKeySR: atKeyBullSR,
        dir: "BULLISH",
        score: stretchedLong ? bullScore - sPenalty : bullScore,
        vwap,
        support: nearBullLevels.length ? Math.min(...nearBullLevels) : intLow,
        resistance: nearBearLevels.length ? Math.max(...nearBearLevels) : intHigh,
        rvol: hasVol && ind.volEma20[idx] > 0 ? Number((curr.v / ind.volEma20[idx]).toFixed(2)) : Number((spread / atr).toFixed(2)),
      });
    }
  }

  if (bearScore >= bearThreshold && !extremeShort && orderFlowBear && bearScore > bullScore) {
    let setupName = null;
    if (!stretchedShort && (sfpBear || sweepHigh) && allowed.has("SFP Sweep")) setupName = "SFP Sweep";
    else if (!stretchedShort && judasBear && allowed.has("Judas Swing")) setupName = "Judas Swing";
    else if (!stretchedShort && bearPullback && allowed.has("Trend Pullback")) setupName = "Trend Pullback";
    else if (!stretchedShort && bearOte && allowed.has("OTE Retrace")) setupName = "OTE Retrace";
    else if (!stretchedShort && bearFvgRetest && allowed.has("FVG / IFVG")) setupName = "FVG / IFVG";
    else if (bearShift && allowed.has("BOS Break")) setupName = "BOS Break";

    if (setupName) {
      out.push({
        name: setupName,
        tier: atKeyBearSR && (sfpBear || sweepHigh) ? 1 : 2,
        entryType: setupName === "BOS Break" ? "LIMIT_RETEST" : "CMP",
        atKeySR: atKeyBearSR,
        dir: "BEARISH",
        score: stretchedShort ? bearScore - sPenalty : bearScore,
        vwap,
        support: nearBullLevels.length ? Math.min(...nearBullLevels) : intLow,
        resistance: nearBearLevels.length ? Math.max(...nearBearLevels) : intHigh,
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
  const atr = Math.max(ind.atr14[idx], 0.5);
  const emaSlope = Math.abs(ind.ema20[idx] - ind.ema20[idx - 5]) / atr;
  const hhmm = Number(String(candles[idx].ts).slice(11, 16).replace(":", ""));
  const day = new Date(String(candles[idx].ts).slice(0, 10)).getDay();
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
  const ind = precomputeIndicators(candles);
  const regime = classifyRegime(candles, ind, idx);
  const setups = detectInstitutionalSignals(candles, ind, idx, cfg, htfCandles);

  // Macro Context: India VIX & Heavyweights (SMT)
  const vix = macroContext.indiaVix || null;
  const vixChgPct = Number(macroContext.vixChangePct ?? 0);
  const heavyweights = macroContext.heavyweights || {};
  const hwKeys = symbol === "BANKNIFTY" ? ["HDFCBANK", "ICICIBANK"] : ["RELIANCE", "HDFCBANK", "ICICIBANK", "INFY"];
  let hwBullCount = 0;
  let hwBearCount = 0;
  const hwBreakdown = [];
  for (const hk of hwKeys) {
    const h = heavyweights[hk];
    if (!h) continue;
    const pct = Number(h.pChange ?? 0);
    if (pct >= 0.05) hwBullCount += 1;
    else if (pct <= -0.05) hwBearCount += 1;
    hwBreakdown.push({ symbol: hk, pChange: Number(pct.toFixed(2)), dir: pct >= 0 ? "BULL" : "BEAR" });
  }

  const stage1Text = `Regime: ${regime} · VIX ${vix ?? "--"} (${vixChgPct >= 0 ? "+" : ""}${vixChgPct.toFixed(2)}%) · FII/DII ${macroContext.fiiDiiBias || "--"}`;

  const validSetups = setups.filter((s) => {
    const st = getLearnedStat(symbol, s.name, cfgHash);
    if (st && st.trades >= (cfg.minBlockTrades ?? 4) && st.netR < (cfg.minBlockNetR ?? -2) && st.winRate < (cfg.minBlockWinRate ?? 30)) return false;
    return true;
  });
  let chosen = validSetups[0] || null;

  // Heavyweight SMT Divergence Filter: reject fake index breakouts when heavyweights disagree
  if (chosen && hwBreakdown.length >= 2) {
    if (chosen.dir === "BULLISH" && hwBearCount > hwBullCount && hwBullCount === 0) {
      chosen = null;
    } else if (chosen && chosen.dir === "BEARISH" && hwBullCount > hwBearCount && hwBearCount === 0) {
      chosen = null;
    }
  }

  const totalCeOi = ocRows.reduce((s, r) => s + Number(r.ce_oi || 0), 0);
  const totalPeOi = ocRows.reduce((s, r) => s + Number(r.pe_oi || 0), 0);
  const totalCeChg = ocRows.reduce((s, r) => s + Number(r.ce_chg_oi || 0), 0);
  const totalPeChg = ocRows.reduce((s, r) => s + Number(r.pe_chg_oi || 0), 0);
  const pcr = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : null;

  const stage2Text = hwBreakdown.length
    ? `Heavyweights: ${hwBreakdown.map((h) => `${h.symbol} ${h.pChange >= 0 ? "✓" : "✗"}(${h.pChange}%)`).join(" ")} · PCR ${pcr ?? "--"}`
    : `PCR ${pcr ?? "--"} · S/R Scan`;

  if (!chosen || !ocRows.length) {
    return {
      has_trade: false,
      symbol,
      trend: "CHOPPY",
      regime,
      confidence: "WAIT",
      setup: "SCANNING",
      action: "NO TRADE (AWAITING SETUP)",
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
        stage3: "Waiting for aligned setup + Heavyweight confirmation",
        stage4: "Standing by — preserving capital",
      },
      reason: "",
    };
  }

  const trend = chosen.dir;
  const optType = trend === "BULLISH" ? "CE" : "PE";
  const atmIndex = ocRows.findIndex((r) => r.tag === "ATM");
  let chosenRow = ocRows[atmIndex >= 0 ? atmIndex : 0];
  if (cfg.strikeMode === "ITM1" && atmIndex > 0 && trend === "BULLISH") {
    chosenRow = ocRows[atmIndex - 1];
  } else if (cfg.strikeMode === "ITM1" && atmIndex >= 0 && atmIndex + 1 < ocRows.length && trend === "BEARISH") {
    chosenRow = ocRows[atmIndex + 1];
  }

  let optMetrics = extractOptionContractMetrics(chosenRow, optType);
  const minDelta = cfg.minDelta ?? 0.4;
  const maxSpread = cfg.maxSpreadPct ?? 0.025;

  // Fallback to ATM strike if selected strike has weak Delta or wide illiquid spread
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
  const aiBoost = learned && learned.netR > 0 && learned.winRate >= 45;
  const confidence = oiAligned && aiBoost ? `HIGH (SCORE ${chosen.score}/19 · AI v${cfg.version})` : oiAligned || aiBoost ? `HIGH (SCORE ${chosen.score}/19)` : `MEDIUM (SCORE ${chosen.score}/19)`;
  const aiNote = learned ? ` · AI: ${learned.winRate}% Win (${learned.netR >= 0 ? `+${learned.netR}R` : `${learned.netR}R`})` : "";
  const reason = `Setup: ${chosen.name} (${regime}) · Score ${chosen.score}/19 · Spot ${curr.c.toFixed(2)} vs VWAP ${chosen.vwap.toFixed(2)} · PCR ${pcrVal ?? "--"}${aiNote}`;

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
  let optAtr = entry * (cfg.minAtrFallbackPct ?? 0.04);
  let optEma20 = entry;
  let optVolOk = true;
  let optVwapNote = "";
  let signalOptClose = entry;
  if (optList.length >= 14) {
    const optInd = precomputeIndicators(optList);
    const oi = optList.length - 1;
    optAtr = optInd.atr14[oi] || optAtr;
    optEma20 = optInd.ema20[oi] || entry;
    const optVwap = optInd.vwapArr[oi] || entry;
    const optVolEma = optInd.volEma20[oi] || 0;
    const optCurr = optList[oi];
    signalOptClose = optCurr.c || entry;
    const aboveVwap = optCurr.c >= optVwap;
    const volExpanded = optVolEma <= 0 || optCurr.v >= optVolEma * (cfg.volMult || 1.0);
    optVolOk = aboveVwap && volExpanded;
    optVwapNote = aboveVwap ? "Opt>VWAP" : "Opt<VWAP";
  }

  // Human Brain Anti-Chase Check: if live CMP already ran > 0.6*ATR above signal close, skip chasing!
  const priceRanAway = entry > signalOptClose + optAtr * 0.6;
  if (priceRanAway) {
    return {
      has_trade: false,
      symbol,
      trend,
      regime,
      score: chosen.score,
      confidence: "WAIT (CHOPPY / RAN AWAY)",
      setup: chosen.name,
      action: `SKIPPED CHASE: ${symbol} ${strike} ${optType} (CMP ₹${entry} ran above ₹${signalOptClose})`,
      strike,
      option_type: optType,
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
        stage3: `Skipped Chase: CMP ₹${entry} > Ideal ₹${signalOptClose}`,
        stage4: "Protecting capital — waiting for pullback",
      },
      reason: `Price moved too fast (CMP ₹${entry} vs Ideal ₹${signalOptClose}) — waiting for pullback`,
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

  const risk = Math.max(optAtr * (cfg.slAtrMult || 1.5), entry * (cfg.minRiskFloorPct ?? 0.02));
  const rr = chosen.tier === 2 ? Math.min(cfg.rrTarget || 3.5, 3.0) : cfg.rrTarget || 3.5;

  const entryTag = chosen.entryType === "LIMIT_RETEST" ? `LIMIT/RETEST ~₹${entry}` : `BUY CMP ₹${entry}`;
  const stage3Text = `${strike} ${optType} · Δ ${optDelta.toFixed(2)} · θ ${optTheta.toFixed(1)} · IV ${optIv.toFixed(1)}% · Spread ${(spreadPct * 100).toFixed(2)}% · ${entryTag}`;

  return {
    has_trade: true,
    symbol,
    trend,
    regime,
    tier: chosen.tier,
    score: chosen.score,
    entryType: chosen.entryType,
    confidence: `${confidence}${optVolOk ? " · VOL✓" : ""}`,
    setup: chosen.name,
    action: `BUY ${symbol} ${strike} ${optType} (${chosen.name} · ${entryTag})`,
    strike,
    option_type: optType,
    option_instrument_key: optionInstrumentKey,
    entry,
    greeks: { delta: Number(optDelta.toFixed(2)), theta: Number(optTheta.toFixed(1)), iv: Number(optIv.toFixed(1)), bid: optBid, ask: optAsk, spreadPct: Number((spreadPct * 100).toFixed(2)) },
    hwBreakdown,
    optAtr: Number(optAtr.toFixed(2)),
    optEma20: Number(optEma20.toFixed(2)),
    risk: Number(risk.toFixed(2)),
    sl: Number((entry - risk).toFixed(2)),
    tp1: Number((entry + risk * rr).toFixed(2)),
    tp2: Number((entry + risk * (rr + 0.5)).toFixed(2)),
    tp3: Number((entry + risk * (rr + 1.0)).toFixed(2)),
    pcr: pcrVal,
    stages: {
      stage1: stage1Text,
      stage2: stage2Text + oiWallNote,
      stage3: stage3Text,
      stage4: "Ready to track Buyers/Sellers & EMA20 trail",
    },
    reason: `${reason} · ${optVwapNote}${oiWallNote}`,
  };
}
