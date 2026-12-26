/**
 * Self-Enhancing RAG, Multi-Candidate Strategy Optimizer & Regime Diagnostics Tests
 * Run: `npm test` inside `nse-dashboard/`
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  auditAndEnhanceRagStore,
  deleteRagChunk,
  expandSemanticQueryTokens,
  getVectorRagStats,
  hybridRagSearch,
  recordRagOutcomeFeedback,
  upsertKnowledgeDocument,
} from "../src/agent_platform/repository/vector_rag_store.js";
import {
  deepDomainInternetResearch,
} from "../src/agent_platform/tools/research_tools.js";
import {
  closeShadowPaperTrade,
  computeSignalForSymbol,
  dispatchTradeAlert,
  finalizeLossInvestigation,
  generateEodReportCard,
  generateLiveMarketTradeBrief,
  getAlertChannelStatus,
  getIntelligenceTrackerSnapshot,
  getShadowTradingSnapshot,
  getWorkforceDb,
  gradePendingSignalOutcomes,
  listIntelligenceLedger,
  openShadowPaperTradeFromSignal,
  persistMistakeGuardToRagAndTracker,
  recordIntelligenceEntry,
  recordPendingSignalOutcome,
  runAgentStrategyImprovementCycle,
  runWeakBucketRehabScan,
  selectBestStrategyForMarket,
  selectGoalDrivenResearchTopic,
  TRACKER_CATEGORIES,
  updateOpenShadowTrades,
} from "../src/workforce/index.js";

function makeCandles(count = 200, { startPrice = 24000, drift = 2.0, startIso = "2026-10-01T03:45:00Z" } = {}) {
  const baseMs = Date.parse(startIso);
  const out = [];
  let px = startPrice;
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i / 4.2) * 16 + drift;
    const o = px;
    const c = Math.max(100, o + wave);
    const h = Math.max(o, c) + 9 + (i % 4);
    const l = Math.min(o, c) - 9 - (i % 3);
    px = c;
    out.push({
      ts: new Date(baseMs + i * 5 * 60_000).toISOString(),
      o: Number(o.toFixed(2)),
      h: Number(h.toFixed(2)),
      l: Number(l.toFixed(2)),
      c: Number(c.toFixed(2)),
      v: 1200 + (i % 6 === 0 ? 1800 : 150 * (i % 4)),
    });
  }
  return out;
}

test("RAG domain query expansion bridges trading & engineering acronyms", () => {
  const orb = expandSemanticQueryTokens("ORB setup with SL");
  assert.ok(orb.includes("opening"));
  assert.ok(orb.includes("breakout"));
  assert.ok(orb.includes("stop"));

  const smc = expandSemanticQueryTokens("SMC R3F RAG");
  assert.ok(smc.includes("liquidity"));
  assert.ok(smc.includes("three"));
  assert.ok(smc.includes("bm25"));
});

test("RAG ranking boosts verified high-quality chunks and auditAndEnhanceRagStore deduplicates & syncs lessons", () => {
  const idsToClean = [
    "knowledge:unit_unverified_orb",
    "verified_knowledge:unit_verified_orb",
    "agent_findings:unit_dup_a",
    "agent_findings:unit_dup_b",
    "agent_findings:unit_noise_tiny",
    "verified_knowledge:lesson_LSN-UNIT-VER",
    "verified_knowledge:lesson_LSN-UNIT-REJ",
  ];
  try {
    upsertKnowledgeDocument({
      id: "unit_unverified_orb",
      namespace: "knowledge",
      sourcePath: "tests/unverified.md",
      kind: "KNOWLEDGE",
      text: "Opening range breakout filter sentinel_orb_rank_99 for NIFTY 5m candles using volume expansion and stop loss guard.",
      verified: false,
      qualityScore: 0.4,
    });
    upsertKnowledgeDocument({
      id: "unit_verified_orb",
      namespace: "verified_knowledge",
      sourcePath: "tests/verified.md",
      kind: "VERIFIED_LESSON",
      text: "Opening range breakout filter sentinel_orb_rank_99 for NIFTY 5m candles using volume expansion and stop loss guard.",
      verified: true,
      qualityScore: 0.95,
    });

    const search = hybridRagSearch("sentinel_orb_rank_99", {
      kinds: ["KNOWLEDGE", "VERIFIED_LESSON"],
      topK: 10,
      autoSyncCode: false,
    });
    assert.equal(search.ok, true);
    const vHit = search.hits.find((h) => h.chunkId === "verified_knowledge:unit_verified_orb");
    const uHit = search.hits.find((h) => h.chunkId === "knowledge:unit_unverified_orb");
    assert.ok(vHit && uHit, "Both chunks should be retrieved");
    assert.ok(vHit.score > uHit.score, `Expected verified score (${vHit.score}) > unverified (${uHit.score})`);

    // Near-duplicate & tiny noise cleanup + lesson promotion/removal
    upsertKnowledgeDocument({
      id: "unit_dup_a",
      namespace: "agent_findings",
      sourcePath: "workforce/A",
      kind: "AGENT_FINDING",
      text: "Unique deduplication sentinel phrase: BankNifty expiry theta decay increases sharply after 13:30 IST.",
      verified: false,
      qualityScore: 0.9,
    });
    upsertKnowledgeDocument({
      id: "unit_dup_b",
      namespace: "agent_findings",
      sourcePath: "workforce/B",
      kind: "AGENT_FINDING",
      text: "Unique deduplication sentinel phrase: BankNifty expiry theta decay increases sharply after 13:30 IST.",
      verified: false,
      qualityScore: 0.45,
    });
    upsertKnowledgeDocument({
      id: "unit_noise_tiny",
      namespace: "agent_findings",
      sourcePath: "workforce/tiny",
      kind: "AGENT_FINDING",
      text: "short stub note",
      verified: false,
      qualityScore: 0.2,
    });
    upsertKnowledgeDocument({
      id: "lesson_LSN-UNIT-REJ",
      namespace: "verified_knowledge",
      sourcePath: "wf_lessons/TEST",
      kind: "VERIFIED_LESSON",
      text: "Rejected lesson that must be purged automatically during audit.",
      verified: true,
      qualityScore: 0.85,
    });

    const enh = auditAndEnhanceRagStore({
      pruneStaleFiles: false,
      dedupeThreshold: 0.94,
      syncLessons: [
        {
          lessonId: "LSN-UNIT-VER",
          roleId: "BACKTEST_ENGINEER",
          category: "LOSS_PATTERN",
          peerReviewerRoleId: "INDEPENDENT_VALIDATOR",
          lessonText: "Verified lesson sentinel: always check L2 spread before buying ATM weekly options.",
          evidenceRefs: ["JOB-UNIT-1"],
          confidence: 0.88,
          status: "VERIFIED",
        },
        {
          lessonId: "LSN-UNIT-REJ",
          status: "REJECTED",
        },
      ],
    });
    assert.equal(enh.ok, true);
    assert.ok(enh.duplicatesPruned >= 1, "Expected duplicate finding to be pruned");
    assert.ok(enh.noisePruned >= 1, "Expected tiny stub chunk to be pruned");
    assert.ok(enh.lessonsPromoted >= 1, "Expected verified lesson to be promoted");
    assert.ok(enh.lessonsRemoved >= 1, "Expected rejected lesson to be removed");

    const stats = getVectorRagStats();
    assert.equal(stats.ok, true);
    assert.ok(typeof stats.verifiedChunks === "number" && stats.verifiedChunks >= 1);
    assert.ok(typeof stats.avgQualityScore === "number" && stats.avgQualityScore > 0);
  } finally {
    for (const cid of idsToClean) deleteRagChunk(cid);
  }
});

test("Strategy Intelligence exposes regimeDiagnostics & Strategy Optimizer runs multi-candidate non-blind search", () => {
  const prevEnv = process.env.STRATEGY_VERSIONS_FILE;
  const tmpStore = path.join(os.tmpdir(), `strat_ver_rag_${process.pid}_${Date.now()}.json`);
  process.env.STRATEGY_VERSIONS_FILE = tmpStore;
  const ragId = "strategy_insights:strat_STRAT_02_v1.0.1_NIFTY";
  try {
    const candles = makeCandles(200, { drift: 1.8 });
    const intel = selectBestStrategyForMarket({ symbol: "NIFTY", market: "NSE_BSE", candles, vix: 14.5 });
    assert.ok(["SELECT", "WAIT"].includes(intel.decision));
    assert.equal(intel.calibratedProbability, null);
    assert.ok(intel.regimeDiagnostics && typeof intel.regimeDiagnostics.evaluatedCount === "number");
    assert.ok(intel.regimeDiagnostics.evaluatedCount >= 54);
    assert.ok(Array.isArray(intel.regimeDiagnostics.topCandidates));

    const blocked = runAgentStrategyImprovementCycle({
      strategyId: "STRAT_02",
      candles,
      proposerRoleId: "BACKTEST_ENGINEER",
      reviewerRoleId: "BACKTEST_ENGINEER",
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.blocked, true);

    const cycle = runAgentStrategyImprovementCycle({
      strategyId: "STRAT_02",
      candles,
      symbol: "NIFTY",
      proposerRoleId: "BACKTEST_ENGINEER",
      reviewerRoleId: "QA_SECURITY_REVIEWER",
    });
    assert.equal(cycle.ok, true);
    assert.equal(cycle.reviewerRoleId, "QA_SECURITY_REVIEWER");
    assert.ok(cycle.baselineMetrics?.blind && cycle.candidateMetrics?.blind);
  } finally {
    if (prevEnv === undefined) delete process.env.STRATEGY_VERSIONS_FILE;
    else process.env.STRATEGY_VERSIONS_FILE = prevEnv;
    fs.rmSync(tmpStore, { force: true });
    deleteRagChunk(ragId);
    // Clean any versioned strategy insight chunk created by the test run
    for (let v = 1; v <= 5; v += 1) {
      deleteRagChunk(`strategy_insights:strat_STRAT_02_v1.0.${v}_NIFTY`);
    }
  }
});

test("Unified intelligence tracker persists, dedupes, filters, and aggregates scorecard", () => {
  const key = `unit_dedupe_${Date.now()}`;
  const createdIds = [];
  try {
    const r1 = recordIntelligenceEntry({
      category: TRACKER_CATEGORIES.SIGNAL_VERDICT,
      symbol: "NIFTY",
      roleId: "MARKET_ANALYST",
      title: "Unit test NIFTY WAIT",
      summary: "First test verdict",
      status: "WAIT",
      score: 35,
      dedupeKey: key,
      dedupeWindowMs: 60_000,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.deduped, false);
    createdIds.push(r1.entry.entryId);

    const r2 = recordIntelligenceEntry({
      category: TRACKER_CATEGORIES.SIGNAL_VERDICT,
      symbol: "NIFTY",
      roleId: "MARKET_ANALYST",
      title: "Unit test NIFTY WAIT dup",
      summary: "Should be deduped",
      status: "WAIT",
      score: 35,
      dedupeKey: key,
      dedupeWindowMs: 60_000,
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.deduped, true);
    assert.equal(r2.entry.entryId, r1.entry.entryId);

    const r3 = recordIntelligenceEntry({
      category: TRACKER_CATEGORIES.MISTAKE_GUARD,
      symbol: "BANKNIFTY",
      roleId: "RISK_OFFICER",
      title: "Unit test guard",
      summary: "Avoid late expiry chop",
      status: "HIGH",
      score: 2,
    });
    assert.equal(r3.ok, true);
    createdIds.push(r3.entry.entryId);

    const onlyGuards = listIntelligenceLedger({ category: TRACKER_CATEGORIES.MISTAKE_GUARD, symbol: "BANKNIFTY", limit: 20 });
    assert.ok(onlyGuards.some((e) => e.entryId === r3.entry.entryId));

    const snap = getIntelligenceTrackerSnapshot({ limit: 20 });
    assert.ok(snap.goal?.primaryMotive);
    assert.equal(snap.goal?.advisoryOnly, true);
    assert.ok(snap.scorecard.totalTracked >= 2);
    assert.ok(snap.scorecard.mistakeGuardsActive >= 1);
  } finally {
    const db = getWorkforceDb();
    if (db) {
      for (const id of createdIds) {
        try { db.prepare("DELETE FROM wf_intelligence_ledger WHERE entry_id = ?").run(id); } catch { /* ignore */ }
      }
    }
  }
});

