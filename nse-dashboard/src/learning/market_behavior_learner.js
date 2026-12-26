/**
 * Live Market Behavior & Counterfactual Learning Engine (market_behavior_learner.js)
 *
 * Continuously observes unfolding daily market behavior while runScanner() hunts live setups:
 *  1. Tracks each day's Opening Archetype (GAP_UP / GAP_DOWN / FLAT), 15m ORB levels,
 *     heavyweight constituent divergence/thrust transitions, and India VIX shifts.
 *  2. Counterfactual Tracking: remembers FIRED, PRE_MOVE, BLOCKED_TRAP, and BLOCKED_CHASE events
 *     and grades what the option premium actually did 15–20 mins later (Saved Loss vs Missed Winner vs Confirmed Pre-Move).
 *  3. Supplies real-time + rolling multi-day behavioral lessons into ai_research_agent.js and server.js.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BEHAVIOR_MEMORY_FILE = path.join(__dirname, "..", "..", "data", "live_behavior_memory.json");

function getIstParts() {
  const sv = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" });
  return {
    date: sv.slice(0, 10),
    time: sv.slice(11, 16),
    hhmm: Number(sv.slice(11, 16).replace(":", "")),
  };
}

let _behMemCache = { mtimeMs: 0, data: null };

export function loadBehaviorMemory() {
  try {
    if (fs.existsSync(BEHAVIOR_MEMORY_FILE)) {
      const stat = fs.statSync(BEHAVIOR_MEMORY_FILE);
      if (_behMemCache.data && _behMemCache.mtimeMs === stat.mtimeMs) {
        return _behMemCache.data;
      }
      const parsed = JSON.parse(fs.readFileSync(BEHAVIOR_MEMORY_FILE, "utf8"));
      _behMemCache = { mtimeMs: stat.mtimeMs, data: parsed };
      return parsed;
    }
  } catch {
    // ignore corrupt behavior file
  }
  return {
    version: 1,
    updatedAt: null,
    sessions: {},
    counterfactuals: [],
    stats: {
      totalSettled: 0,
      trapsBlockedCorrectly: 0,
      trapsBlockedMissedWinner: 0,
      trapShieldAccuracyPct: null,
      preMovesTested: 0,
      preMovesConfirmed: 0,
      preMoveAccuracyPct: null,
    },
    bySetup: {},
    byCategory: {},
    lessons: [],
  };
}

export function saveBehaviorMemory(mem) {
  try {
    fs.writeFileSync(BEHAVIOR_MEMORY_FILE, JSON.stringify(mem, null, 2), "utf8");
    const stat = fs.statSync(BEHAVIOR_MEMORY_FILE);
    _behMemCache = { mtimeMs: stat.mtimeMs, data: mem };
  } catch {
    // ignore write errors
  }
}

let _lastObserveAt = 0;

/**
 * Observe live market behavior every ~60s across NIFTY/BANKNIFTY/SENSEX:
 * open gap vs PDC, ORB range, constituent divergence, regime transitions & VIX behavior.
 */
