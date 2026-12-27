import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chatJsonWithFreeLLM, getAiRouterStatus, isLlmInCooldown, searchWithFreeLLM } from "../core/ai_router.js";
import { fetchFuturesInstitutionalFlow } from "./futures_flow.js";
import { fetchMoneycontrolMarketNews, getCachedMoneycontrolNews } from "./moneycontrol_news.js";
import { getTimingOrderFlowBoost, verifyPendingTimingSnapshots } from "./timing_watcher.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const GAP_MEMORY_FILE = path.join(__dirname, "..", "..", "data", "gap_predictions.json");
const GAP_CANDLE_STATS_FILE = path.join(__dirname, "..", "..", "data", "gap_candle_stats.json");
const VAULT_DIR = path.join(__dirname, "..", "..", "data", "historical_vault");
const GAP_MODEL_VERSION = 8;

const GLOBAL_SYMBOLS = [
  { key: "GIFT_NIFTY", label: "GIFT Nifty", tvSymbol: "NSEIX:NIFTY1!", group: "INDIA_FUT", is24h: true, weight: 0.55 },
  { key: "SP500_FUT", label: "S&P 500 Fut", yahoo: "ES=F", group: "US_FUT", is24h: true, weight: 0.25 },
  { key: "NASDAQ_FUT", label: "Nasdaq Fut", yahoo: "NQ=F", group: "US_FUT", is24h: true, weight: 0.20 },
  { key: "DOW_FUT", label: "Dow Fut", yahoo: "YM=F", group: "US_FUT", is24h: true, weight: 0.25 },
  { key: "DOW", label: "Dow Jones", yahoo: "^DJI", group: "US_CASH", requiresFreshCash: true, weight: 0.30 },
  { key: "SP500", label: "S&P 500", yahoo: "^GSPC", group: "US_CASH", requiresFreshCash: true, weight: 0.25 },
  { key: "NASDAQ", label: "Nasdaq", yahoo: "^IXIC", group: "US_CASH", requiresFreshCash: true, weight: 0.15 },
  { key: "INDIA_ETF", label: "India ETF (US)", yahoo: "INDA", group: "INDIA_ADR", requiresFreshCash: true, weight: 0.22 },
  { key: "FTSE", label: "FTSE 100", yahoo: "^FTSE", group: "EUROPE", weight: 0.16 },
  { key: "DAX", label: "DAX Germany", yahoo: "^GDAXI", group: "EUROPE", weight: 0.16 },
  { key: "NIKKEI", label: "Nikkei 225", yahoo: "^N225", group: "ASIA", requiresFreshSession: true, weight: 0.40 },
  { key: "HANGSENG", label: "Hang Seng", yahoo: "^HSI", group: "ASIA", requiresFreshSession: true, weight: 0.30 },
  { key: "BRENT", label: "Brent Crude", yahoo: "BZ=F", group: "OIL", inverse: true, is24h: true, weight: 0 },
  { key: "WTI", label: "WTI Crude", yahoo: "CL=F", group: "OIL", inverse: true, is24h: true, weight: 0 },
  { key: "USDINR", label: "USD/INR", yahoo: "USDINR=X", group: "FX", inverse: true, is24h: true, weight: 0 },
  { key: "DXY", label: "Dollar Index", yahoo: "DX-Y.NYB", group: "FX", inverse: true, is24h: true, weight: 0 },
  { key: "USVIX", label: "CBOE VIX", yahoo: "^VIX", group: "VOL", inverse: true, weight: 0 },
  { key: "US10Y", label: "US 10Y Yield", yahoo: "^TNX", group: "RATES", requiresFreshCash: true, inverse: true, weight: 0 },
  { key: "GOLD", label: "Gold Futures", yahoo: "GC=F", group: "COMMODITY", is24h: true, weight: 0 },
];

export const gapPredictorState = {
  isScanning: false,
  lastScanAt: null,
  lastGlobalSyncAt: 0,
  lastPartSyncAt: 0,
  lastLlmNewsAt: 0,
  lastCalibAt: 0,
  lastPreviewAt: 0,
  globalCache: [],
  participantOiCache: null,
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

  if (isWeekday && hhmm >= 845 && hhmm < 915) {
    return {
      visible: true,
      mode: "PRE_OPEN_FINAL_CHECK",
      date,
      time,
      hhmm,
      isWeekday,
      isEquilibriumWindow: hhmm >= 907,
      label: hhmm >= 907 ? "PRE-OPEN EQUILIBRIUM (09:07–09:14)" : "PRE-OPEN FINAL CHECK (08:45–09:06)",
    };
  }
  if (isWeekday && hhmm >= 915 && hhmm < 1500) {
    return { visible: false, mode: "HIDDEN_INTRADAY", date, time, hhmm, isWeekday, label: "INTRADAY ACTIVE" };
  }
  if (isWeekday && hhmm >= 1500 && hhmm <= 1530) {
    return { visible: true, mode: "LIVE_PRE_CLOSE_SCAN", date, time, hhmm, isWeekday, label: "3PM PRE-CLOSE DEEP SCAN" };
  }
  return { visible: true, mode: "POST_CLOSE_PREDICTOR", date, time, hhmm, isWeekday, label: "NEXT SESSION OUTLOOK" };
}

/**
 * Expected latest trading session date whose post-close FII/DII/Participant data should be available.
 * On weekdays >= 15:30 IST this is today; earlier or on weekends it is the most recent prior weekday.
 */
export function getExpectedPostCloseDate(nowDate = new Date()) {
  const win = getGapWindowState(nowDate);
  if (win.isWeekday && win.hhmm >= 1530) return win.date;
  const d = new Date(`${win.date}T12:00:00Z`);
  if (win.isWeekday && win.hhmm < 1530) d.setUTCDate(d.getUTCDate() - 1);
  for (let i = 0; i < 5; i++) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) return d.toISOString().slice(0, 10);
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return win.date;
}

export function getCachedParticipantOi() {
  return gapPredictorState.participantOiCache || null;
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
        factorCalibration: parsed.factorCalibration || null,
        updatedAt: parsed.updatedAt || null,
      };
      _gapMemCache = { mtimeMs: stat.mtimeMs, data: out };
      return out;
    }
  } catch {
    // ignore corrupt gap file
  }
  return { activePrediction: null, history: [], historicalStats: null, recentGapDays: [], empiricalRelation: null, factorCalibration: null, updatedAt: null };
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
 * Fetch live tick quote + accurate 1D & 5D baseline using 15m 5d feed (gives live meta.regularMarketPrice + exact previousClose).
 */
async function fetchYahooQuick(yahooSym, hostIdx = 0) {
  const hosts = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
  const tryOrder = [hosts[hostIdx % 2], hosts[(hostIdx + 1) % 2]];
  for (let attempt = 0; attempt < tryOrder.length; attempt++) {
    try {
      const url = `https://${tryOrder[attempt]}/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=15m&range=5d`;
      const r = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
        signal: AbortSignal.timeout(4800),
      });
      if (!r.ok) {
        if (attempt === 0) await new Promise((res) => setTimeout(res, 150));
        continue;
      }
      const json = await r.json();
      const res = json?.chart?.result?.[0];
      const meta = res?.meta;
      if (!res || !meta) continue;

      const ts = res.timestamp || [];
      const closes = res.indicators?.quote?.[0]?.close || [];
      let firstValidClose = 0;
      let lastValidClose = 0;
      const dayCloseMap = new Map();
      for (let i = 0; i < ts.length; i++) {
        const val = Number(closes[i]);
        if (Number.isFinite(val) && val > 0) {
          if (!firstValidClose) firstValidClose = val;
          lastValidClose = val;
          const dStr = new Date(ts[i] * 1000).toISOString().slice(0, 10);
          dayCloseMap.set(dStr, val);
        }
      }

      const last = Number(meta.regularMarketPrice ?? lastValidClose ?? 0);
      if (!Number.isFinite(last) || last <= 0) continue;

      const mktDate = meta.regularMarketTime
        ? new Date(meta.regularMarketTime * 1000).toISOString().slice(0, 10)
        : [...dayCloseMap.keys()].pop() || "";
      const mktTimeIst = meta.regularMarketTime
        ? new Date(meta.regularMarketTime * 1000).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })
        : "";

      const sortedDays = [...dayCloseMap.keys()].sort();
      const priorDayKey = sortedDays.filter((d) => d < mktDate).pop();
      const prev = Number(
        meta.previousClose && meta.previousClose > 0
          ? meta.previousClose
          : priorDayKey
            ? dayCloseMap.get(priorDayKey)
            : meta.chartPreviousClose ?? last
      );

      const prev5 = Number(meta.chartPreviousClose && meta.chartPreviousClose > 0 ? meta.chartPreviousClose : firstValidClose || prev);
      const pChange = prev > 0 ? Number((((last - prev) / prev) * 100).toFixed(2)) : 0;
      const weekChange = prev5 > 0 ? Number((((last - prev5) / prev5) * 100).toFixed(2)) : 0;

      return {
        last: Number(last.toFixed(2)),
        prevClose: Number(prev.toFixed(2)),
        pChange,
        weekChange,
        mktDate,
        mktTimeIst,
      };
    } catch {
      // try alternate Yahoo host on next iteration
    }
  }
  return null;
}

const TV_BATCH_FALLBACK_MAP = {
  SP500_FUT: "CME_MINI:ES1!",
  NASDAQ_FUT: "CME_MINI:NQ1!",
  DOW_FUT: "CBOT_MINI:YM1!",
  DOW: "DJ:DJI",
  SP500: "SP:SPX",
  NASDAQ: "NASDAQ:IXIC",
  FTSE: "FTSE:UKX",
  DAX: "XETR:DAX",
  NIKKEI: "TVC:NI225",
  HANGSENG: "HSI:HSI",
  BRENT: "TVC:UKOIL",
  WTI: "TVC:USOIL",
  USDINR: "FX_IDC:USDINR",
  DXY: "TVC:DXY",
  USVIX: "TVC:VIX",
  US10Y: "TVC:US10Y",
  GOLD: "COMEX:GC1!",
};