test("Global signal engine adds 8th pillar (54-strat + mistake guards) and fails closed without live option quotes", async () => {
  const baseOpts = {
    marketSnap: { indices: [{ symbol: "NIFTY", last: 24500 }], macro: { indiaVix: 14.5, fiiDiiBias: "BULLISH" } },
    scannerDiag: { results: { NIFTY: { regime: "TRENDING", action: "BUY CE", direction: "CE", has_trade: true, score: 78 } } },
    orderFlow: { symbols: { NIFTY: { buyerPct: 68, futDepth: { ofiNorm: 0.45 } } } },
    globalScan: { globalScore: 30, regime: "RISK_ON", liveCount: 8 },
    pbInfo: { weakBuckets: [] },
    losses: [],
    optionChain: null, // intentionally missing live option quote
  };

  const aligned = computeSignalForSymbol("NIFTY", {
    ...baseOpts,
    strategyIntel: {
      selectedStrategy: { strategyId: "STRAT_01", name: "EMA Trend", side: "LONG", rankScore: 80, validated: true, historicalPf: 1.45 },
    },
    mistakeGuards: [
      { id: "guard_u1", text: "MISTAKE GUARD [NIFTY · TRENDING]: avoid chasing weak breakout without volume", score: 0.9, meta: { kind: "MISTAKE_GUARD", severity: "HIGH" } },
    ],
  });

  assert.equal(aligned.pillars.length, 8, "Expected 8 pillars including Mistake Memory & 54-Strat");
  const p8 = aligned.pillars[7];
  assert.equal(p8.name, "Mistake Memory & 54-Strat");
  assert.equal(aligned.matchedStrategy?.aligned, true);
  assert.equal(aligned.mistakeGuardCaution, true);
  assert.equal(aligned.matchedMistakeGuards.length, 1);
  // MUST fail closed to SETUP_PENDING without verified live option quote
  assert.equal(aligned.action, "SETUP_PENDING");

  const conflicted = computeSignalForSymbol("NIFTY", {
    ...baseOpts,
    strategyIntel: {
      selectedStrategy: { strategyId: "STRAT_09", name: "Bear Reversal", side: "SHORT", rankScore: 70, validated: false },
    },
    mistakeGuards: [],
  });
  assert.equal(conflicted.matchedStrategy?.conflict, true);
  assert.ok(conflicted.netBias < aligned.netBias, "Conflicting strategy must reduce netBias");

  const brief = await generateLiveMarketTradeBrief({ symbol: "NIFTY", force: false, useLlm: false });
  assert.equal(brief.ok, true);
  assert.equal(brief.advisoryOnly, true);
  assert.ok(brief.narrative.length > 20);
  assert.ok(brief.structuredPlan?.invalidation);

  // Cleanup any ledger entries created by brief/signal
  const db = getWorkforceDb();
  if (db) {
    try {
      db.prepare("DELETE FROM wf_intelligence_ledger WHERE title LIKE 'Brief: NIFTY%' OR title LIKE 'NIFTY %' AND created_at > ?")
        .run(new Date(Date.now() - 10_000).toISOString());
    } catch { /* ignore */ }
  }
});

