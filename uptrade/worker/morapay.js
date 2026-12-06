/* Uptrade — Morapay v2 API client. Docs: https://docs.morapay.io/
   Auth: HMAC-SHA256 over "{ts}.{METHOD}.{pathWithQuery}.{sha256HexOfRawBody}", signed with
   SHA-256(secret) used as the raw 32-byte HMAC key (NOT the hex string of that digest — see
   https://docs.morapay.io/getting-started/authentication.md). This module is pure network glue;
   every function that doesn't need `fetch` is written so it can be unit tested without one. */

export async function sha256Hex(message) {
  var buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(message));
  return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
}

async function hmacSha256HexWithRawKey(keyBytes, message) {
  var key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  var sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.prototype.map.call(new Uint8Array(sig), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
}

/* Returns the three headers Morapay needs. pathWithQuery must match the wire request exactly,
   e.g. "/v2/links?page=1&limit=20" — no re-encoding after this is computed. */
export async function signRequest(publicKey, secretKey, method, pathWithQuery, rawBody) {
  rawBody = rawBody || "";
  var ts = String(Math.floor(Date.now() / 1000));
  var bodyHash = await sha256Hex(rawBody);
  var payload = ts + "." + method.toUpperCase() + "." + pathWithQuery + "." + bodyHash;
  var secretDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode((secretKey || "").trim()));
  var sig = await hmacSha256HexWithRawKey(new Uint8Array(secretDigest), payload);
  return { "Morapay-Key": (publicKey || "").trim(), "Morapay-Timestamp": ts, "Morapay-Signature": "v1=" + sig };
}

export async function call(env, method, pathWithQuery, body, extraHeaders) {
  var rawBody = body ? JSON.stringify(body) : "";
  var headers = await signRequest(env.MORAPAY_PUBLIC_KEY, env.MORAPAY_SECRET_KEY, method, pathWithQuery, rawBody);
  headers["Content-Type"] = "application/json";
  Object.assign(headers, extraHeaders || {});
  var res = await fetch((env.MORAPAY_BASE || "https://api.morapay.io") + pathWithQuery, { method: method, headers: headers, body: rawBody || undefined });
  var rawResponseText = res.ok ? "" : await res.clone().text().catch(function () { return ""; });
  var json = await res.json().catch(function () { return null; });
  if (!res.ok || !json || json.error) {
    var msg = errorMessage(json, res.status, method, pathWithQuery, rawResponseText);
    var err = new Error(msg); err.status = res.status; err.body = json; throw err;
  }
  return json.data;
}

/* Morapay's error shape isn't fully pinned down by their docs (object with .message, object with
   only .code, a bare string, or no `error` key at all on a non-2xx with a different body shape) —
   so this surfaces whatever's actually there instead of silently collapsing every case to the same
   generic "failed with 401" sentence, which was hiding the real reason from us during testing. */
function errorMessage(json, status, method, pathWithQuery, rawResponseText) {
  var e = json && json.error;
  var detail;
  if (e && typeof e === "object") detail = e.message || e.code || JSON.stringify(e);
  else if (typeof e === "string") detail = e;
  else if (json) detail = JSON.stringify(json);
  else if (rawResponseText) detail = rawResponseText.slice(0, 300);
  return "Morapay " + method + " " + pathWithQuery + " failed with " + status + (detail ? ": " + detail : "");
}

/* ── ramp: pricing the customer sees is still Uptrade's own Bybit+margin rate (orders.js).
   These calls only ever use Morapay's OWN rate for the smaller, un-marked-up "cost" amount Uptrade
   itself pays to source the coin — see worker/README.md for the hybrid-margin design. ── */
export function createQuote(env, direction, payAmount, payCurrency, receiveCurrency, rail, country) {
  var body = { direction: direction, pay: { amount: payAmount, currency: payCurrency }, receive_currency: receiveCurrency, rail: rail || "mobile_money" };
  if (country) body.country = country;
  if (env.MORAPAY_NETWORK_ASSET && env.MORAPAY_NETWORK_ASSET[receiveCurrency]) body.network_asset = env.MORAPAY_NETWORK_ASSET[receiveCurrency];
  return call(env, "POST", "/v2/quotes", body);
}

/* Intentionally omits payment_method/phone_number: per Morapay's schema those are optional on
   /v2/buys, and the customer has already paid in full via the Checkout step. This assumes an
   omitted payment_method draws from Uptrade's own settled Morapay balance rather than charging
   anyone again. THIS IS UNCONFIRMED — Morapay's docs don't state it either way. Test this exact
   call against TEST keys before relying on it; if it instead tries to collect from a payer, every
   auto-send will fail cleanly (see index.js) and fall back to a manual alert, never a silent
   double charge. */
