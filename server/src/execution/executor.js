import { AppError } from '../util/errors.js';

const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new AppError('broker_timeout', 'broker did not respond in time')), ms))]);

/**
 * Execution layer. Independent of animation and of the scan.
 *  - manual: the bot never submits anything (user trades on the broker themselves).
 *  - paper : local SIMULATED trade in the ledger.
 *  - demo  : only through a verified broker connector in a verified Demo account; fails closed.
 * Stages are logged separately: action_approved, submission_attempted,
 * broker_accepted | broker_rejected | broker_no_ack.
 */
export function createExecutor({ config, scanner, risk, ledger, broker, now = Date.now, audit }) {
  const baseOrder = (entry, amount, expirySec) => {
    const s = entry.result;
    return { scanId: s.scanId, asset: s.asset, timeframe: s.timeframe, direction: s.direction, amount, expirySec };
  };

  function reject(mode, scanId, reasons, extra = {}) {
    audit?.log('action_rejected', { mode, scanId, reasons });
    return { status: 'rejected', mode, reasons, simulated: mode === 'paper', ...extra };
  }

  async function paper({ scanId, amount, expirySec }) {
    const entry = scanner.getSignal(scanId);
    const chk = risk.check({ signalEntry: entry, amount, expirySec });
    if (!chk.ok) {
      if (entry) ledger.addRejected({ asset: entry.result.asset, timeframe: entry.result.timeframe, direction: entry.result.direction, amount, reason: chk.reasons.join(',') });
      return reject('paper', scanId, chk.reasons);
    }
    if (!risk.reserve(scanId)) return reject('paper', scanId, ['duplicate_signal_used']);
    const s = entry.result;
    const t = now();
    audit?.log('action_approved', { mode: 'paper', scanId });
    const row = ledger.add({
      ts: new Date(t).toISOString(),
      asset: s.asset, timeframe: s.timeframe, direction: s.direction, amount, expirySec,
      provider: s.provider, model: s.model, source: s.source, confidence: s.confidence,
      entryPrice: s.lastClose, entryTs: new Date(t).toISOString(), expiryTs: new Date(t + expirySec * 1000).toISOString(),
    });
    scanner.markUsed(scanId);
    risk.commit();
    audit?.log('paper_trade_recorded', { mode: 'paper', scanId, tradeId: row.id, direction: s.direction, amount });
    return { status: 'recorded', mode: 'paper', simulated: true, trade: row };
  }

  async function demo({ scanId, amount, expirySec }) {
    if (!broker.available) {
      audit?.log('action_rejected', { mode: 'demo', scanId, reasons: ['no_verified_demo_integration'] });
      return { status: 'unavailable', mode: 'demo', reasons: ['no_verified_demo_integration'], message: 'No officially supported, verified demo integration is configured. Nothing was submitted.' };
    }
    const entry = scanner.getSignal(scanId);
    const chk = risk.check({ signalEntry: entry, amount, expirySec });
    if (!chk.ok) return reject('demo', scanId, chk.reasons);
    if (!risk.reserve(scanId)) return reject('demo', scanId, ['duplicate_signal_used']);

    let submitted = false;
    try {
      let acct;
      try { acct = await withTimeout(broker.verifyAccountMode(), config.execution.submitTimeoutMs); } catch { acct = { verified: false, mode: 'unknown' }; }
      if (!acct?.verified) return reject('demo', scanId, ['account_mode_unverified']);
      if (acct.mode !== 'demo') return reject('demo', scanId, ['account_mode_not_demo']);

      // Re-validate after the asynchronous wait: STOP, signal age and limits may have changed.
      risk.release(scanId); // so the re-check does not flag our own reservation
      const again = risk.check({ signalEntry: entry, amount, expirySec });
      if (!again.ok) return reject('demo', scanId, again.reasons);
      if (!risk.reserve(scanId)) return reject('demo', scanId, ['duplicate_signal_used']);

      audit?.log('action_approved', { mode: 'demo', scanId });
      const order = baseOrder(entry, amount, expirySec);
      audit?.log('submission_attempted', { mode: 'demo', scanId, asset: order.asset, direction: order.direction, amount });
      submitted = true;
      scanner.markUsed(scanId);
      risk.commit();
      let ack;
      try { ack = await withTimeout(broker.submitOrder(order), config.execution.submitTimeoutMs); } catch { ack = null; }
      if (ack?.acknowledged === true && ack.orderId) {
        audit?.log('broker_accepted', { mode: 'demo', scanId, orderId: ack.orderId });
        return { status: 'accepted', mode: 'demo', orderId: ack.orderId };
      }
      if (ack?.rejected) {
        audit?.log('broker_rejected', { mode: 'demo', scanId, reason: ack.reason });
        return { status: 'broker_rejected', mode: 'demo', reasons: [ack.reason || 'rejected'] };
      }
      audit?.log('broker_no_ack', { mode: 'demo', scanId });
      return { status: 'attempted_no_ack', mode: 'demo', message: 'Order submission was attempted but the broker did not acknowledge it. Do not assume it was placed.' };
    } finally {
      if (!submitted) risk.release(scanId);
    }
  }

  return { paper, demo };
}
