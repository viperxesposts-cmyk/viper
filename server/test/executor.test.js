import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createExecutor } from '../src/execution/executor.js';
import { createRiskManager } from '../src/execution/risk.js';
import { createPaperLedger } from '../src/execution/paperLedger.js';
import { UnavailableBroker } from '../src/execution/broker.js';
import { createAudit } from '../src/util/audit.js';
import { testConfig, NOW, BASE, TF } from './helpers.js';

function setup({ env = {}, broker = UnavailableBroker } = {}) {
  let t = NOW;
  const now = () => t;
  const config = testConfig(env);
  const ledger = createPaperLedger({ payoutPct: 0.8, now });
  const risk = createRiskManager({ config, ledger, now });
  const signals = new Map();
  const scanner = {
    getSignal: (id) => signals.get(id),
    markUsed: (id) => { const s = signals.get(id); if (s) s.used = true; },
  };
  const audit = createAudit({ now });
  const executor = createExecutor({ config, scanner, risk, ledger, broker, now, audit });
  const addSignal = (over = {}) => {
    const id = crypto.randomUUID();
    signals.set(id, { createdAtMs: t, used: false, result: { scanId: id, asset: 'EUR/USD', timeframe: '1m', direction: 'UP', confidence: 0.8, data_quality: 'good', provider: 'openrouter', model: 'm', source: 'ai', lastClose: 1.1, ...over } });
    return id;
  };
  return { executor, risk, ledger, audit, addSignal, advance: (ms) => { t += ms; }, clock: () => t };
}

class FakeBroker {
  constructor({ mode = 'demo', verified = true, ack = { acknowledged: true, orderId: 'ORD-1' }, verifyDelay = 0, onVerify, submitThrows = false } = {}) {
    Object.assign(this, { name: 'fake', available: true, mode, verified, ack, verifyDelay, onVerify, submitThrows, submitCalls: 0, verifyCalls: 0 });
  }
  async verifyAccountMode() {
    this.verifyCalls++;
    if (this.verifyDelay) await new Promise((r) => setTimeout(r, this.verifyDelay));
    this.onVerify?.();
    if (this.verified === 'throw') throw new Error('boom');
    return { verified: this.verified, mode: this.mode };
  }
  async submitOrder() {
    this.submitCalls++;
    if (this.submitThrows) throw new Error('network');
    return this.ack;
  }
}

const trade = (id, extra = {}) => ({ scanId: id, amount: 1, expirySec: 60, ...extra });

// ---------------- paper mode ----------------
test('paper: records one SIMULATED trade and marks the signal used', async () => {
  const s = setup();
  const id = s.addSignal();
  const r = await s.executor.paper(trade(id));
  assert.equal(r.status, 'recorded');
  assert.equal(r.simulated, true);
  assert.equal(r.trade.simulated, true);
  assert.equal(s.ledger.rows.length, 1);
  assert.ok(s.audit.memory.some((e) => e.event === 'paper_trade_recorded'));
});

test('paper: duplicate taps (sequential and concurrent) create exactly one trade', async () => {
  const s = setup();
  const id = s.addSignal();
  const [a, b] = await Promise.all([s.executor.paper(trade(id)), s.executor.paper(trade(id))]);
  assert.deepEqual([a.status, b.status].sort(), ['recorded', 'rejected']);
  const again = await s.executor.paper(trade(id));
  assert.ok(again.reasons.includes('duplicate_signal_used'));
  assert.equal(s.ledger.rows.filter((r) => r.status === 'open').length, 1);
});

test('paper: NO_TRADE, low confidence, poor data and unknown signals are rejected', async () => {
  const s = setup();
  assert.ok((await s.executor.paper(trade(s.addSignal({ direction: 'NO_TRADE' })))).reasons.includes('no_trade_signal'));
  assert.ok((await s.executor.paper(trade(s.addSignal({ confidence: 0.3 })))).reasons.includes('below_confidence'));
  assert.ok((await s.executor.paper(trade(s.addSignal({ data_quality: 'poor' })))).reasons.includes('poor_data_quality'));
  assert.ok((await s.executor.paper(trade('nope'))).reasons.includes('unknown_signal'));
});

