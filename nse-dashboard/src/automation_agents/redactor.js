/**
 * Shared security redaction & atomic JSON persistence for automation_agents.
 * Guarantees NO API keys/tokens ever land in telemetry logs, RAG prompts, or UI streams.
 */

import fs from "fs";
import path from "path";

const SECRET_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\b(cfut_|gsk_|sk-or-v1-|AIza|ya29\.|eyJ)[A-Za-z0-9._-]{10,}/g,
  /\b[0-9a-f]{32}\.[A-Za-z0-9_-]{18,}\b/g,
  /(api[_-]?key|access[_-]?token|secret|authorization)["']?\s*[:=]\s*["']?[A-Za-z0-9._-]{12,}/gi,
];

let _cachedEnvSecrets = { ts: 0, values: [] };

function loadEnvSecrets() {
  if (Date.now() - _cachedEnvSecrets.ts < 60_000 && _cachedEnvSecrets.values.length) {
    return _cachedEnvSecrets.values;
  }
  const vals = new Set();
  const keyRe = /(KEY|TOKEN|SECRET|PASSWORD)/i;
  for (const [k, v] of Object.entries(process.env)) {
    if (keyRe.test(k) && typeof v === "string" && v.trim().length >= 12) {
      vals.add(v.trim());
    }
  }
  _cachedEnvSecrets = { ts: Date.now(), values: [...vals] };
  return _cachedEnvSecrets.values;
}

export function redactSecrets(input) {
  if (input == null) return "";
  let text = typeof input === "string" ? input : (() => {
    try { return JSON.stringify(input); } catch { return String(input); }
  })();
  for (const re of SECRET_PATTERNS) {
    text = text.replace(re, (m) => {
      if (/^Bearer\s+/i.test(m)) return "Bearer [REDACTED]";
      if (/[:=]/.test(m)) return `${m.split(/[:=]/)[0]}=[REDACTED]`;
      return "[REDACTED]";
    });
  }
  for (const secret of loadEnvSecrets()) {
    if (text.includes(secret)) {
      text = text.split(secret).join("[REDACTED]");
    }
  }
  return text;
}

export function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

export function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}
