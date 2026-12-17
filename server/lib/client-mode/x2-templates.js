// The Meta templates of Lizi's express messages — the first 12 are Diva's approved
// wording (version 3, approved 02.12), verbatim from
// lizi-wa-bot/אפיונים/2026-12-01-תבניות-אקספרס-לאישור.md.
// Submitted by scripts/create-x2-templates.mjs; sent by x2-outbox.js, whose
// params and buttons follow the {{n}} order and the button order below.
//
// Buttons: { qr: title } is a quick reply, { url: title } a URL button whose
// dynamic suffix is the lead's pay_token.
export const X2_PAY_URL_BASE = 'https://divazuc.com/express/start?t=';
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
const MORE = qr('תפריט ראשי', 'הכל בסדר');
const PACK_LINE = '• להוסיף 5 עדכונים ב-49 ₪ + מע"מ, לניצול תוך 60 יום מהתשלום, ולבצע הכל';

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
  x2_change_ready: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'השינוי "{{2}}" מוכן. כך הוא ייראה: {{3}}', VOICE, 'לפרסם באתר?'].join('\n'),
    example: ['דנה', 'החלפת תמונה בחלק הפותח', 'https://portal.divdev.co/x/abc'],
    buttons: qr('כן, לפרסם', 'יש הערות'),
  },
  x2_change_live: {
    category: 'UTILITY',
    // "עלה לאתר" instead of "באוויר" (Diva 16.12, message 6 of the request updates).
    body: ['שלום {{1}}, כאן ליזי.', 'השינוי "{{2}}" עלה לאתר: {{3}}', VOICE, 'הכל נראה טוב? אנא אשרו.'].join('\n'),
    example: ['דנה', 'החלפת תמונה בחלק הפותח', 'https://danapilates.co.il'],
    buttons: qr('מאושר', 'יש הערה'),
  },
  // ── A change request's updates (Booster x2-request-updates.ts, 16.12) — NOT approved yet: Diva approves the wording,
  // then she submits them and lists the names in LIZI_X2_TEMPLATES. Until then outside the 24 hours → a ready message to her.
  x2_request_queued: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'קיבלתי את הבקשה לאתר של {{2}}, והיא בתור לעבודה.',
      'היא נספרת בתור {{3}}. בקשות שנשארו לכם החודש: {{4}}.', 'כשהשינוי יעלה לאתר אשלח לכם הודעה. צריך עוד משהו?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', 'בקשה אחת', '9'],
    buttons: MORE,
  },
  x2_request_short_1: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'קיבלתי את הבקשה לאתר של {{2}}. היא נספרת בתור {{3}}, ונשארה לכם החודש בקשה אחת. מה מתאים לכם?',
      '• לבצע עכשיו את השינוי הראשון', PACK_LINE, '• לחכות לחודש הבא'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', '3 בקשות'],
    buttons: qr('רק הראשון', 'להוסיף 5 עדכונים', 'לחכות לחודש הבא'),
  },
  x2_request_short: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'קיבלתי את הבקשה לאתר של {{2}}. היא נספרת בתור {{3}}, ובקשות שנשארו לכם החודש: {{4}}. מה מתאים לכם?',
      '• לבצע עכשיו את {{5}}', PACK_LINE, '• לחכות לחודש הבא'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', '3 בקשות', '2', '2 השינויים הראשונים'],
    buttons: qr('רק הראשונים', 'להוסיף 5 עדכונים', 'לחכות לחודש הבא'),
  },
  x2_request_none: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'קיבלתי את הבקשה לאתר של {{2}}. העדכונים של החודש נוצלו.',
      'אפשר להוסיף עכשיו חבילה של 5 עדכונים ב-49 ₪ + מע"מ, והעדכונים לניצול תוך 60 יום מרגע התשלום. להוסיף?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס'],
    buttons: qr('כן, להוסיף', 'לחכות לחודש הבא'),
  },
  x2_request_review: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'קיבלתי את הבקשה לאתר של {{2}}. דיוה עוברת עליה קודם, ואעדכן אתכם כשהעבודה עליה מתחילה.',
      'צריך עוד משהו?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס'],
    buttons: MORE,
  },
  x2_request_started: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'העבודה על הבקשה לאתר של {{2}} התחילה. כשהשינוי יעלה לאתר אשלח לכם הודעה עם קישור.',
      'צריך עוד משהו?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס'],
    buttons: MORE,
  },
  x2_pack_link: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'זה הקישור לתשלום על 5 העדכונים הנוספים (49 ₪ + מע"מ): {{2}}',
      'העדכונים לניצול תוך 60 יום מרגע התשלום, ומיד אחרי התשלום הרשימה שלכם עוברת לעבודה.', 'צריך עוד משהו?'].join('\n'),
    example: ['דנה', 'https://booster.divdev.co/pay/abc'],
    buttons: MORE,
  },
  x2_pack_paid: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'קיבלתי את התשלום והרחבתי את החבילה ב-5 עדכונים. אפשר לנצל אותם עד {{2}} (60 יום מהתשלום).',
      'הרשימה שלכם עוברת עכשיו לעבודה. צריך עוד משהו?'].join('\n'),
    example: ['דנה', 'יום ראשון 14.2'],
    buttons: MORE,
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
      ? { type: 'URL', text: b.url, url: `${X2_PAY_URL_BASE}{{1}}`, example: [`${X2_PAY_URL_BASE}abc123`] }
      : { type: 'QUICK_REPLY', text: b.qr })),
  });
  return { name, language: 'he', category: t.category, components };
}
