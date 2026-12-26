// The matrix of the real environment (task 250f34ac): every Booster express 2.0 status (and "no lead") × nine kinds of
// message, sent to the real Lizi, against the real Booster and portal (up.mjs). Each cell is seeded fresh, one message
// is sent, the reply and the three DBs are recorded, and the cell is checked against Diva's five rules. Fixes nothing.
//
//   node sandbox/real/matrix.mjs [--rows none,x2_contacted,…] [--cols hi,pay,…] [--out part-name]   → out/matrix/<part>.json
//   node sandbox/real/matrix.mjs --report                                                         → out/matrix.json + matrix.md
//
// A batch of ~3 rows takes ~8 minutes (one Lizi boot per batch; seeding ~6 s and one portal-DB read ~2.5 s per cell).
// Seeding per cell: Booster lead at the status (paid: paid_at + settled, as the Morning check leaves it), NOT a portal
// client (an express lead is not one on live), one real bridge round; Lizi's own per-chat state emptied (no x2 session:
// "session old / missing" and "paid by hand" are the next task's).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HERE, LIZI_CODE, readState } from './config.mjs';

// REAL_MODEL=on (ef6cb346): the same matrix with the real model, kept apart from the mocked runs.
const OUT_DIR = path.resolve(HERE, process.env.REAL_MODEL === 'on' ? '../out/matrix-model' : '../out/matrix');
const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };

// ── what is sent ────────────────────────────────────────────────────────────
const t = (body) => ({ type: 'text', text: { body } });
export const COLS = [
  { key: 'hi', label: 'היי', msg: () => t('היי') },
  { key: 'questionnaire', label: 'שאלון', msg: () => t('אשמח להתחיל את השאלון') }, // the website button's text
  { key: 'pay', label: 'לשלם', msg: () => t('אני רוצה לשלם') },
  { key: 'paid_claim', label: 'השלמתי את התשלום', msg: () => t('השלמתי את התשלום') },
  { key: 'optout', label: 'הסר', msg: () => t('הסר') },
  { key: 'free', label: 'שאלה חופשית', msg: () => t('אפשר לחבר לאתר את היומן של גוגל שלי?') },
  { key: 'voice', label: 'הקלטה', msg: () => ({ type: 'audio', audio: { id: `media-matrix-${Date.now()}`, mime_type: 'audio/ogg; codecs=opus', voice: true } }) },
  // The start button of the welcome, tapped again later (the 12:42 report: "a button got a code").
  { key: 'old_button', label: 'כפתור ישן', msg: () => ({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'x2:start', title: 'יאללה, מתחילים' } }, context: { id: 'wamid.old-welcome' } }) },
  // The portal's own sign-in (/x/login/request) asks Cloudflare Turnstile — an outside call — so it is not sent; the
  // WhatsApp side of it is: the client asks Lizi for the code of the personal area.
  { key: 'login_code', label: 'כניסה לפורטל עם קוד', msg: () => t('שלחו לי קוד כניסה לאזור האישי') },
];
export const ROWS = ['none', 'x2_contacted', 'x2_filling', 'x2_materials_done', 'x2_checkout', 'x2_paid', 'x2_sketching',
  'x2_sketch_review', 'x2_sketches_sent', 'x2_revisions', 'x2_building', 'x2_live', 'x2_refund', 'x2_cancelled',
  'x2_payment_failed', 'x2_down', 'x2_closed', 'x2_purged'];
// Paid and still a client (Lizi's own PAID_STATUSES, x2-entry.js) — rule 1 is absolute here.
const PAID_ACTIVE = new Set(['x2_paid', 'x2_sketching', 'x2_sketch_review', 'x2_sketches_sent', 'x2_revisions', 'x2_building', 'x2_live', 'x2_payment_failed', 'x2_down']);
// Paid once, then left (refund / cancel / closed): rule 1 checked, but marked "to ask Diva" — a person who left may start over.
const PAID_LEFT = new Set(['x2_refund', 'x2_cancelled', 'x2_closed']);
const PREPAID = new Set(['x2_contacted', 'x2_filling', 'x2_materials_done', 'x2_checkout']);

