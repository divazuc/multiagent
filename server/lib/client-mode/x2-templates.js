// The Meta templates of Lizi's express messages — the first 12 are Diva's approved
// wording (version 3, approved 02.12), verbatim from
// lizi-wa-bot/אפיונים/2026-12-01-תבניות-אקספרס-לאישור.md.
// Submitted by scripts/create-x2-templates.mjs; sent by x2-outbox.js, whose
// params and buttons follow the {{n}} order and the button order below.
//
// Buttons: { qr: title } is a quick reply, { url: title } a URL button whose
// dynamic suffix is the lead's pay_token (or, with `base`, what follows that base).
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
  // Diva's wording of 16.12 (17:42), approved, to submit: after payment, the summary
  // and the confirm that starts the sketches (x2-confirm.js).
  // scripts/create-x2-templates.mjs <waba> x2_paid_confirm
  x2_paid_confirm: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'התשלום התקבל, תודה!', 'זה מה שיש לי על {{2}}: {{3}}',
      'רוצים להוסיף משהו לפני שמתחילים את הסקיצות? אפשר לכתוב או להקליט הודעה קולית.',
      'כשתאשרו, שתי הסקיצות יהיו מוכנות תוך 48 שעות מרגע אישורכם, ותקבלו כאן הודעת עדכון.'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', 'דף נחיתה · שיעורי פילאטיס בתל אביב · צבעים: ירוק ושמנת · לוגו ו-6 תמונות'],
    buttons: qr('מאושר, נצא לדרך', 'רוצים להוסיף משהו'),
  },
  x2_sketches_ready: {
    category: 'UTILITY',
    body: ['שלום {{1}}, כאן ליזי.', 'שתי הסקיצות של {{2}} מוכנות: {{3}}', 'כל אחת נראית כמו אתר אמיתי, במחשב ובטלפון.', VOICE, 'מה בוחרים?'].join('\n'),
    example: ['דנה', 'סטודיו דנה לפילאטיס', 'https://portal.divdev.co/x/abc'],
    buttons: qr('בוחרים בסקיצה 1', 'בוחרים בסקיצה 2', 'רוצים תיקונים'),
  },
  // Diva's wording of 22.12 16:46, word for word: both sketch links and the three buttons (the choice, or a third
  // sketch). A new name, so the approved x2_sketches_ready keeps going out (with the chooser link) until Meta
  // approves this one and it is listed in LIZI_X2_TEMPLATES. Not submitted yet.
  x2_sketches_ready_v2: {
    category: 'UTILITY',
    body: ['שתי הסקיצות של {{1}} מוכנות!', '', 'סקיצה 1: {{2}}', 'סקיצה 2: {{3}}', '',
      'בחרו את הסקיצה שהסגנון שלה הכי קרוב אליכם. היא לא סופית: אחרי הבחירה נדייק אותה יחד, עם עד 3 סבבי תיקונים.', '',
      'במידה ואף אחת מהן לא מדברת אליכם, אפשר להזמין סקיצה נוספת ב-99 ₪ + מע"מ, בתשלום חד-פעמי.'].join('\n'),
    example: ['סטודיו דנה לפילאטיס', 'https://s-a7k2q9.divdev.co/variation-1', 'https://s-a7k2q9.divdev.co/variation-2'],
    buttons: qr('סקיצה 1', 'סקיצה 2', 'סקיצה נוספת ב-99 ₪'),
  },
  // The paid third sketch is ready (spec 2026-12-23 §6, proposed wording). Written, not submitted.
  x2_sketch3_ready: {
    category: 'UTILITY',
    body: ['הסקיצה הנוספת של {{1}} מוכנה!', '', 'סקיצה 1: {{2}}', 'סקיצה 2: {{3}}', 'סקיצה 3: {{4}}', '',
      'בחרו את הסקיצה שהסגנון שלה הכי קרוב אליכם. אחרי הבחירה נדייק אותה יחד, עם עד 3 סבבי תיקונים.'].join('\n'),
    example: ['סטודיו דנה לפילאטיס', 'https://s-a7k2q9.divdev.co/variation-1', 'https://s-a7k2q9.divdev.co/variation-2', 'https://s-a7k2q9.divdev.co/variation-3'],
    buttons: qr('סקיצה 1', 'סקיצה 2', 'סקיצה 3'),
  },
  // The flowchart of 23.12 (approved 22:12) and its wordings document ("עניתי", "באוויר", "החזר"). Written, not
  // submitted (the list: lizi-wa-bot/אפיונים/2026-12-24-ליזי-נוסחים-ותבניות-להגשה.md, section ב).
  // [חדש 12] a day after the summary (x2-followups.js).
  x2_confirm_reminder: {
    category: 'UTILITY',
    body: 'שלום {{1}}, הכל מוכן לסקיצות של {{2}}, ואני מחכה רק לאישור שלכם. מתחילים?',
    example: ['דנה', 'סטודיו דנה לפילאטיס'],
    buttons: qr('מאושר, נצא לדרך', 'רוצים להוסיף משהו'),
  },
  // [חדש 39] Lizi's two reminders (x2-followups.js), Diva's wordings approved 24.12 09:28 ("כן, להכין"). Written, not
  // submitted. A lead's reminder carries the opt-out footer like the other lead reminders; the sketches one goes to a
  // paying client, who is never removed (Diva 24.12), so no footer.
  // A day after the opening, the questionnaire not started.
  x2_start_reminder: {
    category: 'MARKETING',
    body: 'רק מזכירה שאנחנו עדיין באמצע התהליך, ואפשר להמשיך אותו כאן. עצרנו לפני השאלון, שלוקח כ-5 דקות. מתחילים?',
    example: [],
    footer: X2_OPT_OUT_FOOTER,
    buttons: qr('יאללה, מתחילים', 'יש לי שאלה'),
  },
  // Two days after "הסקיצות מוכנות" without a choice. Meta takes no line break inside a variable: one per link.
  x2_sketches_reminder: {
    category: 'UTILITY',
    body: ['שתי הסקיצות של {{1}} מחכות לבחירה שלכם:', 'סקיצה 1: {{2}}', 'סקיצה 2: {{3}}', 'מה בוחרים?'].join('\n'),
    example: ['סטודיו דנה לפילאטיס', 'https://s-a7k2q9.divdev.co/variation-1', 'https://s-a7k2q9.divdev.co/variation-2'],
    buttons: qr('סקיצה 1', 'סקיצה 2', 'סקיצה נוספת ב-99 ₪'),
  },
  // [חדש 18] Booster's x2_site_ready.
  x2_site_ready: {
    category: 'UTILITY',
    body: 'האתר של {{1}} מוכן: {{2}}. להעלות אותו לאוויר?',
    example: ['סטודיו דנה לפילאטיס', 'https://s-a7k2q9.divdev.co'],
    buttons: qr('כן, להעלות', 'יש לי תיקונים'),
  },
  // [חדש 19] Booster's x2_site_live.
  x2_site_live: {
    category: 'UTILITY',
    body: 'מזל טוב, האתר של {{1}} באוויר: {{2}}. מעכשיו יש לכם עד 10 עדכונים בחודש, ומבקשים אותם כאן.',
    example: ['סטודיו דנה לפילאטיס', 'https://danapilates.co.il'],
    buttons: qr('בקשת עדכון'),
  },
  // [חדש 23], extended (the recommended option of the document). No buttons.
  x2_refund_done: {
    category: 'UTILITY',
    body: 'ההחזר בוצע, והכסף חוזר לאמצעי התשלום שבו שילמתם. המנוי בוטל, ולא יהיו חיובים נוספים. תודה שניסיתם אותנו!',
    example: [],
    buttons: [],
  },
  // Stage 18, Diva's [failed] without the last day and the link (Booster does not send them today).
  x2_charge_failed: {
    category: 'UTILITY',
    body: 'החיוב החודשי של {{1}} לא עבר. כדי שהאתר יישאר באוויר צריך לעדכן אמצעי תשלום. לעדכן עכשיו?',
    example: ['סטודיו דנה לפילאטיס'],
    buttons: qr('לעדכן עכשיו'),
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
  // The add-on's one-time payment link and "paid" (Diva's approved wording, 17.12) — one template per shape.
  x2_addon_pay: {
    category: 'UTILITY',
    body: ['שלום {{1}}, הנה הקישור לתשלום על {{2}}:', '{{3}}', 'הסכום: {{4}} ₪ + מע"מ, תשלום חד-פעמי.',
      'מיד אחרי התשלום מתחילים לעבוד על זה.', VOICE].join('\n'),
    example: ['דנה', 'סקיצה נוספת', 'https://www.greeninvoice.co.il/p/abc', '99'],
    buttons: [],
  },
  x2_addon_pay_yearly: {
    category: 'UTILITY',
    body: ['שלום {{1}}, הנה הקישור לתשלום על {{2}}:', '{{3}}', 'הסכום: {{4}} ₪ + מע"מ לשנה.',
      'מיד אחרי התשלום מתחילים לעבוד על זה.', VOICE].join('\n'),
    example: ['דנה', 'כתובת לאתר (דומיין)', 'https://www.greeninvoice.co.il/p/abc', '100'],
    buttons: [],
  },
  x2_addon_pay_pack: {
    category: 'UTILITY',
    body: ['שלום {{1}}, הנה הקישור לתשלום על {{2}}:', '{{3}}', 'הסכום: {{4}} ₪ + מע"מ, תשלום חד-פעמי.',
      '5 העדכונים לניצול תוך 60 יום מרגע התשלום. ברגע שהתשלום עובר, החבילה מתרחבת.', VOICE].join('\n'),
    example: ['דנה', 'חבילת 5 עדכונים', 'https://www.greeninvoice.co.il/p/abc', '49'],
    buttons: [],
  },
  x2_addon_paid: {
    category: 'UTILITY',
    body: ['התשלום על {{1}} התקבל, תודה! מתחילים לעבוד על זה, ואעדכן כשזה באתר.', VOICE].join('\n'),
    example: ['סקיצה נוספת'],
    buttons: [],
  },
  x2_addon_paid_pack: {
    category: 'UTILITY',
    body: ['התשלום התקבל, תודה! החבילה הורחבה ב-5 עדכונים נוספים.',
      'הם לניצול תוך 60 יום מרגע התשלום, עד {{1}}. עדכון שלא נוצל עד אז לא נשמר.',
      'אפשר לשלוח בקשה חדשה כבר עכשיו.', VOICE].join('\n'),
    example: ['14.2.2027'],
    buttons: [],
  },
};

