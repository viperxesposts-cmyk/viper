import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { buildApp } from '../src/index.js';
import { createAudit } from '../src/util/audit.js';
import { createPaperLedger } from '../src/execution/paperLedger.js';
import { testConfig, makeCandles, fakeProvider, NOW, BASE, TF } from './helpers.js';
import { AppError } from '../src/util/errors.js';

async function boot({ env = {}, candles = makeCandles({ n: 100 }), providers, broker, marketDelay = 0, mutableNow } = {}) {
  const config = testConfig(env);
  const clock = mutableNow || { t: NOW };
  const now = () => clock.t;
  const marketCalls = { n: 0 };
  const marketData = {
    name: 'fake', configured: true,
    async getCandles() { marketCalls.n++; if (marketDelay) await new Promise((r) => setTimeout(r, marketDelay)); return candles; },
  };
  const ps = providers || { openrouter: fakeProvider({ name: 'openrouter', model: 'or/test' }), gemini: fakeProvider({ name: 'gemini', model: 'gem-test' }) };
  const built = buildApp(config, { now, audit: createAudit({ now }), ledger: createPaperLedger({ payoutPct: 0.8, now }), providers: ps, marketData, ...(broker ? { broker } : {}) });
  const server = http.createServer(built.app.handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let j = null; try { j = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json: j, text, headers: res.headers };
  };
  return { ...built, ps, call, base, marketCalls, clock, close: () => new Promise((r) => server.close(r)) };
}

test('health, status: no secrets, live disabled, demo unavailable by default', async () => {
  const s = await boot();
  assert.equal((await s.call('GET', '/api/health')).status, 200);
  const st = await s.call('GET', '/api/status');
  assert.equal(st.status, 200);
  assert.equal(st.json.modes.live, 'disabled');
  assert.equal(st.json.modes.demo, false);
  assert.equal(st.json.modes.paper, true);
  assert.equal(st.json.ai.primary, 'openrouter');
  assert.equal(st.json.ai.backup, 'gemini');
  assert.ok(!/"k1"|"k2"|"k3"/.test(st.text));
  assert.ok(!/apiKey/i.test(st.text));
  await s.close();
});

test('scan: real-data AI signal with provider, model, timestamp and confidence score', async () => {
  const s = await boot();
  const r = await s.call('POST', '/api/scan', { asset: 'eur/usd', timeframe: '1m' });
  assert.equal(r.status, 200);
  assert.equal(r.json.direction, 'UP');
  assert.equal(r.json.asset, 'EUR/USD');
  assert.equal(r.json.provider, 'openrouter');
  assert.equal(r.json.model, 'or/test');
  assert.equal(r.json.dataTimestamp, new Date(BASE - TF).toISOString());
  assert.equal(r.json.confidence, 0.8);
  assert.match(r.json.confidenceLabel, /not a win probability/);
  assert.equal(r.json.source, 'ai');
  assert.ok(r.json.scanId);
  await s.close();
});

test('scan: manual mode never touches a broker', async () => {
  let submits = 0;
  const broker = { name: 'spy', available: true, async verifyAccountMode() { submits += 100; return { verified: true, mode: 'demo' }; }, async submitOrder() { submits++; return { acknowledged: true, orderId: 'x' }; } };
  const s = await boot({ broker });
  await s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '1m' });
  assert.equal(submits, 0);
  await s.close();
});

test('scan: stale market data => NO_TRADE from the data gate, AI never called', async () => {
  const s = await boot({ candles: makeCandles({ n: 100, lastOpen: BASE - 30 * TF }) });
  const r = await s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '1m' });
  assert.equal(r.status, 200);
  assert.equal(r.json.direction, 'NO_TRADE');
  assert.equal(r.json.source, 'data-gate');
  assert.ok(r.json.risk_flags.includes('stale_data'));
  assert.equal(s.ps.openrouter.calls.length + s.ps.gemini.calls.length, 0);
  await s.close();
});

test('scan: volatility outside limits => NO_TRADE without calling AI', async () => {
  const s = await boot({ candles: makeCandles({ n: 100, step: 1e-8 }) });
  const r = await s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '1m' });
  assert.equal(r.json.direction, 'NO_TRADE');
  assert.equal(r.json.source, 'volatility-gate');
  assert.equal(s.ps.openrouter.calls.length, 0);
  await s.close();
});

test('scan: validation errors', async () => {
  const s = await boot();
  assert.equal((await s.call('POST', '/api/scan', { asset: '<script>', timeframe: '1m' })).json.error, 'bad_asset');
  assert.equal((await s.call('POST', '/api/scan', { asset: 'BTC/USD', timeframe: '1m' })).json.error, 'asset_not_allowed');
  assert.equal((await s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '30s' })).json.error, 'timeframe_not_allowed');
  assert.equal((await s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '15m' })).json.error, 'timeframe_not_allowed');
  const big = await fetch(s.base + '/api/scan', { method: 'POST', body: 'x'.repeat(20000) });
  assert.equal(big.status, 413);
  await s.close();
});

