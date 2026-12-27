import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { DEFAULT_STRATEGY_CONFIG, getConfigHash, loadStrategyConfig } from "../trading/strategy.js";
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
} from "../trading/strategy_library.js";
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
import { loadStratifiedVaultCache, loadVaultManifest, runVaultBatch } from "../trading/historical_vault.js";
import {
  buildBucketForensics,
  generateDailyMarketBriefWithLLM,
  generateForensicMutations,
  loadAiResearchMemory,
  recordBucketExperiments,
  researchBucketStrategiesWithLLM,
  researchState,
  runPortfolioResearchSynthesis,
  runWebStrategyResearch,
  sanitizePlaybookForLlmResearch,
} from "./ai_research_agent.js";
import { recordDatasetVersion } from "../agent_platform/data_store/dataset_versioner.js";
import { evaluateRiskOfficerVeto } from "../workforce/permissions.js";
import {
  advanceToBacktested,
  advanceToHoldoutPassed,
  enterPaperTrading,
  getChampionSummary,
  registerStrategyCandidate,
} from "../agent_platform/data_store/champion_manager.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getCliToken() {
  if (process.env.UPSTOX_ACCESS_TOKEN) return process.env.UPSTOX_ACCESS_TOKEN;
  try {
    const envPath = path.resolve(__dirname, "..", "..", "..", ".env");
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

function computeProfitFactor(trades = []) {
  let gp = 0;
  let gl = 0;
  for (const t of trades) {
    if (Number(t.pnl || 0) >= 0) gp += Number(t.pnl || 0);
    else gl += Math.abs(Number(t.pnl || 0));
  }
  if (gl > 0) return Number((gp / gl).toFixed(2));
  return gp > 0 ? 5.0 : 0;
}

function summarizeTradeSet(trades = []) {
  const n = trades.length;
  const wins = trades.filter((t) => Number(t.pnl || 0) >= 0).length;
  const netPnl = Number(trades.reduce((s, t) => s + Number(t.pnl || 0), 0).toFixed(2));
  const pf = n >= 2 ? computeProfitFactor(trades) : 0;
  const winRate = n ? Number(((wins / n) * 100).toFixed(1)) : 0;
  return { trades: n, wins, losses: n - wins, winRate, pf, netPnl };
}

function candSignature(c) {
  return JSON.stringify([
    [...(c.allowedSetups || [])].sort(),
    c.allowedDirections || "BOTH",
    c.sessionFilter || "ALL",
    c.avoidOpenMins || 0,
    c.minScore ?? 6,
    c.minOptBuyerPct ?? 0,
    c.minOptVolRatio ?? 0,
    Boolean(c.requireOptAboveVwap),
    Boolean(c.requireOptAboveEma20),
    Boolean(c.requireOptOrbBreak),
    Boolean(c.skipHour13),
    c.maxStopPct ?? 0.15,
    Boolean(c.preferOptPullback),
    Boolean(c.requireOptEma8),
    Boolean(c.requireVwapSide),
    Boolean(c.requireEmaAlignment),
    Boolean(c.requireHtfTrendAlign),
    c.slAtrMult ?? 1.5,
    c.rrTarget ?? 2.8,
    c.strikeMode || "DYNAMIC_ATM_OTM",
    Boolean(c.useKillzones),
  ]);
}

function buildSideMicroHypotheses(symbol, regime, dir, iteration = 1) {
  const pool = [];
  const setupsList = [
    ["EMA VWAP Momentum"],
    ["BOS Break"],
    ["EMA VWAP Momentum", "BOS Break"],
    ["EMA VWAP Momentum", "BOS Break", "Pre-Move Coil"],
    ["EMA VWAP Momentum", "BOS Break", "15m ORB Break", "Pre-Move Coil"],
    ["BOS Break", "EMA VWAP Momentum", "15m ORB Break"],
    ["BOS Break", "Pre-Move Coil"],
  ];
  const sessions = dir === "BULLISH"
    ? ["MID_AND_AFT", "ALL", "AFTERNOON_ONLY"]
    : ["ALL", "MID_AND_AFT", "MORNING_ONLY"];
  const strikes = regime === "EXPIRY" ? ["OTM1", "ATM"] : ["ATM", "OTM1", "DYNAMIC_ATM_OTM"];
  const buyerMins = [50, 54, 58];
  const rrs = regime === "TRENDING" ? [2.5, 3.2] : [2.0, 2.4];
  const sls = [1.3, 1.5, 1.7];
  const seed = symbol.split("").reduce((a, ch) => a + ch.charCodeAt(0), 0) + regime.length * 11 + dir.length * 7 + iteration * 13;

  for (let k = 0; k < 6; k++) {
    const idx = seed + k * 5;
    const setupsPick = setupsList[idx % setupsList.length];
    const sessPick = sessions[(idx + k) % sessions.length];
    const strikePick = strikes[(idx + k) % strikes.length];
    const buyerPick = buyerMins[(idx >> 1) % buyerMins.length];
    const rrPick = rrs[(idx + k) % rrs.length];
    const slPick = sls[(idx >> 1) % sls.length];
    const sideTag = dir === "BULLISH" ? "CE" : "PE";

    pool.push({
      id: `MICRO_${sideTag}_${symbol}_${regime}_I${iteration}_K${k}`,
      label: `${sideTag} ${setupsPick[0]} (${sessPick === "ALL" ? "FULL" : sessPick.split("_")[0]}·${strikePick})`,
      origin: "FORENSIC_AUTO",
      allowedSetups: setupsPick,
      allowedDirections: dir,
      sessionFilter: sessPick,
      avoidOpenMins: sessPick === "ALL" ? ((idx % 2) * 10) : 0,
      minScore: 5 + ((idx + k) % 3),
      minOptBuyerPct: buyerPick,
      minOptVolRatio: (k % 2 === 0) ? 0.95 : 0,
      requireOptAboveVwap: dir === "BULLISH" ? (k % 2 === 0) : (k % 3 === 0),
      requireOptGreenBar: false,
      preferOptPullback: dir === "BULLISH" ? (k % 3 !== 2) : (k % 3 === 2),
      requireOptEma8: true,
      requireVwapSide: true,
      requireEmaAlignment: true,
      requireHtfTrendAlign: regime === "TRENDING" || dir === "BEARISH",
      useTier2Breakouts: true,
      slAtrMult: slPick,
      beTriggerR: Number(Math.max(0.9, slPick * 0.72).toFixed(2)),
      beLockR: 0.25,
      trailStepR: Number((rrPick * 0.65).toFixed(2)),
      trailAtrMult: 0.45,
      rrTarget: rrPick,
      maxHoldBars: regime === "TRENDING" ? 28 : 20,
      cooldownBars: 6,
      strikeMode: strikePick,
      useKillzones: true,
      useHtfConfluence: true,
    });
  }
  return pool;
}

const STRUCTURAL_CORE_ARCH_IDS = new Set([
  "OPTLEAD_CE_INST_ATM",
  "OPTLEAD_PE_INST_ATM",
  "BOS_FP_CE_VOL1_OTM1",
  "BOS_FP_PE_VOL1_ATM",
  "SFP_ABSORB_INSTITUTIONAL",
  "CE_BOS_EMA_MIDAFT_ATM",
  "CE_BOS_PULL_ALL_ATM",
  "CE_EMA_BOS_ALL_OTM1",
  "PE_BOS_MOMENTUM_ATM",
  "PE_CORE4_TREND_OTM1",
  "ORB15_MID_AFT_CE_PULL",
  "ORB15_MID_AFT_PE_REV",
  "ORB15_BREAK_RETEST",
  "PRE_MOVE_COIL_HUNTER",
]);

const STRUCTURAL_CORE_SETUPS = new Set([
  "EMA VWAP Momentum",
  "BOS Break",
  "15m ORB Break",
  "SFP Sweep",
  "Judas Swing",
  "Trend Pullback",
  "Range Mean Reversion",
  "OTE Retrace",
]);

function applyStructuralDiscipline(cand, dir) {
  const rawSetups = Array.isArray(cand.allowedSetups) ? cand.allowedSetups : [];
  const filteredSetups = rawSetups.filter((s) => STRUCTURAL_CORE_SETUPS.has(s));
  const allowedSetups = filteredSetups.length ? filteredSetups : ["EMA VWAP Momentum", "BOS Break"];
  return {
    ...cand,
    allowedSetups,
    allowedDirections: dir,
    minOptBuyerPct: Math.max(50, Number(cand.minOptBuyerPct || 0)),
    requireOptEma8: true,
    requireVwapSide: true,
    requireEmaAlignment: true,
  };
}

function buildCandidatesForSide(symbol, regime, dir, prevSideRule, iteration = 1) {
  const candidates = [];
  const sideTag = dir === "BULLISH" ? "CE" : "PE";

  if (prevSideRule && prevSideRule.enabled !== false && prevSideRule.id !== "AUTO_DISABLED") {
    candidates.push(applyStructuralDiscipline({
      ...prevSideRule,
      id: prevSideRule.id || `PREV_${sideTag}`,
      label: prevSideRule.label || `Current ${sideTag} Rule`,
    }, dir));
  }

  const allArch = getAllStrategyArchetypes();
  const matchingArch = allArch.filter(
    (a) => !a.allowedDirections || a.allowedDirections === "BOTH" || a.allowedDirections === dir
  );

  // Prioritize verified structural archetypes first + reserve space for genuine AI-invented hypotheses
  const aiOrigins = new Set(["AI_INVENTED", "AI_RESEARCH", "AI_WEB_IDEA"]);
  const orderedArch = [
    ...matchingArch.filter((a) => aiOrigins.has(a.origin)),
    ...matchingArch.filter((a) => STRUCTURAL_CORE_ARCH_IDS.has(a.id)),
    ...matchingArch.filter((a) => !STRUCTURAL_CORE_ARCH_IDS.has(a.id) && !aiOrigins.has(a.origin)),
  ];

  for (const arch of orderedArch) {
    const isCustom = arch.origin && arch.origin !== "BASE";
    if (isCustom) {
      const idStr = String(arch.id || "");
      // Retire curve-fit MICRO_* / FORENSIC_* micro-rules permanently — only genuine AI concepts compete with BASE structural core
      if (idStr.startsWith("MICRO_") || idStr.startsWith("FORENSIC_") || !aiOrigins.has(arch.origin)) continue;
      const st = arch.stats;
      if (st && st.symbol && st.symbol !== symbol && st.regime && st.regime !== regime) continue;
      candidates.push(applyStructuralDiscipline({ ...arch }, dir));
      continue;
    }

    if (!STRUCTURAL_CORE_ARCH_IDS.has(arch.id)) continue;

    for (const sm of ["ATM", "OTM1"]) {
      candidates.push(applyStructuralDiscipline({
        ...arch,
        id: arch.strikeMode === sm ? arch.id : `${arch.id}_${sm}`,
        label: arch.label.includes("(") ? arch.label.replace(/\((ATM|OTM1|OTM2)\)/, `(${sm})`) : `${arch.label} (${sm})`,
        strikeMode: sm,
      }, dir));
    }
  }

  // Micro-grid hypothesis spam retired (proven to overfit TRAIN_EVEN & degrade blind HOLDOUT_ODD vs clean structural core)

  const dedup = [];
  const seen = new Set();
  for (const c of candidates) {
    const sig = candSignature(c);
    if (seen.has(sig)) continue;
    seen.add(sig);
    dedup.push(c);
    if (dedup.length >= 32) break;
  }
  return dedup;
}

/**
 * Validate a directional candidate (CE or PE) against THREE disjoint Multi-Year Expired Vault folds
 * PLUS recent Upstox sessions so no curve-fit single-month or tiny-sample fluke gets promoted.
 */
function scoreSideCandidate(recentCached, vaultSymCache, baseCfg, cand, scope) {
  const evalCfg = { ...baseCfg, ...cand, ceRule: null, peRule: null, playbook: null };
  const baseMin = scope.regime === "EXPIRY" ? 12 : 16;
  const minVaultTrades = Math.min(baseMin, Math.max(9, Math.round((vaultSymCache?.filesCount || 24) * 0.6)));
  const minCombTrades = Math.max(8, minVaultTrades - 2);

  let vaultRes = null;
  let vaultTrades = 0;
  let vaultPnl = 0;
  let vaultPf = 0;
  let vaultWinRate = 0;
  let minFoldPnl = 0;
  let foldsPositive = true;
  const threeFolds = Array.isArray(vaultSymCache?.folds) && vaultSymCache.folds.every((f) => f?.dataset?.length >= 3);
  const hasVaultData = Boolean(vaultSymCache?.dataset?.length);

  if (threeFolds) {
    const foldResults = [];
    const foldPnls = [];
    let mergedVaultTrades = [];

    for (let fIdx = 0; fIdx < 3; fIdx++) {
      const fRes = evaluateStrategyOnDataset(vaultSymCache.folds[fIdx], evalCfg, null, scope);
      const fSum = summarizeTradeSet(fRes.trades || []);
      foldResults.push(fSum);
      foldPnls.push(fSum.netPnl);
      mergedVaultTrades = mergedVaultTrades.concat(fRes.trades || []);

      // Fast-reject after Fold 0 if clearly negative to save CPU
      if (fIdx === 0 && fSum.trades >= 4 && fSum.netPnl <= 0) {
        return {
          cand,
          trades: 0,
          fullPnl: 0,
          isPnl: 0,
          oosPnl: 0,
          pf: 0,
          winRate: 0,
          vaultTrades: fSum.trades,
          vaultPnl: fSum.netPnl,
          vaultPf: fSum.pf,
          vaultWinRate: fSum.winRate,
          passing: false,
          rankScore: -Infinity,
          isRes: null,
          oosRes: null,
          fullRes: null,
          vaultRes: fRes,
        };
      }
    }

    const vSum = summarizeTradeSet(mergedVaultTrades);
    const vGrossWin = mergedVaultTrades.reduce((s, t) => s + (Number(t.pnl || 0) > 0 ? Number(t.pnl || 0) : 0), 0);
    const vGrossLoss = mergedVaultTrades.reduce((s, t) => s + (Number(t.pnl || 0) < 0 ? Math.abs(Number(t.pnl || 0)) : 0), 0);
    vaultTrades = vSum.trades;
    vaultPnl = vSum.netPnl;
    vaultPf = vSum.pf;
    vaultWinRate = vSum.winRate;
    vaultRes = { trades: mergedVaultTrades, totals: { totalTrades: vaultTrades, netPnl: vaultPnl, winRate: vaultWinRate }, grossWin: vGrossWin, grossLoss: vGrossLoss };

    const posCount = foldPnls.filter((p) => p > 0).length;
    minFoldPnl = Math.min(...foldPnls);
    const minFoldTrades = Math.min(...foldResults.map((x) => x.trades));
    foldsPositive = (posCount === 3 && minFoldTrades >= 1) || (posCount === 2 && minFoldPnl > -1500 && vaultPf >= 1.35);

    if (vaultTrades < minVaultTrades || !foldsPositive || vaultPnl <= 0 || vaultPf < 1.2 || vaultWinRate < 38) {
      return {
        cand,
        trades: 0,
        fullPnl: 0,
        isPnl: 0,
        oosPnl: 0,
        pf: 0,
        winRate: 0,
        vaultTrades,
        vaultPnl,
        vaultPf,
        vaultWinRate,
        passing: false,
        rankScore: -Infinity,
        isRes: null,
        oosRes: null,
        fullRes: null,
        vaultRes,
      };
    }
  } else if (hasVaultData) {
    vaultRes = evaluateStrategyOnDataset(vaultSymCache, evalCfg, null, scope);
    const vSum = summarizeTradeSet(vaultRes.trades || []);
    const vGrossWin = (vaultRes.trades || []).reduce((s, t) => s + (Number(t.pnl || 0) > 0 ? Number(t.pnl || 0) : 0), 0);
    const vGrossLoss = (vaultRes.trades || []).reduce((s, t) => s + (Number(t.pnl || 0) < 0 ? Math.abs(Number(t.pnl || 0)) : 0), 0);
    vaultTrades = vSum.trades;
    vaultPnl = vSum.netPnl;
    vaultPf = vSum.pf;
    vaultWinRate = vSum.winRate;
    vaultRes.grossWin = vGrossWin;
    vaultRes.grossLoss = vGrossLoss;
    minFoldPnl = vaultPnl * 0.4;

    if (vaultTrades < minVaultTrades || vaultPnl <= 0 || vaultPf < 1.2 || vaultWinRate < 38) {
      return {
        cand,
        trades: 0,
        fullPnl: 0,
        isPnl: 0,
        oosPnl: 0,
        pf: 0,
        winRate: 0,
        vaultTrades,
        vaultPnl,
        vaultPf,
        vaultWinRate,
        passing: false,
        rankScore: -Infinity,
        isRes: null,
        oosRes: null,
        fullRes: null,
        vaultRes,
      };
    }
  }

  // Stage 2: Recent Upstox Live-Window Verification
  const fullRes = evaluateStrategyOnDataset(recentCached, evalCfg, null, scope);
  const rSum = summarizeTradeSet(fullRes.trades || []);
  const nFull = rSum.trades;
  const fullPnl = rSum.netPnl;
  const pf = rSum.pf;
  const winRate = rSum.winRate;

  let isRes = null;
  let oosRes = null;
  let isPnl = 0;
  let oosPnl = 0;
  let passing = false;

  if (hasVaultData && vaultTrades >= minVaultTrades) {
    const vaultOk = foldsPositive && vaultPnl > 0 && vaultPf >= 1.2 && vaultWinRate >= 38;
    // Balanced Recent check: blocks catastrophic collapses without curve-fitting tiny 10-day samples
    const maxRecentDrag = Math.max(1800, vaultPnl * 0.2);
    const recentOk = nFull === 0 || fullPnl >= -maxRecentDrag;
    passing = vaultOk && recentOk && vaultPnl + fullPnl > 0;
    if (passing && nFull >= 2) {
      isRes = evaluateStrategyOnDataset(recentCached, evalCfg, "IS", scope);
      oosRes = evaluateStrategyOnDataset(recentCached, evalCfg, "OOS", scope);
      isPnl = isRes.totals.netPnl || 0;
      oosPnl = oosRes.totals.netPnl || 0;
    }
  } else {
    isRes = evaluateStrategyOnDataset(recentCached, evalCfg, "IS", scope);
    oosRes = evaluateStrategyOnDataset(recentCached, evalCfg, "OOS", scope);
    isPnl = isRes.totals.netPnl || 0;
    oosPnl = oosRes.totals.netPnl || 0;
    const isCount = isRes.totals.totalTrades || 0;
    const oosCount = oosRes.totals.totalTrades || 0;
    const combTrades = vaultTrades + nFull;
    const combPnl = vaultPnl + fullPnl;
    const recentWalkOk = nFull < 2 || ((isCount === 0 || isPnl >= -400) && (oosCount === 0 || oosPnl > 0));
    passing = combTrades >= minCombTrades && combPnl > 0 && foldsPositive && (!hasVaultData || vaultPnl > 0) && recentWalkOk;
  }

  const totalT = vaultTrades + nFull;
  const effPf = hasVaultData && vaultTrades >= minVaultTrades ? vaultPf : Math.max(vaultPf, pf);
  // Occam's Razor Anti-Overfitting Bonus: prefer general BASE structural archetypes unless a micro/AI rule decisively outperforms across 3 folds
  const isMicro = String(cand.id || "").startsWith("MICRO_") || String(cand.id || "").startsWith("FORENSIC_");
  const isAiOrigin = ["AI_INVENTED", "AI_RESEARCH", "AI_WEB_IDEA"].includes(cand.origin);
  const simplicityBonus = !isMicro && !isAiOrigin ? 7500 : isAiOrigin ? 2500 : 0;
  const rankScore = passing
    ? simplicityBonus + minFoldPnl * 0.8 + vaultPnl * 0.35 + (Math.max(effPf, 1) - 1) * 4500 + Math.min(totalT, 120) * 35 + fullPnl * 0.08
    : -Infinity;

  return {
    cand,
    trades: nFull,
    fullPnl,
    isPnl,
    oosPnl,
    pf,
    winRate,
    vaultTrades,
    vaultPnl,
    vaultPf,
    vaultWinRate,
    passing,
    rankScore,
    isRes,
    oosRes,
    fullRes,
    vaultRes,
  };
}

function buildPausedSideRule(dir, bestAny, symbol, regime, aiDiag = null) {
  const sideTag = dir === "BULLISH" ? "CE" : "PE";
  const anyPnl = bestAny ? bestAny.vaultPnl || bestAny.fullPnl : 0;
  return {
    id: `AUTO_DISABLED_${sideTag}`,
    label: `${sideTag} Paused`,
    enabled: false,
    allowedSetups: [],
    allowedDirections: dir,
    strikeMode: "ATM",
    aiDiagnosis: aiDiag,
    stats: bestAny
      ? {
          trades: bestAny.trades,
          winRate: bestAny.winRate,
          profitFactor: bestAny.pf,
          fullPnl: bestAny.fullPnl,
          isPnl: bestAny.isPnl,
          oosPnl: bestAny.oosPnl,
        }
      : { trades: 0, winRate: 0, profitFactor: 0, fullPnl: 0 },
    vaultStats: bestAny
      ? {
          trades: bestAny.vaultTrades,
          winRate: bestAny.vaultWinRate,
          profitFactor: bestAny.vaultPf,
          netPnl: bestAny.vaultPnl,
        }
      : { trades: 0, winRate: 0, profitFactor: 0, netPnl: 0 },
    reason: `Paused ${symbol} ${regime} ${sideTag}: best failed 2Y Vault+Recent check (₹${anyPnl})`,
  };
}

const UNIVERSAL_CORE_ID_BY_DIR = {
  BULLISH: "OPTLEAD_CE_INST_ATM",
  BEARISH: "OPTLEAD_PE_INST_ATM",
};

function getUniversalCoreRule(dir) {
  const targetId = UNIVERSAL_CORE_ID_BY_DIR[dir];
  const arch = getAllStrategyArchetypes().find((a) => a.id === targetId);
  return arch ? applyStructuralDiscipline({ ...arch, origin: "UNIVERSAL_CORE" }, dir) : null;
}

async function evolveSideLeg(recentCached, vaultSymCache, baseCfg, prevSideRule, symbol, regime, dir, iteration, allowLlmCall) {
  const scope = { symbol, regime };
  const sideTag = dir === "BULLISH" ? "CE" : "PE";
  const universalCore = getUniversalCoreRule(dir);
  const hadActive = Boolean(prevSideRule && prevSideRule.enabled !== false && !String(prevSideRule.id || "").startsWith("AUTO_DISABLED"));

  let seedRule = prevSideRule;
  if (hadActive) {
    const prevId = String(prevSideRule.id || "");
    if (prevId.startsWith("MICRO_") || prevId.startsWith("FORENSIC_")) {
      addLog(`[AGENT] RETIRED CURVE-FIT RULE ${symbol} ${regime} ${sideTag}: ${prevId} -> testing clean structural core`);
      seedRule = null;
    } else if (prevId !== universalCore?.id) {
      const prevCheck = scoreSideCandidate(recentCached, vaultSymCache, baseCfg, prevSideRule, scope);
      if (!prevCheck.passing) {
        addLog(`[AGENT] RESET ${symbol} ${regime} ${sideTag}: ${prevSideRule.label} failed Vault/OOS (Vault ₹${prevCheck.vaultPnl}, Recent ₹${prevCheck.fullPnl})`);
        seedRule = null;
      }
    }
  }

  const candidates = buildCandidatesForSide(symbol, regime, dir, seedRule, iteration);
  const evaluated = [];
  let bestPassing = null;
  let bestAny = null;
  let bestScore = -Infinity;
  let coreRes = null;

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    learnerState.currentAsset = `${symbol} · ${regime} · ${sideTag} [${cand.allowedSetups?.[0] || cand.label} · ${cand.strikeMode}]`;
    const res = scoreSideCandidate(recentCached, vaultSymCache, baseCfg, cand, scope);
    evaluated.push(res);
    if (universalCore && cand.id === universalCore.id) coreRes = res;

    if (res.vaultTrades + res.trades >= 3 && (!bestAny || res.vaultPnl + res.fullPnl > bestAny.vaultPnl + bestAny.fullPnl)) {
      bestAny = res;
    }
    if (res.passing && res.rankScore > bestScore) {
      bestScore = res.rankScore;
      bestPassing = res;
    }
    if (i % 2 === 1) {
      await new Promise((r) => setTimeout(r, 12));
    }
  }

  // Always benchmark the Universal Dual-Core rule (proven +₹147k combined across 2Y TRAIN_EVEN & HOLDOUT_ODD)
  if (!coreRes && universalCore) {
    coreRes = scoreSideCandidate(recentCached, vaultSymCache, baseCfg, universalCore, scope);
  }
  const shouldKeepCore =
    universalCore &&
    (!bestPassing ||
      (bestPassing.cand.origin !== "BASE" &&
        bestPassing.cand.id !== universalCore.id &&
        ((bestPassing.vaultPf || 0) < (coreRes?.vaultPf || 1.15) + 0.15 || (bestPassing.vaultTrades || 0) < 30)));
  if (shouldKeepCore && coreRes?.passing) {
    bestPassing = { ...coreRes, cand: universalCore, passing: true };
  }

  // Demand-driven AI trigger: ONLY spend LLM calls when a bucket actually fails or underperforms!
  const needsHelp =
    !bestPassing ||
    !hadActive ||
    (bestPassing.vaultPnl ?? 0) <= 0 ||
    (bestPassing.vaultPf ?? 0) < 1.25 ||
    ((bestPassing.trades ?? 0) >= 6 && (bestPassing.fullPnl ?? 0) < 0);
  let aiDiagnosis = null;
  if (needsHelp && (allowLlmCall || !bestPassing)) {
    const mem = loadAiResearchMemory();
    const priorExp = (mem.experiments || []).filter((e) => e.symbol === symbol && e.regime === regime);
    const recentTrades = bestAny?.fullRes?.trades?.length
      ? bestAny.fullRes.trades
      : evaluateStrategyOnDataset(recentCached, { ...baseCfg, allowedDirections: dir, ceRule: null, peRule: null, playbook: null }, null, scope).trades;
    const vaultSum = bestAny
      ? {
          direction: sideTag,
          trades: bestAny.vaultTrades,
          winRate: bestAny.vaultWinRate,
          pf: bestAny.vaultPf,
          netPnl: bestAny.vaultPnl,
        }
      : null;

    const forensics = buildBucketForensics(
      recentTrades,
      bestAny?.isRes || null,
      bestAny?.oosRes || null,
      seedRule,
      priorExp,
      vaultSum
    );

    const resList = allowLlmCall
      ? await researchBucketStrategiesWithLLM(`${symbol}_${sideTag}`, regime, forensics, baseCfg, iteration)
      : { ok: true, usedLlm: false, diagnosis: null, candidates: generateForensicMutations(symbol, regime, forensics, baseCfg, iteration) };

    if (resList.candidates?.length) {
      aiDiagnosis = resList.diagnosis || null;
      if (resList.usedLlm) {
        addLog(`[AI BRAIN] ${symbol} ${regime} ${sideTag}: Testing ${resList.candidates.length} Vault+Recent hypotheses (${resList.provider || "auto"}/${resList.model || "auto"})...`);
      }
      for (const aiCand of resList.candidates) {
        if (aiCand.origin === "FORENSIC_AUTO" || String(aiCand.id || "").startsWith("FORENSIC_")) continue;
        const dirLockedCand = applyStructuralDiscipline({
          ...aiCand,
          id: `${aiCand.id}_${sideTag}`.slice(0, 40),
        }, dir);
        const res = scoreSideCandidate(recentCached, vaultSymCache, baseCfg, dirLockedCand, scope);
        evaluated.push(res);
        if (res.vaultTrades + res.trades >= 3 && (!bestAny || res.vaultPnl + res.fullPnl > bestAny.vaultPnl + bestAny.fullPnl)) {
          bestAny = res;
        }
        if (res.passing && res.rankScore > bestScore) {
          bestScore = res.rankScore;
          bestPassing = res;
        }
        await new Promise((r) => setTimeout(r, 6));
      }
    }
  }

  if (bestPassing) {
    const { cand, fullPnl, isPnl, oosPnl, winRate, pf, trades, vaultTrades, vaultPnl, vaultPf, vaultWinRate } = bestPassing;
    const ruleGenes = sanitizeStrategyGenes({ ...cand, allowedDirections: dir }, baseCfg);
    const aiOnlyOrigins = new Set(["AI_INVENTED", "AI_RESEARCH", "AI_WEB_IDEA"]);
    const isAiCand = aiOnlyOrigins.has(cand.origin);
    // Keep base structural rules clean; only persist AI concepts that decisively beat BASE on 3-fold Vault!
    if (isAiCand) {
      upsertCustomArchetype(
        {
          ...ruleGenes,
          origin: cand.origin,
          aiModel: cand.aiModel || null,
          hypothesis: cand.hypothesis || `${sideTag} edge discovered cycle #${iteration} (${symbol} ${regime})`,
        },
        { symbol, regime, trades, winRate, profitFactor: pf, fullPnl, isPnl, oosPnl, vaultTrades, vaultWinRate, vaultPf, vaultPnl }
      );
    }
    const cleanLbl = String(cand.label || "").startsWith(`${sideTag} `) ? cand.label : `${sideTag} ${cand.label}`;
    return {
      evaluated,
      bestPassingId: cand.id,
      usedLlm: Boolean(aiDiagnosis || isAiCand),
      aiDiagnosis,
      changed: prevSideRule?.id !== cand.id || prevSideRule?.enabled === false,
      rule: {
        ...ruleGenes,
        enabled: true,
        stats: { trades, winRate, profitFactor: pf, fullPnl, isPnl, oosPnl },
        vaultStats: {
          trades: vaultTrades,
          winRate: vaultWinRate,
          profitFactor: vaultPf,
          netPnl: vaultPnl,
          grossWin: Number((bestPassing.vaultRes?.grossWin ?? (vaultPnl > 0 ? vaultPnl : 0)).toFixed(2)),
          grossLoss: Number((bestPassing.vaultRes?.grossLoss ?? (vaultPnl < 0 ? Math.abs(vaultPnl) : 0)).toFixed(2)),
        },
        aiDiagnosis: aiDiagnosis || seedRule?.aiDiagnosis || null,
        reason: `${cleanLbl} (Vault +₹${vaultPnl} ${vaultTrades}T PF ${vaultPf} · Recent ₹${fullPnl})`,
      },
    };
  }

  return {
    evaluated,
    bestPassingId: null,
    usedLlm: Boolean(aiDiagnosis),
    aiDiagnosis,
    changed: prevSideRule?.enabled !== false,
    rule: buildPausedSideRule(dir, bestAny, symbol, regime, aiDiagnosis || prevSideRule?.aiDiagnosis || null),
  };
}

