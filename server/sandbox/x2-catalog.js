// What the express cases must cover (task "ליזי בוחן 2", 23.12): every button id of the mapping
// (אפיונים/2026-12-22-מיפוי-אקספרס-הודעות-כפתורים.md §3) and every row × message type of its table (§5),
// plus the shared pieces of the cases (sandbox/cases/x2-*.js). sandbox/coverage.mjs fails when an id or a
// row (or a cell that is not "—") has no case.
//
// What is right: first the panel flowchart Diva approved on 23.12 14:35, then the mapping. The flowchart's
// decisions that are written down (חבילות-אקספרס-2-0/decisions.md 22.12–23.12) are in FLOW below; a gap
// against them is a failure marked notBuilt. "יש לי שאלה" stays where the flowchart has it (14:54) — every
// place it appears is in ASK_AT, so taking it off one step later is one line here and one in x2-texts.js.

// ── every button id (§3) — and the flowchart's new ones (branch claude/hq-1cb7ddc6, not on this branch yet) ──
export const BUTTONS = {
  'x2:start': 'יאללה, מתחילים / להשלים עכשיו / להמשיך להזמנה / להשלים היום',
  'x2:question': 'יש לי שאלה',
  'x2:ok': 'הכל עובד',
  'x2:code': 'לשלוח קוד חדש',
  'x2:paylink': 'כן, לשלוח קישור',
  'x2:optout': 'לא מעוניינים',
  // "הסר" by the stage (Diva 24.12): the lead's question, and the paying client's.
  'x2:optyes': 'כן, להפסיק',
  'x2:optno': 'לא, להמשיך (ליד)',
  'x2o:diva': 'כן, לכתוב לדיוה',
  'x2o:back': 'לא, להמשיך (לקוח משלם)',
  'x2:later': 'להתחיל מחדש בהמשך',
  'x2:extend': 'להאריך ב-3 ימים',
  'x2m:status': 'מה מצב האתר',
  'x2m:resume': 'להשלים את השאלון / להשלים עכשיו',
  'x2m:question': 'יש לי שאלה (תפריט)',
  'x2m:menu': 'תפריט ראשי',
  'x2m:ok': 'הכל בסדר',
  'x2m:request': 'בקשת עדכון',
  'x2m:materials': 'שליחת חומרים (תפריט)',
  'x2m:billing': 'חיוב וביטול',
  'x2m:mat:logo': 'לוגו',
  'x2m:mat:photos': 'תמונות',
  'x2m:mat:texts': 'טקסטים',
  'x2m:mat:other': 'משהו אחר',
  'x2m:bill:next': 'מתי החיוב הבא',
  'x2m:bill:refund': 'עד מתי החזר מלא',
  'x2m:bill:cancel': 'לבטל את המנוי',
  'x2m:bill:pack': 'חבילת 5 עדכונים',
  'x2u:add': 'כן, אוסיף',
  'x2u:wait': 'לא, מחכים',
  'x2h:write': 'כן, אכתוב',
  'x2h:no': 'לא צריך',
  'x2p:go': 'מאושר, נצא לדרך',
  'x2p:more': 'רוצים להוסיף משהו',
  'x2p:add': 'שליחת חומרים (אחרי התשלום)',
  'x2p:no': 'לא, מחכים לסקיצות',
  'x2s:1': 'סקיצה 1',
  'x2s:2': 'סקיצה 2',
  'x2s:notes': 'רוצים תיקונים (ישן)',
  'x2s:fix': 'יש לי תיקונים',
  'x2s:ok': 'הכל מושלם אוהבים ככה',
  'x2s:extra': 'סקיצה נוספת ב-99 ₪ (תרשים 22.12)',
  'x2s:3': 'סקיצה 3 (תרשים 22.12)',
  'x2c:publish': 'כן, לפרסם',
  'x2c:notes': 'יש הערות',
  'x2c:ok': 'מאושר',
  'x2c:note': 'יש הערה',
  'x2r:part': 'רק הראשונים',
  'x2r:pack': 'להוסיף 5 עדכונים',
  'x2r:wait': 'לחכות לחודש הבא',
  'x2r:yes': 'כן, לבצע',
  'x2r:fix': 'לתקן את הרשימה',
  'x2a:yes': 'כן, להזמין',
  'x2a:no': 'לא עכשיו',
  'x2x:yes': 'כן, לבטל ולקבל החזר',
  'x2x:no': 'להמשיך עם האתר',
  'x2b:yes': 'כן (שאלה של הסוכן)',
  'x2b:no': 'לא (שאלה של הסוכן)',
  'close:yes': 'כן, מאושר (בקשה מוכנה)',
  'close:fix': 'עוד לא, צריך תיקונים',
};

