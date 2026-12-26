/**
 * Explicit Task States & Agent A -> Agent B Handoff Contracts (agent_platform/planner/task_contracts.js)
 */

import { classifyPathRisk } from "../policy_engine.js";

export const TASK_STATES = {
  QUEUED: "QUEUED",
  ANALYZING: "ANALYZING",
  PLAN_READY: "PLAN_READY",
  IMPLEMENTING: "IMPLEMENTING",
  TESTING: "TESTING",
  REVIEWING: "REVIEWING",
  AWAITING_APPROVAL: "AWAITING_APPROVAL",
  WAITING_AI_QUOTA: "WAITING_AI_QUOTA",
  PAUSED: "PAUSED",
  BLOCKED: "BLOCKED",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
  ROLLED_BACK: "ROLLED_BACK",
  CANCELLED: "CANCELLED",
};

export const STEP_STATES = {
  PENDING: "PENDING",
  RUNNING: "RUNNING",
  RETRYING: "RETRYING",
  RECOVERED: "RECOVERED",
  COMPLETED: "COMPLETED",
  BLOCKED: "BLOCKED",
  FAILED: "FAILED",
  SKIPPED: "SKIPPED",
};

const RISK_ORDER = { MEDIUM: 1, HIGH: 2, CRITICAL: 3, DENIED: 4 };

/**
 * Deterministic spec contract validated before Agent B (`Developer`) starts coding.
 */
export function buildImplementationContract({
  taskId,
  intent,
  userRequest,
  summary,
  rootCause,
  evidence = [],
  affectedFiles = [],
  requestedChanges = [],
  acceptanceChecks = [],
}) {
  const verifiedFiles = [];
  let maxRisk = "MEDIUM";
  let touchesProtected = false;
  let hasDenied = false;

  for (const rawFile of affectedFiles) {
    const risk = classifyPathRisk(rawFile);
    if (!risk.allowed) {
      hasDenied = true;
      continue;
    }
    verifiedFiles.push({
      relPath: risk.rel,
      riskLevel: risk.riskLevel,
      isProtected: risk.isProtected,
      reason: risk.reason,
    });
    if (risk.isProtected) touchesProtected = true;
    if ((RISK_ORDER[risk.riskLevel] || 2) > (RISK_ORDER[maxRisk] || 1)) {
      maxRisk = risk.riskLevel;
    }
  }

  return {
    problemId: `PROB_${taskId}`,
    intent,
    userRequest,
    summary: String(summary || "").slice(0, 500),
    rootCause: String(rootCause || "").slice(0, 600),
    evidence: Array.isArray(evidence) ? evidence.slice(0, 8) : [],
    affectedFiles: verifiedFiles,
    requestedChanges: Array.isArray(requestedChanges) ? requestedChanges.slice(0, 8) : [],
    acceptanceChecks: Array.isArray(acceptanceChecks) && acceptanceChecks.length
      ? acceptanceChecks
      : ["node --check modified files", "npm test", "npm run audit"],
    riskLevel: hasDenied ? "DENIED" : maxRisk,
    isProtectedScope: touchesProtected || hasDenied,
    requiresUserApproval: true, // Applying any verified diff into main working tree always requires explicit approval
    createdAt: new Date().toISOString(),
  };
}
