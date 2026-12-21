import { useEffect, useRef, useState } from "react";
import { AutoScanTerminal, EnergyPipeline, FactorSpark, HudTile, RadialGauge } from "./HudWidgets.jsx";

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

  const [scanLogs, setScanLogs] = useState([]);
  const sigRef = useRef({});
  useEffect(() => {
    const pushEvent = (key, tag, msg, metric, color) => {
      const sig = `${msg}|${metric}`;
      if (sigRef.current[key] === sig) return;
      sigRef.current[key] = sig;
      const ts = new Date().toLocaleTimeString("en-IN", { hour12: false });
      setScanLogs((prev) => [{ id: `${key}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ts, tag, msg, metric, color }, ...prev].slice(0, 36));
    };

    const ap = gapOutlook?.activePrediction;
    const np = ap?.niftyPrediction;
    if (np) {
      pushEvent(
        "gap",
        "GAP",
        `${ap.basedOnDate}→${ap.targetSession} ${ap.isLocked ? "LOCKED" : "FORMING"}: ${np.direction} (${np.probabilityPct}%)`,
        `${np.estGapPts >= 0 ? "+" : ""}${np.estGapPts}p`,
        String(np.direction || "").includes("UP") ? "#00D68F" : String(np.direction || "").includes("DOWN") ? "#FF6B6B" : "#FECA57"
      );
    }
    if (ap?.liveMonitor?.statusText) {
      pushEvent(
        "monitor",
        "GAP",
        `LIVE MONITOR (${ap.liveMonitor.syncedAtIst}): ${ap.liveMonitor.statusText}`,
        `${ap.liveMonitor.overnightPts >= 0 ? "+" : ""}${ap.liveMonitor.overnightPts ?? "--"}p`,
        ap.liveMonitor.alignedWithLocked ? "#34d399" : "#FECA57"
      );
    }
    const gift = macro?.giftNifty || ap?.giftNifty;
    if (gift?.last > 0) {
      pushEvent(
        "gift",
        "GIFT",
        `GIFT Nifty ₹${Number(gift.last).toLocaleString("en-IN")} (${gift.mktTimeIst || "--"})`,
        `${gift.pChange >= 0 ? "+" : ""}${gift.pChange}%`,
        Number(gift.pChange) >= 0 ? "#00D68F" : "#FF6B6B"
      );
    }
    const oil = ap?.crudeOilAnalysis;
    if (oil?.brentLast != null) {
      const bChg = Number(oil.brentChg ?? 0);
      pushEvent(
        "oil",
        "GIFT",
        `Brent $${oil.brentLast} (${bChg >= 0 ? "+" : ""}${bChg}%) · ${oil.indiaBias}`,
        `OIL ${oil.oilScore >= 0 ? "+" : ""}${oil.oilScore}`,
        bChg >= 0 ? "#00D68F" : "#FF6B6B"
      );
    }
    const mc = ap?.moneycontrolNews || macro?.moneycontrolNews;
    if (mc?.topHeadline || mc?.headlines?.[0]?.title) {
      const hl = mc.topHeadline || mc.headlines[0].title;
      pushEvent(
        "news",
        "NEWS",
        `${mc.sentimentBias}: ${hl.slice(0, 92)}${hl.length > 92 ? "…" : ""}`,
        `NWS ${mc.newsScore >= 0 ? "+" : ""}${mc.newsScore}`,
        mc.sentimentBias === "BULLISH" ? "#00D68F" : mc.sentimentBias === "BEARISH" ? "#FF6B6B" : "#FECA57"
      );
    }
    const part = fiiDii?.participantOi || macro?.participantOi || ap?.participantOi;
    if (part?.FII || fiiDii?.totalNet != null) {
      const cashStr = fiiDii?.date ? `Cash ${fiiDii.date} ${fmtSignedCr(fiiDii.totalNet)}` : "";
      const oiStr = part?.FII ? `FII ${part.FII.futIdxLongPct}%L · Retail ${part.RETAILER?.futIdxLongPct}%L` : "";
      pushEvent(
        "inst",
        "INST",
        `${cashStr}${cashStr && oiStr ? " · " : ""}${oiStr}`,
        part?.smartBias || fiiDii?.bias || "--",
        (part?.smartScore ?? 0) >= 0 ? "#00D68F" : "#FF6B6B"
      );
    }
    const sc = scanner?.results?.[activeSymbol];
    if (sc?.regime || topFlow?.contract) {
      const scStr = sc ? `${activeSymbol} ${sc.regime || "--"} · ${sc.action || "SCANNING"}` : activeSymbol;
      const flStr = topFlow ? `${topFlow.contract} ${topFlow.buyerPct}%B (${topFlow.volRatio}x)` : "";
      pushEvent(
        "flow",
        "FLOW",
        `${scStr}${flStr ? ` | ${flStr}` : ""}`,
        activeTrade?.status === "OPEN" ? `₹${activeTrade.currentLtp}` : pendingPlan ? `PLAN ₹${pendingPlan.plannedEntry}` : "LIVE",
        sc?.has_trade || topFlow?.surge ? "#00D68F" : "#48DBFB"
      );
    }
  }, [activeSymbol, indices, macro, fiiDii, gapOutlook, timingRadar, scanner, buyerRadar, activeTrade, pendingPlan]);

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
            {aiBrief?.headline && (() => {
              const bCol = aiBrief.bias === "BULLISH" ? "#00D68F" : aiBrief.bias === "BEARISH" ? "#FF6B6B" : "#c4b5fd";
              return (
                <span
                  title={`${aiBrief.fiiDiiTakeaway || ""} ${aiBrief.indexPreference || ""} (${aiBrief.date || ""} · ${aiBrief.model || "ai"})`.trim()}
                  style={{ padding: "3px 10px", borderRadius: 7, fontSize: "0.84rem", fontWeight: 800, background: `${bCol}18`, border: `1px solid ${bCol}40`, color: bCol }}
                >
                  {aiBrief.bias}: {aiBrief.headline}
                </span>
              );
            })()}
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
                  {signal?.mindDecision && (() => {
                    const md = signal.mindDecision;
                    const mc = md.verdict === "ENTER_NOW" ? "#00D68F" : md.verdict === "WAIT_CONFIRM" ? "#FECA57" : "#FF6B6B";
                    return (
                      <span
                        title={`Human-Brain 6-Pillar Gate · ${md.thesis} | Invalidation: ${md.invalidation}`}
                        style={{ padding: "3px 9px", borderRadius: 999, background: `${mc}22`, border: `1px solid ${mc}55`, color: mc, fontWeight: 900 }}
                      >
                        MIND {md.conviction}% · {md.verdict}
                      </span>
                    );
                  })()}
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

                {signal?.mindDecision?.pillars && (() => {
                  const p = signal.mindDecision.pillars;
                  const bars = [
                    { k: "NAR", v: p.narrative, max: 20 },
                    { k: "LDR", v: p.leadership, max: 20 },
                    { k: "TAPE", v: p.optionTape, max: 20 },
                    { k: "OI", v: p.oiRunway, max: 15 },
                    { k: "MEM", v: p.liveMemory, max: 15 },
                    { k: "RISK", v: p.riskSizing, max: 10 },
                  ];
                  return (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 7, fontFamily: "monospace", fontSize: "0.74rem", fontWeight: 800 }}>
                      {bars.map((b) => {
                        const pct = Math.round(((b.v || 0) / b.max) * 100);
                        const col = pct >= 70 ? "#00D68F" : pct >= 45 ? "#FECA57" : "#FF6B6B";
                        return (
                          <span key={b.k} style={{ padding: "2px 7px", borderRadius: 5, background: `${col}18`, border: `1px solid ${col}40`, color: col }}>
                            {b.k} {b.v}/{b.max}
                          </span>
                        );
                      })}
                      <span style={{ padding: "2px 7px", borderRadius: 5, background: "rgba(148,163,184,0.12)", color: "#cbd5e1" }}>
                        RISK ₹{Number(signal.mindDecision.lotRiskRs || 0).toLocaleString("en-IN")}
                      </span>
                    </div>
                  );
                })()}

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

      {/* 3. Visual Next-Session Gap Decision Hero + 3 Index Cards + Always-On Animated Auto-Scan Log Terminal */}
      {gapOutlook?.visible && (() => {
        const pred = gapOutlook.activePrediction;
        const niftyPred = pred?.niftyPrediction;
        const idxCards = Object.values(pred?.indices || {});
        const oil = pred?.crudeOilAnalysis || niftyPred?.oilImpact || null;
        const part = pred?.participantOi || null;
        const gift = pred?.giftNifty || macro?.giftNifty || null;
        const mcNews = pred?.moneycontrolNews || macro?.moneycontrolNews || null;
        const isPreClose = gapOutlook.window?.mode === "LIVE_PRE_CLOSE_SCAN";
        const dirColor = (d) => (String(d || "").includes("UP") ? "#00D68F" : String(d || "").includes("DOWN") ? "#FF6B6B" : "#FECA57");

        return (
          <div className={`hud-box ${isPreClose ? "box-live" : ""}`} style={{ padding: 12, fontFamily: "monospace", borderColor: isPreClose ? "rgba(72,219,251,0.55)" : "rgba(162,155,254,0.42)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                {niftyPred && (
                  <RadialGauge
                    pct={niftyPred.probabilityPct}
                    valueText={`${niftyPred.probabilityPct}%`}
                    label={niftyPred.direction}
                    color={dirColor(niftyPred.direction)}
                    size={64}
                  />
                )}
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                    <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: "0.84rem", fontWeight: 900, background: isPreClose ? "rgba(72,219,251,0.2)" : "rgba(162,155,254,0.2)", color: isPreClose ? "#48DBFB" : "#c4b5fd" }}>
                      {isPreClose ? "● 3PM LIVE SCAN" : `NEXT OPEN · ${pred?.targetSession || "--"}`}
                    </span>
                    {pred && (
                      <span
                        title={pred.lockedReason || "Locks at 15:25 IST"}
                        style={{
                          padding: "3px 9px",
                          borderRadius: 6,
                          fontSize: "0.8rem",
                          fontWeight: 900,
                          background: pred.isLocked ? "rgba(0,214,143,0.16)" : "rgba(254,202,87,0.16)",
                          border: `1px solid ${pred.isLocked ? "rgba(0,214,143,0.45)" : "rgba(254,202,87,0.45)"}`,
                          color: pred.isLocked ? "#00D68F" : "#FECA57",
                        }}
                      >
                        {pred.isLocked ? `FIXED · ${pred.lockedAtIst || ""}` : "FORMING · LOCKS 15:25"}
                      </span>
                    )}
                    {niftyPred && (
                      <span style={{ color: dirColor(niftyPred.direction), fontWeight: 900, fontSize: "1.14rem" }}>
                        {niftyPred.direction} ({niftyPred.estGapPts >= 0 ? "+" : ""}{niftyPred.estGapPts}p / {niftyPred.estGapPct >= 0 ? "+" : ""}{niftyPred.estGapPct}%)
                      </span>
                    )}
                    {gapOutlook.v4Stats && (
                      <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(56,189,248,0.14)", border: "1px solid rgba(56,189,248,0.3)", color: "#7dd3fc", fontSize: "0.8rem", fontWeight: 900 }}>
                        v4+ {gapOutlook.v4Stats.hits}/{gapOutlook.v4Stats.total}{gapOutlook.v4Stats.accuracyPct != null ? ` · ${gapOutlook.v4Stats.accuracyPct}%` : ""}
                      </span>
                    )}
                  </div>

                  {/* Dynamic Key Driver Pills (Clean visual badges, zero verbose prose) */}
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 6, fontSize: "0.8rem", fontWeight: 800 }}>
                    {gift?.last > 0 && (
                      <span style={{ padding: "2px 8px", borderRadius: 5, background: "rgba(255,255,255,0.06)", color: gift.pChange >= 0 ? "#00D68F" : "#FF6B6B" }}>
                        GIFT {Math.round(gift.last).toLocaleString("en-IN")} ({gift.pChange >= 0 ? "+" : ""}{gift.pChange}%)
                      </span>
                    )}
                    {oil?.brentLast != null && (() => {
                      const bChg = Number(oil.brentChg ?? 0);
                      const oScore = Number(oil.oilScore ?? 0);
                      return (
                        <span
                          title={oil.note || "Brent Crude live price (positive moves in green); India impact score shown separately"}
                          style={{ padding: "2px 8px", borderRadius: 5, background: "rgba(255,255,255,0.06)", color: bChg >= 0 ? "#00D68F" : "#FF6B6B" }}
                        >
                          BRENT ${oil.brentLast} ({bChg >= 0 ? "+" : ""}{bChg}%)
                          {oScore !== 0 && (
                            <span style={{ marginLeft: 5, color: oScore > 0 ? "#00D68F" : "#FF6B6B", fontSize: "0.74rem" }}>
                              · IND {oScore > 0 ? "+" : ""}{oScore}
                            </span>
                          )}
                        </span>
                      );
                    })()}
                    {mcNews && (
                      <span style={{ padding: "2px 8px", borderRadius: 5, background: "rgba(255,255,255,0.06)", color: mcNews.sentimentBias === "BULLISH" ? "#00D68F" : mcNews.sentimentBias === "BEARISH" ? "#FF6B6B" : "#FECA57" }}>
                        NEWS {mcNews.sentimentBias} ({mcNews.newsScore >= 0 ? "+" : ""}{mcNews.newsScore})
                      </span>
                    )}
                    {part && (
                      <span style={{ padding: "2px 8px", borderRadius: 5, background: "rgba(168,85,247,0.16)", color: "#d8b4fe" }}>
                        OI {part.date?.slice(5)}: FII {part.FII?.futIdxLongPct}%L · RET {part.RETAILER?.futIdxLongPct}%L
                      </span>
                    )}
                    {pred?.liveMonitor?.statusText && (
                      <span style={{ padding: "2px 8px", borderRadius: 5, background: pred.liveMonitor.alignedWithLocked ? "rgba(0,214,143,0.14)" : "rgba(254,202,87,0.16)", color: pred.liveMonitor.alignedWithLocked ? "#34d399" : "#FECA57" }}>
                        ● {pred.liveMonitor.statusText}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <button
                  onClick={() => triggerGapScan()}
                  disabled={gapScanBusy || gapOutlook.isScanning}
                  style={{ padding: "7px 13px", borderRadius: 8, border: "none", background: gapScanBusy ? "rgba(72,219,251,0.35)" : "#48DBFB", color: "#060913", fontWeight: 900, fontSize: "0.84rem", cursor: gapScanBusy ? "wait" : "pointer" }}
                >
                  {gapScanBusy || gapOutlook.isScanning ? "SCANNING..." : pred?.isLocked ? "SYNC MONITOR" : "RESCAN GAP"}
                </button>
                {pred?.isLocked && (
                  <button
                    onClick={() => triggerGapScan({ unlock: true })}
                    disabled={gapScanBusy || gapOutlook.isScanning}
                    style={{ padding: "7px 11px", borderRadius: 8, border: "1px solid rgba(254,202,87,0.5)", background: "rgba(254,202,87,0.12)", color: "#FECA57", fontWeight: 900, fontSize: "0.8rem", cursor: gapScanBusy ? "wait" : "pointer" }}
                  >
                    RE-FIX
                  </button>
                )}
              </div>
            </div>

            {idxCards.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 10 }}>
                {idxCards.map((c) => {
                  const liveMonSym = pred?.liveMonitor?.factorsBySymbol?.[c.symbol] || null;
                  const fc = liveMonSym ? { ...(c.factors || {}), ...liveMonSym } : (c.factors || {});
                  const liveIdx = indices.find((x) => x.symbol === c.symbol);
                  const displaySpot = !isPreClose && liveIdx?.last > 0 ? liveIdx.last : (c.closeSpot ?? liveIdx?.last ?? "--");
                  const fut = c.futures;
                  const cons = c.consensus;
                  return (
                    <div key={c.symbol} style={{ background: "rgba(6,9,19,0.8)", border: `1px solid ${dirColor(c.direction)}35`, borderRadius: 10, padding: "10px 12px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                        <strong style={{ color: "#f8fafc", fontSize: "1.06rem" }}>{c.symbol}</strong>
                        <span style={{ color: dirColor(c.direction), fontWeight: 900, fontSize: "0.98rem" }}>
                          {c.direction} · {c.probabilityPct}% ({c.estGapPts >= 0 ? "+" : ""}{c.estGapPts}p{c.estOpenSpot ? ` → ${c.estOpenSpot}` : ""})
                        </span>
                      </div>
                      {liveMonSym?.liveProbPct != null && (
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", fontWeight: 800, color: "#94a3b8", marginBottom: 5 }}>
                          <span>LIVE MONITOR ({pred?.liveMonitor?.syncedAtIst || "--"})</span>
                          <span style={{ color: dirColor(liveMonSym.liveDir) }}>
                            {liveMonSym.liveDir} · {liveMonSym.liveProbPct}% ({liveMonSym.liveEstGapPts >= 0 ? "+" : ""}{liveMonSym.liveEstGapPts}p{liveMonSym.liveEstOpenSpot ? ` → ${liveMonSym.liveEstOpenSpot}` : ""})
                          </span>
                        </div>
                      )}
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 6, marginBottom: 7, fontSize: "0.8rem" }}>
                        <div style={{ background: "rgba(255,255,255,0.03)", borderRadius: 6, padding: "4px 6px" }}>
                          <div style={{ color: "#94a3b8", fontSize: "0.7rem" }}>SPOT/CLS</div>
                          <div style={{ color: "#f8fafc", fontWeight: 900 }}>{displaySpot} ({c.closePosPct}%)</div>
                        </div>
                        <div style={{ background: "rgba(255,255,255,0.03)", borderRadius: 6, padding: "4px 6px" }}>
                          <div style={{ color: "#94a3b8", fontSize: "0.7rem" }}>FUT FLOW</div>
                          <div style={{ color: (fut?.futScore ?? 0) >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 900 }}>{fut?.buildupType?.split("_")[0] || "--"} {fut?.futBuyPct != null ? `${fut.futBuyPct}%B` : ""}</div>
                        </div>
                        <div style={{ background: "rgba(255,255,255,0.03)", borderRadius: 6, padding: "4px 6px" }}>
                          <div style={{ color: "#94a3b8", fontSize: "0.7rem" }}>PCR / OI</div>
                          <div style={{ color: "#7dd3fc", fontWeight: 900 }}>{c.pcr ?? "--"} · {c.maxPeStrike ?? "--"}/{c.maxCeStrike ?? "--"}</div>
                        </div>
                        <div style={{ background: "rgba(255,255,255,0.03)", borderRadius: 6, padding: "4px 6px" }}>
                          <div style={{ color: "#94a3b8", fontSize: "0.7rem" }}>CONSENSUS</div>
                          <div style={{ color: "#c4b5fd", fontWeight: 900 }}>{cons?.bullPillars ?? 0}↑ / {cons?.bearPillars ?? 0}↓</div>
                        </div>
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(0, 1fr))", gap: 4 }}>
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
          </div>
        );
      })()}

      {/* 3B. Animated Auto-Scan Log & Diagnostics Matrix (Clean Switchable Window) */}
      {(() => {
        const pred = gapOutlook?.activePrediction;
        const cues = pred?.globalCues || [];
        const mcNews = pred?.moneycontrolNews || macro?.moneycontrolNews || null;
        const emp = gapOutlook?.empiricalRelation || null;
        const watched = timingRadar?.watchedSlotsBySymbol?.[activeSymbol] || [];
        const snaps = timingRadar?.activeSnapshots || [];
        const verifiedTimings = timingRadar?.recentVerified || [];
        const ls = timingRadar?.learnedSummary || {};
        const effColor = (eff) => (String(eff || "").includes("BULLISH") ? "#00D68F" : String(eff || "").includes("BEARISH") ? "#FF6B6B" : "#94a3b8");

        const matrixTabs = [
          cues.length > 0 && {
            id: "global",
            label: `GLOBAL (${cues.length})`,
            color: "#00D68F",
            content: (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 8 }}>
                {cues.map((g) => (
                  <div key={g.key} title={`${g.label} · ${g.mktDate || "--"} ${g.mktTimeIst || ""}`.trim()} style={{ background: "rgba(6,9,19,0.78)", border: `1px solid ${g.activeInScore === false ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.12)"}`, borderRadius: 8, padding: "8px 10px", opacity: g.activeInScore === false ? 0.72 : 1 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem", fontWeight: 800 }}>
                      <span style={{ color: "#cbd5e1" }}>{g.label}</span>
                      <span style={{ color: "#64748b" }}>r={g.rGap ?? 0}</span>
                    </div>
                    <div style={{ color: g.last == null ? "#94a3b8" : Number(g.pChange ?? 0) >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 900, fontSize: "1.02rem", marginTop: 3 }}>
                      {g.last ?? "--"} ({g.pChange != null ? `${Number(g.pChange) >= 0 ? "+" : ""}${g.pChange}%` : "--"})
                    </div>
                    <div style={{ fontSize: "0.78rem", fontWeight: 900, color: effColor(g.indiaEffect), marginTop: 2 }}>
                      {g.indiaEffect || "--"}
                    </div>
                  </div>
                ))}
              </div>
            ),
          },
          mcNews && (mcNews.headlines?.length || mcNews.hotCauses?.length) && {
            id: "news",
            label: `MC NEWS (${mcNews.headlines?.length || 0})`,
            color: "#38bdf8",
            content: (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {mcNews.aiSynthesis?.marketImpactSummary && (
                  <div style={{ fontSize: "0.86rem", color: "#f8fafc", fontWeight: 800, padding: "7px 10px", background: "rgba(56,189,248,0.1)", borderRadius: 7, borderLeft: "3px solid #38bdf8" }}>
                    {mcNews.aiSynthesis.marketImpactSummary}
                  </div>
                )}
                {(mcNews.hotCauses || []).length > 0 && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 8 }}>
                    {mcNews.hotCauses.slice(0, 4).map((c, idx) => {
                      const cc = c.bias === "BULLISH" ? "#00D68F" : c.bias === "BEARISH" ? "#FF6B6B" : "#FECA57";
                      return (
                        <div key={`mc-c-${idx}`} style={{ background: "rgba(15,23,42,0.75)", border: `1px solid ${cc}38`, borderRadius: 7, padding: "7px 10px", fontSize: "0.8rem" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, color: cc, marginBottom: 3 }}>
                            <span>{c.theme}</span>
                            <span>{c.bias} ({c.count}x)</span>
                          </div>
                          <div style={{ color: "#cbd5e1", lineHeight: 1.35 }}>{c.causeEffect}</div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {(mcNews.headlines || []).length > 0 && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 8 }}>
                    {mcNews.headlines.slice(0, 6).map((h, i) => {
                      const hc = h.impactBias === "BULLISH" ? "#00D68F" : h.impactBias === "BEARISH" ? "#FF6B6B" : "#94a3b8";
                      return (
                        <div key={`mc-h-${i}`} style={{ background: "rgba(15,23,42,0.6)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: 7, padding: "7px 10px", fontSize: "0.8rem" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
                            <span style={{ color: "#7dd3fc", fontWeight: 900 }}>[{h.sectionLabel || h.section}]</span>
                            <span style={{ color: hc, fontWeight: 900 }}>{h.impactBias} ({h.impactScore >= 0 ? "+" : ""}{h.impactScore})</span>
                          </div>
                          <a href={h.url} target="_blank" rel="noreferrer" style={{ color: "#f8fafc", fontWeight: 800, textDecoration: "none", display: "block", lineHeight: 1.35 }}>
                            {h.title}
                          </a>
                          <div style={{ color: "#94a3b8", marginTop: 3 }}>↳ {h.causeEffect}</div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ),
          },
          (snaps.length > 0 || verifiedTimings.length > 0 || watched.length > 0) && {
            id: "timings",
            label: `TIMINGS (${snaps.length || watched.length})`,
            color: "#FECA57",
            content: (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: "0.8rem", fontWeight: 800 }}>
                  {watched.length > 0 && <span style={{ color: "#7dd3fc" }}>{activeSymbol} WATCH: {watched.join(" · ")}</span>}
                  {ls.totalVerified > 0 && <span style={{ color: "#c4b5fd" }}>TIMING ACC: {ls.accuracyPct}% ({ls.totalHits}/{ls.totalVerified})</span>}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 8 }}>
                  {(snaps.length ? snaps : verifiedTimings.slice(0, 6)).map((s) => (
                    <div key={s.id} style={{ background: "rgba(6,9,19,0.82)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, padding: "8px 10px", fontSize: "0.8rem" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, marginBottom: 3 }}>
                        <span style={{ color: "#f8fafc" }}>{s.symbol} {s.slotTime} [{s.role}]</span>
                        <span style={{ color: s.color === "GREEN" ? "#00D68F" : "#FF6B6B" }}>{s.color} · ₹{s.spotClose}</span>
                      </div>
                      <div style={{ color: "#7dd3fc", fontWeight: 800 }}>{s.bigPlayerVerdict} ({s.orderFlowScore >= 0 ? "+" : ""}{s.orderFlowScore})</div>
                      <div style={{ color: "#94a3b8", marginTop: 2 }}>
                        OptVol {s.optVolRatio}x · FutBuy {s.futBuyPct}%{s.verification?.status === "VERIFIED" ? ` → ${s.verification.actualGapPts >= 0 ? "+" : ""}${s.verification.actualGapPts}p (${s.verification.hit ? "HIT" : "MISS"})` : ""}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ),
          },
          gapOutlook?.history?.length > 0 && {
            id: "history",
            label: `HISTORY (${gapOutlook.hits}/${gapOutlook.totalTracked})`,
            color: "#c4b5fd",
            content: (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {gapOutlook.factorLearning?.weights && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", fontSize: "0.78rem" }}>
                    <strong style={{ color: "#c084fc" }}>WEIGHTS:</strong>
                    {Object.values(gapOutlook.factorLearning.weights).map((w) => {
                      const c = w.status === "THROTTLED" ? "#FF6B6B" : w.status === "BOOSTED" ? "#00D68F" : "#cbd5e1";
                      return (
                        <span key={w.id} style={{ padding: "2px 7px", borderRadius: 5, background: "rgba(255,255,255,0.05)", border: `1px solid ${c}35`, color: c, fontWeight: 800 }}>
                          {w.id} {w.multiplier}x{w.accPct != null ? ` (${w.accPct}%)` : ""}
                        </span>
                      );
                    })}
                    {emp?.modelAccuracy?.overallHitPct != null && (
                      <span style={{ color: "#48DBFB", fontWeight: 900 }}>· {emp.modelAccuracy.daysTested}D EMP {emp.modelAccuracy.overallHitPct}%</span>
                    )}
                  </div>
                )}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 8 }}>
                  {gapOutlook.history.slice(0, 6).map((h, i) => {
                    const rowsIdx = h.indices ? Object.values(h.indices) : [{ symbol: "NIFTY", predictedDir: h.predicted, predictedPts: h.predictedPts, prevClose: h.prevClose, actualOpen: h.actualOpen, actualGapPts: h.actualGapPts, actualGapPct: h.actualGapPct }];
                    return (
                      <div key={`gh-${i}`} style={{ background: "rgba(6,9,19,0.8)", border: `1px solid ${h.verdict === "HIT" ? "rgba(0,214,143,0.34)" : "rgba(255,107,107,0.34)"}`, borderRadius: 8, padding: "8px 10px", fontSize: "0.8rem" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, marginBottom: 4 }}>
                          <span style={{ color: "#f8fafc" }}>{h.basedOnDate?.slice(5)} → {h.targetSession?.slice(5)}</span>
                          <span style={{ color: h.verdict === "HIT" ? "#00D68F" : "#FF6B6B" }}>{h.verdict}{h.indexTotal ? ` (${h.indexHits}/${h.indexTotal})` : ""}</span>
                        </div>
                        {rowsIdx.map((r) => (
                          <div key={r.symbol} style={{ display: "flex", justifyContent: "space-between", color: "#cbd5e1", padding: "2px 0" }}>
                            <span><strong>{r.symbol}</strong> {r.predictedDir} ({r.predictedPts >= 0 ? "+" : ""}{r.predictedPts ?? "--"})</span>
                            <span style={{ color: (r.actualGapPts ?? 0) >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>{(r.actualGapPts ?? 0) >= 0 ? "+" : ""}{r.actualGapPts}p ({r.actualGapPct}%)</span>
                          </div>
                        ))}
                        {h.failureAutopsy && (
                          <div style={{ marginTop: 4, paddingTop: 4, borderTop: "1px solid rgba(255,255,255,0.06)", color: h.verdict === "MISS" ? "#fca5a5" : "#86efac", fontSize: "0.75rem", fontWeight: 700 }}>
                            {h.failureAutopsy}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ),
          },
        ].filter(Boolean);

        return (
          <AutoScanTerminal
            logs={scanLogs}
            tabs={matrixTabs}
            isScanning={Boolean(gapOutlook?.isScanning || gapScanBusy)}
            statusLabel={pred?.isLocked ? `AUTO-SCAN MONITOR · ${pred.targetSession} FIXED` : "LIVE AUTO-SCAN ENGINE"}
          />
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
