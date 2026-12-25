// Express cases 8: what the panel flowchart Diva approved on 23.12 14:35 has and cases 1–7 did not
// (task "ליזי בוחן 4ב", 23.12). The flowchart is kept in the vault: אפיונים/2026-12-23-תרשים-הפאנל-של-ליזי.md.
// A wording marked [חדש N] there is checked by a fragment of it (match), a button by its title (titles) — the ids of
// buttons that are not built yet are not known, so a tap on one goes with a placeholder id "fl:…".
// Everything here is a gap against the flowchart until the fix task (0fed8f6c) builds it: notBuilt carries the item.
import { W, SITE, enter, FLOW, MIN, HOUR, DAY, EV, BACK_PRE, SKETCH_URL, XSTATE } from '../x2-catalog.js';

const F = (n, what) => `תרשים 23.12 14:35, ${n}: ${what}`;
const REMIND = 'רק מזכירה שאנחנו עדיין באמצע התהליך';
const filling = { stage: 'questionnaire' };
const pay = { stage: 'pay' };
const paid = { stage: 'paid' };
const live = { stage: 'live' };
const summary = { ...paid, tick: HOUR, booster: EV.paid_confirm, expect: { match: 'התשלום התקבל, תודה!' } };
const ready = { stage: 'sketches', tick: HOUR, booster: EV.sketches_ready, expect: { answered: true } };
const PAY_BUTTONS = ['כן, לשלוח קישור', 'לתקן תשובה', 'יש לי שאלה'];
const NOT_PAID = ['לתשלום', 'כבר שילמתי', 'יש לי שאלה'];
const QUESTIONS = ['מחיר ומה כלול', 'מתי האתר מוכן', 'ביטול והחזר', 'כתובת לאתר', 'עדכונים באתר', 'מה להכין לשאלון', 'לדבר עם דיוה'];

