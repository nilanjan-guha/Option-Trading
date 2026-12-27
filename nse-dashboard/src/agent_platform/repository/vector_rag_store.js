/**
 * Persistent Self-Enhancing Hybrid Vector + BM25 Semantic RAG Database
 * (src/agent_platform/repository/vector_rag_store.js)
 *
 * Uses built-in `node:sqlite` (`DatabaseSync`, WAL mode) at `data/shards/rag_vectors.db`
 * with clean in-memory fallback if an older Node runtime lacks `node:sqlite`.
 *
 * Features:
 *   1. Deterministic 256-dim L2-normalized semantic feature-hash vector with domain concept
 *      expansion (trading, options, SMC/ICT, ML, React/Three.js/R3F, Git/SRE/security)
 *      plus optional local Ollama embeddings (`process.env.OLLAMA_EMBED_MODEL`).
 *   2. Safe schema evolution (`quality_score`, `verified`, `check_count`, `hit_count`,
 *      `last_verified_at`) compatible with existing `rag_vectors.db` databases.
 *   3. Lazy in-memory decoded vector & TF cache for fast synchronous `hybridRagSearch()`
 *      (invalidated automatically on every write/sync/delete/audit).
 *   4. Post-check self-enhancing loop (`auditAndEnhanceRagStore()`): prunes stale deleted-file
 *      chunks & noise, deduplicates near-identical research chunks, and promotes peer-verified
 *      lessons into `verified_knowledge` so retrieval quality continuously improves.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { ensureDir } from "../../automation_agents/redactor.js";
import { buildWholeProjectIndex, DASHBOARD_ROOT, REPO_ROOT } from "./project_indexer.js";

const DB_DIR = path.join(DASHBOARD_ROOT, "data", "shards");
export const VECTOR_RAG_DB_PATH = path.join(DB_DIR, "rag_vectors.db");
const VECTOR_DIMS = 256;

const DOMAIN_EXPANSIONS = {
  orb: ["opening", "range", "breakout"],
  smc: ["smart", "money", "liquidity", "sweep", "fvg", "bos", "choch", "orderblock"],
  ict: ["smart", "money", "liquidity", "sweep", "fvg"],
  fvg: ["fair", "value", "gap", "imbalance"],
  vix: ["india", "vix", "volatility", "regime"],
  pcr: ["put", "call", "ratio", "open", "interest"],
  oi: ["open", "interest", "option", "chain", "buyers", "sellers"],
  sl: ["stop", "loss", "risk", "drawdown"],
  tp: ["target", "profit", "reward", "rr"],
  pnl: ["profit", "loss", "net", "drawdown"],
  bnf: ["banknifty", "bank", "nifty"],
  bt: ["backtest", "walk", "forward", "holdout"],
  wf: ["walk", "forward", "validation", "oos"],
  oos: ["out", "sample", "blind", "holdout"],
  ml: ["lightgbm", "machine", "learning", "auc", "probability"],
  lgbm: ["lightgbm", "model", "trainer", "ml"],
  r3f: ["react", "three", "fiber", "webgl", "canvas", "studio"],
  rag: ["vector", "bm25", "retrieval", "semantic", "knowledge"],
  fii: ["foreign", "institutional", "dii", "flows"],
  dii: ["domestic", "institutional", "fii", "flows"],
  l2: ["orderflow", "order", "book", "depth", "ofi", "vpin"],
  ofi: ["order", "flow", "imbalance", "microprice"],
  nse: ["nifty", "banknifty", "india", "option", "chain"],
};

let _db = null;
let _mode = "uninitialized"; // "sqlite" | "memory"
const _memStore = new Map(); // chunkId -> row
let _lastSyncAt = null;
let _lastEnhancedAt = null;
let _lastEnhanceSummary = null;
let _lastEmbeddingModel = "local-hash-256";
let _ollamaProbeCache = { checkedAt: 0, available: false, model: null };

// Lazy decoded search cache updated incrementally on single-chunk mutations
let _decodedCache = null; // { items: Array<...>, byId: Map<string, item>, avgLen, dfAll, totalLen }

function invalidateSearchCache() {
  _decodedCache = null;
}

function buildDecodedItem(r, precomputedVec = null, precomputedMeta = null) {
  let vec = precomputedVec;
  if (!Array.isArray(vec)) {
    try { vec = JSON.parse(r.vector_json || "[]"); } catch { vec = []; }
  }
  let meta = precomputedMeta;
  if (!meta || typeof meta !== "object") {
    try { meta = JSON.parse(r.meta_json || "{}"); } catch { meta = {}; }
  }
  const toks = splitSemanticTokens(`${r.source_path} ${r.kind} ${r.text}`);
  const tf = new Map();
  for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
  const len = Math.max(1, toks.length);
  return {
    row: r,
    vec,
    meta,
    tf,
    len,
    lowerPath: String(r.source_path || "").toLowerCase(),
    verified: Boolean(Number(r.verified || 0)),
    qualityScore: Number.isFinite(Number(r.quality_score)) ? Number(r.quality_score) : 0.5,
  };
}

function adjustCacheDf(dfAll, tf, delta) {
  for (const t of tf.keys()) {
    const next = (dfAll.get(t) || 0) + delta;
    if (next <= 0) dfAll.delete(t);
    else dfAll.set(t, next);
  }
}

function removeDecodedCacheItem(chunkId) {
  if (!_decodedCache) return;
  const oldItem = _decodedCache.byId.get(chunkId);
  if (!oldItem) return;
  adjustCacheDf(_decodedCache.dfAll, oldItem.tf, -1);
  _decodedCache.totalLen = Math.max(0, _decodedCache.totalLen - oldItem.len);
  _decodedCache.byId.delete(chunkId);
  _decodedCache.items = _decodedCache.items.filter((it) => it.row.chunk_id !== chunkId);
  _decodedCache.avgLen = _decodedCache.totalLen / Math.max(1, _decodedCache.items.length);
}

function upsertDecodedCacheItem(row, precomputedVec = null, precomputedMeta = null) {
  if (!_decodedCache) return;
  const chunkId = row.chunk_id;
  const oldItem = _decodedCache.byId.get(chunkId);
  const nextItem = buildDecodedItem(row, precomputedVec, precomputedMeta);
  if (oldItem) {
    adjustCacheDf(_decodedCache.dfAll, oldItem.tf, -1);
    _decodedCache.totalLen = Math.max(0, _decodedCache.totalLen - oldItem.len);
    const idx = _decodedCache.items.indexOf(oldItem);
    if (idx >= 0) _decodedCache.items[idx] = nextItem;
    else _decodedCache.items.push(nextItem);
  } else {
    _decodedCache.items.push(nextItem);
  }
  adjustCacheDf(_decodedCache.dfAll, nextItem.tf, 1);
  _decodedCache.totalLen += nextItem.len;
  _decodedCache.byId.set(chunkId, nextItem);
  _decodedCache.avgLen = _decodedCache.totalLen / Math.max(1, _decodedCache.items.length);
}

function updateDecodedCacheMeta(chunkId, mutator) {
  if (!_decodedCache) return;
  const item = _decodedCache.byId.get(chunkId);
  if (!item) return;
  mutator(item);
}

function safeAddColumn(db, columnSql) {
  try {
    db.exec(`ALTER TABLE rag_chunks ADD COLUMN ${columnSql};`);
  } catch {
    // Column already exists on upgraded databases — safe no-op
  }
}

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
    // Safe forward-compatible schema evolution for verification & quality metadata
    safeAddColumn(_db, "quality_score REAL DEFAULT 0.5");
    safeAddColumn(_db, "verified INTEGER DEFAULT 0");
    safeAddColumn(_db, "check_count INTEGER DEFAULT 0");
    safeAddColumn(_db, "hit_count INTEGER DEFAULT 0");
    safeAddColumn(_db, "last_verified_at TEXT");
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
 * Expand domain abbreviations/acronyms so Hinglish & shorthand queries bridge cleanly
 * to code identifiers, verified lessons, and official research documents.
 */
