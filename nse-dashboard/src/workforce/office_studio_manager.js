/**
 * Persistent 3D Office Studio Manager (`src/workforce/office_studio_manager.js`)
 *
 * Allows the 3D Studio Agent (Pixel or dynamically hired STUDIO_3D_ARTIST) and Astra
 * to evolve the office theme, lighting, greenery, architectural details, and decor
 * continuously over time, backed by SQLite `wf_meta` with JSON fallback.
 */

import fs from "fs";
import path from "path";
import { DASHBOARD_ROOT } from "../agent_platform/repository/project_indexer.js";
import { ensureDir } from "../automation_agents/redactor.js";
import { AGENT_STATES, getRoleById, updateAgentState } from "./agent_registry.js";
import { emitWorkforceEvent } from "./event_bus.js";
import { MESSAGE_TYPES, sendAgentMessage } from "./message_bus.js";
import { checkRolePermission } from "./permissions.js";
import { getWorkforceDb } from "./workforce_db.js";

const FALLBACK_DIR = path.join(DASHBOARD_ROOT, "data", "shards");
const FALLBACK_FILE = path.join(FALLBACK_DIR, "office_studio_state.json");
const META_KEY = "office_studio_state";

export const STUDIO_THEMES = [
  "CORPORATE_DAYLIGHT",
  "WARM_ARCHITECTURAL",
  "SUNSET_TRADING_FLOOR",
  "SLATE_EXECUTIVE",
];

export const LIGHTING_MODES = ["AUTO_IST_CLOCK", "DAYLIGHT", "GOLDEN_HOUR", "NIGHT_DESK"];

const DEFAULT_STUDIO_STATE = {
  theme: "CORPORATE_DAYLIGHT",
  lightingMode: "AUTO_IST_CLOCK",
  upgradeLevel: 2,
  iterationCount: 0,
  autoUpgradeEnabled: true,
  decorProps: {
    loungeCoffeeBar: true,
    acousticSlats: true,
    deskLamps: true,
    greeneryLevel: 2,
    monitorDashboards: true,
    glassMullions: true,
    receptionDesk: true,
    wallArt: true,
    ambientTicker: true,
    liveTickerRibbon: true,
    atriumChandeliers: true,
    dataConduits: true,
    courtyardFountain: true,
    holoStrategyCore: true,
  },
  lastUpgradedAt: null,
  lastUpgradedBy: "FRONTEND_DEVELOPER",
  history: [],
};

const UPGRADE_PLAYBOOK = [
  { key: "greenery", label: "Added lush indoor planters & foliage clusters around corridors" },
  { key: "lighting", label: "Tuned warm architectural recessed lighting & desk lamp glow" },
  { key: "slats", label: "Refined acoustic walnut slat walls & framed market art panels" },
  { key: "monitors", label: "Refreshed live dual-monitor trading/code/3D viewport textures" },
  { key: "lounge", label: "Polished breakout espresso bar & modern lounge seating" },
  { key: "facade", label: "Enhanced glass mullions, brushed steel frames & exterior plaza" },
  { key: "ticker", label: "Activated live north-wall LED market & strategy ticker ribbon" },
  { key: "chandeliers", label: "Suspended brass-and-glass atrium pendant rings above Executive HQ" },
  { key: "conduits", label: "Illuminated animated floor data conduits & courtyard reflecting pool" },
  { key: "holocore", label: "Activated rotating 3D holographic strategy intelligence core" },
];

function cloneDefault() {
  return {
    ...DEFAULT_STUDIO_STATE,
    decorProps: { ...DEFAULT_STUDIO_STATE.decorProps },
    history: [],
  };
}

function readRawState() {
  const db = getWorkforceDb();
  if (db) {
    try {
      const row = db.prepare("SELECT value FROM wf_meta WHERE key = ?").get(META_KEY);
      if (row?.value) {
        const parsed = JSON.parse(row.value);
        return {
          ...cloneDefault(),
          ...parsed,
          decorProps: { ...DEFAULT_STUDIO_STATE.decorProps, ...(parsed?.decorProps || {}) },
          history: Array.isArray(parsed?.history) ? parsed.history : [],
        };
      }
    } catch { /* fall through */ }
  }
  try {
    if (fs.existsSync(FALLBACK_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(FALLBACK_FILE, "utf8"));
      return {
        ...cloneDefault(),
        ...parsed,
        decorProps: { ...DEFAULT_STUDIO_STATE.decorProps, ...(parsed?.decorProps || {}) },
        history: Array.isArray(parsed?.history) ? parsed.history : [],
      };
    }
  } catch { /* ignore */ }
  return cloneDefault();
}

function writeRawState(state) {
  const serialized = JSON.stringify(state);
  const db = getWorkforceDb();
  if (db) {
    try {
      db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES (?, ?)").run(META_KEY, serialized);
    } catch { /* ignore */ }
  }
  try {
    ensureDir(FALLBACK_DIR);
    fs.writeFileSync(FALLBACK_FILE, JSON.stringify(state, null, 2), "utf8");
  } catch { /* ignore */ }
  return state;
}

