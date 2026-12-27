---
name: tdd-and-verification
description: Red-green-refactor TDD and strict Verification-Before-Completion — never claim work is done without fresh passing command output.
triggers: test, tdd, verify, verification, build, lint, audit, feature, implement, upgrade, refactor
roles: BACKEND_DEVELOPER, FRONTEND_DEVELOPER, BACKTEST_ENGINEER, ML_SCIENTIST, QA_SECURITY_REVIEWER
source: obra/superpowers
---

# TDD & Verification Before Completion

1. **Write or Identify the Test First**: Define the exact pass/fail behavior and safety invariants before editing production code.
2. **Minimal Implementation**: Write the cleanest minimal change inside isolated scope (isolated Git worktree when mutating code autonomously).
3. **Fresh Verification Evidence**: Always run real verification commands after the final edit:
   - Frontend: `vitest run`, `vite build`, targeted `oxlint`
   - Backend: `npm run audit` (`0 FAIL`) and `npm test` (`0 FAIL`)
4. **Honest Reporting**: Quote exact pass/fail counts and never claim "fixed" or "ready" on stale runs or assumptions.
