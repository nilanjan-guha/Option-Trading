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
import { getMarketSnapshot, getOptionChainSnapshot } from "../agent_platform/tools/market_context_tools.js";
import { syncGsdPlanningState } from "../agent_platform/skills/gsd_state_manager.js";
import { triggerMlRetrainIfNeeded } from "../agent_platform/tools/ml_bridge.js";
import { auditAndEnhanceRagStore } from "../agent_platform/repository/vector_rag_store.js";
import { deepDomainInternetResearch } from "../agent_platform/tools/research_tools.js";
import { readJsonSafe } from "../automation_agents/redactor.js";
import { getExecutableStrategy, getStrategyCatalog, recordStrategyBacktestSummary } from "../trading/strategy_catalog.js";
import { loadVaultCandlesForBacktest, runCandleBacktest } from "../trading/strategy_contract.js";
import { STRATEGY_PLAYBOOK_FILE } from "../trading/strategy_library.js";
import { autoVerifyPendingLessons, listEmployeeLessons, runEvidenceBasedLearningCycle } from "./agent_learning.js";
import { AGENT_STATES, listDynamicAgents } from "./agent_registry.js";
import { runBrainConsolidationCycle } from "./cognitive_brain.js";
import { generateEodReportCard } from "./eod_reporter.js";
import { emitWorkforceEvent } from "./event_bus.js";
import { generateLiveMarketTradeBrief, getEndToEndSignalSnapshot } from "./global_signal_engine.js";
import { recordIntelligenceEntry, TRACKER_CATEGORIES } from "./intelligence_tracker.js";
import { MESSAGE_TYPES, sendAgentMessage } from "./message_bus.js";
import { MISSION_CHARTER } from "./mission_charter.js";
import { getOfficeStudioState, runOfficeStudioUpgradeCycle } from "./office_studio_manager.js";
import { getCurrentMarketSessionPlan } from "./scheduler.js";
import { evaluateShadowPaperTradesTick } from "./shadow_paper_trader.js";
import { JOB_STATES, listWorkforceJobs } from "./task_dispatcher.js";
import { listLossInvestigations } from "./trade_loss_investigator.js";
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
  "NSE NIFTY options gamma pin theta decay expiry intraday risk management",
  "hybrid vector BM25 RAG retrieval reranking self-critique knowledge base",
];

/**
 * Dynamically pick the highest-value internet research topic aligned to real gaps:
 *   1. Priority queue populated by repeated-loss investigations
 *   2. Recent loss investigation root causes not yet researched
 *   3. Negative 2Y Vault strategy playbook buckets
 *   4. Rotating domain curriculum fallback
 */
