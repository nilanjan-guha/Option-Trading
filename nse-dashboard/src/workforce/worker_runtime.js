/**
 * Real AI-Driven Specialist Worker Runtime with Enforced Role Permissions,
 * Engineering Command Center Bridge, Deep News Research, Fail-Closed Risk Veto,
 * Checkpointed AI-Credit/Quota Pause & Agent-to-Agent Messaging
 * (src/workforce/worker_runtime.js)
 */

import fs from "fs";
import path from "path";
import { chatJsonWithFreeLLM, classifyAiFailure, isLlmInCooldown } from "../core/ai_router.js";
import { getChampionSummary } from "../agent_platform/data_store/champion_manager.js";
import { sanitizeUntrustedContent } from "../agent_platform/policy_engine.js";
import { getGitContext } from "../agent_platform/repository/git_manager.js";
import { DASHBOARD_ROOT, getWholeProjectIndexStats } from "../agent_platform/repository/project_indexer.js";
import { hybridRagSearch, upsertKnowledgeDocument } from "../agent_platform/repository/vector_rag_store.js";
import {
  executeEngineeringTask,
  prepareEngineeringTaskPr,
  startNewEngineeringTask,
} from "../agent_platform/runtime/execution_runner.js";
import { getEngineeringRemainingChecklist, getEngineeringTask } from "../agent_platform/runtime/task_manager.js";
import { getGsdCompactContext } from "../agent_platform/skills/gsd_state_manager.js";
import { matchSkillsForTask } from "../agent_platform/skills/skill_registry.js";
import { getLatestMlReport, getMlServiceHealth } from "../agent_platform/tools/ml_bridge.js";
import {
  getBacktestEvidence,
  getDataSourceHealth,
  getLearningState,
  getMarketSnapshot,
  getOrderFlowSnapshot,
  getScannerDiagnostics,
  getStrategyLeaderboard,
  getTradeOutcomeMemory,
  getVaultCoverage,
} from "../agent_platform/tools/market_context_tools.js";
import { getSavedResearchCitations, deepDomainInternetResearch } from "../agent_platform/tools/research_tools.js";
import { readJsonSafe } from "../automation_agents/redactor.js";
import { AGENT_STATES, getAllActiveRoles, getRoleById, hireDynamicAgent, updateAgentState } from "./agent_registry.js";
import { runOfficeStudioUpgradeCycle } from "./office_studio_manager.js";
import { selectBestStrategyForMarket } from "./strategy_intelligence.js";
import { CORE_MISSION_DIRECTIVE, enforceMissionScope } from "./mission_charter.js";
import { checkAndConsumeRoleBudget } from "./budget_manager.js";
import { emitWorkforceEvent } from "./event_bus.js";
import { retrieveWorkforceMemories, saveWorkforceMemory } from "./memory_store.js";
import { listAgentMessages, MESSAGE_TYPES, sendAgentMessage } from "./message_bus.js";
import { enforceRoleToolPermission, evaluateRiskOfficerVeto } from "./permissions.js";
import {
  claimNextQueuedJob,
  enqueueWorkforceJob,
  finishWorkforceJob,
  getDependencyOutputs,
  pauseWorkforceJob,
  saveJobCheckpoint,
} from "./task_dispatcher.js";
import { isExecutionPausedFor, registerActiveJobController, unregisterActiveJobController } from "./workforce_controls.js";

function stateForRole(roleId) {
  if (["BACKEND_DEVELOPER", "FRONTEND_DEVELOPER"].includes(roleId)) return AGENT_STATES.CODING;
  if (["BACKTEST_ENGINEER", "ML_SCIENTIST", "STRATEGY_OPTIMIZER"].includes(roleId)) return AGENT_STATES.BACKTESTING;
  if (["STRATEGY_RESEARCHER", "MACRO_NEWS_ANALYST", "SMC_ANALYST"].includes(roleId)) return AGENT_STATES.RESEARCHING;
  if (["QA_SECURITY_REVIEWER", "RISK_OFFICER", "INDEPENDENT_VALIDATOR", "SECURITY_AUDITOR", "PAPER_TRADING_SUPERVISOR", "GITOPS_RELEASE_ENGINEER"].includes(roleId)) {
    return AGENT_STATES.REVIEWING;
  }
  return AGENT_STATES.ANALYZING;
}

function runQuickSecretPatternScan() {
  const re = /\b(gsk_|sk-or-v1-|cfut_|AIza|ak_)[A-Za-z0-9._-]{12,}/;
  const targets = [path.join(DASHBOARD_ROOT, "src"), path.join(DASHBOARD_ROOT, "client", "src")];
  let scanned = 0;
  const hits = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (/\.(js|jsx|mjs|py)$/i.test(ent.name)) {
        scanned += 1;
        const txt = fs.readFileSync(p, "utf8");
        if (re.test(txt)) hits.push(path.relative(DASHBOARD_ROOT, p).replace(/\\/g, "/"));
      }
    }
  };
  targets.forEach(walk);
  return { scannedFiles: scanned, secretHits: hits, clean: hits.length === 0 };
}

