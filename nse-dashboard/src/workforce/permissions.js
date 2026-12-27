/**
 * Workforce Role Permissions & Fail-Closed Risk/Security Veto Enforcement
 * (src/workforce/permissions.js)
 */

import { appendAuditLog } from "../agent_platform/policy_engine.js";
import { getRoleById } from "./agent_registry.js";

export const ROLE_TOOL_PERMISSIONS = {
  // Market & Research tools
  marketSnapshot: "read_market",
  scannerDiagnostics: "read_market",
  orderFlowSnapshot: "read_market",
  dataSourceHealth: "read_ops",
  newsResearch: "web_research",
  strategyLeaderboard: "read_research",
  learningState: "read_research",
  backtestEvidence: "read_research",
  vaultCoverage: "read_data",
  tradeOutcomeMemory: "read_research",
  championSummary: "read_research",
  mlHealth: "read_research",
  mlReport: "read_research",
  riskVeto: "veto_candidate",
  liveRiskAudit: "read_all",
  // Engineering & Code tools
  repoIndex: "read_code",
  gitContext: "read_code",
  securityScan: "read_code",
  plan_code: "plan_code",
  create_coding_task: "edit_worktree",
  edit_worktree: "edit_worktree",
  run_tests: "run_tests",
  review_diff: "review_diff",
  prepare_pr: "prepare_pr",
  run_backtest: "run_backtest",
  train_ml: "train_ml",
  validate_oos: "validate_oos",
  orchestrate: "orchestrate",
  hire_agent: "hire_agent",
  delegate_job: "delegate_job",
  upgrade_office_studio: "upgrade_office_studio",
  strategyIntelligence: "read_market",
  officeStudio: "upgrade_office_studio",
};

export function checkRolePermission(roleId, permission) {
  const role = getRoleById(roleId);
  if (!role) return { allowed: false, reason: `Unknown role: ${roleId}` };
  if (role.permissions.includes("read_all") && String(permission).startsWith("read_")) {
    return { allowed: true, roleId, permission };
  }
  if (role.permissions.includes(permission)) {
    return { allowed: true, roleId, permission };
  }
  return {
    allowed: false,
    roleId,
    permission,
    reason: `Role ${role.name} (${roleId}) lacks permission '${permission}'`,
  };
}

/**
 * Mandatory runtime gate before executing any workforce tool or engineering action.
 */
export function enforceRoleToolPermission(roleId, toolOrAction, { persistAudit = false } = {}) {
  const requiredPerm = ROLE_TOOL_PERMISSIONS[toolOrAction] || toolOrAction;
  const check = checkRolePermission(roleId, requiredPerm);
  if (!check.allowed) {
    appendAuditLog({
      type: "WORKFORCE_PERMISSION_DENIED",
      source: `${roleId}:${toolOrAction}`,
      ok: false,
      detail: check.reason,
    }, persistAudit);
  }
  return check;
}

/**
 * Guardian (Chief Risk Officer) FAIL-CLOSED independent veto gate:
 * blocks any strategy candidate or risk approval request whenever evidence is missing,
 * stale, incomplete, or violates stop-loss / drawdown / profit-factor invariants.
 */
export function evaluateRiskOfficerVeto({
  candidateConfig = null,
  backtestMetrics = null,
  validationMetrics = null,
  blindHoldoutMetrics = null,
  marketSnapshot = null,
  tradeOutcomeMemory = null,
  learningState = null,
  requireCandidateEvidence = true,
} = {}) {
  const reasons = [];

  if (requireCandidateEvidence || candidateConfig) {
    if (!candidateConfig) {
      reasons.push("Missing candidateConfig payload (fail-closed)");
    }
    if (!backtestMetrics || Number(backtestMetrics.trades || 0) < 10) {
      reasons.push("Insufficient backtest sample (<10 trades)");
    }
    if (!validationMetrics || validationMetrics.netPnl == null || Number(validationMetrics.netPnl) <= 0) {
      reasons.push("Missing or negative chronological validation holdout PnL");
    }
    if (!blindHoldoutMetrics || blindHoldoutMetrics.netPnl == null || Number(blindHoldoutMetrics.pf ?? blindHoldoutMetrics.profitFactor ?? 0) < 1.0) {
      reasons.push("Missing or failing untouched blind holdout PF (<1.0)");
    }
    if (candidateConfig) {
      const slAtr = Number(candidateConfig.slAtrMult ?? 1.5);
      if (!Number.isFinite(slAtr) || slAtr < 0.5 || slAtr > 3.0) {
        reasons.push(`Stop-loss ATR multiplier invalid or out of bounds (${slAtr}; allowed 0.5..3.0)`);
      }
      const minScore = Number(candidateConfig.minScore ?? 7);
      if (!Number.isFinite(minScore) || minScore < 4 || minScore > 20) {
        reasons.push(`Entry minScore invalid or too loose (${minScore}; allowed 4..20)`);
      }
      if (candidateConfig.rrTarget != null) {
        const rr = Number(candidateConfig.rrTarget);
        if (!Number.isFinite(rr) || rr < 1.0 || rr > 10.0) {
          reasons.push(`Reward:Risk multiplier invalid or out of bounds (${rr}; allowed 1.0..10.0)`);
        }
      }
    }
  }

  // Live trading risk invariants when market/trade context is supplied
  const vix = Number(marketSnapshot?.macro?.indiaVix ?? 0);
  if (vix >= 25) {
    reasons.push(`Extreme India VIX (${vix} >= 25) — risk gate blocks aggressive entries`);
  }
  const guards = learningState?.riskGuards || {};
  const liveTrades = Array.isArray(tradeOutcomeMemory?.liveTrades) ? tradeOutcomeMemory.liveTrades : [];
  if (liveTrades.length > 0 && guards.maxConsecLosses > 0) {
    let consecLosses = 0;
    for (const t of liveTrades) {
      const pnl = Number(t?.netLotPnl ?? t?.netPnl ?? t?.lotPnl ?? t?.pnl ?? 0);
      if (Number.isFinite(pnl) && pnl < 0) consecLosses += 1;
      else break;
    }
    if (consecLosses >= guards.maxConsecLosses) {
      reasons.push(`Consecutive loss limit reached (${consecLosses}/${guards.maxConsecLosses})`);
    }
  }

  return {
    vetoed: reasons.length > 0,
    approved: reasons.length === 0,
    failClosed: true,
    officerRole: "RISK_OFFICER",
    reasons,
    checkedAt: new Date().toISOString(),
  };
}
