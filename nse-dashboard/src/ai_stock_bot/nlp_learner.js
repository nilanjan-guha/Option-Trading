import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "..", "data");
const VOCAB_MEMORY_FILE = path.join(DATA_DIR, "ai_bot_vocab_memory.json");

const TRADING_KEYWORDS = [
  "tomorrow", "today", "intraday", "overnight", "positional", "swing", "expiry", "weekly", "monthly",
  "option", "options", "call", "put", "strike", "premium", "greeks", "theta", "delta", "iv",
  "buy", "sell", "short", "long", "hold", "exit", "entry", "target", "stoploss", "sl",
  "down", "up", "fall", "drop", "crash", "rally", "breakout", "breakdown", "gap", "bullish", "bearish",
  "chart", "candle", "vwap", "ema", "rsi", "support", "resistance", "levels", "trend", "volume",
  "order", "orderflow", "buyers", "sellers", "oi", "pcr", "chain", "futures",
  "news", "global", "crude", "oil", "fii", "dii", "vix", "market", "sector",
  "compare", "versus", "vs", "between", "better", "best", "explain", "what", "why", "how", "should", "which",
  "under", "below", "within", "budget", "rupees", "lot", "lots", "cheap", "low", "comes",
];

const KEYWORD_SHORTHANDS = {
  tmro: "tomorrow",
  tmrw: "tomorrow",
  tomorow: "tomorrow",
  tommorow: "tomorrow",
  tomow: "tomorrow",
  tmooorw: "tomorrow",
  tomoro: "tomorrow",
  kal: "tomorrow",
  optin: "option",
  opton: "option",
  optn: "option",
  pue: "put",
  putt: "put",
  cal: "call",
  cll: "call",
  chrt: "chart",
  cahrt: "chart",
  cndle: "candle",
  canlde: "candle",
  nws: "news",
  glb: "global",
  gobal: "global",
  ordr: "order",
  donw: "down",
  dwn: "down",
  fll: "fall",
  bu: "buy",
  shrt: "short",
  lng: "long",
  marekt: "market",
  mrkt: "market",
  maret: "market",
  stck: "stock",
  stcok: "stock",
  cmpare: "compare",
  explan: "explain",
  wht: "what",
  wat: "what",
  wil: "will",
  wll: "will",
  whi: "which",
  whic: "which",
  whci: "which",
  shuld: "should",
  shoud: "should",
  shoule: "should",
  anlys: "analyze",
  analys: "analyze",
  prce: "price",
  prems: "premium",
  premihs: "premium",
  apremium: "premium",
  spprt: "support",
  resis: "resistance",
  trnd: "trend",
  vlm: "volume",
  crde: "crude",
  lvl: "levels",
  lvls: "levels",
  weel: "well",
  btst: "overnight",
  stbt: "overnight",
  kal: "tomorrow",
  kya: "what",
  lena: "buy",
  chahiye: "should",
  kaisa: "how",
  uppar: "up",
  niche: "down",
  gir: "fall",
  badh: "rise",
  btr: "better",
  bast: "best",
  bst: "best",
  smpl: "simple",
  tday: "today",
  tdy: "today",
  giv: "give",
  gve: "give",
  tel: "tell",
  gapup: "gap up",
  gapdn: "gap down",
  sig: "signal",
  sigl: "signal",
  singl: "signal",
  scanr: "scanner",
  undr: "under",
  nfty: "nifty",
  bnknfty: "banknifty",
  bn: "banknifty",
  snsx: "sensex",
  dcy: "decay",
  thata: "theta",
  thta: "theta",
  anlyse: "analyze",
  anlys: "analyze",
  rk: "risk",
  rhga: "will be",
  kaise: "how",
  kaisa: "how",
  kyu: "why",
  kyun: "why",
  relince: "RELIANCE",
  relaince: "RELIANCE",
  ril: "RELIANCE",
  hdfcbnk: "HDFCBANK",
  icicibnk: "ICICIBANK",
  icic: "ICICIBANK",
  tatamotrs: "TATAMOTORS",
  tatamtr: "TATAMOTORS",
  tatamtrs: "TATAMOTORS",
  ttmtrs: "TATAMOTORS",
  tmpv: "TMPV",
  kotakbnk: "KOTAKBANK",
  bajajfin: "BAJFINANCE",
  fundamntl: "fundamentals",
  fundmntls: "fundamentals",
  fndmntl: "fundamentals",
  longterm: "long term",
  invst: "invest",
  invstmnt: "investment",
  reslt: "result",
  reslts: "results",
  erning: "earnings",
  erngs: "earnings",
  divdnd: "dividend",
  valution: "valuation",
  pe_ratio: "P/E ratio",
  infy: "INFY",
  tcs: "TCS",
  sbin: "SBIN",
  wpro: "WIPRO",
  hcl: "HCLTECH",
  lt: "LT",
  maruti: "MARUTI",
  adani: "ADANIENT",
  straddle: "options",
};

