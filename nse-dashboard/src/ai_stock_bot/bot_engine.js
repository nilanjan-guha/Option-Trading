import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chatJsonWithFreeLLM, chatWithFreeLLM, getAiRouterStatus, sanitizeLlmText, searchWithFreeLLM } from "../ai_router.js";
import { loadStrategyConfig } from "../strategy.js";
import { collectFullStockResearchData, getNseMasterLookup, searchYahooIndianEquityFallback } from "./data_collector.js";
import {
  buildCleanStockList,
  loadVocabMemory,
  recordLearnedQueryInsights,
  searchStockCatalog,
  understandUserQuery,
} from "./nlp_learner.js";
import { scanOptionContractsUnderBudget } from "./option_budget_scanner.js";
import { analyzeStockAndOptionSetup } from "./quant_analyzer.js";
import { loadCustomSources, scanWebAndNews } from "./web_scanner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "..", "data");
const HISTORY_FILE = path.join(DATA_DIR, "ai_stock_bot_history.json");

export const aiBotState = {
  isBusy: false,
  phase: "IDLE",
  targetSymbol: null,
  startedAt: null,
  lastRunAt: null,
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
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(list.slice(0, 30), null, 2), "utf8");
  } catch {
    // ignore write error
  }
}

export function clearBotHistory() {
  saveBotHistory([]);
  return [];
}

async function callFreeLlmWithFailover({ purpose, systemPrompt, userPrompt, model = null, routerStatus }) {
  if (!routerStatus?.ok) {
    return { ok: false, error: "Free-LLM router offline on port 3001" };
  }

  // Primary structured JSON call uses ai_router's built-in fast per-model failover pool (nemotron -> auto -> haiku -> sonnet)
  const llmJson = await chatJsonWithFreeLLM({
    purpose,
    model: model || null,
    maxTokens: 1200,
    temperature: 0.25,
    bypassCooldown: false,
    systemPrompt,
    userPrompt,
  }).catch((err) => ({ ok: false, error: err?.message }));

  if (llmJson?.ok && llmJson.data) {
    return { ok: true, mode: "json", ...llmJson };
  }

  // Fallback to fast non-JSON synthesis on router's top healthy model (Groq qwen3.8-27b / freellmapi failover)
  const rawTxt = await chatWithFreeLLM({
    purpose: `${purpose}-txt`,
    model: model || null,
    maxTokens: 900,
    temperature: 0.3,
    bypassCooldown: Boolean(model),
    systemPrompt: "You are a ChatGPT/Grok-level Indian stock market & F&O analyst. Answer accurately using ONLY the verified live data & headlines provided.",
    userPrompt,
  }).catch((err) => ({ ok: false, reason: err?.message }));

  if (rawTxt?.ok && rawTxt.content) {
    return { ok: true, mode: "text", ...rawTxt };
  }

  return { ok: false, error: rawTxt?.reason || llmJson?.error || "Free-LLM completion failed" };
}

