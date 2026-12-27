/**
 * Exchange-Specific Session Calendars & Timezone Clocks (src/session_calendars.js)
 *
 * Ensures Indian market timings (IST) are NEVER applied to US or UK markets.
 * Every window is expressed in minutes since midnight in the exchange's local timezone.
 */

export const EXCHANGE_CALENDARS = {
  NSE_BSE: {
    id: "NSE_BSE",
    label: "NSE / BSE (India)",
    timezone: "Asia/Kolkata",
    openMin: 9 * 60 + 15,         // 09:15 IST
    closeMin: 15 * 60 + 30,       // 15:30 IST
    orbStartMin: 9 * 60 + 15,     // 09:15–09:45 IST
    orbEndMin: 9 * 60 + 45,
    lunchStartMin: 11 * 60 + 30,  // 11:30–13:00 IST
    lunchEndMin: 13 * 60,
    closingStartMin: 14 * 60 + 30,// 14:30–15:00 IST
    closingEndMin: 15 * 60,
    killzones: [
      { name: "OPEN_KILLZONE", startMin: 9 * 60 + 20, endMin: 11 * 60 + 15 },
      { name: "POWER_HOUR", startMin: 13 * 60 + 45, endMin: 15 * 60 + 5 },
    ],
    silverBullets: [
      { name: "AM_SILVER_BULLET", startMin: 10 * 60, endMin: 11 * 60 },
      { name: "PM_SILVER_BULLET", startMin: 14 * 60, endMin: 15 * 60 },
    ],
  },
  US_EQUITY: {
    id: "US_EQUITY",
    label: "NYSE / NASDAQ (US)",
    timezone: "America/New_York",
    openMin: 9 * 60 + 30,         // 09:30 ET
    closeMin: 16 * 60,            // 16:00 ET
    orbStartMin: 9 * 60 + 30,     // 09:30–10:00 ET
    orbEndMin: 10 * 60,
    lunchStartMin: 12 * 60,       // 12:00–13:30 ET
    lunchEndMin: 13 * 60 + 30,
    closingStartMin: 15 * 60,     // 15:00–15:30 ET
    closingEndMin: 15 * 60 + 30,
    killzones: [
      { name: "NY_AM", startMin: 9 * 60 + 30, endMin: 11 * 60 },
      { name: "NY_PM", startMin: 13 * 60 + 30, endMin: 15 * 60 + 30 },
    ],
    silverBullets: [
      { name: "NY_AM_SB", startMin: 10 * 60, endMin: 11 * 60 },
      { name: "NY_PM_SB", startMin: 14 * 60, endMin: 15 * 60 },
    ],
  },
  UK_LSE: {
    id: "UK_LSE",
    label: "LSE (London)",
    timezone: "Europe/London",
    openMin: 8 * 60,              // 08:00 London
    closeMin: 16 * 60 + 30,       // 16:30 London
    orbStartMin: 8 * 60,          // 08:00–08:30 London
    orbEndMin: 8 * 60 + 30,
    lunchStartMin: 12 * 60,       // 12:00–13:30 London
    lunchEndMin: 13 * 60 + 30,
    closingStartMin: 15 * 60 + 30,// 15:30–16:00 London
    closingEndMin: 16 * 60,
    killzones: [
      { name: "LONDON_OPEN", startMin: 8 * 60, endMin: 10 * 60 + 30 },
      { name: "LONDON_CLOSE", startMin: 15 * 60, endMin: 16 * 60 + 30 },
    ],
    silverBullets: [
      { name: "LONDON_SB", startMin: 8 * 60, endMin: 9 * 60 },
    ],
  },
};

export function getExchangeCalendar(market = "NSE_BSE") {
  const key = String(market || "NSE_BSE").toUpperCase();
  if (key.includes("US") || key.includes("NY") || key.includes("NASDAQ")) return EXCHANGE_CALENDARS.US_EQUITY;
  if (key.includes("UK") || key.includes("LSE") || key.includes("LONDON")) return EXCHANGE_CALENDARS.UK_LSE;
  return EXCHANGE_CALENDARS.NSE_BSE;
}

const _fmtCache = new Map();
function getFormatter(tz) {
  if (!_fmtCache.has(tz)) {
    _fmtCache.set(
      tz,
      new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        weekday: "short",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    );
  }
  return _fmtCache.get(tz);
}

/**
 * Convert a timestamp (ISO string or epoch ms) into exchange-local date/minutes.
 */
export function getLocalSessionClock(ts, market = "NSE_BSE", { holidays = null } = {}) {
  const cal = getExchangeCalendar(market);
  const date = ts instanceof Date ? ts : new Date(ts);
  if (!Number.isFinite(date.getTime())) {
    return { valid: false, dateKey: "UNKNOWN", monthKey: "UNKNOWN", hour: 0, minute: 0, minutes: -1, timezone: cal.timezone, inSession: false, isWeekend: false, isHoliday: false, sessionBucket: "UNKNOWN", inKillzone: false, inSilverBullet: false };
  }
  const parts = getFormatter(cal.timezone).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value || "00";
  const weekday = get("weekday");
  const isWeekend = weekday === "Sat" || weekday === "Sun";
  const year = get("year");
  const month = get("month");
  const day = get("day");
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0;
  const minute = Number(get("minute"));
  const minutes = hour * 60 + minute;
  const dateKey = `${year}-${month}-${day}`;
  const monthKey = `${year}-${month}`;
  const isHoliday = Boolean(holidays && (holidays instanceof Set ? holidays.has(dateKey) : Array.isArray(holidays) && holidays.includes(dateKey)));
  const inSession = !isWeekend && !isHoliday && minutes >= cal.openMin && minutes <= cal.closeMin;
  const inOrb = inSession && minutes >= cal.orbStartMin && minutes < cal.orbEndMin;
  const inLunch = inSession && minutes >= cal.lunchStartMin && minutes < cal.lunchEndMin;
  const inClosing = inSession && minutes >= cal.closingStartMin && minutes <= cal.closingEndMin;
  const inKillzone = inSession && cal.killzones.some((z) => minutes >= z.startMin && minutes <= z.endMin);
  const inSilverBullet = inSession && cal.silverBullets.some((z) => minutes >= z.startMin && minutes <= z.endMin);
  const sessionBucket = !inSession
    ? "OFF_HOURS"
    : inOrb
      ? "OPENING_RANGE"
      : inLunch
        ? "LUNCH"
        : inClosing
          ? "CLOSING_RANGE"
          : minutes < cal.lunchStartMin
            ? "MORNING"
            : minutes < cal.closingStartMin
              ? "AFTERNOON"
              : "POST_CLOSING";

  return {
    valid: true,
    calendarId: cal.id,
    timezone: cal.timezone,
    weekday,
    isWeekend,
    isHoliday,
    dateKey,
    monthKey,
    hour,
    minute,
    minutes,
    inSession,
    inOrb,
    inLunch,
    inClosing,
    inKillzone,
    inSilverBullet,
    sessionBucket,
    isNearClose: inSession && minutes >= cal.closeMin - 5,
  };
}
