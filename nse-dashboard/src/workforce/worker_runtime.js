/**
 * Real AI-Driven Specialist Worker Runtime with Agent-to-Agent Messaging,
 * Checkpointed Pause/Resume & AbortController Cancellation
 * (src/workforce/worker_runtime.js)
 */

import fs from "fs";
import path from "path";
import { chatJsonWithFreeLLM, isLlmInCooldown } from "../ai_router.js";
import { getChampionSummary } from "../agent_platform/data_store/champion_manager.js";
import { getGitContext } from "../agent_platform/repository/git_manager.js";
import { DASHBOARD_ROOT, getWholeProjectIndexStats } from "../agent_platform/repository/project_indexer.js";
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
import { AGENT_STATES, getRoleById, updateAgentState, WORKFORCE_ROLES } from "./agent_registry.js";
import { checkAndConsumeRoleBudget } from "./budget_manager.js";
import { emitWorkforceEvent } from "./event_bus.js";
import { retrieveWorkforceMemories, saveWorkforceMemory } from "./memory_store.js";
import { listAgentMessages, MESSAGE_TYPES, sendAgentMessage } from "./message_bus.js";
import { evaluateRiskOfficerVeto } from "./permissions.js";
import { claimNextQueuedJob, enqueueWorkforceJob, finishWorkforceJob, getDependencyOutputs, saveJobCheckpoint } from "./task_dispatcher.js";
import { isExecutionPausedFor, registerActiveJobController, unregisterActiveJobController } from "./workforce_controls.js";

function stateForRole(roleId) {
  if (roleId === "BACKEND_DEVELOPER" || roleId === "FRONTEND_DEVELOPER") return AGENT_STATES.CODING;
  if (roleId === "BACKTEST_ENGINEER" || roleId === "ML_SCIENTIST" || roleId === "STRATEGY_OPTIMIZER") return AGENT_STATES.BACKTESTING;
  if (roleId === "STRATEGY_RESEARCHER" || roleId === "MACRO_NEWS_ANALYST" || roleId === "SMC_ANALYST") return AGENT_STATES.RESEARCHING;
  if (["QA_SECURITY_REVIEWER", "RISK_OFFICER", "INDEPENDENT_VALIDATOR", "SECURITY_AUDITOR", "PAPER_TRADING_SUPERVISOR", "GITOPS_RELEASE_ENGINEER"].includes(roleId)) {
    return AGENT_STATES.REVIEWING;
  }
  return AGENT_STATES.ANALYZING;
}

