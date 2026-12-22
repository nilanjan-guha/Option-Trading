import { Html } from "@react-three/drei";

/**
 * Architectural 14-Room Corporate Trading & AI Engineering Office Interiors
 * (`OfficeArchitecture.jsx`)
 *
 * Includes framed glass partitions, interior doors, executive walnut/glass conference table
 * with seating & display screen, multi-monitor workstations, ergonomic chairs, server racks
 * with LED bays in Data Centre/NOC, potted planters, warm/cool architectural lighting,
 * and the isolated Git Worktree Deployment Pod.
 */

function Workstation({ pos, accent = "#38bdf8", active = false }) {
  return (
    <group position={pos}>
      {/* Walnut/slate desk surface */}
      <mesh position={[0, 0.72, -0.58]} castShadow receiveShadow>
        <boxGeometry args={[1.32, 0.05, 0.62]} />
        <meshStandardMaterial color="#1f2937" roughness={0.55} metalness={0.18} />
      </mesh>
      {/* Desk steel legs */}
      {[-0.58, 0.58].map((lx) => (
        <mesh key={lx} position={[lx, 0.35, -0.58]} castShadow>
          <boxGeometry args={[0.05, 0.70, 0.52]} />
          <meshStandardMaterial color="#0f172a" roughness={0.6} metalness={0.5} />
        </mesh>
      ))}
      {/* Dual curved-look monitors */}
      {[-0.28, 0.28].map((mx, i) => (
        <group key={mx} position={[mx, 0.99, -0.76]} rotation={[0, i === 0 ? 0.14 : -0.14, 0]}>
          <mesh castShadow>
            <boxGeometry args={[0.50, 0.30, 0.025]} />
            <meshStandardMaterial color="#020617" roughness={0.3} metalness={0.5} />
          </mesh>
          <mesh position={[0, 0, 0.014]}>
            <planeGeometry args={[0.46, 0.26]} />
            <meshStandardMaterial color="#0a1628" emissive={active ? accent : "#1e293b"} emissiveIntensity={active ? 0.95 : 0.2} />
          </mesh>
          <mesh position={[0, -0.19, -0.02]}>
            <boxGeometry args={[0.04, 0.12, 0.04]} />
            <meshStandardMaterial color="#334155" metalness={0.6} />
          </mesh>
        </group>
      ))}
      {/* Keyboard + Mug */}
      <mesh position={[0, 0.752, -0.44]}>
        <boxGeometry args={[0.38, 0.015, 0.12]} />
        <meshStandardMaterial color="#0f172a" roughness={0.5} />
      </mesh>
      <mesh position={[0.48, 0.785, -0.45]}>
        <cylinderGeometry args={[0.032, 0.028, 0.08, 12]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.3} />
      </mesh>
      {/* Ergonomic office chair behind employee */}
      <group position={[0, 0, 0.02]}>
        <mesh position={[0, 0.44, 0]} castShadow>
          <boxGeometry args={[0.44, 0.06, 0.42]} />
          <meshStandardMaterial color="#111827" roughness={0.75} />
        </mesh>
        <mesh position={[0, 0.74, 0.18]} castShadow>
          <boxGeometry args={[0.42, 0.56, 0.05]} />
          <meshStandardMaterial color="#1e293b" roughness={0.72} />
        </mesh>
        <mesh position={[0, 0.22, 0]}>
          <cylinderGeometry args={[0.03, 0.03, 0.44, 8]} />
          <meshStandardMaterial color="#475569" metalness={0.7} />
        </mesh>
      </group>
    </group>
  );
}

