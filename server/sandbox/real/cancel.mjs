// A cancel inside the 30 days and after them, and Diva's "ההחזר בוצע", on the real environment (task 46f0a9d8, part 6
// of b4a6dc92) — a sibling of path.mjs, which already runs one cancel on each side; here every kind of payment:
//   button  — Diva's "שולם" on the lead (the real Booster route: markX2Paid, paid_at, no payment_ref)
//   morning — the payment Morning found (paid_at, first_payment_at, payment_settled, payment_ref of a document)
//   hand    — the status alone (no date at all, the case of 24.12 12:42): never a full refund, whatever the day
// × inside (paid 10 days ago) / after (40 days ago). Each case: "לבטל את המנוי" → the question (with a refund only inside)
// → nothing cancelled before the "כן" → "כן" (and a second tap) → the cancel recorded once in the portal (x_actions) →
// Booster's bridge round pulls it (cancel_kind, cancel_requested_at, x2_refund / x2_cancelled) → a second round: nothing →
// Diva's "ההחזר בוצע" (inside: the message to the client once, x2_lizi_messages x2_refund_done; after: Booster refuses,
// nothing to the client) → the button again → Booster's 10-minute round → "הוראת הקבע בוטלה" → "היי". After every step:
// what Lizi sent, the reply time (the real quiet windows) and the three DBs. Fixes nothing; records.
//
// before-confirm (task 15d8f57f): Diva's "שולם" → the summary with "מאושר, נצא לדרך" → "אני רוצה לבטל את המנוי" typed while
// the summary waits (it was recorded as an addition) → the refund question → the yes → recorded once, the wait closed → a late
// "מאושר, נצא לדרך" starts nothing → the bridge round: x2_refund, the sketch task never queued → "ההחזר בוצע" once.
// after-confirm (task 4c08b70c): Diva's "שולם" → "מאושר, נצא לדרך" (the sketches start) → "אני רוצה לבטל את המנוי" typed
// (on live, client mode off, it got "העברתי לדיוה") → the refund question, as the menu's row → the yes → recorded once → the
// bridge round: x2_refund in Booster.
//
//   node sandbox/real/cancel.mjs [--cases button-inside,button-after,morning-inside,morning-after,hand,before-confirm,after-confirm]
//   → out/cancel-<case>.json + .md, written after each case
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HERE, URLS, readState } from './config.mjs';

const OUT = path.resolve(HERE, '../out');
const ALL = ['button-inside', 'button-after', 'morning-inside', 'morning-after', 'hand', 'before-confirm', 'after-confirm'];
const argv = process.argv.slice(2);
const CASES = (() => { const i = argv.indexOf('--cases'); return i >= 0 ? argv[i + 1].split(',') : ALL; })();
const ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
const Q_URL = /express\/(questionnaire|start)|\/questionnaire/i;
const PAY_URL = /express\/pay|\/pay\b|pay-token|morning|greeninvoice|לתשלום:/i;

const state = readState();
if (!state?.pids?.booster) { console.info('real environment is not up — node sandbox/real/up.mjs'); process.exit(1); }
const { startLizi } = await import('./lizi.mjs');
const { clearSeed, seedLead, syncPortal, db, TAG } = await import('./seed.mjs');
const { d1 } = await import('./d1.mjs');
const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e?.message ?? e)));

