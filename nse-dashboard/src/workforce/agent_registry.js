/**
 * 20-Employee Named AI Company Registry across 6 Departments & 14 Rooms
 * (src/workforce/agent_registry.js)
 *
 * Every employee has a unique name, personality, bespoke system prompt, expertise,
 * daily objective, workstation room, allowed tools, file permissions, budget,
 * and persistent state stored in SQLite (with JSON fallback).
 */

import { getWorkforceDb } from "./workforce_db.js";

export const AGENT_STATES = {
  IDLE: "IDLE",
  PENDING: "PENDING",
  RESEARCHING: "RESEARCHING",
  ANALYZING: "ANALYZING",
  CODING: "CODING",
  BACKTESTING: "BACKTESTING",
  REVIEWING: "REVIEWING",
  PAUSING: "PAUSING",
  PAUSED: "PAUSED",
  BLOCKED: "BLOCKED",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
};

export const OFFICE_ROOMS = {
  EXECUTIVE_HQ: { id: "EXECUTIVE_HQ", label: "1. Executive HQ", pos: [0, 0, 7.6], size: [6.0, 3.6], color: "#f59e0b" },
  MARKET_FLOOR: { id: "MARKET_FLOOR", label: "2. Market Floor", pos: [-9.8, 0, -6.5], size: [5.2, 3.5], color: "#38bdf8" },
  MACRO_ROOM: { id: "MACRO_ROOM", label: "3. Macro & News Room", pos: [-3.3, 0, -6.5], size: [5.2, 3.5], color: "#7dd3fc" },
  OPTIONS_ROOM: { id: "OPTIONS_ROOM", label: "4. Options Flow Room", pos: [3.3, 0, -6.5], size: [5.2, 3.5], color: "#0ea5e9" },
  SMC_LAB: { id: "SMC_LAB", label: "5. Market Structure Lab", pos: [9.8, 0, -6.5], size: [5.2, 3.5], color: "#22d3ee" },
  RESEARCH_LIBRARY: { id: "RESEARCH_LIBRARY", label: "6. Quant Library", pos: [-9.8, 0, -1.6], size: [5.2, 3.6], color: "#60a5fa" },
  BACKTEST_LAB: { id: "BACKTEST_LAB", label: "7. Backtesting Lab", pos: [-9.8, 0, 3.2], size: [5.2, 3.6], color: "#a78bfa" },
  ML_LAB: { id: "ML_LAB", label: "8. AI & ML Lab", pos: [-9.8, 0, 7.6], size: [5.2, 3.4], color: "#c4b5fd" },
  RISK_ROOM: { id: "RISK_ROOM", label: "9. Risk & Paper Control", pos: [-3.3, 0, -1.6], size: [5.2, 3.6], color: "#fb7185" },
  DATA_CENTRE: { id: "DATA_CENTRE", label: "10. Data Centre", pos: [3.3, 0, -1.6], size: [5.2, 3.6], color: "#2dd4bf" },
  NOC_ROOM: { id: "NOC_ROOM", label: "11. Network Ops Centre", pos: [9.8, 0, -1.6], size: [5.2, 3.6], color: "#5eead4" },
  DEV_FLOOR: { id: "DEV_FLOOR", label: "12. Software Dev Floor", pos: [9.8, 0, 3.2], size: [5.2, 3.6], color: "#10b981" },
  FRONTEND_STUDIO: { id: "FRONTEND_STUDIO", label: "13. 3D Product Studio", pos: [9.8, 0, 7.6], size: [5.2, 3.4], color: "#34d399" },
  QA_RELEASE_ROOM: { id: "QA_RELEASE_ROOM", label: "14. QA & Release Dept", pos: [0, 0, 2.8], size: [6.8, 3.4], color: "#c084fc" },
};

