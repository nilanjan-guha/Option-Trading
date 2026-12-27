import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { fileURLToPath } from "url";
import { chatJsonWithFreeLLM, getAiRouterStatus, isLlmInCooldown } from "../core/ai_router.js";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NEWS_CACHE_FILE = path.join(__dirname, "..", "..", "data", "moneycontrol_news_cache.json");
const CLONED_MC_API_SRC = path.resolve(__dirname, "..", "..", "..", "Moneycontrol_api", "src");

const MC_SECTIONS = [
  { id: "LATEST", label: "Latest News", url: "https://www.moneycontrol.com/news/" },
  { id: "MARKETS", label: "Markets", url: "https://www.moneycontrol.com/news/business/markets/" },
  { id: "STOCKS", label: "Stocks", url: "https://www.moneycontrol.com/news/business/stocks/" },
  { id: "ECONOMY", label: "Economy", url: "https://www.moneycontrol.com/news/business/economy/" },
  { id: "COMMODITIES", label: "Commodities", url: "https://www.moneycontrol.com/news/business/commodities/" },
  { id: "WORLD", label: "World", url: "https://www.moneycontrol.com/news/world/" },
];

const NOISE_URL_OR_TITLE_RE =
  /\/personal-finance\/|\/entertainment\/|\/sports\/|\/lifestyle\/|\/health-and-fitness\/|\/astrology\/|\/religion\/|\/travel\/|\/education\/|from-headphones-to-furniture|went-into-debt-to-impress|wedding-loan|bengaluru-man|viral|cricket|bollywood|bigg-boss|recipe|horoscope|assembly-speaker/i;

const MACRO_OVERRIDE_RE =
  /\b(nifty|sensex|bank nifty|sebi|rbi|fpi|fii|dii|fed|inflation|cpi|gdp|crude|brent|oil|rupee|inr|tariff|yield|bond|repo|interest rate|gst|fiscal|ipo|psu bank|banking)\b/i;