const STOCK_ALIASES = {
  nfty: "NIFTY",
  nif: "NIFTY",
  bnknfty: "BANKNIFTY",
  bn: "BANKNIFTY",
  banknfty: "BANKNIFTY",
  snsx: "SENSEX",
  relince: "RELIANCE",
  relaince: "RELIANCE",
  ril: "RELIANCE",
  hdfcbnk: "HDFCBANK",
  icicibnk: "ICICIBANK",
  icic: "ICICIBANK",
  sbi: "SBIN",
  tatamotrs: "TATAMOTORS",
  tatamtr: "TATAMOTORS",
  tatamtrs: "TATAMOTORS",
  ttmtrs: "TATAMOTORS",
  tmpv: "TMPV",
  kotakbnk: "KOTAKBANK",
  bajajfin: "BAJFINANCE",
};

const ENGLISH_STOPWORDS = new Set([
  "THE", "AND", "FOR", "WITH", "THAT", "THIS", "FROM", "WILL", "CAN", "YOU", "YOUR", "ARE", "WAS", "WERE",
  "HAVE", "HAS", "HAD", "NOT", "YES", "PLS", "PLEASE", "TELL", "SHOW", "GIVE", "CHECK", "FIND", "LOOK",
  "SCAN", "ASK", "BOT", "ALL", "ANY", "NEW", "NEXT", "DAY", "ONE", "TWO", "GET", "SEE", "NOW", "JUST",
  "LIKE", "WANT", "NEED", "THINK", "DOING", "GOING", "ABOUT", "INTO", "OVER", "UNDER", "ABOVE", "BELOW",
  "WITHIN", "LESS", "MORE", "COME", "COMES", "COMING", "GOES", "MAKE", "TAKE", "WELL", "GOOD", "BEST",
  "GREAT", "VERY", "ALSO", "ONLY", "SOME", "SUCH", "MUCH", "MANY", "HERE", "THERE", "THEN", "THAN",
  "WHAT", "WHY", "HOW", "WHEN", "WHERE", "WHICH", "WHOSE", "WHO", "SHOULD", "COULD", "WOULD", "ITS", "IT", "IF",
  "OR", "IN", "ON", "AT", "TO", "OF", "AS", "BY", "IS", "BE", "SO", "MY", "ME", "WE", "US", "PE", "CE",
  "STOCK", "STOCKS", "SHARE", "SHARES", "INDEX", "INDICES", "OPTION", "OPTIONS", "PREMIUM", "PREMIUMS",
  "LOT", "LOTS", "RS", "INR", "RUPEES", "BUDGET", "CHEAP", "LOW", "HIGH", "PROFIT", "LOSS", "ANALYZE",
  "LIMITED", "LTD", "INDIA", "IND", "CORP", "CO", "ENTERPRISES", "INDUSTRIES", "FNO",
  "DEEP", "FIRST", "NEXT", "OPEN", "CLOSE", "FAST", "SAFE", "REAL", "LIVE", "FULL", "PURE", "HOLD", "WAIT",
  "RISE", "FALL", "LONG", "SHORT", "JUMP", "DROP", "TEST", "STOP", "CARE", "HELP", "TIME", "BACK", "MOVE",
  "PLAY", "PLUS", "STAR", "TEAM", "VIEW", "IDEA", "DATA", "CASH", "RISK", "GAIN", "LOSS", "WEEK", "DAYS",
  "YEAR", "DATE", "RATE", "NEWS", "INFO", "FLOW", "TECH", "STUDY", "DETAIL", "SIMPLE", "EXPLAIN", "TODAY",
  "TOMORROW", "STRONG", "WEAK", "TOP", "BIG", "SMALL", "CLEAN", "MAIN", "ABLE", "MUCH", "MEAN", "MEANS",
  "DECAY", "THETA", "DELTA", "GAMMA", "VEGA", "SKEW", "GAP", "SIGNAL", "SIGNALS", "SCANNER", "BRAIN",
  "PLAYBOOK", "STRATEGY", "TRADE", "TRADES", "ACTIVE", "STATUS", "MARKET", "MARKETS", "GLOBAL", "CRUDE",
  "ORDER", "FLOW", "CHART", "PRICE", "LEVEL", "LEVELS", "ENTRY", "EXIT", "TARGET", "BOOK", "CHAIN",
  "WALL", "WALLS", "CALL", "PUT", "CALLS", "PUTS", "STRIKE", "EXPIRY", "BULL", "BEAR", "CHOP", "RANGE",
  "TREND", "WHICH", "BETTER", "COMPARE", "VERSUS", "AGAINST", "USING", "CHECK", "DOING", "RIGHT", "STILL",
  "HINDI", "ENGLISH", "HINGLISH", "YOUR", "OURS", "MINE", "THEM", "THEY",
]);

