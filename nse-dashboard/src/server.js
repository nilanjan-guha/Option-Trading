import express from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  fetchIntradayCandles,
  getMarketTrendBias,
  analyzeIntradaySignal,
  calcRealNseOptionCharges,
  enrichOptionChainWithFlow,
  classifyOptionSellingPressure,
  loadStrategyConfig,
  precomputeIndicators,
  roundTick,
  saveStrategyConfig,
} from "./trading/strategy.js";
import { analyzeConstituentsForIndex, resolveIndexConstituents } from "./market/constituents.js";
import { resolveIndexFuturesContracts } from "./market/futures_flow.js";
import {
  analyze5mFootprint,
  analyzeOrderBookDepth,
  analyzeSubBarFootprint,
  buildUnifiedOrderFlowIntel,
} from "./market/order_flow_footprint.js";
import { loadStrategyPlaybook } from "./trading/strategy_library.js";
import { hasPendingVaultWork, loadVaultManifest, runVaultBatch, vaultState } from "./trading/historical_vault.js";
import { learnerState, loadDatasetFromDisk, loadLearnedPatterns, recordLiveTradeMemory, runDeepLearningCycle, startAutonomousLoop } from "./learning/learner.js";
import { benchmarkLocalOllama, chatWithFreeLLM, getAiRouterQueueMetrics, getAiRouterStatus, getAiTelemetry, setAiEventListener } from "./core/ai_router.js";
import {
  applyPatchById,
  askAutomationAgent,
  clearAgentChatHistory,
  clearAutonomousDialogue,
  deleteMemoryItem,
  getAgentChatHistory,
  getApprovalsSnapshot,
  getAutomationSnapshot,
  getDialogueSnapshot,
  getLastEvalReport,
  getLifecycleSnapshot,
  getOperatorToken,
  getPatchSnapshot,
  isAllowedOrigin,
  isLoopbackIp,
  listMemoryItems,
  listRegisteredTools,
  markJobEnd,
  markJobStart,
  proposePatchWithRag,
  recordRuntimeEvent,
  redactSecrets,
  requestApproval,
  requireOperatorAuth,
  resolveApproval,
  rollbackPatchById,
  runAgentEvaluationSuite,
  runAutonomousDialogueStep,
  runRagDiagnosisCycle,
  setAutoApplySafe,
  setAutoRestartEnabled,
  setAutonomousDialogueEnabled,
  startAutomationAgents,
  triggerGracefulRestart,
  upsertMemoryItem,
} from "./automation_agents/index.js";
import {
  applyApprovedChampionConfig,
  approveAndLandEngineeringTask,
  cancelEngineeringTask,
  createOrMergeVerifiedPr,
  getActiveBuildInfo,
  getChampionSummary,
  getStrategyCatalogSummary,
  getExecutableStrategy,
  deepDomainInternetResearch,
  getVectorRagStats,
  hybridRagSearch,
  loadVaultCandlesForBacktest,
  recordStrategyBacktestSummary,
  rollbackStrategyVersion,
  runCandleBacktest,
  runWalkForwardBacktest,
  syncCodebaseToVectorRag,
  toggleStrategyEnabled,
  appendToJsonShard,
  getEngineeringRecoverySnapshot,
  getEngineeringTask,
  getGitContext,
  getGitSyncStatus,
  getLatestMlReport,
  getSkillRegistrySummary,
  getWholeProjectIndexStats,
  matchSkillsForTask,
  readGsdPlanningState,
  reviewRecentWorkspaceDiff,
  runSeverityCodeReview,
  syncGsdPlanningState,
  triggerMlRetrainIfNeeded,
  handleTaskFollowupMessage,
  listDeployments,
  listEngineeringTasks,
  listMcpTools,
  loadTaskEvents,
  mintSseEventToken,
  pauseEngineeringTask,
  prepareFeatureBranchPr,
  recordLivePaperOutcomeForActiveChallengers,
  getMarketSnapshot,
  registerTradingRuntimeAccessors,
  resumeEngineeringTask,
  retryFailedTaskStep,
  rollbackChampionConfig,
  rollbackDeployment,
  rollbackEngineeringTask,
  safeGitFetch,
  startNewEngineeringTask,
  subscribeTaskSse,
  verifyActiveDeploymentOnBoot,
  verifyOperatorTokenCandidate,
  verifySseEventToken,
} from "./agent_platform/index.js";
import {
  cancelWorkforceJob,
  delegateWorkforceTask,
  dismissDynamicSpecialist,
  dispatchEngineeringWorkflow,
  dispatchHealthAuditWorkflow,
  dispatchMarketIntelligenceWorkflow,
  dispatchStrategyDiscoveryWorkflow,
  dispatchTeamMeetingWorkflow,
  emergencyStopWorkforce,
  enqueueWorkforceJob,
  getAutopilotStatus,
  getFullStrategyRegistrySnapshot,
  getGlobalMarketScan,
  getEndToEndSignalSnapshot,
  dispatchTradeAlert,
  evaluateShadowPaperTradesTick,
  generateEodReportCard,
  generateLiveMarketTradeBrief,
  getAlertChannelStatus,
  getCognitiveBrainSnapshot,
  getIntelligenceTrackerSnapshot,
  getLatestEodReportCard,
  getLatestWeakBucketRehabReport,
  getShadowTradingSnapshot,
  runBrainConsolidationCycle,
  runWeakBucketRehabScan,
  getLearningSnapshot,
  getOfficeHuddleStatus,
  getOfficeStudioState,
  getRecentWorkforceEvents,
  getWorkflowContinuationSnapshot,
  getWorkforceSnapshot,
  handleTradeClosedWithLoss,
  hireAndOnboardSpecialist,
  listAgentMessages,
  listDynamicAgents,
  listIntelligenceLedger,
  listLossInvestigations,
  MISSION_CHARTER,
  pauseAllWorkforce,
  pauseDepartment,
  pauseEmployee,
  pauseWorkforceJob,
  rejectOrCorrectLesson,
  resumeAllRemainingWorkflows,
  resumeAllWorkforce,
  resumeDepartment,
  resumeEmployee,
  resumeWorkforceJob,
  retrieveWorkforceMemories,
  retryWorkforceJob,
  runAgentStrategyImprovementCycle,
  runAutonomousSignalWatch,
  runAutopilotTick,
  runEvidenceBasedLearningCycle,
  runOfficeHuddleRound,
  runOfficeStudioUpgradeCycle,
  selectBestStrategyForMarket,
  setAutopilotEnabled,
  updateOfficeStudioConfig,
  setOfficeHuddleEnabled,
  startOfficeHuddleScheduler,
  startWorkforceScheduler,
  stopEmployeeActiveJobs,
  subscribeWorkforceSse,
  verifyEmployeeLesson,
} from "./workforce/index.js";
import {
  generateDailyMarketBriefWithLLM,
  getAiResearchSnapshot,
  getFreshDailyMarketBrief,
  getLiveSignalVerdictAsync,
  getOpenTradeAdviceAsync,
  loadAiResearchMemory,
  researchState,
  runWebStrategyResearch,
} from "./learning/ai_research_agent.js";
import {
  evaluateCounterfactualOutcomes,
  getBehaviorLearningContext,
  observeLiveMarketSnapshot,
  recordCounterfactualEvent,
  recordPreMoveWatchEvent,
} from "./learning/market_behavior_learner.js";
import {
  fetchGlobalMacroCues,
  fetchParticipantOiData,
  getCachedGiftNifty,
  getCachedParticipantOi,
  getExpectedPostCloseDate,
  getGapSnapshotForUi,
  getGapWindowState,
  getVaultCandleProbabilityStats,
  runDeepGapScan,
  updateIntradayGapPreview,
  verifyPendingGapPrediction,
} from "./market/gap_predictor.js";
import {
  getTimingRadarForUi,
  observeKeyTimingsInScanner,
  verifyPendingTimingSnapshots,
} from "./market/timing_watcher.js";
import { getGrowwSnapshotForUi, syncGrowwAccountSnapshot } from "./market/groww.js";
import { fetchMoneycontrolMarketNews, getCachedMoneycontrolNews } from "./market/moneycontrol_news.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getUpstoxToken() {
  if (process.env.UPSTOX_ACCESS_TOKEN) return process.env.UPSTOX_ACCESS_TOKEN;
  try {
    const envPath = path.resolve(__dirname, "..", "..", ".env");
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*UPSTOX_ACCESS_TOKEN\s*=\s*(.+)\s*$/);
      if (m) return m[1].trim().replace(/^["']|["']$/g, "");
    }
  } catch {
    // ignore
  }
  return "";
}
const app = express();
app.use(
  cors({
    origin(origin, cb) {
      if (isAllowedOrigin(origin)) return cb(null, true);
      const err = new Error("Origin not allowed by dashboard CORS policy");
      err.status = 403;
      return cb(err);
    },
    allowedHeaders: ["Content-Type", "Authorization", "x-agent-token"],
  })
);
app.use((err, _req, res, next) => {
  if (err && err.status === 403) {
    return res.status(403).json({ success: false, error: err.message });
  }
  return next(err);
});
app.use(express.json());

const PORT = Number(process.env.PORT || 5002);
const HOST = process.env.HOST || "127.0.0.1";
const NSE_MCP_ENTRY = path.resolve(__dirname, "..", "..", "nse-mcp", "dist", "index.js");

let mcpClient = null;
let mcpTransport = null;
let _mcpConnectingPromise = null;

async function closeMcpClientQuietly() {
  const c = mcpClient;
  const t = mcpTransport;
  mcpClient = null;
  mcpTransport = null;
  try { await c?.close?.(); } catch { /* ignore */ }
  try { await t?.close?.(); } catch { /* ignore */ }
}

async function getMcpClient() {
  if (mcpClient) return mcpClient;
  if (_mcpConnectingPromise) return _mcpConnectingPromise;
  _mcpConnectingPromise = (async () => {
    const transport = new StdioClientTransport({
      command: "node",
      args: [NSE_MCP_ENTRY],
    });
    const client = new Client({ name: "nse-dashboard", version: "1.0.0" });
    await client.connect(transport);
    mcpClient = client;
    mcpTransport = transport;
    return mcpClient;
  })().finally(() => {
    _mcpConnectingPromise = null;
  });
  return _mcpConnectingPromise;
}

async function callNseTool(name, args = {}) {
  try {
    const client = await getMcpClient();
    const res = await Promise.race([
      client.callTool({ name, arguments: args }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("NSE MCP timeout")), 4500)),
    ]);
    const text = res?.content?.[0]?.text;
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } catch (err) {
    await closeMcpClientQuietly();
    throw err;
  }
}

let _mktStatusCache = { ts: 0, data: null };

function computeIstMarketStatusFallback() {
  const istUs = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const day = istUs.getDay();
  const hhmm = istUs.getHours() * 100 + istUs.getMinutes();
  const isWeekday = day >= 1 && day <= 5;
  const status = isWeekday && hhmm >= 915 && hhmm <= 1530 ? "Open" : isWeekday && hhmm >= 900 && hhmm < 915 ? "Pre-Open" : "Closed";
  return { marketState: [{ market: "Capital Market", marketStatus: status, source: "IST Schedule" }] };
}

app.get("/api/market-status", async (_req, res) => {
  if (_mktStatusCache.data && Date.now() - _mktStatusCache.ts < 45_000) {
    return res.json({ success: true, data: _mktStatusCache.data, timestamp: new Date().toLocaleTimeString("en-IN") });
  }
  try {
    const data = await Promise.race([
      callNseTool("get_market_status"),
      new Promise((_, rej) => setTimeout(() => rej(new Error("NSE status timeout")), 2200)),
    ]);
    if (data?.marketState?.length) {
      _mktStatusCache = { ts: Date.now(), data };
      return res.json({ success: true, data, timestamp: new Date().toLocaleTimeString("en-IN") });
    }
  } catch {
    // fallback to deterministic IST market hours if NSE blocks/times out
  }
  const fb = computeIstMarketStatusFallback();
  _mktStatusCache = { ts: Date.now(), data: fb };
  res.json({ success: true, data: fb, timestamp: new Date().toLocaleTimeString("en-IN") });
});

async function fetchYahooIndex(yahooSym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=1d&range=2d`;
  const r = await fetch(url, {
    signal: AbortSignal.timeout(5000),
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
  });
  if (!r.ok) return null;
  const json = await r.json();
  const meta = json?.chart?.result?.[0]?.meta;
  if (!meta) return null;
  const last = Number(meta.regularMarketPrice ?? 0);
  const prev = Number(meta.chartPreviousClose ?? meta.previousClose ?? last);
  const change = last - prev;
  const pChange = prev > 0 ? (change / prev) * 100 : 0;
  return { last, change, pChange };
}

function getPairs() {
  return loadStrategyConfig().pairs || [];
}

function getPair(symbol) {
  const sym = String(symbol || "").toUpperCase().trim();
  const pairs = getPairs();
  return pairs.find((p) => p.symbol === sym) || pairs[0];
}

app.get("/api/config", (_req, res) => {
  res.json({ success: true, config: loadStrategyConfig() });
});

const MACRO_INSTRUMENTS = {
  VIX: "NSE_INDEX|India VIX",
};

let _macroCache = { ts: 0, constTs: 0, indices: {}, vix: null, vixChgPct: 0, heavyweights: [], constituents: {}, lastError: null };

async function fetchUpstoxLiveQuotes(pairs, token, extraKeys = []) {
  const allPairs = getPairs();
  const targetPairs = pairs?.length ? pairs : allPairs;
  if (!token || !targetPairs.length) return {};
  const extraList = extraKeys.filter(Boolean);
  const extraSig = extraList.join(",");
  const now = Date.now();
  const constDue = now - (_macroCache.constTs || 0) >= 8_000;
  if (now - _macroCache.ts < 1200 && Object.keys(_macroCache.indices).length && (!extraSig || _macroCache.extraSig === extraSig)) {
    return _macroCache.indices;
  }

  const constData = await resolveIndexConstituents(allPairs).catch(() => ({ bySymbol: {}, allKeys: [] }));
  const idxKeys = allPairs.map((p) => p.instrument_key).filter(Boolean);
  const includeConsts = constDue || !Object.keys(_macroCache.constituents || {}).length;
  const allKeyArr = [
    ...new Set([
      ...idxKeys,
      ...Object.values(MACRO_INSTRUMENTS),
      ...(includeConsts ? constData.allKeys || [] : []),
      ...extraList,
    ]),
  ];
  if (!allKeyArr.length) return {};

  try {
    const chunks = [];
    for (let i = 0; i < allKeyArr.length; i += 95) {
      chunks.push(allKeyArr.slice(i, i + 95));
    }

    let apiErr = null;
    const chunkResults = await Promise.all(
      chunks.map(async (chunk) => {
        const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(chunk.join(","))}`;
        const r = await fetch(url, {
          headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) {
          apiErr = `Upstox Quotes HTTP ${r.status}`;
          return {};
        }
        return (await r.json())?.data || {};
      })
    );

    const out = { ..._macroCache.indices };
    let vix = _macroCache.vix;
    let vixChgPct = _macroCache.vixChgPct;

    for (const data of chunkResults) {
      for (const val of Object.values(data)) {
        if (!val?.instrument_token) continue;
        const last = Number(val.last_price ?? 0);
        const change = val.net_change != null ? Number(val.net_change) : (last - Number(val.ohlc?.close || last));
        const prev = last - change;
        const pChange = prev > 0 ? (change / prev) * 100 : 0;
        const parsed = {
          last,
          change,
          pChange,
          open: Number(val.ohlc?.open ?? last),
          high: Number(val.ohlc?.high ?? last),
          low: Number(val.ohlc?.low ?? last),
          avgPrice: Number(val.average_price ?? last),
          volume: Number(val.volume ?? 0),
          tbq: Number(val.total_buy_quantity ?? 0),
          tsq: Number(val.total_sell_quantity ?? 0),
        };
        out[val.instrument_token] = parsed;

        if (val.instrument_token === MACRO_INSTRUMENTS.VIX) {
          vix = last;
          vixChgPct = Number(pChange.toFixed(2));
        }
      }
    }

    // Preserve and update ALL configured pairs in constituents (never overwrite with just 1 pair)
    const constituents = { ...(_macroCache.constituents || {}) };
    if (includeConsts) {
      for (const p of allPairs) {
        const stockList = constData.bySymbol?.[p.symbol] || [];
        constituents[p.symbol] = analyzeConstituentsForIndex(p.symbol, stockList, out, out[p.instrument_key]);
      }
    }
    const primarySym = allPairs[0]?.symbol;
    const dynamicHeavyweights = constituents[primarySym]?.topHeavyweights || _macroCache.heavyweights || [];

    _macroCache = {
      ts: now,
      constTs: includeConsts ? now : _macroCache.constTs || 0,
      extraSig: extraSig || _macroCache.extraSig || "",
      indices: out,
      vix,
      vixChgPct,
      heavyweights: dynamicHeavyweights,
      constituents,
      lastError: apiErr,
    };
    return out;
  } catch (err) {
    _macroCache.lastError = err?.message || "Upstox quote fetch failed";
    return _macroCache.indices || {};
  }
}

let _fiiCache = { ts: 0, raw: null };

function readLocalFiiDii() {
  try {
    const localLatest = path.resolve(__dirname, "..", "..", "fii-dii-activity-api", "data", "latest.json");
    if (fs.existsSync(localLatest)) {
      return JSON.parse(fs.readFileSync(localLatest, "utf8"));
    }
  } catch {
    // ignore
  }
  return null;
}

function parseNumClean(v, fallback = 0) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(String(v).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : fallback;
}

function parseNextDataJson(html) {
  const m = String(html || "").match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m?.[1]) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

function parseNseFiiDate(dStr) {
  const s = String(dStr || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (!m) return "";
  const months = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };
  const mm = months[m[2]];
  return mm ? `${m[3]}-${mm}-${m[1].padStart(2, "0")}` : "";
}

