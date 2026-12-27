// The payment found by itself in Morning, on the real environment (task 55476c78, part 2 of b4a6dc92). A sibling of path.mjs.
//
// Booster finds an express payment only in Morning (lib/express/x2-pay-detect.ts sweepX2Payments: the 10-minute round
// /api/telegram/engine-check, and Lizi's "check now" POST /api/bot/x2/pay-check → payCheckX2). On a local DB it never
// reads Morning (`skipped: 'local_db'`), and the harness has no Morning key. So:
//   • a LOCAL Morning: an HTTP server of this process on 127.0.0.1:REAL_MORNING_PORT (3096) that answers
//     POST /documents/search with documents in the shape of the real search (type 320, status 1, ILS, client.phone,
//     client.emails, creationDate in seconds) — no call ever goes to the real Morning, and the egress guard stays on;
//   • a swap point in the scratch clone of Booster only (never in its repo): while this script runs, a local DB reads that
//     server through the real mapping (lib/morning.ts toClientDoc, exported for it) with the body and paging of
//     morningClientDocsPaged. The patch is put back as it was when the script ends.
// Then the real round / the real pay-check route move the lead (markX2Paid → openX2Project → liziAfterPaid → Lizi).
// After every step: what Lizi sent, and the three DBs (Booster's lead, project, sketch task and events; the portal's
// x_state; Lizi's x2_sessions). Writes the result after every case.
//
//   node sandbox/real/pay-detect.mjs [--case auto|claim-first|claim-after|all]   → out/pay-detect.json + pay-detect.md
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { HERE, URLS, BOOSTER_DIR, readState } from './config.mjs';

const OUT = path.resolve(HERE, '../out');
const argv = process.argv.slice(2);
const only = (() => { const i = argv.indexOf('--case'); return i >= 0 ? argv[i + 1] : 'all'; })();
const MORNING_PORT = Number(process.env.REAL_MORNING_PORT ?? 3096);
const state = readState();
if (!state?.pids?.booster) { console.info('real environment is not up — node sandbox/real/up.mjs'); process.exit(1); }

// ── the local Morning ───────────────────────────────────────────────────────
const morning = { docs: [], calls: [] };
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = null;
    try { body = JSON.parse(raw); } catch { /* recorded as null */ }
    morning.calls.push({ at: Date.now(), method: req.method, path: req.url, body });
    if (req.method !== 'POST' || req.url !== '/documents/search') { res.writeHead(404).end('{}'); return; }
    const types = Array.isArray(body?.type) ? body.type : [];
    const from = String(body?.fromDate ?? '');
    const page = Number(body?.page ?? 1);
    const size = Number(body?.pageSize ?? 100);
    const items = morning.docs.filter((d) => types.includes(d.type) && (!from || d.documentDate >= from)).slice((page - 1) * size, page * size);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ total: items.length, page, pageSize: size, pages: 1, items }));
  });
});
await new Promise((r, j) => server.once('error', j).listen(MORNING_PORT, '127.0.0.1', r));

