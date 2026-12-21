import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";
import { fetchGlobalMacroCues } from "../gap_predictor.js";
import { getCachedMoneycontrolNews } from "../moneycontrol_news.js";
import { loadStrategyConfig, precomputeIndicators, roundTick } from "../strategy.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "..", "data");
const MASTER_CACHE_FILE = path.join(DATA_DIR, "upstox_nse_master_eq_fo.json");
const CONSTITUENTS_CACHE_FILE = path.join(DATA_DIR, "constituents_cache.json");

let _masterMapCache = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function getConfiguredIndexEntries() {
  const cfg = loadStrategyConfig();
  const map = {};
  for (const p of cfg.pairs || []) {
    const sym = String(p.symbol || "").toUpperCase();
    if (!sym) continue;
    map[sym] = {
      symbol: sym,
      name: p.name || sym,
      yahooSymbol: p.yahoo_symbol || "^NSEI",
      instrumentKey: p.instrument_key || null,
      step: p.step || 50,
      lotSize: p.lotSize || 1,
      isIndex: true,
      hasOptions: true,
      sector: "INDEX",
    };
  }
  return map;
}

export async function getNseMasterLookup() {
  if (_masterMapCache && Date.now() - _masterMapCache.ts < 6 * 3600_000) {
    return _masterMapCache.bySymbol;
  }
  ensureDataDir();
  try {
    if (fs.existsSync(MASTER_CACHE_FILE)) {
      const disk = JSON.parse(fs.readFileSync(MASTER_CACHE_FILE, "utf8"));
      if (disk?.ts && Date.now() - disk.ts < 24 * 3600_000 && disk.bySymbol && disk.hasIndices) {
        _masterMapCache = disk;
        return disk.bySymbol;
      }
    }
  } catch {
    // refresh from Upstox
  }

  const bySymbol = {};
  const industryMap = new Map();
  try {
    if (fs.existsSync(CONSTITUENTS_CACHE_FILE)) {
      const cc = JSON.parse(fs.readFileSync(CONSTITUENTS_CACHE_FILE, "utf8"));
      for (const arr of Object.values(cc?.byIndex || {})) {
        for (const row of arr || []) {
          const sym = String(row.symbol || "").toUpperCase();
          if (sym && row.industry) industryMap.set(sym, row.industry);
        }
      }
    }
  } catch {
    // ignore optional industry metadata
  }

  try {
    const [nseBuf, bseBuf] = await Promise.all([
      fetch("https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz").then((r) => (r.ok ? r.arrayBuffer() : null)),
      fetch("https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz").then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
    ]);

    const fnoStocks = new Set();
    const lotByUnderlying = new Map();

    if (nseBuf) {
      const arr = JSON.parse(zlib.gunzipSync(Buffer.from(nseBuf)).toString("utf8"));
      for (const item of arr) {
        if (item.segment === "NSE_FO" && item.underlying_symbol) {
          const u = String(item.underlying_symbol).trim().toUpperCase();
          if (item.instrument_type === "PE" || item.instrument_type === "CE") fnoStocks.add(u);
          if (item.instrument_type === "FUT" && item.lot_size && !lotByUnderlying.has(u)) {
            lotByUnderlying.set(u, Number(item.lot_size));
          }
        }
      }
      for (const item of arr) {
        if (item.segment === "NSE_EQ" && item.trading_symbol) {
          const sym = String(item.trading_symbol).trim().toUpperCase();
          if (!bySymbol[sym]) {
            bySymbol[sym] = {
              symbol: sym,
              name: item.name || item.short_name || sym,
              yahooSymbol: `${sym}.NS`,
              instrumentKey: item.instrument_key,
              isin: item.isin || "",
              hasOptions: fnoStocks.has(sym),
              lotSize: lotByUnderlying.get(sym) || 1,
              sector: industryMap.get(sym) || "",
              isIndex: false,
            };
          }
        } else if (item.segment === "NSE_INDEX" && item.trading_symbol) {
          const idxSym = String(item.trading_symbol).trim().toUpperCase().replace(/\s+/g, "");
          if (idxSym && !bySymbol[idxSym]) {
            bySymbol[idxSym] = {
              symbol: idxSym,
              name: item.name || item.trading_symbol,
              yahooSymbol: idxSym === "NIFTY" || idxSym === "NIFTY50" ? "^NSEI" : idxSym === "BANKNIFTY" ? "^NSEBANK" : `${idxSym}.NS`,
              instrumentKey: item.instrument_key,
              hasOptions: fnoStocks.has(idxSym) || ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"].includes(idxSym),
              lotSize: lotByUnderlying.get(idxSym) || 1,
              sector: "INDEX",
              isIndex: true,
            };
          }
        }
      }
    }

    if (bseBuf) {
      const bArr = JSON.parse(zlib.gunzipSync(Buffer.from(bseBuf)).toString("utf8"));
      for (const item of bArr) {
        if (item.segment === "BSE_INDEX" && item.trading_symbol) {
          const sym = String(item.trading_symbol).trim().toUpperCase().replace(/\s+/g, "");
          if (sym && !bySymbol[sym]) {
            bySymbol[sym] = {
              symbol: sym,
              name: item.name || item.trading_symbol,
              yahooSymbol: sym === "SENSEX" ? "^BSESN" : `${sym}.BO`,
              instrumentKey: item.instrument_key,
              hasOptions: sym === "SENSEX" || sym === "BANKEX",
              lotSize: sym === "SENSEX" ? 20 : 1,
              sector: "INDEX",
              isIndex: true,
            };
          }
        }
      }
    }

    // Merge user-configured pairs from strategy_config.json dynamically (takes priority for exact step/lot/yahoo)
    const cfgIdx = getConfiguredIndexEntries();
    for (const [sym, info] of Object.entries(cfgIdx)) {
      bySymbol[sym] = { ...(bySymbol[sym] || {}), ...info };
    }

    const payload = { ts: Date.now(), hasIndices: true, count: Object.keys(bySymbol).length, bySymbol };
    fs.writeFileSync(MASTER_CACHE_FILE, JSON.stringify(payload), "utf8");
    _masterMapCache = payload;
    return bySymbol;
  } catch {
    // Fallback to configured pairs + constituents cache if offline
  }

  const cfgIdx = getConfiguredIndexEntries();
  Object.assign(bySymbol, cfgIdx);
  try {
    if (fs.existsSync(CONSTITUENTS_CACHE_FILE)) {
      const cc = JSON.parse(fs.readFileSync(CONSTITUENTS_CACHE_FILE, "utf8"));
      for (const arr of Object.values(cc?.byIndex || {})) {
        for (const row of arr || []) {
          const sym = String(row.symbol || "").toUpperCase();
          if (sym && !bySymbol[sym]) {
            bySymbol[sym] = {
              symbol: sym,
              name: row.name || sym,
              yahooSymbol: `${sym}.NS`,
              instrumentKey: row.instrument_key || null,
              isin: row.isin || "",
              sector: row.industry || "",
              hasOptions: true,
              isIndex: false,
            };
          }
        }
      }
    }
  } catch {
    // ignore fallback error
  }
  _masterMapCache = { ts: Date.now(), hasIndices: true, bySymbol };
  return bySymbol;
}

