import { useEffect, useRef, useState } from "react";

export default function EngineeringChat({
  activeTask,
  tasks = [],
  busy,
  onSelectTask,
  onStartNewTask,
  onSendFollowup,
}) {
  const [input, setInput] = useState("");
  const endRef = useRef(null);
  const messages = activeTask?.messages || [];

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, activeTask?.taskId]);

  const handleSubmit = (e, forceNew = false) => {
    e?.preventDefault?.();
    const txt = input.trim();
    if (!txt || busy) return;
    setInput("");

    // Route follow-up status/diff/undo queries directly to the active task thread
    const isTaskFollowup =
      !forceNew &&
      activeTask &&
      /^(avi|abhi)\s+kya\s+(kaam|hua|update|status)|what\s+did\s+you\s+change|show\s+diff|undo\s+(your\s+)?(last\s+)?changes|why\s+did\s+(the\s+)?test/i.test(txt);

    if (isTaskFollowup) onSendFollowup?.(activeTask.taskId, txt);
    else onStartNewTask?.(txt);
  };

  return (
    <div style={{ background: "rgba(7,11,22,0.94)", border: "1px solid rgba(56,189,248,0.28)", borderRadius: 9, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <strong style={{ color: "#38bdf8", fontSize: "0.78rem" }}>
          ENGINEERING CONVERSATION {activeTask ? `· ${activeTask.taskId}` : ""}
        </strong>
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {tasks.slice(0, 5).map((t) => (
            <button
              key={t.taskId}
              onClick={() => onSelectTask?.(t.taskId)}
              style={{
                padding: "1px 7px", borderRadius: 4, fontSize: "0.65rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
                border: `1px solid ${activeTask?.taskId === t.taskId ? "#38bdf8" : "rgba(255,255,255,0.12)"}`,
                background: activeTask?.taskId === t.taskId ? "rgba(56,189,248,0.18)" : "transparent",
                color: activeTask?.taskId === t.taskId ? "#7dd3fc" : "#94a3b8",
              }}
            >
              {t.taskId} ({t.status.slice(0, 4)})
            </button>
          ))}
        </div>
      </div>

      <div style={{ height: 260, overflowY: "auto", display: "flex", flexDirection: "column", gap: 7, padding: "4px 2px" }}>
        {messages.length ? messages.map((m) => {
          const isUser = m.sender === "USER";
          const isLead = m.agentId === "LEAD_ENGINEER";
          const borderCol = isUser ? "rgba(254,202,87,0.35)" : isLead ? "rgba(56,189,248,0.35)" : "rgba(52,211,153,0.35)";
          const bgCol = isUser ? "rgba(254,202,87,0.10)" : isLead ? "rgba(56,189,248,0.10)" : "rgba(52,211,153,0.10)";
          const roleLabel = isUser ? "YOU" : isLead ? "AGENT A · LEAD ENGINEER" : "AGENT B · SENIOR DEVELOPER";
          const roleCol = isUser ? "#FECA57" : isLead ? "#38bdf8" : "#34d399";
          return (
            <div
              key={m.id}
              style={{
                alignSelf: isUser ? "flex-end" : "flex-start",
                maxWidth: "93%",
                background: bgCol,
                border: `1px solid ${borderCol}`,
                borderRadius: 8,
                padding: "7px 9px",
                fontSize: "0.73rem",
                color: "#f1f5f9",
                lineHeight: 1.42,
                whiteSpace: "pre-wrap",
              }}
            >
              <div style={{ fontSize: "0.64rem", fontWeight: 900, color: roleCol, marginBottom: 2 }}>{roleLabel}</div>
              <div>{m.text}</div>
              <div style={{ fontSize: "0.6rem", color: "#94a3b8", marginTop: 3 }}>
                {new Date(m.timestamp).toLocaleTimeString("en-IN", { hour12: false })}
              </div>
            </div>
          );
        }) : (
          <div style={{ color: "#94a3b8", fontSize: "0.73rem", textAlign: "center", padding: "36px 14px" }}>
            Give Agent A (Lead Engineer) &amp; Agent B (Developer) any repository task in Hinglish or English — e.g. bug investigation, code fix, feature request, diff inspection, or test failure analysis.
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={(e) => handleSubmit(e, false)} style={{ display: "flex", gap: 6 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Instruct Agent A & B (Hinglish/English) — or ask update / diff / undo..."
          style={{
            flex: 1, minWidth: 0, padding: "7px 9px", borderRadius: 6,
            border: "1px solid rgba(56,189,248,0.35)", background: "rgba(3,7,18,0.96)",
            color: "#f8fafc", fontSize: "0.74rem", fontFamily: "inherit", outline: "none",
          }}
        />
        {activeTask && (
          <button
            type="button"
            disabled={busy || !input.trim()}
            onClick={() => handleSubmit(null, true)}
            title="Start a brand-new isolated task"
            style={{ padding: "7px 10px", borderRadius: 6, border: "1px solid rgba(56,189,248,0.45)", background: "rgba(56,189,248,0.14)", color: "#7dd3fc", fontSize: "0.7rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
          >
            NEW TASK
          </button>
        )}
        <button
          type="submit"
          disabled={busy || !input.trim()}
          style={{ padding: "7px 14px", borderRadius: 6, border: "none", background: busy ? "rgba(56,189,248,0.35)" : "#38bdf8", color: "#060913", fontSize: "0.73rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
        >
          {busy ? "..." : "RUN"}
        </button>
      </form>
    </div>
  );
}
