# Uptrade worker (rates + orders + Morapay payment and payout)

Jobs, in one Worker:
1. **`GET /rates`** — reads Bybit P2P adverts for USDT and BTC, applies your margin. (LTC was dropped — see below.)
2. **`POST /order`** — a customer's buy request: validates it, locks Uptrade's own quote, and opens a **Morapay Checkout session** for the customer's full (marked-up) payment. A customer can optionally ask to **convert** the bought coin into the other one before it's sent (see "KYC and convert-before-send" below) — that requires an approved KYC account key.
3. The buy page and `order.html` call **Morapay's public API directly from the browser** (using a short-lived `session_secret`, never your API keys) to actually collect the Mobile Money payment.
4. **`POST /webhook/morapay`** — Morapay tells this the moment that Checkout completes. At or under `AUTO_CAP_USD` in USDT or BTC (whichever coin actually ships — see below), it fires a *second*, smaller Morapay buy — funded from Uptrade's own Morapay balance — to actually send the coin; above the cap, on any other coin, or if anything fails, it alerts you and waits for you to send it by hand.
5. **`POST /kyc/start`**, **`GET /kyc/:accountKey`** — the KYC routes a convert order needs. `GET /balance/:accountKey`, `POST /balance/:accountKey/convert`, `POST /balance/:accountKey/withdraw` also exist (a standing custodial balance, built in an earlier pass) but nothing in the current front end calls them — see "Standing-balance routes" below.

## The hybrid-margin design, in full

Morapay's own buy/sell API has no markup field — Morapay sets the rate, collects the payment, and sends the coin, all at its own rate. If Uptrade just forwarded customers into Morapay's buy flow directly, **Morapay would keep the entire margin**, not Uptrade.

So the margin lives in a gap between two separate Morapay calls instead:

1. The customer pays Uptrade's own Bybit-derived, margin-inclusive price (`order.fiatAmount`) through a **Checkout** session — this is a flat "pay this amount" product, no markup logic involved, just payment collection.
2. Once that's confirmed, Uptrade's Worker creates its own **quote + buy** for a *smaller* amount (`order.costFiatAmount` — the same price with Uptrade's margin stripped back out), funded from Uptrade's own settled Morapay balance, sending the coin to the customer.
3. The difference between what the customer paid and what Uptrade spent is Uptrade's margin. It accumulates in Uptrade's Morapay balance and is withdrawn normally (`POST /v2/settlements/withdraw`), same as any other Morapay merchant balance.

**What I could not confirm, and verified instead of guessing:**
- ✅ **LTC isn't supported.** Morapay's own OpenAPI spec lists only BTC, USDC, USDT, GHS, NGN, KES, USD, EUR, GBP as money currencies — no LTC, anywhere. Confirmed from the spec itself, not assumed. LTC is gone from the coin list entirely.
- ❓ **USDT's real settlement network.** Morapay's documented chains are Ethereum, Base, Arbitrum, Optimism, Polygon, BNB and Solana — no TRON appears anywhere. Their "checkout tokens" table shows USDT only on Solana. Wallet validation here accepts both an EVM-style (`0x...`) and a Solana-style address until a real test buy confirms which one Morapay actually sends to. **Send yourself a tiny real test order before trusting this with a customer's money, and tighten the wallet regex in `orders.js` once you know.**
- ❓ **Whether `POST /v2/buys` can be funded from Uptrade's own balance at all**, without re-collecting from a payer. The request schema makes `payment_method`/`phone_number` optional (not required), which is the basis for this design, but Morapay's docs don't say outright what an omitted `payment_method` does. `createBuy()` in `morapay.js` deliberately omits them — **test this exact call against TEST keys first.** If it instead tries to charge someone, every auto-send attempt will fail cleanly and fall back to a manual alert (see `index.js`'s `attemptAutoSend`) — it will never silently double-charge a customer, but it also won't actually auto-send until this is confirmed to work as hoped.
- ❓ **The exact webhook event `type` for a completed Checkout.** Morapay's docs only show one example event, for their separate Payment Links product (`payment_link.paid`). The webhook handler here matches on `data.status === "COMPLETED"` plus a reference match instead of a specific `type` string, which should be more robust to this — but confirm against a real test webhook once you can see one land.

## KYC and convert-before-send

A customer can buy one coin (say USDT) and have the *other* one (BTC) actually sent to their
wallet. There's no standing balance and no step where Uptrade holds the customer's crypto between
orders — the conversion happens as part of sourcing the coin for this one order, the same moment
the normal (non-converted) flow sources the coin it was asked for. Because Uptrade is still briefly
the one holding the money while it sources a *different* asset than what was priced, converting is
gated on Morapay's hosted end-user KYC, same reasoning as the hybrid-margin design's trust model.

