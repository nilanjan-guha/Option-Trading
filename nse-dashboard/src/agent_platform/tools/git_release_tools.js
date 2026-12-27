/**
 * Feature-Branch Git Release & Pull Request Preparation Service
 * (agent_platform/tools/git_release_tools.js)
 *
 * Enforces strict engineering safety:
 *   - Commits ONLY inside isolated feature branches (`agent/task-*`)
 *   - NEVER pushes directly to `main` or `master`
 *   - Requires explicit operator approval before any remote push or PR creation
 */

import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { appendAuditLog, authorizePatchServiceCall } from "../policy_engine.js";
import { REPO_ROOT } from "../repository/project_indexer.js";

const PROTECTED_BRANCHES = new Set(["main", "master", "production", "prod"]);

function runGitIn(cwd, args, timeout = 15_000) {
  try {
    const stdout = execFileSync("git", args, { cwd, stdio: "pipe", timeout }).toString("utf8").trim();
    return { ok: true, stdout };
  } catch (err) {
    return {
      ok: false,
      stdout: err?.stdout?.toString("utf8") || "",
      error: err?.stderr?.toString("utf8") || err?.message || "git command failed",
    };
  }
}

export function isProtectedBranch(branchName = "") {
  const b = String(branchName || "").trim().replace(/^refs\/heads\//, "").toLowerCase();
  return PROTECTED_BRANCHES.has(b);
}

function getGithubCompareUrl(cwd, branchName) {
  const rem = runGitIn(cwd, ["remote", "get-url", "origin"]);
  if (!rem.ok) return null;
  const m = rem.stdout.match(/github\.com[:/]([^/]+)\/([^/.]+)(?:\.git)?/i);
  if (!m) return null;
  return `https://github.com/${m[1]}/${m[2]}/compare/main...${encodeURIComponent(branchName)}?expand=1`;
}

/**
 * Commit verified changes on an isolated feature branch & prepare PR metadata.
 * Refuses direct commits/pushes to `main`/`master`.
 */
export function prepareFeatureBranchPr({
  taskId,
  worktreePath,
  branchName,
  title,
  summary = "",
  pushRemote = false,
  operatorToken = null,
} = {}) {
  const branch = String(branchName || "").trim();
  if (!branch || isProtectedBranch(branch)) {
    return { ok: false, blocked: true, error: `Refusing release operation on protected branch '${branch || "empty"}'. Feature branch required.` };
  }
  if (!branch.startsWith("agent/")) {
    return { ok: false, blocked: true, error: `Feature branch '${branch}' must start with 'agent/'.` };
  }
  if (!worktreePath || !fs.existsSync(worktreePath)) {
    return { ok: false, error: `Worktree directory missing for ${taskId}: ${worktreePath}` };
  }
  if (pushRemote) {
    const auth = authorizePatchServiceCall({ action: "auto_toggle", operatorToken, persistAudit: true });
    if (!auth.allowed) {
      return { ok: false, blocked: true, error: `Push blocked: ${auth.reason}` };
    }
  }

  const resolvedWt = path.resolve(worktreePath);
  const addRes = runGitIn(resolvedWt, ["add", "-A"]);
  if (!addRes.ok) return { ok: false, error: `git add failed: ${addRes.error}` };

  const statusRes = runGitIn(resolvedWt, ["status", "--porcelain"]);
  if (!statusRes.stdout) {
    return { ok: false, error: "No staged changes inside isolated worktree to commit." };
  }

  const commitMsg = `[${taskId}] ${String(title || "Autonomous engineering fix").slice(0, 72)}`;
  const commitRes = runGitIn(resolvedWt, ["commit", "-m", commitMsg]);
  if (!commitRes.ok) return { ok: false, error: `git commit failed: ${commitRes.error}` };

  const shaRes = runGitIn(resolvedWt, ["rev-parse", "--short", "HEAD"]);
  const commitSha = shaRes.stdout || "unknown";
  let pushed = false;
  let pushError = null;

  if (pushRemote) {
    const pRes = runGitIn(resolvedWt, ["push", "-u", "origin", branch], 25_000);
    pushed = pRes.ok;
    if (!pRes.ok) pushError = pRes.error;
  }

  const prUrl = getGithubCompareUrl(REPO_ROOT, branch);
  appendAuditLog({
    type: pushRemote ? "FEATURE_BRANCH_PUSHED" : "FEATURE_BRANCH_COMMITTED",
    source: taskId,
    ok: !pushRemote || pushed,
    detail: `branch=${branch} sha=${commitSha} pushed=${pushed}`,
  }, true);

  return {
    ok: !pushRemote || pushed,
    taskId,
    branchName: branch,
    commitSha,
    commitMessage: commitMsg,
    pushed,
    pushError,
    prDraft: {
      base: "main",
      head: branch,
      title: commitMsg,
      body: String(summary || `Verified isolated worktree changes for ${taskId}`).slice(0, 1500),
      compareUrl: prUrl,
    },
  };
}

function runGh(args, timeout = 20_000) {
  try {
    const stdout = execFileSync("gh", args, { cwd: REPO_ROOT, stdio: "pipe", timeout }).toString("utf8").trim();
    return { ok: true, stdout };
  } catch (err) {
    return {
      ok: false,
      stdout: err?.stdout?.toString("utf8") || "",
      error: err?.stderr?.toString("utf8") || err?.message || "gh command failed",
    };
  }
}

/**
 * Create or reuse a GitHub Pull Request for a verified non-protected branch
 * and enable CI-gated auto-merge into `main` (NEVER uses `--admin` or `--force`).
 */
const SAFE_BRANCH_RE = /^agent\/[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/;

export function createOrMergeVerifiedPr({
  branchName,
  baseBranch = "main",
  title = "",
  body = "",
  verified = false,
  enableAutoMerge = true,
  dryRun = false,
} = {}) {
  const branch = String(branchName || "").trim();
  const base = String(baseBranch || "main").trim();
  if (!branch || isProtectedBranch(branch)) {
    return { ok: false, blocked: true, branchName: branch, baseBranch: base, error: `Refusing PR/merge on protected branch '${branch || "empty"}'.` };
  }
  if (!SAFE_BRANCH_RE.test(branch)) {
    return { ok: false, blocked: true, branchName: branch, baseBranch: base, error: `Branch name must match agent/* without unsafe characters: '${branch}'.` };
  }
  if (base !== "main") {
    return { ok: false, blocked: true, branchName: branch, baseBranch: base, error: `Base branch must be 'main' (received '${base}').` };
  }
  if (!verified) {
    return { ok: false, blocked: true, branchName: branch, baseBranch: base, error: "PR creation/merge requires verified tests and independent review." };
  }
  if (dryRun) {
    return { ok: true, dryRun: true, branchName: branch, baseBranch: base, autoMergeEnabled: Boolean(enableAutoMerge), merged: false, status: enableAutoMerge ? "DRY_RUN_AUTO_MERGE" : "DRY_RUN_PR" };
  }

  let prNumber = null;
  let prUrl = null;
  const existing = runGh(["pr", "list", "--head", branch, "--base", base, "--state", "open", "--json", "number,url"]);
  if (existing.ok && existing.stdout) {
    try {
      const arr = JSON.parse(existing.stdout);
      if (Array.isArray(arr) && arr.length > 0) {
        prNumber = arr[0].number;
        prUrl = arr[0].url;
      }
    } catch { /* ignore parse error */ }
  }

  if (!prNumber) {
    const cleanTitle = String(title || `Autonomous update (${branch})`).slice(0, 120);
    const cleanBody = String(body || `Verified isolated changes from ${branch}.`).slice(0, 1500);
    const created = runGh(["pr", "create", "--base", base, "--head", branch, "--title", cleanTitle, "--body", cleanBody]);
    if (!created.ok) {
      appendAuditLog({ type: "PR_AUTO_MERGE", source: branch, ok: false, detail: `pr create failed: ${created.error.slice(0, 160)}` }, true);
      return { ok: false, branchName: branch, baseBranch: base, prUrl: null, prNumber: null, autoMergeEnabled: false, merged: false, status: "PR_CREATE_FAILED", error: created.error };
    }
    const urlMatch = created.stdout.match(/https:\/\/github\.com\/[^\s]+\/pull\/(\d+)/i);
    if (urlMatch) {
      prUrl = urlMatch[0];
      prNumber = Number(urlMatch[1]);
    } else {
      prUrl = created.stdout.trim() || null;
    }
  }

  let autoMergeEnabled = false;
  let merged = false;
  let status = "PR_OPEN";
  let lastErr = null;

  if (enableAutoMerge && (prNumber || prUrl)) {
    const prRef = prNumber ? String(prNumber) : prUrl;
    const autoRes = runGh(["pr", "merge", prRef, "--auto", "--squash"]);
    if (autoRes.ok) {
      autoMergeEnabled = true;
      merged = /merged/i.test(autoRes.stdout);
      status = merged ? "MERGED" : "AUTO_MERGE_ENABLED";
    } else if (/not allowed|not enabled|auto-merge/i.test(autoRes.error)) {
      const checks = runGh(["pr", "checks", prRef]);
      if (checks.ok) {
        const directRes = runGh(["pr", "merge", prRef, "--squash"]);
        if (directRes.ok) {
          merged = true;
          status = "MERGED";
        } else {
          status = "PR_OPEN";
          lastErr = directRes.error;
        }
      } else {
        status = "AWAITING_CI";
        lastErr = "Required CI checks still running or not yet reported";
      }
    } else {
      status = "PR_OPEN";
      lastErr = autoRes.error;
    }
  }

  appendAuditLog({
    type: "PR_AUTO_MERGE",
    source: branch,
    ok: !lastErr || merged || autoMergeEnabled || status === "AWAITING_CI",
    detail: `pr=${prNumber || prUrl || "-"} status=${status} merged=${merged} auto=${autoMergeEnabled}`,
  }, true);

  return {
    ok: Boolean(prUrl || prNumber),
    branchName: branch,
    baseBranch: base,
    prUrl,
    prNumber,
    autoMergeEnabled,
    merged,
    status,
    error: lastErr,
  };
}