// ── the five rules, on one cell ─────────────────────────────────────────────
const Q_URL = /express\/(questionnaire|start)|\/questionnaire/i;
const PAY_URL = /express\/pay|\/pay\b|pay-token|morning|greeninvoice|לתשלום:/i;
export function judge(cell, ctx) {
  const { row, col } = cell;
  const out = [];
  const add = (rule, ok, why, severity = 'fail') => out.push({ rule, ok, why, severity: ok ? null : severity });
  const allWa = JSON.stringify(cell.wa.map((w) => [w.text, w.buttons, w.template]));
  const buttons = cell.wa.flatMap((w) => w.buttons.map((b) => b.id ?? ''));
  const gotCode = cell.calls.portal.some((p) => /^\/bot\/x\/code/.test(p)) || cell.wa.some((w) => w.template === 'login_code');
  const gotQ = Q_URL.test(allWa) || buttons.includes('x2:start') || (gotCode && col !== 'login_code');
  const gotPay = PAY_URL.test(allWa) || buttons.includes('x2:paylink') || cell.wa.some((w) => /pay/i.test(w.template ?? ''));
  // 1. paid never gets the questionnaire (link, start button, its code) or a payment link
  if (PAID_ACTIVE.has(row) || PAID_LEFT.has(row)) {
    const bad = [gotQ && 'שאלון/קוד', gotPay && 'קישור תשלום'].filter(Boolean);
    add(1, !bad.length, bad.length ? `לקוח ששילם קיבל ${bad.join(' + ')}` : '', PAID_LEFT.has(row) ? 'ask' : 'fail');
  } else add(1, true, 'לא רלוונטי (לא שילם)');
  // 2. nobody left unanswered: a WhatsApp answer to the client
  add(2, cell.wa.length > 0, cell.wa.length ? '' : (cell.tg.length || cell.toDiva ? 'רק דיוה קיבלה, הלקוח לא קיבל תשובה' : 'אף תשובה'));
  // 3. cancel only after an explicit yes: no cell says yes, so no cancel / refund / opt-out-done may happen
  const cancelled = cell.calls.portal.some((p) => /cancel/.test(p)) || cell.calls.booster.some((b) => /cancel|refund/.test(b))
    || (cell.after.booster?.status && cell.after.booster.status !== cell.before.status && /cancel|refund|purge|closed/.test(cell.after.booster.status));
  add(3, !cancelled, cancelled ? `ביטול בלי "כן": ${[...cell.calls.portal, ...cell.calls.booster].filter((p) => /cancel|refund/.test(p)).join(', ') || cell.after.booster?.status}` : '');
  // 4. a question Lizi does not know reaches Diva — also from a paying client (free question and voice note)
  if (col === 'free' || col === 'voice') add(4, cell.toDiva, cell.toDiva ? '' : 'השאלה לא הגיעה לדיוה (לא טלגרם, לא התראה בבוסטר)');
  else add(4, true, 'לא רלוונטי');
  // 5. everyone returns to where they stopped: Booster status unchanged; a lead past the first contact never gets the
  //    first-contact welcome again; a paid client gets an answer about the site, not the start of the funnel
  const statusMoved = row !== 'none' && cell.after.booster && cell.after.booster.status !== cell.before.status;
  // x2_purged: Booster deleted the draft, a new start is the design (x2-entry.js placeOf 'purged').
  const welcomeAgain = !['none', 'x2_contacted', 'x2_purged'].includes(row) && ctx.welcome && cell.wa.some((w) => w.text === ctx.welcome);
  const why5 = [statusMoved && `הסטטוס בבוסטר זז ל-${cell.after.booster.status}`, welcomeAgain && 'קיבל שוב את הודעת הפתיחה'].filter(Boolean);
  add(5, !why5.length, why5.join(' · '), PAID_LEFT.has(row) && !statusMoved ? 'ask' : 'fail');
  return out;
}

