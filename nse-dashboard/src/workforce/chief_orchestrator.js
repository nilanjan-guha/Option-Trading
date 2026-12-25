/**
 * Astra — Chief AI Orchestrator for the 20-Employee Autonomous AI Company
 * (src/workforce/chief_orchestrator.js)
 *
 * Manages dependent multi-department workflows, real agent-to-agent messaging,
 * 3-level pause/resume/emergency-stop controls, trade-loss investigation triggers,
 * startup crash recovery, and live SSE snapshots.
 */

import { getAiRouterQueueMetrics } from "../ai_router.js";
import { getActiveBuildInfo, listDeployments } from "../agent_platform/tools/deployment_manager.js";
import { AGENT_STATES, getRegisteredAgentsSnapshot, OFFICE_ROOMS, updateAgentState } from "./agent_registry.js";
import { getLearningSnapshot } from "./agent_learning.js";
import { getBudgetSnapshot } from "./budget_manager.js";
import { emitWorkforceEvent, getRecentWorkforceEvents, subscribeWorkforceEvents } from "./event_bus.js";
import { retrieveWorkforceMemories } from "./memory_store.js";
import { getActiveMeetingRoomActivity, listAgentMessages, MESSAGE_TYPES, sendAgentMessage } from "./message_bus.js";
import { getCurrentMarketSessionPlan } from "./scheduler.js";
import { getFullStrategyRegistrySnapshot } from "./strategy_registry.js";
import { enqueueWorkforceJob, listWorkforceJobs, recoverInterruptedWorkforceJobs } from "./task_dispatcher.js";
import { finalizeLossInvestigation, listLossInvestigations } from "./trade_loss_investigator.js";
import { getGitSyncStatus } from "../agent_platform/tools/git_sync_service.js";
import { getOfficeHuddleStatus } from "./office_huddle.js";
import { getWorkforceControlsSnapshot, isExecutionPausedFor } from "./workforce_controls.js";
import { getWorkforceStorageMode } from "./workforce_db.js";
import { runOneWorkforceJob } from "./worker_runtime.js";

let _workforceTimer = null;
let _activeWorkers = 0;
const MAX_CONCURRENT_WORKERS = 2;

export function syncWorkforceFromEngineeringTask(task) {
  if (!task) return;
  const st = task.status;
  if (st === "ANALYZING" || st === "PLAN_READY") {
    updateAgentState("SOFTWARE_ARCHITECT", { status: AGENT_STATES.ANALYZING, currentTaskId: task.taskId, lastAction: `Blueprint investigating ${task.taskId}` });
  } else if (st === "IMPLEMENTING") {
    const touchesUi = (task.contract?.affectedFiles || []).some((f) => String(f.relPath || "").startsWith("client/"));
    updateAgentState(touchesUi ? "FRONTEND_DEVELOPER" : "BACKEND_DEVELOPER", { status: AGENT_STATES.CODING, currentTaskId: task.taskId, lastAction: `Coding worktree ${task.branchName}` });
  } else if (st === "TESTING" || st === "REVIEWING") {
    updateAgentState("QA_SECURITY_REVIEWER", { status: AGENT_STATES.REVIEWING, currentTaskId: task.taskId, lastAction: `Hawk validating diff on ${task.taskId}` });
  } else if (st === "AWAITING_APPROVAL") {
    updateAgentState("QA_SECURITY_REVIEWER", { status: AGENT_STATES.COMPLETED, currentTaskId: task.taskId, lastAction: "Diff verified — approval required" });
    updateAgentState("GITOPS_RELEASE_ENGINEER", { status: AGENT_STATES.REVIEWING, currentTaskId: task.taskId, lastAction: `PR ready on ${task.branchName}` });
    updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.REVIEWING, currentTaskId: task.taskId, lastAction: `Operator approval needed for ${task.taskId}` });
  } else if (st === "COMPLETED") {
    updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.COMPLETED, currentTaskId: null, lastAction: `Closed ${task.taskId}` });
  }
}

