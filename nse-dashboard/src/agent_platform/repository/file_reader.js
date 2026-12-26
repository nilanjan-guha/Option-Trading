/**
 * Path-Bounded Safe Repository File Reader & Tree Lister (agent_platform/repository/file_reader.js)
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { classifyPathRisk, normalizeDashboardRelPath } from "../policy_engine.js";
import { buildWholeProjectIndex, DASHBOARD_ROOT, REPO_ROOT } from "./project_indexer.js";

const ROOT_LEVEL_MODULES = ["freellmapi/", "Moneycontrol_api/", "fii-dii-activity-api/", "nse-mcp/", "ml_service/", ".github/", "docs/", "scripts/"];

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
  const isRootScoped =
    (norm.startsWith("scripts/") && !fs.existsSync(path.join(resolvedBase, norm)) && fs.existsSync(path.join(effectiveRepoRoot, "scripts"))) ||
    ROOT_LEVEL_MODULES.filter((m) => m !== "scripts/").some((m) => norm.startsWith(m)) ||
    norm === ".gitignore" ||
    norm === ".gitmodules";
  const root = isRootScoped ? effectiveRepoRoot : resolvedBase;
  const abs = path.resolve(root, norm);
  if (!abs.startsWith(root + path.sep) && abs !== root) {
    return { ok: false, error: "Path escapes repository root boundary", risk };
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

export function readRepoFile(rawPath, { startLine = 1, endLine = 150, baseRoot = DASHBOARD_ROOT } = {}) {
  const resolved = resolveSafeRepoPath(rawPath, baseRoot);
  if (!resolved.ok) return resolved;
  if (!fs.existsSync(resolved.absPath)) {
    return { ok: false, error: `File not found: ${resolved.relPath}` };
  }
  const raw = fs.readFileSync(resolved.absPath, "utf8");
  const lines = raw.split(/\r?\n/);
  const s = Math.max(1, Math.min(lines.length, Number(startLine) || 1));
  const e = Math.max(s, Math.min(lines.length, Number(endLine) || Math.min(lines.length, s + 149)));
  const numbered = lines.slice(s - 1, e).map((ln, idx) => `${s + idx}: ${ln}`).join("\n");
  const sha256 = crypto.createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 16);
  return {
    ok: true,
    relPath: resolved.relPath,
    startLine: s,
    endLine: e,
    totalLines: lines.length,
    sha256,
    riskLevel: resolved.risk.riskLevel,
    isProtected: resolved.risk.isProtected,
    content: numbered,
  };
}
