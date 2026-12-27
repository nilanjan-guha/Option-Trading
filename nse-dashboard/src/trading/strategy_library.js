import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const STRATEGY_PLAYBOOK_FILE = path.join(__dirname, "..", "..", "data", "strategy_playbook.json");
export const AI_CUSTOM_STRATEGIES_FILE = path.join(__dirname, "..", "..", "data", "ai_custom_strategies.json");

export const ALL_STRATEGY_SETUPS = [
  "15m ORB Break",
  "Pre-Move Coil",
  "SFP Sweep",
  "Judas Swing",
  "Trend Pullback",
  "OTE Retrace",
  "FVG / IFVG",
  "BOS Break",
  "Range Mean Reversion",
  "EMA VWAP Momentum",
];

export const REGIMES = ["TRENDING", "RANGE", "EXPIRY"];

export const STRATEGY_ARCHETYPES = [
  {
    id: "TREND_SFP_RUNNER",
    label: "SFP + Judas Trend Runner",
    allowedSetups: ["SFP Sweep", "Judas Swing", "BOS Break"],
    minScore: 8,
    slAtrMult: 1.5,
    beTriggerR: 1.25,
    beLockR: 0.25,
    trailStepR: 1.9,
    trailAtrMult: 0.5,
    rrTarget: 3.5,
    maxHoldBars: 36,
    strikeMode: "DYNAMIC_ATM_OTM",
    useKillzones: true,
    useHtfConfluence: true,
  },
  {
    id: "TREND_MOMENTUM_DRIVE",
    label: "EMA VWAP Momentum Drive",
    allowedSetups: ["EMA VWAP Momentum", "Trend Pullback", "BOS Break"],
    minScore: 7,
    slAtrMult: 1.4,
    beTriggerR: 1.2,
    beLockR: 0.25,
    trailStepR: 1.8,
    trailAtrMult: 0.45,
    rrTarget: 3.2,
    maxHoldBars: 30,
    strikeMode: "ATM",
    useKillzones: true,
    useHtfConfluence: true,
  },
  {
    id: "TREND_SMC_SNIPER",
    label: "All-Setup Institutional Sniper",
    allowedSetups: ["SFP Sweep", "Judas Swing", "Trend Pullback", "OTE Retrace", "FVG / IFVG", "EMA VWAP Momentum"],
    minScore: 8,
    slAtrMult: 1.5,
    beTriggerR: 1.2,
    beLockR: 0.2,
    trailStepR: 1.8,
    trailAtrMult: 0.5,
    rrTarget: 3.0,
    maxHoldBars: 28,
    strikeMode: "DYNAMIC_ATM_OTM",
    useKillzones: true,
    useHtfConfluence: true,
  },
  {
    id: "RANGE_MEAN_REVERT",
    label: "Range VWAP Mean-Reversion Scalp",
    allowedSetups: ["Range Mean Reversion", "SFP Sweep"],
    minScore: 6,
    slAtrMult: 1.25,
    beTriggerR: 1.0,
    beLockR: 0.2,
    trailStepR: 1.5,
    trailAtrMult: 0.4,
    rrTarget: 2.0,
    maxHoldBars: 14,
    strikeMode: "OTM1",
    useKillzones: true,
    useHtfConfluence: false,
  },
  {
    id: "RANGE_SR_FADE",
    label: "Range Extreme Rejection Scalp",
    allowedSetups: ["Range Mean Reversion", "Judas Swing", "FVG / IFVG"],
    minScore: 7,
    slAtrMult: 1.2,
    beTriggerR: 1.0,
    beLockR: 0.25,
    trailStepR: 1.45,
    trailAtrMult: 0.35,
    rrTarget: 1.8,
    maxHoldBars: 12,
    strikeMode: "DYNAMIC_ATM_OTM",
    useKillzones: false,
    useHtfConfluence: false,
  },
  {
    id: "EXPIRY_GAMMA_SCALP",
    label: "Expiry Quick Gamma Scalp",
    allowedSetups: ["SFP Sweep", "Range Mean Reversion", "EMA VWAP Momentum"],
    minScore: 8,
    slAtrMult: 1.2,
    beTriggerR: 1.0,
    beLockR: 0.25,
    trailStepR: 1.4,
    trailAtrMult: 0.35,
    rrTarget: 2.2,
    maxHoldBars: 10,
    strikeMode: "OTM1",
    useKillzones: true,
    useHtfConfluence: true,
  },
  {
    id: "PRE_MOVE_COIL_HUNTER",
    label: "Pre-Move Coil & Compression Anticipator",
    allowedSetups: ["Pre-Move Coil", "SFP Sweep", "Judas Swing"],
    minScore: 6,
    slAtrMult: 1.3,
    beTriggerR: 1.1,
    beLockR: 0.25,
    trailStepR: 1.65,
    trailAtrMult: 0.45,
    rrTarget: 2.8,
    maxHoldBars: 22,
    strikeMode: "DYNAMIC_ATM_OTM",
    useKillzones: true,
    useHtfConfluence: true,
    minOptBuyerPct: 54,
    requireOptAboveVwap: true,
    requireVwapSide: true,
  },
  {
    id: "ORB15_BREAK_RETEST",
    label: "15m ORB Break & Pullback (EMA8 + Opt Flow)",
    allowedSetups: ["15m ORB Break", "Trend Pullback"],
    minScore: 6,
    avoidOpenMins: 15,
    slAtrMult: 1.35,
    beTriggerR: 1.1,
    beLockR: 0.25,
    trailStepR: 1.75,
    trailAtrMult: 0.45,
    rrTarget: 3.0,
    maxHoldBars: 24,
    strikeMode: "DYNAMIC_ATM_OTM",
    useKillzones: true,
    useHtfConfluence: true,
    minOptBuyerPct: 52,
    minOptVolRatio: 1.0,
    requireOptAboveVwap: true,
    requireVwapSide: true,
  },
  {
    id: "ORB15_MID_AFT_CE_PULL",
    label: "15m ORB Mid/Aft CE Pullback (EMA8+VWAP)",
    allowedSetups: ["15m ORB Break", "Trend Pullback", "Pre-Move Coil"],
    allowedDirections: "BULLISH",
    sessionFilter: "MID_AND_AFT",
    minScore: 6,
    slAtrMult: 1.35,
    beTriggerR: 1.15,
    beLockR: 0.25,
    trailStepR: 1.7,
    trailAtrMult: 0.45,
    rrTarget: 2.6,
    maxHoldBars: 22,
    strikeMode: "DYNAMIC_ATM_OTM",
    useKillzones: false,
    useHtfConfluence: true,
    minOptBuyerPct: 50,
    requireOptAboveVwap: true,
    preferOptPullback: true,
    requireOptEma8: true,
  },
  {
    id: "ORB15_MID_AFT_PE_REV",
    label: "15m ORB Mid/Aft PE Early Reversal",
    allowedSetups: ["15m ORB Break", "SFP Sweep", "BOS Break"],
    allowedDirections: "BEARISH",
    sessionFilter: "MID_AND_AFT",
    minScore: 6,
    slAtrMult: 1.35,
    beTriggerR: 1.15,
    beLockR: 0.25,
    trailStepR: 1.85,
    trailAtrMult: 0.45,
    rrTarget: 3.0,
    maxHoldBars: 22,
    strikeMode: "OTM1",
    useKillzones: false,
    useHtfConfluence: true,
    minOptBuyerPct: 48,
    requireOptAboveVwap: false,
    preferOptPullback: false,
    requireOptEma8: false,
  },
  {
    id: "CE_BOS_EMA_MIDAFT_ATM",
    label: "CE Mid/Aft BOS+EMA Pullback (ATM)",
    allowedSetups: ["BOS Break", "EMA VWAP Momentum"],
    allowedDirections: "BULLISH",
    sessionFilter: "MID_AND_AFT",
    minScore: 6,
    slAtrMult: 1.6,
    beTriggerR: 1.0,
    beLockR: 0.2,
    trailStepR: 1.6,
    trailAtrMult: 0.45,
    rrTarget: 2.5,
    maxHoldBars: 24,
    strikeMode: "ATM",
    useKillzones: true,
    useHtfConfluence: true,
    requireVwapSide: true,
    requireEmaAlignment: true,
    requireHtfTrendAlign: true,
    minOptBuyerPct: 58,
    preferOptPullback: true,
    requireOptEma8: true,
  },
  {
    id: "CE_BOS_PULL_ALL_ATM",
    label: "CE BOS+PreMove Pullback Tight (ATM)",
    allowedSetups: ["BOS Break", "Pre-Move Coil"],
    allowedDirections: "BULLISH",
    sessionFilter: "ALL",
    minScore: 6,
    slAtrMult: 1.3,
    beTriggerR: 0.85,
    beLockR: 0.2,
    trailStepR: 1.4,
    trailAtrMult: 0.4,
    rrTarget: 2.2,
    maxHoldBars: 22,
    strikeMode: "ATM",
    useKillzones: true,
    useHtfConfluence: true,
    requireVwapSide: true,
    requireEmaAlignment: true,
    requireHtfTrendAlign: true,
    minOptBuyerPct: 54,
    preferOptPullback: true,
    requireOptEma8: true,
  },
  {
    id: "CE_EMA_BOS_ALL_OTM1",
    label: "CE EMA+BOS Pullback Scalp (OTM1)",
    allowedSetups: ["EMA VWAP Momentum", "BOS Break"],
    allowedDirections: "BULLISH",
    sessionFilter: "ALL",
    minScore: 6,
    slAtrMult: 1.3,
    beTriggerR: 0.85,
    beLockR: 0.2,
    trailStepR: 1.4,
    trailAtrMult: 0.4,
    rrTarget: 2.2,
    maxHoldBars: 22,
    strikeMode: "OTM1",
    useKillzones: true,
    useHtfConfluence: true,
    requireVwapSide: true,
    requireEmaAlignment: true,
    requireHtfTrendAlign: true,
    minOptBuyerPct: 54,
    preferOptPullback: true,
    requireOptEma8: true,
  },
  {
    id: "PE_BOS_MOMENTUM_ATM",
    label: "PE BOS Momentum Runner (ATM)",
    allowedSetups: ["BOS Break", "Pre-Move Coil"],
    allowedDirections: "BEARISH",
    sessionFilter: "ALL",
    minScore: 6,
    slAtrMult: 1.5,
    beTriggerR: 1.15,
    beLockR: 0.25,
    trailStepR: 1.9,
    trailAtrMult: 0.5,
    rrTarget: 3.2,
    maxHoldBars: 30,
    strikeMode: "ATM",
    useKillzones: true,
    useHtfConfluence: true,
    requireVwapSide: true,
    requireEmaAlignment: true,
    requireHtfTrendAlign: true,
    minOptBuyerPct: 52,
    preferOptPullback: false,
    requireOptEma8: true,
  },
  {
    id: "PE_CORE4_TREND_OTM1",
    label: "PE 4-Setup Breakdown Drive (OTM1)",
    allowedSetups: ["EMA VWAP Momentum", "BOS Break", "15m ORB Break", "Pre-Move Coil"],
    allowedDirections: "BEARISH",
    sessionFilter: "ALL",
    minScore: 6,
    slAtrMult: 1.5,
    beTriggerR: 1.15,
    beLockR: 0.25,
    trailStepR: 1.9,
    trailAtrMult: 0.5,
    rrTarget: 3.2,
    maxHoldBars: 28,
    strikeMode: "OTM1",
    useKillzones: true,
    useHtfConfluence: true,
    requireVwapSide: true,
    requireEmaAlignment: true,
    requireHtfTrendAlign: true,
    minOptBuyerPct: 52,
    preferOptPullback: false,
    requireOptEma8: true,
  },
  {
    id: "BOS_FP_CE_VOL1_OTM1",
    label: "CE BOS Footprint Vol>=1.0 (OTM1)",
    allowedSetups: ["BOS Break"],
    allowedDirections: "BULLISH",
    sessionFilter: "ALL",
    minScore: 6,
    slAtrMult: 1.3,
    beTriggerR: 0.85,
    beLockR: 0.2,
    trailStepR: 1.4,
    trailAtrMult: 0.4,
    rrTarget: 2.2,
    maxHoldBars: 22,
    strikeMode: "OTM1",
    useKillzones: true,
    useHtfConfluence: true,
    requireVwapSide: true,
    requireEmaAlignment: true,
    requireHtfTrendAlign: true,
    minOptBuyerPct: 54,
    minOptVolRatio: 1.0,
    preferOptPullback: true,
    requireOptEma8: true,
  },
  {
    id: "BOS_FP_PE_VOL1_ATM",
    label: "PE BOS Footprint Vol>=1.0 (ATM)",
    allowedSetups: ["BOS Break"],
    allowedDirections: "BEARISH",
    sessionFilter: "ALL",
    minScore: 6,
    slAtrMult: 1.5,
    beTriggerR: 1.15,
    beLockR: 0.25,
    trailStepR: 1.9,
    trailAtrMult: 0.5,
    rrTarget: 3.2,
    maxHoldBars: 30,
    strikeMode: "ATM",
    useKillzones: true,
    useHtfConfluence: true,
    requireVwapSide: true,
    requireEmaAlignment: true,
    requireHtfTrendAlign: true,
    minOptBuyerPct: 52,
    minOptVolRatio: 1.0,
    preferOptPullback: false,
    requireOptEma8: true,
  },
  {
    id: "SFP_ABSORB_INSTITUTIONAL",
    label: "Institutional SFP Sweep Absorption (Vol>=1.5, Buy>=62%)",
    allowedSetups: ["SFP Sweep", "Judas Swing"],
    allowedDirections: "BOTH",
    sessionFilter: "ALL",
    minScore: 6,
    slAtrMult: 1.4,
    beTriggerR: 1.0,
    beLockR: 0.25,
    trailStepR: 1.65,
    trailAtrMult: 0.45,
    rrTarget: 2.8,
    maxHoldBars: 26,
    strikeMode: "DYNAMIC_ATM_OTM",
    useKillzones: true,
    useHtfConfluence: true,
    requireVwapSide: true,
    requireEmaAlignment: true,
    requireHtfTrendAlign: true,
    minOptBuyerPct: 62,
    minOptVolRatio: 1.5,
    requireOptAboveVwap: true,
    requireOptEma8: true,
  },
  {
    id: "OPTLEAD_CE_INST_ATM",
    label: "CE Option-First Smart-Money Lead (Vol>=1.5, Buy>=64%, ATM)",
    allowedSetups: ["BOS Break", "SFP Sweep", "Judas Swing", "15m ORB Break", "EMA VWAP Momentum", "Trend Pullback", "Range Mean Reversion"],
    allowedDirections: "BULLISH",
    sessionFilter: "ALL",
    skipHour13: true,
    minScore: 6,
    slAtrMult: 1.5,
    maxStopPct: 0.15,
    maxRiskPerTradeRs: 3000,
    maxDailyLossRs: 4500,
    maxConsecLosses: 2,
    beTriggerR: 1.15,
    beLockR: 0.25,
    trailStepR: 1.8,
    trailAtrMult: 0.45,
    rrTarget: 3.0,
    maxHoldBars: 26,
    strikeMode: "ATM",
    useKillzones: true,
    useHtfConfluence: true,
    requireVwapSide: true,
    requireEmaAlignment: true,
    requireHtfTrendAlign: true,
    minOptBuyerPct: 64,
    minOptVolRatio: 1.5,
    requireOptAboveVwap: true,
    requireOptAboveEma20: true,
    requireOptOrbBreak: true,
    requireOptEma8: true,
  },
  {
    id: "OPTLEAD_PE_INST_ATM",
    label: "PE Option-First Smart-Money Lead (Vol>=1.3, Buy>=58%, ATM)",
    allowedSetups: ["BOS Break", "SFP Sweep", "Judas Swing", "15m ORB Break", "EMA VWAP Momentum", "Trend Pullback", "Range Mean Reversion"],
    allowedDirections: "BEARISH",
    sessionFilter: "ALL",
    skipHour13: true,
    minScore: 6,
    slAtrMult: 1.5,
    maxStopPct: 0.15,
    maxRiskPerTradeRs: 3000,
    maxDailyLossRs: 4500,
    maxConsecLosses: 2,
    beTriggerR: 1.15,
    beLockR: 0.25,
    trailStepR: 1.8,
    trailAtrMult: 0.45,
    rrTarget: 3.0,
    maxHoldBars: 26,
    strikeMode: "ATM",
    useKillzones: true,
    useHtfConfluence: true,
    requireVwapSide: true,
    requireEmaAlignment: true,
    requireHtfTrendAlign: true,
    minOptBuyerPct: 58,
    minOptVolRatio: 1.3,
    requireOptAboveVwap: true,
    requireOptAboveEma20: true,
    requireOptOrbBreak: true,
    requireOptEma8: true,
  },
];

