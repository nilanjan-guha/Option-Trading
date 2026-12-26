/**
 * Human-Brain Market Mind & 6-Pillar Pre-Trade Decision Engine (market_mind.js)
 *
 * Evaluates every candidate trade holistically like a disciplined discretionary options trader:
 *   1. HTF Narrative, Regime, Gap & Big-Player Timing Edge (0-20 pts)
 *   2. Constituent Leadership & Divergence Check (0-20 pts)
 *   3. Option Tape, Spread, Delta & Theta Sanity (0-20 pts)
 *   4. OI Wall Runway & Trap Shield (0-15 pts)
 *   5. Live Self-Awareness, Counterfactual Memory & Tilt Shield (0-15 pts)
 *   6. Risk-to-Reward & Per-Lot Rupee Sizing Guard (0-10 pts)
 *
 * Returns a transparent verdict ("ENTER_NOW" | "WAIT_CONFIRM" | "SKIP_TRAP" | "SKIP_RISK"),
 * conviction score (0-100), pillar breakdown, plain-English thesis, invalidation, and wait triggers.
 */

import { getSetupLiveEdge } from "./market_behavior_learner.js";

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function getTodayConsecLosses(todayTrades = []) {
  let streak = 0;
  for (const t of todayTrades) {
    const pnl = Number(t?.lotPnl ?? t?.pnl ?? 0);
    if (pnl < 0) streak += 1;
    else break;
  }
  return streak;
}

function getTodayRealizedPnl(todayTrades = []) {
  return Number(
    todayTrades.reduce((sum, t) => sum + Number(t?.lotPnl ?? t?.pnl ?? 0), 0).toFixed(2)
  );
}

function findRecentSameSetupLoss(todayTrades = [], symbol, setup, cooldownMin = 45) {
  const cutoff = Date.now() - cooldownMin * 60_000;
  for (const t of todayTrades) {
    if (t?.symbol !== symbol || t?.setup !== setup) continue;
    const pnl = Number(t?.lotPnl ?? t?.pnl ?? 0);
    const ts = Number(t?.entryTs || 0);
    if (pnl < 0 && ts > 0 && ts >= cutoff) {
      return { minsAgo: Math.max(1, Math.round((Date.now() - ts) / 60_000)), pnl };
    }
  }
  return null;
}

function findNearestOpposingOiWall(ocRows = [], spot = 0, optType = "CE") {
  if (!Array.isArray(ocRows) || !ocRows.length || !(spot > 0)) return null;
  let maxCe = null;
  let maxPe = null;
  let ceChgSum = 0;
  let peChgSum = 0;
  for (const r of ocRows) {
    ceChgSum += Number(r.ce_chg_oi || 0);
    peChgSum += Number(r.pe_chg_oi || 0);
    if (!maxCe || Number(r.ce_oi || 0) > Number(maxCe.ce_oi || 0)) maxCe = r;
    if (!maxPe || Number(r.pe_oi || 0) > Number(maxPe.pe_oi || 0)) maxPe = r;
  }
  if (optType === "CE" && maxCe && Number(maxCe.strike) >= spot * 0.999) {
    const distPct = ((Number(maxCe.strike) - spot) / spot) * 100;
    return {
      side: "CE_WALL",
      strike: Number(maxCe.strike),
      oi: Number(maxCe.ce_oi || 0),
      distPct: Number(distPct.toFixed(2)),
      writingHeavy: ceChgSum > peChgSum * 1.25,
    };
  }
  if (optType === "PE" && maxPe && Number(maxPe.strike) <= spot * 1.001) {
    const distPct = ((spot - Number(maxPe.strike)) / spot) * 100;
    return {
      side: "PE_WALL",
      strike: Number(maxPe.strike),
      oi: Number(maxPe.pe_oi || 0),
      distPct: Number(distPct.toFixed(2)),
      writingHeavy: peChgSum > ceChgSum * 1.25,
    };
  }
  return null;
}