function runQuickSecretPatternScan() {
  const re = /\b(gsk_|sk-or-v1-|cfut_|AIza)[A-Za-z0-9_-]{12,}/;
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

async function gatherRealToolEvidence(role, job, emit, signal) {
  const evidence = { ...(job.pausedCheckpoint?.evidence || {}) };
  const runTool = async (name, fn) => {
    if (signal?.aborted) throw signal.reason || new Error("Aborted");
    if (evidence[name] !== undefined) return; // resume cleanly from checkpoint without repeating tool!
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
    await runTool("riskVeto", () => evaluateRiskOfficerVeto(job.payload || {}));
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
  } else if (["SOFTWARE_ARCHITECT", "BACKEND_DEVELOPER", "FRONTEND_DEVELOPER", "QA_SECURITY_REVIEWER"].includes(rid)) {
    await runTool("repoIndex", () => getWholeProjectIndexStats());
    await runTool("gitContext", () => getGitContext());
    if (rid === "QA_SECURITY_REVIEWER") await runTool("securityScan", () => runQuickSecretPatternScan());
  } else {
    await runTool("marketSnapshot", () => getMarketSnapshot());
    await runTool("strategyLeaderboard", () => getStrategyLeaderboard());
  }
  return evidence;
}

function summarizeEvidenceDeterministic(role, evidence) {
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
  if (evidence.mlReport) {
    const rep = evidence.mlReport;
    return `${role.name}: ML sidecar ${evidence.mlHealth?.online ? "ONLINE" : "OFFLINE"} · AUC ${rep?.valAuc ?? "--"} (blind excluded: ${Boolean(rep?.blindHoldoutExcluded)})`;
  }
  if (evidence.gitContext) {
    return `${role.name}: branch ${evidence.gitContext.branch}@${evidence.gitContext.head} (${evidence.gitContext.dirtyCodeCount} dirty code files)`;
  }
  if (evidence.vaultCoverage) {
    return `${role.name}: Vault ${evidence.vaultCoverage.vaultProgressPct ?? "--"}% · ${evidence.backtestEvidence?.experiments?.length || 0} recent experiments`;
  }
  if (evidence.dataSourceHealth) {
    return `${role.name}: APIs checked (${evidence.dataSourceHealth.healthyCount ?? "--"} healthy / ${evidence.dataSourceHealth.issueCount ?? 0} issues)`;
  }
  if (evidence.marketSnapshot) {
    const m = evidence.marketSnapshot;
    return `${role.name}: ${m?.available ? `VIX ${m.macro?.indiaVix ?? "--"} · FII ${m.macro?.fiiDiiBias || "--"}` : "Market feed idle/awaiting live quotes"}`;
  }
  return `${role.name}: Completed authorized tool inspection`;
}

export async function runOneWorkforceJob({ skipLlm = false, requireLlm = false, ignorePauseControls = false, onLossInvestigated = null } = {}) {
  const job = claimNextQueuedJob({ ignorePauseControls });
  if (!job) return { ran: false };

  const role = getRoleById(job.roleId);
  if (!role) {
    finishWorkforceJob(job.jobId, { ok: false, blocked: true, error: `Unknown role ${job.roleId}` });
    return { ran: true, jobId: job.jobId, ok: false, blocked: true };
  }

  const activeState = stateForRole(role.id);
  const controller = new AbortController();
  registerActiveJobController(job.jobId, role.id, role.department, controller);

  const emit = (event, message, status = activeState, meta = null) =>
    emitWorkforceEvent({ roleId: role.id, department: role.department, event, status, taskId: job.jobId, message, meta });

  updateAgentState(role.id, { status: activeState, currentTaskId: job.jobId, lastAction: job.title });
  emit("JOB_STARTED", `${role.name} (${role.title}) started: ${job.title}`);

  try {
    const upstream = getDependencyOutputs(job.dependsOn);
    const memories = retrieveWorkforceMemories({ roleId: role.id, query: `${job.workflow} ${job.title}`, limit: 4 });
    const convHistory = listAgentMessages({ conversationId: job.conversationId, limit: 8 });
    emit("CONTEXT_RETRIEVED", `Loaded ${memories.length} mem, ${Object.keys(upstream).length} dep(s), ${convHistory.length} msg(s)`);

    const evidence = await gatherRealToolEvidence(role, job, emit, controller.signal);
    saveJobCheckpoint(job.jobId, { stage: "EVIDENCE_COLLECTED", evidence });

    // Check pause boundary before invoking LLM
    if (!ignorePauseControls) {
      const pCheck = isExecutionPausedFor(role.id, role.department);
      if (pCheck.paused) {
        updateAgentState(role.id, { status: AGENT_STATES.PAUSED, currentTaskId: job.jobId, lastAction: `Checkpoint saved (${pCheck.reason})` });
        emit("JOB_PAUSED", `Saved checkpoint before LLM call: ${pCheck.reason}`, AGENT_STATES.PAUSED);
        return { ran: true, jobId: job.jobId, paused: true, reason: pCheck.reason };
      }
    }

    // Deterministic hard veto checks run regardless of LLM availability!
    const securityBlocked = Boolean(evidence.securityScan && !evidence.securityScan.clean);
    const riskVetoed = Boolean(role.id === "RISK_OFFICER" && job.payload?.candidateConfig && evidence.riskVeto?.vetoed);
    if (securityBlocked || riskVetoed) {
      const reason = securityBlocked
        ? `Secret leak detected: ${evidence.securityScan.secretHits.join(", ")}`
        : `RISK VETO: ${evidence.riskVeto.reasons.join("; ")}`;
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
    let providerUsed = "tools-only";
    const allowedPeerIds = WORKFORCE_ROLES.map((r) => r.id).filter((id) => id !== role.id);

    if (!skipLlm) {
      const budget = checkAndConsumeRoleBudget(role.id, { calls: 1 });
      if (!budget.allowed) {
        if (requireLlm) {
          finishWorkforceJob(job.jobId, { ok: false, blocked: true, error: budget.reason });
          updateAgentState(role.id, { status: AGENT_STATES.BLOCKED, currentTaskId: null, lastAction: budget.reason, incFailed: true });
          emit("JOB_BLOCKED", budget.reason, AGENT_STATES.BLOCKED);
          return { ran: true, jobId: job.jobId, blocked: true, summary: budget.reason };
        }
        finalSummary = `${finalSummary} [budget cap reached: ${budget.usedCalls}/${budget.limit}]`;
      } else if (!isLlmInCooldown()) {
        emit("MODEL_REQUEST_STARTED", `${role.name} querying free-first AI router...`);
        const compactEvidence = JSON.stringify(evidence).slice(0, 2600);
        const compactUpstream = JSON.stringify(upstream).slice(0, 1200);
        const compactMem = memories.map((m) => `[${m.category}] ${m.content}`).join(" | ").slice(0, 700);
        const compactConv = convHistory.map((m) => `${m.senderRoleId}->${m.recipientRoleId}[${m.messageType}]: ${m.content.slice(0, 140)}`).join(" | ").slice(0, 700);
        const llm = await chatJsonWithFreeLLM({
          purpose: `workforce-${role.id.toLowerCase()}`,
          tier: "fast",
          maxTokens: 320,
          temperature: 0.25,
          priority: Math.max(1, Math.min(9, job.priority || 5)),
          signal: controller.signal,
          systemPrompt: [
            role.systemPrompt,
            `Personality: ${role.personality}`,
            `Other colleagues you may message: ${allowedPeerIds.slice(0, 12).join(", ")}.`,
            'Return ONLY JSON: { "summary": "1-2 concise sentences citing ONLY real facts in evidence", "finding": "key insight or risk", "rootCauseCategory": "optional category if trade loss", "nextAction": "single concrete next step", "messageToPeer": { "recipientRoleId": "optional ROLE_ID", "messageType": "QUESTION|FINDING|DISAGREEMENT|REVIEW|TASK_HANDOFF", "content": "short evidence-backed note" } }',
          ].join("\n"),
          userPrompt: JSON.stringify({
            jobTitle: job.title,
            workflow: job.workflow,
            recentConversation: compactConv,
            upstreamOutputs: compactUpstream,
            relevantMemories: compactMem,
            realToolEvidence: compactEvidence,
          }),
        }).catch((err) => {
          if (controller.signal.aborted) return { ok: false, aborted: true, error: err?.message || "Aborted" };
          return null;
        });

        if (controller.signal.aborted) {
          updateAgentState(role.id, { status: AGENT_STATES.PAUSED, currentTaskId: job.jobId, lastAction: "Interrupted cleanly at checkpoint" });
          return { ran: true, jobId: job.jobId, paused: true, aborted: true };
        }

        if (llm?.ok && llm.data?.summary) {
          aiFinding = llm.data;
          providerUsed = `${llm.provider}/${llm.model}`;
          finalSummary = `${role.name}: ${String(llm.data.summary).slice(0, 260)}`;
          emit("RESEARCH_FINDING_CREATED", finalSummary, activeState, { provider: providerUsed });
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

    // Real agent-to-agent message emission (RESPONSE to parent question OR FINDING to assignor/Astra)
    const isQuestionReply = job.workflow === "AGENT_QUESTION" && job.payload?.parentMessageId;
    const primaryRecipient = isQuestionReply
      ? job.assignedByRoleId
      : (job.roleId === "CHIEF_ORCHESTRATOR" ? "BROADCAST" : (job.assignedByRoleId || "CHIEF_ORCHESTRATOR"));
    const primaryMsgType = isQuestionReply
      ? MESSAGE_TYPES.RESPONSE
      : (role.id === "QA_SECURITY_REVIEWER" || role.id === "INDEPENDENT_VALIDATOR" ? MESSAGE_TYPES.REVIEW : MESSAGE_TYPES.FINDING);

    sendAgentMessage({
      senderRoleId: role.id,
      recipientRoleId: primaryRecipient,
      taskId: job.jobId,
      conversationId: job.conversationId,
      messageType: primaryMsgType,
      content: aiFinding?.finding || finalSummary,
      evidenceRefs: Object.keys(evidence).map((k) => `${job.jobId}:${k}`),
      parentMessageId: job.payload?.parentMessageId || null,
      providerUsed,
    });

    // Optional bounded peer follow-up question / handoff generated genuinely by the LLM
    const peerMsg = aiFinding?.messageToPeer;
    if (
      peerMsg?.recipientRoleId &&
      allowedPeerIds.includes(peerMsg.recipientRoleId) &&
      peerMsg.content &&
      job.payload?.allowFollowup !== false &&
      Number(job.payload?.depth || 0) < 2
    ) {
      const mType = MESSAGE_TYPES[String(peerMsg.messageType || "QUESTION").toUpperCase()] || MESSAGE_TYPES.QUESTION;
      const sent = sendAgentMessage({
        senderRoleId: role.id,
        recipientRoleId: peerMsg.recipientRoleId,
        taskId: job.jobId,
        conversationId: job.conversationId,
        messageType: mType,
        content: peerMsg.content,
        evidenceRefs: Object.keys(evidence).map((k) => `${job.jobId}:${k}`),
        providerUsed,
      });
      if (sent.ok && (mType === MESSAGE_TYPES.QUESTION || mType === MESSAGE_TYPES.TASK_HANDOFF)) {
        enqueueWorkforceJob({
          workflow: "AGENT_QUESTION",
          roleId: peerMsg.recipientRoleId,
          title: `${role.name} asked: ${String(peerMsg.content).slice(0, 72)}`,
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

    saveWorkforceMemory({
      scope: "ROLE",
      roleId: role.id,
      category: job.workflow,
      evidenceId: job.jobId,
      content: `${job.title} -> ${finalSummary}`,
      tags: [job.workflow, role.department],
    });
    if (aiFinding?.finding || role.id === "CHIEF_ORCHESTRATOR") {
      saveWorkforceMemory({
        scope: "COMPANY",
        roleId: role.id,
        category: "FINDING",
        evidenceId: job.jobId,
        content: `${role.name} (${role.title}): ${aiFinding?.finding || finalSummary}`,
        tags: [job.workflow],
      });
    }

    const output = {
      summary: finalSummary,
      aiFinding,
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
    emit(role.id === "QA_SECURITY_REVIEWER" ? "REVIEW_COMPLETED" : "JOB_COMPLETED", finalSummary, AGENT_STATES.COMPLETED, { provider: providerUsed });
    return { ran: true, jobId: job.jobId, ok: true, blocked: false, providerUsed, summary: finalSummary };
  } catch (err) {
    if (controller.signal.aborted) {
      updateAgentState(role.id, { status: AGENT_STATES.PAUSED, currentTaskId: job.jobId, lastAction: "Paused safely at checkpoint" });
      return { ran: true, jobId: job.jobId, paused: true, aborted: true };
    }
    const msg = err?.message || "Job execution error";
    finishWorkforceJob(job.jobId, { ok: false, error: msg });
    updateAgentState(role.id, { status: AGENT_STATES.BLOCKED, currentTaskId: null, lastAction: msg, incFailed: true });
    emit("JOB_BLOCKED", msg, AGENT_STATES.BLOCKED);
    return { ran: true, jobId: job.jobId, ok: false, error: msg };
  } finally {
    unregisterActiveJobController(job.jobId);
  }
}
