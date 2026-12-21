/**
 * Allowlisted Engineering Validation & Test Runner (agent_platform/tools/testing_tools.js)
 *
 * Strictly executes pre-approved validation targets using `execFileSync` (ZERO arbitrary shell!).
 * Restricted solely to DASHBOARD_ROOT or an active isolated agent worktree inside WORKTREE_BASE.
 */

import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";
import { WORKTREE_BASE } from "../repository/git_manager.js";

function validateAllowedCwd(cwd = DASHBOARD_ROOT) {
  const resolved = path.resolve(cwd || DASHBOARD_ROOT);
  const inMain = resolved === DASHBOARD_ROOT;
  const inWorktree = resolved.startsWith(WORKTREE_BASE + path.sep) && path.basename(resolved) === "nse-dashboard";
  if (!inMain && !inWorktree) {
    throw new Error(`Disallowed test CWD outside workspace: ${resolved}`);
  }
  return resolved;
}

/**
 * Isolation safety: NEVER symlink or junction node_modules into worktrees (Windows recursive cleanup hazard).
 * Worktree tests & audit run cleanly with pure Node built-in modules (`node:*`).
 */
export function ensureWorktreeNodeModulesJunction() {
  // Intentionally no-op for cross-platform safety
}

export function runAllowlistedSyntaxCheck(relPaths = [], cwd = DASHBOARD_ROOT) {
  const safeCwd = validateAllowedCwd(cwd);
  const checked = [];
  const failures = [];
  for (const rel of relPaths) {
    if (!/\.(js|mjs)$/i.test(rel)) continue;
    const cleanRel = String(rel).replace(/^nse-dashboard\//, "");
    const abs = path.resolve(safeCwd, cleanRel);
    if (!abs.startsWith(safeCwd + path.sep) || !fs.existsSync(abs)) continue;
    try {
      execFileSync(process.execPath, ["--check", abs], { cwd: safeCwd, stdio: "pipe", timeout: 10_000 });
      checked.push(cleanRel);
    } catch (err) {
      failures.push({ file: cleanRel, error: err?.stderr?.toString("utf8") || err?.message || "syntax error" });
    }
  }
  return { ok: failures.length === 0, checked, failures };
}

export function runAllowlistedAudit({ cwd = DASHBOARD_ROOT, includeVite = false } = {}) {
  const safeCwd = validateAllowedCwd(cwd);
  ensureWorktreeNodeModulesJunction(safeCwd);
  const args = [path.join(safeCwd, "scripts", "system_audit.mjs")];
  if (!includeVite) args.push("--no-vite");
  const t0 = Date.now();
  try {
    const out = execFileSync(process.execPath, args, { cwd: safeCwd, stdio: "pipe", timeout: 45_000 }).toString("utf8");
    return { ok: true, durationMs: Date.now() - t0, output: out.slice(-2400) };
  } catch (err) {
    const out = `${err?.stdout?.toString("utf8") || ""}\n${err?.stderr?.toString("utf8") || ""}`.trim();
    return { ok: false, durationMs: Date.now() - t0, output: out.slice(-2400), error: err?.message || "Audit failed" };
  }
}

export function runAllowlistedUnitTests({ cwd = DASHBOARD_ROOT } = {}) {
  const safeCwd = validateAllowedCwd(cwd);
  ensureWorktreeNodeModulesJunction(safeCwd);
  const testsDir = path.join(safeCwd, "tests");
  if (!fs.existsSync(testsDir)) return { ok: true, skipped: true, durationMs: 0, output: "No tests/ directory" };
  const testFiles = fs.readdirSync(testsDir).filter((f) => f.endsWith(".test.mjs")).map((f) => path.join(testsDir, f));
  if (!testFiles.length) return { ok: true, skipped: true, durationMs: 0, output: "No *.test.mjs files" };
  const t0 = Date.now();
  try {
    const out = execFileSync(process.execPath, ["--test", ...testFiles], {
      cwd: safeCwd,
      stdio: "pipe",
      timeout: 35_000,
      env: { ...process.env, NSE_NESTED_TEST: "1" },
    }).toString("utf8");
    return { ok: true, durationMs: Date.now() - t0, output: out.slice(-2000) };
  } catch (err) {
    const out = `${err?.stdout?.toString("utf8") || ""}\n${err?.stderr?.toString("utf8") || ""}`.trim();
    return { ok: false, durationMs: Date.now() - t0, output: out.slice(-2000), error: err?.message || "Unit test failure" };
  }
}
