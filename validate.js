/**
 * Candle validation. Candle shape: { t: epoch ms (candle OPEN time, UTC), o, h, l, c, v: number|null }.
 * Rejects stale, incomplete, out-of-order, duplicate, misaligned or numerically inconsistent data.
 * Returns the CLOSED candles only (a still-forming last candle is dropped).
 */
export function validateCandles(raw, { timeframeSec, now, minCandles = 60, maxMissing = 2, staleFactor = 1.5 }) {
  const tf = timeframeSec * 1000;
  const issues = [];
  const fatal = (code, detail) => issues.push({ code, detail, fatal: true });
  const warn = (code, detail) => issues.push({ code, detail, fatal: false });
  const result = (candles = []) => {
    const hasFatal = issues.some((i) => i.fatal);
    return {
      ok: !hasFatal,
      candles: hasFatal ? [] : candles,
      issues,
      quality: hasFatal ? 'poor' : issues.length ? 'degraded' : 'good',
      lastClosedStart: candles.length ? candles[candles.length - 1].t : null,
    };
  };

  if (!Array.isArray(raw) || raw.length === 0) {
    fatal('no_data', 'empty or non-array candle list');
    return result();
  }

  const candles = [];
  for (const c of raw) {
    const t = Number(c?.t);
    const o = Number(c?.o), h = Number(c?.h), l = Number(c?.l), cl = Number(c?.c);
    const v = c?.v == null || c.v === '' ? null : Number(c.v);
    if (![t, o, h, l, cl].every(Number.isFinite) || (v !== null && !Number.isFinite(v))) {
      fatal('non_numeric', 'candle contains non-numeric value');
      return result();
    }
    candles.push({ t, o, h, l, c: cl, v });
  }

  for (let i = 1; i < candles.length; i++) {
    if (candles[i].t === candles[i - 1].t) {
      fatal('duplicate_candles', `duplicate timestamp ${candles[i].t}`);
      return result();
    }
    if (candles[i].t < candles[i - 1].t) {
      fatal('out_of_order', 'candles are not in ascending time order');
      return result();
    }
  }

  for (const c of candles) {
    const okRange = c.o > 0 && c.h > 0 && c.l > 0 && c.c > 0 && c.h >= Math.max(c.o, c.c, c.l) && c.l <= Math.min(c.o, c.c, c.h) && c.h / c.l < 1.2;
    if (!okRange) {
      fatal('invalid_ohlc', `inconsistent OHLC at ${new Date(c.t).toISOString()}`);
      return result();
    }
    if (c.t % tf !== 0) {
      fatal('misaligned_timestamp', 'candle open time is not aligned to the timeframe');
      return result();
    }
  }

  const last = candles[candles.length - 1];
  if (last.t > now + tf) {
    fatal('future_timestamp', 'latest candle is in the future');
    return result();
  }

  // Drop a still-forming candle.
  const closed = now < last.t + tf ? candles.slice(0, -1) : candles;
  if (closed.length < minCandles) {
    fatal('insufficient_history', `${closed.length} closed candles, need ${minCandles}`);
    return result(closed);
  }

  let missing = 0;
  for (let i = 1; i < closed.length; i++) missing += Math.round((closed[i].t - closed[i - 1].t) / tf) - 1;
  if (missing > maxMissing) fatal('missing_candles', `${missing} missing candles (max ${maxMissing})`);
  else if (missing > 0) warn('minor_gaps', `${missing} missing candles`);

  const lastClosed = closed[closed.length - 1];
  const ageMs = now - (lastClosed.t + tf);
  if (ageMs > tf * staleFactor + 15000) fatal('stale_data', `latest closed candle is ${Math.round(ageMs / 1000)}s old`);

  return result(closed);
}
