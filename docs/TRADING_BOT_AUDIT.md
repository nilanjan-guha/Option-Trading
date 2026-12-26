# Trading Bot Audit

## Scope and Verified Status

Audit updated: 2026-12-26 on branch `feature/autonomous-ai-company-v2` (branched from `feature/office-building-nav-learning` at `0de0fdf`).
Verification runs passed locally:
- Backend Node tests (`nse-dashboard npm test`): **17/17 PASS** (0 fail, 0 skipped)
- Python ML tests (`ml_service/tests`): **4/4 PASS** (0 fail)
- Client `oxlint`: **0 errors** (25 pre-existing warnings)
- Client Vitest (`nse-dashboard/client npm test`): **7/7 PASS**
- Client Vite production build: **PASS** (`1.94s`)
- System audit (`nse-dashboard npm run audit`): **26 PASS / 0 FAIL / 3 WARN** (pre-existing negative 2Y Vault buckets: `NIFTY.TRENDING` ₹-5270.15, `BANKNIFTY.TRENDING` ₹-4359.39, `BANKNIFTY.EXPIRY` ₹-835.35)

Note: passing unit/audit fixtures do NOT prove live profitability or replace live broker validation.

## End-to-End Execution Flow

1. **Market Data Ingestion**: `nse-dashboard/src/server.js` scans `NIFTY`, `BANKNIFTY`, and `SENSEX` via Upstox live candles/option chain (with `fetchedAt` timestamps) and Yahoo fallbacks.
2. **Indicators & Session Calendars**: `nse-dashboard/src/indicators.js` provides causal technical/SMC/pattern indicators; `nse-dashboard/src/session_calendars.js` isolates `NSE_BSE` (IST), `US_EQUITY` (ET), and `UK_LSE` (London) clocks.
3. **Live Scanner + Fail-Closed Option Gate**: `nse-dashboard/src/strategy.js` keeps 5m closed-candle confirmation, stale guards, and `validateLiveOptionEvidence()` (requires contract key, valid expiry, strike, lot size, fresh live premium, bid/ask, liquidity, and valid entry/SL/target RR).
4. **54-Strategy Library & Contract**: `nse-dashboard/src/strategy_catalog.js` registers all 54 canonical strategies (`STRAT_01`..`STRAT_54`): 46 OHLCV/session-enabled evaluators and 8 explicitly blocked by unavailable live/historical feeds (`DATA_UNAVAILABLE`). `nse-dashboard/src/strategy_contract.js` (`BACKTEST_ENGINE_VERSION = "2.0.0"`) executes reproducible backtests, disjoint `TRAIN`/`VAL`/`BLIND` `historical_vault` loads (with timestamp deduplication), expanding walk-forward + sealed blind holdout, slippage/brokerage, spread/daily-loss/consecutive-loss guards, and exchange-local intraday square-off.
5. **Strategy Intelligence & Selection**: `nse-dashboard/src/workforce/strategy_intelligence.js` classifies regime, rejects conflicting LONG vs SHORT triggers with `WAIT`, blocks `VIX >= 25`, never averages heuristic scores as probabilities, and attaches `calibratedProbability` only when backed by a fresh real ML `/quant-signal`.
6. **Python ML Service**: `ml_service/trainer.py` runs expanding walk-forward strictly inside the non-blind 85% window and evaluates the untouched newest 15% blind holdout post-freeze (`profitFactor`, `expectancyPct`, `maxDrawdownPct`, `byRegime`). `ml_service/quant_signal_engine.py` serves `/quant-signal`.
7. **Global Signal Engine**: `nse-dashboard/src/workforce/global_signal_engine.js` calls Python `/quant-signal` (never substitutes `0.5` or AUC for probability), reads dynamic lot sizes from strategy config, labels heuristic conviction honestly (`HEURISTIC_SCORE`), and downgrades BUY to `SETUP_PENDING`/`WAIT` when live option evidence is incomplete.
8. **Risk Officer Fail-Closed Veto**: `nse-dashboard/src/workforce/permissions.js` enforces runtime tool permissions (`enforceRoleToolPermission`) and fail-closed `evaluateRiskOfficerVeto` (missing candidateConfig/metrics, VIX >= 25, consecutive loss limit).
9. **Workforce <-> Engineering Command Center Bridge**: `nse-dashboard/src/workforce/worker_runtime.js` and `chief_orchestrator.js` connect specialist coding roles (`Builder`, `Pixel`, `Forge`, `Neuron`, `Schema`) to isolated Git worktree tasks (`execution_runner.js`, `developer_agent.js` with bounded 4-attempt repair, file locks, `WAITING_AI_QUOTA` checkpoints, cross-platform `path.join`), independent `Hawk` review, and `Shipper` PR preparation.
10. **Hybrid Vector + BM25 RAG DB**: `nse-dashboard/src/agent_platform/repository/vector_rag_store.js` stores 256-dim dense vectors + BM25 lexical search with RRF fusion in `node:sqlite` WAL (`data/shards/rag_vectors.db`).
11. **Honest Testing & Hardened Deployments**: `testing_tools.js` returns `{ ok: false, status: "NOT_VERIFIED" }` for missing targets/binaries/tests (never fake PASS), supports Python/TS/TSX checks. `deployment_manager.js` records `sourceTreeHash`, uncommitted flag, HTTP `/api/health` probe, and failure/rollback alerts.
12. **3D Office & Continuation UI**: `VirtualAgentWorld.jsx`, `OfficeArchitecture.jsx`, `EngineeringStudioCanvas.jsx`, and `WorkforceCommandPanels.jsx` expose all 6 tabs (including `54-Strategy Lab`), `WorkflowContinuationBanner` (AI credit checkpoint recovery + `Continue What's Left` + new `buildId` refresh alert), `localStorage` persistence, exponential-backoff reconnect on both SSE streams, live Strategy Lab/Eng Floor boards, and zero `<input>`/`<form>` elements.

