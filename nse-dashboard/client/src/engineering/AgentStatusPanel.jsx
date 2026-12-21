export default function AgentStatusPanel({ overview, activeTask, sseConnected, onCancelTask }) {
  const git = overview?.git || {};
  const repo = overview?.repoIndex || {};
  const status = activeTask?.status || "IDLE";

  const statusColors = {
    COMPLETED: "#00D68F",
    AWAITING_APPROVAL: "#FECA57",
    ANALYZING: "#38bdf8",
    IMPLEMENTING: "#34d399",
    TESTING: "#a78bfa",
    REVIEWING: "#38bdf8",
    FAILED: "#FF6B6B",
    BLOCKED: "#FF6B6B",
    ROLLED_BACK: "#FECA57",
    CANCELLED: "#94a3b8",
  };
  const col = statusColors[status] || "#94a3b8";

  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <strong style={{ color: "#38bdf8", fontSize: "0.95rem" }}>AI ENGINEERING COMMAND CENTER</strong>
        {activeTask && (
          <span style={{ padding: "2px 9px", borderRadius: 5, fontSize: "0.72rem", fontWeight: 900, background: `${col}22`, color: col, border: `1px solid ${col}55` }}>
            {activeTask.taskId} · {status}
          </span>
        )}
        <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 800, background: "rgba(148,163,184,0.12)", color: "#cbd5e1" }}>
          BRANCH {activeTask?.worktreePath ? activeTask.branchName : `${git.branch || "main"}@${git.head || "--"}`}
        </span>
        <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 800, background: "rgba(52,211,153,0.12)", color: "#6ee7b7" }}>
          REPO {repo.fileCount ?? 0}F · {repo.chunkCount ?? 0} CHK
        </span>
        <span style={{ padding: "2px 7px", borderRadius: 5, fontSize: "0.68rem", fontWeight: 800, background: sseConnected ? "rgba(0,214,143,0.14)" : "rgba(148,163,184,0.1)", color: sseConnected ? "#00D68F" : "#94a3b8" }}>
          {sseConnected ? "SSE STREAM LIVE" : "STREAM IDLE"}
        </span>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: "0.72rem", color: "#7dd3fc", fontWeight: 800 }}>
          A: LEAD ENGINEER ({status === "ANALYZING" || status === "REVIEWING" ? "ACTIVE" : "READY"})
        </span>
        <span style={{ fontSize: "0.72rem", color: "#6ee7b7", fontWeight: 800 }}>
          B: DEVELOPER ({status === "IMPLEMENTING" || status === "TESTING" ? "CODING" : "STANDBY"})
        </span>
        {activeTask && (status === "ANALYZING" || status === "IMPLEMENTING" || status === "TESTING" || status === "AWAITING_APPROVAL") && (
          <button
            onClick={() => onCancelTask?.(activeTask.taskId)}
            style={{ padding: "2px 9px", borderRadius: 5, border: "1px solid rgba(255,107,107,0.45)", background: "rgba(255,107,107,0.12)", color: "#FF6B6B", fontSize: "0.7rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
          >
            CANCEL TASK
          </button>
        )}
      </div>
    </div>
  );
}
