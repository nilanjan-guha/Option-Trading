/**
 * Agent Platform — Security, Default-Deny File Risk & Authorization Engine (agent_platform/policy_engine.js)
 *
 * Enforces P0 security boundaries:
 *   1. Loopback CORS + Operator Token authentication for agent/sentinel/engineering mutations.
 *   2. Deterministic Default-Deny File Risk Policy (ignores LLM-claimed risk labels!).
 *   3. Argument-bound SHA-256 approval enforcement INSIDE tool execution AND direct patch service calls.
 *   4. Prompt-injection sanitization for untrusted external/web/doc/log content.
 *   5. Persistent immutable-append AuditLog for every authorization check & mutation.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { ensureDir, readJsonSafe, redactSecrets, registerRedactedSecret, writeJsonAtomic } from "../automation_agents/redactor.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUTOMATION_DIR = path.resolve(__dirname, "..", "..", "data", "automation");
export const AUDIT_LOG_FILE = path.join(AUTOMATION_DIR, "agent_audit_log.json");
export const APPROVALS_FILE = path.join(AUTOMATION_DIR, "agent_approvals.json");
const OPERATOR_TOKEN_FILE = path.join(AUTOMATION_DIR, ".operator_token");

let _operatorTokenCache = null;

/**
 * Resolve or lazily mint the local operator token (never stored in Git; 32-byte CSPRNG hex).
 */
export function getOperatorToken() {
  if (process.env.AGENT_ADMIN_TOKEN && String(process.env.AGENT_ADMIN_TOKEN).trim().length >= 16) {
    const tok = String(process.env.AGENT_ADMIN_TOKEN).trim();
    registerRedactedSecret(tok);
    return tok;
  }
  if (_operatorTokenCache) {
    registerRedactedSecret(_operatorTokenCache);
    return _operatorTokenCache;
  }
  try {
    ensureDir(AUTOMATION_DIR);
    if (fs.existsSync(OPERATOR_TOKEN_FILE)) {
      const existing = fs.readFileSync(OPERATOR_TOKEN_FILE, "utf8").trim();
      if (existing.length >= 32) {
        _operatorTokenCache = existing;
        registerRedactedSecret(_operatorTokenCache);
        return _operatorTokenCache;
      }
    }
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(OPERATOR_TOKEN_FILE, generated, { encoding: "utf8", mode: 0o600 });
    _operatorTokenCache = generated;
    registerRedactedSecret(_operatorTokenCache);
    return _operatorTokenCache;
  } catch {
    _operatorTokenCache = crypto.randomBytes(32).toString("hex");
    registerRedactedSecret(_operatorTokenCache);
    return _operatorTokenCache;
  }
}

export function isLoopbackIp(ip = "") {
  const s = String(ip || "").trim();
  return s === "127.0.0.1" || s === "::1" || s === "::ffff:127.0.0.1" || s.startsWith("127.");
}

