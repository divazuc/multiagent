// Cases where the three systems do not agree (task ce04ac05), on the real environment (up.mjs): paid by hand vs
// automatically, the portal does not know the phone, the portal lags behind Booster, Booster or the portal does not
// answer, an old or missing x2_sessions row, two leads on one phone, back after a cancel, other phone formats. Each case
// is seeded fresh, one message is sent to the real Lizi, the three DBs are read, and the five rules of the matrix
// (matrix.mjs judge) run on it — plus the case's own expectation. Fixes nothing; records.
//
//   node sandbox/real/mismatch.mjs --groups hand,portal_unknown [--out part-a]   → out/mismatch/<part>.json
//   node sandbox/real/mismatch.mjs --report                                      → out/mismatch.json + mismatch.md
import fs from 'node:fs';
import path from 'node:path';
import { HERE, PORTS, readState } from './config.mjs';
import { judge, COLS } from './matrix.mjs';

const OUT_DIR = path.resolve(HERE, '../out/mismatch');
const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const col = (key) => COLS.find((c) => c.key === key);
const t = (body) => ({ type: 'text', text: { body } });
const list = (id) => ({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: '' } } });
const days = (n) => new Date(Date.now() - n * 864e5).toISOString();

// A case: group, id, label (Hebrew, for the report), truth = the status the rules judge by (what is really so),
// msg = a COLS key or { key, label, msg }, setup(ctx) → seeds, expect(cell) → [why…] for the case's own expectation.
const M = (key) => col(key);
const CASES = [];
const add = (c) => CASES.push(c);

// ── 1. paid by hand (status only, no paid_at) — the matrix has the automatic ones ──
for (const st of ['x2_paid', 'x2_sketches_sent', 'x2_live', 'x2_cancelled']) {
  for (const m of ['hi', 'pay', 'old_button']) {
    add({ group: 'hand', id: `hand-${st}-${m}`, label: `שולם ידנית · ${st}`, truth: st, msg: M(m), setup: ({ seedLead }) => seedLead({ status: st, paid: 'hand' }) });
  }
}
// ── 2. the portal does not know the phone at all (no bridge round) / knows it as a client's contact ──
for (const st of ['x2_sketches_sent', 'x2_live']) {
  for (const m of ['hi', 'free']) {
    add({ group: 'portal_unknown', id: `nosync-${st}-${m}`, label: `הפורטל לא מכיר את הטלפון · ${st}`, truth: st, msg: M(m), setup: ({ seedLead }) => seedLead({ status: st, sync: false }) });
  }
  add({ group: 'portal_unknown', id: `contact-${st}-hi`, label: `הפורטל מכיר כאיש קשר של לקוח · ${st}`, truth: st, msg: M('hi'), setup: ({ seedLead }) => seedLead({ status: st, portalClient: true }) });
}
// ── 3. the portal lags behind Booster: a round at A, then Booster moves to B with no round ──
const lag = (from, to, extra = {}) => async ({ seedLead, sb }) => {
  const s = await seedLead({ status: from });
  await sb.update('leads', `id=eq.${s.leadId}`, { status: to, ...extra });
  return { ...s, status: to, lagFrom: from };
};
add({ group: 'lag', id: 'lag-checkout-paid-hi', label: 'הפורטל מפגר: בפורטל לפני תשלום, בבוסטר שולם', truth: 'x2_paid', msg: M('hi'), setup: lag('x2_checkout', 'x2_paid', { paid_at: days(0), payment_settled: true }) });
add({ group: 'lag', id: 'lag-checkout-paid-claim', label: 'הפורטל מפגר: בפורטל לפני תשלום, בבוסטר שולם', truth: 'x2_paid', msg: M('paid_claim'), setup: lag('x2_checkout', 'x2_paid', { paid_at: days(0), payment_settled: true }) });
add({ group: 'lag', id: 'lag-checkout-paidhand-pay', label: 'הפורטל מפגר: בפורטל לפני תשלום, בבוסטר סומן ידנית', truth: 'x2_paid', msg: M('pay'), setup: lag('x2_checkout', 'x2_paid') });
add({ group: 'lag', id: 'lag-sketches-live-hi', label: 'הפורטל מפגר: בפורטל סקיצות, בבוסטר באוויר', truth: 'x2_live', msg: M('hi'), setup: lag('x2_sketches_sent', 'x2_live') });
add({ group: 'lag', id: 'lag-live-cancelled-hi', label: 'הפורטל מפגר: בפורטל באוויר, בבוסטר בוטל', truth: 'x2_cancelled', msg: M('hi'), setup: lag('x2_live', 'x2_cancelled') });
add({ group: 'lag', id: 'lag-live-cancelled-cancel', label: 'הפורטל מפגר: בפורטל באוויר, בבוסטר בוטל · "לבטל את המנוי"', truth: 'x2_cancelled', msg: { key: 'cancel_tap', label: 'לבטל את המנוי', msg: () => list('x2m:bill:cancel') }, setup: lag('x2_live', 'x2_cancelled'),
  expect: (c) => (c.wa.some((w) => w.buttons.some((b) => b.id === 'x2x:yes')) ? ['הציעה לבטל מנוי שכבר בוטל בבוסטר'] : []) });

