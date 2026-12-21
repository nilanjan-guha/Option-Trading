export default function TaskTimeline({ task, events = [] }) {
  const steps = task?.steps || [];

  return (
    <div style={{ background: "rgba(7,11,22,0.94)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: 9, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong style={{ color: "#7dd3fc", fontSize: "0.78rem" }}>TASK ACTIVITY & REAL-TIME SSE EVENTS</strong>
        <span style={{ color: "#94a3b8", fontSize: "0.68rem" }}>
          {steps.filter((s) => s.status === "COMPLETED" || s.status === "RECOVERED").length}/{steps.length} steps · {(task?.filesInspected || []).length} files read
        </span>
      </div>

      {/* Dynamic Execution Plan Steps */}
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {steps.length ? steps.map((st) => {
          const stCol = st.status === "COMPLETED" || st.status === "RECOVERED"
            ? "#00D68F"
            : st.status === "RUNNING" || st.status === "RETRYING"
              ? "#FECA57"
              : st.status === "FAILED" || st.status === "BLOCKED"
                ? "#FF6B6B"
                : "#64748b";
          return (
            <div key={st.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "4px 7px", borderRadius: 6, background: "rgba(255,255,255,0.03)", borderLeft: `3px solid ${stCol}`, fontSize: "0.71rem" }}>
              <span style={{ color: "#e2e8f0" }}>
                <strong style={{ color: st.owner === "LEAD_ENGINEER" ? "#38bdf8" : "#34d399", marginRight: 6 }}>[{st.owner === "LEAD_ENGINEER" ? "AGENT A" : "AGENT B"}]</strong>
                {st.name}
              </span>
              <span style={{ color: stCol, fontWeight: 900, fontSize: "0.66rem" }}>
                {st.status}{st.ms ? ` · ${st.ms}ms` : ""}
              </span>
            </div>
          );
        }) : (
          <div style={{ color: "#64748b", fontSize: "0.72rem", padding: "10px 0" }}>Submit an engineering request to view Agent A &amp; Agent B&apos;s dynamic plan.</div>
        )}
      </div>

      {/* Live SSE Event Feed */}
      <div style={{ maxHeight: 165, overflowY: "auto", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 6, display: "flex", flexDirection: "column", gap: 3, fontSize: "0.69rem" }}>
        {events.length ? events.slice(-25).reverse().map((ev) => (
          <div key={ev.id} style={{ color: ev.status === "FAILED" || ev.status === "BLOCKED" ? "#FCA5A5" : "#cbd5e1", lineHeight: 1.35 }}>
            <span style={{ color: "#64748b" }}>[{new Date(ev.timestamp).toLocaleTimeString("en-IN", { hour12: false })}]</span>{" "}
            <strong style={{ color: ev.agentId === "LEAD_ENGINEER" ? "#38bdf8" : ev.agentId === "DEVELOPER" ? "#34d399" : "#FECA57" }}>{ev.agentId}</strong>{" "}
            <span>{ev.event}</span> · {ev.message}
            {ev.file && <span style={{ color: "#7dd3fc" }}> ({ev.file})</span>}
          </div>
        )) : (
          <div style={{ color: "#64748b" }}>Waiting for SSE task stream events...</div>
        )}
      </div>
    </div>
  );
}
