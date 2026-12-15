import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpenRouter } from '../src/ai/openrouter.js';
import { createGemini } from '../src/ai/gemini.js';
import { createTwelveData } from '../src/market/twelveData.js';
import { loadConfig, startupProblems } from '../src/config.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const recorder = (...responses) => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); const r = responses[Math.min(calls.length - 1, responses.length - 1)]; if (r instanceof Error) throw r; return r.clone ? r.clone() : r; };
  return { calls, fetchImpl };
};

test('OpenRouter: official endpoint, Bearer auth, JSON mode; reports served model', async () => {
  const { calls, fetchImpl } = recorder(json({ model: 'vendor/served', choices: [{ message: { content: '{"a":1}' } }] }));
  const p = createOpenRouter({ apiKey: 'SECRET1', model: 'vendor/requested', baseUrl: 'https://openrouter.ai/api/v1', fetchImpl, retries: 0 });
  const out = await p.analyze({ system: 'S', user: 'U' });
  assert.equal(out.text, '{"a":1}');
  assert.equal(out.servedModel, 'vendor/served');
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer SECRET1');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'vendor/requested');
  assert.deepEqual(body.response_format, { type: 'json_object' });
  assert.equal(body.messages[0].role, 'system');
});

test('OpenRouter: errors never leak the key; 4xx is not retried; 5xx retried once', async () => {
  const r401 = recorder(json({ error: { message: 'bad key' } }, 401));
  const p = createOpenRouter({ apiKey: 'SECRET1', model: 'm', baseUrl: 'https://x/api', fetchImpl: r401.fetchImpl, retries: 2 });
  await assert.rejects(() => p.analyze({ system: '', user: '' }), (e) => e.code === 'provider_error' && !JSON.stringify(e).includes('SECRET1') && !e.message.includes('SECRET1'));
  assert.equal(r401.calls.length, 1);

  const r500 = recorder(json({ error: { message: 'oops' } }, 500), json({ choices: [{ message: { content: '{}' } }] }));
  const p2 = createOpenRouter({ apiKey: 'k', model: 'm', baseUrl: 'https://x/api', fetchImpl: r500.fetchImpl, retries: 1 });
  assert.equal((await p2.analyze({ system: '', user: '' })).text, '{}');
  assert.equal(r500.calls.length, 2);
});

test('OpenRouter: unconfigured and empty responses', async () => {
  const p = createOpenRouter({ apiKey: '', model: '', baseUrl: 'https://x' });
  assert.equal(p.configured, false);
  await assert.rejects(() => p.analyze({}), (e) => e.code === 'provider_unconfigured');
  const empty = recorder(json({ choices: [] }));
  const p2 = createOpenRouter({ apiKey: 'k', model: 'm', baseUrl: 'https://x', fetchImpl: empty.fetchImpl, retries: 0 });
  await assert.rejects(() => p2.analyze({ system: '', user: '' }), (e) => e.code === 'provider_empty');
});

test('timeouts are reported as upstream_timeout', async () => {
  const err = Object.assign(new Error('t'), { name: 'TimeoutError' });
  const r = recorder(err);
  const p = createOpenRouter({ apiKey: 'k', model: 'm', baseUrl: 'https://x', fetchImpl: r.fetchImpl, retries: 0 });
  await assert.rejects(() => p.analyze({ system: '', user: '' }), (e) => e.code === 'upstream_timeout');
});

test('Gemini: v1beta generateContent, key in x-goog-api-key header (not URL), JSON mime type', async () => {
  const { calls, fetchImpl } = recorder(json({ modelVersion: 'gem-served', candidates: [{ content: { parts: [{ text: '{"x":' }, { text: '1}' }] } }] }));
  const p = createGemini({ apiKey: 'SECRET2', model: 'gem-model', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetchImpl, retries: 0 });
  const out = await p.analyze({ system: 'S', user: 'U' });
  assert.equal(out.text, '{"x":1}');
  assert.equal(out.servedModel, 'gem-served');
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gem-model:generateContent');
  assert.ok(!calls[0].url.includes('SECRET2'));
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'SECRET2');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.systemInstruction.parts[0].text, 'S');
});

