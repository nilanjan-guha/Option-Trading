import express from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  fetchIntradayCandles,
  getMarketTrendBias,
  analyzeIntradaySignal,
  enrichOptionChainWithFlow,
  loadStrategyConfig,
  precomputeIndicators,
  roundTick,
} from "./strategy.js";
import { analyzeConstituentsForIndex, resolveIndexConstituents } from "./constituents.js";
import { learnerState, loadLearnedPatterns, recordLiveTradeMemory, runDeepLearningCycle, startAutonomousLoop } from "./learner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getUpstoxToken() {
  if (process.env.UPSTOX_ACCESS_TOKEN) return process.env.UPSTOX_ACCESS_TOKEN;
  try {
    const envPath = path.resolve(__dirname, "..", ".env");
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*UPSTOX_ACCESS_TOKEN\s*=\s*(.+)\s*$/);
      if (m) return m[1].trim().replace(/^["']|["']$/g, "");
    }
  } catch {
    // ignore
  }
  return "";
}
const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.PORT || 5002);
const NSE_MCP_ENTRY = path.resolve(__dirname, "..", "nse-mcp", "dist", "index.js");

let mcpClient = null;

async function getMcpClient() {
  if (mcpClient) return mcpClient;
  const transport = new StdioClientTransport({
    command: "node",
    args: [NSE_MCP_ENTRY],
  });
  const client = new Client({ name: "nse-dashboard", version: "1.0.0" });
  await client.connect(transport);
  mcpClient = client;
  return mcpClient;
}

async function callNseTool(name, args = {}) {
  const client = await getMcpClient();
  const res = await client.callTool({ name, arguments: args });
  const text = res?.content?.[0]?.text;
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

app.get("/api/market-status", async (_req, res) => {
  try {
    const data = await callNseTool("get_market_status");
    res.json({ success: true, data, timestamp: new Date().toLocaleTimeString("en-IN") });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

async function fetchYahooIndex(yahooSym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=1d&range=2d`;
  const r = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
  });
  if (!r.ok) return null;
  const json = await r.json();
  const meta = json?.chart?.result?.[0]?.meta;
  if (!meta) return null;
  const last = Number(meta.regularMarketPrice ?? 0);
  const prev = Number(meta.chartPreviousClose ?? meta.previousClose ?? last);
  const change = last - prev;
  const pChange = prev > 0 ? (change / prev) * 100 : 0;
  return { last, change, pChange };
}

function getPairs() {
  return loadStrategyConfig().pairs || [];
}

function getPair(symbol) {
  const sym = String(symbol || "").toUpperCase().trim();
  const pairs = getPairs();
  return pairs.find((p) => p.symbol === sym) || pairs[0];
}

app.get("/api/config", (_req, res) => {
  res.json({ success: true, config: loadStrategyConfig() });
});

const MACRO_INSTRUMENTS = {
  VIX: "NSE_INDEX|India VIX",
};

let _macroCache = { ts: 0, indices: {}, vix: null, vixChgPct: 0, heavyweights: [], constituents: {} };

async function fetchUpstoxLiveQuotes(pairs, token, extraKeys = []) {
  if (!token || !pairs.length) return {};
  const extraList = extraKeys.filter(Boolean);
  const extraSig = extraList.join(",");
  if (Date.now() - _macroCache.ts < 1200 && Object.keys(_macroCache.indices).length && _macroCache.extraSig === extraSig) {
    return _macroCache.indices;
  }

  const constData = await resolveIndexConstituents(pairs).catch(() => ({ bySymbol: {}, allKeys: [] }));
  const idxKeys = pairs.map((p) => p.instrument_key).filter(Boolean);
  const allKeyArr = [...new Set([...idxKeys, ...Object.values(MACRO_INSTRUMENTS), ...(constData.allKeys || []), ...extraList])];
  if (!allKeyArr.length) return {};

  try {
    const chunks = [];
    for (let i = 0; i < allKeyArr.length; i += 95) {
      chunks.push(allKeyArr.slice(i, i + 95));
    }

    const chunkResults = await Promise.all(
      chunks.map(async (chunk) => {
        const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(chunk.join(","))}`;
        const r = await fetch(url, {
          headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        });
        if (!r.ok) return {};
        return (await r.json())?.data || {};
      })
    );

    const out = { ..._macroCache.indices };
    let vix = _macroCache.vix;
    let vixChgPct = _macroCache.vixChgPct;

    for (const data of chunkResults) {
      for (const val of Object.values(data)) {
        if (!val?.instrument_token) continue;
        const last = Number(val.last_price ?? 0);
        const change = val.net_change != null ? Number(val.net_change) : (last - Number(val.ohlc?.close || last));
        const prev = last - change;
        const pChange = prev > 0 ? (change / prev) * 100 : 0;
        const parsed = {
          last,
          change,
          pChange,
          open: Number(val.ohlc?.open ?? last),
          high: Number(val.ohlc?.high ?? last),
          low: Number(val.ohlc?.low ?? last),
          avgPrice: Number(val.average_price ?? last),
          volume: Number(val.volume ?? 0),
          tbq: Number(val.total_buy_quantity ?? 0),
          tsq: Number(val.total_sell_quantity ?? 0),
        };
        out[val.instrument_token] = parsed;

        if (val.instrument_token === MACRO_INSTRUMENTS.VIX) {
          vix = last;
          vixChgPct = Number(pChange.toFixed(2));
        }
      }
    }

    const constituents = {};
    for (const p of pairs) {
      const stockList = constData.bySymbol?.[p.symbol] || [];
      constituents[p.symbol] = analyzeConstituentsForIndex(p.symbol, stockList, out, out[p.instrument_key]);
    }
    const primarySym = pairs[0]?.symbol;
    const dynamicHeavyweights = constituents[primarySym]?.topHeavyweights || [];

    _macroCache = {
      ts: Date.now(),
      extraSig,
      indices: out,
      vix,
      vixChgPct,
      heavyweights: dynamicHeavyweights,
      constituents,
    };
    return out;
  } catch {
    return _macroCache.indices || {};
  }
}

function getMacroContext() {
  let fiiDiiBias = null;
  try {
    const localLatest = path.resolve(__dirname, "..", "fii-dii-activity-api", "data", "latest.json");
    if (fs.existsSync(localLatest)) {
      const d = JSON.parse(fs.readFileSync(localLatest, "utf8"));
      const net = Number(d?.equity?.fii_net ?? 0) + Number(d?.equity?.dii_net ?? 0);
      fiiDiiBias = net >= 0 ? "BULLISH" : "BEARISH";
    }
  } catch {
    // ignore
  }
  return {
    indiaVix: _macroCache.vix,
    vixChangePct: _macroCache.vixChgPct,
    heavyweights: _macroCache.heavyweights,
    constituents: _macroCache.constituents,
    fiiDiiBias,
  };
}

