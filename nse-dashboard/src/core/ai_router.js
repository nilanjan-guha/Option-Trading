/**
 * Unified Free-LLM Router Client for nse-dashboard (powered by freellmapi)
 * Features:
 *   - Reads API keys dynamically from process.env OR ../../.env
 *   - Chat completions (/v1/chat/completions) with smart 429 cooldown & model failover
 *   - Free keyless web search (/v1/search via freellmapi)
 *   - Monthly usage metrics (/v1/usage) + clean non-inflated telemetry
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_ENV_PATH = path.resolve(__dirname, "..", "..", "..", ".env");
const DEFAULT_TIMEOUT_MS = 30000;

// Live-verified free Cloudflare Workers AI (@cf/*) models (excluding paid 403 & empty-content models)
const CF_FAST_MODELS = [
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/meta/llama-4-scout-17b-16e-instruct",
  "@cf/mistralai/mistral-small-3.1-24b-instruct",
  "@cf/qwen/qwen2.5-coder-32b-instruct",
];
const CF_DEEP_MODELS = [
  "@cf/openai/gpt-oss-120b",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/qwen/qwen2.5-coder-32b-instruct",
  "@cf/qwen/qwen3.8-27b",
  "@cf/mistralai/mistral-small-3.1-24b-instruct",
  "@cf/meta/llama-4-scout-17b-16e-instruct",
];

// Live-verified Google AI Studio / Gemini OpenAI-compat models (each model family carries an independent free RPD quota)
const GEMINI_FAST_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
];
const GEMINI_DEEP_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-flash-lite-latest",
];

const OPENROUTER_MODELS = [
  "recursive/flint-v1.1:free",
  "z-ai/glm-5.3:free",
  "prime-intellect/intellect-4:free",
];

const GROQ_MODELS = [
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
];

const CEREBRAS_MODELS = [
  "llama-3.3-70b",
  "qwen-3-32b",
  "llama3.1-8b",
];

const OLLAMA_MODEL_PRIORITY = [
  "qwen2.5:7b",
  "qwen2.5:3b",
  "qwen2.5:1.5b",
  "llama3.2",
  "llama3.1",
];

const OLLAMA_CLOUD_FAST_MODELS = [
  "gpt-oss:20b",
  "deepseek-v4.1-flash",
  "glm-5.3-flash",
  "minimax-m3.1-flash",
];
const OLLAMA_CLOUD_DEEP_MODELS = [
  "gpt-oss:120b",
  "kimi-k3",
  "deepseek-v4.1-flash",
  "gpt-oss:20b",
];

const ABLITERATION_MODELS = [
  "arlen-1",
];

function inferTaskTier(purpose = "", explicitTier = null) {
  if (explicitTier === "fast" || explicitTier === "research" || explicitTier === "deep") {
    return explicitTier;
  }
  const p = String(purpose || "").toLowerCase();
  if (/^research-|^synthesize-search-|forensic/.test(p)) return "research";
  if (/portfolio-meta-research|ai-agent-deep|next-day-gap-outlook/.test(p)) return "deep";
  return "fast";
}

function getEndpointTimeoutMs(epName, model) {
  if (epName === "ollama-local") return 14000;
  if (epName === "ollama-cloud") return 45000;
  if (epName === "abliteration-direct") return 45000;
  if (epName === "openrouter-direct") return 34000;
  if (model === "@cf/meta/llama-3.3-70b-instruct-fp8-fast") return 45000;
  if (model === "@cf/openai/gpt-oss-120b" || model === "@cf/qwen/qwen3.8-27b") return 28000;
  return DEFAULT_TIMEOUT_MS;
}

let _researchTurnCounter = 0;
let _ollamaConsecTimeouts = 0;

function parseEnvKeyList(singleVarName, multiVarName = "") {
  const raw = [getEnvVar(singleVarName, ""), multiVarName ? getEnvVar(multiVarName, "") : ""]
    .filter(Boolean)
    .join(",");
  const keys = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const clean = part.trim();
    if (clean && !keys.includes(clean)) keys.push(clean);
  }
  return keys;
}

let _envFileCache = { ts: 0, mtimeMs: 0, map: {} };

function readEnvFileMap() {
  const now = Date.now();
  try {
    if (!fs.existsSync(ROOT_ENV_PATH)) return {};
    const st = fs.statSync(ROOT_ENV_PATH);
    if (_envFileCache.ts && now - _envFileCache.ts < 15_000 && st.mtimeMs === _envFileCache.mtimeMs) {
      return _envFileCache.map;
    }
    const map = {};
    const lines = fs.readFileSync(ROOT_ENV_PATH, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$/);
      if (!m) continue;
      map[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
    _envFileCache = { ts: now, mtimeMs: st.mtimeMs, map };
    return map;
  } catch {
    return _envFileCache.map || {};
  }
}

function getEnvVar(name, fallback = "") {
  if (process.env[name]) return process.env[name];
  const fileMap = readEnvFileMap();
  return fileMap[name] || fallback;
}

function buildEndpoints(tier = "fast", rotateResearch = false) {
  const byName = {};
  const customUrl = getEnvVar("LLM_BASE_URL");
  const customKey = getEnvVar("LLM_API_KEY", "free-llm-key");
  if (customUrl) {
    byName["custom"] = {
      name: "custom",
      label: "CUSTOM",
      baseUrl: customUrl.replace(/\/+$/, ""),
      apiKey: customKey,
      models: [getEnvVar("LLM_MODEL", "auto")],
      priority: 0,
    };
  }

  // Abliteration AI OpenAI-compatible provider (enabled across all agents when ABLITERATION_API_KEY is set)
  const abliterationKey = getEnvVar("ABLITERATION_API_KEY");
  if (abliterationKey) {
    const abliterationUrl = getEnvVar("ABLITERATION_BASE_URL", "https://api.abliteration.ai/v1").replace(/\/+$/, "");
    const abliterationModel = getEnvVar("ABLITERATION_MODEL", "arlen-1");
    const abliterationReasoning = getEnvVar("ABLITERATION_REASONING_EFFORT", "low");
    byName["abliteration-direct"] = {
      name: "abliteration-direct",
      label: "ABLITERATION",
      baseUrl: abliterationUrl,
      apiKey: abliterationKey,
      models: [abliterationModel],
      allKnownModels: [...new Set([abliterationModel, ...ABLITERATION_MODELS])],
      reasoningEffort: abliterationReasoning || null,
      priority: 1,
    };
  }

  // Direct Google AI Studio / Gemini OpenAI-compat endpoint(s): supports 1+ comma-separated keys across projects
  const geminiKeys = parseEnvKeyList("GEMINI_API_KEY", "GEMINI_API_KEYS");
  const geminiNames = [];
  geminiKeys.forEach((gKey, idx) => {
    const epName = idx === 0 ? "gemini-direct" : `gemini-key-${idx + 1}`;
    geminiNames.push(epName);
    byName[epName] = {
      name: epName,
      label: idx === 0 ? "GEMINI" : `GEMINI#${idx + 1}`,
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      apiKey: gKey,
      models: tier === "fast" ? GEMINI_FAST_MODELS : GEMINI_DEEP_MODELS,
      allKnownModels: [...new Set([...GEMINI_DEEP_MODELS, ...GEMINI_FAST_MODELS])],
      priority: 1,
    };
  });

  // Direct Cloudflare Workers AI OpenAI-compat endpoint (verified HTTP 200, free @cf/* models only)
  const cfAcct = getEnvVar("CLOUDFLARE_ACCOUNT_ID");
  const cfToken = getEnvVar("CLOUDFLARE_API_TOKEN");
  if (cfAcct && cfToken) {
    byName["cloudflare-direct"] = {
      name: "cloudflare-direct",
      label: "CF-AI",
      baseUrl: `https://api.cloudflare.com/client/v4/accounts/${cfAcct}/ai/v1`,
      verifyUrl: "https://api.cloudflare.com/client/v4/user/tokens/verify",
      apiKey: cfToken,
      models: tier === "fast" ? CF_FAST_MODELS : CF_DEEP_MODELS,
      allKnownModels: [...new Set([...CF_DEEP_MODELS, ...CF_FAST_MODELS])],
      priority: 2,
    };
  }

  // Official Cerebras OpenAI-compat high-speed failover (set CEREBRAS_API_KEY in .env)
  const cerebrasKey = getEnvVar("CEREBRAS_API_KEY");
  if (cerebrasKey) {
    byName["cerebras-direct"] = {
      name: "cerebras-direct",
      label: "CEREBRAS",
      baseUrl: "https://api.cerebras.ai/v1",
      apiKey: cerebrasKey,
      models: CEREBRAS_MODELS,
      allKnownModels: CEREBRAS_MODELS,
      priority: 3,
    };
  }

  // Direct Groq OpenAI-compat fast failover (auto-activates when valid key is set; cools 30m on 401)
  const groqKey = getEnvVar("GROQ_API_KEY");
  if (groqKey) {
    byName["groq-direct"] = {
      name: "groq-direct",
      label: "GROQ",
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: groqKey,
      models: GROQ_MODELS,
      allKnownModels: GROQ_MODELS,
      priority: 4,
    };
  }

  // Direct OpenRouter :free model failover (independent quota, slower reasoning fallback)
  const openRouterKey = getEnvVar("OPENROUTER_API_KEY");
  if (openRouterKey) {
    byName["openrouter-direct"] = {
      name: "openrouter-direct",
      label: "OPENROUTER",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: openRouterKey,
      models: OPENROUTER_MODELS,
      allKnownModels: OPENROUTER_MODELS,
      priority: 5,
    };
  }

  // Direct Ollama Cloud OpenAI-compatible endpoint (requires OLLAMA_API_KEY + credits/plan on ollama.com)
  const ollamaCloudKey = getEnvVar("OLLAMA_API_KEY");
  if (ollamaCloudKey) {
    const ollamaCloudUrl = getEnvVar("OLLAMA_CLOUD_BASE_URL", "https://ollama.com/v1").replace(/\/+$/, "");
    const ollamaCloudExplicit = getEnvVar("OLLAMA_CLOUD_MODEL", "");
    const baseCloudModels = tier === "fast" ? OLLAMA_CLOUD_FAST_MODELS : OLLAMA_CLOUD_DEEP_MODELS;
    const cloudModels = ollamaCloudExplicit
      ? [ollamaCloudExplicit, ...baseCloudModels.filter((m) => m !== ollamaCloudExplicit)]
      : baseCloudModels;
    byName["ollama-cloud"] = {
      name: "ollama-cloud",
      label: "OLLAMA-CLOUD",
      baseUrl: ollamaCloudUrl,
      apiKey: ollamaCloudKey,
      models: cloudModels,
      allKnownModels: [...new Set([...(ollamaCloudExplicit ? [ollamaCloudExplicit] : []), ...OLLAMA_CLOUD_FAST_MODELS, ...OLLAMA_CLOUD_DEEP_MODELS])],
      priority: 6,
    };
  }

  // Local unified freellmapi router (also powers free keyless /v1/search & /v1/usage)
  const freeUrl = getEnvVar("FREELLMAPI_URL", "http://127.0.0.1:3001/v1").replace(/\/+$/, "");
  const freeKey = getEnvVar("FREELLMAPI_API_KEY", "freellmapi-local");
  if (freeKey) {
    byName["freellmapi-3001"] = {
      name: "freellmapi-3001",
      label: "FREELLM",
      baseUrl: freeUrl,
      apiKey: freeKey,
      models: null,
      priority: 7,
    };
  }

  // Local Ollama OpenAI-compatible runtime (zero quota limits automatic failover when cloud APIs hit 429)
  if (getEnvVar("OLLAMA_ENABLED", "true").toLowerCase() !== "false") {
    const ollamaUrl = getEnvVar("OLLAMA_BASE_URL", "http://127.0.0.1:11434/v1").replace(/\/+$/, "");
    const ollamaExplicit = getEnvVar("OLLAMA_MODEL", "");
    byName["ollama-local"] = {
      name: "ollama-local",
      label: "OLLAMA",
      baseUrl: ollamaUrl,
      apiKey: "ollama",
      models: ollamaExplicit ? [ollamaExplicit] : null,
      allKnownModels: ollamaExplicit ? [ollamaExplicit, ...OLLAMA_MODEL_PRIORITY] : OLLAMA_MODEL_PRIORITY,
      priority: 8,
      isLocalZeroLimit: true,
    };
  }

  // For strategy research cycles, alternate Gemini <-> Cloudflare as primary brain so BOTH
  // independent model families invent/critique strategies and share daily free quotas evenly,
  // with Cerebras, Groq, OpenRouter, Ollama Cloud, freellmapi, and zero-limit local Ollama behind them.
  const freeOnlyLocal = getEnvVar("FREE_ONLY_LOCAL", "false").toLowerCase() === "true";
  const ollamaPrimary = getEnvVar("OLLAMA_PRIMARY", "true").toLowerCase() !== "false";
  const abliterationPrimary = getEnvVar("ABLITERATION_PRIMARY", "true").toLowerCase() !== "false";
  const hasAbliteration = Boolean(byName["abliteration-direct"]);

  let order;
  if (freeOnlyLocal) {
    order = ["custom", "ollama-local"];
  } else if (ollamaPrimary) {
    const isAltResearch = tier === "research" && rotateResearch && _researchTurnCounter++ % 2 === 1;
    if (hasAbliteration && abliterationPrimary) {
      order = isAltResearch
        ? ["custom", "cloudflare-direct", "abliteration-direct", "ollama-local", "cerebras-direct", ...geminiNames, "groq-direct", "openrouter-direct", "ollama-cloud", "freellmapi-3001"]
        : ["custom", "abliteration-direct", "ollama-local", ...geminiNames, "cloudflare-direct", "cerebras-direct", "groq-direct", "openrouter-direct", "ollama-cloud", "freellmapi-3001"];
    } else {
      order = isAltResearch
        ? ["custom", "ollama-local", "cloudflare-direct", "cerebras-direct", ...geminiNames, "groq-direct", "openrouter-direct", "ollama-cloud", "freellmapi-3001", "abliteration-direct"]
        : ["custom", "ollama-local", ...geminiNames, "cloudflare-direct", "cerebras-direct", "groq-direct", "openrouter-direct", "ollama-cloud", "freellmapi-3001", "abliteration-direct"];
    }
  } else {
    const isAltResearch = tier === "research" && rotateResearch && _researchTurnCounter++ % 2 === 1;
    if (hasAbliteration && abliterationPrimary) {
      order = isAltResearch
        ? ["custom", "cloudflare-direct", "abliteration-direct", "cerebras-direct", ...geminiNames, "groq-direct", "openrouter-direct", "ollama-cloud", "freellmapi-3001", "ollama-local"]
        : ["custom", "abliteration-direct", ...geminiNames, "cloudflare-direct", "cerebras-direct", "groq-direct", "openrouter-direct", "ollama-cloud", "freellmapi-3001", "ollama-local"];
    } else {
      order = isAltResearch
        ? ["custom", "cloudflare-direct", "cerebras-direct", ...geminiNames, "groq-direct", "openrouter-direct", "ollama-cloud", "abliteration-direct", "freellmapi-3001", "ollama-local"]
        : ["custom", ...geminiNames, "cloudflare-direct", "cerebras-direct", "groq-direct", "openrouter-direct", "ollama-cloud", "abliteration-direct", "freellmapi-3001", "ollama-local"];
    }
  }

  return order.map((name) => byName[name]).filter(Boolean);
}

// --- Concurrency Queue (max 3 concurrent workers) & Per-Provider Circuit Breaker ---
const _rawMaxConc = Number(process.env.LLM_MAX_CONCURRENT);
const MAX_CONCURRENT_LLM = Number.isFinite(_rawMaxConc) && _rawMaxConc >= 1 ? Math.min(8, Math.floor(_rawMaxConc)) : 3;
let _activeLlmCalls = 0;
const _llmWaitQueue = [];
const _circuitBreaker = new Map(); // epName -> { fails, openUntil }

function acquireLlmSlot(priority = 5, signal = null, queueTimeoutMs = 20_000) {
  if (signal?.aborted) {
    return Promise.reject(new Error("LLM request cancelled before start"));
  }
  if (_activeLlmCalls < MAX_CONCURRENT_LLM) {
    _activeLlmCalls += 1;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const waiter = { priority: Number(priority || 5), resolve, reject, aborted: false };
    let qTimer = null;
    const removeWaiter = () => {
      const idx = _llmWaitQueue.indexOf(waiter);
      if (idx >= 0) _llmWaitQueue.splice(idx, 1);
    };
    const cleanup = () => {
      if (qTimer) {
        clearTimeout(qTimer);
        qTimer = null;
      }
      if (signal) signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (waiter.aborted) return;
      waiter.aborted = true;
      removeWaiter();
      cleanup();
      reject(new Error("LLM request cancelled while queued"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    if (Number.isFinite(queueTimeoutMs) && queueTimeoutMs > 0) {
      qTimer = setTimeout(() => {
        if (waiter.aborted) return;
        waiter.aborted = true;
        removeWaiter();
        cleanup();
        reject(new Error(`LLM queue busy (>${Math.round(queueTimeoutMs / 1000)}s)`));
      }, queueTimeoutMs);
      if (qTimer.unref) qTimer.unref();
    }
    waiter.cleanup = cleanup;
    _llmWaitQueue.push(waiter);
    _llmWaitQueue.sort((a, b) => a.priority - b.priority);
  });
}

function releaseLlmSlot() {
  _activeLlmCalls = Math.max(0, _activeLlmCalls - 1);
  while (_activeLlmCalls < MAX_CONCURRENT_LLM && _llmWaitQueue.length) {
    const next = _llmWaitQueue.shift();
    if (!next || next.aborted) continue;
    next.cleanup?.();
    _activeLlmCalls += 1;
    next.resolve();
  }
}

function isCircuitOpen(epName) {
  const cb = _circuitBreaker.get(epName);
  if (!cb) return false;
  if (cb.openUntil && Date.now() < cb.openUntil) return true;
  if (cb.openUntil && Date.now() >= cb.openUntil) {
    _circuitBreaker.set(epName, { fails: 0, openUntil: 0 });
  }
  return false;
}

function recordCircuitSuccess(epName) {
  _circuitBreaker.delete(epName);
}

function recordCircuitFailure(epName) {
  const prev = _circuitBreaker.get(epName) || { fails: 0, openUntil: 0 };
  const fails = prev.fails + 1;
  _circuitBreaker.set(epName, {
    fails,
    openUntil: fails >= 3 ? Date.now() + 60_000 : 0,
  });
}

export function getAiRouterQueueMetrics() {
  return {
    activeCalls: _activeLlmCalls,
    maxConcurrent: MAX_CONCURRENT_LLM,
    queuedCalls: _llmWaitQueue.length,
    freeOnlyLocal: getEnvVar("FREE_ONLY_LOCAL", "false").toLowerCase() === "true",
    ollamaPrimary: getEnvVar("OLLAMA_PRIMARY", "true").toLowerCase() !== "false",
    openCircuits: [..._circuitBreaker.entries()]
      .filter(([, v]) => v.openUntil > Date.now())
      .map(([name, v]) => ({ provider: name, fails: v.fails, openSecondsLeft: Math.ceil((v.openUntil - Date.now()) / 1000) })),
  };
}

export async function benchmarkLocalOllama() {
  const url = getEnvVar("OLLAMA_BASE_URL", "http://127.0.0.1:11434/v1").replace(/\/+$/, "");
  const t0 = Date.now();
  try {
    const modelsRes = await fetchJsonWithTimeout(`${url}/models`, { method: "GET" }, 3000);
    if (!modelsRes.ok) return { ok: false, error: `Ollama /models HTTP ${modelsRes.status}` };
    const installed = (modelsRes.data?.data || []).map((m) => m.id);
    if (!installed.length) return { ok: false, error: "No Ollama models installed" };
    const model = installed.find((m) => OLLAMA_MODEL_PRIORITY.includes(m)) || installed[0];
    const t1 = Date.now();
    const chatRes = await fetchJsonWithTimeout(
      `${url}/chat/completions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer ollama" },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: 'Return ONLY valid JSON: {"status":"OK"}' }],
          max_tokens: 30,
          temperature: 0.0,
        }),
      },
      30_000
    );
    const txt = String(chatRes.data?.choices?.[0]?.message?.content || "").trim();
    const parsed = extractJsonFromLLM(txt);
    return {
      ok: Boolean(chatRes.ok),
      model,
      installedModels: installed,
      latencyMs: Date.now() - t1,
      discoveryMs: t1 - t0,
      jsonValid: Boolean(parsed && parsed.status),
      sample: txt.slice(0, 80),
    };
  } catch (err) {
    return { ok: false, error: err?.message || "Ollama unreachable" };
  }
}

export function getAiRouterConfigSummary() {
  return buildEndpoints("fast", false).map((ep) => ({
    name: ep.name,
    label: ep.label,
    priority: ep.priority,
    isLocalZeroLimit: Boolean(ep.isLocalZeroLimit),
    circuitOpen: isCircuitOpen(ep.name),
    modelCount: (ep.allKnownModels || ep.models || []).length,
  }));
}

const SCHEMA_ECHO_PATTERNS = [
  /how vix\s*&\s*fii\/dii should tune/i,
  /next concrete improvement target/i,
  /fresh search query tailored to top bottleneck/i,
  /1-2 sentences citing exact numbers/i,
  /2-sentence diagnosis citing actual/i,
  /optional targeted search query/i,
  /\(optional\)/i,
  /concise 1-sentence reason/i,
  /short 1-sentence management guidance/i,
  /short 8-12 word headline/i,
  /1 short sentence on fii\/dii/i,
  /1 short risk guard note/i,
  /which index looks cleanest/i,
  /human readable strategy name/i,
  /surgical fix name/i,
  /new concept name/i,
  /exact failure fixed/i,
  /new combination targeting oos/i,
  /why this fixes the current weakness/i,
  /subset of availablesetups/i,
  /upper_snake_id|unique_strategy_id|strategy_id/i,
  /evaluated trade forensics/i,
  /key level or trap to watch/i,
  /^(string|number|boolean|integer|text|concise)$/i,
  /^\s*<[^>]{2,40}>\s*$/,
];

export function isSchemaEcho(text) {
  const s = String(text || "").trim();
  if (!s) return true;
  if (s.includes(" | ") && /\b(BOTH|BULLISH|BEARISH)\b/.test(s) && /\b(ALL|MORNING_ONLY|MID_AND_AFT)\b/.test(s)) return true;
  if (/^\s*(Here(?:'s| is) a thinking process:|Let me analyze|1\.\s*\*\*Analyze User Input)/i.test(s)) return true;
  return SCHEMA_ECHO_PATTERNS.some((re) => re.test(s));
}

export function sanitizeLlmText(text, fallback = "") {
  const s = String(text || "").trim();
  if (!s || isSchemaEcho(s)) return fallback;
  return s;
}

let _chatRateLimitUntil = 0;
let _rateLimitConsecutive = 0;
const _modelCooldownUntil = new Map();
const _endpointCooldownUntil = new Map();
const FAST_MODEL_PRIORITY = [
  "qwen/qwen3.8-27b",
  "qwen3.8-27b",
  "claude-haiku-4-5",
  "claude-sonnet-4-5",
  "gemini-3.8-flash",
  "gpt-oss-120b",
  "llama-3.3-70b-instruct",
  "deepseek-v3.2-fp4",
  "auto",
  "gpt-oss-20b",
  "nemotron-3.5-lightning",
];

const _telemetry = {
  totalChatCalls: 0,
  successfulChatCalls: 0,
  failedChatCalls: 0,
  totalSearchCalls: 0,
  successfulSearchCalls: 0,
  promptTokens: 0,
  completionTokens: 0,
  totalTokensUsed: 0,
  lastProvider: null,
  lastModel: null,
  lastLatencyMs: null,
  lastCallAt: null,
  lastError: null,
  rateLimitedUntil: 0,
  rateLimitHint: null,
  providerStats: {},
  modelHealth: {},
  recentActivity: [],
};

let _aiEventListener = null;

/**
 * Optional telemetry hook registered by automation_agents/runtime_sentinel.js (zero circular imports).
 */