**Account keys, not logins.** There's no username/password system. `POST /kyc/start` mints a long,
random `accountKey` (if the caller doesn't already have one) and returns it along with a Morapay
hosted-KYC `redirectUrl`. The front end stores that key (account.html keeps it in `localStorage`)
and the customer pastes it into the buy page's "Convert to…" box — it's a bearer credential:
whoever has it can place a convert order under that verification, so treat it like a password,
never put it in a URL you'd log or share.

**The flow:**
1. `POST /kyc/start { email, accountKey? }` → mints an `accountKey` if none was given, starts a
   Morapay KYC session, stores its id against that account, returns `{ accountKey, status, redirectUrl }`.
   Send the customer to `redirectUrl` to complete Morapay's hosted ID check. (`account.html` is
   this step's whole UI — a page with nothing but this and a status check.)
2. `GET /kyc/:accountKey` → re-polls Morapay for that account's current status (`pending` /
   `in_review` / `approved` / `declined`) and stores it. Call this when the customer returns from
   the hosted flow.
3. Once `status` is `approved`, `POST /order` with `{ coin, usd, convertTo, accountKey, wallet, contact }`
   is accepted — `wallet` must match `convertTo`'s format, since that's the coin actually sent, not
   `coin`. Without an approved account key for the given `accountKey` it's refused with 403.
   `validateOrder` in `orders.js` can only check that an `accountKey` was supplied at all — the
   actual KYC-approved check needs KV, so it lives in `index.js`'s `handleCreateOrder`. The order's
   quote is still locked in `coin`'s own price (`fiatAmount`, `costFiatAmount`) — only the coin
   Morapay is asked to source and send changes.
4. When the webhook confirms payment, `attemptAutoSend` buys `order.convertTo` (if set) instead of
   `order.coin` for the same `costFiatAmount` — Morapay's own rate for that swap is what the
   customer actually gets, so no separate conversion math is needed for the real send. The
   quantity actually delivered comes back on the buy's own `receive` field and is stored as
   `order.deliveredQty`/`order.deliveredCoin` for `order.html` to show, since `order.coinQty` was
   priced in the original coin, not the delivered one. If auto-send isn't eligible (over the cap)
   or the buy fails, it falls back to `awaiting_manual_payout` exactly like a non-converted order,
   with the alert including an estimated converted quantity (priced off the unmarked reference
   rate) for whoever sends it by hand.

**What's unconfirmed, same spirit as the rest of this doc:**
- ❓ **The KYC session id.** Morapay's documented response for starting a session is only
  `{ status, redirect_url }` — no session id. `kyc.js` reuses the `Idempotency-Key` it generates
  as the id for the later `GET /v2/kyc/{session_id}` lookup, since that path param's format
  matches the Idempotency-Key pattern exactly. This is inferred, not documented — confirm against
  a real response once KYB is approved, and watch for a 404 on that lookup if it's wrong.
- ❓ **KYC country/fiat_code.** `startKycSession` hardcodes `country: "GH"` and defaults
  `fiat_code` to `env.FIAT` — fine while Uptrade only serves Ghana; revisit if that changes.

## Standing-balance routes (`ledger.js`, `GET/POST /balance/*`)

An earlier pass built a full custodial balance system: credit a coin to an account key instead of
sending it, convert between held coins, withdraw to a wallet later. `ledger.js` (pure balance math
— credit, debit, convert, all fail-closed) and the `/balance/:accountKey`, `/balance/:accountKey/convert`,
`/balance/:accountKey/withdraw` routes in `index.js` still exist and are still tested
(`ledger.test.mjs`, plus the standing-balance check in `index.test.mjs`), but nothing in the current
buy flow credits a balance anymore — "keep" was dropped in favor of convert-before-send above. The
routes are kept, deliberately not deleted, in case a standing-balance feature is wanted again later;
today they only ever return an empty balance for any account key.

## Deploy

1. Create a free Cloudflare account, then `npm i -g wrangler` and `wrangler login`.
2. **Bybit** (rates): create an API key with **read-only P2P permission** (no trading, no withdrawals).
3. **KV storage for orders**: `wrangler kv namespace create ORDERS`, then paste the id it gives you into `wrangler.toml`'s `[[kv_namespaces]]` block.
4. **Morapay**: sign up at business.morapay.io, create a **TEST** key pair (Developers → API keys), and create a webhook endpoint (Developers → Webhooks) pointed at `https://<your-worker>.workers.dev/webhook/morapay` — save the endpoint secret it shows you once.
5. **Alerts**: pick a long, hard-to-guess topic name and put `https://ntfy.sh/<your-topic>` as `ALERT_URL` in `wrangler.toml`. Install the ntfy app (or visit `ntfy.sh/<your-topic>` in a browser) and subscribe to that same topic.
6. Edit `wrangler.toml` (`FIAT`, `MARGIN_PCT`, `ALLOWED_ORIGIN`, `MIN_USD`, `MAX_USD`, `AUTO_CAP_USD`).
7. Set the secrets (never paste these into the website or into chat):
   ```
   wrangler secret put BYBIT_KEY
   wrangler secret put BYBIT_SECRET
   wrangler secret put MORAPAY_PUBLIC_KEY
   wrangler secret put MORAPAY_SECRET_KEY
   wrangler secret put MORAPAY_WEBHOOK_SECRET
   ```
