/**
 * Canonical 54-Strategy Library, Persistent Version Store & Causal Evaluators
 * (src/strategy_catalog.js)
 *
 * Every strategy carries complete schema metadata:
 *   strategyId, number, name, category, markets, instrumentCompatibility, timeframe,
 *   requiredIndicators, parameters, dataRequirement, dataAvailability, entryRule, exitRule,
 *   stopLossTargetLogic, invalidation, riskRequirements, backtestConfig, performanceHistory,
 *   version, changeHistory, enabled, implementationStatus.
 *
 * STRICT HONESTY RULES:
 *   - Order-flow/DOM/tick, historical OI/IV/gamma, and news-event strategies return
 *     `{ side: "WAIT", status: "DATA_UNAVAILABLE" }` whenever required data is absent.
 *   - Zero self-approval on AI strategy version reviews (`reviewerRoleId !== authorRoleId`).
 *   - Original `v1.0.0` definitions stay intact for instant rollback.
 */

import path from "path";
import { DASHBOARD_ROOT } from "../agent_platform/repository/project_indexer.js";
import { readJsonSafe, writeJsonAtomic } from "../automation_agents/redactor.js";
import {
  calcAdx,
  calcAtr,
  calcBollinger,
  calcDonchian,
  calcEma,
  calcHeikinAshi,
  calcIchimoku,
  calcKeltner,
  calcMacd,
  calcMeanVolume,
  calcParabolicSar,
  calcPrevDayHighLow,
  calcRsi,
  calcSessionRange,
  calcStochastic,
  calcSupertrend,
  calcVolumeProfile,
  calcVwapWithBands,
  detectEngulfing,
  detectFvg,
  detectLiquiditySweep,
  detectOrderBlock,
  detectPinBar,
  detectStarPattern,
  detectStructureBreak,
  findSwingPivots,
} from "./indicators.js";
import { getExchangeCalendar, getLocalSessionClock } from "../core/session_calendars.js";

const VERSIONS_FILE = path.join(DASHBOARD_ROOT, "data", "shards", "strategy_catalog_versions.json");
function getVersionsFile() {
  return process.env.STRATEGY_VERSIONS_FILE ? path.resolve(process.env.STRATEGY_VERSIONS_FILE) : VERSIONS_FILE;
}

const RAW_SPECS = [
  // A. Trend Following (1–8)
  [1, "Trend Following", "Trend Following", "5m/15m", ["EMA20", "EMA50"], "candles", { fastEma: 20, slowEma: 50, rr: 2.2, atrMult: 1.4 }],
  [2, "Trend Following", "EMA Crossover", "5m", ["EMA9", "EMA21"], "candles", { fastEma: 9, slowEma: 21, rr: 2.0, atrMult: 1.2 }],
  [3, "Trend Following", "MACD Trend", "5m", ["MACD", "EMA9"], "candles", { fast: 12, slow: 26, signal: 9, ema: 9, rr: 2.0 }],
  [4, "Trend Following", "Supertrend", "5m", ["Supertrend10,3", "ATR"], "candles", { period: 10, mult: 3, rr: 2.2 }],
  [5, "Trend Following", "ADX Trend", "15m", ["ADX14", "DI"], "candles", { period: 14, minAdx: 20, rr: 2.2 }],
  [6, "Trend Following", "Heikin Ashi Trend", "5m", ["HeikinAshi", "EMA20"], "candles", { ema: 20, rr: 2.0 }],
  [7, "Trend Following", "Ichimoku Cloud", "15m", ["Ichimoku", "Tenkan", "Kijun"], "candles", { rr: 2.3 }],
  [8, "Trend Following", "Parabolic SAR", "5m", ["PSAR", "EMA20"], "candles", { step: 0.02, maxStep: 0.2, ema: 20, rr: 2.0 }],
  // B. Breakout (9–17)
  [9, "Breakout", "Opening Range Breakout", "5m", ["OpeningRange", "VWAP"], "candles", { rr: 2.2, atrMult: 1.2 }],
  [10, "Breakout", "Previous Day High/Low Breakout", "5m", ["PDH", "PDL", "Volume"], "candles", { volMult: 1.15, rr: 2.2 }],
  [11, "Breakout", "Darvas Box Breakout", "15m", ["DarvasBox", "Volume"], "candles", { lookback: 20, volMult: 1.2, rr: 2.2 }],
  [12, "Breakout", "Donchian Breakout", "5m", ["Donchian20", "ATR"], "candles", { period: 20, rr: 2.2 }],
  [13, "Breakout", "Bollinger Breakout", "5m", ["Bollinger20,2", "Volume"], "candles", { period: 20, mult: 2, volMult: 1.15, rr: 2.0 }],
  [14, "Breakout", "Triangle Breakout", "15m", ["Trendline", "Volume"], "candles", { lookback: 24, volMult: 1.2, rr: 2.2 }],
  [15, "Breakout", "Flag/Pennant Breakout", "5m", ["FlagPattern", "Volume"], "candles", { lookback: 18, volMult: 1.2, rr: 2.2 }],
  [16, "Breakout", "Cup and Handle", "15m", ["CupPattern", "Volume"], "candles", { lookback: 36, rr: 2.4 }],
  [17, "Breakout", "Gap Up/Gap Down", "5m", ["Gap", "VWAP"], "candles", { minGapPct: 0.0025, rr: 2.0 }],
  // C. Reversal and Liquidity Sweep (18–26)
  [18, "Reversal", "Sweep + Reclaim", "5m", ["RangeHighLow", "Volume"], "candles", { lookback: 15, rr: 2.1 }],
  [19, "Reversal", "Double Top/Bottom", "5m", ["SwingHighLow", "Volume"], "candles", { tolPct: 0.0025, rr: 2.0 }],
  [20, "Reversal", "Head and Shoulders", "15m", ["HS_Pattern", "Volume"], "candles", { lookback: 45, rr: 2.2 }],
  [21, "Reversal", "RSI Divergence", "5m", ["RSI14", "Price"], "candles", { period: 14, lookback: 12, rr: 2.0 }],
  [22, "Reversal", "MACD Divergence", "5m", ["MACD", "Price"], "candles", { lookback: 12, rr: 2.0 }],
  [23, "Reversal", "Pin Bar Reversal", "5m", ["PinBar", "SupportResistance"], "candles", { lookback: 16, rr: 2.0 }],
  [24, "Reversal", "Engulfing Reversal", "5m", ["EngulfingCandle", "Volume"], "candles", { rr: 2.0 }],
  [25, "Reversal", "Morning/Evening Star", "5m", ["StarPattern", "Volume"], "candles", { rr: 2.1 }],
  [26, "Reversal", "Wyckoff Spring/Upthrust", "15m", ["WyckoffRange", "Volume"], "candles", { lookback: 25, rr: 2.3 }],
  // D. Mean Reversion (27–31)
  [27, "Mean Reversion", "VWAP Mean Reversion", "5m", ["VWAP", "2SD"], "candles", { sdMult: 2.0, rr: 1.8 }],
  [28, "Mean Reversion", "Bollinger Mean Reversion", "5m", ["Bollinger20,2"], "candles", { period: 20, mult: 2, rr: 1.8 }],
  [29, "Mean Reversion", "RSI Overbought/Oversold", "5m", ["RSI14"], "candles", { period: 14, os: 30, ob: 70, rr: 1.8 }],
  [30, "Mean Reversion", "Stochastic Reversal", "5m", ["Stochastic14,3,3"], "candles", { os: 20, ob: 80, rr: 1.8 }],
  [31, "Mean Reversion", "Keltner Fade", "5m", ["KeltnerChannel", "RSI"], "candles", { mult: 1.5, rr: 1.8 }],
  // E. Smart Money / ICT / SMC (32–38)
  [32, "SMC ICT", "ICT Order Block", "5m", ["OrderBlock", "FVG"], "candles", { rr: 2.4 }],
  [33, "SMC ICT", "ICT FVG Entry", "5m", ["FVG", "Liquidity"], "candles", { rr: 2.2 }],
  [34, "SMC ICT", "ICT Liquidity Sweep", "5m", ["LiquidityPool", "MSS"], "candles", { lookback: 16, rr: 2.3 }],
  [35, "SMC ICT", "SMC Break of Structure", "5m", ["BOS", "CHoCH"], "candles", { lookback: 20, rr: 2.2 }],
  [36, "SMC ICT", "SMC Mitigation Block", "5m", ["MitigationBlock", "FVG"], "candles", { rr: 2.2 }],
  [37, "SMC ICT", "ICT Killzone", "5m", ["SessionTime", "Liquidity"], "candles", { rr: 2.2 }],
  [38, "SMC ICT", "ICT Silver Bullet", "1m/5m", ["FVG", "TimeWindow"], "candles", { rr: 2.2 }],
  // F. Order Flow / Footprint (39–45)
  [39, "Order Flow", "Absorption", "5m", ["Delta", "Volume", "OrderFlow"], "tick_depth", { rr: 2.0 }],
  [40, "Order Flow", "Delta Divergence", "5m", ["CumulativeDelta", "Price"], "tick_depth", { rr: 2.0 }],
  [41, "Order Flow", "Volume Profile POC", "5m", ["POC", "VAL", "VAH"], "candles", { lookback: 40, rr: 2.0 }],
  [42, "Order Flow", "Market Profile", "30m", ["TPO", "ValueArea"], "candles", { lookback: 30, rr: 2.0 }],
  [43, "Order Flow", "Footprint Imbalance", "1m", ["Footprint", "Delta"], "tick_depth", { rr: 2.0 }],
  [44, "Order Flow", "Bookmap Heatmap", "1m", ["DOM", "LiquidityHeatmap"], "dom", { rr: 2.0 }],
  [45, "Order Flow", "VWAP + Volume Spike", "5m", ["VWAP", "Volume1.5x"], "candles", { volMult: 1.5, rr: 2.0 }],
  // G. Options Specific (46–50)
  [46, "Options", "OI + PCR", "5m", ["OI", "PCR", "Premium"], "option_chain", { pcrBull: 1.15, pcrBear: 0.8, rr: 2.0 }],
  [47, "Options", "Max Pain", "Daily", ["MaxPain", "OI"], "historical_oi", { rr: 1.8 }],
  [48, "Options", "Option Chain Support/Resistance", "5m", ["HighOIStrike", "Premium"], "option_chain", { rr: 2.0 }],
  [49, "Options", "IV Crush/IV Spike", "15m", ["VIX", "IV"], "historical_iv", { rr: 2.0 }],
  [50, "Options", "Gamma Squeeze", "5m", ["Gamma", "OI", "Price"], "gamma", { rr: 2.2 }],
  // H. Time and Event Based (51–54)
  [51, "Time Event", "Lunch Breakout", "5m", ["LunchRange", "Volume"], "candles", { volMult: 1.15, rr: 2.0 }],
  [52, "Time Event", "Closing Range Breakout", "5m", ["ClosingRange", "Volume"], "candles", { volMult: 1.15, rr: 1.9 }],
  [53, "Time Event", "News Fade", "1m", ["NewsTime", "VWAP"], "news", { rr: 1.8 }],
  [54, "Time Event", "Expiry Day Strategy", "5m", ["ExpiryOI", "VWAP"], "option_chain", { rr: 2.0 }],
];

