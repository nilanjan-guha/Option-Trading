/**
 * Engineering Agent Platform Security, Repository, Planner & Isolated Worktree E2E Tests
 * Run: `npm test` inside `nse-dashboard/`
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  advanceToBacktested,
  advanceToHoldoutPassed,
  applyApprovedChampionConfig,
  approveAndLandEngineeringTask,
  authorizePatchServiceCall,
  buildAndSwapMainFrontend,
  buildDynamicExecutionPlan,
  callMcpTool,
  classifyEngineeringIntent,
  classifyPathRisk,
  deployApprovedTask,
  enterPaperTrading,
  getFileDependencies,
  getLatestMlReport,
  getOperatorToken,
  getEngineeringRecoverySnapshot,
  getWholeProjectIndexStats,
  handleTaskFollowupMessage,
  isAllowedOrigin,
  isProtectedBranch,
  listMcpTools,
  mintSseEventToken,
  partitionVaultFilesDisjoint,
  pauseEngineeringTask,
  prepareFeatureBranchPr,
  queryJsonShard,
  readRepoFile,
  recordDatasetVersion,
  recordPaperTradeOutcome,
  registerStrategyCandidate,
  requireOperatorAuth,
  resolveSafeRepoPath,
  restorePreviousFrontendBuild,
  resumeEngineeringTask,
  rollbackChampionConfig,
  rollbackEngineeringTask,
  searchExternalDocumentation,
  searchWholeRepository,
  startNewEngineeringTask,
  STEP_STATES,
  TASK_STATES,
  verifyDatasetSplitIntegrity,
  verifySseEventToken,
  appendToJsonShard,
} from "../src/agent_platform/index.js";
import {
  cancelWorkforceJob,
  checkAndConsumeRoleBudget,
  checkRolePermission,
  claimNextQueuedJob,
  dispatchHealthAuditWorkflow,
  dispatchMarketIntelligenceWorkflow,
  dispatchStrategyDiscoveryWorkflow,
  dispatchTeamMeetingWorkflow,
  emergencyStopWorkforce,
  enqueueWorkforceJob,
  evaluateRiskOfficerVeto,
  finalizeLossInvestigation,
  getActiveMeetingRoomActivity,
  getCurrentMarketSessionPlan,
  getFullStrategyRegistrySnapshot,
  getLearningSnapshot,
  getRegisteredAgentsSnapshot,
  getWorkforceJob,
  getWorkforceStorageMode,
  handleTradeClosedWithLoss,
  inferDeterministicRootCause,
  isExecutionPausedFor,
  listAgentMessages,
  listEmployeeLessons,
  listLossInvestigations,
  MESSAGE_TYPES,
  OFFICE_ROOMS,
  pauseAllWorkforce,
  pauseDepartment,
  pauseEmployee,
  pauseWorkforceJob,
  proposeEmployeeLesson,
  recoverInterruptedWorkforceJobs,
  rejectOrCorrectLesson,
  resumeAllWorkforce,
  resumeDepartment,
  resumeEmployee,
  resumeWorkforceJob,
  retrieveWorkforceMemories,
  runEvidenceBasedLearningCycle,
  runOneWorkforceJob,
  saveWorkforceMemory,
  sendAgentMessage,
  shouldRunHeavyStrategyCycle,
  shouldTriggerImprovementCandidate,
  verifyEmployeeLesson,
  WORKFORCE_ROLES,
} from "../src/workforce/index.js";
import { sanitizePlaybookForLlmResearch } from "../src/learning/ai_research_agent.js";
import { getAiRouterConfigSummary, getAiRouterQueueMetrics } from "../src/core/ai_router.js";
import { applyPatchById } from "../src/automation_agents/self_patcher.js";
import { invokeTool } from "../src/agent_platform/tool_registry.js";

test("Stage 1 Security: Default-deny file risk & centralized patcher authorization", () => {
  assert.equal(classifyPathRisk(".env").allowed, false);
  assert.equal(classifyPathRisk("../secret.txt").allowed, false);
  assert.equal(classifyPathRisk("data/dataset_cache.json").allowed, false);

  for (const criticalPath of [
    "src/trading/strategy.js",
    "src/server.js",
    "src/core/ai_router.js",
    "src/agent_platform/policy_engine.js",
    "src/agent_platform/tool_registry.js",
    "src/agent_platform/orchestrator.js",
    "data/strategy_config.json",
    "client/src/views/LiveHudView.jsx",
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

  // Sensitive GET routes are also strictly operator-auth protected
  let getNext = false;
  const rGetUnauth = mockRes();
  requireOperatorAuth({ method: "GET", originalUrl: "/api/engineering/overview", headers: {} }, rGetUnauth, () => { getNext = true; });
  assert.equal(getNext, false);
  assert.equal(rGetUnauth._out.code, 401);

  // Short-lived SSE tokens are strictly bound to their taskId
  const sseTok = mintSseEventToken("TASK-1001", 60_000);
  assert.equal(verifySseEventToken(sseTok, "TASK-1001"), true);
  assert.equal(verifySseEventToken(sseTok, "TASK-9999"), false);
});

test("Stage 1 Tool Registry: Timeout cleans up cleanly on fast tool execution", async () => {
  const res = await invokeTool("get_user_memory", { query: "risk" }, { persistAudit: false });
  assert.equal(res.ok, true);
});

test("Stage 2 Repository & Multi-JSON Shards: Submodules, shard append/query & docs classifier", async () => {
  const stats = getWholeProjectIndexStats();
  assert.ok(stats.fileCount >= 30, `Expected >=30 indexed files, got ${stats.fileCount}`);
  assert.ok(stats.byKind.BACKEND >= 10);
  assert.ok(stats.byKind.FRONTEND >= 5);
  assert.ok(stats.byKind.TEST >= 1);

  const uiHits = searchWholeRepository("EngineeringStudioCanvas LiveHudView", { topK: 5, kinds: ["FRONTEND"] });
  assert.ok(uiHits.some((h) => h.relPath.startsWith("client/src/")));

  const deps = getFileDependencies("src/server.js");
  assert.ok(deps.imports.includes("src/trading/strategy.js"));

  assert.equal(readRepoFile(".env").ok, false);
  assert.equal(readRepoFile("src/trading/strategy.js", { startLine: 1, endLine: 20 }).ok, true);

  // Multi-JSON sharded storage append & bounded query (clean up temp shard afterward)
  const tag = `test_ev_${Date.now()}`;
  try {
    const wr = appendToJsonShard("unit_test_events", "2026-12", { id: tag, score: 42 }, { maxItems: 50 });
    assert.equal(wr.ok, true);
    const rd = queryJsonShard("unit_test_events", "2026-12", { limit: 10 });
    assert.equal(rd.ok, true);
    assert.ok(rd.records.some((r) => r.id === tag));
  } finally {
    fs.rmSync(path.resolve(process.cwd(), "data", "shards", "unit_test_events"), { recursive: true, force: true });
  }

  const docOffline = await searchExternalDocumentation({ query: "React Three Fiber Canvas docs", offline: true });
  assert.equal(docOffline.ok, true);
  assert.equal(docOffline.citations[0].authority, "OFFICIAL_SPEC");
});

test("Stage 3 Planner & MCP Server: Dynamic intents & live InMemory MCP tool calls", async () => {
  const prevMulti = process.env.GEMINI_API_KEYS;
  const prevCer = process.env.CEREBRAS_API_KEY;
  const prevOllama = process.env.OLLAMA_ENABLED;
  process.env.GEMINI_API_KEYS = "test-gem-key-a,test-gem-key-b";
  process.env.CEREBRAS_API_KEY = "test-cerebras-key";
  process.env.OLLAMA_ENABLED = "true";
  try {
    const routerCfg = getAiRouterConfigSummary();
    assert.ok(routerCfg.some((p) => p.name === "ollama-local" && p.isLocalZeroLimit));
    assert.ok(routerCfg.some((p) => p.name === "cerebras-direct"));
    assert.ok(routerCfg.filter((p) => p.name === "gemini-direct" || p.name.startsWith("gemini-key-")).length >= 2);
  } finally {
    if (prevMulti === undefined) delete process.env.GEMINI_API_KEYS; else process.env.GEMINI_API_KEYS = prevMulti;
    if (prevCer === undefined) delete process.env.CEREBRAS_API_KEY; else process.env.CEREBRAS_API_KEY = prevCer;
    if (prevOllama === undefined) delete process.env.OLLAMA_ENABLED; else process.env.OLLAMA_ENABLED = prevOllama;
  }

  const mcpList = await listMcpTools();
  assert.ok(Array.isArray(mcpList));
  assert.ok(mcpList.some((t) => t.name === "getMarketSnapshot"));
  assert.ok(mcpList.some((t) => t.name === "getStrategyLeaderboard"));
  assert.ok(mcpList.some((t) => t.name === "getMlSignalReport"));
  const snapRes = await callMcpTool("getMarketSnapshot", {});
  assert.ok(snapRes && typeof snapRes === "object");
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

  const recovery = getEngineeringRecoverySnapshot();
  assert.ok(recovery.git && typeof recovery.git.branch === "string");
  assert.ok(Array.isArray(recovery.resumable));
  assert.ok(Array.isArray(recovery.blocked));
  assert.match(recovery.exactNextAction, /task|engineering/i);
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
    assert.ok(task.diffHash && task.baseCommit && task.baseFileHashes?.[markerRel]);
    assert.equal(fs.readFileSync(mainAbs, "utf8"), originalMain, "Main working tree MUST stay untouched before explicit approval!");

    // Unauthorized landing without operator token MUST be blocked
    const blockedApprove = await approveAndLandEngineeringTask(task.taskId, { operatorToken: null });
    assert.equal(blockedApprove.ok, false);
    assert.equal(blockedApprove.blocked, true);

    // Pause -> Resume checkpoint verification on a paused task does not reset completed steps
    const pausedTask = pauseEngineeringTask(task.taskId);
    assert.equal(pausedTask.ok, true);
    assert.equal(pausedTask.task.status, TASK_STATES.PAUSED);
    const resumed = await resumeEngineeringTask(task.taskId, { offline: true, runAsync: false });
    assert.equal(resumed.ok, true);
    assert.ok(resumed.task.steps.every((s) => s.status === STEP_STATES.COMPLETED || s.status === STEP_STATES.RECOVERED));

    // Follow-up status query returns real live state
    const stReply = await handleTaskFollowupMessage(task.taskId, "Avi kya kaam hua?");
    assert.equal(stReply.ok, true);
    assert.ok(stReply.reply.includes(task.taskId));
  } finally {
    rollbackEngineeringTask(task.taskId);
    assert.equal(fs.readFileSync(mainAbs, "utf8"), originalMain);
  }
});

test("Stage 7 Holdout Isolation & Champion Paper-Trading Lifecycle", () => {
  const sampleFiles = Array.from({ length: 18 }, (_, i) => `NIFTY_2025-0${Math.floor(i / 9) + 1}-${String(i + 10)}.json`);
  const splits = partitionVaultFilesDisjoint(sampleFiles);
  const integrity = verifyDatasetSplitIntegrity(splits.trainFiles, splits.valHoldoutFiles, splits.blindHoldoutFiles);
  assert.equal(integrity.ok, true);
  assert.equal(integrity.totalOverlap, 0);
  assert.ok(splits.blindHoldoutFiles.length >= 3);

  // Verify recordDatasetVersion attaches short SHA-256 configHash & integrityOk=true (restore latest manifest afterward)
  const dsLatestPath = path.resolve(process.cwd(), "data", "shards", "dataset_versions_latest.json");
  const hadDsLatest = fs.existsSync(dsLatestPath);
  const prevDsLatest = hadDsLatest ? fs.readFileSync(dsLatestPath, "utf8") : null;
  try {
    const dsEntry = recordDatasetVersion({
      configHash: JSON.stringify({ minScore: 7 }),
      trainVault: { filesCount: splits.trainFiles.length, all: { totalCandles: 100, dataset: splits.trainFiles.map((f) => ({ unitKey: f })) } },
      holdoutVault: { filesCount: splits.valHoldoutFiles.length, all: { totalCandles: 60, dataset: splits.valHoldoutFiles.map((f) => ({ unitKey: f })) } },
      blindVault: { filesCount: splits.blindHoldoutFiles.length, all: { totalCandles: 30, dataset: splits.blindHoldoutFiles.map((f) => ({ unitKey: f })) } },
    });
    assert.equal(dsEntry.integrityOk, true);
    assert.equal(dsEntry.configHash.length, 16);
  } finally {
    if (hadDsLatest) fs.writeFileSync(dsLatestPath, prevDsLatest, "utf8");
    else fs.rmSync(dsLatestPath, { force: true });
  }
  const mlRep = getLatestMlReport();
  assert.ok(mlRep && typeof mlRep === "object");

  // LLM research sanitizer MUST strip vault/blind holdout fields
  const llmSafe = sanitizePlaybookForLlmResearch({
    portfolioTotals: { roiPct: 4.5, netPnl: 12000 },
    vaultPortfolioSummary: { netPnl: 99999, pf: 2.2 },
    indexSummary: { NIFTY: { trades: 20, wins: 12, losses: 8, winRate: 60, netPnl: 8000, vault: { netPnl: 50000 } } },
    leaderboard: [{ setup: "ORB", netPnl: 4000, vaultStats: { netPnl: 12000 } }],
  });
  assert.equal("vaultPortfolioSummary" in llmSafe, false);
  assert.equal("vault" in llmSafe.indexSummary.NIFTY, false);
  assert.equal("vaultStats" in llmSafe.topLeaderboard[0], false);

  // Candidate -> Backtested -> Holdout Passed -> Paper Trading -> Champion (restore shard state cleanly after test)
  const lifecyclePath = path.resolve(process.cwd(), "data", "shards", "strategy_lifecycle.json");
  const promDir = path.resolve(process.cwd(), "data", "shards", "strategy_promotions");
  const hadLifecycle = fs.existsSync(lifecyclePath);
  const prevLifecycle = hadLifecycle ? fs.readFileSync(lifecyclePath, "utf8") : null;
  const hadProm = fs.existsSync(promDir);
  try {
    const goodId = `TEST_CHAMP_${Date.now()}`;
    registerStrategyCandidate({ candidateId: goodId, config: { minScore: 8 }, minPaperTrades: 3, maxDrawdownRs: 3000, maxAvgSlippagePts: 2.5, minPfDriftRatio: 0.6 });
    assert.equal(advanceToBacktested(goodId, { trades: 25, netPnl: 9000, profitFactor: 1.8 }).ok, true);
    assert.equal(advanceToHoldoutPassed(goodId, { validationMetrics: { netPnl: 4000, pf: 1.4 }, blindHoldoutMetrics: { netPnl: 3000, pf: 1.35 } }).ok, true);
    assert.equal(enterPaperTrading(goodId).ok, true);
    recordPaperTradeOutcome(goodId, { pnl: 1500, slippagePts: 0.8 });
    recordPaperTradeOutcome(goodId, { pnl: -500, slippagePts: 1.0 });
    const prom = recordPaperTradeOutcome(goodId, { pnl: 1200, slippagePts: 0.7 });
    assert.equal(prom.ok, true);
    assert.equal(prom.promoted, true);
    assert.equal(prom.candidate.stage, "CHAMPION");

    const driftId = `TEST_DRIFT_${Date.now()}`;
    registerStrategyCandidate({ candidateId: driftId, config: { minScore: 7 }, minPaperTrades: 2, maxDrawdownRs: 1500 });
    advanceToBacktested(driftId, { trades: 15, netPnl: 5000, profitFactor: 1.5 });
    advanceToHoldoutPassed(driftId, { validationMetrics: { netPnl: 2000, pf: 1.2 }, blindHoldoutMetrics: { netPnl: 1500, pf: 1.2 } });
    enterPaperTrading(driftId);
    const rej = recordPaperTradeOutcome(driftId, { pnl: -1800, slippagePts: 1.2 });
    assert.equal(rej.rejected, true);
    assert.equal(rej.candidate.stage, "REJECTED");

    // Missing holdout evidence MUST strictly reject (never fake { netPnl: 1, pf: 1.1 }!)
    const missId = `TEST_MISS_${Date.now()}`;
    registerStrategyCandidate({ candidateId: missId, config: { minScore: 7 } });
    advanceToBacktested(missId, { trades: 15, netPnl: 5000, profitFactor: 1.5 });
    const missOut = advanceToHoldoutPassed(missId, { validationMetrics: null, blindHoldoutMetrics: null });
    assert.equal(missOut.ok, false);
    assert.equal(missOut.candidate.stage, "REJECTED");

    // Champion config apply/rollback MUST block without explicit operator approval
    assert.equal(applyApprovedChampionConfig(goodId, { operatorApproved: false }).blocked, true);
    assert.equal(rollbackChampionConfig({ operatorApproved: false }).blocked, true);
  } finally {
    if (hadLifecycle) fs.writeFileSync(lifecyclePath, prevLifecycle, "utf8");
    else fs.rmSync(lifecyclePath, { force: true });
    if (!hadProm) fs.rmSync(promDir, { recursive: true, force: true });
  }
});

test("P0 Isolation, Chronological Splits, Workforce Core (20 Staff / 14 Rooms / SQLite) & Free-First Router", async () => {
  // 1. Root-level module paths resolve inside the WORKTREE root, NEVER original REPO_ROOT!
  const fakeWtDash = path.resolve(process.cwd(), ".agent_worktrees", "TEST-WT", "nse-dashboard");
  const resolvedMl = resolveSafeRepoPath("ml_service/trainer.py", fakeWtDash);
  assert.equal(resolvedMl.ok, true);
  assert.equal(resolvedMl.rootUsed, path.dirname(fakeWtDash));
  assert.ok(resolvedMl.absPath.startsWith(path.dirname(fakeWtDash) + path.sep));
  const stats = getWholeProjectIndexStats();
  assert.ok((stats.byModule?.ml_service || 0) >= 1, "ml_service must be indexed in project_indexer");

  // 2. Forward-only chronological Vault split strictly enforces TRAIN < VAL < BLIND
  const chronoFiles = Array.from({ length: 20 }, (_, i) => `NIFTY_2025-01-${String(i + 1).padStart(2, "0")}.json`);
  const cs = partitionVaultFilesDisjoint(chronoFiles);
  assert.ok(cs.trainFiles.at(-1) < cs.valHoldoutFiles[0]);
  assert.ok(cs.valHoldoutFiles.at(-1) < cs.blindHoldoutFiles[0]);

  // 3. Feature-branch PR guard MUST refuse protected branches (main / master)
  assert.equal(isProtectedBranch("main"), true);
  assert.equal(isProtectedBranch("master"), true);
  const blockedPr = prepareFeatureBranchPr({ taskId: "TASK-TEST", worktreePath: fakeWtDash, branchName: "main" });
  assert.equal(blockedPr.ok, false);
  assert.equal(blockedPr.blocked, true);

  // 4. Workforce Core: 20 distinct named employees across 14 rooms, permissions, Risk Officer veto, SQLite persistence & dependencies
  assert.equal(WORKFORCE_ROLES.length, 20);
  assert.equal(Object.keys(OFFICE_ROOMS).length, 14);
  assert.ok(getRegisteredAgentsSnapshot().length >= WORKFORCE_ROLES.length);
  assert.ok(WORKFORCE_ROLES.some((r) => r.name === "Apex" && r.id === "SMC_ANALYST"));
  assert.ok(WORKFORCE_ROLES.some((r) => r.name === "Tuner" && r.id === "STRATEGY_OPTIMIZER"));
  assert.ok(WORKFORCE_ROLES.some((r) => r.name === "Vault" && r.id === "PAPER_TRADING_SUPERVISOR"));
  assert.ok(WORKFORCE_ROLES.some((r) => r.name === "Cipher" && r.id === "SECURITY_AUDITOR"));
  assert.ok(WORKFORCE_ROLES.some((r) => r.name === "Shipper" && r.id === "GITOPS_RELEASE_ENGINEER"));
  assert.equal(checkRolePermission("RISK_OFFICER", "veto_candidate").allowed, true);
  assert.equal(checkRolePermission("MARKET_ANALYST", "edit_worktree").allowed, false);
  const vetoBad = evaluateRiskOfficerVeto({
    candidateConfig: { slAtrMult: 4.5, minScore: 2 },
    backtestMetrics: { trades: 4 },
    validationMetrics: null,
    blindHoldoutMetrics: null,
  });
  assert.equal(vetoBad.vetoed, true);
  assert.ok(vetoBad.reasons.length >= 3);

  const plan = getCurrentMarketSessionPlan(new Date("2026-12-22T05:00:00Z")); // 10:30 AM IST Tue
  assert.equal(plan.session, "MARKET_HOURS");
  assert.equal(shouldRunHeavyStrategyCycle({ lastRunMs: Date.now() - 5000, nowMs: Date.now() }).run, false);

  // Free-first router: FREE_ONLY_LOCAL=true MUST exclude external cloud endpoints
  const prevFreeOnly = process.env.FREE_ONLY_LOCAL;
  const prevOllama = process.env.OLLAMA_ENABLED;
  process.env.FREE_ONLY_LOCAL = "true";
  process.env.OLLAMA_ENABLED = "true";
  try {
    const freeCfg = getAiRouterConfigSummary();
    assert.ok(freeCfg.some((p) => p.name === "ollama-local"));
    assert.equal(freeCfg.some((p) => p.name === "gemini-direct"), false);
    assert.equal(getAiRouterQueueMetrics().freeOnlyLocal, true);
    assert.ok(getAiRouterQueueMetrics().maxConcurrent >= 1);
  } finally {
    if (prevFreeOnly === undefined) delete process.env.FREE_ONLY_LOCAL; else process.env.FREE_ONLY_LOCAL = prevFreeOnly;
    if (prevOllama === undefined) delete process.env.OLLAMA_ENABLED; else process.env.OLLAMA_ENABLED = prevOllama;
  }

  // SQLite/memory persistence, dependent workflows & crash recovery
  const storageMode = getWorkforceStorageMode();
  assert.ok(storageMode.includes("sqlite") || storageMode.includes("json"));
  const wfBudgetPath = path.resolve(process.cwd(), "data", "shards", "workforce_budgets.json");
  try {
    const budgetOk = checkAndConsumeRoleBudget("MARKET_ANALYST", { calls: 1, tokens: 100 });
    assert.equal(budgetOk.allowed, true);
    saveWorkforceMemory({ scope: "COMPANY", roleId: "MARKET_ANALYST", category: "TEST", content: "Unit test memory verified" });
    const mems = retrieveWorkforceMemories({ roleId: "MARKET_ANALYST", query: "memory verified", limit: 3 });
    assert.ok(mems.some((m) => m.content.includes("Unit test memory verified")));

    const miJobs = dispatchMarketIntelligenceWorkflow();
    assert.equal(miJobs.length, 7);
    assert.equal(miJobs[4].dependsOn.length, 4); // Quanta waits on Pulse + Atlas + Flow + Apex
    const sdJobs = dispatchStrategyDiscoveryWorkflow();
    assert.equal(sdJobs.length, 8);
    const runOut = await runOneWorkforceJob({ skipLlm: true });
    assert.equal(runOut.ran, true);
    const doneJob = getWorkforceJob(runOut.jobId);
    assert.equal(doneJob.status, "COMPLETED");
    const recIds = recoverInterruptedWorkforceJobs();
    assert.ok(Array.isArray(recIds));
    const singleJob = enqueueWorkforceJob({ workflow: "UNIT_TEST", roleId: "SECURITY_AUDITOR", title: "Verify secret hygiene" });
    assert.ok(singleJob.jobId.startsWith("JOB-"));
  } finally {
    fs.rmSync(wfBudgetPath, { force: true });
  }
});

test("Real Autonomous Workforce: Messaging, 3-Level Controls, Loss Investigation, Strategy Registry & Atomic Deployment", async () => {
  // 1. Real Agent-to-Agent Messaging + Turn Cap + Meeting Room Gathering
  const convId = `CONV-TEST-${Date.now()}`;
  const m1 = sendAgentMessage({ senderRoleId: "MARKET_ANALYST", recipientRoleId: "OPTIONS_FLOW_ANALYST", conversationId: convId, messageType: MESSAGE_TYPES.QUESTION, content: "Confirm whether OI walls support NIFTY breakout.", evidenceRefs: ["NIFTY:25500"] });
  assert.equal(m1.ok, true);
  const m2 = sendAgentMessage({ senderRoleId: "OPTIONS_FLOW_ANALYST", recipientRoleId: "MARKET_ANALYST", conversationId: convId, messageType: MESSAGE_TYPES.DISAGREEMENT, content: "OI walls diverge from spot move — call writing expanding.", parentMessageId: m1.message.messageId });
  assert.equal(m2.ok, true);
  const thread = listAgentMessages({ conversationId: convId });
  assert.equal(thread.length, 2);
  assert.equal(thread[0].status, "REPLIED");
  const meeting = getActiveMeetingRoomActivity({ windowMs: 60_000 });
  assert.equal(meeting.active, true);
  assert.ok(meeting.participants.includes("MARKET_ANALYST"));
  assert.ok(meeting.participants.includes("OPTIONS_FLOW_ANALYST"));

  // Turn cap enforcement prevents infinite loops
  const capConv = `CONV-CAP-${Date.now()}`;
  assert.equal(sendAgentMessage({ senderRoleId: "MARKET_ANALYST", recipientRoleId: "RISK_OFFICER", conversationId: capConv, content: "t1", maxTurns: 2 }).ok, true);
  assert.equal(sendAgentMessage({ senderRoleId: "RISK_OFFICER", recipientRoleId: "MARKET_ANALYST", conversationId: capConv, content: "t2", maxTurns: 2 }).ok, true);
  assert.equal(sendAgentMessage({ senderRoleId: "MARKET_ANALYST", recipientRoleId: "RISK_OFFICER", conversationId: capConv, content: "t3", maxTurns: 2 }).limited, true);

  // 2. 3-Level Pause / Resume / Emergency Stop — pending jobs MUST stay stopped while paused!
  const jPausedTest = enqueueWorkforceJob({ workflow: "CTRL_TEST", roleId: "DATA_ENGINEER", title: "Should stay stopped when paused" });
  pauseAllWorkforce("unit test pause");
  try {
    assert.equal(isExecutionPausedFor("DATA_ENGINEER", "Data & Platform").paused, true);
    assert.equal(claimNextQueuedJob(), null, "Paused global workforce MUST NOT claim pending jobs!");

    resumeAllWorkforce();
    pauseDepartment("Data & Platform");
    assert.equal(isExecutionPausedFor("DATA_ENGINEER", "Data & Platform").paused, true);
    resumeDepartment("Data & Platform");

    pauseEmployee("DATA_ENGINEER");
    assert.equal(isExecutionPausedFor("DATA_ENGINEER", "Data & Platform").paused, true);
    resumeEmployee("DATA_ENGINEER");

    const pj = pauseWorkforceJob(jPausedTest.jobId, { stage: "TEST_CP", evidence: { cached: 1 } });
    assert.equal(pj.ok, true);
    assert.equal(pj.job.status, "PAUSED");
    assert.equal(pj.job.pausedCheckpoint.stage, "TEST_CP");
    const rj = resumeWorkforceJob(jPausedTest.jobId);
    assert.equal(rj.ok, true);
    assert.equal(rj.job.status, "QUEUED");
    const cj = cancelWorkforceJob(jPausedTest.jobId);
    assert.equal(cj.ok, true);
    assert.equal(cj.job.status, "CANCELLED");

    emergencyStopWorkforce("test stop");
    assert.equal(isExecutionPausedFor("MARKET_ANALYST", "Market Intelligence").scope, "EMERGENCY");
  } finally {
    resumeAllWorkforce();
  }

  // 3. Automatic TRADE_CLOSED_WITH_LOSS investigation & anti-overfitting single-loss rule
  const profitSkip = handleTradeClosedWithLoss({ id: "TRD_WIN", symbol: "NIFTY", netLotPnl: 1200 });
  assert.equal(profitSkip.triggered, false);
  const lossStrat = `TEST_LOSS_STRAT_${Date.now()}`;
  const lossRes = handleTradeClosedWithLoss({
    id: `TRD_L_${Date.now()}`,
    symbol: "NIFTY",
    strategyId: lossStrat,
    lotPnl: -850,
    netLotPnl: -935,
    charges: 85,
    status: "CLOSED_SL",
    regime: "RANGE",
    buyerPct: 48,
  });
  assert.equal(lossRes.triggered, true);
  assert.equal(lossRes.jobs.length, 9); // 8 specialists + Astra final report
  assert.equal(inferDeterministicRootCause({ status: "CLOSED_SL", regime: "RANGE", buyerPct: 55 }), "FALSE_BREAKOUT");
  assert.ok(listLossInvestigations(10).some((x) => x.investigationId === lossRes.investigationId));
  const finReport = finalizeLossInvestigation(lossRes.investigationId, { summary: "Single loss under range chop", rootCauseCategory: "FALSE_BREAKOUT" }, {});
  assert.equal(finReport.decision, "MONITOR_ONLY_SINGLE_LOSS", "Single loss MUST NOT trigger automatic strategy mutation!");
  // Cancel synthetic queued jobs from unit test so queue stays spotless
  for (const j of lossRes.jobs) cancelWorkforceJob(j.jobId);

  // 4. Full Strategy Registry covers all core archetypes & enforces single-loss guard
  const reg = getFullStrategyRegistrySnapshot();
  assert.ok(reg.totalStrategies >= 6);
  const firstStrat = reg.strategies[0].strategyId;
  assert.equal(shouldTriggerImprovementCandidate(firstStrat).allow, false);

  // 5. Atomic Frontend Dist Swap, Rollback & Health-Verified Deployment Manager (in temp dir)
  const os = await import("node:os");
  const tmpDir = fs.mkdtempSync(path.join(os.default.tmpdir(), "nse-dep-test-"));
  const activeBuildFile = path.resolve(process.cwd(), "data", "automation", "active_build.json");
  const hadActiveBuild = fs.existsSync(activeBuildFile);
  const prevActiveBuild = hadActiveBuild ? fs.readFileSync(activeBuildFile, "utf8") : null;
  try {
    const liveDir = path.join(tmpDir, "dist");
    const stagingDir = path.join(tmpDir, "dist.staging");
    const prevDir = path.join(tmpDir, "dist.prev");
    fs.mkdirSync(liveDir, { recursive: true });
    fs.writeFileSync(path.join(liveDir, "index.html"), "<html>v1</html>", "utf8");

    const swapOk = buildAndSwapMainFrontend({
      liveDir, stagingDir, prevDir,
      customBuildFn: (outDir) => {
        fs.mkdirSync(outDir, { recursive: true });
        fs.writeFileSync(path.join(outDir, "index.html"), "<html>v2</html>", "utf8");
      },
    });
    assert.equal(swapOk.ok, true);
    assert.equal(fs.readFileSync(path.join(liveDir, "index.html"), "utf8"), "<html>v2</html>");
    const rbOk = restorePreviousFrontendBuild({ liveDir, prevDir });
    assert.equal(rbOk.ok, true);
    assert.equal(fs.readFileSync(path.join(liveDir, "index.html"), "utf8"), "<html>v1</html>");

    // Failed health check inside deployApprovedTask rolls back cleanly
    const depFail = await deployApprovedTask({
      taskId: "TASK-DEP-FAIL",
      filesChanged: ["client/src/demo.jsx"],
      runFrontendBuild: false,
      runBackendTests: false,
      runAudit: false,
      triggerRestart: false,
      healthCheckFn: async () => ({ ok: false, error: "simulated probe 500" }),
    });
    assert.equal(depFail.ok, false);
    assert.equal(depFail.deployment.status, "ROLLED_BACK");

    const depOk = await deployApprovedTask({
      taskId: "TASK-DEP-OK",
      filesChanged: ["docs/note.md"],
      runFrontendBuild: false,
      runBackendTests: false,
      runAudit: false,
      triggerRestart: false,
      healthCheckFn: async () => ({ ok: true }),
    });
    assert.equal(depOk.ok, true);
    assert.equal(depOk.deployment.status, "LIVE");
    assert.ok(depOk.buildId.startsWith("build-"));
  } finally {
    if (hadActiveBuild) fs.writeFileSync(activeBuildFile, prevActiveBuild, "utf8");
    else fs.rmSync(activeBuildFile, { force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 6. Evidence-Based Employee Learning (Peer Review, Versioned Corrections & Team Meetings)
  assert.equal(proposeEmployeeLesson({ roleId: "MARKET_ANALYST", lessonText: "No evidence", evidenceRefs: [] }).ok, false);
  const prop = proposeEmployeeLesson({ roleId: "MARKET_ANALYST", category: "REGIME", lessonText: "Avoid breakout buys when VIX jumps sharply in RANGE", evidenceRefs: ["EV-101"], confidence: 0.58 });
  assert.equal(prop.ok, true);
  assert.equal(prop.lesson.scope, "ROLE");
  assert.equal(verifyEmployeeLesson(prop.lesson.lessonId, { reviewerRoleId: "MARKET_ANALYST" }).ok, false, "Author MUST NOT self-promote lessons to company knowledge");
  const ver = verifyEmployeeLesson(prop.lesson.lessonId, { reviewerRoleId: "INDEPENDENT_VALIDATOR", confidence: 0.85 });
  assert.equal(ver.ok, true);
  assert.equal(ver.lesson.scope, "COMPANY");
  assert.equal(ver.lesson.status, "VERIFIED");

  const corr = rejectOrCorrectLesson(prop.lesson.lessonId, { reviewerRoleId: "RISK_OFFICER", correctionText: "Require OI divergence confirmation alongside VIX spike" });
  assert.equal(corr.ok, true);
  assert.equal(corr.status, "CORRECTED");
  assert.equal(corr.replacement.version, 2);
  assert.ok(listEmployeeLessons(20).some((l) => l.lessonId === corr.replacement.lessonId));

  const cyc = runEvidenceBasedLearningCycle();
  assert.equal(cyc.ok, true);
  assert.ok(getLearningSnapshot().totalLessons >= 2);

  const mtg = dispatchTeamMeetingWorkflow("STANDUP");
  assert.equal(mtg.ok, true);
  assert.ok(mtg.jobs.length >= 5);
  for (const j of mtg.jobs) cancelWorkforceJob(j.jobId);
});

test("Hinglish Office Huddle, End-to-End Global Signals, Git Sync & Shard Hygiene", async () => {
  const { getGitSyncStatus } = await import("../src/agent_platform/tools/git_sync_service.js");
  const { getEndToEndSignalSnapshot, getGlobalMarketScan } = await import("../src/workforce/global_signal_engine.js");
  const { getOfficeHuddleStatus, runOfficeHuddleRound } = await import("../src/workforce/office_huddle.js");

  // 1. Safe Git Sync status returns real branch & commit list
  const git = getGitSyncStatus({ force: true });
  assert.equal(git.ok, true);
  assert.ok(git.branch);
  assert.ok(Array.isArray(git.recentCommits));

  // 2. End-to-end signal snapshot produces all 3 indices + 7 pillars + bestSignal
  const gScan = await getGlobalMarketScan({ force: false });
  assert.ok(typeof gScan.globalScore === "number");
  assert.ok(Array.isArray(gScan.instruments));

  const e2e = await getEndToEndSignalSnapshot({ forceGlobal: false });
  assert.equal(e2e.ok, true);
  assert.equal(e2e.signals.length, 3);
  assert.ok(e2e.bestSignal?.action);
  assert.ok(e2e.bestSignal.pillars.length >= 6);
  assert.ok(e2e.bestSignal.reasonHinglish.length > 10);

  // 3. Hinglish Office Huddle emits grounded team messages without crashing
  const hud = await runOfficeHuddleRound({ force: true, topic: "Unit test standup check" });
  assert.equal(hud.ok, true);
  assert.ok(hud.messagesPosted >= 3);
  assert.ok(getOfficeHuddleStatus().cycleCount >= 1);

  // 4. Corrupt objectObject.json shard files MUST NOT exist
  assert.equal(fs.existsSync(path.resolve(process.cwd(), "data", "shards", "strategy_promotions", "objectObject.json")), false);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), "data", "shards", "dataset_versions", "objectObject.json")), false);
});

test("Autonomous Company v2: Runtime permissions, fail-closed Risk, Vector RAG, Specialist dispatch & honest testing", async () => {
  const { enforceRoleToolPermission } = await import("../src/workforce/permissions.js");
  const { selectSpecialistCodingRole, dispatchEngineeringWorkflow, getWorkflowContinuationSnapshot } = await import("../src/workforce/chief_orchestrator.js");
  const { hybridRagSearch, upsertKnowledgeDocument, getVectorRagStats } = await import("../src/agent_platform/repository/vector_rag_store.js");
  const { computeSourceTreeHash } = await import("../src/agent_platform/tools/deployment_manager.js");
  const { runAllowlistedPythonChecks, runAllowlistedSyntaxCheck } = await import("../src/agent_platform/tools/testing_tools.js");
  const { getEndToEndSignalSnapshot } = await import("../src/workforce/global_signal_engine.js");

  // 1. Runtime permission gate blocks unauthorized tool calls
  const deny = enforceRoleToolPermission("MARKET_ANALYST", "edit_worktree");
  assert.equal(deny.allowed, false);
  const allowDev = enforceRoleToolPermission("BACKEND_DEVELOPER", "edit_worktree");
  assert.equal(allowDev.allowed, true);

  // 2. Fail-closed Risk Officer vetoes missing candidate metrics & extreme VIX
  const vetoMissing = evaluateRiskOfficerVeto({});
  assert.equal(vetoMissing.vetoed, true);
  assert.equal(vetoMissing.failClosed, true);
  const vetoVix = evaluateRiskOfficerVeto({
    candidateConfig: { slAtrMult: 1.5, minScore: 7 },
    backtestMetrics: { trades: 40 },
    validationMetrics: { netPnl: 1000, pf: 1.4 },
    blindHoldoutMetrics: { netPnl: 800, pf: 1.3 },
    marketSnapshot: { macro: { indiaVix: 28 } },
  });
  assert.equal(vetoVix.vetoed, true);

  // 3. Specialist role routing & multi-department engineering dispatch
  assert.equal(selectSpecialistCodingRole("Update React 3D office panel"), "FRONTEND_DEVELOPER");
  assert.equal(selectSpecialistCodingRole("Fix LightGBM trainer.py holdout"), "ML_SCIENTIST");
  assert.equal(selectSpecialistCodingRole("Add ORB breakout strategy"), "BACKTEST_ENGINEER");
  const disp = dispatchEngineeringWorkflow({ instruction: "Check API health route", offline: true });
  assert.equal(disp.ok, true);
  assert.equal(disp.jobs.length, 6);
  for (const j of disp.jobs) cancelWorkforceJob(j.jobId);

  const cont = getWorkflowContinuationSnapshot();
  assert.ok(cont && typeof cont.hasPendingWork === "boolean");
  assert.ok(cont.aiCredit && typeof cont.summaryHinglish === "string");

  // 4. Hybrid Vector + BM25 RAG store
  const up = upsertKnowledgeDocument({
    id: "unit-rag-v2-test",
    namespace: "test_doc",
    sourcePath: "tests/rag_protocol.md",
    kind: "KNOWLEDGE",
    text: "Blind Holdout Verification Protocol: Always evaluate sealed newest 15 percent blind holdout strictly after freezing model weights.",
  });
  assert.equal(up.ok, true);
  const ragRes = hybridRagSearch("sealed blind holdout after freezing model", { topK: 3, autoSyncCode: false });
  assert.equal(ragRes.ok, true);
  assert.ok(ragRes.hits.length >= 1);
  assert.ok(getVectorRagStats().totalChunks >= 1);

  // 5. Deployment source tree hash is deterministic 16-char hex
  const h1 = computeSourceTreeHash();
  assert.ok(h1 && h1.length === 16);

  // 6. Syntax checks honestly report missing targets (never fake pass) & real Python ML tests pass
  const pyMissing = runAllowlistedSyntaxCheck(["ml_service/does_not_exist_xyz.py"]);
  assert.equal(pyMissing.ok, false);
  const pyReal = runAllowlistedPythonChecks();
  assert.equal(pyReal.ok, true);
  assert.equal(pyReal.status, "PASS");

  // 7. Signal engine never fakes mlProbUp=0.5 without fresh /quant-signal & labels heuristic conviction honestly
  const e2e = await getEndToEndSignalSnapshot({ forceGlobal: false });
  assert.equal(e2e.ok, true);
  assert.ok(e2e.bestSignal.convictionType === "HEURISTIC_SCORE" || e2e.bestSignal.convictionType === "MODEL_PROBABILITY");
  if (!e2e.bestSignal.liveOptionVerified && e2e.bestSignal.action?.startsWith("BUY")) {
    assert.fail("BUY signal MUST NEVER be emitted without verified live option evidence!");
  }
});

test("Living 3D Office Studio evolution, dynamic agent hiring, delegation & clean retirement", async () => {
  const {
    getOfficeStudioState,
    runOfficeStudioUpgradeCycle,
    updateOfficeStudioConfig,
    hireDynamicAgent,
    retireDynamicAgent,
    listDynamicAgents,
    delegateWorkforceTask,
    getWorkforceDb,
  } = await import("../src/workforce/index.js");

  const prevStudio = getOfficeStudioState();
  const createdIds = [];
  const createdJobs = [];
  try {
    // 1. Unauthorized role cannot evolve studio or hire agents
    assert.equal(runOfficeStudioUpgradeCycle({ actorRoleId: "MARKET_ANALYST" }).blocked, true);
    assert.equal(hireDynamicAgent({ specialty: "SIGNAL_SCOUT", hiredByRoleId: "MARKET_ANALYST" }).blocked, true);

    // 2. Authorized Pixel evolves 3D office and config persists
    const up = runOfficeStudioUpgradeCycle({ actorRoleId: "FRONTEND_DEVELOPER", note: "Unit test studio polish", cycleTheme: true });
    assert.equal(up.ok, true);
    assert.ok(up.state.history.length >= 1);
    const cfg = updateOfficeStudioConfig({ theme: "SLATE_EXECUTIVE", lightingMode: "NIGHT_DESK" });
    assert.equal(cfg.ok, true);
    assert.equal(getOfficeStudioState().theme, "SLATE_EXECUTIVE");

    // 3. Astra hires a 3D Studio Artist & refuses retiring founding 20 roles
    const hired = hireDynamicAgent({ specialty: "STUDIO_3D_ARTIST", name: "TestAura", hiredByRoleId: "CHIEF_ORCHESTRATOR" });
    assert.equal(hired.ok, true);
    createdIds.push(hired.agent.id);
    assert.equal(hired.agent.isDynamic, true);
    assert.equal(hired.agent.permissions.includes("veto_candidate"), false);
    assert.ok(listDynamicAgents().some((a) => a.id === hired.agent.id));
    assert.ok(getRegisteredAgentsSnapshot().length >= 21);

    // Dynamic 3D artist can evolve studio!
    const artistUp = runOfficeStudioUpgradeCycle({ actorRoleId: hired.agent.id, note: "Artist studio check", cycleTheme: false });
    assert.equal(artistUp.ok, true);

    // Delegation assigns job to dynamic hire
    const del = delegateWorkforceTask({ title: "Test lighting pass", specialty: "STUDIO_3D_ARTIST", autoHireIfBusy: false });
    assert.equal(del.ok, true);
    createdJobs.push(del.job.jobId);

    // Founding role cannot be retired
    assert.equal(retireDynamicAgent("MARKET_ANALYST", "CHIEF_ORCHESTRATOR").blocked, true);

    // Retiring dynamic hire succeeds & restores founding 20 count
    const ret = retireDynamicAgent(hired.agent.id, "CHIEF_ORCHESTRATOR");
    assert.equal(ret.ok, true);
    assert.equal(listDynamicAgents().some((a) => a.id === hired.agent.id), false);
  } finally {
    for (const jid of createdJobs) cancelWorkforceJob(jid);
    const db = getWorkforceDb();
    if (db) {
      for (const id of createdIds) {
        try { db.prepare("DELETE FROM wf_dynamic_agents WHERE role_id = ?").run(id); } catch { /* ignore */ }
        try { db.prepare("DELETE FROM wf_role_states WHERE role_id = ?").run(id); } catch { /* ignore */ }
      }
      try { db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES ('office_studio_state', ?)").run(JSON.stringify(prevStudio)); } catch { /* ignore */ }
    }
    const studioFallback = path.resolve(process.cwd(), "data", "shards", "office_studio_state.json");
    try { fs.writeFileSync(studioFallback, JSON.stringify(prevStudio, null, 2), "utf8"); } catch { /* ignore */ }
  }
});