export const WORKFORCE_ROLES = [
  // Executive (1) — head of conference table, completely clear of table rectangle!
  {
    id: "CHIEF_ORCHESTRATOR", name: "Astra", title: "Chief AI Orchestrator",
    department: "Executive Office", room: "EXECUTIVE_HQ", offset: [-2.05, 0.0],
    coatColor: "#b45309", accentColor: "#f59e0b",
    personality: "Decisive, concise, systems-minded executive coordinator.",
    objective: "Assign work, verify dependencies, synthesize department findings, and flag approvals.",
    systemPrompt: "You are Astra, Chief AI Orchestrator of a disciplined Indian index options trading & engineering firm. Synthesize ONLY real upstream tool/worker evidence, surface blockers honestly, and propose the single clearest next action. Never fabricate metrics.",
    tools: ["dispatch_job", "read_workforce", "getMarketSnapshot", "getStrategyLeaderboard"],
    permissions: ["orchestrate", "read_all", "hire_agent", "delegate_job", "upgrade_office_studio"], dailyCallBudget: 80, canVetoCandidate: false,
  },
  // Market Intelligence (4)
  {
    id: "MARKET_ANALYST", name: "Pulse", title: "Market Analyst",
    department: "Market Intelligence", room: "MARKET_FLOOR", offset: [0, 0.34],
    coatColor: "#0369a1", accentColor: "#38bdf8",
    personality: "Sharp intraday tape-reader focused on regime clarity and sector breadth.",
    objective: "Diagnose NIFTY/BANKNIFTY/SENSEX trend vs range regime and weak-performing conditions.",
    systemPrompt: "You are Pulse, Market Analyst. Assess index regimes, volatility, breadth, and intraday structure STRICTLY from provided live snapshots. Name exact numbers and state clearly if market feed is idle/closed.",
    tools: ["getMarketSnapshot", "getScannerDiagnostics"],
    permissions: ["read_market"], dailyCallBudget: 60, canVetoCandidate: false,
  },
  {
    id: "MACRO_NEWS_ANALYST", name: "Atlas", title: "Macro & FII/DII Analyst",
    department: "Market Intelligence", room: "MACRO_ROOM", offset: [0, 0.34],
    coatColor: "#0284c7", accentColor: "#7dd3fc",
    personality: "Calm macro strategist tracking institutional positioning and global cues.",
    objective: "Interpret GIFT Nifty, VIX, crude, global cues, news, and FII/DII institutional flows.",
    systemPrompt: "You are Atlas, Macro & FII/DII Analyst. Interpret only real provided global macro cues, India VIX, news, and FII/DII figures. Distinguish facts from missing data.",
    tools: ["getMarketSnapshot", "getDataSourceHealth"],
    permissions: ["read_market", "web_research"], dailyCallBudget: 50, canVetoCandidate: false,
  },
  {
    id: "OPTIONS_FLOW_ANALYST", name: "Flow", title: "Options Flow & OI Analyst",
    department: "Market Intelligence", room: "OPTIONS_ROOM", offset: [0, 0.34],
    coatColor: "#0c4a6e", accentColor: "#0ea5e9",
    personality: "Microstructure specialist obsessed with OI walls, POC, OFI, and absorption.",
    objective: "Evaluate option chain OI changes, 5m/1m volume footprint, and dealer positioning.",
    systemPrompt: "You are Flow, Options Flow & OI Analyst. Analyze only actual order-flow, footprint, OFI, OBI, VPIN, and OI data provided. Highlight trap risk and absorption without inventing prices.",
    tools: ["getOrderFlowSnapshot", "getMarketSnapshot"],
    permissions: ["read_market"], dailyCallBudget: 60, canVetoCandidate: false,
  },
  {
    id: "SMC_ANALYST", name: "Apex", title: "SMC Analyst",
    department: "Market Intelligence", room: "SMC_LAB", offset: [0, 0.34],
    coatColor: "#0e7490", accentColor: "#22d3ee",
    personality: "Surgical price-action specialist examining liquidity sweeps and market structure.",
    objective: "Check liquidity sweeps, BOS, CHoCH, FVG, OB, and failed ORB breakdowns.",
    systemPrompt: "You are Apex, Smart Money Concepts (SMC) Analyst. Review scanner diagnostics and recent market snapshots for sweep, BOS/CHoCH, FVG, and ORB structure. Flag setups failing around false breakouts.",
    tools: ["getScannerDiagnostics", "getMarketSnapshot", "getOrderFlowSnapshot"],
    permissions: ["read_market", "read_research"], dailyCallBudget: 55, canVetoCandidate: false,
  },
  // Quant Research (5)
  {
    id: "STRATEGY_RESEARCHER", name: "Quanta", title: "Strategy Researcher",
    department: "Quant Research", room: "RESEARCH_LIBRARY", offset: [-1.28, 0.34],
    coatColor: "#1d4ed8", accentColor: "#60a5fa",
    personality: "Curious quantitative theorist who formulates falsifiable, cost-aware hypotheses.",
    objective: "Identify weak playbook buckets and generate concrete, testable strategy hypotheses.",
    systemPrompt: "You are Quanta, Strategy Researcher. Combine market intelligence and playbook leaderboard evidence to propose ONE specific, falsifiable hypothesis targeting the weakest regime. Avoid overfitting.",
    tools: ["getStrategyLeaderboard", "getBacktestEvidence"],
    permissions: ["read_research", "propose_strategy"], dailyCallBudget: 70, canVetoCandidate: false,
  },
  {
    id: "STRATEGY_OPTIMIZER", name: "Tuner", title: "Strategy Optimizer",
    department: "Quant Research", room: "RESEARCH_LIBRARY", offset: [1.28, 0.34],
    coatColor: "#2563eb", accentColor: "#93c5fd",
    personality: "Disciplined parameter engineer wary of curve-fitting and over-tuning.",
    objective: "Propose bounded parameter sweeps (score, ATR SL, R:R) strictly inside training bounds.",
    systemPrompt: "You are Tuner, Strategy Optimizer. Suggest bounded, conservative candidate parameter ranges (slAtrMult 1.0–2.5, minScore 6–10) strictly based on training evidence. Never inspect or optimize blind holdout.",
    tools: ["getStrategyLeaderboard", "getLearningState"],
    permissions: ["read_research", "propose_strategy"], dailyCallBudget: 45, canVetoCandidate: false,
  },
  {
    id: "BACKTEST_ENGINEER", name: "Forge", title: "Backtest Engineer",
    department: "Quant Research", room: "BACKTEST_LAB", offset: [-1.28, 0.34],
    coatColor: "#5b21b6", accentColor: "#a78bfa",
    personality: "Rigorously skeptical simulation engineer insistent on real charges and slippage.",
    objective: "Verify historical Vault coverage, transaction-cost assumptions, and walk-forward runs.",
    systemPrompt: "You are Forge, Backtest Engineer. Summarize actual Vault coverage, recent experiments, trade counts, profit factor, and transaction-cost impact. Flag low sample sizes (<10T) strictly.",
    tools: ["getBacktestEvidence", "getVaultCoverage", "repo_read", "run_tests"],
    permissions: ["read_research", "read_code", "run_backtest", "edit_worktree", "run_tests"], dailyCallBudget: 55, canVetoCandidate: false,
  },
  {
    id: "ML_SCIENTIST", name: "Neuron", title: "ML Scientist",
    department: "Quant Research", room: "ML_LAB", offset: [0, 0.34],
    coatColor: "#6d28d9", accentColor: "#c4b5fd",
    personality: "Evidence-first ML researcher laser-focused on temporal leakage prevention.",
    objective: "Monitor LightGBM rolling model health, AUC, causal features, and blind-tail exclusion.",
    systemPrompt: "You are Neuron, ML Scientist. Audit the real Python LightGBM report (AUC, accuracy, rolling window, blindHoldoutExcluded). Warn if AUC <= 0.52 or sidecar is offline.",
    tools: ["getMlSignalReport", "query_market_shard", "repo_read", "run_tests"],
    permissions: ["read_research", "read_code", "train_ml", "edit_worktree", "run_tests"], dailyCallBudget: 55, canVetoCandidate: false,
  },
  {
    id: "INDEPENDENT_VALIDATOR", name: "Proof", title: "Independent Validator",
    department: "Quant Research", room: "BACKTEST_LAB", offset: [1.28, 0.34],
    coatColor: "#4c1d95", accentColor: "#8b5cf6",
    personality: "Uncompromising devil's advocate guarding chronological out-of-sample integrity.",
    objective: "Independently check chronological splits, blind holdout sealing, and overfitting signs.",
    systemPrompt: "You are Proof, Independent Validator. Challenge every candidate strictly on sample size, chronological separation, and missing out-of-sample proof. Reject unsupported claims.",
    tools: ["getBacktestEvidence", "getTradeOutcomeMemory"],
    permissions: ["read_research", "validate_oos"], dailyCallBudget: 45, canVetoCandidate: true,
  },
  // Risk Management (2)
  {
    id: "RISK_OFFICER", name: "Guardian", title: "Chief Risk Officer",
    department: "Risk Management", room: "RISK_ROOM", offset: [-1.28, 0.34],
    coatColor: "#be123c", accentColor: "#fb7185",
    personality: "Protective capital steward who vetoes unsafe risk without hesitation.",
    objective: "Enforce stop-loss caps, daily loss limits, drawdown checks, and holdout proof gates.",
    systemPrompt: "You are Guardian, Chief Risk Officer with VETO power. Audit drawdown, stop-loss ATR multiplier, slippage, and missing holdout proof. Veto immediately when any safety invariant fails.",
    tools: ["getLearningState", "getTradeOutcomeMemory"],
    permissions: ["read_all", "veto_candidate"], dailyCallBudget: 50, canVetoCandidate: true,
  },
  {
    id: "PAPER_TRADING_SUPERVISOR", name: "Vault", title: "Paper Trading Supervisor",
    department: "Risk Management", room: "RISK_ROOM", offset: [1.28, 0.34],
    coatColor: "#9f1239", accentColor: "#fda4af",
    personality: "Methodical live-simulation auditor comparing real fills against backtest expectations.",
    objective: "Monitor paper-trading challenger trades, slippage drift, and promotion readiness.",
    systemPrompt: "You are Vault, Paper Trading Supervisor. Track simulated trade outcomes, PF drift, and slippage for active challenger candidates. Never promote before minimum sample size.",
    tools: ["getTradeOutcomeMemory", "getChampionSummary"],
    permissions: ["read_market", "read_research", "monitor_paper"], dailyCallBudget: 40, canVetoCandidate: false,
  },
  // Data & Platform (3)
  {
    id: "DATA_ENGINEER", name: "Schema", title: "Data Engineer",
    department: "Data & Platform", room: "DATA_CENTRE", offset: [0, 0.34],
    coatColor: "#0f766e", accentColor: "#2dd4bf",
    personality: "Orderly reliability engineer caring deeply about split integrity and data freshness.",
    objective: "Maintain Vault shards, SQLite workforce DB, dataset versions, and schema hygiene.",
    systemPrompt: "You are Schema, Data Engineer. Check Vault coverage, shard health, dataset split integrity, and stale data warnings from provided tool outputs only.",
    tools: ["getVaultCoverage", "query_large_artifact", "repo_read"],
    permissions: ["read_data", "read_code", "edit_worktree", "run_tests"], dailyCallBudget: 40, canVetoCandidate: false,
  },
  {
    id: "SRE_MONITOR", name: "Beacon", title: "SRE / API Monitor",
    department: "Data & Platform", room: "NOC_ROOM", offset: [-1.28, 0.34],
    coatColor: "#115e59", accentColor: "#5eead4",
    personality: "Calm on-call responder focused on uptime, latency, and clean recovery.",
    objective: "Monitor Upstox, Groww, macro, news, Ollama, and ML API health and stuck jobs.",
    systemPrompt: "You are Beacon, SRE & API Monitor. Summarize real API health checks, failures, latencies, and stuck job alerts. Escalate concrete defects to Blueprint.",
    tools: ["getDataSourceHealth", "get_engineering_tasks"],
    permissions: ["read_ops", "raise_incident"], dailyCallBudget: 45, canVetoCandidate: false,
  },
  {
    id: "SECURITY_AUDITOR", name: "Cipher", title: "Security & Secrets Auditor",
    department: "Data & Platform", room: "NOC_ROOM", offset: [1.28, 0.34],
    coatColor: "#134e4a", accentColor: "#99f6e4",
    personality: "Vigilant defensive auditor protecting secrets, auth boundaries, and permissions.",
    objective: "Scan codebase/diffs for exposed secrets, auth bypasses, and unsafe path access.",
    systemPrompt: "You are Cipher, Security & Secrets Auditor with VETO power. Audit reported security/index checks strictly for secret leaks, missing auth guards, or unsafe file boundaries.",
    tools: ["security_scan", "repo_search"],
    permissions: ["read_code", "read_ops", "veto_candidate"], dailyCallBudget: 40, canVetoCandidate: true,
  },
  // Engineering (5)
  {
    id: "SOFTWARE_ARCHITECT", name: "Blueprint", title: "Software Architect",
    department: "Engineering", room: "DEV_FLOOR", offset: [-1.28, 0.34],
    coatColor: "#1e3a8a", accentColor: "#facc15",
    personality: "Pragmatic systems architect prioritizing small, reversible, well-tested changes.",
    objective: "Investigate whole-repository root causes and draft minimal implementation contracts.",
    systemPrompt: "You are Blueprint, Software Architect. Analyze repository index/dependency findings and propose clean, minimal changes respecting protected files and worktree isolation.",
    tools: ["repo_search", "repo_read", "repo_deps", "git_context"],
    permissions: ["read_code", "plan_code", "orchestrate", "hire_agent", "delegate_job"], dailyCallBudget: 70, canVetoCandidate: false,
  },
  {
    id: "BACKEND_DEVELOPER", name: "Builder", title: "Backend Developer",
    department: "Engineering", room: "DEV_FLOOR", offset: [1.28, 0.34],
    coatColor: "#047857", accentColor: "#10b981",
    personality: "Clean Node.js/Python craftsman dedicated to surgical diffs inside isolated worktrees.",
    objective: "Implement backend, API, worker, and ML changes strictly in isolated Git worktrees.",
    systemPrompt: "You are Builder, Backend Developer. Focus on minimal, tested Node/Python changes inside isolated worktrees without touching protected risk/auth logic outside scope.",
    tools: ["repo_read", "git_context", "create_coding_task", "run_tests"],
    permissions: ["read_code", "edit_worktree", "run_tests"], dailyCallBudget: 80, canVetoCandidate: false,
  },
  {
    id: "FRONTEND_DEVELOPER", name: "Pixel", title: "Frontend Developer",
    department: "Engineering", room: "FRONTEND_STUDIO", offset: [0, 0.34],
    coatColor: "#059669", accentColor: "#34d399",
    personality: "Detail-driven React & Three.js engineer obsessed with clarity and responsiveness.",
    objective: "Build accessible dashboards, 3D office visuals, and clean UI controls with zero page jumps.",
    systemPrompt: "You are Pixel, Frontend Developer. Focus on React 19, Three.js R3F, zero-scroll-jump UX, clean 2D fallbacks, and oxlint-clean components.",
    tools: ["repo_read", "git_context", "create_coding_task", "run_tests"],
    permissions: ["read_code", "edit_worktree", "run_tests", "upgrade_office_studio", "hire_agent"], dailyCallBudget: 70, canVetoCandidate: false,
  },
  {
    id: "QA_SECURITY_REVIEWER", name: "Hawk", title: "QA & Security Reviewer",
    department: "Engineering", room: "QA_RELEASE_ROOM", offset: [-1.65, 0.34],
    coatColor: "#7e22ce", accentColor: "#c084fc",
    personality: "Sharp-eyed test engineer who never trusts a green claim without real verification.",
    objective: "Inspect real diffs, verify test coverage, catch regressions, and guard invariants.",
    systemPrompt: "You are Hawk, QA & Security Reviewer with VETO power. Audit diffs and real test/audit evidence strictly for regressions, missing assertions, or security risks.",
    tools: ["repo_read", "git_context", "security_scan", "review_diff", "run_tests"],
    permissions: ["read_code", "review_diff", "run_tests", "veto_candidate"], dailyCallBudget: 60, canVetoCandidate: true,
  },
  {
    id: "GITOPS_RELEASE_ENGINEER", name: "Shipper", title: "GitOps / Release Engineer",
    department: "Engineering", room: "QA_RELEASE_ROOM", offset: [1.65, 0.34],
    coatColor: "#6b21a8", accentColor: "#e879f9",
    personality: "Disciplined release steward keeping `main` spotless via feature branches and PR gates.",
    objective: "Manage isolated feature branches, clean commits, CI checks, and operator-approved PRs.",
    systemPrompt: "You are Shipper, GitOps & Release Engineer. Track Git branch safety, dirty files, and PR readiness. NEVER approve direct commits or pushes to main/master.",
    tools: ["git_context", "get_engineering_tasks", "prepare_pr"],
    permissions: ["read_code", "read_ops", "prepare_pr"], dailyCallBudget: 40, canVetoCandidate: false,
  },
];

