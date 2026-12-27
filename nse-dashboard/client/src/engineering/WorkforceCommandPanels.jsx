import { useState } from "react";
import { safeHttpUrl } from "./authClient.js";

/**
 * Workforce Command Deck Panels (`WorkforceCommandPanels.jsx`)
 * Renders genuine backend-backed views for:
 *   - 3-Level Controls Bar (Global Pause/Resume/Emergency Stop + Department toggles)
 *   - Agent-to-Agent Conversations (`wf_messages`)
 *   - Trade-Loss Investigations (`TRADE_CLOSED_WITH_LOSS`)
 *   - Full Strategy Registry (all archetypes, playbook slots, custom strategies)
 *   - End-to-End Deployment Pipeline (`SOURCE_MODIFIED -> LIVE` + Build ID + Rollback)
 */

const DEPARTMENTS = [
  "Market Intelligence",
  "Quant Research",
  "Risk Management",
  "Data & Platform",
  "Engineering",
];

const MSG_COLORS = {
  REQUEST: "#38bdf8",
  RESPONSE: "#34d399",
  QUESTION: "#facc15",
  FINDING: "#7dd3fc",
  REVIEW: "#c084fc",
  DISAGREEMENT: "#fb7185",
  TASK_HANDOFF: "#f59e0b",
  APPROVAL_REQUEST: "#fde047",
  APPROVAL_RESULT: "#2dd4bf",
};

