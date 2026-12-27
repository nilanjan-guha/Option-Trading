/**
 * Allowlisted Engineering Validation & Test Runner (agent_platform/tools/testing_tools.js)
 *
 * Strictly executes pre-approved checks (backend syntax, JSX/TS/CSS/Python syntax, oxlint,
 * Vitest, Vite build, Python ML unittest, Node unit tests, and system audit).
 * CRITICAL HONESTY RULE: Missing required binaries or test directories MUST return
 * `{ ok: false, status: "NOT_VERIFIED" }` — NEVER a fake `PASS`!
 */

import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { DASHBOARD_ROOT, REPO_ROOT } from "../repository/project_indexer.js";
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

function effectiveRepoRootFor(safeCwd) {
  return safeCwd === DASHBOARD_ROOT ? REPO_ROOT : path.dirname(safeCwd);
}

function resolveAbsTarget(safeCwd, cleanRel) {
  const repoRoot = effectiveRepoRootFor(safeCwd);
  const isRootFile = ["ml_service/", ".github/", "docs/", "freellmapi/", "Moneycontrol_api/", "fii-dii-activity-api/", "nse-mcp/"].some((p) => cleanRel.startsWith(p));
  const base = isRootFile ? repoRoot : safeCwd;
  const abs = path.resolve(base, cleanRel);
  if (!abs.startsWith(base + path.sep)) return null;
  return abs;
}