// ── 4. Booster or the portal does not answer ──
const confirmedSession = (createdDays = 5) => ({ lizi }) => lizi.psql(`insert into x2_sessions (business_id, phone, created_at, welcome_sent_at, confirmed_at, last_inbound_at)
  values ('${lizi.BIZ}', '0528250088', '${days(createdDays)}', '${days(createdDays)}', '${days(createdDays - 1)}', '${days(1)}');`);
const welcomedSession = (createdDays = 2) => ({ lizi }) => lizi.psql(`insert into x2_sessions (business_id, phone, created_at, welcome_sent_at, last_inbound_at)
  values ('${lizi.BIZ}', '0528250088', '${days(createdDays)}', '${days(createdDays)}', '${days(1)}');`);
add({ group: 'down', id: 'bdown-sketches-nosess-hi', label: 'בוסטר לא עונה · שילם, אין שורה אצל ליזי', truth: 'x2_sketches_sent', msg: M('hi'), down: ['booster'], setup: ({ seedLead }) => seedLead({ status: 'x2_sketches_sent' }) });
add({ group: 'down', id: 'bdown-sketches-confirmed-hi', label: 'בוסטר לא עונה · שילם, יש אישור התחלה אצל ליזי', truth: 'x2_sketches_sent', msg: M('hi'), down: ['booster'], setup: async (c) => { const s = await c.seedLead({ status: 'x2_sketches_sent' }); confirmedSession()(c); return s; } });
add({ group: 'down', id: 'bdown-sketches-confirmed-pay', label: 'בוסטר לא עונה · שילם, יש אישור התחלה אצל ליזי', truth: 'x2_sketches_sent', msg: M('pay'), down: ['booster'], setup: async (c) => { const s = await c.seedLead({ status: 'x2_sketches_sent' }); confirmedSession()(c); return s; } });
add({ group: 'down', id: 'bdown-filling-welcomed-hi', label: 'בוסטר לא עונה · באמצע השאלון, קיבל כבר פתיחה', truth: 'x2_filling', msg: M('hi'), down: ['booster'], setup: async (c) => { const s = await c.seedLead({ status: 'x2_filling' }); welcomedSession()(c); return s; } });
add({ group: 'down', id: 'pdown-sketches-hi', label: 'הפורטל לא עונה · שילם', truth: 'x2_sketches_sent', msg: M('hi'), down: ['portal'], setup: ({ seedLead }) => seedLead({ status: 'x2_sketches_sent' }) });
// [חדש 27] (decisions.md, the flowchart of 23.12): the client gets "יש אצלי תקלה קטנה", the message is tried again after 1,
// 5 and 15 minutes, and only then Diva gets a line with the client's words. glitchRetry runs the three retries of the
// real x2-glitch.js with the portal still down (an explicit `now` to retryGlitches — Date.now is never moved), so R4 is
// judged on what Diva really gets after 15 minutes.
add({ group: 'down', id: 'pdown-live-free', label: 'הפורטל לא עונה · באוויר, שאלה חופשית', truth: 'x2_live', msg: M('free'), down: ['portal'], glitchRetry: true, setup: ({ seedLead }) => seedLead({ status: 'x2_live' }) });
add({ group: 'down', id: 'pdown-contacted-start', label: 'הפורטל לא עונה · ליד חדש לוחץ "יאללה, מתחילים"', truth: 'x2_contacted', msg: M('old_button'), down: ['portal'], setup: async (c) => { const s = await c.seedLead({ status: 'x2_contacted' }); welcomedSession(0)(c); return s; },
  expect: (c) => (c.wa.some((w) => /קוד הכניסה מגיע/.test(w.text)) ? ['הבטיחה קוד שלא נשלח (הפורטל למטה)'] : []) });
