import { EnergyPipeline, FactorSpark, HudTile, RadialGauge } from "./HudWidgets.jsx";

function fmtOI(val) {
  if (val === null || val === undefined) return "--";
  const n = Number(val);
  if (Math.abs(n) >= 1e7) return `${(n / 1e7).toFixed(2)}Cr`;
  if (Math.abs(n) >= 1e5) return `${(n / 1e5).toFixed(2)}L`;
  return n.toLocaleString("en-IN");
}

function fmtChg(val) {
  if (val === null || val === undefined) return "--";
  const n = Number(val);
  const sign = n > 0 ? "+" : "";
  const color = n > 0 ? "#00D68F" : n < 0 ? "#FF6B6B" : "#94a3b8";
  return <span style={{ color, fontSize: "0.82rem", fontWeight: 700 }}>{sign}{fmtOI(n)}</span>;
}

function fmtSignedCr(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "--";
  const n = Number(val);
  return `${n >= 0 ? "+" : "-"}₹${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 1 })}Cr`;
}

function fmtSignedNum(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "--";
  const n = Math.round(Number(val));
  return `${n >= 0 ? "+" : ""}${n.toLocaleString("en-IN")}`;
}

export default function LiveHudView({
  gapOutlook,
  timingRadar,
  gapScanBusy,
  triggerGapScan,
  groww,
  growwSyncBusy,
  triggerGrowwSync,
  streamConnected,
  activeSymbol,
  setActiveSymbol,
  indices,
  macro,
  fiiDii,
  fiiBusy,
  triggerFiiRefresh,
  signal,
  activeTrade,
  pendingPlan,
  buyerRadar,
  todayTrades,
  agentThought,
  behaviorSummary,
  aiBrief,
  ocData,
  scanner,
  backtest,
  manualFill,
  setManualFill,
  tradeBusy,
  tradeFeedback,
  handlePlanAction,
  handleManualEnter,
  handleMissedTrade,
  handleManualClose,
  OptionFlowBar,
}) {
  const activeIdxObj = indices.find((x) => x.symbol === activeSymbol) || indices[0] || {};
  const ci = macro?.constituents?.[activeSymbol];
  const topFlow = buyerRadar?.[0];
  const idxSess = behaviorSummary?.todaySession?.indices?.[activeSymbol] || Object.values(behaviorSummary?.todaySession?.indices || {})[0] || null;
  const bSt = behaviorSummary?.stats || {};
  const rows = ocData?.rows || [];
  const atmRow = rows.find((r) => r.tag === "ATM") || rows[Math.floor(rows.length / 2)] || null;

  let maxPe = null;
  let maxCe = null;
  for (const r of rows) {
    if (!maxPe || Number(r.pe_oi || 0) > Number(maxPe.pe_oi || 0)) maxPe = r;
    if (!maxCe || Number(r.ce_oi || 0) > Number(maxCe.ce_oi || 0)) maxCe = r;
  }

  const liveStages = [
    {
      k: `1 · ${activeSymbol}`,
      v: activeIdxObj?.last != null ? `₹${Number(activeIdxObj.last).toLocaleString("en-IN")} (${Number(activeIdxObj.pChange || 0) >= 0 ? "+" : ""}${Number(activeIdxObj.pChange || 0).toFixed(2)}%)` : "--",
      c: Number(activeIdxObj?.change || 0) >= 0 ? "#00D68F" : "#FF6B6B",
      active: true,
    },
    {
      k: "2 · CONST",
      v: ci?.totalStocks ? `${ci.advances}↑/${ci.declines}↓ · ${ci.weightedChangePct >= 0 ? "+" : ""}${ci.weightedChangePct}% · ${ci.futureMoveBias || "--"}` : (idxSess?.lastBehavior || "--"),
      c: String(ci?.futureMoveBias || "").includes("BULL") ? "#00D68F" : String(ci?.futureMoveBias || "").includes("BEAR") ? "#FF6B6B" : "#FECA57",
      active: Boolean(ci?.totalStocks),
    },
    {
      k: "3 · FLOW",
      v: topFlow ? `${topFlow.contract} ${topFlow.buyerPct}%B · ${topFlow.volRatio}xV` : (atmRow ? `CE ${atmRow.ce_buyerPct ?? "--"}% / PE ${atmRow.pe_buyerPct ?? "--"}%` : "--"),
      c: topFlow?.surge ? "#00D68F" : "#48DBFB",
      active: Boolean(topFlow?.surge),
    },
    {
      k: "4 · SHIELD",
      v: `${signal?.regime || idxSess?.lastRegime || "--"} · ${idxSess?.openType || "--"} · ${bSt.trapShieldAccuracyPct != null ? `${bSt.trapShieldAccuracyPct}%` : "--"}`,
      c: "#a29bfe",
      active: bSt.trapShieldAccuracyPct != null,
    },
    {
      k: "5 · CORE",
      v: activeTrade?.status === "OPEN" ? `${activeTrade.contract} ₹${activeTrade.currentLtp}` : pendingPlan ? `PLAN ${pendingPlan.contract} @ ₹${pendingPlan.plannedEntry}` : (signal?.action || "SCANNING"),
      c: activeTrade?.status === "OPEN" || signal?.has_trade ? "#00D68F" : "#FECA57",
      active: Boolean(activeTrade?.status === "OPEN" || signal?.has_trade),
    },
  ];

  const ceBuyPct = atmRow?.ce_buyerPct ?? atmRow?.ce_buyer_pct;
  const ceVolR = atmRow?.ce_volRatio ?? atmRow?.ce_vol_ratio;
  const peBuyPct = atmRow?.pe_buyerPct ?? atmRow?.pe_buyer_pct;
  const peVolR = atmRow?.pe_volRatio ?? atmRow?.pe_vol_ratio;
  const pushers = idxSess?.topPushers || [];
  const pullers = idxSess?.topPullers || [];
  const latestEv = behaviorSummary?.todaySession?.events?.[0] || behaviorSummary?.recentLessons?.[0] || null;
  const scorePct = signal?.score ? Math.min(100, Math.round((Number(signal.score) / 19) * 100)) : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {/* 1. Animated 5-Stage Top Data Pipeline */}
      <EnergyPipeline
        nodes={liveStages}
        leftBadge={
          <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: "0.84rem", fontWeight: 900, background: streamConnected ? "rgba(0,214,143,0.16)" : "rgba(254,202,87,0.16)", color: streamConnected ? "#00D68F" : "#FECA57" }}>
            <span className="led-pulse" style={{ width: 7, height: 7, borderRadius: "50%", background: streamConnected ? "#00D68F" : "#FECA57", marginRight: 6 }} />
            {streamConnected ? "STREAM LIVE" : "SYNCING"}
          </span>
        }
        rightBadge={
          <>
            {(macro?.giftNifty?.last > 0 || gapOutlook?.activePrediction?.giftNifty?.last > 0) && (() => {
              const g = macro?.giftNifty?.last > 0 ? macro.giftNifty : gapOutlook.activePrediction.giftNifty;
              const chg = Number(g.pChange ?? 0);
              return (
                <span
                  title={`Live GIFT Nifty Futures (${g.mktTimeIst || "--"})`}
                  style={{ padding: "3px 10px", borderRadius: 7, fontSize: "0.84rem", fontWeight: 900, background: chg >= 0 ? "rgba(0,214,143,0.14)" : "rgba(255,107,107,0.14)", border: `1px solid ${chg >= 0 ? "rgba(0,214,143,0.35)" : "rgba(255,107,107,0.35)"}`, color: chg >= 0 ? "#00D68F" : "#FF6B6B" }}
                >
                  GIFT {Number(g.last).toLocaleString("en-IN")} ({chg >= 0 ? "+" : ""}{chg}%)
                </span>
              );
            })()}
            <span style={{ padding: "3px 10px", borderRadius: 7, fontSize: "0.84rem", fontWeight: 800, background: "rgba(255,255,255,0.06)", color: Number(macro?.vixChangePct || 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>
              VIX {macro?.indiaVix != null ? `${Number(macro.indiaVix).toFixed(2)} (${Number(macro.vixChangePct || 0) >= 0 ? "+" : ""}${Number(macro.vixChangePct || 0).toFixed(2)}%)` : "--"}
            </span>
            <span style={{ padding: "3px 10px", borderRadius: 7, fontSize: "0.84rem", fontWeight: 800, background: "rgba(255,255,255,0.06)", color: (macro?.fiiDiiBias || fiiDii?.bias) === "BULLISH" ? "#00D68F" : (macro?.fiiDiiBias || fiiDii?.bias) === "BEARISH" ? "#FF6B6B" : "#FECA57" }}>
              FII/DII {macro?.fiiDiiBias || fiiDii?.bias || "--"}
            </span>
            {aiBrief?.headline && (
              <span style={{ padding: "3px 10px", borderRadius: 7, fontSize: "0.84rem", fontWeight: 800, background: "rgba(162,155,254,0.14)", color: "#a29bfe" }}>
                {aiBrief.bias}: {aiBrief.headline}
              </span>
            )}
          </>
        }
      />

      {/* 2. TOP WORKSPACE (Side-by-Side: Signal Core LEFT | Live Indices + 8-Box Microstructure RIGHT) */}
      <div className="hud-live-top">
        {/* LEFT: Execution Signal Core */}
        <div
          className="hud-box"
          style={{
            padding: 14,
            borderColor: signal?.option_type === "CE" ? "rgba(0,214,143,0.5)" : signal?.option_type === "PE" ? "rgba(255,107,107,0.5)" : "rgba(72,219,251,0.28)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          {(!activeTrade || activeTrade.status !== "OPEN") && (
            <div style={{ width: "100%", height: 4, borderRadius: 999, background: "rgba(255,255,255,0.07)", overflow: "hidden" }}>
              <div className="scan-laser" style={{ width: "100%", height: "100%", background: "linear-gradient(90deg, rgba(72,219,251,0.35), rgba(162,155,254,0.9), rgba(0,214,143,0.55))" }} />
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14, flex: "1 1 320px" }}>
              {activeTrade?.status === "OPEN" || signal?.has_trade ? (
                <RadialGauge
                  pct={scorePct || 75}
                  valueText={signal?.score ? `${signal.score}/19` : "LIVE"}
                  label="SIGNAL"
                  color={signal?.option_type === "PE" || activeTrade?.option_type === "PE" ? "#FF6B6B" : "#00D68F"}
                  size={74}
                />
              ) : (
                <div style={{ width: 66, height: 66, borderRadius: "50%", border: "2px dashed rgba(72,219,251,0.65)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }} className="radar-spin">
                  <div style={{ width: 14, height: 14, borderRadius: "50%", background: "#48DBFB", boxShadow: "0 0 14px #48DBFB" }} />
                </div>
              )}

              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", fontSize: "0.8rem", fontFamily: "monospace", marginBottom: 6 }}>
                  <span style={{ padding: "3px 9px", borderRadius: 999, background: "rgba(255,255,255,0.08)", color: "#f1f5f9", fontWeight: 900 }}>
                    {activeTrade?.symbol || signal?.symbol || activeSymbol}
                  </span>
                  {signal?.confidence && (
                    <span style={{ padding: "3px 9px", borderRadius: 999, background: "rgba(72,219,251,0.16)", color: "#48DBFB", fontWeight: 900 }}>{signal.confidence}</span>
                  )}
                  {signal?.playbookRank && (
                    <span style={{ padding: "3px 9px", borderRadius: 999, background: "rgba(0,214,143,0.18)", color: "#00D68F", fontWeight: 900 }}>
                      {signal.playbookRank.grade} #{signal.playbookRank.rank} · PF {signal.playbookRank.profitFactor}
                    </span>
                  )}
                  {signal?.isPreMove && (
                    <span style={{ padding: "3px 9px", borderRadius: 999, background: "rgba(162,155,254,0.24)", color: "#a29bfe", fontWeight: 900 }}>PRE-MOVE</span>
                  )}
                  {signal?.fakeMoveRisk != null && (
                    <span style={{ padding: "3px 9px", borderRadius: 999, background: signal.fakeMoveRisk < 30 ? "rgba(0,214,143,0.16)" : "rgba(254,202,87,0.18)", color: signal.fakeMoveRisk < 30 ? "#00D68F" : "#FECA57", fontWeight: 900 }}>
                      TRAP {signal.fakeMoveRisk}%
                    </span>
                  )}
                  <span style={{ padding: "3px 9px", borderRadius: 999, background: "rgba(108,92,231,0.25)", color: "#c4b5fd", fontWeight: 900 }}>
                    {todayTrades.length + (activeTrade?.status === "OPEN" ? 1 : 0)}/5 TRADES
                  </span>
                  {gapOutlook?.previewPrediction?.indices && (() => {
                    const gp = gapOutlook.previewPrediction;
                    const items = ["NIFTY", "BANKNIFTY", "SENSEX"]
                      .map((sym) => gp.indices?.[sym])
                      .filter(Boolean);
                    if (!items.length) return null;
                    const shortSym = (s) => (s === "BANKNIFTY" ? "BN" : s === "SENSEX" ? "SX" : s);
                    const pCol = (d) => (String(d || "").includes("UP") ? "#00D68F" : String(d || "").includes("DOWN") ? "#FF6B6B" : "#FECA57");
                    const tip = items
                      .map((x) => `${x.symbol}: ${x.direction} ${x.probabilityPct}% (${x.estGapPts >= 0 ? "+" : ""}${x.estGapPts}p) | FUT ${x.factors?.futScore ?? 0} · CDL ${x.factors?.cdlScore ?? 0} · GLB ${x.factors?.globalScore ?? 0}`)
                      .join(" || ");
                    return (
                      <span
                        title={`Pre-3PM Live Tomorrow (${gp.targetSession}) Preview · Scanned ${gp.scannedAt || "--"} || ${tip}`}
                        style={{
                          padding: "3px 9px",
                          borderRadius: 999,
                          background: "rgba(56,189,248,0.12)",
                          border: "1px solid rgba(56,189,248,0.32)",
                          color: "#7dd3fc",
                          fontWeight: 900,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <span>{gapOutlook.activePrediction?.isLocked ? "TMR FIXED" : gapOutlook.visible ? "TMR" : "TMR PRE"}:</span>
                        {items.map((x, idx) => (
                          <span key={x.symbol} style={{ color: pCol(x.direction) }}>
                            {idx > 0 ? "· " : ""}{shortSym(x.symbol)} {x.direction} {x.probabilityPct}% ({x.estGapPts >= 0 ? "+" : ""}{x.estGapPts})
                          </span>
                        ))}
                        {gp.giftNifty?.last > 0 && (
                          <span style={{ color: gp.giftNifty.pChange >= 0 ? "#00D68F" : "#FF6B6B" }}>
                            · GIFT {Math.round(gp.giftNifty.last)} ({gp.giftNifty.pChange >= 0 ? "+" : ""}{gp.giftNifty.pChange}%)
                          </span>
                        )}
                      </span>
                    );
                  })()}
                </div>

                <div style={{
                  fontSize: "1.36rem",
                  fontWeight: 900,
                  lineHeight: 1.2,
                  color: activeTrade?.status === "OPEN" ? (activeTrade.option_type === "CE" ? "#00D68F" : "#FF6B6B") : pendingPlan ? "#48DBFB" : signal?.option_type === "CE" ? "#00D68F" : signal?.option_type === "PE" ? "#FF6B6B" : "#FECA57",
                }}>
                  {activeTrade?.status === "OPEN"
                    ? activeTrade.userConfirmed
                      ? `ACTIVE: ${activeTrade.contract} (${activeTrade.setup})`
                      : `CMP WINDOW: ${activeTrade.contract} @ ₹${activeTrade.entryWindowLow ?? activeTrade.entry}–₹${activeTrade.entryWindowHigh ?? activeTrade.entry}`
                    : pendingPlan
                      ? `PULLBACK PLAN: ${pendingPlan.contract} @ ₹${pendingPlan.plannedEntry ?? pendingPlan.entryZoneHigh} (LTP ₹${pendingPlan.currentLtp})`
                      : signal?.has_trade
                        ? signal.action
                        : signal?.action || "SCANNING LIVE MARKET"}
                </div>

                <div style={{ fontSize: "0.88rem", color: "#cbd5e1", marginTop: 4, fontFamily: "monospace", lineHeight: 1.35 }}>
                  {pendingPlan ? pendingPlan.structureNote : (signal?.has_trade && signal?.reason ? signal.reason : agentThought)}
                </div>

                {signal?.aiVerdict?.summary && (
                  <div style={{ fontSize: "0.84rem", color: "#c4b5fd", marginTop: 4, fontFamily: "monospace", fontWeight: 700 }}>
                    AI {signal.aiVerdict.verdict} ({signal.aiVerdict.confidence}%): {signal.aiVerdict.summary}
                  </div>
                )}

                {signal?.greeks && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8, fontFamily: "monospace", fontSize: "0.84rem", fontWeight: 800 }}>
                    <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(72,219,251,0.12)", color: "#48DBFB" }}>Δ {Number(signal.greeks.delta ?? 0).toFixed(2)}</span>
                    <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(254,202,87,0.12)", color: "#FECA57" }}>Θ {Number(signal.greeks.theta ?? 0).toFixed(1)}</span>
                    <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(162,155,254,0.14)", color: "#c4b5fd" }}>IV {Number(signal.greeks.iv ?? 0).toFixed(1)}%</span>
                    <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(0,214,143,0.12)", color: "#00D68F" }}>SPRD {Number(signal.greeks.spreadPct ?? 0).toFixed(2)}%</span>
                  </div>
                )}
              </div>
            </div>

            <div style={{ fontFamily: "monospace", fontSize: "0.94rem", textAlign: "right", minWidth: 260 }}>
              {activeTrade?.status === "OPEN" ? (
                <div style={{ background: "rgba(6,9,19,0.75)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ fontSize: "1.22rem", fontWeight: 900, color: (activeTrade.lotPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>
                    ₹{activeTrade.currentLtp} · {(activeTrade.lotPnl ?? 0) >= 0 ? "+" : ""}₹{activeTrade.lotPnl} ({activeTrade.pnlPct}%)
                  </div>
                  <div style={{ fontSize: "0.88rem", color: "#cbd5e1", fontWeight: 800, marginTop: 4 }}>
                    SL ₹{activeTrade.sl} | TP1 ₹{activeTrade.tp1} | TP3 ₹{activeTrade.tp3}
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                    <input type="number" step="0.05" value={manualFill} onChange={(e) => setManualFill(e.target.value)} placeholder={`₹${activeTrade.currentLtp ?? activeTrade.entry}`} style={{ width: 98, padding: "6px 8px", borderRadius: 7, border: "1px solid rgba(255,255,255,0.22)", background: "#060913", color: "#f8fafc", fontFamily: "monospace", fontSize: "0.9rem", fontWeight: 800 }} />
                    <button onClick={handleManualEnter} disabled={tradeBusy} style={{ padding: "6px 12px", borderRadius: 7, border: "none", background: "#00D68F", color: "#060913", fontWeight: 900, fontSize: "0.85rem", cursor: "pointer" }}>
                      {activeTrade.userConfirmed ? "UPDATE" : "FILL"}
                    </button>
                    {!activeTrade.userConfirmed && (
                      <button onClick={handleMissedTrade} disabled={tradeBusy} style={{ padding: "6px 12px", borderRadius: 7, border: "1px solid #FECA57", background: "rgba(254,202,87,0.16)", color: "#FECA57", fontWeight: 900, fontSize: "0.85rem", cursor: "pointer" }}>
                        SKIP
                      </button>
                    )}
                    <button onClick={handleManualClose} disabled={tradeBusy} style={{ padding: "6px 12px", borderRadius: 7, border: "1px solid #FF6B6B", background: "rgba(255,107,107,0.2)", color: "#FF6B6B", fontWeight: 900, fontSize: "0.85rem", cursor: "pointer" }}>
                      CLOSE
                    </button>
                  </div>
                </div>
              ) : pendingPlan ? (
                <div style={{ background: "rgba(6,9,19,0.75)", border: "1px solid rgba(72,219,251,0.25)", borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ fontSize: "1.14rem", color: "#48DBFB", fontWeight: 900 }}>ZONE ₹{pendingPlan.entryZoneLow}–₹{pendingPlan.entryZoneHigh}</div>
                  <div style={{ fontSize: "0.88rem", color: "#cbd5e1", fontWeight: 800, marginTop: 4 }}>SL ₹{pendingPlan.sl} | TP1 ₹{pendingPlan.tp1} | TP3 ₹{pendingPlan.tp3}</div>
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
                    <button onClick={() => handlePlanAction("execute")} disabled={tradeBusy} style={{ padding: "6px 12px", borderRadius: 7, border: "none", background: "#48DBFB", color: "#060913", fontWeight: 900, fontSize: "0.85rem", cursor: "pointer" }}>FILL</button>
                    <button onClick={() => handlePlanAction("cancel")} disabled={tradeBusy} style={{ padding: "6px 12px", borderRadius: 7, border: "1px solid #FF6B6B", background: "rgba(255,107,107,0.18)", color: "#FF6B6B", fontWeight: 900, fontSize: "0.85rem", cursor: "pointer" }}>CANCEL</button>
                  </div>
                </div>
              ) : signal?.entry ? (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end", fontSize: "0.98rem", fontWeight: 900 }}>
                  <span style={{ padding: "5px 11px", borderRadius: 8, background: "rgba(72,219,251,0.16)", color: "#48DBFB" }}>E: ₹{signal.entry}</span>
                  <span style={{ padding: "5px 11px", borderRadius: 8, background: "rgba(255,107,107,0.16)", color: "#FF6B6B" }}>SL: ₹{signal.sl}</span>
                  <span style={{ padding: "5px 11px", borderRadius: 8, background: "rgba(0,214,143,0.16)", color: "#00D68F" }}>T1: ₹{signal.tp1}</span>
                  <span style={{ padding: "5px 11px", borderRadius: 8, background: "rgba(0,214,143,0.16)", color: "#00D68F" }}>T3: ₹{signal.tp3}</span>
                </div>
              ) : null}
              {tradeFeedback && <div style={{ fontSize: "0.84rem", color: "#FECA57", fontWeight: 800, marginTop: 4 }}>{tradeFeedback}</div>}
            </div>
          </div>

          {signal?.stages && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 10, fontFamily: "monospace" }}>
              <div style={{ background: "rgba(6,9,19,0.78)", borderRadius: 8, padding: "7px 10px" }}>
                <div style={{ color: "#94a3b8", fontSize: "0.78rem", fontWeight: 800 }}>1 · MACRO</div>
                <div style={{ color: "#f1f5f9", fontSize: "0.9rem", fontWeight: 700, marginTop: 2 }}>{signal.stages.stage1}</div>
              </div>
              <div style={{ background: "rgba(6,9,19,0.78)", borderRadius: 8, padding: "7px 10px" }}>
                <div style={{ color: "#94a3b8", fontSize: "0.78rem", fontWeight: 800 }}>2 · S/R & SMT</div>
                <div style={{ color: "#f1f5f9", fontSize: "0.9rem", fontWeight: 700, marginTop: 2 }}>{signal.stages.stage2}</div>
              </div>
              <div style={{ background: "rgba(6,9,19,0.78)", borderRadius: 8, padding: "7px 10px" }}>
                <div style={{ color: "#94a3b8", fontSize: "0.78rem", fontWeight: 800 }}>3 · EXEC</div>
                <div style={{ color: "#f1f5f9", fontSize: "0.9rem", fontWeight: 700, marginTop: 2 }}>{signal.stages.stage3}</div>
              </div>
              <div style={{ background: "rgba(6,9,19,0.78)", borderRadius: 8, padding: "7px 10px" }}>
                <div style={{ color: "#94a3b8", fontSize: "0.78rem", fontWeight: 800 }}>4 · FLOW</div>
                <div style={{ color: activeTrade?.alert ? "#FECA57" : "#48DBFB", fontSize: "0.9rem", fontWeight: 800, marginTop: 2 }}>{activeTrade?.alert || activeTrade?.orderFlow || signal.stages.stage4}</div>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT (Up-Down Stack): Live Spot Indices + 8-Box Microstructure */}
        <div className="hud-col-stack">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
            {indices.map((idx) => {
              const chg = Number(idx.change ?? 0);
              const pct = Number(idx.pChange ?? 0);
              const up = chg >= 0;
              const isActive = idx.symbol === activeSymbol;
              return (
                <div
                  key={idx.symbol}
                  onClick={() => setActiveSymbol(idx.symbol)}
                  className={`hud-box ${isActive ? "box-live" : ""}`}
                  style={{
                    padding: "11px 13px",
                    cursor: "pointer",
                    background: isActive ? "rgba(72,219,251,0.1)" : undefined,
                    borderColor: isActive ? "#48DBFB" : undefined,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.84rem", fontWeight: 900, color: "#cbd5e1" }}>
                    <span>{idx.name}</span>
                    <span style={{ color: "#94a3b8" }}>{idx.exchange}</span>
                  </div>
                  <div style={{ fontSize: "1.62rem", fontWeight: 900, fontFamily: "monospace", color: up ? "#00D68F" : "#FF6B6B", marginTop: 4, lineHeight: 1.15 }}>
                    {idx.last !== null ? `₹${Number(idx.last).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "--"}
                  </div>
                  <div style={{ fontSize: "0.9rem", fontWeight: 800, fontFamily: "monospace", color: up ? "#00D68F" : "#FF6B6B", marginTop: 3 }}>
                    {up ? "+" : ""}{chg.toFixed(2)} ({up ? "+" : ""}{pct.toFixed(2)}%)
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 8 }}>
            <HudTile label={`${activeSymbol} CE FLOW`} value={ceBuyPct != null ? `${ceBuyPct}% BUY` : (atmRow?.ce_flowTag || "WAIT")} sub={ceVolR != null ? `${ceVolR}x VOL` : `${ocData.trendBias || "SCAN"}`} pct={ceBuyPct ?? 50} color={ceBuyPct != null ? "#00D68F" : "#94a3b8"} pulse={Number(ceBuyPct) >= 58} />
            <HudTile label={`${activeSymbol} PE FLOW`} value={peBuyPct != null ? `${peBuyPct}% BUY` : (atmRow?.pe_flowTag || "WAIT")} sub={peVolR != null ? `${peVolR}x VOL` : `${ocData.trendBias || "SCAN"}`} pct={peBuyPct ?? 50} color={peBuyPct != null ? "#FF6B6B" : "#94a3b8"} pulse={Number(peBuyPct) >= 58} />
            <HudTile label="OI WALLS" value={`${maxPe?.strike ?? "--"} / ${maxCe?.strike ?? "--"}`} sub="SUP / RES" color="#48DBFB" />
            <HudTile label="15M ORB" value={idxSess ? `${idxSess.orbLow}–${idxSess.orbHigh}` : "--"} sub={idxSess ? `${idxSess.openType} (${idxSess.gapPct >= 0 ? "+" : ""}${idxSess.gapPct}%)` : "--"} color="#FECA57" />
            <HudTile label="TRAP SHIELD" value={bSt.trapShieldAccuracyPct != null ? `${bSt.trapShieldAccuracyPct}%` : "--"} sub={`ACTIVE ${behaviorSummary?.activeCounterfactuals || 0}`} pct={bSt.trapShieldAccuracyPct ?? 0} color="#00D68F" />
            <HudTile label="PRE-MOVE" value={bSt.preMoveAccuracyPct != null ? `${bSt.preMoveAccuracyPct}%` : "--"} sub={`${bSt.preMovesConfirmed || 0}/${bSt.preMovesTested || 0} HIT`} pct={bSt.preMoveAccuracyPct ?? 0} color="#a29bfe" />
            <HudTile label="REGIME" value={signal?.regime || idxSess?.lastRegime || "--"} sub={idxSess?.lastBehavior || "--"} color="#48DBFB" />
            <HudTile label="DRIVERS" value={[...pushers.slice(0, 1), ...pullers.slice(0, 1)].join(" ") || "--"} sub={latestEv || "--"} color={pushers.length >= pullers.length ? "#00D68F" : "#FF6B6B"} />
          </div>
        </div>
      </div>

      {/* 3A. Compact Yesterday Prediction Track Strip during Intraday Hours (09:15-14:59) */}
      {!gapOutlook?.visible && (gapOutlook?.lastVerifiedPrediction || gapOutlook?.history?.[0]) && (() => {
        const lv = gapOutlook.lastVerifiedPrediction || gapOutlook.history[0];
        const idxList = lv?.indices ? Object.values(lv.indices) : [{
          symbol: "NIFTY",
          predictedDir: lv.predicted,
          predictedPts: lv.predictedPts,
          prevClose: lv.prevClose,
          actualOpen: lv.actualOpen,
          actualClose: lv.actualClose,
          actualGapPts: lv.actualGapPts,
          actualGapPct: lv.actualGapPct,
          actualDayPts: lv.actualDayPts,
          verdict: lv.verdict,
        }];
        return (
          <div className="hud-box" style={{ padding: "8px 12px", fontFamily: "monospace", borderColor: "rgba(162,155,254,0.32)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: "0.78rem", fontWeight: 900, color: "#c4b5fd" }}>GAP TRACK ({lv.basedOnDate?.slice(5)} → {lv.targetSession?.slice(5)})</span>
                {gapOutlook.accuracyPct != null && (
                  <span style={{ padding: "2px 8px", borderRadius: 999, fontSize: "0.74rem", fontWeight: 900, background: "rgba(0,214,143,0.16)", color: "#00D68F" }}>
                    ACC {gapOutlook.accuracyPct}% ({gapOutlook.hits}/{gapOutlook.totalTracked})
                  </span>
                )}
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: "0.8rem" }}>
                {idxList.map((row) => {
                  const ok = row.verdict === "HIT";
                  return (
                    <span key={row.symbol} style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(6,9,19,0.8)", border: `1px solid ${ok ? "rgba(0,214,143,0.35)" : "rgba(255,107,107,0.35)"}`, color: "#e2e8f0", fontWeight: 800 }}>
                      <strong style={{ color: "#f8fafc" }}>{row.symbol}</strong>: Pred {row.predictedDir} → Open <span style={{ color: (row.actualGapPts ?? 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>{(row.actualGapPts ?? 0) >= 0 ? "+" : ""}{row.actualGapPts ?? "--"} ({row.actualGapPct ?? "--"}%)</span>
                      {row.prevClose != null && row.actualOpen != null ? ` [${row.prevClose}→${row.actualOpen}]` : ""}
                      {row.actualDayPts != null ? ` · Now ${row.actualDayPts >= 0 ? "+" : ""}${row.actualDayPts}` : ""}
                      <strong style={{ marginLeft: 5, color: ok ? "#00D68F" : "#FF6B6B" }}>[{row.verdict}]</strong>
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 3. Conditional Next-Session Gap Banner (Visible ONLY 15:00-15:30 + Closed Market; compact horizontal side-by-side) */}
      {gapOutlook?.visible && (() => {
        const pred = gapOutlook.activePrediction;
        const niftyPred = pred?.niftyPrediction;
        const idxCards = Object.values(pred?.indices || {});
        const cues = pred?.globalCues || [];
        const oil = pred?.crudeOilAnalysis || niftyPred?.oilImpact || null;
        const part = pred?.participantOi || null;
        const emp = gapOutlook.empiricalRelation || null;
        const empAcc = emp?.modelAccuracy || null;
        const isPreClose = gapOutlook.window?.mode === "LIVE_PRE_CLOSE_SCAN";
        const dirColor = (d) => (String(d || "").includes("UP") ? "#00D68F" : String(d || "").includes("DOWN") ? "#FF6B6B" : "#FECA57");
        const effColor = (eff) => (String(eff || "").includes("BULLISH") ? "#00D68F" : String(eff || "").includes("BEARISH") ? "#FF6B6B" : "#94a3b8");
        return (
          <div className={`hud-box ${isPreClose ? "box-live" : ""}`} style={{ padding: 12, fontFamily: "monospace", borderColor: isPreClose ? "rgba(72,219,251,0.55)" : "rgba(162,155,254,0.4)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                {niftyPred && (
                  <RadialGauge
                    pct={niftyPred.probabilityPct}
                    valueText={`${niftyPred.probabilityPct}%`}
                    label={niftyPred.direction}
                    color={dirColor(niftyPred.direction)}
                    size={62}
                  />
                )}
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: "0.82rem", fontWeight: 900, background: isPreClose ? "rgba(72,219,251,0.2)" : "rgba(162,155,254,0.2)", color: isPreClose ? "#48DBFB" : "#c4b5fd" }}>
                      {isPreClose ? "● 3PM LIVE GAP SCAN" : `NEXT SESSION · ${pred?.targetSession || "--"}`}
                    </span>
                    {pred && (
                      <span
                        title={pred.lockedReason || "Locks final decision at 15:25 IST / post-close"}
                        style={{
                          padding: "3px 9px",
                          borderRadius: 6,
                          fontSize: "0.76rem",
                          fontWeight: 900,
                          background: pred.isLocked ? "rgba(0,214,143,0.16)" : "rgba(254,202,87,0.16)",
                          border: `1px solid ${pred.isLocked ? "rgba(0,214,143,0.4)" : "rgba(254,202,87,0.4)"}`,
                          color: pred.isLocked ? "#00D68F" : "#FECA57",
                        }}
                      >
                        {pred.isLocked ? `FIXED CALL · LOCKED ${pred.lockedAtIst || ""}` : "FORMING · LOCKS 15:25 IST"}
                      </span>
                    )}
                    {niftyPred && (
                      <span style={{ color: dirColor(niftyPred.direction), fontWeight: 900, fontSize: "1.1rem" }}>
                        {niftyPred.direction} ({niftyPred.estGapPct >= 0 ? "+" : ""}{niftyPred.estGapPct}%)
                      </span>
                    )}
                    {empAcc?.overallHitPct != null && (
                      <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(72,219,251,0.14)", color: "#48DBFB", fontSize: "0.8rem", fontWeight: 900 }}>
                        {empAcc.daysTested}D EMP {empAcc.overallHitPct}% · HI {empAcc.highConvHitPct}%
                      </span>
                    )}
                    {gapOutlook.accuracyPct != null && (
                      <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(0,214,143,0.16)", color: "#00D68F", fontSize: "0.82rem", fontWeight: 900 }}>
                        ACC {gapOutlook.accuracyPct}% ({gapOutlook.hits}/{gapOutlook.totalTracked})
                      </span>
                    )}
                    {gapOutlook.v4Stats && (
                      <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(56,189,248,0.14)", border: "1px solid rgba(56,189,248,0.28)", color: "#7dd3fc", fontSize: "0.78rem", fontWeight: 900 }}>
                        v4+: {gapOutlook.v4Stats.hits}/{gapOutlook.v4Stats.total}{gapOutlook.v4Stats.accuracyPct != null ? ` · ${gapOutlook.v4Stats.accuracyPct}%` : ""}{gapOutlook.v4Stats.avgPtsError != null ? ` · Avg Err ±${gapOutlook.v4Stats.avgPtsError}p` : ""}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: "0.84rem", color: "#cbd5e1", marginTop: 4 }}>
                    BASE {pred?.basedOnDate || "--"} · SYNC {pred?.scannedAt || "--"} {pred?.aiOutlook ? `· ${pred.aiOutlook}` : ""}
                  </div>
                  {pred?.giftNifty?.last > 0 && (
                    <div style={{ fontSize: "0.75rem", fontWeight: 800, color: pred.giftNifty.spreadVsNiftyPts >= 0 ? "#00D68F" : "#FF6B6B", marginTop: 3 }}>
                      GIFT NIFTY: {Number(pred.giftNifty.last).toLocaleString("en-IN")} ({pred.giftNifty.pChange >= 0 ? "+" : ""}{pred.giftNifty.pChange}% · {pred.giftNifty.spreadVsNiftyPts >= 0 ? "+" : ""}{pred.giftNifty.spreadVsNiftyPts}p vs Close)
                    </div>
                  )}
                  {pred?.isLocked && pred?.liveMonitor?.statusText && (
                    <div style={{ fontSize: "0.74rem", fontWeight: 800, color: pred.liveMonitor.alignedWithLocked ? "#34d399" : "#FECA57", marginTop: 3 }}>
                      OVERNIGHT &amp; NEWS MONITOR ({pred.liveMonitor.syncedAtIst}): {pred.liveMonitor.statusText}
                    </div>
                  )}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <button
                  onClick={() => triggerGapScan()}
                  disabled={gapScanBusy || gapOutlook.isScanning}
                  title={pred?.isLocked ? "Update live news/oil/FII monitor while keeping your fixed next-session decision unchanged" : "Scan latest live market & Moneycontrol news"}
                  style={{ padding: "7px 12px", borderRadius: 8, border: "none", background: gapScanBusy ? "rgba(72,219,251,0.35)" : "#48DBFB", color: "#060913", fontWeight: 900, fontSize: "0.82rem", cursor: gapScanBusy ? "wait" : "pointer" }}
                >
                  {gapScanBusy || gapOutlook.isScanning ? "SCANNING..." : pred?.isLocked ? "SYNC MONITOR" : "RESCAN GAP"}
                </button>
                {pred?.isLocked && (
                  <button
                    onClick={() => triggerGapScan({ unlock: true })}
                    disabled={gapScanBusy || gapOutlook.isScanning}
                    title="Unlock and recalculate/re-fix the official decision for next open"
                    style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid rgba(254,202,87,0.5)", background: "rgba(254,202,87,0.12)", color: "#FECA57", fontWeight: 900, fontSize: "0.78rem", cursor: gapScanBusy ? "wait" : "pointer" }}
                  >
                    RE-FIX
                  </button>
                )}
              </div>
            </div>

            {oil && oil.brentLast != null && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, background: "rgba(6,9,19,0.82)", border: `1px solid ${oil.oilScore >= 4 ? "rgba(0,214,143,0.35)" : oil.oilScore <= -4 ? "rgba(255,107,107,0.35)" : "rgba(255,255,255,0.1)"}`, borderRadius: 9, padding: "8px 12px", marginBottom: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <strong style={{ color: "#FECA57", fontSize: "0.9rem" }}>CRUDE OIL ↔ INDIA</strong>
                  <span style={{ color: "#f8fafc", fontWeight: 900, fontSize: "0.92rem" }}>
                    Brent ${oil.brentLast} (<span style={{ color: oil.brentChg > 0 ? "#00D68F" : oil.brentChg < 0 ? "#FF6B6B" : "#cbd5e1" }}>{oil.brentChg >= 0 ? "+" : ""}{oil.brentChg}%</span>)
                    {oil.wtiLast != null && (
                      <>
                        {" · WTI $"}
                        {oil.wtiLast} (<span style={{ color: oil.wtiChg > 0 ? "#00D68F" : oil.wtiChg < 0 ? "#FF6B6B" : "#cbd5e1" }}>{oil.wtiChg >= 0 ? "+" : ""}{oil.wtiChg}%</span>)
                      </>
                    )}
                    {oil.weekChg != null && (
                      <span style={{ color: oil.weekChg > 0 ? "#00D68F" : oil.weekChg < 0 ? "#FF6B6B" : "#94a3b8", fontSize: "0.78rem", marginLeft: 6 }}>
                        [5D {oil.weekChg >= 0 ? "+" : ""}{oil.weekChg}%]
                      </span>
                    )}
                  </span>
                  <span
                    title="India imports ~85% of crude oil: rising Brent/WTI raises inflation & weakens India gap odds; falling oil helps India."
                    style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.78rem", fontWeight: 900, background: oil.oilScore >= 4 ? "rgba(0,214,143,0.16)" : oil.oilScore <= -4 ? "rgba(255,107,107,0.16)" : "rgba(255,255,255,0.08)", color: oil.oilScore >= 4 ? "#00D68F" : oil.oilScore <= -4 ? "#FF6B6B" : "#cbd5e1" }}
                  >
                    {oil.brentChg > 0 ? "OIL ↑ → " : oil.brentChg < 0 ? "OIL ↓ → " : ""}{oil.indiaBias} ({oil.oilScore >= 0 ? "+" : ""}{oil.oilScore} · BN {oil.bankNiftyOilScore >= 0 ? "+" : ""}{oil.bankNiftyOilScore ?? oil.oilScore})
                  </span>
                </div>
                {oil.empirical?.NIFTY && (
                  <span style={{ fontSize: "0.78rem", color: "#94a3b8", fontWeight: 700 }}>
                    r={emp?.correlations?.BRENT_OIL?.r ?? "--"} · Oil Spike Avg Gap {oil.empirical.NIFTY.spikeAvgGapPct}% | Drop Avg Gap +{Math.abs(oil.empirical.NIFTY.dropAvgGapPct)}% (BN {oil.empirical.BANKNIFTY?.spikeAvgGapPct ?? "--"}%)
                  </span>
                )}
              </div>
            )}

            {(part || pred?.fiiDiiNet != null || macro?.mcDerivative) && (() => {
              const mc = pred?.mcDerivative || macro?.mcDerivative;
              const isCashToday = Boolean(pred?.fiiDiiIsToday ?? fiiDii?.isToday);
              const expDate = pred?.fiiDiiExpectedDate || fiiDii?.expectedDate || "";
              return (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, background: "rgba(6,9,19,0.82)", border: "1px solid rgba(168,85,247,0.3)", borderRadius: 9, padding: "7px 12px", marginBottom: 8, fontSize: "0.78rem" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    <strong style={{ color: "#c084fc" }}>FII · DII · PRO · RETAILER</strong>
                    {pred?.fiiDiiNet != null && (
                      <span style={{ color: pred.fiiDiiNet >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>
                        Cash {pred.fiiDiiDate || "--"} ({isCashToday ? "LIVE" : `PREV · WAIT ${expDate}`}): {fmtSignedCr(pred.fiiDiiNet)} ({pred.fiiDiiBias})
                      </span>
                    )}
                    {mc && (
                      <span style={{ color: "#e2e8f0", fontWeight: 700 }}>
                        FII F&amp;O ({mc.date}):{" "}
                        <span style={{ color: mc.fiiIdxFut >= 0 ? "#00D68F" : "#FF6B6B" }}>IdxFut {fmtSignedCr(mc.fiiIdxFut)}</span>
                        {" · "}
                        <span style={{ color: mc.fiiIdxOpt >= 0 ? "#7dd3fc" : "#fca5a5" }}>IdxOpt {fmtSignedCr(mc.fiiIdxOpt)}</span>
                        {" · "}
                        <span style={{ color: mc.fiiStkFut >= 0 ? "#00D68F" : "#FF6B6B" }}>StkFut {fmtSignedCr(mc.fiiStkFut)}</span>
                      </span>
                    )}
                    {part && (
                      <span style={{ color: "#e2e8f0", fontWeight: 700 }}>
                        NSE OI ({part.date}{part.isToday ? " · LIVE" : " · PREV"}):{" "}
                        <span style={{ color: (part.FII?.futIdxLongPct ?? 50) >= 50 ? "#00D68F" : "#FF6B6B" }}>
                          FII {part.FII?.futIdxLongPct}%L ({fmtSignedNum(part.FII?.futIdxNet)} Δ{fmtSignedNum(part.FII?.futNetDelta)})
                        </span>
                        {" · "}
                        <span style={{ color: (part.DII?.futIdxLongPct ?? 50) >= 50 ? "#00D68F" : "#FF6B6B" }}>
                          DII {part.DII?.futIdxLongPct}%L
                        </span>
                        {" · "}
                        <span style={{ color: (part.PRO?.futIdxLongPct ?? 50) >= 50 ? "#00D68F" : "#FF6B6B" }}>
                          PRO {part.PRO?.futIdxLongPct}%L
                        </span>
                        {" · "}
                        <span style={{ color: (part.RETAILER?.futIdxLongPct ?? 50) >= 50 ? "#7dd3fc" : "#fca5a5" }}>
                          Retail {part.RETAILER?.futIdxLongPct}%L ({fmtSignedNum(part.RETAILER?.futIdxNet)})
                        </span>
                      </span>
                    )}
                  </div>
                  {part && (
                    <span style={{ padding: "2px 8px", borderRadius: 5, fontWeight: 900, background: part.smartScore > 1 ? "rgba(0,214,143,0.14)" : part.smartScore < -1 ? "rgba(255,107,107,0.14)" : "rgba(255,255,255,0.08)", color: part.smartScore > 1 ? "#00D68F" : part.smartScore < -1 ? "#FF6B6B" : "#FECA57" }}>
                      {part.smartBias} ({part.smartScore >= 0 ? "+" : ""}{part.smartScore})
                    </span>
                  )}
                </div>
              );
            })()}

            {idxCards.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(270px, 1fr))", gap: 10, marginBottom: 8 }}>
                {idxCards.map((c) => {
                  const fc = c.factors || {};
                  const fut = c.futures;
                  const cons = c.consensus;
                  const cdl = c.candlePatternAnalysis;
                  const cdlClues = Array.isArray(cdl?.clues) ? cdl.clues : [];
                  return (
                    <div key={c.symbol} style={{ background: "rgba(6,9,19,0.78)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "10px 12px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <strong style={{ color: "#f8fafc", fontSize: "1rem" }}>{c.symbol}</strong>
                        <span style={{ color: dirColor(c.direction), fontWeight: 900, fontSize: "0.94rem" }}>
                          {c.direction} · {c.probabilityPct}% ({c.estGapPts >= 0 ? "+" : ""}{c.estGapPts}{c.estOpenSpot ? ` → ${c.estOpenSpot}` : ""})
                        </span>
                      </div>
                      <div style={{ fontSize: "0.78rem", color: "#cbd5e1", marginTop: 4, marginBottom: 4 }}>
                        SPOT {c.closeSpot ?? "--"} · CLS {c.closePosPct}% · 5D {c.weekRetPct >= 0 ? "+" : ""}{c.weekRetPct}% · OI PCR {c.pcr}{c.volPcr != null ? ` · VolPCR ${c.volPcr}` : ""}{c.maxPeStrike && c.maxCeStrike ? ` · Walls ${c.maxPeStrike}/${c.maxCeStrike}` : ""}
                      </div>
                      {cons && (
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 4, fontSize: "0.71rem", fontWeight: 800, background: cons.isSingleFactorOnly || cons.isSplitConflict ? "rgba(254,202,87,0.1)" : "rgba(56,189,248,0.08)", border: `1px solid ${cons.isSingleFactorOnly || cons.isSplitConflict ? "rgba(254,202,87,0.28)" : "rgba(56,189,248,0.2)"}`, borderRadius: 6, padding: "3px 7px", marginBottom: 5, color: cons.isSingleFactorOnly || cons.isSplitConflict ? "#FECA57" : "#7dd3fc" }}>
                          <span>6-PILLAR: {cons.tag}</span>
                          <span>{cons.bullPillars}↑ · {cons.bearPillars}↓ · {cons.neutralPillars}—</span>
                        </div>
                      )}
                      {fut && (
                        <div style={{ fontSize: "0.75rem", fontWeight: 800, color: fut.futScore >= 2 ? "#00D68F" : fut.futScore <= -2 ? "#FF6B6B" : "#FECA57", background: "rgba(255,255,255,0.04)", borderRadius: 6, padding: "4px 7px", marginBottom: 6 }}>
                          {fut.buildupType} · Fut ₹{fut.futLtp} (Basis {fut.futBasis >= 0 ? "+" : ""}{fut.futBasis} / Δ3P {fut.basisDelta3pm >= 0 ? "+" : ""}{fut.basisDelta3pm}) · OI 1D {fut.futOiDayChgPct >= 0 ? "+" : ""}{fut.futOiDayChgPct}% (@3P {fut.futOiAfter3Pct >= 0 ? "+" : ""}{fut.futOiAfter3Pct}%) · Buy {fut.futBuyPct}%{fut.after3WriterBias && fut.after3WriterBias !== "BALANCED" ? ` · ${fut.after3WriterBias}` : ""}
                        </div>
                      )}
                      {(cdlClues.length > 0 || cdl?.trapGuard || (cdl?.topBullTimings?.length > 0)) && (() => {
                        const conf = cdl?.confluence;
                        const bullBest = cdl?.topBullTimings || [];
                        const bearBest = cdl?.topBearTimings || [];
                        const matched = cdl?.matchedDates || [];
                        return (
                          <div style={{ background: "rgba(15,23,42,0.72)", border: "1px solid rgba(56,189,248,0.2)", borderRadius: 6, padding: "6px 8px", marginBottom: 6 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.68rem", fontWeight: 800, color: "#93c5fd", marginBottom: 4, gap: 4, flexWrap: "wrap" }}>
                              <span>CANDLE TIMINGS ({cdl?.sessionsTested ?? 0}d VAULT{conf?.weekday ? ` · ${conf.weekday} ${conf.weekdayUpPct}%↑/${conf.weekdayDnPct}%↓` : ""})</span>
                              <span style={{ color: (cdl?.candleScore ?? 0) > 0 ? "#00D68F" : (cdl?.candleScore ?? 0) < 0 ? "#FF6B6B" : "#94a3b8" }}>
                                {conf?.dir && conf.dir !== "NEUTRAL" ? `${conf.dir} ${conf.dir === "BULLISH" ? conf.bullAligned : conf.bearAligned}x${conf.historicalHitPct ? ` (${conf.historicalHitPct}%)` : ""} · ` : ""}
                                CDL {(cdl?.candleScore ?? 0) >= 0 ? "+" : ""}{cdl?.candleScore ?? 0}
                              </span>
                            </div>
                            {cdlClues.length > 0 && (
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 4 }}>
                                {cdlClues.map((clue, idx) => {
                                  const eff = String(clue.effect || "").toUpperCase();
                                  const isBull = eff.includes("BULL") || eff.includes("UP");
                                  const isBear = eff.includes("BEAR") || eff.includes("DOWN") || eff.includes("DN");
                                  const isWarn = eff.includes("TRAP") || eff.includes("WARN");
                                  const pillColor = isWarn ? "#FECA57" : isBull ? "#00D68F" : isBear ? "#FF6B6B" : "#cbd5e1";
                                  const pillBg = isWarn ? "rgba(254,202,87,0.12)" : isBull ? "rgba(0,214,143,0.12)" : isBear ? "rgba(255,107,107,0.12)" : "rgba(148,163,184,0.12)";
                                  return (
                                    <span
                                      key={`${clue.time}-${idx}`}
                                      title={clue.note || `${clue.time} ${clue.status}`}
                                      style={{ fontSize: "0.66rem", fontWeight: 800, color: pillColor, background: pillBg, border: `1px solid ${pillColor}33`, borderRadius: 4, padding: "2px 5px" }}
                                    >
                                      {clue.role ? `${clue.role} ` : ""}{clue.time} {clue.status} {clue.hitProbPct != null ? `${clue.hitProbPct}%` : ""}
                                      {clue.edgeVsBasePct != null ? ` (${clue.edgeVsBasePct >= 0 ? "+" : ""}${clue.edgeVsBasePct}%)` : ""}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                            {(bullBest.length > 0 || bearBest.length > 0) && (
                              <div style={{ fontSize: "0.64rem", color: "#cbd5e1", lineHeight: 1.35, marginBottom: matched.length > 0 || cdl?.trapGuard ? 3 : 0 }}>
                                {bullBest.length > 0 && (
                                  <span style={{ color: "#34d399", marginRight: 6 }}>
                                    G↑: {bullBest.map((b) => `${b.time}(${b.hitProbPct}%/OOS ${b.oosPct}%)`).join(" · ")}
                                  </span>
                                )}
                                {bearBest.length > 0 && (
                                  <span style={{ color: "#f87171" }}>
                                    R↓: {bearBest.map((b) => `${b.time}(${b.hitProbPct}%/OOS ${b.oosPct}%)`).join(" · ")}
                                  </span>
                                )}
                              </div>
                            )}
                            {matched.length > 0 && (
                              <div style={{ fontSize: "0.64rem", fontWeight: 700, color: "#a5b4fc", marginBottom: cdl?.trapGuard ? 3 : 0 }}>
                                MATCH DAYS: {matched.map((m) => `${m.d0.slice(5)}[${m.slot}]→${m.gapPts >= 0 ? "+" : ""}${Math.round(m.gapPts)}p`).join(" · ")}
                              </div>
                            )}
                            {cdl?.trapGuard && (() => {
                              const noTrap = String(cdl.trapGuard).toLowerCase().startsWith("no ");
                              return (
                                <div style={{ fontSize: "0.66rem", fontWeight: 800, color: noTrap ? "#94a3b8" : "#FECA57" }}>
                                  {noTrap ? "✓" : "⚠"} {cdl.trapGuard}
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })()}
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(0, 1fr))", gap: 3 }}>
                        <FactorSpark label="CLS" score={fc.closeScore} />
                        <FactorSpark label="TRD" score={fc.trendScore} />
                        <FactorSpark label="FII" score={fc.fiiScore} />
                        <FactorSpark label="PT" score={fc.partScore} />
                        <FactorSpark label="OI" score={fc.oiScore} />
                        <FactorSpark label="FUT" score={fc.futScore} />
                        <FactorSpark label="CDL" score={fc.cdlScore} />
                        <FactorSpark label="NWS" score={fc.newsScore} />
                        <FactorSpark label="GFT" score={fc.giftScore} />
                        <FactorSpark label="OIL" score={fc.oilScore} />
                        <FactorSpark label="GLB" score={fc.globalScore} />
                        <FactorSpark label="VIX" score={fc.vixScore} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {cues.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(158px, 1fr))", gap: 8, marginBottom: 8 }}>
                {cues.map((g) => (
                  <div key={g.key} style={{ background: "rgba(6,9,19,0.75)", border: `1px solid ${g.activeInScore === false ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.1)"}`, borderRadius: 8, padding: "6px 9px", opacity: g.activeInScore === false ? 0.68 : 1 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.75rem", fontWeight: 800 }}>
                      <span style={{ color: "#94a3b8" }}>{g.label}</span>
                      <span style={{ color: "#64748b" }}>r={g.rGap ?? 0}</span>
                    </div>
                    <div style={{ color: g.pChange >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 900, fontSize: "0.94rem", marginTop: 2 }}>
                      {g.last ?? "--"} ({g.pChange >= 0 ? "+" : ""}{g.pChange}%)
                    </div>
                    <div style={{ fontSize: "0.72rem", fontWeight: 900, color: effColor(g.indiaEffect), marginTop: 2 }}>
                      {g.indiaEffect || "--"}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {(() => {
              const mcNews = pred?.moneycontrolNews || macro?.moneycontrolNews;
              if (!mcNews || !(mcNews.headlines?.length || mcNews.hotCauses?.length)) return null;
              const nColor = mcNews.sentimentBias === "BULLISH" ? "#00D68F" : mcNews.sentimentBias === "BEARISH" ? "#FF6B6B" : "#FECA57";
              return (
                <div style={{ background: "rgba(6,9,19,0.82)", border: "1px solid rgba(56,189,248,0.28)", borderRadius: 9, padding: "8px 12px", marginBottom: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong style={{ color: "#38bdf8", fontSize: "0.84rem" }}>MONEYCONTROL NEWS &amp; CAUSE-EFFECT</strong>
                      {mcNews.totalScanned > 0 && (
                        <span style={{ fontSize: "0.72rem", color: "#94a3b8", fontWeight: 700 }}>
                          {(mcNews.sectionsOk || []).join(" · ")} ({mcNews.totalScanned} articles · {mcNews.syncedAtIst || "--"})
                        </span>
                      )}
                    </div>
                    <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.75rem", fontWeight: 900, background: `${nColor}20`, color: nColor }}>
                      {mcNews.sentimentBias} ({mcNews.newsScore >= 0 ? "+" : ""}{mcNews.newsScore})
                      {mcNews.bullCount != null ? ` · ${mcNews.bullCount}↑ / ${mcNews.bearCount}↓` : ""}
                    </span>
                  </div>
                  {mcNews.aiSynthesis?.marketImpactSummary && (
                    <div style={{ fontSize: "0.77rem", color: "#e2e8f0", fontWeight: 700, marginBottom: 6, padding: "5px 8px", background: "rgba(56,189,248,0.08)", borderRadius: 6, borderLeft: `3px solid ${nColor}` }}>
                      {mcNews.aiSynthesis.marketImpactSummary}
                      {mcNews.aiSynthesis.keyLevelsFromNews ? ` · Levels: ${mcNews.aiSynthesis.keyLevelsFromNews}` : ""}
                    </div>
                  )}
                  {(mcNews.hotCauses || []).length > 0 && (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 6, marginBottom: mcNews.headlines?.length ? 6 : 0 }}>
                      {mcNews.hotCauses.slice(0, 4).map((c, idx) => {
                        const cc = c.bias === "BULLISH" ? "#00D68F" : c.bias === "BEARISH" ? "#FF6B6B" : "#FECA57";
                        return (
                          <div key={`mc-cause-${idx}`} style={{ background: "rgba(15,23,42,0.7)", border: `1px solid ${cc}33`, borderRadius: 6, padding: "5px 8px", fontSize: "0.73rem" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, color: cc, marginBottom: 2 }}>
                              <span>{c.theme}</span>
                              <span>{c.bias} ({c.count}x)</span>
                            </div>
                            <div style={{ color: "#cbd5e1", lineHeight: 1.3 }}>{c.causeEffect}</div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {(mcNews.headlines || []).length > 0 && (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 6 }}>
                      {mcNews.headlines.slice(0, 4).map((h, i) => {
                        const hc = h.impactBias === "BULLISH" ? "#00D68F" : h.impactBias === "BEARISH" ? "#FF6B6B" : "#94a3b8";
                        return (
                          <div key={`mc-hl-${i}`} style={{ background: "rgba(15,23,42,0.55)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 6, padding: "5px 8px", fontSize: "0.72rem" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", gap: 6, marginBottom: 2 }}>
                              <span style={{ color: "#7dd3fc", fontWeight: 900 }}>[{h.sectionLabel || h.section}]</span>
                              <span style={{ color: hc, fontWeight: 900 }}>{h.impactBias} ({h.impactScore >= 0 ? "+" : ""}{h.impactScore})</span>
                            </div>
                            <a href={h.url} target="_blank" rel="noreferrer" style={{ color: "#f8fafc", fontWeight: 700, textDecoration: "none", display: "block", lineHeight: 1.3 }}>
                              {h.title}
                            </a>
                            <div style={{ color: "#94a3b8", marginTop: 2, lineHeight: 1.25 }}>↳ {h.causeEffect}</div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {(pred?.economicNews?.length > 0 || gapOutlook.history?.length > 0 || gapOutlook.recentGapDays?.length > 0) && (
              <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 8, fontSize: "0.8rem" }}>
                {gapOutlook.history?.length > 0 && (
                  <div style={{ marginBottom: 8 }}>
                    <div style={{ color: "#c4b5fd", fontWeight: 900, fontSize: "0.78rem", marginBottom: 5, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                      <span>TRACKED PREDICTION VERIFICATION (PREDICTED vs EXACT PREV CLOSE → NEXT 09:15 OPEN & CLOSE)</span>
                      {gapOutlook.v4Stats && (
                        <span style={{ color: "#7dd3fc", fontSize: "0.74rem" }}>
                          v4+: {gapOutlook.v4Stats.hits}/{gapOutlook.v4Stats.total}
                          {gapOutlook.v4Stats.accuracyPct != null ? ` · ${gapOutlook.v4Stats.accuracyPct}%` : ""}
                          {gapOutlook.v4Stats.avgPtsError != null ? ` · Avg Err ±${gapOutlook.v4Stats.avgPtsError}p` : ""}
                        </span>
                      )}
                    </div>
                    {gapOutlook.factorLearning?.weights && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", background: "rgba(15,23,42,0.72)", border: "1px solid rgba(168,85,247,0.22)", borderRadius: 7, padding: "5px 9px", marginBottom: 6, fontSize: "0.7rem" }}>
                        <strong style={{ color: "#c084fc" }}>SELF-LEARNING WEIGHTS:</strong>
                        {Object.values(gapOutlook.factorLearning.weights).map((w) => {
                          const c = w.status === "THROTTLED" ? "#FF6B6B" : w.status === "BOOSTED" ? "#00D68F" : "#cbd5e1";
                          return (
                            <span
                              key={w.id}
                              title={`${w.label}: ${w.hits}/${w.total} worked (${w.accPct ?? "--"}%) → weight ${w.multiplier}x`}
                              style={{ padding: "1px 6px", borderRadius: 4, background: "rgba(255,255,255,0.05)", border: `1px solid ${c}33`, color: c, fontWeight: 800 }}
                            >
                              {w.id} {w.multiplier}x{w.accPct != null ? ` (${w.accPct}%)` : ""}
                            </span>
                          );
                        })}
                        {gapOutlook.factorLearning.throttledPillars?.length > 0 && (
                          <span style={{ color: "#FECA57", fontWeight: 800 }}>
                            · THROTTLED: {gapOutlook.factorLearning.throttledPillars.join(", ")}
                          </span>
                        )}
                      </div>
                    )}
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: 6 }}>
                      {gapOutlook.history.slice(0, 6).map((h, i) => {
                        const rowsIdx = h.indices ? Object.values(h.indices) : [{
                          symbol: "NIFTY",
                          predictedDir: h.predicted,
                          predictedPts: h.predictedPts,
                          prevClose: h.prevClose,
                          actualOpen: h.actualOpen,
                          actualClose: h.actualClose,
                          actualGapPts: h.actualGapPts,
                          actualGapPct: h.actualGapPct,
                          actualDayPts: h.actualDayPts,
                          verdict: h.verdict,
                        }];
                        return (
                          <div key={`gh-${i}`} style={{ background: "rgba(6,9,19,0.78)", border: `1px solid ${h.verdict === "HIT" ? "rgba(0,214,143,0.28)" : "rgba(255,107,107,0.28)"}`, borderRadius: 8, padding: "7px 10px" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, marginBottom: 4 }}>
                              <span style={{ color: "#f8fafc" }}>{h.basedOnDate?.slice(5)} → {h.targetSession?.slice(5)}</span>
                              <span style={{ color: h.verdict === "HIT" ? "#00D68F" : "#FF6B6B" }}>
                                {h.verdict}{h.indexTotal ? ` (${h.indexHits}/${h.indexTotal})` : ""}
                              </span>
                            </div>
                            {rowsIdx.map((r) => (
                              <div key={r.symbol} style={{ display: "flex", justifyContent: "space-between", gap: 6, color: "#cbd5e1", fontSize: "0.75rem", padding: "2px 0" }}>
                                <span>
                                  <strong style={{ color: "#e2e8f0" }}>{r.symbol}</strong> {r.predictedDir} ({r.predictedPts >= 0 ? "+" : ""}{r.predictedPts ?? "--"})
                                </span>
                                <span style={{ color: (r.actualGapPts ?? 0) >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>
                                  {r.prevClose != null ? `${r.prevClose}→${r.actualOpen}` : ""} ({(r.actualGapPts ?? 0) >= 0 ? "+" : ""}{r.actualGapPts} pts / {r.actualGapPct}%)
                                  {r.actualDayPts != null ? ` · Cls ${r.actualDayPts >= 0 ? "+" : ""}${r.actualDayPts}` : ""}
                                </span>
                              </div>
                            ))}
                            {h.failureAutopsy && (
                              <div style={{ marginTop: 4, paddingTop: 4, borderTop: "1px solid rgba(255,255,255,0.06)", fontSize: "0.69rem", color: h.verdict === "MISS" ? "#fca5a5" : "#86efac", fontWeight: 700 }}>
                                {h.verdict === "MISS" ? "⚠ " : "✓ "}{h.failureAutopsy}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {(pred?.economicNews || []).map((n, idx) => (
                    <span key={`en-${idx}`} style={{ background: "rgba(72,219,251,0.1)", color: "#e2e8f0", padding: "3px 9px", borderRadius: 6 }}>• {n}</span>
                  ))}
                  {(gapOutlook.recentGapDays || []).slice(0, 6).map((d) => (
                    <span key={d.date} style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(255,255,255,0.05)", color: d.gapType === "GAP_UP" ? "#00D68F" : d.gapType === "GAP_DOWN" ? "#FF6B6B" : "#cbd5e1", fontWeight: 700 }}>
                      {d.date.slice(5)} {d.gapType} ({d.gapPct >= 0 ? "+" : ""}{d.gapPct}%)
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* 3C. Institutional Timing Flow Radar (Live Diff at Discovered Key Timings vs Normal Bars) */}
      {timingRadar && (() => {
        const watched = timingRadar.watchedSlotsBySymbol?.[activeSymbol] || [];
        const base = timingRadar.normalBaselines?.[activeSymbol];
        const snaps = timingRadar.activeSnapshots || [];
        const verified = timingRadar.recentVerified || [];
        const ls = timingRadar.learnedSummary || {};
        if (!watched.length && !snaps.length && !verified.length) return null;

        const verdictColor = (v) =>
          v === "INSTITUTIONAL_ACCUMULATION"
            ? "#00D68F"
            : v === "INSTITUTIONAL_DISTRIBUTION"
              ? "#FF6B6B"
              : v === "QUIET_MOVE"
                ? "#94a3b8"
                : "#FECA57";

        return (
          <div
            className="hud-box"
            style={{
              padding: "11px 14px",
              marginBottom: 10,
              border: "1px solid rgba(56,189,248,0.28)",
              background: "linear-gradient(135deg, rgba(15,23,42,0.92), rgba(6,9,19,0.94))",
              fontFamily: "monospace",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span className="pulse-dot" style={{ background: "#38bdf8" }} />
                <strong style={{ color: "#e0f2fe", fontSize: "0.92rem", letterSpacing: "0.4px" }}>
                  INSTITUTIONAL TIMING RADAR ({timingRadar.isToday ? "LIVE DIFF vs NORMAL BARS" : timingRadar.activeDate})
                </strong>
                {watched.length > 0 && (
                  <span style={{ fontSize: "0.72rem", fontWeight: 800, color: "#7dd3fc", background: "rgba(56,189,248,0.12)", padding: "2px 8px", borderRadius: 5 }}>
                    {activeSymbol} WATCH: {watched.join(" · ")}
                  </span>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: "0.74rem", fontWeight: 900 }}>
                {ls.bigPlayerVerified > 0 && (
                  <span style={{ padding: "2px 8px", borderRadius: 5, background: "rgba(0,214,143,0.14)", color: "#00D68F" }}>
                    BIG PLAYER ACC: {ls.bigPlayerAccPct}% ({ls.bigPlayerHits}/{ls.bigPlayerVerified})
                  </span>
                )}
                {ls.quietVerified > 0 && (
                  <span style={{ padding: "2px 8px", borderRadius: 5, background: "rgba(148,163,184,0.14)", color: "#cbd5e1" }}>
                    QUIET MOVE ACC: {ls.quietAccPct}% ({ls.quietHits}/{ls.quietVerified})
                  </span>
                )}
                {ls.totalVerified > 0 && (
                  <span style={{ padding: "2px 8px", borderRadius: 5, background: "rgba(196,181,253,0.14)", color: "#c4b5fd" }}>
                    OVERALL: {ls.accuracyPct}% ({ls.totalHits}/{ls.totalVerified})
                  </span>
                )}
              </div>
            </div>

            {base && (
              <div style={{ fontSize: "0.74rem", color: "#94a3b8", background: "rgba(255,255,255,0.03)", borderRadius: 6, padding: "5px 9px", marginBottom: 8 }}>
                <strong style={{ color: "#cbd5e1" }}>{activeSymbol} NORMAL-BAR BASELINE ({base.n} bars on {base.date}):</strong>{" "}
                OptVol {base.avgOptVolRatio}x · FutBuy {base.avgFutBuyPct}% · Basis {base.avgFutBasis >= 0 ? "+" : ""}{base.avgFutBasis} · PE-CE OI {base.avgPeMinusCeOiL >= 0 ? "+" : ""}{base.avgPeMinusCeOiL}L · HW {base.avgHwPct >= 0 ? "+" : ""}{base.avgHwPct}%
              </div>
            )}

            {snaps.length > 0 ? (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(265px, 1fr))", gap: 8 }}>
                {snaps.map((s) => {
                  const dv = s.deltaVsNormal || {};
                  const vc = verdictColor(s.bigPlayerVerdict);
                  return (
                    <div key={s.id} style={{ background: "rgba(6,9,19,0.8)", border: `1px solid ${vc}38`, borderRadius: 8, padding: "8px 10px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                        <span style={{ fontWeight: 900, fontSize: "0.86rem", color: "#f8fafc" }}>
                          {s.symbol} {s.slotTime} <span style={{ color: "#7dd3fc", fontSize: "0.72rem" }}>[{s.role}]</span>
                        </span>
                        <span style={{ fontSize: "0.74rem", fontWeight: 900, color: s.color === "GREEN" ? "#00D68F" : "#FF6B6B" }}>
                          {s.color} · ₹{s.spotClose}
                        </span>
                      </div>
                      <div style={{ fontSize: "0.72rem", fontWeight: 900, color: vc, marginBottom: 4 }}>
                        {s.bigPlayerVerdict} ({s.orderFlowScore >= 0 ? "+" : ""}{s.orderFlowScore}) · {s.futBuildup}
                      </div>
                      <div style={{ fontSize: "0.69rem", color: "#cbd5e1", lineHeight: 1.4 }}>
                        OptVol {s.optVolRatio}x (<span style={{ color: (dv.volDiffX ?? 0) >= 0.2 ? "#00D68F" : "#94a3b8" }}>{(dv.volDiffX ?? 0) >= 0 ? "+" : ""}{dv.volDiffX}x</span>) · FutBuy {s.futBuyPct}% ({(dv.futBuyShiftPct ?? 0) >= 0 ? "+" : ""}{dv.futBuyShiftPct}%) · OI Δ {(dv.oiFlowShiftL ?? 0) >= 0 ? "+" : ""}{dv.oiFlowShiftL}L · Basis Δ {(dv.futBasisShift ?? 0) >= 0 ? "+" : ""}{dv.futBasisShift}
                      </div>
                      <div style={{ fontSize: "0.66rem", color: s.verification?.status === "VERIFIED" ? (s.verification.hit ? "#00D68F" : "#FF6B6B") : "#64748b", fontWeight: 800, marginTop: 4 }}>
                        {s.verification?.status === "VERIFIED"
                          ? `${s.verification.hit ? "HIT" : "MISS"} Next Open: ${s.verification.actualGapPts >= 0 ? "+" : ""}${s.verification.actualGapPts} pts (${s.verification.actualGapPct}%)`
                          : `NORMAL ${dv.normalBarsSeen ?? 0}b tracked · Pending Next 09:15 Open`}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{ fontSize: "0.76rem", color: "#94a3b8" }}>
                Scanning live 5m bars against normal baseline ({base?.n || 0} normal bars measured) — order-flow deltas log automatically as each watched slot closes.
              </div>
            )}

            {verified.length > 0 && !snaps.some((x) => x.verification?.status === "VERIFIED") && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 7, paddingTop: 6, borderTop: "1px solid rgba(255,255,255,0.06)", fontSize: "0.68rem" }}>
                {verified.slice(0, 5).map((v) => (
                  <span key={`rv-${v.id}`} style={{ padding: "2px 7px", borderRadius: 4, background: v.verification?.hit ? "rgba(0,214,143,0.12)" : "rgba(255,107,107,0.12)", color: v.verification?.hit ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>
                    {v.date.slice(5)} {v.symbol} {v.slotTime} {v.bigPlayerVerdict === "INSTITUTIONAL_ACCUMULATION" ? "ACC" : v.bigPlayerVerdict === "INSTITUTIONAL_DISTRIBUTION" ? "DIST" : "FLOW"} → {v.verification?.actualGapPts >= 0 ? "+" : ""}{v.verification?.actualGapPts}p ({v.verification?.hit ? "HIT" : "MISS"})
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* 4. Side-by-Side Row: Buyer Flow Radar + Today Signals */}
      {(buyerRadar.length > 0 || todayTrades.length > 0) && (
        <div className={buyerRadar.length > 0 && todayTrades.length > 0 ? "hud-split-2" : undefined}>
          {buyerRadar.length > 0 && (
            <div className="hud-box" style={{ padding: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <span style={{ fontWeight: 900, fontSize: "1rem", color: "#00D68F", fontFamily: "monospace" }}>BUYER FLOW RADAR</span>
                <span style={{ fontSize: "0.84rem", fontWeight: 800, fontFamily: "monospace", color: "#48DBFB" }}>
                  {ocData.trendBias === "BULLISH" ? "CE ATM+3 OTM" : ocData.trendBias === "BEARISH" ? "PE ATM+3 OTM" : "CE/PE ATM+3 OTM"}
                </span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8, fontFamily: "monospace" }}>
                {buyerRadar.slice(0, 6).map((item) => (
                  <div key={item.contract} onClick={() => setActiveSymbol(item.symbol)} style={{ background: item.surge ? "rgba(0,214,143,0.09)" : "rgba(6,9,19,0.75)", border: `1px solid ${item.surge ? "rgba(0,214,143,0.45)" : "rgba(255,255,255,0.1)"}`, borderRadius: 10, padding: "10px 12px", cursor: "pointer" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.96rem", fontWeight: 900 }}>
                      <span style={{ color: item.option_type === "CE" ? "#00D68F" : "#FF6B6B" }}>{item.contract}</span>
                      <span style={{ color: "#f8fafc" }}>₹{Number(item.ltp).toFixed(2)}</span>
                    </div>
                    <OptionFlowBar buyerPct={item.buyerPct} volRatio={item.volRatio} surge={item.surge} flowTag={item.flowTag} support={item.optSupport} resistance={item.optResistance} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {todayTrades.length > 0 && (
            <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
              <div style={{ fontSize: "1rem", fontWeight: 900, color: "#c4b5fd", marginBottom: 10 }}>TODAY SIGNALS ({todayTrades.length}/5)</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8 }}>
                {todayTrades.map((t) => (
                  <div key={t.id} style={{ background: "rgba(6,9,19,0.75)", border: `1px solid ${(t.lotPnl ?? 0) >= 0 ? "rgba(0,214,143,0.32)" : "rgba(255,107,107,0.32)"}`, borderRadius: 9, padding: "9px 11px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, fontSize: "0.94rem" }}>
                      <span style={{ color: "#f8fafc" }}>{t.contract}</span>
                      <span style={{ color: (t.lotPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>{(t.lotPnl ?? 0) >= 0 ? "+" : ""}₹{t.lotPnl} ({t.pnlPct}%)</span>
                    </div>
                    <div style={{ color: "#cbd5e1", fontSize: "0.84rem", marginTop: 4 }}>{t.entryTime}→{t.exitTime} · ₹{t.entry}→₹{t.exitPrice} · {t.status}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. Side-by-Side Row: Option Chain LEFT | Constituents + Scanner + Backtest + FII/DII RIGHT */}
      <div className="hud-chain-split">
        {/* LEFT: Live Option Chain */}
        <div className="hud-box" style={{ padding: 14, overflowX: "auto" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8, fontFamily: "monospace" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontWeight: 900, fontSize: "1.04rem", color: "#f8fafc" }}>{activeSymbol} OPTION CHAIN</span>
              <span style={{ fontSize: "0.84rem", fontWeight: 900, padding: "3px 10px", borderRadius: 999, background: ocData.trendBias === "BULLISH" ? "rgba(0,214,143,0.18)" : ocData.trendBias === "BEARISH" ? "rgba(255,107,107,0.18)" : "rgba(254,202,87,0.16)", color: ocData.trendBias === "BULLISH" ? "#00D68F" : ocData.trendBias === "BEARISH" ? "#FF6B6B" : "#FECA57" }}>
                {ocData.trendBias || "NEUTRAL"}
              </span>
              {(ocData.note || macro?.feedError) && (
                <span style={{ fontSize: "0.82rem", fontWeight: 900, padding: "3px 10px", borderRadius: 8, background: "rgba(255,107,107,0.2)", color: "#FF6B6B", border: "1px solid rgba(255,107,107,0.45)" }}>
                  {ocData.note || macro?.feedError}
                </span>
              )}
            </div>
            <div style={{ fontSize: "0.9rem", fontWeight: 800, color: "#48DBFB" }}>SPOT ₹{ocData.spot ? Number(ocData.spot).toFixed(2) : "--"} · EXP {ocData.expiry || "--"}</div>
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "center", fontFamily: "monospace", fontSize: "0.94rem" }}>
            <thead>
              <tr style={{ color: "#94a3b8", fontSize: "0.82rem", fontWeight: 900, borderBottom: "1px solid rgba(255,255,255,0.12)" }}>
                <th style={{ padding: 8 }}>CE OI</th>
                <th style={{ padding: 8 }}>CE FLOW</th>
                <th style={{ padding: 8 }}>CE LTP</th>
                <th style={{ padding: 8 }}>STRIKE</th>
                <th style={{ padding: 8 }}>PE LTP</th>
                <th style={{ padding: 8 }}>PE FLOW</th>
                <th style={{ padding: 8 }}>PE OI</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const ceTag = r.ce_tag || (ocData.atm ? (r.strike < ocData.atm ? "ITM" : r.strike === ocData.atm ? "ATM" : "OTM") : r.tag);
                const peTag = r.pe_tag || (ocData.atm ? (r.strike > ocData.atm ? "ITM" : r.strike === ocData.atm ? "ATM" : "OTM") : r.tag);
                const ceActive = r.ce_active !== undefined ? r.ce_active : ceTag !== "ITM";
                const peActive = r.pe_active !== undefined ? r.pe_active : peTag !== "ITM";
                const isAtm = r.tag === "ATM" || ceTag === "ATM" || peTag === "ATM";
                const ceBg = ceTag === "ITM" ? "rgba(180,125,45,0.08)" : ceActive ? "rgba(0,214,143,0.05)" : "transparent";
                const peBg = peTag === "ITM" ? "rgba(180,125,45,0.08)" : peActive ? "rgba(255,107,107,0.05)" : "transparent";
                return (
                  <tr key={r.strike} style={{ background: isAtm ? "rgba(72,219,251,0.13)" : "transparent", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                    <td style={{ padding: 8, background: ceBg, opacity: ceActive ? 1 : 0.6 }}>
                      <div style={{ fontWeight: 800, fontSize: "0.94rem" }}>{fmtOI(r.ce_oi)}</div>
                      <div>{fmtChg(r.ce_chg_oi)}</div>
                    </td>
                    <td style={{ padding: 8, minWidth: 165, background: ceBg, opacity: ceActive ? 1 : 0.55 }}>
                      <div style={{ fontSize: "0.84rem", fontWeight: 700 }}>{fmtOI(r.ce_vol)} <span style={{ color: "#94a3b8" }}>IV:{r.ce_iv != null ? `${Number(r.ce_iv).toFixed(1)}%` : "--"}</span></div>
                      {ceActive ? <OptionFlowBar buyerPct={r.ce_buyerPct} volRatio={r.ce_volRatio} surge={r.ce_surge} flowTag={r.ce_flowTag} support={r.ce_support} resistance={r.ce_resistance} /> : <span style={{ fontSize: "0.78rem", color: "#94a3b8" }}>{ceTag}</span>}
                    </td>
                    <td style={{ padding: 8, background: ceBg, color: "#00D68F", fontWeight: 900, fontSize: "1.06rem", opacity: ceActive ? 1 : 0.7 }}>{r.ce_ltp !== null ? `₹${Number(r.ce_ltp).toFixed(2)}` : "--"}</td>
                    <td style={{ padding: 8, fontWeight: 900 }}>
                      <div style={{ fontSize: "1.08rem" }}>{r.strike} {isAtm && <span style={{ fontSize: "0.76rem", padding: "2px 6px", borderRadius: 999, background: "rgba(72,219,251,0.22)", color: "#48DBFB" }}>ATM</span>}</div>
                      <div style={{ fontSize: "0.8rem", color: "#94a3b8" }}>PCR {r.pcr != null ? r.pcr.toFixed(2) : "--"}</div>
                    </td>
                    <td style={{ padding: 8, background: peBg, color: "#FF6B6B", fontWeight: 900, fontSize: "1.06rem", opacity: peActive ? 1 : 0.7 }}>{r.pe_ltp !== null ? `₹${Number(r.pe_ltp).toFixed(2)}` : "--"}</td>
                    <td style={{ padding: 8, minWidth: 165, background: peBg, opacity: peActive ? 1 : 0.55 }}>
                      <div style={{ fontSize: "0.84rem", fontWeight: 700 }}>{fmtOI(r.pe_vol)} <span style={{ color: "#94a3b8" }}>IV:{r.pe_iv != null ? `${Number(r.pe_iv).toFixed(1)}%` : "--"}</span></div>
                      {peActive ? <OptionFlowBar buyerPct={r.pe_buyerPct} volRatio={r.pe_volRatio} surge={r.pe_surge} flowTag={r.pe_flowTag} support={r.pe_support} resistance={r.pe_resistance} /> : <span style={{ fontSize: "0.78rem", color: "#94a3b8" }}>{peTag}</span>}
                    </td>
                    <td style={{ padding: 8, background: peBg, opacity: peActive ? 1 : 0.6 }}>
                      <div style={{ fontWeight: 800, fontSize: "0.94rem" }}>{fmtOI(r.pe_oi)}</div>
                      <div>{fmtChg(r.pe_chg_oi)}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* RIGHT (Up-Down Stack): Constituents + Scanner + Setups + FII/DII */}
        <div className="hud-col-stack">
          {ci && ci.totalStocks > 0 && (
            <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontWeight: 900, fontSize: "1rem", color: "#f8fafc" }}>{activeSymbol} CONSTITUENTS ({ci.totalStocks})</span>
                  <span style={{ fontSize: "0.82rem", fontWeight: 900, padding: "3px 9px", borderRadius: 999, background: "rgba(72,219,251,0.16)", color: "#48DBFB" }}>
                    {String(ci.futureMoveBias || "").replace(/_/g, " ")} ({ci.weightedChangePct >= 0 ? "+" : ""}{ci.weightedChangePct}%)
                  </span>
                </div>
                <span style={{ fontSize: "0.86rem", fontWeight: 800, color: "#cbd5e1" }}>{ci.advances}↑ / {ci.declines}↓</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8 }}>
                {(ci.pushers || []).map((s) => (
                  <HudTile key={`p-${s.symbol}`} label={`${s.symbol} · BUY ${s.buyPct}%`} value={`+${s.pChange}% (₹${s.last})`} sub={`VWAP ${s.vwapDiffPct >= 0 ? "+" : ""}${s.vwapDiffPct}%`} pct={s.buyPct} color="#00D68F" pulse={s.nearHigh} />
                ))}
                {(ci.pullers || []).map((s) => (
                  <HudTile key={`d-${s.symbol}`} label={`${s.symbol} · BUY ${s.buyPct}%`} value={`${s.pChange}% (₹${s.last})`} sub={`VWAP ${s.vwapDiffPct >= 0 ? "+" : ""}${s.vwapDiffPct}%`} pct={s.buyPct} color="#FF6B6B" pulse={s.nearLow} />
                ))}
              </div>
            </div>
          )}

          <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
              <span style={{ fontSize: "1rem", fontWeight: 900, color: "#FECA57" }}>SCANNER</span>
              <span style={{ fontSize: "0.84rem", color: "#94a3b8", fontWeight: 700 }}>{scanner.lastScan}</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))", gap: 8 }}>
              {(indices.length ? indices.map((i) => i.symbol) : Object.keys(scanner.results || {})).map((sym) => {
                const s = scanner.results?.[sym];
                return <HudTile key={sym} label={sym} value={s?.action || "SCANNING"} sub={s?.regime ? `${s.regime} · ${s.trendBias || "--"}` : null} color={s?.has_trade ? (s.option_type === "CE" ? "#00D68F" : "#FF6B6B") : "#cbd5e1"} pulse={Boolean(s?.has_trade)} />;
              })}
            </div>
          </div>

          <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
            <div style={{ fontSize: "1rem", fontWeight: 900, color: "#c4b5fd", marginBottom: 8 }}>{activeSymbol} SETUPS</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))", gap: 8 }}>
              {backtest.map((b) => (
                <HudTile key={b.setup} label={b.setup} value={`${b.netR >= 0 ? "+" : ""}${b.netR}R`} sub={`${b.trades}T · ${b.winRate}%`} pct={b.winRate} color={b.netR >= 0 ? "#00D68F" : "#FF6B6B"} />
              ))}
            </div>
          </div>

          {(() => {
            const cashDate = fiiDii.date || macro?.fiiDiiDate || null;
            const expDate = fiiDii.expectedDate || macro?.fiiDiiExpectedDate || "";
            const cashIsToday = Boolean(fiiDii.isToday ?? macro?.fiiDiiIsToday);
            const part = fiiDii.participantOi || macro?.participantOi || gapOutlook?.activePrediction?.participantOi || null;
            const partIsToday = Boolean(fiiDii.partIsToday ?? part?.isToday);
            const mcDeriv = fiiDii.mcDerivative || macro?.mcDerivative || null;
            const srcTag = fiiDii.source ? String(fiiDii.source).toUpperCase() : "";
            const statusText =
              cashIsToday && partIsToday
                ? `LIVE ${cashDate}`
                : cashIsToday
                  ? `CASH LIVE ${cashDate} · F&O WAIT ${expDate}`
                  : `PREV ${cashDate || part?.date || "--"} · WAITING ${expDate || "TODAY"}`;
            const statusColor = cashIsToday && partIsToday ? "#00D68F" : cashIsToday ? "#48DBFB" : "#FECA57";

            return (
              <div className="hud-box" style={{ padding: 14, fontFamily: "monospace" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ fontSize: "0.98rem", fontWeight: 900, color: "#48DBFB" }}>FII · DII · PRO · RETAILER</span>
                    <span
                      title={srcTag ? `Primary source: ${srcTag} · Synced ${fiiDii.syncedAtIst || "--"}` : ""}
                      style={{ padding: "2px 8px", borderRadius: 6, fontSize: "0.74rem", fontWeight: 900, background: `${statusColor}22`, border: `1px solid ${statusColor}55`, color: statusColor }}
                    >
                      {statusText}{srcTag ? ` · ${srcTag}` : ""}
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {fiiDii.bias && (
                      <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: "0.8rem", fontWeight: 900, background: fiiDii.bias === "BULLISH" ? "rgba(0,214,143,0.18)" : "rgba(255,107,107,0.18)", color: fiiDii.bias === "BULLISH" ? "#00D68F" : "#FF6B6B" }}>
                        {fiiDii.bias} ({fiiDii.totalNet >= 0 ? "+" : ""}{fiiDii.totalNet})
                      </span>
                    )}
                    {triggerFiiRefresh && (
                      <button
                        onClick={triggerFiiRefresh}
                        disabled={fiiBusy}
                        style={{ padding: "3px 9px", borderRadius: 6, border: "1px solid rgba(72,219,251,0.45)", background: fiiBusy ? "rgba(72,219,251,0.22)" : "rgba(72,219,251,0.12)", color: "#48DBFB", fontWeight: 900, fontSize: "0.74rem", cursor: fiiBusy ? "wait" : "pointer", fontFamily: "monospace" }}
                      >
                        {fiiBusy ? "SYNCING..." : "REFRESH"}
                      </button>
                    )}
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
                  {(fiiDii.rows || []).slice(0, 4).map((f, i) => (
                    <HudTile
                      key={`cash-${i}`}
                      label={`${f.category || "CASH"} (${f.date || cashDate || "--"})`}
                      value={`₹${f.netValue ?? "--"}Cr`}
                      sub={f.buyValue != null ? `B:₹${f.buyValue} · S:₹${f.sellValue}` : "Provisional Cash Net"}
                      color={Number(f.netValue) >= 0 ? "#00D68F" : "#FF6B6B"}
                    />
                  ))}
                  {mcDeriv && (
                    <>
                      <HudTile
                        label={`FII IDX FUT (${mcDeriv.date})`}
                        value={fmtSignedCr(mcDeriv.fiiIdxFut)}
                        sub="Moneycontrol F&O"
                        color={mcDeriv.fiiIdxFut >= 0 ? "#00D68F" : "#FF6B6B"}
                      />
                      <HudTile
                        label={`FII IDX OPT (${mcDeriv.date})`}
                        value={fmtSignedCr(mcDeriv.fiiIdxOpt)}
                        sub={`StkF ${fmtSignedCr(mcDeriv.fiiStkFut)}`}
                        color={mcDeriv.fiiIdxOpt >= 0 ? "#7dd3fc" : "#fca5a5"}
                      />
                    </>
                  )}
                </div>

                {part && (
                  <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: 6, fontSize: "0.74rem" }}>
                      <span style={{ color: "#c084fc", fontWeight: 900 }}>
                        NSE F&amp;O PARTICIPANT OI ({part.date}{part.prevDate ? ` vs ${part.prevDate}` : ""}) · {partIsToday ? "LIVE TODAY" : `PREV · WAIT ${part.targetDate || expDate}`}
                      </span>
                      <span style={{ fontWeight: 900, color: part.smartScore > 1 ? "#00D68F" : part.smartScore < -1 ? "#FF6B6B" : "#FECA57" }}>
                        {part.smartBias} ({part.smartScore >= 0 ? "+" : ""}{part.smartScore})
                      </span>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
                      {[
                        { label: "FII F&O", data: part.FII, isRetail: false },
                        { label: "DII F&O", data: part.DII, isRetail: false },
                        { label: "PRO F&O", data: part.PRO, isRetail: false },
                        { label: "RETAILER (CLIENT)", data: part.RETAILER, isRetail: true },
                      ]
                        .filter((x) => x.data)
                        .map((item) => {
                          const d = item.data;
                          const isLong = (d.futIdxLongPct ?? 50) >= 50;
                          const color = item.isRetail ? (isLong ? "#7dd3fc" : "#fca5a5") : isLong ? "#00D68F" : "#FF6B6B";
                          return (
                            <HudTile
                              key={item.label}
                              label={item.label}
                              value={`${d.futIdxLongPct}%L (${fmtSignedNum(d.futIdxNet)})`}
                              sub={`Δ:${fmtSignedNum(d.futNetDelta)} · C:${fmtSignedNum(d.optIdxCallNet)} · P:${fmtSignedNum(d.optIdxPutNet)}`}
                              pct={d.futIdxLongPct}
                              color={color}
                            />
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {groww && groww.configured && (
            <div className="hud-box" style={{ padding: 14, fontFamily: "monospace", borderColor: groww.connected ? "rgba(0,214,143,0.34)" : "rgba(255,107,107,0.34)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: "1rem", fontWeight: 900, color: "#00D68F" }}>GROWW BROKER</span>
                  <span style={{ padding: "2px 9px", borderRadius: 999, fontSize: "0.78rem", fontWeight: 900, background: groww.connected ? "rgba(0,214,143,0.18)" : "rgba(255,107,107,0.18)", color: groww.connected ? "#00D68F" : "#FF6B6B" }}>
                    {groww.connected ? `${groww.sessionName || "LIVE"} · 200 OK` : "DISCONNECTED"}
                  </span>
                  <span style={{ padding: "2px 8px", borderRadius: 6, fontSize: "0.76rem", fontWeight: 900, background: groww.dataApiEnabled ? "rgba(72,219,251,0.18)" : "rgba(254,202,87,0.16)", color: groww.dataApiEnabled ? "#48DBFB" : "#FECA57" }}>
                    {groww.dataApiEnabled ? "DATA + GREEKS ON" : "DATA 403 · PORTFOLIO ON"}
                  </span>
                </div>
                <button
                  onClick={triggerGrowwSync}
                  disabled={growwSyncBusy}
                  style={{ padding: "5px 12px", borderRadius: 7, border: "none", background: growwSyncBusy ? "rgba(0,214,143,0.35)" : "#00D68F", color: "#060913", fontWeight: 900, fontSize: "0.8rem", cursor: growwSyncBusy ? "wait" : "pointer" }}
                >
                  {growwSyncBusy ? "SYNCING..." : "SYNC GROWW"}
                </button>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 8 }}>
                <HudTile label="CLEAR CASH" value={`₹${Number(groww.clearCash ?? 0).toLocaleString("en-IN")}`} sub={`UCC ${groww.uccMasked || "--"}`} color="#00D68F" />
                <HudTile label="FNO MARGIN" value={`₹${Number(groww.fnoMarginUsed ?? 0).toLocaleString("en-IN")}`} sub={`Collat ₹${Number(groww.collateralAvailable ?? 0).toLocaleString("en-IN")}`} color="#48DBFB" />
                <HudTile label="FNO POS / ORD" value={`${groww.openPositionsCount ?? 0} OPEN · ${groww.ordersCount ?? 0} ORD`} sub={groww.segments?.join("·") || "--"} color="#FECA57" />
              </div>
              {groww.dataApiNote && (
                <div style={{ marginTop: 8, fontSize: "0.78rem", color: "#94a3b8", lineHeight: 1.4 }}>
                  {groww.dataApiNote}{groww.syncedToAiCount > 0 ? ` · Synced ${groww.syncedToAiCount} real fills to AI` : ""} · Sync {groww.lastSyncAt || "--"}
                </div>
              )}
              {Array.isArray(groww.positions) && groww.positions.length > 0 && (
                <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {groww.positions.slice(0, 4).map((p, i) => (
                    <span key={i} style={{ padding: "3px 8px", borderRadius: 6, background: "rgba(6,9,19,0.8)", border: "1px solid rgba(255,255,255,0.08)", fontSize: "0.78rem", color: p.realizedPnl >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>
                      {p.tradingSymbol} · Qty {p.quantity} · ₹{p.realizedPnl}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
