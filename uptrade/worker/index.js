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
import { validateSellOrder, checkSellBounds, newSellOrder, isSellExpired } from "./sell.js";
import { getGiftcardRates, validateGiftcardOrder, newGiftcardOrder } from "./giftcards.js";
import { createCheckout, createQuote, createBuy, createCryptoCollection, createSell, createRecipient, createPayout, verifyMorapayWebhook } from "./morapay.js";
import { startKycSession, readKycSession } from "./kyc.js";
import { makeAccountKey, parseBalance, emptyBalance, creditBalance, debitBalance, convertBalance, isKycApproved } from "./ledger.js";
import { alert } from "./alert.js";
import { verifyTelegramSecret, sendTelegramMessage, findOrderReference, describeOrderStatus, describeSellOrderStatus, WELCOME_TEXT, HELP_TEXT, fallbackText } from "./telegram.js";

function balanceKey(accountKey) { return "bal:" + accountKey; }
async function readBalance(env, accountKey) { return parseBalance(await env.ORDERS.get(balanceKey(accountKey))); }
async function writeBalance(env, accountKey, balance) { await env.ORDERS.put(balanceKey(accountKey), JSON.stringify(balance)); }

/* Pulls the account key out of "Authorization: Bearer <key>" — see the routing block below for why
   this replaced putting the key in the URL. Trims so a stray space from a copy-paste doesn't turn
   into "account key not found" instead of a clear 401. */
function bearerKey(req) {
  var h = req.headers.get("authorization") || "";
  var m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}

function cors(env) { return { "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Vary": "Origin" }; }

/* Basic per-IP abuse throttle, backed by the same ORDERS KV namespace (a fixed-size window counter
   under "rl:<bucket>:<ip>", expiring itself via expirationTtl — no separate KV binding needed).
   KV reads/writes aren't atomic, so two requests landing in the same instant can both slip through
   as the window resets; that's an acceptable gap for abuse mitigation, not a security boundary.
   Exists specifically so GET /order/:id and GET /sell-order/:id (unauthenticated, return the
   Morapay session secret and payment details) can't be scraped by brute-force ID guessing. */
async function rateLimited(env, req, bucket, limit, windowSeconds) {
  var ip = req.headers.get("cf-connecting-ip") || "unknown";
  var key = "rl:" + bucket + ":" + ip;
  var raw = await env.ORDERS.get(key);
  var count = raw ? parseInt(raw, 10) || 0 : 0;
  if (count >= limit) return true;
  await env.ORDERS.put(key, String(count + 1), { expirationTtl: windowSeconds });
  return false;
}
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
  if (v.keep || v.convertTo) {
    var orderKycBalance = await readBalance(env, v.accountKey);
    if (!isKycApproved(orderKycBalance)) return json({ error: "That account key hasn't completed KYC yet. Start at POST /kyc/start." }, 403, cors(env));
  }
  var rates;
  try { rates = await getRates(env); } catch (e) { return json({ error: "Rates unavailable right now, try again shortly." }, 503, cors(env)); }
  var order = newOrder(v, rates, env);
  if (!order) return json({ error: "Could not price that coin right now." }, 503, cors(env));

  try {
    var checkout = await createCheckout(env, order.fiatAmount.toFixed(2), order.fiat, order.id, 900);
    order.morapaySessionId = checkout.session_id;
    order.morapaySessionSecret = checkout.session_secret;
  } catch (e) {
    // Morapay's own error messages are fixed catalog sentences, never secrets or stack traces
    // (confirmed from their docs), so e.message is always safe to log and alert on.
    console.error("createCheckout failed:", e.status, e.message, e.body);
    await alert(env, "Checkout creation failed", "Morapay rejected opening a Checkout for a new order: " + e.message + (e.status ? " (HTTP " + e.status + ")" : ""), "urgent");
    return json({ error: "Could not open a payment session right now, try again shortly." }, 503, cors(env));
  }

  await env.ORDERS.put(order.id, JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });   // keep a day for support lookups
  await alert(env, "New order " + order.id, order.usd + " USD of " + order.coin.toUpperCase() + " -> pay " + order.fiat + " " + order.fiatAmount + ", ref " + order.id, "default");
  return json({
    id: order.id, payReference: order.id, payAmount: order.fiatAmount, payCurrency: order.fiat,
    coin: order.coin, coinQty: order.coinQty, keep: order.keep, convertTo: order.convertTo, expiresAt: order.expiresAt, status: order.status,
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
    id: order.id, status: order.status, coin: order.coin, coinQty: order.coinQty, keep: order.keep, convertTo: order.convertTo,
    deliveredQty: order.deliveredQty || null, deliveredCoin: order.deliveredCoin || null,
    payAmount: order.fiatAmount, payCurrency: order.fiat, txid: order.txid || null,
    morapaySessionId: order.morapaySessionId, morapaySessionSecret: order.morapaySessionSecret
  }, 200, cors(env));
}