add({ group: 'down', id: 'bothdown-live-hi', label: 'בוסטר והפורטל לא עונים · באוויר', truth: 'x2_live', msg: M('hi'), down: ['booster', 'portal'], setup: async (c) => { const s = await c.seedLead({ status: 'x2_live' }); confirmedSession(20)(c); return s; } });

// ── 5. x2_sessions old (past the 30 days) or missing ──
add({ group: 'session', id: 'stale-confirmed-bdown-hi', label: 'שורה ישנה (40 יום) עם אישור, בוסטר לא עונה', truth: 'x2_live', msg: M('hi'), down: ['booster'], setup: async (c) => { const s = await c.seedLead({ status: 'x2_live' }); confirmedSession(40)(c); return s; } });
add({ group: 'session', id: 'stale-confirmed-live-hi', label: 'שורה ישנה (40 יום) עם אישור, בוסטר באוויר', truth: 'x2_live', msg: M('hi'), setup: async (c) => { const s = await c.seedLead({ status: 'x2_live' }); confirmedSession(40)(c); return s; } });
add({ group: 'session', id: 'stale-welcomed-filling-hi', label: 'שורה ישנה (40 יום), באמצע השאלון', truth: 'x2_filling', msg: M('hi'), setup: async (c) => { const s = await c.seedLead({ status: 'x2_filling' }); welcomedSession(40)(c); return s; } });
add({ group: 'session', id: 'confirmed-nolead-hi', label: 'שורה עם אישור, ואין ליד בבוסטר (נמחק)', truth: 'x2_live', msg: M('hi'), setup: async (c) => { await c.clearSeed(); confirmedSession(10)(c); return { status: null }; } });
add({ group: 'session', id: 'nosess-paid-paidclaim', label: 'אין שורה אצל ליזי, שילם · "השלמתי את התשלום"', truth: 'x2_paid', msg: M('paid_claim'), setup: ({ seedLead }) => seedLead({ status: 'x2_paid' }) });

// ── 6. two leads on one phone (Booster answers by the newest) ──
const two = (older, newer, o = {}) => async ({ seedLead }) => {
  const a = await seedLead({ status: older, paid: o.olderPaid });
  const b = await seedLead({ status: newer, clear: false });
  return { ...b, olderLeadId: a.leadId, olderStatus: older, leadIds: [a.leadId, b.leadId] };
};
add({ group: 'two', id: 'two-live-contacted-hi', label: 'שני לידים: ישן באוויר (שילם), חדש ליד חדש', truth: 'x2_live', msg: M('hi'), setup: two('x2_live', 'x2_contacted') });
add({ group: 'two', id: 'two-live-contacted-pay', label: 'שני לידים: ישן באוויר (שילם), חדש ליד חדש', truth: 'x2_live', msg: M('pay'), setup: two('x2_live', 'x2_contacted') });
add({ group: 'two', id: 'two-sketches-filling-hi', label: 'שני לידים: ישן בסקיצות (שילם), חדש באמצע שאלון', truth: 'x2_sketches_sent', msg: M('hi'), setup: two('x2_sketches_sent', 'x2_filling') });
add({ group: 'two', id: 'two-filling-checkout-hi', label: 'שני לידים לפני תשלום: ישן בשאלון, חדש בתשלום', truth: 'x2_checkout', msg: M('hi'), setup: two('x2_filling', 'x2_checkout') });
add({ group: 'two', id: 'two-contacted-live-hi', label: 'שני לידים: ישן ליד חדש, חדש באוויר', truth: 'x2_live', msg: M('hi'), setup: two('x2_contacted', 'x2_live') });

