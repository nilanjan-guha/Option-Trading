/**
 * Real-Life Hinglish Office Huddle & Collaborative Problem-Solving Engine
 * (src/workforce/office_huddle.js)
 *
 * Brings all 20 named AI employees to life in realistic, human-like Hinglish office chat:
 *   "abhi kya chal raha hai", "global market kaisa hai", "kya fix karna hai",
 *   "code patch ready hai", "tests pass hue", "git fetch/sync status kya hai"
 *
 * STRICT GROUNDING:
 *   - Every message references REAL live telemetry (indices, global score, open/fixed issues,
 *     2Y Vault weak buckets like BANKNIFTY.TRENDING, trade losses, patches, git branch).
 *   - Uses free-first AI router (Ollama qwen2.5:1.5b / configured cloud keys) for natural
 *     conversational turns; when LLM is offline/cooldown, emits concise honest live-data
 *     standup lines clearly tagged `provider: "live-data"` (never fake AI claims!).
 *   - Persists turns into `wf_messages` so speech bubbles inside the 3D Office react live!
 */

import { chatJsonWithFreeLLM, getAiRouterStatus, isLlmInCooldown } from "../core/ai_router.js";
import { getRagTrackerSnapshot } from "../automation_agents/rag_issue_agent.js";
import { getSentinelSnapshot } from "../automation_agents/runtime_sentinel.js";
import { getPatchSnapshot } from "../automation_agents/self_patcher.js";
import { getGitSyncStatus } from "../agent_platform/tools/git_sync_service.js";
import { listEngineeringTasks } from "../agent_platform/index.js";
import { AGENT_STATES, getRoleById, updateAgentState } from "./agent_registry.js";
import { checkAndConsumeRoleBudget } from "./budget_manager.js";
import { getEndToEndSignalSnapshot } from "./global_signal_engine.js";
import { MESSAGE_TYPES, sendAgentMessage } from "./message_bus.js";
import { CORE_MISSION_DIRECTIVE } from "./mission_charter.js";
import { getCurrentMarketSessionPlan } from "./scheduler.js";
import { listLossInvestigations } from "./trade_loss_investigator.js";
import { isExecutionPausedFor } from "./workforce_controls.js";

const HUDDLE_INTERVAL_MS = 110_000; // Calm, authentic team check-in ~every 1.8m
let _huddleTimer = null;
let _huddleBusy = false;
let _huddleEnabled = true;
let _huddleCycleCount = 0;
let _lastHuddleAt = null;
let _nextHuddleAt = Date.now() + 25_000;

function buildLiveOfficeBrief({ signalBundle, sent, rag, patches, git, losses, tasks }) {
  const best = signalBundle?.bestSignal || null;
  const g = signalBundle?.globalScan || {};
  const weak = signalBundle?.playbook?.weakBuckets?.[0] || null;
  const openIssue = (rag?.openIssues || [])[0] || null;
  const latestLoss = losses?.[0] || null;
  const pendingPatch = (patches?.patches || []).find((p) => p.status === "NEEDS_APPROVAL" || p.status === "PROPOSED") || null;
  const activeTask = (tasks || []).find((t) => ["ANALYZING", "IMPLEMENTING", "TESTING", "REVIEWING", "AWAITING_APPROVAL"].includes(t.status)) || null;

  return {
    ist: new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false }),
    bestSignal: best ? `${best.symbol} ${best.action} (${best.contract}, conv ${best.conviction}%)` : "WAIT",
    bestReason: best?.reasonHinglish || "",
    globalMood: `${g.regime || "MIXED"} (${g.globalScore >= 0 ? "+" : ""}${g.globalScore || 0}/100, ${g.liveCount || 0} feeds)`,
    globalSummary: g.summaryHinglish || "",
    weakBucket: weak ? `${weak.bucket} 2Y Vault ₹${weak.vaultNetPnl} (${weak.trades}T)` : null,
    openIssuesCount: rag?.openCount ?? 0,
    fixedIssuesCount: rag?.fixedCount ?? 0,
    topOpenIssue: openIssue ? `${openIssue.source}: ${String(openIssue.message || "").slice(0, 90)}` : null,
    latestLoss: latestLoss ? `${latestLoss.symbol} ${latestLoss.strategyId} (₹${latestLoss.netPnl}, ${latestLoss.rootCauseCategory})` : null,
    pendingPatch: pendingPatch ? `${pendingPatch.id} on ${pendingPatch.targetFile}` : null,
    appliedPatchesCount: patches?.appliedCount ?? 0,
    activeTask: activeTask ? `${activeTask.taskId} (${activeTask.status})` : null,
    gitBranch: git?.ok ? `${git.branch}@${git.head}` : "unknown",
    gitDirty: git?.codeDirtyCount ?? 0,
    gitBehind: git?.behind ?? 0,
    gitAhead: git?.ahead ?? 0,
    uptimeSec: sent?.uptimeSec ?? 0,
    apiOk: sent?.counters?.apiOk ?? 0,
    apiErr: sent?.counters?.apiErr ?? 0,
  };
}

