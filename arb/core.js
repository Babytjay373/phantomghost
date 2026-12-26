// Shared by server.js and the browser page. No network calls and no trading in here, only the maths.

export const DEFAULTS = {
  volume: 100,      // USDT spent on the buy side
  target: 3,        // alert when net profit reaches this many USDT
  moveCost: 1,      // estimated USDT cost of moving coins between the exchanges afterwards
  ntfyTopic: '',
  fees: { binance: 0.1, bybit: 0.1, okx: 0.1, kucoin: 0.1, mexc: 0.05, gate: 0.1, bitget: 0.1 }, // taker, percent
};

export const VENUES = {
  binance: { name: 'Binance', cg: 'binance', trade: b => `https://www.binance.com/en/trade/${b}_USDT?type=spot` },
  bybit: { name: 'Bybit', cg: 'bybit_spot', trade: b => `https://www.bybit.com/en/trade/spot/${b}/USDT` },
  okx: { name: 'OKX', cg: 'okex', trade: b => `https://www.okx.com/trade-spot/${b.toLowerCase()}-usdt` },
  kucoin: { name: 'KuCoin', cg: 'kucoin', trade: b => `https://www.kucoin.com/trade/${b}-USDT` },
  mexc: { name: 'MEXC', cg: 'mxc', trade: b => `https://www.mexc.com/exchange/${b}_USDT` },
  gate: { name: 'Gate', cg: 'gate', trade: b => `https://www.gate.com/trade/${b}_USDT` },
  bitget: { name: 'Bitget', cg: 'bitget', trade: b => `https://www.bitget.com/spot/${b}USDT` },
};
export const CG_TO_VENUE = Object.fromEntries(Object.entries(VENUES).map(([id, v]) => [v.cg, id]));

const pos = x => { const n = Number(x); return Number.isFinite(n) && n > 0 ? n : 0; };
const fee = (s, venue) => (s.fees[venue] ?? 0.1) / 100;

// Buy with `volume` USDT, lose the taker fee, sell everything, lose the other taker fee, pay to rebalance.
function settle(s, buy, sell, qty, sellGross) {
  const back = sellGross * (1 - fee(s, sell));
  return { qty, back, net: back - s.volume - s.moveCost };
}

export function topNet(s, buy, sell, ask, bid) {
  const qty = (s.volume / ask) * (1 - fee(s, buy));
  return settle(s, buy, sell, qty, qty * bid);
}

// Same sum, but filled level by level through real order books ([price, size] rows).
export function bookNet(s, buy, sell, asks, bids) {
  let left = s.volume, got = 0;
  for (const [p, q] of asks) {
    const spend = Math.min(left, p * q);
    got += spend / p; left -= spend;
    if (left <= 1e-9) break;
  }
  if (left > 1e-6) return null;            // not enough coins for sale
  const qty = got * (1 - fee(s, buy));
  let rest = qty, usdt = 0;
  for (const [p, q] of bids) {
    const n = Math.min(rest, q);
    usdt += n * p; rest -= n;
    if (rest <= qty * 1e-9) break;
  }
  if (rest > qty * 1e-6) return null;      // not enough buyers
  return { ...settle(s, buy, sell, qty, usdt), avgBuy: s.volume / got, avgSell: usdt / qty };
}

export const routeKey = (base, buy, sell) => `${base}|${buy}|${sell}`;

// quotes: { venue: { BASE: { bid, ask } } } -> best route per coin, best first.
export function compare(quotes, s, blocked = new Set()) {
  const byBase = new Map();
  for (const [venue, coins] of Object.entries(quotes))
    for (const [base, q] of Object.entries(coins)) {
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base).push([venue, q]);
    }
  const out = [];
  for (const [base, list] of byBase) {
    let best = null;
    for (const [buy, a] of list) for (const [sell, b] of list) {
      if (buy === sell || blocked.has(routeKey(base, buy, sell))) continue;
      const r = topNet(s, buy, sell, a.ask, b.bid);
      if (!best || r.net > best.net)
        best = { key: routeKey(base, buy, sell), base, buy, sell, ask: a.ask, bid: b.bid, gap: (b.bid / a.ask - 1) * 100, net: r.net };
    }
    if (best) out.push(best);
  }
  return out.sort((x, y) => y.net - x.net);
}

// CoinGecko gives last price and spread, not bid and ask, so this is an estimate.
export function quotesFromCoinGecko(json) {
  const out = {}; let base = '';
  for (const t of json.tickers || []) {
    const venue = CG_TO_VENUE[t.market?.identifier];
    if (!venue || t.target !== 'USDT' || t.is_stale || t.is_anomaly || !pos(t.last)) continue;
    const half = (Number(t.bid_ask_spread_percentage) || 0) / 200;
    out[venue] = { [t.base]: { bid: t.last * (1 - half), ask: t.last * (1 + half) } };
    base = t.base;
  }
  return { base, quotes: out };
}

