/**
 * Deep Multi-Tool Agentic AI Market Assistant (bot_engine.js)
 *
 * Works like ChatGPT / Perplexity / Antigravity specialized for Indian Equities & F&O:
 *   1. AI Planner: LLM + NLP lexicon fixes heavy typos/Hinglish/slang, handles multi-turn memory,
 *      decomposes complex questions, and selects exact tools + 2 targeted internet search queries.
 *   2. Parallel All-Source Tool Execution:
 *        - Upstox Live (Spot, Order Book Buyer%, Option Chain OI, Greeks, Futures Flow)
 *        - Yahoo Finance (5m/15m/1D charts + Relative Strength vs NIFTY)
 *        - Screener.in (Market Cap, P/E, ROE, ROCE, 52W H/L, Book Value, Pros & Cons)
 *        - Official NSE India Filings (results, orders, dividends, board announcements)
 *        - Multi-Source Market News (Moneycontrol, Economic Times, Livemint, Business Standard, Google News, Yahoo News, Watchlist URLs)
 *        - Parallel Multi-Query FreeLLM Web Search (/v1/search)
 *        - FII/DII Cash + Participant OI + 15 Global Macro Cues + Crude Oil + GIFT Nifty
 *        - Live F&O Budget Option Screener (all ~218 NSE F&O stocks)
 *        - Our Live Trading Brain (Playbook v89+, Blind 2Y Holdout, Gap Predictor, Trap Shield, Timing Edge)
 *   3. Cross-Checked Markdown Synthesis: Writes a grounded, citation-backed answer addressing EVERY part
 *      of the user's question (including contradictions), plus `sourcesUsed[]`, `dataQualityScore`, & follow-ups.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chatJsonWithFreeLLM, chatWithFreeLLM, getAiRouterStatus, sanitizeLlmText } from "../ai_router.js";
import { extractAndSaveMemoriesFromMessage, retrieveRelevantMemories } from "../agent_platform/memory_engine.js";
import { sanitizeUntrustedContent } from "../agent_platform/policy_engine.js";
import { loadStrategyConfig } from "../strategy.js";
import {
  toolCompareStocks,
  toolGetBotLiveBrain,
  toolGetFullMacroAndFutures,
  toolGetFundamentalsAndFilings,
  toolGetStockSnapshot,
  toolScanBudgetOptions,
  toolSearchLiveWebAndNews,
} from "./agent_tools.js";
import { getNseMasterLookup, searchYahooIndianEquityFallback } from "./data_collector.js";
import {
  buildCleanStockList,
  loadVocabMemory,
  recordLearnedQueryInsights,
  searchStockCatalog,
  understandUserQuery,
} from "./nlp_learner.js";
import { analyzeStockAndOptionSetup } from "./quant_analyzer.js";
import { loadCustomSources } from "./web_scanner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "..", "data");
const HISTORY_FILE = path.join(DATA_DIR, "ai_stock_bot_history.json");

export const aiBotState = {
  isBusy: false,
  phase: "IDLE",
  targetSymbol: null,
  startedAt: null,
  lastRunAt: null,
  liveSteps: [],
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

export function loadBotHistory() {
  ensureDataDir();
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore corrupt history
  }
  return [];
}

function saveBotHistory(list) {
  ensureDataDir();
  try {
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(list.slice(0, 40), null, 2), "utf8");
  } catch {
    // ignore write error
  }
}

export function clearBotHistory() {
  saveBotHistory([]);
  return [];
}

function pushStep(steps, tool, label, summary = "", status = "DONE", ms = 0) {
  const step = { tool, label, summary, status, ms, at: new Date().toLocaleTimeString("en-IN", { hour12: false }) };
  steps.push(step);
  aiBotState.liveSteps = [...steps];
  aiBotState.phase = label;
}

async function planQueryWithAgent({ rawQuestion, nlp, history, routerStatus }) {
  if (!routerStatus?.ok) return null;
  const recentTurns = history.slice(0, 5).map((h) => ({
    q: String(h.question || "").slice(0, 120),
    sym: h.symbol || null,
    intent: h.nlp?.exactNeed || h.nlp?.intentType || null,
    v: String(h.aiAnalysis?.headlineVerdict || "").slice(0, 70),
  }));

  const res = await chatJsonWithFreeLLM({
    purpose: "ai-bot-planner",
    maxTokens: 260,
    temperature: 0.1,
    bypassCooldown: true,
    systemPrompt: [
      "You are the Deep Research Planner for an Indian Stock Market & F&O AI Agent.",
      "Silently fix ALL spelling mistakes, slang, and Hinglish ('relince'->'RELIANCE', 'kal'->'tomorrow', 'pue'->'PE', 'btr'->'better', 'fundmntl'->'fundamentals', 'nfty'->'NIFTY', 'deep anlyse' means 'deeply analyze', NOT stock DEEP).",
      "Resolve follow-up pronouns ('its PE?', 'compare with INFY') using recentTurns.",
      "Available tools: stock_snapshot, fundamentals_filings, macro_futures, compare_stocks, budget_options, live_news_web, bot_live_brain, concept_only.",
      "Return ONLY valid JSON with exact keys: correctedQuery (string), symbols (0-3 uppercase NSE symbols), strike (number or null), side ('CE'|'PE'|'BOTH'|null), maxBudgetRs (number or null), tools (array), searchQueries (array of 0-2 sharp web search queries), intent ('STOCK_ANALYSIS'|'FUNDAMENTALS_INVEST'|'COMPARE'|'BUDGET_SCAN'|'GAP_OUTLOOK'|'BOT_STATUS'|'MACRO_NEWS'|'CONCEPT_EXPLAIN').",
    ].join("\n"),
    userPrompt: JSON.stringify({
      userMessage: rawQuestion,
      nlpHint: {
        corrected: nlp.correctedQuestion,
        symbols: nlp.detectedSymbols,
        strikeHint: nlp.strikeHint,
        budgetParams: nlp.budgetParams,
        exactNeed: nlp.exactNeed,
      },
      recentTurns,
    }),
  }).catch(() => null);

  if (!res?.ok || !res.data) return null;
  const d = res.data;
  const validTools = new Set([
    "stock_snapshot",
    "fundamentals_filings",
    "macro_futures",
    "compare_stocks",
    "budget_options",
    "live_news_web",
    "bot_live_brain",
    "concept_only",
  ]);
  const tools = Array.isArray(d.tools) ? d.tools.filter((t) => validTools.has(t)) : [];
  const rawSyms = Array.isArray(d.symbols)
    ? d.symbols.map((s) => String(s || "").trim().toUpperCase().replace(/\.NS$|\.BO$/, "")).filter((s) => /^[A-Z0-9&-]{2,20}$/.test(s))
    : [];
  const bannedFalse = new Set(["DEEP", "BSE", "NSE", "CE", "PE", "CALL", "PUT", "OI", "PCR", "VWAP", "RSI", "EMA", "SL", "TP", "RS", "INR", "FNO", "NIFTY50", "THETA", "DECAY", "ROE", "ROCE", "EPS", "RBI", "FED", "IPO", "ETF", "GDP", "CPI"]);
  const cleanSyms = rawSyms.filter((s) => !bannedFalse.has(s)).slice(0, 3);
  const searchQueries = Array.isArray(d.searchQueries)
    ? d.searchQueries.map((q) => sanitizeLlmText(q, "")).filter((q) => q.length >= 6).slice(0, 2)
    : [];
  return {
    usedLlmPlanner: true,
    model: res.model,
    correctedQuery: sanitizeLlmText(d.correctedQuery, nlp.correctedQuestion),
    symbols: cleanSyms,
    strike: Number.isFinite(Number(d.strike)) && Number(d.strike) > 10 ? Number(d.strike) : (nlp.strikeHint?.strike ?? null),
    side: ["CE", "PE", "BOTH"].includes(String(d.side || "").toUpperCase()) ? String(d.side).toUpperCase() : (nlp.strikeHint?.side || nlp.budgetParams?.side || null),
    maxBudgetRs: Number.isFinite(Number(d.maxBudgetRs)) && Number(d.maxBudgetRs) >= 100 ? Math.round(Number(d.maxBudgetRs)) : (nlp.budgetParams?.maxBudgetRs ?? null),
    tools,
    searchQueries,
    intent: sanitizeLlmText(d.intent, nlp.exactNeed || "STOCK_ANALYSIS"),
  };
}

function buildFallbackMarkdown({ nlp, researchData, quant, webData, comparisons, budgetScan, botBrain, requestedContract, fundamentalsData }) {
  if (budgetScan) {
    const top = budgetScan.topPicks || [];
    if (!top.length) {
      return `Scanned **${budgetScan.scannedFnoStocks}** NSE F&O stocks (**${budgetScan.chainsFetched}** live option chains). Zero liquid contracts fit **<= ₹${budgetScan.maxBudgetRs}/lot** right now.${budgetScan.cheapestSeen ? ` Cheapest seen: **${budgetScan.cheapestSeen.symbol} ${budgetScan.cheapestSeen.strike} ${budgetScan.cheapestSeen.side}** @ ₹${budgetScan.cheapestSeen.ltp} (1 Lot = ₹${budgetScan.cheapestSeen.lotCost}).` : ""}`;
    }
    return [
      `Scanned **${budgetScan.scannedFnoStocks}** F&O stocks (**${budgetScan.qualifyingCount}** qualifying <= ₹${budgetScan.maxBudgetRs}):`,
      ...top.slice(0, 5).map((p) => `- **#${p.rank} ${p.symbol} ${p.strike} ${p.side}** (${p.expiry}) @ ₹${p.ltp} × ${p.lotSize} qty = **₹${p.lotCost}/lot** | Δ ${p.delta} · SL ₹${p.sl} · T1 ₹${p.tp1}`),
    ].join("\n");
  }
  if (comparisons?.length >= 2) {
    const sorted = [...comparisons].sort((a, b) => b.netScore - a.netScore);
    return [
      `**Side-by-Side Comparison** (${sorted.map((c) => c.symbol).join(" vs ")}):`,
      ...sorted.map((c) => `- **${c.symbol}** ₹${c.spotPrice} (${c.dayChgPct >= 0 ? "+" : ""}${c.dayChgPct}%): **${c.directionVerdict}** (Score ${c.netScore}, Up ${c.nextDayUpProbPct}% / Dn ${c.nextDayDownProbPct}%, Buyers ${c.buyerPct}%, PCR ${c.pcr ?? "--"})`),
    ].join("\n");
  }
  if (botBrain && (nlp.exactNeed === "GAP_OUTLOOK" || nlp.exactNeed === "BOT_LIVE_BRAIN")) {
    const g = botBrain.gapOutlook;
    const h = botBrain.playbook?.holdout2Y;
    const lines = [];
    if (g?.nifty) lines.push(`- **Gap Outlook (${g.basedOnDate} → ${g.targetSession}):** NIFTY **${g.nifty.direction}** (${g.nifty.probabilityPct}%, est ${g.nifty.estGapPts >= 0 ? "+" : ""}${g.nifty.estGapPts}p)`);
    if (h) lines.push(`- **Playbook v${botBrain.playbook.version} (Blind 2Y Holdout):** ${h.trades}T · ${h.winRate}% WR · PF ${h.pf} · **+₹${h.netPnl}** (${h.roiPct}% ROI)`);
    if (botBrain.behaviorMemory?.trapShieldAccuracyPct != null) lines.push(`- **Trap Shield:** **${botBrain.behaviorMemory.trapShieldAccuracyPct}%** (${botBrain.behaviorMemory.trapsBlockedCorrectly} saved / ${botBrain.behaviorMemory.trapsBlockedMissedWinner} missed)`);
    return lines.join("\n") || "Live trading brain loaded.";
  }
  const inst = researchData.instrument;
  const f = fundamentalsData?.fundamentals;
  return [
    `**${inst.symbol} — ₹${inst.spotPrice} (${inst.dayChgPct >= 0 ? "+" : ""}${inst.dayChgPct}%)** | **${quant.tradeVerdict}**`,
    `- **Odds:** Down **${quant.nextDayDownProbPct}%** / Up **${quant.nextDayUpProbPct}%** (Score **${quant.netScore}**, ${quant.confidence})`,
    f ? `- **Fundamentals [Screener.in]:** MCap ${f.marketCap || "--"} · P/E ${f.pe || "--"} · ROE ${f.roe || "--"} · ROCE ${f.roce || "--"} · 52W ${f.highLow52W || "--"}` : "",
    requestedContract
      ? `- **Requested ${requestedContract.matchedStrike} ${requestedContract.side} (${requestedContract.expiry}):** LTP ₹${requestedContract.ltp} · Δ ${requestedContract.delta} · Θ ${requestedContract.theta} · IV ${requestedContract.iv}%`
      : quant.recommendedOption
        ? `- **Best Contract:** ${inst.symbol} ${quant.recommendedOption.strike} ${quant.recommendedOption.side} @ ₹${quant.recommendedOption.ltp} (SL ₹${quant.recommendedOption.sl} / T1 ₹${quant.recommendedOption.tp1})`
        : "",
    webData?.headlines?.[0] ? `- **Top Headline:** ${webData.headlines[0].title}` : "",
  ].filter(Boolean).join("\n");
}

function buildFallbackFollowUps({ sym, intent, budgetScan, comparisons }) {
  if (budgetScan?.topPicks?.[0]) {
    const p = budgetScan.topPicks[0];
    return [`Deep analyze ${p.symbol} ${p.strike} ${p.side} for tomorrow`, `Check fundamentals & filings for ${p.symbol}`, `What is tomorrow's NIFTY gap outlook?`];
  }
  if (comparisons?.length >= 2) {
    return [`Compare fundamentals & P/E of ${comparisons[0].symbol} vs ${comparisons[1].symbol}`, `Exact option setup for ${comparisons[0].symbol}`, `Which F&O stock option comes under ₹2,000 today?`];
  }
  if (intent === "GAP_OUTLOOK" || intent === "BOT_LIVE_BRAIN") {
    return [`Show FII/DII Participant OI, Futures & Crude impact`, `Give me a stock option under ₹1,500`, `What are the top latest market headlines?`];
  }
  return [`Check ${sym} fundamentals, P/E, ROE & NSE filings`, `Exact ${sym} support, resistance & OI walls`, `Give me a stock option under ₹1,500 for tomorrow`];
}

function collectSourcesUsed({ researchData, fundamentalsData, macroFutures, webData, botBrain, budgetScan, comparisons }) {
  const s = new Set();
  if (researchData?.instrument?.spotPrice > 0) {
    s.add(researchData.orderFlow?.source === "YAHOO_INTRADAY" ? "Yahoo Live" : "Upstox Live");
  }
  if (researchData?.timeframes?.d1?.available) s.add("Yahoo 5m/15m/1D");
  if (researchData?.optionChain?.rows?.length) s.add("Upstox Option Chain");
  if (comparisons?.length >= 2) s.add("Multi-Stock Compare");
  if (budgetScan?.scannedFnoStocks > 0) s.add(`F&O Screener (${budgetScan.scannedFnoStocks})`);
  if (fundamentalsData?.fundamentals) s.add("Screener.in");
  if (fundamentalsData?.filings?.length) s.add("NSE Official Filings");
  if (macroFutures?.futuresFlow) s.add("Upstox Futures Flow");
  if (macroFutures?.participantOi) s.add("FII/DII Participant OI");
  if (macroFutures?.globalCues?.length) s.add(`Global Cues (${macroFutures.globalCues.length})`);
  if (macroFutures?.giftNifty) s.add("GIFT Nifty");
  for (const rs of webData?.rssSourcesOk || []) s.add(rs);
  if (webData?.webSearchOk) s.add("Live Web Search");
  if (webData?.headlines?.some((h) => /moneycontrol/i.test(h.source || ""))) s.add("Moneycontrol");
  if (botBrain) s.add(`Trading Brain v${botBrain.playbook?.version || ""}`);
  if (botBrain?.growwConnected) s.add("Groww API");
  return [...s];
}

/**
 * Full conversational ChatGPT/Perplexity/Antigravity-style AI Market Agent orchestrator.
 */
