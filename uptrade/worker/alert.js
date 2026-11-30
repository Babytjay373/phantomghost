/* Uptrade — wakes you up. Posts a plain-text push notification via ntfy.sh (free, no signup: pick a
   topic name, install the ntfy app or subscribe at ntfy.sh/<topic> in a browser, and you're done).
   Swap the URL for Telegram/Slack/Discord webhooks later if you prefer — same one-line POST. */
export async function alert(env, title, message, priority) {
  if (!env.ALERT_URL) return;   // not configured yet — fails silently so a missing alert never blocks an order
  try {
    await fetch(env.ALERT_URL, {
      method: "POST",
      headers: { "Title": title, "Priority": priority || "default", "Content-Type": "text/plain; charset=utf-8" },
      body: message
    });
  } catch (e) { /* never let a failed notification break order processing */ }
}
