import { Component, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import HumanoidRig, { formatStatusBadge } from "./HumanoidRig.jsx";
import OfficeArchitecture from "./OfficeArchitecture.jsx";
import OfficeMinimap from "./OfficeMinimap.jsx";
import { StudioHdriLighting, StudioParticleSystem, VolumetricLightShafts } from "./StudioAtmosphere.jsx";
import { clampWalkthroughCamera, nearestWalkableWorld, ROOM_BY_ID, ROOM_LAYOUT } from "./officeNav.js";

const COLOR_GRADES = {
  CINEMA: { label: "CINEMA", exposure: 1.12, filter: "contrast(1.06) saturate(1.12)", vignette: 0.28 },
  NATURAL: { label: "NATURAL", exposure: 1.18, filter: "none", vignette: 0.12 },
  VIVID: { label: "VIVID", exposure: 1.22, filter: "contrast(1.09) saturate(1.24)", vignette: 0.18 },
  NOIR: { label: "NOIR", exposure: 1.04, filter: "contrast(1.18) saturate(0.72) brightness(0.96)", vignette: 0.42 },
};
const COLOR_GRADE_KEYS = Object.keys(COLOR_GRADES);

/**
 * Primary Full-Width Explorable 3D AI Company Building & Campus
 * (`EngineeringStudioCanvas.jsx`)
 *
 * Camera Modes:
 *   - EXTERIOR: Complete glass headquarters from outside with landscape, trees, canopy & sky
 *   - ARCH: Elevated cutaway architectural view of all 14 rooms & 20 employees
 *   - WALK: First-person interior walkthrough (WASD / Arrow keys + drag mouse look + wall collision)
 *   - ROOM: Smooth fly-in inspection of any selected room
 *   - FOLLOW: Smooth tracking camera following any selected employee while they walk/work
 */

const MEETING_SEATS = [
  [-1.05, 0, 6.55], [0, 0, 6.55], [1.05, 0, 6.55], [2.05, 0, 7.6],
  [-1.05, 0, 8.65], [0, 0, 8.65], [1.05, 0, 8.65], [-2.05, 0, 7.6],
];

const ROAM_HOTSPOTS = [
  [4.8, 8.65], // Coffee lounge front
  [-4.8, 8.65], // Reception front
  [0, -2.95], // Atrium holo strategy core
  [-4.5, 0.9], // Central west corridor
  [4.5, 0.9], // Central east corridor
  [0, 5.1], // Executive approach hallway
];

const DEFAULT_ROLES = [
  { id: "CHIEF_ORCHESTRATOR", name: "Astra", title: "Chief Orchestrator", department: "Executive Office", room: "EXECUTIVE_HQ", coatColor: "#b45309", accentColor: "#f59e0b", offset: [-2.05, 0.0] },
  { id: "MARKET_ANALYST", name: "Pulse", title: "Market Analyst", department: "Market Intelligence", room: "MARKET_FLOOR", coatColor: "#0369a1", accentColor: "#38bdf8", offset: [0, 0.34] },
  { id: "MACRO_NEWS_ANALYST", name: "Atlas", title: "Macro & FII/DII", department: "Market Intelligence", room: "MACRO_ROOM", coatColor: "#0284c7", accentColor: "#7dd3fc", offset: [0, 0.34] },
  { id: "OPTIONS_FLOW_ANALYST", name: "Flow", title: "Options Flow", department: "Market Intelligence", room: "OPTIONS_ROOM", coatColor: "#0c4a6e", accentColor: "#0ea5e9", offset: [0, 0.34] },
  { id: "SMC_ANALYST", name: "Apex", title: "SMC Analyst", department: "Market Intelligence", room: "SMC_LAB", coatColor: "#0e7490", accentColor: "#22d3ee", offset: [0, 0.34] },
  { id: "STRATEGY_RESEARCHER", name: "Quanta", title: "Strategy Researcher", department: "Quant Research", room: "RESEARCH_LIBRARY", coatColor: "#1d4ed8", accentColor: "#60a5fa", offset: [-1.28, 0.34] },
  { id: "STRATEGY_OPTIMIZER", name: "Tuner", title: "Strategy Optimizer", department: "Quant Research", room: "RESEARCH_LIBRARY", coatColor: "#2563eb", accentColor: "#93c5fd", offset: [1.28, 0.34] },
  { id: "BACKTEST_ENGINEER", name: "Forge", title: "Backtest Engineer", department: "Quant Research", room: "BACKTEST_LAB", coatColor: "#5b21b6", accentColor: "#a78bfa", offset: [-1.28, 0.34] },
  { id: "ML_SCIENTIST", name: "Neuron", title: "ML Scientist", department: "Quant Research", room: "ML_LAB", coatColor: "#6d28d9", accentColor: "#c4b5fd", offset: [0, 0.34] },
  { id: "INDEPENDENT_VALIDATOR", name: "Proof", title: "Validator", department: "Quant Research", room: "BACKTEST_LAB", coatColor: "#4c1d95", accentColor: "#8b5cf6", offset: [1.28, 0.34], canVetoCandidate: true },
  { id: "RISK_OFFICER", name: "Guardian", title: "Risk Officer", department: "Risk Management", room: "RISK_ROOM", coatColor: "#be123c", accentColor: "#fb7185", offset: [-1.28, 0.34], canVetoCandidate: true },
  { id: "PAPER_TRADING_SUPERVISOR", name: "Vault", title: "Paper Supervisor", department: "Risk Management", room: "RISK_ROOM", coatColor: "#9f1239", accentColor: "#fda4af", offset: [1.28, 0.34] },
  { id: "DATA_ENGINEER", name: "Schema", title: "Data Engineer", department: "Data & Platform", room: "DATA_CENTRE", coatColor: "#0f766e", accentColor: "#2dd4bf", offset: [0, 0.34] },
  { id: "SRE_MONITOR", name: "Beacon", title: "SRE Monitor", department: "Data & Platform", room: "NOC_ROOM", coatColor: "#115e59", accentColor: "#5eead4", offset: [-1.28, 0.34] },
  { id: "SECURITY_AUDITOR", name: "Cipher", title: "Security Auditor", department: "Data & Platform", room: "NOC_ROOM", coatColor: "#134e4a", accentColor: "#99f6e4", offset: [1.28, 0.34], canVetoCandidate: true },
  { id: "SOFTWARE_ARCHITECT", name: "Blueprint", title: "Architect", department: "Engineering", room: "DEV_FLOOR", coatColor: "#1e3a8a", accentColor: "#facc15", offset: [-1.28, 0.34] },
  { id: "BACKEND_DEVELOPER", name: "Builder", title: "Backend Dev", department: "Engineering", room: "DEV_FLOOR", coatColor: "#047857", accentColor: "#10b981", offset: [1.28, 0.34] },
  { id: "FRONTEND_DEVELOPER", name: "Pixel", title: "Frontend Dev", department: "Engineering", room: "FRONTEND_STUDIO", coatColor: "#059669", accentColor: "#34d399", offset: [0, 0.34] },
  { id: "QA_SECURITY_REVIEWER", name: "Hawk", title: "QA Reviewer", department: "Engineering", room: "QA_RELEASE_ROOM", coatColor: "#7e22ce", accentColor: "#c084fc", offset: [-1.65, 0.34], canVetoCandidate: true },
  { id: "GITOPS_RELEASE_ENGINEER", name: "Shipper", title: "GitOps Engineer", department: "Engineering", room: "QA_RELEASE_ROOM", coatColor: "#6b21a8", accentColor: "#e879f9", offset: [1.65, 0.34] },
];

const STATUS_COLORS = {
  IDLE: "#64748b", PENDING: "#94a3b8", RESEARCHING: "#60a5fa", ANALYZING: "#38bdf8",
  CODING: "#10b981", BACKTESTING: "#a78bfa", REVIEWING: "#facc15", PAUSING: "#fbbf24",
  PAUSED: "#f59e0b", BLOCKED: "#fb7185", COMPLETED: "#2dd4bf", CANCELLED: "#ef4444",
};

class WebGLErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError: false }; }
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch() { this.props.onFallback?.(); }
  render() { return this.state.hasError ? this.props.fallback : this.props.children; }
}