export default [
  // ── before the subscription ──
  {
    id: 'x2-88', row: 'new', name: 'פנייה ראשונה לפי התרשים: הצגה, מה להכין, ורק אחרי "יאללה, מתחילים" הקישור והקוד',
    world: W(), steps: [
      { say: SITE, notBuilt: F('שלב 1 [חדש 1]', 'פנייה ראשונה בלי קוד, עם "מה להכין"'), expect: { match: 'אני ליזי, מנהלת האתר הווירטואלית של דיוה', titles: ['יאללה, מתחילים', 'יש לי שאלה'], codes: 0, noVoice: true } },
      { tap: ['x2:start', 'יאללה, מתחילים'], notBuilt: F('שלב 2 [חדש 30]', 'הקישור, והקוד בהודעה הבאה'), expect: { match: 'קוד הכניסה מגיע אליכם בהודעה הבאה, והוא תקף ל-10 דקות', titles: ['לשלוח קוד חדש', 'יש לי שאלה'], codes: 1 } },
    ],
  },
  {
    id: 'x2-89', row: 'new', name: 'לא לחצו על הפתיחה: תזכורת למחרת עם הכפתורים של אותו שלב',
    world: W(), steps: [
      enter(),
      // "למחרת": 23 hours after the opening, inside the 24 hours (task 6b9f2e19); once.
      { tick: 23 * HOUR, sweep: true, expect: { match: 'עצרנו לפני השאלון', titles: ['יאללה, מתחילים', 'יש לי שאלה'] } },
      { tick: DAY, sweep: true, expect: { silent: true } },
    ],
  },
  {
    id: 'x2-90', row: 'new', name: '"יש לי שאלה": רשימת השאלות, תשובה, ואז "להמשיך בתהליך" · "עוד שאלה"',
    world: W(), steps: [
      enter(),
      { tick: MIN, tap: ['x2:question', 'יש לי שאלה'], notBuilt: F('שאלות [חדש 4]', 'רשימת 7 השאלות'), expect: { match: 'בשמחה. על מה השאלה?', titles: QUESTIONS, noVoice: true } },
      { row: ['x2q:price', 'מחיר ומה כלול'], notBuilt: F('שאלות [חדש 5]', 'תשובה ואז "להמשיך בתהליך" · "עוד שאלה"'), expect: { answered: true, titles: ['להמשיך בתהליך', 'עוד שאלה'], diva: false } },
      { tap: ['x2q:more', 'עוד שאלה'], notBuilt: F('שאלות', '"עוד שאלה" מחזיר לרשימה'), expect: { titles: QUESTIONS } },
      { row: ['x2q:ready', 'מתי האתר מוכן'], notBuilt: F('שאלות', 'תשובה מהרשימה'), expect: { answered: true, titles: ['להמשיך בתהליך', 'עוד שאלה'] } },
      { tap: ['x2q:back', 'להמשיך בתהליך'], notBuilt: F('שאלות', '"להמשיך בתהליך" חוזר לשלב'), expect: { back: BACK_PRE } },
    ],
  },
  {
    id: 'x2-91', row: 'new', name: '"לדבר עם דיוה" מהרשימה: "כתבו לי כאן על מה מדובר", ההודעה הראשונה עוברת, ואחריה ליזי שקטה',
    world: W(), steps: [
      enter(),
      { tick: MIN, tap: ['x2:question', 'יש לי שאלה'], expect: { answered: true } },
      { row: ['x2q:diva', 'לדבר עם דיוה'], notBuilt: F('לדבר עם דיוה [חדש 6]', '"כתבו לי כאן על מה מדובר" · "לחזור לתהליך"'), expect: { match: 'כתבו לי כאן על מה מדובר, והיא תראה הכל', titles: ['לחזור לתהליך'], diva: true } },
      { say: 'רציתי לשאול על אתר גם לעסק השני שלי', cell: 'free', notBuilt: F('לדבר עם דיוה', 'ההודעה הראשונה עוברת לדיוה כשאלה ספציפית'), expect: { diva: true } },
      { say: 'יש לו גם אינסטגרם', notBuilt: F('לדבר עם דיוה', 'אחרי ההודעה הראשונה ליזי שקטה'), expect: { silent: true } },
      { tap: ['x2d:back', 'לחזור לתהליך'], notBuilt: F('כללים', 'שיחה חופשית נסגרת ב"לחזור לתהליך"'), expect: { back: BACK_PRE } },
    ],
  },
  {
    id: 'x2-92', row: 'filling', name: 'שאלה ספציפית באמצע השאלון: עוברת לדיוה, "לא, קודם תשובה מדיוה", ואחרי יום עסקים בלי תשובה',
    world: W({ start: Date.parse('2026-12-14T07:30:00Z') }), steps: [ // a Monday: the next business day is a day later
      enter(),
      { ...filling, tick: HOUR, say: 'אפשר לחבר את האתר לחנות שלי בשופיפיי?', cell: 'free', notBuilt: F('שאלה ספציפית [חדש 40]', 'העברה לדיוה ושאלה אם להמשיך'), expect: { match: 'העברתי את השאלה לדיוה, והיא תיצור איתכם קשר', titles: ['כן, להמשיך בתהליך', 'לא, קודם תשובה מדיוה'], diva: true } },
      { tap: ['x2k:wait', 'לא, קודם תשובה מדיוה'], notBuilt: F('שאלה ספציפית [חדש 41]', 'מחכים לדיוה בלי תזכורות'), expect: { match: 'מחכים לתשובה של דיוה. כל מה שמילאתם שמור' } },
      // [חדש 43]: a business day later the client's 24 hours are over, so (the wordings document of 23.12) only Diva gets the line.
      { tick: DAY, sweep: true, expect: { silent: true, diva: true } },
    ],
  },
  {
    id: 'x2-93', row: 'filling', name: 'שאלה ספציפית ו"כן, להמשיך בתהליך": חזרה לשאלון',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'אתם עושים גם לוגו?', cell: 'free', notBuilt: F('שאלה ספציפית [חדש 40]', 'העברה לדיוה ושאלה אם להמשיך'), expect: { titles: ['כן, להמשיך בתהליך', 'לא, קודם תשובה מדיוה'], diva: true } },
      { tap: ['x2k:go', 'כן, להמשיך בתהליך'], notBuilt: F('שאלה ספציפית', '"כן, להמשיך" חוזר לשלב'), expect: { back: BACK_PRE } },
    ],
  },
  {
    id: 'x2-94', row: 'filling', name: 'שאלה כתובה שיש לה תשובה ברשימה ("כמה זה עולה?"): תשובה ואז תזכורת, בלי שורה לדיוה',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'רגע, כמה זה עולה בסוף?', cell: 'price', notBuilt: F('כללים', 'שאלה שיש לה תשובה ברשימה: תשובה ואז תזכורת'), expect: { answered: true, back: BACK_PRE, diva: false } },
    ],
  },
  {
    id: 'x2-95', row: 'filling', name: 'טקסט שאינו שאלה באמצע השאלון ("אוקיי"): תזכורת איפה עצרנו עם הכפתורים של השלב',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'אוקיי', cell: 'free', notBuilt: F('[חדש 39]', '"עצרנו בשאלון של {עסק}, וחסרים עוד"'), expect: { match: REMIND, titles: ['להשלים עכשיו', 'יש לי שאלה', 'לא מעוניינים'] } },
    ],
  },
  {
    id: 'x2-96', row: 'filling', name: 'פעם שנייה לא ברור: "כדי שלא ניתקע", ומהשלישית גם שורה לדיוה',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'ככ', expect: { answered: true } },
      { tick: MIN, say: 'מה', notBuilt: F('עוד מקרים [חדש 25]', 'פעם שנייה לא ברור'), expect: { match: 'כדי שלא ניתקע: אפשר להמשיך מכאן, או לדבר עם דיוה', titles: ['להשלים עכשיו', 'יש לי שאלה', 'לדבר עם דיוה'] } },
      { tick: MIN, say: '???', notBuilt: F('עוד מקרים [חדש 25]', 'מהפעם השלישית גם התראה לדיוה'), expect: { answered: true, diva: true } },
    ],
  },
  {
    id: 'x2-97', row: 'filling', name: '"להתחיל מחדש בהמשך" בנוסח [חדש 2]: "שלחו לי הודעה כאן ואתחיל אתכם מחדש"',
    world: W(), steps: [
      enter(),
      { ...filling, tick: DAY, booster: EV.purge_d1, expect: { answered: true } },
      { tap: ['x2:later', 'להתחיל מחדש בהמשך'], notBuilt: F('שלב 4 [חדש 2]', 'הנוסח של "להתחיל מחדש בהמשך"'), expect: { match: 'כשתרצו לחזור, שלחו לי הודעה כאן ואתחיל אתכם מחדש' } },
    ],
  },
  {
    id: 'x2-98', row: 'pay', name: 'מוכן לתשלום: "לתקן תשובה" חוזר לשאלון, וקישור התשלום בנוסח [חדש 3]',
    world: W(), steps: [
      enter(),
      { ...pay, tick: HOUR, booster: EV.materials_done, notBuilt: F('שלב 5', 'הכפתור החדש "לתקן תשובה"'), expect: { titles: PAY_BUTTONS } },
      { tap: ['x2:fix', 'לתקן תשובה'], notBuilt: F('שלב 5', '"לתקן תשובה" → שלב 2'), expect: { back: 'link' } },
      { tick: 2 * MIN, tap: ['x2:paylink', 'כן, לשלוח קישור'], notBuilt: F('שלב 6 [חדש 3]', 'קישור לתשלום עם "חזרה לשיחה בוואטסאפ"'), expect: { match: 'בסיום לוחצים שם על "חזרה לשיחה בוואטסאפ"', titles: ['לשלוח קוד חדש', 'יש לי שאלה'] } },
    ],
  },
  {
    id: 'x2-99', row: 'unclear', name: 'חזרו מהתשלום ולא נקלט: אחרי 5 דקות [חדש 8], ו"כבר שילמתי" [חדש 9]',
    world: W(), steps: [
      enter(),
      { ...pay, tick: HOUR, say: 'השלמתי את התשלום', expect: { match: 'אני בודקת', answered: true, booster: 'payCheckX2Lead' } },
      { tick: 5 * MIN, sweep: true, expect: { match: 'בדקתי כמה פעמים, והתשלום עדיין לא נקלט', titles: NOT_PAID } },
      { tap: ['x2:paidclaim', 'כבר שילמתי'], expect: { match: 'תודה, אין צורך לשלם שוב', diva: true } },
    ],
  },
  {
    id: 'x2-100', row: 'unclear', name: 'חזרו מהתשלום ומורנינג לא עונה: [חדש 10] "הבדיקה מתעכבת", לא "לא נקלט"',
    world: W(), steps: [
      enter(),
      { ...pay, tick: HOUR, fail: { booster: 'down' }, say: 'שילמתי', cell: 'down', expect: { match: 'הבדיקה מתעכבת אצלי. אין צורך לשלם שוב', notMatch: 'לא נקלט' } },
    ],
  },
  {
    id: 'x2-101', row: 'unclear', name: 'יצאו בלי לשלם: אחרי חצי שעה פעם אחת [חדש 11] עם 3 הכפתורים',
    world: W(), steps: [
      enter(),
      { ...pay, tick: HOUR, booster: EV.materials_done, expect: { answered: true } },
      { tick: 2 * MIN, tap: ['x2:paylink', 'כן, לשלוח קישור'], expect: { answered: true } },
      { tick: 30 * MIN, sweep: true, expect: { match: 'ראיתי שהתשלום עוד לא הושלם. להמשיך מאיפה שעצרתם?', titles: NOT_PAID } },
      { tick: 30 * MIN, sweep: true, expect: { silent: true } },
    ],
  },
  // ── after the subscription ──
  {
    id: 'x2-102', row: 'confirm', name: 'הסיכום מחכה לאישור: תזכורת אחת אחרי יום [חדש 12]',
    world: W(), steps: [
      enter(), summary,
      // [חדש 12]: a day after the summary the 24 hours are over; x2_confirm_reminder is approved live (25.12, task
      // b246d765) → the template goes to the client, no line to Diva; once.
      { tick: DAY, sweep: true, expect: { template: 'x2_confirm_reminder', diva: false } },
      { tick: DAY, sweep: true, expect: { silent: true, diva: false } },
    ],
  },
  {
    id: 'x2-102b', row: 'confirm', name: '"הסר" בזמן ההמתנה לאישור: לא נרשם כתוספת; לקוח משלם לא מוסר, והתזכורת [חדש 12] נשארת',
    world: W(), steps: [
      enter(), summary,
      { tick: HOUR, say: 'הסר', expect: { key: 'X2_OPTOUT_PAID', noBooster: 'sketchX2Lead' } },
      // A paying client is never removed (Diva 24.12, over task 6b9f2e19): the reminder goes on — outside the 24
      // hours, as the approved template x2_confirm_reminder (25.12, task b246d765).
      { tick: DAY, sweep: true, expect: { template: 'x2_confirm_reminder', diva: false } },
    ],
  },
  {
    id: 'x2-103', row: 'confirm', name: 'שאלה בזמן ההמתנה לאישור ("מתי בדיוק יגיעו הסקיצות?"): לא נרשמת כתוספת',
    world: W(), steps: [
      enter(), summary,
      { tick: MIN, say: 'מתי בדיוק יגיעו הסקיצות?', cell: 'free', notBuilt: F('שלב 7', 'שאלה לא נרשמת כתוספת'), expect: { answered: true, noBooster: 'x2StartAction', notMatch: '^הוספתי' } },
    ],
  },
  {
    id: 'x2-104', row: 'confirm', name: '"מאושר, נצא לדרך": הסקיצות בעבודה [חדש 33] עם "שליחת חומרים"',
    world: W(), steps: [
      enter(), summary,
      { tick: MIN, tap: ['x2p:go', 'מאושר, נצא לדרך'], notBuilt: F('שלב 8 [חדש 33]', 'הכפתור "שליחת חומרים"'), expect: { text: 'מעולה, מתחילים את הסקיצות! שתי הסקיצות יגיעו לכאן עד 48 שעות, בימי עסקים.', titles: ['שליחת חומרים'], booster: 'x2StartAction' } },
    ],
  },
  {
    id: 'x2-105', row: 'sketches', name: 'הסקיצות מוכנות ולא בחרו: תזכורת אחרי יומיים עם הקישורים והבחירה',
    world: W(), steps: [
      enter(), ready,
      // Two days later the 24 hours are over; x2_sketches_reminder is approved live (25.12, task b246d765) → the
      // template with the two links goes to the client, no line to Diva; once.
      { tick: 2 * DAY, sweep: true, expect: { template: 'x2_sketches_reminder', diva: false } },
      { tick: 2 * DAY, sweep: true, expect: { silent: true, diva: false } },
    ],
  },
  {
    id: 'x2-105c', row: 'sketches', name: '"הסר" אחרי "הסקיצות מוכנות": לקוח משלם לא מוסר (24.12), והתזכורת אחרי יומיים נשארת',
    world: W(), steps: [
      enter(), ready,
      { tick: HOUR, say: 'הסר', expect: { key: 'X2_OPTOUT_PAID' } },
      { tick: 2 * DAY, sweep: true, expect: { template: 'x2_sketches_reminder', diva: false } },
    ],
  },
  {
    id: 'x2-105b', row: 'sketches', name: 'הסקיצות מוכנות, הלקוח כתב בינתיים ולא בחר: התזכורת אחרי יומיים עם הקישורים והבחירה',
    world: W(), steps: [
      enter(), ready,
      { tick: 2 * DAY - 2 * HOUR, say: 'עוד לא הספקתי להסתכל' },
      { tick: 2 * HOUR, sweep: true, expect: { match: 'מחכות לבחירה שלכם', titles: ['סקיצה 1', 'סקיצה 2', 'סקיצה נוספת ב-99 ₪'] } },
    ],
  },
  {
    id: 'x2-106', row: 'sketches', name: 'תיקונים: "מה לשנות? כתבו לי כאן הכל בהודעה אחת" [חדש 15], רשימה עם מספר הסבב, "לתקן את הרשימה"',
    world: W(), steps: [
      enter(), ready,
      { tap: ['x2s:1', 'סקיצה 1'], expect: { match: '^מעולה, סקיצה 1 נבחרה' } },
      { tap: ['x2s:fix', 'יש לי תיקונים'], expect: { text: 'מה לשנות? כתבו לי כאן הכל בהודעה אחת.' } },
      { say: 'הכותרת גדולה מדי, והטלפון בתחתית לא נכון', cell: 'free', expect: { match: 'סבב', titles: ['כן, לשלוח', 'לתקן את הרשימה'], noBooster: 'sketchX2Lead' } },
      { tap: ['x2s:relist', 'לתקן את הרשימה'], expect: { answered: true, noBooster: 'sketchX2Lead' } },
      { say: 'רק הכותרת, הטלפון בסדר', expect: { titles: ['כן, לשלוח', 'לתקן את הרשימה'] } },
      { tap: ['x2s:send', 'כן, לשלוח'], expect: { answered: true, booster: 'sketchX2Lead' } },
    ],
  },
  {
    id: 'x2-107', row: 'sketches', name: '"הכל מושלם": אישור וכתובת, "יש לנו כתובת" → "מה הכתובת?" [חדש 17]',
    world: W(), steps: [
      enter(), ready,
      { tap: ['x2s:2', 'סקיצה 2'], expect: { answered: true } },
      // The approval goes straight to the address (task 035ead11): no "כן, מאשרים" step in between.
      { tap: ['x2s:ok', 'הכל מושלם אוהבים ככה'], expect: { titles: ['יש לנו כתובת', 'כתובת חדשה', 'כתובת חינם'] } },
      { tap: ['x2n:own', 'יש לנו כתובת'], expect: { match: 'מה הכתובת\\? כתבו לי כאן' } },
    ],
  },
  {
    id: 'x2-108', row: 'live', name: 'לפני עלייה [חדש 18] ובאוויר [חדש 19]',
    world: W(), steps: [
      enter(),
      { stage: 'building', tick: HOUR, booster: ['x2_site_ready', { name: 'דיוה', business: 'עסק בדיקה', url: SKETCH_URL }], notBuilt: F('שלב 13 [חדש 18]', 'אין היום הודעה "האתר מוכן, להעלות?"'), expect: { match: 'להעלות אותו לאוויר\\?', titles: ['כן, להעלות', 'יש לי תיקונים'] } },
      { ...live, booster: ['x2_site_live', { name: 'דיוה', business: 'עסק בדיקה', url: SKETCH_URL }], notBuilt: F('שלב 13 [חדש 19]', 'אין היום הודעה "האתר באוויר"'), expect: { match: 'מעכשיו יש לכם עד 10 עדכונים בחודש', titles: ['בקשת עדכון'] } },
    ],
  },
  {
    id: 'x2-141', row: 'live', name: '"האתר מוכן" ואז "כן, להעלות": נרשם בבוסטר ו"תודה! העברתי לדיוה", בלי שורה מליזי',
    world: W(), steps: [
      enter(),
      { stage: 'building', tick: HOUR, booster: ['x2_site_ready', { name: 'דיוה', business: 'עסק בדיקה', url: SKETCH_URL }], expect: { titles: ['כן, להעלות', 'יש לי תיקונים'] } },
      { tap: ['x2w:up', 'כן, להעלות'], expect: { text: 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.', booster: 'sendX2Site', diva: false } },
    ],
  },
  {
    id: 'x2-142', row: 'live', name: '"האתר מוכן", "יש לי תיקונים" ואז התיקונים: לבוסטר, "תודה! העברתי לדיוה", בלי שורה מליזי',
    world: W(), steps: [
      enter(),
      { stage: 'building', tick: HOUR, booster: ['x2_site_ready', { name: 'דיוה', business: 'עסק בדיקה', url: SKETCH_URL }], expect: { titles: ['כן, להעלות', 'יש לי תיקונים'] } },
      { tap: ['x2w:fix', 'יש לי תיקונים'], expect: { match: 'מה לשנות' } },
      { say: 'להגדיל את הלוגו בראש הדף', expect: { text: 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.', booster: 'sendX2Site', diva: false } },
    ],
  },
  {
    id: 'x2-152', row: 'live', name: '"האתר מוכן", "יש לי תיקונים" ואז הקלטה: תמלול ורשימה לאישור, ורק "כן, לשלוח" לבוסטר',
    world: W(), steps: [
      enter(),
      { stage: 'building', tick: HOUR, booster: ['x2_site_ready', { name: 'דיוה', business: 'עסק בדיקה', url: SKETCH_URL }], expect: { titles: ['כן, להעלות', 'יש לי תיקונים'] } },
      { tap: ['x2w:fix', 'יש לי תיקונים'], expect: { match: 'מה לשנות' } },
      { voice: 'להגדיל את הלוגו בראש הדף ולשנות את הטלפון בתחתית', cell: 'voice', expect: { match: '^הנה מה שהבנתי מהבקשה שלכם:', titles: ['כן, לשלוח', 'לתקן את הרשימה'], noBooster: 'sendX2Site' } },
      { tap: ['x2w:send', 'כן, לשלוח'], expect: { text: 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.', booster: 'sendX2Site', diva: false } },
    ],
  },
  {
    id: 'x2-143', row: 'live', name: '"כן, להעלות" כשבוסטר למטה: אותה תשובה ושורה אלייך',
    world: W(), steps: [
      enter(),
      { stage: 'building', tick: HOUR, booster: ['x2_site_ready', { name: 'דיוה', business: 'עסק בדיקה', url: SKETCH_URL }], expect: { titles: ['כן, להעלות', 'יש לי תיקונים'] } },
      { fail: { booster: 'down' }, tap: ['x2w:up', 'כן, להעלות'], cell: 'down', expect: { text: 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.', booster: 'sendX2Site', diva: true } },
    ],
  },
  {
    id: 'x2-109', row: 'live', name: 'בקשת עדכון [חדש 20]: "עד 5 שינויים בבקשה", רשימה ו"כן, לבצע" · "לתקן את הרשימה"',
    world: W(), steps: [
      enter(),
      { ...live, tick: HOUR, say: 'תפריט', expect: { answered: true } },
      { row: ['x2m:request', 'בקשת עדכון'], notBuilt: F('שלב 15 [חדש 20]', '"עד 5 שינויים בבקשה", בלי שורת ההקלטה'), expect: { match: 'כתבו לי כאן, עד 5 שינויים בבקשה', noVoice: true } },
      { say: 'לשנות את שעות הפתיחה לעד 20:00, ולהוסיף את הכתובת החדשה ברחוב הרצל 5', cell: 'free', viaAgent: true, expect: { answered: true, titles: ['כן, לבצע', 'לתקן את הרשימה'] } },
    ],
  },
  {
    id: 'x2-110', row: 'live', name: 'הקלטה אחרי המנוי: תמלול ורשימה לאישור',
    world: W(), steps: [
      enter(),
      { ...live, tick: HOUR, voice: 'אני רוצה לשנות את התמונה בעמוד הבית ולהוסיף את מספר הוואטסאפ למטה', cell: 'voice', viaAgent: true, notBuilt: F('עוד מקרים', 'הקלטה אחרי המנוי: תמלול ורשימה לאישור'), expect: { answered: true, titles: ['כן, לבצע', 'לתקן את הרשימה'] } },
    ],
  },
  {
    id: 'x2-111', row: 'live', name: 'תמונה אחרי המנוי: נשמרת ושואלים לאן',
    world: W(), steps: [
      enter(),
      { ...live, tick: HOUR, image: true, cell: 'image', viaAgent: true, expect: { answered: true, match: 'לאן|איפה' } },
    ],
  },
  {
    id: 'x2-112', row: 'live', name: 'תשלום על תוספת: הכפתור "לא עכשיו"',
    world: W(), steps: [
      enter(),
      { ...live, tick: HOUR, booster: EV.addon_pay, notBuilt: F('שלב 17', 'הכפתור החדש "לא עכשיו"'), expect: { titles: ['לא עכשיו'] } },
    ],
  },
  {
    id: 'x2-113', row: 'charge_failed', name: 'חיוב נכשל (הודעה מבוסטר): "לעדכן עכשיו" · "יש לי שאלה"',
    world: W(), steps: [
      enter(),
      { ...live, tick: HOUR, booster: ['x2_charge_failed', { name: 'דיוה', business: 'עסק בדיקה', link: 'https://pay.example.com/update' }], notBuilt: F('שלב 18', 'אין היום הודעה על חיוב שנכשל'), expect: { titles: ['לעדכן עכשיו', 'יש לי שאלה'] } },
    ],
  },
  {
    id: 'x2-114', row: 'cancel', name: 'ביטול אחרי 30 יום (דיוה 23.12 22:08–22:10): "כן, לבטל" · "להמשיך עם האתר", ואחרי "כן, לבטל" הנוסח עם סוף התקופה ששולמה',
    world: W({ xState: { status: 'x2_live', next_charge_at: '2027-01-10', next_charge_ils: 390, refund_until: '2026-12-01', paid_at: '2026-10-06' } }), steps: [
      enter(),
      { ...live, tick: HOUR, row: ['x2m:bill:cancel', 'לבטל את המנוי'], expect: { match: 'אפשר לבטל בכל רגע. האתר יישאר באוויר עד \\d', titles: ['כן, לבטל', 'להמשיך עם האתר'] } },
      { tap: ['x2x:yes', 'כן, לבטל'], viaAgent: true, expect: { match: 'בקשת הביטול התקבלה, ולא יהיו חיובים נוספים בהוראת הקבע. המנוי שלכם פעיל עד \\d' } },
      { tick: MIN, say: 'אני רוצה לבטל את המנוי', viaAgent: true, expect: { answered: true } },
    ],
  },
  {
    id: 'x2-115', row: 'live', name: 'תקלה אצל ליזי (הפורטל למטה אצל לקוח באוויר): [חדש 27] "יש אצלי תקלה קטנה"',
    world: W(), steps: [
      enter(),
      { ...live, tick: HOUR, fail: { portal: 'down' }, say: 'מה מצב הבקשה שלי?', cell: 'down', notBuilt: F('עוד מקרים [חדש 27]', 'תקלה'), expect: { match: 'יש אצלי תקלה קטנה. אני ממשיכה לנסות' } },
      // "הסר" never waits for the portal (the security review of 24.12): it is handled at once, no second "תקלה".
      { fail: { portal: 'down' }, say: 'הסר', expect: { key: 'X2_OPTOUT_PAID', notMatch: 'יש אצלי תקלה קטנה' } },
    ],
  },
  {
    id: 'x2-116', row: 'live', name: '"נציג" מזוהה תמיד: העברה לדיוה',
    world: W(), steps: [
      enter(),
      { ...live, tick: HOUR, say: 'נציג', cell: 'diva', notBuilt: F('עוד מקרים', '"נציג" מזוהה תמיד, גם אצל לקוח באוויר'), expect: { match: 'דיוה', diva: true } },
    ],
  },
  // ── other messages ──
  {
    id: 'x2-117', row: 'filling', name: 'מדבקה לפני המנוי: תזכורת; תגובת לב: אין תשובה',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, raw: { type: 'sticker', sticker: { id: 'sticker-sandbox', mime_type: 'image/webp' } }, notBuilt: F('עוד מקרים', 'מדבקה לפני המנוי: תזכורת'), expect: { answered: true, back: BACK_PRE } },
      { raw: { type: 'reaction', reaction: { message_id: 'wa-any', emoji: '❤️' } }, notBuilt: F('עוד מקרים', 'תגובת לב: אין תשובה'), expect: { silent: true } },
    ],
  },
  {
    id: 'x2-118', row: 'live', name: 'מדבקה אחרי המנוי: "בסדר גמור, אני כאן" עם כפתורי השלב',
    world: W(), steps: [
      enter(),
      { ...live, tick: HOUR, raw: { type: 'sticker', sticker: { id: 'sticker-sandbox', mime_type: 'image/webp' } }, notBuilt: F('עוד מקרים', 'מדבקה אחרי המנוי'), expect: { match: 'בסדר גמור[.,] אני כאן' } },
    ],
  },
  {
    id: 'x2-119', row: 'filling', name: 'כמה הודעות ברצף באמצע השאלון: תשובה אחת',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'היי', expect: { answered: true } },
      { say: 'רגע', expect: { silent: true } },
      // after a minute it is a second unclear message: [חדש 25]
      { tick: 2 * MIN, say: 'אממ', expect: { match: 'כדי שלא ניתקע' } },
    ],
  },
  {
    id: 'x2-120', row: 'sketches', name: 'סקיצה נוספת שולמה: "מה תרצו לראות בסקיצה השלישית?" [חדש 35] ו"להתחיל בלי הערות" [חדש 36]',
    world: W(), steps: [
      enter(), ready,
      { booster: ['x2_addon_paid', { name: 'דיוה', addon: 'סקיצה נוספת', addon_key: 'extra_sketch' }], notBuilt: F('שלב 11 [חדש 35]', 'שאלת הכיוון עם "להתחיל בלי הערות"'), expect: { match: 'מה תרצו לראות בסקיצה השלישית\\?', titles: ['להתחיל בלי הערות'] } },
      { tap: ['fl:extra:go', 'להתחיל בלי הערות'], notBuilt: F('שלב 11 [חדש 36]', '"מתחילים. הסקיצה השלישית תגיע"'), expect: { match: 'הסקיצה השלישית תגיע לכאן עד 48 שעות, בימי עסקים' } },
    ],
  },
  // ── task a61e3f70 (23.12): Diva's answers to the questions of branch B ──
  {
    id: 'x2-123', row: 'live', name: 'כפתור ישן כשיש שאלה פתוחה: ליזי חוזרת על השאלה עם הכפתורים שלה (דיוה 23.12 22:10)',
    world: W({ xState: XSTATE }), steps: [
      enter(),
      { ...live, tick: HOUR, row: ['x2m:bill:cancel', 'לבטל את המנוי'], expect: { key: 'x2-cancel.REFUND_TEXT', buttons: ['x2x:yes', 'x2x:no'] } },
      { tick: MIN, tap: ['x2:start', 'יאללה, מתחילים'], context: 'old', cell: 'old', expect: { key: 'x2-cancel.REFUND_TEXT', buttons: ['x2x:yes', 'x2x:no'] } },
    ],
  },
  {
    id: 'x2-124', row: 'live', name: 'כפתור ישן בלי שאלה פתוחה: לקוח באוויר מקבל את התפריט הראשי (דיוה 23.12 22:07, 22:10)',
    world: W(), steps: [
      enter(),
      { ...live, tick: HOUR, row: ['x2m:status', 'מה מצב האתר'], expect: { answered: true } },
      { tick: MIN, row: ['x2m:request', 'בקשת עדכון'], expect: { answered: true } },
      { tick: MIN, tap: ['x2b:yes', 'כן'], context: 'old', cell: 'old', expect: { back: ['x2m:status', 'x2m:billing'] } },
    ],
  },
  {
    id: 'x2-125', row: 'sketches', name: 'כפתור ישן בלי שאלה פתוחה, לקוח שעוד לא באוויר: השלב הנוכחי (מצב האתר)',
    world: W({ xState: { status: 'x2_sketches_sent', paid_at: '2026-12-06' } }), steps: [
      enter(),
      { stage: 'sketches', tick: HOUR, row: ['x2m:status', 'מה מצב האתר'], expect: { answered: true } },
      { tick: MIN, row: ['x2m:request', 'בקשת עדכון'], expect: { answered: true } },
      { tick: MIN, tap: ['x2a:no', 'לא עכשיו'], context: 'old', cell: 'old', expect: { match: 'מתוך 6' } },
    ],
  },
  {
    id: 'x2-126', row: 'cancel', name: 'תמונה בלי טקסט באמצע אישור ביטול: עוברת לדיוה, וליזי חוזרת על השאלה (דיוה 23.12 22:06)',
    world: W({ xState: XSTATE }), steps: [
      enter(),
      { ...live, tick: HOUR, row: ['x2m:bill:cancel', 'לבטל את המנוי'], expect: { key: 'x2-cancel.REFUND_TEXT' } },
      { tick: MIN, image: true, cell: 'image', expect: { key: 'x2-cancel.REFUND_TEXT', buttons: ['x2x:yes', 'x2x:no'], diva: true, notMatch: 'מה תרצו לעשות' } },
    ],
  },
];
