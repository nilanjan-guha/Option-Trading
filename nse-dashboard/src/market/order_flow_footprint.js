/**
 * Institutional Order-Flow Footprint & Level-2 Market Depth Engine (order_flow_footprint.js)
 *
 * Reveals what normal retail traders CANNOT see on a closed 5-minute candle:
 *   1. Level-2 5-level Order Book Depth (Index Futures + Option contracts via Upstox quotes):
 *        - Resting Bid Absorption Walls (buyers defending a price -> boom/bounce zone)
 *        - Resting Ask Supply Walls (sellers capping a price -> reversal or squeeze level)
 *        - Top-5 & Total Order-Book Imbalance (TBQ vs TSQ)
 *        - Institutional Avg Order Size (big lots/order vs retail small lots)
 *        - Wall Tracking across ticks: detects WALL_EATEN_BREAKOUT & SPOOF_PULL!
 *   2. 1-Minute Sub-Bar Volume Footprint INSIDE the 5-Minute Candle (Upstox V3 minutes/1):
 *        - Intra-Candle Point of Control (POC — heaviest volume price inside the current window)
 *        - Sub-Bar Delta & Late-Bar Acceleration (INITIATIVE_BUY / SELL vs EXHAUSTION_TRAP)
 *        - Absorption / Sweep & Reclaim (detects hidden institutional limit orders absorbing a flush
 *          BEFORE the 5-minute candle even closes — e.g. early entry instead of late breakout chase!)
 *   3. Unified Early-Entry & Reversal Verdict (`BOOM_UP`, `BOOM_DOWN`, `REVERSAL_UP`, `REVERSAL_DOWN`, `WAIT_WALL`, `NEUTRAL`)
 */

const _prevDepthState = new Map();

function roundPx(v) {
  return Number((Math.round(Number(v || 0) * 20) / 20).toFixed(2));
}

// Standard normal CDF Φ(z) (Abramowitz & Stegun 7.1.26, error < 1.5e-7) for BVC VPIN
function normalCdf(z) {
  const x = Math.max(-8, Math.min(8, Number(z || 0)));
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * ax);
  const erf =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-ax * ax);
  return 0.5 * (1 + sign * erf);
}

/**
 * Intraday Bulk Volume Classification (BVC) VPIN Toxicity Proxy over recent 1m bars.
 * Measures informed one-sided order-flow toxicity [0..1] + signed direction [-1..+1]
 * + High-Effort/Zero-Result absorption inflection (high VPIN + heavy vol + tight body).
 */
export function computeBvcVpin(raw1m = [], windowBars = 12) {
  const bars = normalizeUpstox1mBars(raw1m);
  if (bars.length < 6) return null;
  const win = bars.slice(-windowBars);
  const deltas = win.map((b) => b.c - b.o);
  const mean = deltas.reduce((s, d) => s + d, 0) / deltas.length;
  const variance = deltas.reduce((s, d) => s + (d - mean) ** 2, 0) / Math.max(1, deltas.length - 1);
  const sigma = Math.max(Math.sqrt(variance), 0.05);

  let sumAbsImb = 0;
  let sumSignedImb = 0;
  let sumVol = 0;
  for (let i = 0; i < win.length; i++) {
    const b = win[i];
    const v = Math.max(0, Number(b.v || 0));
    if (v <= 0) continue;
    const z = deltas[i] / sigma;
    const buyVol = v * normalCdf(z);
    const sellVol = v - buyVol;
    sumAbsImb += Math.abs(buyVol - sellVol);
    sumSignedImb += buyVol - sellVol;
    sumVol += v;
  }
  if (sumVol <= 0) return null;

  const vpin = Number(Math.max(0, Math.min(1, sumAbsImb / sumVol)).toFixed(3));
  const vpinSigned = Number(Math.max(-1, Math.min(1, sumSignedImb / sumVol)).toFixed(3));

  const last = win[win.length - 1];
  const avgVol = win.slice(0, -1).reduce((s, b) => s + Number(b.v || 0), 0) / Math.max(1, win.length - 1);
  const rng = Math.max(last.h - last.l, 0.05);
  const bodyRatio = Math.abs(last.c - last.o) / rng;
  const lastVolX = avgVol > 0 ? last.v / avgVol : 1;
  const absorptionInflection = vpin >= 0.58 && lastVolX >= 1.45 && bodyRatio <= 0.35;

  return { vpin, vpinSigned, absorptionInflection, lastVolX: Number(lastVolX.toFixed(2)), barsUsed: win.length };
}

function normalizeUpstox1mBars(raw = []) {
  if (!Array.isArray(raw)) return [];
  // Upstox returns newest-first: [ts, o, h, l, c, vol, oi]
  const out = raw
    .map((c) => ({
      ts: String(c[0] || ""),
      o: Number(c[1] || 0),
      h: Number(c[2] || 0),
      l: Number(c[3] || 0),
      c: Number(c[4] || 0),
      v: Number(c[5] || 0),
      oi: Number(c[6] || 0),
    }))
    .filter((b) => b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0);
  // Ensure chronological order (oldest -> newest)
  if (out.length >= 2 && out[0].ts > out[out.length - 1].ts) out.reverse();
  return out;
}

/**
 * Analyze 5-level Bid/Ask Depth from Upstox `/v2/market-quote/quotes` on Futures or Options.
 */
