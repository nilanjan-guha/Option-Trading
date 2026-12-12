import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { DEFAULT_STRATEGY_CONFIG, getConfigHash, loadStrategyConfig, saveStrategyConfig } from "./strategy.js";
import {
  ALL_STRATEGY_SETUPS,
  REGIMES,
  buildStrategyLeaderboard,
  diagnoseBucketTrades,
  getAllStrategyArchetypes,
  loadStrategyPlaybook,
  pruneInvalidCustomArchetypes,
  sanitizeStrategyGenes,
  saveStrategyPlaybook,
  upsertCustomArchetype,
} from "./strategy_library.js";
import {
  addLog,
  evaluateStrategyOnDataset,
  learnerState,
  loadDatasetFromDisk,
  loadLearnedPatterns,
  loadLiveTradeMemory,
  refreshMarketDataset,
  saveLearnedPatterns,
} from "./learner.js";
import { loadVaultManifest, runVaultBatch } from "./historical_vault.js";
import {
  buildBucketForensics,
  generateDailyMarketBriefWithLLM,
  loadAiResearchMemory,
  recordBucketExperiments,
  researchBucketStrategiesWithLLM,
  researchState,
  runPortfolioResearchSynthesis,
  runWebStrategyResearch,
} from "./ai_research_agent.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getCliToken() {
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

function buildCandidatesForBucket(regime, prevRule) {
  const candidates = [];
  const strikeChoices = regime === "RANGE" || regime === "EXPIRY" ? ["OTM1", "DYNAMIC_ATM_OTM", "OTM2", "ATM"] : ["DYNAMIC_ATM_OTM", "ATM", "OTM1", "OTM2"];
  const rrChoices = regime === "TRENDING" ? [3.0, 3.5, 4.0] : [1.8, 2.2, 2.6];

  if (prevRule && prevRule.enabled !== false) {
    candidates.push({ ...prevRule, id: prevRule.id || "CURRENT", label: prevRule.label || "Current Rule" });
  }

  for (const arch of getAllStrategyArchetypes()) {
    const scoreOffsets = [-1, 0, 2];
    for (const scOff of scoreOffsets) {
      for (const sm of strikeChoices.slice(0, 2)) {
        candidates.push({
          ...arch,
          id: arch.origin === "AI_INVENTED" ? arch.id : `${arch.id}_${sm}_S${arch.minScore + scOff}`,
          origin: arch.origin || "BASE",
          minScore: Math.max(5, Math.min(12, arch.minScore + scOff)),
          strikeMode: sm,
          rrTarget: arch.origin === "AI_INVENTED" ? arch.rrTarget : rrChoices[Math.abs(scOff) % rrChoices.length],
          maxHoldBars: arch.maxHoldBars || (regime === "TRENDING" ? 32 : 14),
        });
      }
    }
  }

  if (regime === "RANGE" || regime === "EXPIRY") {
    candidates.push({
      id: "TIGHT_SFP_SCALP",
      label: "Tight S/R SFP Quick Scalp",
      origin: "BASE",
      allowedSetups: ["SFP Sweep", "Range Mean Reversion"],
      minScore: 7,
      slAtrMult: 1.25,
      beTriggerR: 1.0,
      beLockR: 0.25,
      trailStepR: 1.45,
      trailAtrMult: 0.35,
      rrTarget: 2.0,
      maxHoldBars: 10,
      strikeMode: "OTM1",
      useKillzones: true,
      useHtfConfluence: true,
    });
  }

  return candidates;
}

/**
 * Rotates through fine-grained micro-factor hypotheses on EVERY iteration so continuous
 * scans never stall on static parameter grids — isolating direction, time-of-day, setup,
 * buyer-flow threshold, and SL/TP geometry to turn losing regimes profitable.
 */
