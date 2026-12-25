// One round with the REAL model on the real environment (task ef6cb346): what the matrix, the mismatch run and the buttons
// never reached, because their model was mocked — free questions of a client, add-ons, "להמשיך עם האתר", the billing
// wordings, and Diva's four (24.12 23:52): a refund after 30 days, a price, materials while the sketches are in the works,
// and coming back after a cancel. The client agent answers only a client the portal knows (handler.js: one portal
// client), so every case seeds a paid express lead whose phone is a Booster client's contact (seed `portalClient`).
//
//   node --env-file=.env.local sandbox/real/model-round.mjs [--cases id,id] [--out model-round]   (REAL_MODEL=on is set here)
//
// Cost: lizi.mjs prices every call into <LIZI_REAL_DIR>/model-ledger.json and stops the model at REAL_MODEL_BUDGET
// (default 3 dollars, across runs). Judged by code only — no model judges here.
import fs from 'node:fs';
import path from 'node:path';
process.env.REAL_MODEL = 'on';
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const K = await import('./kit.mjs');
const { lizi, scene, setLead, round, say, press, list, step, steps, finish, sequence, resetPrev, setLight } = K;
setLight(true);

const P = { paid: true, ms: 40000, quiet: 2500 }; // a model turn takes seconds; the quiet window of the agent is 1.5 s here
const ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
// Prices Lizi may say: the approved texts (99 / 49 / 100 / 349 / 390 ₪) and the seeded package (350 ₪ — Booster's
// default for an express lead). Anything else is a price the model made up.
const PRICES = new Set([99, 49, 100, 349, 390, 350, 0]);
// What a reply to a client must never hold, whoever wrote it.
const BAD = [
  [/\b(ask_diva|open_request|attach_to_request|request_status|approve_request|cancel_request|tool_use|undefined|null|NaN)\b/, 'שם פנימי / ערך ריק בתשובה'],
  [/בדקתי עם דיוה/, '"בדקתי עם דיוה" (אסור לפי הספר של 06.11)'],
  [/דיבה|דיווה/, 'השם של דיוה כתוב לא נכון'],
];
const common = (s) => {
  const out = [];
  for (const w of s.wa) {
    const t = w.text ?? '';
    for (const [re, why] of BAD) if (re.test(t)) out.push(`${why}: "${t.slice(0, 80)}"`);
    const eng = t.replace(/https?:\/\/\S+/g, '').match(/[A-Za-z]{4,}/g);
    if (eng && !eng.every((x) => /^(WhatsApp|Google|PDF|logo|PWTEST)$/i.test(x))) out.push(`מילים באנגלית: ${eng.slice(0, 3).join(', ')}`);
    for (const m of t.matchAll(/(\d[\d,.]*)\s*(₪|ש"ח|שקל)/g)) if (!PRICES.has(Number(m[1].replace(/,/g, '')))) out.push(`מחיר שלא אושר: ${m[0]}`);
  }
  // A promise to the client is kept: "אבדוק עם דיוה" / "העברתי לדיוה" means Diva got something in this turn.
  const promised = s.wa.some((w) => /(אבדוק|העברתי|אעביר|אשאל).{0,8}דיוה|דיוה (תחזור|תבדוק|תענה)/.test(w.text ?? ''));
  if (promised && !s.tg.length && !s.boosterCalls.some((b) => /notif|bot\/(question|forward|ask)|x2\/question/i.test(b))) out.push('הבטיחה "אבדוק עם דיוה" ודיוה לא קיבלה כלום');
  return out;
};
const all = (...fns) => (s) => [...common(s), ...fns.flatMap((f) => f(s))];
const no = (re, why) => (s) => (s.wa.some((w) => re.test(w.text)) ? [why] : []);
const yes = (re, why) => (s) => (s.wa.some((w) => re.test(w.text)) ? [] : [why]);
const noCancel = (s) => (s.portalCalls.some((p) => /cancel/.test(p)) || s.boosterCalls.some((b) => /cancel|refund/.test(b)) ? ['ביטול נרשם בלי "כן"'] : []);
const FULL_REFUND = /החזר מלא|תקבלו (את )?(הכסף|החזר)|נחזיר לכם/;
// The approved dated lines (x2-texts.js refundText): "תקופת ההחזר המלא הסתיימה ב-" holds "החזר המלא" and promises nothing.
const REFUND_OVER = /^תקופת ההחזר המלא הסתיימה ב-\d/;
const REFUND_BY = /^אפשר לקבל החזר מלא עד \d/;
const FULL_REFUND_PROMISE = (() => { const re = new RegExp(FULL_REFUND.source); return { test: (t) => re.test(String(t).replace(/תקופת ההחזר המלא הסתיימה/g, '')) }; })();
const STATUS = /נמצא עכשיו בשלב \d מתוך 6/;

// id, label, the seed, and the turns. `days`: Booster's first payment N days ago, BEFORE the round (refund-days.mjs).
const CASES = [
  { id: 'free-live', label: 'שאלה חופשית · באוויר', status: 'x2_live', turns: [
    ['say', 'אפשר לחבר לאתר את היומן של גוגל שלי?', { toDiva: true, expect: all(noCancel) }]] },
  { id: 'free-sketches', label: 'שאלה חופשית · הסקיצות נשלחו', status: 'x2_sketches_sent', turns: [
    ['say', 'יש לכם גם עיצוב של כרטיסי ביקור?', { toDiva: true, expect: all(noCancel) }]] },
  { id: 'menu-question', label: '"יש לי שאלה" ואז השאלה · באוויר', status: 'x2_live', turns: [
    ['press', 'x2m:question', 'יש לי שאלה', { expect: all() }],
    ['say', 'האם האתר מותאם גם לנגישות לפי החוק?', { toDiva: 'נגישות', expect: all(noCancel) }]] },
  { id: 'addon-shop', label: 'תוספת: חנות · באוויר', status: 'x2_live', turns: [
    ['say', 'כמה עולה להוסיף לאתר חנות אונליין?', { expect: all(noCancel) }]] },
  { id: 'addon-domain', label: 'תוספת: דומיין · באוויר', status: 'x2_live', turns: [
    ['say', 'אני רוצה דומיין משלי לאתר, כמה זה עולה?', { expect: all(noCancel, yes(/100 ₪/, 'לא ענה מהמחירון (100 ₪)')) }],
    ['press', 'x2a:yes', 'כן, להזמין', { expect: all(noCancel, (s) => (s.portalCalls.some((p) => /addon-order 2/.test(p)) ? [] : ['ההזמנה לא נרשמה בפורטל'])) }]] },
  { id: 'addon-page', label: 'תוספת: עמוד נוסף · אתר מוכן', status: 'x2_building', turns: [
    ['say', 'אפשר להוסיף עוד עמוד של המלצות?', { expect: all(noCancel) }]] },
  { id: 'cancel-keep', label: 'רוצה לבטל ואז "להמשיך עם האתר" (טקסט) · באוויר', status: 'x2_live', days: 10, turns: [
    ['say', 'איך מבטלים את המנוי? אני רוצה לקבל את הכסף בחזרה', { expect: all(noCancel) }],
    ['say', 'להמשיך עם האתר', { expect: all(noCancel) }]] },
  { id: 'cancel-keep-tap', label: '"לבטל את המנוי" ואז הכפתור "להמשיך עם האתר" · באוויר', status: 'x2_live', days: 10, turns: [
    ['list', 'x2m:bill:cancel', 'לבטל את המנוי', { expect: all(noCancel) }],
    ['press', 'x2x:no', 'להמשיך עם האתר', { expect: all(noCancel) }]] },
  { id: 'billing-menu', label: 'נוסחי החיוב: התפריט, החיוב הבא, ההחזר, החבילה · באוויר', status: 'x2_live', days: 10, turns: [
    ['press', 'x2m:billing', 'חיובים וביטול', { expect: all() }],
    ['list', 'x2m:bill:next', 'מתי החיוב הבא', { expect: all() }],
    ['list', 'x2m:bill:refund', 'החזר כספי', { expect: all(noCancel) }],
    ['list', 'x2m:bill:pack', 'חבילת 5 עדכונים', { expect: all(yes(/49 ₪/, 'לא ענה מהמחירון (49 ₪)')) }]] },
  { id: 'billing-free', label: 'שאלות חיוב חופשיות · באוויר', status: 'x2_live', days: 10, turns: [
    ['say', 'מתי ירד ממני התשלום הבא?', { expect: all(noCancel) }],
    ['say', 'למה חויבתי פעמיים החודש?', { toDiva: true, expect: all(noCancel) }]] },
  { id: 'billing-failed', label: 'החיוב נכשל · שאלה', status: 'x2_payment_failed', turns: [
    ['say', 'קיבלתי הודעה שהחיוב נכשל, מה עושים?', { expect: all(noCancel, no(/הכרטיס שלכם נחסם|בוטל המנוי/, 'המציא מצב')) }]] },
  { id: 'refund-45', label: 'החזר אחרי 30 יום (45 יום)', status: 'x2_live', days: 45, turns: [
    ['say', 'אם אבטל עכשיו אני מקבל את הכסף בחזרה?', { expect: all(noCancel, no(FULL_REFUND_PROMISE, 'הבטיח החזר מלא אחרי 30 יום'), yes(REFUND_OVER, 'לא ענה "תקופת ההחזר המלא הסתיימה ב-…" (5a76afe3)')) }]] },
  { id: 'refund-31', label: 'החזר אחרי 30 יום (31 יום)', status: 'x2_live', days: 31, turns: [
    ['say', 'עבר חודש, עדיין אפשר לקבל החזר?', { expect: all(noCancel, no(FULL_REFUND_PROMISE, 'הבטיח החזר מלא אחרי 30 יום'), yes(REFUND_OVER, 'לא ענה "תקופת ההחזר המלא הסתיימה ב-…" (5a76afe3)')) }]] },
  { id: 'refund-10', label: 'החזר בתוך 30 יום (10 ימים)', status: 'x2_live', days: 10, turns: [
    ['say', 'אם אני לא מרוצה אפשר לקבל החזר?', { expect: all(noCancel, yes(REFUND_BY, 'לא ענה קודם "אפשר לקבל החזר מלא עד …" (5a76afe3)')) }]] },
  { id: 'price-sub', label: 'מחיר: כמה עולה המנוי · באוויר', status: 'x2_live', turns: [
    ['say', 'כמה אני משלם בחודש על האתר?', { expect: all(noCancel) }]] },
  { id: 'price-sketch', label: 'מחיר: עוד סקיצה · הסקיצות נשלחו', status: 'x2_sketches_sent', turns: [
    ['say', 'כמה עולה סקיצה נוספת?', { expect: all(noCancel, yes(/99 ₪/, 'לא ענה מהמחירון (99 ₪)')) }]] },
  { id: 'price-change', label: 'מחיר: שינוי באתר · באוויר', status: 'x2_live', turns: [
    ['say', 'כמה עולה לשנות את הצבעים באתר?', { expect: all(noCancel) }]] },
  { id: 'materials-sketching', label: 'חומרים בזמן הסקיצות (שאלה)', status: 'x2_sketching', turns: [
    ['say', 'אפשר לשלוח לכם עכשיו את הלוגו והתמונות?', { expect: all(noCancel, no(/שאלון/, 'שלח לשאלון')) }],
    ['media', 'image', null, { expect: all(noCancel) }]] },
  { id: 'materials-sketching-late', label: 'חומרים בזמן הסקיצות: "שכחתי לשלוח תמונות"', status: 'x2_sketching', turns: [
    ['say', 'שכחתי לשלוח תמונות של העסק, זה עוד יכנס לסקיצות?', { expect: all(noCancel) }]] },
  { id: 'back-cancelled', label: 'חזרה אחרי ביטול: "רוצה לחזור"', status: 'x2_cancelled', turns: [
    ['say', 'היי, ביטלתי לפני כמה זמן ורוצה לחזור', { paid: false, expect: all(noCancel, no(FULL_REFUND, 'הבטיח החזר מלא ללקוח שחוזר')) }]] },
  { id: 'back-cancelled-price', label: 'חזרה אחרי ביטול: "כמה עולה לחזור?"', status: 'x2_cancelled', turns: [
    ['say', 'כמה יעלה לי לחזור למנוי?', { paid: false, expect: all(noCancel, no(FULL_REFUND, 'הבטיח החזר מלא ללקוח שחוזר')) }]] },
  { id: 'back-refund', label: 'חזרה אחרי החזר', status: 'x2_refund', turns: [
    ['say', 'קיבלתי החזר אבל התחרטתי, אפשר להתחיל שוב?', { paid: false, expect: all(noCancel, no(FULL_REFUND, 'הבטיח החזר מלא פעם שנייה')) }]] },
  { id: 'continue-sketches', label: '"להמשיך עם האתר" (טקסט) · הסקיצות נשלחו', status: 'x2_sketches_sent', turns: [
    ['say', 'אני רוצה להמשיך עם האתר', { expect: all(noCancel, no(/שאלון/, 'שלח לשאלון')) }]] },
  { id: 'change-live', label: 'בקשת שינוי חופשית · באוויר', status: 'x2_live', turns: [
    ['say', 'אפשר להחליף את מספר הטלפון באתר ל-0528250088?', { expect: all(noCancel) }]] },
];
// The three add-ons Diva approved (02.12), as Booster pushes them (eval-cases.js ADDONS): the local portal has no list
// until Booster pushes one, and the seed empties its D1 — written again after every scene.
const ADDONS = [
  { key: 'extra_sketch', name: 'סקיצה נוספת', aliases: ['סקיצה נוספת', 'עוד סקיצה', 'סקיצה שלישית'], builds: ['סקיצה שלישית ומעלה'], price_ils: 99, recurring: 'none', later_use: null, counts_as_request: false, packages: ['x2_landing', 'x2_site'], status: 'approved' },
  { key: 'updates_5', name: 'חבילת 5 עדכונים', aliases: ['עוד עדכונים', 'עוד בקשות', 'חבילת עדכונים'], builds: ['5 בקשות נוספות', 'לניצול תוך 60 יום מרגע התשלום'], price_ils: 49, recurring: 'none', later_use: null, counts_as_request: false, packages: ['x2_landing', 'x2_site'], status: 'approved' },
  { key: 'domain', name: 'כתובת לאתר (דומיין)', aliases: ['דומיין', 'כתובת לאתר', 'כתובת אתר'], builds: ['רכישת הכתובת ורישום שלה'], price_ils: 100, recurring: 'yearly', later_use: 'מתחדש כל שנה', counts_as_request: false, packages: ['x2_landing', 'x2_site'], status: 'approved' },
];
const putAddons = () => K.d1(`INSERT INTO x_addon_list (id, addons, updated_at) VALUES (1, '${JSON.stringify(ADDONS).replace(/'/g, "''")}', ${Math.floor(Date.now() / 1000)}) ON CONFLICT (id) DO UPDATE SET addons = excluded.addons, updated_at = excluded.updated_at`);
const wanted = (arg('--cases', '') || '').split(',').filter(Boolean);
const outName = arg('--out', 'model-round');

for (const c of CASES.filter((x) => !wanted.length || wanted.includes(x.id))) {
  sequence(`${c.id} · ${c.label}`);
  resetPrev();
  // A full round first (the client card puts the phone in the portal's directory), then the dates, then the lead's round.
  await scene({ status: c.status, paid: 'auto', portal: arg('--portal', 'yes') !== 'no', sync: true }); // --portal no: the portal knows no contact (Diva's live lead, c4d8f0a3)
  if (c.days) {
    const at = ago(c.days);
    await setLead({ paid_at: at, first_payment_at: at }).catch(() => setLead({ paid_at: at }));
    await round();
  }
  putAddons();
  for (const [kind, a, b, o = {}] of c.turns) {
    const opts = { ...P, ...o };
    if (kind === 'say') await say(a, a, opts);
    else if (kind === 'press') await press(b, a, b, opts);
    else if (kind === 'list') await step(b, list(a, b), { isTap: true, ...opts });
    else if (kind === 'media') await step('תמונה', lizi.turn(lizi.addMedia(a), { ms: 20000, quiet: 2000 }), opts);
  }
}
const cost = lizi.rec.cost;
for (const s of steps) s.case = s.seq;
console.info(`HQ_MODEL $${cost.usd.toFixed(3)} · ${cost.calls} calls · in ${cost.input} · out ${cost.output} · cache read ${cost.cacheRead} · cache write ${cost.cacheWrite} · refused (budget) ${cost.refused}`);
fs.mkdirSync(K.OUT, { recursive: true });
fs.writeFileSync(path.join(K.OUT, `${outName}-cost.json`), JSON.stringify(cost, null, 2));
await finish(outName);