export function expandSemanticQueryTokens(text = "") {
  const base = splitSemanticTokens(text);
  const rawWords = String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && t.length <= 40);
  const out = [...base];
  const seen = new Set(base);
  for (const tok of [...base, ...rawWords]) {
    const exp = DOMAIN_EXPANSIONS[tok];
    if (!exp) continue;
    for (const e of exp) {
      if (!seen.has(e)) {
        seen.add(e);
        out.push(e);
      }
    }
  }
  return out;
}

/**
 * Signed feature-hashing dense semantic vector (256-dim, L2-normalized).
 * Captures unigrams, domain-expanded concepts, bigrams, camelCase/snake_case
 * sub-tokens & character 3-grams deterministically with zero external network calls.
 */
export function computeLocalSemanticVector(text = "", dims = VECTOR_DIMS) {
  const vec = new Float64Array(dims);
  const baseTokens = splitSemanticTokens(text);
  if (!baseTokens.length) return Array.from(vec);
  const expandedTokens = expandSemanticQueryTokens(text);

  const addFeature = (feat, weight) => {
    const h = crypto.createHash("sha1").update(feat).digest();
    const bucket = h.readUInt16BE(0) % dims;
    const sign = (h[2] & 1) === 0 ? 1 : -1;
    vec[bucket] += sign * weight;
  };

  for (let i = 0; i < baseTokens.length; i += 1) {
    const tok = baseTokens[i];
    addFeature(`u:${tok}`, 1.0);
    if (i + 1 < baseTokens.length) {
      addFeature(`b:${tok}_${baseTokens[i + 1]}`, 0.72);
    }
    if (tok.length >= 4 && tok.length <= 20) {
      for (let g = 0; g <= tok.length - 3 && g < 12; g += 1) {
        addFeature(`c:${tok.slice(g, g + 3)}`, 0.22);
      }
    }
  }
  // Lightly weight expanded domain synonym tokens so semantic recall improves without diluting exact matches
  for (let i = baseTokens.length; i < expandedTokens.length; i += 1) {
    addFeature(`u:${expandedTokens[i]}`, 0.55);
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
  verified = false,
  qualityScore = null,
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
  const isVerified = verified ? 1 : 0;
  const effQuality = qualityScore != null && Number.isFinite(Number(qualityScore))
    ? Math.max(0.1, Math.min(1.0, Number(qualityScore)))
    : (isVerified ? 0.85 : 0.55);

  if (db) {
    const existing = db.prepare("SELECT content_hash, verified, quality_score, check_count, hit_count FROM rag_chunks WHERE chunk_id = ?").get(chunkId);
    if (existing && existing.content_hash === contentHash && Number(existing.verified || 0) === isVerified && Math.abs(Number(existing.quality_score ?? 0.5) - effQuality) < 0.02) {
      return { ok: true, skipped: true, chunkId };
    }
    const nextCheckCount = Number(existing?.check_count || 0) + (existing ? 1 : 0);
    const prevHitCount = Number(existing?.hit_count || 0);
    const rowData = {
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
      quality_score: effQuality,
      verified: isVerified,
      check_count: nextCheckCount,
      hit_count: prevHitCount,
      last_verified_at: isVerified ? now : null,
    };
    db.prepare(`
      INSERT OR REPLACE INTO rag_chunks (
        chunk_id, namespace, source_path, start_line, end_line, kind,
        content_hash, text, meta_json, vector_json, embedding_model, updated_at,
        quality_score, verified, check_count, hit_count, last_verified_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      rowData.chunk_id,
      rowData.namespace,
      rowData.source_path,
      rowData.start_line,
      rowData.end_line,
      rowData.kind,
      rowData.content_hash,
      rowData.text,
      rowData.meta_json,
      rowData.vector_json,
      rowData.embedding_model,
      rowData.updated_at,
      rowData.quality_score,
      rowData.verified,
      rowData.check_count,
      rowData.hit_count,
      rowData.last_verified_at
    );
    upsertDecodedCacheItem(rowData, vector, meta);
    return { ok: true, chunkId, contentHash, verified: Boolean(isVerified), qualityScore: effQuality };
  }

  const prevMem = _memStore.get(chunkId);
  const memRow = {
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
    quality_score: effQuality,
    verified: isVerified,
    check_count: Number(prevMem?.check_count || 0) + (prevMem ? 1 : 0),
    hit_count: Number(prevMem?.hit_count || 0),
    last_verified_at: isVerified ? now : null,
  };
  _memStore.set(chunkId, memRow);
  upsertDecodedCacheItem(memRow, vector, meta);
  return { ok: true, chunkId, contentHash, verified: Boolean(isVerified), qualityScore: effQuality };
}

export function deleteRagChunk(chunkId) {
  if (!chunkId) return { ok: false, error: "chunkId required" };
  const db = getRagDb();
  let deleted = false;
  if (db) {
    const info = db.prepare("DELETE FROM rag_chunks WHERE chunk_id = ?").run(String(chunkId));
    deleted = Number(info?.changes || 0) > 0;
  } else {
    deleted = _memStore.delete(String(chunkId));
  }
  if (deleted) removeDecodedCacheItem(String(chunkId));
  return { ok: true, chunkId: String(chunkId), deleted };
}

export function promoteRagChunk(chunkId, { verified = true, qualityScore = null, metaPatch = null } = {}) {
  if (!chunkId) return { ok: false, error: "chunkId required" };
  const db = getRagDb();
  const now = new Date().toISOString();
  const isVerified = verified ? 1 : 0;

  if (db) {
    const row = db.prepare("SELECT chunk_id, meta_json, quality_score, check_count FROM rag_chunks WHERE chunk_id = ?").get(String(chunkId));
    if (!row) return { ok: false, error: "Chunk not found" };
    let meta = {};
    try { meta = JSON.parse(row.meta_json || "{}"); } catch { meta = {}; }
    if (metaPatch && typeof metaPatch === "object") meta = { ...meta, ...metaPatch };
    const nextQ = qualityScore != null && Number.isFinite(Number(qualityScore))
      ? Math.max(0.1, Math.min(1.0, Number(qualityScore)))
      : Math.max(Number(row.quality_score ?? 0.5), isVerified ? 0.85 : 0.5);
    const nextCheckCount = Number(row.check_count || 0) + 1;
    const nextMetaJson = JSON.stringify(meta);
    db.prepare(`
      UPDATE rag_chunks
      SET verified = ?, quality_score = ?, check_count = ?, last_verified_at = ?, meta_json = ?, updated_at = ?
      WHERE chunk_id = ?
    `).run(isVerified, nextQ, nextCheckCount, isVerified ? now : null, nextMetaJson, now, String(chunkId));
    updateDecodedCacheMeta(String(chunkId), (item) => {
      item.verified = Boolean(isVerified);
      item.qualityScore = nextQ;
      item.meta = meta;
      item.row.verified = isVerified;
      item.row.quality_score = nextQ;
      item.row.check_count = nextCheckCount;
      item.row.last_verified_at = isVerified ? now : null;
      item.row.meta_json = nextMetaJson;
      item.row.updated_at = now;
    });
    return { ok: true, chunkId: String(chunkId), verified: Boolean(isVerified), qualityScore: nextQ };
  }

  const mem = _memStore.get(String(chunkId));
  if (!mem) return { ok: false, error: "Chunk not found" };
  let meta = {};
  try { meta = JSON.parse(mem.meta_json || "{}"); } catch { meta = {}; }
  if (metaPatch && typeof metaPatch === "object") meta = { ...meta, ...metaPatch };
  mem.verified = isVerified;
  mem.quality_score = qualityScore != null && Number.isFinite(Number(qualityScore))
    ? Math.max(0.1, Math.min(1.0, Number(qualityScore)))
    : Math.max(Number(mem.quality_score ?? 0.5), isVerified ? 0.85 : 0.5);
  mem.check_count = Number(mem.check_count || 0) + 1;
  mem.last_verified_at = isVerified ? now : null;
  mem.meta_json = JSON.stringify(meta);
  mem.updated_at = now;
  updateDecodedCacheMeta(String(chunkId), (item) => {
    item.verified = Boolean(isVerified);
    item.qualityScore = mem.quality_score;
    item.meta = meta;
  });
  return { ok: true, chunkId: String(chunkId), verified: Boolean(isVerified), qualityScore: mem.quality_score };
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
        content_hash, text, meta_json, vector_json, embedding_model, updated_at,
        quality_score, verified, check_count, hit_count, last_verified_at
      ) VALUES (?, 'codebase', ?, ?, ?, ?, ?, ?, ?, ?, 'local-hash-256', ?, 0.65, 1, 1, 0, ?)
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
          now,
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
        quality_score: 0.65,
        verified: 1,
        check_count: 1,
        hit_count: 0,
        last_verified_at: now,
      });
      if (prev) updated += 1;
      else inserted += 1;
    }
  }

  invalidateSearchCache();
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

function getDecodedIndex(db) {
  if (_decodedCache) return _decodedCache;
  const rawRows = db
    ? db.prepare("SELECT * FROM rag_chunks").all()
    : [..._memStore.values()];

  const dfAll = new Map();
  const byId = new Map();
  let totalLen = 0;
  const items = rawRows.map((r) => {
    const item = buildDecodedItem(r);
    for (const t of item.tf.keys()) dfAll.set(t, (dfAll.get(t) || 0) + 1);
    totalLen += item.len;
    byId.set(r.chunk_id, item);
    return item;
  });

  _decodedCache = {
    items,
    byId,
    avgLen: totalLen / Math.max(1, items.length),
    dfAll,
    totalLen,
  };
  return _decodedCache;
}

/**
 * Self-Enhancing Hybrid Vector Cosine + Lexical BM25 search fused with Reciprocal Rank Fusion (RRF),
 * domain query expansion, exact path/symbol boost, and verification/quality weighting.
 */
export function hybridRagSearch(query, { namespace = null, namespaces = null, kinds = null, topK = 8, autoSyncCode = true } = {}) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) return { ok: true, mode: "empty", totalIndexed: 0, hits: [] };

  const nsSet = Array.isArray(namespaces) && namespaces.length
    ? new Set(namespaces.map((n) => String(n)))
    : (namespace ? new Set([String(namespace)]) : null);

  const db = getRagDb();
  if (autoSyncCode && (nsSet === null || nsSet.has("codebase"))) {
    const codeCount = db
      ? Number(db.prepare("SELECT COUNT(*) AS c FROM rag_chunks WHERE namespace = 'codebase'").get()?.c || 0)
      : [..._memStore.values()].filter((r) => r.namespace === "codebase").length;
    if (codeCount === 0) {
      try { syncCodebaseToVectorRag(false); } catch { /* ignore */ }
    }
  }

  const decoded = getDecodedIndex(db);
  const kindSet = Array.isArray(kinds) && kinds.length ? new Set(kinds.map((k) => String(k).toUpperCase())) : null;
  const rows = decoded.items.filter((item) => {
    if (nsSet && !nsSet.has(item.row.namespace)) return false;
    if (kindSet && !kindSet.has(item.row.kind)) return false;
    return true;
  });
  if (!rows.length) return { ok: true, mode: "hybrid-rrf-v2", totalIndexed: 0, hits: [] };

  const qVec = computeLocalSemanticVector(cleanQuery);
  const baseQueryTokens = splitSemanticTokens(cleanQuery);
  const expandedQueryTokens = expandSemanticQueryTokens(cleanQuery);
  const baseSet = new Set(baseQueryTokens);
  const N = decoded.items.length;
  const avgLen = decoded.avgLen;

  const scored = rows.map((item) => {
    const vectorScore = item.vec.length === qVec.length ? cosineSimilarity(qVec, item.vec) : 0;

    let lexicalScore = 0;
    let pathBonus = 0;
    for (const qt of expandedQueryTokens) {
      const f = item.tf.get(qt) || 0;
      const weight = baseSet.has(qt) ? 1.0 : 0.45;
      if (f > 0) {
        const docFreq = decoded.dfAll.get(qt) || 1;
        const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
        lexicalScore += weight * idf * ((f * 2.45) / (f + 1.45 * (0.28 + (0.72 * item.len) / avgLen)));
      }
      if (baseSet.has(qt) && qt.length >= 4 && item.lowerPath.includes(qt)) {
        pathBonus += 0.0025;
      }
    }
    return { item, vectorScore, lexicalScore, pathBonus };
  });

  const byVec = [...scored].sort((a, b) => b.vectorScore - a.vectorScore);
  const byLex = [...scored].sort((a, b) => b.lexicalScore - a.lexicalScore);
  const vecRank = new Map(byVec.map((x, idx) => [x.item.row.chunk_id, idx + 1]));
  const lexRank = new Map(byLex.map((x, idx) => [x.item.row.chunk_id, idx + 1]));

  const fused = scored
    .filter((x) => x.vectorScore > 0.05 || x.lexicalScore > 0)
    .map((x) => {
      const baseRrf = (x.vectorScore > 0 ? 1 / (60 + vecRank.get(x.item.row.chunk_id)) : 0) +
                      (x.lexicalScore > 0 ? 1 / (60 + lexRank.get(x.item.row.chunk_id)) : 0) +
                      Math.min(0.01, x.pathBonus);
      // Quality & verification multiplier rewards peer-verified lessons and official specs
      const verifyMult = x.item.verified ? 1.28 : 1.0;
      const authorityMult = x.item.meta?.authority === "OFFICIAL_SPEC" ? 1.15 : 1.0;
      const qualityMult = 0.7 + 0.55 * Math.max(0, Math.min(1, x.item.qualityScore));
      const finalScore = baseRrf * verifyMult * authorityMult * qualityMult;

      return {
        chunkId: x.item.row.chunk_id,
        namespace: x.item.row.namespace,
        sourcePath: x.item.row.source_path,
        startLine: x.item.row.start_line,
        endLine: x.item.row.end_line,
        kind: x.item.row.kind,
        verified: x.item.verified,
        qualityScore: Number(x.item.qualityScore.toFixed(2)),
        score: Number(finalScore.toFixed(5)),
        vectorScore: Number(x.vectorScore.toFixed(4)),
        lexicalScore: Number(x.lexicalScore.toFixed(4)),
        snippet: x.item.row.text.slice(0, 720),
        meta: x.item.meta,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(30, Number(topK || 8))));

  return {
    ok: true,
    mode: "hybrid-rrf-v2(vector+bm25+verified)",
    storageMode: _mode === "sqlite" ? "node:sqlite (WAL)" : "memory-fallback",
    embeddingModel: _lastEmbeddingModel,
    totalIndexed: rows.length,
    hits: fused,
  };
}

/**
 * Post-check self-enhancing RAG audit loop:
 *   1. Prunes ghost codebase chunks whose underlying files no longer exist.
 *   2. Prunes empty/stub noise chunks (<30 chars) in non-codebase namespaces.
 *   3. Deduplicates near-identical chunks (cosine >= dedupeThreshold) keeping verified/higher-quality entry.
 *   4. Promotes verified lessons (`status === 'VERIFIED'`) into `verified_knowledge` and removes rejected ones.
 */
export function recordRagOutcomeFeedback(chunkIds = [], { helpful = true } = {}) {
  if (!Array.isArray(chunkIds) || !chunkIds.length) return { ok: true, updated: 0 };
  const db = getRagDb();
  const delta = helpful ? 0.05 : -0.04;
  let updated = 0;

  if (db) {
    const sel = db.prepare("SELECT chunk_id, quality_score, verified, check_count FROM rag_chunks WHERE chunk_id = ?");
    const upd = db.prepare("UPDATE rag_chunks SET quality_score = ?, check_count = ? WHERE chunk_id = ?");
    for (const rawId of chunkIds) {
      const cid = String(rawId || "").trim();
      if (!cid) continue;
      const row = sel.get(cid);
      if (!row) continue;
      const curQ = Number.isFinite(Number(row.quality_score)) ? Number(row.quality_score) : 0.5;
      const isVer = Boolean(Number(row.verified || 0));
      const floor = isVer ? 0.5 : 0.25;
      const nextQ = Number(Math.max(floor, Math.min(1.0, curQ + delta)).toFixed(3));
      const nextCheckCount = Number(row.check_count || 0) + 1;
      upd.run(nextQ, nextCheckCount, cid);
      updateDecodedCacheMeta(cid, (item) => {
        item.qualityScore = nextQ;
        item.row.quality_score = nextQ;
        item.row.check_count = nextCheckCount;
      });
      updated += 1;
    }
  } else {
    for (const rawId of chunkIds) {
      const cid = String(rawId || "").trim();
      const mem = _memStore.get(cid);
      if (!mem) continue;
      const curQ = Number.isFinite(Number(mem.quality_score)) ? Number(mem.quality_score) : 0.5;
      const floor = mem.verified ? 0.5 : 0.25;
      mem.quality_score = Number(Math.max(floor, Math.min(1.0, curQ + delta)).toFixed(3));
      mem.check_count = Number(mem.check_count || 0) + 1;
      updateDecodedCacheMeta(cid, (item) => {
        item.qualityScore = mem.quality_score;
      });
      updated += 1;
    }
  }

  return { ok: true, updated, helpful: Boolean(helpful) };
}

export function auditAndEnhanceRagStore({
  syncLessons = null,
  pruneStaleFiles = true,
  dedupeThreshold = 0.94,
  maxPrune = 40,
  maxResearchAgeDays = 14,
} = {}) {
  const db = getRagDb();
  invalidateSearchCache();
  const decoded = getDecodedIndex(db);
  const toDelete = new Set();
  let staleFilesPruned = 0;
  let noisePruned = 0;
  let duplicatesPruned = 0;
  let expiredResearchPruned = 0;
  let lessonsPromoted = 0;
  let lessonsRemoved = 0;

  // 1. Stale deleted codebase files
  if (pruneStaleFiles) {
    const fileExistsCache = new Map();
    for (const item of decoded.items) {
      if (toDelete.size >= maxPrune) break;
      if (item.row.namespace !== "codebase") continue;
      const rel = String(item.row.source_path || "");
      if (!rel) continue;
      if (!fileExistsCache.has(rel)) {
        const absDash = path.resolve(DASHBOARD_ROOT, rel);
        const absRepo = path.resolve(REPO_ROOT, rel);
        fileExistsCache.set(rel, fs.existsSync(absDash) || fs.existsSync(absRepo));
      }
      if (!fileExistsCache.get(rel)) {
        toDelete.add(item.row.chunk_id);
        staleFilesPruned += 1;
      }
    }
  }

  // 2. Stub/noise chunks in non-codebase namespaces
  for (const item of decoded.items) {
    if (toDelete.size >= maxPrune) break;
    if (item.row.namespace === "codebase") continue;
    if (String(item.row.text || "").trim().length < 30) {
      toDelete.add(item.row.chunk_id);
      noisePruned += 1;
    }
  }

  // 3. Semantic deduplication within research/findings/knowledge namespaces
  const dedupeNamespaces = new Set(["internet_research", "agent_findings", "knowledge"]);
  for (const ns of dedupeNamespaces) {
    const nsItems = decoded.items
      .filter((it) => it.row.namespace === ns && !toDelete.has(it.row.chunk_id))
      .sort((a, b) => {
        if (a.verified !== b.verified) return Number(b.verified) - Number(a.verified);
        if (a.qualityScore !== b.qualityScore) return b.qualityScore - a.qualityScore;
        return String(b.row.updated_at || "").localeCompare(String(a.row.updated_at || ""));
      });

    const kept = [];
    for (const cand of nsItems) {
      if (toDelete.size >= maxPrune) break;
      const isDup = kept.some((k) => k.vec.length === cand.vec.length && cosineSimilarity(k.vec, cand.vec) >= dedupeThreshold);
      if (isDup) {
        toDelete.add(cand.row.chunk_id);
        duplicatesPruned += 1;
      } else {
        kept.push(cand);
      }
    }
  }

  // 3b. Expire stale unverified web/agent research older than maxResearchAgeDays (NEVER touches codebase or verified_knowledge)
  if (Number(maxResearchAgeDays) > 0) {
    const cutoffMs = Date.now() - Number(maxResearchAgeDays) * 86_400_000;
    for (const item of decoded.items) {
      if (toDelete.size >= maxPrune) break;
      if (toDelete.has(item.row.chunk_id)) continue;
      if (item.verified) continue;
      if (item.row.namespace !== "internet_research" && item.row.namespace !== "agent_findings") continue;
      const updMs = Date.parse(item.row.updated_at || "");
      if (Number.isFinite(updMs) && updMs < cutoffMs) {
        toDelete.add(item.row.chunk_id);
        expiredResearchPruned += 1;
      }
    }
  }

  if (toDelete.size > 0) {
    if (db) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const delStmt = db.prepare("DELETE FROM rag_chunks WHERE chunk_id = ?");
        for (const cid of toDelete) {
          const info = delStmt.run(String(cid));
          if (Number(info?.changes || 0) > 0) removeDecodedCacheItem(String(cid));
        }
        db.exec("COMMIT");
      } catch (e) {
        try { db.exec("ROLLBACK"); } catch { /* ignore */ }
        throw e;
      }
    } else {
      for (const cid of toDelete) {
        deleteRagChunk(cid);
      }
    }
  }

  // 4. Promote verified lessons & purge rejected/corrected lessons from verified_knowledge
  if (Array.isArray(syncLessons)) {
    for (const lesson of syncLessons) {
      if (!lesson?.lessonId) continue;
      if (lesson.status === "VERIFIED" && lesson.lessonText) {
        const up = upsertKnowledgeDocument({
          id: `lesson_${lesson.lessonId}`,
          namespace: "verified_knowledge",
          sourcePath: `wf_lessons/${lesson.roleId || "TEAM"}`,
          kind: "VERIFIED_LESSON",
          text: `[VERIFIED by ${lesson.peerReviewerRoleId || "PEER"}] ${lesson.lessonText}`,
          meta: {
            lessonId: lesson.lessonId,
            roleId: lesson.roleId,
            category: lesson.category,
            evidenceRefs: lesson.evidenceRefs || [],
          },
          verified: true,
          qualityScore: Math.max(0.85, Math.min(0.99, Number(lesson.confidence || 0.85))),
        });
        if (up.ok && !up.skipped) lessonsPromoted += 1;
      } else if (lesson.status === "REJECTED" || lesson.status === "CORRECTED") {
        const del = deleteRagChunk(`verified_knowledge:lesson_${lesson.lessonId}`);
        if (del.deleted) lessonsRemoved += 1;
      }
    }
  }

  const now = new Date().toISOString();
  const summary = {
    enhancedAt: now,
    staleFilesPruned,
    noisePruned,
    duplicatesPruned,
    expiredResearchPruned,
    totalPruned: toDelete.size,
    lessonsPromoted,
    lessonsRemoved,
  };
  _lastEnhancedAt = now;
  _lastEnhanceSummary = summary;

  if (db) {
    try {
      db.prepare("INSERT OR REPLACE INTO rag_meta (key, value) VALUES ('last_enhanced_at', ?)").run(now);
      db.prepare("INSERT OR REPLACE INTO rag_meta (key, value) VALUES ('last_enhance_summary', ?)").run(JSON.stringify(summary));
    } catch { /* ignore */ }
  }
  return { ok: true, ...summary, stats: getVectorRagStats() };
}

export function getVectorRagStats() {
  const db = getRagDb();
  const byNamespace = {};
  let totalChunks = 0;
  let verifiedChunks = 0;
  let qualitySum = 0;
  let lastSyncedAt = _lastSyncAt;
  let lastEnhancedAt = _lastEnhancedAt;
  let lastEnhanceSummary = _lastEnhanceSummary;

  if (db) {
    const rows = db.prepare(`
      SELECT namespace, COUNT(*) AS cnt, SUM(COALESCE(verified, 0)) AS ver_cnt, AVG(COALESCE(quality_score, 0.5)) AS avg_q
      FROM rag_chunks GROUP BY namespace
    `).all();
    for (const r of rows) {
      const c = Number(r.cnt || 0);
      byNamespace[r.namespace] = c;
      totalChunks += c;
      verifiedChunks += Number(r.ver_cnt || 0);
      qualitySum += Number(r.avg_q ?? 0.5) * c;
    }
    const metaRows = db.prepare("SELECT key, value FROM rag_meta WHERE key IN ('last_code_sync_at','last_enhanced_at','last_enhance_summary')").all();
    for (const m of metaRows) {
      if (m.key === "last_code_sync_at") lastSyncedAt = m.value;
      if (m.key === "last_enhanced_at") lastEnhancedAt = m.value;
      if (m.key === "last_enhance_summary") {
        try { lastEnhanceSummary = JSON.parse(m.value); } catch { /* ignore */ }
      }
    }
  } else {
    for (const r of _memStore.values()) {
      byNamespace[r.namespace] = (byNamespace[r.namespace] || 0) + 1;
      totalChunks += 1;
      if (Number(r.verified || 0)) verifiedChunks += 1;
      qualitySum += Number(r.quality_score ?? 0.5);
    }
  }
  return {
    ok: true,
    storageMode: _mode === "sqlite" ? "node:sqlite (WAL)" : "memory-fallback",
    dbPath: _mode === "sqlite" ? "data/shards/rag_vectors.db" : null,
    embeddingModel: _lastEmbeddingModel,
    vectorDims: VECTOR_DIMS,
    totalChunks,
    verifiedChunks,
    avgQualityScore: totalChunks > 0 ? Number((qualitySum / totalChunks).toFixed(2)) : 0,
    byNamespace,
    lastSyncedAt,
    lastEnhancedAt,
    lastEnhanceSummary,
  };
}
