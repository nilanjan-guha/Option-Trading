/**
 * Collision-Aware 2D Corridor & Doorway A* Pathfinding Engine (`officeNav.js`)
 *
 * Builds a navigable occupancy grid from `ROOM_LAYOUT` partitions, doorways,
 * central corridors, and major furniture obstacles (conference table & server racks).
 * Ensures employees and the WASD walkthrough camera:
 *   - Exit & enter rooms strictly through real doorway openings
 *   - Travel cleanly along connecting corridors
 *   - Never clip through glass walls, conference table, or outer walls
 */

export const ROOM_LAYOUT = [
  { id: "EXECUTIVE_HQ", label: "1. Executive HQ", dept: "Executive", pos: [0, 0, 7.6], size: [6.0, 3.6], color: "#f59e0b", doorSide: "north" },
  { id: "MARKET_FLOOR", label: "2. Market Floor", dept: "Market", pos: [-9.8, 0, -6.5], size: [5.2, 3.5], color: "#38bdf8", doorSide: "south" },
  { id: "MACRO_ROOM", label: "3. Macro & News", dept: "Market", pos: [-3.3, 0, -6.5], size: [5.2, 3.5], color: "#7dd3fc", doorSide: "south" },
  { id: "OPTIONS_ROOM", label: "4. Options Flow", dept: "Market", pos: [3.3, 0, -6.5], size: [5.2, 3.5], color: "#0ea5e9", doorSide: "south" },
  { id: "SMC_LAB", label: "5. SMC Lab", dept: "Market", pos: [9.8, 0, -6.5], size: [5.2, 3.5], color: "#22d3ee", doorSide: "south" },
  { id: "RESEARCH_LIBRARY", label: "6. Quant Library", dept: "Quant", pos: [-9.8, 0, -1.6], size: [5.2, 3.6], color: "#60a5fa", doorSide: "east" },
  { id: "BACKTEST_LAB", label: "7. Backtest Lab", dept: "Quant", pos: [-9.8, 0, 3.2], size: [5.2, 3.6], color: "#a78bfa", doorSide: "east" },
  { id: "ML_LAB", label: "8. AI & ML Lab", dept: "Quant", pos: [-9.8, 0, 7.6], size: [5.2, 3.4], color: "#c4b5fd", doorSide: "north" },
  { id: "RISK_ROOM", label: "9. Risk & Paper", dept: "Risk", pos: [-3.3, 0, -1.6], size: [5.2, 3.6], color: "#fb7185", doorSide: "south" },
  { id: "DATA_CENTRE", label: "10. Data Centre", dept: "Platform", pos: [3.3, 0, -1.6], size: [5.2, 3.6], color: "#2dd4bf", doorSide: "south" },
  { id: "NOC_ROOM", label: "11. Network Ops", dept: "Platform", pos: [9.8, 0, -1.6], size: [5.2, 3.6], color: "#5eead4", doorSide: "west" },
  { id: "DEV_FLOOR", label: "12. Dev Floor", dept: "Eng", pos: [9.8, 0, 3.2], size: [5.2, 3.6], color: "#10b981", doorSide: "west" },
  { id: "FRONTEND_STUDIO", label: "13. 3D Studio", dept: "Eng", pos: [9.8, 0, 7.6], size: [5.2, 3.4], color: "#34d399", doorSide: "north" },
  { id: "QA_RELEASE_ROOM", label: "14. QA & Release", dept: "Eng", pos: [0, 0, 2.8], size: [6.8, 3.4], color: "#c084fc", doorSide: "south" },
];

export const ROOM_BY_ID = Object.fromEntries(ROOM_LAYOUT.map((r) => [r.id, r]));

export const BUILDING_BOUNDS = {
  minX: -14.1,
  maxX: 14.1,
  minZ: -10.3,
  maxZ: 10.6,
  wallHeight: 3.15,
};

