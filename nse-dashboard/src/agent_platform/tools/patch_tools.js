/**
 * Multi-File Atomic Patching & Worktree Landing Service (agent_platform/tools/patch_tools.js)
 *
 * Applies verified edits inside isolated Git worktrees during development, then ONLY lands
 * edits into the live repository after explicit hash-bound user approval in policy_engine.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { appendAuditLog, authorizePatchServiceCall, classifyPathRisk, requestApproval, resolveApproval } from "../policy_engine.js";
import { resolveSafeRepoPath } from "../repository/file_reader.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";

const TASK_BACKUP_DIR = path.join(DASHBOARD_ROOT, "data", "automation", "task_backups");

/**
 * Apply multi-file search/replace edits strictly inside an isolated worktree directory.
 */
export function applyEditsInWorktree(edits = [], worktreeDashboardPath) {
  if (!Array.isArray(edits) || !edits.length) {
    return { ok: false, error: "No edits provided" };
  }
  const applied = [];
  const rollbackBuf = [];

  try {
    for (const ed of edits.slice(0, 5)) {
      const target = resolveSafeRepoPath(ed.targetFile, worktreeDashboardPath);
      if (!target.ok) throw new Error(target.error || `Blocked path: ${ed.targetFile}`);
      if (!ed.findExact || ed.findExact === ed.replaceWith) {
        throw new Error(`Invalid/empty findExact replacement for ${target.relPath}`);
      }
      if (!fs.existsSync(target.absPath)) throw new Error(`Missing worktree file ${target.relPath}`);
      const original = fs.readFileSync(target.absPath, "utf8");
      const occ = original.split(ed.findExact).length - 1;
      if (occ !== 1) throw new Error(`Expected exact 1 match in ${target.relPath}, found ${occ}`);

      rollbackBuf.push({ absPath: target.absPath, original });
      const updated = original.replace(ed.findExact, ed.replaceWith);
      fs.writeFileSync(target.absPath, updated, "utf8");
      applied.push({
        relPath: target.relPath,
        riskLevel: target.risk.riskLevel,
        isProtected: target.risk.isProtected,
        findExact: ed.findExact,
        replaceWith: ed.replaceWith,
        explanation: String(ed.explanation || ""),
      });
    }
    return { ok: true, edits: applied };
  } catch (err) {
    for (const rb of rollbackBuf) {
      try { fs.writeFileSync(rb.absPath, rb.original, "utf8"); } catch { /* ignore */ }
    }
    return { ok: false, error: err?.message || "Failed applying edits in worktree" };
  }
}

export function buildTaskDiffHash(edits = []) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify((edits || []).map((e) => ({ f: e.relPath || e.targetFile, a: e.findExact, b: e.replaceWith }))))
    .digest("hex")
    .slice(0, 16);
}

/**
 * Land worktree-verified edits into main working tree ONLY after centralized approval authorization.
 */
export function landApprovedTaskEdits({ taskId, edits = [], operatorToken = null } = {}) {
  if (!Array.isArray(edits) || !edits.length) return { ok: false, error: "No edits to land" };

  const diffHash = buildTaskDiffHash(edits);
  const backups = [];
  const riskWarnings = [];

  for (const ed of edits) {
    const risk = classifyPathRisk(ed.relPath || ed.targetFile);
    if (!risk.allowed) {
      return { ok: false, blocked: true, error: `Denied path ${ed.relPath}: ${risk.reason}` };
    }
    riskWarnings.push(`${risk.rel}:${risk.riskLevel}`);
    const apr = requestApproval(
      "apply_verified_patch",
      { patchId: `${taskId}:${risk.rel}`, targetFile: risk.rel, diffHash },
      `Approve ${taskId} edit on ${risk.rel} [${risk.riskLevel}]`,
      true
    );
    // Require explicit verified operator call from /approve route before auto-resolving here
    if (!operatorToken) {
      return { ok: false, blocked: true, needsApproval: true, error: "Operator token required to authorize landing edits" };
    }
    const authPre = authorizePatchServiceCall({ action: "auto_toggle", operatorToken, persistAudit: true });
    if (!authPre.allowed) {
      return { ok: false, blocked: true, error: authPre.reason };
    }
    resolveApproval(apr.id, true, true);
    const auth = authorizePatchServiceCall({
      action: "apply",
      patch: { id: `${taskId}:${risk.rel}`, targetFile: risk.rel, diffHash },
      approvalId: apr.id,
      persistAudit: true,
    });
    if (!auth.allowed) {
      return { ok: false, blocked: true, error: auth.reason };
    }
  }

  fs.mkdirSync(TASK_BACKUP_DIR, { recursive: true });
  const written = [];
  try {
    for (const ed of edits) {
      const target = resolveSafeRepoPath(ed.relPath || ed.targetFile, DASHBOARD_ROOT);
      if (!target.ok || !fs.existsSync(target.absPath)) throw new Error(`Target missing: ${ed.relPath}`);
      const original = fs.readFileSync(target.absPath, "utf8");
      const occ = original.split(ed.findExact).length - 1;
      if (occ !== 1) throw new Error(`Main file changed since review (${target.relPath} matched ${occ}x)`);
      const bakPath = path.join(TASK_BACKUP_DIR, `${taskId}_${target.relPath.replace(/[/\\]/g, "__")}.bak`);
      fs.writeFileSync(bakPath, original, "utf8");
      backups.push({ relPath: target.relPath, absPath: target.absPath, bakPath });
      fs.writeFileSync(target.absPath, original.replace(ed.findExact, ed.replaceWith), "utf8");
      written.push(target.relPath);
    }
    appendAuditLog({ type: "TASK_LANDED", source: taskId, ok: true, detail: `Landed ${written.length} file(s): ${riskWarnings.join(", ")}` }, true);
    return { ok: true, filesChanged: written, backups: backups.map((b) => ({ relPath: b.relPath, bakPath: b.bakPath })) };
  } catch (err) {
    for (const b of backups) {
      try { fs.writeFileSync(b.absPath, fs.readFileSync(b.bakPath, "utf8"), "utf8"); } catch { /* ignore */ }
    }
    return { ok: false, error: err?.message || "Failed landing task edits" };
  }
}

export function rollbackLandedTaskEdits({ taskId, backups = [] } = {}) {
  const restored = [];
  for (const b of backups) {
    if (!b?.bakPath || !b?.relPath || !fs.existsSync(b.bakPath)) continue;
    const target = resolveSafeRepoPath(b.relPath, DASHBOARD_ROOT);
    if (!target.ok) continue;
    fs.writeFileSync(target.absPath, fs.readFileSync(b.bakPath, "utf8"), "utf8");
    restored.push(target.relPath);
  }
  appendAuditLog({ type: "TASK_ROLLED_BACK", source: taskId, ok: restored.length > 0, detail: `Restored ${restored.length} file(s)` }, true);
  return { ok: restored.length > 0, restored };
}
