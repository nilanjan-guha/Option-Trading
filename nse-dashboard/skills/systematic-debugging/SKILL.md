---
name: systematic-debugging
description: 4-phase root-cause debugging before writing any fix — reproduce, isolate exact failing line, test one hypothesis, apply minimal fix with regression test.
triggers: debug, bug, error, crash, fail, failing, glitch, broken, fix, trace, exception, regression
roles: SOFTWARE_ARCHITECT, BACKEND_DEVELOPER, FRONTEND_DEVELOPER, SRE_MONITOR, QA_SECURITY_REVIEWER
source: obra/superpowers
---

# Systematic Debugging

Never guess or stack blind patches. Follow all 4 phases strictly:

1. **Reproduce & Read Evidence**: Capture the exact error text, stack trace, HTTP status, or failing test name. Read the actual source lines involved.
2. **Isolate Root Cause**: Narrow to the single file, line, and data contract mismatch causing the failure (check imports, types, SQLite columns, async races, and env flags).
3. **Single-Hypothesis Fix**: Form one falsifiable hypothesis. Apply the smallest reversible edit that fixes the root cause without weakening safety gates or tests.
4. **Regression Proof**: Re-run the exact failing test plus adjacent checks (`npm run audit` / `npm test` / `vitest run`) and confirm 0 failures.
