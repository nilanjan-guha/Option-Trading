import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  DEFAULT_STRATEGY_CONFIG,
  loadStrategyConfig,
  precomputeIndicators,
} from "./strategy.js";
import {
  buildStrategyLeaderboard,
  getAllStrategyArchetypes,
} from "./strategy_library.js";
import { evaluateStrategyOnDataset } from "../learning/learner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VAULT_DIR = path.join(__dirname, "..", "..", "data", "historical_vault");
const MANIFEST_FILE = path.join(__dirname, "..", "..", "data", "vault_manifest.json");

function ensureVaultDir() {
  if (!fs.existsSync(VAULT_DIR)) {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
  }
}

export function getStrategyLibraryHash() {
  return crypto.createHash("sha1").update(JSON.stringify(getAllStrategyArchetypes())).digest("hex").slice(0, 12);
}

// Strict Upstox API rate governor: max 3/sec, 350/min, 1600/30min (stays cleanly below Upstox limits)
const _reqTimestamps = [];

async function rateLimitedFetch(url, token) {
  while (true) {
    const now = Date.now();
    while (_reqTimestamps.length && now - _reqTimestamps[0] > 1800_000) {
      _reqTimestamps.shift();
    }
    const in30m = _reqTimestamps.length;
    const in1m = _reqTimestamps.filter((t) => now - t < 60_000).length;
    const in1s = _reqTimestamps.filter((t) => now - t < 1_000).length;

    if (in30m >= 1600) {
      const waitMs = Math.max(2000, 1800_000 - (now - _reqTimestamps[0]) + 500);
      vaultState.phase = `RATE GUARD COOLDOWN (${Math.ceil(waitMs / 1000)}s)`;
      await new Promise((r) => setTimeout(r, Math.min(waitMs, 15_000)));
      continue;
    }
    if (in1m >= 340) {
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    if (in1s >= 3) {
      await new Promise((r) => setTimeout(r, 360));
      continue;
    }
    break;
  }

  _reqTimestamps.push(Date.now());
  let r = await fetch(url, {
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(12_000),
  });
  if (r.status === 429) {
    vaultState.phase = "UPSTOX 429 BACKOFF (5s)";
    await new Promise((r2) => setTimeout(r2, 5000));
    r = await fetch(url, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12_000),
    });
  }
  return r;
}

export function isMarketOpenIst() {
  const nowIst = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const day = nowIst.getDay(); // 0=Sun, 6=Sat
  if (day === 0 || day === 6) return false;
  const hhmm = nowIst.getHours() * 100 + nowIst.getMinutes();
  return hhmm >= 910 && hhmm <= 1532;
}

export const vaultState = {
  isRunning: false,
  autoEnabled: true,
  manualOverride: false,
  phase: "READY",
  currentWindow: "--",
  logs: [],
};

function addVaultLog(msg) {
  const ts = new Date().toLocaleTimeString("en-IN");
  vaultState.logs = [`[${ts}] ${msg}`, ...vaultState.logs].slice(0, 40);
}

let _manifestMemCache = { mtimeMs: 0, data: null };

export function loadVaultManifest() {
  try {
    if (fs.existsSync(MANIFEST_FILE)) {
      const stat = fs.statSync(MANIFEST_FILE);
      if (_manifestMemCache.data && _manifestMemCache.mtimeMs === stat.mtimeMs) {
        return _manifestMemCache.data;
      }
      const parsed = JSON.parse(fs.readFileSync(MANIFEST_FILE, "utf8"));
      _manifestMemCache = { mtimeMs: stat.mtimeMs, data: parsed };
      return parsed;
    }
  } catch {
    // ignore corrupt manifest
  }
  return {
    version: 2,
    vaultRound: 1,
    strategyHash: getStrategyLibraryHash(),
    totalUnits: 0,
    completedUnits: 0,
    vaultProgressPct: 0,
    strategyScanUnits: 0,
    strategyScanPct: 0,
    totalHistCandles: 0,
    totalHistContracts: 0,
    totalHistTrades: 0,
    lastTestedFactor: "--",
    etaText: "SYNCING",
    lastUpdated: null,
    units: {},
    unitSummaries: {},
    vaultLeaderboard: [],
    vaultIndexSummary: {},
  };
}

