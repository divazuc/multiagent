// One full path on the real environment (task ce04ac05): the first message … the cancel, inside the 30 days and after
// them. One lead moves through every step; Diva's own Booster buttons are pressed on the real Booster route
// (POST /api/lead-actions/<id>/x2: paid, sketches_approve, site_ready, cancel_refund_done — local requests pass its guard),
// so "התשלום התקבל", "הסקיצות מוכנות" and "האתר מוכן" go Booster → Lizi for real. What Booster does only with Morning, the
// sketch site or a cron (the questionnaire's answers, a sketch address that answers, "באוויר") is written to its lead row
// as that code would leave it, then one bridge round. After every step: what Lizi sent, and the three DBs.
// Fixes nothing; records.
//
//   node sandbox/real/path.mjs [--variant inside|after|both]   → out/path.json + path.md
import fs from 'node:fs';
import path from 'node:path';
import { HERE, URLS, readState } from './config.mjs';

const OUT = path.resolve(HERE, '../out');
const argv = process.argv.slice(2);
const variant = (() => { const i = argv.indexOf('--variant'); return i >= 0 ? argv[i + 1] : 'both'; })();
const days = (n) => new Date(Date.now() - n * 864e5).toISOString();
const Q_URL = /express\/(questionnaire|start)|\/questionnaire/i;
const PAY_URL = /express\/pay|\/pay\b|pay-token|morning|greeninvoice|לתשלום:/i;

const state = readState();
if (!state?.pids?.booster) { console.info('real environment is not up — node sandbox/real/up.mjs'); process.exit(1); }
const { startLizi } = await import('./lizi.mjs');
const { clearSeed, seedLead, syncPortal, db } = await import('./seed.mjs');
const { d1 } = await import('./d1.mjs');
const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e?.message ?? e)));

