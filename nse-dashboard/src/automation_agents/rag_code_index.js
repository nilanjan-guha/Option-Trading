/**
 * Local BM25 Code & Knowledge-Base RAG Index (rag_code_index.js)
 *
 * Indexes real source code chunks (nse-dashboard/src/**.js with exact file:line ranges),
 * active config/playbook metadata, and past FIXED_VERIFIED solutions in memory.
 * Zero external vector DB needed — auto-reindexes when any source file mtime changes.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "..");
const CHUNK_LINES = 45;
const CHUNK_STRIDE = 35;

let _cache = { sig: "", docs: [], df: new Map(), avgLen: 1, builtAt: null };

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2 && t.length <= 42);
}

function walkJs(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkJs(p));
    else if (e.name.endsWith(".js")) out.push(p);
  }
  return out;
}

function buildIndex(knowledgeBase = []) {
  const files = walkJs(SRC_ROOT);
  const sig =
    files
      .map((f) => {
        try { return `${f}:${Math.round(fs.statSync(f).mtimeMs)}`; } catch { return f; }
      })
      .join("|") + `|KB:${knowledgeBase.length}`;

  if (_cache.sig === sig && _cache.docs.length > 0) {
    return _cache;
  }

  const docs = [];
  const df = new Map();
  let totalLen = 0;

  const pushDoc = (id, label, text, kind = "CODE") => {
    const tokens = tokenize(`${label} ${text}`);
    if (!tokens.length) return;
    const tf = new Map();
    for (const tok of tokens) tf.set(tok, (tf.get(tok) || 0) + 1);
    for (const tok of tf.keys()) df.set(tok, (df.get(tok) || 0) + 1);
    totalLen += tokens.length;
    docs.push({
      id,
      label,
      kind,
      snippet: text.slice(0, 720),
      tf,
      len: tokens.length,
    });
  };

  for (const f of files) {
    const rel = path.relative(SRC_ROOT, f).replace(/\\/g, "/");
    let lines;
    try {
      lines = fs.readFileSync(f, "utf8").split(/\r?\n/);
    } catch {
      continue;
    }
    for (let i = 0; i < lines.length; i += CHUNK_STRIDE) {
      const end = Math.min(lines.length, i + CHUNK_LINES);
      const chunk = lines.slice(i, end).join("\n");
      if (chunk.trim().length < 25) continue;
      pushDoc(`${rel}:${i + 1}-${end}`, `${rel}:${i + 1}-${end}`, chunk, "CODE");
      if (end >= lines.length) break;
    }
  }

  for (const kb of knowledgeBase) {
    pushDoc(
      `KB:${kb.id}`,
      `SOLVED ${kb.source} (${kb.fixedAt || ""})`,
      `${kb.message} ${kb.rootCause || ""} ${kb.fixPlan || ""} ${kb.recoveryProof || ""}`,
      "SOLVED_KB"
    );
  }

  _cache = {
    sig,
    docs,
    df,
    avgLen: docs.length ? totalLen / docs.length : 1,
    builtAt: new Date().toISOString(),
  };
  return _cache;
}

/**
 * Retrieve top-K real source code chunks + solved KB entries matching an error/issue via BM25.
 */
export function retrieveRelevantChunks(query, { topK = 4, knowledgeBase = [] } = {}) {
  const idx = buildIndex(knowledgeBase);
  const qToks = [...new Set(tokenize(query))];
  if (!qToks.length || !idx.docs.length) return [];

  const N = idx.docs.length;
  const k1 = 1.5;
  const b = 0.75;
  const scored = [];

  for (const doc of idx.docs) {
    let score = 0;
    for (const q of qToks) {
      const tf = doc.tf.get(q) || 0;
      if (!tf) continue;
      const docFreq = idx.df.get(q) || 1;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const num = tf * (k1 + 1);
      const den = tf + k1 * (1 - b + b * (doc.len / idx.avgLen));
      score += idf * (num / den);
    }
    if (score > 0.25) {
      scored.push({
        id: doc.id,
        label: doc.label,
        kind: doc.kind,
        score: Number(score.toFixed(2)),
        snippet: doc.snippet,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

export function getRagIndexStats() {
  return {
    chunks: _cache.docs.length,
    vocabSize: _cache.df.size,
    builtAt: _cache.builtAt,
  };
}