async function fetchTradingViewBatchFallback(missingItems = []) {
  const tickers = missingItems.map((it) => TV_BATCH_FALLBACK_MAP[it.key]).filter(Boolean);
  if (!tickers.length) return {};
  try {
    const r = await fetch("https://scanner.tradingview.com/global/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
      body: JSON.stringify({
        symbols: { tickers },
        columns: ["close", "change", "change_abs", "lp_time"],
      }),
      signal: AbortSignal.timeout(4500),
    });
    if (!r.ok) return {};
    const j = await r.json().catch(() => null);
    const byTicker = {};
    for (const row of j?.data || []) {
      const close = Number(row?.d?.[0] ?? 0);
      if (close > 0) {
        const chg = Number(row?.d?.[1] ?? 0);
        const chgAbs = Number(row?.d?.[2] ?? 0);
        const lpEpoch = Number(row?.d?.[3]);
        const lpDate = Number.isFinite(lpEpoch) && lpEpoch > 1e9 ? new Date(lpEpoch * 1000) : null;
        byTicker[row.s] = {
          last: Number(close.toFixed(2)),
          prevClose: Number((close - chgAbs).toFixed(2)),
          pChange: Number(chg.toFixed(2)),
          weekChange: 0,
          mktDate: lpDate ? lpDate.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : "",
          mktTimeIst: lpDate ? lpDate.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "",
        };
      }
    }
    const byKey = {};
    for (const it of missingItems) {
      const tvSym = TV_BATCH_FALLBACK_MAP[it.key];
      if (tvSym && byTicker[tvSym]) byKey[it.key] = byTicker[tvSym];
    }
    return byKey;
  } catch {
    return {};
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
  const maxAge = force ? 30 * 60_000 : 6 * 3600_000;
  if (gapPredictorState.empiricalCalibration && now - gapPredictorState.lastCalibAt < maxAge) {
    return gapPredictorState.empiricalCalibration;
  }

  const keys = {
    NIFTY: "^NSEI",
    BANKNIFTY: "^NSEBANK",
    SP500: "^GSPC",
    DOW: "^DJI",
    NASDAQ: "^IXIC",
    INDA: "INDA",
    DAX: "^GDAXI",
    FTSE: "^FTSE",
    NIKKEI: "^N225",
    HANGSENG: "^HSI",
    BRENT: "BZ=F",
    USDINR: "USDINR=X",
    DXY: "DX-Y.NYB",
    USVIX: "^VIX",
  };
  const entries = await Promise.all(Object.entries(keys).map(async ([k, y]) => [k, await fetchYahooDailySeries(y, "2y")]));
  const series = Object.fromEntries(entries);
  const nifty = series.NIFTY || [];
  const bn = series.BANKNIFTY || [];
  if (nifty.length < 40) return gapPredictorState.empiricalCalibration;

  const corrWithOvernight = (gArr) => {
    const xs = [];
    const ys = [];
    for (let i = 2; i < nifty.length; i++) {
      // Always use strictly prior closed session (< nifty[i].d) so Asian full-day closes never leak past 09:15 IST open.
      const row = getLatestBeforeDate(gArr, nifty[i].d);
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

  // Fit proper standardized Ridge Regression (lambda=25) on strictly pre-09:15 features
  // Validate honestly on a BLIND 40% holdout split (NO flat-open cheat!).
  const fCols = ["INDA", "SP500", "DOW", "NASDAQ", "DAX", "USVIX", "BRENT", "USDINR", "DXY", "CLOSE_POS", "PREV_RET", "WK_RET"];
  const allRows = [];
  for (let i = 10; i < nifty.length; i++) {
    const d = nifty[i].d;
    const prev = nifty[i - 1];
    const sp = getLatestBeforeDate(series.SP500 || [], d);
    const dow = getLatestBeforeDate(series.DOW || [], d);
    const nq = getLatestBeforeDate(series.NASDAQ || [], d);
    const inda = getLatestBeforeDate(series.INDA || [], d);
    const dax = getLatestBeforeDate(series.DAX || [], d);
    const br = getLatestBeforeDate(series.BRENT || [], d);
    const usv = getLatestBeforeDate(series.USVIX || [], d);
    const inr = getLatestBeforeDate(series.USDINR || [], d);
    const dxy = getLatestBeforeDate(series.DXY || [], d);
    if (!sp || !dow || !nq || !inda || !br || !usv || prev.closePos == null || nifty[i].gap == null) continue;
    const wkRet = ((prev.c - nifty[i - 6].c) / nifty[i - 6].c) * 100;
    allRows.push({
      d,
      y: nifty[i].gap,
      feats: {
        INDA: inda.ret ?? 0,
        SP500: sp.ret ?? 0,
        DOW: dow.ret ?? 0,
        NASDAQ: nq.ret ?? 0,
        DAX: dax?.ret ?? 0,
        USVIX: usv.ret ?? 0,
        BRENT: br.ret ?? 0,
        USDINR: inr?.ret ?? 0,
        DXY: dxy?.ret ?? 0,
        CLOSE_POS: prev.closePos - 0.5,
        PREV_RET: prev.ret ?? 0,
        WK_RET: wkRet,
      },
    });
  }

  const fitRidge = (rowsArr, lambda = 25) => {
    const p = fCols.length;
    const means = {};
    const stds = {};
    for (const fn of fCols) {
      const vals = rowsArr.map((r) => r.feats[fn]);
      const m = vals.reduce((a, b) => a + b, 0) / vals.length;
      const sd = Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / vals.length) || 1;
      means[fn] = m;
      stds[fn] = sd;
    }
    const yMean = rowsArr.reduce((s, r) => s + r.y, 0) / rowsArr.length;
    const A = Array.from({ length: p }, () => Array(p).fill(0));
    const b = Array(p).fill(0);
    for (const r of rowsArr) {
      const x = fCols.map((fn) => (r.feats[fn] - means[fn]) / stds[fn]);
      const yc = r.y - yMean;
      for (let i = 0; i < p; i++) {
        b[i] += x[i] * yc;
        for (let j = 0; j < p; j++) A[i][j] += x[i] * x[j];
      }
    }
    for (let i = 0; i < p; i++) A[i][i] += lambda;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let i = 0; i < p; i++) {
      let piv = M[i][i] || 1e-8;
      for (let j = i; j <= p; j++) M[i][j] /= piv;
      for (let k = 0; k < p; k++) {
        if (k === i) continue;
        const fac = M[k][i];
        for (let j = i; j <= p; j++) M[k][j] -= fac * M[i][j];
      }
    }
    const weights = {};
    fCols.forEach((fn, i) => {
      weights[fn] = Number(M[i][p].toFixed(5));
    });
    return { fCols, means, stds, yMean: Number(yMean.toFixed(5)), weights, lambda, sampleN: rowsArr.length };
  };

  const predictRidgeVal = (model, feats) => {
    let s = model.yMean;
    for (const fn of model.fCols) {
      const v = Number(feats[fn] ?? model.means[fn]);
      s += model.weights[fn] * ((v - model.means[fn]) / (model.stds[fn] || 1));
    }
    return s;
  };

  let evalN = 0;
  let allHit = 0;
  let strongN = 0;
  let strongHit = 0;
  let bigGapN = 0;
  let bigGapHit = 0;
  let absErrSum = 0;
  const recentVerified = [];
  let ridgeModel = null;

  if (allRows.length >= 80) {
    const splitIdx = Math.floor(allRows.length * 0.6);
    const trainRows = allRows.slice(0, splitIdx);
    const holdoutRows = allRows.slice(splitIdx);
    const valModel = fitRidge(trainRows, 25);
    // Honest blind holdout validation (strict sign match — NO flat open cheat!)
    for (let i = 0; i < holdoutRows.length; i++) {
      const r = holdoutRows[i];
      const pred = predictRidgeVal(valModel, r.feats);
      const isHit = (pred > 0 && r.y > 0) || (pred < 0 && r.y < 0);
      evalN += 1;
      if (isHit) allHit += 1;
      absErrSum += Math.abs(r.y - pred);
      if (Math.abs(pred) >= 0.15) {
        strongN += 1;
        if (isHit) strongHit += 1;
      }
      if (Math.abs(r.y) >= 0.25) {
        bigGapN += 1;
        if (isHit) bigGapHit += 1;
      }
      if (i >= holdoutRows.length - 8) {
        recentVerified.push({
          date: r.d,
          predicted: pred >= 0.2 ? "GAP_UP" : pred <= -0.2 ? "GAP_DOWN" : pred >= 0 ? "FLAT_UP" : "FLAT_DOWN",
          predPct: Number(pred.toFixed(2)),
          actualGapPct: Number(r.y.toFixed(2)),
          verdict: isHit ? "HIT" : "MISS",
        });
      }
    }
    // Fit live production model on full 2Y dataset for freshest overnight weights
    ridgeModel = fitRidge(allRows, 25);
  }

  const calib = {
    daysAnalyzed: nifty.length,
    updatedAt: new Date().toLocaleTimeString("en-IN"),
    correlations: {
      INDA_OVERNIGHT: corrWithOvernight(series.INDA || [], false),
      NIKKEI_MORNING: corrWithOvernight(series.NIKKEI || [], true),
      HANGSENG_MORNING: corrWithOvernight(series.HANGSENG || [], true),
      DOW_OVERNIGHT: corrWithOvernight(series.DOW || [], false),
      SP500_OVERNIGHT: corrWithOvernight(series.SP500 || [], false),
      NASDAQ_OVERNIGHT: corrWithOvernight(series.NASDAQ || [], false),
      DAX_OVERNIGHT: corrWithOvernight(series.DAX || [], false),
      USVIX_OVERNIGHT: corrWithOvernight(series.USVIX || [], false),
      BRENT_OIL: corrWithOvernight(series.BRENT || [], false),
      USDINR: corrWithOvernight(series.USDINR || [], false),
    },
    crudeImpact: {
      NIFTY: oilImpactFor(nifty),
      BANKNIFTY: oilImpactFor(bn),
    },
    ridgeModel,
    modelAccuracy: {
      mode: "BLIND_40PCT_HOLDOUT_STRICT",
      daysTested: evalN,
      overallHitPct: evalN ? Number(((allHit / evalN) * 100).toFixed(1)) : 0,
      bigGapDays: bigGapN,
      bigGapHitPct: bigGapN ? Number(((bigGapHit / bigGapN) * 100).toFixed(1)) : 0,
      highConvDays: strongN,
      highConvHitPct: strongN ? Number(((strongHit / strongN) * 100).toFixed(1)) : 0,
      maePct: evalN ? Number((absErrSum / evalN).toFixed(3)) : null,
      recentChecks: recentVerified.reverse(),
    },
  };

  gapPredictorState.empiricalCalibration = calib;
  gapPredictorState.lastCalibAt = now;
  return calib;
}

async function fetchGiftFrom5Paisa() {
  try {
    const r = await fetch("https://www.5paisa.com/share-market-today/gift-nifty", {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
      signal: AbortSignal.timeout(4500),
    });
    if (!r.ok) return null;
    const html = await r.text();
    const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const m = text.match(/Gift Nifty\s+([\d,]+\.\d+)\s+([+-]?[\d,]+\.\d+)\s*\(([+-]?[\d.]+)%\)/i);
    if (!m) return null;
    const last = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(last) || last <= 0) return null;
    const changePts = Number(m[2].replace(/,/g, ""));
    const pChange = Number(m[3]);
    const prevM = text.match(/previous close of\s+([\d,]+\.\d+)/i);
    const openM = text.match(/opened at\s+([\d,]+\.\d+)/i);
    const hlM = text.match(/high\/low of\s+([\d,]+\.\d+)\s*\/\s*([\d,]+\.\d+)/i);
    const timeM = text.match(/Updated as on\s+\d+\s+\w+\s+\d{4},\s*([\d:]+\s*(?:AM|PM))/i);
    const now = new Date();
    return {
      source: "5paisa",
      last: Number(last.toFixed(2)),
      prevClose: prevM ? Number(prevM[1].replace(/,/g, "")) : Number((last - changePts).toFixed(2)),
      pChange: Number(pChange.toFixed(2)),
      changePts: Number(changePts.toFixed(1)),
      open: openM ? Number(openM[1].replace(/,/g, "")) : last,
      high: hlM ? Number(hlM[1].replace(/,/g, "")) : last,
      low: hlM ? Number(hlM[2].replace(/,/g, "")) : last,
      weekChange: 0,
      mktDate: now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
      mktTimeIst: timeM?.[1]?.toLowerCase() || now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }),
    };
  } catch {
    return null;
  }
}

async function fetchGiftFromGiftNiftyOrg() {
  try {
    const r = await fetch("https://giftnifty.org/", {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
      signal: AbortSignal.timeout(4500),
    });
    if (!r.ok) return null;
    const html = await r.text();
    const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\u2212/g, "-").replace(/\s+/g, " ");
    const m = text.match(/Gift Nifty\s+([\d,]+\.\d+)\s+([+-]?[\d.]+)%/i);
    if (!m) return null;
    const last = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(last) || last <= 0) return null;
    const pChange = Number(m[2]);
    const prevClose = Number((last / (1 + pChange / 100)).toFixed(2));
    const changePts = Number((last - prevClose).toFixed(1));
    const now = new Date();
    return {
      source: "giftnifty.org",
      last: Number(last.toFixed(2)),
      prevClose,
      pChange: Number(pChange.toFixed(2)),
      changePts,
      open: last,
      high: last,
      low: last,
      weekChange: 0,
      mktDate: now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
      mktTimeIst: now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }),
    };
  } catch {
    return null;
  }
}

async function fetchGiftNiftyLive() {
  // Prioritize real-time NSE IX Session 1 & Session 2 trackers (5paisa / giftnifty.org) over TV NSEIX:NIFTY1! which stalls after Session 1
  const [paisaRes, orgRes] = await Promise.all([fetchGiftFrom5Paisa(), fetchGiftFromGiftNiftyOrg()]);
  if (paisaRes?.last > 0) return paisaRes;
  if (orgRes?.last > 0) return orgRes;

  try {
    const url = "https://scanner.tradingview.com/symbol?symbol=NSEIX%3ANIFTY1%21&fields=close,change,change_abs,open,high,low,description";
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(4500),
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    const last = Number(j?.close ?? 0);
    if (!Number.isFinite(last) || last <= 0) return null;
    const changePts = Number(Number(j?.change_abs ?? 0).toFixed(1));
    const pChange = Number(Number(j?.change ?? 0).toFixed(2));
    const prevClose = Number((last - changePts).toFixed(2));
    const now = new Date();
    return {
      source: "tradingview",
      last: Number(last.toFixed(2)),
      prevClose,
      pChange,
      changePts,
      open: Number(j?.open ?? last),
      high: Number(j?.high ?? last),
      low: Number(j?.low ?? last),
      weekChange: 0,
      mktDate: now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
      mktTimeIst: now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }),
    };
  } catch {
    return null;
  }
}

export function getCachedGiftNifty() {
  return gapPredictorState.globalCache.find((g) => g.key === "GIFT_NIFTY") || null;
}

