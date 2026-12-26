/**
 * Autonomous Two-Agent Discussion, Web-Research & Self-Healing Engine (automation_agents/agent_dialogue.js)
 *
 * ZERO hardcoded prompt chips or scripted chat lines:
 *   - Agent-1 (`SENTINEL`) inspects live telemetry, API errors, bottlenecks, and boot checks.
 *   - Agent-2 (`SOLVER`) reads codebase via BM25 RAG, searches the live internet when external
 *     answers are needed, discusses findings with SENTINEL, drafts & verifies safe code patches,
 *     and coordinates graceful server stop + restart + post-reboot verification.
 *   - All untrusted web text is sanitized against prompt injection via `sanitizeUntrustedContent`.
 *   - Respects free-tier AI quotas cleanly (pauses in `WAIT_AI_QUOTA` rather than faking messages).
 */

import path from "path";
import { fileURLToPath } from "url";
import { chatJsonWithFreeLLM, chatWithFreeLLM, getAiRouterStatus, isLlmInCooldown, searchWithFreeLLM } from "../core/ai_router.js";
import { retrieveRelevantMemories } from "../agent_platform/memory_engine.js";
import { sanitizeUntrustedContent } from "../agent_platform/policy_engine.js";
import { retrieveRelevantChunks } from "./rag_code_index.js";
import { getRagTrackerSnapshot, syncTrackerWithSentinel } from "./rag_issue_agent.js";
import { readJsonSafe, redactSecrets, writeJsonAtomic } from "./redactor.js";
import { getSentinelSnapshot, recordRuntimeEvent } from "./runtime_sentinel.js";
import { getPatchSnapshot, proposePatchWithRag } from "./self_patcher.js";
import { getLifecycleSnapshot, triggerGracefulRestart } from "./server_lifecycle.js";
import { listEngineeringTasks, startNewEngineeringTask } from "../agent_platform/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DIALOGUE_FILE = path.resolve(__dirname, "..", "..", "data", "automation", "agent_dialogue.json");

const MAX_MESSAGES = 80;
const STEP_ACTIVE_MS = 24_000;
const HEALTHY_IDLE_MS = 240_000; // Calm health check every 4m when 0 errors
const ISSUE_COOLDOWN_MS = 75_000;

let _timer = null;
let _stepBusy = false;

let _state = {
  version: 1,
  enabled: true,
  phase: "STANDBY", // STANDBY | INVESTIGATING | WEB_SEARCHING | REVIEWING | PATCHING | RESTARTING | WAIT_AI_QUOTA
  lastStepAtMs: 0,
  nextScheduledAtMs: Date.now() + 18_000,
  lastWebQuery: null,
  lastStatusNote: "Autonomous Sentinel ↔ Solver initialized",
  activeThread: null, // { id, issueId, issueSource, stage, turnCount, needsResearch, needsCodeFix, searchQuery, fixInstruction, webFindings, patchId, startedAt }
  messages: [],
};

function loadDialogueState() {
  const saved = readJsonSafe(DIALOGUE_FILE, null);
  if (saved && typeof saved === "object") {
    _state = {
      ..._state,
      enabled: saved.enabled !== false,
      phase: saved.phase || "STANDBY",
      lastStepAtMs: Number(saved.lastStepAtMs || 0),
      nextScheduledAtMs: Number(saved.nextScheduledAtMs || Date.now() + 18_000),
      lastWebQuery: saved.lastWebQuery || null,
      lastStatusNote: saved.lastStatusNote || "Ready",
      activeThread: saved.activeThread || null,
      messages: Array.isArray(saved.messages) ? saved.messages.slice(-MAX_MESSAGES) : [],
    };
  }
  return _state;
}

function saveDialogueState() {
  try {
    _state.messages = (_state.messages || []).slice(-MAX_MESSAGES);
    writeJsonAtomic(DIALOGUE_FILE, _state);
  } catch {
    // ignore disk errors
  }
}

