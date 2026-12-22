/**
 * Persistent Per-Role Daily LLM Budget Manager (src/workforce/budget_manager.js)
 */

import path from "path";
import { DASHBOARD_ROOT } from "../agent_platform/repository/project_indexer.js";
import { ensureDir, readJsonSafe, writeJsonAtomic } from "../automation_agents/redactor.js";
import { getRoleById, WORKFORCE_ROLES } from "./agent_registry.js";

const BUDGET_FILE = path.join(DASHBOARD_ROOT, "data", "shards", "workforce_budgets.json");

function todayKey() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function loadBudgets() {
  ensureDir(path.dirname(BUDGET_FILE));
  const day = todayKey();
  const data = readJsonSafe(BUDGET_FILE, { day, usage: {} });
  if (data.day !== day) return { day, usage: {} };
  if (!data.usage) data.usage = {};
  return data;
}

export function checkAndConsumeRoleBudget(roleId, { calls = 1, tokens = 0 } = {}) {
  const role = getRoleById(roleId);
  const limit = role?.dailyCallBudget ?? 40;
  const data = loadBudgets();
  const cur = data.usage[roleId] || { calls: 0, tokens: 0 };
  if (cur.calls + calls > limit) {
    return { allowed: false, roleId, usedCalls: cur.calls, limit, reason: `Daily LLM budget reached for ${roleId} (${cur.calls}/${limit})` };
  }
  data.usage[roleId] = { calls: cur.calls + calls, tokens: cur.tokens + Number(tokens || 0) };
  writeJsonAtomic(BUDGET_FILE, data);
  return { allowed: true, roleId, usedCalls: data.usage[roleId].calls, limit };
}

export function getBudgetSnapshot() {
  const data = loadBudgets();
  const roles = {};
  for (const r of WORKFORCE_ROLES) {
    const u = data.usage[r.id] || { calls: 0, tokens: 0 };
    roles[r.id] = { usedCalls: u.calls, limitCalls: r.dailyCallBudget, tokens: u.tokens };
  }
  return { day: data.day, roles };
}