function buildMicroEdgeCandidates(symbol, regime, prevRule, diagnosis, iteration = 1) {
  const pool = [];
  const setupsSingle = ALL_STRATEGY_SETUPS.map((s) => [s]);
  const setupsCombo = [
    ["Pre-Move Coil", "SFP Sweep"],
    ["SFP Sweep", "FVG / IFVG"],
    ["BOS Break", "EMA VWAP Momentum"],
    ["Pre-Move Coil", "BOS Break"],
    ["Trend Pullback", "OTE Retrace"],
  ];
  const allSetupSets = [...setupsSingle, ...setupsCombo];
  const dirs = diagnosis?.cePnl > diagnosis?.pePnl
    ? ["BULLISH", "BOTH", "BEARISH"]
    : diagnosis?.pePnl > diagnosis?.cePnl
      ? ["BEARISH", "BOTH", "BULLISH"]
      : ["BOTH", "BULLISH", "BEARISH"];
  const sessions = regime === "TRENDING"
    ? ["ALL", "MORNING_ONLY", "AFTERNOON_ONLY"]
    : ["AFTERNOON_ONLY", "MORNING_ONLY", "ALL"];
  const avoidList = [0, 5, 10, 15, 20, 25];
  const buyerMins = [50, 54, 58, 62];
  const volMins = [0.95, 1.1, 1.25];
  const slMults = [1.1, 1.3, 1.55, 1.8];
  const rrs = regime === "TRENDING" ? [2.4, 3.0, 3.6, 4.2] : [1.8, 2.2, 2.6, 3.1];
  const strikes = regime === "EXPIRY" ? ["OTM1", "OTM2", "ATM"] : ["DYNAMIC_ATM_OTM", "ATM", "OTM1"];

  const seed = symbol.split("").reduce((a, ch) => a + ch.charCodeAt(0), 0) + regime.length * 13 + iteration * 17;
  const totalPicks = prevRule?.enabled ? 8 : 14;

  for (let k = 0; k < totalPicks; k++) {
    const idx = seed + k * 5;
    const setupPick = allSetupSets[idx % allSetupSets.length];
    const dirPick = dirs[(idx >> 1) % dirs.length];
    const sessPick = sessions[(idx + k) % sessions.length];
    const avoidOpenMins = avoidList[(idx + k * 2) % avoidList.length];
    const minOptBuyerPct = buyerMins[(idx >> 2) % buyerMins.length];
    const minOptVolRatio = volMins[(idx + k) % volMins.length];
    const slAtrMult = slMults[(idx + k * 3) % slMults.length];
    const rrTarget = rrs[(idx >> 1) % rrs.length];
    const strikeMode = strikes[(idx + k) % strikes.length];
    const requireEmaAlignment = (idx + k) % 2 === 0;
    const requireVwapSide = (idx + k * 3) % 3 !== 0;
    const useKillzones = (idx + k) % 3 !== 0;
    const minScore = 5 + ((idx + k) % 5);

    pool.push({
      id: `MICRO_${symbol}_${regime}_I${iteration}_K${k}`,
      label: `Micro ${setupPick[0]} (${dirPick.slice(0, 4)}·${sessPick === "ALL" ? "FULL" : sessPick.split("_")[0]})`,
      origin: "FORENSIC_AUTO",
      allowedSetups: setupPick,
      allowedDirections: dirPick,
      sessionFilter: sessPick,
      avoidOpenMins,
      minScore,
      minOptBuyerPct,
      minOptVolRatio,
      requireOptAboveVwap: (idx % 2) === 0,
      requireOptGreenBar: false,
      requireVwapSide,
      requireEmaAlignment,
      requireHtfTrendAlign: regime === "TRENDING",
      useTier2Breakouts: true,
      slAtrMult,
      beTriggerR: Number(Math.max(0.85, slAtrMult * 0.78).toFixed(2)),
      beLockR: 0.25,
      trailStepR: Number((rrTarget * 0.65).toFixed(2)),
      trailAtrMult: 0.45,
      rrTarget,
      maxHoldBars: regime === "TRENDING" ? 26 : 14,
      cooldownBars: 6,
      strikeMode,
      useKillzones,
      useHtfConfluence: true,
    });
  }

  return pool;
}

