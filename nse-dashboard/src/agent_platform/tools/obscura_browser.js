/**
 * Obscura Headless Browser Tool Wrapper (src/agent_platform/tools/obscura_browser.js)
 *
 * Wraps the local non-stealth `obscura` CLI binary (https://github.com/h4ckf0r0day/obscura)
 * for JavaScript-rendered web pages, technical documentation, and structured multi-URL
 * scraping in markdown / text / links formats.
 *
 * Security & Compliance invariants:
 * - Every URL MUST pass `verifyResearchUrlWithDns` (HTTPS-only, non-private IP, non-binary).
 * - NEVER passes `--stealth` or `--allow-private-network`; strips `OBSCURA_ALLOW_PRIVATE_NETWORK`
 *   from child environment so native SSRF protections stay active.
 * - NEVER passes arbitrary caller/LLM JavaScript to `--eval`; batch scraping uses a fixed
 *   read-only DOM extraction constant.
 * - Fails closed on CAPTCHA / proof-of-work / anti-bot challenges (no bypasses).
 * - Wraps all extracted content in `sanitizeUntrustedContent` + `redactSecrets`.
 */

import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import { REPO_ROOT } from "../repository/project_indexer.js";
import { sanitizeUntrustedContent } from "../policy_engine.js";
import { redactSecrets } from "../../automation_agents/redactor.js";
import { isAllowedResearchUrl, verifyResearchUrlWithDns } from "../../workforce/mission_charter.js";

const execFileAsync = promisify(execFile);