test("Loss investigation persists mistake guard to RAG, preserves enrichment, and queues research on repeated loss", () => {
  const db = getWorkforceDb();
  const invIds = ["INV-UNIT-1", "INV-UNIT-2"];
  const nowIso = new Date().toISOString();
  try {
    if (db) {
      for (const id of invIds) {
        db.prepare(`
          INSERT OR REPLACE INTO wf_loss_investigations (
            investigation_id, trade_id, symbol, strategy_id, strategy_version, net_pnl,
            root_cause_category, status, conversation_id, trade_json, findings_json, report_json, created_at, updated_at
          ) VALUES (?, ?, 'NIFTY', 'STRAT_UNIT_LOSS', '1.0.0', -1500, 'FALSE_BREAKOUT', 'OPEN', 'CONV-UNIT', ?, ?, NULL, ?, ?)
        `).run(
          id,
          `TRD-${id}`,
          JSON.stringify({ tradeId: `TRD-${id}`, symbol: "NIFTY", strategyId: "STRAT_UNIT_LOSS", regime: "TRENDING", exitReason: "SL_HIT", netPnl: -1500 }),
          JSON.stringify({ enrichment: { hinglishDebrief: "Preserved enrichment sentinel" } }),
          nowIso,
          nowIso
        );
      }
      const rep = finalizeLossInvestigation(
        "INV-UNIT-2",
        { rootCauseCategory: "FALSE_BREAKOUT", summary: "Repeated fakeout on low volume" },
        { j1: { roleId: "RISK_OFFICER", summary: "Risk checked" } }
      );
      assert.equal(rep.recommendImprovementCandidate, true);
      assert.equal(rep.decision, "CREATE_HYPOTHESIS_FOR_BACKTEST");

      const row = db.prepare("SELECT findings_json FROM wf_loss_investigations WHERE investigation_id = 'INV-UNIT-2'").get();
      const parsed = JSON.parse(row.findings_json);
      assert.equal(parsed.enrichment?.hinglishDebrief, "Preserved enrichment sentinel", "Enrichment must be preserved across finalize");
      assert.ok(parsed.specialistSummaries?.RISK_OFFICER, "Expected specialistSummaries keyed by roleId RISK_OFFICER");

      const ragRes = hybridRagSearch("STRAT_UNIT_LOSS FALSE_BREAKOUT NIFTY guard", {
        namespaces: ["verified_knowledge"],
        topK: 3,
        autoSyncCode: false,
      });
      assert.ok(ragRes.hits.some((h) => h.chunkId === "verified_knowledge:guard_INV-UNIT-2"), "Mistake guard must be indexed in verified RAG");

      const topic = selectGoalDrivenResearchTopic({ recentResearchTopics: [], researchCursor: 0 });
      assert.equal(topic.source, "PRIORITY_LOSS_QUEUE");
      assert.ok(topic.query.includes("STRAT_UNIT_LOSS"));
    } else {
      const g = persistMistakeGuardToRagAndTracker({
        investigationId: "INV-UNIT-MEM",
        trade: { symbol: "NIFTY", strategyId: "STRAT_UNIT_LOSS", regime: "TRENDING" },
        rootCauseCategory: "FALSE_BREAKOUT",
        summary: "Fallback test",
        similarCount: 2,
      });
      assert.equal(g.ok, true);
      assert.equal(g.severity, "HIGH");
    }
  } finally {
    deleteRagChunk("verified_knowledge:guard_INV-UNIT-2");
    deleteRagChunk("verified_knowledge:guard_INV-UNIT-MEM");
    if (db) {
      for (const id of invIds) {
        try { db.prepare("DELETE FROM wf_loss_investigations WHERE investigation_id = ?").run(id); } catch { /* ignore */ }
      }
      try { db.prepare("DELETE FROM wf_intelligence_ledger WHERE title LIKE '%STRAT_UNIT_LOSS%'").run(); } catch { /* ignore */ }
      try { db.prepare("DELETE FROM wf_jobs WHERE title LIKE '%STRAT_UNIT_LOSS%'").run(); } catch { /* ignore */ }
      try { db.prepare("DELETE FROM wf_meta WHERE key = 'priority_research_queue'").run(); } catch { /* ignore */ }
    }
  }
});