export function selectGoalDrivenResearchTopic(st = null) {
  const state = st || readState();
  const recent = Array.isArray(state.recentResearchTopics) ? state.recentResearchTopics : [];
  const rememberTopic = (key) => {
    const next = [key, ...recent.filter((x) => x !== key)].slice(0, 12);
    state.recentResearchTopics = next;
  };

  // Priority 1: Explicit queue from repeated loss investigations
  const db = getWorkforceDb();
  if (db) {
    try {
      const row = db.prepare("SELECT value FROM wf_meta WHERE key = 'priority_research_queue'").get();
      let queue = [];
      try { queue = JSON.parse(row?.value || "[]"); } catch { queue = []; }
      if (Array.isArray(queue) && queue.length > 0) {
        const picked = queue.shift();
        db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES ('priority_research_queue', ?)")
          .run(JSON.stringify(queue));
        if (picked?.query) {
          rememberTopic(picked.query);
          return {
            query: picked.query,
            goalContext: picked.goalContext || `Priority loss root-cause research (${picked.investigationId || "loss"})`,
            source: "PRIORITY_LOSS_QUEUE",
          };
        }
      }
    } catch { /* fallback below */ }
  }

  // Priority 2: Recent loss investigations not recently researched
  try {
    const losses = listLossInvestigations(10);
    for (const inv of losses) {
      const cause = String(inv?.rootCauseCategory || "").trim();
      if (!cause || cause === "INSUFFICIENT_EVIDENCE") continue;
      const key = `loss:${inv.symbol}:${inv.strategyId}:${cause}`;
      if (recent.includes(key)) continue;
      rememberTopic(key);
      return {
        query: `NSE ${inv.symbol} options ${inv.strategyId} ${cause} false breakout filter intraday`,
        goalContext: `Reduce repeated ${cause} losses on ${inv.symbol} ${inv.strategyId}`,
        source: "RECENT_LOSS",
      };
    }
  } catch { /* fallback below */ }

  // Priority 3: Negative 2Y Vault playbook buckets
  try {
    const pb = readJsonSafe(STRATEGY_PLAYBOOK_FILE, {});
    const weakList = [];
    for (const [sym, regs] of Object.entries(pb?.playbook || {})) {
      for (const [reg, slot] of Object.entries(regs || {})) {
        const pnl = Number(slot?.vaultStats?.netPnl ?? 0);
        if (pnl < 0) weakList.push({ sym, reg, pnl });
      }
    }
    weakList.sort((a, b) => a.pnl - b.pnl);
    for (const w of weakList) {
      const key = `vault:${w.sym}:${w.reg}`;
      if (recent.includes(key)) continue;
      rememberTopic(key);
      return {
        query: `${w.sym} options ${w.reg} regime drawdown control intraday filter`,
        goalContext: `Improve negative 2Y Vault bucket ${w.sym}.${w.reg} (₹${w.pnl.toFixed(0)})`,
        source: "WEAK_VAULT_BUCKET",
      };
    }
  } catch { /* fallback below */ }

  // Priority 4: Domain rotation fallback
  const cursor = Number(state.researchCursor || 0);
  const query = RESEARCH_ROTATION[cursor % RESEARCH_ROTATION.length];
  state.researchCursor = (cursor + 1) % RESEARCH_ROTATION.length;
  rememberTopic(query);
  return {
    query,
    goalContext: "Continuous domain knowledge expansion",
    source: "ROTATION",
  };
}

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
    SHADOW_TRADING_TICK: { intervalMs: 60_000, lastRunMs: 0 },
    ML_RETRAIN_CHECK: { intervalMs: 21_600_000, lastRunMs: 0 },
    EOD_REPORT_CARD: { intervalMs: 900_000, lastRunMs: 0 },
    BRAIN_CONSOLIDATION: { intervalMs: 900_000, lastRunMs: 0 },
  },
  researchCursor: 0,
  recentResearchTopics: [],
  strategyCursor: 0,
  proactiveCursor: 0,
  lastEodReportDate: null,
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

let _autopilotRunning = false;

