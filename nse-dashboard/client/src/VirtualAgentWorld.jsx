import { useCallback, useEffect, useRef, useState } from "react";
import AgentStatusPanel from "./engineering/AgentStatusPanel.jsx";
import { ApprovalCenter, CodeDiffViewer } from "./engineering/CodeDiffViewer.jsx";
import EngineeringStudioCanvas from "./engineering/EngineeringStudioCanvas.jsx";
import TaskTimeline from "./engineering/TaskTimeline.jsx";
import { mintTaskSseUrl, mintWorkforceSseUrl, operatorFetch } from "./engineering/authClient.js";
import {
  ConversationsPanel,
  DeploymentsPanel,
  LearningPanel,
  LossInvestigationsPanel,
  OfficeActivityBar,
  StrategyRegistryPanel,
  WorkforceControlsBar,
} from "./engineering/WorkforceCommandPanels.jsx";

/**
 * Unified Autonomous Ops & Engineering Command Center (rendered inside LAB tab)
 *
 * Zero human chat inputs: Sentinel (Agent-1/Lead) & Solver (Agent-2/Dev) monitor telemetry,
 * search the web + whole repository, open isolated Git worktree engineering tasks, verify diffs,
 * and converse autonomously in real time inside one Isometric 2.5D Virtual Studio.
 */
