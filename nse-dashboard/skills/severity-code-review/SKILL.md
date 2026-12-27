---
name: severity-code-review
description: Severity-grouped code & security diff audit (CRITICAL, HIGH, MEDIUM, LOW) enforcing secrets hygiene, zero-input AI Hub UI, and trading safety invariants.
triggers: review, diff, audit, security, pr, merge, vulnerability, secret, lint, patch, quality
roles: QA_SECURITY_REVIEWER, SECURITY_AUDITOR, RISK_OFFICER, SOFTWARE_ARCHITECT, GITOPS_RELEASE_ENGINEER
source: coderabbitai/skills
---

# Severity-Grouped Code Review

Audit every code diff systematically and group findings by severity:

- **CRITICAL (Block Merge)**: Hardcoded secrets/API keys, `<input>`/`<form>` tags in AI Hub UI panels, `gemma-4-31b-it` regression, `clearLlmCooldown()` outside `ai_router.js`, or real-money broker auto-execution bypasses.
- **HIGH (Fix Before Shipping)**: Unchecked `JSON.parse` on external input, `eval()`/`new Function()`, shell interpolation risks, or fabricated probabilities/`Math.random()` inside trading signals.
- **MEDIUM (Improve Soon)**: Leftover `console.log` statements in production modules, missing timeout guards, or unbounded caches.
- **LOW (Hygiene)**: Minor formatting, comments, or docstring clarity notes.

Always attach **Verification-Before-Completion** proof (test/audit status) before approving.
