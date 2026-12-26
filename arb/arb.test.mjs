import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, FEEDS, VENUES, topNet, bookNet, compare, quotesFromCoinGecko, Alerter, cleanSettings, ntfyBody } from './core.js';
import { Scanner } from './scanner.js';
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const S = { ...DEFAULTS, moveCost: 0 };

test('fees come off both sides, and moving costs come off the result', () => {
  near(topNet(S, 'binance', 'okx', 10, 10).net, 100 * 0.999 * 0.999 - 100);
  near(topNet({ ...S, moveCost: 1 }, 'binance', 'okx', 10, 10.5).net, 105 * 0.999 ** 2 - 101);
});
test('order book fill uses deeper levels and refuses thin books', () => {
  const r = bookNet(S, 'binance', 'okx', [[10, 5], [12.5, 100]], [[20, 4], [15, 100]]);
  const qty = 9 * 0.999;
  near(r.qty, qty); near(r.back, (4 * 20 + (qty - 4) * 15) * 0.999);
  assert.equal(bookNet(S, 'binance', 'okx', [[10, 1]], [[20, 100]]), null);
  assert.equal(bookNet(S, 'binance', 'okx', [[10, 100]], [[20, 1]]), null);
});
test('compare picks the best direction and respects blocked routes', () => {
  const q = { binance: { A: { bid: 9.9, ask: 10 } }, okx: { A: { bid: 11, ask: 11.1 } }, mexc: { B: { bid: 1, ask: 1 } } };
  const r = compare(q, S);
  assert.equal(r.length, 1); assert.equal(r[0].key, 'A|binance|okx');
  assert.equal(compare(q, S, new Set(['A|binance|okx']))[0].key, 'A|okx|binance');
});
test('every feed parses its format, drops non-USDT and empty quotes', () => {
  const bn = [{ symbol: 'SOLUSDT', bidPrice: '1', askPrice: '2' }, { symbol: 'SOLBTC', bidPrice: '1', askPrice: '2' }, { symbol: 'XUSDT', bidPrice: '0', askPrice: '0' }];
  const want = { SOL: { bid: 1, ask: 2 } };
  assert.deepEqual(FEEDS.binance.parse(bn), want); assert.deepEqual(FEEDS.mexc.parse(bn), want);
  assert.deepEqual(FEEDS.bybit.parse({ result: { list: [{ symbol: 'SOLUSDT', bid1Price: '1', ask1Price: '2' }] } }), want);
  assert.deepEqual(FEEDS.okx.parse({ data: [{ instId: 'SOL-USDT', bidPx: '1', askPx: '2' }, { instId: 'SOL-USDC', bidPx: '1', askPx: '2' }] }), want);
  assert.deepEqual(FEEDS.kucoin.parse({ data: { ticker: [{ symbol: 'SOL-USDT', buy: '1', sell: '2' }] } }), want);
});
test('CoinGecko: only live USDT markets on known exchanges', () => {
  const t = (id, o = {}) => ({ base: 'SOL', target: 'USDT', market: { identifier: id }, last: 100, bid_ask_spread_percentage: 0.2, ...o });
  const r = quotesFromCoinGecko({ tickers: [t('binance'), t('okex', { is_stale: true }), t('kucoin', { target: 'USDC' }), t('nowhere')] });
  assert.deepEqual(Object.keys(r.quotes), ['binance']); near(r.quotes.binance.SOL.ask, 100.1);
});
test('alert cooldown', () => {
  const a = new Alerter(1000);
  assert.equal(a.due('x', 3, 0), true); assert.equal(a.due('x', 4, 500), false);
  assert.equal(a.due('x', 5, 600), true); assert.equal(a.due('x', 5, 1700), true);
});
test('bad settings fall back', () => {
  const s = cleanSettings({ volume: 'abc', target: -1, ntfyTopic: 'a/b', fees: { okx: 0.08 } });
  assert.equal(s.volume, 100); assert.equal(s.target, 3); assert.equal(s.ntfyTopic, ''); assert.equal(s.fees.okx, 0.08);
});

