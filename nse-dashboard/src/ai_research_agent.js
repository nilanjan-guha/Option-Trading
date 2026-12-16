/**
 * Autonomous Free-LLM Quant Research & Live Co-Pilot Agent (ai_research_agent.js)
 *
 * Uses freellmapi (/v1/chat/completions + /v1/search) dynamically based on live backtest failures:
 *  1. Zero hardcoded search topics — bot formulates custom queries from exact current bottlenecks.
 *  2. Performs deep per-(Symbol x Regime) trade forensics (side, hour, setup, buyer flow, IS vs OOS).
 *  3. Invents and mutates rule-based strategies via LLM + forensic hypothesis generation and tests every
 *     candidate strictly against IS & OOS walk-forward 5m historical backtests.
 *  4. Auto-resets/replaces degraded rules and promotes true OOS winners into ai_custom_strategies.json.
 *  5. Provides non-blocking AI Second Opinion verdicts & Trade Management notes in live markets.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  chatJsonWithFreeLLM,
  getAiRouterStatus,
  getAiTelemetry,
  isLlmInCooldown,
  searchWithFreeLLM,
} from "./ai_router.js";
import {
  ALL_STRATEGY_SETUPS,
  getAllStrategyArchetypes,
  sanitizeStrategyGenes,
  upsertCustomArchetype,
} from "./strategy_library.js";
import { getBehaviorLearningContext } from "./market_behavior_learner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const AI_RESEARCH_MEMORY_FILE = path.join(__dirname, "..", "data", "ai_research_memory.json");

let _routerStatusCache = { ts: 0, online: false, status: null };
const _liveVerdictCache = new Map();
const _pendingVerdictJobs = new Set();
const _openAdviceCache = new Map();
const _pendingAdviceJobs = new Set();

export const researchState = {
  isResearching: false,
  phase: "IDLE",
  lastResearchAt: null,
  lastWebResearchAt: null,
  routerOnline: false,
  activeProvider: null,
  activeModel: null,
};

let _aiMemCache = { mtimeMs: 0, data: null };

export function loadAiResearchMemory() {
  try {
    if (fs.existsSync(AI_RESEARCH_MEMORY_FILE)) {
      const stat = fs.statSync(AI_RESEARCH_MEMORY_FILE);
      if (_aiMemCache.data && _aiMemCache.mtimeMs === stat.mtimeMs) {
        return _aiMemCache.data;
      }
      const parsed = JSON.parse(fs.readFileSync(AI_RESEARCH_MEMORY_FILE, "utf8"));
      _aiMemCache = { mtimeMs: stat.mtimeMs, data: parsed };
      return parsed;
    }
  } catch {
    // ignore corrupt memory
  }
  return {
    version: 2,
    updatedAt: null,
    cycleCount: 0,
    totalExperiments: 0,
    promotedExperiments: 0,
    pendingSearchQuery: null,
    webResearch: [],
    bucketBriefs: {},
    experiments: [],
    portfolioResearch: null,
    dailyMarketBrief: null,
    liveVerdicts: [],
  };
}

export function saveAiResearchMemory(mem) {
  try {
    fs.writeFileSync(AI_RESEARCH_MEMORY_FILE, JSON.stringify(mem, null, 2), "utf8");
    const stat = fs.statSync(AI_RESEARCH_MEMORY_FILE);
    _aiMemCache = { mtimeMs: stat.mtimeMs, data: mem };
  } catch {
    // ignore write error
  }
}

async function checkRouterOnline(force = false) {
  if (!force && Date.now() - _routerStatusCache.ts < 20_000) {
    return _routerStatusCache;
  }
  const st = await getAiRouterStatus();
  researchState.routerOnline = st.ok;
  researchState.activeProvider = st.activeProvider;
  researchState.activeModel = st.telemetry?.lastModel || (st.providers?.[0]?.sampleModels?.[0] ?? null);
  _routerStatusCache = { ts: Date.now(), online: st.ok, status: st };
  return _routerStatusCache;
}

/**
 * Extract deep quantitative trade forensics so both LLM & algorithmic agents can pinpoint failure causes.
 */