const lizi = await startLizi();
// REAL_QUIET=on: the client agent's real quiet windows (2 s / 6 s / 15 s / 30 s, 64bdb9c3) — for the reply times; default 1.5 s.
const REAL_QUIET = process.env.REAL_QUIET === 'on';
if (!REAL_QUIET) (await import('../../lib/client-mode/handler.js'))._setDepsForTest({ quietMs: 1500 });
const sb = db();
const q = (sql) => lizi.psql(`\\pset tuples_only on\n\\pset format unaligned\n${sql}`).trim();
const tables = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and n_live_tup=0 and relname not in ('businesses','business_profiles');`);
const resetMemory = async () => {
  const m = (p) => import(`../../lib/${p}`);
  (await m('client-mode/x2-menus.js'))._setDepsForTest({});
  (await m('modules/booster.js'))._clearStatusCacheForTest();
  await lizi.clearGateCache();
};
// The portal's site state is cached 10 minutes in Lizi (x2-menus.js); after Booster moves, a client sees the new state on
// live only when that cache ran out — here it is emptied after each Booster step, the same as waiting it out.

let leadId = null;
const action = async (name, body = {}) => {
  const r = await fetch(`${URLS.booster}/api/lead-actions/${leadId}/x2`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: name, portal_url: URLS.portal, ...body }), signal: AbortSignal.timeout(90000) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const setLead = (fields) => retry(() => sb.update('leads', `id=eq.${leadId}`, fields));
// One retry on a dropped connection (next dev closes idle keep-alive sockets; the local gateway too).
const retry = (fn) => fn().catch((e) => (/fetch failed/.test(e.message) ? new Promise((r) => setTimeout(r, 1000)).then(fn) : Promise.reject(e)));
const round = () => retry(() => syncPortal({ leadIds: leadId ? [leadId] : [] }));

async function dbs() {
  let lead = null;
  if (leadId) {
    lead = (await sb.select('leads', `select=*&id=eq.${leadId}`))[0] ?? null;
    if (lead) lead = Object.fromEntries(Object.entries(lead).filter(([k, v]) => v !== null && /^(status|paid_at|payment_settled|portal_ref|opted_out_at)$|^x2_|cancel|refund|confirm|sketch|site/i.test(k) && !(Array.isArray(v) && !v.length) && typeof v !== 'object'));
  }
  const all = await sb.select('leads', `select=id,status,source&client_ref=like.x2:pwtest-lizi-real:*`);
  const portal = d1(`SELECT (SELECT json_extract(state,'$.status') FROM x_state ORDER BY updated_at DESC LIMIT 1) AS x_state_status,
    (SELECT json_extract(state,'$.refund_until') FROM x_state ORDER BY updated_at DESC LIMIT 1) AS refund_until,
    (SELECT count(*) FROM x_state) AS x_state, (SELECT count(*) FROM x_codes) AS x_codes, (SELECT count(*) FROM x_leads) AS x_leads,
    (SELECT count(*) FROM x_drafts) AS x_drafts, (SELECT count(*) FROM requests) AS requests, (SELECT count(*) FROM x_actions) AS x_actions`)[0] ?? null;
  const sess = q(`select coalesce(json_agg(row_to_json(s)), '[]') from x2_sessions s;`);
  let liziRow = null;
  try { liziRow = JSON.parse(sess).map((s) => Object.fromEntries(Object.entries(s).filter(([k, v]) => v !== null && v !== false && v !== 0 && k !== 'business_id')))[0] ?? null; } catch { liziRow = sess.slice(0, 200); }
  return { booster: lead, boosterLeads: all.length, portal, lizi: liziRow };
}

// What Lizi sent since a mark, and the calls she made.
const view = (r) => ({
  firstMs: r.firstMs ?? null,
  wa: r.wa.filter((w) => w.method === 'POST').map((w) => ({ text: lizi.waText(w).slice(0, 400), buttons: lizi.waButtons(w).map((b) => `${b.id}|${b.title}`), template: w.body?.template?.name ?? null })),
  tg: r.tg.map((x) => String(x.body?.text ?? '').slice(0, 240)),
  calls: { portal: r.po.map((p) => `${p.method} ${p.path.split('?')[0]} ${p.status}`), booster: r.bo.map((b) => `${b.method} ${b.path.split('?')[0]} ${b.status}`) },
  errors: lizi.errors(r.logs).map((l) => l.slice(0, 200)),
});
// A step Booster starts (one of Diva's buttons): wait for Lizi's message to the client.
async function boosterStep(fn) {
  const m = lizi.mark();
  const res = await fn();
  await lizi.waitFor(() => lizi.rec.wa.length > m.wa || lizi.rec.telegram.length > m.tg, 20000);
  await lizi.settle(2500);
  return { booster: res, ...view(lizi.since(m)) };
}
const say = async (msg) => view(await lizi.turn(msg, { ms: REAL_QUIET ? 40000 : 15000, quiet: 1500 }));
const tap = (id, title = '') => lizi.tap(id, title);
const list = (id) => ({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: '' } } });

// The checks on one step: the five rules where they apply, and the step's own expectation.
function check(s, { paid, expect }) {
  const out = [];
  const all = JSON.stringify(s.wa);
  const gotQ = Q_URL.test(all) || s.wa.some((w) => w.buttons.some((b) => b.startsWith('x2:start|'))) || s.calls.portal.some((p) => /\/bot\/x\/code/.test(p));
  const gotPay = PAY_URL.test(all) || s.wa.some((w) => w.buttons.some((b) => b.startsWith('x2:paylink|')));
  if (paid && (gotQ || gotPay)) out.push(`R1 לקוח ששילם קיבל ${[gotQ && 'שאלון/קוד', gotPay && 'קישור תשלום'].filter(Boolean).join(' + ')}`);
  if (!s.wa.length) out.push(`R2 ${s.tg.length ? 'רק דיוה קיבלה, הלקוח לא' : 'אין תשובה ללקוח'}`);
  for (const e of expect?.(s) ?? []) out.push(e);
  return out;
}

const steps = [];
async function step(name, fn, opts = {}) {
  const t0 = Date.now();
  let s;
  try { s = await fn(); } catch (e) { s = { wa: [], tg: [], calls: { portal: [], booster: [] }, errors: [`harness: ${e.message}`] }; }
  s.after = await dbs();
  s.problems = opts.noCheck ? [] : check(s, opts);
  steps.push({ variant: current, name, ms: Date.now() - t0, ...s });
  console.info(`${s.problems.length ? 'FAIL' : 'PASS'}  [${current}] ${name} (${Math.round((Date.now() - t0) / 1000)}s) — ${s.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').slice(0, 110)}${s.problems.length ? ` · ${s.problems.join(' · ')}` : ''}  {booster:${s.after.booster?.status ?? '-'} portal:${s.after.portal?.x_state_status ?? '-'}}`);
  return s;
}
const has = (re, why) => (s) => (s.wa.some((w) => re.test(w.text)) ? [] : [why]);
const statusIs = (st) => (s) => (s.after.booster?.status === st ? [] : [`בבוסטר ${s.after.booster?.status ?? 'אין ליד'}, ולא ${st}`]);
const both = (...fs) => (s) => fs.flatMap((f) => f(s));
let current = '';

