/**
 * Automatic Post-Trade Loss Investigation Pipeline (src/workforce/trade_loss_investigator.js)
 *
 * Triggered whenever a tracked trade closes at a real net loss (`netLotPnl < 0`).
 * Dispatches 8 specialist investigations + Astra synthesis over one shared conversationId.
 * Strictly refuses to change strategies after a SINGLE loss — flags candidates only when
 * repeatable historical/out-of-sample evidence warrants investigation.
 */

import { upsertKnowledgeDocument } from "../agent_platform/repository/vector_rag_store.js";
import { searchTechnicalWeb } from "../automation_agents/agent_dialogue.js";
import { emitWorkforceEvent } from "./event_bus.js";
import { getGlobalMarketScan, runPythonLossAnalysis } from "./global_signal_engine.js";
import { recordIntelligenceEntry, TRACKER_CATEGORIES } from "./intelligence_tracker.js";
import { saveWorkforceMemory } from "./memory_store.js";
import { MESSAGE_TYPES, sendAgentMessage } from "./message_bus.js";
import { enqueueWorkforceJob } from "./task_dispatcher.js";
import { getWorkforceDb } from "./workforce_db.js";

export const ROOT_CAUSE_CATEGORIES = [
  "WRONG_MARKET_REGIME",
  "FALSE_BREAKOUT",
  "FAILED_CONTINUATION",
  "POOR_ENTRY_TIMING",
  "WEAK_CONFIRMATION",
  "OI_DIVERGENCE",
  "LIQUIDITY_PROBLEM",
  "HIGH_SPREAD_OR_SLIPPAGE",
  "INCORRECT_STOP_LOSS",
  "POOR_EXIT_LOGIC",
  "DATA_SOURCE_ERROR",
  "MODEL_PREDICTION_ERROR",
  "INSUFFICIENT_EVIDENCE",
];

const _memInvestigations = [];

function enqueuePriorityResearchTopic(query, goalContext, investigationId) {
  const db = getWorkforceDb();
  if (!db) return;
  try {
    const row = db.prepare("SELECT value FROM wf_meta WHERE key = 'priority_research_queue'").get();
    let list = [];
    try { list = JSON.parse(row?.value || "[]"); } catch { list = []; }
    if (!Array.isArray(list)) list = [];
    if (!list.some((x) => x.query === query)) {
      list.unshift({
        query: String(query).slice(0, 180),
        goalContext: String(goalContext || "").slice(0, 160),
        investigationId,
        queuedAt: new Date().toISOString(),
      });
      db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES ('priority_research_queue', ?)")
        .run(JSON.stringify(list.slice(0, 10)));
    }
  } catch { /* non-blocking */ }
}

/**
 * Promote a distilled mistake-prevention guard rule directly into verified RAG knowledge
 * and the unified intelligence tracker so live signal checks & agents remember it.
 */
export function persistMistakeGuardToRagAndTracker({
  investigationId,
  trade = {},
  rootCauseCategory = "INSUFFICIENT_EVIDENCE",
  summary = "",
  similarCount = 1,
} = {}) {
  const sym = String(trade?.symbol || "NIFTY").toUpperCase();
  const regime = String(trade?.regime || "UNKNOWN").toUpperCase();
  const strat = String(trade?.strategyId || "UNKNOWN");
  const severity = Number(similarCount || 0) >= 2 ? "HIGH" : "NORMAL";
  const cleanSummary = String(summary || `${rootCauseCategory} loss on ${sym} ${strat}`).replace(/\s+/g, " ").trim().slice(0, 260);
  const text = `MISTAKE GUARD [${sym} · ${regime} · ${strat}] Root Cause: ${rootCauseCategory} (occurrences: ${similarCount}, severity: ${severity}). Avoid repeating: ${cleanSummary}. Checklist before next ${sym} entry: verify 5m structure, spread/liquidity, VIX, and counter-trend/sweep confirmation.`;

  try {
    upsertKnowledgeDocument({
      id: `guard_${investigationId}`,
      namespace: "verified_knowledge",
      sourcePath: `workforce/loss_guard/${investigationId}`,
      kind: "MISTAKE_GUARD",
      text,
      meta: {
        investigationId,
        symbol: sym,
        strategyId: strat,
        regime,
        rootCauseCategory,
        severity,
        similarCount: Number(similarCount || 1),
      },
      verified: severity === "HIGH" || rootCauseCategory !== "INSUFFICIENT_EVIDENCE",
      qualityScore: severity === "HIGH" ? 0.95 : 0.82,
    });
  } catch { /* non-blocking */ }

  try {
    recordIntelligenceEntry({
      category: TRACKER_CATEGORIES.MISTAKE_GUARD,
      symbol: sym,
      roleId: "RISK_OFFICER",
      title: `Guard: ${sym} ${strat} (${rootCauseCategory})`,
      summary: text.slice(0, 320),
      status: severity,
      score: Number(similarCount || 1),
      dedupeKey: `guard:${investigationId}`,
      dedupeWindowMs: 3_600_000,
      evidenceRefs: [investigationId, trade?.tradeId || strat].filter(Boolean),
      meta: { investigationId, strategyId: strat, regime, rootCauseCategory, severity, similarCount },
    });
  } catch { /* non-blocking */ }

  return { ok: true, severity, text };
}

