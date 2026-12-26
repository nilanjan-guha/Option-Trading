/**
 * Astra — Chief AI Orchestrator for the 20-Employee Autonomous AI Company
 * (src/workforce/chief_orchestrator.js)
 *
 * Manages dependent multi-department workflows, real Workforce->Engineering Command Center
 * coding workflows, AI-credit/quota continuation ledger, agent-to-agent messaging,
 * 3-level pause/resume/emergency-stop controls, trade-loss investigation triggers,
 * startup crash recovery, and live SSE snapshots.
 */

import { getAiCreditStatus, getAiRouterQueueMetrics } from "../ai_router.js";
import { getVectorRagStats, syncCodebaseToVectorRag } from "../agent_platform/repository/vector_rag_store.js";
import { resumeEngineeringTask } from "../agent_platform/runtime/execution_runner.js";
import { listResumableEngineeringTasks } from "../agent_platform/runtime/task_manager.js";
import { getActiveBuildInfo, listDeployments } from "../agent_platform/tools/deployment_manager.js";
import { getGitSyncStatus } from "../agent_platform/tools/git_sync_service.js";
import {
  AGENT_STATES,
  getAllActiveRoles,
  getRegisteredAgentsSnapshot,
  hireDynamicAgent,
  listDynamicAgents,
  OFFICE_ROOMS,
  retireDynamicAgent,
  updateAgentState,
} from "./agent_registry.js";
import { getEndToEndSignalSnapshot } from "./global_signal_engine.js";
import { getOfficeStudioState } from "./office_studio_manager.js";
import { enforceMissionScope, MISSION_CHARTER } from "./mission_charter.js";
import { getAutopilotStatus, runAutopilotTick } from "./autopilot_engine.js";
import { getLearningSnapshot } from "./agent_learning.js";
import { getBudgetSnapshot } from "./budget_manager.js";
import { emitWorkforceEvent, getRecentWorkforceEvents, subscribeWorkforceEvents } from "./event_bus.js";
import { retrieveWorkforceMemories } from "./memory_store.js";
import { getActiveMeetingRoomActivity, listAgentMessages, MESSAGE_TYPES, sendAgentMessage } from "./message_bus.js";
import { getOfficeHuddleStatus } from "./office_huddle.js";
import { getCurrentMarketSessionPlan } from "./scheduler.js";
import { getFullStrategyRegistrySnapshot } from "./strategy_registry.js";
import { createStrategyVersion, getExecutableStrategy, recordStrategyBacktestSummary, reviewStrategyVersion } from "../strategy_catalog.js";
import { loadVaultCandlesForBacktest, runWalkForwardBacktest } from "../strategy_contract.js";
import {
  enqueueWorkforceJob,
  JOB_STATES,
  listWorkforceJobs,
  recoverInterruptedWorkforceJobs,
  resumeWorkforceJob,
} from "./task_dispatcher.js";
import { finalizeLossInvestigation, listLossInvestigations } from "./trade_loss_investigator.js";
import { getWorkforceControlsSnapshot, isExecutionPausedFor, resumeAllWorkforce } from "./workforce_controls.js";
import { getWorkforceStorageMode } from "./workforce_db.js";
import { runOneWorkforceJob } from "./worker_runtime.js";

let _workforceTimer = null;
let _studioTimer = null;
let _signalWatchTimer = null;
let _autopilotTimer = null;
let _lastAlertedSignalKey = "";
let _activeWorkers = 0;
const MAX_CONCURRENT_WORKERS = 2;

export function selectSpecialistCodingRole(instruction = "", targetArea = null) {
  const area = String(targetArea || "").toLowerCase();
  const txt = `${area} ${instruction}`.toLowerCase();
  if (area === "frontend" || /\b(ui|react|jsx|tsx|3d|three|canvas|office|panel|css|button|tab|dashboard|layout)\b/.test(txt)) {
    return "FRONTEND_DEVELOPER";
  }
  if (area === "ml" || /\b(ml_service|python|lightgbm|trainer\.py|model|auc|prob|holdout|quant_signal)\b/.test(txt)) {
    return "ML_SCIENTIST";
  }
  if (area === "strategy" || /\b(strategy|backtest|indicator|playbook|orb|smc|ict|vwap|rsi|macd|supertrend)\b/.test(txt)) {
    return "BACKTEST_ENGINEER";
  }
  if (area === "data" || /\b(sqlite|shard|vault|migration|schema|dataset|rag_vectors)\b/.test(txt)) {
    return "DATA_ENGINEER";
  }
  return "BACKEND_DEVELOPER";
}