function buildFallbackAnalysis({ nlp, researchData, quant, webData, comparisons = [], budgetScan = null }) {
  if (nlp.intentType === "OPTION_BUDGET_SCREENER" && budgetScan) {
    const top = budgetScan.topPicks || [];
    const p1 = top[0];
    if (!p1) {
      const minNote = budgetScan.cheapestSeen
        ? `Cheapest liquid F&O option seen right now is ${budgetScan.cheapestSeen.symbol} ${budgetScan.cheapestSeen.strike} ${budgetScan.cheapestSeen.side} @ ₹${budgetScan.cheapestSeen.ltp} (1 Lot = ₹${budgetScan.cheapestSeen.lotCost}, Exp ${budgetScan.cheapestSeen.expiry}).`
        : "No liquid near-spot stock option lots found within that budget right now.";
      return {
        usedLlm: false,
        provider: "quant-engine",
        model: "deterministic-screener",
        tokensUsed: 0,
        headlineVerdict: `NO LIQUID STOCK OPTION UNDER ₹${budgetScan.maxBudgetRs}/LOT`,
        directAnswer: `Scanned ${budgetScan.scannedFnoStocks} NSE F&O stocks and ${budgetScan.chainsFetched} live option chains. Zero liquid contracts had 1-lot cost <= ₹${budgetScan.maxBudgetRs}. ${minNote}`,
        chartOrderFlowSummary: "Try increasing budget (e.g., ₹2,500–₹4,000) or checking near expiry week when premiums decay.",
        newsAndGlobalImpact: (webData.headlines || []).slice(0, 3).map((h) => h.title).join(" | ") || "Live F&O scan complete.",
        optionActionPlan: minNote,
        keyRisks: ["Avoid ₹0.05–₹0.25 deep OTM lottery strikes with zero bid/ask liquidity."],
      };
    }
    const topLines = top
      .slice(0, 3)
      .map((x) => `#${x.rank} ${x.symbol} ${x.strike} ${x.side} @ ₹${x.ltp} (1 Lot ${x.lotSize} = ₹${x.lotCost}, ${x.distFromSpotPct}% OTM, Δ ${x.delta}, Day ${x.dayChgPct >= 0 ? "+" : ""}${x.dayChgPct}%)`)
      .join(" | ");
    return {
      usedLlm: false,
      provider: "quant-engine",
      model: "deterministic-screener",
      tokensUsed: 0,
      headlineVerdict: `BEST <= ₹${budgetScan.maxBudgetRs}: ${p1.symbol} ${p1.strike} ${p1.side} (₹${p1.lotCost}/LOT)`,
      directAnswer: `Scanned ${budgetScan.scannedFnoStocks} NSE F&O stocks & ${budgetScan.chainsFetched} live option chains (${budgetScan.qualifyingCount} qualifying strikes <= ₹${budgetScan.maxBudgetRs}). Top Picks: ${topLines}.`,
      chartOrderFlowSummary: `#1 ${p1.symbol} (₹${p1.spotPrice}, ${p1.dayChgPct >= 0 ? "+" : ""}${p1.dayChgPct}%, Buyers ${p1.buyerPct}%, PCR ${p1.pcr}) · ClosePos ${p1.closePos}% · Dist to strike ${p1.distFromSpotPct}% · Delta ${p1.delta} · IV ${p1.iv}%`,
      newsAndGlobalImpact: (webData.headlines || []).slice(0, 3).map((h) => h.title).join(" | ") || "Live directional momentum & Option Chain OI scan.",
      optionActionPlan: `BUY #1 ${p1.symbol} ${p1.strike} ${p1.side} (Exp ${p1.expiry}) @ ₹${p1.ltp} (1 Lot = ₹${p1.lotCost}) · SL ₹${p1.sl} · T1 ₹${p1.tp1} · T2 ₹${p1.tp2}`,
      keyRisks: [
        `OTM ${p1.distFromSpotPct}% requires strong ${p1.side === "PE" ? "downside" : "upside"} follow-through tomorrow to beat Theta (${p1.theta}/day).`,
        "Always check Bid-Ask spread before placing overnight market orders.",
      ],
    };
  }
  if (nlp.intentType === "MULTI_STOCK_COMPARE" && comparisons.length >= 2) {
    const sortedBull = [...comparisons].sort((a, b) => b.netScore - a.netScore);
    const topBull = sortedBull[0];
    const topBear = sortedBull[sortedBull.length - 1];
    const summaryRows = comparisons
      .map((c) => `${c.symbol} (₹${c.spotPrice}, ${c.dayChgPct >= 0 ? "+" : ""}${c.dayChgPct}%): ${c.directionVerdict} [Up ${c.nextDayUpProbPct}% / Dn ${c.nextDayDownProbPct}%, Score ${c.netScore}]`)
      .join(" | ");
    return {
      usedLlm: false,
      provider: "quant-engine",
      model: "deterministic-compare",
      tokensUsed: 0,
      headlineVerdict: `TOP BULL: ${topBull.symbol} (${topBull.nextDayUpProbPct}%↑) | WEAKEST: ${topBear.symbol} (${topBear.nextDayDownProbPct}%↓)`,
      directAnswer: `Side-by-side comparison on "${nlp.correctedQuestion}": ${summaryRows}. Strongest bullish chart/flow setup is ${topBull.symbol} (${topBull.tradeVerdict}); weakest/most bearish is ${topBear.symbol} (${topBear.tradeVerdict}).`,
      chartOrderFlowSummary: comparisons
        .map((c) => `${c.symbol}: 1D RSI ${c.rsi1d ?? "--"}, Buyer% ${c.buyerPct ?? "--"}%, PCR ${c.pcr ?? "--"}`)
        .join(" · "),
      newsAndGlobalImpact: (webData.headlines || []).slice(0, 3).map((h) => h.title).join(" | ") || "Driven by multi-TF chart structure, order-flow & global macro.",
      optionActionPlan: topBull.recommendedOption
        ? `If longing: ${topBull.symbol} ${topBull.recommendedOption.strike} ${topBull.recommendedOption.side} @ ₹${topBull.recommendedOption.ltp}. If shorting/PE: ${topBear.symbol} ${topBear.recommendedOption?.strike || ""}${topBear.recommendedOption?.side || "PE"}`
        : "Compare cash support/resistance levels across both names before entry.",
      keyRisks: quant.riskWarnings.slice(0, 4),
    };
  }

  if (nlp.intentType === "GENERAL_MARKET_QA") {
    const cues = (researchData.macroContext?.globalCues || [])
      .slice(0, 4)
      .map((g) => `${g.label}: ${g.last} (${g.pChange >= 0 ? "+" : ""}${g.pChange}%)`)
      .join(" · ");
    const newsTxt = (webData.headlines || []).slice(0, 3).map((h) => h.title).join(" | ");
    return {
      usedLlm: false,
      provider: "quant-engine",
      model: "deterministic-qa",
      tokensUsed: 0,
      headlineVerdict: `NIFTY ${quant.directionVerdict} (${quant.nextDayUpProbPct}%↑ / ${quant.nextDayDownProbPct}%↓)`,
      directAnswer: `Live market pulse for "${nlp.correctedQuestion}": NIFTY is at ₹${researchData.instrument.spotPrice} (${researchData.instrument.dayChgPct >= 0 ? "+" : ""}${researchData.instrument.dayChgPct}%), India VIX ${researchData.macroContext.indiaVix ?? "--"}, FII/DII ${researchData.macroContext.fiiDiiBias || "NEUTRAL"}. ${newsTxt ? `Top headlines: ${newsTxt}.` : ""}`,
      chartOrderFlowSummary: `5m VWAP ₹${researchData.timeframes?.m5?.vwap ?? "--"}, 1D RSI ${researchData.timeframes?.d1?.rsi ?? "--"}, PCR ${researchData.optionChain?.pcr ?? "--"}.`,
      newsAndGlobalImpact: cues || newsTxt || "Global cues & FII flows active.",
      optionActionPlan: "Specify any stock name or PE/CE strike anytime for an exact option setup.",
      keyRisks: quant.riskWarnings.slice(0, 3),
    };
  }

  const { instrument, timeframes, optionChain } = researchData;
  const { d1, m5 } = timeframes;
  const opt = quant.recommendedOption;
  const lv = quant.exactTriggerLevels || {};
  let tailored = `${instrument.symbol} is at ₹${instrument.spotPrice} (${instrument.dayChgPct >= 0 ? "+" : ""}${instrument.dayChgPct}%). Quant model gives ${quant.nextDayDownProbPct}% next-day downside / ${quant.nextDayUpProbPct}% upside probability (${quant.confidence} confidence, score ${quant.netScore}).`;
  if (nlp.exactNeed === "LEVELS_SR") {
    tailored = `${instrument.symbol} (₹${instrument.spotPrice}) Exact Levels — Support: ₹${lv.oiSupportWall ?? lv.support20_1d ?? "--"} (20D Low ₹${lv.support20_1d ?? "--"}), Resistance: ₹${lv.oiResistanceWall ?? lv.resistance20_1d ?? "--"} (20D High ₹${lv.resistance20_1d ?? "--"}), 5m VWAP ₹${lv.vwap5m ?? "--"}, 1D EMA20 ₹${lv.ema20_1d ?? "--"}. Breakdown < ₹${lv.bearishBreakdownSpot} | Breakout > ₹${lv.bullishBreakoutSpot}.`;
  } else if (nlp.exactNeed === "WHY_MOVE_NEWS") {
    const topNews = (webData.headlines || []).slice(0, 3).map((h) => h.title).join(" | ");
    tailored = `${instrument.symbol} moved ${instrument.dayChgPct >= 0 ? "+" : ""}${instrument.dayChgPct}% to ₹${instrument.spotPrice} (5m Vol ${m5?.volRatio ?? 1}x, Buyers ${researchData.orderFlow?.buyerPct ?? 50}%). ${topNews ? `Key News: ${topNews}` : "Driven by technical/order-flow & macro cues."}`;
  } else if (nlp.exactNeed === "OPTION_PE_NEXT_DAY" || nlp.exactNeed === "OPTION_CE_NEXT_DAY") {
    const wantSide = nlp.exactNeed === "OPTION_PE_NEXT_DAY" ? "PE" : "CE";
    const wantProb = wantSide === "PE" ? quant.nextDayDownProbPct : quant.nextDayUpProbPct;
    const triggerSpot = wantSide === "PE" ? `Needs spot < ₹${lv.bearishBreakdownSpot}` : `Needs spot > ₹${lv.bullishBreakoutSpot}`;
    tailored = `${quant.tradeVerdict} (${instrument.symbol} @ ₹${instrument.spotPrice}). Tomorrow ${wantSide === "PE" ? "downside" : "upside"} odds: ${wantProb}% (${triggerSpot}). ${opt ? `Best contract: ${opt.strike} ${opt.side} @ ₹${opt.ltp} (SL ₹${opt.sl} / T1 ₹${opt.tp1}).` : "No F&O option chain available."}`;
  }
  const setupBit = quant.setupPatterns?.length ? ` · Setups: ${quant.setupPatterns.slice(0, 3).join(", ")}` : "";
  const straddleBit = quant.impliedMovePct != null ? ` · Implied Move ±${quant.impliedMovePct}% (±₹${quant.impliedMoveRs})` : "";
  const rsBit = !instrument.isIndex && quant.relativeStrength5D ? ` · 5D Alpha vs NIFTY ${quant.relativeStrength5D >= 0 ? "+" : ""}${quant.relativeStrength5D}%` : "";
  return {
    usedLlm: false,
    provider: "quant-engine",
    model: "deterministic-fallback",
    tokensUsed: 0,
    headlineVerdict: quant.tradeVerdict,
    directAnswer: tailored,
    chartOrderFlowSummary: `1D Close ₹${d1?.lastClose ?? "--"} vs EMA20 ₹${d1?.ema20 ?? "--"} (RSI ${d1?.rsi ?? "--"}). 5m VWAP ₹${m5?.vwap ?? "--"}. Order Book Buyer% ${researchData.orderFlow?.buyerPct ?? 50}%. PCR ${optionChain?.pcr ?? "--"} (Sup ₹${optionChain?.supportWall ?? d1?.support20 ?? "--"} / Res ₹${optionChain?.resistanceWall ?? d1?.resistance20 ?? "--"})${setupBit}${straddleBit}${rsBit}.`,
    newsAndGlobalImpact: (webData.headlines || []).slice(0, 3).map((h) => h.title).join(" | ") || "No fresh breaking stock headlines fetched; driven by technical & macro cues.",
    optionActionPlan: opt
      ? `${opt.strike} ${opt.side} (Exp ${opt.expiry}) @ ₹${opt.ltp} · Delta ${opt.delta} · IV ${opt.iv}% · Suggested SL ₹${opt.sl} / T1 ₹${opt.tp1} / T2 ₹${opt.tp2}`
      : "No active F&O option chain available for this symbol; analyze spot/cash levels only.",
    keyRisks: quant.riskWarnings.slice(0, 4),
  };
}

