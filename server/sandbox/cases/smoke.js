// Smoke cases of the sandbox (subtask 1): the format every sandbox/cases/x2-*.js follows (see run.mjs).
const MIN = 60 * 1000;
export default [
  {
    id: 'smoke-1', name: 'מספר חדש: פתיחה עם הקישור וקוד, ו"הכל עובד" סוגר בלי שורה לדיוה',
    world: { start: Date.parse('2026-12-02T10:00:00+02:00') },
    steps: [
      { say: 'X2-L', expect: { match: '^היי, נעים מאוד', buttons: ['x2:start', 'x2:question'], codes: 0, diva: false } },
      { tick: 3 * MIN, tap: ['x2:start', 'יאללה, מתחילים'], expect: { buttons: ['x2:ok', 'x2:code', 'x2:question'], codes: 1 } },
      { tap: ['x2:ok', 'הכל עובד'], expect: { key: 'X2_ALL_GOOD', diva: false } },
    ],
  },
  {
    id: 'smoke-2', name: 'שאלה שליזי לא יודעת: "לא בטוחה" ושורה לדיוה; בקשה לדיוה: העברה',
    world: { start: Date.parse('2026-12-02T10:00:00+02:00') },
    steps: [
      { say: 'X2-L', expect: { codes: 0 } },
      { tap: ['x2:question', 'יש לי שאלה'], expect: { key: 'X2_QUESTIONS_ASK' } },
      { say: 'אפשר אתר בשלוש שפות?', expect: { key: 'X2_DIVA_QUESTION', diva: true } },
      { say: 'אני רוצה לדבר עם דיוה', expect: { key: 'X2_TALK_DIVA', diva: true } },
    ],
  },
];
