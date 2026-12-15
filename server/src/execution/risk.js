/**
 * Risk manager shared by paper and demo execution. Every check returns reason codes;
 * a trade proceeds only when `ok` is true. No martingale, no auto-repeat.
 * State is in-memory (single operator). STOP blocks everything until explicitly cleared.
 */
export function createRiskManager({ config, ledger, now = Date.now }) {
  const state = { stopped: false, sessionTrades: 0, lastTradeAt: 0, reserved: new Set() };
  const r = config.risk;

  function check({ signalEntry, amount, expirySec }) {
    const reasons = [];
    if (state.stopped) reasons.push('stopped');
    if (!signalEntry) { reasons.push('unknown_signal'); return { ok: false, reasons }; }
    const s = signalEntry.result;
    if (s.direction !== 'UP' && s.direction !== 'DOWN') reasons.push('no_trade_signal');
    if (!(s.confidence >= r.minConfidence)) reasons.push('below_confidence');
    if (now() - signalEntry.createdAtMs > r.signalTtlSec * 1000) reasons.push('stale_signal');
    if (!r.allowedAssets.includes(s.asset)) reasons.push('asset_not_allowed');
    if (!r.allowedTimeframes.includes(s.timeframe)) reasons.push('timeframe_not_allowed');
    if (s.data_quality === 'poor') reasons.push('poor_data_quality');
    if (!Number.isFinite(amount) || amount <= 0) reasons.push('invalid_amount');
    else if (amount > r.maxAmount) reasons.push('amount_exceeds_max');
    if (!r.allowedExpirySec.includes(expirySec)) reasons.push('expiry_not_allowed');
    if (signalEntry.used || state.reserved.has(s.scanId)) reasons.push('duplicate_signal_used');
    if (state.sessionTrades >= r.maxTradesPerSession) reasons.push('session_trade_limit');
    if (now() - state.lastTradeAt < r.cooldownSec * 1000) reasons.push('cooldown');
    const exposure = ledger.dailyLoss(now()) + ledger.openExposure() + (Number.isFinite(amount) ? amount : 0);
    if (exposure > r.dailyLossCap) reasons.push('daily_loss_cap');
    return { ok: reasons.length === 0, reasons };
  }

  return {
    state,
    check,
    /** Synchronous reservation prevents duplicate taps racing across async waits. */
    reserve(scanId) { if (state.reserved.has(scanId)) return false; state.reserved.add(scanId); return true; },
    release(scanId) { state.reserved.delete(scanId); },
    commit() { state.sessionTrades += 1; state.lastTradeAt = now(); },
    setStopped(v) { state.stopped = Boolean(v); },
  };
}