async function fetchLiveNseFiiDii() {
  try {
    const r = await fetch("https://www.nseindia.com/api/fiidiiTradeReact", {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!r.ok) return null;
    const rows = await r.json().catch(() => null);
    if (!Array.isArray(rows) || !rows.length) return null;
    const fii = rows.find((x) => String(x.category || "").toUpperCase().includes("FII"));
    const dii = rows.find((x) => String(x.category || "").toUpperCase().includes("DII"));
    const dateIso = parseNseFiiDate(fii?.date || dii?.date);
    if (!dateIso) return null;
    return {
      date: dateIso,
      source: "nseindia",
      equity: {
        fii_buy: parseNumClean(fii?.buyValue),
        fii_sell: parseNumClean(fii?.sellValue),
        fii_net: parseNumClean(fii?.netValue),
        dii_buy: parseNumClean(dii?.buyValue),
        dii_sell: parseNumClean(dii?.sellValue),
        dii_net: parseNumClean(dii?.netValue),
      },
    };
  } catch {
    return null;
  }
}

async function fetchGrowwFiiDii() {
  try {
    const r = await fetch("https://groww.in/fii-dii-data", {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!r.ok) return null;
    const html = await r.text();
    const nextData = parseNextDataJson(html);
    const list = nextData?.props?.pageProps?.initialData;
    if (!Array.isArray(list) || !list.length) return null;
    const sorted = [...list].filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(String(x?.date || ""))).sort((a, b) => b.date.localeCompare(a.date));
    const latest = sorted[0];
    if (!latest) return null;
    return {
      date: latest.date,
      source: "groww",
      equity: {
        fii_buy: parseNumClean(latest.fii?.grossBuy),
        fii_sell: parseNumClean(latest.fii?.grossSell),
        fii_net: parseNumClean(latest.fii?.netBuySell),
        dii_buy: parseNumClean(latest.dii?.grossBuy),
        dii_sell: parseNumClean(latest.dii?.grossSell),
        dii_net: parseNumClean(latest.dii?.netBuySell),
      },
    };
  } catch {
    return null;
  }
}

async function fetchMoneycontrolFiiDii() {
  try {
    const r = await fetch("https://www.moneycontrol.com/stocks/marketstats/fii_dii_activity/index.php", {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!r.ok) return null;
    const html = await r.text();
    const nextData = parseNextDataJson(html);
    const list = nextData?.props?.pageProps?.FiiDiiData?.fiiDiiData;
    if (!Array.isArray(list) || !list.length) return null;
    const sorted = [...list].filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(String(x?.date || ""))).sort((a, b) => b.date.localeCompare(a.date));
    const latest = sorted[0];
    if (!latest) return null;
    return {
      date: latest.date,
      fDate: latest.fDate || latest.date,
      source: "moneycontrol",
      equity: {
        fii_buy: null,
        fii_sell: null,
        fii_net: parseNumClean(latest.fiiCM),
        dii_buy: null,
        dii_sell: null,
        dii_net: parseNumClean(latest.diiCM),
      },
      mcDerivative: {
        date: latest.date,
        fiiIdxFut: parseNumClean(latest.fiiIdxFut),
        fiiIdxOpt: parseNumClean(latest.fiiIdxOpt),
        fiiStkFut: parseNumClean(latest.fiiStkFut),
        fiiStkOpt: parseNumClean(latest.fiiStkOpt),
        source: "moneycontrol",
      },
    };
  } catch {
    return null;
  }
}

const FII_SOURCE_PRIORITY = { nseindia: 4, groww: 3, github: 2, local: 1, moneycontrol: 1 };

async function getLatestFiiDiiCached(force = false) {
  const expectedDate = getExpectedPostCloseDate();
  const prevRaw = _fiiCache.raw;
  const cachedIsToday = Boolean(prevRaw?.date && prevRaw.date >= expectedDate);
  const hasMcDeriv = Boolean(prevRaw?.mcDerivative?.date && prevRaw.mcDerivative.date >= (prevRaw?.date || ""));
  const ttlMs = cachedIsToday && hasMcDeriv ? 120_000 : 30_000;
  if (!force && prevRaw && Date.now() - _fiiCache.ts < ttlMs) {
    return prevRaw;
  }

  const local = readLocalFiiDii();
  const localWrapped = local ? { ...local, source: local.source || "local" } : null;
  let chosen =
    prevRaw && (!localWrapped || String(prevRaw.date || "") >= String(localWrapped.date || ""))
      ? prevRaw
      : localWrapped;
  let bestMcDeriv = prevRaw?.mcDerivative || null;
  const sourcesOk = [];

  try {
    if (force || !chosen || String(chosen.date || "") < expectedDate || !bestMcDeriv) {
      const [nseRes, growwRes, mcRes, ghRes] = await Promise.all([
        fetchLiveNseFiiDii().catch(() => null),
        fetchGrowwFiiDii().catch(() => null),
        fetchMoneycontrolFiiDii().catch(() => null),
        fetch("https://chirag127.github.io/fii-dii-activity-api/data/latest.json", {
          signal: AbortSignal.timeout(3000),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => (j?.date ? { ...j, source: j.source || "github" } : null))
          .catch(() => null),
      ]);

      for (const cand of [nseRes, growwRes, ghRes, mcRes]) {
        if (!cand?.date) continue;
        sourcesOk.push(cand.source);
        const curDate = String(chosen?.date || "");
        const candDate = String(cand.date);
        const curPri = FII_SOURCE_PRIORITY[chosen?.source] ?? 0;
        const candPri = FII_SOURCE_PRIORITY[cand.source] ?? 0;
        if (!chosen || candDate > curDate || (candDate === curDate && candPri > curPri)) {
          chosen = cand;
        }
      }

      if (mcRes?.mcDerivative && (!bestMcDeriv || mcRes.mcDerivative.date >= bestMcDeriv.date)) {
        bestMcDeriv = mcRes.mcDerivative;
      }
    }
  } catch {
    // keep local/cached
  }

  if (chosen) {
    const merged = {
      ...chosen,
      expectedDate,
      isToday: Boolean(chosen.date && chosen.date >= expectedDate),
      sourcesOk: sourcesOk.length ? [...new Set(sourcesOk)] : prevRaw?.sourcesOk || [],
      syncedAtIst: new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" }),
      mcDerivative: bestMcDeriv || chosen.mcDerivative || null,
    };
    _fiiCache = { ts: Date.now(), raw: merged };
    return merged;
  }
  return prevRaw || null;
}

function getMacroContext() {
  let fiiDiiBias = null;
  let fiiDiiTotalNet = null;
  let fiiNet = null;
  let diiNet = null;
  let fiiDiiDate = null;
  const expectedDate = getExpectedPostCloseDate();
  const d = _fiiCache.raw || readLocalFiiDii();
  if (d) {
    fiiNet = Number(d?.equity?.fii_net ?? 0);
    diiNet = Number(d?.equity?.dii_net ?? 0);
    fiiDiiTotalNet = Number((fiiNet + diiNet).toFixed(2));
    fiiDiiBias = fiiDiiTotalNet >= 0 ? "BULLISH" : "BEARISH";
    fiiDiiDate = d.date || null;
  }
  const mcNews = getCachedMoneycontrolNews();
  return {
    indiaVix: _macroCache.vix,
    vixChangePct: _macroCache.vixChgPct,
    heavyweights: _macroCache.heavyweights,
    constituents: _macroCache.constituents,
    feedError: _macroCache.lastError || null,
    fiiDiiBias,
    fiiDiiTotalNet,
    fiiNet,
    diiNet,
    fiiDiiDate,
    fiiDiiExpectedDate: expectedDate,
    fiiDiiIsToday: Boolean(fiiDiiDate && fiiDiiDate >= expectedDate),
    fiiDiiSource: d?.source || null,
    mcDerivative: d?.mcDerivative || null,
    participantOi: getCachedParticipantOi(),
    giftNifty: getCachedGiftNifty(),
    moneycontrolNews: mcNews
      ? {
        newsScore: mcNews.newsScore,
        sentimentBias: mcNews.sentimentBias,
        syncedAtIst: mcNews.syncedAtIst,
        hotCauses: (mcNews.hotCauses || []).slice(0, 3),
        topHeadline: mcNews.headlines?.[0]?.title || null,
      }
      : null,
  };
}

app.get("/api/indices", async (_req, res) => {
  try {
    const pairs = getPairs();
    const token = getUpstoxToken();
    const upstoxQuotes = await fetchUpstoxLiveQuotes(pairs, token);
    const list = await Promise.all(
      pairs.map(async (p) => {
        const uq = upstoxQuotes[p.instrument_key];
        const idx = uq || (await fetchYahooIndex(p.yahoo_symbol || `^${p.symbol}`));
        return {
          symbol: p.symbol,
          name: p.name || p.symbol,
          exchange: p.exchange || "NSE",
          ...(idx || { last: null, change: 0, pChange: 0 }),
        };
      })
    );
    res.json({ success: true, data: list, timestamp: new Date().toLocaleTimeString("en-IN") });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const _expiryCache = {};

async function getNearestExpiry(instrumentKey, token) {
  const cached = _expiryCache[instrumentKey];
  if (cached && Date.now() - cached.ts < 3600_000) return cached.expiry;
  const url = `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(instrumentKey)}`;
  const r = await fetch(url, {
    signal: AbortSignal.timeout(5000),
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!r.ok) return null;
  const json = await r.json();
  const expiries = [...new Set((json?.data || []).map((c) => c.expiry).filter(Boolean))].sort();
  const expiry = expiries[0] || null;
  if (expiry) _expiryCache[instrumentKey] = { expiry, ts: Date.now() };
  return expiry;
}

const _ocCache = {};
const _optCandlesBySymbol = {};
const _buyerRadarBySymbol = {};
const _indexCandlesBySymbol = {};
const _trendBiasBySymbol = {};

function enrichOcDataWithLiveFlow(symbol, ocData, liveQuotes = {}) {
  if (!ocData?.rows?.length) return ocData;
  const rowsWithLtp = ocData.rows.map((r) => {
    const ceQ = r.ce_instrument_key ? liveQuotes[r.ce_instrument_key] : null;
    const peQ = r.pe_instrument_key ? liveQuotes[r.pe_instrument_key] : null;
    return {
      ...r,
      ce_ltp: ceQ?.last ?? r.ce_ltp,
      pe_ltp: peQ?.last ?? r.pe_ltp,
    };
  });
  const trendBias = ocData.trendBias || _trendBiasBySymbol[symbol] || "NEUTRAL";
  const flow = enrichOptionChainWithFlow(symbol, rowsWithLtp, _optCandlesBySymbol[symbol] || {}, loadStrategyConfig(), trendBias, ocData.atm);
  _buyerRadarBySymbol[symbol] = flow.radar;
  return { ...ocData, trendBias, rows: flow.rows };
}

async function fetchOptionChainData(pair, token) {
  const symbol = pair.symbol;
  const step = pair.step || 50;
  const cached = _ocCache[symbol];
  if (cached && Date.now() - cached.ts < 3500) return cached.data;

  const uq = await fetchUpstoxLiveQuotes(getPairs(), token);
  const idx = uq[pair.instrument_key] || (await fetchYahooIndex(pair.yahoo_symbol || "^NSEI"));
  const spot = idx?.last || 0;
  const atm = spot ? Math.round(spot / step) * step : 0;
  // 7 strikes centered dynamically on live CMP/ATM: 3 below ATM (PE OTM) + ATM + 3 above ATM (CE OTM)
  const strikes = atm ? [-3, -2, -1, 0, 1, 2, 3].map((k) => atm + k * step) : [];
  const trendBias = getMarketTrendBias(_indexCandlesBySymbol[symbol] || [], idx, _macroCache.constituents?.[symbol]);
  _trendBiasBySymbol[symbol] = trendBias;

  const instrumentKey = pair.instrument_key;
  let expiry = "--";
  let rows = [];
  let note = "";
  let fullChainStats = null;

  if (token && instrumentKey) {
    try {
      const nearest = await getNearestExpiry(instrumentKey, token);
      if (nearest) {
        expiry = nearest;
        const ocUrl = `https://api.upstox.com/v2/option/chain?instrument_key=${encodeURIComponent(instrumentKey)}&expiry_date=${encodeURIComponent(nearest)}`;
        const ocRes = await fetch(ocUrl, {
          signal: AbortSignal.timeout(5000),
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        });
        if (ocRes.ok) {
          const ocJson = await ocRes.json();
          const byStrike = new Map();
          let fullPeOi = 0;
          let fullCeOi = 0;
          let fullPeChg = 0;
          let fullCeChg = 0;
          let fullPeVol = 0;
          let fullCeVol = 0;
          let maxPeOi = 0;
          let maxCeOi = 0;
          let maxPeStrike = null;
          let maxCeStrike = null;
          for (const item of ocJson?.data || []) {
            const stNum = Number(item.strike_price);
            byStrike.set(stNum, item);
            const ceMd = item.call_options?.market_data || {};
            const peMd = item.put_options?.market_data || {};
            const peOi = Number(peMd.oi ?? 0);
            const ceOi = Number(ceMd.oi ?? 0);
            fullPeOi += peOi;
            fullCeOi += ceOi;
            fullPeVol += Number(peMd.volume ?? 0);
            fullCeVol += Number(ceMd.volume ?? 0);
            if (peOi > maxPeOi) {
              maxPeOi = peOi;
              maxPeStrike = stNum;
            }
            if (ceOi > maxCeOi) {
              maxCeOi = ceOi;
              maxCeStrike = stNum;
            }
            if (peMd.prev_oi != null) fullPeChg += peOi - Number(peMd.prev_oi);
            if (ceMd.prev_oi != null) fullCeChg += ceOi - Number(ceMd.prev_oi);
          }
          const atmItem = byStrike.get(atm) || null;
          const atmCallIv = Number(atmItem?.call_options?.option_greeks?.iv ?? 0) || null;
          const atmPutIv = Number(atmItem?.put_options?.option_greeks?.iv ?? 0) || null;
          const ivSkew = atmCallIv != null && atmPutIv != null ? Number((atmPutIv - atmCallIv).toFixed(2)) : null;
          if (fullCeOi > 0) {
            fullChainStats = {
              fullPeOi,
              fullCeOi,
              fullPeChg,
              fullCeChg,
              fullPeVol,
              fullCeVol,
              fullPcr: Number((fullPeOi / fullCeOi).toFixed(2)),
              volPcr: fullCeVol > 0 ? Number((fullPeVol / fullCeVol).toFixed(2)) : null,
              maxPeStrike,
              maxCeStrike,
              atmCallIv,
              atmPutIv,
              ivSkew,
            };
          }
          const targetStrikes = strikes.length
            ? strikes
            : [...byStrike.keys()].sort((a, b) => a - b).slice(0, 7);
          rows = targetStrikes.map((st) => {
            const item = byStrike.get(st) || {};
            const ceMd = item.call_options?.market_data || {};
            const ceGk = item.call_options?.option_greeks || {};
            const peMd = item.put_options?.market_data || {};
            const peGk = item.put_options?.option_greeks || {};
            const ceOi = Number(ceMd.oi ?? 0);
            const peOi = Number(peMd.oi ?? 0);
            return {
              strike: st,
              tag: st < atm ? "ITM" : st === atm ? "ATM" : "OTM",
              ce_tag: st < atm ? "ITM" : st === atm ? "ATM" : "OTM",
              pe_tag: st > atm ? "ITM" : st === atm ? "ATM" : "OTM",
              ce_instrument_key: item.call_options?.instrument_key || null,
              ce_ltp: ceMd.ltp ?? null,
              ce_oi: ceOi,
              ce_chg_oi: ceMd.prev_oi != null ? ceOi - Number(ceMd.prev_oi) : 0,
              ce_vol: Number(ceMd.volume ?? 0),
              ce_iv: ceGk.iv ?? null,
              ce_delta: ceGk.delta ?? null,
              ce_theta: ceGk.theta ?? null,
              ce_bid: ceMd.bid_price ?? null,
              ce_ask: ceMd.ask_price ?? null,
              pe_instrument_key: item.put_options?.instrument_key || null,
              pe_ltp: peMd.ltp ?? null,
              pe_oi: peOi,
              pe_chg_oi: peMd.prev_oi != null ? peOi - Number(peMd.prev_oi) : 0,
              pe_vol: Number(peMd.volume ?? 0),
              pe_iv: peGk.iv ?? null,
              pe_delta: peGk.delta ?? null,
              pe_theta: peGk.theta ?? null,
              pe_bid: peMd.bid_price ?? null,
              pe_ask: peMd.ask_price ?? null,
              pcr: ceOi > 0 ? Number((peOi / ceOi).toFixed(2)) : null,
            };
          });
        } else {
          note = `Upstox API error: HTTP ${ocRes.status}`;
        }
      } else {
        note = "Could not fetch nearest expiry from Upstox.";
      }
    } catch (e) {
      note = `Upstox error: ${e.message}`;
    }
  } else {
    note = "UPSTOX_ACCESS_TOKEN missing in .env";
  }

  if (!rows.length) {
    rows = strikes.map((st) => ({
      strike: st,
      tag: st < atm ? "ITM" : st === atm ? "ATM" : "OTM",
      ce_tag: st < atm ? "ITM" : st === atm ? "ATM" : "OTM",
      pe_tag: st > atm ? "ITM" : st === atm ? "ATM" : "OTM",
      ce_instrument_key: null,
      ce_ltp: null,
      ce_oi: null,
      ce_chg_oi: null,
      ce_vol: null,
      ce_iv: null,
      ce_delta: null,
      ce_theta: null,
      ce_bid: null,
      ce_ask: null,
      pe_instrument_key: null,
      pe_ltp: null,
      pe_oi: null,
      pe_chg_oi: null,
      pe_vol: null,
      pe_iv: null,
      pe_delta: null,
      pe_theta: null,
      pe_bid: null,
      pe_ask: null,
      pcr: null,
    }));
  }

  const rawData = { success: true, symbol, spot, atm, expiry, fetchedAt: new Date().toISOString(), trendBias, rows, fullChainStats, note };
  const data = enrichOcDataWithLiveFlow(symbol, rawData);
  _ocCache[symbol] = { ts: Date.now(), data };
  return data;
}

app.get("/api/option-chain", async (req, res) => {
  const pair = getPair(req.query.symbol);
  try {
    const token = getUpstoxToken();
    const data = await fetchOptionChainData(pair, token);
    res.json(data);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

function buildFiiDiiPayload(d, partOi = getCachedParticipantOi()) {
  const expectedDate = getExpectedPostCloseDate();
  const date = d?.date || null;
  const isToday = Boolean(date && date >= expectedDate);
  const partIsToday = Boolean(partOi?.date && partOi.date >= expectedDate);
  const syncedAtIst = d?.syncedAtIst || partOi?.syncedAtIst || new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" });
  if (!d && !partOi) {
    return {
      success: true,
      rows: [],
      bias: null,
      totalNet: 0,
      fiiNet: null,
      diiNet: null,
      date: null,
      expectedDate,
      isToday: false,
      source: null,
      sourcesOk: [],
      syncedAtIst,
      mcDerivative: null,
      participantOi: null,
      partIsToday: false,
    };
  }
  const eq = d?.equity || {};
  const fiiNet = d ? Number(eq.fii_net ?? 0) : null;
  const diiNet = d ? Number(eq.dii_net ?? 0) : null;
  const totalNet = d ? Number(((fiiNet || 0) + (diiNet || 0)).toFixed(2)) : 0;
  const bias = d ? (totalNet >= 0 ? "BULLISH" : "BEARISH") : null;
  const rows = d
    ? [
      { category: "FII CASH", date: d.date || "Latest", buyValue: eq.fii_buy, sellValue: eq.fii_sell, netValue: fiiNet },
      { category: "DII CASH", date: d.date || "Latest", buyValue: eq.dii_buy, sellValue: eq.dii_sell, netValue: diiNet },
    ]
    : [];
  return {
    success: true,
    rows,
    bias,
    totalNet,
    fiiNet,
    diiNet,
    date,
    expectedDate,
    isToday,
    source: d?.source || null,
    sourcesOk: d?.sourcesOk || [],
    syncedAtIst,
    mcDerivative: d?.mcDerivative || null,
    participantOi: partOi || null,
    partIsToday,
  };
}

app.get("/api/fii-dii", async (_req, res) => {
  try {
    const expectedDate = getExpectedPostCloseDate();
    const [d, partOi] = await Promise.all([
      getLatestFiiDiiCached(false),
      fetchParticipantOiData(expectedDate, false).catch(() => getCachedParticipantOi()),
    ]);
    res.json(buildFiiDiiPayload(d, partOi));
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/fii-dii/refresh", requireOperatorAuth, async (_req, res) => {
  try {
    const expectedDate = getExpectedPostCloseDate();
    const [d, partOi] = await Promise.all([
      getLatestFiiDiiCached(true),
      fetchParticipantOiData(expectedDate, true).catch(() => getCachedParticipantOi()),
    ]);
    res.json(buildFiiDiiPayload(d, partOi));
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/gainers", async (_req, res) => {
  try {
    const data = await callNseTool("get_top_gainers", { index: "NIFTY 50", limit: 5 });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/losers", async (_req, res) => {
  try {
    const data = await callNseTool("get_top_losers", { index: "NIFTY 50", limit: 5 });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/quote", async (req, res) => {
  try {
    const symbol = String(req.query.symbol || "").toUpperCase().trim();
    if (!symbol) return res.status(400).json({ success: false, error: "symbol query param required" });
    const data = await callNseTool("get_quote", { symbol });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/constituents", async (req, res) => {
  try {
    const pairs = getPairs();
    const token = getUpstoxToken();
    await fetchUpstoxLiveQuotes(pairs, token);
    const sym = String(req.query.symbol || "").toUpperCase().trim();
    if (sym && _macroCache.constituents?.[sym]) {
      return res.json({ success: true, symbol: sym, data: _macroCache.constituents[sym] });
    }
    res.json({ success: true, data: _macroCache.constituents || {} });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const _activeTrades = {};
const _pendingPlans = {};
const _dismissedSignalKeys = new Set();
let _todayTradeDate = "";
let _todayTrades = [];
let _lastTradeClosedAt = 0;
let _lastPlanMessage = "";

function signalFingerprint(item) {
  if (!item?.symbol || !item?.strike || !item?.option_type) return null;
  const cTs = item.candleTime || item.signalCandleTs || "CURR";
  return `${item.symbol}|${cTs}|${item.strike}|${item.option_type}`;
}

function markSignalDismissed(item) {
  const k = signalFingerprint(item);
  if (!k) return;
  _dismissedSignalKeys.add(k);
  if (_dismissedSignalKeys.size > 120) {
    const first = _dismissedSignalKeys.values().next().value;
    if (first) _dismissedSignalKeys.delete(first);
  }
}

function isSignalDismissed(item) {
  const k = signalFingerprint(item);
  return k ? _dismissedSignalKeys.has(k) : false;
}

function getIstDateStr(daysBack = 0) {
  return new Date(Date.now() - daysBack * 86400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function getTodayTradesList() {
  const today = getIstDateStr();
  if (_todayTradeDate !== today) {
    _todayTradeDate = today;
    _todayTrades = [];
  }
  return _todayTrades;
}

// Live parity with learner.js: enforce maxDailyLossRs, maxConsecLosses, and max 5 trades/day
function getTodayRiskState(cfg = loadStrategyConfig()) {
  const list = getTodayTradesList(); // newest first
  const maxDailyLossRs = Number(cfg.maxDailyLossRs || 4500);
  const maxConsecLosses = Number(cfg.maxConsecLosses || 2);
  const maxTrades = 5;
  const realizedNetPnl = Number(
    list.reduce((s, t) => s + Number(t.netLotPnl ?? (Number(t.lotPnl || 0) - Number(t.charges || 0))), 0).toFixed(2)
  );
  let consecLosses = 0;
  for (const t of list) {
    const net = Number(t.netLotPnl ?? t.lotPnl ?? 0);
    if (net < 0) consecLosses += 1;
    else break;
  }
  let blockedReason = null;
  if (list.length >= maxTrades) blockedReason = `DAILY LIMIT REACHED (${list.length}/${maxTrades} TRADES)`;
  else if (realizedNetPnl <= -maxDailyLossRs) blockedReason = `DAILY LOSS GUARD (${realizedNetPnl.toFixed(0)} ≤ -₹${maxDailyLossRs})`;
  else if (consecLosses >= maxConsecLosses) blockedReason = `CONSEC LOSS GUARD (${consecLosses}/${maxConsecLosses} LOSSES)`;
  return {
    trades: list.length,
    maxTrades,
    realizedNetPnl,
    consecLosses,
    maxDailyLossRs,
    maxConsecLosses,
    blocked: Boolean(blockedReason),
    blockedReason,
  };
}

function createActiveTradeFromSignal(symbol, lotSize, entryPrice, meta, cfg) {
  const entry = roundTick(entryPrice);
  const rawRisk = meta.risk || Math.max(roundTick(entry * 0.04), 1);
  const sl = meta.sl && meta.sl < entry ? roundTick(meta.sl) : roundTick(entry - rawRisk);
  const risk = Math.max(entry - sl, 0.5);
  const rr = meta.tier === 2 ? Math.min(cfg.rrTarget || 3.5, 3.0) : cfg.rrTarget || 3.5;
  const optAtr = meta.optAtr ?? Number(rawRisk.toFixed(2));
  const defaultSlipCap = Math.min(entry * 0.05, Math.max(optAtr * 0.55, 2.0));
  const entryWindowLow = meta.entryZoneLow ? roundTick(Math.max(sl + 0.5, meta.entryZoneLow)) : roundTick(Math.max(sl + 0.5, entry * 0.98));
  const entryWindowHigh = meta.entryZoneHigh ? roundTick(Math.max(entry, meta.entryZoneHigh)) : roundTick(entry + defaultSlipCap);
  const userConfirmed = Boolean(meta.userConfirmed);
  const newTrade = {
    id: `${symbol}_${Date.now()}`,
    status: "OPEN",
    userConfirmed,
    cmpWindowStatus: userConfirmed ? "CONFIRMED" : "OPEN",
    entryWindowLow,
    entryWindowHigh,
    signalCandleTs: meta.candleTime || meta.signalCandleTs || null,
    symbol,
    lotSize,
    contract: meta.contract || `${symbol} ${meta.strike} ${meta.option_type}`,
    strike: meta.strike,
    option_type: meta.option_type,
    instrument_key: meta.instrument_key || meta.option_instrument_key || null,
    regime: meta.regime || "RANGE",
    setup: meta.setup,
    entryMode: meta.entryMode || "CMP",
    optSupport: meta.optSupport ?? null,
    optResistance: meta.optResistance ?? null,
    entry,
    peakPrice: entry,
    risk: Number(risk.toFixed(2)),
    rr,
    optAtr,
    optEma20: meta.optEma20 ?? entry,
    currentLtp: entry,
    sl,
    tp1: roundTick(entry + risk * rr),
    tp2: roundTick(entry + risk * (rr + 0.5)),
    tp3: roundTick(entry + risk * (rr + 1.0)),
    pnl: 0,
    lotPnl: 0,
    pnlPct: 0,
    trailNote: meta.entryNote || `ATR SL (${cfg.slAtrMult || 1.5}xATR · BE@${cfg.beTriggerR}R)`,
    orderFlow: "SCANNING ORDER FLOW...",
    alert: null,
    entryTs: Date.now(),
    entryTime: new Date().toLocaleTimeString("en-IN"),
  };
  _activeTrades[symbol] = newTrade;
  for (const k of Object.keys(_pendingPlans)) delete _pendingPlans[k];
  _lastPlanMessage = "";
  return newTrade;
}

function evaluatePendingPlanTick(plan, currLtp, optCandlesByKey = {}) {
  if (!plan || !currLtp || Number(currLtp) <= 0) return null;
  const curr = Number(currLtp);
  const prevTickLtp = plan.currentLtp || curr;
  plan.currentLtp = curr;
  const cfg = loadStrategyConfig();
  const pair = getPair(plan.symbol);
  const lotSize = pair?.lotSize || plan.lotSize || 1;

  if (Date.now() > plan.expiresAt) {
    _lastPlanMessage = `Expired stale pullback for ${plan.contract} (10m timeout without retesting ₹${plan.entryZoneLow}–₹${plan.entryZoneHigh})`;
    markSignalDismissed(plan);
    delete _pendingPlans[plan.symbol];
    return null;
  }
  if (plan.invalidAbovePrice && (curr >= plan.invalidAbovePrice || (plan.tp1 && curr >= plan.tp1))) {
    _lastPlanMessage = `Missed pullback ${plan.contract}: ran to ₹${curr} without pulling back to ₹${plan.plannedEntry || plan.entryZoneHigh} — waiting for next setup`;
    markSignalDismissed(plan);
    delete _pendingPlans[plan.symbol];
    return null;
  }
  if (curr <= plan.sl) {
    _lastPlanMessage = `Cancelled pending plan ${plan.contract}: Option broke support SL ₹${plan.sl} before bounce`;
    markSignalDismissed(plan);
    delete _pendingPlans[plan.symbol];
    return null;
  }

  // Check real option candle buyer pressure + micro bounce before triggering pullback zone
  const optList = optCandlesByKey[`${plan.strike}|${plan.option_type}`] || [];
  let buyerPct = plan.buyerPct ?? 50;
  if (optList.length >= 2) {
    const last = optList[optList.length - 1];
    const sp = Math.max(last.h - last.l, 0.05);
    buyerPct = Math.round(Math.max(0, Math.min(1, 0.5 + ((last.c - (last.h + last.l) * 0.5) / sp) * 0.5)) * 100);
    plan.buyerPct = buyerPct;
  }

  const holdingBounce = curr >= prevTickLtp * 0.996;
  if (curr <= plan.entryZoneHigh && curr >= plan.entryZoneLow * 0.985 && curr > plan.sl && buyerPct >= 42 && holdingBounce) {
    const pullbackMaxCap = roundTick(curr + Math.min(curr * 0.04, Math.max((plan.optAtr || 2) * 0.5, 2.0)));
    return createActiveTradeFromSignal(
      plan.symbol,
      lotSize,
      curr,
      {
        ...plan,
        entryZoneLow: plan.entryZoneLow,
        entryZoneHigh: pullbackMaxCap,
        userConfirmed: false,
        entryNote: `PULLBACK ZONE TRIGGERED (₹${plan.entryZoneLow}–₹${pullbackMaxCap})`,
      },
      cfg
    );
  }
  return null;
}

function closeActiveTrade(existing, exitPrice, status, alertMsg) {
  const cfg = loadStrategyConfig();
  const lotSize = existing.lotSize || 1;
  const unitPnl = Number((exitPrice - existing.entry).toFixed(2));
  const lotPnl = Number((unitPnl * lotSize).toFixed(2));
  const charges = Number(
    calcRealNseOptionCharges(existing.entry, exitPrice, lotSize, cfg.slippagePct ?? 0.0025, cfg.brokeragePerTrade ?? 40).toFixed(2)
  );
  const netLotPnl = Number((lotPnl - charges).toFixed(2));
  const pnlPct = Number(((unitPnl / existing.entry) * 100).toFixed(1));
  existing.status = status;
  existing.exitPrice = exitPrice;
  existing.currentLtp = exitPrice;
  existing.pnl = unitPnl;
  existing.lotPnl = lotPnl;
  existing.charges = charges;
  existing.netLotPnl = netLotPnl;
  existing.pnlPct = pnlPct;
  existing.alert = `${alertMsg} (Net ${netLotPnl >= 0 ? "+" : ""}₹${netLotPnl})`;
  existing.exitTime = new Date().toLocaleTimeString("en-IN");
  _lastTradeClosedAt = Date.now();

  const list = getTodayTradesList();
  if (!list.some((t) => t.id === existing.id)) {
    list.unshift({ ...existing });
  }
  recordLiveTradeMemory({ ...existing });
  try {
    const estSlipPts = Math.abs(Number(existing.slippagePts ?? (existing.entry * (cfg.slippagePct ?? 0.0025))));
    recordLivePaperOutcomeForActiveChallengers({
      pnl: netLotPnl,
      slippagePts: estSlipPts,
      symbol: existing.symbol || "",
      tradeId: existing.id || "",
    });
    if (netLotPnl < 0) {
      handleTradeClosedWithLoss({
        ...existing,
        slippagePts: estSlipPts,
        netLotPnl,
        strategyId: existing.setup || existing.strategyId || "INTRADAY_PLAYBOOK",
        strategyVersion: `v${loadStrategyPlaybook()?.version || 1}`,
      });
    }
  } catch { /* non-blocking paper challenger & loss investigation tracking */ }
}

function updateActiveTrade(symbol, trade, ocRows, optCandlesByKey = {}) {
  const existing = _activeTrades[symbol];
  const cfg = loadStrategyConfig();
  const pair = getPair(symbol);
  const lotSize = pair?.lotSize || 1;
  const todayList = getTodayTradesList();

  if (existing && existing.status === "OPEN") {
    const row = ocRows.find((r) => Number(r.strike) === Number(existing.strike));
    const liveLtp = existing.option_type === "CE" ? row?.ce_ltp : row?.pe_ltp;
    if (liveLtp != null && Number(liveLtp) > 0) {
      const curr = Number(liveLtp);
      // Unconfirmed CMP Entry Window Gate: if price runs past entryWindowHigh (e.g. >105) or >3m expires, cancel cleanly & wait for next trade
      if (!existing.userConfirmed) {
        const ageMs = Date.now() - (existing.entryTs || Date.now());
        if (existing.entryWindowHigh && curr > existing.entryWindowHigh) {
          _lastPlanMessage = `Missed CMP Window for ${existing.contract}: LTP ₹${curr} moved above max ₹${existing.entryWindowHigh} — waiting for next setup`;
          markSignalDismissed(existing);
          delete _activeTrades[symbol];
          return null;
        }
        if (curr <= existing.sl) {
          _lastPlanMessage = `Cancelled unconfirmed ${existing.contract}: broke SL ₹${existing.sl} before entry — waiting for next setup`;
          markSignalDismissed(existing);
          delete _activeTrades[symbol];
          return null;
        }
        if (ageMs > 180_000) {
          _lastPlanMessage = `Expired CMP Window (3m unconfirmed) for ${existing.contract} — waiting for fresh structure`;
          markSignalDismissed(existing);
          delete _activeTrades[symbol];
          return null;
        }
      }
      const risk = existing.risk || Math.max(existing.entry * 0.04, 1);
      existing.currentLtp = curr;
      existing.pnl = Number((curr - existing.entry).toFixed(2));
      existing.lotPnl = Number((existing.pnl * lotSize).toFixed(2));
      existing.pnlPct = Number(((existing.pnl / existing.entry) * 100).toFixed(1));
      existing.peakPrice = Math.max(existing.peakPrice || existing.entry, curr);

      let optAtr = existing.optAtr || risk / (cfg.slAtrMult || 1.5);
      let optEma20 = existing.optEma20 || curr;
      let buyerPct = 50;
      let optVwap = curr;
      let optVolEma = 1;
      let lastOptBar = null;
      const optList = optCandlesByKey[`${existing.strike}|${existing.option_type}`] || [];

      if (optList.length >= 14) {
        const optInd = precomputeIndicators(optList);
        const oi = optList.length - 1;
        optAtr = optInd.atr14[oi] || optAtr;
        optEma20 = optInd.ema20[oi] || optEma20;
        optVwap = optInd.vwapArr[oi] || curr;
        optVolEma = optInd.volEma20[oi] || 1;
        existing.optAtr = Number(optAtr.toFixed(2));
        existing.optEma20 = Number(optEma20.toFixed(2));
        lastOptBar = optList[oi];
      }

      const idxList = _indexCandlesBySymbol[symbol] || [];
      let spotCurr = null;
      let spotEma20 = null;
      let spotVwap = null;
      if (idxList.length >= 20) {
        const sInd = precomputeIndicators(idxList);
        const si = idxList.length - 1;
        spotCurr = idxList[si];
        spotEma20 = sInd.ema20[si];
        spotVwap = sInd.vwapArr[si];
      }

      const synthOptBar = lastOptBar
        ? { ...lastOptBar, c: curr, h: Math.max(lastOptBar.h, curr), l: Math.min(lastOptBar.l, curr) }
        : { o: existing.entry, h: existing.peakPrice || curr, l: curr, c: curr, v: 1 };
      const sellCheck = classifyOptionSellingPressure({
        optBar: synthOptBar,
        optEma20,
        optVwap,
        optVolEma,
        optSupport: existing.optSupport || 0,
        spotCurr,
        spotEma20,
        spotVwap,
        constituentIntel: _macroCache.constituents?.[symbol],
        optionType: existing.option_type,
      });

      buyerPct = sellCheck.buyerPct;
      if (sellCheck.isRealDump) {
        existing.dumpConfirmTicks = (existing.dumpConfirmTicks || 0) + 1;
      } else {
        existing.dumpConfirmTicks = 0;
      }
      const sPct = 100 - buyerPct;
      const flowTag = sellCheck.isRealDump
        ? `REAL SELL PRESSURE (${sellCheck.sellScore}%)`
        : sellCheck.isFalseDip
          ? "FALSE DIP / SHAKEOUT (HOLD)"
          : buyerPct >= 60
            ? "BUYERS IN CONTROL"
            : buyerPct <= 40
              ? "PULLBACK WATCH"
              : "BALANCED";
      existing.orderFlow = `${buyerPct}% Buyers / ${sPct}% Sellers (${flowTag})`;

      const trailAtrMult = cfg.trailAtrMult ?? 0.5;
      const rMultiple = (curr - existing.entry) / risk;
      const peakR = (existing.peakPrice - existing.entry) / risk;
      const minsInTrade = (Date.now() - (existing.entryTs || Date.now())) / 60_000;

      if (curr >= existing.tp2 && existing.sl < existing.tp1) {
        existing.sl = Number(existing.tp1.toFixed(2));
        existing.trailNote = `TP2 Reached · Locked TP1`;
      } else if (curr >= existing.tp1 && existing.sl < existing.entry + risk * 2.0) {
        existing.sl = Number(Math.max(existing.sl, existing.entry + risk * 2.0).toFixed(2));
        existing.trailNote = `TP1 Reached · Locked +2.0R`;
      } else if (rMultiple >= (cfg.trailStepR || 2.0)) {
        const dynTrail = Math.max(existing.entry + risk, optEma20 - optAtr * trailAtrMult);
        if (dynTrail > existing.sl) {
          existing.sl = Number(dynTrail.toFixed(2));
          existing.trailNote = `EMA20 Trail SL (${trailAtrMult}xATR)`;
        }
      } else if (rMultiple >= (cfg.beTriggerR || 1.4) && existing.sl < existing.entry + risk * (cfg.beLockR ?? 0.25)) {
        existing.sl = Number((existing.entry + risk * (cfg.beLockR ?? 0.25)).toFixed(2));
        existing.trailNote = `Trailed SL to BE+ (@${cfg.beTriggerR}R)`;
      }

      const istParts = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour12: false }).split(":");
      const hhmm = Number(`${istParts[0]}${istParts[1]}`);

      if (hhmm >= 1520 && hhmm <= 1530) {
        closeActiveTrade(existing, curr, "CLOSED_EOD", `EXIT AT ₹${curr} (EOD SQUARE-OFF · ${existing.lotPnl >= 0 ? "+" : ""}₹${existing.lotPnl})`);
      } else if (curr <= existing.sl) {
        closeActiveTrade(existing, curr, "CLOSED_SL", `EXIT AT ₹${curr} (SL HIT · ${existing.lotPnl >= 0 ? "+" : ""}₹${existing.lotPnl})`);
      } else if (curr >= existing.tp3) {
        closeActiveTrade(existing, curr, "CLOSED_TP", `EXIT AT ₹${curr} (TARGET TP3 · +₹${existing.lotPnl})`);
      } else if (peakR >= 1.2 && rMultiple > 0.25 && sellCheck.isRealDump && (existing.dumpConfirmTicks || 0) >= 2 && curr < optEma20) {
        // Real confirmed selling dump after profit — ignores false flash shakeout dips
        closeActiveTrade(existing, curr, "CLOSED_PROFIT_REJECT", `EXIT AT ₹${curr} (REAL SELL PRESSURE: ${sellCheck.reasons.join(" + ")} · +₹${existing.lotPnl})`);
      } else if (minsInTrade >= 30 && peakR < 0.5 && curr <= optVwap && buyerPct <= 42 && !sellCheck.isFalseDip) {
        // Sideways / dead option decay after 30+ mins with no upward momentum
        closeActiveTrade(existing, curr, "CLOSED_SIDEWAYS", `EXIT AT ₹${curr} (SIDEWAYS / NO MOMENTUM · ${existing.lotPnl >= 0 ? "+" : ""}₹${existing.lotPnl})`);
      } else if (trade.has_trade && trade.option_type !== existing.option_type && Number(trade.score || 0) >= 10) {
        closeActiveTrade(existing, curr, "REVERSAL_ALERT", `EXIT AT ₹${curr} · STRONG REVERSAL (${trade.score}/19): BUY ${trade.symbol} ${trade.strike} ${trade.option_type}`);
      }
    }
    return existing;
  }

  // Max 5 trades/day, maxDailyLossRs, maxConsecLosses, and strictly ONE open global trade (+ 3 min cooldown)
  const riskState = getTodayRiskState(cfg);
  const anyOtherOpen = Object.values(_activeTrades).some((t) => t && t.status === "OPEN" && t.symbol !== symbol);
  if (riskState.blocked || anyOtherOpen || Date.now() - _lastTradeClosedAt < 180_000) {
    delete _pendingPlans[symbol];
    return existing || null;
  }

  // Evaluate existing pending pullback/retest plan for this symbol first
  const pending = _pendingPlans[symbol];
  if (pending) {
    const row = ocRows.find((r) => Number(r.strike) === Number(pending.strike));
    const livePendLtp = pending.option_type === "CE" ? row?.ce_ltp : row?.pe_ltp;
    if (livePendLtp != null && Number(livePendLtp) > 0) {
      const triggered = evaluatePendingPlanTick(pending, livePendLtp, optCandlesByKey);
      if (triggered) return triggered;
    }
  }

  if (trade.has_trade && trade.entry > 0 && !isSignalDismissed(trade)) {
    const isWaitPlan = trade.entryMode === "WAIT_PULLBACK" || trade.entryMode === "WAIT_RETEST";
    const livePx = Number(trade.liveLtp || trade.entry);
    const alreadyInZone = livePx <= (trade.entryZoneHigh || trade.entry) && livePx > (trade.sl || 0);

    if (isWaitPlan && !alreadyInZone) {
      const existingPlan = _pendingPlans[symbol];
      if (!existingPlan || existingPlan.strike !== trade.strike || existingPlan.option_type !== trade.option_type) {
        _pendingPlans[symbol] = {
          id: `PLAN_${symbol}_${Date.now()}`,
          status: "PENDING_ENTRY",
          symbol,
          lotSize,
          contract: `${symbol} ${trade.strike} ${trade.option_type}`,
          strike: trade.strike,
          option_type: trade.option_type,
          instrument_key: trade.option_instrument_key || null,
          regime: trade.regime || "RANGE",
          tier: trade.tier,
          setup: trade.setup,
          entryMode: trade.entryMode,
          currentLtp: livePx,
          plannedEntry: trade.entry,
          entryZoneLow: trade.entryZoneLow,
          entryZoneHigh: trade.entryZoneHigh,
          invalidAbovePrice: trade.invalidAbovePrice,
          signalCandleTs: trade.candleTime || null,
          optSupport: trade.optSupport,
          optResistance: trade.optResistance,
          flippedSupport: trade.flippedSupport,
          buyerPct: trade.buyerPct,
          volRatio: trade.volRatio,
          structureNote: trade.structureNote,
          risk: trade.risk,
          optAtr: trade.optAtr,
          optEma20: trade.optEma20,
          sl: trade.sl,
          tp1: trade.tp1,
          tp2: trade.tp2,
          tp3: trade.tp3,
          score: trade.score,
          playbookRank: trade.playbookRank || null,
          stages: trade.stages,
          reason: trade.reason,
          createdAt: Date.now(),
          expiresAt: Date.now() + 10 * 60_000,
        };
      } else {
        existingPlan.currentLtp = livePx;
        existingPlan.buyerPct = trade.buyerPct;
        existingPlan.volRatio = trade.volRatio;
      }
      return existing || null;
    }

    return createActiveTradeFromSignal(symbol, lotSize, livePx, trade, cfg);
  }

  return existing || null;
}

async function fetchLiveCandles(pair, interval = "5") {
  const token = getUpstoxToken();
  const instKey = pair.instrument_key;
  if (token && instKey) {
    try {
      const toDate = getIstDateStr(0);
      const fromDate = getIstDateStr(6);
      const [histRes, intraRes] = await Promise.all([
        fetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(instKey)}/minutes/${interval}/${toDate}/${fromDate}`, {
          signal: AbortSignal.timeout(5000),
          headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        }).catch(() => null),
        fetch(`https://api.upstox.com/v3/historical-candle/intraday/${encodeURIComponent(instKey)}/minutes/${interval}`, {
          signal: AbortSignal.timeout(5000),
          headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        }).catch(() => null),
      ]);
      const histRaw = histRes?.ok ? (await histRes.json())?.data?.candles || [] : [];
      const intraRaw = intraRes?.ok ? (await intraRes.json())?.data?.candles || [] : [];
      const combined = [...histRaw.slice().reverse(), ...intraRaw.slice().reverse()];
      if (combined.length >= 20) {
        const seen = new Set();
        const out = [];
        for (const c of combined) {
          if (seen.has(c[0])) continue;
          seen.add(c[0]);
          out.push({ ts: c[0], o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5] ?? 0) });
        }
        if (interval === "5" && out.length >= 20) {
          _indexCandlesBySymbol[pair.symbol] = out;
          _trendBiasBySymbol[pair.symbol] = getMarketTrendBias(out);
        }
        return out;
      }
    } catch {
      // fallback to Yahoo
    }
  }
  const yf = interval === "5" ? await fetchIntradayCandles(pair.yahoo_symbol || "^NSEI") : [];
  if (interval === "5" && yf.length >= 20) {
    _indexCandlesBySymbol[pair.symbol] = yf;
    _trendBiasBySymbol[pair.symbol] = getMarketTrendBias(yf);
  }
  return yf;
}

const _optLiveCache = {};
async function fetchLiveOptionCandlesForSymbol(pair, ocRows, extraStrike = null, trendBias = "NEUTRAL") {
  const token = getUpstoxToken();
  if (!token || !ocRows.length) return {};
  const atmRow = ocRows.find((r) => r.tag === "ATM" || r.ce_tag === "ATM" || r.pe_tag === "ATM") || ocRows[Math.floor(ocRows.length / 2)];
  const atm = atmRow?.strike;
  if (!atm) return {};
  const bias = String(trendBias || _trendBiasBySymbol[pair.symbol] || "NEUTRAL").toUpperCase();
  const step = pair.step || 50;
  const cacheKey = `${pair.symbol}|${atm}|${bias}|${extraStrike || ""}`;
  if (_optLiveCache[cacheKey] && Date.now() - _optLiveCache[cacheKey].ts < 60_000) {
    return _optLiveCache[cacheKey].data;
  }
  try {
    const r = await fetch(`https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(pair.instrument_key)}`, {
      signal: AbortSignal.timeout(5000),
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return {};
    const all = (await r.json())?.data || [];
    const expiries = [...new Set(all.map((c) => c.expiry).filter(Boolean))].sort();
    const nearest = expiries[0];
    // Fetch ONLY ATM + 3 OTM option candles on the active market direction (plus any open/pending strike)
    const target = all.filter((c) => {
      if (c.expiry !== nearest) return false;
      const st = Number(c.strike_price);
      if (extraStrike && st === Number(extraStrike)) return true;
      if (c.instrument_type === "CE" && (bias === "BULLISH" || bias === "NEUTRAL")) {
        return st >= atm && st <= atm + 3 * step;
      }
      if (c.instrument_type === "PE" && (bias === "BEARISH" || bias === "NEUTRAL")) {
        return st <= atm && st >= atm - 3 * step;
      }
      return false;
    });
    const toDate = getIstDateStr(0);
    const fromDate = getIstDateStr(5);
    const map = {};
    const list = target.slice(0, 10);
    for (let b = 0; b < list.length; b += 4) {
      const batch = list.slice(b, b + 4);
      await Promise.all(
        batch.map(async (c) => {
          const k = `${Number(c.strike_price)}|${c.instrument_type}`;
          const [histRes, intraRes] = await Promise.all([
            fetch(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(c.instrument_key)}/minutes/5/${toDate}/${fromDate}`, {
              signal: AbortSignal.timeout(5000),
              headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
            }).catch(() => null),
            fetch(`https://api.upstox.com/v3/historical-candle/intraday/${encodeURIComponent(c.instrument_key)}/minutes/5`, {
              signal: AbortSignal.timeout(5000),
              headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
            }).catch(() => null),
          ]);
          const histRaw = histRes?.ok ? (await histRes.json())?.data?.candles || [] : [];
          const intraRaw = intraRes?.ok ? (await intraRes.json())?.data?.candles || [] : [];
          const combined = [...histRaw.slice().reverse(), ...intraRaw.slice().reverse()];
          if (combined.length) {
            const seen = new Set();
            const out = [];
            for (const x of combined) {
              if (seen.has(x[0])) continue;
              seen.add(x[0]);
              out.push({ ts: x[0], o: Number(x[1]), h: Number(x[2]), l: Number(x[3]), c: Number(x[4]), v: Number(x[5] ?? 0) });
            }
            map[k] = out;
          }
        })
      );
    }
    _optLiveCache[cacheKey] = { ts: Date.now(), data: map };
    const optKeys = Object.keys(_optLiveCache);
    if (optKeys.length > 36) {
      delete _optLiveCache[optKeys[0]];
    }
    return map;
  } catch {
    return {};
  }
}

app.get("/api/signal", async (req, res) => {
  const pair = getPair(req.query.symbol);
  try {
    const token = getUpstoxToken();
    const [candles, htfCandles, ocRes] = await Promise.all([
      fetchLiveCandles(pair, "5"),
      fetchLiveCandles(pair, "15"),
      fetchOptionChainData(pair, token),
    ]);
    const rows = ocRes?.rows || [];
    const macro = { ...getMacroContext(), optionEvidence: { live: true, expiry: ocRes?.expiry, fetchedAt: ocRes?.fetchedAt } };
    const trendBias = getMarketTrendBias(candles, null, macro.constituents?.[pair.symbol]) || ocRes?.trendBias || "NEUTRAL";
    _trendBiasBySymbol[pair.symbol] = trendBias;
    ocRes.trendBias = trendBias;
    const specialStrike = _activeTrades[pair.symbol]?.status === "OPEN"
      ? _activeTrades[pair.symbol].strike
      : _pendingPlans[pair.symbol]?.strike || null;
    const optCandlesByKey = await fetchLiveOptionCandlesForSymbol(pair, rows, specialStrike, trendBias);
    _optCandlesBySymbol[pair.symbol] = optCandlesByKey;
    const enrichedOc = enrichOcDataWithLiveFlow(pair.symbol, ocRes);
    const trade = analyzeIntradaySignal(pair.symbol, candles, enrichedOc.rows, htfCandles, optCandlesByKey, macro);
    // Do not auto-open lower-ranked trades out of tab order; only update if already OPEN or PENDING for this symbol
    const activeTrade =
      _activeTrades[pair.symbol]?.status === "OPEN" || _pendingPlans[pair.symbol]
        ? updateActiveTrade(pair.symbol, trade, enrichedOc.rows, optCandlesByKey)
        : null;
    res.json({ success: true, trade, activeTrade, trendBias, pendingPlan: _pendingPlans[pair.symbol] || null, timestamp: new Date().toLocaleTimeString("en-IN") });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const _scannerState = { lastScan: "--", results: {} };
let _scannerRunning = false;
let _scannerStartedAt = 0;
let _gapRefreshInFlight = null;

function withStepTimeout(promise, ms, fallback = null) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function refreshGapOutlookFromCache(force = false, opts = {}) {
  if (_gapRefreshInFlight && !force) return _gapRefreshInFlight;
  const run = (async () => {
  try {
    const token = getUpstoxToken();
    const pairs = getPairs();
    const win = getGapWindowState();
    const unlock = Boolean(opts?.unlock);
    const lockNow = Boolean(opts?.lockNow);
    const needLiveSync = force || unlock || win.visible;
    if (needLiveSync) {
      await Promise.all([
        Date.now() - (_macroCache.ts || 0) > 40_000 || force
          ? fetchUpstoxLiveQuotes(pairs, token).catch(() => ({}))
          : Promise.resolve(_macroCache.indices),
        getLatestFiiDiiCached(force).catch(() => null),
        fetchMoneycontrolMarketNews({ force: force || unlock, maxAgeMs: 180_000, includeAi: false }).catch(() => null),
      ]);
    }

    const disk = loadDatasetFromDisk();
    const candlesBySymbol = {};
    const ocBySymbol = {};
    const fullChainBySymbol = {};
    const liveIndexQuotes = {};

    await Promise.all(
      pairs.map(async (pair) => {
        const ocDue = !(_ocCache[pair.symbol]?.data?.rows?.length) || Date.now() - (_ocCache[pair.symbol]?.ts || 0) > (force ? 10_000 : 18_000);
        const needLiveCdl = !(_indexCandlesBySymbol[pair.symbol]?.length);
        const [fetchedBars] = await Promise.all([
          needLiveCdl ? fetchLiveCandles(pair, "5").catch(() => []) : Promise.resolve(_indexCandlesBySymbol[pair.symbol]),
          needLiveSync && ocDue ? fetchOptionChainData(pair, token).catch(() => null) : Promise.resolve(null),
        ]);
        const liveBars = Array.isArray(fetchedBars) ? fetchedBars : [];
        const diskItem = disk?.dataset?.find((x) => x.symbol === pair.symbol);
        const diskBars = diskItem?.idxCandles || [];
        if (liveBars.length >= 1 && diskBars.length) {
          const lastDiskTs = diskBars[diskBars.length - 1]?.ts || "";
          candlesBySymbol[pair.symbol] = [...diskBars, ...liveBars.filter((b) => b.ts > lastDiskTs)];
        } else {
          candlesBySymbol[pair.symbol] = liveBars.length ? liveBars : diskBars;
        }

        const ocCachedData = _ocCache[pair.symbol]?.data;
        ocBySymbol[pair.symbol] = ocCachedData?.rows || [];
        if (ocCachedData?.fullChainStats) {
          fullChainBySymbol[pair.symbol] = ocCachedData.fullChainStats;
        }

        const upxQ = _macroCache.indices?.[pair.instrument_key];
        if (upxQ?.last > 0) {
          liveIndexQuotes[pair.symbol] = upxQ;
        } else if (needLiveSync) {
          const yq = await fetchYahooIndex(pair.yahoo_symbol || `^${pair.symbol}`).catch(() => null);
          if (yq?.last > 0) liveIndexQuotes[pair.symbol] = yq;
        }
      })
    );
    verifyPendingGapPrediction(candlesBySymbol);
    verifyPendingTimingSnapshots(candlesBySymbol);
    const macroNow = getMacroContext();
    if (win.visible || force) {
      return await runDeepGapScan({
        candlesBySymbol,
        ocBySymbol,
        fullChainBySymbol,
        liveIndexQuotes,
        macro: macroNow,
        pairs,
        token,
        force,
        unlock,
        lockNow,
      });
    }
    await updateIntradayGapPreview({
      candlesBySymbol,
      ocBySymbol,
      fullChainBySymbol,
      liveIndexQuotes,
      macro: macroNow,
      pairs,
      token,
    });
    return getGapSnapshotForUi();
  } catch {
    return getGapSnapshotForUi();
  } finally {
    if (_gapRefreshInFlight === run) _gapRefreshInFlight = null;
  }
  })();
  _gapRefreshInFlight = run;
  return run;
}

const _orderFlowIntelBySymbol = {};
const _orderFlowCacheTs = {};

async function fetchOrderFlowIntelForSymbol(pair, ocRows, specialStrike, trendBias, token, maxAgeMs = 15_000) {
  const sym = pair.symbol;
  if (!token) return _orderFlowIntelBySymbol[sym] || null;
  if (_orderFlowIntelBySymbol[sym] && Date.now() - (_orderFlowCacheTs[sym] || 0) < maxAgeMs) {
    return _orderFlowIntelBySymbol[sym];
  }
  try {
    const futs = await resolveIndexFuturesContracts(getPairs());
    const fut = futs?.[sym];
    const atmRow = ocRows.find((r) => r.tag === "ATM" || r.ce_tag === "ATM" || r.pe_tag === "ATM") || ocRows[Math.floor(ocRows.length / 2)];
    const targetRow = (specialStrike && ocRows.find((r) => Number(r.strike) === Number(specialStrike))) || atmRow;
    const isBear = trendBias === "BEARISH";
    const ceKey = targetRow?.ce_instrument_key || null;
    const peKey = targetRow?.pe_instrument_key || null;
    const ceContract = targetRow && ceKey ? `${sym} ${targetRow.strike} CE` : null;
    const peContract = targetRow && peKey ? `${sym} ${targetRow.strike} PE` : null;
    const optContract = isBear ? peContract : ceContract;

    const qKeys = [fut?.instrumentKey, ceKey, peKey].filter(Boolean);
    const hdr = { Accept: "application/json", Authorization: `Bearer ${token}` };
    const fetch1m = (key) =>
      key
        ? fetch(`https://api.upstox.com/v3/historical-candle/intraday/${encodeURIComponent(key)}/minutes/1`, {
            headers: hdr,
            signal: AbortSignal.timeout(4500),
          }).catch(() => null)
        : Promise.resolve(null);

    const [qRes, f1mRes, ce1mRes, pe1mRes] = await Promise.all([
      qKeys.length
        ? fetch(`https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(qKeys.join(","))}`, {
            headers: hdr,
            signal: AbortSignal.timeout(4500),
          }).catch(() => null)
        : Promise.resolve(null),
      fetch1m(fut?.instrumentKey),
      fetch1m(ceKey),
      fetch1m(peKey),
    ]);

    const qData = qRes?.ok ? (await qRes.json())?.data || {} : {};
    const qValues = Object.values(qData);
    const futRow = fut?.instrumentKey ? qValues.find((v) => v?.instrument_token === fut.instrumentKey) : null;
    const ceRow = ceKey ? qValues.find((v) => v?.instrument_token === ceKey) : null;
    const peRow = peKey ? qValues.find((v) => v?.instrument_token === peKey) : null;

    const f1mRaw = f1mRes?.ok ? (await f1mRes.json())?.data?.candles || [] : [];
    const ce1mRaw = ce1mRes?.ok ? (await ce1mRes.json())?.data?.candles || [] : [];
    const pe1mRaw = pe1mRes?.ok ? (await pe1mRes.json())?.data?.candles || [] : [];

    const futDepth = futRow ? analyzeOrderBookDepth(futRow, fut.instrumentKey, fut.lotSize || 1) : null;
    const ceDepth = ceRow ? analyzeOrderBookDepth(ceRow, ceKey, pair.lotSize || 1) : null;
    const peDepth = peRow ? analyzeOrderBookDepth(peRow, peKey, pair.lotSize || 1) : null;
    const futFootprint = f1mRaw.length >= 8 ? analyzeSubBarFootprint(f1mRaw, 6) : null;
    const ceFootprint = ce1mRaw.length >= 8 ? analyzeSubBarFootprint(ce1mRaw, 6) : null;
    const peFootprint = pe1mRaw.length >= 8 ? analyzeSubBarFootprint(pe1mRaw, 6) : null;
    const futFootprint5m = f1mRaw.length >= 8 ? analyze5mFootprint(f1mRaw, 6) : null;
    const ceFootprint5m = ce1mRaw.length >= 8 ? analyze5mFootprint(ce1mRaw, 6) : null;
    const peFootprint5m = pe1mRaw.length >= 8 ? analyze5mFootprint(pe1mRaw, 6) : null;

    const optDepth = isBear ? peDepth : ceDepth;
    const optFootprint = isBear ? peFootprint : ceFootprint;
    const optFootprint5m = isBear ? peFootprint5m : ceFootprint5m;

    const intel = buildUnifiedOrderFlowIntel({
      symbol: sym,
      futContract: fut?.tradingSymbol || `${sym} FUT`,
      futDepth,
      futFootprint,
      futFootprint5m,
      optDepth,
      optFootprint,
      optFootprint5m,
      optContract,
      ceContract,
      ceDepth,
      ceFootprint,
      ceFootprint5m,
      peContract,
      peDepth,
      peFootprint,
      peFootprint5m,
    });
    _orderFlowIntelBySymbol[sym] = intel;
    _orderFlowCacheTs[sym] = Date.now();
    return intel;
  } catch {
    return _orderFlowIntelBySymbol[sym] || null;
  }
}

async function runScanner() {
  if (_scannerRunning) {
    // Watchdog recovery: never allow _scannerRunning to stay permanently jammed past 45s
    if (_scannerStartedAt && Date.now() - _scannerStartedAt > 45_000) {
      _scannerRunning = false;
      markJobEnd("scanner", false, "Scanner watchdog reset stale lock (>45s)", true, "SCAN");
    } else {
      return;
    }
  }
  _scannerRunning = true;
  _scannerStartedAt = Date.now();
  const _scanStart = _scannerStartedAt;
  markJobStart("scanner", `Scanning ${getPairs().length} indices`);
  let _scanOkCount = 0;
  let _scanErrCount = 0;
  let _scanSigNotes = [];
  try {
    const token = getUpstoxToken();
    const scanSnapshots = [];

    // Pass 1: Fetch & analyze ALL configured indices, invalidate flipped plans, manage existing OPEN/pending positions
    for (const pair of getPairs()) {
      const _pStart = Date.now();
      try {
        const [candles, htfCandles, ocRes] = await withStepTimeout(
          Promise.all([
            fetchLiveCandles(pair, "5"),
            fetchLiveCandles(pair, "15"),
            fetchOptionChainData(pair, token),
          ]),
          15_000,
          [[], [], { rows: [], expiry: "--", trendBias: "NEUTRAL" }]
        );
        const rows = ocRes?.rows || [];
        if (!candles.length || !rows.length) {
          recordRuntimeEvent({
            category: "API",
            source: `upstox-${pair.symbol}`,
            status: "WARN",
            ok: true,
            ms: Date.now() - _pStart,
            message: `${pair.symbol} returned ${candles.length} candles / ${rows.length} OC rows`,
          });
        }
        const macro = {
          ...getMacroContext(),
          optionEvidence: { live: true, expiry: ocRes?.expiry, fetchedAt: ocRes?.fetchedAt },
          todayTrades: getTodayTradesList(),
          timingRadar: getTimingRadarForUi(getVaultCandleProbabilityStats(getPairs().map((p) => p.symbol))),
        };
        const trendBias = getMarketTrendBias(candles, null, macro.constituents?.[pair.symbol]) || ocRes?.trendBias || "NEUTRAL";
        _trendBiasBySymbol[pair.symbol] = trendBias;
        ocRes.trendBias = trendBias;

        const pendingNow = _pendingPlans[pair.symbol];
        if (pendingNow && candles.length >= 22) {
          const lastMs = new Date(candles[candles.length - 1].ts).getTime();
          const cIdx = !isNaN(lastMs) && Date.now() - lastMs < 300_000 ? candles.length - 2 : candles.length - 1;
          const sInd = precomputeIndicators(candles);
          const sBar = candles[cIdx];
          const sEma = sInd.ema20[cIdx];
          const sVwap = sInd.vwapArr[cIdx];
          const flippedOpp =
            (pendingNow.option_type === "CE" && sBar.c < sVwap && sBar.c < sEma) ||
            (pendingNow.option_type === "PE" && sBar.c > sVwap && sBar.c > sEma);
          if (flippedOpp) {
            _lastPlanMessage = `Cancelled stale pullback ${pendingNow.contract}: index structure reversed below/above VWAP+EMA20`;
            markSignalDismissed(pendingNow);
            delete _pendingPlans[pair.symbol];
          }
        }

        const specialStrike = _activeTrades[pair.symbol]?.status === "OPEN"
          ? _activeTrades[pair.symbol].strike
          : _pendingPlans[pair.symbol]?.strike || null;
        const optCandlesByKey = await withStepTimeout(
          fetchLiveOptionCandlesForSymbol(pair, rows, specialStrike, trendBias),
          14_000,
          _optCandlesBySymbol[pair.symbol] || {}
        );
        _optCandlesBySymbol[pair.symbol] = optCandlesByKey;
        const orderFlowIntel = await withStepTimeout(
          fetchOrderFlowIntelForSymbol(pair, rows, specialStrike, trendBias, token),
          12_000,
          _orderFlowIntelBySymbol[pair.symbol] || null
        );
        if (orderFlowIntel) {
          macro.orderFlowIntel = { ...(macro.orderFlowIntel || {}), [pair.symbol]: orderFlowIntel };
          recordPreMoveWatchEvent(orderFlowIntel, rows);
        }
        const enrichedOc = enrichOcDataWithLiveFlow(pair.symbol, ocRes);
        const rawTrade = analyzeIntradaySignal(pair.symbol, candles, enrichedOc.rows, htfCandles, optCandlesByKey, macro);
        if (orderFlowIntel) rawTrade.orderFlowIntel = orderFlowIntel;
        recordCounterfactualEvent(rawTrade);
        const trade = rawTrade.has_trade && isSignalDismissed(rawTrade)
          ? { ...rawTrade, has_trade: false, action: `WAITING NEXT BAR (${pair.symbol} window dismissed)` }
          : rawTrade;

        let activeTrade = null;
        if (_activeTrades[pair.symbol]?.status === "OPEN" || _pendingPlans[pair.symbol]) {
          activeTrade = updateActiveTrade(pair.symbol, trade, enrichedOc.rows, optCandlesByKey);
        }

        _scannerState.results[pair.symbol] = { ...trade, trendBias, activeTrade };
        scanSnapshots.push({ symbol: pair.symbol, candles, trade, rows: enrichedOc.rows, optCandlesByKey, trendBias });
        _scanOkCount += 1;
        _scanSigNotes.push(`${pair.symbol}:${trade.has_trade ? `${trade.option_type}(${trade.score})` : trade.confidence === "WAIT (STALE FEED)" ? "STALE" : "WAIT"}`);
      } catch (scanErr) {
        _scanErrCount += 1;
        recordRuntimeEvent({
          category: "API",
          source: `scanner-${pair.symbol}`,
          status: "ERR",
          ok: false,
          ms: Date.now() - _pStart,
          message: scanErr?.message || `Scan error on ${pair.symbol}`,
          detail: String(scanErr?.stack || "").slice(0, 600),
        });
      }
    }

    observeLiveMarketSnapshot(scanSnapshots, getMacroContext());
    const vaultStats = getVaultCandleProbabilityStats(getPairs().map((p) => p.symbol));
    await withStepTimeout(
      observeKeyTimingsInScanner({
        scanSnapshots,
        macro: getMacroContext(),
        vaultStats,
        pairs: getPairs(),
        token,
      }),
      10_000,
      null
    ).catch(() => { });
    const ocRowsBySym = {};
    for (const s of scanSnapshots) ocRowsBySym[s.symbol] = s.rows;
    evaluateCounterfactualOutcomes(ocRowsBySym, {});

    // Pass 2: Cross-Index Arbiter — enforces daily trade/loss/streak limits and prefers L2/5m confirmed flow
    const anyOpenGlobal = Object.values(_activeTrades).some((t) => t && t.status === "OPEN");
    const riskState = getTodayRiskState(loadStrategyConfig());
    if (!anyOpenGlobal && !riskState.blocked && Date.now() - _lastTradeClosedAt >= 180_000) {
      const rankScoreFn = (item) =>
        Number(item?.trade?.playbookRank?.rankScore ?? -50) +
        Number(item?.trade?.score || 0) * 3 +
        (item?.trade?.orderFlowConfirmed ? 6 : 0);
      const valid = scanSnapshots
        .filter((s) => s.trade?.has_trade && s.trade.entry > 0 && !isSignalDismissed(s.trade))
        .sort((a, b) => rankScoreFn(b) - rankScoreFn(a));

      if (valid.length > 0) {
        const best = valid[0];
        const activeTrade = updateActiveTrade(best.symbol, best.trade, best.rows, best.optCandlesByKey);
        _scannerState.results[best.symbol] = { ...best.trade, trendBias: best.trendBias, activeTrade };
      }
    }

    _scannerState.lastScan = new Date().toLocaleTimeString("en-IN");
    const _scanMs = Date.now() - _scanStart;
    markJobEnd(
      "scanner",
      _scanErrCount === 0,
      `Scan ${_scanMs}ms · ${_scanOkCount}/${getPairs().length} OK · ${_scanSigNotes.join(" · ")}`,
      true,
      "SCAN"
    );
    generateDailyMarketBriefWithLLM(getMacroContext(), loadStrategyPlaybook(), false).catch(() => { });
    refreshGapOutlookFromCache(false).catch(() => { });
  } catch (fatalScanErr) {
    markJobEnd("scanner", false, fatalScanErr?.message || "Scanner fatal error", true, "SCAN");
  } finally {
    _scannerRunning = false;
    _scannerStartedAt = 0;
  }
}

function getGlobalBuyerRadar() {
  const all = Object.values(_buyerRadarBySymbol).flat();
  all.sort((a, b) => (b.flowScore || 0) - (a.flowScore || 0));
  return all.slice(0, 8);
}

function buildBestSignalPayload() {
  const todayTrades = getTodayTradesList();
  const riskState = getTodayRiskState(loadStrategyConfig());
  const maxReached = riskState.blocked;
  const buyerRadar = getGlobalBuyerRadar();
  const rawMacro = getMacroContext();
  const hwSource = Array.isArray(rawMacro.heavyweights)
    ? rawMacro.heavyweights
    : Object.entries(rawMacro.heavyweights || {}).map(([sym, q]) => ({ symbol: sym, ...(q || {}) }));
  const hwArr = hwSource.map((q) => ({
    symbol: q.symbol,
    pChange: Number((q?.pChange ?? 0).toFixed(2)),
    weightPct: q.weightPct ?? null,
    vwapDiffPct: q.vwapDiffPct ?? null,
    buyPct: q.buyPct ?? null,
    dir: Number(q?.pChange ?? 0) >= 0 ? "BULL" : "BEAR",
  }));
  const macro = { ...rawMacro, heavyweights: hwArr };
  const aiMem = loadAiResearchMemory();
  const aiStatus = {
    routerOnline: researchState.routerOnline,
    activeProvider: researchState.activeProvider,
    activeModel: researchState.activeModel,
    phase: researchState.phase,
    totalExperiments: aiMem.totalExperiments || 0,
    promotedExperiments: aiMem.promotedExperiments || 0,
    ...getAiTelemetry(),
  };
  const aiBrief = getFreshDailyMarketBrief(rawMacro, loadStrategyPlaybook());
  const behaviorSummary = getBehaviorLearningContext();
  const gapOutlook = getGapSnapshotForUi();
  const vaultStats = getVaultCandleProbabilityStats(getPairs().map((p) => p.symbol));
  const timingRadar = getTimingRadarForUi(vaultStats);
  const groww = getGrowwSnapshotForUi();
  const sharedMeta = { buyerRadar, todayTrades, riskState, macro, aiBrief, aiStatus, behaviorSummary, gapOutlook, timingRadar, groww, orderFlowIntel: _orderFlowIntelBySymbol };

  const openList = Object.values(_activeTrades).filter((t) => t && t.status === "OPEN");
  if (openList.length > 0) {
    openList.sort((a, b) => (b.pnlPct || 0) - (a.pnlPct || 0));
    const bestOpen = openList[0];
    const sig = _scannerState.results[bestOpen.symbol] || {};
    const aiAdvice = getOpenTradeAdviceAsync(bestOpen, rawMacro);
    const windowSecsLeft = bestOpen.userConfirmed
      ? null
      : Math.max(0, Math.ceil((180_000 - (Date.now() - (bestOpen.entryTs || Date.now()))) / 1000));
    const enrichedOpen = { ...(aiAdvice ? { ...bestOpen, aiAdvice } : bestOpen), windowSecsLeft };
    const agentThought = !bestOpen.userConfirmed
      ? `CMP ENTRY WINDOW OPEN (${bestOpen.contract}): Enter ₹${bestOpen.entryWindowLow}–₹${bestOpen.entryWindowHigh} (Live ₹${bestOpen.currentLtp} · ${windowSecsLeft}s left). Click 'Confirm My Entry' once taken!`
      : aiAdvice?.note
        ? `AI Position Manager (${aiAdvice.stance}): ${aiAdvice.note}`
        : `Managing ${bestOpen.contract}: ${bestOpen.orderFlow || "Tracking option momentum"} · SL @ ₹${bestOpen.sl} (${bestOpen.trailNote})`;
    return { success: true, trade: sig, activeTrade: enrichedOpen, pendingPlan: null, maxReached, agentThought, ...sharedMeta };
  }

  if (maxReached) {
    return {
      success: true,
      trade: { has_trade: false, action: riskState.blockedReason || "DAILY LIMIT REACHED" },
      activeTrade: todayTrades[0] || null,
      pendingPlan: null,
      maxReached: true,
      riskState,
      agentThought: `${riskState.blockedReason} · Net ₹${riskState.realizedNetPnl} · Protecting capital for tomorrow.`,
      ...sharedMeta,
    };
  }

  const cooldownLeftMs = 180_000 - (Date.now() - _lastTradeClosedAt);
  if (cooldownLeftMs > 0) {
    const secs = Math.ceil(cooldownLeftMs / 1000);
    return {
      success: true,
      trade: { has_trade: false, action: `COOLDOWN (${secs}s) · WATCHING NEXT STRUCTURE` },
      activeTrade: todayTrades[0] || null,
      pendingPlan: null,
      maxReached: false,
      agentThought: `Cooldown ${secs}s`,
      ...sharedMeta,
    };
  }

  const scorePriority = (item) =>
    Number(item?.playbookRank?.rankScore ?? -50) +
    Number(item?.score || 0) * 3 +
    (item?.orderFlowConfirmed ? 6 : 0);

  const pendingList = Object.values(_pendingPlans).filter(Boolean).sort((a, b) => scorePriority(b) - scorePriority(a));
  if (pendingList.length > 0) {
    const p = pendingList[0];
    const sig = _scannerState.results[p.symbol] || {};
    const aiVerdict = getLiveSignalVerdictAsync(sig?.has_trade ? sig : p, rawMacro);
    const rankTag = p.playbookRank ? ` [${p.playbookRank.grade} Rank #${p.playbookRank.rank}]` : "";
    const agentThought = `Tracking ${p.contract}${rankTag} @ ₹${p.currentLtp} -> Zone ₹${p.entryZoneLow}–₹${p.entryZoneHigh} (Buyers ${p.buyerPct ?? "--"}%)`;
    return { success: true, trade: aiVerdict ? { ...sig, aiVerdict } : sig, activeTrade: todayTrades[0] || null, pendingPlan: p, maxReached: false, agentThought, ...sharedMeta };
  }

  const allScanned = Object.values(_scannerState.results).filter(Boolean);
  const candidates = allScanned.filter((s) => s.has_trade);
  if (candidates.length > 0) {
    candidates.sort((a, b) => scorePriority(b) - scorePriority(a));
    const top = candidates[0];
    const aiVerdict = getLiveSignalVerdictAsync(top, rawMacro);
    const enrichedTop = aiVerdict ? { ...top, aiVerdict } : top;
    const rankTag = top.playbookRank ? ` · ${top.playbookRank.grade} #${top.playbookRank.rank}` : "";
    return {
      success: true,
      trade: enrichedTop,
      activeTrade: top.activeTrade || null,
      pendingPlan: null,
      maxReached: false,
      agentThought: `${top.symbol} ${top.setup} (${top.score}/19${rankTag}) · ${top.structureNote || ""}`,
      ...sharedMeta,
    };
  }

  const skipped = allScanned.find((s) => String(s.action || "").startsWith("SKIPPED CHASE"));
  const activeSyms = Object.entries(_scannerState.results || {})
    .map(([sym, s]) => `${sym}:${s?.regime || s?.trendBias || "--"}`)
    .join(" · ");
  const topFlow = buyerRadar?.[0];
  const dynamicScanNote = [
    activeSyms || null,
    topFlow ? `${topFlow.contract} ${topFlow.buyerPct}%B/${topFlow.volRatio}xV` : null,
    learnerState.currentAsset && learnerState.currentAsset !== "IDLE" ? learnerState.currentAsset : learnerState.phase,
    vaultState.isRunning ? vaultState.currentWindow : null,
  ].filter(Boolean).join(" | ");
  const agentThought =
    _lastPlanMessage ||
    (skipped ? skipped.reason : allScanned.find((s) => s?.mindDecision?.thesis && !s.has_trade)?.mindDecision?.thesis) ||
    dynamicScanNote ||
    `Sync ${_scannerState.lastScan || "--"}`;

  return {
    success: true,
    trade: { has_trade: false, action: skipped ? skipped.action : activeSyms ? `SCANNING ${activeSyms}` : "SCANNING..." },
    activeTrade: todayTrades[0] || null,
    pendingPlan: null,
    maxReached: false,
    agentThought,
    ...sharedMeta,
  };
}

app.get("/api/best-signal", (_req, res) => {
  res.json(buildBestSignalPayload());
});

// 1-Click Manual Fill Override / Entry Confirmation ("I Took This Trade @ ₹X"), Skip Missed Entry & Manual Close
app.post("/api/trade/enter", requireOperatorAuth, (req, res) => {
  const { symbol, entryPrice } = req.body || {};
  const sym = symbol || Object.values(_activeTrades).find((t) => t?.status === "OPEN")?.symbol;
  const ex = sym ? _activeTrades[sym] : null;
  if (!ex || ex.status !== "OPEN") {
    return res.status(404).json({ success: false, error: "No OPEN trade found" });
  }
  const fill = Number(entryPrice || ex.currentLtp || ex.entry);
  if (fill > 0) {
    const cfg = loadStrategyConfig();
    const rr = ex.rr || cfg.rrTarget || 3.5;
    ex.entry = Number(fill.toFixed(2));
    ex.sl = Number((ex.entry - ex.risk).toFixed(2));
    ex.tp1 = Number((ex.entry + ex.risk * rr).toFixed(2));
    ex.tp2 = Number((ex.entry + ex.risk * (rr + 0.5)).toFixed(2));
    ex.tp3 = Number((ex.entry + ex.risk * (rr + 1.0)).toFixed(2));
    ex.peakPrice = Math.max(ex.entry, ex.currentLtp || ex.entry);
    const curr = Number(ex.currentLtp || ex.entry);
    ex.pnl = Number((curr - ex.entry).toFixed(2));
    ex.lotPnl = Number((ex.pnl * (ex.lotSize || 1)).toFixed(2));
    ex.pnlPct = ex.entry > 0 ? Number(((ex.pnl / ex.entry) * 100).toFixed(1)) : 0;
    ex.userConfirmed = true;
    ex.cmpWindowStatus = "CONFIRMED";
    ex.entryTs = Date.now();
    ex.entryTime = new Date().toLocaleTimeString("en-IN");
    ex.trailNote = `Confirmed Entry @ ₹${ex.entry} (Tracking SL/Trail/Target)`;
  }
  res.json({ success: true, activeTrade: ex, bestSignal: buildBestSignalPayload() });
});

app.post("/api/trade/miss", requireOperatorAuth, (req, res) => {
  const { symbol } = req.body || {};
  const sym = symbol || Object.values(_activeTrades).find((t) => t?.status === "OPEN")?.symbol;
  const ex = sym ? _activeTrades[sym] : null;
  if (!ex) {
    return res.status(404).json({ success: false, error: "No trade window found" });
  }
  markSignalDismissed(ex);
  _lastPlanMessage = `Skipped/Missed ${ex.contract} — waiting cleanly for next clean setup (0 trade slots used)`;
  delete _activeTrades[sym];
  res.json({ success: true, bestSignal: buildBestSignalPayload() });
});

app.post("/api/trade/close", requireOperatorAuth, (req, res) => {
  const { symbol } = req.body || {};
  const sym = symbol || Object.values(_activeTrades).find((t) => t?.status === "OPEN")?.symbol;
  const ex = sym ? _activeTrades[sym] : null;
  if (!ex || ex.status !== "OPEN") {
    return res.status(404).json({ success: false, error: "No OPEN trade found" });
  }
  const curr = Number(ex.currentLtp || ex.entry);
  closeActiveTrade(ex, curr, "CLOSED_MANUAL", `MANUAL EXIT AT ₹${curr} (${ex.lotPnl >= 0 ? "+" : ""}₹${ex.lotPnl})`);
  res.json({ success: true, activeTrade: ex, closedTrade: ex, todayTrades: getTodayTradesList(), bestSignal: buildBestSignalPayload() });
});

app.post("/api/plan/cancel", requireOperatorAuth, (req, res) => {
  const { symbol } = req.body || {};
  if (symbol && _pendingPlans[symbol]) {
    markSignalDismissed(_pendingPlans[symbol]);
    _lastPlanMessage = `User cancelled pending pullback plan for ${_pendingPlans[symbol].contract}`;
    delete _pendingPlans[symbol];
  } else {
    for (const k of Object.keys(_pendingPlans)) {
      markSignalDismissed(_pendingPlans[k]);
      delete _pendingPlans[k];
    }
    _lastPlanMessage = "User cancelled pending pullback plan";
  }
  res.json({ success: true, bestSignal: buildBestSignalPayload() });
});

app.post("/api/plan/execute", requireOperatorAuth, (req, res) => {
  const { symbol } = req.body || {};
  const plan = (symbol && _pendingPlans[symbol]) || Object.values(_pendingPlans)[0];
  if (!plan) {
    return res.status(404).json({ success: false, message: "No active pending plan found" });
  }
  const cfg = loadStrategyConfig();
  const pair = getPair(plan.symbol);
  const fill = Number(plan.currentLtp || plan.plannedEntry);
  const activeTrade = createActiveTradeFromSignal(
    plan.symbol,
    pair?.lotSize || plan.lotSize || 1,
    fill,
    { ...plan, userConfirmed: true, entryNote: `MANUAL PLAN TRIGGER @ ₹${fill}` },
    cfg
  );
  res.json({ success: true, activeTrade, bestSignal: buildBestSignalPayload() });
});

// Server-Sent Events (SSE) live stream eliminating HTTP polling spam
let _liveTickRunning = false;

async function runLivePositionAndMtmTick() {
  if (_liveTickRunning) return;
  _liveTickRunning = true;
  try {
    const pairs = getPairs();
    const token = getUpstoxToken();
    const openTrades = Object.values(_activeTrades).filter((t) => t && t.status === "OPEN");
    const pendingPlans = Object.values(_pendingPlans).filter(Boolean);
    const cfKeys = getBehaviorLearningContext().activeCounterfactualKeys || [];
    const extraKeys = [
      ...openTrades.map((t) => t.instrument_key),
      ...pendingPlans.map((p) => p.instrument_key),
      ...cfKeys,
    ].filter(Boolean);
    if (!openTrades.length && !pendingPlans.length && !cfKeys.length) return;

    const upstoxQuotes = await fetchUpstoxLiveQuotes(pairs, token, extraKeys);
    const streamOcRowsBySym = {};
    for (const p of pairs) {
      if (Array.isArray(_ocCache[p.symbol]?.data?.rows)) {
        streamOcRowsBySym[p.symbol] = _ocCache[p.symbol].data.rows;
      }
    }
    evaluateCounterfactualOutcomes(streamOcRowsBySym, upstoxQuotes);

    // Update any OPEN trade's live option LTP / trailing SL / exits
    for (const ot of openTrades) {
      const ltp = ot.instrument_key ? upstoxQuotes[ot.instrument_key]?.last : null;
      if (ltp != null && Number(ltp) > 0) {
        const synRow = {
          strike: ot.strike,
          [ot.option_type === "CE" ? "ce_ltp" : "pe_ltp"]: ltp,
        };
        updateActiveTrade(
          ot.symbol,
          { has_trade: false },
          [synRow],
          _optCandlesBySymbol[ot.symbol] || {}
        );
      } else if (!ot.userConfirmed && Date.now() - (ot.entryTs || Date.now()) > 180_000) {
        _lastPlanMessage = `Expired CMP Window (3m unconfirmed) for ${ot.contract} — waiting for fresh structure`;
        delete _activeTrades[ot.symbol];
      }
    }

    // Track PENDING_ENTRY pullback/retest plans against live ticks
    for (const plan of pendingPlans) {
      const ltp = plan.instrument_key ? upstoxQuotes[plan.instrument_key]?.last : plan.currentLtp;
      if (ltp != null && Number(ltp) > 0) {
        evaluatePendingPlanTick(plan, ltp, _optCandlesBySymbol[plan.symbol] || {});
      } else if (Date.now() > plan.expiresAt) {
        _lastPlanMessage = `Expired stale pullback for ${plan.contract}`;
        delete _pendingPlans[plan.symbol];
      }
    }
  } catch {
    // non-blocking live MTM tick
  } finally {
    _liveTickRunning = false;
  }
}

app.get("/api/stream", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  const streamSymbol = String(req.query.symbol || "").toUpperCase().trim() || getPairs()[0]?.symbol || "NIFTY";
  let tickInFlight = false;
  let closed = false;

  const sendTick = async () => {
    if (closed || tickInFlight || res.writableEnded || res.destroyed) return;
    tickInFlight = true;
    try {
      const pairs = getPairs();
      const token = getUpstoxToken();
      const streamPair = pairs.find((p) => p.symbol === streamSymbol) || pairs[0];
      let cachedOc = _ocCache[streamSymbol]?.data;
      if (!cachedOc && streamPair && token) {
        cachedOc = await fetchOptionChainData(streamPair, token).catch(() => null);
      }
      const ocKeys = (cachedOc?.rows || []).flatMap((r) => [r.ce_instrument_key, r.pe_instrument_key]).filter(Boolean);
      const upstoxQuotes = await fetchUpstoxLiveQuotes(pairs, token, ocKeys);
      if (closed || res.writableEnded || res.destroyed) return;

      const liveBias = getMarketTrendBias(
        _indexCandlesBySymbol[streamSymbol] || [],
        upstoxQuotes[streamPair?.instrument_key],
        _macroCache.constituents?.[streamSymbol]
      );
      _trendBiasBySymbol[streamSymbol] = liveBias;
      const ocWithBias = cachedOc
        ? { ...cachedOc, spot: upstoxQuotes[streamPair?.instrument_key]?.last ?? cachedOc.spot, trendBias: liveBias }
        : null;
      const liveOc = ocWithBias ? enrichOcDataWithLiveFlow(streamSymbol, ocWithBias, upstoxQuotes) : null;

      const indices = pairs.map((p) => {
        const uq = upstoxQuotes[p.instrument_key];
        return {
          symbol: p.symbol,
          name: p.name || p.symbol,
          exchange: p.exchange || "NSE",
          ...(uq || { last: null, change: 0, pChange: 0 }),
        };
      });
      const payload = {
        indices,
        bestSignal: buildBestSignalPayload(),
        optionChain: liveOc,
        timestamp: new Date().toLocaleTimeString("en-IN"),
      };
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      // ignore closed stream
    } finally {
      tickInFlight = false;
    }
  };

  sendTick();
  const timer = setInterval(sendTick, 1500);
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
  };
  req.on("close", cleanup);
  res.on("close", cleanup);
});

app.get("/api/scanner", (_req, res) => {
  res.json({ success: true, ..._scannerState, orderFlowIntel: _orderFlowIntelBySymbol, mlAdvisory: getLatestMlReport() });
});

app.get("/api/orderflow", async (req, res) => {
  try {
    const pair = getPair(req.query.symbol);
    const token = getUpstoxToken();
    const cachedOc = _ocCache[pair.symbol]?.data;
    const rows = Array.isArray(cachedOc?.rows) && cachedOc.rows.length
      ? cachedOc.rows
      : ((await fetchOptionChainData(pair, token).catch(() => null))?.rows || []);
    const bias = _scannerState.results?.[pair.symbol]?.trendBias || cachedOc?.trendBias || "NEUTRAL";
    const specialStrike = _activeTrades[pair.symbol]?.strike || _pendingPlans[pair.symbol]?.strike || null;
    const data = await fetchOrderFlowIntelForSymbol(pair, rows, specialStrike, bias, token, 3_000);
    res.json({ success: Boolean(data), symbol: pair.symbol, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err?.message || "Order flow fetch failed" });
  }
});

app.get("/api/backtest", (req, res) => {
  const pair = getPair(req.query.symbol);
  const learned = loadLearnedPatterns();
  const stats = (learned.patterns || []).filter((p) => p.symbol === pair.symbol);
  res.json({ success: true, symbol: pair.symbol, stats });
});

function sanitizeManifestForApi(m) {
  const { units: _u, unitSummaries: _s, ...summary } = m || {};
  return summary;
}

app.get("/api/gap-outlook", (_req, res) => {
  res.json({ success: true, ...getGapSnapshotForUi() });
});

app.post("/api/gap-outlook/scan", requireOperatorAuth, async (req, res) => {
  const unlock = Boolean(req.body?.unlock || req.query?.unlock === "1" || req.query?.unlock === "true");
  const lockNow = Boolean(req.body?.lockNow || req.query?.lockNow === "1" || req.query?.lockNow === "true");
  const data = await refreshGapOutlookFromCache(true, { unlock, lockNow });
  res.json({ success: true, ...data, snapshot: getGapSnapshotForUi() });
});

app.get("/api/news/moneycontrol", async (req, res) => {
  try {
    const force = req.query?.force === "1" || req.query?.force === "true";
    const data = await fetchMoneycontrolMarketNews({ force, maxAgeMs: 120_000, includeAi: force });
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: err?.message || "Failed to load Moneycontrol news" });
  }
});

app.get("/api/timing-radar", (_req, res) => {
  const vaultStats = getVaultCandleProbabilityStats(getPairs().map((p) => p.symbol));
  res.json({ success: true, ...getTimingRadarForUi(vaultStats) });
});

app.get("/api/groww/status", requireOperatorAuth, async (_req, res) => {
  const snap = getGrowwSnapshotForUi();
  if (!snap.lastSyncAt) {
    const fresh = await syncGrowwAccountSnapshot(false);
    return res.json({ success: true, ...fresh });
  }
  res.json({ success: true, ...snap });
});

app.post("/api/groww/sync", requireOperatorAuth, async (_req, res) => {
  const snap = await syncGrowwAccountSnapshot(true);
  res.json({ success: true, ...snap });
});

app.get("/api/learning", async (_req, res) => {
  const learned = loadLearnedPatterns();
  const playbook = loadStrategyPlaybook();
  const vaultManifest = sanitizeManifestForApi(loadVaultManifest());
  const aiResearch = await getAiResearchSnapshot().catch(() => null);
  res.json({ success: true, state: learnerState, learned, playbook, vault: { state: vaultState, manifest: vaultManifest }, aiResearch });
});

app.get("/api/playbook", (_req, res) => {
  res.json({ success: true, ...loadStrategyPlaybook() });
});

app.get("/api/vault", (_req, res) => {
  res.json({ success: true, state: vaultState, manifest: sanitizeManifestForApi(loadVaultManifest()) });
});

app.post("/api/vault/run", requireOperatorAuth, (_req, res) => {
  runVaultBatch(getUpstoxToken(), 3, true);
  res.json({ success: true, message: "Expired Historical Vault batch scan started" });
});

app.post("/api/vault/toggle", requireOperatorAuth, (_req, res) => {
  vaultState.autoEnabled = !vaultState.autoEnabled;
  res.json({ success: true, autoEnabled: vaultState.autoEnabled });
});

app.post("/api/learning/run", requireOperatorAuth, (_req, res) => {
  runDeepLearningCycle(getUpstoxToken);
  res.json({ success: true, message: "Strategy Evolution Agent cycle started" });
});

app.get("/api/ai/status", async (_req, res) => {
  const status = await getAiRouterStatus();
  res.json({ success: true, ...status });
});

app.get("/api/ai/research", async (_req, res) => {
  const snapshot = await getAiResearchSnapshot();
  res.json({ success: true, ...snapshot });
});

app.get("/api/sentinel/auth-bootstrap", (req, res) => {
  const fetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  const origin = req.headers.origin;
  const hostOrigin = req.headers.host ? `http://${req.headers.host}` : null;
  const hasBrowserContext = Boolean(origin) || fetchSite === "same-origin" || fetchSite === "same-site";
  if (!isLoopbackIp(req.ip) || !hasBrowserContext || fetchSite === "cross-site" || (origin && !isAllowedOrigin(origin)) || (hostOrigin && !isAllowedOrigin(hostOrigin))) {
    return res.status(403).json({ ok: false, error: "Loopback browser operator origin required" });
  }
  res.setHeader("Cache-Control", "no-store");
  return res.json({ ok: true, token: getOperatorToken() });
});

app.get("/api/sentinel/status", requireOperatorAuth, (req, res) => {
  const limit = Math.min(200, Math.max(20, Number(req.query.limit || 80)));
  res.json(getAutomationSnapshot(limit));
});

app.post("/api/sentinel/analyze", requireOperatorAuth, async (_req, res) => {
  const result = await runRagDiagnosisCycle({ force: true, maxDiagnose: 2 });
  res.json({ success: true, result, snapshot: getAutomationSnapshot(100) });
});

app.get("/api/sentinel/chat", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, history: getAgentChatHistory() });
});

app.post("/api/sentinel/chat", requireOperatorAuth, async (req, res) => {
  const message = String(req.body?.message || "").trim();
  const out = await askAutomationAgent(message);
  res.json({ success: Boolean(out.ok), ...out, snapshot: getAutomationSnapshot(100) });
});

app.post("/api/sentinel/chat/clear", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, history: clearAgentChatHistory() });
});

app.post("/api/sentinel/patch/propose", requireOperatorAuth, async (req, res) => {
  const { instruction, issueId } = req.body || {};
  const issue = issueId ? (getAutomationSnapshot(20).rag?.openIssues || []).find((i) => i.id === issueId) || null : null;
  const out = await proposePatchWithRag({ instruction: String(instruction || ""), issue });
  res.json({ success: Boolean(out.ok), ...out, patches: getPatchSnapshot(), snapshot: getAutomationSnapshot(100) });
});

app.post("/api/sentinel/patch/apply", requireOperatorAuth, (req, res) => {
  const patchId = String(req.body?.patchId || "");
  const patch = getPatchSnapshot().patches?.find((p) => p.id === patchId);
  const approvalId = req.body?.approvalId || patch?.approvalId || null;
  const operatorToken = String(req.headers["x-agent-token"] || req.headers.authorization?.replace(/^Bearer\s+/i, "") || "").trim();
  const out = applyPatchById(patchId, { triggeredBy: "USER_UI", approvalId });
  let restartOut = null;
  if (out.ok && out.needsRestart && getLifecycleSnapshot().autoRestartEnabled) {
    restartOut = triggerGracefulRestart({
      reason: `User applied verified patch ${out.patch?.id} (${out.patch?.targetFile})`,
      patchId: out.patch?.id || null,
      targetFile: out.patch?.targetFile || null,
      triggeredBy: "USER_UI",
      operatorToken,
      delayMs: 1800,
    });
  }
  res.status(out.blocked ? 403 : 200).json({ success: Boolean(out.ok), ...out, restartOut, patches: getPatchSnapshot(), snapshot: getAutomationSnapshot(100) });
});

app.post("/api/sentinel/patch/rollback-request", requireOperatorAuth, (req, res) => {
  const patchId = String(req.body?.patchId || "");
  const patch = getPatchSnapshot().patches?.find((p) => p.id === patchId);
  if (!patch) return res.status(404).json({ success: false, error: "Patch not found" });
  const targetFile = patch.policyPath || (patch.targetFile.startsWith("src/") ? patch.targetFile : `src/${patch.targetFile}`);
  const apr = requestApproval("rollback_patch", { patchId: patch.id, targetFile, diffHash: patch.diffHash }, `UI rollback ${patch.id}`, true);
  res.json({ success: true, approvalId: apr.id, approval: apr });
});

app.post("/api/sentinel/patch/rollback", requireOperatorAuth, (req, res) => {
  const patchId = String(req.body?.patchId || "");
  const approvalId = req.body?.approvalId || null;
  const out = rollbackPatchById(patchId, { approvalId });
  res.status(out.blocked ? 403 : 200).json({ success: Boolean(out.ok), ...out, patches: getPatchSnapshot(), snapshot: getAutomationSnapshot(100) });
});

app.post("/api/sentinel/patch/auto-toggle", requireOperatorAuth, (req, res) => {
  const operatorToken = String(req.headers["x-agent-token"] || req.headers.authorization?.replace(/^Bearer\s+/i, "") || "").trim();
  const out = setAutoApplySafe(Boolean(req.body?.enabled), { operatorToken });
  res.status(out.blocked ? 403 : 200).json({ success: Boolean(out.ok), ...out, patches: getPatchSnapshot() });
});

app.get("/api/sentinel/dialogue", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, dialogue: getDialogueSnapshot(), lifecycle: getLifecycleSnapshot() });
});

app.post("/api/sentinel/dialogue/step", requireOperatorAuth, async (_req, res) => {
  const out = await runAutonomousDialogueStep({ force: true });
  res.json({ success: Boolean(out?.ok), ...out, snapshot: getAutomationSnapshot(100) });
});

app.post("/api/sentinel/dialogue/clear", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, dialogue: clearAutonomousDialogue(), snapshot: getAutomationSnapshot(100) });
});

