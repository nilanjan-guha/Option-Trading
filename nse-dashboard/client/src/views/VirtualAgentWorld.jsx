import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  EndToEndSignalPanel,
  GitSyncCard,
  GlobalMarketsPanel,
  OfficeChatFeed,
  PlaybookCompactPanel,
  TeamRosterPanel,
} from "../components/AiHubPanels.jsx";
import AgentStatusPanel from "../engineering/AgentStatusPanel.jsx";
import { ApprovalCenter, CodeDiffViewer } from "../engineering/CodeDiffViewer.jsx";
import TaskTimeline from "../engineering/TaskTimeline.jsx";
import { getApiBase, mintTaskSseUrl, mintWorkforceSseUrl, operatorFetch } from "../engineering/authClient.js";

const EngineeringStudioCanvas = lazy(() => import("../engineering/EngineeringStudioCanvas.jsx"));
import {
  DeploymentsPanel,
  IntelligenceTrackerPanel,
  LearningPanel,
  LossInvestigationsPanel,
  OfficeActivityBar,
  StrategyLabPanel,
  StrategyRegistryPanel,
  WorkflowContinuationBanner,
  WorkforceControlsBar,
} from "../engineering/WorkforceCommandPanels.jsx";

const HUB_STORAGE_KEY = "nse_ai_hub_state_v1";
function readPersistedHubState() {
  try {
    const raw = window.localStorage.getItem(HUB_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/**
 * Clean Unified AI Hub — 3D Autonomous Office, Hinglish Team Chat,
 * Live Log & Self-Fix Patches (SENTINEL ↔ SOLVER), End-to-End Global Signals,
 * Loss Lab & 20-Agent Roster.
 */
export default function VirtualAgentWorld({
  learning = null,
  aiStatus = null,
  aiResearchBusy = false,
  triggerVaultScan = null,
  toggleVaultAuto = null,
  triggerAiResearch = null,
}) {
  const feedBoxRef = useRef(null);
  const autoFollowRef = useRef(true);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const lastChatSigRef = useRef("");

  const initialBuildIdRef = useRef(null);
  const dismissedBuildIdRef = useRef(null);
  const [hubTab, setHubTab] = useState(() => readPersistedHubState().hubTab || "OFFICE"); // OFFICE | LOG_FIX | SIGNALS | STRATEGY_LAB | LOSS_LAB | TEAM
  const [snap, setSnap] = useState(null);
  const [overview, setOverview] = useState(null);
  const [workforce, setWorkforce] = useState(null);
  const [marketSnap, setMarketSnap] = useState(null);
  const [signalBundle, setSignalBundle] = useState(null);
  const [strategyCatalog, setStrategyCatalog] = useState(null);
  const [strategyIntel, setStrategyIntel] = useState(null);
  const [activeTask, setActiveTask] = useState(null);
  const [events, setEvents] = useState([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [newBuildAvailable, setNewBuildAvailable] = useState(false);
  const [autoRefreshSec, setAutoRefreshSec] = useState(null);

  const [reconnecting, setReconnecting] = useState(false);
  const [logFilter, setLogFilter] = useState(() => readPersistedHubState().logFilter || "ALL");
  const [feedFilter, setFeedFilter] = useState(() => readPersistedHubState().feedFilter || "ALL");
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scanBusy, setScanBusy] = useState(false);
  const [tradeBrief, setTradeBrief] = useState(null);
  const [briefBusy, setBriefBusy] = useState(false);
  const [severityReview, setSeverityReview] = useState(null);
  const [gitBusy, setGitBusy] = useState(false);
  const [patchBusyId, setPatchBusyId] = useState(null);
  const [evalBusy, setEvalBusy] = useState(false);
  const [wfNotice, setWfNotice] = useState(null);

  const loadTask = useCallback(async (taskId) => {
    if (!taskId) return;
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}`);
      const j = await res.json();
      if (j?.success && j.task) {
        setActiveTask(j.task);
        if (Array.isArray(j.events)) setEvents(j.events);
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(HUB_STORAGE_KEY, JSON.stringify({
        hubTab,
        logFilter,
        feedFilter,
        activeTaskId: activeTask?.taskId || null,
      }));
    } catch { /* ignore storage quota */ }
  }, [hubTab, logFilter, feedFilter, activeTask?.taskId]);

  const loadStrategyLab = useCallback(async () => {
    try {
      const [cRes, iRes] = await Promise.all([
        operatorFetch(`/api/strategies/catalog`),
        operatorFetch(`/api/strategies/intelligence?symbol=NIFTY`),
      ]);
      if (cRes.ok) {
        const cj = await cRes.json().catch(() => null);
        if (cj?.success) setStrategyCatalog(cj);
      }
      if (iRes.ok) {
        const ij = await iRes.json().catch(() => null);
        if (ij?.success) setStrategyIntel(ij.intelligence);
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    let alive = true;
    const pullAll = async () => {
      try {
        const [sRes, oRes, wRes] = await Promise.all([
          operatorFetch(`/api/sentinel/status?limit=120`),
          operatorFetch(`/api/engineering/overview`),
          operatorFetch(`/api/workforce/snapshot`),
        ]);
        if (!sRes.ok) throw new Error(`HTTP ${sRes.status}`);
        const [sJson, oJson, wJson] = await Promise.all([
          sRes.json(),
          oRes.json().catch(() => null),
          wRes.json().catch(() => null),
        ]);
        if (!alive) return;
        setReconnecting(false);
        if (sJson?.ok) setSnap(sJson);
        if (wJson?.success) {
          setWorkforce(wJson);
          const bid = wJson.buildInfo?.buildId || null;
          if (bid) {
            if (!initialBuildIdRef.current) initialBuildIdRef.current = bid;
            else if (initialBuildIdRef.current !== bid && dismissedBuildIdRef.current !== bid) setNewBuildAvailable(true);
          }
        }
        if (oJson?.success) {
          setOverview(oJson);
          setActiveTask((prev) => {
            if (prev?.taskId) return prev;
            const preferredId = readPersistedHubState().activeTaskId;
            const firstId = (preferredId && oJson.tasks?.some((t) => t.taskId === preferredId))
              ? preferredId
              : oJson.tasks?.[0]?.taskId;
            if (firstId) loadTask(firstId);
            return prev;
          });
        }
      } catch {
        if (alive) setReconnecting(true);
      }
    };
    pullAll();
    loadStrategyLab();
    const t = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      pullAll();
    }, 6000);
    const ts = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      loadStrategyLab();
    }, 24_000);

    const pullMarketAndSignals = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const reqOpts = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
          ? { signal: AbortSignal.timeout(12_000) }
          : undefined;
        const [mRes, sigRes] = await Promise.all([
          fetch(`${getApiBase()}/api/indices`, reqOpts),
          fetch(`${getApiBase()}/api/signals/end-to-end`, reqOpts),
        ]);
        if (mRes.ok) {
          const mJson = await mRes.json().catch(() => null);
          if (alive && mJson?.success) setMarketSnap(mJson);
        }
        if (sigRes.ok) {
          const sigJson = await sigRes.json().catch(() => null);
          if (alive && sigJson?.bestSignal) setSignalBundle(sigJson);
        }
      } catch { /* ignore */ }
    };
    pullMarketAndSignals();
    const tm = setInterval(pullMarketAndSignals, 15_000);

    return () => { alive = false; clearInterval(t); clearInterval(tm); clearInterval(ts); };
  }, [loadTask, loadStrategyLab]);

  useEffect(() => {
    if (!newBuildAvailable || workforce?.autopilot?.autoRefreshUiOnBuild === false) {
      return undefined;
    }
    let remaining = 6;
    const initTimer = setTimeout(() => setAutoRefreshSec(remaining), 0);
    const iv = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(iv);
        setAutoRefreshSec(0);
        return;
      }
      setAutoRefreshSec(remaining);
    }, 1000);
    return () => {
      clearTimeout(initTimer);
      clearInterval(iv);
    };
  }, [newBuildAvailable, workforce?.autopilot?.autoRefreshUiOnBuild]);

  useEffect(() => {
    const tid = activeTask?.taskId;
    if (!tid) return undefined;
    let closed = false;
    let es = null;
    let retryTimer = null;
    let attempts = 0;

    const connect = () => {
      if (closed) return;
      mintTaskSseUrl(tid)
        .then((sseUrl) => {
          if (closed) return;
          es = new EventSource(sseUrl);
          es.onopen = () => { attempts = 0; setSseConnected(true); };
          es.onerror = () => {
            setSseConnected(false);
            es?.close();
            if (!closed) {
              const delay = Math.min(15_000, 1200 * Math.pow(1.8, attempts++));
              retryTimer = setTimeout(connect, delay);
            }
          };
          es.addEventListener("task_event", (msg) => {
            try {
              const ev = JSON.parse(msg.data);
              setEvents((prev) => (prev.some((x) => x.id === ev.id) ? prev : [...prev, ev].slice(-120)));
              if (["STEP_COMPLETED", "PLAN_READY", "AWAITING_APPROVAL", "TASK_COMPLETED", "STEP_FAILED", "TASK_LANDED", "TASK_ROLLED_BACK", "TASK_PAUSED", "TASK_RESUMED", "TASK_WAITING_AI_QUOTA"].includes(ev.event)) {
                loadTask(tid);
              }
            } catch { /* ignore */ }
          });
        })
        .catch(() => {
          setSseConnected(false);
          if (!closed) {
            const delay = Math.min(15_000, 1500 * Math.pow(1.8, attempts++));
            retryTimer = setTimeout(connect, delay);
          }
        });
    };
    connect();
    return () => { closed = true; clearTimeout(retryTimer); es?.close(); setSseConnected(false); };
  }, [activeTask?.taskId, loadTask]);

  useEffect(() => {
    let closed = false;
    let es = null;
    let retryTimer = null;
    let flushTimer = null;
    let pendingEvs = [];
    let attempts = 0;

    const flushBatch = () => {
      flushTimer = null;
      if (!pendingEvs.length || closed) return;
      const batch = pendingEvs;
      pendingEvs = [];
      setWorkforce((prev) => {
        if (!prev) return prev;
        let nextEvs = Array.isArray(prev.recentEvents) ? prev.recentEvents : [];
        const latestByRole = new Map();
        let nextMessages = prev.messages || [];
        let msgChanged = false;

        for (const ev of batch) {
          if (!nextEvs.some((x) => x.id === ev.id)) {
            nextEvs = [ev, ...nextEvs];
          }
          if (ev.roleId) latestByRole.set(ev.roleId, ev);
          if (ev.event === "AGENT_MESSAGE" && ev.meta?.messageId && !nextMessages.some((m) => m.messageId === ev.meta.messageId)) {
            if (!msgChanged) { nextMessages = [...nextMessages]; msgChanged = true; }
            nextMessages.push({
              messageId: ev.meta.messageId,
              conversationId: ev.meta.conversationId,
              taskId: ev.taskId,
              senderRoleId: ev.roleId,
              recipientRoleId: ev.meta.recipientRoleId || "BROADCAST",
              messageType: ev.meta.messageType || "FINDING",
              content: String(ev?.message || "").replace(/^\[[^\]]+\]\s*[^:]+:\s*/, ""),
              evidenceRefs: ev.meta.evidenceRefs || [],
              providerUsed: ev.meta.providerUsed || null,
              ts: ev.ts,
            });
          }
        }

        const nextAgents = latestByRole.size
          ? (prev.agents || []).map((a) => {
              const ev = latestByRole.get(a.id);
              return ev
                ? { ...a, state: { ...a.state, status: ev.status || a.state?.status, lastAction: ev.message || a.state?.lastAction, updatedAt: ev.ts } }
                : a;
            })
          : prev.agents;
        return {
          ...prev,
          recentEvents: nextEvs.slice(0, 80),
          agents: nextAgents,
          messages: msgChanged ? nextMessages.slice(-70) : nextMessages,
        };
      });
    };

    const connect = () => {
      if (closed) return;
      mintWorkforceSseUrl()
        .then((sseUrl) => {
          if (closed) return;
          es = new EventSource(sseUrl);
          es.onopen = () => { attempts = 0; };
          es.onerror = () => {
            es?.close();
            if (!closed) {
              const delay = Math.min(15_000, 1500 * Math.pow(1.8, attempts++));
              retryTimer = setTimeout(connect, delay);
            }
          };
          es.addEventListener("workforce_event", (msg) => {
            try {
              const ev = JSON.parse(msg.data);
              pendingEvs.push(ev);
              if (!flushTimer) flushTimer = setTimeout(flushBatch, 250);
            } catch { /* ignore */ }
          });
        })
        .catch(() => {
          if (!closed) {
            const delay = Math.min(15_000, 1800 * Math.pow(1.8, attempts++));
            retryTimer = setTimeout(connect, delay);
          }
        });
    };
    connect();
    return () => { closed = true; clearTimeout(retryTimer); clearTimeout(flushTimer); es?.close(); };
  }, []);

  const opsMessages = snap?.dialogue?.messages || [];
  const teamMessages = workforce?.messages || [];
  const taskMessages = activeTask?.messages || [];

  const latestTeam = teamMessages.at(-1);
  const latestOps = opsMessages.at(-1);
  const latestTaskMsg = taskMessages.at(-1);
  const latestChatSignature = `${teamMessages.length}:${latestTeam?.messageId || ""}:${latestTeam?.ts || ""}|${opsMessages.length}:${latestOps?.id || ""}:${latestOps?.tsMs || ""}|${taskMessages.length}:${latestTaskMsg?.id || ""}`;

  const handleFeedScroll = () => {
    const el = feedBoxRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 75;
    autoFollowRef.current = nearBottom;
    if (nearBottom) {
      setUnreadCount(0);
      setShowScrollDown(false);
    } else if (opsMessages.length + teamMessages.length + taskMessages.length > 0) {
      setShowScrollDown(true);
    }
  };

  const scrollFeedToBottom = () => {
    const el = feedBoxRef.current;
    if (!el) return;
    autoFollowRef.current = true;
    setUnreadCount(0);
    el.scrollTop = el.scrollHeight;
    setShowScrollDown(false);
  };

  useEffect(() => {
    const el = feedBoxRef.current;
    if (!el) return undefined;
    const changed = latestChatSignature !== lastChatSigRef.current;
    lastChatSigRef.current = latestChatSignature;
    if (autoFollowRef.current) {
      const raf = requestAnimationFrame(() => {
        if (feedBoxRef.current) feedBoxRef.current.scrollTop = feedBoxRef.current.scrollHeight;
        setUnreadCount(0);
        setShowScrollDown(false);
      });
      return () => cancelAnimationFrame(raf);
    }
    if (changed) {
      const raf = requestAnimationFrame(() => {
        setUnreadCount((c) => c + 1);
        setShowScrollDown(true);
      });
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [latestChatSignature]);

  // Snap to bottom when switching back to OFFICE tab or changing chat filter
  useEffect(() => {
    if (hubTab !== "OFFICE") return undefined;
    autoFollowRef.current = true;
    const raf = requestAnimationFrame(() => {
      if (feedBoxRef.current) feedBoxRef.current.scrollTop = feedBoxRef.current.scrollHeight;
      setUnreadCount(0);
      setShowScrollDown(false);
    });
    return () => cancelAnimationFrame(raf);
  }, [hubTab, feedFilter]);

  const toggleAutoSafe = async () => {
    const next = !snap?.patches?.autoApplySafeEnabled;
    const res = await operatorFetch(`/api/sentinel/patch/auto-toggle`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      setSnap((prev) => prev ? { ...prev, patches: j.patches } : prev);
    }
  };

  const toggleAutoRestart = async () => {
    const next = !(snap?.lifecycle?.autoRestartEnabled !== false);
    const res = await operatorFetch(`/api/sentinel/lifecycle/auto-toggle`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    }
  };

  const triggerManualReboot = async () => {
    setReconnecting(true);
    await operatorFetch(`/api/sentinel/lifecycle/restart`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Manual reboot from AI Hub" }),
    }).catch(() => null);
  };

  const runHuddleNow = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/huddle/run`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ topic: "Live check-in: market, bugs, fixes & git sync" }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Huddle synced (${j?.messagesPosted || 0} msgs · ${j?.providerUsed || "live"})`);
    } finally {
      setBusy(false);
    }
  };

  const toggleHuddleLoop = async () => {
    const next = !(workforce?.huddle?.enabled !== false);
    const res = await operatorFetch(`/api/workforce/huddle/toggle`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
    }
  };

  const runNextAutonomousTurn = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/sentinel/dialogue/step`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
      if (j?.createdTask?.taskId) loadTask(j.createdTask.taskId);
    } finally {
      setBusy(false);
    }
  };

  const runFullGlobalSignalScan = async () => {
    setScanBusy(true);
    try {
      const res = await operatorFetch(`/api/signals/end-to-end/scan`, { method: "POST" });
      const j = await res.json();
      if (j?.bestSignal) setSignalBundle(j);
      setWfNotice(`Global scan complete (${j?.globalScan?.liveCount || 0} feeds)`);
    } finally {
      setScanBusy(false);
    }
  };

  const handleGenerateDeepBrief = async () => {
    setBriefBusy(true);
    try {
      const sym = signalBundle?.bestSignal?.symbol || "NIFTY";
      const res = await operatorFetch(`/api/signals/deep-brief`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: sym, force: false, useLlm: true }),
      });
      const j = await res.json().catch(() => null);
      if (j?.brief?.ok) {
        setTradeBrief(j.brief);
        setWfNotice(`AI Deep Brief ready (${j.brief.symbol} · ${j.brief.providerUsed || "rule"})`);
      } else {
        setWfNotice(j?.brief?.error || "Brief unavailable right now");
      }
    } finally {
      setBriefBusy(false);
    }
  };

  const handleRunWeakBucketRehab = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/rehab-weak-buckets`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
      const j = await res.json().catch(() => null);
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(j?.report ? `Weak-bucket rehab: ${j.report.candidatesFound}/${j.report.bucketCount} candidate(s)` : "Rehab check done");
    } finally { setBusy(false); }
  };

  const handleGenerateEodReport = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/eod-report`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ broadcast: true }) });
      const j = await res.json().catch(() => null);
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(j?.report?.dateIst ? `EOD Report generated (${j.report.dateIst})` : "EOD Report ready");
    } finally { setBusy(false); }
  };

  const handleTestAlert = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/alerts/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
      const j = await res.json().catch(() => null);
      setWfNotice(`Alert test: ${j?.status || "DONE"}`);
    } finally { setBusy(false); }
  };

  const handleConsolidateBrain = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/brain/consolidate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ minEpisodes: 1 }) });
      const j = await res.json().catch(() => null);
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(j?.skipped ? j.reason : `Brain replayed ${j?.episodesReplayed || 0} episode(s)`);
    } finally { setBusy(false); }
  };

  const handleSyncGsdState = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/gsd-state/sync`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
      const j = await res.json().catch(() => null);
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(j?.ok ? "GSD STATE/CONTEXT/continue-here synced" : "GSD sync failed");
    } finally { setBusy(false); }
  };

  const handleRunSeverityReview = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/severity-review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
      const j = await res.json().catch(() => null);
      if (j?.review) {
        setSeverityReview(j.review);
        setWfNotice(`Severity Review: ${j.review.summary}`);
      }
    } finally { setBusy(false); }
  };

  const handleFetchGit = async () => {
    setGitBusy(true);
    try {
      const res = await operatorFetch(`/api/git/fetch`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(j?.fetch?.summary || "Git fetch done");
    } finally {
      setGitBusy(false);
    }
  };

  const approveTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/approve`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally { setBusy(false); }
  };

  const rollbackTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/rollback`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally { setBusy(false); }
  };

  const cancelTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally { setBusy(false); }
  };

  const pauseTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/pause`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally { setBusy(false); }
  };

  const resumeTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/resume`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally { setBusy(false); }
  };

  const retryTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/retry`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally { setBusy(false); }
  };

  const applyPatch = async (patchId) => {
    setPatchBusyId(patchId);
    try {
      const existingPatch = (snap?.patches?.patches || []).find((p) => p.id === patchId);
      let approvalId = existingPatch?.approvalId || null;
      if (approvalId) {
        await operatorFetch(`/api/agent/approvals/resolve`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approvalId, approve: true }),
        });
      }
      let res = await operatorFetch(`/api/sentinel/patch/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patchId, ...(approvalId ? { approvalId } : {}) }),
      });
      let j = await res.json().catch(() => null);
      if (!j?.ok && j?.needsApproval && j?.patch?.approvalId) {
        approvalId = j.patch.approvalId;
        await operatorFetch(`/api/agent/approvals/resolve`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approvalId, approve: true }),
        });
        res = await operatorFetch(`/api/sentinel/patch/apply`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patchId, approvalId }),
        });
        j = await res.json().catch(() => null);
      }
      if (j?.restartOut?.restarting) setReconnecting(true);
      if (j?.snapshot) setSnap(j.snapshot);
    } finally { setPatchBusyId(null); }
  };

  const rollbackPatch = async (patchId) => {
    setPatchBusyId(patchId);
    try {
      const reqRes = await operatorFetch(`/api/sentinel/patch/rollback-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patchId }),
      });
      const reqJson = await reqRes.json().catch(() => null);
      const approvalId = reqJson?.approvalId || null;
      if (!reqRes.ok || !approvalId) {
        return;
      }
      const resv = await operatorFetch(`/api/agent/approvals/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvalId, approve: true }),
      });
      if (!resv.ok) return;
      const res = await operatorFetch(`/api/sentinel/patch/rollback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patchId, approvalId }),
      });
      const j = await res.json().catch(() => null);
      if (j?.snapshot) setSnap(j.snapshot);
    } finally { setPatchBusyId(null); }
  };

  const runEvalNow = async () => {
    setEvalBusy(true);
    try {
      const res = await operatorFetch(`/api/agent/eval/run`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    } finally { setEvalBusy(false); }
  };

  const dispatchWorkforce = async (workflow) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/dispatch`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workflow }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Queued ${j?.jobs?.length || 0} jobs (${workflow})`);
    } finally { setBusy(false); }
  };

  const preparePr = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/prepare-pr`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pushRemote: false }),
      });
      const j = await res.json();
      setWfNotice(j?.ok ? `Branch commit ${j.commitSha} ready (${j.branchName})` : `PR prep: ${j?.error || "failed"}`);
    } finally { setBusy(false); }
  };

  const assignRoleJob = async (roleId, title) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/jobs`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ roleId, title }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Assigned ${j?.job?.jobId || "job"} -> ${roleId}`);
    } finally { setBusy(false); }
  };

  const controlJob = async (jobId, action) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/jobs/${encodeURIComponent(jobId)}/${action}`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      if (j?.error) setWfNotice(j.error);
    } finally { setBusy(false); }
  };

  const handleGlobalWorkforceAction = async (action) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/controls/${action}`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Workforce: ${action.toUpperCase()}`);
    } finally { setBusy(false); }
  };

  const handleToggleDepartment = async (dept, action) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/departments/${encodeURIComponent(dept)}/${action}`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`${dept} -> ${action.toUpperCase()}`);
    } finally { setBusy(false); }
  };

  const handleControlRole = async (roleId, action) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/roles/${encodeURIComponent(roleId)}/${action}`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`${roleId} -> ${action.toUpperCase()}`);
    } finally { setBusy(false); }
  };

  const handleRollbackDeployment = async (deploymentId, taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/deployments/${encodeURIComponent(deploymentId)}/rollback`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taskId }),
      });
      const j = await res.json();
      setWfNotice(j?.ok ? `Rolled back ${deploymentId}` : `Rollback error: ${j?.error || "failed"}`);
    } finally { setBusy(false); }
  };

  const handleDispatchMeeting = async (meetingType) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/meetings/dispatch`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingType }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Started ${meetingType} (${j?.jobs?.length || 0} jobs)`);
    } finally { setBusy(false); }
  };

  const handleRunLearningCycle = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/learning/cycle`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Learning cycle: +${j?.stats?.newlyProposed || 0} proposed`);
    } finally { setBusy(false); }
  };

  const handleLessonReview = async (lessonId, action) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/lessons/${encodeURIComponent(lessonId)}/${action}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reviewerRoleId: "INDEPENDENT_VALIDATOR" }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
    } finally { setBusy(false); }
  };

  const sent = snap?.sentinel || {};
  const rag = snap?.rag || {};
  const dlg = snap?.dialogue || { enabled: true, phase: "STANDBY", nextStepInSec: 0 };
  const patchSnap = snap?.patches || { patches: [] };
  const memList = Array.isArray(snap?.memory) ? snap.memory : [];
  const evalRep = snap?.evalReport || null;
  const tasksList = overview?.tasks || [];
  const agents = workforce?.agents || [];

  const filteredEvents = (sent.recentEvents || []).filter((ev) => {
    if (logFilter === "ALL") return true;
    if (logFilter === "ERR") return !ev.ok || ev.status === "WARN" || ev.status === "STUCK" || ev.category === "ERROR";
    if (logFilter === "SEARCH") return ev.category === "SEARCH" || ev.category === "NEWS" || ev.category === "GAP";
    return ev.category === logFilter;
  });

  const bestSig = signalBundle?.bestSignal || null;
  const gScore = signalBundle?.globalScan?.globalScore;

  const handleContinueAll = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workflow/continue-all`, { method: "POST" });
      const j = await res.json();
      setWfNotice(`Resumed ${j?.resumedTasks?.length || 0} task(s), ${j?.resumedJobs?.length || 0} job(s)`);
    } finally { setBusy(false); }
  };

  const handleStrategyBacktest = async (strategyId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/strategies/${encodeURIComponent(strategyId)}/backtest`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ symbol: "NIFTY", useVault: true, walkForward: true }),
      });
      const j = await res.json();
      setWfNotice(j?.success ? `${strategyId} BT: PF=${j.result?.metrics?.profitFactor ?? "--"} Net=₹${j.result?.metrics?.netPnl ?? 0}` : `${strategyId}: ${j?.result?.status || j?.error || "unavailable"}`);
      await loadStrategyLab();
    } finally { setBusy(false); }
  };

  const handleStrategyImprove = async (strategyId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/strategies/${encodeURIComponent(strategyId)}/improve`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ symbol: "NIFTY" }),
      });
      const j = await res.json();
      setWfNotice(j?.success ? `${strategyId} v${j.candidateVersion}: ${j.approved ? "APPROVED" : "REJECTED"} by ${j.reviewerRoleId}` : `${strategyId}: ${j?.error || "unavailable"}`);
      await loadStrategyLab();
    } finally { setBusy(false); }
  };

  const handleToggleStrategy = async (strategyId, enabled) => {
    setBusy(true);
    try {
      await operatorFetch(`/api/strategies/${encodeURIComponent(strategyId)}/toggle`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }),
      });
      await loadStrategyLab();
    } finally { setBusy(false); }
  };

  const handleRollbackStrategy = async (strategyId) => {
    setBusy(true);
    try {
      await operatorFetch(`/api/strategies/${encodeURIComponent(strategyId)}/rollback`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetVersion: "1.0.0" }),
      });
      setWfNotice(`${strategyId} rolled back to v1.0.0`);
      await loadStrategyLab();
    } finally { setBusy(false); }
  };

  const handleUpgradeOfficeStudio = async () => {
    setBusy(true);
    try {
      const artist = (workforce?.agents || []).find((a) => a.specialty === "STUDIO_3D_ARTIST");
      const res = await operatorFetch(`/api/workforce/office-studio/evolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actorRoleId: artist?.id || "FRONTEND_DEVELOPER", cycleTheme: true }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(j?.ok ? `3D Office upgraded -> Lv.${j.state?.upgradeLevel} (${j.state?.theme})` : (j?.error || "Upgrade failed"));
    } finally { setBusy(false); }
  };

  const handleCycleStudioTheme = async () => {
    setBusy(true);
    try {
      const themes = ["CORPORATE_DAYLIGHT", "WARM_ARCHITECTURAL", "SUNSET_TRADING_FLOOR", "SLATE_EXECUTIVE"];
      const cur = workforce?.officeStudio?.theme || themes[0];
      const next = themes[(themes.indexOf(cur) + 1) % themes.length];
      const res = await operatorFetch(`/api/workforce/office-studio/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: next }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Theme: ${next}`);
    } finally { setBusy(false); }
  };

  const handleHireSpecialist = async (specialty) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/agents/hire`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ specialty, hiredByRoleId: "CHIEF_ORCHESTRATOR" }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(j?.ok ? `Hired ${j.agent?.name} (${j.agent?.title})` : (j?.error || "Hire failed"));
    } finally { setBusy(false); }
  };

  const handleToggleAutopilot = async () => {
    setBusy(true);
    try {
      const next = !(workforce?.autopilot?.enabled !== false);
      const res = await operatorFetch(`/api/workforce/autopilot/toggle`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(next ? "Autopilot ON (hands-free)" : "Autopilot OFF");
    } finally { setBusy(false); }
  };

  const handleRunAutopilotNow = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/autopilot/tick`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(j?.autopilot?.lastSummary || "Autopilot tick complete");
    } finally { setBusy(false); }
  };

  const handleRetireAgent = async (roleId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/agents/${encodeURIComponent(roleId)}/retire`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actorRoleId: "CHIEF_ORCHESTRATOR" }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(j?.ok ? `Retired ${roleId}` : (j?.error || "Retire failed"));
    } finally { setBusy(false); }
  };

  const TABS = [
    { id: "OFFICE", label: "3D Office & Chat", badge: `${agents.length || 20}` },
    { id: "LOG_FIX", label: "Live Log & Self-Fix", badge: `${rag.openCount ?? 0}/${rag.fixedCount ?? 0}` },
    { id: "SIGNALS", label: "Signals & Global", badge: bestSig?.action || "WAIT" },
    { id: "STRATEGY_LAB", label: "54-Strategy Lab", badge: `${strategyCatalog?.total || 54}` },
    { id: "LOSS_LAB", label: "Loss Lab & Learning", badge: `${(workforce?.lossInvestigations || []).length}` },
    { id: "TEAM", label: "Team & System", badge: `${(workforce?.jobs || []).length}Q` },
  ];

  return (
    <div className="hub-shell">
      {/* Compact Executive Header + Controls */}
      <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <AgentStatusPanel
          snap={snap}
          overview={overview}
          activeTask={activeTask}
          sseConnected={sseConnected}
          reconnecting={reconnecting}
          paused={paused}
          setPaused={setPaused}
          onToggleAutoSafe={toggleAutoSafe}
          onToggleAutoRestart={toggleAutoRestart}
          onReboot={triggerManualReboot}
          onPauseTask={pauseTask}
          onResumeTask={resumeTask}
          onRetryTask={retryTask}
          onCancelTask={cancelTask}
        />

        {/* Highlight Summary Strip + One-Click Actions */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "7px 10px", borderRadius: 10, background: "rgba(2,6,23,0.68)", border: "1px solid rgba(56,189,248,0.18)" }}>
          <div style={{ display: "flex", gap: 7, flexWrap: "wrap", alignItems: "center" }}>
            <span className="hub-pill hub-num" style={{ background: bestSig?.action?.startsWith("BUY") ? "rgba(0,214,143,0.18)" : "rgba(254,202,87,0.16)", color: bestSig?.action?.startsWith("BUY") ? "#34d399" : "#fde68a" }}>
              SIGNAL: {bestSig ? `${bestSig.symbol} ${bestSig.action} (${bestSig.conviction}%)` : "SCANNING"}
            </span>
            <span className="hub-pill hub-num" style={{ background: gScore > 15 ? "rgba(0,214,143,0.14)" : gScore < -15 ? "rgba(251,113,133,0.14)" : "rgba(148,163,184,0.16)", color: gScore > 15 ? "#34d399" : gScore < -15 ? "#fda4af" : "#cbd5e1" }}>
              GLOBAL: {signalBundle?.globalScan?.regime || "MIXED"}{gScore != null ? ` ${gScore >= 0 ? "+" : ""}${gScore}` : ""}
            </span>
            {workforce?.intelligenceTracker?.scorecard && (
              <span className="hub-pill hub-num" style={{ background: "rgba(56,189,248,0.14)", color: "#7dd3fc" }}>
                TRACKER: {workforce.intelligenceTracker.scorecard.mistakeGuardsActive}G · {workforce.intelligenceTracker.scorecard.researchDistilled}R · {workforce.intelligenceTracker.scorecard.strategiesImproved}S
              </span>
            )}
            {workforce?.gitSync?.ok && (
              <span className="hub-pill hub-num" style={{ background: "rgba(167,139,250,0.14)", color: "#ddd6fe" }}>
                GIT: {workforce.gitSync.branch} ({workforce.gitSync.head})
              </span>
            )}
            {wfNotice && <span style={{ fontSize: "0.73rem", color: "#7dd3fc" }}>{wfNotice}</span>}
          </div>

          <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
            <button type="button" className="hub-btn hub-btn-primary" disabled={busy} onClick={runHuddleNow}>Team Huddle</button>
            <button type="button" className="hub-btn" disabled={busy} onClick={handleToggleAutopilot} style={{ color: workforce?.autopilot?.enabled !== false ? "#34d399" : "#fb7185" }}>
              Autopilot: {workforce?.autopilot?.enabled !== false ? "ON" : "OFF"}
            </button>
            <button type="button" className="hub-btn" disabled={busy} onClick={handleRunAutopilotNow}>Run Autopilot</button>
            <button type="button" className="hub-btn" disabled={scanBusy} onClick={runFullGlobalSignalScan}>{scanBusy ? "Scanning..." : "Global Scan"}</button>
            <button type="button" className="hub-btn" disabled={busy} onClick={() => dispatchWorkforce("MARKET_INTELLIGENCE")}>Market Intel</button>
            <button type="button" className="hub-btn" disabled={busy} onClick={() => dispatchWorkforce("STRATEGY_DISCOVERY")}>Strategy Cycle</button>
            <button type="button" className="hub-btn" disabled={busy} onClick={() => dispatchWorkforce("PLATFORM_HEALTH")}>Health Audit</button>
            <button type="button" className="hub-btn" disabled={gitBusy} onClick={handleFetchGit}>{gitBusy ? "Fetching..." : "Fetch Git"}</button>
          </div>
        </div>

        <WorkflowContinuationBanner
          continuation={workforce?.continuation}
          autopilotEnabled={workforce?.autopilot?.enabled !== false}
          newBuildAvailable={newBuildAvailable}
          autoRefreshSec={autoRefreshSec}
          ragStats={workforce?.ragStats}
          charter={workforce?.charter}
          busy={busy}
          onContinueAll={handleContinueAll}
          onRefreshPage={() => window.location.reload()}
          onCancelAutoRefresh={() => {
            dismissedBuildIdRef.current = workforce?.buildInfo?.buildId || initialBuildIdRef.current || "__dismissed__";
            setAutoRefreshSec(null);
            setNewBuildAvailable(false);
          }}
        />

        {/* Clean Accessible Tab Navigation */}
        <div role="tablist" aria-label="AI Hub sections" className="hub-tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={hubTab === t.id}
              className="hub-tab"
              onClick={() => setHubTab(t.id)}
            >
              <span>{t.label}</span>
              <span className="hub-pill hub-num" style={{ padding: "1px 6px", fontSize: "0.65rem", background: hubTab === t.id ? "rgba(56,189,248,0.2)" : "rgba(255,255,255,0.06)", color: hubTab === t.id ? "#7dd3fc" : "#94a3b8" }}>
                {t.badge}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: 3D Office & Live Hinglish Chat */}
      {hubTab === "OFFICE" && (
        <div role="tabpanel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <WorkforceControlsBar
            controls={workforce?.controls}
            busy={busy}
            onGlobalAction={handleGlobalWorkforceAction}
            onToggleDept={handleToggleDepartment}
          />
          <OfficeActivityBar
            counts={workforce?.activityCounts}
            busy={busy}
            onDispatchMeeting={handleDispatchMeeting}
          />

          <div className="hub-office-split">
            <div style={{ minWidth: 0 }}>
              <Suspense fallback={<div className="hub-surface" style={{ padding: 28, textAlign: "center", color: "#94a3b8" }}>Loading 3D Office Studio...</div>}>
                <EngineeringStudioCanvas
                  task={activeTask}
                  repoStats={overview?.repoIndex}
                  marketSnap={marketSnap}
                  learning={learning}
                  workforce={workforce}
                  signalBundle={signalBundle}
                  strategyCatalogSummary={strategyCatalog}
                  onAssignRoleJob={assignRoleJob}
                  onControlRole={handleControlRole}
                  onUpgradeStudio={handleUpgradeOfficeStudio}
                  onCycleStudioTheme={handleCycleStudioTheme}
                  onHireAgent={handleHireSpecialist}
                  onRetireAgent={handleRetireAgent}
                  paused={paused}
                />
              </Suspense>
            </div>

            <OfficeChatFeed
              teamMessages={teamMessages}
              opsMessages={opsMessages}
              taskMessages={taskMessages}
              agents={agents}
              huddle={workforce?.huddle}
              dialogue={dlg}
              feedFilter={feedFilter}
              setFeedFilter={setFeedFilter}
              onRunHuddle={runHuddleNow}
              onToggleHuddle={toggleHuddleLoop}
              onNextOpsTurn={runNextAutonomousTurn}
              onApplyPatch={applyPatch}
              busy={busy}
              patchBusyId={patchBusyId}
              feedRef={feedBoxRef}
              onScroll={handleFeedScroll}
              showScrollDown={showScrollDown}
              unreadCount={unreadCount}
              onScrollBottom={scrollFeedToBottom}
            />
          </div>
        </div>
      )}

      {/* TAB 2: Live Log, Issues Fixed, Self-Patches, Worktree Diff & Git Sync */}
      {hubTab === "LOG_FIX" && (
        <div role="tabpanel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="hub-split">
            <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                <strong style={{ fontSize: "0.94rem", color: "#f8fafc" }}>Live System Log ({filteredEvents.length})</strong>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {["ALL", "ERR", "API", "SCAN", "SEARCH", "PATCH", "GIT", "RESTART"].map((f) => (
                    <button key={f} type="button" className="hub-btn" onClick={() => setLogFilter(f)} style={{ padding: "2px 7px", fontSize: "0.66rem", borderColor: logFilter === f ? "#00D68F" : undefined, color: logFilter === f ? "#34d399" : "#94a3b8" }}>
                      {f}
                    </button>
                  ))}
                </div>
              </div>
              <div className="hub-scroll hub-num" style={{ maxHeight: 330, fontSize: "0.73rem", display: "flex", flexDirection: "column", gap: 4 }}>
                {filteredEvents.length ? filteredEvents.map((ev) => (
                  <div key={ev.id} style={{ padding: "5px 7px", borderRadius: 6, background: "rgba(15,23,42,0.58)", color: !ev.ok ? "#fca5a5" : ev.status === "WARN" ? "#fde68a" : "#cbd5e1", lineHeight: 1.4 }}>
                    <span style={{ color: "#64748b" }}>[{ev.tsIst}]</span>{" "}
                    <strong style={{ color: !ev.ok ? "#fb7185" : ev.category === "GIT" ? "#c4b5fd" : ev.category === "PATCH" ? "#38bdf8" : "#34d399" }}>{ev.source}</strong>{" "}
                    <span style={{ fontWeight: 800 }}>{ev.status}</span>{ev.ms != null ? ` ${ev.ms}ms` : ""} · {ev.message}
                  </div>
                )) : (
                  <div style={{ color: "#64748b", textAlign: "center", padding: 32 }}>Waiting for {logFilter} telemetry...</div>
                )}
              </div>
            </div>

            <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <strong style={{ fontSize: "0.94rem", color: "#f8fafc" }}>Issues Open ({rag.openCount ?? 0}) &amp; Fixed ({rag.fixedCount ?? 0})</strong>
              <div className="hub-scroll" style={{ maxHeight: 330, display: "flex", flexDirection: "column", gap: 7 }}>
                {(rag.openIssues || []).map((iss) => (
                  <div key={iss.id} style={{ background: "rgba(255,107,107,0.08)", border: "1px solid rgba(255,107,107,0.35)", borderRadius: 8, padding: "8px 10px", fontSize: "0.76rem" }}>
                    <strong style={{ color: "#fb7185" }}>{iss.status} · {iss.source} (x{iss.count})</strong>
                    <div style={{ color: "#f8fafc", marginTop: 2 }}>{iss.message}</div>
                    {iss.rootCause && <div style={{ color: "#fde68a", marginTop: 2 }}>↳ {iss.rootCause}</div>}
                  </div>
                ))}
                {(rag.fixedIssues || []).slice(0, 10).map((iss) => (
                  <div key={iss.id} style={{ background: "rgba(0,214,143,0.07)", border: "1px solid rgba(0,214,143,0.28)", borderRadius: 8, padding: "8px 10px", fontSize: "0.76rem" }}>
                    <strong style={{ color: "#34d399" }}>FIXED · {iss.source} (x{iss.count})</strong>
                    <div style={{ color: "#cbd5e1", marginTop: 2 }}>{iss.message}</div>
                    <div style={{ color: "#6ee7b7", marginTop: 2 }}>{iss.recoveryProof}</div>
                  </div>
                ))}
                {!(rag.openIssues || []).length && !(rag.fixedIssues || []).length && (
                  <div style={{ color: "#64748b", textAlign: "center", padding: 32 }}>Zero open runtime errors — system healthy!</div>
                )}
              </div>
            </div>
          </div>

          <div className="hub-split">
            <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <strong style={{ fontSize: "0.94rem", color: "#f8fafc" }}>Autonomous Self-Patches ({patchSnap.total || 0})</strong>
              <div className="hub-scroll" style={{ maxHeight: 340, display: "flex", flexDirection: "column", gap: 8 }}>
                {(patchSnap.patches || []).map((p) => {
                  const pCol = p.status === "APPLIED_VERIFIED" ? "#34d399" : p.status === "ROLLED_BACK" || p.status === "REJECTED" ? "#fb7185" : "#fde047";
                  return (
                    <div key={p.id} style={{ background: "rgba(15,23,42,0.7)", border: `1px solid ${pCol}44`, borderRadius: 9, padding: "9px 11px", fontSize: "0.76rem" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <strong style={{ color: pCol }}>{p.status} · {p.targetFile} [{p.riskLevel}]</strong>
                        <div style={{ display: "flex", gap: 4 }}>
                          {(p.status === "PROPOSED" || p.status === "NEEDS_APPROVAL") && (
                            <button type="button" className="hub-btn hub-btn-primary" disabled={patchBusyId === p.id} onClick={() => applyPatch(p.id)} style={{ padding: "2px 8px", fontSize: "0.68rem" }}>Apply</button>
                          )}
                          {p.status === "APPLIED_VERIFIED" && p.backupFile && (
                            <button type="button" className="hub-btn" disabled={patchBusyId === p.id} onClick={() => rollbackPatch(p.id)} style={{ padding: "2px 8px", fontSize: "0.68rem", color: "#fb7185" }}>Undo</button>
                          )}
                        </div>
                      </div>
                      <div style={{ color: "#e2e8f0", marginTop: 3 }}>{p.explanation}</div>
                      {p.verifyResult && <div className="hub-num" style={{ color: "#94a3b8", marginTop: 2, fontSize: "0.7rem" }}>{p.verifyResult}</div>}
                    </div>
                  );
                })}
                {!(patchSnap.patches || []).length && (
                  <div style={{ color: "#64748b", textAlign: "center", padding: 32 }}>No direct patches staged yet.</div>
                )}
              </div>
            </div>

            <GitSyncCard gitSync={workforce?.gitSync} onFetchGit={handleFetchGit} busy={gitBusy} />
          </div>

          <div className="hub-split hud-deferred-panel">
            <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                <strong style={{ fontSize: "0.94rem", color: "#f8fafc" }}>Isolated Worktree Tasks &amp; Diff ({tasksList.length})</strong>
                {activeTask?.worktreePath && activeTask?.edits?.length > 0 && (
                  <button type="button" className="hub-btn" disabled={busy} onClick={() => preparePr(activeTask.taskId)} style={{ color: "#fde047" }}>
                    Prepare Feature PR
                  </button>
                )}
              </div>
              {tasksList.length > 0 && (
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                  {tasksList.slice(0, 8).map((t) => (
                    <button key={t.taskId} type="button" className="hub-btn" onClick={() => loadTask(t.taskId)} style={{ padding: "3px 8px", fontSize: "0.69rem", borderColor: activeTask?.taskId === t.taskId ? "#38bdf8" : undefined, color: activeTask?.taskId === t.taskId ? "#7dd3fc" : "#94a3b8" }}>
                      {t.taskId} · {t.status}
                    </button>
                  ))}
                </div>
              )}
              <div className="hub-scroll" style={{ maxHeight: 330, display: "flex", flexDirection: "column", gap: 8 }}>
                <TaskTimeline task={activeTask} events={events} />
                <CodeDiffViewer task={activeTask} />
                <ApprovalCenter task={activeTask} busy={busy} onApprove={approveTask} onRollback={rollbackTask} />
              </div>
            </div>

            <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              <strong style={{ fontSize: "0.94rem", color: "#f8fafc" }}>Deploy Pipeline &amp; Live Build History</strong>
              <div className="hub-scroll" style={{ maxHeight: 360 }}>
                <DeploymentsPanel activeBuild={workforce?.buildInfo} deployments={workforce?.deployments || []} onRollback={handleRollbackDeployment} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: End-to-End Signals & Global Markets + Playbook */}
      {hubTab === "SIGNALS" && (
        <div role="tabpanel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <EndToEndSignalPanel
            signalBundle={signalBundle}
            onScanNow={runFullGlobalSignalScan}
            busy={scanBusy}
            tradeBrief={tradeBrief}
            briefBusy={briefBusy}
            onGenerateBrief={handleGenerateDeepBrief}
          />
          <GlobalMarketsPanel globalScan={signalBundle?.globalScan} />
          <PlaybookCompactPanel
            learning={learning}
            aiStatus={aiStatus}
            aiResearchBusy={aiResearchBusy}
            triggerAiResearch={triggerAiResearch}
            triggerVaultScan={triggerVaultScan}
            toggleVaultAuto={toggleVaultAuto}
          />
        </div>
      )}

      {/* TAB: 54-Strategy Laboratory & Market Regime Intelligence */}
      {hubTab === "STRATEGY_LAB" && (
        <div role="tabpanel" className="hub-surface">
          <StrategyLabPanel
            catalog={strategyCatalog}
            intelligence={strategyIntel}
            busy={busy}
            onRunBacktest={handleStrategyBacktest}
            onAiImprove={handleStrategyImprove}
            onToggleStrategy={handleToggleStrategy}
            onRollback={handleRollbackStrategy}
            onRefreshIntelligence={loadStrategyLab}
          />
        </div>
      )}

      {/* TAB 4: Loss Post-Mortems, Peer-Reviewed Learning & Strategy Registry */}
      {hubTab === "LOSS_LAB" && (
        <div role="tabpanel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <IntelligenceTrackerPanel
            tracker={workforce?.intelligenceTracker}
            cognitiveBrain={workforce?.cognitiveBrain}
            skillsRegistry={workforce?.skillsRegistry}
            gsdState={workforce?.gsdState}
            severityReview={severityReview}
            shadowTrading={workforce?.shadowTrading}
            eodReport={workforce?.eodReport}
            weakBucketRehab={workforce?.weakBucketRehab}
            alertStatus={workforce?.alertStatus}
            busy={busy}
            onConsolidateBrain={handleConsolidateBrain}
            onSyncGsdState={handleSyncGsdState}
            onRunSeverityReview={handleRunSeverityReview}
            onRunWeakBucketRehab={handleRunWeakBucketRehab}
            onGenerateEodReport={handleGenerateEodReport}
            onTestAlert={handleTestAlert}
          />
          <div className="hub-split">
            <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              <strong style={{ fontSize: "0.94rem", color: "#f8fafc" }}>Trade Loss Post-Mortems ({(workforce?.lossInvestigations || []).length})</strong>
              <div className="hub-scroll" style={{ maxHeight: 440 }}>
                <LossInvestigationsPanel investigations={workforce?.lossInvestigations || []} />
              </div>
            </div>
            <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              <strong style={{ fontSize: "0.94rem", color: "#f8fafc" }}>Peer-Reviewed Lessons &amp; Memory</strong>
              <div className="hub-scroll" style={{ maxHeight: 440 }}>
                <LearningPanel
                  learning={workforce?.learning}
                  busy={busy}
                  onRunCycle={handleRunLearningCycle}
                  onVerifyLesson={(id) => handleLessonReview(id, "verify")}
                  onRejectLesson={(id) => handleLessonReview(id, "reject")}
                />
              </div>
            </div>
          </div>

          <div className="hub-surface hud-deferred-panel" style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            <strong style={{ fontSize: "0.94rem", color: "#f8fafc" }}>Full Strategy Registry ({workforce?.strategyRegistry?.totalStrategies || 0})</strong>
            <div className="hub-scroll" style={{ maxHeight: 380 }}>
              <StrategyRegistryPanel registry={workforce?.strategyRegistry} />
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: 20-Agent Roster, Job Queue, AI Providers & Eval Suite */}
      {hubTab === "TEAM" && (
        <div role="tabpanel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <TeamRosterPanel
            agents={agents}
            controls={workforce?.controls}
            budgets={workforce?.budgets}
            onAssignRoleJob={assignRoleJob}
            onControlRole={handleControlRole}
            busy={busy}
          />

          <div className="hub-split hud-deferred-panel">
            <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.86rem" }}>
                <strong style={{ color: "#f8fafc" }}>Workforce Job Queue ({(workforce?.jobs || []).length})</strong>
                <span className="hub-num" style={{ fontSize: "0.72rem", color: "#94a3b8" }}>
                  {workforce?.routerQueue?.activeCalls ?? 0}/{workforce?.routerQueue?.maxConcurrent ?? 2} LLM active
                </span>
              </div>
              <div className="hub-scroll" style={{ maxHeight: 340, display: "flex", flexDirection: "column", gap: 6 }}>
                {(workforce?.jobs || []).length ? (workforce.jobs || []).map((jb) => (
                  <div key={jb.jobId} style={{ background: "rgba(15,23,42,0.72)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 8, padding: "7px 9px", fontSize: "0.74rem" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <strong style={{ color: jb.status === "COMPLETED" ? "#34d399" : jb.status === "BLOCKED" || jb.status === "FAILED" ? "#fb7185" : "#7dd3fc" }}>
                        {jb.jobId} · {jb.roleId} ({jb.status})
                      </strong>
                      <div style={{ display: "flex", gap: 4 }}>
                        {["QUEUED", "PENDING", "RUNNING"].includes(jb.status) && <button type="button" className="hub-btn" onClick={() => controlJob(jb.jobId, "pause")} style={{ padding: "2px 6px", fontSize: "0.64rem", color: "#fde68a" }}>Pause</button>}
                        {["PAUSED", "BLOCKED"].includes(jb.status) && <button type="button" className="hub-btn" onClick={() => controlJob(jb.jobId, "resume")} style={{ padding: "2px 6px", fontSize: "0.64rem", color: "#6ee7b7" }}>Resume</button>}
                        {["QUEUED", "PENDING", "RUNNING", "PAUSED"].includes(jb.status) && <button type="button" className="hub-btn" onClick={() => controlJob(jb.jobId, "cancel")} style={{ padding: "2px 6px", fontSize: "0.64rem", color: "#fb7185" }}>Cancel</button>}
                        {["FAILED", "BLOCKED", "CANCELLED"].includes(jb.status) && <button type="button" className="hub-btn" onClick={() => controlJob(jb.jobId, "retry")} style={{ padding: "2px 6px", fontSize: "0.64rem", color: "#7dd3fc" }}>Retry</button>}
                      </div>
                    </div>
                    <div style={{ color: "#e2e8f0", marginTop: 2 }}>{jb.title}</div>
                    {(jb.resultSummary || jb.error) && <div style={{ color: jb.error ? "#fca5a5" : "#94a3b8", fontSize: "0.69rem", marginTop: 2 }}>{jb.error || jb.resultSummary}</div>}
                  </div>
                )) : (
                  <div style={{ color: "#64748b", textAlign: "center", padding: 28 }}>Queue empty — all 20 staff ready.</div>
                )}
              </div>
            </div>

            <div className="hub-surface" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: "0.86rem", color: "#f8fafc" }}>
                  Agent Safety &amp; Eval Suite {evalRep ? `(${evalRep.scorePct}%)` : ""}
                </strong>
                <button type="button" className="hub-btn hub-btn-primary" disabled={evalBusy} onClick={runEvalNow} style={{ padding: "4px 10px", fontSize: "0.7rem" }}>
                  {evalBusy ? "Running..." : "Run Eval"}
                </button>
              </div>
              <div className="hub-scroll" style={{ maxHeight: 340, display: "flex", flexDirection: "column", gap: 6 }}>
                {(evalRep?.scenarios || []).map((sc) => (
                  <div key={sc.name} style={{ padding: "6px 9px", borderRadius: 7, background: sc.ok ? "rgba(0,214,143,0.08)" : "rgba(255,107,107,0.1)", border: `1px solid ${sc.ok ? "rgba(0,214,143,0.28)" : "rgba(255,107,107,0.4)"}`, fontSize: "0.74rem" }}>
                    <strong style={{ color: sc.ok ? "#34d399" : "#fb7185" }}>{sc.ok ? "PASS" : "FAIL"} · {sc.name}</strong>
                    <div style={{ color: "#cbd5e1", fontSize: "0.7rem" }}>{sc.detail}</div>
                  </div>
                ))}
                <div style={{ fontSize: "0.71rem", color: "#94a3b8", marginTop: 4 }}>
                  Durable memories ({memList.length}): {memList.slice(0, 6).map((m) => m.text).join(" · ") || "auto-populated"}
                </div>
              </div>
            </div>
          </div>

          <PlaybookCompactPanel
            learning={learning}
            aiStatus={aiStatus}
            aiResearchBusy={aiResearchBusy}
            triggerAiResearch={triggerAiResearch}
            triggerVaultScan={triggerVaultScan}
            toggleVaultAuto={toggleVaultAuto}
          />
        </div>
      )}
    </div>
  );
}