export function setAiEventListener(fn) {
  _aiEventListener = typeof fn === "function" ? fn : null;
}

function pushAiActivity(entry) {
  _telemetry.recentActivity = [
    { ts: new Date().toLocaleTimeString("en-IN"), ...entry },
    ..._telemetry.recentActivity,
  ].slice(0, 30);
  if (_aiEventListener) {
    try {
      const ok = entry.type !== "COOLDOWN" && entry.type !== "ERR";
      _aiEventListener({
        category: "AI",
        source: entry.provider || "ai-router",
        status: entry.type === "COOLDOWN" ? "COOL" : entry.type === "SEARCH" ? "SEARCH" : ok ? "OK" : "ERR",
        ok,
        ms: entry.ms ?? null,
        message: entry.summary || `${entry.type} ${entry.model || ""}`.trim(),
      });
    } catch {
      // never fail LLM path on observer error
    }
  }
}

function getEndpointCoolingSeconds(epName) {
  const until = _endpointCooldownUntil.get(epName) || 0;
  return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0;
}

function markProviderStatus(epName, ok, { model = null, latencyMs = 0, tokens = 0, errText = "", status = null, isTimeout = false } = {}) {
  const prev = _telemetry.providerStats[epName] || {
    okCount: 0,
    failCount: 0,
    timeoutCount: 0,
    tokens: 0,
    lastModel: null,
    lastLatencyMs: 0,
    lastStatus: "IDLE",
    lastError: null,
  };
  _telemetry.providerStats[epName] = {
    okCount: ok ? prev.okCount + 1 : prev.okCount,
    failCount: ok ? prev.failCount : prev.failCount + 1,
    timeoutCount: isTimeout ? (prev.timeoutCount || 0) + 1 : (prev.timeoutCount || 0),
    tokens: prev.tokens + Number(tokens || 0),
    lastModel: ok ? (model || prev.lastModel) : prev.lastModel,
    lastLatencyMs: ok ? latencyMs : prev.lastLatencyMs,
    lastStatus: status || (ok ? "OK" : "COOLING"),
    lastError: ok ? null : String(errText || "").slice(0, 110),
    coolingSecondsLeft: getEndpointCoolingSeconds(epName),
  };
}

