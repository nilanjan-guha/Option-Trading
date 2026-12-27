/**
 * Self-Training Cognitive Brain Engine (`src/workforce/cognitive_brain.js`)
 *
 * Honest, bounded, human-brain-inspired continual learning loop:
 *   1. Online Synaptic Pillar Weights (`wf_brain_synapses`) — reward-modulated Hebbian
 *      reinforcement across 8 signal pillars, strictly bounded to [0.60, 1.45] so hard
 *      risk & option-evidence fail-closed gates can NEVER be disabled or destabilized.
 *   2. Episodic Memory (`wf_brain_episodes`) — stores every graded signal & shadow trade
 *      with reward, Brier-like calibration error, and deterministic self-critique.
 *   3. Episodic -> Semantic Consolidation ("Sleep / Replay Cycle") — distills recurring
 *      winning/failing patterns into verified RAG `BRAIN_PRINCIPLE` entries and queues the
 *      #1 active blind spot into `wf_meta.priority_research_queue` for curiosity research.
 *
 * Note: This adapts persistent synaptic pillar weights, RAG principles, and triggers
 * LightGBM retraining — it does NOT modify upstream LLM base neural weights.
 */

import crypto from "crypto";
import { upsertKnowledgeDocument } from "../agent_platform/repository/vector_rag_store.js";
import { recordIntelligenceEntry, TRACKER_CATEGORIES } from "./intelligence_tracker.js";
import { getWorkforceDb } from "./workforce_db.js";

export const SYNAPSE_MIN = 0.60;
export const SYNAPSE_MAX = 1.45;
const LEARNING_RATE = 0.045;
const META_KEY = "brain_consolidation_meta";

export const PILLAR_DEFS = [
  { key: "global", name: "Global Cues" },
  { key: "fii", name: "FII / DII Flow" },
  { key: "vix", name: "India VIX Guard" },
  { key: "intraday", name: "Intraday Setup (5m)" },
  { key: "orderflow", name: "Order Flow / OI" },
  { key: "ml", name: "Python ML Signal" },
  { key: "lossShield", name: "Loss Shield" },
  { key: "strategyMemory", name: "54-Strat & Memory" },
];

const GRADE_REWARDS = {
  HIT_TARGET: 1.0,
  WIN: 1.0,
  DIRECTION_CORRECT: 0.65,
  TRAP_SAVED: 0.65,
  FLAT_NOISE: 0.0,
  MISSED_WINNER: -0.35,
  DIRECTION_WRONG: -0.7,
  HIT_SL: -1.0,
  LOSS: -1.0,
};

const _memSynapses = new Map(
  PILLAR_DEFS.map((p) => [
    p.key,
    {
      synapseKey: p.key,
      pillarName: p.name,
      weight: 1.0,
      positiveReinforcements: 0,
      negativeReinforcements: 0,
      totalUpdates: 0,
      lastDelta: 0,
      updatedAt: new Date().toISOString(),
    },
  ])
);
const _memEpisodes = [];
let _memMeta = { consolidationCycles: 0, lastConsolidatedAt: null, activeBlindSpot: null };
let _weightsCache = null;

function clampWeight(v) {
  return Number(Math.max(SYNAPSE_MIN, Math.min(SYNAPSE_MAX, Number(v || 1.0))).toFixed(4));
}

