/**
 * 54-Strategy Library, Exchange Calendars, Backtester, Strategy Intelligence & AI Improvement Tests
 * Run: `npm test` inside `nse-dashboard/`
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  BACKTEST_ENGINE_VERSION,
  compareStrategiesBacktest,
  createStrategyVersion,
  getExecutableStrategy,
  getLocalSessionClock,
  getStrategyById,
  getStrategyCatalog,
  getStrategyCatalogSummary,
  loadVaultCandlesForBacktest,
  reviewStrategyVersion,
  rollbackStrategyVersion,
  runCandleBacktest,
  runWalkForwardBacktest,
  validateStrategyContract,
} from "../src/agent_platform/index.js";
import {
  classifyMarketRegime,
  runAgentStrategyImprovementCycle,
  selectBestStrategyForMarket,
} from "../src/workforce/index.js";

function makeSyntheticCandles(count = 200, { startPrice = 24000, drift = 4, vol = 1000, startIso = "2026-10-01T03:45:00Z" } = {}) {
  const baseMs = Date.parse(startIso);
  const candles = [];
  let px = startPrice;
  for (let i = 0; i < count; i += 1) {
    // 5-minute spacing; alternate gentle waves with trend so indicators trigger deterministically
    const wave = Math.sin(i / 4.5) * 18 + drift;
    const o = px;
    const c = Math.max(100, o + wave);
    const h = Math.max(o, c) + 8 + (i % 5);
    const l = Math.min(o, c) - 8 - (i % 4);
    px = c;
    candles.push({
      ts: new Date(baseMs + i * 5 * 60_000).toISOString(),
      o: Number(o.toFixed(2)),
      h: Number(h.toFixed(2)),
      l: Number(l.toFixed(2)),
      c: Number(c.toFixed(2)),
      v: vol + (i % 7 === 0 ? vol * 1.4 : (i % 3) * 120),
    });
  }
  return candles;
}

test("54-Strategy Library: all STRAT_01..STRAT_54 registered with valid contracts & categories", () => {
  const catalog = getStrategyCatalog();
  const summary = getStrategyCatalogSummary();
  assert.equal(catalog.length, 54, "Expected exactly 54 strategies");
  assert.equal(summary.total, 54);
  assert.equal(summary.executable, 54);

  const ids = new Set();
  for (let i = 1; i <= 54; i += 1) {
    const id = `STRAT_${String(i).padStart(2, "0")}`;
    const s = getStrategyById(id);
    assert.ok(s, `Missing ${id}`);
    assert.ok(!ids.has(id), `Duplicate ${id}`);
    ids.add(id);
    const check = validateStrategyContract(s);
    assert.equal(check.ok, true, `${id} invalid contract: ${check.errors.join("; ")}`);
    assert.ok(Array.isArray(s.markets) && s.markets.includes("US_EQUITY") && s.markets.includes("NSE_BSE"));
  }
  assert.ok(summary.unavailableData >= 5, "Live tick/DOM/OI/IV/gamma strategies must explicitly flag DATA_UNAVAILABLE");
});

test("Exchange-specific session calendars isolate IST, ET, and London timings", () => {
  // 2026-10-01T04:00:00Z = 09:30 IST (NSE open / ORB), 00:00 ET (US off-hours), 05:00 London (UK off-hours)
  const nseMorning = "2026-10-01T04:00:00Z";
  const inClock = getLocalSessionClock(nseMorning, "NSE_BSE");
  const usClock = getLocalSessionClock(nseMorning, "US_EQUITY");
  const ukClock = getLocalSessionClock(nseMorning, "UK_LSE");
  assert.equal(inClock.inSession, true);
  assert.equal(inClock.inOrb, true);
  assert.equal(inClock.timezone, "Asia/Kolkata");
  assert.equal(usClock.inSession, false);
  assert.equal(usClock.timezone, "America/New_York");
  assert.equal(ukClock.inSession, false);
  assert.equal(ukClock.timezone, "Europe/London");

  // 2026-10-01T13:35:00Z = 19:05 IST (NSE closed), 09:35 ET (US open / ORB), 14:35 London (UK afternoon)
  const usOpen = "2026-10-01T13:35:00Z";
  assert.equal(getLocalSessionClock(usOpen, "NSE_BSE").inSession, false);
  assert.equal(getLocalSessionClock(usOpen, "US_EQUITY").inSession, true);
  assert.equal(getLocalSessionClock(usOpen, "US_EQUITY").inOrb, true);
  assert.equal(getLocalSessionClock(usOpen, "UK_LSE").inSession, true);
});

test("Causal evaluator never leaks future bars & live-feed strategies return honest DATA_UNAVAILABLE", () => {
  const baseCandles = makeSyntheticCandles(90);
  const alteredFuture = baseCandles.map((c, i) => (i > 60 ? { ...c, o: c.o * 3, h: c.h * 3, l: c.l * 3, c: c.c * 3 } : c));
  const strat = getExecutableStrategy("STRAT_02"); // EMA Crossover
  const sigA = strat.evaluate(baseCandles, 60, { symbol: "NIFTY", timeframe: "5m", params: strat.parameters });
  const sigB = strat.evaluate(alteredFuture, 60, { symbol: "NIFTY", timeframe: "5m", params: strat.parameters });
  assert.deepEqual(sigA, sigB, "Future candle mutation MUST NOT change signal at bar 60");

  // Footprint / DOM strategy without live order-flow/DOM feed MUST return DATA_UNAVAILABLE
  const domStrat = getExecutableStrategy("STRAT_44");
  const domSig = domStrat.evaluate(baseCandles, 60, { symbol: "NIFTY", timeframe: "1m" });
  assert.equal(domSig.status, "DATA_UNAVAILABLE");
  assert.equal(domSig.side, "WAIT");
});

test("Backtester v2.0.0: reproducibility manifest, costs, breakdowns & disjoint walk-forward + blind holdout", () => {
  assert.equal(BACKTEST_ENGINE_VERSION, "2.0.0");
  const candles = makeSyntheticCandles(240, { drift: 1.5 });
  const strat = getExecutableStrategy("STRAT_01");

  const run1 = runCandleBacktest({ strategy: strat, candles, symbol: "NIFTY", timeframe: "5m", slippageBps: 5, brokeragePerOrder: 20 });
  const run2 = runCandleBacktest({ strategy: strat, candles, symbol: "NIFTY", timeframe: "5m", slippageBps: 5, brokeragePerOrder: 20 });
  assert.equal(run1.ok, true);
  assert.equal(run1.dataset.sha256, run2.dataset.sha256);
  assert.equal(run1.metrics.netPnl, run2.metrics.netPnl, "Backtest MUST be deterministic/reproducible");
  assert.ok(run1.breakdowns && run1.breakdowns.bySymbol && run1.breakdowns.byRegime && run1.breakdowns.bySession);
  assert.equal(run1.engineVersion, "2.0.0");

  // Spread gate blocks entries when spread exceeds limit
  const blockedRes = runCandleBacktest({ strategy: strat, candles, symbol: "NIFTY", timeframe: "5m", spreadPct: 5.0, maxSpreadPct: 1.0 });
  assert.equal(blockedRes.metrics.trades, 0);
  assert.ok(blockedRes.assumptions.blockedSpreadBars > 0);

  // Walk-forward + sealed blind holdout guarantees zero overlap
  const wf = runWalkForwardBacktest({ strategy: strat, candles, symbol: "NIFTY", timeframe: "5m", folds: 3 });
  assert.equal(wf.ok, true);
  assert.equal(wf.validationMethod, "WALK_FORWARD_PLUS_BLIND");
  assert.equal(wf.zeroOverlapGuaranteed, true);
  assert.equal(wf.blindUntouchedDuringTuning, true);
  assert.ok(wf.dataset.nonBlindRows + wf.dataset.blindRows === candles.length);

  // Multi-strategy comparison returns ranked array
  const cmp = compareStrategiesBacktest({
    strategies: [getExecutableStrategy("STRAT_01"), getExecutableStrategy("STRAT_02"), getExecutableStrategy("STRAT_03")],
    candles,
    symbol: "NIFTY",
  });
  assert.equal(cmp.ok, true);
  assert.equal(cmp.compared, 3);
  assert.equal(cmp.ranked.length, 3);
});

test("Strategy Intelligence: regime classification, WAIT on missing/extreme VIX, no fake probability", () => {
  const shortCandles = makeSyntheticCandles(10);
  assert.equal(classifyMarketRegime({ candles: shortCandles }).regime, "INSUFFICIENT_DATA");
  assert.equal(selectBestStrategyForMarket({ candles: shortCandles }).decision, "WAIT");

  const candles = makeSyntheticCandles(100, { drift: 10 });
  assert.equal(classifyMarketRegime({ candles, vix: 26 }).regime, "HIGH_VOL");
  const blockedVix = selectBestStrategyForMarket({ candles, vix: 26 });
  assert.equal(blockedVix.decision, "WAIT");
  assert.match(blockedVix.reason, /VIX/i);

  const normal = selectBestStrategyForMarket({ candles, symbol: "NIFTY", vix: 14 });
  assert.ok(["SELECT", "WAIT"].includes(normal.decision));
  assert.equal(normal.calibratedProbability, null, "Must NOT fabricate calibratedProbability without fresh ML quant signal");

  const withMl = selectBestStrategyForMarket({
    candles,
    symbol: "NIFTY",
    vix: 14,
    mlQuantSignal: { fresh: true, probUp: 0.64 },
  });
  assert.equal(withMl.calibratedProbability, 0.64);
  assert.equal(withMl.probabilitySource, "PYTHON_ML_QUANT_SIGNAL");
});

test("Strategy versioning & AI improvement cycle enforce independent reviewer and rollback", () => {
  const prevEnv = process.env.STRATEGY_VERSIONS_FILE;
  const tmpStore = path.join(os.tmpdir(), `strat_ver_eng_${process.pid}_${Date.now()}.json`);
  process.env.STRATEGY_VERSIONS_FILE = tmpStore;
  try {
    const id = "STRAT_02";
    // Self-approval MUST be blocked
    const selfBlocked = runAgentStrategyImprovementCycle({
      strategyId: id,
      candles: makeSyntheticCandles(160),
      proposerRoleId: "BACKTEST_ENGINEER",
      reviewerRoleId: "BACKTEST_ENGINEER",
    });
    assert.equal(selfBlocked.ok, false);
    assert.equal(selfBlocked.blocked, true);

    // Direct create/review self-approval check
    const created = createStrategyVersion(id, { parameters: { fast: 8, slow: 21 }, authorRoleId: "BACKTEST_ENGINEER", reason: "unit test candidate" });
    assert.equal(created.ok, true);
    const directSelf = reviewStrategyVersion(id, created.version, { reviewerRoleId: "BACKTEST_ENGINEER", approved: true });
    assert.equal(directSelf.ok, false);
    assert.equal(directSelf.blocked, true);

    // Independent review executes cleanly and rollback restores 1.0.0
    const indep = runAgentStrategyImprovementCycle({
      strategyId: id,
      candles: makeSyntheticCandles(180, { drift: 2.0 }),
      symbol: "NIFTY",
      proposerRoleId: "BACKTEST_ENGINEER",
      reviewerRoleId: "QA_SECURITY_REVIEWER",
    });
    assert.equal(indep.ok, true);
    assert.equal(indep.reviewerRoleId, "QA_SECURITY_REVIEWER");

    const rb = rollbackStrategyVersion(id, "1.0.0", "OPERATOR");
    assert.equal(rb.ok, true);
    assert.equal(rb.rolledBackTo, "1.0.0");
  } finally {
    if (prevEnv === undefined) delete process.env.STRATEGY_VERSIONS_FILE;
    else process.env.STRATEGY_VERSIONS_FILE = prevEnv;
    fs.rmSync(tmpStore, { force: true });
  }
});

test("Real historical_vault loader deduplicates overlapping expiry candles and backtests cleanly", () => {
  const vaultDir = path.resolve(process.cwd(), "data", "historical_vault");
  if (!fs.existsSync(vaultDir)) return;
  const loaded = loadVaultCandlesForBacktest("NIFTY", { maxFiles: 3, split: "ALL" });
  assert.equal(loaded.ok, true);
  assert.ok(loaded.candles.length > 50, `Expected >50 vault candles, got ${loaded.candles.length}`);
  const tsSet = new Set(loaded.candles.map((c) => c.ts).filter(Boolean));
  assert.equal(tsSet.size, loaded.candles.filter((c) => c.ts).length, "Vault loader must deduplicate timestamps");
  const bt = runCandleBacktest({
    strategy: getExecutableStrategy("STRAT_01"),
    candles: loaded.candles,
    symbol: "NIFTY",
    timeframe: "5m",
  });
  assert.equal(bt.ok, true);
  assert.equal(bt.status, "COMPLETED");
});

test("Regression: detectFvg causality, weekend/closing calendars, and 20-bar selectBestStrategyForMarket boundary", async () => {
  const { detectFvg } = await import("../src/trading/indicators.js");

  // Build 6 candles where FVG completes only on bar index 5 (bars 3..5: bar[3].h < bar[5].l)
  const bars = [
    { o: 100, h: 102, l: 99, c: 101, v: 10 },
    { o: 101, h: 103, l: 100, c: 102, v: 10 },
    { o: 102, h: 104, l: 101, c: 103, v: 10 },
    { o: 103, h: 105, l: 102, c: 104, v: 10 },
    { o: 105, h: 112, l: 103, c: 111, v: 30 },
    { o: 111, h: 116, l: 110, c: 115, v: 25 },
  ];
  assert.equal(detectFvg(bars, 5), null, "Default detectFvg must not read forming bar i");
  assert.equal(detectFvg(bars, 5, 6, true)?.type, "BULL", "includeCurrent=true should see bar 5 BULL FVG");

  // Saturday in IST must never be inSession
  const satUtc = new Date("2026-12-26T05:30:00Z"); // Saturday 11:00 IST
  assert.equal(getLocalSessionClock(satUtc, "NSE_BSE").inSession, false);
  const usClosing = new Date("2026-12-23T20:10:00Z"); // Wednesday 15:10 ET (US closing window 15:00-15:30)
  assert.equal(getLocalSessionClock(usClosing, "US_EQUITY").inClosing, true);

  // Exactly 20 candles must not throw or access candles[-1]
  const twenty = Array.from({ length: 20 }, (_, i) => ({
    ts: `2026-12-23T0${9 + Math.floor(i / 12)}:${String((i % 12) * 5).padStart(2, "0")}:00+05:30`,
    o: 24500 + i * 2,
    h: 24510 + i * 2,
    l: 24495 + i * 2,
    c: 24505 + i * 2,
    v: 1000,
  }));
  const intel = selectBestStrategyForMarket({ symbol: "NIFTY", market: "NSE_BSE", candles: twenty, vix: 14 });
  assert.ok(intel && typeof intel.decision === "string");
});
