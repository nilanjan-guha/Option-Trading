import { useEffect, useState } from "react";
import { RadialGauge } from "./HudWidgets.jsx";

const API = import.meta.env?.DEV ? "http://localhost:5002" : (typeof window !== "undefined" ? window.location.origin : "http://localhost:5002");

function buildDynamicQuickPrompts(topStocks = [], catalogMatches = []) {
  const s1 = topStocks[0]?.symbol || catalogMatches[0]?.symbol || "NIFTY";
  const s2 = topStocks[1]?.symbol || catalogMatches[1]?.symbol || catalogMatches[0]?.symbol || s1;
  const list = [
    {
      label: "Budget Options <= ₹1,500",
      prompt: "Give me a stock option premium CE or PE for tomorrow where 1 lot comes under 1500 rs",
    },
    {
      label: `${s1} PE Tomorrow?`,
      prompt: `If I buy ${s1} PE for tomorrow, will ${s1} go down? Check news, chart, option chain OI, order flow & global cues.`,
    },
    {
      label: `${s1} CE / Upside?`,
      prompt: `Should I buy ${s1} CE intraday or for tomorrow? Check chart, VWAP, OI walls & news.`,
    },
    {
      label: `Exact S/R (${s1})`,
      prompt: `Give exact support, resistance, VWAP, EMA and option wall levels for ${s1}.`,
    },
    {
      label: "Market & Macro QA",
      prompt: "Why is the market moving today and how are Crude Oil, FII/DII and India VIX affecting tomorrow?",
    },
  ];
  if (s2 && s2 !== s1) {
    list.splice(3, 0, {
      label: `Compare ${s1} vs ${s2}`,
      prompt: `Compare ${s1} vs ${s2} for tomorrow — which looks stronger or weaker?`,
    });
  }
  return list;
}

function fmtOI(val) {
  if (val === null || val === undefined) return "--";
  const n = Number(val);
  if (Math.abs(n) >= 1e7) return `${(n / 1e7).toFixed(2)}Cr`;
  if (Math.abs(n) >= 1e5) return `${(n / 1e5).toFixed(2)}L`;
  return n.toLocaleString("en-IN");
}

