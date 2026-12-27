#!/usr/bin/env node
/**
 * Zero-Dependency Portable Laptop Setup & Private Database Transfer CLI
 * (`scripts/transfer_state.mjs`)
 *
 * Usage (from repository root):
 *   node scripts/transfer_state.mjs doctor [--json]
 *   node scripts/transfer_state.mjs export [destDir] [--no-env]
 *   node scripts/transfer_state.mjs import <srcDir> [--skip-env]
 *
 * Safety:
 *   - NEVER prints secret values from `.env` (only key count / presence).
 *   - NEVER exports `.operator_token` or `.agent_worktrees/`.
 *   - Refuses exporting inside the Git repository unless `--allow-inside-repo` is passed.
 */

import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const DASHBOARD_ROOT = path.join(REPO_ROOT, "nse-dashboard");
const DATA_DIR = path.join(DASHBOARD_ROOT, "data");
const SHARDS_DIR = path.join(DATA_DIR, "shards");
const VAULT_DIR = path.join(DATA_DIR, "historical_vault");
const ENV_FILE = path.join(REPO_ROOT, ".env");
const DEFAULT_EXPORT_DIR = path.resolve(REPO_ROOT, "..", "Option-Trading-Local-Backup");

const SUBMODULES = ["Moneycontrol_api", "fii-dii-activity-api", "freellmapi", "nse-mcp"];
const SKIP_DB_NAMES = new Set([".operator_token"]);

function runCmd(cmd, cwd = REPO_ROOT) {
  try {
    return {
      ok: true,
      out: execSync(cmd, { cwd, stdio: ["ignore", "pipe", "pipe"], timeout: 15_000 }).toString().trim(),
    };
  } catch (err) {
    return { ok: false, out: String(err?.stdout || err?.stderr || err?.message || "").trim() };
  }
}

function countNonEmptyEnvKeys(filePath) {
  if (!fs.existsSync(filePath)) return 0;
  try {
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    let count = 0;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const val = line.slice(eq + 1).trim();
      if (val && val !== '""' && val !== "''") count += 1;
    }
    return count;
  } catch {
    return 0;
  }
}

