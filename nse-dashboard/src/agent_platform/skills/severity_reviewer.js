/**
 * CodeRabbit-Style Severity-Grouped Code & Security Reviewer
 * (agent_platform/skills/severity_reviewer.js)
 *
 * Audits diffs or file contents strictly by severity (`CRITICAL | HIGH | MEDIUM | LOW`),
 * enforces project security + zero-input AI Hub + trading honesty invariants, and
 * attaches Superpowers Verification-Before-Completion status.
 */

import { execFileSync } from "child_process";
import { REPO_ROOT } from "../repository/project_indexer.js";

const AI_HUB_UI_RE = /(VirtualAgentWorld|EngineeringStudioCanvas|AiHubPanels|WorkforceCommandPanels)\.jsx$/i;
const TRADING_FILE_RE = /(global_signal_engine|strategy_intelligence|strategy_catalog|strategy_contract|shadow_paper_trader)\.js$/i;
const SECRET_PATTERN = new RegExp(`\\b(${["AIza", "gsk_", "sk-or-v1-", "cfut_", "ak_"].join("|")})[A-Za-z0-9._-]{12,}`);
const BANNED_MODEL_RE = new RegExp(["gemma", "-4-", "31b", "-it"].join(""), "i");
const COOLDOWN_CALL_RE = new RegExp(`${["clearLlm", "Cooldown"].join("")}\\s*\\(`);

function pushFinding(findings, severity, rule, filePath, line, message) {
  findings.push({ severity, rule, filePath: filePath || "(diff)", line: line || null, message });
}

export function runSeverityCodeReview({
  diffText = "",
  filePath = "",
  content = "",
  verificationEvidence = null,
} = {}) {
  const findings = [];
  const targetText = String(diffText || content || "");
  const isDiff = Boolean(diffText && !content);
  const lines = targetText.split(/\r?\n/);

  let activeFile = filePath || "";
  let lineNo = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (isDiff) {
      if (line.startsWith("+++ b/")) {
        activeFile = line.slice(6).trim();
        lineNo = 0;
        continue;
      }
      if (line.startsWith("@@")) {
        const m = line.match(/\+(\d+)/);
        lineNo = m ? Number(m[1]) - 1 : 0;
        continue;
      }
      if (line.startsWith("-")) continue;
      if (line.startsWith("+")) lineNo += 1;
      else { lineNo += 1; continue; }
    } else {
      lineNo = i + 1;
    }

    const code = isDiff && line.startsWith("+") ? line.slice(1) : line;
    const normFile = activeFile.replace(/\\/g, "/");

    // CRITICAL checks
    if (SECRET_PATTERN.test(code)) {
      pushFinding(findings, "CRITICAL", "hardcoded-secret", normFile, lineNo, "Potential hardcoded API key/token detected.");
    }
    if (AI_HUB_UI_RE.test(normFile) && /<(input|form)\b/i.test(code)) {
      pushFinding(findings, "CRITICAL", "zero-input-ui-policy", normFile, lineNo, "Forbidden <input> or <form> tag in AI Hub / 3D Studio UI.");
    }
    if (BANNED_MODEL_RE.test(code) && !/system_audit|severity_reviewer|test\.mjs/i.test(normFile)) {
      pushFinding(findings, "CRITICAL", "banned-model-regression", normFile, lineNo, "Banned model regression referenced.");
    }
    if (COOLDOWN_CALL_RE.test(code) && !/ai_router\.js$/i.test(normFile) && !/test\.mjs$/i.test(normFile)) {
      pushFinding(findings, "CRITICAL", "cooldown-bypass", normFile, lineNo, "Router cooldown reset helper must only be called inside ai_router.js.");
    }
    if (/upstox.*\/order\/place|broker\.placeOrder\(/i.test(code) && !/test\.mjs$/i.test(normFile)) {
      pushFinding(findings, "CRITICAL", "live-order-bypass", normFile, lineNo, "Real-money broker order execution is prohibited (advisory/paper only).");
    }

    // HIGH checks
    if (/\beval\s*\(|new\s+Function\s*\(/.test(code) && !/severity_reviewer|test\.mjs/i.test(normFile)) {
      pushFinding(findings, "HIGH", "unsafe-dynamic-eval", normFile, lineNo, "Dynamic eval() / new Function() introduces code injection risk.");
    }
    if (TRADING_FILE_RE.test(normFile) && /Math\.random\s*\(/.test(code)) {
      pushFinding(findings, "HIGH", "non-deterministic-trading", normFile, lineNo, "Math.random() prohibited inside trading signal/strategy logic.");
    }
    if (/execSync\s*\(\s*`[^`]*\$\{/.test(code) && !/test\.mjs$/i.test(normFile)) {
      pushFinding(findings, "HIGH", "shell-interpolation", normFile, lineNo, "Template interpolation inside execSync() — prefer execFileSync with argv array.");
    }

    // MEDIUM checks
    if (/^nse-dashboard\/src\/|^src\//.test(normFile) && /\bconsole\.log\s*\(/.test(code)) {
      pushFinding(findings, "MEDIUM", "debug-console-log", normFile, lineNo, "Leftover console.log() in production backend source.");
    }
  }

  // LOW hygiene note if diff/file is huge without verification evidence
  const hasVerification = verificationEvidence
    ? Boolean(verificationEvidence.passed)
    : null;
  if (hasVerification === null && lines.length > 250) {
    pushFinding(findings, "LOW", "large-change-verify", filePath || "diff", null, "Large change (>250 lines) — attach fresh test & audit evidence before merge.");
  }

  const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const f of findings) counts[f.severity] = (counts[f.severity] || 0) + 1;

  const verificationGate = hasVerification === false
    ? { passed: false, reason: "Verification-Before-Completion gate failed — fix failing checks before shipping." }
    : hasVerification === true
      ? { passed: true, reason: "Fresh verification evidence confirmed." }
      : { passed: counts.CRITICAL === 0 && counts.HIGH === 0, reason: counts.CRITICAL === 0 && counts.HIGH === 0 ? "Static review clean — run tests/audit before final ship." : "Blocked by CRITICAL or HIGH findings." };

  const approved = counts.CRITICAL === 0 && counts.HIGH === 0 && verificationGate.passed;
  return {
    ok: true,
    approved,
    counts,
    totalFindings: findings.length,
    findings: findings.slice(0, 40),
    verificationGate,
    summary: `${approved ? "APPROVED" : "BLOCKED"} · CRIT:${counts.CRITICAL} HIGH:${counts.HIGH} MED:${counts.MEDIUM} LOW:${counts.LOW}`,
    reviewedAt: new Date().toISOString(),
  };
}

/**
 * Inspect live uncommitted workspace diff safely (read-only) via severity reviewer.
 */
export function reviewRecentWorkspaceDiff() {
  let diffText = "";
  try {
    diffText = execFileSync("git", ["diff", "--unified=2", "--", "nse-dashboard/src", "nse-dashboard/client/src"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      timeout: 6000,
      maxBuffer: 2 * 1024 * 1024,
    });
  } catch (err) {
    return {
      ok: false,
      approved: false,
      error: err?.message || "git diff unavailable",
      counts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 },
      findings: [],
    };
  }
  return runSeverityCodeReview({ diffText: String(diffText || "").slice(0, 180_000) });
}