function buildDeterministicHinglishTurns(brief) {
  const turns = [];
  turns.push({
    senderRoleId: "CHIEF_ORCHESTRATOR",
    recipientRoleId: "BROADCAST",
    messageType: MESSAGE_TYPES.REQUEST,
    stage: "STATUS",
    content: `Team, ${brief.ist} IST check-in — mission yaad rakho: verified NIFTY/BANKNIFTY/SENSEX signal fresh dynamic data se! Server ${brief.uptimeSec}s se up hai (${brief.apiOk} API OK / ${brief.apiErr} ERR, ${brief.openIssuesCount} open / ${brief.fixedIssuesCount} fixed). Quick update do!`,
    refs: [`uptime:${brief.uptimeSec}s`, `issues:${brief.openIssuesCount}/${brief.fixedIssuesCount}`],
  });

  turns.push({
    senderRoleId: "MACRO_NEWS_ANALYST",
    recipientRoleId: "MARKET_ANALYST",
    messageType: MESSAGE_TYPES.FINDING,
    stage: "GLOBAL_SCAN",
    content: `Global desk update: ${brief.globalSummary || brief.globalMood} Pulse, domestic index setup match karke batao safe side kaunsa hai.`,
    refs: [brief.globalMood],
  });

  turns.push({
    senderRoleId: "MARKET_ANALYST",
    recipientRoleId: "OPTIONS_FLOW_ANALYST",
    messageType: MESSAGE_TYPES.FINDING,
    stage: "SIGNAL",
    content: `Abhi best signal ticket: ${brief.bestSignal}. ${brief.bestReason ? brief.bestReason.slice(0, 140) : "Clear breakout ka wait chal raha hai."}`,
    refs: [brief.bestSignal],
  });

  if (brief.topOpenIssue) {
    turns.push({
      senderRoleId: "SRE_MONITOR",
      recipientRoleId: "SOFTWARE_ARCHITECT",
      messageType: MESSAGE_TYPES.DISAGREEMENT,
      stage: "PROBLEM",
      content: `Blueprint bhai, ek live issue mila hai: ${brief.topOpenIssue}. Root cause dekh ke fix plan ready karo!`,
      refs: [brief.topOpenIssue.slice(0, 50)],
    });
  } else if (brief.latestLoss) {
    turns.push({
      senderRoleId: "RISK_OFFICER",
      recipientRoleId: "STRATEGY_RESEARCHER",
      messageType: MESSAGE_TYPES.REVIEW,
      stage: "LOSS_STUDY",
      content: `Quanta, last loss ${brief.latestLoss} ka full post-mortem dekho. Repeat loss na ho isliye entry filter & global guard check tighten karo.`,
      refs: [brief.latestLoss.slice(0, 50)],
    });
  } else if (brief.weakBucket) {
    turns.push({
      senderRoleId: "BACKTEST_ENGINEER",
      recipientRoleId: "STRATEGY_RESEARCHER",
      messageType: MESSAGE_TYPES.FINDING,
      stage: "OPTIMIZE",
      content: `Playbook alert: ${brief.weakBucket} negative chal raha hai 2Y Vault pe. Isko pause/re-tune karne ke liye hypothesis run karna chahiye.`,
      refs: [brief.weakBucket],
    });
  }

  if (brief.pendingPatch || brief.activeTask) {
    turns.push({
      senderRoleId: "BACKEND_DEVELOPER",
      recipientRoleId: "QA_SECURITY_REVIEWER",
      messageType: MESSAGE_TYPES.TASK_HANDOFF,
      stage: "PATCH",
      content: `Hawk, ${brief.pendingPatch ? `patch ${brief.pendingPatch} staged hai` : `worktree task ${brief.activeTask} chal raha hai`}. Syntax + audit verify karke batao safe hai ya nahi.`,
      refs: [brief.pendingPatch || brief.activeTask],
    });
  } else {
    turns.push({
      senderRoleId: "QA_SECURITY_REVIEWER",
      recipientRoleId: "GITOPS_RELEASE_ENGINEER",
      messageType: MESSAGE_TYPES.REVIEW,
      stage: "VERIFY",
      content: `Abhi ${brief.appliedPatchesCount} self-patch verified hain, koi pending broken diff nahi dikh raha. Shipper, branch & fetch state check karo.`,
      refs: [`patches:${brief.appliedPatchesCount}`],
    });
  }

  turns.push({
    senderRoleId: "GITOPS_RELEASE_ENGINEER",
    recipientRoleId: "CHIEF_ORCHESTRATOR",
    messageType: MESSAGE_TYPES.RESPONSE,
    stage: "GIT_SYNC",
    content: `Git status clean check: ${brief.gitBranch} par hain (${brief.gitDirty} code file modified, ${brief.gitAhead} ahead / ${brief.gitBehind} behind origin). Main branch safe rakha hai.`,
    refs: [brief.gitBranch],
  });

  return turns;
}