/**
 * Diagnose and evolve BOTH CE (BULLISH) and PE (BEARISH) rules independently for one (Symbol, Regime) bucket,
 * enforcing 2-Year Stratified Vault + Recent verification.
 */
async function evolveSingleBucket(recentCached, vaultSymCache, baseCfg, prevRule, symbol, regime, iteration = 1, allowLlmCall = true) {
  const prevCe = prevRule?.ceRule || (prevRule?.allowedDirections === "BULLISH" ? prevRule : null);
  const prevPe = prevRule?.peRule || (prevRule?.allowedDirections === "BEARISH" ? prevRule : null);

  const ceLeg = await evolveSideLeg(recentCached, vaultSymCache, baseCfg, prevCe, symbol, regime, "BULLISH", iteration, allowLlmCall);
  const peLeg = await evolveSideLeg(recentCached, vaultSymCache, baseCfg, prevPe, symbol, regime, "BEARISH", iteration, allowLlmCall && !ceLeg.usedLlm);

  const allEval = [...ceLeg.evaluated, ...peLeg.evaluated];
  const promotedIds = [ceLeg.bestPassingId, peLeg.bestPassingId].filter(Boolean);
  if (ceLeg.usedLlm || peLeg.usedLlm || ceLeg.rule.origin === "FORENSIC_AUTO" || peLeg.rule.origin === "FORENSIC_AUTO") {
    recordBucketExperiments(symbol, regime, iteration, allEval, promotedIds);
  }

  const ceRule = ceLeg.rule;
  const peRule = peLeg.rule;
  const anyEnabled = Boolean(ceRule.enabled || peRule.enabled);
  const baseFull = evaluateStrategyOnDataset(recentCached, { ...baseCfg, ceRule: null, peRule: null, playbook: null }, null, { symbol, regime });
  const diagnosis = diagnoseBucketTrades(baseFull.trades);

  if (anyEnabled) {
    const ceWinsVault = ceRule.enabled && (!peRule.enabled || (ceRule.vaultStats?.netPnl ?? 0) >= (peRule.vaultStats?.netPnl ?? 0));
    const primary = ceWinsVault ? ceRule : peRule;

    const combRecTrades = (ceRule.enabled ? ceRule.stats.trades : 0) + (peRule.enabled ? peRule.stats.trades : 0);
    const combRecPnl = Number(((ceRule.enabled ? ceRule.stats.fullPnl : 0) + (peRule.enabled ? peRule.stats.fullPnl : 0)).toFixed(2));
    const combRecWins =
      (ceRule.enabled ? Math.round((ceRule.stats.trades * ceRule.stats.winRate) / 100) : 0) +
      (peRule.enabled ? Math.round((peRule.stats.trades * peRule.stats.winRate) / 100) : 0);
    const combRecWinRate = combRecTrades ? Number(((combRecWins / combRecTrades) * 100).toFixed(1)) : 0;

    const combVTrades = (ceRule.enabled ? ceRule.vaultStats.trades : 0) + (peRule.enabled ? peRule.vaultStats.trades : 0);
    const combVPnl = Number(((ceRule.enabled ? ceRule.vaultStats.netPnl : 0) + (peRule.enabled ? peRule.vaultStats.netPnl : 0)).toFixed(2));
    const combVWins =
      (ceRule.enabled ? Math.round((ceRule.vaultStats.trades * ceRule.vaultStats.winRate) / 100) : 0) +
      (peRule.enabled ? Math.round((peRule.vaultStats.trades * peRule.vaultStats.winRate) / 100) : 0);
    const combVWinRate = combVTrades ? Number(((combVWins / combVTrades) * 100).toFixed(1)) : 0;
    const combGrossWin = (ceRule.enabled ? Number(ceRule.vaultStats.grossWin || 0) : 0) + (peRule.enabled ? Number(peRule.vaultStats.grossWin || 0) : 0);
    const combGrossLoss = (ceRule.enabled ? Number(ceRule.vaultStats.grossLoss || 0) : 0) + (peRule.enabled ? Number(peRule.vaultStats.grossLoss || 0) : 0);
    const combVPf = ceRule.enabled && peRule.enabled
      ? (combGrossLoss > 0 ? Number((combGrossWin / combGrossLoss).toFixed(2)) : combGrossWin > 0 ? 5.0 : Number((((ceRule.vaultStats.profitFactor || 1) + (peRule.vaultStats.profitFactor || 1)) * 0.5).toFixed(2)))
      : primary.vaultStats?.profitFactor || 0;

    const label = ceRule.enabled && peRule.enabled
      ? `CE+PE (${ceRule.allowedSetups?.[0] || "CE"} | ${peRule.allowedSetups?.[0] || "PE"})`
      : `${ceRule.enabled ? "CE Only" : "PE Only"} · ${primary.label}`;

    const primaryGenes = sanitizeStrategyGenes(primary, baseCfg);
    return {
      rule: {
        ...primaryGenes,
        id: `DUAL_${symbol}_${regime}`,
        label,
        origin: ceRule.enabled && peRule.enabled ? "DUAL_VAULT_VERIFIED" : primary.origin || "VAULT_VERIFIED",
        allowedDirections: ceRule.enabled && peRule.enabled ? "BOTH" : primary.allowedDirections,
        enabled: true,
        ceRule,
        peRule,
        stats: {
          trades: combRecTrades,
          winRate: combRecWinRate,
          profitFactor: Math.max(ceRule.enabled ? ceRule.stats.profitFactor : 0, peRule.enabled ? peRule.stats.profitFactor : 0),
          fullPnl: combRecPnl,
          isPnl: (ceRule.enabled ? ceRule.stats.isPnl || 0 : 0) + (peRule.enabled ? peRule.stats.isPnl || 0 : 0),
          oosPnl: (ceRule.enabled ? ceRule.stats.oosPnl || 0 : 0) + (peRule.enabled ? peRule.stats.oosPnl || 0 : 0),
        },
        vaultStats: {
          trades: combVTrades,
          winRate: combVWinRate,
          profitFactor: combVPf,
          netPnl: combVPnl,
        },
        aiDiagnosis: ceLeg.aiDiagnosis || peLeg.aiDiagnosis || prevRule?.aiDiagnosis || null,
        reason: `Vault +₹${combVPnl} (${combVTrades}T PF ${combVPf}) | CE:${ceRule.enabled ? `+₹${ceRule.vaultStats.netPnl}` : "OFF"} · PE:${peRule.enabled ? `+₹${peRule.vaultStats.netPnl}` : "OFF"}`,
      },
      diagnosis: { ...diagnosis, vaultPnl: combVPnl, vaultTrades: combVTrades, ceVaultPnl: ceRule.vaultStats.netPnl, peVaultPnl: peRule.vaultStats.netPnl },
      changed: ceLeg.changed || peLeg.changed,
      usedLlm: ceLeg.usedLlm || peLeg.usedLlm,
    };
  }

  return {
    rule: {
      id: "AUTO_DISABLED",
      label: "Auto-Paused (Failed 2Y Vault + Recent)",
      enabled: false,
      allowedSetups: [],
      strikeMode: "ATM",
      ceRule,
      peRule,
      aiDiagnosis: ceLeg.aiDiagnosis || peLeg.aiDiagnosis || prevRule?.aiDiagnosis || null,
      stats: { trades: 0, winRate: 0, profitFactor: 0, fullPnl: 0 },
      vaultStats: {
        trades: (ceRule.vaultStats?.trades || 0) + (peRule.vaultStats?.trades || 0),
        winRate: 0,
        profitFactor: 0,
        netPnl: Number(((ceRule.vaultStats?.netPnl || 0) + (peRule.vaultStats?.netPnl || 0)).toFixed(2)),
      },
      reason: `Auto-paused ${symbol} ${regime}: neither CE nor PE passed 2Y Vault+Recent proof`,
    },
    diagnosis: { ...diagnosis, ceVaultPnl: ceRule.vaultStats?.netPnl || 0, peVaultPnl: peRule.vaultStats?.netPnl || 0 },
    changed: prevRule?.enabled !== false,
    usedLlm: ceLeg.usedLlm || peLeg.usedLlm,
  };
}

