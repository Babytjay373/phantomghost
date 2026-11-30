/* Uptrade rate service — Cloudflare Worker.
   Reads Bybit P2P adverts for USDT, BTC and LTC in your fiat, builds a reference rate, and applies your margin:
     customer BUYS from you at  reference × (1 + margin)
   This service is buy-side only (Uptrade sells coins to customers; it doesn't buy from them).
   GET /rates  ->  { fiat, marginPct, updated, usdt:{ref,buy}, btc:{ref,buy}, ltc:{ref,buy} }
   Secrets (never put these in the website): BYBIT_KEY, BYBIT_SECRET   (wrangler secret put ...)
   Vars: FIAT (default GHS), MARGIN_PCT (default 0.5), ALLOWED_ORIGIN, MIN_ORDER (default 10), TOP_N (default 5). */

export function median(nums) {
  var a = nums.filter(function (n) { return isFinite(n) && n > 0; }).sort(function (x, y) { return x - y; });
  if (!a.length) return NaN;
  var m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/* ads: array of { price, minAmount, maxAmount } already ordered best-first by Bybit. */
export function adsPrice(ads, minOrder, topN) {
  var usable = (ads || []).filter(function (ad) {
    var p = parseFloat(ad.price), max = parseFloat(ad.maxAmount);
    return p > 0 && (!isFinite(max) || max >= minOrder);
  }).slice(0, topN).map(function (ad) { return parseFloat(ad.price); });
  return usable.length >= 2 ? median(usable) : NaN;   // need at least 2 adverts so one odd ad can't set the rate
}

/* Uptrade only sells coins to customers, so only the "customer buys" (Bybit side 1 = sell orders we buy against) side matters. */
export function buildBuyQuote(ref, marginPct) {
  if (!isFinite(ref)) return null;
  return { ref: round(ref), buy: round(ref * (1 + marginPct / 100)) };
}
function round(n) { return Math.round(n * 1e6) / 1e6 >= 1 ? Math.round(n * 100) / 100 : Math.round(n * 1e6) / 1e6; }

async function hmac(secret, msg) {
  var key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  var sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return Array.prototype.map.call(new Uint8Array(sig), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
}

async function fetchAds(env, token) {
  // side "1" = adverts where the merchant is selling the coin, i.e. where WE buy it to resell to customers.
  var body = JSON.stringify({ tokenId: token, currencyId: env.FIAT || "GHS", side: "1", page: "1", size: "20" });
  var ts = String(Date.now()), recv = "5000";
  var sign = await hmac(env.BYBIT_SECRET, ts + env.BYBIT_KEY + recv + body);
  var res = await fetch((env.BYBIT_BASE || "https://api.bybit.com") + "/v5/p2p/item/online", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-BAPI-API-KEY": env.BYBIT_KEY, "X-BAPI-TIMESTAMP": ts, "X-BAPI-RECV-WINDOW": recv, "X-BAPI-SIGN": sign },
    body: body
  });
  if (!res.ok) throw new Error("bybit " + res.status);
  var j = await res.json();
  var r = j.result || {};
  return r.items || (r.data && r.data.items) || [];
}

async function spotUsdt(symbol) {   // public Bybit spot price, used only when a coin's P2P book is too thin
  var res = await fetch("https://api.bybit.com/v5/market/tickers?category=spot&symbol=" + symbol);
  var j = await res.json();
  return parseFloat(j.result && j.result.list && j.result.list[0] && j.result.list[0].lastPrice);
}

var FALLBACK_SPOT = { btc: "BTCUSDT", ltc: "LTCUSDT" };

/* Manual mode: set MANUAL_USDT_REF (and optionally MANUAL_BTC_REF) as plain Cloudflare variables
   — no API key needed — and the Worker prices off those fixed numbers instead of calling Bybit.
   Your own margin still applies on top, same as the live-rate path. This exists so you can test
   and run orders before Bybit is wired up, or as a manual fallback if Bybit is ever down. Update
   these numbers yourself, by hand, whenever the real market rate moves — nothing here watches the
   market for you in this mode. */
export function isManualMode(env) { return !env.BYBIT_KEY && !!env.MANUAL_USDT_REF; }

export function getManualRates(env) {
  var margin = parseFloat(env.MARGIN_PCT || "0.5");
  var usdtRef = parseFloat(env.MANUAL_USDT_REF);
  var out = { fiat: env.FIAT || "GHS", marginPct: margin, updated: new Date().toISOString(), manual: true };
  out.usdt = buildBuyQuote(usdtRef, margin);
  out.fiatPerUsd = isFinite(usdtRef) ? Math.round(usdtRef * 10000) / 10000 : null;
  if (env.MANUAL_BTC_REF) out.btc = buildBuyQuote(parseFloat(env.MANUAL_BTC_REF), margin);
  if (!out.usdt && !out.btc) throw new Error("no manual rates set");
  return out;
}

export async function getRates(env) {
  if (isManualMode(env)) return getManualRates(env);
  var minOrder = parseFloat(env.MIN_ORDER || "10"), topN = parseInt(env.TOP_N || "5", 10), margin = parseFloat(env.MARGIN_PCT || "0.5");
  var out = { fiat: env.FIAT || "GHS", marginPct: margin, updated: new Date().toISOString() };

  var usdtAds = await fetchAds(env, "USDT");
  var usdtRef = adsPrice(usdtAds, minOrder, topN);     // 1 USDT in fiat
  out.usdt = buildBuyQuote(usdtRef, margin);
  // USDT tracks the US dollar closely, so its unmarked P2P reference is also the best available fiat-per-USD
  // rate for converting a customer's dollar order size into their local currency — no separate FX feed needed.
  out.fiatPerUsd = isFinite(usdtRef) ? Math.round(usdtRef * 10000) / 10000 : null;

  var coins = [{ k: "btc", token: "BTC" }, { k: "ltc", token: "LTC" }];
  for (var i = 0; i < coins.length; i++) {
    var c = coins[i], ref = NaN;
    try { ref = adsPrice(await fetchAds(env, c.token), minOrder, topN); } catch (e) { ref = NaN; }
    if (!isFinite(ref) && isFinite(usdtRef) && FALLBACK_SPOT[c.k]) {
      var spot = await spotUsdt(FALLBACK_SPOT[c.k]);   // coin price in USDT
      if (isFinite(spot)) { ref = usdtRef * spot; out[c.k + "Source"] = "usdt-p2p-x-spot"; }
    }
    out[c.k] = buildBuyQuote(ref, margin);
  }

  if (!out.usdt && !out.btc && !out.ltc) throw new Error("no rates");
  return out;
}

/* The deployed entry point is index.js, which wires this into /rates plus the order/payout routes.
   rates.js stays request-handler-free so its pure functions (and getRates) can be unit tested with
   no mock Request/Response plumbing. */
