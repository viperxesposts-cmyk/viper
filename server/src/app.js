import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AppError } from './util/errors.js';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.css': 'text/css; charset=utf-8' };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

export function createApp({ config, scanner, executor, ledger, risk, broker, marketData, providers, audit, publicDir, now = Date.now }) {
  const hits = new Map();
  let globalScans = 0;

  function clientIp(req) {
    if (config.server.trustProxy) {
      const xf = req.headers['x-forwarded-for'];
      if (xf) return String(xf).split(',')[0].trim();
    }
    return req.socket.remoteAddress || 'unknown';
  }

  function rateLimited(ip) {
    const t = now();
    const arr = (hits.get(ip) || []).filter((x) => t - x < 60000);
    arr.push(t);
    hits.set(ip, arr);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || t - v[v.length - 1] > 60000) hits.delete(k);
    return arr.length > config.server.rateLimitPerMin;
  }

  function cors(req, res) {
    const origin = req.headers.origin;
    const allowed = config.server.allowedOrigins;
    if (origin && (allowed.includes('*') || allowed.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', allowed.includes('*') ? '*' : origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Max-Age', '600');
    }
  }

  function send(res, status, body) {
    const data = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...Object.fromEntries(Object.entries(res.getHeaders())) });
    res.end(data);
  }

  function authorized(req) {
    const tok = config.server.accessToken;
    if (!tok) return true;
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    return Boolean(m) && crypto.timingSafeEqual(sha(m[1]), sha(tok));
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 8192) throw new AppError('payload_too_large', 'request body too large', { status: 413 });
      chunks.push(c);
    }
    if (!size) return {};
    try {
      const j = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('x');
      return j;
    } catch {
      throw new AppError('bad_json', 'invalid JSON body');
    }
  }

  function status() {
    return {
      app: config.app.name,
      developerCredit: config.app.developerCredit,
      authRequired: Boolean(config.server.accessToken),
      modes: { manual: true, paper: true, demo: Boolean(broker.available), live: 'disabled' },
      ai: {
        mode: config.ai.mode,
        primary: config.ai.primary,
        backup: config.ai.backup,
        ruleFallback: config.ai.ruleFallback,
        minConfidence: config.ai.minConfidence,
        providers: Object.fromEntries(Object.entries(providers).map(([k, p]) => [k, { configured: p.configured, model: p.model || null }])),
      },
      market: { source: marketData.name, configured: marketData.configured },
      limits: {
        assets: config.risk.allowedAssets,
        timeframes: config.risk.allowedTimeframes,
        expirySec: config.risk.allowedExpirySec,
        maxAmount: config.risk.maxAmount,
        maxTradesPerSession: config.risk.maxTradesPerSession,
        dailyLossCap: config.risk.dailyLossCap,
        cooldownSec: config.risk.cooldownSec,
      },
      stopped: risk.state.stopped,
      sessionTrades: risk.state.sessionTrades,
    };
  }

  function serveStatic(req, res, pathname) {
    const rel = pathname === '/' ? '/index.html' : pathname;
    const file = path.normalize(path.join(publicDir, rel));
    if (!file.startsWith(path.normalize(publicDir + path.sep)) || !MIME[path.extname(file)]) return false;
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', ...Object.fromEntries(Object.entries(res.getHeaders())) });
    fs.createReadStream(file).pipe(res);
    return true;
  }

  async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      cors(req, res);
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

      if (!url.pathname.startsWith('/api/')) {
        if (req.method === 'GET' && serveStatic(req, res, url.pathname)) return;
        return send(res, 404, { error: 'not_found' });
      }

      if (rateLimited(clientIp(req))) return send(res, 429, { error: 'rate_limited' });
      if (url.pathname === '/api/health') return send(res, 200, { ok: true });
      if (!authorized(req)) return send(res, 401, { error: 'unauthorized' });

      if (req.method === 'GET' && url.pathname === '/api/status') return send(res, 200, status());

      if (req.method === 'POST' && url.pathname === '/api/scan') {
        const body = await readBody(req);
        if (globalScans >= 3) throw new AppError('busy', 'too many scans running', { status: 429 });
        globalScans++;
        try { return send(res, 200, await scanner.scan({ asset: body.asset, timeframe: body.timeframe })); } finally { globalScans--; }
      }

      if (req.method === 'POST' && url.pathname === '/api/paper/trade') {
        const b = await readBody(req);
        const out = await executor.paper({ scanId: String(b.scanId || ''), amount: Number(b.amount), expirySec: Number(b.expirySec) });
        return send(res, out.status === 'recorded' ? 200 : 422, out);
      }

      if (req.method === 'GET' && url.pathname === '/api/paper/ledger') {
        await ledger.settleDue(marketData);
        const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50));
        return send(res, 200, { simulated: true, payoutAssumption: config.risk.paperPayoutPct, trades: ledger.recent(limit) });
      }

      if (req.method === 'POST' && url.pathname === '/api/demo/trade') {
        const b = await readBody(req);
        const out = await executor.demo({ scanId: String(b.scanId || ''), amount: Number(b.amount), expirySec: Number(b.expirySec) });
        const code = out.status === 'accepted' ? 200 : out.status === 'unavailable' ? 501 : out.status === 'attempted_no_ack' ? 202 : 422;
        return send(res, code, out);
      }

      if (req.method === 'POST' && url.pathname === '/api/stop') {
        const b = await readBody(req);
        risk.setStopped(b.stopped !== false);
        audit?.log('stop_toggled', { stopped: risk.state.stopped });
        return send(res, 200, { stopped: risk.state.stopped });
      }

      return send(res, 404, { error: 'not_found' });
    } catch (e) {
      if (e instanceof AppError) {
        const details = e.details?.attempts ? { attempts: e.details.attempts } : undefined;
        return send(res, e.status || 400, { error: e.code, message: e.message, ...(details ? { details } : {}) });
      }
      audit?.log('internal_error', { message: String(e?.message || e).slice(0, 200) });
      return send(res, 500, { error: 'internal_error' });
    }
  }

  return { handler, status };
}
