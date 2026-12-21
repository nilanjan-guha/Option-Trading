/**
 * Autonomous Engineering Execution Engine (agent_platform/runtime/execution_runner.js)
 *
 * Orchestrates Lead Engineer (Agent A) -> Developer (Agent B in isolated worktree)
 * -> Independent Verification (Agent A Review) -> Explicit User Approval -> Controlled Landing.
 */

import { gatherEngineeringEvidence, runLeadEngineerAnalysis } from "../agents/lead_engineer_agent.js";
import { runDeveloperImplementation } from "../agents/developer_agent.js";
import { runIndependentLeadReview } from "../agents/reviewer.js";
import { buildDynamicExecutionPlan } from "../planner/dynamic_planner.js";
import { classifyEngineeringIntent, INTENTS } from "../planner/intent_classifier.js";
import { STEP_STATES, TASK_STATES } from "../planner/task_contracts.js";
import { getGitContext, getGitDiff, removeIsolatedWorktree } from "../repository/git_manager.js";
import { landApprovedTaskEdits, rollbackLandedTaskEdits } from "../tools/patch_tools.js";
import { runAllowlistedAudit, runAllowlistedUnitTests } from "../tools/testing_tools.js";
import { emitTaskEvent, loadTaskEvents } from "./event_manager.js";
import { areStepDependenciesSatisfied, executeStepWithRecovery } from "./recovery_manager.js";
import { appendTaskMessage, createEngineeringTask, getEngineeringTask, listEngineeringTasks, updateEngineeringTask } from "./task_manager.js";

function emitAndRecord(taskId, payload) {
  return emitTaskEvent({ taskId, ...payload });
}

export function startNewEngineeringTask(userRequest, { runAsync = true, explicitEdits = null, offline = false } = {}) {
  const classified = classifyEngineeringIntent(userRequest);
  const plan = buildDynamicExecutionPlan(classified);
  const task = createEngineeringTask({ userRequest, classified, plan });

  emitAndRecord(task.taskId, {
    agentId: "PLANNER",
    event: "TASK_CREATED",
    status: TASK_STATES.QUEUED,
    message: `Created ${task.taskId} [${classified.intent}] with ${task.steps.length} dynamic steps.`,
  });

  if (runAsync) {
    setImmediate(() => {
      executeEngineeringTask(task.taskId, { explicitEdits, offline }).catch(() => {});
    });
    return task;
  }
  return executeEngineeringTask(task.taskId, { explicitEdits, offline });
}

