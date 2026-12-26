import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { getFloorTileTexture, getMonitorTexture, getWhiteboardTexture, getWoodDeskTexture, getWoodSlatTexture } from "./officeTextures.js";

/**
 * Complete Architectural Corporate Office Building & Exterior Campus
 * (`OfficeArchitecture.jsx`)
 *
 * - Exterior campus: landscaped lawn & stone plaza, paved walkways, 14 layered trees,
 *   hedge strips, outdoor bollard lights, glass main entrance canopy + double doors + sign.
 * - Full glass curtain facade with optional Roof Cutaway (`roofVisible`) so users can view
 *   the complete building from outside AND seamlessly enter to inspect all 14 rooms.
 * - Interior room doorways match `officeNav.js` `doorSide` (`north|south|east|west`) so
 *   employees walk cleanly through real doors & corridors without clipping walls.
 */

function Tree({ pos, scale = 1.0 }) {
  return (
    <group position={pos} scale={scale}>
      <mesh position={[0, 1.05, 0]} castShadow>
        <cylinderGeometry args={[0.13, 0.22, 2.1, 12]} />
        <meshStandardMaterial color="#5b4130" roughness={0.92} />
      </mesh>
      <mesh position={[0.24, 1.85, 0.08]} rotation={[0, 0, -0.58]} castShadow>
        <cylinderGeometry args={[0.055, 0.09, 0.85, 8]} />
        <meshStandardMaterial color="#5b4130" roughness={0.92} />
      </mesh>
      <mesh position={[-0.22, 1.75, -0.1]} rotation={[0.2, 0, 0.55]} castShadow>
        <cylinderGeometry args={[0.05, 0.08, 0.8, 8]} />
        <meshStandardMaterial color="#5b4130" roughness={0.92} />
      </mesh>
      <mesh position={[0, 2.75, 0]} castShadow>
        <sphereGeometry args={[1.02, 14, 12]} />
        <meshStandardMaterial color="#2d6a4f" roughness={0.86} />
      </mesh>
      <mesh position={[0.56, 2.55, 0.26]} castShadow>
        <sphereGeometry args={[0.72, 14, 12]} />
        <meshStandardMaterial color="#40916c" roughness={0.84} />
      </mesh>
      <mesh position={[-0.52, 2.5, -0.24]} castShadow>
        <sphereGeometry args={[0.68, 14, 12]} />
        <meshStandardMaterial color="#3a7d5c" roughness={0.86} />
      </mesh>
      <mesh position={[0.14, 3.35, -0.16]} castShadow>
        <sphereGeometry args={[0.66, 14, 12]} />
        <meshStandardMaterial color="#52b788" roughness={0.82} />
      </mesh>
      <mesh position={[-0.18, 2.95, 0.48]} castShadow>
        <sphereGeometry args={[0.58, 14, 12]} />
        <meshStandardMaterial color="#40916c" roughness={0.84} />
      </mesh>
    </group>
  );
}

function BollardLight({ pos }) {
  return (
    <group position={pos}>
      <mesh position={[0, 0.45, 0]} castShadow>
        <cylinderGeometry args={[0.08, 0.1, 0.9, 10]} />
        <meshStandardMaterial color="#1e293b" metalness={0.6} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.92, 0]}>
        <cylinderGeometry args={[0.085, 0.085, 0.14, 10]} />
        <meshStandardMaterial color="#fef3c7" emissive="#fde68a" emissiveIntensity={1.2} />
      </mesh>
    </group>
  );
}

