// In-memory stand-in for the supabase-js query chains the bot uses (sandbox,
// spec 2026-12-23 §6). Unlike test/helpers/fake-supabase.js it supports
// upsert (x2_sessions) and the range filters (updates.js, shadow.js), and an
// insert gets the defaults a real table gives: id and created_at (from the
// world's clock). Every module's own _realDbWith(supabase) runs on it, so the
// sandbox exercises the bot's real store code, not a copy of it.

import crypto from 'node:crypto';

const clone = (v) => (v == null ? v ?? null : JSON.parse(JSON.stringify(v)));

export function memDb({ now = () => Date.now(), uniques = {} } = {}) {
  const tables = {};
  const log = [];
  const rows = (t) => (tables[t] ??= []);
  // created_at strictly increases, as in a real table: two rows saved in the same fake millisecond (the clock
  // only moves on tick) would otherwise tie, and an order by created_at could put an answer before its question.
  let lastTs = 0;
  const stamp = () => (lastTs = Math.max(now(), lastTs + 1));

  function builder(table) {
    const q = { op: 'select', cols: '*', filters: [], order: [], limit: null, single: null,
      patch: null, insert: null, conflict: null, after: null, count: null, head: false };
    const f = (fn) => { q.filters.push(fn); return b; };
    const b = {
      select(cols = '*', opts = {}) {
        if (q.op === 'select') { q.cols = cols; q.count = opts.count ?? null; q.head = !!opts.head; } else q.after = cols;
        return b;
      },
      eq: (c, v) => f((r) => (r[c] ?? null) === v),
      neq: (c, v) => f((r) => (r[c] ?? null) !== v),
      in: (c, vs) => f((r) => vs.includes(r[c] ?? null)),
      is: (c, v) => f((r) => (r[c] ?? null) === v),
      // .not(col, 'is', null) / .not(col, 'eq', v) — the ones the bot uses (x2-paycheck.js, x2-confirm.js).
      not: (c, op, v) => f((r) => (op === 'is' ? (r[c] ?? null) !== v : op === 'eq' ? (r[c] ?? null) !== v : true)),
      gt: (c, v) => f((r) => r[c] != null && r[c] > v),
      gte: (c, v) => f((r) => r[c] != null && r[c] >= v),
      lt: (c, v) => f((r) => r[c] != null && r[c] < v),
      lte: (c, v) => f((r) => r[c] != null && r[c] <= v),
      like: (c, p) => {
        const re = new RegExp(`^${String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')}$`);
        return f((r) => re.test(String(r[c] ?? '')));
      },
      order(c, opts = {}) { q.order.push({ c, asc: opts.ascending !== false }); return b; },
      limit(n) { q.limit = n; return b; },
      maybeSingle() { q.single = 'maybe'; return b; },
      single() { q.single = 'one'; return b; },
      update(patch) { q.op = 'update'; q.patch = patch; return b; },
      insert(r) { q.op = 'insert'; q.insert = Array.isArray(r) ? r : [r]; return b; },
      upsert(r, opts = {}) {
        q.op = 'upsert'; q.insert = Array.isArray(r) ? r : [r];
        q.conflict = String(opts.onConflict ?? 'id').split(',').map((s) => s.trim());
        return b;
      },
      delete() { q.op = 'delete'; return b; },
      then(res, rej) { return Promise.resolve().then(exec).then(res, rej); },
    };

    const match = (r) => q.filters.every((fn) => fn(r));
    const withDefaults = (r) => ({ id: crypto.randomUUID(), created_at: new Date(stamp()).toISOString(), ...clone(r) });
    const shape = (list) => {
      if (q.single) {
        if (list.length > 1 || (q.single === 'one' && !list.length)) {
          return { data: null, error: { message: `${list.length} rows for single on ${table}` } };
        }
        return { data: clone(list[0] ?? null), error: null };
      }
      return { data: clone(list), error: null };
    };
    const dupOf = (row) => (uniques[table] ?? []).find((keys) =>
      rows(table).some((r) => keys.every((k) => (r[k] ?? null) === (row[k] ?? null))));

    function exec() {
      log.push({ table, op: q.op });
      if (q.op === 'select') {
        let list = rows(table).filter(match);
        for (const { c, asc } of [...q.order].reverse()) {
          list = [...list].sort((a, b2) => {
            const av = a[c] ?? '', bv = b2[c] ?? '';
            return (av < bv ? -1 : av > bv ? 1 : 0) * (asc ? 1 : -1);
          });
        }
        if (q.limit != null) list = list.slice(0, q.limit);
        if (q.head) return { data: null, count: list.length, error: null };
        return { ...shape(list), ...(q.count ? { count: list.length } : {}) };
      }
      if (q.op === 'update') {
        const hit = rows(table).filter(match);
        for (const r of hit) Object.assign(r, clone(q.patch));
        return q.after != null ? shape(hit) : { data: null, error: null };
      }
      if (q.op === 'delete') {
        const keep = rows(table).filter((r) => !match(r));
        tables[table] = keep;
        return { data: null, error: null };
      }
      if (q.op === 'insert') {
        for (const r of q.insert) {
          const keys = dupOf(r);
          if (keys) return { data: null, error: { code: '23505', message: `duplicate key value violates unique constraint "${table}_${keys.join('_')}_key"` } };
        }
        const made = q.insert.map(withDefaults);
        rows(table).push(...made);
        return q.after != null ? shape(made) : { data: null, error: null };
      }
      if (q.op === 'upsert') {
        const made = [];
        for (const r of q.insert) {
          const hit = rows(table).find((x) => q.conflict.every((k) => (x[k] ?? null) === (r[k] ?? null)));
          if (hit) { Object.assign(hit, clone(r)); made.push(hit); } else { const n = withDefaults(r); rows(table).push(n); made.push(n); }
        }
        return q.after != null ? shape(made) : { data: null, error: null };
      }
      throw new Error(`memdb: unsupported op ${q.op}`);
    }
    return b;
  }

  return {
    tables, log,
    from: (table) => builder(table),
    rpc: async (name) => ({ data: null, error: { message: `memdb: rpc ${name} is not in the sandbox` } }),
    reset() { for (const k of Object.keys(tables)) delete tables[k]; log.length = 0; },
  };
}
