/**
 * Virtual Shadow Paper-Trading Engine & Signal-to-Outcome Counterfactual Grader
 * (src/workforce/shadow_paper_trader.js)
 *
 * STRICT SAFETY: 100% VIRTUAL (`paperOnly: true`). NEVER places real broker orders.
 * Opens simulated positions ONLY on verified live BUY CE / BUY PE signals using
 * conservative ask-side fill + real NSE option charges (`calcRealNseOptionCharges`).
 * Automatically trails SL to breakeven at Target 1, closes on SL / Target 2 / EOD,
 * routes virtual net losses into `handleTradeClosedWithLoss()`, and grades every
 * logged signal 15-30 minutes later (feeding helpfulness back into RAG quality).
 */

import crypto from "crypto";
import { recordRagOutcomeFeedback } from "../agent_platform/repository/vector_rag_store.js";
import { loadBehaviorMemory } from "../learning/market_behavior_learner.js";
import { calcRealNseOptionCharges } from "../trading/strategy.js";
import { emitWorkforceEvent } from "./event_bus.js";
import { recordIntelligenceEntry, TRACKER_CATEGORIES } from "./intelligence_tracker.js";
import { handleTradeClosedWithLoss } from "./trade_loss_investigator.js";
import { getWorkforceDb } from "./workforce_db.js";

const _memShadowTrades = [];
const _memOutcomes = [];
const MEM_CAP = 250;

function safeJson(raw, fallback) {
  if (raw == null) return fallback;
  if (typeof raw === "object") return raw;
  try { return JSON.parse(raw); } catch { return fallback; }
}

function hydrateTrade(row) {
  if (!row) return null;
  return {
    tradeId: row.trade_id,
    symbol: row.symbol,
    action: row.action,
    contract: row.contract,
    strategyId: row.strategy_id,
    regime: row.regime,
    lotSize: Number(row.lot_size || 0),
    entryPrice: Number(row.entry_price || 0),
    currentPrice: Number(row.current_price || 0),
    stopLoss: Number(row.stop_loss || 0),
    target1: Number(row.target1 || 0),
    target2: Number(row.target2 || 0),
    exitPrice: row.exit_price == null ? null : Number(row.exit_price),
    exitReason: row.exit_reason || null,
    grossPnl: Number(row.gross_pnl || 0),
    chargesRs: Number(row.charges_rs || 0),
    netPnl: Number(row.net_pnl || 0),
    status: row.status,
    paperOnly: true,
    openedAt: row.opened_at,
    closedAt: row.closed_at || null,
    meta: safeJson(row.meta_json, {}),
  };
}

function hydrateOutcome(row) {
  if (!row) return null;
  return {
    outcomeId: row.outcome_id,
    symbol: row.symbol,
    action: row.action,
    contract: row.contract || "",
    regime: row.regime || "UNKNOWN",
    strategyId: row.strategy_id || "",
    entrySpot: row.entry_spot == null ? null : Number(row.entry_spot),
    entryOptionLtp: row.entry_option_ltp == null ? null : Number(row.entry_option_ltp),
    stopLoss: row.stop_loss == null ? null : Number(row.stop_loss),
    target1: row.target1 == null ? null : Number(row.target1),
    conviction: row.conviction == null ? null : Number(row.conviction),
    status: row.status,
    grade: row.grade || "PENDING",
    spotAtGrade: row.spot_at_grade == null ? null : Number(row.spot_at_grade),
    optionLtpAtGrade: row.option_ltp_at_grade == null ? null : Number(row.option_ltp_at_grade),
    movePct: row.move_pct == null ? null : Number(row.move_pct),
    ragChunkIds: safeJson(row.rag_chunk_ids_json, []),
    createdAt: row.created_at,
    gradeAfterMs: Number(row.grade_after_ms || 0),
    gradedAt: row.graded_at || null,
  };
}