let _vocabMemCache = null;
let _lexiconCache = { count: -1, stockList: [], stockSet: new Set(), nameWordMap: new Map(), acronymMap: new Map(), skeletonList: [] };

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

export function loadVocabMemory() {
  if (_vocabMemCache) return _vocabMemCache;
  ensureDataDir();
  try {
    if (fs.existsSync(VOCAB_MEMORY_FILE)) {
      const d = JSON.parse(fs.readFileSync(VOCAB_MEMORY_FILE, "utf8"));
      if (d && typeof d === "object") {
        // Purge any poisoned prior entries matching English stopwords
        const cleanTypos = {};
        for (const [k, v] of Object.entries(d.learnedTypos || {})) {
          if (!ENGLISH_STOPWORDS.has(k.toUpperCase())) cleanTypos[k] = v;
        }
        _vocabMemCache = {
          version: 2,
          learnedTypos: cleanTypos,
          stockFrequency: d.stockFrequency || {},
          recentUpdates: Array.isArray(d.recentUpdates) ? d.recentUpdates : [],
        };
        return _vocabMemCache;
      }
    }
  } catch {
    // fresh vocab memory
  }
  _vocabMemCache = { version: 2, learnedTypos: {}, stockFrequency: {}, recentUpdates: [] };
  return _vocabMemCache;
}

function saveVocabMemory(mem) {
  ensureDataDir();
  _vocabMemCache = mem;
  try {
    fs.writeFileSync(VOCAB_MEMORY_FILE, JSON.stringify(mem, null, 2), "utf8");
  } catch {
    // ignore write failure
  }
}

function editDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 3) return Math.abs(m - n) + 2;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

function consonantSkeleton(word = "") {
  const up = String(word).toUpperCase().replace(/[^A-Z]/g, "");
  if (!up) return "";
  return up[0] + up.slice(1).replace(/[AEIOU]/g, "").replace(/(.)\1+/g, "$1");
}

function isAlphabeticalStock(sym = "") {
  return Boolean(sym) && !/^\d/.test(sym) && /^[A-Z&-]+$/.test(sym) && sym.length >= 2 && sym.length <= 22;
}