const CELL = 0.35;
const MIN_X = -13.8;
const MAX_X = 13.8;
const MIN_Z = -9.9;
const MAX_Z = 10.2;
const COLS = Math.floor((MAX_X - MIN_X) / CELL) + 1;
const ROWS = Math.floor((MAX_Z - MIN_Z) / CELL) + 1;

function worldToGrid(x, z) {
  const gx = Math.max(0, Math.min(COLS - 1, Math.round((x - MIN_X) / CELL)));
  const gz = Math.max(0, Math.min(ROWS - 1, Math.round((z - MIN_Z) / CELL)));
  return [gx, gz];
}

function gridToWorld(gx, gz) {
  return [Number((MIN_X + gx * CELL).toFixed(2)), Number((MIN_Z + gz * CELL).toFixed(2))];
}

function buildBlockedGrid() {
  const blocked = new Uint8Array(COLS * ROWS);
  const markRect = (x0, z0, x1, z1, val = 1) => {
    const [gx0, gz0] = worldToGrid(Math.min(x0, x1), Math.min(z0, z1));
    const [gx1, gz1] = worldToGrid(Math.max(x0, x1), Math.max(z0, z1));
    for (let z = gz0; z <= gz1; z++) {
      for (let x = gx0; x <= gx1; x++) {
        blocked[z * COLS + x] = val;
      }
    }
  };

  // Mark room glass partition walls with a generous 1.9m doorway opening on `doorSide`
  const wallT = 0.10;
  const doorHalf = 0.95;
  for (const rm of ROOM_LAYOUT) {
    const cx = rm.pos[0];
    const cz = rm.pos[2];
    const hw = rm.size[0] / 2;
    const hd = rm.size[1] / 2;
    const side = rm.doorSide || "south";

    // North wall
    if (side === "north") {
      markRect(cx - hw, cz - hd - wallT, cx - doorHalf, cz - hd + wallT, 1);
      markRect(cx + doorHalf, cz - hd - wallT, cx + hw, cz - hd + wallT, 1);
    } else {
      markRect(cx - hw, cz - hd - wallT, cx + hw, cz - hd + wallT, 1);
    }
    // South wall
    if (side === "south") {
      markRect(cx - hw, cz + hd - wallT, cx - doorHalf, cz + hd + wallT, 1);
      markRect(cx + doorHalf, cz + hd - wallT, cx + hw, cz + hd + wallT, 1);
    } else {
      markRect(cx - hw, cz + hd - wallT, cx + hw, cz + hd + wallT, 1);
    }
    // West wall
    if (side === "west") {
      markRect(cx - hw - wallT, cz - hd, cx - hw + wallT, cz - doorHalf, 1);
      markRect(cx - hw - wallT, cz + doorHalf, cx - hw + wallT, cz + hd, 1);
    } else {
      markRect(cx - hw - wallT, cz - hd, cx - hw + wallT, cz + hd, 1);
    }
    // East wall
    if (side === "east") {
      markRect(cx + hw - wallT, cz - hd, cx + hw + wallT, cz - doorHalf, 1);
      markRect(cx + hw - wallT, cz + doorHalf, cx + hw + wallT, cz + hd, 1);
    } else {
      markRect(cx + hw - wallT, cz - hd, cx + hw + wallT, cz + hd, 1);
    }
  }

  // Executive HQ walnut conference table solid obstacle (center 0, 7.6, size 2.8 x 1.12)
  markRect(-1.45, 7.02, 1.45, 8.18, 1);

  // Central atrium Holo Strategy Core pedestal
  markRect(-0.55, -4.5, 0.55, -3.4, 1);

  // Reception desk & Coffee lounge bar solid footprints
  markRect(-6.6, 9.55, -4.2, 10.45, 1);
  markRect(4.2, 9.55, 6.6, 10.45, 1);

  // Perimeter building exterior walls (leave center south entrance x in [-2.2, 2.2] walkable!)
  markRect(-14.2, -10.55, 14.2, -10.15, 1); // North exterior wall
  markRect(-14.2, 10.65, -2.2, 11.05, 1);   // South-west exterior wall
  markRect(2.2, 10.65, 14.2, 11.05, 1);     // South-east exterior wall
  markRect(-14.35, -10.5, -13.95, 11.0, 1); // West exterior wall
  markRect(13.95, -10.5, 14.35, 11.0, 1);   // East exterior wall

  // Fixed desk footprints across all 19 workstation seats (leaving chair tiles walkable!)
  const deskSeats = [
    ["MARKET_FLOOR", 0, 0.34],
    ["MACRO_ROOM", 0, 0.34],
    ["OPTIONS_ROOM", 0, 0.34],
    ["SMC_LAB", 0, 0.34],
    ["RESEARCH_LIBRARY", -1.28, 0.34],
    ["RESEARCH_LIBRARY", 1.28, 0.34],
    ["BACKTEST_LAB", -1.28, 0.34],
    ["BACKTEST_LAB", 1.28, 0.34],
    ["ML_LAB", 0, 0.34],
    ["RISK_ROOM", -1.28, 0.34],
    ["RISK_ROOM", 1.28, 0.34],
    ["DATA_CENTRE", 0, 0.34],
    ["NOC_ROOM", -1.28, 0.34],
    ["NOC_ROOM", 1.28, 0.34],
    ["DEV_FLOOR", -1.28, 0.34],
    ["DEV_FLOOR", 1.28, 0.34],
    ["FRONTEND_STUDIO", 0, 0.34],
    ["QA_RELEASE_ROOM", -1.65, 0.34],
    ["QA_RELEASE_ROOM", 1.65, 0.34],
  ];
  for (const [roomId, ox, oz] of deskSeats) {
    const rm = ROOM_BY_ID[roomId];
    if (!rm) continue;
    const dx = rm.pos[0] + ox;
    const dz = rm.pos[2] + oz;
    // Desk top spans local z -0.96..-0.40 and x -0.61..+0.61
    markRect(dx - 0.62, dz - 0.96, dx + 0.62, dz - 0.40, 1);
  }
  return blocked;
}

