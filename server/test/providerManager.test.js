import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviderManager } from '../src/ai/providerManager.js';
import { computeFeatures } from '../src/features/indicators.js';
import { makeCandles, fakeProvider, validCtx, NOW } from './helpers.js';
import { AppError } from '../src/util/errors.js';
import { createAudit } from '../src/util/audit.js';
import { buildPrompt } from '../src/ai/prompt.js';

const candles = makeCandles({ n: 100 });
const features = computeFeatures(candles);
const ctx = validCtx({ dataQuality: 'good' });
const prompt = buildPrompt({ asset: ctx.asset, timeframe: ctx.timeframe, inputTimestamp: ctx.inputTimestamp, dataQuality: 'good', candles, features });
const input = { prompt, ctx, features };

const mgr = (p1, p2, extra = {}) =>
  createProviderManager({ providers: { openrouter: p1, gemini: p2 }, primary: 'openrouter', backup: 'gemini', now: () => NOW, minConfidence: 0.6, ...extra });

test('primary success: reports the provider and served model actually used', async () => {
  const a = fakeProvider({ name: 'openrouter', model: 'or/model' });
  const b = fakeProvider({ name: 'gemini', model: 'gem' });
  const { signal, meta } = await mgr(a, b).analyze(input);
  assert.equal(signal.direction, 'UP');
  assert.equal(meta.provider, 'openrouter');
  assert.equal(meta.model, 'or/model');
  assert.equal(meta.servedModel, 'or/model-served');
  assert.equal(meta.fellBack, false);
  assert.equal(b.calls.length, 0, 'backup must not be called (cost control)');
});

test('primary failure falls back to backup and says so', async () => {
  const a = fakeProvider({ name: 'openrouter', fail: new AppError('provider_error', 'HTTP 500') });
  const b = fakeProvider({ name: 'gemini', model: 'gem', direction: 'DOWN' });
  const { signal, meta } = await mgr(a, b).analyze(input);
  assert.equal(signal.direction, 'DOWN');
  assert.equal(meta.provider, 'gemini');
  assert.equal(meta.fellBack, true);
  assert.equal(meta.attempts[0].ok, false);
  assert.equal(meta.attempts[0].error, 'provider_error');
});

test('unconfigured primary and malformed primary output both fall back', async () => {
  const b = fakeProvider({ name: 'gemini' });
  const r1 = await mgr(fakeProvider({ name: 'openrouter', configured: false }), b).analyze(input);
  assert.equal(r1.meta.provider, 'gemini');
  const r2 = await mgr(fakeProvider({ name: 'openrouter', raw: 'sorry I cannot' }), b).analyze(input);
  assert.equal(r2.meta.attempts[0].error, 'malformed_json');
  assert.equal(r2.meta.provider, 'gemini');
});

test('both providers failing throws scanner_unavailable (no silent fake signal)', async () => {
  const a = fakeProvider({ name: 'openrouter', fail: new Error('x') });
  const b = fakeProvider({ name: 'gemini', raw: '{}' });
  await assert.rejects(() => mgr(a, b).analyze(input), (e) => e.code === 'scanner_unavailable' && e.details.attempts.length === 2);
});

test('rule-based fallback is used only when enabled and is labelled', async () => {
  const a = fakeProvider({ name: 'openrouter', fail: new Error('x') });
  const b = fakeProvider({ name: 'gemini', fail: new Error('y') });
  const { meta, signal } = await mgr(a, b, { ruleFallback: true }).analyze(input);
  assert.equal(meta.source, 'rule-based');
  assert.equal(meta.provider, 'rule-based');
  assert.ok(['UP', 'DOWN', 'NO_TRADE'].includes(signal.direction));
});

test('below-confidence directional signals become NO_TRADE', async () => {
  const a = fakeProvider({ name: 'openrouter', confidence: 0.4 });
  const { signal } = await mgr(a, fakeProvider({ name: 'gemini' })).analyze(input);
  assert.equal(signal.direction, 'NO_TRADE');
  assert.equal(signal.raw_direction, 'UP');
  assert.ok(signal.risk_flags.includes('below_confidence_threshold'));
});

test('model-returned NO_TRADE is preserved', async () => {
  const a = fakeProvider({ name: 'openrouter', direction: 'NO_TRADE', confidence: 0.2 });
  const { signal } = await mgr(a, fakeProvider({ name: 'gemini' })).analyze(input);
  assert.equal(signal.direction, 'NO_TRADE');
});

test('dual mode: agreement keeps direction with the lower confidence', async () => {
  const a = fakeProvider({ name: 'openrouter', confidence: 0.9 });
  const b = fakeProvider({ name: 'gemini', confidence: 0.7 });
  const { signal, meta } = await mgr(a, b, { mode: 'dual' }).analyze(input);
  assert.equal(signal.direction, 'UP');
  assert.equal(signal.confidence, 0.7);
  assert.equal(meta.source, 'ai-dual');
  assert.equal(a.calls.length + b.calls.length, 2);
});

test('dual mode: disagreement => NO_TRADE', async () => {
  const a = fakeProvider({ name: 'openrouter', direction: 'UP' });
  const b = fakeProvider({ name: 'gemini', direction: 'DOWN' });
  const { signal } = await mgr(a, b, { mode: 'dual' }).analyze(input);
  assert.equal(signal.direction, 'NO_TRADE');
  assert.ok(signal.risk_flags.includes('provider_disagreement'));
});

test('dual mode: one provider down => NO_TRADE; both down => error', async () => {
  const a = fakeProvider({ name: 'openrouter' });
  const b = fakeProvider({ name: 'gemini', fail: new Error('down') });
  const r = await mgr(a, b, { mode: 'dual' }).analyze(input);
  assert.equal(r.signal.direction, 'NO_TRADE');
  assert.ok(r.signal.risk_flags.includes('provider_unavailable'));
  await assert.rejects(() => mgr(fakeProvider({ name: 'openrouter', fail: new Error('1') }), b, { mode: 'dual' }).analyze(input), /All AI providers failed/);
});

test('audit records provider metadata but never secrets', async () => {
  const audit = createAudit({ now: () => NOW });
  await mgr(fakeProvider({ name: 'openrouter' }), fakeProvider({ name: 'gemini' }), { audit }).analyze(input);
  const s = JSON.stringify(audit.memory);
  assert.match(s, /provider_result/);
  assert.ok(!/k1|k2|apiKey/i.test(s));
});

test('prompt treats market data as untrusted data', () => {
  assert.match(prompt.system, /strictly as DATA/);
  assert.match(prompt.user, /^<market_data>/);
});