export function dispatchMarketIntelligenceWorkflow() {
  const convId = `CONV-MI-${Date.now()}`;
  sendAgentMessage({ senderRoleId: "CHIEF_ORCHESTRATOR", recipientRoleId: "BROADCAST", conversationId: convId, messageType: MESSAGE_TYPES.REQUEST, content: "Starting Market Intelligence sweep: Pulse (regime), Atlas (macro/FII), Flow (OI/order-flow), Apex (SMC structure). Share evidence & flag disagreements." });
  const jPulse = enqueueWorkforceJob({ workflow: "MARKET_INTELLIGENCE", roleId: "MARKET_ANALYST", title: "Analyze index regime & breadth", priority: 1, conversationId: convId });
  const jAtlas = enqueueWorkforceJob({ workflow: "MARKET_INTELLIGENCE", roleId: "MACRO_NEWS_ANALYST", title: "Review global cues, VIX & FII/DII", priority: 1, conversationId: convId });
  const jFlow = enqueueWorkforceJob({ workflow: "MARKET_INTELLIGENCE", roleId: "OPTIONS_FLOW_ANALYST", title: "Inspect OI walls & 5m footprint", priority: 1, conversationId: convId });
  const jApex = enqueueWorkforceJob({ workflow: "MARKET_INTELLIGENCE", roleId: "SMC_ANALYST", title: "Audit liquidity sweeps, BOS/CHoCH & FVG", priority: 1, conversationId: convId });
  const jQuanta = enqueueWorkforceJob({ workflow: "MARKET_INTELLIGENCE", roleId: "STRATEGY_RESEARCHER", title: "Synthesize market intel into testable hypothesis", dependsOn: [jPulse.jobId, jAtlas.jobId, jFlow.jobId, jApex.jobId], priority: 2, conversationId: convId });
  const jGuard = enqueueWorkforceJob({ workflow: "MARKET_INTELLIGENCE", roleId: "RISK_OFFICER", title: "Check market-level risk guards", dependsOn: [jQuanta.jobId], priority: 3, conversationId: convId });
  const jAstra = enqueueWorkforceJob({ workflow: "MARKET_INTELLIGENCE", roleId: "CHIEF_ORCHESTRATOR", title: "Publish unified Market Intelligence brief", dependsOn: [jGuard.jobId], priority: 4, conversationId: convId });
  updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.ANALYZING, lastAction: "Coordinating Market Intelligence workflow (7 jobs)" });
  return [jPulse, jAtlas, jFlow, jApex, jQuanta, jGuard, jAstra];
}

