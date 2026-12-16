import { roundTick } from "../strategy.js";
import { getNseMasterLookup } from "./data_collector.js";

async function fetchBatchUpstoxQuotes(instrumentKeys = [], token = "") {
  const out = {};
  if (!token || !instrumentKeys.length) return out;
  const chunkSize = 150;
  const chunks = [];
  for (let i = 0; i < instrumentKeys.length; i += chunkSize) {
    chunks.push(instrumentKeys.slice(i, i + chunkSize));
  }

  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(chunk.join(","))}`;
        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
        if (!res.ok) return;
        const json = await res.json();
        for (const [k, row] of Object.entries(json?.data || {})) {
          const iKey = row?.instrument_token || k;
          const buyQ = Number(row?.total_buy_quantity || 0);
          const sellQ = Number(row?.total_sell_quantity || 0);
          const totQ = buyQ + sellQ;
          const ltp = Number(row?.last_price ?? 0);
          const netChg = Number(row?.net_change ?? 0);
          const ohlcClose = Number(row?.ohlc?.close ?? 0);
          const openPx = Number(row?.ohlc?.open ?? ltp);
          const prevClose = netChg !== 0 && ltp > 0 ? ltp - netChg : (ohlcClose && ohlcClose !== ltp ? ohlcClose : openPx || ltp);
          const hi = Number(row?.ohlc?.high ?? ltp);
          const lo = Number(row?.ohlc?.low ?? ltp);
          const chgPct = prevClose > 0 ? ((ltp - prevClose) / prevClose) * 100 : 0;
          const closePos = Math.round(((ltp - lo) / Math.max(0.01, hi - lo)) * 100);
          const entry = {
            instrumentKey: iKey,
            ltp,
            prevClose,
            open: Number(row?.ohlc?.open ?? ltp),
            high: hi,
            low: lo,
            volume: Number(row?.volume ?? 0),
            avgPrice: Number(row?.average_price ?? ltp),
            buyQty: buyQ,
            sellQty: sellQ,
            buyerPct: totQ > 0 ? Number(((buyQ / totQ) * 100).toFixed(1)) : 50,
            dayChgPct: Number(chgPct.toFixed(2)),
            closePos,
          };
          out[iKey] = entry;
          out[k] = entry;
        }
      } catch {
        // ignore failed quote chunk
      }
    })
  );
  return out;
}

async function fetchFullChainRaw(instrumentKey, token) {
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
    }

    return {
      expiry,
      pcr: totalCe > 0 ? Number((totalPe / totalCe).toFixed(2)) : 1.0,
      peMinusCeChgL: Number(((totalPeChg - totalCeChg) / 100_000).toFixed(2)),
      rows: raw,
    };
  } catch {
    return null;
  }
}

/**
 * Intelligent F&O Option Budget Screener:
 * 1) Batch-quotes all NSE F&O stocks (~220) to evaluate max allowed premium = budget / lotSize + live momentum/orderflow.
 * 2) Scans live Upstox Option Chains on top feasible & trending candidates.
 * 3) Ranks liquid strikes strictly <= maxBudgetRs by ATM proximity, momentum alignment, Delta, spread & OI buildup.
 */
export async function scanOptionContractsUnderBudget({
  maxBudgetRs = 1500,
  side = "BOTH",
  stockOnly = true,
  token = "",
} = {}) {
  const master = await getNseMasterLookup();
  const fnoList = Object.values(master).filter(
    (m) => m && m.hasOptions && m.instrumentKey && Number(m.lotSize) > 0 && (!stockOnly || !m.isIndex)
  );

  if (!token) {
    return {
      ok: false,
      maxBudgetRs,
      side,
      scannedFnoStocks: fnoList.length,
      chainsFetched: 0,
      qualifyingCount: 0,
      topPicks: [],
      error: "UPSTOX_ACCESS_TOKEN missing — cannot fetch live option chain premiums.",
    };
  }

  const keys = fnoList.map((m) => m.instrumentKey);
  const quotes = await fetchBatchUpstoxQuotes(keys, token);

  const rankedCandidates = [];
  for (const item of fnoList) {
    const q = quotes[item.instrumentKey];
    if (!q || !(q.ltp > 0)) continue;
    const maxPremAllowed = maxBudgetRs / item.lotSize;
    if (maxPremAllowed < 0.35) continue;

    const maxPremPctOfSpot = (maxPremAllowed / q.ltp) * 100;
    const bullMom =
      (q.dayChgPct > 0 ? q.dayChgPct * 3 : q.dayChgPct) +
      (q.closePos - 50) * 0.08 +
      (q.buyerPct - 50) * 0.15;
    const bearMom =
      (q.dayChgPct < 0 ? Math.abs(q.dayChgPct) * 3 : -q.dayChgPct) +
      (50 - q.closePos) * 0.08 +
      (50 - q.buyerPct) * 0.15;

    const dirMom = side === "CE" ? bullMom : side === "PE" ? bearMom : Math.max(bullMom, bearMom);
    // Combine premium feasibility (maxPremPctOfSpot) + live directional momentum
    const candidateScore = Math.min(8, maxPremPctOfSpot * 4.5) + dirMom;
    rankedCandidates.push({
      ...item,
      quote: q,
      maxPremAllowed: Number(maxPremAllowed.toFixed(2)),
      maxPremPctOfSpot: Number(maxPremPctOfSpot.toFixed(2)),
      bullMom,
      bearMom,
      candidateScore,
    });
  }

  // Sort by highest feasibility + momentum, inspect top 24 Option Chains in parallel batches of 6
  rankedCandidates.sort((a, b) => b.candidateScore - a.candidateScore);
  const shortlist = rankedCandidates.slice(0, 24);

  const qualifying = [];
  let chainsFetched = 0;
  let cheapestSeen = null;

  const batchSize = 6;
  for (let i = 0; i < shortlist.length; i += batchSize) {
    const chunk = shortlist.slice(i, i + batchSize);
    const results = await Promise.all(chunk.map((c) => fetchFullChainRaw(c.instrumentKey, token)));

    for (let j = 0; j < chunk.length; j++) {
      const cand = chunk[j];
      const chain = results[j];
      if (!chain?.rows?.length) continue;
      chainsFetched += 1;

      const spot = cand.quote.ltp;
      const sidesToScan = side === "CE" ? ["CE"] : side === "PE" ? ["PE"] : ["CE", "PE"];

      for (const row of chain.rows) {
        const strike = Number(row.strike_price);
        if (!(strike > 0)) continue;
        const distPct = Number(((Math.abs(strike - spot) / spot) * 100).toFixed(2));
        if (distPct > 14) continue;

        for (const optSide of sidesToScan) {
          const isCe = optSide === "CE";
          const md = isCe ? row.call_options?.market_data || {} : row.put_options?.market_data || {};
          const gk = isCe ? row.call_options?.option_greeks || {} : row.put_options?.option_greeks || {};
          const ltp = Number(md.ltp || 0);
          if (!(ltp >= 0.35)) continue;

          const lotCost = Number((ltp * cand.lotSize).toFixed(2));
          const oi = Number(md.oi || 0);
          const vol = Number(md.volume || 0);
          const bid = Number(md.bid_price || 0);
          const ask = Number(md.ask_price || 0);
          const spreadPct = ask > 0 && bid > 0 ? Number((((ask - bid) / ask) * 100).toFixed(2)) : 99;

          if (oi > 0 && (vol > 0 || (bid > 0 && ask > 0))) {
            if (!cheapestSeen || lotCost < cheapestSeen.lotCost) {
              cheapestSeen = {
                symbol: cand.symbol,
                strike,
                side: optSide,
                ltp,
                lotSize: cand.lotSize,
                lotCost,
                expiry: chain.expiry,
              };
            }
          }

          if (lotCost > maxBudgetRs) continue;
          if (!(oi > 0 && (vol > 0 || (bid > 0 && ask > 0)))) continue;
          if (bid > 0 && ask > 0 && spreadPct > 25) continue;

          const delta = Number(gk.delta || 0);
          const iv = Number(gk.iv || 0);
          const theta = Number(gk.theta || 0);

          // Score strike quality: reward close-to-spot, directional stock trend alignment, Delta, liquidity, and tight spread
          const trendAlign = isCe
            ? (cand.quote.dayChgPct > 0.3 ? 12 : cand.quote.dayChgPct < -0.5 ? -10 : 0) +
              (cand.quote.closePos >= 60 ? 6 : 0) +
              (cand.quote.buyerPct >= 53 ? 5 : 0) +
              (chain.pcr >= 1.0 ? 4 : chain.pcr < 0.75 ? -5 : 0)
            : (cand.quote.dayChgPct < -0.3 ? 12 : cand.quote.dayChgPct > 0.5 ? -10 : 0) +
              (cand.quote.closePos <= 40 ? 6 : 0) +
              (cand.quote.buyerPct <= 47 ? 5 : 0) +
              (chain.pcr <= 0.85 ? 4 : chain.pcr > 1.15 ? -5 : 0);

          const proxScore = Math.max(-15, 22 - distPct * 2.5);
          const deltaScore = Math.min(14, Math.abs(delta) * 40);
          const liqScore = Math.min(8, Math.log10(vol + 10) * 1.8) + (spreadPct < 6 ? 5 : spreadPct < 12 ? 2 : -4);
          const budgetFit = (lotCost / maxBudgetRs) * 6; // prefer substantial strike over ₹0.40 lottery ticket
          const pickScore = Number((trendAlign + proxScore + deltaScore + liqScore + budgetFit).toFixed(1));

          const sl = roundTick(Math.max(0.25, ltp * 0.72));
          const tp1 = roundTick(ltp * 1.45);
          const tp2 = roundTick(ltp * 1.9);

          qualifying.push({
            symbol: cand.symbol,
            name: cand.name,
            spotPrice: spot,
            dayChgPct: cand.quote.dayChgPct,
            closePos: cand.quote.closePos,
            buyerPct: cand.quote.buyerPct,
            expiry: chain.expiry,
            strike,
            side: optSide,
            ltp,
            lotSize: cand.lotSize,
            lotCost,
            maxPremAllowed: cand.maxPremAllowed,
            distFromSpotPct: distPct,
            delta: Number(delta.toFixed(3)),
            iv: Number(iv.toFixed(1)),
            theta: Number(theta.toFixed(2)),
            oi,
            chgOi: oi - Number(md.prev_oi || 0),
            vol,
            spreadPct: bid > 0 && ask > 0 ? spreadPct : null,
            pcr: chain.pcr,
            peMinusCeChgL: chain.peMinusCeChgL,
            sl,
            tp1,
            tp2,
            pickScore,
            rationale: `${cand.dayChgPct >= 0 ? "+" : ""}${cand.dayChgPct}% today · ${distPct}% OTM · Δ ${Math.abs(delta).toFixed(2)} · 1 Lot ₹${lotCost}`,
          });
        }
      }
    }
  }

  qualifying.sort((a, b) => b.pickScore - a.pickScore);

  // Pick diverse top strikes (best contract per top stock first, up to 8 contracts)
  const topPicks = [];
  const countBySym = new Map();
  for (const q of qualifying) {
    const c = countBySym.get(q.symbol) || 0;
    if (c >= 2) continue;
    countBySym.set(q.symbol, c + 1);
    topPicks.push({ rank: topPicks.length + 1, ...q });
    if (topPicks.length >= 8) break;
  }

  return {
    ok: true,
    maxBudgetRs,
    side,
    stockOnly,
    scannedFnoStocks: fnoList.length,
    liveQuotesCount: rankedCandidates.length,
    chainsFetched,
    qualifyingCount: qualifying.length,
    cheapestSeen,
    topPicks,
  };
}