export function syncWorkforceFromEngineeringTask(task) {
  if (!task) return;
  const st = task.status;
  const coderRole = task.assignedRoleId || ((task.contract?.affectedFiles || []).some((f) => String(f.relPath || "").startsWith("client/")) ? "FRONTEND_DEVELOPER" : "BACKEND_DEVELOPER");
  if (st === "ANALYZING" || st === "PLAN_READY") {
    updateAgentState("SOFTWARE_ARCHITECT", { status: AGENT_STATES.ANALYZING, currentTaskId: task.taskId, lastAction: `Blueprint investigating ${task.taskId}` });
  } else if (st === "IMPLEMENTING") {
    updateAgentState(coderRole, { status: AGENT_STATES.CODING, currentTaskId: task.taskId, lastAction: `Coding worktree ${task.branchName}` });
  } else if (st === "TESTING" || st === "REVIEWING") {
    updateAgentState("QA_SECURITY_REVIEWER", { status: AGENT_STATES.REVIEWING, currentTaskId: task.taskId, lastAction: `Hawk validating diff on ${task.taskId}` });
  } else if (st === "WAITING_AI_QUOTA" || st === "PAUSED") {
    updateAgentState(coderRole, { status: AGENT_STATES.PAUSED, currentTaskId: task.taskId, lastAction: `${task.taskId} saved checkpoint (${task.stopReason || st})` });
    emitWorkforceEvent({ roleId: coderRole, department: "Engineering", event: "JOB_WAITING_AI_QUOTA", status: AGENT_STATES.PAUSED, taskId: task.taskId, message: `${task.taskId} stopped at checkpoint (${task.stopReason || st}) — remaining work remembered` });
  } else if (st === "AWAITING_APPROVAL") {
    updateAgentState(coderRole, { status: AGENT_STATES.COMPLETED, currentTaskId: null, lastAction: `${task.taskId} edits ready on ${task.branchName}` });
    updateAgentState("QA_SECURITY_REVIEWER", { status: AGENT_STATES.COMPLETED, currentTaskId: null, lastAction: "Diff verified — approval required" });
    updateAgentState("GITOPS_RELEASE_ENGINEER", { status: AGENT_STATES.REVIEWING, currentTaskId: task.taskId, lastAction: `PR ready on ${task.branchName}` });
    updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.REVIEWING, currentTaskId: task.taskId, lastAction: `Operator approval needed for ${task.taskId}` });
  } else if (st === "COMPLETED") {
    updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.COMPLETED, currentTaskId: null, lastAction: `Closed ${task.taskId}` });
  }
}

