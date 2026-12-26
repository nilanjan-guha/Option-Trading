import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FUT_CONTRACT_CACHE_FILE = path.join(__dirname, "..", "..", "data", "futures_contracts_cache.json");

const INSTRUMENT_URLS = {
  NSE_FO: "https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz",
  BSE_FO: "https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz",
};

let _contractMemCache = { ts: 0, map: null };
let _futFlowMemCache = { ts: 0, mode: "", data: {} };
const _anchor1500ByDateSym = {};

function getIstDateStr(d = new Date()) {
  return d.toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 10);
}

function loadContractDiskCache() {
  try {
    if (fs.existsSync(FUT_CONTRACT_CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(FUT_CONTRACT_CACHE_FILE, "utf8"));
      const todayIst = getIstDateStr();
      const map = parsed?.contracts || {};
      const valid = Object.values(map).every((c) => c?.instrumentKey && c?.expiry >= todayIst);
      if (valid && Object.keys(map).length >= 2 && Date.now() - (parsed.cachedAtMs || 0) < 12 * 3600_000) {
        return map;
      }
    }
  } catch {
    // ignore cache error
  }
  return null;
}

/**
 * Resolve nearest unexpired current-month Index Futures instrument keys (NIFTY, BANKNIFTY, SENSEX)
 * automatically from Upstox CDN so contract keys roll cleanly across monthly expiries.
 */
export async function resolveIndexFuturesContracts(pairs = []) {
  const now = Date.now();
  if (_contractMemCache.map && now - _contractMemCache.ts < 6 * 3600_000) {
    return _contractMemCache.map;
  }
  const diskMap = loadContractDiskCache();
  if (diskMap) {
    _contractMemCache = { ts: now, map: diskMap };
    return diskMap;
  }

  const targetSyms = pairs?.length ? pairs.map((p) => p.symbol) : ["NIFTY", "BANKNIFTY", "SENSEX"];
  const result = {};
  const todayIst = getIstDateStr();

  await Promise.all(
    Object.entries(INSTRUMENT_URLS).map(async ([segment, url]) => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        if (!res.ok) return;
        const gz = Buffer.from(await res.arrayBuffer());
        const list = JSON.parse(zlib.gunzipSync(gz).toString("utf8"));
        const futs = list
          .filter((x) => {
            if (x.segment !== segment || x.instrument_type !== "FUT") return false;
            const uSym = String(x.underlying_symbol || x.name || "").toUpperCase();
            return targetSyms.includes(uSym);
          })
          .sort((a, b) => Number(a.expiry || 0) - Number(b.expiry || 0));

        for (const f of futs) {
          const uSym = String(f.underlying_symbol || f.name || "").toUpperCase();
          const expIso = f.expiry ? new Date(Number(f.expiry)).toISOString().slice(0, 10) : "";
          if (!expIso || expIso < todayIst) continue;
          if (!result[uSym]) {
            result[uSym] = {
              symbol: uSym,
              tradingSymbol: f.trading_symbol,
              instrumentKey: f.instrument_key,
              expiry: expIso,
              lotSize: Number(f.lot_size || 1),
              segment,
            };
          }
        }
      } catch {
        // tolerate network error for single exchange
      }
    })
  );

  if (Object.keys(result).length) {
    _contractMemCache = { ts: now, map: result };
    try {
      fs.writeFileSync(FUT_CONTRACT_CACHE_FILE, JSON.stringify({ cachedAtMs: now, contracts: result }, null, 2), "utf8");
    } catch {
      // ignore disk write failure
    }
  }
  return result;
}

