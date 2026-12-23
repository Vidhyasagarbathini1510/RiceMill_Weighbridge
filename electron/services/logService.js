'use strict';
/**
 * logService.js — Error Logs and Audit Logs.
 * ----------------------------------------------------------------------------
 * - Stored in the local database (ricemill_weighbridge.db), in the tables audit_logs and
 *   error_logs. Database triggers refuse any UPDATE or DELETE on them.
 * - Writes are queued in memory and stored in small batches (and when the app quits), so
 *   logging never slows a screen. Entries logged before the database is open wait in the queue.
 * - Every entry carries the hash of the previous entry (a hash chain), so any
 *   edit or deletion is detectable ("Verify integrity" in the UI).
 * - There is NO update or delete API. Only an admin session may read the logs.
 * - Passwords, tokens, hashes and image data are never stored (see sanitize()).
 *
 * The rest of the app is not changed: IPC calls are observed by wrapping
 * ipcMain.handle, and existing console.error output is captured by a hook.
 * ----------------------------------------------------------------------------
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const util = require('util');

const origConsole = {
  error: console.error.bind(console),
  warn: console.warn.bind(console)
};

let db = null;
let ready = false;
const session = { username: null, role: null };

const streams = {
  error: { chain: null, queue: [] },
  audit: { chain: null, queue: [] }
};

// The fields that make up an entry, in the order they are hashed
const FIELDS = {
  audit: ['id', 'ts', 'user', 'role', 'action', 'module', 'recordId', 'summary', 'before', 'after', 'status'],
  error: ['id', 'ts', 'level', 'module', 'source', 'message', 'stack', 'context', 'repeated', 'user']
};

// ---------------------------------------------------------------------------
// Sanitising: nothing sensitive may reach a log
// ---------------------------------------------------------------------------
const SECRET_KEY = /pass(word|wd)?|pwd|token|secret|credential|api[_-]?key|authorization|cookie|hash|otp|owner/i;
const BULKY_KEY = /^(images?|image_.*|.*_base64.*|.*base64$|cam\d|scan_?doc.*|html|htmlcontent)$/i;

function scrubString(s) {
  let out = String(s);
  out = out.replace(/(:\/\/[^\/\s:@]+):([^@\s\/]+)@/g, '$1:[REDACTED]@');
  out = out.replace(/(pass(?:word|wd)?|pwd|token|secret|api[_-]?key)(["']?\s*[:=]\s*["']?)([^"'\s,&}]+)/gi, '$1$2[REDACTED]');
  if (/^data:[a-z]+\/[a-z0-9.+-]+;base64,/i.test(out)) return `[omitted ${out.length} chars]`;
  if (out.length > 1500) out = out.slice(0, 1500) + `… [+${out.length - 1500} chars]`;
  return out;
}

function sanitize(value, depth = 0, key = '') {
  if (value === null || value === undefined) return value;
  if (key && SECRET_KEY.test(key)) return '[REDACTED]';
  if (key && BULKY_KEY.test(key)) return '[omitted]';
  if (typeof value === 'string') return scrubString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return String(value);
  if (value instanceof Error) return { name: value.name, message: scrubString(value.message) };
  if (Buffer.isBuffer(value)) return `[buffer ${value.length} bytes]`;
  if (depth >= 4) return '[nested]';
  if (Array.isArray(value)) return value.slice(0, 30).map(v => sanitize(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    let n = 0;
    for (const k of Object.keys(value)) {
      if (n++ >= 60) { out['…'] = 'truncated'; break; }
      out[k] = sanitize(value[k], depth + 1, k);
    }
    return out;
  }
  return String(value);
}

function pick(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  const out = {};
  keys.forEach(k => { if (obj[k] !== undefined) out[k] = obj[k]; });
  return sanitize(out);
}

// ---------------------------------------------------------------------------
// Storage (tables audit_logs / error_logs in the local database)
// ---------------------------------------------------------------------------
const json = (v) => (v === undefined || v === null ? null : JSON.stringify(v));
const unjson = (s) => { if (s === null || s === undefined || s === '') return undefined; try { return JSON.parse(s); } catch (_) { return s; } };

// What is hashed: the fields of the entry in a fixed order, with the previous hash in front
function canon(type, e) {
  return JSON.stringify(FIELDS[type].map(f => (e[f] === undefined ? null : e[f])));
}
function hashOf(prev, type, e) {
  return crypto.createHash('sha256').update(prev + canon(type, e)).digest('hex');
}

function toRow(type, e) {
  return type === 'audit'
    ? [e.id, e.ts, e.user || null, e.role || null, e.action || null, e.module || null, e.recordId === undefined ? null : e.recordId,
       e.summary || null, json(e.before), json(e.after), e.status || 'success', e.prev, e.hash]
    : [e.id, e.ts, e.level || null, e.module || null, e.source || null, e.message || null, e.stack || null,
       json(e.context), e.repeated === undefined ? null : e.repeated, e.user || null, e.prev, e.hash];
}

function fromRow(type, r) {
  return type === 'audit'
    ? { id: r.id, ts: r.ts, user: r.user || undefined, role: r.role || undefined, action: r.action || undefined, module: r.module || undefined,
        recordId: r.record_id === null ? undefined : r.record_id, summary: r.summary || undefined,
        before: unjson(r.before_json), after: unjson(r.after_json), status: r.status || undefined, prev: r.prev_hash || '', hash: r.hash || '' }
    : { id: r.id, ts: r.ts, level: r.level || undefined, module: r.module || undefined, source: r.source || undefined, message: r.message || undefined,
        stack: r.stack || undefined, context: unjson(r.context_json), repeated: r.repeated === null ? undefined : r.repeated,
        user: r.user || undefined, prev: r.prev_hash || '', hash: r.hash || '' };
}

function enqueue(type, entry) {
  if (!ready) return;
  const q = streams[type].queue;
  q.push(entry);
  if (q.length > 5000) q.splice(0, q.length - 5000); // the database never opened: do not grow forever
  scheduleFlush();
}

let flushTimer = null;
function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = null; flushNow(false); }, 1500);
  if (flushTimer.unref) flushTimer.unref();
}

// Chains the queued entries onto the last stored hash and stores them. Entries stay queued
// until the database is open, and if a write fails they are retried on the next flush.
function flushNow(persist) {
  if (!ready || !db || !db.isLogDbReady()) return;
  for (const type of ['error', 'audit']) {
    const s = streams[type];
    if (!s.queue.length) continue;
    if (s.chain === null) s.chain = db.getLastLogHash(type) || '';
    let chain = s.chain;
    const batch = s.queue.map(e => { const c = { ...e, prev: chain }; c.hash = hashOf(chain, type, c); chain = c.hash; return c; });
    if (db.appendLogRows(type, batch.map(e => toRow(type, e)))) {
      s.chain = chain;
      s.queue.splice(0, batch.length);
    }
  }
  if (persist) { try { db.saveToDiskSync(); } catch (_) {} }
}

// ---------------------------------------------------------------------------
// Public logging API (never throws)
// ---------------------------------------------------------------------------
const seenErrors = new Map(); // key -> { at, suppressed }
const DEDUPE_MS = 60 * 1000;

function logError({ module = 'Application', message = '', error = null, context = null, level = 'error', source = 'main' } = {}) {
  try {
    if (!ready) return;
    const msg = scrubString(message || (error && error.message) || 'Unknown error');
    const key = `${module}|${msg.slice(0, 200)}`;
    const now = Date.now();
    const seen = seenErrors.get(key);
    let repeated = 0;
    if (seen && now - seen.at < DEDUPE_MS) { seen.suppressed++; return; }
    if (seen) repeated = seen.suppressed;
    seenErrors.set(key, { at: now, suppressed: 0 });
    if (seenErrors.size > 500) seenErrors.clear();

    enqueue('error', {
      id: crypto.randomUUID(),
      ts: new Date().toISOString(),
      level,
      module,
      source,
      message: msg,
      stack: error && error.stack ? scrubString(String(error.stack).slice(0, 4000)) : undefined,
      context: context ? sanitize(context) : undefined,
      repeated: repeated || undefined,
      user: session.username || 'system'
    });
  } catch (_) { /* logging must never break the app */ }
}

