/**
 * Autonomous End-of-Day Report Card Compiler (src/workforce/eod_reporter.js)
 *
 * Compiles a concise daily debrief at 15:35+ IST (or on operator request):
 * shadow paper P&L, graded signal accuracy, mistakes studied, active RAG guards,
 * distilled research, ML freshness, weak-bucket rehab status & tomorrow's watch focus.
 */

import { checkMlReportFreshness, getLatestMlReport } from "../agent_platform/tools/ml_bridge.js";
import { getIntelligenceTrackerSnapshot, recordIntelligenceEntry, TRACKER_CATEGORIES } from "./intelligence_tracker.js";
import { MESSAGE_TYPES, sendAgentMessage } from "./message_bus.js";
import { getShadowTradingSnapshot } from "./shadow_paper_trader.js";
import { listLossInvestigations } from "./trade_loss_investigator.js";
import { getLatestWeakBucketRehabReport } from "./weak_bucket_rehab.js";
import { getWorkforceDb } from "./workforce_db.js";

const META_KEY = "eod_report_latest";
let _memReport = null;

function todayIst() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

export function generateEodReportCard({ dateIst = null, broadcast = true } = {}) {
  const day = dateIst || todayIst();
  const shadow = getShadowTradingSnapshot({ limit: 40, dateIst: day });
  const tracker = getIntelligenceTrackerSnapshot({ limit: 25 });
  const mlReport = getLatestMlReport();
  const mlFreshness = checkMlReportFreshness(mlReport);
  const rehab = getLatestWeakBucketRehabReport();
  const losses = listLossInvestigations(15);

  const gc = shadow.gradeCounts || {};
  const totalGraded = Object.values(gc).reduce((a, b) => a + Number(b || 0), 0);
  const goodGrades = Number(gc.HIT_TARGET || 0) + Number(gc.DIRECTION_CORRECT || 0) + Number(gc.TRAP_SAVED || 0);
  const signalAccuracyPct = totalGraded > 0 ? Number(((goodGrades / totalGraded) * 100).toFixed(1)) : null;

  const tomorrowFocus = [];
  if (rehab?.candidatesFound > 0) {
    tomorrowFocus.push(`Review ${rehab.candidatesFound} blind-validated weak-bucket candidate(s)`);
  } else {
    tomorrowFocus.push("Keep weak 2Y Vault buckets blocked until positive blind-holdout edge appears");
  }
  if (!mlFreshness.fresh) {
    tomorrowFocus.push("Run off-hours Python ML retraining on latest Historical Vault");
  }
  if (tracker.scorecard.mistakeGuardsActive > 0) {
    tomorrowFocus.push(`Enforce ${tracker.scorecard.mistakeGuardsActive} active mistake-prevention guard(s)`);
  }

  const summaryHinglish = [
    `EOD Report (${day}):`,
    `Shadow Paper P&L ₹${shadow.virtualNetPnl} (${shadow.closedCount} closed, ${shadow.openCount} open, Win% ${shadow.winRatePct ?? "--"}).`,
    `Signals graded: ${totalGraded} (Acc ${signalAccuracyPct ?? "--"}%, TrapSaved ${gc.TRAP_SAVED || 0}, HitT1 ${gc.HIT_TARGET || 0}, HitSL ${gc.HIT_SL || 0}).`,
    `Mistake guards: ${tracker.scorecard.mistakeGuardsActive}, Research cards: ${tracker.scorecard.researchDistilled}, ML: ${mlFreshness.fresh ? "FRESH" : "STALE"}.`,
  ].join(" ");

  const report = {
    ok: true,
    dateIst: day,
    generatedAt: new Date().toISOString(),
    paperOnly: true,
    shadowPnl: shadow.virtualNetPnl,
    shadowClosed: shadow.closedCount,
    shadowOpen: shadow.openCount,
    shadowWinRatePct: shadow.winRatePct,
    totalGradedSignals: totalGraded,
    signalAccuracyPct,
    gradeCounts: gc,
    mistakesStudied: losses.length,
    newGuardsActive: tracker.scorecard.mistakeGuardsActive,
    researchDistilled: tracker.scorecard.researchDistilled,
    strategiesImproved: tracker.scorecard.strategiesImproved,
    verifiedRagChunks: tracker.scorecard.verifiedRagChunks,
    mlStatus: {
      fresh: mlFreshness.fresh,
      ageHours: mlFreshness.ageHours,
      reason: mlFreshness.reason,
      valAuc: mlReport?.metrics?.valAuc ?? mlReport?.valAuc ?? null,
    },
    rehabCandidates: rehab?.candidatesFound ?? 0,
    tomorrowFocus,
    summaryHinglish,
  };

  _memReport = report;
  const db = getWorkforceDb();
  if (db) {
    try {
      db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES (?, ?)").run(META_KEY, JSON.stringify(report));
    } catch { /* ignore */ }
  }

  recordIntelligenceEntry({
    category: TRACKER_CATEGORIES.AUTOPILOT_GOAL_CHECK,
    roleId: "CHIEF_ORCHESTRATOR",
    title: `EOD Report Card (${day})`,
    summary: summaryHinglish,
    status: "COMPLETED",
    score: shadow.virtualNetPnl,
    evidenceRefs: [day, mlFreshness.fresh ? "ML_FRESH" : "ML_STALE"],
    meta: { dateIst: day, shadowPnl: shadow.virtualNetPnl, signalAccuracyPct },
  });

  if (broadcast) {
    sendAgentMessage({
      senderRoleId: "CHIEF_ORCHESTRATOR",
      recipientRoleId: "BROADCAST",
      conversationId: `CONV-EOD-${day}`,
      messageType: MESSAGE_TYPES.FINDING,
      content: summaryHinglish,
      evidenceRefs: [day, "eod-report-card"],
      providerUsed: "eod-reporter",
    });
  }

  return report;
}

export function getLatestEodReportCard() {
  if (_memReport) return _memReport;
  const db = getWorkforceDb();
  if (db) {
    try {
      const row = db.prepare("SELECT value FROM wf_meta WHERE key = ?").get(META_KEY);
      if (row?.value) {
        _memReport = JSON.parse(row.value);
        return _memReport;
      }
    } catch { /* ignore */ }
  }
  return null;
}