function getDynamicLexicon(masterBySymbol = {}) {
  const keys = Object.keys(masterBySymbol || {});
  if (_lexiconCache.count === keys.length && _lexiconCache.stockList.length > 0) {
    return _lexiconCache;
  }

  const stockList = [];
  const stockSet = new Set();
  for (const [sym, item] of Object.entries(masterBySymbol || {})) {
    if (!isAlphabeticalStock(sym) || stockSet.has(sym)) continue;
    stockSet.add(sym);
    stockList.push({
      symbol: sym,
      name: String(item?.name || sym),
      instrumentKey: item?.instrumentKey || null,
      lotSize: item?.lotSize || 1,
      hasOptions: Boolean(item?.hasOptions),
      isIndex: Boolean(item?.isIndex),
      sector: item?.sector || "",
    });
  }

  stockList.sort(
    (a, b) =>
      Number(Boolean(b.isIndex)) - Number(Boolean(a.isIndex)) ||
      Number(Boolean(b.hasOptions)) - Number(Boolean(a.hasOptions)) ||
      a.symbol.localeCompare(b.symbol)
  );

  const nameWordMap = new Map();
  const acronymMap = new Map();
  const skeletonList = [];

  for (const item of stockList) {
    const cleanName = item.name.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").trim();
    const words = cleanName.split(/\s+/).filter(Boolean);
    const firstWord = words[0];
    if (firstWord && firstWord.length >= 4 && !ENGLISH_STOPWORDS.has(firstWord) && !nameWordMap.has(firstWord)) {
      if (item.isIndex || item.hasOptions || !nameWordMap.has(firstWord)) {
        nameWordMap.set(firstWord, item.symbol);
      }
    }

    const sigWords = words.filter((w) => !["OF", "THE", "AND", "FOR", "LIMITED", "LTD", "CO", "CORP"].includes(w));
    if (sigWords.length >= 2 && sigWords.length <= 5 && (item.hasOptions || item.isIndex)) {
      const acr = sigWords.map((w) => w[0]).join("");
      if (acr.length >= 3 && acr.length <= 5 && !ENGLISH_STOPWORDS.has(acr) && !acronymMap.has(acr)) {
        acronymMap.set(acr, item.symbol);
      }
      const acrFull = words.slice(0, 3).map((w) => w[0]).join("");
      if (acrFull.length >= 3 && !ENGLISH_STOPWORDS.has(acrFull) && !acronymMap.has(acrFull)) {
        acronymMap.set(acrFull, item.symbol);
      }
    }

    skeletonList.push({
      symbol: item.symbol,
      skeleton: consonantSkeleton(item.symbol),
      firstWordSkel: firstWord && firstWord.length >= 4 ? consonantSkeleton(firstWord) : "",
      priority: item.isIndex ? 3 : item.hasOptions ? 2 : 0,
      eligibleForFuzzy: Boolean(item.isIndex || item.hasOptions),
    });
  }

  _lexiconCache = { count: keys.length, stockList, stockSet, nameWordMap, acronymMap, skeletonList };
  return _lexiconCache;
}

export function buildCleanStockList(masterBySymbol = {}) {
  return getDynamicLexicon(masterBySymbol).stockList;
}

export function searchStockCatalog(query = "", masterBySymbol = {}, limit = 25) {
  const q = String(query || "").trim().toUpperCase();
  const list = buildCleanStockList(masterBySymbol);
  if (!q) return list.slice(0, limit);

  const exact = [];
  const starts = [];
  const contains = [];
  for (const item of list) {
    const nm = String(item.name || "").toUpperCase();
    if (item.symbol === q) exact.push(item);
    else if (item.symbol.startsWith(q) || nm.startsWith(q)) starts.push(item);
    else if (item.symbol.includes(q) || nm.includes(q)) contains.push(item);
  }
  return [...exact, ...starts, ...contains].slice(0, limit);
}

