/* Uptrade — worker entry point. Routes:
     GET  /rates             live buy rates (unchanged — see rates.js)
     POST /order             create an order: lock Uptrade's own quote, open a Morapay Checkout
                              for the customer's full (marked-up) payment, return pay instructions
                              plus the checkout session the buy page needs to actually collect it
     GET  /order/:id         poll an order's status (for the buy page to show progress)
     POST /webhook/morapay   Morapay calls this when a Checkout completes

   Hybrid margin design (see worker/README.md for the full writeup): the customer pays Uptrade's
   own Bybit-derived, margin-inclusive price via a Morapay Checkout (order.fiatAmount). Once that's
   confirmed, Uptrade's own Morapay balance funds a SEPARATE, smaller Morapay buy (order.costFiatAmount
   — the same price with Uptrade's margin stripped back out) to actually source and send the coin.
   The gap between the two is Uptrade's margin, and it only ever exists inside Uptrade's own Morapay
   balance — never a step the customer sees or pays twice for.

   Env vars/secrets this needs beyond rates.js's own (see wrangler.toml and worker/README.md):
     ORDERS (KV namespace binding)                      — stores orders, keyed by id
     MORAPAY_PUBLIC_KEY / MORAPAY_SECRET_KEY (secrets)  — your Morapay API key pair
     MORAPAY_WEBHOOK_SECRET (secret)                    — from the endpoint you create in the Morapay dashboard
     AUTO_CAP_USD (var, default "30")                   — orders at or below this, in USDT or BTC, auto-send
     ALERT_URL (var or secret)                          — see alert.js
*/
import { getRates } from "./rates.js";
import { validateOrder, newOrder, isExpired } from "./orders.js";
import { createCheckout, createQuote, createBuy, verifyMorapayWebhook, signRequest } from "./morapay.js";
import { alert } from "./alert.js";

function cors(env) { return { "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" }; }
function json(data, status, headers) { return new Response(JSON.stringify(data), { status: status || 200, headers: Object.assign({ "Content-Type": "application/json" }, headers || {}) }); }

async function handleRates(req, env, ctx) {
  var cache = caches.default, hit = await cache.match(req);
  if (hit) return hit;
  try {
    var data = await getRates(env);
    var res = json(data, 200, Object.assign({ "Cache-Control": "public, max-age=30" }, cors(env)));
    ctx.waitUntil(cache.put(req, res.clone()));
    return res;
  } catch (e) {
    return json({ error: "rates unavailable" }, 503, cors(env));
  }
}

async function handleCreateOrder(req, env) {
  var body;
  try { body = await req.json(); } catch (e) { return json({ error: "Bad request body." }, 400, cors(env)); }
  var v = validateOrder(body, { minUsd: parseFloat(env.MIN_USD || "3"), maxUsd: parseFloat(env.MAX_USD || "500") });
  if (!v.ok) return json({ error: v.error }, 400, cors(env));
  var rates;
  try { rates = await getRates(env); } catch (e) { return json({ error: "Rates unavailable right now, try again shortly." }, 503, cors(env)); }
  var order = newOrder(v, rates, env);
  if (!order) return json({ error: "Could not price that coin right now." }, 503, cors(env));

  try {
    var checkout = await createCheckout(env, order.fiatAmount.toFixed(2), order.fiat, order.id, 900);
    order.morapaySessionId = checkout.session_id;
    order.morapaySessionSecret = checkout.session_secret;
  } catch (e) {
    return json({ error: "Could not open a payment session right now, try again shortly.", debug: e.message, debugStatus: e.status, debugBody: e.body }, 503, cors(env));
  }

  await env.ORDERS.put(order.id, JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });   // keep a day for support lookups
  await alert(env, "New order " + order.id, order.usd + " USD of " + order.coin.toUpperCase() + " -> pay " + order.fiat + " " + order.fiatAmount + ", ref " + order.id, "default");
  return json({
    id: order.id, payReference: order.id, payAmount: order.fiatAmount, payCurrency: order.fiat,
    coin: order.coin, coinQty: order.coinQty, expiresAt: order.expiresAt, status: order.status,
    morapaySessionId: order.morapaySessionId, morapaySessionSecret: order.morapaySessionSecret
  }, 200, cors(env));
}

async function handleGetOrder(id, env) {
  var raw = await env.ORDERS.get(id);
  if (!raw) return json({ error: "Order not found." }, 404, cors(env));
  var order = JSON.parse(raw);
  if (order.status === "pending_payment" && isExpired(order)) {
    order.status = "expired";
    await env.ORDERS.put(id, JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });
  }
  return json({
    id: order.id, status: order.status, coin: order.coin, coinQty: order.coinQty,
    payAmount: order.fiatAmount, payCurrency: order.fiat, txid: order.txid || null,
    morapaySessionId: order.morapaySessionId, morapaySessionSecret: order.morapaySessionSecret
  }, 200, cors(env));
}

/* Attempts the hybrid-margin buy: Uptrade's own Morapay balance funds a buy for costFiatAmount
   (less than what the customer paid), sending the coin to the customer's wallet. Omits
   payment_method/phone_number on purpose — see morapay.js's createBuy comment for why, and why
   any failure here falls back to a manual alert rather than guessing. */