function computeProfitFactor(trades = []) {
  let gp = 0;
  let gl = 0;
  for (const t of trades) {
    if (t.pnl >= 0) gp += t.pnl;
    else gl += Math.abs(t.pnl);
  }
  if (gl > 0) return Number((gp / gl).toFixed(2));
  return gp > 0 ? 5.0 : 0;
}

function scoreAndEvaluateCandidate(cached, baseCfg, cand, scope) {
  const evalCfg = { ...baseCfg, ...cand, playbook: null };
  const isRes = evaluateStrategyOnDataset(cached, evalCfg, "IS", scope);
  const oosRes = evaluateStrategyOnDataset(cached, evalCfg, "OOS", scope);
  const fullRes = evaluateStrategyOnDataset(cached, evalCfg, null, scope);

  const minTrades = scope?.regime === "EXPIRY" ? 3 : 4;
  const nFull = fullRes.totals.totalTrades;
  if (nFull < 2) {
    return {
      cand,
      trades: nFull,
      fullPnl: fullRes.totals.netPnl || 0,
      isPnl: isRes.totals.netPnl || 0,
      oosPnl: oosRes.totals.netPnl || 0,
      pf: 0,
      winRate: fullRes.totals.winRate || 0,
      passing: false,
      rankScore: -Infinity,
      isRes,
      oosRes,
      fullRes,
    };
  }

  const fullPnl = fullRes.totals.netPnl;
  const isPnl = isRes.totals.netPnl;
  const oosPnl = oosRes.totals.netPnl;
  const pf = computeProfitFactor(fullRes.trades);
  const winRate = fullRes.totals.winRate;

  const isCount = isRes.totals.totalTrades;
  const oosCount = oosRes.totals.totalTrades;
  const bothPass = (isCount === 0 || isPnl > 0) && (oosCount === 0 || oosPnl > 0) && (isCount >= 2 || oosCount >= 2);
  const passing = nFull >= minTrades && fullPnl > 0 && bothPass && pf >= 1.2 && winRate >= 40;

  const days = fullRes.dailyPnl || [];
  const profDays = days.filter((d) => d.pnl > 0).length;
  const dayConsistency = days.length ? profDays / days.length : 0.5;
  const rankScore = passing ? fullPnl * 0.55 + Math.max(0, oosPnl) * 0.45 + pf * 400 + dayConsistency * 800 : -Infinity;

  return { cand, trades: nFull, fullPnl, isPnl, oosPnl, pf, winRate, passing, rankScore, dayConsistency, isRes, oosRes, fullRes };
}

/**
 * Diagnose and evolve the best profitable strategy rule for one (Symbol, Regime) bucket,
 * combining deterministic archetypes + auto-reset detection + Free-LLM/Forensic invention.
 */