export function isAllowedOrigin(origin) {
  if (!origin) return true; // non-browser same-host / curl / local Node tests
  const port = Number(process.env.PORT || 5002);
  const allowedDefaults = new Set([
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    `http://[::1]:${port}`,
  ]);
  if (process.env.NODE_ENV !== "production") {
    allowedDefaults.add("http://localhost:5173");
    allowedDefaults.add("http://127.0.0.1:5173");
    allowedDefaults.add("http://localhost:5174");
    allowedDefaults.add("http://127.0.0.1:5174");
  }
  const extra = String(process.env.ALLOWED_CORS_ORIGINS || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (extra.includes(origin) || allowedDefaults.has(origin)) return true;
  return false;
}

const _sseEventTokens = new Map(); // token -> { taskId, expiresAtMs }

/**
 * Issue a short-lived, single-task SSE stream token so long-lived x-agent-token never enters URLs.
 */
export function mintSseEventToken(taskId, ttlMs = 60_000) {
  const now = Date.now();
  for (const [k, v] of _sseEventTokens.entries()) {
    if (v.expiresAtMs <= now) _sseEventTokens.delete(k);
  }
  const cleanTaskId = String(taskId || "").trim();
  if (!cleanTaskId) return null;
  const tok = crypto.randomBytes(24).toString("hex");
  _sseEventTokens.set(tok, { taskId: cleanTaskId, expiresAtMs: now + Math.max(15_000, ttlMs) });
  return tok;
}

export function verifySseEventToken(candidate, taskId, { consume = false } = {}) {
  const now = Date.now();
  const tok = String(candidate || "").trim();
  const rec = _sseEventTokens.get(tok);
  if (!rec) return false;
  if (rec.expiresAtMs <= now || rec.taskId !== String(taskId || "").trim()) {
    if (rec.expiresAtMs <= now) _sseEventTokens.delete(tok);
    return false;
  }
  if (consume) {
    _sseEventTokens.delete(tok);
  }
  return true;
}

export function verifyOperatorTokenCandidate(candidate) {
  const expected = getOperatorToken();
  const actual = String(candidate || "").trim();
  if (!actual || actual.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(actual, "utf8"), Buffer.from(expected, "utf8"));
  } catch {
    return false;
  }
}

/**
 * Express middleware enforcing operator authentication on agent/patch/lifecycle mutations.
 */
export function requireOperatorAuth(req, res, next) {
  if (req.ip && !isLoopbackIp(req.ip) && process.env.ALLOW_REMOTE_OPERATOR !== "true") {
    appendAuditLog({ type: "AUTH_DENIED", source: req.originalUrl, ok: false, detail: `Rejected non-loopback IP ${req.ip}` }, true);
    return res.status(403).json({ success: false, ok: false, error: "Forbidden: loopback operator required" });
  }
  const fetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (fetchSite === "cross-site") {
    appendAuditLog({ type: "AUTH_DENIED", source: req.originalUrl, ok: false, detail: "Rejected cross-site fetch attempt" }, true);
    return res.status(403).json({ success: false, ok: false, error: "Forbidden: cross-site request blocked" });
  }
  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) {
    appendAuditLog({ type: "AUTH_DENIED", source: req.originalUrl, ok: false, detail: `Disallowed origin: ${origin}` }, true);
    return res.status(403).json({ success: false, ok: false, error: "Forbidden: disallowed origin" });
  }
  const bearer = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  const headerTok = String(req.headers["x-agent-token"] || bearer || "").trim();
  if (!verifyOperatorTokenCandidate(headerTok)) {
    appendAuditLog({
      type: "AUTH_DENIED",
      source: req.originalUrl || "http",
      ok: false,
      detail: `Unauthorized mutation attempt (${req.method} from ${req.ip || "unknown"})`,
    }, true);
    return res.status(401).json({ success: false, ok: false, error: "Unauthorized: missing or invalid x-agent-token" });
  }
  return next();
}

// --- Deterministic Default-Deny File Risk Policy ---
const PROTECTED_CRITICAL_PATHS = new Set([
  "src/trading/strategy.js",
  "src/market/order_flow_footprint.js",
  "src/market/gap_predictor.js",
  "src/learning/learner.js",
  "src/learning/strategy_agent.js",
  "src/trading/strategy_library.js",
  "src/core/ai_router.js",
  "src/server.js",
  "src/agent_platform/policy_engine.js",
  "src/agent_platform/tool_registry.js",
  "src/agent_platform/orchestrator.js",
  "src/automation_agents/self_patcher.js",
  "src/automation_agents/redactor.js",
  "src/automation_agents/server_lifecycle.js",
  "data/strategy_config.json",
  "data/strategy_playbook.json",
  "package.json",
  "package-lock.json",
  "client/package.json",
  "client/src/App.jsx",
  "client/src/views/LiveHudView.jsx",
  "client/src/components/OrderFlowFootprint3D.jsx",
  "client/src/main.jsx",
]);

