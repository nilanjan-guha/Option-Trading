/**
 * Workforce Role Permissions & Risk Officer Veto Enforcement (src/workforce/permissions.js)
 */

import { getRoleById } from "./agent_registry.js";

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
 * Risk Officer independent veto gate: blocks any strategy candidate with missing holdout evidence,
 * excessive stop-loss / drawdown risk, or poor profit factor BEFORE it reaches Champion status.
 */
export function evaluateRiskOfficerVeto({
  candidateConfig = null,
  backtestMetrics = null,
  validationMetrics = null,
  blindHoldoutMetrics = null,
} = {}) {
  const reasons = [];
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
    if (slAtr > 3.0) reasons.push(`Stop-loss ATR multiplier too wide (${slAtr} > 3.0)`);
    const minScore = Number(candidateConfig.minScore ?? 7);
    if (minScore < 4) reasons.push(`Entry minScore too loose (${minScore} < 4)`);
  }
  return {
    vetoed: reasons.length > 0,
    approved: reasons.length === 0,
    officerRole: "RISK_OFFICER",
    reasons,
    checkedAt: new Date().toISOString(),
  };
}
