/**
 * Complete Strategy Registry & Repeat-Loss Monitoring Engine
 * (src/workforce/strategy_registry.js)
 *
 * Tracks ALL strategies (every archetype in `STRATEGY_ARCHETYPES`, active playbook slots,
 * custom AI strategies, and champion lifecycle candidates — never only the latest candidate).
 * Enforces anti-overfitting discipline: NEVER modifies or queues parameter changes after a single loss.
 */

import path from "path";
import { loadChampionLifecycleState } from "../agent_platform/data_store/champion_manager.js";
import { DASHBOARD_ROOT } from "../agent_platform/repository/project_indexer.js";
import { readJsonSafe } from "../automation_agents/redactor.js";
import { AI_CUSTOM_STRATEGIES_FILE, STRATEGY_ARCHETYPES, STRATEGY_PLAYBOOK_FILE } from "../trading/strategy_library.js";
import { listLossInvestigations } from "./trade_loss_investigator.js";

const LIVE_TRADE_MEMORY_FILE = path.join(DASHBOARD_ROOT, "data", "live_trade_memory.json");

export function getFullStrategyRegistrySnapshot() {
  const playbook = readJsonSafe(STRATEGY_PLAYBOOK_FILE, {});
  const custom = readJsonSafe(AI_CUSTOM_STRATEGIES_FILE, { strategies: [] });
  const lifecycle = loadChampionLifecycleState();
  const losses = listLossInvestigations(100);
  const tradeMem = readJsonSafe(LIVE_TRADE_MEMORY_FILE, { trades: [] });
  const allTrades = Array.isArray(tradeMem?.trades) ? tradeMem.trades : (Array.isArray(tradeMem) ? tradeMem : []);

  const candidatesList = Object.values(lifecycle?.candidates || {});
  const strategies = [];

  // 1. All core library archetypes
  for (const arch of STRATEGY_ARCHETYPES) {
    const matchedLosses = losses.filter((l) =>
      l.strategyId === arch.id || arch.allowedSetups.some((s) => String(l.strategyId || "").includes(s))
    );
    const matchingTrades = allTrades.filter((t) => arch.allowedSetups.includes(t.setup || t.strategyId));
    const wins = matchingTrades.filter((t) => Number(t.netLotPnl ?? t.lotPnl ?? 0) > 0).length;
    const lossesCount = matchingTrades.filter((t) => Number(t.netLotPnl ?? t.lotPnl ?? 0) < 0).length;
    const netPnl = matchingTrades.reduce((s, t) => s + Number(t.netLotPnl ?? t.lotPnl ?? 0), 0);
    const grossWin = matchingTrades.reduce((s, t) => s + Math.max(0, Number(t.netLotPnl ?? t.lotPnl ?? 0)), 0);
    const grossLoss = matchingTrades.reduce((s, t) => s + Math.abs(Math.min(0, Number(t.netLotPnl ?? t.lotPnl ?? 0))), 0);
    const pf = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : (grossWin > 0 ? 9.99 : null);
    const relatedCands = candidatesList.filter((c) => c.config?.archetypeId === arch.id || String(c.source || "").includes(arch.id));

    const weaknesses = [];
    if (matchedLosses.length >= 2) weaknesses.push(`${matchedLosses.length} investigated recent loss(es)`);
    if (pf != null && pf < 1.0 && matchingTrades.length >= 5) weaknesses.push(`Sub-1.0 live PF (${pf})`);

    strategies.push({
      strategyId: arch.id,
      label: arch.label,
      version: `v${playbook?.version || 1}`,
      owner: "Quanta (Strategy Researcher)",
      status: "ACTIVE_LIBRARY",
      entryExitRules: {
        allowedSetups: arch.allowedSetups,
        minScore: arch.minScore,
        slAtrMult: arch.slAtrMult,
        rrTarget: arch.rrTarget,
        maxHoldBars: arch.maxHoldBars,
        strikeMode: arch.strikeMode,
      },
      regimes: arch.id.startsWith("RANGE") ? ["RANGE"] : arch.id.startsWith("EXPIRY") ? ["EXPIRY"] : ["TRENDING"],
      historicalResults: null,
      validationResults: playbook?.vaultPortfolioSummary || null,
      paperResults: {
        trades: matchingTrades.length,
        wins,
        losses: lossesCount,
        winRate: matchingTrades.length ? Number(((wins / matchingTrades.length) * 100).toFixed(1)) : null,
        netPnl: Number(netPnl.toFixed(2)),
        profitFactor: pf,
      },
      drawdown: null,
      slippageAndCosts: "Real NSE brokerage + STT + stamp + GST + slippage",
      recentLosses: matchedLosses.slice(0, 5).map((l) => ({ investigationId: l.investigationId, symbol: l.symbol, netPnl: l.netPnl, rootCause: l.rootCauseCategory })),
      repeatedLossCount: matchedLosses.length,
      weaknesses,
      improvementCandidates: relatedCands.map((c) => ({ candidateId: c.candidateId, stage: c.stage, rejectionReason: c.rejectionReason })),
      promotionState: relatedCands.some((c) => c.stage === "CHAMPION") ? "CHAMPION" : relatedCands[0]?.stage || "BASELINE",
      shouldInvestigateImprovement: matchedLosses.length >= 2 || (matchingTrades.length >= 5 && pf != null && pf < 1.0),
    });
  }

  // 2. Active Playbook index/regime slots
  const pbSlots = playbook?.playbook || {};
  for (const [sym, regimes] of Object.entries(pbSlots)) {
    if (!regimes || typeof regimes !== "object") continue;
    for (const [regime, slot] of Object.entries(regimes)) {
      if (!slot || typeof slot !== "object") continue;
      const slotId = `${sym}.${regime}`;
      const slotLosses = losses.filter((l) => l.symbol === sym && String(l.trade?.regime || "").toUpperCase() === regime);
      const vaultStats = slot.vaultStats || slot.holdout || null;
      strategies.push({
        strategyId: slotId,
        label: `${sym} ${regime} (${slot.label || slot.setup || "Playbook"})`,
        version: `v${playbook?.version || 1}`,
        owner: "Forge (Backtest) & Proof (Validator)",
        status: slot.enabled === false ? "INACTIVE" : "ACTIVE_PLAYBOOK",
        entryExitRules: {
          minScore: slot.minScore ?? slot.ce?.minScore ?? null,
          slAtrMult: slot.slAtrMult ?? null,
          ceEnabled: slot.ceEnabled !== false,
          peEnabled: slot.peEnabled !== false,
        },
        regimes: [regime],
        historicalResults: slot.stats || null,
        validationResults: vaultStats,
        paperResults: null,
        drawdown: slot.maxDrawdown ?? null,
        slippageAndCosts: "Real NSE charges included",
        recentLosses: slotLosses.slice(0, 5).map((l) => ({ investigationId: l.investigationId, symbol: l.symbol, netPnl: l.netPnl, rootCause: l.rootCauseCategory })),
        repeatedLossCount: slotLosses.length,
        weaknesses: Number(vaultStats?.netPnl ?? 0) < 0 ? [`Negative 2Y Vault PnL (₹${vaultStats.netPnl})`] : [],
        improvementCandidates: [],
        promotionState: "PLAYBOOK_ACTIVE",
        shouldInvestigateImprovement: slotLosses.length >= 2 || Number(vaultStats?.netPnl ?? 0) < 0,
      });
    }
  }

  // 3. AI custom strategies (if any saved)
  const customArr = Array.isArray(custom?.strategies) ? custom.strategies : [];
  for (const cs of customArr.slice(0, 20)) {
    strategies.push({
      strategyId: String(cs.id || cs.name || `CUSTOM_${strategies.length}`),
      label: String(cs.name || cs.label || cs.id || "Custom AI Strategy"),
      version: String(cs.version || "v1"),
      owner: "Quanta (AI Research)",
      status: cs.active === false ? "INACTIVE" : "EXPERIMENTAL",
      entryExitRules: cs.rules || cs.config || {},
      regimes: Array.isArray(cs.regimes) ? cs.regimes : ["ALL"],
      historicalResults: cs.backtest || null,
      validationResults: cs.holdout || null,
      paperResults: cs.paper || null,
      drawdown: cs.maxDrawdown ?? null,
      slippageAndCosts: "Pending/real NSE costs",
      recentLosses: [],
      repeatedLossCount: 0,
      weaknesses: [],
      improvementCandidates: [],
      promotionState: cs.stage || "CANDIDATE",
      shouldInvestigateImprovement: false,
    });
  }

  return {
    playbookVersion: playbook?.version || 1,
    totalStrategies: strategies.length,
    championId: lifecycle?.championId || null,
    candidatesCount: candidatesList.length,
    strategiesNeedingReview: strategies.filter((s) => s.shouldInvestigateImprovement).length,
    strategies,
    updatedAt: new Date().toISOString(),
  };
}

export function shouldTriggerImprovementCandidate(strategyId) {
  const reg = getFullStrategyRegistrySnapshot();
  const s = reg.strategies.find((x) => x.strategyId === strategyId);
  if (!s) return { allow: false, reason: `Strategy ${strategyId} not found` };
  if (s.repeatedLossCount < 2 && !(s.paperResults?.trades >= 5 && s.paperResults?.profitFactor < 1.0)) {
    return {
      allow: false,
      reason: `Single-loss guard: ${s.repeatedLossCount} loss(es) recorded — require >=2 repeated losses or >=5 trades with PF<1.0`,
    };
  }
  return { allow: true, reason: `Repeatable weakness confirmed (${s.repeatedLossCount} losses, weaknesses: ${s.weaknesses.join("; ")})` };
}
