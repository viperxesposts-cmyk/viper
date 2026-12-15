import { loadConfig } from '../src/config.js';

export const TF = 60000;
export const BASE = 1_800_000_000_000; // aligned to 1m/5m/15m boundaries
export const NOW = BASE + 20_000; // 20s after a candle boundary

/** Deterministic pseudo-random candles; last CLOSED candle opens at lastOpen. */
export function makeCandles({ n = 100, tf = TF, lastOpen = BASE - tf, price = 1.1, seed = 7, step = 0.0003, volume = null } = {}) {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296) - 0.5;
  const out = [];
  let prev = price;
  for (let i = 0; i < n; i++) {
    const o = prev;
    const c = o * (1 + rnd() * 2 * step);
    const wick = Math.abs(rnd()) * step * 0.5;
    out.push({
      t: lastOpen - (n - 1 - i) * tf,
      o, c,
      h: Math.max(o, c) * (1 + wick),
      l: Math.min(o, c) * (1 - wick),
      v: volume,
    });
    prev = c;
  }
  return out;
}

export function testConfig(env = {}) {
  return loadConfig({
    OPENROUTER_API_KEY: 'k1', OPENROUTER_MODEL: 'test/model-a',
    GEMINI_API_KEY: 'k2', GEMINI_MODEL: 'test-model-b',
    MARKET_DATA_API_KEY: 'k3',
    COOLDOWN_SEC: '0',
    ...env,
  });
}

/** Fake AI provider that echoes the analysed asset/timeframe/timestamp like a well-behaved model. */
export function fakeProvider({ name = 'openrouter', model = 'test/model', direction = 'UP', confidence = 0.8, configured = true, fail = null, raw = null, mutate = null } = {}) {
  const calls = [];
  return {
    name, model, configured, calls,
    async analyze(prompt) {
      calls.push(prompt);
      if (fail) throw fail;
      if (raw !== null) return { text: raw, servedModel: model };
      const m = /<market_data>\n([\s\S]*)\n<\/market_data>/.exec(prompt.user);
      const data = JSON.parse(m[1]);
      let obj = {
        direction, confidence, asset: data.asset, timeframe: data.timeframe,
        rationale: 'EMA alignment and momentum agree.', risk_flags: [],
        input_timestamp: data.input_timestamp, data_quality: data.data_quality,
      };
      if (mutate) obj = mutate(obj);
      return { text: JSON.stringify(obj), servedModel: `${model}-served` };
    },
  };
}

export function validCtx(over = {}) {
  const inputTimestamp = new Date(BASE - TF).toISOString();
  return { asset: 'EUR/USD', timeframe: '1m', inputTimestamp, now: NOW, maxInputAgeMs: 300000, ...over };
}

export function goodSignalObj(over = {}) {
  const ctx = validCtx();
  return { direction: 'UP', confidence: 0.8, asset: ctx.asset, timeframe: ctx.timeframe, rationale: 'ok', risk_flags: [], input_timestamp: ctx.inputTimestamp, data_quality: 'good', ...over };
}