export function WorkforceControlsBar({ controls, busy, onGlobalAction, onToggleDept }) {
  const c = controls || { globalPaused: false, emergencyStopped: false, pausedDepartments: [], activeInFlightCount: 0 };
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6, padding: "6px 8px", borderRadius: 8, background: "rgba(4,9,20,0.92)", border: "1px solid rgba(56,189,248,0.22)", fontFamily: "ui-monospace, monospace" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
        <span style={{ fontSize: "0.62rem", fontWeight: 900, color: c.emergencyStopped ? "#ef4444" : c.globalPaused ? "#f59e0b" : "#10b981" }}>
          WORKFORCE: {c.emergencyStopped ? "STOPPED" : c.globalPaused ? "PAUSED" : "RUNNING"} ({c.activeInFlightCount || 0} in-flight)
        </span>
        {!c.globalPaused && !c.emergencyStopped ? (
          <button type="button" disabled={busy} onClick={() => onGlobalAction("pause-all")} style={{ padding: "2px 8px", borderRadius: 5, border: "1px solid rgba(245,158,11,0.6)", background: "rgba(245,158,11,0.18)", color: "#fde68a", fontSize: "0.62rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
            PAUSE ALL
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={() => onGlobalAction("resume-all")} style={{ padding: "2px 8px", borderRadius: 5, border: "1px solid rgba(16,185,129,0.6)", background: "rgba(16,185,129,0.2)", color: "#6ee7b7", fontSize: "0.62rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
            RESUME ALL
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => onGlobalAction("emergency-stop")} style={{ padding: "2px 8px", borderRadius: 5, border: "1px solid rgba(239,68,68,0.65)", background: "rgba(239,68,68,0.18)", color: "#fca5a5", fontSize: "0.62rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
          EMERGENCY STOP
        </button>
      </div>
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {DEPARTMENTS.map((dept) => {
          const isPaused = (c.pausedDepartments || []).includes(dept);
          return (
            <button
              key={dept}
              type="button"
              disabled={busy}
              onClick={() => onToggleDept(dept, isPaused ? "resume" : "pause")}
              title={isPaused ? `Resume ${dept}` : `Pause ${dept}`}
              style={{
                padding: "2px 6px", borderRadius: 4, fontSize: "0.58rem", fontWeight: 800, cursor: "pointer", fontFamily: "inherit",
                border: `1px solid ${isPaused ? "#f59e0b" : "rgba(255,255,255,0.14)"}`,
                background: isPaused ? "rgba(245,158,11,0.16)" : "rgba(255,255,255,0.03)",
                color: isPaused ? "#fde68a" : "#94a3b8",
              }}
            >
              {dept.split(" ")[0]}:{isPaused ? "OFF" : "ON"}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ConversationsPanel({ messages = [], agents = [] }) {
  const nameOf = (rid) => {
    if (rid === "BROADCAST") return "ALL STAFF";
    const found = agents.find((a) => a.id === rid);
    return found ? found.name : rid;
  };
  if (!messages.length) {
    return <div style={{ color: "#64748b", textAlign: "center", padding: "32px 10px" }}>No agent-to-agent messages yet. Dispatch Market Intel, Strategy Cycle, or close a losing trade to trigger real team discussions.</div>;
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {[...messages].reverse().map((m) => {
        const col = MSG_COLORS[m.messageType] || "#94a3b8";
        return (
          <div key={m.messageId} style={{ background: "rgba(15,23,42,0.72)", border: `1px solid ${col}44`, borderRadius: 7, padding: "6px 8px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 2 }}>
              <span style={{ fontSize: "0.64rem", fontWeight: 900, color: col }}>
                {nameOf(m.senderRoleId)} → {nameOf(m.recipientRoleId)}
              </span>
              <span style={{ padding: "1px 5px", borderRadius: 4, fontSize: "0.57rem", fontWeight: 900, background: `${col}22`, color: col }}>
                {m.messageType}
              </span>
            </div>
            <div style={{ color: "#e2e8f0", fontSize: "0.66rem", lineHeight: 1.38 }}>{m.content}</div>
            <div style={{ color: "#64748b", fontSize: "0.57rem", marginTop: 2 }}>
              {m.conversationId}{m.evidenceRefs?.length ? ` · refs: ${m.evidenceRefs.slice(0, 3).join(", ")}` : ""}{m.providerUsed ? ` · ${m.providerUsed}` : ""}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function LossInvestigationsPanel({ investigations = [] }) {
  if (!investigations.length) {
    return <div style={{ color: "#64748b", textAlign: "center", padding: "32px 10px" }}>No TRADE_CLOSED_WITH_LOSS investigations yet. Any tracked trade closing with net P&amp;L &lt; ₹0 automatically dispatches Pulse, Atlas, Flow, Quanta, Forge, Neuron, Proof, Guardian &amp; Astra + Web Research + Python Quant Post-Mortem.</div>;
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {investigations.map((inv) => {
        const enrich = inv.findings?.enrichment || null;
        return (
          <div key={inv.investigationId} style={{ background: "rgba(127,29,29,0.14)", border: "1px solid rgba(251,113,133,0.4)", borderRadius: 9, padding: "9px 11px", display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <strong style={{ color: "#fda4af", fontSize: "0.78rem" }}>
                {inv.investigationId} · {inv.symbol} {inv.strategyId} (₹{inv.netPnl})
              </strong>
              <span style={{ padding: "2px 7px", borderRadius: 999, fontSize: "0.64rem", fontWeight: 900, background: "rgba(255,255,255,0.08)", color: inv.status === "COMPLETED" ? "#2dd4bf" : "#fde047" }}>
                {inv.status}
              </span>
            </div>
            <div style={{ fontSize: "0.74rem", color: "#f8fafc" }}>
              Root Cause: <b style={{ color: "#fde68a" }}>{inv.rootCauseCategory}</b> · Exit: {inv.trade?.exitReason || "--"}
              {enrich?.globalScoreAtStudy != null && <span style={{ color: "#7dd3fc" }}> · Global at loss: {enrich.globalScoreAtStudy >= 0 ? "+" : ""}{enrich.globalScoreAtStudy} ({enrich.globalRegimeAtStudy})</span>}
            </div>
            {enrich?.hinglishDebrief && (
              <div style={{ fontSize: "0.76rem", color: "#e2e8f0", background: "rgba(2,6,23,0.55)", padding: "6px 8px", borderRadius: 6, lineHeight: 1.45 }}>
                {enrich.hinglishDebrief}
              </div>
            )}
            {enrich?.webFindings?.length > 0 && (
              <div style={{ fontSize: "0.7rem", color: "#f472b6" }}>
                Web Learnings: {enrich.webFindings.map((w, i) => {
                  const safeUrl = safeHttpUrl(w?.url);
                  return safeUrl ? (
                    <a key={i} href={safeUrl} target="_blank" rel="noopener noreferrer" style={{ color: "#7dd3fc", marginInlineEnd: 8 }}>{w.title}</a>
                  ) : (
                    <span key={i} style={{ color: "#94a3b8", marginInlineEnd: 8 }}>{w.title}</span>
                  );
                })}
              </div>
            )}
            {inv.report && (
              <div style={{ fontSize: "0.71rem", color: "#cbd5e1" }}>
                Decision: <b>{inv.report.decision}</b> (similar prior: {inv.report.similarLossCount}) — {inv.report.summary}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function StrategyRegistryPanel({ registry }) {
  const list = registry?.strategies || [];
  if (!list.length) {
    return <div style={{ color: "#64748b", textAlign: "center", padding: "32px 10px" }}>Strategy registry loading...</div>;
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: "0.62rem", color: "#94a3b8", display: "flex", justifyContent: "space-between" }}>
        <span>Playbook v{registry.playbookVersion} · {registry.totalStrategies} tracked strategies</span>
        <span style={{ color: registry.strategiesNeedingReview > 0 ? "#fde047" : "#2dd4bf" }}>
          {registry.strategiesNeedingReview} needing review
        </span>
      </div>
      {list.map((s) => (
        <div key={s.strategyId} style={{ background: "rgba(15,23,42,0.72)", border: `1px solid ${s.shouldInvestigateImprovement ? "rgba(245,158,11,0.45)" : "rgba(255,255,255,0.08)"}`, borderRadius: 6, padding: "5px 8px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <strong style={{ color: "#7dd3fc", fontSize: "0.64rem" }}>{s.strategyId} · {s.version}</strong>
            <span style={{ fontSize: "0.57rem", fontWeight: 900, color: s.promotionState === "CHAMPION" ? "#2dd4bf" : s.shouldInvestigateImprovement ? "#fde047" : "#94a3b8" }}>
              {s.promotionState} · LOSSES:{s.repeatedLossCount}
            </span>
          </div>
          <div style={{ color: "#cbd5e1", fontSize: "0.61rem" }}>
            {s.label} · Regimes: {(s.regimes || []).join(", ")} · Owner: {s.owner}
          </div>
          {s.paperResults && s.paperResults.trades > 0 && (
            <div style={{ color: "#94a3b8", fontSize: "0.59rem" }}>
              Live/Paper: {s.paperResults.trades}T ({s.paperResults.winRate}% W) · Net ₹{s.paperResults.netPnl} · PF {s.paperResults.profitFactor ?? "--"}
            </div>
          )}
          {s.weaknesses?.length > 0 && (
            <div style={{ color: "#fbbf24", fontSize: "0.58rem", marginTop: 1 }}>Weakness: {s.weaknesses.join(" · ")}</div>
          )}
        </div>
      ))}
    </div>
  );
}

const PIPELINE_STAGES = ["SOURCE_MODIFIED", "APPROVED", "TESTING", "BUILDING", "STAGING", "ACTIVATING", "RESTARTING", "HEALTH_CHECK", "LIVE"];

export function OfficeActivityBar({ counts, busy, onDispatchMeeting }) {
  const c = counts || { total: 20, working: 0, idle: 20, inMeeting: 0, blocked: 0, learning: 0, waitingAiQuota: 0, paused: 0 };
  const items = [
    { label: "STAFF", value: c.total, color: "#cbd5e1" },
    { label: "WORKING", value: c.working, color: "#10b981" },
    { label: "IDLE", value: c.idle, color: "#64748b" },
    { label: "MEETING", value: c.inMeeting, color: "#f59e0b" },
    { label: "BLOCKED", value: c.blocked, color: "#fb7185" },
    { label: "LEARNING", value: c.learning, color: "#a78bfa" },
    { label: "QUOTA WAIT", value: c.waitingAiQuota, color: "#fde047" },
    { label: "PAUSED", value: c.paused, color: "#f97316" },
  ];
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 6, padding: "5px 8px", borderRadius: 7, background: "rgba(6,12,26,0.92)", border: "1px solid rgba(255,255,255,0.08)", fontFamily: "ui-monospace, monospace" }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {items.map((it) => (
          <span key={it.label} style={{ fontSize: "0.6rem", color: "#94a3b8", fontWeight: 800 }}>
            {it.label}: <b style={{ color: it.color }}>{it.value}</b>
          </span>
        ))}
      </div>
      {onDispatchMeeting && (
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {[
            { k: "STANDUP", l: "STAND-UP" },
            { k: "STRATEGY_REVIEW", l: "STRATEGY MTG" },
            { k: "ENGINEERING_REVIEW", l: "ENG MTG" },
            { k: "EOD_REVIEW", l: "EOD REVIEW" },
          ].map((m) => (
            <button key={m.k} type="button" disabled={busy} onClick={() => onDispatchMeeting(m.k)} style={{ padding: "2px 6px", borderRadius: 4, border: "1px solid rgba(245,158,11,0.45)", background: "rgba(245,158,11,0.12)", color: "#fde68a", fontSize: "0.57rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
              {m.l}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function LearningPanel({ learning, busy, onRunCycle, onVerifyLesson, onRejectLesson }) {
  const lessons = learning?.lessons || [];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", background: "rgba(109,40,217,0.14)", border: "1px solid rgba(167,139,250,0.4)", borderRadius: 7, padding: "6px 8px" }}>
        <div style={{ fontSize: "0.61rem", color: "#ddd6fe" }}>
          <b>Total:</b> {learning?.totalLessons || 0} · <b style={{ color: "#2dd4bf" }}>Verified:</b> {learning?.verifiedCount || 0} · <b style={{ color: "#fde047" }}>Proposed:</b> {learning?.proposedCount || 0} · <b style={{ color: "#fb7185" }}>Rejected:</b> {learning?.rejectedCount || 0}
          <div style={{ fontSize: "0.56rem", color: "#94a3b8" }}>{learning?.note || "Versioned persistent memory & retrieval — model weights are NOT retrained."}</div>
        </div>
        {onRunCycle && (
          <button type="button" disabled={busy} onClick={onRunCycle} style={{ padding: "3px 8px", borderRadius: 5, border: "1px solid rgba(167,139,250,0.6)", background: "rgba(167,139,250,0.2)", color: "#ede9fe", fontSize: "0.6rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
            RUN LEARNING CYCLE
          </button>
        )}
      </div>
      {lessons.length ? lessons.map((l) => (
        <div key={l.lessonId} style={{ background: "rgba(15,23,42,0.72)", border: `1px solid ${l.status === "VERIFIED" ? "rgba(45,212,191,0.45)" : l.status === "REJECTED" ? "rgba(251,113,133,0.4)" : "rgba(255,255,255,0.1)"}`, borderRadius: 6, padding: "5px 8px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <strong style={{ color: l.status === "VERIFIED" ? "#5eead4" : l.status === "REJECTED" ? "#fda4af" : "#c4b5fd", fontSize: "0.62rem" }}>
              {l.lessonId} v{l.version} · {l.roleId} [{l.scope}:{l.status}]
            </strong>
            <div style={{ display: "flex", gap: 4 }}>
              {l.status === "PROPOSED" && onVerifyLesson && (
                <button type="button" disabled={busy} onClick={() => onVerifyLesson(l.lessonId)} style={{ padding: "1px 5px", borderRadius: 4, border: "1px solid rgba(45,212,191,0.5)", background: "transparent", color: "#5eead4", fontSize: "0.56rem", fontWeight: 900, cursor: "pointer" }}>
                  VERIFY
                </button>
              )}
              {l.status === "PROPOSED" && onRejectLesson && (
                <button type="button" disabled={busy} onClick={() => onRejectLesson(l.lessonId)} style={{ padding: "1px 5px", borderRadius: 4, border: "1px solid rgba(251,113,133,0.5)", background: "transparent", color: "#fda4af", fontSize: "0.56rem", fontWeight: 900, cursor: "pointer" }}>
                  REJECT
                </button>
              )}
            </div>
          </div>
          <div style={{ color: "#e2e8f0", fontSize: "0.62rem", marginTop: 2 }}>{l.lessonText}</div>
          <div style={{ color: "#64748b", fontSize: "0.56rem", marginTop: 1 }}>
            Confidence: {Math.round((l.confidence || 0.5) * 100)}% · Evidence: {(l.evidenceRefs || []).join(", ")}{l.peerReviewerRoleId ? ` · Reviewer: ${l.peerReviewerRoleId}` : ""}
          </div>
        </div>
      )) : (
        <div style={{ color: "#64748b", textAlign: "center", padding: "26px 10px" }}>No lessons proposed yet. Complete jobs or trade-loss investigations, then click RUN LEARNING CYCLE.</div>
      )}
    </div>
  );
}

export function DeploymentsPanel({ activeBuild, deployments = [], onRollback }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ background: "rgba(45,212,191,0.1)", border: "1px solid rgba(45,212,191,0.4)", borderRadius: 7, padding: "6px 9px" }}>
        <div style={{ fontSize: "0.64rem", fontWeight: 900, color: "#5eead4" }}>
          ACTIVE BUILD: {activeBuild?.buildId || "live"} (commit: {activeBuild?.commitSha || "--"})
        </div>
        <div style={{ fontSize: "0.59rem", color: "#cbd5e1" }}>
          Status: {activeBuild?.status || "LIVE"}{activeBuild?.deployedAt ? ` · Deployed: ${activeBuild.deployedAt}` : ""}
        </div>
      </div>

      {deployments.length ? deployments.map((dep) => {
        const doneSet = new Set((dep.stages || []).filter((st) => st.ok).map((st) => st.stage));
        return (
          <div key={dep.deploymentId} style={{ background: "rgba(15,23,42,0.72)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 7, padding: "6px 8px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <strong style={{ color: dep.status === "LIVE" ? "#2dd4bf" : dep.status === "ROLLED_BACK" || dep.status === "FAILED" ? "#fb7185" : "#fde047", fontSize: "0.64rem" }}>
                {dep.deploymentId} · {dep.buildId} ({dep.status})
              </strong>
              {dep.status === "LIVE" && onRollback && (
                <button type="button" onClick={() => onRollback(dep.deploymentId, dep.taskId)} style={{ padding: "1px 6px", borderRadius: 4, border: "1px solid rgba(251,113,133,0.5)", background: "transparent", color: "#fda4af", fontSize: "0.58rem", fontWeight: 900, cursor: "pointer" }}>
                  ROLLBACK
                </button>
              )}
            </div>
            <div style={{ display: "flex", gap: 3, flexWrap: "wrap", marginTop: 4 }}>
              {PIPELINE_STAGES.map((st) => (
                <span key={st} style={{ padding: "1px 4px", borderRadius: 3, fontSize: "0.52rem", fontWeight: 900, background: doneSet.has(st) ? "rgba(45,212,191,0.22)" : "rgba(255,255,255,0.05)", color: doneSet.has(st) ? "#5eead4" : "#64748b" }}>
                  {st}
                </span>
              ))}
            </div>
            <div style={{ color: "#94a3b8", fontSize: "0.58rem", marginTop: 3 }}>
              {dep.branchName || "worktree"} · {dep.filesChanged?.length || 0} file(s){dep.rollbackStatus ? ` · ${dep.rollbackStatus}` : ""}
            </div>
          </div>
        );
      }) : (
        <div style={{ color: "#64748b", textAlign: "center", padding: "24px 10px" }}>No code deployments recorded yet. Approving an engineering task builds main client/dist atomically, runs tests/audit, restarts backend if needed, verifies health, and records the live Build ID.</div>
      )}
    </div>
  );
}

/**
 * Workflow Continuation & AI Quota Recovery Banner
 * Shows exact completed vs remaining work after refresh, restart, or AI credit exhaustion.
 * Text and buttons only (no form inputs).
 */
export function WorkflowContinuationBanner({
  continuation,
  autopilotEnabled = false,
  newBuildAvailable = false,
  autoRefreshSec = null,
  ragStats = null,
  charter = null,
  busy = false,
  onContinueAll,
  onRefreshPage,
  onCancelAutoRefresh,
}) {
  const c = continuation || {};
  const aiCredit = c.aiCredit || {};
  const quotaAlert = Boolean(aiCredit.creditExhausted || c.quotaStoppedCount > 0);
  const autoManaged = Boolean(autopilotEnabled && !quotaAlert && !newBuildAvailable);
  const showBanner = quotaAlert || c.hasPendingWork || newBuildAvailable || autopilotEnabled;
  if (!showBanner && !ragStats) return null;

  const borderCol = quotaAlert
    ? "rgba(251,113,133,0.65)"
    : newBuildAvailable
      ? "rgba(45,212,191,0.65)"
      : autoManaged
        ? (c.hasPendingWork ? "rgba(56,189,248,0.45)" : "rgba(45,212,191,0.38)")
        : c.hasPendingWork
          ? "rgba(250,204,21,0.55)"
          : "rgba(56,189,248,0.22)";

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        padding: "8px 11px",
        borderRadius: 9,
        background: quotaAlert ? "rgba(127,29,29,0.22)" : newBuildAvailable ? "rgba(19,78,74,0.26)" : "rgba(4,9,20,0.92)",
        border: `1px solid ${borderCol}`,
        fontFamily: "ui-monospace, monospace",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, flex: 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <strong style={{ fontSize: "0.7rem", color: quotaAlert ? "#fda4af" : newBuildAvailable ? "#5eead4" : autoManaged ? (c.hasPendingWork ? "#7dd3fc" : "#5eead4") : c.hasPendingWork ? "#fde047" : "#7dd3fc" }}>
            {quotaAlert
              ? "AI CREDIT / QUOTA CHECKPOINT SAVED"
              : newBuildAvailable
                ? "NEW BUILD READY — REFRESH TO LOAD LATEST UI"
                : autoManaged
                  ? (c.hasPendingWork
                      ? `AUTOPILOT AUTO-RESUMING (${c.resumableTasks?.length || 0} Tasks · ${c.pausedJobs?.length || 0} Jobs)`
                      : "AUTOPILOT FULL-AUTO ACTIVE")
                  : c.hasPendingWork
                    ? `PENDING WORK SAVED (${c.resumableTasks?.length || 0} Tasks · ${c.pausedJobs?.length || 0} Jobs · ${c.queuedJobs || 0} Queued)`
                    : "WORKFLOW SYNCED & READY"}
          </strong>
          {ragStats && (
            <span style={{ fontSize: "0.6rem", color: "#93c5fd", background: "rgba(56,189,248,0.12)", padding: "1px 6px", borderRadius: 4 }}>
              RAG DB: {ragStats.totalChunks ?? 0} chunks ({ragStats.storageMode || "sqlite"})
            </span>
          )}
          {charter?.version && (
            <span style={{ fontSize: "0.59rem", color: "#6ee7b7", background: "rgba(16,185,129,0.14)", padding: "1px 6px", borderRadius: 4 }}>
              CHARTER v{charter.version}: TRADING ONLY
            </span>
          )}
        </div>
        {c.summaryHinglish && (
          <div style={{ fontSize: "0.66rem", color: "#cbd5e1" }}>{c.summaryHinglish}</div>
        )}
        {Array.isArray(c.resumableTasks) && c.resumableTasks.length > 0 && (
          <div style={{ fontSize: "0.61rem", color: "#fde68a" }}>
            Remaining:{" "}
            {c.resumableTasks
              .slice(0, 3)
              .map((t) => `${t.taskId} (${t.completedCount}/${t.totalCount} done${t.nextStep ? ` → ${t.nextStep}` : ""})`)
              .join(" · ")}
          </div>
        )}
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {newBuildAvailable && onRefreshPage && (
          <button
            type="button"
            onClick={onRefreshPage}
            style={{
              padding: "4px 10px",
              borderRadius: 6,
              border: "1px solid #2dd4bf",
              background: "rgba(45,212,191,0.22)",
              color: "#5eead4",
              fontSize: "0.65rem",
              fontWeight: 900,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {autoRefreshSec != null && autoRefreshSec > 0 ? `Refresh Latest UI (${autoRefreshSec}s)` : "Refresh Latest UI"}
          </button>
        )}
        {newBuildAvailable && autoRefreshSec != null && autoRefreshSec > 0 && onCancelAutoRefresh && (
          <button
            type="button"
            onClick={onCancelAutoRefresh}
            style={{
              padding: "4px 8px",
              borderRadius: 6,
              border: "1px solid rgba(148,163,184,0.4)",
              background: "transparent",
              color: "#cbd5e1",
              fontSize: "0.62rem",
              fontWeight: 800,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            Cancel
          </button>
        )}
        {autoManaged && (
          <span
            style={{
              padding: "3px 9px",
              borderRadius: 6,
              border: "1px solid rgba(45,212,191,0.45)",
              background: "rgba(45,212,191,0.12)",
              color: "#5eead4",
              fontSize: "0.62rem",
              fontWeight: 900,
            }}
          >
            AUTO-MANAGED
          </span>
        )}
        {c.hasPendingWork && onContinueAll && (!autopilotEnabled || quotaAlert) && (
          <button
            type="button"
            disabled={busy}
            onClick={onContinueAll}
            style={{
              padding: "4px 11px",
              borderRadius: 6,
              border: "1px solid #facc15",
              background: "rgba(250,204,21,0.2)",
              color: "#fef08a",
              fontSize: "0.65rem",
              fontWeight: 900,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {busy ? "Resuming..." : "Continue What's Left"}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * 54-Strategy Laboratory Panel (buttons & cards only).
 */
export function StrategyLabPanel({
  catalog,
  intelligence,
  busy = false,
  onRunBacktest,
  onAiImprove,
  onToggleStrategy,
  onRollback,
  onRefreshIntelligence,
}) {
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const strategies = Array.isArray(catalog?.strategies) ? catalog.strategies : [];
  const categories = ["ALL", ...Object.keys(catalog?.byCategory || {})];

  const filtered = strategies.filter((s) => {
    if (selectedCategory !== "ALL" && s.category !== selectedCategory) return false;
    if (statusFilter === "ENABLED" && !s.enabled) return false;
    if (statusFilter === "VALIDATED" && s.backtestStatus !== "VALIDATED") return false;
    if (statusFilter === "DATA_UNAVAILABLE" && s.dataAvailability !== "DATA_UNAVAILABLE") return false;
    return true;
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, fontFamily: "ui-monospace, monospace" }}>
      {/* Live Market Intelligence Decision Card */}
      <div style={{ background: "rgba(15,23,42,0.82)", border: "1px solid rgba(56,189,248,0.34)", borderRadius: 9, padding: "10px 12px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div>
          <div style={{ fontSize: "0.74rem", fontWeight: 900, color: intelligence?.decision === "SELECT" ? "#34d399" : "#fde047" }}>
            STRATEGY INTELLIGENCE: {intelligence?.decision || "WAIT"}
            {intelligence?.selectedStrategy ? ` → ${intelligence.selectedStrategy.strategyId} (${intelligence.selectedStrategy.side})` : ""}
          </div>
          <div style={{ fontSize: "0.64rem", color: "#cbd5e1", marginTop: 2 }}>
            Regime: <b>{intelligence?.regime?.regime || "--"}</b> · Calibrated ML Prob:{" "}
            <b>{intelligence?.calibratedProbability != null ? `${(intelligence.calibratedProbability * 100).toFixed(1)}%` : "N/A (no fresh ML signal)"}</b>
          </div>
          {intelligence?.reason && <div style={{ fontSize: "0.62rem", color: "#94a3b8", marginTop: 2 }}>{intelligence.reason}</div>}
        </div>
        {onRefreshIntelligence && (
          <button type="button" disabled={busy} onClick={onRefreshIntelligence} style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid rgba(56,189,248,0.5)", background: "rgba(56,189,248,0.16)", color: "#7dd3fc", fontSize: "0.64rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
            Scan Regime
          </button>
        )}
      </div>

      {/* Summary Counters */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: "0.65rem", color: "#cbd5e1" }}>
        <span>Total: <b>{catalog?.total ?? strategies.length}</b></span>
        <span>Enabled: <b style={{ color: "#34d399" }}>{catalog?.enabledCount ?? 0}</b></span>
        <span>Backtested: <b style={{ color: "#7dd3fc" }}>{catalog?.backtestedCount ?? 0}</b></span>
        <span>Validated: <b style={{ color: "#5eead4" }}>{catalog?.verified ?? 0}</b></span>
        <span>Blocked by Data: <b style={{ color: "#fbbf24" }}>{catalog?.unavailableData ?? 0}</b></span>
      </div>

      {/* Category & Status Filter Buttons */}
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {categories.map((cat) => (
          <button key={cat} type="button" onClick={() => setSelectedCategory(cat)} style={{ padding: "2px 7px", borderRadius: 5, fontSize: "0.59rem", fontWeight: 800, cursor: "pointer", fontFamily: "inherit", border: `1px solid ${selectedCategory === cat ? "#38bdf8" : "rgba(255,255,255,0.14)"}`, background: selectedCategory === cat ? "rgba(56,189,248,0.22)" : "rgba(2,6,23,0.7)", color: selectedCategory === cat ? "#7dd3fc" : "#94a3b8" }}>
            {cat}
          </button>
        ))}
        {["ALL", "ENABLED", "VALIDATED", "DATA_UNAVAILABLE"].map((sf) => (
          <button key={sf} type="button" onClick={() => setStatusFilter(sf)} style={{ padding: "2px 7px", borderRadius: 5, fontSize: "0.58rem", fontWeight: 800, cursor: "pointer", fontFamily: "inherit", border: `1px solid ${statusFilter === sf ? "#facc15" : "rgba(255,255,255,0.12)"}`, background: statusFilter === sf ? "rgba(250,204,21,0.18)" : "rgba(2,6,23,0.5)", color: statusFilter === sf ? "#fde047" : "#94a3b8" }}>
            {sf}
          </button>
        ))}
      </div>

      {/* Strategy Cards Grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))", gap: 8, maxHeight: 540, overflowY: "auto", paddingRight: 4 }}>
        {filtered.map((s) => {
          const latest = s.performanceHistory?.[0] || null;
          const isUnavail = s.dataAvailability === "DATA_UNAVAILABLE";
          const col = isUnavail ? "#f59e0b" : s.backtestStatus === "VALIDATED" ? "#2dd4bf" : s.enabled ? "#38bdf8" : "#64748b";
          return (
            <div key={s.strategyId} style={{ background: "rgba(15,23,42,0.78)", border: `1px solid ${col}44`, borderRadius: 8, padding: "8px 10px", display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                <strong style={{ color: col, fontSize: "0.68rem" }}>{s.strategyId} · {s.name}</strong>
                <span style={{ fontSize: "0.56rem", fontWeight: 900, padding: "1px 5px", borderRadius: 4, background: `${col}22`, color: col }}>v{s.version}</span>
              </div>
              <div style={{ fontSize: "0.59rem", color: "#94a3b8" }}>
                {s.category} · TF: {s.timeframe} · Data: <b style={{ color: isUnavail ? "#fbbf24" : "#34d399" }}>{s.dataAvailability}</b>
              </div>
              <div style={{ fontSize: "0.58rem", color: "#cbd5e1" }}>{s.requiredIndicators?.join(" + ")}</div>
              <div style={{ fontSize: "0.58rem", color: "#94a3b8" }}>
                Status: <b style={{ color: col }}>{s.implementationStatus}</b> · Backtest: <b>{s.backtestStatus}</b>
                {latest?.metrics ? ` · ${latest.metrics.trades}T PF:${latest.metrics.profitFactor ?? "--"} Net:₹${latest.metrics.netPnl}` : ""}
              </div>
              {s.changeHistory?.length > 1 && (
                <div style={{ fontSize: "0.56rem", color: "#a78bfa" }}>
                  Latest change: v{s.changeHistory.at(-1).version} ({s.changeHistory.at(-1).reviewStatus}) — {s.changeHistory.at(-1).note}
                </div>
              )}
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 2 }}>
                {onRunBacktest && (
                  <button type="button" disabled={busy || !s.enabled} onClick={() => onRunBacktest(s.strategyId)} style={{ padding: "2px 6px", borderRadius: 4, border: "1px solid rgba(56,189,248,0.45)", background: "rgba(56,189,248,0.14)", color: "#7dd3fc", fontSize: "0.57rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
                    Walk-Fwd BT
                  </button>
                )}
                {onAiImprove && (
                  <button type="button" disabled={busy || !s.enabled} onClick={() => onAiImprove(s.strategyId)} style={{ padding: "2px 6px", borderRadius: 4, border: "1px solid rgba(167,139,250,0.5)", background: "rgba(167,139,250,0.16)", color: "#ddd6fe", fontSize: "0.57rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
                    AI Improve
                  </button>
                )}
                {onToggleStrategy && (
                  <button type="button" disabled={busy} onClick={() => onToggleStrategy(s.strategyId, !s.enabled)} style={{ padding: "2px 6px", borderRadius: 4, border: "1px solid rgba(250,204,21,0.45)", background: "transparent", color: s.enabled ? "#fde68a" : "#6ee7b7", fontSize: "0.57rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
                    {s.enabled ? "Disable" : "Enable"}
                  </button>
                )}
                {onRollback && s.version !== "1.0.0" && (
                  <button type="button" disabled={busy} onClick={() => onRollback(s.strategyId)} style={{ padding: "2px 6px", borderRadius: 4, border: "1px solid rgba(251,113,133,0.45)", background: "transparent", color: "#fda4af", fontSize: "0.57rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
                    Rollback 1.0
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {!filtered.length && (
          <div style={{ color: "#64748b", padding: 20, fontSize: "0.7rem" }}>No strategies match this filter yet.</div>
        )}
      </div>
    </div>
  );
}

const TRACKER_CAT_META = {
  SIGNAL_VERDICT: { label: "SIGNAL", color: "#38bdf8" },
  LIVE_TRADE_BRIEF: { label: "BRIEF", color: "#c084fc" },
  MISTAKE_GUARD: { label: "GUARD", color: "#fb7185" },
  RESEARCH_SYNTHESIS: { label: "RESEARCH", color: "#f472b6" },
  STRATEGY_EVOLUTION: { label: "STRATEGY", color: "#a78bfa" },
  AUTOPILOT_GOAL_CHECK: { label: "AUTOPILOT", color: "#34d399" },
  TRADE_OUTCOME: { label: "OUTCOME", color: "#fde047" },
};

const TRACKER_FILTERS = [
  { id: "ALL", label: "All" },
  { id: "SIGNALS", label: "Signals", cats: ["SIGNAL_VERDICT", "LIVE_TRADE_BRIEF"] },
  { id: "MISTAKES", label: "Mistake Guards", cats: ["MISTAKE_GUARD"] },
  { id: "RESEARCH", label: "Research", cats: ["RESEARCH_SYNTHESIS"] },
  { id: "STRATEGY", label: "Strategy", cats: ["STRATEGY_EVOLUTION"] },
];

export function IntelligenceTrackerPanel({
  tracker,
  cognitiveBrain = null,
  skillsRegistry = null,
  gsdState = null,
  severityReview = null,
  shadowTrading = null,
  eodReport = null,
  weakBucketRehab = null,
  alertStatus = null,
  busy = false,
  onConsolidateBrain = null,
  onSyncGsdState = null,
  onRunSeverityReview = null,
  onRunWeakBucketRehab = null,
  onGenerateEodReport = null,
  onTestAlert = null,
}) {
  const [filter, setFilter] = useState("ALL");
  const [activeSkillName, setActiveSkillName] = useState(null);
  const goal = tracker?.goal || {};
  const sc = tracker?.scorecard || {};
  const guards = tracker?.activeMistakeGuards || [];
  const timeline = tracker?.recentTimeline || [];
  const st = shadowTrading || {};
  const gc = st.gradeCounts || {};
  const brain = cognitiveBrain || null;
  const skillList = skillsRegistry?.skills || [];
  const activeSkill = skillList.find((s) => s.name === activeSkillName) || null;

  const activeFilterDef = TRACKER_FILTERS.find((f) => f.id === filter) || TRACKER_FILTERS[0];
  const filteredTimeline = activeFilterDef.cats
    ? timeline.filter((e) => activeFilterDef.cats.includes(e.category))
    : timeline;

  const metrics = [
    { label: "Signals Tracked", value: sc.signalsLogged ?? 0, sub: `${sc.actionableSignals ?? 0} actionable`, color: "#38bdf8" },
    { label: "Mistake Guards", value: sc.mistakeGuardsActive ?? 0, sub: "Active in RAG", color: "#fb7185" },
    { label: "Research Distilled", value: sc.researchDistilled ?? 0, sub: "Goal-driven web", color: "#f472b6" },
    { label: "Strategies Improved", value: sc.strategiesImproved ?? 0, sub: `${sc.strategyAttempts ?? 0} tested`, color: "#a78bfa" },
    { label: "Verified RAG", value: sc.verifiedRagChunks ?? 0, sub: `${sc.totalRagChunks ?? 0} total chunks`, color: "#34d399" },
    { label: "Autopilot Cycles", value: sc.autopilotChecks ?? 0, sub: `${sc.totalTracked ?? 0} ledger items`, color: "#fde047" },
  ];

  return (
    <div className="hub-surface hud-deferred-panel" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div>
          <strong style={{ fontSize: "0.96rem", color: "#f8fafc" }}>Unified Goal &amp; Intelligence Tracker</strong>
          <div style={{ fontSize: "0.72rem", color: "#94a3b8", marginTop: 2 }}>
            {goal.primaryMotive || "Live market analysis, mistake prevention, dynamic web research & bounded strategy evolution"}
          </div>
        </div>
        <span className="hub-pill" style={{ background: "rgba(16,185,129,0.16)", color: "#6ee7b7", fontSize: "0.65rem" }}>
          Advisory / Paper Only · Charter v{goal.charterVersion || "1.0"}
        </span>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(132px, 1fr))", gap: 7 }}>
        {metrics.map((m) => (
          <div key={m.label} className="hub-card" style={{ padding: "8px 10px" }}>
            <span style={{ fontSize: "0.66rem", color: "#94a3b8" }}>{m.label}</span>
            <strong className="hub-num" style={{ fontSize: "1.1rem", color: m.color }}>{m.value}</strong>
            <span style={{ fontSize: "0.63rem", color: "#64748b" }}>{m.sub}</span>
          </div>
        ))}
      </div>

      {/* Shadow Paper Trading, Weak-Bucket Rehab, EOD Report & Alert Channels */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "8px 10px", borderRadius: 9, background: "rgba(2,6,23,0.62)", border: "1px solid rgba(56,189,248,0.22)" }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: "0.71rem" }}>
          <span className="hub-pill hub-num" style={{ background: (st.virtualNetPnl || 0) >= 0 ? "rgba(16,185,129,0.16)" : "rgba(251,113,133,0.18)", color: (st.virtualNetPnl || 0) >= 0 ? "#6ee7b7" : "#fda4af" }}>
            SHADOW P&amp;L: ₹{st.virtualNetPnl ?? 0} ({st.openCount ?? 0} open · {st.closedCount ?? 0} closed{st.winRatePct != null ? ` · ${st.winRatePct}%W` : ""})
          </span>
          <span className="hub-pill hub-num" style={{ background: "rgba(56,189,248,0.14)", color: "#7dd3fc" }}>
            OUTCOMES: T1:{gc.HIT_TARGET || 0} · SL:{gc.HIT_SL || 0} · Saved:{gc.TRAP_SAVED || 0} · Missed:{gc.MISSED_WINNER || 0}
          </span>
          <span className="hub-pill" style={{ background: alertStatus?.anyConfigured ? "rgba(16,185,129,0.16)" : "rgba(148,163,184,0.15)", color: alertStatus?.anyConfigured ? "#6ee7b7" : "#cbd5e1" }}>
            ALERTS: {alertStatus?.anyConfigured ? `${alertStatus.telegramConfigured ? "TG" : ""}${alertStatus.telegramConfigured && alertStatus.webhookConfigured ? "+" : ""}${alertStatus.webhookConfigured ? "Hook" : ""} (${alertStatus.sentCount || 0})` : "Local Only"}
          </span>
        </div>
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
          {onRunWeakBucketRehab && (
            <button type="button" className="hub-btn" disabled={busy} onClick={onRunWeakBucketRehab} style={{ padding: "3px 8px", fontSize: "0.66rem", color: "#fde68a", borderColor: "rgba(250,204,21,0.45)" }}>
              Rehab Weak Buckets
            </button>
          )}
          {onGenerateEodReport && (
            <button type="button" className="hub-btn" disabled={busy} onClick={onGenerateEodReport} style={{ padding: "3px 8px", fontSize: "0.66rem", color: "#c4b5fd", borderColor: "rgba(167,139,250,0.45)" }}>
              EOD Report
            </button>
          )}
          {onTestAlert && (
            <button type="button" className="hub-btn" disabled={busy} onClick={onTestAlert} style={{ padding: "3px 8px", fontSize: "0.66rem", color: "#7dd3fc", borderColor: "rgba(56,189,248,0.45)" }}>
              Test Alert
            </button>
          )}
        </div>
      </div>

      {(eodReport?.summaryHinglish || weakBucketRehab?.buckets?.length > 0) && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 7, fontSize: "0.72rem" }}>
          {eodReport?.summaryHinglish && (
            <div style={{ padding: "7px 10px", borderRadius: 8, background: "rgba(109,40,217,0.14)", border: "1px solid rgba(167,139,250,0.35)", color: "#e9d5ff", lineHeight: 1.4 }}>
              <strong>EOD Card ({eodReport.dateIst}):</strong> {eodReport.summaryHinglish}
            </div>
          )}
          {weakBucketRehab?.buckets?.length > 0 && (
            <div style={{ padding: "7px 10px", borderRadius: 8, background: "rgba(245,158,11,0.09)", border: "1px solid rgba(250,204,21,0.35)", color: "#fef3c7", lineHeight: 1.4 }}>
              <strong>Weak-Bucket Rehab ({weakBucketRehab.candidatesFound}/{weakBucketRehab.bucketCount} candidates):</strong>{" "}
              {weakBucketRehab.buckets.map((b) => `${b.bucket}=${b.recommendation}${b.bestCandidate ? `(${b.bestCandidate.strategyId})` : ""}`).join(" · ")}
            </div>
          )}
        </div>
      )}

      {brain && Array.isArray(brain.synapses) && brain.synapses.length > 0 && (
        <div style={{ padding: "9px 11px", borderRadius: 9, background: "linear-gradient(135deg, rgba(15,23,42,0.92), rgba(30,27,75,0.45))", border: "1px solid rgba(196,181,253,0.35)", display: "flex", flexDirection: "column", gap: 7 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div>
              <strong style={{ fontSize: "0.8rem", color: "#ddd6fe" }}>
                Self-Training Cognitive Brain ({brain.status})
              </strong>
              <div className="hub-num" style={{ fontSize: "0.66rem", color: "#94a3b8" }}>
                Steps: {brain.trainingSteps ?? 0} · Replays: {brain.consolidationCycles ?? 0} · Unconsolidated: {brain.unconsolidatedCount ?? 0}
                {brain.avgCalibrationError != null ? ` · CalErr: ${brain.avgCalibrationError}` : ""}
                {brain.activeBlindSpot ? ` · Blind Spot: ${brain.activeBlindSpot}` : ""}
              </div>
            </div>
            {onConsolidateBrain && (
              <button type="button" className="hub-btn" disabled={busy} onClick={onConsolidateBrain} style={{ padding: "3px 9px", fontSize: "0.66rem", color: "#e9d5ff", borderColor: "rgba(196,181,253,0.5)", background: "rgba(109,40,217,0.22)" }}>
                Brain Replay
              </button>
            )}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))", gap: 6 }}>
            {brain.synapses.map((syn) => {
              const w = Number(syn.weight || 1.0);
              const pct = Math.max(4, Math.min(100, Math.round(((w - 0.6) / (1.45 - 0.6)) * 100)));
              const barCol = w >= 1.08 ? "#34d399" : w <= 0.92 ? "#fbbf24" : "#38bdf8";
              return (
                <div key={syn.synapseKey} style={{ background: "rgba(2,6,23,0.55)", borderRadius: 6, padding: "5px 7px", fontSize: "0.65rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
                    <span style={{ color: "#e2e8f0", fontWeight: 700 }}>{syn.pillarName}</span>
                    <span className="hub-num" style={{ color: barCol, fontWeight: 900 }}>{w.toFixed(2)}x</span>
                  </div>
                  <div style={{ height: 4, borderRadius: 99, background: "rgba(148,163,184,0.2)", overflow: "hidden" }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: barCol, borderRadius: 99 }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ fontSize: "0.61rem", color: "#64748b" }}>{brain.honestNote}</div>
        </div>
      )}

      {(skillList.length > 0 || gsdState?.exists || onSyncGsdState || onRunSeverityReview) && (
        <div style={{ padding: "8px 10px", borderRadius: 9, background: "rgba(2,6,23,0.62)", border: "1px solid rgba(56,189,248,0.24)", display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <div style={{ fontSize: "0.75rem", color: "#7dd3fc", fontWeight: 800 }}>
              Agent Skills ({skillList.length} SKILL.md) &amp; GSD Anti-Amnesia State
              {gsdState?.updatedAt && (
                <span style={{ fontSize: "0.63rem", color: "#64748b", fontWeight: 500, marginInlineStart: 6 }}>
                  {gsdState.planningDir} synced
                </span>
              )}
            </div>
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              {onSyncGsdState && (
                <button type="button" className="hub-btn" disabled={busy} onClick={onSyncGsdState} style={{ padding: "2px 8px", fontSize: "0.64rem", color: "#6ee7b7", borderColor: "rgba(52,211,153,0.45)" }}>
                  Sync GSD
                </button>
              )}
              {onRunSeverityReview && (
                <button type="button" className="hub-btn" disabled={busy} onClick={onRunSeverityReview} style={{ padding: "2px 8px", fontSize: "0.64rem", color: "#fde68a", borderColor: "rgba(250,204,21,0.45)" }}>
                  Severity Review
                </button>
              )}
            </div>
          </div>
          {skillList.length > 0 && (
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {skillList.map((sk) => (
                <button
                  key={sk.name}
                  type="button"
                  aria-pressed={activeSkillName === sk.name}
                  className="hub-btn"
                  onClick={() => setActiveSkillName(activeSkillName === sk.name ? null : sk.name)}
                  style={{
                    padding: "2px 7px",
                    fontSize: "0.62rem",
                    borderColor: activeSkillName === sk.name ? "#38bdf8" : "rgba(148,163,184,0.28)",
                    color: activeSkillName === sk.name ? "#7dd3fc" : "#cbd5e1",
                    background: activeSkillName === sk.name ? "rgba(56,189,248,0.16)" : undefined,
                  }}
                >
                  {sk.name}
                </button>
              ))}
            </div>
          )}
          {activeSkill && (
            <div style={{ fontSize: "0.68rem", color: "#e2e8f0", background: "rgba(15,23,42,0.75)", borderRadius: 6, padding: "5px 8px", lineHeight: 1.4 }}>
              <strong style={{ color: "#7dd3fc" }}>{activeSkill.name}</strong> ({activeSkill.source}): {activeSkill.description}
            </div>
          )}
          {severityReview && (
            <div className="hub-num" style={{ fontSize: "0.68rem", color: severityReview.approved ? "#6ee7b7" : "#fda4af", background: "rgba(15,23,42,0.78)", borderRadius: 6, padding: "5px 8px" }}>
              <strong>Code Review:</strong> {severityReview.summary} — {severityReview.verificationGate?.reason}
            </div>
          )}
        </div>
      )}

      <div className="hub-split">
        <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
          <strong style={{ fontSize: "0.8rem", color: "#fda4af" }}>Active Mistake-Prevention Guards ({guards.length})</strong>
          <div className="hub-scroll" style={{ maxHeight: 260, display: "flex", flexDirection: "column", gap: 6 }}>
            {guards.length ? guards.map((g) => (
              <div key={g.entryId} style={{ background: "rgba(127,29,29,0.15)", border: "1px solid rgba(251,113,133,0.35)", borderRadius: 7, padding: "7px 9px", fontSize: "0.72rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "center" }}>
                  <strong style={{ color: "#fda4af" }}>{g.title}</strong>
                  <span className="hub-pill" style={{ background: g.status === "HIGH" ? "rgba(251,113,133,0.24)" : "rgba(250,204,21,0.18)", color: g.status === "HIGH" ? "#fda4af" : "#fde68a", fontSize: "0.6rem" }}>
                    {g.status}
                  </span>
                </div>
                <div style={{ color: "#e2e8f0", marginTop: 3, lineHeight: 1.4 }}>{g.summary}</div>
              </div>
            )) : (
              <div style={{ color: "#64748b", textAlign: "center", padding: 24, fontSize: "0.74rem" }}>
                Zero mistake guards yet — any post-trade loss study automatically writes permanent prevention rules here.
              </div>
            )}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <strong style={{ fontSize: "0.8rem", color: "#7dd3fc" }}>Activity Ledger ({filteredTimeline.length})</strong>
            <div role="group" aria-label="Filter tracker category" style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {TRACKER_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={filter === f.id}
                  className="hub-btn"
                  onClick={() => setFilter(f.id)}
                  style={{
                    padding: "2px 7px",
                    fontSize: "0.63rem",
                    borderColor: filter === f.id ? "#38bdf8" : undefined,
                    color: filter === f.id ? "#7dd3fc" : "#94a3b8",
                    background: filter === f.id ? "rgba(56,189,248,0.14)" : undefined,
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <div className="hub-scroll" style={{ maxHeight: 260, display: "flex", flexDirection: "column", gap: 5 }}>
            {filteredTimeline.length ? filteredTimeline.map((e) => {
              const meta = TRACKER_CAT_META[e.category] || { label: e.category, color: "#94a3b8" };
              return (
                <div key={e.entryId} style={{ background: "rgba(15,23,42,0.72)", border: `1px solid ${meta.color}33`, borderRadius: 7, padding: "6px 9px", fontSize: "0.71rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                      <span className="hub-pill" style={{ background: `${meta.color}20`, color: meta.color, fontSize: "0.59rem" }}>{meta.label}</span>
                      <strong style={{ color: "#f8fafc" }}>{e.title}</strong>
                    </div>
                    <span className="hub-num" style={{ color: "#64748b", fontSize: "0.62rem" }}>
                      {e.symbol ? `${e.symbol} · ` : ""}{e.status}
                    </span>
                  </div>
                  {e.summary && (
                    <div style={{ color: "#cbd5e1", marginTop: 2, lineHeight: 1.38 }}>{e.summary}</div>
                  )}
                </div>
              );
            }) : (
              <div style={{ color: "#64748b", textAlign: "center", padding: 24, fontSize: "0.74rem" }}>
                No tracked items in this category yet.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