export function dispatchEngineeringWorkflow({
  instruction,
  targetArea = null,
  explicitEdits = null,
  executionMode = "standard",
  offline = false,
  requestedByRoleId = "CHIEF_ORCHESTRATOR",
} = {}) {
  const cleanInst = String(instruction || "").trim();
  if (!cleanInst) return { ok: false, error: "Engineering instruction required" };
  const scope = enforceMissionScope(cleanInst, { context: "engineering_dispatch", actorRoleId: requestedByRoleId, persistAudit: true });
  if (!scope.allowed) return { ok: false, blocked: true, error: scope.reason };
  const specialistRoleId = selectSpecialistCodingRole(cleanInst, targetArea);
  const convId = `CONV-ENG-${Date.now()}`;

  sendAgentMessage({
    senderRoleId: requestedByRoleId,
    recipientRoleId: "BROADCAST",
    conversationId: convId,
    messageType: MESSAGE_TYPES.TASK_HANDOFF,
    content: `Engineering workflow queued (${specialistRoleId}): ${cleanInst.slice(0, 180)} — Blueprint -> ${specialistRoleId} (isolated worktree) -> Hawk + Cipher -> Shipper PR.`,
    providerUsed: "orchestrator",
  });

  const jBlueprint = enqueueWorkforceJob({
    workflow: "ENGINEERING_PLAN",
    roleId: "SOFTWARE_ARCHITECT",
    title: `Architect plan: ${cleanInst.slice(0, 80)}`,
    payload: { executionMode, allowFollowup: false },
    priority: 1,
    conversationId: convId,
    assignedByRoleId: requestedByRoleId,
  });
  const jCode = enqueueWorkforceJob({
    workflow: "ENGINEERING_CODING",
    roleId: specialistRoleId,
    title: `Implement in worktree: ${cleanInst.slice(0, 80)}`,
    payload: { engineeringInstruction: cleanInst, explicitEdits, executionMode, offline, allowFollowup: false },
    dependsOn: [jBlueprint.jobId],
    priority: 1,
    conversationId: convId,
    assignedByRoleId: "SOFTWARE_ARCHITECT",
  });
  const jCipher = enqueueWorkforceJob({
    workflow: "ENGINEERING_SECURITY",
    roleId: "SECURITY_AUDITOR",
    title: `Security scan after ${specialistRoleId}`,
    dependsOn: [jCode.jobId],
    priority: 2,
    conversationId: convId,
    assignedByRoleId: specialistRoleId,
  });
  const jHawk = enqueueWorkforceJob({
    workflow: "ENGINEERING_REVIEW",
    roleId: "QA_SECURITY_REVIEWER",
    title: `Independent QA diff & test audit`,
    dependsOn: [jCode.jobId, jCipher.jobId],
    priority: 2,
    conversationId: convId,
    assignedByRoleId: specialistRoleId,
  });
  const jShipper = enqueueWorkforceJob({
    workflow: "ENGINEERING_RELEASE",
    roleId: "GITOPS_RELEASE_ENGINEER",
    title: `Verify branch safety & PR readiness`,
    dependsOn: [jHawk.jobId],
    priority: 3,
    conversationId: convId,
    assignedByRoleId: "QA_SECURITY_REVIEWER",
  });
  const jAstra = enqueueWorkforceJob({
    workflow: "ENGINEERING_SUMMARY",
    roleId: "CHIEF_ORCHESTRATOR",
    title: `Publish engineering summary & approval request`,
    dependsOn: [jShipper.jobId],
    priority: 3,
    conversationId: convId,
    assignedByRoleId: "GITOPS_RELEASE_ENGINEER",
  });

  updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.ANALYZING, lastAction: `Coordinating engineering workflow (${specialistRoleId})` });
  return {
    ok: true,
    conversationId: convId,
    specialistRoleId,
    jobs: [jBlueprint, jCode, jCipher, jHawk, jShipper, jAstra],
  };
}

