/**
 * Market-Session-Aware Workforce Scheduler (src/workforce/scheduler.js)
 *
 * Replaces blind 25s heavy research churn with session-aware cadence based on IST market phase.
 */

export function getIstClockParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const weekday = parts.find((p) => p.type === "weekday")?.value || "Mon";
  const mins = hour * 60 + minute;
  const isWeekend = weekday === "Sat" || weekday === "Sun";
  return { hour, minute, mins, weekday, isWeekend };
}

export function getCurrentMarketSessionPlan(date = new Date()) {
  const { mins, weekday, isWeekend } = getIstClockParts(date);
  if (isWeekend) {
    return {
      session: "WEEKEND_LAB",
      label: "Weekend Research & Validation",
      strategyEvolutionMinIntervalMs: 10 * 60_000,
      focusRoles: ["STRATEGY_RESEARCHER", "BACKTEST_ENGINEER", "ML_SCIENTIST", "INDEPENDENT_VALIDATOR", "QA_SECURITY_REVIEWER"],
    };
  }
  if (mins >= 8 * 60 && mins < 9 * 60 + 15) {
    return {
      session: "PRE_OPEN",
      label: "Pre-Open Global Cues & Gap Research",
      strategyEvolutionMinIntervalMs: 5 * 60_000,
      focusRoles: ["MACRO_NEWS_ANALYST", "MARKET_ANALYST", "DATA_ENGINEER"],
    };
  }
  if (mins >= 9 * 60 + 15 && mins < 15 * 60 + 30) {
    return {
      session: "MARKET_HOURS",
      label: "Live Market Scan, Order Flow & 5m Candle Eval",
      strategyEvolutionMinIntervalMs: 5 * 60_000, // Keep live market CPU/LLM budget focused on real signals!
      focusRoles: ["MARKET_ANALYST", "OPTIONS_FLOW_ANALYST", "RISK_OFFICER", "SRE_MONITOR"],
    };
  }
  if (mins >= 15 * 60 + 30 && mins < 17 * 60 + 30) {
    return {
      session: "POST_CLOSE",
      label: "Post-Close FII/DII, OI & Trade Outcome Review",
      strategyEvolutionMinIntervalMs: 4 * 60_000,
      focusRoles: ["MACRO_NEWS_ANALYST", "RISK_OFFICER", "INDEPENDENT_VALIDATOR", "DATA_ENGINEER"],
    };
  }
  if (mins >= 17 * 60 + 30 && mins < 22 * 60) {
    return {
      session: "EVENING",
      label: "Evening Research, Backtesting & ML Validation",
      strategyEvolutionMinIntervalMs: 6 * 60_000,
      focusRoles: ["STRATEGY_RESEARCHER", "BACKTEST_ENGINEER", "ML_SCIENTIST", "INDEPENDENT_VALIDATOR"],
    };
  }
  return {
    session: "OVERNIGHT",
    label: "Overnight Historical Experiments & Code Health",
    strategyEvolutionMinIntervalMs: 10 * 60_000,
    focusRoles: ["ML_SCIENTIST", "BACKTEST_ENGINEER", "SOFTWARE_ARCHITECT", "QA_SECURITY_REVIEWER", "SRE_MONITOR"],
    weekday,
  };
}

export function shouldRunHeavyStrategyCycle({ lastRunMs = 0, force = false, nowMs = Date.now() } = {}) {
  if (force) return { run: true, reason: "forced" };
  const plan = getCurrentMarketSessionPlan(new Date(nowMs));
  const elapsed = nowMs - Number(lastRunMs || 0);
  if (elapsed >= plan.strategyEvolutionMinIntervalMs) {
    return { run: true, session: plan.session, reason: `interval elapsed (${Math.round(elapsed / 1000)}s)` };
  }
  return {
    run: false,
    session: plan.session,
    waitMs: plan.strategyEvolutionMinIntervalMs - elapsed,
    reason: `session ${plan.session} throttle active`,
  };
}
