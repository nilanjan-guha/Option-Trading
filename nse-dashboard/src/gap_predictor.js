import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chatJsonWithFreeLLM, getAiRouterStatus, isLlmInCooldown, searchWithFreeLLM } from "./ai_router.js";
import { fetchFuturesInstitutionalFlow } from "./futures_flow.js";
import { getTimingOrderFlowBoost, verifyPendingTimingSnapshots } from "./timing_watcher.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const GAP_MEMORY_FILE = path.join(__dirname, "..", "data", "gap_predictions.json");
const GAP_CANDLE_STATS_FILE = path.join(__dirname, "..", "data", "gap_candle_stats.json");
const VAULT_DIR = path.join(__dirname, "..", "data", "historical_vault");
const GAP_MODEL_VERSION = 4;

const GLOBAL_SYMBOLS = [
  { key: "SP500_FUT", label: "S&P 500 Fut", yahoo: "ES=F", group: "US_FUT", is24h: true, weight: 0.25 },
  { key: "NASDAQ_FUT", label: "Nasdaq Fut", yahoo: "NQ=F", group: "US_FUT", is24h: true, weight: 0.15 },
  { key: "DOW", label: "Dow Jones", yahoo: "^DJI", group: "US_CASH", weight: 0.35 },
  { key: "SP500", label: "S&P 500", yahoo: "^GSPC", group: "US_CASH", weight: 0.25 },
  { key: "NASDAQ", label: "Nasdaq", yahoo: "^IXIC", group: "US_CASH", weight: 0.15 },
  { key: "FTSE", label: "FTSE 100", yahoo: "^FTSE", group: "EUROPE", weight: 0.15 },
  { key: "NIKKEI", label: "Nikkei 225", yahoo: "^N225", group: "ASIA", requiresFreshSession: true, weight: 0.45 },
  { key: "HANGSENG", label: "Hang Seng", yahoo: "^HSI", group: "ASIA", requiresFreshSession: true, weight: 0.35 },
  { key: "BRENT", label: "Brent Crude", yahoo: "BZ=F", group: "OIL", inverse: true, is24h: true, weight: 0 },
  { key: "WTI", label: "WTI Crude", yahoo: "CL=F", group: "OIL", inverse: true, is24h: true, weight: 0 },
  { key: "USDINR", label: "USD/INR", yahoo: "USDINR=X", group: "FX", inverse: true, is24h: true, weight: 0 },
  { key: "USVIX", label: "CBOE VIX", yahoo: "^VIX", group: "VOL", inverse: true, weight: 0 },
  { key: "US10Y", label: "US 10Y Yield", yahoo: "^TNX", group: "RATES", inverse: true, weight: 0 },
  { key: "GOLD", label: "Gold Futures", yahoo: "GC=F", group: "COMMODITY", is24h: true, weight: 0 },
];

export const gapPredictorState = {
  isScanning: false,
  lastScanAt: null,
  lastGlobalSyncAt: 0,
  lastLlmNewsAt: 0,
  lastCalibAt: 0,
  lastPreviewAt: 0,
  globalCache: [],
  empiricalCalibration: null,
  intradayPreview: null,
};

export function getGapWindowState(nowDate = new Date()) {
  const istStr = nowDate.toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" });
  const istUs = new Date(nowDate.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const day = istUs.getDay(); // 0=Sun, 6=Sat
  const isWeekday = day >= 1 && day <= 5;
  const date = istStr.slice(0, 10);
  const time = istStr.slice(11, 16);
  const hhmm = Number(time.replace(":", ""));

  if (isWeekday && hhmm >= 915 && hhmm < 1500) {
    return { visible: false, mode: "HIDDEN_INTRADAY", date, time, hhmm, isWeekday, label: "INTRADAY ACTIVE" };
  }
  if (isWeekday && hhmm >= 1500 && hhmm <= 1530) {
    return { visible: true, mode: "LIVE_PRE_CLOSE_SCAN", date, time, hhmm, isWeekday, label: "3PM PRE-CLOSE DEEP SCAN" };
  }
  return { visible: true, mode: "POST_CLOSE_PREDICTOR", date, time, hhmm, isWeekday, label: "NEXT SESSION OUTLOOK" };
}

let _gapMemCache = { mtimeMs: 0, data: null };

function cleanNewsList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((x) => String(x || "").replace(/:\s*undefined$/i, "").replace(/\bundefined\b/g, "").trim())
    .filter((x) => x.length > 3);
}

export function loadGapMemory() {
  try {
    if (fs.existsSync(GAP_MEMORY_FILE)) {
      const stat = fs.statSync(GAP_MEMORY_FILE);
      if (_gapMemCache.data && _gapMemCache.mtimeMs === stat.mtimeMs) {
        return _gapMemCache.data;
      }
      const parsed = JSON.parse(fs.readFileSync(GAP_MEMORY_FILE, "utf8"));
      if (parsed?.activePrediction?.economicNews) {
        parsed.activePrediction.economicNews = cleanNewsList(parsed.activePrediction.economicNews);
      }
      const out = {
        activePrediction: parsed.activePrediction || null,
        history: Array.isArray(parsed.history) ? parsed.history : [],
        historicalStats: parsed.historicalStats || null,
        recentGapDays: Array.isArray(parsed.recentGapDays) ? parsed.recentGapDays : [],
        empiricalRelation: parsed.empiricalRelation || null,
        updatedAt: parsed.updatedAt || null,
      };
      _gapMemCache = { mtimeMs: stat.mtimeMs, data: out };
      return out;
    }
  } catch {
    // ignore corrupt gap file
  }
  return { activePrediction: null, history: [], historicalStats: null, recentGapDays: [], empiricalRelation: null, updatedAt: null };
}

export function saveGapMemory(mem) {
  try {
    fs.writeFileSync(GAP_MEMORY_FILE, JSON.stringify(mem, null, 2), "utf8");
    const stat = fs.statSync(GAP_MEMORY_FILE);
    _gapMemCache = { mtimeMs: stat.mtimeMs, data: mem };
  } catch {
    // ignore write error
  }
}

/**
 * Fetch exact 1-day and 5-day global quote using range=5d bars (avoids Yahoo range=2d chartPreviousClose distortion).
 */
async function fetchYahooQuick(yahooSym) {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=1d&range=5d`;
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return null;
    const json = await r.json();
    const res = json?.chart?.result?.[0];
    const meta = res?.meta;
    if (!res || !meta) return null;

    const ts = res.timestamp || [];
    const closes = res.indicators?.quote?.[0]?.close || [];
    const bars = [];
    for (let i = 0; i < ts.length; i++) {
      const val = Number(closes[i]);
      if (Number.isFinite(val) && val > 0) {
        bars.push({
          date: new Date(ts[i] * 1000).toISOString().slice(0, 10),
          close: val,
        });
      }
    }

    const last = Number(meta.regularMarketPrice ?? bars[bars.length - 1]?.close ?? 0);
    if (!Number.isFinite(last) || last <= 0) return null;

    const mktDate = meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString().slice(0, 10) : bars[bars.length - 1]?.date || "";
    const lastBarDate = bars[bars.length - 1]?.date || "";
    const prev =
      bars.length >= 2 && lastBarDate === mktDate
        ? bars[bars.length - 2].close
        : bars.length >= 1
          ? bars[bars.length - 1].close
          : Number(meta.chartPreviousClose ?? last);

    const prev5 = bars[0]?.close ?? prev;
    const pChange = prev > 0 ? Number((((last - prev) / prev) * 100).toFixed(2)) : 0;
    const weekChange = prev5 > 0 ? Number((((last - prev5) / prev5) * 100).toFixed(2)) : 0;

    return {
      last: Number(last.toFixed(2)),
      prevClose: Number(prev.toFixed(2)),
      pChange,
      weekChange,
      mktDate,
    };
  } catch {
    return null;
  }
}

async function fetchYahooDailySeries(yahooSym, range = "6mo") {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=1d&range=${range}`;
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(6500),
    });
    if (!r.ok) return [];
    const json = await r.json();
    const res = json?.chart?.result?.[0];
    if (!res) return [];
    const ts = res.timestamp || [];
    const q = res.indicators?.quote?.[0] || {};
    const map = new Map();
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
      if (o == null || c == null || c <= 0) continue;
      const d = new Date(ts[i] * 1000).toISOString().slice(0, 10);
      map.set(d, { d, o: Number(o), h: Number(h), l: Number(l), c: Number(c) });
    }
    const arr = [...map.values()].sort((a, b) => a.d.localeCompare(b.d));
    for (let i = 1; i < arr.length; i++) {
      arr[i].ret = ((arr[i].c - arr[i - 1].c) / arr[i - 1].c) * 100;
      arr[i].gap = ((arr[i].o - arr[i - 1].c) / arr[i - 1].c) * 100;
      arr[i].closePos = (arr[i].c - arr[i].l) / Math.max(0.01, arr[i].h - arr[i].l);
    }
    return arr;
  } catch {
    return [];
  }
}

function pearsonCorr(xs, ys) {
  const n = xs.length;
  if (n < 12) return 0;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  return Number((num / Math.sqrt(dx2 * dy2 || 1)).toFixed(3));
}

function getLatestBeforeDate(arr, dateStr) {
  for (let j = arr.length - 1; j >= 1; j--) {
    if (arr[j].d < dateStr) {
      const diffDays = (new Date(dateStr) - new Date(arr[j].d)) / 86_400_000;
      if (diffDays <= 4) return arr[j];
      break;
    }
  }
  return null;
}

/**
 * Empirically compute real Global Market + Crude Oil correlation against Indian index gaps (last 6 months).
 * Runs in background / refreshes every 6h so UI displays measured statistical facts rather than guesses.
 */