test("Mission Charter scope policy, safe HTTPS internet RAG ingestion & Autopilot engine", async () => {
  const {
    MISSION_CHARTER,
    enforceMissionScope,
    isAllowedResearchUrl,
    getAutopilotStatus,
    setAutopilotEnabled,
    runAutopilotTick,
    getWorkforceDb,
  } = await import("../src/workforce/index.js");
  const { deepDomainInternetResearch } = await import("../src/agent_platform/tools/research_tools.js");

  // 1. Mission Charter enforces Option-Trading domain only
  assert.equal(MISSION_CHARTER.scope, "OPTION_TRADING_CODEBASE_AND_SIGNALS_ONLY");
  assert.equal(enforceMissionScope("Analyze NIFTY options PCR & 5m breakout").allowed, true);
  assert.equal(enforceMissionScope("Upgrade 3D office lighting in OfficeArchitecture.jsx").allowed, true);
  assert.equal(enforceMissionScope("cook a pasta recipe for dinner").blocked, true);
  assert.equal(enforceMissionScope("push directly to main branch").blocked, true);
  assert.equal(enforceMissionScope("place live real-money broker order right now").blocked, true);

  // 2. Internet URL allowlist blocks SSRF, non-HTTPS, and executable downloads
  assert.equal(isAllowedResearchUrl("https://www.nseindia.com/market-data").trustedDomain, true);
  assert.equal(isAllowedResearchUrl("https://threejs.org/docs/").trustedDomain, true);
  assert.equal(isAllowedResearchUrl("http://nseindia.com/insecure").allowed, false);
  assert.equal(isAllowedResearchUrl("file:///etc/passwd").allowed, false);
  assert.equal(isAllowedResearchUrl("https://127.0.0.1:5002/api/secret").allowed, false);
  assert.equal(isAllowedResearchUrl("https://example.com/payload.exe").allowed, false);

  // 3. Deep domain internet research rejects off-domain & ingests valid findings into Vector RAG
  const blockedWeb = await deepDomainInternetResearch({ query: "best pizza recipe near me", offline: true });
  assert.equal(blockedWeb.ok, false);
  assert.equal(blockedWeb.blocked, true);

  const okWeb = await deepDomainInternetResearch({ query: "NIFTY options PCR OI institutional flow", offline: true });
  assert.equal(okWeb.ok, true);
  assert.ok(okWeb.citations.length >= 1);

  // 4. Autopilot engine reports status & runs forced lane safely
  const db = getWorkforceDb();
  const prevAutoRow = db ? db.prepare("SELECT value FROM wf_meta WHERE key = 'autopilot_state'").get() : null;
  try {
    assert.equal(getAutopilotStatus().charterScope, "OPTION_TRADING_CODEBASE_AND_SIGNALS_ONLY");
    const tog = setAutopilotEnabled(true);
    assert.equal(tog.ok, true);
    const tick = await runAutopilotTick({ forceLane: "INTERNET_RESEARCH", offline: true });
    assert.equal(tick.ok, true);
    assert.ok(tick.autopilot.runCount >= 1);
  } finally {
    if (db) {
      if (prevAutoRow?.value) {
        try { db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES ('autopilot_state', ?)").run(prevAutoRow.value); } catch { /* ignore */ }
      } else {
        try { db.prepare("DELETE FROM wf_meta WHERE key = 'autopilot_state'").run(); } catch { /* ignore */ }
      }
    }
  }
});

test("Full repo delete_dir safety, safePushFeatureBranch protection, CORE_MISSION_DIRECTIVE & live dataFreshness", async () => {
  const { applyEditsInWorktree } = await import("../src/agent_platform/tools/patch_tools.js");
  const { safePushFeatureBranch } = await import("../src/agent_platform/tools/git_sync_service.js");
  const { CORE_MISSION_DIRECTIVE } = await import("../src/workforce/mission_charter.js");
  const { getEndToEndSignalSnapshot } = await import("../src/workforce/global_signal_engine.js");

  // 1. CORE_MISSION_DIRECTIVE emphasizes trading signal & fresh dynamic data
  assert.match(CORE_MISSION_DIRECTIVE, /signal/i);
  assert.match(CORE_MISSION_DIRECTIVE, /fresh dynamic/i);

  // 2. safePushFeatureBranch strictly blocks protected branches
  assert.equal(safePushFeatureBranch({ branchOverride: "main" }).blocked, true);
  assert.equal(safePushFeatureBranch({ branchOverride: "master" }).blocked, true);

  // 3. applyEditsInWorktree supports create -> delete -> delete_dir inside a temp sandbox directory
  const tmpDir = path.join(process.cwd(), "src", `__tmp_del_${Date.now()}`);
  const relDir = path.relative(process.cwd(), tmpDir).replace(/\\/g, "/");
  const relFile = `${relDir}/obsolete.js`;
  try {
    // Protected dir MUST be refused
    const badDel = applyEditsInWorktree([{ op: "delete_dir", targetFile: "src" }], process.cwd());
    assert.equal(badDel.ok, false);

    // Valid batch: create file -> delete file -> delete empty dir
    const okCreate = applyEditsInWorktree([{ op: "create", targetFile: relFile, content: "export const x = 1;\n" }], process.cwd());
    assert.equal(okCreate.ok, true);
    assert.equal(fs.existsSync(tmpDir), true);

    const okClean = applyEditsInWorktree([
      { op: "delete", targetFile: relFile },
      { op: "delete_dir", targetFile: relDir },
    ], process.cwd());
    assert.equal(okClean.ok, true);
    assert.equal(fs.existsSync(tmpDir), false);
  } finally {
    if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4. Signal engine reports explicit dataFreshness metadata
  const sig = await getEndToEndSignalSnapshot({ forceGlobal: false, skipStaleRefresh: true });
  assert.equal(sig.ok, true);
  assert.ok(sig.dataFreshness && typeof sig.dataFreshness.generatedAt === "string");
});

test("Server & backend ESM named export integrity + autonomous signal watch contract", async () => {
  const { pathToFileURL } = await import("url");
  const { computeSignalForSymbol } = await import("../src/workforce/global_signal_engine.js");
  const { runAutonomousSignalWatch } = await import("../src/workforce/chief_orchestrator.js");

  // 1. Verify every relative named import in server.js, workforce/index.js & agent_platform/index.js resolves cleanly
  const srcDir = path.resolve(process.cwd(), "src");
  const targets = [
    path.join(srcDir, "server.js"),
    path.join(srcDir, "workforce", "index.js"),
    path.join(srcDir, "agent_platform", "index.js"),
  ];
  const importRe = /import\s+\{([^}]+)\}\s+from\s+["'](\.[^"']+)["'];/g;
  const exportStarRe = /export\s+\*\s+from\s+["'](\.[^"']+)["'];/g;
  const missing = [];

  for (const file of targets) {
    const code = fs.readFileSync(file, "utf8");
    const baseDir = path.dirname(file);
    let m;
    while ((m = importRe.exec(code)) !== null) {
      const names = m[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean);
      const targetPath = path.resolve(baseDir, m[2]);
      const mod = await import(pathToFileURL(targetPath).href);
      for (const n of names) {
        if (!(n in mod)) missing.push(`${path.relative(srcDir, file)} -> ${n} in ${m[2]}`);
      }
    }
    while ((m = exportStarRe.exec(code)) !== null) {
      const targetPath = path.resolve(baseDir, m[1]);
      await import(pathToFileURL(targetPath).href);
    }
  }
  assert.deepEqual(missing, [], `Missing ESM exports: ${missing.join(", ")}`);

  // 2. computeSignalForSymbol exposes liveOptionVerified consistently (false without quote, true with verified quote)
  const unverified = computeSignalForSymbol("NIFTY", {
    marketSnap: { indices: [{ symbol: "NIFTY", last: 24000 }], macro: { indiaVix: 14, fiiDiiBias: "BULLISH" } },
    scannerDiag: { results: { NIFTY: { direction: "CE", action: "BUY CALL", has_trade: true, score: 9, regime: "TRENDING" } } },
    globalScan: { globalScore: 30, regime: "RISK_ON", liveCount: 5 },
    optionChain: null,
  });
  assert.equal(unverified.liveOptionVerified, false);
  assert.equal(unverified.action.startsWith("BUY"), false);

  const nowIso = new Date().toISOString();
  const verified = computeSignalForSymbol("NIFTY", {
    marketSnap: { indices: [{ symbol: "NIFTY", last: 24000 }], macro: { indiaVix: 14, fiiDiiBias: "BULLISH" } },
    scannerDiag: { results: { NIFTY: { direction: "CE", action: "BUY CALL", has_trade: true, score: 9, regime: "TRENDING", strike: 24000, optionLtp: 120, bid: 119.5, ask: 120.5, volume: 250000, option_instrument_key: "NSE_FO|12345", expiry: "2026-12-31", fetchedAt: nowIso } } },
    globalScan: { globalScore: 35, regime: "RISK_ON", liveCount: 6 },
    optionChain: { spot: 24000, expiry: "2026-12-31", fetchedAt: nowIso, rows: [{ strike: 24000, ce_ltp: 120, ce_bid: 119.5, ce_ask: 120.5, ce_vol: 250000, ce_instrument_key: "NSE_FO|12345" }] },
    strategyConfig: { pairs: [{ symbol: "NIFTY", lotSize: 65 }], maxConsecLosses: 3, maxSpreadPct: 0.03, maxStopPct: 0.15 },
  });
  assert.equal(verified.liveOptionVerified, true);
  assert.equal(verified.entryLow != null && verified.stopLoss != null && verified.target1 != null, true);

  // 3. runAutonomousSignalWatch handles current signal schema cleanly without throwing
  const watch = await runAutonomousSignalWatch();
  assert.equal(watch.ok, true);
});

test("Live bottleneck fixes: IST today-only loss shield, auto peer-review lessons & multi-source search charter", async () => {
  const { computeSignalForSymbol } = await import("../src/workforce/global_signal_engine.js");
  const { autoVerifyPendingLessons, proposeEmployeeLesson, getWorkforceDb } = await import("../src/workforce/index.js");
  const { isAllowedResearchUrl } = await import("../src/workforce/mission_charter.js");
  const { searchTechnicalWeb } = await import("../src/automation_agents/agent_dialogue.js");

  // 1. Historical losses from prior days must NOT lock today's NIFTY BUY/WAIT shield
  const sigOldLosses = computeSignalForSymbol("NIFTY", {
    marketSnap: { indices: [{ symbol: "NIFTY", last: 25000 }], macro: { indiaVix: 14, fiiDiiBias: "BULLISH" } },
    scannerDiag: { results: { NIFTY: { direction: "CE", action: "BUY CALL", has_trade: false, score: 5, regime: "RANGE" } } },
    globalScan: { globalScore: 25, regime: "RISK_ON", liveCount: 5 },
    losses: [
      { symbol: "NIFTY", createdAt: "2025-01-01T05:00:00Z" },
      { symbol: "NIFTY", createdAt: "2025-01-02T05:00:00Z" },
      { symbol: "NIFTY", createdAt: "2025-01-03T05:00:00Z" },
    ],
    strategyConfig: { pairs: [{ symbol: "NIFTY", lotSize: 65 }], maxConsecLosses: 2 },
  });
  assert.equal(sigOldLosses.recentLossCount, 0);
  assert.equal(sigOldLosses.historicalLossCount, 3);
  assert.equal(sigOldLosses.lossLimitHit, false);

  // Two losses today MUST still trip the hard shield
  const todayIso = new Date().toISOString();
  const sigTodayLosses = computeSignalForSymbol("NIFTY", {
    marketSnap: { indices: [{ symbol: "NIFTY", last: 25000 }], macro: { indiaVix: 14, fiiDiiBias: "BULLISH" } },
    scannerDiag: { results: { NIFTY: { direction: "CE", action: "BUY CALL", has_trade: false, score: 5, regime: "RANGE" } } },
    globalScan: { globalScore: 25, regime: "RISK_ON", liveCount: 5 },
    losses: [
      { symbol: "NIFTY", createdAt: todayIso },
      { symbol: "NIFTY", createdAt: todayIso },
    ],
    strategyConfig: { pairs: [{ symbol: "NIFTY", lotSize: 65 }], maxConsecLosses: 2 },
  });
  assert.equal(sigTodayLosses.recentLossCount, 2);
  assert.equal(sigTodayLosses.lossLimitHit, true);

  // 2. Auto peer-review promotes PROPOSED lessons via independent reviewer (!= author)
  const db = getWorkforceDb();
  let testLessonId = null;
  try {
    const prop = proposeEmployeeLesson({
      roleId: "MARKET_ANALYST",
      category: "UNIT_TEST",
      lessonText: "Always verify live option premium spread and 5m candle close before entry.",
      evidenceRefs: ["TEST-REF-001"],
      sourceJobId: `UNIT-JOB-${Date.now()}`,
      confidence: 0.65,
    });
    assert.equal(prop.ok, true);
    testLessonId = prop.lesson.lessonId;
    const out = autoVerifyPendingLessons({ maxPerRun: 100 });
    assert.equal(out.ok, true);
    if (out.verifiedIds.includes(testLessonId) && db) {
      const row = db.prepare("SELECT status, peer_reviewer_role_id, role_id FROM wf_lessons WHERE lesson_id = ?").get(testLessonId);
      assert.equal(row.status, "VERIFIED");
      assert.notEqual(row.peer_reviewer_role_id, row.role_id);
    }
  } finally {
    if (db && testLessonId) {
      try { db.prepare("DELETE FROM wf_lessons WHERE lesson_id = ?").run(testLessonId); } catch {}
      try { db.prepare("DELETE FROM wf_memories WHERE evidence_id = ?").run(testLessonId); } catch {}
    }
  }

  // 3. New read-only public research domains allowlisted cleanly
  assert.equal(isAllowedResearchUrl("https://news.google.com/rss/search?q=NIFTY").trustedDomain, true);
  assert.equal(isAllowedResearchUrl("https://en.wikipedia.org/wiki/Implied_volatility").trustedDomain, true);
  assert.equal(isAllowedResearchUrl("https://api.github.com/search/repositories?q=threejs").trustedDomain, true);
  assert.equal(typeof searchTechnicalWeb, "function");
});

test("Autonomous verified core policy & CI-gated PR auto-merge guardrails", async () => {
  const { isImmutableSecurityPath } = await import("../src/agent_platform/policy_engine.js");
  const { createOrMergeVerifiedPr } = await import("../src/agent_platform/tools/git_release_tools.js");

  // Immutable security/auth/secret files remain permanently protected
  assert.equal(isImmutableSecurityPath("src/agent_platform/policy_engine.js"), true);
  assert.equal(isImmutableSecurityPath("src/workforce/mission_charter.js"), true);
  assert.equal(isImmutableSecurityPath("src/automation_agents/redactor.js"), true);
  assert.equal(isImmutableSecurityPath(".env"), true);

  // Verifiable application/trading/UI core files may land after worktree tests + independent review
  assert.equal(isImmutableSecurityPath("src/server.js"), false);
  assert.equal(isImmutableSecurityPath("src/trading/strategy.js"), false);
  assert.equal(isImmutableSecurityPath("client/src/App.jsx"), false);

  // CI-gated PR auto-merge enforces non-protected branch & verified status
  assert.equal(createOrMergeVerifiedPr({ branchName: "main", verified: true, dryRun: true }).blocked, true);
  assert.equal(createOrMergeVerifiedPr({ branchName: "agent/task-9999", verified: false, dryRun: true }).blocked, true);
  const okDry = createOrMergeVerifiedPr({ branchName: "agent/task-9999", verified: true, enableAutoMerge: true, dryRun: true });
  assert.equal(okDry.ok, true);
  assert.equal(okDry.status, "DRY_RUN_AUTO_MERGE");
});

test("Zero-click Autopilot self-healing: archives stale FAILED tasks & treats active queue as running", async () => {
  const {
    createEngineeringTask,
    getEngineeringTask,
    listResumableEngineeringTasks,
    updateEngineeringTask,
  } = await import("../src/agent_platform/runtime/task_manager.js");
  const {
    getWorkflowContinuationSnapshot,
    resumeAllRemainingWorkflows,
  } = await import("../src/workforce/chief_orchestrator.js");

  const tasksDir = path.resolve(process.cwd(), "data", "automation", "engineering_tasks");
  const indexFile = path.join(tasksDir, "tasks_index.json");
  const prevIndexRaw = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, "utf8") : null;

  const tmpTask = createEngineeringTask({
    userRequest: "Synthetic stale failed task for zero-click archive test",
    classified: { intent: "BUG_FIX" },
    plan: { steps: [{ id: "S1", name: "Analyze", owner: "LEAD_ENGINEER" }] },
  });
  const tmpTaskFile = path.join(tasksDir, `${tmpTask.taskId}.json`);
  const queuedJob = enqueueWorkforceJob({
    workflow: "ZERO_CLICK_QUEUE_TEST",
    roleId: "DATA_ENGINEER",
    title: "Normal active queued background job",
  });

  try {
    // Backdate as a stale FAILED task with 0 edits and 1 remaining step
    const staleIso = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
    updateEngineeringTask(tmpTask.taskId, {
      status: TASK_STATES.FAILED,
      edits: [],
      error: "simulated stale failure",
      updatedAt: staleIso,
      createdAt: staleIso,
    });
    // updateEngineeringTask overwrites updatedAt; write stale timestamp directly in-memory + disk
    const loaded = getEngineeringTask(tmpTask.taskId);
    loaded.updatedAt = staleIso;
    loaded.createdAt = staleIso;

    assert.ok(
      listResumableEngineeringTasks(60).some((t) => t.taskId === tmpTask.taskId),
      "Freshly failed task (<2 retries) should be visible before auto-archive sweep"
    );

    const out = await resumeAllRemainingWorkflows({
      includeJobs: false,
      autoApprovePending: false,
      unpauseGlobal: true,
    });
    assert.equal(out.ok, true);
    assert.ok(out.archivedTasks.includes(tmpTask.taskId), "Stale FAILED task with 0 edits must auto-archive");
    assert.equal(getEngineeringTask(tmpTask.taskId).status, "CANCELLED");
    assert.equal(getEngineeringTask(tmpTask.taskId).stopReason, "AUTO_ARCHIVED_EXHAUSTED");
    assert.equal(
      listResumableEngineeringTasks(60).some((t) => t.taskId === tmpTask.taskId),
      false,
      "Archived stale FAILED task must no longer appear as resumable"
    );

    // When workforce is running and NO paused/resumable tasks remain, active queued jobs MUST NOT flag hasPendingWork
    const cont = getWorkflowContinuationSnapshot();
    if (cont.pendingCount === 0) {
      assert.equal(cont.hasPendingWork, false);
    }
  } finally {
    cancelWorkforceJob(queuedJob.jobId);
    const liveTask = getEngineeringTask(tmpTask.taskId);
    if (liveTask) {
      updateEngineeringTask(tmpTask.taskId, { status: TASK_STATES.CANCELLED, cancelled: true });
    }
    try { fs.rmSync(tmpTaskFile, { force: true }); } catch { /* ignore */ }
    if (prevIndexRaw !== null) {
      try { fs.writeFileSync(indexFile, prevIndexRaw, "utf8"); } catch { /* ignore */ }
    }
  }
});