export async function executeEngineeringTask(taskId, { explicitEdits = null, offline = false } = {}) {
  let task = getEngineeringTask(taskId);
  if (!task) return null;

  let evidence = null;
  let testReport = null;
  let contract = task.contract || null;
  let devResult = null;

  updateEngineeringTask(taskId, { status: TASK_STATES.ANALYZING, error: null });

  for (const step of task.steps) {
    task = getEngineeringTask(taskId);
    if (task.cancelled) {
      updateEngineeringTask(taskId, { status: TASK_STATES.CANCELLED });
      emitAndRecord(taskId, { agentId: "SYSTEM", event: "TASK_CANCELLED", status: TASK_STATES.CANCELLED, message: "Task cancelled by operator." });
      return getEngineeringTask(taskId);
    }

    const depCheck = areStepDependenciesSatisfied(step, task.steps);
    if (!depCheck.ok) {
      step.status = STEP_STATES.BLOCKED;
      step.error = depCheck.reason;
      updateEngineeringTask(taskId, { status: TASK_STATES.BLOCKED, error: depCheck.reason, steps: task.steps });
      emitAndRecord(taskId, { agentId: step.owner, event: "STEP_BLOCKED", status: TASK_STATES.BLOCKED, message: depCheck.reason });
      return getEngineeringTask(taskId);
    }

    const stepState =
      step.action === "DEVELOPER_IMPLEMENT" ? TASK_STATES.IMPLEMENTING
      : step.action === "RUN_TESTS" ? TASK_STATES.TESTING
      : step.action === "INDEPENDENT_REVIEW" ? TASK_STATES.REVIEWING
      : TASK_STATES.ANALYZING;
    updateEngineeringTask(taskId, { status: stepState, activeStepId: step.id, steps: task.steps });
    emitAndRecord(taskId, { agentId: step.owner, event: "STEP_STARTED", status: stepState, message: step.name });

    const res = await executeStepWithRecovery(step, async () => {
      if (step.action === "READ_SESSION_STATE") {
        const recent = listEngineeringTasks(6);
        return { ok: true, summary: recent.map((r) => `${r.taskId}:${r.status}`).join(", ") };
      }
      if (step.action === "GIT_INSPECT") {
        const git = getGitContext();
        const diff = getGitDiff();
        return { ok: true, git, diff: diff.diff };
      }
      if (step.action === "REPO_SEARCH" || step.action === "READ_FILES_AND_DEPS" || step.action === "INSPECT_RUNTIME_LOGS") {
        if (!evidence) {
          evidence = gatherEngineeringEvidence({
            taskId,
            classified: task.classified,
            emitEvent: (ev) => emitAndRecord(taskId, { ...ev, status: TASK_STATES.ANALYZING }),
          });
          updateEngineeringTask(taskId, {
            filesInspected: (evidence.fileSlices || []).map((f) => `${f.relPath}:${f.startLine}-${f.endLine}`),
          });
        }
        return { ok: true, evidence };
      }
      if (step.action === "RUN_TESTS") {
        const cwd = devResult?.dashboardPath || undefined;
        const unit = runAllowlistedUnitTests({ cwd });
        const audit = runAllowlistedAudit({ cwd, includeVite: false });
        testReport = { ok: Boolean(unit.ok && audit.ok), unit, audit, output: `${unit.output || ""}\n${audit.output || ""}` };
        updateEngineeringTask(taskId, { testResults: testReport });
        return testReport.ok ? { ok: true, testReport } : { ok: false, error: audit.error || unit.error || "Test suite failed" };
      }
      if (step.action === "ANALYZE_AND_PLAN") {
        if (!evidence) {
          evidence = gatherEngineeringEvidence({
            taskId,
            classified: task.classified,
            emitEvent: (ev) => emitAndRecord(taskId, { ...ev, status: TASK_STATES.ANALYZING }),
          });
          updateEngineeringTask(taskId, {
            filesInspected: (evidence.fileSlices || []).map((f) => `${f.relPath}:${f.startLine}-${f.endLine}`),
          });
        }
        const analysis = await runLeadEngineerAnalysis({
          taskId,
          userRequest: task.userRequest,
          classified: task.classified,
          evidenceBundle: evidence,
          testReport,
          offline,
          emitEvent: (ev) => emitAndRecord(taskId, { ...ev, status: TASK_STATES.PLAN_READY }),
        });
        contract = analysis.contract;
        updateEngineeringTask(taskId, { contract, status: TASK_STATES.PLAN_READY });
        appendTaskMessage(taskId, {
          sender: "AGENT",
          agentId: "LEAD_ENGINEER",
          text: `${contract.summary}\nRoot cause: ${contract.rootCause}\nEvidence: ${(contract.evidence || []).slice(0, 3).join(" | ")}`,
        });
        return { ok: true, contract };
      }
      if (step.action === "EXPLAIN_DIFF") {
        const diff = getGitDiff();
        appendTaskMessage(taskId, {
          sender: "AGENT",
          agentId: "LEAD_ENGINEER",
          text: diff.diff ? `Active workspace Git diff (${diff.diff.split("\n").length} lines):\n${diff.diff.slice(0, 900)}` : "Working tree has no uncommitted diff lines.",
        });
        return { ok: true };
      }
      if (step.action === "DEVELOPER_IMPLEMENT") {
        devResult = await runDeveloperImplementation({
          taskId,
          contract,
          explicitEdits,
          emitEvent: (ev) => emitAndRecord(taskId, { ...ev, status: TASK_STATES.IMPLEMENTING }),
        });
        if (!devResult.ok) return { ok: false, error: devResult.error };
        updateEngineeringTask(taskId, {
          edits: devResult.edits,
          filesChanged: devResult.edits.map((e) => e.relPath),
          diff: devResult.diff,
          worktreePath: devResult.worktreePath,
          branchName: devResult.branchName,
          testResults: devResult.testResults,
        });
        appendTaskMessage(taskId, {
          sender: "AGENT",
          agentId: "DEVELOPER",
          text: `Implemented changes in isolated worktree (${devResult.branchName}): ${(devResult.edits || []).map((e) => e.relPath).join(", ")}. Validation checks passed cleanly.`,
        });
        return { ok: true, devResult };
      }
      if (step.action === "INDEPENDENT_REVIEW") {
        const verdict = await runIndependentLeadReview({
          contract,
          devResult,
          offline,
          emitEvent: (ev) => emitAndRecord(taskId, { ...ev, status: TASK_STATES.REVIEWING }),
        });
        updateEngineeringTask(taskId, { reviewVerdict: verdict });
        appendTaskMessage(taskId, {
          sender: "AGENT",
          agentId: "LEAD_ENGINEER",
          text: `Independent Review: ${verdict.summary}${verdict.approvedByLead ? " Please review the diff and click APPROVE to land changes into the main codebase." : ""}`,
        });
        return verdict.approvedByLead ? { ok: true, verdict } : { ok: false, error: verdict.findings?.join("; ") || verdict.summary };
      }
      return { ok: true };
    });

    updateEngineeringTask(taskId, { steps: task.steps, activeStepId: null });
    if (!res.ok) {
      updateEngineeringTask(taskId, { status: TASK_STATES.FAILED, error: res.error });
      emitAndRecord(taskId, { agentId: step.owner, event: "STEP_FAILED", status: TASK_STATES.FAILED, message: `${step.name} failed: ${res.error}` });
      return getEngineeringTask(taskId);
    }
    emitAndRecord(taskId, { agentId: step.owner, event: "STEP_COMPLETED", status: TASK_STATES.ANALYZING, message: `${step.name} completed (${step.ms}ms)` });
  }

  const hasPendingEdits = Boolean((getEngineeringTask(taskId)?.edits || []).length);
  const finalStatus = hasPendingEdits ? TASK_STATES.AWAITING_APPROVAL : TASK_STATES.COMPLETED;
  updateEngineeringTask(taskId, { status: finalStatus });
  emitAndRecord(taskId, {
    agentId: "LEAD_ENGINEER",
    event: finalStatus === TASK_STATES.AWAITING_APPROVAL ? "AWAITING_APPROVAL" : "TASK_COMPLETED",
    status: finalStatus,
    message: finalStatus === TASK_STATES.AWAITING_APPROVAL
      ? "Worktree edits verified & reviewed — awaiting explicit user approval to land."
      : "Task completed cleanly.",
  });
  return getEngineeringTask(taskId);
}

