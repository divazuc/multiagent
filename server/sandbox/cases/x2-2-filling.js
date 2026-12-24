// Express cases 2: in the middle of the questionnaire — return after a break, free text, the menu, Booster's
// reminders and the purge warnings (extend / later / opt-out), "הסר" and what comes after it.
import { W, SITE, enter, FLOW, MIN, HOUR, DAY, EV, BACK_PRE } from '../x2-catalog.js';

const filling = { stage: 'questionnaire' };

export default [
  {
    id: 'x2-20', row: 'filling', name: 'חוזר אחרי 3 ימים עם ההודעה מהאתר: קישור וקוד חדש, ממשיכים מאיפה שעצרו',
    world: W(), steps: [
      enter(),
      { ...filling, tick: 3 * DAY, say: SITE, expect: { codes: 1, back: 'link', noVoice: true } },
    ],
  },
  {
    id: 'x2-21', row: 'filling', name: '"להמשיך" באמצע השאלון: הקישור וקוד',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'אפשר להמשיך?', expect: { back: 'link', codes: 1 } },
    ],
  },
  {
    id: 'x2-22', row: 'filling', name: 'טקסט חופשי באמצע השאלון: תזכורת שהוא באמצע וחזרה לנקודה',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'רגע, אני צריך לחשוב על זה', cell: 'free', notBuilt: FLOW.midFlow, expect: { answered: true, back: BACK_PRE, noVoice: true } },
    ],
  },
  {
    id: 'x2-23', row: 'filling', name: 'שאלה על כתובת באמצע השאלון: התשובה מהרשימה ואז איפה עצרנו, בלי שורה לדיוה (תרשים 23.12)',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'כמה עולה דומיין משלי?', cell: 'price', expect: { match: 'כתובת חדשה ב-100 ₪', diva: false, back: BACK_PRE, noVoice: true } },
    ],
  },
  {
    id: 'x2-24', row: 'filling', name: '"היי" באמצע: התפריט; מצב האתר; להשלים; יש לי שאלה',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'היי', cell: 'hi', expect: { match: 'רק מזכירה שאנחנו עדיין באמצע התהליך', buttons: ['x2:start', 'x2:question', 'x2:optout'] } },
      { row: ['x2m:status', 'מה מצב האתר'], expect: { match: 'בשלב 1 מתוך 6', buttons: ['x2m:resume', 'x2m:question'] } },
      { tick: 2 * MIN, tap: ['x2m:resume', 'להשלים עכשיו'], expect: { back: 'link', codes: 1 } },
      { row: ['x2m:question', 'יש לי שאלה'], expect: { match: 'על מה השאלה' } },
    ],
  },
  {
    id: 'x2-25', row: 'filling', name: 'הקלטה ותמונה באמצע השאלון: מענה עם דרך חזרה, בלי הזמנה להקליט',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, voice: 'רגע, איפה אני מעלה את הלוגו בשאלון?', cell: 'voice', expect: { answered: true, back: BACK_PRE, noVoice: true } },
      { image: true, cell: 'image', expect: { answered: true, back: BACK_PRE } },
    ],
  },
  {
    id: 'x2-26', row: 'filling', name: 'כפתור של לקוח (סקיצה 1) מליד באמצע השאלון: מענה וחזרה לשלב',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, tap: ['x2s:1', 'סקיצה 1'], cell: 'old', notBuilt: FLOW.midFlow, expect: { answered: true, back: BACK_PRE } },
    ],
  },
  {
    id: 'x2-27', row: 'filling', name: 'לדבר עם דיוה באמצע: העברה ושורה; "כן, אכתוב" ואז הודעה: הלקוח מקבל אישור',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'אפשר שדיוה תתקשר אליי?', cell: 'diva', expect: { match: 'כתבו לי כאן על מה מדובר', diva: true, buttons: ['x2d:back'] } },
      { say: 'רציתי לשאול על חנות', expect: { diva: true } },
      { tap: ['x2d:back', 'לחזור לתהליך'], expect: { back: BACK_PRE } },
      { tap: ['x2h:write', 'כן, אכתוב'], cell: 'old', expect: { match: 'מה להעביר לדיוה', noVoice: true } },
    ],
  },
  {
    id: 'x2-28', row: 'filling', name: 'לדבר עם דיוה ואז "לא צריך": סגירה קצרה',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'אני רוצה לדבר עם דיוה', expect: { diva: true } },
      { tap: ['x2h:no', 'לא צריך'], expect: { key: 'X2_WAIT_OK' } },
    ],
  },
  {
    id: 'x2-29', row: 'filling', name: '"לא בטוחה" ואז "כן, אוסיף" ופרטים: הלקוח מקבל אישור ודיוה שורה; "לא, מחכים": סגירה',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'יש לי משהו מסובך לשאול', expect: { answered: true, diva: true } },
      { tap: ['x2u:add', 'כן, אוסיף'], expect: { match: 'מה להעביר לדיוה' } },
      { say: 'העסק שלי בשני סניפים', notBuilt: FLOW.answered, expect: { answered: true, diva: true } },
      { tick: HOUR, say: 'ועוד שאלה', expect: { answered: true } },
      { tap: ['x2u:wait', 'לא, מחכים'], expect: { key: 'X2_WAIT_OK' } },
    ],
  },
  {
    id: 'x2-30', row: 'filling', name: 'שתי הודעות לא מזוהות בתוך חצי שעה: גם השנייה מקבלת מענה',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'משהו לא ברור לי', expect: { answered: true } },
      { tick: 5 * MIN, say: 'עדיין לא ברור', notBuilt: FLOW.answered, expect: { answered: true } },
    ],
  },
  {
    id: 'x2-31', row: 'filling', name: 'בוסטר למטה באמצע השאלון: "להמשיך" עדיין נותן קישור וקוד',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, fail: { booster: 'down' }, say: 'להמשיך', cell: 'down', expect: { back: 'link', codes: 1 } },
      { tap: ['x2:start', 'יאללה, מתחילים'], cell: 'double', expect: { codes: 1 } },
    ],
  },
  {
    id: 'x2-32', row: 'filling', name: 'תזכורת יומית מבוסטר: הכפתורים, ו"להשלים עכשיו" מחזיר לשאלון',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, booster: EV.materials_daily, expect: { buttons: ['x2:start', 'x2:question', 'x2:optout'] } },
      { tick: 11 * MIN, tap: ['x2:start', 'להשלים עכשיו'], expect: { back: 'link', codes: 1 } },
    ],
  },
  {
    id: 'x2-33', row: 'filling', name: 'תזכורת יומית ואז "לא מעוניינים": השאלה (24.12), "כן, להפסיק", סיום וסימון בבוסטר',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, booster: EV.materials_daily, expect: { answered: true } },
      { tap: ['x2:optout', 'לא מעוניינים'], expect: { key: 'X2_OPTOUT_ASK', buttons: ['x2:optyes', 'x2:optno'] } },
      { tap: ['x2:optyes', 'כן, להפסיק'], expect: { key: 'X2_OPTED_OUT', booster: 'optOutLead' } },
    ],
  },
  {
    id: 'x2-34', row: 'filling', name: '7 ימים לפני המחיקה: "להמשיך להזמנה" מחזיר לשאלון',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, booster: EV.purge_d7, expect: { buttons: ['x2:start', 'x2:question', 'x2:optout'] } },
      { tick: 11 * MIN, tap: ['x2:start', 'להמשיך להזמנה'], expect: { back: 'link' } },
    ],
  },
  {
    id: 'x2-35', row: 'filling', name: '5 ימים לפני המחיקה: "יש לי שאלה" ואז שאלה',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, booster: EV.purge_d5, expect: { buttons: ['x2:start', 'x2:question', 'x2:optout'] } },
      { tap: ['x2:question', 'יש לי שאלה'], expect: { match: 'מה השאלה' } },
      { say: 'מה קורה אם לא אספיק?', notBuilt: FLOW.askAnswered, expect: { answered: true, diva: true, back: BACK_PRE } },
    ],
  },
  {
    id: 'x2-36', row: 'filling', name: 'יום לפני המחיקה: הארכה, הארכה שנייה, ו"להתחיל מחדש בהמשך"',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, booster: EV.purge_d1, expect: { buttons: ['x2:start', 'x2:later', 'x2:extend'] } },
      { tap: ['x2:extend', 'להאריך ב-3 ימים'], expect: { match: '^בכיף, הארכתי ב-3 ימים', booster: 'extendLead', back: 'link' } },
      { tap: ['x2:extend', 'להאריך ב-3 ימים'], cell: 'double', expect: { match: '^ההארכה של 3 הימים כבר נוצלה', buttons: ['x2:start', 'x2:later'] } },
      { tap: ['x2:later', 'להתחיל מחדש בהמשך'], expect: { key: 'X2_LATER' } },
    ],
  },
  {
    id: 'x2-37', row: 'filling', name: 'אחרי ההארכה: ההתראה האחרונה יוצאת בלי הכפתור "להאריך"',
    world: W({ start: Date.parse('2026-12-23T09:00:00+02:00') }) /* a fixed morning: the second reminder is the next Israel day, whatever the clock */, steps: [
      enter(),
      { ...filling, tick: HOUR, booster: EV.purge_d1, expect: { answered: true } },
      { tap: ['x2:extend', 'להאריך ב-3 ימים'], expect: { booster: 'extendLead' } },
      { tick: 20 * HOUR, booster: EV.purge_d1, expect: { buttons: ['x2:start', 'x2:later'] } },
    ],
  },
  {
    id: 'x2-38', row: 'opted_out', name: '"הסר" ואז חוזר: עונים כרגיל, "הסר" שוב מקבל אישור',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'הסר', expect: { key: 'X2_OPTOUT_ASK', buttons: ['x2:optyes', 'x2:optno'] } },
      { tap: ['x2:optyes', 'כן, להפסיק'], expect: { key: 'X2_OPTED_OUT', booster: 'optOutLead' } },
      { tick: HOUR, say: 'היי', cell: 'hi', expect: { answered: true, back: BACK_PRE } },
      { say: 'הסר', cell: 'double', expect: { key: 'X2_OPTED_OUT' } },
      { tick: HOUR, say: 'בעצם יש לי שאלה על המחיר', cell: 'price', expect: { answered: true, diva: false, back: BACK_PRE } },
      { say: 'סתם משהו', cell: 'free', notBuilt: FLOW.midFlow, expect: { answered: true, back: BACK_PRE } },
    ],
  },
  {
    id: 'x2-39', row: 'opted_out', name: 'אחרי "הסר": הקלטה, תמונה, כפתור ישן ובקשה לדיוה מקבלים מענה',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, say: 'הסר', expect: { key: 'X2_OPTOUT_ASK', buttons: ['x2:optyes', 'x2:optno'] } },
      { tap: ['x2:optyes', 'כן, להפסיק'], expect: { key: 'X2_OPTED_OUT' } },
      { tick: HOUR, voice: 'בעצם התחרטתי, אני כן רוצה להמשיך עם האתר', cell: 'voice', expect: { answered: true } },
      { image: true, cell: 'image', expect: { answered: true } },
      { tick: 11 * MIN, tap: ['x2:start', 'להשלים עכשיו'], cell: 'old', expect: { back: 'link' } },
      { say: 'אני רוצה לדבר עם דיוה', cell: 'diva', expect: { diva: true, answered: true } },
    ],
  },
  {
    id: 'x2-40', row: 'filling', name: '"קוד חדש" אחרי "להתחיל מחדש בהמשך": קישור וקוד',
    world: W(), steps: [
      enter(),
      { ...filling, tick: HOUR, booster: EV.purge_d1, expect: { answered: true } },
      { tap: ['x2:later', 'להתחיל מחדש בהמשך'], expect: { key: 'X2_LATER' } },
      { tick: DAY, say: 'קוד חדש', expect: { back: 'link', codes: 1 } },
    ],
  },
];
