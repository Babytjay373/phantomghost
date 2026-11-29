/* Uptrade rate service — Cloudflare Worker.
   Reads Bybit P2P adverts for USDT and BTC in your fiat, builds a reference rate, and applies your margin:
     customer BUYS from you at  reference × (1 + margin)
     customer SELLS to you at   reference × (1 − margin)
   GET /rates  ->  { fiat, marginPct, updated, usdt:{ref,buy,sell}, btc:{ref,buy,sell} }
   Secrets (never put these in the website): BYBIT_KEY, BYBIT_SECRET   (wrangler secret put ...)
   Vars: FIAT (default GHS), MARGIN_PCT (default 0.5), ALLOWED_ORIGIN, MIN_ORDER (default 100), TOP_N (default 5). */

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

/* sideA / sideB = price from each side of the book. Reference = midpoint, then apply margin. */
export function buildQuote(sideA, sideB, marginPct) {
  var ref = isFinite(sideA) && isFinite(sideB) ? (sideA + sideB) / 2 : NaN;
  if (!isFinite(ref)) return null;
  var m = marginPct / 100;
  return { ref: round(ref), buy: round(ref * (1 + m)), sell: round(ref * (1 - m)) };
}
function round(n) { return Math.round(n * 100) / 100; }

async function hmac(secret, msg) {
  var key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  var sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return Array.prototype.map.call(new Uint8Array(sig), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
}

async function fetchAds(env, token, side) {
  var body = JSON.stringify({ tokenId: token, currencyId: env.FIAT || "GHS", side: side, page: "1", size: "20" });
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

async function spotBtcUsdt() {   // public Bybit spot price, used only if BTC P2P adverts are too thin
  var res = await fetch("https://api.bybit.com/v5/market/tickers?category=spot&symbol=BTCUSDT");
  var j = await res.json();
  return parseFloat(j.result && j.result.list && j.result.list[0] && j.result.list[0].lastPrice);
}

export async function getRates(env) {
  var minOrder = parseFloat(env.MIN_ORDER || "100"), topN = parseInt(env.TOP_N || "5", 10), margin = parseFloat(env.MARGIN_PCT || "0.5");
  var out = { fiat: env.FIAT || "GHS", marginPct: margin, updated: new Date().toISOString() };
  var u = await Promise.all([fetchAds(env, "USDT", "1"), fetchAds(env, "USDT", "0")]);
  var usdtA = adsPrice(u[0], minOrder, topN), usdtB = adsPrice(u[1], minOrder, topN);
  out.usdt = buildQuote(usdtA, usdtB, margin);
  var btc = null;
  try {
    var b = await Promise.all([fetchAds(env, "BTC", "1"), fetchAds(env, "BTC", "0")]);
    btc = buildQuote(adsPrice(b[0], minOrder, topN), adsPrice(b[1], minOrder, topN), margin);
  } catch (e) { btc = null; }
  if (!btc && out.usdt) {                       // fallback: USDT P2P rate × live BTC/USDT
    var spot = await spotBtcUsdt();
    if (isFinite(spot)) btc = buildQuote(usdtA * spot, usdtB * spot, margin);
    if (btc) out.btcSource = "usdt-p2p-x-spot";
  }
  out.btc = btc;
  if (!out.usdt && !out.btc) throw new Error("no rates");
  return out;
}

export default {
  async fetch(req, env, ctx) {
    var cors = { "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*", "Access-Control-Allow-Methods": "GET", "Vary": "Origin" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    var url = new URL(req.url);
    if (url.pathname !== "/rates") return new Response("Not found", { status: 404, headers: cors });
    var cache = caches.default, hit = await cache.match(req);
    if (hit) return hit;
    try {
      var data = await getRates(env);
      var res = new Response(JSON.stringify(data), { headers: Object.assign({ "Content-Type": "application/json", "Cache-Control": "public, max-age=30" }, cors) });
      ctx.waitUntil(cache.put(req, res.clone()));
      return res;
    } catch (e) {
      return new Response(JSON.stringify({ error: "rates unavailable" }), { status: 503, headers: Object.assign({ "Content-Type": "application/json" }, cors) });
    }
  }
};
