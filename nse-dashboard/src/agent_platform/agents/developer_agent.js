/**
 * Agent B — Senior Developer (Full-Repo Multi-Op Coding, Dirty-Tree Guard, Frontend & Regression Tests)
 * (agent_platform/agents/developer_agent.js)
 *
 * Capabilities:
 *   - Unlimited file count & full-function/bounded full-file reading inside isolated Git worktree
 *   - Supports CREATE, UPDATE, RENAME, DELETE operations across backend, frontend & tests
 *   - Refuses to proceed if target files in main tree have conflicting unaccounted dirty code edits
 *   - Records baseCommit + baseFileHashes for stale-drift prevention at approval/landing
 *   - Runs syntax (JS/MJS/JSON/CSS/JSX oxlint), Vite build (when UI touched), unit tests & system_audit
 */

import { chatJsonWithFreeLLM, isLlmInCooldown } from "../../ai_router.js";
import { readRepoFile } from "../repository/file_reader.js";
import {
  captureBaseFileHashes,
  checkWorkingTreeSafety,
  createIsolatedWorktree,
  getWorktreeStatusAndDiff,
} from "../repository/git_manager.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";
import { applyEditsInWorktree } from "../tools/patch_tools.js";
import {
  runAllowlistedAudit,
  runAllowlistedFrontendChecks,
  runAllowlistedSyntaxCheck,
  runAllowlistedUnitTests,
} from "../tools/testing_tools.js";

export async function runDeveloperImplementation({
  taskId,
  contract,
  explicitEdits = null,
  emitEvent = null,
}) {
  const emit = (ev) => { if (typeof emitEvent === "function") emitEvent(ev); };

  if (!contract || contract.riskLevel === "DENIED") {
    return { ok: false, blocked: true, error: "Contract rejected by default-deny path risk policy." };
  }

  const targetRelPaths = (contract.affectedFiles || []).map((f) => f.relPath);
  const explicitTargetPaths = Array.isArray(explicitEdits)
    ? explicitEdits.flatMap((e) => [e.targetFile, e.newTargetFile].filter(Boolean))
    : [];
  const safetyTargets = explicitTargetPaths.length ? explicitTargetPaths : targetRelPaths;
  const allTargets = [...new Set([...targetRelPaths, ...explicitTargetPaths])];

  // Refuse cleanly if main working tree already has unaccounted dirty code modifications on files to be modified
  const dirtySafety = checkWorkingTreeSafety(safetyTargets);
  if (!dirtySafety.safeForDirectLanding) {
    return {
      ok: false,
      blocked: true,
      error: `Refusing to start: main working tree has unaccounted dirty code edits on ${dirtySafety.conflictingDirty.join(", ")}`,
    };
  }

  const baseFileHashes = captureBaseFileHashes(allTargets, DASHBOARD_ROOT);

  emit({ agentId: "DEVELOPER", event: "WORKTREE_INIT", message: `Creating isolated branch agent/${taskId.toLowerCase()} & Git worktree...` });
  const wt = createIsolatedWorktree(taskId);
  if (!wt.ok) {
    return { ok: false, error: `Isolated worktree creation failed: ${wt.error}` };
  }

  // Read full/multi-range content across ALL affected files inside isolated worktree (no 4-file/160-line hard limit!)
  const worktreeSlices = [];
  for (const rel of targetRelPaths) {
    const slice = readRepoFile(rel, { startLine: 1, endLine: 450, baseRoot: wt.dashboardPath });
    if (slice.ok) {
      worktreeSlices.push(slice);
      emit({ agentId: "DEVELOPER", event: "FILE_READ", file: rel, message: `Opened ${rel}:${slice.startLine}-${slice.endLine} (${slice.totalLines}L) in isolated worktree.` });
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
          baseCommit: wt.baseCommit,
          baseFileHashes,
          error: "Free AI providers currently in cooldown — retry Developer step once quota opens.",
        };
      }

      emit({ agentId: "DEVELOPER", event: "GENERATING_EDITS", message: `Drafting multi-op changes (create/update/rename/delete, attempt ${attempt}/2)...` });
      const res = await chatJsonWithFreeLLM({
        purpose: `developer-implement-${taskId}`,
        tier: "deep",
        maxTokens: 1600,
        temperature: 0.1,
        systemPrompt: [
          "You are Agent B — Senior Developer executing an ImplementationContract inside an isolated Git worktree.",
          "Supported edit operations: op='update' (targetFile, findExact, replaceWith), op='create' (targetFile, content), op='rename' (targetFile, newTargetFile), op='delete' (targetFile).",
          "Rules:",
          "1. Edit existing modules surgically without duplicating functionality.",
          "2. Update/create unit tests when behavior changes.",
          "3. Preserve every risk, SL, auth, and secret-redaction invariant.",
          'Return ONLY JSON: { "summary": "what changed", "edits": [{ "op": "update", "targetFile": "src/...", "findExact": "...", "replaceWith": "...", "explanation": "..." }] }',
        ].join("\n"),
        userPrompt: JSON.stringify({
          contract,
          previousFailure: lastError,
          files: worktreeSlices.map((s) => ({ relPath: s.relPath, totalLines: s.totalLines, content: s.content.slice(0, 3200) })),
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

    emit({ agentId: "DEVELOPER", event: "TESTING", message: `Running syntax, JSX/CSS lint, unit tests & audit on ${wt.branchName}...` });
    const touchedFiles = edits.map((e) => e.relPath);
    const touchesFrontend = touchedFiles.some((f) => f.startsWith("client/"));

    const syntax = runAllowlistedSyntaxCheck(touchedFiles, wt.dashboardPath);
    const frontend = syntax.ok && touchesFrontend
      ? runAllowlistedFrontendChecks({ cwd: wt.dashboardPath, includeBuild: true })
      : { ok: true, skipped: !touchesFrontend };
    const unit = syntax.ok && frontend.ok
      ? runAllowlistedUnitTests({ cwd: wt.dashboardPath })
      : { ok: false, skipped: true, output: "Skipped unit tests due to syntax/frontend failure" };
    const audit = syntax.ok && frontend.ok && unit.ok
      ? runAllowlistedAudit({ cwd: wt.dashboardPath, includeVite: false })
      : { ok: false, skipped: true, output: "Skipped audit" };

    const wtDiff = getWorktreeStatusAndDiff(wt.worktreePath);
    const testResults = {
      ok: Boolean(syntax.ok && frontend.ok && unit.ok && audit.ok),
      syntax,
      frontend,
      unit,
      audit,
    };

    if (testResults.ok) {
      emit({
        agentId: "DEVELOPER",
        event: "DEV_DONE",
        file: touchedFiles[0],
        message: `All checks PASS in worktree ${wt.branchName} (${touchedFiles.length} file(s) verified).`,
      });
      return {
        ok: true,
        provider,
        branchName: wt.branchName,
        worktreePath: wt.worktreePath,
        dashboardPath: wt.dashboardPath,
        baseCommit: wt.baseCommit,
        baseFileHashes,
        edits,
        diff: wtDiff.diff || "",
        dirtyFiles: wtDiff.dirtyFiles || touchedFiles,
        testResults,
      };
    }

    lastError = syntax.failures?.[0]?.error || frontend.error || unit.output || audit.output || "Verification failed";
    if (explicitEdits) {
      return {
        ok: false,
        provider,
        branchName: wt.branchName,
        worktreePath: wt.worktreePath,
        baseCommit: wt.baseCommit,
        baseFileHashes,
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
    baseCommit: wt.baseCommit,
    baseFileHashes,
    error: lastError || "Developer failed to produce a passing change",
  };
}
