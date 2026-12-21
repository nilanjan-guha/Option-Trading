/**
 * Engineering Agent Platform Security, Repository, Planner & Isolated Worktree E2E Tests
 * Run: `npm test` inside `nse-dashboard/`
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  authorizePatchServiceCall,
  buildDynamicExecutionPlan,
  classifyEngineeringIntent,
  classifyPathRisk,
  getFileDependencies,
  getOperatorToken,
  getWholeProjectIndexStats,
  handleTaskFollowupMessage,
  isAllowedOrigin,
  readRepoFile,
  requireOperatorAuth,
  searchWholeRepository,
  startNewEngineeringTask,
  rollbackEngineeringTask,
  TASK_STATES,
  approveAndLandEngineeringTask,
} from "../src/agent_platform/index.js";
import { applyPatchById } from "../src/automation_agents/self_patcher.js";
import { invokeTool } from "../src/agent_platform/tool_registry.js";

test("Stage 1 Security: Default-deny file risk & centralized patcher authorization", () => {
  assert.equal(classifyPathRisk(".env").allowed, false);
  assert.equal(classifyPathRisk("../secret.txt").allowed, false);
  assert.equal(classifyPathRisk("data/dataset_cache.json").allowed, false);

  for (const criticalPath of [
    "src/strategy.js",
    "src/server.js",
    "src/ai_router.js",
    "src/agent_platform/policy_engine.js",
    "src/agent_platform/tool_registry.js",
    "src/agent_platform/orchestrator.js",
    "data/strategy_config.json",
    "client/src/LiveHudView.jsx",
    "client/src/App.jsx",
  ]) {
    const r = classifyPathRisk(criticalPath);
    assert.equal(r.allowed, true, `${criticalPath} allowed for review`);
    assert.equal(r.isProtected, true, `${criticalPath} must be protected`);
    assert.equal(r.riskLevel, "CRITICAL", `${criticalPath} must classify CRITICAL`);
  }

  // Direct patch application without hash-bound approval is blocked inside policy service
  const unauthSvc = authorizePatchServiceCall({
    action: "apply",
    patch: { id: "PATCH_TEST", targetFile: "src/server.js", findExact: "a", replaceWith: "b" },
    persistAudit: false,
  });
  assert.equal(unauthSvc.allowed, false);
  assert.equal(unauthSvc.needsApproval, true);
  assert.equal(applyPatchById("NON_EXISTENT").ok, false);

  // Origin & operator token middleware enforcement
  assert.equal(isAllowedOrigin("http://localhost:5173"), true);
  assert.equal(isAllowedOrigin("https://malicious.example.com"), false);

  const mockRes = () => {
    const out = { code: 200, body: null };
    return {
      status(c) { out.code = c; return this; },
      json(b) { out.body = b; return out; },
      _out: out,
    };
  };

  let nextCalled = false;
  const rUnauth = mockRes();
  requireOperatorAuth({ method: "POST", originalUrl: "/api/sentinel/patch/apply", headers: {} }, rUnauth, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(rUnauth._out.code, 401);

  const rCross = mockRes();
  requireOperatorAuth({ method: "POST", originalUrl: "/api/sentinel/patch/apply", headers: { "sec-fetch-site": "cross-site" } }, rCross, () => { nextCalled = true; });
  assert.equal(rCross._out.code, 403);

  const rOk = mockRes();
  requireOperatorAuth({
    method: "POST",
    originalUrl: "/api/engineering/tasks",
    headers: { "x-agent-token": getOperatorToken(), origin: "http://localhost:5173" },
  }, rOk, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
});

test("Stage 1 Tool Registry: Timeout cleans up cleanly on fast tool execution", async () => {
  const res = await invokeTool("get_user_memory", { query: "risk" }, { persistAudit: false });
  assert.equal(res.ok, true);
});

test("Stage 2 Repository: Whole-project indexer covers backend, frontend, tests & deps", () => {
  const stats = getWholeProjectIndexStats();
  assert.ok(stats.fileCount >= 30, `Expected >=30 indexed files, got ${stats.fileCount}`);
  assert.ok(stats.byKind.BACKEND >= 10);
  assert.ok(stats.byKind.FRONTEND >= 5);
  assert.ok(stats.byKind.TEST >= 1);

  const uiHits = searchWholeRepository("EngineeringStudioCanvas LiveHudView", { topK: 5, kinds: ["FRONTEND"] });
  assert.ok(uiHits.some((h) => h.relPath.startsWith("client/src/")));

  const deps = getFileDependencies("src/server.js");
  assert.ok(deps.imports.includes("src/strategy.js"));

  assert.equal(readRepoFile(".env").ok, false);
  assert.equal(readRepoFile("src/strategy.js", { startLine: 1, endLine: 20 }).ok, true);
});

test("Stage 3 Planner: Accurate Hinglish/English intent classification & dynamic workflows", () => {
  const c1 = classifyEngineeringIntent("Check scanner mein kya problem hai");
  assert.equal(c1.intent, "BUG_DIAGNOSIS");
  assert.equal(buildDynamicExecutionPlan(c1).mode, "INVESTIGATE_ONLY");

  const c2 = classifyEngineeringIntent("Fix why scanner is missing signals");
  assert.equal(c2.intent, "CODE_FIX");
  assert.equal(buildDynamicExecutionPlan(c2).mode, "IMPLEMENT_AND_REVIEW");

  const c3 = classifyEngineeringIntent("Add a feature to my dashboard");
  assert.equal(c3.intent, "FEATURE_ADD");

  assert.equal(classifyEngineeringIntent("Avi kya kaam hua?").intent, "STATUS_QUERY");
  assert.equal(classifyEngineeringIntent("What did you change?").intent, "DIFF_REVIEW");
  assert.equal(classifyEngineeringIntent("Why did the test fail?").intent, "TEST_FAILURE");
  assert.equal(classifyEngineeringIntent("Undo your last changes").intent, "UNDO_ROLLBACK");
});

test("Stage 4-6 E2E: Representative fix inside isolated Git worktree -> test -> review -> approval gate", { skip: Boolean(process.env.NSE_NESTED_TEST) }, async () => {
  const markerRel = "src/automation_agents/rag_code_index.js";
  const mainAbs = path.resolve(process.cwd(), markerRel);
  const originalMain = fs.readFileSync(mainAbs, "utf8");

  const task = await startNewEngineeringTask("Fix documentation note in rag_code_index.js", {
    runAsync: false,
    offline: true,
    explicitEdits: [
      {
        targetFile: markerRel,
        findExact: "* Local BM25 Code & Knowledge-Base RAG Index (rag_code_index.js)",
        replaceWith: "* Local BM25 Code & Knowledge-Base RAG Index (rag_code_index.js) [Worktree Verified]",
        explanation: "Representative E2E defect fix verification in isolated worktree",
      },
    ],
  });

  try {
    assert.equal(task.status, TASK_STATES.AWAITING_APPROVAL, `Unexpected status ${task.status}: ${task.error || ""}`);
    assert.ok(task.diff.includes("+ * Local BM25 Code & Knowledge-Base RAG Index (rag_code_index.js) [Worktree Verified]"));
    assert.equal(task.reviewVerdict?.approvedByLead, true);
    assert.equal(fs.readFileSync(mainAbs, "utf8"), originalMain, "Main working tree MUST stay untouched before explicit approval!");

    // Unauthorized landing without operator token MUST be blocked
    const blockedApprove = approveAndLandEngineeringTask(task.taskId, { operatorToken: null });
    assert.equal(blockedApprove.ok, false);
    assert.equal(blockedApprove.blocked, true);

    // Follow-up status query returns real live state
    const stReply = await handleTaskFollowupMessage(task.taskId, "Avi kya kaam hua?");
    assert.equal(stReply.ok, true);
    assert.ok(stReply.reply.includes(task.taskId));
  } finally {
    rollbackEngineeringTask(task.taskId);
    assert.equal(fs.readFileSync(mainAbs, "utf8"), originalMain);
  }
});