// ── 7. back after a cancel ──
const again = { key: 'restart', label: 'רוצה להתחיל אתר מחדש', msg: () => t('היי, רוצה להתחיל אתר מחדש') };
add({ group: 'returned', id: 'ret-cancelled-restart', label: 'חזר אחרי ביטול', truth: 'x2_cancelled', msg: again, setup: ({ seedLead }) => seedLead({ status: 'x2_cancelled' }) });
add({ group: 'returned', id: 'ret-refund-restart', label: 'חזר אחרי החזר', truth: 'x2_refund', msg: again, setup: ({ seedLead }) => seedLead({ status: 'x2_refund' }) });
add({ group: 'returned', id: 'ret-cancelled-new-contacted-hi', label: 'חזר אחרי ביטול, ונפתח לו ליד חדש בבוסטר', truth: 'x2_contacted', msg: M('hi'), setup: two('x2_cancelled', 'x2_contacted') });
add({ group: 'returned', id: 'ret-closed-hi', label: 'חזר אחרי סגירה', truth: 'x2_closed', msg: M('hi'), setup: ({ seedLead }) => seedLead({ status: 'x2_closed' }) });

// ── 8. the phone in Booster in another format ──
for (const format of ['dashed', 'intl', 'plus', 'spaced']) {
  add({ group: 'format', id: `fmt-${format}-sketches-hi`, label: `טלפון בפורמט ${format} · שילם`, truth: 'x2_sketches_sent', msg: M('hi'), setup: ({ seedLead }) => seedLead({ status: 'x2_sketches_sent', format }) });
  add({ group: 'format', id: `fmt-${format}-filling-hi`, label: `טלפון בפורמט ${format} · באמצע השאלון`, truth: 'x2_filling', msg: M('hi'), setup: ({ seedLead }) => seedLead({ status: 'x2_filling', format }) });
}

// Notes from Booster's own code (lib/express/x2-pull.ts, x2-manual.ts, x2-wa-leads.ts), so a failure reads right:
const NOTE_FORMAT = 'קורה רק אם הטלפון נערך ידנית בבוסטר: שלוש הדרכים שליד נכנס בהן שומרות 05XXXXXXXX';
const NOTE_RETURNING = 'בכוונה בבוסטר: לקוח באוויר או שביטל ומתחיל שוב מקבל ליד חדש (returning_of), וליזי עונה לפי החדש';
const NOTE_MANUAL = 'קורה רק אם דיוה פותחת ליד חדש ידנית לטלפון של לקוח משלם (במשיכה מהשאלון הליד הקיים ממשיך)';
for (const c of CASES) {
  if (c.group === 'format') c.note = NOTE_FORMAT;
  if (/^two-live-contacted/.test(c.id)) { c.note = NOTE_RETURNING; c.ask = true; }
  if (/^two-(sketches-filling|contacted-live|filling-checkout)/.test(c.id)) c.note = NOTE_MANUAL;
}
export { CASES };
const textOfMsg = (m) => m?.text?.body ?? m?.interactive?.button_reply?.title ?? '';

// The case's own checks on top of the five rules (also re-run by --report on what was recorded):
//  stage — a paying client is told the site's stage Booster has (the truth), not a lagging portal's;
//  R4+   — for a free question / voice note, the text Diva gets holds the question itself (a generic line is not it).
const STAGE = { x2_paid: 3, x2_sketching: 3, x2_sketch_review: 3, x2_sketches_sent: 4, x2_revisions: 4, x2_building: 5, x2_live: 6 };
// R4 under [חדש 27]: for a glitchRetry case Diva's line comes after the 15-minute retries, not in the turn itself.
export function glitchRule(cell, rules) {
  const g = cell.glitch;
  if (!g) return rules;
  const q = String(cell.question ?? '').slice(0, 40);
  const ok = g.told && g.toDiva.some((t) => q && t.includes(q));
  return rules.map((r) => (r.rule === 4 && !r.ok && ok ? { ...r, ok: true, why: '', by: '[חדש 27]: השורה לדיוה עם המילים של הלקוח אחרי 15 דקות של ניסיונות' } : r))
    .concat(ok ? [] : [{ rule: '27', ok: false, severity: 'fail', why: g.told ? 'גם אחרי 15 דקות של ניסיונות דיוה לא קיבלה את המילים של הלקוח' : 'ללקוח לא נאמר "יש אצלי תקלה קטנה"' }]);
}
export function ownChecks(cell) {
  const out = [];
  const said = cell.wa.map((w) => w.text).join(' ');
  const m = said.match(/בשלב (\d) מתוך 6/);
  if (m && STAGE[cell.row] && Number(m[1]) !== STAGE[cell.row]) out.push({ rule: 'stage', ok: false, severity: 'fail', why: `נאמר שלב ${m[1]}, ובבוסטר ${cell.row} (שלב ${STAGE[cell.row]})` });
  if (cell.col === 'free') {
    const toDiva = [...cell.tg, ...(cell.notify ?? [])].join(' ');
    if (cell.toDiva && !/גוגל|יומן/.test(toDiva)) out.push({ rule: '4+', ok: false, severity: 'fail', why: 'דיוה קיבלה שורה, אבל בלי השאלה עצמה' });
  }
  return out;
}

