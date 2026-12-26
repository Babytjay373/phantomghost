// Run: node server.js   then open http://localhost:8790
import http from 'node:http';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DEFAULTS, cleanSettings, ntfyBody } from './core.js';
import { Scanner } from './scanner.js';

const here = p => fileURLToPath(new URL(p, import.meta.url));
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(here(f), 'utf8')); } catch { return d; } };
const save = (f, v) => { fs.writeFileSync(here(f + '.tmp'), JSON.stringify(v, null, 1)); fs.renameSync(here(f + '.tmp'), here(f)); };

const PORT = Number(process.env.PORT) || 8790, HOST = process.env.HOST || '127.0.0.1';
const local = HOST === '127.0.0.1' || HOST === 'localhost';
const EVERY = Math.max(3, Number(process.env.SCAN_SECONDS) || 5) * 1000;
const COINS = ['solana', 'bitcoin', 'ethereum', 'jupiter-exchange-solana', 'bonk', 'dogwifcoin', 'raydium', 'render-token'];

let settings = cleanSettings({ ...read('settings.json', {}), ...(process.env.NTFY_TOPIC ? { ntfyTopic: process.env.NTFY_TOPIC } : {}) }, DEFAULTS);
if (!settings.ntfyTopic) settings.ntfyTopic = 'arb-' + randomBytes(8).toString('hex');
save('settings.json', settings);

async function fetchJson(url) {
  const headers = { accept: 'application/json' };
  if (process.env.COINGECKO_KEY && url.startsWith('https://api.coingecko.com/')) headers['x-cg-demo-api-key'] = process.env.COINGECKO_KEY;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
async function push(body) {
  const r = await fetch('https://ntfy.sh/', { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`ntfy answered HTTP ${r.status}`);
}
const scanner = new Scanner({ fetchJson, settings, history: read('history.json', []), identity: read('identity.json', []),
  notify: async o => { console.log('ALERT', o.key, o.net.toFixed(2)); await push(ntfyBody(settings.ntfyTopic, o, settings)); scanner.notifyError = ''; } });
if (process.env.COINGECKO_KEY) scanner.cgLimit = 25;

const FILES = { '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/core.js': ['core.js', 'text/javascript'] };
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(body); };

http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (local && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return send(res, 403, '{}');
  if (req.method === 'GET' && path === '/api/state') {
    const { ntfyTopic, ...open } = settings;   // the topic works like a password, so only show it on this computer
    return send(res, 200, JSON.stringify({ ...scanner.state(), settings: local ? settings : open, canEdit: local }));
  }
  if (req.method === 'POST' && (path === '/api/settings' || path === '/api/test')) {
    // Changes only from this computer. The JSON type stops other websites posting here.
    if (!local || !(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 403, '{"error":"Read only"}');
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 10000) return send(res, 413, '{}'); }
    try {
      if (path === '/api/test') await push({ topic: settings.ntfyTopic, title: 'Price gap tracker', message: 'Test alert. Your phone is connected.', priority: 5 });
      else { settings = cleanSettings(JSON.parse(raw), settings); scanner.settings = settings; save('settings.json', settings); }
      return send(res, 200, JSON.stringify({ ok: true, settings }));
    } catch (e) { return send(res, 502, JSON.stringify({ error: String(e.message) })); }
  }
  const f = req.method === 'GET' && FILES[path];
  return f ? send(res, 200, fs.readFileSync(here(f[0])), f[1]) : send(res, 404, '{}');
}).listen(PORT, HOST, () => console.log(`Tracker on http://${local ? 'localhost' : HOST}:${PORT}\nPhone alerts: subscribe to "${settings.ntfyTopic}" in the ntfy app`));

(async function loop() {
  const t = Date.now();
  try { await scanner.scan(); save('history.json', scanner.history); save('identity.json', [...scanner.identity]); } catch (e) { console.error('scan failed:', e.message); }
  setTimeout(loop, Math.max(1000, EVERY - (Date.now() - t)));
})();
(async function prices() {
  try { await scanner.loadMarkets(COINS); } catch (e) { console.error('CoinGecko:', e.message); }
  setTimeout(prices, 60000);
})();