export function buildBucketForensics(fullTrades = [], isRes = null, oosRes = null, prevRule = null, priorExperiments = [], vaultSummary = null) {
  const bucketTrades = Array.isArray(fullTrades) ? fullTrades : [];
  const summarizeGroup = (arr) => {
    const wins = arr.filter((t) => Number(t.pnl || 0) >= 0).length;
    const netPnl = Number(arr.reduce((s, t) => s + Number(t.pnl || 0), 0).toFixed(2));
    return { trades: arr.length, wins, winRate: arr.length ? Number(((wins / arr.length) * 100).toFixed(1)) : 0, netPnl };
  };

  const bySetup = {};
  const bySide = { CE: [], PE: [] };
  const byHour = { "0915-0930": [], "0930-1130": [], "1130-1315": [], "1315-1525": [] };
  const byExit = {};

  const winMetrics = { bars: [], buyerPct: [], volRatio: [] };
  const lossMetrics = { bars: [], buyerPct: [], volRatio: [] };

  for (const t of bucketTrades) {
    const setup = t.setup || "Unknown";
    if (!bySetup[setup]) bySetup[setup] = [];
    bySetup[setup].push(t);

    const optSide = t.optionType || (String(t.contract || "").endsWith("CE") ? "CE" : "PE");
    if (bySide[optSide]) bySide[optSide].push(t);

    const hhmm = Number(String(t.ts || "").slice(11, 16).replace(":", "")) || 1000;
    if (hhmm < 930) byHour["0915-0930"].push(t);
    else if (hhmm < 1130) byHour["0930-1130"].push(t);
    else if (hhmm < 1315) byHour["1130-1315"].push(t);
    else byHour["1315-1525"].push(t);

    const exitTag = String(t.result || "SL").split(" ")[0];
    byExit[exitTag] = (byExit[exitTag] || 0) + 1;

    const target = Number(t.pnl || 0) >= 0 ? winMetrics : lossMetrics;
    target.bars.push(Number(t.barsHeld || 1));
    if (t.buyerPct != null) target.buyerPct.push(Number(t.buyerPct));
    if (t.volRatio != null) target.volRatio.push(Number(t.volRatio));
  }

  const avg = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null);

  const worstTrades = [...bucketTrades]
    .sort((a, b) => Number(a.pnl || 0) - Number(b.pnl || 0))
    .slice(0, 3)
    .map((t) => ({
      ts: String(t.ts || "").slice(5, 16),
      setup: t.setup,
      contract: t.contract,
      pnl: t.pnl,
      result: t.result,
      bars: t.barsHeld,
      buyerPct: t.buyerPct,
      volRatio: t.volRatio,
    }));

  return {
    totalTrades: bucketTrades.length,
    isSummary: isRes?.totals ? { trades: isRes.totals.totalTrades, netPnl: isRes.totals.netPnl, winRate: isRes.totals.winRate } : null,
    oosSummary: oosRes?.totals ? { trades: oosRes.totals.totalTrades, netPnl: oosRes.totals.netPnl, winRate: oosRes.totals.winRate } : null,
    vaultSummary: vaultSummary || null,
    prevRule: prevRule
      ? {
          id: prevRule.id,
          enabled: prevRule.enabled,
          strikeMode: prevRule.strikeMode,
          rrTarget: prevRule.rrTarget,
          minScore: prevRule.minScore,
          reason: prevRule.reason,
        }
      : null,
    bySetup: Object.fromEntries(Object.entries(bySetup).map(([k, v]) => [k, summarizeGroup(v)])),
    byOptionSide: { CE: summarizeGroup(bySide.CE), PE: summarizeGroup(bySide.PE) },
    bySessionWindow: Object.fromEntries(Object.entries(byHour).map(([k, v]) => [k, summarizeGroup(v)])),
    exitCounts: byExit,
    winAvg: { barsHeld: avg(winMetrics.bars), buyerPct: avg(winMetrics.buyerPct), volRatio: avg(winMetrics.volRatio) },
    lossAvg: { barsHeld: avg(lossMetrics.bars), buyerPct: avg(lossMetrics.buyerPct), volRatio: avg(lossMetrics.volRatio) },
    worstTrades,
    priorRejectedIds: priorExperiments.filter((e) => e.verdict === "REJECTED").slice(0, 10).map((e) => `${e.id}:${e.hypothesis}`),
  };
}

/**
 * Forensic-driven deterministic mutations computed directly from measured failures (never hardcoded constants).
 * Runs even when LLM is in 429 cooldown so self-healing never stops.
 */
export function generateForensicMutations(symbol, regime, forensics, baseCfg, cycleNum = 1) {
  const out = [];
  if (!forensics || forensics.totalTrades < 2) return out;

  const winSetups = Object.entries(forensics.bySetup || {})
    .filter(([, st]) => st.netPnl > 0 || st.winRate >= 50)
    .map(([name]) => name);
  const setupPool = winSetups.length ? winSetups : ALL_STRATEGY_SETUPS.slice(0, 4);

  const cePnl = forensics.byOptionSide?.CE?.netPnl ?? 0;
  const pePnl = forensics.byOptionSide?.PE?.netPnl ?? 0;
  if ((cePnl > 0 && pePnl < -500) || (pePnl > 0 && cePnl < -500)) {
    const dir = cePnl > pePnl ? "BULLISH" : "BEARISH";
    out.push(
      sanitizeStrategyGenes(
        {
          id: `FORENSIC_DIR_${dir}_${symbol}_${regime}`.slice(0, 38),
          label: `Forensic ${dir === "BULLISH" ? "CE-Only" : "PE-Only"} Flow Filter`,
          origin: "FORENSIC_AUTO",
          hypothesis: `Blocked losing ${dir === "BULLISH" ? "PE" : "CE"} side (CE ₹${cePnl} vs PE ₹${pePnl})`,
          allowedSetups: setupPool,
          allowedDirections: dir,
          minScore: Math.max(5, (baseCfg.minScore || 7) - 1),
          rrTarget: regime === "TRENDING" ? 2.8 : 2.1,
          requireVwapSide: true,
        },
        baseCfg
      )
    );
  }

  const openWindow = forensics.bySessionWindow?.["0915-0930"];
  const aftWindow = forensics.bySessionWindow?.["1315-1525"];
  const mornWindow = forensics.bySessionWindow?.["0930-1130"];
  if ((openWindow?.trades >= 2 && openWindow.netPnl < 0) || (mornWindow?.netPnl < 0 && aftWindow?.netPnl > 0)) {
    const sessionFilter = mornWindow?.netPnl < 0 && aftWindow?.netPnl > 0 ? "AFTERNOON_ONLY" : "ALL";
    out.push(
      sanitizeStrategyGenes(
        {
          id: `FORENSIC_TIME_${symbol}_${regime}`.slice(0, 38),
          label: sessionFilter === "AFTERNOON_ONLY" ? "Afternoon Liquidity Edge" : "Post-Open Chop Shield (09:30+)",
          origin: "FORENSIC_AUTO",
          hypothesis: `Avoided opening/morning whipsaw (09:15-09:30 PnL ₹${openWindow?.netPnl ?? 0})`,
          allowedSetups: setupPool,
          sessionFilter,
          avoidOpenMins: 15,
          minScore: 6,
          rrTarget: regime === "TRENDING" ? 2.6 : 2.0,
          requireOptAboveVwap: true,
        },
        baseCfg
      )
    );
  }

  const wBuy = forensics.winAvg?.buyerPct;
  const lBuy = forensics.lossAvg?.buyerPct;
  if (wBuy != null && lBuy != null && wBuy > lBuy + 3) {
    const midBuyer = Math.min(64, Math.max(48, Math.round((wBuy + lBuy) * 0.5)));
    out.push(
      sanitizeStrategyGenes(
        {
          id: `FORENSIC_FLOW_${symbol}_${regime}`.slice(0, 38),
          label: `Option Buyer Flow >=${midBuyer}% Guard`,
          origin: "FORENSIC_AUTO",
          hypothesis: `Winners avg ${wBuy}% buyer flow vs losses ${lBuy}% — enforce >=${midBuyer}% + VWAP`,
          allowedSetups: setupPool,
          minOptBuyerPct: midBuyer,
          minOptVolRatio: 1.0,
          requireOptAboveVwap: true,
          requireVwapSide: true,
          minScore: Math.max(5, Math.min(9, (baseCfg.minScore || 7) - (cycleNum % 2))),
          rrTarget: 2.4,
        },
        baseCfg
      )
    );
  }

  // OOS Regularization candidate: lower RR & cap hold duration when IS>0 but OOS<0
  if ((forensics.isSummary?.netPnl ?? 0) > 0 && (forensics.oosSummary?.netPnl ?? 0) < 0) {
    out.push(
      sanitizeStrategyGenes(
        {
          id: `OOS_CONSERV_REG_${symbol}_${regime}`.slice(0, 38),
          label: "OOS Conservative Regularizer",
          origin: "FORENSIC_AUTO",
          hypothesis: `IS +₹${forensics.isSummary.netPnl} vs OOS ₹${forensics.oosSummary.netPnl}: tighten RR (2.0R) & require EMA/VWAP confluence`,
          allowedSetups: setupPool,
          minScore: 6,
          slAtrMult: 1.35,
          beTriggerR: 1.0,
          trailStepR: 1.5,
          rrTarget: 2.0,
          maxHoldBars: 14,
          requireVwapSide: true,
          requireOptAboveVwap: true,
          strikeMode: "OTM1",
        },
        baseCfg
      )
    );
  }

  return out;
}

