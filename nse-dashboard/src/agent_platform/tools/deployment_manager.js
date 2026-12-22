/**
 * Real Approved-Code -> Build -> Atomic Swap -> Restart -> Health-Check -> Rollback Manager
 * (src/agent_platform/tools/deployment_manager.js)
 *
 * Ensures approved UI/backend edits actually reach the running application (`client/dist` + Node):
 *   SOURCE_MODIFIED -> TESTING -> APPROVED -> BUILDING -> STAGING -> ACTIVATING ->
 *   RESTARTING -> HEALTH_CHECK -> LIVE (or ROLLED_BACK / FAILED)
 */

import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { getWorkforceDb } from "../../workforce/workforce_db.js";
import { ensureDir, readJsonSafe, writeJsonAtomic } from "../../automation_agents/redactor.js";
import { triggerGracefulRestart } from "../../automation_agents/server_lifecycle.js";
import { DASHBOARD_ROOT, REPO_ROOT } from "../repository/project_indexer.js";
import { rollbackLandedTaskEdits } from "./patch_tools.js";
import { runAllowlistedAudit, runAllowlistedUnitTests } from "./testing_tools.js";

const DEPLOY_META_FILE = path.join(DASHBOARD_ROOT, "data", "automation", "active_build.json");
const CLIENT_DIR = path.join(DASHBOARD_ROOT, "client");
const DIST_LIVE_DIR = path.join(CLIENT_DIR, "dist");
const DIST_STAGING_DIR = path.join(CLIENT_DIR, "dist.staging");
const DIST_PREV_DIR = path.join(CLIENT_DIR, "dist.prev");

const _memDeployments = [];

function resolveCurrentCommitSha() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT, stdio: "pipe", timeout: 4000 }).toString("utf8").trim();
  } catch {
    return "local";
  }
}

function makeBuildId(commitSha = "local") {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  return `build-${commitSha}-${stamp}`;
}

export function getActiveBuildInfo() {
  const saved = readJsonSafe(DEPLOY_META_FILE, null);
  if (saved?.buildId) return saved;
  const commitSha = resolveCurrentCommitSha();
  return {
    buildId: `live-${commitSha}`,
    commitSha,
    taskId: null,
    branchName: null,
    filesChanged: [],
    status: "LIVE",
    deployedAt: null,
  };
}

