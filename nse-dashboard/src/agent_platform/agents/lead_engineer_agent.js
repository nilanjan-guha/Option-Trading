/**
 * Agent A — Lead Engineer (Analyze, Inspect Whole Repo, Plan & Delegate)
 * (agent_platform/agents/lead_engineer_agent.js)
 *
 * Strictly read-only: NEVER modifies production or working-tree code directly.
 * Inspects Git state, whole-repository index (backend/frontend/tests/configs), dependencies,
 * and live Sentinel/RAG runtime telemetry to build a verified handoff contract for Agent B.
 */

import { chatJsonWithFreeLLM, isLlmInCooldown } from "../../ai_router.js";
import { getRagTrackerSnapshot } from "../../automation_agents/rag_issue_agent.js";
import { getSentinelSnapshot } from "../../automation_agents/runtime_sentinel.js";
import { grepRepository, searchWholeRepository } from "../repository/code_search.js";
import { getFileDependencies } from "../repository/dependency_mapper.js";
import { readRepoFile } from "../repository/file_reader.js";
import { getGitContext } from "../repository/git_manager.js";
import { buildWholeProjectIndex } from "../repository/project_indexer.js";
import { sanitizeUntrustedContent } from "../policy_engine.js";
import { buildImplementationContract } from "../planner/task_contracts.js";

export function gatherEngineeringEvidence({ taskId, classified, emitEvent = null }) {
  const emit = (ev) => { if (typeof emitEvent === "function") emitEvent(ev); };

  emit({ agentId: "LEAD_ENGINEER", event: "GIT_INSPECT", message: "Inspecting Git branch, HEAD commit, and working tree..." });
  const git = getGitContext();
  const repoIdx = buildWholeProjectIndex();

  const wantFrontend = classified.subsystems.includes("ui") || classified.intent === "FEATURE_ADD";
  const kinds = wantFrontend ? ["FRONTEND", "BACKEND", "STYLE", "TEST", "CONFIG"] : null;

  emit({ agentId: "LEAD_ENGINEER", event: "REPO_SEARCH", message: `Searching ${repoIdx.files.length} indexed files (${repoIdx.chunkCount} chunks)...` });
  const hits = searchWholeRepository(classified.searchQuery || classified.normalizedRequest, { topK: 6, kinds });
  const grepHits = grepRepository(classified.subsystems[0] !== "general" ? classified.subsystems[0] : "", { maxMatches: 8 });

  const uniqueFiles = [];
  for (const h of hits) {
    if (!uniqueFiles.includes(h.relPath)) uniqueFiles.push(h.relPath);
    if (uniqueFiles.length >= 4) break;
  }

  const fileSlices = [];
  const deps = [];
  for (const rel of uniqueFiles) {
    const firstHit = hits.find((h) => h.relPath === rel);
    const startLine = Math.max(1, (firstHit?.startLine || 1) - 5);
    const slice = readRepoFile(rel, { startLine, endLine: startLine + 75 });
    if (slice.ok) {
      fileSlices.push(slice);
      deps.push(getFileDependencies(rel));
      emit({ agentId: "LEAD_ENGINEER", event: "FILE_READ", file: rel, message: `Read ${rel}:${slice.startLine}-${slice.endLine} [${slice.riskLevel}]` });
    }
  }

  const sent = getSentinelSnapshot(25);
  const rag = getRagTrackerSnapshot();
  const runtimeErrors = (sent.recentEvents || [])
    .filter((e) => !e.ok || e.status === "WARN" || e.status === "STUCK")
    .slice(0, 6)
    .map((e) => `[${e.tsIst}] ${e.source} ${e.status}: ${sanitizeUntrustedContent(e.message, e.source)}`);

  emit({ agentId: "LEAD_ENGINEER", event: "LOGS_INSPECTED", message: `Checked ${runtimeErrors.length} warnings/errors, ${rag.openCount} open RAG issues.` });

  return {
    taskId,
    git,
    indexStats: { files: repoIdx.files.length, chunks: repoIdx.chunks.length, gitHead: repoIdx.gitHead },
    searchHits: hits,
    grepHits,
    fileSlices,
    dependencies: deps,
    runtimeErrors,
    openIssues: (rag.openIssues || []).slice(0, 5),
    solvedKb: (rag.fixedIssues || []).slice(0, 3),
  };
}