function saveVaultManifest(manifest) {
  try {
    const units = Object.values(manifest.units || {});
    const total = units.length;
    const doneUnits = units.filter((u) => u.status === "DONE");
    const done = doneUnits.length;
    const pending = units.filter((u) => u.status === "PENDING").length;
    const settled = total - pending;
    const curHash = getStrategyLibraryHash();
    const curRound = Math.max(1, Number(manifest.vaultRound || 1));
    const hasRescans = doneUnits.some((u) => Number(u.rescanRound || 0) > 0);
    const scanned = (curRound > 1 || hasRescans)
      ? doneUnits.filter((u) => Number(u.rescanRound || 0) >= curRound).length
      : doneUnits.filter((u) => u.evaluatedHash === curHash).length;

    manifest.vaultRound = curRound;
    manifest.totalUnits = total;
    manifest.completedUnits = done;
    manifest.settledUnits = settled;
    manifest.vaultProgressPct = total > 0 ? Number(((settled / total) * 100).toFixed(1)) : 0;
    manifest.strategyHash = curHash;
    manifest.strategyScanUnits = scanned;
    manifest.strategyScanPct = done > 0 ? Number(((scanned / done) * 100).toFixed(1)) : 0;

    const minsRemaining = pending * 0.4;
    if (pending === 0) {
      manifest.etaText = `R#${curRound} LIVE (${scanned}/${done})`;
    } else if (minsRemaining < 60) {
      manifest.etaText = `~${Math.ceil(minsRemaining)}m (${pending} left)`;
    } else {
      const hrs = minsRemaining / 60;
      manifest.etaText = `~${hrs.toFixed(1)}h (${pending} left)`;
    }
    manifest.lastUpdated = new Date().toLocaleString("en-IN");
    // Compact JSON slashes disk size & write time ~3x so UI never stalls
    fs.writeFileSync(MANIFEST_FILE, JSON.stringify(manifest), "utf8");
    const stat = fs.statSync(MANIFEST_FILE);
    _manifestMemCache = { mtimeMs: stat.mtimeMs, data: manifest };
  } catch {
    // ignore
  }
}

/**
 * Discover all available Upstox expired weekly/monthly expiries for each pair (Oct 2024 - Present)
 * and register any new windows into persistent vault_manifest.json without wiping prior progress.
 */
export async function syncVaultManifestExpiries(token, pairs, force = false) {
  ensureVaultDir();
  const manifest = loadVaultManifest();
  if (!manifest.units) manifest.units = {};
  if (!manifest.unitSummaries) manifest.unitSummaries = {};

  const lastSyncMs = Number(manifest.lastExpiriesSyncAt || 0);
  const unitCount = Object.keys(manifest.units).length;
  if (!force && unitCount > 0 && Date.now() - lastSyncMs < 6 * 3600_000) {
    return manifest;
  }

  for (const p of pairs) {
    const r = await rateLimitedFetch(
      `https://api.upstox.com/v2/expired-instruments/expiries?instrument_key=${encodeURIComponent(p.instrument_key)}`,
      token
    );
    if (!r.ok) continue;
    const json = await r.json().catch(() => null);
    const expiries = (json?.data || []).slice().sort(); // ascending Oct 2024 -> latest

    for (let i = 0; i < expiries.length; i++) {
      const exp = expiries[i];
      const prevExpDate = i > 0 ? expiries[i - 1] : null;
      // Cover up to 8 calendar days prior to expiry so multi-day option structure builds cleanly
      const expMs = new Date(`${exp}T00:00:00Z`).getTime();
      const eightDaysPrior = new Date(expMs - 8 * 86400_000).toISOString().slice(0, 10);
      const nextDayAfterPrev = prevExpDate
        ? new Date(new Date(`${prevExpDate}T00:00:00Z`).getTime() + 86400_000).toISOString().slice(0, 10)
        : null;
      const fromDate = nextDayAfterPrev && nextDayAfterPrev > eightDaysPrior
        ? (nextDayAfterPrev <= exp ? nextDayAfterPrev : exp)
        : eightDaysPrior;
      const unitId = `${p.symbol}|${exp}`;

      if (!manifest.units[unitId]) {
        manifest.units[unitId] = {
          id: unitId,
          symbol: p.symbol,
          instrument_key: p.instrument_key,
          step: p.step || 50,
          lotSize: p.lotSize || 1,
          expiry: exp,
          fromDate,
          status: "PENDING",
          candlesCount: 0,
          contractsCount: 0,
          evaluatedHash: null,
        };
      }
    }
  }

  manifest.lastExpiriesSyncAt = Date.now();
  saveVaultManifest(manifest);
  return manifest;
}