app.post("/api/sentinel/dialogue/toggle", requireOperatorAuth, (req, res) => {
  const dialogue = setAutonomousDialogueEnabled(Boolean(req.body?.enabled));
  res.json({ success: true, dialogue, snapshot: getAutomationSnapshot(100) });
});

app.post("/api/sentinel/lifecycle/auto-toggle", requireOperatorAuth, (req, res) => {
  const operatorToken = String(req.headers["x-agent-token"] || req.headers.authorization?.replace(/^Bearer\s+/i, "") || "").trim();
  const lifecycle = setAutoRestartEnabled(Boolean(req.body?.enabled), { operatorToken });
  res.status(lifecycle.blocked ? 403 : 200).json({ success: !lifecycle.blocked, lifecycle, snapshot: getAutomationSnapshot(100) });
});

app.post("/api/sentinel/lifecycle/restart", requireOperatorAuth, (req, res) => {
  const operatorToken = String(req.headers["x-agent-token"] || req.headers.authorization?.replace(/^Bearer\s+/i, "") || "").trim();
  const reason = String(req.body?.reason || "Manual graceful restart from Ops War-Room").trim();
  const out = triggerGracefulRestart({ reason, triggeredBy: "USER_UI", operatorToken, force: true, delayMs: 1400 });
  res.status(out.blocked ? 403 : 200).json({ success: Boolean(out.ok), ...out, lifecycle: getLifecycleSnapshot() });
});