async function collectNewsResearchEvidence(executionMode = "quick") {
  const newsCache = readJsonSafe(path.join(DASHBOARD_ROOT, "data", "moneycontrol_news_cache.json"), {});
  const fetchedAt = newsCache?.fetchedAtMs
    ? new Date(newsCache.fetchedAtMs).toISOString()
    : (newsCache?.updatedAt || new Date().toISOString());

  const headlineItems = Array.isArray(newsCache?.headlines) ? newsCache.headlines : [];
  const legacyItems = Array.isArray(newsCache?.articles)
    ? newsCache.articles
    : Array.isArray(newsCache?.items)
      ? newsCache.items
      : [];
  const recentTitleItems = Array.isArray(newsCache?.allRecentTitles)
    ? newsCache.allRecentTitles.map((t) => (typeof t === "string" ? { title: t } : t))
    : [];

  const maxItems = executionMode === "deep" ? 12 : 6;
  const seenTitles = new Set();
  const articles = [];
  for (const a of [...headlineItems, ...legacyItems, ...recentTitleItems]) {
    const rawTitle = String(a?.title || a?.headline || "").trim();
    const title = sanitizeUntrustedContent(rawTitle, "moneycontrol-news").slice(0, 220);
    if (!title || seenTitles.has(title)) continue;
    seenTitles.add(title);
    articles.push({
      title,
      url: a?.url || a?.link || null,
      publishedAt: a?.publishedAt || a?.date || a?.time || a?.ts || fetchedAt,
      theme: a?.section || a?.theme || a?.category || null,
      bias: a?.sentiment || a?.bias || null,
    });
    if (articles.length >= maxItems) break;
  }

  const savedCitations = getSavedResearchCitations(executionMode === "deep" ? 8 : 4).map((c) =>
    typeof c === "string"
      ? sanitizeUntrustedContent(c, "saved-citation").slice(0, 240)
      : { ...c, title: c?.title ? sanitizeUntrustedContent(c.title, "saved-citation").slice(0, 180) : c?.title, snippet: c?.snippet ? sanitizeUntrustedContent(c.snippet, "saved-citation").slice(0, 240) : c?.snippet }
  );
  let liveDocs = null;
  if (executionMode === "deep") {
    liveDocs = await deepDomainInternetResearch({
      query: "NIFTY India VIX RBI FII DII options market news official",
      roleId: "MACRO_NEWS_ANALYST",
      maxSources: 4,
      fetchPages: true,
    }).catch(() => null);
  }
  const safeHotCauses = Array.isArray(newsCache?.hotCauses)
    ? newsCache.hotCauses.slice(0, 4).map((c) => typeof c === "string" ? sanitizeUntrustedContent(c, "news-cause").slice(0, 160) : c)
    : [];
  const safeAiSynth = newsCache?.aiSynthesis?.marketImpactSummary
    ? sanitizeUntrustedContent(newsCache.aiSynthesis.marketImpactSummary, "news-summary").slice(0, 320)
    : null;
  return {
    source: "moneycontrol_news_cache+citations+vector_rag",
    fetchedAt,
    syncedAtIst: newsCache?.syncedAtIst || null,
    overallBias: newsCache?.sentimentBias || newsCache?.overallBias || newsCache?.bias || null,
    newsScore: newsCache?.newsScore ?? null,
    totalScanned: Number(newsCache?.totalScanned || articles.length),
    hotCauses: safeHotCauses,
    aiSynthesis: safeAiSynth,
    articleCount: articles.length,
    articles,
    citations: (liveDocs?.citations || savedCitations),
    ragIngestedCount: liveDocs?.ingestedCount || 0,
  };
}

async function gatherRealToolEvidence(role, job, emit, signal) {
  const evidence = { ...(job.pausedCheckpoint?.evidence || {}) };
  const permissionDenials = [];
  const executionMode = job.payload?.executionMode === "deep" ? "deep" : "quick";

  const runTool = async (name, fn) => {
    if (signal?.aborted) throw signal.reason || new Error("Aborted");
    if (evidence[name] !== undefined) return; // resume cleanly from checkpoint without repeating tool!
    const perm = enforceRoleToolPermission(role.id, name, { persistAudit: false });
    if (!perm.allowed) {
      permissionDenials.push({ tool: name, reason: perm.reason });
      emit("PERMISSION_DENIED", `Blocked ${role.name} from '${name}': ${perm.reason}`, AGENT_STATES.BLOCKED);
      return;
    }
    emit("TOOL_STARTED", `Calling ${name}`);
    const data = await fn();
    evidence[name] = data;
    emit("TOOL_COMPLETED", `${name} returned real data`);
  };

  if (job.payload?.tradeEvent) {
    evidence.tradeEvent = job.payload.tradeEvent;
  }

  const rid = role.id;
  if (rid === "MARKET_ANALYST" || rid === "SMC_ANALYST") {
    await runTool("marketSnapshot", () => getMarketSnapshot());
    await runTool("scannerDiagnostics", () => getScannerDiagnostics());
    if (rid === "SMC_ANALYST") await runTool("orderFlowSnapshot", () => getOrderFlowSnapshot());
  } else if (rid === "MACRO_NEWS_ANALYST") {
    await runTool("marketSnapshot", () => getMarketSnapshot());
    await runTool("dataSourceHealth", () => getDataSourceHealth());
    await runTool("newsResearch", () => collectNewsResearchEvidence(executionMode));
  } else if (rid === "OPTIONS_FLOW_ANALYST") {
    await runTool("orderFlowSnapshot", () => getOrderFlowSnapshot());
    await runTool("marketSnapshot", () => getMarketSnapshot());
  } else if (rid === "STRATEGY_RESEARCHER" || rid === "STRATEGY_OPTIMIZER") {
    await runTool("strategyLeaderboard", () => getStrategyLeaderboard());
    await runTool("learningState", () => getLearningState());
  } else if (rid === "BACKTEST_ENGINEER" || rid === "INDEPENDENT_VALIDATOR") {
    await runTool("backtestEvidence", () => getBacktestEvidence({ limit: 8 }));
    await runTool("vaultCoverage", () => getVaultCoverage());
    if (rid === "INDEPENDENT_VALIDATOR") await runTool("tradeOutcomeMemory", () => getTradeOutcomeMemory({ limit: 10 }));
  } else if (rid === "ML_SCIENTIST") {
    await runTool("mlHealth", () => getMlServiceHealth());
    await runTool("mlReport", () => getLatestMlReport());
  } else if (rid === "RISK_OFFICER") {
    await runTool("learningState", () => getLearningState());
    await runTool("tradeOutcomeMemory", () => getTradeOutcomeMemory({ limit: 10 }));
    await runTool("marketSnapshot", () => getMarketSnapshot());
    const requireCandidateEvidence = Boolean(
      job.payload?.candidateConfig ||
      job.payload?.requireRiskApproval ||
      job.workflow === "STRATEGY_IMPROVEMENT"
    );
    await runTool("riskVeto", () =>
      evaluateRiskOfficerVeto({
        ...(job.payload || {}),
        marketSnapshot: evidence.marketSnapshot,
        learningState: evidence.learningState,
        tradeOutcomeMemory: evidence.tradeOutcomeMemory,
        requireCandidateEvidence,
      })
    );
  } else if (rid === "PAPER_TRADING_SUPERVISOR") {
    await runTool("championSummary", () => getChampionSummary());
    await runTool("tradeOutcomeMemory", () => getTradeOutcomeMemory({ limit: 12 }));
  } else if (rid === "DATA_ENGINEER") {
    await runTool("vaultCoverage", () => getVaultCoverage());
    await runTool("repoIndex", () => getWholeProjectIndexStats());
  } else if (rid === "SRE_MONITOR") {
    await runTool("dataSourceHealth", () => getDataSourceHealth());
  } else if (rid === "SECURITY_AUDITOR") {
    await runTool("securityScan", () => runQuickSecretPatternScan());
  } else if (rid === "GITOPS_RELEASE_ENGINEER") {
    await runTool("gitContext", () => getGitContext());
  } else if (role.specialty === "STUDIO_3D_ARTIST" || job.workflow === "STUDIO_UPGRADE") {
    await runTool("officeStudio", () => runOfficeStudioUpgradeCycle({ actorRoleId: role.id, note: job.payload?.studioNote || null, cycleTheme: job.payload?.cycleTheme !== false }));
  } else if (role.specialty === "SIGNAL_SCOUT" || role.specialty === "OPTIONS_QUANT") {
    await runTool("marketSnapshot", () => getMarketSnapshot());
    await runTool("orderFlowSnapshot", () => getOrderFlowSnapshot());
    await runTool("strategyIntelligence", () => selectBestStrategyForMarket({ symbol: "NIFTY", market: "NSE_BSE", timeframe: "5m", candles: [] }));
  } else if (role.specialty === "STRATEGY_BUILDER") {
    await runTool("strategyLeaderboard", () => getStrategyLeaderboard());
    await runTool("backtestEvidence", () => getBacktestEvidence({ limit: 6 }));
  } else if (role.specialty === "BACKEND_HELPER" || role.specialty === "QA_AUTOMATION") {
    await runTool("repoIndex", () => getWholeProjectIndexStats());
    await runTool("gitContext", () => getGitContext());
  } else if (["SOFTWARE_ARCHITECT", "BACKEND_DEVELOPER", "FRONTEND_DEVELOPER", "QA_SECURITY_REVIEWER"].includes(rid)) {
    await runTool("repoIndex", () => getWholeProjectIndexStats());
    await runTool("gitContext", () => getGitContext());
    if (rid === "QA_SECURITY_REVIEWER") await runTool("securityScan", () => runQuickSecretPatternScan());
  } else {
    await runTool("marketSnapshot", () => getMarketSnapshot());
    await runTool("strategyLeaderboard", () => getStrategyLeaderboard());
  }

  if (permissionDenials.length) {
    evidence.permissionDenials = permissionDenials;
  }
  return evidence;
}

