import assert from "node:assert";
import { makeKycSessionId, startKycSession, readKycSession } from "./kyc.js";

assert.match(makeKycSessionId(), /^kyc_[a-z0-9]{20}$/);
assert.notEqual(makeKycSessionId(), makeKycSessionId());

var calls = [];
globalThis.fetch = async function (url, opt) {
  calls.push({ url: String(url), opt: opt });
  if (String(url).endsWith("/v2/kyc")) return { ok: true, json: async () => ({ data: { status: "pending", redirect_url: "https://kyc.morapay.test/x" }, meta: { request_id: "req_1" } }) };
  if (String(url).includes("/v2/kyc/")) return { ok: true, json: async () => ({ data: { status: "approved", redirect_url: null }, meta: { request_id: "req_2" } }) };
  throw new Error("unexpected fetch to " + url);
};
var env = { MORAPAY_PUBLIC_KEY: "pk_test", MORAPAY_SECRET_KEY: "sk_test", FIAT: "GHS" };

var started = await startKycSession(env, "a@b.com");
assert.match(started.sessionId, /^kyc_/);
assert.equal(started.status, "pending");
assert.equal(started.redirectUrl, "https://kyc.morapay.test/x");
assert.equal(calls[0].opt.headers["Idempotency-Key"], started.sessionId, "the session id used for later lookup must be the same Idempotency-Key the start call sent");

var read = await readKycSession(env, started.sessionId);
assert.equal(read.status, "approved");
assert.ok(calls[1].url.endsWith("/v2/kyc/" + started.sessionId));

console.log("all kyc tests passed");