test("Offline deepDomainInternetResearch produces distilled knowledgeCard and indexes RAG", async () => {
  const query = "NIFTY options VIX breakout filter unit check";
  const out = await deepDomainInternetResearch({
    query,
    roleId: "MACRO_NEWS_ANALYST",
    maxSources: 2,
    fetchPages: false,
    offline: true,
    synthesize: true,
    goalContext: "Unit test goal-driven synthesis",
  });
  try {
    assert.equal(out.ok, true);
    assert.equal(out.offline, true);
    assert.ok(out.knowledgeCard?.ok, "Expected synthesized knowledgeCard");
    assert.ok(out.knowledgeCard.takeaways.length >= 1);
    assert.ok(out.knowledgeCard.id.startsWith("synth_"));
  } finally {
    if (out?.knowledgeCard?.id) {
      deleteRagChunk(`${out.knowledgeCard.namespace}:${out.knowledgeCard.id}`);
    }
    const db = getWorkforceDb();
    if (db) {
      try { db.prepare("DELETE FROM wf_intelligence_ledger WHERE title LIKE 'Research: NIFTY options VIX breakout filter unit check%'").run(); } catch { /* ignore */ }
    }
  }
});

test("Shadow paper trader opens/trails/closes with real charges, triggers loss study, and grades signal outcomes", () => {
  const db = getWorkforceDb();
  const createdTradeIds = [];
  const createdOutcomeIds = [];
  const ragId = "verified_knowledge:unit_shadow_guard_fb";
  try {
    upsertKnowledgeDocument({
      id: "unit_shadow_guard_fb",
      namespace: "verified_knowledge",
      sourcePath: "tests/shadow",
      kind: "MISTAKE_GUARD",
      text: "Unit shadow test guard feedback chunk for NIFTY options volume check.",
      verified: true,
      qualityScore: 0.7,
    });

    // Must refuse unverified option signal
    const refused = openShadowPaperTradeFromSignal({
      symbol: "NIFTY",
      action: "BUY CE",
      liveOptionVerified: false,
      entryHigh: 150,
      stopLoss: 130,
      target1: 185,
      lotSize: 65,
    });
    assert.equal(refused.ok, false);
    assert.equal(refused.skipped, true);

    // Opens verified virtual trade
    const opened = openShadowPaperTradeFromSignal({
      symbol: "NIFTY",
      action: "BUY CE",
      contract: "NIFTY 24500 CE",
      liveOptionVerified: true,
      entryLow: 148,
      entryHigh: 150,
      stopLoss: 130,
      target1: 185,
      target2: 210,
      lotSize: 65,
      regime: "TRENDING",
      matchedStrategy: { strategyId: "STRAT_UNIT_SHD" },
      matchedMistakeGuards: [{ id: ragId }],
    });
    assert.equal(opened.ok, true);
    assert.equal(opened.opened, true);
    assert.equal(opened.paperOnly, true);
    createdTradeIds.push(opened.tradeId);

    // Mark-to-market past T1 moves SL to breakeven
    const mtm = updateOpenShadowTrades({
      optionChainMap: { NIFTY: { rows: [{ strike: 24500, ce_ltp: 190 }] } },
      triggerLossStudy: false,
    });
    assert.equal(mtm.updated[0]?.stopLoss, 150);

    // Close at Target 2 profit with realistic charges
    const closed = closeShadowPaperTrade(opened.tradeId, { exitPrice: 212, exitReason: "TARGET2_HIT", triggerLossStudy: false });
    assert.equal(closed.ok, true);
    assert.ok(closed.trade.chargesRs > 0, "Expected realistic NSE charges deducted");
    assert.ok(closed.trade.netPnl > 0);
    assert.equal(closed.trade.netPnl, Number((closed.trade.grossPnl - closed.trade.chargesRs).toFixed(2)));

    // Record & grade pending TRAP_SAVED outcome + verify RAG feedback runs
    const nowMs = Date.now();
    const rec = recordPendingSignalOutcome({
      symbol: "NIFTY",
      action: "WATCH CE",
      contract: "NIFTY 24500 CE",
      regime: "SIDEWAYS",
      spot: 24500,
      matchedMistakeGuards: [{ id: ragId }],
    }, { gradeDelayMs: 0, nowMs, dedupeWindowMs: 0 });
    assert.equal(rec.ok, true);
    createdOutcomeIds.push(rec.outcomeId);

    const graded = gradePendingSignalOutcomes({
      marketSnap: { indices: [{ symbol: "NIFTY", last: 24350 }] }, // -0.61% against CE -> TRAP_SAVED
      nowMs: nowMs + 1000,
    });
    assert.ok(graded.graded.some((g) => g.outcomeId === rec.outcomeId && g.grade === "TRAP_SAVED"));

    const fb = recordRagOutcomeFeedback([ragId], { helpful: true });
    assert.equal(fb.updated, 1);

    const snap = getShadowTradingSnapshot({ limit: 10 });
    assert.equal(snap.paperOnly, true);
    assert.ok(snap.closedCount >= 1);
  } finally {
    deleteRagChunk(ragId);
    if (db) {
      for (const tid of createdTradeIds) {
        try { db.prepare("DELETE FROM wf_shadow_trades WHERE trade_id = ?").run(tid); } catch { /* ignore */ }
        try { db.prepare("DELETE FROM wf_intelligence_ledger WHERE summary LIKE ? OR evidence_refs_json LIKE ?").run(`%${tid}%`, `%${tid}%`); } catch { /* ignore */ }
      }
      for (const oid of createdOutcomeIds) {
        try { db.prepare("DELETE FROM wf_signal_outcomes WHERE outcome_id = ?").run(oid); } catch { /* ignore */ }
        try { db.prepare("DELETE FROM wf_intelligence_ledger WHERE evidence_refs_json LIKE ?").run(`%${oid}%`); } catch { /* ignore */ }
      }
    }
  }
});

