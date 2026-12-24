// Express cases 5: the sketches — "הסקיצות מוכנות", the choice, corrections and approval, the extra sketch
// for 99 ₪ (flowchart 22.12), Booster down, and client mode off (row "כנ"ל, מצב לקוחות כבוי").
import { W, enter, FLOW, MIN, HOUR, EV } from '../x2-catalog.js';

const ready = { stage: 'sketches', tick: HOUR, booster: EV.sketches_ready, expect: { match: 'סקיצה 1: https', answered: true } };

export default [
  {
    id: 'x2-56', row: 'sketches', name: '"הסקיצות מוכנות" בנוסח 22.12 עם סקיצה 1 · סקיצה 2 · סקיצה נוספת ב-99 ₪',
    world: W(), steps: [
      enter(),
      { ...ready, notBuilt: FLOW.sketchesReady, expect: { match: 'שתי הסקיצות של .* מוכנות!', buttons: ['x2s:1', 'x2s:2', 'x2s:extra'] } },
    ],
  },
  {
    id: 'x2-57', row: 'sketches', name: 'בוחרים בסקיצה 1 ואז "הכל מושלם": נרשם בבוסטר ואישור',
    world: W(), steps: [
      enter(), ready,
      { tap: ['x2s:1', 'סקיצה 1'], expect: { match: '^מעולה, סקיצה 1 נבחרה', buttons: ['x2s:ok', 'x2s:fix'], booster: 'sketchX2Lead' } },
      { tap: ['x2s:ok', 'הכל מושלם אוהבים ככה'], expect: { key: 'x2-sketch.SKETCH_APPROVED_ADDRESS', titles: ['יש לנו כתובת', 'כתובת חדשה', 'כתובת חינם'], booster: 'sketchX2Lead' } },
    ],
  },
  {
    id: 'x2-58', row: 'sketches', name: 'בוחרים בסקיצה 2, "יש לי תיקונים" ותיקון כתוב: נרשם בבוסטר',
    world: W(), steps: [
      enter(), ready,
      { tap: ['x2s:2', 'סקיצה 2'], expect: { match: '^מעולה, סקיצה 2 נבחרה' } },
      { tap: ['x2s:fix', 'יש לי תיקונים'], expect: { key: 'x2-sketch.SKETCH_NOTES_ASK' } },
      { say: 'הכותרת גדולה מדי והצבע כהה', cell: 'free', expect: { titles: ['כן, לשלוח', 'לתקן את הרשימה'], noBooster: 'sketchX2Lead' } },
      { tap: ['x2s:send', 'כן, לשלוח'], expect: { booster: 'sketchX2Lead' } },
    ],
  },
  {
    id: 'x2-59', row: 'sketches', name: 'תיקונים בהקלטה: מתומללת ונרשמת כתיקון',
    world: W(), steps: [
      enter(), ready,
      { tap: ['x2s:1', 'סקיצה 1'], expect: { answered: true } },
      { tap: ['x2s:fix', 'יש לי תיקונים'], expect: { answered: true } },
      { voice: 'בסקיצה שבחרתי אני רוצה את הלוגו יותר גדול, ושהצבע של הכפתורים יהיה ירוק', cell: 'voice', expect: { titles: ['כן, לשלוח', 'לתקן את הרשימה'], noBooster: 'sketchX2Lead' } },
      { tap: ['x2s:send', 'כן, לשלוח'], expect: { booster: 'sketchX2Lead' } },
    ],
  },
  {
    id: 'x2-60', row: 'sketches', name: 'כפתור ישן "רוצים תיקונים" ותיקון לפני בחירה: שוב הבחירה בין הסקיצות',
    world: W(), steps: [
      enter(), ready,
      { tap: ['x2s:notes', 'רוצים תיקונים'], cell: 'old', expect: { back: ['x2s:1', 'x2s:2'], noBooster: 'sketchX2Lead' } }, // tester 4b #15
      { say: 'אפשר רקע בהיר יותר?', expect: { back: ['x2s:1', 'x2s:2'] } },
    ],
  },
  {
    id: 'x2-61', row: 'sketches', name: '"סקיצה נוספת ב-99 ₪": הזמנה וקישור לתשלום, עם דרך חזרה לסקיצות 1 ו-2',
    world: W(), steps: [
      enter(), ready,
      { tap: ['x2s:extra', 'סקיצה נוספת ב-99 ₪'], expect: { key: 'x2-sketch.SKETCH_EXTRA_ORDERED' } },
      // Booster pulls the order and sends the payment link, with sketch 1 · 2 as the way back ([חדש 34]).
      { booster: ['x2_addon_pay', { name: 'דיוה', addon: 'סקיצה נוספת', addon_key: 'extra_sketch', price: 99, link: 'https://pay.example.com/extra' }], expect: { buttons: ['x2s:1', 'x2s:2'] } },
      { tap: ['x2s:extra', 'סקיצה נוספת ב-99 ₪'], cell: 'double', expect: { key: 'x2-sketch.SKETCH_EXTRA_AGAIN' } },
    ],
  },
  {
    id: 'x2-62', row: 'sketches', name: 'בוחרים בסקיצה 3 (אחרי הסקיצה הנוספת): נרשם בבוסטר ושאלת התיקונים',
    world: W(), steps: [
      enter(), ready,
      { tap: ['x2s:3', 'סקיצה 3'], notBuilt: FLOW.extraSketch, expect: { match: '^מעולה, סקיצה 3 נבחרה', booster: 'sketchX2Lead' } },
    ],
  },
  {
    id: 'x2-63', row: 'sketches', name: 'לחיצה כפולה על "סקיצה 1": בלי לולאה, ועדיין אפשר להמשיך לאישור',
    world: W(), steps: [
      enter(), ready,
      { tap: ['x2s:1', 'סקיצה 1'], expect: { answered: true } },
      { tap: ['x2s:1', 'סקיצה 1'], cell: 'double', expect: { answered: true } },
      { tap: ['x2s:ok', 'הכל מושלם אוהבים ככה'], expect: { key: 'x2-sketch.SKETCH_APPROVED_ADDRESS' } },
    ],
  },
  {
    id: 'x2-64', row: 'sketches', name: 'בוסטר לא מקבל את הבחירה: "תודה! העברתי לדיוה" ושורה עם מה שנבחר',
    world: W(), steps: [
      enter(), ready,
      { fail: { booster: 'error' }, tap: ['x2s:1', 'סקיצה 1'], cell: 'down', expect: { answered: true, key: 'x2-sketch.SKETCH_FAILED', diva: true } },
    ],
  },
  {
    id: 'x2-65', row: 'sketches', name: 'בזמן הסקיצות: טקסט, מחיר, "היי", תמונה ובקשה לדיוה מקבלים מענה',
    world: W(), steps: [
      enter(), ready,
      { tick: MIN, say: 'מתי האתר יהיה מוכן?', expect: { answered: true } },
      { tick: MIN, say: 'כמה עולה עמוד נוסף?', cell: 'price', expect: { answered: true } },
      { tick: MIN, say: 'היי', cell: 'hi', expect: { answered: true } },
      { tick: MIN, image: true, cell: 'image', expect: { answered: true } },
      { tick: MIN, say: 'אני רוצה לדבר עם דיוה', cell: 'diva', expect: { answered: true } },
    ],
  },
  {
    id: 'x2-66', row: 'sketches_off', name: 'מצב הלקוחות כבוי, לקוח בסקיצות: ליזי של האקספרס עונה ולא הבוט הישן',
    world: W({ clientMode: false }), notBuilt: FLOW.oldBot, steps: [
      enter(),
      { ...ready, expect: { answered: true } },
      { tick: MIN, say: 'מתי הסקיצות?', cell: 'free', expect: { answered: true } },
      { say: 'כמה עולה עוד עמוד?', cell: 'price', expect: { answered: true } },
      { say: 'היי', cell: 'hi', expect: { answered: true } },
      { voice: 'מתי בערך הסקיצות יגיעו?', cell: 'voice', expect: { answered: true } },
      { image: true, cell: 'image', expect: { answered: true } },
      { tap: ['x2s:1', 'סקיצה 1'], cell: 'old', expect: { answered: true, booster: 'sketchX2Lead' } },
      { tap: ['x2s:1', 'סקיצה 1'], cell: 'double', expect: { answered: true } },
      { say: 'אני רוצה לדבר עם דיוה', cell: 'diva', expect: { answered: true } },
      // [חדש 6] (flowchart 23.12): after "לדבר עם דיוה" the first message goes to Diva and Lizi is quiet.
      { fail: { lookup: 'down' }, say: 'שלום?', cell: 'down', expect: { diva: true } },
    ],
  },
  {
    id: 'x2-67', row: 'sketches', name: 'הפורטל למטה אצל לקוח בסקיצות: ליזי עונה ולא הבוט הישן',
    world: W(), steps: [
      enter(), ready,
      { fail: { lookup: 'down' }, tick: MIN, say: 'שלום, מה קורה עם הסקיצות?', cell: 'down', notBuilt: FLOW.oldBot, expect: { answered: true } },
    ],
  },
];