/**
 * Dynamically formulate what the bot needs to search based on its exact current weakness (never a fixed topic list!).
 */
function buildDynamicQueryFromWeakness(bottleneck, mem) {
  const prevQueries = new Set((mem.webResearch || []).map((w) => String(w.query || "").toLowerCase()));
  if (mem.pendingSearchQuery && !prevQueries.has(mem.pendingSearchQuery.toLowerCase())) {
    const q = mem.pendingSearchQuery;
    mem.pendingSearchQuery = null;
    saveAiResearchMemory(mem);
    return {
      query: q,
      reasonForSearch: "Bot-generated follow-up research goal from latest LLM portfolio/bucket analysis",
    };
  }

  const sym = bottleneck?.symbol || "NIFTY";
  const reg = bottleneck?.regime || "RANGE";
  const issue = bottleneck?.issue || "negative OOS expectancy";
  const setups = (bottleneck?.losingSetups || []).slice(0, 2).join(" ") || "price action pullback";
  const reasonForSearch = `${sym} ${reg} weakness (${issue})`;
  const candidates = [
    `${sym} 5 minute option buying ${reg.toLowerCase()} strategy avoid ${setups} false breakout`,
    `Indian index options ${sym} ${reg.toLowerCase()} regime buyer flow VWAP ATR stop loss optimization`,
    `${sym} intraday CE PE option scalping filter choppy market ${issue}`,
  ];
  const chosen = candidates.find((c) => !prevQueries.has(c.toLowerCase())) || `${candidates[0]} ${new Date().toISOString().slice(0, 10)}`;
  return { query: chosen, reasonForSearch };
}

/**
 * Dynamically search the web via freellmapi /v1/search based on the bot's real current bottleneck.
 */
export async function runWebStrategyResearch(bottleneck = null, force = false) {
  const router = await checkRouterOnline();
  if (!router.online || isLlmInCooldown()) return null;

  const mem = loadAiResearchMemory();
  const lastMs = mem.webResearch?.[0]?.fetchedAtMs || 0;
  const bottleneckSig = `${bottleneck?.symbol || "ALL"}|${bottleneck?.regime || "ALL"}|${bottleneck?.issue || "GEN"}`;
  if (!force && Date.now() - lastMs < 15 * 60_000 && mem.webResearch?.[0]?.bottleneckSig === bottleneckSig) {
    return mem.webResearch[0];
  }

  const { query, reasonForSearch } = buildDynamicQueryFromWeakness(bottleneck, mem);
  researchState.phase = `BOT SEARCHING: ${query.slice(0, 48)}...`;

  const searchRes = await searchWithFreeLLM(query, {
    maxResults: 5,
    topic: "general",
    includeAnswer: true,
    purpose: `bot-research-${bottleneck?.symbol || "PORTFOLIO"}`,
  });
  if (!searchRes.ok) return null;

  const snippets = (searchRes.results || []).slice(0, 4).map((r) => ({
    title: r.title || "",
    snippet: String(r.snippet || r.content || "").slice(0, 260),
  }));

  const synth = await chatJsonWithFreeLLM({
    purpose: `synthesize-search-${bottleneck?.symbol || "PORTFOLIO"}`,
    systemPrompt:
      "You convert live trading web research findings into concrete, testable rule genes for an Indian index options backtester.",
    userPrompt: JSON.stringify({
      solvingWeakness: reasonForSearch,
      bottleneck,
      query,
      searchAnswer: searchRes.answer,
      snippets,
      availableSetups: ALL_STRATEGY_SETUPS,
      outputSchema: {
        keyTakeaways: ["2-3 concise empirical rules to apply to this bottleneck"],
        suggestedStrategyIdea: {
          id: "UPPER_SNAKE_ID",
          label: "Human readable strategy name",
          hypothesis: "Why this fixes the current weakness OOS",
          allowedSetups: ["subset of availableSetups"],
          allowedDirections: "BOTH | BULLISH | BEARISH",
          sessionFilter: "ALL | MORNING_ONLY | AFTERNOON_ONLY",
          avoidOpenMins: 10,
          minScore: 6,
          minOptBuyerPct: 52,
          requireVwapSide: true,
          rrTarget: 2.3,
          slAtrMult: 1.4,
          maxHoldBars: 16,
          strikeMode: "DYNAMIC_ATM_OTM",
        },
      },
    }),
    maxTokens: 650,
    temperature: 0.3,
  });

  const entry = {
    fetchedAt: new Date().toLocaleString("en-IN"),
    fetchedAtMs: Date.now(),
    bottleneckSig,
    reasonForSearch,
    query,
    engine: searchRes.engine,
    answer: String(searchRes.answer || "").slice(0, 350),
    takeaways: synth.data?.keyTakeaways || snippets.slice(0, 2).map((s) => `${s.title}: ${s.snippet.slice(0, 110)}`),
    suggestedIdea: synth.data?.suggestedStrategyIdea ? sanitizeStrategyGenes(synth.data.suggestedStrategyIdea) : null,
  };

  mem.webResearch = [entry, ...(mem.webResearch || [])].slice(0, 15);
  saveAiResearchMemory(mem);
  researchState.lastWebResearchAt = entry.fetchedAt;
  return entry;
}