export function getAiTelemetry() {
  const providerStats = {};
  for (const [epName, st] of Object.entries(_telemetry.providerStats)) {
    providerStats[epName] = { ...st, coolingSecondsLeft: getEndpointCoolingSeconds(epName) };
  }
  return {
    ..._telemetry,
    providerStats,
    rateLimitedUntil: _chatRateLimitUntil > Date.now() ? _chatRateLimitUntil : 0,
    rateLimitSecondsLeft: _chatRateLimitUntil > Date.now() ? Math.ceil((_chatRateLimitUntil - Date.now()) / 1000) : 0,
    coolingEndpoints: [..._endpointCooldownUntil.entries()]
      .filter(([, until]) => until > Date.now())
      .map(([provider, until]) => ({
        provider,
        secondsLeft: Math.ceil((until - Date.now()) / 1000),
        reason: _telemetry.providerStats[provider]?.lastError || "cooling",
        status: _telemetry.providerStats[provider]?.lastStatus || "COOLING",
      })),
    coolingModels: [..._modelCooldownUntil.entries()]
      .filter(([, until]) => until > Date.now())
      .map(([key, until]) => {
        const sep = key.indexOf(":");
        const provider = sep > 0 ? key.slice(0, sep) : "";
        const model = sep > 0 ? key.slice(sep + 1) : key;
        const mh = _telemetry.modelHealth[model] || {};
        return {
          provider,
          model,
          secondsLeft: Math.ceil((until - Date.now()) / 1000),
          status: mh.lastStatus || "COOLING",
          reason: mh.lastError || "cooldown",
        };
      }),
  };
}