// ── the swap point in the scratch clone (put back at the end) ────────────────
const MORNING_TS = path.join(BOOSTER_DIR, 'lib', 'morning.ts');
const DETECT_TS = path.join(BOOSTER_DIR, 'lib', 'express', 'x2-pay-detect.ts');
const orig = { morning: fs.readFileSync(MORNING_TS, 'utf8'), detect: fs.readFileSync(DETECT_TS, 'utf8') };
const MARK = 'LIZI-REAL-SANDBOX';
const GATE = "if (!opts.morning && isLocalDb()) return { checked: 0, paid: [], unclear: [], skipped: 'local_db' }";
if (!orig.morning.includes('const toClientDoc = (d: any): MorningClientDoc =>') || !orig.detect.includes(GATE)) {
  server.close();
  console.info('HQ_PAYDETECT FAIL · Booster\'s pay-detect code changed: the swap point does not fit (x2-pay-detect.ts / morning.ts)');
  process.exit(1);
}
const sandboxReader = `
// ${MARK} (sandbox/real/pay-detect.mjs — the scratch clone only, put back when it ends): a local DB reads the harness's
// local Morning, with the body and paging of morningClientDocsPaged and the real mapping (toClientDoc).
const sandboxMorning: PayMorning = async fromDate => {
  const docs: MorningClientDoc[] = []
  for (let page = 1; page <= 3; page++) {
    const res = await fetch('http://127.0.0.1:${MORNING_PORT}/documents/search', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: RECEIPT_TYPES, fromDate, pageSize: 100, page }), signal: AbortSignal.timeout(8000) })
    if (!res.ok) throw new Error('sandbox morning ' + res.status)
    const items = ((await res.json()) as any).items ?? []
    docs.push(...items.map(toClientDoc))
    if (items.length < 100) return { docs, complete: true }
  }
  return { docs, complete: false }
}
`;
const patched = {
  morning: orig.morning.replace('const toClientDoc = (d: any): MorningClientDoc =>', 'export const toClientDoc = (d: any): MorningClientDoc =>'),
  detect: orig.detect
    .replace("import { RECEIPT_TYPES, isDocCancelled, morningClientDocsPaged, type MorningClientDoc } from '@/lib/morning'",
      "import { RECEIPT_TYPES, isDocCancelled, morningClientDocsPaged, toClientDoc, type MorningClientDoc } from '@/lib/morning'")
    .replace(/(const realMorning: PayMorning = fromDate => morningClientDocsPaged\(null, RECEIPT_TYPES, fromDate, 3\)\r?\n)/, (m) => `${m}${sandboxReader}`)
    .replace(GATE, `if (!opts.morning && isLocalDb()) opts = { ...opts, morning: sandboxMorning } // ${MARK}`),
};
if (!patched.detect.includes('sandboxMorning: PayMorning') || !patched.detect.includes('toClientDoc, type')) {
  server.close();
  console.info('HQ_PAYDETECT FAIL · the swap point did not apply');
  process.exit(1);
}
const restore = () => { fs.writeFileSync(MORNING_TS, orig.morning); fs.writeFileSync(DETECT_TS, orig.detect); };
fs.writeFileSync(MORNING_TS, patched.morning);
fs.writeFileSync(DETECT_TS, patched.detect);
process.on('exit', restore);

// ── Lizi and the DBs ────────────────────────────────────────────────────────
const { startLizi } = await import('./lizi.mjs');
const { clearSeed, seedLead, syncPortal, db } = await import('./seed.mjs');
const { d1 } = await import('./d1.mjs');
const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e?.message ?? e)));
const lizi = await startLizi();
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
const setLead = (fields) => retry(() => sb.update('leads', `id=eq.${leadId}`, fields));
const round = () => retry(() => syncPortal({ leadIds: leadId ? [leadId] : [] }));
// Booster's own 10-minute round (booster-cron in production): every sweep of it, sweepX2Payments among them.
async function engineRound() {
  const r = await fetch(`${URLS.booster}/api/telegram/engine-check`, { method: 'POST', headers: { authorization: `Bearer ${state.secrets.cronSecret}` }, signal: AbortSignal.timeout(180000) });
  const body = await r.json().catch(() => null);
  return { status: r.status, expressPayments: body?.expressPayments ?? null, expressWork: body?.expressWork ? 'ran' : null };
}

// The Morning document, in the shape of the real search (a 320 of the landing package, 199 + 18% VAT = 234.82).
const DOC_GROSS = 234.82;
let docSeq = 0;
function morningDoc({ phone = '052-825-0088', emails = ['pwtest-lizi-real@example.com'], amount = DOC_GROSS, currency = 'ILS', at = Date.now() } = {}) {
  docSeq += 1;
  const day = new Date(at).toISOString().slice(0, 10);
  return {
    id: `pwtest-morning-${Date.now().toString(36)}-${docSeq}`, number: String(40000 + docSeq), type: 320, status: 1, lang: 'he',
    currency, vatType: 0, amount, amountDueVat: Math.round(amount / 1.18 * 100) / 100, amountOpened: 0,
    documentDate: day, creationDate: Math.floor(at / 1000), description: 'מנוי חודשי · דף נחיתה',
    client: { id: `pwtest-client-${docSeq}`, name: 'PWTEST lizi-real', phone, emails, email: emails[0] ?? null },
    income: [{ description: 'מנוי חודשי · דף נחיתה', price: 199, quantity: 1, currency: 'ILS', vatType: 0 }],
    payment: [{ date: day, type: 3, price: amount, currency: 'ILS' }],
  };
}