export function observeLiveMarketSnapshot(scanSnapshots = [], macroContext = {}) {
  if (Date.now() - _lastObserveAt < 55_000) return;
  if (!Array.isArray(scanSnapshots) || !scanSnapshots.length) return;
  _lastObserveAt = Date.now();

  const { date: todayIst, time, hhmm } = getIstParts();
  const mem = loadBehaviorMemory();

  // Derive the real latest trading session date from actual candles (avoid creating blank weekend sessions)
  let sessionDate = todayIst;
  for (const s of scanSnapshots) {
    const cs = s.candles || [];
    if (cs.length) {
      sessionDate = String(cs[cs.length - 1].ts).slice(0, 10);
      break;
    }
  }
  const isLiveToday = sessionDate === todayIst;

  if (!mem.sessions[sessionDate]) {
    mem.sessions[sessionDate] = {
      date: sessionDate,
      fiiDiiBias: macroContext?.fiiDiiBias || null,
      vixOpen: macroContext?.indiaVix ?? null,
      vixLatest: macroContext?.indiaVix ?? null,
      indices: {},
      events: [],
    };
  }
  const sess = mem.sessions[sessionDate];
  sess.fiiDiiBias = macroContext?.fiiDiiBias || sess.fiiDiiBias;
  if (macroContext?.indiaVix != null) {
    if (sess.vixOpen == null) sess.vixOpen = macroContext.indiaVix;
    sess.vixLatest = macroContext.indiaVix;
  }

  for (const snap of scanSnapshots) {
    const sym = snap.symbol;
    const candles = snap.candles || [];
    if (candles.length < 15) continue;

    const symSessDate = String(candles[candles.length - 1].ts).slice(0, 10);
    const todayBars = candles.filter((c) => String(c.ts).slice(0, 10) === symSessDate);
    const prevBars = candles.filter((c) => String(c.ts).slice(0, 10) < symSessDate);
    const pdc = prevBars.length ? prevBars[prevBars.length - 1].c : todayBars[0]?.o || candles[candles.length - 1].o;
    const latest = todayBars[todayBars.length - 1] || candles[candles.length - 1];
    const firstBar = todayBars[0] || latest;
    const gapPct = pdc > 0 ? Number((((firstBar.o - pdc) / pdc) * 100).toFixed(2)) : 0;
    const openType = gapPct >= 0.35 ? "GAP_UP" : gapPct <= -0.35 ? "GAP_DOWN" : "FLAT_OPEN";

    const orbBars = todayBars.slice(0, 3);
    const orbHigh = orbBars.length ? Math.max(...orbBars.map((b) => b.h)) : latest.h;
    const orbLow = orbBars.length ? Math.min(...orbBars.map((b) => b.l)) : latest.l;
    const prevIdx = sess.indices[sym] || {};

    const constInfo = macroContext?.constituents?.[sym];
    const behaviorTag = constInfo?.futureMoveBias || prevIdx.lastBehavior || snap.trendBias || "NEUTRAL";
    const dayMovePct = pdc > 0 ? Number((((latest.c - pdc) / pdc) * 100).toFixed(2)) : 0;
    const regimeNow = snap.trade?.regime || prevIdx.lastRegime || "RANGE";

    if (isLiveToday && hhmm >= 915 && hhmm <= 1530) {
      if (prevIdx.lastRegime && prevIdx.lastRegime !== regimeNow) {
        const msg = `${time} ${sym} regime shifted ${prevIdx.lastRegime} -> ${regimeNow} (spot ₹${latest.c})`;
        if (!sess.events.slice(0, 4).some((e) => e.includes(`${sym} regime shifted ${prevIdx.lastRegime} -> ${regimeNow}`))) {
          sess.events.unshift(msg);
        }
      }
      if (prevIdx.lastBehavior && prevIdx.lastBehavior !== behaviorTag && (behaviorTag.includes("BREAK") || behaviorTag.includes("TRAP"))) {
        const msg = `${time} ${sym} constituents: ${behaviorTag} (${constInfo?.weightedChangePct ?? 0}% wtd)`;
        if (!sess.events.slice(0, 6).some((e) => e.includes(`${sym} constituents: ${behaviorTag}`))) {
          sess.events.unshift(msg);
        }
      }
    }

    const nextPushers = (constInfo?.pushers || []).slice(0, 3).map((x) => `${x.symbol}(+${x.pChange}%)`);
    const nextPullers = (constInfo?.pullers || []).slice(0, 3).map((x) => `${x.symbol}(${x.pChange}%)`);

    sess.indices[sym] = {
      openType,
      gapPct,
      orbHigh: Number(orbHigh.toFixed(2)),
      orbLow: Number(orbLow.toFixed(2)),
      lastSpot: Number(latest.c.toFixed(2)),
      dayMovePct,
      lastRegime: regimeNow,
      lastBehavior: behaviorTag,
      aboveOrb: latest.c > orbHigh,
      belowOrb: latest.c < orbLow,
      topPushers: nextPushers.length ? nextPushers : (prevIdx.topPushers || []),
      topPullers: nextPullers.length ? nextPullers : (prevIdx.topPullers || []),
      updatedTime: isLiveToday ? time : (prevIdx.updatedTime || String(latest.ts).slice(11, 16)),
      hhmm: isLiveToday ? hhmm : Number(String(latest.ts).slice(11, 16).replace(":", "")) || 1530,
    };
  }

  sess.events = sess.events.slice(0, 25);

  // Drop empty non-trading weekend artifacts if they share identical EOD timestamps
  for (const [k, sVal] of Object.entries(mem.sessions)) {
    const dt = new Date(`${k}T12:00:00Z`).getUTCDay();
    if ((dt === 0 || dt === 6) && Object.keys(sVal?.indices || {}).every((sym) => sVal.indices[sym]?.dayMovePct === 0)) {
      delete mem.sessions[k];
    }
  }

  // Retain latest 14 sessions
  const sessionKeys = Object.keys(mem.sessions).sort();
  while (sessionKeys.length > 14) {
    const oldKey = sessionKeys.shift();
    if (oldKey) delete mem.sessions[oldKey];
  }

  mem.updatedAt = new Date().toLocaleString("en-IN");
  saveBehaviorMemory(mem);
}

