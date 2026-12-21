/**
 * Whole-Repository Content-Hashed Indexer (agent_platform/repository/project_indexer.js)
 *
 * Indexes backend (.js/.mjs), React frontend (.jsx/.css/.html), scripts, tests, configs, CI,
 * and docs — validated by Git commit SHA + SHA-256 file hashes (never stale mtime alone).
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
  "__pycache__",
  ".claude",
]);

const ALLOWED_EXTENSIONS = new Set([".js", ".mjs", ".jsx", ".css", ".html", ".json", ".md", ".yml", ".yaml"]);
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

const CHUNK_LINES = 50;
const CHUNK_STRIDE = 38;

let _repoIndexCache = {
  signature: "",
  gitHead: "",
  builtAt: null,
  files: [], // { relPath, absPath, kind, lines, sha256, bytes, symbols, riskLevel, isProtected }
  chunks: [], // { id, relPath, startLine, endLine, kind, text, tf, len }
  df: new Map(),
  avgLen: 1,
};

function classifyFileKind(rel) {
  if (rel.startsWith("tests/") || rel.includes(".test.")) return "TEST";
  if (rel.startsWith("scripts/")) return "SCRIPT";
  if (rel.startsWith(".github/") || rel.endsWith(".yml") || rel.endsWith(".yaml")) return "CI";
  if (rel.endsWith(".css")) return "STYLE";
  if (rel.startsWith("client/") && (rel.endsWith(".jsx") || rel.endsWith(".js") || rel.endsWith(".html"))) return "FRONTEND";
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
  if (kind === "BACKEND" || kind === "FRONTEND" || kind === "SCRIPT" || kind === "TEST") {
    for (const m of text.matchAll(/\bexport\s+(?:async\s+)?(?:function\*?|const|class|default\s+function)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
      if (!syms.includes(m[1])) syms.push(m[1]);
    }
    for (const m of text.matchAll(/\bapp\.(get|post|put|delete)\(\s*["']([^"']+)["']/g)) {
      syms.push(`${m[1].toUpperCase()} ${m[2]}`);
    }
  }
  return syms.slice(0, 24);
}

function collectFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    if (entry.name.startsWith(".env") || entry.name === ".operator_token") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, out);
    } else if (entry.isFile()) {
      if (SKIP_LARGE_DATA.has(entry.name)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) continue;
      const stat = fs.statSync(full);
      if (stat.size > 350_000) continue; // Guard against indexing multi-MB dumps
      out.push(full);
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

export function buildWholeProjectIndex(force = false) {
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
  ];

  const absFiles = [];
  for (const r of roots) {
    if (!fs.existsSync(r)) continue;
    const st = fs.statSync(r);
    if (st.isDirectory()) collectFiles(r, absFiles);
    else if (st.isFile()) absFiles.push(r);
  }

  const fileEntries = [];
  const sigParts = [];
  for (const abs of absFiles) {
    const rel = path.relative(DASHBOARD_ROOT, abs).replace(/\\/g, "/").replace(/^\.\.\//, "");
    let buf;
    try {
      buf = fs.readFileSync(abs);
    } catch {
      continue;
    }
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 16);
    sigParts.push(`${rel}:${sha256}`);
    fileEntries.push({ abs, rel, text: buf.toString("utf8"), sha256, bytes: buf.length });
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
      const tokens = tokenizeCode(`${fe.rel} ${symbols.join(" ")} ${snippet}`);
      if (!tokens.length) continue;
      const tf = new Map();
      for (const tok of tokens) tf.set(tok, (tf.get(tok) || 0) + 1);
      for (const tok of tf.keys()) df.set(tok, (df.get(tok) || 0) + 1);
      totalTokens += tokens.length;
      chunks.push({
        id: `${fe.rel}:${i + 1}-${end}`,
        relPath: fe.rel,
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

  _repoIndexCache = {
    signature,
    gitHead,
    builtAt: new Date().toISOString(),
    files,
    chunks,
    df,
    avgLen: chunks.length ? totalTokens / chunks.length : 1,
  };
  return _repoIndexCache;
}

export function getWholeProjectIndexStats() {
  const idx = buildWholeProjectIndex();
  const byKind = {};
  for (const f of idx.files) byKind[f.kind] = (byKind[f.kind] || 0) + 1;
  return {
    gitHead: idx.gitHead,
    builtAt: idx.builtAt,
    fileCount: idx.files.length,
    chunkCount: idx.chunks.length,
    byKind,
  };
}