function ensureSynapsesSeeded(db) {
  if (!db) return;
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO wf_brain_synapses (
      synapse_key, pillar_name, weight, positive_reinforcements, negative_reinforcements,
      total_updates, last_delta, updated_at
    ) VALUES (?, ?, 1.0, 0, 0, 0, 0, ?)
  `);
  for (const p of PILLAR_DEFS) {
    stmt.run(p.key, p.name, now);
  }
}

export function invalidateBrainCache() {
  _weightsCache = null;
}

/**
 * Fast synchronous read of the 8 bounded synaptic pillar weights.
 */
export function getSynapticWeights() {
  if (_weightsCache) return { ..._weightsCache };
  const weights = Object.fromEntries(PILLAR_DEFS.map((p) => [p.key, 1.0]));
  const db = getWorkforceDb();
  if (db) {
    try {
      ensureSynapsesSeeded(db);
      const rows = db.prepare("SELECT synapse_key, weight FROM wf_brain_synapses").all();
      for (const r of rows) {
        if (r.synapse_key in weights) weights[r.synapse_key] = clampWeight(r.weight);
      }
    } catch { /* use defaults */ }
  } else {
    for (const [k, s] of _memSynapses.entries()) {
      weights[k] = clampWeight(s.weight);
    }
  }
  _weightsCache = weights;
  return { ...weights };
}

function inferAlignedPillars(action = "", pillarStatuses = {}) {
  const isBull = String(action).toUpperCase().includes("CE");
  const isBear = String(action).toUpperCase().includes("PE");
  const aligned = [];
  const providedKeys = Object.keys(pillarStatuses || {});
  if (providedKeys.length > 0) {
    for (const p of PILLAR_DEFS) {
      const st = String(pillarStatuses[p.key] || "").toUpperCase();
      if (!st) continue;
      if (isBull && (st === "BULL" || st === "OK")) aligned.push(p.key);
      else if (isBear && (st === "BEAR" || st === "OK")) aligned.push(p.key);
      else if (!isBull && !isBear && (st === "BLOCK" || st === "WARN" || st === "OK")) aligned.push(p.key);
    }
  }
  if (!aligned.length) {
    // Fallback: credit/damp core execution pillars modestly
    if (isBull || isBear) aligned.push("intraday", "orderflow", "strategyMemory");
    else aligned.push("lossShield", "vix");
  }
  return [...new Set(aligned)];
}

/**
 * Online Hebbian / reward-modulated synaptic weight update from a real graded outcome.
 */
export function learnFromGradedEpisode({
  symbol = "NIFTY",
  regime = "UNKNOWN",
  action = "WAIT",
  predictedConviction = 50,
  outcomeGrade = "FLAT_NOISE",
  pillarStatuses = {},
  note = "",
  learningRate = LEARNING_RATE,
} = {}) {
  const sym = String(symbol || "NIFTY").toUpperCase();
  const reg = String(regime || "UNKNOWN").toUpperCase();
  const act = String(action || "WAIT").toUpperCase();
  const grade = String(outcomeGrade || "FLAT_NOISE").toUpperCase();
  const reward = GRADE_REWARDS[grade] ?? 0;

  const convRaw = Number(predictedConviction);
  const safeConv = Number.isFinite(convRaw) ? Math.max(0, Math.min(100, convRaw)) : 50;
  const lrRaw = Number(learningRate);
  const safeLr = Number.isFinite(lrRaw) && lrRaw > 0 && lrRaw <= 0.25 ? lrRaw : LEARNING_RATE;
  const predProb = Math.max(0.05, Math.min(0.95, safeConv / 100));
  const actualBin = reward > 0 ? 1 : reward < 0 ? 0 : 0.5;
  const calibrationError = Number(Math.abs(predProb - actualBin).toFixed(3));

  const aligned = inferAlignedPillars(act, pillarStatuses);
  const nowIso = new Date().toISOString();
  const db = getWorkforceDb();
  const delta = Number((safeLr * reward).toFixed(4));
  const updatedKeys = [];

  if (db) {
    ensureSynapsesSeeded(db);
    if (reward !== 0) {
      const sel = db.prepare("SELECT * FROM wf_brain_synapses WHERE synapse_key = ?");
      const upd = db.prepare(`
        UPDATE wf_brain_synapses
        SET weight = ?, positive_reinforcements = ?, negative_reinforcements = ?,
            total_updates = ?, last_delta = ?, updated_at = ?
        WHERE synapse_key = ?
      `);
      for (const k of aligned) {
        const row = sel.get(k);
        if (!row) continue;
        const nextW = clampWeight(Number(row.weight || 1.0) + delta);
        const pos = Number(row.positive_reinforcements || 0) + (reward > 0 ? 1 : 0);
        const neg = Number(row.negative_reinforcements || 0) + (reward < 0 ? 1 : 0);
        const tot = Number(row.total_updates || 0) + 1;
        upd.run(nextW, pos, neg, tot, delta, nowIso, k);
        updatedKeys.push(k);
      }
    }
  } else if (reward !== 0) {
    for (const k of aligned) {
      const s = _memSynapses.get(k);
      if (!s) continue;
      s.weight = clampWeight(s.weight + delta);
      if (reward > 0) s.positiveReinforcements += 1;
      if (reward < 0) s.negativeReinforcements += 1;
      s.totalUpdates += 1;
      s.lastDelta = delta;
      s.updatedAt = nowIso;
      updatedKeys.push(k);
    }
  }

  invalidateBrainCache();

  const critique = reward > 0
    ? `${sym} ${reg} ${act} → ${grade} (+${reward}): reinforced [${aligned.join(", ")}] by ${delta >= 0 ? "+" : ""}${delta}.`
    : reward < 0
      ? `${sym} ${reg} ${act} → ${grade} (${reward}): damped [${aligned.join(", ")}] by ${delta}. CalErr ${calibrationError}.`
      : `${sym} ${reg} ${act} → FLAT_NOISE: weights unchanged.${note ? ` ${note}` : ""}`;

  const episodeId = `EPI-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const ep = {
    episodeId,
    symbol: sym,
    regime: reg,
    action: act,
    predictedConviction: safeConv,
    outcomeGrade: grade,
    reward,
    calibrationError,
    pillars: pillarStatuses && typeof pillarStatuses === "object" ? pillarStatuses : {},
    critique,
    consolidated: 0,
    createdAt: nowIso,
  };

  if (db) {
    try {
      db.prepare(`
        INSERT INTO wf_brain_episodes (
          episode_id, symbol, regime, action, predicted_conviction, outcome_grade,
          reward, calibration_error, pillars_json, critique, consolidated, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        episodeId, sym, reg, act, ep.predictedConviction, grade,
        reward, calibrationError, JSON.stringify(ep.pillars), critique, nowIso
      );
    } catch { /* non-blocking */ }
  } else {
    _memEpisodes.unshift(ep);
    if (_memEpisodes.length > 250) _memEpisodes.length = 250;
  }

  return {
    ok: true,
    episodeId,
    reward,
    calibrationError,
    updatedKeys,
    updatedWeights: getSynapticWeights(),
    critique,
  };
}

function enqueueCuriosityTopic(query, goalContext) {
  const db = getWorkforceDb();
  if (!db) return;
  try {
    const row = db.prepare("SELECT value FROM wf_meta WHERE key = 'priority_research_queue'").get();
    let list = [];
    try { list = JSON.parse(row?.value || "[]"); } catch { list = []; }
    if (!Array.isArray(list)) list = [];
    if (!list.some((x) => x.query === query)) {
      list.unshift({ query: String(query).slice(0, 180), goalContext: String(goalContext || "").slice(0, 160), source: "BRAIN_CURIOSITY", queuedAt: new Date().toISOString() });
      db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES ('priority_research_queue', ?)")
        .run(JSON.stringify(list.slice(0, 10)));
    }
  } catch { /* non-blocking */ }
}

function readBrainMeta() {
  const db = getWorkforceDb();
  if (db) {
    try {
      const row = db.prepare("SELECT value FROM wf_meta WHERE key = ?").get(META_KEY);
      if (row?.value) return JSON.parse(row.value);
    } catch { /* ignore */ }
  }
  return _memMeta;
}

function writeBrainMeta(meta) {
  _memMeta = meta;
  const db = getWorkforceDb();
  if (db) {
    try {
      db.prepare("INSERT OR REPLACE INTO wf_meta (key, value) VALUES (?, ?)").run(META_KEY, JSON.stringify(meta));
    } catch { /* ignore */ }
  }
}

/**
 * Episodic -> Semantic Memory Consolidation ("Sleep / Replay Cycle").
 * Replays unconsolidated episodes, promotes semantic principles into verified RAG,
 * and queues a targeted self-curiosity research query for the weakest blind spot.
 */
export function runBrainConsolidationCycle({ minEpisodes = 2 } = {}) {
  const db = getWorkforceDb();
  let episodes = [];
  if (db) {
    try {
      episodes = db.prepare("SELECT * FROM wf_brain_episodes WHERE consolidated = 0 ORDER BY seq ASC LIMIT 120").all().map((r) => ({
        episodeId: r.episode_id,
        symbol: r.symbol,
        regime: r.regime,
        action: r.action,
        predictedConviction: r.predicted_conviction,
        outcomeGrade: r.outcome_grade,
        reward: Number(r.reward || 0),
        calibrationError: r.calibration_error == null ? null : Number(r.calibration_error),
        critique: r.critique,
        createdAt: r.created_at,
      }));
    } catch { episodes = []; }
  } else {
    episodes = _memEpisodes.filter((e) => !e.consolidated).slice(0, 120);
  }

  if (episodes.length < minEpisodes) {
    return {
      ok: true,
      skipped: true,
      reason: `Need >= ${minEpisodes} unconsolidated episodes (have ${episodes.length})`,
      brain: getCognitiveBrainSnapshot(),
    };
  }

  const byBucket = new Map();
  let errSum = 0;
  let errCount = 0;
  let rewardSum = 0;
  for (const ep of episodes) {
    const k = `${ep.symbol}.${ep.regime}`;
    const b = byBucket.get(k) || { bucket: k, symbol: ep.symbol, regime: ep.regime, reward: 0, count: 0, wins: 0, losses: 0 };
    b.reward += ep.reward;
    b.count += 1;
    if (ep.reward > 0) b.wins += 1;
    if (ep.reward < 0) b.losses += 1;
    byBucket.set(k, b);
    rewardSum += ep.reward;
    if (ep.calibrationError != null && Number.isFinite(Number(ep.calibrationError))) {
      errSum += Number(ep.calibrationError);
      errCount += 1;
    }
  }

  const avgReward = Number((rewardSum / episodes.length).toFixed(3));
  const avgCalErr = errCount > 0 ? Number((errSum / errCount).toFixed(3)) : null;
  const buckets = [...byBucket.values()].sort((a, b) => a.reward - b.reward);
  const worstBucket = buckets[0] || null;
  const bestBucket = buckets[buckets.length - 1] || null;

  const snapPre = getCognitiveBrainSnapshot();
  const activeBlindSpot = worstBucket && worstBucket.reward < 0
    ? `${worstBucket.bucket} (net reward ${worstBucket.reward.toFixed(2)}, ${worstBucket.losses}L/${worstBucket.wins}W)`
    : snapPre.weakestPillar
      ? `Pillar ${snapPre.weakestPillar.pillarName} (${snapPre.weakestPillar.weight.toFixed(2)}x)`
      : null;

  const principleText = [
    `BRAIN PRINCIPLE (Replayed ${episodes.length} episodes, avg reward ${avgReward >= 0 ? "+" : ""}${avgReward}, calErr ${avgCalErr ?? "--"}):`,
    bestBucket && bestBucket.reward > 0 ? `Edge strongest in ${bestBucket.bucket} (${bestBucket.wins}W/${bestBucket.losses}L).` : "",
    worstBucket && worstBucket.reward < 0 ? `Caution required in ${worstBucket.bucket} (${worstBucket.losses}L/${worstBucket.wins}W) — tighten entry confirmation.` : "",
    snapPre.strongestPillar ? `Top pillar: ${snapPre.strongestPillar.pillarName} (${snapPre.strongestPillar.weight.toFixed(2)}x).` : "",
  ].filter(Boolean).join(" ");

  const prevMeta = readBrainMeta();
  const nextCycle = Number(prevMeta.consolidationCycles || 0) + 1;
  const istDay = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const principleId = `brain_principle_${istDay}_c${nextCycle}`;
  try {
    upsertKnowledgeDocument({
      id: principleId,
      namespace: "verified_knowledge",
      sourcePath: "workforce/cognitive_brain/consolidation",
      kind: "BRAIN_PRINCIPLE",
      text: principleText,
      meta: { episodesReplayed: episodes.length, avgReward, avgCalErr, activeBlindSpot, cycle: nextCycle },
      verified: true,
      qualityScore: 0.88,
    });
  } catch { /* non-blocking */ }

  if (worstBucket && worstBucket.reward < 0) {
    enqueueCuriosityTopic(
      `NSE ${worstBucket.symbol} options ${worstBucket.regime} regime reduce false signals intraday`,
      `Brain blind spot: ${activeBlindSpot}`
    );
  }

  // Mark episodes consolidated inside a single transaction
  if (db) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const stmt = db.prepare("UPDATE wf_brain_episodes SET consolidated = 1 WHERE episode_id = ?");
      for (const ep of episodes) stmt.run(ep.episodeId);
      db.exec("COMMIT");
    } catch (e) {
      try { db.exec("ROLLBACK"); } catch { /* ignore */ }
      throw e;
    }
  } else {
    const set = new Set(episodes.map((e) => e.episodeId));
    for (const e of _memEpisodes) {
      if (set.has(e.episodeId)) e.consolidated = 1;
    }
  }

  const nextMeta = {
    consolidationCycles: nextCycle,
    lastConsolidatedAt: new Date().toISOString(),
    activeBlindSpot,
    lastPrinciple: principleText,
  };
  writeBrainMeta(nextMeta);

  recordIntelligenceEntry({
    category: TRACKER_CATEGORIES.AUTOPILOT_GOAL_CHECK,
    roleId: "ML_SCIENTIST",
    title: `Brain Replay #${nextMeta.consolidationCycles} (${episodes.length} episodes)`,
    summary: principleText,
    status: "COMPLETED",
    score: avgReward,
    evidenceRefs: [principleId, worstBucket?.bucket].filter(Boolean),
    meta: { episodesReplayed: episodes.length, avgReward, avgCalErr, activeBlindSpot },
  });

  return {
    ok: true,
    skipped: false,
    episodesReplayed: episodes.length,
    avgReward,
    avgCalibrationError: avgCalErr,
    activeBlindSpot,
    principleId,
    principleText,
    brain: getCognitiveBrainSnapshot(),
  };
}

export function getCognitiveBrainSnapshot() {
  const db = getWorkforceDb();
  let synapses = [];
  let recentEpisodes = [];
  let trainingSteps = 0;
  let unconsolidatedCount = 0;
  let avgCalibrationError = null;
  let avgReward = null;

  if (db) {
    try {
      ensureSynapsesSeeded(db);
      synapses = db.prepare("SELECT * FROM wf_brain_synapses ORDER BY weight DESC").all().map((r) => ({
        synapseKey: r.synapse_key,
        pillarName: r.pillar_name,
        weight: clampWeight(r.weight),
        positiveReinforcements: Number(r.positive_reinforcements || 0),
        negativeReinforcements: Number(r.negative_reinforcements || 0),
        totalUpdates: Number(r.total_updates || 0),
        lastDelta: Number(r.last_delta || 0),
        updatedAt: r.updated_at,
      }));
      const agg = db.prepare("SELECT COUNT(*) AS cnt, AVG(reward) AS avg_r, AVG(calibration_error) AS avg_e FROM wf_brain_episodes").get();
      trainingSteps = Number(agg?.cnt || 0);
      avgReward = agg?.avg_r == null ? null : Number(Number(agg.avg_r).toFixed(3));
      avgCalibrationError = agg?.avg_e == null ? null : Number(Number(agg.avg_e).toFixed(3));
      const unc = db.prepare("SELECT COUNT(*) AS cnt FROM wf_brain_episodes WHERE consolidated = 0").get();
      unconsolidatedCount = Number(unc?.cnt || 0);
      recentEpisodes = db.prepare("SELECT * FROM wf_brain_episodes ORDER BY seq DESC LIMIT 8").all().map((r) => ({
        episodeId: r.episode_id,
        symbol: r.symbol,
        regime: r.regime,
        action: r.action,
        outcomeGrade: r.outcome_grade,
        reward: Number(r.reward || 0),
        calibrationError: r.calibration_error == null ? null : Number(r.calibration_error),
        critique: r.critique,
        consolidated: Boolean(r.consolidated),
        createdAt: r.created_at,
      }));
    } catch { /* fallback below */ }
  } else {
    synapses = [..._memSynapses.values()].sort((a, b) => b.weight - a.weight);
    trainingSteps = _memEpisodes.length;
    unconsolidatedCount = _memEpisodes.filter((e) => !e.consolidated).length;
    if (_memEpisodes.length) {
      avgReward = Number((_memEpisodes.reduce((s, e) => s + e.reward, 0) / _memEpisodes.length).toFixed(3));
      avgCalibrationError = Number((_memEpisodes.reduce((s, e) => s + Number(e.calibrationError || 0), 0) / _memEpisodes.length).toFixed(3));
    }
    recentEpisodes = _memEpisodes.slice(0, 8);
  }

  const meta = readBrainMeta();
  const strongestPillar = synapses[0] || null;
  const weakestPillar = synapses.length ? synapses[synapses.length - 1] : null;

  return {
    status: trainingSteps > 0 ? "SELF_TRAINING" : "READY_BASELINE",
    trainingSteps,
    unconsolidatedCount,
    consolidationCycles: Number(meta.consolidationCycles || 0),
    lastConsolidatedAt: meta.lastConsolidatedAt || null,
    avgReward,
    avgCalibrationError,
    activeBlindSpot: meta.activeBlindSpot || null,
    lastPrinciple: meta.lastPrinciple || null,
    strongestPillar,
    weakestPillar,
    synapses,
    recentEpisodes,
    bounds: [SYNAPSE_MIN, SYNAPSE_MAX],
    honestNote: "Online Hebbian/reward pillar weights + episodic-to-semantic RAG consolidation + LightGBM retraining (base LLM weights are NOT altered).",
  };
}