function matchBestStockTypo(rawUpper, lex) {
  if (rawUpper.length < 4 || ENGLISH_STOPWORDS.has(rawUpper)) return null;
  if (TRADING_KEYWORDS.includes(rawUpper.toLowerCase()) || KEYWORD_SHORTHANDS[rawUpper.toLowerCase()]) return null;

  const rawSkel = consonantSkeleton(rawUpper);
  const maxDist = rawUpper.length >= 7 ? 2 : 1;
  let best = null;

  // Fuzzy typos ONLY check F&O stocks + Indices (~225 liquid names) to avoid matching random English words to microcaps!
  for (let i = 0; i < lex.stockList.length; i++) {
    const sk = lex.skeletonList[i];
    if (!sk.eligibleForFuzzy) continue;
    const target = sk.symbol;
    if (Math.abs(target.length - rawUpper.length) > maxDist + 1) continue;

    const d = editDistance(rawUpper, target);
    const sameSkel = rawSkel.length >= 3 && (sk.skeleton === rawSkel || sk.firstWordSkel === rawSkel);
    if (d <= maxDist || (sameSkel && d <= maxDist + 1)) {
      const score = sk.priority + (sameSkel ? 2.2 : 0) - d * 1.5 + (target[0] === rawUpper[0] ? 0.5 : 0);
      if (!best || score > best.score) {
        best = { symbol: target, score, dist: d, source: sameSkel ? "PHONETIC_SKELETON" : "FUZZY_SYMBOL" };
      }
    }
  }
  if (best) return best;

  for (const [firstWord, sym] of lex.nameWordMap.entries()) {
    if (firstWord.length < 5 || Math.abs(firstWord.length - rawUpper.length) > 1) continue;
    if (!lex.stockSet.has(sym)) continue;
    const d = editDistance(rawUpper, firstWord);
    if (d <= 1) return { symbol: sym, score: 1, dist: d, source: "FUZZY_COMPANY" };
  }
  return null;
}

function matchBestKeywordTypo(rawLower) {
  if (KEYWORD_SHORTHANDS[rawLower]) return KEYWORD_SHORTHANDS[rawLower];
  if (rawLower.length < 4 || TRADING_KEYWORDS.includes(rawLower)) return null;
  const maxDist = rawLower.length >= 6 ? 2 : 1;
  let best = null;
  for (const kw of TRADING_KEYWORDS) {
    if (Math.abs(kw.length - rawLower.length) > maxDist) continue;
    const d = editDistance(rawLower, kw);
    if (d <= maxDist && (!best || d < best.dist)) best = { kw, dist: d };
  }
  return best?.kw || null;
}

function extractBudgetOptionsFromText(correctedLower = "") {
  // Detect screener intent: e.g. "lot under 1500 rs", "option below ₹2000", "under 1.5k", "cheap stock option"
  const m =
    correctedLower.match(/(?:under|below|within|less\s*than|<|<=|max|around|upto)\s*(?:rs\.?|inr|₹)?\s*(\d+(?:\.\d+)?)\s*(k)?/i) ||
    correctedLower.match(/(?:rs\.?|inr|₹)\s*(\d+(?:\.\d+)?)\s*(k)?/i) ||
    correctedLower.match(/(\d{3,5})\s*(?:rs\.?|rupees|inr)\b/i);

  const hasBudgetWords = /\b(under|below|within|cheap|affordable|budget|low\s*cost|one\s*lot|1\s*lot|lot\s*comes)\b/.test(correctedLower);
  const asksOption = /\b(option|options|ce|pe|call|put|strike|premium)\b/.test(correctedLower);
  if (!m && !(hasBudgetWords && asksOption)) return null;

  let maxBudgetRs = 3000;
  if (m) {
    let val = Number(m[1]);
    if (m[2] && m[2].toLowerCase() === "k") val *= 1000;
    if (val >= 100 && val <= 500000) maxBudgetRs = Math.round(val);
  }
  const hasPe = /\b(pe|put)\b/.test(correctedLower);
  const hasCe = /\b(ce|call)\b/.test(correctedLower);
  const side = hasPe && !hasCe ? "PE" : hasCe && !hasPe ? "CE" : "BOTH";
  const stockOnly = /\bstock\b/.test(correctedLower) && !/\bindex\b/.test(correctedLower);

  return { maxBudgetRs, side, stockOnly };
}

function extractStrikeHintFromText(text = "") {
  const m = String(text || "").match(/\b(\d{2,5}(?:\.\d+)?)\s*(ce|pe|call|put)\b/i);
  if (!m) return null;
  const strike = Number(m[1]);
  const side = /^c/i.test(m[2]) ? "CE" : "PE";
  return strike > 10 && strike < 200000 ? { strike, side } : null;
}

