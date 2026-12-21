/**
 * Safe Self-Patcher Sandbox (automation_agents/self_patcher.js)
 *
 * Lets Agent-2 propose, syntax-check, audit-verify, apply, and roll back surgical code patches
 * inside nse-dashboard/src/ ONLY. Never touches .env, package.json, client/, or outside src/.
 *
 * Money-safety policy:
 *   - Core live trading/SL/risk files (`strategy.js`, `order_flow_footprint.js`, `gap_predictor.js`)
 *     ALWAYS require explicit user approval (`APPLY` button or chat confirm).
 *   - Every applied patch takes a timestamped backup first, runs `node --check` + `system_audit.mjs --no-vite`,
 *     and AUTO-ROLLS BACK instantly if ANY check fails.
 */

import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chatJsonWithFreeLLM, getAiRouterStatus, isLlmInCooldown } from "../ai_router.js";
import { retrieveRelevantChunks } from "./rag_code_index.js";
import { ensureDir, readJsonSafe, redactSecrets, writeJsonAtomic } from "./redactor.js";
import { recordRuntimeEvent } from "./runtime_sentinel.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DASHBOARD_ROOT = path.resolve(__dirname, "..", "..");
const SRC_ROOT = path.resolve(__dirname, "..");
const AUTO_DIR = path.join(DASHBOARD_ROOT, "data", "automation");
const BACKUP_DIR = path.join(AUTO_DIR, "backups");
export const PATCH_HISTORY_FILE = path.join(AUTO_DIR, "patch_history.json");

const PROTECTED_CORE_FILES = new Set([
  "strategy.js",
  "order_flow_footprint.js",
  "gap_predictor.js",
  "learner.js",
  "automation_agents/self_patcher.js",
  "automation_agents/redactor.js",
]);

let _patchState = {
  version: 1,
  autoApplySafeEnabled: false, // Default OFF for safety; user can toggle ON for non-core reliability files
  updatedAt: null,
  patches: [],
};

export function loadPatchState() {
  const saved = readJsonSafe(PATCH_HISTORY_FILE, null);
  if (saved && typeof saved === "object") {
    _patchState = {
      version: 1,
      autoApplySafeEnabled: Boolean(saved.autoApplySafeEnabled),
      updatedAt: saved.updatedAt || null,
      patches: Array.isArray(saved.patches) ? saved.patches.slice(0, 40) : [],
    };
  }
  return _patchState;
}

function savePatchState() {
  _patchState.updatedAt = new Date().toISOString();
  writeJsonAtomic(PATCH_HISTORY_FILE, _patchState);
}

function resolveSafeSrcFile(relPath) {
  const cleanRel = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/^nse-dashboard\/src\//, "").replace(/^src\//, "");
  if (!cleanRel || !cleanRel.endsWith(".js") || cleanRel.includes("..")) return null;
  const abs = path.resolve(SRC_ROOT, cleanRel);
  if (!abs.startsWith(SRC_ROOT + path.sep)) return null;
  if (!fs.existsSync(abs)) return null;
  return { abs, rel: cleanRel, isProtected: PROTECTED_CORE_FILES.has(cleanRel) || PROTECTED_CORE_FILES.has(path.basename(cleanRel)) };
}

export function setAutoApplySafe(enabled) {
  loadPatchState();
  _patchState.autoApplySafeEnabled = Boolean(enabled);
  savePatchState();
  recordRuntimeEvent({
    category: "PATCH",
    source: "self-patcher",
    status: "INFO",
    ok: true,
    message: `Auto-apply safe patches turned ${_patchState.autoApplySafeEnabled ? "ON (non-core files only)" : "OFF (approval required)"}`,
  });
  return _patchState.autoApplySafeEnabled;
}

/**
 * Ask the multi-provider free LLM + BM25 RAG to generate ONE surgical patch proposal for an issue or user instruction.
 */
