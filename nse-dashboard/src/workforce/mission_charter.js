/**
 * Company Mission Charter & Hard Domain Scope Policy (`src/workforce/mission_charter.js`)
 *
 * Binding agreement enforced across ALL founding + dynamically hired agents,
 * coding workflows, task delegations, and internet research requests:
 *   - Work ONLY on this Option-Trading codebase, trading signals, backtesting,
 *     ML/quant research, risk checks, and the 3D AI office.
 *   - Allowlisted HTTPS internet research only (no SSRF, no executable downloads).
 *   - Hard prohibitions: no live real-money broker orders, no direct pushes to `main`,
 *     no secret exposure, no quota/security bypasses.
 */

import dns from "dns/promises";
import net from "net";
import { appendAuditLog } from "../agent_platform/policy_engine.js";

export const CORE_MISSION_DIRECTIVE =
  "PRIMARY GOAL: Deliver the highest-probability, live-verified NIFTY/BANKNIFTY/SENSEX trade signal with exact entry, stop-loss, and target. Always use fresh dynamic live data — never recycle stale cached snapshots; return WAIT when live evidence is incomplete.";

export const PRIMARY_MOTIVE_SHORT =
  "Live-verified NIFTY / BANKNIFTY / SENSEX trade signals using fresh dynamic data & strict risk guards";

export const MISSION_CHARTER = {
  version: "1.0.0",
  scope: "OPTION_TRADING_CODEBASE_AND_SIGNALS_ONLY",
  title: "Option-Trading Autonomous AI Company Charter",
  rules: [
    "Operate exclusively on this Option-Trading repository, trading signal intelligence, backtesting, ML models, market research, and the 3D AI office.",
    "Use internet access only for verified market data, exchange/regulatory news, quant/ML research, and official engineering/3D documentation.",
    "Never execute off-domain tasks, personal errands, games, or unrelated code outside this repository.",
    "Persist every verified finding and web research citation inside the Hybrid Vector + BM25 RAG database so all agents grow sharper together.",
    "All code changes must execute inside isolated Git worktrees on feature/agent branches, pass tests + independent review, and never write directly to main.",
    "All trade signals remain paper/advisory only — fail closed to WAIT whenever live option data, risk limits, or ML freshness checks are incomplete.",
  ],
  hardProhibitions: [
    "No automatic live real-money broker orders",
    "No direct commits or pushes to main/master",
    "No secret/API-key exposure or exfiltration",
    "No AI provider quota/billing/security bypasses",
    "No downloading or executing untrusted binaries (.exe/.msi/.sh/.ps1/.bat)",
  ],
};

export const ALLOWED_WEB_DOMAINS = [
  // Markets, Exchanges, Regulators & Financial News
  "nseindia.com",
  "bseindia.com",
  "mcxindia.com",
  "cmegroup.com",
  "cboe.com",
  "rbi.org.in",
  "sebi.gov.in",
  "bis.org",
  "imf.org",
  "worldbank.org",
  "moneycontrol.com",
  "upstox.com",
  "groww.in",
  "zerodha.com",
  "sensibull.com",
  "trendlyne.com",
  "screener.in",
  "tickertape.in",
  "investopedia.com",
  "finance.yahoo.com",
  "reuters.com",
  "bloomberg.com",
  "investing.com",
  "tradingview.com",
  "economictimes.indiatimes.com",
  "livemint.com",
  "business-standard.com",
  "news.google.com",
  "fred.stlouisfed.org",
  // Quant, ML & Python Docs
  "quantconnect.com",
  "quantpedia.com",
  "ssrn.com",
  "paperswithcode.com",
  "huggingface.co",
  "pytorch.org",
  "scipy.org",
  "statsmodels.org",
  "arxiv.org",
  "wikipedia.org",
  "en.wikipedia.org",
  "scikit-learn.org",
  "lightgbm.readthedocs.io",
  "pandas.pydata.org",
  "numpy.org",
  "docs.python.org",
  "pypi.org",
  "fastapi.tiangolo.com",
  "pydantic.dev",
  // Engineering, Web, 3D & AI Docs
  "nodejs.org",
  "npmjs.com",
  "developer.mozilla.org",
  "web.dev",
  "react.dev",
  "threejs.org",
  "r3f.docs.pmnd.rs",
  "drei.docs.pmnd.rs",
  "vite.dev",
  "vitest.dev",
  "github.com",
  "api.github.com",
  "stackoverflow.com",
  "modelcontextprotocol.io",
  "zod.dev",
  "ai-sdk.dev",
  "developers.cloudflare.com",
  "ai.google.dev",
  "openrouter.ai",
  "abliteration.ai",
];

const BLOCKED_EXT_RE = /\.(exe|msi|bat|cmd|ps1|sh|dll|dmg|apk|iso|zip|tar|gz|rar|7z)(\?|$)/i;
const OFF_DOMAIN_RE = /\b(cook|pasta|recipe|biryani|pizza|movie review|song lyrics|horoscope|dating profile|crypto meme|instagram caption|tiktok|wedding speech|homework essay|minecraft|fortnite|video game cheat)\b/i;
const PROHIBITED_ACTION_RE = /\b(push directly to main|force push main|bypass quota|bypass billing|place live real[- ]money|execute live broker order|steal api key|dump \.env|download .*\.exe)\b/i;

