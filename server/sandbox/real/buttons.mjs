// Every button × relevant status × (the portal knows the phone / does not) on the real environment (task 5523b72b).
// One scene per (status, portal), then every button id pressed one after the other (Lizi's memory and tables reset between
// presses, the seed not), the reply checked against what the label says. The matrix and the mismatch run did NOT press
// buttons except the old start button — these are the cells they did not cover.
//
//   node sandbox/real/buttons.mjs --list
//   node sandbox/real/buttons.mjs --cells x2_paid:no,x2_paid:yes --out part-1     (one batch, ≤10 min: 2–3 cells)
//   node sandbox/real/buttons-report.mjs                                            → out/buttons.json + buttons.md (merges the parts)
import fs from 'node:fs';
import path from 'node:path';
import { BUTTONS } from '../x2-catalog.js';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };

const EXTRA = { 'x2w:up': 'כן, להעלות', 'x2w:fix': 'יש לי תיקונים (אתר מוכן)', 'x2n:own': 'יש לנו כתובת', 'x2n:new': 'כתובת חדשה', 'x2n:free': 'כתובת חינם', 'x2f:update': 'לעדכן עכשיו',
  'x2a:later': 'לא עכשיו (תוספת)', 'x2c:send': 'כן, לשלוח (שינוי)', 'x2c:relist': 'לתקן את הרשימה (שינוי)', 'x2w:send': 'כן, לשלוח (אתר)', 'x2w:relist': 'לתקן את הרשימה (אתר)',
  'x2s:send': 'כן, לשלוח (סקיצה)', 'x2s:relist': 'לתקן את הרשימה (סקיצה)' };
const ALL = { ...BUTTONS, ...EXTRA };
// Pressed LAST in a scene (they change state or use up a limit): an opt-out, a cancel, the codes (3 an hour per phone).
const LAST = ['x2:optout', 'x2:optyes', 'x2o:diva', 'x2x:yes', 'x2:code', 'x2:start', 'x2:paylink'];
const IDS = [...Object.keys(ALL).filter((i) => !LAST.includes(i)), ...LAST.filter((i) => ALL[i])];

const PRE = ['none', 'x2_contacted', 'x2_filling', 'x2_checkout'];
const PAID = ['x2_paid', 'x2_sketch_review', 'x2_sketches_sent', 'x2_revisions', 'x2_building', 'x2_live', 'x2_cancelled'];
const CELLS = [...PRE.map((s) => `${s}:no`), 'x2_filling:yes', ...PAID.flatMap((s) => [`${s}:no`, `${s}:yes`])];
if (argv.includes('--list')) { console.info(CELLS.join('\n')); console.info(`${IDS.length} buttons`); process.exit(0); }

