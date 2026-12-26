/**
 * Whole-Repository & Submodule Content-Hashed Indexer (agent_platform/repository/project_indexer.js)
 *
 * Indexes `nse-dashboard` PLUS sibling integration modules (`freellmapi`, `Moneycontrol_api`,
 * `fii-dii-activity-api`, `nse-mcp`) and root `.github/` workflows across JS/TS/Python/React/CSS/JSON/MD.
 * Uses SHA-256 content hashes + Git HEAD for exact freshness.
 */

import { execFileSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { classifyPathRisk } from "../policy_engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..", "..", "..", "..");
export const DASHBOARD_ROOT = path.resolve(__dirname, "..", "..", "..");

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  ".agent_worktrees",
  "automation",
  "backups",
  "shards",
  "__pycache__",
  ".venv",
  "venv",
  ".claude",
  "repo-assets",
]);

const ALLOWED_EXTENSIONS = new Set([".js", ".mjs", ".ts", ".tsx", ".py", ".jsx", ".css", ".html", ".json", ".md", ".yml", ".yaml"]);
const SKIP_LARGE_DATA = new Set([
  "dataset_cache.json",
  "vault_manifest.json",
  "upstox_nse_master_eq_fo.json",
  "ai_stock_bot_history.json",
  "ai_research_memory.json",
  "timing_flow_journal.json",
  "learned_patterns.json",
  "gap_predictions.json",
  "gap_candle_stats.json",
  "package-lock.json",
]);

const SUBMODULE_SKIP_DIRS = new Set([
  "docs",
  "desktop",
  "examples",
  "cli",
  "client",
  "data",
  "tests",
  "test",
  "__tests__",
  "locales",
  "i18n",
  "public",
  "static",
  "assets",
  "coverage",
  "playwright-report",
  ".next",
]);
const SUBMODULE_DIRS = ["freellmapi", "Moneycontrol_api", "fii-dii-activity-api", "nse-mcp", "ml_service"];
const DEFAULT_MAX_SUBMODULE_FILES = Math.max(0, Number(process.env.REPO_INDEX_MAX_SUBMODULE_FILES || 150));
const CHUNK_LINES = 50;
const CHUNK_STRIDE = 38;

let _repoIndexCache = {
  signature: "",
  gitHead: "",
  builtAt: null,
  files: [],
  chunks: [],
  df: new Map(),
  avgLen: 1,
  fileHashes: new Map(),
  incrementalDiff: { added: 0, modified: 0, removed: 0, unchanged: 0 },
};

function classifyFileKind(rel) {
  if (rel.startsWith("tests/") || rel.includes(".test.") || rel.includes("/tests/") || rel.includes("/__tests__/")) return "TEST";
  if (rel.startsWith("scripts/") || rel.includes("/scripts/")) return "SCRIPT";
  if (rel.startsWith(".github/") || rel.endsWith(".yml") || rel.endsWith(".yaml")) return "CI";
  if (rel.endsWith(".py")) return "PYTHON";
  if (rel.endsWith(".css")) return "STYLE";
  if (rel.endsWith(".jsx") || rel.endsWith(".tsx") || (rel.includes("/client/") && (rel.endsWith(".js") || rel.endsWith(".ts") || rel.endsWith(".html"))) || rel.startsWith("client/")) return "FRONTEND";
  if (SUBMODULE_DIRS.some((m) => rel.startsWith(`${m}/`))) return "SUBMODULE";
  if (rel.startsWith("src/")) return "BACKEND";
  if (rel.endsWith(".json")) return "CONFIG";
  if (rel.endsWith(".md")) return "DOC";
  return "OTHER";
}

export function tokenizeCode(text = "") {
  return String(text)
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2 && t.length <= 48);
}