export function isLlmInCooldown() {
  return Date.now() < _chatRateLimitUntil;
}

export function classifyAiFailure(resOrErr = null) {
  const status = Number(resOrErr?.status || 0);
  const msg = String(resOrErr?.reason || resOrErr?.error || resOrErr?.message || "").toLowerCase();
  const isCreditOrQuota = Boolean(
    resOrErr?.rateLimited ||
    resOrErr?.creditExhausted ||
    status === 402 ||
    status === 429 ||
    /\b(402|429|quota|credit|billing|insufficient_quota|rate[- ]?limit|rpd|tpm|neuron|exceeded|exhausted|cooldown)\b/.test(msg)
  );
  if (isCreditOrQuota) return "QUOTA_EXHAUSTED";
  if (status === 401 || status === 403 || /\b(401|403|invalid api key|unauthorized|forbidden)\b/.test(msg)) return "AUTH_ERROR";
  if (resOrErr?.cancelled || /abort|cancel/i.test(msg)) return "CANCELLED";
  return "PROVIDER_OFFLINE";
}

export function getAiCreditStatus() {
  const inCooldown = isLlmInCooldown();
  const cooldownSecondsLeft = inCooldown ? Math.ceil((_chatRateLimitUntil - Date.now()) / 1000) : 0;
  const coolingProviders = [..._endpointCooldownUntil.entries()]
    .filter(([, until]) => until > Date.now())
    .map(([provider, until]) => ({
      provider,
      secondsLeft: Math.ceil((until - Date.now()) / 1000),
      status: _telemetry.providerStats[provider]?.lastStatus || "COOLING",
      reason: _telemetry.providerStats[provider]?.lastError || "cooldown",
    }));
  const providers = _aiRouterCache.status?.providers || [];
  const readyProviders = providers
    .filter((p) => p.online && getEndpointCoolingSeconds(p.name) === 0)
    .map((p) => p.name);
  const creditExhausted = Boolean(
    inCooldown ||
    coolingProviders.some((c) => ["QUOTA", "BILLING"].includes(c.status)) ||
    (providers.length > 0 && readyProviders.length === 0 && _telemetry.failedChatCalls > 0)
  );
  return {
    available: !inCooldown && (providers.length === 0 || readyProviders.length > 0),
    inCooldown,
    cooldownSecondsLeft,
    creditExhausted,
    readyProviders,
    coolingProviders,
    hint: _telemetry.rateLimitHint || _telemetry.lastError || null,
  };
}

// Clear ONLY the global pause after another healthy provider succeeds —
// NEVER wipe out 401/403/RPD cooldowns on exhausted providers or models!
function clearGlobalRateLimitCooldown() {
  _chatRateLimitUntil = 0;
  _rateLimitConsecutive = 0;
  _telemetry.rateLimitedUntil = 0;
  _telemetry.rateLimitHint = null;
}

export function clearLlmCooldown() {
  clearGlobalRateLimitCooldown();
  _modelCooldownUntil.clear();
  _endpointCooldownUntil.clear();
}

function markModelStatus(model, ok, latencyMs = 0, errText = "", statusOverride = null) {
  const prev = _telemetry.modelHealth[model] || { okCount: 0, failCount: 0, timeoutCount: 0, avgMs: 0, lastError: null };
  const totalOk = ok ? prev.okCount + 1 : prev.okCount;
  const isTimeout = statusOverride === "TIMEOUT" || /timeout/i.test(String(errText || ""));
  const avgMs = ok && latencyMs > 0
    ? Math.round((prev.avgMs * prev.okCount + latencyMs) / totalOk)
    : prev.avgMs;
  _telemetry.modelHealth[model] = {
    okCount: totalOk,
    failCount: ok ? prev.failCount : prev.failCount + 1,
    timeoutCount: isTimeout ? (prev.timeoutCount || 0) + 1 : (prev.timeoutCount || 0),
    avgMs,
    lastStatus: statusOverride || (ok ? "OK" : isTimeout ? "TIMEOUT" : "COOLING"),
    lastError: ok ? null : String(errText || "").slice(0, 100),
  };
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS, callerSignal = null) {
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (timer.unref) timer.unref();
  let onAbortRace = null;
  try {
    const abortPromise = new Promise((_, reject) => {
      onAbortRace = () => {
        const err = new Error(`Request timeout after ${timeoutMs}ms`);
        err.name = "AbortError";
        reject(err);
      };
      if (controller.signal.aborted) onAbortRace();
      else controller.signal.addEventListener("abort", onAbortRace, { once: true });
    });
    const res = await Promise.race([
      fetch(url, { ...options, signal: controller.signal }),
      abortPromise,
    ]);
    const text = await Promise.race([
      res.text(),
      abortPromise,
    ]);
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
    if (callerSignal) callerSignal.removeEventListener("abort", onCallerAbort);
    if (onAbortRace) controller.signal.removeEventListener("abort", onAbortRace);
  }
}

