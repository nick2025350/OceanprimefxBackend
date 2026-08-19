// Backend/services/mt5HealthAlerts.js
//
// Proactive "the MT5 websocket feed is down" alerting for admins/superadmins.
// Without this, a dead connection just retries forever in the PM2 logs
// (see mt5AccountWebSocketService.js's reconnect loop) — nobody finds out
// until they happen to notice stale balances and go dig through logs.
//
// Debounced by design: WS connections blip for benign reasons (a deploy on
// the upstream side, a brief network hiccup) and reconnect within a few
// seconds, so we only alert once a manager has failed several consecutive
// reconnect attempts in a row (i.e. it's been down for a while, not just
// one dropped frame), and only once per outage — not on every retry, and
// not once per feed either (account + trade share one debounce window) —
// until it recovers, at which point we send a single "back up" notification.
const User = require("../models/User");
const NotificationService = require("./notificationService");

// consecutive failed reconnect attempts before we consider a manager
// "down" for alerting purposes (attempts 1,2,3 back off 2s/4s/8s, so this
// fires roughly 14s into a real outage — long enough to skip single blips)
const DOWN_ALERT_THRESHOLD = 3;

let cachedRecipientIds = null;
let cachedRecipientsAt = 0;
const RECIPIENT_CACHE_MS = 5 * 60 * 1000;

// The account feed and trade feed are two separate WS connections to the
// same upstream host, so a real outage there takes both down within
// moments of each other. The alert text no longer says which feed it was,
// so without this a single outage would read as two duplicate "MT5 down"
// notifications. One shared debounce window across both feeds instead.
const ALERT_DEBOUNCE_MS = 60 * 1000;
let lastDownAlertAt = 0;
let lastRecoveredAlertAt = 0;

async function getAlertRecipientIds() {
  const now = Date.now();
  if (cachedRecipientIds && now - cachedRecipientsAt < RECIPIENT_CACHE_MS) {
    return cachedRecipientIds;
  }
  const admins = await User.find({ role: { $in: ["admin", "superadmin"] } })
    .select("_id")
    .lean();
  cachedRecipientIds = admins.map((a) => a._id);
  cachedRecipientsAt = now;
  return cachedRecipientIds;
}

async function alertDown(io, { feedLabel, managerIndex, lastError }) {
  try {
    const now = Date.now();
    if (now - lastDownAlertAt < ALERT_DEBOUNCE_MS) return;
    lastDownAlertAt = now;

    const recipients = await getAlertRecipientIds();
    if (recipients.length === 0) return;

    const notificationService = new NotificationService(io);
    await notificationService.createNotification({
      recipients,
      title: `⚠️ MT5 down`,
      message: `MT5 is currently down. Live balances may be temporarily out of date until it reconnects.`,
      type: "system_alert",
      priority: "urgent",
      // kept internally for debugging/filtering — not surfaced in the title/message
      data: { feedLabel, managerIndex, lastError, status: "down" },
      sendEmail: true,
    });
  } catch (err) {
    console.error("mt5HealthAlerts: failed to send 'down' alert -", err.message);
  }
}

async function alertRecovered(io, { feedLabel, managerIndex, downForMs }) {
  try {
    const now = Date.now();
    if (now - lastRecoveredAlertAt < ALERT_DEBOUNCE_MS) return;
    lastRecoveredAlertAt = now;

    const recipients = await getAlertRecipientIds();
    if (recipients.length === 0) return;

    const downForSec = Math.round(downForMs / 1000);
    const notificationService = new NotificationService(io);
    await notificationService.createNotification({
      recipients,
      title: `✅ MT5 back up`,
      message: `MT5 is back up and reconnected (was down for ~${downForSec}s).`,
      type: "system_alert",
      priority: "medium",
      // kept internally for debugging/filtering — not surfaced in the title/message
      data: { feedLabel, managerIndex, status: "recovered", downForMs },
      sendEmail: false,
    });
  } catch (err) {
    console.error("mt5HealthAlerts: failed to send 'recovered' alert -", err.message);
  }
}

module.exports = { DOWN_ALERT_THRESHOLD, alertDown, alertRecovered };
