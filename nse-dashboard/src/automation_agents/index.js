/**
 * Unified Automation Agents Orchestrator (automation_agents/index.js)
 * Auto-started from server.js inside app.listen() when `npm start` runs.
 */

import { askAutomationAgent, clearAgentChatHistory, getAgentChatHistory } from "./agent_chat.js";
import { getRagTrackerSnapshot, runRagDiagnosisCycle, startRagIssueAgent } from "./rag_issue_agent.js";
import { getSentinelSnapshot, markJobEnd, markJobStart, recordRuntimeEvent, startRuntimeSentinel } from "./runtime_sentinel.js";
import { applyPatchById, getPatchSnapshot, loadPatchState, proposePatchWithRag, rollbackPatchById, setAutoApplySafe } from "./self_patcher.js";
import {
  deleteMemoryItem,
  getApprovalsSnapshot,
  getAuditLog,
  getLastEvalReport,
  getRecentAgentRuns,
  listMemoryItems,
  listRegisteredTools,
  resolveApproval,
  runAgentEvaluationSuite,
  upsertMemoryItem,
} from "../agent_platform/index.js";

export {
  markJobStart,
  markJobEnd,
  recordRuntimeEvent,
  runRagDiagnosisCycle,
  getSentinelSnapshot,
  getRagTrackerSnapshot,
  askAutomationAgent,
  getAgentChatHistory,
  clearAgentChatHistory,
  proposePatchWithRag,
  applyPatchById,
  rollbackPatchById,
  setAutoApplySafe,
  getPatchSnapshot,
  listMemoryItems,
  upsertMemoryItem,
  deleteMemoryItem,
  listRegisteredTools,
  getApprovalsSnapshot,
  resolveApproval,
  getAuditLog,
  getRecentAgentRuns,
  runAgentEvaluationSuite,
  getLastEvalReport,
};

export function startAutomationAgents(externalGetters = {}) {
  loadPatchState();
  startRuntimeSentinel(externalGetters);
  startRagIssueAgent(90_000); // Free-tier friendly pacing
  setTimeout(() => runAgentEvaluationSuite({ persistReport: true }).catch(() => {}), 8_000);
}

export function getAutomationSnapshot(eventLimit = 100) {
  return {
    ok: true,
    ts: new Date().toISOString(),
    sentinel: getSentinelSnapshot(eventLimit),
    rag: getRagTrackerSnapshot(),
    patches: getPatchSnapshot(),
    memory: listMemoryItems(),
    tools: listRegisteredTools(),
    approvals: getApprovalsSnapshot(),
    recentRuns: getRecentAgentRuns(8),
    evalReport: getLastEvalReport(),
    auditLog: getAuditLog(20),
    chatCount: getAgentChatHistory().length,
  };
}
