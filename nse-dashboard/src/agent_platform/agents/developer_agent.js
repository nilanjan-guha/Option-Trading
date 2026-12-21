/**
 * Agent B — Senior Developer (Isolated Worktree Implementation, Testing & Diff Generation)
 * (agent_platform/agents/developer_agent.js)
 *
 * Receives Agent A's ImplementationContract, sets up an isolated Git worktree (`agent/<taskId>`),
 * reads exact target slices inside the worktree, produces multi-file edits, executes allowlisted
 * validation tests, retries once on failure, and returns real Git diffs for independent review.
 */

import { chatJsonWithFreeLLM, isLlmInCooldown } from "../../ai_router.js";
import { readRepoFile } from "../repository/file_reader.js";
import { createIsolatedWorktree, getWorktreeStatusAndDiff } from "../repository/git_manager.js";
import { applyEditsInWorktree } from "../tools/patch_tools.js";
import { runAllowlistedAudit, runAllowlistedSyntaxCheck, runAllowlistedUnitTests } from "../tools/testing_tools.js";

export async function runDeveloperImplementation({
  taskId,
  contract,
  explicitEdits = null, // Optional deterministic edits for automated E2E tests / scripted fixes
  emitEvent = null,
}) {
  const emit = (ev) => { if (typeof emitEvent === "function") emitEvent(ev); };

  if (!contract || contract.riskLevel === "DENIED") {
    return { ok: false, blocked: true, error: "Contract rejected by default-deny path risk policy." };
  }

  emit({ agentId: "DEVELOPER", event: "WORKTREE_INIT", message: `Creating isolated branch agent/${taskId.toLowerCase()} & Git worktree...` });
  const wt = createIsolatedWorktree(taskId);
  if (!wt.ok) {
    return { ok: false, error: `Isolated worktree creation failed: ${wt.error}` };
  }

  // Read target files strictly inside isolated worktree
  const targetRelPaths = (contract.affectedFiles || []).map((f) => f.relPath).slice(0, 4);
  const worktreeSlices = [];
  for (const rel of targetRelPaths) {
    const slice = readRepoFile(rel, { startLine: 1, endLine: 160, baseRoot: wt.dashboardPath });
    if (slice.ok) {
      worktreeSlices.push(slice);
      emit({ agentId: "DEVELOPER", event: "FILE_READ", file: rel, message: `Opened ${rel} (${slice.totalLines}L) in isolated worktree.` });
    }
  }

  let edits = Array.isArray(explicitEdits) && explicitEdits.length ? explicitEdits : [];
  let provider = explicitEdits ? "deterministic-patch" : "none";
  let lastError = null;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    if (!explicitEdits) {
      if (isLlmInCooldown()) {
        return {
          ok: false,
          waitingAi: true,
          worktreePath: wt.worktreePath,
          branchName: wt.branchName,
          error: "Free AI providers currently in cooldown — retry Developer step once quota opens.",
        };
      }

      emit({ agentId: "DEVELOPER", event: "GENERATING_EDITS", message: `Drafting surgical multi-file changes (attempt ${attempt}/2)...` });
      const res = await chatJsonWithFreeLLM({
        purpose: `developer-implement-${taskId}`,
        tier: "deep",
        maxTokens: 1300,
        temperature: 0.1,
        systemPrompt: [
          "You are Agent B — Senior Developer executing an approved ImplementationContract inside an isolated Git worktree.",
          "Rules:",
          "1. Modify ONLY files listed in affectedFiles unless updating an accompanying test file.",
          "2. Do NOT duplicate existing functions — edit existing modules surgically.",
          "3. Preserve every risk/SL/security/redaction invariant.",
          "4. Every findExact MUST appear verbatim once inside that file's content.",
          'Return ONLY JSON: { "summary": "what changed", "edits": [{ "targetFile": "src/...", "findExact": "...", "replaceWith": "...", "explanation": "..." }] }',
        ].join("\n"),
        userPrompt: JSON.stringify({
          contract,
          previousFailure: lastError,
          files: worktreeSlices.map((s) => ({ relPath: s.relPath, totalLines: s.totalLines, content: s.content.slice(0, 2600) })),
        }),
      });

      if (!res?.ok || !Array.isArray(res.data?.edits) || !res.data.edits.length) {
        lastError = res?.error || "Developer LLM returned zero edits";
        continue;
      }
      edits = res.data.edits;
      provider = `${res.provider}/${res.model}`;
    }

    const applyRes = applyEditsInWorktree(edits, wt.dashboardPath);
    if (!applyRes.ok) {
      lastError = applyRes.error;
      if (explicitEdits) break;
      continue;
    }
    edits = applyRes.edits;

    emit({ agentId: "DEVELOPER", event: "TESTING", message: `Running syntax check, unit tests & audit on ${wt.branchName}...` });
    const touchedFiles = edits.map((e) => e.relPath);
    const syntax = runAllowlistedSyntaxCheck(touchedFiles, wt.dashboardPath);
    const unit = syntax.ok ? runAllowlistedUnitTests({ cwd: wt.dashboardPath }) : { ok: false, skipped: true, output: "Skipped unit tests due to syntax error" };
    const audit = syntax.ok && unit.ok ? runAllowlistedAudit({ cwd: wt.dashboardPath, includeVite: false }) : { ok: false, skipped: true, output: "Skipped audit" };

    const wtDiff = getWorktreeStatusAndDiff(wt.worktreePath);
    const testResults = {
      ok: Boolean(syntax.ok && unit.ok && audit.ok),
      syntax,
      unit,
      audit,
    };

    if (testResults.ok) {
      emit({
        agentId: "DEVELOPER",
        event: "DEV_DONE",
        file: touchedFiles[0],
        message: `All checks PASS in worktree ${wt.branchName} (${touchedFiles.length} file(s) modified).`,
      });
      return {
        ok: true,
        provider,
        branchName: wt.branchName,
        worktreePath: wt.worktreePath,
        dashboardPath: wt.dashboardPath,
        edits,
        diff: wtDiff.diff || "",
        dirtyFiles: wtDiff.dirtyFiles || touchedFiles,
        testResults,
      };
    }

    lastError = syntax.failures?.[0]?.error || unit.output || audit.output || "Verification failed";
    if (explicitEdits) {
      return {
        ok: false,
        provider,
        branchName: wt.branchName,
        worktreePath: wt.worktreePath,
        edits,
        diff: wtDiff.diff || "",
        testResults,
        error: lastError,
      };
    }
  }

  return {
    ok: false,
    provider,
    branchName: wt.branchName,
    worktreePath: wt.worktreePath,
    error: lastError || "Developer failed to produce a passing change",
  };
}
