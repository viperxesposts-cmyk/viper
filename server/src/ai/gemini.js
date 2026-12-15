import { AppError } from '../util/errors.js';
import { fetchJson } from '../util/http.js';

/**
 * Google Gemini adapter: POST {baseUrl}/models/{model}:generateContent with the
 * `x-goog-api-key` header (key never placed in the URL). JSON output via responseMimeType.
 */
export function createGemini({ apiKey, model, baseUrl, fetchImpl, timeoutMs = 12000, retries = 1 }) {
  return {
    name: 'gemini',
    model,
    configured: Boolean(apiKey && model),
    async analyze({ system, user }) {
      if (!apiKey || !model) throw new AppError('provider_unconfigured', 'Gemini key/model not configured', { status: 503 });
      const { json } = await fetchJson(`${baseUrl.replace(/\/$/, '')}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 1024, responseMimeType: 'application/json' },
        },
        timeoutMs,
        retries,
        fetchImpl,
        errorCode: 'provider_error',
      });
      if (json?.promptFeedback?.blockReason) throw new AppError('provider_blocked', `Gemini blocked the prompt: ${json.promptFeedback.blockReason}`, { status: 502 });
      const parts = json?.candidates?.[0]?.content?.parts;
      const text = Array.isArray(parts) ? parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('') : '';
      if (!text) throw new AppError('provider_empty', 'Gemini returned no content', { status: 502 });
      return { text, servedModel: typeof json.modelVersion === 'string' ? json.modelVersion : model };
    },
  };
}
