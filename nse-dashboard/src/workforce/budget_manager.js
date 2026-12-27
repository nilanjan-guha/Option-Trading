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
  const limit = Number.isFinite(Number(role?.dailyCallBudget)) && Number(role.dailyCallBudget) > 0
    ? Number(role.dailyCallBudget)
    : 40;
  const cleanCalls = Number.isFinite(Number(calls)) ? Math.max(0, Math.floor(Number(calls))) : 1;
  const cleanTokens = Number.isFinite(Number(tokens)) ? Math.max(0, Number(tokens)) : 0;
  const data = loadBudgets();
  const cur = data.usage[roleId] || { calls: 0, tokens: 0 };
  const curCalls = Number.isFinite(Number(cur.calls)) ? Math.max(0, Number(cur.calls)) : 0;
  const curTokens = Number.isFinite(Number(cur.tokens)) ? Math.max(0, Number(cur.tokens)) : 0;
  if (curCalls + cleanCalls > limit) {
    return { allowed: false, roleId, usedCalls: curCalls, limit, reason: `Daily LLM budget reached for ${roleId} (${curCalls}/${limit})` };
  }
  data.usage[roleId] = { calls: curCalls + cleanCalls, tokens: curTokens + cleanTokens };
  writeJsonAtomic(BUDGET_FILE, data);
  return { allowed: true, roleId, usedCalls: data.usage[roleId].calls, limit };
}

export function getBudgetSnapshot() {
  const data = loadBudgets();
  const roles = {};
  for (const r of WORKFORCE_ROLES) {
    const u = data.usage[r.id] || { calls: 0, tokens: 0 };
    roles[r.id] = { usedCalls: Number(u.calls || 0), limitCalls: r.dailyCallBudget, tokens: Number(u.tokens || 0) };
  }
  for (const [id, u] of Object.entries(data.usage || {})) {
    if (roles[id]) continue;
    const dyn = getRoleById(id);
    roles[id] = {
      usedCalls: Number(u?.calls || 0),
      limitCalls: dyn?.dailyCallBudget ?? 40,
      tokens: Number(u?.tokens || 0),
    };
  }
  return { day: data.day, roles };
}
