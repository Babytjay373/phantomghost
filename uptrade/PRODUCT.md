# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
People who buy and sell USDT and Bitcoin with local money. The primary user is in Ghana, paying in cedis (GHS) with Mobile Money (MTN, Telecel, AirtelTigo) or a bank transfer, usually on a phone. Users in other countries are also in scope (confirmed by the owner), but the rate service currently quotes GHS only.

## Product Purpose
Uptrade lets someone buy USDT or Bitcoin from $3 to $1,000 an order and have it sent to their own wallet, or kept in an Uptrade balance. It also lets them sell USDT for a bank or Mobile Money payout. Success means a visitor sees the rate, places an order and gets their coins or cash without having to chat or trust blind.

## Positioning
Uptrade sets its own rate and shows it up front. The customer sees the rate and a confirmed quote before any money moves. Payment runs through Morapay Checkout with local rails (Mobile Money and bank). Uptrade never creates wallets and never asks for a seed phrase.

## Operating Context
- Pages:
  - Homepage: buy form, live rate, market reference prices, optional account, how it works, FAQ.
  - `sell.html`: sell USDT.
  - `order.html` and `sell-order.html`: order tracking and payment.
  - `account.html`: verification (KYC), balance, convert and withdraw.
- Backend: a Cloudflare Worker (`worker/`), deployed by the owner with wrangler.
- Support goes through WhatsApp and Telegram links.

## Capabilities and Constraints
- Coins: USDT and BTC. The USDT network is confirmed after payment.
- Order limits: $3 to $1,000.
- Rates: `GET /rates` returns `{fiat, marginPct, updated, usdt:{ref,buy}, btc?:{ref,buy}, fiatPerUsd}`.
  - The buy rate is `ref × (1 + margin)`.
  - The sell payout is `ref × (1 − margin)`.
  - BTC may be missing when the rate service runs in manual mode.
- Market reference prices come from CoinGecko and are labeled as reference only.
- Accounts use an account key (`ak_…`), not a password. Buying needs no account.
- Static HTML, CSS and vanilla JS on GitHub Pages. No build step for the front end.
- Default theme is dark, with a light toggle (owner's binding request).

## Brand Commitments
- The name is "Uptrade".
- The existing arrow-exchange mark: `assets/uptrade-mark.svg`.
- Dark theme by default. Palette: royal blue #2F6BFF with near-black (dark) and white (light).

## Evidence on Hand
- The live rate from the worker.
- Live CoinGecko prices.
- No testimonials, user counts, volumes, reviews or payout proofs exist. Never fabricate them, even as placeholders.

## Product Principles
1. The rate is the product: show it first, plainly, with when it was updated.
2. Nothing moves until the customer has confirmed the quote; say so where money is involved.
3. Only real features and real numbers; no mock features, no invented stats.
4. Built for a phone on mobile data: light pages, large touch targets, readable in daylight.
5. Safety in plain words: never ask for a seed phrase, check the address and network.

## Accessibility & Inclusion
WCAG AA contrast, keyboard-usable forms, reduced-motion support. Plain English for readers who may use it as a second language.
