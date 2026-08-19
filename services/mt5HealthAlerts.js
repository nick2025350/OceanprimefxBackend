// Backend/services/mt5HealthAlerts.js
//
// Proactive "the MT5 websocket feed is down" alerting — emails a fixed
// address directly instead of going through the in-app notification system,
// so it doesn't depend on anyone being logged in or on that pipeline itself
// being healthy.
//
// Debounced by design: WS connections blip for benign reasons (a deploy on
// the upstream side, a brief network hiccup) and reconnect within a few
// seconds, so we only alert once a manager has failed several consecutive
// reconnect attempts in a row (i.e. it's been down for a while, not just
// one dropped frame), and only once per outage — not on every retry, and
// not once per feed either (account + trade share one debounce window, so
// a shared outage on both sends a single email, not two) — until it
// recovers, at which point we send a single "back up" email too.
const sendEmail = require("../utils/sendEmail");

const ALERT_RECIPIENT = "tamannars0809@gmail.com";

// consecutive failed reconnect attempts before we consider a manager
// "down" for alerting purposes (attempts 1,2,3 back off 2s/4s/8s, so this
// fires roughly 14s into a real outage — long enough to skip single blips)
const DOWN_ALERT_THRESHOLD = 3;

const ALERT_DEBOUNCE_MS = 60 * 1000;
let lastDownAlertAt = 0;
let lastRecoveredAlertAt = 0;

async function alertDown(_io, { feedLabel, managerIndex, lastError }) {
  try {
    const now = Date.now();
    if (now - lastDownAlertAt < ALERT_DEBOUNCE_MS) return;
    lastDownAlertAt = now;

    await sendEmail({
      to: ALERT_RECIPIENT,
      subject: "⚠️ MT5 down",
      html: `
        <p>MT5 is currently down. Live balances may be temporarily out of date until it reconnects.</p>
        <ul>
          <li><strong>Feed:</strong> ${feedLabel}</li>
          <li><strong>Manager index:</strong> ${managerIndex}</li>
          <li><strong>Failed after:</strong> ${DOWN_ALERT_THRESHOLD}+ consecutive reconnect attempts</li>
          ${lastError ? `<li><strong>Last error:</strong> ${lastError}</li>` : ""}
          <li><strong>Time:</strong> ${new Date().toISOString()}</li>
        </ul>
      `,
    });
  } catch (err) {
    console.error("mt5HealthAlerts: failed to send 'down' email -", err.message);
  }
}

async function alertRecovered(_io, { feedLabel, managerIndex, downForMs }) {
  try {
    const now = Date.now();
    if (now - lastRecoveredAlertAt < ALERT_DEBOUNCE_MS) return;
    lastRecoveredAlertAt = now;

    const downForSec = Math.round(downForMs / 1000);

    await sendEmail({
      to: ALERT_RECIPIENT,
      subject: "✅ MT5 back up",
      html: `
        <p>MT5 is back up and reconnected.</p>
        <ul>
          <li><strong>Feed:</strong> ${feedLabel}</li>
          <li><strong>Manager index:</strong> ${managerIndex}</li>
          <li><strong>Was down for:</strong> ~${downForSec}s</li>
          <li><strong>Time:</strong> ${new Date().toISOString()}</li>
        </ul>
      `,
    });
  } catch (err) {
    console.error("mt5HealthAlerts: failed to send 'recovered' email -", err.message);
  }
}

module.exports = { DOWN_ALERT_THRESHOLD, alertDown, alertRecovered };