function findPythonBinary() {
  for (const bin of ["python", "python3", "py"]) {
    try {
      execFileSync(bin, ["--version"], { stdio: "pipe", timeout: 4000 });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

export function runAllowlistedSyntaxCheck(relPaths = [], cwd = DASHBOARD_ROOT, { deletedFiles = [] } = {}) {
  const safeCwd = validateAllowedCwd(cwd);
  const deletedSet = new Set((deletedFiles || []).map((f) => String(f || "").replace(/^nse-dashboard\//, "")));
  const checked = [];
  const failures = [];
  const notVerified = [];

  for (const rel of relPaths) {
    const cleanRel = String(rel).replace(/^nse-dashboard\//, "");
    const abs = resolveAbsTarget(safeCwd, cleanRel);
    if (deletedSet.has(cleanRel)) {
      if (!abs || !fs.existsSync(abs)) {
        checked.push(`deleted:${cleanRel}`);
      } else {
        failures.push({ file: cleanRel, error: `Expected deleted file still exists: ${cleanRel}` });
      }
      continue;
    }
    if (!abs || !fs.existsSync(abs)) {
      notVerified.push({ file: cleanRel, status: "NOT_VERIFIED", error: `Target missing: ${cleanRel}` });
      continue;
    }

    if (/\.(js|mjs|cjs)$/i.test(cleanRel)) {
      try {
        execFileSync(process.execPath, ["--check", abs], { cwd: safeCwd, stdio: "pipe", timeout: 10_000 });
        checked.push(cleanRel);
      } catch (err) {
        failures.push({ file: cleanRel, error: err?.stderr?.toString("utf8") || err?.message || "syntax error" });
      }
    } else if (/\.py$/i.test(cleanRel)) {
      const pyBin = findPythonBinary();
      if (!pyBin) {
        notVerified.push({ file: cleanRel, status: "NOT_VERIFIED", error: "Python interpreter not found for py_compile" });
        continue;
      }
      try {
        execFileSync(pyBin, ["-m", "py_compile", abs], { cwd: effectiveRepoRootFor(safeCwd), stdio: "pipe", timeout: 12_000 });
        checked.push(cleanRel);
      } catch (err) {
        failures.push({ file: cleanRel, error: err?.stderr?.toString("utf8") || err?.message || "Python syntax error" });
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
    } else if (/\.(jsx|ts|tsx)$/i.test(cleanRel)) {
      const oxlintBin = path.join(DASHBOARD_ROOT, "client", "node_modules", "oxlint", "bin", "oxlint");
      if (!fs.existsSync(oxlintBin)) {
        notVerified.push({ file: cleanRel, status: "NOT_VERIFIED", error: "Required oxlint binary missing — cannot verify JSX/TS" });
        continue;
      }
      try {
        execFileSync(process.execPath, [oxlintBin, abs], { cwd: safeCwd, stdio: "pipe", timeout: 15_000 });
        checked.push(cleanRel);
      } catch (err) {
        failures.push({ file: cleanRel, error: err?.stderr?.toString("utf8") || err?.stdout?.toString("utf8") || "oxlint JSX/TS failed" });
      }
    } else if (/\.(yml|yaml)$/i.test(cleanRel)) {
      const yml = fs.readFileSync(abs, "utf8");
      if (!yml.trim() || /\t/.test(yml)) {
        failures.push({ file: cleanRel, error: `Invalid YAML (empty or contains tabs): ${cleanRel}` });
      } else {
        checked.push(cleanRel);
      }
    } else {
      notVerified.push({ file: cleanRel, status: "NOT_VERIFIED", error: `Unsupported file type for syntax verification: ${cleanRel}` });
    }
  }
  const ok = failures.length === 0 && notVerified.length === 0;
  return {
    ok,
    status: ok ? "PASS" : (failures.length > 0 ? "FAILED" : "NOT_VERIFIED"),
    checked,
    failures: [...failures, ...notVerified],
    notVerified,
  };
}

export function runAllowlistedFrontendChecks({ cwd = DASHBOARD_ROOT, includeBuild = true, includeTests = false } = {}) {
  const safeCwd = validateAllowedCwd(cwd);
  const clientDir = path.join(safeCwd, "client");
  if (!fs.existsSync(clientDir)) {
    return { ok: false, status: "NOT_VERIFIED", skipped: true, error: `Required client directory missing: ${clientDir}` };
  }

  const out = [];
  const oxlintBin = path.join(DASHBOARD_ROOT, "client", "node_modules", "oxlint", "bin", "oxlint");
  if (!fs.existsSync(oxlintBin)) {
    return { ok: false, status: "NOT_VERIFIED", skipped: true, error: "Required oxlint binary missing" };
  }
  try {
    const lintRes = execFileSync(process.execPath, [oxlintBin, "src"], { cwd: clientDir, stdio: "pipe", timeout: 20_000 }).toString("utf8");
    out.push(`oxlint PASS: ${lintRes.trim().slice(-240)}`);
  } catch (err) {
    return { ok: false, status: "FAILED", output: `${err?.stdout?.toString("utf8") || ""}\n${err?.stderr?.toString("utf8") || ""}`, error: "oxlint failed" };
  }

  const sharedNodeModules = path.join(DASHBOARD_ROOT, "client", "node_modules");
  const nodePathEnv = [
    path.join(clientDir, "node_modules"),
    sharedNodeModules,
    process.env.NODE_PATH || "",
  ].filter(Boolean).join(path.delimiter);

  if (includeTests) {
    const localVitest = path.join(clientDir, "node_modules", "vitest", "vitest.mjs");
    const sharedVitest = path.join(sharedNodeModules, "vitest", "vitest.mjs");
    const vitestBin = fs.existsSync(localVitest) ? localVitest : sharedVitest;
    if (!fs.existsSync(vitestBin)) {
      return { ok: false, status: "NOT_VERIFIED", skipped: true, error: "Required Vitest runner missing" };
    }
    try {
      const testRes = execFileSync(process.execPath, [vitestBin, "run"], {
        cwd: clientDir,
        env: { ...process.env, NODE_PATH: nodePathEnv },
        stdio: "pipe",
        timeout: 60_000,
      }).toString("utf8");
      out.push(`vitest PASS: ${testRes.trim().slice(-280)}`);
    } catch (err) {
      return { ok: false, status: "FAILED", output: `${err?.stdout?.toString("utf8") || ""}\n${err?.stderr?.toString("utf8") || ""}`, error: "vitest failed" };
    }
  }

  if (includeBuild) {
    const localVite = path.join(clientDir, "node_modules", "vite", "bin", "vite.js");
    const sharedVite = path.join(sharedNodeModules, "vite", "bin", "vite.js");
    const viteBin = fs.existsSync(localVite) ? localVite : sharedVite;
    if (!fs.existsSync(viteBin)) {
      return { ok: false, status: "NOT_VERIFIED", skipped: true, error: "Required Vite binary missing" };
    }
    try {
      const buildRes = execFileSync(process.execPath, [viteBin, "build", "--outDir", path.join(clientDir, "dist")], {
        cwd: clientDir,
        env: { ...process.env, NODE_PATH: nodePathEnv },
        stdio: "pipe",
        timeout: 60_000,
      }).toString("utf8");
      out.push(`vite build PASS (cwd=${clientDir}): ${buildRes.trim().slice(-240)}`);
    } catch (err) {
      return { ok: false, status: "FAILED", output: `${err?.stdout?.toString("utf8") || ""}\n${err?.stderr?.toString("utf8") || ""}`, error: "vite build failed" };
    }
  }
  return { ok: true, status: "PASS", output: out.join("\n") };
}

export function runAllowlistedPythonChecks({ cwd = DASHBOARD_ROOT } = {}) {
  const safeCwd = validateAllowedCwd(cwd);
  const repoRoot = effectiveRepoRootFor(safeCwd);
  const mlDir = path.join(repoRoot, "ml_service");
  const mlTestsDir = path.join(mlDir, "tests");
  if (!fs.existsSync(mlDir) || !fs.existsSync(mlTestsDir)) {
    return { ok: false, status: "NOT_VERIFIED", skipped: true, error: "Required ml_service/tests directory missing" };
  }
  const pyBin = findPythonBinary();
  if (!pyBin) {
    return { ok: false, status: "NOT_VERIFIED", skipped: true, error: "Python interpreter missing — ml_service NOT VERIFIED" };
  }
  const t0 = Date.now();
  try {
    const pyFiles = fs.readdirSync(mlDir).filter((f) => f.endsWith(".py")).map((f) => path.join(mlDir, f));
    if (pyFiles.length) {
      execFileSync(pyBin, ["-m", "py_compile", ...pyFiles], { cwd: repoRoot, stdio: "pipe", timeout: 15_000 });
    }
    const out = execFileSync(pyBin, ["-m", "unittest", "discover", "-s", "ml_service/tests", "-v"], {
      cwd: repoRoot,
      stdio: "pipe",
      timeout: 45_000,
    }).toString("utf8");
    return { ok: true, status: "PASS", durationMs: Date.now() - t0, output: out.slice(-2000) };
  } catch (err) {
    const out = `${err?.stdout?.toString("utf8") || ""}\n${err?.stderr?.toString("utf8") || ""}`.trim();
    return { ok: false, status: "FAILED", durationMs: Date.now() - t0, output: out.slice(-2000), error: err?.message || "Python ML tests failed" };
  }
}

export function runAllowlistedAudit({ cwd = DASHBOARD_ROOT, includeVite = false } = {}) {
  const safeCwd = validateAllowedCwd(cwd);
  const auditScript = path.join(safeCwd, "scripts", "system_audit.mjs");
  if (!fs.existsSync(auditScript)) {
    return { ok: false, status: "NOT_VERIFIED", skipped: true, durationMs: 0, output: "Missing scripts/system_audit.mjs", error: "Required audit script missing" };
  }
  const args = [auditScript];
  if (!includeVite) args.push("--no-vite");
  const t0 = Date.now();
  try {
    const out = execFileSync(process.execPath, args, { cwd: safeCwd, stdio: "pipe", timeout: 120_000 }).toString("utf8");
    return { ok: true, status: "PASS", durationMs: Date.now() - t0, output: out.slice(-2400) };
  } catch (err) {
    const out = `${err?.stdout?.toString("utf8") || ""}\n${err?.stderr?.toString("utf8") || ""}`.trim();
    return { ok: false, status: "FAILED", durationMs: Date.now() - t0, output: out.slice(-2400), error: err?.message || "Audit failed" };
  }
}

export function runAllowlistedUnitTests({ cwd = DASHBOARD_ROOT } = {}) {
  const safeCwd = validateAllowedCwd(cwd);
  const testsDir = path.join(safeCwd, "tests");
  if (!fs.existsSync(testsDir)) {
    return { ok: false, status: "NOT_VERIFIED", skipped: true, durationMs: 0, output: "Missing tests/ directory", error: "Required tests/ directory missing" };
  }
  const testFiles = fs.readdirSync(testsDir).filter((f) => f.endsWith(".test.mjs")).map((f) => path.join(testsDir, f));
  if (!testFiles.length) {
    return { ok: false, status: "NOT_VERIFIED", skipped: true, durationMs: 0, output: "No *.test.mjs files", error: "No *.test.mjs files found" };
  }
  const t0 = Date.now();
  try {
    const out = execFileSync(process.execPath, ["--test", ...testFiles], {
      cwd: safeCwd,
      stdio: "pipe",
      timeout: 60_000,
      env: { ...process.env, NSE_NESTED_TEST: "1" },
    }).toString("utf8");
    return { ok: true, status: "PASS", durationMs: Date.now() - t0, output: out.slice(-2000) };
  } catch (err) {
    const out = `${err?.stdout?.toString("utf8") || ""}\n${err?.stderr?.toString("utf8") || ""}`.trim();
    return { ok: false, status: "FAILED", durationMs: Date.now() - t0, output: out.slice(-2000), error: err?.message || "Unit test failure" };
  }
}

/**
 * Run targeted verification across every area touched by a task.
 * Missing required suites return NOT_VERIFIED (`ok: false`), never PASS.
 */
export function runTargetedVerificationSuite({
  touchedFiles = [],
  deletedFiles = [],
  cwd = DASHBOARD_ROOT,
  includeVite = true,
  includeClientTests = false,
  includeAudit = true,
} = {}) {
  const files = (touchedFiles || []).map((f) => String(f || "").replace(/^nse-dashboard\//, ""));
  const touchesFrontend = files.some((f) => f.toLowerCase().startsWith("client/"));
  const touchesPython = files.some((f) => f.toLowerCase().startsWith("ml_service/") || f.toLowerCase().endsWith(".py"));
  const touchesBackendOrCore = files.some((f) => /^(src|scripts|tests)\//i.test(f) || /^package\.json$/i.test(f)) || (!touchesFrontend && !touchesPython);

  const syntax = runAllowlistedSyntaxCheck(files, cwd, { deletedFiles });
  const frontend = syntax.ok && touchesFrontend
    ? runAllowlistedFrontendChecks({ cwd, includeBuild: includeVite, includeTests: includeClientTests })
    : { ok: true, status: "NOT_APPLICABLE", skipped: true };
  const python = syntax.ok && touchesPython
    ? runAllowlistedPythonChecks({ cwd })
    : { ok: true, status: "NOT_APPLICABLE", skipped: true };
  const unit = syntax.ok && touchesBackendOrCore
    ? runAllowlistedUnitTests({ cwd })
    : { ok: true, status: "NOT_APPLICABLE", skipped: true };
  const audit = includeAudit && syntax.ok && frontend.ok && python.ok && unit.ok
    ? runAllowlistedAudit({ cwd, includeVite: false })
    : (includeAudit ? { ok: false, status: "NOT_VERIFIED", skipped: true, error: "Skipped audit due to prior check failure" } : { ok: true, status: "NOT_APPLICABLE", skipped: true });

  const checks = [syntax, frontend, python, unit, audit];
  const hasFailure = checks.some((c) => !c.ok && c.status === "FAILED");
  const hasNotVerified = checks.some((c) => !c.ok && c.status === "NOT_VERIFIED");
  const ok = Boolean(syntax.ok && frontend.ok && python.ok && unit.ok && audit.ok);

  return {
    ok,
    status: ok ? "PASS" : (hasFailure ? "FAILED" : (hasNotVerified ? "NOT_VERIFIED" : "FAILED")),
    areas: { touchesFrontend, touchesPython, touchesBackendOrCore },
    syntax,
    frontend,
    python,
    unit,
    audit,
  };
}