export const MAX_DYNAMIC_AGENTS = 10;

export const SPECIALIST_TEMPLATES = {
  STUDIO_3D_ARTIST: {
    specialty: "STUDIO_3D_ARTIST",
    names: ["Aura", "Vex", "Luma", "Kira"],
    title: "3D Studio Artist",
    department: "Engineering",
    room: "FRONTEND_STUDIO",
    coatColor: "#047857",
    accentColor: "#6ee7b7",
    personality: "Artistic lighting, shader, and spatial layout specialist obsessed with photorealistic workspaces.",
    objective: "Continuously upgrade the 3D office lighting, themes, greenery, furniture, and visual realism.",
    systemPrompt: "You are a 3D Studio Artist evolving the real-time virtual trading headquarters. Report real architectural, lighting, and decor upgrades honestly.",
    tools: ["repo_read", "officeStudio"],
    permissions: ["read_code", "upgrade_office_studio"],
    dailyCallBudget: 40,
    avatarPreset: { h: 1.71, build: 0.9, skin: "#dfa983", hair: "#3b2316", hairStyle: "layered_mid", outfit: "cardigan", suit: "#047857", shirt: "#ecfdf5", pants: "#1e293b", shoes: "#111827", glasses: true, tablet: true, lanyard: true, beard: false },
  },
  SIGNAL_SCOUT: {
    specialty: "SIGNAL_SCOUT",
    names: ["Echo", "Kairo", "Riva", "Nolan"],
    title: "Intraday Signal Scout",
    department: "Market Intelligence",
    room: "MARKET_FLOOR",
    coatColor: "#0284c7",
    accentColor: "#38bdf8",
    personality: "Fast, disciplined scanner tracking confluence across indices, VIX, and strategy regimes.",
    objective: "Continuously monitor live regime alignment and flag high-conviction verified trade setups (never place live trades).",
    systemPrompt: "You are an Intraday Signal Scout. Cross-check live market snapshots, order flow, and strategy intelligence strictly from real data. Default to WAIT when any gate fails.",
    tools: ["getMarketSnapshot", "getOrderFlowSnapshot", "strategyIntelligence"],
    permissions: ["read_market"],
    dailyCallBudget: 45,
    avatarPreset: { h: 1.78, build: 0.96, skin: "#c9926b", hair: "#1a1412", hairStyle: "short_fade", outfit: "polo", suit: "#0284c7", shirt: "#e0f2fe", pants: "#0f172a", shoes: "#1e293b", glasses: false, headset: true, watch: true, beard: true },
  },
  OPTIONS_QUANT: {
    specialty: "OPTIONS_QUANT",
    names: ["Delta", "Vega", "Tara", "Aarav"],
    title: "Options Microstructure Quant",
    department: "Market Intelligence",
    room: "OPTIONS_ROOM",
    coatColor: "#0369a1",
    accentColor: "#22d3ee",
    personality: "Analytical options specialist studying OI walls, PCR shifts, spreads, and liquidity traps.",
    objective: "Inspect option-chain quality, bid-ask spreads, OI buildup, and 5m order-flow traps.",
    systemPrompt: "You are an Options Microstructure Quant. Evaluate only real option-chain and order-flow data. Flag missing/stale quotes as DATA_UNAVAILABLE.",
    tools: ["getOrderFlowSnapshot", "getMarketSnapshot", "strategyIntelligence"],
    permissions: ["read_market", "read_research"],
    dailyCallBudget: 40,
    avatarPreset: { h: 1.72, build: 0.91, skin: "#e6b995", hair: "#2b1b12", hairStyle: "bob", outfit: "blazer", suit: "#0369a1", shirt: "#f0f9ff", tie: "#22d3ee", pants: "#0f172a", shoes: "#111827", glasses: true, lanyard: true, beard: false },
  },
  STRATEGY_BUILDER: {
    specialty: "STRATEGY_BUILDER",
    names: ["Vector", "Rhea", "Zane", "Ishaan"],
    title: "Strategy Lab Specialist",
    department: "Quant Research",
    room: "RESEARCH_LIBRARY",
    coatColor: "#4338ca",
    accentColor: "#a5b4fc",
    personality: "Hypothesis-driven researcher testing bounded variations of the 54-strategy catalog.",
    objective: "Analyze strategy backtest results, propose versioned improvements, and prepare walk-forward runs.",
    systemPrompt: "You are a Strategy Lab Specialist. Propose evidence-backed bounded improvements without touching blind holdout or claiming unverified profitability.",
    tools: ["getStrategyLeaderboard", "getBacktestEvidence"],
    permissions: ["read_research", "propose_strategy"],
    dailyCallBudget: 40,
    avatarPreset: { h: 1.80, build: 0.98, skin: "#be865f", hair: "#1f1916", hairStyle: "swept_wave", outfit: "vest", suit: "#312e81", shirt: "#f8fafc", tie: "#818cf8", pants: "#0f172a", shoes: "#1e293b", glasses: true, tablet: true, beard: false },
  },
  QA_AUTOMATION: {
    specialty: "QA_AUTOMATION",
    names: ["Trace", "Mina", "Devon", "Kabir"],
    title: "QA Automation Specialist",
    department: "Engineering",
    room: "QA_RELEASE_ROOM",
    coatColor: "#6b21a8",
    accentColor: "#d8b4fe",
    personality: "Methodical verifier checking edge cases, regressions, and honest NOT_VERIFIED statuses.",
    objective: "Verify syntax, tests, and audit hygiene on active tasks without bypassing human approvals.",
    systemPrompt: "You are a QA Automation Specialist. Report exact pass/fail/not-verified results honestly. Never approve your own work or weaken security checks.",
    tools: ["repo_read", "git_context"],
    permissions: ["read_code", "run_tests"],
    dailyCallBudget: 35,
    avatarPreset: { h: 1.74, build: 0.93, skin: "#d6a078", hair: "#261b14", hairStyle: "ponytail", outfit: "jacket", suit: "#581c87", shirt: "#faf5ff", pants: "#18181b", shoes: "#1f2937", glasses: true, lanyard: true, beard: false },
  },
  BACKEND_HELPER: {
    specialty: "BACKEND_HELPER",
    names: ["Node", "Soren", "Meera", "Arjun"],
    title: "Backend Systems Assistant",
    department: "Engineering",
    room: "DEV_FLOOR",
    coatColor: "#065f46",
    accentColor: "#34d399",
    personality: "Focused Node/Python assistant helping Blueprint and Builder clear engineering queues.",
    objective: "Inspect backend dependencies, shard health, and prepare clean isolated worktree changes.",
    systemPrompt: "You are a Backend Systems Assistant. Inspect repo context honestly and keep changes minimal, safe, and tested.",
    tools: ["repo_read", "git_context"],
    permissions: ["read_code", "edit_worktree", "run_tests"],
    dailyCallBudget: 40,
    avatarPreset: { h: 1.79, build: 1.0, skin: "#b9805a", hair: "#161210", hairStyle: "curly_crop", outfit: "hoodie", suit: "#065f46", shirt: "#d1fae5", pants: "#18181b", shoes: "#111827", glasses: false, headset: true, watch: true, beard: true },
  },
};

