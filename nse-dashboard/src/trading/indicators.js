/**
 * Causal Technical, SMC/ICT, Pattern & Volume-Profile Indicator Library
 * (src/indicators.js)
 *
 * STRICT CAUSAL GUARANTEE: every function accepting `(candles, i, ...)` reads ONLY
 * indices `<= i`. Zero look-ahead bias!
 */

import { getLocalSessionClock } from "../core/session_calendars.js";

const nOpen = (b) => Number(b?.o ?? b?.open ?? 0);
const nHigh = (b) => Number(b?.h ?? b?.high ?? 0);
const nLow = (b) => Number(b?.l ?? b?.low ?? 0);
const nClose = (b) => Number(b?.c ?? b?.close ?? 0);
const nVol = (b) => Number(b?.v ?? b?.volume ?? 0);

export function calcSma(candles, i, period = 20) {
  if (i < period - 1) return null;
  let sum = 0;
  for (let k = i - period + 1; k <= i; k += 1) sum += nClose(candles[k]);
  return sum / period;
}

export function calcEma(candles, i, period = 20) {
  if (i < 0 || !candles?.length) return null;
  const start = Math.max(0, i - period * 3);
  const k = 2 / (period + 1);
  let val = nClose(candles[start]);
  for (let j = start + 1; j <= i; j += 1) {
    val = nClose(candles[j]) * k + val * (1 - k);
  }
  return val;
}

export function calcMeanVolume(candles, i, period = 20) {
  const start = Math.max(0, i - period);
  if (i <= start) return 0;
  let sum = 0;
  let cnt = 0;
  for (let k = start; k < i; k += 1) {
    sum += nVol(candles[k]);
    cnt += 1;
  }
  return cnt ? sum / cnt : 0;
}

export function calcAtr(candles, i, period = 14) {
  if (i < 1) return Math.max(0, nHigh(candles[i]) - nLow(candles[i]));
  const trAt = (k) => {
    const h = nHigh(candles[k]);
    const l = nLow(candles[k]);
    const pc = nClose(candles[k - 1]);
    return Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  };
  if (i < period) {
    let sum = 0;
    for (let k = 1; k <= i; k += 1) sum += trAt(k);
    return sum / i;
  }
  const seedEnd = Math.max(period, i - period * 4 + period);
  const firstSeedEnd = Math.min(i, period);
  let rma = 0;
  for (let k = 1; k <= firstSeedEnd; k += 1) rma += trAt(k);
  rma /= period;
  for (let k = firstSeedEnd + 1; k <= i; k += 1) {
    if (k < seedEnd - period * 4) continue;
    rma = (rma * (period - 1) + trAt(k)) / period;
  }
  return rma;
}

