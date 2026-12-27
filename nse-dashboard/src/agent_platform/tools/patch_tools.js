/**
 * Multi-File Atomic Patching (CREATE / UPDATE / RENAME / DELETE) & Base-Hash Landing Service
 * (agent_platform/tools/patch_tools.js)
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { appendAuditLog, authorizePatchServiceCall, classifyPathRisk, isImmutableSecurityPath } from "../policy_engine.js";
import { resolveSafeRepoPath } from "../repository/file_reader.js";
import { captureBaseFileHashes, checkWorkingTreeSafety } from "../repository/git_manager.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";

const TASK_BACKUP_DIR = path.join(DASHBOARD_ROOT, "data", "automation", "task_backups");

const ALLOWED_CREATE_ROOTS = ["src/", "client/src/", "tests/", "scripts/", "docs/", "ml_service/"];

const PROTECTED_DIRS = new Set([
  "", ".", "src", "client", "client/src", "client/src/views", "client/src/components",
  "data", "tests", "scripts", "docs", "ml_service", ".git", ".github", "node_modules", "client/node_modules",
  "src/core", "src/market", "src/trading", "src/learning",
  "src/agent_platform", "src/automation_agents", "src/workforce", "src/mcp",
]);

function isProtectedDirectory(relPath = "") {
  const norm = String(relPath || "").replace(/\\/g, "/").replace(/^nse-dashboard\//i, "").replace(/^\/+|\/+$/g, "").toLowerCase();
  return PROTECTED_DIRS.has(norm);
}

function replaceEolAware(originalText, findExact, replaceWith) {
  const usesCrlf = originalText.includes("\r\n");
  const normOrig = originalText.replace(/\r\n/g, "\n");
  const normFind = String(findExact || "").replace(/\r\n/g, "\n");
  const normRepl = String(replaceWith ?? "").replace(/\r\n/g, "\n");
  const occ = normFind ? normOrig.split(normFind).length - 1 : 0;
  if (occ !== 1) return { ok: false, occ, updated: null };
  let updated = normOrig.replace(normFind, normRepl);
  if (usesCrlf) updated = updated.replace(/\n/g, "\r\n");
  return { ok: true, occ: 1, updated };
}

/**
 * Apply multi-file edits (create, update, rename, delete) inside an isolated Git worktree.
 * Unlimited edit batch count within repo safety policy.
 */