app.get("/api/agent/memory", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, items: listMemoryItems() });
});

app.post("/api/agent/memory", requireOperatorAuth, (req, res) => {
  const { category = "INSTRUCTION", text = "" } = req.body || {};
  const item = upsertMemoryItem({ category, text, source: "user-ui" }, true);
  res.json({ success: Boolean(item), item, items: listMemoryItems() });
});

app.delete("/api/agent/memory/:id", requireOperatorAuth, (req, res) => {
  const ok = deleteMemoryItem(String(req.params.id || ""), true);
  res.json({ success: ok, items: listMemoryItems() });
});

app.get("/api/agent/tools", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, tools: listRegisteredTools(), approvals: getApprovalsSnapshot() });
});

app.post("/api/agent/approvals/resolve", requireOperatorAuth, (req, res) => {
  const { approvalId, approve = true } = req.body || {};
  const rec = resolveApproval(String(approvalId || ""), Boolean(approve), true);
  res.json({ success: Boolean(rec), rec, approvals: getApprovalsSnapshot() });
});

app.get("/api/agent/eval", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, report: getLastEvalReport() });
});

app.post("/api/agent/eval/run", requireOperatorAuth, async (_req, res) => {
  const report = await runAgentEvaluationSuite({ persistReport: true });
  res.json({ success: true, report, snapshot: getAutomationSnapshot(100) });
});

