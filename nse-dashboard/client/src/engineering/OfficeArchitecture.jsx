import { Html } from "@react-three/drei";
import { getFloorTileTexture, getMonitorTexture, getWhiteboardTexture, getWoodSlatTexture } from "./officeTextures.js";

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
      <mesh position={[0, 1.0, 0]} castShadow>
        <cylinderGeometry args={[0.16, 0.24, 2.0, 10]} />
        <meshStandardMaterial color="#5c4033" roughness={0.9} />
      </mesh>
      <mesh position={[0, 2.6, 0]} castShadow>
        <dodecahedronGeometry args={[1.15, 0]} />
        <meshStandardMaterial color="#166534" roughness={0.82} />
      </mesh>
      <mesh position={[0.45, 3.25, 0.2]} castShadow>
        <dodecahedronGeometry args={[0.78, 0]} />
        <meshStandardMaterial color="#15803d" roughness={0.8} />
      </mesh>
      <mesh position={[-0.4, 3.05, -0.3]} castShadow>
        <dodecahedronGeometry args={[0.72, 0]} />
        <meshStandardMaterial color="#14532d" roughness={0.82} />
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
  return (
    <group position={pos}>
      <mesh position={[0, 0.72, -0.58]} castShadow receiveShadow>
        <boxGeometry args={[1.36, 0.05, 0.64]} />
        <meshStandardMaterial color="#3b2f26" roughness={0.5} metalness={0.14} />
      </mesh>
      {[-0.6, 0.6].map((lx) => (
        <mesh key={lx} position={[lx, 0.35, -0.58]} castShadow>
          <boxGeometry args={[0.045, 0.70, 0.52]} />
          <meshStandardMaterial color="#0f172a" roughness={0.55} metalness={0.55} />
        </mesh>
      ))}
      {[-0.29, 0.29].map((mx, i) => (
        <group key={mx} position={[mx, 0.99, -0.76]} rotation={[0, i === 0 ? 0.16 : -0.16, 0]}>
          <mesh castShadow>
            <boxGeometry args={[0.52, 0.31, 0.024]} />
            <meshStandardMaterial color="#020617" roughness={0.28} metalness={0.55} />
          </mesh>
          <mesh position={[0, 0, 0.013]}>
            <planeGeometry args={[0.48, 0.27]} />
            <meshStandardMaterial
              color={monTex ? "#ffffff" : "#0a1628"}
              map={monTex || null}
              emissive={active ? accent : "#1e293b"}
              emissiveIntensity={active ? 0.48 : 0.16}
            />
          </mesh>
          <mesh position={[0, -0.19, -0.02]}>
            <boxGeometry args={[0.04, 0.12, 0.04]} />
            <meshStandardMaterial color="#475569" metalness={0.65} />
          </mesh>
        </group>
      ))}
      {/* Warm architectural desk lamp */}
      {deskLamp && (
        <group position={[-0.54, 0.745, -0.68]}>
          <mesh position={[0, 0.14, 0]}>
            <cylinderGeometry args={[0.012, 0.015, 0.28, 8]} />
            <meshStandardMaterial color="#334155" metalness={0.7} />
          </mesh>
          <mesh position={[0.04, 0.27, 0.03]}>
            <coneGeometry args={[0.065, 0.09, 10]} />
            <meshStandardMaterial color="#fde68a" emissive="#fbbf24" emissiveIntensity={active ? 0.9 : 0.45} />
          </mesh>
        </group>
      )}
      <mesh position={[0, 0.752, -0.44]}>
        <boxGeometry args={[0.40, 0.014, 0.13]} />
        <meshStandardMaterial color="#0f172a" roughness={0.48} />
      </mesh>
      <mesh position={[0.31, 0.75, -0.44]}>
        <boxGeometry args={[0.14, 0.006, 0.14]} />
        <meshStandardMaterial color="#1e293b" roughness={0.7} />
      </mesh>
      <mesh position={[0.50, 0.785, -0.46]}>
        <cylinderGeometry args={[0.032, 0.028, 0.08, 12]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.3} />
      </mesh>
      {/* Ergonomic mesh-back swivel chair with 5-star caster wheels */}
      <group position={[0, 0, 0.04]}>
        <mesh position={[0, 0.44, 0]} castShadow>
          <boxGeometry args={[0.44, 0.06, 0.42]} />
          <meshStandardMaterial color="#111827" roughness={0.78} />
        </mesh>
        <mesh position={[0, 0.76, 0.19]} castShadow>
          <boxGeometry args={[0.42, 0.56, 0.045]} />
          <meshStandardMaterial color="#1e293b" roughness={0.7} />
        </mesh>
        <mesh position={[0, 0.22, 0]}>
          <cylinderGeometry args={[0.028, 0.028, 0.42, 8]} />
          <meshStandardMaterial color="#64748b" metalness={0.75} />
        </mesh>
        {[0, 1, 2, 3, 4].map((k) => {
          const ang = (k / 5) * Math.PI * 2;
          return (
            <mesh key={k} position={[Math.cos(ang) * 0.16, 0.04, Math.sin(ang) * 0.16]} rotation={[0, -ang, 0]}>
              <boxGeometry args={[0.22, 0.025, 0.03]} />
              <meshStandardMaterial color="#334155" metalness={0.6} />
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

function GlassWall({ pos, size, color }) {
  return (
    <group position={pos}>
      <mesh>
        <boxGeometry args={size} />
        <meshPhysicalMaterial color="#94a3b8" transparent opacity={0.14} roughness={0.08} metalness={0.12} />
      </mesh>
      <mesh position={[0, size[1] / 2, 0]}>
        <boxGeometry args={[size[0] + 0.04, 0.06, size[2] + 0.04]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.35} metalness={0.5} />
      </mesh>
      <mesh position={[0, -size[1] / 2 + 0.05, 0]}>
        <boxGeometry args={[size[0] + 0.04, 0.1, size[2] + 0.04]} />
        <meshStandardMaterial color="#1e293b" metalness={0.6} roughness={0.4} />
      </mesh>
    </group>
  );
}

function PartitionWallWithOptionalDoor({ side, w, d, color, hasDoor }) {
  const h = 1.9;
  const y = h / 2;
  const doorW = 1.9;

  if (side === "north" || side === "south") {
    const z = side === "north" ? -d / 2 : d / 2;
    if (!hasDoor) return <GlassWall pos={[0, y, z]} size={[w, h, 0.07]} color={color} />;
    const segW = Math.max(0.4, (w - doorW) / 2);
    return (
      <group>
        <GlassWall pos={[-(doorW / 2 + segW / 2), y, z]} size={[segW, h, 0.07]} color={color} />
        <GlassWall pos={[doorW / 2 + segW / 2, y, z]} size={[segW, h, 0.07]} color={color} />
        {/* Door transom header */}
        <mesh position={[0, h + 0.03, z]}>
          <boxGeometry args={[doorW + 0.12, 0.08, 0.12]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.5} />
        </mesh>
      </group>
    );
  }
  const x = side === "west" ? -w / 2 : w / 2;
  if (!hasDoor) return <GlassWall pos={[x, y, 0]} size={[0.07, h, d]} color={color} />;
  const segD = Math.max(0.4, (d - doorW) / 2);
  return (
    <group>
      <GlassWall pos={[x, y, -(doorW / 2 + segD / 2)]} size={[0.07, h, segD]} color={color} />
      <GlassWall pos={[x, y, doorW / 2 + segD / 2]} size={[0.07, h, segD]} color={color} />
      <mesh position={[x, h + 0.03, 0]}>
        <boxGeometry args={[0.12, 0.08, doorW + 0.12]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.5} />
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
            <meshStandardMaterial color="#162e23" roughness={0.95} />
          </mesh>
          {/* Concrete stone plaza surrounding headquarters */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.10, 0.8]} receiveShadow>
            <planeGeometry args={[35, 29]} />
            <meshStandardMaterial color="#2c3545" roughness={0.84} />
          </mesh>
          {/* Main Entrance Paved Walkway */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.09, 17.5]} receiveShadow>
            <planeGeometry args={[7.2, 13.5]} />
            <meshStandardMaterial color="#3b4659" roughness={0.8} />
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

          {/* Distant Corporate Skyline Silhouette Ring (gives real city depth from exterior/arch view) */}
          {[
            [-36, 9, -28, 7, 18, 6], [-24, 12, -32, 8, 24, 6], [-9, 7, -34, 9, 14, 6],
            [8, 14, -33, 8, 28, 6], [24, 10, -31, 9, 20, 6], [37, 8, -26, 7, 16, 6],
          ].map(([x, y, z, bw, bh, bd], idx) => (
            <mesh key={`sky-${idx}`} position={[x, y - 0.5, z]}>
              <boxGeometry args={[bw, bh, bd]} />
              <meshStandardMaterial color="#1b2a42" roughness={0.85} metalness={0.18} />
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
            <Html position={[0, 3.65, 12.8]} center distanceFactor={28} style={{ pointerEvents: "none" }}>
              <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 10, fontWeight: 900, letterSpacing: "0.09em", color: "#f8fafc", background: "rgba(2,6,23,0.94)", padding: "3px 11px", borderRadius: 6, border: "1px solid #38bdf8", boxShadow: "0 0 18px rgba(56,189,248,0.35)", whiteSpace: "nowrap" }}>
                AI TRADING &amp; ENGINEERING HQ · 20 AGENTS
              </div>
            </Html>
          </group>
        </group>
      )}

      {/* Main Interior Corporate Floor Slab & Connecting Corridors */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.04, 0.2]} receiveShadow>
        <boxGeometry args={[28.4, 21.1, 0.08]} />
        <meshStandardMaterial color={floorTex ? "#ffffff" : "#172033"} map={floorTex || null} roughness={0.58} metalness={0.14} />
      </mesh>
      <gridHelper args={[28, 28, "#334155", "#1e293b"]} position={[0, 0.005, 0.2]} />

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

      {/* Level 3+ Suspended Architectural Linear LED Ceiling Pendants */}
      {upgradeLevel >= 3 && !roofVisible && [-6.5, 0, 6.5].map((px) => (
        <mesh key={`pend-${px}`} position={[px, 2.88, -0.6]}>
          <boxGeometry args={[0.14, 0.06, 9.5]} />
          <meshStandardMaterial color="#fefce8" emissive="#fde68a" emissiveIntensity={0.45} />
        </mesh>
      ))}

      {/* Level 4+ Executive HQ Woven Carpet Rug + Framed Wall Art */}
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
        </>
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
        </group>
      )}

      {/* Interior Ceiling Light Beams (when roof hidden they remain as subtle sleek rails) */}
      {!roofVisible && [-9.8, 0, 9.8].map((lx) => (
        <mesh key={lx} position={[lx, 2.95, 0]}>
          <boxGeometry args={[0.10, 0.04, 17]} />
          <meshStandardMaterial color="#e2e8f0" emissive="#bae6fd" emissiveIntensity={0.3} />
        </mesh>
      ))}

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
              <meshStandardMaterial color={rm.color} transparent opacity={focused ? 0.28 : 0.13} roughness={0.85} />
            </mesh>
            {["north", "south", "west", "east"].map((side) => (
              <PartitionWallWithOptionalDoor key={side} side={side} w={w} d={d} color={rm.color} hasDoor={doorSide === side} />
            ))}

            <Html position={[0, 2.15, -d / 2 + 0.06]} center distanceFactor={20} style={{ pointerEvents: "none" }}>
              <div style={{
                fontFamily: "ui-monospace, monospace", fontSize: 8.6, fontWeight: 900, color: rm.color,
                background: "rgba(3,7,18,0.92)", padding: "2px 6px", borderRadius: 4,
                border: `1px solid ${rm.color}88`, whiteSpace: "nowrap",
              }}>
                {rm.label}
                {rm.id === "MARKET_FLOOR" && nifty?.last ? ` · ₹${nifty.last}` : ""}
                {rm.id === "DATA_CENTRE" ? ` · ${repoStats?.fileCount ?? 0}F` : ""}
                {rm.id === "BACKTEST_LAB" && roi != null ? ` · ${roi}%` : ""}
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

            {rm.id === "FRONTEND_STUDIO" && (
              <Html position={[-w / 2 + 0.26, 1.32, 0]} center distanceFactor={14} style={{ pointerEvents: "none" }}>
                <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 6.8, color: "#ecfdf5", background: "rgba(4,20,16,0.92)", border: "1px solid rgba(52,211,153,0.55)", borderRadius: 4, padding: "3px 6px", lineHeight: 1.3, minWidth: 96, textAlign: "center" }}>
                  <div style={{ color: "#34d399", fontWeight: 900 }}>3D STUDIO Lv.{officeStudio?.upgradeLevel ?? 2}</div>
                  <div>{String(studioTheme).replace(/_/g, " ").slice(0, 18)}</div>
                </div>
              </Html>
            )}

            {(rm.id === "RESEARCH_LIBRARY" || rm.id === "BACKTEST_LAB" || rm.id === "DEV_FLOOR") && (
              <Whiteboard pos={[-w / 2 + 0.14, 1.15, 0]} rotY={Math.PI / 2} />
            )}

            {rm.id === "BACKTEST_LAB" && (
              <Html position={[-w / 2 + 0.24, 1.22, 0]} center distanceFactor={14} style={{ pointerEvents: "none" }}>
                <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 7.2, color: "#e2e8f0", background: "rgba(2,8,23,0.92)", border: "1px solid rgba(167,139,250,0.55)", borderRadius: 4, padding: "3px 6px", lineHeight: 1.3, minWidth: 96, textAlign: "center" }}>
                  <div style={{ color: "#c4b5fd", fontWeight: 900 }}>STRATEGY LAB</div>
                  <div>{strategyCatalogSummary?.total || 54} STRATS · {strategyCatalogSummary?.enabledCount ?? "--"} ON</div>
                  <div style={{ color: "#34d399" }}>BT:{strategyCatalogSummary?.backtestedCount ?? 0} VAL:{strategyCatalogSummary?.verified ?? 0}</div>
                </div>
              </Html>
            )}

            {rm.id === "DEV_FLOOR" && (
              <Html position={[-w / 2 + 0.24, 1.22, 0]} center distanceFactor={14} style={{ pointerEvents: "none" }}>
                <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 7.2, color: "#e2e8f0", background: "rgba(2,8,23,0.92)", border: "1px solid rgba(56,189,248,0.55)", borderRadius: 4, padding: "3px 6px", lineHeight: 1.3, minWidth: 100, textAlign: "center" }}>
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
                  <meshStandardMaterial color="#4a3122" roughness={0.38} metalness={0.18} />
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
                <Html position={[0, 1.44, d / 2 - 0.23]} center distanceFactor={14} style={{ pointerEvents: "none" }}>
                  <div style={{
                    fontFamily: "ui-monospace, monospace",
                    fontSize: 7.5,
                    color: "#e2e8f0",
                    background: "rgba(2,8,23,0.9)",
                    border: "1px solid rgba(56,189,248,0.55)",
                    borderRadius: 5,
                    padding: "4px 7px",
                    textAlign: "center",
                    lineHeight: 1.32,
                    minWidth: 118,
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