test("Devil's Advocate, Alert Dispatcher, Weak-Bucket Rehab, RAG 14-day decay, and EOD Report Card", async () => {
  const brief = await generateLiveMarketTradeBrief({ symbol: "NIFTY", force: false, useLlm: false });
  assert.ok(brief.devilsAdvocate, "Expected Devil's Advocate Risk Officer object");
  assert.equal(brief.devilsAdvocate.roleId, "RISK_OFFICER");
  assert.ok(["HIGH", "MEDIUM", "LOW"].includes(brief.devilsAdvocate.riskLevel));
  assert.ok(brief.devilsAdvocate.counterReasons.length >= 1);

  const alertRes = await dispatchTradeAlert({
    title: "Unit test alert",
    body: "Advisory test only",
    symbol: "NIFTY",
    action: "TEST",
    dedupeKey: `unit_alert_${Date.now()}`,
    dryRun: true,
  });
  assert.equal(alertRes.ok, true);
  assert.equal(alertRes.status, "DRY_RUN");
  const alertStatus = getAlertChannelStatus();
  assert.equal(typeof alertStatus.telegramConfigured, "boolean");

  // 14-day stale unverified research decay preserves verified_knowledge
  const staleId = "internet_research:unit_stale_14d";
  const verId = "verified_knowledge:unit_keep_ver";
  try {
    upsertKnowledgeDocument({
      id: "unit_stale_14d",
      namespace: "internet_research",
      sourcePath: "https://example.com/old",
      kind: "WEB_RESEARCH",
      text: "Old unverified market rumor that should expire after 14 days automatically.",
      verified: false,
      qualityScore: 0.5,
    });
    upsertKnowledgeDocument({
      id: "unit_keep_ver",
      namespace: "verified_knowledge",
      sourcePath: "workforce/loss_guard/keep",
      kind: "MISTAKE_GUARD",
      text: "Verified mistake guard rule that must NEVER be expired by age decay.",
      verified: true,
      qualityScore: 0.9,
    });
    const req = createRequire(import.meta.url);
    const { DatabaseSync } = req("node:sqlite");
    const ragDbPath = path.resolve(process.cwd(), "data", "shards", "rag_vectors.db");
    if (fs.existsSync(ragDbPath)) {
      const ragDb = new DatabaseSync(ragDbPath);
      const oldIso = new Date(Date.now() - 20 * 86_400_000).toISOString();
      ragDb.prepare("UPDATE rag_chunks SET updated_at = ? WHERE chunk_id = ?").run(oldIso, staleId);
      ragDb.prepare("UPDATE rag_chunks SET updated_at = ? WHERE chunk_id = ?").run(oldIso, verId);
      const enh = auditAndEnhanceRagStore({ pruneStaleFiles: false, maxResearchAgeDays: 14 });
      assert.ok(enh.expiredResearchPruned >= 1, "Expected stale unverified research to be pruned");
      const stillVer = ragDb.prepare("SELECT chunk_id FROM rag_chunks WHERE chunk_id = ?").get(verId);
      assert.ok(stillVer, "Verified mistake guard must NOT be expired");
      ragDb.close();
    }
  } finally {
    deleteRagChunk(staleId);
    deleteRagChunk(verId);
  }

  const rehab = runWeakBucketRehabScan({
    maxCandidatesPerBucket: 4,
    customCandlesBySymbol: {
      BANKNIFTY: makeCandles(160, { startPrice: 51000, drift: 0.4 }),
    },
  });
  assert.equal(rehab.ok, true);
  assert.ok(Array.isArray(rehab.buckets));

  const eod = generateEodReportCard({ dateIst: "2026-12-26", broadcast: false });
  assert.equal(eod.ok, true);
  assert.equal(eod.paperOnly, true);
  assert.ok(eod.summaryHinglish.includes("EOD Report"));

  const db = getWorkforceDb();
  if (db) {
    try {
      db.prepare("DELETE FROM wf_intelligence_ledger WHERE title LIKE 'EOD Report Card%' OR title LIKE 'Weak Bucket Rehab%' OR title LIKE 'Brief: NIFTY%' OR title LIKE 'NIFTY %' AND created_at > ?")
        .run(new Date(Date.now() - 15_000).toISOString());
    } catch { /* ignore */ }
  }
});