async function evolveSingleBucket(cached, baseCfg, prevRule, symbol, regime, iteration = 1, allowLlmCall = true) {
  const scope = { symbol, regime };
  const hadActiveRule = Boolean(prevRule && prevRule.enabled !== false && prevRule.id !== "AUTO_DISABLED");
  let seedRule = prevRule;
  if (hadActiveRule) {
    const prevCheck = scoreAndEvaluateCandidate(cached, baseCfg, prevRule, scope);
    if (!prevCheck.passing) {
      addLog(`[AGENT] RESET ${symbol} ${regime}: ${prevRule.label} degraded (IS ₹${prevCheck.isPnl}, OOS ₹${prevCheck.oosPnl}) — rebuilding...`);
      seedRule = null;
    }
  }

  const baseEvalCfg = seedRule && seedRule.enabled !== false ? { ...baseCfg, ...seedRule, playbook: null } : { ...baseCfg, playbook: null };
  const baseFull = evaluateStrategyOnDataset(cached, baseEvalCfg, null, scope);
  const baseIs = evaluateStrategyOnDataset(cached, baseEvalCfg, "IS", scope);
  const baseOos = evaluateStrategyOnDataset(cached, baseEvalCfg, "OOS", scope);
  const diagnosis = diagnoseBucketTrades(baseFull.trades);

  const baseCandidates = buildCandidatesForBucket(regime, seedRule);
  const microCandidates = buildMicroEdgeCandidates(symbol, regime, seedRule, diagnosis, iteration);
  const candidates = [...baseCandidates, ...microCandidates];
  const evaluated = [];
  let bestPassing = null;
  let bestAny = null;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    learnerState.currentAsset = `${symbol} · ${regime} [${cand.allowedSetups?.[0] || cand.label} · ${cand.allowedDirections || "BOTH"} · Buy≥${cand.minOptBuyerPct ?? baseCfg.minOptBuyerPct}%]`;
    const res = scoreAndEvaluateCandidate(cached, baseCfg, cand, scope);
    evaluated.push(res);
    if (res.trades >= 2 && (!bestAny || res.fullPnl > bestAny.fullPnl)) {
      bestAny = res;
    }
    if (res.passing && res.rankScore > bestScore) {
      bestScore = res.rankScore;
      bestPassing = res;
    }
  }

  // Always generate forensic repairs on weak/reset buckets; invoke LLM only on prioritized weak/reset slots
  const needsHelp = !bestPassing || !hadActiveRule || bestPassing.pf < 1.6;
  let aiDiagnosis = null;
  if (needsHelp && (allowLlmCall || !bestPassing)) {
    const mem = loadAiResearchMemory();
    const priorExp = (mem.experiments || []).filter((e) => e.symbol === symbol && e.regime === regime);
    const seedTrades = (bestAny?.fullRes?.trades?.length ? bestAny.fullRes.trades : baseFull.trades) || [];
    const forensics = buildBucketForensics(
      seedTrades,
      bestAny?.isRes || baseIs,
      bestAny?.oosRes || baseOos,
      seedRule,
      priorExp
    );

    const resList = allowLlmCall
      ? await researchBucketStrategiesWithLLM(symbol, regime, forensics, baseCfg, iteration)
      : { ok: true, usedLlm: false, diagnosis: null, candidates: [] };

    // When LLM wasn't invoked this turn, still run local forensic mutations on paused buckets
    if (!allowLlmCall && !resList.candidates.length) {
      const { generateForensicMutations } = await import("./ai_research_agent.js");
      resList.candidates = generateForensicMutations(symbol, regime, forensics, baseCfg, iteration);
    }

    if (resList.candidates?.length) {
      aiDiagnosis = resList.diagnosis || null;
      if (resList.usedLlm) {
        addLog(`[AI BRAIN] ${symbol} ${regime}: Testing ${resList.candidates.length} LLM+Forensic hypotheses (${resList.model || "auto"})...`);
      }
      for (const aiCand of resList.candidates) {
        const res = scoreAndEvaluateCandidate(cached, baseCfg, aiCand, scope);
        evaluated.push(res);
        if (res.trades >= 2 && (!bestAny || res.fullPnl > bestAny.fullPnl)) {
          bestAny = res;
        }
        if (res.passing && res.rankScore > bestScore) {
          bestScore = res.rankScore;
          bestPassing = res;
        }
      }
      if (resList.usedLlm || bestPassing?.cand?.origin === "FORENSIC_AUTO") {
        recordBucketExperiments(symbol, regime, iteration, evaluated, bestPassing?.cand?.id || null);
      }
    }
  }

  if (bestPassing) {
    const { cand, fullPnl, isPnl, oosPnl, winRate, pf, trades } = bestPassing;
    const ruleGenes = sanitizeStrategyGenes(cand, baseCfg);
    if (cand.origin === "FORENSIC_AUTO" || cand.origin === "AI_INVENTED") {
      upsertCustomArchetype(
        {
          ...ruleGenes,
          hypothesis: cand.hypothesis || `Micro-edge discovered in cycle #${iteration} (${symbol} ${regime})`,
        },
        { symbol, regime, trades, winRate, profitFactor: pf, fullPnl, isPnl, oosPnl }
      );
    }
    return {
      rule: {
        ...ruleGenes,
        enabled: true,
        stats: { trades, winRate, profitFactor: pf, fullPnl, isPnl, oosPnl },
        aiDiagnosis: aiDiagnosis || seedRule?.aiDiagnosis || null,
        reason: `${["AI_INVENTED", "AI_RESEARCH", "FORENSIC_AUTO"].includes(cand.origin) ? "[AI] " : ""}Promoted ${cand.label} (+₹${fullPnl}, PF ${pf}, Win ${winRate}%)`,
      },
      diagnosis: aiDiagnosis ? { ...diagnosis, aiSummary: aiDiagnosis } : diagnosis,
      changed: prevRule?.id !== cand.id || prevRule?.enabled === false,
      usedLlm: Boolean(aiDiagnosis),
    };
  }

  const failedWalkFwd = bestAny && bestAny.fullPnl > 0;
  return {
    rule: {
      id: "AUTO_DISABLED",
      label: failedWalkFwd ? "Auto-Paused (Failed IS/OOS Consistency)" : "Auto-Paused (Negative Expectancy)",
      enabled: false,
      allowedSetups: [],
      strikeMode: "DYNAMIC_ATM_OTM",
      aiDiagnosis: aiDiagnosis || prevRule?.aiDiagnosis || null,
      stats: bestAny
        ? { trades: bestAny.trades, winRate: bestAny.winRate, profitFactor: bestAny.pf, fullPnl: bestAny.fullPnl, isPnl: bestAny.isPnl, oosPnl: bestAny.oosPnl }
        : { trades: 0, fullPnl: 0 },
      reason: failedWalkFwd
        ? `Auto-paused ${symbol} ${regime}: failed consistent IS (+₹${bestAny.isPnl}) / OOS (+₹${bestAny.oosPnl}) profit`
        : `Auto-paused ${symbol} ${regime}: ${aiDiagnosis || diagnosis.summary}`,
    },
    diagnosis: aiDiagnosis ? { ...diagnosis, aiSummary: aiDiagnosis } : diagnosis,
    changed: prevRule?.enabled !== false,
    usedLlm: Boolean(aiDiagnosis),
  };
}

