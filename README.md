# VIPER X

AI market scanner with a floating purple neon overlay (bookmarklet). Zero runtime dependencies (Node 22.9+).

**Default safe configuration:** manual signals on, paper (simulated) trading on, live trading disabled (no code path), no auto-repeat, no martingale.

## Quick start

```bash
cp .env.example .env     # fill in keys + model IDs (never commit .env)
npm start                # http://127.0.0.1:8787
npm test                 # 75 unit/integration tests, no network needed
```

1. Open `http://127.0.0.1:8787/` and drag the **VIPER X** button to your bookmarks bar (mobile: copy the code into a new bookmark URL).
2. On a page, run the bookmarklet. **Single tap** the logo = scan, **double tap** = settings, **drag** = move.

**Mobile phones cannot reach `127.0.0.1` on your computer.** To use it on a phone, host the server somewhere you control (any Node 22.9+ host), set `HOST=0.0.0.0` and a long random `APP_ACCESS_TOKEN` (the server refuses to start without it), then enter the same passcode once in the overlay settings. Use HTTPS, because most broker pages block `http://` scripts.

## Required environment (placeholders in `.env.example`)

| Variable | Purpose |
|---|---|
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | primary AI provider (model ID is yours to choose; nothing is hard-coded) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | backup AI provider |
| `MARKET_DATA_API_KEY`, `MARKET_DATA_BASE_URL` | Twelve Data `time_series` (default adapter) |
| `PRIMARY_AI_PROVIDER` / `BACKUP_AI_PROVIDER` / `AI_MODE` | priority; `fallback` (default) or `dual` (both must agree, otherwise NO TRADE) |
| `APP_ACCESS_TOKEN` | personal passcode, required when not bound to loopback |

Keys live only on the server. They are never in the bookmarklet, frontend files, browser storage, logs or API responses.

## How a scan works

1. Fetch timestamped OHLCV candles from the market-data adapter (real data only, nothing synthetic).
2. Validate: symbol, timeframe, UTC alignment, ordering, duplicates, gaps, freshness, OHLC sanity, minimum history. Bad data gives **NO TRADE** (source `data-gate`) and the AI is not called.
3. Compute features server-side: EMA 9/21/50, RSI 14, MACD, ATR, support/resistance, volatility, candle body/wick ratios, candlestick patterns. Volume is flagged unavailable when the feed has none.
4. Volatility gate (`MIN_ATR_PCT` / `MAX_ATR_PCT`), then the AI provider(s) get a compact summary. Model output is untrusted: strict JSON schema, enum/range/timestamp checks, unsupported-claim rejection.
5. Result shows direction (UP / DOWN / NO TRADE), the provider and model actually used, data time, and the **assessment score** (not a win probability). Scores below `MIN_CONFIDENCE` become NO TRADE.

## Honest status of each component

| Component | Status |
|---|---|
| OpenRouter adapter | **Real code**, request shape checked against the official docs and unit-tested with mocked HTTP. **Not run against the live API** (no key in this build session). |
| Gemini adapter | Same as above. |
| Twelve Data adapter | Same as above. Covers real-market symbols (EUR/USD etc.). **Quotex OTC instruments are not available from public data vendors**, so OTC assets are not supported. |
| Feature engine, candle validator, signal validator, risk manager, paper ledger | **Real**, covered by unit tests. |
| Rule-based fallback | Real but **off by default** (`ENABLE_RULE_FALLBACK=false`); labelled "rule-based, not AI". Not validated for profitability. |
| Overlay UI | **Real**; checked in Chromium (desktop + 390px mobile viewport): tap, double tap, drag, rapid taps, cancel, settings persistence, paper mode, failures, reduced motion, rotation, Bangla/English. **Not tested** on real iOS Safari / Android Chrome, or on a real broker page (many sites block external scripts via CSP; if so the bookmarklet cannot load there). |
| Paper trading | **Real but simulated.** Entry price = last closed candle close at scan time; payout is an assumption (`PAPER_PAYOUT_PCT`, default 0.8); settlement uses real candles after expiry. |
| **Broker demo connector** | **Unavailable.** No officially documented public Quotex trading API was verified, so the shipped connector is a fail-closed stub (`BROKER_DEMO_CONNECTOR=none`). The interface (`server/src/execution/broker.js`) enforces: verified Demo account via authoritative integration data, one action per tap, re-validation after async waits, and "accepted" only on broker acknowledgment. Do not implement it with undocumented endpoints, DOM clicking or cookie extraction. |
| Live trading | **Disabled, no code path.** |
| Accuracy | **No accuracy figure is claimed.** 72-80% is your evaluation target only. Measure it with out-of-sample / walk-forward paper testing (sample size, confidence interval, payout, latency, drawdown) before any real-money use. |

## Safety limits (all configurable)

`MAX_AMOUNT`, `DAILY_LOSS_CAP` (realized loss + open exposure), `MAX_TRADES_PER_SESSION`, `COOLDOWN_SEC`, allowed assets/timeframes/expiries, minimum confidence, signal TTL, duplicate-tap protection, and an **Emergency STOP** (settings) that blocks every action until cleared.

## Not included (by your choice)

No licensing, no admin panel, no Telegram. Access control is a single personal passcode plus rate limiting. Browser code is readable by anyone who runs it; obfuscation is not security.

## Files

`public/` loader, overlay, landing page, logo, privacy page. `server/src/` config, scanner, `ai/` (OpenRouter, Gemini, manager, prompt, signal schema), `market/`, `features/`, `execution/` (risk, ledger, broker interface, executor). `server/test/` unit and integration tests. `e2e/run.mjs` optional Playwright browser check (not a runtime dependency). Audit log: `data/audit.log` (secrets redacted); paper ledger: `data/paper-ledger.json`.
