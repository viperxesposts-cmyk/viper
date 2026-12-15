import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCandles } from '../src/market/validate.js';
import { makeCandles, NOW, BASE, TF } from './helpers.js';

const opts = { timeframeSec: 60, now: NOW, minCandles: 60, maxMissing: 2, staleFactor: 1.5 };
const codes = (r) => r.issues.map((i) => i.code);

test('good data passes with quality good', () => {
  const r = validateCandles(makeCandles({ n: 100 }), opts);
  assert.equal(r.ok, true);
  assert.equal(r.quality, 'good');
  assert.equal(r.candles.length, 100);
});

test('still-forming last candle is dropped', () => {
  const raw = [...makeCandles({ n: 100 }), ...makeCandles({ n: 1, lastOpen: BASE })];
  const r = validateCandles(raw, opts);
  assert.equal(r.ok, true);
  assert.equal(r.candles.length, 100);
  assert.equal(r.lastClosedStart, BASE - TF);
});

test('stale data is rejected', () => {
  const r = validateCandles(makeCandles({ n: 100, lastOpen: BASE - 20 * TF }), opts);
  assert.equal(r.ok, false);
  assert.ok(codes(r).includes('stale_data'));
  assert.equal(r.quality, 'poor');
});

test('insufficient history is rejected', () => {
  const r = validateCandles(makeCandles({ n: 30 }), opts);
  assert.equal(r.ok, false);
  assert.ok(codes(r).includes('insufficient_history'));
});

test('missing candles above tolerance are rejected, minor gaps degrade', () => {
  const c = makeCandles({ n: 100 });
  const minor = c.filter((_, i) => i !== 50);
  const r1 = validateCandles(minor, opts);
  assert.equal(r1.ok, true);
  assert.equal(r1.quality, 'degraded');
  const major = c.filter((_, i) => ![40, 41, 42, 60].includes(i));
  const r2 = validateCandles(major, opts);
  assert.equal(r2.ok, false);
  assert.ok(codes(r2).includes('missing_candles'));
});

test('duplicates and out-of-order are rejected', () => {
  const c = makeCandles({ n: 100 });
  assert.ok(codes(validateCandles([...c, c.at(-1)], opts)).includes('duplicate_candles'));
  const swapped = [...c];
  [swapped[10], swapped[11]] = [swapped[11], swapped[10]];
  assert.ok(codes(validateCandles(swapped, opts)).includes('out_of_order'));
});

test('inconsistent OHLC, non-numeric, misaligned and future timestamps are rejected', () => {
  const c = makeCandles({ n: 100 });
  const bad = c.map((x, i) => (i === 99 ? { ...x, h: x.l * 0.5 } : x));
  assert.ok(codes(validateCandles(bad, opts)).includes('invalid_ohlc'));
  const nan = c.map((x, i) => (i === 5 ? { ...x, c: 'abc' } : x));
  assert.ok(codes(validateCandles(nan, opts)).includes('non_numeric'));
  const mis = c.map((x) => ({ ...x, t: x.t + 1000 }));
  assert.ok(codes(validateCandles(mis, opts)).includes('misaligned_timestamp'));
  const fut = makeCandles({ n: 100, lastOpen: BASE + 10 * TF });
  assert.ok(codes(validateCandles(fut, opts)).includes('future_timestamp'));
});

test('empty input is rejected', () => {
  assert.ok(codes(validateCandles([], opts)).includes('no_data'));
  assert.ok(codes(validateCandles(null, opts)).includes('no_data'));
});