function sellKey(id) { return "sell:" + id; }

/* Creates a sell order: locks what the customer will be paid, opens a crypto-collection deposit
   address for them to send their coin to. Nothing is sold or paid out yet — that happens
   synchronously inside the webhook once the deposit is confirmed (handleCryptoCollectionEvent). */
async function handleCreateSellOrder(req, env) {
  var body;
  try { body = await req.json(); } catch (e) { return json({ error: "Bad request body." }, 400, cors(env)); }
  var v = validateSellOrder(body, { minUsd: parseFloat(env.MIN_USD || "3"), maxUsd: parseFloat(env.MAX_USD || "500") });
  if (!v.ok) return json({ error: v.error }, 400, cors(env));
  var rates;
  try { rates = await getRates(env); } catch (e) { return json({ error: "Rates unavailable right now, try again shortly." }, 503, cors(env)); }
  var bounds = checkSellBounds(v.coinAmt, v.coin, rates, v.minUsd, v.maxUsd);
  if (!bounds.ok) return json({ error: bounds.error }, 400, cors(env));
  var order = newSellOrder(v, rates, env);
  if (!order) return json({ error: "Could not price that coin right now." }, 503, cors(env));

  try {
    var collection = await createCryptoCollection(env, order.coinAmt.toFixed(6), order.coin.toUpperCase(), order.id, 3600);
    order.collectionId = collection.id;
    order.depositAddress = collection.deposit && collection.deposit.address;
    order.depositAmount = (collection.deposit && collection.deposit.amount) || order.coinAmt;
  } catch (e) {
    console.error("createCryptoCollection failed:", e.status, e.message, e.body);
    await alert(env, "Deposit address creation failed", "Morapay rejected opening a deposit address for a new sell order: " + e.message + (e.status ? " (HTTP " + e.status + ")" : ""), "urgent");
    return json({ error: "Could not open a deposit address right now, try again shortly." }, 503, cors(env));
  }

  await env.ORDERS.put(sellKey(order.id), JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });
  await alert(env, "New sell order " + order.id, order.coinAmt + " " + order.coin.toUpperCase() + " -> pay out " + order.fiat + " " + order.payoutFiatAmount + " via " + order.payoutMethod + ", ref " + order.id, "default");
  return json({
    id: order.id, status: order.status, coin: order.coin, coinAmt: order.coinAmt,
    depositAddress: order.depositAddress, depositAmount: order.depositAmount,
    payoutFiatAmount: order.payoutFiatAmount, payCurrency: order.fiat, expiresAt: order.expiresAt
  }, 200, cors(env));
}

async function handleGetSellOrder(id, env) {
  var raw = await env.ORDERS.get(sellKey(id));
  if (!raw) return json({ error: "Sell order not found." }, 404, cors(env));
  var order = JSON.parse(raw);
  if (order.status === "awaiting_deposit" && isSellExpired(order)) {
    order.status = "expired";
    await env.ORDERS.put(sellKey(id), JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });
  }
  return json({
    id: order.id, status: order.status, coin: order.coin, coinAmt: order.coinAmt,
    depositAddress: order.depositAddress, depositAmount: order.depositAmount,
    payoutFiatAmount: order.payoutFiatAmount, payCurrency: order.fiat,
    payoutTxid: order.payoutTxid || null
  }, 200, cors(env));
}

function giftcardKey(id) { return "gc:" + id; }

