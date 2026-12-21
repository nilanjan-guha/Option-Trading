import { EnergyPipeline, HudTile, RadialGauge } from "./HudWidgets.jsx";

export default function LabHudView({
  learning,
  aiStatus,
  behaviorSummary,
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
  const meta = mem.portfolioResearch || {};
  const webList = mem.webResearch || [];
  const exps = mem.experiments || [];
  const customStrats = ar.customStrategies || [];
  const isResRunning = ar.state?.isResearching;
  const beh = ar.behavior || behaviorSummary || {};
  const behToday = beh.todaySession || null;
  const behStats = beh.stats || {};
  const behIndices = Object.entries(behToday?.indices || {});

  const pbVer = learning.playbook?.version || learning.learned?.playbookVersion || 1;
  const pbMap = learning.playbook?.playbook || learning.learned?.playbook;
  const ioMat = learning.playbook?.indexOptionMatrix || learning.learned?.indexOptionMatrix;
  const vaultPb = learning.playbook?.vaultPortfolioSummary || learning.learned?.vaultPortfolioSummary;
  const totals = learning.learned?.totals;
  const totC = totals?.totalCandles || 0;
  const roi = learning.state?.bestRoiPct ?? 0;
  const vRound = vm.vaultRound || 1;
  const vPct = Number(vm.vaultProgressPct ?? 0);
  const sPct = Number(vm.strategyScanPct ?? 0);
  const done = vm.completedUnits ?? 0;
  const tot = vm.totalUnits ?? 0;
  const routerOk = ar.router?.ok ?? aiStatus?.routerOnline;
  const leaderboard = learning.playbook?.leaderboard || learning.learned?.leaderboard || [];
  const dailyPnl = learning.learned?.dailyPnl || [];
  const dayTrades = selectedDate ? (learning.learned?.trades || []).filter((t) => String(t.ts).startsWith(selectedDate)) : [];
  const dayConsts = selectedDate ? learning.learned?.dailyConstituents?.[selectedDate] : null;
  const symListForDay = selectedDate
    ? [...new Set([...((learning.learned?.activeConfig?.pairs || []).map((p) => p.symbol)), ...Object.keys(dayConsts || {})])]
    : [];

  const flowNodes = [
    { k: "1 · DATA", v: `${totC.toLocaleString("en-IN")} 5m`, c: "#48DBFB", active: true },
    { k: "2 · EVOLVE", v: learning.state?.currentAsset && learning.state.currentAsset !== "IDLE" ? learning.state.currentAsset : `#${learning.state?.iteration || 0}`, c: "#FECA57", active: Boolean(learning.state?.isRunning) },
    { k: "3 · LLM", v: ar.state?.phase || "IDLE", c: "#c4b5fd", active: Boolean(isResRunning) },
    { k: `4 · PB v${pbVer}`, v: `${roi >= 0 ? "+" : ""}${roi}% ROI`, c: roi >= 0 ? "#00D68F" : "#FF6B6B", active: roi > 0 },
    { k: `5 · VAULT R#${vRound}`, v: `${sPct}% (${vm.strategyScanUnits ?? 0}/${done})`, c: "#00D68F", active: Boolean(vs.isRunning) },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {/* 1. Top Pipeline */}
      <EnergyPipeline
        nodes={flowNodes}
        leftBadge={
          <span style={{ fontSize: "0.94rem", color: "#48DBFB", fontWeight: 900 }}>
            <span className="led-pulse" style={{ width: 8, height: 8, borderRadius: "50%", background: "#00D68F", marginRight: 8 }} />
            {learning.state?.phase || "LOOP"} · #{learning.state?.iteration || 0} · v{learning.state?.configVersion || 1}
          </span>
        }
        rightBadge={
          <>
            {learning.learned?.activeConfig && (
              <span style={{ fontSize: "0.84rem", color: "#cbd5e1", fontWeight: 700, padding: "4px 10px", borderRadius: 7, background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" }}>
                S≥{learning.learned.activeConfig.minScore} · {learning.learned.activeConfig.slAtrMult}xATR · BE {learning.learned.activeConfig.beTriggerR}R · {learning.learned.activeConfig.strikeMode}
              </span>
            )}
            <span style={{
              padding: "4px 12px",
              borderRadius: 999,
              fontSize: "0.86rem",
              fontWeight: 900,
              background: learning.state?.targetAchieved ? "rgba(0,214,143,0.18)" : "rgba(254,202,87,0.16)",
              color: learning.state?.targetAchieved ? "#00D68F" : "#FECA57",
              border: `1px solid ${learning.state?.targetAchieved ? "#00D68F" : "#FECA57"}`,
            }}>
              {roi >= 0 ? `+${roi}%` : `${roi}%`} ROI LOOP
            </span>
          </>
        }
      />

      {/* 2. TOP WORKSPACE (Side-by-Side: Vault + KPI LEFT | AI Lab + Research RIGHT) */}
      <div className="hud-split-2">
        {/* LEFT COLUMN (Up-Down): Vault Core + Portfolio KPIs */}
        <div className="hud-col-stack">
          <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <RadialGauge pct={sPct} valueText={`R#${vRound}`} label="ROUND" color="#48DBFB" size={64} />
                <div>
                  <div style={{ fontSize: "1.04rem", fontWeight: 900, color: "#48DBFB" }}>VAULT CORE · R#{vRound}</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 5, fontSize: "0.82rem", fontWeight: 800 }}>
                    <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(255,255,255,0.07)", color: "#f1f5f9" }}>{vs.phase || vm.etaText || "READY"}</span>
                    {vs.currentWindow && vs.currentWindow !== "--" && (
                      <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(162,155,254,0.18)", color: "#c4b5fd" }}>{vs.currentWindow}</span>
                    )}
                    {vm.lastTestedFactor && vm.lastTestedFactor !== "--" && (
                      <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(254,202,87,0.14)", color: "#FECA57" }}>{vm.lastTestedFactor}</span>
                    )}
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={triggerVaultScan} style={{ padding: "7px 14px", borderRadius: 8, border: "none", background: "#00D68F", color: "#060913", fontWeight: 900, fontSize: "0.86rem", cursor: "pointer" }}>
                  BATCH
                </button>
                <button onClick={toggleVaultAuto} style={{ padding: "7px 14px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.2)", background: vs.autoEnabled !== false ? "rgba(108,92,231,0.24)" : "rgba(255,107,107,0.2)", color: vs.autoEnabled !== false ? "#c4b5fd" : "#FF6B6B", fontWeight: 900, fontSize: "0.86rem", cursor: "pointer" }}>
                  AUTO: {vs.autoEnabled !== false ? "ON" : "OFF"}
                </button>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
              <div style={{ background: "rgba(6,9,19,0.72)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: 10, padding: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.86rem", marginBottom: 6 }}>
                  <span style={{ color: "#cbd5e1", fontWeight: 800 }}>HARVEST {done}/{tot || "--"}</span>
                  <span style={{ color: "#00D68F", fontWeight: 900, fontSize: "1rem" }}>{vPct}%</span>
                </div>
                <div style={{ width: "100%", height: 10, borderRadius: 999, background: "rgba(255,255,255,0.09)", overflow: "hidden" }}>
                  <div className={vPct < 100 ? "scan-laser" : ""} style={{ width: `${Math.min(100, vPct)}%`, height: "100%", background: "linear-gradient(90deg, #00b894, #00D68F)", transition: "width 0.5s ease" }} />
                </div>
                <div style={{ fontSize: "0.8rem", color: "#94a3b8", fontWeight: 700, marginTop: 5 }}>{(vm.totalHistCandles || 0).toLocaleString("en-IN")} BARS · {vm.totalHistContracts || 0} OPT</div>
              </div>

              <div style={{ background: "rgba(6,9,19,0.72)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: 10, padding: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.86rem", marginBottom: 6 }}>
                  <span style={{ color: "#cbd5e1", fontWeight: 800 }}>R#{vRound} RE-SCAN {vm.strategyScanUnits ?? 0}/{done}</span>
                  <span style={{ color: "#48DBFB", fontWeight: 900, fontSize: "1rem" }}>{sPct}%</span>
                </div>
                <div style={{ width: "100%", height: 10, borderRadius: 999, background: "rgba(255,255,255,0.09)", overflow: "hidden" }}>
                  <div className="scan-laser" style={{ width: `${Math.max(4, Math.min(100, sPct))}%`, height: "100%", background: "linear-gradient(90deg, #6C5CE7, #48DBFB)", transition: "width 0.5s ease" }} />
                </div>
                <div style={{ fontSize: "0.8rem", color: "#94a3b8", fontWeight: 700, marginTop: 5 }}>{(vm.totalHistTrades || 0).toLocaleString("en-IN")} TRADES · {vm.etaText || "--"}</div>
              </div>
            </div>
          </div>

          {totals && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))", gap: 8 }}>
              <HudTile label="CANDLES" value={totals.totalCandles?.toLocaleString("en-IN") || "0"} color="#48DBFB" large />
              <HudTile label="1-LOT CAP" value={`₹${totals.capitalUsed?.toLocaleString("en-IN") || "0"}`} color="#c4b5fd" large />
              <HudTile label="ROI %" value={`${(totals.roiPct ?? 0) >= 0 ? "+" : ""}${totals.roiPct ?? 0}%`} pct={Math.min(100, Math.abs(totals.roiPct ?? 0))} color={(totals.roiPct ?? 0) >= 0 ? "#00D68F" : "#FF6B6B"} pulse large />
              <HudTile label="TRADES / WIN" value={`${totals.totalTrades} (${totals.winRate}%)`} pct={totals.winRate} color={totals.winRate >= 50 ? "#00D68F" : "#FECA57"} large />
              <HudTile label="W / L" value={`${totals.totalWins}W / ${totals.totalLosses}L`} color="#f1f5f9" large />
              <HudTile label="PROFIT" value={`+₹${totals.totalProfit?.toLocaleString("en-IN") || "0"}`} color="#00D68F" large />
              <HudTile label="LOSS" value={`-₹${Math.abs(totals.totalLoss || 0).toLocaleString("en-IN")}`} color="#FF6B6B" large />
              <HudTile label="NET PNL" value={`${totals.netPnl >= 0 ? "+" : "-"}₹${Math.abs(totals.netPnl || 0).toLocaleString("en-IN")}`} color={totals.netPnl >= 0 ? "#00D68F" : "#FF6B6B"} pulse large />
            </div>
          )}

          {vaultPb && (
            <div style={{ marginTop: 8, background: "rgba(6,9,19,0.78)", border: "1px solid rgba(72,219,251,0.28)", borderRadius: 10, padding: "10px 12px", fontFamily: "monospace" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <span style={{ color: "#48DBFB", fontWeight: 900, fontSize: "0.9rem" }}>
                  2Y VAULT HOLDOUT ({vaultPb.filesCount || 0}W · {vaultPb.trades || 0}T · PF {vaultPb.pf || 0})
                </span>
                <span style={{ color: (vaultPb.netPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 900, fontSize: "1.02rem" }}>
                  {(vaultPb.netPnl ?? 0) >= 0 ? "+" : "-"}₹{Math.abs(vaultPb.netPnl || 0).toLocaleString("en-IN")} ({vaultPb.winRate || 0}% W)
                </span>
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 6, fontSize: "0.84rem", fontWeight: 800 }}>
                <span style={{ padding: "3px 9px", borderRadius: 6, background: (vaultPb.ce?.netPnl ?? 0) >= 0 ? "rgba(0,214,143,0.14)" : "rgba(255,107,107,0.14)", color: (vaultPb.ce?.netPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>
                  CE: {vaultPb.ce?.trades || 0}T ({vaultPb.ce?.winRate || 0}% · PF {vaultPb.ce?.pf || 0}) · {(vaultPb.ce?.netPnl ?? 0) >= 0 ? "+" : "-"}₹{Math.abs(vaultPb.ce?.netPnl || 0).toLocaleString("en-IN")}
                </span>
                <span style={{ padding: "3px 9px", borderRadius: 6, background: (vaultPb.pe?.netPnl ?? 0) >= 0 ? "rgba(0,214,143,0.14)" : "rgba(255,107,107,0.14)", color: (vaultPb.pe?.netPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>
                  PE: {vaultPb.pe?.trades || 0}T ({vaultPb.pe?.winRate || 0}% · PF {vaultPb.pe?.pf || 0}) · {(vaultPb.pe?.netPnl ?? 0) >= 0 ? "+" : "-"}₹{Math.abs(vaultPb.pe?.netPnl || 0).toLocaleString("en-IN")}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (Up-Down): AI Lab Core + Meta/Behavior */}
        <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div style={{ fontSize: "1.04rem", fontWeight: 900, color: "#c4b5fd" }}>AI LAB</div>
              <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: "0.82rem", fontWeight: 900, background: routerOk ? "rgba(0,214,143,0.18)" : "rgba(255,107,107,0.18)", color: routerOk ? "#00D68F" : "#FF6B6B" }}>
                {routerOk ? `${ar.router?.activeProvider || "freellmapi"} (${ar.router?.modelCount || 0})` : "OFFLINE"}
              </span>
              {tel.rateLimitSecondsLeft > 0 && (
                <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: "0.82rem", fontWeight: 900, background: "rgba(254,202,87,0.18)", color: "#FECA57" }}>
                  CD {tel.rateLimitSecondsLeft}s
                </span>
              )}
              <span style={{ padding: "3px 9px", borderRadius: 7, background: "rgba(72,219,251,0.1)", color: "#48DBFB", fontSize: "0.82rem", fontWeight: 800 }}>CALLS {tel.successfulChatCalls || 0}/{tel.totalChatCalls || 0}</span>
              <span style={{ padding: "3px 9px", borderRadius: 7, background: "rgba(72,219,251,0.1)", color: "#48DBFB", fontSize: "0.82rem", fontWeight: 800 }}>SEARCH {tel.successfulSearchCalls || 0}</span>
              <span style={{ padding: "3px 9px", borderRadius: 7, background: "rgba(0,214,143,0.1)", color: "#00D68F", fontSize: "0.82rem", fontWeight: 800 }}>{(tel.totalTokensUsed || 0).toLocaleString("en-IN")} TOK</span>
              <span style={{ padding: "3px 9px", borderRadius: 7, background: "rgba(254,202,87,0.1)", color: "#FECA57", fontSize: "0.82rem", fontWeight: 800 }}>EXP {mem.totalExperiments || 0} ({mem.promotedExperiments || 0}+)</span>
            </div>
            <button
              onClick={triggerAiResearch}
              disabled={aiResearchBusy || isResRunning}
              style={{
                padding: "7px 16px",
                borderRadius: 8,
                border: "none",
                background: (aiResearchBusy || isResRunning) ? "rgba(162,155,254,0.35)" : "#a29bfe",
                color: "#060913",
                fontWeight: 900,
                fontSize: "0.86rem",
                cursor: (aiResearchBusy || isResRunning) ? "wait" : "pointer",
              }}
            >
              {isResRunning ? "SCANNING..." : "AI CYCLE"}
            </button>
          </div>

          {(behToday || behStats.totalSettled > 0 || (beh.activeCounterfactuals || 0) > 0) && (
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", background: "rgba(6,9,19,0.7)", border: "1px solid rgba(72,219,251,0.24)", borderRadius: 10, padding: 10, marginBottom: 10 }}>
              <RadialGauge pct={behStats.trapShieldAccuracyPct ?? 0} valueText={behStats.trapShieldAccuracyPct != null ? `${behStats.trapShieldAccuracyPct}%` : "--"} label="SHIELD" color="#00D68F" size={64} />
              <RadialGauge pct={behStats.preMoveAccuracyPct ?? 0} valueText={behStats.preMoveAccuracyPct != null ? `${behStats.preMoveAccuracyPct}%` : "--"} label="PRE-MV" color="#c4b5fd" size={64} />
              <div style={{ flex: 1, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 8 }}>
                {behIndices.map(([sym, info]) => (
                  <div key={sym} style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: 8, padding: "7px 10px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, fontSize: "0.92rem" }}>
                      <span style={{ color: "#f8fafc" }}>{sym}</span>
                      <span style={{ color: "#48DBFB" }}>{info.openType} ({info.gapPct >= 0 ? "+" : ""}{info.gapPct}%)</span>
                    </div>
                    <div style={{ color: "#cbd5e1", fontSize: "0.82rem", marginTop: 3 }}>ORB {info.orbLow}–{info.orbHigh} · {info.lastRegime}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(meta.summary || webList[0]) && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 10, marginBottom: 10 }}>
              {meta.summary && (
                <div style={{ background: "rgba(6,9,19,0.7)", border: "1px solid rgba(0,214,143,0.24)", borderRadius: 10, padding: 10 }}>
                  <div style={{ color: "#00D68F", fontWeight: 900, fontSize: "0.86rem", marginBottom: 4 }}>META · {meta.updatedAt || "--"}</div>
                  <div style={{ color: "#f1f5f9", fontSize: "0.86rem", lineHeight: 1.4 }}>{meta.summary}</div>
                </div>
              )}
              {webList[0] && (
                <div style={{ background: "rgba(6,9,19,0.7)", border: "1px solid rgba(72,219,251,0.24)", borderRadius: 10, padding: 10 }}>
                  <div style={{ color: "#48DBFB", fontWeight: 900, fontSize: "0.86rem", marginBottom: 4 }}>{webList[0].engine || "SEARCH"} · {webList[0].query}</div>
                  {(webList[0].takeaways || []).slice(0, 2).map((tk, i) => (
                    <div key={i} style={{ color: "#cbd5e1", fontSize: "0.84rem", marginTop: 3 }}>• {tk}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tel.recentActivity?.length > 0 && (
            <div style={{ maxHeight: 115, overflowY: "auto", background: "rgba(6,9,19,0.78)", borderRadius: 8, padding: 8, fontSize: "0.82rem" }}>
              {tel.recentActivity.slice(0, 6).map((act, idx) => (
                <div key={idx} style={{ color: act.type === "COOLDOWN" ? "#FECA57" : act.type === "SEARCH" ? "#48DBFB" : "#cbd5e1", marginTop: 2 }}>
                  [{act.ts}] {act.type} · {act.model || act.provider} · {act.summary}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 3. Side-by-Side Row: Playbook + Edge Matrices LEFT | Rankings + Experiments RIGHT */}
      <div className="hud-split-2">
        <div className="hud-col-stack">
          {pbMap && Object.keys(pbMap).length > 0 && (
            <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
              <div style={{ fontSize: "1rem", fontWeight: 900, color: "#48DBFB", marginBottom: 10 }}>PLAYBOOK MATRIX v{pbVer}</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
                {Object.entries(pbMap).map(([sym, regs]) => {
                  const idxSum = learning.playbook?.indexSummary?.[sym] || learning.learned?.indexSummary?.[sym];
                  return (
                    <div key={sym} style={{ background: "rgba(6,9,19,0.75)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: 11 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid rgba(255,255,255,0.08)", paddingBottom: 6, marginBottom: 8 }}>
                        <strong style={{ color: "#f8fafc", fontSize: "1rem" }}>{sym}</strong>
                        {idxSum && <span style={{ color: idxSum.netPnl >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 900, fontSize: "0.88rem" }}>{idxSum.trades}T ({idxSum.winRate}%) · {idxSum.netPnl >= 0 ? "+" : "-"}₹{Math.abs(idxSum.netPnl)}</span>}
                      </div>
                      {["TRENDING", "RANGE", "EXPIRY"].map((reg) => {
                        const r = regs?.[reg];
                        if (!r) return null;
                        const active = r.enabled !== false;
                        const ceOn = r.ceRule ? r.ceRule.enabled !== false : (r.allowedDirections === "BULLISH" || r.allowedDirections === "BOTH") && active;
                        const peOn = r.peRule ? r.peRule.enabled !== false : (r.allowedDirections === "BEARISH" || r.allowedDirections === "BOTH") && active;
                        const vStats = r.vaultStats;
                        return (
                          <div key={reg} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", gap: 6, borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                            <div>
                              <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                                <strong style={{ color: "#e2e8f0", fontSize: "0.88rem" }}>{reg}</strong>
                                <span style={{ padding: "1px 5px", borderRadius: 4, fontSize: "0.72rem", fontWeight: 900, background: ceOn ? "rgba(0,214,143,0.18)" : "rgba(255,107,107,0.14)", color: ceOn ? "#00D68F" : "#94a3b8" }}>
                                  CE:{ceOn ? "ON" : "OFF"}
                                </span>
                                <span style={{ padding: "1px 5px", borderRadius: 4, fontSize: "0.72rem", fontWeight: 900, background: peOn ? "rgba(72,219,251,0.18)" : "rgba(255,107,107,0.14)", color: peOn ? "#48DBFB" : "#94a3b8" }}>
                                  PE:{peOn ? "ON" : "OFF"}
                                </span>
                              </div>
                              <div style={{ fontSize: "0.78rem", color: "#94a3b8", marginTop: 2 }}>{r.label}</div>
                            </div>
                            <div style={{ textAlign: "right", flexShrink: 0 }}>
                              <div style={{ color: (r.stats?.fullPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 900, fontSize: "0.94rem" }}>
                                {r.stats?.trades ? `${(r.stats.fullPnl ?? 0) >= 0 ? "+" : ""}₹${r.stats.fullPnl}` : "--"}
                              </div>
                              {vStats && vStats.trades > 0 && (
                                <div style={{ fontSize: "0.74rem", fontWeight: 800, color: (vStats.netPnl ?? 0) >= 0 ? "#48DBFB" : "#FECA57" }}>
                                  2Y: {vStats.netPnl >= 0 ? "+" : ""}₹{vStats.netPnl} ({vStats.trades}T)
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {ioMat && Object.keys(ioMat).length > 0 && (
            <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
              <div style={{ fontSize: "1rem", fontWeight: 900, color: "#c4b5fd", marginBottom: 10 }}>INDEX ↔ OPTION MATRIX (CE vs PE)</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 8 }}>
                {Object.values(ioMat).map((e) => (
                  <HudTile key={e.key} label={e.key.replace("|", " ")} value={`${e.netPnl >= 0 ? "+" : "-"}₹${Math.abs(e.netPnl)}`} sub={`${e.bestEntryMode} · ${e.bestOptAlign} (${e.winRate}%)`} pct={e.winRate} color={e.netPnl >= 0 ? "#00D68F" : "#FF6B6B"} />
                ))}
              </div>
            </div>
          )}

          {(learning.learned?.regimeStats?.length > 0 || learning.learned?.gapStats?.length > 0) && (
            <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
              <div style={{ fontSize: "1rem", fontWeight: 900, color: "#48DBFB", marginBottom: 10 }}>REGIME & GAP STATS</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))", gap: 8 }}>
                {(learning.learned.regimeStats || []).map((rg) => {
                  const wr = rg.trades > 0 ? ((rg.wins / rg.trades) * 100).toFixed(1) : "0.0";
                  return <HudTile key={rg.regime} label={rg.regime} value={`${rg.netPnl >= 0 ? "+" : "-"}₹${Math.abs(rg.netPnl).toLocaleString("en-IN")}`} sub={`${rg.trades}T · ${wr}%`} pct={Number(wr)} color={rg.netPnl >= 0 ? "#00D68F" : "#FF6B6B"} />;
                })}
                {(learning.learned.gapStats || []).map((gp) => (
                  <HudTile key={gp.gapType} label={gp.gapType} value={`${gp.netPnl >= 0 ? "+" : "-"}₹${Math.abs(gp.netPnl).toLocaleString("en-IN")}`} sub={`${gp.trades}T · ${gp.winRate}%`} pct={gp.winRate} color={gp.netPnl >= 0 ? "#00D68F" : "#FF6B6B"} />
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="hud-col-stack">
          {leaderboard.length > 0 && (
            <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
              <div style={{ fontSize: "1rem", fontWeight: 900, color: "#00D68F", marginBottom: 10 }}>STRATEGY RANKING</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8, maxHeight: 300, overflowY: "auto" }}>
                {leaderboard.slice(0, 12).map((row) => (
                  <div key={`${row.rank}-${row.symbol}-${row.regime}-${row.setup}`} style={{ background: "rgba(6,9,19,0.75)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "9px 11px", opacity: row.enabled ? 1 : 0.6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, fontSize: "0.92rem" }}>
                      <span style={{ color: "#f8fafc" }}>#{row.rank} {row.symbol}·{row.regime}</span>
                      <span style={{ color: row.grade === "A+" ? "#00D68F" : "#48DBFB" }}>{row.grade}</span>
                    </div>
                    <div style={{ color: "#cbd5e1", fontSize: "0.82rem", marginTop: 3 }}>{row.setup} ({row.strikeMode})</div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
                      <span style={{ color: "#94a3b8", fontSize: "0.82rem", fontWeight: 700 }}>{row.trades}T · {row.winRate}% · PF {row.profitFactor}</span>
                      <strong style={{ color: row.netPnl >= 0 ? "#00D68F" : "#FF6B6B", fontSize: "1.02rem" }}>{row.netPnl >= 0 ? `+₹${row.netPnl}` : `-₹${Math.abs(row.netPnl)}`}</strong>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(customStrats.length > 0 || exps.length > 0) && (
            <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
              <div style={{ fontSize: "1rem", fontWeight: 900, color: "#FECA57", marginBottom: 10 }}>CUSTOM SETUPS & EXPERIMENTS</div>
              {customStrats.length > 0 && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8, marginBottom: 10 }}>
                  {customStrats.slice(0, 6).map((cs) => {
                    const vPnl = cs.stats?.vaultPnl ?? null;
                    const rPnl = cs.stats?.fullPnl ?? 0;
                    const dispPnl = vPnl != null ? vPnl : rPnl;
                    const pCol = dispPnl >= 0 ? "#00D68F" : "#FF6B6B";
                    const badgeCol = cs.origin === "AI_INVENTED" || cs.origin === "AI_WEB_IDEA" ? "#a29bfe" : cs.origin === "AI_RESEARCH" ? "#48DBFB" : "#FECA57";
                    return (
                      <div key={cs.id} style={{ background: "rgba(0,214,143,0.08)", border: "1px solid rgba(0,214,143,0.32)", borderRadius: 9, padding: 9 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                          <span style={{ color: "#00D68F", fontWeight: 900, fontSize: "0.9rem" }}>{cs.label}</span>
                          <span style={{ padding: "1px 6px", borderRadius: 4, fontSize: "0.68rem", fontWeight: 900, background: `${badgeCol}22`, color: badgeCol }}>{cs.origin || "AI"}</span>
                        </div>
                        <div style={{ color: "#cbd5e1", fontSize: "0.8rem", marginTop: 3 }}>
                          {cs.allowedDirections} · {cs.sessionFilter} · {cs.strikeMode}{cs.aiModel ? ` · ${cs.aiModel}` : ""}
                        </div>
                        {cs.stats && (
                          <div style={{ color: pCol, fontWeight: 900, fontSize: "0.88rem", marginTop: 4 }}>
                            {vPnl != null
                              ? `Vault ${vPnl >= 0 ? "+" : "-"}₹${Math.abs(vPnl).toLocaleString("en-IN")} (${cs.stats.vaultWinRate ?? 0}% · PF ${cs.stats.vaultPf ?? 0})`
                              : `${rPnl >= 0 ? "+" : "-"}₹${Math.abs(rPnl).toLocaleString("en-IN")} (${cs.stats.winRate}% · PF ${cs.stats.profitFactor})`}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {exps.length > 0 && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8, maxHeight: 230, overflowY: "auto" }}>
                  {exps.slice(0, 12).map((ex, i) => (
                    <div key={`${ex.id}-${i}`} style={{ background: "rgba(6,9,19,0.75)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: 9, padding: "8px 10px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, fontSize: "0.86rem" }}>
                        <span style={{ color: "#f8fafc" }}>{ex.symbol} · {ex.regime}</span>
                        <span style={{ color: ex.verdict === "PROMOTED" ? "#00D68F" : ex.verdict === "PASSED_BACKUP" ? "#48DBFB" : "#FF6B6B" }}>{ex.verdict}</span>
                      </div>
                      <div style={{ color: "#cbd5e1", fontSize: "0.78rem", marginTop: 3 }}>
                        {ex.label} · {ex.origin}{ex.model ? ` · ${ex.model}` : ""}
                      </div>
                      <div style={{ color: (ex.vaultPnl ?? ex.fullPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 900, fontSize: "0.9rem", marginTop: 4 }}>
                        {ex.vaultPnl != null ? `Vault ₹${ex.vaultPnl} (${ex.vaultWinRate ?? 0}% · PF ${ex.vaultPf ?? 0})` : `IS ₹${ex.isPnl} / OOS ₹${ex.oosPnl} / Net ₹${ex.fullPnl}`}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 4. Side-by-Side Row: Day PnL + Patterns LEFT | 5m Trades + Stream Logs RIGHT */}
      <div className="hud-split-2">
        <div className="hud-col-stack">
          {dailyPnl.length > 0 && (
            <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <span style={{ fontSize: "1rem", fontWeight: 900, color: "#c4b5fd" }}>DAY PNL ({dailyPnl.length}D)</span>
                {selectedDate && (
                  <button onClick={() => setSelectedDate(null)} style={{ background: "rgba(108,92,231,0.28)", color: "#e9d5ff", border: "1px solid #6C5CE7", borderRadius: 999, padding: "3px 12px", fontSize: "0.84rem", fontWeight: 800, cursor: "pointer" }}>
                    {selectedDate} ✕
                  </button>
                )}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))", gap: 8, maxHeight: 260, overflowY: "auto" }}>
                {dailyPnl.map((d) => {
                  const isSel = selectedDate === d.date;
                  const up = d.pnl >= 0;
                  return (
                    <div key={d.date} onClick={() => setSelectedDate(isSel ? null : d.date)} style={{ cursor: "pointer", background: isSel ? "rgba(108,92,231,0.25)" : "rgba(6,9,19,0.75)", border: `1px solid ${isSel ? "#6C5CE7" : up ? "rgba(0,214,143,0.28)" : "rgba(255,107,107,0.28)"}`, borderRadius: 10, padding: "9px 11px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", color: "#e2e8f0", fontWeight: 800, fontSize: "0.84rem" }}>
                        <span>{d.date.slice(5)} ({d.day})</span>
                        <span>{d.wins}W/{d.losses}L</span>
                      </div>
                      <div style={{ fontSize: "1.12rem", fontWeight: 900, color: up ? "#00D68F" : "#FF6B6B", marginTop: 4 }}>
                        {up ? `+₹${d.pnl}` : `-₹${Math.abs(d.pnl)}`}
                      </div>
                      {d.gapType && <div style={{ fontSize: "0.78rem", color: "#94a3b8", fontWeight: 700, marginTop: 3 }}>{d.gapType} {d.openGapPct >= 0 ? "+" : ""}{d.openGapPct ?? 0}%</div>}
                    </div>
                  );
                })}
              </div>
              {selectedDate && symListForDay.length > 0 && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8, marginTop: 10 }}>
                  {symListForDay.map((sym) => {
                    const symT = dayTrades.filter((t) => t.symbol === sym);
                    const dc = dayConsts?.[sym];
                    const symPnl = symT.reduce((s, x) => s + Number(x.pnl || 0), 0);
                    return (
                      <div key={sym} style={{ background: "rgba(108,92,231,0.12)", border: "1px solid rgba(108,92,231,0.34)", borderRadius: 9, padding: 9 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, fontSize: "0.92rem" }}>
                          <span>{sym}</span>
                          <span style={{ color: symPnl >= 0 ? "#00D68F" : "#FF6B6B" }}>{symT.length}T · ₹{symPnl.toFixed(0)}</span>
                        </div>
                        {dc && <div style={{ color: "#cbd5e1", fontSize: "0.82rem", marginTop: 3 }}>{dc.adv}↑ / {dc.dec}↓ ({dc.avgPct >= 0 ? "+" : ""}{dc.avgPct}%)</div>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="hud-box" style={{ padding: 14, maxHeight: 320, overflowY: "auto", fontFamily: "monospace" }}>
            <div style={{ fontSize: "1rem", fontWeight: 900, color: "#FECA57", marginBottom: 10 }}>PATTERNS</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 8 }}>
              {(learning.learned?.patterns || []).map((p, idx) => (
                <HudTile key={`${p.symbol}-${p.setup}-${idx}`} label={`${p.symbol} · ${p.setup}`} value={`${p.netR >= 0 ? "+" : ""}${p.netR}R`} sub={`${p.trades}T · ${p.winRate}%`} pct={p.winRate} color={p.netR >= 0 ? "#00D68F" : "#FF6B6B"} />
              ))}
            </div>
          </div>
        </div>

        <div className="hud-col-stack">
          <div className="hud-box" style={{ padding: 14, maxHeight: 360, overflowY: "auto", fontFamily: "monospace" }}>
            <div style={{ fontSize: "1rem", fontWeight: 900, color: "#00D68F", marginBottom: 10 }}>5M TRADES</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 8 }}>
              {(learning.learned?.trades || [])
                .filter((t) => !selectedDate || String(t.ts).startsWith(selectedDate))
                .slice(0, 36)
                .map((t, idx) => (
                  <div key={idx} style={{ background: "rgba(6,9,19,0.78)", border: `1px solid ${(t.pnl ?? 0) >= 0 ? "rgba(0,214,143,0.28)" : "rgba(255,107,107,0.28)"}`, borderRadius: 9, padding: "9px 11px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, fontSize: "0.92rem" }}>
                      <span style={{ color: "#f8fafc" }}>{t.contract}</span>
                      <span style={{ color: (t.pnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>{t.pnl != null ? `${t.pnl >= 0 ? "+" : ""}₹${t.pnl}` : t.result}</span>
                    </div>
                    <div style={{ color: "#cbd5e1", fontSize: "0.82rem", marginTop: 3 }}>{t.setup} · ₹{t.entry}→₹{t.exitPrice ?? "--"}</div>
                    <div style={{ color: "#94a3b8", fontSize: "0.8rem", marginTop: 3 }}>{String(t.ts).slice(5, 16).replace("T", " ")} · {t.result}</div>
                  </div>
                ))}
            </div>
          </div>

          <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
            <div style={{ fontSize: "1rem", fontWeight: 900, color: "#48DBFB", marginBottom: 8 }}>STREAM LOGS</div>
            {(learning.state?.logs || []).slice(0, 10).map((log, i) => (
              <div key={i} style={{ fontSize: "0.84rem", color: "#cbd5e1", padding: "3px 0", borderBottom: "1px solid rgba(255,255,255,0.04)" }}>{log}</div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