/**
 * Bridge Workforce engineering/coding jobs directly into the real Engineering Command Center
 * (isolated Git worktree, multi-file edits, targeted verification, independent review & PR prep).
 */
async function maybeExecuteEngineeringBridge(role, job, emit) {
  const isEngineeringJob =
    job.workflow === "ENGINEERING_CODING" ||
    Boolean(job.payload?.engineeringInstruction) ||
    Boolean(job.payload?.engineeringTaskId);
  if (!isEngineeringJob) return null;

  const rid = role.id;

  // Shipper PR preparation stage (requires `prepare_pr` permission + verified review/tests)
  if (rid === "GITOPS_RELEASE_ENGINEER" && job.payload?.preparePr && job.payload?.engineeringTaskId) {
    const perm = enforceRoleToolPermission(rid, "prepare_pr", { persistAudit: true });
    if (!perm.allowed) return { handled: true, blocked: true, error: perm.reason };
    const prOut = prepareEngineeringTaskPr(job.payload.engineeringTaskId, {
      pushRemote: Boolean(job.payload?.pushRemote),
      operatorToken: job.payload?.operatorToken || null,
    });
    return {
      handled: true,
      blocked: !prOut.ok,
      engineeringTaskId: job.payload.engineeringTaskId,
      prInfo: prOut,
      summary: prOut.ok
        ? `${role.name}: prepared PR branch ${prOut.branchName} (${prOut.commitSha})`
        : `${role.name}: PR prep blocked — ${prOut.error}`,
      error: prOut.ok ? null : prOut.error,
    };
  }

  // Coding specialists execute real isolated-worktree engineering tasks
  if (["BACKEND_DEVELOPER", "FRONTEND_DEVELOPER", "BACKTEST_ENGINEER", "ML_SCIENTIST", "DATA_ENGINEER"].includes(rid)) {
    const perm = enforceRoleToolPermission(rid, "edit_worktree", { persistAudit: true });
    if (!perm.allowed) {
      return { handled: true, blocked: true, error: perm.reason };
    }
    const existingTaskId = job.pausedCheckpoint?.engineeringTaskId || job.payload?.engineeringTaskId || null;
    emit("TOOL_STARTED", `${role.name} launching real isolated worktree task${existingTaskId ? ` (${existingTaskId})` : ""}`);

    const engTask = existingTaskId && getEngineeringTask(existingTaskId)
      ? await executeEngineeringTask(existingTaskId, {
          explicitEdits: job.payload?.explicitEdits || null,
          offline: Boolean(job.payload?.offline),
          resume: true,
        })
      : await startNewEngineeringTask(job.payload?.engineeringInstruction || job.title, {
          runAsync: false,
          explicitEdits: job.payload?.explicitEdits || null,
          offline: Boolean(job.payload?.offline),
          assignedRoleId: rid,
          workforceJobId: job.jobId,
          conversationId: job.conversationId,
          executionMode: job.payload?.executionMode || "standard",
          autoApproveVerified: Boolean(job.payload?.autoApproveVerified ?? true),
        });

    if (!engTask) return { handled: true, blocked: true, error: "Engineering task failed to start" };

    if (engTask.status === "WAITING_AI_QUOTA" || engTask.status === "PAUSED") {
      return {
        handled: true,
        paused: true,
        quotaExhausted: engTask.status === "WAITING_AI_QUOTA",
        engineeringTaskId: engTask.taskId,
        remainingChecklist: getEngineeringRemainingChecklist(engTask),
        summary: `${role.name}: paused on ${engTask.taskId} (${engTask.stopReason || engTask.status}) — remaining work saved.`,
      };
    }

    const ok = ["AWAITING_APPROVAL", "COMPLETED"].includes(engTask.status);
    return {
      handled: true,
      ok,
      blocked: !ok,
      engineeringTaskId: engTask.taskId,
      branchName: engTask.branchName,
      worktreePath: engTask.worktreePath,
      filesChanged: engTask.filesChanged || [],
      diffHash: engTask.diffHash || null,
      reviewApproved: Boolean(engTask.reviewVerdict?.approvedByLead),
      summary: ok
        ? `${role.name}: ${engTask.taskId} (${engTask.status}) modified ${(engTask.filesChanged || []).length} file(s) on ${engTask.branchName}`
        : `${role.name}: ${engTask.taskId} ended ${engTask.status} — ${engTask.error || "check task timeline"}`,
      error: ok ? null : (engTask.error || `Engineering task ${engTask.status}`),
    };
  }

  return null;
}

