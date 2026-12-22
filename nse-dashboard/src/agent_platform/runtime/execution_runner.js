/**
 * Autonomous Engineering Execution Engine (agent_platform/runtime/execution_runner.js)
 *
 * Orchestrates Lead Engineer (Agent A) -> Developer (Agent B in isolated worktree)
 * -> Independent Verification (Agent A Review) -> Explicit User Approval -> Controlled Landing.
 */

import { chatWithFreeLLM, isLlmInCooldown } from "../../ai_router.js";
import { gatherEngineeringEvidence, runLeadEngineerAnalysis } from "../agents/lead_engineer_agent.js";
import { runDeveloperImplementation } from "../agents/developer_agent.js";
import { runIndependentLeadReview } from "../agents/reviewer.js";
import { buildDynamicExecutionPlan } from "../planner/dynamic_planner.js";
import { classifyEngineeringIntent, INTENTS } from "../planner/intent_classifier.js";
import { STEP_STATES, TASK_STATES } from "../planner/task_contracts.js";
import { searchWholeRepository } from "../repository/code_search.js";
import { getGitContext, getGitDiff, removeIsolatedWorktree } from "../repository/git_manager.js";
import { syncWorkforceFromEngineeringTask } from "../../workforce/chief_orchestrator.js";
import { getLearningState, getMarketSnapshot } from "../tools/market_context_tools.js";
import { buildTaskDiffHash, landApprovedTaskEdits, rollbackLandedTaskEdits } from "../tools/patch_tools.js";
import { deployApprovedTask } from "../tools/deployment_manager.js";
import { runAllowlistedAudit, runAllowlistedUnitTests } from "../tools/testing_tools.js";
import { emitTaskEvent, loadTaskEvents } from "./event_manager.js";
import { areStepDependenciesSatisfied, executeStepWithRecovery } from "./recovery_manager.js";
import { appendTaskMessage, createEngineeringTask, getEngineeringTask, listEngineeringTasks, updateEngineeringTask } from "./task_manager.js";

const _activeRunners = new Set();
const MAX_CONCURRENT_RUNNERS = 2;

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

