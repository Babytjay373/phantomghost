import assert from "node:assert";
import { makeReference, lockQuote, isAutoEligible, validateOrder, newOrder, isExpired } from "./orders.js";

// reference format
var ref = makeReference();
assert.match(ref, /^UPT-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
assert.ok(!/[01OI]/.test(ref), "reference must avoid ambiguous characters");

// lockQuote math
var rates = { fiat: "GHS", fiatPerUsd: 14.62, usdt: { ref: 14.62, buy: 14.69 }, btc: { ref: 1418140, buy: 1425230.7 } };
var q = lockQuote("usdt", 50, rates);
assert.equal(q.fiat, "GHS");
assert.equal(q.fiatAmount, Math.round(50 * 14.62 * 100) / 100);
assert.ok(Math.abs(q.coinQty - (50 * 14.62) / 14.69) < 1e-9);
assert.equal(lockQuote("ltc", 50, rates), null, "coin with no quote should fail cleanly");

// auto-eligibility boundary
assert.equal(isAutoEligible(30, 30), true, "exactly at the cap counts as eligible");
assert.equal(isAutoEligible(30.01, 30), false);
assert.equal(isAutoEligible(NaN, 30), false);

// validateOrder
var goodBtc = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
var goodUsdtTrc = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
assert.equal(validateOrder({ coin: "usdt", usd: "50", wallet: goodUsdtTrc, contact: "a@b.com" }).ok, true);
assert.equal(validateOrder({ coin: "btc", usd: "50", wallet: goodBtc, contact: "a@b.com" }).ok, true);
assert.equal(validateOrder({ coin: "doge", usd: "50", wallet: "x", contact: "a@b.com" }).ok, false);
assert.equal(validateOrder({ coin: "usdt", usd: "2", wallet: goodUsdtTrc, contact: "a@b.com" }).ok, false, "below $3 minimum");
assert.equal(validateOrder({ coin: "usdt", usd: "501", wallet: goodUsdtTrc, contact: "a@b.com" }).ok, false, "above $500 maximum");
assert.equal(validateOrder({ coin: "usdt", usd: "50", wallet: "not-an-address", contact: "a@b.com" }).ok, false);
assert.equal(validateOrder({ coin: "usdt", usd: "50", wallet: goodUsdtTrc, contact: "" }).ok, false, "contact required");

// newOrder end-to-end
var v = validateOrder({ coin: "usdt", usd: "25", wallet: goodUsdtTrc, contact: "a@b.com" });
var order = newOrder(v, rates, { AUTO_CAP_USD: "30" });
assert.equal(order.status, "pending_payment");
assert.equal(order.autoEligible, true, "$25 is under the $30 cap");
assert.equal(order.expiresAt - order.createdAt, 15 * 60 * 1000);
assert.equal(isExpired(order, order.createdAt), false);
assert.equal(isExpired(order, order.expiresAt + 1), true);

var v2 = validateOrder({ coin: "usdt", usd: "100", wallet: goodUsdtTrc, contact: "a@b.com" });
var order2 = newOrder(v2, rates, { AUTO_CAP_USD: "30" });
assert.equal(order2.autoEligible, false, "$100 is over the $30 cap");

console.log("all orders tests passed");
