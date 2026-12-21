import { useEffect, useRef, useState } from "react";

const API = import.meta.env?.DEV ? "http://localhost:5002" : (typeof window !== "undefined" ? window.location.origin : "http://localhost:5002");

function fmtOI(val) {
  if (val === null || val === undefined) return "--";
  const n = Number(val);
  if (Math.abs(n) >= 1e7) return `${(n / 1e7).toFixed(2)}Cr`;
  if (Math.abs(n) >= 1e5) return `${(n / 1e5).toFixed(2)}L`;
  return n.toLocaleString("en-IN");
}

function renderInlineMd(text = "") {
  const parts = [];
  const rx = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let m;
  let k = 0;
  while ((m = rx.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**")) {
      parts.push(<strong key={k++} style={{ color: "#f8fafc", fontWeight: 900 }}>{tok.slice(2, -2)}</strong>);
    } else {
      parts.push(
        <code key={k++} style={{ padding: "1px 5px", borderRadius: 4, background: "rgba(72,219,251,0.12)", color: "#7dd3fc", fontSize: "0.86em" }}>
          {tok.slice(1, -1)}
        </code>
      );
    }
    last = rx.lastIndex;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function SafeMarkdown({ content = "" }) {
  const lines = String(content || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let listItems = [];
  let tableRows = [];

  const flushList = (keyBase) => {
    if (!listItems.length) return;
    blocks.push(
      <ul key={`ul_${keyBase}`} style={{ margin: "4px 0 8px 18px", padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        {listItems.map((it, idx) => (
          <li key={idx} style={{ color: "#e2e8f0", fontSize: "0.88rem", lineHeight: 1.52 }}>{renderInlineMd(it)}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  const flushTable = (keyBase) => {
    if (!tableRows.length) return;
    const rows = tableRows.filter((r) => !/^\|[\s:|-]+\|$/.test(r.trim()));
    if (rows.length) {
      const parse = (ln) => ln.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = parse(rows[0]);
      const body = rows.slice(1).map(parse);
      blocks.push(
        <div key={`tbl_${keyBase}`} style={{ overflowX: "auto", margin: "6px 0" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.78rem" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid rgba(72,219,251,0.3)", color: "#7dd3fc", textAlign: "left" }}>
                {head.map((h, i) => <th key={i} style={{ padding: "5px 8px" }}>{renderInlineMd(h)}</th>)}
              </tr>
            </thead>
            <tbody>
              {body.map((r, ri) => (
                <tr key={ri} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                  {r.map((c, ci) => <td key={ci} style={{ padding: "5px 8px", color: "#e2e8f0" }}>{renderInlineMd(c)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    tableRows = [];
  };

  lines.forEach((raw, idx) => {
    const ln = raw.trim();
    if (ln.startsWith("|") && ln.endsWith("|")) {
      flushList(idx);
      tableRows.push(ln);
      return;
    }
    flushTable(idx);
    if (!ln) {
      flushList(idx);
      return;
    }
    if (/^#{1,3}\s+/.test(ln)) {
      flushList(idx);
      blocks.push(
        <div key={`h_${idx}`} style={{ color: "#48DBFB", fontWeight: 900, fontSize: "0.9rem", marginTop: idx > 0 ? 10 : 2, marginBottom: 4 }}>
          {renderInlineMd(ln.replace(/^#{1,3}\s+/, ""))}
        </div>
      );
      return;
    }
    if (/^[-*•]\s+/.test(ln) || /^\d+\.\s+/.test(ln)) {
      listItems.push(ln.replace(/^([-*•]|\d+\.)\s+/, ""));
      return;
    }
    flushList(idx);
    blocks.push(
      <p key={`p_${idx}`} style={{ margin: "4px 0 6px", color: "#e2e8f0", fontSize: "0.89rem", lineHeight: 1.56 }}>
        {renderInlineMd(ln)}
      </p>
    );
  });
  flushList("end");
  flushTable("end");
  return <div>{blocks}</div>;
}

function buildStarterPrompts(topStocks = []) {
  const s1 = topStocks[0]?.symbol || null;
  const items = [
    { label: "Budget options <= ₹1,500", prompt: "Give me a stock option CE or PE for tomorrow where 1 lot comes under 1500 rs" },
    { label: "Tomorrow gap up or down?", prompt: "Will tomorrow be gap up or gap down? Check our gap predictor, GIFT Nifty, crude oil, FII/DII and global cues." },
    { label: "Live bot signal & playbook", prompt: "What is our trading bot seeing right now? Show active signal, trap shield accuracy, and playbook performance." },
    { label: "Today's market & macro drivers", prompt: "Why is the market moving today and how are Crude Oil, India VIX, and news affecting tomorrow?" },
    { label: "Explain theta decay simply", prompt: "Explain option theta decay and IV crush in simple language with a ₹ example" },
  ];
  if (s1) {
    items.splice(1, 0, {
      label: `${s1} tomorrow outlook?`,
      prompt: `Check ${s1} for tomorrow: chart structure, live option chain OI, order flow, news, and best CE/PE contract.`,
    });
  }
  return items;
}

function MessageDataDrawer({ report, onDeepAsk }) {
  const [drawer, setDrawer] = useState(null);
  const q = report.quant;
  const inst = report.instrument;
  const bs = report.budgetScan;
  const isConcept = report.nlp?.exactNeed === "CONCEPT_EXPLAIN";

  if (isConcept) return null;

  const hasBudget = Boolean(bs?.topPicks?.length);
  const hasCompare = (report.comparisons?.length || 0) >= 2;
  const hasOptions = Boolean(report.optionChain?.rows?.length);
  const hasNews = Boolean(report.webData?.headlines?.length);
  const hasCharts = Boolean(report.timeframes?.d1?.available || report.timeframes?.m5?.available);
  const hasFund = Boolean(report.fundamentalsData?.fundamentals || report.fundamentalsData?.filings?.length);
  const sourcesUsed = Array.isArray(report.sourcesUsed) ? report.sourcesUsed : [];

  return (
    <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      {/* Compact Inline Metric Strip */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        {inst?.spotPrice > 0 && (
          <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(15,23,42,0.9)", border: "1px solid rgba(255,255,255,0.12)", fontSize: "0.75rem", fontWeight: 800, color: "#f8fafc" }}>
            {inst.symbol} ₹{inst.spotPrice}{" "}
            <span style={{ color: inst.dayChgPct >= 0 ? "#00D68F" : "#FF6B6B" }}>
              ({inst.dayChgPct >= 0 ? "+" : ""}{inst.dayChgPct}%)
            </span>
          </span>
        )}
        {q?.directionVerdict && (
          <span style={{ padding: "3px 9px", borderRadius: 6, fontSize: "0.74rem", fontWeight: 900, background: q.directionVerdict === "BULLISH" ? "rgba(0,214,143,0.14)" : q.directionVerdict === "BEARISH" ? "rgba(255,107,107,0.14)" : "rgba(254,202,87,0.14)", color: q.directionVerdict === "BULLISH" ? "#00D68F" : q.directionVerdict === "BEARISH" ? "#FF6B6B" : "#FECA57" }}>
            {q.directionVerdict} · {q.directionVerdict === "BEARISH" ? `${q.nextDayDownProbPct}%↓` : `${q.nextDayUpProbPct}%↑`} (Score {q.netScore})
          </span>
        )}
        {report.requestedContract && (
          <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(72,219,251,0.14)", border: "1px solid rgba(72,219,251,0.35)", fontSize: "0.74rem", fontWeight: 900, color: "#7dd3fc" }}>
            {report.requestedContract.matchedStrike} {report.requestedContract.side} @ ₹{report.requestedContract.ltp} (Δ {report.requestedContract.delta}, Θ {report.requestedContract.theta})
          </span>
        )}
        {!report.requestedContract && q?.recommendedOption && (
          <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(162,155,254,0.14)", border: "1px solid rgba(162,155,254,0.32)", fontSize: "0.74rem", fontWeight: 800, color: "#c4b5fd" }}>
            {q.recommendedOption.strike} {q.recommendedOption.side} @ ₹{q.recommendedOption.ltp} · SL ₹{q.recommendedOption.sl} / T1 ₹{q.recommendedOption.tp1}
          </span>
        )}
        {report.optionChain?.pcr != null && (
          <span style={{ padding: "3px 9px", borderRadius: 6, background: "rgba(255,255,255,0.06)", fontSize: "0.73rem", color: "#cbd5e1", fontWeight: 800 }}>
            PCR {report.optionChain.pcr} · Sup {report.optionChain.supportWall ?? "--"} / Res {report.optionChain.resistanceWall ?? "--"}
          </span>
        )}
      </div>

      {/* Inline Budget Picks Table (Always Visible When Screened) */}
      {hasBudget && (
        <div style={{ overflowX: "auto", background: "rgba(6,9,19,0.72)", border: "1px solid rgba(0,214,143,0.28)", borderRadius: 8, padding: 8 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.75rem" }}>
            <thead>
              <tr style={{ color: "#34d399", borderBottom: "1px solid rgba(255,255,255,0.1)", textAlign: "left" }}>
                <th style={{ padding: 5 }}>#</th><th>CONTRACT</th><th>LTP × LOT</th><th>1-LOT</th><th>Δ / IV</th><th>SL / T1</th><th></th>
              </tr>
            </thead>
            <tbody>
              {bs.topPicks.slice(0, 6).map((p) => (
                <tr key={`${p.symbol}_${p.strike}_${p.side}`} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                  <td style={{ padding: 5, fontWeight: 900, color: "#48DBFB" }}>#{p.rank}</td>
                  <td style={{ fontWeight: 800, color: p.side === "PE" ? "#FF6B6B" : "#00D68F" }}>{p.symbol} {p.strike} {p.side} ({p.expiry?.slice(5)})</td>
                  <td>₹{p.ltp} × {p.lotSize}</td>
                  <td style={{ fontWeight: 900, color: "#00D68F" }}>₹{p.lotCost}</td>
                  <td style={{ color: "#cbd5e1" }}>{p.delta} / {p.iv}%</td>
                  <td style={{ color: "#cbd5e1" }}>₹{p.sl} / ₹{p.tp1}</td>
                  <td>
                    <button
                      type="button"
                      onClick={() => onDeepAsk(`Deep analyze ${p.symbol} ${p.strike} ${p.side} for tomorrow: check chart, OI walls, order flow & news.`)}
                      style={{ padding: "2px 8px", borderRadius: 5, border: "1px solid #48DBFB", background: "rgba(72,219,251,0.14)", color: "#48DBFB", fontSize: "0.7rem", fontWeight: 800, cursor: "pointer" }}
                    >
                      Ask →
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Inline Comparison Table */}
      {hasCompare && (
        <div style={{ overflowX: "auto", background: "rgba(6,9,19,0.72)", border: "1px solid rgba(72,219,251,0.28)", borderRadius: 8, padding: 8 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.75rem" }}>
            <thead>
              <tr style={{ color: "#7dd3fc", borderBottom: "1px solid rgba(255,255,255,0.1)", textAlign: "left" }}>
                <th style={{ padding: 5 }}>SYMBOL</th><th>SPOT</th><th>1D RSI</th><th>BUY%</th><th>PCR</th><th>SCORE</th><th>VERDICT</th>
              </tr>
            </thead>
            <tbody>
              {report.comparisons.map((c) => (
                <tr key={c.symbol} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                  <td style={{ padding: 5, fontWeight: 900, color: "#f8fafc" }}>{c.symbol}</td>
                  <td style={{ color: c.dayChgPct >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>₹{c.spotPrice} ({c.dayChgPct >= 0 ? "+" : ""}{c.dayChgPct}%)</td>
                  <td>{c.rsi1d ?? "--"}</td>
                  <td>{c.buyerPct}%</td>
                  <td>{c.pcr ?? "--"}</td>
                  <td style={{ fontWeight: 900 }}>{c.netScore}</td>
                  <td style={{ color: c.directionVerdict === "BULLISH" ? "#00D68F" : c.directionVerdict === "BEARISH" ? "#FF6B6B" : "#FECA57", fontWeight: 900 }}>{c.directionVerdict}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Collapsible Evidence Drawers */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        {hasCharts && <button type="button" onClick={() => setDrawer(drawer === "charts" ? null : "charts")} style={{ padding: "3px 9px", borderRadius: 5, border: "1px solid rgba(255,255,255,0.14)", background: drawer === "charts" ? "rgba(72,219,251,0.16)" : "transparent", color: drawer === "charts" ? "#48DBFB" : "#94a3b8", fontSize: "0.72rem", fontWeight: 800, cursor: "pointer" }}>{drawer === "charts" ? "▾" : "▸"} Charts (5m/15m/1D)</button>}
        {hasOptions && <button type="button" onClick={() => setDrawer(drawer === "oi" ? null : "oi")} style={{ padding: "3px 9px", borderRadius: 5, border: "1px solid rgba(255,255,255,0.14)", background: drawer === "oi" ? "rgba(72,219,251,0.16)" : "transparent", color: drawer === "oi" ? "#48DBFB" : "#94a3b8", fontSize: "0.72rem", fontWeight: 800, cursor: "pointer" }}>{drawer === "oi" ? "▾" : "▸"} Option Chain ({report.optionChain.rows.length})</button>}
        {hasFund && <button type="button" onClick={() => setDrawer(drawer === "fund" ? null : "fund")} style={{ padding: "3px 9px", borderRadius: 5, border: "1px solid rgba(162,155,254,0.3)", background: drawer === "fund" ? "rgba(162,155,254,0.2)" : "transparent", color: drawer === "fund" ? "#c4b5fd" : "#a5b4fc", fontSize: "0.72rem", fontWeight: 800, cursor: "pointer" }}>{drawer === "fund" ? "▾" : "▸"} Fundamentals & Filings</button>}
        {hasNews && <button type="button" onClick={() => setDrawer(drawer === "news" ? null : "news")} style={{ padding: "3px 9px", borderRadius: 5, border: "1px solid rgba(255,255,255,0.14)", background: drawer === "news" ? "rgba(72,219,251,0.16)" : "transparent", color: drawer === "news" ? "#48DBFB" : "#94a3b8", fontSize: "0.72rem", fontWeight: 800, cursor: "pointer" }}>{drawer === "news" ? "▾" : "▸"} News & Sources ({report.webData.headlines.length})</button>}
      </div>

      {sourcesUsed.length > 0 && (
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: "0.66rem", color: "#64748b", fontWeight: 800, marginRight: 2 }}>VERIFIED SOURCES ({sourcesUsed.length}):</span>
          {sourcesUsed.map((src) => (
            <span key={src} style={{ padding: "1px 6px", borderRadius: 999, background: "rgba(0,214,143,0.1)", border: "1px solid rgba(0,214,143,0.25)", color: "#6ee7b7", fontSize: "0.65rem", fontWeight: 700 }}>
              {src}
            </span>
          ))}
        </div>
      )}

      {drawer === "fund" && hasFund && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, background: "rgba(6,9,19,0.78)", border: "1px solid rgba(162,155,254,0.24)", borderRadius: 8, padding: 10 }}>
          {report.fundamentalsData?.fundamentals && (() => {
            const f = report.fundamentalsData.fundamentals;
            return (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, fontSize: "0.74rem", color: "#e2e8f0" }}>
                  <span><strong>MCap:</strong> {f.marketCap || "--"}</span>
                  <span><strong>P/E:</strong> {f.pe || "--"}</span>
                  <span><strong>ROE:</strong> {f.roe || "--"}</span>
                  <span><strong>ROCE:</strong> {f.roce || "--"}</span>
                  <span><strong>Book Val:</strong> {f.bookValue || "--"}</span>
                  <span><strong>Div Yield:</strong> {f.dividendYield || "--"}</span>
                  <span><strong>52W H/L:</strong> {f.highLow52W || "--"}</span>
                </div>
                {(f.pros?.length > 0 || f.cons?.length > 0) && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8, fontSize: "0.72rem" }}>
                    <div>
                      <strong style={{ color: "#00D68F" }}>Screener Pros</strong>
                      {(f.pros || []).map((p, i) => <div key={i} style={{ color: "#cbd5e1" }}>+ {p}</div>)}
                    </div>
                    <div>
                      <strong style={{ color: "#FF6B6B" }}>Screener Cons</strong>
                      {(f.cons || []).map((c, i) => <div key={i} style={{ color: "#cbd5e1" }}>- {c}</div>)}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
          {report.fundamentalsData?.filings?.length > 0 && (
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 6, fontSize: "0.73rem" }}>
              <strong style={{ color: "#c4b5fd" }}>Official NSE Corporate Filings</strong>
              {report.fundamentalsData.filings.slice(0, 4).map((fl, i) => (
                <div key={i} style={{ color: "#cbd5e1", marginTop: 2 }}>
                  <span style={{ color: "#94a3b8" }}>{fl.date}</span> · <strong>{fl.category}:</strong>{" "}
                  {fl.link ? <a href={fl.link} target="_blank" rel="noreferrer" style={{ color: "#7dd3fc", textDecoration: "none" }}>{fl.summary} ↗</a> : fl.summary}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {drawer === "charts" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 7, background: "rgba(6,9,19,0.75)", borderRadius: 8, padding: 9 }}>
          {[report.timeframes?.m5, report.timeframes?.m15, report.timeframes?.d1].filter((x) => x?.available).map((tf) => (
            <div key={tf.label} style={{ fontSize: "0.74rem", color: "#cbd5e1", lineHeight: 1.5 }}>
              <strong style={{ color: "#48DBFB" }}>{tf.label} · {tf.trend}</strong><br />
              Close ₹{tf.lastClose} · EMA20 ₹{tf.ema20}<br />
              RSI {tf.rsi} · Vol {tf.volRatio}x · ATR {tf.atr}<br />
              Sup ₹{tf.support20} / Res ₹{tf.resistance20}
            </div>
          ))}
        </div>
      )}

      {drawer === "oi" && hasOptions && (
        <div style={{ overflowX: "auto", background: "rgba(6,9,19,0.75)", borderRadius: 8, padding: 8 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.72rem", textAlign: "right" }}>
            <thead>
              <tr style={{ color: "#94a3b8", borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
                <th>CE OI</th><th>CE Δ/IV</th><th>CE LTP</th><th style={{ textAlign: "center" }}>STRIKE</th><th>PE LTP</th><th>PE Δ/IV</th><th>PE OI</th>
              </tr>
            </thead>
            <tbody>
              {report.optionChain.rows.map((row) => (
                <tr key={row.strike} style={{ background: row.isAtm ? "rgba(72,219,251,0.1)" : "transparent", borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                  <td style={{ padding: 3 }}>{fmtOI(row.ce_oi)}</td>
                  <td style={{ color: "#94a3b8" }}>{row.ce_delta} / {row.ce_iv}%</td>
                  <td style={{ color: "#00D68F", fontWeight: 800 }}>₹{row.ce_ltp}</td>
                  <td style={{ textAlign: "center", fontWeight: 900, color: "#f8fafc" }}>{row.strike}</td>
                  <td style={{ color: "#FF6B6B", fontWeight: 800 }}>₹{row.pe_ltp}</td>
                  <td style={{ color: "#94a3b8" }}>{row.pe_delta} / {row.pe_iv}%</td>
                  <td>{fmtOI(row.pe_oi)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {drawer === "news" && hasNews && (
        <div style={{ display: "flex", flexDirection: "column", gap: 5, background: "rgba(6,9,19,0.75)", borderRadius: 8, padding: 8 }}>
          {report.webData.headlines.slice(0, 8).map((h, i) => (
            <div key={i} style={{ fontSize: "0.76rem", color: "#cbd5e1" }}>
              {h.link ? <a href={h.link} target="_blank" rel="noreferrer" style={{ color: "#7dd3fc", textDecoration: "none", fontWeight: 700 }}>{h.title} ↗</a> : h.title}
              <span style={{ color: "#64748b", fontSize: "0.7rem" }}> · {h.source}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AiBotView() {
  const [question, setQuestion] = useState("");
  const [extraUrlInput, setExtraUrlInput] = useState("");
  const [newSourceUrl, setNewSourceUrl] = useState("");
  const [newSourceLabel, setNewSourceLabel] = useState("");
  const [stockSearch, setStockSearch] = useState("");
  const [stockMatches, setStockMatches] = useState([]);
  const [modelCount, setModelCount] = useState(0);
  const [activeProvider, setActiveProvider] = useState("");
  const [routerOk, setRouterOk] = useState(false);
  const [catalogStats, setCatalogStats] = useState({ totalStocksAndIndices: 0, learnedTyposCount: 0, topAskedStocks: [] });
  const [sources, setSources] = useState([]);
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("IDLE");
  const [liveSteps, setLiveSteps] = useState([]);
  const [errorMsg, setErrorMsg] = useState("");
  const [showTools, setShowTools] = useState(false);
  const [openStepsById, setOpenStepsById] = useState({});
  const chatBoxRef = useRef(null);
  const autoScrollRef = useRef(true);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  async function fetchState() {
    try {
      const res = await fetch(`${API}/api/ai-bot/state`).then((r) => r.json());
      if (res?.success) {
        setSources(res.sources || []);
        setHistory(res.history || []);
        setRouterOk(Boolean(res.router?.ok));
        setActiveProvider(res.router?.activeProvider || "");
        setModelCount(Number(res.router?.modelCount ?? 0));
        if (res.catalogStats) setCatalogStats(res.catalogStats);
      }
    } catch {
      // ignore transient error
    }
  }

  useEffect(() => {
    fetchState();
  }, []);

  useEffect(() => {
    if (!showTools) return;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`${API}/api/ai-bot/stocks?q=${encodeURIComponent(stockSearch.trim())}`).then((r) => r.json());
        if (res?.success) setStockMatches(res.matches || []);
      } catch {
        // ignore search failure
      }
    }, 180);
    return () => clearTimeout(t);
  }, [stockSearch, showTools]);

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(async () => {
      try {
        const res = await fetch(`${API}/api/ai-bot/state`).then((r) => r.json());
        if (res?.state?.phase && res.state.phase !== "IDLE") setPhase(res.state.phase);
        if (Array.isArray(res?.state?.liveSteps)) setLiveSteps(res.state.liveSteps);
      } catch {
        // ignore
      }
    }, 800);
    return () => clearInterval(t);
  }, [busy]);

  const handleChatScroll = () => {
    const el = chatBoxRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    autoScrollRef.current = nearBottom;
    setShowScrollBottom(!nearBottom && history.length > 0);
  };

  const scrollChatBottom = () => {
    const el = chatBoxRef.current;
    if (!el) return;
    autoScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
    setShowScrollBottom(false);
  };

  useEffect(() => {
    const el = chatBoxRef.current;
    if (!el) return;
    if (autoScrollRef.current) {
      el.scrollTop = el.scrollHeight;
      setShowScrollBottom(false);
    } else {
      setShowScrollBottom(true);
    }
  }, [history.length, busy]);

  async function sendPrompt(overridePrompt = null) {
    const promptText = String(overridePrompt ?? question).trim();
    if (!promptText || busy) return;
    setErrorMsg("");
    setQuestion("");
    setBusy(true);
    setLiveSteps([]);
    setPhase("Planning tools & understanding typos...");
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
        setHistory(res.history || []);
        setSources(res.sources || sources);
        if (res.catalogStats) setCatalogStats(res.catalogStats);
        setExtraUrlInput("");
      } else {
        setErrorMsg(res?.error || "Agent request failed");
      }
    } catch (err) {
      setErrorMsg(err?.message || "Request failed");
    } finally {
      setBusy(false);
      setPhase("IDLE");
      setLiveSteps([]);
    }
  }

  async function handleAddSource(e) {
    e.preventDefault();
    if (!newSourceUrl.trim()) return;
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
      } else setErrorMsg(res?.error || "Failed to add URL");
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

  async function handleClearChat() {
    const res = await fetch(`${API}/api/ai-bot/history/clear`, { method: "POST" }).then((r) => r.json());
    if (res?.success) setHistory([]);
  }

  // Show messages oldest -> newest like ChatGPT / Antigravity
  const messages = [...history].slice(0, 20).reverse();
  const latestReport = messages[messages.length - 1] || null;
  const starterPrompts = buildStarterPrompts(catalogStats.topAskedStocks);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "calc(100vh - 108px)", minHeight: 560, fontFamily: "system-ui, -apple-system, sans-serif", gap: 8 }}>
      {/* Compact Header Bar */}
      <div className="hud-box" style={{ padding: "8px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, flexShrink: 0, borderColor: "rgba(72,219,251,0.35)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className="pulse-dot" style={{ background: routerOk ? "#00D68F" : "#FECA57" }} />
          <strong style={{ color: "#48DBFB", fontSize: "0.95rem", fontFamily: "monospace" }}>MARKET AI AGENT</strong>
          <span style={{ padding: "2px 8px", borderRadius: 999, fontSize: "0.7rem", fontWeight: 800, background: routerOk ? "rgba(0,214,143,0.14)" : "rgba(254,202,87,0.14)", color: routerOk ? "#00D68F" : "#FECA57", fontFamily: "monospace" }}>
            {routerOk ? `${activeProvider || "AUTO"} · ${modelCount} models` : "QUANT FALLBACK"}
          </span>
          <span style={{ padding: "2px 8px", borderRadius: 999, fontSize: "0.7rem", fontWeight: 800, background: "rgba(56,189,248,0.12)", color: "#7dd3fc", fontFamily: "monospace" }}>
            {catalogStats.totalStocksAndIndices.toLocaleString("en-IN")} NSE/BSE · {sources.filter((s) => s.enabled).length} Web Sources
          </span>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            onClick={() => setShowTools((v) => !v)}
            style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid rgba(162,155,254,0.4)", background: showTools ? "rgba(162,155,254,0.2)" : "rgba(6,9,19,0.7)", color: "#c4b5fd", fontSize: "0.73rem", fontWeight: 800, cursor: "pointer" }}
          >
            {showTools ? "Hide Sources & Catalog" : "Sources & Stock Lookup"}
          </button>
          {history.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid rgba(255,107,107,0.35)", background: "rgba(255,107,107,0.1)", color: "#FF6B6B", fontSize: "0.73rem", fontWeight: 800, cursor: "pointer" }}
            >
              Clear Chat
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Watchlist + All-Stock Search Drawer */}
      {showTools && (
        <div className="hud-box" style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8, flexShrink: 0 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input
              type="text"
              data-gramm="false"
              value={stockSearch}
              onChange={(e) => setStockSearch(e.target.value)}
              placeholder={`Search ${catalogStats.totalStocksAndIndices || "3,600+"} NSE/BSE stocks...`}
              style={{ width: 260, padding: "5px 9px", borderRadius: 6, background: "#060913", border: "1px solid rgba(162,155,254,0.35)", color: "#f8fafc", fontSize: "0.76rem" }}
            />
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5, flex: 1 }}>
              {stockMatches.slice(0, 8).map((st) => (
                <button
                  key={st.symbol}
                  type="button"
                  onClick={() => {
                    setShowTools(false);
                    sendPrompt(`Analyze ${st.symbol} for tomorrow: live chart, option chain OI, order flow & news.`);
                  }}
                  style={{ padding: "3px 8px", borderRadius: 5, border: `1px solid ${st.hasOptions ? "rgba(0,214,143,0.35)" : "rgba(255,255,255,0.14)"}`, background: "#0f172a", color: st.hasOptions ? "#34d399" : "#cbd5e1", fontSize: "0.72rem", fontWeight: 800, cursor: "pointer" }}
                >
                  {st.symbol}{st.hasOptions ? " · F&O" : ""}
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
              {sources.map((s) => (
                <label key={s.id} style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 7px", borderRadius: 5, background: s.enabled ? "rgba(0,214,143,0.1)" : "rgba(255,255,255,0.04)", border: `1px solid ${s.enabled ? "rgba(0,214,143,0.28)" : "rgba(255,255,255,0.1)"}`, fontSize: "0.71rem", color: s.enabled ? "#e2e8f0" : "#64748b", cursor: "pointer" }}>
                  <input type="checkbox" checked={Boolean(s.enabled)} onChange={(e) => handleToggleSource(s.id, e.target.checked)} />
                  <span>{s.label}</span>
                  {!s.builtin && <button type="button" onClick={() => handleRemoveSource(s.id)} style={{ background: "none", border: "none", color: "#FF6B6B", cursor: "pointer", fontWeight: 900, padding: 0 }}>×</button>}
                </label>
              ))}
            </div>
            <form onSubmit={handleAddSource} style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              <input data-gramm="false" type="text" value={newSourceLabel} onChange={(e) => setNewSourceLabel(e.target.value)} placeholder="Label" style={{ width: 95, padding: "4px 7px", borderRadius: 5, background: "#060913", border: "1px solid rgba(255,255,255,0.16)", color: "#f8fafc", fontSize: "0.72rem" }} />
              <input data-gramm="false" type="text" value={newSourceUrl} onChange={(e) => setNewSourceUrl(e.target.value)} placeholder="https://.../{SYMBOL}" style={{ width: 200, padding: "4px 7px", borderRadius: 5, background: "#060913", border: "1px solid rgba(255,255,255,0.16)", color: "#f8fafc", fontSize: "0.72rem" }} />
              <button type="submit" style={{ padding: "4px 9px", borderRadius: 5, border: "1px solid #a29bfe", background: "rgba(162,155,254,0.18)", color: "#c4b5fd", fontWeight: 800, fontSize: "0.72rem", cursor: "pointer" }}>+ Add</button>
            </form>
          </div>
          <input data-gramm="false" type="text" value={extraUrlInput} onChange={(e) => setExtraUrlInput(e.target.value)} placeholder="Optional one-off URL(s) to crawl with your next message..." style={{ width: "100%", boxSizing: "border-box", padding: "5px 9px", borderRadius: 6, background: "#060913", border: "1px solid rgba(255,255,255,0.14)", color: "#e2e8f0", fontSize: "0.75rem" }} />
        </div>
      )}

      {/* Scrollable Chat Thread */}
      <div
        ref={chatBoxRef}
        onScroll={handleChatScroll}
        className="hud-box"
        style={{ position: "relative", flex: 1, overflowY: "auto", padding: "14px 16px", display: "flex", flexDirection: "column", gap: 16 }}
      >
        {!messages.length && !busy && (
          <div style={{ margin: "auto", maxWidth: 660, textAlign: "center", display: "flex", flexDirection: "column", gap: 14, padding: 20 }}>
            <div style={{ fontSize: "1.28rem", fontWeight: 900, color: "#f8fafc" }}>
              Ask anything about NSE/BSE stocks, options, news, or our live bot
            </div>
            <div style={{ fontSize: "0.86rem", color: "#94a3b8", lineHeight: 1.5 }}>
              Typos & Hinglish understood automatically. Every answer calls live tools — Upstox Option Chain OI, exact strikes, 5m/15m/1D charts, Moneycontrol news, live web search, and our Playbook v89 trading brain.
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
              {starterPrompts.map((qp) => (
                <button
                  key={qp.label}
                  type="button"
                  onClick={() => sendPrompt(qp.prompt)}
                  style={{ padding: "8px 13px", borderRadius: 999, border: "1px solid rgba(72,219,251,0.3)", background: "rgba(15,23,42,0.85)", color: "#7dd3fc", fontSize: "0.8rem", fontWeight: 700, cursor: "pointer" }}
                >
                  {qp.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => {
          const ai = msg.aiAnalysis || {};
          const steps = Array.isArray(msg.agentSteps) ? msg.agentSteps : [];
          const stepsOpen = Boolean(openStepsById[msg.id]);
          const bodyMd = ai.answerMarkdown || ai.directAnswer || "";
          return (
            <div key={msg.id} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {/* User Bubble (Right) */}
              <div style={{ alignSelf: "flex-end", maxWidth: "78%", background: "linear-gradient(135deg, rgba(108,92,231,0.32), rgba(72,219,251,0.2))", border: "1px solid rgba(72,219,251,0.35)", borderRadius: "14px 14px 4px 14px", padding: "9px 14px", color: "#f8fafc", fontSize: "0.9rem", lineHeight: 1.45 }}>
                <div>{msg.question}</div>
                <div style={{ fontSize: "0.68rem", color: "#94a3b8", marginTop: 4, textAlign: "right" }}>{msg.askedAt}</div>
              </div>

              {/* Assistant Bubble (Left) */}
              <div style={{ alignSelf: "flex-start", width: "min(96%, 940px)", background: "rgba(10,15,30,0.88)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: "14px 14px 14px 4px", padding: "12px 15px" }}>
                {/* Header + Model Pill + Collapsible Tool Trace */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                    <span style={{ color: "#48DBFB", fontWeight: 900, fontSize: "0.78rem", fontFamily: "monospace" }}>AI AGENT</span>
                    <span style={{ padding: "2px 7px", borderRadius: 999, background: ai.usedLlm ? "rgba(0,214,143,0.14)" : "rgba(254,202,87,0.14)", color: ai.usedLlm ? "#00D68F" : "#FECA57", fontSize: "0.69rem", fontWeight: 800, fontFamily: "monospace" }}>
                      {ai.model || "quant"} · {ai.tokensUsed || 0}T
                    </span>
                    {msg.nlp?.corrections?.length > 0 && (
                      <span style={{ padding: "2px 7px", borderRadius: 999, background: "rgba(162,155,254,0.14)", color: "#c4b5fd", fontSize: "0.69rem", fontWeight: 700 }}>
                        fixed: {msg.nlp.corrections.slice(0, 3).map((c) => `${c.from}→${c.to}`).join(", ")}
                      </span>
                    )}
                  </div>
                  {steps.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOpenStepsById((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))}
                      style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", color: "#94a3b8", borderRadius: 6, padding: "2px 8px", fontSize: "0.7rem", fontWeight: 700, cursor: "pointer", fontFamily: "monospace" }}
                    >
                      {stepsOpen ? "▾" : "▸"} {steps.length} tool steps
                    </button>
                  )}
                </div>

                {stepsOpen && steps.length > 0 && (
                  <div style={{ marginBottom: 10, padding: "7px 10px", borderRadius: 8, background: "rgba(6,9,19,0.85)", border: "1px solid rgba(255,255,255,0.08)", display: "flex", flexDirection: "column", gap: 4, fontFamily: "monospace", fontSize: "0.72rem" }}>
                    {steps.map((st, idx) => (
                      <div key={idx} style={{ color: st.status === "WARN" ? "#FECA57" : "#94a3b8" }}>
                        <strong style={{ color: st.status === "WARN" ? "#FECA57" : "#00D68F" }}>✓ {st.label}</strong> ({st.ms}ms) — {st.summary}
                      </div>
                    ))}
                  </div>
                )}

                {ai.headlineVerdict && (
                  <div style={{ fontSize: "0.96rem", fontWeight: 900, color: "#f8fafc", marginBottom: 6 }}>
                    {ai.headlineVerdict}
                  </div>
                )}

                <SafeMarkdown content={bodyMd} />

                <MessageDataDrawer report={msg} onDeepAsk={sendPrompt} />

                {/* Dynamic LLM Follow-Up Suggestions on Latest Message */}
                {msg.id === latestReport?.id && Array.isArray(ai.followUpSuggestions) && ai.followUpSuggestions.length > 0 && !busy && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 12, paddingTop: 9, borderTop: "1px solid rgba(255,255,255,0.07)" }}>
                    {ai.followUpSuggestions.map((fu) => (
                      <button
                        key={fu}
                        type="button"
                        onClick={() => sendPrompt(fu)}
                        style={{ padding: "5px 10px", borderRadius: 999, border: "1px solid rgba(72,219,251,0.28)", background: "rgba(72,219,251,0.08)", color: "#7dd3fc", fontSize: "0.75rem", fontWeight: 700, cursor: "pointer" }}
                      >
                        {fu} ↗
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {busy && (
          <div style={{ alignSelf: "flex-start", maxWidth: "78%", background: "rgba(10,15,30,0.88)", border: "1px solid rgba(72,219,251,0.35)", borderRadius: "14px 14px 14px 4px", padding: "10px 14px", fontFamily: "monospace", fontSize: "0.78rem", color: "#7dd3fc" }}>
            <div style={{ fontWeight: 900, marginBottom: liveSteps.length ? 6 : 0 }}>● {phase}</div>
            {liveSteps.map((st, idx) => (
              <div key={idx} style={{ color: "#94a3b8", fontSize: "0.72rem" }}>
                ✓ <strong style={{ color: "#00D68F" }}>{st.label}</strong> — {st.summary}
              </div>
            ))}
          </div>
        )}

        {errorMsg && (
          <div style={{ padding: "8px 12px", borderRadius: 8, background: "rgba(255,107,107,0.14)", border: "1px solid rgba(255,107,107,0.4)", color: "#FF6B6B", fontSize: "0.82rem", fontWeight: 800 }}>
            ⚠ {errorMsg}
          </div>
        )}
        {showScrollBottom && (
          <button
            type="button"
            onClick={scrollChatBottom}
            style={{
              position: "sticky",
              bottom: 6,
              alignSelf: "center",
              padding: "4px 12px",
              borderRadius: 999,
              border: "1px solid rgba(56,189,248,0.5)",
              background: "rgba(5,10,22,0.92)",
              color: "#7dd3fc",
              fontSize: "0.72rem",
              fontWeight: 900,
              cursor: "pointer",
            }}
          >
            ↓ Latest Reply
          </button>
        )}
      </div>

      {/* Sticky ChatGPT-style Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt();
        }}
        className="hud-box"
        style={{ padding: "8px 10px", display: "flex", gap: 8, alignItems: "flex-end", flexShrink: 0, borderColor: "rgba(72,219,251,0.38)" }}
      >
        <textarea
          rows={1}
          data-gramm="false"
          data-gramm_editor="false"
          data-enable-grammarly="false"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              sendPrompt();
            }
          }}
          placeholder="Ask anything about any stock, option strike, budget pick, news, or tomorrow's gap... (Enter to send, typos OK)"
          style={{ flex: 1, minHeight: 38, maxHeight: 120, padding: "9px 12px", borderRadius: 9, background: "#060913", border: "1px solid rgba(255,255,255,0.14)", color: "#f8fafc", fontSize: "0.9rem", resize: "none", fontFamily: "inherit" }}
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
          style={{ padding: "9px 20px", borderRadius: 9, border: "none", background: busy || !question.trim() ? "#334155" : "linear-gradient(135deg, #00D68F, #48DBFB)", color: "#060913", fontWeight: 900, fontSize: "0.88rem", cursor: busy ? "wait" : "pointer", flexShrink: 0 }}
        >
          {busy ? "Thinking..." : "Send"}
        </button>
      </form>
    </div>
  );
}