export async function runAutopilotTick({
  forceLane = null,
  offline = false,
  callbacks = {},
} = {}) {
  if (_autopilotRunning) {
    return { ok: true, skipped: true, reason: "Autopilot tick already in progress" };
  }
  const st = readState();
  if (!forceLane && !st.enabled) {
    return { ok: true, skipped: true, reason: "Autopilot disabled" };
  }
  if (!forceLane && isExecutionPausedFor(null, null).paused) {
    return { ok: true, skipped: true, reason: "Workforce globally paused" };
  }

  _autopilotRunning = true;
  const now = Date.now();
  const plan = getCurrentMarketSessionPlan(new Date(now));
  const due = (lane) => forceLane === lane || (!forceLane && now - (st.lanes[lane]?.lastRunMs || 0) >= st.lanes[lane].intervalMs);
  const actions = [];

  try {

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

  // 2. MARKET_SIGNAL_SCAN — advisory only during live market hours + deep trade brief
  if (due("MARKET_SIGNAL_SCAN") && callbacks.runSignalWatch && (forceLane === "MARKET_SIGNAL_SCAN" || plan.session === "MARKET_HOURS")) {
    st.lanes.MARKET_SIGNAL_SCAN.lastRunMs = now;
    try {
      const sig = await callbacks.runSignalWatch();
      actions.push(sig?.alerted ? `signal_alert:${sig.signal?.symbol}` : `signal:${sig?.action || "WAIT"}`);
      if (sig?.alerted || forceLane === "MARKET_SIGNAL_SCAN") {
        await generateLiveMarketTradeBrief({
          symbol: sig?.signal?.symbol || null,
          force: false,
          useLlm: !offline,
        }).catch(() => null);
      }
    } catch { /* ignore */ }
  }

  // 3. INTERNET_RESEARCH — dynamic goal-driven lookup + LLM distillation into Vector RAG
  if (due("INTERNET_RESEARCH")) {
    st.lanes.INTERNET_RESEARCH.lastRunMs = now;
    const topic = selectGoalDrivenResearchTopic(st);
    try {
      const research = await deepDomainInternetResearch({
        query: topic.query,
        roleId: "MACRO_NEWS_ANALYST",
        maxSources: 3,
        fetchPages: !offline,
        offline,
        synthesize: true,
        goalContext: topic.goalContext,
      });
      if (research.ok) {
        actions.push(`web_rag:+${research.ingestedCount}(${topic.source})`);
        sendAgentMessage({
          senderRoleId: "MACRO_NEWS_ANALYST",
          recipientRoleId: "STRATEGY_RESEARCHER",
          conversationId: `CONV-AUTO-RES-${now}`,
          messageType: MESSAGE_TYPES.FINDING,
          content: `[${topic.source}] Research stored (+${research.ingestedCount} RAG chunks): "${topic.query}" — ${research.knowledgeCard?.summary?.slice(0, 160) || `${research.citations?.length || 0} cited sources.`}`,
          evidenceRefs: (research.citations || []).slice(0, 2).map((c) => c.host),
          providerUsed: research.knowledgeCard?.synthesizedByLlm ? "llm-web-rag" : (research.engine || "web-rag"),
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

  // 8. PEER_LEARNING_REVIEW — extract job/loss lessons, graduate via independent reviewer & self-enhance RAG
  if (due("PEER_LEARNING_REVIEW")) {
    st.lanes.PEER_LEARNING_REVIEW.lastRunMs = now;
    try {
      runEvidenceBasedLearningCycle();
      const v = autoVerifyPendingLessons({ maxPerRun: 5 });
      if (v.verifiedCount > 0 || v.rejectedCount > 0) {
        actions.push(`learn:+${v.verifiedCount}ver/${v.rejectedCount}rej`);
      }
      const ragEnh = auditAndEnhanceRagStore({ syncLessons: listEmployeeLessons(150) });
      if (ragEnh?.ok && (ragEnh.lessonsPromoted > 0 || ragEnh.totalPruned > 0 || ragEnh.lessonsRemoved > 0)) {
        actions.push(`rag_enh:+${ragEnh.lessonsPromoted}ver/-${ragEnh.totalPruned + ragEnh.lessonsRemoved}pruned`);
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

  // 10. SHADOW_TRADING_TICK — virtual paper trade open/trail/close + counterfactual grading
  const shadowIstHhmm = Number(
    new Date(now).toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(11, 16).replace(":", "")
  );
  const inShadowEodWindow = shadowIstHhmm >= 1518 && shadowIstHhmm <= 1545;
  if (due("SHADOW_TRADING_TICK") && (forceLane === "SHADOW_TRADING_TICK" || plan.session === "MARKET_HOURS" || inShadowEodWindow)) {
    st.lanes.SHADOW_TRADING_TICK.lastRunMs = now;
    try {
      const signalBundle = await getEndToEndSignalSnapshot({ forceGlobal: false, skipStaleRefresh: true }).catch(() => null);
      const marketSnap = getMarketSnapshot();
      const optionChainMap = {
        NIFTY: getOptionChainSnapshot("NIFTY"),
        BANKNIFTY: getOptionChainSnapshot("BANKNIFTY"),
        SENSEX: getOptionChainSnapshot("SENSEX"),
      };
      const tick = evaluateShadowPaperTradesTick({
        signalBundle,
        marketSnap,
        optionChainMap,
        forceEodClose: inShadowEodWindow,
        nowMs: now,
      });
      if (tick?.openAttempt?.opened) actions.push(`shadow_open:${tick.openAttempt.symbol}`);
      if (tick?.mtm?.closed?.length) actions.push(`shadow_closed:${tick.mtm.closed.length}`);
      if (tick?.grading?.gradedCount) actions.push(`graded:${tick.grading.gradedCount}`);
    } catch { /* ignore */ }
  }

  // 11. ML_RETRAIN_CHECK — off-hours Python LightGBM freshness check & retrain trigger
  if (due("ML_RETRAIN_CHECK") && !offline && (forceLane === "ML_RETRAIN_CHECK" || plan.session !== "MARKET_HOURS")) {
    st.lanes.ML_RETRAIN_CHECK.lastRunMs = now;
    try {
      const mlOut = await triggerMlRetrainIfNeeded({ symbol: "NIFTY", maxFiles: 24, maxAgeHours: 24, force: forceLane === "ML_RETRAIN_CHECK" });
      if (mlOut?.trained) {
        actions.push(`ml_retrain:OK(AUC:${mlOut.newAuc ?? "--"})`);
        recordIntelligenceEntry({
          category: TRACKER_CATEGORIES.AUTOPILOT_GOAL_CHECK,
          roleId: "ML_SCIENTIST",
          title: "Python ML Retrained",
          summary: `AUC ${mlOut.previousAuc ?? "--"} -> ${mlOut.newAuc ?? "--"}`,
          status: "COMPLETED",
          score: mlOut.newAuc ?? null,
        });
      }
    } catch { /* ignore */ }
  }

  // 12. EOD_REPORT_CARD — daily 15:35+ IST report card (once per IST date)
  if (due("EOD_REPORT_CARD")) {
    st.lanes.EOD_REPORT_CARD.lastRunMs = now;
    try {
      const istSv = new Date(now).toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" });
      const istDate = istSv.slice(0, 10);
      const istHhmm = Number(istSv.slice(11, 16).replace(":", ""));
      if (forceLane === "EOD_REPORT_CARD" || (istHhmm >= 1535 && st.lastEodReportDate !== istDate)) {
        const rep = generateEodReportCard({ dateIst: istDate, broadcast: true });
        if (rep?.ok) {
          st.lastEodReportDate = istDate;
          actions.push(`eod_report:${istDate}`);
        }
      }
    } catch { /* ignore */ }
  }

  // 13. BRAIN_CONSOLIDATION — episodic -> semantic replay + blind-spot curiosity queue
  if (due("BRAIN_CONSOLIDATION")) {
    st.lanes.BRAIN_CONSOLIDATION.lastRunMs = now;
    try {
      const bc = runBrainConsolidationCycle({ minEpisodes: forceLane === "BRAIN_CONSOLIDATION" ? 1 : 2 });
      if (bc?.ok && !bc.skipped) {
        actions.push(`brain_replay:${bc.episodesReplayed}ep`);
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
    try {
      recordIntelligenceEntry({
        category: TRACKER_CATEGORIES.AUTOPILOT_GOAL_CHECK,
        roleId: "CHIEF_ORCHESTRATOR",
        title: `Autopilot Tick #${st.runCount} (${plan.session})`,
        summary: actions.join(" · "),
        status: "COMPLETED",
        score: actions.length,
        evidenceRefs: actions.slice(0, 6),
        meta: { session: plan.session, actions, runCount: st.runCount },
      });
      syncGsdPlanningState({ extraNote: st.lastSummary });
    } catch { /* non-blocking */ }
  }

  return { ok: true, actions, session: plan.session, autopilot: getAutopilotStatus() };
  } finally {
    writeState(st);
    _autopilotRunning = false;
  }
}