export function applyEditsInWorktree(edits = [], worktreeDashboardPath) {
  if (!Array.isArray(edits) || !edits.length) {
    return { ok: false, error: "No edits provided" };
  }
  const applied = [];
  const rollbackBuf = [];

  try {
    for (const ed of edits) {
      const op = String(ed.op || "update").toLowerCase();
      const target = resolveSafeRepoPath(ed.targetFile, worktreeDashboardPath);
      if (!target.ok) throw new Error(target.error || `Blocked path: ${ed.targetFile}`);
      if (isImmutableSecurityPath(target.relPath)) {
        throw new Error(`Refusing to modify immutable security path: ${target.relPath}`);
      }

      if (op === "create") {
        if (!ALLOWED_CREATE_ROOTS.some((p) => target.relPath.toLowerCase().startsWith(p))) {
          throw new Error(`Refusing to create file outside approved project roots: ${target.relPath}`);
        }
        if (fs.existsSync(target.absPath)) throw new Error(`File already exists for create: ${target.relPath}`);
        const content = String(ed.content ?? ed.replaceWith ?? "");
        fs.mkdirSync(path.dirname(target.absPath), { recursive: true });
        rollbackBuf.push({ kind: "delete_created", absPath: target.absPath });
        fs.writeFileSync(target.absPath, content, "utf8");
        applied.push({
          op: "create",
          relPath: target.relPath,
          riskLevel: target.risk.riskLevel,
          isProtected: target.risk.isProtected,
          content,
          explanation: String(ed.explanation || `Create ${target.relPath}`),
        });
      } else if (op === "delete_dir") {
        if (isProtectedDirectory(target.relPath)) {
          throw new Error(`Refusing to delete protected directory: ${target.relPath}`);
        }
        if (!fs.existsSync(target.absPath)) throw new Error(`Missing directory for delete_dir: ${target.relPath}`);
        if (!fs.statSync(target.absPath).isDirectory()) throw new Error(`Target is not a directory: ${target.relPath}`);
        const remaining = fs.readdirSync(target.absPath);
        if (remaining.length > 0) {
          throw new Error(`Directory not empty (${remaining.length} entries left): ${target.relPath} — delete contained files first in the same batch.`);
        }
        rollbackBuf.push({ kind: "recreate_dir", absPath: target.absPath });
        fs.rmdirSync(target.absPath);
        applied.push({
          op: "delete_dir",
          relPath: target.relPath,
          riskLevel: target.risk.riskLevel,
          isProtected: target.risk.isProtected,
          explanation: String(ed.explanation || `Delete empty directory ${target.relPath}`),
        });
      } else if (op === "delete") {
        if (!fs.existsSync(target.absPath)) throw new Error(`Missing file for delete: ${target.relPath}`);
        const original = fs.readFileSync(target.absPath, "utf8");
        rollbackBuf.push({ kind: "restore", absPath: target.absPath, original });
        fs.unlinkSync(target.absPath);
        applied.push({
          op: "delete",
          relPath: target.relPath,
          riskLevel: target.risk.riskLevel,
          isProtected: target.risk.isProtected,
          originalHash: crypto.createHash("sha256").update(original).digest("hex").slice(0, 16),
          explanation: String(ed.explanation || `Delete ${target.relPath}`),
        });
      } else if (op === "rename") {
        const dest = resolveSafeRepoPath(ed.newTargetFile || ed.toFile, worktreeDashboardPath);
        if (!dest.ok) throw new Error(dest.error || `Blocked rename destination`);
        if (isImmutableSecurityPath(dest.relPath)) {
          throw new Error(`Refusing rename targeting immutable security path: ${dest.relPath}`);
        }
        if (!fs.existsSync(target.absPath)) throw new Error(`Missing source file for rename: ${target.relPath}`);
        if (fs.existsSync(dest.absPath)) throw new Error(`Destination exists for rename: ${dest.relPath}`);
        const original = fs.readFileSync(target.absPath, "utf8");
        fs.mkdirSync(path.dirname(dest.absPath), { recursive: true });
        rollbackBuf.push({ kind: "undo_rename", srcAbs: target.absPath, destAbs: dest.absPath, original });
        fs.renameSync(target.absPath, dest.absPath);
        applied.push({
          op: "rename",
          relPath: dest.relPath,
          fromRelPath: target.relPath,
          riskLevel: dest.risk.isProtected || target.risk.isProtected ? "CRITICAL" : dest.risk.riskLevel,
          isProtected: dest.risk.isProtected || target.risk.isProtected,
          explanation: String(ed.explanation || `Rename ${target.relPath} -> ${dest.relPath}`),
        });
      } else {
        if (!ed.findExact || ed.findExact === ed.replaceWith) {
          throw new Error(`Invalid/empty findExact replacement for ${target.relPath}`);
        }
        if (!fs.existsSync(target.absPath)) throw new Error(`Missing worktree file ${target.relPath}`);
        const original = fs.readFileSync(target.absPath, "utf8");
        const rep = replaceEolAware(original, ed.findExact, ed.replaceWith);
        if (!rep.ok) throw new Error(`Expected exact 1 match in ${target.relPath}, found ${rep.occ}`);

        rollbackBuf.push({ kind: "restore", absPath: target.absPath, original });
        fs.writeFileSync(target.absPath, rep.updated, "utf8");
        applied.push({
          op: "update",
          relPath: target.relPath,
          riskLevel: target.risk.riskLevel,
          isProtected: target.risk.isProtected,
          findExact: ed.findExact,
          replaceWith: ed.replaceWith,
          explanation: String(ed.explanation || ""),
        });
      }
    }
    return { ok: true, edits: applied };
  } catch (err) {
    for (const rb of rollbackBuf.reverse()) {
      try {
        if (rb.kind === "delete_created" && fs.existsSync(rb.absPath)) fs.unlinkSync(rb.absPath);
        else if (rb.kind === "recreate_dir") fs.mkdirSync(rb.absPath, { recursive: true });
        else if (rb.kind === "restore") fs.writeFileSync(rb.absPath, rb.original, "utf8");
        else if (rb.kind === "undo_rename") {
          if (fs.existsSync(rb.destAbs)) fs.unlinkSync(rb.destAbs);
          fs.writeFileSync(rb.srcAbs, rb.original, "utf8");
        }
      } catch { /* ignore */ }
    }
    return { ok: false, error: err?.message || "Failed applying edits in worktree" };
  }
}

export function buildTaskDiffHash(edits = [], baseCommit = "", baseFileHashes = {}) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({
      baseCommit: String(baseCommit || ""),
      baseFileHashes: baseFileHashes || {},
      edits: (edits || []).map((e) => ({
        op: e.op || "update",
        f: e.relPath || e.targetFile,
        from: e.fromRelPath || null,
        a: e.findExact || null,
        b: e.replaceWith || e.content || null,
      })),
    }))
    .digest("hex")
    .slice(0, 16);
}

/**
 * Land worktree-verified edits into main working tree ONLY after:
 *   1. Main working tree dirty-file guard
 *   2. Exact baseFileHashes match (nothing drifted since Agent A reviewed diff!)
 *   3. Centralized hash-bound policy approval authorization
 */