export async function runOfficeHuddleRound({ force = false, topic = null } = {}) {
  if (_huddleBusy) return { ok: true, skipped: true, reason: "Huddle already in progress" };
  if (!force && !_huddleEnabled) return { ok: true, skipped: true, reason: "Huddle loop paused" };
  if (!force && isExecutionPausedFor(null, null).paused) {
    return { ok: true, skipped: true, reason: "Workforce paused" };
  }

  _huddleBusy = true;
  try {
    const [signalBundle, sent, rag, patches, git, router] = await Promise.all([
      getEndToEndSignalSnapshot().catch(() => null),
      Promise.resolve(getSentinelSnapshot(20)),
      Promise.resolve(getRagTrackerSnapshot()),
      Promise.resolve(getPatchSnapshot()),
      Promise.resolve(getGitSyncStatus()),
      getAiRouterStatus().catch(() => ({ ok: false, providers: [] })),
    ]);
    const losses = listLossInvestigations(10);
    const tasks = listEngineeringTasks(8);
    const brief = buildLiveOfficeBrief({ signalBundle, sent, rag, patches, git, losses, tasks });
    const convId = `CONV-HUDDLE-${Date.now()}`;
    let providerUsed = "live-data";
    let turns = null;

    // Try real free-first LLM for organic Hinglish office conversation when online & within role budget
    const sessionPlan = getCurrentMarketSessionPlan();
    const allowHuddleLlmNow = force || sessionPlan.session !== "OVERNIGHT";
    const canUseLlm = Boolean(allowHuddleLlmNow && router?.ok && !isLlmInCooldown());
    const budgetOk = canUseLlm ? checkAndConsumeRoleBudget("CHIEF_ORCHESTRATOR", { calls: 1, tokens: 550 }).allowed : false;
    if (canUseLlm && budgetOk) {
      const huddleSignal = AbortSignal.timeout(22_000);
      const llm = await Promise.race([
        chatJsonWithFreeLLM({
          purpose: "office-hinglish-huddle",
          tier: "fast",
          bypassCooldown: force,
          maxTokens: 580,
          temperature: 0.45,
          signal: huddleSignal,
          timeoutMs: 22_000,
          systemPrompt: [
            CORE_MISSION_DIRECTIVE,
            "You are writing ONE realistic, natural, casual-yet-sharp Indian trading/engineering office huddle in Hinglish (mix of Hindi + English tech terms like 'abhi kya chal raha hai', 'kya fix karna hai', 'global cues weak lag rahe hain', 'patch ready hai', 'audit pass hua').",
            "Use ONLY real facts from the provided LIVE_BRIEF JSON. NEVER invent fake trades, fake prices, fake crashes, or fake profits.",
            "Pick 5 distinct employee turns from these exact role IDs:",
            "CHIEF_ORCHESTRATOR (Astra), MACRO_NEWS_ANALYST (Atlas), MARKET_ANALYST (Pulse), OPTIONS_FLOW_ANALYST (Flow), STRATEGY_RESEARCHER (Quanta), BACKTEST_ENGINEER (Forge), RISK_OFFICER (Guardian), SRE_MONITOR (Beacon), SOFTWARE_ARCHITECT (Blueprint), BACKEND_DEVELOPER (Builder), QA_SECURITY_REVIEWER (Hawk), GITOPS_RELEASE_ENGINEER (Shipper).",
            'Return ONLY JSON: { "turns": [ { "senderRoleId": "ROLE_ID", "recipientRoleId": "ROLE_ID_OR_BROADCAST", "messageType": "REQUEST|FINDING|DISAGREEMENT|REVIEW|TASK_HANDOFF|RESPONSE", "content": "1-2 short natural Hinglish lines citing real brief data" } ] }',
          ].join("\n"),
          userPrompt: JSON.stringify({ topic: topic || "Daily live office sync & problem solving", LIVE_BRIEF: brief }),
        }),
        new Promise((resolve) => setTimeout(() => resolve(null), 24_000)),
      ]).catch(() => null);

      if (llm?.ok && Array.isArray(llm.data?.turns) && llm.data.turns.length >= 3) {
        turns = llm.data.turns
          .filter((t) => t?.senderRoleId && getRoleById(t.senderRoleId) && t?.content)
          .slice(0, 6)
          .map((t) => ({
            senderRoleId: t.senderRoleId,
            recipientRoleId: t.recipientRoleId === "BROADCAST" || getRoleById(t.recipientRoleId) ? t.recipientRoleId : "CHIEF_ORCHESTRATOR",
            messageType: MESSAGE_TYPES[String(t.messageType || "FINDING").toUpperCase()] || MESSAGE_TYPES.FINDING,
            content: String(t.content).trim(),
            refs: [brief.gitBranch, brief.globalMood],
          }));
        providerUsed = `${llm.provider}/${llm.model}`;
      }
    }

    if (!turns || turns.length < 3) {
      turns = buildDeterministicHinglishTurns(brief);
      providerUsed = "live-data";
    }

    const posted = [];
    for (const t of turns) {
      const sentMsg = sendAgentMessage({
        senderRoleId: t.senderRoleId,
        recipientRoleId: t.recipientRoleId,
        conversationId: convId,
        messageType: t.messageType,
        content: t.content,
        evidenceRefs: t.refs || [],
        providerUsed,
      });
      if (sentMsg.ok) {
        posted.push(sentMsg.message);
        const role = getRoleById(t.senderRoleId);
        if (role) {
          updateAgentState(role.id, {
            lastAction: t.content.slice(0, 110),
            lastModel: providerUsed,
          });
        }
      }
    }

    _huddleCycleCount += 1;
    _lastHuddleAt = new Date().toISOString();
    _nextHuddleAt = Date.now() + HUDDLE_INTERVAL_MS;
    return {
      ok: true,
      conversationId: convId,
      providerUsed,
      brief,
      messagesPosted: posted.length,
      messages: posted,
      huddle: getOfficeHuddleStatus(),
    };
  } finally {
    _huddleBusy = false;
  }
}

export function setOfficeHuddleEnabled(enabled) {
  _huddleEnabled = Boolean(enabled);
  if (_huddleEnabled) _nextHuddleAt = Math.min(_nextHuddleAt, Date.now() + 8_000);
  return getOfficeHuddleStatus();
}

export function getOfficeHuddleStatus() {
  return {
    enabled: _huddleEnabled,
    busy: _huddleBusy,
    cycleCount: _huddleCycleCount,
    lastHuddleAt: _lastHuddleAt,
    nextInSec: Math.max(0, Math.round((_nextHuddleAt - Date.now()) / 1000)),
  };
}

export function startOfficeHuddleScheduler() {
  if (_huddleTimer) return;
  _huddleTimer = setInterval(() => {
    if (!_huddleEnabled || _huddleBusy || Date.now() < _nextHuddleAt) return;
    runOfficeHuddleRound({ force: false }).catch(() => {});
  }, 20_000);
  if (_huddleTimer.unref) _huddleTimer.unref();
  // Fire an initial real-data office check-in shortly after boot so the 3D office immediately feels alive!
  setTimeout(() => runOfficeHuddleRound({ force: false, topic: "Startup live office standup" }).catch(() => {}), 9_000);
}
