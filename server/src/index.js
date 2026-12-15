import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, startupProblems } from './config.js';
import { createAudit } from './util/audit.js';
import { createOpenRouter } from './ai/openrouter.js';
import { createGemini } from './ai/gemini.js';
import { createProviderManager } from './ai/providerManager.js';
import { createTwelveData } from './market/twelveData.js';
import { createScanner } from './scanner.js';
import { createPaperLedger } from './execution/paperLedger.js';
import { createRiskManager } from './execution/risk.js';
import { createBroker } from './execution/broker.js';
import { createExecutor } from './execution/executor.js';
import { createApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

/** Compose the real application from a config. Overrides allow tests to inject fakes. */
export function buildApp(config, overrides = {}) {
  const now = overrides.now || Date.now;
  const audit = overrides.audit || createAudit({ dir: path.resolve(root, config.server.dataDir), now });
  const providers = overrides.providers || {
    openrouter: createOpenRouter({ ...config.ai.openrouter, timeoutMs: config.ai.timeoutMs, retries: config.ai.retries }),
    gemini: createGemini({ ...config.ai.gemini, timeoutMs: config.ai.timeoutMs, retries: config.ai.retries }),
  };
  const marketData = overrides.marketData || createTwelveData({ ...config.market });
  const providerManager = createProviderManager({
    providers, primary: config.ai.primary, backup: config.ai.backup, mode: config.ai.mode,
    minConfidence: config.ai.minConfidence, ruleFallback: config.ai.ruleFallback, now, audit,
  });
  const scanner = createScanner({ config, marketData, providerManager, now, audit });
  const ledger = overrides.ledger || createPaperLedger({ dir: path.resolve(root, config.server.dataDir), payoutPct: config.risk.paperPayoutPct, now });
  const risk = createRiskManager({ config, ledger, now });
  const broker = overrides.broker || createBroker(config);
  const executor = createExecutor({ config, scanner, risk, ledger, broker, now, audit });
  const app = createApp({ config, scanner, executor, ledger, risk, broker, marketData, providers, audit, publicDir: path.join(root, 'public'), now });
  return { app, scanner, executor, ledger, risk, broker, audit, providers, marketData };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = loadConfig();
  const problems = startupProblems(config);
  if (problems.length) {
    console.error('Refusing to start:\n - ' + problems.join('\n - '));
    process.exit(1);
  }
  const { app, providers, marketData } = buildApp(config);
  const server = http.createServer(app.handler);
  server.listen(config.server.port, config.server.host, () => {
    console.log(`VIPER X listening on http://${config.server.host}:${config.server.port}`);
    console.log(`AI: primary=${config.ai.primary} backup=${config.ai.backup} mode=${config.ai.mode}`);
    for (const [k, p] of Object.entries(providers)) console.log(`  ${k}: ${p.configured ? 'configured (' + p.model + ')' : 'NOT configured'}`);
    console.log(`Market data: ${marketData.configured ? 'configured' : 'NOT configured (scans will fail)'}`);
    console.log('Execution: manual + paper enabled; demo connector ' + (config.execution.brokerDemoConnector === 'none' ? 'unavailable' : 'requested (unverified, fails closed)'));
    console.log('Live trading: disabled (no code path).');
  });
}
