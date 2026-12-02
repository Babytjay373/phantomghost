import assert from "node:assert";
import { makeAccountKey, emptyBalance, parseBalance, creditBalance, debitBalance, convertBalance, isKycApproved } from "./ledger.js";

// account keys: long, random, URL-safe
var k1 = makeAccountKey(), k2 = makeAccountKey();
assert.match(k1, /^ak_[a-z0-9]{40}$/);
assert.notEqual(k1, k2, "two generated keys must not collide");

// parsing
assert.deepEqual(parseBalance(null), emptyBalance());
assert.deepEqual(parseBalance("not json"), emptyBalance(), "corrupt stored balance must not crash, just reset");
var stored = JSON.stringify({ usdt: 5, btc: 0.001, kyc: { status: "approved", sessionId: "kyc_x" } });
var parsed = parseBalance(stored);
assert.equal(parsed.usdt, 5);
assert.equal(parsed.kyc.status, "approved");
assert.equal(isKycApproved(parsed), true);
assert.equal(isKycApproved(emptyBalance()), false);

// credit
var b = emptyBalance();
b = creditBalance(b, "usdt", 10.123456789);
assert.equal(b.usdt, 10.123457, "rounds to usdt's 6-decimal precision");
b = creditBalance(b, "usdt", 5);
assert.equal(b.usdt, 15.123457);
assert.deepEqual(creditBalance(b, "usdt", -5), b, "a non-positive credit is a no-op, never a debit in disguise");
assert.deepEqual(creditBalance(b, "doge", 5), b, "an unsupported coin is a no-op");

// debit: fails closed, never goes negative
var d1 = debitBalance(b, "usdt", 100);
assert.equal(d1.ok, false, "can't debit more than the balance holds");
var d2 = debitBalance(b, "usdt", 5);
assert.equal(d2.ok, true);
assert.equal(d2.balance.usdt, 10.123457);
assert.equal(b.usdt, 15.123457, "debitBalance must not mutate its input");

// convert: priced off the unmarked reference rate, margin-free
var rates = { btc: { ref: 100000 }, usdt: { ref: 1 } };
var bal2 = creditBalance(emptyBalance(), "usdt", 1000);
var conv = convertBalance(bal2, "usdt", "btc", 1000, rates);
assert.equal(conv.ok, true);
assert.equal(conv.balance.usdt, 0);
assert.equal(conv.toQty, 0.01, "1000 USDT at $1 -> $100000/BTC = 0.01 BTC, no margin added");
assert.equal(conv.balance.btc, 0.01);

assert.equal(convertBalance(bal2, "usdt", "usdt", 10, rates).ok, false, "converting a coin into itself is rejected");
assert.equal(convertBalance(bal2, "usdt", "btc", 1e9, rates).ok, false, "can't convert more than is held");
assert.equal(convertBalance(bal2, "usdt", "btc", 10, { usdt: { ref: 1 } }).ok, false, "missing destination rate must not silently divide by undefined");
assert.equal(convertBalance(bal2, "usdt", "btc", 10, { usdt: { ref: 1 }, btc: { ref: 0 } }).ok, false, "a zero rate must not silently divide by zero");

console.log("all ledger tests passed");
