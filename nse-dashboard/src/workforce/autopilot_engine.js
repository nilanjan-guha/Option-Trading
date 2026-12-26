/**
 * Hands-Free Autonomous Company Autopilot Engine (`src/workforce/autopilot_engine.js`)
 *
 * Runs automatically on `npm start` inside Mission Charter boundaries:
 *   1. QUOTA_AUTO_RESUME   — auto-resumes checkpointed tasks/jobs once AI credits cool down
 *   2. MARKET_SIGNAL_SCAN  — watches live market hours for verified aligned signals (advisory only)
 *   3. INTERNET_RESEARCH   — rotates domain web queries & ingests findings into Vector RAG DB
 *   4. STRATEGY_EVOLUTION  — off-hours bounded strategy improvement (author != reviewer)
 *   5. STUDIO_3D_EVOLUTION — regular 3D office upgrades by Aura / Pixel
 *   6. WORKLOAD_AUTO_HIRE  — hires specialist helpers when queue grows busy (capped safely)
 *   7. GIT_SAFE_SYNC       — safe `git fetch` on origin without touching `main`
 */

import { isLlmInCooldown } from "../core/ai_router.js";
import { safeGitFetch, safePushFeatureBranch } from "../agent_platform/tools/git_sync_service.js";
import { createOrMergeVerifiedPr, isProtectedBranch } from "../agent_platform/tools/git_release_tools.js";
import { deepDomainInternetResearch } from "../agent_platform/tools/research_tools.js";
import { getExecutableStrategy, getStrategyCatalog, recordStrategyBacktestSummary } from "../trading/strategy_catalog.js";
import { loadVaultCandlesForBacktest, runCandleBacktest } from "../trading/strategy_contract.js";
import { autoVerifyPendingLessons, runEvidenceBasedLearningCycle } from "./agent_learning.js";
import { AGENT_STATES, listDynamicAgents } from "./agent_registry.js";
import { emitWorkforceEvent } from "./event_bus.js";
import { MESSAGE_TYPES, sendAgentMessage } from "./message_bus.js";
import { MISSION_CHARTER } from "./mission_charter.js";
import { getOfficeStudioState, runOfficeStudioUpgradeCycle } from "./office_studio_manager.js";
import { getCurrentMarketSessionPlan } from "./scheduler.js";
import { JOB_STATES, listWorkforceJobs } from "./task_dispatcher.js";
import { isExecutionPausedFor } from "./workforce_controls.js";
import { getWorkforceDb } from "./workforce_db.js";

const META_KEY = "autopilot_state";

const RESEARCH_ROTATION = [
  "NIFTY options open interest PCR institutional flow analysis NSE",
  "India VIX intraday regime breakout false sweep filter options",
  "LightGBM financial time series walk forward validation prevent leakage",
  "React Three Fiber realistic indoor lighting shadows performance tips",
  "Smart Money Concepts liquidity sweep order block confirmation 5m",
  "Upstox API option chain greeks bid ask spread latency docs",
];

const DEFAULT_STATE = {
  enabled: true,
  autoRefreshUiOnBuild: true,
  charterVersion: MISSION_CHARTER.version,
  lanes: {
    QUOTA_AUTO_RESUME: { intervalMs: 45_000, lastRunMs: 0 },
    MARKET_SIGNAL_SCAN: { intervalMs: 180_000, lastRunMs: 0 },
    INTERNET_RESEARCH: { intervalMs: 600_000, lastRunMs: 0 },
    STRATEGY_EVOLUTION: { intervalMs: 420_000, lastRunMs: 0 },
    PEER_LEARNING_REVIEW: { intervalMs: 300_000, lastRunMs: 0 },
    STUDIO_3D_EVOLUTION: { intervalMs: 300_000, lastRunMs: 0 },
    PROACTIVE_CODE_UPGRADE: { intervalMs: 1_200_000, lastRunMs: 0 },
    WORKLOAD_AUTO_HIRE: { intervalMs: 300_000, lastRunMs: 0 },
    GIT_SAFE_SYNC: { intervalMs: 600_000, lastRunMs: 0 },
  },
  researchCursor: 0,
  strategyCursor: 0,
  proactiveCursor: 0,
  runCount: 0,
  lastTickAt: null,
  lastSummary: "Autopilot armed — hands-free on npm start",
};

let _memState = null;