function classifyExactNeed(correctedLower = "", intentType = "GENERAL_MARKET_QA", budgetParams = null) {
  if (budgetParams) return "OPTION_BUDGET_SCREENER";
  if (/\b(gap\s*up|gap\s*down|gap\s*outlook|tomorrow\s+gap|btst|stbt)\b/.test(correctedLower)) return "GAP_OUTLOOK";
  if (/\b(live\s+signal|our\s+bot|scanner|active\s+trade|pending\s+plan|playbook|human\s*brain|trap\s+shield)\b/.test(correctedLower)) return "BOT_LIVE_BRAIN";
  if (/\b(explain|what is|define|how does|meaning of|in simple)\b/.test(correctedLower)) return "CONCEPT_EXPLAIN";
  if (intentType === "MULTI_STOCK_COMPARE") return "COMPARE_STOCKS";
  if (/\b(why|reason|news|headline|fell|falling|jumped|rallying)\b/.test(correctedLower)) return "WHY_MOVE_NEWS";
  if (/\b(support|resistance|levels|vwap|ema|rsi|target|sl)\b/.test(correctedLower) && !/\b(pe|ce|put|call)\b/.test(correctedLower)) {
    return "LEVELS_SR";
  }
  if (/\b(pe|put)\b/.test(correctedLower) && /\b(tomorrow|overnight|next day)\b/.test(correctedLower)) return "OPTION_PE_NEXT_DAY";
  if (/\b(ce|call)\b/.test(correctedLower) && /\b(tomorrow|overnight|next day)\b/.test(correctedLower)) return "OPTION_CE_NEXT_DAY";
  if (/\b(pe|ce|put|call|option|strike)\b/.test(correctedLower)) return "OPTION_TRADE_SETUP";
  if (intentType === "GENERAL_MARKET_QA") return "GENERAL_QA";
  return "FULL_STOCK_OUTLOOK";
}

