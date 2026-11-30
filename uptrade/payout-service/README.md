# Uptrade payout service

This is the ONLY piece that holds your real private key. It never runs on Cloudflare, never runs
in anything I (Claude) can reach, and your key is never pasted into this chat. It's a small Node
service you run yourself — a $5/month VPS (DigitalOcean, Hetzner, a cheap Linode droplet) or a free
tier on Render/Railway that supports always-on Node processes.

## What it does

The Worker calls `POST /payout` with an order (coin, wallet, amount), signed with a shared secret
so random internet traffic can't trigger a send. This service checks that signature, then — for
USDT on TRON only, for now — builds, signs and broadcasts the transfer using
[TronWeb](https://github.com/tronprotocol/tronweb).

**What I actually verified, and what I didn't:**
- ✅ Signature verification, input validation, and routing — tested end-to-end (`npm test`), including a wrong signature, a missing signature, a non-USDT coin, and malformed JSON, all correctly rejected.
- ✅ TronWeb's address generation, private-key-to-address derivation, and address validation — tested directly in my environment, all correct.
- ❌ **The actual on-chain send.** My environment has no outbound access to a TRON node, so the build → sign → broadcast path has never completed against a live network by me. It's written to TronWeb's documented API, but "documented" isn't "tested." **You must test it yourself before trusting it with money you'd miss.**

## Setup

1. `npm install`
2. `cp .env.example .env`
3. Generate a shared secret: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` — put it in `.env` as `PAYOUT_SHARED_SECRET`, and set the *same* value on the Worker: `wrangler secret put PAYOUT_SHARED_SECRET`.
4. **Create a brand new TRON wallet just for this** — don't reuse one that holds other funds. Any TRON wallet app (TronLink, etc.) can generate one; export its private key (64 hex characters, no `0x` prefix) into `.env` as `TRON_PRIVATE_KEY`.
5. `npm start` — it listens on port 8787 (or whatever `PORT` you set).
6. Put this behind HTTPS (a reverse proxy like Caddy or nginx with a free Let's Encrypt cert, or a Cloudflare Tunnel) and set that public HTTPS URL as `PAYOUT_SERVICE_URL` on the Worker: `wrangler secret put PAYOUT_SERVICE_URL`.

## Before you trust it unattended — test it yourself

1. Send a **tiny** amount of real USDT-TRC20 (a dollar or two) into the new wallet from step 4.
2. Use `curl` to hit your running service directly, exactly like the Worker would:
   ```
   BODY='{"orderId":"test-1","coin":"usdt","wallet":"<a SECOND wallet address you also control>","coinQty":0.5}'
   SIG=$(node -e "console.log(require('crypto').createHmac('sha512', process.env.S).update(process.env.B).digest('hex'))" S="$PAYOUT_SHARED_SECRET" B="$BODY")
   curl -X POST http://localhost:8787/payout -H "X-Signature: $SIG" -d "$BODY"
   ```
3. Check the response has `"ok":true` and a `txid`, and confirm the transfer landed in a TRON block explorer (e.g. tronscan.org) and in your second wallet.
4. Only once that's worked a few times — and you're comfortable with what happens if this server is compromised or has a bug — raise `AUTO_CAP_USD` above 0 on the Worker.

## Keeping the float small

The whole point of a low `AUTO_CAP_USD` and a small, manually-topped-up balance in this wallet is
that the worst case (a bug, a compromised server, a key leak) is bounded by however much you've put
in it — not your whole business. Top it up yourself periodically rather than leaving a large balance
sitting here. Watch the ntfy.sh alerts: every auto-send notifies you immediately, so a wrong one
won't go unnoticed for long.

## Adding more coins later

BTC, LTC and USDT-ERC20 auto-payout aren't implemented here — orders in those coins, or any order
over `AUTO_CAP_USD`, are flagged `awaiting_manual_payout` and you get an alert instead. That's
intentional: each of those needs its own signing library and its own careful, tested implementation,
and I'd rather under-promise here than hand you unverified code that moves Bitcoin.
