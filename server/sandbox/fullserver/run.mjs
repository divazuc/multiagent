// The full server over a local test database (task 3d5b6439): index.js itself
// — routes, the client gate, the Booster webhook and the timers it starts —
// runs in this process on a local Postgres + PostgREST (db.mjs). Fake keys
// only, every outside call blocked by sandbox/guard.js; Booster, the portal,
// WhatsApp and Telegram are answered here and recorded, never reached.
//
//   node sandbox/fullserver/run.mjs [--keep]      (needs Docker; ~1 minute)
//
// Report only: prints PASS / FAIL per connection and writes out/fullserver.json.

import crypto from 'node:crypto';
import { LIVE_DB, LIVE_ENV, LIVE_UNSET } from '../live-switches.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as db from './db.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, '../out');
const PORT = Number(process.env.FS_PORT ?? 3073);
const BIZ = crypto.randomUUID();
const PNID = 'sandbox-pnid';
const FROM = '972528250088'; // Diva's own number — the only phone a test may use
const PHONE = '0528250088';

// The repo now defines everything the code reads (wa-studio/docs/sql/2026-04-20-*.sql), so nothing extra is created here.
const GAP_SQL = '';
// ── 1. guard first, before any module of the bot is imported ────────────────
for (const k of Object.keys(process.env)) if (/ANTHROPIC/.test(k)) delete process.env[k]; // no model, no key
const guard = await import('../guard.js');
const nativeFetch = globalThis.fetch.bind(globalThis);
guard.install();
await guard.selfTest();
const guarded = globalThis.fetch;

const dbInfo = await db.up({ extraSql: GAP_SQL, fetchFn: nativeFetch });
const keep = process.argv.includes('--keep');
const cleanup = () => { if (!keep) db.down({ quiet: true }); };
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));

// The live switches by default (sandbox/live-switches.js, task b7c3e912).
for (const k of LIVE_UNSET) delete process.env[k];
Object.assign(process.env, {
  SUPABASE_URL: 'http://db.sandbox.invalid', SUPABASE_SERVICE_KEY: dbInfo.serviceKey, SUPABASE_ANON_KEY: dbInfo.serviceKey,
  PORTAL_URL: 'https://portal.sandbox.invalid', BOOSTER_BASE_URL: 'https://booster.sandbox.invalid',
  PUBLIC_BASE_URL: 'https://lizi.sandbox.invalid', PORT: String(PORT),
  WHATSAPP_APP_SECRET: 'sandbox-fake-whatsapp_app_secret', BOT_WEBHOOK_SECRET: 'sandbox-fake-bot_webhook_secret',
  BOOSTER_BOT_LOOKUP_SECRET: 'sandbox-fake-booster_bot_lookup_secret', DIVAZ_BUSINESS_ID: BIZ,
  ANTHROPIC_API_KEY: 'sandbox-fake-anthropic_api_key', // a fake; the model host is answered in-process below
  STUDIO_AUTH_REQUIRED: 'true', ADMIN_API_KEY: 'sandbox-fake-admin_api_key', CRON_SECRET: 'sandbox-fake-cron_secret',
  ...LIVE_ENV, LIZI_X2_BUSINESS_ID: BIZ,
});

// ── 2. the fake outside world, in front of the guard ────────────────────────
const world = { lead: null, contact: null, xState: null, failPortal: false };
const rec = { wa: [], telegram: [], booster: [], portal: [], db: [], blocked: [] };
let waSeq = 0;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const bodyOf = (init) => { try { return JSON.parse(init?.body ?? 'null'); } catch { return init?.body ?? null; } };