test('scan: duplicate in-flight scan is rejected with 409, then allowed again', async () => {
  const s = await boot({ marketDelay: 60 });
  const [a, b] = await Promise.all([s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '1m' }), s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '1m' })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal((await s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '1m' })).status, 200);
  await s.close();
});

test('scan: both AI providers down => 503 with attempts, no secrets, no invented signal', async () => {
  const ps = {
    openrouter: fakeProvider({ name: 'openrouter', fail: new AppError('provider_error', 'HTTP 500 for key k1') }),
    gemini: fakeProvider({ name: 'gemini', raw: 'garbage' }),
  };
  const s = await boot({ providers: ps });
  const r = await s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '1m' });
  assert.equal(r.status, 503);
  assert.equal(r.json.error, 'scanner_unavailable');
  assert.equal(r.json.details.attempts.length, 2);
  assert.ok(!r.text.includes('k1'));
  await s.close();
});

test('scan: fallback to Gemini is visible to the user', async () => {
  const ps = { openrouter: fakeProvider({ name: 'openrouter', fail: new Error('x') }), gemini: fakeProvider({ name: 'gemini', model: 'gem-test', direction: 'DOWN' }) };
  const s = await boot({ providers: ps });
  const r = await s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '1m' });
  assert.equal(r.json.provider, 'gemini');
  assert.equal(r.json.fellBack, true);
  assert.equal(r.json.direction, 'DOWN');
  await s.close();
});

test('auth: token required for /api/* (except health); wrong token rejected', async () => {
  const s = await boot({ env: { APP_ACCESS_TOKEN: 'hunter2hunter2' } });
  assert.equal((await s.call('GET', '/api/health')).status, 200);
  assert.equal((await s.call('GET', '/api/status')).status, 401);
  assert.equal((await s.call('GET', '/api/status', undefined, { Authorization: 'Bearer nope' })).status, 401);
  assert.equal((await s.call('GET', '/api/status', undefined, { Authorization: 'Bearer hunter2hunter2' })).status, 200);
  await s.close();
});

test('rate limit: excess requests get 429', async () => {
  const s = await boot({ env: { RATE_LIMIT_PER_MIN: '3' } });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await s.call('GET', '/api/status')).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  await s.close();
});

test('CORS: preflight and allow-origin header', async () => {
  const s = await boot();
  const pre = await fetch(s.base + '/api/scan', { method: 'OPTIONS', headers: { Origin: 'https://broker.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), '*');
  await s.close();
  const s2 = await boot({ env: { ALLOWED_ORIGINS: 'https://good.example' } });
  const bad = await fetch(s2.base + '/api/status', { headers: { Origin: 'https://evil.example' } });
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
  const good = await fetch(s2.base + '/api/status', { headers: { Origin: 'https://good.example' } });
  assert.equal(good.headers.get('access-control-allow-origin'), 'https://good.example');
  await s2.close();
});

test('paper flow: scan -> trade -> duplicate rejected -> ledger; STOP blocks; demo is 501', async () => {
  const s = await boot();
  const sc = await s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '1m' });
  const tr = await s.call('POST', '/api/paper/trade', { scanId: sc.json.scanId, amount: 1, expirySec: 60 });
  assert.equal(tr.status, 200);
  assert.equal(tr.json.simulated, true);
  const dup = await s.call('POST', '/api/paper/trade', { scanId: sc.json.scanId, amount: 1, expirySec: 60 });
  assert.equal(dup.status, 422);
  assert.ok(dup.json.reasons.includes('duplicate_signal_used'));

  const led = await s.call('GET', '/api/paper/ledger');
  assert.equal(led.json.simulated, true);
  assert.equal(led.json.trades.length >= 1, true);

  await s.call('POST', '/api/stop', { stopped: true });
  const sc2 = await s.call('POST', '/api/scan', { asset: 'EUR/USD', timeframe: '5m' });
  const blocked = await s.call('POST', '/api/paper/trade', { scanId: sc2.json.scanId, amount: 1, expirySec: 60 });
  assert.ok(blocked.json.reasons.includes('stopped'));
  await s.call('POST', '/api/stop', { stopped: false });

  const demo = await s.call('POST', '/api/demo/trade', { scanId: sc2.json.scanId, amount: 1, expirySec: 60 });
  assert.equal(demo.status, 501);
  assert.equal(demo.json.status, 'unavailable');
  await s.close();
});

test('static: serves the overlay assets; path traversal and non-whitelisted files are 404', async () => {
  const s = await boot();
  for (const p of ['/', '/loader.js', '/overlay.js', '/viper-x-logo.png']) assert.equal((await s.call('GET', p)).status, 200, p);
  assert.equal((await s.call('GET', '/..%2fpackage.json')).status, 404);
  assert.equal((await s.call('GET', '/package.json')).status, 404);
  assert.equal((await s.call('GET', '/%2e%2e/%2e%2e/etc/passwd')).status, 404);
  await s.close();
});
