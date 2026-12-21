/**
 * Unified Automation Agents Orchestrator (automation_agents/index.js)
 * Auto-started from server.js inside app.listen() when `npm start` runs.
 */

import { askAutomationAgent, clearAgentChatHistory, getAgentChatHistory } from "./agent_chat.js";
import {
  clearAutonomousDialogue,
  getDialogueSnapshot,
  recordPostRestartDialogueNote,
  runAutonomousDialogueStep,
  searchTechnicalWeb,
  setAutonomousDialogueEnabled,
  startAutonomousDialogueLoop,
} from "./agent_dialogue.js";
import { getRagTrackerSnapshot, runRagDiagnosisCycle, startRagIssueAgent } from "./rag_issue_agent.js";
import { getSentinelSnapshot, markJobEnd, markJobStart, recordRuntimeEvent, startRuntimeSentinel } from "./runtime_sentinel.js";
import { applyPatchById, getPatchSnapshot, loadPatchState, proposePatchWithRag, rollbackPatchById, setAutoApplySafe } from "./self_patcher.js";
import {
  checkBootRecoveryAndVerify,
  getLifecycleSnapshot,
  registerServerRuntime,
  setAutoRestartEnabled,
  triggerGracefulRestart,
} from "./server_lifecycle.js";
import {
  classifyPathRisk,
  deleteMemoryItem,
  getApprovalsSnapshot,
  getAuditLog,
  getLastEvalReport,
  getOperatorToken,
  getRecentAgentRuns,
  isAllowedOrigin,
  isLoopbackIp,
  listMemoryItems,
  listRegisteredTools,
  requestApproval,
  requireOperatorAuth,
  resolveApproval,
  runAgentEvaluationSuite,
  upsertMemoryItem,
} from "../agent_platform/index.js";

export {
  classifyPathRisk,
  getOperatorToken,
  isAllowedOrigin,
  isLoopbackIp,
  requestApproval,
  requireOperatorAuth,
  markJobStart,
  markJobEnd,
  recordRuntimeEvent,
  runRagDiagnosisCycle,
  getSentinelSnapshot,
  getRagTrackerSnapshot,
  askAutomationAgent,
  getAgentChatHistory,
  clearAgentChatHistory,
  runAutonomousDialogueStep,
  getDialogueSnapshot,
  clearAutonomousDialogue,
  setAutonomousDialogueEnabled,
  searchTechnicalWeb,
  proposePatchWithRag,
  applyPatchById,
  rollbackPatchById,
  setAutoApplySafe,
  getPatchSnapshot,
  setAutoRestartEnabled,
  triggerGracefulRestart,
  getLifecycleSnapshot,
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
  startRuntimeSentinel({
    ...externalGetters,
    onFatalException: () => {
      setTimeout(() => process.exit(process.env.NSE_SUPERVISED === "1" ? 42 : 1), 600);
    },
  });
  const emergencyRollback = (patchId) => rollbackPatchById(patchId, { systemEmergencyRollback: true });
  registerServerRuntime({
    httpServer: externalGetters.httpServer || null,
    getActiveTradesCount: externalGetters.getActiveTradesCount || null,
    rollbackFn: emergencyRollback,
  });
  checkBootRecoveryAndVerify({
    rollbackFn: emergencyRollback,
    onVerified: (result) => recordPostRestartDialogueNote(result),
  });
  startRagIssueAgent(90_000);
  startAutonomousDialogueLoop(20_000);
  setTimeout(() => runAgentEvaluationSuite({ persistReport: true }).catch(() => {}), 8_000);
}

export function getAutomationSnapshot(eventLimit = 100) {
  return {
    ok: true,
    ts: new Date().toISOString(),
    sentinel: getSentinelSnapshot(eventLimit),
    rag: getRagTrackerSnapshot(),
    dialogue: getDialogueSnapshot(),
    lifecycle: getLifecycleSnapshot(),
    patches: getPatchSnapshot(),
    memory: listMemoryItems(),
    tools: listRegisteredTools(),
    approvals: getApprovalsSnapshot(),
    recentRuns: getRecentAgentRuns(8),
    evalReport: getLastEvalReport(),
    auditLog: getAuditLog(20),
    chatCount: getDialogueSnapshot().messages.length,
  };
}
