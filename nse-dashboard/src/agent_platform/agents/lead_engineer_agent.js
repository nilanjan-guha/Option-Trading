/**
 * Agent A — Lead Engineer (Whole-Repo + Market Brain + MCP + Official Docs Investigation)
 * (agent_platform/agents/lead_engineer_agent.js)
 *
 * Strictly read-only: NEVER edits code or mutates trading state directly.
 * Connects to repository search, import dependency graphs, Git base-commit checks,
 * live Market & Strategy Learning MCP context tools, and official documentation search.
 */

import { chatJsonWithFreeLLM, isLlmInCooldown } from "../../core/ai_router.js";
import { getRagTrackerSnapshot } from "../../automation_agents/rag_issue_agent.js";
import { getSentinelSnapshot } from "../../automation_agents/runtime_sentinel.js";
import { sanitizeUntrustedContent } from "../policy_engine.js";
import { buildImplementationContract } from "../planner/task_contracts.js";
import { grepRepository, searchWholeRepository } from "../repository/code_search.js";
import { getFileDependencies } from "../repository/dependency_mapper.js";
import { readRepoFile } from "../repository/file_reader.js";
import { getGitContext } from "../repository/git_manager.js";
import { buildWholeProjectIndex } from "../repository/project_indexer.js";
import { hybridRagSearch } from "../repository/vector_rag_store.js";
import {
  getBacktestEvidence,
  getDataSourceHealth,
  getLearningState,
  getMarketSnapshot,
  getOrderFlowSnapshot,
  getScannerDiagnostics,
  getStrategyLeaderboard,
  getTradeOutcomeMemory,
  getVaultCoverage,
} from "../tools/market_context_tools.js";
import { getGsdCompactContext } from "../skills/gsd_state_manager.js";
import { matchSkillsForTask } from "../skills/skill_registry.js";
import { searchExternalDocumentation } from "../tools/research_tools.js";

function gatherTradingIntelligenceContext(classified, emit) {
  const subs = new Set(classified?.subsystems || []);
  const needTrading =
    subs.has("scanner") ||
    subs.has("strategy") ||
    subs.has("orderflow") ||
    subs.has("gap") ||
    /\b(market|nifty|banknifty|sensex|trade|pnl|win|loss|learn|learner|vault|playbook|holdout|setup)\b/i.test(classified?.normalizedRequest || "");

  if (!needTrading) return null;

  emit({ agentId: "LEAD_ENGINEER", event: "MARKET_CONTEXT", message: "Inspecting live market snapshot, scanner diagnostics, order flow, leaderboard & learner evidence..." });
  return {
    market: getMarketSnapshot(),
    sourceHealth: getDataSourceHealth(),
    scanner: getScannerDiagnostics(),
    orderFlow: getOrderFlowSnapshot(),
    learning: getLearningState(),
    leaderboard: getStrategyLeaderboard(),
    backtestEvidence: getBacktestEvidence({ limit: 6 }),
    tradeOutcomes: getTradeOutcomeMemory({ limit: 8 }),
    vaultCoverage: getVaultCoverage(),
  };
}

