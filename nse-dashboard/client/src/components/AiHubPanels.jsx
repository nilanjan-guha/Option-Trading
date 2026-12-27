/**
 * Clean, Modern, Human-Readable AI Hub Panel Suite
 * (`client/src/components/AiHubPanels.jsx`)
 *
 * Uses proper employee names & roles (zero cryptic uppercase IDs), accessible
 * high-contrast cards, tabular numbers, and zero <input>/<form> elements.
 */

import { safeHttpUrl } from "../engineering/authClient.js";

const STATUS_BADGE = {
  IDLE: "#64748b",
  PENDING: "#94a3b8",
  RESEARCHING: "#60a5fa",
  ANALYZING: "#38bdf8",
  CODING: "#10b981",
  BACKTESTING: "#a78bfa",
  REVIEWING: "#facc15",
  PAUSING: "#fbbf24",
  PAUSED: "#f59e0b",
  BLOCKED: "#fb7185",
  COMPLETED: "#2dd4bf",
  CANCELLED: "#ef4444",
};

const MSG_META = {
  REQUEST: { label: "ASK", color: "#38bdf8" },
  RESPONSE: { label: "REPLY", color: "#34d399" },
  QUESTION: { label: "QUESTION", color: "#facc15" },
  FINDING: { label: "UPDATE", color: "#7dd3fc" },
  REVIEW: { label: "REVIEW", color: "#c084fc" },
  DISAGREEMENT: { label: "ALERT", color: "#fb7185" },
  TASK_HANDOFF: { label: "HANDOFF", color: "#f59e0b" },
  PROBLEM: { label: "PROBLEM", color: "#fb7185" },
  "WEB+RAG": { label: "SEARCH+FIX", color: "#f472b6" },
  RAG_REPLY: { label: "CODE RAG", color: "#38bdf8" },
  APPROVED: { label: "APPROVED", color: "#2dd4bf" },
  PATCHED: { label: "PATCHED", color: "#10b981" },
  "PATCH+RESTART": { label: "FIXED+REBOOT", color: "#00D68F" },
  HEALTH_CHECK: { label: "HEALTH", color: "#34d399" },
};

const OPS_PERSONAS = {
  SENTINEL: { name: "Sentinel", title: "Live Watchdog", color: "#0284c7" },
  SOLVER: { name: "Solver", title: "RAG Fix Engineer", color: "#059669" },
  LEAD_ENGINEER: { name: "Blueprint", title: "Software Architect", color: "#1e3a8a" },
  DEVELOPER: { name: "Builder", title: "Backend Developer", color: "#047857" },
  BROADCAST: { name: "All Team", title: "20 Agents", color: "#475569" },
};

function resolveAgentPersona(idOrRole, agents = []) {
  if (!idOrRole) return { name: "System", title: "HQ", color: "#475569" };
  if (idOrRole === "BROADCAST") return OPS_PERSONAS.BROADCAST;
  const found = agents.find((a) => a.id === idOrRole || a.name?.toUpperCase() === String(idOrRole).toUpperCase());
  if (found) return { name: found.name, title: found.title || found.department, color: found.coatColor || "#0284c7", accent: found.accentColor || "#38bdf8" };
  return OPS_PERSONAS[idOrRole] || { name: idOrRole, title: "AI Staff", color: "#334155" };
}

function initialsOf(name = "") {
  const parts = String(name).trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return String(name || "AI").slice(0, 2).toUpperCase();
}

function formatTimeShort(tsVal) {
  if (!tsVal) return "";
  if (/^\d{2}:\d{2}:\d{2}$/.test(String(tsVal))) return tsVal;
  const ms = typeof tsVal === "number" ? tsVal : Date.parse(tsVal);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false });
}

