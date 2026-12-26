# Strategy & Autonomous Company Implementation Backlog

Updated: 2026-12-26 on branch `feature/autonomous-ai-company-v2`.

## Completed & Verified

| ID | Status | Scope | Verification |
| --- | --- | --- | --- |
| AUD-01 | COMPLETED AND VERIFIED | End-to-end trading bot audit & synced docs | Root `docs/` + `nse-dashboard/docs/` |
| INF-01 | COMPLETED AND VERIFIED | `.gitmodules` (4 exact submodule URLs) + CI triggers on `feature/**` | `git submodule status` + `.github/workflows/ci.yml` |
| RISK-01 | COMPLETED AND VERIFIED | Fail-closed live option evidence gate (`validateLiveOptionEvidence`) + dynamic lot sizes | `system_audit.mjs` (26 PASS / 0 FAIL) |
| RISK-02 | COMPLETED AND VERIFIED | Fail-closed `RISK_OFFICER` veto + runtime `enforceRoleToolPermission()` | `engineering_agent.test.mjs` (17/17 suite PASS) |
| ENG-01 | COMPLETED AND VERIFIED | Workforce -> Engineering worktree bridge, specialist routing, file locks, bounded 4-attempt repair, cross-platform `path.join` | Stage 4-6 E2E + v2 test PASS |
| ENG-02 | COMPLETED AND VERIFIED | AI quota/credit checkpoint (`WAITING_AI_QUOTA`), `/api/workflow/pending`, `/api/workflow/continue-all`, `WorkflowContinuationBanner`, `localStorage` persistence & SSE auto-reconnect | Backend tests + Vitest (7/7 PASS) |
| RAG-01 | COMPLETED AND VERIFIED | Hybrid Vector + BM25 RAG DB (`node:sqlite` WAL + 256-dim vectors + RRF fusion) + `/api/rag/*` | `engineering_agent.test.mjs` PASS |
| TST-01 | COMPLETED AND VERIFIED | Honest testing (`NOT_VERIFIED` for missing binaries/tests/files) + Python checks | `testing_tools.js` verified in test suite |
| DEP-01 | COMPLETED AND VERIFIED | Deployment `sourceTreeHash`, uncommitted flag, HTTP health probe & rollback alerts | `deployment_manager.js` verified |
| ML-01 | COMPLETED AND VERIFIED | Chronological walk-forward (non-blind 85%) + post-freeze sealed blind holdout (newest 15%) in `ml_service/trainer.py` | `test_ml_service.py` (4/4 PASS) |
| ML-02 | COMPLETED AND VERIFIED | Real Python `/quant-signal` wired in `global_signal_engine.js` (removed fake `0.5`/AUC-as-probability) | `global_signal_engine.js` + backend test PASS |
| BT-01 | COMPLETED AND VERIFIED | `strategy_contract.js` v2.0.0: causal execution, costs, spread/loss/cooldown guards, exchange close square-off, breakdowns, SHA-256 manifest, `historical_vault` dedup loader, walk-forward + blind | `strategy_engine.test.mjs` (7/7 PASS) |
| LIB-01 | COMPLETED AND VERIFIED | 54-strategy registry (`STRAT_01`..`STRAT_54`), exchange calendars (`NSE_BSE`, `US_EQUITY`, `UK_LSE`), causal `indicators.js`, version/rollback store | `strategy_engine.test.mjs` (7/7 PASS) |
| INT-01 | COMPLETED AND VERIFIED | Strategy Intelligence Engine (`SELECT`/`WAIT`, conflict -> `WAIT`, no score-averaging probability) | `strategy_engine.test.mjs` PASS |
| AGT-01 | COMPLETED AND VERIFIED | `runAgentStrategyImprovementCycle` (author!=reviewer, non-destructive version, walk-forward + blind comparison, rollback) | `strategy_engine.test.mjs` PASS |
| UI-01 | COMPLETED AND VERIFIED | 54-Strategy Lab tab, `WorkflowContinuationBanner`, live Strategy Lab/Eng Floor 3D boards, enriched Employee Inspector, zero `<input>`/`<form>` policy | `oxlint` 0 errors, Vitest 7/7, Vite build PASS |

## Remaining / Open Backlog

| ID | Priority | Status | Next Work |
| --- | --- | --- | --- |
| VAL-01 | P1 | IMPLEMENTED BUT NOT VERIFIED | Run full 2Y `historical_vault` walk-forward + blind holdout benchmark across all 46 enabled strategies (NIFTY, BANKNIFTY, SENSEX) and persist ranked leaderboard |
| PLAY-01 | P1 | WARN (PRE-EXISTING) | Investigate & improve negative 2Y Vault playbook buckets: `NIFTY.TRENDING` (₹-5270.15), `BANKNIFTY.TRENDING` (₹-4359.39), `BANKNIFTY.EXPIRY` (₹-835.35) |
| DATA-01 | P1 | BLOCKED BY DATA/API | Connect verified tick/DOM/order-flow, historical OI/IV, gamma, and timestamped news feeds to unlock the 8 `DATA_UNAVAILABLE` strategies |
| ML-03 | P2 | IMPLEMENTED BUT NOT VERIFIED | Add probability calibration (Platt/isotonic) & live drift monitoring on top of `/quant-signal` predictions |
| CI-01 | P2 | READY FOR REMOTE | Confirm GitHub Actions CI passes on pushed `feature/autonomous-ai-company-v2` branch before opening PR for human review |
| UI-02 | P2 | OPTIONAL POLISH | Clean up 25 pre-existing `oxlint` warnings (React Compiler / `exhaustive-deps`) and split large Vite chunk (>500 kB) |