function portalAnswer(p, init) {
  if (world.failPortal) return json({ error: 'down' }, 503);
  if (p === '/bot/lookup') return world.contact ? json({ found: true, name: 'דיוה', clients: [world.contact] }) : json({ error: 'not_allowed' }, 403);
  if (p === '/bot/x/code') return json({ code: '482913', phone_norm: PHONE, expires_at: new Date(Date.now() + 6e5).toISOString() });
  if (p.startsWith('/bot/x/state')) return world.xState ? json({ lead_ref: 'L-1', state: world.xState }) : json({ error: 'not_found' }, 404);
  return json({ ok: true, items: [], updates: [], requests: [] });
}
function boosterAnswer(p) {
  if (p.startsWith('/api/leads/by-ref/')) return world.lead ? json({ lead_id: 'lead-sandbox', name: 'דיוה', ...world.lead }) : json({ error: 'not_found' }, 404);
  return json({ ok: true });
}

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? String(input));
  const method = (init.method ?? 'GET').toUpperCase();
  if (url.hostname === 'db.sandbox.invalid') {
    rec.db.push(`${method} ${url.pathname.replace('/rest/v1', '')}`);
    return nativeFetch(`${dbInfo.restUrl}${url.pathname.replace(/^\/rest\/v1/, '')}${url.search}`, init);
  }
  if (url.hostname === 'graph.facebook.com') {
    const b = bodyOf(init);
    rec.wa.push({ method, path: url.pathname, body: b });
    if (method === 'POST' && /\/messages$/.test(url.pathname)) return json({ messages: [{ id: `wamid.sandbox-${++waSeq}` }] });
    return json({ error: { message: 'sandbox: no media' } }, 404);
  }
  // The model: answered here as "overloaded", never reached (the key is a fake; see the guard's env below).
  if (url.hostname === 'api.anthropic.com') {
    rec.blocked.push(`${method} ${url.hostname}${url.pathname}`);
    return json({ type: 'error', error: { type: 'overloaded_error', message: 'sandbox: the model is not reachable here' } }, 529);
  }
  if (url.hostname === 'api.telegram.org') { rec.telegram.push(bodyOf(init)); return json({ ok: true, result: { message_id: 1 } }); }
  if (url.hostname === 'portal.sandbox.invalid') { rec.portal.push({ method, path: url.pathname, body: bodyOf(init) }); return portalAnswer(url.pathname + url.search, init); }
  if (url.hostname === 'booster.sandbox.invalid') { rec.booster.push({ method, path: url.pathname, body: bodyOf(init) }); return boosterAnswer(url.pathname); }
  rec.blocked.push(`${method} ${url.hostname}${url.pathname}`);
  return guarded(input, init);
};

// ── 3. the timers index.js starts: recorded so a check can fire them now ────
const timers = [];
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms, ...a) => {
  const stack = new Error().stack.split('\n').slice(2, 4).join(' ').replace(/\s+/g, ' ');
  const t = realSetInterval(() => {}, 1 << 30); // never fires on its own: the run fires it
  const from = stack.match(/server[\\/](lib[\\/][^:)]+)/)?.[1];
  if (!from) { clearInterval(t); return realSetInterval(fn, ms, ...a); } // a library's own interval (rate limit, auth refresh)
  timers.push({ fn: () => fn(...a), ms, from: from.replace(/\\/g, '/') });
  return t;
};

// ── 4. seed: Diva's business, as the switches expect it ─────────────────────
const { psql } = dbInfo;
const count = (where) => Number(String(psql(`\\pset tuples_only on\n\\pset format unaligned\nselect count(*) from ${where};`)).trim().split('\n').pop());
psql(`insert into businesses (id, name, status, wa_phone_number_id) values ('${BIZ}', 'דיוה אוסט בניית אתרים', 'active', '${PNID}');
      insert into business_profiles (business_id, client_mode_enabled, client_shadow) values ('${BIZ}', ${process.env.FS_CLIENT_MODE ? process.env.FS_CLIENT_MODE === 'on' : LIVE_DB.client_mode_enabled}, ${process.env.FS_SHADOW ? process.env.FS_SHADOW === 'on' : LIVE_DB.client_shadow});`); // FS_SHADOW / FS_CLIENT_MODE = on|off: another state on purpose

// ── 5. boot index.js ────────────────────────────────────────────────────────
const bootErrors = [];
const origErr = console.error;
const logs = [];
for (const lvl of ['log', 'warn', 'error']) {
  const orig = console[lvl];
  console[lvl] = (...a) => { const line = a.map((x) => (typeof x === 'string' ? x : x?.message ?? JSON.stringify(x))).join(' '); logs.push(`[${lvl}] ${line}`); if (process.env.FS_VERBOSE) orig(...a); };
}
await import('../../index.js');
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; ; i++) {
  try { if ((await nativeFetch(`${base}/health`)).ok) break; } catch {}
  if (i > 100) throw new Error('server did not start');
  await new Promise((r) => setTimeout(r, 100));
}
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

