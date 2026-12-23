// Express cases 4: paid — the summary, additions and the confirm that starts the sketches (16.12), and the
// old "x2_paid" message with its two buttons.
import { W, enter, FLOW, MIN, HOUR, EV } from '../x2-catalog.js';

const paid = { stage: 'paid' };
const summary = { ...paid, tick: HOUR, booster: EV.paid_confirm, expect: { match: 'התשלום התקבל, תודה!', buttons: ['x2p:go', 'x2p:more'] } };

export default [
  {
    id: 'x2-49', row: 'confirm', name: 'התשלום התקבל: סיכום, הוספה כתובה, אישור ואישור שני',
    world: W(), steps: [
      enter(), summary,
      { tick: MIN, say: 'עוד דבר: יש לנו גם סניף בחיפה', cell: 'free', expect: { key: 'X2_CONFIRM_ADDED', buttons: ['x2p:go', 'x2p:more'], booster: 'x2StartAction' } },
      { tap: ['x2p:go', 'מאושר, נצא לדרך'], expect: { key: 'X2_CONFIRM_STARTED', booster: 'x2StartAction' } },
      { tap: ['x2p:go', 'מאושר, נצא לדרך'], cell: 'double', notBuilt: FLOW.answered, expect: { key: 'X2_CONFIRM_ALREADY' } },
    ],
  },
  {
    id: 'x2-50', row: 'confirm', name: '"רוצים להוסיף משהו", הקלטה (מתומללת ונרשמת) ותמונה',
    world: W({ transcript: 'יש לנו גם חנות אונליין' }), steps: [
      enter(), summary,
      { tap: ['x2p:more', 'רוצים להוסיף משהו'], expect: { key: 'X2_CONFIRM_ADD_PROMPT' } },
      { voice: true, cell: 'voice', expect: { key: 'X2_CONFIRM_ADDED', booster: 'x2StartAction' } },
      { image: true, cell: 'image', expect: { answered: true } },
    ],
  },
  {
    id: 'x2-51', row: 'confirm', name: 'בזמן ההמתנה לאישור "אני רוצה לדבר עם דיוה": העברה לדיוה, לא הוספה',
    world: W(), steps: [
      enter(), summary,
      { tick: MIN, say: 'אני רוצה לדבר עם דיוה', cell: 'diva', notBuilt: FLOW.divaInConfirm, expect: { match: 'דיוה', diva: true } },
    ],
  },
  {
    id: 'x2-52', row: 'confirm', name: 'בהמתנה לאישור: "היי", שאלת מחיר וכפתור ישן "שליחת חומרים"',
    world: W(), steps: [
      enter(), summary,
      { tick: MIN, say: 'היי', cell: 'hi', expect: { answered: true, buttons: ['x2p:go', 'x2p:more'] } },
      { say: 'כמה עולה עמוד נוסף?', cell: 'price', expect: { answered: true } },
      { tap: ['x2p:add', 'שליחת חומרים'], cell: 'old', expect: { key: 'X2_CONFIRM_ADD_PROMPT' } },
    ],
  },
  {
    id: 'x2-53', row: 'confirm', name: 'בוסטר לא שומר את ההוספה: "קיבלתי, תודה! אני רק מוודאת שזה נרשם אצלנו"',
    world: W(), steps: [
      enter(), summary,
      { tick: MIN, fail: { booster: 'down' }, say: 'עוד פרט חשוב', cell: 'down', notBuilt: FLOW.notSaved, expect: { match: 'אני רק מוודאת שזה נרשם', diva: true } },
    ],
  },
  {
    id: 'x2-54', row: 'confirm', name: 'ההודעה הישנה "התשלום התקבל": "לא, מחכים לסקיצות" ו"שליחת חומרים" מקבלים מענה',
    world: W(), steps: [
      enter(),
      { ...paid, tick: HOUR, booster: EV.paid_old, expect: { buttons: ['x2p:add', 'x2p:no'] } },
      { tap: ['x2p:no', 'לא, מחכים לסקיצות'], notBuilt: FLOW.deadButtons, expect: { key: 'X2_WAIT_OK' } },
      { tap: ['x2p:add', 'שליחת חומרים'], notBuilt: FLOW.deadButtons, expect: { match: 'מה להוסיף' } },
    ],
  },
  {
    id: 'x2-55', row: 'confirm', name: 'אישור במילים ("מאשרים, אפשר להתחיל"): הסקיצות מתחילות',
    world: W(), steps: [
      enter(), summary,
      { tick: MIN, say: 'מאשרים', expect: { key: 'X2_CONFIRM_STARTED', booster: 'x2StartAction' } },
    ],
  },
];