// ── the table (§5): rows = where the customer is, columns = what he sends. '—' cells need no case. ──
export const COLS = {
  free: 'טקסט חופשי לא מזוהה', price: 'שאלה על מחיר/תנאים', hi: '"היי" / אימוג\'י', voice: 'הקלטה',
  image: 'תמונה / מסמך', old: 'כפתור ישן', double: 'לחיצה כפולה', diva: 'בקשה לדבר עם דיוה', down: 'בוסטר/פורטל למטה',
};
export const ROWS = {
  new: { name: 'לא התחיל (חדש)', none: ['old'] },
  filling: { name: 'באמצע השאלון / חסר חומר', none: [] },
  pay: { name: 'מוכן לתשלום', none: [] },
  unclear: { name: 'יצא מהתשלום / לא ברור', none: [] },
  confirm: { name: 'שילם, מחכה לאישור', none: [] },
  sketches: { name: 'סקיצות בהכנה / מוכנות / תיקונים (מצב לקוחות דולק)', none: [] },
  sketches_off: { name: 'כנ"ל, מצב לקוחות כבוי', none: [] },
  live: { name: 'באוויר', none: [] },
  charge_failed: { name: 'חיוב נכשל', none: ['old', 'double', 'down'] },
  cancel: { name: 'ביטול', none: ['down'] },
  deleted: { name: 'טיוטה שנמחקה (אחרי 30 יום)', none: ['down'] },
  opted_out: { name: 'ביקש להפסיק ("הסר")', none: ['down'] },
};

// ── the flowchart's written-down decisions a case checks against (the gap label of notBuilt) ──
export const FLOW = {
  noAllGood: '22.12 16:42: הכפתור "הכל עובד" יורד מתחת לקישור',
  buttonsOnly: '22.12 15:54: לפני התשלום כפתורים בלבד, בלי "אפשר לכתוב או להקליט"',
  midFlow: '23.12 12:29: מי שכותב באמצע מקבל תזכורת שהוא באמצע וחוזר בדיוק לנקודה',
  askDiva: '23.12 12:29: שאלה ספציפית עוברת לדיוה, והלקוח נשאל "כן, להמשיך" / "לא, צריך שדיוה תענה קודם" (נוסח מחכה לאישור)',
  answered: '22.12 14:00: תמיד יש מענה הגיוני שמפנה להמשך התהליך',
  askAnswered: '23.12 14:52: מי שכותב שאלה מיוזמתו מקבל תשובה וחזרה לשלב',
  sketchesReady: '22.12 16:46: "הסקיצות מוכנות" בנוסח המאושר, עם סקיצה 1 · סקיצה 2 · סקיצה נוספת ב-99 ₪ (ענף 1cb7ddc6)',
  pickFirst: '22.12 16:42: בוחרים רק סקיצה 1 או 2; תיקונים לפני בחירה מקבלים שוב את הבחירה (ענף 1cb7ddc6)',
  extraSketch: '22.12 16:44: סקיצה נוספת ב-99 ₪ ככפתור, ומשם סקיצה 3 (ענף 1cb7ddc6)',
  deadButtons: '22.12 14:00: כפתור בלי מענה (התיקון בענף 36765f8c)',
  payClaim: '22.12 15:55: "השלמתי את התשלום" → "תודה! אני בודקת שהתשלום נקלט..." (ענף 36765f8c)',
  notSaved: '22.12 19:13: בוסטר לא שמר → "קיבלתי, תודה! אני רק מוודאת שזה נרשם אצלנו..." (ענף 1a7e9a2a)',
  oldBot: 'מיפוי §5 חור 4: ההודעה לא הולכת לבוט הלידים הישן',
  divaInConfirm: 'מיפוי §5 חור 7: "דיוה" בזמן ההמתנה לאישור היא בקשה לדבר איתה, לא הוספה',
  // the panel flowchart of 23.12 14:35 (task 4ב): expectations of cases 1–7 that contradicted it, now by it
  noOk: 'תרשים 23.12 14:35, כללים: "הכל בסדר" / "הכל עובד" יורדים',
  fixAnswer: 'תרשים 23.12 14:35, שלב 5: מוכן לתשלום עם "כן, לשלוח קישור" · "לתקן תשובה" · "יש לי שאלה"',
  fixList: 'תרשים 23.12 14:35, שלב 10: התיקונים חוזרים כרשימה עם מספר הסבב, "כן, לשלוח" · "לתקן את הרשימה", ורק אז נרשמים',
};

// Where "יש לי שאלה" appears today (14:54: as in the flowchart, easy to take off a step later).
export const ASK_AT = ['x2Welcome', 'x2Resume / X2_CODE_WAIT', 'x2Extended', 'x2_materials_daily', 'x2_pay_reminder', 'x2_purge_d7/d5', 'x2_materials_done', 'MENU_PREPAID', 'MENU_PAID', 'prepaidStatusText'];