function extractSymbols(text = "", kind = "") {
  const syms = [];
  if (["BACKEND", "FRONTEND", "SCRIPT", "TEST", "SUBMODULE"].includes(kind)) {
    for (const m of text.matchAll(/\bexport\s+(?:async\s+)?(?:function\*?|const|class|default\s+function)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      if (!syms.includes(m[1])) syms.push(m[1]);
    }
    for (const m of text.matchAll(/\bapp\.(get|post|put|delete)\(\s*["']([^"']+)["']/g)) {
      syms.push(`${m[1].toUpperCase()} ${m[2]}`);
    }
  } else if (kind === "PYTHON") {
    for (const m of text.matchAll(/^(?:async\s+)?(?:def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
      if (!syms.includes(m[1])) syms.push(m[1]);
    }
  }
  return syms.slice(0, 24);
}

function collectFiles(dir, out = [], { isSubmodule = false, maxSubmoduleFiles = DEFAULT_MAX_SUBMODULE_FILES } = {}) {
  if (!fs.existsSync(dir)) return out;
  if (isSubmodule && maxSubmoduleFiles > 0 && out.length >= maxSubmoduleFiles) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    if (isSubmodule && SUBMODULE_SKIP_DIRS.has(entry.name)) continue;
    if (entry.name.startsWith(".env") || entry.name === ".operator_token") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, out, { isSubmodule, maxSubmoduleFiles });
    } else if (entry.isFile()) {
      if (SKIP_LARGE_DATA.has(entry.name)) continue;
      if (isSubmodule && /\.(md|lock|txt)$/i.test(entry.name)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) continue;
      const stat = fs.statSync(full);
      if (stat.size > 350_000) continue;
      out.push(full);
      if (isSubmodule && maxSubmoduleFiles > 0 && out.length >= maxSubmoduleFiles) return out;
    }
  }
  return out;
}

function getCurrentGitHead() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT, stdio: "pipe", timeout: 2500 }).toString().trim();
  } catch {
    return "no-git";
  }
}