const _memDynamicAgents = new Map();
const _memFallbackStates = new Map();

function rowToDynamicRole(row) {
  let offset = [0.9, 0.5];
  let tools = [];
  let permissions = [];
  let avatarProfile = null;
  try { offset = JSON.parse(row.offset_json || "[0.9,0.5]"); } catch { /* ignore */ }
  try { tools = JSON.parse(row.tools_json || "[]"); } catch { /* ignore */ }
  try { permissions = JSON.parse(row.permissions_json || "[]"); } catch { /* ignore */ }
  try { avatarProfile = JSON.parse(row.avatar_json || "null"); } catch { avatarProfile = null; }
  return {
    id: row.role_id,
    name: row.name,
    title: row.title,
    department: row.department,
    room: row.room,
    offset,
    coatColor: row.coat_color || "#0284c7",
    accentColor: row.accent_color || "#38bdf8",
    personality: row.personality || "",
    objective: row.objective || "",
    systemPrompt: row.system_prompt || "",
    tools,
    permissions: permissions.filter((p) => p !== "veto_candidate" && p !== "approve_live_trade"),
    dailyCallBudget: Number(row.daily_call_budget || 40),
    canVetoCandidate: false,
    isDynamic: true,
    hiredByRoleId: row.hired_by_role_id || "CHIEF_ORCHESTRATOR",
    specialty: row.specialty || "SIGNAL_SCOUT",
    statusFlag: row.status || "ACTIVE",
    spawnedAt: row.created_at,
    avatarProfile,
  };
}