/* Gift cards: a customer sends us a card code and picks how to be paid (Mobile Money or USDT).
   Orders arrive as "awaiting_review" — a human checks the card, then marks it paid (see the
   operator notes in worker/README.md). Rates come from giftcards.js (manual table). */
async function handleCreateGiftcardOrder(req, env) {
  if (await rateLimited(env, req, "giftcard", 10, 300)) return json({ error: "Too many requests, slow down and try again shortly." }, 429, cors(env));
  var body;
  try { body = await req.json(); } catch (e) { return json({ error: "Bad request body." }, 400, cors(env)); }
  var v = validateGiftcardOrder(body);
  if (!v.ok) return json({ error: v.error }, 400, cors(env));
  var order = newGiftcardOrder(v, env);
  await env.ORDERS.put(giftcardKey(order.id), JSON.stringify(order), { expirationTtl: 60 * 60 * 24 * 30 });
  await alert(env, "New gift card order " + order.id, order.cardName + " $" + order.faceUsd + " -> pay " + order.payoutFiat + " " + order.payoutCurrency + " via " + order.payoutMethod + ". Contact: " + order.contact + ". Review in KV key gc:" + order.id + " (card code is stored there, not in this alert).", "default");
  return json({ id: order.id, status: order.status, card: order.card, cardName: order.cardName, faceUsd: order.faceUsd, rate: order.rate, payoutFiat: order.payoutFiat, payoutCurrency: order.payoutCurrency, payoutMethod: order.payoutMethod, createdAt: order.createdAt }, 200, cors(env));
}

async function handleGetGiftcardOrder(id, env) {
  var raw = await env.ORDERS.get(giftcardKey(id));
  if (!raw) return json({ error: "Gift card order not found." }, 404, cors(env));
  var o = JSON.parse(raw);
  return json({ id: o.id, status: o.status, card: o.card, cardName: o.cardName, faceUsd: o.faceUsd, rate: o.rate, payoutFiat: o.payoutFiat, payoutCurrency: o.payoutCurrency, payoutMethod: o.payoutMethod, createdAt: o.createdAt }, 200, cors(env));
}

/* Runs once the customer's crypto deposit is confirmed: sells it at Morapay's own rate (settling
   to Uptrade's own balance — see morapay.js's createSell comment on why that's unconfirmed but
   intended) and pays the customer the smaller, margin-adjusted amount locked at order time via a
   separate merchant payout. Mirrors attemptAutoSend's fail-safe shape: any failure here falls
   back to a manual alert with everything needed to finish it by hand, never a silent loss —
   the crypto is already safely in Uptrade's Morapay balance by the time this runs regardless of
   whether the rest of this function succeeds. */