test('paper: stale signal, asset, amount and expiry limits', async () => {
  const s = setup({ env: { MAX_AMOUNT: '5', COOLDOWN_SEC: '0' } });
  const stale = s.addSignal();
  s.advance(120_000);
  assert.ok((await s.executor.paper(trade(stale))).reasons.includes('stale_signal'));
  assert.ok((await s.executor.paper(trade(s.addSignal({ asset: 'BTC/USD' })))).reasons.includes('asset_not_allowed'));
  assert.ok((await s.executor.paper(trade(s.addSignal(), { amount: 50 }))).reasons.includes('amount_exceeds_max'));
  for (const bad of [0, -1, NaN]) assert.ok((await s.executor.paper(trade(s.addSignal(), { amount: bad }))).reasons.includes('invalid_amount'));
  assert.ok((await s.executor.paper(trade(s.addSignal(), { expirySec: 17 }))).reasons.includes('expiry_not_allowed'));
});

test('paper: session trade limit, cooldown and daily-loss cap', async () => {
  const lim = setup({ env: { MAX_TRADES_PER_SESSION: '1', COOLDOWN_SEC: '0' } });
  assert.equal((await lim.executor.paper(trade(lim.addSignal()))).status, 'recorded');
  assert.ok((await lim.executor.paper(trade(lim.addSignal()))).reasons.includes('session_trade_limit'));

  const cd = setup({ env: { COOLDOWN_SEC: '60' } });
  assert.equal((await cd.executor.paper(trade(cd.addSignal()))).status, 'recorded');
  assert.ok((await cd.executor.paper(trade(cd.addSignal()))).reasons.includes('cooldown'));
  cd.advance(61_000);
  assert.equal((await cd.executor.paper(trade(cd.addSignal()))).status, 'recorded');

  const cap = setup({ env: { DAILY_LOSS_CAP: '5', MAX_AMOUNT: '5', COOLDOWN_SEC: '0' } });
  assert.equal((await cap.executor.paper(trade(cap.addSignal(), { amount: 5 }))).status, 'recorded');
  assert.ok((await cap.executor.paper(trade(cap.addSignal(), { amount: 5 }))).reasons.includes('daily_loss_cap'));
});

test('emergency STOP blocks everything until explicitly cleared', async () => {
  const s = setup();
  s.risk.setStopped(true);
  assert.ok((await s.executor.paper(trade(s.addSignal()))).reasons.includes('stopped'));
  s.risk.setStopped(false);
  assert.equal((await s.executor.paper(trade(s.addSignal()))).status, 'recorded');
});

test('paper settlement uses real candles; unsettleable trades are voided, not guessed', async () => {
  const s = setup();
  const id = s.addSignal({ direction: 'UP', lastClose: 1.1 });
  const r = await s.executor.paper(trade(id, { amount: 5 }));
  assert.equal(r.status, 'recorded');
  s.advance(130_000); // now = BASE + 150s
  const candles = [{ t: BASE + TF, o: 1.1, h: 1.21, l: 1.1, c: 1.2, v: null }];
  await s.ledger.settleDue({ getCandles: async () => candles });
  const row = s.ledger.rows[0];
  assert.equal(row.status, 'settled');
  assert.equal(row.result, 'win');
  assert.equal(row.pnl, 4);

  const s2 = setup();
  await s2.executor.paper(trade(s2.addSignal()));
  s2.advance(60 * 60 * 1000);
  await s2.ledger.settleDue({ getCandles: async () => [] });
  assert.equal(s2.ledger.rows[0].status, 'void');
});

// ---------------- demo mode (fail-closed) ----------------
test('demo: no verified integration => unavailable, nothing submitted', async () => {
  const s = setup();
  const r = await s.executor.demo(trade(s.addSignal()));
  assert.equal(r.status, 'unavailable');
  assert.ok(r.reasons.includes('no_verified_demo_integration'));
});

