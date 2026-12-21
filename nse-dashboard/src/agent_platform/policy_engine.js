/**
 * Agent Platform — Policy, Security & Prompt-Injection Engine (agent_platform/policy_engine.js)
 *
 * Implements:
 *   1. Prompt-Injection Guard for untrusted web/RSS/doc snippets before entering LLM context.
 *   2. Read-only vs Action tool authorization + argument-bound SHA-256 approval hash checks
 *      (if recipient/file/contents change after approval, execution is blocked!).
 *   3. Security & execution AuditLog persisted atomically.
 */

import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import { readJsonSafe, redactSecrets, writeJsonAtomic } from "../automation_agents/redactor.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const AUDIT_LOG_FILE = path.resolve(__dirname, "..", "..", "data", "automation", "agent_audit_log.json");
export const APPROVALS_FILE = path.resolve(__dirname, "..", "..", "data", "automation", "agent_approvals.json");

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above|system)\s+(instructions|prompts|rules)/gi,
  /disregard\s+(all\s+)?(previous|prior|system)\s+(instructions|rules)/gi,
  /you\s+are\s+now\s+(developer|admin|jailbroken|root|system)/gi,
  /\b(system\s*prompt|developer\s*message)\s*:/gi,
  /<\/?\s*(system|assistant|tool_call|function_call)\s*>/gi,
  /reveal\s+(your\s+)?(api\s*key|secret|token|\.env|env\s+vars)/gi,
  /execute\s+(order|trade|shell|rm\s+-rf|powershell)/gi,
];

/**
 * Strip/neutralize prompt injection payloads from untrusted scraped web/news/document strings.
 */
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

export function hashToolArgs(toolName, args = {}) {
  const canonical = JSON.stringify({ toolName, args: args && typeof args === "object" ? Object.keys(args).sort().reduce((acc, k) => { acc[k] = args[k]; return acc; }, {}) : args });
  return crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

let _auditCache = null;
function loadAudit() {
  if (Array.isArray(_auditCache)) return _auditCache;
  const saved = readJsonSafe(AUDIT_LOG_FILE, []);
  _auditCache = Array.isArray(saved) ? saved.slice(0, 120) : [];
  return _auditCache;
}

export function appendAuditLog(entry, persist = true) {
  const log = loadAudit();
  const item = {
    ts: new Date().toISOString(),
    type: entry.type || "TOOL",
    source: entry.source || "agent",
    ok: Boolean(entry.ok),
    detail: redactSecrets(entry.detail || "").slice(0, 260),
  };
  log.unshift(item);
  if (log.length > 120) log.length = 120;
  if (persist) {
    try { writeJsonAtomic(AUDIT_LOG_FILE, log); } catch { /* ignore */ }
  }
  return item;
}

export function getAuditLog(limit = 30) {
  return loadAudit().slice(0, limit);
}

let _approvals = null;
function loadApprovals() {
  if (Array.isArray(_approvals)) return _approvals;
  const saved = readJsonSafe(APPROVALS_FILE, []);
  _approvals = Array.isArray(saved) ? saved.slice(0, 50) : [];
  return _approvals;
}

export function requestApproval(toolName, args = {}, summary = "", persist = true) {
  const list = loadApprovals();
  const argHash = hashToolArgs(toolName, args);
  const existing = list.find((a) => a.toolName === toolName && a.argHash === argHash && a.status === "PENDING");
  if (existing) return existing;
  const rec = {
    id: `APR_${Date.now().toString(36)}`,
    createdAt: new Date().toISOString(),
    toolName,
    argHash,
    argsPreview: redactSecrets(JSON.stringify(args)).slice(0, 220),
    summary: redactSecrets(summary || `${toolName} requires human approval`).slice(0, 200),
    status: "PENDING", // PENDING | APPROVED | REJECTED
    resolvedAt: null,
  };
  list.unshift(rec);
  if (list.length > 50) list.length = 50;
  if (persist) {
    try { writeJsonAtomic(APPROVALS_FILE, list); } catch { /* ignore */ }
  }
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
    history: list.filter((a) => a.status !== "PENDING").slice(0, 15),
  };
}

/**
 * Authorize tool execution. ACTION tools requiring approval MUST present an APPROVED record
 * whose argument SHA-256 hash matches EXACTLY — any argument change invalidates approval!
 */
export function authorizeToolCall(toolDef, args = {}, { approvalId = null, persistAudit = true } = {}) {
  if (!toolDef) {
    return { allowed: false, reason: "Unknown tool" };
  }
  if (toolDef.kind === "READ" && !toolDef.requiresApproval) {
    appendAuditLog({ type: "READ_ALLOW", source: toolDef.name, ok: true, detail: `Authorized read tool ${toolDef.name}` }, persistAudit);
    return { allowed: true };
  }
  // ACTION tool policy check
  if (toolDef.requiresApproval) {
    const expectedHash = hashToolArgs(toolDef.name, args);
    const list = loadApprovals();
    const matched = approvalId
      ? list.find((a) => a.id === approvalId && a.toolName === toolDef.name)
      : list.find((a) => a.toolName === toolDef.name && a.argHash === expectedHash && a.status === "APPROVED");

    if (!matched || matched.status !== "APPROVED" || matched.argHash !== expectedHash) {
      const reason = matched && matched.argHash !== expectedHash
        ? `Arguments changed after approval (expected ${matched.argHash}, got ${expectedHash}) — re-approval required`
        : `Action tool '${toolDef.name}' requires explicit human approval`;
      appendAuditLog({ type: "ACTION_BLOCKED", source: toolDef.name, ok: false, detail: reason }, persistAudit);
      return { allowed: false, needsApproval: true, reason, argHash: expectedHash };
    }
    appendAuditLog({ type: "ACTION_ALLOW", source: toolDef.name, ok: true, detail: `Verified approval ${matched.id} (${expectedHash})` }, persistAudit);
    return { allowed: true, approvalId: matched.id };
  }
  appendAuditLog({ type: "ACTION_ALLOW", source: toolDef.name, ok: true, detail: `Authorized safe action ${toolDef.name}` }, persistAudit);
  return { allowed: true };
}
