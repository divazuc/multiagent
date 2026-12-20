// The 12 Meta templates of Lizi's express messages — Diva's approved wording
// (version 3, approved 02.12), verbatim from
// lizi-wa-bot/אפיונים/2026-12-01-תבניות-אקספרס-לאישור.md.
// Submitted by scripts/create-x2-templates.mjs; sent by x2-outbox.js, whose
// params and buttons follow the {{n}} order and the button order below.
//
// Buttons: { qr: title } is a quick reply, { url: title } a URL button whose
// dynamic suffix is the lead's pay_token (or, with `base`, what follows that base).
export const X2_PAY_URL_BASE = 'https://divazuc.com/express/start?t=';
// The sketches' URL button: its dynamic part is the whole host of the temporary address.
export const X2_SKETCH_URL_BASE = 'https://';
export const X2_OPT_OUT_FOOTER = 'לא רוצים עוד הודעות? כתבו "הסר"';
const VOICE = 'אפשר גם לכתוב או להקליט הודעה קולית.';
const qr = (...titles) => titles.map((t) => ({ qr: t }));

const D1_BODY = [
  'שלום {{1}}, כאן ליזי. מחר התהליך שהתחלתם יימחק כולו: התשובות, הקבצים והפרטים שמסרתם על {{2}}. אחרי זה לא תקבלו ממני עוד הודעות.',
  'רוצים להשלים היום? {{3}}',
  'ואם לא עכשיו, תמיד אפשר להתחיל תהליך חדש, בהודעה אליי כאן. מה מתאים לכם?',
].join('\n');
const D1_EXAMPLE = ['דנה', 'סטודיו דנה לפילאטיס', 'https://divazuc.com/express/q'];
const MATERIALS_BUTTONS = qr('להשלים עכשיו', 'יש לי שאלה', 'לא מעוניינים');
const PURGE_BUTTONS = qr('להמשיך להזמנה', 'יש לי שאלה', 'לא מעוניינים');

