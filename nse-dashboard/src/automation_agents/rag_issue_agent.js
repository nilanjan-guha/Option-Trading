/**
 * Agent 2 — Autonomous RAG Diagnostician & Auto Fix-Tracker (rag_issue_agent.js)
 *
 * Continuously reads Agent-1's runtime_telemetry_log.json, retrieves real source snippets
 * via local BM25 RAG (rag_code_index.js), diagnoses root causes via the existing multi-provider
 * AI router (ZERO hardcoded diagnoses!), and auto-tracks OPEN -> RECURRING -> FIXED_VERIFIED.
 *
 * HARD SAFETY BOUNDARY: never silently auto-rewrites live trading/SL code during market hours;
 * produces exact file:line root causes, concrete fix plans, and verified recovery proofs.
 */

import path from "path";
import { fileURLToPath } from "url";
import { chatJsonWithFreeLLM, getAiRouterStatus, isLlmInCooldown } from "../core/ai_router.js";
import { getRagIndexStats, retrieveRelevantChunks } from "./rag_code_index.js";
import { readJsonSafe, redactSecrets, writeJsonAtomic } from "./redactor.js";
import { getRawIssuesMap, recordRuntimeEvent } from "./runtime_sentinel.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const RAG_TRACKER_FILE = path.resolve(__dirname, "..", "..", "data", "automation", "rag_issue_tracker.json");

let _loopTimer = null;
let _busy = false;
let _lastCycleAt = null;
let _lastDiagnosisError = null;
let _tracker = {
  version: 1,
  updatedAt: null,
  cyclesRun: 0,
  openIssues: [],
  fixedIssues: [],
  knowledgeBase: [],
};

export function loadTrackerFromDisk() {
  const saved = readJsonSafe(RAG_TRACKER_FILE, null);
  if (!saved || typeof saved !== "object") return;
  _tracker = {
    version: 1,
    updatedAt: saved.updatedAt || null,
    cyclesRun: Number(saved.cyclesRun || 0),
    openIssues: Array.isArray(saved.openIssues) ? saved.openIssues : [],
    fixedIssues: Array.isArray(saved.fixedIssues) ? saved.fixedIssues : [],
    knowledgeBase: Array.isArray(saved.knowledgeBase) ? saved.knowledgeBase : [],
  };
}

function saveTracker() {
  try {
    _tracker.updatedAt = new Date().toISOString();
    writeJsonAtomic(RAG_TRACKER_FILE, _tracker);
  } catch {
    // ignore disk errors
  }
}

/**
 * Pure deterministic sync: reconciles Agent-1 raw issues into OPEN / RECURRING / FIXED_VERIFIED.
 */
export function syncTrackerWithSentinel(rawIssuesMap = getRawIssuesMap(), persist = true) {
  const nowIso = new Date().toISOString();
  const byId = new Map(_tracker.openIssues.map((x) => [x.id, x]));
  let newCount = 0;
  let fixedCount = 0;

  for (const raw of Object.values(rawIssuesMap || {})) {
    const existing = byId.get(raw.id);
    if (raw.recovered) {
      if (existing) {
        const fixedRecord = {
          ...existing,
          status: "FIXED_VERIFIED",
          count: raw.count,
          lastSeen: raw.lastSeen,
          fixedAt: raw.recoveredAt || nowIso,
          recoveryProof: raw.recoveryProof || "Recovered cleanly on subsequent healthy runs",
        };
        _tracker.openIssues = _tracker.openIssues.filter((x) => x.id !== raw.id);
        byId.delete(raw.id);
        _tracker.fixedIssues = [
          fixedRecord,
          ..._tracker.fixedIssues.filter((x) => x.id !== raw.id),
        ].slice(0, 60);
        // Feed solved incident back into RAG knowledge base
        if (!_tracker.knowledgeBase.some((k) => k.id === raw.id)) {
          _tracker.knowledgeBase.unshift({
            id: raw.id,
            source: raw.source,
            message: raw.message,
            rootCause: existing.rootCause || "",
            fixPlan: existing.fixPlan || "",
            fixedAt: fixedRecord.fixedAt,
            recoveryProof: fixedRecord.recoveryProof,
          });
          _tracker.knowledgeBase = _tracker.knowledgeBase.slice(0, 60);
        }
        fixedCount += 1;
      }
      continue;
    }

    if (existing) {
      if (raw.count > existing.count) {
        existing.status = "RECURRING";
        existing.count = raw.count;
        existing.lastSeen = raw.lastSeen;
        existing.lastRawError = raw.lastRawError || raw.message;
      }
    } else {
      const entry = {
        id: raw.id,
        category: raw.category,
        source: raw.source,
        severity: raw.severity || "HIGH",
        status: "OPEN",
        message: redactSecrets(raw.message),
        lastRawError: redactSecrets(raw.lastRawError || raw.message),
        detail: redactSecrets(raw.detail || ""),
        count: raw.count || 1,
        firstSeen: raw.firstSeen || nowIso,
        lastSeen: raw.lastSeen || nowIso,
        retrievedRefs: [],
        rootCause: null,
        fixPlan: null,
        diagnosedBy: null,
        diagnosedAt: null,
      };
      _tracker.openIssues.unshift(entry);
      byId.set(raw.id, entry);
      newCount += 1;
    }
  }

  _tracker.openIssues = _tracker.openIssues.slice(0, 60);
  if (persist && (newCount > 0 || fixedCount > 0)) saveTracker();
  return { newCount, fixedCount, openCount: _tracker.openIssues.length };
}

