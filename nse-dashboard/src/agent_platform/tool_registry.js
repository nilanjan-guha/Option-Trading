/**
 * Centralized Typed Tool Registry (agent_platform/tool_registry.js)
 *
 * Separates READ tools from ACTION tools, enforces timeout + Policy Engine authorization,
 * and sanitizes untrusted outputs before any LLM sees them.
 */

import { getRagTrackerSnapshot, runRagDiagnosisCycle } from "../automation_agents/rag_issue_agent.js";
import { retrieveRelevantChunks } from "../automation_agents/rag_code_index.js";
import { getSentinelSnapshot } from "../automation_agents/runtime_sentinel.js";
import { applyPatchById, getPatchSnapshot, proposePatchWithRag, rollbackPatchById } from "../automation_agents/self_patcher.js";
import { listMemoryItems, retrieveRelevantMemories, upsertMemoryItem } from "./memory_engine.js";
import { authorizeToolCall, sanitizeUntrustedContent } from "./policy_engine.js";
import {
  getBacktestEvidence,
  getDataSourceHealth,
  getLearningState,
  getMarketSnapshot,
  getOrderFlowSnapshot,
  getScannerDiagnostics,
  getStrategyLeaderboard,
  getTradeOutcomeMemory,
  getVaultCoverage,
} from "./tools/market_context_tools.js";
import { searchExternalDocumentation } from "./tools/research_tools.js";
import { fetchPageWithObscura, getObscuraStatus, scrapePagesWithObscura } from "./tools/obscura_browser.js";
import { queryJsonShard, queryLargeMarketArtifact } from "./data_store/json_shard_store.js";

const TOOLS = new Map();

export function registerTool(def) {
  if (!def?.name || typeof def.execute !== "function") {
    throw new Error("Tool must have a name and execute function");
  }
  TOOLS.set(def.name, {
    timeoutMs: 12_000,
    requiresApproval: def.kind === "ACTION",
    ...def,
  });
}

export function listRegisteredTools() {
  return [...TOOLS.values()].map((t) => ({
    name: t.name,
    kind: t.kind,
    requiresApproval: Boolean(t.requiresApproval),
    timeoutMs: t.timeoutMs,
    description: t.description,
  }));
}

export async function invokeTool(name, args = {}, opts = {}) {
  const tool = TOOLS.get(name);
  if (!tool) return { ok: false, error: `Unknown tool: ${name}` };

  const resolvedArgs = typeof tool.canonicalizeArgs === "function" ? tool.canonicalizeArgs(args) : args;
  const auth = authorizeToolCall(tool, resolvedArgs, {
    approvalId: opts.approvalId || null,
    persistAudit: opts.persistAudit !== false,
    consume: !["apply_verified_patch", "rollback_patch"].includes(tool.name),
  });
  if (!auth.allowed) {
    return { ok: false, blocked: true, needsApproval: Boolean(auth.needsApproval), reason: auth.reason, argHash: auth.argHash };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), tool.timeoutMs);
  let raceTimer = null;
  const t0 = Date.now();
  try {
    const timeoutPromise = new Promise((_, reject) => {
      raceTimer = setTimeout(() => reject(new Error(`Tool ${name} timeout (${tool.timeoutMs}ms)`)), tool.timeoutMs);
    });
    const out = await Promise.race([
      Promise.resolve(tool.execute(args, { signal: ctrl.signal, ...opts })),
      timeoutPromise,
    ]);
    return { ok: true, tool: name, kind: tool.kind, ms: Date.now() - t0, data: out };
  } catch (err) {
    return { ok: false, tool: name, kind: tool.kind, ms: Date.now() - t0, error: sanitizeUntrustedContent(err?.message || "tool failed", name) };
  } finally {
    clearTimeout(timer);
    clearTimeout(raceTimer);
  }
}

