/**
 * 15-Specialist AI Workforce Registry across 6 Departments (src/workforce/agent_registry.js)
 *
 * Role profiles share the existing multi-provider AI router — zero duplicate continuous LLMs!
 * Persists honest live status & last actions in multi-JSON shards (zero SQL).
 */

import path from "path";
import { DASHBOARD_ROOT } from "../agent_platform/repository/project_indexer.js";
import { ensureDir, readJsonSafe, writeJsonAtomic } from "../automation_agents/redactor.js";

const STATE_FILE = path.join(DASHBOARD_ROOT, "data", "shards", "workforce_state.json");

export const AGENT_STATES = {
  IDLE: "IDLE",
  RESEARCHING: "RESEARCHING",
  ANALYZING: "ANALYZING",
  CODING: "CODING",
  BACKTESTING: "BACKTESTING",
  REVIEWING: "REVIEWING",
  BLOCKED: "BLOCKED",
  COMPLETED: "COMPLETED",
};

export const OFFICE_ROOMS = {
  EXECUTIVE: { id: "EXECUTIVE", label: "Executive Floor", pos: [0, 0, 5.2], color: "#f59e0b" },
  MARKET_FLOOR: { id: "MARKET_FLOOR", label: "Market Floor", pos: [-7.5, 0, -4.5], color: "#38bdf8" },
  RESEARCH_LIBRARY: { id: "RESEARCH_LIBRARY", label: "Research Library", pos: [-7.5, 0, 0.5], color: "#60a5fa" },
  QUANT_LAB: { id: "QUANT_LAB", label: "Quant Lab", pos: [-7.5, 0, 5.2], color: "#a78bfa" },
  RISK_CONTROL: { id: "RISK_CONTROL", label: "Risk Control Room", pos: [0, 0, -4.8], color: "#fb7185" },
  DATA_CENTRE: { id: "DATA_CENTRE", label: "Data Centre", pos: [7.5, 0, -4.5], color: "#2dd4bf" },
  DEV_FLOOR: { id: "DEV_FLOOR", label: "Developer Floor", pos: [7.5, 0, 0.5], color: "#10b981" },
  QA_LAB: { id: "QA_LAB", label: "QA Laboratory", pos: [7.5, 0, 5.2], color: "#c084fc" },
  REVIEW_ROOM: { id: "REVIEW_ROOM", label: "Review Room", pos: [0, 0, 0.2], color: "#facc15" },
};