/**
 * Dynamic fallback lookup via Yahoo Finance Search API if user typed an obscure company name or ticker.
 */
export async function searchYahooIndianEquityFallback(queryText = "") {
  const q = String(queryText || "").trim();
  if (q.length < 3) return null;
  try {
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=6&newsCount=0`;
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" } });
    if (!res.ok) return null;
    const json = await res.json();
    const indian = (json?.quotes || []).find((it) => /\.(NS|BO)$/.test(String(it.symbol || "")) || String(it.symbol || "").startsWith("^NSE") || it.symbol === "^BSESN");
    if (!indian) return null;
    const cleanSym = String(indian.symbol).replace(/\.(NS|BO)$/, "").toUpperCase();
    return {
      symbol: cleanSym,
      name: indian.longname || indian.shortname || cleanSym,
      yahooSymbol: indian.symbol,
      instrumentKey: null,
      lotSize: 1,
      isIndex: String(indian.quoteType || "").toUpperCase() === "INDEX",
      hasOptions: false,
      fromYahooSearch: true,
    };
  } catch {
    return null;
  }
}

export async function resolveInstrumentBySymbol(rawSymbol = "") {
  const cleanSym = String(rawSymbol || "").trim().toUpperCase().replace(/\.NS$|\.BO$/, "");
  const master = await getNseMasterLookup();
  const cfgIdx = getConfiguredIndexEntries();
  if (cfgIdx[cleanSym]) return cfgIdx[cleanSym];

  const hit = master[cleanSym];
  if (hit) {
    return {
      symbol: cleanSym,
      name: hit.name || cleanSym,
      yahooSymbol: hit.yahooSymbol || `${cleanSym}.NS`,
      instrumentKey: hit.instrumentKey || null,
      lotSize: hit.lotSize || 1,
      isIndex: Boolean(hit.isIndex),
      hasOptions: Boolean(hit.hasOptions),
      sector: hit.sector || "",
    };
  }

  const yahooHit = await searchYahooIndianEquityFallback(cleanSym);
  if (yahooHit) return yahooHit;

  const firstPair = Object.values(cfgIdx)[0] || { symbol: "NIFTY", name: "NIFTY 50", yahooSymbol: "^NSEI", instrumentKey: "NSE_INDEX|Nifty 50", lotSize: 65, isIndex: true, hasOptions: true };
  return cleanSym
    ? { symbol: cleanSym, name: cleanSym, yahooSymbol: `${cleanSym}.NS`, instrumentKey: null, lotSize: 1, isIndex: false, hasOptions: false }
    : firstPair;
}

async function fetchYahooCandles(yahooSym, interval = "1d", range = "6mo") {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    });
    if (!res.ok) return { meta: null, candles: [] };
    const json = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result) return { meta: null, candles: [] };
    const tsArr = result.timestamp || [];
    const q = result.indicators?.quote?.[0] || {};
    const candles = [];
    for (let i = 0; i < tsArr.length; i++) {
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      if (o == null || h == null || l == null || c == null) continue;
      const iso = new Date(tsArr[i] * 1000).toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).replace(" ", "T") + "+05:30";
      candles.push({
        ts: iso,
        o: Number(Number(o).toFixed(2)),
        h: Number(Number(h).toFixed(2)),
        l: Number(Number(l).toFixed(2)),
        c: Number(Number(c).toFixed(2)),
        v: Number(q.volume?.[i] || 0),
      });
    }
    return { meta: result.meta || null, candles };
  } catch {
    return { meta: null, candles: [] };
  }
}

function calcRsi(candles = [], period = 14) {
  if (candles.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const diff = candles[i].c - candles[i - 1].c;
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgG = gains / period;
  const avgL = losses / period;
  if (avgL === 0) return 100;
  const rs = avgG / avgL;
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

function summarizeTimeframe(candles = [], label = "1D") {
  if (!candles.length) return { label, available: false };
  const ind = precomputeIndicators(candles);
  const idx = candles.length - 1;
  const curr = candles[idx];
  const prev = candles[Math.max(0, idx - 1)];
  const ema8 = Number((ind.ema8[idx] || curr.c).toFixed(2));
  const ema20 = Number((ind.ema20[idx] || curr.c).toFixed(2));
  const ema50 = Number((ind.ema50[idx] || curr.c).toFixed(2));
  const ema200 = Number((ind.ema200[idx] || curr.c).toFixed(2));
  const vwap = Number((ind.vwapArr[idx] || curr.c).toFixed(2));
  const atr = Number((ind.atr14[idx] || Math.max(curr.h - curr.l, 0.5)).toFixed(2));
  const rsi = calcRsi(candles, 14);
  const vols = candles.slice(-21, -1).map((c) => Number(c.v || 0)).filter((v) => v > 0);
  const avgVol = vols.length ? vols.reduce((s, v) => s + v, 0) / vols.length : 0;
  const volRatio = avgVol > 0 && curr.v > 0 ? Number((curr.v / avgVol).toFixed(2)) : 1.0;

  const recent20 = candles.slice(-20);
  const hi20 = Math.max(...recent20.map((x) => x.h));
  const lo20 = Math.min(...recent20.map((x) => x.l));
  const closePosPct = Math.round(((curr.c - lo20) / Math.max(0.01, hi20 - lo20)) * 100);
  const ret1Pct = prev.c > 0 ? Number((((curr.c - prev.c) / prev.c) * 100).toFixed(2)) : 0;
  const bar5 = candles[Math.max(0, idx - 5)];
  const ret5Pct = bar5.c > 0 ? Number((((curr.c - bar5.c) / bar5.c) * 100).toFixed(2)) : 0;

  let trend = "NEUTRAL";
  if (curr.c > ema20 && ema20 >= ema50) trend = "BULLISH";
  else if (curr.c < ema20 && ema20 <= ema50) trend = "BEARISH";
  else if (curr.c > ema20) trend = "MILD_BULL";
  else if (curr.c < ema20) trend = "MILD_BEAR";

  return {
    label,
    available: true,
    barsCount: candles.length,
    lastTs: curr.ts,
    lastClose: curr.c,
    open: curr.o,
    high: curr.h,
    low: curr.l,
    ema8,
    ema20,
    ema50,
    ema200,
    vwap,
    atr,
    rsi,
    volRatio,
    support20: Number(lo20.toFixed(2)),
    resistance20: Number(hi20.toFixed(2)),
    closePosPct,
    ret1Pct,
    ret5Pct,
    trend,
  };
}

async function fetchUpstoxQuoteForInstrument(instrumentKey, token) {
  if (!instrumentKey || !token) return null;
  try {
    const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(instrumentKey)}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    if (!res.ok) return null;
    const json = await res.json();
    const row = Object.values(json?.data || {})[0];
    if (!row) return null;
    const buyQ = Number(row.total_buy_quantity || 0);
    const sellQ = Number(row.total_sell_quantity || 0);
    const totQ = buyQ + sellQ;
    const ltpVal = Number(row.last_price ?? 0);
    const netChgVal = Number(row.net_change ?? 0);
    const ohlcClose = Number(row.ohlc?.close ?? 0);
    const prevCls = netChgVal !== 0 && ltpVal > 0 ? Number((ltpVal - netChgVal).toFixed(2)) : (ohlcClose && ohlcClose !== ltpVal ? ohlcClose : 0);
    return {
      ltp: ltpVal,
      netChange: netChgVal,
      prevClose: prevCls,
      open: Number(row.ohlc?.open ?? 0),
      high: Number(row.ohlc?.high ?? 0),
      low: Number(row.ohlc?.low ?? 0),
      volume: Number(row.volume ?? 0),
      avgPrice: Number(row.average_price ?? 0),
      oi: Number(row.oi ?? 0),
      buyQty: buyQ,
      sellQty: sellQ,
      buyerPct: totQ > 0 ? Number(((buyQ / totQ) * 100).toFixed(1)) : 50,
    };
  } catch {
    return null;
  }
}

async function fetchOptionChainSnapshot(instrumentKey, spot, token) {
  if (!instrumentKey || !token || !(spot > 0)) return null;
  try {
    const cRes = await fetch(
      `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(instrumentKey)}`,
      { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }
    );
    if (!cRes.ok) return null;
    const cJson = await cRes.json();
    const expiries = [...new Set((cJson?.data || []).map((d) => d.expiry).filter(Boolean))].sort();
    const expiry = expiries[0];
    if (!expiry) return null;

    const ocRes = await fetch(
      `https://api.upstox.com/v2/option/chain?instrument_key=${encodeURIComponent(instrumentKey)}&expiry_date=${encodeURIComponent(expiry)}`,
      { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }
    );
    if (!ocRes.ok) return null;
    const ocJson = await ocRes.json();
    const raw = ocJson?.data || [];
    if (!raw.length) return null;

    const sorted = [...raw].sort((a, b) => Number(a.strike_price) - Number(b.strike_price));
    let atmIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < sorted.length; i++) {
      const diff = Math.abs(Number(sorted[i].strike_price) - spot);
      if (diff < bestDiff) {
        bestDiff = diff;
        atmIdx = i;
      }
    }

    const lo = Math.max(0, atmIdx - 4);
    const hi = Math.min(sorted.length - 1, atmIdx + 4);
    const sliced = sorted.slice(lo, hi + 1).map((item) => {
      const ceMd = item.call_options?.market_data || {};
      const ceGk = item.call_options?.option_greeks || {};
      const peMd = item.put_options?.market_data || {};
      const peGk = item.put_options?.option_greeks || {};
      const ceOi = Number(ceMd.oi || 0);
      const peOi = Number(peMd.oi || 0);
      const ceBid = Number(ceMd.bid_price || 0);
      const ceAsk = Number(ceMd.ask_price || 0);
      const peBid = Number(peMd.bid_price || 0);
      const peAsk = Number(peMd.ask_price || 0);
      return {
        strike: Number(item.strike_price),
        isAtm: Number(item.strike_price) === Number(sorted[atmIdx]?.strike_price),
        pcr: ceOi > 0 ? Number((peOi / ceOi).toFixed(2)) : 0,
        ce_ltp: Number(ceMd.ltp || 0),
        ce_oi: ceOi,
        ce_chg_oi: Number(ceMd.oi || 0) - Number(ceMd.prev_oi || 0),
        ce_vol: Number(ceMd.volume || 0),
        ce_iv: Number(ceGk.iv || 0),
        ce_delta: Number(ceGk.delta || 0),
        ce_theta: Number(ceGk.theta || 0),
        ce_spread_pct: ceAsk > 0 && ceBid > 0 ? Number((((ceAsk - ceBid) / ceAsk) * 100).toFixed(2)) : 0,
        pe_ltp: Number(peMd.ltp || 0),
        pe_oi: peOi,
        pe_chg_oi: Number(peMd.oi || 0) - Number(peMd.prev_oi || 0),
        pe_vol: Number(peMd.volume || 0),
        pe_iv: Number(peGk.iv || 0),
        pe_delta: Number(peGk.delta || 0),
        pe_theta: Number(peGk.theta || 0),
        pe_spread_pct: peAsk > 0 && peBid > 0 ? Number((((peAsk - peBid) / peAsk) * 100).toFixed(2)) : 0,
      };
    });

    let maxCeOi = -1;
    let maxPeOi = -1;
    let resWall = null;
    let supWall = null;
    let totalCe = 0;
    let totalPe = 0;
    let totalCeChg = 0;
    let totalPeChg = 0;

    for (const item of raw) {
      const ceMd = item.call_options?.market_data || {};
      const peMd = item.put_options?.market_data || {};
      const ceOi = Number(ceMd.oi || 0);
      const peOi = Number(peMd.oi || 0);
      totalCe += ceOi;
      totalPe += peOi;
      totalCeChg += ceOi - Number(ceMd.prev_oi || 0);
      totalPeChg += peOi - Number(peMd.prev_oi || 0);
      if (ceOi > maxCeOi) {
        maxCeOi = ceOi;
        resWall = Number(item.strike_price);
      }
      if (peOi > maxPeOi) {
        maxPeOi = peOi;
        supWall = Number(item.strike_price);
      }
    }

    const atmRow = sorted[atmIdx];
    const atmCeLtp = Number(atmRow?.call_options?.market_data?.ltp || 0);
    const atmPeLtp = Number(atmRow?.put_options?.market_data?.ltp || 0);
    const atmCeIv = Number(atmRow?.call_options?.option_greeks?.iv || 0);
    const atmPeIv = Number(atmRow?.put_options?.option_greeks?.iv || 0);
    const atmStraddleRs = atmCeLtp > 0 && atmPeLtp > 0 ? Number((atmCeLtp + atmPeLtp).toFixed(2)) : null;
    const impliedMovePct = atmStraddleRs && spot > 0 ? Number(((atmStraddleRs / spot) * 100).toFixed(2)) : null;
    const ivSkew = atmCeIv > 0 && atmPeIv > 0 ? Number((atmPeIv - atmCeIv).toFixed(2)) : null;

    return {
      expiry,
      atmStrike: Number(sorted[atmIdx]?.strike_price),
      pcr: totalCe > 0 ? Number((totalPe / totalCe).toFixed(2)) : 1.0,
      atmStraddleRs,
      impliedMovePct,
      ivSkew,
      totalCeOiL: Number((totalCe / 100_000).toFixed(2)),
      totalPeOiL: Number((totalPe / 100_000).toFixed(2)),
      peMinusCeChgL: Number(((totalPeChg - totalCeChg) / 100_000).toFixed(2)),
      resistanceWall: resWall,
      supportWall: supWall,
      rows: sliced,
    };
  } catch {
    return null;
  }
}