export function buildWholeProjectIndex(force = false, options = {}) {
  const maxSubmoduleFiles = options?.maxSubmoduleFiles !== undefined
    ? Math.max(0, Number(options.maxSubmoduleFiles))
    : DEFAULT_MAX_SUBMODULE_FILES;
  const roots = [
    path.join(DASHBOARD_ROOT, "src"),
    path.join(DASHBOARD_ROOT, "client", "src"),
    path.join(DASHBOARD_ROOT, "client", "index.html"),
    path.join(DASHBOARD_ROOT, "client", "package.json"),
    path.join(DASHBOARD_ROOT, "scripts"),
    path.join(DASHBOARD_ROOT, "tests"),
    path.join(DASHBOARD_ROOT, "package.json"),
    path.join(DASHBOARD_ROOT, "data", "strategy_config.json"),
    path.join(REPO_ROOT, ".github"),
    path.join(REPO_ROOT, ".gitmodules"),
    path.join(REPO_ROOT, ".gitignore"),
    path.join(REPO_ROOT, "docs"),
    path.join(REPO_ROOT, "scripts"),
  ];

  const absFiles = [];
  for (const r of roots) {
    if (!fs.existsSync(r)) continue;
    const st = fs.statSync(r);
    if (st.isDirectory()) collectFiles(r, absFiles, { isSubmodule: false });
    else if (st.isFile()) absFiles.push(r);
  }
  for (const m of SUBMODULE_DIRS) {
    const subDir = path.join(REPO_ROOT, m);
    if (fs.existsSync(subDir)) {
      const subCollected = collectFiles(subDir, [], { isSubmodule: true, maxSubmoduleFiles });
      absFiles.push(...subCollected);
    }
  }
  // Include Python ML tests explicitly even when SUBMODULE_SKIP_DIRS skips generic `tests/`
  const mlTestsDir = path.join(REPO_ROOT, "ml_service", "tests");
  if (fs.existsSync(mlTestsDir)) {
    for (const f of fs.readdirSync(mlTestsDir)) {
      if (f.endsWith(".py")) {
        const full = path.join(mlTestsDir, f);
        if (!absFiles.includes(full)) absFiles.push(full);
      }
    }
  }

  const fileEntries = [];
  const sigParts = [];
  for (const abs of absFiles) {
    const insideDashboard = abs.startsWith(DASHBOARD_ROOT + path.sep);
    const rel = insideDashboard
      ? path.relative(DASHBOARD_ROOT, abs).replace(/\\/g, "/")
      : path.relative(REPO_ROOT, abs).replace(/\\/g, "/");
    let buf;
    try {
      buf = fs.readFileSync(abs);
    } catch {
      continue;
    }
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 16);
    sigParts.push(`${rel}:${sha256}`);
    fileEntries.push({ abs, rel, repoModule: insideDashboard ? "nse-dashboard" : (rel.split("/")[0] || "root"), text: buf.toString("utf8"), sha256, bytes: buf.length });
  }

  const gitHead = getCurrentGitHead();
  const signature = `${gitHead}|${sigParts.sort().join("|")}`;
  if (!force && _repoIndexCache.signature === signature && _repoIndexCache.chunks.length > 0) {
    return _repoIndexCache;
  }

  const files = [];
  const chunks = [];
  const df = new Map();
  let totalTokens = 0;

  for (const fe of fileEntries) {
    const kind = classifyFileKind(fe.rel);
    const lines = fe.text.split(/\r?\n/);
    const symbols = extractSymbols(fe.text, kind);
    const risk = classifyPathRisk(fe.rel);

    files.push({
      relPath: fe.rel,
      absPath: fe.abs,
      repoModule: fe.repoModule,
      kind,
      lines: lines.length,
      sha256: fe.sha256,
      bytes: fe.bytes,
      symbols,
      riskLevel: risk.riskLevel,
      isProtected: risk.isProtected,
    });

    for (let i = 0; i < lines.length; i += CHUNK_STRIDE) {
      const end = Math.min(lines.length, i + CHUNK_LINES);
      const snippet = lines.slice(i, end).join("\n");
      if (snippet.trim().length < 15) continue;
      const tokens = tokenizeCode(`${fe.rel} ${fe.repoModule} ${symbols.join(" ")} ${snippet}`);
      if (!tokens.length) continue;
      const tf = new Map();
      for (const tok of tokens) tf.set(tok, (tf.get(tok) || 0) + 1);
      for (const tok of tf.keys()) df.set(tok, (df.get(tok) || 0) + 1);
      totalTokens += tokens.length;
      chunks.push({
        id: `${fe.rel}:${i + 1}-${end}`,
        relPath: fe.rel,
        repoModule: fe.repoModule,
        startLine: i + 1,
        endLine: end,
        kind,
        text: snippet,
        tf,
        len: tokens.length,
      });
      if (end >= lines.length) break;
    }
  }

  const prevHashes = _repoIndexCache.fileHashes || new Map();
  const nextHashes = new Map();
  let added = 0;
  let modified = 0;
  let unchanged = 0;
  for (const fe of fileEntries) {
    nextHashes.set(fe.rel, fe.sha256);
    if (!prevHashes.has(fe.rel)) added += 1;
    else if (prevHashes.get(fe.rel) !== fe.sha256) modified += 1;
    else unchanged += 1;
  }
  let removed = 0;
  for (const k of prevHashes.keys()) {
    if (!nextHashes.has(k)) removed += 1;
  }

  _repoIndexCache = {
    signature,
    gitHead,
    builtAt: new Date().toISOString(),
    files,
    chunks,
    df,
    avgLen: chunks.length ? totalTokens / chunks.length : 1,
    fileHashes: nextHashes,
    incrementalDiff: { added, modified, removed, unchanged },
  };
  return _repoIndexCache;
}

export function getWholeProjectIndexStats() {
  const idx = buildWholeProjectIndex();
  const byKind = {};
  const byModule = {};
  for (const f of idx.files) {
    byKind[f.kind] = (byKind[f.kind] || 0) + 1;
    byModule[f.repoModule] = (byModule[f.repoModule] || 0) + 1;
  }
  return {
    gitHead: idx.gitHead,
    builtAt: idx.builtAt,
    fileCount: idx.files.length,
    chunkCount: idx.chunks.length,
    byKind,
    byModule,
    incrementalDiff: idx.incrementalDiff || null,
  };
}