/**
 * Full autonomous evolution cycle:
 *  1. Loads/refreshes Upstox 5m/15m & option candles.
 *  2. Runs free web research via freellmapi /v1/search (periodically or when forced).
 *  3. Diagnoses & evolves every (Symbol x Regime) bucket using Deterministic + Free-LLM Forensic Invention.
 *  4. Synthesizes Portfolio Meta-Research & backtest-validates global config mutations.
 *  5. Advances the 2024-2026 Expired-Instruments Vault & ranks all repeatable strategies.
 */
export async function runPlaybookEvolutionCycle(token, iteration = 1, options = {}) {
  if (researchState.isResearching) return null;
  researchState.isResearching = true;

  try {
    let bestCfg = loadStrategyConfig();
    const pairs = bestCfg.pairs || DEFAULT_STRATEGY_CONFIG.pairs;
    const cfgHash = getConfigHash(bestCfg);
    const prevLearned = loadLearnedPatterns();
    const prevPlaybookData = loadStrategyPlaybook();
    const configOrPairsChanged = prevLearned.configHash !== cfgHash;

    if (configOrPairsChanged) {
      addLog("Config/pairs changed — triggering fresh evolution & backtest sync...");
    }

    const forceFetch = Boolean(options.forceFetch) || iteration % 15 === 1 || configOrPairsChanged;
    const cached = token ? await refreshMarketDataset(token, pairs, forceFetch) : loadDatasetFromDisk();

    if (!cached?.dataset?.length) {
      addLog("No Upstox V3 candles loaded; waiting for next evolution cycle.");
      return null;
    }

    // Clean out any previously saved custom strategy that no longer clears strict IS+OOS checks
    pruneInvalidCustomArchetypes();

    // Rank buckets so disabled/weakest bottlenecks get priority LLM research budget (max 2 LLM calls per cycle)
    const bucketQueue = [];
    for (const pair of pairs) {
      for (const reg of REGIMES) {
        const pr = prevPlaybookData.playbook?.[pair.symbol]?.[reg] || null;
        const urgency = !pr || pr.enabled === false ? 100 : (pr.stats?.oosPnl || 0) <= 0 ? 90 : Math.max(0, 50 - Number(pr.stats?.profitFactor || 0) * 10);
        bucketQueue.push({ sym: pair.symbol, reg, prevRule: pr, urgency });
      }
    }
    bucketQueue.sort((a, b) => b.urgency - a.urgency);
    const primaryWeak = bucketQueue[0];
    const bottleneckDiag = primaryWeak ? prevPlaybookData.diagnoses?.[primaryWeak.sym]?.[primaryWeak.reg] : null;

    // Step A: Dynamic Web Strategy Research driven strictly by the top active bottleneck (no static queries)
    await runWebStrategyResearch(
      primaryWeak
        ? {
            symbol: primaryWeak.sym,
            regime: primaryWeak.reg,
            issue: bottleneckDiag?.dominantIssue || (primaryWeak.prevRule?.reason || "negative OOS expectancy"),
            losingSetups: Object.keys(prevPlaybookData.playbook || {}),
          }
        : null,
      Boolean(options.forceDeepAi)
    ).catch(() => null);

    // Step B: Evolve every (Symbol x Regime) bucket, allocating LLM budget to the top 2 needing repair/reset
    learnerState.phase = "AI DIAGNOSING & EVOLVING STRATEGY PLAYBOOK";
    const newPlaybook = {};
    const diagnoses = {};
    let mutatedCount = 0;
    const maxLlmBucketsThisCycle = Boolean(options.forceDeepAi) ? 3 : 2;
    let llmBucketsUsed = 0;

    for (const pair of pairs) {
      newPlaybook[pair.symbol] = {};
      diagnoses[pair.symbol] = {};
    }

    // Rotate starting offset on equal urgency so all weak buckets get researched evenly over cycles
    const sortedTargets = bucketQueue.map((b, i) => ({
      ...b,
      orderKey: b.urgency * 100 - ((i + iteration) % bucketQueue.length),
    })).sort((a, b) => b.orderKey - a.orderKey);

    for (const item of sortedTargets) {
      const { sym, reg, prevRule } = item;
      learnerState.currentAsset = `${sym} · ${reg}`;
      const allowLlm = llmBucketsUsed < maxLlmBucketsThisCycle;
      const evolved = await evolveSingleBucket(cached, bestCfg, prevRule, sym, reg, iteration, allowLlm);
      if (evolved.usedLlm) llmBucketsUsed += 1;
      newPlaybook[sym][reg] = evolved.rule;
      diagnoses[sym][reg] = evolved.diagnosis;
      if (evolved.changed) {
        mutatedCount += 1;
        addLog(`[AGENT] ${sym} ${reg}: ${evolved.rule.enabled ? `PROMOTED ${evolved.rule.label} (+₹${evolved.rule.stats?.fullPnl})` : evolved.rule.reason}`);
      }
      await new Promise((r) => setImmediate(r));
    }

    // Step C: Evaluate unified portfolio using the newly evolved Playbook
    learnerState.phase = "RANKING REPEATABLE STRATEGIES";
    const cfgWithPlaybook = { ...bestCfg, playbook: newPlaybook };
    let fullEval = evaluateStrategyOnDataset(cached, cfgWithPlaybook);
    const liveMemory = loadLiveTradeMemory();
    const leaderboard = buildStrategyLeaderboard(fullEval.trades, liveMemory, newPlaybook);

    const indexSummary = {};
    for (const p of pairs) {
      const symTrades = (fullEval.trades || []).filter((t) => t.symbol === p.symbol);
      const wins = symTrades.filter((t) => t.pnl >= 0).length;
      const netPnl = Number(symTrades.reduce((s, t) => s + Number(t.pnl || 0), 0).toFixed(2));
      indexSummary[p.symbol] = {
        trades: symTrades.length,
        wins,
        losses: symTrades.length - wins,
        winRate: symTrades.length ? Number(((wins / symTrades.length) * 100).toFixed(1)) : 0,
        netPnl,
      };
    }

    // Step D: Advance Persistent Multi-Year Expired-Instruments Vault & continuous Round-N micro re-scan
    learnerState.phase = "ADVANCING VAULT ROUND";
    const vaultManifest = token
      ? await runVaultBatch(token, 4, false).catch(() => loadVaultManifest())
      : loadVaultManifest();
    const vaultTrades = Object.values(vaultManifest?.unitSummaries || {}).flatMap((u) => u?.trades || []);
    const combinedTradesForRank = [...fullEval.trades, ...vaultTrades.slice(0, 2000)];
    const rankedLeaderboard = vaultTrades.length
      ? buildStrategyLeaderboard(combinedTradesForRank, liveMemory, newPlaybook)
      : leaderboard;

    const vaultSummary = {
      vaultRound: vaultManifest?.vaultRound ?? 1,
      vaultProgressPct: vaultManifest?.vaultProgressPct ?? 0,
      completedUnits: vaultManifest?.completedUnits ?? 0,
      totalUnits: vaultManifest?.totalUnits ?? 0,
      strategyScanUnits: vaultManifest?.strategyScanUnits ?? 0,
      strategyScanPct: vaultManifest?.strategyScanPct ?? 0,
      totalHistCandles: vaultManifest?.totalHistCandles ?? 0,
      totalHistContracts: vaultManifest?.totalHistContracts ?? 0,
      totalHistTrades: vaultManifest?.totalHistTrades ?? 0,
      lastTestedFactor: vaultManifest?.lastTestedFactor || learnerState.currentAsset || "--",
      etaText: vaultManifest?.etaText || "--",
    };

    const pbVersion = (prevPlaybookData.version || 0) + (mutatedCount > 0 ? 1 : 0) || 1;
    const playbookPayload = {
      version: pbVersion,
      updatedAt: new Date().toLocaleString("en-IN"),
      playbook: newPlaybook,
      diagnoses,
      leaderboard: rankedLeaderboard,
      indexSummary,
      portfolioTotals: fullEval.totals,
      vaultSummary,
    };
    saveStrategyPlaybook(playbookPayload);

    // Step E: Portfolio Meta-Researcher (tests LLM global config candidate & promotes ONLY if ROI beats prior)
    if (Boolean(options.forceDeepAi) || iteration % 2 === 1) {
      const meta = await runPortfolioResearchSynthesis(playbookPayload, bestCfg, options.macroContext || {}).catch(() => null);
      if (meta?.candConfig) {
        const testedGlobal = evaluateStrategyOnDataset(cached, { ...bestCfg, ...meta.candConfig, playbook: newPlaybook });
        if (testedGlobal.totals.netPnl > fullEval.totals.netPnl && testedGlobal.totals.roiPct > fullEval.totals.roiPct) {
          bestCfg = {
            ...bestCfg,
            ...meta.candConfig,
            pairs: bestCfg.pairs,
            strikeMode: "DYNAMIC_ATM_OTM",
            version: (bestCfg.version || 1) + 1,
            updatedAt: new Date().toLocaleString("en-IN"),
          };
          saveStrategyConfig(bestCfg);
          fullEval = testedGlobal;
          addLog(`[AI BRAIN] Promoted global config v${bestCfg.version}: ROI ${fullEval.totals.roiPct}% (₹${fullEval.totals.netPnl})`);
        }
      }
      await generateDailyMarketBriefWithLLM(options.macroContext || {}, playbookPayload, Boolean(options.forceDeepAi)).catch(() => null);
    }

    const aiMem = loadAiResearchMemory();
    addLog(
      `Agent #${iteration} (Playbook v${pbVersion} · AI Exp: ${aiMem.totalExperiments || 0}, Promoted: ${aiMem.promotedExperiments || 0}): ROI ${fullEval.totals.roiPct >= 0 ? "+" : ""}${fullEval.totals.roiPct}% (₹${fullEval.totals.netPnl}) · Rank #1: ${rankedLeaderboard[0] ? `${rankedLeaderboard[0].symbol} ${rankedLeaderboard[0].setup} (${rankedLeaderboard[0].grade})` : "--"}`
    );

    learnerState.configVersion = bestCfg.version || 1;
    learnerState.bestRoiPct = fullEval.totals.roiPct;
    learnerState.targetAchieved = fullEval.totals.roiPct >= learnerState.targetRoiPct;
    learnerState.phase = fullEval.totals.roiPct > 0
      ? `AI PLAYBOOK v${pbVersion} PROFITABLE (+${fullEval.totals.roiPct}% ROI)`
      : `AI RESEARCHING STRATEGIES (${fullEval.totals.roiPct}%)`;
    learnerState.currentAsset = "IDLE";
    learnerState.lastCompleted = new Date().toLocaleTimeString("en-IN");
    researchState.phase = "IDLE";

    saveLearnedPatterns({
      updatedAt: new Date().toLocaleString("en-IN"),
      configHash: getConfigHash(bestCfg),
      strategyVersion: bestCfg.version || 1,
      playbookVersion: pbVersion,
      activeConfig: bestCfg,
      playbook: newPlaybook,
      diagnoses,
      leaderboard: rankedLeaderboard,
      indexSummary,
      vaultSummary,
      aiResearchSummary: aiMem.portfolioResearch,
      ...fullEval,
    });

    return playbookPayload;
  } finally {
    researchState.isResearching = false;
    researchState.phase = "IDLE";
  }
}

