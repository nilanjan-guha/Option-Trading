/**
 * Shared security redaction & atomic JSON persistence for automation_agents.
 * Guarantees NO API keys/tokens ever land in telemetry logs, RAG prompts, or UI streams.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OPERATOR_TOKEN_HINT_FILE = path.resolve(__dirname, "..", "..", "data", "automation", ".operator_token");

const SECRET_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\b(cfut_|gsk_|sk-or-v1-|AIza|ya29\.|eyJ|ak_|ghp_|gho_|github_pat_|sk-ant-|sk-proj-|AKIA)[A-Za-z0-9._~+/=-]{10,}/g,
  /\b[0-9a-f]{32}\.[A-Za-z0-9_-]{18,}\b/g,
  /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^:\s/@]+):([^@\s/]+)@/g,
  /("?(?:api[_-]?key|access[_-]?token|secret|authorization|x[-_]agent[-_]token|password|passwd|cookie|private[_-]?key|token)"?\s*[:=]\s*)("?)([A-Za-z0-9._~+/=-]{12,})\2/gi,
];

const _dynamicSecrets = new Set();
let _cachedEnvSecrets = { ts: 0, values: [] };

export function registerRedactedSecret(secret) {
  const clean = String(secret || "").trim();
  if (clean.length >= 12) {
    _dynamicSecrets.add(clean);
  }
}

function loadEnvSecrets() {
  if (Date.now() - _cachedEnvSecrets.ts < 60_000 && _cachedEnvSecrets.values.length) {
    return _cachedEnvSecrets.values;
  }
  const vals = new Set(_dynamicSecrets);
  const keyRe = /(KEY|TOKEN|SECRET|PASSWORD)/i;
  for (const [k, v] of Object.entries(process.env)) {
    if (keyRe.test(k) && typeof v === "string" && v.trim().length >= 12) {
      vals.add(v.trim());
    }
  }
  try {
    if (fs.existsSync(OPERATOR_TOKEN_HINT_FILE)) {
      const tok = fs.readFileSync(OPERATOR_TOKEN_HINT_FILE, "utf8").trim();
      if (tok.length >= 16) vals.add(tok);
    }
  } catch { /* ignore */ }
  _cachedEnvSecrets = { ts: Date.now(), values: [...vals] };
  return _cachedEnvSecrets.values;
}

export function redactSecrets(input) {
  if (input == null) return "";
  let text = typeof input === "string" ? input : (() => {
    try { return JSON.stringify(input); } catch { return String(input); }
  })();
  text = text.replace(SECRET_PATTERNS[0], "Bearer [REDACTED]");
  text = text.replace(SECRET_PATTERNS[1], "[REDACTED]");
  text = text.replace(SECRET_PATTERNS[2], "[REDACTED]");
  text = text.replace(SECRET_PATTERNS[3], "$1[REDACTED]:[REDACTED]@");
  text = text.replace(SECRET_PATTERNS[4], (_m, prefix, quote) => `${prefix}${quote}[REDACTED]${quote}`);
  for (const secret of _dynamicSecrets) {
    if (text.includes(secret)) text = text.split(secret).join("[REDACTED]");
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

function sleepSyncMs(ms) {
  try {
    const sab = new SharedArrayBuffer(4);
    Atomics.wait(new Int32Array(sab), 0, 0, ms);
  } catch { /* ignore */ }
}

export function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  const tmpPath = `${filePath}.${suffix}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
    let lastErr = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        fs.renameSync(tmpPath, filePath);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (err && (err.code === "EPERM" || err.code === "EBUSY" || err.code === "EACCES") && attempt < 4) {
          sleepSyncMs(15 * (attempt + 1));
          continue;
        }
        throw err;
      }
    }
    if (lastErr) throw lastErr;
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    throw err;
  }
}

export function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}
