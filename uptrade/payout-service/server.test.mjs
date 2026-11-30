/* Integration test for the request-handling layer ONLY (signature check, input validation, routing).
   Does not and cannot exercise the real on-chain send — this sandbox has no outbound access to a
   TRON node. Run this before every change to server.js; it takes a few seconds. */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import assert from "node:assert";

const SECRET = "test-shared-secret";
const PORT = 8799;
const env = Object.assign({}, process.env, {
  PAYOUT_SHARED_SECRET: SECRET,
  TRON_PRIVATE_KEY: crypto.randomBytes(32).toString("hex"),   // syntactically valid dummy key, never a real wallet
  PORT: String(PORT)
});

function sign(body) { return crypto.createHmac("sha512", SECRET).update(body).digest("hex"); }

async function post(path, body, headers) {
  const res = await fetch("http://127.0.0.1:" + PORT + path, { method: "POST", headers: headers || {}, body });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const child = spawn("node", ["server.js"], { env, stdio: ["ignore", "pipe", "pipe"] });
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("server did not start in time")), 5000);
  child.stdout.on("data", (d) => { if (String(d).includes("listening")) { clearTimeout(timer); resolve(); } });
  child.stderr.on("data", (d) => process.stderr.write(d));
});

try {
  var body = JSON.stringify({ orderId: "UPT-TEST01", coin: "usdt", wallet: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", coinQty: 5 });

  var r1 = await post("/payout", body, { "X-Signature": sign(body) });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.ok, false, "no real TRON node reachable, so the send itself fails — that's expected here");
  console.log("correctly-signed request reached the send logic (and failed only because no network, as expected here)");

  var r2 = await post("/payout", body, { "X-Signature": "00".repeat(64) });
  assert.equal(r2.status, 401);
  assert.equal(r2.json.ok, false);
  console.log("bad signature rejected with 401");

  var r3 = await post("/payout", body, {});
  assert.equal(r3.status, 401, "missing signature header must be rejected, not treated as valid");
  console.log("missing signature rejected with 401");

  var badCoinBody = JSON.stringify({ orderId: "UPT-TEST02", coin: "btc", wallet: "x", coinQty: 1 });
  var r4 = await post("/payout", badCoinBody, { "X-Signature": sign(badCoinBody) });
  assert.equal(r4.status, 400);
  assert.match(r4.json.error, /USDT-TRC20/);
  console.log("non-USDT coin correctly refused");

  var r5 = await post("/payout", "{not json", { "X-Signature": sign("{not json") });
  assert.equal(r5.status, 400);
  console.log("malformed JSON correctly refused");

  console.log("all payout-service request-handling tests passed");
} finally {
  child.kill();
}