// The rule of 23.12: no voice line and no "הכל בסדר" in a template. An approved template does not change at Meta, so
// each of these goes in again under a new name (_v2): the same wording without the line (the list:
// lizi-wa-bot/אפיונים/2026-12-24-ליזי-כל-התבניות-להגשה.html), the same variables, the buttons without "הכל בסדר".
// x2-outbox.js sends the _v2 once it is listed in LIZI_X2_TEMPLATES; until then the old name, as before.
// x2_sketches_ready_v2 is its own wording (22.12, above), not one of these.
export const X2_V2_OF = new Set(['x2_materials_reminder', 'x2_materials_reminder_2', 'x2_pay_reminder', 'x2_purge_d7',
  'x2_purge_d5', 'x2_materials_done', 'x2_paid', 'x2_paid_confirm', 'x2_change_ready', 'x2_change_live',
  'x2_request_queued', 'x2_request_review', 'x2_request_started', 'x2_addon_pay', 'x2_addon_pay_yearly',
  'x2_addon_pay_pack', 'x2_addon_paid', 'x2_addon_paid_pack']);
export const X2_ALL_GOOD = 'הכל בסדר';
const withoutVoice = (body) => body.split('\n').filter((l) => l !== VOICE)
  .map((l) => l.replace(' אפשר לכתוב או להקליט הודעה קולית.', '')).join('\n');
