import { lazy, Suspense, useEffect, useRef, useState } from "react";
import LiveHudView from "./views/LiveHudView.jsx";

const LabHudView = lazy(() => import("./views/LabHudView.jsx"));

const API = import.meta.env?.DEV ? "http://localhost:5002" : (typeof window !== "undefined" ? window.location.origin : "http://localhost:5002");
const APP_STATE_KEY = "nse_dashboard_app_state_v1";

function loadPersistedAppState() {
  try {
    const raw = window.localStorage.getItem(APP_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const tab = parsed?.activeTab === "learning" ? "learning" : "live";
    return {
      activeTab: tab,
      activeSymbol: ["NIFTY", "BANKNIFTY", "SENSEX"].includes(parsed?.activeSymbol) ? parsed.activeSymbol : "NIFTY",
      selectedDate: parsed?.selectedDate || null,
    };
  } catch {
    return {};
  }
}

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
    <div style={{ marginTop: 5, textAlign: "left" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.82rem", gap: 6 }}>
        <span style={{ color: barColor, fontWeight: 900 }}>B:{pct}%</span>
        <span style={{ color: volRatio >= 1.35 ? "#FECA57" : "#cbd5e1", fontWeight: volRatio >= 1.35 ? 900 : 700 }}>
          {Number(volRatio || 1).toFixed(1)}xV
        </span>
        {flowTag && flowTag !== "BALANCED" && (
          <span
            className={surge || flowTag === "RES BREAK" ? "pulse-surge" : ""}
            style={{
              padding: "2px 6px",
              borderRadius: 5,
              fontSize: "0.74rem",
              fontWeight: 900,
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
          height: 6,
          borderRadius: 999,
          background: "rgba(255,107,107,0.28)",
          overflow: "hidden",
          marginTop: 4,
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
        <div style={{ fontSize: "0.76rem", color: "#94a3b8", fontWeight: 700, marginTop: 3 }}>
          S:₹{support ?? "--"} / R:₹{resistance ?? "--"}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const initialBuildIdRef = useRef(null);
  const [activeTab, setActiveTab] = useState(() => loadPersistedAppState().activeTab || "live");
  const [indices, setIndices] = useState([]);
  const [activeSymbol, setActiveSymbol] = useState(() => loadPersistedAppState().activeSymbol || "NIFTY");
  const [buildUpdate, setBuildUpdate] = useState(null); // { buildId, countdownSec, cancelled }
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
  const [gapOutlook, setGapOutlook] = useState(null);
  const [timingRadar, setTimingRadar] = useState(null);
  const [gapScanBusy, setGapScanBusy] = useState(false);
  const [groww, setGroww] = useState(null);
  const [growwSyncBusy, setGrowwSyncBusy] = useState(false);
  const [aiResearchBusy, setAiResearchBusy] = useState(false);
  const [streamConnected, setStreamConnected] = useState(false);
  const [manualFill, setManualFill] = useState("");
  const [tradeBusy, setTradeBusy] = useState(false);
  const [tradeFeedback, setTradeFeedback] = useState("");
  const lastSoundKeyRef = useRef("");
  const [backtest, setBacktest] = useState([]);
  const [scanner, setScanner] = useState({ lastScan: "--", results: {} });
  const [learning, setLearning] = useState({ state: {}, learned: { patterns: [] } });
  const [selectedDate, setSelectedDate] = useState(() => loadPersistedAppState().selectedDate || null);
  const [marketStatus, setMarketStatus] = useState(null);
  const [fiiDii, setFiiDii] = useState({
    rows: [],
    bias: null,
    totalNet: 0,
    date: null,
    expectedDate: null,
    isToday: false,
    source: null,
    syncedAtIst: null,
    mcDerivative: null,
    participantOi: null,
    partIsToday: false,
  });
  const [fiiBusy, setFiiBusy] = useState(false);
  const [lastSync, setLastSync] = useState("--");

  // Persist tab/symbol/date across auto-refresh so active signal views resume seamlessly
  useEffect(() => {
    try {
      window.localStorage.setItem(APP_STATE_KEY, JSON.stringify({ activeTab, activeSymbol, selectedDate }));
    } catch { /* ignore */ }
  }, [activeTab, activeSymbol, selectedDate]);

  // Global auto-refresh watcher: polls active deployed buildId & reloads safely when a new build lands
  useEffect(() => {
    let alive = true;
    const checkBuild = async () => {
      try {
        const res = await fetch(`${API}/api/deployments/active`);
        if (!res.ok) return;
        const j = await res.json().catch(() => null);
        const bid = j?.active?.buildId || null;
        if (!alive || !bid) return;
        if (!initialBuildIdRef.current) {
          initialBuildIdRef.current = bid;
        } else if (initialBuildIdRef.current !== bid) {
          setBuildUpdate((prev) => (prev?.buildId === bid ? prev : { buildId: bid, countdownSec: 5, cancelled: false }));
        }
      } catch { /* ignore transient offline */ }
    };
    checkBuild();
    const id = setInterval(checkBuild, 15_000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  const activeBuildId = buildUpdate?.buildId || null;
  const autoRefreshPaused = Boolean(buildUpdate?.cancelled);

  useEffect(() => {
    if (!activeBuildId || autoRefreshPaused) return undefined;
    const t = setInterval(() => {
      setBuildUpdate((prev) => {
        if (!prev || prev.cancelled) return prev;
        if (prev.countdownSec <= 1) {
          clearInterval(t);
          window.location.reload();
          return { ...prev, countdownSec: 0 };
        }
        return { ...prev, countdownSec: prev.countdownSec - 1 };
      });
    }, 1000);
    return () => clearInterval(t);
  }, [activeBuildId, autoRefreshPaused]);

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
      if (mktRes.success) setMarketStatus(mktRes.data);
    } catch {
      // ignore transient network errors
    }
  }

  async function fetchSlow() {
    try {
      const [fiiRes, mktRes] = await Promise.all([
        fetch(`${API}/api/fii-dii`).then((r) => r.json()),
        fetch(`${API}/api/market-status`).then((r) => r.json()),
      ]);
      applyFiiResponse(fiiRes);
      if (mktRes.success) setMarketStatus(mktRes.data);
    } catch {
      // ignore
    }
  }

  function applyFiiResponse(res) {
    if (!res?.success) return;
    setFiiDii({
      rows: Array.isArray(res.rows) ? res.rows : Array.isArray(res.data) ? res.data : [],
      bias: res.bias || null,
      totalNet: res.totalNet || 0,
      fiiNet: res.fiiNet ?? null,
      diiNet: res.diiNet ?? null,
      date: res.date || null,
      expectedDate: res.expectedDate || null,
      isToday: Boolean(res.isToday),
      source: res.source || null,
      sourcesOk: Array.isArray(res.sourcesOk) ? res.sourcesOk : [],
      syncedAtIst: res.syncedAtIst || null,
      mcDerivative: res.mcDerivative || null,
      participantOi: res.participantOi || null,
      partIsToday: Boolean(res.partIsToday),
    });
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
    if (res.gapOutlook !== undefined) setGapOutlook(res.gapOutlook);
    if (res.timingRadar !== undefined) setTimingRadar(res.timingRadar);
    if (res.groww !== undefined) setGroww(res.groww);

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
    const slowTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchSlow();
    }, 15_000);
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
        setTradeFeedback(action === "execute" ? "Triggered @ CMP" : "Cancelled");
      }
    } catch {
      setTradeFeedback("Error updating plan");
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
      setTradeFeedback("Invalid fill");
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
        setTradeFeedback(`@ ₹${res.activeTrade?.entry ?? raw}`);
        if (res.bestSignal) applyBestSignal(res.bestSignal);
        else fetchSignal();
      } else {
        setTradeFeedback(res.message || "Failed");
      }
    } catch {
      setTradeFeedback("Error");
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
        setTradeFeedback(`Closed ₹${(res.closedTrade || res.activeTrade)?.exitPrice ?? "--"}`);
        if (res.bestSignal) applyBestSignal(res.bestSignal);
        else fetchSignal();
      } else {
        setTradeFeedback(res.message || "Failed");
      }
    } catch {
      setTradeFeedback("Error");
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
        setTradeFeedback("Skipped");
      }
    } catch {
      setTradeFeedback("Error");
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

  async function triggerGapScan(opts = {}) {
    if (gapScanBusy) return;
    setGapScanBusy(true);
    try {
      const res = await fetch(`${API}/api/gap-outlook/scan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unlock: Boolean(opts?.unlock), lockNow: Boolean(opts?.lockNow) }),
      }).then((r) => r.json());
      if (res?.snapshot) setGapOutlook(res.snapshot);
      fetchSlow();
    } catch {
      // ignore
    } finally {
      setTimeout(() => setGapScanBusy(false), 1200);
    }
  }

  async function triggerFiiRefresh() {
    if (fiiBusy) return;
    setFiiBusy(true);
    try {
      const res = await fetch(`${API}/api/fii-dii/refresh`, { method: "POST" }).then((r) => r.json());
      applyFiiResponse(res);
    } catch {
      // ignore
    } finally {
      setTimeout(() => setFiiBusy(false), 800);
    }
  }

  async function triggerGrowwSync() {
    if (growwSyncBusy) return;
    setGrowwSyncBusy(true);
    try {
      const res = await fetch(`${API}/api/groww/sync`, { method: "POST" }).then((r) => r.json());
      if (res?.success) setGroww(res);
    } catch {
      // ignore
    } finally {
      setTimeout(() => setGrowwSyncBusy(false), 900);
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

    const ocTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (activeTab === "live") fetchOptionChain(symNow);
    }, 5000);
    const scanTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (activeTab === "live") {
        fetchScanner();
        fetchBacktest(symNow);
      }
    }, 6000);
    const learnTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchLearning();
    }, activeTab === "learning" ? 8000 : 15_000);
    return () => {
      es.close();
      clearInterval(ocTimer);
      clearInterval(scanTimer);
      clearInterval(learnTimer);
    };
  }, [activeSymbol, activeTab]);

  const capMkt = Array.isArray(marketStatus?.marketState)
    ? marketStatus.marketState.find((m) => m.market === "Capital Market")
    : null;
  const online = aiStatus?.routerOnline || learning.aiResearch?.router?.ok;
  const cdSec = aiStatus?.rateLimitSecondsLeft ?? learning.aiResearch?.telemetry?.rateLimitSecondsLeft ?? 0;
  const okCalls = aiStatus?.successfulChatCalls ?? learning.aiResearch?.telemetry?.successfulChatCalls ?? 0;
  const tok = aiStatus?.totalTokensUsed ?? learning.aiResearch?.telemetry?.totalTokensUsed ?? 0;
  const activeIdxObj = indices.find((x) => x.symbol === activeSymbol) || indices[0];
  const roiNow = learning.state?.bestRoiPct ?? 0;

  return (
    <div className="hud-bg" style={{ padding: "6px 12px 14px 12px" }}>
      <div style={{ width: "100%", margin: "0 auto" }}>
        {/* Futuristic Sticky Top HUD Bar */}
        <div
          className="hud-box"
          style={{
            position: "sticky",
            top: 6,
            zIndex: 50,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "8px 14px",
            marginBottom: 10,
            flexWrap: "wrap",
            gap: 10,
            fontFamily: "monospace",
            background: "rgba(9, 13, 26, 0.95)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div style={{ width: 11, height: 11, borderRadius: "50%", background: streamConnected ? "#00D68F" : "#FECA57", boxShadow: `0 0 12px ${streamConnected ? "#00D68F" : "#FECA57"}` }} className="led-pulse" />
            <span style={{ fontSize: "1.22rem", fontWeight: 900, letterSpacing: "0.04em", color: "#48DBFB" }}>
              {activeSymbol} · ₹{activeIdxObj?.last != null ? Number(activeIdxObj.last).toLocaleString("en-IN") : "--"}
            </span>
            <span style={{ fontSize: "0.94rem", padding: "3px 10px", borderRadius: 7, background: "rgba(255,255,255,0.07)", color: roiNow >= 0 ? "#00D68F" : "#FF6B6B", fontWeight: 900 }}>
              ROI {roiNow >= 0 ? `+${roiNow}%` : `${roiNow}%`}
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              onClick={() => setActiveTab("live")}
              style={{
                padding: "7px 16px",
                borderRadius: 8,
                border: activeTab === "live" ? "1px solid #48DBFB" : "1px solid rgba(255,255,255,0.14)",
                background: activeTab === "live" ? "linear-gradient(135deg, rgba(72,219,251,0.25), rgba(108,92,231,0.28))" : "rgba(6,9,19,0.75)",
                color: activeTab === "live" ? "#48DBFB" : "#cbd5e1",
                fontWeight: 900,
                fontSize: "0.9rem",
                cursor: "pointer",
                fontFamily: "monospace",
              }}
            >
              LIVE HUD
            </button>
            <button
              onClick={() => setActiveTab("learning")}
              style={{
                padding: "7px 16px",
                borderRadius: 8,
                border: activeTab === "learning" ? "1px solid #a29bfe" : "1px solid rgba(255,255,255,0.14)",
                background: activeTab === "learning" ? "linear-gradient(135deg, rgba(162,155,254,0.26), rgba(0,214,143,0.2))" : "rgba(6,9,19,0.75)",
                color: activeTab === "learning" ? "#a29bfe" : "#cbd5e1",
                fontWeight: 900,
                fontSize: "0.9rem",
                cursor: "pointer",
                fontFamily: "monospace",
              }}
            >
              AI HUB {learning.state?.isRunning ? "●" : ""}
            </button>
            <span style={{
              padding: "5px 11px",
              borderRadius: 999,
              fontSize: "0.84rem",
              fontWeight: 900,
              background: !online ? "rgba(255,107,107,0.16)" : cdSec > 0 ? "rgba(254,202,87,0.16)" : "rgba(0,214,143,0.16)",
              color: !online ? "#FF6B6B" : cdSec > 0 ? "#FECA57" : "#00D68F",
              border: `1px solid ${!online ? "rgba(255,107,107,0.4)" : cdSec > 0 ? "rgba(254,202,87,0.4)" : "rgba(0,214,143,0.4)"}`,
            }}>
              {!online
                ? `AI OFF (${learning.aiResearch?.router?.activeProvider || "3001"})`
                : cdSec > 0
                  ? `AI CD ${cdSec}s · ${tok.toLocaleString("en-IN")}T`
                  : `AI ${okCalls} · ${tok.toLocaleString("en-IN")}T`}
            </span>
            <span style={{
              padding: "5px 11px",
              borderRadius: 999,
              fontSize: "0.84rem",
              fontWeight: 900,
              background: capMkt?.marketStatus === "Open" ? "rgba(0,214,143,0.18)" : "rgba(254,202,87,0.18)",
              color: capMkt?.marketStatus === "Open" ? "#00D68F" : "#FECA57",
            }}>
              {capMkt?.marketStatus || "CLOSED"}
            </span>
            <span style={{ fontSize: "0.84rem", color: "#cbd5e1", fontWeight: 700 }}>{lastSync}</span>
          </div>
        </div>

        {buildUpdate && (
          <div style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            marginBottom: 10,
            padding: "8px 14px",
            borderRadius: 10,
            background: "rgba(19,78,74,0.34)",
            border: "1px solid rgba(45,212,191,0.65)",
            color: "#ecfdf5",
            fontFamily: "monospace",
            fontSize: "0.84rem",
          }}>
            <span>
              Latest AI Update Ready (<strong>{buildUpdate.buildId}</strong>) —{" "}
              {buildUpdate.cancelled
                ? "Auto-refresh paused"
                : `auto-refreshing in ${buildUpdate.countdownSec}s`}{" "}
              (active trade &amp; signal preserved)
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                onClick={() => window.location.reload()}
                style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #2dd4bf", background: "rgba(45,212,191,0.24)", color: "#5eead4", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
              >
                Refresh Now
              </button>
              {!buildUpdate.cancelled && (
                <button
                  type="button"
                  onClick={() => setBuildUpdate((p) => (p ? { ...p, cancelled: true } : p))}
                  style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.25)", background: "transparent", color: "#cbd5e1", fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        )}

        {activeTab === "learning" ? (
          <Suspense fallback={<div className="hub-surface" style={{ padding: 28, textAlign: "center", color: "#94a3b8" }}>Loading 3D AI Lab...</div>}>
            <LabHudView
              learning={learning}
              aiStatus={aiStatus}
              behaviorSummary={behaviorSummary}
              selectedDate={selectedDate}
              setSelectedDate={setSelectedDate}
              aiResearchBusy={aiResearchBusy}
              triggerVaultScan={triggerVaultScan}
              toggleVaultAuto={toggleVaultAuto}
              triggerAiResearch={triggerAiResearch}
            />
          </Suspense>
        ) : (
          <LiveHudView
            gapOutlook={gapOutlook}
            timingRadar={timingRadar}
            gapScanBusy={gapScanBusy}
            triggerGapScan={triggerGapScan}
            groww={groww}
            growwSyncBusy={growwSyncBusy}
            triggerGrowwSync={triggerGrowwSync}
            streamConnected={streamConnected}
            activeSymbol={activeSymbol}
            setActiveSymbol={setActiveSymbol}
            indices={indices}
            macro={macro}
            fiiDii={fiiDii}
            fiiBusy={fiiBusy}
            triggerFiiRefresh={triggerFiiRefresh}
            signal={signal}
            activeTrade={activeTrade}
            pendingPlan={pendingPlan}
            buyerRadar={buyerRadar}
            todayTrades={todayTrades}
            agentThought={agentThought}
            behaviorSummary={behaviorSummary}
            aiBrief={aiBrief}
            ocData={ocData}
            scanner={scanner}
            backtest={backtest}
            learning={learning}
            manualFill={manualFill}
            setManualFill={setManualFill}
            tradeBusy={tradeBusy}
            tradeFeedback={tradeFeedback}
            handlePlanAction={handlePlanAction}
            handleManualEnter={handleManualEnter}
            handleMissedTrade={handleMissedTrade}
            handleManualClose={handleManualClose}
            OptionFlowBar={OptionFlowBar}
          />
        )}
      </div>
    </div>
  );
}
