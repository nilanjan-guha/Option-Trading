/**
 * Agent B — Senior Developer (Full-Repo Multi-Op Coding, Iterative Repair, Quota Checkpoints)
 * (agent_platform/agents/developer_agent.js)
 *
 * Capabilities:
 *   - Bounded iterative repair (default 4 attempts) feeding exact syntax/lint/vitest/python/unit/audit failures back
 *   - Specialist persona context (Builder, Pixel, Forge, Neuron, Schema)
 *   - Multi-file bounded context budget (32,000 chars split proportionally across target files)
 *   - Saves repair checkpoints after every attempt & detects AI credit/quota exhaustion cleanly
 *   - Enforces dirty-tree guard & records baseCommit + baseFileHashes for stale-drift prevention
 */

import { chatJsonWithFreeLLM, classifyAiFailure, isLlmInCooldown } from "../../core/ai_router.js";
import { CORE_MISSION_DIRECTIVE } from "../../workforce/mission_charter.js";
import { readRepoFile } from "../repository/file_reader.js";
import {
  captureBaseFileHashes,
  checkWorkingTreeSafety,
  createIsolatedWorktree,
  getWorktreeStatusAndDiff,
} from "../repository/git_manager.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";
import { hybridRagSearch, upsertKnowledgeDocument } from "../repository/vector_rag_store.js";
import { getGsdCompactContext } from "../skills/gsd_state_manager.js";
import { matchSkillsForTask } from "../skills/skill_registry.js";
import { applyEditsInWorktree } from "../tools/patch_tools.js";
import { runTargetedVerificationSuite } from "../tools/testing_tools.js";

const SPECIALIST_GUIDANCE = {
  BACKEND_DEVELOPER: "You are Builder — Backend Developer. Write clean, modular Node.js/Express/SQLite code with strict error handling.",
  FRONTEND_DEVELOPER: "You are Pixel — Frontend Developer. Write accessible React 19/Three.js R3F code with zero <input>/<form> in LAB, clean 2D fallbacks, and oxlint compliance.",
  BACKTEST_ENGINEER: "You are Forge — Backtest & Strategy Engineer. Ensure zero look-ahead bias, causal indicators, exact cost/slippage modeling, and reproducible metrics.",
  ML_SCIENTIST: "You are Neuron — ML Scientist. Preserve strict chronological splits, sealed blind holdouts, causal features, and honest calibration (never use AUC as probability).",
  DATA_ENGINEER: "You are Schema — Data Engineer. Preserve atomic JSON/SQLite WAL persistence, forward-safe migrations, and schema validation.",
};

const TOTAL_CONTEXT_BUDGET_CHARS = 32_000;

function extractVerificationError(verification) {
  if (!verification) return "Verification failed";
  const parts = [];
  if (verification.syntax && !verification.syntax.ok) {
    const f = verification.syntax.failures?.[0];
    parts.push(`[syntax:${verification.syntax.status}] ${f ? `${f.file}: ${f.error}` : "syntax failure"}`);
  }
  if (verification.frontend && !verification.frontend.ok) {
    parts.push(`[frontend:${verification.frontend.status}] ${verification.frontend.error || ""} ${String(verification.frontend.output || "").slice(-500)}`);
  }
  if (verification.python && !verification.python.ok) {
    parts.push(`[python:${verification.python.status}] ${verification.python.error || ""} ${String(verification.python.output || "").slice(-500)}`);
  }
  if (verification.unit && !verification.unit.ok) {
    parts.push(`[unit:${verification.unit.status}] ${verification.unit.error || ""} ${String(verification.unit.output || "").slice(-500)}`);
  }
  if (verification.audit && !verification.audit.ok) {
    parts.push(`[audit:${verification.audit.status}] ${verification.audit.error || ""} ${String(verification.audit.output || "").slice(-500)}`);
  }
  return parts.join("\n").slice(0, 2200) || "Verification failed";
}