/**
 * Fetch freellmapi monthly usage stats (GET /v1/usage) when unified key is configured.
 */
function isDirectChatOnly(epName = "") {
  return /^(abliteration-direct|gemini-direct|gemini-key-\d+|groq-direct|cerebras-direct|openrouter-direct|cloudflare-direct|ollama-local|ollama-cloud)$/.test(epName);
}

export async function getFreeLLMUsage() {
  const endpoints = buildEndpoints("fast").filter((ep) => !isDirectChatOnly(ep.name));
  for (const ep of endpoints) {
    try {
      const res = await fetchJsonWithTimeout(
        `${ep.baseUrl}/usage`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${ep.apiKey}` },
        },
        3000
      );
      if (res.ok && res.data) {
        return { ok: true, provider: ep.name, ...res.data };
      }
    } catch {
      // ignore unreachable
    }
  }
  return { ok: false, requests: 0, tokens: 0 };
}

let _aiRouterCache = { ts: 0, status: null };

/**
 * Check which free LLM routers are currently reachable and list available models + telemetry.
 */
export async function getAiRouterStatus(force = false) {
  if (!force && _aiRouterCache.status && Date.now() - _aiRouterCache.ts < 15_000) {
    const providers = (_aiRouterCache.status.providers || []).map((p) => ({
      ...p,
      coolingSecondsLeft: getEndpointCoolingSeconds(p.name),
    }));
    const active = providers.find((r) => r.online && r.coolingSecondsLeft === 0) || providers.find((r) => r.online) || null;
    return {
      ..._aiRouterCache.status,
      activeProvider: active?.name || null,
      activeBaseUrl: active?.baseUrl || null,
      providers,
      telemetry: getAiTelemetry(),
    };
  }
  const endpoints = buildEndpoints("deep", false);
  const results = await Promise.all(
    endpoints.map(async (ep) => {
      try {
        // Cloudflare OpenAI-compat /ai/v1/models returns HTTP 405; use /user/tokens/verify instead!
        if (ep.verifyUrl) {
          const res = await fetchJsonWithTimeout(
            ep.verifyUrl,
            {
              method: "GET",
              headers: { Authorization: `Bearer ${ep.apiKey}` },
            },
            4500
          );
          const tokenActive = Boolean(res.ok && res.data?.success && res.data?.result?.status === "active");
          const models = ep.allKnownModels || ep.models || [];
          return {
            name: ep.name,
            label: ep.label || ep.name,
            priority: ep.priority ?? 9,
            baseUrl: ep.baseUrl,
            hasKey: Boolean(ep.apiKey),
            keyStatus: ep.apiKey ? "SET" : "MISSING",
            online: tokenActive,
            status: res.status,
            coolingSecondsLeft: getEndpointCoolingSeconds(ep.name),
            modelCount: tokenActive ? models.length : 0,
            configuredModels: tokenActive ? models : [],
            allModels: tokenActive ? models : [],
            sampleModels: tokenActive ? models.slice(0, 12) : [],
            error: tokenActive ? null : res.data?.errors?.[0]?.message || `HTTP ${res.status}`,
          };
        }

        const res = await fetchJsonWithTimeout(
          `${ep.baseUrl}/models`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${ep.apiKey}`,
            },
          },
          4000
        );
        if (res.status === 401) {
          _endpointCooldownUntil.set(ep.name, Date.now() + 30 * 60_000);
          markProviderStatus(ep.name, false, { errText: "401 Invalid API Key (30m)", status: "AUTH_ERR" });
        }
        const noModelsRouteOk = ep.name === "abliteration-direct" && (res.status === 404 || res.status === 405) && Boolean(ep.apiKey);
        const fetchedModels = Array.isArray(res.data?.data) ? res.data.data.map((m) => m.id) : [];
        const isLocal = Boolean(ep.isLocalZeroLimit);
        const models = isLocal && fetchedModels.length
          ? fetchedModels
          : (ep.allKnownModels?.length ? ep.allKnownModels : fetchedModels);
        const activeConfigured = isLocal && fetchedModels.length
          ? fetchedModels
          : ep.allKnownModels?.length
          ? ep.allKnownModels
          : FAST_MODEL_PRIORITY.filter((m) => m === "auto" || fetchedModels.includes(m)).slice(0, 6);
        const isOnline = res.ok || noModelsRouteOk;
        return {
          name: ep.name,
          label: ep.label || ep.name,
          priority: ep.priority ?? 9,
          baseUrl: ep.baseUrl,
          hasKey: isLocal || Boolean(ep.apiKey && ep.apiKey !== "freellmapi-local"),
          keyStatus: isLocal ? "LOCAL" : (ep.name === "freellmapi-3001" ? "LOCAL" : (ep.apiKey ? (res.status === 401 ? "INVALID" : "SET") : "MISSING")),
          online: isOnline,
          status: res.status,
          coolingSecondsLeft: getEndpointCoolingSeconds(ep.name),
          modelCount: fetchedModels.length || models.length,
          configuredModels: activeConfigured,
          allModels: fetchedModels.length ? fetchedModels : models,
          sampleModels: models.slice(0, 12),
          error: isOnline ? null : res.data?.error?.message || `HTTP ${res.status}`,
        };
      } catch (err) {
        return {
          name: ep.name,
          label: ep.label || ep.name,
          priority: ep.priority ?? 9,
          baseUrl: ep.baseUrl,
          hasKey: Boolean(ep.apiKey && ep.apiKey !== "freellmapi-local"),
          keyStatus: ep.name === "freellmapi-3001" ? "LOCAL" : (ep.apiKey ? "SET" : "MISSING"),
          online: false,
          coolingSecondsLeft: getEndpointCoolingSeconds(ep.name),
          configuredModels: ep.allKnownModels || [],
          error: err?.name === "AbortError" ? "timeout" : err?.message || "unreachable",
        };
      }
    })
  );

  const onlineProviders = results.filter((r) => r.online);
  const active = onlineProviders.find((r) => r.coolingSecondsLeft === 0) || onlineProviders[0] || null;
  const maxModels = onlineProviders.reduce((mx, r) => Math.max(mx, r.modelCount || 0), 0);
  const usage = onlineProviders.some((r) => r.name === "freellmapi-3001") ? await getFreeLLMUsage() : null;
  const snapshot = {
    ok: Boolean(active),
    activeProvider: active?.name || null,
    activeBaseUrl: active?.baseUrl || null,
    onlineProviderCount: onlineProviders.length,
    onlineProviders: onlineProviders.map((p) => p.name),
    modelCount: maxModels || active?.modelCount || 0,
    providers: results,
    usage,
    telemetry: getAiTelemetry(),
  };
  _aiRouterCache = { ts: Date.now(), status: snapshot };
  return snapshot;
}

/**
 * Free keyless web search via freellmapi POST /v1/search (Parallel / Keenable).
 */
