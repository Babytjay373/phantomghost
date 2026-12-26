# Price gap tracker

Watches spot prices on several exchanges and alerts you when buying on one and selling on another
would clear your target after costs. It never places trades and needs no exchange keys.

## Two ways to run it

**Full version (recommended).** Needs [Node 20+](https://nodejs.org). No other installs.

    cd arb
    node server.js

Open http://localhost:8790. It compares every USDT coin on Binance, Bybit, OKX, KuCoin and MEXC about
every 5 seconds. A gap that looks profitable is priced through both real order books, then CoinGecko
confirms both exchanges list the same coin. The computer must stay on and awake.

**Browser version.** Open `index.html` from any website, with no server. It uses CoinGecko only: 12 coins,
one every 15 seconds, prices up to a minute old. Good for a look, too slow to rely on.

## Phone alerts

Install the free **ntfy** app, tap +, and enter the topic shown when the tracker starts (also under
Settings). Press **Send test alert**. Anyone who knows the topic can read your alerts, so keep it private.

## What the profit number includes

100 USDT spent, minus the trading fee on each side, minus "cost to move coins" (1 USDT by default).
That last one is an estimate: real withdrawal fees differ by coin and exchange. Trading fees are set to
0.1% (0.05% on MEXC). Check both against your own accounts.

You need USDT on the buying exchange **and the coin already on the selling exchange**.

## When it stays silent on purpose

- The order book cannot fill the full amount
- The two exchanges list different coins under one ticker, or CoinGecko cannot confirm the match
- KuCoin says the coin cannot be moved (the other exchanges do not publish this without a key)
- The gap was already open when the tracker started, or has been open over 30 minutes. That usually means
  transfers are closed. It can alert again after it closes and reopens

Same route: one alert per 10 minutes unless the profit grows by half.

## Options (environment variables)

`COINGECKO_KEY` free demo key, faster coin checks. `NTFY_TOPIC` your own topic. `SCAN_SECONDS` default 5, minimum 3.
`PORT` default 8790. `HOST=0.0.0.0` for a hosted server: the page becomes read only and hides the topic.
Some exchanges refuse servers in certain countries, the US especially; the page lists any not answering.

Tests: `node --test`