/**
 * Record live trade candidates AND blocked traps / anti-chase / pre-move events so we can measure
 * whether our filters helped or hurt 15-20 mins later.
 */
export function recordCounterfactualEvent(trade) {
  if (!trade?.symbol || !trade?.strike || !trade?.option_type) return;
  const action = String(trade.action || "");
  let category = null;
  if (trade.isPreMove) category = "PRE_MOVE";
  else if (trade.has_trade) category = "FIRED";
  else if (action.startsWith("SKIPPED FAKE MOVE TRAP")) category = "BLOCKED_TRAP";
  else if (action.startsWith("SKIPPED CHASE")) category = "BLOCKED_CHASE";
  else if (action.startsWith("FILTERED BY RULE")) category = "BLOCKED_RULE";
  else return;

  const refPrice = Number(trade.liveLtp || trade.entry || 0);
  if (!refPrice || refPrice <= 0) return;

  const mem = loadBehaviorMemory();
  const cKey = `${trade.symbol}|${trade.strike}|${trade.option_type}|${category}`;
  const recentDup = (mem.counterfactuals || []).find(
    (c) => !c.settled && c.key === cKey && Date.now() - c.createdAt < 10 * 60_000
  );
  if (recentDup) return;

  const { date, time } = getIstParts();
  mem.counterfactuals.unshift({
    id: `CF_${Date.now()}_${trade.symbol}`,
    key: cKey,
    date,
    time,
    symbol: trade.symbol,
    contract: `${trade.symbol} ${trade.strike} ${trade.option_type}`,
    strike: trade.strike,
    option_type: trade.option_type,
    instrument_key: trade.option_instrument_key || null,
    category,
    setup: trade.setup || "UNKNOWN",
    regime: trade.regime || "RANGE",
    refPrice,
    latestPrice: refPrice,
    peakPrice: refPrice,
    lowPrice: refPrice,
    reason: String(trade.reason || action).slice(0, 160),
    createdAt: Date.now(),
    settleAfterMs: Date.now() + 18 * 60_000,
    settled: false,
    verdict: null,
  });

  mem.counterfactuals = mem.counterfactuals.slice(0, 80);
  saveBehaviorMemory(mem);
}

/**
 * Option B situational learning: track live intra-bar L2/OFI/Micro-Price/VPIN PRE-MOVE WATCH alerts
 * (never auto-executes) and grade 18m later so the bot learns true pre-move hit rates.
 */
export function recordPreMoveWatchEvent(ofIntel, ocRows = []) {
  const pm = ofIntel?.preMoveWatch;
  if (!pm?.active || !ofIntel?.symbol || !pm.side) return;
  const atm = (ocRows || []).find((r) => r.tag === "ATM" || r.ce_tag === "ATM" || r.pe_tag === "ATM") || (ocRows || [])[Math.floor((ocRows || []).length / 2)];
  const strike = atm?.strike || null;
  const optLtp = pm.side === "CE" ? Number(atm?.ce_ltp || 0) : Number(atm?.pe_ltp || 0);
  const optKey = pm.side === "CE" ? atm?.ce_instrument_key : atm?.pe_instrument_key;
  if (!strike || !optLtp || optLtp <= 0) return;

  recordCounterfactualEvent({
    symbol: ofIntel.symbol,
    strike,
    option_type: pm.side,
    option_instrument_key: optKey || null,
    isPreMove: true,
    has_trade: false,
    setup: "L2_PRE_MOVE_WATCH",
    regime: "INTRA_BAR",
    liveLtp: optLtp,
    reason: `OFI ${pm.quant?.ofiNorm ?? "--"} · μPx ${pm.quant?.microEdgeTicks ?? "--"}t · VPIN ${pm.quant?.vpin ?? "--"} · ${(pm.reasons || []).join(", ")}`,
  });
}