export default function VirtualAgentWorld({ learning = null }) {
  const feedBoxRef = useRef(null);
  const autoFollowRef = useRef(true);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [snap, setSnap] = useState(null);
  const [overview, setOverview] = useState(null);
  const [workforce, setWorkforce] = useState(null);
  const [marketSnap, setMarketSnap] = useState(null);
  const [activeTask, setActiveTask] = useState(null);
  const [events, setEvents] = useState([]);
  const [sseConnected, setSseConnected] = useState(false);

  const [reconnecting, setReconnecting] = useState(false);
  const [leftTab, setLeftTab] = useState("TASKS"); // TASKS | LOG | ISSUES | PATCHES | EVAL
  const [logFilter, setLogFilter] = useState("ALL");
  const [feedFilter, setFeedFilter] = useState("ALL"); // ALL | OPS | ENG
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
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
        if (wJson?.success) setWorkforce(wJson);
        if (oJson?.success) {
          setOverview(oJson);
          setActiveTask((prev) => {
            if (prev?.taskId) return prev;
            const firstId = oJson.tasks?.[0]?.taskId;
            if (firstId) loadTask(firstId);
            return prev;
          });
        }
      } catch {
        if (alive) setReconnecting(true);
      }
    };
    pullAll();
    const t = setInterval(pullAll, 2800);

    const pullMarket = async () => {
      try {
        const mRes = await fetch(`/api/indices`);
        if (mRes.ok) {
          const mJson = await mRes.json();
          if (alive && mJson?.success) setMarketSnap(mJson);
        }
      } catch { /* ignore */ }
    };
    pullMarket();
    const tm = setInterval(pullMarket, 8000);

    return () => { alive = false; clearInterval(t); clearInterval(tm); };
  }, [loadTask]);

  // Persistent authenticated SSE event stream for active isolated engineering task
  useEffect(() => {
    const tid = activeTask?.taskId;
    if (!tid) return undefined;

    let closed = false;
    let es = null;
    mintTaskSseUrl(tid)
      .then((sseUrl) => {
        if (closed) return;
        es = new EventSource(sseUrl);
        es.onopen = () => setSseConnected(true);
        es.onerror = () => setSseConnected(false);
        es.addEventListener("task_event", (msg) => {
          try {
            const ev = JSON.parse(msg.data);
            setEvents((prev) => (prev.some((x) => x.id === ev.id) ? prev : [...prev, ev].slice(-120)));
            if (["STEP_COMPLETED", "PLAN_READY", "AWAITING_APPROVAL", "TASK_COMPLETED", "STEP_FAILED", "TASK_LANDED", "TASK_ROLLED_BACK", "TASK_PAUSED", "TASK_RESUMED"].includes(ev.event)) {
              loadTask(tid);
            }
          } catch { /* ignore */ }
        });
      })
      .catch(() => setSseConnected(false));

    return () => {
      closed = true;
      es?.close();
      setSseConnected(false);
    };
  }, [activeTask?.taskId, loadTask]);

  // Persistent authenticated Workforce SSE stream for live 20-employee events
  useEffect(() => {
    let closed = false;
    let es = null;
    mintWorkforceSseUrl()
      .then((sseUrl) => {
        if (closed) return;
        es = new EventSource(sseUrl);
        es.addEventListener("workforce_event", (msg) => {
          try {
            const ev = JSON.parse(msg.data);
            setWorkforce((prev) => {
              if (!prev) return prev;
              const prevEvs = Array.isArray(prev.recentEvents) ? prev.recentEvents : [];
              const nextEvs = prevEvs.some((x) => x.id === ev.id) ? prevEvs : [ev, ...prevEvs].slice(0, 80);
              const nextAgents = (prev.agents || []).map((a) =>
                a.id === ev.roleId ? { ...a, state: { ...a.state, status: ev.status || a.state?.status, lastAction: ev.message || a.state?.lastAction, updatedAt: ev.ts } } : a
              );
              let nextMessages = prev.messages || [];
              if (ev.event === "AGENT_MESSAGE" && ev.meta?.messageId && !nextMessages.some((m) => m.messageId === ev.meta.messageId)) {
                nextMessages = [...nextMessages, {
                  messageId: ev.meta.messageId,
                  conversationId: ev.meta.conversationId,
                  taskId: ev.taskId,
                  senderRoleId: ev.roleId,
                  recipientRoleId: ev.meta.recipientRoleId || "BROADCAST",
                  messageType: ev.meta.messageType || "FINDING",
                  content: ev.message.replace(/^\[[^\]]+\]\s*[^:]+:\s*/, ""),
                  evidenceRefs: ev.meta.evidenceRefs || [],
                  providerUsed: ev.meta.providerUsed || null,
                  ts: ev.ts,
                }].slice(-60);
              }
              return { ...prev, recentEvents: nextEvs, agents: nextAgents, messages: nextMessages };
            });
          } catch { /* ignore */ }
        });
      })
      .catch(() => {});
    return () => { closed = true; es?.close(); };
  }, []);

  const opsMessages = snap?.dialogue?.messages || [];
  const taskMessages = activeTask?.messages || [];

  const handleFeedScroll = () => {
    const el = feedBoxRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 65;
    autoFollowRef.current = nearBottom;
    setShowScrollDown(!nearBottom && (opsMessages.length + taskMessages.length > 0));
  };

  const scrollFeedToBottom = () => {
    const el = feedBoxRef.current;
    if (!el) return;
    autoFollowRef.current = true;
    el.scrollTop = el.scrollHeight;
    setShowScrollDown(false);
  };

  useEffect(() => {
    const el = feedBoxRef.current;
    if (!el) return;
    if (autoFollowRef.current) {
      el.scrollTop = el.scrollHeight;
      setShowScrollDown(false);
    } else {
      setShowScrollDown(true);
    }
  }, [opsMessages.length, taskMessages.length]);

  // Merge chronological autonomous messages (SENTINEL<->SOLVER + LEAD<->DEV)
  const combinedFeed = [
    ...opsMessages.map((m) => ({ ...m, _kind: "OPS", _sortTs: m.tsMs || 0 })),
    ...taskMessages
      .filter((m) => m.sender !== "USER")
      .map((m) => ({
        id: m.id,
        _kind: "ENG",
        _sortTs: Date.parse(m.timestamp) || 0,
        tsIst: new Date(m.timestamp).toLocaleTimeString("en-IN", { hour12: false }),
        sender: m.agentId || m.sender,
        to: m.agentId === "LEAD_ENGINEER" ? "DEVELOPER" : "LEAD_ENGINEER",
        stage: activeTask?.taskId || "TASK",
        text: m.text,
      })),
  ]
    .filter((m) => feedFilter === "ALL" || m._kind === feedFilter)
    .sort((a, b) => a._sortTs - b._sortTs)
    .slice(-60);

  const toggleAutoSafe = async () => {
    const next = !snap?.patches?.autoApplySafeEnabled;
    const res = await operatorFetch(`/api/sentinel/patch/auto-toggle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      setSnap((prev) => prev ? { ...prev, patches: j.patches } : prev);
    }
  };

  const toggleAutoRestart = async () => {
    const next = !(snap?.lifecycle?.autoRestartEnabled !== false);
    const res = await operatorFetch(`/api/sentinel/lifecycle/auto-toggle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    }
  };

  const triggerManualReboot = async () => {
    setReconnecting(true);
    await operatorFetch(`/api/sentinel/lifecycle/restart`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Manual reboot from Unified Lab Studio" }),
    }).catch(() => null);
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

  const toggleDialogueLoop = async () => {
    const next = !(snap?.dialogue?.enabled !== false);
    const res = await operatorFetch(`/api/sentinel/dialogue/toggle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    }
  };

  const clearDialogue = async () => {
    const res = await operatorFetch(`/api/sentinel/dialogue/clear`, { method: "POST" }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    }
  };

  const approveTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/approve`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally {
      setBusy(false);
    }
  };

  const rollbackTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/rollback`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally {
      setBusy(false);
    }
  };

  const cancelTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally {
      setBusy(false);
    }
  };

  const pauseTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/pause`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally {
      setBusy(false);
    }
  };

  const resumeTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/resume`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally {
      setBusy(false);
    }
  };

  const retryTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/retry`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally {
      setBusy(false);
    }
  };

  const applyPatch = async (patchId) => {
    setPatchBusyId(patchId);
    try {
      const res = await operatorFetch(`/api/sentinel/patch/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patchId }),
      });
      const j = await res.json();
      if (j?.restartOut?.restarting) setReconnecting(true);
      if (j?.snapshot) setSnap(j.snapshot);
    } finally {
      setPatchBusyId(null);
    }
  };

  const rollbackPatch = async (patchId) => {
    setPatchBusyId(patchId);
    try {
      const res = await operatorFetch(`/api/sentinel/patch/rollback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patchId }),
      });
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    } finally {
      setPatchBusyId(null);
    }
  };

  const runEvalNow = async () => {
    setEvalBusy(true);
    try {
      const res = await operatorFetch(`/api/agent/eval/run`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    } finally {
      setEvalBusy(false);
    }
  };

  const dispatchWorkforce = async (workflow) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflow }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Queued ${j?.jobs?.length || 0} jobs (${workflow})`);
    } finally {
      setBusy(false);
    }
  };

  const preparePr = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/prepare-pr`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pushRemote: false }),
      });
      const j = await res.json();
      setWfNotice(j?.ok ? `Feature branch commit ${j.commitSha} ready (${j.branchName})` : `PR prep: ${j?.error || "failed"}`);
    } finally {
      setBusy(false);
    }
  };

  const assignRoleJob = async (roleId, title) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roleId, title }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Assigned ${j?.job?.jobId || "job"} -> ${roleId}`);
    } finally {
      setBusy(false);
    }
  };

  const controlJob = async (jobId, action) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/jobs/${encodeURIComponent(jobId)}/${action}`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      if (j?.error) setWfNotice(j.error);
    } finally {
      setBusy(false);
    }
  };

  const handleGlobalWorkforceAction = async (action) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/controls/${action}`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Workforce: ${action.toUpperCase()}`);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDepartment = async (dept, action) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/departments/${encodeURIComponent(dept)}/${action}`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`${dept} -> ${action.toUpperCase()}`);
    } finally {
      setBusy(false);
    }
  };

  const handleControlRole = async (roleId, action) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/roles/${encodeURIComponent(roleId)}/${action}`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`${roleId} -> ${action.toUpperCase()}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRollbackDeployment = async (deploymentId, taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/deployments/${encodeURIComponent(deploymentId)}/rollback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId }),
      });
      const j = await res.json();
      setWfNotice(j?.ok ? `Rolled back ${deploymentId}` : `Rollback error: ${j?.error || "failed"}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDispatchMeeting = async (meetingType) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/meetings/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ meetingType }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Started ${meetingType} (${j?.jobs?.length || 0} jobs)`);
    } finally {
      setBusy(false);
    }
  };

  const handleRunLearningCycle = async () => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/learning/cycle`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
      setWfNotice(`Learning cycle: +${j?.stats?.newlyProposed || 0} proposed`);
    } finally {
      setBusy(false);
    }
  };

  const handleLessonReview = async (lessonId, action) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/workforce/lessons/${encodeURIComponent(lessonId)}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewerRoleId: "INDEPENDENT_VALIDATOR" }),
      });
      const j = await res.json();
      if (j?.snapshot) setWorkforce(j.snapshot);
    } finally {
      setBusy(false);
    }
  };

  const sent = snap?.sentinel || {};
  const rag = snap?.rag || {};
  const dlg = snap?.dialogue || { enabled: true, phase: "STANDBY", nextStepInSec: 0 };
  const patchSnap = snap?.patches || { patches: [] };
  const memList = Array.isArray(snap?.memory) ? snap.memory : [];
  const evalRep = snap?.evalReport || null;
  const toolList = Array.isArray(snap?.tools) ? snap.tools : [];
  const tasksList = overview?.tasks || [];

  const filteredEvents = (sent.recentEvents || []).filter((ev) => {
    if (logFilter === "ALL") return true;
    if (logFilter === "ERR") return !ev.ok || ev.status === "WARN" || ev.status === "STUCK" || ev.category === "ERROR";
    if (logFilter === "SEARCH") return ev.category === "SEARCH" || ev.category === "NEWS" || ev.category === "GAP";
    return ev.category === logFilter;
  });

  return (
    <div className="hud-box" style={{ padding: 12, fontFamily: "ui-monospace, monospace", display: "flex", flexDirection: "column", gap: 10 }}>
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

      {/* 3-Level Real Workforce Execution Controls (Global + Department — separate from ANIM:ON/OFF!) */}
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

      {/* Primary Full-Width 78vh 14-Room, 20-Employee Rigged 3D Corporate Office */}
      <EngineeringStudioCanvas
        task={activeTask}
        repoStats={overview?.repoIndex}
        marketSnap={marketSnap}
        learning={learning}
        workforce={workforce}
        onAssignRoleJob={assignRoleJob}
        onControlRole={handleControlRole}
        paused={paused}
      />

      {/* Lower Split: LEFT = Tasks/Diff/Logs/Issues/Patches/Eval | RIGHT = Pure Autonomous Agent-to-Agent Stream */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.18fr) minmax(0, 1.12fr)", gap: 10 }}>
        {/* LEFT PANE */}
        <div style={{ background: "rgba(4,8,18,0.92)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: 9, padding: 9, display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              {[
                { k: "CONV", l: `TEAM CHAT (${(workforce?.messages || []).length})` },
                { k: "LEARN", l: `LEARNING (${workforce?.learning?.totalLessons || 0})` },
                { k: "QUEUE", l: `QUEUE (${(workforce?.jobs || []).length})` },
                { k: "LOSSES", l: `LOSSES (${(workforce?.lossInvestigations || []).length})` },
                { k: "STRATS", l: `STRATEGIES (${workforce?.strategyRegistry?.totalStrategies || 0})` },
                { k: "TASKS", l: `TASKS & DIFF (${tasksList.length})` },
                { k: "DEPLOY", l: `DEPLOYS (${(workforce?.deployments || []).length})` },
                { k: "LOG", l: `LIVE LOG (${(sent.recentEvents || []).length})` },
                { k: "ISSUES", l: `ISSUES (${rag.openCount ?? 0}/${rag.fixedCount ?? 0})` },
                { k: "PATCHES", l: `PATCHES (${patchSnap.total || 0})` },
                { k: "EVAL", l: `EVAL (${evalRep ? `${evalRep.passed}/${evalRep.total}` : toolList.length + "T"})` },
              ].map((t) => (
                <button
                  key={t.k}
                  onClick={() => setLeftTab(t.k)}
                  style={{
                    padding: "2px 8px", borderRadius: 5, fontSize: "0.69rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
                    border: `1px solid ${leftTab === t.k ? "#38bdf8" : "rgba(255,255,255,0.12)"}`,
                    background: leftTab === t.k ? "rgba(56,189,248,0.18)" : "rgba(255,255,255,0.03)",
                    color: leftTab === t.k ? "#38bdf8" : "#94a3b8",
                  }}
                >
                  {t.l}
                </button>
              ))}
            </div>

            {leftTab === "LOG" && (
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                {["ALL", "ERR", "API", "SCAN", "SEARCH", "PATCH", "RESTART"].map((f) => (
                  <button
                    key={f}
                    onClick={() => setLogFilter(f)}
                    style={{
                      padding: "1px 6px", borderRadius: 4, fontSize: "0.64rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
                      border: `1px solid ${logFilter === f ? "#00D68F" : "rgba(255,255,255,0.1)"}`,
                      background: logFilter === f ? "rgba(0,214,143,0.16)" : "transparent",
                      color: logFilter === f ? "#00D68F" : "#64748b",
                    }}
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div style={{ maxHeight: 410, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8, fontSize: "0.72rem" }}>
            {leftTab === "TASKS" && (
              <>
                {tasksList.length > 0 && (
                  <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                    {tasksList.slice(0, 8).map((t) => (
                      <button
                        key={t.taskId}
                        onClick={() => loadTask(t.taskId)}
                        style={{
                          padding: "2px 8px", borderRadius: 5, fontSize: "0.66rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
                          border: `1px solid ${activeTask?.taskId === t.taskId ? "#38bdf8" : "rgba(255,255,255,0.14)"}`,
                          background: activeTask?.taskId === t.taskId ? "rgba(56,189,248,0.18)" : "rgba(255,255,255,0.03)",
                          color: activeTask?.taskId === t.taskId ? "#7dd3fc" : "#94a3b8",
                        }}
                      >
                        {t.taskId} · {t.status}
                      </button>
                    ))}
                  </div>
                )}
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => dispatchWorkforce("MARKET_INTELLIGENCE")}
                    style={{ padding: "2px 8px", borderRadius: 5, border: "1px solid rgba(56,189,248,0.45)", background: "rgba(56,189,248,0.14)", color: "#7dd3fc", fontSize: "0.64rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    MARKET INTEL
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => dispatchWorkforce("STRATEGY_DISCOVERY")}
                    style={{ padding: "2px 8px", borderRadius: 5, border: "1px solid rgba(167,139,250,0.45)", background: "rgba(167,139,250,0.14)", color: "#c4b5fd", fontSize: "0.64rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    STRATEGY CYCLE
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => dispatchWorkforce("PLATFORM_HEALTH")}
                    style={{ padding: "2px 8px", borderRadius: 5, border: "1px solid rgba(45,212,191,0.45)", background: "rgba(45,212,191,0.14)", color: "#5eead4", fontSize: "0.64rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    HEALTH &amp; SEC
                  </button>
                  {activeTask?.worktreePath && activeTask?.edits?.length > 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => preparePr(activeTask.taskId)}
                      style={{ padding: "2px 8px", borderRadius: 5, border: "1px solid rgba(250,204,21,0.45)", background: "rgba(250,204,21,0.14)", color: "#fde047", fontSize: "0.64rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
                    >
                      PREPARE FEATURE PR
                    </button>
                  )}
                  {wfNotice && <span style={{ color: "#7dd3fc", fontSize: "0.63rem" }}>{wfNotice}</span>}
                </div>
                <TaskTimeline task={activeTask} events={events} />
                <CodeDiffViewer task={activeTask} />
                <ApprovalCenter task={activeTask} busy={busy} onApprove={approveTask} onRollback={rollbackTask} />
              </>
            )}

            {leftTab === "CONV" && (
              <ConversationsPanel messages={workforce?.messages || []} agents={workforce?.agents || []} />
            )}

            {leftTab === "LEARN" && (
              <LearningPanel
                learning={workforce?.learning}
                busy={busy}
                onRunCycle={handleRunLearningCycle}
                onVerifyLesson={(id) => handleLessonReview(id, "verify")}
                onRejectLesson={(id) => handleLessonReview(id, "reject")}
              />
            )}

            {leftTab === "LOSSES" && (
              <LossInvestigationsPanel investigations={workforce?.lossInvestigations || []} />
            )}

            {leftTab === "STRATS" && (
              <StrategyRegistryPanel registry={workforce?.strategyRegistry} />
            )}

            {leftTab === "DEPLOY" && (
              <DeploymentsPanel
                activeBuild={workforce?.buildInfo}
                deployments={workforce?.deployments || []}
                onRollback={handleRollbackDeployment}
              />
            )}

            {leftTab === "QUEUE" && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.64rem", color: "#94a3b8", padding: "2px 4px" }}>
                  <span>Storage: <b style={{ color: "#2dd4bf" }}>{workforce?.storageMode || "SQLite"}</b></span>
                  <span>Queue: {workforce?.routerQueue?.activeCalls ?? 0}/{workforce?.routerQueue?.maxConcurrent ?? 2} LLM · {workforce?.routerQueue?.queuedCalls ?? 0} waiting</span>
                </div>
                {(workforce?.jobs || []).length ? (workforce.jobs || []).map((jb) => (
                  <div key={jb.jobId} style={{ background: "rgba(15,23,42,0.7)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 6, padding: "5px 7px", display: "flex", flexDirection: "column", gap: 3 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <strong style={{ color: jb.status === "COMPLETED" ? "#2dd4bf" : jb.status === "BLOCKED" || jb.status === "FAILED" ? "#fb7185" : jb.status === "RUNNING" || jb.status === "PAUSED" ? "#facc15" : "#7dd3fc", fontSize: "0.65rem" }}>
                        {jb.jobId} · {jb.roleId} ({jb.status})
                      </strong>
                      <div style={{ display: "flex", gap: 4 }}>
                        {["QUEUED", "PENDING", "RUNNING"].includes(jb.status) && (
                          <button type="button" onClick={() => controlJob(jb.jobId, "pause")} style={{ padding: "1px 5px", borderRadius: 4, border: "1px solid rgba(245,158,11,0.5)", background: "transparent", color: "#fde68a", fontSize: "0.58rem", fontWeight: 900, cursor: "pointer" }}>PAUSE</button>
                        )}
                        {["PAUSED", "BLOCKED"].includes(jb.status) && (
                          <button type="button" onClick={() => controlJob(jb.jobId, "resume")} style={{ padding: "1px 5px", borderRadius: 4, border: "1px solid rgba(16,185,129,0.5)", background: "transparent", color: "#6ee7b7", fontSize: "0.58rem", fontWeight: 900, cursor: "pointer" }}>RESUME</button>
                        )}
                        {["QUEUED", "PENDING", "RUNNING", "PAUSED"].includes(jb.status) && (
                          <button type="button" onClick={() => controlJob(jb.jobId, "cancel")} style={{ padding: "1px 5px", borderRadius: 4, border: "1px solid rgba(251,113,133,0.45)", background: "transparent", color: "#fb7185", fontSize: "0.58rem", fontWeight: 900, cursor: "pointer" }}>CANCEL</button>
                        )}
                        {["FAILED", "BLOCKED", "CANCELLED"].includes(jb.status) && (
                          <button type="button" onClick={() => controlJob(jb.jobId, "retry")} style={{ padding: "1px 5px", borderRadius: 4, border: "1px solid rgba(56,189,248,0.45)", background: "transparent", color: "#7dd3fc", fontSize: "0.58rem", fontWeight: 900, cursor: "pointer" }}>RETRY</button>
                        )}
                      </div>
                    </div>
                    <div style={{ color: "#e2e8f0", fontSize: "0.64rem" }}>{jb.title}{jb.dependsOn?.length ? ` [deps: ${jb.dependsOn.join(",")}]` : ""}</div>
                    {(jb.resultSummary || jb.error) && (
                      <div style={{ color: jb.error ? "#fca5a5" : "#94a3b8", fontSize: "0.61rem" }}>
                        {jb.error || jb.resultSummary}{jb.providerUsed ? ` · ${jb.providerUsed}` : ""}
                      </div>
                    )}
                  </div>
                )) : (
                  <div style={{ color: "#64748b", textAlign: "center", padding: "30px 0" }}>Queue empty — all employees remain IDLE (no fake calls).</div>
                )}
              </>
            )}

            {leftTab === "LOG" && (filteredEvents.length ? filteredEvents.map((ev) => (
              <div key={ev.id} style={{ padding: "3px 5px", borderBottom: "1px solid rgba(255,255,255,0.04)", color: !ev.ok ? "#FCA5A5" : ev.status === "WARN" ? "#FECA57" : "#cbd5e1", lineHeight: 1.35 }}>
                <span style={{ color: "#64748b" }}>[{ev.tsIst}]</span>{" "}
                <strong style={{ color: !ev.ok ? "#FF6B6B" : ev.category === "SEARCH" ? "#f472b6" : ev.category === "PATCH" || ev.category === "RESTART" ? "#38bdf8" : ev.category === "DIALOGUE" ? "#c4b5fd" : "#48DBFB" }}>{ev.source}</strong>{" "}
                <span style={{ color: !ev.ok ? "#FF6B6B" : "#00D68F", fontWeight: 900 }}>{ev.status}</span>
                {ev.ms != null ? ` ${ev.ms}ms` : ""} · {ev.message}
              </div>
            )) : (
              <div style={{ color: "#64748b", textAlign: "center", padding: "36px 0" }}>Waiting for live {logFilter} telemetry...</div>
            ))}

            {leftTab === "ISSUES" && (
              <>
                {(rag.openIssues || []).map((iss) => (
                  <div key={iss.id} style={{ background: "rgba(255,107,107,0.08)", border: "1px solid rgba(255,107,107,0.35)", borderRadius: 7, padding: "6px 8px" }}>
                    <strong style={{ color: "#FF6B6B" }}>{iss.status} · {iss.source} (x{iss.count})</strong>
                    <div style={{ color: "#f8fafc", marginTop: 2 }}>{iss.message}</div>
                    {iss.rootCause && <div style={{ color: "#FECA57", marginTop: 2 }}>↳ {iss.rootCause}</div>}
                    {iss.retrievedRefs?.length > 0 && <div style={{ color: "#64748b", marginTop: 2 }}>{iss.retrievedRefs.slice(0, 2).join(" · ")}</div>}
                  </div>
                ))}
                {(rag.fixedIssues || []).slice(0, 8).map((iss) => (
                  <div key={iss.id} style={{ background: "rgba(0,214,143,0.06)", border: "1px solid rgba(0,214,143,0.25)", borderRadius: 7, padding: "6px 8px" }}>
                    <div style={{ color: "#00D68F", fontWeight: 900 }}>FIXED · {iss.source} (x{iss.count})</div>
                    <div style={{ color: "#cbd5e1", marginTop: 1 }}>{iss.message}</div>
                    <div style={{ color: "#6ee7b7", marginTop: 1 }}>{iss.recoveryProof}</div>
                  </div>
                ))}
              </>
            )}

            {leftTab === "PATCHES" && (
              <>
                {(patchSnap.patches || []).map((p) => {
                  const pCol = p.status === "APPLIED_VERIFIED" ? "#00D68F" : p.status === "ROLLED_BACK" || p.status === "REJECTED" ? "#FF6B6B" : "#FECA57";
                  return (
                    <div key={p.id} style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${pCol}44`, borderRadius: 7, padding: "6px 8px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <strong style={{ color: pCol }}>{p.status} · {p.targetFile} [{p.riskLevel}]</strong>
                        <div style={{ display: "flex", gap: 4 }}>
                          {(p.status === "PROPOSED" || p.status === "NEEDS_APPROVAL") && (
                            <button onClick={() => applyPatch(p.id)} disabled={patchBusyId === p.id} style={{ padding: "1px 7px", borderRadius: 4, border: "none", background: "#00D68F", color: "#060913", fontSize: "0.66rem", fontWeight: 900, cursor: "pointer" }}>
                              APPLY
                            </button>
                          )}
                          {p.status === "APPLIED_VERIFIED" && p.backupFile && (
                            <button onClick={() => rollbackPatch(p.id)} disabled={patchBusyId === p.id} style={{ padding: "1px 7px", borderRadius: 4, border: "none", background: "#FF6B6B", color: "#060913", fontSize: "0.66rem", fontWeight: 900, cursor: "pointer" }}>
                              UNDO
                            </button>
                          )}
                        </div>
                      </div>
                      <div style={{ color: "#e2e8f0", marginTop: 2 }}>{p.explanation}</div>
                      {p.verifyResult && <div style={{ color: "#94a3b8", marginTop: 2, fontSize: "0.66rem" }}>{p.verifyResult}</div>}
                    </div>
                  );
                })}
                {!(patchSnap.patches || []).length && (
                  <div style={{ color: "#64748b", textAlign: "center", padding: "36px 0" }}>
                    No direct Sentinel patches staged — autonomous agents stage &amp; verify fixes automatically.
                  </div>
                )}
              </>
            )}

            {leftTab === "EVAL" && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <span style={{ color: "#00D68F", fontWeight: 900 }}>
                    {evalRep ? `EVAL ${evalRep.scorePct}% (${evalRep.passed}/${evalRep.total} · ${evalRep.durationMs}ms)` : "AGENT EVAL & LEARNED RULES"}
                  </span>
                  <button onClick={runEvalNow} disabled={evalBusy} style={{ padding: "2px 8px", borderRadius: 5, border: "none", background: "#00D68F", color: "#060913", fontSize: "0.66rem", fontWeight: 900, cursor: "pointer" }}>
                    {evalBusy ? "..." : "RUN EVAL"}
                  </button>
                </div>
                {(evalRep?.scenarios || []).map((sc) => (
                  <div key={sc.name} style={{ padding: "4px 7px", borderRadius: 5, background: sc.ok ? "rgba(0,214,143,0.07)" : "rgba(255,107,107,0.1)", border: `1px solid ${sc.ok ? "rgba(0,214,143,0.25)" : "rgba(255,107,107,0.4)"}` }}>
                    <strong style={{ color: sc.ok ? "#00D68F" : "#FF6B6B" }}>{sc.ok ? "PASS" : "FAIL"} · {sc.name}</strong>
                    <div style={{ color: "#cbd5e1", fontSize: "0.66rem" }}>{sc.detail}</div>
                  </div>
                ))}
                <div style={{ color: "#94a3b8", fontSize: "0.66rem", marginTop: 4 }}>
                  DURABLE MEMORIES ({memList.length}): {memList.slice(0, 6).map((m) => m.text).join(" · ") || "auto-populated"}
                </div>
                <div style={{ color: "#64748b", fontSize: "0.65rem" }}>
                  TOOLS ({toolList.length}): {toolList.map((t) => `${t.name}[${t.kind}]`).join(" · ")}
                </div>
              </>
            )}
          </div>
        </div>

        {/* RIGHT PANE: PURE AUTONOMOUS AGENT-TO-AGENT CONVERSATION FEED (NO HUMAN INPUT BOX) */}
        <div style={{ background: "rgba(4,8,18,0.92)", border: "1px solid rgba(56,189,248,0.28)", borderRadius: 9, padding: 9, display: "flex", flexDirection: "column", gap: 7, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <strong style={{ color: "#38bdf8", fontSize: "0.78rem" }}>SENTINEL / LEAD</strong>
              <span style={{ color: "#64748b", fontSize: "0.72rem" }}>↔</span>
              <strong style={{ color: "#34d399", fontSize: "0.78rem" }}>SOLVER / DEV</strong>
              <span style={{ padding: "1px 6px", borderRadius: 4, fontSize: "0.62rem", fontWeight: 900, background: "rgba(0,214,143,0.16)", color: "#00D68F" }}>
                {dlg.busy ? "THINKING..." : dlg.phase}
              </span>
            </div>

            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {["ALL", "OPS", "ENG"].map((fk) => (
                <button
                  key={fk}
                  onClick={() => setFeedFilter(fk)}
                  style={{
                    padding: "1px 6px", borderRadius: 4, fontSize: "0.62rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
                    border: `1px solid ${feedFilter === fk ? "#38bdf8" : "rgba(255,255,255,0.12)"}`,
                    background: feedFilter === fk ? "rgba(56,189,248,0.16)" : "transparent",
                    color: feedFilter === fk ? "#7dd3fc" : "#64748b",
                  }}
                >
                  {fk}
                </button>
              ))}
              <button
                onClick={toggleDialogueLoop}
                style={{
                  padding: "1px 6px", borderRadius: 4, fontSize: "0.62rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
                  border: `1px solid ${dlg.enabled ? "#00D68F" : "#FF6B6B"}`,
                  background: dlg.enabled ? "rgba(0,214,143,0.14)" : "rgba(255,107,107,0.14)",
                  color: dlg.enabled ? "#00D68F" : "#FF6B6B",
                }}
              >
                {dlg.enabled ? "AUTO:ON" : "AUTO:OFF"}
              </button>
              <button
                onClick={runNextAutonomousTurn}
                disabled={busy || dlg.busy}
                style={{ padding: "1px 7px", borderRadius: 4, border: "none", background: (busy || dlg.busy) ? "rgba(162,155,254,0.35)" : "#a29bfe", color: "#060913", fontSize: "0.62rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
              >
                {busy || dlg.busy ? "..." : "NEXT TURN"}
              </button>
              <button onClick={clearDialogue} style={{ padding: "1px 6px", borderRadius: 4, border: "1px solid rgba(255,255,255,0.14)", background: "transparent", color: "#94a3b8", fontSize: "0.62rem", fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>
                CLR
              </button>
            </div>
          </div>

          <div style={{ position: "relative" }}>
            <div
              ref={feedBoxRef}
              onScroll={handleFeedScroll}
              style={{ height: 365, overflowY: "auto", display: "flex", flexDirection: "column", gap: 7, padding: "4px 2px" }}
            >
            {combinedFeed.length ? combinedFeed.map((m) => {
              const isLeft = m.sender === "SENTINEL" || m.sender === "LEAD_ENGINEER";
              const accent = isLeft ? "#38bdf8" : "#34d399";
              return (
                <div
                  key={m.id}
                  style={{
                    alignSelf: isLeft ? "flex-start" : "flex-end",
                    maxWidth: "93%",
                    background: isLeft ? "rgba(56,189,248,0.10)" : "rgba(52,211,153,0.10)",
                    border: `1px solid ${isLeft ? "rgba(56,189,248,0.32)" : "rgba(52,211,153,0.34)"}`,
                    borderRadius: 8,
                    padding: "7px 9px",
                    fontSize: "0.72rem",
                    color: "#f1f5f9",
                    lineHeight: 1.42,
                    whiteSpace: "pre-wrap",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 3 }}>
                    <strong style={{ color: accent, fontSize: "0.66rem" }}>
                      {m.sender} → {m.to}
                    </strong>
                    <span style={{ padding: "1px 5px", borderRadius: 4, fontSize: "0.59rem", fontWeight: 900, background: "rgba(255,255,255,0.08)", color: "#e2e8f0" }}>
                      {m.stage}
                    </span>
                  </div>

                  <div>{m.text}</div>

                  {Array.isArray(m.searchResults) && m.searchResults.length > 0 && (
                    <div style={{ marginTop: 5, padding: "5px 7px", borderRadius: 5, background: "rgba(244,114,182,0.09)", border: "1px solid rgba(244,114,182,0.3)" }}>
                      <div style={{ color: "#f472b6", fontSize: "0.63rem", fontWeight: 900, marginBottom: 2 }}>
                        AI WEB SEARCH{m.searchQuery ? `: "${m.searchQuery}"` : ""}
                      </div>
                      {m.searchResults.slice(0, 3).map((sr, idx) => (
                        <div key={idx} style={{ fontSize: "0.64rem", marginTop: 2 }}>
                          <a href={sr.url} target="_blank" rel="noreferrer" style={{ color: "#7dd3fc", textDecoration: "underline" }}>
                            {sr.title || sr.url}
                          </a>
                        </div>
                      ))}
                    </div>
                  )}

                  {Array.isArray(m.codeRefs) && m.codeRefs.length > 0 && (
                    <div style={{ marginTop: 4, fontSize: "0.63rem", color: "#7dd3fc" }}>
                      RAG: {m.codeRefs.join(" · ")}
                    </div>
                  )}

                  {m.patch && (
                    <div style={{ marginTop: 5, padding: "5px 7px", borderRadius: 5, background: "rgba(0,0,0,0.45)", border: "1px solid rgba(56,189,248,0.4)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <div>
                        <span style={{ color: m.patch.status === "APPLIED_VERIFIED" ? "#00D68F" : "#38bdf8", fontSize: "0.65rem", fontWeight: 900 }}>
                          {m.patch.id} · {m.patch.targetFile} ({m.patch.status})
                        </span>
                        {m.patch.verifyResult && <div style={{ color: "#94a3b8", fontSize: "0.62rem" }}>{m.patch.verifyResult}</div>}
                      </div>
                      {(m.patch.status === "PROPOSED" || m.patch.status === "NEEDS_APPROVAL") && (
                        <button onClick={() => applyPatch(m.patch.id)} disabled={patchBusyId === m.patch.id} style={{ padding: "2px 7px", borderRadius: 4, border: "none", background: "#00D68F", color: "#060913", fontSize: "0.64rem", fontWeight: 900, cursor: "pointer" }}>
                          APPLY
                        </button>
                      )}
                    </div>
                  )}

                  <div style={{ fontSize: "0.6rem", color: "#94a3b8", marginTop: 3 }}>
                    {m.tsIst}{m.provider ? ` · ${m.provider}` : ""}
                  </div>
                </div>
              );
            }) : (
              <div style={{ color: "#94a3b8", fontSize: "0.72rem", textAlign: "center", padding: "48px 14px" }}>
                100% Autonomous Agent Conversation — Sentinel &amp; Solver inspect issues, search the web + codebase, spawn isolated worktree tasks, and report progress automatically with zero user messages required.
              </div>
            )}
            </div>
            {showScrollDown && (
              <button
                type="button"
                onClick={scrollFeedToBottom}
                style={{
                  position: "absolute",
                  bottom: 8,
                  left: "50%",
                  transform: "translateX(-50%)",
                  zIndex: 12,
                  padding: "3px 11px",
                  borderRadius: 999,
                  border: "1px solid rgba(56,189,248,0.6)",
                  background: "rgba(5,10,22,0.95)",
                  color: "#7dd3fc",
                  fontSize: "0.66rem",
                  fontWeight: 900,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  boxShadow: "0 4px 12px rgba(0,0,0,0.5)",
                }}
              >
                ↓ Scroll to Latest
              </button>
            )}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 5, fontSize: "0.65rem", color: "#94a3b8" }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {dlg.lastStatusNote || "Autonomous Ops + Engineering Studio active"}
            </span>
            <span style={{ color: "#7dd3fc", flexShrink: 0, marginLeft: 8 }}>
              {dlg.enabled ? (dlg.busy ? "Running turn..." : `Next check ${dlg.nextStepInSec ?? 0}s`) : "Paused"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