// Ordered cause-and-effect catalyst rules derived strictly from Indian market transmission mechanisms
const CAUSE_RULES = [
  {
    id: "SEBI_FPI_EASE",
    pattern: /\b(sebi|fpi|foreign investor).{0,45}(scrap|ease|relax|simplif|relief|support)|\b(ease|relax|scrap).{0,35}(disclosure|fpi|foreign)\b/i,
    weight: 2.5,
    bias: "BULLISH",
    theme: "FPI Regulatory Ease",
    sectors: ["NIFTY", "FII/FPI", "LARGE_CAPS"],
    causeEffect: "Lower compliance friction encourages FPI inflows and eases foreign selling pressure on NIFTY/SENSEX.",
  },
  {
    id: "OIL_DROP",
    pattern: /\b(crude|oil|brent|wti).{0,35}(sell[- ]?off|slip|slips|drop|drops|fall|falls|fell|ease|eases|decline|cool|brakes|lower|below \$(?:5|6|7)\d|down \d)/i,
    weight: 2.2,
    bias: "BULLISH",
    theme: "Crude Oil Cooling",
    sectors: ["NIFTY", "BANKNIFTY", "OMC/PAINTS/AUTO"],
    causeEffect: "Cooler crude lowers India's import bill & inflation expectations, supporting RBI rate stance & Bank Nifty.",
  },
  {
    id: "OIL_SPIKE",
    pattern: /\b(crude|oil|brent|wti).{0,35}(surge|surges|soar|soars|jump|jumps|spike|spikes|rally|rallies|above \$(?:8|9|1\d)\d|up \d|boil)/i,
    weight: -2.4,
    bias: "BEARISH",
    theme: "Crude Oil Spike",
    sectors: ["NIFTY", "BANKNIFTY", "OIL_IMPORT"],
    causeEffect: "Rising oil widens India CAD/inflation risk, pressuring INR, bond yields, and rate-sensitive Bank Nifty.",
  },
  {
    id: "REBOUND_RECOVERY",
    pattern: /\b(sensex|nifty 50|markets?)\b.{0,45}\b(recover\w*|reclaim\w*|paring losses|pares losses|rebound\w*|bounce\w*|settles \d+ pts higher|higher for)\b/i,
    weight: 1.8,
    bias: "BULLISH",
    theme: "Late Intraday Recovery",
    sectors: ["NIFTY", "SENSEX"],
    causeEffect: "Demand emerged on dips into the close, indicating institutional short-covering / value buying.",
  },
  {
    id: "STOCK_LEADERSHIP_GAIN",
    pattern: /\b(top nifty gainer|top sensex gainer|pharma.*shine|stock rises \d+|acquisition|upgrade|target of rs)\b/i,
    weight: 1.2,
    bias: "BULLISH",
    theme: "Index Leader Accumulation",
    sectors: ["NIFTY", "HEAVYWEIGHTS"],
    causeEffect: "Selective institutional buying in index heavyweights cushions downside during choppy sessions.",
  },
  {
    id: "ASIA_GLOBAL_ROUT",
    pattern: /\b(kospi|nikkei|dow|nasdaq|s&p|global market|asian market|wall street|europe).{0,40}(plunge|plunges|crash|rout|slide|slides|tumble|selloff|sell-off|slump|tank)/i,
    weight: -2.3,
    bias: "BEARISH",
    theme: "Global Equity Rout",
    sectors: ["NIFTY", "SENSEX", "IT"],
    causeEffect: "Risk-off shock across global equities triggers FII risk reduction and weak gap-down sentiment.",
  },
  {
    id: "GLOBAL_RALLY",
    pattern: /\b(dow|nasdaq|s&p|nikkei|wall street|global market|asian market).{0,40}(surge|surges|rally|rallies|soar|record high|gain|gains|jump)/i,
    weight: 1.9,
    bias: "BULLISH",
    theme: "Global Risk-On",
    sectors: ["NIFTY", "IT", "SENSEX"],
    causeEffect: "Strong global equities boost GIFT Nifty & FII risk appetite ahead of next open.",
  },
  {
    id: "BANK_DRAG",
    pattern: /\b(bank nifty|psu bank|banks|lenders).{0,40}(fall|falls|fell|drag|losses|decline|weak|underperform|slump|pressure)/i,
    weight: -1.7,
    bias: "BEARISH",
    theme: "Banking Drag",
    sectors: ["BANKNIFTY", "PSU BANKS"],
    causeEffect: "Weakness in heavy-weight lenders drags BANKNIFTY and caps upside follow-through on NIFTY.",
  },
  {
    id: "VIX_EASE",
    pattern: /\b(india vix|volatility).{0,35}(fall|falls|eas|cool|drop|steepest fall)/i,
    weight: 1.4,
    bias: "BULLISH",
    theme: "Volatility Easing",
    sectors: ["NIFTY", "OPTIONS"],
    causeEffect: "Falling India VIX stabilizes market breadth and reduces overnight tail-risk hedging demand.",
  },
  {
    id: "VIX_SPIKE_OR_SELLOFF",
    pattern: /\b(selloff|sell-off|outflow|fpi sell|\$?\d+\s*billion equity selloff|panic|crash|tariff war|sanction|rate hike|hawkish)\b/i,
    weight: -2.0,
    bias: "BEARISH",
    theme: "Macro/Flow Headwind",
    sectors: ["NIFTY", "FII/FPI"],
    causeEffect: "Tightening liquidity / macro risk prompts defensive hedging and weighs on opening flows.",
  },
  {
    id: "FISCAL_STRESS",
    pattern: /\b(fiscal deficit|revenue surplus|halve revenue|bond yield surge|inflation jump|rupee hits record low)\b/i,
    weight: -1.4,
    bias: "BEARISH",
    theme: "Fiscal / Yield Pressure",
    sectors: ["BANKNIFTY", "BONDS", "PSU"],
    causeEffect: "Higher fiscal/inflation pressure lifts sovereign yields and dampens rate-cut optimism.",
  },
  {
    id: "TECH_HURDLE_OR_OUTLOOK",
    pattern: /\btechnical view|needs sustained move above|key hurdle|immediate support\b/i,
    weight: 0.4,
    bias: "WATCH",
    theme: "Key Technical Levels",
    sectors: ["NIFTY", "BANKNIFTY"],
    causeEffect: "Defines institutional breakout vs breakdown trigger zones for the next session open.",
  },
  {
    id: "TRADE_DEAL_POLICY",
    pattern: /\b(cepa|trade pact|free trade|deregulation|policy boost|tax exemption|rbi rate cut|ipo clearances?|bond index futures)\b/i,
    weight: 1.3,
    bias: "BULLISH",
    theme: "Policy / Trade Reform",
    sectors: ["ECONOMY", "BROADER_MKT"],
    causeEffect: "Pro-growth deregulation, trade pacts, and market deepening support medium-term institutional inflows.",
  },
];