export function landApprovedTaskEdits({ taskId, edits = [], baseCommit = "", baseFileHashes = null, operatorToken = null } = {}) {
  if (!Array.isArray(edits) || !edits.length) return { ok: false, error: "No edits to land" };

  if (!operatorToken) {
    return { ok: false, blocked: true, needsApproval: true, error: "Operator token required to authorize landing edits" };
  }
  const authPre = authorizePatchServiceCall({ action: "auto_toggle", operatorToken, persistAudit: true });
  if (!authPre.allowed) {
    return { ok: false, blocked: true, error: authPre.reason };
  }

  const touchedList = [...new Set(edits.flatMap((e) => [e.relPath || e.targetFile, e.fromRelPath].filter(Boolean)))];
  const dirtyGuard = checkWorkingTreeSafety(touchedList);
  if (!dirtyGuard.safeForDirectLanding) {
    return {
      ok: false,
      blocked: true,
      error: `Main working tree has unaccounted dirty edits on: ${dirtyGuard.conflictingDirty.join(", ")}`,
    };
  }

  if (baseFileHashes && typeof baseFileHashes === "object") {
    const currentHashes = captureBaseFileHashes(touchedList, DASHBOARD_ROOT);
    for (const rel of touchedList) {
      if (baseFileHashes[rel] && currentHashes[rel] !== baseFileHashes[rel]) {
        return {
          ok: false,
          blocked: true,
          error: `Base file hash drift on ${rel} (expected ${baseFileHashes[rel]}, got ${currentHashes[rel]}) — re-review required.`,
        };
      }
    }
  }

  const backups = [];
  const riskWarnings = [];

  for (const ed of edits) {
    const checkPaths = [ed.relPath || ed.targetFile, ed.fromRelPath].filter(Boolean);
    for (const rel of checkPaths) {
      const risk = classifyPathRisk(rel);
      if (!risk.allowed || isImmutableSecurityPath(risk.rel)) {
        return {
          ok: false,
          blocked: true,
          error: isImmutableSecurityPath(risk.rel)
            ? `Immutable security path cannot be landed: ${risk.rel}`
            : `Denied path ${rel}: ${risk.reason}`,
        };
      }
      riskWarnings.push(`${risk.rel}:${risk.riskLevel}`);
    }
  }

  fs.mkdirSync(TASK_BACKUP_DIR, { recursive: true });
  const written = [];
  try {
    for (const ed of edits) {
      const op = String(ed.op || "update").toLowerCase();
      const target = resolveSafeRepoPath(ed.relPath || ed.targetFile, DASHBOARD_ROOT);
      if (!target.ok) throw new Error(`Denied target ${ed.relPath}`);

      if (op === "create") {
        if (fs.existsSync(target.absPath)) throw new Error(`Target already exists: ${target.relPath}`);
        fs.mkdirSync(path.dirname(target.absPath), { recursive: true });
        backups.push({ kind: "delete_created", relPath: target.relPath, absPath: target.absPath });
        fs.writeFileSync(target.absPath, String(ed.content ?? ed.replaceWith ?? ""), "utf8");
        written.push(target.relPath);
      } else if (op === "delete_dir") {
        if (isProtectedDirectory(target.relPath)) throw new Error(`Refusing to delete protected directory: ${target.relPath}`);
        if (!fs.existsSync(target.absPath)) throw new Error(`Directory missing for delete_dir: ${target.relPath}`);
        const entries = fs.readdirSync(target.absPath);
        if (entries.length > 0) throw new Error(`Directory not empty: ${target.relPath}`);
        backups.push({ kind: "recreate_dir", relPath: target.relPath, absPath: target.absPath });
        fs.rmdirSync(target.absPath);
        written.push(`rmdir:${target.relPath}`);
      } else if (op === "delete") {
        if (!fs.existsSync(target.absPath)) throw new Error(`Target missing for delete: ${target.relPath}`);
        const original = fs.readFileSync(target.absPath, "utf8");
        const bakPath = path.join(TASK_BACKUP_DIR, `${taskId}_${target.relPath.replace(/[/\\]/g, "__")}.bak`);
        if (!fs.existsSync(bakPath)) fs.writeFileSync(bakPath, original, "utf8");
        backups.push({ kind: "restore", relPath: target.relPath, absPath: target.absPath, bakPath });
        fs.unlinkSync(target.absPath);
        written.push(target.relPath);
      } else if (op === "rename") {
        const src = resolveSafeRepoPath(ed.fromRelPath, DASHBOARD_ROOT);
        if (!src.ok || !fs.existsSync(src.absPath)) throw new Error(`Rename source missing: ${ed.fromRelPath}`);
        const original = fs.readFileSync(src.absPath, "utf8");
        const bakPath = path.join(TASK_BACKUP_DIR, `${taskId}_${src.relPath.replace(/[/\\]/g, "__")}.bak`);
        if (!fs.existsSync(bakPath)) fs.writeFileSync(bakPath, original, "utf8");
        fs.mkdirSync(path.dirname(target.absPath), { recursive: true });
        backups.push({ kind: "undo_rename", relPath: target.relPath, fromRelPath: src.relPath, absPath: target.absPath, srcAbsPath: src.absPath, bakPath });
        fs.renameSync(src.absPath, target.absPath);
        written.push(`${src.relPath}->${target.relPath}`);
      } else {
        if (!fs.existsSync(target.absPath)) throw new Error(`Target missing: ${target.relPath}`);
        const original = fs.readFileSync(target.absPath, "utf8");
        const rep = replaceEolAware(original, ed.findExact, ed.replaceWith);
        if (!rep.ok) throw new Error(`Main file changed since review (${target.relPath} matched ${rep.occ}x)`);
        const bakPath = path.join(TASK_BACKUP_DIR, `${taskId}_${target.relPath.replace(/[/\\]/g, "__")}.bak`);
        if (!fs.existsSync(bakPath)) fs.writeFileSync(bakPath, original, "utf8");
        backups.push({ kind: "restore", relPath: target.relPath, absPath: target.absPath, bakPath });
        fs.writeFileSync(target.absPath, rep.updated, "utf8");
        written.push(target.relPath);
      }
    }
    appendAuditLog({ type: "TASK_LANDED", source: taskId, ok: true, detail: `Landed ${written.length} change(s): ${riskWarnings.join(", ")}` }, true);
    return {
      ok: true,
      filesChanged: written,
      backups: backups.map(({ kind, relPath, fromRelPath, bakPath }) => ({ kind, relPath, fromRelPath, bakPath })),
    };
  } catch (err) {
    for (const b of backups.reverse()) {
      try {
        if (b.kind === "delete_created" && fs.existsSync(b.absPath)) fs.unlinkSync(b.absPath);
        else if (b.kind === "recreate_dir") fs.mkdirSync(b.absPath, { recursive: true });
        else if (b.kind === "undo_rename") {
          if (fs.existsSync(b.absPath)) fs.unlinkSync(b.absPath);
          fs.mkdirSync(path.dirname(b.srcAbsPath), { recursive: true });
          fs.writeFileSync(b.srcAbsPath, fs.readFileSync(b.bakPath, "utf8"), "utf8");
        } else if (b.bakPath && fs.existsSync(b.bakPath)) {
          fs.writeFileSync(b.absPath, fs.readFileSync(b.bakPath, "utf8"), "utf8");
        }
      } catch { /* ignore */ }
    }
    return { ok: false, error: err?.message || "Failed landing task edits" };
  }
}