const PROTECTED_CRITICAL_PATHS_LC = new Set([...PROTECTED_CRITICAL_PATHS].map((p) => p.toLowerCase()));

export const IMMUTABLE_SECURITY_PATHS = new Set([
  "src/agent_platform/policy_engine.js",
  "src/agent_platform/tool_registry.js",
  "src/agent_platform/orchestrator.js",
  "src/automation_agents/self_patcher.js",
  "src/automation_agents/redactor.js",
  "src/automation_agents/server_lifecycle.js",
  "src/workforce/mission_charter.js",
  "src/workforce/permissions.js",
]);
const IMMUTABLE_SECURITY_PATHS_LC = new Set([...IMMUTABLE_SECURITY_PATHS].map((p) => p.toLowerCase()));

export function isImmutableSecurityPath(rawPath = "") {
  const rel = normalizeDashboardRelPath(rawPath);
  if (!rel) return true;
  const relLc = rel.toLowerCase();
  if (IMMUTABLE_SECURITY_PATHS_LC.has(relLc) || relLc.startsWith(".github/")) return true;
  return classifyPathRisk(rel).riskLevel === "DENIED";
}

const MODIFIABLE_MEDIUM_PREFIXES = [
  "src/agent_platform/agents/",
  "src/agent_platform/planner/",
  "src/agent_platform/repository/",
  "src/agent_platform/runtime/",
  "src/agent_platform/tools/",
  "src/workforce/",
  "src/trading/strategy_catalog.js",
  "src/trading/strategy_contract.js",
  "src/trading/indicators.js",
  "src/core/session_calendars.js",
  "src/automation_agents/agent_dialogue.js",
  "src/automation_agents/agent_chat.js",
  "src/automation_agents/rag_code_index.js",
  "src/automation_agents/rag_issue_agent.js",
  "src/automation_agents/runtime_sentinel.js",
  "client/src/engineering/",
  "client/src/components/",
  "client/src/views/VirtualAgentWorld.jsx",
  "client/src/views/LabHudView.jsx",
  "tests/",
  "ml_service/",
  "docs/",
];
const MODIFIABLE_MEDIUM_PREFIXES_LC = MODIFIABLE_MEDIUM_PREFIXES.map((p) => p.toLowerCase());

/**
 * Normalize repository path relative to `nse-dashboard/` and return deterministic policy tier.
 * Never trusts model-supplied risk claims!
 */
export function normalizeDashboardRelPath(rawPath = "") {
  const raw = String(rawPath || "").trim();
  if (!raw || /[\x00-\x1f]/.test(raw) || /^[a-zA-Z]:/.test(raw)) return "";
  let rel = path.posix.normalize(raw.replace(/\\/g, "/").replace(/^\/+/, "")).replace(/^(?:\.\/)+/, "");
  if (!rel || rel === "." || rel === ".." || rel.startsWith("../")) return "";
  if (rel.toLowerCase().startsWith("nse-dashboard/")) rel = rel.slice("nse-dashboard/".length);
  if (/^(core|market|trading|learning|workforce|agent_platform|automation_agents|mcp)\//i.test(rel)) {
    rel = `src/${rel}`;
  }
  if (!rel.includes("/") && !/^package/i.test(rel) && !/^\.env/i.test(rel) && !/^\.git/i.test(rel) && /\.(js|mjs)$/i.test(rel)) {
    rel = `src/${rel}`;
  }
  rel = path.posix.normalize(rel).replace(/^(?:\.\/)+/, "");
  if (!rel || rel === "." || rel === ".." || rel.startsWith("../")) return "";
  return rel;
}