export async function fetchGlobalMacroCues(force = false) {
  const now = Date.now();
  const cachedComplete = gapPredictorState.globalCache.length && gapPredictorState.globalCache.filter((g) => g.last == null).length <= 1;
  if (!force && cachedComplete && now - gapPredictorState.lastGlobalSyncAt < 60_000) {
    return gapPredictorState.globalCache;
  }

  const prevByKey = new Map(gapPredictorState.globalCache.map((g) => [g.key, g]));
  const quoteMap = new Map();

  // Fetch GIFT Nifty live in parallel alongside throttled 4-per-batch Yahoo requests (avoids Yahoo 18-way burst 429s)
  const giftPromise = fetchGiftNiftyLive().then((q) => {
    if (q) quoteMap.set("GIFT_NIFTY", q);
  });

  const yahooItems = GLOBAL_SYMBOLS.filter((x) => !x.tvSymbol && x.yahoo);
  for (let i = 0; i < yahooItems.length; i += 4) {
    const chunk = yahooItems.slice(i, i + 4);
    const chunkRes = await Promise.all(
      chunk.map(async (item, idx) => [item.key, await fetchYahooQuick(item.yahoo, (i / 4) + idx)])
    );
    for (const [k, q] of chunkRes) {
      if (q) quoteMap.set(k, q);
    }
    if (i + 4 < yahooItems.length) {
      await new Promise((res) => setTimeout(res, 140));
    }
  }
  await giftPromise;

  // Batch fallback from TradingView Global Scanner for any symbol where Yahoo dropped/429'd
  const missingItems = GLOBAL_SYMBOLS.filter((item) => !item.tvSymbol && !quoteMap.has(item.key));
  if (missingItems.length) {
    const tvFallback = await fetchTradingViewBatchFallback(missingItems);
    for (const [k, q] of Object.entries(tvFallback)) {
      quoteMap.set(k, q);
    }
  }

  const results = GLOBAL_SYMBOLS.map((item) => {
    const fresh = quoteMap.get(item.key);
    if (fresh) return { ...item, ...fresh };
    const prevGood = prevByKey.get(item.key);
    if (prevGood?.last != null) return prevGood;
    return { ...item, last: null, prevClose: null, pChange: 0, weekChange: 0, mktDate: "", mktTimeIst: "" };
  });

  gapPredictorState.globalCache = results;
  gapPredictorState.lastGlobalSyncAt = now;
  return results;
}

function formatDdMmYyyy(dateIso) {
  const [y, m, d] = String(dateIso || "").split("-");
  return y && m && d ? `${d}${m}${y}` : "";
}

function parseParticipantCsv(csvText, dateIso) {
  const lines = String(csvText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const rows = {};
  for (const line of lines) {
    if (line.startsWith("\"") || line.startsWith("Client Type")) continue;
    const cols = line.split(",").map((x) => x.trim());
    const type = String(cols[0] || "").toUpperCase();
    if (!["CLIENT", "DII", "FII", "PRO", "TOTAL"].includes(type) || cols.length < 9) continue;
    const futIdxLong = Number(cols[1] || 0);
    const futIdxShort = Number(cols[2] || 0);
    const futStkLong = Number(cols[3] || 0);
    const futStkShort = Number(cols[4] || 0);
    const optIdxCallLong = Number(cols[5] || 0);
    const optIdxPutLong = Number(cols[6] || 0);
    const optIdxCallShort = Number(cols[7] || 0);
    const optIdxPutShort = Number(cols[8] || 0);
    const futTot = futIdxLong + futIdxShort;
    const key = type === "CLIENT" ? "RETAILER" : type;
    rows[key] = {
      role: key,
      futIdxLong,
      futIdxShort,
      futIdxNet: futIdxLong - futIdxShort,
      futIdxLongPct: futTot > 0 ? Number(((futIdxLong / futTot) * 100).toFixed(1)) : 50,
      futStkNet: futStkLong - futStkShort,
      optIdxCallNet: optIdxCallLong - optIdxCallShort,
      optIdxPutNet: optIdxPutLong - optIdxPutShort,
    };
  }
  return rows.FII && rows.RETAILER ? { date: dateIso, ...rows } : null;
}

/**
 * Fetch NSE Derivatives Participant-Wise OI (FII, DII, PRO, CLIENT/Retailer) directly from NSE Archives CSV
 * across latest + previous trading days so overnight institutional vs retailer flow is quantified live.
 */
export async function fetchParticipantOiData(basedOnDate = "", force = false) {
  const now = Date.now();
  const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const expectedDate = basedOnDate || getExpectedPostCloseDate();
  const cached = gapPredictorState.participantOiCache;
  const cachedIsToday = Boolean(cached?.date && cached.date >= expectedDate);
  const cacheTtlMs = cachedIsToday ? 120_000 : 30_000;
  if (!force && cached && now - gapPredictorState.lastPartSyncAt < cacheTtlMs) {
    return cached;
  }

  const anchor = basedOnDate && basedOnDate > todayIst ? basedOnDate : todayIst;
  const candidateDates = [];
  const d = new Date(`${anchor}T12:00:00Z`);
  for (let i = 0; i < 12; i++) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) {
      candidateDates.push(d.toISOString().slice(0, 10));
    }
    d.setUTCDate(d.getUTCDate() - 1);
  }

  const found = [];
  for (const dt of candidateDates) {
    if (found.length >= 2) break;
    const tag = formatDdMmYyyy(dt);
    try {
      const r = await fetch(`https://archives.nseindia.com/content/nsccl/fao_participant_oi_${tag}.csv`, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
        signal: AbortSignal.timeout(4000),
      });
      if (!r.ok) continue;
      const txt = await r.text();
      const parsed = parseParticipantCsv(txt, dt);
      if (parsed) found.push(parsed);
    } catch {
      // skip missing holiday CSV
    }
  }

  if (!found.length) return gapPredictorState.participantOiCache;

  const cur = found[0];
  const prev = found[1] || null;
  for (const role of ["FII", "DII", "PRO", "RETAILER"]) {
    if (cur[role] && prev?.[role]) {
      cur[role].futNetDelta = cur[role].futIdxNet - prev[role].futIdxNet;
      cur[role].optCallNetDelta = cur[role].optIdxCallNet - prev[role].optIdxCallNet;
      cur[role].optPutNetDelta = cur[role].optIdxPutNet - prev[role].optIdxPutNet;
    } else if (cur[role]) {
      cur[role].futNetDelta = 0;
      cur[role].optCallNetDelta = 0;
      cur[role].optPutNetDelta = 0;
    }
  }

  // Smart Money (FII + PRO) Index Futures & Option positioning + Retailer Contrarian confirmation
  let smartScore = 0;
  const fiiPct = cur.FII?.futIdxLongPct ?? 50;
  smartScore += Math.max(-4, Math.min(4, (fiiPct - 45) * 0.16));
  const fiiFutChg = cur.FII?.futNetDelta ?? 0;
  smartScore += Math.max(-3, Math.min(3, fiiFutChg / 6000));
  const fiiOptNet = (cur.FII?.optIdxCallNet ?? 0) - (cur.FII?.optIdxPutNet ?? 0);
  smartScore += Math.max(-2, Math.min(2, fiiOptNet / 150_000));
  const proOptDelta = ((cur.PRO?.optCallNetDelta ?? 0) - (cur.PRO?.optPutNetDelta ?? 0));
  smartScore += Math.max(-2, Math.min(2, proOptDelta / 80_000));

  // Contrarian Retailer filter: when Retailers are heavily >62% net long while FII <38% long, mildly bearish; inverse bullish
  const retPct = cur.RETAILER?.futIdxLongPct ?? 50;
  if (retPct >= 62 && fiiPct <= 38) smartScore -= 1.5;
  else if (retPct <= 38 && fiiPct >= 62) smartScore += 1.5;

  const smartBias = smartScore >= 1.8 ? "SMART_MONEY_BULL" : smartScore <= -1.8 ? "SMART_MONEY_BEAR" : "MIXED";
  const out = {
    date: cur.date,
    prevDate: prev?.date || null,
    targetDate: expectedDate,
    isToday: Boolean(cur.date >= expectedDate),
    syncedAtIst: new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" }),
    smartScore: Number(smartScore.toFixed(1)),
    smartBias,
    FII: cur.FII,
    DII: cur.DII,
    PRO: cur.PRO,
    RETAILER: cur.RETAILER,
  };
  gapPredictorState.participantOiCache = out;
  gapPredictorState.lastPartSyncAt = now;
  return out;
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

function deriveSixPillarsFromDrivers(drivers = {}, pillars = null) {
  if (Array.isArray(pillars) && pillars.length) {
    return pillars.map((p) => ({
      id: p.id,
      label: p.label,
      score: Number(p.rawScore ?? p.score ?? 0),
    }));
  }
  const d = drivers || {};
  return [
    { id: "GLB", label: "Global+Oil+VIX", score: Number(d.globalScore ?? 0) },
    { id: "INST", label: "FII/DII/Pro/Retail", score: Number((d.fiiScore ?? 0) + (d.partScore ?? 0)) },
    { id: "OI", label: "Option PCR+Walls", score: Number(d.oiScore ?? 0) },
    { id: "FUT", label: "Futures+3PM Flow", score: Number(d.futScore ?? 0) },
    { id: "STR", label: "Close+Const+3PM", score: Number((d.closeScore ?? 0) + (d.trendScore ?? 0) + (d.constScore ?? 0)) },
    { id: "CDL", label: "5m Candle Timings", score: Number(d.cdlScore ?? 0) },
    { id: "NEWS", label: "Moneycontrol News+Macro", score: Number(d.newsScore ?? 0) },
  ];
}

function buildGapAttribution(drivers = {}, pillars = null, actualGapPct = 0) {
  const pList = deriveSixPillarsFromDrivers(drivers, pillars);
  const actualSign = actualGapPct > 0.04 ? 1 : actualGapPct < -0.04 ? -1 : 0;
  const workingDrivers = [];
  const failedDrivers = [];
  const pillarVerdicts = {};

  for (const p of pList) {
    const s = Number(p.score || 0);
    if (Math.abs(s) < 2) {
      pillarVerdicts[p.id] = "NEUTRAL";
      continue;
    }
    if (actualSign === 0) {
      if (Math.abs(s) >= 6) {
        pillarVerdicts[p.id] = "FAIL";
        failedDrivers.push(`${p.id}(${s > 0 ? `+${s}` : s})`);
      } else {
        pillarVerdicts[p.id] = "NEUTRAL";
      }
    } else if (Math.sign(s) === actualSign) {
      pillarVerdicts[p.id] = "WORKED";
      workingDrivers.push(`${p.id}(${s > 0 ? `+${s}` : s})`);
    } else {
      pillarVerdicts[p.id] = "FAIL";
      failedDrivers.push(`${p.id}(${s > 0 ? `+${s}` : s})`);
    }
  }

  return {
    actualSign,
    workingDrivers,
    failedDrivers,
    pillarVerdicts,
    summary: failedDrivers.length
      ? `Failed: ${failedDrivers.join(", ")}${workingDrivers.length ? ` · Worked: ${workingDrivers.join(", ")}` : ""}`
      : workingDrivers.length
        ? `Worked: ${workingDrivers.join(", ")}`
        : "Neutral pillars (flat session)",
  };
}

const PILLAR_META = [
  { id: "GLB", label: "Global+Oil+VIX" },
  { id: "INST", label: "FII/DII/Pro/Retail" },
  { id: "OI", label: "Option PCR+Walls" },
  { id: "FUT", label: "Futures+3PM Flow" },
  { id: "STR", label: "Close+Const+3PM" },
  { id: "CDL", label: "5m Candle Timings" },
  { id: "NEWS", label: "Moneycontrol News+Macro" },
];

/**
 * Learn condition-level reliability from verified HIT/MISS history.
 * Uses Bayesian shrinkage toward 1.0x so repeated failing conditions are down-weighted automatically (0.45x..1.25x).
 */
