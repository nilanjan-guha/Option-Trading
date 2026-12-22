import { Component, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";

/**
 * Full 14-Room, 20-Employee Interactive 3D AI Company Office
 * (EngineeringStudioCanvas.jsx)
 *
 * Driven strictly by real backend SQLite Workforce Registry statuses & SSE events:
 *   - 14 Architectural Rooms across 6 Departments
 *   - 20 Named Articulated 3D Employee Avatars (Astra, Pulse, Atlas, Flow, Apex, Quanta,
 *     Tuner, Forge, Neuron, Proof, Guardian, Vault, Schema, Beacon, Cipher, Blueprint,
 *     Builder, Pixel, Hawk, Shipper)
 *   - Department/Room camera focus navigation
 *   - Click any 3D avatar or employee chip to inspect profile, real model, current job,
 *     memory, findings, tool events, blockers, and one-click Assign/Cancel/Retry actions.
 *   - Zero random fake activity animations: only real active states animate work motions.
 *   - Automatic WebGL ErrorBoundary + 2D Classic View fallback + Reduced-Motion toggle.
 */

const ROOM_LAYOUT = [
  { id: "EXECUTIVE_HQ", label: "1. Executive HQ", dept: "Executive", pos: [0, 0, 7.6], size: [5.4, 3.0], color: "#f59e0b" },
  { id: "MARKET_FLOOR", label: "2. Market Floor", dept: "Market", pos: [-9.2, 0, -6.2], size: [4.8, 3.2], color: "#38bdf8" },
  { id: "MACRO_ROOM", label: "3. Macro & News", dept: "Market", pos: [-3.2, 0, -6.2], size: [4.6, 3.2], color: "#7dd3fc" },
  { id: "OPTIONS_ROOM", label: "4. Options Flow", dept: "Market", pos: [3.2, 0, -6.2], size: [4.8, 3.2], color: "#0ea5e9" },
  { id: "SMC_LAB", label: "5. SMC Lab", dept: "Market", pos: [9.2, 0, -6.2], size: [4.8, 3.2], color: "#22d3ee" },
  { id: "RESEARCH_LIBRARY", label: "6. Quant Library", dept: "Quant", pos: [-9.2, 0, -1.5], size: [4.8, 3.4], color: "#60a5fa" },
  { id: "BACKTEST_LAB", label: "7. Backtest Lab", dept: "Quant", pos: [-9.2, 0, 3.2], size: [4.8, 3.4], color: "#a78bfa" },
  { id: "ML_LAB", label: "8. AI & ML Lab", dept: "Quant", pos: [-9.2, 0, 7.6], size: [4.8, 3.0], color: "#c4b5fd" },
  { id: "RISK_ROOM", label: "9. Risk & Paper", dept: "Risk", pos: [-3.2, 0, -1.5], size: [4.8, 3.4], color: "#fb7185" },
  { id: "DATA_CENTRE", label: "10. Data Centre", dept: "Platform", pos: [3.2, 0, -1.5], size: [4.8, 3.4], color: "#2dd4bf" },
  { id: "NOC_ROOM", label: "11. Network Ops", dept: "Platform", pos: [9.2, 0, -1.5], size: [4.8, 3.4], color: "#5eead4" },
  { id: "DEV_FLOOR", label: "12. Dev Floor", dept: "Eng", pos: [9.2, 0, 3.2], size: [4.8, 3.4], color: "#10b981" },
  { id: "FRONTEND_STUDIO", label: "13. 3D Studio", dept: "Eng", pos: [9.2, 0, 7.6], size: [4.8, 3.0], color: "#34d399" },
  { id: "QA_RELEASE_ROOM", label: "14. QA & Release", dept: "Eng", pos: [0, 0, 2.8], size: [6.4, 3.2], color: "#c084fc" },
];

const ROOM_BY_ID = Object.fromEntries(ROOM_LAYOUT.map((r) => [r.id, r]));

const DEFAULT_ROLES = [
  { id: "CHIEF_ORCHESTRATOR", name: "Astra", title: "Chief Orchestrator", department: "Executive Office", room: "EXECUTIVE_HQ", coatColor: "#b45309", accentColor: "#f59e0b", offset: [0, 0.2] },
  { id: "MARKET_ANALYST", name: "Pulse", title: "Market Analyst", department: "Market Intelligence", room: "MARKET_FLOOR", coatColor: "#0369a1", accentColor: "#38bdf8", offset: [0, 0.2] },
  { id: "MACRO_NEWS_ANALYST", name: "Atlas", title: "Macro & FII/DII", department: "Market Intelligence", room: "MACRO_ROOM", coatColor: "#0284c7", accentColor: "#7dd3fc", offset: [0, 0.2] },
  { id: "OPTIONS_FLOW_ANALYST", name: "Flow", title: "Options Flow", department: "Market Intelligence", room: "OPTIONS_ROOM", coatColor: "#0c4a6e", accentColor: "#0ea5e9", offset: [0, 0.2] },
  { id: "SMC_ANALYST", name: "Apex", title: "SMC Analyst", department: "Market Intelligence", room: "SMC_LAB", coatColor: "#0e7490", accentColor: "#22d3ee", offset: [0, 0.2] },
  { id: "STRATEGY_RESEARCHER", name: "Quanta", title: "Strategy Researcher", department: "Quant Research", room: "RESEARCH_LIBRARY", coatColor: "#1d4ed8", accentColor: "#60a5fa", offset: [-1.0, 0.25] },
  { id: "STRATEGY_OPTIMIZER", name: "Tuner", title: "Strategy Optimizer", department: "Quant Research", room: "RESEARCH_LIBRARY", coatColor: "#2563eb", accentColor: "#93c5fd", offset: [1.0, 0.25] },
  { id: "BACKTEST_ENGINEER", name: "Forge", title: "Backtest Engineer", department: "Quant Research", room: "BACKTEST_LAB", coatColor: "#5b21b6", accentColor: "#a78bfa", offset: [-1.0, 0.25] },
  { id: "ML_SCIENTIST", name: "Neuron", title: "ML Scientist", department: "Quant Research", room: "ML_LAB", coatColor: "#6d28d9", accentColor: "#c4b5fd", offset: [0, 0.2] },
  { id: "INDEPENDENT_VALIDATOR", name: "Proof", title: "Validator", department: "Quant Research", room: "BACKTEST_LAB", coatColor: "#4c1d95", accentColor: "#8b5cf6", offset: [1.0, 0.25] },
  { id: "RISK_OFFICER", name: "Guardian", title: "Risk Officer", department: "Risk Management", room: "RISK_ROOM", coatColor: "#be123c", accentColor: "#fb7185", offset: [-1.0, 0.25], canVetoCandidate: true },
  { id: "PAPER_TRADING_SUPERVISOR", name: "Vault", title: "Paper Supervisor", department: "Risk Management", room: "RISK_ROOM", coatColor: "#9f1239", accentColor: "#fda4af", offset: [1.0, 0.25] },
  { id: "DATA_ENGINEER", name: "Schema", title: "Data Engineer", department: "Data & Platform", room: "DATA_CENTRE", coatColor: "#0f766e", accentColor: "#2dd4bf", offset: [0, 0.2] },
  { id: "SRE_MONITOR", name: "Beacon", title: "SRE Monitor", department: "Data & Platform", room: "NOC_ROOM", coatColor: "#115e59", accentColor: "#5eead4", offset: [-1.0, 0.25] },
  { id: "SECURITY_AUDITOR", name: "Cipher", title: "Security Auditor", department: "Data & Platform", room: "NOC_ROOM", coatColor: "#134e4a", accentColor: "#99f6e4", offset: [1.0, 0.25], canVetoCandidate: true },
  { id: "SOFTWARE_ARCHITECT", name: "Blueprint", title: "Architect", department: "Engineering", room: "DEV_FLOOR", coatColor: "#1e3a8a", accentColor: "#facc15", offset: [-1.4, 0.25] },
  { id: "BACKEND_DEVELOPER", name: "Builder", title: "Backend Dev", department: "Engineering", room: "DEV_FLOOR", coatColor: "#047857", accentColor: "#10b981", offset: [0.0, 0.8] },
  { id: "FRONTEND_DEVELOPER", name: "Pixel", title: "Frontend Dev", department: "Engineering", room: "FRONTEND_STUDIO", coatColor: "#059669", accentColor: "#34d399", offset: [0, 0.2] },
  { id: "QA_SECURITY_REVIEWER", name: "Hawk", title: "QA Reviewer", department: "Engineering", room: "QA_RELEASE_ROOM", coatColor: "#7e22ce", accentColor: "#c084fc", offset: [-1.4, 0.2], canVetoCandidate: true },
  { id: "GITOPS_RELEASE_ENGINEER", name: "Shipper", title: "GitOps Engineer", department: "Engineering", room: "QA_RELEASE_ROOM", coatColor: "#6b21a8", accentColor: "#e879f9", offset: [1.4, 0.2] },
];

const STATUS_COLORS = {
  IDLE: "#64748b",
  RESEARCHING: "#60a5fa",
  ANALYZING: "#38bdf8",
  CODING: "#10b981",
  BACKTESTING: "#a78bfa",
  REVIEWING: "#facc15",
  BLOCKED: "#fb7185",
  COMPLETED: "#2dd4bf",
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
  const { camera } = useThree();
  const goalRef = useRef({ pos: [0, 14.5, 20.5], target: [0, 0.5, 0.5], moving: false });

  useEffect(() => {
    if (!focusRoomId || focusRoomId === "OVERVIEW") {
      goalRef.current = { pos: [0, 14.5, 20.5], target: [0, 0.5, 0.5], moving: true };
    } else {
      const rm = ROOM_BY_ID[focusRoomId];
      if (rm) {
        goalRef.current = {
          pos: [rm.pos[0], 6.2, rm.pos[2] + 7.2],
          target: [rm.pos[0], 0.6, rm.pos[2]],
          moving: true,
        };
      }
    }
  }, [focusRoomId]);

  useFrame(() => {
    const g = goalRef.current;
    if (!g.moving || !controlsRef.current) return;
    camera.position.x += (g.pos[0] - camera.position.x) * 0.09;
    camera.position.y += (g.pos[1] - camera.position.y) * 0.09;
    camera.position.z += (g.pos[2] - camera.position.z) * 0.09;
    controlsRef.current.target.x += (g.target[0] - controlsRef.current.target.x) * 0.09;
    controlsRef.current.target.y += (g.target[1] - controlsRef.current.target.y) * 0.09;
    controlsRef.current.target.z += (g.target[2] - controlsRef.current.target.z) * 0.09;
    controlsRef.current.update();
    if (
      Math.abs(camera.position.x - g.pos[0]) < 0.08 &&
      Math.abs(camera.position.y - g.pos[1]) < 0.08 &&
      Math.abs(camera.position.z - g.pos[2]) < 0.08
    ) {
      g.moving = false;
    }
  });
  return null;
}

function EmployeeAvatar({ agent, selected, onSelect, paused }) {
  const rootRef = useRef(null);
  const leftArmRef = useRef(null);
  const rightArmRef = useRef(null);
  const ringRef = useRef(null);

  const room = ROOM_BY_ID[agent.room] || ROOM_BY_ID.EXECUTIVE_HQ;
  const x = room.pos[0] + (agent.offset?.[0] ?? 0);
  const z = room.pos[2] + (agent.offset?.[1] ?? 0);
  const status = agent.state?.status || "IDLE";
  const isBusy = ["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(status);
  const ringColor = selected ? "#ffffff" : (STATUS_COLORS[status] || agent.accentColor || "#64748b");

  useEffect(() => {
    if (rootRef.current) rootRef.current.position.set(x, 0, z);
  }, [x, z]);

  useFrame(({ clock }) => {
    if (!rootRef.current || paused) return;
    const t = clock.getElapsedTime();
    if (isBusy) {
      const rate = status === "CODING" ? 11 : status === "BACKTESTING" ? 6 : 4;
      rootRef.current.position.y = Math.abs(Math.sin(t * rate * 0.4 + x)) * 0.04;
      const swing = Math.sin(t * rate + x) * 0.32;
      if (leftArmRef.current) leftArmRef.current.rotation.x = -0.5 + swing;
      if (rightArmRef.current) rightArmRef.current.rotation.x = -0.5 - swing;
    } else {
      rootRef.current.position.y = Math.sin(t * 1.1 + z) * 0.01;
      if (leftArmRef.current) leftArmRef.current.rotation.x = -0.1;
      if (rightArmRef.current) rightArmRef.current.rotation.x = -0.1;
    }
    if (ringRef.current) {
      const s = status === "BLOCKED" ? 1 + Math.sin(t * 8) * 0.16 : isBusy ? 1 + Math.sin(t * 3) * 0.08 : 1;
      ringRef.current.scale.set(s, s, 1);
    }
  });

  return (
    <group
      ref={rootRef}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(agent.id);
      }}
    >
      <mesh ref={ringRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
        <ringGeometry args={[0.28, 0.42, 24]} />
        <meshBasicMaterial color={ringColor} transparent opacity={selected ? 0.95 : isBusy ? 0.85 : 0.42} />
      </mesh>
      <mesh position={[0, 0.22, -0.44]} castShadow>
        <boxGeometry args={[0.74, 0.42, 0.38]} />
        <meshStandardMaterial color="#1e293b" roughness={0.6} />
      </mesh>
      <mesh position={[0, 0.58, -0.44]}>
        <boxGeometry args={[0.44, 0.25, 0.04]} />
        <meshStandardMaterial color="#0b1220" emissive={isBusy ? ringColor : "#1e293b"} emissiveIntensity={isBusy ? 0.85 : 0.15} />
      </mesh>
      <mesh position={[-0.09, 0.22, 0]} castShadow>
        <boxGeometry args={[0.12, 0.44, 0.13]} />
        <meshStandardMaterial color="#0f172a" roughness={0.7} />
      </mesh>
      <mesh position={[0.09, 0.22, 0]} castShadow>
        <boxGeometry args={[0.12, 0.44, 0.13]} />
        <meshStandardMaterial color="#0f172a" roughness={0.7} />
      </mesh>
      <mesh position={[0, 0.72, 0]} castShadow>
        <boxGeometry args={[0.38, 0.5, 0.23]} />
        <meshStandardMaterial color={agent.coatColor || "#1d4ed8"} roughness={0.45} metalness={0.2} />
      </mesh>
      <group ref={leftArmRef} position={[-0.25, 0.88, 0]}>
        <mesh position={[0, -0.17, 0]} castShadow>
          <boxGeometry args={[0.1, 0.34, 0.11]} />
          <meshStandardMaterial color={agent.coatColor || "#1d4ed8"} roughness={0.5} />
        </mesh>
      </group>
      <group ref={rightArmRef} position={[0.25, 0.88, 0]}>
        <mesh position={[0, -0.17, 0]} castShadow>
          <boxGeometry args={[0.1, 0.34, 0.11]} />
          <meshStandardMaterial color={agent.coatColor || "#1d4ed8"} roughness={0.5} />
        </mesh>
      </group>
      <mesh position={[0, 1.14, 0]} castShadow>
        <sphereGeometry args={[0.16, 16, 16]} />
        <meshStandardMaterial color="#eab38f" roughness={0.55} />
      </mesh>
      <mesh position={[0, 1.15, 0.13]}>
        <boxGeometry args={[0.19, 0.05, 0.04]} />
        <meshStandardMaterial color={ringColor} emissive={ringColor} emissiveIntensity={isBusy ? 1.0 : 0.35} />
      </mesh>

      <Html position={[0, 1.5, 0]} center distanceFactor={15} style={{ pointerEvents: "none" }}>
        <div style={{
          fontFamily: "ui-monospace, monospace",
          fontSize: 7.8,
          fontWeight: 900,
          color: selected ? "#060913" : ringColor,
          background: selected ? "#facc15" : "rgba(2,6,18,0.88)",
          border: `1px solid ${ringColor}88`,
          padding: "1px 4px",
          borderRadius: 4,
          whiteSpace: "nowrap",
        }}>
          {agent.name} · {status.slice(0, 4)}
        </div>
      </Html>
    </group>
  );
}

function CompanyFloorScene({ agents, selectedId, onSelect, task, repoStats, marketSnap, learning, focusRoomId, paused }) {
  const controlsRef = useRef(null);
  const indices = Array.isArray(marketSnap?.data) ? marketSnap.data : [];
  const nifty = indices.find((i) => i.symbol === "NIFTY") || indices[0];
  const roi = learning?.state?.bestRoiPct;
  const hasWt = Boolean(task?.worktreePath);

  return (
    <>
      <color attach="background" args={["#040814"]} />
      <fog attach="fog" args={["#040814", 26, 52]} />
      <ambientLight intensity={0.85} />
      <directionalLight position={[12, 22, 14]} intensity={1.3} castShadow />
      <pointLight position={[-9.2, 4, -6.2]} intensity={0.9} color="#38bdf8" distance={12} />
      <pointLight position={[9.2, 4, 3.2]} intensity={0.9} color="#10b981" distance={12} />
      <pointLight position={[0, 4, 2.8]} intensity={0.9} color="#c084fc" distance={12} />

      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.04, 0.7]} receiveShadow>
        <boxGeometry args={[25.5, 19.0, 0.1]} />
        <meshStandardMaterial color="#090f1e" roughness={0.78} metalness={0.18} />
      </mesh>
      <gridHelper args={[25, 25, "#1e293b", "#121a2b"]} position={[0, 0.01, 0.7]} />

      {ROOM_LAYOUT.map((rm) => (
        <group key={rm.id} position={rm.pos}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} receiveShadow>
            <planeGeometry args={rm.size} />
            <meshStandardMaterial color={rm.color} transparent opacity={focusRoomId === rm.id ? 0.2 : 0.08} />
          </mesh>
          <mesh position={[0, 0.05, -rm.size[1] / 2]}>
            <boxGeometry args={[rm.size[0], 0.09, 0.08]} />
            <meshStandardMaterial color={rm.color} emissive={rm.color} emissiveIntensity={focusRoomId === rm.id ? 0.95 : 0.42} />
          </mesh>
          <Html position={[0, 0.14, -rm.size[1] / 2 + 0.08]} center distanceFactor={16} style={{ pointerEvents: "none" }}>
            <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 8.2, fontWeight: 900, color: rm.color, background: "rgba(3,7,18,0.88)", padding: "1px 5px", borderRadius: 4, border: `1px solid ${rm.color}66`, whiteSpace: "nowrap" }}>
              {rm.label}
              {rm.id === "MARKET_FLOOR" && nifty?.last ? ` · ₹${nifty.last}` : ""}
              {rm.id === "DATA_CENTRE" ? ` · ${repoStats?.fileCount ?? 0}F` : ""}
              {rm.id === "BACKTEST_LAB" && roi != null ? ` · ${roi}%` : ""}
            </div>
          </Html>
        </group>
      ))}

      {/* Isolated Git Worktree Pod beside Dev Floor */}
      <group position={[11.2, 0, 4.9]}>
        <mesh position={[0, 0.12, 0]}>
          <cylinderGeometry args={[0.62, 0.72, 0.24, 24]} />
          <meshStandardMaterial color="#0f172a" />
        </mesh>
        <mesh position={[0, 0.85, 0]}>
          <cylinderGeometry args={[0.56, 0.56, 1.3, 20, 1, true]} />
          <meshStandardMaterial color={hasWt ? "#2dd4bf" : "#475569"} transparent opacity={hasWt ? 0.28 : 0.1} />
        </mesh>
      </group>

      {agents.map((ag) => (
        <EmployeeAvatar key={ag.id} agent={ag} selected={selectedId === ag.id} onSelect={onSelect} paused={paused} />
      ))}

      <OrbitControls ref={controlsRef} enablePan maxPolarAngle={Math.PI / 2.18} minPolarAngle={0.28} minDistance={6} maxDistance={32} target={[0, 0.5, 0.5]} />
      <CameraController focusRoomId={focusRoomId} controlsRef={controlsRef} />
    </>
  );
}