function logAudit({ action, module = 'Application', recordId = null, summary = '', before, after, status = 'success', user } = {}) {
  try {
    if (!ready) return;
    enqueue('audit', {
      id: crypto.randomUUID(),
      ts: new Date().toISOString(),
      user: user || session.username || 'system',
      role: session.role || undefined,
      action,
      module,
      recordId: recordId === null || recordId === undefined ? undefined : String(recordId),
      summary: scrubString(summary),
      before: before === undefined ? undefined : sanitize(before),
      after: after === undefined ? undefined : sanitize(after),
      status
    });
  } catch (_) { /* logging must never break the app */ }
}

// ---------------------------------------------------------------------------
// Audit rules: which IPC calls are important actions, and how to describe them
// ---------------------------------------------------------------------------
function makeAuditSpecs(db) {
  const safe = (fn) => { try { return fn(); } catch (_) { return undefined; } };
  const failed = (res) => res && typeof res === 'object' && res.success === false;
  const msgOf = (res) => (res && res.message) || '';
  const dcOf = (args, res) => (args && args.data && args.data.dc_num) || (res && res.dc_num) || (args && args.dc_num) || undefined;

  const weighment = (module, label, partyKey, stage) => ({
    build: (args, res) => {
      const d = (args && args.data) || {};
      const r = res && typeof res === 'object' ? res : {};
      return {
        action: stage === '2nd' ? 'COMPLETE_2ND' : 'CREATE',
        module,
        recordId: dcOf(args, r),
        summary: `${label} ${stage === '2nd' ? '2nd weighment completed' : '1st weighment saved'}`,
        after: pick({ ...d, ...r }, ['dc_num', 'vehicle_no', partyKey, 'material', 'bags', 'gross', 'tare', 'net', 'status']),
        status: failed(res) ? 'failed' : 'success'
      };
    }
  });

  const reportCols = {
    purchase: ['vehicle_no', 'center', 'supplier', 'material', 'godown', 'hamali_name', 'remarks', 'remarks_2', 'bags', 'gross', 'tare', 'other_deduction', 'moisture', 'yield', 'hamali', 'unloading', 'net'],
    sales: ['vehicle_no', 'center', 'party', 'material', 'remarks', 'remarks_2', 'bags', 'bags_wt', 'hamali', 'gross', 'tare', 'other_deduction', 'net'],
    others: ['vehicle_no', 'party', 'material', 'remarks', 'remarks_2', 'bags', 'charges', 'gross', 'tare', 'other_deduction', 'net']
  };

  const diff = (beforeObj, afterObj) => {
    const b = {}, a = {};
    Object.keys(afterObj || {}).forEach(k => {
      if (String(beforeObj ? beforeObj[k] : undefined) !== String(afterObj[k])) {
        b[k] = beforeObj ? beforeObj[k] : undefined;
        a[k] = afterObj[k];
      }
    });
    return { before: b, after: a };
  };

  return {
    'db:login': {
      build: (args, res) => {
        const ok = res && res.success && res.user;
        return {
          action: ok ? 'LOGIN' : 'LOGIN_FAILED',
          module: 'Authentication',
          user: (ok && res.user.username) || (args && args.username) || 'unknown',
          recordId: ok ? res.user.username : undefined,
          summary: ok ? `Logged in (${res.user.role})` : `Login failed: ${msgOf(res) || 'invalid credentials'}`,
          status: ok ? 'success' : 'failed'
        };
      },
      after: (args, res) => {
        if (res && res.success && res.user) { session.username = res.user.username; session.role = res.user.role; }
        else { session.username = null; session.role = null; }
      },
      auditBefore: false
    },
    'auth:logout': {
      build: () => ({ action: 'LOGOUT', module: 'Authentication', summary: 'Logged out' }),
      afterRun: () => { session.username = null; session.role = null; },
      noUserFallback: true
    },

    'rice:purchase:save-1st': weighment('Purchase', 'Purchase', 'supplier', '1st'),
    'rice:purchase:complete-2nd': weighment('Purchase', 'Purchase', 'supplier', '2nd'),
    'rice:sales:save-1st': weighment('Sales', 'Sales', 'party', '1st'),
    'rice:sales:complete-2nd': weighment('Sales', 'Sales', 'party', '2nd'),
    'rice:production:save-1st': weighment('Production', 'Production', 'material', '1st'),
    'rice:production:complete-2nd': weighment('Production', 'Production', 'material', '2nd'),
    'rice:others:save': {
      build: (args, res) => {
        const d = (args && args.data) || {};
        const r = res && typeof res === 'object' ? res : {};
        return {
          action: 'CREATE', module: 'Others', recordId: dcOf(args, r), summary: 'Other weighment saved',
          after: pick({ ...d, ...r }, ['dc_num', 'vehicle_no', 'party', 'material', 'bags', 'weight', 'gross', 'tare', 'net']),
          status: failed(res) ? 'failed' : 'success'
        };
      }
    },

    'rice:report:update': {
      before: (payload) => {
        const { type, id } = payload || {};
        return db.getReportRecordRaw ? db.getReportRecordRaw(type, Number(id)) : undefined;
      },
      build: (args, res, before) => {
        const { type, id, data } = args || {};
        const cols = reportCols[type] || [];
        const after = pick(res && res.record ? res.record : (res && res.data) || data || {}, cols) || {};
        const d = diff(before ? pick(before, cols) : {}, data ? pick(data, cols) : after);
        return {
          action: 'UPDATE', module: `Report (${type})`, recordId: `${type}#${id}${before && before.dc_num ? ' / ' + before.dc_num : ''}`,
          summary: failed(res) ? `Report edit refused: ${msgOf(res)}` : 'Report record edited',
          before: d.before, after: d.after, status: failed(res) ? 'failed' : 'success'
        };
      }
    },

    'db:saveUser': {
      before: (u) => u && u.id ? safe(() => db.getUsers().find(x => Number(x.id) === Number(u.id))) : undefined,
      build: (u, res, before) => ({
        action: u && u.id ? 'UPDATE' : 'CREATE', module: 'Users', recordId: (u && (u.username || u.id)) || undefined,
        summary: (u && u.id ? 'Login updated' : 'Login created') + (u && u.password ? ' (password set)' : ''),
        before: before ? pick(before, ['username', 'full_name', 'role']) : undefined,
        after: pick(u || {}, ['username', 'full_name', 'role']),
        status: failed(res) ? 'failed' : 'success'
      })
    },
    'db:deleteUser': {
      before: (id) => safe(() => db.getUsers().find(x => Number(x.id) === Number(id))),
      build: (id, res, before) => ({
        action: 'DELETE', module: 'Users', recordId: (before && before.username) || id, summary: 'Login deleted',
        before: before ? pick(before, ['username', 'full_name', 'role']) : undefined, status: failed(res) ? 'failed' : 'success'
      })
    },

    'db:addCamera': { build: (c, res) => ({ action: 'CREATE', module: 'Cameras', recordId: (c && (c.name || c.ip_address)), summary: 'Camera added', after: pick(c || {}, ['name', 'ip_address', 'rtsp_port', 'stream_path', 'location', 'username']), status: failed(res) ? 'failed' : 'success' }) },
    'db:updateCamera': {
      before: (c) => c && c.id ? safe(() => db.getAllCameras().find(x => Number(x.id) === Number(c.id))) : undefined,
      build: (c, res, before) => {
        const cols = ['name', 'ip_address', 'rtsp_port', 'stream_path', 'location', 'username', 'enabled'];
        const d = diff(before ? pick(before, cols) : {}, pick(c || {}, cols) || {});
        return { action: 'UPDATE', module: 'Cameras', recordId: (c && (c.name || c.id)), summary: 'Camera updated', before: d.before, after: d.after, status: failed(res) ? 'failed' : 'success' };
      }
    },
    'db:deleteCamera': {
      before: (p) => { const id = p && typeof p === 'object' ? p.id : p; return safe(() => db.getAllCameras().find(x => Number(x.id) === Number(id))); },
      build: (p, res, before) => ({ action: 'DELETE', module: 'Cameras', recordId: (before && before.name) || (p && p.id) || p, summary: 'Camera deleted', before: before ? pick(before, ['name', 'ip_address', 'location']) : undefined, status: failed(res) ? 'failed' : 'success' })
    },

    'db:saveSetting': {
      before: (p) => p && p.key ? { [p.key]: safe(() => db.getSettings()[p.key]) } : undefined,
      build: (p, res, before) => ({
        action: 'CONFIG_CHANGE', module: 'Settings', recordId: p && p.key, summary: `Setting "${p && p.key}" changed`,
        before, after: p && p.key ? { [p.key]: p.value } : undefined, status: failed(res) ? 'failed' : 'success'
      })
    },
    'rice:settings:save': {
      before: (p) => p && p.key ? { [p.key]: safe(() => db.getRiceSettings()[p.key]) } : undefined,
      build: (p, res, before) => ({ action: 'CONFIG_CHANGE', module: 'Mill Settings', recordId: p && p.key, summary: `Mill setting "${p && p.key}" changed`, before, after: p && p.key ? { [p.key]: p.value } : undefined })
    },
    'rice:settings:save-bulk': {
      before: (p) => safe(() => db.getRiceSettings()),
      build: (p, res, before) => {
        const d = diff(before || {}, p || {});
        if (!Object.keys(d.after).length) return null; // nothing actually changed
        return { action: 'CONFIG_CHANGE', module: 'Mill Settings', summary: `Mill profile / defaults saved (${Object.keys(d.after).length} changed)`, before: d.before, after: d.after };
      }
    },
    'rice:masters:add': { build: (p, res) => ({ action: 'CREATE', module: 'Masters', recordId: p && (p.name || p.category), summary: 'Master item added', after: pick(p || {}, ['category', 'name', 'code', 'phone', 'address']) }) },
    'rice:masters:update': {
      before: (p) => p && p.id !== undefined ? safe(() => db.getRiceMasters('').find(x => Number(x.id) === Number(p.id))) : undefined,
      build: (p, res, before) => {
        const item = (p && (p.item || p)) || {};
        const d = diff(before || {}, pick(item, ['category', 'name', 'code', 'phone', 'address']) || {});
        return { action: 'UPDATE', module: 'Masters', recordId: (before && before.name) || (p && p.id), summary: 'Master item updated', before: d.before, after: d.after };
      }
    },
    'rice:masters:delete': {
      before: (p) => { const id = typeof p === 'object' && p ? p.id : p; return safe(() => db.getRiceMasters('').find(x => Number(x.id) === Number(id))); },
      build: (p, res, before) => ({ action: 'DELETE', module: 'Masters', recordId: (before && before.name) || (typeof p === 'object' && p ? p.id : p), summary: 'Master item deleted', before: before ? pick(before, ['category', 'name']) : undefined })
    },
    'rice:dc:set-sequence': { build: (p, res) => ({ action: 'CONFIG_CHANGE', module: 'DC Numbers', recordId: p && p.type, summary: 'DC number sequence changed', after: pick(p || {}, ['type', 'next', 'prefix']), status: failed(res) ? 'failed' : 'success' }) },
    'db:set-cleanup-config': { build: (p) => ({ action: 'CONFIG_CHANGE', module: 'Data Maintenance', summary: 'Auto-cleanup policy changed', after: pick(p || {}, Object.keys(p || {})) }) },

    'db:clearTable': { build: (t, res) => ({ action: 'DELETE', module: 'Data Maintenance', recordId: typeof t === 'string' ? t : undefined, summary: `Table cleared: ${typeof t === 'string' ? t : ''}`, after: pick(res && typeof res === 'object' ? res : {}, ['success', 'deleted', 'count', 'message']) }) },
    'db:clearPreTare': { build: (p, res) => ({ action: 'DELETE', module: 'Data Maintenance', summary: 'Pre-tare records cleared', after: pick(p || {}, Object.keys(p || {})) }) },
    'db:purge-old-records': { build: (p, res) => ({ action: 'DELETE', module: 'Data Maintenance', summary: 'Old synchronized records purged', after: { request: pick(p || {}, Object.keys(p || {})), result: pick(res && typeof res === 'object' ? res : {}, ['success', 'totalDeleted', 'reclaimedFormatted']) } }) },

    'update:set-auto': { build: (enabled) => ({ action: 'CONFIG_CHANGE', module: 'Software Update', recordId: 'auto_update', summary: `Auto update turned ${enabled ? 'ON' : 'OFF'}`, after: { auto_update: !!enabled } }) },
    'update:install': { build: (_a, res) => ({ action: 'SOFTWARE_UPDATE', module: 'Software Update', summary: 'Update installed — app restarting', after: { version: res && res.version } }) },

    'db:resetSyncStatus': { build: () => ({ action: 'SYNC_RESET', module: 'Sync', summary: 'Sync status reset' }) },
    'db:retry-sync-queue-item': { build: (p) => ({ action: 'SYNC_RETRY', module: 'Sync', recordId: typeof p === 'object' && p ? (p.id || p.queueId) : p, summary: 'Failed sync item retried' }) },
    'db:retry-all-failed-sync-queue': { build: () => ({ action: 'SYNC_RETRY', module: 'Sync', summary: 'All failed sync items retried' }) },

    'scanner:save-document': { build: (p, res) => ({ action: 'CREATE', module: 'Documents', recordId: p && (p.dcNo || p.dc_num), summary: 'Scanned document saved', after: pick(p || {}, ['transactionType', 'dcNo', 'dc_num', 'fileName']), status: failed(res) ? 'failed' : 'success' }) },
    'scanner:delete-document': { build: (p, res) => ({ action: 'DELETE', module: 'Documents', recordId: typeof p === 'object' && p ? (p.id || p.fileName || p.filePath) : p, summary: 'Scanned document deleted', status: failed(res) ? 'failed' : 'success' }) },

    'printer:print-html': { build: (p, res) => ({ action: 'PRINT', module: 'Printing', recordId: p && p.printerName, summary: 'Slip printed', after: pick((p && p.options) || {}, ['jobName', 'copies', 'pageSize']), status: failed(res) ? 'failed' : 'success' }) },
    'printer:print-raw': { build: (p, res) => ({ action: 'PRINT', module: 'Printing', recordId: p && p.printerName, summary: 'Raw slip printed', status: failed(res) ? 'failed' : 'success' }) },
    'report:save-pdf': { build: (p, res) => ({ action: 'EXPORT', module: 'Reports', summary: 'Report saved as PDF', status: failed(res) ? 'failed' : 'success' }) }
  };
}