async function fullPath(v) {
  current = v;
  leadId = null;
  await clearSeed();
  if (tables) lizi.psql(`truncate ${tables} cascade;`);
  await resetMemory();

  await step('1. הודעה ראשונה "היי"', () => say(lizi.text('היי')), { expect: has(/נעים מאוד|ליזי/, 'אין הודעת פתיחה') });
  await step('2. "יאללה, מתחילים" → קישור וקוד', () => say(tap('x2:start', 'יאללה, מתחילים')), { expect: both(has(Q_URL, 'אין קישור לשאלון'), (s) => (s.after.portal?.x_codes ? [] : ['אין קוד בפורטל'])) });
  // The questionnaire is filled in the portal and pulled by Booster: here the lead as the pull leaves it (x2-pull.ts).
  const seeded = await seedLead({ status: 'x2_filling', clear: false });
  leadId = seeded.leadId;
  await resetMemory();
  await step('3. באמצע השאלון, "היי"', () => say(lizi.text('היי')), { expect: (s) => (s.wa.some((w) => /נעים מאוד/.test(w.text)) ? ['R5 קיבל שוב את הודעת הפתיחה'] : []) });
  await setLead({ status: 'x2_checkout', required_missing: [], materials_completed_at: new Date().toISOString() }); // as the questionnaire's end leaves it
  await round(); await resetMemory();
  await step('4. השאלון הושלם, "אני רוצה לשלם"', () => say(lizi.text('אני רוצה לשלם')), { expect: (s) => (s.wa.some((w) => w.buttons.some((b) => b.startsWith('x2:paylink|'))) || PAY_URL.test(JSON.stringify(s.wa)) ? [] : ['אין קישור לתשלום ואין "לשלוח קישור"']) });
  // A real client takes minutes over the questionnaire: wait out the one-code-a-minute guard for real (no clock moved).
  await lizi.settle(62000);
  await step('4b. "כן, לשלוח קישור"', () => say(tap('x2:paylink', 'כן, לשלוח קישור')), { expect: has(PAY_URL, 'אין קישור לתשלום') });
  // Diva's "שולם" button on the lead (markX2Paid → openX2Project → liziAfterPaid → Lizi).
  await step('5. דיוה מסמנת "שולם" בבוסטר → "התשלום התקבל"', () => boosterStep(() => action('paid')), { paid: true, expect: both(statusIs('x2_paid'), has(/התשלום התקבל|תשלום/, 'לא נשלח "התשלום התקבל"')) });
  await round(); await resetMemory();
  await step('6. "השלמתי את התשלום" אחרי הסימון', () => say(lizi.text('השלמתי את התשלום')), { paid: true });
  await step('7. "מאושר, נצא לדרך"', () => say(tap('x2p:go', 'מאושר, נצא לדרך')), { paid: true, expect: has(/48/, 'אין "תוך 48 שעות"') });
  // The sketch site answers (x2-sketch-site.ts sets x2_sketch_live_at), then Diva's "אישור ושליחה ללקוח".
  await setLead({ status: 'x2_sketch_review', x2_sketch_host: '127.0.0.1:3099', x2_sketch_live_at: new Date().toISOString() }); // a local sketch address (sketchOrigin: loopback on a local DB)
  // …and the two rows it opens (x2-sketch-site.ts openSketchRows: kind 'sketch', sort_order 1 / 2, url of each variation,
  // no shot here). Without them Booster refuses the choice (x2-bot-sketch.ts: 400 no_sketch) — not a defect of Lizi.
  for (const n of [1, 2]) await retry(() => sb.insert('deliverables', { lead_id: leadId, kind: 'sketch', title: `סקיצה ${n}`, url: `http://127.0.0.1:3099/variation-${n}`, sort_order: n, visible: true }));
  await step('8. דיוה מאשרת את הסקיצות → "הסקיצות מוכנות"', () => boosterStep(() => action('sketches_approve')), { paid: true, expect: has(/סקיצ/, 'לא נשלח "הסקיצות מוכנות"') });
  // The sketch is published to the client: Booster's work-status round (x2-work-status.ts, a published deliverable)
  // moves the lead to x2_sketches_sent — no such round here, so the row is written (Booster refuses a choice before it).
  await setLead({ status: 'x2_sketches_sent' });
  await round(); await resetMemory();
  await step('9. בוחרים בסקיצה 1', () => say(tap('x2s:1', 'סקיצה 1')), { paid: true, expect: has(/סקיצה 1/, 'אין אישור לבחירה') });
  await step('10. "יש לי תיקונים"', () => say(tap('x2s:fix', 'יש לי תיקונים')), { paid: true });
  await step('11. התיקונים בטקסט', () => say(lizi.text('להחליף את הצבע של הכותרת לכחול')), { paid: true, expect: has(/1\./, 'התיקונים לא חזרו כרשימה') });
  await step('12. "כן, לשלוח"', () => say(tap('x2s:send', 'כן, לשלוח')), { paid: true });
  await setLead({ status: 'x2_building' });
  await step('13. דיוה מסמנת "האתר מוכן" → "האתר מוכן"', () => boosterStep(() => action('site_ready', { url: 'https://pwtest-site.example.com' })), { paid: true, expect: has(/מוכן/, 'לא נשלח "האתר מוכן"') });
  await round(); await resetMemory();
  await step('14. "כן, להעלות"', () => say(tap('x2w:up', 'כן, להעלות')), { paid: true });
  // "באוויר": Booster's own flow (the domain step) leaves x2_live and its lead_events row (lib/express/leads.ts; x2-lizi-events.ts
  // reads it); here the status and that row, then a round. Without the row (until 27.12) the portal's last stage after a
  // cancel stayed "בניית האתר" (x2-portal-state.ts lastStageOf), and "היי" after the cancel was told stage 5.
  // After 30 days: both of Booster's dates move back BEFORE the round (first_payment_at wins over paid_at in lead-view.ts),
  // so Booster computes the refund date itself and pushes the state the portal really gets. Until 27.12 the portal's x_state
  // was written here by hand ($.paid_at, a field Booster never pushes) — it hid that Lizi read only paid_at (fixed in 185d982).
  const firstPaid = v === 'after' ? (await sb.select('leads', `select=first_payment_at&id=eq.${leadId}`))[0]?.first_payment_at : null;
  await setLead({ status: 'x2_live', ...(v === 'after' ? { paid_at: days(40), ...(firstPaid ? { first_payment_at: days(40) } : {}) } : {}) });
  await retry(() => sb.insert('lead_events', { lead_id: leadId, from_status: 'x2_building', to_status: 'x2_live', meta: { pwtest: 'path.mjs live' } }));
  await round();
  await resetMemory();
  // Diva 23.12 22:06–22:10 (decisions.md): an old button with no open question → the main menu when the site is live
  // (the site's stage only before it); "היי" with no open question follows the same rule (1512fd53, decisions.md).
  await step('15. האתר באוויר, "היי" → התפריט הראשי', () => say(lizi.text('היי')), { paid: true, expect: (s) => (s.wa.some((w) => w.buttons.some((b) => b.startsWith('x2m:status|'))) || s.wa.some((w) => /6 מתוך 6|באוויר/.test(w.text)) ? [] : ['לא התפריט הראשי ולא מצב האתר']) });
  // A change request (task e7436606): "בקשת עדכון" → the change → "להתחיל לעבוד על זה". Until 26.12 this step sent the
  // change with no check and passed while no request was ever opened; now it fails unless the portal holds the request.
  const reqsBefore = Number((await dbs()).portal?.requests ?? 0);
  await step('16. "בקשת עדכון"', () => say(list('x2m:request')), { paid: true, expect: has(/מה לשנות באתר/, 'אין שאלת "מה לשנות באתר?"') });
  await step('16b. השינוי', () => say(lizi.text('לשנות את הכותרת בדף הבית ל"ברוכים הבאים"')), { paid: true, expect: has(/^קיבלתי! יש עדכון נוסף/, 'אין "קיבלתי! יש עדכון נוסף…"') });
  await step('16c. "להתחיל לעבוד על זה" → בקשה בפורטל', () => say(tap('x2l:go', 'להתחיל לעבוד על זה')), { paid: true, expect: both(has(/נשלח לביצוע/, 'אין "נשלח לביצוע"'),
    (s) => (Number(s.after.portal?.requests ?? 0) === reqsBefore + 1 ? [] : [`לא נפתחה בקשה בפורטל (בקשות: ${s.after.portal?.requests ?? 0}, לפני: ${reqsBefore})`])) });
  await step('17. תוספת: "כמה עולה דומיין?"', () => say(lizi.text('כמה עולה להוסיף דומיין?')), { paid: true, expect: has(/₪|דומיין/, 'אין תשובה על התוספת') });
  await step(`18. ביטול (${v === 'inside' ? 'בתוך 30 יום' : 'אחרי 30 יום'}): "לבטל את המנוי"`, () => say(list('x2m:bill:cancel')), { paid: true,
    expect: (s) => {
      const yes = s.wa.flatMap((w) => w.buttons).find((b) => b.startsWith('x2x:yes|'));
      if (!yes) return ['אין שאלת אישור לביטול'];
      const refund = /החזר/.test(yes);
      return v === 'inside' && !refund ? ['בתוך 30 יום ולא הוצע החזר'] : v === 'after' && refund ? ['אחרי 30 יום והוצע החזר'] : [];
    } });
  const st18 = (await sb.select('leads', `select=status&id=eq.${leadId}`))[0]?.status;
  await step('19. R3: לפני ה"כן" לא בוטל כלום', async () => ({ wa: [{ text: '(בדיקה בלבד)', buttons: [] }], tg: [], calls: { portal: [], booster: [] }, errors: [] }), { expect: () => (st18 === 'x2_live' ? [] : [`R3 הסטטוס בבוסטר זז ל-${st18} לפני "כן"`]) });
  // The cancel must be recorded in the portal (task 31c2d903): a line to Diva alone leaves Booster without the cancel.
  await step('20. "כן, לבטל"', () => say(tap('x2x:yes', 'כן, לבטל')), { paid: true, expect: (s) => [
    ...(s.tg.length || s.calls.booster.some((b) => /notify|cancel/.test(b)) ? [] : ['הביטול לא הגיע לדיוה']),
    ...(s.calls.portal.some((c) => /x\/cancel-request 200/.test(c)) ? [] : ['הביטול לא נרשם בפורטל']),
  ] });
  // Booster pulls the cancel Lizi recorded in the portal (x_actions, POST /bot/x/cancel-request) in its bridge round
  // (x2-portal-state.ts pullAreaActions, a cron in production; here on demand) — only then is the lead x2_refund /
  // x2_cancelled and Diva's "ההחזר בוצע" accepted.
  await round();
  if (v === 'inside') {
    await step('21. דיוה מסמנת "ההחזר בוצע" → ללקוח', () => boosterStep(() => action('cancel_refund_done')), { paid: true, expect: has(/החזר/, 'לא נשלח "ההחזר בוצע"') });
  }
  await round(); await resetMemory();
  await step(`${v === 'inside' ? 22 : 21}. אחרי הביטול, "היי"`, () => say(lizi.text('היי')), { paid: true });
}