export function analyzeOrderBookDepth(quoteRow, key = "UNKNOWN", lotSize = 1) {
  if (!quoteRow || !quoteRow.last_price) return null;
  const ltp = Number(quoteRow.last_price || 0);
  const tbq = Number(quoteRow.total_buy_quantity || 0);
  const tsq = Number(quoteRow.total_sell_quantity || 0);
  const totBook = tbq + tsq;
  const totalBuyPct = totBook > 0 ? Number(((tbq / totBook) * 100).toFixed(1)) : 50;

  const buys = Array.isArray(quoteRow.depth?.buy) ? quoteRow.depth.buy.filter((x) => Number(x.price) > 0 && Number(x.quantity) > 0) : [];
  const sells = Array.isArray(quoteRow.depth?.sell) ? quoteRow.depth.sell.filter((x) => Number(x.price) > 0 && Number(x.quantity) > 0) : [];
  const top5BuyQty = buys.reduce((s, x) => s + Number(x.quantity || 0), 0);
  const top5SellQty = sells.reduce((s, x) => s + Number(x.quantity || 0), 0);
  const top5Tot = top5BuyQty + top5SellQty;
  const top5BuyPct = top5Tot > 0 ? Number(((top5BuyQty / top5Tot) * 100).toFixed(1)) : 50;

  const avgBuyLvl = buys.length ? top5BuyQty / buys.length : 0;
  const avgSellLvl = sells.length ? top5SellQty / sells.length : 0;

  const mapLevel = (lv, avgLvl, maxQty, side) => {
    const qty = Number(lv.quantity || 0);
    const orders = Math.max(1, Number(lv.orders || 1));
    const avgPerOrder = qty / orders;
    const avgLotsPerOrder = lotSize > 0 ? Number((avgPerOrder / lotSize).toFixed(1)) : Number(avgPerOrder.toFixed(1));
    const dominance = avgLvl > 0 ? Number((qty / avgLvl).toFixed(2)) : 1;
    const isWall = dominance >= 1.75 || (qty >= top5Tot * 0.24 && qty > 0);
    return {
      side,
      price: roundPx(lv.price),
      qty,
      orders,
      avgLotsPerOrder,
      dominance,
      isWall,
      institutional: avgLotsPerOrder >= 4,
      distPct: ltp > 0 ? Number((((Number(lv.price) - ltp) / ltp) * 100).toFixed(3)) : 0,
      pctOfMax: maxQty > 0 ? Math.round((qty / maxQty) * 100) : 0,
    };
  };

  const maxBookQty = Math.max(
    1,
    ...buys.map((x) => Number(x.quantity || 0)),
    ...sells.map((x) => Number(x.quantity || 0))
  );
  const bidLevels = buys.slice(0, 5).map((lv) => mapLevel(lv, avgBuyLvl, maxBookQty, "BID"));
  const askLevels = sells.slice(0, 5).map((lv) => mapLevel(lv, avgSellLvl, maxBookQty, "ASK"));

  const pickWall = (levels) => {
    if (!levels.length) return null;
    let best = levels[0];
    for (const lv of levels) {
      if (lv.qty > best.qty) best = lv;
    }
    return best;
  };

  const bidWall = pickWall(bidLevels);
  const askWall = pickWall(askLevels);

  // Detect wall pulls (spoofing) or wall-eaten breakouts vs previous tick
  const prev = _prevDepthState.get(key);
  let wallEvent = null;
  if (prev && Date.now() - prev.ts < 90_000) {
    if (prev.askWall?.isWall && prev.askWall.price > 0) {
      const stillThere = sells.find((s) => Math.abs(Number(s.price) - prev.askWall.price) <= 0.05);
      if (ltp > prev.askWall.price && (!stillThere || Number(stillThere.quantity) < prev.askWall.qty * 0.4)) {
        wallEvent = { type: "ASK_WALL_EATEN_BREAKOUT", price: prev.askWall.price, prevQty: prev.askWall.qty };
      } else if (ltp < prev.askWall.price && (!stillThere || Number(stillThere.quantity) < prev.askWall.qty * 0.35)) {
        wallEvent = { type: "ASK_SPOOF_PULL", price: prev.askWall.price, prevQty: prev.askWall.qty };
      }
    }
    if (!wallEvent && prev.bidWall?.isWall && prev.bidWall.price > 0) {
      const stillThere = buys.find((b) => Math.abs(Number(b.price) - prev.bidWall.price) <= 0.05);
      if (ltp < prev.bidWall.price && (!stillThere || Number(stillThere.quantity) < prev.bidWall.qty * 0.4)) {
        wallEvent = { type: "BID_WALL_EATEN_BREAKDOWN", price: prev.bidWall.price, prevQty: prev.bidWall.qty };
      } else if (ltp > prev.bidWall.price && (!stillThere || Number(stillThere.quantity) < prev.bidWall.qty * 0.35)) {
        wallEvent = { type: "BID_SPOOF_PULL", price: prev.bidWall.price, prevQty: prev.bidWall.qty };
      }
    }
  }

  const bestBid = buys[0] ? Number(buys[0].price) : ltp;
  const bestAsk = sells[0] ? Number(sells[0].price) : ltp;
  const bestBidQty = buys[0] ? Number(buys[0].quantity || 0) : 0;
  const bestAskQty = sells[0] ? Number(sells[0].quantity || 0) : 0;
  const midPrice = bestAsk > bestBid ? (bestBid + bestAsk) * 0.5 : ltp;
  const spreadAbs = Math.max(0, bestAsk - bestBid);
  const spreadPct = ltp > 0 && bestAsk > bestBid ? Number(((spreadAbs / ltp) * 100).toFixed(3)) : 0;

  // Stoikov (2018) Level-1 Order Book Imbalance (OBI) & Volume-Weighted Micro-Price
  const l1Tot = bestBidQty + bestAskQty;
  const obiL1 = l1Tot > 0 ? Number((bestBidQty / l1Tot).toFixed(3)) : 0.5;
  const microPrice = l1Tot > 0 && spreadAbs > 0
    ? Number(((bestBidQty * bestAsk + bestAskQty * bestBid) / l1Tot).toFixed(2))
    : roundPx(midPrice);
  const microEdgePct = midPrice > 0 ? Number((((microPrice - midPrice) / midPrice) * 100).toFixed(4)) : 0;
  const microEdgeTicks = spreadAbs > 0 ? Number(((microPrice - midPrice) / spreadAbs).toFixed(3)) : 0;

  // Cont-Kukanov-Stoikov (2014) Level-1 Order Flow Imbalance (OFI)
  let deltaOfi = 0;
  let ofiHistory = Array.isArray(prev?.ofiHistory) ? [...prev.ofiHistory] : [];
  if (prev && Date.now() - prev.ts < 90_000 && prev.bestBid > 0 && prev.bestAsk > 0) {
    const dBid = bestBid > prev.bestBid
      ? bestBidQty
      : bestBid === prev.bestBid
        ? bestBidQty - prev.bestBidQty
        : -prev.bestBidQty;
    const dAsk = bestAsk < prev.bestAsk
      ? bestAskQty
      : bestAsk === prev.bestAsk
        ? bestAskQty - prev.bestAskQty
        : -prev.bestAskQty;
    deltaOfi = Math.round(dBid - dAsk);
    ofiHistory.push(deltaOfi);
    if (ofiHistory.length > 8) ofiHistory = ofiHistory.slice(-8);
  }
  const rollingOfi = Math.round(ofiHistory.reduce((s, x) => s + x, 0));
  const ofiNorm = Number(Math.max(-1, Math.min(1, rollingOfi / Math.max(top5Tot, 1))).toFixed(3));

  _prevDepthState.set(key, {
    ts: Date.now(),
    ltp,
    bidWall,
    askWall,
    totalBuyPct,
    top5BuyPct,
    bestBid,
    bestBidQty,
    bestAsk,
    bestAskQty,
    ofiHistory,
  });

  let bookBias = "BALANCED";
  if (totalBuyPct >= 60 && top5BuyPct >= 56) bookBias = "HEAVY_BUYERS";
  else if (totalBuyPct <= 40 && top5BuyPct <= 44) bookBias = "HEAVY_SELLERS";
  else if (totalBuyPct >= 57) bookBias = "BUYERS_LEAN";
  else if (totalBuyPct <= 43) bookBias = "SELLERS_LEAN";

  return {
    key,
    ltp: roundPx(ltp),
    tbq,
    tsq,
    totalBuyPct,
    top5BuyQty,
    top5SellQty,
    top5BuyPct,
    spreadPct,
    obiL1,
    microPrice,
    microEdgePct,
    microEdgeTicks,
    deltaOfi,
    rollingOfi,
    ofiNorm,
    bookBias,
    bidWall,
    askWall,
    bidLevels,
    askLevels,
    wallEvent,
  };
}