8. `wrangler deploy`.
9. Test `GET /rates` in a browser — you should see JSON with `usdt`, `btc` and `fiatPerUsd`.
10. **With TEST keys**, create a real order through the buy page, pay with a real phone number on Morapay's test rail, and confirm: the webhook fires, the order moves to `paid`, the second (cost-basis) buy either succeeds (`sent`, with Morapay's buy id shown) or fails cleanly into `awaiting_manual_payout` with an alert. Either outcome is fine for a first test — a clean failure proves the fail-safe works; a success proves the whole loop works. Check your Morapay dashboard's TEST transaction list to see both calls.
11. Only switch `MORAPAY_PUBLIC_KEY`/`MORAPAY_SECRET_KEY` to `pk_live_*`/`sk_live_*` once step 10 has worked, and raise `AUTO_CAP_USD` gradually.

## What happens on payment mismatch, late payment, or buy failure

All of these set the order to `awaiting_manual_payout` and send an **urgent** alert instead of
guessing — a payment confirmed after the 15-minute quote expired, or the cost-basis buy failing
or coming back `pending` instead of `succeeded`, all fall back to "you handle it," never to
reporting a send that didn't actually happen.

## Tests

`node rates.test.mjs`, `node orders.test.mjs`, `node morapay.test.mjs`, `node ledger.test.mjs`,
`node kyc.test.mjs`, `node index.test.mjs` — the first five are pure logic with no network;
`index.test.mjs` is a full integration test of the Worker's routes against a fake KV store and a
mocked Morapay/Bybit network, covering the happy path, a forged webhook signature, over-the-cap
orders, a failed auto-send, a `pending` (not yet `succeeded`) buy, webhook redelivery, and the full
KYC → convert-before-send flow (under the cap, over the cap, and a failed auto-send, all for a
converted order). Run all six any time you change this folder.

## The old payout-service folder

`../payout-service/` (a self-hosted Node service holding a TRON private key) is no longer wired
into `index.js` — Morapay now handles sending the coin itself, which is why the hybrid design
above exists. That folder is kept only as a fallback if you ever want to bypass Morapay's ramp
product entirely for a given coin; it is not part of the default flow.

## Deploying without a computer: the Cloudflare web dashboard

If you don't have `wrangler`/a terminal handy, `bundle.js` is this whole Worker as one file,
built to paste straight into Cloudflare's web dashboard editor. Regenerate it with
`node build-bundle.js` after any change to the separate files, and check it still behaves
identically with `node bundle.test.mjs` before you deploy it. The separate files stay the real
source — never hand-edit `bundle.js`.

Dashboard steps (dash.cloudflare.com, works fine from a phone browser):
1. **Workers & Pages → KV → Create namespace**, name it `ORDERS`.
2. **Workers & Pages → Create → Create Worker**, name it (e.g. `uptrade-rates`), deploy the default.
3. Open it → **Edit code**, select all, delete, paste in the full contents of `bundle.js`, **Deploy**.
4. **Settings → Variables and Secrets**: add `FIAT`, `MARGIN_PCT`, `MIN_ORDER`, `TOP_N`, `MIN_USD`, `MAX_USD`, `AUTO_CAP_USD`, `ALLOWED_ORIGIN`, `ALERT_URL` as plain text variables (same values as `wrangler.toml` above); add `BYBIT_KEY`, `BYBIT_SECRET`, `MORAPAY_PUBLIC_KEY`, `MORAPAY_SECRET_KEY`, `MORAPAY_WEBHOOK_SECRET` as **encrypted** secrets.
5. **Settings → Bindings → KV Namespace Bindings**: add one, variable name `ORDERS`, pointed at the namespace from step 1.
6. Save — the Worker redeploys itself. Its URL is shown at the top of the Worker's page (`https://<name>.<your-subdomain>.workers.dev`).

## Testing without Bybit set up yet: manual rate mode

If you haven't got your Bybit API key sorted yet, set `MANUAL_USDT_REF` (and optionally
`MANUAL_BTC_REF`) as plain Cloudflare variables — no secret, no API key — and leave `BYBIT_KEY`
unset. The Worker then prices off those fixed numbers instead of calling Bybit at all; your margin
still applies on top exactly as it does in live mode, so the whole order → payment → payout flow
can be tested end to end. Update the numbers by hand whenever you want to simulate the market
moving — this mode never fetches a real rate from anywhere. The moment you set a real `BYBIT_KEY`,
it takes over automatically and manual mode is ignored, so you don't have to remove anything later.
