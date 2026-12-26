/**
 * Safe Self-Patcher Sandbox & Authorized Mutation Service (automation_agents/self_patcher.js)
 *
 * Centralizes authorization INSIDE the patch service itself:
 *   - Deterministic default-deny path risk policy via policy_engine.classifyPathRisk() (never trusts LLM "LOW"!)
 *   - Hash-bound human approval verification (`authorizePatchServiceCall`) for apply, rollback, and auto-toggle
 *   - Isolated scope: nse-dashboard/src/*.js only for runtime sentinel patches (engineering tasks handle multi-file worktrees)
 *   - Timestamped backup + `node --check` + `system_audit.mjs --no-vite` + instant AUTO-ROLLBACK on ANY failure
 */

import { execSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chatJsonWithFreeLLM, getAiRouterStatus, isLlmInCooldown } from "../core/ai_router.js";
import {
  appendAuditLog,
  authorizePatchServiceCall,
  classifyPathRisk,
  normalizeDashboardRelPath,
  requestApproval,
} from "../agent_platform/policy_engine.js";
import { retrieveRelevantChunks } from "./rag_code_index.js";
import { ensureDir, readJsonSafe, redactSecrets, writeJsonAtomic } from "./redactor.js";
import { recordRuntimeEvent } from "./runtime_sentinel.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DASHBOARD_ROOT = path.resolve(__dirname, "..", "..");
const SRC_ROOT = path.resolve(__dirname, "..");
const AUTO_DIR = path.join(DASHBOARD_ROOT, "data", "automation");
const BACKUP_DIR = path.join(AUTO_DIR, "backups");
export const PATCH_HISTORY_FILE = path.join(AUTO_DIR, "patch_history.json");

// Kept exported / visible for audit invariant parity alongside policy_engine's expanded PROTECTED_CRITICAL_PATHS
const PROTECTED_CORE_FILES = new Set([
  "trading/strategy.js",
  "market/order_flow_footprint.js",
  "market/gap_predictor.js",
  "learning/learner.js",
  "learning/strategy_agent.js",
  "trading/strategy_library.js",
  "core/ai_router.js",
  "server.js",
  "automation_agents/self_patcher.js",
  "automation_agents/redactor.js",
  "automation_agents/server_lifecycle.js",
  "agent_platform/policy_engine.js",
  "agent_platform/tool_registry.js",
  "agent_platform/orchestrator.js",
]);

let _patchState = {
  version: 2,
  autoApplySafeEnabled: false, // P0 Safe Default: disabled until explicit authorized operator opt-in
  updatedAt: null,
  autoAppliedTimestamps: [],
  patches: [],
};

export function loadPatchState() {
  const saved = readJsonSafe(PATCH_HISTORY_FILE, null);
  if (saved && typeof saved === "object") {
    _patchState = {
      version: 2,
      autoApplySafeEnabled: Boolean(saved.autoApplySafeEnabled),
      updatedAt: saved.updatedAt || null,
      autoAppliedTimestamps: Array.isArray(saved.autoAppliedTimestamps) ? saved.autoAppliedTimestamps : [],
      patches: Array.isArray(saved.patches) ? saved.patches.slice(0, 40) : [],
    };
  }
  return _patchState;
}

function savePatchState() {
  _patchState.updatedAt = new Date().toISOString();
  writeJsonAtomic(PATCH_HISTORY_FILE, _patchState);
}

function computeDiffHash(findExact = "", replaceWith = "") {
  return crypto.createHash("sha256").update(`${findExact}->${replaceWith}`).digest("hex").slice(0, 16);
}

function resolveSafeSrcFile(relPath) {
  const cleanRel = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/^nse-dashboard\/src\//, "").replace(/^src\//, "");
  if (!cleanRel || !cleanRel.endsWith(".js") || cleanRel.includes("..")) return null;
  const abs = path.resolve(SRC_ROOT, cleanRel);
  if (!abs.startsWith(SRC_ROOT + path.sep)) return null;
  if (!fs.existsSync(abs)) return null;
  const policyRisk = classifyPathRisk(normalizeDashboardRelPath(`src/${cleanRel}`));
  const isProtected = policyRisk.isProtected || PROTECTED_CORE_FILES.has(cleanRel) || PROTECTED_CORE_FILES.has(path.basename(cleanRel));
  return { abs, rel: cleanRel, isProtected, policyRisk };
}

