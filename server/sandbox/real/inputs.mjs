// After every button that asks for input: the input itself (text, picture with / without caption, document, voice, several in
// a row) on the real environment (task 5523b72b, part 2). Judged: acknowledged (an answer to the client, not the status page
// and not a repeat), and saved (Booster / portal written, or Diva told with the text). Fixes nothing; records.
//   node sandbox/real/inputs.mjs --cells x2_sketch_review:no,x2_live:yes --out i-1
import fs from 'node:fs';
import path from 'node:path';
import { OUT, lizi, press, resetMemory, resetPrev, scene, sequence, setLight, step, steps, say } from './kit.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
setLight(true); // Booster's lead + Lizi's tables in the snapshot (no portal D1: ~2 s a call)
const STATUS = /נמצא עכשיו בשלב \d מתוך 6/;
const OPENERS = {
  x2_paid: ['x2p:add|שליחת חומרים', 'x2m:request|בקשת עדכון'],
  x2_sketch_review: ['x2m:materials|שליחת חומרים', 'x2m:request|בקשת עדכון', 'x2s:fix|יש לי תיקונים', 'x2m:question|יש לי שאלה'],
  x2_revisions: ['x2m:materials|שליחת חומרים', 'x2c:notes|יש לי תיקונים', 'x2m:request|בקשת עדכון'],
  x2_live: ['x2m:materials|שליחת חומרים', 'x2m:request|בקשת עדכון', 'x2c:note|יש לי הערה', 'x2m:question|יש לי שאלה'],
};
const written = (s) => s.boosterCalls.some((c) => !/^GET /.test(c)) || s.portalCalls.some((c) => !/^GET /.test(c)) || s.tg.length > 0;
const verdict = (kind) => (s) => {
  const out = [];
  const reply = s.wa.map((w) => w.text).join('\n');
  if (!s.wa.length) return out; // R2 already counted by judge
  if (STATUS.test(reply)) out.push(`R7 ${kind} קיבל את מצב האתר במקום אישור קבלה`);
  if (!written(s)) out.push(`R8 ${kind} לא נשמר: לא נכתב לבוסטר ולא לפורטל ולא נשלח לדיוה`);
  return out;
};
const burst = (n) => async () => {
  const m = lizi.mark();
  for (let i = 0; i < n; i++) await lizi.inbound(lizi.addMedia('image'));
  await lizi.waitFor(() => lizi.rec.wa.length > m.wa || lizi.rec.telegram.length > m.tg, 15000);
  let last = -1; for (;;) { await lizi.settle(2500); const now = lizi.rec.wa.length + lizi.rec.telegram.length; if (now === last) break; last = now; }
  return lizi.since(m);
};

const wanted = (arg('--cells', '') || '').split(',').filter(Boolean);
const outName = arg('--out', 'i-x');
for (const cell of wanted) {
  const [status, mode] = cell.split(':');
  const portal = mode === 'yes';
  sequence(`${status}/${portal ? 'portal knows' : 'portal does not'}`);
  await scene({ status, paid: 'hand', portal });
  { const n = steps.length; await say('warm-up', 'היי', { paid: true }); steps.length = n; }
  for (const op of OPENERS[status]) {
    await resetMemory(); resetPrev();
    const [id, title] = op.split('|');
    const o = await press(`${title} (${id})`, id, title, { paid: true, quiet: 800, ms: 6000 });
    const T = (name, msg, kind, ms = 8000) => step(`  └ ${title}: ${name}`, typeof msg === 'function' ? msg : lizi.turn(msg, { ms, quiet: 1500 }), { paid: true, expect: verdict(kind), noAnswerOk: false });
    await T('טקסט', lizi.text('אפשר להוסיף שהשעות שלנו 9 עד 17'), 'הטקסט');
    await T('תמונה בלי כיתוב', lizi.addMedia('image'), 'התמונה');
    await T('תמונה עם כיתוב', lizi.addMedia('image', { caption: 'זה הלוגו החדש' }), 'התמונה עם הכיתוב');
    await T('מסמך', lizi.addMedia('document', { filename: 'menu.pdf' }), 'המסמך');
    await T('הקלטה', lizi.addMedia('audio'), 'ההקלטה');
    await T('3 תמונות ברצף', burst(3), '3 התמונות');
    steps.filter((s) => s.name.startsWith('  └')).forEach((s) => { s.opener = id; s.openerReply = o.wa.map((w) => w.text).join(' ‖ ').slice(0, 120); });
  }
  fs.mkdirSync(path.join(OUT, 'inputs'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'inputs', `${outName}.json`), JSON.stringify({ cells: wanted, steps }, null, 2));
}
console.info(`HQ_REAL inputs ${outName} · ${steps.length} steps · ${steps.filter((s) => s.problems.length).length} with a problem`);
await lizi.stop();
process.exit(0);