/**
 * Use freellmapi + forensic engine to diagnose a specific (Symbol x Regime) bucket and design new strategies.
 */
export async function researchBucketStrategiesWithLLM(symbol, regime, forensics, baseCfg, cycleNum = 1) {
  const localForensics = generateForensicMutations(symbol, regime, forensics, baseCfg, cycleNum);
  const router = await checkRouterOnline();
  if (!router.online || isLlmInCooldown()) {
    return {
      ok: localForensics.length > 0,
      usedLlm: false,
      diagnosis: localForensics.length ? `Forensic auto-diagnosis queued ${localForensics.length} repairs (LLM cooldown/offline)` : null,
      candidates: localForensics,
    };
  }

  const mem = loadAiResearchMemory();
  const webHints = (mem.webResearch || []).slice(0, 2).flatMap((w) => w.takeaways || []).slice(0, 4);
  const behaviorCtx = getBehaviorLearningContext();

  researchState.phase = `LLM RESEARCHING ${symbol} · ${regime}`;
  const res = await chatJsonWithFreeLLM({
    purpose: `research-${symbol}-${regime}`,
    systemPrompt: `You are a Principal Quant Strategist optimizing 5m Indian index option buying (${symbol} in ${regime} regime).
Analyze exact win/loss breakdown and invent strategies that survive BOTH In-Sample AND Out-of-Sample checks (require trades >= 4, IS > 0 AND OOS > 0).
Never repeat priorRejectedIds.`,
    userPrompt: JSON.stringify({
      targetBucket: { symbol, regime },
      cycle: cycleNum,
      forensics,
      webResearchHints: webHints,
      liveBehaviorContext: {
        todaySession: behaviorCtx.todaySession,
        counterfactualStats: behaviorCtx.stats,
        recentLessons: (behaviorCtx.recentLessons || []).slice(0, 6),
      },
      baselineGenes: {
        minScore: baseCfg.minScore,
        slAtrMult: baseCfg.slAtrMult,
        rrTarget: baseCfg.rrTarget,
        strikeMode: baseCfg.strikeMode,
      },
      geneConstraints: {
        allowedSetups: ALL_STRATEGY_SETUPS,
        allowedDirections: ["BOTH", "BULLISH", "BEARISH"],
        sessionFilter: ["ALL", "MORNING_ONLY", "AFTERNOON_ONLY"],
        avoidOpenMins: "0..30",
        minScore: "4..11",
        minOptBuyerPct: "0..70",
        minOptVolRatio: "0..1.8",
        requireOptAboveVwap: "boolean",
        requireOptGreenBar: "boolean",
        requireVwapSide: "boolean",
        requireEmaAlignment: "boolean",
        requireHtfTrendAlign: "boolean",
        useTier2Breakouts: "boolean",
        slAtrMult: "1.0..2.2",
        beTriggerR: "0.9..1.6",
        trailStepR: "1.4..2.8",
        rrTarget: "1.8..4.5",
        maxHoldBars: "6..48",
        strikeMode: ["DYNAMIC_ATM_OTM", "ATM", "OTM1", "OTM2"],
      },
      outputSchema: {
        diagnosis: "Specific 1-2 sentence diagnosis citing exact session/side/setup metrics",
        nextSearchQuery: "1 targeted web search query if additional research would help this bucket",
        candidates: [
          {
            id: "UNIQUE_STRATEGY_ID",
            label: "Short strategy title",
            hypothesis: "Exact failure pattern this fixes and why OOS improves",
            allowedSetups: ["SFP Sweep"],
            allowedDirections: "BOTH",
            sessionFilter: "ALL",
            avoidOpenMins: 10,
            minScore: 6,
            minOptBuyerPct: 52,
            minOptVolRatio: 1.0,
            requireOptAboveVwap: true,
            requireOptGreenBar: false,
            requireVwapSide: true,
            requireEmaAlignment: false,
            requireHtfTrendAlign: false,
            useTier2Breakouts: true,
            slAtrMult: 1.4,
            beTriggerR: 1.15,
            beLockR: 0.25,
            trailStepR: 1.75,
            trailAtrMult: 0.45,
            rrTarget: 2.4,
            maxHoldBars: 18,
            cooldownBars: 8,
            strikeMode: "DYNAMIC_ATM_OTM",
            useKillzones: true,
            useHtfConfluence: true,
          },
        ],
      },
    }),
    maxTokens: 1350,
    temperature: 0.3,
  });

  if (!res.ok || !res.data) {
    return { ok: localForensics.length > 0, usedLlm: false, diagnosis: null, candidates: localForensics };
  }

  const rawCandidates = Array.isArray(res.data.candidates) ? res.data.candidates.slice(0, 3) : [];
  const llmCandidates = rawCandidates.map((c, idx) =>
    sanitizeStrategyGenes(
      {
        ...c,
        id: c.id || `AI_${symbol}_${regime}_C${cycleNum}_${idx + 1}`,
        origin: idx === rawCandidates.length - 1 ? "AI_INVENTED" : "AI_RESEARCH",
      },
      baseCfg
    )
  );

  const latestWebIdea = mem.webResearch?.[0]?.suggestedIdea;
  if (latestWebIdea) {
    llmCandidates.push(sanitizeStrategyGenes({ ...latestWebIdea, origin: "AI_WEB_IDEA" }, baseCfg));
  }

  const combined = [...llmCandidates, ...localForensics];
  const dedup = [];
  const seen = new Set();
  for (const c of combined) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    dedup.push(c);
  }

  mem.bucketBriefs[`${symbol}|${regime}`] = {
    updatedAt: new Date().toLocaleString("en-IN"),
    provider: res.provider,
    model: res.model,
    diagnosis: String(res.data.diagnosis || "Evaluated trade forensics"),
    proposedIds: dedup.map((c) => c.id),
  };
  if (res.data.nextSearchQuery && typeof res.data.nextSearchQuery === "string") {
    mem.pendingSearchQuery = res.data.nextSearchQuery.trim().slice(0, 220);
  }
  saveAiResearchMemory(mem);

  return {
    ok: true,
    usedLlm: true,
    diagnosis: String(res.data.diagnosis || ""),
    provider: res.provider,
    model: res.model,
    candidates: dedup,
  };
}

