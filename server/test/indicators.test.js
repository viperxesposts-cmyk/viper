import test from 'node:test';
import assert from 'node:assert/strict';
import { ema, rsi, atr, macd, detectPatterns, computeFeatures, supportResistance } from '../src/features/indicators.js';
import { ruleBasedSignal } from '../src/features/rules.js';
import { makeCandles } from './helpers.js';

test('ema is SMA-seeded and recursive', () => {
  assert.deepEqual(ema([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(ema([1, 2], 3), [null, null]);
});

test('rsi: monotonic rise is 100, flat is 50', () => {
  const up = Array.from({ length: 30 }, (_, i) => 1 + i * 0.01);
  assert.equal(rsi(up, 14).at(-1), 100);
  assert.equal(rsi(new Array(30).fill(1), 14).at(-1), 50);
});

test('atr of constant range equals the range', () => {
  const c = Array.from({ length: 30 }, () => ({ o: 10, h: 11, l: 9, c: 10 }));
  assert.ok(Math.abs(atr(c, 14).at(-1) - 2) < 1e-9);
});

test('macd histogram = line - signal and aligns with input length', () => {
  const closes = Array.from({ length: 60 }, (_, i) => 1 + Math.sin(i / 5) * 0.01);
  const m = macd(closes);
  assert.equal(m.hist.length, 60);
  const i = 59;
  assert.ok(Math.abs(m.hist[i] - (m.line[i] - m.signal[i])) < 1e-12);
});

test('candlestick patterns', () => {
  assert.ok(detectPatterns([{ o: 1.1, c: 1.1001, h: 1.101, l: 1.099 }]).includes('doji'));
  assert.ok(detectPatterns([{ o: 1.1, c: 1.1002, h: 1.1003, l: 1.098 }]).includes('hammer'));
  const eng = detectPatterns([
    { o: 1.101, c: 1.1, h: 1.1012, l: 1.0998 },
    { o: 1.0999, c: 1.1012, h: 1.1014, l: 1.0997 },
  ]);
  assert.ok(eng.includes('bullish_engulfing'));
});

test('computeFeatures returns finite values and flags missing volume', () => {
  const f = computeFeatures(makeCandles({ n: 100 }));
  for (const k of ['close', 'ema9', 'ema21', 'ema50', 'rsi14', 'macd_hist', 'atr14', 'atr_pct', 'volatility_20']) {
    assert.ok(Number.isFinite(f[k]), `${k} should be finite`);
  }
  assert.equal(f.volume_available, false);
  assert.match(f.volume_note, /unavailable/);
});

test('computeFeatures reports volume when present', () => {
  const f = computeFeatures(makeCandles({ n: 100, volume: 100 }));
  assert.equal(f.volume_available, true);
});

test('supportResistance finds a swing high above and low below', () => {
  const mk = (h, l, c) => ({ o: c, h, l, c });
  const arr = [mk(10, 9, 9.5), mk(10.2, 9.2, 9.6), mk(11, 9.4, 9.8), mk(10.3, 9.3, 9.7), mk(10.1, 9.1, 9.5), mk(10, 8.5, 9.4), mk(10, 9, 9.5), mk(10, 9.1, 9.6), mk(10.1, 9.2, 9.7)];
  const sr = supportResistance(arr, 40);
  assert.equal(sr.resistance, 11);
  assert.equal(sr.support, 8.5);
});

test('rule-based: needs 3 aligned votes, otherwise NO_TRADE; always labelled', () => {
  const bull = { ema9: 3, ema21: 2, ema50: 1, rsi14: 60, macd_hist: 0.1, macd_hist_prev: 0.05, last_candle: { direction: 'bullish', body_ratio: 0.6 } };
  const up = ruleBasedSignal(bull);
  assert.equal(up.direction, 'UP');
  assert.ok(up.risk_flags.includes('rule_based_fallback'));
  assert.match(up.rationale, /not AI/);
  const mixed = ruleBasedSignal({ ...bull, ema9: 1, ema21: 2, ema50: 3, rsi14: 60 });
  assert.equal(mixed.direction, 'NO_TRADE');
});
