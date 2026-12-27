// Express cases 6: from the revisions to a live site — "השינוי מוכן" / "השינוי באוויר", the paying client's
// menus (status, request, materials, billing), cancel with refund, the quota choice under Booster's message,
// the add-on payment, the agent's own buttons, a failed charge.
import { W, enter, FLOW, MIN, HOUR, EV, XSTATE } from '../x2-catalog.js';

const live = { stage: 'live', tick: HOUR };
const client = (extra = {}) => W({ xState: XSTATE, ...extra });
// The main menu's question (MENU_PAID in x2-texts.js): what a live client gets for an old button with nothing open.
const MENU_ASK = 'במה אוכל לעזור\\?';

export default [
  {
    id: 'x2-160', row: 'live', name: 'שולם ונסמן ידנית בבוסטר, הפורטל לא מכיר: "היי", "שאלון", "לשלם", כפתור ישן, "השלמתי את התשלום" — מצב האתר, בלי שאלון ובלי תשלום',
    world: W(), steps: [
      enter(),
      ...[['היי', 'hi'], ['שאלון', 'free'], ['לשלם', 'free'], ['השלמתי את התשלום', 'free']].map(([t, cell], i) => ({
        ...(i === 0 ? { stage: 'paid_by_hand', tick: HOUR } : { tick: MIN }), say: t, cell,
        expect: { match: '^האתר שלכם נמצא עכשיו בשלב 3', notMatch: 'הנה הקישור לשאלון|divazuc\\.com/express|מוכן לתשלום', codes: 0, answered: true },
      })),
      { tick: MIN, tap: ['x2:start', 'יאללה, מתחילים'], cell: 'old', expect: { match: '^האתר שלכם נמצא עכשיו בשלב 3', codes: 0 } },
    ],
  },
  {
    id: 'x2-68', row: 'live', name: '"השינוי מוכן" ואז "כן, לפרסם": נרשם בבוסטר ו"תודה! העברתי לדיוה"; לחיצה שנייה: שקט ובלי שורה',
    world: client(), steps: [
      enter(),
      { stage: 'revisions', tick: HOUR, booster: EV.change_ready, expect: { buttons: ['x2c:publish', 'x2c:notes'] } },
      // Booster's /api/bot/x2/change (c93f5a17 row 6) takes the answer: no line to Diva.
      { tap: ['x2c:publish', 'כן, לפרסם'], expect: { text: 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.', booster: 'sendX2Change', diva: false } },
      // A double tap is answered once (ac51781): the second one is silent, and no line to Diva.
      { tap: ['x2c:publish', 'כן, לפרסם'], context: 'prev', expect: { silent: true, diva: false } },
    ],
  },
  {
    id: 'x2-127', row: 'live', name: '"כן, לפרסם" כשבוסטר למטה: אותה תשובה ושורה אלייך',
    world: client(), steps: [
      enter(),
      { stage: 'revisions', tick: HOUR, booster: EV.change_ready, expect: { buttons: ['x2c:publish', 'x2c:notes'] } },
      { fail: { booster: 'down' }, tap: ['x2c:publish', 'כן, לפרסם'], cell: 'down', expect: { text: 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.', booster: 'sendX2Change', diva: true } },
    ],
  },
  {
    id: 'x2-69', row: 'live', name: '"השינוי מוכן" ואז "יש הערות": "מה לשנות באתר?"',
    world: client(), steps: [
      enter(),
      { stage: 'revisions', tick: HOUR, booster: EV.change_ready, expect: { answered: true } },
      { tap: ['x2c:notes', 'יש הערות'], expect: { match: '^מה לשנות באתר\\?' } },
      // The next text is the notes of that change: to Booster (/api/bot/x2/change, action notes), then "העברתי לדיוה".
      { say: 'הכפתור למטה צריך להיות ירוק', expect: { key: 'x2-sketch.SKETCH_FAILED', booster: 'sendX2Change' } },
    ],
  },
  {
    id: 'x2-153', row: 'live', name: '"השינוי מוכן", "יש הערות" ואז הקלטה: תמלול ורשימה לאישור, ורק "כן, לשלוח" לבוסטר',
    world: client(), steps: [
      enter(),
      { stage: 'revisions', tick: HOUR, booster: EV.change_ready, expect: { answered: true } },
      { tap: ['x2c:notes', 'יש הערות'], expect: { match: '^מה לשנות באתר\\?' } },
      { voice: 'הכפתור למטה צריך להיות ירוק', cell: 'voice', expect: { match: '^הנה מה שהבנתי מהבקשה שלכם:', titles: ['כן, לשלוח', 'לתקן את הרשימה'], noBooster: 'sendX2Change' } },
      { tap: ['x2c:send', 'כן, לשלוח'], expect: { key: 'x2-sketch.SKETCH_FAILED', booster: 'sendX2Change' } },
    ],
  },
  {
    id: 'x2-70', row: 'live', name: '"השינוי באוויר": "מאושר" סוגר, "יש הערה" שואל מה לשנות',
    world: client(), steps: [
      enter(),
      { ...live, booster: EV.change_live, expect: { buttons: ['x2c:ok', 'x2c:note'] } },
      { tap: ['x2c:ok', 'מאושר'], expect: { key: 'X2_WAIT_OK' } },
      { tap: ['x2c:note', 'יש הערה'], expect: { match: '^מה לשנות באתר\\?' } },
    ],
  },
  {
    id: 'x2-71', row: 'live', name: 'לקוח באוויר: התפריט, מצב האתר, בקשת עדכון, והחומרים (לוגו, תמונות, טקסטים, אחר)',
    world: client(), steps: [
      enter(),
      { ...live, say: 'תפריט', cell: 'hi', expect: { buttons: ['x2m:status', 'x2m:request', 'x2m:materials', 'x2m:billing', 'x2m:question'] } },
      { row: ['x2m:status', 'מה מצב האתר'], notBuilt: FLOW.noOk, expect: { match: 'בשלב 6 מתוך 6', buttons: ['x2m:request', 'x2m:materials'] } },
      { tap: ['x2m:request', 'בקשת עדכון'], expect: { key: 'X2_UPDATE_ASK' } },
      { row: ['x2m:materials', 'שליחת חומרים'], expect: { buttons: ['x2m:mat:logo', 'x2m:mat:photos', 'x2m:mat:texts', 'x2m:mat:other'] } },
      { row: ['x2m:mat:logo', 'לוגו'], expect: { match: 'הלוגו' } },
      { row: ['x2m:mat:photos', 'תמונות'], expect: { match: 'התמונות' } },
      { row: ['x2m:mat:texts', 'טקסטים'], expect: { match: 'גוגל דרייב' } },
      { row: ['x2m:mat:other', 'משהו אחר'], expect: { match: 'מה תרצו לשלוח' } },
      { row: ['x2m:question', 'יש לי שאלה'], expect: { match: 'מה השאלה' } },
      { tap: ['x2m:ok', 'הכל בסדר'], expect: { key: 'X2_WAIT_OK' } },
    ],
  },
  {
    id: 'x2-72', row: 'live', name: 'חיוב וביטול: מתי החיוב הבא, עד מתי החזר מלא, "תפריט ראשי" וחבילת 5 עדכונים',
    world: client(), steps: [
      enter(),
      { ...live, say: 'תפריט', expect: { answered: true } },
      { row: ['x2m:billing', 'חיוב וביטול'], expect: { buttons: ['x2m:bill:next', 'x2m:bill:refund', 'x2m:bill:cancel', 'x2m:bill:pack'] } },
      { row: ['x2m:bill:next', 'מתי החיוב הבא'], notBuilt: FLOW.noOk, expect: { match: '^החיוב הבא: 10\\.1\\.2027', buttons: ['x2m:menu'] } },
      { row: ['x2m:bill:refund', 'עד מתי החזר מלא'], expect: { match: 'החזר מלא עד 5\\.1\\.2027' } },
      { tap: ['x2m:menu', 'תפריט ראשי'], expect: { buttons: ['x2m:status', 'x2m:request', 'x2m:materials', 'x2m:billing', 'x2m:question'] } },
      { row: ['x2m:bill:pack', 'חבילת 5 עדכונים'], viaAgent: true, expect: { answered: true, match: '49' } },
    ],
  },
  {
    id: 'x2-73', row: 'cancel', name: 'ביטול בתוך 30 יום: שאלת ההחזר, "להמשיך עם האתר", ושוב ביטול ו"כן, לבטל"',
    world: client(), steps: [
      enter(),
      { ...live, row: ['x2m:bill:cancel', 'לבטל את המנוי'], expect: { key: 'x2-cancel.REFUND_TEXT', buttons: ['x2x:yes', 'x2x:no'], titles: ['כן, לבטל ולקבל החזר', 'להמשיך עם האתר'] } },
      { tap: ['x2x:no', 'להמשיך עם האתר'], viaAgent: true, expect: { key: 'x2-cancel.KEEP_TEXT' } },
      { row: ['x2m:bill:cancel', 'לבטל את המנוי'], expect: { buttons: ['x2x:yes', 'x2x:no'] } },
      // Diva 23.12 22:10: the refund in 14 days, the site down with the cancel.
      { tap: ['x2x:yes', 'כן, לבטל ולקבל החזר'], viaAgent: true, expect: { key: 'x2-cancel.REFUND_YES_TEXT', match: 'החזר מלא על דמי המנוי יבוצע בתוך 14 יום' } },
    ],
  },
  {
    id: 'x2-74', row: 'cancel', name: 'בתוך הביטול: טקסט, מחיר, "היי", הקלטה, תמונה, לחיצה כפולה ובקשה לדיוה',
    world: client(), steps: [
      enter(),
      { ...live, row: ['x2m:bill:cancel', 'לבטל את המנוי'], expect: { answered: true } },
      { tick: MIN, say: 'רגע, למה?', cell: 'free', expect: { answered: true } },
      { tick: MIN, say: 'כמה אקבל בחזרה?', cell: 'price', expect: { answered: true } },
      { tick: MIN, say: 'היי', cell: 'hi', expect: { answered: true } },
      { tick: MIN, voice: 'אני רוצה לבטל, זה לא מתאים לי כרגע', cell: 'voice', expect: { answered: true } },
      { tick: MIN, image: true, cell: 'image', expect: { answered: true } },
      { tap: ['x2x:yes', 'כן, לבטל ולקבל החזר'], cell: 'old', viaAgent: true, expect: { answered: true } },
      { tap: ['x2x:yes', 'כן, לבטל ולקבל החזר'], cell: 'double', viaAgent: true, expect: { answered: true } },
      { tick: MIN, say: 'אני רוצה לדבר עם דיוה', cell: 'diva', expect: { answered: true } },
    ],
  },
  // "כמה אקבל בחזרה?" in the middle of the cancel confirmation (tester x2-74 turn 4): a fixed answer by the client's
  // real state, then the same question with the same buttons — never the model, never an amount.
  {
    id: 'x2-154', row: 'cancel', name: 'בתוך 30 הימים: "כמה אקבל בחזרה?" ו"מתי יחזור הכסף?" — החזר מלא בתוך 14 יום, ושוב שאלת האישור עם הכפתורים',
    world: client(), steps: [
      enter(),
      { ...live, row: ['x2m:bill:cancel', 'לבטל את המנוי'], expect: { buttons: ['x2x:yes', 'x2x:no'] } },
      { tick: MIN, say: 'כמה אקבל בחזרה?', cell: 'price', expect: { match: '^אפשר לקבל החזר מלא עד .*בתוך 14 יום[\\s\\S]*מאשרים את הביטול\\?$', buttons: ['x2x:yes', 'x2x:no'], diva: false } },
      { tick: MIN, say: 'ותוך כמה זמן יחזור הכסף?', cell: 'free', expect: { match: 'בתוך 14 יום[\\s\\S]*מאשרים את הביטול\\?$', buttons: ['x2x:yes', 'x2x:no'], diva: false } },
      { tap: ['x2x:yes', 'כן, לבטל ולקבל החזר'], viaAgent: true, expect: { answered: true } },
    ],
  },
  {
    id: 'x2-155', row: 'cancel', name: 'אחרי 30 הימים: "כמה אקבל בחזרה?" — מתי הסתיימה תקופת ההחזר, ושוב "לבטל את המנוי?" עם הכפתורים',
    world: client({ xState: { ...XSTATE, refund_until: '2026-11-01', paid_at: '2026-10-02' } }), steps: [
      enter(),
      { ...live, row: ['x2m:bill:cancel', 'לבטל את המנוי'], expect: { buttons: ['x2x:yes', 'x2x:no'] } },
      { tick: MIN, say: 'רגע, כמה אקבל בחזרה?', cell: 'price', expect: { match: '^תקופת ההחזר המלא הסתיימה ב-1\\.11\\.2026\\.[\\s\\S]*לבטל את המנוי\\?$', buttons: ['x2x:yes', 'x2x:no'], diva: false } },
    ],
  },
  {
    id: 'x2-156', row: 'cancel', name: 'ההחזר כבר נוצל: "האם מקבלים החזר?" — "ניתן פעם אחת בלבד, והוא כבר נוצל", ושוב "לבטל את המנוי?"',
    world: client({ xState: { ...XSTATE, refund_used: true, refund_until: null } }), steps: [
      enter(),
      { ...live, row: ['x2m:bill:cancel', 'לבטל את המנוי'], expect: { buttons: ['x2x:yes', 'x2x:no'] } },
      { tick: MIN, say: 'האם מקבלים החזר כספי?', cell: 'price', expect: { match: '^ההחזר המלא ב-30 הימים הראשונים ניתן פעם אחת בלבד, והוא כבר נוצל\\.[\\s\\S]*לבטל את המנוי\\?$', buttons: ['x2x:yes', 'x2x:no'], diva: false } },
    ],
  },
  // The state no approved wording covers (the window closed while the question waited, the state unreadable): the
  // sandbox cannot move the state between the two turns — test/client-mode-x2-refund-question.test.js covers it.
  {
    id: 'x2-75', row: 'live', name: 'בקשה גדולה מהמכסה (הודעה מבוסטר): "רק הראשון" נשלח לבוסטר, לחיצה שנייה "כבר קיבלתי"',
    world: client(), steps: [
      enter(),
      { ...live, booster: EV.request_short, expect: { buttons: ['x2r:part', 'x2r:pack', 'x2r:wait'] } },
      { tap: ['x2r:part', 'רק הראשון'], expect: { match: 'נשלחו לביצוע', booster: 'sendX2RequestChoice' } },
      { tap: ['x2r:part', 'רק הראשון'], context: 'prev', cell: 'double', expect: { key: 'x2-request-choice.ALREADY_TEXT' } },
    ],
  },
  {
    id: 'x2-76', row: 'live', name: 'בקשה גדולה מהמכסה: "להוסיף 5 עדכונים" נשלח לבוסטר',
    world: client(), steps: [
      enter(),
      { ...live, booster: EV.request_short, expect: { answered: true } },
      { tap: ['x2r:pack', 'להוסיף 5 עדכונים'], expect: { answered: true, booster: 'sendX2RequestChoice' } },
    ],
  },
  {
    id: 'x2-77', row: 'live', name: 'בקשה גדולה מהמכסה: "לחכות לחודש הבא" נשמר',
    world: client(), steps: [
      enter(),
      { ...live, booster: EV.request_short, expect: { answered: true } },
      { tap: ['x2r:wait', 'לחכות לחודש הבא'], expect: { key: 'x2-request-choice.WAIT_NEXT_TEXT', booster: 'sendX2RequestChoice' } },
    ],
  },
  {
    id: 'x2-78', row: 'live', name: 'בקשה בתור והעבודה התחילה (בוסטר): "תפריט ראשי" ו"הכל בסדר"',
    world: client(), steps: [
      enter(),
      { ...live, booster: EV.request_queued, notBuilt: FLOW.noOk, expect: { buttons: ['x2m:menu'] } },
      { booster: EV.request_started, notBuilt: FLOW.noOk, expect: { buttons: ['x2m:menu'] } },
      { tap: ['x2m:ok', 'הכל בסדר'], expect: { key: 'X2_WAIT_OK' } },
    ],
  },
  {
    id: 'x2-79', row: 'live', name: 'קישור לתשלום על תוספת ו"התשלום התקבל" (בוסטר)',
    world: client(), steps: [
      enter(),
      { ...live, booster: EV.addon_pay, expect: { match: 'https://pay\\.example\\.com/addon' } },
      { booster: EV.addon_paid, expect: { match: 'התקבל, תודה' } },
    ],
  },
  {
    id: 'x2-80', row: 'live', name: 'הכפתורים של הסוכן: כן לבצע, לתקן רשימה, להזמין תוספת, לא עכשיו, כן/לא, בקשה מוכנה',
    // No request open (Diva 23.12 22:07–22:10): an old button of the agent's gets the main menu, never a free reply.
    world: client(), steps: [
      enter(),
      { ...live, tap: ['x2r:yes', 'כן, לבצע'], expect: { answered: true, match: MENU_ASK } },
      { tick: MIN, tap: ['x2r:fix', 'לתקן את הרשימה'], expect: { answered: true, match: MENU_ASK } },
      { tick: MIN, tap: ['x2a:yes', 'כן, להזמין'], expect: { answered: true, match: MENU_ASK } },
      { tick: MIN, tap: ['x2a:no', 'לא עכשיו'], expect: { answered: true, match: MENU_ASK } },
      { tick: MIN, tap: ['x2b:yes', 'כן'], expect: { answered: true, match: MENU_ASK } },
      { tick: MIN, tap: ['x2b:no', 'לא'], expect: { answered: true, match: MENU_ASK } },
      { tick: MIN, tap: ['close:yes', 'כן, מאושר'], expect: { answered: true, match: MENU_ASK } },
      { tick: MIN, tap: ['close:fix', 'עוד לא, צריך תיקונים'], expect: { answered: true, match: MENU_ASK } },
    ],
  },
  {
    id: 'x2-81', row: 'live', name: 'לקוח באוויר: טקסט, מחיר, הקלטה, תמונה, כפתור ישן, לחיצה כפולה, לדיוה ופורטל למטה',
    world: client(), steps: [
      enter(),
      { ...live, say: 'אפשר להוסיף עמוד צור קשר?', cell: 'free', expect: { answered: true } },
      { tick: MIN, say: 'כמה עולה דומיין?', cell: 'price', expect: { answered: true } },
      { tick: MIN, voice: 'אפשר לשנות באתר את שעות הפתיחה, שיהיה עד שמונה בערב?', cell: 'voice', expect: { answered: true } },
      { tick: MIN, image: true, cell: 'image', expect: { answered: true } },
      { tick: MIN, tap: ['x2:question', 'יש לי שאלה'], cell: 'old', expect: { answered: true } },
      { tick: MIN, row: ['x2m:status', 'מה מצב האתר'], expect: { answered: true } },
      { row: ['x2m:status', 'מה מצב האתר'], cell: 'double', expect: { answered: true } },
      // The portal down before the wish for Diva: after it Lizi stays quiet in the chat (the 06.11 book), by design.
      { fail: { lookup: 'down' }, tick: MIN, say: 'שלום?', cell: 'down', expect: { answered: true } },
      { fail: { lookup: null }, tick: MIN, say: 'אני רוצה לדבר עם דיוה', cell: 'diva', expect: { answered: true } },
    ],
  },
  {
    id: 'x2-82', row: 'charge_failed', name: 'חיוב נכשל: טקסט, מחיר, "היי", הקלטה, תמונה ובקשה לדיוה מקבלים מענה',
    world: client({ xState: { ...XSTATE, charge_failed: true } }), steps: [
      enter(),
      { ...live, say: 'קיבלתי הודעה שהחיוב נכשל', cell: 'free', expect: { answered: true, match: 'העברתי לדיוה', diva: true, notMatch: 'במה אוכל לעזור' } }, // tester 4b #10
      { tick: MIN, say: 'כמה אני חייב?', cell: 'price', expect: { answered: true } },
      { tick: MIN, say: 'היי', cell: 'hi', expect: { answered: true } },
      { tick: MIN, voice: 'קיבלתי הודעה שהחיוב לא עבר, מה עושים?', cell: 'voice', expect: { answered: true } },
      { tick: MIN, image: true, cell: 'image', expect: { answered: true } },
      { tick: MIN, say: 'אני רוצה לדבר עם דיוה', cell: 'diva', expect: { answered: true } },
    ],
  },
];