export function dispatchMarketIntelligenceWorkflow() {
  const convId = `CONV-MI-${Date.now()}`;
  sendAgentMessage({ senderRoleId: "CHIEF_ORCHESTRATOR", recipientRoleId: "BROADCAST", conversationId: convId, messageType: MESSAGE_TYPES.REQUEST, content: "Starting Market Intelligence sweep: Pulse (regime), Atlas (macro/FII/news), Flow (OI/order-flow), Apex (SMC structure). Share evidence & flag disagreements." });
  const jPulse = enqueueWorkforceJob({ workflow: "MARKET_INTELLIGENCE", roleId: "MARKET_ANALYST", title: "Analyze index regime & breadth", priority: 1, conversationId: convId });
  const jAtlas = enqueueWorkforceJob({ workflow: "MARKET_INTELLIGENCE", roleId: "MACRO_NEWS_ANALYST", title: "Review global cues, VIX, news citations & FII/DII", priority: 1, conversationId: convId });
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
  const jNeuron = enqueueWorkforceJob({ workflow: "STRATEGY_IMPROVEMENT", roleId: "ML_SCIENTIST", title: "Check rolling LightGBM AUC & blind-tail evaluation", dependsOn: [jTuner.jobId], priority: 3, conversationId: convId });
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

export function getWorkflowContinuationSnapshot() {
  const aiCredit = getAiCreditStatus();
  const resumableTasks = listResumableEngineeringTasks(20);
  const allJobs = listWorkforceJobs(80);
  const pausedJobs = allJobs.filter((j) => [JOB_STATES.PAUSED, JOB_STATES.PAUSING].includes(j.status)).map((j) => ({
    jobId: j.jobId,
    roleId: j.roleId,
    workflow: j.workflow,
    title: j.title,
    status: j.status,
    stopReason: j.pausedCheckpoint?.stopReason || "PAUSED",
    remainingWork: j.pausedCheckpoint?.remainingWork || j.title,
    engineeringTaskId: j.pausedCheckpoint?.engineeringTaskId || null,
    updatedAt: j.updatedAt,
  }));
  const queuedJobs = allJobs.filter((j) => [JOB_STATES.QUEUED, JOB_STATES.PENDING, JOB_STATES.WAITING_DEPS].includes(j.status)).length;
  const blockedJobs = allJobs.filter((j) => j.status === JOB_STATES.BLOCKED).map((j) => ({
    jobId: j.jobId,
    roleId: j.roleId,
    title: j.title,
    error: j.error,
  }));
  const pendingCount = resumableTasks.length + pausedJobs.length;
  const hasPendingWork = pendingCount > 0 || queuedJobs > 0;
  const quotaStoppedCount =
    resumableTasks.filter((t) => t.stopReason === "AI_CREDIT_EXHAUSTED").length +
    pausedJobs.filter((j) => ["AI_CREDIT_EXHAUSTED", "ROLE_BUDGET_EXHAUSTED"].includes(j.stopReason)).length;

  const summaryHinglish = !hasPendingWork
    ? "Koi pending/paused workflow nahi hai — sab updated hai."
    : quotaStoppedCount > 0
      ? `AI credit/quota rukne se ${quotaStoppedCount} item(s) checkpoint par saved hain (${resumableTasks.length} code task, ${pausedJobs.length} agent job, ${queuedJobs} queued). Credits wapas aate hi Continue button dabao!`
      : `${resumableTasks.length} code task aur ${pausedJobs.length} agent job paused hain (${queuedJobs} queued) — wahin se continue ho sakte hain.`;

  return {
    generatedAt: new Date().toISOString(),
    aiCredit,
    resumableTasks,
    pausedJobs,
    blockedJobs,
    queuedJobs,
    pendingCount,
    quotaStoppedCount,
    hasPendingWork,
    summaryHinglish,
    activeBuild: getActiveBuildInfo(),
  };
}

export async function resumeAllRemainingWorkflows({ includeTasks = true, includeJobs = true, unpauseGlobal = true } = {}) {
  if (unpauseGlobal) {
    resumeAllWorkforce();
  }
  const resumedTasks = [];
  const resumedJobs = [];

  if (includeJobs) {
    const allJobs = listWorkforceJobs(80);
    for (const j of allJobs) {
      if (j.status === JOB_STATES.PAUSED || j.status === JOB_STATES.PAUSING) {
        const out = resumeWorkforceJob(j.jobId);
        if (out.ok) resumedJobs.push(j.jobId);
      }
    }
  }
  if (includeTasks) {
    const resumable = listResumableEngineeringTasks(10);
    for (const t of resumable) {
      if (t.status === "PAUSED" || t.status === "WAITING_AI_QUOTA" || t.status === "PLAN_READY") {
        const out = await resumeEngineeringTask(t.taskId, { runAsync: true });
        if (out?.ok) resumedTasks.push(t.taskId);
      }
    }
  }

  emitWorkforceEvent({
    roleId: "CHIEF_ORCHESTRATOR",
    department: "Executive Office",
    event: "WORKFLOW_CONTINUED",
    status: AGENT_STATES.ANALYZING,
    message: `Continued remaining workflow: ${resumedTasks.length} task(s), ${resumedJobs.length} job(s) resumed from checkpoint.`,
  });

  return {
    ok: true,
    resumedTasks,
    resumedJobs,
    continuation: getWorkflowContinuationSnapshot(),
  };
}

export function runAgentStrategyImprovementCycle({
  strategyId,
  candles = null,
  symbol = "NIFTY",
  timeframe = "5m",
  proposedParameters = null,
  reason = null,
  proposerRoleId = "BACKTEST_ENGINEER",
  reviewerRoleId = "QA_SECURITY_REVIEWER",
} = {}) {
  if (proposerRoleId === reviewerRoleId) {
    return { ok: false, blocked: true, error: "Independent review required: proposerRoleId cannot equal reviewerRoleId" };
  }
  const base = getExecutableStrategy(strategyId);
  if (!base) return { ok: false, error: `Strategy ${strategyId} not found` };
  if (!base.enabled) return { ok: false, error: `Strategy ${strategyId} is disabled or blocked by missing data` };

  const activeCandles = Array.isArray(candles) && candles.length >= 120
    ? candles
    : loadVaultCandlesForBacktest(symbol, { maxFiles: 40, split: "ALL" }).candles;
  if (!Array.isArray(activeCandles) || activeCandles.length < 120) {
    return { ok: false, status: "DATA_UNAVAILABLE", error: "At least 120 candles required to validate a strategy improvement" };
  }

  // 1. Baseline walk-forward + sealed blind holdout
  const baseline = runWalkForwardBacktest({ strategy: base, candles: activeCandles, symbol, timeframe, folds: 3 });
  if (!baseline.ok) return { ok: false, status: baseline.status, error: baseline.error || "Baseline backtest unavailable" };
  recordStrategyBacktestSummary(base.strategyId, baseline);

  // 2. Bounded non-destructive candidate parameters (never deletes original 1.0.0)
  const curParams = { ...(base.parameters || {}) };
  const candidateParams = proposedParameters && typeof proposedParameters === "object"
    ? { ...curParams, ...proposedParameters }
    : {
        ...curParams,
        atrMult: Number(Math.min(2.4, Math.max(0.8, Number(curParams.atrMult || 1.3) + 0.15)).toFixed(2)),
        rr: Number(Math.min(3.5, Math.max(1.2, Number(curParams.rr || 2.0) + 0.25)).toFixed(2)),
      };

  const created = createStrategyVersion(base.strategyId, {
    parameters: candidateParams,
    authorRoleId: proposerRoleId,
    reason: reason || `Bounded risk/reward tuning tested on ${symbol} (${activeCandles.length} bars)`,
  });
  if (!created.ok) return created;

  // 3. Evaluate candidate using identical walk-forward + sealed blind holdout
  const candidateStrategy = { ...base, version: created.version, parameters: candidateParams };
  const candidateRes = runWalkForwardBacktest({ strategy: candidateStrategy, candles: activeCandles, symbol, timeframe, folds: 3 });

  const baseBlind = baseline.blindMetrics || baseline.metrics || {};
  const candBlind = candidateRes.blindMetrics || candidateRes.metrics || {};
  const baseOos = baseline.oosMetrics || {};
  const candOos = candidateRes.oosMetrics || {};
  const improved =
    candidateRes.ok &&
    Number(candBlind.trades || 0) >= 3 &&
    Number(candOos.netPnl || 0) >= Number(baseOos.netPnl || 0) &&
    Number(candBlind.netPnl || 0) > Number(baseBlind.netPnl || 0) &&
    Number(candBlind.profitFactor || 0) >= Math.max(1.0, Number(baseBlind.profitFactor || 0));

  const reviewNote = improved
    ? `APPROVED: Blind netPnl ${baseBlind.netPnl} -> ${candBlind.netPnl}, PF ${baseBlind.profitFactor} -> ${candBlind.profitFactor}, OOS ${baseOos.netPnl} -> ${candOos.netPnl}`
    : `REJECTED: Candidate did not outperform baseline on OOS + sealed blind holdout (Blind netPnl ${baseBlind.netPnl} -> ${candBlind.netPnl}, PF ${baseBlind.profitFactor} -> ${candBlind.profitFactor}, trades=${candBlind.trades})`;

  // 4. Independent reviewer decision (never self-approved)
  const reviewed = reviewStrategyVersion(base.strategyId, created.version, {
    reviewerRoleId,
    approved: improved,
    notes: reviewNote,
  });

  if (improved) {
    recordStrategyBacktestSummary(base.strategyId, candidateRes);
  }

  const convId = `CONV-STRAT-IMP-${Date.now()}`;
  sendAgentMessage({
    senderRoleId: proposerRoleId,
    recipientRoleId: reviewerRoleId,
    conversationId: convId,
    messageType: MESSAGE_TYPES.TASK_HANDOFF,
    content: `Proposed ${base.strategyId} v${created.version} (${JSON.stringify(candidateParams)}) on ${symbol}. Please independently verify OOS & blind holdout.`,
    providerUsed: "backtest-engine",
  });
  sendAgentMessage({
    senderRoleId: reviewerRoleId,
    recipientRoleId: proposerRoleId,
    conversationId: convId,
    messageType: improved ? MESSAGE_TYPES.FINDING : MESSAGE_TYPES.DISAGREEMENT,
    content: `${base.strategyId} v${created.version}: ${reviewNote}`,
    providerUsed: "independent-reviewer",
  });
  emitWorkforceEvent({
    roleId: reviewerRoleId,
    department: "Engineering",
    event: improved ? "STRATEGY_VERSION_APPROVED" : "STRATEGY_VERSION_REJECTED",
    status: improved ? AGENT_STATES.COMPLETED : AGENT_STATES.REVIEWING,
    message: `${base.strategyId} v${created.version} ${improved ? "approved" : "rejected"} by ${reviewerRoleId}`,
  });

  return {
    ok: true,
    strategyId: base.strategyId,
    previousVersion: base.version,
    candidateVersion: created.version,
    proposerRoleId,
    reviewerRoleId,
    improved,
    approved: reviewed.approved,
    reviewNote,
    baselineMetrics: { oos: baseOos, blind: baseBlind },
    candidateMetrics: { oos: candOos, blind: candBlind },
    strategy: reviewed.strategy,
  };
}

export function hireAndOnboardSpecialist({
  specialty = "SIGNAL_SCOUT",
  name = null,
  objective = null,
  initialTaskTitle = null,
  hiredByRoleId = "CHIEF_ORCHESTRATOR",
} = {}) {
  const hired = hireDynamicAgent({ specialty, name, objective, hiredByRoleId });
  if (!hired.ok) return hired;
  const agent = hired.agent;
  const convId = `CONV-HIRE-${Date.now()}`;
  sendAgentMessage({
    senderRoleId: hiredByRoleId,
    recipientRoleId: agent.id,
    conversationId: convId,
    messageType: MESSAGE_TYPES.TASK_HANDOFF,
    content: `Welcome aboard ${agent.name} (${agent.title} in ${agent.department})! Assigned desk in ${agent.room}. Objective: ${agent.objective}`,
    providerUsed: "orchestrator",
  });
  emitWorkforceEvent({
    roleId: hiredByRoleId,
    department: "Executive Office",
    event: "AGENT_HIRED",
    status: AGENT_STATES.ANALYZING,
    message: `Hired ${agent.name} (${agent.title}) -> ${agent.room}`,
    meta: { roleId: agent.id, name: agent.name, specialty: agent.specialty, room: agent.room },
  });
  const firstJob = enqueueWorkforceJob({
    workflow: agent.specialty === "STUDIO_3D_ARTIST" ? "STUDIO_UPGRADE" : "SPECIALIST_TASK",
    roleId: agent.id,
    title: String(initialTaskTitle || (agent.specialty === "STUDIO_3D_ARTIST" ? "Evolve 3D office atmosphere & lighting" : `Initial ${agent.title} scan`)).slice(0, 120),
    payload: { allowFollowup: false },
    priority: 3,
    conversationId: convId,
    assignedByRoleId: hiredByRoleId,
  });
  return { ok: true, agent, firstJob };
}

export function delegateWorkforceTask({
  title,
  targetRoleId = null,
  specialty = null,
  autoHireIfBusy = true,
  assignedByRoleId = "CHIEF_ORCHESTRATOR",
} = {}) {
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) return { ok: false, error: "Task title is required" };
  const scope = enforceMissionScope(cleanTitle, { context: "delegate_task", actorRoleId: assignedByRoleId, persistAudit: true });
  if (!scope.allowed) return { ok: false, blocked: true, error: scope.reason };
  const allRoles = getAllActiveRoles();
  const busyRoles = new Set(listWorkforceJobs(30).filter((j) => j.status === JOB_STATES.RUNNING).map((j) => j.roleId));

  let chosenRole = targetRoleId ? allRoles.find((r) => r.id === targetRoleId) : null;
  if (!chosenRole && specialty) {
    const specUpper = String(specialty).toUpperCase();
    chosenRole = allRoles.find((r) => r.specialty === specUpper && !busyRoles.has(r.id))
      || allRoles.find((r) => r.specialty === specUpper);
  }

  let hiredAgent = null;
  if ((!chosenRole || busyRoles.has(chosenRole.id)) && autoHireIfBusy) {
    const inferredSpec = specialty
      || (chosenRole?.id === "FRONTEND_DEVELOPER" ? "STUDIO_3D_ARTIST"
        : chosenRole?.id === "BACKEND_DEVELOPER" ? "BACKEND_HELPER"
          : chosenRole?.id === "QA_SECURITY_REVIEWER" ? "QA_AUTOMATION"
            : chosenRole?.id === "OPTIONS_FLOW_ANALYST" ? "OPTIONS_QUANT"
              : chosenRole?.id === "STRATEGY_RESEARCHER" ? "STRATEGY_BUILDER"
                : "SIGNAL_SCOUT");
    const h = hireDynamicAgent({ specialty: inferredSpec, hiredByRoleId: assignedByRoleId });
    if (h.ok) {
      chosenRole = h.agent;
      hiredAgent = h.agent;
      emitWorkforceEvent({
        roleId: assignedByRoleId,
        department: "Executive Office",
        event: "AGENT_HIRED",
        status: AGENT_STATES.ANALYZING,
        message: `Auto-hired ${hiredAgent.name} (${hiredAgent.title}) to handle delegated workload`,
        meta: { roleId: hiredAgent.id, name: hiredAgent.name, specialty: hiredAgent.specialty },
      });
    }
  }
  if (!chosenRole) return { ok: false, error: "No matching agent role available" };

  const convId = `CONV-DEL-${Date.now()}`;
  const job = enqueueWorkforceJob({
    workflow: chosenRole.specialty === "STUDIO_3D_ARTIST" ? "STUDIO_UPGRADE" : "DELEGATED_TASK",
    roleId: chosenRole.id,
    title: cleanTitle.slice(0, 120),
    payload: { allowFollowup: false },
    priority: 2,
    conversationId: convId,
    assignedByRoleId,
  });
  sendAgentMessage({
    senderRoleId: assignedByRoleId,
    recipientRoleId: chosenRole.id,
    conversationId: convId,
    messageType: MESSAGE_TYPES.TASK_HANDOFF,
    content: `Delegated task to ${chosenRole.name}: ${cleanTitle}`,
    providerUsed: "orchestrator",
  });
  return { ok: true, assignedRole: chosenRole, hiredAgent, job };
}