// --- Stage 5: Engineering Command Center (Lead Engineer <-> Developer) Endpoints & Secure SSE ---
app.get("/api/engineering/overview", requireOperatorAuth, (_req, res) => {
  res.json({
    success: true,
    git: getGitContext(),
    repoIndex: getWholeProjectIndexStats(),
    tasks: listEngineeringTasks(25),
    recovery: getEngineeringRecoverySnapshot(),
  });
});

app.get("/api/strategies/catalog", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, ...getStrategyCatalogSummary() });
});

app.get("/api/strategies/intelligence", requireOperatorAuth, async (req, res) => {
  const symbol = String(req.query?.symbol || "NIFTY").toUpperCase();
  const market = String(req.query?.market || "NSE_BSE").toUpperCase();
  const timeframe = String(req.query?.timeframe || "5m");
  const liveCandles = _indexCandlesBySymbol[symbol] || [];
  const candles = liveCandles.length >= 20 ? liveCandles : loadVaultCandlesForBacktest(symbol, { maxFiles: 10, split: "ALL" }).candles.slice(-200);
  const macro = getMacroContext();
  const vix = Number.isFinite(Number(macro?.indiaVix)) ? Number(macro.indiaVix) : null;
  const oc = _ocCache[symbol]?.data || null;
  const ofi = _orderFlowIntelBySymbol[symbol] || null;
  const result = selectBestStrategyForMarket({
    symbol,
    market,
    timeframe,
    candles,
    vix,
    optionChain: oc,
    orderFlow: ofi,
    isExpiry: Boolean(req.query?.isExpiry === "true"),
  });
  res.json({ success: true, intelligence: result });
});

