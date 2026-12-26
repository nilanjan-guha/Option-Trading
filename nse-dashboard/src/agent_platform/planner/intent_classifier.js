/**
 * Hinglish / English / Typo-Tolerant Engineering Intent Classifier (agent_platform/planner/intent_classifier.js)
 */

const INTENTS = {
  STATUS_QUERY: "STATUS_QUERY",
  DIFF_REVIEW: "DIFF_REVIEW",
  UNDO_ROLLBACK: "UNDO_ROLLBACK",
  TEST_FAILURE: "TEST_FAILURE",
  FEATURE_ADD: "FEATURE_ADD",
  CODE_FIX: "CODE_FIX",
  BUG_DIAGNOSIS: "BUG_DIAGNOSIS",
  ARCHITECTURE_QA: "ARCHITECTURE_QA",
};

const SUBSYSTEM_HINTS = [
  { key: "scanner", re: /\b(scan+er|scnr|sing?nal|sig+nal|missed|entry|orb|breakout)\b/i, query: "runScanner analyzeIntradaySignal _scannerRunning" },
  { key: "orderflow", re: /\b(order\s*flow|footprint|foot\s*print|ofi|vpin|l2|micro\s*price|depth|wall)\b/i, query: "buildUnifiedOrderFlowIntel analyze5mFootprint analyzeOrderBookDepth" },
  { key: "gap", re: /\b(gap|btst|pre\s*open|gift\s*nifty|fii|dii|midnight|predictor)\b/i, query: "gap_predictor runDeepGapScan getGapSnapshotForUi" },
  { key: "strategy", re: /\b(strat+egy|stgey|stagye|playbook|sl|stop\s*loss|target|lot\s*size|charge|pnl|vault)\b/i, query: "strategy_config strategy_playbook analyzeIntradaySignal calcRealNseOptionCharges" },
  { key: "ui", re: /\b(ui|react|jsx|tab|dashboard|frontend|client|chart|canvas|button|layout|css|screen|blur|card)\b/i, query: "App.jsx LiveHudView LabHudView EngineeringWorkspace AiBotView" },
  { key: "ai_router", re: /\b(ai\s*router|llm|gemini|cloudflare|groq|openrouter|429|rate\s*limit|cooldown|quota)\b/i, query: "chatWithFreeLLM getAiRouterStatus searchWithFreeLLM" },
  { key: "ai_bot", re: /\b(ai\s*bot|stock\s*bot|screener|moneycontrol|web\s*search|ticker)\b/i, query: "runAiStockBotQuery scanWebAndNews bot_engine" },
  { key: "testing", re: /\b(test|audit|ci|syntax|lint|fail+ed|broken)\b/i, query: "system_audit.mjs engineering_agent.test.mjs" },
  { key: "agents", re: /\b(sentinel|rag|patch|restart|supervisor|orchestrator|agent|memory|policy)\b/i, query: "policy_engine self_patcher server_lifecycle lead_engineer_agent" },
];

export function classifyEngineeringIntent(rawInput = "", { forceMutate = false } = {}) {
  const q = String(rawInput || "").trim();
  const lower = q.toLowerCase();

  let intent = INTENTS.BUG_DIAGNOSIS;
  let confidence = 0.82;

  if (/^(avi|abhi)\s+kya\s+(kaam|hua|update|status)|kya\s+update\s+hai|what\s+is\s+(the\s+)?(status|progress)|current\s+progress|status\s*\??$/i.test(lower)) {
    intent = INTENTS.STATUS_QUERY;
    confidence = 0.96;
  } else if (/\b(undo|revert|roll\s*back|wapas\s*karo|pichla\s+change\s+hatao)\b/i.test(lower)) {
    intent = INTENTS.UNDO_ROLLBACK;
    confidence = 0.95;
  } else if (/\b(what\s+did\s+you\s+change|show\s+diff|git\s+diff|kya\s+change\s+kiya|kya\s+badla|changed\s+files)\b/i.test(lower)) {
    intent = INTENTS.DIFF_REVIEW;
    confidence = 0.94;
  } else if (/\b(why\s+did\s+(the\s+)?tests?\s+fail|test\s+fail|audit\s+fail|kyu\s+fail|failing\s+test)\b/i.test(lower)) {
    intent = INTENTS.TEST_FAILURE;
    confidence = 0.93;
  } else if (/\b(add\s+a?\s*feature|implement|create|build|new\s+feature|nava\s+feature|dashboard\s+me\s+add|add\s+.*\s+to\s+my|upgrade|enhance|polish|animate|visualize|introduce|redesign|improve\s+ui|improve\s+3d)\b/i.test(lower) && !/\bfix\b/i.test(lower)) {
    intent = INTENTS.FEATURE_ADD;
    confidence = 0.9;
  } else if (/\b(fix|theek\s+kar|solve|repair|patch|modify|update\s+code|resolve|sahi\s+karo|fiox|fxi|wrap|replace|refactor|guard|prevent|avoid|handle|catch|clamp|sanitize|optimize|adjust|change|edit|rewrite|ensure\s+.*transitions?)\b/i.test(lower)) {
    intent = INTENTS.CODE_FIX;
    confidence = 0.92;
  } else if (/\b(check|inspect|why|kya\s+problem|kya\s+issue|debug|trace|find\s+bug|missing|lag|slow|error|prblm)\b/i.test(lower)) {
    intent = INTENTS.BUG_DIAGNOSIS;
    confidence = 0.88;
  } else if (/\b(how\s+does|explain|architecture|kaam\s+kaise|kaise\s+work)\b/i.test(lower)) {
    intent = INTENTS.ARCHITECTURE_QA;
    confidence = 0.85;
  }

  const subsystems = [];
  const searchTerms = [];
  for (const h of SUBSYSTEM_HINTS) {
    if (h.re.test(q)) {
      subsystems.push(h.key);
      searchTerms.push(h.query);
    }
  }
  if (!subsystems.length) {
    subsystems.push("general");
  }

  if (forceMutate && ![INTENTS.CODE_FIX, INTENTS.FEATURE_ADD, INTENTS.UNDO_ROLLBACK].includes(intent)) {
    intent = INTENTS.CODE_FIX;
    confidence = Math.max(confidence, 0.9);
  }

  const searchQuery = [q.replace(/[^\w\s./-]/g, " "), ...searchTerms].join(" ").replace(/\s+/g, " ").trim().slice(0, 260);
  const mutatesCode = intent === INTENTS.CODE_FIX || intent === INTENTS.FEATURE_ADD || intent === INTENTS.UNDO_ROLLBACK;

  return {
    intent,
    confidence,
    subsystems,
    searchQuery,
    mutatesCode,
    normalizedRequest: q,
  };
}

export { INTENTS };