function extractOptionLtp(optionChain, contract = "", action = "") {
  const rows = Array.isArray(optionChain?.rows) ? optionChain.rows : [];
  if (!rows.length) return null;
  const isCe = String(contract).toUpperCase().includes("CE") || String(action).toUpperCase().includes("CE");
  const isPe = String(contract).toUpperCase().includes("PE") || String(action).toUpperCase().includes("PE");
  if (!isCe && !isPe) return null;
  const m = String(contract).match(/\b(\d{4,6})\b/);
  const strike = m ? Number(m[1]) : null;
  if (!strike) return null;
  const row = rows.find((r) => Number(r.strike) === strike);
  if (!row) return null;
  const ltp = Number(isCe ? row.ce_ltp : row.pe_ltp);
  return ltp > 0 ? ltp : null;
}

function extractSpot(marketSnap, symbol) {
  const sym = String(symbol || "").toUpperCase();
  const hit = Array.isArray(marketSnap?.indices)
    ? marketSnap.indices.find((i) => String(i.symbol || "").toUpperCase() === sym)
    : null;
  const px = Number(hit?.last ?? 0);
  return px > 0 ? px : null;
}

function listOpenShadowTrades() {
  const db = getWorkforceDb();
  if (db) {
    try {
      return db.prepare("SELECT * FROM wf_shadow_trades WHERE status = 'OPEN' ORDER BY opened_at DESC").all().map(hydrateTrade);
    } catch { return []; }
  }
  return _memShadowTrades.filter((t) => t.status === "OPEN");
}

/**
 * Open a virtual shadow paper trade from a verified BUY CE / BUY PE signal.
 */
