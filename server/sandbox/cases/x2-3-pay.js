// Express cases 3: the questionnaire is full, not paid yet — "מוכן לתשלום", the pay link, "השלמתי את
// התשלום", the pay reminder; and a lead whose state is not clear (left the payment page).
import { W, SITE, enter, FLOW, MIN, HOUR, DAY, EV, BACK_PRE } from '../x2-catalog.js';

const pay = { stage: 'pay' };

export default [
  {
    id: 'x2-41', row: 'pay', name: 'השאלון מלא (בוסטר): "לשלוח קישור לתשלום?", והלחיצה שולחת קישור וקוד',
    world: W(), steps: [
      enter(),
      { ...pay, tick: HOUR, booster: EV.materials_done, expect: { match: 'נשאר רק התשלום', titles: ['כן, לשלוח קישור', 'לתקן תשובה', 'יש לי שאלה'], noVoice: true }, notBuilt: FLOW.fixAnswer },
      { tick: 2 * MIN, tap: ['x2:paylink', 'כן, לשלוח קישור'], expect: { back: 'link', codes: 1 } },
    ],
  },
  {
    id: 'x2-42', row: 'pay', name: 'חוזר עם ההודעה מהאתר כשהשאלון מלא: "מוכן לתשלום" עם "כן, לשלוח קישור"',
    world: W(), steps: [
      enter(),
      { ...pay, tick: DAY, say: SITE, notBuilt: FLOW.fixAnswer, expect: { titles: ['כן, לשלוח קישור', 'לתקן תשובה', 'יש לי שאלה'], noVoice: true } },
    ],
  },
  {
    id: 'x2-43', row: 'pay', name: '"השלמתי את התשלום" לפני שנקלט: "תודה! אני בודקת שהתשלום נקלט"',
    world: W(), steps: [
      enter(),
      { ...pay, tick: HOUR, say: 'השלמתי את התשלום', expect: { match: 'אני בודקת', answered: true, booster: 'payCheckX2Lead' } },
    ],
  },
  {
    id: 'x2-44', row: 'pay', name: 'תזכורת תשלום מבוסטר: "יש לי שאלה" ו"לא מעוניינים"',
    world: W(), steps: [
      enter(),
      { ...pay, tick: 20 * HOUR, booster: EV.pay_reminder, expect: { buttons: ['x2:question', 'x2:optout'] } },
      { tap: ['x2:question', 'יש לי שאלה'], expect: { match: 'מה השאלה' } },
      { tap: ['x2:optout', 'לא מעוניינים'], cell: 'old', expect: { key: 'X2_OPTOUT_ASK', buttons: ['x2:optyes', 'x2:optno'] } },
      { tap: ['x2:optyes', 'כן, להפסיק'], expect: { key: 'X2_OPTED_OUT', booster: 'optOutLead' } },
    ],
  },
  {
    id: 'x2-45', row: 'pay', name: 'מוכן לתשלום: תפריט, מצב האתר (שלב 2), "הכל בסדר" ו"תפריט ראשי"',
    world: W(), steps: [
      enter(),
      { ...pay, tick: HOUR, say: 'תפריט', cell: 'hi', expect: { buttons: ['x2m:status', 'x2m:resume', 'x2m:question'] } },
      { row: ['x2m:status', 'מה מצב האתר'], notBuilt: FLOW.noOk, expect: { match: 'בשלב 2 מתוך 6', buttons: ['x2m:question', 'x2m:menu'] } },
      { tap: ['x2m:ok', 'הכל בסדר'], cell: 'old', expect: { key: 'X2_WAIT_OK' } },
      { tap: ['x2m:menu', 'תפריט ראשי'], expect: { buttons: ['x2m:status', 'x2m:resume', 'x2m:question'] } },
    ],
  },
  {
    id: 'x2-46', row: 'pay', name: 'מוכן לתשלום: טקסט, מחיר, הקלטה ותמונה מקבלים מענה עם דרך לתשלום',
    world: W(), steps: [
      enter(),
      { ...pay, tick: HOUR, say: 'אני עוד מתלבט', cell: 'free', notBuilt: FLOW.midFlow, expect: { answered: true, back: BACK_PRE } },
      { tick: HOUR, say: 'יש הנחה אם משלמים שנה מראש?', cell: 'price', expect: { answered: true, diva: true, back: BACK_PRE } },
      { tick: HOUR, voice: 'יש אפשרות לשלם בתשלומים?', cell: 'voice', expect: { answered: true, back: BACK_PRE } },
      { image: true, cell: 'image', expect: { answered: true, back: BACK_PRE } },
    ],
  },
  {
    id: 'x2-47', row: 'pay', name: 'מוכן לתשלום: לדבר עם דיוה, בוסטר למטה, ולחיצה כפולה על הקישור',
    world: W(), steps: [
      enter(),
      { ...pay, tick: HOUR, say: 'אפשר לדבר עם דיוה לפני שאני משלם?', cell: 'diva', expect: { diva: true, match: 'אני מעבירה את זה לדיוה' } },
      { tick: HOUR, fail: { booster: 'down' }, say: SITE, cell: 'down', expect: { back: 'link', codes: 1 } },
      { fail: { booster: null }, tick: 2 * MIN, booster: EV.materials_done, expect: { answered: true } },
      { tick: 2 * MIN, tap: ['x2:paylink', 'כן, לשלוח קישור'], expect: { codes: 2 } },
      { tap: ['x2:paylink', 'כן, לשלוח קישור'], cell: 'double', expect: { codes: 2 } },
    ],
  },
  {
    id: 'x2-48', row: 'unclear', name: 'יצא מדף התשלום (מצב לא ברור): כל סוג הודעה מקבל מענה עם דרך להמשיך',
    world: W({ lead: { status: 'x2_checkout_abandoned', requiredMissing: [], price: 1490, business: 'עסק בדיקה' } }), steps: [
      enter(),
      { tick: HOUR, say: 'לא הצלחתי לשלם', cell: 'free', notBuilt: FLOW.midFlow, expect: { answered: true, back: BACK_PRE } },
      { tick: HOUR, say: 'כמה זה עם מע"מ?', cell: 'price', notBuilt: FLOW.askDiva, expect: { answered: true, diva: true } },
      { tick: HOUR, say: '🙂', cell: 'hi', expect: { answered: true, back: BACK_PRE } },
      { voice: true, cell: 'voice', expect: { answered: true } },
      { image: true, cell: 'image', expect: { answered: true } },
      { tick: 11 * MIN, tap: ['x2:start', 'יאללה, מתחילים'], cell: 'old', expect: { back: 'link' } },
      { tap: ['x2:start', 'יאללה, מתחילים'], cell: 'double', expect: { codes: 2 } },
      { say: 'אני רוצה שדיוה תחזור אליי', cell: 'diva', expect: { diva: true } },
      { fail: { booster: 'down' }, tick: HOUR, say: 'להמשיך', cell: 'down', expect: { back: 'link' } },
    ],
  },
];
