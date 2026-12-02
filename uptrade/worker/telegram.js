/* Uptrade — Telegram support bot. Gives customers an instant reply (a welcome, or their order's
   live status) the moment they message, and alerts you via alert.js for anything it can't answer
   itself so a human can reply personally in the same chat. It is NOT a conversational AI — it
   only recognizes a small, fixed set of inputs (/start, /help, an order reference) and otherwise
   says a person will follow up, honestly, rather than pretending to understand.

   Setup (see worker/README.md's "Telegram support bot" section for the full walkthrough):
     1. Create the bot with @BotFather on Telegram, get its token.
     2. wrangler secret put TELEGRAM_BOT_TOKEN
     3. wrangler secret put TELEGRAM_WEBHOOK_SECRET   (any long random string you pick yourself)
     4. Register the webhook once (from your own machine, never from inside this code):
        curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
          -d "url=https://<your-worker>.workers.dev/webhook/telegram" \
          -d "secret_token=<the same TELEGRAM_WEBHOOK_SECRET>" */

export function telegramApiUrl(env, method) {
  return "https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method;
}

export async function sendTelegramMessage(env, chatId, text) {
  await fetch(telegramApiUrl(env, "sendMessage"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: text, disable_web_page_preview: true })
  });
}

/* Telegram sends this exact header on every webhook delivery once a secret_token was set on
   setWebhook — this is Telegram's own authenticity check, not something Uptrade invented
   (see https://core.telegram.org/bots/api#setwebhook). Constant-time-ish via a length check
   first is unnecessary here since there's no sub-byte timing concern worth it for a single
   string-equality header compare, but a plain === is still fine: this just rejects obviously
   wrong callers, same spirit as the Morapay webhook signature check elsewhere in this project. */
export function verifyTelegramSecret(req, env) {
  if (!env.TELEGRAM_WEBHOOK_SECRET) return false;
  return req.headers.get("x-telegram-bot-api-secret-token") === env.TELEGRAM_WEBHOOK_SECRET;
}

/* Recognizes a buy (UPT-) or sell (UPS-) order reference anywhere in a message, case-insensitive
   — customers often paste "my order UPT-AB12CD hasn't arrived" rather than just the bare code. */
export function findOrderReference(text) {
  var m = String(text || "").toUpperCase().match(/\b(UPT|UPS)-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}\b/);
  if (!m) return null;
  return { kind: m[1] === "UPT" ? "order" : "sell", id: m[0] };
}

export var WELCOME_TEXT =
  "Hi, welcome to Uptrade! 👋\n\n" +
  "Send me your order reference (looks like UPT-AB12CD or UPS-AB12CD) and I'll check its status instantly.\n\n" +
  "For anything else, just describe what's up — a real person will reply here shortly.";

export var HELP_TEXT =
  "Here's what I can help with:\n" +
  "• Paste your order reference (UPT-... for a buy, UPS-... for a sell) to get its live status.\n" +
  "• Anything else — just message us and a team member will reply here.";

export function fallbackText() {
  return "Thanks for your message! A team member will reply here shortly.";
}

/* Short, plain-text status summaries for a Telegram message — deliberately not the full detail
   the web status pages show, just enough to answer "where's my order" fast. */
export function describeOrderStatus(order) {
  if (!order) return "I couldn't find an order with that reference. Double-check it, or it may be more than a day old.";
  var lines = ["Order " + order.id + ": " + order.status.replace(/_/g, " ") + "."];
  if (order.status === "pending_payment") lines.push("Still waiting for payment.");
  if (order.status === "sent") lines.push("Sent" + (order.txid ? " (Morapay ref " + order.txid + ")" : "") + ".");
  if (order.status === "kept") lines.push("Credited to the balance.");
  if (order.status === "awaiting_manual_payout") lines.push("Payment's in, a team member is finishing this one by hand — shouldn't be long.");
  if (order.status === "expired") lines.push("This quote expired unpaid. Start a new order from the site for a fresh rate.");
  return lines.join(" ");
}
export function describeSellOrderStatus(order) {
  if (!order) return "I couldn't find a sell order with that reference. Double-check it, or it may be more than a day old.";
  var lines = ["Sell order " + order.id + ": " + order.status.replace(/_/g, " ") + "."];
  if (order.status === "awaiting_deposit") lines.push("Waiting for your crypto deposit at the address we gave you.");
  if (order.status === "paid_out") lines.push("Paid out" + (order.payoutTxid ? " (Morapay ref " + order.payoutTxid + ")" : "") + ".");
  if (order.status === "awaiting_manual_payout") lines.push("Deposit's in, a team member is finishing this one by hand — shouldn't be long.");
  if (order.status === "expired") lines.push("The deposit window expired. Start a new sell order from the site for a fresh quote.");
  return lines.join(" ");
}