function summarizeEvidenceDeterministic(role, evidence) {
  if (evidence.engineeringBridge?.summary) {
    return evidence.engineeringBridge.summary;
  }
  if (evidence.tradeEvent) {
    const t = evidence.tradeEvent;
    return `${role.name} reviewed losing trade ${t.tradeId || t.id} (${t.symbol}, Net ₹${t.netLotPnl ?? t.netPnl}, exit: ${t.status || t.exitReason || "SL"})`;
  }
  if (evidence.securityScan) {
    return `${role.name}: scanned ${evidence.securityScan.scannedFiles} files — ${evidence.securityScan.clean ? "0 secret hits" : `ALERT ${evidence.securityScan.secretHits.join(", ")}`}`;
  }
  if (evidence.riskVeto && evidence.learningState) {
    const veto = evidence.riskVeto;
    return veto.vetoed
      ? `${role.name} VETO: ${veto.reasons.join("; ")}`
      : `${role.name}: Risk gates verified OK`;
  }
  if (evidence.newsResearch) {
    return `${role.name}: reviewed ${evidence.newsResearch.articleCount} news article(s) & ${(evidence.newsResearch.citations || []).length} citation(s) (bias: ${evidence.newsResearch.overallBias || "NEUTRAL"})`;
  }
  if (evidence.mlReport) {
    const rep = evidence.mlReport;
    return `${role.name}: ML sidecar ${evidence.mlHealth?.online ? "ONLINE" : "OFFLINE"} · val AUC ${rep?.valAuc ?? "--"} (blind eval: ${rep?.blindHoldoutEvaluated ? "YES" : "NO"})`;
  }
  if (evidence.gitContext) {
    return `${role.name}: branch ${evidence.gitContext.branch}@${evidence.gitContext.head} (${evidence.gitContext.dirtyCodeCount} dirty code files)`;
  }
  if (evidence.strategyAutoTune) {
    const at = evidence.strategyAutoTune;
    return `${role.name}: Auto-tune ${at.strategyId} v${at.candidateVersion || "--"} -> ${at.approved ? "APPROVED" : "REJECTED"} (${at.reviewNote || at.reason || "checked"})`;
  }
  if (evidence.vaultCoverage) {
    return `${role.name}: Vault ${evidence.vaultCoverage.vaultProgressPct ?? "--"}% · ${evidence.backtestEvidence?.totalExperiments || 0} recent experiments`;
  }
  if (evidence.dataSourceHealth) {
    return `${role.name}: APIs checked (${evidence.dataSourceHealth.openIssueCount ?? 0} open issues)`;
  }
  if (evidence.marketSnapshot) {
    const m = evidence.marketSnapshot;
    return `${role.name}: VIX ${m?.macro?.indiaVix ?? "--"} · FII ${m?.macro?.fiiDiiBias || "--"}`;
  }
  return `${role.name}: Completed authorized tool inspection`;
}

