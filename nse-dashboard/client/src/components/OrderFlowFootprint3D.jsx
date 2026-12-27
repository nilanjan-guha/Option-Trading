import { useEffect, useRef, useState } from "react";

const API_BASE = import.meta.env?.DEV
  ? "http://localhost:5002"
  : typeof window !== "undefined"
    ? window.location.origin
    : "http://localhost:5002";

function fmtVol(v) {
  const n = Number(v || 0);
  const abs = Math.abs(n);
  if (abs >= 1e7) return `${(n / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${(n / 1e5).toFixed(2)}L`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n));
}

function fmtPx(v, isOpt) {
  if (v == null || Number.isNaN(Number(v))) return "--";
  const n = Number(v);
  return isOpt
    ? `₹${n.toFixed(2)}`
    : n.toLocaleString("en-IN", { minimumFractionDigits: n >= 1000 ? 1 : 2, maximumFractionDigits: 2 });
}

export default function OrderFlowFootprint3D({
  activeSymbol,
  setActiveSymbol,
  indices = [],
  fallbackData = null,
}) {
  const [data, setData] = useState(fallbackData);
  const [mode, setMode] = useState("FUT"); // FUT | CE | PE
  const [tf, setTf] = useState("5m"); // 5m (matches entry candles!) | 1m (intra-bar X-ray)
  const [swapKey, setSwapKey] = useState(0);
  const [ltpFlash, setLtpFlash] = useState("");
  const [levelFlashes, setLevelFlashes] = useState({});
  const [liveCount, setLiveCount] = useState(0);
  const [errNote, setErrNote] = useState("");
  const prevSnapRef = useRef({ key: "", ltp: null, bins: {}, depth: {} });

  useEffect(() => {
    if (!data && fallbackData && fallbackData.symbol === activeSymbol) {
      setData(fallbackData);
    }
  }, [fallbackData, activeSymbol, data]);

  // Live polling every 3.5s from Upstox V2 5-level depth + V3 1m sub-bar footprint
  useEffect(() => {
    let alive = true;
    setData((prev) => (prev?.symbol === activeSymbol ? prev : null));
    prevSnapRef.current = { key: "", ltp: null, bins: {}, depth: {} };

    const pull = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const res = await fetch(`${API_BASE}/api/orderflow?symbol=${encodeURIComponent(activeSymbol)}`);
        const json = await res.json();
        if (!alive) return;
        if (json?.success && json.data) {
          setData(json.data);
          setLiveCount((c) => c + 1);
          setErrNote("");
        } else {
          setErrNote("Syncing...");
        }
      } catch {
        if (alive) setErrNote("Offline");
      }
    };

    pull();
    const timer = setInterval(pull, 3500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [activeSymbol]);

  const active = (() => {
    if (!data) return { depth: null, fp: null, tfUsed: tf, label: `${activeSymbol} ${mode}`, isOpt: mode !== "FUT" };
    if (mode === "CE") {
      const fp5 = data.ceFootprint5m || data.optFootprint5m || null;
      const fp1 = data.ceFootprint || data.optFootprint || null;
      return {
        depth: data.ceDepth || data.optDepth || null,
        fp: tf === "5m" ? (fp5 || fp1) : (fp1 || fp5),
        tfUsed: tf === "5m" ? (fp5 ? "5m" : "1m") : (fp1 ? "1m" : "5m"),
        label: data.ceContract || data.optContract || `${activeSymbol} ATM CE`,
        isOpt: true,
      };
    }
    if (mode === "PE") {
      const fp5 = data.peFootprint5m || null;
      const fp1 = data.peFootprint || null;
      return {
        depth: data.peDepth || null,
        fp: tf === "5m" ? (fp5 || fp1) : (fp1 || fp5),
        tfUsed: tf === "5m" ? (fp5 ? "5m" : "1m") : (fp1 ? "1m" : "5m"),
        label: data.peContract || `${activeSymbol} ATM PE`,
        isOpt: true,
      };
    }
    const fp5 = data.futFootprint5m || null;
    const fp1 = data.futFootprint || null;
    return {
      depth: data.futDepth || null,
      fp: tf === "5m" ? (fp5 || fp1) : (fp1 || fp5),
      tfUsed: tf === "5m" ? (fp5 ? "5m" : "1m") : (fp1 ? "1m" : "5m"),
      label: data.futContract || `${activeSymbol} FUT`,
      isOpt: false,
    };
  })();

  useEffect(() => {
    const k = `${activeSymbol}:${mode}:${active.tfUsed}`;
    const curLtp = active.depth?.ltp ?? active.fp?.lastClose ?? null;
    const prev = prevSnapRef.current;
    const nextBins = {};
    const nextDepth = {};
    const flashes = {};

    (active.fp?.priceLevels || []).forEach((lv) => {
      nextBins[lv.price] = lv.totalVol;
      if (prev.key === k && prev.bins[lv.price] != null && lv.totalVol !== prev.bins[lv.price]) {
        flashes[`bin_${lv.price}`] = lv.delta >= 0 ? "up" : "down";
      }
    });
    (active.depth?.bidLevels || []).forEach((lv) => {
      nextDepth[`b_${lv.price}`] = lv.qty;
      if (prev.key === k && prev.depth[`b_${lv.price}`] != null && lv.qty !== prev.depth[`b_${lv.price}`]) {
        flashes[`b_${lv.price}`] = lv.qty > prev.depth[`b_${lv.price}`] ? "up" : "down";
      }
    });
    (active.depth?.askLevels || []).forEach((lv) => {
      nextDepth[`a_${lv.price}`] = lv.qty;
      if (prev.key === k && prev.depth[`a_${lv.price}`] != null && lv.qty !== prev.depth[`a_${lv.price}`]) {
        flashes[`a_${lv.price}`] = lv.qty > prev.depth[`a_${lv.price}`] ? "down" : "up";
      }
    });

    if (prev.key === k && curLtp != null && prev.ltp != null && curLtp !== prev.ltp) {
      setLtpFlash(curLtp > prev.ltp ? "up" : "down");
      setTimeout(() => setLtpFlash(""), 680);
    }
    if (Object.keys(flashes).length) {
      setLevelFlashes(flashes);
      setTimeout(() => setLevelFlashes({}), 680);
    }
    prevSnapRef.current = { key: k, ltp: curLtp, bins: nextBins, depth: nextDepth };
  }, [data, activeSymbol, mode]);

  const handleMode = (m) => {
    if (m === mode) return;
    setMode(m);
    setSwapKey((x) => x + 1);
  };

  const verdict = data?.verdict || "SYNCING";
  const vCol = verdict.includes("UP") || verdict === "OPT_ACCUMULATING"
    ? "#00D68F"
    : verdict.includes("DOWN") || verdict === "OPT_SUPPLY"
      ? "#FF6B6B"
      : "#FECA57";
  const fp = active.fp;
  const depth = active.depth;
  const pat = fp?.pattern || "WAIT";
  const patCol = fp?.signalBias === "BULLISH" ? "#00D68F" : fp?.signalBias === "BEARISH" ? "#FF6B6B" : "#94a3b8";
  const totalBuyPct = Number(depth?.totalBuyPct ?? fp?.footprintBuyerPct ?? 50);
  const totalSellPct = Number((100 - totalBuyPct).toFixed(1));
  const asksDesc = [...(depth?.askLevels || [])].sort((a, b) => b.price - a.price).slice(-5);
  const bidsDesc = [...(depth?.bidLevels || [])].sort((a, b) => b.price - a.price).slice(0, 5);
  const priceLevels = fp?.priceLevels || [];
  const recentBars = fp?.recentBars || [];
  const maxBarVol = Math.max(1, ...recentBars.map((b) => Number(b.v || 0)));

  return (
    <div
      className="hud-box of3d-panel"
      style={{
        padding: "12px 15px",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        borderColor: `${vCol}66`,
        display: "flex",
        flexDirection: "column",
        gap: 9,
        minWidth: 0,
      }}
    >
      {/* Row 1: Compact Live Index Switcher (replaces huge right-side cards) + Title + FUT/CE/PE */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
          <span className="led-pulse" style={{ width: 9, height: 9, borderRadius: "50%", background: data ? vCol : "#FECA57", flexShrink: 0 }} />
          <span style={{ fontSize: "0.96rem", fontWeight: 900, color: "#f8fafc", letterSpacing: 0.4 }}>
            {active.tfUsed} / L2 FOOTPRINT
          </span>
          <div style={{ display: "inline-flex", borderRadius: 6, overflow: "hidden", border: "1px solid rgba(255,255,255,0.16)" }}>
            {["5m", "1m"].map((t) => (
              <button
                key={t}
                onClick={() => { setTf(t); setSwapKey((x) => x + 1); }}
                title={t === "5m" ? "5-minute entry candles (exact sub-bar delta)" : "1-minute X-ray inside the current 5m bar"}
                style={{
                  padding: "2px 8px",
                  border: "none",
                  background: tf === t ? "rgba(254,202,87,0.25)" : "rgba(6,10,22,0.9)",
                  color: tf === t ? "#FECA57" : "#94a3b8",
                  fontSize: "0.74rem",
                  fontWeight: 900,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                {t}
              </button>
            ))}
          </div>
          <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: "0.78rem", fontWeight: 900, background: `${vCol}22`, border: `1px solid ${vCol}66`, color: vCol }}>
            {verdict} {data?.netScore != null ? `${data.netScore >= 0 ? "+" : ""}${data.netScore}` : ""}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {indices.map((idx) => {
            const isSel = idx.symbol === activeSymbol;
            const up = Number(idx.change ?? 0) >= 0;
            const pct = Number(idx.pChange ?? 0);
            return (
              <button
                key={idx.symbol}
                onClick={() => setActiveSymbol?.(idx.symbol)}
                style={{
                  padding: "3px 9px",
                  borderRadius: 6,
                  border: `1px solid ${isSel ? "#48DBFB" : "rgba(255,255,255,0.14)"}`,
                  background: isSel ? "rgba(72,219,251,0.18)" : "rgba(6,10,22,0.85)",
                  color: isSel ? "#f8fafc" : "#94a3b8",
                  fontSize: "0.75rem",
                  fontWeight: 900,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  whiteSpace: "nowrap",
                }}
              >
                {idx.symbol === "BANKNIFTY" ? "BN" : idx.symbol}{" "}
                <span style={{ color: up ? "#00D68F" : "#FF6B6B" }}>
                  {idx.last != null ? Number(idx.last).toLocaleString("en-IN", { maximumFractionDigits: 0 }) : "--"} ({up ? "+" : ""}{pct.toFixed(2)}%)
                </span>
              </button>
            );
          })}
          <span style={{ width: 1, height: 18, background: "rgba(255,255,255,0.16)", margin: "0 2px" }} />
          {["FUT", "CE", "PE"].map((m) => {
            const sel = mode === m;
            const mc = m === "CE" ? "#00D68F" : m === "PE" ? "#FF6B6B" : "#48DBFB";
            return (
              <button
                key={m}
                onClick={() => handleMode(m)}
                style={{
                  padding: "3px 12px",
                  borderRadius: 6,
                  border: `1px solid ${sel ? mc : "rgba(255,255,255,0.18)"}`,
                  background: sel ? `${mc}28` : "rgba(6,10,22,0.9)",
                  color: sel ? mc : "#cbd5e1",
                  fontSize: "0.8rem",
                  fontWeight: 900,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                {m}
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 2: Active Contract · Crisp LTP · Pattern · POC · Vol Burst · OI Delta · Timestamp */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "5px 10px", borderRadius: 7, background: "rgba(255,255,255,0.035)", border: "1px solid rgba(255,255,255,0.07)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
          <span style={{ color: "#7dd3fc", fontWeight: 900, fontSize: "0.94rem" }}>{active.label}</span>
          <span
            className={ltpFlash === "up" ? "of3d-tick-up" : ltpFlash === "down" ? "of3d-tick-down" : ""}
            style={{
              padding: "2px 9px",
              borderRadius: 6,
              fontWeight: 900,
              fontSize: "1.14rem",
              color: ltpFlash === "up" ? "#00D68F" : ltpFlash === "down" ? "#FF6B6B" : "#ffffff",
              background: "rgba(15,23,42,0.95)",
              border: "1px solid rgba(255,255,255,0.14)",
            }}
          >
            {fmtPx(depth?.ltp ?? fp?.lastClose, active.isOpt)}
          </span>
          <span style={{ padding: "3px 9px", borderRadius: 6, background: `${patCol}22`, border: `1px solid ${patCol}60`, color: patCol, fontWeight: 900, fontSize: "0.8rem" }}>
            {pat}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", fontSize: "0.84rem", fontWeight: 900 }}>
          {fp && <span style={{ color: "#FECA57" }}>POC {fmtPx(fp.pocPrice, active.isOpt)}</span>}
          {depth?.ofiNorm != null && (
            <span title="Cont-Kukanov-Stoikov Order Flow Imbalance" style={{ color: depth.ofiNorm >= 0.15 ? "#00D68F" : depth.ofiNorm <= -0.15 ? "#FF6B6B" : "#cbd5e1" }}>
              OFI {depth.ofiNorm >= 0 ? "+" : ""}{depth.ofiNorm}
            </span>
          )}
          {depth?.microPrice != null && (
            <span title="Stoikov Micro-Price (volume-weighted fair value)" style={{ color: (depth.microEdgeTicks ?? 0) >= 0.12 ? "#00D68F" : (depth.microEdgeTicks ?? 0) <= -0.12 ? "#FF6B6B" : "#7dd3fc" }}>
              μPx {fmtPx(depth.microPrice, active.isOpt)}
            </span>
          )}
          {fp?.vpin?.vpin != null && (
            <span title="BVC VPIN Toxicity Proxy [0..1]" style={{ color: fp.vpin.vpin >= 0.6 ? "#FECA57" : "#cbd5e1" }}>
              VPIN {fp.vpin.vpin}
            </span>
          )}
          {fp && <span style={{ color: fp.volBurstX >= 1.4 ? "#00D68F" : "#e2e8f0" }}>VOL {fp.volBurstX}x</span>}
          {fp && <span style={{ color: fp.oiDelta >= 0 ? "#34d399" : "#fca5a5" }}>OI Δ {fp.oiDelta >= 0 ? "+" : ""}{fmtVol(fp.oiDelta)}</span>}
          <span style={{ color: "#94a3b8", fontSize: "0.78rem" }}>{errNote || (data?.updatedAt ? `${data.updatedAt} · #${liveCount}` : "WAIT")}</span>
        </div>
      </div>

      {/* Row 3: Crisp Full-Width TBQ vs TSQ Order Book Pressure Bar */}
      <div style={{ display: "flex", flexDirection: "column", gap: 4, paddingRight: 2 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: "0.82rem", fontWeight: 900, flexWrap: "wrap" }}>
          <span style={{ color: "#00D68F" }}>
            BUY {totalBuyPct.toFixed(1)}% {depth ? `(${fmtVol(depth.tbq)})` : fp ? `(${active.tfUsed} ${fp.footprintBuyerPct}%B)` : ""}
          </span>
          <span style={{ color: "#cbd5e1", fontSize: "0.78rem" }}>
            {depth ? `TOP5 ${depth.top5BuyPct}% BUY · SPREAD ${depth.spreadPct}% · ${depth.bookBias}` : ""}
          </span>
          <span style={{ color: "#FF6B6B" }}>
            {depth ? `(${fmtVol(depth.tsq)}) ` : ""}SELL {totalSellPct.toFixed(1)}%
          </span>
        </div>
        <div style={{ height: 10, borderRadius: 999, background: "rgba(255,87,87,0.34)", overflow: "hidden", border: "1px solid rgba(255,255,255,0.12)", boxShadow: "inset 0 2px 4px rgba(0,0,0,0.65)" }}>
          <div
            className="of3d-bar-buy"
            style={{ width: `${Math.max(4, Math.min(96, totalBuyPct))}%`, height: "100%", borderRadius: 999 }}
          />
        </div>
      </div>

      {/* Row 4: Wall Eaten / Spoof Pull / Absorption / Rejection Alert Banner */}
      {(depth?.wallEvent || fp?.absorptionBull || fp?.absorptionBear) && (
        <div
          className="of3d-wall-alert"
          style={{
            padding: "5px 12px",
            borderRadius: 7,
            border: "1px solid rgba(254,202,87,0.65)",
            background: "rgba(254,202,87,0.13)",
            color: "#FECA57",
            fontSize: "0.84rem",
            fontWeight: 900,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <span>
            {depth?.wallEvent
              ? `⚡ ${depth.wallEvent.type} @ ${fmtPx(depth.wallEvent.price, active.isOpt)} (${fmtVol(depth.wallEvent.prevQty)} qty)`
              : fp?.absorptionBull
                ? `▲ ABSORBED @ ${fmtPx(fp.absorptionBull.price, active.isOpt)} (${fp.absorptionBull.volX}xV → ${fmtPx(fp.absorptionBull.reclaimPx, active.isOpt)})`
                : `▼ REJECTED @ ${fmtPx(fp.absorptionBear.price, active.isOpt)} (${fp.absorptionBear.volX}xV → ${fmtPx(fp.absorptionBear.rejectPx, active.isOpt)})`}
          </span>
          <span style={{ color: "#f8fafc", fontSize: "0.78rem" }}>{depth?.wallEvent ? "LIVE L2" : (fp?.absorptionBull?.ts || fp?.absorptionBear?.ts || "")}</span>
        </div>
      )}

      {/* Row 5: MAIN CRISP SIDE-BY-SIDE STAGE: 1m Volume-at-Price POC Ladder | Full 5-Level L2 Order Book */}
      <div
        key={swapKey}
        className="of3d-stage of3d-swap-in"
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1.12fr) minmax(0, 1fr)",
          gap: 12,
          padding: "10px 12px",
        }}
      >
        {/* LEFT: High-Res 1m Volume-at-Price Footprint Ladder */}
        <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr auto", gap: 8, alignItems: "center", fontSize: "0.76rem", fontWeight: 900, color: "#94a3b8", padding: "0 6px 2px", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
            <span style={{ textAlign: "right", color: "#fca5a5" }}>SELL VOL</span>
            <span style={{ color: "#FECA57", textAlign: "center", minWidth: 72 }}>{active.tfUsed} POC</span>
            <span style={{ color: "#6ee7b7" }}>BUY VOL</span>
            <span style={{ textAlign: "right", minWidth: 52 }}>Δ</span>
          </div>

          {priceLevels.length ? (
            priceLevels.slice(0, 8).map((lv, idx) => {
              const pxNum = Number(lv?.price ?? 0);
              const volNum = Number(lv?.totalVol ?? 0);
              const buyV = Number(lv?.buyVol ?? 0);
              const sellV = Number(lv?.sellVol ?? 0);
              const deltaV = Number(lv?.delta ?? (buyV - sellV));
              const maxSide = Math.max(1, buyV, sellV, Math.round(volNum * 0.65));
              const sW = Math.max(4, Math.min(100, Math.round((sellV / maxSide) * 100)));
              const bW = Math.max(4, Math.min(100, Math.round((buyV / maxSide) * 100)));
              const fl = levelFlashes[`bin_${lv?.price ?? idx}`];
              const dCol = deltaV >= 0 ? "#00D68F" : "#FF6B6B";
              return (
                <div
                  key={`bin_${idx}_${pxNum}`}
                  className={`${lv?.isPoc ? "of3d-poc-row" : ""} ${fl === "up" ? "of3d-tick-up" : fl === "down" ? "of3d-tick-down" : ""}`}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr auto 1fr auto",
                    alignItems: "center",
                    gap: 8,
                    padding: "4px 6px",
                    borderRadius: 6,
                    border: "1px solid rgba(255,255,255,0.05)",
                    background: lv?.isPoc ? undefined : "rgba(255,255,255,0.02)",
                  }}
                >
                  {/* Sell Bar */}
                  <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 6, minWidth: 0 }}>
                    <span style={{ color: "#fecaca", fontSize: "0.8rem", fontWeight: 800, whiteSpace: "nowrap" }}>{fmtVol(sellV)}</span>
                    <div style={{ width: "54%", height: 12, borderRadius: 3, background: "rgba(255,255,255,0.06)", display: "flex", justifyContent: "flex-end", overflow: "hidden" }}>
                      <div className="of3d-bar-sell" style={{ width: `${sW}%`, height: "100%", borderRadius: 3 }} />
                    </div>
                  </div>
                  {/* Price */}
                  <span style={{ fontWeight: 900, color: lv?.isPoc ? "#FECA57" : "#f8fafc", textAlign: "center", minWidth: 72, fontSize: "0.88rem", whiteSpace: "nowrap" }}>
                    {active.isOpt ? `₹${pxNum.toFixed(1)}` : pxNum.toFixed(0)}
                  </span>
                  {/* Buy Bar */}
                  <div style={{ display: "flex", justifyContent: "flex-start", alignItems: "center", gap: 6, minWidth: 0 }}>
                    <div style={{ width: "54%", height: 12, borderRadius: 3, background: "rgba(255,255,255,0.06)", overflow: "hidden" }}>
                      <div className="of3d-bar-buy" style={{ width: `${bW}%`, height: "100%", borderRadius: 3 }} />
                    </div>
                    <span style={{ color: "#a7f3d0", fontSize: "0.8rem", fontWeight: 800, whiteSpace: "nowrap" }}>{fmtVol(buyV)}</span>
                  </div>
                  {/* Delta */}
                  <span style={{ color: dCol, fontSize: "0.78rem", fontWeight: 900, textAlign: "right", minWidth: 52, whiteSpace: "nowrap" }}>
                    {deltaV >= 0 ? "+" : ""}{fmtVol(deltaV)}
                  </span>
                </div>
              );
            })
          ) : (
            <div style={{ color: "#94a3b8", fontSize: "0.86rem", textAlign: "center", padding: "36px 0" }}>
              Loading live {active.tfUsed} footprint bars...
            </div>
          )}
        </div>

        {/* RIGHT: High-Res Full 5-Level L2 Order Book */}
        <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, borderLeft: "1px solid rgba(255,255,255,0.1)", paddingLeft: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", color: "#94a3b8", fontWeight: 900, paddingBottom: 2, borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
            <span>L2 5-LEVEL PRICE</span>
            <span>QTY (ORDERS · LOTS/ORD)</span>
          </div>

          {asksDesc.map((lv, idx) => {
            const pxNum = Number(lv?.price ?? 0);
            const qtyNum = Number(lv?.qty ?? 0);
            const fl = levelFlashes[`a_${lv?.price ?? idx}`];
            return (
              <div
                key={`a_${idx}_${pxNum}`}
                className={fl === "down" ? "of3d-tick-down" : fl === "up" ? "of3d-tick-up" : ""}
                style={{
                  position: "relative",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "3.5px 8px",
                  borderRadius: 5,
                  overflow: "hidden",
                  border: lv?.isWall ? "1px solid rgba(255,107,107,0.45)" : "1px solid rgba(255,255,255,0.04)",
                  fontSize: "0.84rem",
                }}
              >
                <div className="of3d-bar-sell" style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: `${Math.max(4, Number(lv?.pctOfMax ?? 0))}%`, opacity: lv?.isWall ? 0.34 : 0.18 }} />
                <span style={{ position: "relative", color: "#FF6B6B", fontWeight: 900, display: "inline-flex", alignItems: "center", gap: 5 }}>
                  {active.isOpt ? `₹${pxNum.toFixed(2)}` : pxNum.toFixed(1)}
                  {lv?.isWall && <span style={{ padding: "1px 5px", borderRadius: 4, background: "rgba(255,107,107,0.28)", border: "1px solid rgba(255,107,107,0.55)", color: "#fee2e2", fontSize: "0.66rem", fontWeight: 900 }}>WALL</span>}
                  {lv?.institutional && <span style={{ padding: "1px 5px", borderRadius: 4, background: "rgba(254,202,87,0.24)", border: "1px solid rgba(254,202,87,0.6)", color: "#FECA57", fontSize: "0.66rem", fontWeight: 900 }}>INST</span>}
                </span>
                <span style={{ position: "relative", color: "#f8fafc", fontWeight: 900, whiteSpace: "nowrap" }}>
                  {qtyNum.toLocaleString("en-IN")} <span style={{ color: "#cbd5e1", fontSize: "0.76rem", fontWeight: 700 }}>({lv?.orders ?? 0} · {lv?.avgLotsPerOrder ?? 0}L)</span>
                </span>
              </div>
            );
          })}

          <div style={{ textAlign: "center", fontSize: "0.76rem", color: "#7dd3fc", fontWeight: 900, background: "rgba(72,219,251,0.08)", border: "1px dashed rgba(72,219,251,0.35)", borderRadius: 5, padding: "3px 0", margin: "2px 0" }}>
            SPREAD {depth?.spreadPct ?? "--"}% · {depth?.bookBias || "BALANCED"}
          </div>

          {bidsDesc.map((lv, idx) => {
            const pxNum = Number(lv?.price ?? 0);
            const qtyNum = Number(lv?.qty ?? 0);
            const fl = levelFlashes[`b_${lv?.price ?? idx}`];
            return (
              <div
                key={`b_${idx}_${pxNum}`}
                className={fl === "up" ? "of3d-tick-up" : fl === "down" ? "of3d-tick-down" : ""}
                style={{
                  position: "relative",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "3.5px 8px",
                  borderRadius: 5,
                  overflow: "hidden",
                  border: lv?.isWall ? "1px solid rgba(0,214,143,0.45)" : "1px solid rgba(255,255,255,0.04)",
                  fontSize: "0.84rem",
                }}
              >
                <div className="of3d-bar-buy" style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: `${Math.max(4, Number(lv?.pctOfMax ?? 0))}%`, opacity: lv?.isWall ? 0.36 : 0.18 }} />
                <span style={{ position: "relative", color: "#00D68F", fontWeight: 900, display: "inline-flex", alignItems: "center", gap: 5 }}>
                  {active.isOpt ? `₹${pxNum.toFixed(2)}` : pxNum.toFixed(1)}
                  {lv?.isWall && <span style={{ padding: "1px 5px", borderRadius: 4, background: "rgba(0,214,143,0.28)", border: "1px solid rgba(0,214,143,0.55)", color: "#d1fae5", fontSize: "0.66rem", fontWeight: 900 }}>WALL</span>}
                  {lv?.institutional && <span style={{ padding: "1px 5px", borderRadius: 4, background: "rgba(254,202,87,0.24)", border: "1px solid rgba(254,202,87,0.6)", color: "#FECA57", fontSize: "0.66rem", fontWeight: 900 }}>INST</span>}
                </span>
                <span style={{ position: "relative", color: "#f8fafc", fontWeight: 900, whiteSpace: "nowrap" }}>
                  {qtyNum.toLocaleString("en-IN")} <span style={{ color: "#cbd5e1", fontSize: "0.76rem", fontWeight: 700 }}>({lv?.orders ?? 0} · {lv?.avgLotsPerOrder ?? 0}L)</span>
                </span>
              </div>
            );
          })}

          {!asksDesc.length && !bidsDesc.length && (
            <div style={{ color: "#94a3b8", fontSize: "0.86rem", textAlign: "center", padding: "32px 0" }}>
              Loading live 5-level L2 depth...
            </div>
          )}
        </div>
      </div>

      {/* Row 6: Crisp 6-Bar Live 1-Minute Sub-Bar Tape */}
      {recentBars.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${recentBars.length}, minmax(0, 1fr))`, gap: 7 }}>
          {recentBars.map((b) => {
            const hPct = Math.max(20, Math.round((Number(b.v || 0) / maxBarVol) * 100));
            const bull = b.delta >= 0;
            const col = bull ? "#00D68F" : "#FF6B6B";
            return (
              <div
                key={b.ts}
                title={`${b.ts} IST (${active.tfUsed}${b.subBars ? ` · ${b.subBars}×1m` : ""}) | O:${b.o} H:${b.h} L:${b.l} C:${b.c} | Vol:${b.v} (${b.volX}x) | Buy:${b.buyPct}% | Δ:${b.delta}`}
                style={{
                  background: "rgba(6,11,24,0.96)",
                  border: `1px solid ${b.absorb ? "#FECA57" : `${col}55`}`,
                  borderRadius: 7,
                  padding: "5px 6px",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                <div style={{ width: "100%", height: 28, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
                  <div
                    className={bull ? "of3d-bar-buy" : "of3d-bar-sell"}
                    style={{ width: "62%", height: `${hPct}%`, borderRadius: 3 }}
                  />
                </div>
                <div style={{ fontSize: "0.78rem", color: col, fontWeight: 900, lineHeight: 1.05 }}>{b.buyPct}%B</div>
                <div style={{ fontSize: "0.72rem", color: "#cbd5e1", fontWeight: 800, lineHeight: 1.05 }}>{b.volX}x · {b.ts}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