export function computeFactorCalibration(history = []) {
  const stats = {};
  for (const m of PILLAR_META) {
    stats[m.id] = { id: m.id, label: m.label, total: 0, hits: 0, misses: 0, strongFails: 0, accPct: null, multiplier: 1.0, status: "NORMAL" };
  }

  // Deduplicate by unique trading session date so NIFTY/BANKNIFTY/SENSEX on the same day count as 1 session (no 3x fake confidence!)
  let sampleChecks = 0;
  for (const h of history || []) {
    const entries = h.indices ? Object.values(h.indices) : [h];
    if (!entries.length) continue;
    sampleChecks += 1;
    const perPillarDay = {};
    for (const e of entries) {
      const att = e.attribution || buildGapAttribution(e.drivers, e.pillars, Number(e.actualGapPct ?? 0));
      const pList = deriveSixPillarsFromDrivers(e.drivers, e.pillars);
      const vMap = att.pillarVerdicts || {};
      for (const p of pList) {
        const v = vMap[p.id];
        if (v !== "WORKED" && v !== "FAIL") continue;
        if (!perPillarDay[p.id]) perPillarDay[p.id] = { w: 0, f: 0, sf: 0 };
        if (v === "WORKED") perPillarDay[p.id].w += 1;
        else {
          perPillarDay[p.id].f += 1;
          if (Math.abs(p.score) >= 5) perPillarDay[p.id].sf += 1;
        }
      }
    }
    for (const [id, agg] of Object.entries(perPillarDay)) {
      const st = stats[id];
      if (!st) continue;
      st.total += 1;
      if (agg.w > agg.f) st.hits += 1;
      else if (agg.f > agg.w) {
        st.misses += 1;
        if (agg.sf >= 2) st.strongFails += 1;
      } else {
        st.hits += 0.5;
        st.misses += 0.5;
      }
    }
  }

  const throttledPillars = [];
  const boostedPillars = [];
  for (const st of Object.values(stats)) {
    if (st.total > 0) {
      st.accPct = Number(((st.hits / st.total) * 100).toFixed(1));
    }
    // Stronger Bayesian shrinkage toward 1.0x until >=15 unique sessions exist
    const smoothedAcc = (st.hits + 4.0) / (st.total + 8.0);
    const rawMult = 1.0 + (smoothedAcc - 0.5) * 0.9 - st.strongFails * 0.03;
    st.multiplier = Number(Math.max(0.55, Math.min(1.2, rawMult)).toFixed(2));
    if (st.multiplier <= 0.85) {
      st.status = "THROTTLED";
      throttledPillars.push(`${st.id}(${st.multiplier}x, ${st.accPct ?? 0}%)`);
    } else if (st.multiplier >= 1.1) {
      st.status = "BOOSTED";
      boostedPillars.push(`${st.id}(${st.multiplier}x, ${st.accPct ?? 0}%)`);
    } else {
      st.status = "NORMAL";
    }
  }

  const latestRow = history?.[0] || null;
  const latestAutopsy = latestRow?.failureAutopsy || latestRow?.attribution?.summary || null;

  return {
    sampleChecks,
    uniqueSessions: sampleChecks,
    weights: stats,
    throttledPillars,
    boostedPillars,
    latestAutopsy,
  };
}

/**
 * Verify prior-session prediction once a newer trading session opens across NIFTY, BANKNIFTY & SENSEX,
 * tracking exact Prev Close -> Actual 09:15 Open (Gap Pts / %) AND Close vs Prev Close, plus point error.
 */