/**
 * Persist tested research experiments and auto-promote ONLY genuine IS+OOS winners.
 */
export function recordBucketExperiments(symbol, regime, cycleNum, evaluatedList = [], promotedCandId = null) {
  const mem = loadAiResearchMemory();
  const ts = new Date().toLocaleTimeString("en-IN");
  const promotedSet = new Set(Array.isArray(promotedCandId) ? promotedCandId.filter(Boolean) : [promotedCandId].filter(Boolean));
  const aiItems = evaluatedList.filter((e) =>
    ["AI_INVENTED", "AI_RESEARCH", "AI_WEB_IDEA", "FORENSIC_AUTO"].includes(e?.cand?.origin)
  );

  for (const item of aiItems) {
    const isPromoted = Boolean(promotedSet.has(item.cand.id) && item.passing);
    mem.experiments.unshift({
      ts,
      cycle: cycleNum,
      symbol,
      regime,
      id: item.cand.id,
      label: item.cand.label,
      origin: item.cand.origin,
      hypothesis: item.cand.hypothesis || "",
      trades: item.trades || 0,
      winRate: item.winRate || 0,
      profitFactor: item.pf || 0,
      fullPnl: item.fullPnl || 0,
      isPnl: item.isPnl || 0,
      oosPnl: item.oosPnl || 0,
      vaultTrades: item.vaultTrades ?? null,
      vaultWinRate: item.vaultWinRate ?? null,
      vaultPf: item.vaultPf ?? null,
      vaultPnl: item.vaultPnl ?? null,
      verdict: isPromoted ? "PROMOTED" : item.passing ? "PASSED_BACKUP" : "REJECTED",
      genes: {
        setups: item.cand.allowedSetups,
        dir: item.cand.allowedDirections,
        session: item.cand.sessionFilter,
        minBuyer: item.cand.minOptBuyerPct,
        rr: item.cand.rrTarget,
        strike: item.cand.strikeMode,
      },
    });
    mem.totalExperiments = (mem.totalExperiments || 0) + 1;

    if (isPromoted) {
      mem.promotedExperiments = (mem.promotedExperiments || 0) + 1;
      upsertCustomArchetype(item.cand, {
        symbol,
        regime,
        trades: item.trades,
        winRate: item.winRate,
        profitFactor: item.pf,
        fullPnl: item.fullPnl,
        isPnl: item.isPnl,
        oosPnl: item.oosPnl,
        vaultTrades: item.vaultTrades ?? null,
        vaultWinRate: item.vaultWinRate ?? null,
        vaultPf: item.vaultPf ?? null,
        vaultPnl: item.vaultPnl ?? null,
      });
    }
  }

  mem.experiments = mem.experiments.slice(0, 120);
  mem.cycleCount = Math.max(mem.cycleCount || 0, cycleNum);
  mem.updatedAt = new Date().toLocaleString("en-IN");
  saveAiResearchMemory(mem);
  researchState.lastResearchAt = mem.updatedAt;
}

/**
 * Portfolio-level LLM research brief & optional global config hypothesis generator.
 */
