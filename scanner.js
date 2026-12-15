import crypto from 'node:crypto';
import { TIMEFRAMES } from './config.js';
import { AppError } from './util/errors.js';
import { validateCandles } from './market/validate.js';
import { computeFeatures } from './features/indicators.js';
import { buildPrompt } from './ai/prompt.js';

const ASSET_RE = /^[A-Z0-9]{2,10}(\/[A-Z0-9]{2,10})?$/;

/**
 * Scan pipeline: validate request -> fetch + validate candles -> features -> volatility gate -> AI.
 * Never produces synthetic market data. Bad/stale data yields NO_TRADE with source "data-gate".
 * Signals are remembered (TTL) so a trade action can reference exactly one scan.
 */
export function createScanner({ config, marketData, providerManager, now = Date.now, audit }) {
  const signals = new Map();
  const inflight = new Set();

  function prune() {
    const cutoff = now() - config.risk.signalTtlSec * 1000 * 4;
    for (const [id, s] of signals) if (s.createdAtMs < cutoff) signals.delete(id);
  }

  async function scan({ asset, timeframe }) {
    const a = String(asset || '').trim().toUpperCase();
    if (!ASSET_RE.test(a)) throw new AppError('bad_asset', 'invalid asset');
    if (!config.risk.allowedAssets.includes(a)) throw new AppError('asset_not_allowed', 'asset is not in the allowed list');
    if (!TIMEFRAMES[timeframe] || !config.risk.allowedTimeframes.includes(timeframe)) throw new AppError('timeframe_not_allowed', 'timeframe is not allowed');

    const key = `${a}|${timeframe}`;
    if (inflight.has(key)) throw new AppError('scan_in_progress', 'a scan for this asset/timeframe is already running', { status: 409 });
    inflight.add(key);
    const t0 = now();
    try {
      prune();
      const scanId = crypto.randomUUID();
      const base = { scanId, asset: a, timeframe, createdAt: new Date(t0).toISOString(), mode: 'signal' };

      const raw = await marketData.getCandles(a, timeframe, config.market.outputSize);
      const v = validateCandles(raw, {
        timeframeSec: TIMEFRAMES[timeframe].sec,
        now: t0,
        minCandles: config.market.minCandles,
        maxMissing: config.market.maxMissingCandles,
        staleFactor: config.market.staleFactor,
      });

      let result;
      if (!v.ok) {
        const codes = v.issues.filter((i) => i.fatal).map((i) => i.code);
        result = { ...base, direction: 'NO_TRADE', confidence: 0, source: 'data-gate', provider: null, model: null, rationale: `Market data rejected: ${codes.join(', ')}.`, risk_flags: codes, data_quality: 'poor', dataTimestamp: null };
      } else {
        const inputTimestamp = new Date(v.lastClosedStart).toISOString();
        const features = computeFeatures(v.candles);
        const lastClose = v.candles[v.candles.length - 1].c;
        const volOk = features.atr_pct != null && features.atr_pct >= config.market.minAtrPct && features.atr_pct <= config.market.maxAtrPct;
        if (!volOk) {
          result = { ...base, direction: 'NO_TRADE', confidence: 0, source: 'volatility-gate', provider: null, model: null, rationale: 'Volatility is outside the configured limits.', risk_flags: ['volatility_out_of_range'], data_quality: v.quality, dataTimestamp: inputTimestamp, lastClose };
        } else {
          const ctx = { asset: a, timeframe, inputTimestamp, now: t0, maxInputAgeMs: TIMEFRAMES[timeframe].sec * 1000 * (config.market.staleFactor + 1) + 30000, dataQuality: v.quality };
          const prompt = buildPrompt({ asset: a, timeframe, inputTimestamp, dataQuality: v.quality, candles: v.candles, features });
          const { signal, meta } = await providerManager.analyze({ prompt, ctx, features });
          result = {
            ...base,
            direction: signal.direction,
            raw_direction: signal.raw_direction,
            confidence: signal.confidence,
            confidenceLabel: 'assessment score (not a win probability)',
            source: meta.source,
            provider: meta.provider,
            model: meta.model,
            servedModel: meta.servedModel,
            fellBack: meta.fellBack,
            aiMode: meta.mode,
            rationale: signal.rationale,
            risk_flags: signal.risk_flags,
            data_quality: signal.data_quality,
            dataTimestamp: signal.input_timestamp,
            lastClose,
            issues: v.issues.map((i) => i.code),
          };
        }
      }
      signals.set(scanId, { result, createdAtMs: t0, used: false });
      audit?.log('signal_generated', { scanId, asset: a, timeframe, direction: result.direction, source: result.source, provider: result.provider, model: result.model, confidence: result.confidence, latencyMs: now() - t0 });
      return result;
    } finally {
      inflight.delete(key);
    }
  }

  return {
    scan,
    getSignal: (id) => signals.get(id),
    markUsed: (id) => { const s = signals.get(id); if (s) s.used = true; },
  };
}