export async function runOneWorkforceJob({ skipLlm = false, requireLlm = false, ignorePauseControls = false, onLossInvestigated = null, onRepeatedLossHypothesis = null } = {}) {
  const job = claimNextQueuedJob({ ignorePauseControls });
  if (!job) return { ran: false };

  const role = getRoleById(job.roleId);
  if (!role) {
    finishWorkforceJob(job.jobId, { ok: false, blocked: true, error: `Unknown role ${job.roleId}` });
    return { ran: true, jobId: job.jobId, ok: false, blocked: true };
  }

  const activeState = stateForRole(role.id);
  const deepWorkflows = new Set(["STRATEGY_IMPROVEMENT", "LOSS_INVESTIGATION", "ENGINEERING_PLAN", "MEETING_STRATEGY_REVIEW"]);
  const executionMode = job.payload?.executionMode === "quick"
    ? "quick"
    : (job.payload?.executionMode === "deep" || deepWorkflows.has(job.workflow) ? "deep" : "quick");
  const isEngWorkflow = String(job.workflow || "").startsWith("ENGINEERING_") || String(job.workflow || "").startsWith("STUDIO_");
  const maxJobMs = isEngWorkflow ? 180_000 : (executionMode === "deep" ? 90_000 : 48_000);
  const controller = new AbortController();
  let timedOut = false;
  const jobTimer = setTimeout(() => {
    timedOut = true;
    try { controller.abort(new Error(`Job exceeded ${Math.round(maxJobMs / 1000)}s deadline`)); } catch { controller.abort(); }
  }, maxJobMs);
  if (jobTimer.unref) jobTimer.unref();
  registerActiveJobController(job.jobId, role.id, role.department, controller);

  const emit = (event, message, status = activeState, meta = null) =>
    emitWorkforceEvent({ roleId: role.id, department: role.department, event, status, taskId: job.jobId, message, meta });

  updateAgentState(role.id, { status: activeState, currentTaskId: job.jobId, lastAction: job.title });
  emit("JOB_STARTED", `${role.name} (${role.title}) started: ${job.title}`);

  try {
    const upstream = getDependencyOutputs(job.dependsOn);
    const memories = retrieveWorkforceMemories({ roleId: role.id, query: `${job.workflow} ${job.title}`, limit: executionMode === "deep" ? 6 : 4 });
    const convHistory = listAgentMessages({ conversationId: job.conversationId, limit: executionMode === "deep" ? 12 : 8 });
    const ragRes = hybridRagSearch(`${role.department} ${job.workflow} ${job.title}`, {
      topK: executionMode === "deep" ? 6 : 4,
      autoSyncCode: false,
    });
    const ragHits = (ragRes?.hits || []).map((h) => ({
      ns: h.namespace,
      kind: h.kind,
      source: h.sourcePath,
      verified: Boolean(h.verified),
      score: h.score,
      excerpt: sanitizeUntrustedContent(String(h.snippet || ""), `rag:${h.namespace || "unknown"}`).slice(0, 260),
    }));
    emit("CONTEXT_RETRIEVED", `Loaded ${memories.length} mem, ${ragHits.length} RAG hit(s), ${Object.keys(upstream).length} dep(s), ${convHistory.length} msg(s)`);

    const evidence = await gatherRealToolEvidence(role, job, emit, controller.signal);

    // Closed-loop auto-tuning: repeated loss hypotheses trigger bounded walk-forward optimization
    if (
      job.workflow === "STRATEGY_DISCOVERY" &&
      job.payload?.trigger === "REPEATED_LOSS" &&
      typeof onRepeatedLossHypothesis === "function" &&
      job.payload?.strategyId
    ) {
      try {
        const autoTune = onRepeatedLossHypothesis({
          strategyId: job.payload.strategyId,
          symbol: job.payload.symbol || "NIFTY",
          investigationId: job.payload.investigationId,
          rootCauseCategory: job.payload.rootCauseCategory,
        });
        if (autoTune) {
          evidence.strategyAutoTune = autoTune;
          emit(
            "STRATEGY_AUTOTUNE",
            `${autoTune.strategyId || job.payload.strategyId}: ${autoTune.approved ? "APPROVED" : "REJECTED"} (${autoTune.reviewNote || autoTune.error || "checked"})`
          );
        }
      } catch { /* non-blocking */ }
    }

    const matchedSkills = matchSkillsForTask({ query: job.title, roleId: role.id, workflow: job.workflow, topK: 2 });
    const gsdContext = getGsdCompactContext(520);
    if (matchedSkills.length) evidence.matchedSkills = matchedSkills.map((s) => s.name);

    saveJobCheckpoint(job.jobId, { stage: "EVIDENCE_COLLECTED", evidence, remainingWork: job.title });

    // Check pause boundary before invoking engineering bridge or LLM
    if (!ignorePauseControls) {
      const pCheck = isExecutionPausedFor(role.id, role.department);
      if (pCheck.paused) {
        pauseWorkforceJob(job.jobId, { stage: "EVIDENCE_COLLECTED", evidence, remainingWork: job.title });
        updateAgentState(role.id, { status: AGENT_STATES.PAUSED, currentTaskId: job.jobId, lastAction: `Checkpoint saved (${pCheck.reason})` });
        emit("JOB_PAUSED", `Saved checkpoint before LLM/coding step: ${pCheck.reason}`, AGENT_STATES.PAUSED);
        return { ran: true, jobId: job.jobId, paused: true, reason: pCheck.reason };
      }
    }

    // Bridge authorized engineering coding / PR tasks directly to the real Engineering Command Center
    const bridgeOut = await maybeExecuteEngineeringBridge(role, job, emit);
    if (bridgeOut?.handled) {
      evidence.engineeringBridge = bridgeOut;
      if (bridgeOut.paused) {
        pauseWorkforceJob(job.jobId, {
          stage: "WAITING_AI_QUOTA",
          stopReason: bridgeOut.quotaExhausted ? "AI_CREDIT_EXHAUSTED" : "TASK_PAUSED",
          engineeringTaskId: bridgeOut.engineeringTaskId,
          remainingChecklist: bridgeOut.remainingChecklist,
          evidence,
        });
        emit("JOB_WAITING_AI_QUOTA", bridgeOut.summary, AGENT_STATES.PAUSED, { engineeringTaskId: bridgeOut.engineeringTaskId });
        return { ran: true, jobId: job.jobId, paused: true, quotaExhausted: Boolean(bridgeOut.quotaExhausted), engineeringTaskId: bridgeOut.engineeringTaskId };
      }
      if (bridgeOut.blocked) {
        const err = bridgeOut.error || "Engineering bridge blocked";
        finishWorkforceJob(job.jobId, { ok: false, blocked: true, output: { evidence, engineeringBridge: bridgeOut }, error: err });
        updateAgentState(role.id, { status: AGENT_STATES.BLOCKED, currentTaskId: null, lastAction: err, incFailed: true });
        emit("JOB_BLOCKED", err, AGENT_STATES.BLOCKED);
        return { ran: true, jobId: job.jobId, blocked: true, error: err };
      }
    }

    // Deterministic hard veto checks run regardless of LLM availability — FAIL CLOSED!
    const securityBlocked = Boolean(evidence.securityScan && !evidence.securityScan.clean);
    const isCandidateRiskCheck = Boolean(
      job.payload?.candidateConfig ||
      job.payload?.requireRiskApproval ||
      job.workflow === "STRATEGY_IMPROVEMENT"
    );
    const liveRiskBreach = Boolean(
      role.id === "RISK_OFFICER" &&
      evidence.riskVeto?.vetoed &&
      evidence.riskVeto.reasons.some((r) => /VIX|Consecutive loss/i.test(r))
    );
    const riskVetoed = Boolean(
      role.id === "RISK_OFFICER" &&
      evidence.riskVeto?.vetoed &&
      (isCandidateRiskCheck || liveRiskBreach)
    );
    if (securityBlocked || riskVetoed) {
      const reason = securityBlocked
        ? `Secret leak detected: ${evidence.securityScan.secretHits.join(", ")}`
        : `RISK VETO (fail-closed): ${evidence.riskVeto.reasons.join("; ")}`;
      finishWorkforceJob(job.jobId, { ok: false, blocked: true, output: { evidence }, error: reason });
      updateAgentState(role.id, { status: AGENT_STATES.BLOCKED, currentTaskId: null, lastAction: reason, lastFinding: reason, incFailed: true });
      saveWorkforceMemory({ scope: "COMPANY", roleId: role.id, category: securityBlocked ? "SECURITY_ALERT" : "RISK_VETO", evidenceId: job.jobId, content: reason });
      sendAgentMessage({
        senderRoleId: role.id,
        recipientRoleId: "CHIEF_ORCHESTRATOR",
        taskId: job.jobId,
        conversationId: job.conversationId,
        messageType: MESSAGE_TYPES.DISAGREEMENT,
        content: reason,
        evidenceRefs: Object.keys(evidence),
        providerUsed: "deterministic-gate",
      });
      emit("RISK_VETO", reason, AGENT_STATES.BLOCKED);
      return { ran: true, jobId: job.jobId, blocked: true, summary: reason };
    }

    let finalSummary = summarizeEvidenceDeterministic(role, evidence);
    let aiFinding = null;
    let providerUsed = bridgeOut?.handled ? "engineering-command-center" : "tools-only";
    const allowedPeerIds = getAllActiveRoles().map((r) => r.id).filter((id) => id !== role.id);

    if (!skipLlm && !bridgeOut?.handled) {
      const budget = checkAndConsumeRoleBudget(role.id, { calls: 1 });
      if (!budget.allowed) {
        if (requireLlm || executionMode === "deep") {
          pauseWorkforceJob(job.jobId, {
            stage: "WAITING_AI_QUOTA",
            stopReason: "ROLE_BUDGET_EXHAUSTED",
            evidence,
            remainingWork: job.title,
          });
          emit("JOB_WAITING_AI_QUOTA", `${budget.reason} — checkpoint saved`, AGENT_STATES.PAUSED);
          return { ran: true, jobId: job.jobId, paused: true, quotaExhausted: true, summary: budget.reason };
        }
        finalSummary = `${finalSummary} [budget cap reached: ${budget.usedCalls}/${budget.limit}]`;
      } else if (isLlmInCooldown()) {
        if (requireLlm || executionMode === "deep") {
          pauseWorkforceJob(job.jobId, {
            stage: "WAITING_AI_QUOTA",
            stopReason: "AI_CREDIT_EXHAUSTED",
            evidence,
            remainingWork: job.title,
          });
          emit("JOB_WAITING_AI_QUOTA", "AI credits/quota cooling — checkpoint saved, remaining work remembered", AGENT_STATES.PAUSED);
          return { ran: true, jobId: job.jobId, paused: true, quotaExhausted: true, summary: "Paused on AI credit/quota limit" };
        }
        finalSummary = `${finalSummary} (LLM cooldown — real tool evidence saved)`;
      } else {
        emit("MODEL_REQUEST_STARTED", `${role.name} querying free-first AI router (${executionMode})...`);
        const evidenceLimit = executionMode === "deep" ? 7500 : 2800;
        const maxTokens = executionMode === "deep" ? 900 : 360;
        const compactEvidence = JSON.stringify(evidence).slice(0, evidenceLimit);
        const compactUpstream = JSON.stringify(upstream).slice(0, executionMode === "deep" ? 2800 : 1200);
        const compactMem = memories.map((m) => `[${m.category}] ${m.content}`).join(" | ").slice(0, executionMode === "deep" ? 1600 : 700);
        const compactConv = convHistory.map((m) => `${m.senderRoleId}->${m.recipientRoleId}[${m.messageType}]: ${m.content.slice(0, 180)}`).join(" | ").slice(0, 1000);
        const llm = await chatJsonWithFreeLLM({
          purpose: `workforce-${role.id.toLowerCase()}`,
          tier: executionMode === "deep" ? "deep" : "fast",
          maxTokens,
          temperature: 0.25,
          priority: Math.max(1, Math.min(9, job.priority || 5)),
          signal: controller.signal,
          timeoutMs: executionMode === "deep" ? 42_000 : 24_000,
          systemPrompt: [
            CORE_MISSION_DIRECTIVE,
            role.systemPrompt,
            `Personality: ${role.personality}`,
            `Other colleagues you may message: ${allowedPeerIds.slice(0, 12).join(", ")}.`,
            'Return ONLY JSON: { "summary": "concise factual summary citing ONLY real facts in evidence", "finding": "key insight, risk or cited source", "verifiedInsight": "optional durable strategy/code/risk insight backed by evidenceRefs", "codeOrStrategyCheck": "optional concrete check to verify next", "rootCauseCategory": "optional category if trade loss", "nextAction": "single concrete next step", "messageToPeer": { "recipientRoleId": "optional ROLE_ID", "messageType": "QUESTION|FINDING|DISAGREEMENT|REVIEW|TASK_HANDOFF", "content": "short evidence-backed note" }, "hireSpecialist": { "specialty": "optional STUDIO_3D_ARTIST|SIGNAL_SCOUT|OPTIONS_QUANT|STRATEGY_BUILDER|QA_AUTOMATION|BACKEND_HELPER", "reason": "why needed", "initialTask": "short job title" } }',
          ].join("\n"),
          userPrompt: JSON.stringify({
            jobTitle: job.title,
            workflow: job.workflow,
            executionMode,
            recentConversation: compactConv,
            upstreamOutputs: compactUpstream,
            relevantMemories: compactMem,
            ragContext: ragHits,
            activeSkills: matchedSkills.map((s) => ({ name: s.name, source: s.source, guide: s.promptExcerpt })),
            gsdContext,
            realToolEvidence: compactEvidence,
          }),
        }).catch((err) => {
          if (controller.signal.aborted) return { ok: false, aborted: true, error: err?.message || "Aborted" };
          return null;
        });

        if (controller.signal.aborted) {
          if (timedOut && !requireLlm) {
            finalSummary = `${finalSummary} (LLM timed out — real tool evidence logged)`;
          } else if (timedOut) {
            const errMsg = `LLM step timed out after ${Math.round(maxJobMs / 1000)}s`;
            finishWorkforceJob(job.jobId, { ok: false, error: errMsg });
            updateAgentState(role.id, { status: AGENT_STATES.BLOCKED, currentTaskId: null, lastAction: errMsg, incFailed: true });
            emit("JOB_BLOCKED", errMsg, AGENT_STATES.BLOCKED);
            return { ran: true, jobId: job.jobId, ok: false, timedOut: true, summary: errMsg };
          } else {
            pauseWorkforceJob(job.jobId, { stage: "INTERRUPTED_AT_LLM", evidence, remainingWork: job.title });
            updateAgentState(role.id, { status: AGENT_STATES.PAUSED, currentTaskId: job.jobId, lastAction: "Interrupted cleanly at checkpoint" });
            return { ran: true, jobId: job.jobId, paused: true, aborted: true };
          }
        } else if (llm?.ok && llm.data?.summary) {
          aiFinding = llm.data;
          providerUsed = `${llm.provider}/${llm.model}`;
          finalSummary = `${role.name}: ${String(llm.data.summary).slice(0, executionMode === "deep" ? 560 : 280)}`;
          emit("RESEARCH_FINDING_CREATED", finalSummary, activeState, { provider: providerUsed });
        } else if (classifyAiFailure(llm) === "QUOTA_EXHAUSTED" && (requireLlm || executionMode === "deep")) {
          pauseWorkforceJob(job.jobId, {
            stage: "WAITING_AI_QUOTA",
            stopReason: "AI_CREDIT_EXHAUSTED",
            evidence,
            remainingWork: job.title,
          });
          emit("JOB_WAITING_AI_QUOTA", "AI credits/quota exhausted mid-job — checkpoint saved for continuation", AGENT_STATES.PAUSED);
          return { ran: true, jobId: job.jobId, paused: true, quotaExhausted: true, summary: llm?.error || "AI quota exhausted" };
        } else if (requireLlm) {
          const errMsg = llm?.error || "No AI provider available — refused to fabricate output";
          finishWorkforceJob(job.jobId, { ok: false, blocked: true, error: errMsg });
          updateAgentState(role.id, { status: AGENT_STATES.BLOCKED, currentTaskId: null, lastAction: errMsg, incFailed: true });
          emit("JOB_BLOCKED", errMsg, AGENT_STATES.BLOCKED);
          return { ran: true, jobId: job.jobId, blocked: true, summary: errMsg };
        } else {
          finalSummary = `${finalSummary} (LLM offline/busy — real tool evidence logged)`;
        }
      }
    }

    const isQuestionReply = job.workflow === "AGENT_QUESTION" && job.payload?.parentMessageId;
    const primaryRecipient = isQuestionReply
      ? job.assignedByRoleId
      : (job.roleId === "CHIEF_ORCHESTRATOR" ? "BROADCAST" : (job.assignedByRoleId || "CHIEF_ORCHESTRATOR"));
    const primaryMsgType = isQuestionReply
      ? MESSAGE_TYPES.RESPONSE
      : (bridgeOut?.handled ? MESSAGE_TYPES.APPROVAL_REQUEST : (role.id === "QA_SECURITY_REVIEWER" || role.id === "INDEPENDENT_VALIDATOR" ? MESSAGE_TYPES.REVIEW : MESSAGE_TYPES.FINDING));

    sendAgentMessage({
      senderRoleId: role.id,
      recipientRoleId: primaryRecipient,
      taskId: bridgeOut?.engineeringTaskId || job.jobId,
      conversationId: job.conversationId,
      messageType: primaryMsgType,
      content: aiFinding?.finding || finalSummary,
      evidenceRefs: Object.keys(evidence).map((k) => `${job.jobId}:${k}`),
      parentMessageId: job.payload?.parentMessageId || null,
      providerUsed,
    });

    const peerMsg = aiFinding?.messageToPeer;
    if (
      peerMsg?.recipientRoleId &&
      allowedPeerIds.includes(peerMsg.recipientRoleId) &&
      peerMsg.content &&
      job.payload?.allowFollowup !== false &&
      Number(job.payload?.depth || 0) < 2
    ) {
      const safePeerContent = sanitizeUntrustedContent(String(peerMsg.content), "peer-message").slice(0, 420);
      const scopeOk = enforceMissionScope(safePeerContent, { context: "peer_followup", actorRoleId: role.id, persistAudit: true });
      if (scopeOk.allowed && safePeerContent) {
        const mType = MESSAGE_TYPES[String(peerMsg.messageType || "QUESTION").toUpperCase()] || MESSAGE_TYPES.QUESTION;
        const sent = sendAgentMessage({
          senderRoleId: role.id,
          recipientRoleId: peerMsg.recipientRoleId,
          taskId: job.jobId,
          conversationId: job.conversationId,
          messageType: mType,
          content: safePeerContent,
          evidenceRefs: Object.keys(evidence).map((k) => `${job.jobId}:${k}`),
          providerUsed,
        });
        if (sent.ok && (mType === MESSAGE_TYPES.QUESTION || mType === MESSAGE_TYPES.TASK_HANDOFF)) {
          enqueueWorkforceJob({
            workflow: "AGENT_QUESTION",
            roleId: peerMsg.recipientRoleId,
            title: `${role.name} asked: ${safePeerContent.slice(0, 72)}`,
            payload: {
              parentMessageId: sent.message.messageId,
              depth: Number(job.payload?.depth || 0) + 1,
              allowFollowup: false,
              tradeEvent: job.payload?.tradeEvent || null,
            },
            priority: Math.min(8, (job.priority || 5) + 1),
            conversationId: job.conversationId,
            assignedByRoleId: role.id,
          });
        }
      }
    }

    saveWorkforceMemory({
      scope: "ROLE",
      roleId: role.id,
      category: job.workflow,
      evidenceId: job.jobId,
      content: `${job.title} -> ${finalSummary}`,
      tags: [job.workflow, role.department],
    });
    if (aiFinding?.finding || bridgeOut?.handled || role.id === "CHIEF_ORCHESTRATOR") {
      saveWorkforceMemory({
        scope: "COMPANY",
        roleId: role.id,
        category: bridgeOut?.handled ? "ENGINEERING_CHANGE" : "FINDING",
        evidenceId: bridgeOut?.engineeringTaskId || job.jobId,
        content: `${role.name} (${role.title}): ${aiFinding?.finding || finalSummary}`,
        tags: [job.workflow],
      });
    }
    if (aiFinding?.verifiedInsight && String(aiFinding.verifiedInsight).trim().length >= 30) {
      try {
        upsertKnowledgeDocument({
          id: `finding_${job.jobId}`,
          namespace: "agent_findings",
          sourcePath: `workforce/${role.id}/${job.workflow}`,
          kind: "AGENT_FINDING",
          text: `${role.name} (${job.workflow}): ${String(aiFinding.verifiedInsight).trim()}${aiFinding.codeOrStrategyCheck ? ` | Next check: ${String(aiFinding.codeOrStrategyCheck).trim()}` : ""}`,
          meta: { roleId: role.id, jobId: job.jobId, providerUsed, evidenceKeys: Object.keys(evidence) },
          verified: false,
          qualityScore: 0.62,
        });
      } catch { /* non-blocking */ }
    }

    const hireReq = aiFinding?.hireSpecialist;
    if (hireReq?.specialty && role.permissions?.includes("hire_agent")) {
      const safeReason = sanitizeUntrustedContent(String(hireReq.reason || ""), "hire-reason").slice(0, 220);
      const safeInitTask = sanitizeUntrustedContent(String(hireReq.initialTask || ""), "hire-task").slice(0, 100);
      const hireScope = enforceMissionScope(`${hireReq.specialty} ${safeReason} ${safeInitTask}`, {
        context: "hire_specialist",
        actorRoleId: role.id,
        persistAudit: true,
      });
      if (hireScope.allowed) {
        const hired = hireDynamicAgent({
          specialty: hireReq.specialty,
          objective: safeReason || null,
          hiredByRoleId: role.id,
        });
        if (hired.ok) {
          sendAgentMessage({
            senderRoleId: role.id,
            recipientRoleId: hired.agent.id,
            conversationId: job.conversationId,
            messageType: MESSAGE_TYPES.TASK_HANDOFF,
            content: `Welcome ${hired.agent.name} (${hired.agent.title})! ${safeReason || "Helping clear active team workload."}`,
            providerUsed,
          });
          emitWorkforceEvent({
            roleId: role.id,
            department: role.department,
            event: "AGENT_HIRED",
            status: AGENT_STATES.ANALYZING,
            message: `${role.name} hired ${hired.agent.name} (${hired.agent.title})`,
            meta: { agent: hired.agent },
          });
          enqueueWorkforceJob({
            workflow: hired.agent.specialty === "STUDIO_3D_ARTIST" ? "STUDIO_UPGRADE" : "SPECIALIST_TASK",
            roleId: hired.agent.id,
            title: safeInitTask || `First check for ${hired.agent.title}`,
            payload: { allowFollowup: false },
            priority: 4,
            conversationId: job.conversationId,
            assignedByRoleId: role.id,
          });
        }
      }
    }

    const output = {
      summary: finalSummary,
      aiFinding,
      engineeringBridge: bridgeOut || null,
      rootCauseCategory: aiFinding?.rootCauseCategory || null,
      providerUsed,
      evidenceKeys: Object.keys(evidence),
      completedAt: new Date().toISOString(),
    };
    finishWorkforceJob(job.jobId, { ok: true, resultSummary: finalSummary, output, providerUsed });

    if (job.workflow === "LOSS_INVESTIGATION" && role.id === "CHIEF_ORCHESTRATOR" && job.payload?.investigationId && typeof onLossInvestigated === "function") {
      try {
        onLossInvestigated(job.payload.investigationId, output, upstream);
      } catch { /* non-blocking */ }
    }

    updateAgentState(role.id, {
      status: AGENT_STATES.COMPLETED,
      currentTaskId: null,
      lastAction: finalSummary,
      lastFinding: aiFinding?.finding || finalSummary,
      lastModel: providerUsed,
      incCompleted: true,
    });
    emit(role.id === "QA_SECURITY_REVIEWER" ? "REVIEW_COMPLETED" : "JOB_COMPLETED", finalSummary, AGENT_STATES.COMPLETED, { provider: providerUsed, engineeringTaskId: bridgeOut?.engineeringTaskId || null });
    return { ran: true, jobId: job.jobId, ok: true, blocked: false, providerUsed, summary: finalSummary, engineeringBridge: bridgeOut || null };
  } catch (err) {
    if (controller.signal.aborted && !timedOut) {
      pauseWorkforceJob(job.jobId, { stage: "ABORTED_IN_EXECUTION", remainingWork: job.title });
      updateAgentState(role.id, { status: AGENT_STATES.PAUSED, currentTaskId: job.jobId, lastAction: "Paused safely at checkpoint" });
      return { ran: true, jobId: job.jobId, paused: true, aborted: true };
    }
    const msg = timedOut ? `Job exceeded ${Math.round(maxJobMs / 1000)}s deadline` : (err?.message || "Job execution error");
    finishWorkforceJob(job.jobId, { ok: false, error: msg });
    updateAgentState(role.id, { status: AGENT_STATES.BLOCKED, currentTaskId: null, lastAction: msg, incFailed: true });
    emit("JOB_BLOCKED", msg, AGENT_STATES.BLOCKED);
    return { ran: true, jobId: job.jobId, ok: false, error: msg };
  } finally {
    clearTimeout(jobTimer);
    unregisterActiveJobController(job.jobId);
  }
}
