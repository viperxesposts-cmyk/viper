import { AppError } from './util/errors.js';

export const TIMEFRAMES = {
  '1m': { sec: 60, td: '1min' },
  '5m': { sec: 300, td: '5min' },
  '15m': { sec: 900, td: '15min' },
};

const PROVIDERS = ['openrouter', 'gemini'];

const num = (v, d, { min = -Infinity, max = Infinity } = {}) => {
  if (v === undefined || v === '') return d;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new AppError('bad_config', `Invalid number in environment: ${v}`);
  return Math.min(max, Math.max(min, n));
};
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));
const list = (v, d) => (v === undefined || v === '' ? d : String(v).split(',').map((s) => s.trim()).filter(Boolean));

export function loadConfig(env = process.env) {
  const primary = (env.PRIMARY_AI_PROVIDER || 'openrouter').toLowerCase();
  const backup = (env.BACKUP_AI_PROVIDER || 'gemini').toLowerCase();
  if (!PROVIDERS.includes(primary) || !PROVIDERS.includes(backup)) {
    throw new AppError('bad_config', `AI providers must be one of: ${PROVIDERS.join(', ')}`);
  }
  if (primary === backup) throw new AppError('bad_config', 'PRIMARY_AI_PROVIDER and BACKUP_AI_PROVIDER must differ');

  const mode = (env.AI_MODE || 'fallback').toLowerCase();
  if (!['fallback', 'dual'].includes(mode)) throw new AppError('bad_config', 'AI_MODE must be fallback or dual');

  const allowedTimeframes = list(env.ALLOWED_TIMEFRAMES, ['1m', '5m']);
  for (const t of allowedTimeframes) if (!TIMEFRAMES[t]) throw new AppError('bad_config', `Unsupported timeframe ${t}`);

  const host = env.HOST || '127.0.0.1';
  const isLoopback = ['127.0.0.1', 'localhost', '::1'].includes(host);
  const accessToken = env.APP_ACCESS_TOKEN || '';

  return {
    app: { name: 'VIPER X', developerCredit: env.DEVELOPER_CREDIT || 'VIPER X' },
    server: {
      port: num(env.PORT, 8787, { min: 0, max: 65535 }),
      host,
      isLoopback,
      accessToken,
      allowUnauthenticated: bool(env.ALLOW_UNAUTHENTICATED, false),
      allowedOrigins: list(env.ALLOWED_ORIGINS, ['*']),
      rateLimitPerMin: num(env.RATE_LIMIT_PER_MIN, 30, { min: 1, max: 600 }),
      trustProxy: bool(env.TRUST_PROXY, false),
      dataDir: env.DATA_DIR || './data',
    },
    ai: {
      primary,
      backup,
      mode,
      timeoutMs: num(env.AI_TIMEOUT_MS, 12000, { min: 1000, max: 60000 }),
      retries: num(env.AI_RETRIES, 1, { min: 0, max: 3 }),
      minConfidence: num(env.MIN_CONFIDENCE, 0.6, { min: 0, max: 1 }),
      ruleFallback: bool(env.ENABLE_RULE_FALLBACK, false),
      openrouter: {
        apiKey: env.OPENROUTER_API_KEY || '',
        model: env.OPENROUTER_MODEL || '',
        baseUrl: env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
      },
      gemini: {
        apiKey: env.GEMINI_API_KEY || '',
        model: env.GEMINI_MODEL || '',
        baseUrl: env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta',
      },
    },
    market: {
      apiKey: env.MARKET_DATA_API_KEY || '',
      baseUrl: env.MARKET_DATA_BASE_URL || 'https://api.twelvedata.com',
      timeoutMs: num(env.MARKET_DATA_TIMEOUT_MS, 8000, { min: 1000, max: 30000 }),
      outputSize: num(env.MARKET_DATA_OUTPUT_SIZE, 120, { min: 60, max: 500 }),
      minCandles: num(env.MIN_CANDLES, 60, { min: 50, max: 500 }),
      maxMissingCandles: num(env.MAX_MISSING_CANDLES, 2, { min: 0, max: 20 }),
      staleFactor: num(env.STALE_FACTOR, 1.5, { min: 1, max: 5 }),
      minAtrPct: num(env.MIN_ATR_PCT, 0.00005, { min: 0 }),
      maxAtrPct: num(env.MAX_ATR_PCT, 0.01, { min: 0 }),
    },
    risk: {
      allowedAssets: list(env.ALLOWED_ASSETS, ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD']).map((s) => s.toUpperCase()),
      allowedTimeframes,
      allowedExpirySec: list(env.ALLOWED_EXPIRY_SEC, ['60', '300']).map(Number),
      maxAmount: num(env.MAX_AMOUNT, 5, { min: 0 }),
      dailyLossCap: num(env.DAILY_LOSS_CAP, 20, { min: 0 }),
      maxTradesPerSession: num(env.MAX_TRADES_PER_SESSION, 10, { min: 0 }),
      cooldownSec: num(env.COOLDOWN_SEC, 60, { min: 0 }),
      minConfidence: num(env.MIN_CONFIDENCE, 0.6, { min: 0, max: 1 }),
      signalTtlSec: num(env.SIGNAL_TTL_SEC, 45, { min: 5, max: 600 }),
      paperPayoutPct: num(env.PAPER_PAYOUT_PCT, 0.8, { min: 0.1, max: 2 }),
    },
    execution: {
      // Live trading has no code path. This flag is informational and always "disabled".
      live: 'disabled',
      brokerDemoConnector: (env.BROKER_DEMO_CONNECTOR || 'none').toLowerCase(),
      submitTimeoutMs: num(env.BROKER_SUBMIT_TIMEOUT_MS, 8000, { min: 1000, max: 30000 }),
    },
  };
}

/** Fail-closed startup checks. Returns a list of fatal problems. */
export function startupProblems(config) {
  const problems = [];
  const s = config.server;
  if (!s.isLoopback && !s.accessToken && !s.allowUnauthenticated) {
    problems.push('HOST is not loopback but APP_ACCESS_TOKEN is empty. Set APP_ACCESS_TOKEN (or ALLOW_UNAUTHENTICATED=true to accept the risk).');
  }
  return problems;
}