async function handleCryptoCollectionEvent(data, env) {
  var reference = data && data.reference;
  if (!reference) return new Response("ignored", { status: 200 });
  var raw = await env.ORDERS.get(sellKey(reference));
  if (!raw) { await alert(env, "Unmatched crypto deposit", "Collection " + (data.id || "") + " (ref " + reference + ") has no matching sell order.", "high"); return new Response("no matching order", { status: 200 }); }
  var order = JSON.parse(raw);
  if (order.status !== "awaiting_deposit") return new Response("already handled", { status: 200 });   // idempotent: webhooks can be redelivered

  if (data.status === "expired") {
    order.status = "expired";
    await env.ORDERS.put(sellKey(order.id), JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });
    return new Response("ok", { status: 200 });
  }
  if (data.status === "underpaid" || data.status === "held") {
    order.status = "awaiting_manual_payout";
    await env.ORDERS.put(sellKey(order.id), JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });
    await alert(env, "Partial/held deposit for " + order.id, "Collection " + data.id + " came back '" + data.status + "' — review in the Morapay dashboard and sort out by hand.", "urgent");
    return new Response("ok", { status: 200 });
  }
  if (data.status !== "paid") return new Response("ignored", { status: 200 });   // still pending

  if (isSellExpired(order)) {
    order.status = "awaiting_manual_payout";
    await env.ORDERS.put(sellKey(order.id), JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });
    await alert(env, "Late deposit on expired sell order", order.id + " deposited after its payout quote expired. Review the rate and pay out manually.", "high");
    return new Response("ok", { status: 200 });
  }

  var netAmount = parseFloat(data.net_amount || data.received_amount || (data.amount && data.amount.amount));
  try {
    if (!isFinite(netAmount) || netAmount <= 0) throw new Error("no usable net amount on the collection");
    var quote = await createQuote(env, "sell", netAmount.toFixed(6), order.coin.toUpperCase(), order.fiat);
    var sell = await createSell(env, quote.quote_id, order.id + "-sell");
    if (sell.status !== "succeeded") throw new Error("Morapay sell created but not yet confirmed (status: " + sell.status + ")");

    // Field names inside `details` are inferred, not confirmed — see morapay.js's createRecipient comment.
    var recipientType, recipientDetails;
    if (order.payoutMethod === "bank") {
      recipientType = "bank";
      recipientDetails = { account_number: order.payoutDetails.accountNumber, bank_code: order.payoutDetails.bankCode };
    } else {
      recipientType = "momo";
      recipientDetails = { phone_number: order.payoutDetails.phoneNumber, network_provider: order.payoutDetails.carrier };
    }
    var recipient = await createRecipient(env, recipientType, order.fiat, recipientDetails, order.id + "-recipient");
    var payout = await createPayout(env, order.payoutFiatAmount.toFixed(2), order.fiat, recipient.id, order.id, order.id + "-payout");
    if (payout.status === "failed") throw new Error("Morapay payout failed (status: " + payout.status + ")");

    order.status = "paid_out"; order.payoutTxid = payout.id;
    await alert(env, "Paid out " + order.id, "Sold " + order.coinAmt + " " + order.coin.toUpperCase() + " and paid " + order.fiat + " " + order.payoutFiatAmount + " via " + order.payoutMethod + ". No action needed.", "default");
  } catch (e) {
    order.status = "awaiting_manual_payout";
    await alert(env, "Sell/payout failed for " + order.id, "Deposit confirmed (collection " + data.id + ", it's safely in your Morapay balance) but selling or paying out failed: " + e.message + ". Pay " + order.fiat + " " + order.payoutFiatAmount + " to " + JSON.stringify(order.payoutDetails) + " (" + order.payoutMethod + ") by hand.", "urgent");
  }
  await env.ORDERS.put(sellKey(order.id), JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });
  return new Response("ok", { status: 200 });
}

/* Attempts the hybrid-margin buy: Uptrade's own Morapay balance funds a buy for costFiatAmount
   (less than what the customer paid), sending the coin to the customer's wallet. Omits
   payment_method/phone_number on purpose — see morapay.js's createBuy comment for why, and why
   any failure here falls back to a manual alert rather than guessing.

   If order.convertTo is set, this buys THAT coin instead of order.coin, for the same
   costFiatAmount — Morapay's own rate for the swap is what the customer actually gets, so no
   extra conversion math is needed here. The quantity actually delivered comes back on the buy's
   own `receive` field; handleMorapayWebhook stores that for display since order.coinQty was
   priced in the original coin, not the delivered one. */