export function gatherEngineeringEvidence({ taskId, classified, emitEvent = null }) {
  const emit = (ev) => { if (typeof emitEvent === "function") emitEvent(ev); };

  emit({ agentId: "LEAD_ENGINEER", event: "GIT_INSPECT", message: "Inspecting Git branch, HEAD commit, and working tree..." });
  const git = getGitContext();
  const repoIdx = buildWholeProjectIndex();

  const wantFrontend = classified.subsystems.includes("ui") || classified.intent === "FEATURE_ADD";
  const kinds = wantFrontend ? ["FRONTEND", "BACKEND", "STYLE", "TEST", "CONFIG", "SUBMODULE"] : null;

  emit({ agentId: "LEAD_ENGINEER", event: "REPO_SEARCH", message: `Searching ${repoIdx.files.length} indexed files via Hybrid Vector+BM25 RAG (${repoIdx.chunks.length} chunks)...` });
  const hits = searchWholeRepository(classified.searchQuery || classified.normalizedRequest, { topK: 8, kinds });
  const hybridKnowledge = hybridRagSearch(classified.searchQuery || classified.normalizedRequest, {
    namespace: null,
    kinds: ["VERIFIED_LESSON", "STRATEGY_INSIGHT", "WEB_RESEARCH", "KNOWLEDGE", "ENGINEERING_PATTERN"],
    topK: 6,
    autoSyncCode: false,
  });
  const grepHits = grepRepository(classified.subsystems[0] !== "general" ? classified.subsystems[0] : "", { maxMatches: 10 });

  const uniqueFiles = [];
  for (const h of hits) {
    if (!uniqueFiles.includes(h.relPath)) uniqueFiles.push(h.relPath);
    if (uniqueFiles.length >= 6) break;
  }

  const fileSlices = [];
  const deps = [];
  for (const rel of uniqueFiles) {
    const firstHit = hits.find((h) => h.relPath === rel);
    const startLine = Math.max(1, (firstHit?.startLine || 1) - 10);
    const slice = readRepoFile(rel, { startLine, endLine: startLine + 120 });
    if (slice.ok) {
      fileSlices.push(slice);
      deps.push(getFileDependencies(rel));
      emit({ agentId: "LEAD_ENGINEER", event: "FILE_READ", file: rel, message: `Read ${rel}:${slice.startLine}-${slice.endLine} [${slice.riskLevel}]` });
    }
  }

  const marketContext = gatherTradingIntelligenceContext(classified, emit);

  const sent = getSentinelSnapshot(25);
  const rag = getRagTrackerSnapshot();
  const runtimeErrors = (sent.recentEvents || [])
    .filter((e) => !e.ok || e.status === "WARN" || e.status === "STUCK")
    .slice(0, 6)
    .map((e) => `[${e.tsIst}] ${e.source} ${e.status}: ${sanitizeUntrustedContent(e.message, e.source)}`);

  emit({ agentId: "LEAD_ENGINEER", event: "LOGS_INSPECTED", message: `Checked ${runtimeErrors.length} warnings/errors, ${rag.openCount} open RAG issues${marketContext ? " + market/learner evidence" : ""}.` });

  return {
    taskId,
    git,
    indexStats: { files: repoIdx.files.length, chunks: repoIdx.chunks.length, gitHead: repoIdx.gitHead },
    searchHits: hits,
    hybridKnowledgeHits: hybridKnowledge?.hits || [],
    grepHits,
    fileSlices,
    dependencies: deps,
    marketContext,
    runtimeErrors,
    openIssues: (rag.openIssues || []).slice(0, 5),
    solvedKb: (rag.fixedIssues || []).slice(0, 3),
  };
}

