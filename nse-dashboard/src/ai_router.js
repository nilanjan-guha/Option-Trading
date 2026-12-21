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
const ROOT_ENV_PATH = path.resolve(__dirname, "..", "..", ".env");
const DEFAULT_TIMEOUT_MS = 28000;

function readEnvFileMap() {
  const map = {};
  try {
    if (!fs.existsSync(ROOT_ENV_PATH)) return map;
    const lines = fs.readFileSync(ROOT_ENV_PATH, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$/);
      if (!m) continue;
      map[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {
    // ignore read errors
  }
  return map;
}

function getEnvVar(name, fallback = "") {
  if (process.env[name]) return process.env[name];
  const fileMap = readEnvFileMap();
  return fileMap[name] || fallback;
}

function buildEndpoints() {
  const endpoints = [];
  const customUrl = getEnvVar("LLM_BASE_URL");
  const customKey = getEnvVar("LLM_API_KEY", "free-llm-key");
  if (customUrl) {
    endpoints.push({
      name: "custom",
      baseUrl: customUrl.replace(/\/+$/, ""),
      apiKey: customKey,
      models: [getEnvVar("LLM_MODEL", "auto")],
    });
  }

  // Direct Groq OpenAI-compatible fast failover (verified HTTP 200 ~600ms with zero schema echoing)
  const groqKey = getEnvVar("GROQ_API_KEY");
  if (groqKey) {
    endpoints.push({
      name: "groq-direct",
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: groqKey,
      models: ["qwen/qwen3.8-27b", "openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    });
  }

  const freeUrl = getEnvVar("FREELLMAPI_URL", "http://127.0.0.1:3001/v1").replace(/\/+$/, "");
  const freeKey = getEnvVar("FREELLMAPI_API_KEY", "freellmapi-local");
  endpoints.push({
    name: "freellmapi-3001",
    baseUrl: freeUrl,
    apiKey: freeKey,
    models: null,
  });
  return endpoints;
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
  modelHealth: {},
  recentActivity: [],
};

function pushAiActivity(entry) {
  _telemetry.recentActivity = [
    { ts: new Date().toLocaleTimeString("en-IN"), ...entry },
    ..._telemetry.recentActivity,
  ].slice(0, 30);
}

export function getAiTelemetry() {
  return {
    ..._telemetry,
    rateLimitedUntil: _chatRateLimitUntil > Date.now() ? _chatRateLimitUntil : 0,
    rateLimitSecondsLeft: _chatRateLimitUntil > Date.now() ? Math.ceil((_chatRateLimitUntil - Date.now()) / 1000) : 0,
    coolingModels: [..._modelCooldownUntil.entries()]
      .filter(([, until]) => until > Date.now())
      .map(([model, until]) => ({ model, secondsLeft: Math.ceil((until - Date.now()) / 1000) })),
  };
}

export function isLlmInCooldown() {
  return Date.now() < _chatRateLimitUntil;
}

export function clearLlmCooldown() {
  _chatRateLimitUntil = 0;
  _rateLimitConsecutive = 0;
  _modelCooldownUntil.clear();
  _telemetry.rateLimitedUntil = 0;
  _telemetry.rateLimitHint = null;
}

function markModelStatus(model, ok, latencyMs = 0, errText = "") {
  const prev = _telemetry.modelHealth[model] || { okCount: 0, failCount: 0, avgMs: 0, lastError: null };
  const totalOk = ok ? prev.okCount + 1 : prev.okCount;
  const avgMs = ok && latencyMs > 0
    ? Math.round((prev.avgMs * prev.okCount + latencyMs) / totalOk)
    : prev.avgMs;
  _telemetry.modelHealth[model] = {
    okCount: totalOk,
    failCount: ok ? prev.failCount : prev.failCount + 1,
    avgMs,
    lastStatus: ok ? "OK" : "COOLING",
    lastError: ok ? null : String(errText || "").slice(0, 100),
  };
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch freellmapi monthly usage stats (GET /v1/usage) when unified key is configured.
 */
export async function getFreeLLMUsage() {
  const endpoints = buildEndpoints().filter((ep) => ep.name !== "groq-direct");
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
    return { ..._aiRouterCache.status, telemetry: getAiTelemetry() };
  }
  const endpoints = buildEndpoints();
  const results = await Promise.all(
    endpoints.map(async (ep) => {
      try {
        const res = await fetchJsonWithTimeout(
          `${ep.baseUrl}/models`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${ep.apiKey}`,
            },
          },
          3000
        );
        const models = Array.isArray(res.data?.data) ? res.data.data.map((m) => m.id) : [];
        return {
          name: ep.name,
          baseUrl: ep.baseUrl,
          hasKey: Boolean(ep.apiKey && ep.apiKey !== "freellmapi-local"),
          online: res.ok,
          status: res.status,
          modelCount: models.length,
          allModels: models,
          sampleModels: models.slice(0, 12),
        };
      } catch (err) {
        return {
          name: ep.name,
          baseUrl: ep.baseUrl,
          hasKey: Boolean(ep.apiKey && ep.apiKey !== "freellmapi-local"),
          online: false,
          error: err?.name === "AbortError" ? "timeout" : err?.message || "unreachable",
        };
      }
    })
  );

  const active = results.find((r) => r.online) || null;
  const maxModels = results.reduce((mx, r) => (r.online ? Math.max(mx, r.modelCount || 0) : mx), 0);
  const usage = results.some((r) => r.name === "freellmapi-3001" && r.online) ? await getFreeLLMUsage() : null;
  const snapshot = {
    ok: Boolean(active),
    activeProvider: active?.name || null,
    activeBaseUrl: active?.baseUrl || null,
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
  const endpoints = buildEndpoints().filter((ep) => ep.name !== "groq-direct");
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

function buildModelCandidatePoolForEndpoint(ep, requestedModel = null, bypassCooldown = false) {
  if (Array.isArray(ep.models) && ep.models.length > 0) {
    const pick = [];
    if (requestedModel && requestedModel !== "auto" && ep.models.includes(requestedModel)) pick.push(requestedModel);
    for (const m of ep.models) {
      if (!pick.includes(m) && (bypassCooldown || Date.now() >= (_modelCooldownUntil.get(`${ep.name}:${m}`) || 0))) {
        pick.push(m);
      }
    }
    return pick.length ? pick.slice(0, 3) : ep.models.slice(0, 2);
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
 * Send a chat completion request through freellmapi with per-model 429 failover & telemetry.
 */
export async function chatWithFreeLLM({
  systemPrompt = "You are an expert Indian index options (NIFTY, BANKNIFTY, SENSEX) quantitative researcher.",
  userPrompt,
  model = null,
  maxTokens = 900,
  temperature = 0.25,
  purpose = "analysis",
  jsonMode = false,
  bypassCooldown = false,
} = {}) {
  if (!userPrompt || typeof userPrompt !== "string") {
    return { ok: false, reason: "userPrompt is required" };
  }

  if (!bypassCooldown && isLlmInCooldown()) {
    const secs = Math.ceil((_chatRateLimitUntil - Date.now()) / 1000);
    return {
      ok: false,
      rateLimited: true,
      reason: `Provider cooldown (${secs}s left). ${_telemetry.rateLimitHint || "Add free keys (Groq/Gemini/Cerebras) in freellmapi Keys page for higher limits."}`,
    };
  }

  if (!_aiRouterCache.status) {
    await getAiRouterStatus().catch(() => null);
  }
  const endpoints = buildEndpoints();
  const errors = [];
  let sawRateLimit = false;
  let lastRateMsg = "";

  _telemetry.totalChatCalls += 1;

  for (const ep of endpoints) {
    const modelCandidates = buildModelCandidatePoolForEndpoint(ep, model, bypassCooldown);
    for (const mdl of modelCandidates) {
      const t0 = Date.now();
      try {
        const payload = {
          model: mdl,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          max_tokens: maxTokens,
          temperature,
        };
        if (jsonMode) {
          payload.response_format = { type: "json_object" };
        }

        let res = await fetchJsonWithTimeout(`${ep.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${ep.apiKey}`,
          },
          body: JSON.stringify(payload),
        });

        if (!res.ok && jsonMode && (res.status === 400 || res.status === 422)) {
          const { response_format: _rf, ...fallbackPayload } = payload;
          res = await fetchJsonWithTimeout(`${ep.baseUrl}/chat/completions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${ep.apiKey}`,
            },
            body: JSON.stringify(fallbackPayload),
          });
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
          clearLlmCooldown();
          markModelStatus(mdl, true, elapsedMs);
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
            provider: ep.name,
            model: res.data.model || mdl,
            tokens: tTok,
            summary: `${purpose} (${elapsedMs}ms): ${content.slice(0, 90).replace(/\s+/g, " ")}`,
          });
          return {
            ok: true,
            provider: ep.name,
            baseUrl: ep.baseUrl,
            model: res.data.model || mdl,
            latencyMs: elapsedMs,
            content,
            usage: res.data.usage || null,
          };
        }

        const errMsg = res.data?.error?.message || "";
        errors.push(`${ep.name}/${mdl}: HTTP ${res.status} ${errMsg}`.trim());

        if (res.status === 429) {
          sawRateLimit = true;
          lastRateMsg = errMsg;
          const retryMs = /try again in (\d+(?:\.\d+)?)s/i.test(errMsg)
            ? Math.min(45_000, Math.ceil(Number(RegExp.$1) * 1000) + 1500)
            : 20_000;
          _modelCooldownUntil.set(`${ep.name}:${mdl}`, Date.now() + retryMs);
          markModelStatus(mdl, false, elapsedMs, `429 ${errMsg}`);
          continue; // Failover immediately to next candidate model!
        }
        if (res.status >= 500 || !res.ok) {
          _modelCooldownUntil.set(`${ep.name}:${mdl}`, Date.now() + 35_000);
          markModelStatus(mdl, false, elapsedMs, `HTTP ${res.status} ${errMsg}`);
        }
      } catch (err) {
        const errTxt = err?.name === "AbortError" ? "timeout" : err?.message || "failed";
        _modelCooldownUntil.set(`${ep.name}:${mdl}`, Date.now() + 35_000);
        markModelStatus(mdl, false, Date.now() - t0, errTxt);
        errors.push(`${ep.name}/${mdl}: ${errTxt}`);
      }
    }
  }

  _telemetry.failedChatCalls += 1;
  _telemetry.lastError = errors.join("; ");
  if (sawRateLimit) {
    _rateLimitConsecutive += 1;
    const waitSec = Math.min(45, 12 * Math.pow(2, Math.min(2, _rateLimitConsecutive - 1)));
    _chatRateLimitUntil = Date.now() + waitSec * 1000;
    _telemetry.rateLimitedUntil = _chatRateLimitUntil;
    _telemetry.rateLimitHint =
      lastRateMsg || "All free LLM candidates paused briefly. Add free Groq/Gemini keys in freellmapi Keys page for higher limits.";
    pushAiActivity({
      type: "COOLDOWN",
      purpose,
      provider: endpoints[0]?.name || "freellmapi",
      summary: `All failover models hit 429 (${waitSec}s cooldown) — Add free keys in freellmapi Keys page`,
    });
  }
  return {
    ok: false,
    rateLimited: isLlmInCooldown(),
    reason: isLlmInCooldown()
      ? _telemetry.rateLimitHint
      : errors[0] || "No free LLM router is currently reachable. Start freellmapi (`npm run dev`) first.",
    errors,
  };
}

/**
 * Extract valid JSON from LLM response, handling markdown fences and leading prose.
 */
export function extractJsonFromLLM(text) {
  if (!text || typeof text !== "string") return null;
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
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
  bypassCooldown = false,
}) {
  const sys = `${systemPrompt}\nCRITICAL: Respond with ONLY valid JSON (no markdown, no explanation outside JSON). Never copy placeholder descriptions or example labels verbatim; write real data-grounded values.`;
  const res = await chatWithFreeLLM({
    systemPrompt: sys,
    userPrompt,
    model,
    maxTokens,
    temperature,
    purpose,
    jsonMode: true,
    bypassCooldown,
  });
  if (!res.ok) return { ok: false, rateLimited: res.rateLimited, data: null, raw: null, error: res.reason };

  let parsed = extractJsonFromLLM(res.content);
  if (parsed) {
    return { ok: true, data: parsed, provider: res.provider, model: res.model, usage: res.usage, raw: res.content };
  }

  const repair = await chatWithFreeLLM({
    systemPrompt: "Fix the malformed JSON below and return ONLY valid JSON.",
    userPrompt: res.content.slice(0, 3500),
    model: res.model || model,
    maxTokens,
    temperature: 0.1,
    purpose: `${purpose}-repair`,
    jsonMode: true,
    bypassCooldown,
  });
  if (repair.ok) {
    parsed = extractJsonFromLLM(repair.content);
    if (parsed) {
      return { ok: true, data: parsed, provider: repair.provider, model: repair.model, usage: repair.usage, raw: repair.content };
    }
  }
  return { ok: false, data: null, raw: res.content, error: "LLM output was not valid JSON" };
}