// ---------------------------------------------------------------------------
// Observe every IPC call: errors and failures are logged, important actions audited
// ---------------------------------------------------------------------------
function moduleForChannel(channel) {
  const c = String(channel || '');
  if (c.startsWith('printer:')) return 'Printing';
  if (c.startsWith('scanner:')) return 'Scanner';
  if (c.startsWith('camera:')) return 'Camera';
  if (c.startsWith('serial:')) return 'Scale';
  if (c.startsWith('report:')) return 'Reports';
  if (c.includes('sync')) return 'Sync';
  if (c.startsWith('db:')) return 'Database';
  if (c.startsWith('rice:purchase')) return 'Purchase';
  if (c.startsWith('rice:sales')) return 'Sales';
  if (c.startsWith('rice:production')) return 'Production';
  if (c.startsWith('rice:others')) return 'Others';
  if (c.startsWith('rice:')) return 'Rice Mill';
  return 'Application';
}

const QUIET_FAILURES = new Set(['db:login', 'auth:verifyOwner']);

function wrapIpc(ipcMain, db) {
  const specs = makeAuditSpecs(db);
  const originalHandle = ipcMain.handle.bind(ipcMain);

  ipcMain.handle = (channel, handler) => originalHandle(channel, async (event, ...args) => {
    const spec = specs[channel];
    let before;
    if (spec && spec.before) { try { before = spec.before(args[0]); } catch (_) {} }

    let result;
    try {
      result = await handler(event, ...args);
    } catch (err) {
      logError({
        module: moduleForChannel(channel), message: `${channel} failed: ${err && err.message}`, error: err,
        context: { channel, args: args.length ? args[0] : undefined }, source: 'ipc'
      });
      if (spec) {
        try {
          const entry = spec.build(args[0], { success: false, message: err && err.message }, before);
          if (entry) logAudit({ ...entry, status: 'failed', summary: `${entry.summary || ''} — ERROR: ${err && err.message}` });
        } catch (_) {}
      }
      throw err; // exactly what the caller got before
    }

    try {
      if (result && typeof result === 'object' && result.success === false && !QUIET_FAILURES.has(channel)) {
        logError({
          module: moduleForChannel(channel), level: 'warn', source: 'ipc',
          message: `${channel} returned failure: ${result.message || result.error || 'no message'}`,
          context: { channel }
        });
      }
      if (spec) {
        if (spec.after) spec.after(args[0], result);
        const entry = spec.build(args[0], result, before);
        if (entry) logAudit(entry);
        if (spec.afterRun) spec.afterRun();
      }
    } catch (_) { /* logging never changes the result */ }
    return result;
  });
}

