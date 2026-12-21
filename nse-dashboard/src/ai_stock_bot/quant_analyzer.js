import { roundTick } from "../strategy.js";

export function parseQueryIntent(question = "") {
  const q = String(question || "").toLowerCase();
  const wantsPut = /\b(pe|put|puts|short|bearish|down|fall|drop|crash|sell)\b/.test(q);
  const wantsCall = /\b(ce|call|calls|long|bullish|up|rally|breakout|rise)\b/.test(q);
  const nextDay = /\b(tomorrow|next day|overnight|btst|stbt|kal|tmr)\b/.test(q);
  const positional = /\b(week|monthly|positional|swing|expiry|1m|hold)\b/.test(q);
  return {
    wantsPut: wantsPut && !wantsCall ? true : wantsPut,
    wantsCall: wantsCall && !wantsPut ? true : wantsCall,
    directionAsked: wantsPut && !wantsCall ? "PE" : wantsCall && !wantsPut ? "CE" : wantsPut && wantsCall ? "BOTH" : "ANALYZE",
    horizon: nextDay ? "NEXT_DAY" : positional ? "POSITIONAL" : "INTRADAY_AND_NEXT_DAY",
  };
}

function pickRecommendedStrike(optionChain, spot, lotSize, side, atrDaily) {
  if (!optionChain?.rows?.length) return null;
  const isCe = side === "CE";
  const candidates = optionChain.rows
    .map((r) => {
      const ltp = isCe ? r.ce_ltp : r.pe_ltp;
      const delta = Math.abs(isCe ? r.ce_delta : r.pe_delta);
      const theta = Number(isCe ? r.ce_theta : r.pe_theta);
      const iv = Number(isCe ? r.ce_iv : r.pe_iv);
      const oi = Number(isCe ? r.ce_oi : r.pe_oi);
      const chgOi = Number(isCe ? r.ce_chg_oi : r.pe_chg_oi);
      const vol = Number(isCe ? r.ce_vol : r.pe_vol);
      const spreadPct = Number(isCe ? r.ce_spread_pct : r.pe_spread_pct);
      const dist = Math.abs(r.strike - spot);
      // Prefer liquid ATM / 1-ITM strike with Delta 0.42..0.65 and low spread
      const deltaScore = delta > 0 ? 10 - Math.abs(delta - 0.52) * 20 : 5 - (dist / Math.max(spot * 0.01, 1));
      const liqScore = vol > 0 ? Math.min(5, Math.log10(vol + 1)) : 0;
      const spreadPenalty = spreadPct > 2.5 ? (spreadPct - 2.5) * 1.5 : 0;
      return {
        strike: r.strike,
        side,
        ltp,
        delta: Number((isCe ? r.ce_delta : r.pe_delta).toFixed(2)),
        theta: Number(theta.toFixed(2)),
        iv: Number(iv.toFixed(1)),
        oi,
        chgOi,
        vol,
        spreadPct,
        fitScore: deltaScore + liqScore - spreadPenalty,
      };
    })
    .filter((c) => c.ltp > 0)
    .sort((a, b) => b.fitScore - a.fitScore);

  const best = candidates[0];
  if (!best) return null;
  const effDelta = Math.max(0.3, Math.abs(best.delta) || 0.5);
  const spotRisk = Math.max(spot * 0.008, (atrDaily || spot * 0.015) * 0.45);
  const optRisk = Math.max(best.ltp * 0.12, spotRisk * effDelta * 0.55);
  const sl = roundTick(Math.max(0.5, best.ltp - optRisk));
  const tp1 = roundTick(best.ltp + optRisk * 1.8);
  const tp2 = roundTick(best.ltp + optRisk * 2.8);
  const lotCost = Number((best.ltp * (lotSize || 1)).toFixed(0));

  return {
    ...best,
    expiry: optionChain.expiry,
    lotSize: lotSize || 1,
    lotCapitalApprox: lotCost,
    sl,
    tp1,
    tp2,
    thetaPctPerDay: best.ltp > 0 && best.theta < 0 ? Number(((Math.abs(best.theta) / best.ltp) * 100).toFixed(1)) : null,
  };
}