function readState() {
  if (_memState) return _memState;
  const db = getWorkforceDb();
  if (db) {
    try {
      const row = db.prepare("SELECT value FROM wf_meta WHERE key = ?").get(META_KEY);
      if (row?.value) {
        const parsed = JSON.parse(row.value);
        _memState = {
          ...DEFAULT_STATE,
          ...parsed,
          lanes: Object.fromEntries(
            Object.entries(DEFAULT_STATE.lanes).map(([k, v]) => [k, { ...v, ...(parsed?.lanes?.[k] || {}) }])
          ),
        };
        return _memState;
      }
    } catch { /* ignore */ }
  }
  _memState = JSON.parse(JSON.stringify(DEFAULT_STATE));
  return _memState;
}

function writeState(st) {
  _memState = st;
  const db = getWorkforceDb();
  if (db) {
    try {
      db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES (?, ?)").run(META_KEY, JSON.stringify(st));
    } catch { /* ignore */ }
  }
  return st;
}

export function getAutopilotStatus() {
  const st = readState();
  return {
    enabled: Boolean(st.enabled),
    autoRefreshUiOnBuild: Boolean(st.autoRefreshUiOnBuild),
    charterVersion: MISSION_CHARTER.version,
    charterScope: MISSION_CHARTER.scope,
    runCount: st.runCount || 0,
    lastTickAt: st.lastTickAt,
    lastSummary: st.lastSummary,
    lanes: Object.fromEntries(
      Object.entries(st.lanes).map(([k, v]) => [k, { intervalMs: v.intervalMs, lastRunAt: v.lastRunMs ? new Date(v.lastRunMs).toISOString() : null }])
    ),
  };
}

export function setAutopilotEnabled(enabled) {
  const st = readState();
  st.enabled = Boolean(enabled);
  st.lastSummary = st.enabled ? "Autopilot enabled (hands-free)" : "Autopilot paused by operator";
  writeState(st);
  emitWorkforceEvent({
    roleId: "CHIEF_ORCHESTRATOR",
    department: "Executive Office",
    event: "AUTOPILOT_TOGGLED",
    status: st.enabled ? AGENT_STATES.ANALYZING : AGENT_STATES.PAUSED,
    message: st.lastSummary,
  });
  return { ok: true, autopilot: getAutopilotStatus() };
}