export function dispatchStrategyDiscoveryWorkflow() {
  const convId = `CONV-STRAT-${Date.now()}`;
  sendAgentMessage({ senderRoleId: "CHIEF_ORCHESTRATOR", recipientRoleId: "BROADCAST", conversationId: convId, messageType: MESSAGE_TYPES.REQUEST, content: "Starting full Strategy Review cycle across library & playbook. Do NOT touch blind holdout or alter rules without repeatable evidence." });
  const jQuanta = enqueueWorkforceJob({ workflow: "STRATEGY_IMPROVEMENT", roleId: "STRATEGY_RESEARCHER", title: "Diagnose weak strategy bucket & propose hypothesis", priority: 2, conversationId: convId });
  const jTuner = enqueueWorkforceJob({ workflow: "STRATEGY_IMPROVEMENT", roleId: "STRATEGY_OPTIMIZER", title: "Propose bounded training parameter ranges", dependsOn: [jQuanta.jobId], priority: 3, conversationId: convId });
  const jForge = enqueueWorkforceJob({ workflow: "STRATEGY_IMPROVEMENT", roleId: "BACKTEST_ENGINEER", title: "Verify historical Vault & cost assumptions", dependsOn: [jTuner.jobId], priority: 3, conversationId: convId });
  const jNeuron = enqueueWorkforceJob({ workflow: "STRATEGY_IMPROVEMENT", roleId: "ML_SCIENTIST", title: "Check rolling LightGBM AUC & blind-tail exclusion", dependsOn: [jTuner.jobId], priority: 3, conversationId: convId });
  const jProof = enqueueWorkforceJob({ workflow: "STRATEGY_IMPROVEMENT", roleId: "INDEPENDENT_VALIDATOR", title: "Validate chronological OOS integrity", dependsOn: [jForge.jobId, jNeuron.jobId], priority: 4, conversationId: convId });
  const jGuard = enqueueWorkforceJob({ workflow: "STRATEGY_IMPROVEMENT", roleId: "RISK_OFFICER", title: "Enforce drawdown/SL veto gate", dependsOn: [jProof.jobId], priority: 4, conversationId: convId });
  const jVault = enqueueWorkforceJob({ workflow: "STRATEGY_IMPROVEMENT", roleId: "PAPER_TRADING_SUPERVISOR", title: "Review paper-trading challenger drift", dependsOn: [jGuard.jobId], priority: 5, conversationId: convId });
  const jAstra = enqueueWorkforceJob({ workflow: "STRATEGY_IMPROVEMENT", roleId: "CHIEF_ORCHESTRATOR", title: "Compile promotion/rejection summary", dependsOn: [jVault.jobId], priority: 5, conversationId: convId });
  updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.ANALYZING, lastAction: "Coordinating Strategy Improvement workflow (8 jobs)" });
  return [jQuanta, jTuner, jForge, jNeuron, jProof, jGuard, jVault, jAstra];
}

export function dispatchHealthAuditWorkflow() {
  const convId = `CONV-HEALTH-${Date.now()}`;
  sendAgentMessage({ senderRoleId: "CHIEF_ORCHESTRATOR", recipientRoleId: "BROADCAST", conversationId: convId, messageType: MESSAGE_TYPES.REQUEST, content: "Platform Health & Security audit requested: check Vault/SQLite, APIs, secret hygiene, tests, and Git branch safety." });
  const jSchema = enqueueWorkforceJob({ workflow: "PLATFORM_HEALTH", roleId: "DATA_ENGINEER", title: "Audit Vault & SQLite storage integrity", priority: 2, conversationId: convId });
  const jBeacon = enqueueWorkforceJob({ workflow: "PLATFORM_HEALTH", roleId: "SRE_MONITOR", title: "Audit Upstox/Groww/AI/ML API health", priority: 2, conversationId: convId });
  const jCipher = enqueueWorkforceJob({ workflow: "PLATFORM_HEALTH", roleId: "SECURITY_AUDITOR", title: "Scan repository for leaked secrets", priority: 2, conversationId: convId });
  const jHawk = enqueueWorkforceJob({ workflow: "PLATFORM_HEALTH", roleId: "QA_SECURITY_REVIEWER", title: "Verify test & audit coverage", dependsOn: [jSchema.jobId, jBeacon.jobId, jCipher.jobId], priority: 3, conversationId: convId });
  const jShipper = enqueueWorkforceJob({ workflow: "PLATFORM_HEALTH", roleId: "GITOPS_RELEASE_ENGINEER", title: "Check Git branch safety & PR readiness", dependsOn: [jHawk.jobId], priority: 4, conversationId: convId });
  const jAstra = enqueueWorkforceJob({ workflow: "PLATFORM_HEALTH", roleId: "CHIEF_ORCHESTRATOR", title: "Summarize platform readiness", dependsOn: [jShipper.jobId], priority: 5, conversationId: convId });
  updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.ANALYZING, lastAction: "Coordinating Platform Health & Security workflow (6 jobs)" });
  return [jSchema, jBeacon, jCipher, jHawk, jShipper, jAstra];
}