export async function runLeadEngineerAnalysis({ taskId, userRequest, classified, evidenceBundle, testReport = null, offline = false, emitEvent = null }) {
  const emit = (ev) => { if (typeof emitEvent === "function") emitEvent(ev); };

  const fallbackFiles = (evidenceBundle?.fileSlices || []).map((f) => f.relPath).slice(0, 4);
  const topEvidenceLines = [
    ...(evidenceBundle?.searchHits || []).slice(0, 4).map((h) => `${h.relPath}:${h.startLine}-${h.endLine} (score ${h.score})`),
    ...(evidenceBundle?.runtimeErrors || []).slice(0, 3),
  ];

  // Search official external specs when request involves external APIs/frameworks and online
  let docResearch = null;
  if (!offline && /\b(upstox|nse|groww|react|three|fiber|mcp|node|zod|api|error|429|sdk)\b/i.test(userRequest)) {
    emit({ agentId: "LEAD_ENGINEER", event: "DOCS_RESEARCH", message: "Checking official external documentation & API specs..." });
    docResearch = await searchExternalDocumentation({ query: `${userRequest.slice(0, 120)} official documentation`, maxResults: 3 }).catch(() => null);
    if (docResearch?.citations?.length) {
      topEvidenceLines.push(...docResearch.citations.slice(0, 2).map((c) => `[${c.authority}] ${c.title} (${c.url})`));
    }
  }

  let aiPlan = null;
  if (!offline && !isLlmInCooldown()) {
    const res = await chatJsonWithFreeLLM({
      purpose: "lead-engineer-plan",
      tier: "deep",
      maxTokens: 780,
      temperature: 0.15,
      systemPrompt: [
        "You are Agent A — Lead Engineer in an algorithmic trading & React dashboard ecosystem.",
        "Analyze ONLY the real repository slices, dependencies, git state, live market/learning context, external official doc citations, and runtime logs provided.",
        "Respond in crisp Hinglish/English engineering style.",
        "Distinguish OFFICIAL_SPEC citations from UNOFFICIAL_EXAMPLE when referencing external docs.",
        "NEVER invent file paths not present in fileSlices or searchHits.",
        "Return ONLY JSON:",
        '{ "summary": "2-sentence explanation", "rootCause": "exact file:line or strategy/data cause", "affectedFiles": ["relative/path.js"], "requestedChanges": ["concrete change step 1"], "acceptanceChecks": ["check 1"] }',
      ].join("\n"),
      userPrompt: JSON.stringify({
        userRequest,
        intent: classified.intent,
        git: evidenceBundle?.git,
        fileSlices: (evidenceBundle?.fileSlices || []).map((s) => ({ relPath: s.relPath, risk: s.riskLevel, range: `${s.startLine}-${s.endLine}`, content: s.content.slice(0, 1200) })),
        dependencies: evidenceBundle?.dependencies,
        marketContext: evidenceBundle?.marketContext,
        activeSkills: matchSkillsForTask({ query: userRequest, roleId: "SOFTWARE_ARCHITECT", topK: 2 }).map((s) => ({ name: s.name, guide: s.promptExcerpt })),
        gsdContext: getGsdCompactContext(480),
        docCitations: docResearch?.citations,
        runtimeErrors: evidenceBundle?.runtimeErrors,
        openIssues: (evidenceBundle?.openIssues || []).map((i) => ({ source: i.source, message: i.message, rootCause: i.rootCause })),
        testFailureOutput: testReport && !testReport.ok ? testReport.output?.slice(0, 1200) : undefined,
      }),
    }).catch(() => null);

    if (res?.ok && res.data) aiPlan = { ...res.data, provider: `${res.provider}/${res.model}` };
  }

  const indexedPaths = new Set((buildWholeProjectIndex().files || []).map((f) => f.relPath));
  const candidateFiles = Array.isArray(aiPlan?.affectedFiles)
    ? aiPlan.affectedFiles.map((f) => String(f || "").replace(/^nse-dashboard\//, "")).filter((f) => indexedPaths.has(f))
    : [];
  const chosenFiles = candidateFiles.length ? candidateFiles : fallbackFiles;

  const contract = buildImplementationContract({
    taskId,
    intent: classified.intent,
    userRequest,
    summary: aiPlan?.summary ||
      `Inspected ${evidenceBundle?.fileSlices?.length || 0} files (${chosenFiles.join(", ") || "repo"})${evidenceBundle?.marketContext ? " + market/learner metrics" : ""} and ${evidenceBundle?.runtimeErrors?.length || 0} runtime events.`,
    rootCause: aiPlan?.rootCause ||
      (evidenceBundle?.openIssues?.[0]
        ? `${evidenceBundle.openIssues[0].source}: ${evidenceBundle.openIssues[0].message}`
        : `Relevant paths located at ${topEvidenceLines.slice(0, 2).join("; ")}`),
    evidence: topEvidenceLines,
    affectedFiles: chosenFiles,
    requestedChanges: Array.isArray(aiPlan?.requestedChanges) && aiPlan.requestedChanges.length
      ? aiPlan.requestedChanges
      : [`Verify and update ${chosenFiles[0] || "target module"} cleanly within risk policy.`],
    acceptanceChecks: Array.isArray(aiPlan?.acceptanceChecks) && aiPlan.acceptanceChecks.length
      ? aiPlan.acceptanceChecks
      : ["syntax & JSX checks", "npm test", "npm run audit"],
  });

  emit({
    agentId: "LEAD_ENGINEER",
    event: "PLAN_READY",
    file: chosenFiles[0] || null,
    message: `Contract ${contract.problemId} ready [${contract.riskLevel}] across ${contract.affectedFiles.length} file(s).`,
  });

  return {
    contract,
    provider: aiPlan?.provider || "deterministic-repo-inspector",
    docResearch,
    evidenceSummary: topEvidenceLines,
  };
}
