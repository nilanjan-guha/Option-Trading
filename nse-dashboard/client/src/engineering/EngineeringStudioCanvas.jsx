import { Component, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";

/**
 * Unified 3D Autonomous AI Engineering & Market Control Studio (EngineeringStudioCanvas.jsx)
 *
 * Powered by Three.js + @react-three/fiber + @react-three/drei (with automatic WebGL
 * ErrorBoundary + 2D Isometric fallback & Reduced-Motion toggle).
 *
 * 5 Working Areas driven strictly by live Sentinel telemetry, Market Snapshot,
 * Strategy Learning state, and Engineering Task SSE events:
 *   1. Market Control Wall     (NIFTY / BANKNIFTY / SENSEX + ROI / Vault progress)
 *   2. Research & Repo Bay     (Whole-repo index racks + JSON Shards + Web/Docs Search)
 *   3. Developer Rig & WT Pod  (Agent B terminal + glowing isolated Git Worktree Pod)
 *   4. Testing & Audit Lab     (Automated unit / oxlint / Vite / system_audit racks)
 *   5. Glass Review War-Room   (Agent A <-> Agent B handoff & approval hologram table)
 */

const STATIONS = {
  MARKET_WALL: { x: -5.4, z: -3.2, lookAt: [0, 0.2, 0] },
  RESEARCH_BAY: { x: -5.0, z: 2.8, lookAt: [-5.4, 0.8, 3.2] },
  DEV_DESK: { x: 5.0, z: -2.6, lookAt: [5.6, 0.9, -2.6] },
  WORKTREE_POD: { x: 5.4, z: 2.9, lookAt: [6.0, 0.8, 3.1] },
  TEST_LAB: { x: 0.0, z: -4.0, lookAt: [0, 1.0, -4.6] },
  REVIEW_TABLE: { x: 0.0, z: 1.0, lookAt: [0, 0.7, 0.2] },
  LEAD_DESK: { x: -2.2, z: -0.6, lookAt: [-2.6, 0.8, -0.6] },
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

function resolveAgentTargets({ task, events, dialogue, sentinel }) {
  const tStatus = task?.status || "";
  const latestEv = events?.length ? events[events.length - 1] : null;
  const dlgPhase = dialogue?.phase || "";
  const latestOp = (sentinel?.recentEvents || [])[0] || null;

  let leadKey = "LEAD_DESK";
  let devKey = "DEV_DESK";
  let packet = null;

  if (tStatus === "ANALYZING" || dlgPhase === "READING_ERRORS") {
    leadKey = "MARKET_WALL";
    devKey = "RESEARCH_BAY";
    if (latestEv?.event === "MARKET_CONTEXT") leadKey = "MARKET_WALL";
    else if (["REPO_SEARCH", "FILE_READ", "DOCS_SEARCH"].includes(latestEv?.event)) leadKey = "RESEARCH_BAY";
    packet = { from: "MARKET_WALL", to: "LEAD_DESK", color: "#38bdf8" };
  } else if (tStatus === "PLAN_READY") {
    leadKey = "REVIEW_TABLE";
    devKey = "REVIEW_TABLE";
    packet = { from: "LEAD_DESK", to: "DEV_DESK", color: "#60a5fa" };
  } else if (tStatus === "IMPLEMENTING" || dlgPhase === "SOLVER_PATCHING") {
    leadKey = "LEAD_DESK";
    devKey = task?.worktreePath || latestEv?.event === "WORKTREE" ? "WORKTREE_POD" : "DEV_DESK";
    packet = { from: "DEV_DESK", to: "WORKTREE_POD", color: "#10b981" };
  } else if (tStatus === "TESTING" || latestEv?.event === "TEST_RUN") {
    leadKey = "LEAD_DESK";
    devKey = "TEST_LAB";
    packet = { from: "WORKTREE_POD", to: "TEST_LAB", color: "#a78bfa" };
  } else if (tStatus === "REVIEWING" || tStatus === "AWAITING_APPROVAL") {
    leadKey = "REVIEW_TABLE";
    devKey = "REVIEW_TABLE";
    packet = { from: "TEST_LAB", to: "REVIEW_TABLE", color: "#facc15" };
  } else if (dlgPhase === "WEB_SEARCHING") {
    leadKey = "MARKET_WALL";
    devKey = "RESEARCH_BAY";
    packet = { from: "RESEARCH_BAY", to: "DEV_DESK", color: "#f472b6" };
  } else if (latestOp && !latestOp.ok) {
    leadKey = "TEST_LAB";
    devKey = "RESEARCH_BAY";
    packet = { from: "TEST_LAB", to: "RESEARCH_BAY", color: "#fb7185" };
  }

  return {
    lead: STATIONS[leadKey] || STATIONS.LEAD_DESK,
    dev: STATIONS[devKey] || STATIONS.DEV_DESK,
    leadZone: leadKey,
    devZone: devKey,
    packet,
  };
}

function ArticulatedEngineer({
  target,
  offsetX = 0,
  offsetZ = 0,
  coatColor,
  accentColor,
  label,
  speech,
  busy,
  paused,
}) {
  const rootRef = useRef(null);
  const leftArmRef = useRef(null);
  const rightArmRef = useRef(null);
  const leftLegRef = useRef(null);
  const rightLegRef = useRef(null);
  const headRef = useRef(null);
  const posRef = useRef(new THREE.Vector3((target?.x || 0) + offsetX, 0, (target?.z || 0) + offsetZ));

  useFrame(({ clock }, delta) => {
    if (!rootRef.current) return;
    const t = clock.getElapsedTime();
    const goalX = (target?.x || 0) + offsetX;
    const goalZ = (target?.z || 0) + offsetZ;

    if (!paused) {
      const alpha = Math.min(1, delta * 2.6);
      posRef.current.x = THREE.MathUtils.lerp(posRef.current.x, goalX, alpha);
      posRef.current.z = THREE.MathUtils.lerp(posRef.current.z, goalZ, alpha);
    }

    const dx = goalX - posRef.current.x;
    const dz = goalZ - posRef.current.z;
    const dist = Math.hypot(dx, dz);
    const walking = dist > 0.14 && !paused;

    rootRef.current.position.set(posRef.current.x, walking ? Math.abs(Math.sin(t * 10)) * 0.08 : 0, posRef.current.z);
    if (walking) {
      rootRef.current.rotation.y = Math.atan2(dx, dz);
    }

    const swing = walking ? Math.sin(t * 10) * 0.55 : busy && !paused ? Math.sin(t * 9) * 0.28 : 0;
    if (leftArmRef.current) leftArmRef.current.rotation.x = walking ? -swing : busy && !paused ? -0.55 + swing : -0.15;
    if (rightArmRef.current) rightArmRef.current.rotation.x = walking ? swing : busy && !paused ? -0.55 - swing : -0.15;
    if (leftLegRef.current) leftLegRef.current.rotation.x = walking ? swing : 0;
    if (rightLegRef.current) rightLegRef.current.rotation.x = walking ? -swing : 0;
    if (headRef.current && !paused) {
      headRef.current.rotation.y = Math.sin(t * 1.4) * 0.16;
    }
  });

  useEffect(() => {
    if (rootRef.current) {
      rootRef.current.position.set(posRef.current.x, 0, posRef.current.z);
    }
  }, []);

  return (
    <group ref={rootRef}>
      {/* Shadow ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <ringGeometry args={[0.32, 0.44, 24]} />
        <meshBasicMaterial color={accentColor} transparent opacity={0.45} />
      </mesh>

      {/* Legs */}
      <group ref={leftLegRef} position={[-0.14, 0.46, 0]}>
        <mesh position={[0, -0.22, 0]} castShadow>
          <boxGeometry args={[0.16, 0.46, 0.18]} />
          <meshStandardMaterial color="#0f172a" roughness={0.6} />
        </mesh>
      </group>
      <group ref={rightLegRef} position={[0.14, 0.46, 0]}>
        <mesh position={[0, -0.22, 0]} castShadow>
          <boxGeometry args={[0.16, 0.46, 0.18]} />
          <meshStandardMaterial color="#0f172a" roughness={0.6} />
        </mesh>
      </group>

      {/* Torso */}
      <mesh position={[0, 0.82, 0]} castShadow>
        <boxGeometry args={[0.46, 0.56, 0.28]} />
        <meshStandardMaterial color={coatColor} roughness={0.45} metalness={0.2} />
      </mesh>
      {/* Accent badge / tie */}
      <mesh position={[0, 0.86, 0.15]}>
        <boxGeometry args={[0.11, 0.28, 0.03]} />
        <meshStandardMaterial color={accentColor} emissive={accentColor} emissiveIntensity={0.45} />
      </mesh>

      {/* Arms */}
      <group ref={leftArmRef} position={[-0.31, 0.98, 0]}>
        <mesh position={[0, -0.2, 0]} castShadow>
          <boxGeometry args={[0.13, 0.42, 0.14]} />
          <meshStandardMaterial color={coatColor} roughness={0.5} />
        </mesh>
      </group>
      <group ref={rightArmRef} position={[0.31, 0.98, 0]}>
        <mesh position={[0, -0.2, 0]} castShadow>
          <boxGeometry args={[0.13, 0.42, 0.14]} />
          <meshStandardMaterial color={coatColor} roughness={0.5} />
        </mesh>
      </group>

      {/* Head & visor */}
      <group ref={headRef} position={[0, 1.28, 0]}>
        <mesh castShadow>
          <sphereGeometry args={[0.2, 20, 20]} />
          <meshStandardMaterial color="#eab38f" roughness={0.55} />
        </mesh>
        <mesh position={[0, 0.11, -0.02]}>
          <sphereGeometry args={[0.205, 16, 16, 0, Math.PI * 2, 0, Math.PI * 0.55]} />
          <meshStandardMaterial color="#0b1322" roughness={0.7} />
        </mesh>
        <mesh position={[0, 0.01, 0.17]}>
          <boxGeometry args={[0.24, 0.06, 0.06]} />
          <meshStandardMaterial color={accentColor} emissive={accentColor} emissiveIntensity={0.85} />
        </mesh>
      </group>

      <Html position={[0, 1.72, 0]} center distanceFactor={11} style={{ pointerEvents: "none" }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, fontFamily: "ui-monospace, monospace" }}>
          {speech && (
            <div style={{
              maxWidth: 180,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              background: "rgba(5,10,22,0.92)",
              border: `1px solid ${accentColor}`,
              color: "#f8fafc",
              borderRadius: 6,
              padding: "2px 6px",
              fontSize: 9,
              fontWeight: 700,
              boxShadow: "0 4px 12px rgba(0,0,0,0.45)",
            }}>
              {speech}
            </div>
          )}
          <span style={{
            background: "rgba(2,6,18,0.85)",
            border: `1px solid ${accentColor}66`,
            color: accentColor,
            borderRadius: 4,
            padding: "1px 5px",
            fontSize: 8.5,
            fontWeight: 900,
          }}>
            {label}
          </span>
        </div>
      </Html>
    </group>
  );
}

function DataPacketBeam({ packet, paused }) {
  const ref = useRef(null);
  useFrame(({ clock }) => {
    if (!ref.current || !packet || paused) return;
    const a = STATIONS[packet.from] || STATIONS.LEAD_DESK;
    const b = STATIONS[packet.to] || STATIONS.REVIEW_TABLE;
    const p = (clock.getElapsedTime() * 0.75) % 1;
    ref.current.position.set(
      THREE.MathUtils.lerp(a.x, b.x, p),
      1.25 + Math.sin(p * Math.PI) * 0.7,
      THREE.MathUtils.lerp(a.z, b.z, p)
    );
  });
  if (!packet) return null;
  return (
    <mesh ref={ref}>
      <sphereGeometry args={[0.13, 14, 14]} />
      <meshStandardMaterial color={packet.color} emissive={packet.color} emissiveIntensity={1.6} />
    </mesh>
  );
}

function WorktreePod({ active, branchName, paused }) {
  const ringRef = useRef(null);
  useFrame((_, delta) => {
    if (ringRef.current && active && !paused) {
      ringRef.current.rotation.y += delta * 1.3;
    }
  });
  const col = active ? "#2dd4bf" : "#475569";
  return (
    <group position={[5.9, 0, 3.1]}>
      <mesh position={[0, 0.14, 0]} receiveShadow>
        <cylinderGeometry args={[1.05, 1.15, 0.28, 28]} />
        <meshStandardMaterial color="#0f172a" metalness={0.5} roughness={0.3} />
      </mesh>
      <mesh position={[0, 1.15, 0]}>
        <cylinderGeometry args={[0.88, 0.88, 1.9, 28, 1, true]} />
        <meshStandardMaterial color={col} transparent opacity={active ? 0.22 : 0.1} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={ringRef} position={[0, 1.95, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.92, 0.04, 12, 36]} />
        <meshStandardMaterial color={col} emissive={col} emissiveIntensity={active ? 1.1 : 0.2} />
      </mesh>
      <Html position={[0, 2.35, 0]} center distanceFactor={11} style={{ pointerEvents: "none" }}>
        <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 8.5, fontWeight: 900, color: active ? "#5eead4" : "#94a3b8", background: "rgba(3,7,18,0.86)", padding: "2px 6px", borderRadius: 4, border: `1px solid ${col}66`, whiteSpace: "nowrap" }}>
          {active ? `WORKTREE · ${String(branchName || "").replace("agent/", "")}` : "ISOLATED WORKTREE POD"}
        </div>
      </Html>
    </group>
  );
}