export function calcRsi(candles, i, period = 14) {
  if (i < period) return null;
  let avgGain = 0;
  let avgLoss = 0;
  for (let k = 1; k <= period; k += 1) {
    const diff = nClose(candles[k]) - nClose(candles[k - 1]);
    if (diff > 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  for (let k = period + 1; k <= i; k += 1) {
    const diff = nClose(candles[k]) - nClose(candles[k - 1]);
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function calcMacd(candles, i, fast = 12, slow = 26, signal = 9) {
  if (i < slow + signal) return null;
  const macdLine = [];
  const start = Math.max(slow - 1, i - signal * 3);
  for (let k = start; k <= i; k += 1) {
    macdLine.push(calcEma(candles, k, fast) - calcEma(candles, k, slow));
  }
  const alpha = 2 / (signal + 1);
  let sig = macdLine[0];
  for (let j = 1; j < macdLine.length; j += 1) sig = macdLine[j] * alpha + sig * (1 - alpha);
  const macd = macdLine[macdLine.length - 1];
  const prevMacd = macdLine.length > 1 ? macdLine[macdLine.length - 2] : macd;
  return { macd, signal: sig, hist: macd - sig, prevMacd };
}

export function calcStochastic(candles, i, kPeriod = 14, smoothK = 3, dPeriod = 3) {
  if (i < kPeriod + smoothK + dPeriod) return null;
  const rawK = [];
  const need = smoothK + dPeriod;
  for (let idx = i - need + 1; idx <= i; idx += 1) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = idx - kPeriod + 1; j <= idx; j += 1) {
      lo = Math.min(lo, nLow(candles[j]));
      hi = Math.max(hi, nHigh(candles[j]));
    }
    rawK.push(hi === lo ? 50 : ((nClose(candles[idx]) - lo) / (hi - lo)) * 100);
  }
  const kSmoothed = [];
  for (let m = smoothK - 1; m < rawK.length; m += 1) {
    const slice = rawK.slice(m - smoothK + 1, m + 1);
    kSmoothed.push(slice.reduce((a, b) => a + b, 0) / slice.length);
  }
  const kVal = kSmoothed[kSmoothed.length - 1];
  const dVal = kSmoothed.slice(-dPeriod).reduce((a, b) => a + b, 0) / Math.min(dPeriod, kSmoothed.length);
  return { k: kVal, d: dVal };
}

export function calcSupertrend(candles, i, period = 10, mult = 3) {
  if (i < period + 2) return null;
  // Deterministic start from bar 1 with inline Wilder ATR (eliminates sliding-window reset artifacts).
  let rmaAtr = 0;
  let upper = 0;
  let lower = 0;
  let trend = 1;
  for (let k = 1; k <= i; k += 1) {
    const h = nHigh(candles[k]);
    const l = nLow(candles[k]);
    const pc = nClose(candles[k - 1]);
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    if (k <= period) {
      rmaAtr += tr / period;
      if (k < period) continue;
    } else {
      rmaAtr = (rmaAtr * (period - 1) + tr) / period;
    }
    const hl2 = (h + l) / 2;
    const basicUpper = hl2 + mult * rmaAtr;
    const basicLower = hl2 - mult * rmaAtr;
    if (k === period) {
      upper = basicUpper;
      lower = basicLower;
      trend = nClose(candles[k]) >= hl2 ? 1 : -1;
      continue;
    }
    upper = basicUpper < upper || pc > upper ? basicUpper : upper;
    lower = basicLower > lower || pc < lower ? basicLower : lower;
    if (nClose(candles[k]) > upper) trend = 1;
    else if (nClose(candles[k]) < lower) trend = -1;
  }
  return { trend, bull: trend === 1, bear: trend === -1, line: trend === 1 ? lower : upper };
}

export function calcAdx(candles, i, period = 14) {
  if (i < period * 2) return null;
  let smPlus = 0;
  let smMinus = 0;
  let smTr = 0;
  const dxList = [];
  for (let k = 1; k <= i; k += 1) {
    const p = candles[k - 1];
    const b = candles[k];
    const up = nHigh(b) - nHigh(p);
    const dn = nLow(p) - nLow(b);
    const dmPlus = up > dn && up > 0 ? up : 0;
    const dmMinus = dn > up && dn > 0 ? dn : 0;
    const tr = Math.max(nHigh(b) - nLow(b), Math.abs(nHigh(b) - nClose(p)), Math.abs(nLow(b) - nClose(p)));
    if (k <= period) {
      smPlus += dmPlus;
      smMinus += dmMinus;
      smTr += tr;
      if (k < period) continue;
    } else {
      smPlus = smPlus - smPlus / period + dmPlus;
      smMinus = smMinus - smMinus / period + dmMinus;
      smTr = smTr - smTr / period + tr;
    }
    const plusDi = smTr > 0 ? (100 * smPlus) / smTr : 0;
    const minusDi = smTr > 0 ? (100 * smMinus) / smTr : 0;
    const dx = plusDi + minusDi > 0 ? (100 * Math.abs(plusDi - minusDi)) / (plusDi + minusDi) : 0;
    dxList.push({ dx, plusDi, minusDi });
  }
  if (dxList.length < period) return null;
  let adx = 0;
  for (let j = 0; j < period; j += 1) adx += dxList[j].dx;
  adx /= period;
  for (let j = period; j < dxList.length; j += 1) {
    adx = (adx * (period - 1) + dxList[j].dx) / period;
  }
  const last = dxList[dxList.length - 1];
  return { adx, plusDi: last.plusDi, minusDi: last.minusDi };
}

export function calcHeikinAshi(candles, i) {
  if (i < 0) return null;
  let haOpen = (nOpen(candles[0]) + nClose(candles[0])) / 2;
  let haClose = (nOpen(candles[0]) + nHigh(candles[0]) + nLow(candles[0]) + nClose(candles[0])) / 4;
  for (let k = 1; k <= i; k += 1) {
    const b = candles[k];
    haOpen = (haOpen + haClose) / 2;
    haClose = (nOpen(b) + nHigh(b) + nLow(b) + nClose(b)) / 4;
  }
  return {
    open: haOpen,
    close: haClose,
    high: Math.max(nHigh(candles[i]), haOpen, haClose),
    low: Math.min(nLow(candles[i]), haOpen, haClose),
    bull: haClose > haOpen,
    bear: haClose < haOpen,
  };
}

export function calcIchimoku(candles, i) {
  if (i < 52) return null;
  const midAt = (barIdx, period) => {
    const start = Math.max(0, barIdx - period + 1);
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = start; k <= barIdx; k += 1) {
      hi = Math.max(hi, nHigh(candles[k]));
      lo = Math.min(lo, nLow(candles[k]));
    }
    return (hi + lo) / 2;
  };
  const tenkan = midAt(i, 9);
  const kijun = midAt(i, 26);
  // Active Kumo cloud at bar i is Senkou Span A/B projected 26 bars forward from i - 26.
  const spanOrigin = Math.max(26, i - 26);
  const spanA = (midAt(spanOrigin, 9) + midAt(spanOrigin, 26)) / 2;
  const spanB = midAt(spanOrigin, 52);
  return {
    tenkan,
    kijun,
    spanA,
    spanB,
    cloudTop: Math.max(spanA, spanB),
    cloudBottom: Math.min(spanA, spanB),
  };
}

export function calcParabolicSar(candles, i, step = 0.02, maxStep = 0.2) {
  if (i < 5) return null;
  let bull = nClose(candles[1]) >= nClose(candles[0]);
  let sar = bull ? nLow(candles[0]) : nHigh(candles[0]);
  let ep = bull ? nHigh(candles[1]) : nLow(candles[1]);
  let af = step;
  for (let k = 2; k <= i; k += 1) {
    sar = sar + af * (ep - sar);
    const h = nHigh(candles[k]);
    const l = nLow(candles[k]);
    if (bull) {
      if (l < sar) {
        bull = false;
        sar = ep;
        ep = l;
        af = step;
      } else if (h > ep) {
        ep = h;
        af = Math.min(maxStep, af + step);
      }
    } else {
      if (h > sar) {
        bull = true;
        sar = ep;
        ep = h;
        af = step;
      } else if (l < ep) {
        ep = l;
        af = Math.min(maxStep, af + step);
      }
    }
  }
  return { sar, bull, bear: !bull };
}

export function calcDonchian(candles, i, period = 20) {
  if (i < period) return null;
  let upper = -Infinity;
  let lower = Infinity;
  for (let k = i - period; k < i; k += 1) {
    upper = Math.max(upper, nHigh(candles[k]));
    lower = Math.min(lower, nLow(candles[k]));
  }
  return { upper, lower, mid: (upper + lower) / 2 };
}

export function calcBollinger(candles, i, period = 20, mult = 2) {
  if (i < period - 1) return null;
  let sum = 0;
  for (let k = i - period + 1; k <= i; k += 1) sum += nClose(candles[k]);
  const mean = sum / period;
  let sq = 0;
  for (let k = i - period + 1; k <= i; k += 1) {
    const d = nClose(candles[k]) - mean;
    sq += d * d;
  }
  const sd = Math.sqrt(sq / period);
  return { mean, sd, upper: mean + mult * sd, lower: mean - mult * sd };
}

export function calcKeltner(candles, i, emaPeriod = 20, atrPeriod = 14, mult = 1.5) {
  if (i < Math.max(emaPeriod, atrPeriod)) return null;
  const mid = calcEma(candles, i, emaPeriod);
  const atr = calcAtr(candles, i, atrPeriod);
  return { mid, atr, upper: mid + mult * atr, lower: mid - mult * atr };
}

export function calcVwapWithBands(candles, i, market = "NSE_BSE") {
  const curDate = candles[i]?.ts ? getLocalSessionClock(candles[i].ts, market).dateKey : null;
  let pvSum = 0;
  let vSum = 0;
  const tps = [];
  const ws = [];
  const floor = curDate ? 0 : Math.max(0, i - 400);
  for (let k = i; k >= floor; k -= 1) {
    const bDate = candles[k]?.ts ? getLocalSessionClock(candles[k].ts, market).dateKey : curDate;
    if (curDate && bDate !== curDate) break;
    const tp = (nHigh(candles[k]) + nLow(candles[k]) + nClose(candles[k])) / 3;
    const w = Math.max(1, nVol(candles[k]));
    pvSum += tp * w;
    vSum += w;
    tps.push(tp);
    ws.push(w);
  }
  const vwap = vSum ? pvSum / vSum : nClose(candles[i]);
  let varSum = 0;
  for (let j = 0; j < tps.length; j += 1) {
    const d = tps[j] - vwap;
    varSum += ws[j] * d * d;
  }
  const sd = vSum ? Math.sqrt(varSum / vSum) : 0;
  return { vwap, sd, upper1: vwap + sd, lower1: vwap - sd, upper2: vwap + 2 * sd, lower2: vwap - 2 * sd };
}

export function calcPrevDayHighLow(candles, i, market = "NSE_BSE") {
  const curDate = candles[i]?.ts ? getLocalSessionClock(candles[i].ts, market).dateKey : null;
  if (!curDate) return null;
  let prevDate = null;
  let hi = -Infinity;
  let lo = Infinity;
  let close = null;
  for (let k = i - 1; k >= 0; k -= 1) {
    const dk = candles[k]?.ts ? getLocalSessionClock(candles[k].ts, market).dateKey : null;
    if (!dk || dk === curDate) continue;
    if (!prevDate) prevDate = dk;
    if (dk !== prevDate) break;
    hi = Math.max(hi, nHigh(candles[k]));
    lo = Math.min(lo, nLow(candles[k]));
    if (close === null) close = nClose(candles[k]);
  }
  return prevDate ? { dateKey: prevDate, high: hi, low: lo, close } : null;
}

export function calcSessionRange(candles, i, startMin, endMin, market = "NSE_BSE") {
  const curDate = candles[i]?.ts ? getLocalSessionClock(candles[i].ts, market).dateKey : null;
  if (!curDate) return null;
  let hi = -Infinity;
  let lo = Infinity;
  let bars = 0;
  for (let k = i; k >= 0; k -= 1) {
    const clk = candles[k]?.ts ? getLocalSessionClock(candles[k].ts, market) : null;
    if (!clk || clk.dateKey !== curDate) break;
    if (clk.minutes >= startMin && clk.minutes < endMin) {
      hi = Math.max(hi, nHigh(candles[k]));
      lo = Math.min(lo, nLow(candles[k]));
      bars += 1;
    }
  }
  return bars > 0 ? { high: hi, low: lo, mid: (hi + lo) / 2, bars } : null;
}

export function findSwingPivots(candles, i, leftRight = 2, lookback = 45) {
  const highs = [];
  const lows = [];
  const start = Math.max(leftRight, i - lookback);
  const end = i - leftRight;
  for (let k = start; k <= end; k += 1) {
    let isHi = true;
    let isLo = true;
    for (let j = k - leftRight; j <= k + leftRight; j += 1) {
      if (j === k) continue;
      if (nHigh(candles[j]) >= nHigh(candles[k])) isHi = false;
      if (nLow(candles[j]) <= nLow(candles[k])) isLo = false;
    }
    if (isHi) highs.push({ idx: k, price: nHigh(candles[k]) });
    if (isLo) lows.push({ idx: k, price: nLow(candles[k]) });
  }
  return { highs, lows };
}

export function detectFvg(candles, i, lookback = 6, includeCurrent = false) {
  const startK = includeCurrent ? i : i - 1;
  for (let k = startK; k >= Math.max(2, i - lookback); k -= 1) {
    const c0 = candles[k - 2];
    const c2 = candles[k];
    if (nLow(c2) > nHigh(c0)) return { type: "BULL", low: nHigh(c0), high: nLow(c2), idx: k };
    if (nHigh(c2) < nLow(c0)) return { type: "BEAR", low: nHigh(c2), high: nLow(c0), idx: k };
  }
  return null;
}

export function detectOrderBlock(candles, i, lookback = 12) {
  const fvg = detectFvg(candles, i, 5);
  if (!fvg) return null;
  for (let k = fvg.idx - 1; k >= Math.max(0, fvg.idx - lookback); k -= 1) {
    const b = candles[k];
    if (fvg.type === "BULL" && nClose(b) < nOpen(b)) {
      return { type: "BULL", low: nLow(b), high: nHigh(b), idx: k, fvg };
    }
    if (fvg.type === "BEAR" && nClose(b) > nOpen(b)) {
      return { type: "BEAR", low: nLow(b), high: nHigh(b), idx: k, fvg };
    }
  }
  return null;
}

export function detectLiquiditySweep(candles, i, lookback = 15) {
  if (i < lookback + 1) return null;
  let prevHi = -Infinity;
  let prevLo = Infinity;
  for (let k = i - lookback; k < i; k += 1) {
    prevHi = Math.max(prevHi, nHigh(candles[k]));
    prevLo = Math.min(prevLo, nLow(candles[k]));
  }
  const b = candles[i];
  if (nLow(b) < prevLo && nClose(b) > prevLo) return { type: "BULL_SWEEP", level: prevLo };
  if (nHigh(b) > prevHi && nClose(b) < prevHi) return { type: "BEAR_SWEEP", level: prevHi };
  return null;
}

export function detectStructureBreak(candles, i, lookback = 20) {
  const { highs, lows } = findSwingPivots(candles, i, 2, lookback);
  const c = nClose(candles[i]);
  const lastHi = highs[highs.length - 1];
  const lastLo = lows[lows.length - 1];
  const prevHi = highs[highs.length - 2];
  const prevLo = lows[lows.length - 2];
  if (lastHi && c > lastHi.price && nClose(candles[i - 1]) <= lastHi.price) {
    const isChoch = Boolean(prevHi && lastHi.price < prevHi.price);
    return { side: "LONG", type: isChoch ? "CHOCH_BULL" : "BOS_BULL", level: lastHi.price };
  }
  if (lastLo && c < lastLo.price && nClose(candles[i - 1]) >= lastLo.price) {
    const isChoch = Boolean(prevLo && lastLo.price > prevLo.price);
    return { side: "SHORT", type: isChoch ? "CHOCH_BEAR" : "BOS_BEAR", level: lastLo.price };
  }
  return null;
}

export function detectPinBar(candles, i) {
  const b = candles[i];
  const range = nHigh(b) - nLow(b);
  if (range <= 0) return null;
  const body = Math.abs(nClose(b) - nOpen(b));
  const lowerWick = Math.min(nOpen(b), nClose(b)) - nLow(b);
  const upperWick = nHigh(b) - Math.max(nOpen(b), nClose(b));
  if (lowerWick / range >= 0.6 && body / range <= 0.32) return "BULL";
  if (upperWick / range >= 0.6 && body / range <= 0.32) return "BEAR";
  return null;
}

export function detectEngulfing(candles, i) {
  if (i < 1) return null;
  const p = candles[i - 1];
  const b = candles[i];
  const avgV = calcMeanVolume(candles, i, 10);
  const volOk = avgV <= 0 || nVol(b) >= avgV * 1.05;
  if (!volOk) return null;
  if (nClose(p) < nOpen(p) && nClose(b) > nOpen(b) && nClose(b) >= nOpen(p) && nOpen(b) <= nClose(p)) return "BULL";
  if (nClose(p) > nOpen(p) && nClose(b) < nOpen(b) && nClose(b) <= nOpen(p) && nOpen(b) >= nClose(p)) return "BEAR";
  return null;
}

export function detectStarPattern(candles, i) {
  if (i < 2) return null;
  const c0 = candles[i - 2];
  const c1 = candles[i - 1];
  const c2 = candles[i];
  const r1 = nHigh(c1) - nLow(c1);
  const small1 = r1 > 0 && Math.abs(nClose(c1) - nOpen(c1)) / r1 <= 0.38;
  const mid0 = (nOpen(c0) + nClose(c0)) / 2;
  if (small1 && nClose(c0) < nOpen(c0) && nClose(c2) > nOpen(c2) && nClose(c2) > mid0) return "MORNING_STAR";
  if (small1 && nClose(c0) > nOpen(c0) && nClose(c2) < nOpen(c2) && nClose(c2) < mid0) return "EVENING_STAR";
  return null;
}

export function calcVolumeProfile(candles, i, lookback = 40, bins = 16) {
  const start = Math.max(0, i - lookback);
  if (i - start < 8) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = start; k < i; k += 1) {
    lo = Math.min(lo, nLow(candles[k]));
    hi = Math.max(hi, nHigh(candles[k]));
  }
  const span = hi - lo;
  if (span <= 0) return null;
  const step = span / bins;
  const hist = new Array(bins).fill(0);
  let totalVol = 0;
  for (let k = start; k < i; k += 1) {
    const tp = (nHigh(candles[k]) + nLow(candles[k]) + nClose(candles[k])) / 3;
    const bin = Math.min(bins - 1, Math.max(0, Math.floor((tp - lo) / step)));
    const w = Math.max(1, nVol(candles[k]));
    hist[bin] += w;
    totalVol += w;
  }
  let pocBin = 0;
  for (let b = 1; b < bins; b += 1) if (hist[b] > hist[pocBin]) pocBin = b;
  // 70% value area expansion around POC
  let areaVol = hist[pocBin];
  let lowBin = pocBin;
  let highBin = pocBin;
  const target = totalVol * 0.7;
  while (areaVol < target && (lowBin > 0 || highBin < bins - 1)) {
    const nextLow = lowBin > 0 ? hist[lowBin - 1] : -1;
    const nextHigh = highBin < bins - 1 ? hist[highBin + 1] : -1;
    if (nextHigh >= nextLow && highBin < bins - 1) {
      highBin += 1;
      areaVol += hist[highBin];
    } else if (lowBin > 0) {
      lowBin -= 1;
      areaVol += hist[lowBin];
    } else break;
  }
  return {
    poc: lo + (pocBin + 0.5) * step,
    val: lo + lowBin * step,
    vah: lo + (highBin + 1) * step,
  };
}
