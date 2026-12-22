/**
 * Isolated Git Inspector, Dirty-Tree Protection, Hash Verification & Worktree Manager
 * (agent_platform/repository/git_manager.js)
 */

import { execFileSync } from "child_process";
import crypto from "crypto";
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
  const fullHead = runGit(["rev-parse", "HEAD"], cwd).stdout.trim() || "unknown";
  const statusOut = runGit(["status", "-s"], cwd).stdout;
  const dirtyFiles = statusOut.split(/\r?\n/).map((l) => l.replace(/^\s+/, "").trim()).filter(Boolean);
  const dirtyCodeFiles = dirtyFiles.filter((l) => !l.includes("nse-dashboard/data/"));
  const dirtyDataFiles = dirtyFiles.filter((l) => l.includes("nse-dashboard/data/"));
  const logOut = runGit(["log", "-n", "5", "--oneline"], cwd).stdout;
  const recentCommits = logOut.split(/\r?\n/).filter(Boolean);
  return {
    branch,
    head,
    fullHead,
    dirtyCount: dirtyFiles.length,
    dirtyCodeCount: dirtyCodeFiles.length,
    dirtyDataCount: dirtyDataFiles.length,
    dirtyFiles: dirtyFiles.slice(0, 40),
    dirtyCodeFiles: dirtyCodeFiles.slice(0, 25),
    recentCommits,
  };
}

/**
 * Inspect main working tree for unaccounted dirty code edits on target paths before landing.
 */
export function checkWorkingTreeSafety(targetRelPaths = []) {
  const ctx = getGitContext(REPO_ROOT);
  const normalizedTargets = new Set(
    (targetRelPaths || []).map((p) => {
      const s = String(p || "").replace(/\\/g, "/").replace(/^nse-dashboard\//, "");
      return `nse-dashboard/${s}`;
    })
  );
  const conflictingDirty = ctx.dirtyCodeFiles
    .map((line) => line.replace(/^[MADRCU?!\s]+/, "").trim())
    .filter((filePart) => normalizedTargets.has(filePart));
  return {
    baseCommit: ctx.fullHead,
    dirtyCodeCount: ctx.dirtyCodeCount,
    conflictingDirty,
    safeForDirectLanding: conflictingDirty.length === 0,
  };
}

export function captureBaseFileHashes(relPaths = [], baseDashboardRoot = DASHBOARD_ROOT) {
  const hashes = {};
  const resolvedDash = path.resolve(baseDashboardRoot || DASHBOARD_ROOT);
  const effectiveRepoRoot = path.basename(resolvedDash) === "nse-dashboard" ? path.dirname(resolvedDash) : REPO_ROOT;
  for (const raw of relPaths) {
    const rel = String(raw || "").replace(/\\/g, "/").replace(/^nse-dashboard\//, "");
    const isRootScoped = ["freellmapi/", "Moneycontrol_api/", "fii-dii-activity-api/", "nse-mcp/", "ml_service/", ".github/"].some((m) => rel.startsWith(m)) || rel === ".gitignore";
    const abs = path.resolve(isRootScoped ? effectiveRepoRoot : resolvedDash, rel);
    if (!fs.existsSync(abs)) {
      hashes[rel] = "MISSING";
      continue;
    }
    const buf = fs.readFileSync(abs);
    hashes[rel] = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 16);
  }
  return hashes;
}

export function getGitDiff({ cwd = REPO_ROOT, file = null } = {}) {
  const args = ["diff"];
  if (file) args.push("--", String(file));
  const res = runGit(args, cwd);
  return { ok: res.ok, diff: res.stdout || "", error: res.error || null };
}

export function createIsolatedWorktree(taskId) {
  const cleanId = String(taskId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleanId) return { ok: false, error: "Invalid taskId for worktree" };
  fs.mkdirSync(WORKTREE_BASE, { recursive: true });
  const wtPath = path.join(WORKTREE_BASE, cleanId);
  const branchName = `agent/${cleanId.toLowerCase()}`;

  if (fs.existsSync(wtPath)) {
    return {
      ok: true,
      baseCommit: getGitContext(REPO_ROOT).fullHead,
      worktreePath: wtPath,
      dashboardPath: path.join(wtPath, "nse-dashboard"),
      branchName,
      reused: true,
    };
  }

  runGit(["worktree", "prune"], REPO_ROOT);
  const branchExists = runGit(["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`], REPO_ROOT).ok;
  const addArgs = branchExists
    ? ["worktree", "add", wtPath, branchName]
    : ["worktree", "add", "-b", branchName, wtPath, "HEAD"];

  const res = runGit(addArgs, REPO_ROOT, 20_000);
  if (!res.ok) return { ok: false, error: res.error };

  return {
    ok: true,
    baseCommit: getGitContext(REPO_ROOT).fullHead,
    worktreePath: wtPath,
    dashboardPath: path.join(wtPath, "nse-dashboard"),
    branchName,
    reused: false,
  };
}

/**
 * Generates a COMPLETE unified git diff inside the isolated worktree including
 * newly created files, modifications, deletions, and renames (`git add -A` scoped cleanly to worktree).
 */
export function getWorktreeStatusAndDiff(worktreePath) {
  if (!worktreePath || !fs.existsSync(worktreePath)) return { ok: false, error: "Worktree does not exist" };
  runGit(["add", "-A"], worktreePath);
  const status = runGit(["status", "-s"], worktreePath);
  const diff = runGit(["diff", "--cached"], worktreePath);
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
