/**
 * Intent-Driven Dynamic Execution Planner (agent_platform/planner/dynamic_planner.js)
 *
 * Replaces static step lists with dependency-aware execution graphs tailored to the request intent.
 */

import { INTENTS } from "./intent_classifier.js";

export function buildDynamicExecutionPlan(classified) {
  const intent = classified?.intent || INTENTS.BUG_DIAGNOSIS;
  const searchQuery = classified?.searchQuery || "";

  if (intent === INTENTS.STATUS_QUERY) {
    return {
      intent,
      mode: "READ_STATE",
      steps: [
        { id: "step_status", name: "Inspect live task & agent state", owner: "LEAD_ENGINEER", kind: "READ", action: "READ_SESSION_STATE", dependsOn: [], maxRetries: 0 },
      ],
    };
  }

  if (intent === INTENTS.DIFF_REVIEW) {
    return {
      intent,
      mode: "READ_DIFF",
      steps: [
        { id: "step_git", name: "Inspect Git & worktree diffs", owner: "LEAD_ENGINEER", kind: "READ", action: "GIT_INSPECT", dependsOn: [], maxRetries: 0 },
        { id: "step_diff_explain", name: "Summarize modified files & changes", owner: "LEAD_ENGINEER", kind: "READ", action: "EXPLAIN_DIFF", dependsOn: ["step_git"], maxRetries: 1 },
      ],
    };
  }

  if (intent === INTENTS.UNDO_ROLLBACK) {
    return {
      intent,
      mode: "ROLLBACK",
      steps: [
        { id: "step_git", name: "Verify latest applied patch & git checkpoint", owner: "LEAD_ENGINEER", kind: "READ", action: "GIT_INSPECT", dependsOn: [], maxRetries: 0 },
        { id: "step_rollback", name: "Execute authorized rollback / worktree revert", owner: "DEVELOPER", kind: "ACTION", action: "ROLLBACK_CHANGES", dependsOn: ["step_git"], maxRetries: 0 },
        { id: "step_test", name: "Re-verify tests after rollback", owner: "DEVELOPER", kind: "TEST", action: "RUN_TESTS", dependsOn: ["step_rollback"], maxRetries: 0 },
      ],
    };
  }

  if (intent === INTENTS.TEST_FAILURE) {
    return {
      intent,
      mode: "DIAGNOSE_TEST",
      steps: [
        { id: "step_run_tests", name: "Run verification & audit suite", owner: "LEAD_ENGINEER", kind: "TEST", action: "RUN_TESTS", dependsOn: [], maxRetries: 0 },
        { id: "step_search", name: "Search codebase for failing assertions", owner: "LEAD_ENGINEER", kind: "READ", action: "REPO_SEARCH", args: { query: searchQuery }, dependsOn: ["step_run_tests"], maxRetries: 1 },
        { id: "step_diagnose", name: "Explain root cause with test & code evidence", owner: "LEAD_ENGINEER", kind: "PLAN", action: "ANALYZE_AND_PLAN", dependsOn: ["step_search"], maxRetries: 1 },
      ],
    };
  }

  if (intent === INTENTS.BUG_DIAGNOSIS || intent === INTENTS.ARCHITECTURE_QA) {
    return {
      intent,
      mode: "INVESTIGATE_ONLY",
      steps: [
        { id: "step_git", name: "Inspect Git branch, HEAD & working tree", owner: "LEAD_ENGINEER", kind: "READ", action: "GIT_INSPECT", dependsOn: [], maxRetries: 0 },
        { id: "step_search", name: "Search backend, frontend, tests & configs", owner: "LEAD_ENGINEER", kind: "READ", action: "REPO_SEARCH", args: { query: searchQuery }, dependsOn: ["step_git"], maxRetries: 1 },
        { id: "step_read", name: "Read affected source files & dependency graph", owner: "LEAD_ENGINEER", kind: "READ", action: "READ_FILES_AND_DEPS", dependsOn: ["step_search"], maxRetries: 1 },
        { id: "step_logs", name: "Inspect runtime logs, errors & past fixes", owner: "LEAD_ENGINEER", kind: "READ", action: "INSPECT_RUNTIME_LOGS", dependsOn: ["step_git"], maxRetries: 0 },
        { id: "step_diagnose", name: "Compile evidence-backed root cause report", owner: "LEAD_ENGINEER", kind: "PLAN", action: "ANALYZE_AND_PLAN", dependsOn: ["step_read", "step_logs"], maxRetries: 1 },
      ],
    };
  }

  // CODE_FIX or FEATURE_ADD: Full Agent A -> Agent B (Worktree) -> Test -> Independent Agent A Review!
  return {
    intent,
    mode: "IMPLEMENT_AND_REVIEW",
    steps: [
      { id: "step_git", name: "Inspect Git status & repository baseline", owner: "LEAD_ENGINEER", kind: "READ", action: "GIT_INSPECT", dependsOn: [], maxRetries: 0 },
      { id: "step_search", name: "Search whole repository across frontend & backend", owner: "LEAD_ENGINEER", kind: "READ", action: "REPO_SEARCH", args: { query: searchQuery }, dependsOn: ["step_git"], maxRetries: 1 },
      { id: "step_read", name: "Read exact files & trace import dependencies", owner: "LEAD_ENGINEER", kind: "READ", action: "READ_FILES_AND_DEPS", dependsOn: ["step_search"], maxRetries: 1 },
      { id: "step_logs", name: "Check runtime logs & RAG incident history", owner: "LEAD_ENGINEER", kind: "READ", action: "INSPECT_RUNTIME_LOGS", dependsOn: ["step_git"], maxRetries: 0 },
      { id: "step_plan", name: "Lead Engineer drafts implementation contract", owner: "LEAD_ENGINEER", kind: "PLAN", action: "ANALYZE_AND_PLAN", dependsOn: ["step_read", "step_logs"], maxRetries: 1 },
      { id: "step_implement", name: "Developer implements edits in isolated Git worktree", owner: "DEVELOPER", kind: "ACTION", action: "DEVELOPER_IMPLEMENT", dependsOn: ["step_plan"], maxRetries: 1 },
      { id: "step_test", name: "Developer runs tests & syntax/audit verification", owner: "DEVELOPER", kind: "TEST", action: "RUN_TESTS", dependsOn: ["step_implement"], maxRetries: 1 },
      { id: "step_review", name: "Lead Engineer independently reviews Git diff & tests", owner: "LEAD_ENGINEER", kind: "REVIEW", action: "INDEPENDENT_REVIEW", dependsOn: ["step_test"], maxRetries: 0 },
    ],
  };
}
