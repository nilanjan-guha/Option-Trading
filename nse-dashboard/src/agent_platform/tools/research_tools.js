/**
 * External Technical Documentation, Safe Internet Research & Vector RAG Ingestion
 * (agent_platform/tools/research_tools.js)
 *
 * Searches official API specs & market/quant research (NSE, BSE, RBI, SEBI, Moneycontrol,
 * Upstox, Groww, Node.js, React, Three.js, R3F, LightGBM, FastAPI, MCP, Zod), enforces
 * Mission Charter scope + SSRF/HTTPS/binary download guards, sanitizes untrusted content,
 * persists provenance records, and indexes findings into Hybrid Vector + BM25 RAG DB.
 */

import crypto from "crypto";
import path from "path";
import { searchTechnicalWeb } from "../../automation_agents/agent_dialogue.js";
import { readJsonSafe, redactSecrets, writeJsonAtomic } from "../../automation_agents/redactor.js";
import { enforceMissionScope, isAllowedResearchUrl } from "../../workforce/mission_charter.js";
import { sanitizeUntrustedContent } from "../policy_engine.js";
import { DASHBOARD_ROOT } from "../repository/project_indexer.js";
import { upsertKnowledgeDocument } from "../repository/vector_rag_store.js";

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
  "bseindia.com",
  "rbi.org.in",
  "sebi.gov.in",
  "groww.in",
  "modelcontextprotocol.io",
  "zod.dev",
  "ai-sdk.dev",
  "developers.cloudflare.com",
  "ai.google.dev",
  "openrouter.ai",
  "github.com",
  "fastapi.tiangolo.com",
  "lightgbm.readthedocs.io",
  "scikit-learn.org",
  "arxiv.org",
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

function stripHtmlToText(html = "") {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export async function fetchSafeDomainDocument(rawUrl, { timeoutMs = 4500, maxBytes = 36_000 } = {}) {
  const gate = isAllowedResearchUrl(rawUrl);
  if (!gate.allowed) {
    return { ok: false, blocked: true, url: rawUrl, host: gate.host, error: gate.reason };
  }
  if (!gate.trustedDomain) {
    return { ok: false, blocked: true, url: rawUrl, host: gate.host, error: "Full page fetch restricted to trusted Mission Charter domains" };
  }
  try {
    const res = await fetch(rawUrl, {
      headers: { "User-Agent": "OptionTradingResearchAgent/1.0 (+local-readonly)" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, url: rawUrl, host: gate.host, error: `HTTP ${res.status}` };
    }
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("octet-stream") || ct.includes("zip") || ct.includes("executable")) {
      return { ok: false, blocked: true, url: rawUrl, host: gate.host, error: `Blocked binary content-type: ${ct}` };
    }
    const raw = (await res.text()).slice(0, maxBytes);
    const cleaned = sanitizeUntrustedContent(stripHtmlToText(raw), "internet-fetch").slice(0, 3200);
    return {
      ok: cleaned.length > 0,
      url: rawUrl,
      host: gate.host,
      chars: cleaned.length,
      text: cleaned,
      retrievedAt: new Date().toISOString(),
    };
  } catch (err) {
    return { ok: false, url: rawUrl, host: gate.host, error: err?.message || "Fetch failed" };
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
      const check = isAllowedResearchUrl(r.url);
      if (!check.allowed) return null;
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
    .filter(Boolean)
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

/**
 * Mission-scoped deep internet research that safely fetches trusted pages and
 * permanently ingests verified excerpts into the Hybrid Vector + BM25 RAG database.
 */
export async function deepDomainInternetResearch({
  query,
  roleId = "MACRO_NEWS_ANALYST",
  maxSources = 3,
  fetchPages = true,
  offline = false,
} = {}) {
  const scopeCheck = enforceMissionScope(query, { context: "internet_research", actorRoleId: roleId });
  if (!scopeCheck.allowed) {
    return { ok: false, blocked: true, error: scopeCheck.reason, citations: [], ingestedCount: 0 };
  }

  const searchOut = await searchExternalDocumentation({ query, maxResults: maxSources, offline });
  const citations = Array.isArray(searchOut.citations) ? searchOut.citations : [];
  const fetchedPages = [];
  let ingestedCount = 0;

  if (!offline && fetchPages) {
    const fetchTargets = citations.filter((c) => isAllowedResearchUrl(c.url).trustedDomain).slice(0, 2);
    for (const c of fetchTargets) {
      const page = await fetchSafeDomainDocument(c.url);
      if (page.ok) fetchedPages.push({ url: page.url, host: page.host, chars: page.chars, text: page.text });
    }
  }

  for (const c of citations) {
    const pageHit = fetchedPages.find((p) => p.url === c.url);
    const id = `web_${crypto.createHash("sha256").update(`${c.url}|${query}`).digest("hex").slice(0, 14)}`;
    const body = `${c.title}\nQuery: ${query}\nSource: ${c.url}\n${pageHit ? pageHit.text : c.excerpt}`;
    const up = upsertKnowledgeDocument({
      id,
      namespace: "internet_research",
      sourcePath: c.url,
      kind: "WEB_RESEARCH",
      text: body,
      meta: { roleId, query, authority: c.authority, retrievedAt: c.retrievedAt },
    });
    if (up.ok && !up.skipped) ingestedCount += 1;
  }

  return {
    ok: searchOut.ok,
    offline: Boolean(offline),
    query,
    engine: searchOut.engine,
    answer: searchOut.answer,
    officialCount: searchOut.officialCount,
    citations,
    fetchedCount: fetchedPages.length,
    ingestedCount,
  };
}

export function getSavedResearchCitations(limit = 20) {
  const list = readJsonSafe(CITATIONS_FILE, []);
  return Array.isArray(list) ? list.slice(0, limit) : [];
}