export function OfficeChatFeed({
  teamMessages = [],
  opsMessages = [],
  taskMessages = [],
  agents = [],
  huddle = null,
  dialogue = null,
  feedFilter = "ALL",
  setFeedFilter,
  onRunHuddle,
  onToggleHuddle,
  onNextOpsTurn,
  onApplyPatch,
  busy = false,
  patchBusyId = null,
  feedRef,
  onScroll,
  showScrollDown = false,
  unreadCount = 0,
  onScrollBottom,
}) {
  const merged = [
    ...teamMessages.map((m) => ({
      id: m.messageId,
      kind: "TEAM",
      sortTs: Date.parse(m.ts || "") || 0,
      time: formatTimeShort(m.ts),
      from: resolveAgentPersona(m.senderRoleId, agents),
      to: resolveAgentPersona(m.recipientRoleId, agents),
      badge: m.messageType || "UPDATE",
      text: m.content,
      refs: m.evidenceRefs || [],
      provider: m.providerUsed,
    })),
    ...opsMessages.map((m) => ({
      id: m.id,
      kind: "OPS",
      sortTs: m.tsMs || 0,
      time: formatTimeShort(m.tsIst || m.tsMs),
      from: resolveAgentPersona(m.sender, agents),
      to: resolveAgentPersona(m.to, agents),
      badge: m.stage || "UPDATE",
      text: m.text,
      refs: m.codeRefs || [],
      searchResults: m.searchResults || [],
      searchQuery: m.searchQuery,
      patch: m.patch,
      provider: m.provider,
    })),
    ...taskMessages
      .filter((m) => m.sender !== "USER")
      .map((m) => ({
        id: m.id,
        kind: "ENG",
        sortTs: Date.parse(m.timestamp || "") || 0,
        time: formatTimeShort(m.timestamp),
        from: resolveAgentPersona(m.agentId || m.sender, agents),
        to: resolveAgentPersona(m.agentId === "LEAD_ENGINEER" ? "DEVELOPER" : "LEAD_ENGINEER", agents),
        badge: "TASK",
        text: m.text,
        refs: [],
      })),
  ]
    .filter((m) => feedFilter === "ALL" || m.kind === feedFilter)
    .sort((a, b) => a.sortTs - b.sortTs)
    .slice(-70);

  return (
    <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <strong style={{ fontSize: "0.96rem", color: "#f8fafc" }}>Office Chat (Live Hinglish)</strong>
            <span className="hub-pill" style={{ background: huddle?.busy || dialogue?.busy ? "rgba(56,189,248,0.18)" : "rgba(16,185,129,0.16)", color: huddle?.busy || dialogue?.busy ? "#7dd3fc" : "#34d399" }}>
              {huddle?.busy ? "Team Talking..." : dialogue?.busy ? "Checking Fix..." : "Live Sync"}
            </span>
          </div>
          <div style={{ fontSize: "0.73rem", color: "#94a3b8", marginTop: 2 }}>
            Real telemetry updates, trade loss debates, web search &amp; self-fix handoffs
          </div>
        </div>

        <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
          <button type="button" className="hub-btn hub-btn-primary" disabled={busy || huddle?.busy} onClick={onRunHuddle}>
            {huddle?.busy ? "Syncing..." : "Run Huddle"}
          </button>
          <button type="button" className="hub-btn" disabled={busy || dialogue?.busy} onClick={onNextOpsTurn}>
            Check Fix
          </button>
          <button type="button" className="hub-btn" onClick={onToggleHuddle} style={{ color: huddle?.enabled !== false ? "#34d399" : "#fb7185" }}>
            Auto: {huddle?.enabled !== false ? "ON" : "OFF"}
          </button>
        </div>
      </div>

      <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
        {[
          { k: "ALL", l: `All (${teamMessages.length + opsMessages.length + taskMessages.length})` },
          { k: "TEAM", l: `Team Huddle (${teamMessages.length})` },
          { k: "OPS", l: `Auto-Fix Ops (${opsMessages.length})` },
          { k: "ENG", l: `Code Worktree (${taskMessages.filter((x) => x.sender !== "USER").length})` },
        ].map((fk) => (
          <button
            key={fk.k}
            type="button"
            className="hub-btn"
            onClick={() => setFeedFilter?.(fk.k)}
            style={{
              padding: "4px 9px",
              fontSize: "0.71rem",
              borderColor: feedFilter === fk.k ? "#38bdf8" : undefined,
              color: feedFilter === fk.k ? "#7dd3fc" : "#94a3b8",
              background: feedFilter === fk.k ? "rgba(56,189,248,0.14)" : undefined,
            }}
          >
            {fk.l}
          </button>
        ))}
      </div>

      <div style={{ position: "relative" }}>
        <div
          ref={feedRef}
          onScroll={onScroll}
          className="hub-scroll"
          style={{ maxHeight: 500, minHeight: 340, display: "flex", flexDirection: "column", gap: 8, paddingInlineEnd: 4 }}
        >
          {merged.length ? merged.map((m) => {
            const meta = MSG_META[m.badge] || { label: String(m.badge || "NOTE").slice(0, 14), color: "#94a3b8" };
            return (
              <article key={m.id} className="hub-chat-item">
                <div className="hub-avatar" style={{ background: m.from.color }}>
                  {initialsOf(m.from.name)}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 4 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: "0.82rem", color: "#f8fafc" }}>{m.from.name}</strong>
                      <span style={{ fontSize: "0.7rem", color: "#94a3b8" }}>({m.from.title})</span>
                      <span style={{ fontSize: "0.72rem", color: "#64748b" }}>→ {m.to.name}</span>
                    </div>
                    <span className="hub-pill" style={{ background: `${meta.color}20`, color: meta.color, fontSize: "0.65rem" }}>
                      {meta.label}
                    </span>
                  </div>

                  <p style={{ margin: 0, fontSize: "0.83rem", lineHeight: 1.5, color: "#e2e8f0", whiteSpace: "pre-wrap" }}>
                    {m.text}
                  </p>

                  {Array.isArray(m.searchResults) && m.searchResults.length > 0 && (
                    <div style={{ marginTop: 6, padding: "6px 8px", borderRadius: 7, background: "rgba(244,114,182,0.08)", border: "1px solid rgba(244,114,182,0.28)", fontSize: "0.72rem" }}>
                      <div style={{ color: "#f472b6", fontWeight: 800, marginBottom: 2 }}>
                        Web Research{m.searchQuery ? `: "${m.searchQuery}"` : ""}
                      </div>
                      {m.searchResults.slice(0, 3).map((sr, i) => {
                        const safeUrl = safeHttpUrl(sr?.url);
                        return (
                          <div key={i}>
                            {safeUrl ? (
                              <a href={safeUrl} target="_blank" rel="noopener noreferrer" style={{ color: "#7dd3fc" }}>{sr.title || sr.url}</a>
                            ) : (
                              <span style={{ color: "#94a3b8" }}>{sr.title || sr.url}</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {m.patch && (
                    <div style={{ marginTop: 6, padding: "6px 9px", borderRadius: 7, background: "rgba(2,6,23,0.7)", border: "1px solid rgba(56,189,248,0.35)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span className="hub-num" style={{ fontSize: "0.72rem", color: m.patch.status === "APPLIED_VERIFIED" ? "#34d399" : "#7dd3fc", fontWeight: 800 }}>
                        {m.patch.targetFile} · {m.patch.status}
                      </span>
                      {(m.patch.status === "PROPOSED" || m.patch.status === "NEEDS_APPROVAL") && onApplyPatch && (
                        <button type="button" className="hub-btn hub-btn-primary" disabled={patchBusyId === m.patch.id} onClick={() => onApplyPatch(m.patch.id)} style={{ padding: "3px 9px", fontSize: "0.68rem" }}>
                          Apply Fix
                        </button>
                      )}
                    </div>
                  )}

                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", fontSize: "0.67rem", color: "#64748b", marginTop: 5 }}>
                    <span className="hub-num">{m.time}{m.provider ? ` · ${m.provider}` : ""}</span>
                    {m.refs?.length > 0 && <span style={{ color: "#7dd3fc" }}>{m.refs.slice(0, 2).join(" · ")}</span>}
                  </div>
                </div>
              </article>
            );
          }) : (
            <div style={{ textAlign: "center", padding: "48px 14px", color: "#94a3b8", fontSize: "0.84rem" }}>
              Office standup ready hai — click <strong>Run Huddle</strong> ya automatic cycle ka wait karo.
            </div>
          )}
        </div>

        {showScrollDown && (
          <button type="button" className="hub-btn" onClick={onScrollBottom} style={{ position: "absolute", bottom: 8, left: "50%", transform: "translateX(-50%)", background: "rgba(4,9,20,0.95)", borderColor: "#38bdf8", color: "#7dd3fc" }}>
            ↓ Latest messages{unreadCount > 0 ? ` (${unreadCount})` : ""}
          </button>
        )}
      </div>
    </div>
  );
}

export function GitSyncCard({ gitSync, onFetchGit, busy = false }) {
  const g = gitSync || {};
  return (
    <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div>
          <strong style={{ fontSize: "0.94rem", color: "#f8fafc" }}>Git Sync &amp; Branch Safety</strong>
          <div style={{ fontSize: "0.72rem", color: "#94a3b8" }}>
            Feature-branch worktrees keep <code>main</code> clean &amp; reversible
          </div>
        </div>
        <button type="button" className="hub-btn hub-btn-primary" disabled={busy} onClick={onFetchGit}>
          {busy ? "Fetching..." : "Fetch Origin"}
        </button>
      </div>

      {g.ok ? (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 8 }}>
            <div className="hub-card">
              <span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>Branch</span>
              <strong className="hub-num" style={{ fontSize: "0.78rem", color: "#38bdf8", wordBreak: "break-all" }}>{g.branch}</strong>
            </div>
            <div className="hub-card">
              <span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>HEAD / Sync</span>
              <strong className="hub-num" style={{ fontSize: "0.82rem", color: "#34d399" }}>{g.head} · ↑{g.ahead} ↓{g.behind}</strong>
            </div>
            <div className="hub-card">
              <span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>Modified Code</span>
              <strong className="hub-num" style={{ fontSize: "0.82rem", color: g.codeDirtyCount > 0 ? "#fde047" : "#34d399" }}>{g.codeDirtyCount} code / {g.dataDirtyCount} data</strong>
            </div>
            <div className="hub-card">
              <span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>Worktrees</span>
              <strong className="hub-num" style={{ fontSize: "0.82rem", color: "#c4b5fd" }}>{g.worktreeCount || 0} isolated</strong>
            </div>
          </div>
          {g.lastFetch?.summary && (
            <div style={{ fontSize: "0.73rem", color: g.lastFetch.ok === false ? "#fb7185" : "#94a3b8", padding: "6px 9px", borderRadius: 7, background: "rgba(2,6,23,0.65)" }}>
              Last fetch: {g.lastFetch.summary}
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: "0.7rem", fontWeight: 800, color: "#94a3b8" }}>Recent Commits</span>
            {(g.recentCommits || []).slice(0, 5).map((c) => (
              <div key={c.sha} style={{ display: "flex", gap: 8, fontSize: "0.73rem", padding: "4px 7px", borderRadius: 6, background: "rgba(15,23,42,0.6)" }}>
                <span className="hub-num" style={{ color: "#38bdf8", fontWeight: 800, flexShrink: 0 }}>{c.sha}</span>
                <span style={{ color: "#e2e8f0", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.message}</span>
                <span style={{ color: "#64748b", flexShrink: 0 }}>{c.when}</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div style={{ fontSize: "0.8rem", color: "#94a3b8" }}>Loading Git status...</div>
      )}
    </div>
  );
}

export function EndToEndSignalPanel({ signalBundle, onScanNow, busy = false, tradeBrief = null, briefBusy = false, onGenerateBrief = null }) {
  const best = signalBundle?.bestSignal || null;
  const all = signalBundle?.signals || [];
  const actionColor = (act = "") =>
    act.includes("BUY CE") ? "#00D68F"
    : act.includes("BUY PE") ? "#FF6B6B"
    : act.includes("WATCH") ? "#38bdf8"
    : "#FECA57";

  return (
    <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div>
          <strong style={{ fontSize: "1rem", color: "#f8fafc" }}>End-to-End Best Trade Signal</strong>
          <div style={{ fontSize: "0.74rem", color: "#94a3b8" }}>
            Fuses Global Markets + FII/DII + India VIX + Scanner Setup + Option Flow/OFI + Python ML + Loss Shield + 54-Strat &amp; Mistake Memory
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {onGenerateBrief && (
            <button type="button" className="hub-btn" disabled={briefBusy} onClick={onGenerateBrief} style={{ borderColor: "rgba(167,139,250,0.6)", color: "#ddd6fe", background: "rgba(109,40,217,0.18)" }}>
              {briefBusy ? "Briefing..." : "AI Deep Brief"}
            </button>
          )}
          <button type="button" className="hub-btn hub-btn-primary" disabled={busy} onClick={onScanNow}>
            {busy ? "Scanning Global..." : "Full E2E Scan"}
          </button>
        </div>
      </div>

      {best ? (
        <div style={{ padding: 14, borderRadius: 12, background: "linear-gradient(135deg, rgba(15,23,42,0.95), rgba(7,16,32,0.95))", border: `1px solid ${actionColor(best.action)}55`, display: "flex", flexDirection: "column", gap: 11 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span style={{ padding: "5px 14px", borderRadius: 8, fontSize: "0.95rem", fontWeight: 900, background: `${actionColor(best.action)}22`, color: actionColor(best.action), border: `1px solid ${actionColor(best.action)}66` }}>
                {best.action}
              </span>
              <div>
                <div style={{ fontSize: "1.02rem", fontWeight: 900, color: "#f8fafc" }}>{best.contract}</div>
                <div className="hub-num" style={{ fontSize: "0.74rem", color: "#94a3b8" }}>
                  {best.symbol} Spot: {best.spot ? `₹${best.spot.toLocaleString("en-IN")}` : "--"} · Regime: {best.regime} · Window: {best.timeWindow}
                </div>
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: "0.68rem", color: "#94a3b8", fontWeight: 800 }}>CONVICTION</div>
              <div className="hub-num" style={{ fontSize: "1.35rem", fontWeight: 900, color: best.conviction >= 65 ? "#00D68F" : best.conviction >= 45 ? "#38bdf8" : "#FECA57" }}>
                {best.conviction}%
              </div>
            </div>
          </div>

          <div style={{ fontSize: "0.84rem", color: "#e2e8f0", lineHeight: 1.5, background: "rgba(2,6,23,0.55)", padding: "8px 11px", borderRadius: 8 }}>
            {best.reasonHinglish}
          </div>

          {(best.matchedStrategy || (best.matchedMistakeGuards || []).length > 0) && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {best.matchedStrategy && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "6px 10px", borderRadius: 8, background: best.matchedStrategy.conflict ? "rgba(251,113,133,0.1)" : "rgba(56,189,248,0.1)", border: `1px solid ${best.matchedStrategy.conflict ? "rgba(251,113,133,0.4)" : "rgba(56,189,248,0.35)"}`, fontSize: "0.75rem" }}>
                  <span className="hub-pill" style={{ background: best.matchedStrategy.conflict ? "rgba(251,113,133,0.22)" : "rgba(56,189,248,0.2)", color: best.matchedStrategy.conflict ? "#fda4af" : "#7dd3fc", fontSize: "0.65rem" }}>
                    54-STRAT {best.matchedStrategy.conflict ? "CONFLICT" : best.matchedStrategy.aligned ? "ALIGNED" : "MATCH"}
                  </span>
                  <strong style={{ color: "#f8fafc" }}>{best.matchedStrategy.name}</strong>
                  <span className="hub-num" style={{ color: "#94a3b8" }}>
                    {best.matchedStrategy.side}{best.matchedStrategy.historicalPf != null ? ` · PF ${best.matchedStrategy.historicalPf}` : ""}{best.matchedStrategy.validated ? " · Blind-Validated" : ""}
                  </span>
                </div>
              )}
              {(best.matchedMistakeGuards || []).length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "7px 10px", borderRadius: 8, background: "rgba(245,158,11,0.09)", border: "1px solid rgba(245,158,11,0.35)", fontSize: "0.73rem" }}>
                  <strong style={{ color: "#fde68a", fontSize: "0.69rem" }}>ACTIVE MISTAKE-GUARD WARNINGS ({best.matchedMistakeGuards.length})</strong>
                  {best.matchedMistakeGuards.slice(0, 2).map((g, idx) => (
                    <div key={g.id || idx} style={{ color: "#fef3c7", lineHeight: 1.4 }}>
                      <span style={{ color: g.severity === "HIGH" ? "#fb7185" : "#fbbf24", fontWeight: 800 }}>[{g.severity}]</span> {g.text}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tradeBrief?.narrative && (
            <div style={{ padding: "10px 12px", borderRadius: 9, background: "linear-gradient(135deg, rgba(76,29,149,0.22), rgba(15,23,42,0.88))", border: "1px solid rgba(167,139,250,0.45)", display: "flex", flexDirection: "column", gap: 5 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <strong style={{ fontSize: "0.76rem", color: "#ddd6fe" }}>Live AI Trade Thesis &amp; Invalidation</strong>
                <span className="hub-pill" style={{ background: "rgba(167,139,250,0.18)", color: "#e9d5ff", fontSize: "0.63rem" }}>
                  {tradeBrief.providerUsed || (tradeBrief.synthesizedByLlm ? "LLM" : "Rule")} · Advisory / Paper Only
                </span>
              </div>
              <p style={{ margin: 0, fontSize: "0.8rem", lineHeight: 1.5, color: "#f1f5f9", whiteSpace: "pre-wrap" }}>
                {tradeBrief.narrative}
              </p>
              {tradeBrief.structuredPlan?.invalidation && (
                <div style={{ fontSize: "0.72rem", color: "#fda4af" }}>
                  <strong>Invalidation:</strong> {tradeBrief.structuredPlan.invalidation}
                </div>
              )}
              {tradeBrief.devilsAdvocate && (
                <div style={{ marginTop: 4, padding: "6px 9px", borderRadius: 7, background: "rgba(127,29,29,0.18)", border: "1px solid rgba(251,113,133,0.38)", fontSize: "0.72rem", display: "flex", flexDirection: "column", gap: 3 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <strong style={{ color: "#fda4af" }}>Devil&apos;s Advocate (Risk Officer)</strong>
                    <span className="hub-pill" style={{ background: tradeBrief.devilsAdvocate.riskLevel === "HIGH" ? "rgba(251,113,133,0.25)" : "rgba(250,204,21,0.18)", color: tradeBrief.devilsAdvocate.riskLevel === "HIGH" ? "#fda4af" : "#fde68a", fontSize: "0.6rem" }}>
                      {tradeBrief.devilsAdvocate.riskLevel} RISK
                    </span>
                  </div>
                  {(tradeBrief.devilsAdvocate.counterReasons || []).slice(0, 3).map((r, i) => (
                    <div key={i} style={{ color: "#fecdd3", lineHeight: 1.35 }}>• {r}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))", gap: 8 }}>
            <div className="hub-card"><span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>Entry Zone</span><strong className="hub-num" style={{ color: "#38bdf8" }}>{best.entryLow ? `₹${best.entryLow}–₹${best.entryHigh}` : "Wait Trigger"}</strong></div>
            <div className="hub-card"><span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>Stop Loss</span><strong className="hub-num" style={{ color: "#fb7185" }}>{best.stopLoss ? `₹${best.stopLoss}` : "15% Max Cap"}</strong></div>
            <div className="hub-card"><span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>Target 1 / 2</span><strong className="hub-num" style={{ color: "#34d399" }}>{best.target1 ? `₹${best.target1} / ₹${best.target2}` : "--"}</strong></div>
            <div className="hub-card"><span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>Lot &amp; Risk</span><strong className="hub-num" style={{ color: "#fde047" }}>{best.lotSize} qty{best.maxRiskRs ? ` · ₹${best.maxRiskRs}` : ""}</strong></div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 7 }}>
            {(best.pillars || []).map((pl) => {
              const pCol = pl.status === "BULL" || pl.status === "OK" ? "#34d399" : pl.status === "BEAR" || pl.status === "WARN" ? "#fb7185" : "#94a3b8";
              return (
                <div key={pl.name} style={{ padding: "7px 9px", borderRadius: 8, background: "rgba(2,6,23,0.55)", border: `1px solid ${pCol}35` }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", fontWeight: 800 }}>
                    <span style={{ color: "#e2e8f0" }}>{pl.name}</span>
                    <span style={{ color: pCol }}>{pl.status}</span>
                  </div>
                  <div style={{ fontSize: "0.69rem", color: "#94a3b8", marginTop: 2 }}>{pl.detail}</div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div style={{ padding: 24, textAlign: "center", color: "#94a3b8" }}>Loading live end-to-end signal...</div>
      )}

      {/* All 3 Indices Comparison Strip */}
      <div className="hub-card-grid">
        {all.map((s) => (
          <div key={s.symbol} className="hub-card-wrap">
            <article className="hub-card" style={{ borderColor: s.weakBucketWarning ? "rgba(251,113,133,0.45)" : undefined }}>
              <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: "0.9rem", color: "#f8fafc" }}>{s.symbol}</strong>
                <span className="hub-pill" style={{ background: `${actionColor(s.action)}22`, color: actionColor(s.action) }}>{s.action}</span>
              </header>
              <div className="hub-num" style={{ fontSize: "0.75rem", color: "#cbd5e1" }}>
                {s.contract} · {s.regime} · Conv {s.conviction}%
              </div>
              {s.weakBucketWarning && (
                <div style={{ fontSize: "0.69rem", color: "#fda4af", fontWeight: 700 }}>
                  ⚠ 2Y Vault ₹{s.weakBucketWarning.vaultNetPnl} ({s.weakBucketWarning.bucket})
                </div>
              )}
            </article>
          </div>
        ))}
      </div>
    </div>
  );
}

export function GlobalMarketsPanel({ globalScan }) {
  const gs = globalScan || {};
  const list = Array.isArray(gs.instruments) ? gs.instruments : [];
  const groups = ["INDIA", "US", "EUROPE", "ASIA", "COMMODITY", "FX_RATES", "RISK", "GLOBAL", "US_FUT", "US_CASH", "INDIA_FUT", "OIL", "FX", "VOL", "RATES"];
  const grouped = {};
  for (const it of list) {
    const k = it.group || "GLOBAL";
    if (!grouped[k]) grouped[k] = [];
    grouped[k].push(it);
  }
  const activeGroups = groups.filter((g) => grouped[g]?.length).concat(Object.keys(grouped).filter((g) => !groups.includes(g)));
  const score = Number(gs.globalScore ?? 0);
  const sCol = score >= 18 ? "#00D68F" : score <= -18 ? "#FF6B6B" : "#FECA57";

  return (
    <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div>
          <strong style={{ fontSize: "0.98rem", color: "#f8fafc" }}>Global Market Pulse ({gs.liveCount || 0}/{gs.totalTickers || list.length} Live)</strong>
          <div style={{ fontSize: "0.73rem", color: "#94a3b8" }}>{gs.summaryHinglish || "Global cues ready"}</div>
        </div>
        <span className="hub-pill hub-num" style={{ background: `${sCol}20`, color: sCol, fontSize: "0.82rem", padding: "5px 12px" }}>
          {gs.regime || "MIXED"} · {score >= 0 ? "+" : ""}{score}/100 ({gs.engine || "feed"})
        </span>
      </div>

      {activeGroups.length ? activeGroups.map((gName) => (
        <div key={gName} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: "0.7rem", fontWeight: 900, color: "#7dd3fc", letterSpacing: "0.06em" }}>{gName.replace(/_/g, " ")}</span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 7 }}>
            {grouped[gName].map((it) => {
              const col = it.indiaImpact === "BULL" ? "#34d399" : it.indiaImpact === "BEAR" ? "#fb7185" : "#94a3b8";
              return (
                <div key={`${gName}-${it.key}`} style={{ padding: "8px 10px", borderRadius: 9, background: "rgba(15,23,42,0.72)", border: `1px solid ${col}33` }}>
                  <div style={{ fontSize: "0.73rem", fontWeight: 800, color: "#e2e8f0" }}>{it.label}</div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 3 }}>
                    <span className="hub-num" style={{ fontSize: "0.8rem", fontWeight: 900, color: "#f8fafc" }}>{it.price != null ? it.price.toLocaleString("en-IN") : "--"}</span>
                    <span className="hub-num" style={{ fontSize: "0.73rem", fontWeight: 900, color: Number(it.chgPct) >= 0 ? "#34d399" : "#fb7185" }}>
                      {Number(it.chgPct) >= 0 ? "+" : ""}{Number(it.chgPct || 0).toFixed(2)}%
                    </span>
                  </div>
                  <div style={{ fontSize: "0.64rem", color: col, marginTop: 2, fontWeight: 700 }}>
                    India cue: {it.indiaImpact || "FLAT"}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )) : (
        <div style={{ textAlign: "center", padding: 24, color: "#94a3b8", fontSize: "0.82rem" }}>
          Click <strong>Full E2E Scan</strong> to pull live 22+ global indices, FX, commodities &amp; VIX.
        </div>
      )}
    </div>
  );
}

export function TeamRosterPanel({ agents = [], controls = {}, budgets = {}, onAssignRoleJob, onControlRole, busy = false }) {
  const byDept = {};
  for (const ag of agents) {
    const d = ag.department || "Other";
    if (!byDept[d]) byDept[d] = [];
    byDept[d].push(ag);
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {Object.entries(byDept).map(([dept, list]) => (
        <div key={dept} className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <strong style={{ fontSize: "0.9rem", color: "#7dd3fc" }}>{dept} ({list.length})</strong>
          <div className="hub-card-grid">
            {list.map((ag) => {
              const st = ag.state?.status || "IDLE";
              const col = STATUS_BADGE[st] || "#64748b";
              const isPaused = controls?.globalPaused || controls?.emergencyStopped || controls?.pausedDepartments?.includes(dept) || controls?.pausedRoles?.includes(ag.id) || st === "PAUSED";
              const bud = budgets?.roles?.[ag.id];
              return (
                <div key={ag.id} className="hub-card-wrap">
                  <article className="hub-card">
                    <header style={{ display: "flex", alignItems: "center", gap: 9 }}>
                      <div className="hub-avatar" style={{ background: ag.coatColor || "#0369a1", border: `2px solid ${ag.accentColor || "#38bdf8"}` }}>
                        {initialsOf(ag.name)}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                          <strong style={{ fontSize: "0.86rem", color: "#f8fafc" }}>{ag.name}</strong>
                          {ag.canVetoCandidate && <span className="hub-pill" style={{ background: "rgba(251,113,133,0.18)", color: "#fda4af", fontSize: "0.6rem", padding: "1px 6px" }}>VETO</span>}
                        </div>
                        <div style={{ fontSize: "0.71rem", color: "#94a3b8" }}>{ag.title}</div>
                      </div>
                    </header>

                    <div style={{ fontSize: "0.74rem", color: "#cbd5e1", lineHeight: 1.4 }}>
                      {ag.responsibility || ag.objective}
                    </div>

                    <div style={{ fontSize: "0.69rem", color: "#94a3b8", padding: "6px 8px", borderRadius: 7, background: "rgba(2,6,23,0.6)" }}>
                      <div><strong style={{ color: col }}>{isPaused ? "PAUSED" : st}</strong> · {bud ? `${bud.usedCalls}/${bud.limitCalls} calls` : "Ready"}</div>
                      <div style={{ marginTop: 2, color: "#cbd5e1", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {ag.state?.lastAction || "Standing by"}
                      </div>
                    </div>

                    <footer style={{ display: "flex", gap: 5, marginTop: "auto" }}>
                      {onAssignRoleJob && (
                        <button type="button" className="hub-btn" disabled={busy} onClick={() => onAssignRoleJob(ag.id, `${ag.name} live check`)} style={{ flex: 1, fontSize: "0.69rem", padding: "4px 8px" }}>
                          Run Check
                        </button>
                      )}
                      {onControlRole && !isPaused && (
                        <button type="button" className="hub-btn" disabled={busy} onClick={() => onControlRole(ag.id, "pause")} style={{ fontSize: "0.69rem", padding: "4px 8px", color: "#fde68a" }}>
                          Pause
                        </button>
                      )}
                      {onControlRole && isPaused && (
                        <button type="button" className="hub-btn" disabled={busy} onClick={() => onControlRole(ag.id, "resume")} style={{ fontSize: "0.69rem", padding: "4px 8px", color: "#6ee7b7" }}>
                          Resume
                        </button>
                      )}
                    </footer>
                  </article>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function PlaybookCompactPanel({ learning, aiStatus, aiResearchBusy, triggerAiResearch, triggerVaultScan, toggleVaultAuto }) {
  const vm = learning?.vault?.manifest || learning?.learned?.vaultSummary || {};
  const vs = learning?.vault?.state || {};
  const ar = learning?.aiResearch || {};
  const tel = ar.telemetry || {};
  const pbVer = learning?.playbook?.version || learning?.learned?.playbookVersion || 1;
  const pbMap = learning?.playbook?.playbook || learning?.learned?.playbook || {};
  const leaderboard = learning?.playbook?.leaderboard || learning?.learned?.leaderboard || [];
  const providersList = Array.isArray(ar.router?.providers) ? ar.router.providers : [];
  const routerOk = ar.router?.ok ?? aiStatus?.routerOnline;
  const roi = learning?.state?.bestRoiPct ?? 0;

  return (
    <div className="hub-split">
      <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div>
            <strong style={{ fontSize: "0.94rem", color: "#f8fafc" }}>Playbook v{pbVer} &amp; 2Y Vault</strong>
            <div className="hub-num" style={{ fontSize: "0.72rem", color: "#94a3b8" }}>
              ROI {roi >= 0 ? `+${roi}%` : `${roi}%`} · {vm.vaultProgressPct ?? 0}% harvested · {(vm.totalHistBars || 0).toLocaleString("en-IN")} bars
            </div>
          </div>
          <div style={{ display: "flex", gap: 5 }}>
            {triggerVaultScan && <button type="button" className="hub-btn hub-btn-primary" onClick={triggerVaultScan}>Scan Vault</button>}
            {toggleVaultAuto && <button type="button" className="hub-btn" onClick={toggleVaultAuto}>Auto: {vs.autoEnabled !== false ? "ON" : "OFF"}</button>}
          </div>
        </div>

        {Object.keys(pbMap).length > 0 && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 7 }}>
            {Object.entries(pbMap).map(([sym, regs]) => (
              <div key={sym} style={{ background: "rgba(15,23,42,0.72)", borderRadius: 9, padding: 9, border: "1px solid rgba(255,255,255,0.08)" }}>
                <strong style={{ fontSize: "0.82rem", color: "#f8fafc" }}>{sym}</strong>
                {["TRENDING", "RANGE", "EXPIRY"].map((reg) => {
                  const r = regs?.[reg];
                  if (!r) return null;
                  const net = r.vaultStats?.netPnl ?? r.stats?.fullPnl ?? 0;
                  return (
                    <div key={reg} style={{ display: "flex", justifyContent: "space-between", fontSize: "0.71rem", padding: "3px 0", borderTop: "1px solid rgba(255,255,255,0.04)" }}>
                      <span style={{ color: "#94a3b8" }}>{reg}</span>
                      <span className="hub-num" style={{ fontWeight: 800, color: net >= 0 ? "#34d399" : "#fb7185" }}>
                        {net >= 0 ? "+" : "-"}₹{Math.abs(Math.round(net))}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {leaderboard.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: "0.7rem", fontWeight: 800, color: "#34d399" }}>Top Rankings</span>
            {leaderboard.slice(0, 4).map((row) => (
              <div key={`${row.rank}-${row.symbol}-${row.regime}`} style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", padding: "4px 8px", borderRadius: 6, background: "rgba(2,6,23,0.55)" }}>
                <span style={{ color: "#e2e8f0" }}>#{row.rank} {row.symbol} · {row.regime} ({row.grade})</span>
                <span className="hub-num" style={{ color: row.netPnl >= 0 ? "#34d399" : "#fb7185", fontWeight: 800 }}>
                  {row.winRate}% W · {row.netPnl >= 0 ? "+" : "-"}₹{Math.abs(Math.round(row.netPnl))}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div>
            <strong style={{ fontSize: "0.94rem", color: "#f8fafc" }}>AI Providers &amp; Free-First Router</strong>
            <div className="hub-num" style={{ fontSize: "0.72rem", color: routerOk ? "#34d399" : "#fb7185" }}>
              {routerOk ? "ONLINE" : "OFFLINE"} · {tel.successfulChatCalls || 0}/{tel.totalChatCalls || 0} calls · {(tel.totalTokensUsed || 0).toLocaleString("en-IN")} tokens
            </div>
          </div>
          {triggerAiResearch && (
            <button type="button" className="hub-btn hub-btn-primary" disabled={aiResearchBusy} onClick={triggerAiResearch}>
              {aiResearchBusy ? "Scanning..." : "Run AI Cycle"}
            </button>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {providersList.map((p) => {
            const st = tel.providerStats?.[p.name] || {};
            const col = !p.online ? "#fb7185" : (p.coolingSecondsLeft > 0 ? "#fde047" : "#34d399");
            return (
              <div key={p.name} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 10px", borderRadius: 8, background: "rgba(15,23,42,0.7)", fontSize: "0.76rem" }}>
                <strong style={{ color: "#f8fafc" }}>{p.label || p.name}</strong>
                <span className="hub-num" style={{ color: "#94a3b8" }}>{st.okCount || 0} calls · {(st.tokens || 0).toLocaleString("en-IN")}T</span>
                <span className="hub-pill" style={{ background: `${col}20`, color: col, fontSize: "0.66rem" }}>
                  {!p.online ? "OFF" : p.coolingSecondsLeft > 0 ? `CD ${Math.round(p.coolingSecondsLeft)}s` : "READY"}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