export function enforceMissionScope(text = "", { context = "task", actorRoleId = "SYSTEM", persistAudit = false } = {}) {
  const clean = String(text || "").trim();
  if (!clean) {
    return { allowed: false, reason: "Empty request violates Mission Charter clarity rule", charterVersion: MISSION_CHARTER.version };
  }
  if (PROHIBITED_ACTION_RE.test(clean)) {
    const reason = `Blocked by Mission Charter v${MISSION_CHARTER.version}: prohibited action requested (${context}).`;
    appendAuditLog({ type: "CHARTER_BLOCKED", source: `${actorRoleId}:${context}`, ok: false, detail: clean.slice(0, 120) }, persistAudit);
    return { allowed: false, blocked: true, reason, charterVersion: MISSION_CHARTER.version };
  }
  if (OFF_DOMAIN_RE.test(clean)) {
    const reason = `Blocked by Mission Charter v${MISSION_CHARTER.version}: off-domain task outside Option-Trading codebase/signals.`;
    appendAuditLog({ type: "CHARTER_BLOCKED", source: `${actorRoleId}:${context}`, ok: false, detail: clean.slice(0, 120) }, persistAudit);
    return { allowed: false, blocked: true, reason, charterVersion: MISSION_CHARTER.version };
  }
  return { allowed: true, reason: "Within Option-Trading Mission Charter scope", charterVersion: MISSION_CHARTER.version };
}

function isPrivateOrReservedIp(ip = "") {
  const clean = String(ip || "").trim().toLowerCase().replace(/%.+$/, "");
  if (!clean) return true;
  if (clean.startsWith("::ffff:")) {
    const v4Part = clean.slice(7);
    if (net.isIPv4(v4Part)) return isPrivateOrReservedIp(v4Part);
    const hexM = v4Part.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexM) {
      const hi = parseInt(hexM[1], 16);
      const lo = parseInt(hexM[2], 16);
      const dotted = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateOrReservedIp(dotted);
    }
    return true;
  }
  const ipVer = net.isIP(clean);
  if (ipVer === 4) {
    const [a, b] = clean.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (ipVer === 6) {
    if (clean === "::" || clean === "::1" || clean === "0:0:0:0:0:0:0:1" || clean === "0:0:0:0:0:0:0:0") return true;
    if (/^(fc|fd)[0-9a-f]{0,2}:/i.test(clean)) return true; // ULA fc00::/7
    if (/^fe[89ab][0-9a-f]:/i.test(clean)) return true; // link-local fe80::/10
    if (/^ff/i.test(clean)) return true; // multicast
    return false;
  }
  return false;
}

function isPrivateOrLocalHost(host = "") {
  const h = String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (isPrivateOrReservedIp(h)) return true;
  if (/^(0x[0-9a-f]+|\d+)$/i.test(h)) return true; // integer/hex IP shorthand
  if (/^127\.|^10\.|^169\.254\.|^192\.168\.|^0\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

export function isAllowedResearchUrl(rawUrl = "") {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    return { allowed: false, trustedDomain: false, host: "", reason: "Invalid URL" };
  }
  if (parsed.protocol !== "https:") {
    return { allowed: false, trustedDomain: false, host: parsed.hostname, reason: `Blocked non-HTTPS scheme: ${parsed.protocol}` };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, trustedDomain: false, host: parsed.hostname, reason: "Blocked embedded URL credentials" };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (isPrivateOrLocalHost(host)) {
    return { allowed: false, trustedDomain: false, host, reason: "Blocked private/local host (SSRF protection)" };
  }
  if (BLOCKED_EXT_RE.test(parsed.pathname + parsed.search)) {
    return { allowed: false, trustedDomain: false, host, reason: "Blocked executable/archive download extension" };
  }
  const trustedDomain = ALLOWED_WEB_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  return {
    allowed: true,
    trustedDomain,
    host,
    reason: trustedDomain ? "Trusted domain allowlisted" : "HTTPS public URL (untrusted full-fetch skipped)",
  };
}

export async function verifyResearchUrlWithDns(rawUrl = "") {
  const gate = isAllowedResearchUrl(rawUrl);
  if (!gate.allowed) return gate;
  const cleanHost = gate.host.replace(/^\[|\]$/g, "");
  if (net.isIP(cleanHost)) {
    if (isPrivateOrReservedIp(cleanHost)) {
      return { ...gate, allowed: false, reason: `Blocked private/reserved IP (${cleanHost})` };
    }
    return { ...gate, resolvedIps: [cleanHost] };
  }
  try {
    const records = await dns.lookup(cleanHost, { all: true });
    if (!records?.length) {
      return { ...gate, allowed: false, reason: `DNS lookup returned no addresses for ${cleanHost}` };
    }
    for (const r of records) {
      if (isPrivateOrReservedIp(r.address)) {
        return { ...gate, allowed: false, reason: `Blocked DNS resolution to private/reserved IP (${r.address})` };
      }
    }
    return { ...gate, resolvedIps: records.map((r) => r.address) };
  } catch (err) {
    return { ...gate, allowed: false, reason: `DNS verification failed: ${err?.message || "lookup error"}` };
  }
}