function appendMessage({
  sender = "SENTINEL", // SENTINEL | SOLVER | SYSTEM
  to = "SOLVER",
  stage = "INFO",
  text = "",
  provider = null,
  codeRefs = [],
  searchQuery = null,
  searchResults = [],
  patch = null,
  lifecycle = null,
}) {
  const cleanText = redactSecrets(String(text || "").trim()).slice(0, 1400);
  if (!cleanText) return null;
  const msg = {
    id: `DLG_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    tsMs: Date.now(),
    tsIst: new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false }),
    sender,
    to,
    stage,
    text: cleanText,
    provider: provider || null,
    codeRefs: Array.isArray(codeRefs) ? codeRefs.slice(0, 4) : [],
    searchQuery: searchQuery ? redactSecrets(searchQuery).slice(0, 140) : null,
    searchResults: Array.isArray(searchResults) ? searchResults.slice(0, 4) : [],
    patch: patch || null,
    lifecycle: lifecycle || null,
    threadId: _state.activeThread?.id || null,
  };
  _state.messages.push(msg);
  if (_state.messages.length > MAX_MESSAGES) _state.messages = _state.messages.slice(-MAX_MESSAGES);
  saveDialogueState();

  recordRuntimeEvent({
    category: "DIALOGUE",
    source: sender.toLowerCase(),
    status: stage,
    ok: stage !== "CRASH_LOOP_ROLLED_BACK",
    message: `${sender} -> ${to} [${stage}]: ${cleanText.slice(0, 110)}`,
  });
  return msg;
}

/**
 * Live Web + Docs Search for Agent-2 (Solver):
 * Calls freellmapi `/v1/search` first, then StackOverflow API + DuckDuckGo Instant Answer JSON as backup.
 * Every external result is sanitized via `sanitizeUntrustedContent()` before entering any LLM prompt.
 */
export async function searchTechnicalWeb(query, maxResults = 4) {
  const cleanQ = redactSecrets(String(query || "").trim()).slice(0, 180);
  if (!cleanQ) return { ok: false, engine: "none", answer: "", results: [] };

  const outResults = [];
  let answer = "";
  let engine = "web";

  // 1. Primary AI Web Search via freellmapi
  const aiSearch = await searchWithFreeLLM(cleanQ, { maxResults, topic: "general", includeAnswer: true, purpose: "agent2-web-search" }).catch(() => null);
  if (aiSearch?.ok) {
    engine = aiSearch.engine || "freellmapi-search";
    answer = sanitizeUntrustedContent(aiSearch.answer || "", "freellmapi-search").slice(0, 500);
    for (const r of aiSearch.results || []) {
      const url = String(r?.url || r?.link || "").trim();
      const title = sanitizeUntrustedContent(r?.title || url, "web").slice(0, 140);
      const snippet = sanitizeUntrustedContent(r?.snippet || r?.content || r?.description || "", "web").slice(0, 240);
      if (title && /^https?:\/\//i.test(url)) outResults.push({ title, url, snippet, source: engine });
    }
  }

  // 2. Live fallback: StackOverflow + DuckDuckGo Instant Answer API (free, no key)
  if (outResults.length < 2) {
    const fetchJson = async (url) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5500);
      try {
        const res = await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": "NSE-Dashboard-Agent/1.0" } });
        if (!res.ok) return null;
        return await res.json();
      } catch {
        return null;
      } finally {
        clearTimeout(t);
      }
    };

    const [so, ddg] = await Promise.all([
      fetchJson(`https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&site=stackoverflow&pagesize=3&q=${encodeURIComponent(cleanQ)}`),
      fetchJson(`https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQ)}&format=json&no_html=1&skip_disambig=1`),
    ]);

    for (const it of so?.items || []) {
      if (it?.link && it?.title && !outResults.some((x) => x.url === it.link)) {
        outResults.push({
          title: sanitizeUntrustedContent(it.title, "stackoverflow").slice(0, 140),
          url: it.link,
          snippet: `Tags: ${(it.tags || []).slice(0, 4).join(", ")} · Answers: ${it.answer_count ?? 0}`,
          source: "stackoverflow",
        });
      }
    }
    if (ddg?.AbstractText && !answer) {
      answer = sanitizeUntrustedContent(ddg.AbstractText, "duckduckgo").slice(0, 450);
      if (ddg.AbstractURL && !outResults.some((x) => x.url === ddg.AbstractURL)) {
        outResults.push({ title: ddg.Heading || cleanQ, url: ddg.AbstractURL, snippet: answer.slice(0, 200), source: "duckduckgo" });
      }
    }
    for (const rel of (ddg?.RelatedTopics || []).slice(0, 3)) {
      if (rel?.FirstURL && rel?.Text && !outResults.some((x) => x.url === rel.FirstURL)) {
        outResults.push({
          title: sanitizeUntrustedContent(rel.Text, "duckduckgo").slice(0, 130),
          url: rel.FirstURL,
          snippet: "",
          source: "duckduckgo",
        });
      }
    }
  }

  _state.lastWebQuery = cleanQ;
  recordRuntimeEvent({
    category: "SEARCH",
    source: "solver-search",
    status: outResults.length ? "OK" : "WARN",
    ok: outResults.length > 0,
    message: `Agent-2 searched "${cleanQ.slice(0, 68)}" -> ${outResults.length} links (${engine})`,
  });

  return { ok: outResults.length > 0 || Boolean(answer), query: cleanQ, engine, answer, results: outResults.slice(0, maxResults) };
}

function pickLivePriorityEvidence(sent, rag) {
  const openIssues = (rag.openIssues || []).filter((i) => i.status === "OPEN" || i.status === "RECURRING");
  // Prefer issues that aren't patched yet and haven't just been debated in the last 3 messages
  const recentSources = new Set((_state.messages || []).slice(-4).map((m) => m.stage === "PROBLEM" ? m.text : ""));
  const unpatchedIssue = openIssues.find((iss) => {
    const patches = getPatchSnapshot().patches || [];
    const alreadyHandled = patches.some((p) => p.issueId === iss.id && p.status !== "REJECTED");
    return !alreadyHandled && ![...recentSources].some((t) => t.includes(iss.source));
  }) || openIssues[0] || null;

  if (unpatchedIssue) {
    return { kind: "ISSUE", issue: unpatchedIssue, query: `${unpatchedIssue.source} ${unpatchedIssue.message}` };
  }

  const stuck = (sent.stuckAlerts || [])[0];
  if (stuck) {
    return { kind: "STUCK", issue: { id: `STUCK_${stuck.code}`, source: stuck.source, message: stuck.message, severity: "CRITICAL" }, query: `${stuck.source} ${stuck.message}` };
  }

  // Check for real warnings or slow (>4500ms) or cooldown events
  const warnEv = (sent.recentEvents || []).find((e) => !e.ok || e.status === "WARN" || (e.ms && e.ms > 4500));
  if (warnEv && warnEv.category !== "DIALOGUE") {
    return {
      kind: "WARNING",
      issue: { id: warnEv.id, source: warnEv.source, message: warnEv.message, severity: warnEv.ok ? "MEDIUM" : "HIGH" },
      query: `${warnEv.source} ${warnEv.message}`,
    };
  }

  return { kind: "HEALTH_AUDIT", issue: null, query: "runScanner ai_router gap_predictor orderflow health" };
}

/**
 * Called automatically when the server finishes booting after an autonomous restart.
 */
export async function recordPostRestartDialogueNote(verifyResult) {
  loadDialogueState();
  if (!verifyResult) return null;
  const isRollback = verifyResult.status === "CRASH_LOOP_ROLLED_BACK";
  _state.phase = isRollback ? "STANDBY" : "POST_RESTART_VERIFY";
  _state.activeThread = null;
  _state.lastStatusNote = verifyResult.message;

  appendMessage({
    sender: "SENTINEL",
    to: "SOLVER",
    stage: verifyResult.status,
    text: verifyResult.message,
    lifecycle: { status: verifyResult.status, patchId: verifyResult.patchId || null },
  });

  // If AI is online, let SOLVER acknowledge cleanly on next cycle
  _state.nextScheduledAtMs = Date.now() + 20_000;
  saveDialogueState();
  return verifyResult;
}

/**
 * Execute ONE real autonomous turn between SENTINEL (Agent-1) and SOLVER (Agent-2).
 */
export async function runAutonomousDialogueStep({ force = false } = {}) {
  loadDialogueState();
  if (_stepBusy) return { ok: true, skipped: true, reason: "step already running" };
  if (!force && !_state.enabled) return { ok: true, skipped: true, reason: "dialogue paused" };
  if (!force && Date.now() < _state.nextScheduledAtMs) {
    return { ok: true, skipped: true, reason: "pacing cooldown" };
  }

  _stepBusy = true;
  try {
    syncTrackerWithSentinel();
    const [router, sent, rag] = await Promise.all([
      getAiRouterStatus().catch(() => ({ ok: false, providers: [] })),
      Promise.resolve(getSentinelSnapshot(25)),
      Promise.resolve(getRagTrackerSnapshot()),
    ]);

    const hasAnyOnlineProvider = Boolean(router.ok && (router.providers || []).some((p) => p.online && p.coolingSecondsLeft === 0));
    if (!hasAnyOnlineProvider || (!force && isLlmInCooldown())) {
      _state.phase = "WAIT_AI_QUOTA";
      _state.lastStatusNote = "Waiting for free AI provider quota/cooldown before next autonomous turn";
      _state.nextScheduledAtMs = Date.now() + 45_000;
      saveDialogueState();
      return { ok: false, waitingQuota: true, snapshot: getDialogueSnapshot() };
    }

    const lifecycle = getLifecycleSnapshot();
    const userRules = retrieveRelevantMemories("code patch risk restart", 4).map((m) => m.text);

    // STAGE 1: No active thread -> SENTINEL starts one strictly from REAL live telemetry
    if (!_state.activeThread) {
      const ev = pickLivePriorityEvidence(sent, rag);
      const isHealthyAudit = ev.kind === "HEALTH_AUDIT";
      const codeRefs = retrieveRelevantChunks(ev.query, { topK: 3, knowledgeBase: rag.knowledgeBase });

      _state.phase = "INVESTIGATING";
      const sentinelPromptPacket = {
        liveIst: new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false }),
        evidenceKind: ev.kind,
        issue: ev.issue,
        systemStats: {
          uptimeSec: sent.uptimeSec,
          memoryMb: sent.memoryMb,
          eventLoopLagMs: sent.eventLoopLagMs,
          counters: sent.counters,
          stuckAlerts: sent.stuckAlerts,
          bootCount: lifecycle.bootCount,
          openIssues: rag.openCount,
          fixedIssues: rag.fixedCount,
        },
        aiProviders: (router.providers || []).map((p) => ({ label: p.label, online: p.online, cdSec: p.coolingSecondsLeft })),
        latestEvents: (sent.recentEvents || []).slice(0, 6).map((x) => `[${x.tsIst}] ${x.source} ${x.status}${x.ms ? ` ${x.ms}ms` : ""}: ${sanitizeUntrustedContent(x.message, x.source)}`),
        codeCandidates: codeRefs.map((c) => ({ ref: c.label, snippet: c.snippet.slice(0, 320) })),
        userMemoryRules: userRules,
      };

      const res = await chatJsonWithFreeLLM({
        purpose: "agent1-sentinel-report",
        tier: "fast",
        bypassCooldown: force,
        maxTokens: 380,
        temperature: 0.25,
        systemPrompt: [
          "Tum Agent-1 SENTINEL ho (Live Runtime Watchdog). Tum seedha Agent-2 SOLVER se baat kar rahe ho — human se NAHI.",
          "User ke liye natural Hinglish/English tech tone me 2-3 crisp lines likho jo SIRF neeche diye real telemetry JSON aur codeCandidates par based ho.",
          "Agar open bug/error/slow API/warning hai: exact error, count, source aur file cite karo aur SOLVER se investigate + web search/fix karne ko kaho.",
          "Agar sab healthy hai (HEALTH_AUDIT, 0 open issues): clearly report karo ki system healthy hai (uptime, counters, AI online status) aur needsCodeFix=false rakho.",
          'Return ONLY JSON: { "message": "...", "needsResearch": true|false, "needsCodeFix": true|false, "searchQuery": "concise technical search query if needsResearch else empty string" }',
        ].join("\n"),
        userPrompt: JSON.stringify(sentinelPromptPacket),
      });

      if (!res?.ok || !res.data?.message) {
        _state.phase = "WAIT_AI_QUOTA";
        _state.lastStatusNote = `Sentinel LLM wait: ${res?.error || "cooldown"}`;
        _state.nextScheduledAtMs = Date.now() + 45_000;
        saveDialogueState();
        return { ok: false, snapshot: getDialogueSnapshot() };
      }

      const d = res.data;
      _state.activeThread = {
        id: `THR_${Date.now().toString(36)}`,
        startedAt: new Date().toISOString(),
        evidenceKind: ev.kind,
        issue: ev.issue,
        stage: "SOLVER_RESEARCH",
        turnCount: 1,
        needsResearch: Boolean(d.needsResearch),
        needsCodeFix: Boolean(d.needsCodeFix) && !isHealthyAudit,
        searchQuery: String(d.searchQuery || (ev.issue ? `${ev.issue.source} ${ev.issue.message} node.js fix` : "")).trim(),
        fixInstruction: "",
        webFindings: [],
        patchId: null,
      };
      _state.lastStatusNote = `SENTINEL flagged ${ev.kind}${ev.issue ? ` (${ev.issue.source})` : ""}`;
      appendMessage({
        sender: "SENTINEL",
        to: "SOLVER",
        stage: isHealthyAudit ? "HEALTH_CHECK" : "PROBLEM",
        text: d.message,
        provider: `${res.provider}/${res.model}`,
        codeRefs: codeRefs.map((c) => c.label),
      });
      _state.lastStepAtMs = Date.now();
      _state.nextScheduledAtMs = Date.now() + STEP_ACTIVE_MS;
      saveDialogueState();
      return { ok: true, stage: "SENTINEL_OPEN", snapshot: getDialogueSnapshot() };
    }

    const thr = _state.activeThread;

    // STAGE 2: SOLVER runs RAG + AI Web Search (if needed) and reports real findings back to SENTINEL
    if (thr.stage === "SOLVER_RESEARCH") {
      _state.phase = thr.needsResearch ? "WEB_SEARCHING" : "INVESTIGATING";
      saveDialogueState();

      const ragQuery = `${thr.issue?.source || ""} ${thr.issue?.message || ""} ${thr.searchQuery || ""}`;
      const codeRefs = retrieveRelevantChunks(ragQuery, { topK: 4, knowledgeBase: rag.knowledgeBase });
      let webRes = Array.isArray(thr.webFindings) && thr.webFindings.length
        ? { ok: true, query: thr.searchQuery || "", engine: "cached-thread", answer: thr.webAnswer || "", results: thr.webFindings }
        : { ok: false, results: [], answer: "", engine: "none" };
      if (!webRes.ok && (thr.needsResearch || thr.evidenceKind === "ISSUE" || thr.evidenceKind === "STUCK")) {
        webRes = await searchTechnicalWeb(thr.searchQuery || `${thr.issue?.source || "NSE API"} ${thr.issue?.message || "timeout fix"}`, 4);
        thr.webFindings = webRes.results || [];
        thr.webAnswer = webRes.answer || "";
        saveDialogueState();
      }

      const lastMsg = (_state.messages || []).slice(-1)[0];
      const res = await chatJsonWithFreeLLM({
        purpose: "agent2-solver-diagnose",
        tier: "research",
        bypassCooldown: force,
        maxTokens: 460,
        temperature: 0.2,
        systemPrompt: [
          "Tum Agent-2 SOLVER ho (Senior RAG Code Engineer & Web Researcher). Tum Agent-1 SENTINEL ko seedha reply de rahe ho.",
          "Tumhe webResults (real internet search links) aur codeRefs (real nse-dashboard/src snippets) diye gaye hain.",
          "Hinglish/English me crisp 2-4 line reply likho: agar web search se useful insight mila to exact point/source SENTINEL ko bhejo, phir codeRef file:line ke hisab se exact solution batao.",
          "IMPORTANT: Agar tum code fix / refactor / guard add karne ka suggestion de rahe ho, to action='PROPOSE_CODE_FIX' aur concrete fixInstruction ZARUR bhejo. Sirf tab action='MONITOR_ONLY' rakho jab ZERO code edit chahiye.",
          'Return ONLY JSON: { "message": "...", "action": "MONITOR_ONLY|PROPOSE_CODE_FIX", "fixInstruction": "exact small surgical code fix description in src/*.js or empty string" }',
        ].join("\n"),
        userPrompt: JSON.stringify({
          sentinelSaid: lastMsg?.text || "",
          issue: thr.issue,
          webSearchUsed: webRes.ok ? { query: webRes.query, engine: webRes.engine, answer: webRes.answer, links: webRes.results } : null,
          codeRefs: codeRefs.map((c) => ({ ref: c.label, kind: c.kind, snippet: c.snippet })),
          userMemoryRules: userRules,
        }),
      });

      if (!res?.ok || !res.data?.message) {
        _state.phase = "WAIT_AI_QUOTA";
        _state.nextScheduledAtMs = Date.now() + 45_000;
        saveDialogueState();
        return { ok: false, snapshot: getDialogueSnapshot() };
      }

      const d = res.data;
      const wantsFix = d.action === "PROPOSE_CODE_FIX" && Boolean(String(d.fixInstruction || "").trim());
      thr.needsCodeFix = wantsFix;
      thr.fixInstruction = String(d.fixInstruction || "").trim();
      thr.turnCount += 1;

      appendMessage({
        sender: "SOLVER",
        to: "SENTINEL",
        stage: webRes.ok ? "WEB+RAG" : "RAG_REPLY",
        text: d.message,
        provider: `${res.provider}/${res.model}`,
        codeRefs: codeRefs.map((c) => c.label),
        searchQuery: webRes.ok ? webRes.query : null,
        searchResults: webRes.results || [],
      });

      if (!wantsFix) {
        const wasAudit = thr.evidenceKind === "HEALTH_AUDIT";
        _state.activeThread = null;
        _state.phase = "STANDBY";
        _state.lastStatusNote = "Sentinel & Solver verified status — no code change needed";
        _state.nextScheduledAtMs = Date.now() + (wasAudit ? HEALTHY_IDLE_MS : ISSUE_COOLDOWN_MS);
      } else {
        thr.stage = "SENTINEL_REVIEW";
        _state.phase = "REVIEWING";
        _state.nextScheduledAtMs = Date.now() + STEP_ACTIVE_MS;
      }
      _state.lastStepAtMs = Date.now();
      saveDialogueState();
      return { ok: true, stage: "SOLVER_RESEARCH", snapshot: getDialogueSnapshot() };
    }

    // STAGE 3: SENTINEL safety-reviews SOLVER's fix plan before code is touched
    if (thr.stage === "SENTINEL_REVIEW") {
      _state.phase = "REVIEWING";
      const lastMsg = (_state.messages || []).slice(-1)[0];
      const res = await chatJsonWithFreeLLM({
        purpose: "agent1-sentinel-review",
        tier: "fast",
        bypassCooldown: force,
        maxTokens: 320,
        temperature: 0.15,
        systemPrompt: [
          "Tum Agent-1 SENTINEL (Safety & Trading Risk Reviewer) ho. SOLVER ne ek code fix propose kiya hai.",
          "Check karo: kya yeh change SL/target/lotSize/redaction ko nuksan nahi pahuncha raha? Hinglish me 1-2 short line me approval ya objection SOLVER ko do.",
          'Return ONLY JSON: { "message": "...", "approvedToPatch": true|false }',
        ].join("\n"),
        userPrompt: JSON.stringify({
          solverProposal: lastMsg?.text || "",
          fixInstruction: thr.fixInstruction,
          issue: thr.issue,
          activeTradesOpen: lifecycle.openTrades || 0,
        }),
      });

      if (!res?.ok || !res.data?.message) {
        _state.phase = "WAIT_AI_QUOTA";
        _state.nextScheduledAtMs = Date.now() + 45_000;
        saveDialogueState();
        return { ok: false, snapshot: getDialogueSnapshot() };
      }

      const approved = Boolean(res.data.approvedToPatch);
      thr.turnCount += 1;
      appendMessage({
        sender: "SENTINEL",
        to: "SOLVER",
        stage: approved ? "APPROVED" : "HOLD",
        text: res.data.message,
        provider: `${res.provider}/${res.model}`,
      });

      if (!approved) {
        _state.activeThread = null;
        _state.phase = "STANDBY";
        _state.nextScheduledAtMs = Date.now() + ISSUE_COOLDOWN_MS;
      } else {
        thr.stage = "SOLVER_PATCH";
        _state.phase = "PATCHING";
        _state.nextScheduledAtMs = Date.now() + STEP_ACTIVE_MS;
      }
      _state.lastStepAtMs = Date.now();
      saveDialogueState();
      return { ok: true, stage: "SENTINEL_REVIEW", snapshot: getDialogueSnapshot() };
    }

    // STAGE 4: SOLVER proposes surgical patch + spawns isolated Git worktree engineering task cleanly!
    if (thr.stage === "SOLVER_PATCH") {
      _state.phase = "PATCHING";
      saveDialogueState();

      // Spawn ONE isolated Git worktree verification task automatically if none is currently running
      let createdTask = null;
      const existingActive = listEngineeringTasks(10).some((t) =>
        ["QUEUED", "ANALYZING", "PLAN_READY", "IMPLEMENTING", "TESTING", "REVIEWING"].includes(t.status)
      );
      if (!existingActive && thr.fixInstruction) {
        createdTask = startNewEngineeringTask(thr.fixInstruction, { runAsync: true });
      }

      const patchOut = await proposePatchWithRag({
        instruction: thr.fixInstruction,
        issue: thr.issue,
        knowledgeBase: rag.knowledgeBase,
        webFindings: thr.webFindings,
        dialogueContext: (_state.messages || []).slice(-3).map((m) => `${m.sender}: ${m.text}`).join("\n"),
        triggeredBy: "AUTONOMOUS_AGENT",
      });

      const patch = patchOut?.patch || null;
      const applied = patch?.status === "APPLIED_VERIFIED";
      let restartOut = null;

      if (applied) {
        _state.phase = "RESTARTING";
        restartOut = triggerGracefulRestart({
          reason: `Applied ${patch.id} on ${patch.targetFile}: ${patch.explanation}`,
          patchId: patch.id,
          targetFile: patch.targetFile,
          issue: thr.issue,
          triggeredBy: "AUTONOMOUS_AGENT",
          delayMs: 2200,
        });
      }

      const solverSummary = await chatWithFreeLLM({
        purpose: "agent2-patch-report",
        tier: "fast",
        bypassCooldown: force,
        maxTokens: 220,
        temperature: 0.2,
        systemPrompt:
          "Tum Agent-2 SOLVER ho. Sirf diye gaye REAL patch/worktree/audit/restart result ko 1-2 short Hinglish lines me SENTINEL ko report karo. Koi imaginary detail mat jodo.",
        userPrompt: JSON.stringify({
          patchOk: patchOut.ok,
          error: patchOut.error || null,
          worktreeTask: createdTask ? { id: createdTask.taskId, branch: createdTask.branchName } : null,
          patch: patch ? { id: patch.id, file: patch.targetFile, status: patch.status, risk: patch.riskLevel, verifyResult: patch.verifyResult, isProtected: patch.isProtected } : null,
          restartResult: restartOut,
        }),
      }).catch(() => null);

      const wtNote = createdTask ? ` · Isolated worktree ${createdTask.taskId} started` : "";
      const fallbackMsg = patchOut.ok && patch
        ? `${patch.id} (${patch.targetFile}) -> ${patch.status}${wtNote}.${restartOut?.restarting ? " Server restart scheduled cleanly!" : ""}`
        : `Patch check${wtNote}: ${patchOut?.error || "no valid surgical diff"}`;

      appendMessage({
        sender: "SOLVER",
        to: "SENTINEL",
        stage: applied ? (restartOut?.restarting ? "PATCH+RESTART" : "PATCHED") : patch ? "STAGED" : "PATCH_SKIP",
        text: solverSummary?.ok && solverSummary.content ? solverSummary.content : fallbackMsg,
        provider: solverSummary?.ok ? `${solverSummary.provider}/${solverSummary.model}` : "patcher-verifier",
        patch: patch
          ? {
              id: patch.id,
              targetFile: patch.targetFile,
              status: patch.status,
              riskLevel: patch.riskLevel,
              isProtected: patch.isProtected,
              findExact: patch.findExact,
              replaceWith: patch.replaceWith,
              verifyResult: patch.verifyResult,
            }
          : null,
        lifecycle: restartOut,
      });

      _state.activeThread = null;
      _state.phase = restartOut?.restarting ? "RESTARTING" : "STANDBY";
      _state.lastStatusNote = applied ? `Saved ${patch.targetFile} (${patch.id})` : fallbackMsg.slice(0, 90);
      _state.lastStepAtMs = Date.now();
      _state.nextScheduledAtMs = Date.now() + ISSUE_COOLDOWN_MS;
      saveDialogueState();
      return { ok: true, stage: "SOLVER_PATCH", patchOut, createdTask, restartOut, snapshot: getDialogueSnapshot() };
    }

    // Safety reset if unexpected stage
    _state.activeThread = null;
    _state.phase = "STANDBY";
    saveDialogueState();
    return { ok: true, snapshot: getDialogueSnapshot() };
  } finally {
    _stepBusy = false;
  }
}

export function clearAutonomousDialogue() {
  loadDialogueState();
  _state.messages = [];
  _state.activeThread = null;
  _state.phase = "STANDBY";
  _state.nextScheduledAtMs = Date.now() + 8_000;
  saveDialogueState();
  return getDialogueSnapshot();
}

export function setAutonomousDialogueEnabled(enabled) {
  loadDialogueState();
  _state.enabled = Boolean(enabled);
  if (_state.enabled) _state.nextScheduledAtMs = Math.min(_state.nextScheduledAtMs, Date.now() + 6_000);
  saveDialogueState();
  return getDialogueSnapshot();
}

export function startAutonomousDialogueLoop(intervalMs = 20_000) {
  loadDialogueState();
  if (!_timer) {
    _timer = setInterval(() => {
      runAutonomousDialogueStep({ force: false }).catch(() => {});
    }, intervalMs);
    if (_timer.unref) _timer.unref();
  }
  setTimeout(() => runAutonomousDialogueStep({ force: false }).catch(() => {}), 22_000);
}

export function getDialogueSnapshot() {
  loadDialogueState();
  return {
    enabled: _state.enabled,
    busy: _stepBusy,
    phase: _state.phase,
    lastWebQuery: _state.lastWebQuery,
    lastStatusNote: _state.lastStatusNote,
    nextStepInSec: Math.max(0, Math.round((_state.nextScheduledAtMs - Date.now()) / 1000)),
    activeThread: _state.activeThread
      ? {
          id: _state.activeThread.id,
          evidenceKind: _state.activeThread.evidenceKind,
          stage: _state.activeThread.stage,
          turnCount: _state.activeThread.turnCount,
          issueSource: _state.activeThread.issue?.source || null,
        }
      : null,
    messages: _state.messages.slice(-50),
  };
}