let _playbookCache = { ts: 0, mtimeMs: 0, data: null };

export function loadStrategyPlaybook() {
  try {
    if (fs.existsSync(STRATEGY_PLAYBOOK_FILE)) {
      const stat = fs.statSync(STRATEGY_PLAYBOOK_FILE);
      if (_playbookCache.data && _playbookCache.mtimeMs === stat.mtimeMs) {
        return _playbookCache.data;
      }
      const parsed = JSON.parse(fs.readFileSync(STRATEGY_PLAYBOOK_FILE, "utf8"));
      _playbookCache = { ts: Date.now(), mtimeMs: stat.mtimeMs, data: parsed };
      return parsed;
    }
  } catch {
    // ignore corrupt playbook file
  }
  return { version: 0, updatedAt: null, playbook: {}, leaderboard: [], diagnoses: {} };
}

export function saveStrategyPlaybook(pb) {
  try {
    fs.writeFileSync(STRATEGY_PLAYBOOK_FILE, JSON.stringify(pb, null, 2), "utf8");
    const stat = fs.statSync(STRATEGY_PLAYBOOK_FILE);
    _playbookCache = { ts: Date.now(), mtimeMs: stat.mtimeMs, data: pb };
  } catch {
    // ignore write error
  }
}

export function getPlaybookRule(playbookData, symbol, regime) {
  return playbookData?.playbook?.[symbol]?.[regime] || null;
}

