import assert from "node:assert";
import { signRequest, verifyMorapayWebhook } from "./morapay.js";

// Request signing, checked against a signature computed independently with Node's crypto module
// (SHA256(secret) as 32 raw bytes, then HMAC-SHA256 over the canonical payload) — not via this
// file's own code. See morapay.js's header comment for the source algorithm.
var pk = "pk_test_example", sk = "sk_test_example";
var body = '{"direction":"buy","pay":{"amount":"100.00","currency":"GHS"},"receive_currency":"USDT","rail":"mobile_money","country":"GH"}';
var knownGoodSig = "f1a854c18a4864fc91eef1e6779afceb743b16aabc2ec7482ad23a93da9bf99d";

var fixedNow = 1731810000000;
var realNow = Date.now;
Date.now = function () { return fixedNow; };
try {
  var headers = await signRequest(pk, sk, "POST", "/v2/quotes", body);
  assert.equal(headers["Morapay-Key"], pk);
  assert.equal(headers["Morapay-Timestamp"], "1731810000");
  assert.equal(headers["Morapay-Signature"], "v1=" + knownGoodSig, "signature must match the independently-computed vector");

  // A different body, path, method or timestamp must all change the signature
  var h2 = await signRequest(pk, sk, "POST", "/v2/quotes", body + "x");
  assert.notEqual(h2["Morapay-Signature"], headers["Morapay-Signature"], "tampered body must change the signature");
  var h3 = await signRequest(pk, sk, "GET", "/v2/quotes", body);
  assert.notEqual(h3["Morapay-Signature"], headers["Morapay-Signature"], "method is part of the signed payload");
  var h4 = await signRequest(pk, sk, "POST", "/v2/buys", body);
  assert.notEqual(h4["Morapay-Signature"], headers["Morapay-Signature"], "path is part of the signed payload");
  var h5 = await signRequest(pk, "sk_test_wrong", "POST", "/v2/quotes", body);
  assert.notEqual(h5["Morapay-Signature"], headers["Morapay-Signature"], "wrong secret must change the signature");

  // GET/no-body request: body hash must be SHA-256 of the empty string
  var hGet = await signRequest(pk, sk, "GET", "/v2/keys", "");
  var crypto = await import("node:crypto");
  var ts2 = "1731810000";
  var expectedPayload = ts2 + ".GET./v2/keys." + crypto.createHash("sha256").update("", "utf8").digest("hex");
  var expectedKey = crypto.createHash("sha256").update(sk, "utf8").digest();
  var expectedSig = crypto.createHmac("sha256", expectedKey).update(expectedPayload, "utf8").digest("hex");
  assert.equal(hGet["Morapay-Signature"], "v1=" + expectedSig);
} finally { Date.now = realNow; }

console.log("request signing matches the independently-computed vector");

// Webhook verification: a DIFFERENT scheme (secret used directly as the HMAC key, no pre-hash)
var whSecret = "whsec_test_123";
var whBody = '{"id":"evt_01","type":"checkout.completed","data":{"merchantReference":"UPT-AB12CD","status":"COMPLETED"}}';
var crypto2 = await import("node:crypto");
var knownGoodWh = crypto2.createHmac("sha256", whSecret).update(whBody, "utf8").digest("hex");

assert.equal(await verifyMorapayWebhook(whBody, "sha256=" + knownGoodWh, whSecret), true);
assert.equal(await verifyMorapayWebhook(whBody, knownGoodWh, whSecret), true, "prefix is optional");
assert.equal(await verifyMorapayWebhook(whBody, "sha256=" + knownGoodWh, "wrong-secret"), false);
assert.equal(await verifyMorapayWebhook(whBody + "x", "sha256=" + knownGoodWh, whSecret), false);
assert.equal(await verifyMorapayWebhook(whBody, "", whSecret), false);
assert.equal(await verifyMorapayWebhook(whBody, null, whSecret), false);
assert.equal(await verifyMorapayWebhook(whBody, "sha256=" + knownGoodWh.slice(0, -1) + "0", whSecret), false, "single flipped hex digit must fail");

console.log("all morapay tests passed");
