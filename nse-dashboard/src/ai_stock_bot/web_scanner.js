import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { searchWithFreeLLM } from "../ai_router.js";
import { getMoneycontrolHeadlinesForSymbol } from "../moneycontrol_news.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "..", "data");
const SOURCES_FILE = path.join(DATA_DIR, "ai_bot_sources.json");

const DEFAULT_SOURCES = [
  {
    id: "moneycontrol_news",
    label: "Moneycontrol Markets & Business",
    urlTemplate: "https://www.moneycontrol.com/news/business/markets/",
    enabled: true,
    builtin: true,
  },
  {
    id: "screener",
    label: "Screener Fundamentals",
    urlTemplate: "https://www.screener.in/company/{SYMBOL}/",
    enabled: true,
    builtin: true,
  },
  {
    id: "yahoo_quote",
    label: "Yahoo Finance News API",
    urlTemplate: "https://query1.finance.yahoo.com/v1/finance/search?q={SYMBOL}.NS&newsCount=8",
    enabled: true,
    builtin: true,
  },
  {
    id: "gnews_rss",
    label: "Google News India Stocks RSS",
    urlTemplate: "https://news.google.com/rss/search?q={SYMBOL}+NSE+stock+news&hl=en-IN&gl=IN&ceid=IN:en",
    enabled: true,
    builtin: true,
  },
  {
    id: "et_markets",
    label: "Economic Times Markets",
    urlTemplate: "https://economictimes.indiatimes.com/markets/stocks/news",
    enabled: false,
    builtin: true,
  },
];

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

export function loadCustomSources() {
  ensureDataDir();
  try {
    if (fs.existsSync(SOURCES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SOURCES_FILE, "utf8"));
      if (Array.isArray(parsed) && parsed.length) {
        const hasMc = parsed.some((s) => s.id === "moneycontrol_news");
        if (!hasMc) {
          const merged = [DEFAULT_SOURCES[0], ...parsed];
          saveCustomSources(merged);
          return merged;
        }
        return parsed;
      }
    }
  } catch {
    // rebuild default list cleanly
  }
  saveCustomSources(DEFAULT_SOURCES);
  return DEFAULT_SOURCES;
}

export function saveCustomSources(list) {
  ensureDataDir();
  try {
    fs.writeFileSync(SOURCES_FILE, JSON.stringify(list, null, 2), "utf8");
  } catch {
    // ignore write error
  }
  return list;
}

export function addCustomSource({ url, label }) {
  const cleanUrl = String(url || "").trim();
  if (!isSafePublicHttpUrl(cleanUrl)) {
    throw new Error("URL must be a valid public http:// or https:// website link");
  }
  const list = loadCustomSources();
  const normLabel = String(label || "").trim() || new URL(cleanUrl).hostname.replace(/^www\./, "");
  const id = `src_${Date.now().toString(36)}`;
  list.unshift({ id, label: normLabel, urlTemplate: cleanUrl, enabled: true, builtin: false });
  return saveCustomSources(list.slice(0, 25));
}

export function toggleCustomSource(id, enabled) {
  const list = loadCustomSources();
  const next = list.map((s) => (s.id === id ? { ...s, enabled: Boolean(enabled) } : s));
  return saveCustomSources(next);
}

export function removeCustomSource(id) {
  const list = loadCustomSources();
  return saveCustomSources(list.filter((s) => s.id !== id));
}

export function isSafePublicHttpUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    if (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "::1" ||
      h === "0.0.0.0" ||
      h.startsWith("10.") ||
      h.startsWith("192.168.") ||
      h.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function stripHtmlToText(html = "", maxLen = 1400) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : "";
  const body = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&#\d+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return { title, snippet: body.slice(0, maxLen) };
}

function parseGoogleNewsRss(xml = "") {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const chunk = m[1];
    const t = chunk.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<!\[CDATA\[|\]\]>/g, "").trim();
    const link = chunk.match(/<link>([\s\S]*?)<\/link>/i)?.[1]?.trim();
    const pubDate = chunk.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim();
    const src = chunk.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1]?.trim();
    if (t) items.push({ title: t, source: src || "Google News", publishedAt: pubDate || "", link: link || "" });
    if (items.length >= 6) break;
  }
  return items;
}