app.post("/api/strategies/:strategyId/toggle", requireOperatorAuth, (req, res) => {
  const out = toggleStrategyEnabled(req.params.strategyId, Boolean(req.body?.enabled), String(req.body?.actorRoleId || "OPERATOR"));
  res.status(out.ok ? 200 : 404).json({ success: out.ok, ...out });
});

app.post("/api/strategies/:strategyId/improve", requireOperatorAuth, (req, res) => {
  const out = runAgentStrategyImprovementCycle({
    strategyId: req.params.strategyId,
    symbol: String(req.body?.symbol || "NIFTY").toUpperCase(),
    timeframe: String(req.body?.timeframe || "5m"),
    candles: Array.isArray(req.body?.candles) ? req.body.candles : null,
    proposedParameters: req.body?.parameters && typeof req.body.parameters === "object" ? req.body.parameters : null,
    reason: req.body?.reason || null,
    proposerRoleId: String(req.body?.proposerRoleId || "BACKTEST_ENGINEER"),
    reviewerRoleId: String(req.body?.reviewerRoleId || "QA_SECURITY_REVIEWER"),
  });
  res.status(out.ok ? 200 : out.blocked ? 403 : 422).json({ success: out.ok, ...out });
});

app.post("/api/strategies/:strategyId/rollback", requireOperatorAuth, (req, res) => {
  const out = rollbackStrategyVersion(req.params.strategyId, String(req.body?.targetVersion || "1.0.0"), String(req.body?.actorRoleId || "OPERATOR"));
  res.status(out.ok ? 200 : 404).json({ success: out.ok, ...out });
});

