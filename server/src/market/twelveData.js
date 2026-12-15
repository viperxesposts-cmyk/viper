import { TIMEFRAMES } from '../config.js';
import { AppError } from '../util/errors.js';
import { fetchJson } from '../util/http.js';

/**
 * Twelve Data time_series adapter (documented REST API).
 * - Auth: `Authorization: apikey <key>` header (keeps the key out of URLs/logs).
 * - Returns candles ascending by open time, timestamps parsed as UTC.
 * Quotex-only OTC instruments are NOT available from public market-data vendors;
 * this adapter covers real-market symbols such as EUR/USD.
 * The data source is swappable: anything implementing getCandles() works.
 */
export function createTwelveData({ apiKey, baseUrl, fetchImpl, timeoutMs = 8000, retries = 1 }) {
  return {
    name: 'twelvedata',
    configured: Boolean(apiKey),
    async getCandles(asset, timeframe, outputSize = 120) {
      if (!apiKey) throw new AppError('market_data_unconfigured', 'MARKET_DATA_API_KEY is not set', { status: 503 });
      const tf = TIMEFRAMES[timeframe];
      if (!tf) throw new AppError('bad_timeframe', 'unsupported timeframe');
      const qs = new URLSearchParams({
        symbol: asset,
        interval: tf.td,
        outputsize: String(outputSize),
        timezone: 'UTC',
        order: 'desc',
        format: 'JSON',
      });
      const { json } = await fetchJson(`${baseUrl.replace(/\/$/, '')}/time_series?${qs}`, {
        headers: { Authorization: `apikey ${apiKey}`, Accept: 'application/json' },
        timeoutMs,
        retries,
        fetchImpl,
        errorCode: 'market_data_error',
      });
      if (!json || json.status === 'error' || !Array.isArray(json.values)) {
        throw new AppError('market_data_error', String(json?.message || 'unexpected market data response').slice(0, 200), { status: 502 });
      }
      const candles = json.values.map((r) => ({
        t: Date.parse(String(r.datetime).replace(' ', 'T') + 'Z'),
        o: Number(r.open),
        h: Number(r.high),
        l: Number(r.low),
        c: Number(r.close),
        v: r.volume == null || r.volume === '' ? null : Number(r.volume),
      }));
      candles.sort((a, b) => a.t - b.t);
      return candles;
    },
  };
}