const RELATED_SETUPS = new Map([
  [9, "15m ORB Break"],
  [18, "SFP Sweep"],
  [27, "Range Mean Reversion"],
  [32, "FVG / IFVG"],
  [33, "FVG / IFVG"],
  [35, "BOS Break"],
  [37, "15m ORB Break"],
  [45, "EMA VWAP Momentum"],
  [46, "EMA VWAP Momentum"],
  [48, "Range Mean Reversion"],
]);

const DATA_AVAILABLE_MODES = new Set(["candles", "option_chain"]);

function makeSignal(side, candles, i, rr = 2.0, atrMult = 1.3, reason = "") {
  if (!side || side === "WAIT") return { side: "WAIT", reason };
  const entry = Number(candles[i].c);
  const atr = calcAtr(candles, i, 14);
  const risk = Math.max(atr * atrMult, entry * 0.003);
  return {
    side,
    stop: Number((side === "LONG" ? entry - risk : entry + risk).toFixed(2)),
    target: Number((side === "LONG" ? entry + risk * rr : entry - risk * rr).toFixed(2)),
    reason,
  };
}

function dataUnavailable(req) {
  return { side: "WAIT", status: "DATA_UNAVAILABLE", reason: `Requires ${req} data not supplied in context` };
}

function createEvaluator(num) {
  return (candles, i, context = {}) => {
    if (!Array.isArray(candles) || i < 2 || !candles[i]) return { side: "WAIT", reason: "insufficient bars" };
    const market = context.market || "NSE_BSE";
    const cal = getExchangeCalendar(market);
    const bar = candles[i];
    const prev = candles[i - 1];
    const c = Number(bar.c);
    const o = Number(bar.o);
    const h = Number(bar.h);
    const l = Number(bar.l);
    const v = Number(bar.v || 0);
    const params = context.params || {};
    const rr = Number(params.rr || 2.0);
    const atrMult = Number(params.atrMult || 1.3);

    switch (num) {
      case 1: {
        if (i < 55) return { side: "WAIT" };
        const e20 = calcEma(candles, i, params.fastEma || 20);
        const e50 = calcEma(candles, i, params.slowEma || 50);
        const pe20 = calcEma(candles, i - 1, params.fastEma || 20);
        if (c > e20 && e20 > e50 && Number(prev.c) <= pe20) return makeSignal("LONG", candles, i, rr, atrMult, "EMA20>EMA50 pullback reclaim");
        if (c < e20 && e20 < e50 && Number(prev.c) >= pe20) return makeSignal("SHORT", candles, i, rr, atrMult, "EMA20<EMA50 pullback reject");
        return { side: "WAIT" };
      }
      case 2: {
        if (i < 25) return { side: "WAIT" };
        const f = calcEma(candles, i, params.fastEma || 9);
        const s = calcEma(candles, i, params.slowEma || 21);
        const pf = calcEma(candles, i - 1, params.fastEma || 9);
        const ps = calcEma(candles, i - 1, params.slowEma || 21);
        if (f > s && pf <= ps) return makeSignal("LONG", candles, i, rr, atrMult, "EMA9 crossed above EMA21");
        if (f < s && pf >= ps) return makeSignal("SHORT", candles, i, rr, atrMult, "EMA9 crossed below EMA21");
        return { side: "WAIT" };
      }
      case 3: {
        const m = calcMacd(candles, i, params.fast || 12, params.slow || 26, params.signal || 9);
        const e9 = calcEma(candles, i, params.ema || 9);
        if (!m || !e9) return { side: "WAIT" };
        if (m.macd > m.signal && m.macd > m.prevMacd && c > e9) return makeSignal("LONG", candles, i, rr, atrMult, "MACD bullish above EMA9");
        if (m.macd < m.signal && m.macd < m.prevMacd && c < e9) return makeSignal("SHORT", candles, i, rr, atrMult, "MACD bearish below EMA9");
        return { side: "WAIT" };
      }
      case 4: {
        const st = calcSupertrend(candles, i, params.period || 10, params.mult || 3);
        const pst = calcSupertrend(candles, i - 1, params.period || 10, params.mult || 3);
        if (!st || !pst) return { side: "WAIT" };
        if (st.bull && !pst.bull) return makeSignal("LONG", candles, i, rr, atrMult, "Supertrend flipped bullish");
        if (st.bear && !pst.bear) return makeSignal("SHORT", candles, i, rr, atrMult, "Supertrend flipped bearish");
        return { side: "WAIT" };
      }
      case 5: {
        const adx = calcAdx(candles, i, params.period || 14);
        if (!adx || adx.adx < (params.minAdx || 20)) return { side: "WAIT" };
        if (adx.plusDi > adx.minusDi && c > o) return makeSignal("LONG", candles, i, rr, atrMult, `ADX ${adx.adx.toFixed(1)} +DI>-DI`);
        if (adx.minusDi > adx.plusDi && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, `ADX ${adx.adx.toFixed(1)} -DI>+DI`);
        return { side: "WAIT" };
      }
      case 6: {
        if (i < 22) return { side: "WAIT" };
        const h1 = calcHeikinAshi(candles, i);
        const h0 = calcHeikinAshi(candles, i - 1);
        const e20 = calcEma(candles, i, params.ema || 20);
        if (h1.bull && h0.bear && c > e20) return makeSignal("LONG", candles, i, rr, atrMult, "HA flipped bullish above EMA20");
        if (h1.bear && h0.bull && c < e20) return makeSignal("SHORT", candles, i, rr, atrMult, "HA flipped bearish below EMA20");
        return { side: "WAIT" };
      }
      case 7: {
        const ich = calcIchimoku(candles, i);
        if (!ich) return { side: "WAIT" };
        if (c > ich.cloudTop && ich.tenkan > ich.kijun) return makeSignal("LONG", candles, i, rr, atrMult, "Price above Kumo & Tenkan>Kijun");
        if (c < ich.cloudBottom && ich.tenkan < ich.kijun) return makeSignal("SHORT", candles, i, rr, atrMult, "Price below Kumo & Tenkan<Kijun");
        return { side: "WAIT" };
      }
      case 8: {
        const sar = calcParabolicSar(candles, i, params.step || 0.02, params.maxStep || 0.2);
        const psar = calcParabolicSar(candles, i - 1, params.step || 0.02, params.maxStep || 0.2);
        const e20 = calcEma(candles, i, params.ema || 20);
        if (!sar || !psar) return { side: "WAIT" };
        if (sar.bull && !psar.bull && c > e20) return makeSignal("LONG", candles, i, rr, atrMult, "PSAR flip bull above EMA20");
        if (sar.bear && !psar.bear && c < e20) return makeSignal("SHORT", candles, i, rr, atrMult, "PSAR flip bear below EMA20");
        return { side: "WAIT" };
      }
      case 9: {
        const clk = bar.ts ? getLocalSessionClock(bar.ts, market) : null;
        if (!clk || clk.minutes < cal.orbEndMin || clk.isNearClose) return { side: "WAIT" };
        const orb = calcSessionRange(candles, i, cal.orbStartMin, cal.orbEndMin, market);
        const vw = calcVwapWithBands(candles, i, market).vwap;
        if (!orb) return { side: "WAIT" };
        if (c > orb.high && Number(prev.c) <= orb.high && c > vw) return makeSignal("LONG", candles, i, rr, atrMult, "Exchange ORB breakout above VWAP");
        if (c < orb.low && Number(prev.c) >= orb.low && c < vw) return makeSignal("SHORT", candles, i, rr, atrMult, "Exchange ORB breakdown below VWAP");
        return { side: "WAIT" };
      }
      case 10: {
        const pd = calcPrevDayHighLow(candles, i, market);
        const avgV = calcMeanVolume(candles, i, 20);
        if (!pd || (avgV > 0 && v < avgV * (params.volMult || 1.15))) return { side: "WAIT" };
        if (c > pd.high && Number(prev.c) <= pd.high) return makeSignal("LONG", candles, i, rr, atrMult, "PDH breakout with volume");
        if (c < pd.low && Number(prev.c) >= pd.low) return makeSignal("SHORT", candles, i, rr, atrMult, "PDL breakdown with volume");
        return { side: "WAIT" };
      }
      case 11: {
        const lb = params.lookback || 20;
        const dc = calcDonchian(candles, i, lb);
        const avgV = calcMeanVolume(candles, i, lb);
        if (!dc || (avgV > 0 && v < avgV * (params.volMult || 1.2))) return { side: "WAIT" };
        if (c > dc.upper && Number(prev.c) <= dc.upper) return makeSignal("LONG", candles, i, rr, atrMult, "Darvas box upside break");
        if (c < dc.lower && Number(prev.c) >= dc.lower) return makeSignal("SHORT", candles, i, rr, atrMult, "Darvas box downside break");
        return { side: "WAIT" };
      }
      case 12: {
        const dc = calcDonchian(candles, i, params.period || 20);
        if (!dc) return { side: "WAIT" };
        if (c > dc.upper) return makeSignal("LONG", candles, i, rr, atrMult, "Donchian 20 high break");
        if (c < dc.lower) return makeSignal("SHORT", candles, i, rr, atrMult, "Donchian 20 low break");
        return { side: "WAIT" };
      }
      case 13: {
        const bb = calcBollinger(candles, i, params.period || 20, params.mult || 2);
        const avgV = calcMeanVolume(candles, i, 20);
        if (!bb || (avgV > 0 && v < avgV * (params.volMult || 1.15))) return { side: "WAIT" };
        if (c > bb.upper && Number(prev.c) <= bb.upper) return makeSignal("LONG", candles, i, rr, atrMult, "BB upper breakout + volume");
        if (c < bb.lower && Number(prev.c) >= bb.lower) return makeSignal("SHORT", candles, i, rr, atrMult, "BB lower breakdown + volume");
        return { side: "WAIT" };
      }
      case 14: {
        if (i < 24) return { side: "WAIT" };
        const { highs, lows } = findSwingPivots(candles, i, 2, params.lookback || 24);
        const avgV = calcMeanVolume(candles, i, 15);
        if (highs.length < 2 || lows.length < 2 || (avgV > 0 && v < avgV * (params.volMult || 1.15))) return { side: "WAIT" };
        const contracting = highs.at(-1).price < highs.at(-2).price && lows.at(-1).price > lows.at(-2).price;
        if (!contracting) return { side: "WAIT" };
        if (c > highs.at(-1).price) return makeSignal("LONG", candles, i, rr, atrMult, "Symmetrical triangle upside break");
        if (c < lows.at(-1).price) return makeSignal("SHORT", candles, i, rr, atrMult, "Symmetrical triangle downside break");
        return { side: "WAIT" };
      }
      case 15: {
        if (i < 20) return { side: "WAIT" };
        const poleMove = (Number(candles[i - 8].c) - Number(candles[i - 16].c)) / Number(candles[i - 16].c || 1);
        const flagSlice = candles.slice(i - 8, i);
        const fHi = Math.max(...flagSlice.map((x) => Number(x.h)));
        const fLo = Math.min(...flagSlice.map((x) => Number(x.l)));
        const avgV = calcMeanVolume(candles, i, 15);
        if (avgV > 0 && v < avgV * (params.volMult || 1.15)) return { side: "WAIT" };
        if (poleMove > 0.004 && c > fHi) return makeSignal("LONG", candles, i, rr, atrMult, "Bull flag breakout");
        if (poleMove < -0.004 && c < fLo) return makeSignal("SHORT", candles, i, rr, atrMult, "Bear flag breakdown");
        return { side: "WAIT" };
      }
      case 16: {
        if (i < 36) return { side: "WAIT" };
        const cup = candles.slice(i - 34, i - 6);
        const handle = candles.slice(i - 6, i);
        const rim = Math.max(Number(cup[0].h), Number(cup.at(-1).h));
        const bottom = Math.min(...cup.map((x) => Number(x.l)));
        const hLo = Math.min(...handle.map((x) => Number(x.l)));
        if (rim > bottom && hLo > (rim + bottom) / 2 && c > rim) {
          return makeSignal("LONG", candles, i, rr, atrMult, "Cup & handle rim breakout");
        }
        return { side: "WAIT" };
      }
      case 17: {
        const pd = calcPrevDayHighLow(candles, i, market);
        if (!pd || !pd.close) return { side: "WAIT" };
        // Measure opening gap using the first bar of the current exchange session, not bar[i].o.
        const curClk = bar.ts ? getLocalSessionClock(bar.ts, market) : null;
        let sessionOpen = o;
        if (curClk?.valid) {
          for (let k = i; k >= 0; k -= 1) {
            const kClk = candles[k]?.ts ? getLocalSessionClock(candles[k].ts, market) : null;
            if (!kClk?.valid || kClk.dateKey !== curClk.dateKey) break;
            sessionOpen = Number(candles[k].o ?? candles[k].open ?? o);
          }
        }
        const gapPct = (sessionOpen - pd.close) / pd.close;
        const vw = calcVwapWithBands(candles, i, market).vwap;
        if (gapPct >= (params.minGapPct || 0.0025) && c > vw && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Gap-up holding above VWAP");
        if (gapPct <= -(params.minGapPct || 0.0025) && c < vw && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "Gap-down rejected below VWAP");
        return { side: "WAIT" };
      }
      case 18: {
        const sw = detectLiquiditySweep(candles, i, params.lookback || 15);
        if (!sw) return { side: "WAIT" };
        if (sw.type === "BULL_SWEEP" && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Low sweep & reclaim");
        if (sw.type === "BEAR_SWEEP" && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "High sweep & reclaim");
        return { side: "WAIT" };
      }
      case 19: {
        const { highs, lows } = findSwingPivots(candles, i, 2, 30);
        const tol = params.tolPct || 0.0025;
        if (highs.length >= 2) {
          const [p1, p2] = highs.slice(-2);
          if (Math.abs(p2.price - p1.price) / (p2.price || 1) <= tol && p2.idx > p1.idx + 1) {
            let neckline = Infinity;
            for (let k = p1.idx; k <= p2.idx; k += 1) neckline = Math.min(neckline, Number(candles[k].l));
            if (c < neckline && Number(prev.c) >= neckline) {
              return makeSignal("SHORT", candles, i, rr, atrMult, "Double top neckline breakdown");
            }
          }
        }
        if (lows.length >= 2) {
          const [b1, b2] = lows.slice(-2);
          if (Math.abs(b2.price - b1.price) / (b2.price || 1) <= tol && b2.idx > b1.idx + 1) {
            let neckline = -Infinity;
            for (let k = b1.idx; k <= b2.idx; k += 1) neckline = Math.max(neckline, Number(candles[k].h));
            if (c > neckline && Number(prev.c) <= neckline) {
              return makeSignal("LONG", candles, i, rr, atrMult, "Double bottom neckline breakout");
            }
          }
        }
        return { side: "WAIT" };
      }
      case 20: {
        const { highs, lows } = findSwingPivots(candles, i, 2, params.lookback || 45);
        if (highs.length >= 3) {
          const [ls, hd, rs] = highs.slice(-3);
          if (hd.price > ls.price && hd.price > rs.price && Math.abs(ls.price - rs.price) / (hd.price || 1) < 0.008) {
            let t1 = Infinity;
            let t2 = Infinity;
            for (let k = ls.idx; k <= hd.idx; k += 1) t1 = Math.min(t1, Number(candles[k].l));
            for (let k = hd.idx; k <= rs.idx; k += 1) t2 = Math.min(t2, Number(candles[k].l));
            const neckline = (t1 + t2) / 2;
            if (Number.isFinite(neckline) && c < neckline && Number(prev.c) >= neckline) {
              return makeSignal("SHORT", candles, i, rr, atrMult, "Head & shoulders neckline break");
            }
          }
        }
        if (lows.length >= 3) {
          const [ls, hd, rs] = lows.slice(-3);
          if (hd.price < ls.price && hd.price < rs.price && Math.abs(ls.price - rs.price) / Math.abs(hd.price || 1) < 0.008) {
            let p1 = -Infinity;
            let p2 = -Infinity;
            for (let k = ls.idx; k <= hd.idx; k += 1) p1 = Math.max(p1, Number(candles[k].h));
            for (let k = hd.idx; k <= rs.idx; k += 1) p2 = Math.max(p2, Number(candles[k].h));
            const neckline = (p1 + p2) / 2;
            if (Number.isFinite(neckline) && c > neckline && Number(prev.c) <= neckline) {
              return makeSignal("LONG", candles, i, rr, atrMult, "Inverse H&S neckline break");
            }
          }
        }
        return { side: "WAIT" };
      }
      case 21: {
        if (i < 24) return { side: "WAIT" };
        const lb = params.lookback || 12;
        const rNow = calcRsi(candles, i, params.period || 14);
        const rPrev = calcRsi(candles, i - lb, params.period || 14);
        if (rNow == null || rPrev == null) return { side: "WAIT" };
        if (l < Number(candles[i - lb].l) && rNow > rPrev + 2 && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Bullish RSI divergence");
        if (h > Number(candles[i - lb].h) && rNow < rPrev - 2 && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "Bearish RSI divergence");
        return { side: "WAIT" };
      }
      case 22: {
        if (i < 42) return { side: "WAIT" };
        const lb = params.lookback || 12;
        const mNow = calcMacd(candles, i);
        const mPrev = calcMacd(candles, i - lb);
        if (!mNow || !mPrev) return { side: "WAIT" };
        if (l < Number(candles[i - lb].l) && mNow.macd > mPrev.macd && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Bullish MACD divergence");
        if (h > Number(candles[i - lb].h) && mNow.macd < mPrev.macd && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "Bearish MACD divergence");
        return { side: "WAIT" };
      }
      case 23: {
        const pb = detectPinBar(candles, i);
        if (!pb) return { side: "WAIT" };
        const dc = calcDonchian(candles, i, params.lookback || 16);
        if (pb === "BULL" && (!dc || l <= dc.lower * 1.002)) return makeSignal("LONG", candles, i, rr, atrMult, "Bullish pin bar at support");
        if (pb === "BEAR" && (!dc || h >= dc.upper * 0.998)) return makeSignal("SHORT", candles, i, rr, atrMult, "Bearish pin bar at resistance");
        return { side: "WAIT" };
      }
      case 24: {
        const eng = detectEngulfing(candles, i);
        if (eng === "BULL") return makeSignal("LONG", candles, i, rr, atrMult, "Bullish engulfing + volume");
        if (eng === "BEAR") return makeSignal("SHORT", candles, i, rr, atrMult, "Bearish engulfing + volume");
        return { side: "WAIT" };
      }
      case 25: {
        const star = detectStarPattern(candles, i);
        if (star === "MORNING_STAR") return makeSignal("LONG", candles, i, rr, atrMult, "Morning star reversal");
        if (star === "EVENING_STAR") return makeSignal("SHORT", candles, i, rr, atrMult, "Evening star reversal");
        return { side: "WAIT" };
      }
      case 26: {
        const sw = detectLiquiditySweep(candles, i, params.lookback || 25);
        const avgV = calcMeanVolume(candles, i, 20);
        if (!sw || (avgV > 0 && v < avgV * 1.1)) return { side: "WAIT" };
        if (sw.type === "BULL_SWEEP" && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Wyckoff spring + volume");
        if (sw.type === "BEAR_SWEEP" && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "Wyckoff upthrust + volume");
        return { side: "WAIT" };
      }
      case 27: {
        const vw = calcVwapWithBands(candles, i, market);
        if (vw.sd <= 0) return { side: "WAIT" };
        const m = params.sdMult || 2.0;
        if (l < vw.vwap - m * vw.sd && c > vw.vwap - m * vw.sd && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "VWAP -2SD reversion long");
        if (h > vw.vwap + m * vw.sd && c < vw.vwap + m * vw.sd && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "VWAP +2SD reversion short");
        return { side: "WAIT" };
      }
      case 28: {
        const bb = calcBollinger(candles, i, params.period || 20, params.mult || 2);
        if (!bb) return { side: "WAIT" };
        if (l < bb.lower && c > bb.lower && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "BB lower reclaim");
        if (h > bb.upper && c < bb.upper && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "BB upper rejection");
        return { side: "WAIT" };
      }
      case 29: {
        const r = calcRsi(candles, i, params.period || 14);
        if (r == null) return { side: "WAIT" };
        if (r < (params.os || 30) && c > o) return makeSignal("LONG", candles, i, rr, atrMult, `RSI ${r.toFixed(1)} oversold turn`);
        if (r > (params.ob || 70) && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, `RSI ${r.toFixed(1)} overbought turn`);
        return { side: "WAIT" };
      }
      case 30: {
        const st = calcStochastic(candles, i, 14, 3, 3);
        if (!st) return { side: "WAIT" };
        if (st.k < (params.os || 20) && st.k > st.d && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Stochastic oversold cross");
        if (st.k > (params.ob || 80) && st.k < st.d && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "Stochastic overbought cross");
        return { side: "WAIT" };
      }
      case 31: {
        const kc = calcKeltner(candles, i, 20, 14, params.mult || 1.5);
        const r = calcRsi(candles, i, 14);
        if (!kc || r == null) return { side: "WAIT" };
        if (l < kc.lower && r < 40 && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Keltner lower fade + RSI");
        if (h > kc.upper && r > 60 && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "Keltner upper fade + RSI");
        return { side: "WAIT" };
      }
      case 32: {
        const ob = detectOrderBlock(candles, i, 12);
        if (!ob) return { side: "WAIT" };
        if (ob.type === "BULL" && l <= ob.high && c > ob.low && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Bullish ICT Order Block + FVG retest");
        if (ob.type === "BEAR" && h >= ob.low && c < ob.high && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "Bearish ICT Order Block + FVG retest");
        return { side: "WAIT" };
      }
      case 33: {
        const fvg = detectFvg(candles, i, 6);
        if (!fvg) return { side: "WAIT" };
        if (fvg.type === "BULL" && l <= fvg.high && c > fvg.low && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Bullish ICT FVG fill & hold");
        if (fvg.type === "BEAR" && h >= fvg.low && c < fvg.high && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "Bearish ICT FVG fill & reject");
        return { side: "WAIT" };
      }
      case 34: {
        const sw = detectLiquiditySweep(candles, i, params.lookback || 16);
        const sb = detectStructureBreak(candles, i, 16);
        if (!sw || !sb) return { side: "WAIT" };
        if (sw.type === "BULL_SWEEP" && sb.side === "LONG") return makeSignal("LONG", candles, i, rr, atrMult, "Liquidity sweep + bullish MSS");
        if (sw.type === "BEAR_SWEEP" && sb.side === "SHORT") return makeSignal("SHORT", candles, i, rr, atrMult, "Liquidity sweep + bearish MSS");
        return { side: "WAIT" };
      }
      case 35: {
        const sb = detectStructureBreak(candles, i, params.lookback || 20);
        if (!sb) return { side: "WAIT" };
        return makeSignal(sb.side, candles, i, rr, atrMult, sb.type);
      }
      case 36: {
        const ob = detectOrderBlock(candles, i, 16);
        if (!ob || ob.idx >= i - 2) return { side: "WAIT" };
        if (ob.type === "BULL" && c > ob.high && Number(prev.c) <= ob.high) return makeSignal("LONG", candles, i, rr, atrMult, "Bullish mitigation block + FVG");
        if (ob.type === "BEAR" && c < ob.low && Number(prev.c) >= ob.low) return makeSignal("SHORT", candles, i, rr, atrMult, "Bearish mitigation block + FVG");
        return { side: "WAIT" };
      }
      case 37: {
        const clk = bar.ts ? getLocalSessionClock(bar.ts, market) : null;
        if (!clk || !clk.inKillzone) return { side: "WAIT" };
        const sw = detectLiquiditySweep(candles, i, 12);
        if (!sw) return { side: "WAIT" };
        return makeSignal(sw.type === "BULL_SWEEP" ? "LONG" : "SHORT", candles, i, rr, atrMult, "ICT killzone sweep");
      }
      case 38: {
        if (context.timeframe === "1m" && context.require5mConfirmation && !context.has5mConfirmation) {
          return { side: "WAIT", reason: "1m Silver Bullet blocked pending 5m confirmation" };
        }
        const clk = bar.ts ? getLocalSessionClock(bar.ts, market) : null;
        if (!clk || !clk.inSilverBullet) return { side: "WAIT" };
        const fvg = detectFvg(candles, i, 4, true);
        if (!fvg) return { side: "WAIT" };
        return makeSignal(fvg.type === "BULL" ? "LONG" : "SHORT", candles, i, rr, atrMult, "ICT Silver Bullet FVG window");
      }
      case 39: {
        const of = context.orderFlow;
        if (!of || of.delta == null) return dataUnavailable("tick_depth");
        if (of.delta < 0 && c > o && v > calcMeanVolume(candles, i, 15) * 1.3) return makeSignal("LONG", candles, i, rr, atrMult, "Bullish sell-delta absorption");
        if (of.delta > 0 && c < o && v > calcMeanVolume(candles, i, 15) * 1.3) return makeSignal("SHORT", candles, i, rr, atrMult, "Bearish buy-delta absorption");
        return { side: "WAIT" };
      }
      case 40: {
        const of = context.orderFlow;
        if (!of || of.cvdSlope == null) return dataUnavailable("tick_depth");
        if (l < Number(prev.l) && of.cvdSlope > 0) return makeSignal("LONG", candles, i, rr, atrMult, "Bullish CVD divergence");
        if (h > Number(prev.h) && of.cvdSlope < 0) return makeSignal("SHORT", candles, i, rr, atrMult, "Bearish CVD divergence");
        return { side: "WAIT" };
      }
      case 41: {
        const vp = calcVolumeProfile(candles, i, params.lookback || 40);
        if (!vp) return { side: "WAIT" };
        if (l <= vp.val && c > vp.val && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Volume Profile VAL reclaim");
        if (h >= vp.vah && c < vp.vah && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "Volume Profile VAH reject");
        return { side: "WAIT" };
      }
      case 42: {
        const vp = calcVolumeProfile(candles, i, params.lookback || 30);
        if (!vp) return { side: "WAIT" };
        if (c > vp.vah && Number(prev.c) <= vp.vah) return makeSignal("LONG", candles, i, rr, atrMult, "Market Profile value-area break up");
        if (c < vp.val && Number(prev.c) >= vp.val) return makeSignal("SHORT", candles, i, rr, atrMult, "Market Profile value-area break down");
        return { side: "WAIT" };
      }
      case 43: {
        if (context.orderFlow?.footprintImbalance == null || !Number.isFinite(Number(context.orderFlow.footprintImbalance))) {
          return dataUnavailable("tick_depth");
        }
        const imb = Number(context.orderFlow.footprintImbalance);
        if (imb >= 2.0) return makeSignal("LONG", candles, i, rr, atrMult, `Footprint buy imbalance ${imb}`);
        if (imb <= -2.0) return makeSignal("SHORT", candles, i, rr, atrMult, `Footprint sell imbalance ${imb}`);
        return { side: "WAIT" };
      }
      case 44: {
        if (context.dom?.liquidityRatio == null || !Number.isFinite(Number(context.dom.liquidityRatio))) {
          return dataUnavailable("dom");
        }
        const ratio = Number(context.dom.liquidityRatio);
        if (ratio >= 1.8) return makeSignal("LONG", candles, i, rr, atrMult, "DOM bid heatmap support");
        if (ratio <= 0.55) return makeSignal("SHORT", candles, i, rr, atrMult, "DOM ask heatmap resistance");
        return { side: "WAIT" };
      }
      case 45: {
        if (i < 21) return { side: "WAIT" };
        const vw = calcVwapWithBands(candles, i, market).vwap;
        const avgV = calcMeanVolume(candles, i, 20);
        if (avgV <= 0 || v < avgV * (params.volMult || 1.5)) return { side: "WAIT" };
        if (c > vw && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "VWAP + 1.5x volume spike long");
        if (c < vw && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "VWAP + 1.5x volume spike short");
        return { side: "WAIT" };
      }
      case 46: {
        const oc = context.optionChain;
        if (!oc || oc.pcr == null) return dataUnavailable("option_chain");
        const pcr = Number(oc.pcr);
        if (pcr >= (params.pcrBull || 1.15) && c > o) return makeSignal("LONG", candles, i, rr, atrMult, `Bullish OI/PCR ${pcr}`);
        if (pcr <= (params.pcrBear || 0.8) && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, `Bearish OI/PCR ${pcr}`);
        return { side: "WAIT" };
      }
      case 47: {
        if (context.historicalOi?.maxPain == null || !(Number(context.historicalOi.maxPain) > 0)) return dataUnavailable("historical_oi");
        const mp = Number(context.historicalOi.maxPain);
        if (c < mp * 0.992 && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Drift toward higher Max Pain");
        if (c > mp * 1.008 && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "Drift toward lower Max Pain");
        return { side: "WAIT" };
      }
      case 48: {
        const oc = context.optionChain;
        if (!oc || (oc.supportStrike == null && oc.resistanceStrike == null)) return dataUnavailable("option_chain");
        if (oc.supportStrike && l <= oc.supportStrike * 1.002 && c > oc.supportStrike) return makeSignal("LONG", candles, i, rr, atrMult, "Option chain OI support bounce");
        if (oc.resistanceStrike && h >= oc.resistanceStrike * 0.998 && c < oc.resistanceStrike) return makeSignal("SHORT", candles, i, rr, atrMult, "Option chain OI resistance reject");
        return { side: "WAIT" };
      }
      case 49: {
        if (context.historicalIv?.ivRank == null || !Number.isFinite(Number(context.historicalIv.ivRank))) return dataUnavailable("historical_iv");
        const ivr = Number(context.historicalIv.ivRank);
        if (ivr >= 80 && c < o) return makeSignal("SHORT", candles, i, rr, atrMult, "High IV spike exhaustion");
        if (ivr <= 20 && c > o) return makeSignal("LONG", candles, i, rr, atrMult, "Low IV expansion breakout");
        return { side: "WAIT" };
      }
      case 50: {
        if (context.gamma?.netGamma == null || !Number.isFinite(Number(context.gamma.netGamma))) return dataUnavailable("gamma");
        if (Number(context.gamma.netGamma) < 0 && c > Number(prev.h)) return makeSignal("LONG", candles, i, rr, atrMult, "Short gamma squeeze upside");
        if (Number(context.gamma.netGamma) < 0 && c < Number(prev.l)) return makeSignal("SHORT", candles, i, rr, atrMult, "Short gamma squeeze downside");
        return { side: "WAIT" };
      }
      case 51: {
        const clk = bar.ts ? getLocalSessionClock(bar.ts, market) : null;
        if (!clk || clk.minutes < cal.lunchEndMin || clk.isNearClose) return { side: "WAIT" };
        const rng = calcSessionRange(candles, i, cal.lunchStartMin, cal.lunchEndMin, market);
        const avgV = calcMeanVolume(candles, i, 20);
        if (!rng || (avgV > 0 && v < avgV * (params.volMult || 1.15))) return { side: "WAIT" };
        if (c > rng.high && Number(prev.c) <= rng.high) return makeSignal("LONG", candles, i, rr, atrMult, "Post-lunch breakout up");
        if (c < rng.low && Number(prev.c) >= rng.low) return makeSignal("SHORT", candles, i, rr, atrMult, "Post-lunch breakdown");
        return { side: "WAIT" };
      }
      case 52: {
        const clk = bar.ts ? getLocalSessionClock(bar.ts, market) : null;
        if (!clk || !clk.inSession || clk.minutes < cal.closingEndMin || clk.minutes > cal.closeMin) return { side: "WAIT" };
        const rng = calcSessionRange(candles, i, cal.closingStartMin, cal.closingEndMin, market);
        const avgV = calcMeanVolume(candles, i, 15);
        if (!rng || (avgV > 0 && v < avgV * (params.volMult || 1.15))) return { side: "WAIT" };
        if (c > rng.high && Number(prev.c) <= rng.high) return makeSignal("LONG", candles, i, rr, atrMult, "Closing range breakout up");
        if (c < rng.low && Number(prev.c) >= rng.low) return makeSignal("SHORT", candles, i, rr, atrMult, "Closing range breakdown");
        return { side: "WAIT" };
      }
      case 53: {
        if (!Array.isArray(context.newsEvents) || !context.newsEvents.length) return dataUnavailable("news");
        const vw = calcVwapWithBands(candles, i, market).vwap;
        const barMs = Date.parse(bar.ts || "");
        const recent = context.newsEvents.find((ev) => {
          const evMs = Date.parse(ev?.ts || ev?.publishedAt || "");
          return Number.isFinite(barMs) && Number.isFinite(evMs) && barMs >= evMs && barMs - evMs <= 10 * 60_000;
        });
        if (!recent) return { side: "WAIT" };
        if (c < vw && Number(prev.h) > vw) return makeSignal("SHORT", candles, i, rr, atrMult, "News spike fade below VWAP");
        if (c > vw && Number(prev.l) < vw) return makeSignal("LONG", candles, i, rr, atrMult, "News dip fade above VWAP");
        return { side: "WAIT" };
      }
      case 54: {
        if (!context.optionChain || !context.isExpiry) return dataUnavailable("option_chain");
        const vw = calcVwapWithBands(candles, i, market).vwap;
        const pcr = Number(context.optionChain.pcr ?? 1);
        if (pcr > 1.1 && c > vw && c > Number(prev.h)) return makeSignal("LONG", candles, i, rr, atrMult, "Expiry OI + VWAP bullish break");
        if (pcr < 0.9 && c < vw && c < Number(prev.l)) return makeSignal("SHORT", candles, i, rr, atrMult, "Expiry OI + VWAP bearish break");
        return { side: "WAIT" };
      }
      default:
        return { side: "WAIT" };
    }
  };
}

function loadVersionStore() {
  const saved = readJsonSafe(getVersionsFile(), { overrides: {} });
  return saved && typeof saved === "object" && saved.overrides ? saved : { overrides: {} };
}

function saveVersionStore(store) {
  try {
    writeJsonAtomic(getVersionsFile(), store);
  } catch { /* ignore */ }
}

export const STRATEGY_CATALOG = RAW_SPECS.map(([number, category, name, timeframe, requiredIndicators, dataRequirement, defaultParams]) => {
  const strategyId = `STRAT_${String(number).padStart(2, "0")}`;
  const requiresLiveFeed = !DATA_AVAILABLE_MODES.has(dataRequirement);
  return {
    strategyId,
    number,
    name,
    category,
    markets: ["NSE_BSE", "US_EQUITY", "UK_LSE"],
    instrumentCompatibility: ["NIFTY", "BANKNIFTY", "SENSEX", "SPX", "NDX", "UKX"],
    timeframe,
    executionConfirmationStandard: "5m",
    requiredIndicators,
    parameters: { ...defaultParams },
    dataRequirement,
    dataAvailability: requiresLiveFeed ? "DATA_UNAVAILABLE" : "AVAILABLE_WITH_FEED",
    existingRelatedSetup: RELATED_SETUPS.get(number) || null,
    entryRule: requiresLiveFeed
      ? `Requires ${dataRequirement} feed; returns DATA_UNAVAILABLE when absent.`
      : `Deterministic causal ${timeframe} signal (${requiredIndicators.join(" + ")}).`,
    exitRule: "Common backtester exits on conservative stop-loss, target, maxHoldBars, or exchange session close.",
    stopLossTargetLogic: `ATR-scaled risk (${defaultParams.atrMult || 1.3}x ATR, floor 0.3% price) with ${defaultParams.rr || 2.0}R target.`,
    invalidation: "Missing/stale data, conflicting signals, or violated risk limits return WAIT.",
    riskRequirements: { maxRiskPerTradePct: 0.01, require5mConfirmation: timeframe !== "5m" && timeframe.includes("1m"), failClosedOnMissingData: true },
    backtestConfig: { defaultTimeframe: timeframe === "Daily" ? "1d" : timeframe === "30m" ? "30m" : timeframe === "15m" ? "15m" : timeframe === "1m" ? "1m" : "5m", slippageBps: 5, brokeragePerOrder: 20 },
    performanceHistory: [],
    version: "1.0.0",
    changeHistory: [{ version: "1.0.0", authorRoleId: "SYSTEM", note: "Initial canonical strategy specification", reviewStatus: "BASELINE", ts: "2026-12-26T00:00:00Z" }],
    implementationStatus: requiresLiveFeed ? "BLOCKED_BY_DATA" : RELATED_SETUPS.has(number) ? "IMPLEMENTED_RELATED_EXISTING" : "IMPLEMENTED_UNVERIFIED",
    backtestStatus: "NOT_RUN",
    enabled: !requiresLiveFeed,
    maxHoldBars: 24,
    evaluate: createEvaluator(number),
  };
});

function applyStoreOverlay(strategy) {
  const store = loadVersionStore();
  const ov = store.overrides[strategy.strategyId];
  if (!ov) return { ...strategy };
  return {
    ...strategy,
    enabled: typeof ov.enabled === "boolean" ? ov.enabled : strategy.enabled,
    version: ov.activeVersion || strategy.version,
    parameters: ov.parameters ? { ...strategy.parameters, ...ov.parameters } : strategy.parameters,
    performanceHistory: Array.isArray(ov.performanceHistory) ? ov.performanceHistory : strategy.performanceHistory,
    changeHistory: Array.isArray(ov.changeHistory) && ov.changeHistory.length ? ov.changeHistory : strategy.changeHistory,
    backtestStatus: ov.backtestStatus || strategy.backtestStatus,
  };
}

export function getStrategyCatalog() {
  return STRATEGY_CATALOG.map(applyStoreOverlay);
}

export function getStrategyById(strategyId) {
  const base = STRATEGY_CATALOG.find((s) => s.strategyId === String(strategyId || "").toUpperCase());
  return base ? applyStoreOverlay(base) : null;
}

export function getExecutableStrategy(strategyId) {
  const s = getStrategyById(strategyId);
  return s && typeof s.evaluate === "function" ? s : null;
}

export function getStrategyCatalogSummary() {
  const strategies = getStrategyCatalog();
  const byCategory = {};
  for (const s of strategies) {
    byCategory[s.category] = (byCategory[s.category] || 0) + 1;
  }
  return {
    total: strategies.length,
    executable: strategies.filter((s) => typeof s.evaluate === "function").length,
    enabledCount: strategies.filter((s) => s.enabled).length,
    verified: strategies.filter((s) => s.backtestStatus === "VALIDATED").length,
    backtestedCount: strategies.filter((s) => s.performanceHistory.length > 0).length,
    unavailableData: strategies.filter((s) => s.dataAvailability === "DATA_UNAVAILABLE").length,
    byCategory,
    strategies: strategies.map(({ evaluate: _ev, ...s }) => s),
  };
}

export function toggleStrategyEnabled(strategyId, enabled, actorRoleId = "OPERATOR") {
  const base = STRATEGY_CATALOG.find((s) => s.strategyId === String(strategyId || "").toUpperCase());
  if (!base) return { ok: false, error: `Unknown strategy ${strategyId}` };
  const store = loadVersionStore();
  const prev = store.overrides[base.strategyId] || { activeVersion: base.version, changeHistory: [...base.changeHistory], performanceHistory: [] };
  prev.enabled = Boolean(enabled);
  prev.changeHistory = [...(prev.changeHistory || []), { version: prev.activeVersion || base.version, authorRoleId: actorRoleId, note: `Toggled enabled=${Boolean(enabled)}`, reviewStatus: "OPERATOR", ts: new Date().toISOString() }].slice(-25);
  store.overrides[base.strategyId] = prev;
  saveVersionStore(store);
  return { ok: true, strategy: getStrategyById(base.strategyId) };
}

export function createStrategyVersion(strategyId, { parameters = {}, entryRule = null, authorRoleId = "BACKTEST_ENGINEER", reason = "", backtestComparison = null } = {}) {
  const base = STRATEGY_CATALOG.find((s) => s.strategyId === String(strategyId || "").toUpperCase());
  if (!base) return { ok: false, error: `Unknown strategy ${strategyId}` };
  const store = loadVersionStore();
  const prev = store.overrides[base.strategyId] || {
    activeVersion: base.version,
    parameters: { ...base.parameters },
    enabled: base.enabled,
    performanceHistory: [],
    changeHistory: [...base.changeHistory],
  };
  const nextMinor = (prev.changeHistory || []).filter((c) => c.version !== "1.0.0" && c.parametersSnapshot).length + 1;
  const newVersion = `1.${nextMinor}.0`;
  const mergedParams = { ...base.parameters, ...(prev.parameters || {}), ...(parameters || {}) };
  const entry = {
    version: newVersion,
    authorRoleId,
    note: reason || "AI-proposed bounded parameter update",
    entryRule: entryRule || base.entryRule,
    parametersSnapshot: mergedParams,
    backtestComparison,
    reviewStatus: "PENDING_REVIEW",
    reviewerRoleId: null,
    ts: new Date().toISOString(),
  };
  prev.changeHistory = [...(prev.changeHistory || []), entry].slice(-25);
  store.overrides[base.strategyId] = prev;
  saveVersionStore(store);
  return { ok: true, version: newVersion, entry, strategy: getStrategyById(base.strategyId) };
}

export function reviewStrategyVersion(strategyId, targetVersion, { reviewerRoleId = "QA_SECURITY_REVIEWER", approved = false, notes = "" } = {}) {
  const base = STRATEGY_CATALOG.find((s) => s.strategyId === String(strategyId || "").toUpperCase());
  if (!base) return { ok: false, error: `Unknown strategy ${strategyId}` };
  const store = loadVersionStore();
  const ov = store.overrides[base.strategyId];
  if (!ov) return { ok: false, error: "No candidate version found" };
  const ch = (ov.changeHistory || []).find((c) => c.version === targetVersion);
  if (!ch) return { ok: false, error: `Version ${targetVersion} not found` };
  if (ch.authorRoleId && ch.authorRoleId === reviewerRoleId) {
    return { ok: false, blocked: true, error: "Independent review required: author cannot approve its own strategy version" };
  }
  ch.reviewStatus = approved ? "APPROVED" : "REJECTED";
  ch.reviewerRoleId = reviewerRoleId;
  ch.reviewNotes = notes;
  ch.reviewedAt = new Date().toISOString();
  if (approved && ch.parametersSnapshot) {
    ov.activeVersion = targetVersion;
    ov.parameters = { ...ch.parametersSnapshot };
    ov.backtestStatus = "VALIDATED";
  }
  store.overrides[base.strategyId] = ov;
  saveVersionStore(store);
  return { ok: true, approved: Boolean(approved), version: targetVersion, strategy: getStrategyById(base.strategyId) };
}

export function rollbackStrategyVersion(strategyId, targetVersion = "1.0.0", actorRoleId = "OPERATOR") {
  const base = STRATEGY_CATALOG.find((s) => s.strategyId === String(strategyId || "").toUpperCase());
  if (!base) return { ok: false, error: `Unknown strategy ${strategyId}` };
  const store = loadVersionStore();
  const prev = store.overrides[base.strategyId] || { changeHistory: [...base.changeHistory], performanceHistory: [] };
  if (targetVersion === "1.0.0") {
    prev.activeVersion = "1.0.0";
    prev.parameters = { ...base.parameters };
  } else {
    const snap = (prev.changeHistory || []).find((c) => c.version === targetVersion && c.parametersSnapshot);
    if (!snap) return { ok: false, error: `Version ${targetVersion} snapshot not found` };
    prev.activeVersion = targetVersion;
    prev.parameters = { ...snap.parametersSnapshot };
  }
  prev.changeHistory = [...(prev.changeHistory || []), { version: prev.activeVersion, authorRoleId: actorRoleId, note: `Rolled back to ${targetVersion}`, reviewStatus: "ROLLBACK", ts: new Date().toISOString() }].slice(-25);
  store.overrides[base.strategyId] = prev;
  saveVersionStore(store);
  return { ok: true, rolledBackTo: prev.activeVersion, strategy: getStrategyById(base.strategyId) };
}

export function recordStrategyBacktestSummary(strategyId, result) {
  const base = STRATEGY_CATALOG.find((s) => s.strategyId === String(strategyId || "").toUpperCase());
  if (!base || !result?.ok) return { ok: false };
  const store = loadVersionStore();
  const prev = store.overrides[base.strategyId] || { activeVersion: base.version, parameters: { ...base.parameters }, enabled: base.enabled, performanceHistory: [], changeHistory: [...base.changeHistory] };
  prev.performanceHistory = [
    {
      ts: new Date().toISOString(),
      strategyVersion: result.strategyVersion || prev.activeVersion || base.version,
      symbol: result.symbol,
      timeframe: result.timeframe,
      engineVersion: result.engineVersion,
      validationMethod: result.validationMethod || "SINGLE_PASS",
      dataset: result.dataset,
      metrics: result.metrics,
    },
    ...(prev.performanceHistory || []),
  ].slice(0, 12);
  prev.backtestStatus = result.validationMethod === "WALK_FORWARD_PLUS_BLIND" && Number(result.metrics?.profitFactor || 0) >= 1.0 && Number(result.metrics?.trades || 0) >= 10
    ? "VALIDATED"
    : "BACKTESTED";
  store.overrides[base.strategyId] = prev;
  saveVersionStore(store);
  return { ok: true };
}
