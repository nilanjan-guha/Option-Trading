import { ROOM_LAYOUT } from "./officeNav.js";

/**
 * Interactive Floor-Plan Mini-Map (`OfficeMinimap.jsx`)
 * Click any room to smoothly move camera there; displays real live employee positions.
 */

const STATUS_DOTS = {
  IDLE: "#64748b",
  RESEARCHING: "#60a5fa",
  ANALYZING: "#38bdf8",
  CODING: "#10b981",
  BACKTESTING: "#a78bfa",
  REVIEWING: "#facc15",
  PAUSED: "#f59e0b",
  BLOCKED: "#fb7185",
  COMPLETED: "#2dd4bf",
};

export default function OfficeMinimap({ agents = [], livePositions = {}, focusRoomId, onSelectRoom, meetingParticipants = [] }) {
  const toSvgX = (x) => ((x + 14.5) / 29) * 210;
  const toSvgY = (z) => ((z + 10.6) / 21.8) * 150;
  const meetSet = new Set(meetingParticipants || []);

  return (
    <div style={{
      position: "absolute", left: 10, bottom: 10, zIndex: 32,
      background: "rgba(9,14,26,0.86)", backdropFilter: "blur(10px)",
      border: "1px solid rgba(148,163,184,0.32)",
      borderRadius: 10, padding: 6, pointerEvents: "auto",
      boxShadow: "0 8px 24px rgba(0,0,0,0.45)",
    }}>
      <div style={{ fontFamily: "ui-monospace, monospace", fontSize: "0.55rem", fontWeight: 900, color: "#7dd3fc", marginBottom: 2, display: "flex", justifyContent: "space-between" }}>
        <span>FLOOR PLAN</span>
        <span>CLICK ROOM</span>
      </div>
      <svg width="210" height="150" viewBox="0 0 210 150" style={{ display: "block" }}>
        <rect x="2" y="2" width="206" height="146" rx="4" fill="#0b1220" stroke="#1e293b" strokeWidth="1" />
        {ROOM_LAYOUT.map((rm) => {
          const x = toSvgX(rm.pos[0] - rm.size[0] / 2);
          const y = toSvgY(rm.pos[2] - rm.size[1] / 2);
          const w = (rm.size[0] / 29) * 210;
          const h = (rm.size[1] / 21.8) * 150;
          const active = focusRoomId === rm.id;
          return (
            <g key={rm.id} style={{ cursor: "pointer" }} onClick={() => onSelectRoom(rm.id)}>
              <rect
                x={x} y={y} width={w} height={h} rx="2"
                fill={active ? `${rm.color}44` : `${rm.color}18`}
                stroke={active ? "#facc15" : `${rm.color}88`}
                strokeWidth={active ? 1.5 : 0.8}
              />
              <text x={x + w / 2} y={y + h / 2 + 2} textAnchor="middle" fill="#cbd5e1" fontSize="4.6" fontFamily="ui-monospace, monospace" fontWeight="700">
                {rm.label.replace(/^\d+\.\s*/, "").slice(0, 8)}
              </text>
            </g>
          );
        })}
        {agents.map((ag) => {
          const rm = ROOM_LAYOUT.find((r) => r.id === ag.room) || ROOM_LAYOUT[0];
          const lp = livePositions[ag.id];
          const wx = lp ? lp[0] : rm.pos[0] + (ag.offset?.[0] ?? 0);
          const wz = lp ? lp[1] : rm.pos[2] + (ag.offset?.[1] ?? 0.35);
          const st = ag.state?.status || "IDLE";
          const col = meetSet.has(ag.id) ? "#fde047" : (STATUS_DOTS[st] || "#64748b");
          return (
            <circle key={ag.id} cx={toSvgX(wx)} cy={toSvgY(wz)} r={meetSet.has(ag.id) ? 3.2 : 2.3} fill={col} stroke="#020617" strokeWidth="0.6">
              <title>{`${ag.name}: ${st}`}</title>
            </circle>
          );
        })}
      </svg>
    </div>
  );
}
