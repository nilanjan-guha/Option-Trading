/**
 * Shared Company & Per-Employee Personal Memory Engine (src/workforce/memory_store.js)
 * Persists verified research findings, bugs, experiments, and decisions in SQLite (with JSON fallback).
 */

import { appendToJsonShard, queryJsonShard } from "../agent_platform/data_store/json_shard_store.js";
import { hybridRagSearch, upsertKnowledgeDocument } from "../agent_platform/repository/vector_rag_store.js";
import { redactSecrets } from "../automation_agents/redactor.js";
import { getWorkforceDb } from "./workforce_db.js";

export function saveWorkforceMemory({
  scope = "COMPANY",
  roleId = null,
  category = "FINDING",
  evidenceId = null,
  content,
  tags = [],
} = {}) {
  const cleanContent = redactSecrets(String(content || "")).trim().slice(0, 1200);
  if (!cleanContent) return null;
  const id = `MEM_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const createdAt = new Date().toISOString();
  const tagStr = Array.isArray(tags) ? tags.join(",") : String(tags || "");
  const cleanScope = scope === "ROLE" && roleId ? "ROLE" : "COMPANY";

  const db = getWorkforceDb();
  if (db) {
    db.prepare(`
      INSERT INTO wf_memories (id, scope, role_id, category, evidence_id, content, tags, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, cleanScope, roleId, String(category || "FINDING"), evidenceId, cleanContent, tagStr, createdAt);
  } else {
    appendToJsonShard("workforce_memories", cleanScope === "ROLE" ? roleId : "company", {
      id, scope: cleanScope, roleId, category, evidenceId, content: cleanContent, tags: tagStr, createdAt,
    }, { maxItems: 300 });
  }
  try {
    upsertKnowledgeDocument({
      id,
      namespace: "knowledge",
      sourcePath: `${cleanScope}:${roleId || "company"}:${category}`,
      kind: "MEMORY",
      text: cleanContent,
      meta: { roleId, category, evidenceId, tags: tagStr, createdAt },
    });
  } catch { /* non-blocking vector sync */ }
  return { id, scope: cleanScope, roleId, category, evidenceId, content: cleanContent, tags: tagStr, createdAt };
}

export function retrieveWorkforceMemories({ roleId = null, query = "", limit = 6 } = {}) {
  const maxN = Math.min(25, Math.max(1, Number(limit || 6)));
  const qTerms = String(query || "").toLowerCase().split(/\W+/).filter((t) => t.length >= 3);
  const db = getWorkforceDb();

  let rows = [];
  if (db) {
    if (roleId) {
      rows = db.prepare(`
        SELECT id, scope, role_id AS roleId, category, evidence_id AS evidenceId, content, tags, created_at AS createdAt
        FROM wf_memories
        WHERE scope = 'COMPANY' OR role_id = ?
        ORDER BY created_at DESC
        LIMIT 80
      `).all(roleId);
    } else {
      rows = db.prepare(`
        SELECT id, scope, role_id AS roleId, category, evidence_id AS evidenceId, content, tags, created_at AS createdAt
        FROM wf_memories
        ORDER BY created_at DESC
        LIMIT 80
      `).all();
    }
  } else {
    rows = queryJsonShard("workforce_memories", roleId || "company", { limit: 60 }).records || [];
  }

  if (!qTerms.length) return rows.slice(0, maxN);
  const semanticHits = hybridRagSearch(query, { namespace: "knowledge", topK: maxN, autoSyncCode: false })?.hits || [];
  const semanticBoostById = new Map(semanticHits.map((h) => [String(h.chunkId).replace(/^knowledge:/, ""), h.vectorScore || 0]));
  const scored = rows.map((r) => {
    const hay = `${r.category} ${r.content} ${r.tags}`.toLowerCase();
    const hits = qTerms.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
    const vecBoost = (semanticBoostById.get(r.id) || 0) * 2.5;
    return { ...r, _score: hits + vecBoost + (r.roleId === roleId ? 0.5 : 0) };
  });
  return scored
    .sort((a, b) => b._score - a._score || String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, maxN)
    .map(({ _score: _, ...rest }) => rest);
}