/**
 * Natural-language follow-up inside an existing task session (factual state, diff, undo, test explain).
 */
export async function handleTaskFollowupMessage(taskId, messageText, { operatorToken = null } = {}) {
  const task = getEngineeringTask(taskId);
  if (!task) return { ok: false, error: "Task not found" };
  const cleanMsg = String(messageText || "").trim();
  if (!cleanMsg) return { ok: false, error: "Empty message" };

  appendTaskMessage(taskId, { sender: "USER", text: cleanMsg });
  const cls = classifyEngineeringIntent(cleanMsg);

  if (cls.intent === INTENTS.STATUS_QUERY) {
    const doneSteps = task.steps.filter((s) => s.status === STEP_STATES.COMPLETED || s.status === STEP_STATES.RECOVERED).length;
    const active = task.steps.find((s) => s.status === STEP_STATES.RUNNING || s.status === STEP_STATES.RETRYING);
    const reply =
      `Task ${task.taskId} status: ${task.status} (${doneSteps}/${task.steps.length} steps completed). ` +
      `Files inspected: ${task.filesInspected.length}. Files edited in worktree: ${task.filesChanged.length}` +
      `${active ? `. Currently running: ${active.name} (${active.owner}).` : "."}` +
      `${task.status === TASK_STATES.AWAITING_APPROVAL ? " Diff ready — awaiting your approval before main files change." : ""}`;
    appendTaskMessage(taskId, { sender: "AGENT", agentId: "LEAD_ENGINEER", text: reply });
    return { ok: true, reply, task: getEngineeringTask(taskId) };
  }

  if (cls.intent === INTENTS.DIFF_REVIEW) {
    const reply = task.diff
      ? `Files modified in ${task.branchName}: ${task.filesChanged.join(", ") || "none"}.\nDiff preview:\n${task.diff.slice(0, 900)}`
      : `No code edits have been generated on ${task.taskId} yet (status: ${task.status}).`;
    appendTaskMessage(taskId, { sender: "AGENT", agentId: "LEAD_ENGINEER", text: reply });
    return { ok: true, reply, task: getEngineeringTask(taskId) };
  }

  if (cls.intent === INTENTS.UNDO_ROLLBACK) {
    const rb = rollbackEngineeringTask(taskId);
    const reply = rb.ok
      ? `Rolled back changes cleanly: ${(rb.restored || []).join(", ") || "worktree removed"}.`
      : `Rollback notice: ${rb.error}`;
    appendTaskMessage(taskId, { sender: "AGENT", agentId: "DEVELOPER", text: reply });
    return { ok: rb.ok, reply, task: getEngineeringTask(taskId) };
  }

  // Re-run follow-up analysis asynchronously if user asked a new question/fix on the thread
  const evs = loadTaskEvents(taskId);
  const reply = `Follow-up noted by Lead Engineer (${task.status}, ${evs.length} logged events). Latest note: ${task.reviewVerdict?.summary || task.contract?.summary || "Ready"}`;
  appendTaskMessage(taskId, { sender: "AGENT", agentId: "LEAD_ENGINEER", text: reply });
  return { ok: true, reply, task: getEngineeringTask(taskId), operatorTokenPresent: Boolean(operatorToken) };
}