// The three DBs, for the checks.
async function dbs() {
  const lead = leadId ? (await sb.select('leads', `select=id,status,paid_at,payment_ref,payment_settled,project_id,sketch_clock_start_at,x2_confirm_asked_at,x2_confirmed_at&id=eq.${leadId}`))[0] ?? null : null;
  const projects = lead?.project_id ? await sb.select('projects', `select=id,name,status&id=eq.${lead.project_id}`) : [];
  const tasks = lead?.project_id ? await sb.select('tasks', `select=id,name,status,agent_status&project_id=eq.${lead.project_id}`) : [];
  const events = leadId ? await sb.select('lead_events', `select=from_status,to_status,meta&lead_id=eq.${leadId}`) : [];
  const portal = d1(`SELECT (SELECT json_extract(state,'$.status') FROM x_state ORDER BY updated_at DESC LIMIT 1) AS x_state_status, (SELECT count(*) FROM x_state) AS x_state`)[0] ?? null;
  let session = null;
  try { session = JSON.parse(q(`select coalesce(json_agg(json_build_object('pay_claim_at', pay_claim_at, 'pay_link_at', pay_link_at)), '[]') from x2_sessions;`))[0] ?? null; } catch { /* no row */ }
  return {
    booster: lead, projects: projects.length, tasks: tasks.map((t) => `${t.name} · ${t.status}${t.agent_status ? ` · ${t.agent_status}` : ''}`),
    paidEvents: events.filter((e) => e.to_status === 'x2_paid' && e.from_status !== 'x2_paid').map((e) => e.meta?.by ?? '?'), portal, lizi: session,
  };
}
const view = (r) => ({
  firstMs: r.firstMs ?? null,
  wa: r.wa.filter((w) => w.method === 'POST').map((w) => ({ text: lizi.waText(w).slice(0, 400), buttons: lizi.waButtons(w).map((b) => `${b.id}|${b.title}`),
    // a template's quick replies (their payloads, in order): the buttons of x2_paid_confirm outside the 24 hours
    templateButtons: (w.body?.template?.components ?? []).filter((c) => c.type === 'button' && c.sub_type === 'quick_reply').map((c) => c.parameters?.[0]?.payload) })),
  tg: r.tg.map((x) => String(x.body?.text ?? '').slice(0, 240)),
  calls: { portal: r.po.map((p) => `${p.method} ${p.path.split('?')[0]} ${p.status}`), booster: r.bo.map((b) => `${b.method} ${b.path.split('?')[0]} ${b.status}`) },
  errors: lizi.errors(r.logs).map((l) => l.slice(0, 200)),
});
const say = async (msg) => view(await lizi.turn(msg, { ms: 40000, quiet: 1500 }));
// A step Booster starts (its round): the time from the round's call to Lizi's first message.
async function boosterStep(fn, { waitMs = 30000, expectMessage = true } = {}) {
  const m = lizi.mark();
  const t0 = Date.now();
  const res = await fn();
  if (expectMessage) await lizi.waitFor(() => lizi.rec.wa.length > m.wa || lizi.rec.telegram.length > m.tg, waitMs);
  const firstMs = lizi.rec.wa.length > m.wa ? Date.now() - t0 : null;
  await lizi.settle(2500);
  return { booster: res, ...view(lizi.since(m)), firstMs };
}