function StudioScene({ task, events, repoStats, dialogue, sentinel, marketSnap, learning, paused }) {
  const { lead, dev, leadZone, devZone, packet } = useMemo(
    () => resolveAgentTargets({ task, events, dialogue, sentinel }),
    [task, events, dialogue, sentinel]
  );

  const indices = Array.isArray(marketSnap?.data) ? marketSnap.data : [];
  const nifty = indices.find((x) => x.symbol === "NIFTY") || indices[0];
  const bn = indices.find((x) => x.symbol === "BANKNIFTY") || indices[1];
  const sx = indices.find((x) => x.symbol === "SENSEX") || indices[2];

  const roi = learning?.state?.bestRoiPct;
  const vaultPct = learning?.vault?.manifest?.vaultProgressPct;

  const lastMsgs = dialogue?.messages || [];
  const taskMsgs = (task?.messages || []).filter((m) => m.sender !== "USER");
  const lastLeadText = [...taskMsgs].reverse().find((m) => m.agentId === "LEAD_ENGINEER")?.text
    || [...lastMsgs].reverse().find((m) => m.sender === "SENTINEL")?.text
    || null;
  const lastDevText = [...taskMsgs].reverse().find((m) => m.agentId === "DEVELOPER")?.text
    || [...lastMsgs].reverse().find((m) => m.sender === "SOLVER")?.text
    || null;

  const testOk = task?.testResults?.ok;
  const hasTests = task?.testResults != null;
  const testColor = !hasTests ? "#a78bfa" : testOk ? "#10b981" : "#f43f5e";
  const holoColor = task?.status === "AWAITING_APPROVAL" ? "#facc15" : task?.status === "COMPLETED" ? "#10b981" : "#38bdf8";

  return (
    <>
      <color attach="background" args={["#050a16"]} />
      <fog attach="fog" args={["#050a16", 14, 34]} />
      <ambientLight intensity={0.75} />
      <directionalLight position={[8, 14, 8]} intensity={1.35} castShadow />
      <pointLight position={[-5.4, 3.2, -3.2]} intensity={1.2} color="#38bdf8" distance={10} />
      <pointLight position={[5.4, 3.0, -2.5]} intensity={1.1} color="#10b981" distance={9} />
      <pointLight position={[0, 3.0, 0.2]} intensity={0.9} color={holoColor} distance={8} />

      {/* Studio Raised Architectural Floor & Zone Pads */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow>
        <boxGeometry args={[15.5, 11.5, 0.08]} />
        <meshStandardMaterial color="#0b1222" roughness={0.75} metalness={0.18} />
      </mesh>
      <gridHelper args={[15, 15, "#1e293b", "#131c2e"]} position={[0, 0.01, 0]} />

      {/* AREA 1: Market Control Room Wall */}
      <group position={[-5.6, 0, -4.1]}>
        <mesh position={[0, 1.35, 0]} castShadow>
          <boxGeometry args={[3.4, 2.5, 0.22]} />
          <meshStandardMaterial color="#0f172a" roughness={0.35} metalness={0.45} />
        </mesh>
        <mesh position={[0, 1.4, 0.13]}>
          <planeGeometry args={[3.1, 2.0]} />
          <meshStandardMaterial color="#031226" emissive="#0284c7" emissiveIntensity={0.35} />
        </mesh>
        <Html position={[0, 1.45, 0.16]} center distanceFactor={10} style={{ pointerEvents: "none" }}>
          <div style={{ width: 175, fontFamily: "ui-monospace, monospace", fontSize: 8.5, color: "#e2e8f0", background: "rgba(2,8,20,0.86)", padding: "5px 7px", borderRadius: 5, border: "1px solid rgba(56,189,248,0.45)" }}>
            <div style={{ color: "#38bdf8", fontWeight: 900, marginBottom: 3 }}>1. MARKET CONTROL WALL</div>
            <div>NIFTY: <b>{nifty?.last ? `₹${nifty.last}` : "--"}</b> <span style={{ color: (nifty?.pChange || 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>{nifty?.pChange != null ? `${nifty.pChange > 0 ? "+" : ""}${Number(nifty.pChange).toFixed(2)}%` : ""}</span></div>
            <div>BNKNF: <b>{bn?.last ? `₹${bn.last}` : "--"}</b> <span style={{ color: (bn?.pChange || 0) >= 0 ? "#00D68F" : "#FF6B6B" }}>{bn?.pChange != null ? `${bn.pChange > 0 ? "+" : ""}${Number(bn.pChange).toFixed(2)}%` : ""}</span></div>
            <div>SNSX: <b>{sx?.last ? `₹${sx.last}` : "--"}</b> · ROI {roi != null ? `${roi}%` : "--"} · V:{vaultPct != null ? `${Number(vaultPct).toFixed(0)}%` : "--"}</div>
          </div>
        </Html>
      </group>

      {/* AREA 2: Research & Whole-Repo Bay (3 Racks + Multi-JSON Shard Telemetry) */}
      <group position={[-5.6, 0, 3.0]}>
        {[-0.9, 0, 0.9].map((dx, idx) => (
          <group key={idx} position={[dx, 0, 0]}>
            <mesh position={[0, 1.05, 0]} castShadow>
              <boxGeometry args={[0.72, 2.1, 0.72]} />
              <meshStandardMaterial color="#111827" roughness={0.4} metalness={0.5} />
            </mesh>
            <mesh position={[0, 1.65, 0.37]}>
              <boxGeometry args={[0.52, 0.14, 0.04]} />
              <meshStandardMaterial
                color={dialogue?.phase === "WEB_SEARCHING" ? "#f472b6" : "#38bdf8"}
                emissive={dialogue?.phase === "WEB_SEARCHING" ? "#f472b6" : "#38bdf8"}
                emissiveIntensity={0.9}
              />
            </mesh>
          </group>
        ))}
        <Html position={[0, 2.45, 0]} center distanceFactor={11} style={{ pointerEvents: "none" }}>
          <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 8.5, fontWeight: 900, color: "#7dd3fc", background: "rgba(3,7,18,0.88)", padding: "2px 6px", borderRadius: 4, border: "1px solid rgba(56,189,248,0.45)", whiteSpace: "nowrap" }}>
            2. REPO &amp; SHARD BAY ({repoStats?.fileCount ?? 0}F / {repoStats?.chunkCount ?? 0}C)
          </div>
        </Html>
      </group>

      {/* AREA 3: Developer Desk + Isolated Worktree Pod */}
      <group position={[5.6, 0, -2.9]}>
        <mesh position={[0, 0.45, 0]} castShadow>
          <boxGeometry args={[2.1, 0.9, 1.0]} />
          <meshStandardMaterial color="#2c1d18" roughness={0.65} />
        </mesh>
        <mesh position={[-0.42, 1.25, -0.2]}>
          <boxGeometry args={[0.75, 0.48, 0.07]} />
          <meshStandardMaterial color="#022c22" emissive="#10b981" emissiveIntensity={0.65} />
        </mesh>
        <mesh position={[0.42, 1.25, -0.2]}>
          <boxGeometry args={[0.75, 0.48, 0.07]} />
          <meshStandardMaterial color="#022c22" emissive="#34d399" emissiveIntensity={0.65} />
        </mesh>
        <Html position={[0, 1.85, 0]} center distanceFactor={11} style={{ pointerEvents: "none" }}>
          <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 8.5, fontWeight: 900, color: "#6ee7b7", background: "rgba(3,7,18,0.88)", padding: "2px 6px", borderRadius: 4, border: "1px solid rgba(16,185,129,0.45)", whiteSpace: "nowrap" }}>
            3. DEVELOPER RIG ({devZone})
          </div>
        </Html>
      </group>
      <WorktreePod active={Boolean(task?.worktreePath)} branchName={task?.branchName} paused={paused} />

      {/* AREA 4: Testing & Verification Lab */}
      <group position={[0, 0, -4.6]}>
        <mesh position={[-0.65, 1.0, 0]} castShadow>
          <boxGeometry args={[0.95, 2.0, 0.78]} />
          <meshStandardMaterial color="#171530" roughness={0.45} metalness={0.4} />
        </mesh>
        <mesh position={[0.65, 1.0, 0]} castShadow>
          <boxGeometry args={[0.95, 2.0, 0.78]} />
          <meshStandardMaterial color="#171530" roughness={0.45} metalness={0.4} />
        </mesh>
        <mesh position={[0, 2.15, 0.25]}>
          <sphereGeometry args={[0.16, 16, 16]} />
          <meshStandardMaterial color={testColor} emissive={testColor} emissiveIntensity={1.2} />
        </mesh>
        <Html position={[0, 2.55, 0]} center distanceFactor={11} style={{ pointerEvents: "none" }}>
          <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 8.5, fontWeight: 900, color: testColor, background: "rgba(3,7,18,0.88)", padding: "2px 6px", borderRadius: 4, border: `1px solid ${testColor}66`, whiteSpace: "nowrap" }}>
            4. TEST &amp; AUDIT LAB {hasTests ? (testOk ? "· PASS" : "· FAIL") : ""}
          </div>
        </Html>
      </group>

      {/* AREA 5: Lead Workstation + Glass Review War-Room Table */}
      <group position={[-2.6, 0, -0.6]}>
        <mesh position={[0, 0.42, 0]} castShadow>
          <boxGeometry args={[1.6, 0.84, 0.85]} />
          <meshStandardMaterial color="#2f221b" roughness={0.65} />
        </mesh>
        <mesh position={[0, 1.15, -0.15]}>
          <boxGeometry args={[1.05, 0.5, 0.08]} />
          <meshStandardMaterial color="#0c1b33" emissive="#38bdf8" emissiveIntensity={0.65} />
        </mesh>
      </group>

      <group position={[0, 0, 0.2]}>
        <mesh position={[0, 0.36, 0]} castShadow>
          <cylinderGeometry args={[0.55, 0.7, 0.72, 24]} />
          <meshStandardMaterial color="#1e293b" metalness={0.4} roughness={0.4} />
        </mesh>
        <mesh position={[0, 0.75, 0]} receiveShadow>
          <cylinderGeometry args={[1.55, 1.55, 0.08, 32]} />
          <meshStandardMaterial color={holoColor} transparent opacity={0.28} metalness={0.5} roughness={0.2} />
        </mesh>
        <mesh position={[0, 1.12, 0]} rotation={[0.4, 0.6, 0]}>
          <boxGeometry args={[0.38, 0.38, 0.38]} />
          <meshStandardMaterial color={holoColor} emissive={holoColor} emissiveIntensity={0.75} wireframe />
        </mesh>
        <Html position={[0, 1.58, 0]} center distanceFactor={11} style={{ pointerEvents: "none" }}>
          <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 8.5, fontWeight: 900, color: holoColor, background: "rgba(3,7,18,0.88)", padding: "2px 7px", borderRadius: 4, border: `1px solid ${holoColor}66`, whiteSpace: "nowrap" }}>
            5. WAR-ROOM TABLE · {task?.status === "AWAITING_APPROVAL" ? "DIFF READY FOR APPROVAL" : leadZone}
          </div>
        </Html>
      </group>

      <DataPacketBeam packet={packet} paused={paused} />

      <ArticulatedEngineer
        target={lead}
        offsetX={-0.38}
        offsetZ={0.18}
        coatColor="#1d4ed8"
        accentColor="#38bdf8"
        label="LEAD · SENTINEL"
        speech={lastLeadText ? lastLeadText.slice(0, 48) : null}
        busy={["ANALYZING", "REVIEWING"].includes(task?.status || "")}
        paused={paused}
      />

      <ArticulatedEngineer
        target={dev}
        offsetX={0.38}
        offsetZ={0.18}
        coatColor="#047857"
        accentColor="#34d399"
        label="DEV · SOLVER"
        speech={lastDevText ? lastDevText.slice(0, 48) : null}
        busy={["IMPLEMENTING", "TESTING"].includes(task?.status || "")}
        paused={paused}
      />

      <OrbitControls
        enablePan={false}
        maxPolarAngle={Math.PI / 2.25}
        minPolarAngle={0.35}
        minDistance={6}
        maxDistance={19}
        target={[0, 0.7, -0.4]}
      />
    </>
  );
}