// ---------------------------------------------------------------------------
// Capture the errors the app already prints (database, sync, printing, …)
// ---------------------------------------------------------------------------
const PREFIX_MODULE = [
  [/^\[SQLite\]/i, 'Database'],
  [/^\[Sync Service\]/i, 'Sync'],
  [/^\[Printer Service\]|^\[PrintHelper\]/i, 'Printing'],
  [/^\[Scanner/i, 'Scanner'],
  [/^\[Main\]/i, 'Application'],
  [/^\[Update/i, 'Updater'],
  [/^\[AutoCleanup|^\[Cleanup/i, 'Data Maintenance']
];
let inHook = false;

function hookConsole() {
  const capture = (level, args) => {
    if (inHook) return;
    inHook = true;
    try {
      const text = util.format(...args);
      const mod = PREFIX_MODULE.find(([re]) => re.test(text));
      // errors: every module; warnings: only the ones that mean something went wrong
      if (level === 'warn' && !mod) return;
      const errArg = args.find(a => a instanceof Error);
      logError({
        module: mod ? mod[1] : 'Application', level,
        message: text.split('\n')[0].slice(0, 600), error: errArg || null,
        context: text.length > 600 ? { detail: text.slice(0, 1500) } : undefined, source: 'console'
      });
    } catch (_) {} finally { inHook = false; }
  };
  console.error = (...args) => { origConsole.error(...args); capture('error', args); };
  console.warn = (...args) => { origConsole.warn(...args); capture('warn', args); };
}

// ---------------------------------------------------------------------------
// Reading (admin only)
// ---------------------------------------------------------------------------
function requireAdmin() {
  return session.role === 'admin' ? null : { success: false, message: 'Only an admin can view logs' };
}

function allEntries(type) {
  flushNow(false); // so the newest entries are included
  return db.readLogRows(type).map(r => fromRow(type, r));
}

function listLogs(type, q = {}) {
  const denied = requireAdmin();
  if (denied) return denied;
  if (!streams[type] || !db) return { success: false, message: 'Unknown log type' };

  const all = allEntries(type);
  const search = String(q.search || '').trim().toLowerCase();
  const from = q.from ? new Date(`${q.from}T00:00:00`).getTime() : null;
  const to = q.to ? new Date(`${q.to}T23:59:59.999`).getTime() : null;

  const matches = all.filter(e => {
    const t = Date.parse(e.ts);
    if (from && t < from) return false;
    if (to && t > to) return false;
    if (q.module && e.module !== q.module) return false;
    if (q.user && e.user !== q.user) return false;
    if (q.action && e.action !== q.action) return false;
    if (q.level && e.level !== q.level) return false;
    if (q.status && e.status !== q.status) return false;
    if (search) {
      const hay = `${e.message || ''} ${e.summary || ''} ${e.module || ''} ${e.user || ''} ${e.action || ''} ${e.recordId || ''} ${e.stack || ''} ${JSON.stringify(e.before || '')} ${JSON.stringify(e.after || '')} ${JSON.stringify(e.context || '')}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  }).reverse(); // newest first

  const pageSize = Math.min(Math.max(Number(q.pageSize) || 25, 5), 200);
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const page = Math.min(Math.max(Number(q.page) || 1, 1), pages);
  const rows = matches.slice((page - 1) * pageSize, page * pageSize).map(e => {
    // the list carries a light row; the detail view loads the full entry
    const { stack, context, before, after, prev, ...light } = e;
    return { ...light, hasDetail: !!(stack || context || before || after) };
  });

  const uniq = (key) => [...new Set(all.map(e => e[key]).filter(Boolean))].sort();
  return {
    success: true, rows, total: matches.length, page, pages, pageSize,
    facets: { modules: uniq('module'), users: uniq('user'), actions: uniq('action') }
  };
}

function getLog(type, id) {
  const denied = requireAdmin();
  if (denied) return denied;
  if (!streams[type] || !db) return { success: false, message: 'Unknown log type' };
  const e = allEntries(type).find(x => x.id === id);
  return e ? { success: true, entry: e } : { success: false, message: 'Log entry not found' };
}

function verifyLogs(type) {
  const denied = requireAdmin();
  if (denied) return denied;
  if (!streams[type] || !db) return { success: false, message: 'Unknown log type' };
  const all = allEntries(type);
  let prev = '';
  for (let i = 0; i < all.length; i++) {
    const { hash, prev: storedPrev, ...rest } = all[i];
    if (storedPrev !== prev || hashOf(prev, type, rest) !== hash) {
      return { success: true, ok: false, total: all.length, brokenAt: i + 1, message: `Entry #${i + 1} does not match the log chain — the table was modified or has rows removed.` };
    }
    prev = hash;
  }
  return { success: true, ok: true, total: all.length, message: `All ${all.length} entries are intact.` };
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------
let rendererBudget = { at: 0, n: 0 };

function init({ app, ipcMain, db: database }) {
  db = database;
  ready = true;

  const rawHandle = ipcMain.handle.bind(ipcMain); // the log channels themselves are not observed
  hookConsole();
  wrapIpc(ipcMain, db);

  // Logout has no handler of its own in the app; this one only records it
  ipcMain.handle('auth:logout', async () => true);

  // Viewing: admin only. There is deliberately no write / edit / delete channel for logs.
  rawHandle('logs:list', async (_e, { type, query } = {}) => listLogs(type, query));
  rawHandle('logs:get', async (_e, { type, id } = {}) => getLog(type, id));
  rawHandle('logs:verify', async (_e, { type } = {}) => verifyLogs(type));

  // The UI reports its own errors here (rate-limited so a render loop cannot flood the log)
  rawHandle('logs:renderer-error', async (_e, p = {}) => {
    const now = Date.now();
    if (now - rendererBudget.at > 60000) rendererBudget = { at: now, n: 0 };
    if (++rendererBudget.n > 30) return false;
    logError({
      module: 'User Interface', source: 'renderer', message: String(p.message || 'UI error'),
      context: { page: p.page, location: p.location }, error: p.stack ? { stack: String(p.stack), message: p.message } : null
    });
    return true;
  });

  process.on('uncaughtExceptionMonitor', (err, origin) => {
    logError({ module: 'Application', message: `Uncaught exception (${origin}): ${err && err.message}`, error: err, source: 'process' });
    flushNow(true);
  });
  app.on('render-process-gone', (_e, _wc, details) => {
    logError({ module: 'User Interface', message: `Renderer process gone: ${details && details.reason}`, context: { exitCode: details && details.exitCode }, source: 'process' });
  });
  app.on('child-process-gone', (_e, details) => {
    logError({ module: 'Application', message: `Child process gone: ${details && details.type} (${details && details.reason})`, source: 'process' });
  });
  app.on('before-quit', () => flushNow(true));
}

module.exports = { init, logError, logAudit, sanitize, flush: () => flushNow(true) };