/**
 * Track live option prices for pending counterfactual checks and grade outcomes after 18 minutes.
 */
export function evaluateCounterfactualOutcomes(ocRowsBySymbol = {}, liveQuotes = {}) {
  const mem = loadBehaviorMemory();
  if (!mem.bySetup) mem.bySetup = {};
  if (!mem.byCategory) mem.byCategory = {};
  const list = mem.counterfactuals || [];
  const { date: todayIst, hhmm } = getIstParts();
  let dirty = false;

  for (const cf of list) {
    if (cf.settled) continue;
    let curr = cf.instrument_key ? liveQuotes[cf.instrument_key]?.last : null;
    if ((curr == null || curr <= 0) && Array.isArray(ocRowsBySymbol[cf.symbol])) {
      const row = ocRowsBySymbol[cf.symbol].find((r) => Number(r.strike) === Number(cf.strike));
      curr = cf.option_type === "CE" ? row?.ce_ltp : row?.pe_ltp;
    }
    if (curr != null && Number(curr) > 0) {
      const px = Number(curr);
      if (px !== cf.latestPrice) {
        cf.latestPrice = px;
        cf.peakPrice = Math.max(cf.peakPrice || px, px);
        cf.lowPrice = Math.min(cf.lowPrice || px, px);
        dirty = true;
      }
    }

    const staleEodOrOldDay =
      (cf.date && cf.date < todayIst) ||
      (cf.date === todayIst && hhmm >= 1530 && Date.now() - cf.createdAt >= 3 * 60_000);
    if (Date.now() >= cf.settleAfterMs || staleEodOrOldDay) {
      cf.settled = true;
      dirty = true;
      const peakGainPct = cf.refPrice > 0 ? Number((((cf.peakPrice - cf.refPrice) / cf.refPrice) * 100).toFixed(1)) : 0;
      const maxDrawPct = cf.refPrice > 0 ? Number((((cf.lowPrice - cf.refPrice) / cf.refPrice) * 100).toFixed(1)) : 0;
      cf.peakGainPct = peakGainPct;
      cf.maxDrawPct = maxDrawPct;

      if (cf.category.startsWith("BLOCKED")) {
        if (peakGainPct >= 18 && maxDrawPct > -8) {
          cf.verdict = "MISSED_WINNER";
          mem.stats.trapsBlockedMissedWinner += 1;
        } else {
          cf.verdict = "GOOD_SHIELD";
          mem.stats.trapsBlockedCorrectly += 1;
        }
      } else if (cf.category === "PRE_MOVE") {
        mem.stats.preMovesTested += 1;
        if (peakGainPct >= 12) {
          cf.verdict = "PRE_MOVE_CONFIRMED";
          mem.stats.preMovesConfirmed += 1;
        } else {
          cf.verdict = "PRE_MOVE_FIZZLED";
        }
      } else {
        cf.verdict = peakGainPct >= 15 ? "FOLLOWED_THROUGH" : "STALLED";
      }

      // Update per-category accuracy tracking
      const catRec = mem.byCategory[cf.category] || { total: 0, wins: 0 };
      catRec.total += 1;
      if (["GOOD_SHIELD", "PRE_MOVE_CONFIRMED", "FOLLOWED_THROUGH"].includes(cf.verdict)) catRec.wins += 1;
      catRec.accuracyPct = Number(((catRec.wins / catRec.total) * 100).toFixed(1));
      mem.byCategory[cf.category] = catRec;

      // Aggregate per-(symbol|setup) live follow-through performance for actionable setups
      if (cf.category === "FIRED" || cf.category === "PRE_MOVE") {
        const sKey = `${cf.symbol}|${cf.setup || "UNKNOWN"}`;
        const prevS = mem.bySetup[sKey] || {
          symbol: cf.symbol,
          setup: cf.setup || "UNKNOWN",
          tested: 0,
          hits: 0,
          sumPeakPct: 0,
          sumDrawPct: 0,
        };
        prevS.tested += 1;
        if (cf.verdict === "FOLLOWED_THROUGH" || cf.verdict === "PRE_MOVE_CONFIRMED") prevS.hits += 1;
        prevS.sumPeakPct = Number((prevS.sumPeakPct + peakGainPct).toFixed(1));
        prevS.sumDrawPct = Number((prevS.sumDrawPct + maxDrawPct).toFixed(1));
        prevS.hitRatePct = Number(((prevS.hits / prevS.tested) * 100).toFixed(1));
        prevS.avgPeakPct = Number((prevS.sumPeakPct / prevS.tested).toFixed(1));
        prevS.avgDrawPct = Number((prevS.sumDrawPct / prevS.tested).toFixed(1));
        prevS.lastVerdict = cf.verdict;
        prevS.updatedAt = cf.date;
        mem.bySetup[sKey] = prevS;
      }

      mem.stats.totalSettled += 1;
      const shieldTot = mem.stats.trapsBlockedCorrectly + mem.stats.trapsBlockedMissedWinner;
      mem.stats.trapShieldAccuracyPct = shieldTot > 0 ? Number(((mem.stats.trapsBlockedCorrectly / shieldTot) * 100).toFixed(1)) : null;
      mem.stats.preMoveAccuracyPct =
        mem.stats.preMovesTested > 0 ? Number(((mem.stats.preMovesConfirmed / mem.stats.preMovesTested) * 100).toFixed(1)) : null;

      const lessonText = `[${cf.date} ${cf.time}] ${cf.contract} (${cf.category}/${cf.setup}): ref ₹${cf.refPrice}, peak +${peakGainPct}%, low ${maxDrawPct}% -> ${cf.verdict}`;
      mem.lessons = [lessonText, ...(mem.lessons || [])].slice(0, 30);
    }
  }

  if (dirty) {
    mem.updatedAt = new Date().toLocaleString("en-IN");
    saveBehaviorMemory(mem);
  }
}