async function refreshEmpiricalGlobalRelation(force = false) {
  const now = Date.now();
  if (!force && gapPredictorState.empiricalCalibration && now - gapPredictorState.lastCalibAt < 6 * 3600_000) {
    return gapPredictorState.empiricalCalibration;
  }

  const keys = {
    NIFTY: "^NSEI",
    BANKNIFTY: "^NSEBANK",
    SP500: "^GSPC",
    DOW: "^DJI",
    NASDAQ: "^IXIC",
    NIKKEI: "^N225",
    HANGSENG: "^HSI",
    BRENT: "BZ=F",
    USDINR: "USDINR=X",
    USVIX: "^VIX",
  };
  const entries = await Promise.all(Object.entries(keys).map(async ([k, y]) => [k, await fetchYahooDailySeries(y, "1y")]));
  const series = Object.fromEntries(entries);
  const nifty = series.NIFTY || [];
  const bn = series.BANKNIFTY || [];
  if (nifty.length < 25) return gapPredictorState.empiricalCalibration;

  const corrWithOvernight = (gArr, sameMorning = false) => {
    const xs = [];
    const ys = [];
    const byD = new Map(gArr.map((x) => [x.d, x]));
    for (let i = 2; i < nifty.length; i++) {
      const row = sameMorning ? byD.get(nifty[i].d) : getLatestBeforeDate(gArr, nifty[i].d);
      if (!row || row.ret == null || nifty[i].gap == null) continue;
      xs.push(row.ret);
      ys.push(nifty[i].gap);
    }
    return { n: xs.length, r: pearsonCorr(xs, ys) };
  };

  // Measure Crude Oil shock buckets on NIFTY & BANKNIFTY
  const oilImpactFor = (idxArr) => {
    const brent = series.BRENT || [];
    const spikeGaps = [];
    const dropGaps = [];
    for (let i = 2; i < idxArr.length; i++) {
      const br = getLatestBeforeDate(brent, idxArr[i].d);
      if (!br || br.ret == null || idxArr[i].gap == null) continue;
      if (br.ret >= 1.5) spikeGaps.push(idxArr[i].gap);
      else if (br.ret <= -1.5) dropGaps.push(idxArr[i].gap);
    }
    const avg = (a) => (a.length ? Number((a.reduce((s, v) => s + v, 0) / a.length).toFixed(3)) : 0);
    return {
      spikeCount: spikeGaps.length,
      spikeAvgGapPct: avg(spikeGaps),
      dropCount: dropGaps.length,
      dropAvgGapPct: avg(dropGaps),
    };
  };

  // Validate calibrated model over rolling 6 months on NIFTY
  let evalN = 0;
  let allHit = 0;
  let strongN = 0;
  let strongHit = 0;
  const recentVerified = [];
  for (let i = 6; i < nifty.length; i++) {
    const d = nifty[i].d;
    const prev = nifty[i - 1];
    const dow = getLatestBeforeDate(series.DOW || [], d);
    const sp = getLatestBeforeDate(series.SP500 || [], d);
    const nq = getLatestBeforeDate(series.NASDAQ || [], d);
    const br = getLatestBeforeDate(series.BRENT || [], d);
    const usv = getLatestBeforeDate(series.USVIX || [], d);
    const inr = getLatestBeforeDate(series.USDINR || [], d);
    if (!sp || !dow || prev.closePos == null || nifty[i].gap == null) continue;

    const eq = (dow.ret * 0.4 + sp.ret * 0.35 + (nq?.ret || 0) * 0.25) * 22;
    const vixS = usv ? Math.max(-18, Math.min(18, -usv.ret * 1.4)) : 0;
    const oilS = br ? Math.max(-18, Math.min(18, -br.ret * 2.6 - (br.c >= 85 && br.ret >= 0.8 ? 5 : 0))) : 0;
    const fxS = inr ? Math.max(-10, Math.min(10, -inr.ret * 12)) : 0;
    const clsS = (prev.closePos - 0.5) * 20;
    const trS = Math.max(-8, Math.min(8, (((prev.c - nifty[i - 6].c) / nifty[i - 6].c) * 100) * 2.5));
    const score = Math.max(-42, Math.min(42, eq)) + vixS + oilS + fxS + clsS + trS;
    const gap = nifty[i].gap;

    evalN += 1;
    const isHit = Math.sign(score) === Math.sign(gap) || Math.abs(gap) < 0.04;
    if (isHit) allHit += 1;
    if (Math.abs(score) >= 18) {
      strongN += 1;
      if ((score > 0 && gap > 0) || (score < 0 && gap < 0)) strongHit += 1;
    }
    if (i >= nifty.length - 8) {
      recentVerified.push({
        date: d,
        predicted: score >= 18 ? "GAP_UP" : score <= -18 ? "GAP_DOWN" : score >= 0 ? "FLAT_UP" : "FLAT_DOWN",
        actualGapPct: Number(gap.toFixed(2)),
        verdict: isHit ? "HIT" : "MISS",
      });
    }
  }

  const calib = {
    daysAnalyzed: nifty.length,
    updatedAt: new Date().toLocaleTimeString("en-IN"),
    correlations: {
      NIKKEI_MORNING: corrWithOvernight(series.NIKKEI || [], true),
      HANGSENG_MORNING: corrWithOvernight(series.HANGSENG || [], true),
      DOW_OVERNIGHT: corrWithOvernight(series.DOW || [], false),
      SP500_OVERNIGHT: corrWithOvernight(series.SP500 || [], false),
      NASDAQ_OVERNIGHT: corrWithOvernight(series.NASDAQ || [], false),
      USVIX_OVERNIGHT: corrWithOvernight(series.USVIX || [], false),
      BRENT_OIL: corrWithOvernight(series.BRENT || [], false),
      USDINR: corrWithOvernight(series.USDINR || [], false),
    },
    crudeImpact: {
      NIFTY: oilImpactFor(nifty),
      BANKNIFTY: oilImpactFor(bn),
    },
    modelAccuracy: {
      daysTested: evalN,
      overallHitPct: evalN ? Number(((allHit / evalN) * 100).toFixed(1)) : 0,
      highConvDays: strongN,
      highConvHitPct: strongN ? Number(((strongHit / strongN) * 100).toFixed(1)) : 0,
      recentChecks: recentVerified.reverse(),
    },
  };

  gapPredictorState.empiricalCalibration = calib;
  gapPredictorState.lastCalibAt = now;
  return calib;
}

export async function fetchGlobalMacroCues(force = false) {
  const now = Date.now();
  if (!force && gapPredictorState.globalCache.length && now - gapPredictorState.lastGlobalSyncAt < 180_000) {
    return gapPredictorState.globalCache;
  }
  const results = await Promise.all(
    GLOBAL_SYMBOLS.map(async (item) => {
      const q = await fetchYahooQuick(item.yahoo);
      return q ? { ...item, ...q } : { ...item, last: null, prevClose: null, pChange: 0, weekChange: 0, mktDate: "" };
    })
  );
  gapPredictorState.globalCache = results;
  gapPredictorState.lastGlobalSyncAt = now;
  return results;
}

/**
 * Quantify Brent & WTI Crude Oil's asymmetric impact on India equity indices.
 */
export function computeCrudeOilImpact(globalCues = [], symbol = "NIFTY") {
  const brent = globalCues.find((g) => g.key === "BRENT");
  const wti = globalCues.find((g) => g.key === "WTI");
  const oilPrice = brent?.last ?? wti?.last ?? null;
  const oilChg = Number(brent?.pChange ?? wti?.pChange ?? 0);
  const oilWeekChg = Number(brent?.weekChange ?? wti?.weekChange ?? 0);

  let levelRegime = "NEUTRAL ($70-$80)";
  let levelPenalty = 0;
  if (oilPrice != null) {
    if (oilPrice >= 88) {
      levelRegime = "HIGH STRESS (>$88)";
      levelPenalty = oilChg > 0.4 ? -6 : oilChg < -1.5 ? 4 : -2;
    } else if (oilPrice >= 80) {
      levelRegime = "ELEVATED ($80-$88)";
      levelPenalty = oilChg > 0.8 ? -4 : oilChg < -1.5 ? 3 : 0;
    } else if (oilPrice < 70) {
      levelRegime = "LOW RELIEF (<$70)";
      levelPenalty = 2;
    }
  }

  // BANKNIFTY reacts more strongly to imported crude inflation/RBI rate sensitivity
  const sens = symbol === "BANKNIFTY" ? 3.2 : 2.6;
  const moveScore = Math.max(-16, Math.min(16, -oilChg * sens));
  const weekDriftScore = Math.max(-4, Math.min(4, -oilWeekChg * 0.45));
  const oilScore = Math.max(-20, Math.min(20, Math.round(moveScore + levelPenalty + weekDriftScore)));

  const indiaBias = oilScore >= 4 ? "BULLISH TAILWIND" : oilScore <= -4 ? "BEARISH HEADWIND" : "NEUTRAL";
  const note =
    oilPrice != null
      ? `Brent $${brent?.last ?? "--"} (${oilChg >= 0 ? "+" : ""}${oilChg}% 1D, ${oilWeekChg >= 0 ? "+" : ""}${oilWeekChg}% 5D) · ${levelRegime} → ${indiaBias}`
      : "Crude quotes unavailable";

  return {
    brentLast: brent?.last ?? null,
    brentChg: brent?.pChange ?? 0,
    wtiLast: wti?.last ?? null,
    wtiChg: wti?.pChange ?? 0,
    weekChg: oilWeekChg,
    levelRegime,
    indiaBias,
    oilScore,
    note,
  };
}

/**
 * Group 5m index candles by session date and compute daily Gap-Up/Down history & follow-through probabilities.
 */
export function buildHistoricalGapAnalysis(candles = []) {
  const byDay = new Map();
  for (const c of candles) {
    const day = String(c.ts).slice(0, 10);
    if (!day) continue;
    if (!byDay.has(day)) {
      byDay.set(day, { date: day, open: c.o, high: c.h, low: c.l, close: c.c, bars: 1 });
    } else {
      const d = byDay.get(day);
      d.high = Math.max(d.high, c.h);
      d.low = Math.min(d.low, c.l);
      d.close = c.c;
      d.bars += 1;
    }
  }

  const days = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  const dailyGaps = [];
  let gapUpDays = 0;
  let gapDownDays = 0;
  let flatDays = 0;
  let strongCloseNextGapUp = 0;
  let strongCloseCount = 0;
  let weakCloseNextGapDown = 0;
  let weakCloseCount = 0;

  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    const prev = i > 0 ? days[i - 1] : null;
    const prevClose = prev ? prev.close : d.open;
    const gapPts = Number((d.open - prevClose).toFixed(2));
    const gapPct = prevClose > 0 ? Number(((gapPts / prevClose) * 100).toFixed(2)) : 0;
    const gapType = gapPct >= 0.22 ? "GAP_UP" : gapPct <= -0.22 ? "GAP_DOWN" : "FLAT";
    const range = Math.max(d.high - d.low, 0.5);
    const closeStrength = Number(((d.close - d.low) / range).toFixed(2));
    const dayReturnPct = prevClose > 0 ? Number((((d.close - prevClose) / prevClose) * 100).toFixed(2)) : 0;

    if (i > 0) {
      if (gapType === "GAP_UP") gapUpDays += 1;
      else if (gapType === "GAP_DOWN") gapDownDays += 1;
      else flatDays += 1;

      const prevRange = Math.max(prev.high - prev.low, 0.5);
      const prevCloseStr = (prev.close - prev.low) / prevRange;
      if (prevCloseStr >= 0.7 && prev.close > prev.open) {
        strongCloseCount += 1;
        if (gapPct > 0.05) strongCloseNextGapUp += 1;
      }
      if (prevCloseStr <= 0.3 && prev.close < prev.open) {
        weakCloseCount += 1;
        if (gapPct < -0.05) weakCloseNextGapDown += 1;
      }
    }

    dailyGaps.push({
      date: d.date,
      open: d.open,
      close: d.close,
      prevClose,
      gapPts,
      gapPct,
      gapType,
      closeStrength,
      dayReturnPct,
    });
  }

  return {
    days,
    dailyGaps,
    stats: {
      totalDays: Math.max(0, days.length - 1),
      gapUpDays,
      gapDownDays,
      flatDays,
      strongCloseGapUpProb: strongCloseCount > 0 ? Math.round((strongCloseNextGapUp / strongCloseCount) * 100) : 60,
      weakCloseGapDownProb: weakCloseCount > 0 ? Math.round((weakCloseNextGapDown / weakCloseCount) * 100) : 60,
    },
  };
}