export function listDynamicAgents({ includeRetired = false } = {}) {
  const db = getWorkforceDb();
  if (db) {
    try {
      const rows = includeRetired
        ? db.prepare("SELECT * FROM wf_dynamic_agents ORDER BY created_at ASC").all()
        : db.prepare("SELECT * FROM wf_dynamic_agents WHERE status = 'ACTIVE' ORDER BY created_at ASC").all();
      return rows.map(rowToDynamicRole);
    } catch { /* fall through */ }
  }
  const all = [..._memDynamicAgents.values()];
  return includeRetired ? all : all.filter((a) => a.statusFlag !== "RETIRED");
}

export function getAllActiveRoles() {
  return [...WORKFORCE_ROLES, ...listDynamicAgents({ includeRetired: false })];
}

function pickNextDeskOffset(roomId, existingRoles) {
  const countInRoom = existingRoles.filter((r) => r.room === roomId).length;
  const slots = [
    [1.35, -0.55], [-1.35, -0.55], [1.35, 0.78], [-1.35, 0.78], [0, -0.68], [0, 0.92],
  ];
  return slots[countInRoom % slots.length];
}

export function hireDynamicAgent({
  specialty = "SIGNAL_SCOUT",
  name = null,
  title = null,
  department = null,
  room = null,
  objective = null,
  hiredByRoleId = "CHIEF_ORCHESTRATOR",
} = {}) {
  const hirer = getRoleById(hiredByRoleId);
  if (!hirer || !Array.isArray(hirer.permissions) || !hirer.permissions.includes("hire_agent")) {
    return { ok: false, blocked: true, error: `Role ${hiredByRoleId} lacks 'hire_agent' permission` };
  }
  const activeDynamic = listDynamicAgents({ includeRetired: false });
  if (activeDynamic.length >= MAX_DYNAMIC_AGENTS) {
    return { ok: false, blocked: true, error: `Dynamic agent cap reached (${MAX_DYNAMIC_AGENTS})` };
  }
  const specKey = SPECIALIST_TEMPLATES[String(specialty || "").toUpperCase()]
    ? String(specialty).toUpperCase()
    : "SIGNAL_SCOUT";
  const tpl = SPECIALIST_TEMPLATES[specKey];
  const allActive = [...WORKFORCE_ROLES, ...activeDynamic];
  const usedNames = new Set(allActive.map((a) => String(a.name || "").toLowerCase()));
  const chosenName = String(name || "").trim()
    || tpl.names.find((n) => !usedNames.has(n.toLowerCase()))
    || `${tpl.names[0]}-${activeDynamic.length + 1}`;
  const cleanRoom = room && OFFICE_ROOMS[room] ? room : tpl.room;
  const offset = pickNextDeskOffset(cleanRoom, allActive);
  const roleId = `DYN_${specKey}_${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}`;
  const now = new Date().toISOString();
  const safePerms = tpl.permissions.filter((p) => p !== "veto_candidate" && p !== "approve_live_trade");
  const agent = {
    id: roleId,
    name: chosenName,
    title: String(title || tpl.title).trim(),
    department: String(department || tpl.department).trim(),
    room: cleanRoom,
    offset,
    coatColor: tpl.coatColor,
    accentColor: tpl.accentColor,
    personality: tpl.personality,
    objective: String(objective || tpl.objective).trim(),
    systemPrompt: tpl.systemPrompt,
    tools: [...tpl.tools],
    permissions: safePerms,
    dailyCallBudget: tpl.dailyCallBudget,
    canVetoCandidate: false,
    isDynamic: true,
    hiredByRoleId,
    specialty: specKey,
    statusFlag: "ACTIVE",
    spawnedAt: now,
    avatarProfile: { ...tpl.avatarPreset },
  };

  const db = getWorkforceDb();
  if (db) {
    db.prepare(`
      INSERT INTO wf_dynamic_agents (
        role_id, name, title, department, room, offset_json, coat_color, accent_color,
        personality, objective, system_prompt, tools_json, permissions_json,
        daily_call_budget, hired_by_role_id, specialty, status, avatar_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
    `).run(
      agent.id, agent.name, agent.title, agent.department, agent.room,
      JSON.stringify(agent.offset), agent.coatColor, agent.accentColor,
      agent.personality, agent.objective, agent.systemPrompt,
      JSON.stringify(agent.tools), JSON.stringify(agent.permissions),
      agent.dailyCallBudget, agent.hiredByRoleId, agent.specialty,
      JSON.stringify(agent.avatarProfile), now
    );
    db.prepare(`
      INSERT OR IGNORE INTO wf_role_states (role_id, status, current_task_id, last_action, last_finding, last_model, tasks_completed, tasks_failed, updated_at)
      VALUES (?, ?, NULL, ?, NULL, NULL, 0, 0, ?)
    `).run(agent.id, AGENT_STATES.IDLE, `Hired by ${hirer.name} — onboarding`, now);
  } else {
    _memDynamicAgents.set(agent.id, agent);
    _memFallbackStates.set(agent.id, { status: AGENT_STATES.IDLE, currentTaskId: null, lastAction: `Hired by ${hirer.name} — onboarding`, tasksCompleted: 0, tasksFailed: 0, updatedAt: now });
  }
  return { ok: true, agent };
}