/**
 * Analyze 1-minute sub-bars inside the latest 5-minute candle window:
 * detects exact POC, aggressive delta build, institutional absorption, and sweep-and-reclaim.
 */
export function analyzeSubBarFootprint(raw1m = [], windowBars = 6) {
  const bars = normalizeUpstox1mBars(raw1m);
  if (bars.length < 8) return null;

  const recent = bars.slice(-windowBars);
  const baseline = bars.slice(Math.max(0, bars.length - 30), Math.max(1, bars.length - windowBars));
  const avgVol = baseline.length
    ? baseline.reduce((s, b) => s + Number(b.v || 0), 0) / baseline.length
    : recent.reduce((s, b) => s + Number(b.v || 0), 0) / Math.max(1, recent.length);
  const avgRange = baseline.length
    ? baseline.reduce((s, b) => s + Math.max(b.h - b.l, 0.05), 0) / baseline.length
    : 1;

  // Approximate intra-bar buy/sell delta per 1m sub-bar + build Volume-at-Price POC histogram
  let totalBuyVol = 0;
  let totalSellVol = 0;
  let totalVol = 0;
  let earlyDelta = 0;
  let lateDelta = 0;
  const priceBins = new Map();
  const recentBars = [];
  let absorptionBull = null;
  let absorptionBear = null;

  const midIdx = Math.floor(recent.length / 2);
  const hiAll = Math.max(...recent.map((b) => b.h));
  const loAll = Math.min(...recent.map((b) => b.l));
  const binStep = Math.max(0.05, roundPx((hiAll - loAll) / 8 || 0.5));

  for (let i = 0; i < recent.length; i++) {
    const b = recent[i];
    const rng = Math.max(b.h - b.l, 0.05);
    const body = Math.abs(b.c - b.o);
    const buyRatio = Math.max(0, Math.min(1, 0.5 + ((b.c - (b.h + b.l) * 0.5) / rng) * 0.5));
    const bv = b.v * buyRatio;
    const sv = b.v * (1 - buyRatio);
    const delta = bv - sv;
    totalBuyVol += bv;
    totalSellVol += sv;
    totalVol += b.v;
    if (i < midIdx) earlyDelta += delta;
    else lateDelta += delta;

    // Bin volume + directional delta around typical price (Volume-at-Price footprint)
    const tp = (b.h + b.l + b.c) / 3;
    const binPx = roundPx(Math.round(tp / binStep) * binStep);
    const curBin = priceBins.get(binPx) || { buyVol: 0, sellVol: 0, totalVol: 0 };
    curBin.buyVol += bv;
    curBin.sellVol += sv;
    curBin.totalVol += b.v;
    priceBins.set(binPx, curBin);

    const volRatio1m = avgVol > 0 ? b.v / avgVol : 1;
    const lowWick = Math.min(b.o, b.c) - b.l;
    const upWick = b.h - Math.max(b.o, b.c);

    // Bullish absorption: heavy 1m volume flush absorbed at low (long lower wick or tiny body + next bar reclaims!)
    let barAbsorb = null;
    const nextBar = recent[i + 1];
    if (volRatio1m >= 1.65 && (lowWick / rng >= 0.42 || (body / rng <= 0.35 && b.l <= loAll + rng * 0.25))) {
      const reclaimed = nextBar ? nextBar.c > (b.h + b.l) * 0.5 : b.c > (b.h + b.l) * 0.5;
      if (reclaimed) {
        absorptionBull = { ts: b.ts.slice(11, 16), price: roundPx(b.l), volX: Number(volRatio1m.toFixed(2)), reclaimPx: roundPx(nextBar ? nextBar.c : b.c) };
        barAbsorb = "BULL";
      }
    }
    // Bearish absorption: heavy 1m volume spike rejected at high
    if (volRatio1m >= 1.65 && (upWick / rng >= 0.42 || (body / rng <= 0.35 && b.h >= hiAll - rng * 0.25))) {
      const rejected = nextBar ? nextBar.c < (b.h + b.l) * 0.5 : b.c < (b.h + b.l) * 0.5;
      if (rejected) {
        absorptionBear = { ts: b.ts.slice(11, 16), price: roundPx(b.h), volX: Number(volRatio1m.toFixed(2)), rejectPx: roundPx(nextBar ? nextBar.c : b.c) };
        barAbsorb = barAbsorb || "BEAR";
      }
    }
    recentBars.push({
      ts: b.ts.slice(11, 16),
      o: roundPx(b.o),
      h: roundPx(b.h),
      l: roundPx(b.l),
      c: roundPx(b.c),
      v: Math.round(b.v),
      oi: Math.round(b.oi),
      buyPct: Math.round(buyRatio * 100),
      delta: Math.round(delta),
      volX: Number(volRatio1m.toFixed(2)),
      absorb: barAbsorb,
    });
  }

  let pocPrice = recent[recent.length - 1].c;
  let pocVol = -1;
  for (const [px, bin] of priceBins.entries()) {
    if (bin.totalVol > pocVol) {
      pocVol = bin.totalVol;
      pocPrice = px;
    }
  }
  const priceLevels = [...priceBins.entries()]
    .map(([price, bin]) => ({
      price,
      buyVol: Math.round(bin.buyVol),
      sellVol: Math.round(bin.sellVol),
      totalVol: Math.round(bin.totalVol),
      delta: Math.round(bin.buyVol - bin.sellVol),
      buyPct: bin.totalVol > 0 ? Math.round((bin.buyVol / bin.totalVol) * 100) : 50,
      isPoc: price === pocPrice,
      pctOfMax: pocVol > 0 ? Math.round((bin.totalVol / pocVol) * 100) : 0,
    }))
    .sort((a, b) => b.price - a.price)
    .slice(0, 8);

  const last = recent[recent.length - 1];
  const footprintBuyerPct = totalVol > 0 ? Math.round((totalBuyVol / totalVol) * 100) : 50;
  const volBurstX = avgVol > 0 ? Number(((totalVol / recent.length) / avgVol).toFixed(2)) : 1;
  const oiDelta = recent.length >= 2 ? recent[recent.length - 1].oi - recent[0].oi : 0;

  // Sweep & Reclaim inside current 6-bar 1m window (just like 12:18 dump -> 12:19 reclaim -> 12:20 boom!)
  const priorBars = bars.slice(Math.max(0, bars.length - 25), bars.length - 3);
  const priorLow = priorBars.length ? Math.min(...priorBars.map((b) => b.l)) : loAll;
  const priorHigh = priorBars.length ? Math.max(...priorBars.map((b) => b.h)) : hiAll;
  const sweptLowAndReclaimed = loAll < priorLow && last.c > priorLow && lateDelta > 0;
  const sweptHighAndRejected = hiAll > priorHigh && last.c < priorHigh && lateDelta < 0;

  let pattern = "NORMAL_FLOW";
  let signalBias = "NEUTRAL";
  if (sweptLowAndReclaimed || (absorptionBull && last.c >= pocPrice)) {
    pattern = sweptLowAndReclaimed ? "SWEEP_RECLAIM_BULL" : "ABSORPTION_BULL";
    signalBias = "BULLISH";
  } else if (sweptHighAndRejected || (absorptionBear && last.c <= pocPrice)) {
    pattern = sweptHighAndRejected ? "SWEEP_REJECT_BEAR" : "ABSORPTION_BEAR";
    signalBias = "BEARISH";
  } else if (footprintBuyerPct >= 62 && lateDelta > earlyDelta && last.c > pocPrice && volBurstX >= 1.2) {
    pattern = "INITIATIVE_BUY_BUILD";
    signalBias = "BULLISH";
  } else if (footprintBuyerPct <= 38 && lateDelta < earlyDelta && last.c < pocPrice && volBurstX >= 1.2) {
    pattern = "INITIATIVE_SELL_BUILD";
    signalBias = "BEARISH";
  } else if (earlyDelta > 0 && lateDelta < -Math.abs(earlyDelta) * 0.5 && last.c < pocPrice) {
    pattern = "BULL_EXHAUSTION_TRAP";
    signalBias = "BEARISH";
  } else if (earlyDelta < 0 && lateDelta > Math.abs(earlyDelta) * 0.5 && last.c > pocPrice) {
    pattern = "BEAR_EXHAUSTION_TRAP";
    signalBias = "BULLISH";
  }

  return {
    lastTs: last.ts,
    lastClose: roundPx(last.c),
    pocPrice: roundPx(pocPrice),
    abovePoc: last.c >= pocPrice,
    footprintBuyerPct,
    volBurstX,
    earlyDelta: Math.round(earlyDelta),
    lateDelta: Math.round(lateDelta),
    oiDelta: Math.round(oiDelta),
    absorptionBull,
    absorptionBear,
    sweptLowAndReclaimed,
    sweptHighAndRejected,
    rangeVsAvg: avgRange > 0 ? Number(((hiAll - loAll) / avgRange).toFixed(2)) : 1,
    pattern,
    signalBias,
    vpin: computeBvcVpin(raw1m, 12),
    priceLevels,
    recentBars,
  };
}

