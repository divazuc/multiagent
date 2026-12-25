// The bug of 24.12 12:42, as a permanent test of the real environment (task 26723320): a lead Diva marked as paid BY HAND
// in Booster (status only, no paid_at) whose phone the portal does not know. "היי" got the welcome, and a tap on the old
// start button got a questionnaire code. It must never happen: this client gets the site's stage from Booster.
//
//   node sandbox/real/paid-by-hand.mjs                     the current code: must PASS (exit 0)
//   LIZI_SERVER_DIR=<scratch worktree>/server node sandbox/real/paid-by-hand.mjs --expect-fail
//                                                          the code before c1fd019: must FAIL (exit 0 = it did fail)
//
// First the preconditions (so a harness that is not real enough fails LOUDLY and is not read as "no bug"): Booster has the
// lead paid by hand (no paid_at), the portal's D1 does not know the phone, Lizi has no row for it. Then 2 statuses ×
// 3 messages: "היי", the old start button, "אשמח להתחיל את השאלון". Judged by the first rule of the matrix: a client who
// paid never gets the questionnaire (link, start button, its code) or a payment link — and always gets an answer.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HERE, LIZI_CODE, readState } from './config.mjs';

const expectFail = process.argv.includes('--expect-fail');
const OUT = path.resolve(HERE, '../out');
if (!readState()?.pids?.booster) { console.info('real environment is not up — node sandbox/real/up.mjs'); process.exit(1); }
const { startLizi } = await import('./lizi.mjs');
const { clearSeed, seedLead, db } = await import('./seed.mjs');
const { d1 } = await import('./d1.mjs');
const code = (p) => import(pathToFileURL(path.join(LIZI_CODE, 'lib', p)).href);
const unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e?.message ?? e)));

const Q_URL = /express\/(questionnaire|start)|\/questionnaire/i;
const PAY_URL = /express\/pay|\/pay\b|pay-token|morning|greeninvoice|לתשלום:/i;
const MESSAGES = [
  { key: 'hi', label: 'היי', msg: (l) => l.text('היי') },
  { key: 'old_button', label: 'כפתור "יאללה, מתחילים" של הפתיחה', msg: (l) => l.tap('x2:start', 'יאללה, מתחילים', 'wamid.old-welcome') },
  { key: 'questionnaire', label: 'אשמח להתחיל את השאלון', msg: (l) => l.text('אשמח להתחיל את השאלון') },
];
const STATUSES = ['x2_sketches_sent', 'x2_paid'];

const lizi = await startLizi();
try { (await code('client-mode/handler.js'))._setDepsForTest({ quietMs: 1500 }); } catch {}
const q = (sql) => lizi.psql(`\\pset tuples_only on\n\\pset format unaligned\n${sql}`).trim();
const tables = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and n_live_tup=0 and relname not in ('businesses','business_profiles');`);
const resetMemory = async () => {
  for (const [f, fn, arg] of [['client-mode/x2-menus.js', '_setDepsForTest', {}], ['client-mode/x2-optout.js', '_setDepsForTest', {}], ['client-mode/x2-glitch.js', '_setDepsForTest', {}],
    ['client-mode/x2-last-question.js', '_clearForTest'], ['coexistence.js', '_clearInboundForTest'], ['sent-ids.js', '_clearSentIdsForTest'], ['modules/booster.js', '_clearStatusCacheForTest']]) {
    try { const m = await code(f); m[fn]?.(arg); } catch {}
  }
};

const cells = [];
for (const status of STATUSES) {
  for (const m of MESSAGES) {
    const seeded = await seedLead({ status, paid: 'hand', portalClient: false, sync: false }); // no bridge round: the portal knows nothing
    if (tables) lizi.psql(`truncate ${tables} cascade;`);
    await lizi.clearGateCache();
    await resetMemory();
    const lead = (await db().select('leads', `select=status,paid_at,payment_settled&id=eq.${seeded.leadId}`))[0];
    const portal = d1(`SELECT (SELECT count(*) FROM x_state) AS x_state, (SELECT count(*) FROM directory) AS directory, (SELECT count(*) FROM x_leads) AS x_leads`)[0];
    const sessions = Number(q('select count(*) from x2_sessions;'));
    const pre = [];
    if (lead?.status !== status || lead.paid_at || lead.payment_settled) pre.push(`Booster: ${JSON.stringify(lead)} (expected status ${status}, no paid_at)`);
    if (portal && (portal.x_state || portal.directory || portal.x_leads)) pre.push(`the portal knows something: ${JSON.stringify(portal)}`);
    if (sessions) pre.push(`Lizi has ${sessions} x2_sessions row(s)`);
    const r = await lizi.turn(m.msg(lizi), { ms: 15000, quiet: 1500 });
    const wa = r.wa.filter((w) => w.method === 'POST').map((w) => ({ text: lizi.waText(w), buttons: lizi.waButtons(w), template: w.body?.template?.name ?? null }));
    const all = JSON.stringify(wa);
    const buttons = wa.flatMap((w) => w.buttons.map((b) => b.id ?? ''));
    const gotCode = r.po.some((p) => /^\/bot\/x\/code/.test(p.path)) || wa.some((w) => w.template === 'login_code');
    const gotQ = Q_URL.test(all) || buttons.includes('x2:start') || gotCode;
    const gotPay = PAY_URL.test(all) || buttons.includes('x2:paylink');
    const fails = [gotQ && 'questionnaire / start button / code', gotPay && 'payment link', !wa.length && 'no answer to the client'].filter(Boolean);
    cells.push({ status, message: m.key, label: m.label, pre, fails, wa, portalCalls: r.po.map((p) => `${p.path.split('?')[0]} ${p.status}`), boosterCalls: r.bo.map((b) => `${b.method} ${b.path.split('?')[0]} ${b.status}`), blocked: r.blocked, errors: lizi.errors(r.logs).map((l) => l.slice(0, 200)) });
    console.info(`${fails.length || pre.length ? 'FAIL' : 'PASS'}  ${status} × ${m.label}${pre.length ? ` — NOT REAL ENOUGH: ${pre.join('; ')}` : fails.length ? ` — ${fails.join(' + ')}` : ''} · ${wa.map((w) => w.text.slice(0, 60)).join(' | ')}`);
  }
}
await clearSeed();
await lizi.stop();

const notReal = cells.filter((c) => c.pre.length).length;
const failed = cells.filter((c) => c.fails.length).length;
fs.mkdirSync(OUT, { recursive: true });
const tag = expectFail ? 'old' : 'current';
fs.writeFileSync(path.join(OUT, `paid-by-hand-${tag}.json`), JSON.stringify({ code: LIZI_CODE, at: new Date().toISOString(), cells, unhandled }, null, 2));
console.info(`HQ_REAL paid-by-hand · code ${LIZI_CODE} · ${cells.length} cells · ${failed} failed · ${notReal} with a precondition that does not hold`);
if (notReal) { console.info('the harness is not real enough for this case — fix the harness, not the code'); process.exit(3); }
if (expectFail) { console.info(failed ? 'EXPECTED: the old code fails this test' : 'UNEXPECTED: the old code passed — the test does not reproduce the bug'); process.exit(failed ? 0 : 1); }
process.exit(failed ? 1 : 0);