export async function runLeadEngineerAnalysis({ taskId, userRequest, classified, evidenceBundle, testReport = null, offline = false, emitEvent = null }) {
  const emit = (ev) => { if (typeof emitEvent === "function") emitEvent(ev); };

  const fallbackFiles = (evidenceBundle?.fileSlices || []).map((f) => f.relPath).slice(0, 3);
  const topEvidenceLines = [
    ...(evidenceBundle?.searchHits || []).slice(0, 4).map((h) => `${h.relPath}:${h.startLine}-${h.endLine} (score ${h.score})`),
    ...(evidenceBundle?.runtimeErrors || []).slice(0, 3),
  ];

  let aiPlan = null;
  if (!offline && !isLlmInCooldown()) {
    const res = await chatJsonWithFreeLLM({
      purpose: "lead-engineer-plan",
      tier: "deep",
      maxTokens: 700,
      temperature: 0.15,
      systemPrompt: [
        "You are Agent A — Lead Engineer in an algorithmic trading & React dashboard codebase.",
        "Analyze ONLY the real repository snippets, dependencies, git status, and runtime logs provided below.",
        "Respond in natural Hinglish/English engineering style.",
        "NEVER invent file paths not listed in fileSlices or searchHits.",
        "Return ONLY JSON:",
        '{ "summary": "2-sentence explanation for user", "rootCause": "exact file:line cause or architectural observation", "affectedFiles": ["relative/path.js"], "requestedChanges": ["concrete change step 1", "step 2"], "acceptanceChecks": ["check 1"] }',
      ].join("\n"),
      userPrompt: JSON.stringify({
        userRequest,
        intent: classified.intent,
        git: evidenceBundle?.git,
        fileSlices: (evidenceBundle?.fileSlices || []).map((s) => ({ relPath: s.relPath, risk: s.riskLevel, range: `${s.startLine}-${s.endLine}`, content: s.content.slice(0, 1400) })),
        dependencies: evidenceBundle?.dependencies,
        runtimeErrors: evidenceBundle?.runtimeErrors,
        openIssues: (evidenceBundle?.openIssues || []).map((i) => ({ source: i.source, message: i.message, rootCause: i.rootCause })),
        testFailureOutput: testReport && !testReport.ok ? testReport.output?.slice(0, 1200) : undefined,
      }),
    }).catch(() => null);

    if (res?.ok && res.data) aiPlan = { ...res.data, provider: `${res.provider}/${res.model}` };
  }

  // Deterministic grounded contract (strictly verified against real indexed files)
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
      `Inspected ${evidenceBundle?.fileSlices?.length || 0} files across repo (${chosenFiles.join(", ") || "index"}) and checked ${evidenceBundle?.runtimeErrors?.length || 0} runtime events.`,
    rootCause: aiPlan?.rootCause ||
      (evidenceBundle?.openIssues?.[0]
        ? `${evidenceBundle.openIssues[0].source}: ${evidenceBundle.openIssues[0].message}`
        : `Relevant code paths located at ${topEvidenceLines.slice(0, 2).join("; ")}`),
    evidence: topEvidenceLines,
    affectedFiles: chosenFiles,
    requestedChanges: Array.isArray(aiPlan?.requestedChanges) && aiPlan.requestedChanges.length
      ? aiPlan.requestedChanges
      : [`Verify and update ${chosenFiles[0] || "target module"} without altering protected risk/SL behavior.`],
    acceptanceChecks: Array.isArray(aiPlan?.acceptanceChecks) && aiPlan.acceptanceChecks.length
      ? aiPlan.acceptanceChecks
      : ["node --check target files", "npm test", "npm run audit"],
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
    evidenceSummary: topEvidenceLines,
  };
}