// --- Register Built-in Platform Tools ---
registerTool({
  name: "get_live_telemetry",
  kind: "READ",
  requiresApproval: false,
  description: "Read Agent-1 live runtime telemetry, API counts, stuck alerts, and event loop lag.",
  execute: ({ limit = 25 } = {}) => getSentinelSnapshot(limit),
});

registerTool({
  name: "get_issue_tracker",
  kind: "READ",
  requiresApproval: false,
  description: "Read Agent-2 OPEN / RECURRING / FIXED_VERIFIED runtime issues.",
  execute: () => getRagTrackerSnapshot(),
});

registerTool({
  name: "search_code_rag",
  kind: "READ",
  requiresApproval: false,
  description: "Search nse-dashboard/src/**/*.js via BM25 local code RAG.",
  execute: ({ query = "", topK = 4 } = {}) => retrieveRelevantChunks(query, { topK }),
});

registerTool({
  name: "get_user_memory",
  kind: "READ",
  requiresApproval: false,
  description: "Retrieve user long-term preferences, instructions, and risk rules.",
  execute: ({ query = "", limit = 6 } = {}) => (query ? retrieveRelevantMemories(query, limit) : listMemoryItems().slice(0, limit)),
});

registerTool({
  name: "get_patch_history",
  kind: "READ",
  requiresApproval: false,
  description: "Inspect proposed, applied, and rolled-back code patches.",
  execute: () => getPatchSnapshot(),
});

registerTool({
  name: "save_user_memory",
  kind: "ACTION",
  requiresApproval: false, // Safe user preference save
  description: "Save a durable user preference/instruction to long-term memory.",
  execute: ({ category = "PREFERENCE", text = "", source = "agent" } = {}, ctx = {}) =>
    upsertMemoryItem({ category, text, source }, ctx.persist !== false),
});

registerTool({
  name: "run_rag_diagnosis",
  kind: "READ",
  requiresApproval: false,
  timeoutMs: 25_000,
  description: "Run one RAG diagnosis cycle on open issues.",
  execute: async () => runRagDiagnosisCycle({ force: true, maxDiagnose: 2 }),
});

registerTool({
  name: "propose_code_patch",
  kind: "ACTION",
  requiresApproval: false, // Staging/proposing a diff never alters code on disk until apply!
  timeoutMs: 28_000,
  description: "Generate a surgical patch diff inside nse-dashboard/src/ without applying it yet.",
  execute: async ({ instruction = "", issue = null } = {}) => proposePatchWithRag({ instruction, issue }),
});

registerTool({
  name: "apply_verified_patch",
  kind: "ACTION",
  requiresApproval: true, // Strictly requires exact argument-bound human approval!
  timeoutMs: 32_000,
  description: "Apply a staged patch on disk with backup, syntax check, and auto-rollback.",
  canonicalizeArgs: ({ patchId, targetFile, diffHash } = {}) => {
    const p = getPatchSnapshot().patches?.find((x) => x.id === patchId);
    if (!p) return { patchId };
    return {
      patchId,
      targetFile: targetFile || p.policyPath || (String(p.targetFile || "").startsWith("src/") ? p.targetFile : `src/${p.targetFile}`),
      diffHash: diffHash || p.diffHash,
    };
  },
  execute: ({ patchId } = {}, ctx = {}) => applyPatchById(patchId, { triggeredBy: "APPROVED_ORCHESTRATOR", approvalId: ctx.approvalId || null }),
});

registerTool({
  name: "rollback_patch",
  kind: "ACTION",
  requiresApproval: true,
  description: "Roll back an applied patch from its timestamped backup.",
  canonicalizeArgs: ({ patchId, targetFile, diffHash } = {}) => {
    const p = getPatchSnapshot().patches?.find((x) => x.id === patchId);
    if (!p) return { patchId };
    return {
      patchId,
      targetFile: targetFile || p.policyPath || (String(p.targetFile || "").startsWith("src/") ? p.targetFile : `src/${p.targetFile}`),
      diffHash: diffHash || p.diffHash,
    };
  },
  execute: ({ patchId } = {}, ctx = {}) => rollbackPatchById(patchId, { approvalId: ctx.approvalId || null }),
});

