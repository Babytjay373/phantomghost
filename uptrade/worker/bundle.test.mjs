/* Integration test for the Worker's routing + order lifecycle, with a fake KV store and a mocked
   Morapay/Bybit network. Exercises the real handlers in index.js end to end — not just the pure
   functions orders.js/morapay.js already test in isolation. */
import assert from "node:assert";
import crypto from "node:crypto";
import worker from "./bundle.js";

/* ── fake Workers KV ── */
function fakeKV() {
  var store = new Map();
  return {
    get: async function (k) { return store.has(k) ? store.get(k) : null; },
    put: async function (k, v) { store.set(k, v); },
    _store: store
  };
}

var WEBHOOK_SECRET = "whsec_test";
var env = {
  FIAT: "GHS", MARGIN_PCT: "0.5", MIN_ORDER: "10", TOP_N: "5",
  MIN_USD: "3", MAX_USD: "500", AUTO_CAP_USD: "30",
  ALLOWED_ORIGIN: "https://uptrade.test",
  BYBIT_KEY: "k", BYBIT_SECRET: "s",
  MORAPAY_PUBLIC_KEY: "pk_test_x", MORAPAY_SECRET_KEY: "sk_test_x", MORAPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
  ORDERS: fakeKV()
};
var ctx = { waitUntil: function () {} };

var checkouts = {}, buyBehavior = "succeed";   // tests flip this to exercise failure paths
globalThis.fetch = async function (url, opt) {
  var u = String(url);
  if (u.includes("/market/tickers")) return { ok: true, json: async () => ({ result: { list: [{ lastPrice: "97000" }] } }) };
  if (opt && opt.body && JSON.parse(opt.body).tokenId) {   // Bybit P2P ad fetch
    var b = JSON.parse(opt.body);
    if (b.tokenId !== "USDT") return { ok: true, json: async () => ({ result: { items: [] } }) };
    var items = [0, 1, 2, 3, 4].map(function (i) { return { price: (14.6 + 0.01 * i).toFixed(2), maxAmount: "99999" }; });
    return { ok: true, json: async () => ({ result: { items: items } }) };
  }
  if (u.endsWith("/v2/checkouts")) {
    var id = "sess_" + Math.random().toString(36).slice(2);
    checkouts[id] = true;
    return { ok: true, json: async () => ({ data: { session_id: id, session_secret: "cs_" + id, status: "OPEN" }, meta: { request_id: "req_1" } }) };
  }
  if (u.endsWith("/v2/quotes")) {
    return { ok: true, json: async () => ({ data: { quote_id: "qte_test1", direction: "buy", pay: JSON.parse(opt.body).pay, receive: { amount: "1.00", currency: "USDT" }, rate: "1" }, meta: { request_id: "req_2" } }) };
  }
  if (u.endsWith("/v2/buys")) {
    if (buyBehavior === "network_error") throw new Error("network down");
    if (buyBehavior === "pending") return { ok: true, json: async () => ({ data: { id: "buy_1", status: "pending", direction: "buy", reference: "r", provider: "p", pay: { amount: "1", currency: "GHS" }, receive: { amount: "1", currency: "USDT" } }, meta: { request_id: "req_3" } }) };
    return { ok: true, json: async () => ({ data: { id: "buy_ok_1", status: "succeeded", direction: "buy", reference: "r", provider: "p", pay: { amount: "1", currency: "GHS" }, receive: { amount: "1", currency: "USDT" } }, meta: { request_id: "req_3" } }) };
  }
  throw new Error("unexpected fetch to " + u);
};

function req(method, path, body, headers) {
  return new Request("https://worker.test" + path, { method: method, body: body, headers: headers || {} });
}
function morapayWebhookBody(reference, status) {
  return JSON.stringify({ id: "evt_1", type: "checkout.completed", data: { merchantReference: reference, checkoutSessionId: "sess_x", status: status } });
}
function sign(body) { return "sha256=" + crypto.createHmac("sha256", WEBHOOK_SECRET).update(body, "utf8").digest("hex"); }

var usdtEvmWallet = "0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb0";

/* ── happy path: order -> paid webhook -> auto-sent ── */
{
  var createRes = await worker.fetch(req("POST", "/order", JSON.stringify({ coin: "usdt", usd: "20", wallet: usdtEvmWallet, contact: "a@b.com" })), env, ctx);
  assert.equal(createRes.status, 200);
  var created = await createRes.json();
  assert.ok(created.id && created.morapaySessionId && created.morapaySessionSecret, "order create must return a Morapay checkout session for the buy page to use");
  assert.ok(created.payAmount > 0);

  var getRes1 = await worker.fetch(req("GET", "/order/" + created.id), env, ctx);
  assert.equal((await getRes1.json()).status, "pending_payment");

  var body = morapayWebhookBody(created.id, "COMPLETED");
  var whRes = await worker.fetch(req("POST", "/webhook/morapay", body, { "morapay-signature": sign(body) }), env, ctx);
  assert.equal(whRes.status, 200);

  var getRes2 = await worker.fetch(req("GET", "/order/" + created.id), env, ctx);
  var final = await getRes2.json();
  assert.equal(final.status, "sent", "a $20 USDT order is under the $30 cap, so it should auto-send");
  assert.equal(final.txid, "buy_ok_1");
  console.log("happy path (auto-send) passed");
}

