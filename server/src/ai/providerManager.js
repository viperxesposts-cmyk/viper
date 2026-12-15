import { AppError } from '../util/errors.js';
import { parseModelOutput, validateSignal } from './signal.js';
import { ruleBasedSignal } from '../features/rules.js';

/**
 * Provider manager. Modes:
 *  - fallback (default): primary, then backup if the primary fails/unconfigured/returns invalid output.
 *  - dual: both analyse the same input; disagreement => NO_TRADE; one failing => NO_TRADE.
 * The provider/model actually used is always returned in `meta` (never switched silently).
 */
export function createProviderManager({ providers, primary, backup, mode = 'fallback', minConfidence = 0.6, ruleFallback = false, now = Date.now, audit }) {
  async function attempt(p, input) {
    const started = now();
    try {
      if (!p?.configured) throw new AppError('provider_unconfigured', `${p?.name} not configured`);
      const { text, servedModel } = await p.analyze(input.prompt);
      const signal = validateSignal(parseModelOutput(text), input.ctx);
      return { ok: true, provider: p.name, model: p.model, servedModel, signal, latencyMs: now() - started };
    } catch (e) {
      return { ok: false, provider: p?.name, model: p?.model, error: e.code || 'provider_failed', latencyMs: now() - started };
    }
  }
  const brief = (a) => ({ provider: a.provider, model: a.model, ok: a.ok, ...(a.ok ? {} : { error: a.error }), latencyMs: a.latencyMs });

  function applyThreshold(signal) {
    if (signal.direction !== 'NO_TRADE' && signal.confidence < minConfidence) {
      return { ...signal, raw_direction: signal.direction, direction: 'NO_TRADE', risk_flags: [...signal.risk_flags, 'below_confidence_threshold'] };
    }
    return signal;
  }

  function finish(signal, meta) {
    const out = { signal: applyThreshold(signal), meta };
    audit?.log('provider_result', { provider: meta.provider, model: meta.model, source: meta.source, mode: meta.mode, attempts: meta.attempts, direction: out.signal.direction });
    return out;
  }

  async function analyze(input) {
    const p1 = providers[primary];
    const p2 = providers[backup];

    if (mode === 'dual') {
      const [a, b] = await Promise.all([attempt(p1, input), attempt(p2, input)]);
      const attempts = [brief(a), brief(b)];
      if (!a.ok && !b.ok) return fail(attempts, input);
      const base = a.ok ? a : b;
      if (!a.ok || !b.ok) {
        const s = { ...base.signal, direction: 'NO_TRADE', risk_flags: [...base.signal.risk_flags, 'provider_unavailable'], rationale: 'Dual mode: one provider unavailable, so no consensus.' };
        return finish(s, { source: 'ai-dual', provider: `${primary}+${backup}`, model: `${a.model}|${b.model}`, mode, attempts });
      }
      const agree = a.signal.direction === b.signal.direction;
      const s = agree
        ? { ...a.signal, confidence: Math.min(a.signal.confidence, b.signal.confidence) }
        : { ...a.signal, direction: 'NO_TRADE', confidence: Math.min(a.signal.confidence, b.signal.confidence), risk_flags: [...a.signal.risk_flags, 'provider_disagreement'], rationale: `Providers disagree (${a.provider}: ${a.signal.direction}, ${b.provider}: ${b.signal.direction}).` };
      return finish(s, { source: 'ai-dual', provider: `${primary}+${backup}`, model: `${a.model}|${b.model}`, servedModel: `${a.servedModel}|${b.servedModel}`, mode, attempts });
    }

    const first = await attempt(p1, input);
    if (first.ok) return finish(first.signal, { source: 'ai', provider: first.provider, model: first.model, servedModel: first.servedModel, mode, fellBack: false, attempts: [brief(first)] });
    const second = await attempt(p2, input);
    const attempts = [brief(first), brief(second)];
    if (second.ok) return finish(second.signal, { source: 'ai', provider: second.provider, model: second.model, servedModel: second.servedModel, mode, fellBack: true, attempts });
    return fail(attempts, input);
  }

  function fail(attempts, input) {
    if (ruleFallback && input.features) {
      const r = ruleBasedSignal(input.features);
      const signal = { ...r, asset: input.ctx.asset, timeframe: input.ctx.timeframe, input_timestamp: input.ctx.inputTimestamp, data_quality: input.ctx.dataQuality || 'good' };
      return finish(signal, { source: 'rule-based', provider: 'rule-based', model: 'deterministic-v1', mode, fellBack: true, attempts });
    }
    audit?.log('provider_all_failed', { attempts });
    throw new AppError('scanner_unavailable', 'All AI providers failed', { status: 503, details: { attempts } });
  }

  return { analyze };
}
