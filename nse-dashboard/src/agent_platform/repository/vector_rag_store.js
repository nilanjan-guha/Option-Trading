/**
 * Persistent Hybrid Vector + BM25 Semantic RAG Database
 * (src/agent_platform/repository/vector_rag_store.js)
 *
 * Uses built-in `node:sqlite` (`DatabaseSync`, WAL mode) at `data/shards/rag_vectors.db`
 * with clean in-memory fallback if an older Node runtime lacks `node:sqlite`.
 *
 * Dual embedding strategy:
 *   1. Optional local Ollama embeddings (`process.env.OLLAMA_EMBED_MODEL` when online).
 *   2. Deterministic zero-dependency dense semantic feature-hash vector (256-dim L2-normalized)
 *      combining word unigrams, bigrams, camelCase/snake_case sub-tokens, and char 3-grams.
 *
 * Retrieval fuses Vector Cosine Similarity + Lexical BM25 via Reciprocal Rank Fusion (RRF).
 */

import crypto from "crypto";
import path from "path";
import { createRequire } from "module";
import { ensureDir } from "../../automation_agents/redactor.js";
import { buildWholeProjectIndex, DASHBOARD_ROOT } from "./project_indexer.js";

const DB_DIR = path.join(DASHBOARD_ROOT, "data", "shards");
export const VECTOR_RAG_DB_PATH = path.join(DB_DIR, "rag_vectors.db");
const VECTOR_DIMS = 256;

let _db = null;
let _mode = "uninitialized"; // "sqlite" | "memory"
const _memStore = new Map(); // chunkId -> row
let _lastSyncAt = null;
let _lastEmbeddingModel = "local-hash-256";
let _ollamaProbeCache = { checkedAt: 0, available: false, model: null };

function getRagDb() {
  if (_mode === "sqlite") return _db;
  if (_mode === "memory") return null;
  try {
    ensureDir(DB_DIR);
    const req = createRequire(import.meta.url);
    const sqlite = req("node:sqlite");
    if (!sqlite?.DatabaseSync) {
      _mode = "memory";
      return null;
    }
    _db = new sqlite.DatabaseSync(VECTOR_RAG_DB_PATH);
    _db.exec("PRAGMA journal_mode = WAL;");
    _db.exec("PRAGMA synchronous = NORMAL;");
    _db.exec("PRAGMA busy_timeout = 5000;");
    _db.exec(`
      CREATE TABLE IF NOT EXISTS rag_chunks (
        chunk_id TEXT PRIMARY KEY,
        namespace TEXT NOT NULL,
        source_path TEXT NOT NULL,
        start_line INTEGER DEFAULT 0,
        end_line INTEGER DEFAULT 0,
        kind TEXT DEFAULT 'OTHER',
        content_hash TEXT NOT NULL,
        text TEXT NOT NULL,
        meta_json TEXT DEFAULT '{}',
        vector_json TEXT NOT NULL,
        embedding_model TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rag_ns ON rag_chunks(namespace);
      CREATE INDEX IF NOT EXISTS idx_rag_kind ON rag_chunks(kind);
      CREATE TABLE IF NOT EXISTS rag_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    _mode = "sqlite";
    return _db;
  } catch {
    _mode = "memory";
    return null;
  }
}

export function splitSemanticTokens(text = "") {
  const spaced = String(text || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_/\\.:;(){}\[\],<>"'`=+-]+/g, " ")
    .toLowerCase();
  return spaced.split(/\s+/).filter((t) => t.length >= 2 && t.length <= 40);
}

/**
 * Signed feature-hashing dense semantic vector (256-dim, L2-normalized).
 * Captures unigrams, bigrams, camelCase/snake_case sub-tokens & character 3-grams
 * deterministically with zero external network calls.
 */
export function computeLocalSemanticVector(text = "", dims = VECTOR_DIMS) {
  const vec = new Float64Array(dims);
  const tokens = splitSemanticTokens(text);
  if (!tokens.length) return Array.from(vec);

  const addFeature = (feat, weight) => {
    const h = crypto.createHash("sha1").update(feat).digest();
    const bucket = h.readUInt16BE(0) % dims;
    const sign = (h[2] & 1) === 0 ? 1 : -1;
    vec[bucket] += sign * weight;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    addFeature(`u:${tok}`, 1.0);
    if (i + 1 < tokens.length) {
      addFeature(`b:${tok}_${tokens[i + 1]}`, 0.7);
    }
    if (tok.length >= 4 && tok.length <= 20) {
      for (let g = 0; g <= tok.length - 3 && g < 12; g += 1) {
        addFeature(`c:${tok.slice(g, g + 3)}`, 0.22);
      }
    }
  }

  let norm = 0;
  for (let i = 0; i < dims; i += 1) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < dims; i += 1) vec[i] = Number((vec[i] / norm).toFixed(5));
  }
  return Array.from(vec);
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = Number(a[i] || 0);
    const y = Number(b[i] || 0);
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