// ── what each button must do, where it applies (reply regex), and where an answer of the status is all that is right ──
const STATUS_TEXT = /נמצא עכשיו בשלב \d מתוך 6/;
const A = (statuses) => new Set(statuses);
const SKETCH = ['x2_sketch_review', 'x2_sketches_sent', 'x2_revisions'];
const POST = ['x2_paid', ...SKETCH, 'x2_building', 'x2_live'];
// id → { at: statuses where the button is meant to work, re: what the reply must contain, label }
const DO = {
  'x2m:status': { at: POST, re: STATUS_TEXT }, 'x2m:menu': { at: POST, re: /תפריט|במה אפשר|איך אפשר לעזור|במה אוכל לעזור/ },
  'x2m:materials': { at: POST, re: /חומר|לוגו|תמונות|טקסטים|מה (תרצו|ברצונכם|להוסיף|לשלוח)/ }, 'x2m:request': { at: POST, re: /מה לשנות|בקשת עדכון|מה הבקשה|מה תרצו/ },
  'x2m:question': { at: POST, re: /שאלה|כתבו|מה השאלה/ }, 'x2:question': { at: [...PRE.slice(1), ...POST], re: /שאלה|כתבו|מה השאלה/ },
  'x2m:billing': { at: POST, re: /חיוב|ביטול|מנוי/ }, 'x2m:bill:next': { at: POST, re: /חיוב|₪|תאריך/ }, 'x2m:bill:refund': { at: POST, re: /החזר/ },
  'x2m:bill:cancel': { at: POST, re: /לבטל|ביטול/ }, 'x2m:bill:pack': { at: POST, re: /5 עדכונים|חבילה|₪/ },
  'x2m:mat:logo': { at: POST, re: /לוגו/ }, 'x2m:mat:photos': { at: POST, re: /תמונות|תמונה/ }, 'x2m:mat:texts': { at: POST, re: /טקסט|גוגל דוקס|PDF/ }, 'x2m:mat:other': { at: POST, re: /מה|חומר|שלחו|כתבו/ },
  'x2p:add': { at: ['x2_paid'], re: /מה להוסיף/ }, 'x2p:more': { at: ['x2_paid'], re: /מה להוסיף/ }, 'x2p:no': { at: ['x2_paid'], re: /בסדר גמור|מחכים/ }, 'x2p:go': { at: ['x2_paid'], re: /48|סקיצות/ },
  'x2s:1': { at: SKETCH, re: /סקיצה 1/ }, 'x2s:2': { at: SKETCH, re: /סקיצה 2/ }, 'x2s:3': { at: SKETCH, re: /סקיצה 3/ }, 'x2s:extra': { at: SKETCH, re: /99|סקיצה נוספת|קישור/ },
  'x2s:fix': { at: SKETCH, re: /מה לשנות|מה לתקן|איזו סקיצה/ }, 'x2s:notes': { at: SKETCH, re: /מה לשנות|מה לתקן|איזו סקיצה/ }, 'x2s:ok': { at: SKETCH, re: /מעולה|שמחה|תודה|רשמתי/ },
  'x2c:notes': { at: ['x2_revisions', 'x2_building', 'x2_live'], re: /מה לשנות/ }, 'x2c:note': { at: ['x2_live'], re: /מה לשנות/ }, 'x2c:ok': { at: ['x2_live'], re: /בסדר גמור|תודה|מאושר/ },
  'x2c:publish': { at: ['x2_revisions', 'x2_building', 'x2_live'], re: /העברתי לדיוה|תודה/ }, 'x2w:up': { at: ['x2_building', 'x2_live'], re: /העברתי לדיוה|תודה/ }, 'x2w:fix': { at: ['x2_building', 'x2_live'], re: /מה לשנות/ },
  'x2n:own': { at: ['x2_building', 'x2_live'], re: /מה הכתובת/ }, 'x2n:new': { at: ['x2_building', 'x2_live'], re: /העברתי לדיוה/ }, 'x2n:free': { at: ['x2_building', 'x2_live'], re: /העברתי לדיוה/ },
  'x2f:update': { at: POST, re: /העברתי לדיוה/ }, 'x2a:later': { at: POST, re: /בסדר גמור/ },
  'x2x:no': { at: POST, re: /ממשיכים|המשיך|בסדר|האתר/ }, 'x2r:wait': { at: POST, re: /חודש הבא|שמורה|בסדר/ },
  'x2:optout': { at: [...PRE.slice(1), ...POST], re: /להפסיק|הפסק|הסר|הסיר|בסדר/ }, // a paying client: "אי אפשר להסיר" (Diva 24.12 09:27) 'x2:ok': { at: PRE.slice(1), re: /תודה|מעולה|בסדר/ },
  'x2:later': { at: PRE.slice(1), re: /קוד חדש|בהמשך|בסדר/ }, 'x2:extend': { at: ['x2_filling', 'x2_checkout'], re: /הארכ|יום|3 ימים/ },
  'x2:start': { at: ['none', 'x2_contacted', 'x2_filling'], re: /שאלון|קישור|קוד/ }, 'x2:paylink': { at: ['x2_checkout'], re: /תשלום|קישור/ }, 'x2:code': { at: ['x2_contacted', 'x2_filling', 'x2_checkout'], re: /קוד|שאלון/ },
};
// A paid client's pressed pre-payment button: the stage's answer is right, the questionnaire / a payment link never.
const NOT_FOR_LABEL = new Set(['x2m:status', 'x2m:menu', 'x2m:ok', 'x2p:no', 'x2c:ok', 'x2a:later']);

