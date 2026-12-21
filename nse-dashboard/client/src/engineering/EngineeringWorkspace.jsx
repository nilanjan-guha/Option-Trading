import { useCallback, useEffect, useState } from "react";
import { getApiBase, operatorFetch } from "./authClient.js";
import AgentStatusPanel from "./AgentStatusPanel.jsx";
import { ApprovalCenter, CodeDiffViewer } from "./CodeDiffViewer.jsx";
import EngineeringChat from "./EngineeringChat.jsx";
import EngineeringStudioCanvas from "./EngineeringStudioCanvas.jsx";
import TaskTimeline from "./TaskTimeline.jsx";

const API_BASE = getApiBase();

export default function EngineeringWorkspace() {
  const [overview, setOverview] = useState(null);
  const [activeTask, setActiveTask] = useState(null);
  const [events, setEvents] = useState([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadTask = useCallback(async (taskId) => {
    if (!taskId) return;
    try {
      const res = await fetch(`${API_BASE}/api/engineering/tasks/${encodeURIComponent(taskId)}`);
      const j = await res.json();
      if (j?.success && j.task) {
        setActiveTask(j.task);
        if (Array.isArray(j.events)) setEvents(j.events);
      }
    } catch { /* ignore */ }
  }, []);

  const refreshOverview = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/engineering/overview`);
      const j = await res.json();
      if (j?.success) {
        setOverview(j);
        setActiveTask((prev) => {
          if (prev?.taskId) return prev;
          const firstId = j.tasks?.[0]?.taskId;
          if (firstId) loadTask(firstId);
          return prev;
        });
      }
    } catch { /* ignore */ }
  }, [loadTask]);

  useEffect(() => {
    refreshOverview();
    const t = setInterval(refreshOverview, 6000);
    return () => clearInterval(t);
  }, [refreshOverview]);

  // Persistent SSE event stream per active taskId
  useEffect(() => {
    const tid = activeTask?.taskId;
    if (!tid) return undefined;

    setEvents([]);
    const es = new EventSource(`${API_BASE}/api/engineering/tasks/${encodeURIComponent(tid)}/events`);
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.addEventListener("task_event", (msg) => {
      try {
        const ev = JSON.parse(msg.data);
        setEvents((prev) => (prev.some((x) => x.id === ev.id) ? prev : [...prev, ev].slice(-120)));
        if (ev.event === "STEP_COMPLETED" || ev.event === "PLAN_READY" || ev.event === "AWAITING_APPROVAL" || ev.event === "TASK_COMPLETED" || ev.event === "STEP_FAILED" || ev.event === "TASK_LANDED" || ev.event === "TASK_ROLLED_BACK") {
          loadTask(tid);
        }
      } catch { /* ignore */ }
    });

    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [activeTask?.taskId, loadTask]);

  const startNewTask = async (instruction) => {
    setBusy(true);
    try {
      const res = await operatorFetch("/api/engineering/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction }),
      });
      const j = await res.json();
      if (j?.success && j.task) {
        setActiveTask(j.task);
        setOverview((prev) => prev ? { ...prev, tasks: j.tasks || prev.tasks } : prev);
      }
    } finally {
      setBusy(false);
    }
  };

  const sendFollowup = async (taskId, message) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
      });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
    } finally {
      setBusy(false);
    }
  };

  const approveTask = async (taskId) => {
    setBusy(true);
    try {
      const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/approve`, { method: "POST" });
      const j = await res.json();
      if (j?.task) setActiveTask(j.task);
      refreshOverview();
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
      refreshOverview();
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

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, fontFamily: "ui-monospace, monospace" }}>
      <div className="hud-box" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
        <AgentStatusPanel
          overview={overview}
          activeTask={activeTask}
          sseConnected={sseConnected}
          onCancelTask={cancelTask}
        />
        <EngineeringStudioCanvas
          task={activeTask}
          events={events}
          repoStats={overview?.repoIndex}
        />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.15fr) minmax(0, 1fr)", gap: 12 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
          <EngineeringChat
            activeTask={activeTask}
            tasks={overview?.tasks || []}
            busy={busy}
            onSelectTask={loadTask}
            onStartNewTask={startNewTask}
            onSendFollowup={sendFollowup}
          />
          <ApprovalCenter
            task={activeTask}
            busy={busy}
            onApprove={approveTask}
            onRollback={rollbackTask}
          />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
          <TaskTimeline task={activeTask} events={events} />
          <CodeDiffViewer task={activeTask} />
        </div>
      </div>
    </div>
  );
}