/**
 * Verify prior-session prediction once a newer trading session opens across NIFTY, BANKNIFTY & SENSEX,
 * tracking exact Prev Close -> Actual 09:15 Open (Gap Pts / %) AND Close vs Prev Close, plus point error.
 */
export function verifyPendingGapPrediction(candlesInput = {}) {
  const candlesBySym = Array.isArray(candlesInput)
    ? { NIFTY: candlesInput }
    : (candlesInput && typeof candlesInput === "object" ? candlesInput : {});
  const niftyCandles = candlesBySym.NIFTY || Object.values(candlesBySym)[0] || [];
  if (!Array.isArray(niftyCandles) || niftyCandles.length < 2) return null;

  verifyPendingTimingSnapshots(candlesBySym);
  const mem = loadGapMemory();
  let changed = false;

  const evalDirectionHit = (predDir, actualGapPct) =>
    (predDir.includes("UP") && actualGapPct > 0.05) ||
    (predDir.includes("DOWN") && actualGapPct < -0.05) ||
    (predDir === "FLAT" && Math.abs(actualGapPct) < 0.25);

  const buildSymDayMap = (arr = []) => {
    const { days } = buildHistoricalGapAnalysis(arr);
    return new Map(days.map((d) => [d.date, d]));
  };

  // Backfill legacy single-index history row with exact NIFTY/BANKNIFTY/SENSEX Open/Close/PrevClose details,
  // and keep latest settled row's actualClose / day-move updated as the session unfolds.
  if (mem.history.length > 0) {
    const latestHist = mem.history[0];
    const targetDate = latestHist?.targetSession;
    const baseDate = latestHist?.basedOnDate;
    if (targetDate && !latestHist.indices && Object.keys(candlesBySym).length) {
      const rebuilt = {};
      let hCnt = 0;
      let tCnt = 0;
      const baseDir = latestHist.predicted || "FLAT";
      for (const [sym, arr] of Object.entries(candlesBySym)) {
        const dMap = buildSymDayMap(arr);
        const baseBar = dMap.get(baseDate);
        const targetBar = dMap.get(targetDate);
        if (!baseBar || !targetBar) continue;
        const prevClose = Number(baseBar.close.toFixed(2));
        const actualOpen = Number(targetBar.open.toFixed(2));
        const actualClose = Number(targetBar.close.toFixed(2));
        const actualGapPts = Number((actualOpen - prevClose).toFixed(2));
        const actualGapPct = prevClose > 0 ? Number(((actualGapPts / prevClose) * 100).toFixed(2)) : 0;
        const actualDayPts = Number((actualClose - prevClose).toFixed(2));
        const actualDayPct = prevClose > 0 ? Number(((actualDayPts / prevClose) * 100).toFixed(2)) : 0;
        const actualDir = actualGapPct >= 0.22 ? "GAP_UP" : actualGapPct <= -0.22 ? "GAP_DOWN" : "FLAT";
        const predPts = sym === "NIFTY" ? Math.round((prevClose * (latestHist.estGapPct || 0)) / 100) : Math.round((prevClose * (latestHist.estGapPct || 0)) / 100);
        const hit = baseDir === actualDir || evalDirectionHit(baseDir, actualGapPct);
        rebuilt[sym] = {
          symbol: sym,
          predictedDir: baseDir,
          probabilityPct: latestHist.probabilityPct ?? 60,
          predictedPts: predPts,
          predictedPct: latestHist.estGapPct ?? 0,
          prevClose,
          actualOpen,
          actualClose,
          actualGapPts,
          actualGapPct,
          actualDayPts,
          actualDayPct,
          actualDir,
          ptsError: Number((actualGapPts - predPts).toFixed(1)),
          verdict: hit ? "HIT" : "MISS",
        };
        tCnt += 1;
        if (hit) hCnt += 1;
      }
      if (tCnt > 0) {
        const nRow = rebuilt.NIFTY || Object.values(rebuilt)[0];
        latestHist.prevClose = nRow.prevClose;
        latestHist.actualOpen = nRow.actualOpen;
        latestHist.actualClose = nRow.actualClose;
        latestHist.actualDayPts = nRow.actualDayPts;
        latestHist.actualDayPct = nRow.actualDayPct;
        latestHist.predictedPts = nRow.predictedPts;
        latestHist.ptsError = nRow.ptsError;
        latestHist.indexHits = hCnt;
        latestHist.indexTotal = tCnt;
        latestHist.indices = rebuilt;
        changed = true;
      }
    }
    if (targetDate && latestHist.indices) {
      for (const [sym, entry] of Object.entries(latestHist.indices)) {
        const dMap = buildSymDayMap(candlesBySym[sym] || []);
        const targetBar = dMap.get(targetDate);
        const baseBar = dMap.get(baseDate);
        const refPrev = baseBar?.close ?? entry.prevClose;
        if (targetBar && refPrev > 0 && targetBar.close !== entry.actualClose) {
          entry.actualClose = Number(targetBar.close.toFixed(2));
          entry.actualDayPts = Number((targetBar.close - refPrev).toFixed(2));
          entry.actualDayPct = Number((((targetBar.close - refPrev) / refPrev) * 100).toFixed(2));
          if (sym === "NIFTY") {
            latestHist.actualClose = entry.actualClose;
            latestHist.actualDayPts = entry.actualDayPts;
            latestHist.actualDayPct = entry.actualDayPct;
          }
          changed = true;
        }
      }
    }
  }

  const active = mem.activePrediction;
  if (!active || !active.basedOnDate) {
    if (changed) saveGapMemory(mem);
    return mem;
  }

  const niftyDays = buildHistoricalGapAnalysis(niftyCandles).days;
  const nextNiftyDay = niftyDays.find((d) => d.date > active.basedOnDate);
  if (!nextNiftyDay) {
    if (changed) saveGapMemory(mem);
    return mem;
  }

  const targetDate = nextNiftyDay.date;
  const perIndex = {};
  const srcIndices = Object.keys(active.indices || {}).length
    ? active.indices
    : active.niftyPrediction
      ? { NIFTY: active.niftyPrediction }
      : {};

  let idxHits = 0;
  let idxTotal = 0;
  for (const [sym, predIdx] of Object.entries(srcIndices)) {
    const symDays = buildHistoricalGapAnalysis(candlesBySym[sym] || niftyCandles).days;
    const prevDayBar = symDays.find((d) => d.date === active.basedOnDate) || symDays.filter((d) => d.date < targetDate).slice(-1)[0];
    const nextDayBar = symDays.find((d) => d.date === targetDate);
    if (!nextDayBar) continue;

    const prevClose = Number((prevDayBar?.close ?? predIdx.closeSpot ?? nextDayBar.open).toFixed(2));
    const actualOpen = Number(nextDayBar.open.toFixed(2));
    const actualClose = Number(nextDayBar.close.toFixed(2));
    const actualGapPts = Number((actualOpen - prevClose).toFixed(2));
    const actualGapPct = prevClose > 0 ? Number(((actualGapPts / prevClose) * 100).toFixed(2)) : 0;
    const actualDayPts = Number((actualClose - prevClose).toFixed(2));
    const actualDayPct = prevClose > 0 ? Number(((actualDayPts / prevClose) * 100).toFixed(2)) : 0;
    const actualDir = actualGapPct >= 0.22 ? "GAP_UP" : actualGapPct <= -0.22 ? "GAP_DOWN" : "FLAT";
    const predictedDir = predIdx?.direction || "FLAT";
    const predictedPts = Number(predIdx?.estGapPts ?? 0);
    const predictedPct = Number(predIdx?.estGapPct ?? 0);
    const hit = predictedDir === actualDir || evalDirectionHit(predictedDir, actualGapPct);
    const ptsError = Number((actualGapPts - predictedPts).toFixed(1));

    perIndex[sym] = {
      symbol: sym,
      modelVersion: active.modelVersion || 1,
      predictedDir,
      probabilityPct: predIdx?.probabilityPct ?? 55,
      predictedPts,
      predictedPct,
      prevClose,
      actualOpen,
      actualClose,
      actualGapPts,
      actualGapPct,
      actualDayPts,
      actualDayPct,
      actualDir,
      ptsError,
      drivers: predIdx?.factors || null,
      verdict: hit ? "HIT" : "MISS",
    };
    idxTotal += 1;
    if (hit) idxHits += 1;
  }

  const niftyCheck = perIndex.NIFTY || Object.values(perIndex)[0];
  if (!niftyCheck) return mem;

  const settled = {
    modelVersion: active.modelVersion || 1,
    basedOnDate: active.basedOnDate,
    targetSession: targetDate,
    predicted: niftyCheck.predictedDir,
    probabilityPct: niftyCheck.probabilityPct,
    predictedPts: niftyCheck.predictedPts,
    estGapPct: niftyCheck.predictedPct,
    prevClose: niftyCheck.prevClose,
    actualOpen: niftyCheck.actualOpen,
    actualClose: niftyCheck.actualClose,
    actualDirection: niftyCheck.actualDir,
    actualGapPct: niftyCheck.actualGapPct,
    actualGapPts: niftyCheck.actualGapPts,
    actualDayPts: niftyCheck.actualDayPts,
    actualDayPct: niftyCheck.actualDayPct,
    ptsError: niftyCheck.ptsError,
    verdict: niftyCheck.verdict,
    indexHits: idxHits,
    indexTotal: idxTotal,
    indices: perIndex,
    driverSummary: active.aiOutlook || null,
    verifiedAt: new Date().toLocaleString("en-IN"),
  };

  const alreadyLogged = mem.history.some((h) => h.basedOnDate === settled.basedOnDate && h.targetSession === settled.targetSession);
  if (!alreadyLogged) {
    mem.history.unshift(settled);
    mem.history = mem.history.slice(0, 60);
  }
  mem.activePrediction = null;
  mem.updatedAt = new Date().toLocaleString("en-IN");
  saveGapMemory(mem);
  return mem;
}