export async function runPortfolioResearchSynthesis(playbookPayload, baseCfg, macroContext = {}) {
  const router = await checkRouterOnline();
  if (!router.online || isLlmInCooldown()) return null;

  researchState.phase = "LLM PORTFOLIO META-RESEARCH";
  const behaviorCtx = getBehaviorLearningContext();
  const res = await chatJsonWithFreeLLM({
    purpose: "portfolio-meta-research",
    systemPrompt:
      "You are the Lead Quant Portfolio Manager reviewing this live Indian index options system. Provide an evolving data-grounded synthesis and one bounded config candidate to test.",
    userPrompt: JSON.stringify({
      portfolioTotals: playbookPayload?.portfolioTotals,
      indexSummary: playbookPayload?.indexSummary,
      topLeaderboard: (playbookPayload?.leaderboard || []).slice(0, 6),
      diagnoses: playbookPayload?.diagnoses,
      liveBehaviorContext: {
        todaySession: behaviorCtx.todaySession,
        counterfactualStats: behaviorCtx.stats,
        recentSessions: (behaviorCtx.recentSessions || []).slice(0, 5),
        recentLessons: (behaviorCtx.recentLessons || []).slice(0, 6),
      },
      macro: {
        indiaVix: macroContext?.indiaVix,
        fiiDiiBias: macroContext?.fiiDiiBias,
      },
      currentConfig: {
        minScore: baseCfg.minScore,
        slAtrMult: baseCfg.slAtrMult,
        rrTarget: baseCfg.rrTarget,
        minOptBuyerPct: baseCfg.minOptBuyerPct,
        requireVwapSide: baseCfg.requireVwapSide,
        avoidOpenMins: baseCfg.avoidOpenMins,
      },
      outputSchema: {
        summary: "2-sentence diagnosis citing actual index winners/losers",
        marketRegimeNote: "How VIX & FII/DII should tune entries",
        nextResearchPlan: "Next concrete improvement target",
        nextSearchQuery: "Fresh search query tailored to top bottleneck (optional)",
        globalCandidateConfig: {
          id: "AI_GLOBAL_CAND",
          minScore: 7,
          slAtrMult: 1.4,
          rrTarget: 3.0,
          avoidOpenMins: 5,
          minOptBuyerPct: 50,
          requireVwapSide: true,
        },
      },
    }),
    maxTokens: 700,
    temperature: 0.25,
  });

  if (!res.ok || !res.data) return null;

  const mem = loadAiResearchMemory();
  const candConfig = res.data.globalCandidateConfig
    ? sanitizeStrategyGenes(res.data.globalCandidateConfig, baseCfg)
    : null;

  if (res.data.nextSearchQuery && typeof res.data.nextSearchQuery === "string") {
    mem.pendingSearchQuery = res.data.nextSearchQuery.trim().slice(0, 220);
  }

  const prevSum = mem.portfolioResearch || {};
  const idxSum = playbookPayload?.indexSummary || {};
  const tot = playbookPayload?.portfolioTotals || {};
  const fallbackSummary = Object.entries(idxSum)
    .map(([sym, st]) => `${sym} ${st.netPnl >= 0 ? "+" : ""}₹${st.netPnl} (${st.winRate}% across ${st.trades}T)`)
    .join(" | ");
  const nextSummary = String(
    res.data.summary ||
      res.data.diagnosis ||
      res.data.analysis ||
      res.data.overview ||
      (tot.totalTrades ? `Portfolio ${tot.roiPct >= 0 ? "+" : ""}${tot.roiPct}% ROI (₹${tot.netPnl}): ${fallbackSummary}` : prevSum.summary || "")
  ).trim();
  const nextRegimeNote = String(res.data.marketRegimeNote || res.data.regimeNote || prevSum.marketRegimeNote || "").trim();
  const nextPlan = String(res.data.nextResearchPlan || res.data.nextTarget || prevSum.nextResearchPlan || "").trim();

  mem.portfolioResearch = {
    updatedAt: new Date().toLocaleString("en-IN"),
    provider: res.provider,
    model: res.model,
    summary: nextSummary,
    marketRegimeNote: nextRegimeNote,
    nextResearchPlan: nextPlan,
    customArchetypeCount: getAllStrategyArchetypes().length,
  };
  mem.updatedAt = mem.portfolioResearch.updatedAt;
  saveAiResearchMemory(mem);

  return { brief: mem.portfolioResearch, candConfig };
}

function getTodayIstDate() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function normalizeHeavyweightsForBrief(hw) {
  if (Array.isArray(hw)) return hw.slice(0, 8);
  if (hw && typeof hw === "object") {
    return Object.entries(hw)
      .map(([symbol, q]) => ({
        symbol,
        pChange: Number((q?.pChange ?? 0).toFixed(2)),
        buyPct: q?.buyPct ?? null,
      }))
      .slice(0, 8);
  }
  return [];
}

export function isDailyBriefStale(brief, macroContext = {}, todayIst = getTodayIstDate()) {
  if (!brief || !brief.headline) return true;
  const briefDate =
    brief.date ||
    (brief.updatedAtMs ? new Date(brief.updatedAtMs).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : "");
  if (briefDate !== todayIst) return true;
  if (brief.fiiDiiDate && macroContext?.fiiDiiDate && brief.fiiDiiDate !== macroContext.fiiDiiDate) return true;
  if (brief.fiiDiiBias && macroContext?.fiiDiiBias && brief.fiiDiiBias !== macroContext.fiiDiiBias) return true;
  return false;
}

function buildDynamicBriefFromMacro(macroContext = {}, playbookPayload = null, todayIst = getTodayIstDate()) {
  const fiiNet = macroContext?.fiiDiiTotalNet != null ? Number(macroContext.fiiDiiTotalNet) : null;
  const fiiBias = macroContext?.fiiDiiBias || null;
  const fiiDate = macroContext?.fiiDiiDate || null;
  const gift = macroContext?.giftNifty || null;
  const vix = macroContext?.indiaVix != null ? Number(macroContext.indiaVix) : null;
  const vixChg = Number(macroContext?.vixChangePct ?? 0);
  const mc = macroContext?.moneycontrolNews || null;

  let dirScore = 0;
  if (fiiBias === "BULLISH") dirScore += 1;
  else if (fiiBias === "BEARISH") dirScore -= 1;
  if (gift?.pChange >= 0.2) dirScore += 1;
  else if (gift?.pChange <= -0.2) dirScore -= 1;
  if (mc?.sentimentBias === "BULLISH") dirScore += 1;
  else if (mc?.sentimentBias === "BEARISH") dirScore -= 1;
  if (vixChg >= 4) dirScore -= 1;
  else if (vixChg <= -3) dirScore += 1;

  const bias = dirScore >= 2 ? "BULLISH" : dirScore <= -2 ? "BEARISH" : "SELECTIVE_RANGE";
  const parts = [];
  if (fiiBias && fiiNet != null) {
    parts.push(`FII/DII ${fiiBias} ${fiiNet >= 0 ? "+" : "-"}₹${Math.abs(Math.round(fiiNet)).toLocaleString("en-IN")}Cr`);
  }
  if (gift?.last > 0) {
    parts.push(`GIFT ${Math.round(gift.last).toLocaleString("en-IN")} (${gift.pChange >= 0 ? "+" : ""}${gift.pChange}%)`);
  }
  if (vix != null) {
    parts.push(`VIX ${vix.toFixed(2)} (${vixChg >= 0 ? "+" : ""}${vixChg.toFixed(1)}%)`);
  }
  if (mc?.sentimentBias) parts.push(`MC ${mc.sentimentBias}`);

  const topSetup = (playbookPayload?.leaderboard || []).find((x) => x.enabled);
  return {
    date: todayIst,
    updatedAt: new Date().toLocaleTimeString("en-IN"),
    updatedAtMs: Date.now(),
    provider: "live-macro-synthesizer",
    model: "dynamic-flow",
    isFallback: true,
    fiiDiiDate: fiiDate,
    fiiDiiBias: fiiBias,
    headline: parts.length ? parts.join(" · ") : `Live Macro Scan Active (${todayIst})`,
    bias,
    fiiDiiTakeaway: fiiNet != null ? `${fiiDate || todayIst} institutional combined net ${fiiNet >= 0 ? "+" : "-"}₹${Math.abs(fiiNet).toFixed(0)}Cr.` : "",
    indexPreference: topSetup ? `Top edge: ${topSetup.setup || topSetup.id}` : "",
    riskWarning: Math.abs(vixChg) >= 4 ? `Elevated VIX shift (${vixChg >= 0 ? "+" : ""}${vixChg.toFixed(1)}%) — size cautiously.` : "",
  };
}

