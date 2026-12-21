/**
 * Live Market Agent Tool Registry (agent_tools.js)
 *
 * Orchestrates EVERY live API & internet source available in the workspace:
 *   - Upstox Live (Quotes, Order Book Buyer%, Option Chain OI, Greeks, Futures Flow, Constituents)
 *   - Groww API (account/data snapshot when connected)
 *   - Yahoo Finance (5m/15m/1D charts + relative strength vs NIFTY)
 *   - Screener.in (live P/E, Market Cap, ROE, ROCE, 52W H/L, Book Value, Pros & Cons)
 *   - Official NSE India Filings (results, dividends, orders, board announcements)
 *   - Multi-Feed Indian Market News (Moneycontrol, Economic Times, Livemint, Business Standard, Google News RSS, Yahoo News)
 *   - Parallel Multi-Query FreeLLM Web Search (/v1/search)
 *   - Live F&O Budget Option Screener (scans all ~218 NSE F&O stocks)
 *   - Our Own Trading Brain (Playbook v89+, blind 2Y Holdout, Gap Predictor, Crude Oil Correlation, Participant OI, Trap Shield, Timing Edge)
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { fetchFuturesInstitutionalFlow } from "../futures_flow.js";
import {
  computeCrudeOilImpact,
  fetchGlobalMacroCues,
  fetchParticipantOiData,
  getCachedGiftNifty,
  getExpectedPostCloseDate,
  getGapSnapshotForUi,
} from "../gap_predictor.js";
import { getGrowwSnapshotForUi } from "../groww.js";
import { getBehaviorLearningContext } from "../market_behavior_learner.js";
import { getCachedMoneycontrolNews } from "../moneycontrol_news.js";
import { loadStrategyConfig } from "../strategy.js";
import { loadStrategyPlaybook } from "../strategy_library.js";
import { getTimingRadarForUi } from "../timing_watcher.js";
import { collectFullStockResearchData } from "./data_collector.js";
import {
  fetchMultiFeedRssNews,
  fetchNseCorporateFilings,
  fetchScreenerFundamentals,
  runMultiQueryDeepWebSearch,
} from "./deep_research.js";
import { scanOptionContractsUnderBudget } from "./option_budget_scanner.js";
import { analyzeStockAndOptionSetup } from "./quant_analyzer.js";
import { scanWebAndNews } from "./web_scanner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "..", "data");

function readJsonSafe(filename, fallback = null) {
  try {
    const p = path.join(DATA_DIR, filename);
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    // ignore
  }
  return fallback;
}

export async function toolGetBotLiveBrain(liveContext = {}) {
  const pb = loadStrategyPlaybook();
  const cfg = loadStrategyConfig();
  const behavior = getBehaviorLearningContext();
  const liveTrades = readJsonSafe("live_trade_memory.json", []);
  const gapUi = liveContext.gapOutlook || getGapSnapshotForUi();
  const timingUi = liveContext.timingRadar || getTimingRadarForUi(null);
  const mc = getCachedMoneycontrolNews();
  const groww = getGrowwSnapshotForUi();

  const ap = gapUi?.activePrediction || gapUi?.previewPrediction || null;
  const recentHist = (gapUi?.history || gapUi?.recentHistory || []).slice(0, 5);
  const gapSummary = ap || recentHist.length
    ? {
        basedOnDate: ap?.basedOnDate || null,
        targetSession: ap?.targetSession || null,
        isLocked: Boolean(ap?.isLocked),
        mode: gapUi?.activePrediction ? "LOCKED_ACTIVE" : gapUi?.previewPrediction ? "PRE_3PM_PREVIEW" : "HISTORY_ONLY",
        nifty: ap?.niftyPrediction || ap?.indices?.NIFTY || null,
        banknifty: ap?.bankniftyPrediction || ap?.indices?.BANKNIFTY || null,
        sensex: ap?.sensexPrediction || ap?.indices?.SENSEX || null,
        giftNifty: ap?.giftNifty || null,
        crude: ap?.crudeOil || null,
        trackRecord: gapUi?.accuracy || gapUi?.historySummary || gapUi?.stats || null,
        recentHistory: recentHist.map((h) => ({
          from: h.basedOnDate,
          to: h.targetSession,
          predicted: h.niftyPrediction?.direction || h.direction,
          estPts: h.niftyPrediction?.estGapPts ?? h.estGapPts,
          actualPts: h.actualGapPts ?? h.outcome?.actualGapPts,
          hit: h.hit ?? h.outcome?.hit,
        })),
      }
    : null;

  return {
    liveScanner: liveContext.bestSignal
      ? {
          activeTrade: liveContext.activeTrade
            ? {
                contract: liveContext.activeTrade.contract,
                setup: liveContext.activeTrade.setup,
                entry: liveContext.activeTrade.entry,
                currentLtp: liveContext.activeTrade.currentLtp,
                sl: liveContext.activeTrade.sl,
                tp1: liveContext.activeTrade.tp1,
                lotPnl: liveContext.activeTrade.lotPnl,
                status: liveContext.activeTrade.status,
              }
            : null,
          pendingPlan: liveContext.pendingPlan
            ? {
                contract: liveContext.pendingPlan.contract,
                entryZone: [liveContext.pendingPlan.entryZoneLow, liveContext.pendingPlan.entryZoneHigh],
                currentLtp: liveContext.pendingPlan.currentLtp,
                setup: liveContext.pendingPlan.setup,
              }
            : null,
          topSignal: liveContext.bestSignal?.has_trade
            ? {
                symbol: liveContext.bestSignal.symbol,
                action: liveContext.bestSignal.action,
                setup: liveContext.bestSignal.setup,
                score: liveContext.bestSignal.score,
                mindDecision: liveContext.bestSignal.mindDecision || null,
              }
            : { action: liveContext.bestSignal?.action || "SCANNING", reason: liveContext.agentThought || "" },
          byIndex: liveContext.scannerBySymbol || {},
        }
      : { status: "Live server scanner snapshot unavailable — showing saved trading memory." },
    playbook: {
      version: pb.version,
      updatedAt: pb.updatedAt,
      recentTotals: pb.portfolioTotals || null,
      holdout2Y: pb.vaultPortfolioSummary || null,
      topLeaderboard: (pb.leaderboard || []).slice(0, 6).map((x) => ({
        rank: x.rank,
        grade: x.grade,
        symbol: x.symbol,
        regime: x.regime,
        setup: x.setup,
        trades: x.trades,
        winRate: x.winRate,
        pf: x.profitFactor,
        netPnl: x.netPnl,
      })),
      riskCaps: {
        maxRiskPerTradeRs: cfg.maxRiskPerTradeRs ?? 3500,
        maxDailyLossRs: cfg.maxDailyLossRs ?? 4500,
        minMindConviction: cfg.minMindConviction ?? 54,
      },
    },
    growwConnected: Boolean(groww?.connected),
    behaviorMemory: {
      trapShieldAccuracyPct: behavior.stats?.trapShieldAccuracyPct ?? null,
      trapsBlockedCorrectly: behavior.stats?.trapsBlockedCorrectly ?? 0,
      trapsBlockedMissedWinner: behavior.stats?.trapsBlockedMissedWinner ?? 0,
      preMoveAccuracyPct: behavior.stats?.preMoveAccuracyPct ?? null,
      preMovesTested: behavior.stats?.preMovesTested ?? 0,
      recentLessons: (behavior.recentLessons || []).slice(0, 5),
    },
    recentLiveTrades: Array.isArray(liveTrades) ? liveTrades.slice(0, 7) : [],
    timingEdge: timingUi?.learnedSummary || null,
    gapOutlook: gapSummary,
    moneycontrolSentiment: mc ? { bias: mc.sentimentBias, score: mc.newsScore, topHeadline: mc.topHeadline, count: mc.articles?.length || 0 } : null,
  };
}

export async function toolGetFullMacroAndFutures({ symbol = "NIFTY", token = "", macro = {} } = {}) {
  const cfg = loadStrategyConfig();
  const pairs = cfg.pairs || [];
  const expectedDate = getExpectedPostCloseDate();
  const [globalCues, participantOi, futuresFlow] = await Promise.all([
    fetchGlobalMacroCues(false).catch(() => []),
    fetchParticipantOiData(expectedDate, false).catch(() => null),
    token
      ? fetchFuturesInstitutionalFlow({ pairs, liveIndexQuotes: {}, token, mode: "LIVE" }).catch(() => ({}))
      : Promise.resolve({}),
  ]);
  const gift = getCachedGiftNifty() || (globalCues || []).find((g) => g.key === "GIFT_NIFTY") || macro?.giftNifty || null;
  const crudeImpact = computeCrudeOilImpact(globalCues || [], /BANKNIFTY|SENSEX|NIFTY/.test(symbol) ? symbol : "NIFTY");
  const mc = getCachedMoneycontrolNews();
  const cuesCompact = (globalCues || [])
    .filter((g) => g?.last != null)
    .map((g) => ({ key: g.key, label: g.label, last: g.last, pChange: g.pChange }));
  const futSummary = {};
  for (const [k, v] of Object.entries(futuresFlow || {})) {
    futSummary[k] = {
      basis: v?.basis ?? null,
      oiChgPct: v?.oiChgPct ?? null,
      buildup: v?.buildup ?? v?.verdict ?? null,
      ltp: v?.ltp ?? null,
    };
  }
  return {
    giftNifty: gift,
    indiaVix: macro?.indiaVix ?? null,
    fiiDiiBias: macro?.fiiDiiBias ?? null,
    fiiDiiTotalNet: macro?.fiiDiiTotalNet ?? null,
    crudeImpact,
    globalCues: cuesCompact.slice(0, 14),
    participantOi: participantOi
      ? {
          date: participantOi.date,
          fiiIdxFutNet: participantOi.fii?.futIdxNet ?? null,
          fiiCallPutBias: participantOi.fii?.bias ?? null,
          proBias: participantOi.pro?.bias ?? null,
          clientBias: participantOi.client?.bias ?? null,
          diiNet: participantOi.dii?.futIdxNet ?? null,
        }
      : null,
    futuresFlow: Object.keys(futSummary).length ? futSummary : null,
    moneycontrolBias: mc ? { bias: mc.sentimentBias, score: mc.newsScore, topHeadline: mc.topHeadline } : null,
  };
}

export async function toolGetFundamentalsAndFilings(symbol = "") {
  const [fundamentals, filings] = await Promise.all([
    fetchScreenerFundamentals(symbol).catch(() => null),
    fetchNseCorporateFilings(symbol).catch(() => []),
  ]);
  return { fundamentals, filings };
}

export function findExactStrikeInChain(optionChain, strikeHint) {
  if (!optionChain?.rows?.length || !strikeHint?.strike) return null;
  const target = Number(strikeHint.strike);
  const isCe = strikeHint.side === "CE";
  let row = optionChain.rows.find((r) => Number(r.strike) === target);
  if (!row) {
    row = [...optionChain.rows].sort((a, b) => Math.abs(Number(a.strike) - target) - Math.abs(Number(b.strike) - target))[0];
  }
  if (!row) return null;
  return {
    requestedStrike: target,
    matchedStrike: row.strike,
    exactMatch: Number(row.strike) === target,
    side: strikeHint.side,
    expiry: optionChain.expiry,
    ltp: isCe ? row.ce_ltp : row.pe_ltp,
    delta: isCe ? row.ce_delta : row.pe_delta,
    theta: isCe ? row.ce_theta : row.pe_theta,
    iv: isCe ? row.ce_iv : row.pe_iv,
    oi: isCe ? row.ce_oi : row.pe_oi,
    chgOi: isCe ? row.ce_chg_oi : row.pe_chg_oi,
    vol: isCe ? row.ce_vol : row.pe_vol,
    spreadPct: isCe ? row.ce_spread_pct : row.pe_spread_pct,
  };
}

export async function toolGetStockSnapshot({ symbol, question, token, macro, strikeHint = null }) {
  const researchData = await collectFullStockResearchData({ question, symbolOverride: symbol, token, macro });
  const emptyWeb = { headlines: [], websitesScanned: [] };
  const quant = analyzeStockAndOptionSetup({ researchData, webData: emptyWeb, question });
  const requestedContract = findExactStrikeInChain(researchData.optionChain, strikeHint);
  return { researchData, quant, requestedContract };
}

export async function toolCompareStocks({ symbols, question, token, macro }) {
  const list = symbols.slice(0, 3);
  const results = await Promise.all(
    list.map((sym) => toolGetStockSnapshot({ symbol: sym, question, token, macro }))
  );
  const comparisons = results.map(({ researchData: rd, quant: q }) => ({
    symbol: rd.instrument.symbol,
    name: rd.instrument.name,
    spotPrice: rd.instrument.spotPrice,
    dayChgPct: rd.instrument.dayChgPct,
    rsi1d: rd.timeframes?.d1?.rsi ?? null,
    trend1d: rd.timeframes?.d1?.trend ?? null,
    buyerPct: rd.orderFlow?.buyerPct ?? 50,
    pcr: rd.optionChain?.pcr ?? null,
    impliedMovePct: rd.optionChain?.impliedMovePct ?? null,
    netScore: q.netScore,
    directionVerdict: q.directionVerdict,
    nextDayUpProbPct: q.nextDayUpProbPct,
    nextDayDownProbPct: q.nextDayDownProbPct,
    tradeVerdict: q.tradeVerdict,
    recommendedOption: q.recommendedOption,
  }));
  return { primary: results[0], comparisons };
}

export async function toolScanBudgetOptions({ maxBudgetRs, side, stockOnly, token }) {
  return scanOptionContractsUnderBudget({ maxBudgetRs, side, stockOnly, token });
}

export async function toolSearchLiveWebAndNews({ symbol, companyName, query, extraQueries = [], extraUrls = [] }) {
  const [webData, rssMulti, deepSearch] = await Promise.all([
    scanWebAndNews({ symbol, companyName, question: query, extraUrls }).catch(() => ({ headlines: [], websitesScanned: [] })),
    fetchMultiFeedRssNews({ symbol, companyName, topicQuery: query }).catch(() => ({ sourcesOk: [], headlines: [] })),
    runMultiQueryDeepWebSearch([query, ...extraQueries]).catch(() => ({ ok: false, answers: [], results: [] })),
  ]);

  const mergedHeadlines = [];
  const seen = new Set();
  const pushH = (h) => {
    const t = String(h?.title || "").trim();
    if (!t) return;
    const key = t.toLowerCase().slice(0, 62);
    if (seen.has(key)) return;
    seen.add(key);
    mergedHeadlines.push(h);
  };

  for (const h of webData.headlines || []) pushH(h);
  for (const h of rssMulti.headlines || []) pushH(h);
  for (const h of deepSearch.results || []) pushH(h);

  return {
    websitesScanned: webData.websitesScanned || [],
    rssSourcesOk: rssMulti.sourcesOk || [],
    webSearchOk: Boolean(deepSearch.ok || webData.webSearchOk),
    webSearchAnswers: deepSearch.answers || [],
    webSearchAnswer: deepSearch.answers?.[0]?.answer || "",
    headlines: mergedHeadlines.slice(0, 18),
    moneycontrolCauseSummary: webData.moneycontrolCauseSummary || null,
  };
}