export async function executeEngineeringTask(taskId, { explicitEdits = null, offline = false, resume = false } = {}) {
  let task = getEngineeringTask(taskId);
  if (!task) return null;
  if (_activeRunners.has(taskId)) return task;
  if (_activeRunners.size >= MAX_CONCURRENT_RUNNERS) {
    updateEngineeringTask(taskId, { status: TASK_STATES.BLOCKED, error: `Concurrency cap (${MAX_CONCURRENT_RUNNERS}) reached — resume when an active task finishes.` });
    return getEngineeringTask(taskId);
  }

  _activeRunners.add(taskId);
  try {
    let evidence = null;
    let testReport = task.testResults || null;
    let contract = task.contract || null;
    let devResult = (task.edits?.length && task.worktreePath)
      ? {
          ok: Boolean(task.testResults?.ok),
          edits: task.edits,
          diff: task.diff,
          baseCommit: task.baseCommit,
          baseFileHashes: task.baseFileHashes,
          testResults: task.testResults,
          worktreePath: task.worktreePath,
          branchName: task.branchName,
        }
      : null;

    updateEngineeringTask(taskId, { status: TASK_STATES.ANALYZING, paused: false, error: null });
    if (resume) {
      emitAndRecord(taskId, { agentId: "SYSTEM", event: "TASK_RESUMED", status: TASK_STATES.ANALYZING, message: `Resuming ${taskId} from last completed checkpoint...` });
    }

    for (const step of task.steps) {
      task = getEngineeringTask(taskId);
      if (task.cancelled) {
        updateEngineeringTask(taskId, { status: TASK_STATES.CANCELLED, activeStepId: null });
        emitAndRecord(taskId, { agentId: "SYSTEM", event: "TASK_CANCELLED", status: TASK_STATES.CANCELLED, message: "Task cancelled by operator." });
        return getEngineeringTask(taskId);
      }
      if (task.paused) {
        updateEngineeringTask(taskId, { status: TASK_STATES.PAUSED, resumableFromStatus: task.status, activeStepId: step.id });
        emitAndRecord(taskId, { agentId: "SYSTEM", event: "TASK_PAUSED", status: TASK_STATES.PAUSED, message: `Paused cleanly before step: ${step.name}` });
        return getEngineeringTask(taskId);
      }

      if (step.status === STEP_STATES.COMPLETED || step.status === STEP_STATES.RECOVERED) {
        continue;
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
    const updatedStepTask = updateEngineeringTask(taskId, { status: stepState, activeStepId: step.id, steps: task.steps });
    syncWorkforceFromEngineeringTask(updatedStepTask);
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
        const diffHash = buildTaskDiffHash(devResult.edits, devResult.baseCommit, devResult.baseFileHashes);
        updateEngineeringTask(taskId, {
          edits: devResult.edits,
          filesChanged: devResult.edits.map((e) => e.relPath),
          diff: devResult.diff,
          diffHash,
          baseCommit: devResult.baseCommit || null,
          baseFileHashes: devResult.baseFileHashes || {},
          worktreePath: devResult.worktreePath,
          branchName: devResult.branchName,
          testResults: devResult.testResults,
        });
        appendTaskMessage(taskId, {
          sender: "AGENT",
          agentId: "DEVELOPER",
          text: `Implemented changes in isolated worktree (${devResult.branchName}, diffHash:${diffHash}): ${(devResult.edits || []).map((e) => e.relPath).join(", ")}. Validation checks passed cleanly.`,
        });
        return { ok: true, devResult };
      }
      if (step.action === "INDEPENDENT_REVIEW") {
        const latestTask = getEngineeringTask(taskId);
        const reviewTarget = devResult || {
          ok: Boolean(latestTask?.testResults?.ok),
          edits: latestTask?.edits || [],
          diff: latestTask?.diff || "",
          baseCommit: latestTask?.baseCommit || "",
          baseFileHashes: latestTask?.baseFileHashes || {},
          testResults: latestTask?.testResults || null,
          worktreePath: latestTask?.worktreePath || null,
          branchName: latestTask?.branchName || null,
        };
        const verdict = await runIndependentLeadReview({
          contract: contract || latestTask?.contract,
          devResult: reviewTarget,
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

    updateEngineeringTask(taskId, { steps: task.steps, activeStepId: null, lastCheckpointAt: new Date().toISOString() });
    if (!res.ok) {
      updateEngineeringTask(taskId, { status: TASK_STATES.FAILED, error: res.error });
      emitAndRecord(taskId, { agentId: step.owner, event: "STEP_FAILED", status: TASK_STATES.FAILED, message: `${step.name} failed: ${res.error}` });
      return getEngineeringTask(taskId);
    }
    emitAndRecord(taskId, { agentId: step.owner, event: "STEP_COMPLETED", status: TASK_STATES.ANALYZING, message: `${step.name} completed (${step.ms}ms)` });

    if (getEngineeringTask(taskId)?.paused) {
      updateEngineeringTask(taskId, { status: TASK_STATES.PAUSED, resumableFromStatus: stepState });
      emitAndRecord(taskId, { agentId: "SYSTEM", event: "TASK_PAUSED", status: TASK_STATES.PAUSED, message: `Paused cleanly after checkpoint: ${step.name}` });
      return getEngineeringTask(taskId);
    }
  }

  const hasPendingEdits = Boolean((getEngineeringTask(taskId)?.edits || []).length);
  const finalStatus = hasPendingEdits ? TASK_STATES.AWAITING_APPROVAL : TASK_STATES.COMPLETED;
  const finalTask = updateEngineeringTask(taskId, { status: finalStatus });
  syncWorkforceFromEngineeringTask(finalTask);
  emitAndRecord(taskId, {
    agentId: "LEAD_ENGINEER",
    event: finalStatus === TASK_STATES.AWAITING_APPROVAL ? "AWAITING_APPROVAL" : "TASK_COMPLETED",
    status: finalStatus,
    message: finalStatus === TASK_STATES.AWAITING_APPROVAL
      ? "Worktree edits verified & reviewed — awaiting explicit user approval to land."
      : "Task completed cleanly.",
  });
  return getEngineeringTask(taskId);
  } finally {
    _activeRunners.delete(taskId);
  }
}

export function pauseEngineeringTask(taskId) {
  const task = getEngineeringTask(taskId);
  if (!task) return { ok: false, error: "Task not found" };
  if ([TASK_STATES.COMPLETED, TASK_STATES.CANCELLED, TASK_STATES.ROLLED_BACK].includes(task.status)) {
    return { ok: false, error: `Cannot pause task in terminal state ${task.status}` };
  }
  const prevStatus = task.status;
  const updated = updateEngineeringTask(taskId, {
    paused: true,
    resumableFromStatus: task.resumableFromStatus || prevStatus,
    status: _activeRunners.has(taskId) ? prevStatus : TASK_STATES.PAUSED,
  });
  emitAndRecord(taskId, {
    agentId: "SYSTEM",
    event: "TASK_PAUSED",
    status: TASK_STATES.PAUSED,
    message: _activeRunners.has(taskId)
      ? "Pause requested — will halt at current step checkpoint."
      : "Task paused — ready to resume.",
  });
  return { ok: true, task: updated };
}

export function resumeEngineeringTask(taskId, { explicitEdits = null, offline = false, runAsync = true } = {}) {
  const task = getEngineeringTask(taskId);
  if (!task) return { ok: false, error: "Task not found" };
  if ([TASK_STATES.COMPLETED, TASK_STATES.CANCELLED, TASK_STATES.ROLLED_BACK].includes(task.status)) {
    return { ok: false, error: `Cannot resume task in terminal state ${task.status}` };
  }
  if (_activeRunners.has(taskId)) {
    return { ok: true, alreadyRunning: true, task };
  }
  updateEngineeringTask(taskId, { paused: false, error: null });
  if (runAsync) {
    setImmediate(() => {
      executeEngineeringTask(taskId, { explicitEdits, offline, resume: true }).catch(() => {});
    });
    return { ok: true, scheduled: true, task: getEngineeringTask(taskId) };
  }
  return executeEngineeringTask(taskId, { explicitEdits, offline, resume: true }).then((t) => ({ ok: true, task: t }));
}

export function retryFailedTaskStep(taskId, { stepId = null, explicitEdits = null, offline = false, runAsync = true } = {}) {
  const task = getEngineeringTask(taskId);
  if (!task) return { ok: false, error: "Task not found" };
  const idx = task.steps.findIndex((s) =>
    stepId ? s.id === stepId : (s.status === STEP_STATES.FAILED || s.status === STEP_STATES.BLOCKED)
  );
  if (idx === -1) {
    return resumeEngineeringTask(taskId, { explicitEdits, offline, runAsync });
  }
  for (let i = idx; i < task.steps.length; i += 1) {
    const st = task.steps[i];
    if (st.status === STEP_STATES.FAILED || st.status === STEP_STATES.BLOCKED || i === idx) {
      st.status = STEP_STATES.PENDING;
      st.error = null;
      st.attempts = 0;
    }
  }
  updateEngineeringTask(taskId, { steps: task.steps, paused: false, error: null });
  emitAndRecord(taskId, {
    agentId: "SYSTEM",
    event: "STEP_RETRY_QUEUED",
    status: TASK_STATES.ANALYZING,
    message: `Reset failed checkpoint (${task.steps[idx].name}) for clean retry.`,
  });
  return resumeEngineeringTask(taskId, { explicitEdits, offline, runAsync });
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

  if (/\b(resume|continue|aage badh|chalao)\b/i.test(cleanMsg)) {
    const out = resumeEngineeringTask(taskId, { runAsync: true });
    const reply = out.ok ? `Resumed ${taskId} from last completed checkpoint.` : `Cannot resume ${taskId}: ${out.error}`;
    appendTaskMessage(taskId, { sender: "AGENT", agentId: "LEAD_ENGINEER", text: reply });
    return { ok: Boolean(out.ok), reply, task: getEngineeringTask(taskId) };
  }

  if (/\b(retry|re-run|dobara)\b/i.test(cleanMsg)) {
    const out = retryFailedTaskStep(taskId, { runAsync: true });
    const reply = out.ok ? `Queued retry of failed checkpoint on ${taskId}.` : `Retry notice: ${out.error}`;
    appendTaskMessage(taskId, { sender: "AGENT", agentId: "DEVELOPER", text: reply });
    return { ok: Boolean(out.ok), reply, task: getEngineeringTask(taskId) };
  }

  // Re-run grounded contextual follow-up using live task evidence, market snapshot & repo search
  const evs = loadTaskEvents(taskId);
  const repoHits = searchWholeRepository(cleanMsg, { topK: 3 });
  const market = getMarketSnapshot();
  const learning = getLearningState();
  const recentSteps = task.steps.map((s) => `${s.name}:${s.status}`).join(", ");
  let reply =
    `${task.taskId} [${task.status}] | Steps: ${recentSteps} | Inspected: ${task.filesInspected.slice(0, 3).join(", ") || "none"}` +
    (repoHits.length ? ` | Repo hits: ${repoHits.map((h) => h.relPath).join(", ")}` : "") +
    (market?.available ? ` | Spot: NIFTY ${market.indices?.NIFTY?.spot || "--"}` : "") +
    (learning?.available ? ` | Playbook ${learning.playbookVersion || "--"}` : "");

  if (!isLlmInCooldown()) {
    const llm = await chatWithFreeLLM({
      purpose: `task-followup-${taskId}`,
      tier: "fast",
      maxTokens: 280,
      temperature: 0.2,
      systemPrompt: [
        "You are Agent A (Lead Engineer) responding factually to a follow-up on an active engineering task.",
        "Only cite facts present in the task state, steps, market snapshot, and repo hits provided.",
        "Keep answers concise (2-4 sentences) in Hinglish/English matching the query.",
      ].join("\n"),
      userPrompt: JSON.stringify({
        taskId: task.taskId,
        status: task.status,
        query: cleanMsg,
        recentSteps,
        contractSummary: task.contract?.summary || null,
        reviewSummary: task.reviewVerdict?.summary || null,
        recentEvents: evs.slice(-6).map((e) => `${e.event}:${e.message}`),
        repoHits: repoHits.map((h) => `${h.relPath}:${h.startLine}-${h.endLine}`),
        marketIndices: market?.indices || null,
      }),
    }).catch(() => null);
    if (llm?.ok && llm.text) reply = llm.text;
  }

  appendTaskMessage(taskId, { sender: "AGENT", agentId: "LEAD_ENGINEER", text: reply });
  return { ok: true, reply, task: getEngineeringTask(taskId), operatorTokenPresent: Boolean(operatorToken) };
}

export async function approveAndLandEngineeringTask(taskId, {
  operatorToken = null,
  autoDeploy = false,
  runFrontendBuild = true,
  runBackendTests = true,
  runAudit = true,
  triggerRestart = true,
} = {}) {
  const task = getEngineeringTask(taskId);
  if (!task) return { ok: false, error: "Task not found" };
  if (!task.edits?.length) return { ok: false, error: "No pending edits on this task" };

  const landed = landApprovedTaskEdits({
    taskId,
    edits: task.edits,
    baseCommit: task.baseCommit || "",
    baseFileHashes: task.baseFileHashes || null,
    operatorToken,
  });
  if (!landed.ok) {
    emitAndRecord(taskId, { agentId: "SYSTEM", event: "APPROVAL_BLOCKED", status: TASK_STATES.BLOCKED, message: landed.error });
    return landed;
  }

  let deployResult = null;
  if (autoDeploy) {
    deployResult = await deployApprovedTask({
      taskId,
      branchName: task.branchName || null,
      diffHash: task.diffHash || null,
      filesChanged: landed.filesChanged,
      backups: landed.backups,
      operatorToken,
      runFrontendBuild,
      runBackendTests,
      runAudit,
      triggerRestart,
    });
    if (!deployResult.ok) {
      updateEngineeringTask(taskId, { status: TASK_STATES.ROLLED_BACK, error: deployResult.error, deployResult });
      emitAndRecord(taskId, { agentId: "SYSTEM", event: "DEPLOY_ROLLED_BACK", status: TASK_STATES.ROLLED_BACK, message: deployResult.error });
      return { ok: false, error: deployResult.error, task: getEngineeringTask(taskId), landed, deployResult };
    }
  }

  updateEngineeringTask(taskId, {
    status: TASK_STATES.COMPLETED,
    backups: landed.backups,
    filesChanged: landed.filesChanged,
    buildId: deployResult?.buildId || null,
    deploymentId: deployResult?.deployment?.deploymentId || null,
  });
  const deployNote = deployResult
    ? ` Build ${deployResult.buildId} status=${deployResult.deployment?.status}.`
    : " Source landed (trigger rebuild/deploy to update running client/dist).";
  appendTaskMessage(taskId, {
    sender: "AGENT",
    agentId: "DEVELOPER",
    text: `Approved & landed ${landed.filesChanged.length} file(s): ${landed.filesChanged.join(", ")}.${deployNote} Backups stored for instant Undo.`,
  });
  emitAndRecord(taskId, {
    agentId: "SYSTEM",
    event: "TASK_LANDED",
    status: TASK_STATES.COMPLETED,
    message: `Landed ${landed.filesChanged.join(", ")}.${deployNote}`,
  });
  return { ok: true, task: getEngineeringTask(taskId), landed, deployResult };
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
