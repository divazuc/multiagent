// Preloaded into every Node process of the real-environment harness (NODE_OPTIONS=--require …): Booster's
// `next dev`, the portal's `wrangler dev`, and Lizi's own run. Any TCP connection or DNS lookup to a host that is
// not this machine is refused at the socket and written to the egress log (EGRESS_LOG, one JSON line each) —
// fetch, undici, http(s), tls and the Supabase client all end in net.Socket#connect. Processes that are not Node
// (Turbopack's Rust side, workerd) are watched from outside by netwatch.mjs.
'use strict';
const net = require('node:net');
const dns = require('node:dns');
const fs = require('node:fs');

const LOG = process.env.EGRESS_LOG;
const WHO = process.env.EGRESS_WHO || `pid ${process.pid}`;
// EGRESS_ALLOW: hosts this one process may reach besides loopback — set only by lizi.mjs in REAL_MODEL mode, and only to
// api.anthropic.com (ef6cb346: one round with the real model). Booster's and the portal's processes never get it.
const ALLOW = new Set(String(process.env.EGRESS_ALLOW ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));
const loop = (h) => ALLOW.has(String(h ?? '').toLowerCase()) || /^(127\.\d+\.\d+\.\d+|::1|localhost|0\.0\.0\.0|::|::ffff:127\.0\.0\.1)$/i.test(String(h ?? '').replace(/^\[|\]$/g, ''));

function record(kind, host, port) {
  const line = JSON.stringify({ at: new Date().toISOString(), who: WHO, pid: process.pid, kind, host, port: port ?? null });
  if (LOG) { try { fs.appendFileSync(LOG, line + '\n'); } catch {} }
}

const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(...args) {
  // net.connect / tls.connect hand over an already normalized [options, cb] array; a direct call gives the raw args.
  const [opts] = Array.isArray(args[0]) ? args[0]
    : net._normalizeArgs ? net._normalizeArgs(args) : [typeof args[0] === 'object' ? args[0] : { port: args[0], host: args[1] }];
  if (opts && !opts.path) {
    const host = opts.host ?? 'localhost';
    if (!loop(host)) {
      record('connect', host, opts.port);
      const err = Object.assign(new Error(`egress-guard: blocked connection to ${host}:${opts.port}`), { code: 'EGRESS_BLOCKED' });
      process.nextTick(() => this.destroy(err));
      return this;
    }
  }
  return origConnect.apply(this, args);
};

const origLookup = dns.lookup;
dns.lookup = function guardedLookup(host, ...rest) {
  if (!loop(host)) {
    record('dns', host);
    const cb = rest.find((a) => typeof a === 'function');
    const err = Object.assign(new Error(`egress-guard: blocked DNS lookup of ${host}`), { code: 'ENOTFOUND' });
    if (cb) process.nextTick(() => cb(err));
    return {};
  }
  return origLookup.call(this, host, ...rest);
};
const origPLookup = dns.promises.lookup;
dns.promises.lookup = function guardedPLookup(host, ...rest) {
  if (!loop(host)) { record('dns', host); return Promise.reject(Object.assign(new Error(`egress-guard: blocked DNS lookup of ${host}`), { code: 'ENOTFOUND' })); }
  return origPLookup.call(this, host, ...rest);
};
for (const fn of ['resolve', 'resolve4', 'resolve6', 'resolveAny']) {
  const orig = dns[fn];
  if (typeof orig !== 'function') continue;
  dns[fn] = function guardedResolve(host, ...rest) {
    if (!loop(host)) { record('dns', host); const cb = rest.find((a) => typeof a === 'function'); if (cb) process.nextTick(() => cb(Object.assign(new Error('egress-guard: blocked'), { code: 'ENOTFOUND' }))); return; }
    return orig.call(this, host, ...rest);
  };
}