export async function searchWithFreeLLM(query, { maxResults = 5, topic = "general", includeAnswer = true, purpose = "research" } = {}) {
  if (!query || typeof query !== "string") {
    return { ok: false, reason: "query is required", results: [] };
  }

  _telemetry.totalSearchCalls += 1;
  const endpoints = buildEndpoints().filter((ep) => !isDirectChatOnly(ep.name));
  const errors = [];

  for (const ep of endpoints) {
    try {
      const res = await fetchJsonWithTimeout(
        `${ep.baseUrl}/search`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${ep.apiKey}`,
          },
          body: JSON.stringify({
            query: query.trim().slice(0, 380),
            max_results: maxResults,
            topic,
            include_answer: includeAnswer,
          }),
        },
        15000
      );

      if (res.ok && res.data && (res.data.answer || Array.isArray(res.data.results))) {
        _telemetry.successfulSearchCalls += 1;
        _telemetry.lastCallAt = new Date().toISOString();
        pushAiActivity({
          type: "SEARCH",
          purpose,
          provider: `${ep.name}/${res.data.engine || res.data.provider || "search"}`,
          summary: `Bot searched "${query.slice(0, 72)}" -> ${(res.data.results || []).length} results`,
        });
        return {
          ok: true,
          provider: ep.name,
          engine: res.data.engine || res.data.provider || "search",
          answer: res.data.answer || "",
          results: Array.isArray(res.data.results) ? res.data.results : [],
        };
      }
      errors.push(`${ep.name}: HTTP ${res.status} ${res.data?.error?.message || ""}`.trim());
    } catch (err) {
      errors.push(`${ep.name}: ${err?.name === "AbortError" ? "timeout" : err?.message || "failed"}`);
    }
  }

  _telemetry.lastError = errors.join("; ");
  return { ok: false, reason: "Web search failed or freellmapi offline", errors, results: [] };
}

function buildModelCandidatePoolForEndpoint(ep, requestedModel = null, bypassCooldown = false, tier = "fast") {
  if (!bypassCooldown && Date.now() < (_endpointCooldownUntil.get(ep.name) || 0)) {
    return [];
  }
  const activeModels = Array.isArray(ep.models) ? ep.models : null;
  if (ep.name === "ollama-local") {
    const activeProv = _aiRouterCache.status?.providers?.find((p) => p.name === ep.name);
    if (activeProv && !activeProv.online) return [];
    const avail = Array.isArray(activeProv?.allModels) ? activeProv.allModels : [];
    const orderedOllama = [];
    const envMdl = getEnvVar("OLLAMA_MODEL", "");
    if (envMdl) orderedOllama.push(envMdl);
    for (const m of OLLAMA_MODEL_PRIORITY) {
      if (avail.includes(m) && !orderedOllama.includes(m)) orderedOllama.push(m);
    }
    for (const m of avail) {
      if (!orderedOllama.includes(m)) orderedOllama.push(m);
    }
    if (!orderedOllama.length) orderedOllama.push("qwen2.5:1.5b");
    return orderedOllama
      .filter((m) => bypassCooldown || Date.now() >= (_modelCooldownUntil.get(`${ep.name}:${m}`) || 0))
      .slice(0, 2);
  }
  if (activeModels && activeModels.length > 0) {
    const pick = [];
    if (requestedModel && requestedModel !== "auto" && activeModels.includes(requestedModel)) {
      if (bypassCooldown || Date.now() >= (_modelCooldownUntil.get(`${ep.name}:${requestedModel}`) || 0)) {
        pick.push(requestedModel);
      }
    }
    for (const m of activeModels) {
      if (!pick.includes(m) && (bypassCooldown || Date.now() >= (_modelCooldownUntil.get(`${ep.name}:${m}`) || 0))) {
        pick.push(m);
      }
    }
    // If every model on this endpoint is cooling (e.g. RPD exhausted), return [] so router jumps straight to next provider!
    return pick.slice(0, tier === "fast" ? 4 : 5);
  }
  const defaultModel = requestedModel || getEnvVar("LLM_MODEL", "auto");
  const activeProv = _aiRouterCache.status?.providers?.find((p) => p.name === ep.name && p.online);
  const available = new Set(activeProv?.allModels || activeProv?.sampleModels || []);
  const ordered = [];
  const pushUnique = (m) => {
    if (!m || ordered.includes(m)) return;
    if (available.size > 0 && m !== "auto" && !available.has(m)) return;
    if (!bypassCooldown) {
      const coolingUntil = _modelCooldownUntil.get(`${ep.name}:${m}`) || _modelCooldownUntil.get(m) || 0;
      if (Date.now() < coolingUntil) return;
    }
    ordered.push(m);
  };

  if (defaultModel && defaultModel !== "auto") pushUnique(defaultModel);
  for (const m of FAST_MODEL_PRIORITY) pushUnique(m);
  if (!ordered.length) ordered.push("auto", "nemotron-3.5-lightning");
  return ordered.slice(0, 4);
}

/**
 * Send a chat completion request across Gemini, Cloudflare Workers AI, Groq, OpenRouter,
 * and freellmapi with task-aware priority, dual-brain research rotation & smart cooldowns.
 */
export async function chatWithFreeLLM({
  systemPrompt = "You are an expert Indian index options (NIFTY, BANKNIFTY, SENSEX) quantitative researcher.",
  userPrompt,
  model = null,
  maxTokens = 900,
  temperature = 0.25,
  purpose = "analysis",
  tier = null,
  jsonMode = false,
  bypassCooldown = false,
  priority = 5,
  signal = null,
  timeoutMs: explicitTotalTimeoutMs = null,
} = {}) {
  if (!userPrompt || typeof userPrompt !== "string") {
    return { ok: false, reason: "userPrompt is required" };
  }

  if (!bypassCooldown && isLlmInCooldown()) {
    const secs = Math.ceil((_chatRateLimitUntil - Date.now()) / 1000);
    return {
      ok: false,
      rateLimited: true,
      reason: `Provider cooldown (${secs}s left). ${_telemetry.rateLimitHint || "All configured providers temporarily rate-limited."}`,
    };
  }

  const effectiveTier = inferTaskTier(purpose, tier);
  const totalBudgetMs = Math.max(8_000, Number(explicitTotalTimeoutMs || (effectiveTier === "deep" ? 50_000 : 28_000)));
  const queueTimeoutMs = Math.max(6_000, Math.min(22_000, Math.round(totalBudgetMs * 0.75)));

  try {
    await acquireLlmSlot(priority, signal, queueTimeoutMs);
  } catch (err) {
    return { ok: false, cancelled: Boolean(signal?.aborted), busy: !signal?.aborted, reason: err?.message || "Cancelled" };
  }

  const deadlineAt = Date.now() + totalBudgetMs;

  try {
  if (!_aiRouterCache.status || Date.now() - _aiRouterCache.ts > 60_000) {
    await getAiRouterStatus().catch(() => null);
  }
  let endpoints = buildEndpoints(effectiveTier, effectiveTier === "research" && !model)
    .filter((ep) => bypassCooldown || !isCircuitOpen(ep.name));
  // If caller requested an explicit model owned by a specific provider, try that provider first
  // (while keeping every other provider behind it for seamless failover).
  if (model && model !== "auto") {
    const ownerIdx = endpoints.findIndex(
      (ep) => (Array.isArray(ep.allKnownModels) && ep.allKnownModels.includes(model))
        || (Array.isArray(ep.models) && ep.models.includes(model))
    );
    if (ownerIdx > 0) {
      endpoints = [endpoints[ownerIdx], ...endpoints.slice(0, ownerIdx), ...endpoints.slice(ownerIdx + 1)];
    }
  }
  const errors = [];
  let sawRateLimit = false;
  let endpointsAttempted = 0;
  let endpointsRateLimited = 0;
  let lastRateMsg = "";

  _telemetry.totalChatCalls += 1;

  for (const ep of endpoints) {
    if (signal?.aborted) {
      return { ok: false, cancelled: true, reason: "LLM request cancelled by caller" };
    }
    if (Date.now() >= deadlineAt) {
      errors.push(`deadline (${Math.round(totalBudgetMs / 1000)}s) reached`);
      break;
    }
    const modelCandidates = buildModelCandidatePoolForEndpoint(ep, model, bypassCooldown, effectiveTier);
    if (!modelCandidates.length) continue;
    endpointsAttempted += 1;
    let epSawRateLimit = false;

    for (const mdl of modelCandidates) {
      const remainingMs = deadlineAt - Date.now();
      if (signal?.aborted || remainingMs <= 1200) break;
      const t0 = Date.now();
      const baseAttemptMs = getEndpointTimeoutMs(ep.name, mdl);
      const cappedBaseMs = effectiveTier === "fast" ? Math.min(baseAttemptMs, 14_000) : baseAttemptMs;
      const timeoutMs = Math.max(2500, Math.min(cappedBaseMs, remainingMs));
      try {
        // Thinking models need extra headroom so reasoning doesn't truncate JSON output
        const isThinkingModel = /gemini-3-flash-preview|nemotron|qwen3|flint|intellect|arlen/i.test(String(mdl || "")) || Boolean(ep.reasoningEffort);
        const safeMaxTokens = isThinkingModel ? Math.max(maxTokens, /arlen/i.test(String(mdl || "")) ? 1000 : 1200) : maxTokens;
        const payload = {
          model: mdl,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          max_tokens: safeMaxTokens,
          temperature,
        };
        if (ep.reasoningEffort) {
          payload.reasoning_effort = ep.reasoningEffort;
        }
        if (jsonMode) {
          payload.response_format = { type: "json_object" };
        }

        let res = await fetchJsonWithTimeout(
          `${ep.baseUrl}/chat/completions`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${ep.apiKey}`,
            },
            body: JSON.stringify(payload),
          },
          timeoutMs,
          signal
        );

        // Single calm retry on transient HTTP 503 overload (only if enough budget remains)
        if (res.status === 503 && deadlineAt - Date.now() > 6000) {
          await new Promise((r) => setTimeout(r, 950));
          res = await fetchJsonWithTimeout(
            `${ep.baseUrl}/chat/completions`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${ep.apiKey}`,
              },
              body: JSON.stringify(payload),
            },
            Math.max(2500, Math.min(timeoutMs, deadlineAt - Date.now())),
            signal
          );
        }

        if (!res.ok && jsonMode && (res.status === 400 || res.status === 422) && deadlineAt - Date.now() > 4500) {
          const { response_format: _rf, ...fallbackPayload } = payload;
          res = await fetchJsonWithTimeout(
            `${ep.baseUrl}/chat/completions`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${ep.apiKey}`,
              },
              body: JSON.stringify(fallbackPayload),
            },
            Math.max(2500, Math.min(timeoutMs, deadlineAt - Date.now())),
            signal
          );
        }

        if (!res.ok && payload.reasoning_effort && (res.status === 400 || res.status === 422) && deadlineAt - Date.now() > 4500) {
          const { response_format: _rf2, reasoning_effort: _re2, ...noEffortPayload } = payload;
          res = await fetchJsonWithTimeout(
            `${ep.baseUrl}/chat/completions`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${ep.apiKey}`,
              },
              body: JSON.stringify(noEffortPayload),
            },
            Math.max(2500, Math.min(timeoutMs, deadlineAt - Date.now())),
            signal
          );
        }

        const msg = res.data?.choices?.[0]?.message;
        // Never emit raw reasoning_content when content is empty (means model exhausted tokens thinking)
        const rawContent = String(msg?.content || "").trim();
        const content = rawContent.replace(/^\s*Here(?:'s| is) a thinking process:[\s\S]*$/i, "").trim();
        const elapsedMs = Date.now() - t0;
        if (res.ok && content) {
          const usage = res.data.usage || {};
          const pTok = Number(usage.prompt_tokens || 0);
          const cTok = Number(usage.completion_tokens || 0);
          const tTok = Number(usage.total_tokens || pTok + cTok || 0);
          clearGlobalRateLimitCooldown();
          recordCircuitSuccess(ep.name);
          if (ep.name === "ollama-local") _ollamaConsecTimeouts = 0;
          markModelStatus(mdl, true, elapsedMs);
          markProviderStatus(ep.name, true, { model: res.data.model || mdl, latencyMs: elapsedMs, tokens: tTok, status: "OK" });
          _telemetry.successfulChatCalls += 1;
          _telemetry.promptTokens += pTok;
          _telemetry.completionTokens += cTok;
          _telemetry.totalTokensUsed += tTok;
          _telemetry.lastProvider = ep.name;
          _telemetry.lastModel = res.data.model || mdl;
          _telemetry.lastLatencyMs = elapsedMs;
          _telemetry.lastCallAt = new Date().toISOString();
          _telemetry.lastError = null;
          pushAiActivity({
            type: "CHAT",
            purpose,
            tier: effectiveTier,
            provider: ep.name,
            model: res.data.model || mdl,
            tokens: tTok,
            ms: elapsedMs,
            summary: `${purpose} [${ep.label || ep.name}] (${elapsedMs}ms): ${content.slice(0, 82).replace(/\s+/g, " ")}`,
          });
          return {
            ok: true,
            provider: ep.name,
            tier: effectiveTier,
            baseUrl: ep.baseUrl,
            model: res.data.model || mdl,
            latencyMs: elapsedMs,
            content,
            usage: res.data.usage || null,
          };
        }

        const errMsg = res.data?.error?.message || res.data?.errors?.[0]?.message || "";
        errors.push(`${ep.name}/${mdl}: HTTP ${res.status} ${errMsg || (!content && res.ok ? "empty content" : "")}`.trim());

        if (res.ok && !content) {
          _modelCooldownUntil.set(`${ep.name}:${mdl}`, Date.now() + 60_000);
          markModelStatus(mdl, false, elapsedMs, "Empty content (reasoning exhausted max_tokens)");
          markProviderStatus(ep.name, false, { errText: `${mdl}: empty content`, status: "PARTIAL" });
          continue;
        }

        if (res.status === 401) {
          _endpointCooldownUntil.set(ep.name, Date.now() + 30 * 60_000);
          markModelStatus(mdl, false, elapsedMs, "HTTP 401 Invalid API Key (30m cooldown)", "AUTH_ERR");
          markProviderStatus(ep.name, false, { errText: `401 Invalid API Key (30m)`, status: "AUTH_ERR" });
          if (_aiEventListener) {
            try { _aiEventListener({ category: "AI", source: ep.name, status: "AUTH_401", ok: false, ms: elapsedMs, message: `HTTP 401 Invalid API Key on ${mdl} (cooled 30m)` }); } catch {}
          }
          break; // Jump straight to next provider!
        }

        if (res.status === 402 || /insufficient_quota|credit balance|billing|exceeded your current quota|payment required/i.test(errMsg)) {
          sawRateLimit = true;
          lastRateMsg = errMsg || `HTTP ${res.status} credit/quota exhausted`;
          _endpointCooldownUntil.set(ep.name, Date.now() + 30 * 60_000);
          markModelStatus(mdl, false, elapsedMs, `Quota/Credit exhausted: ${errMsg}`, "BILLING");
          markProviderStatus(ep.name, false, { errText: `Credit/Quota exhausted (30m): ${errMsg}`, status: "BILLING" });
          if (_aiEventListener) {
            try { _aiEventListener({ category: "AI", source: ep.name, status: "BILLING", ok: false, ms: elapsedMs, message: `${mdl}: credit/billing exhausted (cooled 30m)` }); } catch {}
          }
          break;
        }

        if (res.status === 403) {
          const isPlanGate = /not available on the workers free plan|paid plan|upgrade/i.test(errMsg);
          _modelCooldownUntil.set(`${ep.name}:${mdl}`, Date.now() + (isPlanGate ? 6 * 3600_000 : 30 * 60_000));
          markModelStatus(mdl, false, elapsedMs, `HTTP 403 ${errMsg}`, "BLOCKED");
          markProviderStatus(ep.name, false, { errText: `403 ${errMsg}`, status: "FORBIDDEN" });
          if (!isPlanGate) break;
          continue;
        }

        if (res.status === 429) {
          sawRateLimit = true;
          epSawRateLimit = true;
          lastRateMsg = errMsg;
          const isCfDailyNeurons = ep.name === "cloudflare-direct" && /neuron|daily.*limit|free allocation|quota/i.test(errMsg);
          const isDailyCap = isCfDailyNeurons || /requests per day|\bRPD\b|limit \d+.*used \d+|quota.*day|daily.*limit/i.test(errMsg);
          let retryMs = 20_000;
          if (isDailyCap) {
            retryMs = 30 * 60_000; // Cool exhausted daily-quota model/endpoint for 30m
          } else if (/try again in (?:(\d+)m)?(\d+(?:\.\d+)?)s/i.test(errMsg)) {
            const mins = Number(RegExp.$1 || 0);
            const secs = Number(RegExp.$2 || 0);
            retryMs = Math.min(5 * 60_000, Math.ceil((mins * 60 + secs) * 1000) + 1500);
          }
          if (isCfDailyNeurons) {
            _endpointCooldownUntil.set(ep.name, Date.now() + retryMs);
            markProviderStatus(ep.name, false, { errText: "Daily Neurons limit (30m)", status: "QUOTA" });
            break; // Immediately move to Gemini / OpenRouter / freellmapi!
          }
          _modelCooldownUntil.set(`${ep.name}:${mdl}`, Date.now() + retryMs);
          markModelStatus(mdl, false, elapsedMs, isDailyCap ? "429 RPD EXHAUSTED (30m)" : `429 ${errMsg}`, isDailyCap ? "QUOTA" : "COOLING");
          markProviderStatus(ep.name, false, { errText: isDailyCap ? `${mdl}: 429 RPD (30m)` : `429 ${errMsg}`, status: isDailyCap ? "QUOTA" : "COOLING" });
          continue; // Failover immediately to next candidate model!
        }

        if (res.status >= 500 || !res.ok) {
          _modelCooldownUntil.set(`${ep.name}:${mdl}`, Date.now() + (res.status === 503 ? 18_000 : 45_000));
          markModelStatus(mdl, false, elapsedMs, `HTTP ${res.status} ${errMsg}`, "COOLING");
          markProviderStatus(ep.name, false, { errText: `HTTP ${res.status} ${errMsg}`, status: "COOLING" });
        }
      } catch (err) {
        const isTimeout = err?.name === "AbortError";
        const errTxt = isTimeout ? `timeout (${timeoutMs}ms)` : err?.message || "failed";
        recordCircuitFailure(ep.name);
        if (ep.name === "ollama-local" && isTimeout) {
          _ollamaConsecTimeouts += 1;
          if (_ollamaConsecTimeouts >= 2) {
            _endpointCooldownUntil.set("ollama-local", Date.now() + 5 * 60_000);
            _ollamaConsecTimeouts = 0;
            if (_aiEventListener) {
              try { _aiEventListener({ category: "AI", source: "ollama-local", status: "COOLING", ok: false, ms: Date.now() - t0, message: "2 consecutive local timeouts — cooling 5m so cloud providers answer fast" }); } catch {}
            }
          }
        }
        _modelCooldownUntil.set(`${ep.name}:${mdl}`, Date.now() + 45_000);
        markModelStatus(mdl, false, Date.now() - t0, errTxt, isTimeout ? "TIMEOUT" : "COOLING");
        markProviderStatus(ep.name, false, { errText: errTxt, status: isTimeout ? "TIMEOUT" : "COOLING", isTimeout });
        if (_aiEventListener) {
          try { _aiEventListener({ category: "AI", source: ep.name, status: isTimeout ? "TIMEOUT" : "ERR", ok: false, ms: Date.now() - t0, message: `${mdl}: ${errTxt}` }); } catch {}
        }
        errors.push(`${ep.name}/${mdl}: ${errTxt}`);
      }
    }
    if (epSawRateLimit) endpointsRateLimited += 1;
  }

  _telemetry.failedChatCalls += 1;
  _telemetry.lastError = errors.join("; ");
  const allAttemptedRateLimited = endpointsAttempted > 0 && endpointsRateLimited >= endpointsAttempted;
  if (sawRateLimit && allAttemptedRateLimited) {
    _rateLimitConsecutive += 1;
    const waitSec = Math.min(45, 12 * Math.pow(2, Math.min(2, _rateLimitConsecutive - 1)));
    _chatRateLimitUntil = Date.now() + waitSec * 1000;
    _telemetry.rateLimitedUntil = _chatRateLimitUntil;
    _telemetry.rateLimitHint =
      lastRateMsg || "All configured providers are cooling briefly after rate limits.";
    pushAiActivity({
      type: "COOLDOWN",
      purpose,
      provider: endpoints.map((e) => e.name).join("+"),
      summary: `All providers cooling (${waitSec}s) · ${errors[0]?.slice(0, 75) || "429"}`,
    });
  }
  return {
    ok: false,
    rateLimited: isLlmInCooldown(),
    creditExhausted: sawRateLimit || isLlmInCooldown(),
    reason: isLlmInCooldown()
      ? _telemetry.rateLimitHint
      : errors[0] || "No LLM provider is currently reachable.",
    errors,
  };
  } finally {
    releaseLlmSlot();
  }
}

/**
 * Extract valid JSON from LLM response, handling markdown fences and leading prose.
 */
function findBalancedJsonSlice(str) {
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch !== "{" && ch !== "[") continue;
    const stack = [ch === "{" ? "}" : "]"];
    let inString = false;
    let escaped = false;
    for (let j = i + 1; j < str.length; j += 1) {
      const c = str[j];
      if (inString) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === "\"") inString = false;
        continue;
      }
      if (c === "\"") {
        inString = true;
      } else if (c === "{") {
        stack.push("}");
      } else if (c === "[") {
        stack.push("]");
      } else if (c === "}" || c === "]") {
        if (c !== stack[stack.length - 1]) break;
        stack.pop();
        if (stack.length === 0) {
          const slice = str.slice(i, j + 1);
          try {
            return JSON.parse(slice);
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}

export function extractJsonFromLLM(text) {
  if (!text || typeof text !== "string") return null;
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/gi, "")
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const balanced = findBalancedJsonSlice(cleaned);
    if (balanced !== null) return balanced;
    const firstObj = cleaned.indexOf("{");
    const lastObj = cleaned.lastIndexOf("}");
    if (firstObj !== -1 && lastObj > firstObj) {
      try {
        return JSON.parse(cleaned.slice(firstObj, lastObj + 1));
      } catch {
        // ignore
      }
    }
    const firstArr = cleaned.indexOf("[");
    const lastArr = cleaned.lastIndexOf("]");
    if (firstArr !== -1 && lastArr > firstArr) {
      try {
        return JSON.parse(cleaned.slice(firstArr, lastArr + 1));
      } catch {
        // ignore
      }
    }
  }
  return null;
}

/**
 * Convenience wrapper that enforces JSON parsing from chatWithFreeLLM (with 1 repair retry if malformed).
 */
export async function chatJsonWithFreeLLM({
  systemPrompt,
  userPrompt,
  model = null,
  maxTokens = 1000,
  temperature = 0.25,
  purpose = "json-research",
  tier = null,
  bypassCooldown = false,
  priority = 5,
  signal = null,
  timeoutMs = null,
}) {
  const sys = `${systemPrompt}\nCRITICAL: Respond with ONLY valid JSON (no markdown, no explanation outside JSON). Never copy placeholder descriptions or example labels verbatim; write real data-grounded values.`;
  const res = await chatWithFreeLLM({
    systemPrompt: sys,
    userPrompt,
    model,
    maxTokens,
    temperature,
    purpose,
    tier,
    jsonMode: true,
    bypassCooldown,
    priority,
    signal,
    timeoutMs,
  });
  if (!res.ok) {
    return {
      ok: false,
      rateLimited: Boolean(res.rateLimited),
      creditExhausted: Boolean(res.creditExhausted || res.rateLimited),
      data: null,
      raw: null,
      error: res.reason,
    };
  }

  let parsed = extractJsonFromLLM(res.content);
  if (parsed) {
    return { ok: true, data: parsed, provider: res.provider, model: res.model, usage: res.usage, raw: res.content };
  }

  // Only attempt JSON repair if the raw response actually looks like malformed JSON content
  const repairInput = String(res.content || "").trim().slice(0, 3500);
  if (!signal?.aborted && (repairInput.includes("{") || repairInput.includes("["))) {
    const repair = await chatWithFreeLLM({
      systemPrompt: "Fix the malformed JSON below and return ONLY valid JSON.",
      userPrompt: repairInput,
      model: null, // allow healthy failover model for repair too!
      maxTokens,
      temperature: 0.1,
      purpose: `${purpose}-repair`,
      tier: "fast",
      jsonMode: true,
      bypassCooldown,
      signal,
      timeoutMs: 14_000,
    });
    if (repair.ok) {
      parsed = extractJsonFromLLM(repair.content);
      const isOnlyRepairError =
        parsed && typeof parsed === "object" && !Array.isArray(parsed) && Object.keys(parsed).length === 1 && "error" in parsed;
      if (parsed && !isOnlyRepairError) {
        return { ok: true, data: parsed, provider: repair.provider, model: repair.model, usage: repair.usage, raw: res.content };
      }
    }
  }
  return { ok: false, data: null, raw: res.content, error: "LLM output was not valid JSON" };
}