export function approveAndLandEngineeringTask(taskId, { operatorToken = null } = {}) {
  const task = getEngineeringTask(taskId);
  if (!task) return { ok: false, error: "Task not found" };
  if (!task.edits?.length) return { ok: false, error: "No pending edits on this task" };

  const landed = landApprovedTaskEdits({ taskId, edits: task.edits, operatorToken });
  if (!landed.ok) {
    emitAndRecord(taskId, { agentId: "SYSTEM", event: "APPROVAL_BLOCKED", status: TASK_STATES.BLOCKED, message: landed.error });
    return landed;
  }

  updateEngineeringTask(taskId, {
    status: TASK_STATES.COMPLETED,
    backups: landed.backups,
    filesChanged: landed.filesChanged,
  });
  appendTaskMessage(taskId, {
    sender: "AGENT",
    agentId: "DEVELOPER",
    text: `Approved & landed ${landed.filesChanged.length} file(s): ${landed.filesChanged.join(", ")}. Backups stored for instant Undo.`,
  });
  emitAndRecord(taskId, {
    agentId: "SYSTEM",
    event: "TASK_LANDED",
    status: TASK_STATES.COMPLETED,
    message: `Landed ${landed.filesChanged.join(", ")} with verified backups.`,
  });
  return { ok: true, task: getEngineeringTask(taskId), landed };
}

export function rollbackEngineeringTask(taskId) {
  const task = getEngineeringTask(taskId);
  if (!task) return { ok: false, error: "Task not found" };

  let restored = [];
  if (task.backups?.length) {
    const rb = rollbackLandedTaskEdits({ taskId, backups: task.backups });
    restored = rb.restored || [];
  }
  if (task.worktreePath) {
    removeIsolatedWorktree(taskId);
  }
  updateEngineeringTask(taskId, { status: TASK_STATES.ROLLED_BACK });
  emitAndRecord(taskId, {
    agentId: "DEVELOPER",
    event: "TASK_ROLLED_BACK",
    status: TASK_STATES.ROLLED_BACK,
    message: restored.length ? `Restored ${restored.join(", ")} from backups.` : `Discarded isolated worktree ${task.branchName}.`,
  });
  return { ok: true, restored, task: getEngineeringTask(taskId) };
}

export function cancelEngineeringTask(taskId) {
  const task = getEngineeringTask(taskId);
  if (!task) return { ok: false, error: "Task not found" };
  updateEngineeringTask(taskId, { cancelled: true, status: TASK_STATES.CANCELLED });
  if (task.worktreePath) removeIsolatedWorktree(taskId);
  emitAndRecord(taskId, { agentId: "SYSTEM", event: "TASK_CANCELLED", status: TASK_STATES.CANCELLED, message: "Cancelled by operator." });
  return { ok: true, task: getEngineeringTask(taskId) };
}
