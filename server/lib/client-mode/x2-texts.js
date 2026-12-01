// Lizi's fixed wording for the express leads (spec 2026-12-01 §9, decisions
// 01.12 evening). Plural address, simple Hebrew, never "אנחנו", never the
// service's name. Every message ends with a question and its choices; the
// two fixed sentences of Diva are word for word.
//
// One place for the wording: the E2 menus add their keys here. When Booster's
// text bank (D2) is live, these are the fallback.

export const VOICE_LINE = 'אפשר גם לכתוב או להקליט לי הודעה קולית.';

// Diva's two fixed sentences (decisions 01.12 evening).
export const X2_UNSURE = 'אני לא בטוחה לגבי זה. אבדוק עם דיוה ואחזור אליכם.';
export const X2_HANDOFF_DIVA = 'אין שום בעיה, אני מעבירה את זה לדיוה, והיא תיצור איתכם קשר בקרוב.';

// The reply buttons of the welcome (up to 3, up to 20 characters each).
export const WELCOME_BUTTONS = [
  { id: 'x2:start', title: 'יאללה, מתחילים' },
  { id: 'x2:question', title: 'יש לי שאלה' },
];
export const RESEND_BUTTONS = [
  { id: 'x2:code', title: 'לשלוח קוד חדש' },
  { id: 'x2:question', title: 'יש לי שאלה' },
];

const hello = (name) => (name ? `שלום ${name}, כאן ליזי, העוזרת של דיוה אוסט.` : 'שלום, כאן ליזי, העוזרת של דיוה אוסט.');

// x2_welcome — the answer to the first message (free text: the lead just wrote).
export function x2Welcome({ name, link }) {
  return [
    `${hello(name)} כיף שכתבתם!`,
    `כדי להתחיל, עונים על שאלון קצר על העסק, בערך 5 דקות: ${link}`,
    'קוד הכניסה מגיע אליכם בהודעה הבאה.',
    `מתחילים? ${VOICE_LINE}`,
  ].join('\n');
}

// "יאללה, מתחילים" / a request for the code again.
export function x2Resume({ link, newCode }) {
  return [
    `הנה הקישור לשאלון: ${link}`,
    newCode ? 'קוד כניסה חדש מגיע אליכם בהודעה הבאה.' : 'הקוד נמצא בהודעה הקודמת, והוא בתוקף 10 דקות.',
    `הכל עובד, או לשלוח קוד חדש? ${VOICE_LINE}`,
  ].join('\n');
}

// The portal refused a new code: 3 codes an hour per phone.
export const X2_CODE_WAIT = [
  'כבר נשלחו כמה קודים בשעה האחרונה, ואפשר לבקש קוד חדש בעוד שעה לכל היותר.',
  `לשלוח קוד חדש אחר כך? כתבו לי "קוד חדש". ${VOICE_LINE}`,
].join('\n');

// "יש לי שאלה"
export const X2_ASK = `בשמחה. מה השאלה? ${VOICE_LINE}`;