export function getWorkforceSnapshot() {
  const agents = getRegisteredAgentsSnapshot();
  const activeMeetings = getActiveMeetingRoomActivity({ windowMs: 120_000 });
  const meetingSet = new Set(activeMeetings?.participants || []);
  const controls = getWorkforceControlsSnapshot();
  const routerQueue = getAiRouterQueueMetrics();
  const activityCounts = {
    total: agents.length,
    working: agents.filter((a) => ["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(a.state?.status)).length,
    idle: agents.filter((a) => (a.state?.status || "IDLE") === "IDLE").length,
    inMeeting: meetingSet.size,
    blocked: agents.filter((a) => a.state?.status === "BLOCKED").length,
    learning: listWorkforceJobs(40).filter((j) => j.status === "RUNNING" && String(j.workflow || "").includes("LEARNING")).length,
    waitingAiQuota: routerQueue?.queuedCalls || 0,
    paused: agents.filter((a) =>
      controls.globalPaused || controls.emergencyStopped || controls.pausedDepartments?.includes(a.department) || controls.pausedRoles?.includes(a.id) || a.state?.status === "PAUSED"
    ).length,
  };
  return {
    storageMode: getWorkforceStorageMode(),
    controls,
    activityCounts,
    rooms: Object.values(OFFICE_ROOMS),
    agents,
    sessionPlan: getCurrentMarketSessionPlan(),
    budgets: getBudgetSnapshot(),
    routerQueue,
    jobs: listWorkforceJobs(45),
    messages: listAgentMessages({ limit: 60 }),
    activeMeetings,
    learning: getLearningSnapshot(),
    lossInvestigations: listLossInvestigations(20),
    strategyRegistry: getFullStrategyRegistrySnapshot(),
    deployments: listDeployments(15),
    buildInfo: getActiveBuildInfo(),
    huddle: getOfficeHuddleStatus(),
    gitSync: getGitSyncStatus(),
    recentEvents: getRecentWorkforceEvents(60),
    memories: retrieveWorkforceMemories({ limit: 18 }),
    updatedAt: new Date().toISOString(),
  };
}

export function subscribeWorkforceSse(req, res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, ts: new Date().toISOString() })}\n\n`);
  const unsub = subscribeWorkforceEvents((ev) => {
    try {
      res.write(`event: workforce_event\ndata: ${JSON.stringify(ev)}\n\n`);
    } catch { /* ignore closed client */ }
  });
  const ping = setInterval(() => {
    try { res.write(`: ping\n\n`); } catch { /* ignore */ }
  }, 15_000);
  req.on("close", () => {
    clearInterval(ping);
    unsub();
  });
}

export function startWorkforceScheduler() {
  if (_workforceTimer) return;
  const recovered = recoverInterruptedWorkforceJobs();
  if (recovered.length) {
    emitWorkforceEvent({ roleId: "CHIEF_ORCHESTRATOR", department: "Executive Office", event: "JOB_RECOVERED", status: AGENT_STATES.PENDING, message: `Recovered ${recovered.length} interrupted job(s) on boot` });
  }
  _workforceTimer = setInterval(() => {
    // Strictly respect global/emergency pause — never execute fake background work!
    if (isExecutionPausedFor(null, null).paused) return;
    if (_activeWorkers >= MAX_CONCURRENT_WORKERS) return;
    _activeWorkers += 1;
    runOneWorkforceJob({ onLossInvestigated: finalizeLossInvestigation })
      .catch(() => {})
      .finally(() => { _activeWorkers = Math.max(0, _activeWorkers - 1); });
  }, 5_500);

  // Only queue initial health check if operator has NOT paused the workforce!
  setTimeout(() => {
    if (!isExecutionPausedFor(null, null).paused && listWorkforceJobs(5).length === 0) {
      dispatchHealthAuditWorkflow();
    }
  }, 3_500);
}