function hydrateInvestigation(row) {
  if (!row) return null;
  let trade = {};
  let findings = {};
  let report = null;
  try { trade = JSON.parse(row.trade_json || "{}"); } catch { trade = {}; }
  try { findings = JSON.parse(row.findings_json || "{}"); } catch { findings = {}; }
  try { report = row.report_json ? JSON.parse(row.report_json) : null; } catch { report = null; }
  return {
    investigationId: row.investigation_id,
    tradeId: row.trade_id,
    symbol: row.symbol,
    strategyId: row.strategy_id,
    strategyVersion: row.strategy_version,
    netPnl: Number(row.net_pnl || 0),
    rootCauseCategory: row.root_cause_category || "PENDING",
    status: row.status,
    conversationId: row.conversation_id,
    trade,
    findings,
    report,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function inferDeterministicRootCause(trade = {}) {
  const charges = Math.abs(Number(trade.charges || 0));
  const grossPnl = Number(trade.lotPnl ?? trade.grossPnl ?? 0);
  const netPnl = Number(trade.netLotPnl ?? trade.netPnl ?? grossPnl);
  const status = String(trade.status || trade.exitReason || "").toUpperCase();
  const slippagePts = Math.abs(Number(trade.slippagePts || 0));
  if (grossPnl > 0 && netPnl < 0 && charges > grossPnl) return "HIGH_SPREAD_OR_SLIPPAGE";
  if (slippagePts >= 4) return "HIGH_SPREAD_OR_SLIPPAGE";
  if (status.includes("SIDEWAYS")) return "POOR_EXIT_LOGIC";
  if (status.includes("REVERSAL")) return "OI_DIVERGENCE";
  if (status.includes("SL") && trade.entryBuyerPct != null && Number(trade.entryBuyerPct) < 52) return "WEAK_CONFIRMATION";
  if (status.includes("SL") && String(trade.regime || "").toUpperCase() === "RANGE") return "FALSE_BREAKOUT";
  if (!trade.regime && !trade.setup) return "INSUFFICIENT_EVIDENCE";
  return "INSUFFICIENT_EVIDENCE";
}

export function countRecentSimilarLosses(strategyId, symbol = null) {
  const list = listLossInvestigations(100);
  const symUp = symbol ? String(symbol).toUpperCase() : null;
  return list.filter((x) => {
    if (strategyId) {
      return x.strategyId === strategyId && (!symUp || String(x.symbol || "").toUpperCase() === symUp);
    }
    return Boolean(symUp && String(x.symbol || "").toUpperCase() === symUp);
  }).length;
}

export function handleTradeClosedWithLoss(tradeEvent = {}) {
  const netPnl = Number(tradeEvent.netLotPnl ?? tradeEvent.netPnl ?? tradeEvent.lotPnl ?? 0);
  if (!(netPnl < 0)) {
    return { triggered: false, reason: "Trade did not close at a net loss" };
  }

  const now = new Date().toISOString();
  const tradeId = String(tradeEvent.tradeId || tradeEvent.id || `TRD_${Date.now()}`);
  const symbol = String(tradeEvent.symbol || "NIFTY").toUpperCase();
  const strategyId = String(tradeEvent.strategyId || tradeEvent.setup || tradeEvent.strategy || "UNKNOWN_STRATEGY");
  const strategyVersion = String(tradeEvent.strategyVersion || tradeEvent.playbookVersion || "v1");
  const investigationId = `LOSS-${Date.now()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  const conversationId = `CONV-${investigationId}`;

  const safeTrade = {
    tradeId,
    symbol,
    strike: tradeEvent.strike ?? null,
    optionType: tradeEvent.option_type || tradeEvent.optionType || null,
    strategyId,
    strategyVersion,
    entryTime: tradeEvent.entryTime || null,
    exitTime: tradeEvent.exitTime || now,
    entryPrice: Number(tradeEvent.entry ?? tradeEvent.entryPrice ?? 0),
    exitPrice: Number(tradeEvent.exitPrice ?? 0),
    qty: Number(tradeEvent.lotSize ?? tradeEvent.qty ?? 1),
    grossPnl: Number(tradeEvent.lotPnl ?? tradeEvent.grossPnl ?? netPnl),
    netPnl,
    fees: Number(tradeEvent.charges ?? tradeEvent.fees ?? 0),
    slippagePts: Number(tradeEvent.slippagePts ?? 0),
    exitReason: String(tradeEvent.status || tradeEvent.exitReason || "CLOSED_SL"),
    regime: tradeEvent.regime || null,
    signalScore: tradeEvent.score ?? null,
    entryBuyerPct: tradeEvent.buyerPct ?? tradeEvent.entryBuyerPct ?? null,
    oiEvidence: tradeEvent.oiEvidence || null,
    candles5m: Array.isArray(tradeEvent.candles5m) ? tradeEvent.candles5m.slice(-12) : [],
  };

  const similarPrior = countRecentSimilarLosses(strategyId, symbol);
  const initialCause = inferDeterministicRootCause(safeTrade);

  const db = getWorkforceDb();
  if (db) {
    db.prepare(`
      INSERT INTO wf_loss_investigations (
        investigation_id, trade_id, symbol, strategy_id, strategy_version, net_pnl,
        root_cause_category, status, conversation_id, trade_json, findings_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'INVESTIGATING', ?, ?, '{}', ?, ?)
    `).run(
      investigationId, tradeId, symbol, strategyId, strategyVersion, netPnl,
      initialCause, conversationId, JSON.stringify(safeTrade), now, now
    );
  } else {
    _memInvestigations.unshift({
      investigationId, tradeId, symbol, strategyId, strategyVersion, netPnl,
      rootCauseCategory: initialCause, status: "INVESTIGATING", conversationId,
      trade: safeTrade, findings: {}, report: null, createdAt: now, updatedAt: now,
    });
  }

  emitWorkforceEvent({
    roleId: "CHIEF_ORCHESTRATOR",
    department: "Executive Office",
    event: "TRADE_CLOSED_WITH_LOSS",
    status: "ANALYZING",
    taskId: investigationId,
    message: `TRADE_CLOSED_WITH_LOSS: ${symbol} ${strategyId} (Net ₹${netPnl}, ${safeTrade.exitReason}) — dispatched 8 specialists`,
    meta: { investigationId, tradeId, symbol, strategyId, netPnl },
  });

  sendAgentMessage({
    senderRoleId: "CHIEF_ORCHESTRATOR",
    recipientRoleId: "BROADCAST",
    taskId: investigationId,
    conversationId,
    messageType: MESSAGE_TYPES.REQUEST,
    content: `Investigate losing trade ${tradeId} (${symbol}, ${strategyId}@${strategyVersion}, Net ₹${netPnl}, exit=${safeTrade.exitReason}). Single loss rule: do NOT alter strategy parameters without repeatable unseen evidence.`,
    evidenceRefs: [tradeId, `${symbol}:${safeTrade.regime || "UNKNOWN"}`],
    providerUsed: "system-event",
  });

  const payloadBase = { investigationId, tradeEvent: safeTrade, allowFollowup: true, depth: 0 };
  const jPulse = enqueueWorkforceJob({ workflow: "LOSS_INVESTIGATION", roleId: "MARKET_ANALYST", title: `Loss ${symbol}: regime & structure`, payload: payloadBase, priority: 1, conversationId });
  const jAtlas = enqueueWorkforceJob({ workflow: "LOSS_INVESTIGATION", roleId: "MACRO_NEWS_ANALYST", title: `Loss ${symbol}: macro/news/FII-DII`, payload: payloadBase, priority: 1, conversationId });
  const jFlow = enqueueWorkforceJob({ workflow: "LOSS_INVESTIGATION", roleId: "OPTIONS_FLOW_ANALYST", title: `Loss ${symbol}: OI & order-flow audit`, payload: payloadBase, priority: 1, conversationId });
  const jQuanta = enqueueWorkforceJob({ workflow: "LOSS_INVESTIGATION", roleId: "STRATEGY_RESEARCHER", title: `Loss ${symbol}: rule ${strategyId} audit`, payload: payloadBase, priority: 1, conversationId });
  const jForge = enqueueWorkforceJob({ workflow: "LOSS_INVESTIGATION", roleId: "BACKTEST_ENGINEER", title: `Loss ${symbol}: replay similar history`, payload: payloadBase, priority: 2, conversationId });
  const jNeuron = enqueueWorkforceJob({ workflow: "LOSS_INVESTIGATION", roleId: "ML_SCIENTIST", title: `Loss ${symbol}: ML feature/error check`, payload: payloadBase, priority: 2, conversationId });
  const jProof = enqueueWorkforceJob({
    workflow: "LOSS_INVESTIGATION",
    roleId: "INDEPENDENT_VALIDATOR",
    title: `Loss ${symbol}: verify repeatability`,
    payload: { ...payloadBase, allowFollowup: false },
    dependsOn: [jQuanta.jobId, jForge.jobId, jNeuron.jobId],
    priority: 2,
    conversationId,
  });
  const jGuard = enqueueWorkforceJob({
    workflow: "LOSS_INVESTIGATION",
    roleId: "RISK_OFFICER",
    title: `Loss ${symbol}: risk/drawdown veto check`,
    payload: { ...payloadBase, allowFollowup: false },
    dependsOn: [jProof.jobId],
    priority: 2,
    conversationId,
  });
  const jAstra = enqueueWorkforceJob({
    workflow: "LOSS_INVESTIGATION",
    roleId: "CHIEF_ORCHESTRATOR",
    title: `Loss ${symbol}: final root-cause report`,
    payload: { investigationId, tradeEvent: safeTrade, similarPriorCount: similarPrior, allowFollowup: false },
    dependsOn: [jPulse.jobId, jAtlas.jobId, jFlow.jobId, jGuard.jobId],
    priority: 3,
    conversationId,
  });

  saveWorkforceMemory({
    scope: "COMPANY",
    roleId: "CHIEF_ORCHESTRATOR",
    category: "TRADE_LOSS",
    evidenceId: investigationId,
    content: `Loss ${tradeId} (${symbol} ${strategyId}, Net ₹${netPnl}) triggered full investigation (${similarPrior} prior similar).`,
    tags: [symbol, strategyId, "LOSS"],
  });

  // Asynchronous deep enrichment: web search + Python quant analyzer + Hinglish debrief
  setImmediate(() => {
    enrichLossInvestigationAsync(investigationId, conversationId, safeTrade, initialCause, similarPrior).catch(() => {});
  });

  return {
    triggered: true,
    investigationId,
    conversationId,
    initialRootCause: initialCause,
    jobs: [jPulse, jAtlas, jFlow, jQuanta, jForge, jNeuron, jProof, jGuard, jAstra],
  };
}

async function enrichLossInvestigationAsync(investigationId, conversationId, safeTrade, initialCause, similarPrior) {
  const [globalScan, webRes] = await Promise.all([
    getGlobalMarketScan({ force: false }).catch(() => null),
    searchTechnicalWeb(`NIFTY options ${safeTrade.strategyId} ${initialCause} avoid fakeout filter`, 3).catch(() => null),
  ]);
  const pyLoss = await runPythonLossAnalysis(safeTrade, globalScan?.globalScore ?? null).catch(() => null);
  const topcause = pyLoss?.rootCauseCategory && ROOT_CAUSE_CATEGORIES.includes(pyLoss.rootCauseCategory)
    ? pyLoss.rootCauseCategory
    : initialCause;
  const webLinks = (webRes?.results || []).slice(0, 3).map((r) => ({ title: r.title, url: r.url }));
  const hinglishSummary = pyLoss?.summaryHinglish
    || `Loss debrief: ${safeTrade.symbol} ${safeTrade.strategyId} ₹${safeTrade.netPnl} (${topcause}). ${similarPrior >= 1 ? "Repeated loss pattern — strategy filter tune karne ka proposal ready karo!" : "Single loss hai — abhi sirf monitor & evidence log rakho."}`;

  const db = getWorkforceDb();
  const enrichment = {
    pythonAnalysis: pyLoss || null,
    globalScoreAtStudy: globalScan?.globalScore ?? null,
    globalRegimeAtStudy: globalScan?.regime || null,
    webFindings: webLinks,
    hinglishDebrief: hinglishSummary,
    enrichedAt: new Date().toISOString(),
  };

  let alreadyCompleted = false;
  if (db) {
    try {
      const row = db.prepare("SELECT status, root_cause_category, findings_json FROM wf_loss_investigations WHERE investigation_id = ?").get(investigationId);
      alreadyCompleted = row?.status === "COMPLETED";
      const nextCat = alreadyCompleted && row?.root_cause_category ? row.root_cause_category : topcause;
      let prev = {};
      try { prev = JSON.parse(row?.findings_json || "{}"); } catch { prev = {}; }
      db.prepare("UPDATE wf_loss_investigations SET root_cause_category = ?, findings_json = ?, updated_at = ? WHERE investigation_id = ?")
        .run(nextCat, JSON.stringify({ ...prev, enrichment }), new Date().toISOString(), investigationId);
    } catch { /* ignore */ }
  } else {
    const rec = _memInvestigations.find((i) => i.investigationId === investigationId);
    if (rec) {
      alreadyCompleted = rec.status === "COMPLETED";
      if (!alreadyCompleted) rec.rootCauseCategory = topcause;
      rec.findings = { ...(rec.findings || {}), enrichment };
    }
  }

  sendAgentMessage({
    senderRoleId: "STRATEGY_RESEARCHER",
    recipientRoleId: "RISK_OFFICER",
    taskId: investigationId,
    conversationId,
    messageType: MESSAGE_TYPES.FINDING,
    content: `${hinglishSummary}${webLinks.length ? ` (Web research: ${webLinks.length} source mile)` : ""}`,
    evidenceRefs: [investigationId, safeTrade.tradeId, ...webLinks.map((w) => w.url)],
    providerUsed: pyLoss?.ok ? "python-quant+web" : "node-study+web",
  });

  if (!alreadyCompleted) {
    // Persist async enriched mistake-prevention guard before Chief finalizes
    persistMistakeGuardToRagAndTracker({
      investigationId,
      trade: safeTrade,
      rootCauseCategory: topcause,
      summary: hinglishSummary,
      similarCount: Math.max(1, Number(similarPrior || 0) + 1),
    });
  }
}

export function finalizeLossInvestigation(investigationId, astraOutput = {}, upstreamOutputs = {}) {
  const list = listLossInvestigations(100);
  const existing = list.find((i) => i.investigationId === investigationId);
  if (!existing) return null;

  const llmCat = String(astraOutput?.rootCauseCategory || "").toUpperCase();
  const rootCauseCategory = ROOT_CAUSE_CATEGORIES.includes(llmCat)
    ? llmCat
    : inferDeterministicRootCause(existing.trade);
  const similarCount = countRecentSimilarLosses(existing.strategyId, existing.symbol);
  const recommendCandidate = similarCount >= 2 && rootCauseCategory !== "INSUFFICIENT_EVIDENCE";

  const report = {
    rootCauseCategory,
    summary: astraOutput?.summary || `Investigation finished for ${existing.tradeId}`,
    recommendImprovementCandidate: recommendCandidate,
    similarLossCount: similarCount,
    decision: recommendCandidate ? "CREATE_HYPOTHESIS_FOR_BACKTEST" : "MONITOR_ONLY_SINGLE_LOSS",
    specialistSummaries: Object.fromEntries(
      Object.entries(upstreamOutputs || {}).map(([jid, d]) => [d.roleId || jid, d.summary || d.status])
    ),
    completedAt: new Date().toISOString(),
  };

  const now = new Date().toISOString();
  const db = getWorkforceDb();
  if (db) {
    // Preserve async enrichment data rather than overwriting findings_json
    let prevFindings = {};
    try {
      const row = db.prepare("SELECT findings_json FROM wf_loss_investigations WHERE investigation_id = ?").get(investigationId);
      prevFindings = JSON.parse(row?.findings_json || "{}");
    } catch { prevFindings = {}; }
    const mergedFindings = { ...prevFindings, specialistSummaries: report.specialistSummaries };
    db.prepare(`
      UPDATE wf_loss_investigations
      SET root_cause_category = ?, status = 'COMPLETED', findings_json = ?, report_json = ?, updated_at = ?
      WHERE investigation_id = ?
    `).run(rootCauseCategory, JSON.stringify(mergedFindings), JSON.stringify(report), now, investigationId);
  } else {
    existing.rootCauseCategory = rootCauseCategory;
    existing.status = "COMPLETED";
    existing.findings = { ...(existing.findings || {}), specialistSummaries: report.specialistSummaries };
    existing.report = report;
    existing.updatedAt = now;
  }

  // Persist finalized mistake-prevention guard into verified RAG + unified tracker
  persistMistakeGuardToRagAndTracker({
    investigationId,
    trade: existing.trade || { symbol: existing.symbol, strategyId: existing.strategyId },
    rootCauseCategory,
    summary: report.summary,
    similarCount,
  });

  // Closed loop: when repeated losses hit threshold, auto-enqueue bounded hypothesis work + priority web research
  if (recommendCandidate) {
    try {
      enqueueWorkforceJob({
        workflow: "STRATEGY_DISCOVERY",
        roleId: "STRATEGY_RESEARCHER",
        title: `Hypothesis from repeated loss: ${existing.symbol} ${existing.strategyId} (${rootCauseCategory})`,
        payload: {
          trigger: "REPEATED_LOSS",
          investigationId,
          strategyId: existing.strategyId,
          symbol: existing.symbol,
          rootCauseCategory,
          allowFollowup: false,
        },
        priority: 2,
        conversationId: existing.conversationId || `CONV-HYP-${investigationId}`,
        assignedByRoleId: "CHIEF_ORCHESTRATOR",
      });
    } catch { /* non-blocking */ }
    enqueuePriorityResearchTopic(
      `NSE ${existing.symbol} options ${existing.strategyId} ${rootCauseCategory} false breakout filter intraday`,
      `Repeated loss (${similarCount}x) on ${existing.symbol} ${existing.strategyId}`,
      investigationId
    );
  }

  emitWorkforceEvent({
    roleId: "CHIEF_ORCHESTRATOR",
    department: "Executive Office",
    event: "LOSS_INVESTIGATION_COMPLETE",
    status: "COMPLETED",
    taskId: investigationId,
    message: `Loss report ${investigationId}: ${rootCauseCategory} -> ${report.decision}`,
  });
  return report;
}

export function listLossInvestigations(limit = 30) {
  const maxN = Math.min(100, Math.max(1, Number(limit || 30)));
  const db = getWorkforceDb();
  if (db) {
    return db.prepare("SELECT * FROM wf_loss_investigations ORDER BY created_at DESC LIMIT ?").all(maxN).map(hydrateInvestigation);
  }
  return _memInvestigations.slice(0, maxN);
}
