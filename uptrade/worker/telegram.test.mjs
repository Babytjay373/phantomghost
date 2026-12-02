import assert from "node:assert";
import { findOrderReference, describeOrderStatus, describeSellOrderStatus, fallbackText, WELCOME_TEXT, HELP_TEXT } from "./telegram.js";

// finding an order reference anywhere in free-form text, case-insensitive
assert.deepEqual(findOrderReference("my order UPT-AB23CD hasn't arrived"), { kind: "order", id: "UPT-AB23CD" });
assert.deepEqual(findOrderReference("upt-ab23cd"), { kind: "order", id: "UPT-AB23CD" }, "case-insensitive");
assert.deepEqual(findOrderReference("checking UPS-XY34ZQ please"), { kind: "sell", id: "UPS-XY34ZQ" });
assert.equal(findOrderReference("hi there, how's it going"), null, "ordinary chat must not false-positive");
assert.equal(findOrderReference("UPT-AB23C"), null, "too short to be a real reference");
assert.equal(findOrderReference(""), null);
assert.equal(findOrderReference(undefined), null, "must not throw on a missing message");

// order status summaries — plain text, never throws on a missing order
assert.match(describeOrderStatus(null), /couldn't find/i);
assert.match(describeOrderStatus({ id: "UPT-AB23CD", status: "pending_payment" }), /waiting for payment/i);
assert.match(describeOrderStatus({ id: "UPT-AB23CD", status: "sent", txid: "buy_1" }), /sent.*buy_1/i);
assert.match(describeOrderStatus({ id: "UPT-AB23CD", status: "kept" }), /credited/i);
assert.match(describeOrderStatus({ id: "UPT-AB23CD", status: "awaiting_manual_payout" }), /team member/i);
assert.match(describeOrderStatus({ id: "UPT-AB23CD", status: "expired" }), /expired/i);

assert.match(describeSellOrderStatus(null), /couldn't find/i);
assert.match(describeSellOrderStatus({ id: "UPS-AB12CD", status: "awaiting_deposit" }), /waiting for your crypto/i);
assert.match(describeSellOrderStatus({ id: "UPS-AB12CD", status: "paid_out", payoutTxid: "pay_1" }), /paid out.*pay_1/i);

// static texts must exist and be non-empty (a bot with a blank welcome message is a real bug)
assert.ok(WELCOME_TEXT.length > 10);
assert.ok(HELP_TEXT.length > 10);
assert.ok(fallbackText().length > 10);

console.log("all telegram tests passed");