// Standalone Execution: `node src/strategy_agent.js` or `npm run agent`
const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isDirectRun) {
  const token = getCliToken();
  console.log("[Strategy Agent] Running autonomous Free-LLM evolution & ranking cycle...");
  runPlaybookEvolutionCycle(token, 1, { forceDeepAi: true })
    .then((pb) => {
      if (!pb) return;
      const aiMem = loadAiResearchMemory();
      console.log("\n=== PORTFOLIO SUMMARY ===");
      console.log(JSON.stringify(pb.portfolioTotals));
      console.log("\n=== AI RESEARCH TELEMETRY ===");
      console.log(`Experiments Run: ${aiMem.totalExperiments || 0} | Promoted: ${aiMem.promotedExperiments || 0}`);
      if (aiMem.portfolioResearch?.summary) console.log(`Meta-Research: ${aiMem.portfolioResearch.summary}`);
      console.log("\n=== PLAYBOOK MATRIX (SYMBOL x REGIME) ===");
      for (const [sym, regs] of Object.entries(pb.playbook || {})) {
        for (const [reg, r] of Object.entries(regs || {})) {
          console.log(
            `  ${sym.padEnd(10)} | ${reg.padEnd(8)} | ${r.enabled ? "ACTIVE " : "PAUSED "} | ${r.label.padEnd(32)} | ${r.strikeMode?.padEnd(15)} | PnL Rs ${r.stats?.fullPnl ?? 0} (Win ${r.stats?.winRate ?? 0}%)`
          );
        }
      }
      console.log("\n=== STRATEGY LEADERBOARD (TOP REPEATABLE SETUPS) ===");
      for (const row of (pb.leaderboard || []).slice(0, 10)) {
        console.log(
          `  #${String(row.rank).padStart(2)} [${row.grade.padEnd(7)}] ${row.symbol.padEnd(10)} ${row.regime.padEnd(8)} | ${row.setup.padEnd(20)} | ${row.trades}T Win ${row.winRate}% PF ${row.profitFactor} | Net Rs ${row.netPnl}`
        );
      }
    })
    .catch((err) => {
      console.error("Agent error:", err);
      process.exit(1);
    });
}
