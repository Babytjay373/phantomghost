# Uptrade worker (rates + orders + Morapay payment and payout)

Jobs, in one Worker:
1. **`GET /rates`** — reads Bybit P2P adverts for USDT and BTC, applies your margin. (LTC was dropped — see below.)
2. **`POST /order`** — a customer's buy request: validates it, locks Uptrade's own quote, and opens a **Morapay Checkout session** for the customer's full (marked-up) payment. The customer picks a **destination** — send to their own wallet (the original flow), or **keep** it in a custodial Uptrade balance instead — and, either way, can optionally **convert** the bought coin into the other one. Keeping and converting are both gated on an approved KYC account key; see "KYC, keep and convert" below.
3. The buy page and `order.html` call **Morapay's public API directly from the browser** (using a short-lived `session_secret`, never your API keys) to actually collect the Mobile Money payment.
4. **`POST /webhook/morapay`** — Morapay tells this the moment that Checkout completes. A **kept** order is credited straight to the custodial balance, instantly, with no Morapay call. A **sent** order, at or under `AUTO_CAP_USD` in USDT or BTC (whichever coin actually ships), fires a second, smaller Morapay buy — funded from Uptrade's own Morapay balance — to actually send the coin; above the cap, on any other coin, or if anything fails, it alerts you and waits for you to send it by hand.
5. **`POST /kyc/start`**, **`GET /kyc/:accountKey`**, **`GET /balance/:accountKey`**, **`POST /balance/:accountKey/convert`**, **`POST /balance/:accountKey/withdraw`** — the custody feature's own routes, covered below. `account.html` is the front end for all five.
6. **`POST /sell-order`** / **`GET /sell-order/:id`** — the sell side (`sell.html` is the front end): a customer deposits USDT to a one-time address, Morapay's `crypto_collection.*` webhook confirms it, and the Worker sells it and pays the customer out to their bank or mobile money (MTN, Telecel, AirtelTigo) — see "Sell crypto for cash" below for the full design and what's still unconfirmed.
7. **`POST /webhook/telegram`** — a small support bot (see "Telegram support bot" below): instant replies to `/start`, `/help`, and an order reference (buy or sell), with anything else getting an honest "a person will reply" plus an alert to you.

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

## KYC, keep and convert

At buy time, a customer picks where the coin goes:
- **Send** (the original flow) — straight to their own wallet, same as always.
- **Keep** — credited instantly to a custodial Uptrade balance (`ledger.js`) instead of sent anywhere.

Either way, they can also ask to **convert** the bought coin into the other one:
- Converting on a **sent** order sources the *other* coin via a real Morapay buy at send time
  (same mechanism as the normal auto-send, just asking Morapay for a different `receive_currency`).
- Converting on a **kept** order is instant — pure bookkeeping, priced off Uptrade's own unmarked
  reference rate, no Morapay call involved at all, since nothing is being sent anywhere.

Because keeping and converting both mean Uptrade is holding (or re-sourcing) the customer's money
for longer/differently than a plain send, both are gated on Morapay's hosted end-user KYC, same
trust reasoning as the hybrid-margin design.

**Account keys, not logins.** There's no username/password system. `POST /kyc/start` mints a long,
random `accountKey` (if the caller doesn't already have one) and returns it along with a Morapay
hosted-KYC `redirectUrl`. `account.html` stores that key in `localStorage` and is also where the
customer watches their balance, converts, and withdraws; the buy page just asks for the key when
"Keep" or "Convert" is chosen. It's a bearer credential — whoever has it can spend that balance or
place a convert/keep order under that verification, so treat it like a password, never put it in a
URL you'd log or share.

**The flow:**
1. `POST /kyc/start { email, accountKey? }` → mints an `accountKey` if none was given, starts a
   Morapay KYC session, stores its id against that account, returns `{ accountKey, status, redirectUrl }`.
   Send the customer to `redirectUrl` to complete Morapay's hosted ID check.
2. `GET /kyc/:accountKey` → re-polls Morapay for that account's current status (`pending` /
   `in_review` / `approved` / `declined`) and stores it. Call this when the customer returns from
   the hosted flow.
