/**
 * Full-System Invariant Audit (nse-dashboard/scripts/system_audit.mjs)
 * Run: `npm run audit` inside `nse-dashboard/`
 * Verifies syntax, imports, JSON caches, secret safety, lot sizes, live-vs-backtest parity,
 * 5m/1m orderflow gate + boost, daily risk guards, gap/timing math, AI router, and UI build.
 */

import { execFileSync, execSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  analyzeIntradaySignal,
  calcRealNseOptionCharges,
  validateLiveOptionEvidence,
} from "../src/trading/strategy.js";
import {
  aggregate1mTo5mBars,
  analyze5mFootprint,
  analyzeOrderBookDepth,
  buildUnifiedOrderFlowIntel,
  computeBvcVpin,
} from "../src/market/order_flow_footprint.js";
import { redactSecrets } from "../src/automation_agents/redactor.js";
import {
  clearSentinelForTest,
  evaluateWatchdogOnce,
  getRawIssuesMap,
  markJobEnd,
  markJobStart,
  recordRuntimeEvent,
} from "../src/automation_agents/runtime_sentinel.js";
import { retrieveRelevantChunks } from "../src/automation_agents/rag_code_index.js";
import { syncTrackerWithSentinel } from "../src/automation_agents/rag_issue_agent.js";
import { applyPatchById, rollbackPatchById } from "../src/automation_agents/self_patcher.js";
import { getDialogueSnapshot, searchTechnicalWeb } from "../src/automation_agents/agent_dialogue.js";
import { canAutoRestart, getLifecycleSnapshot, registerServerRuntime } from "../src/automation_agents/server_lifecycle.js";
import { runAgentEvaluationSuite } from "../src/agent_platform/eval_engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");
const DATA = path.join(ROOT, "data");
const CLIENT_SRC = path.join(ROOT, "client", "src");

let passed = 0;
let failed = 0;
const warnings = [];