const BLOCKED_GRID = buildBlockedGrid();

export function nearestWalkableWorld(x, z) {
  const [gx0, gz0] = worldToGrid(x, z);
  const [gx, gz] = nearestWalkable(gx0, gz0);
  return gridToWorld(gx, gz);
}

function nearestWalkable(gx, gz) {
  if (BLOCKED_GRID[gz * COLS + gx] === 0) return [gx, gz];
  for (let r = 1; r <= 6; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const nx = gx + dx;
        const nz = gz + dz;
        if (nx >= 0 && nx < COLS && nz >= 0 && nz < ROWS && BLOCKED_GRID[nz * COLS + nx] === 0) {
          return [nx, nz];
        }
      }
    }
  }
  return [gx, gz];
}

/**
 * Compute collision-aware A* waypoint path between two world [x, z] positions.
 */
export function findOfficePath(startXZ, goalXZ) {
  const [sx0, sz0] = worldToGrid(startXZ[0], startXZ[1]);
  const [gx0, gz0] = worldToGrid(goalXZ[0], goalXZ[1]);
  const [sx, sz] = nearestWalkable(sx0, sz0);
  const [gx, gz] = nearestWalkable(gx0, gz0);

  if (sx === gx && sz === gz) return [[goalXZ[0], goalXZ[1]]];

  const total = COLS * ROWS;
  const gScore = new Float32Array(total).fill(1e9);
  const fScore = new Float32Array(total).fill(1e9);
  const cameFrom = new Int32Array(total).fill(-1);
  const inOpen = new Uint8Array(total);
  const closed = new Uint8Array(total);

  const startIdx = sz * COLS + sx;
  const goalIdx = gz * COLS + gx;
  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot(gx - sx, gz - sz);
  const open = [startIdx];
  inOpen[startIdx] = 1;

  const dirs = [
    [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [-1, -1, 1.414],
  ];

  let found = false;
  let guard = 0;
  while (open.length && guard++ < 12000) {
    let bestI = 0;
    let bestF = fScore[open[0]];
    for (let i = 1; i < open.length; i++) {
      const f = fScore[open[i]];
      if (f < bestF) { bestF = f; bestI = i; }
    }
    const curr = open.splice(bestI, 1)[0];
    inOpen[curr] = 0;
    if (curr === goalIdx) { found = true; break; }
    closed[curr] = 1;

    const cx = curr % COLS;
    const cz = (curr - cx) / COLS;
    for (const [dx, dz, cost] of dirs) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nx >= COLS || nz < 0 || nz >= ROWS) continue;
      const nIdx = nz * COLS + nx;
      if (closed[nIdx] || BLOCKED_GRID[nIdx]) continue;
      // Prevent corner clipping diagonally through walls
      if (dx !== 0 && dz !== 0 && (BLOCKED_GRID[cz * COLS + nx] || BLOCKED_GRID[nz * COLS + cx])) continue;
      const tentative = gScore[curr] + cost;
      if (tentative < gScore[nIdx]) {
        cameFrom[nIdx] = curr;
        gScore[nIdx] = tentative;
        fScore[nIdx] = tentative + Math.hypot(gx - nx, gz - nz);
        if (!inOpen[nIdx]) {
          open.push(nIdx);
          inOpen[nIdx] = 1;
        }
      }
    }
  }

  if (!found) return [[goalXZ[0], goalXZ[1]]];

  const raw = [];
  let c = goalIdx;
  while (c !== -1 && c !== startIdx) {
    const cx = c % COLS;
    const cz = (c - cx) / COLS;
    raw.push(gridToWorld(cx, cz));
    c = cameFrom[c];
  }
  raw.reverse();
  if (raw.length) raw[raw.length - 1] = [goalXZ[0], goalXZ[1]];

  // Simplify collinear intermediate points for silky smooth walking turns
  const simplified = [];
  for (let i = 0; i < raw.length; i++) {
    if (i === 0 || i === raw.length - 1) {
      simplified.push(raw[i]);
      continue;
    }
    const prev = simplified[simplified.length - 1];
    const next = raw[i + 1];
    const d1x = raw[i][0] - prev[0];
    const d1z = raw[i][1] - prev[1];
    const d2x = next[0] - raw[i][0];
    const d2z = next[1] - raw[i][1];
    const cross = Math.abs(d1x * d2z - d1z * d2x);
    if (cross > 0.04) simplified.push(raw[i]);
  }
  return simplified;
}

export function isPointBlocked(x, z) {
  if (x < BUILDING_BOUNDS.minX || x > BUILDING_BOUNDS.maxX || z < BUILDING_BOUNDS.minZ || z > BUILDING_BOUNDS.maxZ) {
    return false;
  }
  const [gx, gz] = worldToGrid(x, z);
  return BLOCKED_GRID[gz * COLS + gx] === 1;
}

/**
 * Clamp first-person walkthrough camera against solid interior walls & conference table
 * while allowing smooth entry through the south main entrance and all room doorways.
 */
export function clampWalkthroughCamera(nextXZ, prevXZ) {
  const [nx, nz] = nextXZ;
  // Exterior world boundary
  const clampedX = Math.max(-34, Math.min(34, nx));
  const clampedZ = Math.max(-28, Math.min(30, nz));
  if (!isPointBlocked(clampedX, clampedZ)) return [clampedX, clampedZ];
  // Axis sliding fallback so player glides smoothly along glass partitions
  if (!isPointBlocked(clampedX, prevXZ[1])) return [clampedX, prevXZ[1]];
  if (!isPointBlocked(prevXZ[0], clampedZ)) return [prevXZ[0], clampedZ];
  return [prevXZ[0], prevXZ[1]];
}