function buildOptionMapsFromBars(optCandles) {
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

function unitFilePath(symbol, expiry) {
  return path.join(VAULT_DIR, `${symbol}_${expiry}.json`);
}

function convertVaultPayloadToDatasetItem(unitPayload, baseCfg = {}, unitKey = null) {
  const ind = precomputeIndicators(unitPayload.idxCandles);
  const optDataByStrikeType = {};
  const availableStrikes = { CE: new Set(), PE: new Set() };
  const pairCfg = (baseCfg.pairs || []).find((p) => p.symbol === unitPayload.symbol);
  const authLot = pairCfg?.lotSize || unitPayload.lotSize || 1;

  for (const [k, v] of Object.entries(unitPayload.options || {})) {
    const [stStr, type] = k.split("|");
    optDataByStrikeType[k] = {
      ...buildOptionMapsFromBars(v.bars || []),
      lotSize: authLot,
    };
    availableStrikes[type]?.add(Number(stStr));
  }

  return {
    symbol: unitPayload.symbol,
    expiry: unitPayload.expiry || null,
    unitKey: unitKey || `${unitPayload.symbol}_${unitPayload.expiry || unitPayload.idxCandles?.[0]?.ts || ""}`,
    step: unitPayload.step || 50,
    lotSize: authLot,
    idxCandles: unitPayload.idxCandles,
    htfCandles: unitPayload.htfCandles || [],
    ind,
    optDataByStrikeType,
    availableStrikes: {
      CE: [...availableStrikes.CE].sort((a, b) => a - b),
      PE: [...availableStrikes.PE].sort((a, b) => a - b),
    },
  };
}

function selectEvenlySpaced(items, count) {
  if (!items.length || count <= 0) return [];
  if (items.length <= count) return items;
  if (count === 1) return [items[Math.floor(items.length / 2)]];
  const out = [];
  const seen = new Set();
  for (let k = 0; k < count; k++) {
    const idx = Math.round((k * (items.length - 1)) / (count - 1));
    if (!seen.has(idx)) {
      seen.add(idx);
      out.push(items[idx]);
    }
  }
  return out;
}

const _stratifiedVaultCache = new Map();
const MAX_VAULT_CACHE_ENTRIES = 12;

/**
 * Load a stratified chronological subset of expired-option weekly files from data/historical_vault/
 * into RAM once (TRAIN_EVEN for unbiased evolution screening, HOLDOUT_ODD for true out-of-sample testing).
 */
export function loadStratifiedVaultCache(pairs = [], baseCfg = {}, opts = {}) {
  ensureVaultDir();
  const filesPerSym = Math.max(1, Number(opts.filesPerSym ?? 10));
  const mode = String(opts.mode || "TRAIN_EVEN").toUpperCase();
  const activePairs = pairs?.length ? pairs : DEFAULT_STRATEGY_CONFIG.pairs;
  const pairsKey = activePairs.map((p) => `${p.symbol}:${p.lotSize || 1}`).join("|");

  let allDirFiles = [];
  try {
    allDirFiles = fs.readdirSync(VAULT_DIR).filter((f) => f.endsWith(".json")).sort();
  } catch {
    allDirFiles = [];
  }

  const cacheKey = `${mode}:${filesPerSym}:${pairsKey}:${allDirFiles.length}`;
  if (_stratifiedVaultCache.has(cacheKey)) {
    const hit = _stratifiedVaultCache.get(cacheKey);
    _stratifiedVaultCache.delete(cacheKey);
    _stratifiedVaultCache.set(cacheKey, hit);
    return hit;
  }

  const bySymbol = {};
  const allDataset = [];
  let allTotalCandles = 0;
  let filesCount = 0;

  for (const p of activePairs) {
    const sym = p.symbol;
    const symFiles = allDirFiles.filter((f) => f.startsWith(`${sym}_`)).sort();
    // Forward-only strict chronological split:
    //   oldest 65%  -> TRAIN_EVEN / TRAIN_CHRONO (research & parameter evolution)
    //   next 20%    -> HOLDOUT_ODD / VAL_CHRONO (out-of-sample validation)
    //   newest 15%  -> HOLDOUT_FINAL_BLIND (untouched future-only final gate!)
    const n = symFiles.length;
    const trainEnd = Math.max(1, Math.floor(n * 0.65));
    const valEnd = Math.max(trainEnd + (n >= 3 ? 1 : 0), Math.floor(n * 0.85));
    let pool = symFiles;
    if (mode === "TRAIN_EVEN" || mode === "TRAIN_CHRONO") {
      pool = symFiles.slice(0, trainEnd);
    } else if (mode === "HOLDOUT_ODD" || mode === "VAL_CHRONO") {
      pool = symFiles.slice(trainEnd, valEnd);
    } else if (mode === "HOLDOUT_FINAL_BLIND" || mode === "BLIND_CHRONO") {
      pool = symFiles.slice(valEnd);
    }
    const isBlindMode = mode === "HOLDOUT_FINAL_BLIND" || mode === "BLIND_CHRONO";
    if (!pool.length) pool = isBlindMode ? [] : symFiles.slice(0, trainEnd);
    const chosen = selectEvenlySpaced(pool, filesPerSym);

    const symItems = [];
    let symCandles = 0;
    for (const fname of chosen) {
      try {
        const payload = JSON.parse(fs.readFileSync(path.join(VAULT_DIR, fname), "utf8"));
        if (!payload?.idxCandles?.length || !Object.keys(payload.options || {}).length) continue;
        const dsItem = convertVaultPayloadToDatasetItem(payload, { ...baseCfg, pairs: activePairs }, fname);
        symItems.push(dsItem);
        symCandles += dsItem.idxCandles.length;
        allDataset.push(dsItem);
        allTotalCandles += dsItem.idxCandles.length;
        filesCount += 1;
      } catch {
        // skip corrupt unit file
      }
    }

    const splitADataset = symItems.filter((_, idx) => idx % 2 === 0);
    const splitBDataset = symItems.filter((_, idx) => idx % 2 === 1);
    const splitACandles = splitADataset.reduce((s, d) => s + d.idxCandles.length, 0);
    const splitBCandles = splitBDataset.reduce((s, d) => s + d.idxCandles.length, 0);
    const folds = [0, 1, 2].map((fIdx) => {
      const fDs = symItems.filter((_, idx) => idx % 3 === fIdx);
      return {
        totalCandles: fDs.reduce((s, d) => s + d.idxCandles.length, 0),
        filesCount: fDs.length,
        constituentHistory: {},
        dataset: fDs,
      };
    });

    bySymbol[sym] = {
      totalCandles: symCandles,
      filesCount: symItems.length,
      constituentHistory: {},
      dataset: symItems,
      folds,
      splitA: {
        totalCandles: splitACandles,
        filesCount: splitADataset.length,
        constituentHistory: {},
        dataset: splitADataset,
      },
      splitB: {
        totalCandles: splitBCandles,
        filesCount: splitBDataset.length,
        constituentHistory: {},
        dataset: splitBDataset,
      },
    };
  }

  const bundle = {
    mode,
    filesCount,
    bySymbol,
    all: {
      totalCandles: allTotalCandles,
      filesCount,
      constituentHistory: {},
      dataset: allDataset,
    },
  };
  if (_stratifiedVaultCache.size >= MAX_VAULT_CACHE_ENTRIES) {
    const oldestKey = _stratifiedVaultCache.keys().next().value;
    if (oldestKey !== undefined) _stratifiedVaultCache.delete(oldestKey);
  }
  _stratifiedVaultCache.set(cacheKey, bundle);
  return bundle;
}

async function evaluateUnitStrategies(unitPayload, baseCfg, curHash) {
  const dsItem = convertVaultPayloadToDatasetItem(unitPayload, baseCfg);
  const fakeCached = {
    totalCandles: dsItem.idxCandles.length,
    constituentHistory: {},
    dataset: [dsItem],
  };

  const allTrades = [];
  const archList = getAllStrategyArchetypes();
  for (let i = 0; i < archList.length; i++) {
    const arch = archList[i];
    const res = evaluateStrategyOnDataset(fakeCached, { ...baseCfg, ...arch, playbook: null });
    for (const t of res.trades || []) {
      allTrades.push({
        symbol: t.symbol,
        regime: t.regime,
        setup: t.setup,
        archetype: arch.id,
        ts: t.ts,
        pnl: t.pnl,
        outcomeR: t.outcomeR,
        barsHeld: t.barsHeld,
      });
    }
    if (i % 4 === 3) {
      await new Promise((r) => setTimeout(r, 4));
    }
  }

  return { evaluatedHash: curHash, trades: allTrades };
}

async function harvestSingleUnit(unit, token, baseCfg) {
  const { symbol, instrument_key, step, lotSize, expiry, fromDate } = unit;
  vaultState.currentWindow = `${symbol} · Exp ${expiry}`;

  // 1. Index 5m & 15m candles (Upstox V3 allows 1 month per call)
  const [idxRes, htfRes, conRes] = await Promise.all([
    rateLimitedFetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(instrument_key)}/minutes/5/${expiry}/${fromDate}`, token),
    rateLimitedFetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(instrument_key)}/minutes/15/${expiry}/${fromDate}`, token),
    rateLimitedFetch(`https://api.upstox.com/v2/expired-instruments/option/contract?instrument_key=${encodeURIComponent(instrument_key)}&expiry_date=${encodeURIComponent(expiry)}`, token),
  ]);

  const idxRaw = idxRes.ok ? (await idxRes.json())?.data?.candles || [] : [];
  const htfRaw = htfRes.ok ? (await htfRes.json())?.data?.candles || [] : [];
  const allContracts = conRes.ok ? (await conRes.json())?.data || [] : [];

  const idxCandles = idxRaw.slice().reverse().map((c) => ({ ts: c[0], o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5] ?? 0) }));
  const htfCandles = htfRaw.slice().reverse().map((c) => ({ ts: c[0], o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5] ?? 0) }));

  if (idxCandles.length < 25 || !allContracts.length) {
    return null;
  }

  // Pick up to 10 most-visited ATM + OTM strikes across that expiry week (CE + PE = up to 16 contracts)
  const freq = new Map();
  for (let i = 0; i < idxCandles.length; i += 2) {
    const atm = Math.round(idxCandles[i].c / step) * step;
    for (let k = -3; k <= 3; k++) {
      const st = atm + k * step;
      freq.set(st, (freq.get(st) || 0) + (k === 0 ? 2 : 1));
    }
  }
  const topStrikes = new Set([...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map((e) => e[0]));

  const minSpot = Math.min(...idxCandles.map((c) => c.l));
  const maxSpot = Math.max(...idxCandles.map((c) => c.h));
  const midSpot = (minSpot + maxSpot) * 0.5;

  const selectedContracts = allContracts.filter((c) => {
    const st = Number(c.strike_price);
    if (!topStrikes.has(st)) return false;
    // Focus on ATM + OTM CE above/near mid and ATM + OTM PE below/near mid
    if (c.instrument_type === "CE") return st >= midSpot - 2 * step;
    if (c.instrument_type === "PE") return st <= midSpot + 2 * step;
    return false;
  }).slice(0, 14);

  const options = {};
  let totalCandles = idxCandles.length + htfCandles.length;

  for (const c of selectedContracts) {
    const url = `https://api.upstox.com/v2/expired-instruments/historical-candle/${encodeURIComponent(c.instrument_key)}/5minute/${expiry}/${fromDate}`;
    const oRes = await rateLimitedFetch(url, token);
    if (!oRes.ok) continue;
    const rawBars = (await oRes.json())?.data?.candles || [];
    const bars = rawBars.slice().reverse().map((b) => ({
      ts: b[0],
      o: Number(b[1]),
      h: Number(b[2]),
      l: Number(b[3]),
      c: Number(b[4]),
      v: Number(b[5] ?? 0),
      oi: Number(b[6] ?? 0),
    }));
    if (bars.length > 0) {
      const key = `${Number(c.strike_price)}|${c.instrument_type}`;
      options[key] = { lotSize: Number(lotSize || c.lot_size || 1), bars };
      totalCandles += bars.length;
    }
  }

  const unitPayload = {
    symbol,
    expiry,
    fromDate,
    step,
    lotSize,
    idxCandles,
    htfCandles,
    options,
  };
  fs.writeFileSync(unitFilePath(symbol, expiry), JSON.stringify(unitPayload), "utf8");

  const curHash = getStrategyLibraryHash();
  const evalOut = await evaluateUnitStrategies(unitPayload, baseCfg, curHash);

  return {
    candlesCount: totalCandles,
    contractsCount: Object.keys(options).length,
    ...evalOut,
  };
}

