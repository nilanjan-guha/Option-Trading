/**
 * Allowlisted Engineering Validation & Test Runner (agent_platform/tools/testing_tools.js)
 *
 * Strictly executes pre-approved checks (backend syntax, JSX/CSS checks, oxlint, vite build,
 * unit tests, and system audit) with ZERO NTFS directory junctions and ZERO raw shell injection.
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

export function runAllowlistedSyntaxCheck(relPaths = [], cwd = DASHBOARD_ROOT) {
  const safeCwd = validateAllowedCwd(cwd);
  const checked = [];
  const failures = [];

  for (const rel of relPaths) {
    const cleanRel = String(rel).replace(/^nse-dashboard\//, "");
    const abs = path.resolve(safeCwd, cleanRel);
    if (!abs.startsWith(safeCwd + path.sep) || !fs.existsSync(abs)) continue;

    if (/\.(js|mjs)$/i.test(cleanRel)) {
      try {
        execFileSync(process.execPath, ["--check", abs], { cwd: safeCwd, stdio: "pipe", timeout: 10_000 });
        checked.push(cleanRel);
      } catch (err) {
        failures.push({ file: cleanRel, error: err?.stderr?.toString("utf8") || err?.message || "syntax error" });
      }
    } else if (/\.json$/i.test(cleanRel)) {
      try {
        JSON.parse(fs.readFileSync(abs, "utf8"));
        checked.push(cleanRel);
      } catch (err) {
        failures.push({ file: cleanRel, error: `Invalid JSON: ${err?.message}` });
      }
    } else if (/\.css$/i.test(cleanRel)) {
      const css = fs.readFileSync(abs, "utf8");
      const openB = (css.match(/\{/g) || []).length;
      const closeB = (css.match(/\}/g) || []).length;
      if (openB !== closeB) failures.push({ file: cleanRel, error: `Unbalanced CSS braces (${openB} vs ${closeB})` });
      else checked.push(cleanRel);
    } else if (/\.jsx$/i.test(cleanRel)) {
      // Run installed client oxlint directly on the modified JSX file (works across worktrees cleanly!)
      const oxlintBin = path.join(DASHBOARD_ROOT, "client", "node_modules", "oxlint", "bin", "oxlint");
      if (fs.existsSync(oxlintBin)) {
        try {
          execFileSync(process.execPath, [oxlintBin, abs], { cwd: safeCwd, stdio: "pipe", timeout: 15_000 });
          checked.push(cleanRel);
        } catch (err) {
          failures.push({ file: cleanRel, error: err?.stderr?.toString("utf8") || err?.stdout?.toString("utf8") || "oxlint JSX failed" });
        }
      } else {
        checked.push(cleanRel);
      }
    }
  }
  return { ok: failures.length === 0, checked, failures };
}

export function runAllowlistedFrontendChecks({ cwd = DASHBOARD_ROOT, includeBuild = true } = {}) {
  const safeCwd = validateAllowedCwd(cwd);
  const clientDir = path.join(safeCwd, "client");
  if (!fs.existsSync(clientDir)) return { ok: true, skipped: true };

  const out = [];
  const oxlintBin = path.join(DASHBOARD_ROOT, "client", "node_modules", "oxlint", "bin", "oxlint");
  if (fs.existsSync(oxlintBin)) {
    try {
      const lintRes = execFileSync(process.execPath, [oxlintBin, "src"], { cwd: clientDir, stdio: "pipe", timeout: 20_000 }).toString("utf8");
      out.push(`oxlint PASS: ${lintRes.trim().slice(-240)}`);
    } catch (err) {
      return { ok: false, output: `${err?.stdout?.toString("utf8") || ""}\n${err?.stderr?.toString("utf8") || ""}`, error: "oxlint failed" };
    }
  }

  if (includeBuild) {
    const localVite = path.join(clientDir, "node_modules", "vite", "bin", "vite.js");
    const sharedVite = path.join(DASHBOARD_ROOT, "client", "node_modules", "vite", "bin", "vite.js");
    const viteBin = fs.existsSync(localVite) ? localVite : sharedVite;
    if (fs.existsSync(viteBin)) {
      try {
        const sharedNodeModules = path.join(DASHBOARD_ROOT, "client", "node_modules");
        const nodePathEnv = [
          path.join(clientDir, "node_modules"),
          sharedNodeModules,
          process.env.NODE_PATH || "",
        ].filter(Boolean).join(path.delimiter);
        const buildRes = execFileSync(process.execPath, [viteBin, "build", "--outDir", path.join(clientDir, "dist")], {
          cwd: clientDir,
          env: { ...process.env, NODE_PATH: nodePathEnv },
          stdio: "pipe",
          timeout: 45_000,
        }).toString("utf8");
        out.push(`vite build PASS (cwd=${clientDir}): ${buildRes.trim().slice(-240)}`);
      } catch (err) {
        return { ok: false, output: `${err?.stdout?.toString("utf8") || ""}\n${err?.stderr?.toString("utf8") || ""}`, error: "vite build failed" };
      }
    }
  }
  return { ok: true, output: out.join("\n") };
}

export function runAllowlistedAudit({ cwd = DASHBOARD_ROOT, includeVite = false } = {}) {
  const safeCwd = validateAllowedCwd(cwd);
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