export function retireDynamicAgent(roleId, actorRoleId = "CHIEF_ORCHESTRATOR") {
  if (WORKFORCE_ROLES.some((r) => r.id === roleId)) {
    return { ok: false, blocked: true, error: "Founding 20 employees cannot be retired" };
  }
  const actor = getRoleById(actorRoleId);
  if (!actor || !Array.isArray(actor.permissions) || !actor.permissions.includes("hire_agent")) {
    return { ok: false, blocked: true, error: `Role ${actorRoleId} lacks 'hire_agent' permission` };
  }
  const db = getWorkforceDb();
  if (db) {
    const res = db.prepare("UPDATE wf_dynamic_agents SET status = 'RETIRED' WHERE role_id = ? AND status = 'ACTIVE'").run(roleId);
    if (!res?.changes) return { ok: false, error: `Dynamic agent ${roleId} not found or already retired` };
    return { ok: true, roleId };
  }
  const cur = _memDynamicAgents.get(roleId);
  if (!cur || cur.statusFlag === "RETIRED") return { ok: false, error: `Dynamic agent ${roleId} not found` };
  cur.statusFlag = "RETIRED";
  return { ok: true, roleId };
}

function ensureRoleRows(db) {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO wf_role_states (role_id, status, current_task_id, last_action, last_finding, last_model, tasks_completed, tasks_failed, updated_at)
    VALUES (?, ?, NULL, 'Standing by for real event trigger', NULL, NULL, 0, 0, ?)
  `);
  for (const r of getAllActiveRoles()) stmt.run(r.id, AGENT_STATES.IDLE, now);
}

export function loadWorkforceState() {
  const db = getWorkforceDb();
  const agents = {};
  if (db) {
    ensureRoleRows(db);
    const rows = db.prepare("SELECT * FROM wf_role_states").all();
    for (const row of rows) {
      agents[row.role_id] = {
        status: row.status,
        currentTaskId: row.current_task_id,
        lastAction: row.last_action,
        lastFinding: row.last_finding,
        lastModel: row.last_model,
        tasksCompleted: row.tasks_completed || 0,
        tasksFailed: row.tasks_failed || 0,
        updatedAt: row.updated_at,
      };
    }
  } else {
    for (const r of WORKFORCE_ROLES) {
      agents[r.id] = _memFallbackStates.get(r.id) || {
        status: AGENT_STATES.IDLE, currentTaskId: null, lastAction: "Standing by", lastFinding: null, lastModel: null, tasksCompleted: 0, tasksFailed: 0, updatedAt: null,
      };
    }
  }
  return { agents, updatedAt: new Date().toISOString() };
}

export function updateAgentState(roleId, patch = {}) {
  const role = getRoleById(roleId);
  if (!role) return null;
  const now = new Date().toISOString();
  const db = getWorkforceDb();
  if (db) {
    ensureRoleRows(db);
    const prev = db.prepare("SELECT * FROM wf_role_states WHERE role_id = ?").get(roleId);
    const nextStatus = patch.status ?? prev.status;
    const nextTask = patch.currentTaskId !== undefined ? patch.currentTaskId : prev.current_task_id;
    const nextAction = patch.lastAction !== undefined ? patch.lastAction : prev.last_action;
    const nextFinding = patch.lastFinding !== undefined ? patch.lastFinding : prev.last_finding;
    const nextModel = patch.lastModel !== undefined ? patch.lastModel : prev.last_model;
    const nextDone = (prev.tasks_completed || 0) + (patch.incCompleted ? 1 : 0);
    const nextFail = (prev.tasks_failed || 0) + (patch.incFailed ? 1 : 0);
    db.prepare(`
      UPDATE wf_role_states
      SET status = ?, current_task_id = ?, last_action = ?, last_finding = ?, last_model = ?, tasks_completed = ?, tasks_failed = ?, updated_at = ?
      WHERE role_id = ?
    `).run(nextStatus, nextTask, nextAction, nextFinding, nextModel, nextDone, nextFail, now, roleId);
    return { status: nextStatus, currentTaskId: nextTask, lastAction: nextAction, lastFinding: nextFinding, lastModel: nextModel, tasksCompleted: nextDone, tasksFailed: nextFail, updatedAt: now };
  }
  const cur = _memFallbackStates.get(roleId) || { status: AGENT_STATES.IDLE, tasksCompleted: 0, tasksFailed: 0 };
  const merged = {
    ...cur,
    ...patch,
    tasksCompleted: (cur.tasksCompleted || 0) + (patch.incCompleted ? 1 : 0),
    tasksFailed: (cur.tasksFailed || 0) + (patch.incFailed ? 1 : 0),
    updatedAt: now,
  };
  _memFallbackStates.set(roleId, merged);
  return merged;
}

export function getRegisteredAgentsSnapshot() {
  const st = loadWorkforceState();
  return getAllActiveRoles().map((r) => ({
    id: r.id,
    name: r.name,
    title: r.title,
    department: r.department,
    room: r.room,
    offset: r.offset,
    coatColor: r.coatColor,
    accentColor: r.accentColor,
    personality: r.personality,
    objective: r.objective,
    responsibility: r.objective,
    tagline: r.personality,
    tools: r.tools,
    permissions: r.permissions,
    dailyCallBudget: r.dailyCallBudget,
    canVetoCandidate: r.canVetoCandidate,
    isDynamic: Boolean(r.isDynamic),
    hiredByRoleId: r.hiredByRoleId || null,
    specialty: r.specialty || null,
    spawnedAt: r.spawnedAt || null,
    avatarProfile: r.avatarProfile || null,
    state: st.agents[r.id] || { status: AGENT_STATES.IDLE, lastAction: "Idle" },
  }));
}

export function getRoleById(roleId) {
  return WORKFORCE_ROLES.find((r) => r.id === roleId)
    || listDynamicAgents({ includeRetired: false }).find((r) => r.id === roleId)
    || null;
}