async function attemptAutoSend(env, order) {
  var quote = await createQuote(env, "buy", order.costFiatAmount.toFixed(2), order.fiat, order.coin.toUpperCase(), "mobile_money", "GH");
  var buy = await createBuy(env, quote.quote_id, order.wallet, order.id + "-buy");
  if (buy.status !== "succeeded") throw new Error("Morapay buy created but not yet confirmed (status: " + buy.status + ")");
  return buy;
}

async function handleMorapayWebhook(req, env) {
  var rawBody = await req.text();
  var sigHeader = req.headers.get("morapay-signature") || req.headers.get("Morapay-Signature");
  if (!env.MORAPAY_WEBHOOK_SECRET || !(await verifyMorapayWebhook(rawBody, sigHeader, env.MORAPAY_WEBHOOK_SECRET))) {
    return new Response("invalid signature", { status: 401 });
  }
  var event;
  try { event = JSON.parse(rawBody); } catch (e) { return new Response("bad json", { status: 400 }); }
  var data = event && event.data || {};
  var reference = data.merchantReference || data.reference;
  // Only act on a terminal, successful checkout state. The exact event `type` string for a
  // Checkout session (vs. the Payment Link example Morapay documents) isn't confirmed — matching
  // on status + reference instead of a specific `type` tolerates that until a real test event is seen.
  if (!reference || data.status !== "COMPLETED") return new Response("ignored", { status: 200 });

  var raw = await env.ORDERS.get(reference);
  if (!raw) { await alert(env, "Unmatched payment", "Morapay reference " + reference + " completed but no matching order exists.", "high"); return new Response("no matching order", { status: 200 }); }
  var order = JSON.parse(raw);
  if (order.status !== "pending_payment") return new Response("already handled", { status: 200 });   // idempotent: webhooks can be redelivered
  if (isExpired(order)) {
    order.status = "awaiting_manual_payout";
    await env.ORDERS.put(order.id, JSON.stringify(order));
    await alert(env, "Late payment on expired order", order.id + " paid after its rate expired. Review and send manually.", "high");
    return new Response("ok", { status: 200 });
  }

  // A Morapay Checkout session is created for one fixed amount, so there's no partial-payment /
  // amount-mismatch case to guard here the way a generic payment reference would need.
  if (order.autoEligible) {
    try {
      var buy = await attemptAutoSend(env, order);
      order.status = "sent"; order.txid = buy.id;
      await alert(env, "Sent " + order.coin.toUpperCase() + " for " + order.id, "Paid, auto-sent to " + order.wallet + ". No action needed.", "default");
    } catch (e) {
      order.status = "awaiting_manual_payout";
      await alert(env, "Auto-send failed for " + order.id, "Paid but the automatic Morapay buy failed: " + e.message + ". Send " + order.coinQty + " " + order.coin.toUpperCase() + " to " + order.wallet + " by hand.", "urgent");
    }
  } else {
    order.status = "awaiting_manual_payout";
    await alert(env, "Payment confirmed for " + order.id, "Above the auto-send cap, or not an auto-eligible coin. Send " + order.coinQty + " " + order.coin.toUpperCase() + " to " + order.wallet + " when you're up.", "high");
  }
  await env.ORDERS.put(order.id, JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });
  return new Response("ok", { status: 200 });
}

/* TEMPORARY — remove before launch. Tests three things separately: the unsigned health check
   (confirms the base URL/connectivity), a signed GET (simplest possible signed call), and what
   headers we actually computed, so we can see exactly where auth breaks down. */
async function handleMorapayDebug(env) {
  var base = env.MORAPAY_BASE || "https://api.morapay.io";
  var out = { base: base, hasPublicKey: !!env.MORAPAY_PUBLIC_KEY, hasSecretKey: !!env.MORAPAY_SECRET_KEY, publicKeyPrefix: (env.MORAPAY_PUBLIC_KEY || "").slice(0, 8) };
  try {
    var h = await fetch(base + "/v2/health");
    out.health = { status: h.status, body: await h.text() };
  } catch (e) { out.health = { error: e.message }; }
  try {
    var headers = await signRequest(env.MORAPAY_PUBLIC_KEY, env.MORAPAY_SECRET_KEY, "GET", "/v2/links", "");
    out.computedHeaders = { "Morapay-Key": headers["Morapay-Key"], "Morapay-Timestamp": headers["Morapay-Timestamp"], sigPrefix: headers["Morapay-Signature"].slice(0, 10) + "..." };
    var r = await fetch(base + "/v2/links", { headers: headers });
    out.signedCall = { status: r.status, body: await r.text() };
  } catch (e) { out.signedCall = { error: e.message }; }
  return json(out, 200, cors(env));
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    var url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/rates") return handleRates(req, env, ctx);
    if (req.method === "POST" && url.pathname === "/order") return handleCreateOrder(req, env);
    var m = url.pathname.match(/^\/order\/([A-Za-z0-9-]+)$/);
    if (req.method === "GET" && m) return handleGetOrder(m[1], env);
    if (req.method === "POST" && url.pathname === "/webhook/morapay") return handleMorapayWebhook(req, env);
    if (req.method === "GET" && url.pathname === "/debug/morapay") return handleMorapayDebug(env);   // TEMPORARY — remove before launch
    return json({ error: "Not found" }, 404, cors(env));
  }
};