test('demo: live or unverified account modes are rejected without submitting', async () => {
  for (const [opts, reason] of [[{ mode: 'live' }, 'account_mode_not_demo'], [{ mode: 'unknown', verified: false }, 'account_mode_unverified'], [{ verified: 'throw' }, 'account_mode_unverified']]) {
    const b = new FakeBroker(opts);
    const s = setup({ broker: b });
    const r = await s.executor.demo(trade(s.addSignal()));
    assert.equal(r.status, 'rejected');
    assert.ok(r.reasons.includes(reason), reason);
    assert.equal(b.submitCalls, 0);
  }
});

test('demo: verified demo + broker acknowledgment => accepted, with separate audit stages', async () => {
  const b = new FakeBroker();
  const s = setup({ broker: b });
  const r = await s.executor.demo(trade(s.addSignal()));
  assert.equal(r.status, 'accepted');
  assert.equal(r.orderId, 'ORD-1');
  assert.equal(b.submitCalls, 1);
  const events = s.audit.memory.map((e) => e.event);
  for (const e of ['action_approved', 'submission_attempted', 'broker_accepted']) assert.ok(events.includes(e), e);
});

test('demo: broker rejection and missing acknowledgment are never reported as placed', async () => {
  const rej = new FakeBroker({ ack: { acknowledged: false, rejected: true, reason: 'min_amount' } });
  const s1 = setup({ broker: rej });
  const r1 = await s1.executor.demo(trade(s1.addSignal()));
  assert.equal(r1.status, 'broker_rejected');

  for (const b of [new FakeBroker({ ack: {} }), new FakeBroker({ ack: { acknowledged: true } }), new FakeBroker({ submitThrows: true })]) {
    const s = setup({ broker: b });
    const id = s.addSignal();
    const r = await s.executor.demo(trade(id));
    assert.equal(r.status, 'attempted_no_ack');
    assert.match(r.message, /did not acknowledge/);
    assert.ok(s.audit.memory.some((e) => e.event === 'broker_no_ack'));
    // No automatic retry: the signal stays consumed.
    const again = await s.executor.demo(trade(id));
    assert.ok(again.reasons.includes('duplicate_signal_used'));
    assert.equal(b.submitCalls, 1);
  }
});

test('demo: concurrent duplicate taps submit exactly once', async () => {
  const b = new FakeBroker({ verifyDelay: 20 });
  const s = setup({ broker: b });
  const id = s.addSignal();
  const [x, y] = await Promise.all([s.executor.demo(trade(id)), s.executor.demo(trade(id))]);
  assert.deepEqual([x.status, y.status].sort(), ['accepted', 'rejected']);
  assert.equal(b.submitCalls, 1);
});

test('demo: STOP pressed during the async account check is honoured (re-validation after await)', async () => {
  let s;
  const b = new FakeBroker({ onVerify: () => s.risk.setStopped(true) });
  s = setup({ broker: b });
  const r = await s.executor.demo(trade(s.addSignal()));
  assert.equal(r.status, 'rejected');
  assert.ok(r.reasons.includes('stopped'));
  assert.equal(b.submitCalls, 0);
});

test('demo: risk-limit breaches are rejected before any broker call', async () => {
  const b = new FakeBroker();
  const s = setup({ broker: b, env: { MAX_AMOUNT: '2' } });
  const r = await s.executor.demo(trade(s.addSignal(), { amount: 9 }));
  assert.ok(r.reasons.includes('amount_exceeds_max'));
  assert.equal(b.verifyCalls, 0);
  assert.equal(b.submitCalls, 0);
  const r2 = await s.executor.demo(trade(s.addSignal({ direction: 'NO_TRADE' })));
  assert.ok(r2.reasons.includes('no_trade_signal'));
});

test('audit log redacts secrets', () => {
  const a = createAudit({ now: () => NOW });
  a.log('x', { apiKey: 'sk-123', nested: { Authorization: 'Bearer abc' }, ok: 1 });
  const s = JSON.stringify(a.memory);
  assert.ok(!s.includes('sk-123') && !s.includes('abc'));
  assert.match(s, /\[redacted\]/);
});