test('Gemini: blocked prompt and empty candidates are errors', async () => {
  const blocked = recorder(json({ promptFeedback: { blockReason: 'SAFETY' } }));
  const p = createGemini({ apiKey: 'k', model: 'm', baseUrl: 'https://x', fetchImpl: blocked.fetchImpl, retries: 0 });
  await assert.rejects(() => p.analyze({ system: '', user: '' }), (e) => e.code === 'provider_blocked');
  const empty = recorder(json({ candidates: [] }));
  const p2 = createGemini({ apiKey: 'k', model: 'm', baseUrl: 'https://x', fetchImpl: empty.fetchImpl, retries: 0 });
  await assert.rejects(() => p2.analyze({ system: '', user: '' }), (e) => e.code === 'provider_empty');
});

test('Twelve Data: header auth, UTC parsing, newest-first input is returned ascending', async () => {
  const values = [
    { datetime: '2027-01-15 08:02:00', open: '1.1', high: '1.2', low: '1.0', close: '1.15' },
    { datetime: '2027-01-15 08:01:00', open: '1.0', high: '1.1', low: '0.9', close: '1.05', volume: '10' },
  ];
  const { calls, fetchImpl } = recorder(json({ meta: {}, values, status: 'ok' }));
  const m = createTwelveData({ apiKey: 'SECRET3', baseUrl: 'https://api.twelvedata.com', fetchImpl, retries: 0 });
  const c = await m.getCandles('EUR/USD', '1m', 120);
  assert.equal(c[0].t, Date.parse('2027-01-15T08:01:00Z'));
  assert.ok(c[0].t < c[1].t);
  assert.equal(c[0].v, 10);
  assert.equal(c[1].v, null);
  assert.equal(calls[0].init.headers.Authorization, 'apikey SECRET3');
  assert.ok(!calls[0].url.includes('SECRET3'));
  assert.match(calls[0].url, /symbol=EUR%2FUSD/);
  assert.match(calls[0].url, /interval=1min/);
});

test('Twelve Data: vendor error payloads and missing key are surfaced', async () => {
  const bad = recorder(json({ code: 400, message: 'symbol missing', status: 'error' }));
  const m = createTwelveData({ apiKey: 'k', baseUrl: 'https://x', fetchImpl: bad.fetchImpl, retries: 0 });
  await assert.rejects(() => m.getCandles('EUR/USD', '1m'), (e) => e.code === 'market_data_error');
  const none = createTwelveData({ apiKey: '', baseUrl: 'https://x' });
  await assert.rejects(() => none.getCandles('EUR/USD', '1m'), (e) => e.code === 'market_data_unconfigured');
});

test('config: provider validation and fail-closed startup', () => {
  assert.throws(() => loadConfig({ PRIMARY_AI_PROVIDER: 'gemini', BACKUP_AI_PROVIDER: 'gemini' }), /must differ/);
  assert.throws(() => loadConfig({ PRIMARY_AI_PROVIDER: 'foo' }), /one of/);
  assert.throws(() => loadConfig({ ALLOWED_TIMEFRAMES: '30s' }), /Unsupported timeframe/);
  assert.throws(() => loadConfig({ AI_MODE: 'yolo' }), /AI_MODE/);
  const d = loadConfig({});
  assert.equal(d.ai.primary, 'openrouter');
  assert.equal(d.ai.backup, 'gemini');
  assert.equal(d.ai.openrouter.model, '', 'no hard-coded model IDs');
  assert.equal(d.execution.live, 'disabled');
  assert.equal(d.execution.brokerDemoConnector, 'none');
  assert.equal(startupProblems(d).length, 0);
  assert.equal(startupProblems(loadConfig({ HOST: '0.0.0.0' })).length, 1);
  assert.equal(startupProblems(loadConfig({ HOST: '0.0.0.0', APP_ACCESS_TOKEN: 'x' })).length, 0);
});