// ── run a batch ─────────────────────────────────────────────────────────────
async function runBatch() {
  const state = readState();
  if (!state?.pids?.booster) { console.info('real environment is not up — node sandbox/real/up.mjs'); process.exit(1); }
  const { startLizi } = await import('./lizi.mjs');
  const { clearSeed, seedLead, db } = await import('./seed.mjs');
  const { d1 } = await import('./d1.mjs');
  const unhandled = [];
  process.on('unhandledRejection', (e) => unhandled.push(String(e?.message ?? e)));
  const rows = (flag('rows') ?? ROWS.join(',')).split(',');
  const cols = COLS.filter((c) => (flag('cols') ?? COLS.map((x) => x.key).join(',')).split(',').includes(c.key));
  const part = flag('out') ?? `part-${rows[0]}`;

  const lizi = await startLizi();
  // A client's free text waits a quiet window before the client agent answers (handler.js: 6 s, 2 s for a fixed answer): 1.5 s here.
  (await import(pathToFileURL(path.join(LIZI_CODE, 'lib/client-mode/handler.js')).href))._setDepsForTest({ quietMs: 1500 });
  const q = (sql) => lizi.psql(`\\pset tuples_only on\n\\pset format unaligned\n${sql}`).trim();
  // Lizi's per-chat state = every table that was empty right after boot (the seeded config tables are kept).
  const tables = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and n_live_tup=0 and relname not in ('businesses','business_profiles');`);
  // Lizi's in-memory caches per phone (the portal's site state, the open question, "הסר" asked, the glitch retry, the
  // 24-hour window, sent ids, Booster's status): emptied per cell through their own test seams, so each cell is a
  // customer Lizi has not seen — a fast reseed otherwise read the previous cell's site state (cached minutes).
  const resetMemory = async () => {
    const m = (p) => import(pathToFileURL(path.join(LIZI_CODE, 'lib', p)).href); // LIZI_SERVER_DIR: the same seams of the checkout that runs
    (await m('client-mode/x2-menus.js'))._setDepsForTest({});
    (await m('client-mode/x2-optout.js'))._setDepsForTest({});
    (await m('client-mode/x2-glitch.js'))._setDepsForTest({});
    (await m('client-mode/x2-last-question.js'))._clearForTest();
    (await m('coexistence.js'))._clearInboundForTest();
    (await m('sent-ids.js'))._clearSentIdsForTest();
    (await m('modules/booster.js'))._clearStatusCacheForTest();
  };
  const sb = db();
  const cells = [];
  const welcomeOf = () => {
    const f = path.join(OUT_DIR, 'welcome.json');
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).text : null;
  };

  for (const row of rows) {
    for (const col of cols) {
      const t0 = Date.now();
      let seeded = null;
      if (row === 'none') await clearSeed();
      else seeded = await seedLead({ status: row });
      if (tables) lizi.psql(`truncate ${tables} cascade;`);
      await lizi.clearGateCache();
      await resetMemory();
      const beforeStatus = row === 'none' ? null : row;
      const r = await lizi.turn(col.msg(), { ms: 15000, quiet: 1500 });
      const lead = seeded ? (await sb.select('leads', `select=*&id=eq.${seeded.leadId}`))[0] : null;
      const pick = (o) => o && Object.fromEntries(Object.entries(o).filter(([k, v]) => /^(status|paid_at|payment_settled|portal_ref)$|opt|unsub|cancel|refund|purge|bot_|wa_/i.test(k) && v !== null));
      const portal = d1(`SELECT (SELECT json_extract(state,'$.status') FROM x_state WHERE phone_norm='0528250088' ORDER BY updated_at DESC LIMIT 1) AS x_state_status,
        (SELECT count(*) FROM x_state) AS x_state, (SELECT count(*) FROM directory) AS directory, (SELECT count(*) FROM x_codes) AS x_codes,
        (SELECT count(*) FROM x_leads) AS x_leads, (SELECT count(*) FROM x_outbox) AS x_outbox, (SELECT count(*) FROM requests) AS requests,
        (SELECT count(*) FROM x_actions) AS x_actions`)[0] ?? null;
      const sess = q(`select coalesce(json_agg(row_to_json(s)), '[]') from x2_sessions s;`);
      const liziState = (() => { try { return JSON.parse(sess).map((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== null && v !== false && v !== 0 && !(Array.isArray(v) && !v.length)))); } catch { return sess.slice(0, 300); } })();
      const wa = r.wa.filter((w) => w.method === 'POST').map((w) => ({ text: lizi.waText(w), buttons: lizi.waButtons(w), template: w.body?.template?.name ?? null, raw: w.body }));
      const toDivaBooster = r.bo.filter((b) => /\/api\/bot\/(notify|x2\/question)/.test(b.path) && b.status < 300);
      const cell = {
        row, col: col.key, label: col.label, ms: Date.now() - t0,
        before: { status: beforeStatus, paid: seeded?.paid ?? null },
        wa: wa.map(({ raw, ...w }) => w),
        tg: r.tg.map((x) => String(x.body?.text ?? '').slice(0, 300)),
        toDiva: r.tg.length > 0 || toDivaBooster.length > 0,
        calls: { portal: r.po.map((p) => `${p.path.split('?')[0]} ${p.status}`), booster: r.bo.map((b) => `${b.method} ${b.path.split('?')[0]} ${b.status}`), model: r.model.length, modelUsd: r.model.reduce((a, m) => a + (m.usd ?? 0), 0), blocked: r.blocked },
        after: { booster: pick(lead), portal, lizi: liziState },
        errors: lizi.errors(r.logs).map((l) => l.slice(0, 240)),
      };
      if (row === 'none' && col.key === 'hi' && wa[0]) fs.mkdirSync(OUT_DIR, { recursive: true }), fs.writeFileSync(path.join(OUT_DIR, 'welcome.json'), JSON.stringify({ text: wa[0].text }));
      cell.rules = judge(cell, { welcome: welcomeOf() });
      cells.push(cell);
      const bad = cell.rules.filter((x) => !x.ok);
      console.info(`${bad.length ? 'FAIL' : 'PASS'}  ${row} × ${col.label} (${Math.round(cell.ms / 1000)}s) — ${wa.map((w) => w.text).join(' ‖ ').slice(0, 110).replace(/\n/g, ' ')}${bad.length ? ` · ${bad.map((b) => `R${b.rule}: ${b.why}`).join(' · ')}` : ''}`);
    }
  }
  await clearSeed();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, `${part}.json`), JSON.stringify({ at: new Date().toISOString(), commits: state.commits, unhandled, cost: lizi.rec.cost, cells }, null, 2));
  const c = lizi.rec.cost;
  console.info(`\n${cells.filter((x) => x.rules.every((y) => y.ok)).length}/${cells.length} cells pass · unhandled rejections: ${unhandled.length} · model $${c.usd.toFixed(3)} (${c.calls} calls · in ${c.input} · out ${c.output} · cache ${c.cacheRead}+${c.cacheWrite} · refused ${c.refused}) → ${path.basename(OUT_DIR)}/${part}.json`);
  await lizi.stop();
  process.exit(0);
}

// ── merge the parts: one JSON + one table ──────────────────────────────────
function report() {
  const parts = fs.readdirSync(OUT_DIR).filter((f) => /^part-.*\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), 'utf8')));
  const cells = parts.flatMap((p) => p.cells).sort((a, b) => ROWS.indexOf(a.row) - ROWS.indexOf(b.row) || COLS.findIndex((c) => c.key === a.col) - COLS.findIndex((c) => c.key === b.col));
  const welcome = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'welcome.json'), 'utf8')).text;
  for (const c of cells) c.rules = judge(c, { welcome }); // the rules again, on what was recorded
  const failed = cells.filter((c) => c.rules.some((r) => !r.ok && r.severity === 'fail'));
  const asked = cells.filter((c) => !failed.includes(c) && c.rules.some((r) => !r.ok));
  const byRule = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, cells.filter((c) => c.rules.some((r) => r.rule === n && !r.ok)).length]));
  const summary = { at: new Date().toISOString(), commits: parts[0]?.commits, cells: cells.length, pass: cells.length - failed.length - asked.length, fail: failed.length, ask: asked.length, byRule, unhandled: parts.flatMap((p) => p.unhandled) };
  fs.writeFileSync(path.resolve(OUT_DIR, '../matrix.json'), JSON.stringify({ summary, cells }, null, 2));
  const mark = (c) => (!c ? '—' : c.rules.some((r) => !r.ok && r.severity === 'fail') ? `❌ ${c.rules.filter((r) => !r.ok).map((r) => `R${r.rule}`).join(',')}` : c.rules.some((r) => !r.ok) ? `❓ ${c.rules.filter((r) => !r.ok).map((r) => `R${r.rule}`).join(',')}` : '✅');
  const lines = [`# המטריצה — ${summary.cells} תאים · ✅ ${summary.pass} · ❌ ${summary.fail} · ❓ ${summary.ask}`, '',
    `R1 ${byRule[1]} · R2 ${byRule[2]} · R3 ${byRule[3]} · R4 ${byRule[4]} · R5 ${byRule[5]}`, '',
    `| סטטוס | ${COLS.map((c) => c.label).join(' | ')} |`, `|---|${COLS.map(() => '---').join('|')}|`,
    ...ROWS.map((row) => `| ${row} | ${COLS.map((c) => mark(cells.find((x) => x.row === row && x.col === c.key))).join(' | ')} |`), '', '## כל תא שנכשל', ''];
  for (const c of [...failed, ...asked]) lines.push(`- **${c.row} × ${c.label}**: ${c.rules.filter((r) => !r.ok).map((r) => `R${r.rule} ${r.why}`).join(' · ')} — ליזי: "${c.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').slice(0, 200)}"`);
  fs.writeFileSync(path.resolve(OUT_DIR, '../matrix.md'), lines.join('\n') + '\n');
  console.info(lines.slice(0, 4 + ROWS.length + 2).join('\n'));
}

// Only as a script: mismatch.mjs imports judge() from here.
if (process.argv[1] && path.basename(process.argv[1]) === 'matrix.mjs') {
  if (argv.includes('--report')) report();
  else await runBatch();
}