// The messages of one case so far: "התשלום התקבל" with the summary is Booster's x2_paid through Lizi (liziAfterPaid).
let caseWa = [];
// Outside the 24 hours it is the approved template x2_paid_confirm (x2-lizi.ts), inside it the message with the summary.
const SUMMARY = /התשלום התקבל[\s\S]*זה מה שיש לי על|^\[template x2_paid_confirm/;
const PAY_URL = /express\/pay|\/pay\b|pay-token|morning|greeninvoice|לתשלום:/i;
const steps = [];
let current = '';
async function step(name, fn, expect = () => []) {
  const t0 = Date.now();
  let s;
  try { s = await fn(); } catch (e) { s = { wa: [], tg: [], calls: { portal: [], booster: [] }, errors: [`harness: ${e.message}`] }; }
  s.after = await dbs();
  caseWa.push(...s.wa);
  s.problems = [...(s.errors ?? []).filter((e) => e.startsWith('harness')), ...expect(s)];
  steps.push({ case: current, name, ms: Date.now() - t0, ...s });
  const b = s.after.booster;
  console.info(`${s.problems.length ? 'FAIL' : 'PASS'}  [${current}] ${name} (${Math.round((Date.now() - t0) / 1000)}s${s.firstMs != null ? `, reply ${(s.firstMs / 1000).toFixed(1)}s` : ''}) — ${s.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').slice(0, 110)}${s.problems.length ? ` · ${s.problems.join(' · ')}` : ''}  {booster:${b?.status ?? '-'} ref:${b?.payment_ref ? 'yes' : '-'} projects:${s.after.projects} tasks:${s.after.tasks.length} portal:${s.after.portal?.x_state_status ?? '-'}}`);
  return s;
}

// The checks of "paid by Morning", once the payment was found.
const paidOnce = (docId) => (s) => {
  const out = [];
  const b = s.after.booster;
  if (b?.status !== 'x2_paid') out.push(`בבוסטר ${b?.status ?? 'אין ליד'}, ולא x2_paid`);
  if (!b?.paid_at) out.push('אין paid_at');
  if (b?.payment_ref !== docId) out.push(`payment_ref ${b?.payment_ref ?? 'ריק'}, ולא המסמך ${docId}`);
  if (s.after.paidEvents.length !== 1 || s.after.paidEvents[0] !== 'morning') out.push(`אירועי תשלום: ${JSON.stringify(s.after.paidEvents)} (צריך אחד, by morning)`);
  if (s.after.projects !== 1) out.push(`פרויקטים: ${s.after.projects} (צריך 1)`);
  if (s.after.tasks.length !== 1) out.push(`משימות בפרויקט: ${s.after.tasks.length} (צריך 1: הסקיצות)`);
  const summaries = caseWa.filter((w) => SUMMARY.test(w.text)).length;
  if (summaries !== 1) out.push(`"התשלום התקבל" עם הסיכום יצא ${summaries} פעמים (צריך 1)`);
  if (caseWa.some((w) => PAY_URL.test(w.text) || w.buttons.some((x) => x.startsWith('x2:paylink|')))) out.push('R1 לקוח ששילם קיבל קישור לתשלום');
  return out;
};
const notPaid = (s) => (s.after.booster?.status === 'x2_checkout' && !s.after.booster?.paid_at ? [] : [`הליד זז ל-${s.after.booster?.status} לפני שיש מסמך`]);

// One lead at checkout, as the questionnaire's end and the pay page leave it (x2-pull.ts: checkout_at = the trip to the page).
async function freshLead({ withChat = true } = {}) {
  leadId = null;
  morning.docs = [];
  caseWa = [];
  await clearSeed();
  if (tables) lizi.psql(`truncate ${tables} cascade;`);
  const seeded = await seedLead({ status: 'x2_checkout', clear: false, shape: 'plain' });
  leadId = seeded.leadId;
  await setLead({ required_missing: [], materials_completed_at: new Date().toISOString(), checkout_at: new Date(Date.now() - 2 * 60e3).toISOString() });
  await round();
  await resetMemory();
  // As on live: the client asked Lizi for the payment link, so the 24 hours are open.
  if (withChat) await step('0. "אני רוצה לשלם" (לפני התשלום)', () => say(lizi.text('אני רוצה לשלם')), notPaid);
  caseWa = []; // the pay link above is before the payment: the checks count from here
}
const searched = (from) => morning.calls.slice(from).filter((c) => c.path === '/documents/search');
const searchedRight = (from) => () => {
  const c = searched(from);
  if (!c.length) return ['בוסטר לא חיפש במורנינג'];
  return c.every((x) => JSON.stringify(x.body?.type) === '[400,320]' && /^\d{4}-\d{2}-\d{2}$/.test(x.body?.fromDate ?? '')) ? [] : [`חיפוש לא צפוי: ${JSON.stringify(c[0].body)}`];
};
const and = (...fs) => (s) => fs.flatMap((f) => f(s));

const CASES = {
  // A. The 10-minute round finds it, nobody said anything.
  async auto() {
    await freshLead();
    const doc = morningDoc();
    // Another client's payment of the same amount in the same hour: fits no lead, so it holds nothing.
    morning.docs = [doc, morningDoc({ phone: '03-0000000', emails: ['other-pwtest@example.com'] })];
    let c0 = morning.calls.length;
    await step('1. הסבב של בוסטר מוצא את המסמך → "התשלום התקבל"', () => boosterStep(() => engineRound()), and(paidOnce(doc.id), searchedRight(c0),
      (s) => (s.after.tasks.some((t) => /WAITING_CLIENT/.test(t)) ? [] : [`משימת הסקיצות לא מחכה לאישור: ${s.after.tasks.join(', ')}`])));
    await round(); await resetMemory();
    c0 = morning.calls.length;
    await step('2. הסבב שוב (אותו מסמך) → כלום', () => boosterStep(() => engineRound(), { waitMs: 8000 }), and(paidOnce(doc.id), (s) => (s.wa.length ? [`נשלחה הודעה שנייה: ${s.wa[0].text.slice(0, 60)}`] : [])));
    await step('3. הפורטל אחרי סבב הגשר', async () => ({ wa: [], tg: [], calls: { portal: [], booster: [] }, errors: [] }), (s) => (/paid|sketch/.test(String(s.after.portal?.x_state_status)) ? [] : [`בפורטל ${s.after.portal?.x_state_status ?? 'אין מצב'}`]));
    await step('4. "השלמתי את התשלום" אחרי שזוהה', () => say(lizi.text('השלמתי את התשלום')), and(paidOnce(doc.id), (s) => (s.wa.length ? [] : ['אין תשובה ללקוח'])));
    await step('5. "מאושר, נצא לדרך" → משימת הסקיצות בתור', () => say(lizi.tap('x2p:go', 'מאושר, נצא לדרך')), and(paidOnce(doc.id),
      (s) => (s.wa.some((w) => /48/.test(w.text)) ? [] : ['אין "תוך 48 שעות"']),
      (s) => (s.after.booster?.x2_confirmed_at ? [] : ['האישור לא נרשם בבוסטר (x2_confirmed_at)']),
      (s) => (s.after.tasks.length === 1 && /queued/.test(s.after.tasks[0]) ? [] : [`משימת הסקיצות: ${s.after.tasks.join(', ') || 'אין'}`])));
    await step('6. הסבב שוב אחרי האישור → עדיין פרויקט אחד ומשימה אחת', () => boosterStep(() => engineRound(), { waitMs: 8000 }), and(paidOnce(doc.id), (s) => (s.wa.length ? [`נשלחה הודעה: ${s.wa[0].text.slice(0, 60)}`] : [])));
  },
  // A2. The same, for a client who has not written in 24 hours: the approved template instead of the message.
  async 'auto-quiet'() {
    await freshLead({ withChat: false });
    const doc = morningDoc();
    morning.docs = [doc];
    await step('1. הסבב מוצא את המסמך, בלי שיחה ב-24 השעות → התבנית', () => boosterStep(() => engineRound()), and(paidOnce(doc.id), (s) => (s.wa.some((w) => /^\[template x2_paid_confirm/.test(w.text)) ? [] : ['לא יצאה התבנית x2_paid_confirm']),
      (s) => (s.wa.some((w) => JSON.stringify(w.templateButtons) === '["x2p:go","x2p:more"]') ? [] : [`כפתורי התבנית: ${JSON.stringify(s.wa.map((w) => w.templateButtons))} (צריך "מאושר, נצא לדרך" ו"רוצים להוסיף משהו")`]),
      (s) => (s.after.tasks.some((t) => /WAITING_CLIENT/.test(t)) ? [] : [`משימת הסקיצות לא מחכה לאישור: ${s.after.tasks.join(', ')}`])));
    await step('2. הסבב שוב → כלום', () => boosterStep(() => engineRound(), { waitMs: 8000 }), and(paidOnce(doc.id), (s) => (s.wa.length ? [`נשלחה הודעה שנייה: ${s.wa[0].text.slice(0, 60)}`] : [])));
    await round(); await resetMemory();
    // A quick reply of a template arrives as type "button" with its payload (not an interactive button_reply).
    const tplTap = { type: 'button', button: { payload: 'x2p:go', text: 'מאושר, נצא לדרך' }, context: { id: `wamid.real-${lizi.rec.wa.length}` } };
    await step('3. "מאושר, נצא לדרך" מהתבנית → משימת הסקיצות בתור', () => say(tplTap), and(paidOnce(doc.id),
      (s) => (s.wa.some((w) => /48/.test(w.text)) ? [] : ['אין "תוך 48 שעות"']),
      (s) => (s.after.booster?.x2_confirmed_at ? [] : ['האישור לא נרשם בבוסטר (x2_confirmed_at)']),
      (s) => (s.after.tasks.length === 1 && /queued/.test(s.after.tasks[0]) ? [] : [`משימת הסקיצות: ${s.after.tasks.join(', ') || 'אין'}`])));
  },
  // B. "השלמתי את התשלום" before the document exists, then it appears.
  async 'claim-first'() {
    await freshLead();
    let c0 = morning.calls.length;
    await step('1. "השלמתי את התשלום" לפני שיש מסמך → "אני בודקת"', () => say(lizi.text('השלמתי את התשלום')), and(notPaid, searchedRight(c0),
      (s) => (s.wa.some((w) => /אני בודקת/.test(w.text)) ? [] : ['אין "אני בודקת שהתשלום נקלט"']),
      (s) => (s.after.lizi?.pay_claim_at ? [] : ['pay_claim_at לא נרשם אצל ליזי'])));
    const doc = morningDoc();
    morning.docs = [doc];
    c0 = morning.calls.length;
    // Nobody writes: Lizi's own minute check (x2-paycheck.js, at 1 and 3 minutes) asks Booster again.
    await step('2. המסמך מופיע → הבדיקה של ליזי מוצאת → "התשלום התקבל"', async () => {
      const m = lizi.mark();
      const t0 = Date.now();
      await lizi.waitFor(() => lizi.rec.wa.slice(m.wa).some((w) => SUMMARY.test(lizi.waText(w))), 260000);
      const firstMs = lizi.rec.wa.length > m.wa ? Date.now() - t0 : null;
      await lizi.settle(3000);
      return { ...view(lizi.since(m)), firstMs };
    }, and(paidOnce(doc.id), searchedRight(c0),
      (s) => (s.wa.some((w) => /התשלום עדיין לא נקלט/.test(w.text)) ? ['יצא "התשלום עדיין לא נקלט"'] : []),
      (s) => (s.after.lizi?.pay_claim_at ? ['pay_claim_at לא נוקה'] : [])));
    await round(); await resetMemory();
    await step('3. הסבב של בוסטר אחרי זה → כלום', () => boosterStep(() => engineRound(), { waitMs: 8000 }), and(paidOnce(doc.id), (s) => (s.wa.length ? [`נשלחה הודעה שנייה: ${s.wa[0].text.slice(0, 60)}`] : [])));
    // The minute checks are over: nothing more for 70 s (no "לא נקלט" after the payment).
    await step('4. עוד דקה של שקט → כלום', async () => { const m = lizi.mark(); await lizi.settle(70000); return view(lizi.since(m)); },
      and(paidOnce(doc.id), (s) => (s.wa.length ? [`נשלחה הודעה: ${s.wa[0].text.slice(0, 60)}`] : [])));
  },
  // C. The document is there, then "השלמתי את התשלום" (before Booster's round).
  async 'claim-after'() {
    await freshLead();
    const doc = morningDoc();
    morning.docs = [doc];
    const c0 = morning.calls.length;
    await step('1. יש מסמך, "השלמתי את התשלום" → בוסטר בודק עכשיו → "התשלום התקבל"', async () => {
      const r = await say(lizi.text('השלמתי את התשלום'));
      // Booster's x2_paid comes through the webhook while the turn runs, or right after it.
      const m = lizi.mark();
      if (!caseWa.concat(r.wa).some((w) => SUMMARY.test(w.text))) await lizi.waitFor(() => lizi.rec.wa.slice(m.wa).some((w) => SUMMARY.test(lizi.waText(w))), 20000);
      await lizi.settle(2500);
      const late = view(lizi.since(m));
      return { ...r, wa: [...r.wa, ...late.wa], tg: [...r.tg, ...late.tg] };
    }, and(paidOnce(doc.id), searchedRight(c0),
      (s) => (s.wa.filter((w) => /התשלום התקבל/.test(w.text)).length > 1 ? [`הלקוח קיבל "התשלום התקבל" ${s.wa.filter((w) => /התשלום התקבל/.test(w.text)).length} פעמים`] : [])));
    await round(); await resetMemory();
    await step('2. הסבב של בוסטר אחרי זה → כלום', () => boosterStep(() => engineRound(), { waitMs: 8000 }), and(paidOnce(doc.id), (s) => (s.wa.length ? [`נשלחה הודעה שנייה: ${s.wa[0].text.slice(0, 60)}`] : [])));
  },
};

fs.mkdirSync(OUT, { recursive: true });
const OUT_JSON = path.join(OUT, 'pay-detect.json');
const saved = (() => { try { return JSON.parse(fs.readFileSync(OUT_JSON, 'utf8')); } catch { return { cases: {} }; } })();
function write() {
  const cases = { ...saved.cases };
  for (const c of new Set(steps.map((s) => s.case))) cases[c] = { at: new Date().toISOString(), steps: steps.filter((s) => s.case === c) };
  fs.writeFileSync(OUT_JSON, JSON.stringify({ commits: state.commits, unhandled, cases }, null, 2));
  const all = Object.values(cases).flatMap((c) => c.steps);
  const md = [`# תשלום שמזוהה לבד ממורנינג — ${all.length} צעדים · ❌ ${all.filter((s) => s.problems.length).length}`, '',
    '| | מקרה | צעד | תשובה (שנ\') | ליזי שלחה | בוסטר | פרויקט / משימה | פורטל | בעיות |', '|---|---|---|---|---|---|---|---|---|',
    ...all.map((s) => `| ${s.problems.length ? '❌' : '✅'} | ${s.case} | ${s.name} | ${s.firstMs != null ? (s.firstMs / 1000).toFixed(1) : '-'} | ${s.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').replace(/\|/g, '/').slice(0, 140)} | ${s.after?.booster?.status ?? '-'}${s.after?.booster?.payment_ref ? ' · ref' : ''} | ${s.after?.projects ?? 0} / ${(s.after?.tasks ?? []).join(', ').replace(/\|/g, '/')} | ${s.after?.portal?.x_state_status ?? '-'} | ${s.problems.join(' · ').replace(/\|/g, '/')} |`)];
  fs.writeFileSync(path.join(OUT, 'pay-detect.md'), md.join('\n') + '\n');
}
try {
  for (const name of only === 'all' ? Object.keys(CASES) : [only]) {
    current = name;
    if (!CASES[name]) throw new Error(`unknown case ${name}`);
    try { await CASES[name](); } catch (e) { steps.push({ case: name, name: 'harness stopped', problems: [`harness: ${e.message}`], wa: [], tg: [], calls: {}, errors: [String(e.stack ?? e).slice(0, 400)], after: {} }); console.info(`HARNESS STOP [${name}] ${e.message}`); }
    write();
  }
} finally {
  restore();
  await clearSeed().catch(() => null);
  server.close();
}
const fails = steps.filter((s) => s.problems.length).length;
console.info(`\n${steps.length - fails}/${steps.length} steps pass · morning searches: ${morning.calls.length} · unhandled: ${unhandled.length} → out/pay-detect.json`);
console.info(`HQ_PAYDETECT ${fails || unhandled.length ? 'FAIL' : 'PASS'}`);
await lizi.stop();
process.exit(0);