/**
 * Full conversational ChatGPT/Grok-style AI Stock & Option Research Orchestrator.
 */
export async function runAiStockBotQuery({ question, extraUrls = [], model = null, macro = {}, token = "" } = {}) {
  const cleanQ = String(question || "").trim();
  if (!cleanQ) throw new Error("Question cannot be empty");

  const history = loadBotHistory();
  aiBotState.isBusy = true;
  aiBotState.phase = "UNDERSTANDING QUERY & CHECKING SPELLING";
  aiBotState.startedAt = new Date().toLocaleTimeString("en-IN");

  try {
    const masterBySymbol = await getNseMasterLookup();
    const nlp = understandUserQuery({ question: cleanQ, masterBySymbol, conversationHistory: history });

    // Dynamic Yahoo Search fallback for unrecognized/obsolete/foreign/misspelled nouns -> learns automatically!
    if (!nlp.primarySymbol && nlp.unresolvedNouns?.length) {
      for (const noun of nlp.unresolvedNouns) {
        const yHit = await searchYahooIndianEquityFallback(noun);
        if (yHit?.symbol) {
          nlp.detectedSymbols = [yHit.symbol];
          nlp.primarySymbol = yHit.symbol;
          nlp.intentType = "SINGLE_STOCK_OPTION";
          nlp.corrections.push({ from: noun, to: yHit.symbol, kind: "STOCK", learned: true });
          break;
        }
      }
    }

    recordLearnedQueryInsights({ corrections: nlp.corrections, symbols: nlp.detectedSymbols });

    const defaultBenchSym = loadStrategyConfig().pairs?.[0]?.symbol || "NIFTY";
    const primarySym = nlp.primarySymbol || defaultBenchSym;
    aiBotState.targetSymbol = nlp.detectedSymbols.join(", ") || "MARKET";
    aiBotState.phase = `FETCHING MULTI-TF CHARTS, ORDERFLOW & OI (${aiBotState.targetSymbol})`;

    let researchData;
    let quant;
    let comparisons = [];
    let budgetScan = null;

    if (nlp.intentType === "OPTION_BUDGET_SCREENER" && nlp.budgetParams) {
      aiBotState.phase = `SCANNING ALL F&O STOCKS & OPTION CHAINS UNDER ₹${nlp.budgetParams.maxBudgetRs}/LOT`;
      budgetScan = await scanOptionContractsUnderBudget({
        ...nlp.budgetParams,
        token,
      });
      const focusSym = budgetScan.topPicks?.[0]?.symbol || budgetScan.cheapestSeen?.symbol || primarySym;
      nlp.detectedSymbols = [focusSym];
      nlp.primarySymbol = focusSym;
      researchData = await collectFullStockResearchData({
        question: nlp.correctedQuestion,
        symbolOverride: focusSym,
        token,
        macro,
      });
    } else if (nlp.intentType === "MULTI_STOCK_COMPARE" && nlp.detectedSymbols.length >= 2) {
      const multiRaw = await Promise.all(
        nlp.detectedSymbols.slice(0, 3).map((sym) =>
          collectFullStockResearchData({ question: nlp.correctedQuestion, symbolOverride: sym, token, macro })
        )
      );
      researchData = multiRaw[0];
      const emptyWeb = { headlines: [], websitesScanned: [] };
      const multiQuants = multiRaw.map((rd) => analyzeStockAndOptionSetup({ researchData: rd, webData: emptyWeb, question: nlp.correctedQuestion }));
      quant = multiQuants[0];
      comparisons = multiRaw.map((rd, idx) => ({
        symbol: rd.instrument.symbol,
        name: rd.instrument.name,
        spotPrice: rd.instrument.spotPrice,
        dayChgPct: rd.instrument.dayChgPct,
        rsi1d: rd.timeframes?.d1?.rsi ?? null,
        trend1d: rd.timeframes?.d1?.trend ?? null,
        buyerPct: rd.orderFlow?.buyerPct ?? 50,
        pcr: rd.optionChain?.pcr ?? null,
        netScore: multiQuants[idx].netScore,
        directionVerdict: multiQuants[idx].directionVerdict,
        nextDayUpProbPct: multiQuants[idx].nextDayUpProbPct,
        nextDayDownProbPct: multiQuants[idx].nextDayDownProbPct,
        tradeVerdict: multiQuants[idx].tradeVerdict,
        recommendedOption: multiQuants[idx].recommendedOption,
      }));
    } else {
      researchData = await collectFullStockResearchData({
        question: nlp.correctedQuestion,
        symbolOverride: primarySym,
        token,
        macro,
      });
    }

    const sym = researchData.instrument.symbol;
    aiBotState.phase = `CRAWLING WEBSITES & LIVE NEWS (${sym})`;
    const webData = await scanWebAndNews({
      symbol: sym,
      companyName: researchData.instrument.name,
      question: nlp.correctedQuestion,
      extraUrls,
    });

    if (nlp.intentType === "GENERAL_MARKET_QA") {
      const qaSearch = await searchWithFreeLLM(nlp.correctedQuestion).catch(() => null);
      if (qaSearch?.ok && qaSearch.results?.length) {
        for (const r of qaSearch.results.slice(0, 4)) {
          const title = String(r?.title || "").trim();
          if (title && !webData.headlines.some((h) => h.title === title)) {
            webData.headlines.unshift({
              title,
              source: "Live Web Search",
              link: r?.url || r?.link || "",
              snippet: String(r?.snippet || r?.content || "").slice(0, 200),
            });
          }
        }
      }
    }

    if (!quant) {
      quant = analyzeStockAndOptionSetup({ researchData, webData, question: nlp.correctedQuestion });
    }

    aiBotState.phase = `AI LLM SYNTHESIS (${nlp.intentType})`;
    const routerStatus = await getAiRouterStatus().catch(() => ({ ok: false }));
    const recentConversation = history.slice(0, 4).map((h) => ({
      question: h.question,
      corrected: h.nlp?.correctedQuestion,
      symbol: h.symbol,
      verdict: h.aiAnalysis?.headlineVerdict,
      answer: String(h.aiAnalysis?.directAnswer || "").slice(0, 260),
    }));

    const compactCues = (researchData.macroContext?.globalCues || []).filter((g) => ["GIFT_NIFTY", "BRENT", "SP500_FUT", "NASDAQ_FUT", "USVIX", "USDINR"].includes(g.key));
    const compactD1 = researchData.timeframes?.d1?.available
      ? { c: researchData.timeframes.d1.lastClose, ema20: researchData.timeframes.d1.ema20, ema50: researchData.timeframes.d1.ema50, rsi: researchData.timeframes.d1.rsi, trend: researchData.timeframes.d1.trend, sup20: researchData.timeframes.d1.support20, res20: researchData.timeframes.d1.resistance20, volRatio: researchData.timeframes.d1.volRatio }
      : null;
    const compactM5 = researchData.timeframes?.m5?.available
      ? { c: researchData.timeframes.m5.lastClose, vwap: researchData.timeframes.m5.vwap, rsi: researchData.timeframes.m5.rsi, trend: researchData.timeframes.m5.trend, volRatio: researchData.timeframes.m5.volRatio }
      : null;

    const evidencePacket = {
      question: cleanQ,
      corrected: nlp.correctedQuestion,
      intent: `${nlp.intentType}:${nlp.exactNeed}`,
      recentTurns: recentConversation.slice(0, 2),
      instrument: {
        symbol: researchData.instrument.symbol,
        spot: researchData.instrument.spotPrice,
        dayChgPct: researchData.instrument.dayChgPct,
        rs1D: researchData.instrument.relativeStrength1D,
        rs5D: researchData.instrument.relativeStrength5D,
      },
      budgetScan: budgetScan
        ? {
            maxBudgetRs: budgetScan.maxBudgetRs,
            side: budgetScan.side,
            scanned: budgetScan.scannedFnoStocks,
            qualifying: budgetScan.qualifyingCount,
            topPicks: (budgetScan.topPicks || []).slice(0, 4).map((p) => ({ sym: p.symbol, strike: p.strike, side: p.side, ltp: p.ltp, lotCost: p.lotCost, delta: p.delta, score: p.pickScore })),
          }
        : undefined,
      comparisons: comparisons.length ? comparisons : undefined,
      tf: { d1: compactD1, m5: compactM5, m15Trend: researchData.timeframes?.m15?.trend, niftyTrend1D: researchData.timeframes?.nifty1D?.trend },
      orderFlow: { buyerPct: researchData.orderFlow?.buyerPct ?? 50, avgPrice: researchData.orderFlow?.avgPrice ?? null },
      optionChain: researchData.optionChain
        ? {
            expiry: researchData.optionChain.expiry,
            atm: researchData.optionChain.atmStrike,
            pcr: researchData.optionChain.pcr,
            straddleRs: researchData.optionChain.atmStraddleRs,
            impliedMovePct: researchData.optionChain.impliedMovePct,
            ivSkew: researchData.optionChain.ivSkew,
            supWall: researchData.optionChain.supportWall,
            resWall: researchData.optionChain.resistanceWall,
          }
        : null,
      macro: {
        vix: researchData.macroContext?.indiaVix,
        fiiBias: researchData.macroContext?.fiiDiiBias,
        mcNews: researchData.macroContext?.mcNewsBias,
        cues: compactCues,
      },
      quant: {
        verdict: quant.tradeVerdict,
        dir: quant.directionVerdict,
        netScore: quant.netScore,
        upProb: quant.nextDayUpProbPct,
        dnProb: quant.nextDayDownProbPct,
        patterns: quant.setupPatterns,
        levels: quant.exactTriggerLevels,
        scores: quant.factorScores,
        recOption: quant.recommendedOption,
        risks: quant.riskWarnings?.slice(0, 3),
      },
      headlines: webData.headlines.slice(0, 5).map((h) => `${h.title} (${h.source || "news"})`),
      webSnippets: webData.websitesScanned
        .filter((w) => w.ok && w.snippet)
        .slice(0, 2)
        .map((w) => ({ label: w.label, excerpt: w.snippet.slice(0, 180) })),
    };

    const llmRes = await callFreeLlmWithFailover({
      purpose: `ai-stock-bot-${sym}`,
      model: model && model !== "auto" ? model : null,
      routerStatus,
      systemPrompt: [
        "You are an elite conversational Indian Stock Market & F&O AI Assistant (like ChatGPT / Grok tailored for NSE/BSE trading).",
        "Handle ANY question naturally: single-stock options, side-by-side stock comparisons, follow-up questions referencing recentTurns, or general market/macro explanations.",
        "Base EVERY price, OI, RSI, percentage, and news claim strictly on the real evidencePacket provided. NEVER invent numbers.",
        "ALWAYS populate every JSON string field cleanly (never leave directAnswer blank).",
        "Return valid JSON with exact keys:",
        "{",
        '  "headlineVerdict": "crisp 4-8 word actionable call or topic headline",',
        '  "directAnswer": "clear 3-5 sentence direct conversational answer addressing the user question using real Spot/OI/Chart/News numbers",',
        '  "chartOrderFlowSummary": "exact technical, implied move, and buyer/seller order-flow interpretation",',
        '  "newsAndGlobalImpact": "how live news, Crude Oil, US Futures, and FII/DII affect the outlook",',
        '  "optionActionPlan": "exact strike/side/entry/SL/target or practical next step",',
        '  "keyRisks": ["2 to 3 crisp bullet risk warnings"]',
        "}",
      ].join("\n"),
      userPrompt: JSON.stringify(evidencePacket),
    });

    const fb = buildFallbackAnalysis({ nlp, researchData, quant, webData, comparisons, budgetScan });
    let aiAnalysis;
    if (llmRes.ok && llmRes.mode === "json") {
      const d = llmRes.data || {};
      aiAnalysis = {
        usedLlm: true,
        provider: llmRes.provider,
        model: llmRes.model,
        tokensUsed: llmRes.usage?.total_tokens || 0,
        headlineVerdict: sanitizeLlmText(d.headlineVerdict || d.headline, fb.headlineVerdict),
        directAnswer: sanitizeLlmText(d.directAnswer || d.answer || d.direct_answer || d.summary, fb.directAnswer),
        chartOrderFlowSummary: sanitizeLlmText(d.chartOrderFlowSummary || d.chartSummary, fb.chartOrderFlowSummary),
        newsAndGlobalImpact: sanitizeLlmText(d.newsAndGlobalImpact || d.newsImpact, fb.newsAndGlobalImpact),
        optionActionPlan: sanitizeLlmText(d.optionActionPlan || d.actionPlan, fb.optionActionPlan),
        keyRisks: Array.isArray(d.keyRisks) && d.keyRisks.length
          ? d.keyRisks.map((x) => sanitizeLlmText(x, "")).filter(Boolean).length
            ? d.keyRisks.map((x) => sanitizeLlmText(x, "")).filter(Boolean)
            : fb.keyRisks
          : fb.keyRisks,
      };
    } else if (llmRes.ok && llmRes.mode === "text") {
      aiAnalysis = {
        ...fb,
        usedLlm: true,
        provider: llmRes.provider,
        model: llmRes.model,
        tokensUsed: llmRes.usage?.total_tokens || 0,
        directAnswer: String(llmRes.content || "").trim().slice(0, 2200) || fb.directAnswer,
      };
    } else {
      aiAnalysis = {
        ...fb,
        llmError: llmRes.error,
      };
    }

    const report = {
      id: `bot_${Date.now().toString(36)}`,
      askedAt: new Date().toLocaleString("en-IN"),
      question: cleanQ,
      nlp,
      symbol: sym,
      budgetScan,
      comparisons,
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
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([symbol, count]) => ({ symbol, count })),
    },
    sources: loadCustomSources(),
    history: loadBotHistory(),
  };
}