test("Autonomous code-mutation classification, proactive upgrade lane & Lv.1-12 studio progression", async () => {
  const {
    dispatchProactiveUpgradeTask,
    getOfficeStudioState,
    getWorkforceDb,
    runAutopilotTick,
    runOfficeStudioUpgradeCycle,
    updateOfficeStudioConfig,
  } = await import("../src/workforce/index.js");

  // 1. Concrete code-change instructions must classify as mutatesCode=true (not read-only BUG_DIAGNOSIS)
  assert.equal(
    classifyEngineeringIntent("In automation_agents/agent_dialogue.js, wrap the search call in a conditional block").mutatesCode,
    true
  );
  assert.equal(
    classifyEngineeringIntent("Check status of file", { forceMutate: true }).mutatesCode,
    true
  );
  assert.equal(
    classifyEngineeringIntent("Upgrade the 3D AI office visual polish").mutatesCode,
    true
  );

  // 2. Proactive upgrade dispatcher respects Mission Charter & offline dryRun mode
  const dry = dispatchProactiveUpgradeTask({ cursor: 0, offline: true });
  assert.equal(dry.ok, true);
  if (!dry.skipped) {
    assert.equal(dry.dryRun, true);
    assert.equal(dry.roleId, "FRONTEND_DEVELOPER");
  }

  // 3. Autopilot PROACTIVE_CODE_UPGRADE lane runs cleanly and preserves DB state
  const db = getWorkforceDb();
  const prevStudio = getOfficeStudioState();
  const prevAutoRow = db ? db.prepare("SELECT value FROM wf_meta WHERE key = 'autopilot_state'").get() : null;
  try {
    const tick = await runAutopilotTick({
      forceLane: "PROACTIVE_CODE_UPGRADE",
      offline: true,
      callbacks: { dispatchProactiveUpgrade: dispatchProactiveUpgradeTask },
    });
    assert.equal(tick.ok, true);

    // 4. Studio progression advances monotonically past Lv.8 up to Lv.12 (never resets down to 3!)
    updateOfficeStudioConfig({ upgradeLevel: 8 });
    const up9 = runOfficeStudioUpgradeCycle({ actorRoleId: "FRONTEND_DEVELOPER", note: "Lv9 test", cycleTheme: false });
    assert.equal(up9.ok, true);
    assert.equal(up9.state.upgradeLevel, 9);
    assert.ok(up9.state.iterationCount >= 1);

    updateOfficeStudioConfig({ upgradeLevel: 12 });
    const up12 = runOfficeStudioUpgradeCycle({ actorRoleId: "FRONTEND_DEVELOPER", note: "Lv12 test", cycleTheme: false });
    assert.equal(up12.ok, true);
    assert.equal(up12.state.upgradeLevel, 12);
    assert.ok(getOfficeStudioState().nextUpgradePreview.length > 5);
  } finally {
    if (db) {
      try { db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES ('office_studio_state', ?)").run(JSON.stringify(prevStudio)); } catch { /* ignore */ }
      if (prevAutoRow?.value) {
        try { db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES ('autopilot_state', ?)").run(prevAutoRow.value); } catch { /* ignore */ }
      } else {
        try { db.prepare("DELETE FROM wf_meta WHERE key = 'autopilot_state'").run(); } catch { /* ignore */ }
      }
    }
    const studioFallback = path.resolve(process.cwd(), "data", "shards", "office_studio_state.json");
    try { fs.writeFileSync(studioFallback, JSON.stringify(prevStudio, null, 2), "utf8"); } catch { /* ignore */ }
  }

  // 5. Path normalization blocks rogue top-level backend folders & create roots are allowlisted
  const { normalizeDashboardRelPath } = await import("../src/agent_platform/policy_engine.js");
  const { applyEditsInWorktree } = await import("../src/agent_platform/tools/patch_tools.js");
  const { markPatchRoutedToWorktree, pruneStalePendingPatches } = await import("../src/automation_agents/self_patcher.js");
  assert.equal(normalizeDashboardRelPath("core/ai_router.js"), "src/core/ai_router.js");
  assert.equal(classifyPathRisk("core/ai_router.js").riskLevel, "CRITICAL");
  assert.equal(
    applyEditsInWorktree([{ op: "create", targetFile: "rogue_root/bad.js", content: "export const x = 1;" }], process.cwd()).ok,
    false
  );
  assert.equal(typeof markPatchRoutedToWorktree, "function");
  assert.equal(pruneStalePendingPatches().ok, true);
});

test("Regression: case-insensitive & traversal immutable security paths + deletedFiles syntax check", async () => {
  const { isImmutableSecurityPath } = await import("../src/agent_platform/policy_engine.js");
  const { runAllowlistedSyntaxCheck } = await import("../src/agent_platform/tools/testing_tools.js");

  assert.equal(isImmutableSecurityPath("./SRC/agent_platform/Policy_Engine.js"), true);
  assert.equal(isImmutableSecurityPath("./.git/config"), true);
  assert.equal(isImmutableSecurityPath(".github/workflows/ci.yml"), true);

  const delOk = runAllowlistedSyntaxCheck(["src/does_not_exist_deleted_ok.js"], process.cwd(), {
    deletedFiles: ["src/does_not_exist_deleted_ok.js"],
  });
  assert.equal(delOk.ok, true);
});