export const WORKFORCE_ROLES = [
  // 1. Executive Office (1)
  {
    id: "CHIEF_ORCHESTRATOR", name: "Chief AI Orchestrator", department: "Executive Office", room: "EXECUTIVE",
    coatColor: "#b45309", accentColor: "#f59e0b", offset: [0, -0.5],
    tools: ["dispatch_job", "read_workforce", "approve_handoff"], permissions: ["orchestrate", "read_all"],
    dailyCallBudget: 80, canVetoCandidate: false,
  },
  // 2. Market Intelligence (3)
  {
    id: "MARKET_ANALYST", name: "Market Analyst", department: "Market Intelligence", room: "MARKET_FLOOR",
    coatColor: "#0369a1", accentColor: "#38bdf8", offset: [-1.1, 0.3],
    tools: ["getMarketSnapshot", "getScannerDiagnostics"], permissions: ["read_market"],
    dailyCallBudget: 60, canVetoCandidate: false,
  },
  {
    id: "MACRO_NEWS_ANALYST", name: "Macro & FII/DII Analyst", department: "Market Intelligence", room: "MARKET_FLOOR",
    coatColor: "#0284c7", accentColor: "#7dd3fc", offset: [0.0, 0.9],
    tools: ["getMarketSnapshot", "search_official_docs"], permissions: ["read_market", "web_research"],
    dailyCallBudget: 50, canVetoCandidate: false,
  },
  {
    id: "OPTIONS_FLOW_ANALYST", name: "Options Flow & OI Analyst", department: "Market Intelligence", room: "MARKET_FLOOR",
    coatColor: "#0c4a6e", accentColor: "#0ea5e9", offset: [1.1, 0.3],
    tools: ["getOrderFlowSnapshot", "getMarketSnapshot"], permissions: ["read_market"],
    dailyCallBudget: 60, canVetoCandidate: false,
  },
  // 3. Quant Research (4)
  {
    id: "STRATEGY_RESEARCHER", name: "Strategy Researcher", department: "Quant Research", room: "RESEARCH_LIBRARY",
    coatColor: "#1d4ed8", accentColor: "#60a5fa", offset: [-0.8, 0.2],
    tools: ["getStrategyLeaderboard", "search_official_docs"], permissions: ["read_research", "propose_strategy"],
    dailyCallBudget: 70, canVetoCandidate: false,
  },
  {
    id: "BACKTEST_ENGINEER", name: "Backtest Engineer", department: "Quant Research", room: "QUANT_LAB",
    coatColor: "#5b21b6", accentColor: "#a78bfa", offset: [-1.2, 0.1],
    tools: ["getBacktestEvidence", "getVaultCoverage"], permissions: ["read_research", "run_backtest"],
    dailyCallBudget: 40, canVetoCandidate: false,
  },
  {
    id: "ML_SCIENTIST", name: "ML Scientist", department: "Quant Research", room: "QUANT_LAB",
    coatColor: "#6d28d9", accentColor: "#c4b5fd", offset: [0.0, 0.9],
    tools: ["getMlSignalReport", "query_market_shard"], permissions: ["read_research", "train_ml"],
    dailyCallBudget: 45, canVetoCandidate: false,
  },
  {
    id: "INDEPENDENT_VALIDATOR", name: "Independent Validator", department: "Quant Research", room: "QUANT_LAB",
    coatColor: "#4c1d95", accentColor: "#8b5cf6", offset: [1.2, 0.1],
    tools: ["getBacktestEvidence", "getTradeOutcomeMemory"], permissions: ["read_research", "validate_oos"],
    dailyCallBudget: 40, canVetoCandidate: false,
  },
  // 4. Risk Management (1)
  {
    id: "RISK_OFFICER", name: "Risk Officer", department: "Risk Management", room: "RISK_CONTROL",
    coatColor: "#be123c", accentColor: "#fb7185", offset: [0, 0.6],
    tools: ["getLearningState", "getTradeOutcomeMemory"], permissions: ["read_all", "veto_candidate"],
    dailyCallBudget: 50, canVetoCandidate: true,
  },
  // 5. Data & Platform (2)
  {
    id: "DATA_ENGINEER", name: "Data Engineer", department: "Data & Platform", room: "DATA_CENTRE",
    coatColor: "#0f766e", accentColor: "#2dd4bf", offset: [-0.8, 0.5],
    tools: ["query_large_artifact", "query_market_shard", "getVaultCoverage"], permissions: ["read_data"],
    dailyCallBudget: 35, canVetoCandidate: false,
  },
  {
    id: "SRE_MONITOR", name: "SRE / API Monitor", department: "Data & Platform", room: "DATA_CENTRE",
    coatColor: "#115e59", accentColor: "#5eead4", offset: [0.9, 0.5],
    tools: ["getDataSourceHealth", "get_engineering_tasks"], permissions: ["read_ops", "raise_incident"],
    dailyCallBudget: 45, canVetoCandidate: false,
  },
  // 6. Engineering (4)
  {
    id: "SOFTWARE_ARCHITECT", name: "Software Architect", department: "Engineering", room: "REVIEW_ROOM",
    coatColor: "#1e3a8a", accentColor: "#facc15", offset: [-1.1, 0.0],
    tools: ["repo_search", "repo_read", "repo_deps", "git_context"], permissions: ["read_code", "plan_code"],
    dailyCallBudget: 70, canVetoCandidate: false,
  },
  {
    id: "BACKEND_DEVELOPER", name: "Backend Developer", department: "Engineering", room: "DEV_FLOOR",
    coatColor: "#047857", accentColor: "#10b981", offset: [-0.9, 0.3],
    tools: ["repo_read", "git_context"], permissions: ["read_code", "edit_worktree"],
    dailyCallBudget: 80, canVetoCandidate: false,
  },
  {
    id: "FRONTEND_DEVELOPER", name: "Frontend Developer", department: "Engineering", room: "DEV_FLOOR",
    coatColor: "#059669", accentColor: "#34d399", offset: [0.9, 0.3],
    tools: ["repo_read", "git_context"], permissions: ["read_code", "edit_worktree"],
    dailyCallBudget: 70, canVetoCandidate: false,
  },
  {
    id: "QA_SECURITY_REVIEWER", name: "QA & Security Reviewer", department: "Engineering", room: "QA_LAB",
    coatColor: "#7e22ce", accentColor: "#c084fc", offset: [0, 0.4],
    tools: ["repo_read", "git_context"], permissions: ["read_code", "review_diff", "run_tests"],
    dailyCallBudget: 60, canVetoCandidate: true,
  },
];

let _memState = null;

function initState() {
  const agents = {};
  for (const r of WORKFORCE_ROLES) {
    agents[r.id] = {
      status: AGENT_STATES.IDLE,
      currentTaskId: null,
      lastAction: "Standing by for real event trigger",
      lastFinding: null,
      room: r.room,
      updatedAt: null,
    };
  }
  return { agents, updatedAt: new Date().toISOString() };
}

export function loadWorkforceState() {
  if (_memState) return _memState;
  ensureDir(path.dirname(STATE_FILE));
  const disk = readJsonSafe(STATE_FILE, null);
  const base = initState();
  if (disk?.agents) {
    for (const r of WORKFORCE_ROLES) {
      if (disk.agents[r.id]) {
        base.agents[r.id] = { ...base.agents[r.id], ...disk.agents[r.id] };
      }
    }
  }
  _memState = base;
  return _memState;
}

export function updateAgentState(roleId, patch = {}) {
  const st = loadWorkforceState();
  if (!st.agents[roleId]) return null;
  st.agents[roleId] = {
    ...st.agents[roleId],
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  st.updatedAt = new Date().toISOString();
  writeJsonAtomic(STATE_FILE, st);
  return st.agents[roleId];
}

export function getRegisteredAgentsSnapshot() {
  const st = loadWorkforceState();
  return WORKFORCE_ROLES.map((r) => ({
    ...r,
    state: st.agents[r.id] || { status: AGENT_STATES.IDLE, lastAction: "Idle" },
  }));
}

export function getRoleById(roleId) {
  return WORKFORCE_ROLES.find((r) => r.id === roleId) || null;
}