function rebuildVaultAggregates(manifest) {
  const allTrades = [];
  let candles = 0;
  let contracts = 0;
  for (const u of Object.values(manifest.units || {})) {
    candles += Number(u.candlesCount || 0);
    contracts += Number(u.contractsCount || 0);
    const sum = manifest.unitSummaries?.[u.id];
    if (sum?.trades?.length) {
      allTrades.push(...sum.trades);
    }
  }
  manifest.totalHistCandles = candles;
  manifest.totalHistContracts = contracts;
  manifest.totalHistTrades = allTrades.length;

  const bySym = {};
  for (const t of allTrades) {
    if (!bySym[t.symbol]) bySym[t.symbol] = { trades: 0, wins: 0, netPnl: 0 };
    bySym[t.symbol].trades += 1;
    if (t.pnl >= 0) bySym[t.symbol].wins += 1;
    bySym[t.symbol].netPnl = Number((bySym[t.symbol].netPnl + t.pnl).toFixed(2));
  }
  for (const k of Object.keys(bySym)) {
    bySym[k].winRate = bySym[k].trades ? Number(((bySym[k].wins / bySym[k].trades) * 100).toFixed(1)) : 0;
  }
  manifest.vaultIndexSummary = bySym;
  manifest.vaultLeaderboard = buildStrategyLeaderboard(allTrades, [], {}).slice(0, 30);
}