async function attemptAutoSend(env, order) {
  var sendCoin = order.convertTo || order.coin;
  var quote = await createQuote(env, "buy", order.costFiatAmount.toFixed(2), order.fiat, sendCoin.toUpperCase(), "mobile_money", "GH");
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
  // Crypto-collection events (the sell side's deposit confirmation) are a different resource
  // entirely from a Checkout/transaction completing — route on the documented `type` field
  // (confirmed from docs.morapay.io/developer-tools/webhooks.md) rather than guessing from shape.
  if (event && typeof event.type === "string" && event.type.indexOf("crypto_collection.") === 0) {
    return handleCryptoCollectionEvent(event.data, env);
  }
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
  var sendCoin = order.convertTo || order.coin;
  if (order.keep) {
    // Kept orders never trigger a Morapay buy — the coin (or its converted equivalent) is simply
    // credited to the customer's custodial balance. Uptrade's own Morapay fiat balance already
    // holds what backs this credit (the customer just paid it), so nothing needs to move, which
    // is also why a kept conversion is instant: it's bookkeeping, not a new Morapay call.
    var keepBalance = await readBalance(env, order.accountKey);
    var creditCoin = order.coin, creditQty = order.coinQty;
    if (order.convertTo) {
      try {
        var convRates = await getRates(env);
        var fromRef = convRates && convRates[order.coin] && convRates[order.coin].ref;
        var toRef = convRates && convRates[order.convertTo] && convRates[order.convertTo].ref;
        if (!isFinite(fromRef) || !isFinite(toRef) || !toRef) throw new Error("rate unavailable");
        creditCoin = order.convertTo; creditQty = (order.coinQty * fromRef) / toRef;
      } catch (e) {
        // Rates unavailable right now: credit the coin actually bought instead of guessing a
        // converted amount — never silently credit the wrong figure. Flag it so you can convert
        // it for the customer by hand if they expected the other coin.
        await alert(env, "Kept without converting for " + order.id, "Rates were unavailable, so " + order.coinQty + " " + order.coin.toUpperCase() + " was credited as-is instead of converted to " + order.convertTo.toUpperCase() + ". Convert it for them by hand if needed.", "high");
      }
    }
    await writeBalance(env, order.accountKey, creditBalance(keepBalance, creditCoin, creditQty));
    order.status = "kept"; order.deliveredCoin = creditCoin; order.deliveredQty = creditQty;
    await alert(env, "Kept " + creditCoin.toUpperCase() + " for " + order.id, "Paid, credited " + creditQty + " " + creditCoin.toUpperCase() + " to balance " + order.accountKey + ". No action needed.", "default");
  } else if (order.autoEligible) {
    try {
      var buy = await attemptAutoSend(env, order);
      order.status = "sent"; order.txid = buy.id;
      if (order.convertTo) { order.deliveredCoin = sendCoin; order.deliveredQty = buy.receive && buy.receive.amount; }
      await alert(env, "Sent " + sendCoin.toUpperCase() + " for " + order.id, "Paid, auto-sent to " + order.wallet + ". No action needed.", "default");
    } catch (e) {
      order.status = "awaiting_manual_payout";
      await alert(env, "Auto-send failed for " + order.id, "Paid but the automatic Morapay buy failed: " + e.message + ". " + manualSendInstruction(order, sendCoin, null) + " by hand.", "urgent");
    }
  } else {
    order.status = "awaiting_manual_payout";
    var estimate = null;
    if (order.convertTo) { try { estimate = await estimateConvertedQty(env, order, sendCoin); } catch (e) {} }
    await alert(env, "Payment confirmed for " + order.id, "Above the auto-send cap, or not an auto-eligible coin. " + manualSendInstruction(order, sendCoin, estimate) + " when you're up.", "high");
  }
  await env.ORDERS.put(order.id, JSON.stringify(order), { expirationTtl: 60 * 60 * 24 });
  return new Response("ok", { status: 200 });
}

/* For a converted order's manual-payout alert: an approximate quantity in the coin that's
   actually being sent, using Uptrade's own unmarked reference rates (same margin-free math as
   ledger.js's convertBalance) — just an estimate for whoever sends it by hand, since the real
   amount is whatever Morapay's own quote gives at send time. */
async function estimateConvertedQty(env, order, sendCoin) {
  var rates = await getRates(env);
  var fromRef = rates && rates[order.coin] && rates[order.coin].ref, toRef = rates && rates[sendCoin] && rates[sendCoin].ref;
  if (!isFinite(fromRef) || !isFinite(toRef) || !toRef) return null;
  return (order.coinQty * fromRef) / toRef;
}
function manualSendInstruction(order, sendCoin, estimate) {
  if (!order.convertTo) return "Send " + order.coinQty + " " + sendCoin.toUpperCase() + " to " + order.wallet;
  var qtyText = estimate ? ("~" + estimate) : "the equivalent of " + order.coinQty + " " + order.coin.toUpperCase();
  return "Convert and send " + qtyText + " " + sendCoin.toUpperCase() + " to " + order.wallet;
}

/* Mints a bare account key with no Morapay call at all — signing up for one should never depend
   on a third-party API being reachable. Verification (handleKycStart below) is a separate, later,
   explicit step, exactly as the FAQ already describes: no ID check needed until you actually need
   one (keep/convert, or a larger order). */
