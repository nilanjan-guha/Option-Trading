/**
 * Deep Internet & Fundamentals Research Engine (deep_research.js)
 *
 * Gives our AI Market Agent true ChatGPT/Perplexity-grade breadth across verified live sources:
 *   - Screener.in live fundamentals (Market Cap, P/E, Book Value, ROE, ROCE, 52W H/L, Div Yield, Pros/Cons)
 *   - Official NSE India Corporate Filings (Earnings, Orders, Dividends, Board Meetings, SEBI disclosures)
 *   - Multi-Source Indian Market RSS Fusion (Economic Times, Livemint, Business Standard, Moneycontrol, Google News)
 *   - Parallel Multi-Query FreeLLM Web Search (/v1/search)
 */

import { searchWithFreeLLM } from "../ai_router.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const _fundCache = new Map();
const _filingCache = new Map();
const _rssCache = new Map();

function cleanHtml(s = "") {
  return String(s || "")
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x20B9;|&#8377;/g, "₹")
    .replace(/&#\d+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseGenericRss(xml = "", sourceLabel = "RSS", maxItems = 14) {
  const out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const chunk = m[1];
    const title = cleanHtml(chunk.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "");
    const link = cleanHtml(chunk.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "");
    const pubDate = cleanHtml(chunk.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "");
    const src = cleanHtml(chunk.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || "") || sourceLabel;
    const desc = cleanHtml(chunk.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || "").slice(0, 180);
    if (title) out.push({ title, source: src, publishedAt: pubDate, link, snippet: desc });
    if (out.length >= maxItems) break;
  }
  return out;
}

async function fetchRssFeed(url, sourceLabel, timeoutMs = 4500) {
  const hit = _rssCache.get(url);
  if (hit && Date.now() - hit.ts < 180_000) return hit.items;
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return [];
    const xml = await r.text();
    const items = parseGenericRss(xml, sourceLabel, 18);
    _rssCache.set(url, { ts: Date.now(), items });
    return items;
  } catch {
    return [];
  }
}

/**
 * Fetch live company fundamentals & Pros/Cons from Screener.in.
 */