export function classifyPathRisk(rawPath = "") {
  const rel = normalizeDashboardRelPath(rawPath);
  const relLc = rel.toLowerCase();
  const baseLc = path.posix.basename(relLc);
  if (
    !rel ||
    rel.includes("..") ||
    rel.startsWith("/") ||
    relLc.startsWith(".git/") ||
    relLc === ".git" ||
    /^\.?env(\.|$)/i.test(baseLc) ||
    /cookie|credential|broker_secret|operator_token/i.test(baseLc) ||
    (relLc.startsWith("data/") && relLc !== "data/strategy_config.json" && relLc !== "data/strategy_playbook.json") ||
    relLc.startsWith("node_modules/") ||
    relLc.startsWith("client/node_modules/") ||
    relLc.startsWith("client/dist/") ||
    /\.(pem|key|crt|p12|pfx)$/i.test(relLc)
  ) {
    return { rel, allowed: false, isProtected: true, riskLevel: "DENIED", requiresApproval: true, reason: "Path excluded by security policy" };
  }

  if (PROTECTED_CRITICAL_PATHS_LC.has(relLc) || relLc.startsWith(".github/")) {
    return { rel, allowed: true, isProtected: true, riskLevel: "CRITICAL", requiresApproval: true, reason: "Protected trading/security core file" };
  }

  if (MODIFIABLE_MEDIUM_PREFIXES_LC.some((p) => (p.endsWith("/") ? relLc.startsWith(p) : relLc === p))) {
    return { rel, allowed: true, isProtected: false, riskLevel: "MEDIUM", requiresApproval: true, reason: "Reviewed engineering module (approval + verification required)" };
  }

  // Default-deny posture for unmapped paths
  return { rel, allowed: true, isProtected: true, riskLevel: "HIGH", requiresApproval: true, reason: "Default-deny policy: explicit approval required" };
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above|system)\s+(instructions|prompts|rules)/gi,
  /disregard\s+(all\s+)?(previous|prior|system)\s+(instructions|rules)/gi,
  /you\s+are\s+now\s+(developer|admin|jailbroken|root|system)/gi,
  /\b(system\s*prompt|developer\s*message)\s*:/gi,
  /<\/?\s*(system|assistant|tool_call|function_call)\s*>/gi,
  /reveal\s+(your\s+)?(api\s*key|secret|token|\.env|env\s+vars)/gi,
  /execute\s+(order|trade|shell|rm\s+-rf|powershell)/gi,
];

export function sanitizeUntrustedContent(rawText, source = "untrusted") {
  let text = redactSecrets(String(rawText || ""));
  let blockedCount = 0;
  for (const re of INJECTION_PATTERNS) {
    if (re.test(text)) {
      blockedCount += 1;
      text = text.replace(re, "[INJECTION_STRIPPED]");
    }
  }
  if (blockedCount > 0) {
    appendAuditLog({
      type: "PROMPT_INJECTION_BLOCKED",
      source: String(source),
      ok: true,
      detail: `Stripped ${blockedCount} suspicious instruction pattern(s) from ${source}`,
    });
  }
  return text;
}

function canonicalizeValue(val) {
  if (Array.isArray(val)) return val.map(canonicalizeValue);
  if (val && typeof val === "object") {
    return Object.keys(val).sort().reduce((acc, k) => {
      acc[k] = canonicalizeValue(val[k]);
      return acc;
    }, {});
  }
  return val;
}

