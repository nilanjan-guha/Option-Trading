/**
 * Agent Planner & Step-Tracked Orchestrator (agent_platform/orchestrator.js)
 *
 * Implements explicit multi-step planning + RunSteps execution trace + controlled failure recovery.
 * Persists recent AgentRuns in data/automation/agent_runs.json.
 */

import path from "path";
import { fileURLToPath } from "url";
import { readJsonSafe, redactSecrets, writeJsonAtomic } from "../automation_agents/redactor.js";
import { extractAndSaveMemoriesFromMessage } from "./memory_engine.js";
import { invokeTool } from "./tool_registry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const AGENT_RUNS_FILE = path.resolve(__dirname, "..", "..", "data", "automation", "agent_runs.json");

let _runsCache = null;

function loadRuns() {
  if (Array.isArray(_runsCache)) return _runsCache;
  const saved = readJsonSafe(AGENT_RUNS_FILE, []);
  _runsCache = Array.isArray(saved) ? saved.slice(0, 25) : [];
  return _runsCache;
}

function saveRuns() {
  if (!Array.isArray(_runsCache)) return;
  try { writeJsonAtomic(AGENT_RUNS_FILE, _runsCache.slice(0, 25)); } catch { /* ignore */ }
}

/**
 * Deterministic Planner: builds concrete ordered steps for an agent request (maxSteps <= 5).
 */
export function buildExecutionPlan(userMessage = "") {
  const q = String(userMessage || "");
  const steps = [
    { step: 1, name: "recall_memory", tool: "get_user_memory", args: { query: q, limit: 6 } },
    { step: 2, name: "inspect_telemetry", tool: "get_live_telemetry", args: { limit: 25 } },
    { step: 3, name: "inspect_issues", tool: "get_issue_tracker", args: {} },
    { step: 4, name: "retrieve_code_rag", tool: "search_code_rag", args: { query: q, topK: 4 } },
  ];
  if (/\b(fix\s+code|code\s+change|patch|auto\s*fix|modify\s+code|update\s+code|badal\s*do|code\s+theek|theek\s+karo|fix\s+karo|bug\s+fix|banao)\b/i.test(q)) {
    steps.push({ step: 5, name: "propose_patch", tool: "propose_code_patch", args: { instruction: q } });
  }
  return steps.slice(0, 5);
}

/**
 * Execute an agent workflow with live RunSteps trace & automatic memory extraction.
 */
export async function executePlannedWorkflow(userMessage, { persist = true } = {}) {
  const t0 = Date.now();
  const plan = buildExecutionPlan(userMessage);
  const newMemories = extractAndSaveMemoriesFromMessage(userMessage, "agent-chat", persist);
  const runSteps = [];
  const results = {};

  for (const s of plan) {
    const stepRec = { step: s.step, name: s.name, tool: s.tool, status: "RUNNING", ms: 0, ok: false };
    const args = s.name === "propose_patch"
      ? { instruction: userMessage, issue: results.inspect_issues?.openIssues?.[0] || null }
      : s.args;
    const res = await invokeTool(s.tool, args, { persistAudit: persist });
    stepRec.ms = res.ms || 0;
    stepRec.ok = Boolean(res.ok);
    stepRec.status = res.ok ? "COMPLETED" : res.needsApproval ? "AWAITING_APPROVAL" : "FAILED_RECOVERED";
    if (!res.ok) stepRec.error = res.error || res.reason;
    runSteps.push(stepRec);
    if (res.ok) results[s.name] = res.data;
  }

  const run = {
    id: `RUN_${Date.now().toString(36)}`,
    ts: new Date().toISOString(),
    query: redactSecrets(userMessage).slice(0, 200),
    totalMs: Date.now() - t0,
    newMemoriesAdded: newMemories.map((m) => m.text),
    steps: runSteps,
    status: runSteps.every((r) => r.ok) ? "COMPLETED" : "COMPLETED_WITH_FALLBACK",
  };

  if (persist) {
    const list = loadRuns();
    list.unshift(run);
    if (list.length > 25) list.length = 25;
    saveRuns();
  }

  return { run, results, newMemories };
}

export function getRecentAgentRuns(limit = 10) {
  return loadRuns().slice(0, limit);
}
