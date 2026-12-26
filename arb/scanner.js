import { FEEDS, VENUES, CG_TO_VENUE, compare, bookNet, topNet, routeKey, Alerter } from './core.js';

const CG = 'https://api.coingecko.com/api/v3';
const DAY = 86400000;

// fetchJson(url) and notify(opportunity) are passed in so tests can run without a network.
export class Scanner {
  constructor({ fetchJson, notify, settings, history = [], identity = [], now = Date.now }) {
    Object.assign(this, { fetchJson, notify, settings, history, now });
    this.quotes = {}; this.status = {}; this.identity = new Map(identity); this.open = new Map();
    this.blocked = new Set(); this.held = new Map(); this.rows = []; this.alerter = new Alerter(); this.cgCalls = []; this.markets = []; this.lastScan = 0;
  }

  // CoinGecko without a key allows about 5 calls a minute. Refuse instead of getting blocked.
  async cg(path) {
    const t = this.now();
    this.cgCalls = this.cgCalls.filter(x => t - x < 60000);
    if (this.cgCalls.length >= (this.cgLimit || 5)) throw new Error('CoinGecko budget used, will retry');
    this.cgCalls.push(t);
    return this.fetchJson(CG + path);
  }

  // Two exchanges can use one ticker for two different coins. Ask CoinGecko which coin each one lists.
  async identify(o) {
    const key = [o.base, ...[o.buy, o.sell].sort()].join('|');
    const hit = this.identity.get(key);
    if (hit && this.now() - hit.at < (hit.result === 'unknown' ? 1800000 : 7 * DAY)) return hit.result;
    let tries = hit?.tries;
    if (!tries) {
      const found = await this.cg(`/search?query=${encodeURIComponent(o.base)}`);
      tries = { ids: (found.coins || []).filter(c => c.symbol?.toUpperCase() === o.base.toUpperCase()).slice(0, 4).map(c => c.id), seen: {} };
    }
    let result = 'unknown';
    while (tries.ids.length) {
      const id = tries.ids[0];
      let j;
      try { j = await this.cg(`/coins/${encodeURIComponent(id)}/tickers?exchange_ids=${VENUES[o.buy].cg},${VENUES[o.sell].cg}`); }
      catch (e) { this.identity.set(key, { at: 0, result: 'unknown', tries }); throw e; } // resume from here next time
      tries.ids.shift();
      for (const t of j.tickers || []) {
        const v = CG_TO_VENUE[t.market?.identifier];
        if (v && t.target === 'USDT' && t.base?.toUpperCase() === o.base.toUpperCase()) tries.seen[v] ??= id;
      }
      const a = tries.seen[o.buy], b = tries.seen[o.sell];
      if (a && b) { result = a === b ? 'same' : 'different'; break; }
    }
    this.identity.set(key, { at: this.now(), result });
    return result;
  }

  async loadMarkets(ids) {
    const j = await this.cg(`/coins/markets?vs_currency=usd&ids=${ids.join(',')}`);
    this.markets = j.map(c => ({ id: c.id, symbol: c.symbol.toUpperCase(), name: c.name, price: c.current_price, change: c.price_change_percentage_24h }));
  }

  // KuCoin publishes whether a coin can be moved. The others need an account key for that.
  async transfer(o) {
    for (const side of ['buy', 'sell']) {
      if (o[side] !== 'kucoin') continue;
      const j = await this.fetchJson(`https://api.kucoin.com/api/v3/currencies/${encodeURIComponent(o.base)}`);
      const ch = j.data?.chains || [];
      if (ch.length && !ch.some(c => side === 'buy' ? c.isWithdrawEnabled : c.isDepositEnabled))
        return side === 'buy' ? 'KuCoin withdrawals closed' : 'KuCoin deposits closed';
    }
    return '';
  }

  async verify(o) {
    const [a, b] = await Promise.all([this.fetchJson(FEEDS[o.buy].book(o.base)), this.fetchJson(FEEDS[o.sell].book(o.base))]);
    const asks = FEEDS[o.buy].parseBook(a).asks, bids = FEEDS[o.sell].parseBook(b).bids;
    const r = bookNet(this.settings, o.buy, o.sell, asks, bids);
    if (!r) return { ...o, checked: true, note: 'Not enough on offer' , net: Math.min(o.net, -this.settings.moveCost), thin: true };
    return { ...o, checked: true, ask: Number(r.avgBuy.toPrecision(7)), bid: Number(r.avgSell.toPrecision(7)), gap: (r.avgSell / r.avgBuy - 1) * 100, net: r.net };
  }