function WalkthroughRig({ active, camResetKey }) {
  const { gl, get } = useThree();
  const keysRef = useRef({});
  const yawRef = useRef(0);
  const pitchRef = useRef(-0.04);
  const draggingRef = useRef(false);
  const lastMouseRef = useRef([0, 0]);
  const posRef = useRef([0, 1.62, 16.5]);
  const dirVecRef = useRef(new THREE.Vector3());

  useEffect(() => {
    if (!active) return undefined;
    posRef.current = [0, 1.62, 15.8];
    yawRef.current = 0;
    pitchRef.current = -0.04;
    keysRef.current = {};

    const onDown = (e) => { draggingRef.current = true; lastMouseRef.current = [e.clientX, e.clientY]; };
    const onUp = () => { draggingRef.current = false; };
    const onBlur = () => { keysRef.current = {}; draggingRef.current = false; };
    const onVis = () => { if (document.hidden) { keysRef.current = {}; draggingRef.current = false; } };
    const onMove = (e) => {
      if (!draggingRef.current) return;
      const dx = e.clientX - lastMouseRef.current[0];
      const dy = e.clientY - lastMouseRef.current[1];
      lastMouseRef.current = [e.clientX, e.clientY];
      yawRef.current -= dx * 0.004;
      pitchRef.current = Math.max(-0.55, Math.min(0.45, pitchRef.current - dy * 0.003));
    };
    const onKeyDown = (e) => { keysRef.current[e.key.toLowerCase()] = true; };
    const onKeyUp = (e) => { keysRef.current[e.key.toLowerCase()] = false; };

    const dom = gl.domElement;
    dom.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      keysRef.current = {};
      draggingRef.current = false;
      dom.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [active, gl, camResetKey]);

  useFrame((_st, rawDelta) => {
    if (!active) return;
    const dt = Math.min(0.05, rawDelta || 0.016);
    const k = keysRef.current;
    const forward = (k.w || k.arrowup ? 1 : 0) - (k.s || k.arrowdown ? 1 : 0);
    const strafe = (k.d || k.arrowright ? 1 : 0) - (k.a || k.arrowleft ? 1 : 0);
    const speed = 5.4 * dt;
    const sinY = Math.sin(yawRef.current);
    const cosY = Math.cos(yawRef.current);
    const nextX = posRef.current[0] + (-sinY * forward + cosY * strafe) * speed;
    const nextZ = posRef.current[2] + (-cosY * forward - sinY * strafe) * speed;
    const [cx, cz] = clampWalkthroughCamera([nextX, nextZ], [posRef.current[0], posRef.current[2]]);
    posRef.current = [cx, 1.62, cz];

    const cam = get().camera;
    cam.position.set(cx, 1.62, cz);
    const dir = dirVecRef.current.set(-sinY * Math.cos(pitchRef.current), Math.sin(pitchRef.current), -cosY * Math.cos(pitchRef.current));
    cam.lookAt(cx + dir.x * 5, 1.62 + dir.y * 5, cz + dir.z * 5);
  });

  return null;
}

function ColorGradingController({ exposure = 1.12 }) {
  const { get } = useThree();
  useEffect(() => {
    const gl = get().gl;
    if (gl && "toneMappingExposure" in gl) {
      gl.toneMappingExposure = exposure;
    }
  }, [get, exposure]);
  return null;
}

const BEAM_COLORS = {
  FINDING: "#38bdf8",
  TASK_HANDOFF: "#f59e0b",
  DISAGREEMENT: "#fb7185",
  REVIEW: "#c084fc",
};

function CommsArc({ from, to, color = "#34d399", phaseOffset = 0 }) {
  const packetRef = useRef(null);
  const ptVecRef = useRef(new THREE.Vector3());
  const fx = Number(from?.[0] ?? 0);
  const fz = Number(from?.[1] ?? 0);
  const tx = Number(to?.[0] ?? 0);
  const tz = Number(to?.[1] ?? 0);
  const { curve, tubeGeo } = useMemo(() => {
    const start = new THREE.Vector3(fx, 1.55, fz);
    const end = new THREE.Vector3(tx, 1.55, tz);
    const dist = start.distanceTo(end);
    const mid = start.clone().lerp(end, 0.5);
    mid.y = 2.0 + Math.min(2.6, dist * 0.22);
    const c = new THREE.QuadraticBezierCurve3(start, mid, end);
    const g = new THREE.TubeGeometry(c, 24, 0.026, 6, false);
    return { curve: c, tubeGeo: g };
  }, [fx, fz, tx, tz]);

  useEffect(() => () => {
    tubeGeo.dispose();
  }, [tubeGeo]);

  useFrame(({ clock }) => {
    if (!packetRef.current) return;
    const t = (clock.getElapsedTime() * 0.65 + phaseOffset) % 1;
    const pt = curve.getPoint(t, ptVecRef.current);
    packetRef.current.position.set(pt.x, pt.y, pt.z);
  });

  return (
    <group>
      <mesh geometry={tubeGeo}>
        <meshBasicMaterial color={color} transparent opacity={0.45} />
      </mesh>
      <mesh ref={packetRef}>
        <sphereGeometry args={[0.095, 10, 10]} />
        <meshStandardMaterial color="#ffffff" emissive={color} emissiveIntensity={1.6} />
      </mesh>
    </group>
  );
}

function LiveCommsBeams({ beams = [] }) {
  if (!beams.length) return null;
  return (
    <group>
      {beams.map((b, i) => (
        <CommsArc key={b.id} from={b.from} to={b.to} color={b.color} phaseOffset={i * 0.21} />
      ))}
    </group>
  );
}

function CameraController({ cameraMode, focusRoomId, selectedId, livePositionsRef, controlsRef, camResetKey }) {
  const { get } = useThree();
  const goalRef = useRef({ pos: [0, 14.5, 20.8], target: [0, 0.8, 0.5], moving: false });

  useEffect(() => {
    if (cameraMode === "WALK") {
      goalRef.current.moving = false;
      return;
    }
    if (cameraMode === "EXTERIOR") {
      goalRef.current = { pos: [20, 11.5, 31], target: [0, 1.5, 0.8], moving: true };
    } else if (cameraMode === "MEETING" || focusRoomId === "MEETING") {
      goalRef.current = { pos: [0, 5.0, 13.5], target: [0, 1.0, 7.6], moving: true };
    } else if (focusRoomId && focusRoomId !== "OVERVIEW" && ROOM_BY_ID[focusRoomId]) {
      const rm = ROOM_BY_ID[focusRoomId];
      goalRef.current = { pos: [rm.pos[0], 5.3, rm.pos[2] + 6.4], target: [rm.pos[0], 1.0, rm.pos[2]], moving: true };
    } else {
      goalRef.current = { pos: [0, 13.8, 19.2], target: [0, 0.8, 0.2], moving: true };
    }
  }, [cameraMode, focusRoomId, camResetKey]);

  useFrame((_st, rawDelta) => {
    if (cameraMode === "WALK") return;
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    const dt = Math.min(0.05, rawDelta || 0.016);
    const alpha = 1 - Math.exp(-5.5 * dt);
    const camPos = get().camera.position;

    if (cameraMode === "FOLLOW" && selectedId && livePositionsRef.current[selectedId]) {
      const [ax, az] = livePositionsRef.current[selectedId];
      camPos.x += (ax - camPos.x) * alpha;
      camPos.y += (5.2 - camPos.y) * alpha;
      camPos.z += (az + 5.8 - camPos.z) * alpha;
      ctrl.target.x += (ax - ctrl.target.x) * alpha;
      ctrl.target.y += (1.1 - ctrl.target.y) * alpha;
      ctrl.target.z += (az - ctrl.target.z) * alpha;
      ctrl.update();
      return;
    }

    const g = goalRef.current;
    if (!g.moving) return;
    camPos.x += (g.pos[0] - camPos.x) * alpha;
    camPos.y += (g.pos[1] - camPos.y) * alpha;
    camPos.z += (g.pos[2] - camPos.z) * alpha;
    ctrl.target.x += (g.target[0] - ctrl.target.x) * alpha;
    ctrl.target.y += (g.target[1] - ctrl.target.y) * alpha;
    ctrl.target.z += (g.target[2] - ctrl.target.z) * alpha;
    ctrl.update();
    if (Math.abs(camPos.x - g.pos[0]) < 0.08 && Math.abs(camPos.y - g.pos[1]) < 0.08 && Math.abs(camPos.z - g.pos[2]) < 0.08) {
      g.moving = false;
    }
  });
  return null;
}

function getStudioLighting(studioTheme = "CORPORATE_DAYLIGHT", lightingMode = "AUTO_IST_CLOCK") {
  let effectiveMode = lightingMode;
  if (lightingMode === "AUTO_IST_CLOCK") {
    const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }).format(new Date()));
    effectiveMode = h >= 18 || h < 6 ? "NIGHT_DESK" : h >= 16 ? "GOLDEN_HOUR" : "DAYLIGHT";
  }
  if (studioTheme === "WARM_ARCHITECTURAL" || effectiveMode === "GOLDEN_HOUR") {
    return { sky: "#9f8772", amb: 0.8, dir: 1.95, dirCol: "#ffe0b8", hemiSky: "#fff3e0", hemiGround: "#6f5946", hemiInt: 0.82, envInt: 0.62, fogFar: 100 };
  }
  if (studioTheme === "SUNSET_TRADING_FLOOR") {
    return { sky: "#5d526e", amb: 0.72, dir: 1.75, dirCol: "#ffd8b8", hemiSky: "#f8e8e0", hemiGround: "#483f54", hemiInt: 0.75, envInt: 0.56, fogFar: 94 };
  }
  if (studioTheme === "SLATE_EXECUTIVE" || effectiveMode === "NIGHT_DESK") {
    return { sky: "#233248", amb: 0.68, dir: 1.55, dirCol: "#dcebff", hemiSky: "#cfe4ff", hemiGround: "#2c3647", hemiInt: 0.7, envInt: 0.55, fogFar: 90 };
  }
  return { sky: "#8bb4d6", amb: 0.85, dir: 2.1, dirCol: "#fff6e8", hemiSky: "#f0f7ff", hemiGround: "#786b5c", hemiInt: 0.92, envInt: 0.65, fogFar: 108 };
}