3. Once `status` is `approved`, `POST /order` with `{ coin, usd, keep?, convertTo?, accountKey, wallet?, contact }`
   is accepted. `keep` needs no `wallet`; sending needs one matching `convertTo`'s format if set, else
   `coin`'s. Without an approved account key (when `keep` or `convertTo` is set) it's refused with 403.
   `validateOrder` in `orders.js` can only check that an `accountKey` was supplied at all — the
   actual KYC-approved check needs KV, so it lives in `index.js`'s `handleCreateOrder`. The order's
   quote is still locked in `coin`'s own price (`fiatAmount`, `costFiatAmount`) regardless — only
   where/what Uptrade ends up sourcing changes.
4. When the webhook confirms payment:
   - **Kept**: credits `order.convertTo || order.coin` straight to the balance under `order.accountKey`.
     If converting, the credited quantity is `order.coinQty` priced through both coins' unmarked
     reference rates (`rates[coin].ref` / `rates[convertTo].ref`) — instant, no Morapay call. If
     rates are unavailable right now, it credits the coin actually bought instead of guessing a
     converted figure, and alerts you to convert it by hand if the customer expected the other coin.
   - **Sent**: `attemptAutoSend` buys `order.convertTo` (if set) instead of `order.coin` for the
     same `costFiatAmount` — Morapay's own rate for that swap is what the customer actually gets,
     so no separate conversion math is needed. The quantity actually delivered comes back on the
     buy's own `receive` field and is stored as `order.deliveredQty`/`order.deliveredCoin` for
     `order.html` to show, since `order.coinQty` was priced in the original coin. If auto-send
     isn't eligible (over the cap) or the buy fails, it falls back to `awaiting_manual_payout`,
     with the alert including an estimated converted quantity for whoever sends it by hand.
5. `GET /balance/:accountKey` → `{ usdt, btc, kycStatus }`. No secrets in the response.
6. `POST /balance/:accountKey/convert { fromCoin, toCoin, amount }` → the same instant, margin-free
   swap as a kept+converted order, but for coins already sitting in the balance. Fails closed (400)
   on an insufficient balance, a missing rate, or converting a coin into itself.
7. `POST /balance/:accountKey/withdraw { coin, qty, wallet }` → debits the balance **first**, then
   performs a real Morapay quote + buy (same mechanism as `attemptAutoSend`, costed at the unmarked
   reference rate) to send it to an external wallet. If that buy fails, the debit is rolled back and
   an urgent alert fires — a failed withdrawal can never silently lose the customer's balance.

**What's unconfirmed, same spirit as the rest of this doc:**
- ❓ **The KYC session id.** Morapay's documented response for starting a session is only
  `{ status, redirect_url }` — no session id. `kyc.js` reuses the `Idempotency-Key` it generates
  as the id for the later `GET /v2/kyc/{session_id}` lookup, since that path param's format
  matches the Idempotency-Key pattern exactly. This is inferred, not documented — confirm against
  a real response once KYB is approved, and watch for a 404 on that lookup if it's wrong.
- ❓ **KYC country/fiat_code.** `startKycSession` hardcodes `country: "GH"` and defaults
  `fiat_code` to `env.FIAT` — fine while Uptrade only serves Ghana; revisit if that changes.

## Sell crypto for cash, paid out to a bank or mobile money

Uptrade's pitch is buy *or* sell, cash↔any coin, paid out wherever the customer wants. This is
the sell side: a customer deposits USDT to a one-time address, Uptrade sells it at Morapay's real
rate and pays the customer a smaller, margin-adjusted amount to their bank or mobile money (MTN,
Telecel, AirtelTigo). Built against Morapay's **real, confirmed** API (read directly from
`docs.morapay.io`, not guessed) — the pieces below, plus the open questions after them, which
still need a real answer before this touches a customer's actual deposit.

