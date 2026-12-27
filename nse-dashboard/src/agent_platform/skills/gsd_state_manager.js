/**
 * GSD-Core Inspired Persistent Anti-Context-Rot State Manager
 * (agent_platform/skills/gsd_state_manager.js)
 *
 * Writes human-readable Markdown continuity artifacts under `nse-dashboard/data/planning/`:
 *   - STATE.md         (current phase, goals, P&L, brain stats, open work)
 *   - CONTEXT.md       (charter invariants, active mistake guards, skill roster)
 *   - continue-here.md (exact resume checklist across restarts / AI quota pauses)
 */

import fs from "fs";
import path from "path";
import { ensureDir } from "../../automation_agents/redactor.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";
import { listAgentSkills } from "./skill_registry.js";

export const GSD_PLANNING_DIR = path.join(DASHBOARD_ROOT, "data", "planning");

const STATE_FILE = path.join(GSD_PLANNING_DIR, "STATE.md");
const CONTEXT_FILE = path.join(GSD_PLANNING_DIR, "CONTEXT.md");
const CONTINUE_FILE = path.join(GSD_PLANNING_DIR, "continue-here.md");

function writeTextAtomic(filePath, content) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, String(content || ""), "utf8");
  fs.renameSync(tmp, filePath);
}

function readTextSafe(filePath) {
  try {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  } catch {
    return "";
  }
}

export function syncGsdPlanningState({ workforceSnapshot = null, extraNote = "" } = {}) {
  const now = new Date().toISOString();
  const snap = workforceSnapshot || {};
  const tracker = snap.intelligenceTracker?.scorecard || {};
  const shadow = snap.shadowTrading || {};
  const brain = snap.cognitiveBrain || {};
  const cont = snap.continuation || {};
  const skills = listAgentSkills();
  const guards = snap.intelligenceTracker?.activeMistakeGuards || [];

  const stateMd = [
    "# Autonomous AI Trading Company — STATE",
    "",
    `- **Updated:** ${now}`,
    `- **Charter Scope:** ${snap.charter?.scope || "option_trading_advisory_only"} (v${snap.charter?.version || "1.0"})`,
    `- **Autopilot:** ${snap.autopilot?.enabled ? "ENABLED" : "PAUSED"} (${snap.autopilot?.lastSummary || "ready"})`,
    `- **Storage:** ${snap.storageMode || "node:sqlite (WAL)"}`,
    `- **Active Staff:** ${snap.activityCounts?.working ?? 0} working / ${snap.activityCounts?.total ?? 20} total`,
    `- **Shadow Paper P&L (Virtual):** ₹${shadow.virtualNetPnl ?? 0} (${shadow.openCount ?? 0} open, ${shadow.closedCount ?? 0} closed, Win% ${shadow.winRatePct ?? "--"})`,
    `- **Cognitive Brain:** ${brain.status || "READY_BASELINE"} (steps=${brain.trainingSteps ?? 0}, replays=${brain.consolidationCycles ?? 0}, blindSpot=${brain.activeBlindSpot || "none"})`,
    `- **Tracker Scorecard:** signals=${tracker.signalsLogged ?? 0}, guards=${tracker.mistakeGuardsActive ?? 0}, research=${tracker.researchDistilled ?? 0}, stratImproved=${tracker.strategiesImproved ?? 0}, verifiedRAG=${tracker.verifiedRagChunks ?? 0}`,
    extraNote ? `- **Note:** ${extraNote}` : "",
    "",
  ].filter(Boolean).join("\n");

  const contextMd = [
    "# Persistent CONTEXT & Hard Invariants",
    "",
    "## Non-Negotiable Safety Rules",
    "- Advisory / Virtual Shadow Paper Only — NEVER execute real-money broker orders.",
    "- Fail closed (`WAIT` / `SETUP_PENDING`) on missing live option quotes, spreads, expiry, or extreme VIX (`>= 25`).",
    "- Sealed 15% blind holdout & independent reviewer (`proposerRoleId !== reviewerRoleId`) on strategy changes.",
    "- Zero `<input>` or `<form>` elements in AI Hub / 3D Studio UI panels.",
    "- Zero hardcoded secrets; keep `.env` and `data/` untracked.",
    "",
    `## Installed Agent Skills (${skills.length})`,
    ...skills.map((s) => `- **${s.name}** (${s.source}): ${s.description}`),
    "",
    `## Active Mistake-Prevention Guards (${guards.length})`,
    ...(guards.length
      ? guards.slice(0, 6).map((g) => `- [${g.status}] ${g.title}: ${g.summary}`)
      : ["- None recorded yet."]),
    "",
  ].join("\n");

  const pendingItems = [];
  if (cont.quotaStoppedCount > 0) {
    pendingItems.push(`Resume ${cont.quotaStoppedCount} AI-quota-paused job/task(s) once credits recover.`);
  }
  if (cont.hasPendingWork) {
    pendingItems.push("Continue remaining checkpointed engineering/workforce tasks.");
  }
  if (brain.activeBlindSpot) {
    pendingItems.push(`Study brain blind spot: ${brain.activeBlindSpot}.`);
  }
  if (!pendingItems.length) {
    pendingItems.push("System calm — run live market monitoring during 09:15–15:30 IST and off-hours strategy/ML evolution.");
  }

  const continueMd = [
    "# Continue Here — Session Resume Checklist",
    "",
    `- **Snapshot At:** ${now}`,
    `- **Pending Work Flag:** ${cont.hasPendingWork ? "YES" : "NO"}`,
    `- **AI Quota Stopped:** ${cont.quotaStoppedCount ?? 0}`,
    "",
    "## Next Actions",
    ...pendingItems.map((it, idx) => `${idx + 1}. ${it}`),
    "",
  ].join("\n");

  writeTextAtomic(STATE_FILE, stateMd);
  writeTextAtomic(CONTEXT_FILE, contextMd);
  writeTextAtomic(CONTINUE_FILE, continueMd);

  return {
    ok: true,
    planningDir: "data/planning",
    updatedAt: now,
    files: { state: stateMd, context: contextMd, continueHere: continueMd },
  };
}

export function readGsdPlanningState() {
  const state = readTextSafe(STATE_FILE);
  const context = readTextSafe(CONTEXT_FILE);
  const continueHere = readTextSafe(CONTINUE_FILE);
  let updatedAt = null;
  try {
    if (fs.existsSync(STATE_FILE)) updatedAt = fs.statSync(STATE_FILE).mtime.toISOString();
  } catch { updatedAt = null; }
  const exists = Boolean(state || context || continueHere);
  return {
    ok: true,
    exists,
    planningDir: "data/planning",
    updatedAt,
    files: { state, context, continueHere },
    compactSummary: state ? state.split("\n").filter((l) => l.startsWith("- ")).slice(0, 5).join(" | ") : "GSD state not synced yet",
  };
}

export function getGsdCompactContext(maxChars = 650) {
  const cur = readGsdPlanningState();
  if (!cur.exists) return "";
  const lines = [
    ...cur.files.state.split("\n").filter((l) => l.startsWith("- ")).slice(0, 4),
    ...cur.files.continueHere.split("\n").filter((l) => /^\d+\.\s/.test(l)).slice(0, 2),
  ];
  return lines.join(" | ").slice(0, maxChars);
}