export default function AiBotView() {
  const [question, setQuestion] = useState("");
  const [extraUrlInput, setExtraUrlInput] = useState("");
  const [newSourceUrl, setNewSourceUrl] = useState("");
  const [newSourceLabel, setNewSourceLabel] = useState("");
  const [stockSearch, setStockSearch] = useState("");
  const [stockMatches, setStockMatches] = useState([]);
  const [modelCount, setModelCount] = useState(0);
  const [routerOk, setRouterOk] = useState(false);
  const [catalogStats, setCatalogStats] = useState({ totalStocksAndIndices: 0, learnedTyposCount: 0, topAskedStocks: [] });
  const [sources, setSources] = useState([]);
  const [history, setHistory] = useState([]);
  const [activeReport, setActiveReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("IDLE");
  const [errorMsg, setErrorMsg] = useState("");
  const [detailTab, setDetailTab] = useState("overview");

  async function fetchState() {
    try {
      const res = await fetch(`${API}/api/ai-bot/state`).then((r) => r.json());
      if (res?.success) {
        setSources(res.sources || []);
        setHistory(res.history || []);
        setRouterOk(Boolean(res.router?.ok));
        setModelCount(Number(res.router?.modelCount ?? res.router?.models?.length ?? 0));
        if (res.catalogStats) setCatalogStats(res.catalogStats);
        if (!activeReport && res.history?.length) {
          const first = res.history[0];
          setActiveReport(first);
          setDetailTab(first.budgetScan ? "budget" : first.comparisons?.length >= 2 ? "compare" : "overview");
        }
      }
    } catch {
      // ignore transient error
    }
  }

  useEffect(() => {
    fetchState();
  }, []);

  useEffect(() => {
    const q = stockSearch.trim();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${API}/api/ai-bot/stocks?q=${encodeURIComponent(q)}`).then((r) => r.json());
        if (res?.success) setStockMatches(res.matches || []);
      } catch {
        // ignore search failure
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [stockSearch]);

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(async () => {
      try {
        const res = await fetch(`${API}/api/ai-bot/state`).then((r) => r.json());
        if (res?.state?.phase && res.state.phase !== "IDLE") {
          setPhase(res.state.phase);
        }
      } catch {
        // ignore poll failure
      }
    }, 1200);
    return () => clearInterval(t);
  }, [busy]);

  async function handleAsk(e, overridePrompt = null) {
    if (e) e.preventDefault();
    const promptText = String(overridePrompt ?? question).trim();
    if (!promptText || busy) return;
    setErrorMsg("");
    setBusy(true);
    setPhase("AUTO-SELECTING BEST AI & SCANNING LIVE DATA...");
    try {
      const urls = extraUrlInput
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter((s) => s.startsWith("http"));
      const res = await fetch(`${API}/api/ai-bot/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: promptText, extraUrls: urls }),
      }).then((r) => r.json());
      if (res?.success && res.report) {
        setActiveReport(res.report);
        setHistory(res.history || []);
        setSources(res.sources || sources);
        if (res.catalogStats) setCatalogStats(res.catalogStats);
        setDetailTab(res.report.budgetScan ? "budget" : res.report.comparisons?.length >= 2 ? "compare" : "overview");
      } else {
        setErrorMsg(res?.error || "Scan failed");
      }
    } catch (err) {
      setErrorMsg(err?.message || "Request failed");
    } finally {
      setBusy(false);
      setPhase("IDLE");
    }
  }

  async function handleAddSource(e) {
    e.preventDefault();
    if (!newSourceUrl.trim()) return;
    setErrorMsg("");
    try {
      const res = await fetch(`${API}/api/ai-bot/sources`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: newSourceUrl.trim(), label: newSourceLabel.trim() }),
      }).then((r) => r.json());
      if (res?.success) {
        setSources(res.sources || []);
        setNewSourceUrl("");
        setNewSourceLabel("");
      } else {
        setErrorMsg(res?.error || "Failed to add URL");
      }
    } catch (err) {
      setErrorMsg(err?.message || "Failed to add URL");
    }
  }

  async function handleToggleSource(id, enabled) {
    const res = await fetch(`${API}/api/ai-bot/sources`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "toggle", id, enabled }),
    }).then((r) => r.json());
    if (res?.success) setSources(res.sources || []);
  }

  async function handleRemoveSource(id) {
    const res = await fetch(`${API}/api/ai-bot/sources/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => r.json());
    if (res?.success) setSources(res.sources || []);
  }

  async function handleClearHistory() {
    const res = await fetch(`${API}/api/ai-bot/history/clear`, { method: "POST" }).then((r) => r.json());
    if (res?.success) {
      setHistory([]);
      setActiveReport(null);
    }
  }

  const r = activeReport;
  const q = r?.quant;
  const ai = r?.aiAnalysis;
  const inst = r?.instrument;
  const bs = r?.budgetScan;
  const dirColor = q?.directionVerdict === "BULLISH" ? "#00D68F" : q?.directionVerdict === "BEARISH" ? "#FF6B6B" : "#FECA57";
  const quickPrompts = buildDynamicQuickPrompts(catalogStats.topAskedStocks, stockMatches);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, fontFamily: "monospace" }}>
      {/* 1. Conversational AI Terminal + Full Stock Catalog + Budget Screener */}
      <div className="hud-box box-live" style={{ padding: 14, borderColor: "rgba(72,219,251,0.42)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="pulse-dot" style={{ background: "#48DBFB" }} />
            <strong style={{ fontSize: "1.02rem", color: "#48DBFB" }}>AI STOCK & OPTION BOT (AUTO-BEST AI · BUDGET SCREENER)</strong>
            <span style={{ padding: "2px 8px", borderRadius: 999, fontSize: "0.73rem", fontWeight: 900, background: routerOk ? "rgba(0,214,143,0.16)" : "rgba(254,202,87,0.16)", color: routerOk ? "#00D68F" : "#FECA57" }}>
              {routerOk ? `AUTO BEST FREE-LLM (${modelCount} models)` : "QUANT ENGINE"}
            </span>
            <span style={{ padding: "2px 8px", borderRadius: 999, fontSize: "0.73rem", fontWeight: 900, background: "rgba(56,189,248,0.14)", color: "#7dd3fc" }}>
              {catalogStats.totalStocksAndIndices.toLocaleString("en-IN")} NSE STOCKS & F&O
            </span>
          </div>
        </div>

        {/* All-Stock Live Autocomplete Picker */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
          <input
            type="text"
            data-gramm="false"
            data-gramm_editor="false"
            data-enable-grammarly="false"
            value={stockSearch}
            onChange={(e) => setStockSearch(e.target.value)}
            placeholder={`Search any of ${catalogStats.totalStocksAndIndices || "3,600+"} NSE stocks & indices...`}
            style={{ width: 320, maxWidth: "100%", padding: "5px 9px", borderRadius: 6, background: "#060913", border: "1px solid rgba(162,155,254,0.35)", color: "#f8fafc", fontSize: "0.76rem" }}
          />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5, flex: 1 }}>
            {stockMatches.slice(0, 8).map((st) => (
              <button
                key={st.symbol}
                type="button"
                title={st.name}
                onClick={() => setQuestion(`Check ${st.symbol} (${st.name}): Should I buy CE or PE for tomorrow? Check news, chart, OI & orderflow.`)}
                style={{ padding: "3px 8px", borderRadius: 5, border: `1px solid ${st.hasOptions ? "rgba(0,214,143,0.35)" : "rgba(255,255,255,0.14)"}`, background: "rgba(15,23,42,0.85)", color: st.hasOptions ? "#34d399" : "#cbd5e1", fontSize: "0.72rem", fontWeight: 800, cursor: "pointer" }}
              >
                {st.symbol}{st.hasOptions ? " · F&O" : ""}
              </button>
            ))}
          </div>
        </div>

        {/* Dynamic Quick Conversational & Budget Screener Chips */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
          {quickPrompts.map((qp) => (
            <button
              key={qp.label}
              type="button"
              onClick={() => setQuestion(qp.prompt)}
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                border: qp.label.includes("Budget") ? "1px solid rgba(0,214,143,0.45)" : "1px solid rgba(72,219,251,0.25)",
                background: qp.label.includes("Budget") ? "rgba(0,214,143,0.12)" : "rgba(72,219,251,0.08)",
                color: qp.label.includes("Budget") ? "#34d399" : "#7dd3fc",
                fontSize: "0.73rem",
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              {qp.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleAsk} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <textarea
            rows={2}
            data-gramm="false"
            data-gramm_editor="false"
            data-enable-grammarly="false"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask anything: e.g. 'Give me a stock option CE or PE for tomorrow under 1500 rs', 'Compare two stocks', or ask about any NSE stock/option..."
            style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 8, background: "rgba(6,9,19,0.92)", border: "1px solid rgba(72,219,251,0.35)", color: "#f8fafc", fontSize: "0.94rem", fontFamily: "monospace", resize: "vertical" }}
          />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input
              type="text"
              data-gramm="false"
              data-gramm_editor="false"
              data-enable-grammarly="false"
              value={extraUrlInput}
              onChange={(e) => setExtraUrlInput(e.target.value)}
              placeholder="Optional website URL(s) to scan with this query..."
              style={{ flex: 1, minWidth: 250, padding: "7px 10px", borderRadius: 7, background: "#060913", border: "1px solid rgba(255,255,255,0.18)", color: "#e2e8f0", fontSize: "0.8rem", fontFamily: "monospace" }}
            />
            <button
              type="submit"
              disabled={busy}
              style={{ padding: "8px 20px", borderRadius: 8, border: "none", background: busy ? "#334155" : "linear-gradient(135deg, #00D68F, #48DBFB)", color: "#060913", fontWeight: 900, fontSize: "0.9rem", cursor: busy ? "wait" : "pointer" }}
            >
              {busy ? "SCANNING MARKET..." : "ASK AI BOT"}
            </button>
          </div>
        </form>

        {busy && (
          <div style={{ marginTop: 8, padding: "7px 10px", borderRadius: 7, background: "rgba(72,219,251,0.1)", border: "1px solid rgba(72,219,251,0.3)", color: "#48DBFB", fontSize: "0.8rem", fontWeight: 800 }}>
            ● ACTIVE PIPELINE: {phase}
          </div>
        )}
        {errorMsg && (
          <div style={{ marginTop: 8, padding: "7px 10px", borderRadius: 7, background: "rgba(255,107,107,0.15)", border: "1px solid rgba(255,107,107,0.4)", color: "#FF6B6B", fontSize: "0.8rem", fontWeight: 800 }}>
            ⚠ {errorMsg}
          </div>
        )}
      </div>

      {/* 2. Clean Full-Width Website & News Watchlist */}
      <div className="hud-box" style={{ padding: 11 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 7 }}>
          <strong style={{ fontSize: "0.8rem", color: "#c4b5fd" }}>WEBSITE WATCHLIST ({sources.filter((s) => s.enabled).length}/{sources.length} ACTIVE · AUTO-SCANNED EVERY QUERY)</strong>
          <form onSubmit={handleAddSource} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <input data-gramm="false" data-gramm_editor="false" data-enable-grammarly="false" type="text" value={newSourceLabel} onChange={(e) => setNewSourceLabel(e.target.value)} placeholder="Site label" style={{ width: 115, padding: "4px 8px", borderRadius: 5, background: "#060913", border: "1px solid rgba(255,255,255,0.16)", color: "#f8fafc", fontSize: "0.73rem" }} />
            <input data-gramm="false" data-gramm_editor="false" data-enable-grammarly="false" type="text" value={newSourceUrl} onChange={(e) => setNewSourceUrl(e.target.value)} placeholder="https://.../{SYMBOL}" style={{ width: 220, padding: "4px 8px", borderRadius: 5, background: "#060913", border: "1px solid rgba(255,255,255,0.16)", color: "#f8fafc", fontSize: "0.73rem" }} />
            <button type="submit" style={{ padding: "4px 10px", borderRadius: 5, border: "1px solid #a29bfe", background: "rgba(162,155,254,0.18)", color: "#c4b5fd", fontWeight: 800, fontSize: "0.73rem", cursor: "pointer" }}>+ ADD LINK</button>
          </form>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {sources.map((s) => (
            <div key={s.id} style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 8px", borderRadius: 5, background: s.enabled ? "rgba(0,214,143,0.1)" : "rgba(255,255,255,0.04)", border: `1px solid ${s.enabled ? "rgba(0,214,143,0.3)" : "rgba(255,255,255,0.1)"}`, fontSize: "0.72rem" }}>
              <input type="checkbox" checked={Boolean(s.enabled)} onChange={(e) => handleToggleSource(s.id, e.target.checked)} style={{ cursor: "pointer" }} />
              <span title={s.urlTemplate} style={{ color: s.enabled ? "#e2e8f0" : "#64748b", fontWeight: 700 }}>{s.label}</span>
              {!s.builtin && <button type="button" onClick={() => handleRemoveSource(s.id)} style={{ background: "none", border: "none", color: "#FF6B6B", cursor: "pointer", fontWeight: 900, padding: 0 }}>×</button>}
            </div>
          ))}
        </div>
      </div>

      {/* 3. Active Scan Report + Budget Screener + History Thread */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 3fr) minmax(250px, 1fr)", gap: 10, alignItems: "start" }}>
        <div>
          {r ? (
            <div className="hud-box" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
              {/* Auto-Corrected Understanding Chip */}
              {r.nlp && (
                <div style={{ background: "rgba(15,23,42,0.85)", border: "1px solid rgba(162,155,254,0.28)", borderRadius: 7, padding: "6px 10px", fontSize: "0.75rem", display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
                  <span style={{ color: "#e2e8f0" }}>
                    <strong style={{ color: "#a29bfe" }}>UNDERSTOOD [{r.nlp.exactNeed || r.nlp.intentType}{r.nlp.isFollowUp ? " · FOLLOW-UP" : ""}]:</strong> {r.nlp.correctedQuestion}
                  </span>
                  {r.nlp.corrections?.length > 0 && (
                    <span style={{ color: "#34d399", fontWeight: 800 }}>
                      FIXED: {r.nlp.corrections.map((c) => `${c.from}→${c.to}`).join(" · ")}
                    </span>
                  )}
                </div>
              )}

              {/* Hero Verdict Header */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, paddingBottom: 10, borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  <RadialGauge
                    pct={q?.directionVerdict === "BEARISH" ? q.nextDayDownProbPct : q?.nextDayUpProbPct ?? 50}
                    valueText={`${q?.directionVerdict === "BEARISH" ? q.nextDayDownProbPct : q?.nextDayUpProbPct ?? 50}%`}
                    label={q?.directionVerdict || "SCAN"}
                    color={dirColor}
                    size={72}
                  />
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                      <strong style={{ fontSize: "1.16rem", color: "#f8fafc" }}>
                        {inst?.symbol} · ₹{inst?.spotPrice} ({inst?.dayChgPct >= 0 ? "+" : ""}{inst?.dayChgPct}%)
                      </strong>
                      <span style={{ padding: "2px 8px", borderRadius: 6, background: `${dirColor}22`, color: dirColor, fontWeight: 900, fontSize: "0.78rem" }}>
                        {ai?.headlineVerdict || q?.tradeVerdict}
                      </span>
                      <span style={{ padding: "2px 8px", borderRadius: 6, background: "rgba(162,155,254,0.16)", color: "#c4b5fd", fontSize: "0.73rem", fontWeight: 800 }}>
                        {ai?.model || "quant"} ({ai?.tokensUsed || 0}T)
                      </span>
                    </div>
                    <div style={{ fontSize: "0.84rem", color: "#cbd5e1", lineHeight: 1.45 }}>
                      <strong style={{ color: "#FF6B6B" }}>DOWN PROB: {q?.nextDayDownProbPct}%</strong> · <strong style={{ color: "#00D68F" }}>UP PROB: {q?.nextDayUpProbPct}%</strong> · Confidence: <strong>{q?.confidence}</strong> (Net Score {q?.netScore})
                      {q?.impliedMovePct != null && <span style={{ color: "#7dd3fc" }}> · Implied ±{q.impliedMovePct}%</span>}
                      {!inst?.isIndex && q?.relativeStrength5D != null && (
                        <span style={{ color: q.relativeStrength5D >= 0 ? "#00D68F" : "#FF6B6B" }}> · 5D Alpha {q.relativeStrength5D >= 0 ? "+" : ""}{q.relativeStrength5D}%</span>
                      )}
                    </div>
                    {Array.isArray(q?.setupPatterns) && q.setupPatterns.length > 0 && (
                      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 5 }}>
                        {q.setupPatterns.slice(0, 4).map((pat) => (
                          <span key={pat} style={{ padding: "2px 7px", borderRadius: 5, background: "rgba(72,219,251,0.12)", border: "1px solid rgba(72,219,251,0.28)", color: "#7dd3fc", fontSize: "0.71rem", fontWeight: 800 }}>
                            {pat}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                {q?.recommendedOption && (
                  <div style={{ background: "rgba(6,9,19,0.88)", border: "1px solid rgba(72,219,251,0.32)", borderRadius: 9, padding: "8px 12px", minWidth: 230 }}>
                    <div style={{ fontSize: "0.72rem", color: "#7dd3fc", fontWeight: 900 }}>BEST OPTION CONTRACT ({q.recommendedOption.expiry})</div>
                    <div style={{ fontSize: "1rem", fontWeight: 900, color: q.recommendedOption.side === "PE" ? "#FF6B6B" : "#00D68F", marginTop: 2 }}>
                      {inst?.symbol} {q.recommendedOption.strike} {q.recommendedOption.side} @ ₹{q.recommendedOption.ltp}
                    </div>
                    <div style={{ fontSize: "0.76rem", color: "#cbd5e1", marginTop: 2 }}>
                      SL ₹{q.recommendedOption.sl} | T1 ₹{q.recommendedOption.tp1} | T2 ₹{q.recommendedOption.tp2}
                    </div>
                    <div style={{ fontSize: "0.71rem", color: "#94a3b8", marginTop: 2 }}>
                      Δ {q.recommendedOption.delta} · IV {q.recommendedOption.iv}% · Θ {q.recommendedOption.theta} · Lot ₹{q.recommendedOption.lotCapitalApprox}
                    </div>
                  </div>
                )}
              </div>

              {/* Detail Tabs */}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {[
                  ...(bs ? [["budget", `BUDGET PICKS <= ₹${bs.maxBudgetRs} (${bs.topPicks?.length || 0})`]] : []),
                  ["overview", "AI VERDICT & ACTION PLAN"],
                  ...(r.comparisons?.length >= 2 ? [["compare", `COMPARE (${r.comparisons.length} STOCKS)`]] : []),
                  ["charts", "MULTI-TF CHARTS & DAILY BARS"],
                  ["options", "ORDER BOOK & OPTION CHAIN OI"],
                  ["web", `NEWS & WEBSITES (${r.webData?.headlines?.length || 0})`],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setDetailTab(k)}
                    style={{
                      padding: "5px 12px",
                      borderRadius: 6,
                      border: detailTab === k ? "1px solid #48DBFB" : "1px solid rgba(255,255,255,0.12)",
                      background: detailTab === k ? "rgba(72,219,251,0.18)" : "rgba(6,9,19,0.7)",
                      color: detailTab === k ? "#48DBFB" : "#94a3b8",
                      fontSize: "0.75rem",
                      fontWeight: 900,
                      cursor: "pointer",
                    }}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {/* Budget Screener Results Table */}
              {detailTab === "budget" && bs && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ background: "rgba(0,214,143,0.08)", border: "1px solid rgba(0,214,143,0.28)", borderRadius: 8, padding: "8px 11px", fontSize: "0.78rem", color: "#e2e8f0" }}>
                    <strong style={{ color: "#00D68F" }}>LIVE F&O SCREENER SUMMARY:</strong> Scanned <strong>{bs.scannedFnoStocks}</strong> F&O stocks · Inspected <strong>{bs.chainsFetched}</strong> live option chains · Found <strong>{bs.qualifyingCount}</strong> liquid contracts with <strong>1 Lot &le; ₹{bs.maxBudgetRs}</strong> ({bs.side}).
                  </div>
                  <div style={{ background: "rgba(6,9,19,0.8)", borderRadius: 8, padding: 10, border: "1px solid rgba(255,255,255,0.08)" }}>
                    <div style={{ color: "#48DBFB", fontSize: "0.74rem", fontWeight: 900, marginBottom: 4 }}>AI BEST PICK EXPLANATION ({ai?.model})</div>
                    <div style={{ color: "#f1f5f9", fontSize: "0.85rem", lineHeight: 1.5 }}>{ai?.directAnswer}</div>
                  </div>
                  {bs.topPicks?.length > 0 ? (
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.75rem" }}>
                        <thead>
                          <tr style={{ color: "#94a3b8", borderBottom: "1px solid rgba(255,255,255,0.12)", textAlign: "left" }}>
                            <th style={{ padding: 6 }}>#</th><th>STOCK (SPOT / %)</th><th>CONTRACT (EXP)</th><th>OPT LTP × LOT</th><th>1-LOT COST</th><th>OTM %</th><th>Δ / IV%</th><th>SPRD %</th><th>SL / T1 / T2</th><th>ACTION</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bs.topPicks.map((p) => (
                            <tr key={`${p.symbol}-${p.strike}-${p.side}`} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                              <td style={{ padding: 6, fontWeight: 900, color: "#48DBFB" }}>#{p.rank}</td>
                              <td>
                                <strong style={{ color: "#f8fafc" }}>{p.symbol}</strong>{" "}
                                <span style={{ color: p.dayChgPct >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>
                                  ₹{p.spotPrice} ({p.dayChgPct >= 0 ? "+" : ""}{p.dayChgPct}%)
                                </span>
                              </td>
                              <td style={{ fontWeight: 900, color: p.side === "PE" ? "#FF6B6B" : "#00D68F" }}>
                                {p.strike} {p.side} ({p.expiry?.slice(5)})
                              </td>
                              <td>₹{p.ltp} × {p.lotSize}</td>
                              <td style={{ fontWeight: 900, color: "#00D68F" }}>₹{p.lotCost}</td>
                              <td>{p.distFromSpotPct}%</td>
                              <td>{p.delta} / {p.iv}%</td>
                              <td>{p.spreadPct != null ? `${p.spreadPct}%` : "--"}</td>
                              <td style={{ color: "#cbd5e1" }}>₹{p.sl} / ₹{p.tp1} / ₹{p.tp2}</td>
                              <td>
                                <button
                                  type="button"
                                  onClick={() => handleAsk(null, `Deep analyze ${p.symbol} ${p.strike} ${p.side} for tomorrow: check chart, OI walls, order flow & news.`)}
                                  style={{ padding: "3px 8px", borderRadius: 5, border: "1px solid #48DBFB", background: "rgba(72,219,251,0.14)", color: "#48DBFB", fontSize: "0.7rem", fontWeight: 800, cursor: "pointer" }}
                                >
                                  DEEP SCAN
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div style={{ padding: 10, borderRadius: 8, background: "rgba(254,202,87,0.1)", color: "#FECA57", fontSize: "0.8rem" }}>
                      {bs.error || (bs.cheapestSeen
                        ? `Zero liquid contracts fit under ₹${bs.maxBudgetRs} right now. Cheapest liquid seen: ${bs.cheapestSeen.symbol} ${bs.cheapestSeen.strike} ${bs.cheapestSeen.side} @ ₹${bs.cheapestSeen.ltp} × ${bs.cheapestSeen.lotSize} = ₹${bs.cheapestSeen.lotCost} (Exp ${bs.cheapestSeen.expiry}).`
                        : "No liquid F&O strikes matched under this budget.")}
                    </div>
                  )}
                </div>
              )}

              {detailTab === "compare" && r.comparisons?.length >= 2 && (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.77rem" }}>
                    <thead>
                      <tr style={{ color: "#94a3b8", borderBottom: "1px solid rgba(255,255,255,0.12)", textAlign: "left" }}>
                        <th style={{ padding: 6 }}>STOCK</th><th>SPOT (CHG%)</th><th>1D RSI / TREND</th><th>BUYER%</th><th>PCR</th><th>UP / DOWN %</th><th>VERDICT</th><th>STRIKE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.comparisons.map((c) => (
                        <tr key={c.symbol} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                          <td style={{ padding: 6, fontWeight: 900, color: "#48DBFB" }}>{c.symbol}</td>
                          <td style={{ color: c.dayChgPct >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>₹{c.spotPrice} ({c.dayChgPct >= 0 ? "+" : ""}{c.dayChgPct}%)</td>
                          <td>{c.rsi1d ?? "--"} · {c.trend1d ?? "--"}</td>
                          <td>{c.buyerPct}%</td>
                          <td>{c.pcr ?? "--"}</td>
                          <td><span style={{ color: "#00D68F" }}>{c.nextDayUpProbPct}%</span> / <span style={{ color: "#FF6B6B" }}>{c.nextDayDownProbPct}%</span></td>
                          <td style={{ color: c.directionVerdict === "BULLISH" ? "#00D68F" : c.directionVerdict === "BEARISH" ? "#FF6B6B" : "#FECA57", fontWeight: 900 }}>{c.directionVerdict} ({c.netScore})</td>
                          <td>{c.recommendedOption ? `${c.recommendedOption.strike}${c.recommendedOption.side}@₹${c.recommendedOption.ltp}` : "--"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {detailTab === "overview" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ background: "rgba(6,9,19,0.8)", borderRadius: 8, padding: 11, border: "1px solid rgba(255,255,255,0.08)" }}>
                    <div style={{ color: "#48DBFB", fontSize: "0.76rem", fontWeight: 900, marginBottom: 4 }}>AI CONVERSATIONAL ANSWER ({r.nlp?.exactNeed || "OUTLOOK"})</div>
                    <div style={{ color: "#f1f5f9", fontSize: "0.88rem", lineHeight: 1.55, whiteSpace: "pre-wrap" }}>{ai?.directAnswer}</div>
                    {q?.exactTriggerLevels && (
                      <div style={{ marginTop: 8, paddingTop: 7, borderTop: "1px solid rgba(255,255,255,0.08)", fontSize: "0.75rem", color: "#cbd5e1", display: "flex", flexWrap: "wrap", gap: 10 }}>
                        <span><strong style={{ color: "#FF6B6B" }}>BEAR TRIGGER:</strong> &lt; ₹{q.exactTriggerLevels.bearishBreakdownSpot}</span>
                        <span><strong style={{ color: "#00D68F" }}>BULL TRIGGER:</strong> &gt; ₹{q.exactTriggerLevels.bullishBreakoutSpot}</span>
                        <span>5m VWAP: ₹{q.exactTriggerLevels.vwap5m ?? "--"}</span>
                        <span>1D EMA20: ₹{q.exactTriggerLevels.ema20_1d ?? "--"}</span>
                        <span>OI Sup/Res: ₹{q.exactTriggerLevels.oiSupportWall ?? "--"} / ₹{q.exactTriggerLevels.oiResistanceWall ?? "--"}</span>
                      </div>
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 8 }}>
                    <div style={{ background: "rgba(6,9,19,0.78)", borderRadius: 8, padding: 10 }}>
                      <div style={{ color: "#a29bfe", fontSize: "0.74rem", fontWeight: 900, marginBottom: 4 }}>CHART & ORDER-FLOW SYNTHESIS</div>
                      <div style={{ color: "#cbd5e1", fontSize: "0.82rem", lineHeight: 1.45 }}>{ai?.chartOrderFlowSummary}</div>
                    </div>
                    <div style={{ background: "rgba(6,9,19,0.78)", borderRadius: 8, padding: 10 }}>
                      <div style={{ color: "#FECA57", fontSize: "0.74rem", fontWeight: 900, marginBottom: 4 }}>NEWS, WEBSITES & GLOBAL CUES IMPACT</div>
                      <div style={{ color: "#cbd5e1", fontSize: "0.82rem", lineHeight: 1.45 }}>{ai?.newsAndGlobalImpact}</div>
                    </div>
                  </div>
                  {ai?.optionActionPlan && (
                    <div style={{ background: "rgba(0,214,143,0.08)", border: "1px solid rgba(0,214,143,0.28)", borderRadius: 8, padding: 10 }}>
                      <div style={{ color: "#00D68F", fontSize: "0.74rem", fontWeight: 900, marginBottom: 4 }}>OPTION ACTION PLAN</div>
                      <div style={{ color: "#f8fafc", fontSize: "0.84rem", lineHeight: 1.45 }}>{ai.optionActionPlan}</div>
                    </div>
                  )}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 8 }}>
                    <div style={{ background: "rgba(0,214,143,0.06)", borderRadius: 8, padding: 9 }}>
                      <div style={{ color: "#00D68F", fontSize: "0.74rem", fontWeight: 900, marginBottom: 4 }}>BULLISH EVIDENCE ({q?.bullSignals?.length || 0})</div>
                      {(q?.bullSignals || []).map((s, i) => <div key={i} style={{ fontSize: "0.76rem", color: "#cbd5e1", marginBottom: 2 }}>+ {s}</div>)}
                    </div>
                    <div style={{ background: "rgba(255,107,107,0.06)", borderRadius: 8, padding: 9 }}>
                      <div style={{ color: "#FF6B6B", fontSize: "0.74rem", fontWeight: 900, marginBottom: 4 }}>BEARISH EVIDENCE ({q?.bearSignals?.length || 0})</div>
                      {(q?.bearSignals || []).map((s, i) => <div key={i} style={{ fontSize: "0.76rem", color: "#cbd5e1", marginBottom: 2 }}>- {s}</div>)}
                    </div>
                    <div style={{ background: "rgba(254,202,87,0.06)", borderRadius: 8, padding: 9 }}>
                      <div style={{ color: "#FECA57", fontSize: "0.74rem", fontWeight: 900, marginBottom: 4 }}>KEY RISKS & TRAPS</div>
                      {(ai?.keyRisks || q?.riskWarnings || []).map((s, i) => <div key={i} style={{ fontSize: "0.76rem", color: "#fde68a", marginBottom: 2 }}>⚠ {s}</div>)}
                    </div>
                  </div>
                </div>
              )}

              {detailTab === "charts" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8 }}>
                    {[r.timeframes?.m5, r.timeframes?.m15, r.timeframes?.d1].filter((x) => x?.available).map((tf) => (
                      <div key={tf.label} style={{ background: "rgba(6,9,19,0.8)", borderRadius: 8, padding: 10, border: "1px solid rgba(255,255,255,0.08)" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 900, marginBottom: 4 }}>
                          <span style={{ color: "#48DBFB" }}>{tf.label} STRUCTURE</span>
                          <span style={{ color: tf.trend.includes("BULL") ? "#00D68F" : tf.trend.includes("BEAR") ? "#FF6B6B" : "#FECA57" }}>{tf.trend}</span>
                        </div>
                        <div style={{ fontSize: "0.76rem", color: "#cbd5e1", lineHeight: 1.5 }}>
                          Close: ₹{tf.lastClose} (5B {tf.ret5Pct >= 0 ? "+" : ""}{tf.ret5Pct}%)<br />
                          EMA20: ₹{tf.ema20} | EMA50: ₹{tf.ema50}<br />
                          RSI(14): {tf.rsi} | ATR: {tf.atr} | Vol: {tf.volRatio}x<br />
                          Sup20: ₹{tf.support20} | Res20: ₹{tf.resistance20}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.76rem" }}>
                      <thead>
                        <tr style={{ color: "#94a3b8", borderBottom: "1px solid rgba(255,255,255,0.1)", textAlign: "left" }}>
                          <th style={{ padding: 5 }}>DATE</th><th>OPEN</th><th>HIGH</th><th>LOW</th><th>CLOSE</th><th>CHG %</th><th>VOLUME</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(r.recentDailyBars || []).map((b) => (
                          <tr key={b.date} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                            <td style={{ padding: 5, color: "#cbd5e1" }}>{b.date}</td>
                            <td>₹{b.o}</td><td>₹{b.h}</td><td>₹{b.l}</td>
                            <td style={{ fontWeight: 900 }}>₹{b.c}</td>
                            <td style={{ color: b.pct >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>{b.pct >= 0 ? "+" : ""}{b.pct}%</td>
                            <td style={{ color: "#94a3b8" }}>{fmtOI(b.v)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {detailTab === "options" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8, fontSize: "0.78rem" }}>
                    <div style={{ background: "rgba(6,9,19,0.8)", padding: 9, borderRadius: 8 }}>
                      <div style={{ color: "#94a3b8" }}>ORDER BOOK BUYERS</div>
                      <strong style={{ fontSize: "1rem", color: (r.orderFlow?.buyerPct ?? 50) >= 52 ? "#00D68F" : "#FF6B6B" }}>
                        {r.orderFlow?.buyerPct ?? 50}% BUY / {(100 - (r.orderFlow?.buyerPct ?? 50)).toFixed(1)}% SELL
                      </strong>
                      <div style={{ color: "#64748b", fontSize: "0.7rem" }}>BuyQ {fmtOI(r.orderFlow?.buyQty)} / SellQ {fmtOI(r.orderFlow?.sellQty)}</div>
                    </div>
                    <div style={{ background: "rgba(6,9,19,0.8)", padding: 9, borderRadius: 8 }}>
                      <div style={{ color: "#94a3b8" }}>OPTION CHAIN PCR</div>
                      <strong style={{ fontSize: "1rem", color: "#48DBFB" }}>{r.optionChain?.pcr ?? "--"}</strong>
                      <div style={{ color: "#64748b", fontSize: "0.7rem" }}>PE-CE Chg: {r.optionChain?.peMinusCeChgL ?? 0}L</div>
                    </div>
                    <div style={{ background: "rgba(6,9,19,0.8)", padding: 9, borderRadius: 8 }}>
                      <div style={{ color: "#94a3b8" }}>OI WALLS (SUP / RES)</div>
                      <strong style={{ fontSize: "0.95rem", color: "#FECA57" }}>₹{r.optionChain?.supportWall ?? "--"} / ₹{r.optionChain?.resistanceWall ?? "--"}</strong>
                      <div style={{ color: "#64748b", fontSize: "0.7rem" }}>Exp {r.optionChain?.expiry ?? "--"}</div>
                    </div>
                  </div>
                  {r.optionChain?.rows?.length ? (
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.74rem", textAlign: "right" }}>
                        <thead>
                          <tr style={{ color: "#94a3b8", borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
                            <th>CE OI (CHG)</th><th>CE IV/Δ</th><th>CE LTP</th><th style={{ textAlign: "center" }}>STRIKE</th><th>PE LTP</th><th>PE IV/Δ</th><th>PE OI (CHG)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {r.optionChain.rows.map((row) => (
                            <tr key={row.strike} style={{ background: row.isAtm ? "rgba(72,219,251,0.1)" : "transparent", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                              <td style={{ padding: 4 }}>{fmtOI(row.ce_oi)} ({fmtOI(row.ce_chg_oi)})</td>
                              <td style={{ color: "#94a3b8" }}>{row.ce_iv}% / {row.ce_delta}</td>
                              <td style={{ color: "#00D68F", fontWeight: 800 }}>₹{row.ce_ltp}</td>
                              <td style={{ textAlign: "center", fontWeight: 900, color: "#f8fafc" }}>{row.strike}</td>
                              <td style={{ color: "#FF6B6B", fontWeight: 800 }}>₹{row.pe_ltp}</td>
                              <td style={{ color: "#94a3b8" }}>{row.pe_iv}% / {row.pe_delta}</td>
                              <td>{fmtOI(row.pe_oi)} ({fmtOI(row.pe_chg_oi)})</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div style={{ fontSize: "0.8rem", color: "#94a3b8" }}>No active Upstox Option Chain rows available for {inst?.symbol}.</div>
                  )}
                </div>
              )}

              {detailTab === "web" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {(r.webData?.websitesScanned || []).map((w, i) => (
                      <a key={i} href={w.url} target="_blank" rel="noreferrer" style={{ padding: "4px 8px", borderRadius: 6, background: w.ok ? "rgba(0,214,143,0.12)" : "rgba(255,107,107,0.12)", color: w.ok ? "#00D68F" : "#FF6B6B", fontSize: "0.74rem", textDecoration: "none", fontWeight: 800 }}>
                        {w.label} [{w.ok ? `HTTP ${w.status}` : w.snippet}] ↗
                      </a>
                    ))}
                  </div>
                  {(r.webData?.headlines || []).map((h, i) => (
                    <div key={i} style={{ background: "rgba(6,9,19,0.78)", padding: "7px 10px", borderRadius: 7, fontSize: "0.78rem" }}>
                      <div style={{ color: "#f8fafc", fontWeight: 800 }}>
                        {h.link ? <a href={h.link} target="_blank" rel="noreferrer" style={{ color: "#7dd3fc", textDecoration: "none" }}>{h.title} ↗</a> : h.title}
                      </div>
                      <div style={{ color: "#94a3b8", fontSize: "0.71rem", marginTop: 2 }}>{h.source} {h.publishedAt ? `· ${h.publishedAt}` : ""}</div>
                    </div>
                  ))}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 6 }}>
                    {(r.macroContext?.globalCues || []).slice(0, 8).map((g) => (
                      <div key={g.key} style={{ background: "rgba(6,9,19,0.78)", padding: "6px 8px", borderRadius: 6, fontSize: "0.74rem" }}>
                        <div style={{ color: "#94a3b8" }}>{g.label}</div>
                        <strong style={{ color: g.pChange >= 0 ? "#00D68F" : "#FF6B6B" }}>{g.last} ({g.pChange >= 0 ? "+" : ""}{g.pChange}%)</strong>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="hud-box" style={{ padding: 20, color: "#94a3b8", fontSize: "0.86rem" }}>
              Ask any stock, option, budget screener (<strong>under ₹1,500</strong>), comparison, or market question above — or search from <strong>{catalogStats.totalStocksAndIndices.toLocaleString("en-IN")} NSE stocks & indices</strong>.
            </div>
          )}
        </div>

        {/* Conversational Thread History Sidebar */}
        <div className="hud-box" style={{ padding: 11 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <strong style={{ fontSize: "0.82rem", color: "#48DBFB" }}>CHAT HISTORY ({history.length})</strong>
            {history.length > 0 && (
              <button type="button" onClick={handleClearHistory} style={{ background: "none", border: "none", color: "#FF6B6B", fontSize: "0.7rem", fontWeight: 800, cursor: "pointer" }}>CLEAR</button>
            )}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 540, overflowY: "auto" }}>
            {history.map((item) => (
              <div
                key={item.id}
                onClick={() => {
                  setActiveReport(item);
                  setDetailTab(item.budgetScan ? "budget" : item.comparisons?.length >= 2 ? "compare" : "overview");
                }}
                style={{
                  cursor: "pointer",
                  padding: "7px 9px",
                  borderRadius: 7,
                  background: activeReport?.id === item.id ? "rgba(72,219,251,0.14)" : "rgba(6,9,19,0.75)",
                  border: `1px solid ${activeReport?.id === item.id ? "rgba(72,219,251,0.4)" : "rgba(255,255,255,0.08)"}`,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.75rem", fontWeight: 900 }}>
                  <span style={{ color: "#f8fafc" }}>
                    {item.budgetScan
                      ? `BUDGET <= ₹${item.budgetScan.maxBudgetRs}`
                      : item.nlp?.intentType === "MULTI_STOCK_COMPARE"
                        ? `${item.comparisons?.map((c) => c.symbol).join(" vs ")}`
                        : `${item.symbol} · ₹${item.instrument?.spotPrice}`}
                  </span>
                  <span style={{ color: item.quant?.directionVerdict === "BEARISH" ? "#FF6B6B" : item.quant?.directionVerdict === "BULLISH" ? "#00D68F" : "#FECA57" }}>
                    {item.quant?.directionVerdict}
                  </span>
                </div>
                <div style={{ fontSize: "0.7rem", color: "#94a3b8", marginTop: 2 }}>{item.question?.slice(0, 62)}...</div>
                <div style={{ fontSize: "0.66rem", color: "#64748b", marginTop: 2 }}>{item.askedAt} · {item.aiAnalysis?.model}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
