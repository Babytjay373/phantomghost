import assert from "node:assert";
import { makeReference, lockQuote, isAutoEligible, validateOrder, newOrder, isExpired } from "./orders.js";

// reference format
var ref = makeReference();
assert.match(ref, /^UPT-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
assert.ok(!/[01OI]/.test(ref), "reference must avoid ambiguous characters");

// lockQuote math, including the hybrid-margin cost basis
var rates = { fiat: "GHS", fiatPerUsd: 14.62, marginPct: 0.5, usdt: { ref: 14.62, buy: 14.69 }, btc: { ref: 1418140, buy: 1425230.7 } };
var q = lockQuote("usdt", 50, rates);
assert.equal(q.fiat, "GHS");
assert.equal(q.fiatAmount, Math.round(50 * 14.62 * 100) / 100);
assert.ok(Math.abs(q.coinQty - (50 * 14.62) / 14.69) < 1e-9);
assert.equal(q.costFiatAmount, Math.round((q.fiatAmount / 1.005) * 100) / 100, "cost basis strips the margin back out");
assert.ok(q.costFiatAmount < q.fiatAmount, "Uptrade must pay less into Morapay than the customer pays Uptrade");
assert.equal(lockQuote("ltc", 50, rates), null, "LTC isn't in Morapay's asset list, so there's never a quote for it");

var ratesNoMargin = { fiat: "GHS", fiatPerUsd: 14.62, usdt: { ref: 14.62, buy: 14.69 } };
assert.equal(lockQuote("usdt", 50, ratesNoMargin).costFiatAmount, lockQuote("usdt", 50, ratesNoMargin).fiatAmount, "missing marginPct defaults to zero margin, not a crash");

// auto-eligibility: boundary, and coin restricted to what Morapay actually prices
assert.equal(isAutoEligible(30, 30, "usdt"), true, "exactly at the cap counts as eligible");
assert.equal(isAutoEligible(30.01, 30, "usdt"), false);
assert.equal(isAutoEligible(NaN, 30, "usdt"), false);
assert.equal(isAutoEligible(10, 30, "ltc"), false, "LTC is never auto-eligible, cap or not");
assert.equal(isAutoEligible(10, 30, "btc"), true);
assert.equal(isAutoEligible(10, 30, undefined), false, "no coin given must not accidentally pass");

// validateOrder
var goodBtc = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
var goodUsdtEvm = "0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb0";
var goodUsdtSolanaShaped = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
assert.equal(validateOrder({ coin: "usdt", usd: "50", wallet: goodUsdtEvm, contact: "a@b.com" }).ok, true, "EVM-style USDT address");
assert.equal(validateOrder({ coin: "usdt", usd: "50", wallet: goodUsdtSolanaShaped, contact: "a@b.com" }).ok, true, "Solana-style USDT address");
assert.equal(validateOrder({ coin: "btc", usd: "50", wallet: goodBtc, contact: "a@b.com" }).ok, true);
assert.equal(validateOrder({ coin: "ltc", usd: "50", wallet: "LcW9Rnv7QaKoqvJBAWvv3YQAXsuUU3EWVG", contact: "a@b.com" }).ok, false, "LTC is no longer a sellable coin at all");
assert.equal(validateOrder({ coin: "doge", usd: "50", wallet: "x", contact: "a@b.com" }).ok, false);
assert.equal(validateOrder({ coin: "usdt", usd: "2", wallet: goodUsdtEvm, contact: "a@b.com" }).ok, false, "below $3 minimum");
assert.equal(validateOrder({ coin: "usdt", usd: "501", wallet: goodUsdtEvm, contact: "a@b.com" }).ok, false, "above $500 maximum");
assert.equal(validateOrder({ coin: "usdt", usd: "50", wallet: "not-an-address", contact: "a@b.com" }).ok, false);
assert.equal(validateOrder({ coin: "usdt", usd: "50", wallet: goodUsdtEvm, contact: "" }).ok, false, "contact required");

// newOrder end-to-end
var v = validateOrder({ coin: "usdt", usd: "25", wallet: goodUsdtEvm, contact: "a@b.com" });
var order = newOrder(v, rates, { AUTO_CAP_USD: "30" });
assert.equal(order.status, "pending_payment");
assert.equal(order.autoEligible, true, "$25 of USDT is under the $30 cap");
assert.ok(order.costFiatAmount < order.fiatAmount);
assert.equal(order.expiresAt - order.createdAt, 15 * 60 * 1000);
assert.equal(isExpired(order, order.createdAt), false);
assert.equal(isExpired(order, order.expiresAt + 1), true);

var v2 = validateOrder({ coin: "usdt", usd: "100", wallet: goodUsdtEvm, contact: "a@b.com" });
var order2 = newOrder(v2, rates, { AUTO_CAP_USD: "30" });
assert.equal(order2.autoEligible, false, "$100 is over the $30 cap");

// "keep" orders: no wallet needed, but an account key is required (minted via /kyc/start in index.js)
assert.equal(validateOrder({ coin: "usdt", usd: "50", keep: true, contact: "a@b.com" }).ok, false, "keep without an account key is rejected");
var vKeep = validateOrder({ coin: "usdt", usd: "50", keep: true, accountKey: "ak_test", contact: "a@b.com" });
assert.equal(vKeep.ok, true, "keep with an account key needs no wallet");
assert.equal(vKeep.wallet, "", "wallet is simply absent for a keep order");
var orderKeep = newOrder(vKeep, rates, { AUTO_CAP_USD: "30" });
assert.equal(orderKeep.keep, true);
assert.equal(orderKeep.accountKey, "ak_test");
assert.equal(orderKeep.autoEligible, false, "a kept order never auto-sends, even under the cap");

console.log("all orders tests passed");