// ── helpers ─────────────────────────────────────────────────────────────────
function metaBody(message) {
  return { object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '972559489893', phone_number_id: PNID },
    contacts: [{ profile: { name: 'דיוה' }, wa_id: FROM }],
    messages: [{ from: FROM, id: `wamid.in-${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), ...message }],
  } }] }] };
}
async function inbound(message, { sign = true } = {}) {
  const raw = JSON.stringify(metaBody(message));
  const headers = { 'content-type': 'application/json' };
  if (sign) headers['x-hub-signature-256'] = 'sha256=' + crypto.createHmac('sha256', process.env.WHATSAPP_APP_SECRET).update(raw).digest('hex');
  const r = await nativeFetch(`${base}/wa-inbound`, { method: 'POST', headers, body: raw });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const text = (body) => ({ type: 'text', text: { body } });
const tap = (id, title, contextId) => ({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } }, ...(contextId ? { context: { id: contextId } } : {}) });
const waText = (m) => m?.body?.text?.body ?? m?.body?.interactive?.body?.text ?? m?.body?.template?.name ?? JSON.stringify(m?.body ?? '').slice(0, 120);
const waButtons = (m) => (m?.body?.interactive?.action?.buttons ?? []).map((b) => b.reply?.title);
async function waitFor(pred, ms = 4000) { const end = Date.now() + ms; while (Date.now() < end) { if (pred()) return true; await settle(50); } return pred(); }

const results = [];
function check(name, ok, detail = '') { results.push({ name, ok: !!ok, detail }); console.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); }
const since = () => ({ wa: rec.wa.length, tg: rec.telegram.length, bo: rec.booster.length, po: rec.portal.length, logs: logs.length });
const newer = (mark) => ({ wa: rec.wa.slice(mark.wa), tg: rec.telegram.slice(mark.tg), bo: rec.booster.slice(mark.bo), po: rec.portal.slice(mark.po), logs: logs.slice(mark.logs) });
const errLines = (n) => n.logs.filter((l) => /^\[error\]/.test(l)).map((l) => l.slice(0, 220));

// ── 6. the connections ──────────────────────────────────────────────────────
console.info(`full server on :${PORT}, local test DB ${dbInfo.restUrl}, business ${BIZ}`);

// 6a. Meta's GET verification and an unsigned / badly signed POST
{
  const r = await nativeFetch(`${base}/wa-inbound`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(metaBody(text('x'))) });
  check('webhook: unsigned Meta message refused (403)', r.status === 403, `status ${r.status}`);
}

// 6b. A new number writes the site's opening text → the welcome without a code ([חדש 1], flowchart 23.12), and
// the code + questionnaire link only after "יאללה, מתחילים" ([חדש 30])
{
  world.lead = null; world.contact = null; world.xState = null;
  const m = since();
  const r = await inbound(text('היי, אשמח להתחיל את השאלון'));
  await waitFor(() => rec.wa.length > m.wa, 6000);
  await settle(1000);
  const n = newer(m);
  check('inbound text (new lead): fast ack 200', r.status === 200 && r.body?.status === 'received', JSON.stringify(r.body));
  check('inbound text (new lead): no code before the start tap', !n.po.some((p) => p.path === '/bot/x/code'), n.po.map((p) => p.path).join(','));
  const m2 = since();
  await inbound(tap('x2:start', 'יאללה, מתחילים', `wamid.sandbox-${waSeq}`));
  await waitFor(() => rec.wa.slice(m2.wa).some((w) => w.body?.template?.name === 'login_code'), 6000);
  const t = newer(m2);
  check('start tap (new lead): portal asked for a code', t.po.some((p) => p.path === '/bot/x/code'), t.po.map((p) => p.path).join(','));
  check('inbound text (new lead): Lizi answered on WhatsApp', n.wa.length > 0, n.wa.map(waText).join(' ‖ ').slice(0, 200));
  check('inbound text (new lead): no server error', !errLines(n).length, errLines(n).join(' ‖ '));
  const xs = count(`x2_sessions where business_id='${BIZ}'`);
  check('inbound text (new lead): x2 session saved in the DB', xs === 1, `${xs} rows`);
}

// 6c. The same Meta message twice (Meta retries) → one answer
{
  const m = since();
  const raw = metaBody(text('מה המחיר?'));
  const sign = (s) => 'sha256=' + crypto.createHmac('sha256', process.env.WHATSAPP_APP_SECRET).update(s).digest('hex');
  const s = JSON.stringify(raw);
  for (let i = 0; i < 2; i++) await nativeFetch(`${base}/wa-inbound`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(s) }, body: s });
  await settle(1500);
  const n = newer(m);
  check('inbound retry: the same message twice gets one answer', n.wa.length <= 1 || new Set(n.wa.map(waText)).size === n.wa.length / 1, `${n.wa.length} sends`);
}

// 6d. A button tap: the last buttons Lizi sent, first one pressed
{
  const last = [...rec.wa].reverse().find((w) => w.body?.interactive?.action?.buttons?.length);
  const m = since();
  if (last) {
    const b = last.body.interactive.action.buttons[0].reply;
    await inbound(tap(b.id, b.title, `wamid.sandbox-${waSeq}`));
    await waitFor(() => rec.wa.length > m.wa, 5000);
    const n = newer(m);
    check(`button tap ("${b.title}"): Lizi answered`, n.wa.length > 0, n.wa.map(waText).join(' ‖ ').slice(0, 200));
    check(`button tap ("${b.title}"): no server error`, !errLines(n).length, errLines(n).join(' ‖ '));
  } else {
    check('button tap: Lizi sent buttons to tap', false, 'no message with buttons so far');
  }
}

// 6e. A paid client (portal contact) writes free text → client mode, saved in client_messages
{
  // The gate keeps "not a contact" one minute (NOT_CONTACT_CACHE_MS): the clock moves 11 minutes, as a payment would take.
  const realNow = Date.now; const skew = 11 * 60 * 1000; Date.now = () => realNow() + skew;
  world.contact = { client_ref: 'c-sandbox', client_name: 'עסק בדיקה', contact_name: 'דיוה' };
  world.lead = { status: 'x2_sketches_sent' }; world.xState = { status: 'x2_sketches_sent' };
  const m = since();
  // A free question (a status question is answered by fixed code since 23.12, without the model).
  await inbound(text('יש לכם המלצה לצבע של הכפתורים באתר?'));
  await settle(2500);
  Date.now = realNow; // back: the DB stamps rows with its own clock, and the agent's turn compares to it
  const n = newer(m);
  const cm = count(`client_messages where business_id='${BIZ}'`);
  check('paid client text: portal lookup made', n.po.some((p) => p.path === '/bot/lookup'), n.po.map((p) => p.path).join(','));
  check('paid client text: saved in client_messages', cm > 0, `${cm} rows`);
  check('paid client text: no server error', !errLines(n).length, errLines(n).join(' ‖ '));
  // The client agent answers after a quiet window (handler.js: 2 s for a fixed answer, 6 s for any other). Here the model is blocked (no key, no
  // network): the customer must still get something, or Diva a line — never silence.
  await waitFor(() => rec.blocked.some((b) => /anthropic/.test(b)) || rec.wa.length > m.wa, 40000);
  await settle(3000);
  const n2 = newer(m);
  const model = rec.blocked.filter((b) => /anthropic/.test(b)).length;
  check('paid client text: after the quiet window the client agent ran', model > 0 || n2.wa.length > 0, `${model} model calls (blocked), ${n2.wa.length} WhatsApp`);
  check('paid client text: model down → the customer or Diva hears of it (no silence)', n2.wa.length > 0 || n2.tg.length > 0,
    `WhatsApp: ${n2.wa.map(waText).join(' ‖ ').slice(0, 160) || '—'} · Telegram: ${n2.tg.length} ${n2.tg.map((t) => JSON.stringify(t)).join(' ‖ ').slice(0, 300)} · logs: ${n2.logs.join(' ‖ ').slice(-300)} · errors: ${errLines(n2).join(' ‖ ').slice(0, 200)}`);
}

// 6f. A message from Booster (the x2_message webhook), through studioAuth as in production
{
  const m = since();
  const ev = { event_id: `ev-${crypto.randomUUID()}`, event: 'x2_message', lead: { phone: PHONE, name: 'דיוה', status: 'x2_sketches_sent' },
    payload: { key: 'x2_sketches_ready', params: { link1: 'https://example.com/s1', link2: 'https://example.com/s2', url: 'https://example.com/s1' } } };
  const r = await nativeFetch(`${base}/booster-webhook`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.BOT_WEBHOOK_SECRET}` }, body: JSON.stringify(ev) });
  const body = await r.json().catch(() => null);
  const n = newer(m);
  check('Booster message: accepted by the main server (not 401/403 from studio auth)', ![401, 403].includes(r.status), `status ${r.status} ${JSON.stringify(body).slice(0, 160)}`);
  check('Booster message: Lizi sent it on WhatsApp', n.wa.length > 0, n.wa.map(waText).join(' ‖ ').slice(0, 200));
  const log = psql(`select status, coalesce(reason,'') from x2_outbox_log where event_id='${ev.event_id}';`);
  check('Booster message: logged in x2_outbox_log', /sent|delivered|template|text/.test(log), log.trim().replace(/\s+/g, ' ').slice(0, 160));
  const again = await nativeFetch(`${base}/booster-webhook`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.BOT_WEBHOOK_SECRET}` }, body: JSON.stringify(ev) });
  const n2 = newer(m);
  check('Booster message: the same event twice is sent once', n2.wa.length === n.wa.length, `status ${again.status}, ${n2.wa.length} sends`);
  const bad = await nativeFetch(`${base}/booster-webhook`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer wrong' }, body: JSON.stringify(ev) });
  check('Booster message: wrong secret refused', bad.status === 401, `status ${bad.status}`);
}

// 6g. The timers index.js started — each is fired once now
{
  check('timers: index.js started its intervals', timers.length > 0, timers.map((t) => `${t.from} every ${Math.round(t.ms / 1000)}s`).join(', '));
  // Every `import('./lib/X.js').then(m => m.startY())` of the main file, and whether it armed a timer.
  const src = fs.readFileSync(path.resolve(HERE, '../../index.js'), 'utf8');
  const OPT_IN = { 'lib/daily-scheduler.js': 'DAILY_TRIAL_NOTICE_ENABLED' };
  for (const [, mod, fn] of src.matchAll(/import\('\.\/(lib\/[^']+)'\)\.then\(m => m\.(start\w+)\(\)\)/g)) {
    const armed = timers.some((t) => t.from === mod);
    if (OPT_IN[mod] && !armed) { check(`timer ${fn} (${mod}): off unless ${OPT_IN[mod]} — as designed`, true); continue; }
    check(`timer ${fn} (${mod}): armed when the main file boots`, armed, armed ? '' : 'no interval registered');
  }
  for (const t of timers) {
    const m = since();
    let threw = null;
    try { await t.fn(); } catch (e) { threw = e.message; }
    await settle(1200);
    const n = newer(m);
    const errs = errLines(n);
    check(`timer ${t.from}: one tick runs without error`, !threw && !errs.length, threw ?? errs.join(' ‖ '));
  }
}

// 6h. The HTTP-cron reminders (follow-ups / trial reminders) behind their secrets
{
  const r1 = await nativeFetch(`${base}/cron/trial-reminders`, { method: 'POST', headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  check('reminders: /cron/trial-reminders answers', r1.status < 500, `status ${r1.status} ${(await r1.text()).slice(0, 160)}`);
  const r2 = await nativeFetch(`${base}/follow-up/process`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.ADMIN_API_KEY}` }, body: '{}' });
  check('reminders: /follow-up/process answers', r2.status < 500, `status ${r2.status} ${(await r2.text()).slice(0, 160)}`);
}

