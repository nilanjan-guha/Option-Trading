import { Component, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";

/**
 * Full 9-Room, 15-Employee 3D AI Company Office (EngineeringStudioCanvas.jsx)
 *
 * Driven strictly by real backend Workforce Registry statuses, Sentinel telemetry,
 * Market Snapshot, Strategy Learning state, and Engineering Task SSE events:
 *   - 9 Architectural Rooms: Executive Floor, Market Floor, Research Library, Quant Lab,
 *     Risk Control Room, Data Centre, Developer Floor (+ Isolated Worktree Pod), QA Lab, Review Room.
 *   - 15 Articulated 3D Employee Avatars mapped to real live role statuses:
 *     IDLE | RESEARCHING | ANALYZING | CODING | BACKTESTING | REVIEWING | BLOCKED | COMPLETED.
 *   - Click any 3D avatar or employee chip to inspect its real task, status, tools, budget & findings.
 *   - Automatic WebGL ErrorBoundary + 2D Classic View fallback + Reduced-Motion toggle.
 */

const ROOM_LAYOUT = [
  { id: "EXECUTIVE", label: "1. Executive Floor", pos: [0, 0, 5.2], size: [5.4, 3.2], color: "#f59e0b" },
  { id: "MARKET_FLOOR", label: "2. Market Floor", pos: [-7.4, 0, -4.5], size: [5.6, 3.6], color: "#38bdf8" },
  { id: "RESEARCH_LIBRARY", label: "3. Research Library", pos: [-7.4, 0, 0.3], size: [5.2, 3.2], color: "#60a5fa" },
  { id: "QUANT_LAB", label: "4. Quant Lab", pos: [-7.4, 0, 5.2], size: [5.6, 3.4], color: "#a78bfa" },
  { id: "RISK_CONTROL", label: "5. Risk Control", pos: [0, 0, -4.6], size: [4.8, 3.2], color: "#fb7185" },
  { id: "DATA_CENTRE", label: "6. Data Centre", pos: [7.4, 0, -4.5], size: [5.4, 3.6], color: "#2dd4bf" },
  { id: "DEV_FLOOR", label: "7. Developer Floor", pos: [7.4, 0, 0.3], size: [5.6, 3.4], color: "#10b981" },
  { id: "QA_LAB", label: "8. QA Laboratory", pos: [7.4, 0, 5.2], size: [5.2, 3.2], color: "#c084fc" },
  { id: "REVIEW_ROOM", label: "9. Review Room", pos: [0, 0, 0.2], size: [5.0, 3.4], color: "#facc15" },
];

const ROOM_BY_ID = Object.fromEntries(ROOM_LAYOUT.map((r) => [r.id, r]));

const DEFAULT_ROLES = [
  { id: "CHIEF_ORCHESTRATOR", name: "Chief AI Orchestrator", department: "Executive Office", room: "EXECUTIVE", coatColor: "#b45309", accentColor: "#f59e0b", offset: [0, 0.1] },
  { id: "MARKET_ANALYST", name: "Market Analyst", department: "Market Intelligence", room: "MARKET_FLOOR", coatColor: "#0369a1", accentColor: "#38bdf8", offset: [-1.4, 0.3] },
  { id: "MACRO_NEWS_ANALYST", name: "Macro & FII/DII Analyst", department: "Market Intelligence", room: "MARKET_FLOOR", coatColor: "#0284c7", accentColor: "#7dd3fc", offset: [0, 0.9] },
  { id: "OPTIONS_FLOW_ANALYST", name: "Options Flow & OI Analyst", department: "Market Intelligence", room: "MARKET_FLOOR", coatColor: "#0c4a6e", accentColor: "#0ea5e9", offset: [1.4, 0.3] },
  { id: "STRATEGY_RESEARCHER", name: "Strategy Researcher", department: "Quant Research", room: "RESEARCH_LIBRARY", coatColor: "#1d4ed8", accentColor: "#60a5fa", offset: [0, 0.2] },
  { id: "BACKTEST_ENGINEER", name: "Backtest Engineer", department: "Quant Research", room: "QUANT_LAB", coatColor: "#5b21b6", accentColor: "#a78bfa", offset: [-1.5, 0.2] },
  { id: "ML_SCIENTIST", name: "ML Scientist", department: "Quant Research", room: "QUANT_LAB", coatColor: "#6d28d9", accentColor: "#c4b5fd", offset: [0, 0.85] },
  { id: "INDEPENDENT_VALIDATOR", name: "Independent Validator", department: "Quant Research", room: "QUANT_LAB", coatColor: "#4c1d95", accentColor: "#8b5cf6", offset: [1.5, 0.2] },
  { id: "RISK_OFFICER", name: "Risk Officer", department: "Risk Management", room: "RISK_CONTROL", coatColor: "#be123c", accentColor: "#fb7185", offset: [0, 0.4] },
  { id: "DATA_ENGINEER", name: "Data Engineer", department: "Data & Platform", room: "DATA_CENTRE", coatColor: "#0f766e", accentColor: "#2dd4bf", offset: [-1.0, 0.4] },
  { id: "SRE_MONITOR", name: "SRE / API Monitor", department: "Data & Platform", room: "DATA_CENTRE", coatColor: "#115e59", accentColor: "#5eead4", offset: [1.0, 0.4] },
  { id: "SOFTWARE_ARCHITECT", name: "Software Architect", department: "Engineering", room: "REVIEW_ROOM", coatColor: "#1e3a8a", accentColor: "#facc15", offset: [-1.1, 0.1] },
  { id: "BACKEND_DEVELOPER", name: "Backend Developer", department: "Engineering", room: "DEV_FLOOR", coatColor: "#047857", accentColor: "#10b981", offset: [-1.0, 0.25] },
  { id: "FRONTEND_DEVELOPER", name: "Frontend Developer", department: "Engineering", room: "DEV_FLOOR", coatColor: "#059669", accentColor: "#34d399", offset: [1.0, 0.25] },
  { id: "QA_SECURITY_REVIEWER", name: "QA & Security Reviewer", department: "Engineering", room: "QA_LAB", coatColor: "#7e22ce", accentColor: "#c084fc", offset: [0, 0.2] },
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

function EmployeeAvatar({ agent, selected, onSelect, paused }) {
  const rootRef = useRef(null);
  const leftArmRef = useRef(null);
  const rightArmRef = useRef(null);
  const ringRef = useRef(null);

  const room = ROOM_BY_ID[agent.room] || ROOM_BY_ID.REVIEW_ROOM;
  const x = room.pos[0] + (agent.offset?.[0] ?? 0);
  const z = room.pos[2] + (agent.offset?.[1] ?? 0);
  const status = agent.state?.status || "IDLE";
  const isBusy = ["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(status);
  const ringColor = selected ? "#ffffff" : (STATUS_COLORS[status] || agent.accentColor || "#64748b");

  useEffect(() => {
    if (rootRef.current) rootRef.current.position.set(x, 0, z);
  }, [x, z]);

  useFrame(({ clock }) => {
    if (!rootRef.current) return;
    const t = clock.getElapsedTime();
    if (!paused) {
      rootRef.current.position.y = isBusy ? Math.abs(Math.sin(t * 4.5 + x)) * 0.04 : Math.sin(t * 1.4 + z) * 0.015;
      const swing = isBusy ? Math.sin(t * 8 + x) * 0.34 : 0;
      if (leftArmRef.current) leftArmRef.current.rotation.x = isBusy ? -0.5 + swing : -0.1;
      if (rightArmRef.current) rightArmRef.current.rotation.x = isBusy ? -0.5 - swing : -0.1;
      if (ringRef.current) {
        const s = status === "BLOCKED" ? 1 + Math.sin(t * 8) * 0.16 : isBusy ? 1 + Math.sin(t * 3) * 0.08 : 1;
        ringRef.current.scale.set(s, s, 1);
      }
    }
  });

  const shortTag = agent.name.split(" ")[0].toUpperCase();

  return (
    <group
      ref={rootRef}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(agent.id);
      }}
    >
      {/* Status base ring */}
      <mesh ref={ringRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
        <ringGeometry args={[0.3, 0.44, 24]} />
        <meshBasicMaterial color={ringColor} transparent opacity={selected ? 0.95 : isBusy ? 0.8 : 0.42} />
      </mesh>
      {/* Desk pad */}
      <mesh position={[0, 0.24, -0.46]} castShadow>
        <boxGeometry args={[0.78, 0.44, 0.4]} />
        <meshStandardMaterial color="#1e293b" roughness={0.6} />
      </mesh>
      <mesh position={[0, 0.62, -0.46]}>
        <boxGeometry args={[0.46, 0.26, 0.04]} />
        <meshStandardMaterial color="#0b1220" emissive={isBusy ? ringColor : "#1e293b"} emissiveIntensity={isBusy ? 0.75 : 0.2} />
      </mesh>
      {/* Legs */}
      <mesh position={[-0.1, 0.24, 0]} castShadow>
        <boxGeometry args={[0.13, 0.46, 0.14]} />
        <meshStandardMaterial color="#0f172a" roughness={0.7} />
      </mesh>
      <mesh position={[0.1, 0.24, 0]} castShadow>
        <boxGeometry args={[0.13, 0.46, 0.14]} />
        <meshStandardMaterial color="#0f172a" roughness={0.7} />
      </mesh>
      {/* Torso */}
      <mesh position={[0, 0.74, 0]} castShadow>
        <boxGeometry args={[0.4, 0.52, 0.24]} />
        <meshStandardMaterial color={agent.coatColor || "#1d4ed8"} roughness={0.45} metalness={0.2} />
      </mesh>
      {/* Arms */}
      <group ref={leftArmRef} position={[-0.27, 0.9, 0]}>
        <mesh position={[0, -0.18, 0]} castShadow>
          <boxGeometry args={[0.11, 0.36, 0.12]} />
          <meshStandardMaterial color={agent.coatColor || "#1d4ed8"} roughness={0.5} />
        </mesh>
      </group>
      <group ref={rightArmRef} position={[0.27, 0.9, 0]}>
        <mesh position={[0, -0.18, 0]} castShadow>
          <boxGeometry args={[0.11, 0.36, 0.12]} />
          <meshStandardMaterial color={agent.coatColor || "#1d4ed8"} roughness={0.5} />
        </mesh>
      </group>
      {/* Head + Visor */}
      <mesh position={[0, 1.18, 0]} castShadow>
        <sphereGeometry args={[0.17, 16, 16]} />
        <meshStandardMaterial color="#eab38f" roughness={0.55} />
      </mesh>
      <mesh position={[0, 1.19, 0.14]}>
        <boxGeometry args={[0.2, 0.055, 0.05]} />
        <meshStandardMaterial color={ringColor} emissive={ringColor} emissiveIntensity={isBusy ? 1.0 : 0.4} />
      </mesh>

      <Html position={[0, 1.56, 0]} center distanceFactor={13} style={{ pointerEvents: "none" }}>
        <div style={{
          fontFamily: "ui-monospace, monospace",
          fontSize: 8,
          fontWeight: 900,
          color: selected ? "#060913" : ringColor,
          background: selected ? "#facc15" : "rgba(2,6,18,0.86)",
          border: `1px solid ${ringColor}88`,
          padding: "1px 5px",
          borderRadius: 4,
          whiteSpace: "nowrap",
        }}>
          {shortTag} · {status === "IDLE" ? "IDLE" : status.slice(0, 4)}
        </div>
      </Html>
    </group>
  );
}

function CompanyFloorScene({
  agents,
  selectedId,
  onSelect,
  task,
  repoStats,
  marketSnap,
  learning,
  paused,
}) {
  const indices = Array.isArray(marketSnap?.data) ? marketSnap.data : [];
  const nifty = indices.find((i) => i.symbol === "NIFTY") || indices[0];
  const bn = indices.find((i) => i.symbol === "BANKNIFTY") || indices[1];
  const roi = learning?.state?.bestRoiPct;
  const hasWt = Boolean(task?.worktreePath);
  const holoCol = task?.status === "AWAITING_APPROVAL" ? "#facc15" : task?.status === "COMPLETED" ? "#10b981" : "#38bdf8";

  return (
    <>
      <color attach="background" args={["#040814"]} />
      <fog attach="fog" args={["#040814", 20, 42]} />
      <ambientLight intensity={0.8} />
      <directionalLight position={[10, 18, 12]} intensity={1.3} castShadow />
      <pointLight position={[-7.4, 3.6, -4.5]} intensity={1.0} color="#38bdf8" distance={10} />
      <pointLight position={[7.4, 3.6, 0.3]} intensity={1.0} color="#10b981" distance={10} />
      <pointLight position={[0, 3.2, 0.2]} intensity={1.0} color={holoCol} distance={10} />

      {/* Main Architectural Slab */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.04, 0.2]} receiveShadow>
        <boxGeometry args={[22.5, 16.0, 0.1]} />
        <meshStandardMaterial color="#0a1020" roughness={0.78} metalness={0.18} />
      </mesh>
      <gridHelper args={[22, 22, "#1e293b", "#121a2b"]} position={[0, 0.01, 0.2]} />

      {/* 9 Department Rooms */}
      {ROOM_LAYOUT.map((rm) => (
        <group key={rm.id} position={rm.pos}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.018, 0]} receiveShadow>
            <planeGeometry args={rm.size} />
            <meshStandardMaterial color={rm.color} transparent opacity={0.09} />
          </mesh>
          <mesh position={[0, 0.04, -rm.size[1] / 2]}>
            <boxGeometry args={[rm.size[0], 0.08, 0.08]} />
            <meshStandardMaterial color={rm.color} emissive={rm.color} emissiveIntensity={0.45} />
          </mesh>
          <Html position={[0, 0.12, -rm.size[1] / 2 + 0.1]} center distanceFactor={15} style={{ pointerEvents: "none" }}>
            <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 8.5, fontWeight: 900, color: rm.color, background: "rgba(3,7,18,0.88)", padding: "1px 6px", borderRadius: 4, border: `1px solid ${rm.color}55`, whiteSpace: "nowrap" }}>
              {rm.label}
              {rm.id === "MARKET_FLOOR" && nifty?.last ? ` · N ${nifty.last}` : ""}
              {rm.id === "MARKET_FLOOR" && bn?.last ? ` · BN ${bn.last}` : ""}
              {rm.id === "DATA_CENTRE" ? ` · ${repoStats?.fileCount ?? 0}F` : ""}
              {rm.id === "QUANT_LAB" && roi != null ? ` · ROI ${roi}%` : ""}
            </div>
          </Html>
        </group>
      ))}

      {/* Central Review Hologram Table */}
      <group position={[0, 0, 0.2]}>
        <mesh position={[0, 0.34, 0]}>
          <cylinderGeometry args={[0.55, 0.72, 0.68, 24]} />
          <meshStandardMaterial color="#1e293b" metalness={0.45} roughness={0.35} />
        </mesh>
        <mesh position={[0, 0.72, 0]}>
          <cylinderGeometry args={[1.45, 1.45, 0.07, 32]} />
          <meshStandardMaterial color={holoCol} transparent opacity={0.28} />
        </mesh>
        <mesh position={[0, 1.15, 0]} rotation={[0.45, 0.65, 0]}>
          <boxGeometry args={[0.42, 0.42, 0.42]} />
          <meshStandardMaterial color={holoCol} emissive={holoCol} emissiveIntensity={0.8} wireframe />
        </mesh>
      </group>

      {/* Isolated Git Worktree Pod beside Developer Floor */}
      <group position={[9.4, 0, 2.2]}>
        <mesh position={[0, 0.12, 0]}>
          <cylinderGeometry args={[0.7, 0.78, 0.24, 24]} />
          <meshStandardMaterial color="#0f172a" />
        </mesh>
        <mesh position={[0, 0.9, 0]}>
          <cylinderGeometry args={[0.62, 0.62, 1.4, 20, 1, true]} />
          <meshStandardMaterial color={hasWt ? "#2dd4bf" : "#475569"} transparent opacity={hasWt ? 0.26 : 0.1} />
        </mesh>
      </group>

      {/* All 15 Registered Specialist AI Employees */}
      {agents.map((ag) => (
        <EmployeeAvatar
          key={ag.id}
          agent={ag}
          selected={selectedId === ag.id}
          onSelect={onSelect}
          paused={paused}
        />
      ))}

      <OrbitControls
        enablePan
        maxPolarAngle={Math.PI / 2.2}
        minPolarAngle={0.28}
        minDistance={8}
        maxDistance={28}
        target={[0, 0.6, 0.3]}
      />
    </>
  );
}

