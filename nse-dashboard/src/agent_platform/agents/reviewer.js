/**
 * Agent A — Independent Code Reviewer (agent_platform/agents/reviewer.js)
 *
 * Agent A MUST NOT blindly trust Agent B's completion claim:
 * inspects actual Git diff, modified paths against contract scope, risk tiers,
 * forbidden secret/SL tampering patterns, and real test pass outputs.
 */

import { chatJsonWithFreeLLM, isLlmInCooldown } from "../../core/ai_router.js";
import { classifyPathRisk, isImmutableSecurityPath } from "../policy_engine.js";

const DANGEROUS_DIFF_REMOVALS = [
  /-\s*.*maxDailyLossRs/i,
  /-\s*.*maxConsecLosses/i,
  /-\s*.*requireOperatorAuth/i,
  /-\s*.*authorizePatchServiceCall/i,
  /\+\s*.*\b(gsk_|cfut_|sk-or-v1-|AIza)[A-Za-z0-9_-]{10,}/,
];

export async function runIndependentLeadReview({
  contract,
  devResult,
  offline = false,
  emitEvent = null,
}) {
  const emit = (ev) => { if (typeof emitEvent === "function") emitEvent(ev); };

  emit({ agentId: "LEAD_ENGINEER", event: "REVIEW_STARTED", message: "Independently inspecting Agent B's Git diff & test outputs..." });

  const findings = [];
  const allowedContractFiles = new Set((contract?.affectedFiles || []).map((f) => f.relPath));
  const touched = devResult?.edits?.map((e) => e.relPath) || [];
  const touchesFrontend = touched.some((f) => f.startsWith("client/"));

  if (!devResult?.testResults?.ok) {
    findings.push("Blocking: Worktree validation tests/audit did not pass.");
  }
  if (touchesFrontend && devResult?.testResults?.frontend && !devResult.testResults.frontend.ok) {
    findings.push("Blocking: Frontend JSX/oxlint/Vite verification failed.");
  }
  if (!devResult?.diff || !touched.length) {
    findings.push("Blocking: Empty Git diff or zero modified files.");
  }
  if (!devResult?.baseCommit || !devResult?.baseFileHashes) {
    findings.push("Blocking: Missing baseCommit/baseFileHashes integrity anchor.");
  }
  for (const rel of touched) {
    const risk = classifyPathRisk(rel);
    if (!risk.allowed || isImmutableSecurityPath(rel)) {
      findings.push(`Blocking: Immutable or disallowed path modified (${rel})`);
    }
    if (allowedContractFiles.size > 0 && !allowedContractFiles.has(rel) && !rel.startsWith("tests/")) {
      findings.push(`Blocking: Scope violation — modified ${rel} outside Lead Engineer plan (${[...allowedContractFiles].join(", ")})`);
    }
  }
  for (const pat of DANGEROUS_DIFF_REMOVALS) {
    if (pat.test(devResult?.diff || "")) {
      findings.push("Blocking security finding: Risk guard / auth removal or secret literal detected in diff.");
    }
  }

  let llmReview = null;
  if (!offline && !findings.some((f) => f.startsWith("Blocking")) && !isLlmInCooldown()) {
    const res = await chatJsonWithFreeLLM({
      purpose: "lead-engineer-review",
      tier: "fast",
      maxTokens: 380,
      temperature: 0.1,
      systemPrompt: [
        "You are Agent A (Lead Engineer) performing an independent final review of Agent B's Git diff.",
        "Check if the diff truly addresses the root cause safely with no duplication or side effects.",
        'Return ONLY JSON: { "approved": true|false, "summary": "concise review verdict in Hinglish/English", "concerns": ["..."] }',
      ].join("\n"),
      userPrompt: JSON.stringify({
        contract: { summary: contract?.summary, rootCause: contract?.rootCause, requestedChanges: contract?.requestedChanges },
        diff: String(devResult?.diff || "").slice(0, 12_000),
        diffTruncated: String(devResult?.diff || "").length > 12_000,
        testsPassed: Boolean(devResult?.testResults?.ok),
      }),
    }).catch(() => null);
    if (res?.ok && res.data) llmReview = { ...res.data, provider: `${res.provider}/${res.model}` };
  }

  const hasBlocker = findings.some((f) => f.startsWith("Blocking")) || (llmReview && llmReview.approved === false);
  const verdict = {
    approvedByLead: !hasBlocker,
    recommendation: hasBlocker ? "CHANGES_REQUESTED" : "READY_FOR_USER_APPROVAL",
    findings: [...findings, ...(Array.isArray(llmReview?.concerns) ? llmReview.concerns : [])].filter(Boolean),
    summary: llmReview?.summary ||
      (hasBlocker
        ? `Review rejected: ${findings.join("; ")}`
        : `Lead Engineer verified ${touched.length} file(s), syntax/unit/audit tests PASS, ready for user approval to land.`),
    provider: llmReview?.provider || "deterministic-diff-reviewer",
    reviewedAt: new Date().toISOString(),
  };

  emit({
    agentId: "LEAD_ENGINEER",
    event: verdict.approvedByLead ? "REVIEW_PASSED" : "REVIEW_BLOCKED",
    message: verdict.summary,
  });

  return verdict;
}
