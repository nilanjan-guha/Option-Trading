import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  analyzeOptionChartStructure,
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
} from "./strategy.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LEARNED_FILE = path.join(__dirname, "learned_patterns.json");
const DATASET_CACHE_FILE = path.join(__dirname, "dataset_cache.json");
const LIVE_MEMORY_FILE = path.join(__dirname, "live_trade_memory.json");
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

export function loadLearnedPatterns() {
  try {
    if (fs.existsSync(LEARNED_FILE)) {
      return JSON.parse(fs.readFileSync(LEARNED_FILE, "utf8"));
    }
  } catch {
    // ignore
  }
  return { updatedAt: null, configHash: null, totals: null, patterns: [], trades: [], dailyPnl: [] };
}

function saveLearnedPatterns(data) {
  try {
    fs.writeFileSync(LEARNED_FILE, JSON.stringify(data, null, 2), "utf8");
  } catch {
    // ignore
  }
}

export async function fetchUpstoxV3Candles(instrumentKey, token, interval = "5", daysBack = 30) {
  const toDate = new Date().toISOString().slice(0, 10);
  const fromDate = new Date(Date.now() - daysBack * 86400_000).toISOString().slice(0, 10);
  const url = `https://api.upstox.com/v3/historical-candle/${encodeURIComponent(instrumentKey)}/minutes/${interval}/${toDate}/${fromDate}`;
  const r = await fetch(url, {
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
  });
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

async function fetchOptionContractsInRange(instrumentKey, minSpot, maxSpot, step, token) {
  const url = `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(instrumentKey)}`;
  const r = await fetch(url, {
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
  });
  if (!r.ok) return [];
  const json = await r.json();
  const all = json?.data || [];
  const expiries = [...new Set(all.map((c) => c.expiry).filter(Boolean))].sort();
  const nearest = expiries[0];
  if (!nearest) return [];

  const lowStrike = Math.round(minSpot / step) * step - 3 * step;
  const highStrike = Math.round(maxSpot / step) * step + 3 * step;
  const midAtm = Math.round(((minSpot + maxSpot) * 0.5) / step) * step;
  const inRange = all.filter(
    (c) =>
      c.expiry === nearest &&
      Number(c.strike_price) >= lowStrike &&
      Number(c.strike_price) <= highStrike
  );
  // Up to 21 strikes across full range to cover ATM + 3 OTM on CE & PE
  const strikes = [...new Set(inRange.map((c) => Number(c.strike_price)))].sort(
    (a, b) => Math.abs(a - midAtm) - Math.abs(b - midAtm)
  );
  const selectedStrikes = new Set(strikes.slice(0, 21));
  return inRange.filter((c) => selectedStrikes.has(Number(c.strike_price)));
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

function addLog(msg) {
  const ts = new Date().toLocaleTimeString("en-IN");
  learnerState.logs = [`[${ts}] ${msg}`, ...learnerState.logs].slice(0, 35);
}

let _datasetCache = null;
let _datasetCacheTs = 0;
let _cachedPairsKey = "";
let _rateLimitUntil = 0;

function saveDatasetToDisk(cached) {
  try {
    const serialized = {
      ts: Date.now(),
      totalCandles: cached.totalCandles,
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

function loadDatasetFromDisk() {
  try {
    if (!fs.existsSync(DATASET_CACHE_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(DATASET_CACHE_FILE, "utf8"));
    const dataset = (raw.dataset || []).map((item) => {
      const optDataByStrikeType = {};
      for (const [k, v] of Object.entries(item.optDataByStrikeType || {})) {
        optDataByStrikeType[k] = {
          ...buildOptionIndicatorMaps(v.bars || []),
          lotSize: v.lotSize,
        };
      }
      return {
        ...item,
        ind: precomputeIndicators(item.idxCandles),
        optDataByStrikeType,
      };
    });
    return dataset.length ? { dataset, totalCandles: raw.totalCandles } : null;
  } catch {
    return null;
  }
}

async function refreshMarketDataset(token, pairs, force = false) {
  const now = Date.now();
  const pairsKey = JSON.stringify(pairs);
  if (!force && _datasetCache && _cachedPairsKey === pairsKey && now - _datasetCacheTs < 600_000) {
    return _datasetCache;
  }
  if (now < _rateLimitUntil) {
    if (!_datasetCache) _datasetCache = loadDatasetFromDisk();
    return _datasetCache || { dataset: [], totalCandles: 0 };
  }

  learnerState.phase = "FETCHING UPSTOX V3 CANDLES";
  const dataset = [];
  let totalCandles = 0;

  for (let idxPos = 0; idxPos < pairs.length; idxPos++) {
    const idxInfo = pairs[idxPos];
    learnerState.currentAsset = `${idxInfo.symbol} (5m + 15m)`;
    learnerState.progress = `${idxPos + 1} / ${pairs.length}`;

    const idxCandles = await fetchUpstoxV3Candles(idxInfo.instrument_key, token, "5", 30);
    await new Promise((r) => setTimeout(r, 200));
    const htfCandles = await fetchUpstoxV3Candles(idxInfo.instrument_key, token, "15", 30);
    await new Promise((r) => setTimeout(r, 200));
    totalCandles += idxCandles.length;

    if (idxCandles.length < 40) {
      addLog(`${idxInfo.symbol}: Upstox rate-limited (429); backing off 60s.`);
      _rateLimitUntil = Date.now() + 60_000;
      const disk = loadDatasetFromDisk();
      if (disk) return disk;
      // Fallback to Yahoo Finance 5m index candles so UI never sits empty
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
      break;
    }

    // Full 30-day min/max spot range (not just last 250 bars)
    const minSpot = Math.min(...idxCandles.map((c) => c.l));
    const maxSpot = Math.max(...idxCandles.map((c) => c.h));
    const contracts = await fetchOptionContractsInRange(
      idxInfo.instrument_key,
      minSpot,
      maxSpot,
      idxInfo.step,
      token
    );

    const optDataByStrikeType = {};
    const availableStrikes = { CE: new Set(), PE: new Set() };

    for (const c of contracts) {
      const st = Number(c.strike_price);
      const k = `${st}|${c.instrument_type}`;
      learnerState.currentAsset = `${idxInfo.symbol} ${st} ${c.instrument_type}`;
      const optCandles = await fetchUpstoxV3Candles(c.instrument_key, token, "5", 14);
      if (optCandles.length > 0) {
        const maps = buildOptionIndicatorMaps(optCandles);
        optDataByStrikeType[k] = {
          ...maps,
          lotSize: Number(c.lot_size || idxInfo.lotSize || 1),
        };
        availableStrikes[c.instrument_type].add(st);
      }
      await new Promise((r) => setTimeout(r, 150));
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

  if (dataset.length) {
    _datasetCache = { dataset, totalCandles };
    _datasetCacheTs = now;
    _cachedPairsKey = pairsKey;
    saveDatasetToDisk(_datasetCache);
    return _datasetCache;
  }

  if (!_datasetCache) _datasetCache = loadDatasetFromDisk();
  return _datasetCache || { dataset: [], totalCandles: 0 };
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

function findNearestAvailableStrike(desired, optType, barAtm, availableList) {
  const isCe = optType === "CE";
  const sameSide = availableList.filter((st) => (isCe ? st >= barAtm : st <= barAtm));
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

  if (mode === "ATM") return findNearestAvailableStrike(barAtm, optType, barAtm, availableList);
  if (mode === "OTM1") return findNearestAvailableStrike(barAtm + dirSign * step, optType, barAtm, availableList);
  if (mode === "OTM2") return findNearestAvailableStrike(barAtm + dirSign * 2 * step, optType, barAtm, availableList);
  if (mode === "OTM3") return findNearestAvailableStrike(barAtm + dirSign * 3 * step, optType, barAtm, availableList);

  // DYNAMIC_ATM_OTM: scan ATM + OTM1 + OTM2 + OTM3 and choose strongest clean buyer flow
  const uniqueTargets = [...new Set([0, 1, 2, 3].map((k) => findNearestAvailableStrike(barAtm + dirSign * k * step, optType, barAtm, availableList)))];
  let chosen = uniqueTargets[0];
  let bestRank = -Infinity;
  const nextTs = idxCandles[barIdx + 1]?.ts;

  for (let idx = 0; idx < uniqueTargets.length; idx++) {
    const st = uniqueTargets[idx];
    const bundle = optDataByStrikeType[`${st}|${optType}`];
    if (!bundle || !nextTs) continue;
    const execBar = bundle.barMap.get(nextTs);
    if (!execBar || execBar.o <= 0) continue;
    const optIdx = lookupOptionBarIdx(bundle, idxCandles, barIdx);
    const optSt = analyzeOptionChartStructure(bundle.bars || [], bundle.optInd, optIdx, execBar.o, cfg);

    let rank = (4 - idx) * 2; // slight tie-breaker toward ATM/OTM1
    rank += (optSt.buyerPct - 50) * 0.6;
    rank += Math.min(optSt.volRatio, 4) * 8;
    if (optSt.aboveVwap) rank += 10;
    if (optSt.flippedSupport != null) rank += 16;
    if (optSt.entryMode === "IMMEDIATE_SUPPORT" || optSt.entryMode === "IMMEDIATE_BREAKOUT") rank += 10;
    if (optSt.tooExtended) rank -= 25;

    if (rank > bestRank) {
      bestRank = rank;
      chosen = st;
    }
  }
  return chosen;
}

export function evaluateStrategyOnDataset(cached, cfg, rangeFilter = null) {
  const { dataset, totalCandles } = cached;
  const statsMap = {};
  const regimeMap = {};
  const allCandidateTrades = [];

  for (const item of dataset) {
    const { symbol, step, idxCandles, htfCandles, ind, optDataByStrikeType, availableStrikes, lotSize: defLot } = item;
    const dailyTradeCount = {};
    const splitIdx = Math.floor(idxCandles.length * 0.7);
    const startI = rangeFilter === "OOS" ? Math.max(30, splitIdx) : 30;
    const endI = rangeFilter === "IS" ? Math.min(splitIdx, idxCandles.length - 10) : idxCandles.length - 10;

    for (let i = startI; i < endI; i++) {
      const ts = idxCandles[i].ts;
      const day = String(ts).slice(0, 10);
      if ((dailyTradeCount[day] || 0) >= (cfg.maxTradesPerDay || 5)) continue;

      const setups = detectInstitutionalSignals(idxCandles, ind, i, cfg, htfCandles);
      if (!setups.length) continue;

      const s = setups[0];
      const optType = s.dir === "BULLISH" ? "CE" : "PE";
      const strike = pickStrikeForBar(
        idxCandles[i].c,
        step,
        optType,
        cfg.strikeMode,
        availableStrikes[optType],
        optDataByStrikeType,
        idxCandles,
        i,
        cfg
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
        (!optVolEma || optSignalBar.v >= optVolEma * (cfg.volMult || 1.0));
      const effectiveScore = s.score + (optSignalBar && optSignalBar.c > optSignalBar.o ? 1 : 0) + (optVolConfirmed ? 2 : 0);

      const optAtr = getLatestOptionMetric(optBundle.atrMap, idxCandles, i, optExecBar.o * (cfg.minAtrFallbackPct ?? 0.04));
      const optIdx = lookupOptionBarIdx(optBundle, idxCandles, i);
      const optStruct = analyzeOptionChartStructure(optBundle.bars || [], optBundle.optInd, optIdx, optExecBar.o, cfg, s.entryType);
      if (optStruct.tooExtended) continue;

      let entry = roundTick(optExecBar.o);
      let entryTs = nextTs;
      let fillIdx = i + 1;
      let fillBar = optExecBar;
      const isPendingPlan = optStruct.entryMode === "WAIT_PULLBACK" || optStruct.entryMode === "WAIT_RETEST";
      if (isPendingPlan && optStruct.entryZoneHigh > 0) {
        const baseRisk = Math.max(optAtr * (cfg.slAtrMult || 1.5), optStruct.plannedEntry * (cfg.minRiskFloorPct ?? 0.02));
        const invSl = roundTick(Math.max(0.5, Math.min(optStruct.plannedEntry - baseRisk, (optStruct.optSupport || optStruct.plannedEntry) - optAtr * 0.35)));
        let filled = false;
        for (let w = i + 1; w <= Math.min(i + 3, idxCandles.length - 2); w++) {
          const wTs = idxCandles[w].ts;
          if (String(wTs).slice(0, 10) !== day) break;
          const wBar = optBundle.barMap.get(wTs);
          if (!wBar) continue;
          if (wBar.o <= invSl || wBar.l <= invSl) break; // support invalidated before clean bounce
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
        if (!filled) continue; // plan expired without pulling into support/retest zone
      }

      const rawRisk = Math.max(optAtr * (cfg.slAtrMult || 1.5), entry * (cfg.minRiskFloorPct ?? 0.02));
      let sl = roundTick(Math.max(0.5, entry - rawRisk));
      const risk = Math.max(entry - sl, rawRisk * 0.6);
      const beTrigger = roundTick(entry + risk * (cfg.beTriggerR || 1.4));
      const beLockR = cfg.beLockR ?? 0.25;
      const trailStep = roundTick(entry + risk * (cfg.trailStepR || 2.0));
      const trailAtrMult = cfg.trailAtrMult ?? 0.5;
      const tpTarget = roundTick(entry + risk * (cfg.rrTarget || 3.5));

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

        // Seller Rejection Profit-Booking Exit
        if (j >= i + 3 && peakR >= 1.2 && currR > 0.3 && fwdBuyerRatio <= 0.35 && fwdBar.c < fwdEma20) {
          exitPrice = roundTick(fwdBar.c);
          exitTime = fwdTs;
          exitIdx = j;
          exitBar = fwdBar;
          outcomeR = Number(((exitPrice - entry) / risk).toFixed(2));
          exitReason = "PROFIT_EXIT";
          closed = true;
          break;
        }

        // Sideways / Dead Option Exit (6+ bars >= 30m with no upward momentum)
        if (j - i >= 6 && peakR < 0.5 && fwdBar.c <= fwdVwap && fwdBuyerRatio <= 0.42) {
          exitPrice = roundTick(fwdBar.c);
          exitTime = fwdTs;
          exitIdx = j;
          exitBar = fwdBar;
          outcomeR = Number(((exitPrice - entry) / risk).toFixed(2));
          exitReason = "SIDEWAYS";
          closed = true;
          break;
        }

        // Intraday EOD Square-Off at 15:20-15:25 IST after checking intra-bar SL/TP
        if (fwdHhmm >= 1520) {
          exitPrice = roundTick(fwdBar.c);
          exitTime = fwdTs;
          exitIdx = j;
          exitBar = fwdBar;
          outcomeR = Number(((exitPrice - entry) / risk).toFixed(2));
          exitReason = "EOD";
          closed = true;
          break;
        }

        if (j >= i + 2 && trailedLevel < 1 && fwdBar.h >= beTrigger) {
          sl = roundTick(Math.max(sl, entry + risk * beLockR));
          trailedLevel = 1;
        }
        if (j >= i + 3 && trailedLevel < 2 && fwdBar.h >= trailStep) {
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

      const lotSize = optBundle.lotSize || defLot || 1;
      const grossPnl = (exitPrice - entry) * lotSize;
      const slippageAndFees = (entry + exitPrice) * (cfg.slippagePct ?? 0.002) * lotSize + (cfg.brokeragePerTrade ?? 40);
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
                : exitReason === "EOD" || exitReason === "MTM"
                  ? `${exitReason} (${outcomeR >= 0 ? "+" : ""}${outcomeR}R)`
                  : `SL (${outcomeR}R)`;

      const regime = classifyRegime(idxCandles, ind, i);
      allCandidateTrades.push({
        ts: entryTs,
        signalTime: ts,
        exitTime,
        barsHeld: Math.max(1, exitIdx - fillIdx),
        symbol,
        regime,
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

  // Enforce max 5 trades total per day across all indices
  allCandidateTrades.sort((a, b) => (b.score || 0) - (a.score || 0) || String(b.ts).localeCompare(String(a.ts)));
  const globalDailyCount = {};
  const recentTrades = [];
  for (const t of allCandidateTrades) {
    const day = String(t.ts).slice(0, 10);
    if ((globalDailyCount[day] || 0) >= 5) continue;
    globalDailyCount[day] = (globalDailyCount[day] || 0) + 1;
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
  for (const t of recentTrades) {
    const day = String(t.ts).slice(0, 10);
    if (!dailyMap[day]) {
      const wd = new Date(day).toLocaleDateString("en-IN", { weekday: "short" });
      dailyMap[day] = { date: day, day: wd, trades: 0, wins: 0, losses: 0, pnl: 0 };
    }
    dailyMap[day].trades += 1;
    if (t.pnl >= 0) dailyMap[day].wins += 1;
    else dailyMap[day].losses += 1;
    dailyMap[day].pnl = Number((dailyMap[day].pnl + t.pnl).toFixed(2));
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

  return {
    totals: {
      totalCandles,
      totalTrades,
      totalWins,
      totalLosses,
      winRate: totalTrades > 0 ? Number(((totalWins / totalTrades) * 100).toFixed(1)) : 0,
      totalProfit,
      totalLoss,
      netPnl,
      capitalUsed: Number(concurrentCapitalUsed.toFixed(2)),
      roiPct,
      liveMemoryCount: liveMemory.length,
    },
    patterns,
    regimeStats: Object.values(regimeMap),
    trades: recentTrades.slice(0, 100),
    dailyPnl: Object.values(dailyMap).sort((a, b) => b.date.localeCompare(a.date)),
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
    let bestCfg = loadStrategyConfig();
    const pairs = bestCfg.pairs || DEFAULT_STRATEGY_CONFIG.pairs;
    const cfgHash = getConfigHash(bestCfg);
    const prevLearned = loadLearnedPatterns();
    const configOrPairsChanged = prevLearned.configHash !== cfgHash;

    if (configOrPairsChanged) {
      addLog("Config or pairs changed — forcing fresh recalculation of learned_patterns.json...");
    }

    const forceFetch = learnerState.iteration % 10 === 1 || configOrPairsChanged;
    const cached = await refreshMarketDataset(token, pairs, forceFetch);

    if (!cached.dataset.length) {
      addLog("No Upstox V3 candles loaded; waiting for next cycle.");
      learnerState.isRunning = false;
      return;
    }

    learnerState.phase = "WALK-FORWARD OPTIMIZING";
    let bestEval = evaluateStrategyOnDataset(cached, bestCfg);
    let bestOos = evaluateStrategyOnDataset(cached, bestCfg, "OOS");

    const candidates = generateCandidateConfigs(bestCfg, bestEval.patterns);
    let improved = false;

    const activeDays = Math.max(1, bestEval.dailyPnl?.length || 1);
    const minReqTrades = activeDays * 2;
    for (const cand of candidates) {
      const isRes = evaluateStrategyOnDataset(cached, cand, "IS");
      const oosRes = evaluateStrategyOnDataset(cached, cand, "OOS");
      const fullRes = evaluateStrategyOnDataset(cached, cand);
      if (fullRes.totals.totalTrades < minReqTrades) continue;
      // Walk-Forward Validation: require profitable In-Sample AND Out-of-Sample
      if (isRes.totals.roiPct <= 0 || oosRes.totals.roiPct <= 0 || oosRes.totals.winRate < 40) continue;

      const betterRoi = fullRes.totals.roiPct > bestEval.totals.roiPct && oosRes.totals.roiPct >= bestOos.totals.roiPct * 0.85;
      const sameRoiBetterWin =
        fullRes.totals.roiPct === bestEval.totals.roiPct && fullRes.totals.winRate > bestEval.totals.winRate;

      if (betterRoi || sameRoiBetterWin) {
        bestEval = fullRes;
        bestOos = oosRes;
        bestCfg = {
          ...cand,
          version: (bestCfg.version || 1) + 1,
          updatedAt: new Date().toLocaleString("en-IN"),
        };
        improved = true;
      }
    }

    if (improved) {
      saveStrategyConfig(bestCfg);
      addLog(
        `AUTO-MODIFIED strategy_config.json v${bestCfg.version}: ROI ${bestEval.totals.roiPct >= 0 ? "+" : ""}${bestEval.totals.roiPct}% | Win ${bestEval.totals.winRate}% | score≥${bestCfg.minScore}, SL=${bestCfg.slAtrMult}xATR, BE@${bestCfg.beTriggerR}R, ${bestCfg.strikeMode}`
      );
    } else {
      addLog(
        `Cycle #${learnerState.iteration}: Best ROI ${bestEval.totals.roiPct >= 0 ? "+" : ""}${bestEval.totals.roiPct}% (Win ${bestEval.totals.winRate}%, ${bestEval.totals.totalTrades} trades)`
      );
    }

    learnerState.configVersion = bestCfg.version || 1;
    learnerState.bestRoiPct = bestEval.totals.roiPct;
    learnerState.targetAchieved = bestEval.totals.roiPct >= learnerState.targetRoiPct;
    learnerState.phase = learnerState.targetAchieved
      ? "100%+ ROI ACHIEVED · CONTINUOUS LOOP"
      : `OPTIMIZING TO 100% ROI (NOW ${bestEval.totals.roiPct}%)`;
    learnerState.currentAsset = "IDLE";
    learnerState.lastCompleted = new Date().toLocaleTimeString("en-IN");

    saveLearnedPatterns({
      updatedAt: new Date().toLocaleString("en-IN"),
      configHash: getConfigHash(bestCfg),
      strategyVersion: bestCfg.version || 1,
      activeConfig: bestCfg,
      ...bestEval,
    });
  } catch (e) {
    addLog(`Optimizer error: ${e.message}`);
  } finally {
    learnerState.isRunning = false;
  }
}

export function startAutonomousLoop(getTokenFn) {
  if (_loopActive) return;
  _loopActive = true;
  learnerState.loopActive = true;

  const tick = async () => {
    while (_loopActive) {
      await runDeepLearningCycle(getTokenFn);
      const rateWait = _rateLimitUntil > Date.now() ? _rateLimitUntil - Date.now() + 1000 : 0;
      const delayMs = Math.max(rateWait, learnerState.targetAchieved ? 20_000 : 2_000);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  };

  setTimeout(() => {
    tick().catch((err) => addLog(`Loop fatal error: ${err.message}`));
  }, 1500);
}