function Studio2DFallback({ agents, selectedId, onSelect }) {
  return (
    <div style={{ width: "100%", height: 380, overflowY: "auto", padding: 10, background: "#060c1a", display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 7, boxSizing: "border-box" }}>
      {ROOM_LAYOUT.map((rm) => {
        const roomAgents = agents.filter((a) => a.room === rm.id);
        return (
          <div key={rm.id} style={{ border: `1px solid ${rm.color}55`, background: `${rm.color}10`, borderRadius: 7, padding: 6 }}>
            <div style={{ color: rm.color, fontSize: "0.66rem", fontWeight: 900, marginBottom: 4 }}>{rm.label}</div>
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
                      padding: "2px 6px", borderRadius: 4, fontSize: "0.62rem", fontWeight: 800, cursor: "pointer",
                      border: `1px solid ${selectedId === a.id ? "#facc15" : col}`,
                      background: selectedId === a.id ? "rgba(250,204,21,0.2)" : "rgba(2,6,18,0.85)",
                      color: col, fontFamily: "ui-monospace, monospace",
                    }}
                  >
                    {a.name.split(" ")[0]} · {st}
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
  paused,
}) {
  const [viewMode, setViewMode] = useState("3D");
  const [webglFailed, setWebglFailed] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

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
    ? (workforce?.recentEvents || []).filter((ev) => ev.roleId === selectedAgent.id).slice(0, 4)
    : [];

  const activeCount = agents.filter((a) => !["IDLE", "COMPLETED"].includes(a.state?.status || "IDLE")).length;
  const sessionLabel = workforce?.sessionPlan?.label || "Session Syncing";

  const fallbackEl = <Studio2DFallback agents={agents} selectedId={selectedId} onSelect={setSelectedId} />;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ position: "relative", width: "100%", height: 380, borderRadius: 10, border: "1px solid rgba(56,189,248,0.28)", overflow: "hidden", background: "#040814" }}>
        {/* Top HUD Strip */}
        <div style={{ position: "absolute", top: 8, left: 8, right: 8, zIndex: 20, display: "flex", justifyContent: "space-between", alignItems: "center", pointerEvents: "none", gap: 6, flexWrap: "wrap" }}>
          <div style={{ pointerEvents: "auto", background: "rgba(4,8,20,0.88)", border: "1px solid rgba(56,189,248,0.35)", borderRadius: 6, padding: "3px 9px", fontSize: "0.66rem", fontWeight: 900, color: "#cbd5e1", fontFamily: "ui-monospace, monospace" }}>
            9 ROOMS · {agents.length} AI STAFF ({activeCount} ACTIVE) · {sessionLabel}
          </div>
          <button
            type="button"
            onClick={() => setViewMode((m) => (m === "3D" ? "2D" : "3D"))}
            style={{
              pointerEvents: "auto", padding: "3px 9px", borderRadius: 6,
              border: "1px solid rgba(56,189,248,0.45)", background: "rgba(5,10,22,0.88)",
              color: "#38bdf8", fontSize: "0.66rem", fontWeight: 900, cursor: "pointer",
              fontFamily: "ui-monospace, monospace",
            }}
          >
            {viewMode === "3D" && !webglFailed ? "3D STUDIO · DRAG/ZOOM" : "2D CLASSIC VIEW"}
          </button>
        </div>

        {/* Clickable Employee Inspector Drawer */}
        {selectedAgent && (
          <div style={{
            position: "absolute", right: 10, bottom: 10, zIndex: 25, width: 280, maxWidth: "calc(100% - 20px)",
            background: "rgba(4,9,20,0.96)", border: "1px solid rgba(250,204,21,0.5)", borderRadius: 9,
            padding: 10, fontFamily: "ui-monospace, monospace", color: "#e2e8f0", boxShadow: "0 8px 28px rgba(0,0,0,0.65)",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 4 }}>
              <strong style={{ color: selectedAgent.accentColor || "#facc15", fontSize: "0.74rem" }}>{selectedAgent.name}</strong>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: "0.76rem", fontWeight: 900 }}
              >
                ×
              </button>
            </div>
            <div style={{ fontSize: "0.64rem", color: "#94a3b8", marginBottom: 5 }}>
              {selectedAgent.department} · {selectedAgent.room}
              {selectedAgent.canVetoCandidate && <span style={{ color: "#fb7185", fontWeight: 900 }}> · VETO POWER</span>}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.66rem", marginBottom: 4 }}>
              <span>STATUS: <b style={{ color: STATUS_COLORS[selectedAgent.state?.status] || "#cbd5e1" }}>{selectedAgent.state?.status || "IDLE"}</b></span>
              {selectedBudget && <span>BUDGET: {selectedBudget.usedCalls}/{selectedBudget.limitCalls}</span>}
            </div>
            <div style={{ fontSize: "0.64rem", color: "#cbd5e1", background: "rgba(255,255,255,0.04)", borderRadius: 5, padding: "4px 6px", marginBottom: 5 }}>
              {selectedAgent.state?.lastAction || "Idle"}
            </div>
            {Array.isArray(selectedAgent.tools) && selectedAgent.tools.length > 0 && (
              <div style={{ fontSize: "0.61rem", color: "#7dd3fc", marginBottom: 4 }}>
                Tools: {selectedAgent.tools.join(", ")}
              </div>
            )}
            {selectedEvents.length > 0 && (
              <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 4, display: "flex", flexDirection: "column", gap: 2 }}>
                {selectedEvents.map((ev) => (
                  <div key={ev.id} style={{ fontSize: "0.6rem", color: "#94a3b8", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    [{ev.event}] {ev.message}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {viewMode === "2D" || webglFailed ? (
          fallbackEl
        ) : (
          <WebGLErrorBoundary fallback={fallbackEl} onFallback={() => setWebglFailed(true)}>
            <Canvas shadows dpr={[1, 1.5]} camera={{ position: [0, 12.5, 16.5], fov: 45 }} gl={{ antialias: true }}>
              <CompanyFloorScene
                agents={agents}
                selectedId={selectedId}
                onSelect={setSelectedId}
                task={task}
                repoStats={repoStats}
                marketSnap={marketSnap}
                learning={learning}
                paused={paused}
              />
            </Canvas>
          </WebGLErrorBoundary>
        )}
      </div>

      {/* Compact 15-Employee Quick Inspector Strip (Zero text inputs!) */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
        {agents.map((ag) => {
          const st = ag.state?.status || "IDLE";
          const col = STATUS_COLORS[st] || "#64748b";
          const isSel = selectedId === ag.id;
          return (
            <button
              key={ag.id}
              type="button"
              onClick={() => setSelectedId(isSel ? null : ag.id)}
              title={`${ag.name} (${ag.department}) — ${ag.state?.lastAction || "Idle"}`}
              style={{
                padding: "2px 7px", borderRadius: 5, fontSize: "0.6rem", fontWeight: 800, cursor: "pointer",
                border: `1px solid ${isSel ? "#facc15" : `${col}55`}`,
                background: isSel ? "rgba(250,204,21,0.16)" : "rgba(6,9,19,0.8)",
                color: isSel ? "#fde047" : col, fontFamily: "ui-monospace, monospace",
              }}
            >
              {ag.name.split(" ")[0]}:{st.slice(0, 4)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