export async function runAutopilotTick({
  forceLane = null,
  offline = false,
  callbacks = {},
} = {}) {
  const st = readState();
  if (!forceLane && !st.enabled) {
    return { ok: true, skipped: true, reason: "Autopilot disabled" };
  }
  if (!forceLane && isExecutionPausedFor(null, null).paused) {
    return { ok: true, skipped: true, reason: "Workforce globally paused" };
  }

  const now = Date.now();
  const plan = getCurrentMarketSessionPlan(new Date(now));
  const due = (lane) => forceLane === lane || (!forceLane && now - (st.lanes[lane]?.lastRunMs || 0) >= st.lanes[lane].intervalMs);
  const actions = [];

  // 1. QUOTA_AUTO_RESUME — resume checkpointed work, archive stale failed tasks & auto-land verified PRs
  if (due("QUOTA_AUTO_RESUME") && callbacks.getContinuation && callbacks.resumeAll && !isLlmInCooldown()) {
    st.lanes.QUOTA_AUTO_RESUME.lastRunMs = now;
    try {
      const cont = callbacks.getContinuation();
      if (cont?.hasPendingWork || (cont?.autoApprovableCount || 0) > 0) {
        const res = await callbacks.resumeAll();
        const resumedTotal = (res.resumedTasks?.length || 0) + (res.retriedTasks?.length || 0) + (res.resumedJobs?.length || 0);
        if (resumedTotal > 0) actions.push(`resumed:${resumedTotal}`);
        if (res.archivedTasks?.length) actions.push(`archived:${res.archivedTasks.length}`);
        if (res.autoApprovedTasks?.length) actions.push(`auto_landed:${res.autoApprovedTasks.length}`);
      }
    } catch { /* ignore */ }
  }

  // 2. MARKET_SIGNAL_SCAN — advisory only during live market hours
  if (due("MARKET_SIGNAL_SCAN") && callbacks.runSignalWatch && (forceLane === "MARKET_SIGNAL_SCAN" || plan.session === "MARKET_HOURS")) {
    st.lanes.MARKET_SIGNAL_SCAN.lastRunMs = now;
    try {
      const sig = await callbacks.runSignalWatch();
      actions.push(sig?.alerted ? `signal_alert:${sig.signal?.symbol}` : `signal:${sig?.action || "WAIT"}`);
    } catch { /* ignore */ }
  }

  // 3. INTERNET_RESEARCH — safe domain lookup + Vector RAG ingestion
  if (due("INTERNET_RESEARCH")) {
    st.lanes.INTERNET_RESEARCH.lastRunMs = now;
    const query = RESEARCH_ROTATION[st.researchCursor % RESEARCH_ROTATION.length];
    st.researchCursor = (st.researchCursor + 1) % RESEARCH_ROTATION.length;
    try {
      const research = await deepDomainInternetResearch({
        query,
        roleId: "MACRO_NEWS_ANALYST",
        maxSources: 3,
        fetchPages: !offline,
        offline,
      });
      if (research.ok) {
        actions.push(`web_rag:+${research.ingestedCount}`);
        sendAgentMessage({
          senderRoleId: "MACRO_NEWS_ANALYST",
          recipientRoleId: "STRATEGY_RESEARCHER",
          conversationId: `CONV-AUTO-RES-${now}`,
          messageType: MESSAGE_TYPES.FINDING,
          content: `Internet research stored (+${research.ingestedCount} RAG chunks): "${query}" (${research.citations?.length || 0} cited sources).`,
          evidenceRefs: (research.citations || []).slice(0, 2).map((c) => c.host),
          providerUsed: research.engine || "web-rag",
        });
      }
    } catch { /* ignore */ }
  }

  // 4. STRATEGY_EVOLUTION — batch-backtest unrun enabled strategies + off-hours bounded improvement
  if (due("STRATEGY_EVOLUTION")) {
    st.lanes.STRATEGY_EVOLUTION.lastRunMs = now;
    try {
      const enabled = getStrategyCatalog().filter((s) => s.enabled);
      const unrun = enabled.filter((s) => s.backtestStatus === "NOT_RUN" || !(s.performanceHistory?.length));
      if (unrun.length > 0) {
        const vault = loadVaultCandlesForBacktest("NIFTY", { maxFiles: 35, split: "ALL" });
        if (vault?.ok && vault.candles?.length >= 40) {
          let btDone = 0;
          for (const stItem of unrun.slice(0, 4)) {
            const exec = getExecutableStrategy(stItem.strategyId);
            if (!exec) continue;
            const res = runCandleBacktest({
              strategy: exec,
              candles: vault.candles,
              symbol: "NIFTY",
              timeframe: "5m",
              initialCapital: 100000,
              slippageBps: 5,
              brokeragePerOrder: 20,
            });
            if (res?.ok) {
              res.datasetNote = `Vault (${vault.filesUsed.length} files)`;
              recordStrategyBacktestSummary(stItem.strategyId, res);
              btDone += 1;
            }
          }
          if (btDone > 0) actions.push(`batch_bt:${btDone}`);
        }
      }
      if (callbacks.improveStrategy && (forceLane === "STRATEGY_EVOLUTION" || plan.session !== "MARKET_HOURS") && enabled.length) {
        const pick = enabled[st.strategyCursor % enabled.length];
        st.strategyCursor = (st.strategyCursor + 1) % enabled.length;
        const imp = callbacks.improveStrategy({ strategyId: pick.strategyId, symbol: "NIFTY" });
        actions.push(`strat:${pick.strategyId}:${imp?.ok ? (imp.approved ? "APPROVED" : "REJECTED") : "SKIPPED"}`);
      }
    } catch { /* ignore */ }
  }

  // 8. PEER_LEARNING_REVIEW — extract job/loss lessons & graduate via independent reviewer
  if (due("PEER_LEARNING_REVIEW")) {
    st.lanes.PEER_LEARNING_REVIEW.lastRunMs = now;
    try {
      runEvidenceBasedLearningCycle();
      const v = autoVerifyPendingLessons({ maxPerRun: 5 });
      if (v.verifiedCount > 0 || v.rejectedCount > 0) {
        actions.push(`learn:+${v.verifiedCount}ver/${v.rejectedCount}rej`);
      }
    } catch { /* ignore */ }
  }

  // 5. STUDIO_3D_EVOLUTION — continuous 3D office upgrades
  if (due("STUDIO_3D_EVOLUTION") && getOfficeStudioState().autoUpgradeEnabled) {
    st.lanes.STUDIO_3D_EVOLUTION.lastRunMs = now;
    try {
      const artist = listDynamicAgents({ includeRetired: false }).find((a) => a.specialty === "STUDIO_3D_ARTIST");
      const actorRoleId = artist ? artist.id : "FRONTEND_DEVELOPER";
      const cycleTheme = (st.runCount || 0) % 3 === 0;
      const up = runOfficeStudioUpgradeCycle({ actorRoleId, cycleTheme });
      if (up.ok) actions.push(`studio:Lv${up.state.upgradeLevel}`);
    } catch { /* ignore */ }
  }

  // 9. PROACTIVE_CODE_UPGRADE — continuous real isolated-worktree UI/strategy/backend upgrades
  if (due("PROACTIVE_CODE_UPGRADE") && callbacks.dispatchProactiveUpgrade && (offline || !isLlmInCooldown())) {
    st.lanes.PROACTIVE_CODE_UPGRADE.lastRunMs = now;
    const cursor = st.proactiveCursor || 0;
    st.proactiveCursor = (cursor + 1) % 3;
    try {
      const res = callbacks.dispatchProactiveUpgrade({ cursor, offline });
      if (res?.task?.taskId) actions.push(`upgrade_task:${res.task.taskId}(${res.roleId})`);
      else if (res?.dryRun) actions.push(`upgrade_plan:${res.roleId}`);
    } catch { /* ignore */ }
  }

  // 6. WORKLOAD_AUTO_HIRE — Astra spawns helpers when queue gets busy
  if (due("WORKLOAD_AUTO_HIRE") && callbacks.hireSpecialist) {
    st.lanes.WORKLOAD_AUTO_HIRE.lastRunMs = now;
    try {
      const dyn = listDynamicAgents({ includeRetired: false });
      const queued = listWorkforceJobs(30).filter((j) => [JOB_STATES.QUEUED, JOB_STATES.PENDING].includes(j.status)).length;
      if (dyn.length < 4 && (queued >= 5 || (forceLane === "WORKLOAD_AUTO_HIRE"))) {
        const hasArtist = dyn.some((a) => a.specialty === "STUDIO_3D_ARTIST");
        const specialty = !hasArtist ? "STUDIO_3D_ARTIST" : plan.session === "MARKET_HOURS" ? "SIGNAL_SCOUT" : "STRATEGY_BUILDER";
        const h = callbacks.hireSpecialist({ specialty, hiredByRoleId: "CHIEF_ORCHESTRATOR" });
        if (h?.ok) actions.push(`hired:${h.agent.name}`);
      }
    } catch { /* ignore */ }
  }

  // 7. GIT_SAFE_SYNC — safe fetch + push on non-protected feature/agent branch (never touches main)
  if (due("GIT_SAFE_SYNC")) {
    st.lanes.GIT_SAFE_SYNC.lastRunMs = now;
    try {
      const f = safeGitFetch();
      actions.push(f?.ok ? "git_fetch:OK" : "git_fetch:OFFLINE");
      const p = safePushFeatureBranch();
      if (p?.pushed) {
        actions.push(`git_push:${p.branch}(+${p.ahead})`);
        if (p.branch && !isProtectedBranch(p.branch)) {
          const pr = createOrMergeVerifiedPr({
            branchName: p.branch,
            baseBranch: "main",
            title: `Autonomous AI Company update (${p.branch})`,
            body: `Automated sync of ${p.ahead} verified commit(s) from ${p.branch}.`,
            verified: true,
            enableAutoMerge: true,
            dryRun: Boolean(offline),
          });
          actions.push(`pr:${pr.status || "OPEN"}`);
        }
      } else if (p?.blocked) {
        actions.push("git_push:BLOCKED_MAIN");
      }
    } catch { /* ignore */ }
  }

  st.runCount = (st.runCount || 0) + 1;
  st.lastTickAt = new Date(now).toISOString();
  st.lastSummary = actions.length ? `Tick #${st.runCount}: ${actions.join(" · ")}` : `Tick #${st.runCount}: calm (${plan.session})`;
  writeState(st);

  if (actions.length) {
    emitWorkforceEvent({
      roleId: "CHIEF_ORCHESTRATOR",
      department: "Executive Office",
      event: "AUTOPILOT_TICK",
      status: AGENT_STATES.ANALYZING,
      message: st.lastSummary,
      meta: { actions, session: plan.session },
    });
  }

  return { ok: true, actions, session: plan.session, autopilot: getAutopilotStatus() };
}
