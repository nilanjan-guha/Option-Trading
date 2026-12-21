/**
 * Whole-Repository Search & Exact Regex Grep (agent_platform/repository/code_search.js)
 */

import fs from "fs";
import { buildWholeProjectIndex, tokenizeCode } from "./project_indexer.js";

export function searchWholeRepository(query, { topK = 6, kinds = null } = {}) {
  const idx = buildWholeProjectIndex();
  const qTokens = tokenizeCode(query);
  if (!qTokens.length || !idx.chunks.length) return [];

  const kindSet = Array.isArray(kinds) && kinds.length ? new Set(kinds.map((k) => String(k).toUpperCase())) : null;
  const N = idx.chunks.length;
  const k1 = 1.45;
  const b = 0.72;
  const scored = [];

  for (const ch of idx.chunks) {
    if (kindSet && !kindSet.has(ch.kind)) continue;
    let score = 0;
    for (const qt of qTokens) {
      const f = ch.tf.get(qt) || 0;
      if (!f) continue;
      const df = idx.df.get(qt) || 1;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * ch.len) / idx.avgLen)));
    }
    if (score > 0) {
      scored.push({
        id: ch.id,
        relPath: ch.relPath,
        startLine: ch.startLine,
        endLine: ch.endLine,
        kind: ch.kind,
        score: Number(score.toFixed(3)),
        snippet: ch.text.slice(0, 820),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

export function grepRepository(pattern, { kind = null, pathPrefix = "", maxMatches = 30 } = {}) {
  const idx = buildWholeProjectIndex();
  const rawPat = String(pattern || "").trim();
  if (!rawPat) return [];
  let re;
  try {
    re = new RegExp(rawPat, "i");
  } catch {
    re = new RegExp(rawPat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }

  const matches = [];
  for (const f of idx.files) {
    if (kind && f.kind !== kind) continue;
    if (pathPrefix && !f.relPath.startsWith(pathPrefix)) continue;
    let lines;
    try {
      lines = fs.readFileSync(f.absPath, "utf8").split(/\r?\n/);
    } catch {
      continue;
    }
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) {
        matches.push({
          relPath: f.relPath,
          kind: f.kind,
          line: i + 1,
          text: lines[i].trim().slice(0, 180),
        });
        if (matches.length >= maxMatches) return matches;
      }
    }
  }
  return matches;
}
