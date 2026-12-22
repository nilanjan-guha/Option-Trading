/**
 * Chief AI Orchestrator — 15-Role Event-Driven Department Coordinator
 * (src/workforce/chief_orchestrator.js)
 */

import { AGENT_STATES, getRegisteredAgentsSnapshot, OFFICE_ROOMS, updateAgentState } from "./agent_registry.js";
import { getBudgetSnapshot } from "./budget_manager.js";
import { emitWorkforceEvent, getRecentWorkforceEvents } from "./event_bus.js";
import { getCurrentMarketSessionPlan } from "./scheduler.js";
import { enqueueWorkforceJob, listWorkforceJobs } from "./task_dispatcher.js";
import { runOneWorkforceJob } from "./worker_runtime.js";

let _workforceTimer = null;

export function syncWorkforceFromEngineeringTask(task) {
  if (!task) return;
  const st = task.status;
  if (st === "ANALYZING" || st === "PLAN_READY") {
    updateAgentState("SOFTWARE_ARCHITECT", { status: AGENT_STATES.ANALYZING, currentTaskId: task.taskId, lastAction: `Investigating ${task.taskId}` });
  } else if (st === "IMPLEMENTING") {
    const touchesUi = (task.contract?.affectedFiles || []).some((f) => String(f.relPath || "").startsWith("client/"));
    updateAgentState(touchesUi ? "FRONTEND_DEVELOPER" : "BACKEND_DEVELOPER", { status: AGENT_STATES.CODING, currentTaskId: task.taskId, lastAction: `Coding worktree ${task.branchName}` });
  } else if (st === "TESTING" || st === "REVIEWING") {
    updateAgentState("QA_SECURITY_REVIEWER", { status: AGENT_STATES.REVIEWING, currentTaskId: task.taskId, lastAction: `Validating diff on ${task.taskId}` });
  } else if (st === "AWAITING_APPROVAL") {
    updateAgentState("QA_SECURITY_REVIEWER", { status: AGENT_STATES.COMPLETED, currentTaskId: task.taskId, lastAction: "Diff verified — awaiting operator approval" });
    updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.REVIEWING, currentTaskId: task.taskId, lastAction: `Approval required for ${task.taskId}` });
  } else if (st === "COMPLETED") {
    updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.COMPLETED, currentTaskId: null, lastAction: `Closed ${task.taskId}` });
  }
}

export function dispatchStrategyDiscoveryWorkflow() {
  const plan = [
    ["MARKET_ANALYST", "Inspect live regime & indices"],
    ["OPTIONS_FLOW_ANALYST", "Scan option chain OI & 5m footprint"],
    ["STRATEGY_RESEARCHER", "Review ranked playbook bottlenecks"],
    ["ML_SCIENTIST", "Inspect LightGBM rolling report"],
    ["BACKTEST_ENGINEER", "Verify training & validation coverage"],
    ["RISK_OFFICER", "Validate stop-loss & drawdown gates"],
  ];
  const jobs = plan.map(([roleId, title], idx) =>
    enqueueWorkforceJob({ workflow: "STRATEGY_DISCOVERY", roleId, title, priority: idx + 1 })
  );
  updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.ANALYZING, lastAction: `Dispatched ${jobs.length}-step Strategy Discovery workflow` });
  emitWorkforceEvent({ roleId: "CHIEF_ORCHESTRATOR", department: "Executive Office", event: "WORKFLOW_DISPATCHED", status: AGENT_STATES.ANALYZING, message: `Dispatched Strategy Discovery (${jobs.length} department jobs)` });
  return jobs;
}

export function dispatchHealthAuditWorkflow() {
  const plan = [
    ["DATA_ENGINEER", "Audit Vault & multi-JSON shard health"],
    ["SRE_MONITOR", "Audit Upstox/Groww/AI API health"],
    ["QA_SECURITY_REVIEWER", "Inspect repo index & policy coverage"],
  ];
  const jobs = plan.map(([roleId, title], idx) =>
    enqueueWorkforceJob({ workflow: "PLATFORM_HEALTH", roleId, title, priority: idx + 1 })
  );
  updateAgentState("CHIEF_ORCHESTRATOR", { status: AGENT_STATES.ANALYZING, lastAction: `Dispatched ${jobs.length}-step Platform Health check` });
  return jobs;
}

export function getWorkforceSnapshot() {
  return {
    rooms: Object.values(OFFICE_ROOMS),
    agents: getRegisteredAgentsSnapshot(),
    sessionPlan: getCurrentMarketSessionPlan(),
    budgets: getBudgetSnapshot(),
    jobs: listWorkforceJobs(25),
    recentEvents: getRecentWorkforceEvents(35),
    updatedAt: new Date().toISOString(),
  };
}

export function startWorkforceScheduler() {
  if (_workforceTimer) return;
  _workforceTimer = setInterval(() => {
    runOneWorkforceJob().catch(() => {});
  }, 8_000);
  // Seed initial light readiness check once on startup without spamming LLM calls
  setTimeout(() => {
    dispatchHealthAuditWorkflow();
    runOneWorkforceJob().catch(() => {});
  }, 4_000);
}