/** Lightweight classic 2D Isometric fallback when 3D WebGL is disabled or toggled off */
function Studio2DFallback({ task, events, repoStats, dialogue, paused }) {
  const canvasRef = useRef(null);
  const stateRef = useRef({ task, events, repoStats, dialogue, paused });

  useEffect(() => {
    stateRef.current = { task, events, repoStats, dialogue, paused };
  }, [task, events, repoStats, dialogue, paused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let raf = 0;
    const draw = (ms) => {
      raf = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth || 720;
      const h = canvas.clientHeight || 325;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#060c1a";
      ctx.fillRect(0, 0, w, h);

      const st = stateRef.current;
      const zones = [
        { k: "1. MARKET WALL", x: w * 0.17, y: h * 0.24, c: "#38bdf8" },
        { k: "2. REPO & SHARDS", x: w * 0.17, y: h * 0.72, c: "#60a5fa" },
        { k: "4. TEST LAB", x: w * 0.5, y: h * 0.2, c: "#a78bfa" },
        { k: "5. REVIEW TABLE", x: w * 0.5, y: h * 0.56, c: "#facc15" },
        { k: "3. DEV + WORKTREE", x: w * 0.83, y: h * 0.45, c: "#10b981" },
      ];
      for (const z of zones) {
        ctx.strokeStyle = `${z.c}66`;
        ctx.fillStyle = `${z.c}14`;
        ctx.beginPath();
        ctx.roundRect(z.x - 75, z.y - 26, 150, 52, 8);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = z.c;
        ctx.font = "800 10px ui-monospace, monospace";
        ctx.textAlign = "center";
        ctx.fillText(z.k, z.x, z.y + 4);
      }

      const sec = st.paused ? 0 : ms / 1000;
      const lx = w * 0.36 + Math.sin(sec * 1.1) * 14;
      const dx = w * 0.64 - Math.sin(sec * 1.1) * 14;
      for (const ag of [
        { x: lx, y: h * 0.56, c: "#38bdf8", l: "LEAD" },
        { x: dx, y: h * 0.56, c: "#34d399", l: "DEV" },
      ]) {
        ctx.fillStyle = ag.c;
        ctx.beginPath();
        ctx.arc(ag.x, ag.y, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#f8fafc";
        ctx.font = "900 9px ui-monospace, monospace";
        ctx.fillText(ag.l, ag.x, ag.y - 16);
      }
      ctx.fillStyle = "#94a3b8";
      ctx.font = "700 10px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.fillText(
        `2D SAFE MODE · ${st.task?.taskId || "STANDBY"} (${st.task?.status || st.dialogue?.phase || "IDLE"}) · ${st.repoStats?.fileCount ?? 0}F`,
        14,
        h - 12
      );
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={canvasRef} style={{ width: "100%", height: 340, borderRadius: 10, display: "block" }} />;
}

export default function EngineeringStudioCanvas({
  task,
  events,
  repoStats,
  dialogue,
  sentinel,
  marketSnap,
  learning,
  paused,
}) {
  const [viewMode, setViewMode] = useState("3D"); // "3D" | "2D"
  const [webglFailed, setWebglFailed] = useState(false);

  const fallbackEl = (
    <Studio2DFallback task={task} events={events} repoStats={repoStats} dialogue={dialogue} paused={paused} />
  );

  return (
    <div style={{ position: "relative", width: "100%", height: 340, borderRadius: 10, border: "1px solid rgba(56,189,248,0.28)", overflow: "hidden", background: "#050a16" }}>
      <div style={{ position: "absolute", top: 8, right: 8, zIndex: 20, display: "flex", gap: 6 }}>
        <button
          onClick={() => setViewMode((m) => (m === "3D" ? "2D" : "3D"))}
          style={{
            padding: "3px 9px",
            borderRadius: 6,
            border: "1px solid rgba(56,189,248,0.45)",
            background: "rgba(5,10,22,0.86)",
            color: "#38bdf8",
            fontSize: "0.68rem",
            fontWeight: 900,
            cursor: "pointer",
            fontFamily: "ui-monospace, monospace",
          }}
        >
          {viewMode === "3D" && !webglFailed ? "3D STUDIO · DRAG TO ORBIT" : "2D CLASSIC VIEW"}
        </button>
      </div>

      {viewMode === "2D" || webglFailed ? (
        fallbackEl
      ) : (
        <WebGLErrorBoundary fallback={fallbackEl} onFallback={() => setWebglFailed(true)}>
          <Canvas
            shadows
            dpr={[1, 1.5]}
            camera={{ position: [0, 7.6, 9.6], fov: 44 }}
            gl={{ antialias: true, powerPreference: "high-performance" }}
          >
            <StudioScene
              task={task}
              events={events}
              repoStats={repoStats}
              dialogue={dialogue}
              sentinel={sentinel}
              marketSnap={marketSnap}
              learning={learning}
              paused={paused}
            />
          </Canvas>
        </WebGLErrorBoundary>
      )}
    </div>
  );
}
