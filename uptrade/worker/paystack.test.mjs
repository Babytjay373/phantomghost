import assert from "node:assert";
import { verifyPaystackSignature, parseChargeSuccess } from "./paystack.js";

var secret = "sk_test_abcdef123456";
var body = '{"event":"charge.success","data":{"status":"success","reference":"UPT-ABC123","amount":5000,"currency":"GHS","paid_at":"2026-01-01T00:00:00.000Z"}}';
// computed independently with Node's crypto.createHmac('sha512', secret).update(body).digest('hex') — not via this file's own code
var knownGoodSignature = "c1d99194a4db922759b7d442998beb7402ab3257746cd0c66c26e8094b58dfb9be8f75c79131fb0cfbb99d6d2f6d6219e5437b6260a93a1514973f1e287e1245";

assert.equal(await verifyPaystackSignature(body, knownGoodSignature, secret), true, "a correctly-signed body must verify");
assert.equal(await verifyPaystackSignature(body, knownGoodSignature, "wrong-secret"), false, "wrong secret must fail");
assert.equal(await verifyPaystackSignature(body + "x", knownGoodSignature, secret), false, "tampered body must fail");
assert.equal(await verifyPaystackSignature(body, "", secret), false, "missing signature must fail");
assert.equal(await verifyPaystackSignature(body, null, secret), false, "null signature must fail");
assert.equal(await verifyPaystackSignature(body, knownGoodSignature.slice(0, -1) + "0", secret), false, "single flipped hex digit must fail");

var paid = parseChargeSuccess(JSON.parse(body));
assert.equal(paid.reference, "UPT-ABC123");
assert.equal(paid.amountMajor, 50, "5000 pesewas must become 50.00 GHS");
assert.equal(paid.currency, "GHS");

assert.equal(parseChargeSuccess({ event: "charge.failed", data: {} }), null, "non-success events are ignored");
assert.equal(parseChargeSuccess({ event: "charge.success", data: { status: "pending" } }), null, "non-success status is ignored even on a charge.success event");
assert.equal(parseChargeSuccess(null), null);

console.log("all paystack tests passed");
