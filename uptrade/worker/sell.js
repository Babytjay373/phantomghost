/* Uptrade — sell order logic. Pure functions, no network, so they're fully unit-testable.
   A customer deposits crypto and gets paid out in cash (bank or mobile money) — the mirror of
   orders.js's buy flow. See worker/README.md's "Sell crypto for cash" section for the full
   design, including what's confirmed vs. unconfirmed about Morapay's side of this. */

/* A short, URL/SMS-safe reference, same shape as orders.js's makeReference but a different
   prefix so a sell and a buy order can never collide in the same KV namespace. */
export function makeSellReference() {
  var chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // no 0/O/1/I, so it's easy to read back over the phone
  var out = "UPS-";
  for (var i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

/* Collections only confirmed to accept USDC or USDT (Morapay's own docs: "Collect USDC or USDT
   to a deposit address") — no BTC deposit support found anywhere, unlike the buy side where BTC
   is a real destination. BTC selling is left out entirely rather than built against a guess. */
var SELL_COINS = { usdt: true };

/* Locks what the customer will actually be paid: coinAmt of coin, priced at Uptrade's own
   Bybit-derived reference rate with its margin taken OFF (paying the customer less than market,
   mirroring the buy side's margin-on markup), in GHS. Unlike the buy side, Uptrade's own later
   sell to Morapay happens AFTER the crypto deposit is confirmed, at whatever rate Morapay gives
   then — so there's real timing risk here (the market can move between this quote and the
   customer's deposit landing) that the buy side's design doesn't have. Flagged, not solved. */
export function lockSellPayout(coin, coinAmt, rates, marginPct) {
  var q = rates && rates[coin];
  if (!q || !isFinite(coinAmt) || coinAmt <= 0) return null;
  var margin = isFinite(marginPct) ? marginPct : (isFinite(rates.marginPct) ? rates.marginPct : 0);
  var payoutFiatAmount = Math.round(coinAmt * q.ref * (1 - margin / 100) * 100) / 100;
  return { fiat: rates.fiat, payoutFiatAmount: payoutFiatAmount, coinRefRate: q.ref };
}

export function validateSellOrder(body, opts) {
  opts = opts || {};
  var minUsd = opts.minUsd || 3, maxUsd = opts.maxUsd || 500;
  if (!body || typeof body !== "object") return { ok: false, error: "Bad request." };
  var coin = String(body.coin || "").toLowerCase();
  if (!SELL_COINS[coin]) return { ok: false, error: "That coin can't be sold here yet." };
  var coinAmt = parseFloat(body.coinAmt);
  if (!isFinite(coinAmt) || coinAmt <= 0) return { ok: false, error: "Enter how much you're selling." };

  var payout = String(body.payoutMethod || "").toLowerCase();   // "bank" | "momo"
  var payoutDetails;
  if (payout === "bank") {
    var accountNumber = String(body.accountNumber || "").trim();
    var bankCode = String(body.bankCode || "").trim();
    if (!accountNumber || !bankCode) return { ok: false, error: "Add your bank account number and bank." };
    payoutDetails = { accountNumber: accountNumber, bankCode: bankCode };
  } else if (payout === "momo") {
    var phoneNumber = String(body.phoneNumber || "").trim();
    var carrier = String(body.carrier || "").toUpperCase();   // MTN | TELECEL | AIRTELTIGO
    if (!/^(MTN|TELECEL|AIRTELTIGO)$/.test(carrier)) return { ok: false, error: "Pick MTN, Telecel, or AirtelTigo." };
    if (!/^\+?[0-9]{9,15}$/.test(phoneNumber.replace(/\s+/g, ""))) return { ok: false, error: "Enter a valid mobile money number." };
    payoutDetails = { phoneNumber: phoneNumber, carrier: carrier };
  } else {
    return { ok: false, error: "Choose bank or mobile money to get paid." };
  }

  var contact = String(body.contact || "").trim();
  if (!contact) return { ok: false, error: "Add a way to reach you (email or WhatsApp)." };

  return { ok: true, coin: coin, coinAmt: coinAmt, payoutMethod: payout, payoutDetails: payoutDetails, contact: contact, minUsd: minUsd, maxUsd: maxUsd };
}

/* usd-equivalent bound check needs live rates (to turn coinAmt into a dollar figure), so it's
   split out from validateSellOrder (pure body-shape validation) the same way orders.js splits
   validateOrder from newOrder — this runs once rates are in hand. */
export function checkSellBounds(coinAmt, coin, rates, minUsd, maxUsd) {
  var q = rates && rates[coin];
  if (!q || !isFinite(rates.fiatPerUsd) || !rates.fiatPerUsd) return { ok: false, error: "Rates unavailable right now, try again shortly." };
  var usdEquivalent = (coinAmt * q.ref) / rates.fiatPerUsd;
  if (usdEquivalent < minUsd || usdEquivalent > maxUsd) return { ok: false, error: "Amount must be between $" + minUsd + " and $" + maxUsd + " worth." };
  return { ok: true };
}

/* A sell order's lifecycle: awaiting_deposit -> (deposit confirmed, sold and paid out
   synchronously in the webhook) -> paid_out | awaiting_manual_payout | expired */
export function newSellOrder(input, rates, env) {
  var quote = lockSellPayout(input.coin, input.coinAmt, rates, parseFloat(env && env.MARGIN_PCT));
  if (!quote) return null;
  var now = Date.now();
  return {
    id: makeSellReference(),
    coin: input.coin, coinAmt: input.coinAmt, contact: input.contact,
    payoutMethod: input.payoutMethod, payoutDetails: input.payoutDetails,
    fiat: quote.fiat, payoutFiatAmount: quote.payoutFiatAmount, coinRefRate: quote.coinRefRate,
    status: "awaiting_deposit",
    createdAt: now,
    expiresAt: now + 60 * 60 * 1000   // an hour to actually send the crypto deposit — longer than a buy's 15 min, since this is an on-chain transfer, not a Mobile Money prompt
  };
}

export function isSellExpired(order, now) { return (now || Date.now()) > order.expiresAt; }