/* ── wrong webhook signature must be rejected, not silently accepted ── */
{
  var createRes = await worker.fetch(req("POST", "/order", JSON.stringify({ coin: "usdt", usd: "20", wallet: usdtEvmWallet, contact: "a@b.com" })), env, ctx);
  var created = await createRes.json();
  var body = morapayWebhookBody(created.id, "COMPLETED");
  var whRes = await worker.fetch(req("POST", "/webhook/morapay", body, { "morapay-signature": "sha256=" + "00".repeat(32) }), env, ctx);
  assert.equal(whRes.status, 401);
  var check = await (await worker.fetch(req("GET", "/order/" + created.id), env, ctx)).json();
  assert.equal(check.status, "pending_payment", "a forged webhook must not move the order forward");
  console.log("forged webhook signature rejected");
}

/* ── over the auto-cap: confirmed but sent manually, not auto ── */
{
  var createRes = await worker.fetch(req("POST", "/order", JSON.stringify({ coin: "usdt", usd: "100", wallet: usdtEvmWallet, contact: "a@b.com" })), env, ctx);
  var created = await createRes.json();
  var body = morapayWebhookBody(created.id, "COMPLETED");
  await worker.fetch(req("POST", "/webhook/morapay", body, { "morapay-signature": sign(body) }), env, ctx);
  var check = await (await worker.fetch(req("GET", "/order/" + created.id), env, ctx)).json();
  assert.equal(check.status, "awaiting_manual_payout", "$100 is over the $30 cap");
  console.log("over-cap order correctly falls back to manual payout");
}

/* ── auto-send attempt fails (Morapay buy errors) -> falls back to manual, never silently lost ── */
{
  buyBehavior = "network_error";
  var createRes = await worker.fetch(req("POST", "/order", JSON.stringify({ coin: "usdt", usd: "20", wallet: usdtEvmWallet, contact: "a@b.com" })), env, ctx);
  var created = await createRes.json();
  var body = morapayWebhookBody(created.id, "COMPLETED");
  var whRes = await worker.fetch(req("POST", "/webhook/morapay", body, { "morapay-signature": sign(body) }), env, ctx);
  assert.equal(whRes.status, 200, "the webhook call itself must still succeed even when the auto-send fails");
  var check = await (await worker.fetch(req("GET", "/order/" + created.id), env, ctx)).json();
  assert.equal(check.status, "awaiting_manual_payout", "a failed auto-send must fall back to manual, not stay stuck or silently lose the order");
  buyBehavior = "succeed";
  console.log("failed auto-send correctly falls back to manual payout");
}

/* ── a buy that comes back 'pending' (not yet confirmed) must not be reported as sent ── */
{
  buyBehavior = "pending";
  var createRes = await worker.fetch(req("POST", "/order", JSON.stringify({ coin: "usdt", usd: "20", wallet: usdtEvmWallet, contact: "a@b.com" })), env, ctx);
  var created = await createRes.json();
  var body = morapayWebhookBody(created.id, "COMPLETED");
  await worker.fetch(req("POST", "/webhook/morapay", body, { "morapay-signature": sign(body) }), env, ctx);
  var check = await (await worker.fetch(req("GET", "/order/" + created.id), env, ctx)).json();
  assert.equal(check.status, "awaiting_manual_payout", "a 'pending' buy status must not be reported to the customer as sent");
  buyBehavior = "succeed";
  console.log("pending (unconfirmed) buy correctly treated as not-yet-sent");
}

/* ── webhook redelivery is idempotent: second COMPLETED event for an already-sent order is a no-op ── */
{
  var createRes = await worker.fetch(req("POST", "/order", JSON.stringify({ coin: "usdt", usd: "20", wallet: usdtEvmWallet, contact: "a@b.com" })), env, ctx);
  var created = await createRes.json();
  var body = morapayWebhookBody(created.id, "COMPLETED");
  await worker.fetch(req("POST", "/webhook/morapay", body, { "morapay-signature": sign(body) }), env, ctx);
  var after1 = await (await worker.fetch(req("GET", "/order/" + created.id), env, ctx)).json();
  assert.equal(after1.status, "sent");
  var whRes2 = await worker.fetch(req("POST", "/webhook/morapay", body, { "morapay-signature": sign(body) }), env, ctx);
  assert.equal(whRes2.status, 200);
  var after2 = await (await worker.fetch(req("GET", "/order/" + created.id), env, ctx)).json();
  assert.equal(after2.txid, after1.txid, "a redelivered webhook must not re-trigger a second send");
  console.log("redelivered webhook is idempotent");
}

/* ── rejections: bad coin, LTC no longer orderable, unknown route ── */
{
  var r1 = await worker.fetch(req("POST", "/order", JSON.stringify({ coin: "ltc", usd: "20", wallet: "LcW9Rnv7QaKoqvJBAWvv3YQAXsuUU3EWVG", contact: "a@b.com" })), env, ctx);
  assert.equal(r1.status, 400, "LTC must be refused at order creation, not just at payout time");
  var r2 = await worker.fetch(req("GET", "/nope"), env, ctx);
  assert.equal(r2.status, 404);
  console.log("LTC and unknown-route rejections correct");
}

console.log("all index.js integration tests passed");