const flat = (rows, sym, bid, ask, strip) => {
  const out = {};
  for (const r of rows || []) {
    const s = r[sym];
    if (typeof s !== 'string' || !s.endsWith(strip)) continue;
    const b = pos(r[bid]), a = pos(r[ask]);
    if (b && a && a >= b) out[s.slice(0, -strip.length)] = { bid: b, ask: a };
  }
  return out;
};
const levels = rows => (rows || []).map(r => [Number(r[0]), Number(r[1])]);
const q = encodeURIComponent;

export const FEEDS = {
  binance: {
    all: 'https://api.binance.com/api/v3/ticker/bookTicker',
    parse: j => flat(j, 'symbol', 'bidPrice', 'askPrice', 'USDT'),
    book: b => `https://api.binance.com/api/v3/depth?symbol=${q(b)}USDT&limit=50`,
    parseBook: j => ({ asks: levels(j.asks), bids: levels(j.bids) }),
  },
  bybit: {
    all: 'https://api.bybit.com/v5/market/tickers?category=spot',
    parse: j => flat(j.result?.list, 'symbol', 'bid1Price', 'ask1Price', 'USDT'),
    book: b => `https://api.bybit.com/v5/market/orderbook?category=spot&symbol=${q(b)}USDT&limit=50`,
    parseBook: j => ({ asks: levels(j.result?.a), bids: levels(j.result?.b) }),
  },
  okx: {
    all: 'https://www.okx.com/api/v5/market/tickers?instType=SPOT',
    parse: j => flat(j.data, 'instId', 'bidPx', 'askPx', '-USDT'),
    book: b => `https://www.okx.com/api/v5/market/books?instId=${q(b)}-USDT&sz=50`,
    parseBook: j => ({ asks: levels(j.data?.[0]?.asks), bids: levels(j.data?.[0]?.bids) }),
  },
  kucoin: {
    all: 'https://api.kucoin.com/api/v1/market/allTickers',
    parse: j => flat(j.data?.ticker, 'symbol', 'buy', 'sell', '-USDT'),
    book: b => `https://api.kucoin.com/api/v1/market/orderbook/level2_100?symbol=${q(b)}-USDT`,
    parseBook: j => ({ asks: levels(j.data?.asks), bids: levels(j.data?.bids) }),
  },
  mexc: {
    all: 'https://api.mexc.com/api/v3/ticker/bookTicker',
    parse: j => flat(j, 'symbol', 'bidPrice', 'askPrice', 'USDT'),
    book: b => `https://api.mexc.com/api/v3/depth?symbol=${q(b)}USDT&limit=50`,
    parseBook: j => ({ asks: levels(j.asks), bids: levels(j.bids) }),
  },
};

// One alert per route every 10 minutes, sooner only if the profit grows by half.
export class Alerter {
  constructor(cooldownMs = 600000) { this.cooldownMs = cooldownMs; this.sent = new Map(); }
  due(key, net, now = Date.now()) {
    const p = this.sent.get(key);
    if (p && now - p.at < this.cooldownMs && net < p.net * 1.5) return false;
    this.sent.set(key, { at: now, net });
    return true;
  }
}

export function alertText(o, s) {
  const B = VENUES[o.buy].name, S = VENUES[o.sell].name;
  return {
    title: `${o.base}: about ${o.net.toFixed(2)} USDT on ${s.volume}`,
    message: `Buy on ${B} near ${o.ask}. Sell on ${S} near ${o.bid}. Gap ${o.gap.toFixed(2)}%.\n` +
      (o.checked ? 'Checked against both order books.' : 'Estimated from CoinGecko, can be a minute old.') +
      ' Before buying, check the price is still there and that deposits and withdrawals are open.',
  };
}

export function ntfyBody(topic, o, s) {
  return { topic, ...alertText(o, s), priority: 5, tags: ['moneybag'], click: VENUES[o.buy].trade(o.base),
    actions: [
      { action: 'view', label: `Buy: ${VENUES[o.buy].name}`, url: VENUES[o.buy].trade(o.base) },
      { action: 'view', label: `Sell: ${VENUES[o.sell].name}`, url: VENUES[o.sell].trade(o.base) },
    ] };
}

export function cleanSettings(input, prev = DEFAULTS) {
  const num = (v, d, lo, hi) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && n >= lo && n <= hi ? n : d; };
  const fees = {};
  for (const id of Object.keys(VENUES)) fees[id] = num(input.fees?.[id], prev.fees[id], 0, 5);
  const topic = typeof input.ntfyTopic === 'string' && /^[A-Za-z0-9_-]{0,64}$/.test(input.ntfyTopic.trim()) ? input.ntfyTopic.trim() : prev.ntfyTopic;
  return { volume: num(input.volume, prev.volume, 5, 1e6), target: num(input.target, prev.target, 0.01, 1e6),
    moveCost: num(input.moveCost, prev.moveCost, 0, 1000), ntfyTopic: topic, fees };
}
