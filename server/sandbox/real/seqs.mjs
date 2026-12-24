// Sequences on the real environment (task 5523b72b, part 3): press → reply → press again, back, an older button, a double
// press, a button after 24h of silence. The three databases are diffed at every step. Fixes nothing; records.
//   node sandbox/real/seqs.mjs --cells x2_sketch_review:no,x2_sketch_review:yes --out s-1
import fs from 'node:fs';
import path from 'node:path';
import { OUT, lizi, press, q, resetMemory, resetPrev, scene, sequence, setLight, step, steps, say, tap } from './kit.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
setLight(true);
const STATUS = /נמצא עכשיו בשלב \d מתוך 6/;
const noStatus = (why) => (s) => (s.wa.some((w) => STATUS.test(w.text)) ? [`R7 ${why}: חזר מצב האתר`] : []);
const wanted = (arg('--cells', '') || '').split(',').filter(Boolean);
const outName = arg('--out', 's-x');
const P = { paid: true };

for (const cell of wanted) {
  const [status, mode] = cell.split(':');
  const portal = mode === 'yes';
  const tag = `${status}/${portal ? 'portal knows' : 'portal does not'}`;
  const fresh = async (name) => { sequence(`${tag} · ${name}`); await resetMemory(); resetPrev(); };
  await scene({ status, paid: 'hand', portal });
  { const n = steps.length; await say('warm-up', 'היי', P); steps.length = n; }

  // A. press, reply, press again, back
  await fresh('A לחיצה, תשובה, לחיצה נוספת, חזרה');
  const hi = await say('היי', 'היי', P);
  const oldCtx = `wamid.real-${lizi.rec.wa.length}`;
  await press('חומרים', 'x2m:materials', 'שליחת חומרים', { ...P, noAnswerOk: false, expect: noStatus('"שליחת חומרים"') });
  await say('לוגו (טקסט)', 'זה הלוגו שלנו, אשלח עוד מעט', { ...P, expect: noStatus('טקסט אחרי החומרים') });
  await press('בקשת עדכון', 'x2m:request', 'בקשת עדכון', { ...P, expect: noStatus('"בקשת עדכון"') });
  await press('חזרה לתפריט', 'x2m:menu', 'תפריט', { ...P, ms: 5000 });
  await step('כפתור ישן מההודעה הראשונה', lizi.turn(tap('x2m:materials', 'שליחת חומרים', oldCtx), { ms: 8000, quiet: 1500 }), { ...P, isTap: true, expect: noStatus('כפתור ישן') });

  // B. double press: the same button twice, at once
  await fresh('B לחיצה כפולה');
  await say('היי', 'היי', P);
  await step('2 לחיצות על "מה מצב האתר" באותו רגע', async () => {
    const m = lizi.mark();
    await Promise.all([lizi.inbound(tap('x2m:status', 'מה מצב האתר')), lizi.inbound(tap('x2m:status', 'מה מצב האתר'))]);
    await lizi.waitFor(() => lizi.rec.wa.length > m.wa, 15000); await lizi.settle(3000);
    return lizi.since(m);
  }, { ...P, expect: (s) => (s.wa.length > 1 ? [`הלקוח קיבל ${s.wa.length} תשובות ללחיצה כפולה`] : []) });
  await step('2 לחיצות על "בקשת עדכון" באותו רגע', async () => {
    const m = lizi.mark();
    await Promise.all([lizi.inbound(tap('x2m:request', 'בקשת עדכון')), lizi.inbound(tap('x2m:request', 'בקשת עדכון'))]);
    await lizi.waitFor(() => lizi.rec.wa.length > m.wa, 15000); await lizi.settle(3000);
    return lizi.since(m);
  }, { ...P, expect: (s) => [...(s.wa.length > 1 ? [`הלקוח קיבל ${s.wa.length} תשובות ללחיצה כפולה`] : []), ...noStatus('"בקשת עדכון" כפולה')(s)] });

  // C. past 24h of silence: the session is 25 hours old, then a button, then a free message
  await fresh('C אחרי 24 שעות');
  await say('היי', 'היי', P);
  q(`update x2_sessions set last_inbound_at = now() - interval '25 hours';`);
  await press('חומרים אחרי 25 שעות', 'x2m:materials', 'שליחת חומרים', { ...P, expect: noStatus('אחרי 24 שעות') });
  await say('הודעה חופשית אחרי 25 שעות', 'שלחתי לכם חומרים אתמול, ראיתם?', { ...P, toDiva: false });
  await step('תמונה אחרי 25 שעות', lizi.turn(lizi.addMedia('image'), { ms: 8000, quiet: 1500 }), { ...P, expect: noStatus('תמונה אחרי 24 שעות') });
  fs.mkdirSync(path.join(OUT, 'seqs'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'seqs', `${outName}.json`), JSON.stringify({ cells: wanted, steps }, null, 2));
}
console.info(`HQ_REAL seqs ${outName} · ${steps.length} steps · ${steps.filter((s) => s.problems.length).length} with a problem`);
await lizi.stop();
process.exit(0);
