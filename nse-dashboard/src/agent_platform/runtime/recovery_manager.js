/**
 * Dependency-Aware Step Recovery & Honest State Machine (agent_platform/runtime/recovery_manager.js)
 *
 * Ensures failed steps are NEVER labeled recovered unless a retry genuinely succeeded.
 */

import { STEP_STATES } from "../planner/task_contracts.js";

export function areStepDependenciesSatisfied(step, allSteps = []) {
  const deps = Array.isArray(step?.dependsOn) ? step.dependsOn : [];
  if (!deps.length) return { ok: true };
  const byId = new Map(allSteps.map((s) => [s.id, s]));
  for (const depId of deps) {
    const dep = byId.get(depId);
    if (!dep || (dep.status !== STEP_STATES.COMPLETED && dep.status !== STEP_STATES.RECOVERED)) {
      return { ok: false, blockedBy: depId, reason: `Waiting/blocked on ${depId} (${dep?.status || "missing"})` };
    }
  }
  return { ok: true };
}

export async function executeStepWithRecovery(step, runnerFn) {
  const maxAttempts = Math.max(1, 1 + Number(step.maxRetries || 0));
  const t0 = Date.now();
  let lastErr = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    step.attempts = attempt;
    step.status = attempt > 1 ? STEP_STATES.RETRYING : STEP_STATES.RUNNING;
    try {
      const out = await runnerFn(attempt);
      if (out?.ok === false) {
        lastErr = out.error || "Step returned failure";
        continue;
      }
      step.ms = Date.now() - t0;
      step.status = attempt > 1 ? STEP_STATES.RECOVERED : STEP_STATES.COMPLETED;
      step.error = null;
      return { ok: true, recovered: attempt > 1, output: out };
    } catch (err) {
      lastErr = err?.message || "Unexpected step error";
    }
  }

  step.ms = Date.now() - t0;
  step.status = STEP_STATES.FAILED;
  step.error = String(lastErr || "Failed");
  return { ok: false, error: step.error };
}