export function rollbackLandedTaskEdits({ taskId, backups = [] } = {}) {
  const restored = [];
  for (const b of [...(backups || [])].reverse()) {
    try {
      if (!b?.relPath) continue;
      const target = resolveSafeRepoPath(b.relPath, DASHBOARD_ROOT);
      if (!target.ok) continue;
      if (b.kind === "delete_created") {
        if (fs.existsSync(target.absPath)) fs.unlinkSync(target.absPath);
        restored.push(`removed:${b.relPath}`);
      } else if (b.kind === "recreate_dir") {
        fs.mkdirSync(target.absPath, { recursive: true });
        restored.push(`recreated:${b.relPath}`);
      } else if (b.kind === "undo_rename" && b.fromRelPath && b.bakPath && fs.existsSync(b.bakPath)) {
        if (fs.existsSync(target.absPath)) fs.unlinkSync(target.absPath);
        const src = resolveSafeRepoPath(b.fromRelPath, DASHBOARD_ROOT);
        if (src.ok) {
          fs.mkdirSync(path.dirname(src.absPath), { recursive: true });
          fs.writeFileSync(src.absPath, fs.readFileSync(b.bakPath, "utf8"), "utf8");
          restored.push(`restored:${b.fromRelPath}`);
        }
      } else if (b.bakPath && fs.existsSync(b.bakPath)) {
        fs.mkdirSync(path.dirname(target.absPath), { recursive: true });
        fs.writeFileSync(target.absPath, fs.readFileSync(b.bakPath, "utf8"), "utf8");
        restored.push(b.relPath);
      }
    } catch { /* continue restoring remaining files */ }
  }
  appendAuditLog({ type: "TASK_ROLLED_BACK", source: taskId, ok: restored.length > 0, detail: `Restored ${restored.length} change(s)` }, true);
  return { ok: restored.length > 0, restored };
}