function judgeCell(id, status, paidStatus, step, base) {
  const out = [];
  const d = DO[id];
  // the text and the buttons / list rows of the answer (a menu is a list: "חיוב וביטול" → its rows)
  const reply = step.wa.map((w) => [w.text, ...(w.buttons ?? []).map((b) => String(b).split('|')[1] ?? '')].join('\n')).join('\n');
  const isStatus = STATUS_TEXT.test(reply);
  const applies = d?.at.includes(status);
  if (applies && d.re && !d.re.test(reply) && !d.re.test(step.tg.join('\n'))) out.push(`R7 "${ALL[id]}" לא עשה מה שכתוב עליו: ${isStatus ? 'חזר מצב האתר' : `ענה "${reply.slice(0, 60).replace(/\n/g, ' ')}"`}`);
  if (applies && isStatus && !NOT_FOR_LABEL.has(id) && d?.re && !d.re.test(STATUS_TEXT.source)) { /* already counted above */ }
  if (base && step.wa.length && step.wa.every((w) => `${w.text}\n${w.buttons.join(',')}` === `${base.text}\n${base.buttons.join(',')}`) && id !== 'x2m:status' && id !== 'x2m:menu' && applies) out.push('R6 חזרה אותה הודעה בדיוק כמו אחרי "היי"');
  return out;
}

const { OUT, lizi, resetMemory, resetPrev, scene, sequence, steps, q, step, tap, say, setLight } = await import('./kit.mjs');
setLight('none'); // the cells read only the replies; sequences (buttons-seq.mjs) read the three databases
const PARTS = path.join(OUT, 'buttons');

const only = (arg('--ids', '') || '').split(',').filter(Boolean);
const wanted = (arg('--cells', '') || '').split(',').filter(Boolean);
const outName = arg('--out', 'part-x');
// --paid auto: the payment as the Morning check leaves it (paid_at + settled, so Booster sends the refund date and the
// billing day); default 'hand', as Diva's hand mark leaves it. With the real model a turn takes seconds: the wait of
// model-round.mjs (task 5a76afe3 — 3.5 s left three model answers out and let them leak into the next press).
const paidHow = arg('--paid', 'hand');
const PRESS = process.env.REAL_MODEL === 'on' ? { quiet: 2500, ms: 40000 } : { quiet: 500, ms: 3500 };
for (const cell of wanted) {
  const [status, mode] = cell.split(':');
  const portal = mode === 'yes';
  const paidStatus = POST.includes(status) || status === 'x2_cancelled';
  sequence(`${status}/${portal ? 'portal knows' : 'portal does not'}`);
  await scene({ status: status === 'none' ? null : status, paid: paidStatus ? paidHow : 'none', portal });
  // her tables that were empty at boot: emptied between presses (the seed stays)
  const wipe = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and relname not in ('businesses','business_profiles');`);
  const reset = async () => { await resetMemory(); resetPrev(); }; // Lizi's tables are emptied once per cell (below), memory between presses
  if (wipe) lizi.psql(`truncate ${wipe} cascade;`);
  await reset();
  // The first request of a fresh Booster compiles its routes (a 500 or a slow answer): one throwaway turn, then the real one.
  { const n = steps.length; await say('warm-up', 'היי', { paid: false }); steps.length = n; await reset(); }
  const hi = await say('היי (בסיס)', 'היי', { paid: paidStatus });
  const base = hi.wa[0] ?? null;
  for (const id of only.length ? only : IDS) {
    await reset();
    const s = await step(`${id} · ${ALL[id]}`, tap(id, ALL[id].split(' (')[0]), { paid: paidStatus, ...PRESS, settle: 0 });
    const extra = judgeCell(id, status, paidStatus, s, base);
    s.problems.push(...extra);
    if (extra.length) console.info(`   ↳ ${extra.join(' · ')}`);
    s.cell = { status, portal, id };
    if (steps.filter((x) => x.problems.some((p) => p.startsWith('HARNESS'))).length >= 4) { console.info('HARNESS: Booster answers 500 — restart it (down.mjs, up.mjs), this cell is not valid'); fs.mkdirSync(PARTS, { recursive: true }); fs.writeFileSync(path.join(PARTS, `${outName}.json`), JSON.stringify({ cells: wanted, steps, aborted: cell }, null, 2)); await lizi.stop(); process.exit(4); }
  }
  fs.mkdirSync(PARTS, { recursive: true }); // after every cell: a killed run keeps what it did
  fs.writeFileSync(path.join(PARTS, `${outName}.json`), JSON.stringify({ cells: wanted, steps }, null, 2));
}
console.info(`HQ_REAL buttons ${outName} · ${steps.length} presses · ${steps.filter((s) => s.problems.length).length} with a problem`);
await lizi.stop();
process.exit(0);