/**
 * Full multi-source deep market + chart + order-flow + global collector for AI Stock Bot.
 */
export async function collectFullStockResearchData({ question, symbolOverride = null, token = "", macro = {} } = {}) {
  const inst = await resolveInstrumentBySymbol(symbolOverride || question);
  const benchCfg = Object.values(getConfiguredIndexEntries())[0];
  const benchYahoo = benchCfg?.yahooSymbol || "^NSEI";

  const [tf5m, tf15m, tf1d, upstoxQuote, globalCues, benchDaily] = await Promise.all([
    fetchYahooCandles(inst.yahooSymbol, "5m", "5d"),
    fetchYahooCandles(inst.yahooSymbol, "15m", "1mo"),
    fetchYahooCandles(inst.yahooSymbol, "1d", "6mo"),
    fetchUpstoxQuoteForInstrument(inst.instrumentKey, token),
    fetchGlobalMacroCues(false).catch(() => []),
    !inst.isIndex ? fetchYahooCandles(benchYahoo, "1d", "1mo") : Promise.resolve({ candles: [] }),
  ]);

  const spotPrice = Number(
    upstoxQuote?.ltp ||
      tf5m.meta?.regularMarketPrice ||
      tf1d.meta?.regularMarketPrice ||
      tf1d.candles[tf1d.candles.length - 1]?.c ||
      0
  );

  const optionChain = inst.hasOptions && inst.instrumentKey && spotPrice > 0
    ? await fetchOptionChainSnapshot(inst.instrumentKey, spotPrice, token)
    : null;

  const s5m = summarizeTimeframe(tf5m.candles, "5m");
  const s15m = summarizeTimeframe(tf15m.candles, "15m");
  const s1d = summarizeTimeframe(tf1d.candles, "1D");
  const prevDaily = tf1d.candles.length >= 2 ? tf1d.candles[tf1d.candles.length - 2] : null;
  const recentDailyBars = tf1d.candles.slice(-8).reverse().map((b) => ({
    date: b.ts.slice(0, 10),
    o: b.o,
    h: b.h,
    l: b.l,
    c: b.c,
    v: b.v,
    pct: b.o > 0 ? Number((((b.c - b.o) / b.o) * 100).toFixed(2)) : 0,
  }));

  const bench1D = benchDaily.candles.length ? summarizeTimeframe(benchDaily.candles, "BENCH_1D") : null;
  const prevClose = Number(upstoxQuote?.prevClose || prevDaily?.c || s1d.lastClose || spotPrice);
  const dayChg = roundTick(spotPrice - prevClose);
  const dayChgPct = prevClose > 0 ? Number(((dayChg / prevClose) * 100).toFixed(2)) : 0;
  const relativeStrength1D = !inst.isIndex && bench1D?.available ? Number((dayChgPct - (bench1D.ret1Pct || 0)).toFixed(2)) : 0;
  const relativeStrength5D = !inst.isIndex && bench1D?.available && s1d?.available ? Number(((s1d.ret5Pct || 0) - (bench1D.ret5Pct || 0)).toFixed(2)) : 0;
  const mcNews = getCachedMoneycontrolNews();

  return {
    instrument: { ...inst, spotPrice: Number(spotPrice.toFixed(2)), prevClose, dayChg, dayChgPct, relativeStrength1D, relativeStrength5D },
    timeframes: { m5: s5m, m15: s15m, d1: s1d, nifty1D: bench1D },
    recentDailyBars,
    orderFlow: upstoxQuote || {
      ltp: spotPrice,
      prevClose,
      buyQty: 0,
      sellQty: 0,
      buyerPct: 50,
      volume: s1d.barsCount ? tf1d.candles[tf1d.candles.length - 1]?.v || 0 : 0,
      avgPrice: s5m.vwap || spotPrice,
      source: "YAHOO_INTRADAY",
    },
    optionChain,
    macroContext: {
      indiaVix: macro?.indiaVix ?? null,
      vixChangePct: macro?.vixChangePct ?? 0,
      fiiDiiBias: macro?.fiiDiiBias || null,
      fiiDiiNetCr: macro?.fiiDiiTotalNet ?? null,
      mcNewsBias: mcNews?.sentimentBias || null,
      mcNewsScore: mcNews?.newsScore ?? 0,
      giftNifty: (globalCues || []).find((g) => g.key === "GIFT_NIFTY") || macro?.giftNifty || null,
      globalCues: (globalCues || [])
        .filter((g) => g.last != null)
        .map((g) => ({ key: g.key, label: g.label, last: g.last, pChange: g.pChange })),
    },
  };
}
