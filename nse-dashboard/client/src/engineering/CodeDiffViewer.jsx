export function CodeDiffViewer({ task }) {
  const diff = task?.diff || "";
  const files = task?.filesChanged || [];

  return (
    <div style={{ background: "rgba(7,11,22,0.94)", border: "1px solid rgba(52,211,153,0.22)", borderRadius: 9, padding: 10, display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <strong style={{ color: "#34d399", fontSize: "0.78rem" }}>ISOLATED WORKTREE GIT DIFF</strong>
        <span style={{ color: "#94a3b8", fontSize: "0.68rem" }}>
          {files.length ? `${files.length} file(s): ${files.join(", ")}` : "No diff yet"}
        </span>
      </div>

      {diff ? (
        <pre style={{ margin: 0, maxHeight: 220, overflow: "auto", padding: 8, borderRadius: 6, background: "#030712", fontSize: "0.68rem", lineHeight: 1.4, color: "#cbd5e1" }}>
          {diff.split("\n").map((line, i) => {
            const col = line.startsWith("+") && !line.startsWith("+++")
              ? "#4ade80"
              : line.startsWith("-") && !line.startsWith("---")
                ? "#f87171"
                : line.startsWith("@@") || line.startsWith("diff --git")
                  ? "#38bdf8"
                  : "#cbd5e1";
            return <div key={i} style={{ color: col }}>{line}</div>;
          })}
        </pre>
      ) : (
        <div style={{ color: "#64748b", fontSize: "0.71rem", padding: "12px 0" }}>
          When Agent B implements a fix or feature in its isolated Git worktree, the exact reviewable diff appears here before touching your live files.
        </div>
      )}
    </div>
  );
}

export function ApprovalCenter({ task, busy, onApprove, onRollback }) {
  const contract = task?.contract;
  const review = task?.reviewVerdict;
  const canApprove = task?.status === "AWAITING_APPROVAL" && (task?.edits || []).length > 0;
  const canRollback = task?.status === "COMPLETED" && (task?.backups || []).length > 0;

  return (
    <div style={{ background: "rgba(7,11,22,0.94)", border: `1px solid ${canApprove ? "rgba(254,202,87,0.45)" : "rgba(255,255,255,0.09)"}`, borderRadius: 9, padding: 10, display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <strong style={{ color: "#FECA57", fontSize: "0.78rem" }}>APPROVAL &amp; VERIFICATION GATE</strong>
        {contract && (
          <span style={{ padding: "1px 7px", borderRadius: 4, fontSize: "0.66rem", fontWeight: 900, background: contract.isProtectedScope ? "rgba(255,107,107,0.18)" : "rgba(56,189,248,0.16)", color: contract.isProtectedScope ? "#FF6B6B" : "#38bdf8" }}>
            RISK: {contract.riskLevel}
          </span>
        )}
      </div>

      {contract && (
        <div style={{ fontSize: "0.7rem", color: "#cbd5e1", lineHeight: 1.4 }}>
          <div><strong style={{ color: "#7dd3fc" }}>Root Cause:</strong> {contract.rootCause}</div>
          <div><strong style={{ color: "#7dd3fc" }}>Target Files:</strong> {(contract.affectedFiles || []).map((f) => `${f.relPath}[${f.riskLevel}]`).join(", ") || "none"}</div>
        </div>
      )}

      {review && (
        <div style={{ padding: "5px 7px", borderRadius: 6, background: review.approvedByLead ? "rgba(0,214,143,0.09)" : "rgba(255,107,107,0.1)", fontSize: "0.7rem", color: review.approvedByLead ? "#6ee7b7" : "#FCA5A5" }}>
          <strong>Lead Review ({review.recommendation}):</strong> {review.summary}
        </div>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 2 }}>
        {canApprove && (
          <button
            onClick={() => onApprove?.(task.taskId)}
            disabled={busy}
            style={{ padding: "5px 12px", borderRadius: 6, border: "none", background: "#00D68F", color: "#060913", fontSize: "0.72rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
          >
            {busy ? "LANDING..." : "APPROVE & LAND TO MAIN"}
          </button>
        )}
        {(canApprove || canRollback) && (
          <button
            onClick={() => onRollback?.(task.taskId)}
            disabled={busy}
            style={{ padding: "5px 12px", borderRadius: 6, border: "1px solid rgba(255,107,107,0.45)", background: "rgba(255,107,107,0.14)", color: "#FF6B6B", fontSize: "0.72rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
          >
            {canRollback ? "UNDO / ROLLBACK" : "DISCARD WORKTREE"}
          </button>
        )}
      </div>
    </div>
  );
}