export function setAutoApplySafe(enabled, { operatorToken = null } = {}) {
  loadPatchState();
  const auth = authorizePatchServiceCall({ action: "auto_toggle", operatorToken, persistAudit: true });
  if (!auth.allowed) {
    return { ok: false, blocked: true, error: auth.reason, autoApplySafeEnabled: _patchState.autoApplySafeEnabled };
  }
  _patchState.autoApplySafeEnabled = Boolean(enabled);
  savePatchState();
  recordRuntimeEvent({
    category: "PATCH",
    source: "self-patcher",
    status: "INFO",
    ok: true,
    message: `Auto-apply policy set to ${_patchState.autoApplySafeEnabled ? "ON (still requires policy approval)" : "OFF (approval required)"}`,
  });
  return { ok: true, autoApplySafeEnabled: _patchState.autoApplySafeEnabled };
}

/**
 * Ask free LLM + BM25 RAG to stage ONE surgical patch proposal inside nse-dashboard/src/.
 * Never applies unapproved code changes directly — creates a hash-bound approval request instead.
 */
export async function proposePatchWithRag({
  instruction = "",
  issue = null,
  knowledgeBase = [],
  webFindings = [],
  dialogueContext = "",
} = {}) {
  loadPatchState();
  const router = await getAiRouterStatus().catch(() => ({ ok: false }));
  if (!router.ok || isLlmInCooldown()) {
    return { ok: false, error: "AI router offline or rate-limited — retry shortly." };
  }

  const query = `${issue?.source || ""} ${issue?.message || ""} ${instruction}`;
  const chunks = retrieveRelevantChunks(query, { topK: 5, knowledgeBase }).filter((c) => c.kind === "CODE");
  if (!chunks.length) {
    return { ok: false, error: "No matching source code chunk found by BM25 RAG." };
  }

  const res = await chatJsonWithFreeLLM({
    purpose: "rag-self-patch",
    tier: "deep",
    maxTokens: 900,
    temperature: 0.1,
    systemPrompt: [
      "You are generating ONE tiny, surgical, zero-risk bug fix proposal.",
      "Rules:",
      "1. ONLY pick targetFile from the exact file paths listed in codeChunks (relative to nse-dashboard/src/).",
      "2. findExact MUST be copied verbatim from snippet (unique exact match, 2-14 lines, minimal).",
      "3. replaceWith MUST be valid JavaScript drop-in replacement without removing risk guards, SL, or secret redaction.",
      "4. Never output markdown or placeholders. Return ONLY valid JSON:",
      '   { "targetFile": "file.js", "findExact": "...", "replaceWith": "...", "explanation": "short Hinglish/English summary" }',
    ].join("\n"),
    userPrompt: JSON.stringify({
      request: instruction || `Fix this runtime issue safely: ${issue?.message || ""}`,
      issue: issue ? { source: issue.source, message: issue.message, rootCause: issue.rootCause } : null,
      dialogueSummary: dialogueContext ? String(dialogueContext).slice(0, 600) : undefined,
      webFindings: Array.isArray(webFindings) && webFindings.length
        ? webFindings.slice(0, 4).map((w) => ({ title: w.title, snippet: String(w.snippet || "").slice(0, 220), url: w.url }))
        : undefined,
      codeChunks: chunks.map((c) => ({ ref: c.label, file: c.label.split(":")[0], snippet: c.snippet })),
    }),
  });

  if (!res?.ok || !res.data) {
    return { ok: false, error: res?.error || "LLM failed to return patch JSON." };
  }

  const target = resolveSafeSrcFile(res.data.targetFile);
  if (!target || !target.policyRisk.allowed) {
    return { ok: false, error: `Patch blocked by path policy: targetFile '${res.data.targetFile}'` };
  }

  const findExact = String(res.data.findExact || "");
  const replaceWith = String(res.data.replaceWith || "");
  if (!findExact || findExact === replaceWith) {
    return { ok: false, error: "Patch rejected: empty or identical findExact/replaceWith." };
  }

  const fileText = fs.readFileSync(target.abs, "utf8");
  const occurrences = fileText.split(findExact).length - 1;
  if (occurrences !== 1) {
    return { ok: false, error: `Patch rejected: findExact matched ${occurrences} times in ${target.rel} (must match exactly 1).` };
  }

  // Deterministic risk level from policy_engine (never trust LLM-supplied risk!)
  const riskLevel = target.policyRisk.riskLevel;
  const diffHash = computeDiffHash(findExact, replaceWith);
  const patchId = `PATCH_${Date.now().toString(36)}`;
  const approvalRec = requestApproval(
    "apply_verified_patch",
    { patchId, targetFile: target.policyRisk.rel, diffHash },
    `${patchId}: ${target.policyRisk.rel} [${riskLevel}] - ${redactSecrets(res.data.explanation || "").slice(0, 120)}`,
    true
  );

  const patch = {
    id: patchId,
    createdAt: new Date().toISOString(),
    targetFile: target.rel,
    policyPath: target.policyRisk.rel,
    isProtected: target.isProtected,
    riskLevel,
    diffHash,
    approvalId: approvalRec.id,
    explanation: redactSecrets(res.data.explanation || instruction || issue?.message || "Targeted fix"),
    findExact,
    replaceWith,
    proposedBy: `${res.provider}/${res.model}`,
    issueId: issue?.id || null,
    status: "NEEDS_APPROVAL",
    appliedAt: null,
    rolledBackAt: null,
    backupFile: null,
    verifyResult: null,
  };

  _patchState.patches.unshift(patch);
  _patchState.patches = _patchState.patches.slice(0, 40);
  savePatchState();

  appendAuditLog({
    type: "PATCH_PROPOSED",
    source: "self-patcher",
    ok: true,
    detail: `Staged ${patch.id} for ${patch.targetFile} [${riskLevel}] approval=${approvalRec.id}`,
  });
  recordRuntimeEvent({
    category: "PATCH",
    source: "self-patcher",
    status: "PROPOSED",
    ok: true,
    message: `Patch ${patch.id} staged for ${patch.targetFile} (${riskLevel} · awaits approval ${approvalRec.id})`,
  });

  return { ok: true, patch, autoApplied: false, needsRestart: false };
}