export function dismissDynamicSpecialist(roleId, actorRoleId = "CHIEF_ORCHESTRATOR") {
  const out = retireDynamicAgent(roleId, actorRoleId);
  if (out.ok) {
    emitWorkforceEvent({
      roleId: actorRoleId,
      department: "Executive Office",
      event: "AGENT_RETIRED",
      status: AGENT_STATES.IDLE,
      message: `Retired dynamic specialist ${roleId}`,
      meta: { roleId },
    });
  }
  return out;
}

export async function runAutonomousSignalWatch() {
  try {
    const snap = await getEndToEndSignalSnapshot({ forceGlobal: false });
    const best = snap?.bestSignal;
    if (!best) return { ok: true, alerted: false };
    const isActionable = (best.action === "BUY CE" || best.action === "BUY PE") && Boolean(best.liveOptionVerified);
    if (!isActionable) return { ok: true, alerted: false, action: best.action || "WAIT" };
    const sigKey = `${best.symbol}:${best.action}:${best.contract}:${best.entry ?? ""}`;
    if (sigKey === _lastAlertedSignalKey) return { ok: true, alerted: false, deduped: true };
    _lastAlertedSignalKey = sigKey;

    const alertText = `SIGNAL ALIGNED (Paper/Advisory): ${best.symbol} ${best.action} · ${best.contract || "--"} | Entry ₹${best.entry ?? "--"} SL ₹${best.sl ?? "--"} Target ₹${best.target ?? "--"} | ${best.reasonHinglish || ""}`;
    sendAgentMessage({
      senderRoleId: "MARKET_ANALYST",
      recipientRoleId: "BROADCAST",
      conversationId: `CONV-SIG-${Date.now()}`,
      messageType: MESSAGE_TYPES.FINDING,
      content: alertText.slice(0, 320),
      evidenceRefs: [`signal:${best.symbol}`],
      providerUsed: "signal-watch",
    });
    emitWorkforceEvent({
      roleId: "MARKET_ANALYST",
      department: "Market Intelligence",
      event: "TRADE_SIGNAL_ALIGNED",
      status: AGENT_STATES.ANALYZING,
      message: alertText.slice(0, 180),
      meta: { symbol: best.symbol, action: best.action, contract: best.contract, entry: best.entry, sl: best.sl, target: best.target },
    });
    return { ok: true, alerted: true, signal: best };
  } catch (err) {
    return { ok: false, error: err?.message || "Signal watch error" };
  }
}

