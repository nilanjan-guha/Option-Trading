import { useEffect, useRef, useState } from "react";

const API = import.meta.env?.DEV ? "http://localhost:5002" : (typeof window !== "undefined" ? window.location.origin : "http://localhost:5002");

function playAlertSound(type = "entry") {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    if (type === "plan") {
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(820, ctx.currentTime + 0.14);
    } else if (type === "entry") {
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1180, ctx.currentTime + 0.15);
    } else {
      osc.frequency.setValueAtTime(520, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(360, ctx.currentTime + 0.22);
    }
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
  } catch {
    // ignore audio autoplay restriction
  }
}

function OptionFlowBar({ buyerPct = 50, volRatio = 1, surge = false, flowTag = "", support = null, resistance = null }) {
  const pct = Math.max(0, Math.min(100, Number(buyerPct ?? 50)));
  const isBull = pct >= 55;
  const isBear = pct <= 45;
  const barColor = isBull ? "#00D68F" : isBear ? "#FF6B6B" : "#48DBFB";
  const badgeColor = flowTag === "RES BREAK" || surge ? "#00D68F" : flowTag === "SELL PRESSURE" ? "#FF6B6B" : "#FECA57";

  return (
    <div style={{ marginTop: 4, textAlign: "left" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.64rem", gap: 4 }}>
        <span style={{ color: barColor, fontWeight: 800 }}>B:{pct}%</span>
        <span style={{ color: volRatio >= 1.35 ? "#FECA57" : "#64748b", fontWeight: volRatio >= 1.35 ? 800 : 400 }}>
          {Number(volRatio || 1).toFixed(1)}xV
        </span>
        {flowTag && flowTag !== "BALANCED" && (
          <span
            className={surge || flowTag === "RES BREAK" ? "pulse-surge" : ""}
            style={{
              padding: "1px 4px",
              borderRadius: 4,
              fontSize: "0.58rem",
              fontWeight: 800,
              background: `${badgeColor}22`,
              color: badgeColor,
              border: `1px solid ${badgeColor}55`,
            }}
          >
            {flowTag}
          </span>
        )}
      </div>
      <div
        style={{
          height: 5,
          borderRadius: 999,
          background: "rgba(255,107,107,0.28)",
          overflow: "hidden",
          marginTop: 2,
          boxShadow: surge ? "0 0 8px rgba(0,214,143,0.45)" : "none",
        }}
      >
        <div
          className={surge ? "flow-shimmer" : ""}
          style={{
            height: "100%",
            width: `${pct}%`,
            borderRadius: 999,
            background: isBull
              ? "linear-gradient(90deg, #00b894, #00D68F)"
              : isBear
                ? "linear-gradient(90deg, #e17055, #FF6B6B)"
                : "linear-gradient(90deg, #0984e3, #48DBFB)",
            transition: "width 0.55s cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        />
      </div>
      {(support != null || resistance != null) && (
        <div style={{ fontSize: "0.6rem", color: "#64748b", marginTop: 2 }}>
          S:₹{support ?? "--"} / R:₹{resistance ?? "--"}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState("live");
  const [indices, setIndices] = useState([]);
  const [activeSymbol, setActiveSymbol] = useState("NIFTY");
  const [ocData, setOcData] = useState({ rows: [], expiry: "--", note: "" });
  const [signal, setSignal] = useState(null);
  const [activeTrade, setActiveTrade] = useState(null);
  const [pendingPlan, setPendingPlan] = useState(null);
  const [buyerRadar, setBuyerRadar] = useState([]);
  const [todayTrades, setTodayTrades] = useState([]);
  const [agentThought, setAgentThought] = useState("");
  const [macro, setMacro] = useState({ indiaVix: null, vixChangePct: 0, heavyweights: [], fiiDiiBias: null });
  const [aiStatus, setAiStatus] = useState(null);
  const [aiBrief, setAiBrief] = useState(null);
  const [behaviorSummary, setBehaviorSummary] = useState(null);
  const [aiResearchBusy, setAiResearchBusy] = useState(false);
  const [streamConnected, setStreamConnected] = useState(false);
  const [manualFill, setManualFill] = useState("");
  const [tradeBusy, setTradeBusy] = useState(false);
  const [tradeFeedback, setTradeFeedback] = useState("");
  const lastSoundKeyRef = useRef("");
  const [backtest, setBacktest] = useState([]);
  const [scanner, setScanner] = useState({ lastScan: "--", results: {} });
  const [learning, setLearning] = useState({ state: {}, learned: { patterns: [] } });
  const [selectedDate, setSelectedDate] = useState(null);
  const [marketStatus, setMarketStatus] = useState(null);
  const [fiiDii, setFiiDii] = useState({ rows: [], bias: null, totalNet: 0 });
  const [gainers, setGainers] = useState([]);
  const [losers, setLosers] = useState([]);
  const [symbol, setSymbol] = useState("");
  const [quote, setQuote] = useState(null);
  const [lastSync, setLastSync] = useState("--");

  async function fetchLive() {
    try {
      const [idxRes, mktRes] = await Promise.all([
        fetch(`${API}/api/indices`).then((r) => r.json()),
        fetch(`${API}/api/market-status`).then((r) => r.json()),
      ]);
      if (idxRes.success && Array.isArray(idxRes.data)) {
        setIndices(idxRes.data);
        setLastSync(idxRes.timestamp || new Date().toLocaleTimeString("en-IN"));
      }
      if (mktRes.success) {
        setMarketStatus(mktRes.data);
      }
    } catch {
      // ignore transient network errors
    }
  }

  async function fetchSlow() {
    try {
      const [fiiRes, gainRes, loseRes, mktRes] = await Promise.all([
        fetch(`${API}/api/fii-dii`).then((r) => r.json()),
        fetch(`${API}/api/gainers`).then((r) => r.json()),
        fetch(`${API}/api/losers`).then((r) => r.json()),
        fetch(`${API}/api/market-status`).then((r) => r.json()),
      ]);
      if (fiiRes.success) {
        setFiiDii({
          rows: Array.isArray(fiiRes.rows) ? fiiRes.rows : Array.isArray(fiiRes.data) ? fiiRes.data : [],
          bias: fiiRes.bias || null,
          totalNet: fiiRes.totalNet || 0,
        });
      }
      if (gainRes.success && Array.isArray(gainRes.data)) setGainers(gainRes.data);
      if (loseRes.success && Array.isArray(loseRes.data)) setLosers(loseRes.data);
      if (mktRes.success) setMarketStatus(mktRes.data);
    } catch {
      // ignore
    }
  }

  async function fetchQuote(sym = symbol) {
    try {
      const res = await fetch(`${API}/api/quote?symbol=${encodeURIComponent(sym)}`).then((r) => r.json());
      if (res.success) setQuote(res.data);
    } catch {
      // ignore
    }
  }

  async function fetchOptionChain(sym = activeSymbol) {
    try {
      const res = await fetch(`${API}/api/option-chain?symbol=${encodeURIComponent(sym)}`).then((r) => r.json());
      if (res.success) setOcData(res);
    } catch {
      // ignore
    }
  }

  function applyBestSignal(res) {
    if (!res?.success) return;
    setSignal(res.trade || null);
    const at = res.activeTrade || null;
    const pp = res.pendingPlan || null;
    setActiveTrade(at);
    setPendingPlan(pp);
    if (Array.isArray(res.buyerRadar)) setBuyerRadar(res.buyerRadar);
    setTodayTrades(Array.isArray(res.todayTrades) ? res.todayTrades : []);
    if (res.agentThought) setAgentThought(res.agentThought);
    if (res.macro) setMacro(res.macro);
    if (res.aiStatus) setAiStatus(res.aiStatus);
    if (res.aiBrief) setAiBrief(res.aiBrief);
    if (res.behaviorSummary) setBehaviorSummary(res.behaviorSummary);

    if (at?.id && at.status === "OPEN") {
      const soundKey = `${at.id}|OPEN`;
      if (lastSoundKeyRef.current !== soundKey) {
        if (lastSoundKeyRef.current !== "") playAlertSound("entry");
        lastSoundKeyRef.current = soundKey;
      }
    } else if (at?.id && at.alert) {
      const soundKey = `${at.id}|EXIT`;
      if (lastSoundKeyRef.current !== soundKey) {
        if (lastSoundKeyRef.current !== "") playAlertSound("exit");
        lastSoundKeyRef.current = soundKey;
      }
    } else if (pp?.id) {
      const soundKey = `${pp.id}|PLAN`;
      if (lastSoundKeyRef.current !== soundKey) {
        if (lastSoundKeyRef.current !== "") playAlertSound("plan");
        lastSoundKeyRef.current = soundKey;
      }
    }
  }

  useEffect(() => {
    fetchLive();
    fetchSlow();
    fetchSignal();
    const slowTimer = setInterval(fetchSlow, 10000);
    return () => clearInterval(slowTimer);
  }, []);

  async function handlePlanAction(action) {
    if (!pendingPlan?.symbol || tradeBusy) return;
    setTradeBusy(true);
    setTradeFeedback("");
    try {
      const endpoint = action === "execute" ? "/api/plan/execute" : "/api/plan/cancel";
      const res = await fetch(`${API}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: pendingPlan.symbol }),
      }).then((r) => r.json());
      if (res.success && res.bestSignal) {
        applyBestSignal(res.bestSignal);
        setTradeFeedback(action === "execute" ? "Triggered pending plan @ CMP" : "Pending plan cancelled");
      }
    } catch {
      setTradeFeedback("Network error updating plan");
    } finally {
      setTradeBusy(false);
    }
  }

  async function fetchSignal() {
    try {
      const res = await fetch(`${API}/api/best-signal`).then((r) => r.json());
      applyBestSignal(res);
    } catch {
      // ignore
    }
  }

  async function handleManualEnter() {
    if (!activeTrade?.symbol || tradeBusy) return;
    const raw = manualFill !== "" ? Number(manualFill) : Number(activeTrade.currentLtp ?? activeTrade.entry);
    if (!Number.isFinite(raw) || raw <= 0) {
      setTradeFeedback("Enter a valid fill price");
      return;
    }
    setTradeBusy(true);
    setTradeFeedback("");
    try {
      const res = await fetch(`${API}/api/trade/enter`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: activeTrade.symbol, entryPrice: raw }),
      }).then((r) => r.json());
      if (res.success) {
        setManualFill("");
        setTradeFeedback(`Confirmed entry @ ₹${res.activeTrade?.entry ?? raw}`);
        if (res.bestSignal) applyBestSignal(res.bestSignal);
        else fetchSignal();
      } else {
        setTradeFeedback(res.message || "Entry update failed");
      }
    } catch {
      setTradeFeedback("Network error updating entry");
    } finally {
      setTradeBusy(false);
    }
  }

  async function handleManualClose() {
    if (!activeTrade?.symbol || tradeBusy) return;
    setTradeBusy(true);
    setTradeFeedback("");
    try {
      const res = await fetch(`${API}/api/trade/close`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: activeTrade.symbol }),
      }).then((r) => r.json());
      if (res.success) {
        setManualFill("");
        setTradeFeedback(`Closed @ ₹${(res.closedTrade || res.activeTrade)?.exitPrice ?? "--"}`);
        if (res.bestSignal) applyBestSignal(res.bestSignal);
        else fetchSignal();
      } else {
        setTradeFeedback(res.message || "Manual close failed");
      }
    } catch {
      setTradeFeedback("Network error closing trade");
    } finally {
      setTradeBusy(false);
    }
  }

  async function handleMissedTrade() {
    if (!activeTrade?.symbol || tradeBusy) return;
    setTradeBusy(true);
    setTradeFeedback("");
    try {
      const res = await fetch(`${API}/api/trade/miss`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: activeTrade.symbol }),
      }).then((r) => r.json());
      if (res.success && res.bestSignal) {
        applyBestSignal(res.bestSignal);
        setTradeFeedback("Released entry window — waiting for next clean trade");
      }
    } catch {
      setTradeFeedback("Network error dismissing window");
    } finally {
      setTradeBusy(false);
    }
  }

  async function fetchBacktest(sym = activeSymbol) {
    try {
      const res = await fetch(`${API}/api/backtest?symbol=${encodeURIComponent(sym)}`).then((r) => r.json());
      if (res.success && Array.isArray(res.stats)) setBacktest(res.stats);
    } catch {
      // ignore
    }
  }

  async function fetchScanner() {
    try {
      const res = await fetch(`${API}/api/scanner`).then((r) => r.json());
      if (res.success) setScanner({ lastScan: res.lastScan, results: res.results || {} });
    } catch {
      // ignore
    }
  }

  async function fetchLearning() {
    try {
      const res = await fetch(`${API}/api/learning`).then((r) => r.json());
      if (res.success) {
        setLearning({
          state: res.state || {},
          learned: res.learned || { patterns: [] },
          playbook: res.playbook || res.learned?.playbook || {},
          vault: res.vault || {},
          aiResearch: res.aiResearch || null,
        });
      }
    } catch {
      // ignore
    }
  }

  async function triggerVaultScan() {
    try {
      await fetch(`${API}/api/vault/run`, { method: "POST" });
      fetchLearning();
    } catch {
      // ignore
    }
  }

  async function toggleVaultAuto() {
    try {
      await fetch(`${API}/api/vault/toggle`, { method: "POST" });
      fetchLearning();
    } catch {
      // ignore
    }
  }

  async function triggerDeepScan() {
    try {
      await fetch(`${API}/api/learning/run`, { method: "POST" });
      fetchLearning();
    } catch {
      // ignore
    }
  }

  async function triggerAiResearch() {
    if (aiResearchBusy) return;
    setAiResearchBusy(true);
    try {
      await fetch(`${API}/api/ai/research/run`, { method: "POST" });
      fetchLearning();
    } catch {
      // ignore
    } finally {
      setTimeout(() => setAiResearchBusy(false), 1500);
    }
  }

  useEffect(() => {
    fetchOptionChain(activeSymbol);
    fetchBacktest(activeSymbol);
    fetchScanner();
    fetchLearning();

    const symNow = activeSymbol;
    const es = new EventSource(`${API}/api/stream?symbol=${encodeURIComponent(symNow)}`);
    es.onopen = () => setStreamConnected(true);
    es.onmessage = (evt) => {
      try {
        const payload = JSON.parse(evt.data);
        setStreamConnected(true);
        if (Array.isArray(payload.indices)) setIndices(payload.indices);
        if (payload.timestamp) setLastSync(payload.timestamp);
        if (payload.optionChain?.rows?.length && payload.optionChain.symbol === symNow) {
          setOcData(payload.optionChain);
        }
        if (payload.bestSignal) applyBestSignal(payload.bestSignal);
      } catch {
        // ignore malformed SSE frame
      }
    };
    es.onerror = () => setStreamConnected(false);

    const ocTimer = setInterval(() => fetchOptionChain(symNow), 5000);
    const scanTimer = setInterval(fetchScanner, 5000);
    const learnTimer = setInterval(fetchLearning, 2000);
    return () => {
      es.close();
      clearInterval(ocTimer);
      clearInterval(scanTimer);
      clearInterval(learnTimer);
    };
  }, [activeSymbol]);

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
    return <span style={{ color, fontSize: "0.72rem" }}>{sign}{fmtOI(n)}</span>;
  }

  const capMkt = Array.isArray(marketStatus?.marketState)
    ? marketStatus.marketState.find((m) => m.market === "Capital Market")
    : null;

  return (
    <div style={{ minHeight: "100vh", background: "#0a0e1a", color: "#f1f5f9", fontFamily: "Inter, system-ui, sans-serif", padding: "24px" }}>
      <style>{`
        @keyframes pulseSurge {
          0%, 100% { box-shadow: 0 0 0 0 rgba(0, 214, 143, 0.45); opacity: 1; }
          50% { box-shadow: 0 0 10px 2px rgba(0, 214, 143, 0.75); opacity: 0.86; }
        }
        @keyframes flowShimmer {
          0% { filter: brightness(1); }
          50% { filter: brightness(1.28); }
          100% { filter: brightness(1); }
        }
        .pulse-surge { animation: pulseSurge 1.6s ease-in-out infinite; }
        .flow-shimmer { animation: flowShimmer 1.4s ease-in-out infinite; }
      `}</style>
      <div style={{ width: "100%", margin: "0 auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20, flexWrap: "wrap", gap: 12 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: "1.35rem", fontWeight: 800 }}>NSE Real-Time Market Dashboard</h1>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <button
              onClick={() => setActiveTab("live")}
              style={{
                padding: "7px 14px",
                borderRadius: 8,
                border: "1px solid rgba(255,255,255,0.12)",
                background: activeTab === "live" ? "#6C5CE7" : "rgba(20,25,40,0.9)",
                color: "#fff",
                fontWeight: 700,
                fontSize: "0.8rem",
                cursor: "pointer",
              }}
            >
              Live Dashboard
            </button>
            <button
              onClick={() => setActiveTab("learning")}
              style={{
                padding: "7px 14px",
                borderRadius: 8,
                border: "1px solid rgba(255,255,255,0.12)",
                background: activeTab === "learning" ? "#6C5CE7" : "rgba(20,25,40,0.9)",
                color: "#fff",
                fontWeight: 700,
                fontSize: "0.8rem",
                cursor: "pointer",
              }}
            >
              AI Learning & Deep Backtest {learning.state?.isRunning ? "●" : ""}
            </button>
            {(() => {
              const online = aiStatus?.routerOnline || learning.aiResearch?.router?.ok;
              const cdSec = aiStatus?.rateLimitSecondsLeft ?? learning.aiResearch?.telemetry?.rateLimitSecondsLeft ?? 0;
              const okCalls = aiStatus?.successfulChatCalls ?? learning.aiResearch?.telemetry?.successfulChatCalls ?? 0;
              const tok = aiStatus?.totalTokensUsed ?? learning.aiResearch?.telemetry?.totalTokensUsed ?? 0;
              return (
                <span style={{
                  padding: "6px 12px",
                  borderRadius: 999,
                  fontSize: "0.74rem",
                  fontWeight: 700,
                  fontFamily: "monospace",
                  background: !online ? "rgba(255,107,107,0.14)" : cdSec > 0 ? "rgba(254,202,87,0.14)" : "rgba(0,214,143,0.14)",
                  color: !online ? "#FF6B6B" : cdSec > 0 ? "#FECA57" : "#00D68F",
                  border: `1px solid ${!online ? "rgba(255,107,107,0.35)" : cdSec > 0 ? "rgba(254,202,87,0.35)" : "rgba(0,214,143,0.35)"}`,
                }}>
                  {!online
                    ? `AI: OFFLINE (${ar?.router?.activeProvider || "3001"})`
                    : cdSec > 0
                      ? `AI: COOLDOWN ${cdSec}s · ${tok.toLocaleString("en-IN")}T`
                      : `AI: LIVE (${okCalls} · ${tok.toLocaleString("en-IN")}T)`}
                </span>
              );
            })()}
            <span style={{
              padding: "6px 14px",
              borderRadius: 999,
              fontSize: "0.78rem",
              fontWeight: 700,
              background: capMkt?.marketStatus === "Open" ? "rgba(0,214,143,0.15)" : "rgba(254,202,87,0.15)",
              color: capMkt?.marketStatus === "Open" ? "#00D68F" : "#FECA57",
              border: `1px solid ${capMkt?.marketStatus === "Open" ? "rgba(0,214,143,0.4)" : "rgba(254,202,87,0.4)"}`,
            }}>
              {capMkt ? `NSE ${capMkt.marketStatus}` : "NSE LIVE"}
            </span>
            <span style={{ fontSize: "0.78rem", color: "#64748b", fontFamily: "monospace" }}>Sync: {lastSync}</span>
          </div>
        </div>

        {activeTab === "learning" ? (
          <div>
            {/* Animated Dynamic Learning Flow Pipeline */}
            {(() => {
              const vm = learning.vault?.manifest || learning.learned?.vaultSummary || {};
              const vs = learning.vault?.state || {};
              const ar = learning.aiResearch || {};
              const pbVer = learning.playbook?.version || learning.learned?.playbookVersion || 1;
              const totC = learning.learned?.totals?.totalCandles || 0;
              const roi = learning.state?.bestRoiPct ?? 0;
              const vRound = vm.vaultRound || 1;
              const sPct = Number(vm.strategyScanPct ?? 0);
              const flowNodes = [
                { title: "1. DATA", val: `${totC.toLocaleString("en-IN")} 5m`, color: "#48DBFB" },
                { title: "2. EVOLVING", val: learning.state?.currentAsset && learning.state.currentAsset !== "IDLE" ? learning.state.currentAsset : `Iter #${learning.state?.iteration || 0}`, color: "#FECA57" },
                { title: "3. LLM AGENT", val: ar.state?.phase || "IDLE", color: "#a29bfe" },
                { title: `4. PLAYBOOK v${pbVer}`, val: `${roi >= 0 ? "+" : ""}${roi}% ROI`, color: roi >= 0 ? "#00D68F" : "#FF6B6B" },
                { title: `5. VAULT R#${vRound}`, val: `${sPct}% (${vm.strategyScanUnits ?? 0}/${vm.completedUnits ?? 0})`, color: "#00D68F" },
              ];
              return (
                <div className="box-live" style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(72,219,251,0.3)", borderRadius: 14, padding: 14, marginBottom: 16, fontFamily: "monospace" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                    <div style={{ fontSize: "0.84rem", color: "#e2e8f0", fontWeight: 800 }}>
                      {learning.state?.phase || "SCANNING"} · #{learning.state?.iteration || 0} · v{learning.state?.configVersion || 1}
                    </div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      {learning.learned?.activeConfig && (
                        <span style={{ fontSize: "0.7rem", color: "#94a3b8", padding: "3px 8px", borderRadius: 6, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)" }}>
                          S≥{learning.learned.activeConfig.minScore} · {learning.learned.activeConfig.slAtrMult}xATR · {learning.learned.activeConfig.beTriggerR}R · {learning.learned.activeConfig.strikeMode}
                        </span>
                      )}
                      <span style={{
                        padding: "5px 12px",
                        borderRadius: 999,
                        fontSize: "0.74rem",
                        fontWeight: 800,
                        background: learning.state?.targetAchieved ? "rgba(0,214,143,0.18)" : "rgba(254,202,87,0.16)",
                        color: learning.state?.targetAchieved ? "#00D68F" : "#FECA57",
                        border: `1px solid ${learning.state?.targetAchieved ? "#00D68F" : "#FECA57"}`,
                      }}>
                        {learning.state?.targetAchieved ? `✓ ROI ${roi}% (NONSTOP IMPROVE)` : `◉ OPTIMIZING (${roi}% / 100%)`}
                      </span>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
                    {flowNodes.map((n, idx) => (
                      <React.Fragment key={n.title}>
                        <div style={{ flex: "1 1 160px", background: "rgba(10,14,26,0.72)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 8, padding: "7px 10px" }}>
                          <div style={{ fontSize: "0.62rem", color: "#64748b", fontWeight: 800 }}>{n.title}</div>
                          <div style={{ fontSize: "0.73rem", color: n.color, fontWeight: 800, marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{n.val}</div>
                        </div>
                        {idx < flowNodes.length - 1 && <span className="flow-arrow" style={{ color: "#48DBFB", fontWeight: 900, fontSize: "0.85rem" }}>➔</span>}
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Multi-Year Vault Progress Box */}
            {(() => {
              const vm = learning.vault?.manifest || learning.learned?.vaultSummary || {};
              const vs = learning.vault?.state || {};
              const vPct = Number(vm.vaultProgressPct ?? 0);
              const sPct = Number(vm.strategyScanPct ?? 0);
              const done = vm.completedUnits ?? 0;
              const tot = vm.totalUnits ?? 0;
              const curRound = vm.vaultRound || 1;
              return (
                <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(72,219,251,0.28)", borderRadius: 14, padding: 14, marginBottom: 16, fontFamily: "monospace" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: "0.86rem", fontWeight: 800, color: "#48DBFB" }}>VAULT ENGINE · R#{curRound}</span>
                      <span style={{ fontSize: "0.7rem", padding: "2px 8px", borderRadius: 6, background: "rgba(255,255,255,0.05)", color: "#e2e8f0" }}>
                        {vs.phase || vm.etaText || "READY"}
                      </span>
                      {(vs.currentWindow && vs.currentWindow !== "--") && (
                        <span style={{ fontSize: "0.7rem", padding: "2px 8px", borderRadius: 6, background: "rgba(162,155,254,0.14)", color: "#a29bfe" }}>
                          {vs.currentWindow}
                        </span>
                      )}
                      {vm.lastTestedFactor && vm.lastTestedFactor !== "--" && (
                        <span style={{ fontSize: "0.68rem", color: "#FECA57" }}>Factor: {vm.lastTestedFactor}</span>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        onClick={triggerVaultScan}
                        style={{ padding: "5px 11px", borderRadius: 7, border: "none", background: "#00D68F", color: "#0a0e1a", fontWeight: 800, fontSize: "0.72rem", cursor: "pointer" }}
                      >
                        Run Next Batch
                      </button>
                      <button
                        onClick={toggleVaultAuto}
                        style={{ padding: "5px 11px", borderRadius: 7, border: "1px solid rgba(255,255,255,0.2)", background: vs.autoEnabled !== false ? "rgba(108,92,231,0.22)" : "rgba(255,107,107,0.18)", color: vs.autoEnabled !== false ? "#a29bfe" : "#FF6B6B", fontWeight: 800, fontSize: "0.72rem", cursor: "pointer" }}
                      >
                        {vs.autoEnabled !== false ? "Auto: ON" : "Auto: PAUSED"}
                      </button>
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
                    <div style={{ background: "rgba(10,14,26,0.55)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 9, padding: 9 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", marginBottom: 5 }}>
                        <span style={{ color: "#cbd5e1", fontWeight: 700 }}>HARVEST ({done}/{tot || "--"})</span>
                        <span style={{ color: "#00D68F", fontWeight: 900 }}>{vPct}%</span>
                      </div>
                      <div style={{ width: "100%", height: 9, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                        <div className={vPct < 100 ? "scan-laser" : ""} style={{ width: `${Math.min(100, vPct)}%`, height: "100%", background: "linear-gradient(90deg, #00b894, #00D68F)", transition: "width 0.5s ease" }} />
                      </div>
                      <div style={{ fontSize: "0.66rem", color: "#94a3b8", marginTop: 4 }}>
                        {(vm.totalHistCandles || 0).toLocaleString("en-IN")} Bars · {vm.totalHistContracts || 0} Contracts
                      </div>
                    </div>

                    <div style={{ background: "rgba(10,14,26,0.55)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 9, padding: 9 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", marginBottom: 5 }}>
                        <span style={{ color: "#cbd5e1", fontWeight: 700 }}>ROUND #{curRound} RE-SCAN ({vm.strategyScanUnits ?? 0}/{done || 0})</span>
                        <span style={{ color: "#48DBFB", fontWeight: 900 }}>{sPct}%</span>
                      </div>
                      <div style={{ width: "100%", height: 9, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                        <div className="scan-laser" style={{ width: `${Math.max(4, Math.min(100, sPct))}%`, height: "100%", background: "linear-gradient(90deg, #6C5CE7, #48DBFB)", transition: "width 0.5s ease" }} />
                      </div>
                      <div style={{ fontSize: "0.66rem", color: "#94a3b8", marginTop: 4 }}>
                        {(vm.totalHistTrades || 0).toLocaleString("en-IN")} Trades · {vm.etaText || "--"}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
            })()}

            {/* Autonomous Free-LLM Quant Research Lab */}
            {(() => {
              const ar = learning.aiResearch || {};
              const routerOk = ar.router?.ok ?? aiStatus?.routerOnline;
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
              return (
                <div style={{ background: "rgba(20,25,40,0.94)", border: "1px solid rgba(162,155,254,0.35)", borderRadius: 14, padding: 16, marginBottom: 18, fontFamily: "monospace" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
                    <div>
                      <div style={{ fontSize: "0.88rem", fontWeight: 800, color: "#a29bfe", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        AI STRATEGY LAB
                        <span style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          fontSize: "0.68rem",
                          background: routerOk ? "rgba(0,214,143,0.16)" : "rgba(255,107,107,0.16)",
                          color: routerOk ? "#00D68F" : "#FF6B6B",
                        }}>
                          {routerOk ? `${ar.router?.activeProvider || "freellmapi"} (${ar.router?.modelCount || 0})` : "OFFLINE"}
                        </span>
                        {tel.rateLimitSecondsLeft > 0 && (
                          <span style={{ padding: "2px 8px", borderRadius: 999, fontSize: "0.68rem", background: "rgba(254,202,87,0.16)", color: "#FECA57" }}>
                            COOLDOWN {tel.rateLimitSecondsLeft}s
                          </span>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6, fontSize: "0.7rem" }}>
                        <span style={{ padding: "2px 7px", borderRadius: 5, background: "rgba(255,255,255,0.04)", color: "#e2e8f0" }}>{ar.state?.phase || "IDLE"}</span>
                        <span style={{ padding: "2px 7px", borderRadius: 5, background: "rgba(72,219,251,0.08)", color: "#48DBFB" }}>Calls {tel.successfulChatCalls || 0}/{tel.totalChatCalls || 0}</span>
                        <span style={{ padding: "2px 7px", borderRadius: 5, background: "rgba(72,219,251,0.08)", color: "#48DBFB" }}>Search {tel.successfulSearchCalls || 0}</span>
                        <span style={{ padding: "2px 7px", borderRadius: 5, background: "rgba(0,214,143,0.08)", color: "#00D68F" }}>{(tel.totalTokensUsed || 0).toLocaleString("en-IN")} Tok</span>
                        <span style={{ padding: "2px 7px", borderRadius: 5, background: "rgba(254,202,87,0.08)", color: "#FECA57" }}>Exp {mem.totalExperiments || 0} ({mem.promotedExperiments || 0}+)</span>
                        {tel.lastModel && <span style={{ padding: "2px 7px", borderRadius: 5, background: "rgba(255,255,255,0.04)", color: "#94a3b8" }}>{tel.lastModel}</span>}
                      </div>
                    </div>
                    <button
                      onClick={triggerAiResearch}
                      disabled={aiResearchBusy || isResRunning}
                      style={{
                        padding: "7px 14px",
                        borderRadius: 8,
                        border: "none",
                        background: (aiResearchBusy || isResRunning) ? "rgba(162,155,254,0.35)" : "#a29bfe",
                        color: "#0a0e1a",
                        fontWeight: 800,
                        fontSize: "0.74rem",
                        cursor: (aiResearchBusy || isResRunning) ? "wait" : "pointer",
                      }}
                    >
                      {isResRunning ? "RESEARCHING..." : "RUN AI RESEARCH"}
                    </button>
                  </div>

                  {(meta.summary || webList[0]) && (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12, marginBottom: 12 }}>
                      {meta.summary && (
                        <div style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 10, padding: 10 }}>
                          <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#00D68F", marginBottom: 4 }}>
                            LLM PORTFOLIO META-DIAGNOSIS ({meta.updatedAt || "--"})
                          </div>
                          <div style={{ fontSize: "0.73rem", color: "#e2e8f0", lineHeight: 1.4 }}>{meta.summary}</div>
                          {meta.marketRegimeNote && (
                            <div style={{ fontSize: "0.69rem", color: "#48DBFB", marginTop: 4 }}>Regime: {meta.marketRegimeNote}</div>
                          )}
                          {meta.nextResearchPlan && (
                            <div style={{ fontSize: "0.69rem", color: "#FECA57", marginTop: 3 }}>Next Goal: {meta.nextResearchPlan}</div>
                          )}
                        </div>
                      )}
                      {webList[0] && (
                        <div style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 10, padding: 10 }}>
                          <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#48DBFB", marginBottom: 4 }}>
                            BOT AUTONOMOUS WEB RESEARCH ({webList[0].engine || "search"} · {webList[0].fetchedAt})
                          </div>
                          {webList[0].reasonForSearch && (
                            <div style={{ fontSize: "0.67rem", color: "#FECA57", marginBottom: 3 }}>Trigger: {webList[0].reasonForSearch}</div>
                          )}
                          <div style={{ fontSize: "0.68rem", color: "#94a3b8", marginBottom: 4 }}>Bot Query: {webList[0].query}</div>
                          {(webList[0].takeaways || []).map((tk, i) => (
                            <div key={i} style={{ fontSize: "0.71rem", color: "#cbd5e1", marginTop: 2 }}>• {tk}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {(behToday || behStats.totalSettled > 0 || (beh.activeCounterfactuals || 0) > 0) && (
                    <div style={{ background: "rgba(72,219,251,0.05)", border: "1px solid rgba(72,219,251,0.22)", borderRadius: 10, padding: 10, marginBottom: 12 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
                        <span style={{ fontSize: "0.73rem", fontWeight: 800, color: "#48DBFB" }}>
                          LIVE SESSION BEHAVIOR & COUNTERFACTUAL ACCURACY ({behToday?.date || "SESSION"} · {beh.recentSessionsCount || 0}D MEMORY)
                        </span>
                        <span style={{ fontSize: "0.69rem", color: "#cbd5e1" }}>
                          Trap Shield:{" "}
                          <strong style={{ color: "#00D68F" }}>
                            {behStats.trapShieldAccuracyPct != null ? `${behStats.trapShieldAccuracyPct}%` : "--"}
                          </strong>{" "}
                          ({behStats.trapsBlockedCorrectly || 0} saved / {behStats.trapsBlockedMissedWinner || 0} missed)
                          {" · "}Pre-Move:{" "}
                          <strong style={{ color: "#a29bfe" }}>
                            {behStats.preMoveAccuracyPct != null ? `${behStats.preMoveAccuracyPct}%` : "--"}
                          </strong>{" "}
                          ({behStats.preMovesConfirmed || 0}/{behStats.preMovesTested || 0})
                          {" · "}Tracking: <strong style={{ color: "#FECA57" }}>{beh.activeCounterfactuals || 0}</strong>
                        </span>
                      </div>
                      {behIndices.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 6 }}>
                          {behIndices.map(([sym, info]) => (
                            <div key={sym} style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 6, padding: "4px 8px", fontSize: "0.68rem", color: "#cbd5e1" }}>
                              <strong style={{ color: "#f1f5f9" }}>{sym}</strong>: {info.openType} ({info.gapPct >= 0 ? "+" : ""}{info.gapPct}%) · ORB {info.orbLow}–{info.orbHigh} · {info.lastRegime} · <span style={{ color: "#48DBFB" }}>{info.lastBehavior}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {(behToday?.events?.length > 0 || beh.recentLessons?.length > 0) && (
                        <div style={{ fontSize: "0.67rem", color: "#94a3b8", lineHeight: 1.45 }}>
                          {(behToday?.events || []).slice(0, 2).map((ev, i) => (
                            <div key={`ev-${i}`}>• Event: {ev}</div>
                          ))}
                          {(beh.recentLessons || []).slice(0, 2).map((ls, i) => (
                            <div key={`ls-${i}`} style={{ color: "#a29bfe" }}>• Grader: {ls}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {customStrats.length > 0 && (
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ fontSize: "0.74rem", fontWeight: 800, color: "#FECA57", marginBottom: 6 }}>
                        AI-INVENTED & PROMOTED STRATEGIES ({customStrats.length} Active in Backtest & Vault)
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 8 }}>
                        {customStrats.slice(0, 6).map((cs) => (
                          <div key={cs.id} style={{ background: "rgba(0,214,143,0.06)", border: "1px solid rgba(0,214,143,0.28)", borderRadius: 8, padding: 8 }}>
                            <div style={{ fontSize: "0.75rem", fontWeight: 800, color: "#00D68F" }}>{cs.label}</div>
                            <div style={{ fontSize: "0.66rem", color: "#cbd5e1", marginTop: 2 }}>
                              {cs.allowedDirections} · {cs.sessionFilter} · {(cs.allowedSetups || []).join(", ")}
                            </div>
                            <div style={{ fontSize: "0.66rem", color: "#94a3b8", marginTop: 2 }}>
                              Strike: {cs.strikeMode} · MinBuyer: {cs.minOptBuyerPct}% · RR: {cs.rrTarget}R
                              {cs.stats ? ` · Backtest: +₹${cs.stats.fullPnl} (${cs.stats.winRate}% Win, PF ${cs.stats.profitFactor})` : ""}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {exps.length > 0 && (
                    <div style={{ maxHeight: 200, overflowY: "auto", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 10, padding: 8, marginBottom: 10 }}>
                      <div style={{ fontSize: "0.72rem", fontWeight: 800, color: "#cbd5e1", marginBottom: 6 }}>
                        EXPERIMENTS ({exps.length})
                      </div>
                      <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "0.72rem" }}>
                        <thead>
                          <tr style={{ color: "#8B95A5", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                            <th style={{ padding: 4 }}>CYCLE</th>
                            <th style={{ padding: 4 }}>BUCKET</th>
                            <th style={{ padding: 4 }}>EXPERIMENT / HYPOTHESIS</th>
                            <th style={{ padding: 4 }}>TRADES (WIN / PF)</th>
                            <th style={{ padding: 4 }}>IS / OOS / FULL PNL</th>
                            <th style={{ padding: 4 }}>VERDICT</th>
                          </tr>
                        </thead>
                        <tbody>
                          {exps.slice(0, 20).map((ex, i) => (
                            <tr key={`${ex.id}-${i}`} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                              <td style={{ padding: 4, color: "#94a3b8" }}>#{ex.cycle} ({ex.ts})</td>
                              <td style={{ padding: 4, fontWeight: 700 }}>{ex.symbol} · {ex.regime}</td>
                              <td style={{ padding: 4 }}>
                                <div style={{ color: "#e2e8f0", fontWeight: 700 }}>{ex.label}</div>
                                <div style={{ fontSize: "0.65rem", color: "#94a3b8" }}>{ex.hypothesis}</div>
                              </td>
                              <td style={{ padding: 4 }}>{ex.trades}T ({ex.winRate}% · PF {ex.profitFactor})</td>
                              <td style={{ padding: 4, color: ex.fullPnl >= 0 ? "#00D68F" : "#FF6B6B" }}>
                                IS ₹{ex.isPnl} / OOS ₹{ex.oosPnl} / Net ₹{ex.fullPnl}
                              </td>
                              <td style={{ padding: 4 }}>
                                <span style={{
                                  padding: "2px 6px",
                                  borderRadius: 4,
                                  fontSize: "0.64rem",
                                  fontWeight: 800,
                                  background: ex.verdict === "PROMOTED" ? "rgba(0,214,143,0.18)" : ex.verdict === "PASSED_BACKUP" ? "rgba(72,219,251,0.18)" : "rgba(255,107,107,0.16)",
                                  color: ex.verdict === "PROMOTED" ? "#00D68F" : ex.verdict === "PASSED_BACKUP" ? "#48DBFB" : "#FF6B6B",
                                }}>
                                  {ex.verdict}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {tel.recentActivity?.length > 0 && (
                    <div style={{ maxHeight: 130, overflowY: "auto", background: "rgba(10,14,26,0.65)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: 8, padding: 8 }}>
                      <div style={{ fontSize: "0.7rem", fontWeight: 800, color: "#94a3b8", marginBottom: 4 }}>
                        LLM STREAM
                      </div>
                      {tel.recentActivity.slice(0, 12).map((act, idx) => (
                        <div key={idx} style={{ fontSize: "0.68rem", color: act.type === "COOLDOWN" ? "#FECA57" : act.type === "SEARCH" ? "#48DBFB" : "#cbd5e1", marginTop: 2 }}>
                          [{act.ts}] <strong>{act.type}</strong> ({act.model || act.provider || "freellmapi"}): {act.summary}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Totals Summary Bar */}
            {learning.learned?.totals && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginBottom: 18 }}>
                <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: 12 }}>
                  <div style={{ fontSize: "0.72rem", color: "#8B95A5" }}>CANDLES SCANNED</div>
                  <div style={{ fontSize: "1.05rem", fontWeight: 800, fontFamily: "monospace", marginTop: 4 }}>{learning.learned.totals.totalCandles?.toLocaleString("en-IN")}</div>
                </div>
                <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: 12 }}>
                  <div style={{ fontSize: "0.72rem", color: "#8B95A5" }}>CAPITAL USED (1 LOT)</div>
                  <div style={{ fontSize: "1.05rem", fontWeight: 800, fontFamily: "monospace", color: "#48DBFB", marginTop: 4 }}>₹{learning.learned.totals.capitalUsed?.toLocaleString("en-IN")}</div>
                </div>
                <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: 12 }}>
                  <div style={{ fontSize: "0.72rem", color: "#8B95A5" }}>ROI ON CAPITAL</div>
                  <div style={{ fontSize: "1.05rem", fontWeight: 900, fontFamily: "monospace", color: (learning.learned.totals.roiPct ?? 0) >= 0 ? "#00D68F" : "#FF6B6B", marginTop: 4 }}>
                    {(learning.learned.totals.roiPct ?? 0) >= 0 ? `+${learning.learned.totals.roiPct}%` : `${learning.learned.totals.roiPct}%`}
                  </div>
                </div>
                <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: 12 }}>
                  <div style={{ fontSize: "0.72rem", color: "#8B95A5" }}>TOTAL TRADES</div>
                  <div style={{ fontSize: "1.05rem", fontWeight: 800, fontFamily: "monospace", marginTop: 4 }}>
                    {learning.learned.totals.totalTrades} <span style={{ fontSize: "0.76rem", color: "#94a3b8" }}>({learning.learned.totals.winRate}%)</span>
                  </div>
                </div>
                <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: 12 }}>
                  <div style={{ fontSize: "0.72rem", color: "#8B95A5" }}>PROFIT / SL</div>
                  <div style={{ fontSize: "1.05rem", fontWeight: 800, fontFamily: "monospace", marginTop: 4 }}>
                    <span style={{ color: "#00D68F" }}>{learning.learned.totals.totalWins}W</span> / <span style={{ color: "#FF6B6B" }}>{learning.learned.totals.totalLosses}L</span>
                  </div>
                </div>
                <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: 12 }}>
                  <div style={{ fontSize: "0.72rem", color: "#8B95A5" }}>TOTAL PROFIT</div>
                  <div style={{ fontSize: "1.05rem", fontWeight: 800, fontFamily: "monospace", color: "#00D68F", marginTop: 4 }}>+₹{learning.learned.totals.totalProfit?.toLocaleString("en-IN")}</div>
                </div>
                <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: 12 }}>
                  <div style={{ fontSize: "0.72rem", color: "#8B95A5" }}>TOTAL LOSS</div>
                  <div style={{ fontSize: "1.05rem", fontWeight: 800, fontFamily: "monospace", color: "#FF6B6B", marginTop: 4 }}>-₹{Math.abs(learning.learned.totals.totalLoss || 0).toLocaleString("en-IN")}</div>
                </div>
                <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: 12 }}>
                  <div style={{ fontSize: "0.72rem", color: "#8B95A5" }}>NET PNL</div>
                  <div style={{ fontSize: "1.05rem", fontWeight: 900, fontFamily: "monospace", color: learning.learned.totals.netPnl >= 0 ? "#00D68F" : "#FF6B6B", marginTop: 4 }}>
                    {learning.learned.totals.netPnl >= 0 ? `+₹${learning.learned.totals.netPnl?.toLocaleString("en-IN")}` : `-₹${Math.abs(learning.learned.totals.netPnl || 0).toLocaleString("en-IN")}`}
                  </div>
                </div>
              </div>
            )}

            {learning.learned?.regimeStats?.length > 0 && (
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16, fontFamily: "monospace", fontSize: "0.78rem" }}>
                {learning.learned.regimeStats.map((rg) => {
                  const wr = rg.trades > 0 ? ((rg.wins / rg.trades) * 100).toFixed(1) : "0.0";
                  return (
                    <div
                      key={rg.regime}
                      style={{
                        background: "rgba(20,25,40,0.92)",
                        border: "1px solid rgba(72,219,251,0.22)",
                        borderRadius: 10,
                        padding: "6px 12px",
                        display: "flex",
                        gap: 8,
                        alignItems: "center",
                      }}
                    >
                      <span style={{ color: "#48DBFB", fontWeight: 800 }}>{rg.regime}</span>
                      <span style={{ color: "#94a3b8" }}>{rg.trades}T ({wr}%)</span>
                      <span style={{ fontWeight: 800, color: rg.netPnl >= 0 ? "#00D68F" : "#FF6B6B" }}>
                        {rg.netPnl >= 0 ? `+₹${rg.netPnl.toLocaleString("en-IN")}` : `-₹${Math.abs(rg.netPnl).toLocaleString("en-IN")}`}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Autonomous Playbook Matrix (Index x Regime Self-Evolving Rules) */}
            {(() => {
              const pbMap = learning.playbook?.playbook || learning.learned?.playbook;
              if (!pbMap || !Object.keys(pbMap).length) return null;
              const pbVer = learning.playbook?.version || learning.learned?.playbookVersion || 1;
              return (
                <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16, marginBottom: 18 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
                    <h3 style={{ margin: 0, fontSize: "0.9rem", color: "#48DBFB" }}>
                      PLAYBOOK MATRIX v{pbVer}
                    </h3>
                    <span style={{ fontSize: "0.7rem", fontFamily: "monospace", color: "#94a3b8" }}>
                      {Object.keys(pbMap).length} INDICES · IS/OOS GUARD
                    </span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10, fontFamily: "monospace", fontSize: "0.75rem" }}>
                    {Object.entries(pbMap).map(([sym, regs]) => {
                      const idxSum = learning.playbook?.indexSummary?.[sym] || learning.learned?.indexSummary?.[sym];
                      return (
                        <div key={sym} style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 10, padding: 10 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, borderBottom: "1px solid rgba(255,255,255,0.06)", paddingBottom: 5 }}>
                            <strong style={{ color: "#f1f5f9", fontSize: "0.85rem" }}>{sym}</strong>
                            {idxSum && (
                              <span style={{ color: idxSum.netPnl >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>
                                {idxSum.trades}T ({idxSum.winRate}%) · {idxSum.netPnl >= 0 ? `+₹${idxSum.netPnl}` : `-₹${Math.abs(idxSum.netPnl)}`}
                              </span>
                            )}
                          </div>
                          {["TRENDING", "RANGE", "EXPIRY"].map((reg) => {
                            const r = regs?.[reg];
                            if (!r) return null;
                            const active = r.enabled !== false;
                            return (
                              <div key={reg} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "4px 0", gap: 6 }}>
                                <div>
                                  <span style={{
                                    padding: "1px 5px",
                                    borderRadius: 4,
                                    fontSize: "0.64rem",
                                    fontWeight: 800,
                                    marginRight: 6,
                                    background: active ? "rgba(0,214,143,0.16)" : "rgba(255,107,107,0.16)",
                                    color: active ? "#00D68F" : "#FF6B6B",
                                  }}>
                                    {active ? "ACTIVE" : "PAUSED"}
                                  </span>
                                  <strong style={{ color: "#cbd5e1" }}>{reg}</strong>
                                  <div style={{ fontSize: "0.66rem", color: "#94a3b8", marginTop: 1 }}>
                                    {r.label} {active && r.strikeMode ? `· ${r.strikeMode} · ${r.rrTarget}R` : ""}
                                  </div>
                                </div>
                                <div style={{ textAlign: "right", color: (r.stats?.fullPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>
                                  {r.stats?.trades ? `${(r.stats.fullPnl ?? 0) >= 0 ? "+" : ""}₹${r.stats.fullPnl}` : "--"}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16, maxHeight: 220, overflowY: "auto", marginBottom: 18 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: "0.95rem", color: "#a29bfe" }}>Day-Wise PnL History <span style={{ fontSize: "0.72rem", color: "#64748b", fontWeight: 400 }}>(Click any day to filter trades)</span></h3>
                {(() => {
                  const days = learning.learned?.dailyPnl || [];
                  const bestDay = days.length ? [...days].sort((a, b) => b.pnl - a.pnl)[0] : null;
                  return bestDay ? (
                    <span style={{ fontSize: "0.74rem", fontFamily: "monospace", color: "#00D68F", background: "rgba(0,214,143,0.12)", padding: "3px 10px", borderRadius: 999 }}>
                      Best Day: {bestDay.day} ({bestDay.date}) · +₹{bestDay.pnl}
                    </span>
                  ) : null;
                })()}
              </div>
                <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontFamily: "monospace", fontSize: "0.8rem" }}>
                  <thead>
                    <tr style={{ color: "#8B95A5", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                      <th style={{ padding: 6 }}>DATE (DAY)</th>
                      <th style={{ padding: 6 }}>TRADES</th>
                      <th style={{ padding: 6 }}>W / L</th>
                      <th style={{ padding: 6 }}>PNL (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(learning.learned?.dailyPnl || []).map((d) => {
                      const isSel = selectedDate === d.date;
                      return (
                        <tr
                          key={d.date}
                          onClick={() => setSelectedDate(isSel ? null : d.date)}
                          style={{
                            borderBottom: "1px solid rgba(255,255,255,0.05)",
                            cursor: "pointer",
                            background: isSel ? "rgba(108,92,231,0.22)" : "transparent",
                          }}
                        >
                          <td style={{ padding: 6, fontWeight: isSel ? 800 : 400 }}>{d.date} ({d.day})</td>
                          <td style={{ padding: 6 }}>{d.trades}</td>
                          <td style={{ padding: 6 }}>{d.wins}W / {d.losses}L</td>
                          <td style={{ padding: 6, fontWeight: 800, color: d.pnl >= 0 ? "#00D68F" : "#FF6B6B" }}>
                            {d.pnl >= 0 ? `+₹${d.pnl}` : `-₹${Math.abs(d.pnl)}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

            {/* Selected Date Index + Sub-Stock Movers Attribution */}
            {selectedDate && (() => {
              const dayTrades = (learning.learned?.trades || []).filter((t) => String(t.ts).startsWith(selectedDate));
              const dayConsts = learning.learned?.dailyConstituents?.[selectedDate];
              if (!dayTrades.length && !dayConsts) return null;
              const byIdx = {};
              for (const t of dayTrades) {
                if (!byIdx[t.symbol]) byIdx[t.symbol] = { trades: 0, wins: 0, pnl: 0 };
                byIdx[t.symbol].trades += 1;
                if (t.pnl >= 0) byIdx[t.symbol].wins += 1;
                byIdx[t.symbol].pnl += Number(t.pnl || 0);
              }
              const symList = [...new Set([
                ...((learning.learned?.activeConfig?.pairs || []).map((p) => p.symbol)),
                ...Object.keys(byIdx),
                ...Object.keys(dayConsts || {}),
              ])];
              return (
                <div style={{ background: "rgba(108,92,231,0.08)", border: "1px solid rgba(108,92,231,0.35)", borderRadius: 14, padding: 14, marginBottom: 18, fontFamily: "monospace", fontSize: "0.76rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <strong style={{ color: "#a29bfe", fontSize: "0.86rem" }}>
                      Date Attribution ({selectedDate}): Which Index & Sub-Stocks Moved
                    </strong>
                    <button onClick={() => setSelectedDate(null)} style={{ background: "transparent", color: "#94a3b8", border: "1px solid rgba(255,255,255,0.2)", borderRadius: 6, padding: "2px 8px", cursor: "pointer" }}>Close</button>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
                    {symList.map((sym) => {
                      const ib = byIdx[sym];
                      const dc = dayConsts?.[sym];
                      if (!ib && !dc) return null;
                      return (
                        <div key={sym} style={{ background: "rgba(20,25,40,0.9)", borderRadius: 10, padding: 10, border: "1px solid rgba(255,255,255,0.07)" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                            <strong>{sym}</strong>
                            {ib ? (
                              <span style={{ color: ib.pnl >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 800 }}>
                                {ib.trades}T ({ib.wins}W) · {ib.pnl >= 0 ? `+₹${ib.pnl.toFixed(0)}` : `-₹${Math.abs(ib.pnl).toFixed(0)}`}
                              </span>
                            ) : <span style={{ color: "#64748b" }}>0 Trades</span>}
                          </div>
                          {dc && (
                            <div style={{ fontSize: "0.68rem", color: "#94a3b8" }}>
                              <div>Breadth: {dc.adv}↑ / {dc.dec}↓ (Avg {dc.avgPct >= 0 ? "+" : ""}{dc.avgPct}%)</div>
                              {dc.topPushers?.length > 0 && (
                                <div style={{ color: "#00D68F", marginTop: 2 }}>
                                  Pushed Up: {dc.topPushers.map((s) => `${s.symbol} +${s.pChange}%`).join(", ")}
                                </div>
                              )}
                              {dc.topPullers?.length > 0 && (
                                <div style={{ color: "#FF6B6B", marginTop: 2 }}>
                                  Pulled Down: {dc.topPullers.map((s) => `${s.symbol} ${s.pChange}%`).join(", ")}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Repeatable Strategy Leaderboard (Ranked Priority Order for Live Trading) */}
            {(learning.playbook?.leaderboard?.length > 0 || learning.learned?.leaderboard?.length > 0) && (
              <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16, maxHeight: 260, overflowY: "auto", marginBottom: 18 }}>
                <h3 style={{ margin: "0 0 10px", fontSize: "0.95rem", color: "#00D68F" }}>
                  Strategy Repeatability Leaderboard (Live Market Priority Order)
                </h3>
                <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontFamily: "monospace", fontSize: "0.78rem" }}>
                  <thead>
                    <tr style={{ color: "#8B95A5", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                      <th style={{ padding: 6 }}>RANK</th>
                      <th style={{ padding: 6 }}>GRADE</th>
                      <th style={{ padding: 6 }}>INDEX · REGIME</th>
                      <th style={{ padding: 6 }}>SETUP</th>
                      <th style={{ padding: 6 }}>STRIKE</th>
                      <th style={{ padding: 6 }}>TRADES (WIN %)</th>
                      <th style={{ padding: 6 }}>PF</th>
                      <th style={{ padding: 6 }}>DAYS+ %</th>
                      <th style={{ padding: 6 }}>NET PNL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(learning.playbook?.leaderboard || learning.learned?.leaderboard || []).slice(0, 15).map((row) => (
                      <tr key={`${row.rank}-${row.symbol}-${row.regime}-${row.setup}`} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)", opacity: row.enabled ? 1 : 0.55 }}>
                        <td style={{ padding: 6, fontWeight: 800 }}>#{row.rank}</td>
                        <td style={{ padding: 6 }}>
                          <span style={{
                            padding: "2px 6px",
                            borderRadius: 5,
                            fontSize: "0.68rem",
                            fontWeight: 800,
                            background: row.grade === "A+" ? "rgba(0,214,143,0.2)" : row.grade === "A" ? "rgba(72,219,251,0.18)" : row.grade === "B" ? "rgba(254,202,87,0.18)" : "rgba(255,107,107,0.18)",
                            color: row.grade === "A+" ? "#00D68F" : row.grade === "A" ? "#48DBFB" : row.grade === "B" ? "#FECA57" : "#FF6B6B",
                          }}>
                            {row.grade}
                          </span>
                        </td>
                        <td style={{ padding: 6, fontWeight: 700 }}>{row.symbol} · {row.regime}</td>
                        <td style={{ padding: 6 }}>{row.setup}</td>
                        <td style={{ padding: 6, color: "#94a3b8" }}>{row.strikeMode}</td>
                        <td style={{ padding: 6 }}>{row.trades}T ({row.winRate}%)</td>
                        <td style={{ padding: 6, fontWeight: 700 }}>{row.profitFactor}</td>
                        <td style={{ padding: 6 }}>{row.profitableDaysPct}%</td>
                        <td style={{ padding: 6, fontWeight: 800, color: row.netPnl >= 0 ? "#00D68F" : "#FF6B6B" }}>
                          {row.netPnl >= 0 ? `+₹${row.netPnl}` : `-₹${Math.abs(row.netPnl)}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: 16, marginBottom: 18 }}>
              <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16, maxHeight: 460, overflowY: "auto" }}>
                <h3 style={{ margin: "0 0 12px", fontSize: "0.95rem", color: "#FECA57" }}>Learned Patterns (1:{learning.learned?.activeConfig?.rrTarget ?? 3.5} R:R)</h3>
                <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontFamily: "monospace", fontSize: "0.82rem" }}>
                  <thead>
                    <tr style={{ color: "#8B95A5", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                      <th style={{ padding: 7 }}>ASSET</th>
                      <th style={{ padding: 7 }}>SETUP</th>
                      <th style={{ padding: 7 }}>TRADES</th>
                      <th style={{ padding: 7 }}>WIN %</th>
                      <th style={{ padding: 7 }}>NET R</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(learning.learned?.patterns || []).map((p, idx) => (
                      <tr key={`${p.symbol}-${p.setup}-${idx}`} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                        <td style={{ padding: 7, fontWeight: 700 }}>{p.symbol}</td>
                        <td style={{ padding: 7 }}>{p.setup}</td>
                        <td style={{ padding: 7 }}>{p.trades}</td>
                        <td style={{ padding: 7 }}>{p.winRate}%</td>
                        <td style={{ padding: 7, fontWeight: 800, color: p.netR >= 0 ? "#00D68F" : "#FF6B6B" }}>
                          {p.netR >= 0 ? `+${p.netR}R` : `${p.netR}R`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16, maxHeight: 460, overflowY: "auto" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                  <h3 style={{ margin: 0, fontSize: "0.95rem", color: "#00D68F" }}>Simulated Option Buy Trades (5m Premiums)</h3>
                  {selectedDate && (
                    <button
                      onClick={() => setSelectedDate(null)}
                      style={{ background: "rgba(108,92,231,0.25)", color: "#a29bfe", border: "1px solid #6C5CE7", borderRadius: 999, padding: "2px 10px", fontSize: "0.72rem", cursor: "pointer", fontFamily: "monospace" }}
                    >
                      {selectedDate} ✕
                    </button>
                  )}
                </div>
                <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontFamily: "monospace", fontSize: "0.78rem" }}>
                  <thead>
                    <tr style={{ color: "#8B95A5", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                      <th style={{ padding: 6 }}>ENTRY TIME</th>
                      <th style={{ padding: 6 }}>EXIT TIME (DUR)</th>
                      <th style={{ padding: 6 }}>CONTRACT</th>
                      <th style={{ padding: 6 }}>ENTRY → EXIT</th>
                      <th style={{ padding: 6 }}>SL / TARGET</th>
                      <th style={{ padding: 6 }}>PNL (₹ / %)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(learning.learned?.trades || [])
                      .filter((t) => !selectedDate || String(t.ts).startsWith(selectedDate))
                      .slice(0, 60)
                      .map((t, idx) => (
                      <tr key={idx} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                        <td style={{ padding: 6, color: "#94a3b8" }}>
                          <div>{String(t.ts).slice(5, 16).replace("T", " ")}</div>
                          {t.signalTime && <div style={{ fontSize: "0.68rem", color: "#64748b" }}>Sig: {String(t.signalTime).slice(11, 16)}</div>}
                        </td>
                        <td style={{ padding: 6, color: "#94a3b8" }}>{t.exitTime ? `${String(t.exitTime).slice(5, 16).replace("T", " ")} (${t.barsHeld || 1}c · ${(t.barsHeld || 1) * 5}m)` : "--"}</td>
                        <td style={{ padding: 6, fontWeight: 700 }}>{t.contract} <span style={{ fontSize: "0.7rem", color: "#94a3b8" }}>({t.setup})</span></td>
                        <td style={{ padding: 6 }} title={t.entryBar && t.exitBar ? `Entry OHLC: ${t.entryBar.o}/${t.entryBar.h}/${t.entryBar.l}/${t.entryBar.c} | Exit OHLC: ${t.exitBar.o}/${t.exitBar.h}/${t.exitBar.l}/${t.exitBar.c}` : ""}>
                          ₹{t.entry} → ₹{t.exitPrice ?? "--"}
                        </td>
                        <td style={{ padding: 6, color: "#94a3b8" }}>₹{t.sl ?? "--"} / ₹{t.tp3 ?? "--"}</td>
                        <td style={{ padding: 6, fontWeight: 800, color: (t.pnl != null ? t.pnl >= 0 : String(t.result || "").includes("TARGET")) ? "#00D68F" : "#FF6B6B" }}>
                          <div>{t.pnl != null ? `${t.pnl >= 0 ? "+" : ""}₹${t.pnl} (${t.pnlPct >= 0 ? "+" : ""}${t.pnlPct}%)` : t.result}</div>
                          {t.result && <div style={{ fontSize: "0.68rem", color: "#94a3b8", fontWeight: 600 }}>{t.result}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16 }}>
              <h3 style={{ margin: "0 0 8px", fontSize: "0.9rem", color: "#48DBFB" }}>Live Learning Logs</h3>
              {(learning.state?.logs || []).map((log, i) => (
                <div key={i} style={{ fontFamily: "monospace", fontSize: "0.78rem", color: "#94a3b8", padding: "3px 0" }}>{log}</div>
              ))}
            </div>
          </div>
        ) : (
          <>

        {/* Macro & Heavyweight Alignment Bar */}
        <div style={{
          background: "rgba(20,25,40,0.92)",
          border: "1px solid rgba(255,255,255,0.08)",
          borderRadius: 12,
          padding: "10px 16px",
          marginBottom: 14,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          fontFamily: "monospace",
          fontSize: "0.78rem",
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{
              padding: "3px 9px",
              borderRadius: 999,
              fontWeight: 800,
              background: streamConnected ? "rgba(0,214,143,0.14)" : "rgba(254,202,87,0.14)",
              color: streamConnected ? "#00D68F" : "#FECA57",
              border: `1px solid ${streamConnected ? "rgba(0,214,143,0.35)" : "rgba(254,202,87,0.35)"}`,
            }}>
              {streamConnected ? "● SSE STREAM LIVE" : "○ STREAM SYNCING"}
            </span>
            <span style={{ color: "#cbd5e1" }}>
              India VIX:{" "}
              <strong style={{ color: Number(macro?.vixChangePct || 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>
                {macro?.indiaVix != null ? Number(macro.indiaVix).toFixed(2) : "--"}
                {macro?.indiaVix != null ? ` (${Number(macro.vixChangePct || 0) >= 0 ? "+" : ""}${Number(macro.vixChangePct || 0).toFixed(2)}%)` : ""}
              </strong>
            </span>
            <span style={{ color: "#94a3b8" }}>
              FII/DII:{" "}
              <strong style={{ color: (macro?.fiiDiiBias || fiiDii?.bias) === "BULLISH" ? "#00D68F" : (macro?.fiiDiiBias || fiiDii?.bias) === "BEARISH" ? "#FF6B6B" : "#FECA57" }}>
                {macro?.fiiDiiBias || fiiDii?.bias || "--"}
              </strong>
            </span>
            {signal?.regime && (
              <span style={{ padding: "2px 8px", borderRadius: 999, background: "rgba(72,219,251,0.14)", color: "#48DBFB", fontWeight: 700 }}>
                Regime: {signal.regime}
              </span>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span style={{ color: "#8B95A5", marginRight: 2 }}>{activeSymbol} Top Leaders:</span>
            {(() => {
              const activeConst = macro?.constituents?.[activeSymbol]?.topHeavyweights;
              const rawHw = activeConst?.length
                ? activeConst
                : signal?.hwBreakdown?.length
                  ? signal.hwBreakdown
                  : macro?.heavyweights;
              const hwList = Array.isArray(rawHw)
                ? rawHw
                : rawHw && typeof rawHw === "object"
                  ? Object.entries(rawHw).map(([sym, q]) => ({ symbol: sym, ...(q || {}) }))
                  : [];
              if (!hwList.length) {
                return <span style={{ color: "#64748b" }}>Resolving dynamic index constituents...</span>;
              }
              return hwList.slice(0, 6).map((hw) => {
                const pChg = Number(hw.pChange || 0);
                const up = pChg > 0;
                const dn = pChg < 0;
                return (
                  <span
                    key={hw.symbol}
                    title={hw.weightPct != null ? `Weight: ${hw.weightPct}% · vs VWAP: ${hw.vwapDiffPct ?? 0}% · Buy Bids: ${hw.buyPct ?? 50}%` : ""}
                    style={{
                      padding: "2px 8px",
                      borderRadius: 6,
                      background: up ? "rgba(0,214,143,0.12)" : dn ? "rgba(255,107,107,0.12)" : "rgba(255,255,255,0.06)",
                      color: up ? "#00D68F" : dn ? "#FF6B6B" : "#94a3b8",
                      border: `1px solid ${up ? "rgba(0,214,143,0.3)" : dn ? "rgba(255,107,107,0.3)" : "rgba(255,255,255,0.08)"}`,
                      fontWeight: 700,
                    }}
                  >
                    {hw.symbol} {up ? "↑" : dn ? "↓" : "→"} {pChg >= 0 ? "+" : ""}{pChg.toFixed(2)}%
                    {hw.nearHigh ? " 🚀" : hw.nearLow ? " ⚠️" : ""}
                  </span>
                );
              });
            })()}
          </div>
        </div>

        {aiBrief?.headline && (
          <div style={{
            background: "rgba(162,155,254,0.07)",
            border: "1px solid rgba(162,155,254,0.24)",
            borderRadius: 10,
            padding: "8px 14px",
            marginBottom: 14,
            fontFamily: "monospace",
            fontSize: "0.73rem",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
          }}>
            <span style={{ color: "#e2e8f0" }}>
              <strong style={{ color: "#a29bfe" }}>AI DESK BRIEF ({aiBrief.bias}):</strong> {aiBrief.headline}
              {aiBrief.indexPreference ? ` · Focus: ${aiBrief.indexPreference}` : ""}
            </span>
            {aiBrief.riskWarning && (
              <span style={{ color: "#FECA57" }}>Guard: {aiBrief.riskWarning}</span>
            )}
          </div>
        )}

        {/* Intraday Option Signal Banner */}
        <div style={{
          background: "rgba(20,25,40,0.92)",
          border: `1px solid ${signal?.option_type === "CE" ? "rgba(0,214,143,0.4)" : signal?.option_type === "PE" ? "rgba(255,107,107,0.4)" : "rgba(255,255,255,0.1)"}`,
          borderRadius: 14,
          padding: "14px 18px",
          marginBottom: 18,
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12, width: "100%" }}>
            <div style={{ flex: "1 1 380px" }}>
              <div style={{ fontSize: "0.72rem", color: "#8B95A5", textTransform: "uppercase", fontWeight: 700 }}>
                Global Best Option Signal ({activeTrade?.symbol || signal?.symbol || "ALL INDICES"})
                <span style={{ marginLeft: 8, padding: "2px 8px", borderRadius: 999, background: "rgba(255,255,255,0.08)", color: "#cbd5e1" }}>
                  {signal?.confidence || "WAIT"}
                </span>
                {signal?.playbookRank && (
                  <span style={{
                    marginLeft: 8,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: signal.playbookRank.grade === "A+" ? "rgba(0,214,143,0.18)" : "rgba(72,219,251,0.18)",
                    color: signal.playbookRank.grade === "A+" ? "#00D68F" : "#48DBFB",
                  }}>
                    GRADE {signal.playbookRank.grade} · RANK #{signal.playbookRank.rank} (PF {signal.playbookRank.profitFactor})
                  </span>
                )}
                {signal?.isPreMove && (
                  <span style={{
                    marginLeft: 8,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: "rgba(162,155,254,0.22)",
                    color: "#a29bfe",
                    border: "1px solid rgba(162,155,254,0.45)",
                  }}>
                    PRE-MOVE (BEFORE BREAKOUT)
                  </span>
                )}
                {signal?.fakeMoveRisk != null && (
                  <span style={{
                    marginLeft: 8,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: signal.fakeMoveRisk < 30 ? "rgba(0,214,143,0.14)" : "rgba(254,202,87,0.16)",
                    color: signal.fakeMoveRisk < 30 ? "#00D68F" : "#FECA57",
                  }}>
                    TRAP SHIELD: {signal.fakeMoveRisk}% RISK
                  </span>
                )}
                {signal?.aiVerdict && (
                  <span style={{
                    marginLeft: 8,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: signal.aiVerdict.verdict === "AVOID" ? "rgba(255,107,107,0.18)" : signal.aiVerdict.verdict === "CAUTION" ? "rgba(254,202,87,0.18)" : "rgba(162,155,254,0.22)",
                    color: signal.aiVerdict.verdict === "AVOID" ? "#FF6B6B" : signal.aiVerdict.verdict === "CAUTION" ? "#FECA57" : "#a29bfe",
                  }}>
                    AI 2ND OPINION: {signal.aiVerdict.verdict} ({signal.aiVerdict.confidence}%)
                  </span>
                )}
                <span style={{ marginLeft: 8, padding: "2px 8px", borderRadius: 999, background: "rgba(108,92,231,0.2)", color: "#a29bfe" }}>
                  {todayTrades.length + (activeTrade?.status === "OPEN" ? 1 : 0)} / 5 TRADES TODAY
                </span>
              </div>
              <div style={{
                fontSize: "1.1rem",
                fontWeight: 900,
                marginTop: 4,
                color: activeTrade?.status === "OPEN"
                  ? (activeTrade.option_type === "CE" ? "#00D68F" : "#FF6B6B")
                  : pendingPlan
                    ? "#48DBFB"
                    : signal?.option_type === "CE"
                      ? "#00D68F"
                      : signal?.option_type === "PE"
                        ? "#FF6B6B"
                        : "#FECA57",
              }}>
                {activeTrade?.status === "OPEN"
                  ? activeTrade.userConfirmed
                    ? `ACTIVE (CONFIRMED): BUY ${activeTrade.contract} (${activeTrade.setup})`
                    : `🟢 CMP ENTRY WINDOW OPEN: BUY ${activeTrade.contract} @ ₹${activeTrade.entryWindowLow ?? activeTrade.entry}–₹${activeTrade.entryWindowHigh ?? activeTrade.entry}`
                  : pendingPlan
                    ? `⏳ PULLBACK LIMIT PLAN: ${pendingPlan.contract} · WAIT ₹${pendingPlan.plannedEntry ?? pendingPlan.entryZoneHigh} (Live ₹${pendingPlan.currentLtp})`
                    : signal?.has_trade
                      ? signal.action
                      : signal?.action || "SCANNING..."}
              </div>
              <div style={{ fontSize: "0.76rem", color: "#94a3b8", marginTop: 4 }}>
                {pendingPlan ? pendingPlan.structureNote : (signal?.has_trade && signal?.reason ? signal.reason : agentThought)}
              </div>
              {signal?.aiVerdict?.summary && (
                <div style={{ fontSize: "0.74rem", color: "#a29bfe", marginTop: 4, fontFamily: "monospace" }}>
                  AI Co-Pilot ({signal.aiVerdict.model || "freellmapi"}): {signal.aiVerdict.summary}
                  {signal.aiVerdict.riskNote ? ` · Watch: ${signal.aiVerdict.riskNote}` : ""}
                </div>
              )}
              {signal?.greeks && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8, fontFamily: "monospace", fontSize: "0.74rem" }}>
                  <span style={{ padding: "2px 8px", borderRadius: 6, background: "rgba(72,219,251,0.1)", color: "#48DBFB" }}>
                    Delta: {signal.greeks.delta != null ? Number(signal.greeks.delta).toFixed(2) : "--"}
                  </span>
                  <span style={{ padding: "2px 8px", borderRadius: 6, background: "rgba(254,202,87,0.1)", color: "#FECA57" }}>
                    Theta: {signal.greeks.theta != null ? Number(signal.greeks.theta).toFixed(2) : "--"}
                  </span>
                  <span style={{ padding: "2px 8px", borderRadius: 6, background: "rgba(162,155,254,0.12)", color: "#a29bfe" }}>
                    IV: {signal.greeks.iv != null ? `${Number(signal.greeks.iv).toFixed(1)}%` : "--"}
                  </span>
                  <span style={{
                    padding: "2px 8px",
                    borderRadius: 6,
                    background: Number(signal.greeks.spreadPct || 0) > 2.0 ? "rgba(255,107,107,0.14)" : "rgba(0,214,143,0.12)",
                    color: Number(signal.greeks.spreadPct || 0) > 2.0 ? "#FF6B6B" : "#00D68F",
                  }}>
                    Spread: {signal.greeks.spreadPct != null ? `${Number(signal.greeks.spreadPct).toFixed(2)}%` : "--"}
                  </span>
                </div>
              )}
            </div>
            <div style={{ fontFamily: "monospace", fontSize: "0.85rem", color: "#cbd5e1", textAlign: "right" }}>
              {pendingPlan && activeTrade?.status !== "OPEN" ? (
                <div style={{ background: "rgba(72,219,251,0.08)", border: "1px solid rgba(72,219,251,0.3)", borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ fontWeight: 800, color: "#48DBFB" }}>
                    PULLBACK ENTRY TARGET ₹{pendingPlan.plannedEntry ?? pendingPlan.entryZoneHigh} (CMP ₹{pendingPlan.currentLtp})
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "#cbd5e1", marginTop: 3 }}>
                    Zone: ₹{pendingPlan.entryZoneLow}–₹{pendingPlan.entryZoneHigh} | SL: ₹{pendingPlan.sl} | TP1: ₹{pendingPlan.tp1} | TP3: ₹{pendingPlan.tp3}
                  </div>
                  <div style={{ fontSize: "0.7rem", color: "#94a3b8", marginTop: 2 }}>
                    Opt Sup: ₹{pendingPlan.optSupport ?? "--"} · Res: ₹{pendingPlan.optResistance ?? "--"}
                    {pendingPlan.invalidAbovePrice ? ` · Auto-Cancel > ₹${pendingPlan.invalidAbovePrice}` : ""} · {Math.max(0, Math.ceil((pendingPlan.expiresAt - Date.now()) / 60000))}m left
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 8 }}>
                    <button
                      onClick={() => handlePlanAction("execute")}
                      disabled={tradeBusy}
                      style={{ padding: "5px 10px", borderRadius: 6, border: "none", background: "#00D68F", color: "#0a0e1a", fontWeight: 800, fontSize: "0.74rem", cursor: "pointer" }}
                    >
                      Enter Now @ ₹{pendingPlan.currentLtp}
                    </button>
                    <button
                      onClick={() => handlePlanAction("cancel")}
                      disabled={tradeBusy}
                      style={{ padding: "5px 10px", borderRadius: 6, border: "1px solid rgba(255,107,107,0.45)", background: "rgba(255,107,107,0.16)", color: "#FF6B6B", fontWeight: 800, fontSize: "0.74rem", cursor: "pointer" }}
                    >
                      Cancel Plan
                    </button>
                  </div>
                  {tradeFeedback && <div style={{ fontSize: "0.7rem", color: "#FECA57", marginTop: 4 }}>{tradeFeedback}</div>}
                </div>
              ) : activeTrade ? (
                <div>
                  <div style={{ fontWeight: 800, color: (activeTrade.lotPnl ?? activeTrade.pnl) >= 0 ? "#00D68F" : "#FF6B6B" }}>
                    {activeTrade.userConfirmed ? "CONFIRMED TRACKER" : "CMP WINDOW TRACKER"} ({activeTrade.lotSize || 1} Qty): {activeTrade.contract} · LTP ₹{activeTrade.currentLtp} · PnL {(activeTrade.lotPnl ?? 0) >= 0 ? "+" : ""}₹{(activeTrade.lotPnl ?? activeTrade.pnl)?.toLocaleString("en-IN")} ({activeTrade.pnlPct >= 0 ? "+" : ""}{activeTrade.pnlPct}%)
                  </div>
                  {!activeTrade.userConfirmed && activeTrade.status === "OPEN" && (
                    <div style={{ fontSize: "0.72rem", color: "#FECA57", fontWeight: 800, marginTop: 3 }}>
                      Valid CMP Window: ₹{activeTrade.entryWindowLow ?? activeTrade.entry}–₹{activeTrade.entryWindowHigh ?? activeTrade.entry} (Cancels above ₹{activeTrade.entryWindowHigh ?? activeTrade.entry} · {activeTrade.windowSecsLeft ?? 180}s left)
                    </div>
                  )}
                  <div style={{ fontSize: "0.75rem", color: activeTrade.alert ? "#FECA57" : "#94a3b8", fontWeight: activeTrade.alert ? 800 : 400, marginTop: 3 }}>
                    {activeTrade.alert || `Entry: ₹${activeTrade.entry} | SL: ₹${activeTrade.sl} (${activeTrade.trailNote}) | TP1: ₹${activeTrade.tp1} | TP3: ₹${activeTrade.tp3}`}
                  </div>
                  {activeTrade.orderFlow && (
                    <div style={{ fontSize: "0.72rem", color: "#48DBFB", marginTop: 2 }}>
                      Option Order Flow: {activeTrade.orderFlow}
                    </div>
                  )}
                  {activeTrade.aiAdvice?.note && (
                    <div style={{ fontSize: "0.72rem", color: "#a29bfe", marginTop: 2 }}>
                      AI Manager ({activeTrade.aiAdvice.stance}): {activeTrade.aiAdvice.note}
                    </div>
                  )}
                  {activeTrade.status === "OPEN" && (
                    <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                      <input
                        type="number"
                        step="0.05"
                        value={manualFill}
                        onChange={(e) => setManualFill(e.target.value)}
                        placeholder={`₹${activeTrade.currentLtp ?? activeTrade.entry}`}
                        style={{
                          width: 92,
                          padding: "5px 8px",
                          borderRadius: 6,
                          border: "1px solid rgba(255,255,255,0.18)",
                          background: "#0f1628",
                          color: "#f1f5f9",
                          fontFamily: "monospace",
                          fontSize: "0.76rem",
                        }}
                      />
                      <button
                        onClick={handleManualEnter}
                        disabled={tradeBusy}
                        style={{
                          padding: "5px 10px",
                          borderRadius: 6,
                          border: "none",
                          background: "#00D68F",
                          color: "#0a0e1a",
                          fontWeight: 800,
                          fontSize: "0.74rem",
                          cursor: tradeBusy ? "wait" : "pointer",
                        }}
                      >
                        {activeTrade.userConfirmed ? `Update Fill @ ₹${manualFill || activeTrade.currentLtp || activeTrade.entry}` : `✓ I Took Trade @ ₹${manualFill || activeTrade.currentLtp || activeTrade.entry}`}
                      </button>
                      {!activeTrade.userConfirmed && (
                        <button
                          onClick={handleMissedTrade}
                          disabled={tradeBusy}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 6,
                            border: "1px solid rgba(254,202,87,0.45)",
                            background: "rgba(254,202,87,0.15)",
                            color: "#FECA57",
                            fontWeight: 800,
                            fontSize: "0.74rem",
                            cursor: tradeBusy ? "wait" : "pointer",
                          }}
                        >
                          Missed / Wait Next
                        </button>
                      )}
                      <button
                        onClick={handleManualClose}
                        disabled={tradeBusy}
                        style={{
                          padding: "5px 10px",
                          borderRadius: 6,
                          border: "1px solid rgba(255,107,107,0.5)",
                          background: "rgba(255,107,107,0.18)",
                          color: "#FF6B6B",
                          fontWeight: 800,
                          fontSize: "0.74rem",
                          cursor: tradeBusy ? "wait" : "pointer",
                        }}
                      >
                        Manual Close
                      </button>
                    </div>
                  )}
                  {tradeFeedback && (
                    <div style={{ fontSize: "0.7rem", color: "#FECA57", marginTop: 4 }}>{tradeFeedback}</div>
                  )}
                </div>
              ) : signal?.entry ? (
                `Entry: ₹${signal.entry} | SL: ₹${signal.sl} | TP1: ₹${signal.tp1} | TP2: ₹${signal.tp2} | TP3: ₹${signal.tp3}`
              ) : (
                "Entry: -- | SL: -- | TP1: -- | TP2: -- | TP3: --"
              )}
            </div>
          </div>

          {signal?.stages && (
            <div style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
              gap: 8,
              borderTop: "1px solid rgba(255,255,255,0.07)",
              paddingTop: 10,
              fontFamily: "monospace",
              fontSize: "0.73rem",
            }}>
              <div style={{ background: "rgba(255,255,255,0.03)", borderRadius: 8, padding: "6px 10px" }}>
                <div style={{ color: "#8B95A5", fontSize: "0.66rem", fontWeight: 700 }}>STAGE 1 · MACRO & REGIME</div>
                <div style={{ color: "#cbd5e1", marginTop: 2 }}>{signal.stages.stage1}</div>
              </div>
              <div style={{ background: "rgba(255,255,255,0.03)", borderRadius: 8, padding: "6px 10px" }}>
                <div style={{ color: "#8B95A5", fontSize: "0.66rem", fontWeight: 700 }}>STAGE 2 · SMT & S/R CONFLUENCE</div>
                <div style={{ color: "#cbd5e1", marginTop: 2 }}>{signal.stages.stage2}</div>
              </div>
              <div style={{ background: "rgba(255,255,255,0.03)", borderRadius: 8, padding: "6px 10px" }}>
                <div style={{ color: "#8B95A5", fontSize: "0.66rem", fontWeight: 700 }}>STAGE 3 · PRECISION EXECUTION</div>
                <div style={{ color: "#cbd5e1", marginTop: 2 }}>{signal.stages.stage3}</div>
              </div>
              <div style={{ background: "rgba(255,255,255,0.03)", borderRadius: 8, padding: "6px 10px" }}>
                <div style={{ color: "#8B95A5", fontSize: "0.66rem", fontWeight: 700 }}>STAGE 4 · POSITION PSYCHOLOGIST</div>
                <div style={{ color: activeTrade?.alert ? "#FECA57" : "#48DBFB", marginTop: 2 }}>
                  {activeTrade?.alert || activeTrade?.orderFlow || signal.stages.stage4}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Live Session Behavior & Counterfactual Strip */}
        {(behaviorSummary?.todaySession || (behaviorSummary?.stats?.totalSettled || 0) > 0 || (behaviorSummary?.activeCounterfactuals || 0) > 0) && (() => {
          const idxSess = behaviorSummary?.todaySession?.indices?.[activeSymbol] || Object.values(behaviorSummary?.todaySession?.indices || {})[0] || null;
          const idxLabel = behaviorSummary?.todaySession?.indices?.[activeSymbol] ? activeSymbol : Object.keys(behaviorSummary?.todaySession?.indices || {})[0] || activeSymbol;
          const bSt = behaviorSummary?.stats || {};
          const latestLesson = behaviorSummary?.todaySession?.events?.[0] || behaviorSummary?.recentLessons?.[0] || null;
          return (
            <div style={{
              background: "rgba(72,219,251,0.06)",
              border: "1px solid rgba(72,219,251,0.22)",
              borderRadius: 10,
              padding: "8px 14px",
              marginBottom: 14,
              fontFamily: "monospace",
              fontSize: "0.72rem",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
            }}>
              <span style={{ color: "#e2e8f0" }}>
                <strong style={{ color: "#48DBFB" }}>LIVE BEHAVIOR ({idxLabel}):</strong>{" "}
                {idxSess ? `${idxSess.openType} (${idxSess.gapPct >= 0 ? "+" : ""}${idxSess.gapPct}%) · ORB ${idxSess.orbLow}–${idxSess.orbHigh} · ${idxSess.lastRegime} · ${idxSess.lastBehavior}` : "Collecting session microstructure"}
              </span>
              <span style={{ color: "#cbd5e1" }}>
                Trap Shield: <strong style={{ color: "#00D68F" }}>{bSt.trapShieldAccuracyPct != null ? `${bSt.trapShieldAccuracyPct}%` : "--"}</strong>
                {" · "}Pre-Move: <strong style={{ color: "#a29bfe" }}>{bSt.preMoveAccuracyPct != null ? `${bSt.preMoveAccuracyPct}%` : "--"}</strong>
                {" · "}Active Checks: <strong style={{ color: "#FECA57" }}>{behaviorSummary?.activeCounterfactuals || 0}</strong>
                {latestLesson ? ` · ${latestLesson}` : ""}
              </span>
            </div>
          );
        })()}

        {/* Live Order Flow, OI Walls & Constituent Microstructure */}
        {(() => {
          const rows = ocData?.rows || [];
          const atmRow = rows.find((r) => r.tag === "ATM") || rows[Math.floor(rows.length / 2)] || null;
          let maxPe = null;
          let maxCe = null;
          for (const r of rows) {
            if (!maxPe || Number(r.pe_oi || 0) > Number(maxPe.pe_oi || 0)) maxPe = r;
            if (!maxCe || Number(r.ce_oi || 0) > Number(maxCe.ce_oi || 0)) maxCe = r;
          }
          const idxSess = behaviorSummary?.todaySession?.indices?.[activeSymbol] || null;
          const pushers = idxSess?.topPushers || [];
          const pullers = idxSess?.topPullers || [];
          const hw = Array.isArray(macro?.heavyweights) ? macro.heavyweights.slice(0, 6) : [];
          return (
            <div style={{
              background: "rgba(20,25,40,0.9)",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: 10,
              padding: "9px 14px",
              marginBottom: 14,
              fontFamily: "monospace",
              fontSize: "0.71rem",
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
              gap: 10,
            }}>
              <div>
                <span style={{ color: "#8B95A5", fontWeight: 700 }}>ORDER FLOW ({activeSymbol} ATM {atmRow?.strike ?? "--"}): </span>
                <span style={{ color: "#00D68F" }}>CE Buy {atmRow?.ce_buyer_pct ?? "--"}% ({atmRow?.ce_vol_ratio ?? "--"}xV)</span>
                {" · "}
                <span style={{ color: "#FF6B6B" }}>PE Buy {atmRow?.pe_buyer_pct ?? "--"}% ({atmRow?.pe_vol_ratio ?? "--"}xV)</span>
              </div>
              <div>
                <span style={{ color: "#8B95A5", fontWeight: 700 }}>OI WALLS & MACRO: </span>
                <span style={{ color: "#48DBFB" }}>Sup {maxPe?.strike ?? "--"} / Res {maxCe?.strike ?? "--"}</span>
                {" · "}
                <span style={{ color: "#FECA57" }}>VIX {macro?.indiaVix ?? "--"} ({Number(macro?.vixChangePct || 0) >= 0 ? "+" : ""}{Number(macro?.vixChangePct || 0).toFixed(2)}%)</span>
                {macro?.fiiDiiBias ? ` · FII/DII ${macro.fiiDiiBias}` : ""}
              </div>
              <div>
                <span style={{ color: "#8B95A5", fontWeight: 700 }}>CONSTITUENTS: </span>
                {pushers.length > 0 || pullers.length > 0 ? (
                  <>
                    <span style={{ color: "#00D68F" }}>{pushers.join(" ")}</span>
                    {pullers.length > 0 ? <span style={{ color: "#FF6B6B", marginLeft: 6 }}>{pullers.join(" ")}</span> : null}
                  </>
                ) : hw.length > 0 ? (
                  hw.map((h) => (
                    <span key={h.symbol} style={{ color: Number(h.pChange || 0) >= 0 ? "#00D68F" : "#FF6B6B", marginRight: 6 }}>
                      {h.symbol}({Number(h.pChange || 0) >= 0 ? "+" : ""}{Number(h.pChange || 0).toFixed(1)}%)
                    </span>
                  ))
                ) : (
                  <span style={{ color: "#64748b" }}>Awaiting constituent tick</span>
                )}
              </div>
            </div>
          );
        })()}

        {/* Today's Completed Live Trades (Max 5/Day) */}
        {todayTrades.length > 0 && (
          <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: "10px 16px", marginBottom: 18 }}>
            <div style={{ fontSize: "0.74rem", fontWeight: 700, color: "#a29bfe", marginBottom: 6 }}>TODAY'S EXECUTED SIGNALS ({todayTrades.length} / 5)</div>
            {todayTrades.map((t) => (
              <div key={t.id} style={{ display: "flex", justifyContent: "space-between", fontFamily: "monospace", fontSize: "0.78rem", padding: "4px 0", borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                <span>{t.entryTime} → {t.exitTime} · <strong>{t.contract}</strong> ({t.lotSize} Qty)</span>
                <span>₹{t.entry} → ₹{t.exitPrice} · <strong style={{ color: (t.lotPnl ?? 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>{(t.lotPnl ?? 0) >= 0 ? "+" : ""}₹{t.lotPnl} ({t.pnlPct}%)</strong> · {t.status}</span>
              </div>
            ))}
          </div>
        )}

        {/* Live Indices Grid */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 20 }}>
          {indices.map((idx) => {
            const chg = Number(idx.change ?? 0);
            const pct = Number(idx.pChange ?? 0);
            const up = chg >= 0;
            const isActive = idx.symbol === activeSymbol;
            return (
              <div
                key={idx.symbol}
                onClick={() => setActiveSymbol(idx.symbol)}
                style={{
                  background: isActive ? "rgba(108,92,231,0.14)" : "rgba(20,25,40,0.92)",
                  border: `1px solid ${isActive ? "#6C5CE7" : "rgba(255,255,255,0.08)"}`,
                  borderRadius: 14,
                  padding: 16,
                  cursor: "pointer",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem", fontWeight: 700, color: "#94a3b8" }}>
                  <span>{idx.name}</span>
                  <span>{idx.exchange}</span>
                </div>
                <div style={{ fontSize: "1.6rem", fontWeight: 900, fontFamily: "monospace", color: up ? "#00D68F" : "#FF6B6B", marginTop: 6 }}>
                  {idx.last !== null ? `₹${Number(idx.last).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "--"}
                </div>
                <div style={{ fontSize: "0.78rem", fontFamily: "monospace", color: up ? "#00D68F" : "#FF6B6B", marginTop: 4 }}>
                  {up ? "+" : ""}{chg.toFixed(2)} ({up ? "+" : ""}{pct.toFixed(2)}%)
                </div>
              </div>
            );
          })}
        </div>

        {/* Live Option Buyer Pressure Radar (Where Buyers Are Buying Most) */}
        {buyerRadar.length > 0 && (
          <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 14, marginBottom: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
              <div style={{ fontWeight: 800, fontSize: "0.88rem", color: "#00D68F" }}>
                LIVE OPTION BUYER FLOW RADAR ({ocData.trendBias || "DYNAMIC"} · ATM + 3 OTM ONLY)
              </div>
              <span style={{ fontSize: "0.7rem", fontFamily: "monospace", color: "#64748b" }}>
                {ocData.trendBias === "BULLISH"
                  ? "Bullish Market · Scanning Left Side (CE ATM+3 OTM)"
                  : ocData.trendBias === "BEARISH"
                    ? "Bearish Market · Scanning Right Side (PE ATM+3 OTM)"
                    : "Scanning Active Trend Side (ATM + 3 OTM · ITM Excluded)"}
              </span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10, fontFamily: "monospace" }}>
              {buyerRadar.slice(0, 6).map((item) => (
                <div
                  key={item.contract}
                  onClick={() => setActiveSymbol(item.symbol)}
                  style={{
                    background: item.surge ? "rgba(0,214,143,0.08)" : "rgba(255,255,255,0.03)",
                    border: `1px solid ${item.surge ? "rgba(0,214,143,0.38)" : "rgba(255,255,255,0.08)"}`,
                    borderRadius: 10,
                    padding: "8px 10px",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.78rem", fontWeight: 800 }}>
                    <span style={{ color: item.option_type === "CE" ? "#00D68F" : "#FF6B6B" }}>{item.contract}</span>
                    <span style={{ color: "#e2e8f0" }}>₹{Number(item.ltp).toFixed(2)}</span>
                  </div>
                  <OptionFlowBar
                    buyerPct={item.buyerPct}
                    volRatio={item.volRatio}
                    surge={item.surge}
                    flowTag={item.flowTag}
                    support={item.optSupport}
                    resistance={item.optResistance}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Option Chain (7 Strikes Centered at ATM · Dynamic CMP & Trend-Side Flow) */}
        <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16, marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div style={{ fontWeight: 800, fontSize: "0.95rem" }}>
                {activeSymbol} Option Chain (7 Strikes · ATM + 3 OTM · CMP Driven)
              </div>
              <span style={{
                fontSize: "0.7rem",
                fontWeight: 800,
                padding: "3px 9px",
                borderRadius: 999,
                fontFamily: "monospace",
                background: ocData.trendBias === "BULLISH"
                  ? "rgba(0,214,143,0.16)"
                  : ocData.trendBias === "BEARISH"
                    ? "rgba(255,107,107,0.16)"
                    : "rgba(254,202,87,0.15)",
                color: ocData.trendBias === "BULLISH"
                  ? "#00D68F"
                  : ocData.trendBias === "BEARISH"
                    ? "#FF6B6B"
                    : "#FECA57",
              }}>
                {ocData.trendBias === "BULLISH"
                  ? "BULLISH -> SCAN LEFT (CE ATM+3 OTM)"
                  : ocData.trendBias === "BEARISH"
                    ? "BEARISH -> SCAN RIGHT (PE ATM+3 OTM)"
                    : "NEUTRAL -> SCAN ATM+3 OTM (CE/PE)"}
              </span>
            </div>
            <div style={{ fontSize: "0.78rem", color: "#48DBFB", fontFamily: "monospace" }}>
              Spot: ₹{ocData.spot ? Number(ocData.spot).toFixed(2) : "--"} · Expiry: {ocData.expiry || "--"}
            </div>
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "center", fontFamily: "monospace", fontSize: "0.86rem" }}>
            <thead>
              <tr style={{ color: "#8B95A5", fontSize: "0.74rem", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                <th style={{ padding: 8 }}>CALL OI / CHG</th>
                <th style={{ padding: 8 }}>CALL VOL & BUYER FLOW</th>
                <th style={{ padding: 8 }}>CALL LTP</th>
                <th style={{ padding: 8 }}>STRIKE / PCR</th>
                <th style={{ padding: 8 }}>PUT LTP</th>
                <th style={{ padding: 8 }}>PUT VOL & BUYER FLOW</th>
                <th style={{ padding: 8 }}>PUT OI / CHG</th>
              </tr>
            </thead>
            <tbody>
              {(ocData.rows || []).map((r) => {
                const ceTag = r.ce_tag || (ocData.atm ? (r.strike < ocData.atm ? "ITM" : r.strike === ocData.atm ? "ATM" : "OTM") : r.tag);
                const peTag = r.pe_tag || (ocData.atm ? (r.strike > ocData.atm ? "ITM" : r.strike === ocData.atm ? "ATM" : "OTM") : r.tag);
                const ceActive = r.ce_active !== undefined ? r.ce_active : ceTag !== "ITM";
                const peActive = r.pe_active !== undefined ? r.pe_active : peTag !== "ITM";
                const isAtm = r.tag === "ATM" || ceTag === "ATM" || peTag === "ATM";
                const ceBg = ceTag === "ITM"
                  ? "rgba(180,125,45,0.09)"
                  : ceActive
                    ? "rgba(0,214,143,0.05)"
                    : "transparent";
                const peBg = peTag === "ITM"
                  ? "rgba(180,125,45,0.09)"
                  : peActive
                    ? "rgba(255,107,107,0.05)"
                    : "transparent";

                return (
                  <tr key={r.strike} style={{ background: isAtm ? "rgba(108,92,231,0.14)" : "transparent", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                    <td style={{ padding: 10, background: ceBg, opacity: ceActive ? 1 : 0.62 }}>
                      <div>{fmtOI(r.ce_oi)}</div>
                      <div>{fmtChg(r.ce_chg_oi)}</div>
                    </td>
                    <td style={{ padding: 10, minWidth: 165, background: ceBg, opacity: ceActive ? 1 : 0.55 }}>
                      <div>
                        {fmtOI(r.ce_vol)}{" "}
                        <span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>
                          IV:{r.ce_iv != null ? `${Number(r.ce_iv).toFixed(1)}%` : "--"}
                        </span>
                      </div>
                      {ceActive ? (
                        <OptionFlowBar
                          buyerPct={r.ce_buyerPct}
                          volRatio={r.ce_volRatio}
                          surge={r.ce_surge}
                          flowTag={r.ce_flowTag}
                          support={r.ce_support}
                          resistance={r.ce_resistance}
                        />
                      ) : (
                        <div style={{ fontSize: "0.62rem", color: "#64748b", marginTop: 4 }}>
                          {r.ce_flowTag || (ceTag === "ITM" ? "ITM (SKIPPED)" : "PAUSED")}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: 10, background: ceBg, color: ceActive ? "#00D68F" : "#6ee7b7", opacity: ceActive ? 1 : 0.68, fontWeight: 700 }}>
                      {r.ce_ltp !== null ? `₹${Number(r.ce_ltp).toFixed(2)}` : "--"}
                    </td>
                    <td style={{ padding: 10, fontWeight: 900 }}>
                      <div>
                        {r.strike}{" "}
                        {isAtm ? (
                          <span style={{ fontSize: "0.68rem", padding: "2px 6px", borderRadius: 999, background: "rgba(72,219,251,0.18)", color: "#48DBFB" }}>
                            ATM · CMP
                          </span>
                        ) : (
                          <>
                            <span style={{ fontSize: "0.62rem", padding: "1px 5px", borderRadius: 6, background: ceTag === "OTM" ? "rgba(0,214,143,0.15)" : "rgba(180,125,45,0.2)", color: ceTag === "OTM" ? "#00D68F" : "#f59e0b", marginRight: 3 }}>
                              C:{ceTag}
                            </span>
                            <span style={{ fontSize: "0.62rem", padding: "1px 5px", borderRadius: 6, background: peTag === "OTM" ? "rgba(255,107,107,0.16)" : "rgba(180,125,45,0.2)", color: peTag === "OTM" ? "#FF6B6B" : "#f59e0b" }}>
                              P:{peTag}
                            </span>
                          </>
                        )}
                      </div>
                      <div style={{ fontSize: "0.7rem", color: "#94a3b8", marginTop: 2 }}>PCR: {r.pcr != null ? r.pcr.toFixed(2) : "--"}</div>
                    </td>
                    <td style={{ padding: 10, background: peBg, color: peActive ? "#FF6B6B" : "#fca5a5", opacity: peActive ? 1 : 0.68, fontWeight: 700 }}>
                      {r.pe_ltp !== null ? `₹${Number(r.pe_ltp).toFixed(2)}` : "--"}
                    </td>
                    <td style={{ padding: 10, minWidth: 165, background: peBg, opacity: peActive ? 1 : 0.55 }}>
                      <div>
                        {fmtOI(r.pe_vol)}{" "}
                        <span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>
                          IV:{r.pe_iv != null ? `${Number(r.pe_iv).toFixed(1)}%` : "--"}
                        </span>
                      </div>
                      {peActive ? (
                        <OptionFlowBar
                          buyerPct={r.pe_buyerPct}
                          volRatio={r.pe_volRatio}
                          surge={r.pe_surge}
                          flowTag={r.pe_flowTag}
                          support={r.pe_support}
                          resistance={r.pe_resistance}
                        />
                      ) : (
                        <div style={{ fontSize: "0.62rem", color: "#64748b", marginTop: 4 }}>
                          {r.pe_flowTag || (peTag === "ITM" ? "ITM (SKIPPED)" : "PAUSED")}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: 10, background: peBg, opacity: peActive ? 1 : 0.62 }}>
                      <div>{fmtOI(r.pe_oi)}</div>
                      <div>{fmtChg(r.pe_chg_oi)}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {ocData.note && <div style={{ fontSize: "0.74rem", color: "#FECA57", marginTop: 10, textAlign: "center" }}>{ocData.note}</div>}
        </div>

        {/* Dynamic Index Constituents: Pushers, Pullers & Future Move Predictor */}
        {(() => {
          const ci = macro?.constituents?.[activeSymbol];
          if (!ci || !ci.totalStocks) return null;
          const fmb = ci.futureMoveBias || "CHOPPY_MIXED";
          const isBull = fmb.includes("BULL");
          const isBear = fmb.includes("BEAR");
          const badgeBg = isBull ? "rgba(0,214,143,0.15)" : isBear ? "rgba(255,107,107,0.15)" : "rgba(254,202,87,0.15)";
          const badgeColor = isBull ? "#00D68F" : isBear ? "#FF6B6B" : "#FECA57";
          return (
            <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16, marginBottom: 20 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <div style={{ fontWeight: 800, fontSize: "0.92rem", color: "#f1f5f9" }}>
                    {activeSymbol} Sub-Stocks ({ci.totalStocks} Constituents) · Pushers, Pullers & Future Move
                  </div>
                  <span style={{ fontSize: "0.72rem", fontWeight: 800, padding: "3px 9px", borderRadius: 999, fontFamily: "monospace", background: badgeBg, color: badgeColor }}>
                    {fmb.replace(/_/g, " ")} ({ci.weightedChangePct >= 0 ? "+" : ""}{ci.weightedChangePct}% WTD)
                  </span>
                </div>
                <div style={{ fontSize: "0.76rem", fontFamily: "monospace", color: "#94a3b8" }}>
                  Breadth: <strong style={{ color: "#00D68F" }}>{ci.advances} Up</strong> / <strong style={{ color: "#FF6B6B" }}>{ci.declines} Down</strong>
                </div>
              </div>
              <div style={{ fontSize: "0.78rem", fontFamily: "monospace", color: badgeColor, marginBottom: 12 }}>
                {ci.futureMoveSummary}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: 14, fontFamily: "monospace", fontSize: "0.78rem" }}>
                <div style={{ background: "rgba(0,214,143,0.04)", border: "1px solid rgba(0,214,143,0.16)", borderRadius: 10, padding: 10 }}>
                  <div style={{ fontWeight: 800, color: "#00D68F", fontSize: "0.76rem", marginBottom: 6 }}>
                    PUSHING {activeSymbol} UP (TOP BULLISH DRIVERS)
                  </div>
                  {(ci.pushers || []).map((s) => (
                    <div key={s.symbol} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "5px 0", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                      <div>
                        <strong style={{ color: "#e2e8f0" }}>{s.symbol}</strong>{" "}
                        <span style={{ color: "#94a3b8" }}>₹{s.last}</span>
                        {s.nearHigh && (
                          <span style={{ marginLeft: 6, fontSize: "0.62rem", padding: "1px 5px", borderRadius: 4, background: "rgba(0,214,143,0.2)", color: "#00D68F", fontWeight: 800 }}>
                            NEAR DAY HIGH
                          </span>
                        )}
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <span style={{ color: "#00D68F", fontWeight: 800 }}>+{s.pChange}%</span>{" "}
                        <span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>
                          · Buy:{s.buyPct}% · VWAP:{s.vwapDiffPct >= 0 ? "+" : ""}{s.vwapDiffPct}%
                        </span>
                      </div>
                    </div>
                  ))}
                  {!ci.pushers?.length && <div style={{ color: "#64748b" }}>No bullish constituent leaders right now</div>}
                </div>

                <div style={{ background: "rgba(255,107,107,0.04)", border: "1px solid rgba(255,107,107,0.16)", borderRadius: 10, padding: 10 }}>
                  <div style={{ fontWeight: 800, color: "#FF6B6B", fontSize: "0.76rem", marginBottom: 6 }}>
                    PULLING {activeSymbol} DOWN (TOP BEARISH DRAGS)
                  </div>
                  {(ci.pullers || []).map((s) => (
                    <div key={s.symbol} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "5px 0", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                      <div>
                        <strong style={{ color: "#e2e8f0" }}>{s.symbol}</strong>{" "}
                        <span style={{ color: "#94a3b8" }}>₹{s.last}</span>
                        {s.nearLow && (
                          <span style={{ marginLeft: 6, fontSize: "0.62rem", padding: "1px 5px", borderRadius: 4, background: "rgba(255,107,107,0.2)", color: "#FF6B6B", fontWeight: 800 }}>
                            NEAR DAY LOW
                          </span>
                        )}
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <span style={{ color: "#FF6B6B", fontWeight: 800 }}>{s.pChange}%</span>{" "}
                        <span style={{ fontSize: "0.68rem", color: "#94a3b8" }}>
                          · Buy:{s.buyPct}% · VWAP:{s.vwapDiffPct >= 0 ? "+" : ""}{s.vwapDiffPct}%
                        </span>
                      </div>
                    </div>
                  ))}
                  {!ci.pullers?.length && <div style={{ color: "#64748b" }}>No bearish constituent drags right now</div>}
                </div>
              </div>
            </div>
          );
        })()}

        {/* Continuous Scanner & 5D Backtest (1:3 R:R) */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16, marginBottom: 20 }}>
          <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <h3 style={{ margin: 0, fontSize: "0.9rem", color: "#FECA57" }}>Live Market Scanner</h3>
              <span style={{ fontSize: "0.72rem", color: "#64748b", fontFamily: "monospace" }}>Scan: {scanner.lastScan}</span>
            </div>
            {(indices.length ? indices.map((i) => i.symbol) : Object.keys(scanner.results || {})).map((sym) => {
              const s = scanner.results?.[sym];
              return (
                <div key={sym} style={{ display: "flex", justifyContent: "space-between", padding: "7px 0", borderBottom: "1px solid rgba(255,255,255,0.05)", fontFamily: "monospace", fontSize: "0.8rem" }}>
                  <span style={{ fontWeight: 700 }}>{sym}</span>
                  <span style={{ color: s?.has_trade ? (s.option_type === "CE" ? "#00D68F" : "#FF6B6B") : "#94a3b8" }}>
                    {s?.action || "SCANNING..."}
                  </span>
                </div>
              );
            })}
          </div>

          <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16 }}>
            <h3 style={{ margin: "0 0 10px", fontSize: "0.9rem", color: "#a29bfe" }}>{activeSymbol} Learned Stats (1:{learning.learned?.activeConfig?.rrTarget ?? 3.5} R:R)</h3>
            {backtest.map((b) => (
              <div key={b.setup} style={{ display: "flex", justifyContent: "space-between", padding: "7px 0", borderBottom: "1px solid rgba(255,255,255,0.05)", fontFamily: "monospace", fontSize: "0.8rem" }}>
                <span>{b.setup}</span>
                <span>
                  {b.trades}T · {b.winRate}% · <strong style={{ color: b.netR >= 0 ? "#00D68F" : "#FF6B6B" }}>{b.netR >= 0 ? `+${b.netR}R` : `${b.netR}R`}</strong>
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* FII / DII Activity */}
        <div style={{ background: "rgba(20,25,40,0.92)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <h3 style={{ margin: 0, fontSize: "0.9rem", color: "#48DBFB" }}>FII / DII Activity (₹ Cr)</h3>
            {fiiDii.bias && (
              <span style={{
                padding: "3px 10px",
                borderRadius: 999,
                fontSize: "0.75rem",
                fontWeight: 800,
                background: fiiDii.bias === "BULLISH" ? "rgba(0,214,143,0.15)" : "rgba(255,107,107,0.15)",
                color: fiiDii.bias === "BULLISH" ? "#00D68F" : "#FF6B6B",
              }}>
                Tomorrow Bias: {fiiDii.bias} ({fiiDii.totalNet >= 0 ? "+" : ""}{fiiDii.totalNet} Cr)
              </span>
            )}
          </div>
          {fiiDii.rows.length === 0 ? (
            <div style={{ fontSize: "0.82rem", color: "#64748b" }}>FII / DII data unavailable right now.</div>
          ) : (
            fiiDii.rows.slice(0, 5).map((f, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid rgba(255,255,255,0.05)", fontFamily: "monospace", fontSize: "0.82rem" }}>
                <span>{f.category || f.date || `Row ${i + 1}`}</span>
                <span>
                  {f.buyValue != null ? `Buy: ₹${f.buyValue} · Sell: ₹${f.sellValue} · ` : ""}
                  <strong style={{ color: Number(f.netValue) >= 0 ? "#00D68F" : "#FF6B6B" }}>Net: {f.netValue ?? "--"}</strong>
                </span>
              </div>
            ))
          )}
        </div>
          </>
        )}
      </div>
    </div>
  );
}
