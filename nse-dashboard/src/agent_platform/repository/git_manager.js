/**
 * Isolated Git Inspector & Worktree Manager (agent_platform/repository/git_manager.js)
 *
 * Uses execFileSync("git", [...args]) exclusively (zero shell string interpolation).
 * Supports isolated branch/worktree sandboxes for Agent B (`Developer`) changes + clean diffing.
 */

import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { DASHBOARD_ROOT, REPO_ROOT } from "./project_indexer.js";

export const WORKTREE_BASE = path.join(DASHBOARD_ROOT, ".agent_worktrees");

function runGit(args = [], cwd = REPO_ROOT, timeout = 12_000) {
  try {
    const out = execFileSync("git", args, { cwd, stdio: "pipe", timeout }).toString("utf8");
    return { ok: true, stdout: out };
  } catch (err) {
    return {
      ok: false,
      stdout: err?.stdout?.toString("utf8") || "",
      error: err?.stderr?.toString("utf8") || err?.message || "git command failed",
    };
  }
}

export function getGitContext(cwd = REPO_ROOT) {
  const branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"], cwd).stdout.trim() || "unknown";
  const head = runGit(["rev-parse", "--short", "HEAD"], cwd).stdout.trim() || "unknown";
  const statusOut = runGit(["status", "-s"], cwd).stdout;
  const dirtyFiles = statusOut
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 40);
  const logOut = runGit(["log", "-n", "5", "--oneline"], cwd).stdout;
  const recentCommits = logOut.split(/\r?\n/).filter(Boolean);
  return { branch, head, dirtyCount: dirtyFiles.length, dirtyFiles, recentCommits };
}

export function getGitDiff({ cwd = REPO_ROOT, file = null } = {}) {
  const args = ["diff"];
  if (file) args.push("--", String(file));
  const res = runGit(args, cwd);
  return { ok: res.ok, diff: res.stdout || "", error: res.error || null };
}

/**
 * Create an isolated Git worktree + dedicated branch `agent/<taskId>` for safe Developer coding & testing.
 */
export function createIsolatedWorktree(taskId) {
  const cleanId = String(taskId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleanId) return { ok: false, error: "Invalid taskId for worktree" };
  fs.mkdirSync(WORKTREE_BASE, { recursive: true });
  const wtPath = path.join(WORKTREE_BASE, cleanId);
  const branchName = `agent/${cleanId.toLowerCase()}`;

  if (fs.existsSync(wtPath)) {
    return { ok: true, worktreePath: wtPath, dashboardPath: path.join(wtPath, "nse-dashboard"), branchName, reused: true };
  }

  // Prune stale registrations before adding
  runGit(["worktree", "prune"], REPO_ROOT);
  const branchExists = runGit(["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`], REPO_ROOT).ok;
  const addArgs = branchExists
    ? ["worktree", "add", wtPath, branchName]
    : ["worktree", "add", "-b", branchName, wtPath, "HEAD"];

  const res = runGit(addArgs, REPO_ROOT, 20_000);
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  return {
    ok: true,
    worktreePath: wtPath,
    dashboardPath: path.join(wtPath, "nse-dashboard"),
    branchName,
    reused: false,
  };
}

export function getWorktreeStatusAndDiff(worktreePath) {
  if (!worktreePath || !fs.existsSync(worktreePath)) return { ok: false, error: "Worktree does not exist" };
  const status = runGit(["status", "-s"], worktreePath);
  const diff = runGit(["diff"], worktreePath);
  return {
    ok: true,
    dirtyFiles: (status.stdout || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
    diff: diff.stdout || "",
  };
}

export function removeIsolatedWorktree(taskId) {
  const cleanId = String(taskId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleanId) return { ok: false, error: "Invalid taskId" };
  const wtPath = path.join(WORKTREE_BASE, cleanId);
  const branchName = `agent/${cleanId.toLowerCase()}`;
  const res = runGit(["worktree", "remove", "--force", wtPath], REPO_ROOT);
  runGit(["branch", "-D", branchName], REPO_ROOT);
  return res;
}