/**
 * Aggregate 1-minute Upstox sub-bars into true IST 5-minute entry candles while preserving
 * EXACT sub-bar buy/sell volume delta (much more accurate than single-bar OHLC estimation).
 */
export function aggregate1mTo5mBars(raw1m = []) {
  const bars1m = normalizeUpstox1mBars(raw1m);
  if (!bars1m.length) return [];

  const buckets = new Map();
  for (const b of bars1m) {
    // Expected ISO timestamp e.g. "2026-12-21T15:27:00+05:30"
    const m = b.ts.match(/^(\d{4}-\d{2}-\d{2}T\d{2}):(\d{2})/);
    if (!m) continue;
    const min5 = String(Math.floor(Number(m[2]) / 5) * 5).padStart(2, "0");
    const bucketKey = `${m[1]}:${min5}:00`;
    const rng = Math.max(b.h - b.l, 0.05);
    const buyRatio = Math.max(0, Math.min(1, 0.5 + ((b.c - (b.h + b.l) * 0.5) / rng) * 0.5));
    const bv = b.v * buyRatio;
    const sv = b.v * (1 - buyRatio);

    const cur = buckets.get(bucketKey);
    if (!cur) {
      buckets.set(bucketKey, {
        ts: `${bucketKey}+05:30`,
        o: b.o,
        h: b.h,
        l: b.l,
        c: b.c,
        v: b.v,
        oi: b.oi,
        buyVol: bv,
        sellVol: sv,
        subBars: 1,
      });
    } else {
      cur.h = Math.max(cur.h, b.h);
      cur.l = Math.min(cur.l, b.l);
      cur.c = b.c;
      cur.v += b.v;
      cur.oi = b.oi;
      cur.buyVol += bv;
      cur.sellVol += sv;
      cur.subBars += 1;
    }
  }

  return [...buckets.values()].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

/**
 * Analyze 5-minute entry candles built from 1-minute sub-bars (aligned with 5m ORB/entry engine).
 */
export function analyze5mFootprint(raw1m = [], windowBars = 6) {
  const bars = aggregate1mTo5mBars(raw1m);
  if (bars.length < 3) return null;
  const recent = bars.slice(-windowBars);
  const baseline = bars.slice(Math.max(0, bars.length - 20), Math.max(1, bars.length - windowBars));
  const avgVol = baseline.length
    ? baseline.reduce((s, b) => s + Number(b.v || 0), 0) / baseline.length
    : recent.reduce((s, b) => s + Number(b.v || 0), 0) / Math.max(1, recent.length);
  const avgRange = baseline.length
    ? baseline.reduce((s, b) => s + Math.max(b.h - b.l, 0.05), 0) / baseline.length
    : 1;

  let totalBuyVol = 0;
  let totalSellVol = 0;
  let totalVol = 0;
  let earlyDelta = 0;
  let lateDelta = 0;
  const priceBins = new Map();
  const recentBars = [];
  let absorptionBull = null;
  let absorptionBear = null;

  const midIdx = Math.floor(recent.length / 2);
  const hiAll = Math.max(...recent.map((b) => b.h));
  const loAll = Math.min(...recent.map((b) => b.l));
  const binStep = Math.max(0.05, roundPx((hiAll - loAll) / 8 || 0.5));

  for (let i = 0; i < recent.length; i++) {
    const b = recent[i];
    const rng = Math.max(b.h - b.l, 0.05);
    const body = Math.abs(b.c - b.o);
    const bv = b.buyVol;
    const sv = b.sellVol;
    const delta = bv - sv;
    const buyRatio = b.v > 0 ? bv / b.v : 0.5;
    totalBuyVol += bv;
    totalSellVol += sv;
    totalVol += b.v;
    if (i < midIdx) earlyDelta += delta;
    else lateDelta += delta;

    // Bin each 5m bar across its OHLC typical price (Volume-at-Price footprint)
    const tp = (b.h + b.l + b.c) / 3;
    const binPx = roundPx(Math.round(tp / binStep) * binStep);
    const curBin = priceBins.get(binPx) || { buyVol: 0, sellVol: 0, totalVol: 0 };
    curBin.buyVol += bv;
    curBin.sellVol += sv;
    curBin.totalVol += b.v;
    priceBins.set(binPx, curBin);

    const volRatio5m = avgVol > 0 ? b.v / avgVol : 1;
    const lowWick = Math.min(b.o, b.c) - b.l;
    const upWick = b.h - Math.max(b.o, b.c);
    const nextBar = recent[i + 1];
    let barAbsorb = null;

    if (volRatio5m >= 1.45 && (lowWick / rng >= 0.38 || (body / rng <= 0.35 && b.l <= loAll + rng * 0.25))) {
      const reclaimed = nextBar ? nextBar.c > (b.h + b.l) * 0.5 : b.c > (b.h + b.l) * 0.5;
      if (reclaimed) {
        absorptionBull = { ts: b.ts.slice(11, 16), price: roundPx(b.l), volX: Number(volRatio5m.toFixed(2)), reclaimPx: roundPx(nextBar ? nextBar.c : b.c) };
        barAbsorb = "BULL";
      }
    }
    if (volRatio5m >= 1.45 && (upWick / rng >= 0.38 || (body / rng <= 0.35 && b.h >= hiAll - rng * 0.25))) {
      const rejected = nextBar ? nextBar.c < (b.h + b.l) * 0.5 : b.c < (b.h + b.l) * 0.5;
      if (rejected) {
        absorptionBear = { ts: b.ts.slice(11, 16), price: roundPx(b.h), volX: Number(volRatio5m.toFixed(2)), rejectPx: roundPx(nextBar ? nextBar.c : b.c) };
        barAbsorb = barAbsorb || "BEAR";
      }
    }

    recentBars.push({
      ts: b.ts.slice(11, 16),
      o: roundPx(b.o),
      h: roundPx(b.h),
      l: roundPx(b.l),
      c: roundPx(b.c),
      v: Math.round(b.v),
      oi: Math.round(b.oi),
      buyPct: Math.round(buyRatio * 100),
      delta: Math.round(delta),
      volX: Number(volRatio5m.toFixed(2)),
      absorb: barAbsorb,
      subBars: b.subBars,
    });
  }

  let pocPrice = recent[recent.length - 1].c;
  let pocVol = -1;
  for (const [px, bin] of priceBins.entries()) {
    if (bin.totalVol > pocVol) {
      pocVol = bin.totalVol;
      pocPrice = px;
    }
  }
  const priceLevels = [...priceBins.entries()]
    .map(([price, bin]) => ({
      price,
      buyVol: Math.round(bin.buyVol),
      sellVol: Math.round(bin.sellVol),
      totalVol: Math.round(bin.totalVol),
      delta: Math.round(bin.buyVol - bin.sellVol),
      buyPct: bin.totalVol > 0 ? Math.round((bin.buyVol / bin.totalVol) * 100) : 50,
      isPoc: price === pocPrice,
      pctOfMax: pocVol > 0 ? Math.round((bin.totalVol / pocVol) * 100) : 0,
    }))
    .sort((a, b) => b.price - a.price)
    .slice(0, 8);

  const last = recent[recent.length - 1];
  const footprintBuyerPct = totalVol > 0 ? Math.round((totalBuyVol / totalVol) * 100) : 50;
  const volBurstX = avgVol > 0 ? Number(((totalVol / recent.length) / avgVol).toFixed(2)) : 1;
  const oiDelta = recent.length >= 2 ? recent[recent.length - 1].oi - recent[0].oi : 0;

  const priorBars = bars.slice(Math.max(0, bars.length - 18), Math.max(0, bars.length - 2));
  const priorLow = priorBars.length ? Math.min(...priorBars.map((b) => b.l)) : loAll;
  const priorHigh = priorBars.length ? Math.max(...priorBars.map((b) => b.h)) : hiAll;
  const sweptLowAndReclaimed = loAll < priorLow && last.c > priorLow && lateDelta > 0;
  const sweptHighAndRejected = hiAll > priorHigh && last.c < priorHigh && lateDelta < 0;

  let pattern = "NORMAL_FLOW";
  let signalBias = "NEUTRAL";
  if (sweptLowAndReclaimed || (absorptionBull && last.c >= pocPrice)) {
    pattern = sweptLowAndReclaimed ? "SWEEP_RECLAIM_BULL" : "ABSORPTION_BULL";
    signalBias = "BULLISH";
  } else if (sweptHighAndRejected || (absorptionBear && last.c <= pocPrice)) {
    pattern = sweptHighAndRejected ? "SWEEP_REJECT_BEAR" : "ABSORPTION_BEAR";
    signalBias = "BEARISH";
  } else if (footprintBuyerPct >= 58 && lateDelta > earlyDelta && last.c > pocPrice && volBurstX >= 1.1) {
    pattern = "INITIATIVE_BUY_BUILD";
    signalBias = "BULLISH";
  } else if (footprintBuyerPct <= 42 && lateDelta < earlyDelta && last.c < pocPrice && volBurstX >= 1.1) {
    pattern = "INITIATIVE_SELL_BUILD";
    signalBias = "BEARISH";
  } else if (earlyDelta > 0 && lateDelta < -Math.abs(earlyDelta) * 0.5 && last.c < pocPrice) {
    pattern = "BULL_EXHAUSTION_TRAP";
    signalBias = "BEARISH";
  } else if (earlyDelta < 0 && lateDelta > Math.abs(earlyDelta) * 0.5 && last.c > pocPrice) {
    pattern = "BEAR_EXHAUSTION_TRAP";
    signalBias = "BULLISH";
  }

  return {
    timeframe: "5m",
    lastTs: last.ts,
    lastClose: roundPx(last.c),
    pocPrice: roundPx(pocPrice),
    abovePoc: last.c >= pocPrice,
    footprintBuyerPct,
    volBurstX,
    earlyDelta: Math.round(earlyDelta),
    lateDelta: Math.round(lateDelta),
    oiDelta: Math.round(oiDelta),
    absorptionBull,
    absorptionBear,
    sweptLowAndReclaimed,
    sweptHighAndRejected,
    rangeVsAvg: avgRange > 0 ? Number(((hiAll - loAll) / avgRange).toFixed(2)) : 1,
    pattern,
    signalBias,
    priceLevels,
    recentBars,
  };
}

/**
 * Fuse Futures L2 Depth + Futures 5m/1m Footprint + Option L2 Depth + Option 5m/1m Footprint
 * into one actionable Early-Entry / Boom / Reversal snapshot (5m entry alignment weighted higher).
 */
export function buildUnifiedOrderFlowIntel({
  symbol,
  futContract = null,
  futDepth = null,
  futFootprint = null,
  futFootprint5m = null,
  optDepth = null,
  optFootprint = null,
  optFootprint5m = null,
  optContract = null,
  ceContract = null,
  ceDepth = null,
  ceFootprint = null,
  ceFootprint5m = null,
  peContract = null,
  peDepth = null,
  peFootprint = null,
  peFootprint5m = null,
}) {
  let score = 0;
  const clues = [];

  if (futDepth) {
    if (futDepth.bookBias === "HEAVY_BUYERS") { score += 18; clues.push(`Fut Book ${futDepth.totalBuyPct}% Buy`); }
    else if (futDepth.bookBias === "HEAVY_SELLERS") { score -= 18; clues.push(`Fut Book ${(100 - futDepth.totalBuyPct).toFixed(0)}% Sell`); }
    if (futDepth.wallEvent?.type === "ASK_WALL_EATEN_BREAKOUT") { score += 22; clues.push(`Fut Ask Wall Eaten @ ${futDepth.wallEvent.price}`); }
    if (futDepth.wallEvent?.type === "BID_WALL_EATEN_BREAKDOWN") { score -= 22; clues.push(`Fut Bid Wall Eaten @ ${futDepth.wallEvent.price}`); }
    if (futDepth.bidWall?.isWall && futDepth.bidWall.institutional) clues.push(`Fut Bid Wall ${futDepth.bidWall.qty} @ ${futDepth.bidWall.price}`);
    if (futDepth.askWall?.isWall && futDepth.askWall.institutional) clues.push(`Fut Ask Wall ${futDepth.askWall.qty} @ ${futDepth.askWall.price}`);
  }

  // Primary structural weight: 5m entry candle footprint
  if (futFootprint5m) {
    if (futFootprint5m.signalBias === "BULLISH") { score += 24; clues.push(`Fut 5m ${futFootprint5m.pattern} (POC ${futFootprint5m.pocPrice})`); }
    else if (futFootprint5m.signalBias === "BEARISH") { score -= 24; clues.push(`Fut 5m ${futFootprint5m.pattern} (POC ${futFootprint5m.pocPrice})`); }
  }
  // Secondary early-trigger weight: 1m sub-bar X-ray inside the current 5m bar
  if (futFootprint) {
    if (futFootprint.signalBias === "BULLISH") { score += 12; clues.push(`Fut 1m ${futFootprint.pattern}`); }
    else if (futFootprint.signalBias === "BEARISH") { score -= 12; clues.push(`Fut 1m ${futFootprint.pattern}`); }
    if (futFootprint.absorptionBull) clues.push(`Fut Absorbed @ ${futFootprint.absorptionBull.price} (${futFootprint.absorptionBull.volX}xV)`);
    if (futFootprint.absorptionBear) clues.push(`Fut Rejected @ ${futFootprint.absorptionBear.price} (${futFootprint.absorptionBear.volX}xV)`);
  }

  let optScore = 0;
  if (optDepth) {
    if (optDepth.totalBuyPct >= 60) { optScore += 18; clues.push(`Opt Book ${optDepth.totalBuyPct}% Buy`); }
    else if (optDepth.totalBuyPct <= 40) { optScore -= 18; clues.push(`Opt Book ${(100 - optDepth.totalBuyPct).toFixed(0)}% Sell`); }
    if (optDepth.bidWall?.isWall) clues.push(`Opt Bid Wall ${optDepth.bidWall.qty} @ ₹${optDepth.bidWall.price}`);
    if (optDepth.askWall?.isWall) clues.push(`Opt Ask Wall ${optDepth.askWall.qty} @ ₹${optDepth.askWall.price}`);
  }

  if (optFootprint5m) {
    if (optFootprint5m.signalBias === "BULLISH") { optScore += 22; clues.push(`Opt 5m ${optFootprint5m.pattern} (POC ₹${optFootprint5m.pocPrice})`); }
    else if (optFootprint5m.signalBias === "BEARISH") { optScore -= 22; clues.push(`Opt 5m ${optFootprint5m.pattern} (POC ₹${optFootprint5m.pocPrice})`); }
  }
  if (optFootprint) {
    if (optFootprint.signalBias === "BULLISH") { optScore += 10; clues.push(`Opt 1m ${optFootprint.pattern}`); }
    else if (optFootprint.signalBias === "BEARISH") { optScore -= 10; clues.push(`Opt 1m ${optFootprint.pattern}`); }
  }

  const netDirectional = Math.max(-100, Math.min(100, Math.round(score)));
  const primaryPat = futFootprint5m?.pattern || futFootprint?.pattern;
  const verdict =
    netDirectional >= 32
      ? "EARLY_BOOM_UP"
      : netDirectional <= -32
        ? "EARLY_BOOM_DOWN"
        : primaryPat === "BULL_EXHAUSTION_TRAP"
          ? "REVERSAL_DOWN_RISK"
          : primaryPat === "BEAR_EXHAUSTION_TRAP"
            ? "REVERSAL_UP_WATCH"
            : optScore >= 25
              ? "OPT_ACCUMULATING"
              : optScore <= -25
                ? "OPT_SUPPLY"
                : "BALANCED";

  const boomTriggerPx = optFootprint5m?.pocPrice || optFootprint?.pocPrice || optDepth?.askWall?.price || null;
  const defendSupportPx = optDepth?.bidWall?.price || optFootprint5m?.absorptionBull?.price || optFootprint?.absorptionBull?.price || null;
  const supplyWallPx = optDepth?.askWall?.price || optFootprint5m?.absorptionBear?.price || optFootprint?.absorptionBear?.price || null;

  // Option B: Situational PRE-MOVE WATCH (WATCH ONLY — NEVER auto-enters mid-candle!)
  // Synthesizes Cont-Kukanov-Stoikov OFI + Stoikov Micro-Price + BVC VPIN + L2 Wall/1m Sub-Bar Events.
  let pmScore = 0;
  const pmReasons = [];
  const futOfi = futDepth?.ofiNorm ?? null;
  const futMicroTicks = futDepth?.microEdgeTicks ?? null;
  const futObi = futDepth?.obiL1 ?? null;
  const futVpinObj = futFootprint?.vpin || null;
  const futVolX = futFootprint?.volBurstX ?? futFootprint5m?.volBurstX ?? 0;
  const futWall = futDepth?.wallEvent?.type || "";
  const f1Pat = futFootprint?.pattern || "";

  if (futOfi != null) {
    if (futOfi >= 0.2) { pmScore += 25; pmReasons.push(`OFI +${futOfi}`); }
    else if (futOfi <= -0.2) { pmScore -= 25; pmReasons.push(`OFI ${futOfi}`); }
  }
  if (futMicroTicks != null) {
    if (futMicroTicks >= 0.18) { pmScore += 20; pmReasons.push(`μPx +${futMicroTicks}t`); }
    else if (futMicroTicks <= -0.18) { pmScore -= 20; pmReasons.push(`μPx ${futMicroTicks}t`); }
  }
  if (futVpinObj && futVpinObj.vpin >= 0.55) {
    if (futVpinObj.vpinSigned >= 0.25) { pmScore += 20; pmReasons.push(`VPIN ${futVpinObj.vpin}↑`); }
    else if (futVpinObj.vpinSigned <= -0.25) { pmScore -= 20; pmReasons.push(`VPIN ${futVpinObj.vpin}↓`); }
    if (futVpinObj.absorptionInflection) pmReasons.push("HIGH-VPIN ABSORPTION");
  }

  let hasStructuralEvent = false;
  if (futWall === "ASK_WALL_EATEN_BREAKOUT") { pmScore += 25; hasStructuralEvent = true; pmReasons.push("ASK_WALL_EATEN"); }
  else if (futWall === "BID_WALL_EATEN_BREAKDOWN") { pmScore -= 25; hasStructuralEvent = true; pmReasons.push("BID_WALL_EATEN"); }
  if (f1Pat === "SWEEP_RECLAIM_BULL" || f1Pat === "ABSORPTION_BULL") { pmScore += 22; hasStructuralEvent = true; pmReasons.push(f1Pat); }
  else if (f1Pat === "SWEEP_REJECT_BEAR" || f1Pat === "ABSORPTION_BEAR") { pmScore -= 22; hasStructuralEvent = true; pmReasons.push(f1Pat); }
  else if (f1Pat === "INITIATIVE_BUY_BUILD") { pmScore += 14; pmReasons.push(f1Pat); }
  else if (f1Pat === "INITIATIVE_SELL_BUILD") { pmScore -= 14; pmReasons.push(f1Pat); }

  const watchIsBull = pmScore > 0;
  const sideOptDp = watchIsBull ? (ceDepth || optDepth) : (peDepth || optDepth);
  const sideOptFp = watchIsBull ? (ceFootprint5m || ceFootprint) : (peFootprint5m || peFootprint);
  if (sideOptFp?.signalBias === "BULLISH") { pmScore += watchIsBull ? 15 : -15; pmReasons.push(`${watchIsBull ? "CE" : "PE"} Flow↑`); }
  else if (sideOptDp?.obiL1 >= 0.6) { pmScore += watchIsBull ? 10 : -10; pmReasons.push(`${watchIsBull ? "CE" : "PE"} OBI ${sideOptDp.obiL1}`); }

  const absPm = Math.min(100, Math.abs(Math.round(pmScore)));
  const opposes5m = (pmScore > 0 && futFootprint5m?.signalBias === "BEARISH") || (pmScore < 0 && futFootprint5m?.signalBias === "BULLISH");
  const activePm = absPm >= 52 && (futVolX >= 1.2 || hasStructuralEvent) && !opposes5m;
  const pmSide = activePm ? (pmScore > 0 ? "CE" : "PE") : null;
  const pmWatchContract = activePm ? (pmSide === "CE" ? (ceContract || optContract) : (peContract || optContract)) : null;

  const preMoveWatch = {
    active: activePm,
    mode: "PRE_MOVE_WATCH_ONLY",
    side: pmSide,
    contract: pmWatchContract,
    direction: activePm ? (pmScore > 0 ? "BULLISH" : "BEARISH") : "NONE",
    confidence: activePm ? absPm : Math.min(49, absPm),
    actionTag: activePm ? `WATCH ${pmSide} PRE-MOVE (${absPm}%)` : "SCANNING",
    triggerLevel: activePm ? (futDepth?.wallEvent?.price || futFootprint?.pocPrice || futFootprint5m?.pocPrice || null) : null,
    invalidationLevel: activePm
      ? (pmSide === "CE" ? (futDepth?.bidWall?.price || futFootprint?.absorptionBull?.price || null) : (futDepth?.askWall?.price || futFootprint?.absorptionBear?.price || null))
      : null,
    quant: {
      ofiNorm: futOfi,
      obiL1: futObi,
      microPrice: futDepth?.microPrice ?? null,
      microEdgeTicks: futMicroTicks,
      vpin: futVpinObj?.vpin ?? null,
      vpinSigned: futVpinObj?.vpinSigned ?? null,
      volBurstX: futVolX,
    },
    reasons: pmReasons.slice(0, 5),
  };

  return {
    symbol,
    updatedAt: new Date().toLocaleTimeString("en-IN", { hour12: false }),
    futContract: futContract || null,
    optContract: optContract || null,
    ceContract: ceContract || null,
    peContract: peContract || null,
    verdict,
    netScore: netDirectional,
    optFlowScore: Math.max(-100, Math.min(100, Math.round(optScore))),
    boomTriggerPx,
    defendSupportPx,
    supplyWallPx,
    microstructure: preMoveWatch.quant,
    preMoveWatch,
    futDepth,
    futFootprint,
    futFootprint5m,
    optDepth,
    optFootprint,
    optFootprint5m,
    ceDepth,
    ceFootprint,
    ceFootprint5m,
    peDepth,
    peFootprint,
    peFootprint5m,
    clues: clues.slice(0, 6),
  };
}