export function getWorkforceSnapshot() {
  const agents = getRegisteredAgentsSnapshot();
  const activeMeetings = getActiveMeetingRoomActivity({ windowMs: 120_000 });
  const meetingSet = new Set(activeMeetings?.participants || []);
  const controls = getWorkforceControlsSnapshot();
  const routerQueue = getAiRouterQueueMetrics();
  const continuation = getWorkflowContinuationSnapshot();
  const activityCounts = {
    total: agents.length,
    working: agents.filter((a) => ["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(a.state?.status)).length,
    idle: agents.filter((a) => (a.state?.status || "IDLE") === "IDLE").length,
    inMeeting: meetingSet.size,
    blocked: agents.filter((a) => a.state?.status === "BLOCKED").length,
    learning: listWorkforceJobs(40).filter((j) => j.status === "RUNNING" && String(j.workflow || "").includes("LEARNING")).length,
    waitingAiQuota: (routerQueue?.queuedCalls || 0) + continuation.quotaStoppedCount,
    paused: agents.filter((a) =>
      controls.globalPaused || controls.emergencyStopped || controls.pausedDepartments?.includes(a.department) || controls.pausedRoles?.includes(a.id) || a.state?.status === "PAUSED"
    ).length,
  };
  return {
    storageMode: getWorkforceStorageMode(),
    controls,
    activityCounts,
    aiCredit: continuation.aiCredit,
    continuation,
    ragStats: getVectorRagStats(),
    officeStudio: getOfficeStudioState(),
    autopilot: getAutopilotStatus(),
    charter: { version: MISSION_CHARTER.version, scope: MISSION_CHARTER.scope, rulesCount: MISSION_CHARTER.rules.length },
    dynamicAgentCount: listDynamicAgents({ includeRetired: false }).length,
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
    if (isExecutionPausedFor(null, null).paused) return;
    if (_activeWorkers >= MAX_CONCURRENT_WORKERS) return;
    _activeWorkers += 1;
    runOneWorkforceJob({ onLossInvestigated: finalizeLossInvestigation })
      .catch(() => {})
      .finally(() => { _activeWorkers = Math.max(0, _activeWorkers - 1); });
  }, 5_500);

  setTimeout(() => {
    if (!isExecutionPausedFor(null, null).paused && listWorkforceJobs(5).length === 0) {
      dispatchHealthAuditWorkflow();
    }
  }, 3_500);

  // Autonomous 3D Studio evolution cycle (every 8 min when enabled & unpaused)
  if (!_studioTimer) {
    _studioTimer = setInterval(() => {
      if (isExecutionPausedFor(null, "Engineering").paused) return;
      if (!getOfficeStudioState().autoUpgradeEnabled) return;
      const artist = listDynamicAgents({ includeRetired: false }).find((a) => a.specialty === "STUDIO_3D_ARTIST");
      const actorId = artist ? artist.id : "FRONTEND_DEVELOPER";
      const hasPendingStudio = listWorkforceJobs(20).some((j) => j.workflow === "STUDIO_UPGRADE" && ["QUEUED", "PENDING", "RUNNING"].includes(j.status));
      if (!hasPendingStudio) {
        enqueueWorkforceJob({
          workflow: "STUDIO_UPGRADE",
          roleId: actorId,
          title: "Scheduled 3D office lighting, theme & decor polish",
          payload: { allowFollowup: false, cycleTheme: false },
          priority: 6,
          assignedByRoleId: "CHIEF_ORCHESTRATOR",
        });
      }
    }, 8 * 60_000);
  }

  // Warm Hybrid Vector + BM25 RAG database once on boot
  setTimeout(() => {
    try { syncCodebaseToVectorRag(false); } catch { /* ignore */ }
  }, 4_500);

  // Calm hands-free Autopilot heartbeat (every 60s; each lane has its own interval & pause checks)
  if (!_autopilotTimer) {
    _autopilotTimer = setInterval(() => {
      if (isExecutionPausedFor(null, null).paused) return;
      runAutopilotTick({
        callbacks: {
          getContinuation: getWorkflowContinuationSnapshot,
          resumeAll: resumeAllRemainingWorkflows,
          runSignalWatch: runAutonomousSignalWatch,
          improveStrategy: runAgentStrategyImprovementCycle,
          hireSpecialist: hireAndOnboardSpecialist,
        },
      }).catch(() => {});
    }, 60_000);
  }
}