function inspectSqliteDb(dbPath, countQuery) {
  if (!fs.existsSync(dbPath)) return { exists: false, ok: false, count: 0 };
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db.prepare(countQuery).get();
    const count = Number(row?.cnt ?? 0);
    return { exists: true, ok: true, count };
  } catch (err) {
    return { exists: true, ok: false, count: 0, error: String(err?.message || "unreadable") };
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

function detectPython() {
  for (const bin of ["python", "python3"]) {
    const res = runCmd(`${bin} --version`);
    if (res.ok && res.out) return { bin, version: res.out };
  }
  return null;
}

function runDoctor({ asJson = false } = {}) {
  const nodeMajor = Number(String(process.versions.node || "0").split(".")[0]);
  const gitVer = runCmd("git --version");
  const branchRes = runCmd("git branch --show-current");
  const missingSubmodules = SUBMODULES.filter((sub) => {
    const full = path.join(REPO_ROOT, sub);
    if (!fs.existsSync(full)) return true;
    try {
      return fs.readdirSync(full).length === 0;
    } catch {
      return true;
    }
  });

  const backendNm = fs.existsSync(path.join(DASHBOARD_ROOT, "node_modules"));
  const clientNm = fs.existsSync(path.join(DASHBOARD_ROOT, "client", "node_modules"));
  const clientDist = fs.existsSync(path.join(DASHBOARD_ROOT, "client", "dist", "index.html"));

  const py = detectPython();
  let pyPkgsOk = false;
  let pyMissing = [];
  if (py) {
    const check = runCmd(
      `${py.bin} -c "import importlib.util, json; req=['fastapi','uvicorn','lightgbm','pandas','numpy','sklearn']; miss=[m for m in req if importlib.util.find_spec(m) is None]; print(json.dumps(miss))"`
    );
    if (check.ok) {
      try {
        pyMissing = JSON.parse(check.out);
        pyPkgsOk = pyMissing.length === 0;
      } catch {
        pyPkgsOk = false;
      }
    }
  }

  const envExists = fs.existsSync(ENV_FILE);
  const envConfiguredCount = countNonEmptyEnvKeys(ENV_FILE);

  const wfDbPath = path.join(SHARDS_DIR, "workforce.db");
  const ragDbPath = path.join(SHARDS_DIR, "rag_vectors.db");
  const wfInfo = inspectSqliteDb(wfDbPath, "SELECT COUNT(*) AS cnt FROM wf_lessons");
  const ragInfo = inspectSqliteDb(ragDbPath, "SELECT COUNT(*) AS cnt FROM rag_chunks");

  let vaultFiles = 0;
  if (fs.existsSync(VAULT_DIR)) {
    try {
      vaultFiles = fs.readdirSync(VAULT_DIR).filter((f) => f.endsWith(".json")).length;
    } catch { /* ignore */ }
  }

  const ghAuth = runCmd("gh auth status");
  const ollamaVer = runCmd("ollama --version");

  const checks = [
    {
      name: "Node.js >= 22",
      required: true,
      ok: nodeMajor >= 22,
      detail: `v${process.versions.node}`,
      fix: "Install Node.js 22+ from https://nodejs.org/",
    },
    {
      name: "Git & Branch",
      required: true,
      ok: gitVer.ok,
      detail: gitVer.ok ? `${gitVer.out} (branch: ${branchRes.out || "detached"})` : "git not found",
      fix: "Install Git and run: git clone --recurse-submodules https://github.com/nilanjan-guha/Option-Trading.git",
    },
    {
      name: "Git Submodules",
      required: true,
      ok: missingSubmodules.length === 0,
      detail: missingSubmodules.length === 0 ? `All ${SUBMODULES.length} initialized` : `Missing/empty: ${missingSubmodules.join(", ")}`,
      fix: "git submodule update --init --recursive",
    },
    {
      name: "Backend npm packages",
      required: true,
      ok: backendNm,
      detail: backendNm ? "nse-dashboard/node_modules present" : "Missing",
      fix: "cd nse-dashboard && npm install",
    },
    {
      name: "Frontend npm packages",
      required: true,
      ok: clientNm,
      detail: clientNm ? "nse-dashboard/client/node_modules present" : "Missing",
      fix: "cd nse-dashboard/client && npm install",
    },
    {
      name: "Frontend production build",
      required: true,
      ok: clientDist,
      detail: clientDist ? "nse-dashboard/client/dist/index.html present" : "Not built yet",
      fix: "cd nse-dashboard/client && npm run build",
    },
    {
      name: "Python ML environment",
      required: false,
      ok: Boolean(py && pyPkgsOk),
      detail: !py ? "python not found" : pyPkgsOk ? `${py.version} (all ML packages installed)` : `${py.version} (missing: ${pyMissing.join(", ") || "unknown"})`,
      fix: "pip install -r ml_service/requirements.txt",
    },
    {
      name: "Root .env file",
      required: true,
      ok: envExists && envConfiguredCount > 0,
      detail: envExists ? `Present (${envConfiguredCount} non-empty keys configured; values hidden)` : "Missing",
      fix: "Restore from your private backup (`node scripts/transfer_state.mjs import <backup-dir>`) or copy `.env.example` to `.env`",
    },
    {
      name: "Workforce SQLite DB",
      required: false,
      ok: wfInfo.ok,
      detail: !wfInfo.exists ? "Not present (will initialize empty on boot)" : wfInfo.ok ? `OK (${wfInfo.count} lessons)` : `Error: ${wfInfo.error}`,
      fix: "Restore from private backup via: node scripts/transfer_state.mjs import <backup-dir>",
    },
    {
      name: "Vector RAG SQLite DB",
      required: false,
      ok: ragInfo.ok,
      detail: !ragInfo.exists ? "Not present (will rebuild on boot)" : ragInfo.ok ? `OK (${ragInfo.count} chunks)` : `Error: ${ragInfo.error}`,
      fix: "Restore from private backup via: node scripts/transfer_state.mjs import <backup-dir>",
    },
    {
      name: "Historical Vault JSONs",
      required: false,
      ok: vaultFiles > 0,
      detail: `${vaultFiles} JSON shard(s) in nse-dashboard/data/historical_vault`,
      fix: "Restore from private backup via: node scripts/transfer_state.mjs import <backup-dir>",
    },
    {
      name: "GitHub CLI (optional auto-PR)",
      required: false,
      ok: ghAuth.ok,
      detail: ghAuth.ok ? "Authenticated" : "Not logged in / missing",
      fix: "gh auth login",
    },
    {
      name: "Ollama (optional local LLM)",
      required: false,
      ok: ollamaVer.ok,
      detail: ollamaVer.ok ? ollamaVer.out : "Not installed",
      fix: "Install Ollama only if local offline LLM fallback is desired",
    },
  ];

  const missingRequired = checks.filter((c) => c.required && !c.ok);
  const report = {
    ok: missingRequired.length === 0,
    repoRoot: REPO_ROOT,
    branch: branchRes.out || null,
    checks,
    missingRequiredCount: missingRequired.length,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("=== Option-Trading Laptop Setup Doctor ===");
    console.log(`Repo: ${REPO_ROOT}`);
    for (const c of checks) {
      const tag = c.ok ? "[OK]" : c.required ? "[MISSING]" : "[OPTIONAL]";
      console.log(`${tag.padEnd(11)} ${c.name}: ${c.detail}`);
      if (!c.ok) console.log(`            -> Fix: ${c.fix}`);
    }
    console.log("");
    if (report.ok) {
      console.log("RESULT: All required setup checks PASS. Run `npm start` inside `nse-dashboard/` and open http://localhost:5002");
    } else {
      console.log(`RESULT: ${missingRequired.length} required item(s) missing. Run the fixes listed above.`);
    }
  }
  return report;
}

function tryCheckpointSqlite(dbPath) {
  if (!fs.existsSync(dbPath)) return { checkpointed: false };
  let db = null;
  try {
    db = new DatabaseSync(dbPath);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    return { checkpointed: true };
  } catch (err) {
    return { checkpointed: false, warning: String(err?.message || "locked") };
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

function copyFileSafe(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return fs.statSync(dest).size;
}

function runExport(rawDest, { noEnv = false, allowInsideRepo = false } = {}) {
  const destDir = path.resolve(rawDest || DEFAULT_EXPORT_DIR);
  const relToRepo = path.relative(REPO_ROOT, destDir);
  const isInsideRepo = relToRepo === "" || (!relToRepo.startsWith("..") && !path.isAbsolute(relToRepo));
  if (isInsideRepo && !allowInsideRepo) {
    console.error(`ERROR: Refusing to export inside the Git repository (${destDir}). Choose an external folder such as ${DEFAULT_EXPORT_DIR}`);
    process.exit(1);
  }

  fs.mkdirSync(destDir, { recursive: true });
  let filesCopied = 0;
  let bytesCopied = 0;
  const warnings = [];

  // Checkpoint SQLite WAL files cleanly before copying
  for (const name of ["workforce.db", "rag_vectors.db"]) {
    const p = path.join(SHARDS_DIR, name);
    const cp = tryCheckpointSqlite(p);
    if (!cp.checkpointed && cp.warning) {
      warnings.push(`Could not truncate WAL for ${name} (${cp.warning}); copying DB + WAL/SHM together. Stop npm start first for cleanest snapshot.`);
    }
  }

  // 1. Root .env (unless excluded)
  if (!noEnv && fs.existsSync(ENV_FILE)) {
    bytesCopied += copyFileSafe(ENV_FILE, path.join(destDir, ".env"));
    filesCopied += 1;
  }

  // 2. Top-level data JSON files
  if (fs.existsSync(DATA_DIR)) {
    for (const entry of fs.readdirSync(DATA_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json") || SKIP_DB_NAMES.has(entry.name)) continue;
      bytesCopied += copyFileSafe(
        path.join(DATA_DIR, entry.name),
        path.join(destDir, "nse-dashboard", "data", entry.name)
      );
      filesCopied += 1;
    }
  }

  // 3. Shards directory (SQLite DBs + WAL/SHM if non-empty + JSON shards + shard subdirectories)
  if (fs.existsSync(SHARDS_DIR)) {
    const exportShardsRecursive = (srcDir, destDir) => {
      fs.mkdirSync(destDir, { recursive: true });
      for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (SKIP_DB_NAMES.has(entry.name)) continue;
        const src = path.join(srcDir, entry.name);
        const dest = path.join(destDir, entry.name);
        if (entry.isDirectory()) {
          exportShardsRecursive(src, dest);
        } else if (entry.isFile()) {
          const isDbOrSidecar = /\.(db|db-wal|db-shm|json)$/i.test(entry.name);
          if (!isDbOrSidecar) continue;
          const sz = fs.statSync(src).size;
          if (/\.(db-wal|db-shm)$/i.test(entry.name) && sz === 0) continue;
          bytesCopied += copyFileSafe(src, dest);
          filesCopied += 1;
        }
      }
    };
    exportShardsRecursive(SHARDS_DIR, path.join(destDir, "nse-dashboard", "data", "shards"));
  }

  // 4. Historical Vault JSONs
  if (fs.existsSync(VAULT_DIR)) {
    for (const entry of fs.readdirSync(VAULT_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      bytesCopied += copyFileSafe(
        path.join(VAULT_DIR, entry.name),
        path.join(destDir, "nse-dashboard", "data", "historical_vault", entry.name)
      );
      filesCopied += 1;
    }
  }

  const branchRes = runCmd("git branch --show-current");
  const manifest = {
    createdAt: new Date().toISOString(),
    branch: branchRes.out || null,
    includesEnv: Boolean(!noEnv && fs.existsSync(ENV_FILE)),
    filesCopied,
    totalMB: Number((bytesCopied / (1024 * 1024)).toFixed(2)),
    warnings,
    excludedSecrets: [".operator_token", "nse-dashboard/data/automation/.operator_token", ".agent_worktrees/"],
  };
  fs.writeFileSync(path.join(destDir, "backup_manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

  console.log("=== Private Backup Exported Successfully ===");
  console.log(`Destination : ${destDir}`);
  console.log(`Files copied: ${filesCopied} (${manifest.totalMB} MB)`);
  console.log(`Includes .env: ${manifest.includesEnv ? "YES (KEEP PRIVATE!)" : "NO"}`);
  for (const w of warnings) console.log(`WARNING: ${w}`);
  console.log("");
  console.log("Copy this folder via USB/pendrive or private cloud to the new laptop (NEVER push it to GitHub).");
  console.log(`Then on the new laptop run: node scripts/transfer_state.mjs import "<path-to-backup>"`);
}

function copyDirRecursive(srcDir, destDir) {
  let files = 0;
  let bytes = 0;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (SKIP_DB_NAMES.has(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      const sub = copyDirRecursive(srcPath, destPath);
      files += sub.files;
      bytes += sub.bytes;
    } else if (entry.isFile()) {
      // Remove stale WAL/SHM if importing a fresh DB without sidecars
      if (entry.name.endsWith(".db")) {
        for (const ext of ["-wal", "-shm"]) {
          const sideSrc = path.join(srcDir, `${entry.name}${ext}`);
          const sideDest = path.join(destDir, `${entry.name}${ext}`);
          if (!fs.existsSync(sideSrc) && fs.existsSync(sideDest)) {
            try { fs.unlinkSync(sideDest); } catch { /* ignore */ }
          }
        }
      }
      bytes += copyFileSafe(srcPath, destPath);
      files += 1;
    }
  }
  return { files, bytes };
}

function runImport(rawSrc, { skipEnv = false } = {}) {
  if (!rawSrc) {
    console.error("ERROR: Provide the backup directory path: node scripts/transfer_state.mjs import <srcDir>");
    process.exit(1);
  }
  const srcDir = path.resolve(rawSrc);
  if (!fs.existsSync(srcDir)) {
    console.error(`ERROR: Backup directory not found: ${srcDir}`);
    process.exit(1);
  }

  let filesRestored = 0;
  let bytesRestored = 0;

  const srcEnv = path.join(srcDir, ".env");
  if (!skipEnv && fs.existsSync(srcEnv)) {
    bytesRestored += copyFileSafe(srcEnv, ENV_FILE);
    filesRestored += 1;
  }

  const srcData = path.join(srcDir, "nse-dashboard", "data");
  if (fs.existsSync(srcData)) {
    const res = copyDirRecursive(srcData, DATA_DIR);
    filesRestored += res.files;
    bytesRestored += res.bytes;
  } else {
    console.error(`ERROR: Expected ${srcData} inside backup folder.`);
    process.exit(1);
  }

  console.log("=== Private Backup Restored ===");
  console.log(`Source        : ${srcDir}`);
  console.log(`Files restored: ${filesRestored} (${(bytesRestored / (1024 * 1024)).toFixed(2)} MB)`);
  console.log("");
  runDoctor({ asJson: false });
}

const args = process.argv.slice(2);
const cmd = String(args[0] || "doctor").toLowerCase();
const flags = new Set(args.filter((a) => a.startsWith("--")));
const positional = args.slice(1).filter((a) => !a.startsWith("--"));

if (cmd === "doctor") {
  const report = runDoctor({ asJson: flags.has("--json") });
  process.exit(report.ok ? 0 : 1);
} else if (cmd === "export") {
  runExport(positional[0], { noEnv: flags.has("--no-env"), allowInsideRepo: flags.has("--allow-inside-repo") });
} else if (cmd === "import") {
  runImport(positional[0], { skipEnv: flags.has("--skip-env") });
} else {
  console.error("Usage: node scripts/transfer_state.mjs <doctor|export|import> [dir] [--json] [--no-env] [--skip-env]");
  process.exit(1);
}