export function getOfficeStudioState() {
  const st = readRawState();
  const iter = Number(st.iterationCount || 0);
  const nextItem = UPGRADE_PLAYBOOK[iter % UPGRADE_PLAYBOOK.length];
  return {
    ...st,
    nextUpgradePreview: nextItem?.label || null,
  };
}

export function updateOfficeStudioConfig(patch = {}) {
  const cur = readRawState();
  const next = {
    ...cur,
    decorProps: { ...cur.decorProps, ...(patch.decorProps && typeof patch.decorProps === "object" ? patch.decorProps : {}) },
  };
  if (patch.theme && STUDIO_THEMES.includes(patch.theme)) next.theme = patch.theme;
  if (patch.lightingMode && LIGHTING_MODES.includes(patch.lightingMode)) next.lightingMode = patch.lightingMode;
  if (typeof patch.autoUpgradeEnabled === "boolean") next.autoUpgradeEnabled = patch.autoUpgradeEnabled;
  if (Number.isFinite(Number(patch.upgradeLevel))) {
    next.upgradeLevel = Math.max(1, Math.min(12, Math.round(Number(patch.upgradeLevel))));
  }
  if (Number.isFinite(Number(patch.greeneryLevel))) {
    next.decorProps.greeneryLevel = Math.max(1, Math.min(3, Math.round(Number(patch.greeneryLevel))));
  }
  next.lastUpgradedAt = new Date().toISOString();
  writeRawState(next);
  emitWorkforceEvent({
    roleId: patch.actorRoleId || "FRONTEND_DEVELOPER",
    department: "Engineering",
    event: "STUDIO_CONFIG_UPDATED",
    status: AGENT_STATES.COMPLETED,
    message: `3D Office theme set to ${next.theme} (${next.lightingMode}, Lv.${next.upgradeLevel})`,
    meta: { theme: next.theme, lightingMode: next.lightingMode, upgradeLevel: next.upgradeLevel },
  });
  return { ok: true, state: next };
}

export function runOfficeStudioUpgradeCycle({
  actorRoleId = "FRONTEND_DEVELOPER",
  note = null,
  cycleTheme = true,
} = {}) {
  const perm = checkRolePermission(actorRoleId, "upgrade_office_studio");
  if (!perm.allowed) {
    return { ok: false, blocked: true, error: perm.reason || `Role ${actorRoleId} lacks upgrade_office_studio permission` };
  }
  const actor = getRoleById(actorRoleId);
  const cur = readRawState();
  const prevIter = Number(cur.iterationCount || 0);
  const nextLevel = Math.min(12, cur.upgradeLevel + 1);
  const themeIdx = STUDIO_THEMES.indexOf(cur.theme);
  const nextTheme = cycleTheme ? STUDIO_THEMES[(themeIdx + 1) % STUDIO_THEMES.length] : cur.theme;
  const playItem = UPGRADE_PLAYBOOK[prevIter % UPGRADE_PLAYBOOK.length];
  const nextGreenery = Math.max(1, Math.min(3, (cur.decorProps.greeneryLevel % 3) + 1));
  const now = new Date().toISOString();
  const summaryText = note || playItem.label;

  const entry = {
    id: `STU-${Date.now()}`,
    actorRoleId,
    actorName: actor?.name || actorRoleId,
    upgradeLevel: nextLevel,
    iteration: prevIter + 1,
    theme: nextTheme,
    greeneryLevel: nextGreenery,
    note: summaryText,
    ts: now,
  };

  const next = {
    ...cur,
    theme: nextTheme,
    upgradeLevel: nextLevel,
    iterationCount: prevIter + 1,
    decorProps: {
      ...cur.decorProps,
      loungeCoffeeBar: true,
      acousticSlats: true,
      deskLamps: true,
      monitorDashboards: true,
      glassMullions: true,
      receptionDesk: true,
      wallArt: true,
      ambientTicker: true,
      liveTickerRibbon: true,
      atriumChandeliers: true,
      dataConduits: true,
      courtyardFountain: true,
      holoStrategyCore: true,
      greeneryLevel: nextGreenery,
    },
    lastUpgradedAt: now,
    lastUpgradedBy: actorRoleId,
    history: [entry, ...(cur.history || [])].slice(0, 20),
  };
  writeRawState(next);

  updateAgentState(actorRoleId, {
    status: AGENT_STATES.COMPLETED,
    lastAction: `3D Office upgraded to Lv.${nextLevel} (${nextTheme})`,
    lastFinding: summaryText,
  });

  sendAgentMessage({
    senderRoleId: actorRoleId,
    recipientRoleId: "BROADCAST",
    conversationId: `CONV-STUDIO-${Date.now()}`,
    messageType: MESSAGE_TYPES.FINDING,
    content: `3D Office upgraded to Lv.${nextLevel} (${nextTheme}): ${summaryText}. Greenery Lv.${nextGreenery} live!`,
    evidenceRefs: [entry.id],
    providerUsed: "office-studio-manager",
  });

  emitWorkforceEvent({
    roleId: actorRoleId,
    department: actor?.department || "Engineering",
    event: "STUDIO_UPGRADED",
    status: AGENT_STATES.COMPLETED,
    message: `3D Office evolved -> Lv.${nextLevel} (${nextTheme})`,
    meta: entry,
  });

  return { ok: true, upgrade: entry, state: next };
}
