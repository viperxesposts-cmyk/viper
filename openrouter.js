import { AppError } from '../util/errors.js';
import { fetchJson } from '../util/http.js';

/**
 * OpenRouter adapter: POST {baseUrl}/chat/completions with `Authorization: Bearer <key>`,
 * OpenAI-compatible body, response_format json_object. Model ID comes from config (never hard-coded).
 * Returns the served model reported by OpenRouter so the UI can display the model actually used.
 */
export function createOpenRouter({ apiKey, model, baseUrl, fetchImpl, timeoutMs = 12000, retries = 1 }) {
  return {
    name: 'openrouter',
    model,
    configured: Boolean(apiKey && model),
    async analyze({ system, user }) {
      if (!apiKey || !model) throw new AppError('provider_unconfigured', 'OpenRouter key/model not configured', { status: 503 });
      const { json } = await fetchJson(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'X-OpenRouter-Title': 'VIPER X',
        },
        body: {
          model,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          temperature: 0.2,
          max_tokens: 500,
          response_format: { type: 'json_object' },
        },
        timeoutMs,
        retries,
        fetchImpl,
        errorCode: 'provider_error',
      });
      const text = json?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text) throw new AppError('provider_empty', 'OpenRouter returned no content', { status: 502 });
      return { text, servedModel: typeof json.model === 'string' ? json.model : model };
    },
  };
}