app.get("/api/indices", async (_req, res) => {
  try {
    const pairs = getPairs();
    const token = getUpstoxToken();
    const upstoxQuotes = await fetchUpstoxLiveQuotes(pairs, token);
    const list = await Promise.all(
      pairs.map(async (p) => {
        const uq = upstoxQuotes[p.instrument_key];
        const idx = uq || (await fetchYahooIndex(p.yahoo_symbol || `^${p.symbol}`));
        return {
          symbol: p.symbol,
          name: p.name || p.symbol,
          exchange: p.exchange || "NSE",
          ...(idx || { last: null, change: 0, pChange: 0 }),
        };
      })
    );
    res.json({ success: true, data: list, timestamp: new Date().toLocaleTimeString("en-IN") });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const _expiryCache = {};

async function getNearestExpiry(instrumentKey, token) {
  const cached = _expiryCache[instrumentKey];
  if (cached && Date.now() - cached.ts < 3600_000) return cached.expiry;
  const url = `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(instrumentKey)}`;
  const r = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!r.ok) return null;
  const json = await r.json();
  const expiries = [...new Set((json?.data || []).map((c) => c.expiry).filter(Boolean))].sort();
  const expiry = expiries[0] || null;
  if (expiry) _expiryCache[instrumentKey] = { expiry, ts: Date.now() };
  return expiry;
}

const _ocCache = {};
const _optCandlesBySymbol = {};
const _buyerRadarBySymbol = {};
const _indexCandlesBySymbol = {};
const _trendBiasBySymbol = {};

function enrichOcDataWithLiveFlow(symbol, ocData, liveQuotes = {}) {
  if (!ocData?.rows?.length) return ocData;
  const rowsWithLtp = ocData.rows.map((r) => {
    const ceQ = r.ce_instrument_key ? liveQuotes[r.ce_instrument_key] : null;
    const peQ = r.pe_instrument_key ? liveQuotes[r.pe_instrument_key] : null;
    return {
      ...r,
      ce_ltp: ceQ?.last ?? r.ce_ltp,
      pe_ltp: peQ?.last ?? r.pe_ltp,
    };
  });
  const trendBias = ocData.trendBias || _trendBiasBySymbol[symbol] || "NEUTRAL";
  const flow = enrichOptionChainWithFlow(symbol, rowsWithLtp, _optCandlesBySymbol[symbol] || {}, loadStrategyConfig(), trendBias, ocData.atm);
  _buyerRadarBySymbol[symbol] = flow.radar;
  return { ...ocData, trendBias, rows: flow.rows };
}

async function fetchOptionChainData(pair, token) {
  const symbol = pair.symbol;
  const step = pair.step || 50;
  const cached = _ocCache[symbol];
  if (cached && Date.now() - cached.ts < 1000) return cached.data;

  const uq = await fetchUpstoxLiveQuotes([pair], token);
  const idx = uq[pair.instrument_key] || (await fetchYahooIndex(pair.yahoo_symbol || "^NSEI"));
  const spot = idx?.last || 0;
  const atm = spot ? Math.round(spot / step) * step : 0;
  // 7 strikes centered dynamically on live CMP/ATM: 3 below ATM (PE OTM) + ATM + 3 above ATM (CE OTM)
  const strikes = atm ? [-3, -2, -1, 0, 1, 2, 3].map((k) => atm + k * step) : [];
  const trendBias = getMarketTrendBias(_indexCandlesBySymbol[symbol] || [], idx, _macroCache.constituents?.[symbol]);
  _trendBiasBySymbol[symbol] = trendBias;

  const instrumentKey = pair.instrument_key;
  let expiry = "--";
  let rows = [];
  let note = "";

  if (token && instrumentKey) {
    try {
      const nearest = await getNearestExpiry(instrumentKey, token);
      if (nearest) {
        expiry = nearest;
        const ocUrl = `https://api.upstox.com/v2/option/chain?instrument_key=${encodeURIComponent(instrumentKey)}&expiry_date=${encodeURIComponent(nearest)}`;
        const ocRes = await fetch(ocUrl, {
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        });
        if (ocRes.ok) {
          const ocJson = await ocRes.json();
          const byStrike = new Map();
          for (const item of ocJson?.data || []) {
            byStrike.set(Number(item.strike_price), item);
          }
          const targetStrikes = strikes.length
            ? strikes
            : [...byStrike.keys()].sort((a, b) => a - b).slice(0, 7);
          rows = targetStrikes.map((st) => {
            const item = byStrike.get(st) || {};
            const ceMd = item.call_options?.market_data || {};
            const ceGk = item.call_options?.option_greeks || {};
            const peMd = item.put_options?.market_data || {};
            const peGk = item.put_options?.option_greeks || {};
            const ceOi = Number(ceMd.oi ?? 0);
            const peOi = Number(peMd.oi ?? 0);
            return {
              strike: st,
              tag: st < atm ? "ITM" : st === atm ? "ATM" : "OTM",
              ce_tag: st < atm ? "ITM" : st === atm ? "ATM" : "OTM",
              pe_tag: st > atm ? "ITM" : st === atm ? "ATM" : "OTM",
              ce_instrument_key: item.call_options?.instrument_key || null,
              ce_ltp: ceMd.ltp ?? null,
              ce_oi: ceOi,
              ce_chg_oi: ceMd.prev_oi != null ? ceOi - Number(ceMd.prev_oi) : 0,
              ce_vol: Number(ceMd.volume ?? 0),
              ce_iv: ceGk.iv ?? null,
              ce_delta: ceGk.delta ?? null,
              ce_theta: ceGk.theta ?? null,
              ce_bid: ceMd.bid_price ?? null,
              ce_ask: ceMd.ask_price ?? null,
              pe_instrument_key: item.put_options?.instrument_key || null,
              pe_ltp: peMd.ltp ?? null,
              pe_oi: peOi,
              pe_chg_oi: peMd.prev_oi != null ? peOi - Number(peMd.prev_oi) : 0,
              pe_vol: Number(peMd.volume ?? 0),
              pe_iv: peGk.iv ?? null,
              pe_delta: peGk.delta ?? null,
              pe_theta: peGk.theta ?? null,
              pe_bid: peMd.bid_price ?? null,
              pe_ask: peMd.ask_price ?? null,
              pcr: ceOi > 0 ? Number((peOi / ceOi).toFixed(2)) : null,
            };
          });
        } else {
          note = `Upstox API error: HTTP ${ocRes.status}`;
        }
      } else {
        note = "Could not fetch nearest expiry from Upstox.";
      }
    } catch (e) {
      note = `Upstox error: ${e.message}`;
    }
  } else {
    note = "UPSTOX_ACCESS_TOKEN missing in .env";
  }

  if (!rows.length) {
    rows = strikes.map((st) => ({
      strike: st,
      tag: st < atm ? "ITM" : st === atm ? "ATM" : "OTM",
      ce_tag: st < atm ? "ITM" : st === atm ? "ATM" : "OTM",
      pe_tag: st > atm ? "ITM" : st === atm ? "ATM" : "OTM",
      ce_instrument_key: null,
      ce_ltp: null,
      ce_oi: null,
      ce_chg_oi: null,
      ce_vol: null,
      ce_iv: null,
      ce_delta: null,
      ce_theta: null,
      ce_bid: null,
      ce_ask: null,
      pe_instrument_key: null,
      pe_ltp: null,
      pe_oi: null,
      pe_chg_oi: null,
      pe_vol: null,
      pe_iv: null,
      pe_delta: null,
      pe_theta: null,
      pe_bid: null,
      pe_ask: null,
      pcr: null,
    }));
  }

  const rawData = { success: true, symbol, spot, atm, expiry, trendBias, rows, note };
  const data = enrichOcDataWithLiveFlow(symbol, rawData);
  _ocCache[symbol] = { ts: Date.now(), data };
  return data;
}

app.get("/api/option-chain", async (req, res) => {
  const pair = getPair(req.query.symbol);
  try {
    const token = getUpstoxToken();
    const data = await fetchOptionChainData(pair, token);
    res.json(data);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/fii-dii", async (_req, res) => {
  try {
    let d = null;
    const localLatest = path.resolve(__dirname, "..", "fii-dii-activity-api", "data", "latest.json");
    if (fs.existsSync(localLatest)) {
      d = JSON.parse(fs.readFileSync(localLatest, "utf8"));
    } else {
      const r = await fetch("https://chirag127.github.io/fii-dii-activity-api/data/latest.json");
      if (r.ok) d = await r.json();
    }
    if (d) {
      const eq = d?.equity || {};
      const fiiNet = Number(eq.fii_net ?? 0);
      const diiNet = Number(eq.dii_net ?? 0);
      const totalNet = Number((fiiNet + diiNet).toFixed(2));
      const bias = totalNet >= 0 ? "BULLISH" : "BEARISH";
      const rows = [
        { category: `FII (${d.date || "Latest"})`, buyValue: eq.fii_buy, sellValue: eq.fii_sell, netValue: fiiNet },
        { category: `DII (${d.date || "Latest"})`, buyValue: eq.dii_buy, sellValue: eq.dii_sell, netValue: diiNet },
      ];
      return res.json({ success: true, rows, bias, totalNet, date: d.date });
    }
    res.json({ success: true, rows: [], bias: null, totalNet: 0 });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/gainers", async (_req, res) => {
  try {
    const data = await callNseTool("get_top_gainers", { index: "NIFTY 50", limit: 5 });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/losers", async (_req, res) => {
  try {
    const data = await callNseTool("get_top_losers", { index: "NIFTY 50", limit: 5 });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/quote", async (req, res) => {
  try {
    const symbol = String(req.query.symbol || "").toUpperCase().trim();
    if (!symbol) return res.status(400).json({ success: false, error: "symbol query param required" });
    const data = await callNseTool("get_quote", { symbol });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/constituents", async (req, res) => {
  try {
    const pairs = getPairs();
    const token = getUpstoxToken();
    await fetchUpstoxLiveQuotes(pairs, token);
    const sym = String(req.query.symbol || "").toUpperCase().trim();
    if (sym && _macroCache.constituents?.[sym]) {
      return res.json({ success: true, symbol: sym, data: _macroCache.constituents[sym] });
    }
    res.json({ success: true, data: _macroCache.constituents || {} });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const _activeTrades = {};
const _pendingPlans = {};
let _todayTradeDate = "";
let _todayTrades = [];
let _lastTradeClosedAt = 0;
let _lastPlanMessage = "";

function getIstDateStr() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function getTodayTradesList() {
  const today = getIstDateStr();
  if (_todayTradeDate !== today) {
    _todayTradeDate = today;
    _todayTrades = [];
  }
  return _todayTrades;
}

function createActiveTradeFromSignal(symbol, lotSize, entryPrice, meta, cfg) {
  const entry = roundTick(entryPrice);
  const rawRisk = meta.risk || Math.max(roundTick(entry * 0.04), 1);
  const sl = meta.sl && meta.sl < entry ? roundTick(meta.sl) : roundTick(entry - rawRisk);
  const risk = Math.max(entry - sl, 0.5);
  const rr = meta.tier === 2 ? Math.min(cfg.rrTarget || 3.5, 3.0) : cfg.rrTarget || 3.5;
  const newTrade = {
    id: `${symbol}_${Date.now()}`,
    status: "OPEN",
    symbol,
    lotSize,
    contract: meta.contract || `${symbol} ${meta.strike} ${meta.option_type}`,
    strike: meta.strike,
    option_type: meta.option_type,
    instrument_key: meta.instrument_key || meta.option_instrument_key || null,
    regime: meta.regime || "RANGE",
    setup: meta.setup,
    entryMode: meta.entryMode || "CMP",
    optSupport: meta.optSupport ?? null,
    optResistance: meta.optResistance ?? null,
    entry,
    peakPrice: entry,
    risk: Number(risk.toFixed(2)),
    optAtr: meta.optAtr ?? Number(rawRisk.toFixed(2)),
    optEma20: meta.optEma20 ?? entry,
    currentLtp: entry,
    sl,
    tp1: roundTick(entry + risk * rr),
    tp2: roundTick(entry + risk * (rr + 0.5)),
    tp3: roundTick(entry + risk * (rr + 1.0)),
    pnl: 0,
    lotPnl: 0,
    pnlPct: 0,
    trailNote: meta.entryNote || `ATR SL (${cfg.slAtrMult || 1.5}xATR · BE@${cfg.beTriggerR}R)`,
    orderFlow: "SCANNING ORDER FLOW...",
    alert: null,
    entryTs: Date.now(),
    entryTime: new Date().toLocaleTimeString("en-IN"),
  };
  _activeTrades[symbol] = newTrade;
  for (const k of Object.keys(_pendingPlans)) delete _pendingPlans[k];
  _lastPlanMessage = "";
  return newTrade;
}

function evaluatePendingPlanTick(plan, currLtp, optCandlesByKey = {}) {
  if (!plan || !currLtp || Number(currLtp) <= 0) return null;
  const curr = Number(currLtp);
  plan.currentLtp = curr;
  const cfg = loadStrategyConfig();
  const pair = getPair(plan.symbol);
  const lotSize = pair?.lotSize || plan.lotSize || 1;

  if (Date.now() > plan.expiresAt) {
    _lastPlanMessage = `Expired pending pullback for ${plan.contract} (CMP ₹${curr} did not retest ₹${plan.entryZoneLow}–₹${plan.entryZoneHigh})`;
    delete _pendingPlans[plan.symbol];
    return null;
  }
  if (curr <= plan.sl) {
    _lastPlanMessage = `Cancelled pending plan ${plan.contract}: Option broke support ₹${plan.sl} before bounce`;
    delete _pendingPlans[plan.symbol];
    return null;
  }

  // Check real option candle buyer pressure before auto-filling pullback limit
  const optList = optCandlesByKey[`${plan.strike}|${plan.option_type}`] || [];
  let buyerPct = plan.buyerPct ?? 50;
  if (optList.length >= 2) {
    const last = optList[optList.length - 1];
    const sp = Math.max(last.h - last.l, 0.05);
    buyerPct = Math.round(Math.max(0, Math.min(1, 0.5 + ((last.c - (last.h + last.l) * 0.5) / sp) * 0.5)) * 100);
    plan.buyerPct = buyerPct;
  }

  if (curr <= plan.entryZoneHigh && curr > plan.sl && buyerPct >= 38) {
    return createActiveTradeFromSignal(
      plan.symbol,
      lotSize,
      curr,
      {
        ...plan,
        entryNote: `AUTO-FILLED PULLBACK ZONE (₹${plan.entryZoneLow}–₹${plan.entryZoneHigh})`,
      },
      cfg
    );
  }
  return null;
}

function closeActiveTrade(existing, exitPrice, status, alertMsg) {
  const lotSize = existing.lotSize || 1;
  const unitPnl = Number((exitPrice - existing.entry).toFixed(2));
  const lotPnl = Number((unitPnl * lotSize).toFixed(2));
  const pnlPct = Number(((unitPnl / existing.entry) * 100).toFixed(1));
  existing.status = status;
  existing.exitPrice = exitPrice;
  existing.currentLtp = exitPrice;
  existing.pnl = unitPnl;
  existing.lotPnl = lotPnl;
  existing.pnlPct = pnlPct;
  existing.alert = alertMsg;
  existing.exitTime = new Date().toLocaleTimeString("en-IN");
  _lastTradeClosedAt = Date.now();

  const list = getTodayTradesList();
  if (!list.some((t) => t.id === existing.id)) {
    list.unshift({ ...existing });
  }
  recordLiveTradeMemory({ ...existing });
}

function updateActiveTrade(symbol, trade, ocRows, optCandlesByKey = {}) {
  const existing = _activeTrades[symbol];
  const cfg = loadStrategyConfig();
  const pair = getPair(symbol);
  const lotSize = pair?.lotSize || 1;
  const todayList = getTodayTradesList();

  if (existing && existing.status === "OPEN") {
    const row = ocRows.find((r) => Number(r.strike) === Number(existing.strike));
    const liveLtp = existing.option_type === "CE" ? row?.ce_ltp : row?.pe_ltp;
    if (liveLtp != null && Number(liveLtp) > 0) {
      const curr = Number(liveLtp);
      const risk = existing.risk || Math.max(existing.entry * 0.04, 1);
      existing.currentLtp = curr;
      existing.pnl = Number((curr - existing.entry).toFixed(2));
      existing.lotPnl = Number((existing.pnl * lotSize).toFixed(2));
      existing.pnlPct = Number(((existing.pnl / existing.entry) * 100).toFixed(1));
      existing.peakPrice = Math.max(existing.peakPrice || existing.entry, curr);

      let optAtr = existing.optAtr || risk / (cfg.slAtrMult || 1.5);
      let optEma20 = existing.optEma20 || curr;
      let buyerPct = 50;
      let optVwap = curr;
      const optList = optCandlesByKey[`${existing.strike}|${existing.option_type}`] || [];

      if (optList.length >= 14) {
        const optInd = precomputeIndicators(optList);
        const oi = optList.length - 1;
        optAtr = optInd.atr14[oi] || optAtr;
        optEma20 = optInd.ema20[oi] || optEma20;
        optVwap = optInd.vwapArr[oi] || curr;
        existing.optAtr = Number(optAtr.toFixed(2));
        existing.optEma20 = Number(optEma20.toFixed(2));

        const lastOpt = optList[oi];
        const sp = Math.max(lastOpt.h - lastOpt.l, 0.05);
        const bRatio = Math.max(0, Math.min(1, 0.5 + ((lastOpt.c - (lastOpt.h + lastOpt.l) * 0.5) / sp) * 0.5));
        buyerPct = Math.round(bRatio * 100);
        const sPct = 100 - buyerPct;
        const flowTag = buyerPct >= 60 ? "BUYERS IN CONTROL" : buyerPct <= 40 ? "SELLERS / REJECTION" : "BALANCED";
        existing.orderFlow = `${buyerPct}% Buyers / ${sPct}% Sellers (${flowTag})`;
      }

      const trailAtrMult = cfg.trailAtrMult ?? 0.5;
      const rMultiple = (curr - existing.entry) / risk;
      const peakR = (existing.peakPrice - existing.entry) / risk;
      const minsInTrade = (Date.now() - (existing.entryTs || Date.now())) / 60_000;

      if (curr >= existing.tp2 && existing.sl < existing.tp1) {
        existing.sl = Number(existing.tp1.toFixed(2));
        existing.trailNote = `TP2 Reached · Locked TP1`;
      } else if (curr >= existing.tp1 && existing.sl < existing.entry + risk * 2.0) {
        existing.sl = Number(Math.max(existing.sl, existing.entry + risk * 2.0).toFixed(2));
        existing.trailNote = `TP1 Reached · Locked +2.0R`;
      } else if (rMultiple >= (cfg.trailStepR || 2.0)) {
        const dynTrail = Math.max(existing.entry + risk, optEma20 - optAtr * trailAtrMult);
        if (dynTrail > existing.sl) {
          existing.sl = Number(dynTrail.toFixed(2));
          existing.trailNote = `EMA20 Trail SL (${trailAtrMult}xATR)`;
        }
      } else if (rMultiple >= (cfg.beTriggerR || 1.4) && existing.sl < existing.entry + risk * (cfg.beLockR ?? 0.25)) {
        existing.sl = Number((existing.entry + risk * (cfg.beLockR ?? 0.25)).toFixed(2));
        existing.trailNote = `Trailed SL to BE+ (@${cfg.beTriggerR}R)`;
      }

      const istParts = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour12: false }).split(":");
      const hhmm = Number(`${istParts[0]}${istParts[1]}`);

      if (hhmm >= 1520 && hhmm <= 1530) {
        closeActiveTrade(existing, curr, "CLOSED_EOD", `EXIT AT ₹${curr} (EOD SQUARE-OFF · ${existing.lotPnl >= 0 ? "+" : ""}₹${existing.lotPnl})`);
      } else if (curr <= existing.sl) {
        closeActiveTrade(existing, curr, "CLOSED_SL", `EXIT AT ₹${curr} (SL HIT · ${existing.lotPnl >= 0 ? "+" : ""}₹${existing.lotPnl})`);
      } else if (curr >= existing.tp3) {
        closeActiveTrade(existing, curr, "CLOSED_TP", `EXIT AT ₹${curr} (TARGET TP3 · +₹${existing.lotPnl})`);
      } else if (peakR >= 1.2 && rMultiple > 0.3 && buyerPct <= 35 && curr < optEma20) {
        // Profit reached +1.2R+ and sellers are rejecting/dumping premium
        closeActiveTrade(existing, curr, "CLOSED_PROFIT_REJECT", `EXIT AT ₹${curr} (SELLERS REJECTING · BOOK +₹${existing.lotPnl})`);
      } else if (minsInTrade >= 30 && peakR < 0.5 && curr <= optVwap && buyerPct <= 42) {
        // Sideways / dead option decay after 30+ mins with no upward momentum
        closeActiveTrade(existing, curr, "CLOSED_SIDEWAYS", `EXIT AT ₹${curr} (SIDEWAYS / NO MOMENTUM · ${existing.lotPnl >= 0 ? "+" : ""}₹${existing.lotPnl})`);
      } else if (trade.has_trade && trade.option_type !== existing.option_type && Number(trade.score || 0) >= 10) {
        closeActiveTrade(existing, curr, "REVERSAL_ALERT", `EXIT AT ₹${curr} · STRONG REVERSAL (${trade.score}/19): BUY ${trade.symbol} ${trade.strike} ${trade.option_type}`);
      }
    }
    return existing;
  }

  // Max 5 trades per day across all indices, AND strictly ONE open global trade at a time (+ 3 min cooldown)
  const anyOtherOpen = Object.values(_activeTrades).some((t) => t && t.status === "OPEN" && t.symbol !== symbol);
  if (todayList.length >= 5 || anyOtherOpen || Date.now() - _lastTradeClosedAt < 180_000) {
    delete _pendingPlans[symbol];
    return existing || null;
  }

  // Evaluate existing pending pullback/retest plan for this symbol first
  const pending = _pendingPlans[symbol];
  if (pending) {
    const row = ocRows.find((r) => Number(r.strike) === Number(pending.strike));
    const livePendLtp = pending.option_type === "CE" ? row?.ce_ltp : row?.pe_ltp;
    if (livePendLtp != null && Number(livePendLtp) > 0) {
      const triggered = evaluatePendingPlanTick(pending, livePendLtp, optCandlesByKey);
      if (triggered) return triggered;
    }
  }

  if (trade.has_trade && trade.entry > 0) {
    const isWaitPlan = trade.entryMode === "WAIT_PULLBACK" || trade.entryMode === "WAIT_RETEST";
    const livePx = Number(trade.liveLtp || trade.entry);
    const alreadyInZone = livePx <= (trade.entryZoneHigh || trade.entry) && livePx > (trade.sl || 0);

    if (isWaitPlan && !alreadyInZone) {
      const existingPlan = _pendingPlans[symbol];
      if (!existingPlan || existingPlan.strike !== trade.strike || existingPlan.option_type !== trade.option_type) {
        _pendingPlans[symbol] = {
          id: `PLAN_${symbol}_${Date.now()}`,
          status: "PENDING_ENTRY",
          symbol,
          lotSize,
          contract: `${symbol} ${trade.strike} ${trade.option_type}`,
          strike: trade.strike,
          option_type: trade.option_type,
          instrument_key: trade.option_instrument_key || null,
          regime: trade.regime || "RANGE",
          tier: trade.tier,
          setup: trade.setup,
          entryMode: trade.entryMode,
          currentLtp: livePx,
          plannedEntry: trade.entry,
          entryZoneLow: trade.entryZoneLow,
          entryZoneHigh: trade.entryZoneHigh,
          optSupport: trade.optSupport,
          optResistance: trade.optResistance,
          flippedSupport: trade.flippedSupport,
          buyerPct: trade.buyerPct,
          volRatio: trade.volRatio,
          structureNote: trade.structureNote,
          risk: trade.risk,
          optAtr: trade.optAtr,
          optEma20: trade.optEma20,
          sl: trade.sl,
          tp1: trade.tp1,
          tp2: trade.tp2,
          tp3: trade.tp3,
          score: trade.score,
          stages: trade.stages,
          reason: trade.reason,
          createdAt: Date.now(),
          expiresAt: Date.now() + 15 * 60_000,
        };
      } else {
        existingPlan.currentLtp = livePx;
        existingPlan.buyerPct = trade.buyerPct;
        existingPlan.volRatio = trade.volRatio;
      }
      return existing || null;
    }

    return createActiveTradeFromSignal(symbol, lotSize, livePx, trade, cfg);
  }

  return existing || null;
}

async function fetchLiveCandles(pair, interval = "5") {
  const token = getUpstoxToken();
  const instKey = pair.instrument_key;
  if (token && instKey) {
    try {
      const toDate = new Date().toISOString().slice(0, 10);
      const fromDate = new Date(Date.now() - 6 * 86400_000).toISOString().slice(0, 10);
      const [histRes, intraRes] = await Promise.all([
        fetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(instKey)}/minutes/${interval}/${toDate}/${fromDate}`, {
          headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        }).catch(() => null),
        fetch(`https://api.upstox.com/v3/historical-candle/intraday/${encodeURIComponent(instKey)}/minutes/${interval}`, {
          headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        }).catch(() => null),
      ]);
      const histRaw = histRes?.ok ? (await histRes.json())?.data?.candles || [] : [];
      const intraRaw = intraRes?.ok ? (await intraRes.json())?.data?.candles || [] : [];
      const combined = [...histRaw.slice().reverse(), ...intraRaw.slice().reverse()];
      if (combined.length >= 20) {
        const seen = new Set();
        const out = [];
        for (const c of combined) {
          if (seen.has(c[0])) continue;
          seen.add(c[0]);
          out.push({ ts: c[0], o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5] ?? 0) });
        }
        if (interval === "5" && out.length >= 20) {
          _indexCandlesBySymbol[pair.symbol] = out;
          _trendBiasBySymbol[pair.symbol] = getMarketTrendBias(out);
        }
        return out;
      }
    } catch {
      // fallback to Yahoo
    }
  }
  const yf = interval === "5" ? await fetchIntradayCandles(pair.yahoo_symbol || "^NSEI") : [];
  if (interval === "5" && yf.length >= 20) {
    _indexCandlesBySymbol[pair.symbol] = yf;
    _trendBiasBySymbol[pair.symbol] = getMarketTrendBias(yf);
  }
  return yf;
}

const _optLiveCache = {};
async function fetchLiveOptionCandlesForSymbol(pair, ocRows, extraStrike = null, trendBias = "NEUTRAL") {
  const token = getUpstoxToken();
  if (!token || !ocRows.length) return {};
  const atmRow = ocRows.find((r) => r.tag === "ATM" || r.ce_tag === "ATM" || r.pe_tag === "ATM") || ocRows[Math.floor(ocRows.length / 2)];
  const atm = atmRow?.strike;
  if (!atm) return {};
  const bias = String(trendBias || _trendBiasBySymbol[pair.symbol] || "NEUTRAL").toUpperCase();
  const step = pair.step || 50;
  const cacheKey = `${pair.symbol}|${atm}|${bias}|${extraStrike || ""}`;
  if (_optLiveCache[cacheKey] && Date.now() - _optLiveCache[cacheKey].ts < 60_000) {
    return _optLiveCache[cacheKey].data;
  }
  try {
    const r = await fetch(`https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(pair.instrument_key)}`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return {};
    const all = (await r.json())?.data || [];
    const expiries = [...new Set(all.map((c) => c.expiry).filter(Boolean))].sort();
    const nearest = expiries[0];
    // Fetch ONLY ATM + 3 OTM option candles on the active market direction (plus any open/pending strike)
    const target = all.filter((c) => {
      if (c.expiry !== nearest) return false;
      const st = Number(c.strike_price);
      if (extraStrike && st === Number(extraStrike)) return true;
      if (c.instrument_type === "CE" && (bias === "BULLISH" || bias === "NEUTRAL")) {
        return st >= atm && st <= atm + 3 * step;
      }
      if (c.instrument_type === "PE" && (bias === "BEARISH" || bias === "NEUTRAL")) {
        return st <= atm && st >= atm - 3 * step;
      }
      return false;
    });
    const toDate = new Date().toISOString().slice(0, 10);
    const fromDate = new Date(Date.now() - 5 * 86400_000).toISOString().slice(0, 10);
    const map = {};
    const list = target.slice(0, 10);
    for (let b = 0; b < list.length; b += 4) {
      const batch = list.slice(b, b + 4);
      await Promise.all(
        batch.map(async (c) => {
          const k = `${Number(c.strike_price)}|${c.instrument_type}`;
          const [histRes, intraRes] = await Promise.all([
            fetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(c.instrument_key)}/minutes/5/${toDate}/${fromDate}`, {
              headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
            }).catch(() => null),
            fetch(`https://api.upstox.com/v3/historical-candle/intraday/${encodeURIComponent(c.instrument_key)}/minutes/5`, {
              headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
            }).catch(() => null),
          ]);
          const histRaw = histRes?.ok ? (await histRes.json())?.data?.candles || [] : [];
          const intraRaw = intraRes?.ok ? (await intraRes.json())?.data?.candles || [] : [];
          const combined = [...histRaw.slice().reverse(), ...intraRaw.slice().reverse()];
          if (combined.length) {
            const seen = new Set();
            const out = [];
            for (const x of combined) {
              if (seen.has(x[0])) continue;
              seen.add(x[0]);
              out.push({ ts: x[0], o: Number(x[1]), h: Number(x[2]), l: Number(x[3]), c: Number(x[4]), v: Number(x[5] ?? 0) });
            }
            map[k] = out;
          }
        })
      );
    }
    _optLiveCache[cacheKey] = { ts: Date.now(), data: map };
    return map;
  } catch {
    return {};
  }
}

app.get("/api/signal", async (req, res) => {
  const pair = getPair(req.query.symbol);
  try {
    const token = getUpstoxToken();
    const [candles, htfCandles, ocRes] = await Promise.all([
      fetchLiveCandles(pair, "5"),
      fetchLiveCandles(pair, "15"),
      fetchOptionChainData(pair, token),
    ]);
    const rows = ocRes?.rows || [];
    const macro = getMacroContext();
    const trendBias = getMarketTrendBias(candles, null, macro.constituents?.[pair.symbol]) || ocRes?.trendBias || "NEUTRAL";
    _trendBiasBySymbol[pair.symbol] = trendBias;
    ocRes.trendBias = trendBias;
    const specialStrike = _activeTrades[pair.symbol]?.status === "OPEN"
      ? _activeTrades[pair.symbol].strike
      : _pendingPlans[pair.symbol]?.strike || null;
    const optCandlesByKey = await fetchLiveOptionCandlesForSymbol(pair, rows, specialStrike, trendBias);
    _optCandlesBySymbol[pair.symbol] = optCandlesByKey;
    const enrichedOc = enrichOcDataWithLiveFlow(pair.symbol, ocRes);
    const trade = analyzeIntradaySignal(pair.symbol, candles, enrichedOc.rows, htfCandles, optCandlesByKey, macro);
    const activeTrade = updateActiveTrade(pair.symbol, trade, enrichedOc.rows, optCandlesByKey);
    res.json({ success: true, trade, activeTrade, trendBias, pendingPlan: _pendingPlans[pair.symbol] || null, timestamp: new Date().toLocaleTimeString("en-IN") });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const _scannerState = { lastScan: "--", results: {} };

async function runScanner() {
  const token = getUpstoxToken();
  for (const pair of getPairs()) {
    try {
      const [candles, htfCandles, ocRes] = await Promise.all([
        fetchLiveCandles(pair, "5"),
        fetchLiveCandles(pair, "15"),
        fetchOptionChainData(pair, token),
      ]);
      const rows = ocRes?.rows || [];
      const macro = getMacroContext();
      const trendBias = getMarketTrendBias(candles, null, macro.constituents?.[pair.symbol]) || ocRes?.trendBias || "NEUTRAL";
      _trendBiasBySymbol[pair.symbol] = trendBias;
      ocRes.trendBias = trendBias;
      const specialStrike = _activeTrades[pair.symbol]?.status === "OPEN"
        ? _activeTrades[pair.symbol].strike
        : _pendingPlans[pair.symbol]?.strike || null;
      const optCandlesByKey = await fetchLiveOptionCandlesForSymbol(pair, rows, specialStrike, trendBias);
      _optCandlesBySymbol[pair.symbol] = optCandlesByKey;
      const enrichedOc = enrichOcDataWithLiveFlow(pair.symbol, ocRes);
      const trade = analyzeIntradaySignal(pair.symbol, candles, enrichedOc.rows, htfCandles, optCandlesByKey, macro);
      const activeTrade = updateActiveTrade(pair.symbol, trade, enrichedOc.rows, optCandlesByKey);
      _scannerState.results[pair.symbol] = { ...trade, trendBias, activeTrade };
    } catch {
      // ignore transient errors
    }
  }
  _scannerState.lastScan = new Date().toLocaleTimeString("en-IN");
}

function getGlobalBuyerRadar() {
  const all = Object.values(_buyerRadarBySymbol).flat();
  all.sort((a, b) => (b.flowScore || 0) - (a.flowScore || 0));
  return all.slice(0, 8);
}

function buildBestSignalPayload() {
  const todayTrades = getTodayTradesList();
  const maxReached = todayTrades.length >= 5;
  const buyerRadar = getGlobalBuyerRadar();
  const rawMacro = getMacroContext();
  const hwSource = Array.isArray(rawMacro.heavyweights)
    ? rawMacro.heavyweights
    : Object.entries(rawMacro.heavyweights || {}).map(([sym, q]) => ({ symbol: sym, ...(q || {}) }));
  const hwArr = hwSource.map((q) => ({
    symbol: q.symbol,
    pChange: Number((q?.pChange ?? 0).toFixed(2)),
    weightPct: q.weightPct ?? null,
    vwapDiffPct: q.vwapDiffPct ?? null,
    buyPct: q.buyPct ?? null,
    dir: Number(q?.pChange ?? 0) >= 0 ? "BULL" : "BEAR",
  }));
  const macro = { ...rawMacro, heavyweights: hwArr };

  const openList = Object.values(_activeTrades).filter((t) => t && t.status === "OPEN");
  if (openList.length > 0) {
    openList.sort((a, b) => (b.pnlPct || 0) - (a.pnlPct || 0));
    const bestOpen = openList[0];
    const sig = _scannerState.results[bestOpen.symbol] || {};
    const agentThought = `Managing ${bestOpen.contract}: ${bestOpen.orderFlow || "Tracking option momentum"} · SL @ ₹${bestOpen.sl} (${bestOpen.trailNote})`;
    return { success: true, trade: sig, activeTrade: bestOpen, pendingPlan: null, buyerRadar, todayTrades, maxReached, agentThought, macro };
  }

  if (maxReached) {
    return {
      success: true,
      trade: { has_trade: false, action: "DAILY LIMIT REACHED (5 / 5 TRADES TODAY)" },
      activeTrade: todayTrades[0] || null,
      pendingPlan: null,
      buyerRadar,
      todayTrades,
      maxReached: true,
      agentThought: "5 / 5 daily trades completed. Protecting profits — done for today.",
      macro,
    };
  }

  const cooldownLeftMs = 180_000 - (Date.now() - _lastTradeClosedAt);
  if (cooldownLeftMs > 0) {
    const secs = Math.ceil(cooldownLeftMs / 1000);
    return {
      success: true,
      trade: { has_trade: false, action: `COOLDOWN (${secs}s) · WATCHING NEXT STRUCTURE` },
      activeTrade: todayTrades[0] || null,
      pendingPlan: null,
      buyerRadar,
      todayTrades,
      maxReached: false,
      agentThought: `3-minute post-exit reset (${secs}s left) before hunting the next clean pullback or breakout.`,
      macro,
    };
  }

  const pendingList = Object.values(_pendingPlans).filter(Boolean).sort((a, b) => (b.score || 0) - (a.score || 0));
  if (pendingList.length > 0) {
    const p = pendingList[0];
    const sig = _scannerState.results[p.symbol] || {};
    const agentThought = `Agent tracking ${p.contract} @ ₹${p.currentLtp}: waiting pullback into ₹${p.entryZoneLow}–₹${p.entryZoneHigh} (Opt Sup ₹${p.optSupport ?? "--"}, Buyers ${p.buyerPct ?? "--"}%).`;
    return { success: true, trade: sig, activeTrade: todayTrades[0] || null, pendingPlan: p, buyerRadar, todayTrades, maxReached: false, agentThought, macro };
  }

  const allScanned = Object.values(_scannerState.results).filter(Boolean);
  const candidates = allScanned.filter((s) => s.has_trade);
  if (candidates.length > 0) {
    candidates.sort((a, b) => (b.score || 0) - (a.score || 0));
    const top = candidates[0];
    return {
      success: true,
      trade: top,
      activeTrade: top.activeTrade || null,
      pendingPlan: null,
      buyerRadar,
      todayTrades,
      maxReached: false,
      agentThought: `Fresh ${top.setup} signal on ${top.symbol} (Score ${top.score}/19) — ${top.structureNote || "ready"}.`,
      macro,
    };
  }

  const skipped = allScanned.find((s) => String(s.action || "").startsWith("SKIPPED CHASE"));
  const agentThought =
    _lastPlanMessage ||
    (skipped ? skipped.reason : "Scanning NIFTY, BANKNIFTY & SENSEX + Option S/R Charts & Buyer Volume Flow — awaiting clean setup.");

  return {
    success: true,
    trade: { has_trade: false, action: skipped ? skipped.action : "SCANNING ALL INDICES..." },
    activeTrade: todayTrades[0] || null,
    pendingPlan: null,
    buyerRadar,
    todayTrades,
    maxReached: false,
    agentThought,
    macro,
  };
}

app.get("/api/best-signal", (_req, res) => {
  res.json(buildBestSignalPayload());
});

// 1-Click Manual Fill Override ("I Entered @ ₹X") & Manual Close
app.post("/api/trade/enter", (req, res) => {
  const { symbol, entryPrice } = req.body || {};
  const sym = symbol || Object.values(_activeTrades).find((t) => t?.status === "OPEN")?.symbol;
  const ex = sym ? _activeTrades[sym] : null;
  if (!ex || ex.status !== "OPEN") {
    return res.status(404).json({ success: false, error: "No OPEN trade found" });
  }
  const fill = Number(entryPrice || ex.currentLtp || ex.entry);
  if (fill > 0) {
    const cfg = loadStrategyConfig();
    const rr = cfg.rrTarget || 3.5;
    ex.entry = Number(fill.toFixed(2));
    ex.sl = Number((ex.entry - ex.risk).toFixed(2));
    ex.tp1 = Number((ex.entry + ex.risk * rr).toFixed(2));
    ex.tp2 = Number((ex.entry + ex.risk * (rr + 0.5)).toFixed(2));
    ex.tp3 = Number((ex.entry + ex.risk * (rr + 1.0)).toFixed(2));
    ex.peakPrice = Math.max(ex.entry, ex.currentLtp || ex.entry);
    const curr = Number(ex.currentLtp || ex.entry);
    ex.pnl = Number((curr - ex.entry).toFixed(2));
    ex.lotPnl = Number((ex.pnl * (ex.lotSize || 1)).toFixed(2));
    ex.pnlPct = ex.entry > 0 ? Number(((ex.pnl / ex.entry) * 100).toFixed(1)) : 0;
    ex.entryTs = Date.now();
    ex.entryTime = new Date().toLocaleTimeString("en-IN");
    ex.trailNote = `Synced Manual Fill @ ₹${ex.entry}`;
  }
  res.json({ success: true, activeTrade: ex });
});

app.post("/api/trade/close", (req, res) => {
  const { symbol } = req.body || {};
  const sym = symbol || Object.values(_activeTrades).find((t) => t?.status === "OPEN")?.symbol;
  const ex = sym ? _activeTrades[sym] : null;
  if (!ex || ex.status !== "OPEN") {
    return res.status(404).json({ success: false, error: "No OPEN trade found" });
  }
  const curr = Number(ex.currentLtp || ex.entry);
  closeActiveTrade(ex, curr, "CLOSED_MANUAL", `MANUAL EXIT AT ₹${curr} (${ex.lotPnl >= 0 ? "+" : ""}₹${ex.lotPnl})`);
  res.json({ success: true, activeTrade: ex, closedTrade: ex, todayTrades: getTodayTradesList() });
});

app.post("/api/plan/cancel", (req, res) => {
  const { symbol } = req.body || {};
  if (symbol && _pendingPlans[symbol]) {
    _lastPlanMessage = `User cancelled pending pullback plan for ${_pendingPlans[symbol].contract}`;
    delete _pendingPlans[symbol];
  } else {
    for (const k of Object.keys(_pendingPlans)) delete _pendingPlans[k];
    _lastPlanMessage = "User cancelled pending pullback plan";
  }
  res.json({ success: true, bestSignal: buildBestSignalPayload() });
});

app.post("/api/plan/execute", (req, res) => {
  const { symbol } = req.body || {};
  const plan = (symbol && _pendingPlans[symbol]) || Object.values(_pendingPlans)[0];
  if (!plan) {
    return res.status(404).json({ success: false, message: "No active pending plan found" });
  }
  const cfg = loadStrategyConfig();
  const pair = getPair(plan.symbol);
  const fill = Number(plan.currentLtp || plan.plannedEntry);
  const activeTrade = createActiveTradeFromSignal(
    plan.symbol,
    pair?.lotSize || plan.lotSize || 1,
    fill,
    { ...plan, entryNote: `MANUAL PLAN TRIGGER @ ₹${fill}` },
    cfg
  );
  res.json({ success: true, activeTrade, bestSignal: buildBestSignalPayload() });
});

// Server-Sent Events (SSE) live stream eliminating HTTP polling spam
app.get("/api/stream", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  const streamSymbol = String(req.query.symbol || "").toUpperCase().trim() || getPairs()[0]?.symbol || "NIFTY";

  const sendTick = async () => {
    try {
      const pairs = getPairs();
      const token = getUpstoxToken();
      const openTrades = Object.values(_activeTrades).filter((t) => t && t.status === "OPEN");
      const pendingPlans = Object.values(_pendingPlans).filter(Boolean);
      const cachedOc = _ocCache[streamSymbol]?.data;
      const ocKeys = (cachedOc?.rows || []).flatMap((r) => [r.ce_instrument_key, r.pe_instrument_key]).filter(Boolean);
      const extraKeys = [
        ...openTrades.map((t) => t.instrument_key),
        ...pendingPlans.map((p) => p.instrument_key),
        ...ocKeys,
      ].filter(Boolean);
      const upstoxQuotes = await fetchUpstoxLiveQuotes(pairs, token, extraKeys);

      // Update any OPEN trade's live option LTP / trailing SL / exits every 1.5s tick
      for (const ot of openTrades) {
        if (!ot.instrument_key || !upstoxQuotes[ot.instrument_key]?.last) continue;
        const q = upstoxQuotes[ot.instrument_key];
        const synRow = {
          strike: ot.strike,
          [ot.option_type === "CE" ? "ce_ltp" : "pe_ltp"]: q.last,
        };
        updateActiveTrade(
          ot.symbol,
          { has_trade: false },
          [synRow],
          _optCandlesBySymbol[ot.symbol] || {}
        );
      }

      // Track PENDING_ENTRY pullback/retest plans against live ticks every 1.5s
      for (const plan of pendingPlans) {
        if (!plan.instrument_key || !upstoxQuotes[plan.instrument_key]?.last) continue;
        evaluatePendingPlanTick(plan, upstoxQuotes[plan.instrument_key].last, _optCandlesBySymbol[plan.symbol] || {});
      }

      const streamPair = pairs.find((p) => p.symbol === streamSymbol) || pairs[0];
      const liveBias = getMarketTrendBias(
        _indexCandlesBySymbol[streamSymbol] || [],
        upstoxQuotes[streamPair?.instrument_key],
        _macroCache.constituents?.[streamSymbol]
      );
      _trendBiasBySymbol[streamSymbol] = liveBias;
      const ocWithBias = cachedOc
        ? { ...cachedOc, spot: upstoxQuotes[streamPair?.instrument_key]?.last ?? cachedOc.spot, trendBias: liveBias }
        : null;
      const liveOc = ocWithBias ? enrichOcDataWithLiveFlow(streamSymbol, ocWithBias, upstoxQuotes) : null;

      const indices = pairs.map((p) => {
        const uq = upstoxQuotes[p.instrument_key];
        return {
          symbol: p.symbol,
          name: p.name || p.symbol,
          exchange: p.exchange || "NSE",
          ...(uq || { last: null, change: 0, pChange: 0 }),
        };
      });
      const payload = {
        indices,
        bestSignal: buildBestSignalPayload(),
        optionChain: liveOc,
        timestamp: new Date().toLocaleTimeString("en-IN"),
      };
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      // ignore closed stream
    }
  };

  sendTick();
  const timer = setInterval(sendTick, 1500);
  req.on("close", () => clearInterval(timer));
});

app.get("/api/scanner", (_req, res) => {
  res.json({ success: true, ..._scannerState });
});

app.get("/api/backtest", (req, res) => {
  const pair = getPair(req.query.symbol);
  const learned = loadLearnedPatterns();
  const stats = (learned.patterns || []).filter((p) => p.symbol === pair.symbol);
  res.json({ success: true, symbol: pair.symbol, stats });
});

app.get("/api/learning", (_req, res) => {
  const learned = loadLearnedPatterns();
  res.json({ success: true, state: learnerState, learned });
});

app.post("/api/learning/run", (_req, res) => {
  runDeepLearningCycle(getUpstoxToken);
  res.json({ success: true, message: "Deep learning scan started" });
});

// Serve built React app if present
const distDir = path.join(__dirname, "client", "dist");
app.use(express.static(distDir));

app.listen(PORT, () => {
  console.log(`NSE Dashboard Node.js server running at http://localhost:${PORT}`);
  setTimeout(runScanner, 1200);
  setInterval(runScanner, 60_000);
  startAutonomousLoop(getUpstoxToken);
});
