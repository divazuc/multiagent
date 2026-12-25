// Express cases 1: a new number — the message the site opens, the welcome, the code, "יש לי שאלה",
// and every kind of first message (row "לא התחיל" of the mapping §5).
import { W, SITE, enter, FLOW, MIN, BACK_PRE } from '../x2-catalog.js';

const welcome = { match: '^היי, נעים מאוד', buttons: ['x2:start', 'x2:question'], codes: 0 };

export default [
  {
    id: 'x2-01', row: 'new', name: 'ההודעה מהאתר: פתיחה, קישור לשאלון וקוד אחד, בלי שורה לדיוה',
    world: W(), steps: [{ ...enter({ diva: false }), cell: 'free' }],
  },
  {
    id: 'x2-02', row: 'new', name: 'ההודעה המוכנה X2-L (דף נחיתה): אותה פתיחה וקוד',
    world: W(), steps: [{ say: 'X2-L', expect: { ...welcome, noVoice: true } }],
  },
  {
    id: 'x2-03', row: 'new', name: 'ההודעה המוכנה X2-S (אתר תדמית): אותה פתיחה וקוד',
    world: W(), steps: [{ say: 'X2-S', expect: { ...welcome, noVoice: true } }],
  },
  {
    id: 'x2-04', row: 'new', name: '"יאללה, מתחילים" בתוך 10 דקות: הקישור שוב, הקוד בתוקף, בלי "הכל עובד"',
    world: W(), steps: [
      enter(),
      { tick: 2 * MIN, tap: ['x2:start', 'יאללה, מתחילים'], expect: { match: 'קוד הכניסה מגיע אליכם בהודעה הבאה, והוא תקף ל-10 דקות', codes: 1, back: 'link' } },
      { tick: MIN, tap: ['x2:start', 'יאללה, מתחילים'], expect: { match: 'הקוד נמצא בהודעה הקודמת', codes: 1, buttons: ['x2:code', 'x2:question'] } },
    ],
  },
  {
    id: 'x2-05', row: 'new', name: '"יאללה, מתחילים" אחרי שהקוד פג: קישור וקוד חדש',
    world: W(), steps: [
      enter(),
      { tick: 11 * MIN, tap: ['x2:start', 'יאללה, מתחילים'], expect: { match: 'קוד הכניסה מגיע אליכם בהודעה הבאה', codes: 1, back: 'link' } },
    ],
  },
  {
    id: 'x2-06', row: 'new', name: 'לחיצה כפולה על "יאללה, מתחילים": תשובה אחת, בלי קוד נוסף ובלי לולאה',
    world: W(), steps: [
      enter(),
      { tick: MIN, tap: ['x2:start', 'יאללה, מתחילים'], expect: { answered: true, codes: 1 } },
      { tap: ['x2:start', 'יאללה, מתחילים'], cell: 'double', expect: { codes: 1 } },
      { tap: ['x2:start', 'יאללה, מתחילים'], expect: { codes: 1 } },
    ],
  },
  {
    id: 'x2-07', row: 'new', name: '"לשלוח קוד חדש": פעם בדקה לכל היותר, אחרי שתי דקות קוד חדש',
    world: W(), steps: [
      enter(),
      { tap: ['x2:code', 'לשלוח קוד חדש'], expect: { codes: 1 } },
      { tick: 2 * MIN, tap: ['x2:code', 'לשלוח קוד חדש'], expect: { match: 'קוד הכניסה מגיע אליכם בהודעה הבאה', codes: 2 } },
    ],
  },
  {
    id: 'x2-08', row: 'new', name: 'הגבלת הקודים (3 בשעה): "כבר נשלחו כמה קודים", עם כפתור לשלוח שוב',
    world: W(), steps: [
      enter(),
      { tick: 2 * MIN, tap: ['x2:code', 'לשלוח קוד חדש'], expect: { codes: 1 } },
      { tick: 2 * MIN, tap: ['x2:code', 'לשלוח קוד חדש'], expect: { codes: 2 } },
      { tick: 2 * MIN, tap: ['x2:code', 'לשלוח קוד חדש'], expect: { codes: 3 } },
      { tick: 2 * MIN, tap: ['x2:code', 'לשלוח קוד חדש'], expect: { key: 'X2_CODE_WAIT', codes: 3, answered: true } },
    ],
  },
  {
    id: 'x2-09', row: 'new', name: 'כפתור ישן "הכל עובד" (ירד מהתרשים): עדיין מקבל מענה',
    world: W(), steps: [
      enter(),
      { tick: MIN, tap: ['x2:start', 'יאללה, מתחילים'], expect: { answered: true } },
      { tap: ['x2:ok', 'הכל עובד'], expect: { key: 'X2_ALL_GOOD', diva: false } },
    ],
  },
  {
    id: 'x2-10', row: 'new', name: '"יש לי שאלה" ואז שאלה כתובה: הלקוח מקבל תשובה וחזרה לשלב, דיוה מקבלת שורה',
    world: W(), steps: [
      enter(),
      { tap: ['x2:question', 'יש לי שאלה'], expect: { match: 'מה השאלה', answered: true } },
      { tap: ['x2:question', 'יש לי שאלה'], notBuilt: FLOW.buttonsOnly, expect: { noVoice: true } },
      { say: 'אפשר אתר גם באנגלית?', notBuilt: FLOW.askAnswered, expect: { answered: true, diva: true, back: BACK_PRE } },
    ],
  },
  {
    id: 'x2-11', row: 'new', name: '"יש לי שאלה" ואז הקלטה: מענה ושורה לדיוה (לא התפריט)',
    world: W(), steps: [
      enter(),
      { tap: ['x2:question', 'יש לי שאלה'], expect: { answered: true } },
      { voice: 'רציתי לשאול אם אפשר שהאתר יהיה גם באנגלית', notBuilt: FLOW.askAnswered, expect: { answered: true, diva: true } },
    ],
  },
  {
    id: 'x2-12', row: 'new', name: 'הודעה ראשונה בלי קשר לאתר ("שלום, ראיתי אתכם בפייסבוק"): פתיחה וקוד',
    world: W(), steps: [{ say: 'שלום, ראיתי אתכם בפייסבוק', cell: 'free', expect: welcome }],
  },
  {
    id: 'x2-13', row: 'new', name: 'הודעה ראשונה עם שאלת מחיר: פתיחה וקוד',
    world: W(), steps: [{ say: 'כמה עולה אתר?', cell: 'price', expect: welcome }],
  },
  {
    id: 'x2-14', row: 'new', name: 'הודעה ראשונה "היי": פתיחה וקוד',
    world: W(), steps: [{ say: 'היי', cell: 'hi', expect: welcome }],
  },
  {
    id: 'x2-15', row: 'new', name: 'הודעה ראשונה היא הקלטה: פתיחה וקוד',
    world: W(), steps: [{ voice: 'היי, ראיתי את האתר שלכם ואני רוצה להתחיל את השאלון', cell: 'voice', expect: welcome }],
  },
  {
    id: 'x2-16', row: 'new', name: 'הודעה ראשונה היא תמונה: פתיחה וקוד',
    world: W(), steps: [{ image: true, cell: 'image', expect: welcome }],
  },
  {
    // Task d5e9a1b4 (the flowchart: '"נציג" מזוהה תמיד'): the handoff, not the welcome; the welcome on the way back.
    id: 'x2-17', row: 'new', name: 'הודעה ראשונה "אני רוצה לדבר עם דיוה": העברה לדיוה, והפתיחה אחרי "לחזור לתהליך"',
    world: W(), steps: [
      { say: 'אני רוצה לדבר עם דיוה', cell: 'diva', expect: { match: 'כתבו לי כאן על מה מדובר', diva: true, buttons: ['x2d:back'] } },
      { tick: MIN, tap: ['x2d:back', 'לחזור לתהליך'], expect: welcome },
    ],
  },
  {
    id: 'x2-18', row: 'new', name: 'הפורטל לא עונה בהודעה הראשונה: ליזי של האקספרס עונה, לא הבוט הישן',
    world: W(), steps: [{ fail: { lookup: 'down' }, say: SITE, cell: 'down', notBuilt: FLOW.oldBot, expect: { answered: true } }],
  },
  {
    id: 'x2-19', row: 'new', name: 'שליחת הקוד נכשלה: "לא בטוחה", שורה לדיוה, ואפשר לבקש קוד שוב',
    world: W(), steps: [
      { say: SITE, expect: { answered: true, codes: 0 } },
      { fail: { codes: 'error' }, tick: MIN, tap: ['x2:start', 'יאללה, מתחילים'], cell: 'down', expect: { answered: true, diva: true } },
      { fail: { codes: null }, tick: 2 * MIN, tap: ['x2:code', 'לשלוח קוד חדש'], expect: { codes: 1, back: 'link' } },
    ],
  },
];
