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
  "rbi.org.in",
  "sebi.gov.in",
  "moneycontrol.com",
  "upstox.com",
  "groww.in",
  "finance.yahoo.com",
  "reuters.com",
  "bloomberg.com",
  "investing.com",
  "tradingview.com",
  "economictimes.indiatimes.com",
  "livemint.com",
  "news.google.com",
  "fred.stlouisfed.org",
  // Quant, ML & Python Docs
  "arxiv.org",
  "en.wikipedia.org",
  "scikit-learn.org",
  "lightgbm.readthedocs.io",
  "pandas.pydata.org",
  "numpy.org",
  "docs.python.org",
  "fastapi.tiangolo.com",
  "pydantic.dev",
  // Engineering, Web, 3D & AI Docs
  "nodejs.org",
  "developer.mozilla.org",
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

function isPrivateOrLocalHost(host = "") {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h === "::1" || h.endsWith(".local")) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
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
  const host = parsed.hostname.toLowerCase();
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