export function createBuy(env, quoteId, destinationWallet, idempotencyKey) {
  return call(env, "POST", "/v2/buys", { quote_id: quoteId, destination_wallet: destinationWallet }, { "Idempotency-Key": idempotencyKey });
}

export function getBuy(env, id) { return call(env, "GET", "/v2/buys/" + encodeURIComponent(id)); }

/* ── sell side: a customer deposits crypto, Uptrade sells it and pays the customer out.
   See worker/README.md's "Sell crypto for cash" section for the full design and the open
   questions this leans on (same shape as createBuy's above: omitting a destination on createSell
   is UNCONFIRMED to settle to Uptrade's own balance rather than failing or going nowhere — test
   against TEST keys, and if it fails, the webhook handler falls back to a manual alert rather
   than guessing). ── */

/* A one-time deposit address for the customer to send their coin to. network is one of the
   collection networks Morapay documents: BASE, ETHEREUM, BNB, POLYGON, ARBITRUM, OPTIMISM,
   AVALANCHE — WHICH of these actually carries USDT is unconfirmed (their docs say collections
   accept "USDC or USDT" but the network enum doesn't call out which chain(s) support USDT
   specifically). env.MORAPAY_SELL_NETWORK lets this be set without a code change once known;
   defaults to ETHEREUM as the most conservative guess (USDT's original, most liquid chain). */
export function createCryptoCollection(env, amount, currency, reference, expiresInSeconds) {
  var body = { amount: { amount: amount, currency: currency }, network: env.MORAPAY_SELL_NETWORK || "ETHEREUM", reference: reference, expires_in_seconds: expiresInSeconds || 3600 };
  return call(env, "POST", "/v2/crypto-collections", body);
}
export function getCryptoCollection(env, id) { return call(env, "GET", "/v2/crypto-collections/" + encodeURIComponent(id)); }

/* Executes a sell at the quoted rate with NO destination fields — see the file header: this is
   meant to settle the proceeds into Uptrade's own Morapay balance, same unconfirmed mechanic as
   createBuy() above. */
export function createSell(env, quoteId, idempotencyKey) {
  return call(env, "POST", "/v2/sells", { quote_id: quoteId }, { "Idempotency-Key": idempotencyKey });
}

/* Saves the CUSTOMER's own payout destination (bank or mobile money) as a one-off recipient, so
   Uptrade can pay them the margin-adjusted amount via createPayout() below. The exact field names
   inside `details` are inferred from the plain fields /v2/sells itself accepts (account_number +
   bank_code for bank; phone_number + network_provider for mobile money) — /v2/recipients'
   `details` object is undocumented beyond "an object," so this is a best-effort guess, not a
   confirmed shape. Confirm against a real TEST response before relying on it. */
export function createRecipient(env, type, currency, details, idempotencyKey) {
  return call(env, "POST", "/v2/recipients", { type: type, currency: currency, details: details }, { "Idempotency-Key": idempotencyKey });
}

/* Pays out from Uptrade's OWN settled balance to a saved recipient — this is the step that
   actually sends the customer their (margin-adjusted) cash. */
export function createPayout(env, amount, currency, recipientId, reference, idempotencyKey) {
  return call(env, "POST", "/v2/payouts", { payout: { amount: amount, currency: currency }, recipient_id: recipientId, reference: reference }, { "Idempotency-Key": idempotencyKey });
}

/* ── checkout: this is what actually collects the customer's full, marked-up payment ── */
export function createCheckout(env, amount, currency, reference, expiresInSeconds) {
  return call(env, "POST", "/v2/checkouts", { amount: { amount: amount, currency: currency }, reference: reference, expires_in_seconds: expiresInSeconds || 900 });
}
export function getCheckout(env, id) { return call(env, "GET", "/v2/checkouts/" + encodeURIComponent(id)); }

/* ── webhook verification: HMAC-SHA256 of the raw body, hex, prefixed "sha256=".
   Deliberately a DIFFERENT key derivation than signRequest() above: the webhook endpoint secret
   is used directly as the HMAC key here, per docs.morapay.io/developer-tools/webhooks.md, whereas
   request signing pre-hashes the API secret key first. Don't "simplify" these to match each other. ── */
/* Shared by every webhook/secret check in this project (also used by telegram.js) so none of them
   is tempted to drift back to a plain === , which short-circuits on the first differing byte and
   leaks a (small but real) timing signal about how much of the secret a guess got right. */
export function constantTimeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyMorapayWebhook(rawBody, signatureHeader, secret) {
  if (!signatureHeader) return false;
  var provided = String(signatureHeader).replace(/^sha256=/i, "").trim();
  var expected = await hmacSha256HexWithRawKey(new TextEncoder().encode(secret), rawBody);
  return constantTimeEqual(provided, expected);
}