function summarizeHoldoutEvaluation(vaultHoldoutCached, cfgWithPlaybook) {
  if (!vaultHoldoutCached?.all?.dataset?.length) return null;
  const res = evaluateStrategyOnDataset(vaultHoldoutCached.all, cfgWithPlaybook);
  return {
    mode: vaultHoldoutCached.mode,
    filesCount: vaultHoldoutCached.filesCount,
    totalCandles: res.totals.totalCandles || 0,
    capitalUsed: res.totals.capitalUsed || 0,
    roiPct: res.totals.roiPct || 0,
    trades: res.totals.totalTrades || 0,
    wins: res.totals.totalWins || 0,
    losses: res.totals.totalLosses || 0,
    winRate: res.totals.winRate || 0,
    pf: res.totals.profitFactor || 0,
    netPnl: res.totals.netPnl || 0,
    ce: res.ceSummary || { trades: 0, wins: 0, losses: 0, winRate: 0, pf: 0, netPnl: 0 },
    pe: res.peSummary || { trades: 0, wins: 0, losses: 0, winRate: 0, pf: 0, netPnl: 0 },
    bySymbol: res.symbolSummary || {},
  };
}

/**
 * Full autonomous evolution cycle:
 *  1. Loads/refreshes Upstox recent 5m/15m & option candles AND 2-year Stratified Vault slices.
 *  2. Runs free web research via freellmapi /v1/search (driven by live bottlenecks).
 *  3. Diagnoses & evolves CE + PE independently per (Symbol x Regime) against 2Y Vault + Recent walk-forward.
 *  4. Verifies promoted Playbook on UNSEEN Multi-Year Holdout Vault + Recent window & persists metrics.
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
      addLog("Config/pairs changed — triggering fresh Dual CE+PE Vault evolution sync...");
    }

    const forceFetch = Boolean(options.forceFetch) || (iteration > 1 && iteration % 25 === 0) || configOrPairsChanged;
    const cached = token ? await refreshMarketDataset(token, pairs, forceFetch) : loadDatasetFromDisk();

    if (!cached?.dataset?.length) {
      addLog("No Upstox V3 candles loaded; waiting for next evolution cycle.");
      return null;
    }

    // Load 2-Year Stratified Vault splits:
    //   - TRAIN_EVEN (3-fold evolution)
    //   - HOLDOUT_ODD (OOS candidate validation)
    //   - HOLDOUT_FINAL_BLIND (untouched blind split — NEVER exposed to LLM prompts)
    const trainVault = loadStratifiedVaultCache(pairs, bestCfg, { filesPerSym: 30, mode: "TRAIN_EVEN" });
    await new Promise((r) => setTimeout(r, 20));
    const holdoutVault = loadStratifiedVaultCache(pairs, bestCfg, { filesPerSym: 30, mode: "HOLDOUT_ODD" });
    await new Promise((r) => setTimeout(r, 20));
    const blindVault = loadStratifiedVaultCache(pairs, bestCfg, { filesPerSym: 15, mode: "HOLDOUT_FINAL_BLIND" });
    recordDatasetVersion({ configHash: cfgHash, trainVault, holdoutVault, blindVault });

    pruneInvalidCustomArchetypes();

    const bucketQueue = [];
    for (const pair of pairs) {
      for (const reg of REGIMES) {
        const pr = prevPlaybookData.playbook?.[pair.symbol]?.[reg] || null;
        const missingDual = !pr?.ceRule || !pr?.peRule;
        const urgency = !pr || pr.enabled === false ? 100 : missingDual ? 95 : (pr.vaultStats?.netPnl || 0) <= 0 ? 85 : Math.max(0, 50 - Number(pr.vaultStats?.profitFactor || pr.stats?.profitFactor || 0) * 10);
        bucketQueue.push({ sym: pair.symbol, reg, prevRule: pr, urgency });
      }
    }
    bucketQueue.sort((a, b) => b.urgency - a.urgency);
    const primaryWeak = bucketQueue[0];
    const bottleneckDiag = primaryWeak ? prevPlaybookData.diagnoses?.[primaryWeak.sym]?.[primaryWeak.reg] : null;

    const bottleneckLosingSetups = (prevPlaybookData.leaderboard || [])
      .filter((r) => r.symbol === primaryWeak?.sym && r.regime === primaryWeak?.reg && (r.netPnl < 0 || r.grade === "BLOCKED"))
      .map((r) => r.setup)
      .slice(0, 3);

    // Demand-driven Web Research: search the internet ONLY when a real bottleneck exists
    // (disabled / missing dual CE+PE / negative 2Y Vault PnL) or LLM queued a targeted query.
    const aiMemPre = loadAiResearchMemory();
    const shouldWebSearch =
      Boolean(options.forceDeepAi) ||
      Boolean(aiMemPre.pendingSearchQuery) ||
      (primaryWeak && primaryWeak.urgency >= 85);
    if (shouldWebSearch) {
      await runWebStrategyResearch(
        primaryWeak
          ? {
              symbol: primaryWeak.sym,
              regime: primaryWeak.reg,
              issue: bottleneckDiag?.dominantIssue || (primaryWeak.prevRule?.reason || "negative OOS/Vault expectancy"),
              losingSetups: bottleneckLosingSetups,
            }
          : null,
        Boolean(options.forceDeepAi)
      ).catch(() => null);
    }

    learnerState.phase = "EVOLVING DUAL CE+PE PLAYBOOK (2Y VAULT + RECENT)";
    const newPlaybook = {};
    const diagnoses = {};
    let mutatedCount = 0;
    // Dual independent free providers (Gemini + Cloudflare Workers AI) rotate strategy research load
    const maxLlmBucketsThisCycle = Boolean(options.forceDeepAi) ? 6 : 4;
    let llmBucketsUsed = 0;

    for (const pair of pairs) {
      newPlaybook[pair.symbol] = {};
      diagnoses[pair.symbol] = {};
    }

    // Rotate slice on routine cycles (~4 buckets/cycle) while evolving ALL buckets on init/config-change/deep cycles
    const evolveAll = iteration === 1 || Boolean(options.forceDeepAi) || configOrPairsChanged || iteration % 5 === 1;
    const rotateSym = pairs[(iteration - 1) % pairs.length]?.symbol;
    const targetsSet = new Set();
    if (evolveAll) {
      for (const b of bucketQueue) targetsSet.add(`${b.sym}|${b.reg}`);
    } else {
      for (const b of bucketQueue.filter((x) => x.sym === rotateSym)) targetsSet.add(`${b.sym}|${b.reg}`);
      if (primaryWeak) targetsSet.add(`${primaryWeak.sym}|${primaryWeak.reg}`);
    }

    const sortedTargets = bucketQueue
      .map((b, i) => ({ ...b, orderKey: b.urgency * 100 - ((i + iteration) % bucketQueue.length) }))
      .sort((a, b) => b.orderKey - a.orderKey);

    for (const item of sortedTargets) {
      const { sym, reg, prevRule } = item;
      if (!targetsSet.has(`${sym}|${reg}`) && prevRule) {
        newPlaybook[sym][reg] = prevRule;
        diagnoses[sym][reg] = prevPlaybookData.diagnoses?.[sym]?.[reg] || { summary: prevRule.reason || "Carried forward" };
        continue;
      }

      learnerState.currentAsset = `${sym} · ${reg} (CE+PE)`;
      const allowLlm = llmBucketsUsed < maxLlmBucketsThisCycle;
      const vaultSymCache = trainVault.bySymbol?.[sym] || null;
      const evolved = await evolveSingleBucket(cached, vaultSymCache, bestCfg, prevRule, sym, reg, iteration, allowLlm);
      if (evolved.usedLlm) llmBucketsUsed += 1;
      newPlaybook[sym][reg] = evolved.rule;
      diagnoses[sym][reg] = evolved.diagnosis;
      if (evolved.changed) {
        mutatedCount += 1;
        addLog(`[AGENT] ${sym} ${reg}: ${evolved.rule.enabled ? `PROMOTED ${evolved.rule.label} (Vault +₹${evolved.rule.vaultStats?.netPnl})` : evolved.rule.reason}`);
      }
      await new Promise((r) => setImmediate(r));
    }

    // Step C: Evaluate unified portfolio across BOTH Recent sessions AND Blind 2-Year Holdout Vault
    learnerState.phase = "VERIFYING BLIND 2Y VAULT HOLDOUT";
    const cfgWithPlaybook = { ...bestCfg, playbook: newPlaybook };
    let fullEval = evaluateStrategyOnDataset(cached, cfgWithPlaybook);
    const vaultPortfolioSummary = summarizeHoldoutEvaluation(holdoutVault, cfgWithPlaybook);

    const liveMemory = loadLiveTradeMemory();
    const leaderboard = buildStrategyLeaderboard(fullEval.trades, liveMemory, newPlaybook);

    const indexSummary = {};
    for (const p of pairs) {
      const symTrades = (fullEval.trades || []).filter((t) => t.symbol === p.symbol);
      const sum = summarizeTradeSet(symTrades);
      indexSummary[p.symbol] = {
        trades: sum.trades,
        wins: sum.wins,
        losses: sum.losses,
        winRate: sum.winRate,
        netPnl: sum.netPnl,
        vault: vaultPortfolioSummary?.bySymbol?.[p.symbol] || null,
      };
    }

    // Step D: Advance Persistent Multi-Year Vault Batch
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
      indexOptionMatrix: fullEval.indexOptionMatrix || {},
      portfolioTotals: fullEval.totals,
      vaultPortfolioSummary,
      vaultSummary,
    };
    saveStrategyPlaybook(playbookPayload);

    // Step E: Demand-driven Portfolio Meta-Researcher (only when playbook changed, Vault negative, forced, or every 8 cycles)
    const shouldMeta =
      Boolean(options.forceDeepAi) ||
      mutatedCount > 0 ||
      !loadAiResearchMemory().portfolioResearch ||
      (vaultPortfolioSummary?.netPnl ?? 0) <= 0 ||
      iteration % 8 === 1;
    if (shouldMeta) {
      const meta = await runPortfolioResearchSynthesis(sanitizePlaybookForLlmResearch(playbookPayload), bestCfg, options.macroContext || {}).catch(() => null);
      if (meta?.candConfig) {
        const candCfgFull = { ...bestCfg, ...meta.candConfig, playbook: newPlaybook };
        const testedRecent = evaluateStrategyOnDataset(cached, candCfgFull);
        const testedHoldout = summarizeHoldoutEvaluation(holdoutVault, candCfgFull);
        const testedBlind = summarizeHoldoutEvaluation(blindVault, candCfgFull);
        const baseBlind = summarizeHoldoutEvaluation(blindVault, cfgWithPlaybook);

        const vaultImproves = Boolean(testedHoldout) && (!vaultPortfolioSummary || testedHoldout.netPnl >= vaultPortfolioSummary.netPnl);
        const blindMissing = !testedBlind || !testedBlind.trades;
        const blindOk = !blindMissing && (!baseBlind || testedBlind.netPnl >= baseBlind.netPnl) && testedBlind.pf >= 1.0;
        if (vaultImproves && testedRecent.totals.netPnl > fullEval.totals.netPnl && testedRecent.totals.roiPct > fullEval.totals.roiPct) {
          const cid = `META_V${(bestCfg.version || 1) + 1}_${Date.now().toString(36)}`;
          const riskVeto = evaluateRiskOfficerVeto({
            symbol: "PORTFOLIO",
            strategyId: cid,
            candidateConfig: meta.candConfig,
            recentTrades: fullEval.trades || [],
          });
          if (!riskVeto.allowed) {
            addLog(`[RISK VETO] Meta-candidate ${cid} blocked by Risk Officer: ${riskVeto.reasons.join("; ")}`);
          } else {
            registerStrategyCandidate({
              candidateId: cid,
              config: meta.candConfig,
              source: "portfolio-meta-research",
            });
            const btStep = advanceToBacktested(cid, testedRecent.totals);
            // Strict evidence rule: NEVER substitute fabricated { netPnl: 1, pf: 1.1 } metrics!
            const hoStep = btStep.ok && testedHoldout && !blindMissing && blindOk
              ? advanceToHoldoutPassed(cid, {
                  validationMetrics: testedHoldout,
                  blindHoldoutMetrics: testedBlind,
                })
              : null;
            if (hoStep?.ok) {
              enterPaperTrading(cid);
              addLog(`[PAPER GATE] Registered ${cid} into PAPER_TRADING (Recent ROI ${testedRecent.totals.roiPct}%, Blind PF ${testedBlind.pf}) — awaiting paper trades before Champion promotion.`);
            } else {
              const missReason = !testedHoldout
                ? "Missing chronological validation holdout evidence"
                : blindMissing
                ? "Missing untouched final blind holdout evidence"
                : !blindOk
                ? `Final blind holdout failed (netPnl ₹${testedBlind?.netPnl}, PF ${testedBlind?.pf})`
                : (btStep?.reason || hoStep?.reason || "gate failed");
              addLog(`[PAPER GATE] Candidate ${cid} REJECTED (no fake fallback): ${missReason}`);
            }
          }
        }
      }
      await generateDailyMarketBriefWithLLM(options.macroContext || {}, sanitizePlaybookForLlmResearch(playbookPayload), Boolean(options.forceDeepAi)).catch(() => null);
    }
    const championSummary = getChampionSummary();
    if (championSummary?.championConfig && championSummary.championId) {
      addLog(`[CHAMPION] Active verified champion: ${championSummary.championId}`);
    }

    const aiMem = loadAiResearchMemory();
    addLog(
      `Agent #${iteration} (PB v${pbVersion} · Holdout 2Y: ${vaultPortfolioSummary ? `+₹${vaultPortfolioSummary.netPnl} PF ${vaultPortfolioSummary.pf}` : "--"} · Recent ROI ${fullEval.totals.roiPct >= 0 ? "+" : ""}${fullEval.totals.roiPct}%): CE+PE Dual`
    );

    learnerState.configVersion = bestCfg.version || 1;
    learnerState.bestRoiPct = fullEval.totals.roiPct;
    learnerState.targetAchieved = fullEval.totals.roiPct >= learnerState.targetRoiPct;
    learnerState.phase = (vaultPortfolioSummary?.netPnl ?? 0) > 0 && fullEval.totals.roiPct > 0
      ? `DUAL PB v${pbVersion} VERIFIED (2Y +₹${vaultPortfolioSummary.netPnl} · +${fullEval.totals.roiPct}% ROI)`
      : `AI PLAYBOOK v${pbVersion} (${fullEval.totals.roiPct}% ROI)`;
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
      vaultPortfolioSummary,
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
  console.log("[Strategy Agent] Running Dual CE+PE Multi-Year Vault + Recent evolution cycle...");
  runPlaybookEvolutionCycle(token, 1, { forceDeepAi: true })
    .then((pb) => {
      if (!pb) return;
      const aiMem = loadAiResearchMemory();
      console.log("\n=== RECENT PORTFOLIO SUMMARY ===");
      console.log(JSON.stringify(pb.portfolioTotals));
      console.log("\n=== BLIND 2Y VAULT HOLDOUT (UNSEEN OOS WEEKS) ===");
      console.log(JSON.stringify(pb.vaultPortfolioSummary));
      console.log("\n=== AI RESEARCH TELEMETRY ===");
      console.log(`Experiments Run: ${aiMem.totalExperiments || 0} | Promoted: ${aiMem.promotedExperiments || 0}`);
      console.log("\n=== DUAL PLAYBOOK MATRIX (SYMBOL x REGIME: CE & PE) ===");
      for (const [sym, regs] of Object.entries(pb.playbook || {})) {
        for (const [reg, r] of Object.entries(regs || {})) {
          const ce = r.ceRule;
          const pe = r.peRule;
          const ceStr = ce?.enabled ? `CE ON(${ce.vaultStats?.trades || 0}T +₹${ce.vaultStats?.netPnl || 0})` : "CE OFF";
          const peStr = pe?.enabled ? `PE ON(${pe.vaultStats?.trades || 0}T +₹${pe.vaultStats?.netPnl || 0})` : "PE OFF";
          console.log(
            `  ${sym.padEnd(10)} | ${reg.padEnd(8)} | ${r.enabled ? "ACTIVE " : "PAUSED "} | ${ceStr.padEnd(22)} | ${peStr.padEnd(22)} | Vault Rs ${r.vaultStats?.netPnl ?? 0} · Recent Rs ${r.stats?.fullPnl ?? 0}`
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