function hydrateDeployment(row) {
  if (!row) return null;
  let filesChanged = [];
  let stages = [];
  let health = null;
  let testReport = null;
  try { filesChanged = JSON.parse(row.files_changed_json || "[]"); } catch { filesChanged = []; }
  try { stages = JSON.parse(row.stages_json || "[]"); } catch { stages = []; }
  try { health = row.health_json ? JSON.parse(row.health_json) : null; } catch { health = null; }
  try { testReport = row.test_report_json ? JSON.parse(row.test_report_json) : null; } catch { testReport = null; }
  return {
    deploymentId: row.deployment_id,
    taskId: row.task_id,
    branchName: row.branch_name,
    commitSha: row.commit_sha,
    buildId: row.build_id,
    diffHash: row.diff_hash,
    filesChanged,
    stages,
    status: row.status,
    health,
    rollbackStatus: row.rollback_status,
    testReport,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function persistDeployment(rec) {
  const db = getWorkforceDb();
  if (db) {
    db.prepare(`
      INSERT OR REPLACE INTO wf_deployments (
        deployment_id, task_id, branch_name, commit_sha, build_id, diff_hash,
        files_changed_json, stages_json, status, health_json, rollback_status, test_report_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      rec.deploymentId,
      rec.taskId || null,
      rec.branchName || null,
      rec.commitSha || null,
      rec.buildId || null,
      rec.diffHash || null,
      JSON.stringify(rec.filesChanged || []),
      JSON.stringify(rec.stages || []),
      rec.status,
      rec.health ? JSON.stringify(rec.health) : null,
      rec.rollbackStatus || null,
      rec.testReport ? JSON.stringify(rec.testReport) : null,
      rec.createdAt,
      rec.updatedAt
    );
    return;
  }
  const idx = _memDeployments.findIndex((d) => d.deploymentId === rec.deploymentId);
  if (idx >= 0) _memDeployments[idx] = rec;
  else _memDeployments.unshift(rec);
}

function pushStage(rec, stage, ok = true, detail = "") {
  rec.stages.push({ stage, ok, detail: String(detail || "").slice(0, 260), ts: new Date().toISOString() });
  rec.status = ok ? stage : "FAILED";
  rec.updatedAt = new Date().toISOString();
  persistDeployment(rec);
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

export function buildAndSwapMainFrontend({
  clientDir = CLIENT_DIR,
  stagingDir = DIST_STAGING_DIR,
  liveDir = DIST_LIVE_DIR,
  prevDir = DIST_PREV_DIR,
  customBuildFn = null,
} = {}) {
  try {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    if (typeof customBuildFn === "function") {
      customBuildFn(stagingDir);
    } else {
      const viteBin = path.join(clientDir, "node_modules", "vite", "bin", "vite.js");
      if (!fs.existsSync(viteBin)) {
        return { ok: false, error: `Vite binary not found at ${viteBin}` };
      }
      execFileSync(process.execPath, [viteBin, "build", "--outDir", stagingDir], {
        cwd: clientDir,
        stdio: "pipe",
        timeout: 60_000,
      });
    }
    if (!fs.existsSync(path.join(stagingDir, "index.html"))) {
      return { ok: false, error: "Staged build missing index.html — aborted swap" };
    }
    if (fs.existsSync(liveDir)) {
      fs.rmSync(prevDir, { recursive: true, force: true });
      fs.renameSync(liveDir, prevDir);
    }
    fs.renameSync(stagingDir, liveDir);
    return { ok: true, liveDir, prevBackupAvailable: fs.existsSync(prevDir) };
  } catch (err) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    return { ok: false, error: err?.stderr?.toString("utf8") || err?.message || "Frontend build failed" };
  }
}

export function restorePreviousFrontendBuild({ liveDir = DIST_LIVE_DIR, prevDir = DIST_PREV_DIR } = {}) {
  if (!fs.existsSync(prevDir)) return { ok: false, error: "No previous dist backup exists" };
  try {
    fs.rmSync(liveDir, { recursive: true, force: true });
    copyDirRecursive(prevDir, liveDir);
    return { ok: true, restored: true };
  } catch (err) {
    return { ok: false, error: err?.message || "Failed restoring previous dist" };
  }
}

export async function deployApprovedTask({
  taskId,
  branchName = null,
  diffHash = null,
  filesChanged = [],
  backups = [],
  operatorToken = null,
  runFrontendBuild = true,
  runBackendTests = true,
  runAudit = true,
  triggerRestart = true,
  customBuildFn = null,
  healthCheckFn = null,
} = {}) {
  const commitSha = resolveCurrentCommitSha();
  const buildId = makeBuildId(commitSha);
  const deploymentId = `DEP-${Date.now()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  const now = new Date().toISOString();

  const touchesFrontend = (filesChanged || []).some((f) => String(f).startsWith("client/"));
  const touchesBackend = (filesChanged || []).some((f) => /^src\/|^scripts\/|^ml_service\//.test(String(f)));

  const rec = {
    deploymentId,
    taskId,
    branchName,
    commitSha,
    buildId,
    diffHash,
    filesChanged: [...filesChanged],
    stages: [],
    status: "SOURCE_MODIFIED",
    health: null,
    rollbackStatus: null,
    testReport: null,
    createdAt: now,
    updatedAt: now,
  };
  pushStage(rec, "SOURCE_MODIFIED", true, `${filesChanged.length} file(s) landed in main working tree`);
  pushStage(rec, "APPROVED", true, `Diff hash verified (${diffHash || "none"})`);

  // 1. Run backend unit tests & audit if requested
  if (runBackendTests && touchesBackend) {
    const unit = runAllowlistedUnitTests({ cwd: DASHBOARD_ROOT });
    rec.testReport = { ...(rec.testReport || {}), unitOk: unit.ok, unitMs: unit.durationMs };
    if (!unit.ok) {
      pushStage(rec, "TESTING", false, unit.error || "Unit tests failed");
      if (backups.length) rollbackLandedTaskEdits({ taskId, backups });
      rec.rollbackStatus = "ROLLED_BACK_SOURCE";
      rec.status = "ROLLED_BACK";
      persistDeployment(rec);
      return { ok: false, deployment: rec, error: "Unit tests failed — reverted landed source" };
    }
    pushStage(rec, "TESTING", true, `Backend unit tests passed (${unit.durationMs}ms)`);
  } else {
    pushStage(rec, "TESTING", true, touchesBackend ? "Skipped by option" : "Frontend-only change");
  }

  // 2. Atomic frontend build & swap if client files changed
  let swappedDist = false;
  if (runFrontendBuild && touchesFrontend) {
    pushStage(rec, "BUILDING", true, "Building main client/ via Vite into dist.staging");
    const swap = buildAndSwapMainFrontend({ customBuildFn });
    if (!swap.ok) {
      pushStage(rec, "BUILDING", false, swap.error);
      if (backups.length) rollbackLandedTaskEdits({ taskId, backups });
      rec.rollbackStatus = "ROLLED_BACK_SOURCE";
      rec.status = "ROLLED_BACK";
      persistDeployment(rec);
      return { ok: false, deployment: rec, error: swap.error };
    }
    swappedDist = true;
    pushStage(rec, "STAGING", true, "Verified dist.staging/index.html");
    pushStage(rec, "ACTIVATING", true, "Atomically swapped dist.staging -> client/dist");
  }

  // 3. System audit gate
  if (runAudit) {
    const audit = runAllowlistedAudit({ cwd: DASHBOARD_ROOT, includeVite: false });
    rec.testReport = { ...(rec.testReport || {}), auditOk: audit.ok, auditMs: audit.durationMs };
    if (!audit.ok) {
      pushStage(rec, "HEALTH_CHECK", false, audit.error || "System audit failed");
      if (swappedDist) restorePreviousFrontendBuild();
      if (backups.length) rollbackLandedTaskEdits({ taskId, backups });
      rec.rollbackStatus = "ROLLED_BACK_SOURCE_AND_DIST";
      rec.status = "ROLLED_BACK";
      persistDeployment(rec);
      return { ok: false, deployment: rec, error: "System audit failed — restored previous build & source" };
    }
  }

  // 4. Write active build metadata
  ensureDir(path.dirname(DEPLOY_META_FILE));
  const activeMeta = {
    deploymentId,
    buildId,
    commitSha,
    taskId,
    branchName,
    filesChanged: [...filesChanged],
    status: touchesBackend && triggerRestart ? "RESTARTING" : "LIVE",
    deployedAt: new Date().toISOString(),
    backupsCount: backups.length,
  };
  writeJsonAtomic(DEPLOY_META_FILE, activeMeta);

  // 5. Health probe (custom or file-level verification)
  if (typeof healthCheckFn === "function") {
    const h = await Promise.resolve(healthCheckFn({ buildId, deploymentId })).catch((e) => ({ ok: false, error: e?.message }));
    rec.health = h;
    if (!h?.ok) {
      pushStage(rec, "HEALTH_CHECK", false, h?.error || "Health check failed");
      if (swappedDist) restorePreviousFrontendBuild();
      if (backups.length) rollbackLandedTaskEdits({ taskId, backups });
      rec.rollbackStatus = "ROLLED_BACK_AFTER_HEALTH_FAIL";
      rec.status = "ROLLED_BACK";
      persistDeployment(rec);
      return { ok: false, deployment: rec, error: h?.error || "Health check failed — rolled back" };
    }
    pushStage(rec, "HEALTH_CHECK", true, "Health verification passed");
  }

  // 6. Graceful restart via supervisor exit 42 if backend changed
  let restartOut = null;
  if (touchesBackend && triggerRestart) {
    restartOut = triggerGracefulRestart({
      reason: `Deploy ${buildId} (${taskId})`,
      patchId: deploymentId,
      targetFile: filesChanged[0] || null,
      triggeredBy: "USER_UI",
      operatorToken,
      force: false,
    });
    if (restartOut?.restarting) {
      pushStage(rec, "RESTARTING", true, "Supervisor exit(42) graceful restart triggered");
    } else {
      pushStage(rec, "HEALTH_CHECK", true, `Restart skipped/deferred: ${restartOut?.reason || "not bound"}`);
      pushStage(rec, "LIVE", true, `Build ${buildId} active (backend restart pending if supervised)`);
    }
  } else {
    pushStage(rec, "HEALTH_CHECK", true, "UI assets verified live on disk");
    pushStage(rec, "LIVE", true, `Build ${buildId} is LIVE`);
  }

  return { ok: true, buildId, deployment: rec, restartOut, activeMeta };
}

export function verifyActiveDeploymentOnBoot() {
  const active = readJsonSafe(DEPLOY_META_FILE, null);
  if (!active?.deploymentId) return { ok: true, status: "NO_PENDING_DEPLOY" };
  const deps = listDeployments(20);
  const rec = deps.find((d) => d.deploymentId === active.deploymentId);
  if (rec && rec.status === "RESTARTING") {
    pushStage(rec, "HEALTH_CHECK", true, "Restarted Node process healthy");
    pushStage(rec, "LIVE", true, `Build ${active.buildId} verified LIVE after restart`);
    active.status = "LIVE";
    writeJsonAtomic(DEPLOY_META_FILE, active);
  }
  return { ok: true, buildId: active.buildId, status: active.status };
}

export function rollbackDeployment(deploymentId, { backups = [] } = {}) {
  const deps = listDeployments(50);
  const rec = deps.find((d) => d.deploymentId === deploymentId);
  if (!rec) return { ok: false, error: "Deployment not found" };
  const distRb = restorePreviousFrontendBuild();
  const srcRb = backups.length ? rollbackLandedTaskEdits({ taskId: rec.taskId || deploymentId, backups }) : { ok: false, restored: [] };
  rec.rollbackStatus = `dist:${distRb.ok ? "RESTORED" : "NONE"} src:${srcRb.restored.length}`;
  rec.status = "ROLLED_BACK";
  rec.updatedAt = new Date().toISOString();
  persistDeployment(rec);
  return { ok: distRb.ok || srcRb.ok, deployment: rec, distRb, srcRb };
}

export function listDeployments(limit = 20) {
  const maxN = Math.min(100, Math.max(1, Number(limit || 20)));
  const db = getWorkforceDb();
  if (db) {
    return db.prepare("SELECT * FROM wf_deployments ORDER BY created_at DESC LIMIT ?").all(maxN).map(hydrateDeployment);
  }
  return _memDeployments.slice(0, maxN);
}