/**
 * Apply a proposed patch ONLY after independent policy_engine approval verification.
 * Runs backup + `node --check` + `system_audit.mjs --no-vite` + AUTO-ROLLBACK on ANY failure.
 */
export function applyPatchById(patchId, { triggeredBy = "USER", skipAudit = false, approvalId = null } = {}) {
  loadPatchState();
  const patch = _patchState.patches.find((p) => p.id === patchId);
  if (!patch) return { ok: false, error: "Patch not found" };
  if (patch.status === "APPLIED_VERIFIED") return { ok: true, patch, alreadyApplied: true };

  // P0 Security Gate INSIDE patch service: cannot be bypassed by calling applyPatchById directly!
  const diffHash = patch.diffHash || computeDiffHash(patch.findExact, patch.replaceWith);
  const auth = authorizePatchServiceCall({
    action: "apply",
    patch: { ...patch, diffHash },
    approvalId: approvalId || patch.approvalId || null,
    persistAudit: true,
  });
  if (!auth.allowed) {
    recordRuntimeEvent({
      category: "PATCH",
      source: "self-patcher",
      status: "BLOCKED",
      ok: false,
      message: `Blocked apply ${patch.id}: ${auth.reason}`,
    });
    return { ok: false, blocked: true, needsApproval: Boolean(auth.needsApproval), patch, error: auth.reason };
  }

  const target = resolveSafeSrcFile(patch.targetFile);
  if (!target) return { ok: false, error: `Invalid target file: ${patch.targetFile}` };

  const original = fs.readFileSync(target.abs, "utf8");
  const occ = original.split(patch.findExact).length - 1;
  if (occ !== 1) {
    patch.status = "REJECTED";
    patch.verifyResult = `findExact matched ${occ} times (file changed since proposal)`;
    savePatchState();
    return { ok: false, patch, error: patch.verifyResult };
  }

  ensureDir(BACKUP_DIR);
  const safeName = target.rel.replace(/[/\\]/g, "__");
  const backupFile = path.join(BACKUP_DIR, `${Date.now()}_${safeName}.bak`);
  fs.writeFileSync(backupFile, original, "utf8");

  const updated = original.replace(patch.findExact, patch.replaceWith);
  fs.writeFileSync(target.abs, updated, "utf8");

  try {
    execSync(`node --check "${target.abs}"`, { stdio: "pipe", timeout: 10_000 });
    if (!skipAudit) {
      execSync("node scripts/system_audit.mjs --no-vite", {
        cwd: DASHBOARD_ROOT,
        stdio: "pipe",
        timeout: 30_000,
      });
    }
    patch.status = "APPLIED_VERIFIED";
    patch.appliedAt = new Date().toISOString();
    patch.backupFile = path.relative(DASHBOARD_ROOT, backupFile).replace(/\\/g, "/");
    patch.verifyResult = `PASS (${triggeredBy}: node --check${skipAudit ? "" : " + audit --no-vite"})`;
    savePatchState();
    appendAuditLog({ type: "PATCH_APPLIED", source: "self-patcher", ok: true, detail: `Verified ${patch.id} (${patch.targetFile})` });
    recordRuntimeEvent({
      category: "PATCH",
      source: "self-patcher",
      status: "APPLIED",
      ok: true,
      message: `Applied & verified ${patch.id} on ${patch.targetFile} (${triggeredBy})`,
    });
    return { ok: true, patch, needsRestart: !skipAudit };
  } catch (err) {
    fs.writeFileSync(target.abs, original, "utf8");
    const errTxt = redactSecrets(err?.stderr?.toString() || err?.stdout?.toString() || err?.message || "Verification failed").slice(0, 260);
    patch.status = "ROLLED_BACK";
    patch.rolledBackAt = new Date().toISOString();
    patch.backupFile = path.relative(DASHBOARD_ROOT, backupFile).replace(/\\/g, "/");
    patch.verifyResult = `AUTO-ROLLED BACK: ${errTxt}`;
    savePatchState();
    recordRuntimeEvent({
      category: "PATCH",
      source: "self-patcher",
      status: "ROLLBACK",
      ok: false,
      message: `Rolled back ${patch.id} on ${patch.targetFile}: ${errTxt.slice(0, 120)}`,
    });
    return { ok: false, patch, error: patch.verifyResult };
  }
}

