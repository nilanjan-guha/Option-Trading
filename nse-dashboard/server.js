import express from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fetchIntradayCandles, analyzeIntradaySignal, loadStrategyConfig, precomputeIndicators } from "./strategy.js";
import { learnerState, loadLearnedPatterns, runDeepLearningCycle, startAutonomousLoop } from "./learner.js";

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

const PORT = 5002;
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

async function fetchUpstoxLiveQuotes(pairs, token) {
  if (!token || !pairs.length) return {};
  const keys = pairs.map((p) => p.instrument_key).filter(Boolean).join(",");
  if (!keys) return {};
  try {
    const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(keys)}`;
    const r = await fetch(url, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return {};
    const data = (await r.json())?.data || {};
    const out = {};
    for (const val of Object.values(data)) {
      if (val?.instrument_token) {
        const last = Number(val.last_price ?? 0);
        const prev = Number(val.ohlc?.close ?? last);
        const change = last - prev;
        const pChange = prev > 0 ? (change / prev) * 100 : 0;
        out[val.instrument_token] = { last, change, pChange };
      }
    }
    return out;
  } catch {
    return {};
  }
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

app.get("/api/option-chain", async (req, res) => {
  const pair = getPair(req.query.symbol);
  const symbol = pair.symbol;
  const step = pair.step || 50;
  try {
    const token = getUpstoxToken();
    const uq = await fetchUpstoxLiveQuotes([pair], token);
    const idx = uq[pair.instrument_key] || (await fetchYahooIndex(pair.yahoo_symbol || "^NSEI"));
    const spot = idx?.last || 0;
    const atm = spot ? Math.round(spot / step) * step : 0;
    const strikes = atm ? [atm - step, atm, atm + step, atm + 2 * step, atm + 3 * step] : [];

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
              : [...byStrike.keys()].sort((a, b) => a - b).slice(0, 5);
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
                ce_ltp: ceMd.ltp ?? null,
                ce_oi: ceOi,
                ce_chg_oi: ceMd.prev_oi != null ? ceOi - Number(ceMd.prev_oi) : 0,
                ce_vol: Number(ceMd.volume ?? 0),
                ce_iv: ceGk.iv ?? null,
                pe_ltp: peMd.ltp ?? null,
                pe_oi: peOi,
                pe_chg_oi: peMd.prev_oi != null ? peOi - Number(peMd.prev_oi) : 0,
                pe_vol: Number(peMd.volume ?? 0),
                pe_iv: peGk.iv ?? null,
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
        ce_ltp: null,
        ce_oi: null,
        ce_chg_oi: null,
        ce_vol: null,
        ce_iv: null,
        pe_ltp: null,
        pe_oi: null,
        pe_chg_oi: null,
        pe_vol: null,
        pe_iv: null,
        pcr: null,
      }));
    }

    res.json({ success: true, symbol, spot, atm, expiry, rows, note });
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
    const symbol = (req.query.symbol || "RELIANCE").toUpperCase().trim();
    const data = await callNseTool("get_quote", { symbol });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const _activeTrades = {};

function updateActiveTrade(symbol, trade, ocRows, optCandlesByKey = {}) {
  const existing = _activeTrades[symbol];
  const cfg = loadStrategyConfig();

  if (existing && existing.status === "OPEN") {
    const row = ocRows.find((r) => Number(r.strike) === Number(existing.strike));
    const liveLtp = existing.option_type === "CE" ? row?.ce_ltp : row?.pe_ltp;
    if (liveLtp != null && Number(liveLtp) > 0) {
      const curr = Number(liveLtp);
      const risk = existing.risk || Math.max(existing.entry * 0.04, 1);
      existing.currentLtp = curr;
      existing.pnl = Number((curr - existing.entry).toFixed(2));
      existing.pnlPct = Number(((existing.pnl / existing.entry) * 100).toFixed(1));

      // Recalculate live Option ATR(14) & EMA(20) directly from optList for existing.strike|option_type
      const optList = optCandlesByKey[`${existing.strike}|${existing.option_type}`] || [];
      let optAtr = existing.optAtr || risk / (cfg.slAtrMult || 1.5);
      let optEma20 = existing.optEma20 || curr;
      if (optList.length >= 14) {
        const optInd = precomputeIndicators(optList);
        optAtr = optInd.atr14[optInd.atr14.length - 1] || optAtr;
        optEma20 = optInd.ema20[optInd.ema20.length - 1] || optEma20;
        existing.optAtr = Number(optAtr.toFixed(2));
        existing.optEma20 = Number(optEma20.toFixed(2));
      }
      const trailAtrMult = cfg.trailAtrMult ?? 0.5;
      const rMultiple = (curr - existing.entry) / risk;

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
        existing.status = "CLOSED_EOD";
        existing.alert = `EOD SQUARE-OFF at ₹${curr} (${existing.pnlPct >= 0 ? "+" : ""}${existing.pnlPct}%)`;
      } else if (trade.has_trade && trade.option_type !== existing.option_type) {
        existing.status = "REVERSAL_ALERT";
        existing.alert = `REVERSAL: Cut ${existing.option_type} & BUY ${trade.symbol} ${trade.strike} ${trade.option_type}`;
      } else if (curr <= existing.sl) {
        existing.status = "CLOSED_SL";
        existing.alert = `SL HIT at ₹${curr} (${existing.pnlPct}%)`;
      } else if (curr >= existing.tp3) {
        existing.status = "CLOSED_TP";
        existing.alert = `TARGET TP3 HIT at ₹${curr} (+${existing.pnlPct}%)`;
      }
    }
    return existing;
  }

  if (trade.has_trade && trade.entry > 0) {
    const risk = trade.risk || Math.max(Number((trade.entry * 0.04).toFixed(2)), 1);
    const rr = cfg.rrTarget || 3.5;
    const newTrade = {
      status: "OPEN",
      symbol,
      contract: `${symbol} ${trade.strike} ${trade.option_type}`,
      strike: trade.strike,
      option_type: trade.option_type,
      setup: trade.setup,
      entry: trade.entry,
      risk,
      optAtr: trade.optAtr,
      optEma20: trade.optEma20,
      currentLtp: trade.entry,
      sl: Number((trade.entry - risk).toFixed(2)),
      tp1: Number((trade.entry + risk * rr).toFixed(2)),
      tp2: Number((trade.entry + risk * (rr + 0.5)).toFixed(2)),
      tp3: Number((trade.entry + risk * (rr + 1.0)).toFixed(2)),
      pnl: 0,
      pnlPct: 0,
      trailNote: `ATR SL (${cfg.slAtrMult || 1.5}xATR · BE@${cfg.beTriggerR}R)`,
      alert: null,
      entryTime: new Date().toLocaleTimeString("en-IN"),
    };
    _activeTrades[symbol] = newTrade;
    return newTrade;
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
        return out;
      }
    } catch {
      // fallback to Yahoo
    }
  }
  return interval === "5" ? fetchIntradayCandles(pair.yahoo_symbol || "^NSEI") : [];
}

const _optLiveCache = {};
async function fetchLiveOptionCandlesForSymbol(pair, ocRows, extraStrike = null) {
  const token = getUpstoxToken();
  if (!token || !ocRows.length) return {};
  const atmRow = ocRows.find((r) => r.tag === "ATM") || ocRows[0];
  const atm = atmRow?.strike;
  if (!atm) return {};
  const cacheKey = `${pair.symbol}|${atm}|${extraStrike || ""}`;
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
    const target = all.filter(
      (c) =>
        c.expiry === nearest &&
        (Math.abs(Number(c.strike_price) - atm) <= (pair.step || 50) ||
          (extraStrike && Number(c.strike_price) === Number(extraStrike)))
    );
    const toDate = new Date().toISOString().slice(0, 10);
    const fromDate = new Date(Date.now() - 5 * 86400_000).toISOString().slice(0, 10);
    const map = {};
    for (const c of target.slice(0, 8)) {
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
    const [candles, htfCandles, ocRes] = await Promise.all([
      fetchLiveCandles(pair, "5"),
      fetchLiveCandles(pair, "15"),
      fetch(`http://127.0.0.1:${PORT}/api/option-chain?symbol=${encodeURIComponent(pair.symbol)}`).then((r) => r.json()),
    ]);
    const rows = ocRes?.rows || [];
    const openStrike = _activeTrades[pair.symbol]?.status === "OPEN" ? _activeTrades[pair.symbol].strike : null;
    const optCandlesByKey = await fetchLiveOptionCandlesForSymbol(pair, rows, openStrike);
    const trade = analyzeIntradaySignal(pair.symbol, candles, rows, htfCandles, optCandlesByKey);
    const activeTrade = updateActiveTrade(pair.symbol, trade, rows, optCandlesByKey);
    res.json({ success: true, trade, activeTrade, timestamp: new Date().toLocaleTimeString("en-IN") });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const _scannerState = { lastScan: "--", results: {} };

async function runScanner() {
  for (const pair of getPairs()) {
    try {
      const [candles, htfCandles, ocRes] = await Promise.all([
        fetchLiveCandles(pair, "5"),
        fetchLiveCandles(pair, "15"),
        fetch(`http://127.0.0.1:${PORT}/api/option-chain?symbol=${encodeURIComponent(pair.symbol)}`).then((r) => r.json()),
      ]);
      const rows = ocRes?.rows || [];
      const optCandlesByKey = await fetchLiveOptionCandlesForSymbol(pair, rows);
      _scannerState.results[pair.symbol] = analyzeIntradaySignal(pair.symbol, candles, rows, htfCandles, optCandlesByKey);
    } catch {
      // ignore transient errors
    }
  }
  _scannerState.lastScan = new Date().toLocaleTimeString("en-IN");
}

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
  setTimeout(runScanner, 4000);
  setInterval(runScanner, 60_000);
  startAutonomousLoop(getUpstoxToken);
});
