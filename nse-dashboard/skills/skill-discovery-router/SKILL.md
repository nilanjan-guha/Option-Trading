---
name: skill-discovery-router
description: Local SKILL.md catalog discovery, role/trigger matching, and concise execution plan preview before delegating autonomous tasks.
triggers: skill, discover, catalog, route, delegate, orchestrate, workflow, hire, specialist, agent
roles: CHIEF_ORCHESTRATOR, SOFTWARE_ARCHITECT, STRATEGY_RESEARCHER, MACRO_NEWS_ANALYST
source: sickn33/agentic-awesome-skills
---

# Skill Discovery & Routing

1. **Query Local Catalog First**: Match task intent, role specialty, and workflow type against installed `skills/**/SKILL.md` playbooks.
2. **Inject Only Top Relevant Skills**: Select the top 1–2 matching skills to avoid bloating context windows.
3. **Preview Before Execution**: State the selected skill(s), role owner, verification gate, and expected artifact before running complex tasks.
4. **Promote Repeated Wins**: When a new workflow succeeds repeatedly, distill it into a reusable `SKILL.md` playbook and index it into verified RAG.
