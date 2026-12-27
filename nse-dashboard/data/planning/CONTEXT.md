# Persistent CONTEXT & Hard Invariants

## Non-Negotiable Safety Rules
- Advisory / Virtual Shadow Paper Only — NEVER execute real-money broker orders.
- Fail closed (`WAIT` / `SETUP_PENDING`) on missing live option quotes, spreads, expiry, or extreme VIX (`>= 25`).
- Sealed 15% blind holdout & independent reviewer (`proposerRoleId !== reviewerRoleId`) on strategy changes.
- Zero `<input>` or `<form>` elements in AI Hub / 3D Studio UI panels.
- Zero hardcoded secrets; keep `.env` and `data/` untracked.

## Installed Agent Skills (7)
- **obscura-web-research** (h4ckf0r0day/obscura): Headless JS-rendered documentation & web research via the local Obscura browser (`browse_web_obscura`, `fetchSafeDomainDocument`, `deepDomainInternetResearch`).
- **severity-code-review** (coderabbitai/skills): Severity-grouped code & security diff audit (CRITICAL, HIGH, MEDIUM, LOW) enforcing secrets hygiene, zero-input AI Hub UI, and trading safety invariants.
- **skill-discovery-router** (sickn33/agentic-awesome-skills): Local SKILL.md catalog discovery, role/trigger matching, and concise execution plan preview before delegating autonomous tasks.
- **spec-plan-ship-gsd** (open-gsd/gsd-core): Spec-driven Research -> Plan -> Execute -> Verify -> Ship workflow using persistent anti-context-rot artifacts (STATE.md, CONTEXT.md, continue-here.md).
- **systematic-debugging** (obra/superpowers): 4-phase root-cause debugging before writing any fix — reproduce, isolate exact failing line, test one hypothesis, apply minimal fix with regression test.
- **tdd-and-verification** (obra/superpowers): Red-green-refactor TDD and strict Verification-Before-Completion — never claim work is done without fresh passing command output.
- **trading-strategy-validation** (option-trading-domain): Disciplined Indian index options strategy validation — causal bars, real NSE charges, walk-forward + sealed 15% blind holdout, fail-closed live option quotes.

## Active Mistake-Prevention Guards (0)
- None recorded yet.
