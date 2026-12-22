/**
 * Workforce Worker Runtime (src/workforce/worker_runtime.js)
 * Executes real queued department jobs using authorized read-only tools & risk gates.
 */

import { getWholeProjectIndexStats } from "../agent_platform/repository/project_indexer.js";
import { getLatestMlReport, getMlServiceHealth } from "../agent_platform/tools/ml_bridge.js";
import {
  getBacktestEvidence,
  getDataSourceHealth,
  getLearningState,
  getMarketSnapshot,
  getOrderFlowSnapshot,
  getStrategyLeaderboard,
  getVaultCoverage,
} from "../agent_platform/tools/market_context_tools.js";
import { AGENT_STATES, getRoleById, updateAgentState } from "./agent_registry.js";
import { emitWorkforceEvent } from "./event_bus.js";
import { evaluateRiskOfficerVeto } from "./permissions.js";
import { claimNextQueuedJob, finishWorkforceJob } from "./task_dispatcher.js";

function stateForRole(roleId) {
  if (roleId === "BACKEND_DEVELOPER" || roleId === "FRONTEND_DEVELOPER") return AGENT_STATES.CODING;
  if (roleId === "BACKTEST_ENGINEER" || roleId === "ML_SCIENTIST") return AGENT_STATES.BACKTESTING;
  if (roleId === "STRATEGY_RESEARCHER" || roleId === "MACRO_NEWS_ANALYST") return AGENT_STATES.RESEARCHING;
  if (roleId === "QA_SECURITY_REVIEWER" || roleId === "RISK_OFFICER" || roleId === "INDEPENDENT_VALIDATOR") return AGENT_STATES.REVIEWING;
  return AGENT_STATES.ANALYZING;
}

export async function runOneWorkforceJob() {
  const job = claimNextQueuedJob();
  if (!job) return { ran: false };

  const role = getRoleById(job.roleId);
  const activeState = stateForRole(job.roleId);
  updateAgentState(job.roleId, { status: activeState, currentTaskId: job.jobId, lastAction: `Running ${job.title}` });
  emitWorkforceEvent({
    roleId: job.roleId,
    department: role?.department || "",
    event: "JOB_STARTED",
    status: activeState,
    taskId: job.jobId,
    message: `${role?.name || job.roleId} started: ${job.title}`,
  });

  try {
    let summary = "";
    let blocked = false;

    if (job.roleId === "MARKET_ANALYST" || job.roleId === "MACRO_NEWS_ANALYST") {
      const m = getMarketSnapshot();
      summary = m?.available ? `Live indices refreshed (macro VIX ${m.macro?.indiaVix ?? "--"}, FII ${m.macro?.fiiDiiBias || "--"})` : "Market snapshot awaiting live feed";
    } else if (job.roleId === "OPTIONS_FLOW_ANALYST") {
      const of = getOrderFlowSnapshot();
      summary = `Order-flow snapshot scanned (${of?.available ? "active" : "standby"})`;
    } else if (job.roleId === "STRATEGY_RESEARCHER") {
      const lb = getStrategyLeaderboard();
      summary = `Leaderboard reviewed (${(lb?.rows || lb?.leaderboard || []).length} ranked setups)`;
    } else if (job.roleId === "BACKTEST_ENGINEER" || job.roleId === "INDEPENDENT_VALIDATOR") {
      const ev = getBacktestEvidence({ limit: 8 });
      const vc = getVaultCoverage();
      summary = `Checked ${ev?.experiments?.length || 0} experiments & Vault coverage (${vc?.vaultProgressPct ?? "--"}%)`;
    } else if (job.roleId === "ML_SCIENTIST") {
      const [h, rep] = await Promise.all([getMlServiceHealth(), Promise.resolve(getLatestMlReport())]);
      summary = `ML sidecar ${h.online ? "ONLINE" : "OFFLINE"} · Report AUC ${rep?.valAuc ?? "--"} (blind excluded: ${Boolean(rep?.blindHoldoutExcluded)})`;
    } else if (job.roleId === "RISK_OFFICER") {
      const veto = evaluateRiskOfficerVeto(job.payload || {});
      blocked = Boolean(job.payload?.candidateConfig && veto.vetoed);
      summary = blocked ? `VETOED: ${veto.reasons.join("; ")}` : `Risk guard check OK (${getLearningState()?.available ? "learner connected" : "baseline"})`;
    } else if (job.roleId === "DATA_ENGINEER" || job.roleId === "SRE_MONITOR") {
      const dh = getDataSourceHealth();
      summary = `API health scanned (${dh?.healthyCount ?? "--"} healthy / ${dh?.issueCount ?? 0} issues)`;
    } else if (job.roleId === "SOFTWARE_ARCHITECT" || job.roleId === "BACKEND_DEVELOPER" || job.roleId === "FRONTEND_DEVELOPER" || job.roleId === "QA_SECURITY_REVIEWER") {
      const idx = getWholeProjectIndexStats();
      summary = `Indexed ${idx.fileCount} files across ${Object.keys(idx.byModule || {}).length} modules (incl. ml_service)`;
    } else {
      summary = `Orchestrated ${job.workflow}`;
    }

    const doneState = blocked ? AGENT_STATES.BLOCKED : AGENT_STATES.COMPLETED;
    finishWorkforceJob(job.jobId, { ok: !blocked, blocked, resultSummary: summary, error: blocked ? summary : null });
    updateAgentState(job.roleId, { status: doneState, currentTaskId: null, lastAction: summary, lastFinding: summary });
    emitWorkforceEvent({
      roleId: job.roleId,
      department: role?.department || "",
      event: blocked ? "RISK_VETO" : "JOB_COMPLETED",
      status: doneState,
      taskId: job.jobId,
      message: summary,
    });
    return { ran: true, jobId: job.jobId, blocked, summary };
  } catch (err) {
    const msg = err?.message || "Job execution error";
    finishWorkforceJob(job.jobId, { ok: false, error: msg });
    updateAgentState(job.roleId, { status: AGENT_STATES.BLOCKED, currentTaskId: null, lastAction: msg });
    emitWorkforceEvent({ roleId: job.roleId, department: role?.department || "", event: "JOB_FAILED", status: AGENT_STATES.BLOCKED, taskId: job.jobId, message: msg });
    return { ran: true, jobId: job.jobId, ok: false, error: msg };
  }
}
