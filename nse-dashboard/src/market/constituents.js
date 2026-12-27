import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONSTITUENTS_CACHE_FILE = path.join(__dirname, "..", "..", "data", "constituents_cache.json");
const CACHE_TTL_MS = 24 * 3600_000;

const NIFTY_INDICES_CSV = {
  NIFTY: "ind_nifty50list.csv",
  NIFTY50: "ind_nifty50list.csv",
  BANKNIFTY: "ind_niftybanklist.csv",
  NIFTYBANK: "ind_niftybanklist.csv",
  FINNIFTY: "ind_niftyfinancelist.csv",
  MIDCPNIFTY: "ind_niftymidcapselectlist.csv",
  NIFTYNEXT50: "ind_niftynext50list.csv",
};

let _memCache = null;

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

async function fetchUpstoxMasterLookups() {
  const [nseBuf, bseBuf] = await Promise.all([
    fetch("https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz", {
      signal: AbortSignal.timeout(12_000),
    }).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
    fetch("https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz", {
      signal: AbortSignal.timeout(12_000),
    }).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
  ]);

  const nseByIsin = new Map();
  const nseBySymbol = new Map();
  if (nseBuf) {
    const arr = JSON.parse(zlib.gunzipSync(Buffer.from(nseBuf)).toString("utf8"));
    for (const item of arr) {
      if (item.segment !== "NSE_EQ") continue;
      if (item.isin) nseByIsin.set(item.isin.trim(), item);
      if (item.trading_symbol) nseBySymbol.set(item.trading_symbol.trim().toUpperCase(), item);
    }
  }

  const bseByToken = new Map();
  const bseByIsin = new Map();
  if (bseBuf) {
    const arr = JSON.parse(zlib.gunzipSync(Buffer.from(bseBuf)).toString("utf8"));
    for (const item of arr) {
      if (item.segment !== "BSE_EQ") continue;
      if (item.exchange_token) bseByToken.set(String(item.exchange_token).trim(), item);
      if (item.isin) bseByIsin.set(item.isin.trim(), item);
    }
  }

  return { nseByIsin, nseBySymbol, bseByToken, bseByIsin };
}

