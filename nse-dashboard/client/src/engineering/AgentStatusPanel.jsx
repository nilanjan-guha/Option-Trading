export default function AgentStatusPanel({
  snap,
  overview,
  activeTask,
  sseConnected,
  reconnecting,
  paused,
  setPaused,
  onToggleAutoSafe,
  onToggleAutoRestart,
  onReboot,
  onPauseTask,
  onResumeTask,
  onRetryTask,
  onCancelTask,
}) {
  const sent = snap?.sentinel || {};
  const rag = snap?.rag || {};
  const life = snap?.lifecycle || { autoRestartEnabled: true, bootCount: 1, safeMode: false };
  const patchSnap = snap?.patches || { autoApplySafeEnabled: false, pendingCount: 0, appliedCount: 0 };
  const git = overview?.git || {};
  const repo = overview?.repoIndex || {};
  const stuckN = (sent.stuckAlerts || []).length;
  const status = activeTask?.status || snap?.dialogue?.phase || "STANDBY";

  const statusColors = {
    COMPLETED: "#00D68F",
    AWAITING_APPROVAL: "#FECA57",
    ANALYZING: "#38bdf8",
    IMPLEMENTING: "#34d399",
    TESTING: "#a78bfa",
    REVIEWING: "#38bdf8",
    PAUSED: "#FECA57",
    WEB_SEARCHING: "#f472b6",
    WAIT_AI_QUOTA: "#FECA57",
    FAILED: "#FF6B6B",
    BLOCKED: "#FF6B6B",
  };
  const col = statusColors[status] || "#48DBFB";

  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
        <span className="led-pulse" style={{ width: 9, height: 9, borderRadius: "50%", background: reconnecting ? "#FECA57" : stuckN > 0 ? "#FF6B6B" : "#00D68F" }} />
        <strong style={{ color: "#38bdf8", fontSize: "0.94rem" }}>AUTONOMOUS AI LAB &amp; ENGINEERING STUDIO</strong>
        {reconnecting && (
          <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.69rem", fontWeight: 900, background: "rgba(254,202,87,0.22)", color: "#FECA57" }}>
            REBOOTING...
          </span>
        )}
        <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.69rem", fontWeight: 900, background: `${col}22`, color: col, border: `1px solid ${col}44` }}>
          {activeTask ? `${activeTask.taskId} · ${activeTask.status}` : status}
        </span>
        <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.69rem", fontWeight: 800, background: "rgba(0,214,143,0.12)", color: "#00D68F" }}>
          BOOT#{life.bootCount || 1} · {sent.uptimeSec ?? 0}s · {sent.eventLoopLagMs ?? 0}ms
        </span>
        <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.69rem", fontWeight: 800, background: "rgba(162,155,254,0.15)", color: "#c4b5fd" }}>
          O:{rag.openCount ?? 0} · F:{rag.fixedCount ?? 0} · {repo.fileCount ?? 0}F/{repo.chunkCount ?? 0}C
        </span>
        <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.69rem", fontWeight: 800, background: "rgba(148,163,184,0.12)", color: "#cbd5e1" }}>
          {activeTask?.worktreePath ? activeTask.branchName : `${git.branch || "main"}@${git.head || "--"}`}
        </span>
        {sseConnected && (
          <span style={{ padding: "2px 7px", borderRadius: 5, fontSize: "0.66rem", fontWeight: 900, background: "rgba(0,214,143,0.14)", color: "#00D68F" }}>
            SSE LIVE
          </span>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <button
          onClick={onToggleAutoSafe}
          title="Policy Gate: require human hash-bound approval unless operator enables safe non-core patch apply"
          style={{
            padding: "3px 8px", borderRadius: 6, fontSize: "0.68rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
            border: `1px solid ${patchSnap.autoApplySafeEnabled ? "#00D68F" : "rgba(255,255,255,0.18)"}`,
            background: patchSnap.autoApplySafeEnabled ? "rgba(0,214,143,0.18)" : "rgba(6,9,19,0.85)",
            color: patchSnap.autoApplySafeEnabled ? "#00D68F" : "#94a3b8",
          }}
        >
          AUTO-FIX:{patchSnap.autoApplySafeEnabled ? "ON" : "OFF"}
        </button>
        <button
          onClick={onToggleAutoRestart}
          style={{
            padding: "3px 8px", borderRadius: 6, fontSize: "0.68rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
            border: `1px solid ${life.autoRestartEnabled ? "#38bdf8" : "rgba(255,255,255,0.18)"}`,
            background: life.autoRestartEnabled ? "rgba(56,189,248,0.18)" : "rgba(6,9,19,0.85)",
            color: life.autoRestartEnabled ? "#38bdf8" : "#94a3b8",
          }}
        >
          AUTO-RESTART:{life.autoRestartEnabled ? "ON" : "OFF"}
        </button>
        <button
          onClick={() => setPaused?.((p) => !p)}
          style={{ padding: "3px 8px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.16)", background: "rgba(6,9,19,0.85)", color: "#cbd5e1", fontSize: "0.68rem", fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}
        >
          {paused ? "ANIM:OFF" : "ANIM:ON"}
        </button>
        {activeTask && ["ANALYZING", "IMPLEMENTING", "TESTING", "REVIEWING"].includes(activeTask.status) && (
          <button
            onClick={() => onPauseTask?.(activeTask.taskId)}
            style={{ padding: "3px 8px", borderRadius: 6, border: "1px solid rgba(254,202,87,0.45)", background: "rgba(254,202,87,0.14)", color: "#FECA57", fontSize: "0.68rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
          >
            PAUSE
          </button>
        )}
        {activeTask && ["PAUSED", "BLOCKED", "PLAN_READY"].includes(activeTask.status) && (
          <button
            onClick={() => onResumeTask?.(activeTask.taskId)}
            style={{ padding: "3px 8px", borderRadius: 6, border: "1px solid rgba(0,214,143,0.45)", background: "rgba(0,214,143,0.16)", color: "#00D68F", fontSize: "0.68rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
          >
            RESUME
          </button>
        )}
        {activeTask && ["FAILED", "BLOCKED"].includes(activeTask.status) && (
          <button
            onClick={() => onRetryTask?.(activeTask.taskId)}
            style={{ padding: "3px 8px", borderRadius: 6, border: "1px solid rgba(162,155,254,0.45)", background: "rgba(162,155,254,0.16)", color: "#c4b5fd", fontSize: "0.68rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
          >
            RETRY
          </button>
        )}
        {activeTask && ["ANALYZING", "IMPLEMENTING", "TESTING", "AWAITING_APPROVAL", "PAUSED", "BLOCKED"].includes(activeTask.status) && (
          <button
            onClick={() => onCancelTask?.(activeTask.taskId)}
            style={{ padding: "3px 8px", borderRadius: 6, border: "1px solid rgba(255,107,107,0.45)", background: "rgba(255,107,107,0.14)", color: "#FF6B6B", fontSize: "0.68rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
          >
            CANCEL TASK
          </button>
        )}
        <button
          onClick={onReboot}
          style={{ padding: "3px 8px", borderRadius: 6, border: "1px solid rgba(254,202,87,0.35)", background: "rgba(254,202,87,0.12)", color: "#FECA57", fontSize: "0.68rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
        >
          REBOOT
        </button>
      </div>
    </div>
  );
}
