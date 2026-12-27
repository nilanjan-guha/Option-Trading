import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { recordLiveTradeMemory } from "../learning/learner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GROWW_BASE = "https://api.groww.in";

function readDotEnvKey(name) {
  if (process.env[name]) return process.env[name];
  try {
    const envPath = path.resolve(__dirname, "..", "..", "..", ".env");
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      if (!line.includes("=") || line.trim().startsWith("#")) continue;
      const idx = line.indexOf("=");
      if (line.slice(0, idx).trim() === name) {
        return line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
      }
    }
  } catch {
    // ignore missing .env
  }
  return "";
}

function getGrowwCredentials() {
  return {
    apiKey: readDotEnvKey("GROWW_API_TOKEN"),
    apiSecret: readDotEnvKey("GROWW_API_SECRET"),
  };
}

function maskUcc(ucc) {
  const s = String(ucc || "");
  if (s.length <= 4) return s ? "****" : "--";
  return `${s.slice(0, 2)}****${s.slice(-3)}`;
}

let _tokenCache = {
  token: "",
  expiryMs: 0,
  expiryIso: null,
  sessionName: null,
  active: false,
  lastErr: null,
};

let _accountCache = {
  ts: 0,
  data: {
    configured: false,
    connected: false,
    sessionName: null,
    tokenExpiry: null,
    uccMasked: "--",
    segments: [],
    clearCash: 0,
    fnoMarginUsed: 0,
    availableMargin: 0,
    collateralAvailable: 0,
    positionsCount: 0,
    openPositionsCount: 0,
    ordersCount: 0,
    positions: [],
    recentOrders: [],
    syncedToAiCount: 0,
    dataApiEnabled: false,
    dataApiStatus: "NOT_CHECKED",
    dataApiNote: "",
    lastSyncAt: null,
    error: null,
  },
};

let _dataProbeCache = { ts: 0, ok: false, status: "NOT_CHECKED", code: 0, note: "" };

/**
 * Exchange Groww API Key + SHA-256(secret + epochSec) checksum for a daily session Bearer token.
 */
export async function getGrowwAccessToken(force = false) {
  const { apiKey, apiSecret } = getGrowwCredentials();
  if (!apiKey || !apiSecret) {
    _tokenCache = { token: "", expiryMs: 0, expiryIso: null, sessionName: null, active: false, lastErr: "GROWW_API_TOKEN or GROWW_API_SECRET missing in .env" };
    return null;
  }

  const now = Date.now();
  if (!force && _tokenCache.token && _tokenCache.expiryMs > now + 300_000) {
    return _tokenCache.token;
  }

  const ts = String(Math.floor(now / 1000));
  const checksum = crypto.createHash("sha256").update(apiSecret + ts).digest("hex");

  try {
    const res = await fetch(`${GROWW_BASE}/v1/token/api/access`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
        "X-API-VERSION": "1.0",
      },
      body: JSON.stringify({ key_type: "approval", checksum, timestamp: ts }),
      signal: AbortSignal.timeout(6000),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.token) {
      const msg = json?.error?.message || json?.message || `HTTP ${res.status}`;
      _tokenCache = { token: "", expiryMs: 0, expiryIso: null, sessionName: null, active: false, lastErr: msg };
      return null;
    }

    const rawExp = String(json.expiry || "").trim();
    const parsedExp = rawExp
      ? new Date(/(Z|[+-]\d{2}:\d{2})$/i.test(rawExp) ? rawExp : `${rawExp}+05:30`).getTime()
      : now + 12 * 3600_000;
    _tokenCache = {
      token: json.token,
      expiryMs: Number.isFinite(parsedExp) ? parsedExp : now + 12 * 3600_000,
      expiryIso: json.expiry || null,
      sessionName: json.sessionName || "GrowwBot",
      active: Boolean(json.active),
      lastErr: null,
    };
    return _tokenCache.token;
  } catch (err) {
    _tokenCache.lastErr = err.message;
    return null;
  }
}

async function growwGet(endpoint, token) {
  const res = await fetch(`${GROWW_BASE}${endpoint}`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      "X-API-VERSION": "1.0",
    },
    signal: AbortSignal.timeout(6000),
  });
  const json = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, json };
}

/**
 * Check whether Groww Market Data API (Live Quotes / Option Chain Greeks / Historical Candles) is unlocked.
 */
