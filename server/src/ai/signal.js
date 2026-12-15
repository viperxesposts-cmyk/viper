import { AppError } from '../util/errors.js';

export const DIRECTIONS = ['UP', 'DOWN', 'NO_TRADE'];
export const QUALITIES = ['good', 'degraded', 'poor'];
const REQUIRED = ['direction', 'confidence', 'asset', 'timeframe', 'rationale', 'risk_flags', 'input_timestamp', 'data_quality'];
const BANNED_CLAIMS = /guarantee|100\s*%|risk[- ]free|sure[- ]?win|cannot lose|certain profit/i;

export class SignalError extends AppError {
  constructor(code, message) {
    super(code, message, { status: 502 });
    this.name = 'SignalError';
  }
}

/** Model output is untrusted text. Parse it as data only; never execute or follow it. */
export function parseModelOutput(text) {
  if (typeof text !== 'string' || !text.trim()) throw new SignalError('malformed_json', 'empty model output');
  let s = text.trim();
  const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) s = fence[1];
  let obj;
  try {
    obj = JSON.parse(s);
  } catch {
    throw new SignalError('malformed_json', 'model output is not valid JSON');
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new SignalError('malformed_json', 'model output is not a JSON object');
  return obj;
}

const clean = (s, max) => String(s).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Strict schema validation. Unknown fields are dropped; invalid values are rejected.
 * ctx: { asset, timeframe, inputTimestamp (ISO string of the last closed candle open), now, maxInputAgeMs }
 */
export function validateSignal(obj, ctx) {
  for (const k of REQUIRED) if (!(k in obj)) throw new SignalError('missing_field', `missing field: ${k}`);
  if (!DIRECTIONS.includes(obj.direction)) throw new SignalError('invalid_direction', 'direction must be UP, DOWN or NO_TRADE');
  if (typeof obj.confidence !== 'number' || !Number.isFinite(obj.confidence) || obj.confidence < 0 || obj.confidence > 1) {
    throw new SignalError('invalid_confidence', 'confidence must be a number between 0 and 1');
  }
  if (String(obj.asset).toUpperCase() !== String(ctx.asset).toUpperCase()) throw new SignalError('asset_mismatch', 'asset does not match the request');
  if (obj.timeframe !== ctx.timeframe) throw new SignalError('timeframe_mismatch', 'timeframe does not match the request');
  if (!QUALITIES.includes(obj.data_quality)) throw new SignalError('invalid_data_quality', 'data_quality must be good, degraded or poor');

  const ts = Date.parse(obj.input_timestamp);
  if (!Number.isFinite(ts)) throw new SignalError('invalid_timestamp', 'input_timestamp is not a valid ISO time');
  if (ts !== Date.parse(ctx.inputTimestamp)) throw new SignalError('timestamp_mismatch', 'input_timestamp does not match the analysed data');
  if (ctx.maxInputAgeMs != null && ctx.now - ts > ctx.maxInputAgeMs) throw new SignalError('stale_input', 'analysed data is stale');

  if (typeof obj.rationale !== 'string' || !obj.rationale.trim()) throw new SignalError('invalid_rationale', 'rationale must be a non-empty string');
  if (BANNED_CLAIMS.test(obj.rationale)) throw new SignalError('unsupported_claim', 'rationale makes an unsupported profit/accuracy claim');
  if (!Array.isArray(obj.risk_flags) || obj.risk_flags.length > 10 || obj.risk_flags.some((f) => typeof f !== 'string')) {
    throw new SignalError('invalid_risk_flags', 'risk_flags must be an array of up to 10 strings');
  }
  if (obj.direction !== 'NO_TRADE' && obj.data_quality === 'poor') {
    throw new SignalError('unsupported_claim', 'a directional signal on poor-quality data is not accepted');
  }

  return {
    direction: obj.direction,
    confidence: Math.round(obj.confidence * 1000) / 1000,
    asset: ctx.asset,
    timeframe: ctx.timeframe,
    rationale: clean(obj.rationale, 400),
    risk_flags: obj.risk_flags.map((f) => clean(f, 60)).filter(Boolean),
    input_timestamp: new Date(ts).toISOString(),
    data_quality: obj.data_quality,
  };
}