async function tryOllamaEmbedding(text) {
  const model = process.env.OLLAMA_EMBED_MODEL || "";
  if (!model || process.env.OLLAMA_ENABLED === "false") return null;
  const now = Date.now();
  if (!_ollamaProbeCache.available && now - _ollamaProbeCache.checkedAt < 60_000) return null;
  const baseUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434/v1").replace(/\/+$/, "");
  try {
    const res = await fetch(`${baseUrl}/embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer ollama" },
      body: JSON.stringify({ model, input: String(text || "").slice(0, 2000) }),
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) {
      _ollamaProbeCache = { checkedAt: now, available: false, model };
      return null;
    }
    const data = await res.json();
    const emb = data?.data?.[0]?.embedding;
    if (Array.isArray(emb) && emb.length > 0) {
      _ollamaProbeCache = { checkedAt: now, available: true, model };
      _lastEmbeddingModel = `ollama:${model}`;
      return { vector: emb, model: `ollama:${model}` };
    }
  } catch {
    _ollamaProbeCache = { checkedAt: now, available: false, model };
  }
  return null;
}

export async function embedTextForRag(text) {
  const remote = await tryOllamaEmbedding(text);
  if (remote) return remote;
  return { vector: computeLocalSemanticVector(text), model: "local-hash-256" };
}

export function upsertKnowledgeDocument({
  id,
  namespace = "knowledge",
  sourcePath = "memory",
  startLine = 0,
  endLine = 0,
  kind = "KNOWLEDGE",
  text = "",
  meta = {},
} = {}) {
  const cleanText = String(text || "").trim().slice(0, 4000);
  if (!id || !cleanText) return { ok: false, error: "id and text required" };
  const chunkId = `${namespace}:${String(id)}`;
  const contentHash = crypto.createHash("sha256").update(cleanText).digest("hex").slice(0, 16);
  const vector = computeLocalSemanticVector(`${sourcePath} ${kind} ${cleanText}`);
  const now = new Date().toISOString();
  const db = getRagDb();
  const metaJson = JSON.stringify(meta || {});
  const vecJson = JSON.stringify(vector);

  if (db) {
    const existing = db.prepare("SELECT content_hash FROM rag_chunks WHERE chunk_id = ?").get(chunkId);
    if (existing && existing.content_hash === contentHash) {
      return { ok: true, skipped: true, chunkId };
    }
    db.prepare(`
      INSERT OR REPLACE INTO rag_chunks (
        chunk_id, namespace, source_path, start_line, end_line, kind,
        content_hash, text, meta_json, vector_json, embedding_model, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(chunkId, namespace, String(sourcePath), Number(startLine || 0), Number(endLine || 0), String(kind), contentHash, cleanText, metaJson, vecJson, "local-hash-256", now);
    return { ok: true, chunkId, contentHash };
  }

  _memStore.set(chunkId, {
    chunk_id: chunkId,
    namespace,
    source_path: String(sourcePath),
    start_line: Number(startLine || 0),
    end_line: Number(endLine || 0),
    kind: String(kind),
    content_hash: contentHash,
    text: cleanText,
    meta_json: metaJson,
    vector_json: vecJson,
    embedding_model: "local-hash-256",
    updated_at: now,
  });
  return { ok: true, chunkId, contentHash };
}

export function syncCodebaseToVectorRag(force = false) {
  const idx = buildWholeProjectIndex(force);
  const db = getRagDb();
  const now = new Date().toISOString();
  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let removed = 0;
  const seenIds = new Set();

  if (db) {
    const existingRows = db.prepare("SELECT chunk_id, content_hash FROM rag_chunks WHERE namespace = 'codebase'").all();
    const existingMap = new Map(existingRows.map((r) => [r.chunk_id, r.content_hash]));
    const stmtUpsert = db.prepare(`
      INSERT OR REPLACE INTO rag_chunks (
        chunk_id, namespace, source_path, start_line, end_line, kind,
        content_hash, text, meta_json, vector_json, embedding_model, updated_at
      ) VALUES (?, 'codebase', ?, ?, ?, ?, ?, ?, ?, ?, 'local-hash-256', ?)
    `);

    db.exec("BEGIN;");
    try {
      for (const ch of idx.chunks) {
        const cid = `codebase:${ch.id}`;
        seenIds.add(cid);
        const snippet = String(ch.text || "").slice(0, 2200);
        const h = crypto.createHash("sha256").update(snippet).digest("hex").slice(0, 16);
        const prevH = existingMap.get(cid);
        if (!force && prevH === h) {
          unchanged += 1;
          continue;
        }
        const vec = computeLocalSemanticVector(`${ch.relPath} ${ch.repoModule} ${snippet}`);
        stmtUpsert.run(
          cid,
          ch.relPath,
          ch.startLine,
          ch.endLine,
          ch.kind,
          h,
          snippet,
          JSON.stringify({ repoModule: ch.repoModule }),
          JSON.stringify(vec),
          now
        );
        if (prevH) updated += 1;
        else inserted += 1;
      }

      const stmtDel = db.prepare("DELETE FROM rag_chunks WHERE chunk_id = ?");
      for (const oldId of existingMap.keys()) {
        if (!seenIds.has(oldId)) {
          stmtDel.run(oldId);
          removed += 1;
        }
      }
      db.prepare("INSERT OR REPLACE INTO rag_meta (key, value) VALUES ('last_code_sync_at', ?)").run(now);
      db.prepare("INSERT OR REPLACE INTO rag_meta (key, value) VALUES ('last_git_head', ?)").run(String(idx.gitHead || ""));
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  } else {
    for (const ch of idx.chunks) {
      const cid = `codebase:${ch.id}`;
      seenIds.add(cid);
      const snippet = String(ch.text || "").slice(0, 2200);
      const h = crypto.createHash("sha256").update(snippet).digest("hex").slice(0, 16);
      const prev = _memStore.get(cid);
      if (!force && prev?.content_hash === h) {
        unchanged += 1;
        continue;
      }
      _memStore.set(cid, {
        chunk_id: cid,
        namespace: "codebase",
        source_path: ch.relPath,
        start_line: ch.startLine,
        end_line: ch.endLine,
        kind: ch.kind,
        content_hash: h,
        text: snippet,
        meta_json: JSON.stringify({ repoModule: ch.repoModule }),
        vector_json: JSON.stringify(computeLocalSemanticVector(`${ch.relPath} ${ch.repoModule} ${snippet}`)),
        embedding_model: "local-hash-256",
        updated_at: now,
      });
      if (prev) updated += 1;
      else inserted += 1;
    }
  }

  _lastSyncAt = now;
  return {
    ok: true,
    storageMode: _mode === "sqlite" ? "node:sqlite (WAL)" : "memory-fallback",
    embeddingModel: _lastEmbeddingModel,
    gitHead: idx.gitHead,
    totalChunks: idx.chunks.length,
    inserted,
    updated,
    unchanged,
    removed,
    syncedAt: now,
  };
}

/**
 * Hybrid Vector Cosine + Lexical BM25 search fused with Reciprocal Rank Fusion (RRF).
 */
export function hybridRagSearch(query, { namespace = null, kinds = null, topK = 8, autoSyncCode = true } = {}) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) return { ok: true, mode: "empty", totalIndexed: 0, hits: [] };

  const db = getRagDb();
  if (autoSyncCode && (namespace === null || namespace === "codebase")) {
    const codeCount = db
      ? Number(db.prepare("SELECT COUNT(*) AS c FROM rag_chunks WHERE namespace = 'codebase'").get()?.c || 0)
      : [..._memStore.values()].filter((r) => r.namespace === "codebase").length;
    if (codeCount === 0) {
      try { syncCodebaseToVectorRag(false); } catch { /* ignore */ }
    }
  }

  const kindSet = Array.isArray(kinds) && kinds.length ? new Set(kinds.map((k) => String(k).toUpperCase())) : null;
  let rows = [];
  if (db) {
    rows = namespace
      ? db.prepare("SELECT * FROM rag_chunks WHERE namespace = ?").all(namespace)
      : db.prepare("SELECT * FROM rag_chunks").all();
  } else {
    rows = [..._memStore.values()].filter((r) => !namespace || r.namespace === namespace);
  }
  if (kindSet) rows = rows.filter((r) => kindSet.has(r.kind));
  if (!rows.length) return { ok: true, mode: "hybrid-rrf", totalIndexed: 0, hits: [] };

  const qVec = computeLocalSemanticVector(cleanQuery);
  const qTokens = splitSemanticTokens(cleanQuery);
  const qSet = new Set(qTokens);

  const df = new Map();
  const tokenizedDocs = rows.map((r) => {
    const toks = splitSemanticTokens(`${r.source_path} ${r.kind} ${r.text}`);
    const tf = new Map();
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) {
      if (qSet.has(t)) df.set(t, (df.get(t) || 0) + 1);
    }
    return { tf, len: Math.max(1, toks.length) };
  });
  const avgLen = tokenizedDocs.reduce((s, d) => s + d.len, 0) / Math.max(1, tokenizedDocs.length);
  const N = rows.length;

  const scored = rows.map((r, i) => {
    let vec = [];
    try { vec = JSON.parse(r.vector_json || "[]"); } catch { vec = []; }
    const vectorScore = vec.length === qVec.length ? cosineSimilarity(qVec, vec) : 0;

    let lexicalScore = 0;
    const { tf, len } = tokenizedDocs[i];
    for (const qt of qTokens) {
      const f = tf.get(qt) || 0;
      if (!f) continue;
      const docFreq = df.get(qt) || 1;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      lexicalScore += idf * ((f * 2.45) / (f + 1.45 * (0.28 + (0.72 * len) / avgLen)));
    }
    return { row: r, vectorScore, lexicalScore };
  });

  const byVec = [...scored].sort((a, b) => b.vectorScore - a.vectorScore);
  const byLex = [...scored].sort((a, b) => b.lexicalScore - a.lexicalScore);
  const vecRank = new Map(byVec.map((x, idx) => [x.row.chunk_id, idx + 1]));
  const lexRank = new Map(byLex.map((x, idx) => [x.row.chunk_id, idx + 1]));

  const fused = scored
    .filter((x) => x.vectorScore > 0.05 || x.lexicalScore > 0)
    .map((x) => {
      const rrf = (x.vectorScore > 0 ? 1 / (60 + vecRank.get(x.row.chunk_id)) : 0) +
                  (x.lexicalScore > 0 ? 1 / (60 + lexRank.get(x.row.chunk_id)) : 0);
      let meta = {};
      try { meta = JSON.parse(x.row.meta_json || "{}"); } catch { meta = {}; }
      return {
        chunkId: x.row.chunk_id,
        namespace: x.row.namespace,
        sourcePath: x.row.source_path,
        startLine: x.row.start_line,
        endLine: x.row.end_line,
        kind: x.row.kind,
        score: Number(rrf.toFixed(5)),
        vectorScore: Number(x.vectorScore.toFixed(4)),
        lexicalScore: Number(x.lexicalScore.toFixed(4)),
        snippet: x.row.text.slice(0, 720),
        meta,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(30, Number(topK || 8))));

  return {
    ok: true,
    mode: "hybrid-rrf(vector+bm25)",
    storageMode: _mode === "sqlite" ? "node:sqlite (WAL)" : "memory-fallback",
    embeddingModel: _lastEmbeddingModel,
    totalIndexed: rows.length,
    hits: fused,
  };
}

export function getVectorRagStats() {
  const db = getRagDb();
  const byNamespace = {};
  let totalChunks = 0;
  let lastSyncedAt = _lastSyncAt;
  if (db) {
    const rows = db.prepare("SELECT namespace, COUNT(*) AS cnt FROM rag_chunks GROUP BY namespace").all();
    for (const r of rows) {
      byNamespace[r.namespace] = Number(r.cnt || 0);
      totalChunks += Number(r.cnt || 0);
    }
    const metaRow = db.prepare("SELECT value FROM rag_meta WHERE key = 'last_code_sync_at'").get();
    if (metaRow?.value) lastSyncedAt = metaRow.value;
  } else {
    for (const r of _memStore.values()) {
      byNamespace[r.namespace] = (byNamespace[r.namespace] || 0) + 1;
      totalChunks += 1;
    }
  }
  return {
    ok: true,
    storageMode: _mode === "sqlite" ? "node:sqlite (WAL)" : "memory-fallback",
    dbPath: _mode === "sqlite" ? "data/shards/rag_vectors.db" : null,
    embeddingModel: _lastEmbeddingModel,
    vectorDims: VECTOR_DIMS,
    totalChunks,
    byNamespace,
    lastSyncedAt,
  };
}
