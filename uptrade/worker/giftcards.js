/* Uptrade — gift card sell desk (customers sell gift cards to Uptrade and get paid in GHS).

   ██  EDIT THE RATES BELOW  ██
   `rate` = GHS paid per 1 USD of gift-card face value.
   payout = faceUsd * rate.  So $100 at rate 11.20 → GHS 1,120.
   The rates below are PLACEHOLDERS — set your real rates, then redeploy:
       cd uptrade/worker && wrangler deploy
   You can also add/remove cards in this list freely. */

export const GIFT_CARDS = [
  { id: "amazon",  name: "Amazon",         region: "US", rate: 11.20, minUsd: 10, maxUsd: 500, tag: "Amazon US" },
  { id: "apple",   name: "Apple / iTunes", region: "US", rate: 10.60, minUsd: 10, maxUsd: 500, tag: "Apple US" },
  { id: "steam",   name: "Steam",          region: "US", rate: 10.40, minUsd: 5,  maxUsd: 300, tag: "Steam US" },
  { id: "google",  name: "Google Play",    region: "US", rate: 10.10, minUsd: 10, maxUsd: 300, tag: "Google Play US" },
  { id: "razer",   name: "Razer Gold",     region: "US", rate: 10.00, minUsd: 10, maxUsd: 500, tag: "Razer Gold" },
  { id: "walmart", name: "Walmart",        region: "US", rate: 10.20, minUsd: 10, maxUsd: 500, tag: "Walmart US" }
];

export function getGiftcardRates(env) {
  return {
    fiat: env.FIAT || "GHS",
    updated: new Date().toISOString(),
    cards: GIFT_CARDS.map(function (c) {
      return { id: c.id, name: c.name, region: c.region, rate: c.rate, minUsd: c.minUsd, maxUsd: c.maxUsd, tag: c.tag };
    })
  };
}

export function findGiftCard(id) {
  for (var i = 0; i < GIFT_CARDS.length; i++) if (GIFT_CARDS[i].id === id) return GIFT_CARDS[i];
  return null;
}

/* A short reference the customer can read back: GC-XXXXXX (no 0/O/1/I). */
export function makeGiftcardReference() {
  var chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", out = "GC-";
  for (var i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

var WALLET_RE = /^(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/;
var PHONE_RE = /^\+?[0-9]{9,15}$/;

export function validateGiftcardOrder(body) {
  if (!body || typeof body !== "object") return { ok: false, error: "Bad request." };
  var card = findGiftCard(String(body.card || "").toLowerCase());
  if (!card) return { ok: false, error: "Choose a gift card." };

  var faceUsd = parseFloat(body.faceUsd);
  if (!isFinite(faceUsd) || faceUsd < card.minUsd || faceUsd > card.maxUsd) {
    return { ok: false, error: "Amount must be between $" + card.minUsd + " and $" + card.maxUsd + "." };
  }
  var code = String(body.code || "").trim();
  if (code.length < 6) return { ok: false, error: "Enter the gift card code(s)." };
  if (code.length > 2000) return { ok: false, error: "That code is too long." };

  var contact = String(body.contact || "").trim();
  if (!contact) return { ok: false, error: "Add a way to reach you (email or WhatsApp)." };

  var payoutMethod = String(body.payoutMethod || "").toLowerCase();
  var phone = null, wallet = null;
  if (payoutMethod === "momo") {
    phone = String(body.phone || "").replace(/\s+/g, "").trim();
    if (!PHONE_RE.test(phone)) return { ok: false, error: "Enter a valid mobile money number." };
  } else if (payoutMethod === "usdt") {
    wallet = String(body.wallet || "").trim();
    if (!WALLET_RE.test(wallet)) return { ok: false, error: "Enter a valid USDT wallet address." };
  } else {
    return { ok: false, error: "Choose how you want to be paid." };
  }

  return { ok: true, card: card, cardInfo: card, faceUsd: faceUsd, code: code, contact: contact, payoutMethod: payoutMethod, phone: phone, wallet: wallet };
}

export function newGiftcardOrder(input, env) {
  var card = input.cardInfo || input.card;
  var now = Date.now();
  var payoutFiat = Math.round(input.faceUsd * card.rate * 100) / 100;
  return {
    id: makeGiftcardReference(),
    card: card.id, cardName: card.name, region: card.region,
    faceUsd: input.faceUsd, rate: card.rate,
    payoutFiat: payoutFiat, payoutCurrency: (env && env.FIAT) || "GHS",
    code: input.code, contact: input.contact,
    payoutMethod: input.payoutMethod, phone: input.phone || null, wallet: input.wallet || null,
    status: "awaiting_review",
    createdAt: now
  };
}