function ServerRack({ pos, ledColor = "#2dd4bf" }) {
  return (
    <group position={pos}>
      <mesh position={[0, 1.05, 0]} castShadow>
        <boxGeometry args={[0.75, 2.1, 0.62]} />
        <meshStandardMaterial color="#0a0f1c" roughness={0.45} metalness={0.6} />
      </mesh>
      {[0.4, 0.75, 1.1, 1.45, 1.8].map((y) => (
        <mesh key={y} position={[0, y, 0.315]}>
          <boxGeometry args={[0.58, 0.06, 0.02]} />
          <meshStandardMaterial color={ledColor} emissive={ledColor} emissiveIntensity={0.85} />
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

function GlassPartition({ pos, size, color }) {
  return (
    <group position={pos}>
      <mesh>
        <boxGeometry args={size} />
        <meshPhysicalMaterial color="#94a3b8" transparent opacity={0.14} roughness={0.08} metalness={0.1} />
      </mesh>
      {/* Top & bottom aluminum mullions */}
      <mesh position={[0, size[1] / 2, 0]}>
        <boxGeometry args={[size[0] + 0.04, 0.06, size[2] + 0.04]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.38} metalness={0.5} />
      </mesh>
      <mesh position={[0, -size[1] / 2 + 0.05, 0]}>
        <boxGeometry args={[size[0] + 0.04, 0.1, size[2] + 0.04]} />
        <meshStandardMaterial color="#1e293b" metalness={0.6} roughness={0.4} />
      </mesh>
    </group>
  );
}

export default function OfficeArchitecture({ rooms, agents, focusRoomId, marketSnap, repoStats, learning, meetingInfo, hasWorktree }) {
  const indices = Array.isArray(marketSnap?.data) ? marketSnap.data : [];
  const nifty = indices.find((i) => i.symbol === "NIFTY") || indices[0];
  const roi = learning?.state?.bestRoiPct;

  return (
    <group>
      {/* Warm architectural corporate floor slab & polished walkways */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.06, 0.6]} receiveShadow>
        <boxGeometry args={[28.5, 22.0, 0.12]} />
        <meshStandardMaterial color="#0b1220" roughness={0.65} metalness={0.22} />
      </mesh>
      <gridHelper args={[28, 28, "#1e293b", "#111827"]} position={[0, 0.005, 0.6]} />

      {/* Outer architectural dark curtain walls (north, west, east) */}
      <mesh position={[0, 1.5, -10.3]} receiveShadow>
        <boxGeometry args={[28.5, 3.0, 0.25]} />
        <meshStandardMaterial color="#0f172a" roughness={0.7} />
      </mesh>
      <mesh position={[-14.1, 1.5, 0.6]} receiveShadow>
        <boxGeometry args={[0.25, 3.0, 22.0]} />
        <meshStandardMaterial color="#0f172a" roughness={0.7} />
      </mesh>
      <mesh position={[14.1, 1.5, 0.6]} receiveShadow>
        <boxGeometry args={[0.25, 3.0, 22.0]} />
        <meshStandardMaterial color="#0f172a" roughness={0.7} />
      </mesh>

      {/* Ceiling light beams */}
      {[-9, 0, 9].map((lx) => (
        <mesh key={lx} position={[lx, 2.95, 0]}>
          <boxGeometry args={[0.14, 0.06, 17]} />
          <meshStandardMaterial color="#e2e8f0" emissive="#bae6fd" emissiveIntensity={0.45} />
        </mesh>
      ))}

      {/* All 14 Glass-Walled Office Interiors */}
      {rooms.map((rm) => {
        const roomAgents = agents.filter((a) => a.room === rm.id);
        const w = rm.size[0];
        const d = rm.size[1];
        const focused = focusRoomId === rm.id;
        return (
          <group key={rm.id} position={rm.pos}>
            {/* Carpet/wood floor finish */}
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]} receiveShadow>
              <planeGeometry args={[w, d]} />
              <meshStandardMaterial color={rm.color} transparent opacity={focused ? 0.22 : 0.10} roughness={0.85} />
            </mesh>
            {/* Glass back & side partitions with doorway opening on front */}
            <GlassPartition pos={[0, 0.95, -d / 2]} size={[w, 1.9, 0.07]} color={rm.color} />
            <GlassPartition pos={[-w / 2, 0.95, 0]} size={[0.07, 1.9, d]} color={rm.color} />
            <GlassPartition pos={[w / 2, 0.95, 0]} size={[0.07, 1.9, d]} color={rm.color} />
            {/* Front partial partition walls leaving central doorway */}
            <GlassPartition pos={[-w / 2 + 0.72, 0.95, d / 2]} size={[1.25, 1.9, 0.07]} color={rm.color} />
            <GlassPartition pos={[w / 2 - 0.72, 0.95, d / 2]} size={[1.25, 1.9, 0.07]} color={rm.color} />

            {/* Room Nameplate Header */}
            <Html position={[0, 2.08, -d / 2 + 0.06]} center distanceFactor={18} style={{ pointerEvents: "none" }}>
              <div style={{
                fontFamily: "ui-monospace, monospace",
                fontSize: 8.6,
                fontWeight: 900,
                color: rm.color,
                background: "rgba(3,7,18,0.92)",
                padding: "2px 6px",
                borderRadius: 4,
                border: `1px solid ${rm.color}88`,
                whiteSpace: "nowrap",
              }}>
                {rm.label}
                {rm.id === "MARKET_FLOOR" && nifty?.last ? ` · ₹${nifty.last}` : ""}
                {rm.id === "DATA_CENTRE" ? ` · ${repoStats?.fileCount ?? 0}F` : ""}
                {rm.id === "BACKTEST_LAB" && roi != null ? ` · ${roi}%` : ""}
              </div>
            </Html>

            {/* Per-employee dual-monitor workstation inside room */}
            {rm.id !== "EXECUTIVE_HQ" && roomAgents.map((ag) => (
              <Workstation
                key={ag.id}
                pos={[ag.offset?.[0] ?? 0, 0, ag.offset?.[1] ?? 0]}
                accent={rm.color}
                active={["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(ag.state?.status)}
              />
            ))}

            {/* Server racks in Data Centre, NOC & ML Lab */}
            {(rm.id === "DATA_CENTRE" || rm.id === "NOC_ROOM" || rm.id === "ML_LAB") && (
              <>
                <ServerRack pos={[-w / 2 + 0.52, 0, -d / 2 + 0.45]} ledColor={rm.color} />
                <ServerRack pos={[w / 2 - 0.52, 0, -d / 2 + 0.45]} ledColor={rm.color} />
              </>
            )}

            {/* Executive HQ Conference Table & Presentation Display */}
            {rm.id === "EXECUTIVE_HQ" && (
              <group>
                {/* Walnut & glass conference table */}
                <mesh position={[0, 0.72, 0]} castShadow receiveShadow>
                  <boxGeometry args={[3.4, 0.08, 1.55]} />
                  <meshStandardMaterial color="#3b281c" roughness={0.4} metalness={0.18} />
                </mesh>
                <mesh position={[0, 0.36, 0]}>
                  <boxGeometry args={[2.2, 0.7, 0.65]} />
                  <meshStandardMaterial color="#111827" roughness={0.5} metalness={0.4} />
                </mesh>
                {/* Big conference display screen on north glass wall */}
                <mesh position={[0, 1.38, -d / 2 + 0.14]}>
                  <boxGeometry args={[2.9, 1.15, 0.06]} />
                  <meshStandardMaterial color="#020617" metalness={0.6} roughness={0.25} />
                </mesh>
                <mesh position={[0, 1.38, -d / 2 + 0.18]}>
                  <planeGeometry args={[2.72, 0.98]} />
                  <meshStandardMaterial color="#071324" emissive={meetingInfo?.active ? "#38bdf8" : "#1e293b"} emissiveIntensity={meetingInfo?.active ? 0.85 : 0.25} />
                </mesh>
                {meetingInfo?.active && (
                  <Html position={[0, 1.4, -d / 2 + 0.22]} center distanceFactor={14} style={{ pointerEvents: "none" }}>
                    <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 7.8, fontWeight: 900, color: "#7dd3fc", background: "rgba(2,6,23,0.92)", padding: "2px 6px", borderRadius: 4, border: "1px solid #38bdf8" }}>
                      LIVE MEETING · {meetingInfo.participants.length} STAFF
                    </div>
                  </Html>
                )}
                <Planter pos={[-w / 2 + 0.4, 0, d / 2 - 0.42]} />
                <Planter pos={[w / 2 - 0.4, 0, d / 2 - 0.42]} />
              </group>
            )}

            {/* Corner plants in spacious rooms */}
            {rm.id === "QA_RELEASE_ROOM" && <Planter pos={[w / 2 - 0.42, 0, -d / 2 + 0.42]} />}
          </group>
        );
      })}

      {/* Isolated Git Worktree Deployment Pod beside Dev Floor */}
      <group position={[12.5, 0, 5.2]}>
        <mesh position={[0, 0.16, 0]} castShadow>
          <cylinderGeometry args={[0.72, 0.84, 0.32, 24]} />
          <meshStandardMaterial color="#0f172a" metalness={0.6} roughness={0.35} />
        </mesh>
        <mesh position={[0, 1.05, 0]}>
          <cylinderGeometry args={[0.66, 0.66, 1.5, 24, 1, true]} />
          <meshPhysicalMaterial color={hasWorktree ? "#2dd4bf" : "#475569"} transparent opacity={hasWorktree ? 0.28 : 0.12} roughness={0.1} />
        </mesh>
        <Html position={[0, 2.02, 0]} center distanceFactor={18} style={{ pointerEvents: "none" }}>
          <div style={{ fontFamily: "ui-monospace, monospace", fontSize: 7.4, fontWeight: 900, color: hasWorktree ? "#2dd4bf" : "#94a3b8", background: "rgba(2,6,18,0.9)", padding: "1px 5px", borderRadius: 4 }}>
            WORKTREE POD{hasWorktree ? " · LIVE" : ""}
          </div>
        </Html>
      </group>
    </group>
  );
}