export async function fetchScreenerFundamentals(symbol = "") {
  const sym = String(symbol || "").trim().toUpperCase();
  if (!sym || /NIFTY|SENSEX|BANKEX/i.test(sym)) return null;
  const cached = _fundCache.get(sym);
  if (cached && Date.now() - cached.ts < 30 * 60_000) return cached.data;

  const urls = [
    `https://www.screener.in/company/${encodeURIComponent(sym)}/consolidated/`,
    `https://www.screener.in/company/${encodeURIComponent(sym)}/`,
  ];

  for (const url of urls) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(6000) });
      if (!r.ok) continue;
      const html = await r.text();
      if (!html.includes("top-ratios") && !html.includes("company-ratios")) continue;

      const ratios = {};
      for (const m of html.matchAll(/<li[^>]*class="[^"]*flex flex-space-between[^"]*"[^>]*>([\s\S]*?)<\/li>/gi)) {
        const block = m[1];
        const name = cleanHtml(block.match(/<span[^>]*class="name"[^>]*>([\s\S]*?)<\/span>/i)?.[1] || "");
        const val = cleanHtml(block.match(/<span[^>]*class="nowrap value"[^>]*>([\s\S]*?)<\/span>/i)?.[1] || "");
        if (name && val) ratios[name] = val;
      }

      const prosBlock = html.match(/<div[^>]*class="pros"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || "";
      const consBlock = html.match(/<div[^>]*class="cons"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || "";
      const pros = [...prosBlock.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((x) => cleanHtml(x[1])).filter(Boolean).slice(0, 4);
      const cons = [...consBlock.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map((x) => cleanHtml(x[1])).filter(Boolean).slice(0, 4);
      const about = cleanHtml(html.match(/<div[^>]*class="sub show-more-box about"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || "").slice(0, 260);
      const sectorMatch = cleanHtml(html.match(/<p[^>]*class="sub"[^>]*>([\s\S]*?)<\/p>/i)?.[1] || "").slice(0, 140);

      if (Object.keys(ratios).length >= 3) {
        const data = {
          symbol: sym,
          source: "Screener.in",
          url,
          ratios,
          marketCap: ratios["Market Cap"] || null,
          currentPrice: ratios["Current Price"] || null,
          highLow52W: ratios["High / Low"] || null,
          pe: ratios["Stock P/E"] || null,
          bookValue: ratios["Book Value"] || null,
          dividendYield: ratios["Dividend Yield"] || null,
          roce: ratios["ROCE"] || null,
          roe: ratios["ROE"] || null,
          faceValue: ratios["Face Value"] || null,
          pros,
          cons,
          about,
          meta: sectorMatch,
        };
        _fundCache.set(sym, { ts: Date.now(), data });
        return data;
      }
    } catch {
      // try next URL
    }
  }
  return null;
}

/**
 * Fetch official NSE India Corporate Filings / Announcements for a stock.
 */
export async function fetchNseCorporateFilings(symbol = "") {
  const sym = String(symbol || "").trim().toUpperCase();
  if (!sym || /NIFTY|SENSEX|BANKEX/i.test(sym)) return [];
  const cached = _filingCache.get(sym);
  if (cached && Date.now() - cached.ts < 10 * 60_000) return cached.items;

  try {
    const url = `https://www.nseindia.com/api/corporate-announcements?index=equities&symbol=${encodeURIComponent(sym)}`;
    const r = await fetch(url, {
      headers: {
        "User-Agent": UA,
        Accept: "application/json",
        Referer: "https://www.nseindia.com/",
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!r.ok) return [];
    const txt = await r.text();
    const arr = JSON.parse(txt);
    if (!Array.isArray(arr)) return [];
    const items = arr.slice(0, 6).map((x) => ({
      date: String(x.an_dt || x.sort_date || "").slice(0, 17),
      category: String(x.desc || "Filing").trim(),
      summary: String(x.attchmntText || x.desc || "").replace(/\s+/g, " ").trim().slice(0, 180),
      link: x.attchmntFile || "",
      source: "NSE Official Filing",
    }));
    _filingCache.set(sym, { ts: Date.now(), items });
    return items;
  } catch {
    return [];
  }
}

/**
 * Fetch & rank live headlines across Economic Times, Livemint, Business Standard, Moneycontrol & Google News.
 */
export async function fetchMultiFeedRssNews({ symbol = "", companyName = "", topicQuery = "" } = {}) {
  const queryClean = String(topicQuery || `${symbol} ${companyName || ""} NSE India stock market`.trim()).slice(0, 120);
  const feeds = [
    { label: "Economic Times", url: "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms" },
    { label: "Livemint Markets", url: "https://www.livemint.com/rss/markets" },
    { label: "Business Standard", url: "https://www.business-standard.com/rss/markets-106.rss" },
    { label: "Moneycontrol", url: "https://www.moneycontrol.com/rss/latestnews.xml" },
    { label: "Google News", url: `https://news.google.com/rss/search?q=${encodeURIComponent(queryClean)}&hl=en-IN&gl=IN&ceid=IN:en` },
  ];

  const results = await Promise.all(feeds.map((f) => fetchRssFeed(f.url, f.label, 4500)));
  const kwTokens = new Set(
    `${symbol} ${companyName || ""} ${topicQuery || ""}`
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !["the", "and", "for", "with", "stock", "nse", "india", "news", "tomorrow", "market", "what", "why", "how"].includes(w))
  );

  const scored = [];
  const seen = new Set();
  const sourcesOk = [];
  feeds.forEach((f, idx) => {
    const arr = results[idx] || [];
    if (arr.length) sourcesOk.push(f.label);
    for (const it of arr) {
      const key = it.title.toLowerCase().slice(0, 65);
      if (seen.has(key)) continue;
      seen.add(key);
      const hay = `${it.title} ${it.snippet || ""}`.toLowerCase();
      let rel = idx === 4 ? 2 : 0; // targeted Google query starts relevant
      for (const kw of kwTokens) {
        if (hay.includes(kw)) rel += kw === String(symbol || "").toLowerCase() ? 5 : 2;
      }
      scored.push({ ...it, relevance: rel });
    }
  });

  scored.sort((a, b) => b.relevance - a.relevance);
  return {
    sourcesOk,
    headlines: scored.slice(0, 14),
  };
}

/**
 * Parallel multi-query live web research via freellmapi /v1/search (Perplexity/ChatGPT style).
 */
export async function runMultiQueryDeepWebSearch(queries = []) {
  const uniqueQ = [...new Set(queries.map((q) => String(q || "").trim()).filter((q) => q.length >= 6))].slice(0, 2);
  if (!uniqueQ.length) return { ok: false, answers: [], results: [] };

  const resList = await Promise.all(
    uniqueQ.map((q) =>
      searchWithFreeLLM(q, { maxResults: 5, includeAnswer: true, purpose: "deep-web-research" }).catch(() => null)
    )
  );

  const answers = [];
  const results = [];
  const seen = new Set();
  for (let i = 0; i < resList.length; i++) {
    const r = resList[i];
    if (!r?.ok) continue;
    if (r.answer) answers.push({ query: uniqueQ[i], answer: String(r.answer).slice(0, 420) });
    for (const item of r.results || []) {
      const title = String(item?.title || "").trim();
      if (!title || seen.has(title.toLowerCase())) continue;
      seen.add(title.toLowerCase());
      results.push({
        title,
        source: "Live Web Search",
        link: item?.url || item?.link || "",
        snippet: String(item?.snippet || item?.content || "").slice(0, 220),
      });
    }
  }
  return { ok: answers.length > 0 || results.length > 0, answers, results: results.slice(0, 8) };
}
