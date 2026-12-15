import fs from 'node:fs';
import path from 'node:path';

const SECRET_KEY = /key|token|secret|authorization|password|cookie/i;
const MAX_BYTES = 5 * 1024 * 1024;

export function redact(value, depth = 0) {
  if (depth > 5 || value == null) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1);
    return out;
  }
  return value;
}

/**
 * Append-only JSONL audit log. Never logs secrets (keys are redacted by name).
 * Pass dir=null for an in-memory log (tests). Rotates once at 5 MB (keeps one backup).
 */
export function createAudit({ dir, now = Date.now } = {}) {
  const memory = [];
  let file = null;
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'audit.log');
  }
  return {
    memory,
    log(event, fields = {}) {
      const rec = { ts: new Date(now()).toISOString(), event, ...redact(fields) };
      memory.push(rec);
      if (memory.length > 500) memory.shift();
      if (file) {
        try {
          if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, file + '.1');
          fs.appendFileSync(file, JSON.stringify(rec) + '\n');
        } catch {
          /* logging is best-effort */
        }
      }
      return rec;
    },
  };
}