function Workstation({ pos, accent = "#38bdf8", active = false, monitorVariant = "TRADING", deskLamp = true }) {
  const monTex = getMonitorTexture(monitorVariant);
  const deskTex = getWoodDeskTexture();
  return (
    <group position={pos}>
      <mesh position={[0, 0.72, -0.58]} castShadow receiveShadow>
        <boxGeometry args={[1.38, 0.05, 0.66]} />
        <meshStandardMaterial color={deskTex ? "#ffffff" : "#7b5336"} map={deskTex || null} roughness={0.42} metalness={0.08} />
      </mesh>
      {[-0.62, 0.62].map((lx) => (
        <mesh key={lx} position={[lx, 0.35, -0.58]} castShadow>
          <boxGeometry args={[0.042, 0.70, 0.54]} />
          <meshStandardMaterial color="#14181f" roughness={0.48} metalness={0.62} />
        </mesh>
      ))}
      {[-0.30, 0.30].map((mx, i) => (
        <group key={mx} position={[mx, 0.995, -0.77]} rotation={[0, i === 0 ? 0.14 : -0.14, 0]}>
          <mesh castShadow>
            <boxGeometry args={[0.54, 0.32, 0.022]} />
            <meshStandardMaterial color="#0b0f16" roughness={0.28} metalness={0.6} />
          </mesh>
          <mesh position={[0, 0, 0.012]}>
            <planeGeometry args={[0.50, 0.285]} />
            <meshStandardMaterial
              color={monTex ? "#ffffff" : "#0a1628"}
              map={monTex || null}
              emissive={monTex ? "#ffffff" : accent}
              emissiveMap={monTex || null}
              emissiveIntensity={active ? 0.55 : 0.24}
            />
          </mesh>
          <mesh position={[0, -0.195, -0.02]}>
            <boxGeometry args={[0.036, 0.13, 0.036]} />
            <meshStandardMaterial color="#475569" metalness={0.72} roughness={0.3} />
          </mesh>
        </group>
      ))}
      {active && (
        <mesh position={[0, 0.747, -0.56]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.92, 0.26]} />
          <meshBasicMaterial color={accent} transparent opacity={0.12} depthWrite={false} />
        </mesh>
      )}
      {/* Matte-black & warm-brass architectural desk lamp */}
      {deskLamp && (
        <group position={[-0.56, 0.745, -0.69]}>
          <mesh position={[0, 0.01, 0]}>
            <cylinderGeometry args={[0.055, 0.06, 0.02, 12]} />
            <meshStandardMaterial color="#1e293b" metalness={0.7} roughness={0.3} />
          </mesh>
          <mesh position={[0, 0.15, 0]}>
            <cylinderGeometry args={[0.011, 0.013, 0.28, 8]} />
            <meshStandardMaterial color="#b08d57" metalness={0.78} roughness={0.28} />
          </mesh>
          <mesh position={[0.04, 0.28, 0.03]}>
            <coneGeometry args={[0.065, 0.09, 12]} />
            <meshStandardMaterial color="#fef3c7" emissive="#fde68a" emissiveIntensity={active ? 0.75 : 0.35} />
          </mesh>
        </group>
      )}
      {/* Brushed aluminum keyboard + mouse + notepad + mug */}
      <mesh position={[-0.04, 0.752, -0.44]}>
        <boxGeometry args={[0.42, 0.014, 0.13]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.35} metalness={0.62} />
      </mesh>
      <mesh position={[0.25, 0.752, -0.43]}>
        <capsuleGeometry args={[0.018, 0.035, 6, 8]} />
        <meshStandardMaterial color="#1e293b" roughness={0.42} metalness={0.35} />
      </mesh>
      <mesh position={[-0.41, 0.75, -0.44]}>
        <boxGeometry args={[0.17, 0.008, 0.21]} />
        <meshStandardMaterial color="#f1f5f9" roughness={0.85} />
      </mesh>
      <mesh position={[0.50, 0.785, -0.46]}>
        <cylinderGeometry args={[0.033, 0.029, 0.082, 12]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.26} />
      </mesh>
      {/* Ergonomic padded leather swivel chair with armrests & 5-star caster wheels */}
      <group position={[0, 0, 0.04]}>
        <mesh position={[0, 0.44, 0]} castShadow>
          <boxGeometry args={[0.46, 0.065, 0.44]} />
          <meshStandardMaterial color="#1f2937" roughness={0.55} metalness={0.08} />
        </mesh>
        <mesh position={[0, 0.77, 0.20]} castShadow>
          <boxGeometry args={[0.44, 0.58, 0.05]} />
          <meshStandardMaterial color="#1f2937" roughness={0.55} metalness={0.08} />
        </mesh>
        {[-0.23, 0.23].map((ax) => (
          <group key={ax} position={[ax, 0.57, 0.02]}>
            <mesh position={[0, 0, 0]} castShadow>
              <boxGeometry args={[0.042, 0.03, 0.28]} />
              <meshStandardMaterial color="#111827" roughness={0.5} />
            </mesh>
            <mesh position={[0, -0.075, -0.01]}>
              <boxGeometry args={[0.028, 0.14, 0.035]} />
              <meshStandardMaterial color="#475569" metalness={0.7} roughness={0.3} />
            </mesh>
          </group>
        ))}
        <mesh position={[0, 0.22, 0]}>
          <cylinderGeometry args={[0.028, 0.028, 0.42, 8]} />
          <meshStandardMaterial color="#64748b" metalness={0.78} roughness={0.26} />
        </mesh>
        {[0, 1, 2, 3, 4].map((k) => {
          const ang = (k / 5) * Math.PI * 2;
          return (
            <mesh key={k} position={[Math.cos(ang) * 0.16, 0.04, Math.sin(ang) * 0.16]} rotation={[0, -ang, 0]}>
              <boxGeometry args={[0.22, 0.025, 0.03]} />
              <meshStandardMaterial color="#334155" metalness={0.65} />
            </mesh>
          );
        })}
      </group>
    </group>
  );
}

function ReceptionDesk({ pos }) {
  const slatTex = getWoodSlatTexture();
  return (
    <group position={pos}>
      <mesh position={[0, 0.52, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.3, 1.04, 0.72]} />
        <meshStandardMaterial color={slatTex ? "#ffffff" : "#6b472b"} map={slatTex || null} roughness={0.62} />
      </mesh>
      <mesh position={[0, 1.06, 0]} castShadow>
        <boxGeometry args={[2.42, 0.06, 0.82]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.32} metalness={0.1} />
      </mesh>
      <mesh position={[0, 1.24, 0.08]}>
        <boxGeometry args={[0.48, 0.28, 0.025]} />
        <meshStandardMaterial color="#0f172a" emissive="#0284c7" emissiveIntensity={0.4} />
      </mesh>
    </group>
  );
}