async function fetchFutures5mCandlesForDate(instrumentKey, targetDate, token) {
  const todayIst = getIstDateStr();
  const headers = { Accept: "application/json", Authorization: `Bearer ${token}` };
  const fetchOnce = async (u) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch(u, { headers, signal: AbortSignal.timeout(7000) });
        if (r.ok) {
          const j = await r.json();
          if (Array.isArray(j?.data?.candles) && j.data.candles.length) return j.data.candles;
        }
      } catch {
        // retry transient timeout once
      }
      if (attempt === 0) await new Promise((res) => setTimeout(res, 260));
    }
    return [];
  };
  try {
    const urls = [
      `https://api.upstox.com/v3/historical-candle/${encodeURIComponent(instrumentKey)}/minutes/5/${targetDate}/${targetDate}`,
    ];
    if (targetDate === todayIst) {
      urls.unshift(`https://api.upstox.com/v3/historical-candle/intraday/${encodeURIComponent(instrumentKey)}/minutes/5`);
    }
    const resps = await Promise.all(urls.map(fetchOnce));
    const barMap = new Map();
    for (const candles of resps) {
      for (const c of candles) {
        if (!String(c[0]).startsWith(targetDate)) continue;
        barMap.set(c[0], {
          ts: c[0],
          o: Number(c[1]),
          h: Number(c[2]),
          l: Number(c[3]),
          c: Number(c[4]),
          v: Number(c[5] ?? 0),
          oi: Number(c[6] ?? 0),
        });
      }
    }
    return [...barMap.values()].sort((a, b) => a.ts.localeCompare(b.ts));
  } catch {
    return [];
  }
}

function classifyFuturesBuildup(priceChgPct, oiChgPct) {
  if (priceChgPct >= 0.12 && oiChgPct >= 0.35) return "LONG_BUILDUP";
  if (priceChgPct <= -0.12 && oiChgPct >= 0.35) return "SHORT_BUILDUP";
  if (priceChgPct >= 0.12 && oiChgPct <= -0.35) return "SHORT_COVERING";
  if (priceChgPct <= -0.12 && oiChgPct <= -0.35) return "LONG_UNWINDING";
  return "NEUTRAL_CARRY";
}

/**
 * Fetch live + 15:00-15:30 Index Futures OI, Basis, Buy/Sell Depth, and Option Writer Delta
 * so after-3PM predictions reflect actual big-player overnight carry positioning.
 */