export function resolveRuleForDirection(pbRule, dir) {
  if (!pbRule) return null;
  if (dir === "BULLISH" && pbRule.ceRule) return pbRule.ceRule;
  if (dir === "BEARISH" && pbRule.peRule) return pbRule.peRule;
  return pbRule;
}

/**
 * Diagnose why a specific (Symbol, Regime) bucket underperformed in backtesting.
 */
export function diagnoseBucketTrades(trades = []) {
  if (!trades.length) {
    return {
      trades: 0,
      netPnl: 0,
      dominantIssue: "NO_SIGNALS",
      summary: "No trades generated under current filters.",
    };
  }
  const losses = trades.filter((t) => t.pnl < 0);
  const netPnl = Number(trades.reduce((s, t) => s + Number(t.pnl || 0), 0).toFixed(2));
  const winRate = Number((((trades.length - losses.length) / trades.length) * 100).toFixed(1));
  const earlySlCount = losses.filter((t) => (t.barsHeld || 0) <= 2 && String(t.result || "").startsWith("SL")).length;
  const sidewaysCount = losses.filter((t) => String(t.result || "").includes("SIDEWAYS")).length;
  const avgEntry = trades.reduce((s, t) => s + Number(t.entry || 0), 0) / trades.length;

  let dominantIssue = "HEALTHY";
  let summary = `Profitable edge (${winRate}% win, ₹${netPnl}).`;
  if (netPnl < 0) {
    if (earlySlCount >= Math.max(2, losses.length * 0.45)) {
      dominantIssue = "EARLY_SL_WHIPSAW";
      summary = `${earlySlCount}/${losses.length} losses hit SL within 2 bars — switch to tighter S/R fade or higher minScore.`;
    } else if (sidewaysCount >= Math.max(2, losses.length * 0.4)) {
      dominantIssue = "CHOP_DECAY";
      summary = `${sidewaysCount}/${losses.length} losses bled sideways — lower RR target (1.8–2.2R) + shorten max hold bars.`;
    } else if (avgEntry > 600 && trades[0]?.symbol === "BANKNIFTY") {
      dominantIssue = "DEEP_PREMIUM_RISK";
      summary = `High option premium (avg ₹${avgEntry.toFixed(0)}) inflated loss size — favor OTM1/OTM2 or Range Scalp.`;
    } else {
      dominantIssue = "NEGATIVE_EXPECTANCY";
      summary = `Low win rate (${winRate}%) — test alternative archetype or auto-pause regime.`;
    }
  }

  return {
    trades: trades.length,
    wins: trades.length - losses.length,
    losses: losses.length,
    winRate,
    netPnl,
    earlySlCount,
    sidewaysCount,
    dominantIssue,
    summary,
  };
}