let _newsState = {
  ts: 0,
  date: "",
  data: null,
  lastAiSyncAt: 0,
  lastAiSignature: "",
};

function decodeHtmlEntities(str = "") {
  return String(str || "")
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&#039;|&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&quot;|&rdquo;|&ldquo;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x27;/gi, "'")
    .replace(/\u00a0/g, " ")
    .replace(/ago\s*-->$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function loadNewsCacheFromDisk() {
  try {
    if (fs.existsSync(NEWS_CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(NEWS_CACHE_FILE, "utf8"));
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {
    // ignore corrupt disk news cache
  }
  return null;
}

function saveNewsCacheToDisk(data) {
  try {
    const dir = path.dirname(NEWS_CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(NEWS_CACHE_FILE, JSON.stringify(data, null, 2), "utf8");
  } catch {
    // ignore write error
  }
}

function parseMoneycontrolSectionHtml(html = "", section) {
  const articles = [];
  const seenIds = new Set();

  const pushCandidate = (url, rawTitle, rawDesc = "", rawTime = "") => {
    const cleanUrl = String(url || "").trim().replace(/^http:\/\//i, "https://");
    const fullUrl = cleanUrl.startsWith("/") ? `https://www.moneycontrol.com${cleanUrl}` : cleanUrl;
    const idMatch = fullUrl.match(/-(\d{6,})\.html(?:[?#].*)?$/i);
    if (!idMatch) return;
    const articleId = Number(idMatch[1]);
    if (!Number.isFinite(articleId) || seenIds.has(articleId)) return;

    const title = decodeHtmlEntities(rawTitle).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const summary = decodeHtmlEntities(rawDesc).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const publishedText = decodeHtmlEntities(rawTime).trim();
    if (!title || title.length < 18) return;

    const combinedText = `${fullUrl} ${title}`;
    if (NOISE_URL_OR_TITLE_RE.test(combinedText) && !MACRO_OVERRIDE_RE.test(title)) return;

    seenIds.add(articleId);
    articles.push({
      articleId,
      section: section.id,
      sectionLabel: section.label,
      title,
      summary: summary.slice(0, 220),
      publishedText: publishedText || "",
      url: fullUrl,
    });
  };

  // Primary: Moneycontrol category list cards (<li class="clearfix">) contain exact title + <p> summary + timestamp
  for (const m of html.matchAll(/<li[^>]*class=["'][^"']*clearfix[^"']*["'][^>]*>([\s\S]{40,2400}?)<\/li>/gi)) {
    const block = m[1];
    const linkM =
      block.match(/<a[^>]+href=["']((?:https?:\/\/www\.moneycontrol\.com)?\/news\/[^"']+-\d{6,}\.html[^"']*)["'][^>]*title=["']([^"']+)["']/i) ||
      block.match(/<a[^>]+href=["']((?:https?:\/\/www\.moneycontrol\.com)?\/news\/[^"']+-\d{6,}\.html[^"']*)["'][^>]*>([\s\S]{10,400}?)<\/a>/i);
    if (!linkM) continue;
    const pM = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const dtM = block.match(/(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}(?:\s+\d{1,2}:\d{2}\s*(?:AM|PM)?(?:\s*IST)?)?/i);
    pushCandidate(linkM[1], linkM[2], pM?.[1] || "", dtM?.[0] || "");
  }

  // Secondary fallback: anchor tags on landing /news/ page (featured hero boxes outside <li class="clearfix">)
  for (const m of html.matchAll(/<a[^>]+href=["']((?:https?:\/\/www\.moneycontrol\.com)?\/news\/[^"']+-\d{6,}\.html[^"']*)["'][^>]*>([\s\S]{10,450}?)<\/a>/gi)) {
    const href = m[1];
    const inner = m[2];
    const titleAttr = m[0].match(/title=["']([^"']{18,180})["']/i)?.[1];
    const cleanInner = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const dtM = cleanInner.match(/((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}(?:\s+\d{1,2}:\d{2}\s*(?:AM|PM))?)/i);
    const rawTitle = titleAttr || cleanInner.replace(dtM?.[0] || "", "").trim();
    pushCandidate(href, rawTitle, "", dtM?.[0] || "");
  }

  return articles;
}

/**
 * Classify headline + summary through causal market transmission rules to compute what each story causes.
 */
function classifyArticleImpact(article) {
  const txt = `${article.title} ${article.summary || ""}`;
  let score = 0;
  const matchedThemes = [];
  const sectors = new Set();
  const causes = [];

  for (const rule of CAUSE_RULES) {
    if (rule.pattern.test(txt)) {
      score += rule.weight;
      matchedThemes.push(rule.theme);
      for (const s of rule.sectors) sectors.add(s);
      causes.push(rule.causeEffect);
    }
  }

  const boundedScore = Number(Math.max(-4, Math.min(4, score)).toFixed(2));
  const impactBias =
    boundedScore >= 0.9 ? "BULLISH" : boundedScore <= -0.9 ? "BEARISH" : matchedThemes.length ? "WATCH" : "NEUTRAL";

  // Priority weight favors Markets/Stocks/Economy/Commodities over general sections
  const secBoost = article.section === "MARKETS" || article.section === "STOCKS" ? 2 : article.section === "ECONOMY" || article.section === "COMMODITIES" ? 1.5 : 1;
  const relevanceScore = Math.abs(boundedScore) * secBoost + (MACRO_OVERRIDE_RE.test(txt) ? 1.2 : 0);

  return {
    ...article,
    impactScore: boundedScore,
    impactBias,
    themes: matchedThemes.slice(0, 3),
    sectors: [...sectors].slice(0, 4),
    causeEffect: causes[0] || (MACRO_OVERRIDE_RE.test(txt) ? "Direct India market/macro flow catalyst being monitored across live session." : "General business headline."),
    relevanceScore: Number(relevanceScore.toFixed(2)),
  };
}

function synthesizeHeadlineSummary(classifiedArticles = []) {
  const highImpact = [...classifiedArticles]
    .filter((a) => Math.abs(a.impactScore) >= 0.8 || a.themes?.length || MACRO_OVERRIDE_RE.test(a.title))
    .sort((a, b) => b.relevanceScore - a.relevanceScore || b.articleId - a.articleId);

  const pool = highImpact.length ? highImpact : classifiedArticles.slice(0, 12);
  let netScore = 0;
  let bullCount = 0;
  let bearCount = 0;
  const themeBuckets = new Map();

  for (const a of pool.slice(0, 16)) {
    netScore += a.impactScore || 0;
    if (a.impactBias === "BULLISH") bullCount += 1;
    else if (a.impactBias === "BEARISH") bearCount += 1;
    for (let i = 0; i < (a.themes || []).length; i++) {
      const th = a.themes[i];
      if (!themeBuckets.has(th)) {
        themeBuckets.set(th, {
          theme: th,
          bias: a.impactBias,
          causeEffect: a.causeEffect,
          headline: a.title,
          count: 0,
        });
      }
      themeBuckets.get(th).count += 1;
    }
  }

  // Softly compress multi-headline sum to [-8, +8] gap pillar contribution
  const newsScore = Number(Math.max(-8, Math.min(8, netScore * 0.75)).toFixed(1));
  const sentimentBias = newsScore >= 2 ? "BULLISH" : newsScore <= -2 ? "BEARISH" : bullCount && bearCount ? "MIXED" : "NEUTRAL";

  const hotCauses = [...themeBuckets.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);

  return {
    newsScore,
    sentimentBias,
    bullCount,
    bearCount,
    hotCauses,
    topHeadlines: highImpact.slice(0, 10),
  };
}

async function fetchFromClonedMoneycontrolApi() {
  if (!fs.existsSync(CLONED_MC_API_SRC)) return [];
  try {
    const pyCode = [
      "import sys, json",
      `sys.path.append(${JSON.stringify(CLONED_MC_API_SRC)})`,
      "from moneycontrol import moneycontrol_api as mc",
      "out = []",
      "for fn in (mc.get_latest_news, mc.get_news):",
      "  try:",
      "    r = fn()",
      "    if isinstance(r, str):",
      "      try: r = json.loads(r)",
      "      except Exception: r = None",
      "    if isinstance(r, dict) and (r.get('Title:') or r.get('Title')):",
      "      out.append(r)",
      "    elif isinstance(r, list):",
      "      out.extend([x for x in r if isinstance(x, dict)])",
      "  except Exception:",
      "    pass",
      "print(json.dumps(out))",
    ].join("\n");
    const { stdout } = await execFileAsync("python", ["-c", pyCode], { timeout: 5500 });
    const rows = JSON.parse(String(stdout || "[]").trim() || "[]");
    return rows
      .map((r) => {
        const url = String(r["Link:"] || r["Link"] || "").trim();
        const idM = url.match(/-(\d{6,})\.html$/);
        const title = decodeHtmlEntities(String(r["Title:"] || r["Title"] || ""));
        if (!idM || !title) return null;
        return {
          articleId: Number(idM[1]),
          section: "MC_PY_API",
          sectionLabel: String(r["News Type:"] || r["NewsType"] || "Moneycontrol API"),
          title,
          summary: "",
          publishedText: String(r["Date:"] || r["Date"] || "").trim(),
          url,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Fetch live articles across Moneycontrol News sections, track intraday timeline,
 * compute deterministic cause-and-effect impact, and optionally synthesize via Free-LLM.
 */
export async function fetchMoneycontrolMarketNews({ force = false, maxAgeMs = 180_000, includeAi = false } = {}) {
  const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const now = Date.now();

  if (!_newsState.data) {
    const disk = loadNewsCacheFromDisk();
    if (disk?.fetchedDate === todayIst) {
      _newsState.data = disk;
      _newsState.ts = disk.fetchedAtMs || 0;
      _newsState.date = todayIst;
    }
  }

  const effectiveMaxAge = force ? Math.min(maxAgeMs, 15_000) : maxAgeMs;
  if (_newsState.data && _newsState.date === todayIst && now - _newsState.ts < effectiveMaxAge) {
    return _newsState.data;
  }

  try {
    const [sectionResponses, pyApiArticles] = await Promise.all([
      Promise.all(
        MC_SECTIONS.map(async (sec) => {
          try {
            const r = await fetch(sec.url, {
              headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                Accept: "text/html,application/xhtml+xml",
              },
              signal: AbortSignal.timeout(5500),
            });
            if (!r.ok) return { section: sec.id, ok: false, articles: [] };
            const html = await r.text();
            return { section: sec.id, ok: true, articles: parseMoneycontrolSectionHtml(html, sec) };
          } catch {
            return { section: sec.id, ok: false, articles: [] };
          }
        })
      ),
      fetchFromClonedMoneycontrolApi().catch(() => []),
    ]);

    const byId = new Map();
    const sectionsOk = [];
    for (const sr of sectionResponses) {
      if (sr.ok) sectionsOk.push(sr.section);
      for (const a of sr.articles) {
        if (!byId.has(a.articleId)) byId.set(a.articleId, a);
      }
    }
    if (pyApiArticles.length) {
      sectionsOk.push("MC_PY_API");
      for (const a of pyApiArticles) {
        if (!byId.has(a.articleId)) byId.set(a.articleId, a);
      }
    }

    const rawSorted = [...byId.values()].sort((a, b) => b.articleId - a.articleId);
    if (!rawSorted.length && _newsState.data) {
      return _newsState.data;
    }

    const classified = rawSorted.map(classifyArticleImpact);
    const synth = synthesizeHeadlineSummary(classified);

    // Maintain today's chronological news timeline across market open -> pre-close -> overnight
    const prevTimeline = _newsState.date === todayIst && Array.isArray(_newsState.data?.intradayTimeline)
      ? _newsState.data.intradayTimeline
      : [];
    const seenUrls = new Set(prevTimeline.map((x) => x.url));
    const nowTimeIst = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
    const freshEntries = synth.topHeadlines
      .filter((h) => !seenUrls.has(h.url))
      .slice(0, 5)
      .map((h) => ({
        timeIst: nowTimeIst,
        section: h.section,
        title: h.title,
        impactBias: h.impactBias,
        impactScore: h.impactScore,
        causeEffect: h.causeEffect,
        url: h.url,
      }));
    const intradayTimeline = [...freshEntries, ...prevTimeline].slice(0, 24);

    // Optional Free-LLM deep cause-and-effect synthesis when requested & not rate-limited
    let aiSynthesis = _newsState.data?.aiSynthesis || null;
    const sig = synth.topHeadlines.slice(0, 4).map((h) => h.articleId).join(",");
    if (
      includeAi &&
      !isLlmInCooldown() &&
      synth.topHeadlines.length > 0 &&
      (force || sig !== _newsState.lastAiSignature || now - _newsState.lastAiSyncAt > 12 * 60_000)
    ) {
      const router = await getAiRouterStatus().catch(() => ({ ok: false }));
      if (router.ok) {
        _newsState.lastAiSyncAt = now;
        _newsState.lastAiSignature = sig;
        const llmRes = await Promise.race([
          chatJsonWithFreeLLM({
            purpose: "moneycontrol-news-cause-effect",
            systemPrompt:
              "You are an Indian institutional equity/F&O strategist. Analyze real Moneycontrol news headlines strictly on facts provided and explain exact cause-and-effect on NIFTY, BANKNIFTY, SENSEX, FII flows, INR, and Crude Oil.",
            userPrompt: JSON.stringify({
              dateIst: todayIst,
              timeIst: nowTimeIst,
              headlines: synth.topHeadlines.slice(0, 8).map((h) => ({
                section: h.section,
                title: h.title,
                summary: h.summary,
                preliminaryBias: h.impactBias,
              })),
              outputSchema: {
                marketImpactSummary: "1 crisp sentence stating net bullish/bearish/mixed effect on tomorrow NIFTY open",
                causeAndEffectChain: ["2-3 bullets formatted as 'Catalyst -> What it causes for India/Sectors'"],
                keyLevelsFromNews: "any Nifty/BankNifty support or resistance mentioned in news, or empty string",
                newsGapBias: "BULLISH | BEARISH | MIXED",
              },
            }),
            maxTokens: 320,
          }).catch(() => null),
          new Promise((resolve) => setTimeout(() => resolve(null), 5500)),
        ]);

        if (llmRes?.ok && llmRes.data && typeof llmRes.data === "object") {
          aiSynthesis = {
            marketImpactSummary: String(llmRes.data.marketImpactSummary || "").trim(),
            causeAndEffectChain: Array.isArray(llmRes.data.causeAndEffectChain)
              ? llmRes.data.causeAndEffectChain.slice(0, 3).map((x) => String(x || "").trim()).filter(Boolean)
              : [],
            keyLevelsFromNews: String(llmRes.data.keyLevelsFromNews || "").trim(),
            newsGapBias: String(llmRes.data.newsGapBias || synth.sentimentBias).toUpperCase(),
            model: llmRes.model || null,
            updatedAtIst: nowTimeIst,
          };
        }
      }
    }

    const result = {
      source: "moneycontrol.com/news",
      fetchedDate: todayIst,
      fetchedAtMs: now,
      syncedAtIst: new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" }),
      sectionsOk,
      totalScanned: classified.length,
      newsScore: synth.newsScore,
      sentimentBias: synth.sentimentBias,
      bullCount: synth.bullCount,
      bearCount: synth.bearCount,
      hotCauses: synth.hotCauses,
      headlines: synth.topHeadlines,
      allRecentTitles: rawSorted.slice(0, 20).map((a) => ({
        section: a.section,
        title: a.title,
        url: a.url,
        articleId: a.articleId,
      })),
      intradayTimeline,
      aiSynthesis,
    };

    _newsState = { ..._newsState, ts: now, date: todayIst, data: result };
    saveNewsCacheToDisk(result);
    return result;
  } catch {
    return _newsState.data || null;
  }
}

export function getCachedMoneycontrolNews() {
  if (_newsState.data) return _newsState.data;
  const disk = loadNewsCacheFromDisk();
  if (disk) {
    _newsState.data = disk;
    _newsState.ts = disk.fetchedAtMs || 0;
    _newsState.date = disk.fetchedDate || "";
  }
  return disk || null;
}

/**
 * Filter live Moneycontrol news for a specific stock/index query (used by AI Stock Bot).
 */
export async function getMoneycontrolHeadlinesForSymbol(symbol = "NIFTY", companyName = "") {
  const mc = await fetchMoneycontrolMarketNews({ force: false, maxAgeMs: 180_000, includeAi: false }).catch(() => null);
  if (!mc) return { headlines: [], marketImpact: null };
  const sym = String(symbol || "").toUpperCase();
  const nameFirst = String(companyName || "").split(/\s+/)[0]?.toUpperCase() || "";
  const matched = (mc.headlines || []).filter((h) => {
    const t = `${h.title} ${h.summary || ""}`.toUpperCase();
    return (sym && t.includes(sym)) || (nameFirst.length >= 4 && t.includes(nameFirst));
  });
  const chosen = matched.length ? matched : (mc.headlines || []).slice(0, 5);
  return {
    headlines: chosen.slice(0, 6).map((h) => ({
      title: h.title,
      source: `Moneycontrol ${h.sectionLabel}`,
      publishedAt: h.publishedText || mc.syncedAtIst,
      link: h.url,
      causeEffect: h.causeEffect,
      impactBias: h.impactBias,
    })),
    marketImpact: mc.aiSynthesis?.marketImpactSummary || mc.hotCauses?.[0]?.causeEffect || null,
    sentimentBias: mc.sentimentBias,
    newsScore: mc.newsScore,
  };
}