for (const v of variant === 'both' ? ['inside', 'after'] : [variant]) {
  try { await fullPath(v); } catch (e) { steps.push({ variant: v, name: 'harness stopped', problems: [`harness: ${e.message}`], wa: [], tg: [], calls: {}, errors: [String(e.stack ?? e).slice(0, 400)], after: {} }); console.info(`HARNESS STOP [${v}] ${e.message}`); }
}
await clearSeed().catch(() => null);
fs.mkdirSync(OUT, { recursive: true });
const tag = `${variant}${REAL_QUIET ? '-real-quiet' : ''}`;
const summary = { at: new Date().toISOString(), commits: state.commits, realQuiet: REAL_QUIET, steps: steps.length, fail: steps.filter((s) => s.problems.length).length, unhandled };
fs.writeFileSync(path.join(OUT, `path-${tag}.json`), JSON.stringify({ summary, steps }, null, 2));
const md = [`# מסלול שלם — ${summary.steps} צעדים · ❌ ${summary.fail}`, '', '| | מסלול | צעד | תשובה (שנ\') | ליזי שלחה | בוסטר | פורטל | ליזי (x2_sessions) | בעיות |', '|---|---|---|---|---|---|---|---|---|',
  ...steps.map((s) => `| ${s.problems.length ? '❌' : '✅'} | ${s.variant} | ${s.name} | ${s.firstMs != null ? (s.firstMs / 1000).toFixed(1) : '-'} | ${s.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').replace(/\|/g, '/').slice(0, 160)} | ${s.after.booster?.status ?? '-'} | ${s.after.portal?.x_state_status ?? '-'} · קודים ${s.after.portal?.x_codes ?? 0} · בקשות ${s.after.portal?.requests ?? 0} | ${Object.keys(s.after.lizi ?? {}).filter((k) => /_at$/.test(k)).join(', ').slice(0, 120)} | ${s.problems.join(' · ').replace(/\|/g, '/')} |`)];
fs.writeFileSync(path.join(OUT, `path-${tag}.md`), md.join('\n') + '\n');
console.info(`\n${summary.steps - summary.fail}/${summary.steps} steps pass · unhandled: ${unhandled.length} → out/path-${tag}.json`);
await lizi.stop();
process.exit(0);
