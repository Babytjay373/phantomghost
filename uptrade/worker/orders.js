/* Uptrade — order logic. Pure functions, no network, so they're fully unit-testable. */

/* A short, URL/SMS-safe reference the customer puts in their Mobile Money payment description. */
export function makeReference() {
  var chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // no 0/O/1/I, so it's easy to read back over the phone
  var out = "UPT-";
  for (var i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

/* Lock a quote at order time: how much fiat the customer must pay, and how much coin they get,
   at the current rate. rates is the object getRates() in rates.js returns.

   costFiatAmount is the hybrid-margin piece: the smaller fiat figure Uptrade itself would spend,
   via its OWN Morapay buy, to actually source the coin — fiatAmount with Uptrade's own margin
   stripped back out. The gap between fiatAmount (what the customer pays) and costFiatAmount
   (what Uptrade pays Morapay) is Uptrade's margin, and it only ever exists in Uptrade's own
   Morapay balance, never in a step the customer sees. See worker/README.md. */
export function lockQuote(coin, usd, rates) {
  var q = rates && rates[coin];
  if (!q || !isFinite(rates.fiatPerUsd)) return null;
  var fiatAmount = Math.round(usd * rates.fiatPerUsd * 100) / 100;
  var coinQty = (usd * rates.fiatPerUsd) / q.buy;
  var margin = isFinite(rates.marginPct) ? rates.marginPct : 0;
  var costFiatAmount = Math.round((fiatAmount / (1 + margin / 100)) * 100) / 100;
  return { fiat: rates.fiat, fiatAmount: fiatAmount, coinBuyRate: q.buy, coinQty: coinQty, costFiatAmount: costFiatAmount };
}

/* Only coins Morapay's ramp actually prices can auto-send; LTC isn't in their asset list at all
   (confirmed from their OpenAPI spec, not assumed), so it's never auto-eligible regardless of cap. */
var MORAPAY_COINS = { usdt: true, btc: true };
export function isAutoEligible(usd, capUsd, coin) {
  return isFinite(usd) && isFinite(capUsd) && usd <= capUsd && !!MORAPAY_COINS[coin];
}

export function validateOrder(body, opts) {
  opts = opts || {};
  var minUsd = opts.minUsd || 3, maxUsd = opts.maxUsd || 500;
  // USDT's real settlement network on Morapay is unconfirmed (their docs show no TRON chain at
  // all — see worker/README.md) so this accepts both an EVM address and a Solana-style address
  // until a real test quote confirms which one Morapay actually sends to. Tighten this once known.
  var coins = opts.coins || { usdt: /^(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/, btc: /^(bc1[a-z0-9]{25,60}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/ };
  if (!body || typeof body !== "object") return { ok: false, error: "Bad request." };
  var coin = String(body.coin || "").toLowerCase();
  if (!coins[coin]) return { ok: false, error: "Unknown coin." };
  var usd = parseFloat(body.usd);
  if (!isFinite(usd) || usd < minUsd || usd > maxUsd) return { ok: false, error: "Amount must be between $" + minUsd + " and $" + maxUsd + "." };
  // Destination: send to an external wallet (the original flow), or keep in a custodial Uptrade
  // balance instead — no wallet needed for that. Either way, converting to the other coin is an
  // optional extra: instant when kept (pure bookkeeping, priced margin-free off the reference
  // rate — see index.js's webhook handler), or sourced via a real Morapay buy at send time when
  // sent. Both keeping and converting are gated on KYC, since Uptrade briefly holds (or keeps
  // holding) the customer's money while sourcing or crediting the other coin.
  var keep = !!body.keep;
  var convertTo = String(body.convertTo || "").trim().toLowerCase() || null;
  if (convertTo) {
    if (convertTo === coin) return { ok: false, error: "Pick a different coin to convert to." };
    if (!coins[convertTo]) return { ok: false, error: "Unknown coin to convert to." };
  }
  var sendCoin = convertTo || coin;
  var wallet = String(body.wallet || "").trim();
  if (!keep && !coins[sendCoin].test(wallet)) return { ok: false, error: "That doesn't look like a valid " + sendCoin.toUpperCase() + " address." };
  var accountKey = (keep || convertTo) ? String(body.accountKey || "").trim() : null;
  // index.js checks accountKey is real and KYC-approved before this order is accepted (that needs
  // KV, so it can't happen in this pure validator) — this just rejects the obviously-missing case.
  if ((keep || convertTo) && !accountKey) return { ok: false, error: "Complete KYC first to get an account key for keeping or converting coins." };
  var contact = String(body.contact || "").trim();
  if (!contact) return { ok: false, error: "Add a way to reach you (email or WhatsApp)." };
  return { ok: true, coin: coin, usd: usd, wallet: wallet, contact: contact, keep: keep, convertTo: convertTo, accountKey: accountKey };
}

/* An order's lifecycle: pending_payment -> paid -> (sent | awaiting_manual_payout) | expired */
export function newOrder(input, rates, env) {
  var quote = lockQuote(input.coin, input.usd, rates);
  if (!quote) return null;
  var now = Date.now();
  return {
    id: makeReference(),
    coin: input.coin, usd: input.usd, wallet: input.wallet, contact: input.contact,
    keep: !!input.keep, convertTo: input.convertTo || null, accountKey: input.accountKey || null,
    fiat: quote.fiat, fiatAmount: quote.fiatAmount, coinBuyRate: quote.coinBuyRate, coinQty: quote.coinQty,
    costFiatAmount: quote.costFiatAmount,
    // A kept order never auto-sends anywhere (it's credited to a balance instead — see index.js's
    // webhook handler). Otherwise, eligibility is about the coin that actually ships, not the one
    // priced — both are always in MORAPAY_COINS today, but this stays correct if that ever stops
    // being true.
    autoEligible: !input.keep && isAutoEligible(input.usd, parseFloat((env && env.AUTO_CAP_USD) || "30"), input.convertTo || input.coin),
    status: "pending_payment",
    createdAt: now,
    expiresAt: now + 15 * 60 * 1000   // 15 minutes to pay before the locked rate goes stale
  };
}

export function isExpired(order, now) { return (now || Date.now()) > order.expiresAt; }
