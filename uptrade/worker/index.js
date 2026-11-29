/* Uptrade — worker entry point. Routes:
     GET  /rates             live buy rates (unchanged — see rates.js)
     POST /order              create an order, lock a quote, return payment instructions
     GET  /order/:id          poll an order's status (for the buy page to show progress)
     POST /webhook/paystack   Paystack calls this when a Mobile Money payment succeeds

   Env vars/secrets this needs beyond rates.js's own (see wrangler.toml and worker/README.md):
     ORDERS (KV namespace binding)        — stores orders, keyed by id
     PAYSTACK_SECRET_KEY (secret)         — your Paystack secret key, used to verify webhook signatures
     AUTO_CAP_USD (var, default "30")     — orders at or below this are paid out with no human involved
     PAYOUT_SERVICE_URL / PAYOUT_SHARED_SECRET (secrets) — see payout-client.js and ../payout-service/
     ALERT_URL (var or secret)            — see alert.js
*/
import { getRates } from "./rates.js";
import { validateOrder, newOrder, isExpired } from "./orders.js";
import { verifyPaystackSignature, parseChargeSuccess } from "./paystack.js";
import { requestPayout } from "./payout-client.js";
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
  await env.ORDERS.put(order.id, JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });   // keep a day for support lookups
  await alert(env, "New order " + order.id, order.usd + " USD of " + order.coin.toUpperCase() + " -> pay " + order.fiat + " " + order.fiatAmount + ", ref " + order.id, "default");
  return json({
    id: order.id, payReference: order.id, payAmount: order.fiatAmount, payCurrency: order.fiat,
    coin: order.coin, coinQty: order.coinQty, expiresAt: order.expiresAt, status: order.status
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
  return json({ id: order.id, status: order.status, coin: order.coin, coinQty: order.coinQty, payAmount: order.fiatAmount, payCurrency: order.fiat, txid: order.txid || null }, 200, cors(env));
}

async function handlePaystackWebhook(req, env) {
  var rawBody = await req.text();
  var sigHeader = req.headers.get("x-paystack-signature");
  if (!env.PAYSTACK_SECRET_KEY || !(await verifyPaystackSignature(rawBody, sigHeader, env.PAYSTACK_SECRET_KEY))) {
    return new Response("invalid signature", { status: 401 });
  }
  var event;
  try { event = JSON.parse(rawBody); } catch (e) { return new Response("bad json", { status: 400 }); }
  var paid = parseChargeSuccess(event);
  if (!paid) return new Response("ignored", { status: 200 });   // not an event we act on

  var raw = await env.ORDERS.get(paid.reference);
  if (!raw) { await alert(env, "Unmatched payment", "Paystack reference " + paid.reference + " paid " + paid.amountMajor + " " + paid.currency + " but no matching order exists.", "high"); return new Response("no matching order", { status: 200 }); }
  var order = JSON.parse(raw);
  if (order.status !== "pending_payment") return new Response("already handled", { status: 200 });
  if (isExpired(order)) { await alert(env, "Late payment on expired order", order.id + " paid after its rate expired. Review and send manually.", "high"); order.status = "awaiting_manual_payout"; await env.ORDERS.put(order.id, JSON.stringify(order)); return new Response("ok", { status: 200 }); }
  if (Math.abs(paid.amountMajor - order.fiatAmount) > Math.max(0.5, order.fiatAmount * 0.01)) {
    order.status = "awaiting_manual_payout";
    await env.ORDERS.put(order.id, JSON.stringify(order));
    await alert(env, "Amount mismatch on " + order.id, "Expected " + order.fiatAmount + " " + order.fiat + ", got " + paid.amountMajor + " " + paid.currency + ". Review and send manually.", "high");
    return new Response("ok", { status: 200 });
  }

  order.status = "paid";
  if (order.autoEligible) {
    var payout = await requestPayout(env, order);
    if (payout.ok) {
      order.status = "sent"; order.txid = payout.txid;
      await alert(env, "Sent " + order.coin.toUpperCase() + " for " + order.id, "Paid, auto-sent to " + order.wallet + (payout.txid ? " (tx " + payout.txid + ")" : "") + ". No action needed.", "default");
    } else {
      order.status = "awaiting_manual_payout";
      await alert(env, "Auto-payout failed for " + order.id, "Paid but automatic send failed: " + payout.error + ". Send " + order.coinQty + " " + order.coin.toUpperCase() + " to " + order.wallet + " by hand.", "urgent");
    }
  } else {
    order.status = "awaiting_manual_payout";
    await alert(env, "Payment confirmed for " + order.id, "Above the auto-send cap. Send " + order.coinQty + " " + order.coin.toUpperCase() + " to " + order.wallet + " when you're up.", "high");
  }
  await env.ORDERS.put(order.id, JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });
  return new Response("ok", { status: 200 });
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    var url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/rates") return handleRates(req, env, ctx);
    if (req.method === "POST" && url.pathname === "/order") return handleCreateOrder(req, env);
    var m = url.pathname.match(/^\/order\/([A-Za-z0-9-]+)$/);
    if (req.method === "GET" && m) return handleGetOrder(m[1], env);
    if (req.method === "POST" && url.pathname === "/webhook/paystack") return handlePaystackWebhook(req, env);
    return json({ error: "Not found" }, 404, cors(env));
  }
};