// A fake world: ABC costs 10 on Binance and `sell` on OKX.
function world({ sell = 11, sameCoin = true, size = 100, down = [], kucoin = null } = {}) {
  const calls = [], alerts = []; let t = 1e12;
  const cgT = v => ({ base: 'ABC', target: 'USDT', market: { identifier: VENUES[v].cg } });
  const fetchJson = async url => {
    calls.push(url);
    if (down.some(d => url.includes(d))) throw new Error('down');
    if (url === FEEDS.binance.all) return [{ symbol: 'ABCUSDT', bidPrice: '9.9', askPrice: '10' }];
    if (url === FEEDS.okx.all) return { data: [{ instId: 'ABC-USDT', bidPx: String(w.sell), askPx: String(w.sell + 0.1) }] };
    if (url.includes('binance.com/api/v3/depth')) return { asks: [['10', String(size)]], bids: [['9.9', '100']] };
    if (url.includes('okx.com/api/v5/market/books')) return { data: [{ asks: [], bids: [[String(w.sell), '100', '0', '1']] }] };
    if (url.includes('/search')) return { coins: [{ id: 'abc', symbol: 'ABC' }, { id: 'other', symbol: 'ABC' }, { id: 'no', symbol: 'ABCD' }] };
    if (url.includes('/coins/abc/')) return { tickers: sameCoin ? [cgT('binance'), cgT('okx')] : [cgT('binance')] };
    if (url.includes('/coins/other/')) return { tickers: [cgT('okx')] };
    throw new Error('no such feed');
  };
  const w = { sell: 9.95, open() { w.sell = sell; }, calls, alerts, tick: ms => { t += ms; } };
  w.s = new Scanner({ fetchJson, notify: async o => alerts.push(o), settings: DEFAULTS, now: () => t });
  return w;
}
const opened = async o => { const w = world(o); await w.s.scan(); w.tick(5000); w.open(); await w.s.scan(); return w; };
test('a gap seen opening alerts once, with book-checked numbers', async () => {
  const w = await opened(); w.tick(5000); await w.s.scan();
  assert.equal(w.alerts.length, 1); near(w.alerts[0].net, 110 * 0.999 ** 2 - 101);
  assert.equal(w.s.history.length, 1); assert.equal(w.s.history[0].alerted, true); assert.equal(w.s.history[0].to - w.s.history[0].from, 5000);
  const n = ntfyBody('t', w.alerts[0], DEFAULTS); assert.match(n.title, /ABC: about 8\.78 USDT on 100/); assert.equal(n.actions.length, 2);
});
test('a gap open at startup is held, then alerts if it closes and reopens', async () => {
  const w = world(); w.open(); await w.s.scan(); w.tick(5000); await w.s.scan();
  assert.equal(w.alerts.length, 0); assert.match(w.s.state().held[0].note, /Already open/);
  w.sell = 9.95; for (let i = 0; i < 8; i++) { w.tick(5000); await w.s.scan(); }
  assert.equal(w.s.held.size, 0); w.open(); await w.s.scan(); assert.equal(w.alerts.length, 1);
});
test('an exchange coming back does not turn old gaps into new ones', async () => {
  const down = ['okx.com']; const w = world({ down }); w.open(); await w.s.scan(); down.pop(); await w.s.scan();
  assert.equal(w.alerts.length, 0); assert.equal(w.s.held.size, 1);
});
test('below target: shown and logged, not alerted', async () => {
  const w = await opened({ sell: 10.2 }); assert.equal(w.alerts.length, 0); assert.equal(w.s.rows.length, 1); assert.equal(w.s.history.length, 1);
});
test('same ticker but different coins: blocked, no alert', async () => {
  const w = await opened({ sameCoin: false }); await w.s.scan();
  assert.equal(w.alerts.length, 0); assert.ok(w.s.blocked.has('ABC|binance|okx'));
});
test('thin book: no alert', async () => { const w = await opened({ size: 1 }); assert.equal(w.alerts.length, 0); });
test('CoinGecko down: held back, then alerts once it answers', async () => {
  const down = ['coingecko']; const w = await opened({ down });
  assert.equal(w.alerts.length, 0); assert.equal(w.s.rows[0].identity, 'pending');
  down.pop(); w.tick(20000); await w.s.scan(); assert.equal(w.alerts.length, 1);
});
test('an exchange going down removes its old prices', async () => {
  const down = []; const w = await opened({ down }); down.push('okx.com'); await w.s.scan();
  assert.equal(w.s.rows.length, 0); assert.equal(w.s.status.okx.ok, false);
});
test('a gap open over 30 minutes is held and stops alerting', async () => {
  const w = await opened(); for (let i = 0; i < 100; i++) { w.tick(20000); await w.s.scan(); }
  assert.match(w.s.state().held[0].note, /Open over 30 min/); assert.equal(w.alerts.length, 3);
});
test('CoinGecko budget is never exceeded', async () => {
  const w = world(); for (let i = 0; i < 5; i++) await w.s.cg('/search?query=x');
  await assert.rejects(w.s.cg('/search?query=x'), /budget/);
});
test('a second route for an already held coin is held too', async () => {
  let okx = '11';
  const fetchJson = async url => {
    if (url === FEEDS.mexc.all) return [{ symbol: 'ABCUSDT', bidPrice: '9.9', askPrice: '10' }];
    if (url === FEEDS.kucoin.all) return { data: { ticker: [{ symbol: 'ABC-USDT', buy: '11.5', sell: '11.6' }] } };
    if (url === FEEDS.okx.all) return { data: [{ instId: 'ABC-USDT', bidPx: okx, askPx: '11.7' }] };
    throw new Error('should not be needed: ' + url);
  };
  const alerts = [], s = new Scanner({ fetchJson, notify: async o => alerts.push(o), settings: DEFAULTS });
  for (let i = 0; i < 4; i++) await s.scan();
  assert.equal(alerts.length, 0); assert.deepEqual([...s.held.keys()].sort(), ['ABC|mexc|kucoin', 'ABC|mexc|okx']);
});
