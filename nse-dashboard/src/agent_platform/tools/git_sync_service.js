/**
 * Safe Git Sync, Remote Fetch & Worktree Health Service
 * (src/agent_platform/tools/git_sync_service.js)
 *
 * Gives the AI Agent Office live visibility into branch state, recent commits,
 * dirty files, stale worktrees, and safe `git fetch` synchronization —
 * NEVER performs force-push or direct unapproved commits to main/master.
 */

import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { DASHBOARD_ROOT, REPO_ROOT } from "../repository/project_indexer.js";
import { redactSecrets } from "../../automation_agents/redactor.js";
import { recordRuntimeEvent } from "../../automation_agents/runtime_sentinel.js";

let _lastFetchState = {
  lastFetchAt: null,
  ok: null,
  summary: "Not fetched yet in this session",
};
let _cachedGitStatus = null;
let _cachedGitAt = 0;

function runGit(args = [], timeoutMs = 15_000) {
  return execFileSync("git", args, {
    cwd: REPO_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: timeoutMs,
  }).toString("utf8").trim();
}

export function getGitSyncStatus({ force = false } = {}) {
  const now = Date.now();
  if (!force && _cachedGitStatus && now - _cachedGitAt < 12_000) {
    return { ..._cachedGitStatus, lastFetch: _lastFetchState };
  }
  try {
    const branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"], 5000);
    const head = runGit(["rev-parse", "--short", "HEAD"], 5000);
    const statusRaw = runGit(["status", "--porcelain"], 6000);
    const dirtyLines = statusRaw ? statusRaw.split(/\r?\n/).filter(Boolean) : [];
    const codeDirty = dirtyLines.filter((l) => !/\.json$/i.test(l.slice(3)) || /package\.json$/i.test(l.slice(3)));
    const dataDirty = dirtyLines.filter((l) => /\.json$/i.test(l.slice(3)) && !/package\.json$/i.test(l.slice(3)));

    let upstream = null;
    let ahead = 0;
    let behind = 0;
    try {
      upstream = runGit(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], 4000);
      const counts = runGit(["rev-list", "--left-right", "--count", `${upstream}...HEAD`], 4000).split(/\s+/);
      behind = Number(counts[0] || 0);
      ahead = Number(counts[1] || 0);
    } catch {
      upstream = null;
    }

    let remoteUrl = null;
    try {
      remoteUrl = redactSecrets(runGit(["remote", "get-url", "origin"], 4000));
    } catch {
      remoteUrl = null;
    }

    let recentCommits = [];
    try {
      const logRaw = runGit(["log", "-n", "6", "--pretty=format:%h|%s|%cr"], 5000);
      recentCommits = logRaw
        ? logRaw.split(/\r?\n/).filter(Boolean).map((ln) => {
            const [sha, msg, when] = ln.split("|");
            return { sha, message: redactSecrets(msg || ""), when: when || "" };
          })
        : [];
    } catch {
      recentCommits = [];
    }

    const wtDir = path.join(DASHBOARD_ROOT, ".agent_worktrees");
    let worktreeCount = 0;
    if (fs.existsSync(wtDir)) {
      worktreeCount = fs.readdirSync(wtDir, { withFileTypes: true }).filter((d) => d.isDirectory()).length;
    }

    const result = {
      ok: true,
      branch,
      head,
      upstream,
      ahead,
      behind,
      remoteUrl,
      dirtyCount: dirtyLines.length,
      codeDirtyCount: codeDirty.length,
      dataDirtyCount: dataDirty.length,
      dirtySample: codeDirty.slice(0, 8),
      worktreeCount,
      recentCommits,
      lastFetch: _lastFetchState,
      isProtectedMain: branch === "main" || branch === "master",
      updatedAt: new Date().toISOString(),
    };
    _cachedGitStatus = result;
    _cachedGitAt = now;
    return result;
  } catch (err) {
    return {
      ok: false,
      error: redactSecrets(err?.message || "git status unavailable"),
      lastFetch: _lastFetchState,
      updatedAt: new Date().toISOString(),
    };
  }
}

export function safeGitFetch() {
  try {
    const out = runGit(["fetch", "--all", "--prune", "--quiet"], 20_000);
    const status = getGitSyncStatus({ force: true });
    _lastFetchState = {
      lastFetchAt: new Date().toISOString(),
      ok: true,
      summary: status.ok
        ? `Fetch OK (${status.branch}: ${status.ahead} ahead / ${status.behind} behind)`
        : (out || "Fetch completed"),
    };
    recordRuntimeEvent({
      category: "GIT",
      source: "shipper-gitops",
      status: "OK",
      ok: true,
      message: _lastFetchState.summary,
    });
    return { ok: true, fetch: _lastFetchState, git: status };
  } catch (err) {
    const msg = redactSecrets(err?.stderr?.toString() || err?.message || "git fetch failed").slice(0, 220);
    _lastFetchState = {
      lastFetchAt: new Date().toISOString(),
      ok: false,
      summary: `Fetch warn: ${msg}`,
    };
    recordRuntimeEvent({
      category: "GIT",
      source: "shipper-gitops",
      status: "WARN",
      ok: false,
      message: _lastFetchState.summary,
    });
    return { ok: false, error: msg, fetch: _lastFetchState, git: getGitSyncStatus() };
  }
}

const PROTECTED_PUSH_BRANCHES = new Set(["main", "master", "production", "prod"]);

/**
 * Safely push local commits on an isolated feature/agent branch ONLY.
 * Strictly refuses protected branches (`main`, `master`, `production`, `prod`).
 */
export function safePushFeatureBranch({ branchOverride = null } = {}) {
  try {
    const branch = String(branchOverride || runGit(["rev-parse", "--abbrev-ref", "HEAD"], 5000)).trim();
    if (!branch || PROTECTED_PUSH_BRANCHES.has(branch.toLowerCase())) {
      return { ok: false, blocked: true, branch, error: `Refusing autonomous push to protected branch '${branch || "empty"}'` };
    }
    let ahead = 0;
    try {
      ahead = Number(runGit(["rev-list", "--count", "@{u}..HEAD"], 4000) || 0);
    } catch {
      ahead = 1; // no upstream yet -> push sets upstream
    }
    if (ahead === 0) {
      return { ok: true, skipped: true, branch, ahead: 0, summary: `${branch} already up to date on origin` };
    }
    runGit(["push", "-u", "origin", branch], 25_000);
    recordRuntimeEvent({
      category: "GIT",
      source: "shipper-gitops",
      status: "OK",
      ok: true,
      message: `Pushed ${ahead} commit(s) on ${branch} to origin`,
    });
    return { ok: true, pushed: true, branch, ahead, summary: `Pushed ${ahead} commit(s) on ${branch}` };
  } catch (err) {
    const msg = redactSecrets(err?.stderr?.toString() || err?.message || "git push failed").slice(0, 220);
    return { ok: false, pushed: false, error: msg };
  }
}