function getTimingSlotEdge(symbol, candleTs, timingRadar) {
  if (!timingRadar || !candleTs) return { delta: 0, note: null };
  const hhmm = String(candleTs).slice(11, 16);
  const snaps = timingRadar.activeSnapshots || [];
  const matching = snaps.find((s) => s.symbol === symbol && s.slotTime === hhmm);
  const bigAcc = Number(timingRadar.learnedSummary?.bigPlayerAccPct ?? 0);
  if (matching) {
    if (String(matching.bigPlayerVerdict || "").startsWith("INSTITUTIONAL_")) {
      return { delta: bigAcc >= 50 ? 4 : 2, note: `Big-player flow @ ${hhmm}` };
    }
    if (matching.bigPlayerVerdict === "QUIET_MOVE") {
      return { delta: -2, note: `Quiet move @ ${hhmm}` };
    }
  }
  return { delta: 0, note: null };
}

export function evaluateHumanBrainDecision({
  symbol,
  setup,
  regime,
  trend,
  optType,
  spot = 0,
  vwap = 0,
  ema20 = 0,
  entry = 0,
  sl = 0,
  tp1 = 0,
  effRisk = 0,
  lotSize = 1,
  optDelta = 0.5,
  optTheta = 0,
  spreadPct = 0,
  optStruct = {},
  trap = { trapScore: 0, trapReasons: [] },
  ocRows = [],
  constIntel = null,
  macroContext = {},
  cfg = {},
  score = 0,
  candleTs = "",
  isPreMove = false,
}) {
  const isBull = trend === "BULLISH";
  const blocks = [];
  const pros = [];
  const warns = [];

  // 1. HTF Narrative, Regime & Timing Edge (0-20)
  let narrativePts = 10;
  if (vwap > 0 && spot > 0) {
    if ((isBull && spot >= vwap) || (!isBull && spot <= vwap)) {
      narrativePts += 4;
      pros.push(isBull ? "Spot>VWAP" : "Spot<VWAP");
    } else {
      narrativePts -= 4;
      warns.push(isBull ? "Spot<VWAP" : "Spot>VWAP");
    }
  }
  if (ema20 > 0 && spot > 0) {
    if ((isBull && spot >= ema20) || (!isBull && spot <= ema20)) narrativePts += 2;
    else narrativePts -= 2;
  }
  const vixChg = Number(macroContext?.vixChangePct ?? 0);
  if (isBull && vixChg >= 6) {
    narrativePts -= 4;
    warns.push(`VIX spike +${vixChg.toFixed(1)}%`);
  } else if (!isBull && vixChg >= 4) {
    narrativePts += 2;
    pros.push(`VIX bid +${vixChg.toFixed(1)}%`);
  }
  const fiiBias = macroContext?.fiiDiiBias;
  if ((isBull && fiiBias === "BULLISH") || (!isBull && fiiBias === "BEARISH")) {
    narrativePts += 2;
    pros.push(`FII/DII aligned`);
  } else if ((isBull && fiiBias === "BEARISH") || (!isBull && fiiBias === "BULLISH")) {
    narrativePts -= 1;
  }
  const timingEdge = getTimingSlotEdge(symbol, candleTs, macroContext?.timingRadar);
  narrativePts = clamp(narrativePts + timingEdge.delta, 0, 20);
  if (timingEdge.note) (timingEdge.delta > 0 ? pros : warns).push(timingEdge.note);

  // 2. Constituent Leadership (0-20)
  let leaderPts = 10;
  let strongDivergence = false;
  if (constIntel?.totalStocks >= 5) {
    const wChg = Number(constIntel.weightedChangePct ?? 0);
    const fmb = String(constIntel.futureMoveBias || "");
    if (isBull) {
      if (fmb === "BULL_BREAKOUT_LOADING" || fmb === "BULLISH_THRUST") {
        leaderPts += 7;
        pros.push(`Heavyweights leading +${wChg}%`);
      } else if (wChg >= 0.1) {
        leaderPts += 4;
      } else if (wChg <= -0.18 || fmb === "BEAR_DIVERGENCE_TRAP") {
        leaderPts -= 9;
        strongDivergence = true;
        warns.push(`Constituents diverging (${wChg}%)`);
      }
    } else {
      if (fmb === "BEAR_BREAKDOWN_LOADING" || fmb === "BEARISH_PRESSURE") {
        leaderPts += 7;
        pros.push(`Heavyweights dragging ${wChg}%`);
      } else if (wChg <= -0.1) {
        leaderPts += 4;
      } else if (wChg >= 0.18 || fmb === "BULL_DIVERGENCE_TRAP") {
        leaderPts -= 9;
        strongDivergence = true;
        warns.push(`Constituents diverging (+${wChg}%)`);
      }
    }
  }
  leaderPts = clamp(leaderPts, 0, 20);

  // 3. Option Tape, Spread & Theta Sanity (0-20)
  let tapePts = 10;
  const buyerPct = Number(optStruct?.buyerPct ?? 50);
  const volRatio = Number(optStruct?.volRatio ?? 1);
  if (buyerPct >= 62) {
    tapePts += 4;
    pros.push(`Strong opt buyers ${buyerPct}%`);
  } else if (buyerPct >= 54) {
    tapePts += 2;
  } else if (buyerPct < 46) {
    tapePts -= 5;
    warns.push(`Weak opt buyers ${buyerPct}%`);
  }
  if (volRatio >= 1.35) {
    tapePts += 3;
    pros.push(`Opt vol ${volRatio}x`);
  } else if (volRatio < 0.8) {
    tapePts -= 4;
    warns.push(`Thin opt vol ${volRatio}x`);
  }
  if (optStruct?.aboveVwap) tapePts += 2;
  else tapePts -= 2;
  if (spreadPct > 0.02) {
    tapePts -= 3;
    warns.push(`Wide spread ${(spreadPct * 100).toFixed(2)}%`);
  }
  const thetaDragPct = entry > 0 && optTheta < 0 ? (Math.abs(optTheta) / entry) * 100 : 0;
  if (regime === "EXPIRY" && thetaDragPct > 12) {
    tapePts -= 3;
    warns.push(`Heavy theta ${thetaDragPct.toFixed(1)}%/d`);
  }
  if (optDelta >= 0.42) tapePts += 1;

  // Live 1-Minute Sub-Bar Volume Footprint & Level-2 Order Book Depth fusion
  const ofi = macroContext?.orderFlowIntel?.[symbol] || null;
  let exhaustionTrap = false;
  if (ofi) {
    const fBias = ofi.futFootprint?.signalBias || "NEUTRAL";
    const oBias = ofi.optFootprint?.signalBias || "NEUTRAL";
    const fPat = ofi.futFootprint?.pattern || "";
    const wallEv = ofi.futDepth?.wallEvent?.type || "";
    if (isBull && (ofi.verdict === "EARLY_BOOM_UP" || wallEv === "ASK_WALL_EATEN_BREAKOUT" || fPat === "SWEEP_RECLAIM_BULL" || fPat === "ABSORPTION_BULL")) {
      tapePts += 5;
      pros.push(`1m/L2 ${ofi.futFootprint?.pattern || wallEv}`);
    } else if (!isBull && (ofi.verdict === "EARLY_BOOM_DOWN" || wallEv === "BID_WALL_EATEN_BREAKDOWN" || fPat === "SWEEP_REJECT_BEAR" || fPat === "ABSORPTION_BEAR")) {
      tapePts += 5;
      pros.push(`1m/L2 ${ofi.futFootprint?.pattern || wallEv}`);
    }
    if ((isBull && fPat === "BULL_EXHAUSTION_TRAP") || (!isBull && fPat === "BEAR_EXHAUSTION_TRAP")) {
      tapePts -= 8;
      exhaustionTrap = true;
      warns.push(`1m Exhaustion Trap (${fPat})`);
    }
    if ((isBull && fBias === "BEARISH" && oBias === "BEARISH") || (!isBull && fBias === "BULLISH" && oBias === "BULLISH")) {
      tapePts -= 6;
      exhaustionTrap = true;
      warns.push(`1m Fut+Opt flow opposing trade`);
    }
  }
  tapePts = clamp(tapePts, 0, 20);

  // 4. OI Wall Runway & Trap Shield (0-15)
  let runwayPts = 12;
  const oppWall = findNearestOpposingOiWall(ocRows, spot, optType);
  let wallBlocked = false;
  if (oppWall) {
    if (oppWall.distPct <= 0.18 && oppWall.writingHeavy) {
      runwayPts -= 9;
      wallBlocked = true;
      blocks.push(`Blocked into heavy ${oppWall.side} @ ${oppWall.strike} (${oppWall.distPct}% away)`);
    } else if (oppWall.distPct <= 0.35 && oppWall.writingHeavy) {
      runwayPts -= 5;
      warns.push(`Close to ${oppWall.side} ${oppWall.strike} (${oppWall.distPct}%)`);
    } else if (oppWall.distPct >= 0.8) {
      runwayPts += 3;
      pros.push(`Clear OI runway ${oppWall.distPct}%`);
    }
  }
  const trapScore = Number(trap?.trapScore ?? 0);
  runwayPts -= Math.round(trapScore * 0.12);
  if (trapScore >= 45) {
    blocks.push(`Trap risk ${trapScore}% (${(trap.trapReasons || [])[0] || "divergence"})`);
  }
  runwayPts = clamp(runwayPts, 0, 15);

  // 5. Self-Awareness, Counterfactual Memory & Daily Tilt Shield (0-15)
  let memoryPts = 10;
  const liveEdge = getSetupLiveEdge(symbol, setup);
  if (liveEdge?.tested >= 4) {
    if (liveEdge.hitRatePct >= 60) {
      memoryPts += 5;
      pros.push(`Live hit ${liveEdge.hitRatePct}% (${liveEdge.tested}T)`);
    } else if (liveEdge.hitRatePct < 30) {
      memoryPts -= 8;
      warns.push(`Poor live hit ${liveEdge.hitRatePct}% (${liveEdge.tested}T)`);
      if (isPreMove && liveEdge.tested >= 5) {
        blocks.push(`Pre-Move Coil blocked: only ${liveEdge.hitRatePct}% confirmed live (${liveEdge.tested}T)`);
      }
    }
  }

  const todayTrades = Array.isArray(macroContext?.todayTrades) ? macroContext.todayTrades : [];
  const consecLosses = getTodayConsecLosses(todayTrades);
  const dailyPnl = getTodayRealizedPnl(todayTrades);
  const maxDailyLossRs = Number(cfg.maxDailyLossRs ?? 4500);
  const maxRiskPerTradeRs = Number(cfg.maxRiskPerTradeRs ?? 3500);

  let riskBlocked = false;
  if (dailyPnl <= -maxDailyLossRs) {
    riskBlocked = true;
    memoryPts = 0;
    blocks.push(`Daily loss cap hit (₹${dailyPnl} <= -₹${maxDailyLossRs})`);
  }
  const sameLoss = findRecentSameSetupLoss(todayTrades, symbol, setup, 45);
  if (sameLoss && score < 12) {
    riskBlocked = true;
    memoryPts -= 6;
    blocks.push(`Anti-revenge: ${symbol} ${setup} stopped out ${sameLoss.minsAgo}m ago (₹${sameLoss.pnl})`);
  }
  if (consecLosses >= 2) {
    memoryPts -= 4;
    warns.push(`Tilt shield: ${consecLosses} consecutive losses today`);
  }
  memoryPts = clamp(memoryPts, 0, 15);

  // 6. Risk-to-Reward & Per-Lot Rupee Sizing Sanity (0-10)
  const lotRiskRs = Math.round(Math.max(0, effRisk) * Math.max(1, lotSize));
  const rrActual = effRisk > 0 && tp1 > entry ? Number(((tp1 - entry) / effRisk).toFixed(2)) : 0;
  let sizingPts = 7;
  if (lotRiskRs > maxRiskPerTradeRs) {
    riskBlocked = true;
    sizingPts = 1;
    blocks.push(`1-lot SL risk ₹${lotRiskRs.toLocaleString("en-IN")} > cap ₹${maxRiskPerTradeRs.toLocaleString("en-IN")} (skip high-risk lot)`);
  } else if (lotRiskRs <= maxRiskPerTradeRs * 0.65) {
    sizingPts += 2;
    pros.push(`Controlled risk ₹${lotRiskRs}`);
  }
  if (rrActual >= 2.2) sizingPts += 1;
  else if (rrActual < 1.5 && rrActual > 0) sizingPts -= 3;
  sizingPts = clamp(sizingPts, 0, 10);

  const conviction = clamp(
    Math.round(narrativePts + leaderPts + tapePts + runwayPts + memoryPts + sizingPts),
    0,
    100
  );
  const baseRequired = Number(cfg.minMindConviction ?? (isPreMove ? 66 : 54));
  const requiredConviction = baseRequired + (consecLosses >= 2 ? 12 : 0);

  let verdict = "ENTER_NOW";
  if (riskBlocked || blocks.some((b) => b.includes("Daily loss") || b.includes("1-lot SL") || b.includes("Anti-revenge") || b.includes("Pre-Move Coil blocked"))) {
    verdict = "SKIP_RISK";
  } else if (wallBlocked || exhaustionTrap || trapScore >= 45 || strongDivergence) {
    verdict = "SKIP_TRAP";
    if (exhaustionTrap && !blocks.some((b) => b.includes("1m"))) {
      blocks.push("1m sub-bar footprint detected exhaustion/opposing institutional flow");
    }
  } else if (conviction < requiredConviction) {
    verdict = "WAIT_CONFIRM";
  }

  const thesisParts = [];
  if (pros.length) thesisParts.push(pros.slice(0, 3).join(" · "));
  if (warns.length) thesisParts.push(`Watch: ${warns.slice(0, 2).join(", ")}`);
  const thesis =
    blocks.length > 0
      ? blocks[0]
      : thesisParts.join(" | ") || `${symbol} ${optType} ${setup} conviction ${conviction}/100`;

  const invalidation = `Option SL ₹${sl}${vwap > 0 ? ` · Spot ${isBull ? "<" : ">"} VWAP ₹${Math.round(vwap)}` : ""}`;
  const waitFor =
    verdict === "WAIT_CONFIRM"
      ? `Need conviction >=${requiredConviction} (now ${conviction}): ${warns[0] || "stronger buyer/volume follow-through"}`
      : verdict === "SKIP_TRAP"
        ? `Wait for clean break past ${oppWall ? oppWall.strike : "trap zone"} with aligned heavyweights`
        : verdict === "SKIP_RISK"
          ? "Wait for smaller-risk strike / fresh session reset"
          : "Execute strictly inside entry window";

  return {
    verdict,
    conviction,
    requiredConviction,
    lotRiskRs,
    rrActual,
    dailyPnl,
    consecLosses,
    oppWall,
    pillars: {
      narrative: narrativePts,
      leadership: leaderPts,
      optionTape: tapePts,
      oiRunway: runwayPts,
      liveMemory: memoryPts,
      riskSizing: sizingPts,
    },
    blocks,
    pros,
    warns,
    thesis,
    invalidation,
    waitFor,
  };
}