export function getSetupLiveEdge(symbol, setup) {
  const mem = loadBehaviorMemory();
  const s = mem.bySetup?.[`${symbol}|${setup}`] || null;
  if (!s || s.tested < 4) return { tested: s?.tested || 0, hitRatePct: s?.hitRatePct ?? null, scoreDelta: 0, tag: null };
  if (s.hitRatePct >= 65 && (s.avgPeakPct ?? 0) >= 16) {
    return { ...s, scoreDelta: 1, tag: `Live Edge +${s.hitRatePct}% (${s.tested}T)` };
  }
  if (s.hitRatePct < 25) {
    return { ...s, scoreDelta: -2, tag: `Live Caution ${s.hitRatePct}% (${s.tested}T)` };
  }
  return { ...s, scoreDelta: 0, tag: null };
}

/**
 * Concise summary passed into AI research prompts & UI Live Behavior strip.
 */
export function getBehaviorLearningContext() {
  const mem = loadBehaviorMemory();
  const { date: todayIst } = getIstParts();
  const sessionKeys = Object.keys(mem.sessions || {}).sort();
  const latestKey = sessionKeys[sessionKeys.length - 1] || todayIst;
  const todaySess = mem.sessions?.[todayIst] || mem.sessions?.[latestKey] || null;
  const recentKeys = sessionKeys.slice().reverse().slice(0, 3);
  const recentSessions = recentKeys.map((k) => mem.sessions[k]);

  const unsettled = (mem.counterfactuals || []).filter((c) => !c.settled);
  return {
    todaySession: todaySess,
    recentSessionsCount: sessionKeys.length,
    recentSessions,
    stats: mem.stats || {},
    bySetup: mem.bySetup || {},
    byCategory: mem.byCategory || {},
    recentLessons: (mem.lessons || []).slice(0, 8),
    activeCounterfactuals: unsettled.length,
    activeCounterfactualKeys: [...new Set(unsettled.map((c) => c.instrument_key).filter(Boolean))],
  };
}