// ── shared pieces of the cases ──
// Every express switch on, the approved templates listed (as in Railway after 17.12).
export const ON = {
  LIZI_X2_MENUS: 'on', LIZI_X2_FAQ: 'on', LIZI_X2_REMINDERS: 'on', LIZI_X2_CANCEL: 'on', LIZI_X2_ADDONS: 'on', LIZI_X2_REQUESTS: 'on',
  LIZI_X2_TEMPLATES: 'x2_materials_reminder,x2_materials_reminder_2,x2_pay_reminder,x2_purge_d7,x2_purge_d5,x2_purge_d1,x2_purge_d1_final,x2_materials_done,x2_paid,x2_paid_confirm,x2_sketches_ready,x2_change_ready,x2_change_live',
};
export const W = (extra = {}) => ({ env: ON, ...extra });
export const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
export const LINK = 'https://divazuc.com/express/questionnaire';
export const SKETCH_URL = 'https://sandbox-biz.example.com';

// The message the site opens in WhatsApp (the button "אשמח להתחיל את השאלון" on divazuc.com, 22.12).
export const SITE = 'היי ליזי, אשמח להתחיל את השאלון של חבילות אקספרס';
export const enter = (extra = {}) => ({ say: SITE, expect: { match: '^היי, נעים מאוד', buttons: ['x2:start', 'x2:question'], codes: 0, noVoice: true, ...extra } });

// A reply that leads back into the flow before payment: the link, or a button that continues.
// The flowchart of 23.12 adds "כן, להמשיך בתהליך" ([חדש 40]) and "להמשיך בתהליך" ([חדש 5]).
export const BACK_PRE = ['x2:start', 'x2m:resume', 'x2:paylink', 'x2:code', 'x2k:go', 'x2q:back'];

// Booster's event params by key (what x2-outbox.js needs).
export const EV = {
  materials_daily: ['x2_materials_daily', { name: 'דיוה', business: 'עסק בדיקה', missing: ['logo'], link: LINK }],
  pay_reminder: ['x2_pay_reminder', { name: 'דיוה', business: 'עסק בדיקה', pay_url: 'https://pay.example.com/x', pay_token: 'tok' }],
  purge_d7: ['x2_purge_d7', { name: 'דיוה', business: 'עסק בדיקה', date: '2027-01-01', missing: ['logo'], link: LINK }],
  purge_d5: ['x2_purge_d5', { name: 'דיוה', business: 'עסק בדיקה', date: '2027-01-01', days_left: 5, missing: ['logo'], link: LINK }],
  purge_d1: ['x2_purge_d1', { name: 'דיוה', business: 'עסק בדיקה', date: '2027-01-01', link: LINK }],
  materials_done: ['x2_materials_done', { name: 'דיוה', business: 'עסק בדיקה', package_name: 'אתר תדמית', price: 1490, pay_url: 'https://pay.example.com/x', pay_token: 'tok' }],
  paid_confirm: ['x2_paid', { name: 'דיוה', business: 'עסק בדיקה', summary: 'עסק בדיקה · אתר תדמית · צבעים: כחול', confirm: true }],
  paid_old: ['x2_paid', { name: 'דיוה', business: 'עסק בדיקה', due: '2026-12-28' }],
  sketches_ready: ['x2_sketches_ready', { name: 'דיוה', business: 'עסק בדיקה', url: SKETCH_URL }],
  change_ready: ['x2_change_ready', { name: 'דיוה', title: 'מספר הטלפון', url: SKETCH_URL }],
  change_live: ['x2_change_live', { name: 'דיוה', title: 'מספר הטלפון', url: SKETCH_URL }],
  request_short: ['x2_request_received', { name: 'דיוה', state: 'short', units: 3, left: 1, request_id: 'req-sandbox-1', title: 'שינויים בעמוד הבית' }],
  request_queued: ['x2_request_received', { name: 'דיוה', state: 'queued', units: 1, left: 9, request_id: 'req-sandbox-2', title: 'טלפון חדש' }],
  request_started: ['x2_request_started', { name: 'דיוה', request_id: 'req-sandbox-2', title: 'טלפון חדש' }],
  addon_pay: ['x2_addon_pay', { name: 'דיוה', addon: 'דומיין', price: 120, link: 'https://pay.example.com/addon' }],
  addon_paid: ['x2_addon_paid', { name: 'דיוה', addon: 'דומיין' }],
};

// The portal's state of a paying client (billing answers).
export const XSTATE = { status: 'x2_live', next_charge_at: '2027-01-10', next_charge_ils: 390, refund_until: '2027-01-05', paid_at: '2026-12-06' };
