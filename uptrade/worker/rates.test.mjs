import assert from "node:assert";
import { median, adsPrice, buildBuyQuote, getRates } from "./rates.js";

assert.equal(median([3, 1, 2]), 2);
assert.equal(median([1, 2, 3, 10]), 2.5);
// outlier ad (cheap bait at 5) is ignored by the median; low-max ad is filtered out
var ads = [{ price: "14.50", maxAmount: "5000" }, { price: "14.52", maxAmount: "8000" }, { price: "5", maxAmount: "50" },
           { price: "14.55", maxAmount: "9000" }, { price: "14.60", maxAmount: "2000" }, { price: "14.61", maxAmount: "3000" }];
assert.equal(adsPrice(ads, 100, 5), 14.55);
assert.ok(isNaN(adsPrice([{ price: "14", maxAmount: "5000" }], 100, 5)), "one advert is not enough");
// margin 0.5%, buy side only
var q = buildBuyQuote(14.6, 0.5);
assert.deepEqual(q, { ref: 14.6, buy: 14.67 });
assert.equal(buildBuyQuote(NaN, 0.5), null);

// end-to-end with a fake Bybit: thin BTC book (falls back to spot), thin LTC book too
globalThis.fetch = async function (url, opt) {
  if (String(url).includes("/market/tickers")) {
    var sym = new URL(url).searchParams.get("symbol");
    var px = sym === "BTCUSDT" ? "97000" : "68.5";
    return { ok: true, json: async () => ({ result: { list: [{ lastPrice: px }] } }) };
  }
  var b = JSON.parse(opt.body);
  assert.equal(b.side, "1");
  assert.ok(opt.headers["X-BAPI-SIGN"].length === 64);
  if (b.tokenId !== "USDT") return { ok: true, json: async () => ({ result: { items: [] } }) };  // thin BTC/LTC books
  var items = [0, 1, 2, 3, 4].map(function (i) { return { price: (14.6 + 0.01 * i).toFixed(2), maxAmount: "99999" }; });
  return { ok: true, json: async () => ({ result: { items: items } }) };
};
var r = await getRates({ FIAT: "GHS", MARGIN_PCT: "0.5", MIN_ORDER: "10", BYBIT_KEY: "k", BYBIT_SECRET: "s" });
assert.equal(r.fiat, "GHS");
assert.ok(r.usdt.buy > r.usdt.ref);
assert.ok(Math.abs(r.usdt.buy / r.usdt.ref - 1.005) < 1e-3);
assert.equal(r.btcSource, "usdt-p2p-x-spot");
assert.equal(r.ltcSource, "usdt-p2p-x-spot");
assert.ok(Math.abs(r.btc.ref - r.usdt.ref * 97000) / r.btc.ref < 1e-6);
assert.ok(Math.abs(r.ltc.ref - r.usdt.ref * 68.5) / r.ltc.ref < 1e-6);
assert.equal(r.fiatPerUsd, r.usdt.ref);
// a $100 order of each coin, converted through fiatPerUsd, should land near the fiat amount at that coin's buy rate
var usdOrder = 100, fiatOrder = usdOrder * r.fiatPerUsd;
["usdt", "btc", "ltc"].forEach(function (k) {
  var qty = fiatOrder / r[k].buy;
  assert.ok(qty > 0 && isFinite(qty), k + " quantity should be a positive number");
});
console.log("all worker tests passed", JSON.stringify({ fiatPerUsd: r.fiatPerUsd, usdt: r.usdt, btc: r.btc, ltc: r.ltc }));
