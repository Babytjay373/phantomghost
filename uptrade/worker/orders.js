/* Uptrade — order logic. Pure functions, no network, so they're fully unit-testable. */

/* A short, URL/SMS-safe reference the customer puts in their Mobile Money payment description. */
export function makeReference() {
  var chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // no 0/O/1/I, so it's easy to read back over the phone
  var out = "UPT-";
  for (var i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

/* Lock a quote at order time: how much fiat the customer must pay, and how much coin they get,
   at the current rate. rates is the object getRates() in rates.js returns. */
export function lockQuote(coin, usd, rates) {
  var q = rates && rates[coin];
  if (!q || !isFinite(rates.fiatPerUsd)) return null;
  var fiatAmount = Math.round(usd * rates.fiatPerUsd * 100) / 100;
  var coinQty = (usd * rates.fiatPerUsd) / q.buy;
  return { fiat: rates.fiat, fiatAmount: fiatAmount, coinBuyRate: q.buy, coinQty: coinQty };
}

export function isAutoEligible(usd, capUsd) {
  return isFinite(usd) && isFinite(capUsd) && usd <= capUsd;
}

export function validateOrder(body, opts) {
  opts = opts || {};
  var minUsd = opts.minUsd || 3, maxUsd = opts.maxUsd || 500;
  var coins = opts.coins || { usdt: /^(T[1-9A-HJ-NP-Za-km-z]{33}|0x[a-fA-F0-9]{40})$/, ltc: /^(ltc1[a-z0-9]{25,60}|[LM][a-km-zA-HJ-NP-Z1-9]{26,33})$/, btc: /^(bc1[a-z0-9]{25,60}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/ };
  if (!body || typeof body !== "object") return { ok: false, error: "Bad request." };
  var coin = String(body.coin || "").toLowerCase();
  if (!coins[coin]) return { ok: false, error: "Unknown coin." };
  var usd = parseFloat(body.usd);
  if (!isFinite(usd) || usd < minUsd || usd > maxUsd) return { ok: false, error: "Amount must be between $" + minUsd + " and $" + maxUsd + "." };
  var wallet = String(body.wallet || "").trim();
  if (!coins[coin].test(wallet)) return { ok: false, error: "That doesn't look like a valid " + coin.toUpperCase() + " address." };
  var contact = String(body.contact || "").trim();
  if (!contact) return { ok: false, error: "Add a way to reach you (email or WhatsApp)." };
  return { ok: true, coin: coin, usd: usd, wallet: wallet, contact: contact };
}

/* An order's lifecycle: pending_payment -> paid -> (sent | awaiting_manual_payout) | expired */
export function newOrder(input, rates, env) {
  var quote = lockQuote(input.coin, input.usd, rates);
  if (!quote) return null;
  var now = Date.now();
  return {
    id: makeReference(),
    coin: input.coin, usd: input.usd, wallet: input.wallet, contact: input.contact,
    fiat: quote.fiat, fiatAmount: quote.fiatAmount, coinBuyRate: quote.coinBuyRate, coinQty: quote.coinQty,
    autoEligible: isAutoEligible(input.usd, parseFloat((env && env.AUTO_CAP_USD) || "30")),
    status: "pending_payment",
    createdAt: now,
    expiresAt: now + 15 * 60 * 1000   // 15 minutes to pay before the locked rate goes stale
  };
}

export function isExpired(order, now) { return (now || Date.now()) > order.expiresAt; }