/**
 * Run one demand-driven RAG diagnosis cycle (uses 0 LLM calls when all open issues already diagnosed!).
 */
export async function runRagDiagnosisCycle({ force = false, maxDiagnose = 2 } = {}) {
  if (_busy) return { ok: true, skipped: true, reason: "already running" };
  _busy = true;
  _lastDiagnosisError = null;
  try {
    const syncRes = syncTrackerWithSentinel();
    const candidates = _tracker.openIssues
      .filter((i) => force || !i.rootCause)
      .slice(0, maxDiagnose);

    // Ensure RAG index is warmed even with 0 open issues so UI shows real indexed chunk count
    if (!candidates.length) {
      retrieveRelevantChunks("runScanner orderflow", { topK: 1, knowledgeBase: _tracker.knowledgeBase });
      _tracker.cyclesRun += 1;
      saveTracker();
      _lastCycleAt = new Date().toISOString();
      return { ok: true, diagnosed: 0, ...syncRes };
    }

    const router = await getAiRouterStatus().catch(() => ({ ok: false }));
    let diagnosed = 0;

    for (const issue of candidates) {
      const query = `${issue.source} ${issue.category} ${issue.message} ${issue.detail}`;
      const chunks = retrieveRelevantChunks(query, { topK: 4, knowledgeBase: _tracker.knowledgeBase });
      issue.retrievedRefs = chunks.map((c) => c.label);

      if (!router.ok || isLlmInCooldown()) continue;

      const res = await chatJsonWithFreeLLM({
        purpose: `rag-diagnose-${issue.source}`,
        tier: "deep",
        maxTokens: 480,
        temperature: 0.15,
        systemPrompt:
          "You are a senior Node.js & NSE algorithmic trading reliability engineer. Diagnose the REAL runtime error strictly using the retrieved source code snippets. Never invent files, lines, or facts not shown.",
        userPrompt: JSON.stringify({
          issue: {
            category: issue.category,
            source: issue.source,
            severity: issue.severity,
            count: issue.count,
            message: issue.message,
            detail: (issue.detail || "").slice(0, 500),
          },
          retrievedCodeAndSolvedKB: chunks.map((c) => ({ ref: c.label, kind: c.kind, snippet: c.snippet })),
          requiredJsonKeys: {
            severity: "CRITICAL or HIGH or MEDIUM or LOW",
            rootCause: "1-2 crisp sentences citing exact file:line or API status from evidence",
            fixPlan: "1-2 concrete steps to fix safely without harming live SL/risk guards",
          },
        }),
      }).catch((e) => ({ ok: false, error: e?.message || "LLM call failed" }));

      if (res?.ok && res.data) {
        issue.severity = String(res.data.severity || issue.severity).toUpperCase();
        issue.rootCause = redactSecrets(res.data.rootCause || "").slice(0, 360);
        issue.fixPlan = redactSecrets(res.data.fixPlan || "").slice(0, 360);
        issue.diagnosedBy = `${res.provider}/${res.model}`;
        issue.diagnosedAt = new Date().toISOString();
        diagnosed += 1;
        recordRuntimeEvent({
          category: "AI",
          source: "rag-agent",
          status: "OK",
          ok: true,
          message: `Diagnosed ${issue.source}: ${issue.rootCause.slice(0, 110)}`,
        });
      } else {
        _lastDiagnosisError = res?.error || "LLM unavailable";
      }
    }

    _tracker.cyclesRun += 1;
    saveTracker();
    _lastCycleAt = new Date().toISOString();
    return { ok: true, diagnosed, ...syncRes };
  } finally {
    _busy = false;
  }
}

export function startRagIssueAgent(intervalMs = 90_000) {
  loadTrackerFromDisk();
  // Warm index immediately so chunk counts are live at boot
  retrieveRelevantChunks("runScanner orderflow gap_predictor", { topK: 1, knowledgeBase: _tracker.knowledgeBase });
  if (!_loopTimer) {
    // Free-API friendly pacing: 1 background diagnosis per 90s ONLY when undiagnosed open issues exist
    _loopTimer = setInterval(() => {
      runRagDiagnosisCycle({ force: false, maxDiagnose: 1 }).catch(() => {});
    }, intervalMs);
    if (_loopTimer.unref) _loopTimer.unref();
  }
  // Initial calm pass shortly after startup
  setTimeout(() => runRagDiagnosisCycle({ force: false, maxDiagnose: 1 }).catch(() => {}), 15_000);
}

export function getRagTrackerSnapshot() {
  return {
    agent: "AGENT-2 RAG",
    online: true,
    busy: _busy,
    cyclesRun: _tracker.cyclesRun,
    lastCycleAt: _lastCycleAt,
    lastDiagnosisError: _lastDiagnosisError,
    index: getRagIndexStats(),
    openCount: _tracker.openIssues.length,
    fixedCount: _tracker.fixedIssues.length,
    kbCount: _tracker.knowledgeBase.length,
    openIssues: _tracker.openIssues.slice(0, 25),
    fixedIssues: _tracker.fixedIssues.slice(0, 25),
  };
}
