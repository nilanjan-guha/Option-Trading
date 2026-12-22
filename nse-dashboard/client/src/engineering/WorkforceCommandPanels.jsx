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
    return <div style={{ color: "#64748b", textAlign: "center", padding: "32px 10px" }}>No TRADE_CLOSED_WITH_LOSS investigations yet. Any tracked trade closing with net P&amp;L &lt; ₹0 automatically dispatches Pulse, Atlas, Flow, Quanta, Forge, Neuron, Proof, Guardian &amp; Astra.</div>;
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      {investigations.map((inv) => (
        <div key={inv.investigationId} style={{ background: "rgba(127,29,29,0.14)", border: "1px solid rgba(251,113,133,0.4)", borderRadius: 7, padding: "7px 9px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <strong style={{ color: "#fda4af", fontSize: "0.67rem" }}>
              {inv.investigationId} · {inv.symbol} {inv.strategyId} (₹{inv.netPnl})
            </strong>
            <span style={{ padding: "1px 6px", borderRadius: 4, fontSize: "0.58rem", fontWeight: 900, background: "rgba(255,255,255,0.08)", color: inv.status === "COMPLETED" ? "#2dd4bf" : "#fde047" }}>
              {inv.status}
            </span>
          </div>
          <div style={{ fontSize: "0.63rem", color: "#f8fafc", marginTop: 2 }}>
            Root Cause: <b style={{ color: "#fde68a" }}>{inv.rootCauseCategory}</b> · Exit: {inv.trade?.exitReason || "--"}
          </div>
          {inv.report && (
            <div style={{ fontSize: "0.61rem", color: "#cbd5e1", marginTop: 3 }}>
              Decision: <b>{inv.report.decision}</b> (similar prior: {inv.report.similarLossCount}) — {inv.report.summary}
            </div>
          )}
        </div>
      ))}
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