export const X2_META_TEMPLATES = {
  x2_materials_reminder: {
    category: 'MARKETING',
    body: ['שלום {{1}}, כאן ליזי, העוזרת של דיוה אוסט.', 'כדי להתקדם לאתר של {{2}} חסרים עוד {{3}}.',
      'כשהכל מלא עוברים לתשלום, ומשם מתחילה העבודה על הסקיצות.', VOICE, 'להשלים עכשיו?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', '3 פרטים'],
    footer: X2_OPT_OUT_FOOTER,
    buttons: MATERIALS_BUTTONS,
  },
  x2_materials_reminder_2: {
    category: 'MARKETING',
    body: ['שלום {{1}}, כאן ליזי.', 'השאלון של {{2}} כמעט מוכן, נשאר להשלים {{3}}.',
      'כשהכל מלא עוברים לתשלום, ומשם מתחילה העבודה על הסקיצות.', VOICE, 'להשלים עכשיו?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', '3 פרטים'],
    footer: X2_OPT_OUT_FOOTER,
    buttons: MATERIALS_BUTTONS,
  },
  x2_pay_reminder: {
    category: 'MARKETING',
    body: ['שלום {{1}}, כאן ליזי.', 'כל החומרים לאתר של {{2}} מוכנים ומחכים. העבודה על שתי הסקיצות מתחילה מיד אחרי התשלום.',
      VOICE, 'להשלים עכשיו?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס'],
    footer: X2_OPT_OUT_FOOTER,
    buttons: [{ url: 'לתשלום' }, ...qr('יש לי שאלה', 'לא מעוניינים')],
  },
  x2_purge_d7: {
    category: 'MARKETING',
    body: ['שלום {{1}}, כאן ליזי.', 'ההזמנה של האתר ל{{2}} שמורה עד {{3}}, ואחרי זה תימחק.', 'מה נשאר: {{4}}.',
      'ממשיכים מאיפה שעצרתם: {{5}}', VOICE, 'להמשיך להזמנה?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', 'יום ראשון 28.12', '3 פרטים בשאלון', 'https://divazuc.com/express/q'],
    footer: X2_OPT_OUT_FOOTER,
    buttons: PURGE_BUTTONS,
  },
  x2_purge_d5: {
    category: 'MARKETING',
    body: ['שלום {{1}}, כאן ליזי. נשארו עוד {{2}} ימים.', 'ב-{{3}} יימחקו התשובות והקבצים ששלחתם על {{4}}.', 'מה נשאר: {{5}}.',
      'כדי לשמור אותם, משלימים כאן: {{6}}', VOICE, 'להמשיך עכשיו?'].join('\n'),
    example: ['דנה', '5', 'יום ראשון 28.12', 'סטודיו דנה לפילאטיס', 'רק התשלום', 'https://divazuc.com/express/start?t=abc'],
    footer: X2_OPT_OUT_FOOTER,
    buttons: PURGE_BUTTONS,
  },
  x2_purge_d1: {
    category: 'MARKETING',
    body: D1_BODY,
    example: D1_EXAMPLE,
    buttons: qr('להשלים היום', 'להתחיל מחדש בהמשך', 'להאריך ב-3 ימים'),
  },
  // The same warning at the end of the one 3-day extension, without the extend button.
  x2_purge_d1_final: {
    category: 'MARKETING',
    body: D1_BODY,
    example: D1_EXAMPLE,
    buttons: qr('להשלים היום', 'להתחיל מחדש בהמשך'),
  },
  x2_materials_done: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'מעולה, יש את כל מה שצריך לאתר של {{2}}. נשאר רק התשלום הראשון: {{3}} ₪ + מע"מ לחודש, בלי התחייבות.',
      VOICE, 'לשלוח קישור לתשלום?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', '199'],
    buttons: qr('כן, לשלוח קישור', 'יש לי שאלה'),
  },
  x2_paid: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'התשלום התקבל, תודה. שתי הסקיצות של {{2}} יגיעו לכאן עד {{3}}.', VOICE, 'רוצים להוסיף משהו בינתיים?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', 'יום רביעי 17.12'],
    buttons: qr('שליחת חומרים', 'לא, מחכים לסקיצות'),
  },
  x2_sketches_ready: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'שתי הסקיצות של {{2}} מוכנות: {{3}}', 'כל אחת נראית כמו אתר אמיתי, במחשב ובטלפון.', VOICE, 'מה בוחרים?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', 'https://portal.divdev.co/x/abc'],
    buttons: qr('בוחרים בסקיצה 1', 'בוחרים בסקיצה 2', 'רוצים תיקונים'),
  },
  // Spec 2026-12-16 §6: both sketch links in the body and a URL button to the chooser page (the root of the
  // temporary address; {{1}} of the button = its host). A new name, so the approved x2_sketches_ready keeps
  // going out (with the chooser link) until Meta approves this one and it is listed in LIZI_X2_TEMPLATES.
  x2_sketches_ready_v2: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'שתי הסקיצות של {{2}} מוכנות לצפייה:', 'סקיצה 1: {{3}}', 'סקיצה 2: {{4}}',
      'כל אחת נראית כמו אתר אמיתי, במחשב ובטלפון. איזו אהבתם יותר?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', 'https://s-a7k2q9.divdev.co/variation-1', 'https://s-a7k2q9.divdev.co/variation-2'],
    buttons: [{ url: 'לצפייה בסקיצות', base: X2_SKETCH_URL_BASE, example: 's-a7k2q9.divdev.co' }, ...qr('בוחרים בסקיצה 1', 'בוחרים בסקיצה 2', 'רוצים תיקונים')],
  },
  x2_change_ready: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'השינוי "{{2}}" מוכן. כך הוא ייראה: {{3}}', VOICE, 'לפרסם באתר?'].join('\n'),
    example: ['דנה', 'החלפת תמונה בחלק הפותח', 'https://portal.divdev.co/x/abc'],
    buttons: qr('כן, לפרסם', 'יש הערות'),
  },
  x2_change_live: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'השינוי "{{2}}" באוויר: {{3}}', VOICE, 'הכל נראה טוב? אנא אשרו.'].join('\n'),
    example: ['דנה', 'החלפת תמונה בחלק הפותח', 'https://danapilates.co.il'],
    buttons: qr('מאושר', 'יש הערה'),
  },
};

export const varCount = (body) => new Set(body.match(/\{\{\d+\}\}/g) ?? []).size;

// The Graph API request body of one template.
export function metaPayload(name) {
  const t = X2_META_TEMPLATES[name];
  const components = [{ type: 'BODY', text: t.body, example: { body_text: [t.example] } }];
  if (t.footer) components.push({ type: 'FOOTER', text: t.footer });
  components.push({
    type: 'BUTTONS',
    buttons: t.buttons.map((b) => (b.url
      ? { type: 'URL', text: b.url, url: `${b.base ?? X2_PAY_URL_BASE}{{1}}`, example: [`${b.base ?? X2_PAY_URL_BASE}${b.example ?? 'abc123'}`] }
      : { type: 'QUICK_REPLY', text: b.qr })),
  });
  return { name, language: 'he', category: t.category, components };
}