export function getFreshDailyMarketBrief(macroContext = {}, playbookPayload = null) {
  const todayIst = getTodayIstDate();
  const mem = loadAiResearchMemory();
  if (!isDailyBriefStale(mem.dailyMarketBrief, macroContext, todayIst)) {
    return mem.dailyMarketBrief;
  }
  const fresh = buildDynamicBriefFromMacro(macroContext, playbookPayload, todayIst);
  mem.dailyMarketBrief = fresh;
  saveAiResearchMemory(mem);
  return fresh;
}

/**
 * Generate Daily AI Market & Institutional Flow Brief (cached 15 mins).
 */
export async function generateDailyMarketBriefWithLLM(macroContext = {}, playbookPayload = null, force = false) {
  const todayIst = getTodayIstDate();
  const mem = loadAiResearchMemory();
  const prev = mem.dailyMarketBrief;
  const prevMs = prev?.updatedAtMs || 0;
  const stale = isDailyBriefStale(prev, macroContext, todayIst);

  if (!force && !stale && !prev?.isFallback && Date.now() - prevMs < 15 * 60_000) {
    return prev;
  }

  const router = await checkRouterOnline();
  if (!router.online || isLlmInCooldown()) {
    if (!stale && Date.now() - prevMs < 60_000) return prev;
    const dynamicBrief = buildDynamicBriefFromMacro(macroContext, playbookPayload, todayIst);
    mem.dailyMarketBrief = dynamicBrief;
    saveAiResearchMemory(mem);
    return dynamicBrief;
  }

  const behaviorCtx = getBehaviorLearningContext();
  const hwList = normalizeHeavyweightsForBrief(macroContext?.heavyweights);
  const res = await chatJsonWithFreeLLM({
    purpose: "daily-market-brief",
    systemPrompt:
      "You are an Indian Index Options Desk Strategist summarizing FII/DII flows, constituents, VIX, GIFT Nifty, Moneycontrol news, and winning backtest setups.",
    userPrompt: JSON.stringify({
      dateIst: todayIst,
      fiiDiiDate: macroContext?.fiiDiiDate,
      fiiDiiBias: macroContext?.fiiDiiBias,
      fiiDiiTotalNet: macroContext?.fiiDiiTotalNet,
      fiiNet: macroContext?.fiiNet,
      diiNet: macroContext?.diiNet,
      indiaVix: macroContext?.indiaVix,
      vixChangePct: macroContext?.vixChangePct,
      giftNifty: macroContext?.giftNifty ? { last: macroContext.giftNifty.last, pChange: macroContext.giftNifty.pChange } : null,
      moneycontrolNews: macroContext?.moneycontrolNews ? { bias: macroContext.moneycontrolNews.sentimentBias, score: macroContext.moneycontrolNews.newsScore, headline: macroContext.moneycontrolNews.topHeadline } : null,
      heavyweights: hwList,
      liveSessionBehavior: behaviorCtx.todaySession,
      counterfactualAccuracy: behaviorCtx.stats,
      topPlaybookSetups: (playbookPayload?.leaderboard || []).filter((x) => x.enabled).slice(0, 5),
      outputSchema: {
        headline: "Short 8-12 word headline reflecting today's exact real flows",
        bias: "BULLISH | BEARISH | SELECTIVE_RANGE",
        fiiDiiTakeaway: "1 short sentence on FII/DII flow impact",
        indexPreference: "Which index looks cleanest right now and why",
        riskWarning: "1 short risk guard note",
      },
    }),
    maxTokens: 380,
    temperature: 0.25,
  });

  if (!res.ok || !res.data) {
    if (!stale) return prev;
    const dynamicBrief = buildDynamicBriefFromMacro(macroContext, playbookPayload, todayIst);
    mem.dailyMarketBrief = dynamicBrief;
    saveAiResearchMemory(mem);
    return dynamicBrief;
  }

  const brief = {
    date: todayIst,
    updatedAt: new Date().toLocaleTimeString("en-IN"),
    updatedAtMs: Date.now(),
    provider: res.provider,
    model: res.model,
    isFallback: false,
    fiiDiiDate: macroContext?.fiiDiiDate || null,
    fiiDiiBias: macroContext?.fiiDiiBias || null,
    headline: String(res.data.headline || ""),
    bias: String(res.data.bias || "SELECTIVE_RANGE"),
    fiiDiiTakeaway: String(res.data.fiiDiiTakeaway || ""),
    indexPreference: String(res.data.indexPreference || ""),
    riskWarning: String(res.data.riskWarning || ""),
  };

  mem.dailyMarketBrief = brief;
  saveAiResearchMemory(mem);
  return brief;
}

/**
 * Non-blocking Live Signal Co-Pilot ("AI Second Opinion").
 */