function allocateFileSlicesForPrompt(worktreeSlices) {
  if (!worktreeSlices.length) return [];
  const perFileCap = Math.max(2500, Math.floor(TOTAL_CONTEXT_BUDGET_CHARS / worktreeSlices.length));
  return worktreeSlices.map((s) => ({
    relPath: s.relPath,
    totalLines: s.totalLines,
    content: s.content.slice(0, perFileCap),
    truncated: s.content.length > perFileCap,
  }));
}

export async function runDeveloperImplementation({
  taskId,
  contract,
  explicitEdits = null,
  emitEvent = null,
  maxAttempts = 4,
  specialistRoleId = "BACKEND_DEVELOPER",
  resumeCheckpoint = null,
  onCheckpoint = null,
  includeClientTests = !process.env.NSE_NESTED_TEST,
}) {
  const emit = (ev) => { if (typeof emitEvent === "function") emitEvent(ev); };
  const saveCp = (cp) => { if (typeof onCheckpoint === "function") { try { onCheckpoint(cp); } catch { /* ignore */ } } };

  if (!contract || contract.riskLevel === "DENIED") {
    return { ok: false, blocked: true, error: "Contract rejected by default-deny path risk policy." };
  }

  const targetRelPaths = (contract.affectedFiles || []).map((f) => f.relPath);
  const explicitTargetPaths = Array.isArray(explicitEdits)
    ? explicitEdits.flatMap((e) => [e.targetFile, e.newTargetFile].filter(Boolean))
    : [];
  const safetyTargets = explicitTargetPaths.length ? explicitTargetPaths : targetRelPaths;
  const allTargets = [...new Set([...targetRelPaths, ...explicitTargetPaths])];

  const dirtySafety = checkWorkingTreeSafety(safetyTargets);
  if (!dirtySafety.safeForDirectLanding) {
    return {
      ok: false,
      blocked: true,
      error: `Refusing to start: main working tree has unaccounted dirty code edits on ${dirtySafety.conflictingDirty.join(", ")}`,
    };
  }

  const baseFileHashes = captureBaseFileHashes(allTargets, DASHBOARD_ROOT);

  emit({ agentId: "DEVELOPER", event: "WORKTREE_INIT", message: `Creating/attaching isolated branch agent/${taskId.toLowerCase()} & Git worktree...` });
  const wt = createIsolatedWorktree(taskId);
  if (!wt.ok) {
    return { ok: false, error: `Isolated worktree creation failed: ${wt.error}` };
  }
  onCheckpoint?.({
    attempt: 0,
    nextAttempt: 1,
    maxAttempts,
    worktreePath: wt.worktreePath,
    branchName: wt.branchName,
    baseCommit: wt.baseCommit,
    baseFileHashes,
    savedAt: new Date().toISOString(),
  });

  const worktreeSlices = [];
  for (const rel of targetRelPaths) {
    const slice = readRepoFile(rel, { startLine: 1, endLine: 1200, baseRoot: wt.dashboardPath });
    if (slice.ok) {
      worktreeSlices.push(slice);
      emit({ agentId: "DEVELOPER", event: "FILE_READ", file: rel, message: `Opened ${rel}:${slice.startLine}-${slice.endLine} (${slice.totalLines}L) in isolated worktree.` });
    }
  }

  const totalAttempts = Math.max(1, Math.min(6, Number(maxAttempts || 4)));
  const startAttempt = Math.max(1, Math.min(totalAttempts, Number(resumeCheckpoint?.nextAttempt || 1)));
  let edits = Array.isArray(explicitEdits) && explicitEdits.length ? explicitEdits : [];
  let provider = explicitEdits ? "deterministic-patch" : "none";
  let lastError = resumeCheckpoint?.lastError || null;
  const roleHeader = SPECIALIST_GUIDANCE[specialistRoleId] || SPECIALIST_GUIDANCE.BACKEND_DEVELOPER;
  let ragGuidance = [];
  if (!explicitEdits) {
    try {
      const ragOut = hybridRagSearch(`${contract.intent || ""} ${contract.summary || ""} ${targetRelPaths.join(" ")}`, {
        topK: 5,
        autoSyncCode: false,
      });
      ragGuidance = (ragOut?.hits || []).map((h) => ({
        source: h.sourcePath,
        kind: h.kind,
        verified: Boolean(h.verified),
        excerpt: String(h.snippet || "").slice(0, 260),
      }));
    } catch { /* non-blocking */ }
  }

  for (let attempt = startAttempt; attempt <= totalAttempts; attempt += 1) {
    if (!explicitEdits) {
      if (isLlmInCooldown()) {
        const cp = {
          attempt,
          nextAttempt: attempt,
          maxAttempts: totalAttempts,
          lastError: lastError || "AI credits/quota exhausted — waiting to resume",
          remainingFiles: targetRelPaths,
          worktreePath: wt.worktreePath,
          branchName: wt.branchName,
          stopReason: "AI_CREDIT_EXHAUSTED",
          savedAt: new Date().toISOString(),
        };
        saveCp(cp);
        return {
          ok: false,
          waitingAi: true,
          quotaExhausted: true,
          worktreePath: wt.worktreePath,
          branchName: wt.branchName,
          baseCommit: wt.baseCommit,
          baseFileHashes,
          repairCheckpoint: cp,
          error: "AI credits/quota exhausted — saved exact repair checkpoint to resume remaining attempts.",
        };
      }

      emit({ agentId: "DEVELOPER", event: "GENERATING_EDITS", message: `${specialistRoleId} drafting multi-op changes (attempt ${attempt}/${totalAttempts})...` });
      const res = await chatJsonWithFreeLLM({
        purpose: `developer-implement-${taskId}`,
        tier: "deep",
        maxTokens: 2000,
        temperature: 0.1,
        systemPrompt: [
          CORE_MISSION_DIRECTIVE,
          roleHeader,
          "Execute the ImplementationContract inside an isolated Git worktree.",
          "Supported edit operations: op='update' (targetFile, findExact, replaceWith), op='create' (targetFile, content), op='rename' (targetFile, newTargetFile), op='delete' (targetFile), op='delete_dir' (empty/cleared non-protected targetFile directory).",
          "Rules:",
          "1. Edit existing modules surgically without duplicating functionality.",
          "2. Update/create unit tests when behavior changes.",
          "3. Preserve every risk, SL, auth, and secret-redaction invariant.",
          "4. If previousFailure is present, inspect the exact error and repair it completely.",
          'Return ONLY JSON: { "summary": "what changed", "edits": [{ "op": "update", "targetFile": "src/...", "findExact": "...", "replaceWith": "...", "explanation": "..." }] }',
        ].join("\n"),
        userPrompt: JSON.stringify({
          contract,
          attempt,
          maxAttempts: totalAttempts,
          previousFailure: lastError,
          ragGuidance,
          activeSkills: matchSkillsForTask({ query: `${contract?.summary || ""} ${lastError || ""}`, roleId: specialistRoleId, topK: 2 }).map((s) => ({ name: s.name, guide: s.promptExcerpt })),
          gsdContext: getGsdCompactContext(480),
          files: allocateFileSlicesForPrompt(worktreeSlices),
        }),
      });

      if (!res?.ok) {
        const failKind = classifyAiFailure(res);
        if (failKind === "QUOTA_EXHAUSTED" || res?.creditExhausted || res?.rateLimited) {
          const cp = {
            attempt,
            nextAttempt: attempt,
            maxAttempts: totalAttempts,
            lastError: res?.error || "AI credits/quota exhausted",
            remainingFiles: targetRelPaths,
            worktreePath: wt.worktreePath,
            branchName: wt.branchName,
            stopReason: "AI_CREDIT_EXHAUSTED",
            savedAt: new Date().toISOString(),
          };
          saveCp(cp);
          return {
            ok: false,
            waitingAi: true,
            quotaExhausted: true,
            worktreePath: wt.worktreePath,
            branchName: wt.branchName,
            baseCommit: wt.baseCommit,
            baseFileHashes,
            repairCheckpoint: cp,
            error: res?.error || "AI credits/quota exhausted — repair checkpoint saved.",
          };
        }
        lastError = res?.error || "Developer LLM failed to generate edits";
        saveCp({ attempt, nextAttempt: Math.min(totalAttempts, attempt + 1), maxAttempts: totalAttempts, lastError, remainingFiles: targetRelPaths, stopReason: "LLM_ERROR", savedAt: new Date().toISOString() });
        continue;
      }

      if (!Array.isArray(res.data?.edits) || !res.data.edits.length) {
        lastError = "Developer LLM returned zero edits";
        saveCp({ attempt, nextAttempt: Math.min(totalAttempts, attempt + 1), maxAttempts: totalAttempts, lastError, remainingFiles: targetRelPaths, stopReason: "EMPTY_EDITS", savedAt: new Date().toISOString() });
        continue;
      }
      edits = res.data.edits;
      provider = `${res.provider}/${res.model}`;
    }

    const applyRes = applyEditsInWorktree(edits, wt.dashboardPath);
    if (!applyRes.ok) {
      lastError = applyRes.error;
      saveCp({ attempt, nextAttempt: Math.min(totalAttempts, attempt + 1), maxAttempts: totalAttempts, lastError, remainingFiles: targetRelPaths, stopReason: "PATCH_APPLY_ERROR", savedAt: new Date().toISOString() });
      if (explicitEdits) break;
      continue;
    }
    edits = applyRes.edits;

    const touchedFiles = edits.map((e) => e.relPath);
    const deletedFiles = edits.filter((e) => String(e.op || "").toLowerCase() === "delete").map((e) => e.relPath);
    emit({ agentId: "DEVELOPER", event: "TESTING", message: `Running targeted verification (${touchedFiles.length} file(s)) on ${wt.branchName}...` });

    const testResults = runTargetedVerificationSuite({
      touchedFiles,
      deletedFiles,
      cwd: wt.dashboardPath,
      includeVite: true,
      includeClientTests,
      includeAudit: true,
    });

    const wtDiff = getWorktreeStatusAndDiff(wt.worktreePath);

    if (testResults.ok) {
      try {
        upsertKnowledgeDocument({
          id: `eng_${taskId}`,
          namespace: "verified_knowledge",
          sourcePath: touchedFiles[0] || `tasks/${taskId}`,
          kind: "ENGINEERING_PATTERN",
          text: `Verified fix (${taskId}) by ${specialistRoleId} on ${touchedFiles.join(", ")}: ${contract.summary || ""}`.slice(0, 900),
          meta: { taskId, specialistRoleId, files: touchedFiles, attempt, provider },
          verified: true,
          qualityScore: 0.9,
        });
      } catch { /* non-blocking */ }
      emit({
        agentId: "DEVELOPER",
        event: "DEV_DONE",
        file: touchedFiles[0],
        message: `All required checks PASS in worktree ${wt.branchName} (${touchedFiles.length} file(s), attempt ${attempt}/${totalAttempts}).`,
      });
      return {
        ok: true,
        provider,
        specialistRoleId,
        attempt,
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

    lastError = extractVerificationError(testResults);
    saveCp({
      attempt,
      nextAttempt: Math.min(totalAttempts, attempt + 1),
      maxAttempts: totalAttempts,
      lastError,
      lastEdits: edits.map((e) => ({ op: e.op, relPath: e.relPath })),
      remainingFiles: touchedFiles,
      worktreePath: wt.worktreePath,
      branchName: wt.branchName,
      stopReason: "TEST_FAILURE",
      savedAt: new Date().toISOString(),
    });
    emit({ agentId: "DEVELOPER", event: "REPAIR_RETRY", message: `Attempt ${attempt}/${totalAttempts} verification ${testResults.status}: ${lastError.slice(0, 220)}` });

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
    error: lastError || `Developer failed to produce a passing change after ${totalAttempts} attempts`,
  };
}