/**
 * Rank (Symbol, Regime, Setup) strategies by repeatability (Profit Factor, Win%, Day Consistency, NetR).
 * Incorporates closed live trades at 2x weight.
 */
export function buildStrategyLeaderboard(backtestTrades = [], liveTrades = [], playbookMap = {}) {
  const buckets = {};
  const addTrade = (t, weight = 1) => {
    const sym = t.symbol;
    const regime = t.regime || "RANGE";
    const setup = t.setup || "SFP Sweep";
    const k = `${sym}|${regime}|${setup}`;
    if (!buckets[k]) {
      buckets[k] = {
        symbol: sym,
        regime,
        setup,
        trades: 0,
        wins: 0,
        grossProfit: 0,
        grossLoss: 0,
        netPnl: 0,
        netR: 0,
        wTrades: 0,
        wWins: 0,
        wGrossProfit: 0,
        wGrossLoss: 0,
        wNetR: 0,
        wNetPnl: 0,
        dayMap: {},
      };
    }
    const b = buckets[k];
    const pnl = Number(t.pnl || 0);
    const outR = Number(t.outcomeR || 0);
    const day = String(t.ts || t.entryTime || "2026-01-01").slice(0, 10);

    // Unweighted honest counts/PnL for reporting
    b.trades += 1;
    if (pnl >= 0) {
      b.wins += 1;
      b.grossProfit += pnl;
    } else {
      b.grossLoss += pnl;
    }
    b.netPnl += pnl;
    b.netR += outR;
    b.dayMap[day] = (b.dayMap[day] || 0) + pnl;

    // Separate weighted accumulators strictly for leaderboard ranking priority
    b.wTrades += weight;
    if (pnl >= 0) {
      b.wWins += weight;
      b.wGrossProfit += pnl * weight;
    } else {
      b.wGrossLoss += pnl * weight;
    }
    b.wNetPnl += pnl * weight;
    b.wNetR += outR * weight;
  };

  for (const t of backtestTrades) addTrade(t, 1);
  for (const lt of liveTrades) addTrade(lt, 2);

  const ranked = Object.values(buckets).map((b) => {
    const winRate = b.trades > 0 ? Number(((b.wins / b.trades) * 100).toFixed(1)) : 0;
    const profitFactor =
      b.grossLoss < 0
        ? Number((b.grossProfit / Math.abs(b.grossLoss)).toFixed(2))
        : b.grossProfit > 0
          ? 5.0
          : 0;
    const days = Object.values(b.dayMap);
    const profDays = days.filter((v) => v > 0).length;
    const profitableDaysPct = days.length ? Number(((profDays / days.length) * 100).toFixed(0)) : 0;
    const netPnl = Number(b.netPnl.toFixed(2));
    const netR = Number(b.netR.toFixed(1));

    const rule = playbookMap?.[b.symbol]?.[b.regime];
    const enabled = rule ? rule.enabled !== false : netPnl > 0;

    let grade = "BLOCKED";
    if (enabled && netPnl > 0) {
      if (profitFactor >= 1.35 && profitableDaysPct >= 50 && b.trades >= 10) grade = "A+";
      else if (profitFactor >= 1.15 && b.trades >= 5) grade = "A";
      else if (b.trades >= 3) grade = "B";
      else grade = "C";
    }

    const wWinRate = b.wTrades > 0 ? (b.wWins / b.wTrades) * 100 : 0;
    const wPf = b.wGrossLoss < 0 ? b.wGrossProfit / Math.abs(b.wGrossLoss) : b.wGrossProfit > 0 ? 5.0 : 0;
    // Shrink PF & WR toward neutral on small sample sizes so 1-trade flukes never outrank 100-trade edges
    const sampleConf = Math.min(1, b.wTrades / 12);
    const rankScore = Number(
      (
        (enabled && b.wNetPnl > 0 ? 55 * sampleConf : -60) +
        (Math.min(wPf, 4) - 1) * 25 * sampleConf +
        (wWinRate - 45) * 0.7 * sampleConf +
        profitableDaysPct * 0.25 * sampleConf +
        Math.max(-20, Math.min(35, b.wNetR * 1.8)) +
        Math.min(b.wTrades, 60) * 0.45
      ).toFixed(1)
    );

    return {
      symbol: b.symbol,
      regime: b.regime,
      setup: b.setup,
      strikeMode: rule?.strikeMode || "DYNAMIC_ATM_OTM",
      enabled,
      grade,
      trades: b.trades,
      wins: b.wins,
      winRate,
      profitFactor,
      profitableDaysPct,
      netR,
      netPnl,
      rankScore,
    };
  });

  ranked.sort((a, b) => b.rankScore - a.rankScore || b.netPnl - a.netPnl);
  return ranked.map((item, idx) => ({ rank: idx + 1, ...item }));
}