export function getLiveSignalVerdictAsync(signal, macroContext = {}) {
  if (!signal || !signal.has_trade) return null;
  const sigKey = `${signal.symbol}|${signal.strike}|${signal.option_type}|${signal.setup}|${signal.score}`;
  const cached = _liveVerdictCache.get(sigKey);
  if (cached && Date.now() - cached.ts < 60_000) {
    return cached.verdict;
  }

  if (!cached && !_pendingVerdictJobs.has(sigKey) && !isLlmInCooldown()) {
    _pendingVerdictJobs.add(sigKey);
    (async () => {
      try {
        const router = await checkRouterOnline();
        if (!router.online || isLlmInCooldown()) return;
        const res = await chatJsonWithFreeLLM({
          purpose: `live-verdict-${signal.symbol}`,
          systemPrompt:
            "You are a fast Indian option buying risk manager. Evaluate if this live setup is high-conviction or a trap.",
          userPrompt: JSON.stringify({
            signal: {
              symbol: signal.symbol,
              contract: `${signal.strike} ${signal.option_type}`,
              setup: signal.setup,
              regime: signal.regime,
              trend: signal.trend,
              score: signal.score,
              entry: signal.entry,
              sl: signal.sl,
              tp1: signal.tp1,
              buyerPct: signal.buyerPct,
              volRatio: signal.volRatio,
              fakeMoveRisk: signal.fakeMoveRisk,
              greeks: signal.greeks,
              playbookRank: signal.playbookRank,
              pcr: signal.pcr,
              reason: signal.reason,
            },
            macro: {
              indiaVix: macroContext?.indiaVix,
              fiiDiiBias: macroContext?.fiiDiiBias,
              constituents: macroContext?.constituents?.[signal.symbol]?.futureMoveSummary,
            },
            outputSchema: {
              verdict: "STRONG_BUY | BUY | CAUTION | AVOID",
              confidence: 78,
              summary: "Concise 1-sentence reason referencing flow/constituents/rank",
              riskNote: "Key level or trap to watch",
            },
          }),
          maxTokens: 250,
          temperature: 0.2,
        });

        if (res.ok && res.data) {
          const v = {
            verdict: String(res.data.verdict || "BUY").toUpperCase(),
            confidence: Number(res.data.confidence || 70),
            summary: String(res.data.summary || ""),
            riskNote: String(res.data.riskNote || ""),
            provider: res.provider,
            model: res.model,
            updatedAt: new Date().toLocaleTimeString("en-IN"),
          };
          _liveVerdictCache.set(sigKey, { ts: Date.now(), verdict: v });

          const mem = loadAiResearchMemory();
          mem.liveVerdicts = [
            { contract: `${signal.symbol} ${signal.strike} ${signal.option_type}`, setup: signal.setup, ...v },
            ...(mem.liveVerdicts || []).filter((x) => x.contract !== `${signal.symbol} ${signal.strike} ${signal.option_type}`),
          ].slice(0, 15);
          saveAiResearchMemory(mem);
        }
      } catch {
        // never fail live path
      } finally {
        _pendingVerdictJobs.delete(sigKey);
      }
    })();
  }

  return cached?.verdict || null;
}

/**
 * Non-blocking AI Active Position Advisor (runs every ~90s while a trade is OPEN).
 */
export function getOpenTradeAdviceAsync(activeTrade, macroContext = {}) {
  if (!activeTrade || activeTrade.status !== "OPEN") return null;
  const pnlBucket = Math.round(Number(activeTrade.pnlPct || 0) / 5) * 5;
  const key = `${activeTrade.id}|${pnlBucket}`;
  const lastByTrade = _openAdviceCache.get(activeTrade.id);
  if (lastByTrade && Date.now() - lastByTrade.ts < 90_000) {
    return lastByTrade.advice;
  }

  if (!_pendingAdviceJobs.has(activeTrade.id) && !isLlmInCooldown()) {
    _pendingAdviceJobs.add(activeTrade.id);
    (async () => {
      try {
        const router = await checkRouterOnline();
        if (!router.online || isLlmInCooldown()) return;
        const res = await chatJsonWithFreeLLM({
          purpose: `manage-open-${activeTrade.symbol}`,
          systemPrompt:
            "You manage open Indian index option-buyer positions. Advise holding runners, tightening trail, or caution on stalling flow.",
          userPrompt: JSON.stringify({
            contract: activeTrade.contract,
            setup: activeTrade.setup,
            entry: activeTrade.entry,
            currentLtp: activeTrade.currentLtp,
            sl: activeTrade.sl,
            tp1: activeTrade.tp1,
            pnlPct: activeTrade.pnlPct,
            lotPnl: activeTrade.lotPnl,
            orderFlow: activeTrade.orderFlow,
            trailNote: activeTrade.trailNote,
            fiiDiiBias: macroContext?.fiiDiiBias,
            outputSchema: {
              stance: "HOLD_RUNNER | TRAIL_TIGHT | BOOK_PARTIAL | EXIT_WARNING",
              note: "Short 1-sentence management guidance",
            },
          }),
          maxTokens: 180,
          temperature: 0.2,
        });
        if (res.ok && res.data) {
          const advice = {
            stance: String(res.data.stance || "HOLD_RUNNER"),
            note: String(res.data.note || ""),
            model: res.model,
            updatedAt: new Date().toLocaleTimeString("en-IN"),
          };
          _openAdviceCache.set(activeTrade.id, { ts: Date.now(), key, advice });
        }
      } catch {
        // ignore
      } finally {
        _pendingAdviceJobs.delete(activeTrade.id);
      }
    })();
  }

  return lastByTrade?.advice || null;
}

/**
 * Snapshot payload for GET /api/ai/research
 */
export async function getAiResearchSnapshot() {
  const status = await getAiRouterStatus();
  researchState.routerOnline = status.ok;
  researchState.activeProvider = status.activeProvider;
  researchState.activeModel = status.telemetry?.lastModel || (status.providers?.[0]?.sampleModels?.[0] ?? null);
  const mem = loadAiResearchMemory();
  return {
    router: status,
    state: {
      ...researchState,
      routerOnline: status.ok,
      activeProvider: status.activeProvider,
      activeModel: researchState.activeModel,
    },
    telemetry: getAiTelemetry(),
    behavior: getBehaviorLearningContext(),
    customStrategies: getAllStrategyArchetypes().filter((s) => s.origin === "AI_INVENTED" || s.origin === "FORENSIC_AUTO"),
    memory: mem,
  };
}