async function handleAccountCreate(req, env) {
  var body = {};
  try { body = await req.json(); } catch (e) { /* no body is fine */ }
  var accountKey = makeAccountKey();
  await writeBalance(env, accountKey, emptyBalance());
  return json({ accountKey: accountKey }, 200, cors(env));
}

/* Starts a Morapay-hosted KYC session for a new or existing account key. Morapay collects and
   checks the ID documents on its own hosted page — Uptrade only ever sees a session id and a
   status, never a document. Mints a fresh accountKey when none is given, so this is also how a
   customer gets one in the first place. */
async function handleKycStart(req, env) {
  var body;
  try { body = await req.json(); } catch (e) { return json({ error: "Bad request body." }, 400, cors(env)); }
  var email = String(body.email || "").trim();
  if (!email) return json({ error: "Email is required to start KYC." }, 400, cors(env));
  var accountKey = String(body.accountKey || "").trim() || makeAccountKey();
  var balance = await readBalance(env, accountKey);
  try {
    var session = await startKycSession(env, email);
    balance.kyc = { status: session.status || "pending", sessionId: session.sessionId };
    await writeBalance(env, accountKey, balance);
    return json({ accountKey: accountKey, status: balance.kyc.status, redirectUrl: session.redirectUrl }, 200, cors(env));
  } catch (e) {
    console.error("startKycSession failed:", e.status, e.message, e.body);
    await alert(env, "KYC session creation failed", "Morapay rejected starting a KYC session: " + e.message + (e.status ? " (HTTP " + e.status + ")" : ""), "urgent");
    return json({ error: "Could not start KYC right now, try again shortly." }, 503, cors(env));
  }
}

/* Polls Morapay for the latest status on an account key's KYC session and stores it. Call this
   from the order-status / account page after the customer returns from Morapay's hosted flow. */
async function handleKycStatus(accountKey, env) {
  var balance = await readBalance(env, accountKey);
  if (!balance.kyc.sessionId) return json({ error: "No KYC session for that account key." }, 404, cors(env));
  try {
    var session = await readKycSession(env, balance.kyc.sessionId);
    balance.kyc.status = session.status;
    await writeBalance(env, accountKey, balance);
    return json({ accountKey: accountKey, status: session.status, redirectUrl: session.redirectUrl }, 200, cors(env));
  } catch (e) {
    console.error("readKycSession failed:", e.status, e.message, e.body);
    await alert(env, "KYC status check failed", "Morapay rejected checking a KYC session's status: " + e.message + (e.status ? " (HTTP " + e.status + ")" : ""), "high");
    return json({ error: "Could not check KYC status right now, try again shortly." }, 503, cors(env));
  }
}

async function handleGetBalance(accountKey, env) {
  var balance = await readBalance(env, accountKey);
  return json({ accountKey: accountKey, usdt: balance.usdt, btc: balance.btc, kycStatus: balance.kyc.status }, 200, cors(env));
}

/* Internal, margin-free swap between coins already held — see ledger.js's convertBalance for why
   it's priced off the unmarked reference rate instead of the customer-facing buy rate. */
async function handleConvert(accountKey, req, env) {
  var body;
  try { body = await req.json(); } catch (e) { return json({ error: "Bad request body." }, 400, cors(env)); }
  var fromCoin = String(body.fromCoin || "").toLowerCase(), toCoin = String(body.toCoin || "").toLowerCase();
  var amount = parseFloat(body.amount);
  if (!isFinite(amount) || amount <= 0) return json({ error: "Bad amount." }, 400, cors(env));
  var balance = await readBalance(env, accountKey);
  if (!isKycApproved(balance)) return json({ error: "KYC not approved for that account key." }, 403, cors(env));
  var rates;
  try { rates = await getRates(env); } catch (e) { return json({ error: "Rates unavailable right now, try again shortly." }, 503, cors(env)); }
  var result = convertBalance(balance, fromCoin, toCoin, amount, rates);
  if (!result.ok) return json({ error: result.error }, 400, cors(env));
  await writeBalance(env, accountKey, result.balance);
  return json({ accountKey: accountKey, usdt: result.balance.usdt, btc: result.balance.btc, converted: result.toQty }, 200, cors(env));
}

