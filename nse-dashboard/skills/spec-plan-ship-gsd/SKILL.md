---
name: spec-plan-ship-gsd
description: Spec-driven Research -> Plan -> Execute -> Verify -> Ship workflow using persistent anti-context-rot artifacts (STATE.md, CONTEXT.md, continue-here.md).
triggers: plan, spec, roadmap, architecture, phase, resume, continue, checkpoint, context, milestone, ship
roles: CHIEF_ORCHESTRATOR, SOFTWARE_ARCHITECT, GITOPS_RELEASE_ENGINEER, DATA_ENGINEER
source: open-gsd/gsd-core
---

# Spec -> Plan -> Execute -> Verify -> Ship (GSD)

Prevent context rot and session amnesia across long autonomous workflows:

1. **Sync State First**: Read `data/planning/STATE.md`, `CONTEXT.md`, and `continue-here.md` before starting multi-step work.
2. **Bounded Plan**: Write explicit files, acceptance criteria, and invariants before modifying code.
3. **Execute with Checkpoints**: Save checkpoint state after each milestone or AI-quota interruption.
4. **Verify & Update Artifacts**: Run verification suites, then refresh `STATE.md` and `continue-here.md` with exact completed vs. remaining work.
5. **Safe Shipping**: Keep `main` protected — use feature branches / isolated worktrees and PR verification gates.
