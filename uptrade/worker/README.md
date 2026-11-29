# Uptrade worker (rates + orders + automatic payout)

Three jobs, one Worker:
1. **`GET /rates`** — reads Bybit P2P adverts for USDT, BTC and LTC, applies your margin. Unchanged from before.
2. **`POST /order`** — a customer's buy request: validates it, locks the current rate for 15 minutes, and returns payment instructions (an amount and a reference to pay via Mobile Money).
3. **`POST /webhook/paystack`** — Paystack tells this the moment that payment lands. If the order is at or under `AUTO_CAP_USD`, it asks your [payout service](../payout-service/) to send the coin automatically — no human involved. Above the cap, or for any coin besides USDT right now, it alerts you instead and waits for you to send it by hand.

**Not wired up yet:** the buy page (`../index.html`) still uses the old "open an email draft" flow — it doesn't call `/order` yet. Get the pieces below working first (Paystack, the payout service, a few real test orders), then tell me and I'll switch the page over to show live payment instructions instead of opening an email client. Flipping that switch before the backend is proven would make the page look automatic when it isn't.

## How the rate is set (unchanged)
1. Reads the best 5 Bybit P2P adverts where merchants are *selling* the coin (the side you'd buy from) for each of USDT, BTC and LTC in your fiat, ignoring adverts with a max order below `MIN_ORDER`.
2. Takes the median of those adverts as the reference rate. (At least 2 adverts are needed, so one odd advert can't set the price.)
3. Customer **buys** at `reference × (1 + margin)`. Margin = `MARGIN_PCT` (0.5 = 0.50%).
4. If BTC or LTC adverts are too thin, that coin's rate = USDT P2P rate × that coin's live USDT spot price.

## Deploy

1. Create a free Cloudflare account, then `npm i -g wrangler` and `wrangler login`.
2. **Bybit** (rates): create an API key with **read-only P2P permission** (no trading, no withdrawals).
3. **KV storage for orders**: `wrangler kv namespace create ORDERS`, then paste the id it gives you into `wrangler.toml`'s `[[kv_namespaces]]` block.
4. **Paystack** (payment confirmation): sign up at paystack.com, enable Mobile Money collections for Ghana, and copy your **secret key** from Settings → API Keys. In your Paystack dashboard, set the webhook URL to `https://<your-worker>.workers.dev/webhook/paystack`.
5. **Alerts**: pick a long, hard-to-guess topic name and put `https://ntfy.sh/<your-topic>` as `ALERT_URL` in `wrangler.toml`. Install the ntfy app (or visit `ntfy.sh/<your-topic>` in a browser) and subscribe to that same topic — that's it, no account needed.
6. **Payout service**: set up [`../payout-service/`](../payout-service/) first and test it yourself (see its README) before pointing anything at it.
7. Edit `wrangler.toml` (`FIAT`, `MARGIN_PCT`, `ALLOWED_ORIGIN`, `MIN_USD`, `MAX_USD`, `AUTO_CAP_USD`).
8. Set the secrets (never paste these into the website or into chat):
   ```
   wrangler secret put BYBIT_KEY
   wrangler secret put BYBIT_SECRET
   wrangler secret put PAYSTACK_SECRET_KEY
   wrangler secret put PAYOUT_SERVICE_URL
   wrangler secret put PAYOUT_SHARED_SECRET
   ```
9. `wrangler deploy`.
10. Test `GET /rates` in a browser — you should see JSON with `usdt`, `btc`, `ltc` and `fiatPerUsd`. Compare against Bybit's own P2P page before trusting it.
11. Test `POST /order` with a tool like `curl` or Postman (see below), confirm you get payment instructions back and an alert fires on your phone.
12. Send yourself a real small Mobile Money payment matching an order's reference and amount, confirm the webhook fires, the order moves to `paid`, and — if it's at or under `AUTO_CAP_USD` — the payout service sends real USDT and you get a "sent" alert. Confirm it on tronscan.org.

```
curl -X POST https://<your-worker>.workers.dev/order \
  -H "Content-Type: application/json" \
  -d '{"coin":"usdt","usd":10,"wallet":"<a TRC-20 address you control>","contact":"you@example.com"}'
```

## What happens on payment mismatch, late payment, or payout failure

All three cases set the order to `awaiting_manual_payout` and send you an **urgent** alert instead
of guessing — a short payment, a payment after the 15-minute quote expired, or the payout service
being unreachable all fall back to "you handle it," never to silently sending the wrong amount.

## Tests

`node rates.test.mjs`, `node orders.test.mjs`, `node paystack.test.mjs` — pure logic, no network, run
any time you change this folder.
