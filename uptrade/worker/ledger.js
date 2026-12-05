/* Uptrade — custodial balance ledger. Pure functions, no network/KV access, so money-safety logic
   is fully unit-testable without mocking storage.

   Design: when a customer chooses to "keep" a buy instead of sending it to their own wallet, no
   coin is sent anywhere at order time — the coin they bought is simply credited to a balance under
   their account key, inside the same ORDERS KV namespace (key "bal:<accountKey>"). Uptrade's own
   Morapay fiat balance already holds what backs that credit (see worker/README.md's hybrid-margin
   design) — nothing needs to move until the customer later converts or withdraws, which keeps this
   feature from ever needing a premature, un-asked-for Morapay buy.

   Conversion between held coins is priced off rates[coin].ref — the UNMARKED reference rate, not
   .buy — because Uptrade's margin was already collected once, at purchase time; a held balance
   converting between coins it already owns isn't a new sale and shouldn't be charged a second
   margin. Withdrawal (actually sending a held coin to an external wallet) is a different step,
   handled in index.js, which does perform a real Morapay buy — see that file.

   Balance amounts are plain JS numbers rounded to a fixed precision per coin to avoid float drift
   compounding across many small credits/debits/conversions. */

var DECIMALS = { usdt: 6, btc: 8 };

function roundCoin(coin, n) {
  var d = DECIMALS[coin] || 8;
  var f = Math.pow(10, d);
  return Math.round(n * f) / f;
}

/* The account key doubles as the only credential this feature has (no login system) — long and
   random enough that it isn't guessable, unlike the order reference (see README's disclosed
   order-id-guessing caveat). Treat it like a bearer secret: whoever holds it can see and spend
   the balance it names. */
export function makeAccountKey() {
  var chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  var bytes = new Uint8Array(40);
  crypto.getRandomValues(bytes);
  var out = "ak_";
  for (var i = 0; i < 40; i++) out += chars[bytes[i] % chars.length];
  return out;
}

export function emptyBalance() {
  return { usdt: 0, btc: 0, kyc: { status: "none", sessionId: null } };
}

export function parseBalance(raw) {
  if (!raw) return emptyBalance();
  var b;
  try { b = JSON.parse(raw); } catch (e) { return emptyBalance(); }
  var out = emptyBalance();
  if (isFinite(b.usdt)) out.usdt = b.usdt;
  if (isFinite(b.btc)) out.btc = b.btc;
  if (b.kyc && typeof b.kyc === "object") out.kyc = { status: b.kyc.status || "none", sessionId: b.kyc.sessionId || null };
  return out;
}

export function creditBalance(balance, coin, qty) {
  if (!DECIMALS[coin] || !isFinite(qty) || qty <= 0) return balance;
  var out = JSON.parse(JSON.stringify(balance));
  out[coin] = roundCoin(coin, out[coin] + qty);
  return out;
}

/* Fails closed: returns { ok:false } rather than letting a balance go negative. Callers must check
   .ok before treating a debit (convert, withdraw) as having happened. */
export function debitBalance(balance, coin, qty) {
  if (!DECIMALS[coin] || !isFinite(qty) || qty <= 0) return { ok: false, error: "Bad amount." };
  if (balance[coin] < qty) return { ok: false, error: "Insufficient balance." };
  var out = JSON.parse(JSON.stringify(balance));
  out[coin] = roundCoin(coin, out[coin] - qty);
  return { ok: true, balance: out };
}

/* Converts fromQty of fromCoin into toCoin at Uptrade's unmarked reference rate (rates[x].ref, in
   the same fiat for both coins, so it cancels out) — no margin, see the file header. Returns
   { ok:false } on insufficient balance or missing/invalid rates, never a partial conversion. */
export function convertBalance(balance, fromCoin, toCoin, fromQty, rates) {
  if (fromCoin === toCoin) return { ok: false, error: "Pick two different coins." };
  if (!DECIMALS[fromCoin] || !DECIMALS[toCoin]) return { ok: false, error: "Unsupported coin." };
  var fromRate = rates && rates[fromCoin] && rates[fromCoin].ref;
  var toRate = rates && rates[toCoin] && rates[toCoin].ref;
  if (!isFinite(fromRate) || !isFinite(toRate) || toRate <= 0) return { ok: false, error: "Rates unavailable right now." };
  var debit = debitBalance(balance, fromCoin, fromQty);
  if (!debit.ok) return debit;
  var toQty = roundCoin(toCoin, (fromQty * fromRate) / toRate);
  var credited = creditBalance(debit.balance, toCoin, toQty);
  return { ok: true, balance: credited, toQty: toQty };
}

export function isKycApproved(balance) { return !!(balance && balance.kyc && balance.kyc.status === "approved"); }