async function evalVaultUnitsBatch(manifest, batchUnits, baseCfg, curHash, targetRound) {
  for (const u of batchUnits) {
    vaultState.currentWindow = `R#${targetRound} · ${u.symbol} ${u.expiry}`;
    const fPath = unitFilePath(u.symbol, u.expiry);
    if (!fs.existsSync(fPath)) {
      u.status = "PENDING";
      continue;
    }
    try {
      const payload = JSON.parse(fs.readFileSync(fPath, "utf8"));
      const res = await evaluateUnitStrategies(payload, baseCfg, curHash);
      u.evaluatedHash = res.evaluatedHash;
      u.rescanRound = targetRound;
      manifest.unitSummaries[u.id] = { trades: res.trades };
    } catch {
      u.evaluatedHash = curHash;
      u.rescanRound = targetRound;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

/**
 * Lightweight cached check so background pollers never burn CPU / disk I/O when the vault is already synced.
 */
export function hasPendingVaultWork(maxIdleRescanMs = 6 * 3600_000) {
  const m = loadVaultManifest();
  const units = Object.values(m?.units || {});
  if (!units.length) return true;
  const curHash = getStrategyLibraryHash();
  if (units.some((u) => u.status === "PENDING")) return true;
  if (units.some((u) => u.status === "DONE" && u.evaluatedHash !== curHash)) return true;
  const lastDoneMs = Number(m?.lastRoundCompletedAtMs || 0);
  return lastDoneMs > 0 && Date.now() - lastDoneMs >= maxIdleRescanMs;
}

/**
 * Process a resumable batch of expired weekly windows + continuous multi-round strategy re-scans.
 * Once 100% of units finish a round, automatically restarts Round N+1 to re-test newly evolved setups.
 */
export async function runVaultBatch(token, maxHarvestWindows = 3, forceRun = false) {
  if (vaultState.isRunning) return loadVaultManifest();
  const baseCfg = loadStrategyConfig();
  const pairs = baseCfg.pairs || DEFAULT_STRATEGY_CONFIG.pairs;

  if (!forceRun && !vaultState.autoEnabled) {
    vaultState.phase = "PAUSED";
    return loadVaultManifest();
  }

  vaultState.isRunning = true;
  try {
    const existingManifest = loadVaultManifest();
    const manifest = token
      ? await syncVaultManifestExpiries(token, pairs, forceRun)
      : existingManifest;
    const curHash = getStrategyLibraryHash();
    const curRound = Math.max(1, Number(manifest.vaultRound || 1));

    // 1. Priority CPU re-scan whenever new/mutated custom strategies change strategyHash
    const staleDone = Object.values(manifest.units).filter((u) => u.status === "DONE" && u.evaluatedHash !== curHash);
    if (staleDone.length > 0) {
      vaultState.phase = `RE-SCAN R#${curRound} · NEW STRATS (${staleDone.length} left)`;
      await evalVaultUnitsBatch(manifest, staleDone.slice(0, 15), baseCfg, curHash, curRound);
      rebuildVaultAggregates(manifest);
      saveVaultManifest(manifest);
    }

    // 2. Yield heavy Upstox harvesting during Live Market hours unless forced
    const pendingList = Object.values(manifest.units)
      .filter((u) => u.status === "PENDING")
      .sort((a, b) => b.expiry.localeCompare(a.expiry));

    if (pendingList.length > 0 && isMarketOpenIst() && !forceRun && !vaultState.manualOverride) {
      vaultState.phase = `LIVE PRIORITY (${manifest.vaultProgressPct}%)`;
      vaultState.currentWindow = "LIVE SCAN";
      return manifest;
    }

    // 3. If 100% harvested, run continuous CPU-only Round-based micro-re-evaluation (0% -> 100% -> next Round)
    if (!pendingList.length) {
      const doneUnits = Object.values(manifest.units)
        .filter((u) => u.status === "DONE")
        .sort((a, b) => b.expiry.localeCompare(a.expiry));

      if (!doneUnits.length) {
        vaultState.phase = "NO VAULT DATA";
        return manifest;
      }

      const roundCooldownMs = 6 * 3600_000;
      const lastRoundDoneMs = Number(manifest.lastRoundCompletedAtMs || 0);
      const staleHashUnits = doneUnits.filter((u) => u.evaluatedHash !== curHash);
      if (!forceRun && !staleHashUnits.length && (lastRoundDoneMs === 0 || Date.now() - lastRoundDoneMs < roundCooldownMs)) {
        if (lastRoundDoneMs === 0) {
          manifest.lastRoundCompletedAtMs = Date.now();
          for (const u of doneUnits) u.rescanRound = curRound;
          saveVaultManifest(manifest);
        }
        vaultState.phase = `100% SYNCED R#${curRound} (${doneUnits.length}/${doneUnits.length})`;
        vaultState.currentWindow = "READY (UP TO DATE)";
        return manifest;
      }

      let roundPending = doneUnits.filter((u) => Number(u.rescanRound || 0) < curRound);
      let activeRound = curRound;
      if (!roundPending.length) {
        activeRound = curRound + 1;
        manifest.vaultRound = activeRound;
        roundPending = doneUnits;
        addVaultLog(`Vault Round #${curRound} 100% -> Starting Round #${activeRound} re-evaluation`);
      }

      const batchSize = forceRun ? 24 : 6;
      const slice = roundPending.slice(0, batchSize);
      const archCount = getAllStrategyArchetypes().length;
      manifest.lastTestedFactor = `${archCount} Archetypes · ${slice[0]?.symbol || "ALL"} ${slice[0]?.expiry || ""}`;
      vaultState.phase = `ROUND #${activeRound} RE-SCAN (${doneUnits.length - roundPending.length + slice.length}/${doneUnits.length})`;
      await evalVaultUnitsBatch(manifest, slice, baseCfg, curHash, activeRound);
      rebuildVaultAggregates(manifest);
      const afterDone = doneUnits.filter((u) => Number(u.rescanRound || 0) >= activeRound).length;
      if (afterDone >= doneUnits.length) {
        manifest.lastRoundCompletedAtMs = Date.now();
        addVaultLog(`Round #${activeRound} complete (${afterDone}/${doneUnits.length})`);
      }
      saveVaultManifest(manifest);
      return manifest;
    }

    vaultState.phase = `HARVESTING EXPIRIES (${manifest.vaultProgressPct}%)`;
    const batch = pendingList.slice(0, maxHarvestWindows);
    for (const u of batch) {
      try {
        const harvested = await harvestSingleUnit(u, token, baseCfg);
        if (harvested) {
          u.status = "DONE";
          u.candlesCount = harvested.candlesCount;
          u.contractsCount = harvested.contractsCount;
          u.evaluatedHash = harvested.evaluatedHash;
          u.rescanRound = curRound;
          manifest.unitSummaries[u.id] = { trades: harvested.trades };
          addVaultLog(
            `${u.symbol} ${u.expiry}: ${harvested.contractsCount}C · ${harvested.candlesCount}B · ${harvested.trades.length}T (${manifest.completedUnits + 1}/${manifest.totalUnits})`
          );
        } else {
          u.status = "SKIPPED";
        }
      } catch (err) {
        addVaultLog(`Vault ${u.symbol} ${u.expiry} err: ${err.message}`);
      }
      rebuildVaultAggregates(manifest);
      saveVaultManifest(manifest);
    }

    vaultState.phase = `HARVEST R#${curRound} (${manifest.vaultProgressPct}%)`;
    vaultState.currentWindow = "READY";
    return manifest;
  } finally {
    vaultState.isRunning = false;
  }
}
