// Browser end-to-end check of the overlay against the real server (fake AI providers + fake market data).
// Requires Playwright + Chromium to be installed (not a runtime dependency of VIPER X).
//   PLAYWRIGHT_PATH=/path/to/node_modules/playwright node e2e/run.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../server/src/index.js';
import { createAudit } from '../server/src/util/audit.js';
import { createPaperLedger } from '../server/src/execution/paperLedger.js';
import { testConfig, makeCandles, fakeProvider, NOW } from '../server/test/helpers.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(here, 'shots');
fs.mkdirSync(shots, { recursive: true });

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer(env = {}, st = { dir: 'UP', conf: 0.82, down: false }) {
  const config = testConfig(env);
  const now = () => NOW;
  const inner = fakeProvider({ name: 'openrouter', model: 'or/test', mutate: (o) => ({ ...o, direction: st.dir, confidence: st.conf }) });
  const gem = fakeProvider({ name: 'gemini', model: 'gem-test' });
  const openrouter = {
    name: 'openrouter', model: 'or/test', configured: true,
    analyze: async (p) => { if (st.down) throw new Error('down'); return inner.analyze(p); },
  };
  const gemini = { ...gem, analyze: async (p) => { if (st.down) throw new Error('down'); return gem.analyze(p); } };
  const built = buildApp(config, {
    now, audit: createAudit({ now }), ledger: createPaperLedger({ payoutPct: 0.8, now }),
    providers: { openrouter, gemini },
    marketData: { name: 'fake', configured: true, getCandles: async () => makeCandles({ n: 100 }) },
  });
  const counts = { scans: 0 };
  const server = http.createServer((req, res) => { if (req.method === 'POST' && req.url === '/api/scan') counts.scans++; built.app.handler(req, res); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, counts, st, built, close: () => new Promise((r) => server.close(r)) };
}

const seed = (obj) => `if (!localStorage.getItem('viperx:settings')) localStorage.setItem('viperx:settings', ${JSON.stringify(JSON.stringify(obj))});`;

async function newPage(browser, srv, { settings = {}, viewport = { width: 1100, height: 760 }, reducedMotion = 'no-preference' } = {}) {
  const ctx = await browser.newContext({ viewport, reducedMotion, hasTouch: false });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(seed({ lang: 'en', scanSec: 1, holdSec: 2, ...settings }));
  await page.goto(srv.base + '/');
  return { ctx, page, errors };
}
const loadOverlay = async (page) => { await page.click('#try'); await page.waitForSelector('.badge'); };

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  // ---------- 1. load, logo, size, idempotent loader ----------
  console.log('1. load / logo / idempotent loader');
  {
    const srv = await startServer();
    const { ctx, page, errors } = await newPage(browser, srv);
    const code = await page.inputValue('#code');
    ok(code.startsWith('javascript:') && code.includes(srv.base + '/loader.js'), 'bookmarklet is short and points at loader.js');
    ok(code.length < 220, `bookmarklet length ${code.length} < 220`);
    await loadOverlay(page);
    await page.evaluate(() => { const s = document.createElement('script'); s.src = '/loader.js?again'; document.documentElement.appendChild(s); });
    await sleep(500);
    ok((await page.locator('#viperx-root').count()) === 1, 'second loader run does not duplicate the overlay');
    const box = await page.locator('.badge').boundingBox();
    ok(Math.round(box.width) === 56 && Math.round(box.height) === 56, 'badge is 56x56');
    const bg = await page.locator('.badge').evaluate((el) => getComputedStyle(el).backgroundImage);
    ok(/viper-x-logo\.png/.test(bg), 'badge uses the uploaded logo asset');
    const logo = await page.request.get(srv.base + '/viper-x-logo.png');
    ok(logo.status() === 200 && logo.headers()['content-type'] === 'image/png', 'logo asset served as image/png');
    const loaded = await page.evaluate(() => new Promise((res) => { const i = new Image(); i.onload = () => res(i.naturalWidth); i.onerror = () => res(0); i.src = '/viper-x-logo.png'; }));
    ok(loaded > 0, 'logo decodes in the browser');
    await page.screenshot({ path: path.join(shots, '01-badge.png') });
    ok(errors.length === 0, 'no page errors ' + errors.join('|'));
    await ctx.close(); await srv.close();
  }

  // ---------- 2. single tap scan, result, auto close ----------
  console.log('2. single tap -> scan -> result -> auto close');
  {
    const srv = await startServer();
    const { ctx, page } = await newPage(browser, srv);
    await loadOverlay(page);
    await page.locator('.badge').click();
    await page.waitForSelector('.panel');
    await page.waitForSelector('.big.up', { timeout: 8000 });
    const text = await page.locator('.panel').innerText();
    ok(/UP/.test(text), 'shows UP');
    ok(/openrouter/.test(text) && /or\/test-served/.test(text), 'shows provider and served model');
    ok(/not a win probability/.test(text), 'score labelled as assessment, not probability');
    ok(/Manual mode: nothing submitted/.test(text), 'manual mode states nothing was submitted');
    ok(/Developer : VIPER X/.test(text), 'developer credit shown');
    ok(srv.counts.scans === 1, 'exactly one scan request');
    ok((await page.locator('.candle.up').count()) === 1, 'glowing green candle rendered');
    await page.screenshot({ path: path.join(shots, '02-result-up.png') });
    await page.waitForSelector('.panel', { state: 'detached', timeout: 6000 });
    ok(true, 'panel auto-closes after hold time');
    ok(srv.counts.scans === 1, 'no repeat scan after close');

    srv.st.dir = 'DOWN';
    await page.locator('.badge').click();
    await page.waitForSelector('.big.down', { timeout: 8000 });
    ok((await page.locator('.candle.down').count()) === 1, 'red candle for DOWN');
    await page.screenshot({ path: path.join(shots, '03-result-down.png') });
    await page.waitForSelector('.panel', { state: 'detached', timeout: 6000 });

    srv.st.dir = 'NO_TRADE'; srv.st.conf = 0.3;
    await page.locator('.badge').click();
    await page.waitForSelector('.big.none', { timeout: 8000 });
    const t2 = await page.locator('.panel').innerText();
    ok(/NO TRADE/.test(t2) && /no action taken/i.test(t2), 'NO TRADE shown as a valid result with no action');
    await page.screenshot({ path: path.join(shots, '04-result-notrade.png') });
    await ctx.close(); await srv.close();
  }

  // ---------- 3. double tap opens settings, no scan ----------
  console.log('3. double tap -> settings (no scan)');
  {
    const srv = await startServer();
    const { ctx, page } = await newPage(browser, srv);
    await loadOverlay(page);
    await page.locator('.badge').dblclick();
    await page.waitForSelector('.panel select');
    await sleep(700);
    ok(srv.counts.scans === 0, 'double tap did not start a scan');
    ok((await page.locator('.panel').innerText()).includes('Settings') || (await page.locator('.panel select').count()) > 0, 'settings visible');
    await page.screenshot({ path: path.join(shots, '05-settings.png') });
    await ctx.close(); await srv.close();
  }

  // ---------- 4. drag does not fire scan; position persists ----------
  console.log('4. drag');
  {
    const srv = await startServer();
    const { ctx, page } = await newPage(browser, srv);
    await loadOverlay(page);
    const b0 = await page.locator('.badge').boundingBox();
    await page.mouse.move(b0.x + 28, b0.y + 28);
    await page.mouse.down();
    await page.mouse.move(b0.x + 28 - 140, b0.y + 28 + 60, { steps: 8 });
    await page.mouse.up();
    await sleep(700);
    const b1 = await page.locator('.badge').boundingBox();
    ok(Math.abs(b1.x - (b0.x - 140)) < 3 && Math.abs(b1.y - (b0.y + 60)) < 3, 'badge moved with the pointer');
    ok(srv.counts.scans === 0 && (await page.locator('.panel').count()) === 0, 'dragging did not trigger scan or settings');
    const saved = await page.evaluate(() => localStorage.getItem('viperx:pos'));
    ok(!!saved, 'position persisted');
    await ctx.close(); await srv.close();
  }

  // ---------- 5. lock: rapid taps during a scan; cancel with Escape ----------
  console.log('5. scan lock + cancel');
  {
    const srv = await startServer();
    const { ctx, page } = await newPage(browser, srv, { settings: { scanSec: 3 } });
    await loadOverlay(page);
    await page.locator('.badge').click();
    await page.waitForSelector('.bar');
    for (let i = 0; i < 4; i++) { await sleep(450); await page.locator('.badge').click(); }
    await page.waitForSelector('.big', { timeout: 10000 });
    ok(srv.counts.scans === 1, `rapid taps during a running scan produced a single scan (${srv.counts.scans})`);
    await page.waitForSelector('.panel', { state: 'detached', timeout: 6000 });

    const before = srv.counts.scans;
    await page.locator('.badge').click();
    await page.waitForSelector('.bar');
    await page.keyboard.press('Escape');
    ok((await page.locator('.panel').count()) === 0, 'Escape cancels and closes the scan panel');
    await sleep(3800);
    ok((await page.locator('.panel').count()) === 0, 'cancelled scan never pops a late result');
    ok(srv.counts.scans === before + 1, 'cancelled scan was started once, not repeated');
    await ctx.close(); await srv.close();
  }

  // ---------- 6. settings persistence + paper mode ----------
  console.log('6. settings persistence + paper mode');
  {
    const srv = await startServer();
    const { ctx, page } = await newPage(browser, srv);
    await loadOverlay(page);
    await page.locator('.badge').dblclick();
    await page.waitForSelector('.panel select');
    const selects = page.locator('.panel select');
    await selects.nth(1).selectOption('paper'); // mode
    await page.locator('.panel input[type=number]').nth(0).fill('5'); // scan seconds
    await page.locator('.panel .btn', { hasText: 'Save' }).click();
    const s = await page.evaluate(() => JSON.parse(localStorage.getItem('viperx:settings')));
    ok(s.mode === 'paper' && s.scanSec === 5, 'settings saved to storage');
    await page.reload();
    await loadOverlay(page);
    await page.locator('.badge').dblclick();
    await page.waitForSelector('.panel select');
    ok((await page.locator('.panel select').nth(1).inputValue()) === 'paper', 'mode persisted after reload');
    ok((await page.locator('.panel input[type=number]').nth(0).inputValue()) === '5', 'scan duration persisted after reload');
    await page.locator('.panel .x').click();
    await page.evaluate(() => { const o = JSON.parse(localStorage.getItem('viperx:settings')); o.scanSec = 1; localStorage.setItem('viperx:settings', JSON.stringify(o)); });
    await page.reload(); await loadOverlay(page);
    srv.st.dir = 'UP'; srv.st.conf = 0.9;
    await page.locator('.badge').click();
    await page.waitForSelector('.act.ok', { timeout: 10000 });
    ok(/Paper trade recorded \(simulated/.test(await page.locator('.act').innerText()), 'paper trade shows SIMULATED status');
    const led = await (await page.request.get(srv.base + '/api/paper/ledger')).json();
    ok(led.simulated === true && led.trades.length === 1 && led.trades[0].simulated === true, 'ledger has one simulated trade');
    await page.screenshot({ path: path.join(shots, '06-paper.png') });
    await ctx.close(); await srv.close();
  }

  // ---------- 7. failures stay visible ----------
  console.log('7. failure visibility');
  {
    const srv = await startServer({}, { dir: 'UP', conf: 0.8, down: true });
    const { ctx, page } = await newPage(browser, srv);
    await loadOverlay(page);
    await page.locator('.badge').click();
    await page.waitForSelector('.err', { timeout: 8000 });
    const txt = await page.locator('.panel').innerText();
    ok(/unavailable/i.test(txt) && /openrouter/.test(txt) && /gemini/.test(txt), 'scanner failure lists provider attempts');
    await sleep(3500);
    ok((await page.locator('.err').count()) === 1, 'failure stays on screen past the auto-close time');
    await page.screenshot({ path: path.join(shots, '07-error.png') });
    await ctx.close(); await srv.close();
  }

  // ---------- 8. passcode auth through the overlay ----------
  console.log('8. passcode');
  {
    const srv = await startServer({ APP_ACCESS_TOKEN: 'my-passcode-123' });
    const { ctx, page } = await newPage(browser, srv);
    await loadOverlay(page);
    await page.locator('.badge').click();
    await page.waitForSelector('.err', { timeout: 8000 });
    ok(/Passcode/.test(await page.locator('.panel').innerText()), 'missing passcode is explained');
    await page.locator('.panel .x').click();
    await page.evaluate(() => { const o = JSON.parse(localStorage.getItem('viperx:settings')); o.token = 'my-passcode-123'; localStorage.setItem('viperx:settings', JSON.stringify(o)); });
    await page.reload(); await loadOverlay(page);
    await page.locator('.badge').click();
    await page.waitForSelector('.big.up', { timeout: 8000 });
    ok(true, 'scan works once the passcode is set');
    await ctx.close(); await srv.close();
  }

  // ---------- 9. reduced motion, resize/orientation, mobile ----------
  console.log('9. reduced motion / resize / mobile');
  {
    const srv = await startServer();
    const { ctx, page } = await newPage(browser, srv, { reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
    await loadOverlay(page);
    const anim = await page.locator('.badge').evaluate((el) => getComputedStyle(el, '::after').animationName);
    ok(anim === 'none', 'pulse animation disabled under prefers-reduced-motion');
    await page.screenshot({ path: path.join(shots, '08-mobile-badge.png') });
    await page.setViewportSize({ width: 844, height: 390 });
    await sleep(300);
    const b = await page.locator('.badge').boundingBox();
    ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= 844 && b.y + b.height <= 390, 'badge re-clamped inside the viewport after rotation');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.badge').click();
    await page.waitForSelector('.big', { timeout: 8000 });
    const p = await page.locator('.panel').boundingBox();
    ok(p.x >= 0 && p.x + p.width <= 390 + 1, 'result panel fits a 390px wide screen');
    await page.screenshot({ path: path.join(shots, '09-mobile-result.png') });
    await ctx.close(); await srv.close();
  }

  // ---------- 10. Bangla UI default ----------
  console.log('10. Bangla default');
  {
    const srv = await startServer();
    const ctx = await browser.newContext({ viewport: { width: 420, height: 800 } });
    const page = await ctx.newPage();
    await page.addInitScript(seed({ scanSec: 1, holdSec: 3 }));
    await page.goto(srv.base + '/');
    await loadOverlay(page);
    await page.locator('.badge').click();
    await page.waitForSelector('.big', { timeout: 8000 });
    ok(/জেতার সম্ভাবনা নয়/.test(await page.locator('.panel').innerText()), 'Bangla strings render by default');
    await page.screenshot({ path: path.join(shots, '10-bangla.png') });
    await ctx.close(); await srv.close();
  }
} finally {
  await browser.close();
}
console.log(`\nE2E: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
