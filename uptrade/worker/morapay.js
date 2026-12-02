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
  var secretDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secretKey));
  var sig = await hmacSha256HexWithRawKey(new Uint8Array(secretDigest), payload);
  return { "Morapay-Key": publicKey, "Morapay-Timestamp": ts, "Morapay-Signature": "v1=" + sig };
}

export async function call(env, method, pathWithQuery, body, extraHeaders) {
  var rawBody = body ? JSON.stringify(body) : "";
  var headers = await signRequest(env.MORAPAY_PUBLIC_KEY, env.MORAPAY_SECRET_KEY, method, pathWithQuery, rawBody);
  headers["Content-Type"] = "application/json";
  Object.assign(headers, extraHeaders || {});
  var res = await fetch((env.MORAPAY_BASE || "https://api.morapay.io") + pathWithQuery, { method: method, headers: headers, body: rawBody || undefined });
  var json = await res.json().catch(function () { return null; });
  if (!res.ok || !json || json.error) {
    var msg = (json && json.error && json.error.message) || ("Morapay " + method + " " + pathWithQuery + " failed with " + res.status);
    var err = new Error(msg); err.status = res.status; err.body = json; throw err;
  }
  return json.data;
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

/* ── checkout: this is what actually collects the customer's full, marked-up payment ── */
export function createCheckout(env, amount, currency, reference, expiresInSeconds) {
  return call(env, "POST", "/v2/checkouts", { amount: { amount: amount, currency: currency }, reference: reference, expires_in_seconds: expiresInSeconds || 900 });
}
export function getCheckout(env, id) { return call(env, "GET", "/v2/checkouts/" + encodeURIComponent(id)); }

/* ── webhook verification: HMAC-SHA256 of the raw body, hex, prefixed "sha256=".
   Deliberately a DIFFERENT key derivation than signRequest() above: the webhook endpoint secret
   is used directly as the HMAC key here, per docs.morapay.io/developer-tools/webhooks.md, whereas
   request signing pre-hashes the API secret key first. Don't "simplify" these to match each other. ── */
export async function verifyMorapayWebhook(rawBody, signatureHeader, secret) {
  if (!signatureHeader) return false;
  var provided = String(signatureHeader).replace(/^sha256=/i, "").trim();
  var expected = await hmacSha256HexWithRawKey(new TextEncoder().encode(secret), rawBody);
  if (provided.length !== expected.length) return false;
  var diff = 0;
  for (var i = 0; i < provided.length; i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