async function fetchOneWebsite(url, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8",
      },
    });
    const text = await res.text();
    if (!res.ok) {
      return { label, url, ok: false, status: res.status, snippet: `HTTP ${res.status}` };
    }
    if (url.includes("news.google.com/rss")) {
      const headlines = parseGoogleNewsRss(text);
      return {
        label,
        url,
        ok: true,
        status: res.status,
        headlines,
        snippet: headlines.map((h) => `${h.title} (${h.source})`).join(" | ").slice(0, 1200),
      };
    }
    if (url.includes("query1.finance.yahoo.com/v1/finance/search")) {
      const json = JSON.parse(text);
      const news = (json?.news || []).slice(0, 6).map((n) => ({
        title: n.title,
        source: n.publisher || "Yahoo Finance",
        publishedAt: n.providerPublishTime ? new Date(n.providerPublishTime * 1000).toLocaleString("en-IN") : "",
        link: n.link || "",
      }));
      return {
        label,
        url,
        ok: true,
        status: res.status,
        headlines: news,
        snippet: news.map((h) => `${h.title} (${h.source})`).join(" | ").slice(0, 1200),
      };
    }
    const { title, snippet } = stripHtmlToText(text, 1400);
    return { label, url, ok: Boolean(snippet), status: res.status, title, snippet };
  } catch (err) {
    return { label, url, ok: false, status: 0, snippet: err?.name === "AbortError" ? "Timeout" : err?.message || "Fetch error" };
  } finally {
    clearTimeout(timer);
  }
}

export async function scanWebAndNews({ symbol, companyName, question, extraUrls = [] }) {
  const inlineUrls = (String(question || "").match(/https?:\/\/[^\s"'<>]+/gi) || []).map((u) => u.replace(/[),.;]+$/, ""));
  const sources = loadCustomSources().filter((s) => s.enabled);

  const jobs = [];
  const seenUrls = new Set();

  const enqueue = (rawUrl, label, fromUser = false) => {
    const resolved = String(rawUrl || "")
      .replace(/\{SYMBOL\}/gi, encodeURIComponent(symbol))
      .replace(/\{NAME\}/gi, encodeURIComponent(companyName || symbol));
    if (!isSafePublicHttpUrl(resolved) || seenUrls.has(resolved)) return;
    seenUrls.add(resolved);
    jobs.push({ url: resolved, label, fromUser });
  };

  for (const u of [...inlineUrls, ...(Array.isArray(extraUrls) ? extraUrls : [])]) {
    enqueue(u, "User Link", true);
  }
  for (const s of sources) {
    enqueue(s.urlTemplate, s.label, !s.builtin);
  }

  const [siteResults, webSearchRes, mcSymbolNews] = await Promise.all([
    Promise.all(jobs.slice(0, 8).map((j) => fetchOneWebsite(j.url, j.label))),
    searchWithFreeLLM(`${symbol} ${companyName || ""} NSE stock news price target outlook tomorrow`.trim()).catch(() => null),
    getMoneycontrolHeadlinesForSymbol(symbol, companyName).catch(() => null),
  ]);

  const headlines = [];
  for (const h of mcSymbolNews?.headlines || []) {
    if (!headlines.some((x) => x.title === h.title)) headlines.push(h);
  }
  for (const sr of siteResults) {
    for (const h of sr.headlines || []) {
      if (!headlines.some((x) => x.title === h.title)) headlines.push(h);
    }
  }
  for (const r of (webSearchRes?.results || []).slice(0, 5)) {
    const title = String(r?.title || "").trim();
    if (title && !headlines.some((x) => x.title === title)) {
      headlines.push({
        title,
        source: "FreeLLM Search",
        publishedAt: "",
        link: r?.url || r?.link || "",
        snippet: String(r?.snippet || r?.description || r?.content || "").slice(0, 180),
      });
    }
  }

  return {
    websitesScanned: siteResults.map(({ headlines: _h, ...rest }) => rest),
    headlines: headlines.slice(0, 12),
    moneycontrolCauseSummary: mcSymbolNews?.marketImpact || null,
    webSearchOk: Boolean(webSearchRes?.ok),
  };
}