function LiveOfficeMinimap({ agents, livePositionsRef, focusRoomId, onSelectRoom, meetingParticipants }) {
  const [minimapPos, setMinimapPos] = useState({});
  useEffect(() => {
    const syncTick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (Object.keys(livePositionsRef.current).length) {
        setMinimapPos({ ...livePositionsRef.current });
      }
    };
    const init = setTimeout(syncTick, 0);
    const t = setInterval(syncTick, 1200);
    return () => { clearTimeout(init); clearInterval(t); };
  }, [livePositionsRef]);

  return (
    <OfficeMinimap
      agents={agents}
      livePositions={minimapPos}
      focusRoomId={focusRoomId}
      onSelectRoom={onSelectRoom}
      meetingParticipants={meetingParticipants}
    />
  );
}

function CompanyFloorScene({
  agents, selectedId, onSelect, task, repoStats, marketSnap, learning, signalBundle, strategyCatalogSummary, officeStudio,
  cameraMode, focusRoomId, roofVisible, paused, meetingInfo, latestSpeechByRole, collaboratePosByRole, talkTargetByRole,
  liveBeams, livePositionsRef, camResetKey, highQuality = true, gradeExposure = 1.12,
}) {
  const controlsRef = useRef(null);
  const participantSet = useMemo(() => new Set(meetingInfo?.participants || []), [meetingInfo]);
  const participantIndex = useMemo(() => {
    const m = {};
    (meetingInfo?.participants || []).forEach((rid, idx) => { m[rid] = idx; });
    return m;
  }, [meetingInfo]);

  const homePosByRole = useMemo(() => {
    const map = {};
    for (const ag of agents) {
      const room = ROOM_BY_ID[ag.room] || ROOM_BY_ID.EXECUTIVE_HQ;
      map[ag.id] = [
        room.pos[0] + (ag.offset?.[0] ?? 0),
        0,
        room.pos[2] + (ag.offset?.[1] ?? (ag.room === "EXECUTIVE_HQ" ? 0.9 : 0.35)),
      ];
    }
    return map;
  }, [agents]);

  const handlePos = useCallback((roleId, x, z) => {
    livePositionsRef.current[roleId] = [x, z];
  }, [livePositionsRef]);

  const isExterior = cameraMode === "EXTERIOR";
  const lit = getStudioLighting(officeStudio?.theme, officeStudio?.lightingMode);
  const skyColor = isExterior ? "#8bb4d6" : lit.sky;
  const activeStaffCount = agents.filter((a) => ["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(a.state?.status)).length;

  return (
    <>
      <color attach="background" args={[skyColor]} />
      {/* Smooth exponential volumetric atmospheric fog */}
      <fogExp2 attach="fog" args={[skyColor, isExterior ? 0.009 : 0.011]} />
      {/* Procedural HDRI Studio Lighting Dome (zero external downloads) */}
      <StudioHdriLighting
        studioTheme={officeStudio?.theme}
        lightingMode={officeStudio?.lightingMode}
        intensity={Math.max(0.65, lit.envInt + 0.18)}
      />
      <ColorGradingController exposure={gradeExposure} />
      <ambientLight intensity={isExterior ? 0.72 : lit.amb * 0.75} />
      <directionalLight
        color={lit.dirCol}
        position={[20, 30, 22]}
        intensity={isExterior ? 2.35 : lit.dir + 0.15}
        castShadow
        shadow-mapSize={highQuality ? [2048, 2048] : [1024, 1024]}
        shadow-radius={4}
        shadow-bias={-0.0003}
        shadow-normalBias={0.025}
        shadow-camera-left={-18}
        shadow-camera-right={18}
        shadow-camera-top={18}
        shadow-camera-bottom={-18}
      />
      <hemisphereLight args={[isExterior ? "#f0f7ff" : lit.hemiSky, isExterior ? "#62735c" : lit.hemiGround, isExterior ? 0.95 : lit.hemiInt]} />
      <pointLight position={[0, 3.8, 7.6]} intensity={0.75} color="#ffecc8" distance={18} />
      <pointLight position={[0, 3.8, -5.0]} intensity={0.48} color="#fff4e0" distance={18} />

      {/* Baked soft AO contact shadows under desks, partitions & chairs */}
      <ContactShadows
        position={[0, 0.011, 0.2]}
        opacity={0.38}
        scale={32}
        blur={2.2}
        far={4.5}
        resolution={highQuality ? 512 : 256}
        frames={1}
        color="#060c1a"
      />

      {/* Volumetric Sunbeam / Skylight Shafts + Atmospheric Dust & AI Sparks */}
      <VolumetricLightShafts
        studioTheme={officeStudio?.theme}
        lightingMode={officeStudio?.lightingMode}
        visible={highQuality && !isExterior}
      />
      <StudioParticleSystem
        activeStaffCount={activeStaffCount}
        studioTheme={officeStudio?.theme}
        highQuality={highQuality}
      />

      <OfficeArchitecture
        rooms={ROOM_LAYOUT}
        agents={agents}
        focusRoomId={focusRoomId}
        marketSnap={marketSnap}
        repoStats={repoStats}
        learning={learning}
        meetingInfo={meetingInfo}
        hasWorktree={Boolean(task?.worktreePath)}
        roofVisible={roofVisible}
        showExterior
        signalBundle={signalBundle}
        strategyCatalogSummary={strategyCatalogSummary}
        activeTask={task}
        officeStudio={officeStudio}
        highQuality={highQuality}
      />

      {agents.map((ag) => {
        const homePos = homePosByRole[ag.id] || [0, 0, 0];
        const inMeeting = Boolean(meetingInfo?.active && participantSet.has(ag.id));
        const seatIdx = participantIndex[ag.id] ?? 0;
        const meetingPos = MEETING_SEATS[seatIdx % MEETING_SEATS.length];
        return (
          <HumanoidRig
            key={ag.id}
            agent={ag}
            homePos={homePos}
            meetingPos={meetingPos}
            collaboratePos={collaboratePosByRole?.[ag.id] || null}
            talkTargetPos={talkTargetByRole?.[ag.id] || null}
            inMeeting={inMeeting}
            latestSpeech={latestSpeechByRole[ag.id] || null}
            onPositionUpdate={handlePos}
            selected={selectedId === ag.id}
            onSelect={onSelect}
            paused={paused}
          />
        );
      })}

      <LiveCommsBeams beams={liveBeams} />

      <WalkthroughRig active={cameraMode === "WALK"} camResetKey={camResetKey} />
      {cameraMode !== "WALK" && (
        <OrbitControls
          ref={controlsRef}
          enablePan
          enableDamping
          dampingFactor={0.08}
          maxPolarAngle={Math.PI / 2.04}
          minPolarAngle={0.18}
          minDistance={3.8}
          maxDistance={52}
          target={[0, 0.8, 0.5]}
        />
      )}
      <CameraController
        cameraMode={cameraMode}
        focusRoomId={focusRoomId}
        selectedId={selectedId}
        livePositionsRef={livePositionsRef}
        controlsRef={controlsRef}
        camResetKey={camResetKey}
      />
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
                  <button key={a.id} type="button" onClick={() => onSelect(a.id)} style={{ padding: "3px 6px", borderRadius: 5, fontSize: "0.6rem", fontWeight: 800, cursor: "pointer", border: `1px solid ${selectedId === a.id ? "#facc15" : col}`, background: selectedId === a.id ? "rgba(250,204,21,0.2)" : "rgba(2,6,18,0.85)", color: col, fontFamily: "ui-monospace, monospace" }}>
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
  task, repoStats, marketSnap, learning, workforce, signalBundle = null, strategyCatalogSummary = null,
  onAssignRoleJob, onControlRole, onUpgradeStudio, onCycleStudioTheme, onHireAgent, onRetireAgent, paused,
}) {
  const [viewMode, setViewMode] = useState("3D");
  const [webglFailed, setWebglFailed] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const webglCleanupRef = useRef(null);
  const [theatre, setTheatre] = useState(false);
  const [cameraMode, setCameraMode] = useState("ARCH"); // EXTERIOR | ARCH | WALK | ROOM | FOLLOW
  const [roofVisible, setRoofVisible] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [focusRoomId, setFocusRoomId] = useState("OVERVIEW");
  const [autoCam, setAutoCam] = useState(false);
  const [camResetKey, setCamResetKey] = useState(0);
  const livePositionsRef = useRef({});
  const stageRef = useRef(null);
  const [canvasActive, setCanvasActive] = useState(true);
  const [speechCutoffMs, setSpeechCutoffMs] = useState(0);
  const [roamTargets, setRoamTargets] = useState({});
  const [highQuality, setHighQuality] = useState(true);
  const [colorGrade, setColorGrade] = useState("CINEMA");
  const activeGrade = COLOR_GRADES[colorGrade] || COLOR_GRADES.CINEMA;

  const agents = useMemo(() => {
    if (Array.isArray(workforce?.agents) && workforce.agents.length) return workforce.agents;
    return DEFAULT_ROLES.map((r) => ({ ...r, tools: [], permissions: [], state: { status: "IDLE", lastAction: "Standing by for real task" } }));
  }, [workforce]);

  // Pause WebGL when off-screen or tab is hidden (IntersectionObserver + visibilitychange)
  useEffect(() => {
    const el = stageRef.current;
    let skipped = false;
    const syncActive = () => {
      const hiddenTab = typeof document !== "undefined" && document.hidden;
      setCanvasActive(!hiddenTab && !skipped);
    };
    const onVis = () => syncActive();
    document.addEventListener("visibilitychange", onVis);

    let io = null;
    if (el && typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver((entries) => {
        skipped = !entries.some((e) => e.isIntersecting);
        syncActive();
      }, { rootMargin: "120px" });
      io.observe(el);
    }
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      io?.disconnect();
    };
  }, []);

  useEffect(() => () => {
    webglCleanupRef.current?.();
    webglCleanupRef.current = null;
  }, []);

  // Refresh speech recency cutoff calmly every 4s (skips hidden tabs — zero minimap re-renders!)
  useEffect(() => {
    const syncTick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      setSpeechCutoffMs(Date.now() - 22_000);
    };
    const init = setTimeout(syncTick, 0);
    const t = setInterval(syncTick, 4000);
    return () => { clearTimeout(init); clearInterval(t); };
  }, []);

  // Strict speech bubble cap: top 3 most recent speakers within 22s (+ selected agent within 60s)
  const latestSpeechByRole = useMemo(() => {
    const nowRef = speechCutoffMs + 22_000;
    const recent = [];
    const seen = new Set();
    const msgs = [...(workforce?.messages || [])].reverse();
    for (const m of msgs) {
      if (!m?.senderRoleId || !m?.content || seen.has(m.senderRoleId)) continue;
      const ts = Date.parse(m.ts || "") || 0;
      const isSelectedRecent = m.senderRoleId === selectedId && (speechCutoffMs === 0 || ts >= nowRef - 60_000);
      const isFresh = speechCutoffMs === 0 || ts >= speechCutoffMs;
      if (isSelectedRecent || (isFresh && recent.length < 3)) {
        seen.add(m.senderRoleId);
        recent.push([m.senderRoleId, m.content]);
      }
      if (recent.length >= 4) break;
    }
    return Object.fromEntries(recent);
  }, [workforce?.messages, speechCutoffMs, selectedId]);

  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const messagesRef = useRef(workforce?.messages);
  messagesRef.current = workforce?.messages;

  // Autonomous Living Office Roaming: rotates 2-3 idle employees cleanly along A* corridors
  useEffect(() => {
    if (paused) return undefined;
    let tick = 0;
    const rotate = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const idlePool = (agentsRef.current || []).filter((a) => (a.state?.status || "IDLE") === "IDLE" && a.id !== "CHIEF_ORCHESTRATOR");
      if (idlePool.length < 3) return;
      const picks = {};
      for (let k = 0; k < 2; k += 1) {
        const ag = idlePool[(tick * 3 + k * 5) % idlePool.length];
        const spot = ROAM_HOTSPOTS[(tick + k * 2) % ROAM_HOTSPOTS.length];
        const [wx, wz] = nearestWalkableWorld(spot[0] + (k === 1 ? 0.55 : -0.35), spot[1]);
        picks[ag.id] = [wx, 0, wz];
      }
      tick += 1;
      setRoamTargets(picks);
    };
    const init = setTimeout(rotate, 4500);
    const t = setInterval(rotate, 18_000);
    return () => { clearTimeout(init); clearInterval(t); };
  }, [paused, agents.length]);

  // Direct teammate collaboration walking target (snapped strictly to open walkable corridor!)
  const collaboratePosByRole = useMemo(() => {
    const out = { ...roamTargets };
    const msgs = [...(workforce?.messages || [])].slice(-6);
    for (const m of msgs) {
      if (!m?.senderRoleId || !m?.recipientRoleId || m.recipientRoleId === "BROADCAST") continue;
      const ts = Date.parse(m.ts || "") || 0;
      if (speechCutoffMs > 0 && ts < speechCutoffMs - 3_000) continue;
      const target = agents.find((a) => a.id === m.recipientRoleId);
      if (!target) continue;
      const rm = ROOM_BY_ID[target.room];
      if (!rm) continue;
      const [wx, wz] = nearestWalkableWorld(
        rm.pos[0] + (target.offset?.[0] ?? 0),
        rm.pos[2] + (target.offset?.[1] ?? 0.34) + 0.82
      );
      out[m.senderRoleId] = [wx, 0, wz];
    }
    return out;
  }, [workforce?.messages, speechCutoffMs, agents, roamTargets]);

  // Live animated communication beams & audience facing targets derived from recent wf_messages
  const { liveBeams, talkTargetByRole } = useMemo(() => {
    const cutoff = speechCutoffMs > 0 ? speechCutoffMs - 23_000 : 0;
    const msgs = [...(workforce?.messages || [])].reverse();
    const out = [];
    const talkTargets = {};
    const seenPairs = new Set();
    for (const m of msgs) {
      if (!m?.senderRoleId || !m?.recipientRoleId) continue;
      const ts = Date.parse(m.ts || "") || 0;
      if (cutoff > 0 && ts < cutoff) continue;
      const sender = agents.find((a) => a.id === m.senderRoleId);
      if (!sender) continue;
      const sr = ROOM_BY_ID[sender.room];
      if (!sr) continue;
      if (m.recipientRoleId === "BROADCAST") {
        if (!talkTargets[sender.id]) talkTargets[sender.id] = [0, 7.6];
        continue;
      }
      const recip = agents.find((a) => a.id === m.recipientRoleId);
      if (!recip) continue;
      const rr = ROOM_BY_ID[recip.room];
      if (!rr) continue;
      const rPos = [rr.pos[0] + (recip.offset?.[0] ?? 0), rr.pos[2] + (recip.offset?.[1] ?? 0.35)];
      if (!talkTargets[sender.id]) talkTargets[sender.id] = rPos;
      if (!talkTargets[recip.id]) {
        talkTargets[recip.id] = [sr.pos[0] + (sender.offset?.[0] ?? 0), sr.pos[2] + (sender.offset?.[1] ?? 0.35)];
      }
      const pairKey = `${m.senderRoleId}->${m.recipientRoleId}`;
      if (seenPairs.has(pairKey) || out.length >= 5) continue;
      seenPairs.add(pairKey);
      const sPos = [sr.pos[0] + (sender.offset?.[0] ?? 0), sr.pos[2] + (sender.offset?.[1] ?? 0.35)];
      out.push({
        id: m.messageId || pairKey,
        from: sPos,
        to: rPos,
        color: BEAM_COLORS[m.messageType] || "#34d399",
      });
    }
    return { liveBeams: out, talkTargetByRole: talkTargets };
  }, [workforce?.messages, speechCutoffMs, agents]);

  const officeStudio = workforce?.officeStudio || null;
  const meetingInfo = workforce?.activeMeetings || { active: false, participants: [], conversations: [] };

  // AUTO CAM Live Director: glides smoothly to real active meetings, speakers, or busy devs when enabled
  useEffect(() => {
    if (!autoCam || paused) return undefined;
    const focusLive = () => {
      if (meetingInfo?.active && (meetingInfo.participants || []).length >= 2) {
        setFocusRoomId("MEETING");
        setCameraMode("MEETING");
        return;
      }
      const curAgents = agentsRef.current || [];
      const busyAgent = curAgents.find((a) => ["CODING", "BACKTESTING", "RESEARCHING", "REVIEWING"].includes(a.state?.status));
      if (busyAgent) {
        setSelectedId(busyAgent.id);
        setFocusRoomId(busyAgent.room);
        setCameraMode("FOLLOW");
        return;
      }
      const recentMsg = [...(messagesRef.current || [])].reverse().find((m) => m?.senderRoleId);
      if (recentMsg) {
        const speaker = curAgents.find((a) => a.id === recentMsg.senderRoleId);
        if (speaker) {
          setSelectedId(speaker.id);
          setFocusRoomId(speaker.room);
          setCameraMode("FOLLOW");
        }
      }
    };
    const init = setTimeout(focusLive, 0);
    const iv = setInterval(focusLive, 7_500);
    return () => { clearTimeout(init); clearInterval(iv); };
  }, [autoCam, paused, meetingInfo?.active]);

  const controls = workforce?.controls || { globalPaused: false, emergencyStopped: false, pausedDepartments: [], pausedRoles: [] };
  const buildInfo = workforce?.buildInfo || null;
  const selectedAgent = agents.find((a) => a.id === selectedId) || null;
  const selectedBudget = selectedAgent ? workforce?.budgets?.roles?.[selectedAgent.id] : null;
  const selectedPaused = selectedAgent
    ? controls.globalPaused || controls.emergencyStopped || controls.pausedDepartments?.includes(selectedAgent.department) || controls.pausedRoles?.includes(selectedAgent.id)
    : false;
  const selectedEvents = selectedAgent ? (workforce?.recentEvents || []).filter((ev) => ev.roleId === selectedAgent.id).slice(0, 5) : [];
  const selectedMsgs = selectedAgent ? (workforce?.messages || []).filter((m) => m.senderRoleId === selectedAgent.id || m.recipientRoleId === selectedAgent.id).slice(-4) : [];
  const selectedMemories = selectedAgent ? (workforce?.memories || []).filter((m) => m.roleId === selectedAgent.id || m.scope === "COMPANY").slice(0, 3) : [];

  const activeCount = agents.filter((a) => ["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(a.state?.status || "IDLE")).length;
  const storageLabel = workforce?.storageMode || "SQLite";
  const officeHeight = theatre ? "100vh" : "clamp(500px, 64vh, 720px)";
  const fallbackEl = <Studio2DFallback agents={agents} selectedId={selectedId} onSelect={setSelectedId} heightPx={theatre ? 820 : 520} />;

  const switchMode = (m) => {
    setCameraMode(m);
    if (m === "EXTERIOR") { setRoofVisible(true); setFocusRoomId("OVERVIEW"); }
    else if (m === "ARCH") { setRoofVisible(false); setFocusRoomId("OVERVIEW"); }
    else if (m === "WALK") { setRoofVisible(false); }
  };

  const jumpToRoom = (rid) => {
    setFocusRoomId(rid);
    if (rid === "OVERVIEW") { setCameraMode("ARCH"); setRoofVisible(false); }
    else { setCameraMode("ROOM"); setRoofVisible(false); }
  };

  const wrapperStyle = theatre
    ? { position: "fixed", inset: 0, zIndex: 9999, background: "#030712", display: "flex", flexDirection: "column", padding: 10, boxSizing: "border-box", gap: 6 }
    : { display: "flex", flexDirection: "column", gap: 7 };

  return (
    <div style={wrapperStyle}>
      <div ref={stageRef} style={{ position: "relative", width: "100%", height: officeHeight, flex: theatre ? 1 : undefined, borderRadius: 12, border: "1px solid rgba(56,189,248,0.34)", overflow: "hidden", background: "#0b1628" }}>
        {/* Top Overlay Control Bar */}
        <div style={{ position: "absolute", top: 10, left: 10, right: 10, zIndex: 30, display: "flex", justifyContent: "space-between", alignItems: "center", pointerEvents: "none", gap: 6, flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap", pointerEvents: "auto" }}>
            <div style={{ background: "rgba(9,14,26,0.82)", backdropFilter: "blur(12px)", border: "1px solid rgba(148,163,184,0.28)", borderRadius: 7, padding: "4px 9px", fontSize: "0.64rem", fontWeight: 800, color: "#e2e8f0", fontFamily: "Inter, system-ui, sans-serif", letterSpacing: "0.02em" }}>
              14 ROOMS · {agents.length} AI STAFF ({activeCount} ACTIVE) · {storageLabel}
            </div>
            {buildInfo?.buildId && (
              <div style={{ background: "rgba(9,14,26,0.82)", backdropFilter: "blur(12px)", border: "1px solid rgba(45,212,191,0.38)", borderRadius: 7, padding: "4px 8px", fontSize: "0.62rem", fontWeight: 800, color: "#5eead4", fontFamily: "ui-monospace, monospace" }}>
                BUILD: {buildInfo.buildId}
              </div>
            )}
            {workforce?.autopilot?.enabled && (
              <div style={{ background: "rgba(16,185,129,0.22)", backdropFilter: "blur(12px)", border: "1px solid rgba(52,211,153,0.65)", borderRadius: 7, padding: "4px 8px", fontSize: "0.6rem", fontWeight: 800, color: "#6ee7b7", fontFamily: "Inter, system-ui, sans-serif" }}>
                AUTOPILOT: ON
              </div>
            )}
            {officeStudio?.history?.[0] && (
              <div style={{ background: "rgba(9,14,26,0.82)", backdropFilter: "blur(12px)", border: "1px solid rgba(148,163,184,0.24)", borderRadius: 7, padding: "4px 8px", fontSize: "0.58rem", color: "#cbd5e1", fontFamily: "Inter, system-ui, sans-serif" }}>
                3D Lv.{officeStudio.upgradeLevel}: {officeStudio.history[0].actorName} — {String(officeStudio.history[0].note || "").slice(0, 38)}
              </div>
            )}
            {meetingInfo.active && (
              <button type="button" onClick={() => jumpToRoom("MEETING")} style={{ cursor: "pointer", background: "rgba(245,158,11,0.22)", border: "1px solid #f59e0b", borderRadius: 6, padding: "4px 8px", fontSize: "0.62rem", fontWeight: 900, color: "#fde68a", fontFamily: "ui-monospace, monospace" }}>
                MEETING LIVE ({meetingInfo.participants.length})
              </button>
            )}
            {cameraMode === "WALK" && (
              <div style={{ background: "rgba(16,185,129,0.22)", border: "1px solid #10b981", borderRadius: 6, padding: "4px 8px", fontSize: "0.62rem", fontWeight: 900, color: "#6ee7b7", fontFamily: "ui-monospace, monospace" }}>
                WALK: WASD/ARROWS + DRAG LOOK
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: 4, flexWrap: "wrap", pointerEvents: "auto" }}>
            {[
              { k: "EXTERIOR", l: "EXTERIOR" },
              { k: "ARCH", l: "ARCH VIEW" },
              { k: "MEETING", l: "WAR ROOM" },
              { k: "WALK", l: "WALK WASD" },
            ].map((cm) => (
              <button key={cm.k} type="button" onClick={() => { if (cm.k === "MEETING") jumpToRoom("MEETING"); else switchMode(cm.k); }} style={{ padding: "4px 8px", borderRadius: 6, border: `1px solid ${cameraMode === cm.k || (cm.k === "MEETING" && focusRoomId === "MEETING") ? "#38bdf8" : "rgba(255,255,255,0.2)"}`, background: cameraMode === cm.k || (cm.k === "MEETING" && focusRoomId === "MEETING") ? "rgba(56,189,248,0.24)" : "rgba(5,10,22,0.92)", color: cameraMode === cm.k || (cm.k === "MEETING" && focusRoomId === "MEETING") ? "#7dd3fc" : "#cbd5e1", fontSize: "0.61rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}>
                {cm.l}
              </button>
            ))}
            <button type="button" onClick={() => setRoofVisible((r) => !r)} style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.2)", background: roofVisible ? "rgba(148,163,184,0.26)" : "rgba(5,10,22,0.92)", color: "#e2e8f0", fontSize: "0.61rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}>
              ROOF:{roofVisible ? "ON" : "OFF"}
            </button>
            {onUpgradeStudio && (
              <button type="button" onClick={onUpgradeStudio} style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid rgba(52,211,153,0.55)", background: "rgba(16,185,129,0.18)", color: "#6ee7b7", fontSize: "0.61rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}>
                UPGRADE 3D (Lv.{officeStudio?.upgradeLevel ?? 2})
              </button>
            )}
            {onCycleStudioTheme && (
              <button type="button" onClick={onCycleStudioTheme} style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid rgba(167,139,250,0.45)", background: "rgba(5,10,22,0.92)", color: "#ddd6fe", fontSize: "0.61rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}>
                THEME
              </button>
            )}
            <button
              type="button"
              onClick={() => setColorGrade((g) => COLOR_GRADE_KEYS[(COLOR_GRADE_KEYS.indexOf(g) + 1) % COLOR_GRADE_KEYS.length])}
              style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid rgba(250,204,21,0.45)", background: "rgba(5,10,22,0.92)", color: "#fde68a", fontSize: "0.61rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}
            >
              GRADE: {activeGrade.label}
            </button>
            <button
              type="button"
              onClick={() => setHighQuality((q) => !q)}
              style={{ padding: "4px 8px", borderRadius: 6, border: `1px solid ${highQuality ? "rgba(52,211,153,0.55)" : "rgba(148,163,184,0.4)"}`, background: highQuality ? "rgba(16,185,129,0.2)" : "rgba(5,10,22,0.92)", color: highQuality ? "#6ee7b7" : "#cbd5e1", fontSize: "0.61rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}
            >
              GFX: {highQuality ? "ULTRA" : "ECO"}
            </button>
            {onHireAgent && (
              <>
                <button type="button" onClick={() => onHireAgent("STUDIO_3D_ARTIST")} style={{ padding: "4px 7px", borderRadius: 6, border: "1px solid rgba(52,211,153,0.45)", background: "rgba(5,10,22,0.92)", color: "#6ee7b7", fontSize: "0.59rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}>
                  +3D Artist
                </button>
                <button type="button" onClick={() => onHireAgent("SIGNAL_SCOUT")} style={{ padding: "4px 7px", borderRadius: 6, border: "1px solid rgba(56,189,248,0.45)", background: "rgba(5,10,22,0.92)", color: "#7dd3fc", fontSize: "0.59rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}>
                  +Signal Scout
                </button>
                <button type="button" onClick={() => onHireAgent("OPTIONS_QUANT")} style={{ padding: "4px 7px", borderRadius: 6, border: "1px solid rgba(34,211,238,0.45)", background: "rgba(5,10,22,0.92)", color: "#67e8f9", fontSize: "0.59rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}>
                  +Quant
                </button>
              </>
            )}
            <button type="button" onClick={() => setAutoCam((a) => !a)} style={{ padding: "4px 8px", borderRadius: 6, border: `1px solid ${autoCam ? "#10b981" : "rgba(52,211,153,0.4)"}`, background: autoCam ? "rgba(16,185,129,0.28)" : "rgba(5,10,22,0.92)", color: autoCam ? "#6ee7b7" : "#a7f3d0", fontSize: "0.61rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}>
              {autoCam ? "AUTO CAM: ON" : "AUTO CAM"}
            </button>
            <button type="button" onClick={() => { setAutoCam(false); switchMode("ARCH"); setCamResetKey((k) => k + 1); }} style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.2)", background: "rgba(5,10,22,0.92)", color: "#cbd5e1", fontSize: "0.61rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}>
              RESET CAM
            </button>
            <button type="button" onClick={() => setTheatre((t) => !t)} style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid rgba(250,204,21,0.5)", background: theatre ? "rgba(250,204,21,0.22)" : "rgba(5,10,22,0.92)", color: "#fde047", fontSize: "0.61rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}>
              {theatre ? "EXIT THEATRE" : "THEATRE MODE"}
            </button>
            <button type="button" onClick={() => setViewMode((m) => (m === "3D" ? "2D" : "3D"))} style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid rgba(56,189,248,0.45)", background: "rgba(5,10,22,0.92)", color: "#38bdf8", fontSize: "0.61rem", fontWeight: 900, cursor: "pointer", fontFamily: "ui-monospace, monospace" }}>
              {viewMode === "3D" && !webglFailed ? "3D STUDIO · DRAG/ZOOM" : "2D CLASSIC VIEW"}
            </button>
          </div>
        </div>

        {/* Interactive Floor-Plan Mini-Map (isolated state — zero 3D scene re-renders) */}
        {viewMode === "3D" && !webglFailed && (
          <LiveOfficeMinimap
            agents={agents}
            livePositionsRef={livePositionsRef}
            focusRoomId={focusRoomId}
            onSelectRoom={jumpToRoom}
            meetingParticipants={meetingInfo.participants}
          />
        )}

        {/* Clickable Employee Inspector Drawer */}
        {selectedAgent && (
          <div style={{
            position: "absolute", right: 12, bottom: 12, zIndex: 40, width: 325, maxWidth: "calc(100% - 24px)",
            maxHeight: theatre ? "70vh" : 430, overflowY: "auto",
            background: "rgba(9,14,26,0.94)", backdropFilter: "blur(12px)", border: "1px solid rgba(250,204,21,0.52)", borderRadius: 12,
            padding: 12, fontFamily: "Inter, system-ui, sans-serif", color: "#e2e8f0", boxShadow: "0 12px 34px rgba(0,0,0,0.58)",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 4 }}>
              <strong style={{ color: selectedAgent.accentColor || "#facc15", fontSize: "0.82rem" }}>
                {selectedAgent.name} — {selectedAgent.title || selectedAgent.id}
              </strong>
              <button type="button" onClick={() => { setSelectedId(null); if (cameraMode === "FOLLOW") setCameraMode("ARCH"); }} style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: "0.9rem", fontWeight: 900 }}>×</button>
            </div>
            <div style={{ fontSize: "0.62rem", color: "#94a3b8", marginBottom: 4 }}>
              {selectedAgent.department} · {selectedAgent.room}
              {selectedAgent.canVetoCandidate && <span style={{ color: "#fb7185", fontWeight: 900 }}> · VETO POWER</span>}
              {selectedAgent.isDynamic && <span style={{ color: "#6ee7b7", fontWeight: 900 }}> · HIRED BY {selectedAgent.hiredByRoleId || "ASTRA"}</span>}
            </div>
            {selectedAgent.personality && <div style={{ fontSize: "0.62rem", color: "#cbd5e1", fontStyle: "italic", marginBottom: 5 }}>{selectedAgent.personality}</div>}
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.64rem", marginBottom: 5 }}>
              <span>STATUS: <b style={{ color: STATUS_COLORS[selectedAgent.state?.status] || "#cbd5e1" }}>{selectedPaused ? "PAUSED" : formatStatusBadge(selectedAgent.state?.status || "IDLE", false)}</b></span>
              {selectedBudget && <span>CALLS: {selectedBudget.usedCalls}/{selectedBudget.limitCalls}</span>}
            </div>
            <div style={{ fontSize: "0.63rem", color: "#cbd5e1", background: "rgba(255,255,255,0.04)", borderRadius: 6, padding: "5px 7px", marginBottom: 6 }}>
              {selectedAgent.state?.lastAction || "Standing by"}
              {selectedAgent.state?.currentTaskId && <div style={{ color: "#fde047", fontSize: "0.58rem", marginTop: 2 }}>Task: {selectedAgent.state.currentTaskId}</div>}
              {selectedAgent.state?.lastModel && <div style={{ color: "#7dd3fc", fontSize: "0.58rem", marginTop: 2 }}>Model: {selectedAgent.state.lastModel}</div>}
              {selectedAgent.state?.lastProvider && <div style={{ color: "#93c5fd", fontSize: "0.58rem" }}>Provider: {selectedAgent.state.lastProvider}</div>}
              {selectedAgent.state?.error && <div style={{ color: "#fb7185", fontSize: "0.58rem", marginTop: 2 }}>Blocker: {selectedAgent.state.error}</div>}
              {task?.taskId && task.taskId === selectedAgent.state?.currentTaskId && Array.isArray(task.edits) && task.edits.length > 0 && (
                <div style={{ color: "#34d399", fontSize: "0.58rem", marginTop: 2 }}>
                  Files Modified: {task.edits.map((e) => e.relPath).slice(0, 4).join(", ")}
                </div>
              )}
              {task?.taskId && task.taskId === selectedAgent.state?.currentTaskId && Array.isArray(task.steps) && task.steps.length > 0 && (
                <div style={{ color: "#cbd5e1", fontSize: "0.57rem", marginTop: 2 }}>
                  Steps: {task.steps.filter((s) => s.status === "COMPLETED").length}/{task.steps.length} done
                </div>
              )}
            </div>

            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 6 }}>
              <button type="button" onClick={() => setCameraMode(cameraMode === "FOLLOW" ? "ARCH" : "FOLLOW")} style={{ padding: "4px 6px", borderRadius: 5, border: "1px solid rgba(167,139,250,0.5)", background: cameraMode === "FOLLOW" ? "rgba(167,139,250,0.28)" : "rgba(167,139,250,0.12)", color: "#ddd6fe", fontSize: "0.6rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
                {cameraMode === "FOLLOW" ? "UNFOLLOW" : "FOLLOW"}
              </button>
              {onAssignRoleJob && (
                <button type="button" onClick={() => onAssignRoleJob(selectedAgent.id, `${selectedAgent.name} on-demand check`)} style={{ flex: 1, padding: "4px 6px", borderRadius: 5, border: "1px solid rgba(56,189,248,0.5)", background: "rgba(56,189,248,0.16)", color: "#7dd3fc", fontSize: "0.6rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
                  ASSIGN TASK
                </button>
              )}
              {onControlRole && !selectedPaused && (
                <button type="button" onClick={() => onControlRole(selectedAgent.id, "pause")} style={{ padding: "4px 7px", borderRadius: 5, border: "1px solid rgba(245,158,11,0.5)", background: "rgba(245,158,11,0.16)", color: "#fde68a", fontSize: "0.6rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
                  PAUSE
                </button>
              )}
              {onControlRole && selectedPaused && (
                <button type="button" onClick={() => onControlRole(selectedAgent.id, "resume")} style={{ padding: "4px 7px", borderRadius: 5, border: "1px solid rgba(16,185,129,0.5)", background: "rgba(16,185,129,0.16)", color: "#6ee7b7", fontSize: "0.6rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
                  RESUME
                </button>
              )}
              {onControlRole && (
                <button type="button" onClick={() => onControlRole(selectedAgent.id, "stop")} style={{ padding: "4px 7px", borderRadius: 5, border: "1px solid rgba(251,113,133,0.5)", background: "rgba(251,113,133,0.16)", color: "#fda4af", fontSize: "0.6rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
                  STOP
                </button>
              )}
              {selectedAgent.isDynamic && onRetireAgent && (
                <button type="button" onClick={() => { onRetireAgent(selectedAgent.id); setSelectedId(null); }} style={{ padding: "4px 7px", borderRadius: 5, border: "1px solid rgba(239,68,68,0.6)", background: "rgba(127,29,29,0.28)", color: "#fca5a5", fontSize: "0.6rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}>
                  RETIRE
                </button>
              )}
            </div>

            {selectedMsgs.length > 0 && (
              <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 5, marginBottom: 5 }}>
                <div style={{ fontSize: "0.58rem", color: "#38bdf8", fontWeight: 900, marginBottom: 2 }}>CONVERSATIONS</div>
                {selectedMsgs.map((m) => (
                  <div key={m.messageId} style={{ fontSize: "0.58rem", color: "#cbd5e1", marginTop: 2, lineHeight: 1.3 }}>
                    <b style={{ color: "#7dd3fc" }}>{m.messageType}</b> {m.senderRoleId}→{m.recipientRoleId}: {String(m?.content || "").slice(0, 90)}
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
                  <div key={m.id || m.ts || m.content} style={{ fontSize: "0.58rem", color: "#cbd5e1", marginTop: 1 }}>{String(m?.content || "").slice(0, 95)}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Always-Visible Primary Motive Strip */}
        {viewMode === "3D" && !webglFailed && (
          <div style={{
            position: "absolute",
            bottom: 10,
            left: 234,
            right: selectedAgent ? 348 : 12,
            zIndex: 31,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            padding: "5px 10px",
            borderRadius: 9,
            background: "rgba(9,14,26,0.82)",
            backdropFilter: "blur(12px)",
            border: "1px solid rgba(56,189,248,0.32)",
            boxShadow: "0 6px 20px rgba(0,0,0,0.35)",
            fontFamily: "Inter, system-ui, sans-serif",
            pointerEvents: "none",
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
              <span style={{ padding: "2px 6px", borderRadius: 999, background: "rgba(16,185,129,0.22)", border: "1px solid rgba(52,211,153,0.5)", color: "#6ee7b7", fontSize: "0.58rem", fontWeight: 900, letterSpacing: "0.06em", flexShrink: 0 }}>
                MOTIVE
              </span>
              <span style={{ fontSize: "0.64rem", color: "#e2e8f0", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {workforce?.charter?.primaryMotive || "Live-verified NIFTY / BANKNIFTY / SENSEX signals · fresh dynamic data"}
              </span>
            </div>
            {workforce?.recentEvents?.[0]?.message && (
              <span style={{ fontSize: "0.58rem", color: "#93c5fd", maxWidth: 260, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontFamily: "ui-monospace, monospace" }}>
                LIVE: {workforce.recentEvents[0].message}
              </span>
            )}
            {signalBundle?.bestSignal && (
              <span style={{
                padding: "2px 7px",
                borderRadius: 999,
                fontSize: "0.6rem",
                fontWeight: 900,
                fontFamily: "ui-monospace, monospace",
                flexShrink: 0,
                background: signalBundle.bestSignal.action?.startsWith("BUY") ? "rgba(16,185,129,0.25)" : "rgba(250,204,21,0.18)",
                border: `1px solid ${signalBundle.bestSignal.action?.startsWith("BUY") ? "rgba(52,211,153,0.65)" : "rgba(250,204,21,0.48)"}`,
                color: signalBundle.bestSignal.action?.startsWith("BUY") ? "#6ee7b7" : "#fde68a",
              }}>
                {signalBundle.bestSignal.symbol} {signalBundle.bestSignal.action}
              </span>
            )}
          </div>
        )}

        {viewMode === "2D" || webglFailed ? fallbackEl : (
          <WebGLErrorBoundary fallback={fallbackEl} onFallback={() => setWebglFailed(true)}>
            <div style={{ width: "100%", height: "100%", position: "relative", filter: activeGrade.filter }}>
              <Canvas
                frameloop={canvasActive && !paused && !contextLost ? "always" : "demand"}
                shadows="soft"
                dpr={highQuality ? [1, 1.5] : [1, 1.1]}
                camera={{ position: [0, 13.8, 19.2], fov: 40 }}
                gl={{ antialias: true, powerPreference: "high-performance", toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: activeGrade.exposure }}
                onCreated={({ gl }) => {
                  const canvasEl = gl?.domElement;
                  if (!canvasEl) return;
                  const onLost = (e) => { e?.preventDefault?.(); setContextLost(true); };
                  const onRestored = () => { setContextLost(false); };
                  canvasEl.addEventListener("webglcontextlost", onLost);
                  canvasEl.addEventListener("webglcontextrestored", onRestored);
                  webglCleanupRef.current?.();
                  webglCleanupRef.current = () => {
                    canvasEl.removeEventListener("webglcontextlost", onLost);
                    canvasEl.removeEventListener("webglcontextrestored", onRestored);
                  };
                }}
              >
                <CompanyFloorScene
                  agents={agents}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  task={task}
                  repoStats={repoStats}
                  marketSnap={marketSnap}
                  learning={learning}
                  signalBundle={signalBundle}
                  strategyCatalogSummary={strategyCatalogSummary}
                  officeStudio={officeStudio}
                  cameraMode={cameraMode}
                  focusRoomId={focusRoomId}
                  roofVisible={roofVisible}
                  paused={paused || !canvasActive}
                  meetingInfo={meetingInfo}
                  latestSpeechByRole={latestSpeechByRole}
                  collaboratePosByRole={collaboratePosByRole}
                  talkTargetByRole={talkTargetByRole}
                  liveBeams={liveBeams}
                  livePositionsRef={livePositionsRef}
                  camResetKey={camResetKey}
                  highQuality={highQuality}
                  gradeExposure={activeGrade.exposure}
                />
              </Canvas>
              {/* Subtle filmic vignette for color grading depth */}
              <div
                aria-hidden="true"
                style={{
                  position: "absolute",
                  inset: 0,
                  pointerEvents: "none",
                  background: `radial-gradient(ellipse at center, transparent 58%, rgba(2,6,23,${activeGrade.vignette}) 100%)`,
                }}
              />
              {contextLost && (
                <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(2,6,23,0.85)", color: "#fde68a", fontFamily: "ui-monospace, monospace", fontSize: "0.78rem", zIndex: 40 }}>
                  WebGL GPU context interrupted — restoring 3D scene automatically (or toggle 2D CLASSIC VIEW)...
                </div>
              )}
            </div>
          </WebGLErrorBoundary>
        )}
      </div>

      {/* Room Navigation Strip */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
        {[{ id: "OVERVIEW", label: "ALL 14 ROOMS", color: "#38bdf8" }, { id: "MEETING", label: "MEETING ROOM", color: "#f59e0b" }, ...ROOM_LAYOUT].map((rm) => (
          <button key={rm.id} type="button" onClick={() => jumpToRoom(rm.id)} style={{ padding: "2px 7px", borderRadius: 4, fontSize: "0.58rem", fontWeight: 800, cursor: "pointer", border: `1px solid ${focusRoomId === rm.id ? rm.color : "rgba(255,255,255,0.12)"}`, background: focusRoomId === rm.id ? `${rm.color}24` : "rgba(6,9,19,0.78)", color: focusRoomId === rm.id ? rm.color : "#94a3b8", fontFamily: "ui-monospace, monospace" }}>
            {String(rm?.label || rm?.id || "").replace(/^\d+\.\s*/, "")}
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
            <button key={ag.id} type="button" onClick={() => { setSelectedId(isSel ? null : ag.id); if (!isSel) jumpToRoom(ag.room); }} title={`${ag.name} (${ag.title || ag.id} · ${ag.department}) — ${ag.state?.lastAction || "Idle"}`} style={{ padding: "2px 7px", borderRadius: 4, fontSize: "0.59rem", fontWeight: 800, cursor: "pointer", border: `1px solid ${isSel ? "#facc15" : `${col}55`}`, background: isSel ? "rgba(250,204,21,0.16)" : "rgba(6,9,19,0.82)", color: isSel ? "#fde047" : col, fontFamily: "ui-monospace, monospace" }}>
              {ag.name}: {formatStatusBadge(st, false)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