export async function fetchFuturesInstitutionalFlow({
  pairs = [],
  token = "",
  candlesBySymbol = {},
  ocBySymbol = {},
  liveIndexQuotes = {},
  basedOnDate = "",
  mode = "POST_CLOSE_PREDICTOR",
  force = false,
} = {}) {
  if (!token) return {};
  const now = Date.now();
  const maxAgeMs = mode === "LIVE_PRE_CLOSE_SCAN" ? 20_000 : 60_000;
  if (!force && Object.keys(_futFlowMemCache.data).length && _futFlowMemCache.mode === mode && now - _futFlowMemCache.ts < maxAgeMs) {
    return _futFlowMemCache.data;
  }

  const contracts = await resolveIndexFuturesContracts(pairs);
  const contractList = Object.values(contracts);
  if (!contractList.length) return {};

  const targetDate = basedOnDate || getIstDateStr();
  const keysCsv = contractList.map((c) => c.instrumentKey).join(",");
  let quoteMap = {};
  try {
    const qr = await fetch(`https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(keysCsv)}`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (qr.ok) {
      const qJson = await qr.json();
      for (const q of Object.values(qJson?.data || {})) {
        if (q?.instrument_token) quoteMap[q.instrument_token] = q;
      }
    }
  } catch {
    // ignore transient quote error
  }

  const out = {};
  await Promise.all(
    contractList.map(async (con) => {
      const sym = con.symbol;
      const spotBars = (candlesBySymbol[sym] || []).filter((b) => String(b.ts).startsWith(targetDate));
      const futBars = await fetchFutures5mCandlesForDate(con.instrumentKey, targetDate, token);
      const liveQ = quoteMap[con.instrumentKey] || {};
      const liveIdxQ = liveIndexQuotes[sym] || null;

      // Prefer official live/closing exchange quote (last_price) over raw 15:25 5m close
      const rawSpotBarClose = Number(spotBars[spotBars.length - 1]?.c ?? 0);
      const spotClose = Number(liveIdxQ?.last && liveIdxQ.last > 0 ? liveIdxQ.last : rawSpotBarClose);
      const spotAt1500 = Number(
        (spotBars.find((b) => String(b.ts).slice(11, 16) >= "15:00") || spotBars[Math.max(0, spotBars.length - 6)])?.o ?? spotClose
      );

      const futOpen = futBars[0];
      const futAt1500 = futBars.find((b) => String(b.ts).slice(11, 16) >= "15:00") || futBars[Math.max(0, futBars.length - 6)];
      const futCloseBar = futBars.find((b) => String(b.ts).slice(11, 16) === "15:25") || futBars[futBars.length - 1];

      const liveFutLtp = Number(liveQ?.last_price ?? 0);
      const futLtp = liveFutLtp > 0 ? liveFutLtp : Number(futCloseBar?.c ?? 0);
      const futPrevClose =
        liveQ?.net_change != null && futLtp > 0
          ? Number((futLtp - Number(liveQ.net_change)).toFixed(2))
          : Number(futOpen?.o ?? futLtp);
      const futChgPct =
        futPrevClose > 0 && futLtp > 0
          ? Number((((futLtp - futPrevClose) / futPrevClose) * 100).toFixed(2))
          : futOpen?.o > 0
            ? Number((((futLtp - futOpen.o) / futOpen.o) * 100).toFixed(2))
            : 0;
      const futIntradayPct = futOpen?.o > 0 && futLtp > 0 ? Number((((futLtp - futOpen.o) / futOpen.o) * 100).toFixed(2)) : futChgPct;

      const curOi = Number(liveQ?.oi || futCloseBar?.oi || 0);
      const openOi = Number(futOpen?.oi || curOi || 0);
      const oiAt1500 = Number(futAt1500?.oi || curOi || 0);
      const futOiDayChgPct = openOi > 0 ? Number((((curOi - openOi) / openOi) * 100).toFixed(2)) : 0;
      const futOiAfter3Pct = oiAt1500 > 0 ? Number((((curOi - oiAt1500) / oiAt1500) * 100).toFixed(2)) : 0;

      const futBasis = spotClose > 0 && futLtp > 0 ? Number((futLtp - spotClose).toFixed(1)) : 0;
      const futBasis3pm = spotAt1500 > 0 && futAt1500?.o > 0 ? Number((futAt1500.o - spotAt1500).toFixed(1)) : futBasis;
      const basisDelta3pm = Number((futBasis - futBasis3pm).toFixed(1));

      const buyQ = Number(liveQ?.total_buy_quantity ?? 0);
      const sellQ = Number(liveQ?.total_sell_quantity ?? 0);
      const futBuyPct = buyQ + sellQ > 0 ? Math.round((buyQ / (buyQ + sellQ)) * 100) : 50;

      // Capture 15:00 Option Chain Anchor per exact strike so shifted ATM windows never invent fake OI jumps
      const ocRows = ocBySymbol[sym] || [];
      const curPeMap = new Map();
      const curCeMap = new Map();
      for (const r of ocRows) {
        const st = Number(r.strike);
        if (!Number.isFinite(st)) continue;
        curPeMap.set(st, Number(r.pe_oi || 0));
        curCeMap.set(st, Number(r.ce_oi || 0));
      }
      const anchorKey = `${sym}|${targetDate}`;
      if (mode === "LIVE_PRE_CLOSE_SCAN" && curPeMap.size > 0 && !_anchor1500ByDateSym[anchorKey]) {
        _anchor1500ByDateSym[anchorKey] = {
          peByStrike: curPeMap,
          ceByStrike: curCeMap,
          capturedAt: new Date().toLocaleTimeString("en-IN"),
        };
      }
      const anchor = _anchor1500ByDateSym[anchorKey];
      let deltaPeAfter3 = 0;
      let deltaCeAfter3 = 0;
      if (anchor?.peByStrike) {
        for (const [st, peOi] of curPeMap.entries()) {
          if (anchor.peByStrike.has(st)) deltaPeAfter3 += peOi - anchor.peByStrike.get(st);
          if (anchor.ceByStrike.has(st)) deltaCeAfter3 += (curCeMap.get(st) || 0) - anchor.ceByStrike.get(st);
        }
      }
      const after3WriterBias =
        Math.abs(deltaPeAfter3 - deltaCeAfter3) > 5000
          ? deltaPeAfter3 > deltaCeAfter3
            ? "PUT_WRITERS_ACTIVE"
            : "CALL_WRITERS_ACTIVE"
          : "BALANCED";

      // Closing volume intensity (last 3 bars vs full day avg)
      const avgVol = futBars.length ? futBars.reduce((s, b) => s + (b.v || 0), 0) / futBars.length : 0;
      const lateBars = futBars.slice(-3);
      const lateVol = lateBars.length ? lateBars.reduce((s, b) => s + (b.v || 0), 0) / lateBars.length : 0;
      const volSurge3pm = avgVol > 0 ? Number((lateVol / avgVol).toFixed(2)) : 1;

      const buildupType = classifyFuturesBuildup(futIntradayPct, futOiDayChgPct);

      // Compute calibrated Institutional Carry Score (-15 .. +15)
      let futScore = 0;
      if (buildupType === "LONG_BUILDUP") futScore += 6;
      else if (buildupType === "SHORT_BUILDUP") futScore -= 6;
      else if (buildupType === "SHORT_COVERING") futScore += 3;
      else if (buildupType === "LONG_UNWINDING") futScore -= 3;

      // Post-3PM fresh Futures OI confirms big-player overnight carry
      if (futOiAfter3Pct >= 0.15) {
        futScore += futChgPct >= 0 ? 4 : -4;
      }
      // Basis expansion after 3 PM (> +8 NIFTY / > +25 BN/SENSEX) signals aggressive long carry
      const basisThresh = sym === "NIFTY" ? 8 : 25;
      if (basisDelta3pm >= basisThresh) futScore += 3;
      else if (basisDelta3pm <= -basisThresh) futScore -= 3;

      if (after3WriterBias === "PUT_WRITERS_ACTIVE") futScore += 2;
      else if (after3WriterBias === "CALL_WRITERS_ACTIVE") futScore -= 2;
      if (futBuyPct >= 58) futScore += 1;
      else if (futBuyPct <= 42) futScore -= 1;

      futScore = Math.max(-15, Math.min(15, Math.round(futScore)));

      out[sym] = {
        symbol: sym,
        tradingSymbol: con.tradingSymbol,
        expiry: con.expiry,
        futLtp: Number(futLtp.toFixed(2)),
        futPrevClose,
        futChgPct,
        futIntradayPct,
        futBasis,
        basisDelta3pm,
        futOi: curOi,
        futOiDayChgPct,
        futOiAfter3Pct,
        futBuyPct,
        volSurge3pm,
        buildupType,
        after3WriterBias,
        deltaPeAfter3,
        deltaCeAfter3,
        futScore,
        summary: `${buildupType} · Basis ${futBasis >= 0 ? "+" : ""}${futBasis} (Δ3PM ${basisDelta3pm >= 0 ? "+" : ""}${basisDelta3pm}) · OI 1D ${futOiDayChgPct >= 0 ? "+" : ""}${futOiDayChgPct}% / @3PM ${futOiAfter3Pct >= 0 ? "+" : ""}${futOiAfter3Pct}%`,
      };
    })
  );

  if (Object.keys(out).length) {
    _futFlowMemCache = { ts: now, mode, data: out };
  }
  return out;
}