for (const name of X2_V2_OF) {
  const t = X2_META_TEMPLATES[name];
  X2_META_TEMPLATES[`${name}_v2`] = { ...t, body: withoutVoice(t.body), buttons: t.buttons.filter((b) => b.qr !== X2_ALL_GOOD) };
}

export const varCount =(body) => new Set(body.match(/\{\{\d+\}\}/g) ?? []).size;

// The Graph API request body of one template.
export function metaPayload(name) {
  const t = X2_META_TEMPLATES[name];
  // A body without variables (x2_refund_done) goes without an example: Meta refuses an empty one.
  const components = [{ type: 'BODY', text: t.body, ...(t.example.length ? { example: { body_text: [t.example] } } : {}) }];
  if (t.footer) components.push({ type: 'FOOTER', text: t.footer });
  if (t.buttons.length) components.push({
    type: 'BUTTONS',
    buttons: t.buttons.map((b) => (b.url
      ? { type: 'URL', text: b.url, url: `${b.base ?? X2_PAY_URL_BASE}{{1}}`, example: [`${b.base ?? X2_PAY_URL_BASE}${b.example ?? 'abc123'}`] }
      : { type: 'QUICK_REPLY', text: b.qr })),
  });
  return { name, language: 'he', category: t.category, components };
}