**Files:** `sell.js` (pure quote-lock + validation, mirrors `orders.js`), new functions in
`morapay.js` (`createCryptoCollection`, `createSell`, `createRecipient`, `createPayout`), and
`index.js`'s `handleCreateSellOrder`, `handleGetSellOrder`, `handleCryptoCollectionEvent`.
Front end: `sell.html`/`sell.js` (the sell form) and `sell-order.html`/`sell-order.js` (deposit
address + status, mirroring `order.html`'s pattern).

**The Morapay pieces, confirmed from their docs:**
- `POST /v2/crypto-collections` — creates a one-time deposit address for the customer to send
  USDC or USDT to (`amount`, `network`, `reference`, optional `expires_in_seconds`). Statuses:
  `pending` → `paid` (or `underpaid`/`expired`/`held`). By default the net amount lands in
  Uptrade's own Morapay balance; `payout_recipient_id` can redirect it to a wallet instead.
  Webhooks: `crypto_collection.completed`, `.forwarded`, `.expired`.
- `POST /v2/quotes` (same endpoint as the buy side, opposite `direction`) → a firm `quote_id`,
  valid 5 minutes, usable once — for the *sell* leg, converting Uptrade's collected crypto to fiat.
- `POST /v2/sells { quote_id, account_number+bank_code | phone_number+network_provider }` —
  executes the sell. All three destination fields are **optional** (only `quote_id` is required),
  which mirrors the exact same unconfirmed mechanic the buy side's `createBuy()` already leans on
  (see the hybrid-margin section above) — does an empty destination settle to Uptrade's own
  balance? Same open question, same answer needed for both sides.
- `POST /v2/recipients { type, currency, details }` → a saved payout recipient (bank or mobile
  money), returns a `recipient_id`.
- `POST /v2/payouts { payout, recipient_id }` → pays out from Uptrade's **own** settled balance to
  a saved recipient. This is the piece that makes margin work on the sell side (below).
- Webhooks for the ramp order itself: `ramp.payment_received` (crypto deposit confirmed),
  `ramp.completed` (fiat paid out), `ramp.failed`/`.cancelled`/`.expired`.
- **LIVE buys and sells need at least one business owner with completed personal KYC** (confirmed
  from the docs — KYB is optional and only raises limits). **TEST keys can create quotes but a
  TEST buy or sell itself is rejected with `403 auth.forbidden, issue: live_only`** — there is no
  way to test the full sell flow end-to-end without a LIVE key and a real small transaction.

**The flow, mirroring the buy side's hybrid margin exactly, just reversed:**
1. `POST /sell-order { coin: "usdt", coinAmt, payoutMethod: "bank"|"momo", ...payoutMethod's fields, contact }`
   → locks a **customer-facing** payout amount off Uptrade's own (Bybit-derived) reference rate,
   with the margin taken *off* instead of added on (the customer gets less than market, mirroring
   the buy side's markup) — this fixes how much fiat the customer will actually receive, same role
   `fiatAmount` plays on the buy side. Opens a `crypto-collection` deposit address and returns it.
   Only USDT is sellable (see below for why BTC isn't).
2. Customer sends the USDT to that address. Morapay's `crypto_collection.*` webhook fires on every
   status change; `handleCryptoCollectionEvent` only acts on `"paid"` (ignores `pending`, routes
   `underpaid`/`held` straight to manual review, marks `expired` as such).
3. Once paid: Uptrade gets its **own** quote (Morapay's real, unmarked rate) and calls
   `POST /v2/sells` with *no destination fields* (same unconfirmed-but-intended pattern as
   `createBuy()`) so the proceeds settle to Uptrade's own balance at the **real** rate — more fiat
   than what Uptrade owes the customer.
4. Uptrade pays the **customer** the smaller, locked-at-step-1 amount via `POST /v2/payouts` to a
   `POST /v2/recipients` built from the customer's own bank/momo details. The gap between step 3's
   real proceeds and step 4's payout is Uptrade's margin — same shape as the buy side, same place
   it lives (inside Uptrade's own balance, never a step the customer sees twice). Order status
   becomes `paid_out`.
5. Any failure at step 3 or 4 — the sell, the recipient, or the payout — falls back to
   `awaiting_manual_payout` with an alert carrying everything needed to finish it by hand. The
   crypto is already safely in Uptrade's own Morapay balance by the time any of this runs, so a
   failure here can never lose the customer's deposit, only delay their payout.

**What's unconfirmed, same spirit as the rest of this doc — test against TEST keys and a real
deposit before trusting this with a customer's money:**
- ❓ **Whether `POST /v2/sells` with no destination fields settles to Uptrade's own balance.**
  Same question as the buy side's `payment_method` omission — one answer from Morapay's team
  would confirm both at once. If it instead fails, every sell falls back to the manual-payout
  alert above rather than guessing.
- ❓ **Whether BTC (or USDT) can actually be sold for fiat at all.** The sell limits table in their
  docs only lists `USDC → GHS/NGN` — no BTC, and USDT isn't mentioned on the sell side even though
  it's accepted on the *collection* (deposit) side. **This is why BTC selling isn't built at all**
  (`sell.js`'s `SELL_COINS` only has `usdt`) rather than built against a guess. If USDT sells to
  fiat aren't actually supported directly, every sell order will fail at step 3 and fall back to
  manual review — never silently mis-sell. Ask Morapay's team directly; if the answer is
  "USDC only," a BTC-or-USDT-in order would need an extra swap-to-USDC step first (their OpenAPI
  mentions a `swaps` operation that hasn't been looked into yet).
- ❓ **Which network actually carries a USDT collection.** The collection network enum is `BASE`,
  `ETHEREUM`, `BNB`, `POLYGON`, `ARBITRUM`, `OPTIMISM`, `AVALANCHE` — none of their "live checkout
  tokens" documentation calls out USDT on any of these specifically (USDT only appears there on
  Solana, which isn't in the collection network enum at all). `createCryptoCollection` defaults to
  `ETHEREUM` (USDT's original, most liquid chain) via `env.MORAPAY_SELL_NETWORK`, which can be
  changed without a code deploy once the real answer is known. **Send yourself a tiny real test
  deposit before trusting this.**
- ❓ The exact field names inside `POST /v2/recipients`' `details` object (`account_number`/
  `bank_code` for bank, `phone_number`/`network_provider` for mobile money) are inferred from the
  plain fields `/v2/sells` itself accepts — `/v2/recipients`' own schema just says `details` is
  "an object," no fixed shape documented.
- ❓ Sell rails are `momo` (GHS) or `bank` (GHS or NGN) per their docs — no coverage outside
  Ghana/Nigeria confirmed yet, same footprint as buys.

## Telegram support bot

A small bot (`telegram.js`) that replies instantly to a customer the moment they message, rather
than leaving them waiting for a human. It is **not** a conversational AI — it only recognizes
`/start`, `/help`, and a buy (`UPT-...`) or sell (`UPS-...`) order reference anywhere in the
message; anything else gets an honest "a team member will reply here shortly" plus an **alert to
you** (via `alert.js`, same ntfy channel as everything else) so you actually see it and can reply
personally, in the same chat, from your own Telegram account.

**Setup:**
1. Message **@BotFather** on Telegram, `/newbot`, follow the prompts, get your bot's token.
2. `wrangler secret put TELEGRAM_BOT_TOKEN` — paste the token.
3. Pick any long random string yourself for `TELEGRAM_WEBHOOK_SECRET` (this is **not** something
   Telegram gives you — you invent it, same idea as Morapay's webhook secret) and
   `wrangler secret put TELEGRAM_WEBHOOK_SECRET`.
4. Register the webhook **once**, from your own machine (never put your bot token in a request
   you send through this chat):
   ```
   curl -X POST "https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook" \
     -d "url=https://<your-worker>.workers.dev/webhook/telegram" \
     -d "secret_token=<the same TELEGRAM_WEBHOOK_SECRET you just set>"
   ```
   You should get back `{"ok":true,"result":true,...}`.
5. Set `telegram` in `config.js` to your bot's **username** (just the name, no `@` or `t.me/`) —
   this makes the persistent "Chat with us" link (`assets/support-links.js`, shown on every page
   alongside WhatsApp) point at it. Leave it blank to hide the link.
6. Message your own bot `/start` from Telegram to confirm it replies.

**What it's confirmed against:** the `X-Telegram-Bot-Api-Secret-Token` header check is a real,
documented Telegram feature (`secret_token` on `setWebhook` — see
[their Bot API docs](https://core.telegram.org/bots/api#setwebhook)), not inferred the way some of
Morapay's behavior has had to be in this project. Nothing else about this feature is unconfirmed —
it's a thin, deliberately simple wrapper around `sendMessage` and the Worker's own existing order
lookups.

## Deploy

1. Create a free Cloudflare account, then `npm i -g wrangler` and `wrangler login`.
2. **Bybit** (rates): create an API key with **read-only P2P permission** (no trading, no withdrawals).
3. **KV storage for orders**: `wrangler kv namespace create ORDERS`, then paste the id it gives you into `wrangler.toml`'s `[[kv_namespaces]]` block.
4. **Morapay**: sign up at business.morapay.io, create a **TEST** key pair (Developers → API keys), and create a webhook endpoint (Developers → Webhooks) pointed at `https://<your-worker>.workers.dev/webhook/morapay` — save the endpoint secret it shows you once.
5. **Alerts**: pick a long, hard-to-guess topic name and put `https://ntfy.sh/<your-topic>` as `ALERT_URL` in `wrangler.toml`. Install the ntfy app (or visit `ntfy.sh/<your-topic>` in a browser) and subscribe to that same topic.
6. Edit `wrangler.toml` (`FIAT`, `MARGIN_PCT`, `ALLOWED_ORIGIN`, `MIN_USD`, `MAX_USD`, `AUTO_CAP_USD`).
   `MAX_USD` only bounds what Uptrade itself will quote — it doesn't raise Morapay's own limits.
   Their docs list a GHS mobile-money buy/sell limit of 2,900 GHS (roughly $190–200 at typical
   rates) and an NGN bank limit up to 5,000,000 NGN. An order priced above whatever Morapay's own
   rail allows will simply fail at the auto-send/auto-sell step and fall back to
   `awaiting_manual_payout` — same safe behavior as going over `AUTO_CAP_USD`, just via a different
   limit. So raising `MAX_USD` well past that (e.g. to $1,000) is safe to do, but expect most
   orders above roughly $200 to need manual handling regardless of `AUTO_CAP_USD`, until/unless
   Morapay confirms higher limits for your account.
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

`node rates.test.mjs`, `node orders.test.mjs`, `node sell.test.mjs`, `node telegram.test.mjs`,
`node morapay.test.mjs`, `node ledger.test.mjs`, `node kyc.test.mjs`, `node index.test.mjs` — the
first seven are pure logic with no network; `index.test.mjs` is a full integration test of the
Worker's routes against a fake KV store and a mocked Morapay/Bybit/Telegram network, covering the
happy path, a forged webhook signature, over-the-cap orders, a failed auto-send, a `pending` (not
yet `succeeded`) buy, webhook redelivery, a full KYC → convert flow for a **sent** order (under
the cap, over the cap, and a failed auto-send), a full **keep** flow (plain, and with an instant
convert, plus the KYC gate), the full **sell** flow (bank and mobile-money payout, a successful
sell, idempotent webhook redelivery, a failed sell, a failed payout, and an underpaid deposit —
all falling back to manual review rather than guessing), and the **Telegram bot** (a wrong webhook
secret rejected, `/start`, `/help`, a real order looked up by reference, a missing order handled
gracefully, and an unrecognized message getting the human-handoff reply). Run all eight any time
you change this folder.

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
4. **Settings → Variables and Secrets**: add `FIAT`, `MARGIN_PCT`, `MIN_ORDER`, `TOP_N`, `MIN_USD`, `MAX_USD`, `AUTO_CAP_USD`, `ALLOWED_ORIGIN`, `ALERT_URL` as plain text variables (same values as `wrangler.toml` above); add `BYBIT_KEY`, `BYBIT_SECRET`, `MORAPAY_PUBLIC_KEY`, `MORAPAY_SECRET_KEY`, `MORAPAY_WEBHOOK_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` as **encrypted** secrets.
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
