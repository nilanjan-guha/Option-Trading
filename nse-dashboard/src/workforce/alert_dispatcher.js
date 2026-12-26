/**
 * External Trade & System Alert Dispatcher (src/workforce/alert_dispatcher.js)
 *
 * Safely delivers advisory trade alerts via optional Telegram Bot or HTTPS Webhook.
 * NEVER logs or exposes raw bot tokens or webhook URLs.
 * Gracefully degrades to DRY_RUN_NO_CHANNEL when credentials are not configured.
 */

const _alertHistory = [];
const _dedupeMap = new Map();
const HISTORY_CAP = 40;
let _sentCount = 0;

function readChannels() {
  const tgToken = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const tgChat = String(process.env.TELEGRAM_CHAT_ID || "").trim();
  const webhookRaw = String(process.env.ALERT_WEBHOOK_URL || "").trim();
  let webhookUrl = null;
  if (webhookRaw) {
    try {
      const parsed = new URL(webhookRaw);
      if (parsed.protocol === "https:") webhookUrl = parsed.toString();
    } catch { webhookUrl = null; }
  }
  return {
    telegramConfigured: Boolean(tgToken && tgChat),
    webhookConfigured: Boolean(webhookUrl),
    tgToken,
    tgChat,
    webhookUrl,
  };
}

export function getAlertChannelStatus() {
  const ch = readChannels();
  return {
    telegramConfigured: ch.telegramConfigured,
    webhookConfigured: ch.webhookConfigured,
    anyConfigured: ch.telegramConfigured || ch.webhookConfigured,
    sentCount: _sentCount,
    recentAlerts: _alertHistory.slice(0, 12),
  };
}

function recordAlert(entry) {
  _alertHistory.unshift(entry);
  if (_alertHistory.length > HISTORY_CAP) _alertHistory.length = HISTORY_CAP;
  return entry;
}

export async function dispatchTradeAlert({
  title = "NSE AI Alert",
  body = "",
  symbol = "",
  action = "",
  severity = "INFO",
  dedupeKey = "",
  dedupeWindowMs = 300_000,
  dryRun = false,
} = {}) {
  const nowMs = Date.now();
  const cleanKey = String(dedupeKey || "").trim();
  if (cleanKey && dedupeWindowMs > 0) {
    const prev = _dedupeMap.get(cleanKey) || 0;
    if (nowMs - prev < dedupeWindowMs) {
      return {
        ok: true,
        status: "DEDUPED",
        deduped: true,
        channels: [],
      };
    }
  }

  const ch = readChannels();
  const cleanTitle = String(title || "NSE AI Alert").slice(0, 120);
  const cleanBody = String(body || "").slice(0, 800);
  const text = `[NSE AI Desk · Advisory/Paper Only]\n${cleanTitle}\n${cleanBody}`.trim();
  const results = [];

  if (dryRun || (!ch.telegramConfigured && !ch.webhookConfigured)) {
    if (cleanKey) _dedupeMap.set(cleanKey, nowMs);
    const rec = recordAlert({
      ts: new Date(nowMs).toISOString(),
      title: cleanTitle,
      symbol: String(symbol || "").toUpperCase(),
      action: String(action || "").toUpperCase(),
      severity: String(severity || "INFO").toUpperCase(),
      status: dryRun ? "DRY_RUN" : "DRY_RUN_NO_CHANNEL",
      channels: [],
    });
    return { ok: true, status: rec.status, delivered: false, channels: [], alert: rec };
  }

  if (ch.telegramConfigured) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${ch.tgToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: ch.tgChat, text, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(5000),
      });
      results.push({ channel: "telegram", ok: res.ok, httpStatus: res.status });
    } catch (err) {
      results.push({ channel: "telegram", ok: false, error: err?.name || "fetch_failed" });
    }
  }

  if (ch.webhookConfigured) {
    try {
      const res = await fetch(ch.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: text,
          text,
          symbol: String(symbol || "").toUpperCase(),
          action: String(action || "").toUpperCase(),
          severity: String(severity || "INFO").toUpperCase(),
          advisoryOnly: true,
        }),
        signal: AbortSignal.timeout(5000),
      });
      results.push({ channel: "webhook", ok: res.ok, httpStatus: res.status });
    } catch (err) {
      results.push({ channel: "webhook", ok: false, error: err?.name || "fetch_failed" });
    }
  }

  const anyOk = results.some((r) => r.ok);
  if (anyOk) {
    _sentCount += 1;
    if (cleanKey) _dedupeMap.set(cleanKey, nowMs);
  }

  const rec = recordAlert({
    ts: new Date(nowMs).toISOString(),
    title: cleanTitle,
    symbol: String(symbol || "").toUpperCase(),
    action: String(action || "").toUpperCase(),
    severity: String(severity || "INFO").toUpperCase(),
    status: anyOk ? "DELIVERED" : "FAILED",
    channels: results.map((r) => ({ channel: r.channel, ok: r.ok })),
  });

  return { ok: anyOk, status: rec.status, delivered: anyOk, channels: results, alert: rec };
}