const VALID_STRIKE_MODES = new Set(["DYNAMIC_ATM_OTM", "ITM1", "ATM", "OTM1", "OTM2", "OTM3"]);
const VALID_DIRS = new Set(["BOTH", "BULLISH", "BEARISH"]);
const VALID_SESSIONS = new Set(["ALL", "MORNING_ONLY", "MID_AND_AFT", "AFTERNOON_ONLY"]);

/**
 * Clamp and validate any LLM-proposed strategy / rule gene object so it executes safely
 * across both historical backtests and live signals.
 */
export function sanitizeStrategyGenes(raw = {}, fallback = {}) {
  const clampNum = (v, min, max, def) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Number(Math.max(min, Math.min(max, n)).toFixed(2));
  };

  const rawSetups = Array.isArray(raw.allowedSetups)
    ? raw.allowedSetups.filter((s) => ALL_STRATEGY_SETUPS.includes(s))
    : [];
  const allowedSetups = rawSetups.length
    ? rawSetups
    : Array.isArray(fallback.allowedSetups) && fallback.allowedSetups.length
      ? fallback.allowedSetups
      : ALL_STRATEGY_SETUPS;

  const idClean = String(raw.id || fallback.id || `AI_STRAT_${Date.now().toString(36).toUpperCase()}`)
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "_")
    .slice(0, 40);

  const strikeMode = VALID_STRIKE_MODES.has(String(raw.strikeMode || "").toUpperCase())
    ? String(raw.strikeMode).toUpperCase()
    : VALID_STRIKE_MODES.has(fallback.strikeMode)
      ? fallback.strikeMode
      : "DYNAMIC_ATM_OTM";

  const allowedDirections = VALID_DIRS.has(String(raw.allowedDirections || "").toUpperCase())
    ? String(raw.allowedDirections).toUpperCase()
    : fallback.allowedDirections || "BOTH";

  const sessionFilter = VALID_SESSIONS.has(String(raw.sessionFilter || "").toUpperCase())
    ? String(raw.sessionFilter).toUpperCase()
    : fallback.sessionFilter || "ALL";

  const slAtrMult = clampNum(raw.slAtrMult, 1.0, 2.2, fallback.slAtrMult ?? 1.5);
  const beTriggerR = clampNum(raw.beTriggerR, 0.9, 1.6, fallback.beTriggerR ?? 1.25);
  const trailStepR = clampNum(raw.trailStepR, Number((beTriggerR + 0.35).toFixed(2)), 2.8, fallback.trailStepR ?? 1.9);

  return {
    id: idClean,
    label: String(raw.label || fallback.label || idClean).slice(0, 64),
    origin: raw.origin || fallback.origin || "AI_LLM",
    aiModel: raw.aiModel || fallback.aiModel || null,
    hypothesis: String(raw.hypothesis || raw.reason || fallback.hypothesis || "").slice(0, 260),
    allowedSetups,
    allowedDirections,
    sessionFilter,
    avoidOpenMins: Math.round(clampNum(raw.avoidOpenMins, 0, 30, fallback.avoidOpenMins ?? 0)),
    minScore: Math.round(clampNum(raw.minScore, 4, 12, fallback.minScore ?? 7)),
    bodyMinRatio: clampNum(raw.bodyMinRatio, 0.25, 0.72, fallback.bodyMinRatio ?? 0.45),
    wickMinRatio: clampNum(raw.wickMinRatio, 0.15, 0.55, fallback.wickMinRatio ?? 0.3),
    volMult: clampNum(raw.volMult, 0.85, 2.0, fallback.volMult ?? 1.15),
    stretchAtrMult: clampNum(raw.stretchAtrMult, 0.9, 2.6, fallback.stretchAtrMult ?? 1.5),
    slAtrMult,
    beTriggerR,
    beLockR: clampNum(raw.beLockR, 0.15, 0.5, fallback.beLockR ?? 0.25),
    trailStepR,
    trailAtrMult: clampNum(raw.trailAtrMult, 0.25, 1.0, fallback.trailAtrMult ?? 0.5),
    rrTarget: clampNum(raw.rrTarget, 1.8, 4.5, fallback.rrTarget ?? 3.0),
    maxHoldBars: Math.round(clampNum(raw.maxHoldBars, 6, 48, fallback.maxHoldBars ?? 24)),
    cooldownBars: Math.round(clampNum(raw.cooldownBars, 3, 18, fallback.cooldownBars ?? 8)),
    maxTradesPerDay: Math.round(clampNum(raw.maxTradesPerDay, 1, 5, fallback.maxTradesPerDay ?? 5)),
    strikeMode,
    useKillzones: typeof raw.useKillzones === "boolean" ? raw.useKillzones : (fallback.useKillzones ?? true),
    useHtfConfluence: typeof raw.useHtfConfluence === "boolean" ? raw.useHtfConfluence : (fallback.useHtfConfluence ?? true),
    requireVwapSide: typeof raw.requireVwapSide === "boolean" ? raw.requireVwapSide : (fallback.requireVwapSide ?? false),
    requireEmaAlignment: typeof raw.requireEmaAlignment === "boolean" ? raw.requireEmaAlignment : (fallback.requireEmaAlignment ?? false),
    requireHtfTrendAlign: typeof raw.requireHtfTrendAlign === "boolean" ? raw.requireHtfTrendAlign : (fallback.requireHtfTrendAlign ?? false),
    minOptBuyerPct: Math.round(clampNum(raw.minOptBuyerPct, 0, 70, fallback.minOptBuyerPct ?? 0)),
    minOptVolRatio: clampNum(raw.minOptVolRatio, 0, 1.8, fallback.minOptVolRatio ?? 0),
    requireOptAboveVwap: typeof raw.requireOptAboveVwap === "boolean" ? raw.requireOptAboveVwap : (fallback.requireOptAboveVwap ?? false),
    requireOptAboveEma20: typeof raw.requireOptAboveEma20 === "boolean" ? raw.requireOptAboveEma20 : (fallback.requireOptAboveEma20 ?? false),
    requireOptOrbBreak: typeof raw.requireOptOrbBreak === "boolean" ? raw.requireOptOrbBreak : (fallback.requireOptOrbBreak ?? false),
    requireOptGreenBar: typeof raw.requireOptGreenBar === "boolean" ? raw.requireOptGreenBar : (fallback.requireOptGreenBar ?? false),
    preferOptPullback: typeof raw.preferOptPullback === "boolean" ? raw.preferOptPullback : (fallback.preferOptPullback ?? false),
    requireOptEma8: typeof raw.requireOptEma8 === "boolean" ? raw.requireOptEma8 : (fallback.requireOptEma8 ?? false),
    skipHour13: typeof raw.skipHour13 === "boolean" ? raw.skipHour13 : (fallback.skipHour13 ?? false),
    maxStopPct: clampNum(raw.maxStopPct, 0.06, 0.35, fallback.maxStopPct ?? 0.15),
    maxRiskPerTradeRs: Math.round(clampNum(raw.maxRiskPerTradeRs, 1000, 15000, fallback.maxRiskPerTradeRs ?? 3000)),
    maxDailyLossRs: Math.round(clampNum(raw.maxDailyLossRs, 1500, 25000, fallback.maxDailyLossRs ?? 4500)),
    maxConsecLosses: Math.round(clampNum(raw.maxConsecLosses, 1, 5, fallback.maxConsecLosses ?? 2)),
    useTier2Breakouts: typeof raw.useTier2Breakouts === "boolean" ? raw.useTier2Breakouts : (fallback.useTier2Breakouts ?? true),
  };
}