const lizi = await startLizi(); // the real quiet windows (2 s / 6 s …): the reply times
const sb = db();
const q = (sql) => lizi.psql(`\\pset tuples_only on\n\\pset format unaligned\n${sql}`).trim();
const tables = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and n_live_tup=0 and relname not in ('businesses','business_profiles');`);
const resetMemory = async () => {
  const m = (p) => import(`../../lib/${p}`);
  (await m('client-mode/x2-menus.js'))._setDepsForTest({});
  (await m('modules/booster.js'))._clearStatusCacheForTest();
  await lizi.clearGateCache();
};
const retry = (fn) => fn().catch((e) => (/fetch failed/.test(e.message) ? new Promise((r) => setTimeout(r, 1000)).then(fn) : Promise.reject(e)));

let leadId = null;
const action = async (name, body = {}) => {
  const r = await fetch(`${URLS.booster}/api/lead-actions/${leadId}/x2`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: name, portal_url: URLS.portal, ...body }), signal: AbortSignal.timeout(90000) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const setLead = (fields) => retry(() => sb.update('leads', `id=eq.${leadId}`, fields));
const round = () => retry(() => syncPortal({ leadIds: [leadId] }));
const tenMinute = async () => {
  const r = await fetch(`${URLS.booster}/api/telegram/engine-check`, { method: 'POST', headers: { authorization: `Bearer ${state.secrets.cronSecret}` }, signal: AbortSignal.timeout(180000) });
  return { status: r.status };
};

async function dbs() {
  const lead = (await retry(() => sb.select('leads', `select=status,paid_at,first_payment_at,payment_ref,cancel_kind,cancel_requested_at,cancel_refund_done_at,cancel_standing_done_at&id=eq.${leadId}`)))[0] ?? null;
  const events = await retry(() => sb.select('lead_events', `select=from_status,to_status,meta&lead_id=eq.${leadId}&order=at`));
  const msgs = await retry(() => sb.select('x2_lizi_messages', `select=event_id,key,status&lead_id=eq.${leadId}&order=created_at`));
  let portal = null;
  try {
    portal = d1(`SELECT (SELECT count(*) FROM x_actions WHERE kind='cancel') AS cancels, (SELECT count(*) FROM x_actions WHERE kind='cancel' AND acked_at IS NULL) AS cancels_open,
      (SELECT json_extract(payload,'$.cancel_kind') FROM x_actions WHERE kind='cancel' ORDER BY created_at DESC LIMIT 1) AS cancel_kind,
      (SELECT json_extract(state,'$.status') FROM x_state ORDER BY updated_at DESC LIMIT 1) AS x_status,
      (SELECT json_extract(state,'$.refund_until') FROM x_state ORDER BY updated_at DESC LIMIT 1) AS refund_until,
      (SELECT count(*) FROM x_state) AS x_rows, (SELECT substr(state, 1, 600) FROM x_state ORDER BY updated_at DESC LIMIT 1) AS x_state`)[0] ?? null;
  } catch (e) { portal = { error: e.message.slice(0, 120) }; }
  let session = null;
  try { session = JSON.parse(q(`select coalesce(json_agg(row_to_json(s)), '[]') from x2_sessions s;`)).map((s) => Object.fromEntries(Object.entries(s).filter(([k, v]) => v !== null && v !== false && v !== 0 && k !== 'business_id' && /_at$|state|status/.test(k))))[0] ?? null; } catch { /* none */ }
  return {
    booster: lead, cancelEvents: events.filter((e) => e.to_status !== e.from_status || e.meta?.cancel_step_done || e.meta?.cancel).map((e) => `${e.from_status}→${e.to_status}${e.meta?.cancel_step_done ? ` done:${e.meta.cancel_step_done}` : ''}`),
    liziMsgs: msgs.map((m) => `${m.key}:${m.status}`), portal, lizi: session,
  };
}

const view = (r) => ({
  firstMs: r.firstMs ?? null,
  wa: r.wa.filter((w) => w.method === 'POST').map((w) => ({ text: lizi.waText(w).slice(0, 400), buttons: lizi.waButtons(w).map((b) => `${b.id}|${b.title}`), template: w.body?.template?.name ?? null })),
  tg: r.tg.map((x) => String(x.body?.text ?? '').slice(0, 240)),
  calls: { portal: r.po.map((p) => `${p.method} ${p.path.split('?')[0]} ${p.status}`), booster: r.bo.map((b) => `${b.method} ${b.path.split('?')[0]} ${b.status}`) },
  errors: lizi.errors(r.logs).map((l) => l.slice(0, 200)),
});
// A step Booster starts: what reached Lizi and the client in the next seconds (none is also an answer here).
async function boosterStep(fn, waitMs = 15000) {
  const m = lizi.mark();
  const t0 = Date.now();
  const res = await fn();
  await lizi.waitFor(() => lizi.rec.wa.length > m.wa || lizi.rec.telegram.length > m.tg, waitMs);
  const firstMs = lizi.rec.wa.length > m.wa ? Date.now() - t0 : null;
  await lizi.settle(2500);
  return { booster: res, ...view(lizi.since(m)), firstMs };
}
const say = async (msg) => view(await lizi.turn(msg, { ms: 40000, quiet: 1500 }));
const list = (id) => ({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: '' } } });
const none = (s) => (s.wa.length ? [`ללקוח יצאה הודעה: ${s.wa.map((w) => w.text).join(' ‖ ').slice(0, 120)}`] : []);
const one = (re, why) => (s) => { const n = s.wa.filter((w) => re.test(w.text)).length; return n === 1 ? [] : [n ? `${why}: ${n} פעמים` : why]; };
const both = (...fs) => (s) => fs.flatMap((f) => f(s));
const REFUND_MSG = /החזר/;

let steps = [];
let current = '';
async function step(name, fn, { expect, noAnswerOk = false } = {}) {
  const t0 = Date.now();
  let s;
  try { s = await fn(); } catch (e) { s = { wa: [], tg: [], calls: { portal: [], booster: [] }, errors: [`harness: ${e.message}`] }; }
  s.after = await dbs();
  const all = JSON.stringify(s.wa);
  s.problems = [
    ...(Q_URL.test(all) || PAY_URL.test(all) ? ['R1 לקוח ששילם קיבל שאלון או קישור תשלום'] : []),
    ...(!noAnswerOk && !s.wa.length ? [s.tg.length ? 'R2 רק דיוה קיבלה, הלקוח לא' : 'R2 אין תשובה ללקוח'] : []),
    ...(s.errors?.filter((e) => /harness/.test(e)) ?? []),
    ...((await expect?.(s)) ?? []),
  ];
  steps.push({ case: current, name, ms: Date.now() - t0, ...s });
  const b = s.after.booster;
  console.info(`${s.problems.length ? 'FAIL' : 'PASS'}  [${current}] ${name} (${s.firstMs != null ? (s.firstMs / 1000).toFixed(1) : '-'}s) — ${s.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').slice(0, 100)}${s.problems.length ? ` · ${s.problems.join(' · ')}` : ''}  {booster:${b?.status ?? '-'} kind:${b?.cancel_kind ?? '-'} portal:${s.after.portal?.x_status ?? '-'} cancels:${s.after.portal?.cancels ?? '-'}}`);
  return s;
}