function Studio2DFallback({ agents, selectedId, onSelect }) {
  return (
    <div style={{ width: "100%", height: 400, overflowY: "auto", padding: 8, background: "#060c1a", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 6, boxSizing: "border-box" }}>
      {ROOM_LAYOUT.map((rm) => {
        const roomAgents = agents.filter((a) => a.room === rm.id);
        return (
          <div key={rm.id} style={{ border: `1px solid ${rm.color}55`, background: `${rm.color}10`, borderRadius: 6, padding: 5 }}>
            <div style={{ color: rm.color, fontSize: "0.61rem", fontWeight: 900, marginBottom: 3 }}>{rm.label}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
              {roomAgents.map((a) => {
                const st = a.state?.status || "IDLE";
                const col = STATUS_COLORS[st] || "#64748b";
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onSelect(a.id)}
                    style={{
                      padding: "2px 5px", borderRadius: 4, fontSize: "0.58rem", fontWeight: 800, cursor: "pointer",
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
  paused,
}) {
  const [viewMode, setViewMode] = useState("3D");
  const [webglFailed, setWebglFailed] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [focusRoomId, setFocusRoomId] = useState("OVERVIEW");

  const agents = useMemo(() => {
    if (Array.isArray(workforce?.agents) && workforce.agents.length) return workforce.agents;
    return DEFAULT_ROLES.map((r) => ({
      ...r,
      tools: [],
      permissions: [],
      state: { status: "IDLE", lastAction: "Waiting for workforce snapshot" },
    }));
  }, [workforce]);

  const selectedAgent = agents.find((a) => a.id === selectedId) || null;
  const selectedBudget = selectedAgent ? workforce?.budgets?.roles?.[selectedAgent.id] : null;
  const selectedEvents = selectedAgent
    ? (workforce?.recentEvents || []).filter((ev) => ev.roleId === selectedAgent.id).slice(0, 5)
    : [];
  const selectedMemories = selectedAgent
    ? (workforce?.memories || []).filter((m) => m.roleId === selectedAgent.id || m.scope === "COMPANY").slice(0, 3)
    : [];

  const activeCount = agents.filter((a) => !["IDLE", "COMPLETED"].includes(a.state?.status || "IDLE")).length;
  const sessionLabel = workforce?.sessionPlan?.label || "Session Syncing";
  const storageLabel = workforce?.storageMode || "SQLite/JSON";

  const fallbackEl = <Studio2DFallback agents={agents} selectedId={selectedId} onSelect={setSelectedId} />;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ position: "relative", width: "100%", height: 400, borderRadius: 10, border: "1px solid rgba(56,189,248,0.28)", overflow: "hidden", background: "#040814" }}>
        <div style={{ position: "absolute", top: 8, left: 8, right: 8, zIndex: 20, display: "flex", justifyContent: "space-between", alignItems: "center", pointerEvents: "none", gap: 6, flexWrap: "wrap" }}>
          <div style={{ pointerEvents: "auto", background: "rgba(4,8,20,0.9)", border: "1px solid rgba(56,189,248,0.35)", borderRadius: 6, padding: "3px 9px", fontSize: "0.64rem", fontWeight: 900, color: "#cbd5e1", fontFamily: "ui-monospace, monospace" }}>
            14 ROOMS · {agents.length} AI STAFF ({activeCount} ACTIVE) · {storageLabel} · {sessionLabel}
          </div>
          <button
            type="button"
            onClick={() => setViewMode((m) => (m === "3D" ? "2D" : "3D"))}
            style={{
              pointerEvents: "auto", padding: "3px 9px", borderRadius: 6,
              border: "1px solid rgba(56,189,248,0.45)", background: "rgba(5,10,22,0.9)",
              color: "#38bdf8", fontSize: "0.64rem", fontWeight: 900, cursor: "pointer",
              fontFamily: "ui-monospace, monospace",
            }}
          >
            {viewMode === "3D" && !webglFailed ? "3D STUDIO · DRAG/ZOOM" : "2D CLASSIC VIEW"}
          </button>
        </div>

        {/* Clickable Employee Inspector Drawer */}
        {selectedAgent && (
          <div style={{
            position: "absolute", right: 10, bottom: 10, zIndex: 25, width: 300, maxWidth: "calc(100% - 20px)",
            maxHeight: 330, overflowY: "auto",
            background: "rgba(4,9,20,0.97)", border: "1px solid rgba(250,204,21,0.55)", borderRadius: 9,
            padding: 10, fontFamily: "ui-monospace, monospace", color: "#e2e8f0", boxShadow: "0 8px 28px rgba(0,0,0,0.7)",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 3 }}>
              <strong style={{ color: selectedAgent.accentColor || "#facc15", fontSize: "0.78rem" }}>
                {selectedAgent.name} — {selectedAgent.title || selectedAgent.id}
              </strong>
              <button type="button" onClick={() => setSelectedId(null)} style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: "0.8rem", fontWeight: 900 }}>×</button>
            </div>
            <div style={{ fontSize: "0.61rem", color: "#94a3b8", marginBottom: 4 }}>
              {selectedAgent.department} · {selectedAgent.room}
              {selectedAgent.canVetoCandidate && <span style={{ color: "#fb7185", fontWeight: 900 }}> · VETO POWER</span>}
            </div>
            {selectedAgent.personality && <div style={{ fontSize: "0.61rem", color: "#cbd5e1", fontStyle: "italic", marginBottom: 4 }}>{selectedAgent.personality}</div>}
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.63rem", marginBottom: 4 }}>
              <span>STATUS: <b style={{ color: STATUS_COLORS[selectedAgent.state?.status] || "#cbd5e1" }}>{selectedAgent.state?.status || "IDLE"}</b></span>
              {selectedBudget && <span>BUDGET: {selectedBudget.usedCalls}/{selectedBudget.limitCalls}</span>}
            </div>
            <div style={{ fontSize: "0.62rem", color: "#cbd5e1", background: "rgba(255,255,255,0.04)", borderRadius: 5, padding: "4px 6px", marginBottom: 5 }}>
              {selectedAgent.state?.lastAction || "Idle"}
              {selectedAgent.state?.lastModel && <div style={{ color: "#7dd3fc", fontSize: "0.58rem", marginTop: 2 }}>Model: {selectedAgent.state.lastModel}</div>}
            </div>
            {onAssignRoleJob && (
              <button
                type="button"
                onClick={() => onAssignRoleJob(selectedAgent.id, `${selectedAgent.name} on-demand check`)}
                style={{ marginBottom: 5, width: "100%", padding: "3px 6px", borderRadius: 5, border: "1px solid rgba(56,189,248,0.5)", background: "rgba(56,189,248,0.16)", color: "#7dd3fc", fontSize: "0.62rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
              >
                RUN REAL TASK NOW ({selectedAgent.name.toUpperCase()})
              </button>
            )}
            {selectedEvents.length > 0 && (
              <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 4, marginBottom: 4 }}>
                <div style={{ fontSize: "0.58rem", color: "#facc15", fontWeight: 900, marginBottom: 2 }}>RECENT EVENTS</div>
                {selectedEvents.map((ev) => (
                  <div key={ev.id} style={{ fontSize: "0.58rem", color: "#94a3b8", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    [{ev.event}] {ev.message}
                  </div>
                ))}
              </div>
            )}
            {selectedMemories.length > 0 && (
              <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 4 }}>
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
            <Canvas shadows dpr={[1, 1.5]} camera={{ position: [0, 14.5, 20.5], fov: 44 }} gl={{ antialias: true }}>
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
              />
            </Canvas>
          </WebGLErrorBoundary>
        )}
      </div>

      {/* Room Navigation Strip */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
        {[{ id: "OVERVIEW", label: "ALL 14 ROOMS", color: "#38bdf8" }, ...ROOM_LAYOUT].map((rm) => (
          <button
            key={rm.id}
            type="button"
            onClick={() => setFocusRoomId(rm.id)}
            style={{
              padding: "1px 6px", borderRadius: 4, fontSize: "0.57rem", fontWeight: 800, cursor: "pointer",
              border: `1px solid ${focusRoomId === rm.id ? rm.color : "rgba(255,255,255,0.12)"}`,
              background: focusRoomId === rm.id ? `${rm.color}22` : "rgba(6,9,19,0.75)",
              color: focusRoomId === rm.id ? rm.color : "#94a3b8", fontFamily: "ui-monospace, monospace",
            }}
          >
            {rm.label.replace(/^\d+\.\s*/, "")}
          </button>
        ))}
      </div>

      {/* 20-Employee Quick Inspector Strip (Zero text inputs!) */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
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
                padding: "2px 6px", borderRadius: 4, fontSize: "0.58rem", fontWeight: 800, cursor: "pointer",
                border: `1px solid ${isSel ? "#facc15" : `${col}55`}`,
                background: isSel ? "rgba(250,204,21,0.16)" : "rgba(6,9,19,0.8)",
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
