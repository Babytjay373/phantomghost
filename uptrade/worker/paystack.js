/* Uptrade — Paystack webhook verification and event parsing.
   Docs: https://paystack.com/docs/payments/webhooks/  (signature scheme: HMAC-SHA512 of the raw body, hex-encoded) */

export async function hmacSha512Hex(secret, message) {
  var key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  var sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.prototype.map.call(new Uint8Array(sig), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
}

/* Constant-time-ish compare (good enough in a Worker: both strings are fixed-length hex). */
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* rawBody: the exact request body text (verify BEFORE JSON.parse — Paystack signs the raw bytes).
   signatureHeader: the "x-paystack-signature" header value. */
export async function verifyPaystackSignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader) return false;
  var expected = await hmacSha512Hex(secret, rawBody);
  return safeEqual(expected, signatureHeader);
}

/* Pulls out what we need from a "charge.success" event. Paystack amounts are in the currency's
   smallest unit (pesewas for GHS), so divide by 100 to get the major unit. */
export function parseChargeSuccess(event) {
  if (!event || event.event !== "charge.success") return null;
  var d = event.data || {};
  if (d.status !== "success") return null;
  return {
    reference: d.reference,
    amountMajor: typeof d.amount === "number" ? d.amount / 100 : NaN,
    currency: d.currency,
    paidAt: d.paid_at || null
  };
}
