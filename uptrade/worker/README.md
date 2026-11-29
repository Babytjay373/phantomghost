# Uptrade rate service (Bybit P2P → your sell rate)

Browsers can't read Bybit P2P directly, so this tiny Cloudflare Worker does it and gives the website a clean rate.
This service is **buy-side only**: it prices what it costs you to source USDT, BTC and LTC, then adds your margin — the rate your customers pay when they buy from you.

**How the rate is set**
1. Reads the best 5 Bybit P2P adverts where merchants are *selling* the coin (the side you'd buy from) for each of USDT, BTC and LTC in your fiat, ignoring adverts with a max order below `MIN_ORDER`.
2. Takes the median of those adverts as the reference rate. (At least 2 adverts are needed, so one odd advert can't set the price.)
3. Customer **buys** at `reference × (1 + margin)`. Margin = `MARGIN_PCT` (0.5 = 0.50%).
4. If BTC or LTC adverts are too thin, that coin's rate = USDT P2P rate × that coin's live USDT spot price.

**Deploy (about 5 minutes)**
1. Create a free Cloudflare account, then `npm i -g wrangler` and `wrangler login`.
2. In Bybit, create an API key with **read-only P2P permission** (no trading, no withdrawals). P2P API access may need your Bybit account to be an approved P2P advertiser.
3. In this folder edit `wrangler.toml` (`FIAT`, `MARGIN_PCT`, `ALLOWED_ORIGIN`).
4. `wrangler secret put BYBIT_KEY` and `wrangler secret put BYBIT_SECRET` (paste them there, never in the website or in chat).
5. `wrangler deploy`, then put the `.../rates` URL into `../config.js` as `ratesUrl`.
6. Open the URL in a browser. You should see JSON with `usdt`, `btc` and `ltc`. Compare `ref` against Bybit's P2P page before going live.

Run the maths tests any time: `node rates.test.mjs`.