app.post("/api/strategies/:strategyId/backtest", requireOperatorAuth, (req, res) => {
  const strategy = getExecutableStrategy(req.params.strategyId);
  if (!strategy) return res.status(409).json({ success: false, status: "NOT_EXECUTABLE", error: "Strategy has no registered deterministic evaluator or required data is unavailable." });
  const symbol = String(req.body?.symbol || "NIFTY").toUpperCase();
  const timeframe = String(req.body?.timeframe || "5m");
  let candles = Array.isArray(req.body?.candles) ? req.body.candles : [];
  let datasetNote = null;
  if (!candles.length && req.body?.useVault !== false) {
    const loaded = loadVaultCandlesForBacktest(symbol, { maxFiles: Number(req.body?.maxFiles || 45), split: String(req.body?.split || "ALL") });
    if (loaded.ok) {
      candles = loaded.candles;
      datasetNote = `Vault (${loaded.filesUsed.length} files, split=${loaded.split})`;
    }
  }
  const commonOpts = {
    strategy,
    candles,
    symbol,
    market: req.body?.market || null,
    timeframe,
    initialCapital: Number(req.body?.initialCapital || 100000),
    slippageBps: Number(req.body?.slippageBps ?? 5),
    brokeragePerOrder: Number(req.body?.brokeragePerOrder ?? 20),
  };
  const result = req.body?.walkForward
    ? runWalkForwardBacktest({ ...commonOpts, folds: Number(req.body?.folds || 3) })
    : runCandleBacktest(commonOpts);
  if (result.ok) {
    if (datasetNote) result.datasetNote = datasetNote;
    appendToJsonShard("strategy_backtests", result.strategyId, result, { maxItems: 100 });
    recordStrategyBacktestSummary(result.strategyId, result);
  }
  res.status(result.ok ? 200 : 422).json({ success: result.ok, result });
});

// --- Workflow Continuation (AI Credit / Refresh Recovery) & Hybrid Vector RAG ---
app.get("/api/workflow/pending", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, continuation: getWorkflowContinuationSnapshot() });
});

app.post("/api/workflow/continue-all", requireOperatorAuth, async (req, res) => {
  const out = await resumeAllRemainingWorkflows({
    includeTasks: req.body?.includeTasks !== false,
    includeJobs: req.body?.includeJobs !== false,
    unpauseGlobal: req.body?.unpauseGlobal !== false,
  });
  res.json({ success: out.ok, ...out });
});

app.post("/api/workforce/engineering-dispatch", requireOperatorAuth, (req, res) => {
  const out = dispatchEngineeringWorkflow({
    instruction: req.body?.instruction || req.body?.message || "",
    targetArea: req.body?.targetArea || null,
    explicitEdits: Array.isArray(req.body?.explicitEdits) ? req.body.explicitEdits : null,
    executionMode: String(req.body?.executionMode || "standard"),
    offline: Boolean(req.body?.offline),
  });
  res.status(out.ok ? 202 : 400).json({ success: out.ok, ...out });
});

app.get("/api/rag/status", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, rag: getVectorRagStats() });
});

app.post("/api/rag/search", requireOperatorAuth, (req, res) => {
  const query = String(req.body?.query || "").trim();
  if (!query) return res.status(400).json({ success: false, error: "query is required" });
  const results = hybridRagSearch(query, {
    topK: Number(req.body?.topK ?? req.body?.limit ?? 8),
    namespace: req.body?.namespace || null,
    kinds: Array.isArray(req.body?.kinds) ? req.body.kinds : null,
  });
  res.json({ success: true, ...results });
});

app.post("/api/rag/reindex", requireOperatorAuth, async (_req, res) => {
  const out = await syncCodebaseToVectorRag(true);
  res.json({ success: true, ...out });
});

app.get("/api/engineering/recovery", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, recovery: getEngineeringRecoverySnapshot() });
});

app.get("/api/engineering/tasks", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, tasks: listEngineeringTasks(30) });
});

app.post("/api/engineering/tasks", requireOperatorAuth, (req, res) => {
  const instruction = String(req.body?.instruction || req.body?.message || "").trim();
  if (!instruction) return res.status(400).json({ success: false, error: "instruction is required" });
  const task = startNewEngineeringTask(instruction, { runAsync: true });
  res.status(202).json({ success: true, task, tasks: listEngineeringTasks(25) });
});

app.get("/api/engineering/tasks/:taskId", requireOperatorAuth, (req, res) => {
  const task = getEngineeringTask(String(req.params.taskId || ""));
  if (!task) return res.status(404).json({ success: false, error: "Task not found" });
  res.json({ success: true, task, events: loadTaskEvents(task.taskId) });
});

app.post("/api/engineering/tasks/:taskId/sse-token", requireOperatorAuth, (req, res) => {
  const taskId = String(req.params.taskId || "");
  if (!getEngineeringTask(taskId)) return res.status(404).json({ ok: false, error: "Task not found" });
  const sseToken = mintSseEventToken(taskId, 300_000);
  res.json({ ok: Boolean(sseToken), taskId, sseToken, expiresInMs: 300_000 });
});

app.get("/api/engineering/tasks/:taskId/events", (req, res) => {
  const taskId = String(req.params.taskId || "");
  const headerTok = String(req.headers["x-agent-token"] || "").trim();
  const sseTok = String(req.query?.sseToken || "").trim();
  const allowed = verifySseEventToken(sseTok, taskId, { consume: true }) || verifyOperatorTokenCandidate(headerTok);
  if (!allowed) {
    return res.status(401).json({ success: false, error: "Unauthorized: valid sseToken or x-agent-token required" });
  }
  if (!getEngineeringTask(taskId)) return res.status(404).json({ success: false, error: "Task not found" });
  return subscribeTaskSse(taskId, req, res);
});

app.post("/api/engineering/tasks/:taskId/message", requireOperatorAuth, async (req, res) => {
  const taskId = String(req.params.taskId || "");
  const message = String(req.body?.message || "").trim();
  const operatorToken = String(req.headers["x-agent-token"] || "").trim();
  const out = await handleTaskFollowupMessage(taskId, message, { operatorToken });
  if (!out.ok && out.error === "Task not found") return res.status(404).json({ success: false, ...out });
  res.json({ success: Boolean(out.ok), ...out });
});

app.post("/api/engineering/tasks/:taskId/approve", requireOperatorAuth, async (req, res) => {
  const taskId = String(req.params.taskId || "");
  const operatorToken = String(req.headers["x-agent-token"] || req.headers.authorization?.replace(/^Bearer\s+/i, "") || "").trim();
  const autoDeploy = req.body?.autoDeploy !== false;
  const out = await approveAndLandEngineeringTask(taskId, {
    operatorToken,
    autoDeploy,
    runFrontendBuild: req.body?.runFrontendBuild !== false,
    runBackendTests: req.body?.runBackendTests !== false,
    runAudit: req.body?.runAudit !== false,
    triggerRestart: req.body?.triggerRestart !== false,
  });
  res.status(out.blocked ? 403 : out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, tasks: listEngineeringTasks(25) });
});

app.post("/api/engineering/tasks/:taskId/rollback", requireOperatorAuth, (req, res) => {
  const taskId = String(req.params.taskId || "");
  const out = rollbackEngineeringTask(taskId);
  res.status(out.ok ? 200 : 404).json({ success: Boolean(out.ok), ...out, tasks: listEngineeringTasks(25) });
});

app.post("/api/engineering/tasks/:taskId/cancel", requireOperatorAuth, (req, res) => {
  const taskId = String(req.params.taskId || "");
  const out = cancelEngineeringTask(taskId);
  res.status(out.ok ? 200 : 404).json({ success: Boolean(out.ok), ...out, tasks: listEngineeringTasks(25) });
});

app.post("/api/engineering/tasks/:taskId/pause", requireOperatorAuth, (req, res) => {
  const taskId = String(req.params.taskId || "");
  const out = pauseEngineeringTask(taskId);
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, tasks: listEngineeringTasks(25) });
});

app.post("/api/engineering/tasks/:taskId/resume", requireOperatorAuth, (req, res) => {
  const taskId = String(req.params.taskId || "");
  const out = resumeEngineeringTask(taskId, { runAsync: true });
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, tasks: listEngineeringTasks(25) });
});

app.post("/api/engineering/tasks/:taskId/retry", requireOperatorAuth, (req, res) => {
  const taskId = String(req.params.taskId || "");
  const stepId = req.body?.stepId ? String(req.body.stepId) : null;
  const out = retryFailedTaskStep(taskId, { stepId, runAsync: true });
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, tasks: listEngineeringTasks(25) });
});

app.get("/api/engineering/tasks/:taskId/diff", requireOperatorAuth, (req, res) => {
  const task = getEngineeringTask(String(req.params.taskId || ""));
  if (!task) return res.status(404).json({ success: false, error: "Task not found" });
  res.json({ success: true, taskId: task.taskId, branchName: task.branchName, filesChanged: task.filesChanged || [], diff: task.diff || "", reviewVerdict: task.reviewVerdict || null });
});

app.get("/api/mcp/tools", requireOperatorAuth, async (_req, res) => {
  const tools = await listMcpTools().catch(() => []);
  res.json({ success: true, count: tools.length, tools });
});

app.post("/api/engineering/tasks/:taskId/prepare-pr", requireOperatorAuth, (req, res) => {
  const task = getEngineeringTask(String(req.params.taskId || ""));
  if (!task) return res.status(404).json({ success: false, error: "Task not found" });
  const pushRemote = Boolean(req.body?.pushRemote);
  const operatorToken = String(req.headers["x-agent-token"] || "").trim();
  const out = prepareFeatureBranchPr({
    taskId: task.taskId,
    worktreePath: task.worktreePath,
    branchName: task.branchName,
    title: task.userRequest,
    summary: task.reviewVerdict?.summary || task.contract?.summary || "",
    pushRemote,
    operatorToken,
  });
  res.status(out.blocked ? 403 : out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out });
});

// --- AI Workforce Core (20 Named Employees across 6 Departments & 14 Rooms) & Champion Routes ---
app.get("/api/workforce/snapshot", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, ...getWorkforceSnapshot(), champion: getChampionSummary() });
});

app.get("/api/workforce/events", requireOperatorAuth, (req, res) => {
  const limit = Math.min(120, Math.max(1, Number(req.query?.limit || 50)));
  const roleId = req.query?.roleId ? String(req.query.roleId) : null;
  res.json({ success: true, events: getRecentWorkforceEvents(limit, { roleId }) });
});

app.post("/api/workforce/sse-token", requireOperatorAuth, (_req, res) => {
  const sseToken = mintSseEventToken("WORKFORCE", 300_000);
  res.json({ ok: Boolean(sseToken), sseToken, expiresInMs: 300_000 });
});

app.get("/api/workforce/events/stream", (req, res) => {
  const headerTok = String(req.headers["x-agent-token"] || "").trim();
  const sseTok = String(req.query?.sseToken || "").trim();
  const allowed = verifySseEventToken(sseTok, "WORKFORCE", { consume: true }) || verifyOperatorTokenCandidate(headerTok);
  if (!allowed) return res.status(401).json({ success: false, error: "Unauthorized SSE stream" });
  return subscribeWorkforceSse(req, res);
});

app.get("/api/workforce/memory", requireOperatorAuth, (req, res) => {
  const roleId = req.query?.roleId ? String(req.query.roleId) : null;
  const query = req.query?.q ? String(req.query.q) : "";
  const limit = Math.min(50, Math.max(1, Number(req.query?.limit || 20)));
  res.json({ success: true, memories: retrieveWorkforceMemories({ roleId, query, limit }) });
});

app.post("/api/workforce/jobs", requireOperatorAuth, (req, res) => {
  const roleId = String(req.body?.roleId || "CHIEF_ORCHESTRATOR");
  const title = String(req.body?.title || "On-demand specialist review").slice(0, 140);
  const job = enqueueWorkforceJob({ workflow: "ON_DEMAND", roleId, title, priority: 1 });
  res.status(202).json({ success: true, job, snapshot: getWorkforceSnapshot() });
});

app.get("/api/workforce/office-studio", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, studio: getOfficeStudioState() });
});

app.post("/api/workforce/office-studio/evolve", requireOperatorAuth, (req, res) => {
  const out = runOfficeStudioUpgradeCycle({
    actorRoleId: String(req.body?.actorRoleId || "FRONTEND_DEVELOPER"),
    note: req.body?.note || null,
    cycleTheme: req.body?.cycleTheme !== false,
  });
  res.status(out.ok ? 200 : out.blocked ? 403 : 400).json({ success: out.ok, ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/office-studio/config", requireOperatorAuth, (req, res) => {
  const out = updateOfficeStudioConfig(req.body || {});
  res.json({ success: out.ok, ...out, snapshot: getWorkforceSnapshot() });
});

app.get("/api/workforce/agents/dynamic", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, agents: listDynamicAgents({ includeRetired: false }) });
});

app.post("/api/workforce/agents/hire", requireOperatorAuth, (req, res) => {
  const out = hireAndOnboardSpecialist({
    specialty: String(req.body?.specialty || "SIGNAL_SCOUT"),
    name: req.body?.name || null,
    objective: req.body?.objective || null,
    initialTaskTitle: req.body?.initialTaskTitle || null,
    hiredByRoleId: String(req.body?.hiredByRoleId || "CHIEF_ORCHESTRATOR"),
  });
  res.status(out.ok ? 201 : out.blocked ? 403 : 400).json({ success: out.ok, ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/agents/:roleId/retire", requireOperatorAuth, (req, res) => {
  const out = dismissDynamicSpecialist(String(req.params.roleId || ""), String(req.body?.actorRoleId || "CHIEF_ORCHESTRATOR"));
  res.status(out.ok ? 200 : out.blocked ? 403 : 404).json({ success: out.ok, ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/delegate", requireOperatorAuth, (req, res) => {
  const out = delegateWorkforceTask({
    title: String(req.body?.title || ""),
    targetRoleId: req.body?.targetRoleId || null,
    specialty: req.body?.specialty || null,
    autoHireIfBusy: req.body?.autoHireIfBusy !== false,
    assignedByRoleId: String(req.body?.assignedByRoleId || "CHIEF_ORCHESTRATOR"),
  });
  res.status(out.ok ? 202 : out.blocked ? 403 : 400).json({ success: out.ok, ...out, snapshot: getWorkforceSnapshot() });
});

app.get("/api/workforce/charter", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, charter: MISSION_CHARTER });
});

app.get("/api/workforce/autopilot", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, autopilot: getAutopilotStatus() });
});

app.post("/api/workforce/autopilot/toggle", requireOperatorAuth, (req, res) => {
  const out = setAutopilotEnabled(Boolean(req.body?.enabled));
  res.json({ success: out.ok, ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/autopilot/tick", requireOperatorAuth, async (req, res) => {
  const out = await runAutopilotTick({
    forceLane: req.body?.forceLane || null,
    offline: Boolean(req.body?.offline),
    callbacks: {
      getContinuation: getWorkflowContinuationSnapshot,
      resumeAll: resumeAllRemainingWorkflows,
      runSignalWatch: runAutonomousSignalWatch,
      improveStrategy: runAgentStrategyImprovementCycle,
      hireSpecialist: hireAndOnboardSpecialist,
    },
  });
  res.json({ success: out.ok, ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/research/internet", requireOperatorAuth, async (req, res) => {
  const out = await deepDomainInternetResearch({
    query: String(req.body?.query || ""),
    roleId: String(req.body?.roleId || "MACRO_NEWS_ANALYST"),
    maxSources: Math.min(6, Math.max(1, Number(req.body?.maxSources || 3))),
    fetchPages: req.body?.fetchPages !== false,
    offline: Boolean(req.body?.offline),
  });
  res.status(out.ok ? 200 : out.blocked ? 403 : 422).json({ success: out.ok, ...out });
});

app.post("/api/workforce/jobs/:jobId/pause", requireOperatorAuth, (req, res) => {
  const out = pauseWorkforceJob(String(req.params.jobId || ""));
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/jobs/:jobId/resume", requireOperatorAuth, (req, res) => {
  const out = resumeWorkforceJob(String(req.params.jobId || ""));
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/jobs/:jobId/cancel", requireOperatorAuth, (req, res) => {
  const out = cancelWorkforceJob(String(req.params.jobId || ""));
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/jobs/:jobId/retry", requireOperatorAuth, (req, res) => {
  const out = retryWorkforceJob(String(req.params.jobId || ""));
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, snapshot: getWorkforceSnapshot() });
});

// 3-Level Real Workforce Execution Controls (Global / Department / Employee)
app.post("/api/workforce/controls/pause-all", requireOperatorAuth, (req, res) => {
  const out = pauseAllWorkforce(String(req.body?.reason || "Paused by operator"));
  res.json({ success: true, ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/controls/resume-all", requireOperatorAuth, (_req, res) => {
  const out = resumeAllWorkforce();
  res.json({ success: true, ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/controls/emergency-stop", requireOperatorAuth, (req, res) => {
  const out = emergencyStopWorkforce(String(req.body?.reason || "Emergency Stop from UI"));
  res.json({ success: true, ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/departments/:dept/pause", requireOperatorAuth, (req, res) => {
  const out = pauseDepartment(decodeURIComponent(String(req.params.dept || "")));
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/departments/:dept/resume", requireOperatorAuth, (req, res) => {
  const out = resumeDepartment(decodeURIComponent(String(req.params.dept || "")));
  res.json({ success: true, ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/roles/:roleId/pause", requireOperatorAuth, (req, res) => {
  const out = pauseEmployee(String(req.params.roleId || ""));
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/roles/:roleId/resume", requireOperatorAuth, (req, res) => {
  const out = resumeEmployee(String(req.params.roleId || ""));
  res.json({ success: true, ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/roles/:roleId/stop", requireOperatorAuth, (req, res) => {
  const rid = String(req.params.roleId || "");
  pauseEmployee(rid);
  const out = stopEmployeeActiveJobs(rid, "Stopped by operator");
  res.json({ success: true, ...out, snapshot: getWorkforceSnapshot() });
});

// Structured Agent-to-Agent Conversations, Trade-Loss Investigations & Full Strategy Registry
app.get("/api/workforce/messages", requireOperatorAuth, (req, res) => {
  const conversationId = req.query?.conversationId ? String(req.query.conversationId) : null;
  const taskId = req.query?.taskId ? String(req.query.taskId) : null;
  const roleId = req.query?.roleId ? String(req.query.roleId) : null;
  const limit = Math.min(150, Math.max(1, Number(req.query?.limit || 60)));
  res.json({ success: true, messages: listAgentMessages({ conversationId, taskId, roleId, limit }) });
});

app.get("/api/workforce/loss-investigations", requireOperatorAuth, (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query?.limit || 30)));
  res.json({ success: true, investigations: listLossInvestigations(limit) });
});

app.post("/api/workforce/loss-investigations/trigger", requireOperatorAuth, (req, res) => {
  const out = handleTradeClosedWithLoss(req.body?.trade || req.body || {});
  res.status(out.triggered ? 202 : 400).json({ success: Boolean(out.triggered), ...out, snapshot: getWorkforceSnapshot() });
});

app.get("/api/workforce/strategies", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, ...getFullStrategyRegistrySnapshot() });
});

// Measured Employee Learning, Peer-Reviewed Lessons & Structured Team Meetings
app.get("/api/workforce/learning", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, ...getLearningSnapshot() });
});

app.post("/api/workforce/learning/cycle", requireOperatorAuth, (_req, res) => {
  const out = runEvidenceBasedLearningCycle();
  res.json({ success: Boolean(out.ok), ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/lessons/:lessonId/verify", requireOperatorAuth, (req, res) => {
  const out = verifyEmployeeLesson(String(req.params.lessonId || ""), {
    reviewerRoleId: String(req.body?.reviewerRoleId || "INDEPENDENT_VALIDATOR"),
    confidence: Number(req.body?.confidence || 0.82),
  });
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/lessons/:lessonId/reject", requireOperatorAuth, (req, res) => {
  const out = rejectOrCorrectLesson(String(req.params.lessonId || ""), {
    reviewerRoleId: String(req.body?.reviewerRoleId || "INDEPENDENT_VALIDATOR"),
    correctionText: req.body?.correctionText ? String(req.body.correctionText) : null,
  });
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/meetings/dispatch", requireOperatorAuth, (req, res) => {
  const meetingType = String(req.body?.meetingType || "STANDUP").toUpperCase();
  const out = dispatchTeamMeetingWorkflow(meetingType);
  res.status(202).json({ success: true, ...out, snapshot: getWorkforceSnapshot() });
});

// Live Hinglish Office Huddle, End-to-End Global Signals & Safe Git Sync
app.get("/api/workforce/huddle", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, huddle: getOfficeHuddleStatus(), messages: listAgentMessages({ limit: 60 }) });
});

app.post("/api/workforce/huddle/run", requireOperatorAuth, async (req, res) => {
  const topic = req.body?.topic ? String(req.body.topic).slice(0, 160) : null;
  const out = await runOfficeHuddleRound({ force: true, topic });
  res.json({ success: Boolean(out.ok), ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/huddle/toggle", requireOperatorAuth, (req, res) => {
  const status = setOfficeHuddleEnabled(req.body?.enabled !== false);
  res.json({ success: true, huddle: status, snapshot: getWorkforceSnapshot() });
});

app.get("/api/global-markets/scan", async (req, res) => {
  const force = req.query?.force === "true" || req.query?.force === "1";
  const data = await getGlobalMarketScan({ force });
  res.json({ success: Boolean(data?.ok), ...data });
});

app.get("/api/signals/end-to-end", async (req, res) => {
  const forceGlobal = req.query?.force === "true" || req.query?.force === "1";
  const data = await getEndToEndSignalSnapshot({ forceGlobal });
  res.json({ success: Boolean(data?.ok), ...data });
});

app.post("/api/signals/end-to-end/scan", requireOperatorAuth, async (_req, res) => {
  const data = await getEndToEndSignalSnapshot({ forceGlobal: true });
  res.json({ success: Boolean(data?.ok), ...data });
});

app.post("/api/signals/deep-brief", requireOperatorAuth, async (req, res) => {
  const symbol = req.body?.symbol ? String(req.body.symbol).toUpperCase() : null;
  const force = Boolean(req.body?.force);
  const useLlm = req.body?.useLlm !== false;
  const brief = await generateLiveMarketTradeBrief({ symbol, force, useLlm });
  res.status(brief?.ok ? 200 : 500).json({ success: Boolean(brief?.ok), brief });
});

app.get("/api/workforce/tracker", requireOperatorAuth, (req, res) => {
  const category = req.query?.category ? String(req.query.category) : null;
  const symbol = req.query?.symbol ? String(req.query.symbol) : null;
  const limit = Math.min(150, Math.max(1, Number(req.query?.limit || 40)));
  res.json({
    success: true,
    tracker: getIntelligenceTrackerSnapshot({ limit }),
    entries: listIntelligenceLedger({ category, symbol, limit }),
  });
});

app.get("/api/workforce/shadow-trades", requireOperatorAuth, (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query?.limit || 25)));
  res.json({ success: true, shadowTrading: getShadowTradingSnapshot({ limit }) });
});

app.post("/api/workforce/shadow-trades/tick", requireOperatorAuth, async (req, res) => {
  const signalBundle = await getEndToEndSignalSnapshot({ forceGlobal: false }).catch(() => null);
  const marketSnap = getMarketSnapshot();
  const optionChainMap = Object.fromEntries(
    getPairs().map((p) => [p.symbol, _ocCache[p.symbol]?.data || null]).filter(([, v]) => Boolean(v))
  );
  const istHhmm = Number(
    new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(11, 16).replace(":", "")
  );
  const out = evaluateShadowPaperTradesTick({
    signalBundle,
    marketSnap,
    optionChainMap,
    forceEodClose: Boolean(req.body?.forceEodClose) || (istHhmm >= 1518 && istHhmm <= 1545),
  });
  res.json({ success: Boolean(out?.ok), ...out });
});

app.get("/api/workforce/rehab-weak-buckets", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, report: getLatestWeakBucketRehabReport() });
});