export function loadCustomArchetypes() {
  try {
    if (fs.existsSync(AI_CUSTOM_STRATEGIES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AI_CUSTOM_STRATEGIES_FILE, "utf8"));
      if (Array.isArray(parsed)) return parsed;
      if (Array.isArray(parsed?.strategies)) return parsed.strategies;
    }
  } catch {
    // ignore
  }
  return [];
}

export function saveCustomArchetypes(list = []) {
  try {
    const aiOrigins = new Set(["AI_INVENTED", "AI_RESEARCH", "AI_WEB_IDEA"]);
    const aiItems = list.filter((s) => aiOrigins.has(s?.origin)).slice(0, 16);
    const otherItems = list.filter((s) => !aiOrigins.has(s?.origin)).slice(0, 16);
    const merged = [...aiItems, ...otherItems].slice(0, 32);
    fs.writeFileSync(
      AI_CUSTOM_STRATEGIES_FILE,
      JSON.stringify({ updatedAt: new Date().toISOString(), strategies: merged }, null, 2),
      "utf8"
    );
  } catch {
    // ignore
  }
}

export function upsertCustomArchetype(rawArch, backtestStats = null) {
  const clean = sanitizeStrategyGenes(rawArch);
  const entry = {
    ...clean,
    origin: rawArch.origin || "AI_INVENTED",
    aiModel: rawArch.aiModel || null,
    promotedAt: new Date().toISOString(),
    stats: backtestStats || rawArch.stats || null,
  };
  const existing = loadCustomArchetypes().filter((s) => s.id !== entry.id);
  const updated = [entry, ...existing].slice(0, 32);
  saveCustomArchetypes(updated);
  return entry;
}

export function pruneInvalidCustomArchetypes() {
  const list = loadCustomArchetypes();
  const valid = list.filter((s) => {
    const idStr = String(s?.id || "");
    if (idStr.startsWith("MICRO_") || idStr.startsWith("FORENSIC_") || s?.origin === "FORENSIC_AUTO") return false;
    const st = s?.stats;
    if (!st) return false;
    // Prune any rule without multi-year Stratified Vault stability proof (>=12 trades across folds)
    const vt = Number(st.vaultTrades || 0);
    const vp = Number(st.vaultPnl || 0);
    const vpf = Number(st.vaultPf || 0);
    return vt >= 12 && vp > 0 && vpf >= 1.15;
  });
  if (valid.length !== list.length) {
    saveCustomArchetypes(valid);
  }
  return list.length - valid.length;
}

export function getAllStrategyArchetypes() {
  const custom = loadCustomArchetypes();
  const seen = new Set();
  const out = [];
  for (const a of [...STRATEGY_ARCHETYPES, ...custom]) {
    if (!a?.id || seen.has(a.id)) continue;
    seen.add(a.id);
    out.push(a);
  }
  return out;
}