function assert(ok, label, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`PASS | ${label}${detail ? ` (${detail})` : ""}`);
  } else {
    failed += 1;
    console.error(`FAIL | ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function walk(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((ext) => e.name.endsWith(ext))) out.push(p);
  }
  return out;
}

// 1. Backend JS syntax sweep
const jsFiles = walk(SRC, [".js"]);
const badSyntax = [];
for (const f of jsFiles) {
  try {
    execFileSync(process.execPath, ["--check", f], { stdio: "pipe" });
  } catch {
    badSyntax.push(path.relative(ROOT, f));
  }
}
assert(badSyntax.length === 0, "Backend JS syntax sweep", `${jsFiles.length} files${badSyntax.length ? ` failed: ${badSyntax.join(", ")}` : ""}`);

// 2. Relative import resolution
const missingImports = [];
for (const f of jsFiles) {
  const txt = fs.readFileSync(f, "utf8");
  for (const m of txt.matchAll(/from\s+["'](\.[^"']+)["']/g)) {
    const resolved = path.resolve(path.dirname(f), m[1]);
    if (!fs.existsSync(resolved)) missingImports.push(`${path.relative(ROOT, f)} -> ${m[1]}`);
  }
}
assert(missingImports.length === 0, "Static relative imports", missingImports.join("; ") || "0 missing");

// 3. Hardcoded secrets & stale bug pattern scan
const allCode = [...jsFiles, ...walk(CLIENT_SRC, [".js", ".jsx"])];
const badHits = [];
const checks = [
  { name: "HARDCODED_SECRET", re: /\b(gsk_|sk-or-v1-|cfut_|AIza)[A-Za-z0-9_-]{12,}/ },
  { name: "OLD_BNF_LOT_35", re: /BANKNIFTY[\s\S]{0,40}lotSize["']?\s*[:=]\s*35\b/ },
  { name: "CLEAR_ALL_COOLDOWN_BUG", re: /clearLlmCooldown\(\)/, skipFile: "ai_router.js" },
  { name: "TIMED_OUT_MODEL_GEMMA31", re: /gemma-4-31b-it/ },
];
for (const f of allCode) {
  const txt = fs.readFileSync(f, "utf8");
  for (const c of checks) {
    if (c.skipFile && f.endsWith(c.skipFile)) continue;
    if (c.re.test(txt)) badHits.push(`${c.name} in ${path.relative(ROOT, f)}`);
  }
}
assert(badHits.length === 0, "Secrets & regression pattern scan", badHits.join("; ") || `${allCode.length} files clean`);

// 4. Data JSON integrity
const jsonFiles = fs.readdirSync(DATA).filter((x) => x.endsWith(".json"));
const badJson = [];
for (const jf of jsonFiles) {
  const raw = fs.readFileSync(path.join(DATA, jf), "utf8");
  try {
    JSON.parse(raw);
    if (/:\s*(NaN|Infinity|-Infinity)\b/.test(raw)) badJson.push(`${jf}: NaN/Infinity`);
  } catch (e) {
    badJson.push(`${jf}: ${e.message}`);
  }
}
assert(badJson.length === 0, "Data JSON integrity", `${jsonFiles.length} files${badJson.length ? ` bad: ${badJson.join(", ")}` : ""}`);

// 5. Config & Playbook parity (NIFTY:65, BANKNIFTY:30, SENSEX:20 + v98 risk guards)
const cfg = JSON.parse(fs.readFileSync(path.join(DATA, "strategy_config.json"), "utf8"));
const lotMap = Object.fromEntries((cfg.pairs || []).map((p) => [p.symbol, p.lotSize]));
assert(
  lotMap.NIFTY === 65 && lotMap.BANKNIFTY === 30 && lotMap.SENSEX === 20,
  "Authoritative lot sizes",
  JSON.stringify(lotMap)
);
assert(
  cfg.maxRiskPerTradeRs > 0 && cfg.maxStopPct > 0 && cfg.maxDailyLossRs > 0 && cfg.maxConsecLosses > 0 && cfg.skipHour13 === true,
  "v98 risk guard config",
  `risk=₹${cfg.maxRiskPerTradeRs} stop=${cfg.maxStopPct * 100}% daily=₹${cfg.maxDailyLossRs} consec=${cfg.maxConsecLosses} skip13=${cfg.skipHour13}`
);

const pb = JSON.parse(fs.readFileSync(path.join(DATA, "strategy_playbook.json"), "utf8"));
assert(pb.version > 0 && pb.playbook?.NIFTY && pb.playbook?.BANKNIFTY && pb.playbook?.SENSEX, "Playbook structure", `v${pb.version}`);
for (const [sym, regs] of Object.entries(pb.playbook || {})) {
  for (const [reg, d] of Object.entries(regs || {})) {
    if ((d.vaultStats?.netPnl ?? 0) < 0) warnings.push(`Playbook ${sym}.${reg} negative on 2Y Vault (₹${d.vaultStats.netPnl})`);
  }
}

// 6. Live server & gap-predictor wiring parity check (source invariants)
const serverTxt = fs.readFileSync(path.join(SRC, "server.js"), "utf8");
const gapTxt = fs.readFileSync(path.join(SRC, "market", "gap_predictor.js"), "utf8");
assert(
  serverTxt.includes("getTodayRiskState") &&
    serverTxt.includes("calcRealNseOptionCharges") &&
    serverTxt.includes("unhandledRejection") &&
    serverTxt.includes("futFootprint5m") &&
    serverTxt.includes("orderFlowConfirmed") &&
    serverTxt.includes("recordPreMoveWatchEvent") &&
    serverTxt.includes("startAutomationAgents") &&
    serverTxt.includes("/api/sentinel/status") &&
    serverTxt.includes("/api/sentinel/chat") &&
    serverTxt.includes("/api/sentinel/dialogue") &&
    serverTxt.includes("/api/sentinel/lifecycle/restart") &&
    serverTxt.includes("/api/sentinel/patch/apply") &&
    serverTxt.includes("/api/sentinel/patch/rollback") &&
    serverTxt.includes("getActiveTradesCount") &&
    serverTxt.includes("setAiEventListener") &&
    gapTxt.includes("latestTradingDate < prevActive.basedOnDate"),
  "server.js & gap_predictor live safety wiring",
  "riskState + realCharges + crashGuard + 5mFootprint + arbiterBoost + preMoveWatch + midnightGapGuard + 2Agents + dialogue + lifecycle + patcher"
);

// 7. Timing baseline sanity (no poisoned >100% buyer ratios)
const tj = JSON.parse(fs.readFileSync(path.join(DATA, "timing_flow_journal.json"), "utf8"));
const badBuyerPcts = [];
for (const [sym, b] of Object.entries(tj.normalBaselines || {})) {
  for (const k of ["avgCeBuyerPct", "avgPeBuyerPct", "avgFutBuyPct"]) {
    if (b?.[k] != null && (b[k] < 0 || b[k] > 100)) badBuyerPcts.push(`${sym}.${k}=${b[k]}`);
  }
}
assert(badBuyerPcts.length === 0, "timing_flow_journal buyer% bounds", badBuyerPcts.join(", ") || "all 0..100%");

// 8. 5m Footprint aggregation unit check (use dynamic IST today/prev dates so audit stays evergreen)
const istToday = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const istPrev = new Date(Date.now() - 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const raw1m = [];
for (let i = 0; i < 35; i++) {
  const hh = 14 + Math.floor((30 + i) / 60);
  const mm = (30 + i) % 60;
  raw1m.push([`${istToday}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+05:30`, 100 + i * 0.5, 102 + i * 0.5, 99 + i * 0.5, 101.5 + i * 0.5, 1000 + i * 50, 50000 + i * 20]);
}
raw1m.reverse();
const b5 = aggregate1mTo5mBars(raw1m);
const fp5 = analyze5mFootprint(raw1m, 6);
const intel = buildUnifiedOrderFlowIntel({ symbol: "NIFTY", futFootprint5m: fp5 });
assert(b5.length === 7 && b5[b5.length - 1].subBars === 5 && fp5?.timeframe === "5m" && intel.netScore > 0, "5m footprint aggregation & scoring", `${b5.length} bars, POC ${fp5?.pocPrice}, score ${intel.netScore}`);

// 8b. Institutional microstructure formulas (OFI, Stoikov Micro-Price, OBI, BVC VPIN, Option B PRE-MOVE WATCH)
const qBase = {
  last_price: 25000,
  total_buy_quantity: 12000,
  total_sell_quantity: 8000,
  depth: {
    buy: [{ price: 24999.5, quantity: 300, orders: 2 }, { price: 24999, quantity: 200, orders: 2 }],
    sell: [{ price: 25000.5, quantity: 200, orders: 2 }, { price: 25001, quantity: 200, orders: 2 }],
  },
};
analyzeOrderBookDepth(qBase, "AUDIT_OFI_KEY", 65);
const qPush = {
  ...qBase,
  depth: {
    buy: [{ price: 25000.0, quantity: 650, orders: 3 }, { price: 24999.5, quantity: 300, orders: 2 }],
    sell: [{ price: 25000.5, quantity: 80, orders: 1 }, { price: 25001, quantity: 200, orders: 2 }],
  },
};
const dp = analyzeOrderBookDepth(qPush, "AUDIT_OFI_KEY", 65);
const vpinRes = computeBvcVpin(raw1m, 12);
const pmIntel = buildUnifiedOrderFlowIntel({
  symbol: "NIFTY",
  futDepth: { ...dp, wallEvent: { type: "ASK_WALL_EATEN_BREAKOUT", price: 25000.5, prevQty: 500 } },
  futFootprint: { pattern: "INITIATIVE_BUY_BUILD", signalBias: "BULLISH", pocPrice: 25000, volBurstX: 1.6, vpin: vpinRes },
  futFootprint5m: { pattern: "INITIATIVE_BUY_BUILD", signalBias: "BULLISH", pocPrice: 24998, volBurstX: 1.5 },
  ceFootprint5m: { signalBias: "BULLISH", pocPrice: 155 },
  ceContract: "NIFTY 25000 CE",
});
assert(
  dp.deltaOfi > 0 &&
    dp.ofiNorm > 0 &&
    dp.obiL1 > 0.7 &&
    dp.microPrice > 25000 &&
    dp.microEdgeTicks > 0 &&
    vpinRes?.vpin >= 0 && vpinRes?.vpin <= 1 &&
    pmIntel.preMoveWatch?.active === true &&
    pmIntel.preMoveWatch?.mode === "PRE_MOVE_WATCH_ONLY" &&
    pmIntel.preMoveWatch?.side === "CE",
  "OFI + Micro-Price + VPIN + PRE-MOVE WATCH",
  `OFI=${dp.ofiNorm} OBI=${dp.obiL1} μPx=${dp.microPrice} VPIN=${vpinRes?.vpin} watch=${pmIntel.preMoveWatch?.actionTag}`
);
const pmFlat = buildUnifiedOrderFlowIntel({
  symbol: "NIFTY",
  futDepth: { ofiNorm: 0, microEdgeTicks: 0, obiL1: 0.5 },
  futFootprint: { pattern: "NORMAL_FLOW", volBurstX: 0.8, vpin: { vpin: 0.25, vpinSigned: 0.02 } },
});
assert(pmFlat.preMoveWatch?.active === false, "PRE-MOVE WATCH stays silent on flat chop", `conf=${pmFlat.preMoveWatch?.confidence}%`);

// 9. Real NSE Budget 2024+ option charges check
const chg = calcRealNseOptionCharges(100, 120, 65, 0.0025, 40);
assert(chg > 80 && chg < 140, "Real NSE option charges calc", `₹${chg} (100→120 x 65)`);

const evidenceMissing = validateLiveOptionEvidence({ symbol: "NIFTY", optType: "CE" });
const evidenceOk = validateLiveOptionEvidence({
  symbol: "NIFTY", optType: "CE", strike: 25000, instrumentKey: "NSE_FO|TEST", bid: 100, ask: 101,
  ltp: 100.5, spreadPct: 0.01, volume: 1000, expiry: "2027-01-01", fetchedAt: new Date().toISOString(),
  entry: 100, sl: 90, target: 120, lotSize: 65,
});
assert(!evidenceMissing.ok && evidenceMissing.status === "WAIT", "Option evidence gate fails closed", evidenceMissing.reasons.join(", "));
assert(evidenceOk.ok && evidenceOk.status === "ELIGIBLE", "Option evidence gate accepts complete live contract", evidenceOk.status);

// 10. Live signal L2/5m block, boost, and score-text parity check
const candles = [];
for (let i = 0; i < 28; i++) {
  const hh = 13 + Math.floor((i * 5) / 60);
  const mm = (i * 5) % 60;
  candles.push({ ts: `${istPrev}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+05:30`, o: 24998, h: 25005, l: 24992, c: 25000, v: 40000, oi: 1000000 });
}
const todayBars = [
  [9, 15, 25000, 25012, 24995, 25008, 60000],
  [9, 20, 25008, 25015, 25002, 25010, 55000],
  [9, 25, 25010, 25014, 25001, 25005, 50000],
  [9, 30, 25005, 25012, 25000, 25004, 42000],
  [9, 35, 25004, 25010, 24999, 25006, 40000],
  [9, 40, 25006, 25013, 25001, 25008, 43000],
  [9, 45, 25008, 25014, 25003, 25011, 46000],
  [9, 50, 25011, 25014, 25006, 25012, 48000],
  [9, 55, 25012, 25022, 25011, 25021, 145000],
];
for (const [hh, mm, o, h, l, c, v] of todayBars) {
  candles.push({ ts: `${istToday}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+05:30`, o, h, l, c, v, oi: 1050000 });
}
const optCandles = candles.map((c, idx) => {
  const isHot = idx >= candles.length - 3;
  return { ts: c.ts, o: isHot ? 151 : 149, h: isHot ? 160 : 152, l: isHot ? 150.5 : 148, c: isHot ? 159.9 : 151.5, v: isHot ? 95000 : 20000, oi: 220000 };
});
const ocRows = [24900, 24950, 25000, 25050, 25100].map((strike) => ({
  strike, tag: strike === 25000 ? "ATM" : strike < 25000 ? "ITM" : "OTM",
  ce_ltp: 160.2, pe_ltp: 140, ce_oi: 500000, pe_oi: 1200000, ce_oi_chg: 10000, pe_oi_chg: 300000,
  ce_delta: 0.52, pe_delta: -0.48, ce_theta: -10, pe_theta: -10, ce_iv: 13.5, pe_iv: 13.5,
  ce_bid: 160, ce_ask: 160.5, pe_bid: 139.8, pe_ask: 140.2,
  ce_instrument_key: `NSE_FO|CE_${strike}`, pe_instrument_key: `NSE_FO|PE_${strike}`,
}));
const optMap = { "25000|CE": optCandles, "25050|CE": optCandles, "24950|CE": optCandles, "25000|PE": optCandles };

const realDateNow = Date.now;
let sigN; let sigOpp; let sigConf;
try {
  // Pin synthetic audit clock to 10:02 IST so the 09:55 breakout bar is always fresh & outside skipHour13
  const pinnedMs = new Date(`${istToday}T10:02:00+05:30`).getTime();
  Date.now = () => pinnedMs;
  sigN = analyzeIntradaySignal("NIFTY", candles, ocRows, candles, optMap, {});
  sigOpp = analyzeIntradaySignal("NIFTY", candles, ocRows, candles, optMap, {
    orderFlowIntel: { NIFTY: { verdict: "EARLY_BOOM_DOWN", netScore: -52, futDepth: { wallEvent: { type: "BID_WALL_EATEN_BREAKDOWN" } }, futFootprint5m: { signalBias: "BEARISH" }, ceDepth: { bookBias: "HEAVY_SELLERS" } } },
  });
  sigConf = analyzeIntradaySignal("NIFTY", candles, ocRows, candles, optMap, {
    orderFlowIntel: { NIFTY: { verdict: "EARLY_BOOM_UP", netScore: 44, futDepth: { wallEvent: { type: "ASK_WALL_EATEN_BREAKOUT" } }, futFootprint5m: { signalBias: "BULLISH" }, ceFootprint5m: { signalBias: "BULLISH" } } },
  });
} finally {
  Date.now = realDateNow;
}

assert(sigN.has_trade === true, "Baseline ORB breakout signal fires", `score=${sigN.score}`);
assert(sigOpp.has_trade === false && String(sigOpp.confidence).includes("ORDERFLOW"), "L2/5m opposing flow blocks fake breakout", sigOpp.action);
assert(
  sigConf.has_trade === true &&
    sigConf.orderFlowConfirmed === true &&
    sigConf.score > sigN.score &&
    String(sigConf.confidence).includes(`SCORE ${sigConf.score}/19`) &&
    String(sigConf.reason).includes(`Score ${sigConf.score}/19`),
  "L2/5m confirming flow boosts score & matches text",
  `score ${sigN.score} -> ${sigConf.score}`
);

// 11. Two-Agent Automation (Secret Redaction + Stuck Watchdog + BM25 Code RAG + OPEN->FIXED_VERIFIED)
const fakeLeak = "Authorization: Bearer abcdefghijklmnopqrstuvwxyz1234 cfut_1234567890abcdef gsk_1234567890abcdef";
const scrubbed = redactSecrets(fakeLeak);
assert(
  !scrubbed.includes("cfut_1234567890abcdef") &&
    !scrubbed.includes("gsk_1234567890abcdef") &&
    !scrubbed.includes("abcdefghijklmnopqrstuvwxyz1234"),
  "Sentinel secret redaction",
  scrubbed
);

clearSentinelForTest();
markJobStart("scanner", "audit test");
// Simulate overdue scanner (+40s)
const stuckAlerts = evaluateWatchdogOnce(Date.now() + 40_000);
markJobEnd("scanner", true, "audit ok");
recordRuntimeEvent({ category: "API", source: "audit-api", status: "ERR", ok: false, message: "HTTP 429 audit test limit" });
const rawIssues = getRawIssuesMap();
const s1 = syncTrackerWithSentinel(rawIssues, false);
recordRuntimeEvent({ category: "API", source: "audit-api", status: "ERR", ok: false, message: "HTTP 429 audit test limit" });
syncTrackerWithSentinel(rawIssues, false);
recordRuntimeEvent({ category: "API", source: "audit-api", status: "OK", ok: true, ms: 110, message: "audit ok 1" });
recordRuntimeEvent({ category: "API", source: "audit-api", status: "OK", ok: true, ms: 95, message: "audit ok 2" });
const s2 = syncTrackerWithSentinel(rawIssues, false);
clearSentinelForTest();
assert(
  stuckAlerts.some((a) => a.code === "SCANNER_STUCK") && s1.newCount >= 1 && s2.fixedCount >= 1,
  "Sentinel watchdog & OPEN->FIXED_VERIFIED lifecycle",
  `stuck=${stuckAlerts.map((a) => a.code).join(",")} new=${s1.newCount} fixed=${s2.fixedCount}`
);

const ragGap = retrieveRelevantChunks("midnight gap_predictor latestTradingDate prevActive", { topK: 3 });
const ragScan = retrieveRelevantChunks("runScanner _scannerRunning orderFlowIntel", { topK: 3 });
assert(
  ragGap.some((c) => c.label.includes("gap_predictor.js")) &&
    ragScan.some((c) => c.label.includes("server.js")),
  "BM25 local code RAG retrieval",
  `gap=${ragGap[0]?.label} scan=${ragScan[0]?.label}`
);

const patcherTxt = fs.readFileSync(path.join(SRC, "automation_agents", "self_patcher.js"), "utf8");
assert(
  typeof applyPatchById === "function" &&
    typeof rollbackPatchById === "function" &&
    patcherTxt.includes("PROTECTED_CORE_FILES") &&
    patcherTxt.includes("AUTO-ROLLED BACK") &&
    patcherTxt.includes("startsWith(SRC_ROOT + path.sep)") &&
    !applyPatchById("DOES_NOT_EXIST").ok,
  "Self-patcher sandbox & auto-rollback guards",
  "src-only + protectedCore + backup + syntax/audit auto-rollback"
);

const evalReport = await runAgentEvaluationSuite({ persistReport: false });
assert(
  evalReport.failed === 0 && evalReport.total >= 5,
  "Agent Platform Evaluation Suite (injection, perms, approval hash, memory, orchestrator)",
  `${evalReport.passed}/${evalReport.total} (${evalReport.scorePct}%) in ${evalReport.durationMs}ms`
);

// 11b. Autonomous Two-Agent Dialogue + Safe Self-Restart + Zero Hardcoded Prompt Chips
const supTxt = fs.readFileSync(path.join(ROOT, "scripts", "supervisor.mjs"), "utf8");
const dlgTxt = fs.readFileSync(path.join(SRC, "automation_agents", "agent_dialogue.js"), "utf8");
const worldJsx = fs.readFileSync(path.join(CLIENT_SRC, "views", "VirtualAgentWorld.jsx"), "utf8");
const panelJsx = fs.readFileSync(path.join(CLIENT_SRC, "engineering", "AgentStatusPanel.jsx"), "utf8");
const fakeHttp = { close: () => {} };
registerServerRuntime({ httpServer: fakeHttp, getActiveTradesCount: () => 1 });
const tradeGuard = canAutoRestart({ force: false });
registerServerRuntime({ httpServer: fakeHttp, getActiveTradesCount: () => 0 });
const dlgSnap = getDialogueSnapshot();
const lifeSnap = getLifecycleSnapshot();
assert(
  supTxt.includes("RESTART_EXIT_CODE = 42") &&
    typeof searchTechnicalWeb === "function" &&
    dlgTxt.includes("sanitizeUntrustedContent") &&
    tradeGuard.allowed === false &&
    tradeGuard.deferred === true &&
    !worldJsx.includes("QUICK_CHIPS") &&
    worldJsx.includes("SENTINEL") &&
    worldJsx.includes("SOLVER") &&
    panelJsx.includes("AUTO-RESTART") &&
    typeof dlgSnap.phase === "string" &&
    typeof lifeSnap.bootCount === "number",
  "Autonomous two-agent dialogue & safe self-restart guards",
  `tradeGuard=${tradeGuard.reason} phase=${dlgSnap.phase} zeroQuickChips=true`
);

// 11c. Unified Autonomous Lab, Three.js 3D Studio, MCP Bridge & Blind Holdout Safety Check
const policyTxt = fs.readFileSync(path.join(SRC, "agent_platform", "policy_engine.js"), "utf8");
const appJsx = fs.readFileSync(path.join(CLIENT_SRC, "App.jsx"), "utf8");
const studioJsx = fs.readFileSync(path.join(CLIENT_SRC, "engineering", "EngineeringStudioCanvas.jsx"), "utf8");
assert(
  serverTxt.includes("requireOperatorAuth") &&
    serverTxt.includes("isAllowedOrigin") &&
    serverTxt.includes("mintSseEventToken") &&
    serverTxt.includes("/api/engineering/tasks/:taskId/events") &&
    serverTxt.includes("/api/engineering/tasks/:taskId/approve") &&
    serverTxt.includes("/api/engineering/tasks/:taskId/pause") &&
    serverTxt.includes("/api/engineering/tasks/:taskId/resume") &&
    serverTxt.includes("/api/mcp/tools") &&
    patcherTxt.includes("authorizePatchServiceCall") &&
    policyTxt.includes("PROTECTED_CRITICAL_PATHS") &&
    worldJsx.includes("EventSource") &&
    worldJsx.includes("EngineeringStudioCanvas") &&
    !worldJsx.includes("<input") &&
    !worldJsx.includes("<form") &&
    !appJsx.includes("AI ENG") &&
    studioJsx.includes("@react-three/fiber") &&
    studioJsx.includes("WebGLErrorBoundary") &&
    studioJsx.includes("Studio2DFallback") &&
    fs.existsSync(path.join(SRC, "mcp", "trading_agent_mcp.js")) &&
    fs.existsSync(path.join(SRC, "agent_platform", "data_store", "json_shard_store.js")) &&
    fs.existsSync(path.join(SRC, "agent_platform", "data_store", "champion_manager.js")) &&
    fs.existsSync(path.join(SRC, "agent_platform", "data_store", "dataset_versioner.js")) &&
    fs.existsSync(path.join(SRC, "agent_platform", "tools", "ml_bridge.js")) &&
    fs.existsSync(path.join(SRC, "agent_platform", "tools", "git_release_tools.js")) &&
    fs.existsSync(path.join(SRC, "workforce", "agent_registry.js")) &&
    fs.existsSync(path.join(SRC, "workforce", "chief_orchestrator.js")) &&
    fs.existsSync(path.join(ROOT, "..", "ml_service", "trainer.py")) &&
    fs.existsSync(path.join(ROOT, "..", "ml_service", "app.py")) &&
    fs.existsSync(path.join(ROOT, "client", "src", "__tests__", "Studio.test.jsx")) &&
    fs.existsSync(path.join(ROOT, "tests", "engineering_agent.test.mjs")),
  "Unified Autonomous Lab + 3D R3F Studio + MCP + Blind Holdout + Zero Human Input Policy",
  "single-LAB-tab + zero-input + auth-all-routes + SSE-token + MCP-server + multi-JSON-shards + R3F-3D-studio"
);

// 12. Client Vite build check (skipped via --no-vite during fast self-patch verification)
if (process.argv.includes("--no-vite")) {
  console.log("SKIP | React client Vite build (--no-vite)");
} else {
  let buildOk = false;
  try {
    execSync("npm run build", { cwd: path.join(ROOT, "client"), stdio: "pipe" });
    buildOk = true;
  } catch {
    buildOk = false;
  }
  assert(buildOk, "React client Vite build", "nse-dashboard/client");
}

if (warnings.length) {
  console.log("=== STRATEGY WARNINGS (non-fatal) ===");
  for (const w of warnings) console.log(`WARN | ${w}`);
}
console.log(`\nAUDIT_SUMMARY: ${passed} PASS / ${failed} FAIL / ${warnings.length} WARN`);
process.exit(failed > 0 ? 1 : 0);