export function analyzeStockAndOptionSetup({ researchData, webData, question }) {
  const intent = parseQueryIntent(question);
  const { instrument, timeframes, orderFlow, optionChain, macroContext } = researchData;
  const { m5, m15, d1, nifty1D } = timeframes;
  const spot = instrument.spotPrice || d1.lastClose || 0;

  const bullSignals = [];
  const bearSignals = [];
  const riskWarnings = [];

  // 1. Daily Structure & Close Position (-25..+25)
  let dailyScore = 0;
  if (d1?.available) {
    if (d1.lastClose > d1.ema20) {
      dailyScore += 7;
      bullSignals.push(`Daily Close ₹${d1.lastClose} > EMA20 ₹${d1.ema20}`);
    } else {
      dailyScore -= 7;
      bearSignals.push(`Daily Close ₹${d1.lastClose} < EMA20 ₹${d1.ema20}`);
    }
    if (d1.lastClose > d1.ema50) dailyScore += 5;
    else {
      dailyScore -= 5;
      bearSignals.push(`Below 50D EMA ₹${d1.ema50}`);
    }
    if (d1.lastClose < d1.ema200) {
      dailyScore -= 4;
      bearSignals.push(`Below 200D EMA ₹${d1.ema200} (higher-TF weakness)`);
    } else if (d1.lastClose > d1.ema200) {
      dailyScore += 4;
    }
    if (d1.closePosPct >= 75) {
      dailyScore += 5;
      bullSignals.push(`Strong Daily Close (${d1.closePosPct}% of 20D range)`);
    } else if (d1.closePosPct <= 25) {
      dailyScore -= 5;
      bearSignals.push(`Weak Daily Close (${d1.closePosPct}% near 20D low ₹${d1.support20})`);
    }
    if (d1.rsi >= 70) {
      dailyScore -= 2;
      riskWarnings.push(`Daily RSI overbought (${d1.rsi}) — pullback risk`);
    } else if (d1.rsi <= 32) {
      dailyScore += 2;
      riskWarnings.push(`Daily RSI oversold (${d1.rsi}) — dead-cat bounce risk for Puts`);
    }
  }

  // 2. Intraday 5m & 15m VWAP / Momentum (-20..+20)
  let intraScore = 0;
  if (m5?.available) {
    if (spot > m5.vwap) {
      intraScore += 6;
      bullSignals.push(`5m Price above VWAP ₹${m5.vwap}`);
    } else {
      intraScore -= 6;
      bearSignals.push(`5m Price below VWAP ₹${m5.vwap}`);
    }
    if (m5.volRatio >= 1.35) {
      if (m5.ret1Pct >= 0) {
        intraScore += 4;
        bullSignals.push(`5m Volume surge ${m5.volRatio}x on green bar`);
      } else {
        intraScore -= 4;
        bearSignals.push(`5m Volume surge ${m5.volRatio}x on selling bar`);
      }
    }
  }
  if (m15?.available) {
    if (m15.trend === "BULLISH") intraScore += 6;
    else if (m15.trend === "BEARISH") intraScore -= 6;
    if (m15.rsi < 42) bearSignals.push(`15m RSI weak (${m15.rsi})`);
    else if (m15.rsi > 60) bullSignals.push(`15m RSI strong (${m15.rsi})`);
  }

  // 3. Order Book Flow (-15..+15)
  let flowScore = 0;
  const buyerPct = Number(orderFlow?.buyerPct ?? 50);
  if (orderFlow?.buyQty > 0 || orderFlow?.sellQty > 0) {
    if (buyerPct >= 58) {
      flowScore += 10;
      bullSignals.push(`Order book buyers dominating (${buyerPct}% buy qty)`);
    } else if (buyerPct <= 42) {
      flowScore -= 10;
      bearSignals.push(`Order book sellers dominating (${(100 - buyerPct).toFixed(1)}% sell qty)`);
    }
  }
  if (orderFlow?.avgPrice > 0 && spot > 0) {
    if (spot < orderFlow.avgPrice * 0.997) {
      flowScore -= 4;
      bearSignals.push(`Trading below Intraday ATP ₹${orderFlow.avgPrice}`);
    } else if (spot > orderFlow.avgPrice * 1.003) {
      flowScore += 4;
      bullSignals.push(`Trading above Intraday ATP ₹${orderFlow.avgPrice}`);
    }
  }

  // 4. Option Chain Institutional Walls & OI Flow (-20..+20)
  let oiScore = 0;
  if (optionChain) {
    if (optionChain.pcr >= 1.15) {
      oiScore += 8;
      bullSignals.push(`Option Chain PCR bullish (${optionChain.pcr})`);
    } else if (optionChain.pcr <= 0.78) {
      oiScore -= 8;
      bearSignals.push(`Option Chain PCR heavy Call writing (${optionChain.pcr})`);
    }
    if (optionChain.peMinusCeChgL > 5) {
      oiScore += 8;
      bullSignals.push(`Put writers adding faster (+${optionChain.peMinusCeChgL}L PE-CE chg)`);
    } else if (optionChain.peMinusCeChgL < -5) {
      oiScore -= 8;
      bearSignals.push(`Call writers aggressive (${optionChain.peMinusCeChgL}L PE-CE chg)`);
    }
    if (optionChain.supportWall && spot > 0) {
      const distSupPct = ((spot - optionChain.supportWall) / spot) * 100;
      if (distSupPct >= 0 && distSupPct <= 0.75) {
        riskWarnings.push(`Spot near Max PE OI Support Wall ₹${optionChain.supportWall} (${distSupPct.toFixed(2)}% away) — PE puts face bounce risk`);
      }
    }
    if (optionChain.resistanceWall && spot > 0) {
      const distResPct = ((optionChain.resistanceWall - spot) / spot) * 100;
      if (distResPct >= 0 && distResPct <= 0.75) {
        riskWarnings.push(`Spot near Max CE OI Resistance Wall ₹${optionChain.resistanceWall} (${distResPct.toFixed(2)}% away)`);
      }
    }
  }

  // 5. Global Macro, Crude Oil, FII & Broad NIFTY (-20..+20)
  let macroScore = 0;
  const cues = macroContext.globalCues || [];
  const spFut = cues.find((g) => g.key === "SP500_FUT");
  const nasFut = cues.find((g) => g.key === "NASDAQ_FUT");
  const brent = cues.find((g) => g.key === "BRENT");
  if (spFut && Math.abs(spFut.pChange) >= 0.35) {
    const s = spFut.pChange > 0 ? 5 : -5;
    macroScore += s;
    (s > 0 ? bullSignals : bearSignals).push(`S&P 500 Futures ${spFut.pChange >= 0 ? "+" : ""}${spFut.pChange}%`);
  }
  const isTechSector = /\b(IT|TECH|SOFTWARE|INFO|CONSULT|DIGITAL|COMPUTER)\b/i.test(`${instrument.sector || ""} ${instrument.name || ""}`);
  if (nasFut && Math.abs(nasFut.pChange) >= 0.45 && isTechSector) {
    const s = nasFut.pChange > 0 ? 6 : -6;
    macroScore += s;
    (s > 0 ? bullSignals : bearSignals).push(`Tech/IT Sector cue: Nasdaq Fut ${nasFut.pChange >= 0 ? "+" : ""}${nasFut.pChange}%`);
  }
  if (brent && brent.pChange >= 1.5) {
    macroScore -= 4;
    bearSignals.push(`Brent Crude spiking +${brent.pChange}% ($${brent.last}) — headwind for India equities`);
  } else if (brent && brent.pChange <= -1.5) {
    macroScore += 4;
    bullSignals.push(`Brent Crude cooling ${brent.pChange}% — tailwind for India`);
  }
  if (macroContext.fiiDiiBias === "BEARISH") {
    macroScore -= 5;
    bearSignals.push(`FII/DII flow bearish (${macroContext.fiiDiiNetCr ?? ""} Cr)`);
  } else if (macroContext.fiiDiiBias === "BULLISH") {
    macroScore += 5;
    bullSignals.push(`FII/DII flow bullish (${macroContext.fiiDiiNetCr ?? ""} Cr)`);
  }
  if (nifty1D?.available && nifty1D.trend === "BEARISH") macroScore -= 3;
  else if (nifty1D?.available && nifty1D.trend === "BULLISH") macroScore += 3;

  // 6. Live News Catalyst + Relative Strength Alpha + Detected Chart/OI Patterns (-10..+10)
  let newsCatalystScore = 0;
  const setupPatterns = [];
  const headlineText = (webData?.headlines || []).slice(0, 6).map((h) => h.title || "").join(" | ").toLowerCase();
  if (headlineText) {
    const bullMatches = (headlineText.match(/\b(upgrade|beat|surge|rally|order win|contract|profit|buy|outperform|record high|dividend|bonus|approval|breakout)\b/g) || []).length;
    const bearMatches = (headlineText.match(/\b(downgrade|miss|fall|slump|loss|probe|penalty|sell|warning|crash|weak|cut|decline|lawsuit|default)\b/g) || []).length;
    newsCatalystScore = Math.max(-8, Math.min(8, (bullMatches - bearMatches) * 2));
  }
  if (macroContext.mcNewsBias === "BULLISH") newsCatalystScore = Math.min(10, newsCatalystScore + 2);
  else if (macroContext.mcNewsBias === "BEARISH") newsCatalystScore = Math.max(-10, newsCatalystScore - 2);
  if (newsCatalystScore >= 3) bullSignals.push(`Positive live news catalyst score (+${newsCatalystScore})`);
  else if (newsCatalystScore <= -3) bearSignals.push(`Negative news headline pressure (${newsCatalystScore})`);

  const rs1 = Number(instrument.relativeStrength1D ?? 0);
  const rs5 = Number(instrument.relativeStrength5D ?? 0);
  if (!instrument.isIndex) {
    if (rs5 >= 1.8) {
      dailyScore += 3;
      setupPatterns.push(`5D Outperformer (+${rs5}% vs NIFTY)`);
    } else if (rs5 <= -1.8) {
      dailyScore -= 3;
      setupPatterns.push(`5D Underperformer (${rs5}% vs NIFTY)`);
    }
  }
  if (d1?.available) {
    if (d1.lastClose > d1.ema20 && d1.ema20 > d1.ema50) setupPatterns.push("1D Bullish EMA Alignment");
    else if (d1.lastClose < d1.ema20 && d1.ema20 < d1.ema50) setupPatterns.push("1D Bearish EMA Alignment");
    if (d1.closePosPct >= 82 && d1.volRatio >= 1.2) setupPatterns.push("High-Close Accumulation");
    else if (d1.closePosPct <= 18 && d1.volRatio >= 1.2) setupPatterns.push("Low-Close Distribution");
  }
  if (m5?.available) {
    if (spot > m5.vwap && m5.ret1Pct >= 0.2) setupPatterns.push("5m VWAP Breakout");
    else if (spot < m5.vwap && m5.ret1Pct <= -0.2) setupPatterns.push("5m VWAP Breakdown");
  }
  if (optionChain?.peMinusCeChgL > 5 && instrument.dayChgPct > 0.3) setupPatterns.push("OI Put Writing Support");
  else if (optionChain?.peMinusCeChgL < -5 && instrument.dayChgPct < -0.3) setupPatterns.push("OI Call Writing Pressure");
  if (optionChain?.impliedMovePct != null) {
    setupPatterns.push(`ATM Straddle ±${optionChain.impliedMovePct}% (±₹${optionChain.atmStraddleRs})`);
  }

  const netScore = Math.max(-100, Math.min(100, Math.round(dailyScore + intraScore + flowScore + oiScore + macroScore + newsCatalystScore)));
  const nextDayUpProbPct = Math.max(15, Math.min(85, Math.round(50 + netScore * 0.35)));
  const nextDayDownProbPct = 100 - nextDayUpProbPct;

  const directionVerdict = netScore >= 16 ? "BULLISH" : netScore <= -16 ? "BEARISH" : "NEUTRAL";
  const confidence = Math.abs(netScore) >= 35 ? "HIGH" : Math.abs(netScore) >= 18 ? "MEDIUM" : "LOW";

  // Option action alignment with user question
  const recSide = intent.directionAsked === "PE" ? "PE" : intent.directionAsked === "CE" ? "CE" : directionVerdict === "BEARISH" ? "PE" : "CE";
  const recommendedOption = pickRecommendedStrike(optionChain, spot, instrument.lotSize, recSide, d1?.atr);

  let tradeVerdict = "NEUTRAL / WAIT CONFIRMATION";
  if (intent.directionAsked === "PE") {
    if (netScore <= -22) tradeVerdict = "BUY PE FAVORABLE (BEARISH CONFLUENCE)";
    else if (netScore <= -8) tradeVerdict = "WAIT BREAKDOWN BELOW VWAP/SUPPORT BEFORE PE";
    else tradeVerdict = "AVOID BUYING PE — CHART / FLOW IS NOT BEARISH ENOUGH";
  } else if (intent.directionAsked === "CE") {
    if (netScore >= 22) tradeVerdict = "BUY CE FAVORABLE (BULLISH CONFLUENCE)";
    else if (netScore >= 8) tradeVerdict = "WAIT PULLBACK SUPPORT BEFORE CE";
    else tradeVerdict = "AVOID BUYING CE — BEARISH / WEAK CONFLUENCE";
  } else if (directionVerdict === "BULLISH") {
    tradeVerdict = "BULLISH BIAS — FAVOR CE / LONGS ON PULLBACK";
  } else if (directionVerdict === "BEARISH") {
    tradeVerdict = "BEARISH BIAS — FAVOR PE / SHORTS BELOW SUPPORT";
  }

  if (recommendedOption?.thetaPctPerDay > 4 && intent.horizon === "NEXT_DAY") {
    riskWarnings.push(`Overnight Theta decay high (-${recommendedOption.thetaPctPerDay}%/day on ${recommendedOption.strike} ${recommendedOption.side})`);
  }
  if (optionChain?.impliedMovePct != null && Math.abs(rs1) < 0.25 && optionChain.impliedMovePct >= 4.2) {
    riskWarnings.push(`Elevated ATM Straddle price (±${optionChain.impliedMovePct}% implied move) — IV crush risk if spot ranges`);
  }
  if (!webData?.headlines?.length) {
    riskWarnings.push("No live headlines matched; verify corporate announcements/results before overnight options");
  }

  const exactTriggerLevels = {
    vwap5m: m5?.available ? m5.vwap : null,
    ema20_1d: d1?.available ? d1.ema20 : null,
    ema50_1d: d1?.available ? d1.ema50 : null,
    support20_1d: d1?.available ? d1.support20 : null,
    resistance20_1d: d1?.available ? d1.resistance20 : null,
    oiSupportWall: optionChain?.supportWall ?? null,
    oiResistanceWall: optionChain?.resistanceWall ?? null,
    bearishBreakdownSpot: roundTick(Math.min(m5?.vwap || spot, d1?.support20 || spot)),
    bullishBreakoutSpot: roundTick(Math.max(m5?.vwap || spot, d1?.resistance20 || spot)),
  };

  return {
    intent,
    netScore,
    directionVerdict,
    confidence,
    tradeVerdict,
    nextDayUpProbPct,
    nextDayDownProbPct,
    relativeStrength1D: rs1,
    relativeStrength5D: rs5,
    impliedMovePct: optionChain?.impliedMovePct ?? null,
    impliedMoveRs: optionChain?.atmStraddleRs ?? null,
    ivSkew: optionChain?.ivSkew ?? null,
    setupPatterns,
    exactTriggerLevels,
    factorScores: {
      dailyScore,
      intraScore,
      flowScore,
      oiScore,
      macroScore,
      newsCatalystScore,
    },
    bullSignals,
    bearSignals,
    riskWarnings,
    recommendedOption,
  };
}
