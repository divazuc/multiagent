// Express cases 9: "הסר" by the stage — Diva's rule of 24.12.2026 09:27–09:28, with the wordings she approved at 09:28.
// It overrides the earlier "הסר" of the flowchart (אפיונים/2026-12-23-תרשים-הפאנל-של-ליזי.md, "לא מעוניינים / הסר").
//   a lead before payment → "להפסיק לשלוח לכם הודעות ותזכורות?"; the reminders stop at once, answered or not;
//     "כן, להפסיק" → the ending and no more messages; "לא, להמשיך" → back where the lead stopped, the reminders too.
//   a paying client → never removed: the explanation, "כן, לכתוב לדיוה" → the next message to Diva, then back.
//   a client who cancelled ("ההחזר בוצע") → stays on the list, no more reminders about the site.
import { W, enter, MIN, HOUR, DAY, EV, BACK_PRE, XSTATE } from '../x2-catalog.js';

const filling = { stage: 'questionnaire' };
const ASK = { key: 'X2_OPTOUT_ASK', buttons: ['x2:optyes', 'x2:optno'], noBooster: 'optOutLead' };
const PAID = { key: 'X2_OPTOUT_PAID', buttons: ['x2o:diva', 'x2o:back'], noBooster: 'optOutLead' };
const REFUND = ['x2_refund_done', { name: 'דיוה', business: 'עסק בדיקה' }];

export default [
  {
    id: 'x2-130', row: 'opted_out', name: 'ליד כותב "הסר": השאלה, "כן, להפסיק" — סיום, סימון בבוסטר, ואין יותר תזכורות',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'הסר', expect: ASK },
      { tap: ['x2:optyes', 'כן, להפסיק'], expect: { key: 'X2_OPTED_OUT', booster: 'optOutLead', diva: false } },
      { tick: DAY, booster: EV.materials_daily, expect: { silent: true } },
    ],
  },
  {
    id: 'x2-131', row: 'opted_out', name: 'ליד כותב "הסר" ולא עונה: התזכורות נעצרות מיד, ולא מסומן בבוסטר',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'הסר', expect: ASK },
      { tick: DAY, booster: EV.materials_daily, expect: { silent: true, noBooster: 'optOutLead' } },
      { tick: DAY, booster: EV.purge_d7, expect: { silent: true, noBooster: 'optOutLead' } },
    ],
  },
  {
    id: 'x2-132', row: 'opted_out', name: 'ליד כותב "לא מעוניינים" ואז "לא, להמשיך": חזרה לשלב, והתזכורות חוזרות',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'לא מעוניינים', expect: ASK },
      { tick: MIN, tap: ['x2:optno', 'לא, להמשיך'], expect: { back: BACK_PRE, noBooster: 'optOutLead', diva: false } },
      { tick: 20 * HOUR, booster: EV.materials_daily, expect: { buttons: ['x2:start', 'x2:question', 'x2:optout'] } },
    ],
  },
  {
    id: 'x2-133', row: 'opted_out', name: 'ליד לפני הפתיחה: "הסר" כהודעה ראשונה מקבל את השאלה, בלי קוד',
    world: W(), steps: [
      { say: 'הסר', expect: { ...ASK, codes: 0 } },
      { tap: ['x2:optyes', 'כן, להפסיק'], expect: { key: 'X2_OPTED_OUT' } },
      { tick: DAY, sweep: true, expect: { silent: true, diva: false } }, // no "תזכורת למחרת" on the opening
    ],
  },
  {
    id: 'x2-134', row: 'sketches', name: 'לקוח משלם כותב "הסר": אין הסרה; "כן, לכתוב לדיוה" — ההודעה הבאה לדיוה, וחזרה לנקודה',
    world: W({ xState: { ...XSTATE, status: 'x2_sketches_sent' } }), steps: [
      enter(),
      { stage: 'sketches', tick: HOUR, say: 'הסר', expect: PAID },
      { tap: ['x2o:diva', 'כן, לכתוב לדיוה'], expect: { key: 'X2_OPTOUT_WRITE', diva: false } },
      { say: 'יש יותר מדי הודעות', expect: { diva: true, answered: true, noBooster: 'optOutLead' } },
    ],
  },
  {
    id: 'x2-135', row: 'live', name: 'לקוח באוויר כותב "לא מעוניינים": אין הסרה; "לא, להמשיך" — חזרה לתפריט, בלי שורה לדיוה',
    world: W({ xState: XSTATE }), steps: [
      enter(),
      { stage: 'live', tick: HOUR, say: 'לא מעוניינים', expect: PAID },
      { tap: ['x2o:back', 'לא, להמשיך'], expect: { answered: true, diva: false, noBooster: 'optOutLead' } },
    ],
  },
  {
    id: 'x2-136', row: 'cancel', name: 'לקוח שביטל ("ההחזר בוצע"): נשאר ברשימה, בלי תזכורות על הסקיצות, ו"הסר" מקבל את השאלה של ליד',
    world: W(), steps: [
      enter(),
      { stage: 'sketches', tick: HOUR, booster: EV.sketches_ready, expect: { answered: true } },
      { tick: HOUR, booster: REFUND, expect: { answered: true } },
      { tick: 2 * DAY, sweep: true, expect: { silent: true, diva: false } },
      { tick: HOUR, say: 'הסר', expect: ASK },
    ],
  },
];