// The sketch task of the lead's project, and Booster's confirm (x2-start.ts): never confirmed, never queued.
async function sketchState() {
  const l = (await retry(() => sb.select('leads', `select=project_id,x2_confirm_asked_at,x2_confirmed_at,sketch_due_at&id=eq.${leadId}`)))[0] ?? {};
  const tasks = l.project_id ? await retry(() => sb.select('tasks', `select=agent_status,status&project_id=eq.${l.project_id}`)) : [];
  return { ...l, tasks: tasks.map((t) => `${t.status}/${t.agent_status}`) };
}
const notStarted = async () => {
  const k = await sketchState();
  // sketch_due_at is set when Booster opens the held project (x2-project.ts), before any confirm: not a start.
  return [...(k.x2_confirmed_at ? [`בבוסטר x2_confirmed_at ${k.x2_confirmed_at}`] : []),
    ...(k.tasks.some((t) => /queued|running/.test(t)) ? [`משימת הסקיצות בתור: ${k.tasks.join(', ')}`] : [])];
};

async function runBefore(c) {
  const s = await seedLead({ status: 'x2_checkout', paid: 'none', sync: false });
  leadId = s.leadId;
  await setLead({ required_missing: [], materials_completed_at: new Date().toISOString() });
  if (tables) lizi.psql(`truncate ${tables} cascade;`);
  await resetMemory();
  const pre = await dbs();
  await step('0. דיוה מסמנת "שולם" → הסיכום עם "מאושר, נצא לדרך"', () => boosterStep(() => action('paid')), { expect: (st) => [
    ...(st.booster?.status === 200 ? [] : [`בוסטר ${st.booster?.status}`]),
    // Outside the 24 hours (the seeded lead never wrote) it is the template x2_paid_confirm, with the same two buttons.
    ...(st.wa.some((w) => w.buttons.some((b) => b.startsWith('x2p:go|')) || /^x2_paid_confirm/.test(w.template ?? '')) ? [] : ['אין כפתור "מאושר, נצא לדרך"']),
    ...(st.after.lizi?.confirm_wait_at ? [] : ['ליזי לא מחכה לאישור (confirm_wait_at)']),
  ] });
  await round(); // the portal gets the client's state (paid now: inside the 30 days)
  await resetMemory();
  console.info(`  [${c}] booster ${JSON.stringify((await dbs()).booster)} · sketch ${JSON.stringify(await sketchState())}`);
  await step('1. "אני רוצה לבטל את המנוי" בזמן ההמתנה → שאלת ההחזר', () => say(lizi.text('אני רוצה לבטל את המנוי')), { expect: async (st) => [
    ...(st.wa.some((w) => /הוספתי/.test(w.text)) ? ['נרשם כתוספת ("הוספתי")'] : []),
    ...(st.calls.booster.some((x) => /\/x2\/start/.test(x)) ? ['נשלח לבוסטר כתוספת'] : []),
    ...(st.wa.flatMap((w) => w.buttons).some((b) => b === 'x2x:yes|כן, לבטל ולקבל החזר') ? [] : ['אין שאלת ההחזר עם "כן, לבטל ולקבל החזר"']),
    ...(st.after.lizi?.confirm_wait_at ? [] : ['ההמתנה נסגרה לפני ה"כן"']),
    ...(Number(st.after.portal?.cancels ?? 0) === 0 ? [] : ['נרשם ביטול לפני ה"כן"']),
  ] });
  await step('2. "כן, לבטל ולקבל החזר"', () => say(lizi.tap('x2x:yes', 'כן, לבטל ולקבל החזר')), { expect: (st) => [
    ...(st.calls.portal.some((x) => /x\/cancel-request 200/.test(x)) ? [] : ['הביטול לא נרשם בפורטל']),
    ...(Number(st.after.portal?.cancels ?? 0) === 1 ? [] : [`בפורטל ${st.after.portal?.cancels ?? 0} ביטולים`]),
    ...(st.after.portal?.cancel_kind === 'refund' ? [] : [`בפורטל cancel_kind ${st.after.portal?.cancel_kind}`]),
    ...(st.wa.some((w) => REFUND_MSG.test(w.text)) ? [] : ['לא יצא נוסח ההחזר']),
    ...(st.after.lizi?.confirm_wait_at ? ['ההמתנה לאישור לא נסגרה (confirm_wait_at)'] : []),
  ] });
  await step('3. לחיצה מאוחרת על "מאושר, נצא לדרך"', () => say(lizi.tap('x2p:go', 'מאושר, נצא לדרך')), { expect: async (st) => [
    ...(st.wa.some((w) => /סקיצות|48 שעות/.test(w.text)) ? [`הובטחו סקיצות: ${st.wa.map((w) => w.text).join(' ‖ ').slice(0, 120)}`] : []),
    ...(st.calls.booster.some((x) => /\/x2\/start/.test(x)) ? ['נשלח אישור לבוסטר'] : []),
    ...(await notStarted()),
  ] });
  await step('4. סבב הגשר: בוסטר מושך את הביטול', () => boosterStep(round, 6000), { noAnswerOk: true, expect: async (st) => {
    const b = st.after.booster;
    return [...none(st), ...(b?.cancel_kind === 'refund' ? [] : [`cancel_kind ${b?.cancel_kind}`]), ...(b?.status === 'x2_refund' ? [] : [`בבוסטר ${b?.status}`]),
      ...(Number(st.after.portal?.cancels_open ?? 1) === 0 ? [] : ['הביטול בפורטל לא אושר (acked)']), ...(await notStarted())];
  } });
  await resetMemory();
  await step('5. דיוה מסמנת "ההחזר בוצע"', () => boosterStep(() => action('cancel_refund_done')), { expect: both(one(REFUND_MSG, 'לא נשלחה הודעת ההחזר'), (st) => [
    ...(st.booster?.status === 200 ? [] : [`בוסטר ${st.booster?.status}`]),
    ...(st.after.liziMsgs.filter((m) => /^x2_refund_done:sent/.test(m)).length === 1 ? [] : [`x2_lizi_messages: ${st.after.liziMsgs.join(', ')}`])]) });
  await step('6. "ההחזר בוצע" שוב', () => boosterStep(() => action('cancel_refund_done'), 6000), { noAnswerOk: true, expect: both(none, (st) => (st.booster?.status === 409 ? [] : [`בוסטר ${st.booster?.status}`])) });
  await step('7. הסבב של 10 הדקות: אין תזכורת על הסיכום ואין הודעת החזר שנייה', () => boosterStep(tenMinute, 6000), { noAnswerOk: true, expect: async (st) => [...none(st),
    ...(st.after.liziMsgs.filter((m) => /^x2_refund_done/.test(m)).length === 1 ? [] : [`x2_lizi_messages: ${st.after.liziMsgs.join(', ')}`]), ...(await notStarted())] });
  return finish(c, pre);
}