// --- Stage 2-3 Market Context, Sharded Data & Documentation Read Tools ---
registerTool({ name: "getMarketSnapshot", kind: "READ", requiresApproval: false, description: "Read latest macro, index candles summary & GIFT/VIX.", execute: (args) => getMarketSnapshot(args) });
registerTool({ name: "getDataSourceHealth", kind: "READ", requiresApproval: false, description: "Read Upstox, NSE, Groww & macro source health.", execute: () => getDataSourceHealth() });
registerTool({ name: "getScannerDiagnostics", kind: "READ", requiresApproval: false, description: "Read scanner symbol scores, signals & blocks.", execute: (args) => getScannerDiagnostics(args) });
registerTool({ name: "getOrderFlowSnapshot", kind: "READ", requiresApproval: false, description: "Read 5m/1m footprint, OFI, OBI, VPIN & PRE-MOVE.", execute: (args) => getOrderFlowSnapshot(args) });
registerTool({ name: "getLearningState", kind: "READ", requiresApproval: false, description: "Read learner state, risk guards & dataset coverage.", execute: () => getLearningState() });
registerTool({ name: "getStrategyLeaderboard", kind: "READ", requiresApproval: false, description: "Read strategy playbook rankings & win/PF stats.", execute: (args) => getStrategyLeaderboard(args) });
registerTool({ name: "getBacktestEvidence", kind: "READ", requiresApproval: false, description: "Read walk-forward experiment metrics.", execute: (args) => getBacktestEvidence(args) });
registerTool({ name: "getTradeOutcomeMemory", kind: "READ", requiresApproval: false, description: "Read live trades & counterfactual outcome shards.", execute: (args) => getTradeOutcomeMemory(args) });
registerTool({ name: "getVaultCoverage", kind: "READ", requiresApproval: false, description: "Read 2Y historical Vault completion & bar coverage.", execute: () => getVaultCoverage() });
registerTool({ name: "query_market_shard", kind: "READ", requiresApproval: false, description: "Query sharded multi-JSON market records.", execute: ({ namespace, key, symbol, limit } = {}) => queryJsonShard(namespace, key, { symbol, limit }) });
registerTool({ name: "query_large_artifact", kind: "READ", requiresApproval: false, description: "Query bounded summary of large data JSON artifacts.", execute: (args) => queryLargeMarketArtifact(args?.artifactName, args) });
registerTool({ name: "search_official_docs", kind: "READ", requiresApproval: false, timeoutMs: 18_000, description: "Search official technical docs with provenance.", execute: (args) => searchExternalDocumentation(args) });
registerTool({
  name: "browse_web_obscura",
  kind: "READ",
  requiresApproval: false,
  timeoutMs: 20_000,
  description: "Render JS-heavy web pages, docs, or multiple public HTTPS URLs to clean markdown/text/links via Obscura headless browser (SSRF & anti-bot safe).",
  execute: async (args = {}) => {
    if (Array.isArray(args?.urls) && args.urls.length > 0) {
      return scrapePagesWithObscura(args.urls, {
        allowAnyPublicHttps: Boolean(args?.allowAnyPublicHttps),
        maxCharsPerPage: Number(args?.maxChars) || 4000,
        offline: Boolean(args?.offline),
      });
    }
    if (args?.url) {
      return fetchPageWithObscura(args.url, {
        mode: args?.mode || "markdown",
        waitUntil: args?.waitUntil || "load",
        selector: args?.selector || "",
        allowAnyPublicHttps: Boolean(args?.allowAnyPublicHttps),
        maxChars: Number(args?.maxChars) || 6000,
        offline: Boolean(args?.offline),
      });
    }
    return getObscuraStatus();
  },
});