function CoffeeLounge({ pos }) {
  return (
    <group position={pos}>
      {/* Espresso counter */}
      <mesh position={[0, 0.48, 0.25]} castShadow receiveShadow>
        <boxGeometry args={[2.1, 0.96, 0.62]} />
        <meshStandardMaterial color="#273244" roughness={0.55} />
      </mesh>
      <mesh position={[0, 0.98, 0.25]}>
        <boxGeometry args={[2.18, 0.05, 0.68]} />
        <meshStandardMaterial color="#d6d3d1" roughness={0.35} />
      </mesh>
      {/* Espresso machine */}
      <mesh position={[-0.42, 1.18, 0.24]} castShadow>
        <boxGeometry args={[0.46, 0.36, 0.34]} />
        <meshStandardMaterial color="#334155" metalness={0.78} roughness={0.25} />
      </mesh>
      {/* Cups */}
      {[0.25, 0.42, 0.58].map((cx) => (
        <mesh key={cx} position={[cx, 1.05, 0.26]}>
          <cylinderGeometry args={[0.04, 0.032, 0.09, 10]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.3} />
        </mesh>
      ))}
      {/* Two compact lounge chairs */}
      {[-0.65, 0.65].map((lx) => (
        <group key={lx} position={[lx, 0, -0.58]}>
          <mesh position={[0, 0.28, 0]} castShadow>
            <boxGeometry args={[0.56, 0.22, 0.52]} />
            <meshStandardMaterial color="#0f766e" roughness={0.85} />
          </mesh>
          <mesh position={[0, 0.52, -0.22]} castShadow>
            <boxGeometry args={[0.56, 0.38, 0.12]} />
            <meshStandardMaterial color="#115e59" roughness={0.85} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function ServerRack({ pos, ledColor = "#2dd4bf" }) {
  return (
    <group position={pos}>
      <mesh position={[0, 1.05, 0]} castShadow>
        <boxGeometry args={[0.72, 2.1, 0.58]} />
        <meshStandardMaterial color="#0a0f1c" roughness={0.45} metalness={0.6} />
      </mesh>
      {[0.4, 0.75, 1.1, 1.45, 1.8].map((y) => (
        <mesh key={y} position={[0, y, 0.295]}>
          <boxGeometry args={[0.56, 0.055, 0.02]} />
          <meshStandardMaterial color={ledColor} emissive={ledColor} emissiveIntensity={0.9} />
        </mesh>
      ))}
    </group>
  );
}

function Planter({ pos }) {
  return (
    <group position={pos}>
      <mesh position={[0, 0.22, 0]} castShadow>
        <cylinderGeometry args={[0.20, 0.15, 0.44, 12]} />
        <meshStandardMaterial color="#334155" roughness={0.7} />
      </mesh>
      <mesh position={[0, 0.56, 0]} castShadow>
        <sphereGeometry args={[0.24, 12, 12]} />
        <meshStandardMaterial color="#15803d" roughness={0.8} />
      </mesh>
    </group>
  );
}

function Whiteboard({ pos, rotY = 0 }) {
  const wbTex = getWhiteboardTexture();
  return (
    <group position={pos} rotation={[0, rotY, 0]}>
      <mesh>
        <boxGeometry args={[1.3, 0.76, 0.04]} />
        <meshStandardMaterial color={wbTex ? "#ffffff" : "#e2e8f0"} map={wbTex || null} roughness={0.3} />
      </mesh>
      <mesh position={[0, 0, -0.025]}>
        <boxGeometry args={[1.38, 0.84, 0.02]} />
        <meshStandardMaterial color="#334155" metalness={0.5} />
      </mesh>
    </group>
  );
}

function HoloStrategyCore({ pos, active = false }) {
  const coreRef = useRef(null);
  const ringRef = useRef(null);
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (coreRef.current) {
      coreRef.current.rotation.y = t * (active ? 0.85 : 0.35);
      coreRef.current.rotation.x = Math.sin(t * 0.6) * 0.2;
      coreRef.current.position.y = 0.78 + Math.sin(t * 1.8) * 0.08;
    }
    if (ringRef.current) {
      ringRef.current.rotation.z = -t * (active ? 0.7 : 0.28);
    }
  });
  return (
    <group position={pos}>
      <mesh position={[0, 0.14, 0]} castShadow>
        <cylinderGeometry args={[0.38, 0.44, 0.28, 24]} />
        <meshStandardMaterial color="#111827" metalness={0.75} roughness={0.28} />
      </mesh>
      <mesh ref={coreRef} position={[0, 0.78, 0]}>
        <icosahedronGeometry args={[0.24, 0]} />
        <meshStandardMaterial
          color={active ? "#38bdf8" : "#0ea5e9"}
          emissive={active ? "#38bdf8" : "#0284c7"}
          emissiveIntensity={active ? 1.1 : 0.5}
          wireframe
        />
      </mesh>
      <mesh position={[0, 0.78, 0]}>
        <octahedronGeometry args={[0.11, 0]} />
        <meshStandardMaterial color="#a7f3d0" emissive="#10b981" emissiveIntensity={active ? 1.2 : 0.6} />
      </mesh>
      <mesh ref={ringRef} position={[0, 0.78, 0]} rotation={[Math.PI / 2.2, 0, 0]}>
        <torusGeometry args={[0.36, 0.015, 8, 32]} />
        <meshStandardMaterial color="#67e8f9" emissive="#22d3ee" emissiveIntensity={active ? 0.95 : 0.45} />
      </mesh>
    </group>
  );
}

function CourtyardReflectingPool({ pos }) {
  const waterMatRef = useRef(null);
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (waterMatRef.current) {
      waterMatRef.current.opacity = 0.72 + Math.sin(t * 2.1) * 0.08;
    }
  });
  return (
    <group position={pos}>
      <mesh position={[0, 0.12, 0]} castShadow receiveShadow>
        <boxGeometry args={[5.4, 0.24, 2.2]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.58} metalness={0.08} />
      </mesh>
      <mesh position={[0, 0.20, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[4.95, 1.75]} />
        <meshPhysicalMaterial
          ref={waterMatRef}
          color="#38bdf8"
          emissive="#0c4a6e"
          emissiveIntensity={0.28}
          roughness={0.08}
          metalness={0.35}
          transparent
          opacity={0.74}
        />
      </mesh>
      {[-3.2, 3.2].map((bx) => (
        <group key={`bench-${bx}`} position={[bx, 0, 0]}>
          <mesh position={[0, 0.34, 0]} castShadow>
            <boxGeometry args={[0.92, 0.08, 0.46]} />
            <meshStandardMaterial color="#8b5a2b" roughness={0.58} />
          </mesh>
          <mesh position={[0, 0.17, 0]}>
            <boxGeometry args={[0.78, 0.32, 0.36]} />
            <meshStandardMaterial color="#334155" metalness={0.65} roughness={0.32} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function AtriumPendantLight({ pos }) {
  return (
    <group position={pos}>
      <mesh position={[0, 0.36, 0]}>
        <cylinderGeometry args={[0.012, 0.012, 0.72, 8]} />
        <meshStandardMaterial color="#b08d57" metalness={0.82} roughness={0.24} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.68, 0.032, 10, 32]} />
        <meshStandardMaterial color="#c8a26a" metalness={0.78} roughness={0.22} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, -0.025, 0]}>
        <torusGeometry args={[0.68, 0.016, 8, 32]} />
        <meshStandardMaterial color="#fef9c3" emissive="#fde68a" emissiveIntensity={0.85} />
      </mesh>
    </group>
  );
}

function GlassWall({ pos, size }) {
  const isWideX = size[0] >= size[2];
  const halfSpan = (isWideX ? size[0] : size[2]) / 2;
  return (
    <group position={pos}>
      <mesh>
        <boxGeometry args={size} />
        <meshPhysicalMaterial color="#dbeafe" transparent opacity={0.14} roughness={0.06} metalness={0.12} />
      </mesh>
      <mesh position={[0, size[1] / 2, 0]}>
        <boxGeometry args={[size[0] + 0.03, 0.055, size[2] + 0.03]} />
        <meshStandardMaterial color="#334155" metalness={0.78} roughness={0.24} />
      </mesh>
      <mesh position={[0, -size[1] / 2 + 0.045, 0]}>
        <boxGeometry args={[size[0] + 0.03, 0.09, size[2] + 0.03]} />
        <meshStandardMaterial color="#334155" metalness={0.78} roughness={0.24} />
      </mesh>
      {[-halfSpan, halfSpan].map((edge) => (
        <mesh key={edge} position={isWideX ? [edge, 0, 0] : [0, 0, edge]}>
          <boxGeometry args={[0.05, size[1] + 0.04, 0.05]} />
          <meshStandardMaterial color="#334155" metalness={0.78} roughness={0.26} />
        </mesh>
      ))}
    </group>
  );
}

function PartitionWallWithOptionalDoor({ side, w, d, color, hasDoor }) {
  const h = 1.9;
  const y = h / 2;
  const doorW = 1.9;

  if (side === "north" || side === "south") {
    const z = side === "north" ? -d / 2 : d / 2;
    if (!hasDoor) return <GlassWall pos={[0, y, z]} size={[w, h, 0.07]} />;
    const segW = Math.max(0.4, (w - doorW) / 2);
    return (
      <group>
        <GlassWall pos={[-(doorW / 2 + segW / 2), y, z]} size={[segW, h, 0.07]} />
        <GlassWall pos={[doorW / 2 + segW / 2, y, z]} size={[segW, h, 0.07]} />
        {/* Sleek brushed aluminum doorway transom + subtle accent hairline */}
        <mesh position={[0, h + 0.025, z]}>
          <boxGeometry args={[doorW + 0.1, 0.07, 0.1]} />
          <meshStandardMaterial color="#1e293b" metalness={0.72} roughness={0.28} />
        </mesh>
        <mesh position={[0, h + 0.005, z + (side === "south" ? 0.055 : -0.055)]}>
          <boxGeometry args={[doorW, 0.024, 0.016]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.22} />
        </mesh>
      </group>
    );
  }
  const x = side === "west" ? -w / 2 : w / 2;
  if (!hasDoor) return <GlassWall pos={[x, y, 0]} size={[0.07, h, d]} />;
  const segD = Math.max(0.4, (d - doorW) / 2);
  return (
    <group>
      <GlassWall pos={[x, y, -(doorW / 2 + segD / 2)]} size={[0.07, h, segD]} />
      <GlassWall pos={[x, y, doorW / 2 + segD / 2]} size={[0.07, h, segD]} />
      <mesh position={[x, h + 0.025, 0]}>
        <boxGeometry args={[0.1, 0.07, doorW + 0.1]} />
        <meshStandardMaterial color="#1e293b" metalness={0.72} roughness={0.28} />
      </mesh>
      <mesh position={[x + (side === "east" ? 0.055 : -0.055), h + 0.005, 0]}>
        <boxGeometry args={[0.016, 0.024, doorW]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.22} />
      </mesh>
    </group>
  );
}

export default function OfficeArchitecture({
  rooms,
  agents,
  focusRoomId,
  marketSnap,
  repoStats,
  learning,
  meetingInfo,
  hasWorktree,
  roofVisible = false,
  showExterior = true,
  signalBundle = null,
  strategyCatalogSummary = null,
  activeTask = null,
  officeStudio = null,
}) {
  const studioTheme = officeStudio?.theme || "CORPORATE_DAYLIGHT";
  const upgradeLevel = Number(officeStudio?.upgradeLevel ?? 2);
  const decor = officeStudio?.decorProps || {};
  const greeneryLevel = Number(decor.greeneryLevel ?? 2);
  const floorTex = getFloorTileTexture(studioTheme);
  const slatTex = getWoodSlatTexture();
  const deskTex = getWoodDeskTexture();
  const indices = Array.isArray(marketSnap?.data) ? marketSnap.data : [];
  const nifty = indices.find((i) => i.symbol === "NIFTY") || indices[0];
  const roi = learning?.state?.bestRoiPct;
  const gScore = signalBundle?.globalScan?.globalScore;
  const gRegime = signalBundle?.globalScan?.regime || "MIXED";
  const bestSig = signalBundle?.bestSignal || null;
  const activeStaffCount = agents.filter((a) => ["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(a.state?.status)).length;

  const treeCoords = [
    [-22, 0, -14], [-24, 0, -4], [-22, 0, 8], [-20, 0, 17],
    [22, 0, -14], [24, 0, -3], [22, 0, 8], [20, 0, 17],
    [-12, 0, -18], [0, 0, -19], [12, 0, -18],
    [-11, 0, 20], [11, 0, 20], [26, 0, 14],
  ];

  return (
    <group>
      {/* Surrounding Corporate Campus Landscape (never a floating slab in blackness!) */}
      {showExterior && (
        <group>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.14, 0]} receiveShadow>
            <planeGeometry args={[86, 76]} />
            <meshStandardMaterial color="#3b6e4c" roughness={0.95} />
          </mesh>
          {/* Warm architectural limestone plaza surrounding headquarters */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.10, 0.8]} receiveShadow>
            <planeGeometry args={[35, 29]} />
            <meshStandardMaterial color="#8e98a6" roughness={0.82} />
          </mesh>
          {/* Main Entrance Paved Walkway */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.09, 17.5]} receiveShadow>
            <planeGeometry args={[7.2, 13.5]} />
            <meshStandardMaterial color="#7b8594" roughness={0.78} />
          </mesh>
          {/* Ornamental Hedge Strips */}
          {[-16.5, 16.5].map((hx) => (
            <mesh key={hx} position={[hx, 0.42, 1.0]} castShadow>
              <boxGeometry args={[0.9, 0.84, 24]} />
              <meshStandardMaterial color="#14532d" roughness={0.88} />
            </mesh>
          ))}
          {treeCoords.map(([x, y, z], i) => (
            <Tree key={i} pos={[x, y, z]} scale={0.88 + (i % 3) * 0.14} />
          ))}
          {[-4.2, 4.2].map((bx) => (
            <group key={bx}>
              <BollardLight pos={[bx, -0.08, 12.6]} />
              <BollardLight pos={[bx, -0.08, 17.4]} />
              <BollardLight pos={[bx, -0.08, 22.0]} />
            </group>
          ))}

          {/* Distant Modern Glass City Skyline Silhouette Ring */}
          {[
            [-36, 9, -28, 7, 18, 6], [-24, 12, -32, 8, 24, 6], [-9, 7, -34, 9, 14, 6],
            [8, 14, -33, 8, 28, 6], [24, 10, -31, 9, 20, 6], [37, 8, -26, 7, 16, 6],
          ].map(([x, y, z, bw, bh, bd], idx) => (
            <mesh key={`sky-${idx}`} position={[x, y - 0.5, z]}>
              <boxGeometry args={[bw, bh, bd]} />
              <meshStandardMaterial color="#4e627a" roughness={0.62} metalness={0.32} />
            </mesh>
          ))}

          {/* Level 5+ Courtyard Stone Benches */}
          {upgradeLevel >= 5 && [-6.5, 6.5].map((bx) => (
            <group key={`bench-${bx}`} position={[bx, 0, 14.2]}>
              <mesh position={[0, 0.28, 0]} castShadow>
                <boxGeometry args={[2.1, 0.14, 0.65]} />
                <meshStandardMaterial color="#cbd5e1" roughness={0.75} />
              </mesh>
              <mesh position={[-0.8, 0.12, 0]}><boxGeometry args={[0.22, 0.24, 0.55]} /><meshStandardMaterial color="#475569" /></mesh>
              <mesh position={[0.8, 0.12, 0]}><boxGeometry args={[0.22, 0.24, 0.55]} /><meshStandardMaterial color="#475569" /></mesh>
            </group>
          ))}

          {/* Sleek Exterior Glass Curtain Facade */}
          <group>
            {/* North facade */}
            <mesh position={[0, 1.65, -10.35]} castShadow>
              <boxGeometry args={[28.6, 3.3, 0.28]} />
              <meshStandardMaterial color="#1e293b" roughness={0.45} metalness={0.38} />
            </mesh>
            {/* West & East glass curtain walls */}
            <mesh position={[-14.2, 1.65, 0.2]}>
              <boxGeometry args={[0.22, 3.3, 21.4]} />
              <meshPhysicalMaterial color="#7dd3fc" transparent opacity={roofVisible ? 0.42 : 0.18} roughness={0.1} metalness={0.25} />
            </mesh>
            <mesh position={[14.2, 1.65, 0.2]}>
              <boxGeometry args={[0.22, 3.3, 21.4]} />
              <meshPhysicalMaterial color="#7dd3fc" transparent opacity={roofVisible ? 0.42 : 0.18} roughness={0.1} metalness={0.25} />
            </mesh>
            {/* South entrance facade framing left & right of grand glass doorway */}
            <mesh position={[-8.8, 1.65, 10.75]} castShadow>
              <boxGeometry args={[11.0, 3.3, 0.25]} />
              <meshPhysicalMaterial color="#93c5fd" transparent opacity={roofVisible ? 0.5 : 0.2} roughness={0.12} metalness={0.3} />
            </mesh>
            <mesh position={[8.8, 1.65, 10.75]} castShadow>
              <boxGeometry args={[11.0, 3.3, 0.25]} />
              <meshPhysicalMaterial color="#93c5fd" transparent opacity={roofVisible ? 0.5 : 0.2} roughness={0.12} metalness={0.3} />
            </mesh>
            {/* Main Entrance Canopy + Company Signage */}
            <mesh position={[0, 3.0, 12.1]} castShadow>
              <boxGeometry args={[7.4, 0.22, 2.8]} />
              <meshStandardMaterial color="#0f172a" roughness={0.35} metalness={0.7} />
            </mesh>
            {[-3.2, 3.2].map((px) => (
              <mesh key={px} position={[px, 1.48, 13.1]} castShadow>
                <cylinderGeometry args={[0.14, 0.16, 2.96, 12]} />
                <meshStandardMaterial color="#475569" metalness={0.7} roughness={0.3} />
              </mesh>
            ))}
            <Html position={[0, 3.65, 12.8]} center distanceFactor={28} zIndexRange={[8, 1]} style={{ pointerEvents: "none" }}>
              <div style={{ fontFamily: "Inter, system-ui, sans-serif", fontSize: 10, fontWeight: 800, letterSpacing: "0.08em", color: "#f8fafc", background: "rgba(15,23,42,0.88)", padding: "3px 12px", borderRadius: 6, border: "1px solid rgba(148,163,184,0.45)", boxShadow: "0 4px 16px rgba(0,0,0,0.28)", whiteSpace: "nowrap" }}>
                AI TRADING &amp; ENGINEERING HQ
              </div>
            </Html>
          </group>
        </group>
      )}

      {/* Main Interior Corporate Floor Slab (clean polished architectural stone, no wireframe grid) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.04, 0.2]} receiveShadow>
        <boxGeometry args={[28.4, 21.1, 0.08]} />
        <meshStandardMaterial color={floorTex ? "#ffffff" : "#cfc8be"} map={floorTex || null} roughness={0.46} metalness={0.08} />
      </mesh>
      {/* Subtle warm wall-sconce accents tucked cleanly along north interior wall */}
      {[-11.2, -3.2, 3.2, 11.2].map((sx) => (
        <mesh key={`sconce-${sx}`} position={[sx, 2.05, -10.05]}>
          <boxGeometry args={[0.38, 0.09, 0.06]} />
          <meshStandardMaterial color="#fef3c7" emissive="#fde68a" emissiveIntensity={0.42} />
        </mesh>
      ))}

      {/* Reception Desk & Breakout Coffee Lounge (off-center so entrance corridor stays clear) */}
      {decor.receptionDesk !== false && <ReceptionDesk pos={[-4.6, 0, 9.55]} />}
      {decor.loungeCoffeeBar !== false && <CoffeeLounge pos={[4.7, 0, 9.55]} />}

      {/* Acoustic walnut wood slat accent walls along north lobby backdrop */}
      {decor.acousticSlats !== false && (
        <>
          <mesh position={[-6.4, 1.5, -10.12]}>
            <boxGeometry args={[4.4, 2.7, 0.08]} />
            <meshStandardMaterial color={slatTex ? "#ffffff" : "#6b472b"} map={slatTex || null} roughness={0.68} />
          </mesh>
          <mesh position={[6.4, 1.5, -10.12]}>
            <boxGeometry args={[4.4, 2.7, 0.08]} />
            <meshStandardMaterial color={slatTex ? "#ffffff" : "#6b472b"} map={slatTex || null} roughness={0.68} />
          </mesh>
        </>
      )}

      {/* Extra studio greenery driven by officeStudio.decorProps.greeneryLevel */}
      {greeneryLevel >= 2 && (
        <>
          <Planter pos={[-6.4, 0, 5.2]} />
          <Planter pos={[6.4, 0, 5.2]} />
        </>
      )}
      {greeneryLevel >= 3 && (
        <>
          <Planter pos={[-6.4, 0, -4.1]} />
          <Planter pos={[6.4, 0, -4.1]} />
        </>
      )}

      {/* Level 3+ Live North-Wall LED Market & Strategy Ticker Ribbon */}
      {upgradeLevel >= 3 && decor.liveTickerRibbon !== false && (
        <group position={[0, 2.38, -10.02]}>
          <mesh>
            <boxGeometry args={[11.6, 0.34, 0.05]} />
            <meshStandardMaterial color="#0b1220" roughness={0.25} metalness={0.6} />
          </mesh>
          <Html position={[0, 0, 0.05]} center distanceFactor={24} zIndexRange={[8, 1]} style={{ pointerEvents: "none" }}>
            <div style={{
              fontFamily: "ui-monospace, monospace",
              fontSize: 8.5,
              fontWeight: 800,
              color: "#e2e8f0",
              background: "rgba(9,14,26,0.88)",
              border: "1px solid rgba(56,189,248,0.45)",
              borderRadius: 5,
              padding: "3px 12px",
              whiteSpace: "nowrap",
              letterSpacing: "0.04em",
            }}>
              <span style={{ color: "#38bdf8" }}>NIFTY {nifty?.last ? `₹${nifty.last}` : "LIVE"}</span>
              <span style={{ margin: "0 8px", color: "#475569" }}>|</span>
              <span style={{ color: gScore > 12 ? "#34d399" : gScore < -12 ? "#fb7185" : "#fde68a" }}>
                GLOBAL {gRegime} {gScore != null ? `${gScore >= 0 ? "+" : ""}${gScore}` : "--"}
              </span>
              <span style={{ margin: "0 8px", color: "#475569" }}>|</span>
              <span style={{ color: "#c4b5fd" }}>STRATS {strategyCatalogSummary?.backtestedCount ?? 0}/{strategyCatalogSummary?.enabledCount ?? 46} BT</span>
              <span style={{ margin: "0 8px", color: "#475569" }}>|</span>
              <span style={{ color: "#6ee7b7" }}>3D STUDIO Lv.{upgradeLevel}</span>
            </div>
          </Html>
        </group>
      )}

      {/* Level 4+ Executive HQ Woven Carpet Rug, Framed Wall Art & Brass Atrium Pendant Rings */}
      {upgradeLevel >= 4 && (
        <>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.022, 7.6]} receiveShadow>
            <planeGeometry args={[4.4, 2.4]} />
            <meshStandardMaterial color="#1f2a44" roughness={0.95} />
          </mesh>
          <mesh position={[-13.95, 1.55, -1.6]} rotation={[0, Math.PI / 2, 0]}>
            <boxGeometry args={[1.6, 0.9, 0.05]} />
            <meshStandardMaterial color="#0f172a" emissive="#38bdf8" emissiveIntensity={0.18} />
          </mesh>
          <mesh position={[13.95, 1.55, 3.2]} rotation={[0, -Math.PI / 2, 0]}>
            <boxGeometry args={[1.6, 0.9, 0.05]} />
            <meshStandardMaterial color="#0f172a" emissive="#10b981" emissiveIntensity={0.18} />
          </mesh>
          {decor.atriumChandeliers !== false && (
            <>
              <AtriumPendantLight pos={[0, 2.9, 7.6]} />
              <AtriumPendantLight pos={[4.7, 2.85, 9.55]} />
            </>
          )}
        </>
      )}

      {/* Level 5+ Floor Data-Flow Conduits & Rotating 3D Holographic Strategy Core */}
      {upgradeLevel >= 5 && decor.dataConduits !== false && (
        <group>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, -0.4]}>
            <planeGeometry args={[0.14, 15.6]} />
            <meshBasicMaterial color={activeStaffCount > 0 ? "#38bdf8" : "#334155"} transparent opacity={activeStaffCount > 0 ? 0.52 : 0.22} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, -1.6]}>
            <planeGeometry args={[16.8, 0.12]} />
            <meshBasicMaterial color={hasWorktree ? "#2dd4bf" : "#38bdf8"} transparent opacity={activeStaffCount > 0 || hasWorktree ? 0.42 : 0.18} />
          </mesh>
          {decor.holoStrategyCore !== false && (
            <HoloStrategyCore pos={[-0.0, 0, 2.3]} active={activeStaffCount > 0 || Boolean(meetingInfo?.active)} />
          )}
        </group>
      )}

      {/* Level 6+ Courtyard Reflecting Pool & Teak Plaza Benches */}
      {showExterior && upgradeLevel >= 6 && decor.courtyardFountain !== false && (
        <CourtyardReflectingPool pos={[0, 0, 17.6]} />
      )}

      {/* Removable Architectural Roof (Exterior View vs Interior Cutaway) */}
      {roofVisible && (
        <group>
          <mesh position={[0, 3.38, 0.2]} castShadow receiveShadow>
            <boxGeometry args={[29.2, 0.28, 22.0]} />
            <meshStandardMaterial color="#1e293b" roughness={0.55} metalness={0.35} />
          </mesh>
          {/* Skylight glass atrium above Executive HQ & QA room */}
          <mesh position={[0, 3.55, 5.2]}>
            <boxGeometry args={[9.5, 0.14, 7.6]} />
            <meshPhysicalMaterial color="#bae6fd" transparent opacity={0.48} roughness={0.08} metalness={0.25} />
          </mesh>
          <mesh position={[0, 3.58, -4.5]}>
            <boxGeometry args={[18, 0.12, 2.5]} />
            <meshStandardMaterial color="#0f172a" metalness={0.6} roughness={0.4} />
          </mesh>
          {/* Recessed architectural ceiling linear lights mounted cleanly inside the roof */}
          {[-6.5, 0, 6.5].map((px) => (
            <mesh key={`rlight-${px}`} position={[px, 3.22, -0.4]}>
              <boxGeometry args={[0.16, 0.04, 14.5]} />
              <meshStandardMaterial color="#fefce8" emissive="#fde68a" emissiveIntensity={0.5} />
            </mesh>
          ))}
        </group>
      )}

      {/* All 14 Glass-Walled Office Interiors with Accurate Doorway Openings */}
      {rooms.map((rm) => {
        const roomAgents = agents.filter((a) => a.room === rm.id);
        const w = rm.size[0];
        const d = rm.size[1];
        const focused = focusRoomId === rm.id;
        const doorSide = rm.doorSide || "south";
        return (
          <group key={rm.id} position={rm.pos}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]} receiveShadow>
              <planeGeometry args={[w, d]} />
              <meshStandardMaterial color={focused ? rm.color : "#475569"} transparent opacity={focused ? 0.22 : 0.14} roughness={0.9} />
            </mesh>
            {["north", "south", "west", "east"].map((side) => (
              <PartitionWallWithOptionalDoor key={side} side={side} w={w} d={d} color={rm.color} hasDoor={doorSide === side} />
            ))}

            <Html position={[0, 2.18, -d / 2 + 0.06]} center distanceFactor={22} zIndexRange={[8, 1]} style={{ pointerEvents: "none" }}>
              <div style={{
                fontFamily: "Inter, system-ui, sans-serif", fontSize: 8.2, fontWeight: 700, color: "#f1f5f9",
                background: "rgba(15,23,42,0.82)", backdropFilter: "blur(4px)", padding: "2px 7px", borderRadius: 5,
                border: focused ? `1px solid ${rm.color}` : "1px solid rgba(255,255,255,0.14)",
                display: "inline-flex", alignItems: "center", gap: 4, whiteSpace: "nowrap",
              }}>
                <span style={{ width: 5, height: 5, borderRadius: "50%", background: rm.color, flexShrink: 0 }} />
                <span>
                  {rm.label}
                  {rm.id === "MARKET_FLOOR" && nifty?.last ? ` · ₹${nifty.last}` : ""}
                  {rm.id === "DATA_CENTRE" ? ` · ${repoStats?.fileCount ?? 0} files` : ""}
                  {rm.id === "BACKTEST_LAB" && roi != null ? ` · ${roi}%` : ""}
                </span>
              </div>
            </Html>

            {rm.id !== "EXECUTIVE_HQ" && roomAgents.map((ag) => (
              <Workstation
                key={ag.id}
                pos={[ag.offset?.[0] ?? 0, 0, ag.offset?.[1] ?? 0.35]}
                accent={rm.color}
                active={["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(ag.state?.status)}
                deskLamp={decor.deskLamps !== false}
                monitorVariant={
                  rm.id === "FRONTEND_STUDIO"
                    ? "STUDIO"
                    : ["DEV_FLOOR", "QA_RELEASE_ROOM", "DATA_CENTRE", "NOC_ROOM", "ML_LAB"].includes(rm.id)
                      ? "CODE"
                      : "TRADING"
                }
              />
            ))}

            {rm.id === "FRONTEND_STUDIO" && focusRoomId === rm.id && (
              <Html position={[-w / 2 + 0.26, 1.32, 0]} center distanceFactor={14} zIndexRange={[8, 1]} style={{ pointerEvents: "none" }}>
                <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 6.8, color: "#ecfdf5", background: "rgba(15,23,42,0.9)", border: "1px solid rgba(52,211,153,0.45)", borderRadius: 4, padding: "3px 6px", lineHeight: 1.3, minWidth: 96, textAlign: "center" }}>
                  <div style={{ color: "#34d399", fontWeight: 900 }}>3D STUDIO Lv.{officeStudio?.upgradeLevel ?? 2}</div>
                  <div>{String(studioTheme).replace(/_/g, " ").slice(0, 18)}</div>
                </div>
              </Html>
            )}

            {(rm.id === "RESEARCH_LIBRARY" || rm.id === "BACKTEST_LAB" || rm.id === "DEV_FLOOR") && (
              <Whiteboard pos={[-w / 2 + 0.14, 1.15, 0]} rotY={Math.PI / 2} />
            )}

            {rm.id === "BACKTEST_LAB" && focusRoomId === rm.id && (
              <Html position={[-w / 2 + 0.24, 1.22, 0]} center distanceFactor={14} zIndexRange={[8, 1]} style={{ pointerEvents: "none" }}>
                <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 7.2, color: "#e2e8f0", background: "rgba(15,23,42,0.9)", border: "1px solid rgba(167,139,250,0.45)", borderRadius: 4, padding: "3px 6px", lineHeight: 1.3, minWidth: 96, textAlign: "center" }}>
                  <div style={{ color: "#c4b5fd", fontWeight: 900 }}>STRATEGY LAB</div>
                  <div>{strategyCatalogSummary?.total || 54} STRATS · {strategyCatalogSummary?.enabledCount ?? "--"} ON</div>
                  <div style={{ color: "#34d399" }}>BT:{strategyCatalogSummary?.backtestedCount ?? 0} VAL:{strategyCatalogSummary?.verified ?? 0}</div>
                </div>
              </Html>
            )}

            {rm.id === "DEV_FLOOR" && focusRoomId === rm.id && (
              <Html position={[-w / 2 + 0.24, 1.22, 0]} center distanceFactor={14} zIndexRange={[8, 1]} style={{ pointerEvents: "none" }}>
                <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 7.2, color: "#e2e8f0", background: "rgba(15,23,42,0.9)", border: "1px solid rgba(56,189,248,0.45)", borderRadius: 4, padding: "3px 6px", lineHeight: 1.3, minWidth: 100, textAlign: "center" }}>
                  <div style={{ color: "#7dd3fc", fontWeight: 900 }}>ENG FLOOR</div>
                  <div>{activeTask?.taskId || "NO ACTIVE TASK"}</div>
                  <div style={{ color: activeTask?.edits?.length ? "#34d399" : "#94a3b8" }}>
                    {activeTask?.status || "IDLE"} · {activeTask?.edits?.length || 0}F
                  </div>
                </div>
              </Html>
            )}

            {(rm.id === "DATA_CENTRE" || rm.id === "NOC_ROOM" || rm.id === "ML_LAB") && (
              <>
                <ServerRack pos={[-w / 2 + 0.50, 0, -d / 2 + 0.44]} ledColor={rm.color} />
                <ServerRack pos={[w / 2 - 0.50, 0, -d / 2 + 0.44]} ledColor={rm.color} />
              </>
            )}

            {rm.id === "EXECUTIVE_HQ" && (
              <group>
                <mesh position={[0, 0.72, 0]} castShadow receiveShadow>
                  <boxGeometry args={[3.2, 0.08, 1.35]} />
                  <meshStandardMaterial color={deskTex ? "#ffffff" : "#6b4428"} map={deskTex || null} roughness={0.36} metalness={0.12} />
                </mesh>
                <mesh position={[0, 0.36, 0]}>
                  <boxGeometry args={[2.0, 0.7, 0.55]} />
                  <meshStandardMaterial color="#111827" roughness={0.5} metalness={0.4} />
                </mesh>
                {/* Conference Chairs around Executive Table */}
                {[-1.1, 0, 1.1].map((cx) => (
                  <group key={`ch-n-${cx}`}>
                    <mesh position={[cx, 0.38, -1.02]} castShadow>
                      <boxGeometry args={[0.42, 0.08, 0.4]} />
                      <meshStandardMaterial color="#1e293b" roughness={0.7} />
                    </mesh>
                    <mesh position={[cx, 0.38, 1.02]} castShadow>
                      <boxGeometry args={[0.42, 0.08, 0.4]} />
                      <meshStandardMaterial color="#1e293b" roughness={0.7} />
                    </mesh>
                  </group>
                ))}
                {/* Live Holographic Table Ring during meetings/huddles */}
                {meetingInfo?.active && (
                  <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.77, 0]}>
                    <ringGeometry args={[0.38, 0.56, 32]} />
                    <meshBasicMaterial color="#38bdf8" transparent opacity={0.75} />
                  </mesh>
                )}
                {/* Wall presentation screen on south glass backdrop showing LIVE Global & Signal state */}
                <mesh position={[0, 1.42, d / 2 - 0.16]}>
                  <boxGeometry args={[3.1, 1.24, 0.06]} />
                  <meshStandardMaterial color="#020617" metalness={0.65} roughness={0.22} />
                </mesh>
                <mesh position={[0, 1.42, d / 2 - 0.2]} rotation={[0, Math.PI, 0]}>
                  <planeGeometry args={[2.9, 1.06]} />
                  <meshStandardMaterial color="#071324" emissive={meetingInfo?.active ? "#38bdf8" : "#0ea5e9"} emissiveIntensity={meetingInfo?.active ? 0.95 : 0.35} side={2} />
                </mesh>
                <Html position={[0, 1.44, d / 2 - 0.23]} center distanceFactor={15} zIndexRange={[8, 1]} style={{ pointerEvents: "none" }}>
                  <div style={{
                    fontFamily: "ui-monospace, monospace",
                    fontSize: 7.2,
                    color: "#e2e8f0",
                    background: "rgba(15,23,42,0.88)",
                    border: "1px solid rgba(56,189,248,0.45)",
                    borderRadius: 5,
                    padding: "3px 6px",
                    textAlign: "center",
                    lineHeight: 1.3,
                    minWidth: 108,
                  }}>
                    <div style={{ color: "#38bdf8", fontWeight: 900 }}>LIVE WAR-ROOM</div>
                    <div>{nifty?.last ? `NIFTY ₹${nifty.last}` : "SCANNING LIVE"}</div>
                    <div style={{ color: gScore > 12 ? "#34d399" : gScore < -12 ? "#fb7185" : "#fde68a" }}>
                      GLOBAL {gRegime} {gScore != null ? `${gScore >= 0 ? "+" : ""}${gScore}` : "--"}
                    </div>
                    <div style={{ color: bestSig?.action?.startsWith("BUY") ? "#34d399" : "#94a3b8", fontWeight: 800 }}>
                      {bestSig ? `${bestSig.symbol} ${bestSig.action}` : `${activeStaffCount}/20 ACTIVE`}
                    </div>
                  </div>
                </Html>
                <Planter pos={[-w / 2 + 0.4, 0, d / 2 - 0.42]} />
                <Planter pos={[w / 2 - 0.4, 0, d / 2 - 0.42]} />
              </group>
            )}

            {(rm.id === "QA_RELEASE_ROOM" || rm.id === "MARKET_FLOOR") && <Planter pos={[w / 2 - 0.42, 0, -d / 2 + 0.42]} />}
          </group>
        );
      })}

      {/* Isolated Git Worktree Deployment Pod */}
      <group position={[12.5, 0, 5.2]}>
        <mesh position={[0, 0.16, 0]} castShadow>
          <cylinderGeometry args={[0.72, 0.84, 0.32, 24]} />
          <meshStandardMaterial color="#0f172a" metalness={0.6} roughness={0.35} />
        </mesh>
        <mesh position={[0, 1.05, 0]}>
          <cylinderGeometry args={[0.66, 0.66, 1.5, 24, 1, true]} />
          <meshPhysicalMaterial color={hasWorktree ? "#2dd4bf" : "#475569"} transparent opacity={hasWorktree ? 0.3 : 0.12} roughness={0.1} />
        </mesh>
      </group>
    </group>
  );
}