async function runAfter(c) {
  const s = await seedLead({ status: 'x2_checkout', paid: 'none', sync: false });
  leadId = s.leadId;
  await setLead({ required_missing: [], materials_completed_at: new Date().toISOString() });
  if (tables) lizi.psql(`truncate ${tables} cascade;`);
  await resetMemory();
  const pre = await dbs();
  await step('0. דיוה מסמנת "שולם" → הסיכום עם "מאושר, נצא לדרך"', () => boosterStep(() => action('paid')), { expect: (st) => [
    ...(st.booster?.status === 200 ? [] : [`בוסטר ${st.booster?.status}`]),
    ...(st.after.lizi?.confirm_wait_at ? [] : ['ליזי לא מחכה לאישור (confirm_wait_at)']),
  ] });
  await step('1. "מאושר, נצא לדרך" → הסקיצות מתחילות', () => say(lizi.tap('x2p:go', 'מאושר, נצא לדרך')), { expect: async (st) => {
    const k = await sketchState();
    return [...(k.x2_confirmed_at ? [] : ['בבוסטר אין x2_confirmed_at']), ...(st.after.lizi?.confirm_wait_at ? ['ההמתנה לאישור לא נסגרה'] : [])];
  } });
  await round(); // the portal gets the client's state after the confirm (inside the 30 days)
  await resetMemory();
  console.info(`  [${c}] booster ${JSON.stringify((await dbs()).booster)} · sketch ${JSON.stringify(await sketchState())}`);
  await step('2. "אני רוצה לבטל את המנוי" אחרי האישור → שאלת ההחזר', () => say(lizi.text('אני רוצה לבטל את המנוי')), { expect: (st) => [
    ...(st.wa.some((w) => /העברתי לדיוה/.test(w.text)) ? ['"העברתי לדיוה" במקום שאלת ההחזר'] : []),
    ...(st.wa.flatMap((w) => w.buttons).some((b) => b === 'x2x:yes|כן, לבטל ולקבל החזר') ? [] : ['אין שאלת ההחזר עם "כן, לבטל ולקבל החזר"']),
    ...(st.tg.length ? [`דיוה קיבלה שורה: ${st.tg.join(' ‖ ').slice(0, 120)}`] : []),
    ...(Number(st.after.portal?.cancels ?? 0) === 0 ? [] : ['נרשם ביטול לפני ה"כן"']),
  ] });
  await step('3. "כן, לבטל ולקבל החזר"', () => say(lizi.tap('x2x:yes', 'כן, לבטל ולקבל החזר')), { expect: (st) => [
    ...(st.calls.portal.some((x) => /x\/cancel-request 200/.test(x)) ? [] : ['הביטול לא נרשם בפורטל']),
    ...(Number(st.after.portal?.cancels ?? 0) === 1 ? [] : [`בפורטל ${st.after.portal?.cancels ?? 0} ביטולים`]),
    ...(st.after.portal?.cancel_kind === 'refund' ? [] : [`בפורטל cancel_kind ${st.after.portal?.cancel_kind}`]),
    ...(st.wa.some((w) => REFUND_MSG.test(w.text)) ? [] : ['לא יצא נוסח ההחזר']),
  ] });
  await step('4. סבב הגשר: בוסטר מושך את הביטול → x2_refund', () => boosterStep(round, 6000), { noAnswerOk: true, expect: (st) => {
    const b = st.after.booster;
    return [...none(st), ...(b?.cancel_kind === 'refund' ? [] : [`cancel_kind ${b?.cancel_kind}`]), ...(b?.status === 'x2_refund' ? [] : [`בבוסטר ${b?.status}`]),
      ...(Number(st.after.portal?.cancels_open ?? 1) === 0 ? [] : ['הביטול בפורטל לא אושר (acked)'])];
  } });
  return finish(c, pre);
}

