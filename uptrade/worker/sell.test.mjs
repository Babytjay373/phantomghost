import assert from "node:assert";
import { makeSellReference, lockSellPayout, validateSellOrder, checkSellBounds, newSellOrder, isSellExpired } from "./sell.js";

// reference format, distinct prefix from a buy order's UPT-
var ref = makeSellReference();
assert.match(ref, /^UPS-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);

// lockSellPayout: pays the customer LESS than reference value, margin taken off not added on
var rates = { fiat: "GHS", fiatPerUsd: 14.62, marginPct: 0.5, usdt: { ref: 14.62, buy: 14.69 } };
var q = lockSellPayout("usdt", 100, rates);
assert.equal(q.fiat, "GHS");
assert.equal(q.payoutFiatAmount, Math.round(100 * 14.62 * 0.995 * 100) / 100, "customer receives reference value minus margin, not plus");
assert.ok(q.payoutFiatAmount < 100 * 14.62, "payout must be less than the unmarked reference value");
assert.equal(lockSellPayout("btc", 1, rates), null, "BTC isn't sellable — no rate entry needed, but also no quote ever produced for it");
assert.equal(lockSellPayout("usdt", 0, rates), null, "zero or negative amounts produce no quote");
assert.equal(lockSellPayout("usdt", -5, rates), null);

// validateSellOrder — coin restriction
assert.equal(validateSellOrder({ coin: "btc", coinAmt: "1", payoutMethod: "bank", accountNumber: "123", bankCode: "GH-X", contact: "a@b.com" }).ok, false, "BTC can't be sold yet (Morapay collections don't confirm BTC deposit support)");
assert.equal(validateSellOrder({ coin: "usdt", coinAmt: "0", payoutMethod: "bank", accountNumber: "123", bankCode: "GH-X", contact: "a@b.com" }).ok, false, "zero amount rejected");

// bank payout
var vBank = validateSellOrder({ coin: "usdt", coinAmt: "50", payoutMethod: "bank", accountNumber: "0123456789", bankCode: "GH-GCB", contact: "a@b.com" });
assert.equal(vBank.ok, true);
assert.deepEqual(vBank.payoutDetails, { accountNumber: "0123456789", bankCode: "GH-GCB" });
assert.equal(validateSellOrder({ coin: "usdt", coinAmt: "50", payoutMethod: "bank", accountNumber: "", bankCode: "GH-GCB", contact: "a@b.com" }).ok, false, "bank requires an account number");

// mobile money payout — carrier must be one of the three Morapay actually lists for Ghana
var vMomo = validateSellOrder({ coin: "usdt", coinAmt: "50", payoutMethod: "momo", phoneNumber: "0591357176", carrier: "mtn", contact: "a@b.com" });
assert.equal(vMomo.ok, true, "carrier is case-insensitive");
assert.deepEqual(vMomo.payoutDetails, { phoneNumber: "0591357176", carrier: "MTN" });
assert.equal(validateSellOrder({ coin: "usdt", coinAmt: "50", payoutMethod: "momo", phoneNumber: "0591357176", carrier: "mpesa", contact: "a@b.com" }).ok, false, "only MTN/Telecel/AirtelTigo accepted, not an arbitrary carrier name");
assert.equal(validateSellOrder({ coin: "usdt", coinAmt: "50", payoutMethod: "momo", phoneNumber: "not-a-phone", carrier: "telecel", contact: "a@b.com" }).ok, false);
var vTigo = validateSellOrder({ coin: "usdt", coinAmt: "50", payoutMethod: "momo", phoneNumber: "0591357176", carrier: "airteltigo", contact: "a@b.com" });
assert.equal(vTigo.ok, true, "AirtelTigo accepted");

assert.equal(validateSellOrder({ coin: "usdt", coinAmt: "50", payoutMethod: "crypto_wallet", contact: "a@b.com" }).ok, false, "only bank or momo are real payout choices");
assert.equal(validateSellOrder({ coin: "usdt", coinAmt: "50", payoutMethod: "bank", accountNumber: "1", bankCode: "GH-X", contact: "" }).ok, false, "contact required");

// checkSellBounds — usd-equivalent, computed from the coin amount and live rates
assert.equal(checkSellBounds(100, "usdt", rates, 3, 500).ok, true, "~$100 worth of USDT at this rate is within $3-$500");
assert.equal(checkSellBounds(1, "usdt", rates, 3, 500).ok, false, "below $3 worth");
assert.equal(checkSellBounds(1000, "usdt", rates, 3, 500).ok, false, "above $500 worth");
assert.equal(checkSellBounds(100, "usdt", { fiat: "GHS", usdt: { ref: 14.62 } }, 3, 500).ok, false, "missing fiatPerUsd must not crash, just refuse");

// newSellOrder end-to-end
var v = validateSellOrder({ coin: "usdt", coinAmt: "100", payoutMethod: "bank", accountNumber: "0123456789", bankCode: "GH-GCB", contact: "a@b.com" });
var order = newSellOrder(v, rates, { MARGIN_PCT: "0.5" });
assert.equal(order.status, "awaiting_deposit");
assert.equal(order.coin, "usdt");
assert.equal(order.coinAmt, 100);
assert.ok(order.payoutFiatAmount > 0 && order.payoutFiatAmount < 100 * rates.usdt.ref);
assert.equal(order.expiresAt - order.createdAt, 60 * 60 * 1000, "an hour to send the on-chain deposit, longer than a buy order's 15 minutes");
assert.equal(isSellExpired(order, order.createdAt), false);
assert.equal(isSellExpired(order, order.expiresAt + 1), true);

console.log("all sell tests passed");