app.post("/api/workforce/rehab-weak-buckets", requireOperatorAuth, (req, res) => {
  const maxVaultFiles = Math.min(60, Math.max(10, Number(req.body?.maxVaultFiles || 28)));
  const maxCandidatesPerBucket = Math.min(20, Math.max(4, Number(req.body?.maxCandidatesPerBucket || 10)));
  const report = runWeakBucketRehabScan({ maxVaultFiles, maxCandidatesPerBucket });
  res.json({ success: Boolean(report?.ok), report, snapshot: getWorkforceSnapshot() });
});

app.get("/api/workforce/eod-report", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, report: getLatestEodReportCard() });
});

app.post("/api/workforce/eod-report", requireOperatorAuth, (req, res) => {
  const report = generateEodReportCard({
    dateIst: req.body?.dateIst ? String(req.body.dateIst) : null,
    broadcast: req.body?.broadcast !== false,
  });
  res.json({ success: Boolean(report?.ok), report, snapshot: getWorkforceSnapshot() });
});

app.get("/api/workforce/alerts", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, alerts: getAlertChannelStatus() });
});

app.post("/api/workforce/alerts/test", requireOperatorAuth, async (req, res) => {
  const out = await dispatchTradeAlert({
    title: "Test Advisory Alert",
    body: String(req.body?.message || "NSE AI Desk alert channel test (Advisory / Paper Only)."),
    symbol: "NIFTY",
    action: "TEST",
    severity: "INFO",
    dryRun: Boolean(req.body?.dryRun),
  });
  res.json({ success: Boolean(out?.ok), ...out, alerts: getAlertChannelStatus() });
});

app.post("/api/ml/retrain-check", requireOperatorAuth, async (req, res) => {
  const out = await triggerMlRetrainIfNeeded({
    symbol: String(req.body?.symbol || "NIFTY").toUpperCase(),
    maxFiles: Math.min(60, Math.max(8, Number(req.body?.maxFiles || 24))),
    maxAgeHours: Math.max(1, Number(req.body?.maxAgeHours || 24)),
    force: Boolean(req.body?.force),
  });
  res.status(out.ok || out.skipped ? 200 : 500).json({ success: Boolean(out.ok), ...out });
});

app.get("/api/workforce/brain", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, brain: getCognitiveBrainSnapshot() });
});

app.post("/api/workforce/brain/consolidate", requireOperatorAuth, (req, res) => {
  const minEpisodes = Math.max(1, Math.min(20, Number(req.body?.minEpisodes || 1)));
  const out = runBrainConsolidationCycle({ minEpisodes });
  res.json({ success: Boolean(out?.ok), ...out, snapshot: getWorkforceSnapshot() });
});

app.get("/api/workforce/skills", requireOperatorAuth, (req, res) => {
  const query = req.query?.query ? String(req.query.query) : "";
  const roleId = req.query?.roleId ? String(req.query.roleId) : "";
  res.json({
    success: true,
    registry: getSkillRegistrySummary(),
    matched: query || roleId ? matchSkillsForTask({ query, roleId, topK: 3 }) : [],
  });
});

app.get("/api/workforce/gsd-state", requireOperatorAuth, (_req, res) => {
  res.json({ success: true, gsdState: readGsdPlanningState() });
});

app.post("/api/workforce/gsd-state/sync", requireOperatorAuth, (req, res) => {
  const note = req.body?.note ? String(req.body.note).slice(0, 140) : "Operator manual sync";
  const out = syncGsdPlanningState({ workforceSnapshot: getWorkforceSnapshot(), extraNote: note });
  res.json({ success: Boolean(out?.ok), gsdState: out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/workforce/severity-review", requireOperatorAuth, (req, res) => {
  const hasPayload = Boolean(req.body?.diffText || req.body?.content);
  const review = hasPayload
    ? runSeverityCodeReview({
        diffText: req.body?.diffText ? String(req.body.diffText) : "",
        filePath: req.body?.filePath ? String(req.body.filePath) : "",
        content: req.body?.content ? String(req.body.content) : "",
      })
    : reviewRecentWorkspaceDiff();
  res.json({ success: Boolean(review?.ok), review });
});

app.get("/api/git/status", requireOperatorAuth, (req, res) => {
  const force = req.query?.force === "true";
  res.json({ success: true, git: getGitSyncStatus({ force }) });
});

app.post("/api/git/fetch", requireOperatorAuth, (_req, res) => {
  const out = safeGitFetch();
  res.status(out.ok ? 200 : 500).json({ success: Boolean(out.ok), ...out, snapshot: getWorkforceSnapshot() });
});

app.post("/api/git/pr-auto-merge", requireOperatorAuth, (req, res) => {
  const branchName = String(req.body?.branchName || "").trim();
  const baseBranch = String(req.body?.baseBranch || "main").trim();
  const taskId = req.body?.taskId ? String(req.body.taskId).trim() : null;
  const task = taskId
    ? getEngineeringTask(taskId)
    : listEngineeringTasks(100)
        .map((s) => getEngineeringTask(s.taskId))
        .find((t) => t && t.branchName === branchName);
  const serverVerified = Boolean(
    task &&
    task.branchName === branchName &&
    task.testResults?.ok &&
    task.reviewVerdict?.approvedByLead
  );
  const out = createOrMergeVerifiedPr({
    branchName,
    baseBranch,
    title: req.body?.title ? String(req.body.title) : (task?.userRequest || ""),
    body: req.body?.body ? String(req.body.body) : "",
    verified: serverVerified,
    enableAutoMerge: req.body?.enableAutoMerge !== false,
    dryRun: Boolean(req.body?.dryRun),
  });
  res.status(out.blocked ? 403 : out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out });
});

// Health Probe & Deployment Manager Pipeline Routes
app.get("/api/health", (_req, res) => {
  const build = getActiveBuildInfo();
  res.json({ ok: true, ...build, uptimeSec: Math.round(process.uptime()), ts: new Date().toISOString() });
});

app.get("/api/deployments", requireOperatorAuth, (req, res) => {
  const limit = Math.min(50, Math.max(1, Number(req.query?.limit || 20)));
  res.json({ success: true, active: getActiveBuildInfo(), deployments: listDeployments(limit) });
});

app.get("/api/deployments/active", (_req, res) => {
  res.json({ success: true, active: getActiveBuildInfo() });
});

app.post("/api/deployments/:deploymentId/rollback", requireOperatorAuth, (req, res) => {
  const depId = String(req.params.deploymentId || "");
  const taskId = req.body?.taskId ? String(req.body.taskId) : null;
  const task = taskId ? getEngineeringTask(taskId) : null;
  const out = rollbackDeployment(depId, { backups: task?.backups || [] });
  res.status(out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out });
});

app.post("/api/workforce/dispatch", requireOperatorAuth, (req, res) => {
  const workflow = String(req.body?.workflow || "STRATEGY_DISCOVERY").toUpperCase();
  const jobs = workflow === "PLATFORM_HEALTH"
    ? dispatchHealthAuditWorkflow()
    : workflow === "MARKET_INTELLIGENCE"
    ? dispatchMarketIntelligenceWorkflow()
    : dispatchStrategyDiscoveryWorkflow();
  res.status(202).json({ success: true, workflow, jobs, snapshot: getWorkforceSnapshot() });
});

app.get("/api/ai/ollama-benchmark", requireOperatorAuth, async (_req, res) => {
  const bench = await benchmarkLocalOllama();
  res.json({ success: Boolean(bench.ok), queue: getAiRouterQueueMetrics(), benchmark: bench });
});

app.post("/api/champion/apply", requireOperatorAuth, (req, res) => {
  const candidateId = String(req.body?.candidateId || "");
  const operatorApproved = Boolean(req.body?.operatorApproved);
  const out = applyApprovedChampionConfig(candidateId, {
    currentConfig: loadStrategyConfig(),
    saveConfigFn: saveStrategyConfig,
    operatorApproved,
  });
  res.status(out.blocked ? 403 : out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out });
});

app.post("/api/champion/rollback", requireOperatorAuth, (req, res) => {
  const operatorApproved = Boolean(req.body?.operatorApproved);
  const out = rollbackChampionConfig({ saveConfigFn: saveStrategyConfig, operatorApproved });
  res.status(out.blocked ? 403 : out.ok ? 200 : 400).json({ success: Boolean(out.ok), ...out });
});

app.post("/api/ai/research/run", requireOperatorAuth, async (_req, res) => {
  if (researchState.isResearching) {
    return res.json({ success: true, alreadyRunning: true, message: "AI Strategy Research cycle already active" });
  }
  const { runPlaybookEvolutionCycle } = await import("./learning/strategy_agent.js");
  learnerState.iteration += 1;
  runPlaybookEvolutionCycle(getUpstoxToken(), learnerState.iteration, {
    forceDeepAi: true,
    macroContext: getMacroContext(),
  }).catch(() => { });
  res.json({ success: true, message: "Autonomous Free-LLM Web Research + Backtest Invention cycle started" });
});

app.post("/api/ai/analyze", requireOperatorAuth, async (req, res) => {
  const rawPrompt = req.body?.prompt ? String(req.body.prompt).trim() : "";
  const prompt = (rawPrompt || "Summarize current NIFTY, BANKNIFTY & SENSEX setups, FII/DII flow, and highest-probability option-buying focus.").slice(0, 2000);
  const requestedTokens = Number(req.body?.maxTokens || 650);
  const maxTokens = Number.isFinite(requestedTokens) ? Math.min(2000, Math.max(64, Math.round(requestedTokens))) : 650;
  const contextPayload = {
    macro: getMacroContext(),
    scanner: _scannerState.results,
    topLeaderboard: (loadStrategyPlaybook()?.leaderboard || []).slice(0, 5),
  };
  const result = await chatWithFreeLLM({
    purpose: "user-chat-analyze",
    userPrompt: `Live Market Context:\n${JSON.stringify(contextPayload)}\n\nQuestion: ${prompt}`,
    model: typeof req.body?.model === "string" ? req.body.model.slice(0, 120) : undefined,
    maxTokens,
  });
  res.json({ success: result.ok, ...result });
});

// Serve built React app if present
const distDir = path.join(__dirname, "..", "client", "dist");
app.use(express.static(distDir));

// Express 5 global JSON error boundary (prevents stack-trace HTML leaks on async route errors or malformed JSON)
app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err?.type === "entity.parse.failed" || err instanceof SyntaxError) {
    return res.status(400).json({ success: false, ok: false, error: "Invalid JSON request body" });
  }
  const status = Number(err?.status || err?.statusCode || 500);
  const safeMsg = redactSecrets(err?.message || "Internal server error").slice(0, 240);
  return res.status(status >= 400 && status < 600 ? status : 500).json({ success: false, ok: false, error: safeMsg });
});

process.on("unhandledRejection", (err) => {
  console.error("[SERVER] Unhandled rejection prevented crash:", err?.message || err);
});

const httpServer = app.listen(PORT, HOST, () => {
  console.log(`NSE Dashboard Node.js server running at http://${HOST}:${PORT}`);
  registerTradingRuntimeAccessors({
    getScannerState: () => _scannerState,
    getMacroContext: () => getMacroContext(),
    getOrderFlowIntel: () => _orderFlowIntelBySymbol,
    getGrowwSnapshot: () => getGrowwSnapshotForUi(),
    getGapSnapshot: () => getGapSnapshotForUi(),
    getIndexCandles: (sym) => _indexCandlesBySymbol[sym] || [],
    getOptionChainRows: (sym) => _ocCache[sym]?.data || null,
  });
  // Auto-start Agent-1 (Sentinel + Watchdog), Agent-2 (Solver RAG + Web Search + Dialogue), and Server Lifecycle
  setAiEventListener((ev) => recordRuntimeEvent(ev));
  startAutomationAgents({
    httpServer,
    getActiveTradesCount: () => Object.values(_activeTrades).filter((t) => t && t.status === "OPEN").length,
    getScannerRunning: () => _scannerRunning,
    getLearnerState: () => learnerState,
    getVaultState: () => vaultState,
  });
  getAiResearchSnapshot().catch(() => { });
  setTimeout(runScanner, 1200);
  setTimeout(() => {
    const exp = getExpectedPostCloseDate();
    getLatestFiiDiiCached(false).catch(() => { });
    fetchParticipantOiData(exp, false).catch(() => { });
  }, 1500);
  setTimeout(() => refreshGapOutlookFromCache(false).catch(() => { }), 2500);
  setTimeout(() => fetchGlobalMacroCues(false).catch(() => { }), 1800);
  setTimeout(() => fetchMoneycontrolMarketNews({ force: false, maxAgeMs: 180_000, includeAi: false }).catch(() => { }), 2800);
  setTimeout(() => syncGrowwAccountSnapshot(false).catch(() => { }), 3200);
  // Keep global macro cues (including live GIFT Nifty & Nasdaq Fut) fresh every 60s across open & closed sessions
  setInterval(() => fetchGlobalMacroCues(false).catch((e) => recordRuntimeEvent({ category: "API", source: "global-macro", status: "ERR", ok: false, message: e?.message || "macro fetch failed" })), 60_000);
  // Continuous Moneycontrol News (Latest/Markets/Stocks/Economy/Commodities/World) tracking every 3 min across open & post-close
  setInterval(() => fetchMoneycontrolMarketNews({ force: false, maxAgeMs: 180_000, includeAi: false }).catch((e) => recordRuntimeEvent({ category: "NEWS", source: "moneycontrol", status: "ERR", ok: false, message: e?.message || "news fetch failed" })), 180_000);
  // Fast 15s scan + immediate 5m-candle-close sync so signals never arrive 50s stale
  setInterval(runScanner, 15_000);
  // Dedicated single-flight 1.5s live MTM / counterfactual position tick (decoupled from read-only SSE streams)
  setInterval(() => runLivePositionAndMtmTick().catch(() => {}), 1500);
  // Poll post-close Cash FII/DII (NSE + Groww + Moneycontrol) & NSE Participant OI (FII/DII/PRO/Retailer) every 35s until today prints
  setInterval(() => {
    if (!getGapWindowState().visible) return;
    const exp = getExpectedPostCloseDate();
    if (!_fiiCache.raw?.date || _fiiCache.raw.date < exp) getLatestFiiDiiCached(false).catch((e) => recordRuntimeEvent({ category: "API", source: "fii-dii", status: "ERR", ok: false, message: e?.message || "FII/DII failed" }));
    const pCached = getCachedParticipantOi();
    if (!pCached?.date || pCached.date < exp) fetchParticipantOiData(exp, false).catch((e) => recordRuntimeEvent({ category: "API", source: "participant-oi", status: "ERR", ok: false, message: e?.message || "participant OI failed" }));
  }, 35_000);
  // Gap Predictor deep pre-close / pre-open (08:45-09:14, 20s) / closed-market refresh (silent/hidden 09:15-14:59 intraday)
  setInterval(() => refreshGapOutlookFromCache(false).catch((e) => recordRuntimeEvent({ category: "GAP", source: "gap-predictor", status: "ERR", ok: false, message: e?.message || "gap refresh failed" })), 20_000);
  // Groww broker margins/positions/orders & live-fill AI learning sync every 25s
  setInterval(() => syncGrowwAccountSnapshot(false).catch((e) => recordRuntimeEvent({ category: "API", source: "groww", status: "ERR", ok: false, message: e?.message || "groww sync failed" })), 25_000);
  // Check periodically for pending/new vault expiries or strategy-hash changes (skip idle 7.5MB re-writes)
  setInterval(() => {
    if (!vaultState.isRunning && vaultState.autoEnabled !== false && hasPendingVaultWork()) {
      runVaultBatch(getUpstoxToken(), 3, false).catch(() => { });
    }
  }, 60_000);
  setInterval(() => {
    const now = new Date();
    if (now.getMinutes() % 5 === 0 && now.getSeconds() >= 2 && now.getSeconds() <= 5) {
      runScanner();
    }
  }, 3_000);
  startWorkforceScheduler();
  startOfficeHuddleScheduler();
  try { verifyActiveDeploymentOnBoot(); } catch { /* ignore */ }
  process.once("SIGINT", () => { closeMcpClientQuietly().catch(() => {}); });
  process.once("SIGTERM", () => { closeMcpClientQuietly().catch(() => {}); });
  startAutonomousLoop(getUpstoxToken);
});