async function runCase(c) {
  current = c;
  steps = [];
  if (c === 'before-confirm') return runBefore(c);
  if (c === 'after-confirm') return runAfter(c);
  const [kind, side] = c === 'hand' ? ['hand', 'inside'] : c.split('-');
  const refund = kind !== 'hand' && side === 'inside';
  const days = side === 'inside' ? 10 : 40;

  // The lead: paid as this kind leaves it, the site live, the paid date `days` back on both sides.
  if (kind === 'button') {
    const s = await seedLead({ status: 'x2_checkout', paid: 'none', sync: false });
    leadId = s.leadId;
    await setLead({ required_missing: [], materials_completed_at: new Date().toISOString() });
    const m = lizi.mark();
    const r = await action('paid');
    if (r.status !== 200) throw new Error(`Diva's "שולם": ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
    await lizi.waitFor(() => lizi.rec.wa.length > m.wa, 15000); // "התשלום התקבל" reaches Lizi before her rows are cleared
    await lizi.settle(2000);
    const row = (await sb.select('leads', `select=first_payment_at,join_day&id=eq.${leadId}`))[0];
    const day = Math.min(28, Number(new Date(ago(days)).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' }).slice(8, 10)));
    await setLead({ status: 'x2_live', paid_at: ago(days), ...(row?.first_payment_at ? { first_payment_at: ago(days) } : {}), ...(row?.join_day != null ? { join_day: day } : {}) });
  } else {
    const s = await seedLead({ status: 'x2_live', paid: kind === 'morning' ? 'auto' : 'hand', sync: false });
    leadId = s.leadId;
    if (kind === 'morning') await setLead({ paid_at: ago(days), first_payment_at: ago(days), payment_ref: `PWTEST-doc-${Date.now()}` });
  }
  await round(); // the portal gets the site's state and the refund date Booster computes (lead-view.ts refundUntil)
  if (tables) lizi.psql(`truncate ${tables} cascade;`);
  await resetMemory();
  const pre = await dbs();
  console.info(`  [${c}] booster ${JSON.stringify(pre.booster)} · portal ${JSON.stringify(pre.portal)}`);

  if (kind === 'hand') {
    // No payment date anywhere: the end of the paid period is not known — to Diva as before (x2-cancel.js, "unknown dates"),
    // never a refund, nothing recorded; Diva cancels by hand. Then nothing for Booster's buttons to do.
    await step('1. "לבטל את המנוי" בתפריט החיובים → לדיוה', () => say(list('x2m:bill:cancel')), { expect: (s) => [
      ...(s.wa.some((w) => /העברתי לדיוה/.test(w.text)) ? [] : ['לא "העברתי לדיוה"']),
      ...(s.wa.some((w) => w.buttons.some((x) => x.startsWith('x2x:'))) || s.wa.some((w) => REFUND_MSG.test(w.text)) ? ['הוצעה שאלת ביטול או החזר בלי תאריך ידוע'] : []),
      ...(s.calls.booster.some((c) => /\/api\/bot\/notify 200/.test(c)) ? [] : ['אין שורה לדיוה (notify)']),
      ...(Number(s.after.portal?.cancels ?? 0) === 0 && s.after.booster?.status === 'x2_live' ? [] : ['נרשם ביטול']),
    ] });
    await step('2. דיוה מסמנת "ההחזר בוצע" (אין ביטול רשום)', () => boosterStep(() => action('cancel_refund_done'), 6000), { noAnswerOk: true, expect: both(none, (s) => (s.booster?.status === 409 ? [] : [`בוסטר ${s.booster?.status}`])) });
    await step('3. "היי"', () => say(lizi.text('היי')), { expect: (s) => (s.wa.some((w) => /נעים מאוד/.test(w.text)) ? ['קיבל שוב את הודעת הפתיחה'] : []) });
    return finish(c, pre);
  }
  await step('1. "לבטל את המנוי" בתפריט החיובים', () => say(list('x2m:bill:cancel')), { expect: (s) => {
    const yes = s.wa.flatMap((w) => w.buttons).find((b) => b.startsWith('x2x:yes|'));
    if (!yes) return ['אין שאלת אישור לביטול'];
    const offered = /החזר/.test(yes);
    return refund && !offered ? ['בתוך 30 יום ולא הוצע החזר'] : !refund && offered ? [`${kind === 'hand' ? 'סומן ידנית בלי תאריך' : 'אחרי 30 יום'} והוצע החזר`] : [];
  } });
  await step('2. לפני ה"כן" לא בוטל כלום', async () => ({ wa: [], tg: [], calls: { portal: [], booster: [] }, errors: [] }), { noAnswerOk: true,
    expect: (s) => [...(s.after.booster?.status === 'x2_live' && !s.after.booster?.cancel_requested_at ? [] : [`בבוסטר ${s.after.booster?.status} / ${s.after.booster?.cancel_requested_at}`]),
      ...(Number(s.after.portal?.cancels ?? 0) === 0 ? [] : ['בפורטל כבר נרשם ביטול'])] });
  const yesTitle = refund ? 'כן, לבטל ולקבל החזר' : 'כן, לבטל';
  const yesTap = lizi.tap('x2x:yes', yesTitle); // the same WhatsApp message under both taps (one context id)
  await step(`3. "${yesTitle}"`, () => say(yesTap), { expect: (s) => [
    ...(s.calls.portal.some((p) => /x\/cancel-request 200/.test(p)) ? [] : ['הביטול לא נרשם בפורטל']),
    ...(Number(s.after.portal?.cancels ?? 0) === 1 ? [] : [`בפורטל ${s.after.portal?.cancels ?? 0} ביטולים`]),
    ...(s.after.portal?.cancel_kind === (refund ? 'refund' : 'regular') ? [] : [`בפורטל cancel_kind ${s.after.portal?.cancel_kind}`]),
  ] });
  await step('4. לחיצה שנייה על אותו כפתור', () => say(yesTap), { noAnswerOk: true, expect: (s) => [
    ...(Number(s.after.portal?.cancels ?? 0) === 1 ? [] : [`בפורטל ${s.after.portal?.cancels} ביטולים`]),
    ...(s.wa.length > 1 ? ['יותר מהודעה אחת'] : []),
  ] });
  await step('5. סבב הגשר: בוסטר מושך את הביטול', () => boosterStep(round, 6000), { noAnswerOk: true, expect: both(none, (s) => {
    const b = s.after.booster;
    return [...(b?.cancel_kind === (refund ? 'refund' : 'regular') ? [] : [`cancel_kind ${b?.cancel_kind}`]),
      ...(b?.cancel_requested_at ? [] : ['אין cancel_requested_at']),
      ...(b?.status === (refund ? 'x2_refund' : 'x2_cancelled') ? [] : [`בבוסטר ${b?.status}`]),
      ...(Number(s.after.portal?.cancels_open ?? 1) === 0 ? [] : ['הביטול בפורטל לא אושר (acked)'])];
  }) });
  // The personal area learns it too (x2-portal-state.ts pushes the state after it pulls the actions): its x_state shows the
  // notice status, and the round itself says ok.
  const r6 = steps[steps.length - 1]?.booster?.body?.area ?? null;
  await step('5b. הפורטל יודע על הביטול', async () => ({ wa: [], tg: [], calls: { portal: [], booster: [] }, errors: [] }), { noAnswerOk: true,
    expect: (s) => [...(s.after.portal?.x_status === (refund ? 'x2_refund' : 'x2_cancelled') ? [] : [`בפורטל עדיין ${s.after.portal?.x_status}`]),
      ...(r6?.ok === false ? [`סבב הגשר של בוסטר נכשל: ${r6.error}`] : [])] });
  await step('5c. לקוח אחר, פעיל: הפורטל ממשיך להתעדכן אחרי הביטול', otherClient, { noAnswerOk: true, expect: (s) => s.other?.problems ?? ['harness: no result'] });
  await step('6. סבב גשר שני', () => boosterStep(round, 6000), { noAnswerOk: true, expect: both(none, (s) => (s.after.cancelEvents.filter((e) => /→x2_(refund|cancelled)/.test(e)).length === 1 ? [] : [`מעברי ביטול בבוסטר: ${s.after.cancelEvents.join(', ')}`])) });
  await resetMemory();
  await step('7. דיוה מסמנת "ההחזר בוצע"', () => boosterStep(() => action('cancel_refund_done')), refund
    ? { expect: both(one(REFUND_MSG, 'לא נשלחה הודעת ההחזר'), (s) => [...(s.booster?.status === 200 ? [] : [`בוסטר ${s.booster?.status}`]),
      ...(s.after.liziMsgs.filter((m) => /^x2_refund_done:sent/.test(m)).length === 1 ? [] : [`x2_lizi_messages: ${s.after.liziMsgs.join(', ')}`])]) }
    : { noAnswerOk: true, expect: both(none, (s) => (s.booster?.status === 409 ? [] : [`בוסטר ענה ${s.booster?.status} ולא 409`])) });
  await step('8. "ההחזר בוצע" שוב', () => boosterStep(() => action('cancel_refund_done'), 6000), { noAnswerOk: true, expect: both(none, (s) => (s.booster?.status === 409 ? [] : [`בוסטר ${s.booster?.status}`])) });
  await step('9. הסבב של 10 הדקות', () => boosterStep(tenMinute, 6000), { noAnswerOk: true, expect: both(none, (s) => (s.after.liziMsgs.filter((m) => /^x2_refund_done/.test(m)).length === (refund ? 1 : 0) ? [] : [`x2_lizi_messages: ${s.after.liziMsgs.join(', ')}`])) });
  await step('10. דיוה מסמנת "הוראת הקבע בוטלה"', () => boosterStep(() => action('cancel_standing_done'), 6000), { noAnswerOk: true, expect: both(none, (s) => (s.booster?.status === 200 && s.after.booster?.cancel_standing_done_at ? [] : [`בוסטר ${s.booster?.status}`])) });
  await round(); await resetMemory();
  await step('11. אחרי הביטול, "היי"', () => say(lizi.text('היי')), { expect: (s) => (s.wa.some((w) => /נעים מאוד/.test(w.text)) ? ['קיבל שוב את הודעת הפתיחה'] : []) });
  return finish(c, pre);
}

// Booster 20104bc (27.12): one lead in a notice status (a refund or a cancel) stopped every client's portal state — the round
// read lead_events.created_at (the column is `at`) and returned before any PUT. While this case's lead is in its notice
// status: another express client, live (on Diva's own phone — the portal keys x_state by the lead), joins the bridge round,
// then moves (x2_building → x2_live) and a second round must push the move. Then he is removed from Booster and from the
// local portal (its x_state row and Booster's sent mark), so Lizi's phone lookup reads this case's lead again.
async function otherClient() {
  const sb = db();
  const xs = (ref) => d1(`SELECT json_extract(state,'$.status') AS status, updated_at FROM x_state WHERE lead_ref='${ref}'`)[0] ?? null;
  const problems = [];
  const a = (await retry(() => sb.select('leads', `select=status&id=eq.${leadId}`)))[0]?.status;
  if (!['x2_refund', 'x2_cancelled'].includes(a)) problems.push(`הליד של המקרה ב-${a}, ולא בסטטוס הודעה — הבדיקה לא בודקת את הליקוי`);
  const other = await retry(() => sb.insert('leads', {
    client_ref: `x2:${TAG}:other-${crypto.randomUUID()}`, track: 'express2', source: 'express2_whatsapp', status: 'x2_building',
    name: 'PWTEST lizi-real other', phone: '0528250088', email: 'other-pwtest@example.com', package_id: 'x2_landing',
    questionnaire: { businessName: 'PWTEST other' }, required_missing: [],
    paid_at: ago(5), first_payment_at: ago(5), payment_settled: true, created_at: ago(60),
  }));
  try {
    const r1 = await retry(() => syncPortal({ leadIds: [leadId, other.id] }));
    const s1 = xs(other.id);
    if (r1.body?.area?.ok === false) problems.push(`סבב הגשר נכשל: ${r1.body.area.error}`);
    if (s1?.status !== 'x2_building') problems.push(`הלקוח האחר בפורטל: ${s1?.status ?? 'אין מצב'} (צריך x2_building)`);
    await retry(() => sb.update('leads', `id=eq.${other.id}`, { status: 'x2_live' }));
    await new Promise((r) => setTimeout(r, 1100)); // updated_at is in seconds
    const r2 = await retry(() => syncPortal({ leadIds: [leadId, other.id] }));
    const s2 = xs(other.id);
    if (r2.body?.area?.ok === false) problems.push(`סבב הגשר השני נכשל: ${r2.body.area.error}`);
    if (s2?.status !== 'x2_live') problems.push(`אחרי המעבר, הלקוח האחר בפורטל: ${s2?.status ?? 'אין מצב'} (צריך x2_live)`);
    else if (!(Number(s2.updated_at) > Number(s1?.updated_at ?? 0))) problems.push('המצב של הלקוח האחר לא התעדכן');
    const sa = xs(leadId);
    if (sa?.status !== a) problems.push(`הליד של המקרה בפורטל: ${sa?.status ?? 'אין מצב'} (בבוסטר ${a})`);
    return { wa: [], tg: [], calls: { portal: [], booster: [] }, errors: [], other: { problems, leadStatus: a, first: s1, second: s2, area: [r1.body?.area ?? null, r2.body?.area ?? null] } };
  } finally {
    await retry(() => sb.remove('portal_bridge_sent', `key=eq.x2state:${other.id}`)).catch(() => null);
    await retry(() => sb.remove('leads', `id=eq.${other.id}`)).catch(() => null);
    d1(`DELETE FROM x_state WHERE lead_ref='${other.id}'`);
  }
}

function finish(c, pre) {
  fs.mkdirSync(OUT, { recursive: true });
  const fail = steps.filter((s) => s.problems.length).length;
  fs.writeFileSync(path.join(OUT, `cancel-${c}.json`), JSON.stringify({ at: new Date().toISOString(), case: c, commits: state.commits, pre, fail, steps, unhandled }, null, 2));
  const md = [`# ביטול — ${c} · ${steps.length - fail}/${steps.length}`, '', '| | צעד | תשובה (שנ\') | ליזי שלחה | בוסטר | פורטל | בעיות |', '|---|---|---|---|---|---|---|',
    ...steps.map((s) => `| ${s.problems.length ? '❌' : '✅'} | ${s.name} | ${s.firstMs != null ? (s.firstMs / 1000).toFixed(1) : '-'} | ${s.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').replace(/\|/g, '/').slice(0, 160)} | ${s.after.booster?.status ?? '-'} ${s.after.booster?.cancel_kind ?? ''} · ${s.after.liziMsgs.join(' ')} | ${s.after.portal?.x_status ?? '-'} · ביטולים ${s.after.portal?.cancels ?? '-'} | ${s.problems.join(' · ').replace(/\|/g, '/')} |`)];
  fs.writeFileSync(path.join(OUT, `cancel-${c}.md`), md.join('\n') + '\n');
  console.info(`HQ_REAL cancel ${c} · ${steps.length - fail}/${steps.length}`);
  return fail;
}

let failed = 0;
for (const c of CASES) {
  try { failed += await runCase(c); } catch (e) { failed++; console.info(`HARNESS STOP [${c}] ${e.message}`); }
}
await clearSeed().catch(() => null);
await lizi.stop();
console.info(`HQ_REAL cancel · cases ${CASES.join(',')} · failed steps ${failed} · unhandled ${unhandled.length}`);
process.exit(failed ? 1 : 0);