export function rollbackPatchById(patchId, { approvalId = null, systemEmergencyRollback = false } = {}) {
  loadPatchState();
  const patch = _patchState.patches.find((p) => p.id === patchId);
  if (!patch || !patch.backupFile) return { ok: false, error: "Backup not found for patch" };

  if (!systemEmergencyRollback) {
    const diffHash = patch.diffHash || computeDiffHash(patch.findExact, patch.replaceWith);
    const auth = authorizePatchServiceCall({
      action: "rollback",
      patch: { ...patch, diffHash },
      approvalId: approvalId || patch.rollbackApprovalId || null,
      persistAudit: true,
    });
    if (!auth.allowed) {
      return { ok: false, blocked: true, needsApproval: Boolean(auth.needsApproval), error: auth.reason };
    }
  }

  const target = resolveSafeSrcFile(patch.targetFile);
  const absBak = path.resolve(DASHBOARD_ROOT, patch.backupFile);
  if (!target || !fs.existsSync(absBak)) return { ok: false, error: "Backup file missing on disk" };
  fs.writeFileSync(target.abs, fs.readFileSync(absBak, "utf8"), "utf8");
  patch.status = "ROLLED_BACK";
  patch.rolledBackAt = new Date().toISOString();
  patch.verifyResult = systemEmergencyRollback ? "Auto-rolled back by boot crash-loop guard" : "Rolled back from backup (authorized)";
  savePatchState();
  appendAuditLog({ type: "PATCH_ROLLED_BACK", source: "self-patcher", ok: true, detail: `Rolled back ${patch.id} (${patch.targetFile})` });
  recordRuntimeEvent({
    category: "PATCH",
    source: "self-patcher",
    status: "ROLLBACK",
    ok: true,
    message: `Rolled back ${patch.id} on ${patch.targetFile}`,
  });
  return { ok: true, patch };
}

export function markPatchRoutedToWorktree(patchId, { taskId = null, branchName = null } = {}) {
  loadPatchState();
  const patch = _patchState.patches.find((p) => p.id === patchId);
  if (!patch) return { ok: false, error: "Patch not found" };
  patch.status = "ROUTED_TO_WORKTREE";
  patch.worktreeTaskId = taskId || null;
  patch.verifyResult = `Routed to isolated worktree ${taskId || ""}${branchName ? ` (${branchName})` : ""}`.trim();
  savePatchState();
  return { ok: true, patch };
}

export function pruneStalePendingPatches({ maxAgeMs = 2 * 60 * 60 * 1000 } = {}) {
  loadPatchState();
  const now = Date.now();
  let prunedCount = 0;
  for (const patch of _patchState.patches) {
    if (patch.status !== "NEEDS_APPROVAL" && patch.status !== "PROPOSED") continue;
    const ageMs = now - Date.parse(patch.createdAt || 0);
    const target = resolveSafeSrcFile(patch.targetFile);
    let stillApplicable = false;
    if (target && patch.findExact) {
      try {
        const text = fs.readFileSync(target.abs, "utf8");
        stillApplicable = text.split(patch.findExact).length - 1 === 1;
      } catch {
        stillApplicable = false;
      }
    }
    if (ageMs > maxAgeMs || !stillApplicable) {
      patch.status = "SUPERSEDED";
      patch.verifyResult = "Auto-archived stale/superseded patch (handled by isolated worktree pipeline)";
      prunedCount += 1;
    }
  }
  if (prunedCount > 0) savePatchState();
  const remainingPending = _patchState.patches.filter((p) => p.status === "NEEDS_APPROVAL" || p.status === "PROPOSED").length;
  return { ok: true, prunedCount, remainingPending };
}

export function getPatchSnapshot() {
  loadPatchState();
  return {
    autoApplySafeEnabled: _patchState.autoApplySafeEnabled,
    total: _patchState.patches.length,
    appliedCount: _patchState.patches.filter((p) => p.status === "APPLIED_VERIFIED").length,
    pendingCount: _patchState.patches.filter((p) => p.status === "PROPOSED" || p.status === "NEEDS_APPROVAL").length,
    patches: _patchState.patches.slice(0, 15),
  };
}
