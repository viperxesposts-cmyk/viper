/**
 * Transparent rule-based scorer. It is NOT AI and NOT a validated edge:
 * it exists as an optional, clearly-labelled fallback (ENABLE_RULE_FALLBACK=true).
 * Needs at least 3 of 4 votes in the same direction, otherwise NO_TRADE.
 */
export function ruleBasedSignal(f) {
  const votes = [];
  if (f.ema9 != null && f.ema21 != null && f.ema50 != null) {
    if (f.ema9 > f.ema21 && f.ema21 > f.ema50) votes.push(['UP', 'EMA9>EMA21>EMA50']);
    else if (f.ema9 < f.ema21 && f.ema21 < f.ema50) votes.push(['DOWN', 'EMA9<EMA21<EMA50']);
  }
  if (f.rsi14 != null) {
    if (f.rsi14 > 52 && f.rsi14 < 70) votes.push(['UP', `RSI ${f.rsi14} bullish zone`]);
    else if (f.rsi14 < 48 && f.rsi14 > 30) votes.push(['DOWN', `RSI ${f.rsi14} bearish zone`]);
  }
  if (f.macd_hist != null && f.macd_hist_prev != null) {
    if (f.macd_hist > 0 && f.macd_hist >= f.macd_hist_prev) votes.push(['UP', 'MACD histogram positive and rising']);
    else if (f.macd_hist < 0 && f.macd_hist <= f.macd_hist_prev) votes.push(['DOWN', 'MACD histogram negative and falling']);
  }
  if (f.last_candle?.direction === 'bullish' && f.last_candle.body_ratio > 0.4) votes.push(['UP', 'strong bullish candle body']);
  else if (f.last_candle?.direction === 'bearish' && f.last_candle.body_ratio > 0.4) votes.push(['DOWN', 'strong bearish candle body']);

  const up = votes.filter((v) => v[0] === 'UP');
  const down = votes.filter((v) => v[0] === 'DOWN');
  const win = up.length >= 3 && down.length === 0 ? up : down.length >= 3 && up.length === 0 ? down : null;
  if (!win) {
    return { direction: 'NO_TRADE', confidence: 0.3, rationale: `Mixed or weak rule votes (UP ${up.length}, DOWN ${down.length}).`, risk_flags: ['mixed_signals'] };
  }
  return {
    direction: win[0][0],
    confidence: win.length === 4 ? 0.7 : 0.6,
    rationale: `Rule-based (not AI): ${win.map((v) => v[1]).join('; ')}.`,
    risk_flags: ['rule_based_fallback'],
  };
}