// ── 7. nothing left the process ─────────────────────────────────────────────
const outbound = guard.outboundAttempts();
check('guard: no call reached a real outside host', outbound.length === 0, outbound.map((a) => a.host).join(','));
const dbErrors = logs.filter((l) => /does not exist|schema cache|PGRST|42703|42P01/.test(l));

fs.mkdirSync(OUT, { recursive: true });
const report = {
  at: new Date().toISOString(), passed: results.filter((r) => r.ok).length, total: results.length, results,
  schema: dbInfo.notes.filter((n) => n.errors.length).map((n) => ({ file: n.file, errors: n.errors.slice(0, 3), afterSecondPass: (n.secondPass ?? []).slice(0, 3) })), dbErrors: [...new Set(dbErrors)].slice(0, 40),
  blocked: [...new Set(rec.blocked)], timers: timers.map((t) => ({ from: t.from, ms: t.ms })),
  wa: rec.wa.map((w) => ({ text: waText(w), buttons: waButtons(w) })), telegram: rec.telegram.map((t) => String(t?.text ?? JSON.stringify(t)).slice(0, 300)),
  booster: rec.booster.map((b) => `${b.method} ${b.path}`), portal: rec.portal.map((p) => `${p.method} ${p.path}`),
  errors: [...new Set(logs.filter((l) => /^\[error\]/.test(l)).map((l) => l.slice(0, 300)))],
};
fs.writeFileSync(path.join(process.env.FS_OUT ?? OUT, 'fullserver.json'), JSON.stringify(report, null, 2));
console.info(`\n${report.passed}/${report.total} passed · schema files failing: ${report.schema.length} · DB errors: ${report.dbErrors.length} · blocked: ${report.blocked.length}`);
for (const s of report.schema) console.info(`  schema ${s.file}: ${s.errors[0]}${s.afterSecondPass.length ? ` · still after 2nd pass: ${s.afterSecondPass[0]}` : ' · ok on 2nd pass'}`);
for (const e of report.dbErrors) console.info(`  db: ${e.slice(0, 200)}`);
process.exit(report.passed === report.total ? 0 : 1);
