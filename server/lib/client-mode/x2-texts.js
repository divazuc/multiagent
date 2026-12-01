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

// ── Booster's daily board and status messages (E1b, spec §9) ────────────────
// The free text Lizi sends inside the 24-hour window; outside it the approved
// Meta template of the same key goes out (x2-outbox.js). Lists are bullet lines.
const OPT_OUT_LINE = 'לא רוצים לקבל עוד הודעות? כתבו "הסר".';
const bullets = (items) => items.map((s) => `• ${s}`).join('\n');
const hi = (name) => (name ? `שלום ${name}, כאן ליזי.` : 'שלום, כאן ליזי.');
const biz = (b) => b || 'העסק שלכם';
const leftItems = (missing) => (missing?.length ? missing : ['רק התשלום']);
export const priceText = (n) => `${n} ₪ + מע"מ`;

export const X2_BUTTONS = {
  start: { id: 'x2:start', title: 'להשלים עכשיו' },
  resume: { id: 'x2:start', title: 'להמשיך להזמנה' },
  today: { id: 'x2:start', title: 'להשלים היום' },
  question: { id: 'x2:question', title: 'יש לי שאלה' },
  optOut: { id: 'x2:optout', title: 'לא מעוניינים' },
  later: { id: 'x2:later', title: 'אתחיל מחדש בהמשך' },
  noThanks: { id: 'x2p:no', title: 'לא, תודה' },
  addMaterials: { id: 'x2p:add', title: 'להוסיף חומרים' },
  sketch1: { id: 'x2s:1', title: 'סקיצה 1' },
  sketch2: { id: 'x2s:2', title: 'סקיצה 2' },
  sketchNotes: { id: 'x2s:notes', title: 'יש לי הערות' },
  publish: { id: 'x2c:publish', title: 'כן, לפרסם' },
  changeNotes: { id: 'x2c:notes', title: 'יש הערות' },
  liveOk: { id: 'x2c:ok', title: 'כן, הכל טוב' },
  liveNote: { id: 'x2c:note', title: 'יש הערה' },
};

// key → (params) => text. params: { name, business, missing[], later[], link,
// pay_url, package_name, price, date, days_left, due, url, title, variant }
export const X2_FREE_TEXT = {
  x2_materials_daily: (p) => [
    p.variant === 2
      ? `${hi(p.name)} עוד רגע והסקיצות של ${biz(p.business)} יוצאות לדרך. חסרים רק:`
      : `${hi(p.name)} ההזמנה של האתר ל${biz(p.business)} מחכה רק לכמה פרטים:`,
    bullets(p.missing),
    `לוקח כמה דקות: ${p.link}`,
    'להשלים עכשיו?',
    `${VOICE_LINE} ${OPT_OUT_LINE}`,
  ].join('\n'),
  x2_pay_reminder: (p) => [
    `${hi(p.name)} כל החומרים של ${biz(p.business)} אצלי, ונשאר רק התשלום כדי להתחיל את הסקיצות: ${p.pay_url}`,
    'להמשיך לתשלום?',
    `${VOICE_LINE} ${OPT_OUT_LINE}`,
  ].join('\n'),
  x2_purge_d7: (p) => [
    `${hi(p.name)} ההזמנה של האתר ל${biz(p.business)} שמורה עד ${p.date}, ואחרי זה תימחק.`,
    'מה נשאר:',
    bullets(leftItems(p.missing)),
    `להמשיך מאיפה שעצרתם? ${p.link}`,
    `${VOICE_LINE} ${OPT_OUT_LINE}`,
  ].join('\n'),
  x2_purge_d5: (p) => [
    `${p.name ? `שלום ${p.name},` : 'שלום,'} נשארו ${p.days_left ?? 5} ימים. ב-${p.date} התשובות והקבצים ששלחתם על ${biz(p.business)} יימחקו.`,
    'מה נשאר:',
    bullets(leftItems(p.missing)),
    `כדי לשמור אותם, משלימים כאן: ${p.link}`,
    'להמשיך עכשיו?',
    `${VOICE_LINE} ${OPT_OUT_LINE}`,
  ].join('\n'),
  x2_purge_d1: (p) => [
    `${p.name ? `שלום ${p.name},` : 'שלום,'} מחר התהליך כולו יימחק: התשובות, הקבצים והפרטים שמסרתם על ${biz(p.business)}. אחרי זה לא תקבלו ממני עוד הודעות.`,
    `רוצים להשלים היום? ${p.link}`,
    'ואם לא עכשיו, תמיד אפשר להתחיל מחדש בהודעה אליי כאן.',
    'מה מתאים לכם?',
  ].join('\n'),
  x2_materials_done: (p) => [
    `תודה${p.name ? `, ${p.name}` : ''}! כל הפרטים שצריך אצלי. נשאר רק התשלום, ואז מתחילים:`,
    bullets([
      `${p.package_name}: ${priceText(p.price)} לחודש`,
      'שתי סקיצות עד 48 שעות (ימי עסקים בלבד) מרגע התשלום',
      'החזר מלא עד 30 יום מהתשלום הראשון',
    ]),
    `לתשלום: ${p.pay_url}`,
    ...(p.later?.length ? ['אפשר להשלים גם אחרי התשלום:', bullets(p.later)] : []),
    'להמשיך לתשלום?',
    VOICE_LINE,
  ].join('\n'),
  x2_paid: (p) => [
    hi(p.name),
    `התשלום התקבל, תודה! שתי הסקיצות של ${biz(p.business)} יגיעו אליכם עד ${p.due}.`,
    'רוצים להוסיף משהו בינתיים?',
    VOICE_LINE,
  ].join('\n'),
  x2_sketches_ready: (p) => [
    hi(p.name),
    `שתי הסקיצות של ${biz(p.business)} מוכנות: ${p.url}`,
    'איזו מתאימה יותר?',
    VOICE_LINE,
  ].join('\n'),
  x2_change_ready: (p) => [
    hi(p.name),
    `השינוי "${p.title}" מוכן, ככה הוא ייראה: ${p.url}`,
    'לפרסם באתר?',
    VOICE_LINE,
  ].join('\n'),
  x2_change_live: (p) => [
    hi(p.name),
    `השינוי "${p.title}" באוויר: ${p.url}`,
    'הכל נראה טוב?',
    VOICE_LINE,
  ].join('\n'),
};