const VALID_MODES = new Set(["markdown", "text", "links"]);
const VALID_WAIT_UNTIL = new Set(["load", "domcontentloaded", "networkidle0", "networkidle2"]);
const SAFE_SELECTOR_RE = /^[A-Za-z0-9_.\-#\[\]="'*:,\s>+~()]{1,120}$/;

const ANTI_BOT_GATE_RE =
  /(unfortunately,\s*bots use|complete the following challenge|verify you are human|verifying you['’]?re not a bot|cf-turnstile|\/help\/pow-captcha|challenge-platform|attention required!\s*\|\s*cloudflare|enable javascript and cookies to continue|hcaptcha|g-recaptcha)/i;

const SPA_SHELL_HINT_RE =
  /(<div[^>]+id=["'](?:root|app|__next|__nuxt|svelte|docs-root)["']|data-reactroot|window\.__NEXT_DATA__|window\.__INITIAL_STATE__|you need to enable javascript|please enable javascript|redoc-container|swagger-ui)/i;

// Constant read-only extractor for batch scraping (zero caller JS interpolation).
const SAFE_ARTICLE_EXTRACT_EXPR =
  "({title:document.title||'',canonical:(document.querySelector('link[rel=\"canonical\"]')||{}).href||'',text:((document.querySelector('main,article,[role=\"main\"],.markdown,.theme-doc-markdown,.rst-content')||document.body||{}).innerText||'').slice(0,12000),links:Array.from(document.querySelectorAll('a[href]')).slice(0,25).map(a=>({href:a.href||'',text:(a.innerText||'').trim().slice(0,100)})).filter(x=>/^https?:\\/\\//i.test(x.href))})";

/**
 * Resolve the installed Obscura binary path and availability flags.
 */
export function resolveObscuraBinaryPath() {
  const exeName = process.platform === "win32" ? "obscura.exe" : "obscura";
  const candidates = [
    process.env.OBSCURA_BIN_PATH ? path.resolve(String(process.env.OBSCURA_BIN_PATH)) : null,
    path.join(REPO_ROOT, "obscura", "bin", exeName),
    path.join(REPO_ROOT, "obscura", "target", "release", exeName),
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      /* ignore inaccessible path */
    }
  }
  return null;
}

/**
 * Report current Obscura installation and safety configuration without spawning a process.
 */
export function getObscuraStatus() {
  const enabled = process.env.OBSCURA_ENABLED !== "false";
  const binPath = resolveObscuraBinaryPath();
  const repoDir = path.join(REPO_ROOT, "obscura");
  return {
    ok: enabled && Boolean(binPath),
    enabled,
    installed: Boolean(binPath),
    repoPresent: fs.existsSync(repoDir),
    binPath: binPath || "",
    stealthDisabled: true,
    privateNetworkBlocked: true,
  };
}

/**
 * Detect CAPTCHA / proof-of-work / anti-bot interstitials so callers fail closed.
 */
export function hasAntiBotChallenge(text = "") {
  const sample = String(text || "").slice(0, 4000);
  const match = sample.match(ANTI_BOT_GATE_RE);
  if (!match) return { gated: false, reason: null };
  return {
    gated: true,
    reason: `Blocked by anti-bot / CAPTCHA gate (${match[1]}) — failing closed without bypass`,
  };
}

/**
 * Heuristic check for static HTTP responses that appear to be JS-rendered SPA shells
 * or nearly empty bodies worth upgrading via headless rendering.
 */
export function isThinOrSpaHtml(rawHtml = "", cleanedText = "") {
  const raw = String(rawHtml || "");
  const clean = String(cleanedText || "").trim();
  if (!clean) return true;
  if (clean.length < 220 && raw.length > 0) return true;
  if (clean.length < 950 && SPA_SHELL_HINT_RE.test(raw)) return true;
  return false;
}

/**
 * Decode Bing `u=a1<base64>` click-redirect URLs cleanly when valid HTTP(S) URLs are present.
 */
export function decodeBingRedirectUrl(rawHref = "") {
  const raw = String(rawHref || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (!parsed.hostname.endsWith("bing.com") || parsed.pathname !== "/ck/a") {
      return raw;
    }
    let encoded = parsed.searchParams.get("u") || "";
    if (!encoded) return raw;
    if (encoded.startsWith("a1")) encoded = encoded.slice(2);
    const b64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const decoded = Buffer.from(padded, "base64").toString("utf8");
    return /^https?:\/\//i.test(decoded) ? decoded : raw;
  } catch {
    return raw;
  }
}

function buildSafeChildEnv() {
  const env = { ...process.env };
  delete env.OBSCURA_ALLOW_PRIVATE_NETWORK;
  return env;
}

function cleanObscuraText(rawText, maxChars, sourceLabel) {
  return redactSecrets(sanitizeUntrustedContent(String(rawText || "").trim(), sourceLabel)).slice(
    0,
    Math.max(200, Math.min(20_000, Number(maxChars) || 6000))
  );
}

function parseLinksOutput(rawLinks, limit = 30) {
  const out = [];
  const seen = new Set();
  for (const line of String(rawLinks || "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [hrefRaw, ...labelParts] = line.split("\t");
    const href = String(hrefRaw || "").trim();
    if (!href || seen.has(href)) continue;
    const gate = isAllowedResearchUrl(href);
    if (!gate.allowed) continue;
    seen.add(href);
    out.push({
      url: gate.url || href,
      host: gate.host || "",
      trustedDomain: Boolean(gate.trustedDomain),
      label: redactSecrets(sanitizeUntrustedContent(labelParts.join(" ").trim(), "obscura-link")).slice(0, 140),
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function authorizeUrl(rawUrl, allowAnyPublicHttps) {
  const gate = await verifyResearchUrlWithDns(rawUrl);
  if (!gate.allowed) {
    return {
      ok: false,
      blocked: true,
      url: String(rawUrl || ""),
      host: gate.host || "",
      error: gate.reason || "Blocked URL",
    };
  }
  if (!allowAnyPublicHttps && !gate.trustedDomain) {
    return {
      ok: false,
      blocked: true,
      url: gate.url || String(rawUrl || ""),
      host: gate.host || "",
      error: `Untrusted domain (${gate.host || "unknown"}) rejected in strict mission mode`,
    };
  }
  return { ok: true, gate };
}

/**
 * Fetch and JS-render a single web page via Obscura CLI (`fetch --dump ...`).
 */
export async function fetchPageWithObscura(
  rawUrl,
  {
    mode = "markdown",
    waitUntil = "load",
    timeoutMs = 12_000,
    maxChars = 6000,
    selector = "",
    allowAnyPublicHttps = false,
    offline = false,
  } = {}
) {
  if (offline) {
    return { ok: false, skipped: true, url: String(rawUrl || ""), error: "Offline mode enabled" };
  }
  const status = getObscuraStatus();
  if (!status.ok) {
    return {
      ok: false,
      unavailable: true,
      url: String(rawUrl || ""),
      error: status.enabled ? "Obscura binary not installed" : "Obscura disabled via OBSCURA_ENABLED=false",
    };
  }

  const auth = await authorizeUrl(rawUrl, allowAnyPublicHttps);
  if (!auth.ok) return auth;
  const { gate } = auth;
  const safeUrl = gate.url || String(rawUrl);

  const safeMode = VALID_MODES.has(String(mode)) ? String(mode) : "markdown";
  const safeWait = VALID_WAIT_UNTIL.has(String(waitUntil)) ? String(waitUntil) : "load";
  const safeTimeoutMs = Math.max(3000, Math.min(25_000, Number(timeoutMs) || 12_000));
  const timeoutSecs = Math.max(3, Math.ceil(safeTimeoutMs / 1000));

  const args = [
    "fetch",
    safeUrl,
    "--dump",
    safeMode,
    "--wait-until",
    safeWait,
    "--timeout",
    String(timeoutSecs),
    "--quiet",
  ];
  const cleanSelector = String(selector || "").trim();
  if (cleanSelector && SAFE_SELECTOR_RE.test(cleanSelector)) {
    args.push("--selector", cleanSelector);
  }

  const startedAt = Date.now();
  try {
    const { stdout } = await execFileAsync(status.binPath, args, {
      timeout: safeTimeoutMs + 3000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      env: buildSafeChildEnv(),
    });
    const rawOut = String(stdout || "");
    const antiBot = hasAntiBotChallenge(rawOut);
    if (antiBot.gated) {
      return {
        ok: false,
        blocked: true,
        antiBotGated: true,
        engine: "obscura",
        url: safeUrl,
        host: gate.host || "",
        error: antiBot.reason,
      };
    }

    if (safeMode === "links") {
      const links = parseLinksOutput(rawOut, 30);
      return {
        ok: links.length > 0,
        engine: "obscura",
        mode: safeMode,
        url: safeUrl,
        host: gate.host || "",
        trustedDomain: Boolean(gate.trustedDomain),
        links,
        count: links.length,
        elapsedMs: Date.now() - startedAt,
        retrievedAt: new Date().toISOString(),
      };
    }

    const cleaned = cleanObscuraText(rawOut, maxChars, `obscura-${safeMode}`);
    return {
      ok: cleaned.length > 0,
      engine: "obscura",
      mode: safeMode,
      url: safeUrl,
      host: gate.host || "",
      trustedDomain: Boolean(gate.trustedDomain),
      chars: cleaned.length,
      text: cleaned,
      elapsedMs: Date.now() - startedAt,
      retrievedAt: new Date().toISOString(),
    };
  } catch (err) {
    const stderr = String(err?.stderr || err?.message || "Obscura fetch failed").trim();
    const antiBot = hasAntiBotChallenge(stderr);
    return {
      ok: false,
      blocked: antiBot.gated,
      antiBotGated: antiBot.gated,
      engine: "obscura",
      url: safeUrl,
      host: gate.host || "",
      elapsedMs: Date.now() - startedAt,
      error: (antiBot.reason || stderr).slice(0, 320),
    };
  }
}

/**
 * Scrape multiple public HTTPS URLs concurrently using Obscura's native Rust/V8 worker pool
 * and a fixed read-only DOM extraction expression.
 */
export async function scrapePagesWithObscura(
  urls = [],
  { concurrency = 4, timeoutMs = 14_000, maxCharsPerPage = 4000, allowAnyPublicHttps = false, offline = false } = {}
) {
  if (offline) {
    return { ok: false, skipped: true, results: [], rejected: [], error: "Offline mode enabled" };
  }
  const status = getObscuraStatus();
  if (!status.ok) {
    return {
      ok: false,
      unavailable: true,
      results: [],
      rejected: [],
      error: status.enabled ? "Obscura binary not installed" : "Obscura disabled via OBSCURA_ENABLED=false",
    };
  }

  const uniqueInput = [...new Set((Array.isArray(urls) ? urls : []).map((u) => String(u || "").trim()).filter(Boolean))].slice(0, 6);
  const authorized = await Promise.all(uniqueInput.map((u) => authorizeUrl(u, allowAnyPublicHttps)));
  const approved = authorized.filter((a) => a.ok);
  const rejected = authorized.filter((a) => !a.ok).map((r) => ({ url: r.url, host: r.host, error: r.error }));

  if (!approved.length) {
    return {
      ok: false,
      engine: "obscura-scrape",
      results: [],
      rejected,
      error: rejected[0]?.error || "No authorized URLs to scrape",
    };
  }

  const safeTimeoutMs = Math.max(4000, Math.min(25_000, Number(timeoutMs) || 14_000));
  const timeoutSecs = Math.max(4, Math.ceil(safeTimeoutMs / 1000));
  const safeConc = Math.max(1, Math.min(6, Number(concurrency) || 4, approved.length));
  const targetUrls = approved.map((a) => a.gate.url || "");
  const gateByUrl = new Map(approved.map((a) => [a.gate.url, a.gate]));

  const args = [
    "scrape",
    ...targetUrls,
    "--concurrency",
    String(safeConc),
    "--timeout",
    String(timeoutSecs),
    "--format",
    "json",
    "--quiet",
    "--eval",
    SAFE_ARTICLE_EXTRACT_EXPR,
  ];

  const startedAt = Date.now();
  try {
    const { stdout } = await execFileAsync(status.binPath, args, {
      timeout: safeTimeoutMs + 4000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      env: buildSafeChildEnv(),
    });
    const parsed = JSON.parse(String(stdout || "{}"));
    const rawResults = Array.isArray(parsed?.results) ? parsed.results : [];
    const results = rawResults.map((item) => {
      const gate = gateByUrl.get(item.url) || isAllowedResearchUrl(item.url);
      if (item.error) {
        return {
          ok: false,
          url: item.url,
          host: gate?.host || "",
          trustedDomain: Boolean(gate?.trustedDomain),
          error: String(item.error).slice(0, 240),
          timeMs: Number(item.time_ms || 0),
        };
      }
      const ev = item.eval && typeof item.eval === "object" ? item.eval : {};
      const extractedText = String(ev.text || "");
      const antiBot = hasAntiBotChallenge(extractedText);
      if (antiBot.gated) {
        return {
          ok: false,
          blocked: true,
          antiBotGated: true,
          url: item.url,
          host: gate?.host || "",
          error: antiBot.reason,
          timeMs: Number(item.time_ms || 0),
        };
      }
      const text = cleanObscuraText(extractedText, maxCharsPerPage, "obscura-scrape");
      const links = (Array.isArray(ev.links) ? ev.links : [])
        .map((l) => {
          const lg = isAllowedResearchUrl(l?.href || "");
          return lg.allowed
            ? {
                url: lg.url || l.href,
                host: lg.host || "",
                trustedDomain: Boolean(lg.trustedDomain),
                label: cleanObscuraText(l.text || "", 100, "obscura-link"),
              }
            : null;
        })
        .filter(Boolean)
        .slice(0, 15);

      return {
        ok: text.length > 0,
        engine: "obscura-scrape",
        url: item.url,
        host: gate?.host || "",
        trustedDomain: Boolean(gate?.trustedDomain),
        title: cleanObscuraText(ev.title || item.title || "", 160, "obscura-title"),
        canonical: isAllowedResearchUrl(ev.canonical || "").allowed ? ev.canonical : "",
        chars: text.length,
        text,
        links,
        timeMs: Number(item.time_ms || 0),
      };
    });

    return {
      ok: results.some((r) => r.ok),
      engine: "obscura-scrape",
      totalUrls: Number(parsed?.total_urls || results.length),
      totalTimeMs: Number(parsed?.total_time_ms || Date.now() - startedAt),
      results,
      rejected,
      retrievedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      ok: false,
      engine: "obscura-scrape",
      results: [],
      rejected,
      totalTimeMs: Date.now() - startedAt,
      error: String(err?.stderr || err?.message || "Obscura batch scrape failed").slice(0, 320),
    };
  }
}