export async function runAiStockBotQuery({ question, extraUrls = [], model = null, macro = {}, token = "", liveContext = {} } = {}) {
  const cleanQ = String(question || "").trim();
  if (!cleanQ) throw new Error("Question cannot be empty");

  const history = loadBotHistory();
  const agentSteps = [];
  aiBotState.isBusy = true;
  aiBotState.liveSteps = [];
  aiBotState.phase = "UNDERSTANDING QUESTION & TYPOS";
  aiBotState.startedAt = new Date().toLocaleTimeString("en-IN");

  try {
    const t0 = Date.now();
    const [masterBySymbol, routerStatus] = await Promise.all([
      getNseMasterLookup(),
      getAiRouterStatus().catch(() => ({ ok: false })),
    ]);
    const nlp = understandUserQuery({ question: cleanQ, masterBySymbol, conversationHistory: history });

    // Step 1: AI Planner
    const plan = await planQueryWithAgent({ rawQuestion: cleanQ, nlp, history, routerStatus });
    const chosenIntent = plan?.intent || nlp.exactNeed || "STOCK_ANALYSIS";

    const candidateSyms = [];
    if (plan?.symbols?.length) {
      for (const s of plan.symbols) {
        if (masterBySymbol[s]) candidateSyms.push(s);
        else {
          const yHit = await searchYahooIndianEquityFallback(s);
          if (yHit?.symbol) candidateSyms.push(yHit.symbol);
          else if (/^TATAMOTOR/i.test(s) && masterBySymbol["TMPV"]) candidateSyms.push("TMPV");
        }
      }
    }
    if (!candidateSyms.length && nlp.detectedSymbols.length) {
      for (const s of nlp.detectedSymbols) {
        if (masterBySymbol[s]) candidateSyms.push(s);
        else if (/^TATAMOTOR/i.test(s) && masterBySymbol["TMPV"]) candidateSyms.push("TMPV");
      }
    }
    if (!candidateSyms.length && nlp.unresolvedNouns?.length && !["CONCEPT_EXPLAIN", "GAP_OUTLOOK", "BOT_LIVE_BRAIN", "BUDGET_SCAN", "MACRO_NEWS"].includes(chosenIntent)) {
      for (const noun of nlp.unresolvedNouns) {
        const yHit = await searchYahooIndianEquityFallback(noun);
        if (yHit?.symbol) {
          candidateSyms.push(yHit.symbol);
          nlp.corrections.push({ from: noun, to: yHit.symbol, kind: "STOCK", learned: true });
          break;
        }
      }
    }

    const effectiveSymbols = chosenIntent === "CONCEPT_EXPLAIN" ? [] : [...new Set(candidateSyms)].slice(0, 3);
    const effectiveStrikeHint = plan?.strike && plan?.side && ["CE", "PE"].includes(plan.side)
      ? { strike: plan.strike, side: plan.side }
      : nlp.strikeHint;
    const effectiveBudget = !effectiveStrikeHint && plan?.maxBudgetRs
      ? { maxBudgetRs: plan.maxBudgetRs, side: plan.side || "BOTH", stockOnly: !effectiveSymbols.length }
      : (!effectiveStrikeHint ? nlp.budgetParams : null);

    nlp.correctedQuestion = plan?.correctedQuery || nlp.correctedQuestion;
    nlp.detectedSymbols = effectiveSymbols;
    nlp.primarySymbol = effectiveSymbols[0] || null;
    nlp.exactNeed = chosenIntent;
    if (effectiveBudget) nlp.intentType = "OPTION_BUDGET_SCREENER";
    else if (effectiveSymbols.length >= 2) nlp.intentType = "MULTI_STOCK_COMPARE";
    else if (["CONCEPT_EXPLAIN", "GAP_OUTLOOK", "BOT_LIVE_BRAIN", "MACRO_NEWS"].includes(chosenIntent)) {
      nlp.intentType = "GENERAL_MARKET_QA";
    } else if (effectiveSymbols.length === 1) nlp.intentType = "SINGLE_STOCK_OPTION";

    recordLearnedQueryInsights({ corrections: nlp.corrections, symbols: effectiveSymbols });
    pushStep(
      agentSteps,
      "planner",
      `Understood: ${chosenIntent}`,
      `"${nlp.correctedQuestion.slice(0, 80)}"${effectiveSymbols.length ? ` · ${effectiveSymbols.join(", ")}` : ""}${plan?.usedLlmPlanner ? ` (${plan.model})` : ""}`,
      "DONE",
      Date.now() - t0
    );

    const isConcept = chosenIntent === "CONCEPT_EXPLAIN";
    const toolSet = new Set(plan?.tools || []);
    if (!isConcept) {
      // Deep-research defaults: always fuse full relevant live APIs!
      toolSet.add("macro_futures");
      toolSet.add("live_news_web");
      if (effectiveBudget) toolSet.add("budget_options");
      else if (effectiveSymbols.length >= 2) toolSet.add("compare_stocks");
      else toolSet.add("stock_snapshot");
      if (chosenIntent === "GAP_OUTLOOK" || chosenIntent === "BOT_LIVE_BRAIN" || /\b(bot|playbook|signal|gap|trap)\b/i.test(nlp.correctedQuestion)) {
        toolSet.add("bot_live_brain");
      }
      if (effectiveSymbols.some((s) => !/^(NIFTY|BANKNIFTY|SENSEX|FINNIFTY|MIDCPNIFTY|BANKEX)$/i.test(s))) {
        toolSet.add("fundamentals_filings");
      }
    }

    const defaultBenchSym = loadStrategyConfig().pairs?.[0]?.symbol || "NIFTY";
    const primarySym = effectiveSymbols[0] || defaultBenchSym;
    aiBotState.targetSymbol = effectiveSymbols.join(", ") || (effectiveBudget ? `BUDGET<=${effectiveBudget.maxBudgetRs}` : "MARKET");

    let researchData = null;
    let quant = null;
    let requestedContract = null;
    let comparisons = [];
    let budgetScan = null;
    let botBrain = null;
    let fundamentalsData = null;
    let macroFutures = null;
    let webData = { headlines: [], websitesScanned: [], rssSourcesOk: [], webSearchAnswers: [] };

    // Step 2: Execute ALL selected live tools in parallel
    const jobs = [];

    if (toolSet.has("budget_options") && effectiveBudget) {
      jobs.push((async () => {
        const ts = Date.now();
        aiBotState.phase = `Scanning ~218 NSE F&O stocks <= ₹${effectiveBudget.maxBudgetRs}/lot...`;
        budgetScan = await toolScanBudgetOptions({ ...effectiveBudget, token });
        pushStep(agentSteps, "budget_options", `F&O Budget Screener`, `${budgetScan.scannedFnoStocks} scanned · ${budgetScan.qualifyingCount} <= ₹${effectiveBudget.maxBudgetRs}`, "DONE", Date.now() - ts);
      })());
    }

    if (toolSet.has("bot_live_brain")) {
      jobs.push((async () => {
        const ts = Date.now();
        botBrain = await toolGetBotLiveBrain(liveContext);
        pushStep(agentSteps, "bot_live_brain", `Trading Brain`, `PB v${botBrain.playbook.version} · Trap ${botBrain.behaviorMemory.trapShieldAccuracyPct ?? "--"}% · Gap ${botBrain.gapOutlook?.nifty?.direction || botBrain.gapOutlook?.mode || "--"}`, "DONE", Date.now() - ts);
      })());
    }

    if (toolSet.has("macro_futures")) {
      jobs.push((async () => {
        const ts = Date.now();
        aiBotState.phase = `Fetching Futures Flow, Participant OI, Crude & 15 Global Cues...`;
        macroFutures = await toolGetFullMacroAndFutures({ symbol: primarySym, token, macro });
        pushStep(agentSteps, "macro_futures", `Macro, Futures & Participant OI`, `${macroFutures.globalCues?.length || 0} cues · FII ${macroFutures.fiiDiiBias || "--"} · GIFT ${macroFutures.giftNifty?.last || "--"}`, "DONE", Date.now() - ts);
      })());
    }

    if (toolSet.has("compare_stocks") && effectiveSymbols.length >= 2) {
      jobs.push((async () => {
        const ts = Date.now();
        aiBotState.phase = `Comparing ${effectiveSymbols.join(" vs ")}...`;
        const cmp = await toolCompareStocks({ symbols: effectiveSymbols, question: nlp.correctedQuestion, token, macro });
        researchData = cmp.primary.researchData;
        quant = cmp.primary.quant;
        comparisons = cmp.comparisons;
        pushStep(agentSteps, "compare_stocks", `Compare ${effectiveSymbols.join(" vs ")}`, comparisons.map((c) => `${c.symbol} ₹${c.spotPrice} (${c.netScore})`).join(" | "), "DONE", Date.now() - ts);
      })());
    } else if (!effectiveBudget && !isConcept && toolSet.has("stock_snapshot")) {
      jobs.push((async () => {
        const ts = Date.now();
        aiBotState.phase = `Fetching ${primarySym} Spot, 5m/15m/1D & Option Chain...`;
        const snap = await toolGetStockSnapshot({ symbol: primarySym, question: nlp.correctedQuestion, token, macro, strikeHint: effectiveStrikeHint });
        researchData = snap.researchData;
        quant = snap.quant;
        requestedContract = snap.requestedContract;
        const ocTxt = researchData.optionChain ? ` · OC ${researchData.optionChain.expiry} PCR ${researchData.optionChain.pcr}` : " · Spot only";
        pushStep(agentSteps, "stock_snapshot", `${primarySym} Quote, Charts & OI`, `₹${researchData.instrument.spotPrice} (${researchData.instrument.dayChgPct >= 0 ? "+" : ""}${researchData.instrument.dayChgPct}%)${ocTxt}`, "DONE", Date.now() - ts);
      })());
    }

    if (toolSet.has("fundamentals_filings") && !/^(NIFTY|BANKNIFTY|SENSEX|FINNIFTY|MIDCPNIFTY|BANKEX)$/i.test(primarySym)) {
      jobs.push((async () => {
        const ts = Date.now();
        aiBotState.phase = `Reading Screener.in & NSE Corporate Filings (${primarySym})...`;
        fundamentalsData = await toolGetFundamentalsAndFilings(primarySym);
        const fOk = fundamentalsData.fundamentals ? `P/E ${fundamentalsData.fundamentals.pe || "--"} · ROE ${fundamentalsData.fundamentals.roe || "--"}` : "No Screener";
        pushStep(agentSteps, "fundamentals_filings", `Fundamentals & NSE Filings`, `${fOk} · ${fundamentalsData.filings?.length || 0} filings`, fundamentalsData.fundamentals || fundamentalsData.filings?.length ? "DONE" : "WARN", Date.now() - ts);
      })());
    }

    await Promise.all(jobs);

    if (budgetScan && !researchData) {
      const pickSym = budgetScan.topPicks?.[0]?.symbol || budgetScan.cheapestSeen?.symbol || primarySym;
      const ts = Date.now();
      const [snap, fd] = await Promise.all([
        toolGetStockSnapshot({ symbol: pickSym, question: nlp.correctedQuestion, token, macro }),
        toolGetFundamentalsAndFilings(pickSym),
      ]);
      researchData = snap.researchData;
      quant = snap.quant;
      fundamentalsData = fd;
      nlp.primarySymbol = pickSym;
      pushStep(agentSteps, "stock_snapshot", `Inspected #1 Pick ${pickSym}`, `₹${researchData.instrument.spotPrice} · PCR ${researchData.optionChain?.pcr ?? "--"}`, "DONE", Date.now() - ts);
    }

    if (!researchData) {
      const snap = await toolGetStockSnapshot({ symbol: defaultBenchSym, question: nlp.correctedQuestion, token, macro });
      researchData = snap.researchData;
      quant = snap.quant;
    }

    if (toolSet.has("live_news_web") && !isConcept) {
      const ts = Date.now();
      aiBotState.phase = `Deep-searching Moneycontrol, ET, Livemint, BS, RSS & Web...`;
      const mainQuery = plan?.searchQueries?.[0] || (chosenIntent === "MACRO_NEWS" ? nlp.correctedQuestion : `${researchData.instrument.symbol} NSE share news outlook ${new Date().toLocaleDateString("en-CA")}`);
      const extraQueries = plan?.searchQueries?.slice(1) || [];
      if (!extraQueries.length && chosenIntent === "FUNDAMENTALS_INVEST") {
        extraQueries.push(`${researchData.instrument.symbol} earnings Q3 analyst target India`);
      }
      webData = await toolSearchLiveWebAndNews({
        symbol: researchData.instrument.symbol,
        companyName: researchData.instrument.name,
        query: mainQuery,
        extraQueries,
        extraUrls,
      });
      pushStep(
        agentSteps,
        "live_news_web",
        `Multi-Source Internet Research`,
        `${webData.headlines.length} headlines · ${(webData.rssSourcesOk || []).length} RSS feeds · webSearch=${webData.webSearchOk ? "OK" : "OFF"}`,
        "DONE",
        Date.now() - ts
      );
      quant = analyzeStockAndOptionSetup({ researchData, webData, question: nlp.correctedQuestion });
    }

    const sourcesUsed = isConcept
      ? ["FreeLLM Reasoning Engine"]
      : collectSourcesUsed({ researchData, fundamentalsData, macroFutures, webData, botBrain, budgetScan, comparisons });
    const dataQualityScore = isConcept ? 100 : Math.min(100, Math.round(sourcesUsed.length * 10 + (webData.headlines.length >= 6 ? 12 : 0)));

    // Remember user preferences/budgets/rules persistently across chats & inject prompt-injection shield
    extractAndSaveMemoriesFromMessage(cleanQ, "ai-stock-bot", true);
    const userMemories = retrieveRelevantMemories(cleanQ, 5).map((m) => m.text);

    // Step 3: Deep Grounded Conversational Synthesis
    const tSynth = Date.now();
    aiBotState.phase = `Synthesizing across ${sourcesUsed.length} live sources...`;
    const evidencePacket = {
      q: cleanQ,
      intent: chosenIntent,
      understood: nlp.correctedQuestion,
      userPreferencesAndMemory: userMemories,
      prev: history.slice(0, 4).map((h) => ({ q: String(h.question || "").slice(0, 90), sym: h.symbol, v: h.aiAnalysis?.headlineVerdict })),
      sourcesUsed,
      data: isConcept
        ? { conceptMode: true }
        : {
            sym: researchData.instrument.symbol,
            name: researchData.instrument.name,
            spot: researchData.instrument.spotPrice,
            chgPct: researchData.instrument.dayChgPct,
            rs5D: researchData.instrument.relativeStrength5D,
            m5: researchData.timeframes?.m5?.available ? { c: researchData.timeframes.m5.lastClose, vwap: researchData.timeframes.m5.vwap, rsi: researchData.timeframes.m5.rsi, trend: researchData.timeframes.m5.trend } : null,
            m15Trend: researchData.timeframes?.m15?.trend || null,
            d1: researchData.timeframes?.d1?.available ? { dailyEma20: researchData.timeframes.d1.ema20, dailyEma50: researchData.timeframes.d1.ema50, rsi: researchData.timeframes.d1.rsi, trend: researchData.timeframes.d1.trend, support20DayLow: researchData.timeframes.d1.support20, resistance20DayHigh: researchData.timeframes.d1.resistance20 } : null,
            buyerPct: researchData.orderFlow?.buyerPct ?? 50,
            oc: researchData.optionChain
              ? {
                  exp: researchData.optionChain.expiry,
                  pcr: researchData.optionChain.pcr,
                  impliedPct: researchData.optionChain.impliedMovePct,
                  maxPeOiStrike: researchData.optionChain.supportWall,
                  maxCeOiStrike: researchData.optionChain.resistanceWall,
                  peMinusCeChgL: researchData.optionChain.peMinusCeChgL,
                  note: "If maxPeOiStrike > spot, those are ITM puts (bearish positioning, NOT support)",
                }
              : null,
            reqStrike: requestedContract,
            fundamentals: fundamentalsData?.fundamentals
              ? {
                  mcap: fundamentalsData.fundamentals.marketCap,
                  pe: fundamentalsData.fundamentals.pe,
                  roe: fundamentalsData.fundamentals.roe,
                  roce: fundamentalsData.fundamentals.roce,
                  bv: fundamentalsData.fundamentals.bookValue,
                  divY: fundamentalsData.fundamentals.dividendYield,
                  hl52w: fundamentalsData.fundamentals.highLow52W,
                  pros: fundamentalsData.fundamentals.pros.slice(0, 2),
                  cons: fundamentalsData.fundamentals.cons.slice(0, 2),
                }
              : null,
            nseFilings: (fundamentalsData?.filings || []).slice(0, 3).map((x) => `${x.date}: ${x.category} - ${x.summary.slice(0, 90)}`),
            quant: {
              verdict: quant.tradeVerdict,
              dir: quant.directionVerdict,
              score: quant.netScore,
              up: quant.nextDayUpProbPct,
              dn: quant.nextDayDownProbPct,
              rec: quant.recommendedOption ? { strike: quant.recommendedOption.strike, side: quant.recommendedOption.side, ltp: quant.recommendedOption.ltp, delta: quant.recommendedOption.delta, sl: quant.recommendedOption.sl, tp1: quant.recommendedOption.tp1 } : null,
            },
            compare: comparisons.length ? comparisons : undefined,
            budget: budgetScan ? { maxBudget1LotRs: budgetScan.maxBudgetRs, scanned: budgetScan.scannedFnoStocks, found: budgetScan.qualifyingCount, top: (budgetScan.topPicks || []).slice(0, 5).map((p) => ({ sym: p.symbol, strike: p.strike, side: p.side, exp: p.expiry, ltp: p.ltp, qtyPerLot: p.lotSize, oneLotCostRs: p.lotCost, delta: p.delta, sl: p.sl, tp1: p.tp1 })) } : undefined,
            macro: macroFutures ? { gift: macroFutures.giftNifty?.last, giftChg: macroFutures.giftNifty?.pChange, vix: macroFutures.indiaVix, fii: macroFutures.fiiDiiBias, fiiNetCr: macroFutures.fiiDiiTotalNet, crude: macroFutures.crudeImpact?.label || macroFutures.crudeImpact?.summary, partOi: macroFutures.participantOi, fut: macroFutures.futuresFlow, cues: (macroFutures.globalCues || []).slice(0, 8).map((c) => `${c.label} ${c.pChange >= 0 ? "+" : ""}${c.pChange}%`) } : undefined,
            brain: botBrain ? { pbVer: botBrain.playbook.version, holdout2Y: botBrain.playbook.holdout2Y, trapShield: botBrain.behaviorMemory.trapShieldAccuracyPct, preMoveAcc: botBrain.behaviorMemory.preMoveAccuracyPct, gap: botBrain.gapOutlook } : undefined,
            webAnswers: (webData.webSearchAnswers || []).slice(0, 2).map((a) => sanitizeUntrustedContent(a.answer.slice(0, 260), "webSearch")),
            headlines: webData.headlines.slice(0, 5).map((h) => sanitizeUntrustedContent(`[${h.source}] ${h.title}`, h.source)),
          },
    };

    const llmJson = routerStatus?.ok
      ? await chatJsonWithFreeLLM({
          purpose: `ai-agent-deep-${researchData.instrument.symbol}`,
          model: model && model !== "auto" ? model : null,
          maxTokens: 1150,
          temperature: 0.28,
          bypassCooldown: true,
          systemPrompt: [
            "You are a frontier-grade Indian Stock Market & F&O Deep Research AI Agent (ChatGPT + Perplexity + Antigravity combined).",
            "Understand ANY typo/Hinglish silently and answer EVERY part of the user's question accurately in clean, direct Markdown.",
            "Cite real sources inline in brackets (e.g. [Screener.in], [NSE Filing], [Upstox OC], [Economic Times], [Moneycontrol], [Web Search]).",
            "Cross-check contradictions honestly (e.g. oversold RSI vs bearish PCR, strong fundamentals vs falling 5m/1D chart, FII selling vs global rally).",
            "STRICT GROUNDING: NEVER invent sector averages, EPS growth %, filing details, or dates not in the JSON! If a headline/filing only gives a date/category, state only that. Do NOT apply quant.rec's SL/TP to reqStrike. Remember: for PE, strike < spot = OTM; for CE, strike > spot = OTM.",
            "Use exact field names accurately: dailyEma20 is EMA, support20DayLow/resistance20DayHigh are 20-day price low/high, qtyPerLot is shares in 1 lot, oneLotCostRs is total ₹ for 1 lot.",
            "Return ONLY valid JSON with exact keys:",
            "{",
            '  "headlineVerdict": "concise 4-9 word verdict",',
            '  "answerMarkdown": "clear structured Markdown answer with bold numbers, short bullets/table, direct call & inline [Source] citations",',
            '  "chartOrderFlowSummary": "1 line chart/flow summary (or empty)",',
            '  "newsAndGlobalImpact": "1 line news/macro summary (or empty)",',
            '  "optionActionPlan": "exact strike/SL/target or next step (or empty)",',
            '  "keyRisks": ["2-3 short risk bullets"],',
            '  "followUpSuggestions": ["3 separate short strings, NO newlines inside a string"]',
            "}",
          ].join("\n"),
          userPrompt: JSON.stringify(evidencePacket),
        }).catch(() => null)
      : null;

    const fbMd = buildFallbackMarkdown({ nlp, researchData, quant, webData, comparisons, budgetScan, botBrain, requestedContract, fundamentalsData });
    const fbFollowUps = buildFallbackFollowUps({ sym: researchData.instrument.symbol, intent: chosenIntent, budgetScan, comparisons });
    let aiAnalysis;

    if (llmJson?.ok && llmJson.data) {
      const d = llmJson.data;
      const md = sanitizeLlmText(d.answerMarkdown || d.directAnswer || d.answer, fbMd);
      const cleanFollows = Array.isArray(d.followUpSuggestions)
        ? d.followUpSuggestions
            .flatMap((x) => String(x || "").split(/\r?\n/))
            .map((x) => sanitizeLlmText(x.replace(/^[-*•\d.]+\s*/, "").trim(), ""))
            .filter((x) => x.length >= 8)
            .slice(0, 3)
        : [];
      aiAnalysis = {
        usedLlm: true,
        provider: llmJson.provider,
        model: llmJson.model,
        tokensUsed: llmJson.usage?.total_tokens || 0,
        headlineVerdict: sanitizeLlmText(d.headlineVerdict, quant.tradeVerdict),
        answerMarkdown: md,
        directAnswer: md.replace(/\*\*/g, "").slice(0, 600),
        chartOrderFlowSummary: sanitizeLlmText(d.chartOrderFlowSummary, ""),
        newsAndGlobalImpact: sanitizeLlmText(d.newsAndGlobalImpact, ""),
        optionActionPlan: sanitizeLlmText(d.optionActionPlan, ""),
        keyRisks: Array.isArray(d.keyRisks) ? d.keyRisks.map((x) => sanitizeLlmText(x, "")).filter(Boolean).slice(0, 4) : (quant.riskWarnings || []).slice(0, 3),
        followUpSuggestions: cleanFollows.length ? cleanFollows : fbFollowUps,
      };
      pushStep(agentSteps, "llm_synth", `Synthesized (${llmJson.model})`, `${sourcesUsed.length} sources · ${llmJson.usage?.total_tokens || 0} tokens`, "DONE", Date.now() - tSynth);
    } else {
      const rawTxt = routerStatus?.ok
        ? await chatWithFreeLLM({
            purpose: `ai-agent-txt-${researchData.instrument.symbol}`,
            model: model && model !== "auto" ? model : null,
            maxTokens: 900,
            temperature: 0.3,
            bypassCooldown: true,
            systemPrompt: "You are a sharp Indian Stock Market & F&O Deep Research AI Agent. Answer in clean Markdown with inline [Source] citations using ONLY data from the JSON.",
            userPrompt: JSON.stringify(evidencePacket),
          }).catch(() => null)
        : null;
      if (rawTxt?.ok && rawTxt.content) {
        aiAnalysis = {
          usedLlm: true,
          provider: rawTxt.provider,
          model: rawTxt.model,
          tokensUsed: rawTxt.usage?.total_tokens || 0,
          headlineVerdict: quant.tradeVerdict,
          answerMarkdown: rawTxt.content,
          directAnswer: rawTxt.content.slice(0, 600),
          chartOrderFlowSummary: "",
          newsAndGlobalImpact: "",
          optionActionPlan: "",
          keyRisks: (quant.riskWarnings || []).slice(0, 3),
          followUpSuggestions: fbFollowUps,
        };
        pushStep(agentSteps, "llm_synth", `Synthesized (${rawTxt.model})`, `Markdown fallback · ${sourcesUsed.length} sources`, "DONE", Date.now() - tSynth);
      } else {
        aiAnalysis = {
          usedLlm: false,
          provider: "quant-engine",
          model: "deterministic-fallback",
          tokensUsed: 0,
          headlineVerdict: quant.tradeVerdict,
          answerMarkdown: fbMd,
          directAnswer: fbMd.replace(/\*\*/g, "").slice(0, 600),
          chartOrderFlowSummary: "",
          newsAndGlobalImpact: "",
          optionActionPlan: "",
          keyRisks: (quant.riskWarnings || []).slice(0, 3),
          followUpSuggestions: fbFollowUps,
          llmError: llmJson?.error || "Free-LLM unavailable",
        };
        pushStep(agentSteps, "llm_synth", `Quant Fallback`, `LLM unreachable — verified live data shown`, "WARN", Date.now() - tSynth);
      }
    }

    const report = {
      id: `bot_${Date.now().toString(36)}`,
      askedAt: new Date().toLocaleString("en-IN"),
      question: cleanQ,
      nlp,
      symbol: researchData.instrument.symbol,
      agentSteps,
      sourcesUsed,
      dataQualityScore,
      requestedContract,
      fundamentalsData,
      macroFutures,
      budgetScan,
      comparisons,
      botBrain,
      instrument: researchData.instrument,
      timeframes: researchData.timeframes,
      recentDailyBars: researchData.recentDailyBars,
      orderFlow: researchData.orderFlow,
      optionChain: researchData.optionChain,
      macroContext: researchData.macroContext,
      webData,
      quant,
      aiAnalysis,
    };

    history.unshift(report);
    saveBotHistory(history);
    aiBotState.lastRunAt = report.askedAt;
    return report;
  } finally {
    aiBotState.isBusy = false;
    aiBotState.phase = "IDLE";
  }
}

