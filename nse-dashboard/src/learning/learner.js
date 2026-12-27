import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  analyzeOptionChartStructure,
  assessFakeMoveTrap,
  calcRealNseOptionCharges,
  checkOptionFlowGenes,
  classifyOptionSellingPressure,
  classifyRegime,
  computeEmaSeries,
  DEFAULT_STRATEGY_CONFIG,
  detectInstitutionalSignals,
  fetchIntradayCandles,
  getConfigHash,
  loadStrategyConfig,
  precomputeIndicators,
  roundTick,
  saveStrategyConfig,
} from "../trading/strategy.js";
import { resolveIndexConstituents } from "../market/constituents.js";
import { getPlaybookRule, resolveRuleForDirection } from "../trading/strategy_library.js";
import { chatWithFreeLLM } from "../core/ai_router.js";
import { shouldRunHeavyStrategyCycle } from "../workforce/scheduler.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LEARNED_FILE = path.join(__dirname, "..", "..", "data", "learned_patterns.json");
const DATASET_CACHE_FILE = path.join(__dirname, "..", "..", "data", "dataset_cache.json");
const LIVE_MEMORY_FILE = path.join(__dirname, "..", "..", "data", "live_trade_memory.json");
const LIVE_TRADE_WEIGHT = 2;

export function loadLiveTradeMemory() {
  try {
    if (fs.existsSync(LIVE_MEMORY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LIVE_MEMORY_FILE, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch {
    // ignore
  }
  return [];
}

export function recordLiveTradeMemory(trade) {
  if (!trade || !trade.symbol || !trade.setup || !trade.entry || !trade.exitPrice) return [];
  const mem = loadLiveTradeMemory();
  if (trade.id && mem.some((m) => m.id === trade.id)) return mem;
  const risk = Math.max(Number(trade.risk || trade.entry * 0.04), 0.5);
  const outcomeR = Number(((Number(trade.exitPrice) - Number(trade.entry)) / risk).toFixed(2));
  const entry = {
    id: trade.id || `${trade.symbol}_${Date.now()}`,
    ts: new Date().toISOString(),
    symbol: trade.symbol,
    setup: trade.setup,
    regime: trade.regime || "RANGE",
    contract: trade.contract,
    entry: Number(trade.entry),
    exitPrice: Number(trade.exitPrice),
    pnl: Number(trade.lotPnl ?? trade.pnl ?? 0),
    outcomeR,
    status: trade.status || "CLOSED",
  };
  const updated = [entry, ...mem].slice(0, 200);
  try {
    fs.writeFileSync(LIVE_MEMORY_FILE, JSON.stringify(updated, null, 2), "utf8");
  } catch {
    // ignore
  }
  return updated;
}

let _learnedMemCache = { mtimeMs: 0, data: null };

export function loadLearnedPatterns() {
  try {
    if (fs.existsSync(LEARNED_FILE)) {
      const stat = fs.statSync(LEARNED_FILE);
      if (_learnedMemCache.data && _learnedMemCache.mtimeMs === stat.mtimeMs) {
        return _learnedMemCache.data;
      }
      const parsed = JSON.parse(fs.readFileSync(LEARNED_FILE, "utf8"));
      _learnedMemCache = { mtimeMs: stat.mtimeMs, data: parsed };
      return parsed;
    }
  } catch {
    // ignore
  }
  return { updatedAt: null, configHash: null, totals: null, patterns: [], trades: [], dailyPnl: [] };
}

export function saveLearnedPatterns(data) {
  try {
    fs.writeFileSync(LEARNED_FILE, JSON.stringify(data, null, 2), "utf8");
    const stat = fs.statSync(LEARNED_FILE);
    _learnedMemCache = { mtimeMs: stat.mtimeMs, data };
  } catch {
    // ignore
  }
}

export async function fetchUpstoxV3Candles(instrumentKey, token, interval = "5", daysBack = 30) {
  const toDate = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const fromDate = new Date(Date.now() - daysBack * 86400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const url = `https://api.upstox.com/v3/historical-candle/${encodeURIComponent(instrumentKey)}/minutes/${interval}/${toDate}/${fromDate}`;
  let r = await fetch(url, {
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (r.status === 429) {
    await new Promise((res) => setTimeout(res, 1500));
    r = await fetch(url, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
  }
  if (!r.ok) return [];
  const json = await r.json();
  const raw = json?.data?.candles || [];
  return raw
    .slice()
    .reverse()
    .map((c) => ({
      ts: c[0],
      o: Number(c[1]),
      h: Number(c[2]),
      l: Number(c[3]),
      c: Number(c[4]),
      v: Number(c[5] ?? 0),
      oi: Number(c[6] ?? 0),
    }));
}

async function fetchUpstoxV3DailyCandles(instrumentKey, token, daysBack = 35) {
  const toDate = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const fromDate = new Date(Date.now() - daysBack * 86400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const url = `https://api.upstox.com/v3/historical-candle/${encodeURIComponent(instrumentKey)}/days/1/${toDate}/${fromDate}`;
  const r = await fetch(url, {
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) return [];
  const json = await r.json();
  const raw = json?.data?.candles || [];
  return raw.slice().reverse().map((c) => ({
    day: String(c[0]).slice(0, 10),
    o: Number(c[1]),
    h: Number(c[2]),
    l: Number(c[3]),
    c: Number(c[4]),
    v: Number(c[5] ?? 0),
  }));
}

async function fetchOptionContractsInRange(instrumentKey, idxCandles, step, token) {
  const url = `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(instrumentKey)}`;
  const r = await fetch(url, {
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) return [];
  const json = await r.json();
  const all = json?.data || [];
  const expiries = [...new Set(all.map((c) => c.expiry).filter(Boolean))].sort();
  const nearest = expiries[0];
  if (!nearest) return [];

  // Score strikes by how often recent 21 days of spot bars visit each ATM + 3 OTM zone
  const recentBars = idxCandles.slice(-1575);
  const recentMin = recentBars.length ? Math.min(...recentBars.map((c) => c.l)) : 0;
  const recentMax = recentBars.length ? Math.max(...recentBars.map((c) => c.h)) : 0;
  const lowStrike = Math.round(recentMin / step) * step - 3 * step;
  const highStrike = Math.round(recentMax / step) * step + 3 * step;

  const scoreByStrike = new Map();
  const n = Math.max(1, recentBars.length);
  for (let i = 0; i < recentBars.length; i += 3) {
    const recencyWeight = 1 + (i / n) * 2;
    const atm = Math.round(recentBars[i].c / step) * step;
    for (let k = -3; k <= 3; k++) {
      const st = atm + k * step;
      scoreByStrike.set(st, (scoreByStrike.get(st) || 0) + recencyWeight * (k === 0 ? 1.5 : 1));
    }
  }

  const inRange = all.filter(
    (c) =>
      c.expiry === nearest &&
      Number(c.strike_price) >= lowStrike &&
      Number(c.strike_price) <= highStrike
  );
  const available = [...new Set(inRange.map((c) => Number(c.strike_price)))].sort(
    (a, b) => (scoreByStrike.get(b) || 0) - (scoreByStrike.get(a) || 0)
  );
  const selectedStrikes = new Set(available.slice(0, 16));
  return inRange.filter((c) => selectedStrikes.has(Number(c.strike_price)));
}

async function fetchHistoricalConstituentHistory(pairs, token) {
  const historyByDate = {};
  try {
    const constData = await resolveIndexConstituents(pairs);
    const allKeys = constData.allKeys || [];
    if (!allKeys.length) return historyByDate;

    const turnoverByKey = {};
    for (let i = 0; i < allKeys.length; i += 95) {
      const chunk = allKeys.slice(i, i + 95);
      const qRes = await fetch(`https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(chunk.join(","))}`, {
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(6_000),
      }).catch(() => null);
      if (qRes?.ok) {
        const qJson = await qRes.json();
        for (const v of Object.values(qJson?.data || {})) {
          if (v?.instrument_token) {
            turnoverByKey[v.instrument_token] = Number(v.last_price || 0) * Number(v.volume || 0);
          }
        }
      }
    }

    const topByIndex = {};
    const uniqueStocks = new Map();
    for (const p of pairs) {
      const list = (constData.bySymbol?.[p.symbol] || [])
        .slice()
        .sort((a, b) => (turnoverByKey[b.instrument_key] || 0) - (turnoverByKey[a.instrument_key] || 0))
        .slice(0, 8);
      topByIndex[p.symbol] = list;
      for (const s of list) uniqueStocks.set(s.instrument_key, s);
    }

    const dailyByKey = {};
    for (const [k] of uniqueStocks) {
      const bars = await fetchUpstoxV3DailyCandles(k, token, 35).catch(() => []);
      const pctByDay = {};
      for (let i = 1; i < bars.length; i++) {
        const prev = bars[i - 1].c;
        const curr = bars[i].c;
        if (prev > 0) {
          pctByDay[bars[i].day] = Number((((curr - prev) / prev) * 100).toFixed(2));
        }
      }
      dailyByKey[k] = pctByDay;
      await new Promise((r) => setTimeout(r, 90));
    }

    const allDays = [...new Set(Object.values(dailyByKey).flatMap((m) => Object.keys(m)))].sort();
    for (const day of allDays) {
      historyByDate[day] = {};
      for (const p of pairs) {
        const list = topByIndex[p.symbol] || [];
        const moves = [];
        for (const s of list) {
          const pct = dailyByKey[s.instrument_key]?.[day];
          if (pct != null) moves.push({ symbol: s.symbol, pChange: pct });
        }
        if (!moves.length) continue;
        const adv = moves.filter((m) => m.pChange > 0).length;
        const dec = moves.filter((m) => m.pChange < 0).length;
        const avgPct = Number((moves.reduce((sum, m) => sum + m.pChange, 0) / moves.length).toFixed(2));
        historyByDate[day][p.symbol] = {
          adv,
          dec,
          avgPct,
          topPushers: moves.filter((m) => m.pChange > 0).sort((a, b) => b.pChange - a.pChange).slice(0, 3),
          topPullers: moves.filter((m) => m.pChange < 0).sort((a, b) => a.pChange - b.pChange).slice(0, 3),
        };
      }
    }
  } catch {
    // non-fatal if constituent history fetch fails
  }
  return historyByDate;
}

function buildOptionIndicatorMaps(optCandles) {
  const barMap = new Map();
  const atrMap = new Map();
  const ema20Map = new Map();
  const vwapMap = new Map();
  const volEma20Map = new Map();
  const tsToIdx = new Map();
  if (!optCandles.length) return { bars: optCandles, optInd: null, tsToIdx, barMap, atrMap, ema20Map, vwapMap, volEma20Map };

  const ind = precomputeIndicators(optCandles);
  for (let i = 0; i < optCandles.length; i++) {
    const c = optCandles[i];
    tsToIdx.set(c.ts, i);
    barMap.set(c.ts, c);
    atrMap.set(c.ts, ind.atr14[i]);
    ema20Map.set(c.ts, ind.ema20[i]);
    vwapMap.set(c.ts, ind.vwapArr[i]);
    volEma20Map.set(c.ts, ind.volEma20[i]);
  }
  return { bars: optCandles, optInd: ind, tsToIdx, barMap, atrMap, ema20Map, vwapMap, volEma20Map };
}

export const learnerState = {
  isRunning: false,
  loopActive: false,
  iteration: 0,
  targetRoiPct: 100,
  bestRoiPct: 0,
  targetAchieved: false,
  currentAsset: "--",
  phase: "INITIALIZING",
  progress: "0 / 0",
  lastCompleted: "--",
  configVersion: 1,
  logs: [],
};

export function addLog(msg) {
  const ts = new Date().toLocaleTimeString("en-IN");
  learnerState.logs = [`[${ts}] ${msg}`, ...learnerState.logs].slice(0, 45);
}

let _datasetCache = null;
let _datasetCacheTs = 0;
let _cachedPairsKey = "";
let _rateLimitUntil = 0;

function isStrikeCoverageStale(cached) {
  if (!cached?.dataset?.length) return true;
  for (const item of cached.dataset) {
    const recent = (item.idxCandles || []).slice(-375);
    if (!recent.length) continue;
    const latestSpot = recent[recent.length - 1].c;
    const ceStrikes = item.availableStrikes?.CE || [];
    if (!ceStrikes.length) return true;
    const minSt = Math.min(...ceStrikes);
    const maxSt = Math.max(...ceStrikes);
    if (latestSpot > maxSt + (item.step || 50) || latestSpot < minSt - (item.step || 50)) {
      return true;
    }
  }
  return false;
}

function saveDatasetToDisk(cached) {
  try {
    const serialized = {
      ts: Date.now(),
      updatedAt: new Date().toLocaleString("en-IN"),
      totalCandles: cached.totalCandles,
      constituentHistory: cached.constituentHistory || {},
      dataset: cached.dataset.map((item) => ({
        ...item,
        ind: undefined,
        optDataByStrikeType: Object.fromEntries(
          Object.entries(item.optDataByStrikeType).map(([k, v]) => [
            k,
            { lotSize: v.lotSize, bars: [...v.barMap.values()] },
          ])
        ),
      })),
    };
    fs.writeFileSync(DATASET_CACHE_FILE, JSON.stringify(serialized), "utf8");
  } catch {
    // ignore
  }
}

let _diskDatasetMemCache = { mtimeMs: 0, data: null };

export function loadDatasetFromDisk() {
  try {
    if (_datasetCache?.dataset?.length) return _datasetCache;
    if (!fs.existsSync(DATASET_CACHE_FILE)) return null;
    const stat = fs.statSync(DATASET_CACHE_FILE);
    const pairs = loadStrategyConfig().pairs || DEFAULT_STRATEGY_CONFIG.pairs;
    if (_diskDatasetMemCache.data && _diskDatasetMemCache.mtimeMs === stat.mtimeMs) {
      // Keep lotSize synced even from RAM cache
      for (const item of _diskDatasetMemCache.data.dataset || []) {
        const pairCfg = pairs.find((p) => p.symbol === item.symbol);
        if (pairCfg?.lotSize) item.lotSize = pairCfg.lotSize;
      }
      return _diskDatasetMemCache.data;
    }
    const raw = JSON.parse(fs.readFileSync(DATASET_CACHE_FILE, "utf8"));
    const dataset = (raw.dataset || []).map((item) => {
      const pairCfg = pairs.find((p) => p.symbol === item.symbol);
      const authLot = pairCfg?.lotSize || item.lotSize || 1;
      const optDataByStrikeType = {};
      for (const [k, v] of Object.entries(item.optDataByStrikeType || {})) {
        optDataByStrikeType[k] = {
          ...buildOptionIndicatorMaps(v.bars || []),
          lotSize: authLot,
        };
      }
      return {
        ...item,
        lotSize: authLot,
        ind: precomputeIndicators(item.idxCandles),
        optDataByStrikeType,
      };
    });
    const out = dataset.length
      ? { dataset, totalCandles: raw.totalCandles, constituentHistory: raw.constituentHistory || {} }
      : null;
    if (out) _diskDatasetMemCache = { mtimeMs: stat.mtimeMs, data: out };
    return out;
  } catch {
    return null;
  }
}

function isLiveMarketHoursIst() {
  try {
    const nowIst = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
    const day = nowIst.getDay();
    if (day === 0 || day === 6) return false;
    const hhmm = nowIst.getHours() * 100 + nowIst.getMinutes();
    return hhmm >= 915 && hhmm <= 1530;
  } catch {
    return false;
  }
}

export async function refreshMarketDataset(token, pairs, force = false) {
  const now = Date.now();
  const pairsKey = JSON.stringify(pairs);
  if (!force && !_datasetCache) {
    const disk = loadDatasetFromDisk();
    if (disk && !isStrikeCoverageStale(disk) && Object.keys(disk.constituentHistory || {}).length) {
      _datasetCache = disk;
      _datasetCacheTs = now;
      _cachedPairsKey = pairsKey;
      return _datasetCache;
    }
  }
  const cacheTtlMs = isLiveMarketHoursIst() ? 300_000 : 600_000;
  if (!force && _datasetCache && _cachedPairsKey === pairsKey && now - _datasetCacheTs < cacheTtlMs && !isStrikeCoverageStale(_datasetCache)) {
    return _datasetCache;
  }
  if (now < _rateLimitUntil) {
    if (!_datasetCache) _datasetCache = loadDatasetFromDisk();
    return _datasetCache || { dataset: [], totalCandles: 0, constituentHistory: {} };
  }

  learnerState.phase = "FETCHING UPSTOX V3 CANDLES";
  const existingDisk = _datasetCache || loadDatasetFromDisk();
  const dataset = [];
  let totalCandles = 0;

  for (let idxPos = 0; idxPos < pairs.length; idxPos++) {
    const idxInfo = pairs[idxPos];
    const prevItem = existingDisk?.dataset?.find((d) => d.symbol === idxInfo.symbol);
    learnerState.currentAsset = `${idxInfo.symbol} (5m + 15m)`;
    learnerState.progress = `${idxPos + 1} / ${pairs.length}`;

    const idxCandles = await fetchUpstoxV3Candles(idxInfo.instrument_key, token, "5", 30);
    await new Promise((r) => setTimeout(r, 250));
    const htfCandles = await fetchUpstoxV3Candles(idxInfo.instrument_key, token, "15", 30);
    await new Promise((r) => setTimeout(r, 250));
    totalCandles += idxCandles.length;

    if (idxCandles.length < 40) {
      addLog(`${idxInfo.symbol}: Upstox rate-limited (429); backing off 60s.`);
      _rateLimitUntil = Date.now() + 60_000;
      if (prevItem) {
        dataset.push(prevItem);
        totalCandles += prevItem.idxCandles?.length || 0;
        continue;
      }
      const yfCandles = await fetchIntradayCandles(idxInfo.yahoo_symbol || "^NSEI");
      if (yfCandles.length >= 40) {
        addLog(`${idxInfo.symbol}: using Yahoo 5m fallback (${yfCandles.length} candles).`);
        const ind = precomputeIndicators(yfCandles);
        dataset.push({
          ...idxInfo,
          idxCandles: yfCandles,
          htfCandles: [],
          ind,
          optDataByStrikeType: {},
          availableStrikes: { CE: [], PE: [] },
        });
        totalCandles += yfCandles.length;
        continue;
      }
      continue;
    }

    const contracts = await fetchOptionContractsInRange(
      idxInfo.instrument_key,
      idxCandles,
      idxInfo.step,
      token
    );

    const latestIdxTs = String(idxCandles[idxCandles.length - 1]?.ts || "");
    const optDataByStrikeType = { ...(prevItem?.optDataByStrikeType || {}) };
    const availableStrikes = {
      CE: new Set(prevItem?.availableStrikes?.CE || []),
      PE: new Set(prevItem?.availableStrikes?.PE || []),
    };

    for (const c of contracts) {
      const st = Number(c.strike_price);
      const k = `${st}|${c.instrument_type}`;
      const existingOpt = optDataByStrikeType[k];
      const existingLastTs = existingOpt?.bars?.length ? String(existingOpt.bars[existingOpt.bars.length - 1].ts) : "";
      if (existingOpt && existingLastTs >= latestIdxTs && existingOpt.bars.length > 20) {
        continue; // reuse up-to-date cached option series only when latest bar matches latest index bar
      }
      learnerState.currentAsset = `${idxInfo.symbol} ${st} ${c.instrument_type}`;
      const optCandles = await fetchUpstoxV3Candles(c.instrument_key, token, "5", 21);
      if (optCandles.length > 0) {
        const maps = buildOptionIndicatorMaps(optCandles);
        optDataByStrikeType[k] = {
          ...maps,
          lotSize: Number(idxInfo.lotSize || c.lot_size || 1),
        };
        availableStrikes[c.instrument_type].add(st);
      }
      await new Promise((r) => setTimeout(r, 240));
    }

    const ind = precomputeIndicators(idxCandles);
    dataset.push({
      ...idxInfo,
      idxCandles,
      htfCandles,
      ind,
      optDataByStrikeType,
      availableStrikes: {
        CE: [...availableStrikes.CE].sort((a, b) => a - b),
        PE: [...availableStrikes.PE].sort((a, b) => a - b),
      },
    });
    addLog(`${idxInfo.symbol}: loaded ${idxCandles.length} 5m + ${htfCandles.length} 15m + ${Object.keys(optDataByStrikeType).length} option series.`);
  }

  learnerState.currentAsset = "SUB-STOCKS DAILY HISTORY";
  const prevConstHist = existingDisk?.constituentHistory || {};
  const constituentHistory =
    Object.keys(prevConstHist).length > 5 && !force
      ? prevConstHist
      : await fetchHistoricalConstituentHistory(pairs, token);

  if (dataset.length) {
    _datasetCache = {
      dataset,
      totalCandles,
      constituentHistory: Object.keys(constituentHistory || {}).length ? constituentHistory : prevConstHist,
    };
    _datasetCacheTs = now;
    _cachedPairsKey = pairsKey;
    saveDatasetToDisk(_datasetCache);
    return _datasetCache;
  }

  if (!_datasetCache) _datasetCache = loadDatasetFromDisk();
  return _datasetCache || { dataset: [], totalCandles: 0, constituentHistory: {} };
}

function lookupOptionBarIdx(optBundle, idxCandles, i) {
  if (!optBundle?.tsToIdx) return -1;
  if (optBundle.tsToIdx.has(idxCandles[i].ts)) return optBundle.tsToIdx.get(idxCandles[i].ts);
  for (let b = 1; b <= 6 && i - b >= 0; b++) {
    const idx = optBundle.tsToIdx.get(idxCandles[i - b].ts);
    if (idx != null) return idx;
  }
  return -1;
}

function getLatestOptionMetric(map, idxCandles, i, fallback) {
  if (map.has(idxCandles[i].ts)) return map.get(idxCandles[i].ts);
  for (let b = 1; b <= 10 && i - b >= 0; b++) {
    const val = map.get(idxCandles[i - b].ts);
    if (val != null) return val;
  }
  return fallback;
}

function findNearestAvailableStrike(desired, optType, barAtm, availableList, allowItm = false) {
  const isCe = optType === "CE";
  const sameSide = allowItm ? availableList : availableList.filter((st) => (isCe ? st >= barAtm : st <= barAtm));
  const pool = sameSide.length ? sameSide : availableList;
  let best = pool[0];
  let bestDist = Math.abs(best - desired);
  for (const st of pool) {
    const d = Math.abs(st - desired);
    if (d < bestDist) {
      best = st;
      bestDist = d;
    }
  }
  return best;
}

function pickStrikeForBar(
  spot,
  step,
  optType,
  strikeMode,
  availableList,
  optDataByStrikeType = {},
  idxCandles = [],
  barIdx = 0,
  cfg = DEFAULT_STRATEGY_CONFIG
) {
  if (!availableList.length) return null;
  const barAtm = Math.round(spot / step) * step;
  const dirSign = optType === "CE" ? 1 : -1;
  const mode = String(strikeMode || "DYNAMIC_ATM_OTM").toUpperCase();

  if (mode === "ITM1") return findNearestAvailableStrike(barAtm - dirSign * step, optType, barAtm, availableList, true);
  if (mode === "ATM") return findNearestAvailableStrike(barAtm, optType, barAtm, availableList);
  if (mode === "OTM1") return findNearestAvailableStrike(barAtm + dirSign * step, optType, barAtm, availableList);
  if (mode === "OTM2") return findNearestAvailableStrike(barAtm + dirSign * 2 * step, optType, barAtm, availableList);
  if (mode === "OTM3") return findNearestAvailableStrike(barAtm + dirSign * 3 * step, optType, barAtm, availableList);

  // DYNAMIC_ATM_OTM: scan ATM + OTM1 + OTM2 + OTM3 and choose strongest clean buyer flow
  const uniqueTargets = [...new Set([0, 1, 2, 3].map((k) => findNearestAvailableStrike(barAtm + dirSign * k * step, optType, barAtm, availableList)))];
  let chosen = uniqueTargets[0];
  let bestRank = -Infinity;
  const currTs = idxCandles[barIdx]?.ts;

  for (let idx = 0; idx < uniqueTargets.length; idx++) {
    const st = uniqueTargets[idx];
    const bundle = optDataByStrikeType[`${st}|${optType}`];
    if (!bundle) continue;
    const optIdx = lookupOptionBarIdx(bundle, idxCandles, barIdx);
    const sigBar = (currTs && bundle.barMap.get(currTs)) || (optIdx >= 0 ? bundle.bars?.[optIdx] : null);
    if (!sigBar || sigBar.c <= 0) continue;
    // Strict causal: inspect structure strictly using closed/current bar[i] close, never future bar[i+1] open!
    const optSt = analyzeOptionChartStructure(bundle.bars || [], bundle.optInd, optIdx, sigBar.c, cfg);

    let rank = (4 - idx) * 2; // slight tie-breaker toward ATM/OTM1
    rank += (optSt.buyerPct - 50) * 0.6;
    rank += Math.min(optSt.volRatio, 4) * 8;
    if (optSt.aboveVwap) rank += 10;
    if (optSt.flippedSupport != null) rank += 16;
    if (optSt.entryMode === "IMMEDIATE_SUPPORT" || optSt.entryMode === "IMMEDIATE_BREAKOUT") rank += 10;
    if (sigBar.c < (cfg.minOptionPremium ?? 25)) rank -= 40;
    if (optSt.tooExtended) rank -= 25;

    if (rank > bestRank) {
      bestRank = rank;
      chosen = st;
    }
  }
  return chosen;
}

export function evaluateStrategyOnDataset(cached, cfg, rangeFilter = null, scopeFilter = null) {
  const { dataset, totalCandles } = cached;
  const statsMap = {};
  const regimeMap = {};
  const allCandidateTrades = [];
  const playbook = cfg.playbook ? { playbook: cfg.playbook } : null;

  for (const item of dataset) {
    const { symbol, step, idxCandles, htfCandles, ind, optDataByStrikeType, availableStrikes, lotSize: defLot } = item;
    if (scopeFilter?.symbol && symbol !== scopeFilter.symbol) continue;
    const dailyTradeCount = {};

    // Split IS (65%) vs OOS (35%) strictly across the window where option bars actually exist
    const optTsList = Object.values(optDataByStrikeType).flatMap((b) => (b.bars || []).map((x) => x.ts)).sort();
    const firstOptTs = optTsList[0] || "";
    const optStartIdx = firstOptTs ? Math.max(30, idxCandles.findIndex((c) => c.ts >= firstOptTs)) : 30;
    const optEndIdx = idxCandles.length - 10;
    const splitIdx = optEndIdx > optStartIdx + 20 ? Math.floor(optStartIdx + (optEndIdx - optStartIdx) * 0.65) : Math.floor(idxCandles.length * 0.7);
    const startI = rangeFilter === "OOS" ? Math.max(30, splitIdx) : Math.max(30, optStartIdx);
    const endI = rangeFilter === "IS" ? Math.min(splitIdx, optEndIdx) : optEndIdx;

    for (let i = startI; i < endI; i++) {
      const ts = idxCandles[i].ts;
      const day = String(ts).slice(0, 10);
      const regime = classifyRegime(idxCandles, ind, i);
      if (scopeFilter?.regime && regime !== scopeFilter.regime) continue;

      const pbRule = playbook ? getPlaybookRule(playbook, symbol, regime) : null;
      if (pbRule && pbRule.enabled === false) continue;

      const effCfg = pbRule ? { ...cfg, ...pbRule } : cfg;
      if ((dailyTradeCount[day] || 0) >= (effCfg.maxTradesPerDay || cfg.maxTradesPerDay || 5)) continue;

      const setups = detectInstitutionalSignals(idxCandles, ind, i, effCfg, htfCandles);
      if (!setups.length) continue;

      const s = setups[0];
      const sideRule = pbRule ? resolveRuleForDirection(pbRule, s.dir) : null;
      if (sideRule && sideRule.enabled === false) continue;
      const tradeCfg = sideRule ? { ...effCfg, ...sideRule } : effCfg;
      const optType = s.dir === "BULLISH" ? "CE" : "PE";
      const strike = pickStrikeForBar(
        idxCandles[i].c,
        step,
        optType,
        tradeCfg.strikeMode,
        availableStrikes[optType],
        optDataByStrikeType,
        idxCandles,
        i,
        tradeCfg
      );
      if (strike == null) continue;

      const optBundle = optDataByStrikeType[`${strike}|${optType}`];
      if (!optBundle) continue;

      const nextTs = idxCandles[i + 1].ts;
      const optExecBar = optBundle.barMap.get(nextTs);
      if (!optExecBar || optExecBar.o <= 0) continue;

      const optSignalBar = optBundle.barMap.get(ts);
      const optVwap = optBundle.vwapMap?.get(ts);
      const optVolEma = optBundle.volEma20Map?.get(ts);
      const optVolConfirmed =
        optSignalBar &&
        (!optVwap || optSignalBar.c >= optVwap) &&
        (!optVolEma || optSignalBar.v >= optVolEma * (tradeCfg.volMult || 1.0));
      const effectiveScore = s.score + (optSignalBar && optSignalBar.c > optSignalBar.o ? 1 : 0) + (optVolConfirmed ? 2 : 0);

      const optIdx = lookupOptionBarIdx(optBundle, idxCandles, i);
      const optRefPx = Number(optSignalBar?.c ?? optBundle.bars?.[optIdx]?.c ?? 0);
      if (!(optRefPx > 0)) continue;
      const optAtr = getLatestOptionMetric(optBundle.atrMap, idxCandles, i, optRefPx * (tradeCfg.minAtrFallbackPct ?? 0.04));
      const optStruct = analyzeOptionChartStructure(optBundle.bars || [], optBundle.optInd, optIdx, optRefPx, tradeCfg, s.entryType);
      if (optStruct.tooExtended) continue;
      if (!checkOptionFlowGenes(optSignalBar, optStruct, tradeCfg, s.name).ok) continue;

      const optSlice = optIdx >= 0 && optBundle.bars ? optBundle.bars.slice(Math.max(0, optIdx - 10), optIdx + 1) : [];
      const dayConstInfo = cached.constituentHistory?.[day]?.[symbol];
      const trapConst = dayConstInfo ? { totalStocks: 8, weightedChangePct: dayConstInfo.avgPct } : null;
      const fakeTrap = assessFakeMoveTrap(idxCandles[i], ind.atr14[i], s.dir, optSlice, optStruct, [], optType, 0, trapConst);
      if (fakeTrap.isFakeTrap) continue;

      let entry = roundTick(optExecBar.o);
      let entryTs = nextTs;
      let fillIdx = i + 1;
      let fillBar = optExecBar;
      const isPendingPlan = optStruct.entryMode === "WAIT_PULLBACK" || optStruct.entryMode === "WAIT_RETEST";
      if (isPendingPlan && optStruct.entryZoneHigh > 0) {
        const baseRisk = Math.max(optAtr * (tradeCfg.slAtrMult || 1.5), optStruct.plannedEntry * (tradeCfg.minRiskFloorPct ?? 0.02));
        const invSl = roundTick(Math.max(0.5, Math.min(optStruct.plannedEntry - baseRisk, (optStruct.optSupport || optStruct.plannedEntry) - optAtr * 0.35)));
        let filled = false;
        for (let w = i + 1; w <= Math.min(i + 3, idxCandles.length - 2); w++) {
          const wTs = idxCandles[w].ts;
          if (String(wTs).slice(0, 10) !== day) break;
          const wBar = optBundle.barMap.get(wTs);
          if (!wBar) continue;
          if (wBar.o <= invSl || wBar.l <= invSl) break;
          if (wBar.l <= optStruct.entryZoneHigh && wBar.h >= optStruct.entryZoneLow) {
            const targetFill = wBar.o <= optStruct.entryZoneHigh ? Math.max(wBar.l, Math.min(wBar.o, optStruct.entryZoneHigh)) : Math.max(wBar.l, optStruct.plannedEntry || optStruct.entryZoneHigh);
            entry = roundTick(targetFill);
            entryTs = wTs;
            fillIdx = w;
            fillBar = wBar;
            filled = true;
            break;
          }
        }
        if (!filled) continue;
      }

      const lotSize = defLot || optBundle.lotSize || 1;
      let rawRisk = Math.max(optAtr * (tradeCfg.slAtrMult || 1.5), entry * (tradeCfg.minRiskFloorPct ?? 0.02));
      const maxRiskRs = Number(tradeCfg.maxRiskPerTradeRs || cfg.maxRiskPerTradeRs || 3000);
      const maxStopPct = Number(tradeCfg.maxStopPct || cfg.maxStopPct || 0.15);
      if (rawRisk * lotSize > maxRiskRs) rawRisk = maxRiskRs / lotSize;
      if (rawRisk / entry > maxStopPct) rawRisk = entry * maxStopPct;
      let sl = roundTick(Math.max(0.5, entry - rawRisk));
      const risk = Math.max(entry - sl, rawRisk * 0.6);
      const beTrigger = roundTick(entry + risk * (tradeCfg.beTriggerR || 1.4));
      const beLockR = tradeCfg.beLockR ?? 0.25;
      const trailStep = roundTick(entry + risk * (tradeCfg.trailStepR || 2.0));
      const trailAtrMult = tradeCfg.trailAtrMult ?? 0.5;
      const tpTarget = roundTick(entry + risk * (tradeCfg.rrTarget || 3.5));
      const maxHoldBars = tradeCfg.maxHoldBars || 48;

      let outcomeR = 0;
      let exitPrice = entry;
      let exitTime = entryTs;
      let exitIdx = fillIdx;
      let exitBar = fillBar;
      let exitReason = "MTM";
      let trailedLevel = 0;
      let closed = false;
      let lastValidBar = fillBar;
      let lastValidIdx = fillIdx;
      let peakPrice = entry;

      for (let j = fillIdx; j < idxCandles.length; j++) {
        const fwdTs = idxCandles[j].ts;
        const fwdHhmm = Number(String(fwdTs).slice(11, 16).replace(":", ""));
        if (String(fwdTs).slice(0, 10) !== day) {
          const prevDayBar = optBundle.barMap.get(idxCandles[j - 1].ts) || lastValidBar;
          if (prevDayBar) {
            exitPrice = roundTick(prevDayBar.c);
            exitTime = prevDayBar.ts;
            exitIdx = j - 1;
            exitBar = prevDayBar;
            outcomeR = Number(((exitPrice - entry) / risk).toFixed(2));
            exitReason = "EOD";
            closed = true;
          }
          break;
        }

        const fwdBar = optBundle.barMap.get(fwdTs);
        if (!fwdBar) continue;
        lastValidBar = fwdBar;
        lastValidIdx = j;
        peakPrice = Math.max(peakPrice, fwdBar.h);

        const fwdAtr = optBundle.atrMap.get(fwdTs) || optAtr;
        const fwdEma20 = optBundle.ema20Map.get(fwdTs) || entry;
        const fwdVwap = optBundle.vwapMap?.get(fwdTs) || entry;
        const fwdSpread = Math.max(fwdBar.h - fwdBar.l, 0.05);
        const fwdBuyerRatio = Math.max(0, Math.min(1, 0.5 + ((fwdBar.c - (fwdBar.h + fwdBar.l) * 0.5) / fwdSpread) * 0.5));
        const peakR = (peakPrice - entry) / risk;
        const currR = (fwdBar.c - entry) / risk;

        if (fwdBar.l <= sl) {
          const rawFill = fwdBar.o <= sl ? fwdBar.o : Math.max(fwdBar.l, Math.min(fwdBar.h, sl));
          exitPrice = roundTick(rawFill);
          exitTime = fwdTs;
          exitIdx = j;
          exitBar = fwdBar;
          outcomeR = Number(((exitPrice - entry) / risk).toFixed(2));
          exitReason = trailedLevel > 0 ? "TRAIL_SL" : "SL";
          closed = true;
          break;
        }

        if (j > fillIdx && fwdBar.h >= tpTarget) {
          const rawFill = fwdBar.o >= tpTarget ? fwdBar.o : Math.max(fwdBar.l, Math.min(fwdBar.h, tpTarget));
          exitPrice = roundTick(rawFill);
          exitTime = fwdTs;
          exitIdx = j;
          exitBar = fwdBar;
          outcomeR = Number(((exitPrice - entry) / risk).toFixed(2));
          exitReason = "TARGET";
          closed = true;
          break;
        }

        // Real Confirmed Selling Pressure Exit (distinguishes genuine dumps from false flash shakeouts)
        const fwdVolEma = optBundle.volEma20Map?.get(fwdTs) || 1;
        const sellCheck = classifyOptionSellingPressure({
          optBar: fwdBar,
          optEma20: fwdEma20,
          optVwap: fwdVwap,
          optVolEma: fwdVolEma,
          optSupport: optStruct.optSupport || 0,
          spotCurr: idxCandles[j],
          spotEma20: ind.ema20[j],
          spotVwap: ind.vwapArr[j],
          optionType: optType,
        });
        if (j >= fillIdx + 3 && peakR >= 1.2 && currR > 0.25 && sellCheck.isRealDump && fwdBar.c < fwdEma20) {
          exitPrice = roundTick(fwdBar.c);
          exitTime = fwdTs;
          exitIdx = j;
          exitBar = fwdBar;
          outcomeR = Number(((exitPrice - entry) / risk).toFixed(2));
          exitReason = "PROFIT_EXIT";
          closed = true;
          break;
        }

        // Sideways / Dead Option Exit (6+ bars >= 30m from actual fill with no upward momentum)
        if (j - fillIdx >= 6 && peakR < 0.5 && fwdBar.c <= fwdVwap && fwdBuyerRatio <= 0.42) {
          exitPrice = roundTick(fwdBar.c);
          exitTime = fwdTs;
          exitIdx = j;
          exitBar = fwdBar;
          outcomeR = Number(((exitPrice - entry) / risk).toFixed(2));
          exitReason = "SIDEWAYS";
          closed = true;
          break;
        }

        // Intraday EOD Square-Off or Max Hold Time Cap
        if (fwdHhmm >= 1520 || j - fillIdx >= maxHoldBars) {
          exitPrice = roundTick(fwdBar.c);
          exitTime = fwdTs;
          exitIdx = j;
          exitBar = fwdBar;
          outcomeR = Number(((exitPrice - entry) / risk).toFixed(2));
          exitReason = fwdHhmm >= 1520 ? "EOD" : "MAX_HOLD";
          closed = true;
          break;
        }

        if (j >= fillIdx + 2 && trailedLevel < 1 && fwdBar.h >= beTrigger) {
          sl = roundTick(Math.max(sl, entry + risk * beLockR));
          trailedLevel = 1;
        }
        if (j >= fillIdx + 3 && trailedLevel < 2 && fwdBar.h >= trailStep) {
          sl = roundTick(Math.max(sl, entry + risk * 1.0, fwdEma20 - fwdAtr * trailAtrMult));
          trailedLevel = 2;
        } else if (trailedLevel >= 2) {
          sl = roundTick(Math.max(sl, fwdEma20 - fwdAtr * trailAtrMult));
        }
      }

      if (!closed) {
        if (lastValidIdx <= i + 1) continue;
        exitPrice = roundTick(lastValidBar.c);
        exitTime = lastValidBar.ts;
        exitIdx = lastValidIdx;
        exitBar = lastValidBar;
        outcomeR = Number(((exitPrice - entry) / risk).toFixed(2));
        exitReason = "MTM";
      }

      const grossPnl = (exitPrice - entry) * lotSize;
      const slippageAndFees = calcRealNseOptionCharges(
        entry,
        exitPrice,
        lotSize,
        cfg.slippagePct ?? 0.0025,
        cfg.brokeragePerTrade ?? 40
      );
      const pnl = Number((grossPnl - slippageAndFees).toFixed(2));
      const pnlPct = Number((((exitPrice - entry) / entry) * 100).toFixed(1));
      const capitalUsed = Number((entry * lotSize).toFixed(2));
      const label =
        exitReason === "TARGET"
          ? `TARGET (+${outcomeR}R)`
          : exitReason === "TRAIL_SL"
            ? `TRAIL SL (+${outcomeR}R)`
            : exitReason === "PROFIT_EXIT"
              ? `PROFIT EXIT (+${outcomeR}R)`
              : exitReason === "SIDEWAYS"
                ? `SIDEWAYS (${outcomeR >= 0 ? "+" : ""}${outcomeR}R)`
                : exitReason === "EOD" || exitReason === "MTM" || exitReason === "MAX_HOLD"
                  ? `${exitReason} (${outcomeR >= 0 ? "+" : ""}${outcomeR}R)`
                  : `SL (${outcomeR}R)`;

      const openGapPct = ind.pdcArr[i] > 0 ? Number((((ind.sessionOpenArr[i] - ind.pdcArr[i]) / ind.pdcArr[i]) * 100).toFixed(2)) : 0;
      const gapType = openGapPct >= 0.22 ? "GAP_UP" : openGapPct <= -0.22 ? "GAP_DOWN" : "FLAT";
      const optExecMode = isPendingPlan ? "OPT_PULL_FILL" : "CMP_EXEC";
      const optAlign = optStruct.optOrbBreak && optStruct.aboveOptEma8
        ? "OPT_BREAK_E8"
        : optStruct.aboveOptEma8 && optStruct.aboveVwap
          ? "OPT_GT_E8_VWAP"
          : optStruct.aboveOptEma8
            ? "OPT_GT_E8"
            : "OPT_LT_E8_REV";
      allCandidateTrades.push({
        ts: entryTs,
        signalTime: ts,
        exitTime,
        barsHeld: Math.max(1, exitIdx - fillIdx),
        symbol,
        regime,
        gapType,
        openGapPct,
        optionType: optType,
        optExecMode,
        optAlign,
        buyerPct: optStruct.buyerPct ?? 50,
        volRatio: optStruct.volRatio ?? 1,
        aboveVwap: optStruct.aboveVwap ?? true,
        tier: s.tier || 2,
        lotSize,
        capitalUsed,
        contract: `${symbol} ${strike} ${optType}`,
        setup: s.name,
        entryMode: optStruct.entryMode,
        score: effectiveScore,
        outcomeR,
        entry,
        exitPrice,
        entryBar: { ts: fillBar.ts, o: fillBar.o, h: fillBar.h, l: fillBar.l, c: fillBar.c },
        exitBar: { ts: exitBar.ts, o: exitBar.o, h: exitBar.h, l: exitBar.l, c: exitBar.c },
        pnl,
        pnlPct,
        sl,
        tp3: tpTarget,
        result: label,
      });

      dailyTradeCount[day] = (dailyTradeCount[day] || 0) + 1;
      i += cfg.cooldownBars || 8;
    }
  }

  // Enforce max 5 trades/day, daily loss breaker & consecutive loss cooldown causally (realizing PnL only on closed exits)
  allCandidateTrades.sort((a, b) => String(a.ts).localeCompare(String(b.ts)) || (b.score || 0) - (a.score || 0));
  const globalDailyCount = {};
  const globalRealizedDailyPnl = {};
  const globalConsecLoss = {};
  const maxDailyLossRs = Number(cfg.maxDailyLossRs || 4500);
  const maxConsecLosses = Number(cfg.maxConsecLosses || 2);
  const recentTrades = [];
  const pendingExits = [];
  for (const t of allCandidateTrades) {
    const entryTsStr = String(t.ts || "");
    const day = entryTsStr.slice(0, 10);
    // Settle any trades whose exit occurred at or before this new entry timestamp
    for (let pIdx = pendingExits.length - 1; pIdx >= 0; pIdx -= 1) {
      const done = pendingExits[pIdx];
      const doneExitStr = String(done.exitTime || done.ts || "");
      if (doneExitStr <= entryTsStr) {
        const doneDay = String(done.ts || doneExitStr).slice(0, 10);
        globalRealizedDailyPnl[doneDay] = (globalRealizedDailyPnl[doneDay] || 0) + Number(done.pnl || 0);
        globalConsecLoss[doneDay] = Number(done.pnl || 0) < 0 ? (globalConsecLoss[doneDay] || 0) + 1 : 0;
        pendingExits.splice(pIdx, 1);
      }
    }
    if ((globalDailyCount[day] || 0) >= 5) continue;
    if ((globalRealizedDailyPnl[day] || 0) <= -maxDailyLossRs) continue;
    if ((globalConsecLoss[day] || 0) >= maxConsecLosses) continue;
    globalDailyCount[day] = (globalDailyCount[day] || 0) + 1;
    pendingExits.push(t);
    recentTrades.push(t);
  }

  for (const t of recentTrades) {
    const key = `${t.symbol}|${t.setup}`;
    if (!statsMap[key]) statsMap[key] = { symbol: t.symbol, setup: t.setup, trades: 0, wins: 0, netR: 0 };
    statsMap[key].trades += 1;
    if (t.pnl >= 0) statsMap[key].wins += 1;
    statsMap[key].netR += t.outcomeR;

    const rKey = t.regime || "RANGE";
    if (!regimeMap[rKey]) regimeMap[rKey] = { regime: rKey, trades: 0, wins: 0, netPnl: 0 };
    regimeMap[rKey].trades += 1;
    if (t.pnl >= 0) regimeMap[rKey].wins += 1;
    regimeMap[rKey].netPnl = Number((regimeMap[rKey].netPnl + t.pnl).toFixed(2));
  }

  // Feed closed live trades back into AI pattern & regime memory at 2x weight
  const liveMemory = !rangeFilter ? loadLiveTradeMemory() : [];
  for (const lm of liveMemory) {
    if (lm.symbol && Array.isArray(cfg.pairs) && !cfg.pairs.some((p) => p.symbol === lm.symbol)) continue;
    const key = `${lm.symbol}|${lm.setup}`;
    if (!statsMap[key]) statsMap[key] = { symbol: lm.symbol, setup: lm.setup, trades: 0, wins: 0, netR: 0 };
    statsMap[key].trades += LIVE_TRADE_WEIGHT;
    if ((lm.pnl ?? 0) >= 0) statsMap[key].wins += LIVE_TRADE_WEIGHT;
    statsMap[key].netR += Number(lm.outcomeR ?? 0) * LIVE_TRADE_WEIGHT;

    const rKey = lm.regime || "RANGE";
    if (!regimeMap[rKey]) regimeMap[rKey] = { regime: rKey, trades: 0, wins: 0, netPnl: 0 };
    regimeMap[rKey].trades += LIVE_TRADE_WEIGHT;
    if ((lm.pnl ?? 0) >= 0) regimeMap[rKey].wins += LIVE_TRADE_WEIGHT;
    regimeMap[rKey].netPnl = Number((regimeMap[rKey].netPnl + Number(lm.pnl ?? 0) * LIVE_TRADE_WEIGHT).toFixed(2));
  }

  const patterns = Object.values(statsMap)
    .map((st) => ({
      ...st,
      winRate: st.trades > 0 ? Number(((st.wins / st.trades) * 100).toFixed(1)) : 0,
      netR: Number(st.netR.toFixed(1)),
    }))
    .sort((a, b) => b.netR - a.netR || b.winRate - a.winRate);

  recentTrades.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));

  const dailyMap = {};
  const gapStatsMap = {};
  for (const t of recentTrades) {
    const day = String(t.ts).slice(0, 10);
    if (!dailyMap[day]) {
      const wd = new Date(day).toLocaleDateString("en-IN", { weekday: "short" });
      dailyMap[day] = { date: day, day: wd, gapType: t.gapType || "FLAT", openGapPct: t.openGapPct ?? 0, trades: 0, wins: 0, losses: 0, pnl: 0 };
    }
    dailyMap[day].trades += 1;
    if (t.pnl >= 0) dailyMap[day].wins += 1;
    else dailyMap[day].losses += 1;
    dailyMap[day].pnl = Number((dailyMap[day].pnl + t.pnl).toFixed(2));

    const gk = t.gapType || "FLAT";
    if (!gapStatsMap[gk]) gapStatsMap[gk] = { gapType: gk, trades: 0, wins: 0, netPnl: 0 };
    gapStatsMap[gk].trades += 1;
    if (t.pnl >= 0) gapStatsMap[gk].wins += 1;
    gapStatsMap[gk].netPnl = Number((gapStatsMap[gk].netPnl + t.pnl).toFixed(2));
  }
  const gapStats = Object.values(gapStatsMap).map((g) => ({
    ...g,
    winRate: g.trades > 0 ? Number(((g.wins / g.trades) * 100).toFixed(1)) : 0,
  }));

  // Index vs Option Empirical Alignment Learner (learns whether CE/PE wins more on Pullback vs CMP & above/below EMA8)
  const ioStats = {};
  for (const t of recentTrades) {
    const symSide = `${t.symbol}|${t.optionType || "CE"}`;
    const combo = `${t.optExecMode || "CMP_EXEC"}|${t.optAlign || "OPT_GT_E8_VWAP"}`;
    if (!ioStats[symSide]) ioStats[symSide] = {};
    if (!ioStats[symSide][combo]) ioStats[symSide][combo] = { combo, mode: t.optExecMode || "CMP_EXEC", align: t.optAlign || "OPT_GT_E8_VWAP", trades: 0, wins: 0, gp: 0, gl: 0, netPnl: 0 };
    const b = ioStats[symSide][combo];
    b.trades += 1;
    if (t.pnl >= 0) {
      b.wins += 1;
      b.gp += t.pnl;
    } else {
      b.gl += Math.abs(t.pnl);
    }
    b.netPnl = Number((b.netPnl + t.pnl).toFixed(2));
  }
  const indexOptionMatrix = {};
  for (const [symSide, combos] of Object.entries(ioStats)) {
    const arr = Object.values(combos)
      .map((c) => ({
        ...c,
        winRate: c.trades > 0 ? Number(((c.wins / c.trades) * 100).toFixed(1)) : 0,
        profitFactor: c.gl > 0 ? Number((c.gp / c.gl).toFixed(2)) : (c.gp > 0 ? 5.0 : 0),
      }))
      .sort((a, b) => b.netPnl - a.netPnl || b.profitFactor - a.profitFactor);
    const best = arr[0];
    if (best) {
      indexOptionMatrix[symSide] = {
        key: symSide,
        bestEntryMode: best.mode,
        bestOptAlign: best.align,
        trades: best.trades,
        winRate: best.winRate,
        profitFactor: best.profitFactor,
        netPnl: best.netPnl,
        variants: arr.slice(0, 4),
      };
    }
  }

  const totalTrades = recentTrades.length;
  const totalWins = recentTrades.filter((t) => t.pnl >= 0).length;
  const totalLosses = totalTrades - totalWins;
  const totalProfit = Number(recentTrades.filter((t) => t.pnl >= 0).reduce((s, t) => s + t.pnl, 0).toFixed(2));
  const totalLoss = Number(recentTrades.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0).toFixed(2));
  const netPnl = Number((totalProfit + totalLoss).toFixed(2));
  // Realistic concurrent capital across active pairs (sum of max 1-lot capital per active symbol)
  const capBySym = {};
  for (const t of recentTrades) {
    if (!capBySym[t.symbol] || t.capitalUsed > capBySym[t.symbol]) {
      capBySym[t.symbol] = t.capitalUsed;
    }
  }
  const concurrentCapitalUsed = Object.values(capBySym).reduce((s, v) => s + v, 0);
  const roiPct = concurrentCapitalUsed > 0 ? Number(((netPnl / concurrentCapitalUsed) * 100).toFixed(1)) : 0;
  const overallPf = Math.abs(totalLoss) > 0
    ? Number((totalProfit / Math.abs(totalLoss)).toFixed(2))
    : totalProfit > 0 ? 5.0 : 0;

  const summarizeSubset = (arr) => {
    const n = arr.length;
    const wins = arr.filter((t) => t.pnl >= 0).length;
    const gp = arr.filter((t) => t.pnl >= 0).reduce((s, t) => s + t.pnl, 0);
    const gl = Math.abs(arr.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
    return {
      trades: n,
      wins,
      losses: n - wins,
      winRate: n > 0 ? Number(((wins / n) * 100).toFixed(1)) : 0,
      pf: gl > 0 ? Number((gp / gl).toFixed(2)) : gp > 0 ? 5.0 : 0,
      netPnl: Number((gp - gl).toFixed(2)),
    };
  };
  const ceSummary = summarizeSubset(recentTrades.filter((t) => t.optionType === "CE"));
  const peSummary = summarizeSubset(recentTrades.filter((t) => t.optionType === "PE"));
  const bySymRaw = {};
  for (const t of recentTrades) {
    if (!bySymRaw[t.symbol]) bySymRaw[t.symbol] = [];
    bySymRaw[t.symbol].push(t);
  }
  const symbolSummary = Object.fromEntries(Object.entries(bySymRaw).map(([sym, arr]) => [sym, summarizeSubset(arr)]));

  return {
    totals: {
      totalCandles,
      totalTrades,
      totalWins,
      totalLosses,
      winRate: totalTrades > 0 ? Number(((totalWins / totalTrades) * 100).toFixed(1)) : 0,
      profitFactor: overallPf,
      totalProfit,
      totalLoss,
      netPnl,
      capitalUsed: Number(concurrentCapitalUsed.toFixed(2)),
      roiPct,
      liveMemoryCount: liveMemory.length,
    },
    ceSummary,
    peSummary,
    symbolSummary,
    patterns,
    regimeStats: Object.values(regimeMap),
    gapStats,
    indexOptionMatrix,
    trades: recentTrades.slice(0, 150),
    dailyPnl: Object.values(dailyMap).sort((a, b) => b.date.localeCompare(a.date)),
    dailyConstituents: cached.constituentHistory || {},
  };
}

// Continuous adaptive perturbation around bestCfg (no fixed discrete arrays)
function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function jitter(val, step, min, max, decimals = 2) {
  const delta = (Math.random() * 2 - 1) * step;
  return Number(clamp(val + delta, min, max).toFixed(decimals));
}

/**
 * Phase 1 Free-LLM Backtest Autopsy:
 * Diagnoses recent backtest wins/losses and proposes bounded config adjustments.
 * Falls back gracefully if freellmapi is offline.
 */
export async function analyzeBacktestWithLLM(baseCfg, summary = {}, patterns = []) {
  try {
    const compactPatterns = patterns.slice(0, 8).map((p) => ({
      symbol: p.symbol || p.asset,
      setup: p.setup,
      trades: p.trades,
      winRate: p.winRate,
      netR: p.netR,
    }));

    const userPrompt = JSON.stringify({
      task: "Diagnose this Indian index option-buying backtest and suggest bounded parameter tweaks.",
      currentConfig: {
        minScore: baseCfg.minScore,
        slAtrMult: baseCfg.slAtrMult,
        rrTarget: baseCfg.rrTarget,
        volMult: baseCfg.volMult,
        useKillzones: baseCfg.useKillzones,
        cooldownBars: baseCfg.cooldownBars,
      },
      summary,
      patterns: compactPatterns,
      outputSchema: {
        diagnosis: "1-2 sentence root cause of losses or edge",
        suggestedAdjustments: {
          minScore: "integer 4..11",
          slAtrMult: "number 1.0..2.0",
          rrTarget: "number 2.5..4.5",
          useKillzones: "boolean",
        },
      },
    });

    const res = await chatWithFreeLLM({
      systemPrompt:
        "You are a quantitative Indian index options researcher. Reply with valid JSON only, matching outputSchema.",
      userPrompt,
      maxTokens: 350,
      temperature: 0.2,
    });

    if (!res.ok || !res.content) return null;
    const jsonMatch = res.content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]);
    learnerState.aiDiagnosis = {
      updatedAt: new Date().toISOString(),
      provider: res.provider,
      model: res.model,
      diagnosis: parsed.diagnosis || "No diagnosis provided",
      suggestedAdjustments: parsed.suggestedAdjustments || {},
    };
    return learnerState.aiDiagnosis;
  } catch {
    return null;
  }
}

function generateCandidateConfigs(baseCfg, patterns) {
  const candidates = [];
  const allSetups = DEFAULT_STRATEGY_CONFIG.allowedSetups;
  const winningSetups = [...new Set(patterns.filter((p) => p.netR > 0 || p.winRate >= 50).map((p) => p.setup))];

  for (let k = 0; k < 24; k++) {
    const explore = k % 4 === 0;
    const usePruned = k % 3 === 0 && winningSetups.length >= 2;
    const beTrig = jitter(baseCfg.beTriggerR ?? 1.3, 0.25, 1.0, 1.5, 2);
    const trailSt = jitter(baseCfg.trailStepR ?? 2.0, 0.35, Number((beTrig + 0.4).toFixed(2)), 2.8, 2);
    candidates.push({
      ...baseCfg,
      minScore: explore ? Math.round(clamp(5 + Math.random() * 6, 4, 11)) : Math.round(jitter(baseCfg.minScore, 2, 4, 11, 0)),
      bodyMinRatio: jitter(baseCfg.bodyMinRatio, 0.12, 0.3, 0.7, 2),
      wickMinRatio: jitter(baseCfg.wickMinRatio, 0.10, 0.15, 0.45, 2),
      volMult: jitter(baseCfg.volMult, 0.2, 0.9, 1.8, 2),
      slAtrMult: jitter(baseCfg.slAtrMult ?? 1.5, 0.3, 1.0, 2.0, 2),
      beTriggerR: beTrig,
      beLockR: jitter(baseCfg.beLockR ?? 0.25, 0.15, 0.15, 0.5, 2),
      trailStepR: trailSt,
      trailAtrMult: jitter(baseCfg.trailAtrMult ?? 0.5, 0.2, 0.25, 1.0, 2),
      rrTarget: jitter(baseCfg.rrTarget ?? 3.5, 0.5, 2.5, 4.5, 1),
      stretchAtrMult: jitter(baseCfg.stretchAtrMult ?? 1.5, 0.3, 1.0, 2.5, 2),
      cooldownBars: Math.round(jitter(baseCfg.cooldownBars ?? 8, 3, 4, 16, 0)),
      maxTradesPerDay: Math.round(jitter(baseCfg.maxTradesPerDay ?? 5, 2, 3, 6, 0)),
      useKillzones: Math.random() < 0.2 ? !baseCfg.useKillzones : baseCfg.useKillzones,
      useHtfConfluence: Math.random() < 0.2 ? !baseCfg.useHtfConfluence : baseCfg.useHtfConfluence,
      strikeMode:
        Math.random() < 0.3
          ? ["DYNAMIC_ATM_OTM", "ATM", "OTM1", "OTM2", "OTM3"][k % 5]
          : baseCfg.strikeMode === "ITM1"
            ? "DYNAMIC_ATM_OTM"
            : baseCfg.strikeMode,
      allowedSetups: usePruned ? winningSetups : allSetups,
    });
  }
  return candidates;
}

let _loopActive = false;

export async function runDeepLearningCycle(getTokenFn) {
  if (learnerState.isRunning) return;
  const token = getTokenFn();
  if (!token) {
    addLog("Skipped: UPSTOX_ACCESS_TOKEN missing.");
    return;
  }

  learnerState.isRunning = true;
  learnerState.iteration += 1;

  try {
    const { runPlaybookEvolutionCycle } = await import("./strategy_agent.js");
    await runPlaybookEvolutionCycle(token, learnerState.iteration);
  } catch (e) {
    addLog(`Agent cycle error: ${e.message}`);
  } finally {
    learnerState.isRunning = false;
  }
}

export function startAutonomousLoop(getTokenFn) {
  if (_loopActive) return;
  _loopActive = true;
  learnerState.loopActive = true;
  let lastHeavyRunMs = 0;

  const tick = async () => {
    while (_loopActive) {
      const gate = shouldRunHeavyStrategyCycle({ lastRunMs: lastHeavyRunMs, force: lastHeavyRunMs === 0 });
      if (gate.run) {
        await runDeepLearningCycle(getTokenFn);
        lastHeavyRunMs = Date.now();
      }
      const rateWait = _rateLimitUntil > Date.now() ? _rateLimitUntil - Date.now() + 1000 : 0;
      const delayMs = Math.max(rateWait, gate.waitMs ? Math.min(gate.waitMs, 60_000) : (learnerState.targetAchieved ? 60_000 : 45_000));
      await new Promise((r) => setTimeout(r, delayMs));
    }
  };

  // Defer heavy initial evolution cycle briefly so live scanner & API server finish cold-boot instantaneously
  setTimeout(() => {
    tick().catch((err) => addLog(`Loop fatal error: ${err.message}`));
  }, 18_000);
}
