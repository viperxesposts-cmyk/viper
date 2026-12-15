/** Transparent technical features, computed server-side from validated closed candles. */

const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const last = (a) => (a.length ? a[a.length - 1] : null);

/** EMA aligned to the input; null until `period` values exist. Seeded with the SMA. */
export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = avg(values.slice(0, period));
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder RSI. */
export function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  gain /= period; loss /= period;
  const val = () => (loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  out[period] = val();
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = val();
  }
  return out;
}

/** MACD 12/26/9. */
export function macd(closes, fast = 12, slow = 26, signalP = 9) {
  const ef = ema(closes, fast), es = ema(closes, slow);
  const line = closes.map((_, i) => (ef[i] != null && es[i] != null ? ef[i] - es[i] : null));
  const start = line.findIndex((x) => x != null);
  const signal = new Array(closes.length).fill(null);
  if (start >= 0) {
    const sig = ema(line.slice(start), signalP);
    sig.forEach((v, i) => { signal[start + i] = v; });
  }
  const hist = line.map((v, i) => (v != null && signal[i] != null ? v - signal[i] : null));
  return { line, signal, hist };
}

/** Wilder ATR. */
export function atr(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  const tr = candles.map((c, i) => (i === 0 ? c.h - c.l : Math.max(c.h - c.l, Math.abs(c.h - candles[i - 1].c), Math.abs(c.l - candles[i - 1].c))));
  let prev = avg(tr.slice(1, period + 1));
  out[period] = prev;
  for (let i = period + 1; i < candles.length; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

/** Nearest swing support below / resistance above the last close (2-bar pivots over the last `lookback` candles). */
export function supportResistance(candles, lookback = 40) {
  const w = candles.slice(-lookback);
  const close = last(candles).c;
  const highs = [], lows = [];
  for (let i = 2; i < w.length - 2; i++) {
    if (w[i].h > w[i - 1].h && w[i].h > w[i - 2].h && w[i].h > w[i + 1].h && w[i].h > w[i + 2].h) highs.push(w[i].h);
    if (w[i].l < w[i - 1].l && w[i].l < w[i - 2].l && w[i].l < w[i + 1].l && w[i].l < w[i + 2].l) lows.push(w[i].l);
  }
  const res = highs.filter((h) => h > close).sort((a, b) => a - b)[0] ?? null;
  const sup = lows.filter((l) => l < close).sort((a, b) => b - a)[0] ?? null;
  return { support: sup, resistance: res };
}

export function candleShape(c) {
  const range = c.h - c.l || 1e-12;
  const body = Math.abs(c.c - c.o);
  const upper = c.h - Math.max(c.o, c.c);
  const lower = Math.min(c.o, c.c) - c.l;
  return { bodyRatio: body / range, upperWickRatio: upper / range, lowerWickRatio: lower / range, bullish: c.c > c.o, bearish: c.c < c.o };
}

export function detectPatterns(candles) {
  const out = [];
  const c = last(candles), p = candles[candles.length - 2];
  if (!c) return out;
  const s = candleShape(c);
  if (s.bodyRatio < 0.1) out.push('doji');
  if (s.lowerWickRatio > 0.6 && s.bodyRatio < 0.3 && s.upperWickRatio < 0.15) out.push('hammer');
  if (s.upperWickRatio > 0.6 && s.bodyRatio < 0.3 && s.lowerWickRatio < 0.15) out.push('shooting_star');
  if (p) {
    const ps = candleShape(p);
    if (s.bullish && ps.bearish && c.o <= p.c && c.c >= p.o && s.bodyRatio > ps.bodyRatio) out.push('bullish_engulfing');
    if (s.bearish && ps.bullish && c.o >= p.c && c.c <= p.o && s.bodyRatio > ps.bodyRatio) out.push('bearish_engulfing');
  }
  return out;
}

const round = (x, d = 6) => (x == null ? null : Number(x.toFixed(d)));

/** Compute the compact feature set from >= 50 closed candles. */
export function computeFeatures(candles) {
  const closes = candles.map((c) => c.c);
  const e9 = ema(closes, 9), e21 = ema(closes, 21), e50 = ema(closes, 50);
  const r = rsi(closes, 14);
  const m = macd(closes);
  const a = atr(candles, 14);
  const lastC = last(candles);
  const rets = [];
  for (let i = Math.max(1, closes.length - 20); i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
  const mean = avg(rets);
  const vol = Math.sqrt(avg(rets.map((x) => (x - mean) ** 2)));
  const sr = supportResistance(candles);
  const shape = candleShape(lastC);
  const volumeAvailable = candles.every((c) => c.v != null) && candles.some((c) => c.v > 0);
  const atrNow = last(a);
  return {
    close: round(lastC.c),
    ema9: round(last(e9)), ema21: round(last(e21)), ema50: round(last(e50)),
    ema9_slope: round(last(e9) - e9[e9.length - 4]),
    rsi14: round(last(r), 2),
    macd: round(last(m.line), 7), macd_signal: round(last(m.signal), 7), macd_hist: round(last(m.hist), 7),
    macd_hist_prev: round(m.hist[m.hist.length - 2], 7),
    atr14: round(atrNow, 7),
    atr_pct: atrNow == null ? null : round(atrNow / lastC.c, 7),
    volatility_20: round(vol, 7),
    support: round(sr.support), resistance: round(sr.resistance),
    last_candle: { body_ratio: round(shape.bodyRatio, 3), upper_wick_ratio: round(shape.upperWickRatio, 3), lower_wick_ratio: round(shape.lowerWickRatio, 3), direction: shape.bullish ? 'bullish' : shape.bearish ? 'bearish' : 'flat' },
    patterns: detectPatterns(candles),
    volume_available: volumeAvailable,
    volume_note: volumeAvailable ? undefined : 'volume unavailable; volume-based features not computed',
  };
}
