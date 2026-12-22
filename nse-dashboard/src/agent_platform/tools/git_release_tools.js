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