function mergeAttributionLists(entries = []) {
  const workMap = new Map();
  const failMap = new Map();
  const pickStronger = (map, item) => {
    const str = String(item || "").trim();
    if (!str) return;
    const key = str.split("(")[0].trim();
    const magMatch = str.match(/\(([-+]?\d+(?:\.\d+)?)\)/);
    const mag = magMatch ? Math.abs(Number(magMatch[1])) : 0;
    const prev = map.get(key);
    if (!prev || mag > prev.mag) map.set(key, { str, mag });
  };
  for (const r of entries) {
    for (const w of r?.attribution?.workingDrivers || []) pickStronger(workMap, w);
    for (const f of r?.attribution?.failedDrivers || []) pickStronger(failMap, f);
  }
  return {
    aggWorked: [...workMap.values()].sort((a, b) => b.mag - a.mag).map((x) => x.str).slice(0, 5),
    aggFailed: [...failMap.values()].sort((a, b) => b.mag - a.mag).map((x) => x.str).slice(0, 5),
  };
}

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
  // ensure attribution/failureAutopsy exists on history items, and keep latest settled row updated.
  if (mem.history.length > 0) {
    for (const hRow of mem.history) {
      if (hRow.indices) {
        for (const r of Object.values(hRow.indices)) {
          if (!r.attribution) {
            r.attribution = buildGapAttribution(r.drivers, r.pillars, Number(r.actualGapPct ?? 0));
            changed = true;
          }
        }
        const mergedAtt = mergeAttributionLists(Object.values(hRow.indices));
        const hasDupes = Array.isArray(hRow.attribution?.failedDrivers) &&
          new Set(hRow.attribution.failedDrivers.map((x) => String(x).split("(")[0])).size < hRow.attribution.failedDrivers.length;
        if (!hRow.failureAutopsy || hasDupes) {
          hRow.attribution = { workingDrivers: mergedAtt.aggWorked, failedDrivers: mergedAtt.aggFailed };
          hRow.failureAutopsy = hRow.verdict === "MISS"
            ? `Failed: ${mergedAtt.aggFailed.length ? mergedAtt.aggFailed.join(", ") : "Overnight shift"}${mergedAtt.aggWorked.length ? ` · Worked: ${mergedAtt.aggWorked.join(", ")}` : ""}`
            : `Worked: ${mergedAtt.aggWorked.length ? mergedAtt.aggWorked.join(", ") : "Balanced flat"}${mergedAtt.aggFailed.length ? ` · Ignore noise: ${mergedAtt.aggFailed.join(", ")}` : ""}`;
          changed = true;
        }
      } else if (!hRow.attribution) {
        hRow.attribution = buildGapAttribution(hRow.drivers, hRow.pillars, Number(hRow.actualGapPct ?? 0));
        hRow.failureAutopsy = hRow.attribution.summary;
        changed = true;
      }
    }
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

    const att = buildGapAttribution(predIdx?.factors, predIdx?.consensus?.pillars, actualGapPct);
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
      pillars: predIdx?.consensus?.pillars || null,
      attribution: att,
      verdict: hit ? "HIT" : "MISS",
    };
    idxTotal += 1;
    if (hit) idxHits += 1;
  }

  const niftyCheck = perIndex.NIFTY || Object.values(perIndex)[0];
  if (!niftyCheck) return mem;

  const { aggWorked, aggFailed } = mergeAttributionLists(Object.values(perIndex));
  const verdictMain = idxHits >= Math.ceil(idxTotal / 2) ? "HIT" : "MISS";
  const failureAutopsy = verdictMain === "MISS"
    ? `Failed: ${aggFailed.length ? aggFailed.join(", ") : "Overnight shift"}${aggWorked.length ? ` · Worked: ${aggWorked.join(", ")}` : ""}`
    : `Worked: ${aggWorked.length ? aggWorked.join(", ") : "Balanced flat"}${aggFailed.length ? ` · Ignore noise: ${aggFailed.join(", ")}` : ""}`;

  const settled = {
    modelVersion: active.modelVersion || 1,
    isLocked: Boolean(active.isLocked),
    lockedAtIst: active.lockedAtIst || null,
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
    attribution: { workingDrivers: aggWorked, failedDrivers: aggFailed },
    failureAutopsy,
    giftNiftyAtLock: active.giftNifty || null,
    mcNewsBiasAtLock: active.moneycontrolNews?.sentimentBias || null,
    driverSummary: active.aiOutlook || null,
    verifiedAt: new Date().toLocaleString("en-IN"),
  };

  const alreadyLogged = mem.history.some((h) => h.basedOnDate === settled.basedOnDate && h.targetSession === settled.targetSession);
  if (!alreadyLogged) {
    mem.history.unshift(settled);
    mem.history = mem.history.slice(0, 60);
  }
  mem.factorCalibration = computeFactorCalibration(mem.history);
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

    // Discover persistent Green->GapUp candle timings strictly from IN-SAMPLE trainSlots (never select by OOS/full!),
    // then report unbiased out-of-sample OOS hit-rate separately.
    let topBullTimings = [...allSlots.entries()]
      .filter(([t]) => !trapGuardSlots.has(t))
      .map(([t, full]) => {
        const tr = trainSlots.get(t) || { gN: 0, gUp: 0 };
        const oos = oosSlots.get(t) || { gN: 0, gUp: 0 };
        const fullPct = pctOf(full.gUp, full.gN);
        const strongPct = full.sgN >= 15 ? pctOf(full.sgUp, full.sgN) : fullPct;
        const trainPct = pctOf(tr.gUp, tr.gN);
        const oosPct = pctOf(oos.gUp, oos.gN);
        const persistent = tr.gN >= minTrN && trainPct >= trBaseUp + 1 && (oos.gN < minOosN || oosPct >= oosBaseUp);
        return {
          time: t,
          hitProbPct: fullPct,
          strongHitProbPct: strongPct,
          trainPct,
          oosPct,
          sampleN: full.gN,
          oosN: oos.gN,
          edgeVsBasePct: Number((trainPct - trBaseUp).toFixed(1)),
          persistent,
          rankScore: trainPct,
          recentMatches: full.gDates.slice(-5).reverse(),
        };
      })
      .filter((x) => x.persistent)
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, 4);

    if (!topBullTimings.length) {
      topBullTimings = [...allSlots.entries()]
        .filter(([t]) => !trapGuardSlots.has(t) && (trainSlots.get(t)?.gN || 0) >= Math.max(10, Math.floor(trN * 0.15)))
        .map(([t, full]) => {
          const tr = trainSlots.get(t) || { gN: 0, gUp: 0 };
          const oos = oosSlots.get(t) || { gN: 0, gUp: 0 };
          const trainPct = pctOf(tr.gUp, tr.gN);
          const oosPct = pctOf(oos.gUp, oos.gN);
          const fullPct = pctOf(full.gUp, full.gN);
          return {
            time: t,
            hitProbPct: fullPct,
            strongHitProbPct: full.sgN >= 10 ? pctOf(full.sgUp, full.sgN) : fullPct,
            trainPct,
            oosPct,
            sampleN: full.gN,
            oosN: oos.gN,
            edgeVsBasePct: Number((trainPct - trBaseUp).toFixed(1)),
            persistent: false,
            rankScore: trainPct,
            recentMatches: full.gDates.slice(-5).reverse(),
          };
        })
        .sort((a, b) => b.rankScore - a.rankScore)
        .slice(0, 4);
    }

    // Discover persistent Red->GapDown candle timings strictly from IN-SAMPLE trainSlots.
    let topBearTimings = [...allSlots.entries()]
      .filter(([t]) => !trapGuardSlots.has(t))
      .map(([t, full]) => {
        const tr = trainSlots.get(t) || { rN: 0, rDn: 0 };
        const oos = oosSlots.get(t) || { rN: 0, rDn: 0 };
        const fullPct = pctOf(full.rDn, full.rN);
        const strongPct = full.srN >= 15 ? pctOf(full.srDn, full.srN) : fullPct;
        const trainPct = pctOf(tr.rDn, tr.rN);
        const oosPct = pctOf(oos.rDn, oos.rN);
        const persistent = tr.rN >= minTrN && trainPct >= trBaseDn + 1 && (oos.rN < minOosN || oosPct >= oosBaseDn);
        return {
          time: t,
          hitProbPct: fullPct,
          strongHitProbPct: strongPct,
          trainPct,
          oosPct,
          sampleN: full.rN,
          oosN: oos.rN,
          edgeVsBasePct: Number((trainPct - trBaseDn).toFixed(1)),
          persistent,
          rankScore: trainPct,
          recentMatches: full.rDates.slice(-5).reverse(),
        };
      })
      .filter((x) => x.persistent)
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, 4);

    if (!topBearTimings.length) {
      topBearTimings = [...allSlots.entries()]
        .filter(([t]) => !trapGuardSlots.has(t) && (trainSlots.get(t)?.rN || 0) >= Math.max(10, Math.floor(trN * 0.15)))
        .map(([t, full]) => {
          const tr = trainSlots.get(t) || { rN: 0, rDn: 0 };
          const oos = oosSlots.get(t) || { rN: 0, rDn: 0 };
          const trainPct = pctOf(tr.rDn, tr.rN);
          const oosPct = pctOf(oos.rDn, oos.rN);
          const fullPct = pctOf(full.rDn, full.rN);
          return {
            time: t,
            hitProbPct: fullPct,
            strongHitProbPct: full.sgN >= 10 ? pctOf(full.srDn, full.srN) : fullPct,
            trainPct,
            oosPct,
            sampleN: full.rN,
            oosN: oos.rN,
            edgeVsBasePct: Number((trainPct - trBaseDn).toFixed(1)),
            persistent: false,
            rankScore: trainPct,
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

function isGlobalCueStale(g, basedOnDate) {
  if (!basedOnDate) return false;
  if (g.requiresFreshSession && (!g.mktDate || g.mktDate <= basedOnDate)) return true;
  if (g.requiresFreshCash && (!g.mktDate || g.mktDate < basedOnDate)) return true;
  return false;
}

function computeIndexGapScore({
  symbol,
  candles = [],
  ocRows = [],
  fullChainStats = null,
  liveIdxQuote = null,
  macro = {},
  participantOi = null,
  globalCues = [],
  gapAnalysis,
  basedOnDate,
  futData = null,
  candlePatternAnalysis = null,
  mcNews = null,
  niftySpotClose = null,
  niftyFutClose = null,
  ridgeModel = null,
  factorCalibration = null,
}) {
  const days = gapAnalysis?.days || [];
  const latestBarDay = days[days.length - 1];
  if (!latestBarDay && !(liveIdxQuote?.last > 0)) {
    return { symbol, direction: "FLAT", probabilityPct: 50, estGapPct: 0, estGapPts: 0, factors: {} };
  }

  // Prefer official closing/live exchange quote (e.g. Upstox 25931.5 adjusted close vs raw 15:25 candle 25885.85)
  const useLiveQuote = Boolean(liveIdxQuote?.last > 0);
  const spotClose = useLiveQuote ? Number(liveIdxQuote.last) : Number(latestBarDay.close);
  const sessHigh = useLiveQuote && liveIdxQuote.high > 0 ? Math.max(liveIdxQuote.high, latestBarDay?.high || 0) : (latestBarDay?.high ?? spotClose);
  const sessLow = useLiveQuote && liveIdxQuote.low > 0 ? Math.min(liveIdxQuote.low, latestBarDay?.low || Infinity) : (latestBarDay?.low ?? spotClose);

  // 1. Local Closing Structure + After-3PM Spot Thrust (15:00 -> Official Close)
  // Empirical 2Y: CLOSE_POS alone is only r=+0.124 (53.2%), while PREV_RET mean-reverts (Ridge w=-0.135) — keep bounded!
  const rng = Math.max(sessHigh - sessLow, 0.5);
  const closePos = Math.max(0, Math.min(1, (spotClose - sessLow) / rng));
  const closeScore = (closePos - 0.5) * 14; // -7 .. +7
  const dayBars = candles.filter((b) => String(b.ts).startsWith(basedOnDate));
  const bar1500 = dayBars.find((b) => String(b.ts).slice(11, 16) >= "15:00");
  const after3SpotPct = bar1500?.o > 0 ? ((spotClose - bar1500.o) / bar1500.o) * 100 : 0;
  const after3SpotScore = Math.max(-3, Math.min(3, after3SpotPct * 8));

  const prevCloseRef = days.length >= 2 ? Number(days[days.length - 2].close || spotClose) : spotClose;
  const prevDayRetPct = prevCloseRef > 0 ? ((spotClose - prevCloseRef) / prevCloseRef) * 100 : 0;
  // Mean-reversion nudge when single-day crash/rally stretches > 0.7% (captured by 2Y Ridge PREV_RET w=-0.1348)
  const reversionScore = Math.abs(prevDayRetPct) >= 0.7 ? Math.max(-3, Math.min(3, -prevDayRetPct * 1.4)) : 0;

  // 2. 5-Day Multi-Session Drift (modest r=+0.070)
  const day5 = days.length ? days[Math.max(0, days.length - 6)] : null;
  const weekRetPct = day5?.close > 0 ? ((spotClose - day5.close) / day5.close) * 100 : 0;
  const trendScore = Math.max(-3, Math.min(3, weekRetPct * 1.1));

  // 3. Cash FII/DII Institutional Flow + NSE Derivatives Participant (FII / DII / PRO / RETAILER)
  const fiiNet = Number(macro?.fiiDiiTotalNet ?? 0);
  const fiiBias = String(macro?.fiiDiiBias || "").toUpperCase();
  const fiiFresh = !macro?.fiiDiiDate || !basedOnDate || macro.fiiDiiDate >= basedOnDate;
  const fiiWeight = fiiFresh ? 1.0 : 0.4;
  let fiiScore = fiiBias === "BULLISH" ? 6 : fiiBias === "BEARISH" ? -6 : 0;
  if (fiiNet !== 0) fiiScore = Math.max(-10, Math.min(10, fiiNet / 250));
  fiiScore *= fiiWeight;

  const partFresh = !participantOi?.date || !basedOnDate || participantOi.date >= basedOnDate;
  const partWeight = participantOi ? (partFresh ? 1.0 : 0.55) : 0;
  const partScore = participantOi ? Math.max(-10, Math.min(10, (participantOi.smartScore || 0) * partWeight)) : 0;

  // 4. Smooth Option Chain Pillar (Full-Chain PCR + Net OI Chg + Volume PCR + Wall Magnet + IV Skew — NO sudden cliff!)
  const totalPeChg = fullChainStats?.fullPeChg ?? ocRows.reduce((s, r) => s + Number(r.pe_chg_oi || 0), 0);
  const totalCeChg = fullChainStats?.fullCeChg ?? ocRows.reduce((s, r) => s + Number(r.ce_chg_oi || 0), 0);
  const totalPe = fullChainStats?.fullPeOi ?? ocRows.reduce((s, r) => s + Number(r.pe_oi || 0), 0);
  const totalCe = fullChainStats?.fullCeOi ?? ocRows.reduce((s, r) => s + Number(r.ce_oi || 0), 0);
  const pcr = fullChainStats?.fullPcr ?? (totalCe > 0 ? totalPe / totalCe : 1.0);
  const volPcr = fullChainStats?.volPcr ?? null;
  const ivSkew = fullChainStats?.ivSkew ?? null;
  const pcrSmooth = Math.max(-5, Math.min(5, (pcr - 0.95) * 11));
  const oiChgDen = Math.max(totalPe + totalCe, 1);
  const oiChgScore = Math.max(-3.5, Math.min(3.5, ((totalPeChg - totalCeChg) / oiChgDen) * 35));
  const volPcrScore = volPcr != null ? Math.max(-2.5, Math.min(2.5, (volPcr - 0.95) * 6)) : 0;
  const skewScore = ivSkew != null ? Math.max(-2, Math.min(2, ivSkew * -0.45)) : 0;
  const oiScore = Math.max(-10, Math.min(10, pcrSmooth + oiChgScore + volPcrScore + skewScore));

  // 5. Heavyweight Constituent Accumulation (modest bounded weight)
  const constInfo = macro?.constituents?.[symbol];
  const wtdChg = Number(constInfo?.weightedChangePct ?? 0);
  const constScore = Math.max(-5, Math.min(5, wtdChg * 5));

  // 6. Timezone-Aware Live Global Equity & Futures Cue
  //    CRITICAL FIX: Do NOT double-count GIFT_NIFTY using its raw pChange inside eqWeighted!
  //    Compare GIFT Nifty Futures directly against NIFTY FUTURES CLOSE (removes +40..60pt carry-basis illusion!).
  let eqWeighted = 0;
  let eqWeightSum = 0;
  for (const g of globalCues) {
    if (g.last == null || !g.weight || g.key === "GIFT_NIFTY") continue;
    if (isGlobalCueStale(g, basedOnDate)) continue;
    let w = g.weight;
    if (g.group === "US_FUT" || g.group === "EUROPE" || g.group === "INDIA_ADR") w *= 1.5;
    eqWeighted += g.pChange * w;
    eqWeightSum += w;
  }
  const avgEqChg = eqWeightSum > 0 ? eqWeighted / eqWeightSum : 0;
  const eqScore = Math.max(-24, Math.min(24, avgEqChg * 22));

  const giftCue = globalCues.find((g) => g.key === "GIFT_NIFTY");
  const niftyBaseSpot = Number(niftySpotClose || (symbol === "NIFTY" ? spotClose : 0));
  const niftyBaseFut = Number(niftyFutClose || (symbol === "NIFTY" ? futData?.futLtp : 0) || niftyBaseSpot);
  const hasGift = Boolean(giftCue?.last > 0 && niftyBaseFut > 0);
  const giftSpreadVsSpotPts = hasGift && niftyBaseSpot > 0 ? Number((giftCue.last - niftyBaseSpot).toFixed(1)) : 0;
  const giftSpreadVsFutPts = hasGift ? Number((giftCue.last - niftyBaseFut).toFixed(1)) : 0;
  const giftSpreadPct = hasGift ? Number(((giftSpreadVsFutPts / niftyBaseFut) * 100).toFixed(2)) : 0;
  const giftScore = hasGift
    ? Math.max(-14, Math.min(14, giftSpreadPct * 28))
    : 0;

  // Live 2-Year Ridge Regression Gap Forecast (uses active cues, falling back to futures proxy for US cash prior to 20:00 IST)
  let ridgeGapPct = null;
  if (ridgeModel?.fCols && ridgeModel?.weights) {
    const getCue = (k) => globalCues.find((g) => g.key === k);
    const activeVal = (k, fallbackKey = null) => {
      const c = getCue(k);
      if (c?.last != null && !isGlobalCueStale(c, basedOnDate)) return Number(c.pChange ?? 0);
      if (fallbackKey) {
        const fb = getCue(fallbackKey);
        if (fb?.last != null) return Number(fb.pChange ?? 0);
      }
      return Number(ridgeModel.means?.[k === "SP500_FUT" ? "SP500" : k] ?? 0);
    };
    const featsNow = {
      INDA: activeVal("INDIA_ETF", "SP500_FUT"),
      SP500: activeVal("SP500", "SP500_FUT"),
      DOW: activeVal("DOW", "DOW_FUT"),
      NASDAQ: activeVal("NASDAQ", "NASDAQ_FUT"),
      DAX: activeVal("DAX"),
      USVIX: activeVal("USVIX"),
      BRENT: activeVal("BRENT"),
      USDINR: activeVal("USDINR"),
      DXY: activeVal("DXY"),
      CLOSE_POS: closePos - 0.5,
      PREV_RET: prevDayRetPct,
      WK_RET: weekRetPct,
    };
    let s = Number(ridgeModel.yMean || 0);
    for (const fn of ridgeModel.fCols) {
      const v = Number(featsNow[fn] ?? ridgeModel.means[fn] ?? 0);
      s += Number(ridgeModel.weights[fn] || 0) * ((v - Number(ridgeModel.means[fn] || 0)) / (Number(ridgeModel.stds[fn]) || 1));
    }
    ridgeGapPct = Number(Math.max(-2.5, Math.min(2.5, s)).toFixed(2));
  }

  // 7. CBOE VIX Inverse Cue (empirically r=-0.381 on 483 days!)
  const usVix = globalCues.find((g) => g.key === "USVIX");
  const usVixScore = usVix?.last != null && !isGlobalCueStale(usVix, basedOnDate)
    ? Math.max(-14, Math.min(14, -usVix.pChange * 1.6))
    : 0;

  // 8. Crude Oil Asymmetric Shock & Level Score (empirically r=-0.177 — dampened so small +0.5% oil drift doesn't hijack)
  const oilImpact = computeCrudeOilImpact(globalCues, symbol);

  // 9. Macro FX, Dollar Index & Yields
  const inr = globalCues.find((g) => g.key === "USDINR");
  const dxy = globalCues.find((g) => g.key === "DXY");
  const us10 = globalCues.find((g) => g.key === "US10Y");
  const gold = globalCues.find((g) => g.key === "GOLD");
  const fxRateScore = Math.max(
    -10,
    Math.min(
      10,
      (inr?.last != null ? -inr.pChange * 8 : 0) +
      (dxy?.last != null ? -dxy.pChange * 6 : 0) +
      (us10?.last != null && !isGlobalCueStale(us10, basedOnDate) ? -us10.pChange * 1.4 : 0) +
      (gold?.last != null ? gold.pChange * 1.2 : 0)
    )
  );

  // 10. India VIX Dampener/Amplifier
  const vixChg = Number(macro?.vixChangePct ?? 0);
  const vixScore = vixChg <= -3 ? 4 : vixChg >= 4 ? -4 : 0;

  // Global & Macro Pillar (raised cap +-26 to match real 2Y empirical dominance of INDA/DOW/SP500/USVIX + true GIFT gap)
  const globalScore = Math.max(-26, Math.min(26, Math.round(eqScore + giftScore + usVixScore + oilImpact.oilScore * 0.5 + fxRateScore + vixScore)));

  // 11. Big-Player Index Futures & Post-3PM OI / Basis Positioning (capped +-12)
  const futScore = Math.max(-12, Math.min(12, Number(futData?.futScore ?? 0)));

  // 12. Empirical 3:05-3:25 PM Vault Candle Pattern Edge (capped +-8)
  const cdlScore = Math.max(-8, Math.min(8, Number(candlePatternAnalysis?.candleScore ?? 0)));

  // 13. Moneycontrol News Cause-and-Effect Catalyst Score (symbol-aware, capped +-6)
  let mcNewsRaw = Number(mcNews?.newsScore ?? 0);
  if (mcNews?.headlines?.length) {
    const symImpactSum = mcNews.headlines
      .filter((h) => Array.isArray(h.sectors) && (h.sectors.includes(symbol) || (symbol === "BANKNIFTY" && h.sectors.includes("PSU BANKS"))))
      .reduce((s, h) => s + Number(h.impactScore || 0), 0);
    if (symImpactSum !== 0) mcNewsRaw += symImpactSum * 0.35;
  }
  const newsScore = Math.max(-6, Math.min(6, Math.round(mcNewsRaw)));

  // Balanced 7 Independent Pillars (prevents weak STR from drowning out Global/FII/Futures/GIFT!)
  const strRaw = Math.max(-12, Math.min(12, Math.round(closeScore + trendScore + constScore + after3SpotScore + reversionScore)));
  const instRaw = Math.max(-16, Math.min(16, Math.round(fiiScore + partScore)));
  const rawPillars = [
    { id: "GLB", label: "Global+GIFT+VIX", rawScore: Math.round(globalScore) },
    { id: "INST", label: "FII/DII/Pro/Retail", rawScore: instRaw },
    { id: "OI", label: "Option PCR+Walls", rawScore: Math.round(oiScore) },
    { id: "FUT", label: "Futures+3PM Flow", rawScore: Math.round(futScore) },
    { id: "STR", label: "Close+Const+Rev", rawScore: strRaw },
    { id: "CDL", label: "5m Candle Timings", rawScore: Math.round(cdlScore) },
    { id: "NEWS", label: "Moneycontrol News+Macro", rawScore: newsScore },
  ];
  const calWeights = factorCalibration?.weights || {};
  const pillars = rawPillars.map((p) => {
    const info = calWeights[p.id];
    const mult = Number(info?.multiplier ?? 1.0);
    return {
      ...p,
      weight: mult,
      status: info?.status || "NORMAL",
      liveAccPct: info?.accPct ?? null,
      score: Math.round(p.rawScore * mult),
    };
  });

  let bullPillars = 0;
  let bearPillars = 0;
  let neutralPillars = 0;
  for (const p of pillars) {
    if (p.score >= 2) bullPillars += 1;
    else if (p.score <= -2) bearPillars += 1;
    else neutralPillars += 1;
  }

  let rawTotal = pillars.reduce((s, p) => s + p.score, 0);
  // Anti-GLB Hijack Guard: if >=3 domestic pillars agree AGAINST GLB, dampen GLB so US futures don't flip domestic bearish/bullish consensus
  const domPillars = pillars.filter((p) => p.id !== "GLB");
  const glbPillar = pillars.find((p) => p.id === "GLB");
  const domBull = domPillars.filter((p) => p.score >= 2).length;
  const domBear = domPillars.filter((p) => p.score <= -2).length;
  if (glbPillar && ((glbPillar.score >= 6 && domBear >= 3 && domBull === 0) || (glbPillar.score <= -6 && domBull >= 3 && domBear === 0))) {
    const dampened = Math.round(glbPillar.score * 0.5);
    rawTotal = rawTotal - glbPillar.score + dampened;
    glbPillar.dampenedFrom = glbPillar.score;
    glbPillar.score = dampened;
  }
  const dominantCount = rawTotal >= 0 ? bullPillars : bearPillars;
  const opposingCount = rawTotal >= 0 ? bearPillars : bullPillars;
  const isSplitConflict = bullPillars >= 2 && bearPillars >= 2;
  const isSingleFactorOnly = dominantCount <= 1;

  let consensusTag = `${dominantCount}/${rawPillars.length} ALIGNED`;
  let effectiveScore = rawTotal;
  if (isSingleFactorOnly && Math.abs(rawTotal) > 8) {
    // Reject single-factor hijack: scale down so 1 outlier cannot call GAP_UP / GAP_DOWN alone
    effectiveScore = Math.round(rawTotal * 0.45);
    consensusTag = `1-FACTOR BLOCKED (${bullPillars}↑/${bearPillars}↓ → FLAT)`;
  } else if (isSplitConflict) {
    // Mixed/conflicted pillars -> dampen magnitude cleanly and require consensus before high conviction
    effectiveScore = Math.round(rawTotal * 0.65);
    consensusTag = `SPLIT (${bullPillars}↑/${bearPillars}↓/${neutralPillars}—)`;
  } else if (dominantCount >= 4 && opposingCount <= 1) {
    consensusTag = `STRONG CONSENSUS (${dominantCount}/${rawPillars.length})`;
  }

  const totalScore = Math.max(-100, Math.min(100, Math.round(effectiveScore)));
  const canCallStrongGap = !isSingleFactorOnly && (!isSplitConflict || dominantCount >= 4 || Math.abs(totalScore) >= 24);
  const rawEstGapPct = totalScore * 0.011;
  let blendedGapPct = rawEstGapPct;
  if (ridgeGapPct != null && hasGift) {
    blendedGapPct = ridgeGapPct * 0.38 + giftSpreadPct * 0.37 + rawEstGapPct * 0.25;
  } else if (hasGift) {
    blendedGapPct = giftSpreadPct * 0.55 + rawEstGapPct * 0.45;
  } else if (ridgeGapPct != null) {
    blendedGapPct = ridgeGapPct * 0.55 + rawEstGapPct * 0.45;
  }
  const estGapPctRaw = Number(Math.max(-2.5, Math.min(2.5, blendedGapPct)).toFixed(2));
  // Keep direction label and estimated gap points 100% sign-consistent (never display FLAT_DOWN with +10p!)
  let direction =
    canCallStrongGap && totalScore >= 18
      ? "GAP_UP"
      : canCallStrongGap && totalScore <= -18
        ? "GAP_DOWN"
        : totalScore >= 7
          ? "FLAT_UP"
          : totalScore <= -7
            ? "FLAT_DOWN"
            : "FLAT";
  let estGapPct = estGapPctRaw;
  if (direction.includes("UP") && estGapPct < 0) {
    if (Math.abs(estGapPct) <= 0.08 || isSplitConflict) {
      direction = "FLAT";
    } else {
      estGapPct = 0.05;
    }
  } else if (direction.includes("DOWN") && estGapPct > 0) {
    if (Math.abs(estGapPct) <= 0.08 || isSplitConflict) {
      direction = "FLAT";
    } else {
      estGapPct = -0.05;
    }
  }
  const estGapPts = Math.round((spotClose * estGapPct) / 100);
  const estOpenSpot = Math.round(spotClose + estGapPts);
  const rawProb = 50 + Math.abs(totalScore) * 0.42 + Math.max(0, dominantCount - opposingCount) * 2.5;
  const maxAllowedProb = isSingleFactorOnly ? 55 : isSplitConflict ? 61 : direction === "FLAT" ? 56 : 89;
  const probabilityPct = Math.min(maxAllowedProb, Math.max(51, Math.round(rawProb)));

  return {
    symbol,
    closeSpot: Number(spotClose.toFixed(2)),
    estOpenSpot,
    closePosPct: Math.round(closePos * 100),
    after3SpotPct: Number(after3SpotPct.toFixed(2)),
    weekRetPct: Number(weekRetPct.toFixed(2)),
    ridgeGapPct,
    pcr: Number(pcr.toFixed(2)),
    volPcr,
    ivSkew,
    maxPeStrike: fullChainStats?.maxPeStrike ?? null,
    maxCeStrike: fullChainStats?.maxCeStrike ?? null,
    direction,
    totalScore,
    rawScoreBeforeConsensus: rawTotal,
    probabilityPct,
    estGapPct,
    estGapPts,
    consensus: {
      bullPillars,
      bearPillars,
      neutralPillars,
      dominantCount,
      opposingCount,
      isSplitConflict,
      isSingleFactorOnly,
      tag: consensusTag,
      pillars,
    },
    oilImpact,
    giftNifty: giftCue?.last > 0
      ? {
        last: giftCue.last,
        pChange: giftCue.pChange ?? 0,
        changePts: giftCue.changePts ?? 0,
        baselineFutClose: niftyBaseFut,
        spreadVsFutPts: giftSpreadVsFutPts,
        spreadVsNiftyPts: giftSpreadVsSpotPts,
        spreadVsNiftyPct: giftSpreadPct,
        mktTimeIst: giftCue.mktTimeIst || "",
      }
      : null,
    futures: futData || null,
    candlePatternAnalysis: candlePatternAnalysis || null,
    factors: {
      closeScore: Math.round(closeScore + after3SpotScore),
      trendScore: Math.round(trendScore),
      fiiScore: Math.round(fiiScore),
      partScore: Math.round(partScore),
      oiScore: Math.round(oiScore),
      constScore: Math.round(constScore),
      futScore: Math.round(futScore),
      cdlScore: Math.round(cdlScore),
      newsScore,
      giftScore: Math.round(giftScore),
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
    GIFT_NIFTY: 0.78,
    DOW: corrMap.DOW_OVERNIGHT?.r ?? 0.43,
    SP500: corrMap.SP500_OVERNIGHT?.r ?? 0.38,
    SP500_FUT: 0.44,
    DOW_FUT: 0.42,
    NASDAQ: corrMap.NASDAQ_OVERNIGHT?.r ?? 0.32,
    NASDAQ_FUT: 0.35,
    INDIA_ETF: 0.55,
    FTSE: 0.31,
    DAX: 0.33,
    NIKKEI: corrMap.NIKKEI_MORNING?.r ?? 0.48,
    HANGSENG: corrMap.HANGSENG_MORNING?.r ?? 0.48,
    BRENT: corrMap.BRENT_OIL?.r ?? -0.18,
    WTI: -0.19,
    USDINR: corrMap.USDINR?.r ?? -0.15,
    DXY: -0.22,
    USVIX: corrMap.USVIX_OVERNIGHT?.r ?? -0.39,
    US10Y: -0.12,
    GOLD: 0.17,
  };

  return globalCues.map((g) => {
    const staleSession = isGlobalCueStale(g, basedOnDate);
    const effChg = g.inverse ? -g.pChange : g.pChange;
    const indiaEffect = staleSession
      ? g.group === "US_CASH" || g.group === "INDIA_ADR" || g.group === "RATES"
        ? "OPENS 20:00 IST"
        : "PRICED IN CLOSE"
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
      mktTimeIst: g.mktTimeIst || "",
      inverse: Boolean(g.inverse),
      activeInScore: !staleSession,
      indiaEffect,
      rGap: corrByKey[g.key] ?? 0,
    };
  });
}

function buildMultiIndexGapPredictions({
  candlesBySymbol = {},
  ocBySymbol = {},
  fullChainBySymbol = {},
  liveIndexQuotes = {},
  macro = {},
  participantOi = null,
  globalCues = [],
  futuresFlow = {},
  mcNews = null,
  niftyAnalysis,
  latestTradingDate,
  mode,
  factorCalibration = null,
  ridgeModel = null,
}) {
  const syms = Object.keys(candlesBySymbol).length ? Object.keys(candlesBySymbol) : ["NIFTY", "BANKNIFTY", "SENSEX"];
  const vaultCandleStats = getVaultCandleProbabilityStats(syms);
  const niftyCdl = candlesBySymbol.NIFTY || [];
  const niftySpotClose = Number(liveIndexQuotes.NIFTY?.last || niftyCdl[niftyCdl.length - 1]?.c || 0) || null;
  const niftyFutClose = Number(futuresFlow?.NIFTY?.futLtp || 0) || null;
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
      fullChainStats: fullChainBySymbol[sym] || null,
      liveIdxQuote: liveIndexQuotes[sym] || null,
      macro,
      participantOi,
      globalCues,
      gapAnalysis: ga,
      basedOnDate: latestTradingDate,
      mode,
      futData: futuresFlow[sym] || null,
      candlePatternAnalysis: cdlClues,
      mcNews,
      niftySpotClose,
      niftyFutClose,
      ridgeModel,
      factorCalibration,
    });
  }
  return indexPredictions;
}

/**
 * Lightweight live intraday gap preview (09:15-14:59 IST, throttled every 60s, no AI calls)
 * so the top Signal Card can display a real-time pre-3PM Tomorrow Gap preview badge.
 */
export async function updateIntradayGapPreview({ candlesBySymbol = {}, ocBySymbol = {}, fullChainBySymbol = {}, liveIndexQuotes = {}, macro = {}, pairs = [], token = "" } = {}) {
  const win = getGapWindowState();
  const niftyCandles = candlesBySymbol.NIFTY || [];
  if (!niftyCandles.length) return gapPredictorState.intradayPreview;

  if (gapPredictorState.intradayPreview && Date.now() - gapPredictorState.lastPreviewAt < 60_000) {
    return gapPredictorState.intradayPreview;
  }

  const niftyAnalysis = buildHistoricalGapAnalysis(niftyCandles);
  const latestTradingDate = niftyAnalysis.days[niftyAnalysis.days.length - 1]?.date || win.date;
  const [globalCues, participantOi, futuresFlow, mcNews] = await Promise.all([
    fetchGlobalMacroCues(false),
    fetchParticipantOiData(latestTradingDate, false).catch(() => null),
    fetchFuturesInstitutionalFlow({
      pairs,
      token,
      candlesBySymbol,
      ocBySymbol,
      liveIndexQuotes,
      basedOnDate: latestTradingDate,
      mode: "LIVE_PRE_CLOSE_SCAN",
      force: false,
    }).catch(() => ({})),
    fetchMoneycontrolMarketNews({ force: false, maxAgeMs: 180_000, includeAi: false }).catch(() => getCachedMoneycontrolNews()),
  ]);

  const factorCalibration = computeFactorCalibration(loadGapMemory().history);
  const ridgeModel = gapPredictorState.empiricalCalibration?.ridgeModel || loadGapMemory().empiricalRelation?.ridgeModel || null;
  const indexPredictions = buildMultiIndexGapPredictions({
    candlesBySymbol,
    ocBySymbol,
    fullChainBySymbol,
    liveIndexQuotes,
    macro,
    participantOi,
    globalCues,
    futuresFlow,
    mcNews,
    niftyAnalysis,
    latestTradingDate,
    mode: "LIVE_PRE_CLOSE_SCAN",
    factorCalibration,
    ridgeModel,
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
    giftNifty: niftyPred?.giftNifty || null,
    mcNewsBias: mcNews?.sentimentBias || null,
    niftyPrediction: niftyPred,
    indices: indexPredictions,
  };
  return gapPredictorState.intradayPreview;
}

function summarizeMcNewsForUi(mcNews) {
  if (!mcNews) return null;
  return {
    source: mcNews.source || "moneycontrol.com/news",
    fetchedDate: mcNews.fetchedDate || "",
    syncedAtIst: mcNews.syncedAtIst || "",
    sectionsOk: mcNews.sectionsOk || [],
    totalScanned: mcNews.totalScanned || 0,
    newsScore: mcNews.newsScore ?? 0,
    sentimentBias: mcNews.sentimentBias || "NEUTRAL",
    bullCount: mcNews.bullCount ?? 0,
    bearCount: mcNews.bearCount ?? 0,
    hotCauses: (mcNews.hotCauses || []).slice(0, 4),
    headlines: (mcNews.headlines || []).slice(0, 8).map((h) => ({
      section: h.section,
      sectionLabel: h.sectionLabel,
      title: h.title,
      impactBias: h.impactBias,
      impactScore: h.impactScore,
      causeEffect: h.causeEffect,
      sectors: h.sectors,
      url: h.url,
    })),
    aiSynthesis: mcNews.aiSynthesis || null,
    intradayTimeline: (mcNews.intradayTimeline || []).slice(0, 6),
  };
}

/**
 * Deep Next-Day Gap Predictor (Active 15:00-15:30 IST Live Pre-Close + Closed Market).
 * Forms during 15:00-15:24 IST, LOCKS/FIXES the official next-day call at >=15:25 IST (or post-close)
 * so the final decision never flips back and forth unless user explicitly requests unlock=true.
 */
export async function runDeepGapScan({ candlesBySymbol = {}, ocBySymbol = {}, fullChainBySymbol = {}, liveIndexQuotes = {}, macro = {}, pairs = [], token = "", force = false, unlock = false, lockNow = false } = {}) {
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
  let latestTradingDate = niftyAnalysis.days[niftyAnalysis.days.length - 1]?.date || win.date;

  const prevActive = mem.activePrediction;
  // Never let midnight / empty-intraday-feed rollbacks overwrite a newer locked prediction!
  if (prevActive?.isLocked && prevActive.basedOnDate && latestTradingDate < prevActive.basedOnDate) {
    latestTradingDate = prevActive.basedOnDate;
  }
  const ageMs = prevActive?.generatedAtMs ? Date.now() - prevActive.generatedAtMs : Infinity;
  const maxFreshMs = win.mode === "LIVE_PRE_CLOSE_SCAN" ? 30_000 : 60_000;
  const isSameSession = Boolean(
    prevActive &&
    prevActive.modelVersion === GAP_MODEL_VERSION &&
    prevActive.basedOnDate === latestTradingDate
  );
  const isLockedForSession = Boolean(isSameSession && prevActive.isLocked && !unlock);
  const hasNewerFii = Boolean(macro?.fiiDiiDate && prevActive?.fiiDiiDate && macro.fiiDiiDate > prevActive.fiiDiiDate);
  const cachedPart = getCachedParticipantOi();
  const hasNewerPart = Boolean(cachedPart?.date && prevActive?.participantOi?.date && cachedPart.date > prevActive.participantOi.date);

  if (isLockedForSession) {
    const isPreOpen = win.mode === "PRE_OPEN_FINAL_CHECK";
    const monitorTtlMs = isPreOpen ? 20_000 : 90_000;
    const monitorAgeMs = prevActive.liveMonitor?.updatedAtMs ? Date.now() - prevActive.liveMonitor.updatedAtMs : Infinity;
    const postCloseSpotDrift =
      win.mode === "POST_CLOSE_PREDICTOR" &&
      liveIndexQuotes.NIFTY?.last > 0 &&
      prevActive.indices?.NIFTY?.closeSpot != null &&
      Math.abs(Number(liveIndexQuotes.NIFTY.last) - Number(prevActive.indices.NIFTY.closeSpot)) >= 0.5;
    const needMonitorSync = force || hasNewerFii || hasNewerPart || !prevActive.liveMonitor?.factorsBySymbol || postCloseSpotDrift || monitorAgeMs >= monitorTtlMs;
    if (!needMonitorSync || gapPredictorState.isScanning) {
      return {
        window: win,
        activePrediction: prevActive,
        history: mem.history.slice(0, 15),
        historicalStats: mem.historicalStats || niftyAnalysis.stats,
        empiricalRelation: mem.empiricalRelation || gapPredictorState.empiricalCalibration,
        recentGapDays: mem.recentGapDays.length ? mem.recentGapDays : niftyAnalysis.dailyGaps.slice(-12).reverse(),
      };
    }

    gapPredictorState.isScanning = true;
    try {
      const [globalCues, participantOi, mcNews, empiricalRelation, settledFuturesFlow] = await Promise.all([
        fetchGlobalMacroCues(Boolean(force)),
        fetchParticipantOiData(latestTradingDate, force).catch(() => cachedPart || prevActive.participantOi),
        fetchMoneycontrolMarketNews({ force: false, maxAgeMs: 60_000, includeAi: false }).catch(() => getCachedMoneycontrolNews()),
        refreshEmpiricalGlobalRelation(false).catch(() => mem.empiricalRelation || gapPredictorState.empiricalCalibration),
        token && (!prevActive.indices?.NIFTY?.futures?.futOiDayChgPct || (win.mode === "POST_CLOSE_PREDICTOR" && !prevActive.indices?.NIFTY?.futures?.postCloseSettled))
          ? fetchFuturesInstitutionalFlow({ pairs, token, candlesBySymbol, ocBySymbol, liveIndexQuotes, basedOnDate: latestTradingDate, mode: win.mode, force: true }).catch(() => ({}))
          : Promise.resolve({}),
      ]);
      const enrichedCues = enrichGlobalCuesWithIndiaImpact(globalCues, latestTradingDate, empiricalRelation);
      const oilImpact = computeCrudeOilImpact(globalCues, "NIFTY");
      const bankOilImpact = computeCrudeOilImpact(globalCues, "BANKNIFTY");
      const niftyLiveClose = Number(liveIndexQuotes.NIFTY?.last || candlesBySymbol.NIFTY?.[candlesBySymbol.NIFTY.length - 1]?.c || 0) || null;
      const niftyFutSettled = settledFuturesFlow?.NIFTY || prevActive.indices?.NIFTY?.futures || null;
      const niftyFutCloseLive = Number(niftyFutSettled?.futLtp || 0) || null;
      const ridgeLiveModel = empiricalRelation?.ridgeModel || mem.empiricalRelation?.ridgeModel || null;
      const shadowBySym = {};
      const factorsBySymbol = {};
      const updatedIndices = { ...(prevActive.indices || {}) };
      for (const sym of Object.keys(candlesBySymbol)) {
        const symCandles = candlesBySymbol[sym] || [];
        if (!symCandles.length) continue;
        const prevIdxPred = prevActive.indices?.[sym] || null;
        const futSym = settledFuturesFlow?.[sym] ? { ...settledFuturesFlow[sym], postCloseSettled: win.mode === "POST_CLOSE_PREDICTOR" } : (prevIdxPred?.futures || null);
        const gaSym = sym === "NIFTY" ? niftyAnalysis : buildHistoricalGapAnalysis(symCandles);
        const shadow = computeIndexGapScore({
          symbol: sym,
          candles: symCandles,
          ocRows: ocBySymbol[sym] || [],
          fullChainStats: fullChainBySymbol[sym] || null,
          liveIdxQuote: liveIndexQuotes[sym] || null,
          macro,
          participantOi,
          globalCues,
          gapAnalysis: gaSym,
          basedOnDate: latestTradingDate,
          futData: futSym,
          candlePatternAnalysis: prevIdxPred?.candlePatternAnalysis || null,
          mcNews,
          niftySpotClose: niftyLiveClose,
          niftyFutClose: niftyFutCloseLive,
          ridgeModel: ridgeLiveModel,
          factorCalibration: mem.factorCalibration,
        });
        shadowBySym[sym] = shadow;
        factorsBySymbol[sym] = {
          ...(shadow.factors || {}),
          liveDir: shadow.direction,
          liveProbPct: shadow.probabilityPct,
          liveEstGapPts: shadow.estGapPts,
          liveEstOpenSpot: shadow.estOpenSpot,
          liveRidgeGapPct: shadow.ridgeGapPct,
        };
        if (prevIdxPred && win.mode === "POST_CLOSE_PREDICTOR") {
          updatedIndices[sym] = {
            ...prevIdxPred,
            closeSpot: liveIndexQuotes[sym]?.last > 0 ? shadow.closeSpot : prevIdxPred.closeSpot,
            closePosPct: liveIndexQuotes[sym]?.last > 0 ? shadow.closePosPct : prevIdxPred.closePosPct,
            giftNifty: shadow.giftNifty || prevIdxPred.giftNifty,
            futures: futSym || prevIdxPred.futures,
            ridgeGapPct: shadow.ridgeGapPct,
          };
        }
      }
      const shadowNifty = shadowBySym.NIFTY || prevActive.niftyPrediction;
      const syncedNiftyPred = prevActive.niftyPrediction
        ? {
            ...prevActive.niftyPrediction,
            closeSpot: updatedIndices.NIFTY?.closeSpot ?? prevActive.niftyPrediction.closeSpot,
            closePosPct: updatedIndices.NIFTY?.closePosPct ?? prevActive.niftyPrediction.closePosPct,
            giftNifty: shadowNifty?.giftNifty || prevActive.niftyPrediction.giftNifty,
            futures: updatedIndices.NIFTY?.futures || prevActive.niftyPrediction.futures,
            ridgeGapPct: shadowNifty?.ridgeGapPct ?? prevActive.niftyPrediction.ridgeGapPct,
          }
        : prevActive.niftyPrediction;
      const lockedDir = prevActive.niftyPrediction?.direction || "FLAT";
      const curDir = shadowNifty?.direction || lockedDir;
      const dirAligned =
        (lockedDir.includes("UP") && curDir.includes("UP")) ||
        (lockedDir.includes("DOWN") && curDir.includes("DOWN")) ||
        (lockedDir.includes("FLAT") && curDir.includes("FLAT"));
      const nowIst = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" });
      const prevCloseSpot = Number(prevActive.indices?.NIFTY?.closeSpot || prevActive.niftyPrediction?.closeSpot || 0);
      const liveSpotNifty = Number(liveIndexQuotes.NIFTY?.last || 0);
      const eqOpenAvailable = Boolean(isPreOpen && win.hhmm >= 907 && liveSpotNifty > 0 && prevCloseSpot > 0);
      const eqGapPts = eqOpenAvailable ? Number((liveSpotNifty - prevCloseSpot).toFixed(1)) : null;
      const eqGapPct = eqOpenAvailable ? Number((((liveSpotNifty - prevCloseSpot) / prevCloseSpot) * 100).toFixed(2)) : null;
      const preOpenFinalCheck = isPreOpen
        ? {
            active: true,
            hhmm: win.hhmm,
            isEquilibriumWindow: Boolean(win.isEquilibriumWindow),
            eqOpenSpot: eqOpenAvailable ? liveSpotNifty : null,
            eqGapPts,
            eqGapPct,
            giftVsFutPts: shadowNifty?.giftNifty?.spreadVsFutPts ?? null,
            syncedAtIst: nowIst,
          }
        : null;
      const statusTextFinal = eqOpenAvailable
        ? `PRE-OPEN EQ: ${liveSpotNifty} (${eqGapPts >= 0 ? "+" : ""}${eqGapPts}p / ${eqGapPct >= 0 ? "+" : ""}${eqGapPct}%) · GIFT-FUT ${shadowNifty?.giftNifty?.spreadVsFutPts ?? "--"}p`
        : isPreOpen
          ? `PRE-OPEN CHECK (${win.time}) · ${curDir} ${shadowNifty?.probabilityPct ?? "--"}% · GIFT-FUT ${shadowNifty?.giftNifty?.spreadVsFutPts ?? "--"}p`
          : dirAligned
            ? `CONFIRMS FIXED CALL (${curDir} ${shadowNifty?.probabilityPct ?? "--"}%)`
            : `OVERNIGHT DRIFT: ${curDir} (${shadowNifty?.probabilityPct ?? "--"}%) · FIXED ${lockedDir} HELD`;
      const updatedLocked = {
        ...prevActive,
        mode: win.mode,
        scannedAt: nowIst,
        niftyPrediction: syncedNiftyPred,
        indices: updatedIndices,
        globalCues: enrichedCues,
        crudeOilAnalysis: {
          ...oilImpact,
          bankNiftyOilScore: bankOilImpact.oilScore,
          empirical: empiricalRelation?.crudeImpact || prevActive.crudeOilAnalysis?.empirical || null,
        },
        participantOi: participantOi || prevActive.participantOi,
        giftNifty: shadowNifty?.giftNifty || prevActive.giftNifty || null,
        fiiDiiBias: macro?.fiiDiiBias || prevActive.fiiDiiBias,
        fiiDiiNet: macro?.fiiDiiTotalNet ?? prevActive.fiiDiiNet,
        fiiDiiDate: macro?.fiiDiiDate || prevActive.fiiDiiDate,
        fiiDiiExpectedDate: macro?.fiiDiiExpectedDate || prevActive.fiiDiiExpectedDate,
        fiiDiiIsToday: Boolean(macro?.fiiDiiIsToday ?? prevActive.fiiDiiIsToday),
        fiiDiiSource: macro?.fiiDiiSource || prevActive.fiiDiiSource,
        mcDerivative: macro?.mcDerivative || prevActive.mcDerivative,
        moneycontrolNews: summarizeMcNewsForUi(mcNews) || prevActive.moneycontrolNews || null,
        liveMonitor: {
          updatedAtMs: Date.now(),
          syncedAtIst: nowIst,
          overnightDir: curDir,
          overnightProbPct: shadowNifty?.probabilityPct ?? null,
          overnightPts: shadowNifty?.estGapPts ?? null,
          alignedWithLocked: dirAligned,
          statusText: statusTextFinal,
          preOpenFinalCheck,
          newsBias: mcNews?.sentimentBias || "NEUTRAL",
          newsScore: mcNews?.newsScore ?? 0,
          oilScore: oilImpact.oilScore,
          giftScore: shadowNifty?.factors?.giftScore ?? null,
          globalScore: shadowNifty?.factors?.globalScore ?? null,
          factorsBySymbol,
        },
      };
      const updatedMem = { ...mem, activePrediction: updatedLocked, updatedAt: new Date().toLocaleString("en-IN") };
      saveGapMemory(updatedMem);
      gapPredictorState.lastScanAt = nowIst;
      return {
        window: win,
        ...updatedMem,
        historicalStats: mem.historicalStats || niftyAnalysis.stats,
        empiricalRelation,
        recentGapDays: mem.recentGapDays.length ? mem.recentGapDays : niftyAnalysis.dailyGaps.slice(-12).reverse(),
      };
    } finally {
      gapPredictorState.isScanning = false;
    }
  }

  const needRescan =
    force ||
    unlock ||
    !prevActive ||
    !isSameSession ||
    (win.mode === "LIVE_PRE_CLOSE_SCAN" && win.hhmm >= 1525 && !prevActive.isLocked) ||
    prevActive.mode !== win.mode ||
    hasNewerFii ||
    hasNewerPart ||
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

  if (gapPredictorState.isScanning && unlock) {
    for (let w = 0; w < 20 && gapPredictorState.isScanning; w++) {
      await new Promise((r) => setTimeout(r, 250));
    }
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
    const [globalCues, empiricalRelation, participantOi, futuresFlow, mcNews] = await Promise.all([
      fetchGlobalMacroCues(true),
      refreshEmpiricalGlobalRelation(force),
      fetchParticipantOiData(latestTradingDate, force).catch(() => null),
      fetchFuturesInstitutionalFlow({
        pairs,
        token,
        candlesBySymbol,
        ocBySymbol,
        liveIndexQuotes,
        basedOnDate: latestTradingDate,
        mode: win.mode,
        force: true,
      }).catch(() => ({})),
      fetchMoneycontrolMarketNews({ force, maxAgeMs: 180_000, includeAi: true }).catch(() => getCachedMoneycontrolNews()),
    ]);

    const factorCalibration = computeFactorCalibration(mem.history);
    const indexPredictions = buildMultiIndexGapPredictions({
      candlesBySymbol,
      ocBySymbol,
      fullChainBySymbol,
      liveIndexQuotes,
      macro,
      participantOi,
      globalCues,
      futuresFlow,
      mcNews,
      niftyAnalysis,
      latestTradingDate,
      mode: win.mode,
      factorCalibration,
      ridgeModel: empiricalRelation?.ridgeModel || null,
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
      (force || unlock || prevActive?.modelVersion !== GAP_MODEL_VERSION || Date.now() - gapPredictorState.lastLlmNewsAt > 15 * 60_000);
    if (canAskAi && niftyPred) {
      const router = await getAiRouterStatus().catch(() => ({ ok: false }));
      if (router.ok) {
        gapPredictorState.lastLlmNewsAt = Date.now();
        const aiTask = (async () => {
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
              "You are an institutional macro strategist explaining how Moneycontrol news catalysts, Crude Oil, US/Asian cues, VIX, and FII/DII/PRO/Retailer drive tomorrow's India NIFTY/BANKNIFTY/SENSEX opening gap.",
            userPrompt: JSON.stringify({
              date: latestTradingDate,
              mode: win.mode,
              nifty: niftyPred,
              banknifty: indexPredictions.BANKNIFTY,
              crudeOil: oilImpact,
              moneycontrolNews: mcNews
                ? {
                  bias: mcNews.sentimentBias,
                  score: mcNews.newsScore,
                  hotCauses: (mcNews.hotCauses || []).slice(0, 3),
                  headlines: (mcNews.headlines || []).slice(0, 5).map((h) => h.title),
                }
                : null,
              fiiDiiBias: macro?.fiiDiiBias,
              fiiDiiNetCr: macro?.fiiDiiTotalNet,
              fiiDiiDate: macro?.fiiDiiDate,
              participantOi: participantOi
                ? {
                  date: participantOi.date,
                  smartBias: participantOi.smartBias,
                  FII_futPct: participantOi.FII?.futIdxLongPct,
                  PRO_futPct: participantOi.PRO?.futIdxLongPct,
                  RETAILER_futPct: participantOi.RETAILER?.futIdxLongPct,
                }
                : null,
              indiaVix: macro?.indiaVix,
              activeGlobalCues: enrichedCues
                .filter((g) => g.activeInScore && g.last != null)
                .map((g) => ({ label: g.label, last: g.last, chg: g.pChange, indiaEffect: g.indiaEffect })),
              newsSnippets: snippets,
              outputSchema: {
                headline: "Concise 8-14 word next-session call referencing key news/oil/global cause",
                economicFactors: ["max 3 crisp 1-line cause-and-effect factors (news/oil/global)"],
                riskLevel: "LOW | MEDIUM | HIGH",
              },
            }),
            maxTokens: 320,
            temperature: 0.2,
          }).catch(() => null);
          return { llmRes, snippets };
        })();

        const raced = await Promise.race([
          aiTask,
          new Promise((resolve) => setTimeout(() => resolve(null), 6500)),
        ]);
        const llmRes = raced?.llmRes || null;
        const snippets = raced?.snippets || [];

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
      const consTag = niftyPred.consensus?.tag ? ` [${niftyPred.consensus.tag}]` : "";
      const futTag = niftyPred.futures ? ` · ${niftyPred.futures.buildupType} (${f.futScore >= 0 ? "+" : ""}${f.futScore ?? 0})` : "";
      const newsTag = mcNews ? ` · MC News ${mcNews.sentimentBias} (${f.newsScore >= 0 ? "+" : ""}${f.newsScore ?? 0})` : "";
      aiOutlook = `${niftyPred.direction} (${niftyPred.probabilityPct}%)${consTag}: Close ${niftyPred.closePosPct}% · Global ${f.globalScore >= 0 ? "+" : ""}${f.globalScore ?? 0}${futTag}${newsTag}`;
    }
    if (!economicNews.length) {
      const mcCauseNotes = (mcNews?.hotCauses || []).slice(0, 2).map((c) => `MC ${c.theme}: ${c.causeEffect}`);
      economicNews = cleanNewsList([
        ...mcCauseNotes,
        oilImpact.note,
        participantOi ? `NSE Derivatives (${participantOi.date}): FII ${participantOi.FII?.futIdxLongPct}% Long (Net ${participantOi.FII?.futIdxNet}) · Retailer ${participantOi.RETAILER?.futIdxLongPct}% Long → ${participantOi.smartBias}` : "",
        ...enrichedCues
          .filter((g) => g.activeInScore && g.last != null && Math.abs(g.pChange) >= 0.4)
          .slice(0, 2)
          .map((g) => `${g.label} ${g.pChange >= 0 ? "+" : ""}${g.pChange}% (${g.indiaEffect})`),
      ]);
    }

    const shouldLockNow = Boolean(
      win.mode === "POST_CLOSE_PREDICTOR" ||
      (win.mode === "LIVE_PRE_CLOSE_SCAN" && win.hhmm >= 1525) ||
      lockNow ||
      unlock
    );
    const scannedAtIst = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" });
    const lockedReason = shouldLockNow
      ? win.mode === "LIVE_PRE_CLOSE_SCAN" && win.hhmm >= 1525
        ? "PRE-CLOSE FINAL LOCK (15:25 IST)"
        : unlock
          ? "RE-FIXED DECISION"
          : "POST-CLOSE FIXED DECISION"
      : "FORMING LIVE (LOCKS AT 15:25 IST)";

    const activePrediction = {
      modelVersion: GAP_MODEL_VERSION,
      basedOnDate: latestTradingDate,
      targetSession: getNextTradingSessionDate(latestTradingDate),
      mode: win.mode,
      scannedAt: scannedAtIst,
      generatedAtMs: Date.now(),
      isLocked: shouldLockNow,
      lockedAtIst: shouldLockNow ? scannedAtIst : null,
      lockedReason,
      niftyPrediction: niftyPred,
      indices: indexPredictions,
      globalCues: enrichedCues,
      crudeOilAnalysis: {
        ...oilImpact,
        bankNiftyOilScore: bankOilImpact.oilScore,
        empirical: empiricalRelation?.crudeImpact || null,
      },
      participantOi: participantOi || null,
      giftNifty: niftyPred?.giftNifty || null,
      moneycontrolNews: summarizeMcNewsForUi(mcNews),
      factorLearning: factorCalibration,
      fiiDiiBias: macro?.fiiDiiBias || null,
      fiiDiiNet: macro?.fiiDiiTotalNet ?? null,
      fiiDiiDate: macro?.fiiDiiDate || null,
      fiiDiiExpectedDate: macro?.fiiDiiExpectedDate || getExpectedPostCloseDate(),
      fiiDiiIsToday: Boolean(macro?.fiiDiiIsToday),
      fiiDiiSource: macro?.fiiDiiSource || null,
      mcDerivative: macro?.mcDerivative || null,
      indiaVix: macro?.indiaVix ?? null,
      economicNews,
      aiOutlook,
      liveMonitor: shouldLockNow
        ? {
          updatedAtMs: Date.now(),
          syncedAtIst: scannedAtIst,
          overnightDir: niftyPred?.direction || "FLAT",
          overnightProbPct: niftyPred?.probabilityPct ?? 50,
          overnightPts: niftyPred?.estGapPts ?? 0,
          alignedWithLocked: true,
          statusText: `LOCKED AT ${scannedAtIst} (${lockedReason})`,
          newsBias: mcNews?.sentimentBias || "NEUTRAL",
          newsScore: mcNews?.newsScore ?? 0,
        }
        : null,
    };

    const recentGapDays = niftyAnalysis.dailyGaps.slice(-12).reverse();
    const updatedMem = {
      activePrediction,
      history: mem.history,
      historicalStats: niftyAnalysis.stats,
      empiricalRelation,
      factorCalibration,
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

  const factorLearning = mem.factorCalibration || computeFactorCalibration(mem.history);

  return {
    window: win,
    visible: win.visible,
    isScanning: gapPredictorState.isScanning,
    activePrediction: win.visible ? mem.activePrediction : null,
    previewPrediction: win.visible ? mem.activePrediction : gapPredictorState.intradayPreview,
    lastVerifiedPrediction: mem.history[0] || null,
    factorLearning,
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
