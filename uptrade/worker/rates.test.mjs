import assert from "node:assert";
import { median, adsPrice, buildQuote, getRates } from "./rates.js";

assert.equal(median([3, 1, 2]), 2);
assert.equal(median([1, 2, 3, 10]), 2.5);
// outlier ad (cheap bait at 5) is ignored by the median; low-max ad is filtered out
var ads = [{ price: "14.50", maxAmount: "5000" }, { price: "14.52", maxAmount: "8000" }, { price: "5", maxAmount: "50" },
           { price: "14.55", maxAmount: "9000" }, { price: "14.60", maxAmount: "2000" }, { price: "14.61", maxAmount: "3000" }];
assert.equal(adsPrice(ads, 100, 5), 14.55);
assert.ok(isNaN(adsPrice([{ price: "14", maxAmount: "5000" }], 100, 5)), "one advert is not enough");
// margin 0.5%: buy up, sell down around the mid
var q = buildQuote(14.5, 14.7, 0.5);
assert.deepEqual(q, { ref: 14.6, buy: 14.67, sell: 14.53 });
assert.equal(buildQuote(NaN, 14, 0.5), null);

// end-to-end with a fake Bybit
var calls = [];
globalThis.fetch = async function (url, opt) {
  calls.push(url);
  if (String(url).includes("/market/tickers")) return { ok: true, json: async () => ({ result: { list: [{ lastPrice: "97000" }] } }) };
  var b = JSON.parse(opt.body), base = b.tokenId === "USDT" ? 14.6 : 1400000;
  assert.ok(opt.headers["X-BAPI-SIGN"].length === 64);
  var drift = b.side === "1" ? 0.05 : -0.05;
  var items = [0, 1, 2, 3, 4].map(function (i) { return { price: String((base + drift * base / 100 * i).toFixed(2)), maxAmount: "99999" }; });
  if (b.tokenId === "BTC") items = [];                       // thin BTC book -> must fall back
  return { ok: true, json: async () => ({ result: { items: items } }) };
};
var r = await getRates({ FIAT: "GHS", MARGIN_PCT: "0.5", BYBIT_KEY: "k", BYBIT_SECRET: "s" });
assert.equal(r.fiat, "GHS"); assert.equal(r.marginPct, 0.5);
assert.ok(r.usdt.buy > r.usdt.ref && r.usdt.sell < r.usdt.ref);
assert.ok(Math.abs(r.usdt.buy / r.usdt.ref - 1.005) < 1e-3);
assert.equal(r.btcSource, "usdt-p2p-x-spot");
assert.ok(Math.abs(r.btc.ref - r.usdt.ref * 97000) / r.btc.ref < 0.01);
console.log("all worker tests passed", JSON.stringify({ usdt: r.usdt, btc: r.btc }));
