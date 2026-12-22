import { Component, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import HumanoidRig from "./HumanoidRig.jsx";
import OfficeArchitecture from "./OfficeArchitecture.jsx";

/**
 * Primary Full-Width 14-Room, 20-Employee Interactive 3D Corporate Office
 * (EngineeringStudioCanvas.jsx)
 *
 * - Hero viewport: `78vh` on desktop (min 620px, max 920px) + Fullscreen Theatre Mode
 * - 14 glass-walled architectural interiors with dual-monitor workstations, conference table,
 *   server racks, plants, ceiling lighting & isolated Git worktree pod
 * - 20 distinct rigged THREE.SkinnedMesh + Bone + Skeleton humanoid employees (optional GLB override)
 * - Employees physically walk into the Executive HQ Conference Room ONLY when active
 *   real agent-to-agent messages exist between them
 * - Full Employee Inspector Drawer with Pause / Resume / Stop / Assign Task controls
 * - Active Build ID badge & automatic WebGL ErrorBoundary + 2D Classic View fallback
 */

export const ROOM_LAYOUT = [
  { id: "EXECUTIVE_HQ", label: "1. Executive HQ", dept: "Executive", pos: [0, 0, 7.6], size: [5.8, 3.3], color: "#f59e0b" },
  { id: "MARKET_FLOOR", label: "2. Market Floor", dept: "Market", pos: [-9.8, 0, -6.5], size: [5.0, 3.4], color: "#38bdf8" },
  { id: "MACRO_ROOM", label: "3. Macro & News", dept: "Market", pos: [-3.3, 0, -6.5], size: [5.0, 3.4], color: "#7dd3fc" },
  { id: "OPTIONS_ROOM", label: "4. Options Flow", dept: "Market", pos: [3.3, 0, -6.5], size: [5.0, 3.4], color: "#0ea5e9" },
  { id: "SMC_LAB", label: "5. SMC Lab", dept: "Market", pos: [9.8, 0, -6.5], size: [5.0, 3.4], color: "#22d3ee" },
  { id: "RESEARCH_LIBRARY", label: "6. Quant Library", dept: "Quant", pos: [-9.8, 0, -1.6], size: [5.0, 3.6], color: "#60a5fa" },
  { id: "BACKTEST_LAB", label: "7. Backtest Lab", dept: "Quant", pos: [-9.8, 0, 3.2], size: [5.0, 3.6], color: "#a78bfa" },
  { id: "ML_LAB", label: "8. AI & ML Lab", dept: "Quant", pos: [-9.8, 0, 7.6], size: [5.0, 3.3], color: "#c4b5fd" },
  { id: "RISK_ROOM", label: "9. Risk & Paper", dept: "Risk", pos: [-3.3, 0, -1.6], size: [5.0, 3.6], color: "#fb7185" },
  { id: "DATA_CENTRE", label: "10. Data Centre", dept: "Platform", pos: [3.3, 0, -1.6], size: [5.0, 3.6], color: "#2dd4bf" },
  { id: "NOC_ROOM", label: "11. Network Ops", dept: "Platform", pos: [9.8, 0, -1.6], size: [5.0, 3.6], color: "#5eead4" },
  { id: "DEV_FLOOR", label: "12. Dev Floor", dept: "Eng", pos: [9.8, 0, 3.2], size: [5.0, 3.6], color: "#10b981" },
  { id: "FRONTEND_STUDIO", label: "13. 3D Studio", dept: "Eng", pos: [9.8, 0, 7.6], size: [5.0, 3.3], color: "#34d399" },
  { id: "QA_RELEASE_ROOM", label: "14. QA & Release", dept: "Eng", pos: [0, 0, 2.8], size: [6.8, 3.3], color: "#c084fc" },
];

const ROOM_BY_ID = Object.fromEntries(ROOM_LAYOUT.map((r) => [r.id, r]));

// Seats positioned neatly around the glass Executive HQ Conference Table (0, 0, 7.6)
const MEETING_SEATS = [
  [-2.0, 0, 6.7],
  [-0.8, 0, 6.4],
  [0.8, 0, 6.4],
  [2.0, 0, 6.7],
  [-2.0, 0, 8.5],
  [-0.8, 0, 8.75],
  [0.8, 0, 8.75],
  [2.0, 0, 8.5],
];

const DEFAULT_ROLES = [
  { id: "CHIEF_ORCHESTRATOR", name: "Astra", title: "Chief Orchestrator", department: "Executive Office", room: "EXECUTIVE_HQ", coatColor: "#b45309", accentColor: "#f59e0b", offset: [0, 0.9] },
  { id: "MARKET_ANALYST", name: "Pulse", title: "Market Analyst", department: "Market Intelligence", room: "MARKET_FLOOR", coatColor: "#0369a1", accentColor: "#38bdf8", offset: [0, 0.35] },
  { id: "MACRO_NEWS_ANALYST", name: "Atlas", title: "Macro & FII/DII", department: "Market Intelligence", room: "MACRO_ROOM", coatColor: "#0284c7", accentColor: "#7dd3fc", offset: [0, 0.35] },
  { id: "OPTIONS_FLOW_ANALYST", name: "Flow", title: "Options Flow", department: "Market Intelligence", room: "OPTIONS_ROOM", coatColor: "#0c4a6e", accentColor: "#0ea5e9", offset: [0, 0.35] },
  { id: "SMC_ANALYST", name: "Apex", title: "SMC Analyst", department: "Market Intelligence", room: "SMC_LAB", coatColor: "#0e7490", accentColor: "#22d3ee", offset: [0, 0.35] },
  { id: "STRATEGY_RESEARCHER", name: "Quanta", title: "Strategy Researcher", department: "Quant Research", room: "RESEARCH_LIBRARY", coatColor: "#1d4ed8", accentColor: "#60a5fa", offset: [-1.1, 0.35] },
  { id: "STRATEGY_OPTIMIZER", name: "Tuner", title: "Strategy Optimizer", department: "Quant Research", room: "RESEARCH_LIBRARY", coatColor: "#2563eb", accentColor: "#93c5fd", offset: [1.1, 0.35] },
  { id: "BACKTEST_ENGINEER", name: "Forge", title: "Backtest Engineer", department: "Quant Research", room: "BACKTEST_LAB", coatColor: "#5b21b6", accentColor: "#a78bfa", offset: [-1.1, 0.35] },
  { id: "ML_SCIENTIST", name: "Neuron", title: "ML Scientist", department: "Quant Research", room: "ML_LAB", coatColor: "#6d28d9", accentColor: "#c4b5fd", offset: [0, 0.35] },
  { id: "INDEPENDENT_VALIDATOR", name: "Proof", title: "Validator", department: "Quant Research", room: "BACKTEST_LAB", coatColor: "#4c1d95", accentColor: "#8b5cf6", offset: [1.1, 0.35], canVetoCandidate: true },
  { id: "RISK_OFFICER", name: "Guardian", title: "Risk Officer", department: "Risk Management", room: "RISK_ROOM", coatColor: "#be123c", accentColor: "#fb7185", offset: [-1.1, 0.35], canVetoCandidate: true },
  { id: "PAPER_TRADING_SUPERVISOR", name: "Vault", title: "Paper Supervisor", department: "Risk Management", room: "RISK_ROOM", coatColor: "#9f1239", accentColor: "#fda4af", offset: [1.1, 0.35] },
  { id: "DATA_ENGINEER", name: "Schema", title: "Data Engineer", department: "Data & Platform", room: "DATA_CENTRE", coatColor: "#0f766e", accentColor: "#2dd4bf", offset: [0, 0.35] },
  { id: "SRE_MONITOR", name: "Beacon", title: "SRE Monitor", department: "Data & Platform", room: "NOC_ROOM", coatColor: "#115e59", accentColor: "#5eead4", offset: [-1.1, 0.35] },
  { id: "SECURITY_AUDITOR", name: "Cipher", title: "Security Auditor", department: "Data & Platform", room: "NOC_ROOM", coatColor: "#134e4a", accentColor: "#99f6e4", offset: [1.1, 0.35], canVetoCandidate: true },
  { id: "SOFTWARE_ARCHITECT", name: "Blueprint", title: "Architect", department: "Engineering", room: "DEV_FLOOR", coatColor: "#1e3a8a", accentColor: "#facc15", offset: [-1.25, 0.35] },
  { id: "BACKEND_DEVELOPER", name: "Builder", title: "Backend Dev", department: "Engineering", room: "DEV_FLOOR", coatColor: "#047857", accentColor: "#10b981", offset: [1.15, 0.35] },
  { id: "FRONTEND_DEVELOPER", name: "Pixel", title: "Frontend Dev", department: "Engineering", room: "FRONTEND_STUDIO", coatColor: "#059669", accentColor: "#34d399", offset: [0, 0.35] },
  { id: "QA_SECURITY_REVIEWER", name: "Hawk", title: "QA Reviewer", department: "Engineering", room: "QA_RELEASE_ROOM", coatColor: "#7e22ce", accentColor: "#c084fc", offset: [-1.45, 0.35], canVetoCandidate: true },
  { id: "GITOPS_RELEASE_ENGINEER", name: "Shipper", title: "GitOps Engineer", department: "Engineering", room: "QA_RELEASE_ROOM", coatColor: "#6b21a8", accentColor: "#e879f9", offset: [1.45, 0.35] },
];

const STATUS_COLORS = {
  IDLE: "#64748b",
  PENDING: "#94a3b8",
  RESEARCHING: "#60a5fa",
  ANALYZING: "#38bdf8",
  CODING: "#10b981",
  BACKTESTING: "#a78bfa",
  REVIEWING: "#facc15",
  PAUSING: "#fbbf24",
  PAUSED: "#f59e0b",
  BLOCKED: "#fb7185",
  COMPLETED: "#2dd4bf",
  CANCELLED: "#ef4444",
};

class WebGLErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch() {
    this.props.onFallback?.();
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

function CameraController({ focusRoomId, controlsRef }) {
  const state = useThree();
  const goalRef = useRef({ pos: [0, 15.5, 22.5], target: [0, 0.8, 0.5], moving: false });

  useEffect(() => {
    if (!focusRoomId || focusRoomId === "OVERVIEW") {
      goalRef.current = { pos: [0, 15.5, 22.5], target: [0, 0.8, 0.5], moving: true };
    } else if (focusRoomId === "MEETING") {
      goalRef.current = { pos: [0, 5.2, 13.8], target: [0, 1.0, 7.6], moving: true };
    } else {
      const rm = ROOM_BY_ID[focusRoomId];
      if (rm) {
        goalRef.current = {
          pos: [rm.pos[0], 5.6, rm.pos[2] + 6.8],
          target: [rm.pos[0], 0.9, rm.pos[2]],
          moving: true,
        };
      }
    }
  }, [focusRoomId]);

  useFrame(() => {
    const g = goalRef.current;
    const ctrl = controlsRef.current;
    if (!g.moving || !ctrl) return;
    const camPos = state.get().camera.position;
    camPos.x += (g.pos[0] - camPos.x) * 0.09;
    camPos.y += (g.pos[1] - camPos.y) * 0.09;
    camPos.z += (g.pos[2] - camPos.z) * 0.09;
    ctrl.target.x += (g.target[0] - ctrl.target.x) * 0.09;
    ctrl.target.y += (g.target[1] - ctrl.target.y) * 0.09;
    ctrl.target.z += (g.target[2] - ctrl.target.z) * 0.09;
    ctrl.update();
    if (
      Math.abs(camPos.x - g.pos[0]) < 0.08 &&
      Math.abs(camPos.y - g.pos[1]) < 0.08 &&
      Math.abs(camPos.z - g.pos[2]) < 0.08
    ) {
      g.moving = false;
    }
  });
  return null;
}

function CompanyFloorScene({ agents, selectedId, onSelect, task, repoStats, marketSnap, learning, focusRoomId, paused, meetingInfo }) {
  const controlsRef = useRef(null);
  const participantSet = useMemo(() => new Set(meetingInfo?.participants || []), [meetingInfo]);
  const participantIndex = useMemo(() => {
    const m = {};
    (meetingInfo?.participants || []).forEach((rid, idx) => { m[rid] = idx; });
    return m;
  }, [meetingInfo]);

  return (
    <>
      <color attach="background" args={["#040814"]} />
      <fog attach="fog" args={["#040814", 32, 62]} />
      <ambientLight intensity={0.95} />
      <directionalLight position={[14, 24, 16]} intensity={1.35} castShadow shadow-mapSize={[1024, 1024]} />
      <hemisphereLight args={["#bae6fd", "#1e293b", 0.55]} />
      <pointLight position={[-9.8, 4.2, -6.5]} intensity={0.85} color="#38bdf8" distance={14} />
      <pointLight position={[9.8, 4.2, 3.2]} intensity={0.85} color="#10b981" distance={14} />
      <pointLight position={[0, 4.2, 7.6]} intensity={1.1} color="#fde68a" distance={14} />

      <OfficeArchitecture
        rooms={ROOM_LAYOUT}
        agents={agents}
        focusRoomId={focusRoomId}
        marketSnap={marketSnap}
        repoStats={repoStats}
        learning={learning}
        meetingInfo={meetingInfo}
        hasWorktree={Boolean(task?.worktreePath)}
      />

      {agents.map((ag) => {
        const room = ROOM_BY_ID[ag.room] || ROOM_BY_ID.EXECUTIVE_HQ;
        const homePos = [
          room.pos[0] + (ag.offset?.[0] ?? 0),
          0,
          room.pos[2] + (ag.offset?.[1] ?? (ag.room === "EXECUTIVE_HQ" ? 0.9 : 0.35)),
        ];
        const inMeeting = Boolean(meetingInfo?.active && participantSet.has(ag.id));
        const seatIdx = participantIndex[ag.id] ?? 0;
        const meetingPos = MEETING_SEATS[seatIdx % MEETING_SEATS.length];
        return (
          <HumanoidRig
            key={ag.id}
            agent={ag}
            homePos={homePos}
            meetingPos={meetingPos}
            inMeeting={inMeeting}
            selected={selectedId === ag.id}
            onSelect={onSelect}
            paused={paused}
          />
        );
      })}

      <OrbitControls
        ref={controlsRef}
        enablePan
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI / 2.08}
        minPolarAngle={0.22}
        minDistance={4.5}
        maxDistance={36}
        target={[0, 0.8, 0.5]}
      />
      <CameraController focusRoomId={focusRoomId} controlsRef={controlsRef} />
    </>
  );
}

function Studio2DFallback({ agents, selectedId, onSelect, heightPx = 560 }) {
  return (
    <div style={{ width: "100%", height: heightPx, overflowY: "auto", padding: 10, background: "#060c1a", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))", gap: 8, boxSizing: "border-box" }}>
      {ROOM_LAYOUT.map((rm) => {
        const roomAgents = agents.filter((a) => a.room === rm.id);
        return (
          <div key={rm.id} style={{ border: `1px solid ${rm.color}55`, background: `${rm.color}12`, borderRadius: 8, padding: 8 }}>
            <div style={{ color: rm.color, fontSize: "0.66rem", fontWeight: 900, marginBottom: 5 }}>{rm.label}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
              {roomAgents.map((a) => {
                const st = a.state?.status || "IDLE";
                const col = STATUS_COLORS[st] || "#64748b";
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onSelect(a.id)}
                    style={{
                      padding: "3px 6px", borderRadius: 5, fontSize: "0.6rem", fontWeight: 800, cursor: "pointer",
                      border: `1px solid ${selectedId === a.id ? "#facc15" : col}`,
                      background: selectedId === a.id ? "rgba(250,204,21,0.2)" : "rgba(2,6,18,0.85)",
                      color: col, fontFamily: "ui-monospace, monospace",
                    }}
                  >
                    {a.name} · {st}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function EngineeringStudioCanvas({
  task,
  repoStats,
  marketSnap,
  learning,
  workforce,
  onAssignRoleJob,
  onControlRole,
  paused,
}) {
  const [viewMode, setViewMode] = useState("3D");
  const [webglFailed, setWebglFailed] = useState(false);
  const [theatre, setTheatre] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [focusRoomId, setFocusRoomId] = useState("OVERVIEW");

  const agents = useMemo(() => {
    if (Array.isArray(workforce?.agents) && workforce.agents.length) return workforce.agents;
    return DEFAULT_ROLES.map((r) => ({
      ...r,
      tools: [],
      permissions: [],
      state: { status: "IDLE", lastAction: "Standing by for real task" },
    }));
  }, [workforce]);

  const meetingInfo = workforce?.activeMeetings || { active: false, participants: [], conversations: [] };
  const controls = workforce?.controls || { globalPaused: false, emergencyStopped: false, pausedDepartments: [], pausedRoles: [] };
  const buildInfo = workforce?.buildInfo || null;
  const selectedAgent = agents.find((a) => a.id === selectedId) || null;
  const selectedBudget = selectedAgent ? workforce?.budgets?.roles?.[selectedAgent.id] : null;
  const selectedPaused = selectedAgent
    ? controls.globalPaused || controls.emergencyStopped || controls.pausedDepartments?.includes(selectedAgent.department) || controls.pausedRoles?.includes(selectedAgent.id)
    : false;
  const selectedEvents = selectedAgent
    ? (workforce?.recentEvents || []).filter((ev) => ev.roleId === selectedAgent.id).slice(0, 5)
    : [];
  const selectedMsgs = selectedAgent
    ? (workforce?.messages || []).filter((m) => m.senderRoleId === selectedAgent.id || m.recipientRoleId === selectedAgent.id).slice(-4)
    : [];
  const selectedMemories = selectedAgent
    ? (workforce?.memories || []).filter((m) => m.roleId === selectedAgent.id || m.scope === "COMPANY").slice(0, 3)
    : [];

  const activeCount = agents.filter((a) => ["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(a.state?.status || "IDLE")).length;
  const storageLabel = workforce?.storageMode || "SQLite";
  const officeHeight = theatre ? "100vh" : "clamp(540px, 78vh, 880px)";

  const fallbackEl = <Studio2DFallback agents={agents} selectedId={selectedId} onSelect={setSelectedId} heightPx={theatre ? 820 : 620} />;

  const wrapperStyle = theatre
    ? { position: "fixed", inset: 0, zIndex: 9999, background: "#030712", display: "flex", flexDirection: "column", padding: 10, boxSizing: "border-box", gap: 6 }
    : { display: "flex", flexDirection: "column", gap: 7 };

  return (
    <div style={wrapperStyle}>
      <div style={{ position: "relative", width: "100%", height: officeHeight, flex: theatre ? 1 : undefined, borderRadius: 12, border: "1px solid rgba(56,189,248,0.34)", overflow: "hidden", background: "#040814" }}>
        {/* Top Overlay Status Strip */}
        <div style={{ position: "absolute", top: 10, left: 10, right: 10, zIndex: 20, display: "flex", justifyContent: "space-between", alignItems: "center", pointerEvents: "none", gap: 6, flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", pointerEvents: "auto" }}>
            <div style={{ background: "rgba(4,8,20,0.92)", border: "1px solid rgba(56,189,248,0.35)", borderRadius: 6, padding: "4px 10px", fontSize: "0.66rem", fontWeight: 900, color: "#cbd5e1", fontFamily: "ui-monospace, monospace" }}>
              14 ROOMS · {agents.length} AI STAFF ({activeCount} ACTIVE) · {storageLabel}
            </div>
            {buildInfo?.buildId && (
              <div style={{ background: "rgba(4,8,20,0.92)", border: "1px solid rgba(45,212,191,0.4)", borderRadius: 6, padding: "4px 9px", fontSize: "0.64rem", fontWeight: 900, color: "#5eead4", fontFamily: "ui-monospace, monospace" }}>
                BUILD: {buildInfo.buildId}
              </div>
            )}
            {meetingInfo.active && (
              <button
                type="button"
                onClick={() => setFocusRoomId("MEETING")}
                style={{ cursor: "pointer", background: "rgba(245,158,11,0.2)", border: "1px solid #f59e0b", borderRadius: 6, padding: "4px 9px", fontSize: "0.64rem", fontWeight: 900, color: "#fde68a", fontFamily: "ui-monospace, monospace" }}
              >
                MEETING LIVE ({meetingInfo.participants.length})
              </button>
            )}
            {controls.emergencyStopped && (
              <div style={{ background: "rgba(239,68,68,0.25)", border: "1px solid #ef4444", borderRadius: 6, padding: "4px 9px", fontSize: "0.64rem", fontWeight: 900, color: "#fca5a5", fontFamily: "ui-monospace, monospace" }}>
                EMERGENCY STOPPED
              </div>
            )}
            {!controls.emergencyStopped && controls.globalPaused && (
              <div style={{ background: "rgba(245,158,11,0.25)", border: "1px solid #f59e0b", borderRadius: 6, padding: "4px 9px", fontSize: "0.64rem", fontWeight: 900, color: "#fde68a", fontFamily: "ui-monospace, monospace" }}>
                WORKFORCE PAUSED
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: 6, pointerEvents: "auto" }}>
            <button
              type="button"
              onClick={() => setTheatre((t) => !t)}
              style={{
                padding: "4px 10px", borderRadius: 6,
                border: "1px solid rgba(250,204,21,0.5)", background: theatre ? "rgba(250,204,21,0.22)" : "rgba(5,10,22,0.92)",
                color: "#fde047", fontSize: "0.64rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace",
              }}
            >
              {theatre ? "EXIT THEATRE" : "THEATRE MODE"}
            </button>
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === "3D" ? "2D" : "3D"))}
              style={{
                padding: "4px 10px", borderRadius: 6,
                border: "1px solid rgba(56,189,248,0.45)", background: "rgba(5,10,22,0.92)",
                color: "#38bdf8", fontSize: "0.64rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace",
              }}
            >
              {viewMode === "3D" && !webglFailed ? "3D STUDIO · DRAG/ZOOM" : "2D CLASSIC VIEW"}
            </button>
          </div>
        </div>

        {/* Clickable Employee Inspector Drawer */}
        {selectedAgent && (
          <div style={{
            position: "absolute", right: 12, bottom: 12, zIndex: 25, width: 325, maxWidth: "calc(100% - 24px)",
            maxHeight: theatre ? "70vh" : 430, overflowY: "auto",
            background: "rgba(4,9,20,0.97)", border: "1px solid rgba(250,204,21,0.55)", borderRadius: 10,
            padding: 12, fontFamily: "ui-monospace, monospace", color: "#e2e8f0", boxShadow: "0 10px 30px rgba(0,0,0,0.75)",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 4 }}>
              <strong style={{ color: selectedAgent.accentColor || "#facc15", fontSize: "0.82rem" }}>
                {selectedAgent.name} — {selectedAgent.title || selectedAgent.id}
              </strong>
              <button type="button" onClick={() => setSelectedId(null)} style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: "0.9rem", fontWeight: 900 }}>×</button>
            </div>
            <div style={{ fontSize: "0.62rem", color: "#94a3b8", marginBottom: 4 }}>
              {selectedAgent.department} · {selectedAgent.room}
              {selectedAgent.canVetoCandidate && <span style={{ color: "#fb7185", fontWeight: 900 }}> · VETO POWER</span>}
            </div>
            {selectedAgent.personality && <div style={{ fontSize: "0.62rem", color: "#cbd5e1", fontStyle: "italic", marginBottom: 5 }}>{selectedAgent.personality}</div>}
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.64rem", marginBottom: 5 }}>
              <span>STATUS: <b style={{ color: STATUS_COLORS[selectedAgent.state?.status] || "#cbd5e1" }}>{selectedPaused ? "PAUSED" : (selectedAgent.state?.status || "IDLE")}</b></span>
              {selectedBudget && <span>CALLS: {selectedBudget.usedCalls}/{selectedBudget.limitCalls}</span>}
            </div>
            <div style={{ fontSize: "0.63rem", color: "#cbd5e1", background: "rgba(255,255,255,0.04)", borderRadius: 6, padding: "5px 7px", marginBottom: 6 }}>
              {selectedAgent.state?.lastAction || "Standing by"}
              {selectedAgent.state?.currentTaskId && <div style={{ color: "#fde047", fontSize: "0.58rem", marginTop: 2 }}>Task: {selectedAgent.state.currentTaskId}</div>}
              {selectedAgent.state?.lastModel && <div style={{ color: "#7dd3fc", fontSize: "0.58rem", marginTop: 2 }}>Model: {selectedAgent.state.lastModel}</div>}
            </div>

            {/* Individual Employee Controls */}
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 6 }}>
              {onAssignRoleJob && (
                <button
                  type="button"
                  onClick={() => onAssignRoleJob(selectedAgent.id, `${selectedAgent.name} on-demand check`)}
                  style={{ flex: 1, padding: "4px 6px", borderRadius: 5, border: "1px solid rgba(56,189,248,0.5)", background: "rgba(56,189,248,0.16)", color: "#7dd3fc", fontSize: "0.6rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
                >
                  ASSIGN TASK
                </button>
              )}
              {onControlRole && !selectedPaused && (
                <button
                  type="button"
                  onClick={() => onControlRole(selectedAgent.id, "pause")}
                  style={{ padding: "4px 7px", borderRadius: 5, border: "1px solid rgba(245,158,11,0.5)", background: "rgba(245,158,11,0.16)", color: "#fde68a", fontSize: "0.6rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
                >
                  PAUSE
                </button>
              )}
              {onControlRole && selectedPaused && (
                <button
                  type="button"
                  onClick={() => onControlRole(selectedAgent.id, "resume")}
                  style={{ padding: "4px 7px", borderRadius: 5, border: "1px solid rgba(16,185,129,0.5)", background: "rgba(16,185,129,0.16)", color: "#6ee7b7", fontSize: "0.6rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
                >
                  RESUME
                </button>
              )}
              {onControlRole && (
                <button
                  type="button"
                  onClick={() => onControlRole(selectedAgent.id, "stop")}
                  style={{ padding: "4px 7px", borderRadius: 5, border: "1px solid rgba(251,113,133,0.5)", background: "rgba(251,113,133,0.16)", color: "#fda4af", fontSize: "0.6rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
                >
                  STOP
                </button>
              )}
            </div>

            {selectedMsgs.length > 0 && (
              <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 5, marginBottom: 5 }}>
                <div style={{ fontSize: "0.58rem", color: "#38bdf8", fontWeight: 900, marginBottom: 2 }}>CONVERSATIONS</div>
                {selectedMsgs.map((m) => (
                  <div key={m.messageId} style={{ fontSize: "0.58rem", color: "#cbd5e1", marginTop: 2, lineHeight: 1.3 }}>
                    <b style={{ color: "#7dd3fc" }}>{m.messageType}</b> {m.senderRoleId}→{m.recipientRoleId}: {m.content.slice(0, 90)}
                  </div>
                ))}
              </div>
            )}

            {selectedEvents.length > 0 && (
              <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 5, marginBottom: 5 }}>
                <div style={{ fontSize: "0.58rem", color: "#facc15", fontWeight: 900, marginBottom: 2 }}>RECENT TOOL / EVENT LOG</div>
                {selectedEvents.map((ev) => (
                  <div key={ev.id} style={{ fontSize: "0.58rem", color: "#94a3b8", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    [{ev.event}] {ev.message}
                  </div>
                ))}
              </div>
            )}
            {selectedMemories.length > 0 && (
              <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 5 }}>
                <div style={{ fontSize: "0.58rem", color: "#34d399", fontWeight: 900, marginBottom: 2 }}>MEMORY &amp; FINDINGS</div>
                {selectedMemories.map((m) => (
                  <div key={m.id} style={{ fontSize: "0.58rem", color: "#cbd5e1", marginTop: 1 }}>{m.content.slice(0, 95)}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {viewMode === "2D" || webglFailed ? (
          fallbackEl
        ) : (
          <WebGLErrorBoundary fallback={fallbackEl} onFallback={() => setWebglFailed(true)}>
            <Canvas shadows dpr={[1, 1.5]} camera={{ position: [0, 15.5, 22.5], fov: 44 }} gl={{ antialias: true }}>
              <CompanyFloorScene
                agents={agents}
                selectedId={selectedId}
                onSelect={setSelectedId}
                task={task}
                repoStats={repoStats}
                marketSnap={marketSnap}
                learning={learning}
                focusRoomId={focusRoomId}
                paused={paused}
                meetingInfo={meetingInfo}
              />
            </Canvas>
          </WebGLErrorBoundary>
        )}
      </div>

      {/* Room Navigation Strip */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
        {[{ id: "OVERVIEW", label: "ALL 14 ROOMS", color: "#38bdf8" }, { id: "MEETING", label: "MEETING ROOM", color: "#f59e0b" }, ...ROOM_LAYOUT].map((rm) => (
          <button
            key={rm.id}
            type="button"
            onClick={() => setFocusRoomId(rm.id)}
            style={{
              padding: "2px 7px", borderRadius: 4, fontSize: "0.58rem", fontWeight: 800, cursor: "pointer",
              border: `1px solid ${focusRoomId === rm.id ? rm.color : "rgba(255,255,255,0.12)"}`,
              background: focusRoomId === rm.id ? `${rm.color}24` : "rgba(6,9,19,0.78)",
              color: focusRoomId === rm.id ? rm.color : "#94a3b8", fontFamily: "ui-monospace, monospace",
            }}
          >
            {rm.label.replace(/^\d+\.\s*/, "")}
          </button>
        ))}
      </div>

      {/* 20-Employee Quick Inspector Strip */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
        {agents.map((ag) => {
          const st = ag.state?.status || "IDLE";
          const col = STATUS_COLORS[st] || "#64748b";
          const isSel = selectedId === ag.id;
          return (
            <button
              key={ag.id}
              type="button"
              onClick={() => {
                setSelectedId(isSel ? null : ag.id);
                if (!isSel) setFocusRoomId(ag.room);
              }}
              title={`${ag.name} (${ag.title || ag.id} · ${ag.department}) — ${ag.state?.lastAction || "Idle"}`}
              style={{
                padding: "2px 7px", borderRadius: 4, fontSize: "0.59rem", fontWeight: 800, cursor: "pointer",
                border: `1px solid ${isSel ? "#facc15" : `${col}55`}`,
                background: isSel ? "rgba(250,204,21,0.16)" : "rgba(6,9,19,0.82)",
                color: isSel ? "#fde047" : col, fontFamily: "ui-monospace, monospace",
              }}
            >
              {ag.name}:{st.slice(0, 4)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