## Feature Classification Table

| Capability | Status | Evidence |
| --- | --- | --- |
| Live option evidence fail-closed gate | COMPLETED AND VERIFIED | `strategy.js` + `system_audit.mjs` (26 PASS / 0 FAIL) |
| Workforce -> Engineering worktree bridge & file locks | COMPLETED AND VERIFIED | `worker_runtime.js`, `chief_orchestrator.js`, `execution_runner.js`, Stage 4-6 E2E + v2 test pass |
| Runtime role permissions enforcement | COMPLETED AND VERIFIED | `enforceRoleToolPermission()` tested in `engineering_agent.test.mjs` |
| Fail-closed Risk Officer veto | COMPLETED AND VERIFIED | `evaluateRiskOfficerVeto()` tested for missing evidence & VIX >= 25 |
| AI quota/credit checkpoint & continuation UI | COMPLETED AND VERIFIED | `TASK_STATES.WAITING_AI_QUOTA`, `/api/workflow/pending`, `/api/workflow/continue-all`, `WorkflowContinuationBanner` Vitest |
| Hybrid Vector + BM25 RAG DB | COMPLETED AND VERIFIED | `vector_rag_store.js` tested in `engineering_agent.test.mjs` + `/api/rag/*` |
| 54-strategy registry & version/rollback control | COMPLETED AND VERIFIED | `strategy_catalog.js` (54/54 valid contracts, author!=reviewer, rollback verified) |
| Reproducible backtester v2.0.0 & real `historical_vault` loader | COMPLETED AND VERIFIED | `strategy_contract.js` + `strategy_engine.test.mjs` (7/7 pass, timestamp dedup verified) |
| Strategy Intelligence (`SELECT` / `WAIT`) | COMPLETED AND VERIFIED | `strategy_intelligence.js` + unit tests (no fake probability, VIX/conflict gates) |
| ML walk-forward + post-freeze blind holdout | COMPLETED AND VERIFIED | `ml_service/trainer.py` + `test_ml_service.py` (4/4 pass) |
| Honest testing (`NOT_VERIFIED` on missing targets) | COMPLETED AND VERIFIED | `testing_tools.js` verified with missing file + real Python unittest execution |
| Deployment `sourceTreeHash` & HTTP health probe | COMPLETED AND VERIFIED | `deployment_manager.js` tested in `engineering_agent.test.mjs` |
| `.gitmodules` & `feature/**` CI trigger | COMPLETED AND VERIFIED | `.gitmodules` (4 exact remotes), `.github/workflows/ci.yml` |
| Live news/tick/DOM/IV/gamma/historical OI feeds | BLOCKED BY DATA/API | 8 strategies (`STRAT_39`, `40`, `43`, `44`, `47`, `49`, `50`, `53`) honestly return `DATA_UNAVAILABLE` |
| Live broker execution / auto-deploy / auto-merge | NOT ENABLED (BY DESIGN) | Explicitly gated on human approval & operator auth |
| Full multi-year live-profitability validation of all 46 strategies | IMPLEMENTED BUT NOT VERIFIED | Backtest engine ready; running & tuning all 46 across full 2Y vault requires dedicated research run |