/* Withdraws a held coin to an external wallet. Debits the balance FIRST, then performs the real
   Morapay buy (same hybrid-margin buy Morapay funds for an auto-send order, costed at the
   unmarked reference rate since the margin on this coin was already collected when it was
   bought) — if that buy fails, the debit is rolled back and nothing is lost. */
async function handleWithdraw(accountKey, req, env) {
  var body;
  try { body = await req.json(); } catch (e) { return json({ error: "Bad request body." }, 400, cors(env)); }
  var coin = String(body.coin || "").toLowerCase();
  var qty = parseFloat(body.qty);
  var wallet = String(body.wallet || "").trim();
  if (!wallet) return json({ error: "Wallet address required." }, 400, cors(env));
  var balance = await readBalance(env, accountKey);
  if (!isKycApproved(balance)) return json({ error: "KYC not approved for that account key." }, 403, cors(env));
  var debit = debitBalance(balance, coin, qty);
  if (!debit.ok) return json({ error: debit.error }, 400, cors(env));
  var rates;
  try { rates = await getRates(env); } catch (e) { return json({ error: "Rates unavailable right now, try again shortly." }, 503, cors(env)); }
  var refRate = rates && rates[coin] && rates[coin].ref;
  if (!isFinite(refRate)) return json({ error: "Rates unavailable for that coin right now." }, 503, cors(env));
  await writeBalance(env, accountKey, debit.balance);   // debit first, so a crash mid-buy can't double-spend
  try {
    var quote = await createQuote(env, "buy", (qty * refRate).toFixed(2), rates.fiat, coin.toUpperCase(), "mobile_money", "GH");
    var buy = await createBuy(env, quote.quote_id, wallet, accountKey + "-" + Date.now() + "-withdraw");
    if (buy.status !== "succeeded") throw new Error("Morapay buy created but not yet confirmed (status: " + buy.status + ")");
    await alert(env, "Withdrawal sent", qty + " " + coin.toUpperCase() + " sent to " + wallet + " for account " + accountKey + ".", "default");
    return json({ accountKey: accountKey, status: "sent", txid: buy.id }, 200, cors(env));
  } catch (e) {
    await writeBalance(env, accountKey, creditBalance(debit.balance, coin, qty));   // roll back the debit
    await alert(env, "Withdrawal failed", "Withdrawal of " + qty + " " + coin.toUpperCase() + " for " + accountKey + " to " + wallet + " failed and was rolled back: " + e.message, "urgent");
    return json({ error: "Withdrawal failed, your balance is unchanged. Try again shortly." }, 503, cors(env));
  }
}

/* Telegram support bot — see telegram.js's header comment for the full design and setup steps.
   Answers a fixed, small set of things instantly (a welcome, help text, an order's live status);
   anything else gets an honest "a person will reply" plus an alert so you actually do. */