export function understandUserQuery({ question = "", masterBySymbol = {}, conversationHistory = [] } = {}) {
  const raw = String(question || "").trim();
  const mem = loadVocabMemory();
  const lex = getDynamicLexicon(masterBySymbol);

  const urls = raw.match(/https?:\/\/[^\s"'<>]+/gi) || [];
  let textOnly = raw;
  for (const u of urls) textOnly = textOnly.replace(u, " ");
  // Strip parenthetical exchange/index labels like "(BSE 500 AUTO)" or "(NSE)" so "BSE" isn't falsely treated as BSE Ltd equity
  textOnly = textOnly.replace(/\(\s*(?:BSE|NSE)(?:\s+[A-Z0-9_-]+){0,3}\s*\)/gi, " ");
  // Also protect index descriptor phrases like "BSE 500", "NSE 500", "BSE 100"
  textOnly = textOnly.replace(/\b(?:BSE|NSE)\s+(?:500|200|100|50|MIDCAP|SMALLCAP|AUTO|IT|BANK|FMCG|METAL|PHARMA)\b/gi, (m) => m.replace(/\s+/g, "_").replace(/^(BSE|NSE)_/i, ""));

  const rawTokens = textOnly.split(/\s+/).filter(Boolean);
  const correctedTokens = [];
  const corrections = [];
  const detectedSymbols = [];
  const unresolvedNouns = [];

  const addSymbol = (sym) => {
    if (sym && !detectedSymbols.includes(sym)) detectedSymbols.push(sym);
  };

  for (let i = 0; i < rawTokens.length; i++) {
    const orig = rawTokens[i];
    const clean = orig.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9&.-]+$/g, "");
    const lower = clean.toLowerCase();
    const upper = clean.toUpperCase().replace(/\.NS$|\.BO$/, "");

    if (!clean) {
      correctedTokens.push(orig);
      continue;
    }

    if (/^\d+(?:\.\d+)?k?$/i.test(clean)) {
      correctedTokens.push(orig);
      continue;
    }

    // 0a. Explicit stock/index typo aliases (always register into detectedSymbols!)
    if (STOCK_ALIASES[lower]) {
      const sym = STOCK_ALIASES[lower];
      addSymbol(sym);
      correctedTokens.push(sym);
      if (sym.toLowerCase() !== lower) corrections.push({ from: clean, to: sym, kind: "STOCK", learned: false });
      continue;
    }

    // 0b. Check trading keyword shorthands / stopwords BEFORE any stock lookup so words like "index" or "weel" never map to random stocks!
    if (KEYWORD_SHORTHANDS[lower]) {
      const kw = KEYWORD_SHORTHANDS[lower];
      correctedTokens.push(kw);
      if (kw !== lower) corrections.push({ from: clean, to: kw, kind: "KEYWORD", learned: false });
      continue;
    }
    if (ENGLISH_STOPWORDS.has(upper) || TRADING_KEYWORDS.includes(lower)) {
      correctedTokens.push(orig);
      continue;
    }

    // 1. Dynamic multi-word match ("tata motors", "bank nifty", "hdfc bank")
    if (i + 1 < rawTokens.length) {
      const nextClean = rawTokens[i + 1].replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9&.-]+$/g, "");
      const joinedUpper = (upper + nextClean.toUpperCase()).replace(/[^A-Z0-9]/g, "");
      if (lex.stockSet.has(joinedUpper)) {
        addSymbol(joinedUpper);
        correctedTokens.push(joinedUpper);
        corrections.push({ from: `${clean} ${nextClean}`, to: joinedUpper, kind: "STOCK", learned: false });
        i += 1;
        continue;
      }
    }

    // 2. User's persisted learned vocabulary
    const learned = mem.learnedTypos[lower];
    if (learned?.canonical) {
      if (learned.kind === "STOCK") addSymbol(learned.canonical);
      correctedTokens.push(learned.canonical);
      if (learned.canonical.toLowerCase() !== lower) {
        corrections.push({ from: clean, to: learned.canonical, kind: learned.kind, learned: true });
      }
      continue;
    }

    // 3. Exact Symbol in dynamic Upstox master (protect non-F&O lowercase English words like "deep", "idea")
    if (lex.stockSet.has(upper) && upper.length >= 2) {
      const meta = masterBySymbol?.[upper];
      const isLiquidOrExplicit = Boolean(meta?.isIndex || meta?.hasOptions || clean === upper);
      if (isLiquidOrExplicit) {
        addSymbol(upper);
        correctedTokens.push(orig);
        continue;
      }
    }

    // 4. Dynamically computed Acronym (e.g. SBI -> SBIN, RIL -> RELIANCE)
    if (lex.acronymMap.has(upper)) {
      const sym = lex.acronymMap.get(upper);
      addSymbol(sym);
      correctedTokens.push(sym);
      corrections.push({ from: clean, to: sym, kind: "STOCK", learned: false });
      continue;
    }

    // 5. Exact company primary name word
    if (lex.nameWordMap.has(upper)) {
      const sym = lex.nameWordMap.get(upper);
      addSymbol(sym);
      correctedTokens.push(`${clean} (${sym})`);
      corrections.push({ from: clean, to: sym, kind: "STOCK", learned: false });
      continue;
    }

    // 6. Fuzzy trading keyword fix BEFORE stock fuzzy matching
    const fixedKw = matchBestKeywordTypo(lower);
    if (fixedKw && fixedKw !== lower) {
      correctedTokens.push(fixedKw);
      corrections.push({ from: clean, to: fixedKw, kind: "KEYWORD", learned: false });
      continue;
    }

    // 7. Phonetic Skeleton + Fuzzy Typo across F&O Stocks + Indices
    const fuzzyStock = matchBestStockTypo(upper, lex);
    if (fuzzyStock) {
      addSymbol(fuzzyStock.symbol);
      correctedTokens.push(fuzzyStock.symbol);
      corrections.push({ from: clean, to: fuzzyStock.symbol, kind: "STOCK", learned: false });
      continue;
    }

    if (clean.length >= 3) unresolvedNouns.push(clean);
    correctedTokens.push(orig);
  }

  const correctedQuestion = [...correctedTokens, ...urls].join(" ").trim();
  const lowerNorm = correctedQuestion.toLowerCase();
  const budgetParams = !detectedSymbols.length ? extractBudgetOptionsFromText(lowerNorm) : null;
  const strikeHint = extractStrikeHintFromText(lowerNorm);

  const prevTurn = Array.isArray(conversationHistory) && conversationHistory.length ? conversationHistory[0] : null;
  const hasPronounFollowUp =
    !budgetParams &&
    (/\b(it|its|that|this stock|same|above|previous|follow up|followup)\b/.test(lowerNorm) ||
      (!unresolvedNouns.length && /\b(sl|target|levels|option chain|straddle|theta|greeks|iv|news|should i|hold|exit)\b/.test(lowerNorm) && !detectedSymbols.length));
  const wantsCompareWithPrev =
    detectedSymbols.length === 1 &&
    /\b(compare|vs|versus|between|better than|or)\b/.test(lowerNorm) &&
    prevTurn?.symbol &&
    prevTurn.symbol !== detectedSymbols[0];

  let isFollowUp = false;
  if (!detectedSymbols.length && hasPronounFollowUp && prevTurn?.symbol) {
    detectedSymbols.push(prevTurn.symbol);
    isFollowUp = true;
  } else if (wantsCompareWithPrev) {
    detectedSymbols.unshift(prevTurn.symbol);
    isFollowUp = true;
  }

  const wantsCompare = detectedSymbols.length >= 2 || /\b(compare|vs|versus|between|better)\b/.test(lowerNorm);
  const hasOptionOrTradeTerms = /\b(pe|ce|put|call|option|tomorrow|buy|sell|short|long|chart|oi|pcr|target|sl|support|resistance|levels)\b/.test(lowerNorm);

  let intentType = "GENERAL_MARKET_QA";
  if (budgetParams) intentType = "OPTION_BUDGET_SCREENER";
  else if (wantsCompare && detectedSymbols.length >= 2) intentType = "MULTI_STOCK_COMPARE";
  else if (detectedSymbols.length === 1 && (hasOptionOrTradeTerms || !/\b(explain|what is|define|how does)\b/.test(lowerNorm))) {
    intentType = "SINGLE_STOCK_OPTION";
  } else if (detectedSymbols.length === 1) {
    intentType = "SINGLE_STOCK_QA";
  }

  const exactNeed = classifyExactNeed(lowerNorm, intentType, budgetParams);

  return {
    rawQuestion: raw,
    correctedQuestion,
    corrections,
    detectedSymbols: detectedSymbols.slice(0, 3),
    primarySymbol: detectedSymbols[0] || null,
    unresolvedNouns: unresolvedNouns.slice(0, 3),
    budgetParams,
    strikeHint,
    intentType,
    exactNeed,
    isFollowUp,
    totalKnownStocks: lex.stockList.length,
    learnedVocabCount: Object.keys(mem.learnedTypos).length,
  };
}