export async function probeGrowwMarketData(force = false, existingToken = null) {
  const now = Date.now();
  if (!force && _dataProbeCache.ts > 0 && now - _dataProbeCache.ts < 600_000) {
    return _dataProbeCache;
  }
  const token = existingToken || (await getGrowwAccessToken(false));
  if (!token) {
    _dataProbeCache = { ts: now, ok: false, status: "NO_AUTH", code: 401, note: _tokenCache.lastErr || "Token unavailable" };
    return _dataProbeCache;
  }

  try {
    const q = await growwGet("/v1/live-data/quote?exchange=NSE&segment=CASH&trading_symbol=NIFTY", token);
    if (q.ok && q.json?.status === "SUCCESS") {
      _dataProbeCache = {
        ts: now,
        ok: true,
        status: "ACTIVE_200",
        code: 200,
        note: "Groww Live Quotes, Built-in Option Greeks & Historical Candles active",
      };
    } else if (q.status === 403) {
      _dataProbeCache = {
        ts: now,
        ok: false,
        status: "SUBSCRIPTION_REQUIRED_403",
        code: 403,
        note: "Free tier active (Portfolio/Margins/Orders 200 OK). Market Data/Greeks/Historical return 403 without Groww Data Plan (₹499/mo); using Upstox+Yahoo.",
      };
    } else {
      _dataProbeCache = {
        ts: now,
        ok: false,
        status: `HTTP_${q.status}`,
        code: q.status,
        note: q.json?.error?.message || `HTTP ${q.status}`,
      };
    }
  } catch (err) {
    _dataProbeCache = { ts: now, ok: false, status: "ERR", code: 0, note: err.message };
  }
  return _dataProbeCache;
}

function inferSymbolFromGrowwContract(symStr = "") {
  const up = String(symStr).toUpperCase().trim();
  if (/(^|[^A-Z])BANKNIFTY(\d|$|[^A-Z])/.test(up)) return "BANKNIFTY";
  if (/(^|[^A-Z])SENSEX(\d|$|[^A-Z])/.test(up)) return "SENSEX";
  if (/(^|[^A-Z])NIFTY(\d|$|[^A-Z])/.test(up)) return "NIFTY";
  return null;
}

function syncCompletedGrowwFillsToAi(positions = []) {
  let synced = 0;
  for (const p of positions) {
    const qty = Number(p.quantity ?? 0);
    const carryFwdQty = Number(p.carry_forward_quantity ?? p.overnight_quantity ?? 0);
    const debitQty = Number(p.debit_quantity ?? 0);
    const creditQty = Number(p.credit_quantity ?? 0);
    const debitPrice = Number(p.debit_price ?? 0);
    const creditPrice = Number(p.credit_price ?? 0);
    const rawRealizedPnl = p.realized_pnl != null ? Number(p.realized_pnl) : null;
    const realizedPnl = rawRealizedPnl != null && Number.isFinite(rawRealizedPnl) ? rawRealizedPnl : null;
    const sym = inferSymbolFromGrowwContract(p.trading_symbol);

    // Squared-off same-day option round-trip (avoid corrupting carry-over fills with missing cost basis)
    const isBalancedRoundTrip = debitQty > 0 && creditQty > 0 && debitQty === creditQty && carryFwdQty === 0;
    if (sym && qty === 0 && debitPrice > 0 && creditPrice > 0 && (isBalancedRoundTrip || realizedPnl !== null)) {
      const recorded = recordLiveTradeMemory({
        id: `GROWW_${p.trading_symbol}_${debitQty}_${debitPrice}_${creditPrice}`,
        symbol: sym,
        setup: "GROWW_EXEC",
        regime: "BROKER_SYNC",
        contract: p.trading_symbol,
        entry: debitPrice,
        exitPrice: creditPrice,
        risk: Number((debitPrice * 0.1).toFixed(2)),
        pnl: realizedPnl !== null ? realizedPnl : Number(((creditPrice - debitPrice) * Math.min(debitQty, creditQty)).toFixed(2)),
        result: "GROWW_FILL",
      });
      if (Array.isArray(recorded)) synced += 1;
    }
  }
  return synced;
}

/**
 * Sync Groww User Profile, Margins, F&O Positions & Order Book (cached 15s unless forced).
 */
