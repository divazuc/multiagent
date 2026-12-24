// Express cases 7: across the worlds — a draft deleted after 30 days, a lead tapping a client's button, a
// paying client tapping an old lead's button, and the whole road in one conversation (site → live).
import { W, enter, MIN, HOUR, DAY, EV, XSTATE, FLOW, BACK_PRE } from '../x2-catalog.js';

export default [
  {
    id: 'x2-83', row: 'deleted', name: 'חוזר אחרי 31 יום (הטיוטה נמחקה): כל הודעה פותחת התחלה חדשה עם קוד',
    world: W(), steps: [
      enter(),
      { tick: 31 * DAY, say: 'היי, חזרתי', cell: 'hi', expect: { match: '^היי, נעים מאוד', codes: 0 } },
    ],
  },
  {
    id: 'x2-84', row: 'deleted', name: 'אחרי מחיקה: טקסט, מחיר, הקלטה, תמונה, כפתור ישן, לחיצה כפולה ובקשה לדיוה',
    world: W(), steps: [
      enter(),
      { tick: 31 * DAY, say: 'רציתי לחזור לתהליך', cell: 'free', expect: { match: '^היי, נעים מאוד', codes: 0 } },
      { tick: 31 * DAY, say: 'כמה זה עולה עכשיו?', cell: 'price', expect: { match: '^היי, נעים מאוד', codes: 0 } },
      { tick: 31 * DAY, voice: 'היי, אני חוזר בקשר לאתר, אפשר להתחיל מחדש?', cell: 'voice', expect: { match: '^היי, נעים מאוד' } },
      { tick: 31 * DAY, image: true, cell: 'image', expect: { match: '^היי, נעים מאוד' } },
      { tick: 31 * DAY, tap: ['x2:start', 'יאללה, מתחילים'], cell: 'old', expect: { back: 'link' } },
      { tap: ['x2:start', 'יאללה, מתחילים'], cell: 'double', expect: { answered: true } },
      { tick: 31 * DAY, say: 'אני רוצה לדבר עם דיוה', cell: 'diva', expect: { diva: true, answered: true } },
    ],
  },
  {
    id: 'x2-85', row: 'filling', name: 'ליד לוחץ על כפתור של לקוח ("כן, לפרסם", "מאושר, נצא לדרך"): מענה וחזרה לשלב',
    world: W(), steps: [
      enter(),
      { stage: 'questionnaire', tick: HOUR, tap: ['x2c:publish', 'כן, לפרסם'], expect: { answered: true, back: BACK_PRE } },
      { tick: HOUR, tap: ['x2p:go', 'מאושר, נצא לדרך'], expect: { answered: true, back: BACK_PRE } },
    ],
  },
  {
    id: 'x2-86', row: 'live', name: 'לקוח משלם לוחץ על כפתורים ישנים של ליד ("יאללה, מתחילים", "לא מעוניינים"): מענה',
    world: W({ xState: XSTATE }), steps: [
      enter(),
      { stage: 'live', tick: HOUR, tap: ['x2:start', 'יאללה, מתחילים'], cell: 'old', expect: { answered: true } },
      // a paying client is never removed (Diva 24.12): the explanation, not the lead's question
      { tick: MIN, tap: ['x2:optout', 'לא מעוניינים'], expect: { key: 'X2_OPTOUT_PAID', buttons: ['x2o:diva', 'x2o:back'], noBooster: 'optOutLead' } },
    ],
  },
  {
    id: 'x2-87', row: 'sketches', name: 'כל הדרך בשיחה אחת: מהאתר, שאלון, תשלום, אישור, סקיצות, בחירה, תיקון, שינוי מוכן ובאוויר',
    world: W({ xState: XSTATE }), steps: [
      enter(),
      { tick: 11 * MIN, tap: ['x2:start', 'יאללה, מתחילים'], expect: { back: 'link', codes: 1 } },
      { stage: 'pay', tick: HOUR, booster: EV.materials_done, expect: { buttons: ['x2:paylink', 'x2:fix', 'x2:question'] } },
      { tick: 2 * MIN, tap: ['x2:paylink', 'כן, לשלוח קישור'], expect: { back: 'link', codes: 2 } },
      { stage: 'paid', tick: HOUR, booster: EV.paid_confirm, expect: { buttons: ['x2p:go', 'x2p:more'] } },
      { tap: ['x2p:go', 'מאושר, נצא לדרך'], expect: { key: 'X2_CONFIRM_STARTED' } },
      // The sketches in the works (tester 4b #3, fixed 23.12): the approved "already started", not "not sure".
      { stage: 'sketching', tick: 2 * DAY, say: 'היי, מה עם הסקיצות?', expect: { key: 'X2_CONFIRM_ALREADY' } },
      { stage: 'sketches' },
      { booster: EV.sketches_ready, expect: { match: 'סקיצה 1: https' } },
      { tap: ['x2s:2', 'סקיצה 2'], expect: { match: '^מעולה, סקיצה 2 נבחרה' } },
      { tap: ['x2s:fix', 'יש לי תיקונים'], expect: { key: 'x2-sketch.SKETCH_NOTES_ASK' } },
      { say: 'להחליף את התמונה הראשית', expect: { match: '^סבב תיקונים 1 מתוך 3', titles: ['כן, לשלוח', 'לתקן את הרשימה'] } },
      { tap: ['x2s:send', 'כן, לשלוח'], expect: { key: 'x2-sketch.SKETCH_NOTES_DONE', booster: 'sketchX2Lead' } },
      { stage: 'revisions', tick: 20 * HOUR, say: 'היי', expect: { answered: true } },
      { booster: EV.change_ready, expect: { buttons: ['x2c:publish', 'x2c:notes'] } },
      { tap: ['x2c:publish', 'כן, לפרסם'], expect: { booster: 'sendX2Change', answered: true, diva: false } },
      { stage: 'live', tick: 20 * HOUR, booster: EV.change_live, expect: { buttons: ['x2c:ok', 'x2c:note'] } },
      { tap: ['x2c:ok', 'מאושר'], expect: { key: 'X2_WAIT_OK' } },
      { say: 'תפריט', expect: { buttons: ['x2m:status', 'x2m:request', 'x2m:materials', 'x2m:billing', 'x2m:question'] } },
    ],
  },
];
