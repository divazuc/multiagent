// Shared kit of the button / input / sequence runs on the real environment (task 5523b72b). One Lizi boot, one `scene()` per
// sequence (a fresh seed, her tables emptied, memory reset), `say()` for one customer message with everything that followed
// recorded, and `snap()` — the three databases as a diff between two points. Fixes nothing; records.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HERE, LIZI_CODE, readState } from './config.mjs';

export const OUT = path.resolve(HERE, '../out');
export const Q_URL = /express\/(questionnaire|start)|\/questionnaire/i;
export const PAY_URL = /express\/pay|\/pay\b|pay-token|morning|greeninvoice|לתשלום:/i;
export const WELCOME = /נעים מאוד|אני ליזי/;

if (!readState()?.pids?.booster) { console.info('real environment is not up — node sandbox/real/up.mjs'); process.exit(1); }
const { startLizi } = await import('./lizi.mjs');
const seed = await import('./seed.mjs');
const { d1 } = await import('./d1.mjs');
export const { seedLead, syncPortal, clearSeed, db } = seed;
export { d1 };
const code = (p) => import(pathToFileURL(path.join(LIZI_CODE, 'lib', p)).href);
export const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e?.message ?? e)));

export const lizi = await startLizi();
try { (await code('client-mode/handler.js'))._setDepsForTest({ quietMs: 1500 }); } catch {}
export const sb = db();
export const q = (sql) => lizi.psql(`\\pset tuples_only on\n\\pset format unaligned\n${sql}`).trim();
const emptyAtBoot = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and n_live_tup=0 and relname not in ('businesses','business_profiles');`);

export async function resetMemory() {
  for (const [f, fn, arg] of [['client-mode/x2-menus.js', '_setDepsForTest', {}], ['client-mode/x2-optout.js', '_setDepsForTest', {}], ['client-mode/x2-glitch.js', '_setDepsForTest', {}],
    ['client-mode/x2-last-question.js', '_clearForTest'], ['coexistence.js', '_clearInboundForTest'], ['sent-ids.js', '_clearSentIdsForTest'], ['modules/booster.js', '_clearStatusCacheForTest']]) {
    try { const m = await code(f); m[fn]?.(arg); } catch {}
  }
  await lizi.clearGateCache();
}

// ── what the three databases hold, as a flat map: a diff of two is "what this step changed" ─────────────────────────────
let leadId = null;
export const lead = () => leadId;
const retry = (fn) => fn().catch((e) => (/fetch failed/.test(e.message) ? new Promise((r) => setTimeout(r, 1000)).then(fn) : Promise.reject(e)));
const PORTAL_TABLES = ['x_state', 'x_codes', 'x_leads', 'x_drafts', 'x_files', 'x_outbox', 'x_actions', 'x_sketch_notes', 'x_addon_orders', 'requests', 'request_files', 'directory', 'client_view', 'bot_notices'];
export let LIGHT = false; // true: no portal D1 in the snapshot (each wrangler call is ~2 s) — the button cells only look at Booster's lead and Lizi's tables
export const setLight = (v) => { LIGHT = v; };
export async function snap() {
  const s = {};
  if (LIGHT === 'none') return s;
  if (leadId) {
    const row = (await retry(() => sb.select('leads', `select=*&id=eq.${leadId}`)))[0] ?? {};
    for (const [k, v] of Object.entries(row)) if (v !== null && typeof v !== 'object' && !/^(id|created_at|updated_at|client_ref)$/.test(k)) s[`booster.lead.${k}`] = v;
    for (const [k, v] of Object.entries(row)) if (Array.isArray(v) && v.length) s[`booster.lead.${k}`] = JSON.stringify(v).slice(0, 300);
  }
  if (!LIGHT) {
    try {
      const rows = d1(PORTAL_TABLES.map((t) => `SELECT '${t}' AS t, count(*) AS n FROM ${t}`).join(' UNION ALL ') + ` UNION ALL SELECT 'state:' || coalesce(json_extract(state,'$.status'),''), 1 FROM (SELECT state FROM x_state ORDER BY updated_at DESC LIMIT 1)`);
      for (const r of rows) if (r.n) s[r.t.startsWith('state:') ? 'portal.x_state.status' : `portal.${r.t}`] = r.t.startsWith('state:') ? r.t.slice(6) : r.n;
    } catch {}
  }
  try {
    // every table's row count and the session row in ONE psql call
    const out = q(`select string_agg(relname || '=' || (xpath('/row/c/text()', query_to_xml('select count(*) as c from ' || quote_ident(relname), false, true, '')))[1]::text, ',') from pg_stat_user_tables where schemaname='public' and relname not in ('businesses','business_profiles');
      select coalesce(json_agg(row_to_json(s)), '[]') from x2_sessions s;`).split('\n');
    for (const kv of (out[0] ?? '').split(',').filter(Boolean)) { const [k, n] = kv.split('='); if (Number(n)) s[`lizi.${k}`] = Number(n); }
    const r = JSON.parse(out[1] ?? '[]')[0];
    if (r) for (const [k, v] of Object.entries(r)) if (v !== null && v !== false && v !== 0 && !/^(business_id|id|updated_at|created_at)$/.test(k)) s[`lizi.x2_sessions.${k}`] = typeof v === 'object' ? JSON.stringify(v).slice(0, 200) : v;
  } catch {}
  return s;
}
export function diff(a, b) {
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[k] !== b[k]) out[k] = `${a[k] ?? '∅'} → ${b[k] ?? '∅'}`;
  return out;
}

// ── a scene: one fresh case ────────────────────────────────────────────────────────────────────────────────────────
// opts: status (Booster), paid 'hand'|'auto'|'none', portal: true = the portal knows the phone (a client card + a round)
export async function scene({ status, paid = status && seed.PAID.has(status) ? 'hand' : 'none', portal = false, sync = portal || process.env.REAL_LEAD_SHAPE === 'live', extra = {} } = {}) { // live shape: the bridge round of every 2 minutes has run
  await clearSeed();
  if (emptyAtBoot) lizi.psql(`truncate ${emptyAtBoot} cascade;`);
  leadId = null;
  if (status) {
    const r = await seedLead({ status, paid, portalClient: portal, sync });
    leadId = r.leadId;
    if (Object.keys(extra).length) await retry(() => sb.update('leads', `id=eq.${leadId}`, extra));
  }
  await resetMemory();
  return { leadId, status, paid, portal };
}
export const setLead = (fields) => retry(() => sb.update('leads', `id=eq.${leadId}`, fields));
export const round = () => retry(() => syncPortal({ leadIds: leadId ? [leadId] : [] }));

// ── one step ───────────────────────────────────────────────────────────────────────────────────────────────────────
export const view = (r) => ({
  wa: r.wa.filter((w) => w.method === 'POST').map((w) => ({ text: lizi.waText(w), buttons: lizi.waButtons(w).map((b) => `${b.id}|${b.title}`), template: w.body?.template?.name ?? null })),
  tg: r.tg.map((x) => String(x.body?.text ?? '')),
  portalCalls: r.po.map((p) => `${p.method} ${p.path.split('?')[0]} ${p.status}`),
  boosterCalls: r.bo.map((b) => `${b.method} ${b.path.split('?')[0]} ${b.status}`),
  errors: lizi.errors(r.logs).map((l) => l.slice(0, 200)),
  blocked: r.blocked,
});
export const sigOf = (w) => `${w.text}\n${w.buttons.join(',')}`;
export const tap = (id, title = '', ctx) => lizi.tap(id, title, ctx);
export const list = (id, title = '') => ({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title } } });

// The five rules of Diva that a step of any sequence is judged by, plus the two of this task:
//   R1 a client who paid never gets the questionnaire / a payment link / a code     R2 always an answer
//   R4 a question Lizi cannot answer reaches Diva (judged only where the step says "toDiva")
//   R6 a button's reply is never a repeat of the message it sat under (same words)  R7 the reply does what the label says (step.expect)
export function judge(step, { paid, prev, expect, toDiva, noAnswerOk }) {
  const out = [];
  const all = JSON.stringify(step.wa);
  const gotCode = step.portalCalls.some((p) => /\/bot\/x\/code/.test(p)) || step.wa.some((w) => w.template === 'login_code');
  const gotQ = Q_URL.test(all) || step.wa.some((w) => w.buttons.some((b) => b.startsWith('x2:start|'))) || gotCode;
  const gotPay = PAY_URL.test(all) || step.wa.some((w) => w.buttons.some((b) => b.startsWith('x2:paylink|')));
  if (paid && (gotQ || gotPay)) out.push(`R1 לקוח ששילם קיבל ${[gotQ && 'שאלון/קוד', gotPay && 'קישור תשלום'].filter(Boolean).join(' + ')}`);
  if (!step.wa.length && !noAnswerOk) out.push(`R2 ${step.tg.length ? 'רק דיוה קיבלה, הלקוח לא' : 'אין שום תשובה'}`);
  if (prev && step.wa.some((w) => sigOf(w) === sigOf(prev))) out.push('R6 הלקוח קיבל שוב אותה הודעה בדיוק (טקסט וכפתורים) שהכפתור שלחץ עליה');
  if (toDiva && !step.tg.length && !step.boosterCalls.some((b) => /notif|bot\/(question|forward|ask)/i.test(b))) out.push('R4 הדבר לא הגיע לדיוה (לא טלגרם ולא התראה בבוסטר)');
  if (toDiva && step.tg.length && !step.tg.some((t) => String(toDiva) !== 'true' ? t.includes(String(toDiva)) : true)) out.push(`R4 הגיע לדיוה בלי הטקסט עצמו ("${toDiva}")`);
  for (const e of (typeof expect === 'function' ? expect(step) : expect ? [expect].flat() : [])) if (e) out.push(typeof e === 'string' ? e : String(e));
  const bad = step.errors.find((e) => /by-ref 500|http_500|fetch failed|ECONNREFUSED/.test(e));
  if (bad) out.push(`HARNESS בוסטר/פורטל ענו שגיאת שרת (לא ליקוי של ליזי): ${bad.slice(0, 100)}`);
  else if (step.errors.length) out.push(`שגיאה בלוג של ליזי: ${step.errors[0].slice(0, 120)}`);
  if (step.blocked?.length) out.push(`קריאה חסומה: ${step.blocked[0]}`);
  return out;
}
export const has = (re, why) => (s) => (s.wa.some((w) => re.test(w.text)) || s.tg.some((t) => re.test(t)) ? [] : [why]);
export const lacks = (re, why) => (s) => (s.wa.some((w) => re.test(w.text)) ? [why] : []);
export const hasButton = (id, why) => (s) => (s.wa.some((w) => w.buttons.some((b) => b.startsWith(`${id}|`))) ? [] : [why]);

export const steps = [];
let currentSeq = '';
export const sequence = (name) => { currentSeq = name; };
let prevSent = null; // the last message Lizi sent in this sequence (what a button was under)
export const resetPrev = () => { prevSent = null; };
export const lastSent = () => prevSent;

// A step: send `msg` (or run fn → a recorded turn), record, diff the three DBs, judge. `ctx` = the message the tap is under.
export async function step(name, msg, opts = {}) {
  const t0 = Date.now();
  const before = await snap();
  let r;
  try {
    // A turn already started (`step(name, lizi.turn(…))`) is awaited, never sent again: turn(<a promise>) posted a second,
    // empty message right after the real one (model round 25.12: a photo after the materials prompt reached Booster
    // twice, the empty one refused 400, and the client got "העברתי לדיוה" instead of Diva's 23:50 line).
    r = await (typeof msg === 'function' ? msg() : typeof msg?.then === 'function' ? msg : lizi.turn(msg, { ms: opts.ms ?? 15000, quiet: opts.quiet ?? 1500 }));
  } catch (e) { r = { wa: [], tg: [], po: [], bo: [], logs: [], blocked: [], harnessError: e.message }; }
  const v = view(r);
  if (r.harnessError) v.errors.push(`harness: ${r.harnessError}`);
  await lizi.settle(opts.settle ?? 300);
  const after = await snap();
  const prev = opts.isTap === false ? null : opts.prev ?? (opts.isTap ? prevSent : null);
  const problems = judge(v, { ...opts, prev });
  const rec = { seq: currentSeq, name, ms: Date.now() - t0, ...v, db: diff(before, after), problems, note: opts.note ?? null };
  steps.push(rec);
  if (v.wa.length) prevSent = v.wa[v.wa.length - 1];
  console.info(`${problems.length ? 'FAIL' : 'PASS'} +${Math.round((Date.now() - t0) / 1000)}s [${currentSeq}] ${name} — ${v.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').slice(0, 100) || (v.tg.length ? '(רק טלגרם)' : '(כלום)')}${problems.length ? ` · ${problems.join(' · ')}` : ''}`);
  return rec;
}
// Seed Lizi's idea of "the last message sent" from outside (a Booster event or a step that is not a customer turn).
export const say = (name, text, opts) => step(name, lizi.text(text), opts);
export const press = (name, id, title, opts) => step(name, tap(id, title), { isTap: true, ...opts });

// A step that is not a customer message: a Booster action (webhook to Lizi), recorded the same way.
export async function booster(name, fn, opts = {}) {
  return step(name, async () => {
    const m = lizi.mark();
    await fn();
    await lizi.waitFor(() => lizi.rec.wa.length > m.wa || lizi.rec.telegram.length > m.tg, 20000);
    await lizi.settle(2500);
    return lizi.since(m);
  }, { isTap: false, ...opts });
}
export const action = async (name, body = {}) => {
  const { URLS } = await import('./config.mjs');
  const r = await fetch(`${URLS.booster}/api/lead-actions/${leadId}/x2`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: name, portal_url: URLS.portal, ...body }), signal: AbortSignal.timeout(90000) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

export async function finish(name) {
  await clearSeed().catch(() => null);
  fs.mkdirSync(OUT, { recursive: true });
  const fail = steps.filter((s) => s.problems.length).length;
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify({ at: new Date().toISOString(), steps: steps.length, fail, unhandled, steps }, null, 2));
  console.info(`HQ_REAL ${name} · ${steps.length} steps · ${fail} failed · unhandled ${unhandled.length} → out/${name}.json`);
  await lizi.stop();
  process.exit(0);
}