function getNextTradingSessionDate(baseDateStr) {
  const d = new Date(`${baseDateStr}T12:00:00Z`);
  do {
    d.setUTCDate(d.getUTCDate() + 1);
  } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

let _vaultCandleProbCache = { statsVersion: 2, filesCount: 0, bySymbol: null };
const VAULT_CANDLE_STATS_VERSION = 2;

function pctOf(part, whole) {
  return whole > 0 ? Number(((part / whole) * 100).toFixed(1)) : 0;
}

/**
 * Dynamically scan all intraday 5m timestamps across data/historical_vault/*.json,
 * walk-forward validate persistent Green->GapUp & Red->GapDown timings (Train vs OOS),
 * compute multi-candle confluence probabilities & weekday bias, and record recent matched dates.
 */
export function getVaultCandleProbabilityStats(symbols = ["NIFTY", "BANKNIFTY", "SENSEX"]) {
  let vaultFiles = [];
  try {
    vaultFiles = fs.existsSync(VAULT_DIR) ? fs.readdirSync(VAULT_DIR).filter((f) => f.endsWith(".json")).sort() : [];
  } catch {
    vaultFiles = [];
  }
  const fCount = vaultFiles.length;
  if (_vaultCandleProbCache.bySymbol && _vaultCandleProbCache.filesCount === fCount && _vaultCandleProbCache.statsVersion === VAULT_CANDLE_STATS_VERSION) {
    return _vaultCandleProbCache.bySymbol;
  }

  try {
    if (fs.existsSync(GAP_CANDLE_STATS_FILE)) {
      const diskStats = JSON.parse(fs.readFileSync(GAP_CANDLE_STATS_FILE, "utf8"));
      if (diskStats?.statsVersion === VAULT_CANDLE_STATS_VERSION && diskStats?.filesCount === fCount && diskStats?.bySymbol) {
        _vaultCandleProbCache = { statsVersion: VAULT_CANDLE_STATS_VERSION, filesCount: fCount, bySymbol: diskStats.bySymbol };
        return diskStats.bySymbol;
      }
    }
  } catch {
    // recompute cleanly
  }

  const anchorSlots = ["15:00", "15:05", "15:15", "15:20", "15:25"];
  const trapGuardSlots = new Set(["15:00", "15:25"]);
  const bySymbol = {};

  for (const sym of symbols) {
    const symFiles = vaultFiles.filter((f) => f.startsWith(`${sym}_`));
    const byDay = new Map();
    for (const fn of symFiles) {
      try {
        const p = JSON.parse(fs.readFileSync(path.join(VAULT_DIR, fn), "utf8"));
        const dayBars = new Map();
        for (const c of p.idxCandles || []) {
          const d = String(c.ts).slice(0, 10);
          if (!dayBars.has(d)) dayBars.set(d, []);
          dayBars.get(d).push(c);
        }
        for (const [d, bars] of dayBars) {
          if (!byDay.has(d) && bars.length >= 25) byDay.set(d, bars);
        }
      } catch {
        // skip corrupt vault unit
      }
    }

    const days = [...byDay.keys()].sort();
    const pairs = [];
    for (let i = 0; i < days.length - 1; i++) {
      const d0 = days[i];
      const d1 = days[i + 1];
      if ((new Date(d1) - new Date(d0)) / 86_400_000 > 4) continue;
      const b0 = byDay.get(d0);
      const b1 = byDay.get(d1);
      const close0 = b0[b0.length - 1].c;
      const open1 = b1[0].o;
      if (!(close0 > 0) || !(open1 > 0)) continue;
      const gapPts = Number((open1 - close0).toFixed(1));
      const gapPct = Number((((open1 - close0) / close0) * 100).toFixed(2));
      const isUp = gapPct > 0.05;
      const isDn = gapPct < -0.05;
      const hi = Math.max(...b0.map((x) => x.h));
      const lo = Math.min(...b0.map((x) => x.l));
      const cPos = (close0 - lo) / Math.max(1, hi - lo);
      const wd = new Date(`${d0}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
      const byT = new Map(b0.map((b) => [String(b.ts).slice(11, 16), b]));
      pairs.push({ d0, d1, wd, b0, close0, open1, gapPts, gapPct, isUp, isDn, cPos, byT });
    }

    const totalPairs = pairs.length;
    const splitIdx = Math.floor(totalPairs * 0.65);
    const allSlots = new Map();
    const trainSlots = new Map();
    const oosSlots = new Map();
    const wkCounts = {};
    const patterns = {
      streak3G: { n: 0, hit: 0, dates: [] },
      bot20Red: { n: 0, hit: 0, dates: [] },
      top20Green: { n: 0, hit: 0, dates: [] },
    };

    let baseUp = 0;
    let baseDn = 0;
    let trN = 0;
    let trUp = 0;
    let trDn = 0;
    let oosN = 0;
    let oosUp = 0;
    let oosDn = 0;

    const addSlotBar = (map, t, bar, pair) => {
      if (!map.has(t)) {
        map.set(t, { gN: 0, gUp: 0, sgN: 0, sgUp: 0, rN: 0, rDn: 0, srN: 0, srDn: 0, gDates: [], rDates: [] });
      }
      const sc = map.get(t);
      const br = Math.abs(bar.c - bar.o) / Math.max(bar.h - bar.l, 0.01);
      if (bar.c > bar.o) {
        sc.gN += 1;
        if (pair.isUp) {
          sc.gUp += 1;
          sc.gDates.push({ d0: pair.d0, d1: pair.d1, wd: pair.wd, gapPts: pair.gapPts, gapPct: pair.gapPct });
        }
        if (br >= 0.6) {
          sc.sgN += 1;
          if (pair.isUp) sc.sgUp += 1;
        }
      } else if (bar.c < bar.o) {
        sc.rN += 1;
        if (pair.isDn) {
          sc.rDn += 1;
          sc.rDates.push({ d0: pair.d0, d1: pair.d1, wd: pair.wd, gapPts: pair.gapPts, gapPct: pair.gapPct });
        }
        if (br >= 0.6) {
          sc.srN += 1;
          if (pair.isDn) sc.srDn += 1;
        }
      }
    };

    for (let i = 0; i < pairs.length; i++) {
      const p = pairs[i];
      const isTrain = i < splitIdx;
      if (p.isUp) baseUp += 1;
      if (p.isDn) baseDn += 1;
      if (isTrain) {
        trN += 1;
        if (p.isUp) trUp += 1;
        if (p.isDn) trDn += 1;
      } else {
        oosN += 1;
        if (p.isUp) oosUp += 1;
        if (p.isDn) oosDn += 1;
      }

      if (!wkCounts[p.wd]) wkCounts[p.wd] = { n: 0, up: 0, dn: 0 };
      wkCounts[p.wd].n += 1;
      if (p.isUp) wkCounts[p.wd].up += 1;
      if (p.isDn) wkCounts[p.wd].dn += 1;

      for (const [t, bar] of p.byT) {
        addSlotBar(allSlots, t, bar, p);
        addSlotBar(isTrain ? trainSlots : oosSlots, t, bar, p);
      }

      const b15 = p.byT.get("15:15");
      const b20 = p.byT.get("15:20");
      const b25 = p.byT.get("15:25");
      if (b15 && b20 && b25 && b15.c > b15.o && b20.c > b20.o && b25.c > b25.o) {
        patterns.streak3G.n += 1;
        if (p.isUp) {
          patterns.streak3G.hit += 1;
          patterns.streak3G.dates.push({ d0: p.d0, d1: p.d1, wd: p.wd, gapPts: p.gapPts, gapPct: p.gapPct });
        }
      }
      if (b25 && p.cPos <= 0.2 && b25.c < b25.o) {
        patterns.bot20Red.n += 1;
        if (p.isDn) {
          patterns.bot20Red.hit += 1;
          patterns.bot20Red.dates.push({ d0: p.d0, d1: p.d1, wd: p.wd, gapPts: p.gapPts, gapPct: p.gapPct });
        }
      }
      if (b25 && p.cPos >= 0.8 && b25.c > b25.o) {
        patterns.top20Green.n += 1;
        if (p.isUp) {
          patterns.top20Green.hit += 1;
          patterns.top20Green.dates.push({ d0: p.d0, d1: p.d1, wd: p.wd, gapPts: p.gapPts, gapPct: p.gapPct });
        }
      }
    }

    const baseUpPct = pctOf(baseUp, totalPairs);
    const baseDnPct = pctOf(baseDn, totalPairs);
    const trBaseUp = pctOf(trUp, trN);
    const trBaseDn = pctOf(trDn, trN);
    const oosBaseUp = pctOf(oosUp, oosN);
    const oosBaseDn = pctOf(oosDn, oosN);
    const minTrN = Math.max(12, Math.floor(trN * 0.2));
    const minOosN = Math.max(8, Math.floor(oosN * 0.15));

    // Discover Walk-Forward persistent Green->GapUp candle timings across ALL 75 slots
    let topBullTimings = [...allSlots.entries()]
      .filter(([t]) => !trapGuardSlots.has(t))
      .map(([t, full]) => {
        const tr = trainSlots.get(t) || { gN: 0, gUp: 0 };
        const oos = oosSlots.get(t) || { gN: 0, gUp: 0 };
        const fullPct = pctOf(full.gUp, full.gN);
        const strongPct = full.sgN >= 15 ? pctOf(full.sgUp, full.sgN) : fullPct;
        const trainPct = pctOf(tr.gUp, tr.gN);
        const oosPct = pctOf(oos.gUp, oos.gN);
        const persistent = tr.gN >= minTrN && oos.gN >= minOosN && trainPct >= trBaseUp + 1 && oosPct >= oosBaseUp;
        return {
          time: t,
          hitProbPct: fullPct,
          strongHitProbPct: strongPct,
          trainPct,
          oosPct,
          sampleN: full.gN,
          oosN: oos.gN,
          edgeVsBasePct: Number((fullPct - baseUpPct).toFixed(1)),
          persistent,
          rankScore: oosPct * 0.55 + fullPct * 0.45,
          recentMatches: full.gDates.slice(-5).reverse(),
        };
      })
      .filter((x) => x.persistent)
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, 4);

    if (!topBullTimings.length) {
      topBullTimings = [...allSlots.entries()]
        .filter(([t, full]) => !trapGuardSlots.has(t) && full.gN >= Math.max(15, totalPairs * 0.15))
        .map(([t, full]) => {
          const fullPct = pctOf(full.gUp, full.gN);
          return {
            time: t,
            hitProbPct: fullPct,
            strongHitProbPct: full.sgN >= 10 ? pctOf(full.sgUp, full.sgN) : fullPct,
            trainPct: fullPct,
            oosPct: fullPct,
            sampleN: full.gN,
            oosN: full.gN,
            edgeVsBasePct: Number((fullPct - baseUpPct).toFixed(1)),
            persistent: false,
            rankScore: fullPct,
            recentMatches: full.gDates.slice(-5).reverse(),
          };
        })
        .sort((a, b) => b.rankScore - a.rankScore)
        .slice(0, 4);
    }

    // Discover Walk-Forward persistent Red->GapDown candle timings across ALL 75 slots
    let topBearTimings = [...allSlots.entries()]
      .filter(([t]) => !trapGuardSlots.has(t))
      .map(([t, full]) => {
        const tr = trainSlots.get(t) || { rN: 0, rDn: 0 };
        const oos = oosSlots.get(t) || { rN: 0, rDn: 0 };
        const fullPct = pctOf(full.rDn, full.rN);
        const strongPct = full.srN >= 15 ? pctOf(full.srDn, full.srN) : fullPct;
        const trainPct = pctOf(tr.rDn, tr.rN);
        const oosPct = pctOf(oos.rDn, oos.rN);
        const persistent = tr.rN >= minTrN && oos.rN >= minOosN && trainPct >= trBaseDn + 1 && oosPct >= oosBaseDn;
        return {
          time: t,
          hitProbPct: fullPct,
          strongHitProbPct: strongPct,
          trainPct,
          oosPct,
          sampleN: full.rN,
          oosN: oos.rN,
          edgeVsBasePct: Number((fullPct - baseDnPct).toFixed(1)),
          persistent,
          rankScore: oosPct * 0.55 + fullPct * 0.45,
          recentMatches: full.rDates.slice(-5).reverse(),
        };
      })
      .filter((x) => x.persistent)
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, 4);

    if (!topBearTimings.length) {
      topBearTimings = [...allSlots.entries()]
        .filter(([t, full]) => !trapGuardSlots.has(t) && full.rN >= Math.max(15, totalPairs * 0.15))
        .map(([t, full]) => {
          const fullPct = pctOf(full.rDn, full.rN);
          return {
            time: t,
            hitProbPct: fullPct,
            strongHitProbPct: full.srN >= 10 ? pctOf(full.srDn, full.srN) : fullPct,
            trainPct: fullPct,
            oosPct: fullPct,
            sampleN: full.rN,
            oosN: full.rN,
            edgeVsBasePct: Number((fullPct - baseDnPct).toFixed(1)),
            persistent: false,
            rankScore: fullPct,
            recentMatches: full.rDates.slice(-5).reverse(),
          };
        })
        .sort((a, b) => b.rankScore - a.rankScore)
        .slice(0, 4);
    }

    // Empirically test multi-slot Confluence across Vault sessions
    const bullWatchTimes = topBullTimings.map((x) => x.time);
    const bearWatchTimes = topBearTimings.map((x) => x.time);
    const confStats = {
      bull2Plus: { n: 0, hit: 0, gapSum: 0, dates: [] },
      bull3Plus: { n: 0, hit: 0, gapSum: 0, dates: [] },
      bear2Plus: { n: 0, hit: 0, gapSum: 0, dates: [] },
      bear3Plus: { n: 0, hit: 0, gapSum: 0, dates: [] },
    };

    for (const p of pairs) {
      let bAligned = 0;
      for (const t of bullWatchTimes) {
        const bar = p.byT.get(t);
        if (bar && bar.c > bar.o) bAligned += 1;
      }
      if (bAligned >= 2) {
        confStats.bull2Plus.n += 1;
        confStats.bull2Plus.gapSum += p.gapPts;
        if (p.isUp) {
          confStats.bull2Plus.hit += 1;
          confStats.bull2Plus.dates.push({ d0: p.d0, d1: p.d1, wd: p.wd, gapPts: p.gapPts, gapPct: p.gapPct });
        }
      }
      if (bAligned >= 3) {
        confStats.bull3Plus.n += 1;
        confStats.bull3Plus.gapSum += p.gapPts;
        if (p.isUp) {
          confStats.bull3Plus.hit += 1;
          confStats.bull3Plus.dates.push({ d0: p.d0, d1: p.d1, wd: p.wd, gapPts: p.gapPts, gapPct: p.gapPct });
        }
      }

      let rAligned = 0;
      for (const t of bearWatchTimes) {
        const bar = p.byT.get(t);
        if (bar && bar.c < bar.o) rAligned += 1;
      }
      if (rAligned >= 2) {
        confStats.bear2Plus.n += 1;
        confStats.bear2Plus.gapSum += p.gapPts;
        if (p.isDn) {
          confStats.bear2Plus.hit += 1;
          confStats.bear2Plus.dates.push({ d0: p.d0, d1: p.d1, wd: p.wd, gapPts: p.gapPts, gapPct: p.gapPct });
        }
      }
      if (rAligned >= 3) {
        confStats.bear3Plus.n += 1;
        confStats.bear3Plus.gapSum += p.gapPts;
        if (p.isDn) {
          confStats.bear3Plus.hit += 1;
          confStats.bear3Plus.dates.push({ d0: p.d0, d1: p.d1, wd: p.wd, gapPts: p.gapPts, gapPct: p.gapPct });
        }
      }
    }

    const fmtConf = (c) => ({
      n: c.n,
      hit: c.hit,
      hitProbPct: pctOf(c.hit, c.n),
      avgGapPts: c.n > 0 ? Number((c.gapSum / c.n).toFixed(1)) : 0,
      recentMatches: c.dates.slice(-6).reverse(),
    });

    const weekdayStats = Object.fromEntries(
      Object.entries(wkCounts)
        .filter(([w]) => ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(w))
        .map(([w, v]) => [w, { n: v.n, upPct: pctOf(v.up, v.n), dnPct: pctOf(v.dn, v.n) }])
    );

    const savedSlotNames = [...new Set([...anchorSlots, ...bullWatchTimes, ...bearWatchTimes])].sort();
    bySymbol[sym] = {
      sessions: totalPairs,
      trainSessions: trN,
      oosSessions: oosN,
      baseUpPct,
      baseDnPct,
      slots: Object.fromEntries(
        savedSlotNames.map((t) => {
          const s = allSlots.get(t) || { gN: 0, gUp: 0, sgN: 0, sgUp: 0, rN: 0, rDn: 0, srN: 0, srDn: 0, gDates: [], rDates: [] };
          return [
            t,
            {
              greenUpPct: pctOf(s.gUp, s.gN),
              strongGreenUpPct: pctOf(s.sgUp, s.sgN),
              redDnPct: pctOf(s.rDn, s.rN),
              strongRedDnPct: pctOf(s.srDn, s.srN),
              gN: s.gN,
              rN: s.rN,
              recentGreenDates: s.gDates.slice(-4).reverse(),
              recentRedDates: s.rDates.slice(-4).reverse(),
            },
          ];
        })
      ),
      topBullTimings,
      topBearTimings,
      confluence: {
        bull2Plus: fmtConf(confStats.bull2Plus),
        bull3Plus: fmtConf(confStats.bull3Plus),
        bear2Plus: fmtConf(confStats.bear2Plus),
        bear3Plus: fmtConf(confStats.bear3Plus),
      },
      weekdayStats,
      patterns: {
        streak3GreenUpPct: pctOf(patterns.streak3G.hit, patterns.streak3G.n),
        streak3GreenN: patterns.streak3G.n,
        streak3RecentDates: patterns.streak3G.dates.slice(-4).reverse(),
        bot20RedDnPct: pctOf(patterns.bot20Red.hit, patterns.bot20Red.n),
        bot20RedN: patterns.bot20Red.n,
        bot20RedRecentDates: patterns.bot20Red.dates.slice(-4).reverse(),
        top20GreenUpPct: pctOf(patterns.top20Green.hit, patterns.top20Green.n),
      },
    };
  }

  _vaultCandleProbCache = { statsVersion: VAULT_CANDLE_STATS_VERSION, filesCount: fCount, bySymbol };
  try {
    fs.writeFileSync(
      GAP_CANDLE_STATS_FILE,
      JSON.stringify({ statsVersion: VAULT_CANDLE_STATS_VERSION, filesCount: fCount, updatedAt: new Date().toISOString(), bySymbol }, null, 2),
      "utf8"
    );
  } catch {
    // ignore disk cache error
  }
  return bySymbol;
}

function evaluateCandlePatternGapClues(symbol, symCandles = [], basedOnDate = "", vaultStats = null) {
  const dayBars = symCandles.filter((c) => String(c.ts).startsWith(basedOnDate));
  const stats = vaultStats?.[symbol];
  if (!dayBars.length || !stats?.sessions) {
    return {
      candleScore: 0,
      clues: [],
      trapGuard: null,
      sessionsTested: stats?.sessions || 0,
      topBullTimings: [],
      topBearTimings: [],
      confluence: null,
      matchedDates: [],
    };
  }

  const byT = new Map(dayBars.map((b) => [String(b.ts).slice(11, 16), b]));
  const hi = Math.max(...dayBars.map((x) => x.h));
  const lo = Math.min(...dayBars.map((x) => x.l));
  const cEnd = dayBars[dayBars.length - 1].c;
  const cPos = (cEnd - lo) / Math.max(1, hi - lo);
  const wd = new Date(`${basedOnDate}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  const wkInfo = stats.weekdayStats?.[wd] || null;
  const clues = [];
  let candleScore = 0;

  const topBull = stats.topBullTimings || [];
  const topBear = stats.topBearTimings || [];
  const bullTimeSet = new Set(topBull.map((x) => x.time));
  const bearTimeSet = new Set(topBear.map((x) => x.time));
  const topMeta = new Map();
  for (const x of [...topBull, ...topBear]) {
    if (!topMeta.has(x.time)) topMeta.set(x.time, x);
  }

  // Evaluate walk-forward top discovered timings (sorted early -> late) + 15:15 closing anchor
  const watchSlots = [...new Set([...bullTimeSet, ...bearTimeSet, "15:15", "15:20"])].sort().slice(0, 7);
  let bullAligned = 0;
  let bearAligned = 0;
  let matchedDates = [];

  for (const t of watchSlots) {
    const bar = byT.get(t);
    const st = stats.slots?.[t];
    if (!st) continue;
    const isBullLeader = bullTimeSet.has(t);
    const isBearLeader = bearTimeSet.has(t);
    const leaderLabel = isBullLeader && isBearLeader ? "★" : isBullLeader ? "↑" : isBearLeader ? "↓" : "";

    if (!bar) {
      const targetProb = isBearLeader && !isBullLeader ? st.redDnPct : st.greenUpPct;
      clues.push({
        time: t,
        role: leaderLabel || null,
        status: "WAIT",
        hitProbPct: targetProb,
        effect: "WAIT",
        note: `${t}${leaderLabel} pending (Hist G:${st.greenUpPct}% / R:${st.redDnPct}%)`,
      });
      continue;
    }

    const rng = Math.max(bar.h - bar.l, 0.01);
    const bodyRatio = Math.abs(bar.c - bar.o) / rng;
    const isGreen = bar.c >= bar.o;
    const isStrong = bodyRatio >= 0.6;
    const hitProbPct = isGreen
      ? isStrong && st.strongGreenUpPct > st.greenUpPct
        ? st.strongGreenUpPct
        : st.greenUpPct
      : isStrong && st.strongRedDnPct > st.redDnPct
        ? st.strongRedDnPct
        : st.redDnPct;
    const basePct = isGreen ? stats.baseUpPct : stats.baseDnPct;
    const edgePct = Number((hitProbPct - basePct).toFixed(1));
    const effect = isGreen ? "BULLISH" : "BEARISH";
    const status = isGreen ? (isStrong ? "STRONG_GREEN" : "GREEN") : isStrong ? "STRONG_RED" : "RED";

    if (isGreen && isBullLeader) {
      bullAligned += 1;
      if (st.recentGreenDates?.length && matchedDates.length < 6) {
        for (const md of st.recentGreenDates) {
          if (!matchedDates.some((m) => m.d0 === md.d0)) matchedDates.push({ ...md, slot: t });
        }
      }
    }
    if (!isGreen && isBearLeader) {
      bearAligned += 1;
      if (st.recentRedDates?.length && matchedDates.length < 6) {
        for (const md of st.recentRedDates) {
          if (!matchedDates.some((m) => m.d0 === md.d0)) matchedDates.push({ ...md, slot: t });
        }
      }
    }

    // Empirical scoring: anchor 15:15 + walk-forward discovered leaders when direction matches their proven edge
    if (t === "15:15" && edgePct >= 2) {
      candleScore += isGreen ? (isStrong ? 2.5 : 1.5) : -1.5;
    } else if (isGreen && isBullLeader && edgePct >= 2) {
      candleScore += isStrong && edgePct >= 6 ? 1.5 : 1.0;
    } else if (!isGreen && isBearLeader && edgePct >= 2) {
      candleScore -= isStrong && edgePct >= 6 ? 1.5 : 1.0;
    }

    const wfMeta = topMeta.get(t);
    clues.push({
      time: t,
      role: leaderLabel || null,
      status,
      hitProbPct,
      edgeVsBasePct: edgePct,
      oosPct: wfMeta?.oosPct ?? null,
      effect,
      note: `${status} (${hitProbPct}% vs ${basePct}% base${wfMeta?.persistent ? ` · OOS ${wfMeta.oosPct}%` : ""})`,
    });
  }

  // Multi-bar closing streaks
  const b15 = byT.get("15:15");
  const b20 = byT.get("15:20");
  const b25 = byT.get("15:25");
  if (b15 && b20 && b25 && b15.c > b15.o && b20.c > b20.o && b25.c > b25.o) {
    const pUp = stats.patterns?.streak3GreenUpPct || 58;
    const edge = Number((pUp - stats.baseUpPct).toFixed(1));
    if (edge >= 4) candleScore += 2.5;
    if (stats.patterns?.streak3RecentDates?.length) {
      matchedDates = [...stats.patterns.streak3RecentDates.map((m) => ({ ...m, slot: "3X_G" })), ...matchedDates];
    }
    clues.push({ time: "15:15-25", role: "★", status: "3X_GREEN", hitProbPct: pUp, edgeVsBasePct: edge, effect: "BULLISH", note: `3-Bar Green Streak (${pUp}% Gap Up)` });
  } else if (b25 && cPos <= 0.2 && b25.c < b25.o) {
    const pDn = stats.patterns?.bot20RedDnPct || 50;
    const edge = Number((pDn - stats.baseDnPct).toFixed(1));
    if (edge >= 6) candleScore -= 2.5;
    if (stats.patterns?.bot20RedRecentDates?.length) {
      matchedDates = [...stats.patterns.bot20RedRecentDates.map((m) => ({ ...m, slot: "BOT20" })), ...matchedDates];
    }
    clues.push({ time: "15:25·CLS", role: "★", status: "BOT20_RED", hitProbPct: pDn, edgeVsBasePct: edge, effect: "BEARISH", note: `Bot-20% Red Close (${pDn}% Gap Dn)` });
  }

  // Confluence & Weekday summary
  let confDir = "NEUTRAL";
  let confHist = null;
  if (bullAligned >= 2 && bullAligned > bearAligned) {
    confDir = "BULLISH";
    confHist = bullAligned >= 3 && stats.confluence?.bull3Plus?.n >= 10 ? stats.confluence.bull3Plus : stats.confluence?.bull2Plus;
    if (confHist?.hitProbPct > stats.baseUpPct + 4) candleScore += bullAligned >= 3 ? 2 : 1;
    if (confHist?.recentMatches?.length) matchedDates = confHist.recentMatches.map((m) => ({ ...m, slot: `ALIGN ${bullAligned}x` }));
  } else if (bearAligned >= 2 && bearAligned > bullAligned) {
    confDir = "BEARISH";
    confHist = bearAligned >= 3 && stats.confluence?.bear3Plus?.n >= 10 ? stats.confluence.bear3Plus : stats.confluence?.bear2Plus;
    if (confHist?.hitProbPct > stats.baseDnPct + 4) candleScore -= bearAligned >= 3 ? 2 : 1;
    if (confHist?.recentMatches?.length) matchedDates = confHist.recentMatches.map((m) => ({ ...m, slot: `ALIGN ${bearAligned}x` }));
  }

  if (wkInfo && confDir !== "NEUTRAL") {
    if (confDir === "BULLISH" && wkInfo.upPct >= stats.baseUpPct + 3.5) candleScore += 1;
    else if (confDir === "BEARISH" && wkInfo.dnPct >= stats.baseDnPct + 3.5) candleScore -= 1;
  }

  // Contrarian Trap Guard for 15:00 & 15:25 mean-reversion candles
  const b00 = byT.get("15:00");
  const st00 = stats.slots?.["15:00"];
  const st25 = stats.slots?.["15:25"];
  const trapParts = [];
  if (b00 && st00) {
    if (b00.c > b00.o && st00.greenUpPct < stats.baseUpPct - 2) trapParts.push(`15:00 Green reverses (only ${st00.greenUpPct}% Up)`);
    else if (b00.c < b00.o && st00.redDnPct < stats.baseDnPct - 2) trapParts.push(`15:00 Red bounces (only ${st00.redDnPct}% Dn)`);
  }
  if (b25 && st25) {
    if (b25.c > b25.o && st25.greenUpPct < stats.baseUpPct - 2) trapParts.push(`15:25 Green trap (${st25.greenUpPct}% Up)`);
    else if (b25.c < b25.o && st25.redDnPct < stats.baseDnPct - 2) trapParts.push(`15:25 Red trap (${st25.redDnPct}% Dn)`);
  }

  const flowBoost = getTimingOrderFlowBoost(symbol, basedOnDate);
  candleScore += Number(flowBoost?.orderFlowBoost || 0);
  candleScore = Math.max(-9, Math.min(9, Math.round(candleScore)));
  return {
    candleScore,
    clues,
    orderFlowBoost: flowBoost,
    trapGuard: trapParts.length ? trapParts.join(" · ") : "No 15:00/15:25 contrarian trap",
    sessionsTested: stats.sessions,
    topBullTimings: topBull.slice(0, 3).map((x) => ({ time: x.time, hitProbPct: x.hitProbPct, oosPct: x.oosPct, sampleN: x.sampleN })),
    topBearTimings: topBear.slice(0, 3).map((x) => ({ time: x.time, hitProbPct: x.hitProbPct, oosPct: x.oosPct, sampleN: x.sampleN })),
    confluence: {
      dir: confDir,
      bullAligned,
      bullTotal: topBull.length,
      bearAligned,
      bearTotal: topBear.length,
      historicalHitPct: confHist?.hitProbPct ?? null,
      sampleN: confHist?.n ?? 0,
      avgGapPts: confHist?.avgGapPts ?? null,
      weekday: wd,
      weekdayUpPct: wkInfo?.upPct ?? null,
      weekdayDnPct: wkInfo?.dnPct ?? null,
    },
    matchedDates: matchedDates.slice(0, 5),
  };
}

function computeIndexGapScore({ symbol, ocRows = [], macro = {}, globalCues = [], gapAnalysis, basedOnDate, mode, futData = null, candlePatternAnalysis = null }) {
  const days = gapAnalysis?.days || [];
  const latestDay = days[days.length - 1];
  if (!latestDay) {
    return { symbol, direction: "FLAT", probabilityPct: 50, estGapPct: 0, estGapPts: 0, factors: {} };
  }

  // 1. Local Closing Structure (empirically r=0.123 on 489 days)
  const rng = Math.max(latestDay.high - latestDay.low, 0.5);
  const closePos = (latestDay.close - latestDay.low) / rng;
  const closeScore = (closePos - 0.5) * 28; // -14 .. +14

  // 2. 5-Day Multi-Session Drift
  const day5 = days[Math.max(0, days.length - 6)];
  const weekRetPct = day5?.close > 0 ? ((latestDay.close - day5.close) / day5.close) * 100 : 0;
  const trendScore = Math.max(-8, Math.min(8, weekRetPct * 2.5));

  // 3. FII / DII Institutional Flow
  const fiiNet = Number(macro?.fiiDiiTotalNet ?? 0);
  const fiiBias = String(macro?.fiiDiiBias || "").toUpperCase();
  let fiiScore = fiiBias === "BULLISH" ? 8 : fiiBias === "BEARISH" ? -8 : 0;
  if (fiiNet !== 0) fiiScore = Math.max(-12, Math.min(12, fiiNet / 240));

  // 4. Institutional Option Chain EOD Positioning (PE vs CE OI Chg & PCR)
  const totalPeChg = ocRows.reduce((s, r) => s + Number(r.pe_chg_oi || 0), 0);
  const totalCeChg = ocRows.reduce((s, r) => s + Number(r.ce_chg_oi || 0), 0);
  const totalPe = ocRows.reduce((s, r) => s + Number(r.pe_oi || 0), 0);
  const totalCe = ocRows.reduce((s, r) => s + Number(r.ce_oi || 0), 0);
  const pcr = totalCe > 0 ? totalPe / totalCe : 1.0;
  let oiScore = 0;
  if (totalPeChg > totalCeChg && pcr >= 1.05) oiScore = 10;
  else if (totalCeChg > totalPeChg && pcr <= 0.85) oiScore = -10;
  else oiScore = Math.max(-8, Math.min(8, (pcr - 0.95) * 16));

  // 5. Heavyweight Constituent Accumulation
  const constInfo = macro?.constituents?.[symbol];
  const wtdChg = Number(constInfo?.weightedChangePct ?? 0);
  const constScore = Math.max(-10, Math.min(10, wtdChg * 9));

  // 6. Timezone-Aware Global Equity & Futures Cue
  //    At 3:00 PM IST (LIVE_PRE_CLOSE_SCAN), prior night's US cash is old; prioritize LIVE US Futures + FTSE + Live Macro.
  //    Asia (Nikkei/Hang Seng, r=+0.48) ONLY scores when its session date is strictly > basedOnDate (fresh morning before 09:15 IST!).
  let eqWeighted = 0;
  let eqWeightSum = 0;
  for (const g of globalCues) {
    if (g.last == null || !g.weight) continue;
    if (g.requiresFreshSession && (!g.mktDate || g.mktDate <= basedOnDate)) continue;
    let w = g.weight;
    if (mode === "LIVE_PRE_CLOSE_SCAN" && g.group === "US_CASH") w *= 0.25;
    if (mode === "LIVE_PRE_CLOSE_SCAN" && (g.group === "US_FUT" || g.group === "EUROPE")) w *= 1.6;
    eqWeighted += g.pChange * w;
    eqWeightSum += w;
  }
  const avgEqChg = eqWeightSum > 0 ? eqWeighted / eqWeightSum : 0;
  const eqScore = Math.max(-36, Math.min(36, avgEqChg * 22));

  // 7. CBOE VIX Inverse Cue (empirically r=-0.394 on 493 days!)
  const usVix = globalCues.find((g) => g.key === "USVIX");
  const usVixScore = usVix?.last != null ? Math.max(-16, Math.min(16, -usVix.pChange * 1.4)) : 0;

  // 8. Crude Oil Asymmetric Shock & Level Score (Brent r=-0.18, BANKNIFTY higher sensitivity)
  const oilImpact = computeCrudeOilImpact(globalCues, symbol);

  // 9. Macro FX & Yields (USD/INR inverse r=-0.15, US 10Y inverse r=-0.12, Gold r=+0.17)
  const inr = globalCues.find((g) => g.key === "USDINR");
  const us10 = globalCues.find((g) => g.key === "US10Y");
  const gold = globalCues.find((g) => g.key === "GOLD");
  const fxRateScore = Math.max(
    -12,
    Math.min(
      12,
      (inr?.last != null ? -inr.pChange * 12 : 0) +
        (us10?.last != null ? -us10.pChange * 1.8 : 0) +
        (gold?.last != null ? gold.pChange * 1.5 : 0)
    )
  );

  // Combined Global Score (up to +-55 so strong global/oil/VIX shocks properly dominate local noise)
  const globalScore = Math.max(-55, Math.min(55, Math.round(eqScore + usVixScore + oilImpact.oilScore + fxRateScore)));

  // 10. India VIX Dampener/Amplifier
  const vixChg = Number(macro?.vixChangePct ?? 0);
  const vixScore = vixChg <= -3 ? 6 : vixChg >= 4 ? -6 : 0;

  // 11. Big-Player Index Futures & Post-3PM OI / Basis Positioning (-15 .. +15)
  const futScore = Number(futData?.futScore ?? 0);

  // 12. Empirical 3:05-3:25 PM Vault Candle Pattern Edge (-6 .. +6, strictly calibrated against reversal traps)
  const cdlScore = Number(candlePatternAnalysis?.candleScore ?? 0);

  const totalScore = Math.max(
    -100,
    Math.min(100, Math.round(closeScore + trendScore + fiiScore + oiScore + constScore + futScore + cdlScore + globalScore + vixScore))
  );
  const estGapPct = Number((totalScore * 0.011).toFixed(2));
  const estGapPts = Math.round((latestDay.close * estGapPct) / 100);
  const direction =
    totalScore >= 18 ? "GAP_UP" : totalScore <= -18 ? "GAP_DOWN" : totalScore >= 6 ? "FLAT_UP" : totalScore <= -6 ? "FLAT_DOWN" : "FLAT";
  const probabilityPct = Math.min(89, Math.max(51, Math.round(50 + Math.abs(totalScore) * 0.45)));

  return {
    symbol,
    closeSpot: Number(latestDay.close.toFixed(2)),
    closePosPct: Math.round(closePos * 100),
    weekRetPct: Number(weekRetPct.toFixed(2)),
    pcr: Number(pcr.toFixed(2)),
    direction,
    totalScore,
    probabilityPct,
    estGapPct,
    estGapPts,
    oilImpact,
    futures: futData || null,
    candlePatternAnalysis: candlePatternAnalysis || null,
    factors: {
      closeScore: Math.round(closeScore),
      trendScore: Math.round(trendScore),
      fiiScore: Math.round(fiiScore),
      oiScore: Math.round(oiScore),
      constScore: Math.round(constScore),
      futScore: Math.round(futScore),
      cdlScore: Math.round(cdlScore),
      oilScore: oilImpact.oilScore,
      globalScore,
      vixScore: Math.round(vixScore),
      usVixScore: Math.round(usVixScore),
    },
  };
}

function enrichGlobalCuesWithIndiaImpact(globalCues = [], basedOnDate = "", empiricalCalib = null) {
  const corrMap = empiricalCalib?.correlations || {};
  const corrByKey = {
    DOW: corrMap.DOW_OVERNIGHT?.r ?? 0.43,
    SP500: corrMap.SP500_OVERNIGHT?.r ?? 0.38,
    SP500_FUT: 0.44,
    NASDAQ: corrMap.NASDAQ_OVERNIGHT?.r ?? 0.32,
    NASDAQ_FUT: 0.35,
    FTSE: 0.31,
    NIKKEI: corrMap.NIKKEI_MORNING?.r ?? 0.48,
    HANGSENG: corrMap.HANGSENG_MORNING?.r ?? 0.48,
    BRENT: corrMap.BRENT_OIL?.r ?? -0.18,
    WTI: -0.19,
    USDINR: corrMap.USDINR?.r ?? -0.15,
    USVIX: corrMap.USVIX_OVERNIGHT?.r ?? -0.39,
    US10Y: -0.12,
    GOLD: 0.17,
  };

  return globalCues.map((g) => {
    const staleAsia = Boolean(g.requiresFreshSession && (!g.mktDate || g.mktDate <= basedOnDate));
    const effChg = g.inverse ? -g.pChange : g.pChange;
    const indiaEffect = staleAsia
      ? "PRICED IN CLOSE"
      : effChg >= 0.25
        ? "BULLISH INDIA"
        : effChg <= -0.25
          ? "BEARISH INDIA"
          : "NEUTRAL";
    return {
      key: g.key,
      label: g.label,
      group: g.group,
      last: g.last,
      pChange: g.pChange,
      weekChange: g.weekChange ?? 0,
      mktDate: g.mktDate,
      inverse: Boolean(g.inverse),
      activeInScore: !staleAsia,
      indiaEffect,
      rGap: corrByKey[g.key] ?? 0,
    };
  });
}

function buildMultiIndexGapPredictions({ candlesBySymbol = {}, ocBySymbol = {}, macro = {}, globalCues = [], futuresFlow = {}, niftyAnalysis, latestTradingDate, mode }) {
  const syms = Object.keys(candlesBySymbol).length ? Object.keys(candlesBySymbol) : ["NIFTY", "BANKNIFTY", "SENSEX"];
  const vaultCandleStats = getVaultCandleProbabilityStats(syms);
  const indexPredictions = {};
  for (const sym of Object.keys(candlesBySymbol)) {
    const symCandles = candlesBySymbol[sym] || [];
    if (!symCandles.length) continue;
    const ga = sym === "NIFTY" ? niftyAnalysis : buildHistoricalGapAnalysis(symCandles);
    const cdlClues = evaluateCandlePatternGapClues(sym, symCandles, latestTradingDate, vaultCandleStats);
    indexPredictions[sym] = computeIndexGapScore({
      symbol: sym,
      candles: symCandles,
      ocRows: ocBySymbol[sym] || [],
      macro,
      globalCues,
      gapAnalysis: ga,
      basedOnDate: latestTradingDate,
      mode,
      futData: futuresFlow[sym] || null,
      candlePatternAnalysis: cdlClues,
    });
  }
  return indexPredictions;
}

/**
 * Lightweight live intraday gap preview (09:15-14:59 IST, throttled every 60s, no AI calls)
 * so the top Signal Card can display a real-time pre-3PM Tomorrow Gap preview badge.
 */
export async function updateIntradayGapPreview({ candlesBySymbol = {}, ocBySymbol = {}, macro = {}, pairs = [], token = "" } = {}) {
  const win = getGapWindowState();
  const niftyCandles = candlesBySymbol.NIFTY || [];
  if (!niftyCandles.length) return gapPredictorState.intradayPreview;

  if (gapPredictorState.intradayPreview && Date.now() - gapPredictorState.lastPreviewAt < 60_000) {
    return gapPredictorState.intradayPreview;
  }

  const niftyAnalysis = buildHistoricalGapAnalysis(niftyCandles);
  const latestTradingDate = niftyAnalysis.days[niftyAnalysis.days.length - 1]?.date || win.date;
  const [globalCues, futuresFlow] = await Promise.all([
    fetchGlobalMacroCues(false),
    fetchFuturesInstitutionalFlow({
      pairs,
      token,
      candlesBySymbol,
      ocBySymbol,
      basedOnDate: latestTradingDate,
      mode: "LIVE_PRE_CLOSE_SCAN",
      force: false,
    }).catch(() => ({})),
  ]);

  const indexPredictions = buildMultiIndexGapPredictions({
    candlesBySymbol,
    ocBySymbol,
    macro,
    globalCues,
    futuresFlow,
    niftyAnalysis,
    latestTradingDate,
    mode: "LIVE_PRE_CLOSE_SCAN",
  });
  const niftyPred = indexPredictions.NIFTY || Object.values(indexPredictions)[0] || null;
  if (!niftyPred) return gapPredictorState.intradayPreview;

  gapPredictorState.lastPreviewAt = Date.now();
  gapPredictorState.intradayPreview = {
    modelVersion: GAP_MODEL_VERSION,
    isPreview: true,
    basedOnDate: latestTradingDate,
    targetSession: getNextTradingSessionDate(latestTradingDate),
    scannedAt: new Date().toLocaleTimeString("en-IN"),
    niftyPrediction: niftyPred,
    indices: indexPredictions,
  };
  return gapPredictorState.intradayPreview;
}

/**
 * Deep Next-Day Gap Predictor (Active 15:00-15:30 IST Live Pre-Close + Closed Market).
 * Hidden & disabled automatically during open intraday hours (09:15-14:59 IST Mon-Fri).
 */
export async function runDeepGapScan({ candlesBySymbol = {}, ocBySymbol = {}, macro = {}, pairs = [], token = "", force = false } = {}) {
  const win = getGapWindowState();
  const niftyCandles = candlesBySymbol.NIFTY || [];
  let mem = verifyPendingGapPrediction(candlesBySymbol);
  if (!mem) mem = loadGapMemory();

  if (!win.visible && !force) {
    return {
      window: win,
      activePrediction: null,
      history: mem.history.slice(0, 15),
      historicalStats: mem.historicalStats,
      empiricalRelation: mem.empiricalRelation || gapPredictorState.empiricalCalibration,
      recentGapDays: mem.recentGapDays.slice(0, 12),
    };
  }

  const niftyAnalysis = buildHistoricalGapAnalysis(niftyCandles);
  const latestTradingDate = niftyAnalysis.days[niftyAnalysis.days.length - 1]?.date || win.date;

  const prevActive = mem.activePrediction;
  const ageMs = prevActive?.generatedAtMs ? Date.now() - prevActive.generatedAtMs : Infinity;
  const maxFreshMs = win.mode === "LIVE_PRE_CLOSE_SCAN" ? 30_000 : 10 * 60_000;
  const needRescan =
    force ||
    !prevActive ||
    prevActive.modelVersion !== GAP_MODEL_VERSION ||
    prevActive.mode !== win.mode ||
    prevActive.basedOnDate !== latestTradingDate ||
    ageMs >= maxFreshMs;

  if (!needRescan) {
    return {
      window: win,
      activePrediction: prevActive,
      history: mem.history.slice(0, 15),
      historicalStats: mem.historicalStats || niftyAnalysis.stats,
      empiricalRelation: mem.empiricalRelation || gapPredictorState.empiricalCalibration,
      recentGapDays: mem.recentGapDays.length ? mem.recentGapDays : niftyAnalysis.dailyGaps.slice(-12).reverse(),
    };
  }

  if (gapPredictorState.isScanning) {
    return {
      window: win,
      activePrediction: prevActive,
      history: mem.history.slice(0, 15),
      historicalStats: mem.historicalStats || niftyAnalysis.stats,
      empiricalRelation: mem.empiricalRelation || gapPredictorState.empiricalCalibration,
      recentGapDays: niftyAnalysis.dailyGaps.slice(-12).reverse(),
    };
  }

  gapPredictorState.isScanning = true;
  try {
    const [globalCues, empiricalRelation, futuresFlow] = await Promise.all([
      fetchGlobalMacroCues(force),
      refreshEmpiricalGlobalRelation(force),
      fetchFuturesInstitutionalFlow({
        pairs,
        token,
        candlesBySymbol,
        ocBySymbol,
        basedOnDate: latestTradingDate,
        mode: win.mode,
        force,
      }).catch(() => ({})),
    ]);

    const indexPredictions = buildMultiIndexGapPredictions({
      candlesBySymbol,
      ocBySymbol,
      macro,
      globalCues,
      futuresFlow,
      niftyAnalysis,
      latestTradingDate,
      mode: win.mode,
    });

    const niftyPred = indexPredictions.NIFTY || Object.values(indexPredictions)[0] || null;
    const enrichedCues = enrichGlobalCuesWithIndiaImpact(globalCues, latestTradingDate, empiricalRelation);
    const oilImpact = computeCrudeOilImpact(globalCues, "NIFTY");
    const bankOilImpact = computeCrudeOilImpact(globalCues, "BANKNIFTY");

    // Always regenerate fresh deterministic summary so stale text never persists across rescans
    let economicNews = [];
    let aiOutlook = null;

    const canAskAi =
      !isLlmInCooldown() &&
      (force || prevActive?.modelVersion !== GAP_MODEL_VERSION || Date.now() - gapPredictorState.lastLlmNewsAt > 15 * 60_000);
    if (canAskAi && niftyPred) {
      const router = await getAiRouterStatus().catch(() => ({ ok: false }));
      if (router.ok) {
        gapPredictorState.lastLlmNewsAt = Date.now();
        const searchRes = await searchWithFreeLLM(
          `India Nifty global market crude oil brent FII DII ${latestTradingDate} tomorrow gap up gap down`
        ).catch(() => null);
        const snippets = (searchRes?.results || [])
          .slice(0, 3)
          .map((r) => {
            const title = String(r?.title || "").trim();
            const body = String(r?.snippet || r?.content || r?.description || r?.text || "").trim();
            if (title && body) return `${title}: ${body.slice(0, 120)}`;
            return title || body.slice(0, 120);
          })
          .filter(Boolean);

        const llmRes = await chatJsonWithFreeLLM({
          purpose: "next-day-gap-outlook",
          systemPrompt:
            "You are an institutional macro strategist explaining how Crude Oil, US/Asian cues, VIX, and FII/DII drive tomorrow's India NIFTY/BANKNIFTY/SENSEX opening gap.",
          userPrompt: JSON.stringify({
            date: latestTradingDate,
            mode: win.mode,
            nifty: niftyPred,
            banknifty: indexPredictions.BANKNIFTY,
            crudeOil: oilImpact,
            fiiDiiBias: macro?.fiiDiiBias,
            fiiDiiNetCr: macro?.fiiDiiTotalNet,
            indiaVix: macro?.indiaVix,
            activeGlobalCues: enrichedCues
              .filter((g) => g.activeInScore && g.last != null)
              .map((g) => ({ label: g.label, last: g.last, chg: g.pChange, indiaEffect: g.indiaEffect })),
            newsSnippets: snippets,
            outputSchema: {
              headline: "Concise 8-14 word next-session call referencing key oil/global driver",
              economicFactors: ["max 3 crisp 1-line economic/oil/global cues"],
              riskLevel: "LOW | MEDIUM | HIGH",
            },
          }),
          maxTokens: 320,
          temperature: 0.2,
        }).catch(() => null);

        if (llmRes?.ok && llmRes.data) {
          const hl = String(llmRes.data.headline || llmRes.data.summary || llmRes.data.call || "").trim();
          if (hl) aiOutlook = hl;
          if (Array.isArray(llmRes.data.economicFactors) && llmRes.data.economicFactors.length) {
            economicNews = cleanNewsList(llmRes.data.economicFactors.slice(0, 3));
          } else if (snippets.length) {
            economicNews = cleanNewsList(snippets);
          }
        } else if (snippets.length) {
          economicNews = cleanNewsList(snippets);
        }
      }
    }

    if (!aiOutlook && niftyPred) {
      const f = niftyPred.factors || {};
      const futTag = niftyPred.futures ? ` · ${niftyPred.futures.buildupType} (${f.futScore >= 0 ? "+" : ""}${f.futScore ?? 0})` : "";
      const cdlTag = f.cdlScore ? ` · Cdl ${f.cdlScore >= 0 ? "+" : ""}${f.cdlScore}` : "";
      aiOutlook = `${niftyPred.direction} (${niftyPred.probabilityPct}%): Close ${niftyPred.closePosPct}% · Global ${f.globalScore >= 0 ? "+" : ""}${f.globalScore ?? 0} · Oil ${f.oilScore >= 0 ? "+" : ""}${f.oilScore ?? 0}${futTag}${cdlTag} · OI ${f.oiScore >= 0 ? "+" : ""}${f.oiScore ?? 0}`;
    }
    if (!economicNews.length) {
      economicNews = cleanNewsList([
        oilImpact.note,
        ...enrichedCues
          .filter((g) => g.activeInScore && g.last != null && Math.abs(g.pChange) >= 0.4)
          .slice(0, 2)
          .map((g) => `${g.label} ${g.pChange >= 0 ? "+" : ""}${g.pChange}% (${g.indiaEffect})`),
      ]);
    }

    const activePrediction = {
      modelVersion: GAP_MODEL_VERSION,
      basedOnDate: latestTradingDate,
      targetSession: getNextTradingSessionDate(latestTradingDate),
      mode: win.mode,
      scannedAt: new Date().toLocaleTimeString("en-IN"),
      generatedAtMs: Date.now(),
      niftyPrediction: niftyPred,
      indices: indexPredictions,
      globalCues: enrichedCues,
      crudeOilAnalysis: {
        ...oilImpact,
        bankNiftyOilScore: bankOilImpact.oilScore,
        empirical: empiricalRelation?.crudeImpact || null,
      },
      fiiDiiBias: macro?.fiiDiiBias || null,
      fiiDiiNet: macro?.fiiDiiTotalNet ?? null,
      indiaVix: macro?.indiaVix ?? null,
      economicNews,
      aiOutlook,
    };

    const recentGapDays = niftyAnalysis.dailyGaps.slice(-12).reverse();
    const updatedMem = {
      activePrediction,
      history: mem.history,
      historicalStats: niftyAnalysis.stats,
      empiricalRelation,
      recentGapDays,
      updatedAt: new Date().toLocaleString("en-IN"),
    };
    saveGapMemory(updatedMem);
    gapPredictorState.intradayPreview = activePrediction;
    gapPredictorState.lastScanAt = activePrediction.scannedAt;

    return {
      window: win,
      ...updatedMem,
    };
  } finally {
    gapPredictorState.isScanning = false;
  }
}

export function getGapSnapshotForUi() {
  const win = getGapWindowState();
  const mem = loadGapMemory();
  const settledCount = mem.history.length;
  const hitCount = mem.history.filter((h) => h.verdict === "HIT").length;
  const v4Rows = mem.history.filter((h) => Number(h.modelVersion || 0) >= 4);
  const v4Hits = v4Rows.filter((h) => h.verdict === "HIT").length;
  const errArr = mem.history.map((h) => Math.abs(Number(h.ptsError ?? NaN))).filter(Number.isFinite);
  const avgPtsError = errArr.length ? Number((errArr.reduce((s, v) => s + v, 0) / errArr.length).toFixed(1)) : null;
  const v4ErrArr = v4Rows.map((h) => Math.abs(Number(h.ptsError ?? NaN))).filter(Number.isFinite);
  const v4AvgPtsError = v4ErrArr.length ? Number((v4ErrArr.reduce((s, v) => s + v, 0) / v4ErrArr.length).toFixed(1)) : null;

  return {
    window: win,
    visible: win.visible,
    isScanning: gapPredictorState.isScanning,
    activePrediction: win.visible ? mem.activePrediction : null,
    previewPrediction: win.visible ? mem.activePrediction : gapPredictorState.intradayPreview,
    lastVerifiedPrediction: mem.history[0] || null,
    accuracyPct: settledCount > 0 ? Number(((hitCount / settledCount) * 100).toFixed(1)) : null,
    avgPtsError,
    hits: hitCount,
    totalTracked: settledCount,
    v4Stats: {
      total: v4Rows.length,
      hits: v4Hits,
      accuracyPct: v4Rows.length > 0 ? Number(((v4Hits / v4Rows.length) * 100).toFixed(1)) : null,
      avgPtsError: v4AvgPtsError,
    },
    history: mem.history.slice(0, 12),
    historicalStats: mem.historicalStats,
    empiricalRelation: mem.empiricalRelation || gapPredictorState.empiricalCalibration,
    recentGapDays: mem.recentGapDays.slice(0, 12),
  };
}
