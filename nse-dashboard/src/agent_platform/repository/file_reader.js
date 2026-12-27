/**
 * Path-Bounded Safe Repository File Reader & Tree Lister (agent_platform/repository/file_reader.js)
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { classifyPathRisk, normalizeDashboardRelPath } from "../policy_engine.js";
import { buildWholeProjectIndex, DASHBOARD_ROOT, REPO_ROOT } from "./project_indexer.js";

const ROOT_LEVEL_MODULES = ["freellmapi/", "Moneycontrol_api/", "fii-dii-activity-api/", "nse-mcp/", "ml_service/", ".github/", "docs/", "scripts/"];
const MAX_READ_BYTES = 512 * 1024;
const MAX_READ_LINES = 400;

function isInsideRealRoot(candidateRealPath, rootRealPath) {
  const cand = process.platform === "win32" ? candidateRealPath.toLowerCase() : candidateRealPath;
  const root = process.platform === "win32" ? rootRealPath.toLowerCase() : rootRealPath;
  return cand === root || cand.startsWith(root + path.sep);
}

export function resolveSafeRepoPath(rawPath = "", baseRoot = DASHBOARD_ROOT) {
  const norm = normalizeDashboardRelPath(rawPath);
  const risk = classifyPathRisk(norm);
  if (!risk.allowed) return { ok: false, error: risk.reason, risk };

  // Root-level modules, ml_service/, docs/ & .github/ live directly under the effective repo/worktree root
  // (NEVER leaking back to original REPO_ROOT when operating inside an isolated Git worktree!)
  const resolvedBase = path.resolve(baseRoot || DASHBOARD_ROOT);
  const effectiveRepoRoot = path.basename(resolvedBase) === "nse-dashboard"
    ? path.dirname(resolvedBase)
    : REPO_ROOT;
  const normLc = norm.toLowerCase();
  const isRootScoped =
    (normLc.startsWith("scripts/") && !fs.existsSync(path.join(resolvedBase, norm)) && fs.existsSync(path.join(effectiveRepoRoot, "scripts"))) ||
    ROOT_LEVEL_MODULES.filter((m) => m !== "scripts/").some((m) => normLc.startsWith(m.toLowerCase())) ||
    normLc === ".gitignore" ||
    normLc === ".gitmodules";
  const root = isRootScoped ? effectiveRepoRoot : resolvedBase;
  const abs = path.resolve(root, norm);
  if (!isInsideRealRoot(abs, root)) {
    return { ok: false, error: "Path escapes repository root boundary", risk };
  }

  try {
    if (fs.existsSync(root)) {
      if (fs.lstatSync(root).isSymbolicLink()) {
        return { ok: false, error: "Repository root cannot be a symlink", risk };
      }
      const realRoot = fs.realpathSync(root);
      if (fs.existsSync(abs)) {
        if (fs.lstatSync(abs).isSymbolicLink()) {
          return { ok: false, error: "Symlinks are blocked by repository boundary policy", risk };
        }
        const realAbs = fs.realpathSync(abs);
        if (!isInsideRealRoot(realAbs, realRoot)) {
          return { ok: false, error: "Symlink escapes repository root boundary", risk };
        }
      }
      // Walk existing directories strictly between abs and root to catch symlinks inside root.
      let cur = path.dirname(abs);
      while (cur && isInsideRealRoot(cur, root)) {
        if (fs.existsSync(cur)) {
          if (fs.lstatSync(cur).isSymbolicLink()) {
            return { ok: false, error: "Parent symlink escapes repository root boundary", risk };
          }
          const realCur = fs.realpathSync(cur);
          if (!isInsideRealRoot(realCur, realRoot)) {
            return { ok: false, error: "Parent symlink escapes repository root boundary", risk };
          }
        }
        if (cur.toLowerCase() === root.toLowerCase()) break;
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
      }
    }
  } catch (err) {
    return { ok: false, error: err?.message || "Failed resolving real repository path", risk };
  }

  return { ok: true, relPath: norm, absPath: abs, risk, rootUsed: root };
}

export function listRepoTree({ prefix = "", kind = null, limit = 150 } = {}) {
  const idx = buildWholeProjectIndex();
  const pfx = String(prefix || "").trim().replace(/\\/g, "/");
  return idx.files
    .filter((f) => (!pfx || f.relPath.startsWith(pfx)) && (!kind || f.kind === kind))
    .slice(0, limit)
    .map(({ relPath, kind: k, lines, symbols, riskLevel, isProtected }) => ({
      relPath,
      kind: k,
      lines,
      symbols: symbols.slice(0, 8),
      riskLevel,
      isProtected,
    }));
}

export function readRepoFile(rawPath, { startLine = 1, endLine = 150, baseRoot = DASHBOARD_ROOT, numberedLines = true } = {}) {
  const resolved = resolveSafeRepoPath(rawPath, baseRoot);
  if (!resolved.ok) return resolved;
  if (!fs.existsSync(resolved.absPath)) {
    return { ok: false, error: `File not found: ${resolved.relPath}` };
  }
  const st = fs.statSync(resolved.absPath);
  if (st.size > MAX_READ_BYTES) {
    return { ok: false, error: `File exceeds bounded read limit (${st.size} > ${MAX_READ_BYTES} bytes)` };
  }
  const raw = fs.readFileSync(resolved.absPath, "utf8");
  const lines = raw.split(/\r?\n/);
  const s = Math.max(1, Math.min(lines.length, Number(startLine) || 1));
  const reqEnd = Number(endLine) || (s + 149);
  const cappedEnd = Math.min(lines.length, Math.max(s, Math.min(reqEnd, s + MAX_READ_LINES - 1)));
  const slice = lines.slice(s - 1, cappedEnd);
  const content = numberedLines
    ? slice.map((ln, idx) => `${s + idx}: ${ln}`).join("\n")
    : slice.join("\n");
  const sha256 = crypto.createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 16);
  return {
    ok: true,
    relPath: resolved.relPath,
    startLine: s,
    endLine: cappedEnd,
    totalLines: lines.length,
    sha256,
    riskLevel: resolved.risk.riskLevel,
    isProtected: resolved.risk.isProtected,
    content,
  };
}