export async function searchBotStocks(query = "") {
  const master = await getNseMasterLookup();
  return {
    totalCatalog: buildCleanStockList(master).length,
    matches: searchStockCatalog(query, master, 25),
  };
}

export async function getAiBotOverviewState() {
  const [router, master] = await Promise.all([
    getAiRouterStatus().catch(() => ({ ok: false, modelCount: 0, providers: [] })),
    getNseMasterLookup().catch(() => ({})),
  ]);
  const onlineEp = (router.providers || []).find((p) => p.online);
  const vocabMem = loadVocabMemory();
  const cleanCount = buildCleanStockList(master).length;
  const badSym = new Set(["DEEP", "BSE"]);

  return {
    state: aiBotState,
    router: {
      ok: Boolean(router.ok),
      activeProvider: router.activeProvider || null,
      modelCount: router.modelCount || 0,
      models: (onlineEp?.sampleModels || []).slice(0, 40),
      telemetry: router.telemetry || null,
    },
    catalogStats: {
      totalStocksAndIndices: cleanCount,
      learnedTyposCount: Object.keys(vocabMem.learnedTypos || {}).length,
      recentLearned: (vocabMem.recentUpdates || []).slice(0, 12),
      topAskedStocks: Object.entries(vocabMem.stockFrequency || {})
        .filter(([sym]) => !badSym.has(sym))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([symbol, count]) => ({ symbol, count })),
    },
    sources: loadCustomSources(),
    history: loadBotHistory(),
  };
}