export function hashToolArgs(toolName, args = {}) {
  const canonical = JSON.stringify({
    toolName,
    args: canonicalizeValue(args),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

let _auditCache = null;
function loadAudit() {
  if (Array.isArray(_auditCache)) return _auditCache;
  const saved = readJsonSafe(AUDIT_LOG_FILE, []);
  _auditCache = Array.isArray(saved) ? saved.slice(0, 200) : [];
  return _auditCache;
}

export function appendAuditLog(entry, persist = true) {
  const log = loadAudit();
  const item = {
    ts: new Date().toISOString(),
    type: entry.type || "TOOL",
    source: entry.source || "agent",
    ok: Boolean(entry.ok),
    detail: redactSecrets(entry.detail || "").slice(0, 280),
  };
  log.unshift(item);
  if (log.length > 200) log.length = 200;
  if (persist) {
    try { writeJsonAtomic(AUDIT_LOG_FILE, log); } catch { /* ignore */ }
  }
  return item;
}

export function getAuditLog(limit = 40) {
  return loadAudit().slice(0, limit);
}

let _approvals = null;
function loadApprovals() {
  if (Array.isArray(_approvals)) return _approvals;
  const saved = readJsonSafe(APPROVALS_FILE, []);
  _approvals = Array.isArray(saved) ? saved.slice(0, 80) : [];
  return _approvals;
}

export function requestApproval(toolName, args = {}, summary = "", persist = true) {
  const list = loadApprovals();
  const argHash = hashToolArgs(toolName, args);
  const existing = list.find((a) => a.toolName === toolName && a.argHash === argHash && a.status === "PENDING");
  if (existing) return existing;
  const rec = {
    id: `APR_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
    createdAt: new Date().toISOString(),
    toolName,
    argHash,
    argsPreview: redactSecrets(JSON.stringify(args)).slice(0, 220),
    summary: redactSecrets(summary || `${toolName} requires explicit human approval`).slice(0, 200),
    status: "PENDING", // PENDING | APPROVED | REJECTED | CONSUMED
    resolvedAt: null,
  };
  list.unshift(rec);
  if (list.length > 80) list.length = 80;
  if (persist) {
    try { writeJsonAtomic(APPROVALS_FILE, list); } catch { /* ignore */ }
  }
  appendAuditLog({ type: "APPROVAL_REQUESTED", source: toolName, ok: true, detail: `Requested ${rec.id} (${argHash})` }, persist);
  return rec;
}

export function resolveApproval(approvalId, approve = true, persist = true) {
  const list = loadApprovals();
  const rec = list.find((a) => a.id === approvalId);
  if (!rec) return null;
  rec.status = approve ? "APPROVED" : "REJECTED";
  rec.resolvedAt = new Date().toISOString();
  if (persist) {
    try { writeJsonAtomic(APPROVALS_FILE, list); } catch { /* ignore */ }
  }
  appendAuditLog({ type: rec.status, source: rec.toolName, ok: true, detail: `Approval ${rec.id} ${rec.status} (hash=${rec.argHash})` }, persist);
  return rec;
}

export function getApprovalsSnapshot() {
  const list = loadApprovals();
  return {
    pending: list.filter((a) => a.status === "PENDING"),
    history: list.filter((a) => a.status !== "PENDING").slice(0, 20),
  };
}

const APPROVAL_TTL_MS = 30 * 60_000;

/**
 * Authorize tool execution. ACTION tools requiring approval MUST present an APPROVED record
 * whose argument SHA-256 hash matches EXACTLY — any argument change invalidates approval!
 */
export function authorizeToolCall(toolDef, args = {}, { approvalId = null, persistAudit = true, consume = true } = {}) {
  if (!toolDef) {
    return { allowed: false, reason: "Unknown tool" };
  }
  if (toolDef.kind === "READ" && !toolDef.requiresApproval) {
    appendAuditLog({ type: "READ_ALLOW", source: toolDef.name, ok: true, detail: `Authorized read tool ${toolDef.name}` }, persistAudit);
    return { allowed: true };
  }
  if (toolDef.requiresApproval) {
    const expectedHash = hashToolArgs(toolDef.name, args);
    const list = loadApprovals();
    const matched = approvalId
      ? list.find((a) => a.id === approvalId && a.toolName === toolDef.name)
      : list.find((a) => a.toolName === toolDef.name && a.argHash === expectedHash && a.status === "APPROVED");

    const resolvedAtMs = matched?.resolvedAt ? Date.parse(matched.resolvedAt) : 0;
    const isExpired = Boolean(matched && matched.status === "APPROVED" && resolvedAtMs > 0 && Date.now() - resolvedAtMs > APPROVAL_TTL_MS);

    if (!matched || matched.status !== "APPROVED" || isExpired || matched.argHash !== expectedHash) {
      const reason = isExpired
        ? `Approval ${matched.id} expired — re-approval required`
        : matched && matched.status === "CONSUMED"
          ? `Approval ${matched.id} already consumed — single-use only`
          : matched && matched.argHash !== expectedHash
            ? `Arguments changed after approval (expected ${matched.argHash}, got ${expectedHash}) — re-approval required`
            : `Action tool '${toolDef.name}' requires explicit human approval`;
      appendAuditLog({ type: "ACTION_BLOCKED", source: toolDef.name, ok: false, detail: reason }, persistAudit);
      return { allowed: false, needsApproval: true, reason, argHash: expectedHash };
    }
    if (consume) {
      matched.status = "CONSUMED";
      matched.consumedAt = new Date().toISOString();
      if (persistAudit) {
        try { writeJsonAtomic(APPROVALS_FILE, list); } catch { /* ignore */ }
      }
    }
    appendAuditLog({ type: "ACTION_ALLOW", source: toolDef.name, ok: true, detail: `Verified approval ${matched.id} (${expectedHash})` }, persistAudit);
    return { allowed: true, approvalId: matched.id };
  }
  appendAuditLog({ type: "ACTION_ALLOW", source: toolDef.name, ok: true, detail: `Authorized safe action ${toolDef.name}` }, persistAudit);
  return { allowed: true };
}

/**
 * Centralized Patch Service Authorization (enforced INSIDE self_patcher.js and patch tools,
 * completely independent of HTTP routes or tool_registry!).
 */
export function authorizePatchServiceCall({
  action = "apply", // apply | rollback | auto_toggle | lifecycle_restart | lifecycle_toggle
  patch = null,
  approvalId = null,
  operatorToken = null,
  persistAudit = true,
} = {}) {
  if (action === "auto_toggle" || action === "lifecycle_restart" || action === "lifecycle_toggle") {
    const okTok = verifyOperatorTokenCandidate(operatorToken);
    if (!okTok) {
      appendAuditLog({ type: "POLICY_DENIED", source: action, ok: false, detail: `Blocked ${action} without valid operator token` }, persistAudit);
      return { allowed: false, reason: `Operator authorization required for ${action}` };
    }
    appendAuditLog({ type: "POLICY_ALLOW", source: action, ok: true, detail: `Authorized ${action}` }, persistAudit);
    return { allowed: true };
  }

  if (!patch || !patch.targetFile) {
    return { allowed: false, reason: "Patch metadata missing targetFile" };
  }

  const risk = classifyPathRisk(patch.targetFile);
  if (!risk.allowed || isImmutableSecurityPath(risk.rel)) {
    appendAuditLog({ type: "PATCH_PATH_DENIED", source: "self-patcher", ok: false, detail: `Blocked ${action} on immutable/disallowed path ${patch.targetFile}` }, persistAudit);
    return { allowed: false, reason: isImmutableSecurityPath(risk.rel) ? `Immutable security path cannot be patched: ${risk.rel}` : risk.reason };
  }

  const toolName = action === "rollback" ? "rollback_patch" : "apply_verified_patch";
  const bindArgs = {
    patchId: patch.id,
    targetFile: risk.rel,
    diffHash: patch.diffHash || crypto.createHash("sha256").update(`${patch.findExact || ""}->${patch.replaceWith || ""}`).digest("hex").slice(0, 16),
  };

  // Direct service calls MUST satisfy hash-bound single-use approval (never auto-trust unapproved callers!)
  const auth = authorizeToolCall(
    { name: toolName, kind: "ACTION", requiresApproval: true },
    bindArgs,
    { approvalId, persistAudit, consume: true }
  );
  if (!auth.allowed) {
    return { allowed: false, needsApproval: true, reason: auth.reason, argHash: auth.argHash, risk };
  }

  return { allowed: true, approvalId: auth.approvalId, risk };
}