export function recordLearnedQueryInsights({ corrections = [], symbols = [] } = {}) {
  const mem = loadVocabMemory();
  let dirty = false;
  const now = new Date().toLocaleTimeString("en-IN");

  for (const c of corrections) {
    const key = String(c.from || "").trim().toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
    const target = String(c.to || "").trim().replace(/^[^A-Za-z0-9&-]+|[^A-Za-z0-9&-]+$/g, "");
    if (!key || !target || key === target.toLowerCase() || key.length < 2 || ENGLISH_STOPWORDS.has(key.toUpperCase())) continue;
    const prev = mem.learnedTypos[key];
    mem.learnedTypos[key] = {
      canonical: target,
      kind: c.kind || "KEYWORD",
      hits: (prev?.hits || 0) + 1,
      lastSeen: now,
    };
    if (!prev) {
      mem.recentUpdates = [{ from: key, to: target, kind: c.kind || "KEYWORD", at: now }, ...mem.recentUpdates].slice(0, 25);
    }
    dirty = true;
  }

  for (const sym of symbols) {
    if (!sym) continue;
    mem.stockFrequency[sym] = (mem.stockFrequency[sym] || 0) + 1;
    dirty = true;
  }

  if (dirty) saveVocabMemory(mem);
  return mem;
}