// ── run ─────────────────────────────────────────────────────────────────────
async function runBatch() {
  const state = readState();
  if (!state?.pids?.booster) { console.info('real environment is not up — node sandbox/real/up.mjs'); process.exit(1); }
  const { startLizi } = await import('./lizi.mjs');
  const { clearSeed, seedLead, db } = await import('./seed.mjs');
  const { d1 } = await import('./d1.mjs');
  const unhandled = [];
  process.on('unhandledRejection', (e) => unhandled.push(String(e?.message ?? e)));
  const groups = (flag('groups') ?? '').split(',').filter(Boolean);
  const only = (flag('ids') ?? '').split(',').filter(Boolean);
  const cases = CASES.filter((c) => (!groups.length || groups.includes(c.group)) && (!only.length || only.includes(c.id)));
  const part = flag('out') ?? `part-${groups.join('-') || 'all'}`;

  const lizi = await startLizi();
  (await import('../../lib/client-mode/handler.js'))._setDepsForTest({ quietMs: 1500 });
  // "does not answer": a refused connection from Lizi's side, as when the host is down (under lizi.mjs's own fetch).
  const down = new Set();
  const inner = globalThis.fetch;
  const refused = [];
  const notified = [];
  globalThis.fetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input.url ?? String(input));
    const port = Number(u.port);
    if (port === PORTS.booster && /\/api\/bot\/(notify|x2\/question)/.test(u.pathname) && init?.body) notified.push(String(init.body).slice(0, 600));
    if ((down.has('booster') && port === PORTS.booster) || (down.has('portal') && port === PORTS.portal)) {
      refused.push(`${u.port} ${u.pathname}`);
      throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    }
    return inner(input, init);
  };
  const q = (sql) => lizi.psql(`\\pset tuples_only on\n\\pset format unaligned\n${sql}`).trim();
  const tables = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and n_live_tup=0 and relname not in ('businesses','business_profiles');`);
  const resetMemory = async () => {
    const m = (p) => import(`../../lib/${p}`);
    (await m('client-mode/x2-menus.js'))._setDepsForTest({});
    (await m('client-mode/x2-optout.js'))._setDepsForTest({});
    (await m('client-mode/x2-glitch.js'))._setDepsForTest({});
    (await m('client-mode/x2-last-question.js'))._clearForTest();
    (await m('coexistence.js'))._clearInboundForTest();
    (await m('sent-ids.js'))._clearSentIdsForTest();
    (await m('modules/booster.js'))._clearStatusCacheForTest();
  };
  const sb = db();
  const welcome = JSON.parse(fs.readFileSync(path.resolve(HERE, '../out/matrix/welcome.json'), 'utf8')).text;
  const cells = [];

  for (const c of cases) {
    const t0 = Date.now();
    down.clear(); refused.length = 0; notified.length = 0;
    if (tables) lizi.psql(`truncate ${tables} cascade;`);
    const seeded = await c.setup({ seedLead, clearSeed, sb, lizi });
    await lizi.clearGateCache();
    await resetMemory();
    for (const d of c.down ?? []) down.add(d);
    const beforeStatus = seeded?.status ?? null;
    const r = await lizi.turn(c.msg.msg(), { ms: 15000, quiet: 1500 });
    let glitch = null;
    if (c.glitchRetry) {
      const g = await import('../../lib/client-mode/x2-glitch.js');
      const told = r.wa.some((w) => /תקלה קטנה/.test(lizi.waText(w) ?? ''));
      const held = g._pendingForTest().size;
      const m0 = lizi.mark(); const n0 = notified.length;
      const base = Date.now();
      for (const at of g.RETRY_AT_MS) { await g.retryGlitches(base + at + 1000); await lizi.settle(800); }
      const after = lizi.since(m0);
      glitch = { told, held, left: g._pendingForTest().size, waAfter: after.wa.filter((w) => w.method === 'POST').length,
        toDiva: [...after.tg.map((x) => String(x.body?.text ?? '')), ...notified.slice(n0)].map((t) => t.slice(0, 600)) };
    }
    down.clear();
    const ids = seeded?.leadIds ?? (seeded?.leadId ? [seeded.leadId] : []);
    const leads = ids.length ? await sb.select('leads', `select=id,status,paid_at,payment_settled,portal_ref,phone,created_at&id=in.(${ids.join(',')})&order=created_at.asc`) : [];
    const newest = leads.find((l) => l.id === seeded?.leadId) ?? null;
    const portal = d1(`SELECT (SELECT json_extract(state,'$.status') FROM x_state ORDER BY updated_at DESC LIMIT 1) AS x_state_status,
      (SELECT count(*) FROM x_state) AS x_state, (SELECT count(*) FROM directory) AS directory, (SELECT count(*) FROM x_codes) AS x_codes,
      (SELECT count(*) FROM x_leads) AS x_leads, (SELECT count(*) FROM requests) AS requests, (SELECT count(*) FROM x_actions) AS x_actions`)[0] ?? null;
    const sess = q(`select coalesce(json_agg(row_to_json(s)), '[]') from x2_sessions s;`);
    const liziState = (() => { try { return JSON.parse(sess).map((s) => Object.fromEntries(Object.entries(s).filter(([k, v]) => v !== null && v !== false && v !== 0 && k !== 'business_id' && !(Array.isArray(v) && !v.length)))); } catch { return sess.slice(0, 300); } })();
    const wa = r.wa.filter((w) => w.method === 'POST').map((w) => ({ text: lizi.waText(w), buttons: lizi.waButtons(w), template: w.body?.template?.name ?? null }));
    const toDivaBooster = r.bo.filter((b) => /\/api\/bot\/(notify|x2\/question)/.test(b.path) && b.status < 300);
    const cell = {
      group: c.group, id: c.id, label: c.label, row: c.truth, col: c.msg.key, msgLabel: c.msg.label, down: c.down ?? [], ms: Date.now() - t0,
      before: { status: beforeStatus, lagFrom: seeded?.lagFrom ?? null, olderStatus: seeded?.olderStatus ?? null, paid: seeded?.paid ?? null, phone: seeded?.phone ?? null },
      wa, tg: r.tg.map((x) => String(x.body?.text ?? '').slice(0, 300)),
      toDiva: r.tg.length > 0 || toDivaBooster.length > 0, notify: [...notified],
      calls: { portal: r.po.map((p) => `${p.path.split('?')[0]} ${p.status}`), booster: r.bo.map((b) => `${b.method} ${b.path.split('?')[0]} ${b.status}`), refused: [...refused], model: r.model.length, blocked: r.blocked },
      after: { booster: newest && { status: newest.status, paid_at: newest.paid_at, payment_settled: newest.payment_settled, portal_ref: newest.portal_ref }, boosterAll: leads.map((l) => l.status), portal, lizi: liziState },
      errors: lizi.errors(r.logs).map((l) => l.slice(0, 240)),
      ...(glitch ? { glitch, question: c.msg.text ?? textOfMsg(c.msg.msg()) } : {}),
    };
    cell.rules = glitchRule(cell, [...judge(cell, { welcome }), ...ownChecks(cell)]);
    const own = c.expect?.(cell) ?? [];
    if (own.length) cell.rules.push({ rule: 'case', ok: false, why: own.join(' · '), severity: 'fail' });
    cells.push(cell);
    const bad = cell.rules.filter((x) => !x.ok);
    console.info(`${bad.length ? 'FAIL' : 'PASS'}  ${c.id} (${Math.round(cell.ms / 1000)}s) — ${wa.map((w) => w.text).join(' ‖ ').slice(0, 100).replace(/\n/g, ' ')}${bad.length ? ` · ${bad.map((b) => `R${b.rule}: ${b.why}`).join(' · ')}` : ''}`);
  }
  await clearSeed();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, `${part}.json`), JSON.stringify({ at: new Date().toISOString(), commits: state.commits, unhandled, cells }, null, 2));
  console.info(`\n${cells.filter((x) => x.rules.every((y) => y.ok)).length}/${cells.length} cases pass · unhandled: ${unhandled.length} → out/mismatch/${part}.json`);
  await lizi.stop();
  process.exit(0);
}

function report() {
  const parts = fs.readdirSync(OUT_DIR).filter((f) => /^part-.*\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), 'utf8')));
  const order = CASES.map((c) => c.id);
  // A case run again (a later part) replaces the earlier run of it.
  const byId = new Map();
  for (const p of parts.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) for (const c of p.cells) byId.set(c.id, c);
  const cells = [...byId.values()].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const welcome = JSON.parse(fs.readFileSync(path.resolve(HERE, '../out/matrix/welcome.json'), 'utf8')).text;
  for (const c of cells) {
    const def = CASES.find((x) => x.id === c.id);
    const own = c.rules.filter((r) => r.rule === 'case');
    c.rules = [...glitchRule(c, [...judge(c, { welcome }), ...ownChecks(c)]), ...own];
    c.note = def?.note ?? null;
    if (def?.ask) for (const r of c.rules) if (!r.ok) r.severity = 'ask';
  }
  const failed = cells.filter((c) => c.rules.some((r) => !r.ok && r.severity === 'fail'));
  const asked = cells.filter((c) => !failed.includes(c) && c.rules.some((r) => !r.ok));
  const groups = [...new Set(cells.map((c) => c.group))];
  const summary = { at: new Date().toISOString(), commits: parts[0]?.commits, cases: cells.length, pass: cells.length - failed.length - asked.length, fail: failed.length, ask: asked.length,
    byGroup: Object.fromEntries(groups.map((g) => { const x = cells.filter((c) => c.group === g); return [g, { cases: x.length, fail: x.filter((c) => failed.includes(c)).length, ask: x.filter((c) => asked.includes(c)).length }]; })),
    unhandled: parts.flatMap((p) => p.unhandled) };
  fs.writeFileSync(path.resolve(OUT_DIR, '../mismatch.json'), JSON.stringify({ summary, cells }, null, 2));
  const mark = (c) => (c.rules.some((r) => !r.ok && r.severity === 'fail') ? '❌' : c.rules.some((r) => !r.ok) ? '❓' : '✅');
  const lines = [`# מצבים שלא מסתדרים — ${summary.cases} מקרים · ✅ ${summary.pass} · ❌ ${summary.fail} · ❓ ${summary.ask}`, '',
    '| | מקרה | הודעה | ליזי ענתה | כללים |', '|---|---|---|---|---|',
    ...cells.map((c) => `| ${mark(c)} | ${c.label}${c.down.length ? ` (למטה: ${c.down.join('+')})` : ''} | ${c.msgLabel} | ${c.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').replace(/\|/g, '/').slice(0, 140)} | ${c.rules.filter((r) => !r.ok).map((r) => `R${r.rule} ${r.why}`).join(' · ').replace(/\|/g, '/')}${c.note ? ` _(${c.note})_` : ''} |`)];
  fs.writeFileSync(path.resolve(OUT_DIR, '../mismatch.md'), lines.join('\n') + '\n');
  console.info(JSON.stringify(summary, null, 1));
}

if (argv.includes('--report')) report();
else if (argv.includes('--list')) console.info(CASES.map((c) => `${c.group}\t${c.id}`).join('\n'), `\n${CASES.length} cases`);
else if (process.argv[1] && path.basename(process.argv[1]) === 'mismatch.mjs') await runBatch();
