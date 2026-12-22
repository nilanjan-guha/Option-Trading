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
  buildDynamicExecutionPlan,
  callMcpTool,
  classifyEngineeringIntent,
  classifyPathRisk,
  enterPaperTrading,
  getFileDependencies,
  getLatestMlReport,
  getOperatorToken,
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
  checkAndConsumeRoleBudget,
  checkRolePermission,
  dispatchMarketIntelligenceWorkflow,
  dispatchStrategyDiscoveryWorkflow,
  enqueueWorkforceJob,
  evaluateRiskOfficerVeto,
  getCurrentMarketSessionPlan,
  getRegisteredAgentsSnapshot,
  getWorkforceJob,
  getWorkforceStorageMode,
  OFFICE_ROOMS,
  recoverInterruptedWorkforceJobs,
  retrieveWorkforceMemories,
  runOneWorkforceJob,
  saveWorkforceMemory,
  shouldRunHeavyStrategyCycle,
  WORKFORCE_ROLES,
} from "../src/workforce/index.js";
import { sanitizePlaybookForLlmResearch } from "../src/ai_research_agent.js";
import { getAiRouterConfigSummary, getAiRouterQueueMetrics } from "../src/ai_router.js";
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
  assert.ok(deps.imports.includes("src/strategy.js"));

  assert.equal(readRepoFile(".env").ok, false);
  assert.equal(readRepoFile("src/strategy.js", { startLine: 1, endLine: 20 }).ok, true);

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
  process.env.GEMINI_API_KEYS = "test-gem-key-a,test-gem-key-b";
  process.env.CEREBRAS_API_KEY = "test-cerebras-key";
  try {
    const routerCfg = getAiRouterConfigSummary();
    assert.ok(routerCfg.some((p) => p.name === "ollama-local" && p.isLocalZeroLimit));
    assert.ok(routerCfg.some((p) => p.name === "cerebras-direct"));
    assert.ok(routerCfg.filter((p) => p.name === "gemini-direct" || p.name.startsWith("gemini-key-")).length >= 2);
  } finally {
    if (prevMulti === undefined) delete process.env.GEMINI_API_KEYS; else process.env.GEMINI_API_KEYS = prevMulti;
    if (prevCer === undefined) delete process.env.CEREBRAS_API_KEY; else process.env.CEREBRAS_API_KEY = prevCer;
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
    const blockedApprove = approveAndLandEngineeringTask(task.taskId, { operatorToken: null });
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
  assert.equal(getRegisteredAgentsSnapshot().length, 20);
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
  process.env.FREE_ONLY_LOCAL = "true";
  try {
    const freeCfg = getAiRouterConfigSummary();
    assert.ok(freeCfg.some((p) => p.name === "ollama-local"));
    assert.equal(freeCfg.some((p) => p.name === "gemini-direct"), false);
    assert.equal(getAiRouterQueueMetrics().freeOnlyLocal, true);
    assert.ok(getAiRouterQueueMetrics().maxConcurrent >= 1);
  } finally {
    if (prevFreeOnly === undefined) delete process.env.FREE_ONLY_LOCAL; else process.env.FREE_ONLY_LOCAL = prevFreeOnly;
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
