import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TIMEFRAMES } from '../config.js';

/**
 * Paper-trading ledger. Every row is SIMULATED (simulated: true).
 * Entry price = last closed candle close of the scan (approximation, disclosed to the user).
 * Settlement uses the close of the first candle whose end time >= expiry time.
 * Win payout is PAPER_PAYOUT_PCT (an assumption, not a broker quote).
 */
export function createPaperLedger({ dir, payoutPct = 0.8, now = Date.now } = {}) {
  let rows = [];
  const file = dir ? path.join(dir, 'paper-ledger.json') : null;
  if (file) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(file)) rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      rows = [];
    }
  }
  const save = () => {
    if (!file) return;
    try { fs.writeFileSync(file, JSON.stringify(rows.slice(-1000))); } catch { /* best effort */ }
  };
  const dayStart = (t) => Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth(), new Date(t).getUTCDate());

  return {
    rows,
    add(entry) {
      const row = { id: crypto.randomUUID(), simulated: true, status: 'open', ...entry };
      rows.push(row);
      save();
      return row;
    },
    addRejected(entry) {
      const row = { id: crypto.randomUUID(), simulated: true, status: 'rejected', ts: new Date(now()).toISOString(), ...entry };
      rows.push(row);
      save();
      return row;
    },
    recent(limit = 50) { return rows.slice(-limit).reverse(); },
    dailyLoss(t) {
      const start = dayStart(t);
      return rows.filter((r) => r.status === 'settled' && r.pnl < 0 && Date.parse(r.exitTs) >= start).reduce((s, r) => s + -r.pnl, 0);
    },
    openExposure() { return rows.filter((r) => r.status === 'open').reduce((s, r) => s + r.amount, 0); },

    /** Settle open trades whose expiry has passed, using real candles. Unsettleable stale trades become void. */
    async settleDue(marketData, outputSize = 120) {
      const t = now();
      const due = rows.filter((r) => r.status === 'open' && Date.parse(r.expiryTs) <= t);
      const groups = new Map();
      for (const r of due) {
        const k = `${r.asset}|${r.timeframe}`;
        (groups.get(k) || groups.set(k, []).get(k)).push(r);
      }
      for (const [k, list] of groups) {
        const [asset, timeframe] = k.split('|');
        let candles = [];
        try { candles = await marketData.getCandles(asset, timeframe, outputSize); } catch { continue; }
        const tf = TIMEFRAMES[timeframe].sec * 1000;
        for (const r of list) {
          const exitMs = Date.parse(r.expiryTs);
          const c = candles.find((x) => x.t + tf >= exitMs && x.t + tf <= t);
          if (!c) {
            if (t - exitMs > tf * 6) { r.status = 'void'; r.reason = 'no_exit_price_available'; }
            continue;
          }
          r.exitPrice = c.c;
          r.exitTs = new Date(c.t + tf).toISOString();
          const diff = c.c - r.entryPrice;
          r.result = diff === 0 ? 'draw' : (diff > 0) === (r.direction === 'UP') ? 'win' : 'loss';
          r.pnl = r.result === 'win' ? Math.round(r.amount * payoutPct * 100) / 100 : r.result === 'loss' ? -r.amount : 0;
          r.status = 'settled';
        }
      }
      if (due.length) save();
      return due.length;
    },
  };
}