export async function syncGrowwAccountSnapshot(force = false) {
  const { apiKey, apiSecret } = getGrowwCredentials();
  if (!apiKey || !apiSecret) {
    _accountCache = {
      ts: Date.now(),
      data: {
        ..._accountCache.data,
        configured: false,
        connected: false,
        dataApiStatus: "NOT_CONFIGURED",
        dataApiNote: "Add GROWW_API_TOKEN & GROWW_API_SECRET to .env",
      },
    };
    return _accountCache.data;
  }

  const now = Date.now();
  if (!force && _accountCache.ts > 0 && now - _accountCache.ts < 15_000) {
    return _accountCache.data;
  }

  const token = await getGrowwAccessToken(force);
  if (!token) {
    _accountCache = {
      ts: now,
      data: {
        ..._accountCache.data,
        configured: true,
        connected: false,
        error: _tokenCache.lastErr || "Auth failed",
        dataApiNote: _tokenCache.lastErr || "Daily Groww API approval needed in Groww Cloud",
      },
    };
    return _accountCache.data;
  }

  const [detailRes, marginRes, posRes, orderRes, dataProbe] = await Promise.all([
    growwGet("/v1/user/detail", token).catch(() => ({ ok: false, json: null })),
    growwGet("/v1/margins/detail/user", token).catch(() => ({ ok: false, json: null })),
    growwGet("/v1/positions/user?segment=FNO", token).catch(() => ({ ok: false, json: null })),
    growwGet("/v1/order/list?segment=FNO", token).catch(() => ({ ok: false, json: null })),
    probeGrowwMarketData(force, token),
  ]);

  const user = detailRes.json?.payload || {};
  const margin = marginRes.json?.payload || {};
  const rawPos = Array.isArray(posRes.json?.payload?.positions) ? posRes.json.payload.positions : [];
  const rawOrders = Array.isArray(orderRes.json?.payload?.order_list) ? orderRes.json.payload.order_list : [];

  const positions = rawPos.map((p) => ({
    tradingSymbol: p.trading_symbol,
    quantity: Number(p.quantity ?? 0),
    netPrice: Number(p.net_price ?? 0),
    realizedPnl: Number(p.realized_pnl ?? 0),
    creditQty: Number(p.credit_quantity ?? 0),
    debitQty: Number(p.debit_quantity ?? 0),
  }));
  const recentOrders = rawOrders.slice(0, 8).map((o) => ({
    orderId: o.groww_order_id,
    tradingSymbol: o.trading_symbol,
    side: o.transaction_type,
    status: o.order_status,
    qty: Number(o.quantity ?? 0),
    fillPrice: Number(o.average_fill_price ?? 0),
    createdAt: o.created_at,
  }));

  const syncedToAiCount = syncCompletedGrowwFillsToAi(rawPos);
  const fnoMargin = margin.fno_margin_details || {};
  const snapshot = {
    configured: true,
    connected: Boolean(detailRes.ok || marginRes.ok),
    sessionName: _tokenCache.sessionName || "TradeBot",
    tokenExpiry: _tokenCache.expiryIso,
    uccMasked: maskUcc(user.ucc),
    segments: Array.isArray(user.active_segments) ? user.active_segments : [],
    clearCash: Number(margin.clear_cash ?? 0),
    fnoMarginUsed: Number(fnoMargin.net_fno_margin_used ?? margin.net_margin_used ?? 0),
    availableMargin: Number((Number(margin.clear_cash ?? 0) + Number(margin.collateral_available ?? 0)).toFixed(2)),
    collateralAvailable: Number(margin.collateral_available ?? 0),
    positionsCount: positions.length,
    openPositionsCount: positions.filter((p) => p.quantity !== 0).length,
    ordersCount: rawOrders.length,
    positions: positions.slice(0, 8),
    recentOrders,
    syncedToAiCount,
    dataApiEnabled: dataProbe.ok,
    dataApiStatus: dataProbe.status,
    dataApiNote: dataProbe.note,
    lastSyncAt: new Date().toLocaleTimeString("en-IN"),
    error: null,
  };

  _accountCache = { ts: now, data: snapshot };
  return snapshot;
}

export function getGrowwSnapshotForUi() {
  return _accountCache.data;
}

/**
 * Optional Groww Market Data Helpers (auto-enabled whenever Groww Market Data subscription returns 200).
 */
export async function fetchGrowwOptionChain(exchange = "NSE", underlying = "NIFTY", expiryDate = "") {
  if (!_dataProbeCache.ok) return null;
  const token = await getGrowwAccessToken(false);
  if (!token) return null;
  const qs = expiryDate ? `?expiry_date=${encodeURIComponent(expiryDate)}` : "";
  const r = await growwGet(`/v1/option-chain/exchange/${encodeURIComponent(exchange)}/underlying/${encodeURIComponent(underlying)}${qs}`, token);
  if (!r.ok || r.json?.status !== "SUCCESS") return null;
  return r.json.payload || null;
}

export async function fetchGrowwHistoricalCandles({ exchange = "NSE", segment = "CASH", tradingSymbol, startTime, endTime, intervalMinutes = 5 }) {
  if (!_dataProbeCache.ok || !tradingSymbol) return [];
  const token = await getGrowwAccessToken(false);
  if (!token) return [];
  const url = `/v1/historical/candle/range?exchange=${encodeURIComponent(exchange)}&segment=${encodeURIComponent(segment)}&trading_symbol=${encodeURIComponent(tradingSymbol)}&start_time=${encodeURIComponent(startTime)}&end_time=${encodeURIComponent(endTime)}&interval_in_minutes=${intervalMinutes}`;
  const r = await growwGet(url, token);
  const raw = r.ok && r.json?.status === "SUCCESS" ? r.json?.payload?.candles || [] : [];
  return raw.map((c) => {
    const rawEpoch = Number(c[0]);
    const ms = rawEpoch > 1e12 ? rawEpoch : rawEpoch * 1000;
    const istSv = new Date(ms).toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" });
    return {
      ts: `${istSv.replace(" ", "T")}+05:30`,
      o: Number(c[1]),
      h: Number(c[2]),
      l: Number(c[3]),
      c: Number(c[4]),
      v: Number(c[5] ?? 0),
    };
  });
}
