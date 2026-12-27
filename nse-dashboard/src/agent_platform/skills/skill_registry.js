/**
 * Standardized SKILL.md Catalog Discovery & Dynamic Role Routing
 * (agent_platform/skills/skill_registry.js)
 *
 * Inspired by:
 *   - obra/superpowers (modular TDD, debugging & verification playbooks)
 *   - open-gsd/gsd-core (spec -> plan -> execute -> verify -> ship)
 *   - coderabbitai/skills (severity-grouped diff & security audits)
 *   - sickn33/agentic-awesome-skills (local catalog discovery & routing)
 */

import fs from "fs";
import path from "path";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";
import { upsertKnowledgeDocument } from "../repository/vector_rag_store.js";

export const SKILLS_DIR = path.join(DASHBOARD_ROOT, "skills");

let _cache = { sig: "", skills: [] };

function parseListField(raw = "") {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseFrontmatter(content = "") {
  const txt = String(content || "").replace(/\r\n/g, "\n");
  if (!txt.startsWith("---\n")) {
    return { meta: {}, body: txt.trim() };
  }
  const endIdx = txt.indexOf("\n---\n", 4);
  if (endIdx === -1) {
    return { meta: {}, body: txt.trim() };
  }
  const rawYaml = txt.slice(4, endIdx);
  const body = txt.slice(endIdx + 5).trim();
  const meta = {};
  for (const line of rawYaml.split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const val = line.slice(colon + 1).trim();
    meta[key] = val;
  }
  return { meta, body };
}

function loadSkillsCached() {
  if (!fs.existsSync(SKILLS_DIR)) return [];
  const entries = fs.readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory());
  const sigParts = [];
  const skillPaths = [];
  for (const ent of entries) {
    const file = path.join(SKILLS_DIR, ent.name, "SKILL.md");
    if (!fs.existsSync(file)) continue;
    const st = fs.statSync(file);
    sigParts.push(`${ent.name}:${st.mtimeMs}:${st.size}`);
    skillPaths.push({ dir: ent.name, file });
  }
  const sig = sigParts.sort().join("|");
  if (sig === _cache.sig && _cache.skills.length) return _cache.skills;

  const skills = skillPaths.map(({ dir, file }) => {
    const raw = fs.readFileSync(file, "utf8");
    const { meta, body } = parseFrontmatter(raw);
    const triggers = parseListField(meta.triggers).map((t) => t.toLowerCase());
    const roles = parseListField(meta.roles).map((r) => r.toUpperCase());
    return {
      name: meta.name || dir,
      description: meta.description || "",
      triggers,
      roles,
      source: meta.source || "local",
      relPath: path.relative(DASHBOARD_ROOT, file).replace(/\\/g, "/"),
      body,
      promptExcerpt: body.slice(0, 620),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  _cache = { sig, skills };
  return skills;
}

export function listAgentSkills() {
  return loadSkillsCached().map(({ body: _b, promptExcerpt: _p, ...meta }) => meta);
}

export function getAgentSkill(name) {
  const key = String(name || "").trim().toLowerCase();
  return loadSkillsCached().find((s) => s.name.toLowerCase() === key) || null;
}

/**
 * Match the top 1-2 most relevant SKILL.md playbooks for a task, role, and workflow.
 */
export function matchSkillsForTask({ query = "", roleId = "", workflow = "", topK = 2 } = {}) {
  const all = loadSkillsCached();
  if (!all.length) return [];
  const text = `${query} ${workflow}`.toLowerCase();
  const rid = String(roleId || "").toUpperCase();

  const scored = all.map((sk) => {
    let score = 0;
    const reasons = [];
    if (rid && sk.roles.includes(rid)) {
      score += 4;
      reasons.push(`role:${rid}`);
    }
    for (const trg of sk.triggers) {
      if (trg && text.includes(trg)) {
        score += 3;
        reasons.push(`trigger:${trg}`);
      }
    }
    if (sk.name && text.includes(sk.name.replace(/-/g, " "))) {
      score += 4;
      reasons.push("name_match");
    }
    return { skill: sk, score, reasons };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(5, Number(topK || 2))))
    .map(({ skill, score, reasons }) => ({
      name: skill.name,
      description: skill.description,
      source: skill.source,
      relPath: skill.relPath,
      score,
      reasons: reasons.slice(0, 4),
      promptExcerpt: skill.promptExcerpt,
    }));
}

/**
 * Index all SKILL.md playbooks into verified Vector + BM25 RAG knowledge.
 */
export function indexSkillsToVectorRag() {
  const skills = loadSkillsCached();
  let indexed = 0;
  for (const sk of skills) {
    const up = upsertKnowledgeDocument({
      id: `skill_${sk.name}`,
      namespace: "verified_knowledge",
      sourcePath: sk.relPath,
      kind: "AGENT_SKILL",
      text: `AGENT SKILL [${sk.name}] (${sk.source}): ${sk.description}\n${sk.body}`,
      meta: { name: sk.name, source: sk.source, triggers: sk.triggers, roles: sk.roles },
      verified: true,
      qualityScore: 0.92,
    });
    if (up?.ok && !up.skipped) indexed += 1;
  }
  return { ok: true, totalSkills: skills.length, indexed };
}

export function getSkillRegistrySummary() {
  const skills = listAgentSkills();
  const sources = [...new Set(skills.map((s) => s.source))];
  return {
    ok: true,
    totalSkills: skills.length,
    sources,
    skills,
  };
}