export function openShadowPaperTradeFromSignal(signal, { nowMs = Date.now() } = {}) {
  if (!signal || typeof signal !== "object") {
    return { ok: false, skipped: true, reason: "Missing signal" };
  }
  const act = String(signal.action || "").toUpperCase();
  if (act !== "BUY CE" && act !== "BUY PE") {
    return { ok: false, skipped: true, reason: `Non-actionable verdict (${act || "WAIT"})` };
  }
  if (!signal.liveOptionVerified) {
    return { ok: false, skipped: true, reason: "Live option quote/spread not verified" };
  }
  const entry = Number(signal.entryHigh || signal.entryLow || 0);
  const sl = Number(signal.stopLoss || 0);
  const t1 = Number(signal.target1 || 0);
  const t2 = Number(signal.target2 || t1 * 1.15);
  const lotSize = Number(signal.lotSize || 0);
  if (!(entry > 0 && sl > 0 && t1 > 0 && lotSize > 0)) {
    return { ok: false, skipped: true, reason: "Incomplete entry/SL/target/lotSize plan" };
  }

  const symbol = String(signal.symbol || "NIFTY").toUpperCase();
  const alreadyOpen = listOpenShadowTrades().find((t) => t.symbol === symbol);
  if (alreadyOpen) {
    return { ok: true, skipped: true, reason: `Shadow trade already open on ${symbol} (${alreadyOpen.tradeId})` };
  }

  const tradeId = `SHD-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const nowIso = new Date(nowMs).toISOString();
  const contract = String(signal.contract || `${symbol} ${act.slice(-2)}`);
  const strategyId = String(signal.matchedStrategy?.strategyId || "E2E_SIGNAL");
  const regime = String(signal.regime || "UNKNOWN").toUpperCase();
  const meta = {
    paperOnly: true,
    conviction: signal.conviction ?? null,
    entryZone: signal.entryLow && signal.entryHigh ? [signal.entryLow, signal.entryHigh] : null,
    trailingMovedToBe: false,
    ragChunkIds: (signal.matchedMistakeGuards || []).map((g) => g.id).filter(Boolean),
  };

  const db = getWorkforceDb();
  if (db) {
    db.prepare(`
      INSERT INTO wf_shadow_trades (
        trade_id, symbol, action, contract, strategy_id, regime, lot_size,
        entry_price, current_price, stop_loss, target1, target2,
        status, paper_only, opened_at, meta_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', 1, ?, ?)
    `).run(tradeId, symbol, act, contract, strategyId, regime, lotSize, entry, entry, sl, t1, t2, nowIso, JSON.stringify(meta));
  } else {
    _memShadowTrades.unshift({
      tradeId, symbol, action: act, contract, strategyId, regime, lotSize,
      entryPrice: entry, currentPrice: entry, stopLoss: sl, target1: t1, target2: t2,
      exitPrice: null, exitReason: null, grossPnl: 0, chargesRs: 0, netPnl: 0,
      status: "OPEN", paperOnly: true, openedAt: nowIso, closedAt: null, meta,
    });
    if (_memShadowTrades.length > MEM_CAP) _memShadowTrades.length = MEM_CAP;
  }

  emitWorkforceEvent({
    roleId: "MARKET_ANALYST",
    department: "Market Intelligence",
    event: "SHADOW_PAPER_OPENED",
    status: "ANALYZING",
    taskId: tradeId,
    message: `[SHADOW PAPER] Opened ${symbol} ${act} ${contract} @ ₹${entry} (SL ₹${sl}, T1 ₹${t1})`,
    meta: { tradeId, symbol, contract, entry, sl, t1, paperOnly: true },
  });

  recordIntelligenceEntry({
    category: TRACKER_CATEGORIES.TRADE_OUTCOME,
    symbol,
    roleId: "MARKET_ANALYST",
    title: `Shadow Open: ${contract} @ ₹${entry}`,
    summary: `Virtual paper entry (${strategyId}, ${regime}). SL ₹${sl}, T1 ₹${t1}, T2 ₹${t2}, Lot ${lotSize}.`,
    status: "OPEN",
    score: entry,
    evidenceRefs: [tradeId, contract, strategyId],
    meta: { paperOnly: true, tradeId, contract, entry, sl, t1, t2 },
  });

  return { ok: true, opened: true, tradeId, symbol, action: act, contract, entryPrice: entry, stopLoss: sl, target1: t1, target2: t2, paperOnly: true };
}

/**
 * Close a virtual shadow paper trade with realistic NSE charges and trigger
 * automatic post-trade loss investigation if virtual net P&L < ₹0.
 */
export function closeShadowPaperTrade(tradeId, { exitPrice, exitReason = "MANUAL_CLOSE", nowMs = Date.now(), triggerLossStudy = true } = {}) {
  const cleanExit = Number(exitPrice || 0);
  if (!(cleanExit > 0)) return { ok: false, error: "Valid exitPrice required" };

  const db = getWorkforceDb();
  let trade = null;
  if (db) {
    const row = db.prepare("SELECT * FROM wf_shadow_trades WHERE trade_id = ?").get(String(tradeId));
    trade = hydrateTrade(row);
  } else {
    trade = _memShadowTrades.find((t) => t.tradeId === String(tradeId)) || null;
  }
  if (!trade) return { ok: false, error: "Shadow trade not found" };
  if (trade.status !== "OPEN") return { ok: true, alreadyClosed: true, trade };

  const grossPnl = Number(((cleanExit - trade.entryPrice) * trade.lotSize).toFixed(2));
  const chargesRs = Number(calcRealNseOptionCharges(trade.entryPrice, cleanExit, trade.lotSize) || 0);
  const netPnl = Number((grossPnl - chargesRs).toFixed(2));
  const nowIso = new Date(nowMs).toISOString();

  if (db) {
    db.prepare(`
      UPDATE wf_shadow_trades
      SET current_price = ?, exit_price = ?, exit_reason = ?, gross_pnl = ?, charges_rs = ?, net_pnl = ?, status = 'CLOSED', closed_at = ?
      WHERE trade_id = ?
    `).run(cleanExit, cleanExit, exitReason, grossPnl, chargesRs, netPnl, nowIso, trade.tradeId);
  } else {
    trade.currentPrice = cleanExit;
    trade.exitPrice = cleanExit;
    trade.exitReason = exitReason;
    trade.grossPnl = grossPnl;
    trade.chargesRs = chargesRs;
    trade.netPnl = netPnl;
    trade.status = "CLOSED";
    trade.closedAt = nowIso;
  }

  const closed = { ...trade, exitPrice: cleanExit, exitReason, grossPnl, chargesRs, netPnl, status: "CLOSED", closedAt: nowIso };

  recordIntelligenceEntry({
    category: TRACKER_CATEGORIES.TRADE_OUTCOME,
    symbol: closed.symbol,
    roleId: netPnl >= 0 ? "MARKET_ANALYST" : "RISK_OFFICER",
    title: `Shadow Closed: ${closed.contract} (${netPnl >= 0 ? "+" : ""}₹${netPnl})`,
    summary: `${exitReason}: Entry ₹${closed.entryPrice} → Exit ₹${cleanExit} | Gross ₹${grossPnl} − Charges ₹${chargesRs} = Net ₹${netPnl} (Virtual).`,
    status: netPnl >= 0 ? "WIN" : "LOSS",
    score: netPnl,
    evidenceRefs: [closed.tradeId, exitReason, closed.strategyId],
    meta: { paperOnly: true, tradeId: closed.tradeId, grossPnl, chargesRs, netPnl, exitReason },
  });

  emitWorkforceEvent({
    roleId: netPnl >= 0 ? "MARKET_ANALYST" : "RISK_OFFICER",
    department: "Risk Management",
    event: "SHADOW_PAPER_CLOSED",
    status: netPnl >= 0 ? "COMPLETED" : "REVIEWING",
    taskId: closed.tradeId,
    message: `[SHADOW PAPER] Closed ${closed.contract} (${exitReason}) Net ₹${netPnl}`,
    meta: { tradeId: closed.tradeId, netPnl, exitReason, paperOnly: true },
  });

  // Closed-loop learning: trigger real loss investigation on virtual net loss
  let lossStudy = null;
  if (triggerLossStudy && netPnl < 0) {
    try {
      lossStudy = handleTradeClosedWithLoss({
        tradeId: closed.tradeId,
        symbol: closed.symbol,
        strategyId: closed.strategyId,
        strategyVersion: "1.0.0",
        regime: closed.regime,
        entryPrice: closed.entryPrice,
        exitPrice: cleanExit,
        qty: closed.lotSize,
        grossPnl,
        charges: chargesRs,
        netLotPnl: netPnl,
        exitReason,
        paperOnly: true,
      });
    } catch { /* non-blocking */ }
  }

  return { ok: true, trade: closed, lossStudy };
}

/**
 * Mark-to-market all open shadow trades, trail SL to breakeven at Target 1,
 * and close on SL_HIT, TARGET2_HIT, or EOD_SQUARE_OFF.
 */
export function updateOpenShadowTrades({ optionChainMap = {}, forceEodClose = false, nowMs = Date.now(), triggerLossStudy = true } = {}) {
  const opens = listOpenShadowTrades();
  const updated = [];
  const closed = [];
  const db = getWorkforceDb();

  for (const t of opens) {
    const oc = optionChainMap?.[t.symbol] || null;
    const liveLtp = extractOptionLtp(oc, t.contract, t.action);
    const markPx = liveLtp != null ? liveLtp : t.currentPrice;
    const grossPnl = Number(((markPx - t.entryPrice) * t.lotSize).toFixed(2));
    let nextSl = t.stopLoss;
    const meta = { ...(t.meta || {}) };

    if (markPx >= t.target1 && !meta.trailingMovedToBe) {
      nextSl = Math.max(nextSl, t.entryPrice);
      meta.trailingMovedToBe = true;
    }

    if (forceEodClose) {
      const c = closeShadowPaperTrade(t.tradeId, { exitPrice: markPx, exitReason: "EOD_SQUARE_OFF", nowMs, triggerLossStudy });
      if (c.ok && c.trade) closed.push(c.trade);
      continue;
    }

    if (liveLtp != null && liveLtp <= nextSl) {
      const c = closeShadowPaperTrade(t.tradeId, { exitPrice: liveLtp, exitReason: meta.trailingMovedToBe ? "TRAILED_SL_HIT" : "SL_HIT", nowMs, triggerLossStudy });
      if (c.ok && c.trade) closed.push(c.trade);
      continue;
    }

    if (liveLtp != null && liveLtp >= t.target2) {
      const c = closeShadowPaperTrade(t.tradeId, { exitPrice: liveLtp, exitReason: "TARGET2_HIT", nowMs, triggerLossStudy });
      if (c.ok && c.trade) closed.push(c.trade);
      continue;
    }

    if (db) {
      db.prepare("UPDATE wf_shadow_trades SET current_price = ?, stop_loss = ?, gross_pnl = ?, meta_json = ? WHERE trade_id = ?")
        .run(markPx, nextSl, grossPnl, JSON.stringify(meta), t.tradeId);
    } else {
      const hit = _memShadowTrades.find((x) => x.tradeId === t.tradeId);
      if (hit) {
        hit.currentPrice = markPx;
        hit.stopLoss = nextSl;
        hit.grossPnl = grossPnl;
        hit.meta = meta;
      }
    }
    updated.push({ tradeId: t.tradeId, symbol: t.symbol, currentPrice: markPx, stopLoss: nextSl, grossPnl });
  }

  return { ok: true, openChecked: opens.length, updated, closed };
}

/**
 * Record a pending signal verdict so it is objectively graded 15-30 min later.
 */
export function recordPendingSignalOutcome(signal, { gradeDelayMs = 15 * 60_000, nowMs = Date.now(), dedupeWindowMs = 600_000 } = {}) {
  if (!signal?.symbol || !signal?.action) return { ok: false, skipped: true };
  const symbol = String(signal.symbol).toUpperCase();
  const action = String(signal.action).toUpperCase();
  const regime = String(signal.regime || "UNKNOWN").toUpperCase();
  const db = getWorkforceDb();

  if (dedupeWindowMs > 0) {
    const cutoffIso = new Date(nowMs - dedupeWindowMs).toISOString();
    if (db) {
      try {
        const dup = db.prepare(
          "SELECT outcome_id FROM wf_signal_outcomes WHERE symbol = ? AND action = ? AND regime = ? AND created_at >= ? LIMIT 1"
        ).get(symbol, action, regime, cutoffIso);
        if (dup) return { ok: true, deduped: true, outcomeId: dup.outcome_id };
      } catch { /* ignore */ }
    } else {
      const dup = _memOutcomes.find((o) => o.symbol === symbol && o.action === action && o.regime === regime && o.createdAt >= cutoffIso);
      if (dup) return { ok: true, deduped: true, outcomeId: dup.outcomeId };
    }
  }

  const outcomeId = `OUT-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const createdAt = new Date(nowMs).toISOString();
  const gradeAfterMs = nowMs + Math.max(0, Number(gradeDelayMs || 0));
  const entrySpot = signal.spot != null && Number(signal.spot) > 0 ? Number(signal.spot) : null;
  const entryOpt = signal.entryHigh != null && Number(signal.entryHigh) > 0 ? Number(signal.entryHigh) : null;
  const ragChunkIds = (signal.matchedMistakeGuards || []).map((g) => g.id).filter(Boolean);

  if (db) {
    db.prepare(`
      INSERT INTO wf_signal_outcomes (
        outcome_id, symbol, action, contract, regime, strategy_id,
        entry_spot, entry_option_ltp, stop_loss, target1, conviction,
        status, grade, rag_chunk_ids_json, created_at, grade_after_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'PENDING', ?, ?, ?)
    `).run(
      outcomeId, symbol, action, String(signal.contract || ""), regime,
      String(signal.matchedStrategy?.strategyId || ""),
      entrySpot, entryOpt,
      signal.stopLoss != null ? Number(signal.stopLoss) : null,
      signal.target1 != null ? Number(signal.target1) : null,
      signal.conviction != null ? Number(signal.conviction) : null,
      JSON.stringify(ragChunkIds), createdAt, gradeAfterMs
    );
  } else {
    _memOutcomes.unshift({
      outcomeId, symbol, action, contract: String(signal.contract || ""), regime,
      strategyId: String(signal.matchedStrategy?.strategyId || ""),
      entrySpot, entryOptionLtp: entryOpt,
      stopLoss: signal.stopLoss != null ? Number(signal.stopLoss) : null,
      target1: signal.target1 != null ? Number(signal.target1) : null,
      conviction: signal.conviction != null ? Number(signal.conviction) : null,
      status: "PENDING", grade: "PENDING", spotAtGrade: null, optionLtpAtGrade: null,
      movePct: null, ragChunkIds, createdAt, gradeAfterMs, gradedAt: null,
    });
    if (_memOutcomes.length > MEM_CAP) _memOutcomes.length = MEM_CAP;
  }

  return { ok: true, outcomeId, gradeAfterMs };
}

/**
 * Grade all matured pending signal outcomes objectively and feed helpfulness back into RAG.
 */
export function gradePendingSignalOutcomes({ marketSnap = null, optionChainMap = {}, nowMs = Date.now() } = {}) {
  const db = getWorkforceDb();
  let dueRows = [];
  if (db) {
    try {
      dueRows = db.prepare("SELECT * FROM wf_signal_outcomes WHERE status = 'PENDING' AND grade_after_ms <= ? ORDER BY grade_after_ms ASC LIMIT 40")
        .all(nowMs)
        .map(hydrateOutcome);
    } catch { dueRows = []; }
  } else {
    dueRows = _memOutcomes.filter((o) => o.status === "PENDING" && o.gradeAfterMs <= nowMs).slice(0, 40);
  }

  const graded = [];
  for (const o of dueRows) {
    const spotNow = extractSpot(marketSnap, o.symbol);
    const optNow = extractOptionLtp(optionChainMap?.[o.symbol], o.contract, o.action);
    if (spotNow == null && optNow == null) continue;

    let movePct = null;
    if (o.entrySpot && spotNow) {
      movePct = Number((((spotNow - o.entrySpot) / o.entrySpot) * 100).toFixed(3));
    }

    const isBull = o.action.includes("CE");
    const isBear = o.action.includes("PE");
    const isBuy = o.action === "BUY CE" || o.action === "BUY PE";
    const alignedMove = movePct != null ? (isBear ? -movePct : isBull ? movePct : movePct) : null;

    let grade = "FLAT_NOISE";
    if (isBuy && optNow != null && o.target1 != null && optNow >= o.target1) {
      grade = "HIT_TARGET";
    } else if (isBuy && optNow != null && o.stopLoss != null && optNow <= o.stopLoss) {
      grade = "HIT_SL";
    } else if (isBuy && alignedMove != null) {
      grade = alignedMove >= 0.25 ? "DIRECTION_CORRECT" : alignedMove <= -0.25 ? "DIRECTION_WRONG" : "FLAT_NOISE";
    } else if (movePct != null) {
      // Blocked / WAIT / SETUP_PENDING / WATCH counterfactual grading
      const biasMove = isBear ? -movePct : isBull ? movePct : Math.abs(movePct) * -1;
      if (!isBull && !isBear) {
        grade = Math.abs(movePct) >= 0.45 ? "MISSED_WINNER" : "FLAT_NOISE";
      } else {
        grade = biasMove <= -0.35 ? "TRAP_SAVED" : biasMove >= 0.45 ? "MISSED_WINNER" : "FLAT_NOISE";
      }
    }

    const gradedAt = new Date(nowMs).toISOString();
    if (db) {
      db.prepare(`
        UPDATE wf_signal_outcomes
        SET status = 'GRADED', grade = ?, spot_at_grade = ?, option_ltp_at_grade = ?, move_pct = ?, graded_at = ?
        WHERE outcome_id = ?
      `).run(grade, spotNow, optNow, movePct, gradedAt, o.outcomeId);
    } else {
      const hit = _memOutcomes.find((x) => x.outcomeId === o.outcomeId);
      if (hit) {
        hit.status = "GRADED";
        hit.grade = grade;
        hit.spotAtGrade = spotNow;
        hit.optionLtpAtGrade = optNow;
        hit.movePct = movePct;
        hit.gradedAt = gradedAt;
      }
    }

    if (o.ragChunkIds?.length && ["HIT_TARGET", "DIRECTION_CORRECT", "TRAP_SAVED", "HIT_SL", "DIRECTION_WRONG"].includes(grade)) {
      const helpful = grade === "HIT_TARGET" || grade === "DIRECTION_CORRECT" || grade === "TRAP_SAVED";
      try { recordRagOutcomeFeedback(o.ragChunkIds, { helpful }); } catch { /* non-blocking */ }
    }

    recordIntelligenceEntry({
      category: TRACKER_CATEGORIES.TRADE_OUTCOME,
      symbol: o.symbol,
      roleId: "INDEPENDENT_VALIDATOR",
      title: `Graded: ${o.symbol} ${o.action} → ${grade}`,
      summary: `Move ${movePct != null ? `${movePct >= 0 ? "+" : ""}${movePct}%` : "--"}${optNow != null ? ` · Opt ₹${optNow}` : ""} (${o.regime})`,
      status: grade,
      score: movePct,
      evidenceRefs: [o.outcomeId, o.contract].filter(Boolean),
      meta: { outcomeId: o.outcomeId, grade, movePct, optNow, spotNow },
    });

    graded.push({ outcomeId: o.outcomeId, symbol: o.symbol, action: o.action, grade, movePct });
  }

  return { ok: true, gradedCount: graded.length, graded };
}

/**
 * Combined tick runner invoked during live market hours by Autopilot or operator endpoint.
 */
export function evaluateShadowPaperTradesTick({
  signalBundle = null,
  marketSnap = null,
  optionChainMap = {},
  forceEodClose = false,
  nowMs = Date.now(),
} = {}) {
  const mtm = updateOpenShadowTrades({ optionChainMap, forceEodClose, nowMs });
  const best = signalBundle?.bestSignal || null;
  const openAttempt = !forceEodClose && best ? openShadowPaperTradeFromSignal(best, { nowMs }) : null;
  const pendingRec = best ? recordPendingSignalOutcome(best, { nowMs }) : null;
  const grading = gradePendingSignalOutcomes({ marketSnap, optionChainMap, nowMs });
  return { ok: true, mtm, openAttempt, pendingRec, grading, snapshot: getShadowTradingSnapshot() };
}

export function getShadowTradingSnapshot({ limit = 25 } = {}) {
  const db = getWorkforceDb();
  let trades = [];
  let outcomes = [];
  if (db) {
    try {
      trades = db.prepare("SELECT * FROM wf_shadow_trades ORDER BY opened_at DESC LIMIT ?").all(limit).map(hydrateTrade);
      outcomes = db.prepare("SELECT * FROM wf_signal_outcomes ORDER BY created_at DESC LIMIT ?").all(limit).map(hydrateOutcome);
    } catch { /* ignore */ }
  } else {
    trades = _memShadowTrades.slice(0, limit);
    outcomes = _memOutcomes.slice(0, limit);
  }

  const openTrades = trades.filter((t) => t.status === "OPEN");
  const closedTrades = trades.filter((t) => t.status === "CLOSED");
  const wins = closedTrades.filter((t) => t.netPnl > 0).length;
  const losses = closedTrades.filter((t) => t.netPnl < 0).length;
  const netPnl = Number(closedTrades.reduce((s, t) => s + Number(t.netPnl || 0), 0).toFixed(2));
  const winRatePct = closedTrades.length > 0 ? Number(((wins / closedTrades.length) * 100).toFixed(1)) : null;

  const gradeCounts = {};
  for (const o of outcomes) {
    if (o.status === "GRADED") gradeCounts[o.grade] = (gradeCounts[o.grade] || 0) + 1;
  }

  let behaviorStats = null;
  try { behaviorStats = loadBehaviorMemory()?.stats || null; } catch { behaviorStats = null; }

  return {
    paperOnly: true,
    openCount: openTrades.length,
    closedCount: closedTrades.length,
    wins,
    losses,
    winRatePct,
    virtualNetPnl: netPnl,
    openTrades,
    recentClosedTrades: closedTrades.slice(0, 10),
    pendingOutcomes: outcomes.filter((o) => o.status === "PENDING").length,
    gradeCounts,
    recentOutcomes: outcomes.slice(0, 12),
    behaviorStats,
    updatedAt: new Date().toISOString(),
  };
}