  async scan() {
    const before = new Set(Object.keys(this.quotes));
    await Promise.all(Object.entries(FEEDS).map(async ([id, f]) => {
      try {
        const coins = f.parse(await this.fetchJson(f.all));
        const n = Object.keys(coins).length;
        if (!n) throw new Error('no prices returned');
        this.quotes[id] = coins; this.status[id] = { ok: true, coins: n };
      } catch (e) {
        delete this.quotes[id];            // never compare against old prices
        this.status[id] = { ok: false, error: String(e.message || e).slice(0, 120) };
      }
    }));
    this.refreshHeld();
    const all = compare(this.quotes, this.settings, new Set([...this.blocked, ...this.held.keys()]));
    this.compared = all.length;

    // Gaps already open when an exchange first answers have usually been open for days, because
    // the coin cannot be moved. Hold them back until they close. Real ones are seen opening.
    // Another route for a coin already held is the same old gap seen from a different exchange.
    const old = new Map([...this.held.values()].filter(h => h.until === Infinity).map(h => [h.base, h.note]));
    const fresh = [];
    for (const o of all) {
      if (o.net > 0 && old.has(o.base)) { this.hold(o, old.get(o.base)); continue; }
      if (o.net > 0 && !(before.has(o.buy) && before.has(o.sell))) this.hold(o, 'Already open when the tracker started');
      else fresh.push(o);
    }
    const hot = fresh.filter(o => o.net > 0).slice(0, 12), skip = new Set(hot);
    const checked = await Promise.all(hot.map(async o => {
      try { return await this.verify(o); } catch { return { ...o, note: 'Order book check failed' }; }
    }));
    for (const o of checked) {
      if (!o.checked || o.net <= 0) { if (o.thin) this.hold(o, o.note, 60000); continue; }
      const h = this.track(o);
      await this.judge(o, h);
      if (o.identity !== 'same' || o.note) continue;
      if (!h.logged) { h.logged = true; this.history.unshift(h); this.history.length = Math.min(this.history.length, 200); }
      if (o.net < this.settings.target || !this.alerter.due(o.key, o.net, this.now())) continue;
      h.alerted = true;
      try { await this.notify(o); } catch (e) { this.notifyError = String(e.message || e); }
    }
    for (const [k, h] of this.open) if (this.now() - h.to > 30000) this.open.delete(k);
    this.rows = [...checked.filter(o => !this.held.has(o.key)), ...fresh.filter(o => !skip.has(o)).slice(0, 25)].sort((x, y) => y.net - x.net);
    const sol = fresh.find(o => o.base === 'SOL');
    if (sol && !this.rows.some(o => o.base === 'SOL')) this.rows.push(sol);
    this.lastScan = this.now();
  }

  hold(o, note, ms = Infinity) { this.held.set(o.key, { ...o, note, until: this.now() + ms, seen: this.now() }); }

  // A held gap is released when it has been closed for 30 seconds, or its hold time is up.
  refreshHeld() {
    const t = this.now();
    for (const [k, o] of this.held) {
      const a = this.quotes[o.buy]?.[o.base], b = this.quotes[o.sell]?.[o.base];
      if (a && b) {
        o.ask = a.ask; o.bid = b.bid; o.gap = (b.bid / a.ask - 1) * 100; o.net = topNet(this.settings, o.buy, o.sell, a.ask, b.bid).net;
        if (o.net > 0) o.seen = t;
      } else o.seen = t;                   // exchange not answering: we cannot say it closed
      if (t >= o.until || t - o.seen > 30000) this.held.delete(k);
    }
  }

  async judge(o, h) {
    if (this.now() - h.from >= 1800000) { o.note = 'Open over 30 min, transfers are probably closed'; return this.hold(o, o.note); }
    try { o.note = await this.transfer(o); } catch { /* unknown is not a refusal */ }
    if (o.note) return this.hold(o, o.note, 600000);
    try { o.identity = h.identity = await this.identify(o); } catch { o.identity = 'pending'; }
    if (o.identity === 'unknown') this.hold(o, 'CoinGecko could not confirm it is the same coin', 1800000);
    if (o.identity === 'different') {
      o.note = 'Different coins with the same ticker';
      this.blocked.add(routeKey(o.base, o.buy, o.sell)); this.blocked.add(routeKey(o.base, o.sell, o.buy));
    }
  }

  // How long each gap stays open, and the best it reached.
  track(o) {
    const t = this.now();
    let h = this.open.get(o.key);
    if (!h) { h = { key: o.key, base: o.base, buy: o.buy, sell: o.sell, from: t, best: o.net }; this.open.set(o.key, h); }
    h.to = t; h.best = Math.max(h.best, o.net);
    return h;
  }

  state() {
    return { mode: 'live', rows: this.rows, held: [...this.held.values()].sort((a, b) => b.net - a.net).slice(0, 30), status: this.status, compared: this.compared || 0, lastScan: this.lastScan,
      history: this.history.slice(0, 50), markets: this.markets, notifyError: this.notifyError || '' };
  }
}