async function handleTelegramWebhook(req, env) {
  if (!verifyTelegramSecret(req, env)) return new Response("invalid secret", { status: 401 });
  var update;
  try { update = await req.json(); } catch (e) { return new Response("bad json", { status: 400 }); }
  var message = update && update.message;
  var chatId = message && message.chat && message.chat.id;
  var text = (message && message.text) || "";
  if (!chatId) return new Response("ok", { status: 200 });   // non-message update (edited message, a reaction, etc.) — nothing to reply to

  try {
    if (/^\/start\b/.test(text)) {
      await sendTelegramMessage(env, chatId, WELCOME_TEXT);
    } else if (/^\/help\b/.test(text)) {
      await sendTelegramMessage(env, chatId, HELP_TEXT);
    } else {
      var ref = findOrderReference(text);
      if (ref && ref.kind === "order") {
        var raw = await env.ORDERS.get(ref.id);
        await sendTelegramMessage(env, chatId, describeOrderStatus(raw ? JSON.parse(raw) : null));
      } else if (ref && ref.kind === "sell") {
        var rawSell = await env.ORDERS.get(sellKey(ref.id));
        await sendTelegramMessage(env, chatId, describeSellOrderStatus(rawSell ? JSON.parse(rawSell) : null));
      } else {
        await sendTelegramMessage(env, chatId, fallbackText());
        await alert(env, "Telegram message needs a reply", "Chat " + chatId + (message.from && message.from.username ? " (@" + message.from.username + ")" : "") + ": " + text, "high");
      }
    }
  } catch (e) {
    await alert(env, "Telegram bot error", "Couldn't reply to chat " + chatId + ": " + e.message, "high");
  }
  return new Response("ok", { status: 200 });
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    var url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/rates") return handleRates(req, env, ctx);
    if (req.method === "GET" && url.pathname === "/giftcard-rates") return json(getGiftcardRates(env), 200, cors(env));
    if (req.method === "POST" && url.pathname === "/giftcard-order") return handleCreateGiftcardOrder(req, env);
    var gcm = url.pathname.match(/^\/giftcard-order\/(GC-[A-Z0-9]+)$/);
    if (req.method === "GET" && gcm) {
      if (await rateLimited(env, req, "gc-order", 30, 300)) return json({ error: "Too many requests, slow down and try again shortly." }, 429, cors(env));
      return handleGetGiftcardOrder(gcm[1], env);
    }
    if (req.method === "POST" && url.pathname === "/order") return handleCreateOrder(req, env);
    var m = url.pathname.match(/^\/order\/([A-Za-z0-9-]+)$/);
    if (req.method === "GET" && m) {
      if (await rateLimited(env, req, "order", 30, 300)) return json({ error: "Too many requests, slow down and try again shortly." }, 429, cors(env));
      return handleGetOrder(m[1], env);
    }
    if (req.method === "POST" && url.pathname === "/sell-order") return handleCreateSellOrder(req, env);
    var sm = url.pathname.match(/^\/sell-order\/([A-Za-z0-9-]+)$/);
    if (req.method === "GET" && sm) {
      if (await rateLimited(env, req, "sell-order", 30, 300)) return json({ error: "Too many requests, slow down and try again shortly." }, 429, cors(env));
      return handleGetSellOrder(sm[1], env);
    }
    if (req.method === "POST" && url.pathname === "/webhook/morapay") return handleMorapayWebhook(req, env);
    if (req.method === "POST" && url.pathname === "/webhook/telegram") return handleTelegramWebhook(req, env);
    if (req.method === "POST" && url.pathname === "/account/create") return handleAccountCreate(req, env);
    if (req.method === "POST" && url.pathname === "/kyc/start") return handleKycStart(req, env);
    /* account-key routes: the key is a bearer credential (it alone authorizes reading KYC status,
       reading a balance, converting it, and withdrawing real money), so it travels in the
       Authorization header, never in the URL — a URL ends up in Cloudflare/access logs in plain
       text, a header value normally doesn't. The old /kyc/:key and /balance/:key... path shape
       is intentionally gone, not just deprecated, so a leaked old link can't still work. */
    if (req.method === "GET" && url.pathname === "/kyc") {
      var kycKey = bearerKey(req);
      if (!kycKey) return json({ error: "Missing Authorization: Bearer <accountKey>." }, 401, cors(env));
      return handleKycStatus(kycKey, env);
    }
    if (req.method === "GET" && url.pathname === "/balance") {
      var balKey = bearerKey(req);
      if (!balKey) return json({ error: "Missing Authorization: Bearer <accountKey>." }, 401, cors(env));
      return handleGetBalance(balKey, env);
    }
    if (req.method === "POST" && url.pathname === "/balance/convert") {
      var convKey = bearerKey(req);
      if (!convKey) return json({ error: "Missing Authorization: Bearer <accountKey>." }, 401, cors(env));
      return handleConvert(convKey, req, env);
    }
    if (req.method === "POST" && url.pathname === "/balance/withdraw") {
      var wdKey = bearerKey(req);
      if (!wdKey) return json({ error: "Missing Authorization: Bearer <accountKey>." }, 401, cors(env));
      return handleWithdraw(wdKey, req, env);
    }
    return json({ error: "Not found" }, 404, cors(env));
  }
};