async function fetchNiftyIndicesList(csvFile, lookups) {
  const url = `https://www.niftyindices.com/IndexConstituent/${csvFile}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    signal: AbortSignal.timeout(6_500),
  });
  if (!res.ok) return [];
  const text = await res.text();
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];

  const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const nameIdx = header.findIndex((h) => h.includes("company"));
  const indIdx = header.findIndex((h) => h.includes("industry"));
  const symIdx = header.findIndex((h) => h.includes("symbol"));
  const isinIdx = header.findIndex((h) => h.includes("isin"));

  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const symbol = (cols[symIdx >= 0 ? symIdx : 2] || "").toUpperCase();
    const isin = cols[isinIdx >= 0 ? isinIdx : 4] || "";
    if (!symbol) continue;
    const inst = lookups.nseByIsin.get(isin) || lookups.nseBySymbol.get(symbol);
    if (!inst?.instrument_key) continue;
    out.push({
      symbol,
      name: cols[nameIdx >= 0 ? nameIdx : 0] || symbol,
      industry: cols[indIdx >= 0 ? indIdx : 1] || "",
      isin: inst.isin || isin,
      instrument_key: inst.instrument_key,
    });
  }
  return out;
}

async function fetchSensexList(lookups) {
  const res = await fetch("https://en.wikipedia.org/api/rest_v1/page/html/BSE_SENSEX", {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    signal: AbortSignal.timeout(6_500),
  });
  if (!res.ok) return [];
  const html = await res.text();
  const out = [];
  const seen = new Set();

  for (const m of html.matchAll(/>([^<]+)\.BO<[\s\S]{0,180}?>([5][0-9]{5})</g)) {
    const symbol = m[1].replace(/&amp;/g, "&").trim().toUpperCase();
    const scripCode = m[2].trim();
    const inst = lookups.bseByToken.get(scripCode);
    if (!inst?.instrument_key || seen.has(inst.instrument_key)) continue;
    seen.add(inst.instrument_key);
    out.push({
      symbol,
      name: inst.name || symbol,
      scripCode,
      isin: inst.isin || "",
      instrument_key: inst.instrument_key,
    });
  }
  return out;
}

function loadDiskCache() {
  try {
    if (fs.existsSync(CONSTITUENTS_CACHE_FILE)) {
      return JSON.parse(fs.readFileSync(CONSTITUENTS_CACHE_FILE, "utf8"));
    }
  } catch {
    // ignore corrupt cache
  }
  return null;
}

function saveDiskCache(payload) {
  try {
    fs.writeFileSync(CONSTITUENTS_CACHE_FILE, JSON.stringify(payload, null, 2), "utf8");
  } catch {
    // ignore write error
  }
}

/**
 * Dynamically resolve constituent stocks for every configured index pair without hardcoding stock symbols.
 */
export async function resolveIndexConstituents(pairs = [], forceRefresh = false) {
  const pairSymbols = pairs.map((p) => String(p.symbol || "").toUpperCase()).filter(Boolean);
  if (!forceRefresh && _memCache && Date.now() - _memCache.ts < CACHE_TTL_MS) {
    const hasAll = pairSymbols.every((s) => Array.isArray(_memCache.bySymbol?.[s]) && _memCache.bySymbol[s].length > 0);
    if (hasAll) return _memCache;
  }

  if (!forceRefresh) {
    const disk = loadDiskCache();
    if (disk && Date.now() - (disk.ts || 0) < CACHE_TTL_MS) {
      const hasAll = pairSymbols.every((s) => Array.isArray(disk.bySymbol?.[s]) && disk.bySymbol[s].length > 0);
      if (hasAll) {
        _memCache = disk;
        return disk;
      }
    }
  }

  let lookups = null;
  try {
    lookups = await fetchUpstoxMasterLookups();
  } catch {
    const fallback = _memCache || loadDiskCache();
    return fallback || { ts: 0, bySymbol: {}, allKeys: [] };
  }

  const bySymbol = { ...(_memCache?.bySymbol || loadDiskCache()?.bySymbol || {}) };
  for (const sym of pairSymbols) {
    try {
      let list = [];
      if (sym === "SENSEX") {
        list = await fetchSensexList(lookups);
      } else {
        const csvFile = NIFTY_INDICES_CSV[sym] || `ind_${sym.toLowerCase()}list.csv`;
        list = await fetchNiftyIndicesList(csvFile, lookups);
      }
      if (list.length > 0) {
        bySymbol[sym] = list;
      }
    } catch {
      // retain previous cached constituents for this index on transient network issue
    }
  }

  const allKeys = [
    ...new Set(
      Object.values(bySymbol)
        .flat()
        .map((c) => c.instrument_key)
        .filter(Boolean)
    ),
  ];

  const result = {
    ts: Date.now(),
    updatedAt: new Date().toLocaleString("en-IN"),
    bySymbol,
    allKeys,
  };
  _memCache = result;
  saveDiskCache(result);
  return result;
}

/**
 * Analyze live constituent quotes for an index to identify Pushers (lifting index),
 * Pullers (dragging index), and Future Move Pre-Breakout stocks.
 */
export function analyzeConstituentsForIndex(indexSymbol, stocks = [], quoteByKey = {}, indexQuote = null) {
  const rows = [];
  let totalTurnover = 0;

  for (const c of stocks) {
    const q = quoteByKey[c.instrument_key];
    if (!q || !q.last || Number(q.last) <= 0) continue;

    const last = Number(q.last);
    const change = Number(q.change ?? 0);
    const pChange = Number(q.pChange ?? 0);
    const open = Number(q.open ?? last);
    const high = Number(q.high ?? last);
    const low = Number(q.low ?? last);
    const avgPrice = Number(q.avgPrice ?? last);
    const volume = Number(q.volume ?? 0);
    const turnover = last * volume;
    const tbq = Number(q.tbq ?? 0);
    const tsq = Number(q.tsq ?? 0);
    const buyPct = tbq + tsq > 0 ? Math.round((tbq / (tbq + tsq)) * 100) : 50;
    const vwapDiffPct = avgPrice > 0 ? Number((((last - avgPrice) / avgPrice) * 100).toFixed(2)) : 0;
    const distHighPct = high > 0 ? Number((((high - last) / high) * 100).toFixed(2)) : 99;
    const distLowPct = low > 0 ? Number((((last - low) / low) * 100).toFixed(2)) : 99;

    const nearHigh = high > open && distHighPct <= 0.35 && last >= avgPrice && buyPct >= 52;
    const nearLow = low < open && distLowPct <= 0.35 && last <= avgPrice && buyPct <= 48;

    totalTurnover += turnover;
    rows.push({
      symbol: c.symbol,
      name: c.name || c.symbol,
      instrument_key: c.instrument_key,
      last: Number(last.toFixed(2)),
      change: Number(change.toFixed(2)),
      pChange: Number(pChange.toFixed(2)),
      avgPrice: Number(avgPrice.toFixed(2)),
      vwapDiffPct,
      volume,
      turnover,
      buyPct,
      distHighPct,
      distLowPct,
      nearHigh,
      nearLow,
      dir: pChange >= 0 ? "BULL" : "BEAR",
    });
  }

  const n = Math.max(1, rows.length);
  let weightedChangeSum = 0;
  let advances = 0;
  let declines = 0;

  const enriched = rows.map((r) => {
    if (r.pChange > 0) advances += 1;
    else if (r.pChange < 0) declines += 1;
    const turnoverShare = totalTurnover > 0 ? r.turnover / totalTurnover : 1 / n;
    // Blend active rupee turnover weight with breadth so true heavyweights lead without ignoring mid-weight thrust
    const weight = 0.7 * turnoverShare + 0.3 / n;
    const weightPct = Number((weight * 100).toFixed(2));
    const impactPoints = Number((r.pChange * weight * 100).toFixed(2));
    weightedChangeSum += r.pChange * weight;
    return { ...r, weightPct, impactPoints };
  });

  const weightedChangePct = Number(weightedChangeSum.toFixed(2));
  const breadthScore = rows.length ? Math.round((advances / rows.length) * 100) : 50;

  const pushers = enriched
    .filter((r) => r.pChange > 0)
    .sort((a, b) => b.impactPoints - a.impactPoints)
    .slice(0, 6);

  const pullers = enriched
    .filter((r) => r.pChange < 0)
    .sort((a, b) => a.impactPoints - b.impactPoints)
    .slice(0, 6);

  const topHeavyweights = enriched
    .slice()
    .sort((a, b) => b.turnover - a.turnover)
    .slice(0, 6);

  const preBreakoutBull = enriched
    .filter((r) => r.nearHigh)
    .sort((a, b) => b.turnover - a.turnover || b.buyPct - a.buyPct)
    .slice(0, 5);

  const preBreakoutBear = enriched
    .filter((r) => r.nearLow)
    .sort((a, b) => b.turnover - a.turnover || a.buyPct - b.buyPct)
    .slice(0, 5);

  const idxChgPct = Number(indexQuote?.pChange ?? 0);
  const topPusherNames = pushers.slice(0, 3).map((s) => `${s.symbol}(+${s.pChange}%)`).join(", ");
  const topPullerNames = pullers.slice(0, 3).map((s) => `${s.symbol}(${s.pChange}%)`).join(", ");

  let futureMoveBias = "CHOPPY_MIXED";
  let futureMoveSummary = `${indexSymbol} constituents mixed (${advances} up / ${declines} down, ${weightedChangePct >= 0 ? "+" : ""}${weightedChangePct}% weighted).`;

  if (!enriched.length) {
    futureMoveSummary = `Loading ${indexSymbol} constituent quotes...`;
  } else if (idxChgPct > 0.1 && weightedChangePct < -0.1 && declines > advances) {
    futureMoveBias = "BEAR_DIVERGENCE_TRAP";
    futureMoveSummary = `Trap risk: ${indexSymbol} green while heavyweights (${topPullerNames || "leaders"}) pull down (${weightedChangePct}% wtd).`;
  } else if (idxChgPct < -0.1 && weightedChangePct > 0.1 && advances > declines) {
    futureMoveBias = "BULL_DIVERGENCE_TRAP";
    futureMoveSummary = `Reversal buildup: Heavyweights (${topPusherNames || "leaders"}) pushing up (+${weightedChangePct}% wtd) under red index.`;
  } else if (preBreakoutBull.length >= 2 && weightedChangePct >= 0.05 && advances >= declines) {
    futureMoveBias = "BULL_BREAKOUT_LOADING";
    futureMoveSummary = `Future move UP: ${preBreakoutBull.map((s) => s.symbol).slice(0, 3).join(", ")} coiling near Day High (${preBreakoutBull[0].buyPct}% buy bids); led by ${topPusherNames || "--"}.`;
  } else if (preBreakoutBear.length >= 2 && weightedChangePct <= -0.05 && declines >= advances) {
    futureMoveBias = "BEAR_BREAKDOWN_LOADING";
    futureMoveSummary = `Future move DOWN: ${preBreakoutBear.map((s) => s.symbol).slice(0, 3).join(", ")} pressing Day Low; dragged by ${topPullerNames || "--"}.`;
  } else if (weightedChangePct >= 0.2 && advances > declines) {
    futureMoveBias = "BULLISH_THRUST";
    futureMoveSummary = `Pushing ${indexSymbol} UP (+${weightedChangePct}% wtd · ${advances}/${enriched.length} up): ${topPusherNames || "--"}.`;
  } else if (weightedChangePct <= -0.2 && declines > advances) {
    futureMoveBias = "BEARISH_PRESSURE";
    futureMoveSummary = `Pulling ${indexSymbol} DOWN (${weightedChangePct}% wtd · ${declines}/${enriched.length} down): ${topPullerNames || "--"}.`;
  }

  return {
    symbol: indexSymbol,
    totalStocks: enriched.length,
    advances,
    declines,
    weightedChangePct,
    breadthScore,
    futureMoveBias,
    futureMoveSummary,
    pushers,
    pullers,
    preBreakoutBull,
    preBreakoutBear,
    topHeavyweights,
  };
}
