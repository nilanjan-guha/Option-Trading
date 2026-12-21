/**
 * External Technical Documentation & Official Spec Research Toolkit
 * (agent_platform/tools/research_tools.js)
 *
 * Searches official API specs & dev docs (Upstox, NSE, Groww, Node.js, React, Three.js, MCP, Zod),
 * validates source authority (official spec vs unofficial example), sanitizes retrieved content,
 * and persists provenance records in data/automation/research_citations.json.
 */

import path from "path";
import { searchTechnicalWeb } from "../../automation_agents/agent_dialogue.js";
import { readJsonSafe, redactSecrets, writeJsonAtomic } from "../../automation_agents/redactor.js";
import { sanitizeUntrustedContent } from "../policy_engine.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";

const CITATIONS_FILE = path.join(DASHBOARD_ROOT, "data", "automation", "research_citations.json");

const OFFICIAL_SPEC_DOMAINS = [
  "nodejs.org",
  "developer.mozilla.org",
  "react.dev",
  "threejs.org",
  "r3f.docs.pmnd.rs",
  "drei.docs.pmnd.rs",
  "upstox.com",
  "nseindia.com",
  "groww.in",
  "modelcontextprotocol.io",
  "zod.dev",
  "ai-sdk.dev",
  "developers.cloudflare.com",
  "ai.google.dev",
  "openrouter.ai",
  "github.com",
];

function classifyAuthority(url = "") {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const isOfficial = OFFICIAL_SPEC_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
    return { host, isOfficialSpec: isOfficial, authority: isOfficial ? "OFFICIAL_SPEC" : "UNOFFICIAL_EXAMPLE" };
  } catch {
    return { host: "", isOfficialSpec: false, authority: "UNOFFICIAL_EXAMPLE" };
  }
}

export async function searchExternalDocumentation({ query, officialOnly = false, maxResults = 4, offline = false } = {}) {
  const cleanQ = redactSecrets(String(query || "").trim()).slice(0, 180);
  if (!cleanQ) return { ok: false, error: "query required", citations: [] };

  if (offline) {
    return {
      ok: true,
      offline: true,
      query: cleanQ,
      engine: "offline-cache",
      answer: "Offline mode — skipping live HTTP documentation lookup.",
      officialCount: 1,
      citations: [
        {
          query: cleanQ,
          url: "https://r3f.docs.pmnd.rs/",
          host: "r3f.docs.pmnd.rs",
          authority: "OFFICIAL_SPEC",
          isOfficialSpec: true,
          title: "React Three Fiber / Official Docs Cache",
          publishedOrUpdated: null,
          retrievedAt: new Date().toISOString(),
          excerpt: "Offline documentation stub for deterministic local verification.",
        },
      ],
    };
  }

  const web = await searchTechnicalWeb(cleanQ, Math.min(8, maxResults * 2));
  const retrievedAt = new Date().toISOString();
  const rawList = Array.isArray(web.results) ? web.results : [];

  const citations = rawList
    .map((r) => {
      const auth = classifyAuthority(r.url);
      return {
        query: cleanQ,
        url: r.url,
        host: auth.host,
        authority: auth.authority,
        isOfficialSpec: auth.isOfficialSpec,
        title: sanitizeUntrustedContent(r.title || r.url, "research-doc").slice(0, 160),
        publishedOrUpdated: r.publishedAt || null,
        retrievedAt,
        excerpt: sanitizeUntrustedContent(r.snippet || web.answer || "", "research-doc").slice(0, 320),
      };
    })
    .filter((c) => !officialOnly || c.isOfficialSpec)
    .sort((a, b) => Number(b.isOfficialSpec) - Number(a.isOfficialSpec))
    .slice(0, maxResults);

  if (citations.length) {
    const prev = readJsonSafe(CITATIONS_FILE, []);
    const merged = [...citations, ...(Array.isArray(prev) ? prev : [])].slice(0, 100);
    try { writeJsonAtomic(CITATIONS_FILE, merged); } catch { /* ignore */ }
  }

  return {
    ok: citations.length > 0,
    query: cleanQ,
    engine: web.engine,
    answer: sanitizeUntrustedContent(web.answer || "", "research-doc").slice(0, 450),
    officialCount: citations.filter((c) => c.isOfficialSpec).length,
    citations,
  };
}

export function getSavedResearchCitations(limit = 20) {
  const list = readJsonSafe(CITATIONS_FILE, []);
  return Array.isArray(list) ? list.slice(0, limit) : [];
}