export async function proposePatchWithRag({ instruction = "", issue = null, knowledgeBase = [] } = {}) {
  loadPatchState();
  const router = await getAiRouterStatus().catch(() => ({ ok: false }));
  if (!router.ok || isLlmInCooldown()) {
    return { ok: false, error: "AI router offline or rate-limited — retry shortly." };
  }

  const query = `${issue?.source || ""} ${issue?.message || ""} ${instruction}`;
  const chunks = retrieveRelevantChunks(query, { topK: 4, knowledgeBase }).filter((c) => c.kind === "CODE");
  if (!chunks.length) {
    return { ok: false, error: "No matching source code chunk found by BM25 RAG." };
  }

  const res = await chatJsonWithFreeLLM({
    purpose: "rag-self-patch",
    tier: "deep",
    maxTokens: 900,
    temperature: 0.1,
    systemPrompt: [
      "You are a principal Node.js engineer generating ONE tiny, surgical, zero-risk bug fix patch.",
      "Rules:",
      "1. ONLY pick targetFile from the exact file paths listed in codeChunks (relative to nse-dashboard/src/).",
      "2. findExact MUST be copied verbatim from snippet (unique exact match, 2-12 lines, minimal).",
      "3. replaceWith MUST be valid JavaScript drop-in replacement without removing risk guards, SL, or secret redaction.",
      "4. Never output markdown or placeholders. Return ONLY valid JSON:",
      '   { "targetFile": "file.js", "findExact": "...", "replaceWith": "...", "explanation": "short Hinglish/English summary", "riskLevel": "LOW|MEDIUM|HIGH" }',
    ].join("\n"),
    userPrompt: JSON.stringify({
      request: instruction || `Fix this runtime issue safely: ${issue?.message || ""}`,
      issue: issue ? { source: issue.source, message: issue.message, rootCause: issue.rootCause } : null,
      codeChunks: chunks.map((c) => ({ ref: c.label, file: c.label.split(":")[0], snippet: c.snippet })),
    }),
  });

  if (!res?.ok || !res.data) {
    return { ok: false, error: res?.error || "LLM failed to return patch JSON." };
  }

  const target = resolveSafeSrcFile(res.data.targetFile);
  if (!target) {
    return { ok: false, error: `Patch blocked: targetFile '${res.data.targetFile}' is outside allowed src/*.js scope.` };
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

  const riskLevel = String(res.data.riskLevel || (target.isProtected ? "HIGH" : "MEDIUM")).toUpperCase();
  const patch = {
    id: `PATCH_${Date.now().toString(36)}`,
    createdAt: new Date().toISOString(),
    targetFile: target.rel,
    isProtected: target.isProtected,
    riskLevel,
    explanation: redactSecrets(res.data.explanation || instruction || issue?.message || "Targeted fix"),
    findExact,
    replaceWith,
    proposedBy: `${res.provider}/${res.model}`,
    issueId: issue?.id || null,
    status: target.isProtected ? "NEEDS_APPROVAL" : "PROPOSED",
    appliedAt: null,
    rolledBackAt: null,
    backupFile: null,
    verifyResult: null,
  };

  _patchState.patches.unshift(patch);
  _patchState.patches = _patchState.patches.slice(0, 40);
  savePatchState();

  recordRuntimeEvent({
    category: "PATCH",
    source: "self-patcher",
    status: "PROPOSED",
    ok: true,
    message: `Patch ${patch.id} ready for ${patch.targetFile} (${patch.riskLevel}) — ${patch.explanation.slice(0, 90)}`,
  });

  // Safe auto-apply ONLY when user explicitly opted in AND file is NOT a protected trading/risk file AND risk is LOW
  if (_patchState.autoApplySafeEnabled && !target.isProtected && riskLevel === "LOW") {
    const applied = applyPatchById(patch.id, { triggeredBy: "AUTO_SAFE" });
    return { ok: applied.ok, patch: applied.patch, autoApplied: true, error: applied.error };
  }

  return { ok: true, patch, autoApplied: false };
}

/**
 * Apply a proposed patch with backup + syntax check + `system_audit.mjs --no-vite` + auto-rollback on ANY failure.
 */
export function applyPatchById(patchId, { triggeredBy = "USER", skipAudit = false } = {}) {
  loadPatchState();
  const patch = _patchState.patches.find((p) => p.id === patchId);
  if (!patch) return { ok: false, error: "Patch not found" };
  if (patch.status === "APPLIED_VERIFIED") return { ok: true, patch, alreadyApplied: true };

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
    recordRuntimeEvent({
      category: "PATCH",
      source: "self-patcher",
      status: "APPLIED",
      ok: true,
      message: `Applied & verified ${patch.id} on ${patch.targetFile} (${triggeredBy})`,
    });
    return { ok: true, patch };
  } catch (err) {
    // Immediate automatic rollback!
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

export function rollbackPatchById(patchId) {
  loadPatchState();
  const patch = _patchState.patches.find((p) => p.id === patchId);
  if (!patch || !patch.backupFile) return { ok: false, error: "Backup not found for patch" };
  const target = resolveSafeSrcFile(patch.targetFile);
  const absBak = path.resolve(DASHBOARD_ROOT, patch.backupFile);
  if (!target || !fs.existsSync(absBak)) return { ok: false, error: "Backup file missing on disk" };
  fs.writeFileSync(target.abs, fs.readFileSync(absBak, "utf8"), "utf8");
  patch.status = "ROLLED_BACK";
  patch.rolledBackAt = new Date().toISOString();
  patch.verifyResult = "Manually rolled back from backup";
  savePatchState();
  recordRuntimeEvent({
    category: "PATCH",
    source: "self-patcher",
    status: "ROLLBACK",
    ok: true,
    message: `Rolled back ${patch.id} on ${patch.targetFile}`,
  });
  return { ok: true, patch };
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
