import { RadialGauge } from "./HudWidgets.jsx";
import VirtualAgentWorld from "./VirtualAgentWorld.jsx";

export default function LabHudView({
  learning,
  aiStatus,
  selectedDate,
  setSelectedDate,
  aiResearchBusy,
  triggerVaultScan,
  toggleVaultAuto,
  triggerAiResearch,
}) {
  const vm = learning.vault?.manifest || learning.learned?.vaultSummary || {};
  const vs = learning.vault?.state || {};
  const ar = learning.aiResearch || {};
  const tel = ar.telemetry || {};
  const mem = ar.memory || {};
  const isResRunning = ar.state?.isResearching;

  const pbVer = learning.playbook?.version || learning.learned?.playbookVersion || 1;
  const pbMap = learning.playbook?.playbook || learning.learned?.playbook;
  const vaultPb = learning.playbook?.vaultPortfolioSummary || learning.learned?.vaultPortfolioSummary;
  const totals = learning.learned?.totals;
  const roi = learning.state?.bestRoiPct ?? 0;
  const vRound = vm.vaultRound || 1;
  const vPct = Number(vm.vaultProgressPct ?? 0);
  const sPct = Number(vm.strategyScanPct ?? 0);
  const done = vm.completedUnits ?? 0;
  const tot = vm.totalUnits ?? 0;
  const routerOk = ar.router?.ok ?? aiStatus?.routerOnline;
  const providersList = Array.isArray(ar.router?.providers) ? ar.router.providers : [];
  const totalTokAll = Math.max(
    1,
    tel.totalTokensUsed || providersList.reduce((s, x) => s + (tel.providerStats?.[x.name]?.tokens || 0), 0)
  );
  const leaderboard = learning.playbook?.leaderboard || learning.learned?.leaderboard || [];
  const dailyPnl = learning.learned?.dailyPnl || [];

  const fmtCd = (sec) => {
    const s = Math.max(0, Math.round(sec || 0));
    if (s >= 60) return `${Math.floor(s / 60)}m`;
    return `${s}s`;
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {/* 1. Compact Header Row: Vault + KPIs LEFT | Minimal AI Usage RIGHT */}
      <div className="hud-split-2">
        {/* LEFT: Vault Progress & Core Results */}
        <div className="hud-box" style={{ padding: 14, fontFamily: "monospace", display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <RadialGauge pct={sPct} valueText={`R#${vRound}`} label="VAULT" color="#48DBFB" size={56} />
              <div>
                <div style={{ fontSize: "1rem", fontWeight: 900, color: "#48DBFB" }}>
                  PLAYBOOK v{pbVer} · #{learning.state?.iteration || 0}
                </div>
                <div style={{ fontSize: "0.78rem", color: "#94a3b8", fontWeight: 700, marginTop: 2 }}>
                  {vs.phase || vm.etaText || "READY"} · {(vm.totalHistBars || vm.totalHistCandles || 0).toLocaleString("en-IN")} BARS
                </div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={triggerVaultScan} style={{ padding: "6px 12px", borderRadius: 7, border: "none", background: "#00D68F", color: "#060913", fontWeight: 900, fontSize: "0.8rem", cursor: "pointer" }}>
                SCAN
              </button>
              <button onClick={toggleVaultAuto} style={{ padding: "6px 12px", borderRadius: 7, border: "1px solid rgba(255,255,255,0.18)", background: vs.autoEnabled !== false ? "rgba(108,92,231,0.24)" : "rgba(255,107,107,0.2)", color: vs.autoEnabled !== false ? "#c4b5fd" : "#FF6B6B", fontWeight: 900, fontSize: "0.8rem", cursor: "pointer" }}>
                AUTO:{vs.autoEnabled !== false ? "ON" : "OFF"}
              </button>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", fontWeight: 800, marginBottom: 4 }}>
                <span style={{ color: "#94a3b8" }}>DATA {done}/{tot || "--"}</span>
                <span style={{ color: "#00D68F" }}>{vPct}%</span>
              </div>
              <div style={{ height: 6, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                <div style={{ width: `${Math.min(100, vPct)}%`, height: "100%", background: "#00D68F" }} />
              </div>
            </div>
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", fontWeight: 800, marginBottom: 4 }}>
                <span style={{ color: "#94a3b8" }}>R#{vRound} {vm.strategyScanUnits ?? 0}/{done}</span>
                <span style={{ color: "#48DBFB" }}>{sPct}%</span>
              </div>
              <div style={{ height: 6, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                <div className="scan-laser" style={{ width: `${Math.max(4, Math.min(100, sPct))}%`, height: "100%", background: "#48DBFB" }} />
              </div>
            </div>
          </div>

          {totals && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
              <div style={{ background: "rgba(6,9,19,0.75)", borderRadius: 8, padding: "8px 10px" }}>
                <div style={{ fontSize: "0.7rem", color: "#94a3b8", fontWeight: 800 }}>ROI</div>
                <div style={{ fontSize: "1.12rem", fontWeight: 900, color: roi >= 0 ? "#00D68F" : "#FF6B6B" }}>
                  {roi >= 0 ? "+" : ""}{roi}%
                </div>
              </div>
              <div style={{ background: "rgba(6,9,19,0.75)", borderRadius: 8, padding: "8px 10px" }}>
                <div style={{ fontSize: "0.7rem", color: "#94a3b8", fontWeight: 800 }}>NET PNL</div>
                <div style={{ fontSize: "1.12rem", fontWeight: 900, color: totals.netPnl >= 0 ? "#00D68F" : "#FF6B6B" }}>
                  {totals.netPnl >= 0 ? "+" : "-"}₹{Math.abs(Math.round(totals.netPnl || 0)).toLocaleString("en-IN")}
                </div>
              </div>
              <div style={{ background: "rgba(6,9,19,0.75)", borderRadius: 8, padding: "8px 10px" }}>
                <div style={{ fontSize: "0.7rem", color: "#94a3b8", fontWeight: 800 }}>WIN RATE</div>
                <div style={{ fontSize: "1.12rem", fontWeight: 900, color: totals.winRate >= 50 ? "#00D68F" : "#FECA57" }}>
                  {totals.winRate}%
                </div>
              </div>
              <div style={{ background: "rgba(6,9,19,0.75)", borderRadius: 8, padding: "8px 10px" }}>
                <div style={{ fontSize: "0.7rem", color: "#94a3b8", fontWeight: 800 }}>TRADES</div>
                <div style={{ fontSize: "1.12rem", fontWeight: 900, color: "#f8fafc" }}>
                  {totals.totalWins}W/{totals.totalLosses}L
                </div>
              </div>
            </div>
          )}

          {vaultPb && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, background: "rgba(6,9,19,0.78)", border: "1px solid rgba(72,219,251,0.22)", borderRadius: 8, padding: "8px 10px", fontSize: "0.82rem", fontWeight: 900 }}>
              <span style={{ color: "#48DBFB" }}>
                2Y BLIND ({vaultPb.trades || 0}T · PF {vaultPb.pf || 0})
              </span>
              <span style={{ color: (vaultPb.ce?.netPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>
                CE {vaultPb.ce?.netPnl >= 0 ? "+" : "-"}₹{Math.abs(Math.round(vaultPb.ce?.netPnl || 0)).toLocaleString("en-IN")}
              </span>
              <span style={{ color: (vaultPb.pe?.netPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>
                PE {vaultPb.pe?.netPnl >= 0 ? "+" : "-"}₹{Math.abs(Math.round(vaultPb.pe?.netPnl || 0)).toLocaleString("en-IN")}
              </span>
              <span style={{ color: (vaultPb.netPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B", fontSize: "0.94rem" }}>
                {(vaultPb.netPnl ?? 0) >= 0 ? "+" : "-"}₹{Math.abs(Math.round(vaultPb.netPnl || 0)).toLocaleString("en-IN")}
              </span>
            </div>
          )}
        </div>

        {/* RIGHT: Minimal AI Keys & Usage Panel (name + usage + status only) */}
        <div className="hud-box" style={{ padding: 14, fontFamily: "monospace", display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: "1rem", fontWeight: 900, color: "#c4b5fd" }}>AI RESEARCH</span>
              <span style={{ padding: "2px 8px", borderRadius: 999, fontSize: "0.74rem", fontWeight: 900, background: routerOk ? "rgba(0,214,143,0.16)" : "rgba(255,107,107,0.16)", color: routerOk ? "#00D68F" : "#FF6B6B" }}>
                {isResRunning ? "ACTIVE" : routerOk ? "DEMAND" : "OFF"}
              </span>
            </div>
            <button
              onClick={triggerAiResearch}
              disabled={aiResearchBusy || isResRunning}
              style={{
                padding: "6px 14px",
                borderRadius: 7,
                border: "none",
                background: (aiResearchBusy || isResRunning) ? "rgba(162,155,254,0.35)" : "#a29bfe",
                color: "#060913",
                fontWeight: 900,
                fontSize: "0.8rem",
                cursor: (aiResearchBusy || isResRunning) ? "wait" : "pointer",
              }}
            >
              {isResRunning ? "SCANNING..." : "AI CYCLE"}
            </button>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {providersList.map((p) => {
              const st = tel.providerStats?.[p.name] || {};
              const cdLeft = Math.max(p.coolingSecondsLeft || 0, st.coolingSecondsLeft || 0);
              const okC = st.okCount || 0;
              const tokUsed = st.tokens || 0;
              const sharePct = tel.totalTokensUsed > 0 ? Math.round((tokUsed / totalTokAll) * 100) : 0;
              const isAuthErr = p.status === 401 || st.lastStatus === "AUTH_ERR";
              const isTimeout = st.lastStatus === "TIMEOUT" && cdLeft > 0;
              const badge = !p.online
                ? (isAuthErr ? "401" : "OFF")
                : cdLeft > 0
                  ? `${isTimeout ? "TO" : "CD"} ${fmtCd(cdLeft)}`
                  : (p.name === "freellmapi-3001" ? "WEB" : "OK");
              const col = !p.online ? "#FF6B6B" : cdLeft > 0 ? "#FECA57" : okC > 0 ? "#00D68F" : "#48DBFB";
              const usageText = p.name === "freellmapi-3001"
                ? `SEARCH ${tel.successfulSearchCalls || 0}`
                : `${okC} · ${tokUsed.toLocaleString("en-IN")}T`;

              return (
                <div
                  key={p.name}
                  title={st.lastError || p.error || `${p.name} (${st.lastModel || "ready"})`}
                  style={{ display: "grid", gridTemplateColumns: "92px 1fr 112px 58px", alignItems: "center", gap: 8, background: "rgba(6,9,19,0.72)", borderRadius: 7, padding: "6px 9px" }}
                >
                  <strong style={{ color: "#f8fafc", fontSize: "0.78rem" }}>{p.label || p.name}</strong>
                  <div style={{ height: 5, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                    <div style={{ height: "100%", width: `${Math.min(100, sharePct)}%`, background: col, transition: "width 0.3s ease" }} />
                  </div>
                  <span style={{ textAlign: "right", color: "#cbd5e1", fontSize: "0.74rem", fontWeight: 800 }}>
                    {usageText}
                  </span>
                  <span style={{ textAlign: "center", padding: "2px 4px", borderRadius: 4, fontSize: "0.68rem", fontWeight: 900, background: `${col}22`, color: col }}>
                    {badge}
                  </span>
                </div>
              );
            })}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, fontSize: "0.74rem", fontWeight: 800, color: "#94a3b8", borderTop: "1px solid rgba(255,255,255,0.07)", paddingTop: 7 }}>
            <span>CALLS {tel.successfulChatCalls || 0}/{tel.totalChatCalls || 0}</span>
            <span>SEARCH {tel.successfulSearchCalls || 0}</span>
            <span style={{ color: "#00D68F" }}>{(tel.totalTokensUsed || 0).toLocaleString("en-IN")}T</span>
            <span style={{ color: "#FECA57" }}>EXP {mem.totalExperiments || 0} ({mem.promotedExperiments || 0}+)</span>
          </div>
        </div>
      </div>

      {/* 2. Live Autonomous Virtual Agent World + Real Console + RAG Issue Tracker */}
      <VirtualAgentWorld learning={learning} />

      {/* 3. Essential Strategy View: Playbook Matrix LEFT | Top Rankings RIGHT */}
      <div className="hud-split-2">
        {pbMap && Object.keys(pbMap).length > 0 && (
          <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
            <div style={{ fontSize: "0.96rem", fontWeight: 900, color: "#48DBFB", marginBottom: 10 }}>
              PLAYBOOK MATRIX v{pbVer}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8 }}>
              {Object.entries(pbMap).map(([sym, regs]) => {
                const idxSum = learning.playbook?.indexSummary?.[sym] || learning.learned?.indexSummary?.[sym];
                return (
                  <div key={sym} style={{ background: "rgba(6,9,19,0.75)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 9, padding: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid rgba(255,255,255,0.07)", paddingBottom: 5, marginBottom: 6 }}>
                      <strong style={{ color: "#f8fafc", fontSize: "0.94rem" }}>{sym}</strong>
                      {idxSum && (
                        <span style={{ color: idxSum.netPnl >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 900, fontSize: "0.82rem" }}>
                          {idxSum.netPnl >= 0 ? "+" : "-"}₹{Math.abs(Math.round(idxSum.netPnl))}
                        </span>
                      )}
                    </div>
                    {["TRENDING", "RANGE", "EXPIRY"].map((reg) => {
                      const r = regs?.[reg];
                      if (!r) return null;
                      const active = r.enabled !== false;
                      const ceOn = r.ceRule ? r.ceRule.enabled !== false : (r.allowedDirections === "BULLISH" || r.allowedDirections === "BOTH") && active;
                      const peOn = r.peRule ? r.peRule.enabled !== false : (r.allowedDirections === "BEARISH" || r.allowedDirections === "BOTH") && active;
                      const vStats = r.vaultStats;
                      return (
                        <div key={reg} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "5px 0", borderBottom: "1px solid rgba(255,255,255,0.04)", fontSize: "0.78rem" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                            <strong style={{ color: "#e2e8f0" }}>{reg}</strong>
                            <span style={{ padding: "1px 4px", borderRadius: 3, fontSize: "0.66rem", fontWeight: 900, background: ceOn ? "rgba(0,214,143,0.18)" : "rgba(255,255,255,0.05)", color: ceOn ? "#00D68F" : "#64748b" }}>CE</span>
                            <span style={{ padding: "1px 4px", borderRadius: 3, fontSize: "0.66rem", fontWeight: 900, background: peOn ? "rgba(72,219,251,0.18)" : "rgba(255,255,255,0.05)", color: peOn ? "#48DBFB" : "#64748b" }}>PE</span>
                          </div>
                          <span style={{ fontWeight: 900, color: (vStats?.netPnl ?? r.stats?.fullPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>
                            {vStats?.trades > 0
                              ? `2Y ${vStats.netPnl >= 0 ? "+" : ""}₹${Math.round(vStats.netPnl)}`
                              : r.stats?.trades ? `${r.stats.fullPnl >= 0 ? "+" : ""}₹${Math.round(r.stats.fullPnl)}` : "--"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {leaderboard.length > 0 && (
          <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
            <div style={{ fontSize: "0.96rem", fontWeight: 900, color: "#00D68F", marginBottom: 10 }}>TOP RANKINGS</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8 }}>
              {leaderboard.slice(0, 6).map((row) => (
                <div key={`${row.rank}-${row.symbol}-${row.regime}-${row.setup}`} style={{ background: "rgba(6,9,19,0.75)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 9, padding: "8px 10px", opacity: row.enabled ? 1 : 0.55 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, fontSize: "0.84rem" }}>
                    <span style={{ color: "#f8fafc" }}>#{row.rank} {row.symbol}·{row.regime}</span>
                    <span style={{ color: row.grade === "A+" ? "#00D68F" : "#48DBFB" }}>{row.grade}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4, fontSize: "0.78rem" }}>
                    <span style={{ color: "#94a3b8" }}>{row.winRate}% · PF {row.profitFactor}</span>
                    <strong style={{ color: row.netPnl >= 0 ? "#00D68F" : "#FF6B6B" }}>
                      {row.netPnl >= 0 ? "+" : "-"}₹{Math.abs(Math.round(row.netPnl))}
                    </strong>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3. Compact Daily PnL + Live Agent Log */}
      <div className="hud-split-2">
        {dailyPnl.length > 0 && (
          <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontSize: "0.94rem", fontWeight: 900, color: "#c4b5fd" }}>DAY PNL ({dailyPnl.length}D)</span>
              {selectedDate && (
                <button onClick={() => setSelectedDate(null)} style={{ background: "rgba(108,92,231,0.28)", color: "#e9d5ff", border: "1px solid #6C5CE7", borderRadius: 999, padding: "2px 10px", fontSize: "0.76rem", fontWeight: 800, cursor: "pointer" }}>
                  {selectedDate} ✕
                </button>
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))", gap: 6, maxHeight: 165, overflowY: "auto" }}>
              {dailyPnl.map((d) => {
                const isSel = selectedDate === d.date;
                const up = d.pnl >= 0;
                return (
                  <div
                    key={d.date}
                    onClick={() => setSelectedDate(isSel ? null : d.date)}
                    style={{
                      cursor: "pointer",
                      background: isSel ? "rgba(108,92,231,0.25)" : "rgba(6,9,19,0.75)",
                      border: `1px solid ${isSel ? "#6C5CE7" : up ? "rgba(0,214,143,0.25)" : "rgba(255,107,107,0.25)"}`,
                      borderRadius: 8,
                      padding: "6px 8px",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", color: "#cbd5e1", fontWeight: 800 }}>
                      <span>{d.date.slice(5)}</span>
                      <span>{d.wins}W/{d.losses}L</span>
                    </div>
                    <div style={{ fontSize: "0.94rem", fontWeight: 900, color: up ? "#00D68F" : "#FF6B6B", marginTop: 2 }}>
                      {up ? "+" : "-"}₹{Math.abs(Math.round(d.pnl))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
          <div style={{ fontSize: "0.94rem", fontWeight: 900, color: "#48DBFB", marginBottom: 8 }}>AGENT LOG</div>
          <div style={{ maxHeight: 165, overflowY: "auto" }}>
            {(learning.state?.logs || []).slice(0, 8).map((log, i) => (
              <div key={i} style={{ fontSize: "0.78rem", color: "#cbd5e1", padding: "3px 0", borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                {log}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
