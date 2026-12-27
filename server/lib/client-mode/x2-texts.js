// Lizi's fixed wording for the express leads (spec 2026-12-01 §9, decisions
// 01.12 evening). Plural address, simple Hebrew, never "אנחנו", never the
// service's name. The two fixed sentences of Diva are word for word.
//
// The voice line (Diva 06.12): a message that only asks for a choice shows a
// button for every option and NEVER the voice line; the line stays only where
// a free answer is really wanted ("יש לי שאלה", what to change, what to send,
// "כן, אכתוב").
//
// One place for the wording: the E2 menus add their keys here. When Booster's
// text bank (D2) is live, these are the fallback.

// The last line of a message that wants a free answer (never of a choice).
export const VOICE_LINE = 'אפשר גם לכתוב או להקליט הודעה קולית.';
// The text without a trailing voice line (Diva's scripts carry it on every
// message; a choice goes out without it).
export const withoutVoiceLine = (text) => String(text ?? '').replace(/\s*אפשר גם לכתוב או להקליט הודעה קולית\.\s*$/, '');

// Tester 4b #32, #33 (Diva's rule for every message, 23.12): no message of Lizi leaves with the voice line, and no
// message leaves with the buttons "הכל עובד" / "הכל בסדר". Applied once, where a session message leaves
// (lib/wa-send.js; the sandbox's recorder the same way). The approved templates are not touched — their wording is
// Meta's until re-submitted. One button left out of zero → the message goes as text.
export const DROPPED_BUTTON_IDS = new Set(['x2:ok', 'x2m:ok']);
const VOICE_VARIANTS = ['אפשר גם לכתוב או להקליט הודעה קולית.', 'אפשר לכתוב או להקליט הודעה קולית.'];
export function x2Outbound({ text, buttons } = {}) {
  const raw = String(text ?? '');
  const has = (line) => VOICE_VARIANTS.some((v) => line.includes(v));
  const clean = !has(raw) ? raw : raw.split('\n')
    .flatMap((line) => {
      if (!has(line)) return [line];
      const rest = VOICE_VARIANTS.reduce((l, v) => l.split(v).join(' '), line).replace(/ {2,}/g, ' ').trim();
      return rest ? [rest] : []; // a line that was only the voice line goes away
    }).join('\n').trim();
  const kept = Array.isArray(buttons) ? buttons.filter((b) => !DROPPED_BUTTON_IDS.has(b?.id)) : buttons;
  return { text: clean, buttons: kept };
}

// Diva's two fixed sentences (decisions 01.12 evening).
export const X2_UNSURE = 'אני לא בטוחה לגבי זה. אבדוק עם דיוה ואחזור אליכם.';
export const X2_HANDOFF_DIVA = 'אין שום בעיה, אני מעבירה את זה לדיוה, והיא תיצור איתכם קשר בקרוב.';

// The reply buttons of the welcome (up to 3, up to 20 characters each).
export const WELCOME_BUTTONS = [
  { id: 'x2:start', title: 'יאללה, מתחילים' },
  { id: 'x2:question', title: 'יש לי שאלה' },
];
// Under the link (flowchart stage 2): a new code · a question ("הכל עובד" left, Diva 23.12).
export const RESEND_BUTTONS = [
  { id: 'x2:code', title: 'לשלוח קוד חדש' },
  { id: 'x2:question', title: 'יש לי שאלה' },
];

// The approved flowchart of 23.12 14:35; Diva approved its [חדש N] wordings on 23.12 22:12 ("כן, לאשר הכל").
// [חדש 1] the first message: who Lizi is and what to prepare — no link and no code yet; they come after
// "יאללה, מתחילים" ([חדש 30]).
export function x2Welcome({ name }) {
  return `${name ? `היי, נעים מאוד ${name}!` : 'היי, נעים מאוד!'} אני ליזי, מנהלת האתר הווירטואלית של דיוה, ואני כאן ללוות אתכם בתהליך. מתחילים בשאלון קצר של כ-5 דקות. כדאי להכין מראש: פרטי העסק (שם, ח"פ או מספר עוסק, טלפון, מייל ואיש קשר), לוגו ותמונות אם יש. מתחילים?`;
}

// [חדש 30] "יאללה, מתחילים" / a new code: the link, the code in the next message. A second "מתחילים" while the
// code is still good: the same link, the code of the message before.
export function x2Resume({ link, newCode }) {
  return newCode
    ? `הנה הקישור לשאלון: ${link}. קוד הכניסה מגיע אליכם בהודעה הבאה, והוא תקף ל-10 דקות.`
    : `הנה הקישור לשאלון: ${link}. הקוד נמצא בהודעה הקודמת, והוא תקף ל-10 דקות.`;
}
// [חדש 3] "כן, לשלוח קישור" under "מוכן לתשלום": the link opens the questionnaire's summary and from there the payment.
export function x2PayLink({ link }) {
  return `הנה הקישור לתשלום: ${link}. קוד הכניסה מגיע אליכם בהודעה הבאה. בסיום לוחצים שם על "חזרה לשיחה בוואטסאפ", וממשיכים כאן.`;
}

// ── Questions, Diva and "where we stopped" before the subscription (flowchart 23.12) ──
// [חדש 4] "יש לי שאלה": the list of the questions; "לדבר עם דיוה" last.
export const X2_QUESTIONS_ASK = 'בשמחה. על מה השאלה?';
export const X2_QUESTIONS_BUTTON = 'בחירה מהרשימה';
export const X2_QUESTION_ROWS = [
  { id: 'x2q:price', title: 'מחיר ומה כלול' },
  { id: 'x2q:ready', title: 'מתי האתר מוכן' },
  { id: 'x2q:cancel', title: 'ביטול והחזר' },
  { id: 'x2q:domain', title: 'כתובת לאתר' },
  { id: 'x2q:updates', title: 'עדכונים באתר' },
  { id: 'x2q:prep', title: 'מה להכין לשאלון' },
  { id: 'x2q:diva', title: 'לדבר עם דיוה' },
];
// [חדש 5] under an answer from the list.
export const X2_QUESTION_AFTER_BUTTONS = [
  { id: 'x2q:back', title: 'להמשיך בתהליך' },
  { id: 'x2q:more', title: 'עוד שאלה' },
];
// The answers of the list. NOT approved yet (the flowchart names the questions, not the answers): they go out only
// with LIZI_X2_FAQ=on (the sandbox); off, a row is a specific question for Diva ([חדש 40]). Built from approved
// sentences only (the welcome, the pay-ready script, Diva's 16.12 confirm, [חדש 19], the domain script, the terms).
// The list for her approval: vault אפיונים/2026-12-24-ליזי-נוסחים-ותבניות-להגשה.md.
export const X2_QUESTION_ANSWERS = {
  'x2q:price': (p) => `${Number.isFinite(p.price) && p.price > 0
    ? `המנוי הוא ${priceText(p.price)} לחודש, בלי התחייבות.`
    : 'המחיר תלוי בחבילה שבוחרים בשאלון, והוא מופיע שם לפני התשלום. המנוי חודשי, בלי התחייבות.'} הוא כולל שתי סקיצות לבחירה, עד 3 סבבי תיקונים, בניית האתר והעלאה שלו לאוויר, ועד 10 עדכונים בחודש.`,
  'x2q:ready': () => 'שתי הסקיצות מוכנות תוך 48 שעות, בימי עסקים, מרגע שתאשרו את סיכום הפרטים אחרי התשלום. משם בוחרים סקיצה, מתקנים אותה יחד, והאתר עולה לאוויר.',
  'x2q:cancel': () => 'אפשר לבטל בכל רגע, בלי התחייבות. ב-30 הימים הראשונים מהתשלום הראשון מקבלים החזר מלא.',
  'x2q:domain': () => 'יש שלוש אפשרויות: כתובת שכבר יש לכם, כתובת חדשה ב-100 ₪ + מע"מ לשנה, או כתובת חינם על שם כללי של השירות. בוחרים אחרי שהסקיצה מאושרת.',
  'x2q:updates': () => 'אחרי שהאתר באוויר יש לכם עד 10 עדכונים בחודש, ומבקשים אותם כאן. בקשה אחת כוללת עד 5 שינויים.',
  'x2q:prep': () => 'כדאי להכין מראש: פרטי העסק (שם, ח"פ או מספר עוסק, טלפון, מייל ואיש קשר), לוגו ותמונות אם יש.',
};
export const faqOn = (env = process.env) => env.LIZI_X2_FAQ === 'on';
// A question written in the client's own words that one of the list answers covers.
const FAQ_TOPIC = [
  ['x2q:domain', /כתובת|דומיין/],
  ['x2q:price', /כמה (?:זה )?(?:עולה|עולים|יעלה|כסף)|מחיר|עלות|מה כלול|כלול/],
  ['x2q:ready', /מתי (?:האתר|זה|הסקיצות|יהיה|יהיו)|כמה זמן|תוך כמה/],
  ['x2q:cancel', /לבטל|ביטול|החזר/],
  ['x2q:updates', /עדכונ|לעדכן את האתר|שינויים באתר/],
  ['x2q:prep', /מה (?:צריך )?להכין|מה צריך (?:בשביל|לשאלון)/],
];
export const faqTopic = (text) => FAQ_TOPIC.find(([, re]) => re.test(String(text ?? '')))?.[0] ?? null;
// A question in free words: a question mark, or a question word and one more word ("מה" alone is not one).
const Q_WORD = /^(?:ו?(?:מה|איך|מתי|למה|כמה|איפה|האם|אפשר|יש|מי|איזה|איזו|אילו))(?=$|\s)/;
// Also a question with no question mark in the middle of a sentence (tester 24.12, x2-92: "…ורציתי לשאול לפני שאני
// משלם", "רציתי לדעת קודם אם אפשר לחבר…"): the client says so — "לשאול", "לברר", "לדעת אם", "לא בטוח אם".
const ASKS_RE = /(?:^|[\s,])ו?(?:לשאול|לברר|לדעת (?:אם|האם|מה|איך|מתי|כמה)|לבדוק (?:אם|האם))(?=$|[\s,.])|(?:רציתי|רצינו|אשמח|רוצה|רוצים) לדעת|לא בטוח\S* (?:אם|האם)(?=\s)/;
export const asksToAsk = (text) => ASKS_RE.test(String(text ?? ''));
export const isQuestion = (text) => {
  const t = String(text ?? '').trim();
  if (!/\p{L}/u.test(t)) return false;
  return /\?\s*$/.test(t) || /(?:^|\s)שאלה(?:\s|$)/.test(t) || asksToAsk(t) || (Q_WORD.test(t) && t.split(/\s+/).length >= 2);
};

// [חדש 6] "לדבר עם דיוה" (the list's row, or the client's words): the first message after it goes to Diva, then Lizi
// is quiet until "לחזור לתהליך".
export const X2_TALK_DIVA = 'אין שום בעיה, אני מעבירה את זה לדיוה, והיא תיצור איתכם קשר בקרוב. כתבו לי כאן על מה מדובר, והיא תראה הכל.';
export const X2_TALK_DIVA_BUTTONS = [{ id: 'x2d:back', title: 'לחזור לתהליך' }];
// A client back after the subscription ended in a cancel or a refund (Diva in the chat 24.12.2026 16:19 "כן, לאשר את
// הנוסח", word for word; the sketch line approved 18:30 — only for whom it applies, before "איך תרצו להמשיך?").
export const X2_REJOIN_SKETCH_LINE = 'כבר קיבלתם סקיצות בשנה האחרונה, ולכן סקיצה חדשה לאתר עולה 99 ₪ + מע"מ, בתשלום חד-פעמי.';
export const x2Rejoin = ({ sketchLine = false } = {}) => [
  'היי, טוב לראות אתכם שוב! המנוי הקודם הסתיים, ואפשר להתחיל מנוי חדש מהיום. זה תשלום על מנוי חדש, וההחזר המלא של 30 יום לא חל עליו, כי הוא ניתן פעם אחת לכל לקוח.',
  ...(sketchLine ? [X2_REJOIN_SKETCH_LINE] : []),
  'איך תרצו להמשיך?',
].join(' ');
export const X2_REJOIN_BUTTONS = [{ id: 'x2j:restart', title: 'להתחיל מחדש' }, { id: 'x2j:diva', title: 'לדבר עם דיוה' }];
export const X2_REJOIN_RESTART = 'מעולה! הפרטים שלכם שמורים. אם תרצו לשנות או לדייק משהו, אפשר לערוך אותם בשאלון.';
export const TALK_DIVA_HOURS = 24; // the free talk ends by itself after a day

// [חדש 40] a specific question goes to Diva; [חדש 41] "לא, קודם תשובה מדיוה"; [חדש 43] a business day with no answer.
export const X2_DIVA_QUESTION = 'העברתי את השאלה לדיוה, והיא תיצור איתכם קשר. תרצו בינתיים להמשיך בתהליך מהמקום שבו עצרתם?';
export const X2_DIVA_QUESTION_BUTTONS = [
  { id: 'x2k:go', title: 'כן, להמשיך בתהליך' },
  { id: 'x2k:wait', title: 'לא, קודם תשובה מדיוה' },
];
export const X2_DIVA_WAIT = 'בסדר גמור, מחכים לתשובה של דיוה. כל מה שמילאתם שמור, ולא אשלח תזכורות בינתיים.';
export const X2_DIVA_STILL = 'השאלה שלכם עדיין אצל דיוה, ולא שכחתי אתכם. תרצו להמשיך בינתיים, או לחכות לתשובה?';
// Under [חדש 43] (the wordings document of 23.12, approved): "כן, להמשיך בתהליך" · "לחכות לתשובה" ([חדש 41] again).
export const X2_DIVA_STILL_BUTTONS = [X2_DIVA_QUESTION_BUTTONS[0], { id: 'x2k:wait', title: 'לחכות לתשובה' }];
// [חדש 42] as approved in the wordings document of 23.12 (the recommended option): Diva answered → straight to the
// stage, with its buttons — no "ממשיכים?" button that only confirms.
export const X2_DIVA_ANSWERED = 'דיוה ענתה על השאלה שלכם 🙂';

// ── After the subscription: the flowchart of 23.12 (approved 23.12 22:12) ───
// [חדש 12] one reminder a day after the summary, while it waits for the confirm (x2-followups.js).
export const x2ConfirmRemind = ({ name, business }) => `${name ? `שלום ${name}` : 'שלום'}, הכל מוכן לסקיצות של ${biz(business)}, ואני מחכה רק לאישור שלכם. מתחילים?`;
// [חדש 15] "יש לי תיקונים" (under the chosen sketch, and under "האתר מוכן").
export const X2_FIX_ASK = 'מה לשנות? כתבו לי כאן הכל בהודעה אחת.';
// Stage 12, the address (Diva's [domain] script, without the voice line) and [חדש 17] "יש לנו כתובת".
export const X2_ADDRESS_ASK = 'יש שלוש אפשרויות: כתובת שכבר יש לכם, כתובת חדשה ב-100 ₪ + מע"מ לשנה, או כתובת חינם על שם כללי של השירות. מה מתאים לכם?';
export const X2_ADDRESS_BUTTONS = [
  { id: 'x2n:own', title: 'יש לנו כתובת' },
  { id: 'x2n:new', title: 'כתובת חדשה' },
  { id: 'x2n:free', title: 'כתובת חינם' },
];
export const X2_ADDRESS_OWN = 'מה הכתובת? כתבו לי כאן, למשל studiodana.co.il';
// Stage 13: [חדש 18] the site is ready, [חדש 19] it is live (Booster's x2_site_ready / x2_site_live).
// The buttons: X2_SITE_BUTTONS below X2_BUTTONS.
// Stage 18, a monthly charge that failed (Booster's x2_charge_failed): Diva's [failed] script, without the voice line.
// Booster sends no link and no last day today: then the sentence without them ("לעדכן עכשיו" goes to Diva).
// The buttons: X2_CHARGE_BUTTONS below X2_BUTTONS.
// [חדש 27] something of Lizi's own is down (the portal, Booster): she tries again after 1, 5 and 15 minutes (x2-glitch.js).
export const X2_GLITCH = 'יש אצלי תקלה קטנה. אני ממשיכה לנסות, ואחזור אליכם כאן.';

// [חדש 39], word for word: the sketches in the works — no day and no hour anywhere (Diva 16.12). Once Booster's due time
// passed: her second line, and Diva gets one line (sketchesLateNotice).
export const X2_SKETCHING_NOW = 'הסקיצות בעבודה, ויגיעו לכאן עד 48 שעות מהאישור, בימי עסקים. בינתיים אין צורך לעשות כלום.';
export const X2_SKETCHING_LATE = 'הסקיצות בעבודה, ואעדכן אתכם כאן ברגע שהן מוכנות.';
export const sketchesLate = (state, now = Date.now()) => Boolean(state?.due_at) && Number.isFinite(Date.parse(state.due_at))
  && Date.parse(state.due_at) < now && (state.stage ?? stageOf(state.status)) === 3;
// The one line to Diva that the sketches' due time passed — once per client and due time (in this process).
const lateSaid = new Set();
export function sketchesLateNotice({ from, who, state }, now = Date.now()) {
  if (!sketchesLate(state, now)) return null;
  const key = `${String(from)}|${state.due_at}`;
  if (lateSaid.has(key)) return null;
  lateSaid.add(key);
  if (lateSaid.size > 5000) lateSaid.delete(lateSaid.values().next().value);
  return `⏰ ${who ?? 'לקוח'} (…${String(from).slice(-4)}): המועד של הסקיצות (${dayText(state.due_at)}) עבר והן עוד לא נשלחו. ליזי ענתה: "${X2_SKETCHING_LATE}"`;
}
export function _clearLateForTest() { lateSaid.clear(); }

// [חדש 39] "where we stopped" after the subscription, by Booster's status — the lines of the flowchart, with the
// buttons of that stage. Used after Diva's "עניתי" ([חדש 42]). null = no line for this status (the main menu).
export function paidStage({ status, business }) {
  if (status === 'x2_paid') return { text: `הסיכום של ${biz(business)} מחכה לאישור שלכם. מתחילים את הסקיצות?`, buttons: [X2_BUTTONS.confirmStart, X2_BUTTONS.addMore] };
  if (status === 'x2_sketching' || status === 'x2_sketch_review') return { text: X2_SKETCHING_NOW, buttons: [X2_BUTTONS.addMaterials] };
  if (status === 'x2_sketches_sent') return { text: `שתי הסקיצות של ${biz(business)} מחכות לבחירה שלכם. מה בוחרים?`, buttons: [X2_BUTTONS.sketch1, X2_BUTTONS.sketch2, X2_BUTTONS.sketchExtra] };
  if (status === 'x2_revisions') return { text: 'הסקיצה שבחרתם מחכה להערות או לאישור שלכם. מה אומרים?', buttons: [X2_BUTTONS.sketchOk, X2_BUTTONS.sketchFix] };
  return null;
}

// [חדש 39] "where we stopped": the opening line, then the stage's line with its buttons.
export const REMIND_OPENING = 'רק מזכירה שאנחנו עדיין באמצע התהליך, ואפשר להמשיך אותו כאן.';
// place: 'start' (no link yet) · 'form' (in the questionnaire) · 'pay' (all filled, not paid).
export function whereStopped({ place, business, missing }) {
  if (place === 'pay') return { text: 'השאלון מלא, ונשאר רק התשלום הראשון. לשלוח קישור לתשלום?', buttons: X2_PAY_READY_BUTTONS };
  if (place === 'form') {
    const left = missing?.length ? `, וחסרים עוד: ${missingLabels(missing).join(', ')}` : '';
    return { text: `עצרנו בשאלון של ${biz(business)}${left}. להשלים עכשיו?`, buttons: [X2_BUTTONS.start, X2_BUTTONS.question, X2_BUTTONS.optOut] };
  }
  return { text: 'עצרנו לפני השאלון, שלוקח כ-5 דקות. מתחילים?', buttons: WELCOME_BUTTONS };
}
// [חדש 25] the second unclear message in a row (from the third, Diva gets a line too).
export const X2_STUCK = 'כדי שלא ניתקע: אפשר להמשיך מכאן, או לדבר עם דיוה.';
export const X2_STUCK_DIVA = { id: 'x2q:diva', title: 'לדבר עם דיוה' };
// "הכל עובד" under the link.
export const X2_ALL_GOOD = 'מעולה, בהצלחה בשאלון. אני כאן אם תצטרכו משהו.';

// The portal refused a new code: 3 codes an hour per phone. Goes with
// RESEND_BUTTONS: "לשלוח קוד חדש" works again in an hour.
export const X2_CODE_WAIT = 'כבר נשלחו כמה קודים בשעה האחרונה. אפשר לבקש קוד חדש בעוד שעה לכל היותר, בכפתור "לשלוח קוד חדש".';

// "יש לי שאלה"
export const X2_ASK = `בשמחה. מה השאלה? ${VOICE_LINE}`;
// "לא מעוניינים" / "הסר" by the stage (Diva 24.12.2026 09:27–09:28, word for word; it overrides the earlier rule):
//   a lead before payment → asked first. The reminders stop at once, also with no answer (x2-entry.js optout_ask_at);
//     "כן, להפסיק" → X2_OPTED_OUT and no more messages; "לא, להמשיך" → back where the lead stopped, the reminders too.
//   a paying client (the first 30 days and a renewing subscription) → never removed (the site is run with Lizi here):
//     X2_OPTOUT_PAID; "כן, לכתוב לדיוה" → X2_OPTOUT_WRITE, the next message goes to Diva; "לא, להמשיך" → back.
export const X2_OPTOUT_ASK = 'אני מבינה שאולי זה לא מתאים לכם כרגע. להפסיק לשלוח לכם הודעות ותזכורות?';
export const X2_OPTOUT_ASK_BUTTONS = [{ id: 'x2:optyes', title: 'כן, להפסיק' }, { id: 'x2:optno', title: 'לא, להמשיך' }];
export const X2_OPTED_OUT = 'קיבלתי, לא תקבלו ממני יותר הודעות. יום טוב!';
export const X2_OPTOUT_PAID = 'מכיוון שאתם במנוי פעיל, אני לא יכולה להסיר אתכם מההודעות, כי ניהול האתר שלכם נעשה מולי כאן בוואטסאפ. רוצים לכתוב לדיוה למה ביקשתם להסיר?';
export const X2_OPTOUT_PAID_BUTTONS = [{ id: 'x2o:diva', title: 'כן, לכתוב לדיוה' }, { id: 'x2o:back', title: 'לא, להמשיך' }];
export const X2_OPTOUT_WRITE = 'כתבו לי כאן בהודעה אחת, ואעביר לדיוה.';

// "להתחיל מחדש בהמשך" on the last purge warning: no script of Diva's for it —
// a short confirmation and how to come back, no question and no buttons. "קוד
// חדש" works before the purge (the link + a code) and after it (the welcome + a code).
// [חדש 2] (flowchart stage 4).
export const X2_LATER = 'בסדר גמור. מה שמילאתם יימחק במועד שכתבתי. כשתרצו לחזור, שלחו לי הודעה כאן ואתחיל אתכם מחדש.';

// "להאריך ב-3 ימים" on the last purge warning (decisions 02.12: once per lead,
// a daily reminder in the three days, then the warning without the button).
// No script of Diva's for the answers: the voice of her purge warnings.
// keepUntil = 'YYYY-MM-DD' from Booster, the last day the order is kept.
export function x2Extended({ keepUntil, link }) {
  const until = keepUntil ? ymdDayText(keepUntil) : null;
  return [
    `בכיף, הארכתי ב-3 ימים. ההזמנה של האתר שמורה ${until ? `עד ${until}` : 'עוד 3 ימים'}, ועד אז אשלח לכם תזכורת אחת ביום.`,
    `ממשיכים מאיפה שעצרתם: ${link}`,
    'להשלים עכשיו?',
  ].join('\n');
}
export function x2ExtendUsed({ link }) {
  return [
    'ההארכה של 3 הימים כבר נוצלה, ואי אפשר להאריך שוב.',
    `רוצים להשלים היום? ${link}`,
    'ואם לא עכשיו, תמיד אפשר להתחיל תהליך חדש, בהודעה אליי כאן. מה מתאים לכם?',
  ].join('\n');
}

// ── Booster's daily board and status messages (E1b, spec §9) ────────────────
// The free text Lizi sends inside the 24-hour window; outside it the approved
// Meta template of the same key goes out (x2-outbox.js). Lists are bullet lines.
const OPT_OUT_LINE = 'לא רוצים לקבל עוד הודעות? כתבו "הסר".';
const bullets = (items, current = null) => items.map((s, i) => (i + 1 === current ? `• *${s}*` : `• ${s}`)).join('\n');
const hi = (name) => (name ? `שלום ${name}, כאן ליזי.` : 'שלום, כאן ליזי.');
const biz = (b) => b || 'העסק שלכם';
// The add-on messages greet by the first name only, without "כאן ליזי" (Booster's render()).
const firstName = (n) => String(n ?? '').trim().split(/\s+/)[0];
const hello = (n) => (firstName(n) ? `שלום ${firstName(n)}` : 'שלום');
// "49 ₪ + מע"מ" — a whole sum before VAT.
export const addonPrice = (n) => `${Number(n).toLocaleString('en-US')} ₪ + מע"מ`;
// "14.2.2027" — a pack's last day (ISO from Booster), Israel time. null when it is not a date.
export function ilDate(iso) {
  const d = new Date(iso ?? '');
  if (!iso || Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', year: 'numeric' }).replace(/\//g, '.');
}
const leftItems = (missing) => (missing?.length ? missing : ['רק התשלום']);
export const priceText = (n) => `${n} ₪ + מע"מ`;
export const sketchLink = (url, n) => `${String(url ?? '').replace(/\/+$/, '')}/variation-${n}`;

export const X2_BUTTONS = {
  start: { id: 'x2:start', title: 'להשלים עכשיו' },
  resume: { id: 'x2:start', title: 'להמשיך להזמנה' },
  today: { id: 'x2:start', title: 'להשלים היום' },
  question: { id: 'x2:question', title: 'יש לי שאלה' },
  optOut: { id: 'x2:optout', title: 'לא מעוניינים' },
  later: { id: 'x2:later', title: 'להתחיל מחדש בהמשך' },
  extend: { id: 'x2:extend', title: 'להאריך ב-3 ימים' },
  sendPayLink: { id: 'x2:paylink', title: 'כן, לשלוח קישור' },
  // [תרשים 23.12 14:35] buttons of the approved flowchart (tester 4b #21, #27), titles word for word from it:
  // "לתקן תשובה" under "מוכן לתשלום" (stage 5) → the questionnaire link and a code, as "לשלוח קוד חדש";
  // "לא עכשיו" under an add-on's payment link (stage 17) → "בסדר גמור. אני כאן אם תצטרכו משהו."
  fixAnswer: { id: 'x2:fix', title: 'לתקן תשובה' },
  payLater: { id: 'x2a:later', title: 'לא עכשיו' },
  noThanks: { id: 'x2p:no', title: 'לא, מחכים לסקיצות' },
  addMaterials: { id: 'x2p:add', title: 'שליחת חומרים' },
  // After payment, before the sketches start (16.12): the client confirms in WhatsApp.
  confirmStart: { id: 'x2p:go', title: 'מאושר, נצא לדרך' },
  addMore: { id: 'x2p:more', title: 'רוצים להוסיף משהו' },
  // "הסקיצות מוכנות" in Diva's wording of 22.12 16:46: the choice, or a third sketch — no changes before a choice.
  sketch1: { id: 'x2s:1', title: 'סקיצה 1' },
  sketch2: { id: 'x2s:2', title: 'סקיצה 2' },
  sketchExtra: { id: 'x2s:extra', title: 'סקיצה נוספת ב-99 ₪' },
  // The third (paid) sketch is ready (spec 2026-12-23 §6): a choice of three, no "סקיצה נוספת" button.
  sketch3: { id: 'x2s:3', title: 'סקיצה 3' },
  // The titles of the template Meta approved before 22.12 (x2_sketches_ready): same ids, still arrive from old messages.
  sketch1Old: { id: 'x2s:1', title: 'בוחרים בסקיצה 1' },
  sketch2Old: { id: 'x2s:2', title: 'בוחרים בסקיצה 2' },
  sketchNotes: { id: 'x2s:notes', title: 'רוצים תיקונים' },
  // After the choice (spec 2026-12-16 §6): Diva's "הכל מושלם, אוהבים ככה" without its comma — 20 characters at most.
  sketchOk: { id: 'x2s:ok', title: 'הכל מושלם אוהבים ככה' },
  sketchFix: { id: 'x2s:fix', title: 'יש לי תיקונים' },
  // Flowchart stage 10: the notes come back as a list with the round number before they go to Booster.
  sketchSend: { id: 'x2s:send', title: 'כן, לשלוח' },
  sketchRelist: { id: 'x2s:relist', title: 'לתקן את הרשימה' },
  publish: { id: 'x2c:publish', title: 'כן, לפרסם' },
  changeNotes: { id: 'x2c:notes', title: 'יש הערות' },
  liveOk: { id: 'x2c:ok', title: 'מאושר' },
  liveNote: { id: 'x2c:note', title: 'יש הערה' },
  // The flowchart of 23.12, stages 13 and 18 (Booster's x2_site_ready / x2_site_live / x2_charge_failed).
  siteUp: { id: 'x2w:up', title: 'כן, להעלות' },
  updateRequest: { id: 'x2m:request', title: 'בקשת עדכון' },
  chargeUpdate: { id: 'x2f:update', title: 'לעדכן עכשיו' },
  // Under a request update (Booster's x2_request_received / x2_request_started): the same pair as after Lizi's own yes.
  menu: { id: 'x2m:menu', title: 'תפריט ראשי' },
  allGood: { id: 'x2m:ok', title: 'הכל בסדר' },
  // The three choices when the month's requests do not cover the list (fixed titles for the templates; the free
  // text's own titles say how many, shortButtons below). The ids are the ones of Lizi's own quota message.
  shortPart: { id: 'x2r:part', title: 'רק הראשונים' },
  shortPartOne: { id: 'x2r:part', title: 'רק הראשון' },
  shortPack: { id: 'x2r:pack', title: 'להוסיף 5 עדכונים' },
  shortPackYes: { id: 'x2r:pack', title: 'כן, להוסיף' },
  shortWait: { id: 'x2r:wait', title: 'לחכות לחודש הבא' },
};
// "יש לי תיקונים" here is its own id (x2w:fix): not the sketch's x2s:fix, whose notes go to Booster's sketch.
export const X2_SITE_FIX = { id: 'x2w:fix', title: 'יש לי תיקונים' };
export const X2_SITE_BUTTONS = [X2_BUTTONS.siteUp, X2_SITE_FIX];
export const X2_CHARGE_BUTTONS = [X2_BUTTONS.chargeUpdate, { id: 'x2m:question', title: 'יש לי שאלה' }];

// ── After payment: the summary, additions, and the confirm (16.12) ───────────
// Booster holds the sketch task until the client confirms in WhatsApp. Diva's
// wording of 16.12 (17:42): no day and no hour anywhere — "48 שעות" only.
// p.summary is one line from Booster (parts joined by ' · ').
export function x2PaidConfirm(p) {
  return [
    hi(p.name),
    'התשלום התקבל, תודה!',
    `זה מה שיש לי על ${biz(p.business)}:`,
    String(p.summary ?? '').trim(),
    'רוצים להוסיף משהו לפני שמתחילים את הסקיצות? אפשר לכתוב או להקליט הודעה קולית.',
    'כשתאשרו, שתי הסקיצות יהיו מוכנות תוך 48 שעות מרגע אישורכם, ותקבלו כאן הודעת עדכון.',
  ].join('\n');
}
// "רוצים להוסיף משהו": the free answer goes to the lead in Booster.
export const X2_CONFIRM_ADD_PROMPT = `בשמחה, מה להוסיף? ${VOICE_LINE}`;
// After each addition.
export const X2_CONFIRM_ADDED = 'הוספתי, תודה. עוד משהו, או שמתחילים את הסקיצות?';
// After the confirm (Diva 16.12: no day, no hour). A second confirm, after the
// work already started: no script of hers — the same promise of an update.
// [חדש 33] (flowchart stage 8, approved 23.12 22:12), with "שליחת חומרים" (X2_BUTTONS.addMaterials).
export const X2_CONFIRM_STARTED = 'מעולה, מתחילים את הסקיצות! שתי הסקיצות יגיעו לכאן עד 48 שעות, בימי עסקים.';
export const X2_CONFIRM_ALREADY = 'העבודה על הסקיצות כבר התחילה, ותקבלו כאן הודעת עדכון כשהן מוכנות.';
// An addition or the confirm Booster did not save yet (Diva 22.12 19:13, word for word).
export const X2_CONFIRM_PENDING = 'קיבלתי, תודה! אני רק מוודאת שזה נרשם אצלנו, ואעדכן אתכם כאן ממש בקרוב.';

// key → (params) => text. params: { name, business, missing[], later[], link,
// pay_url, package_name, price, date, days_left, due, url, title, variant }
export const X2_FREE_TEXT = {
  x2_materials_daily: (p) => [
    p.variant === 2
      ? `${hi(p.name)} השאלון של ${biz(p.business)} כמעט מוכן. נשאר להשלים:`
      : `${hi(p.name)} כדי להתקדם לאתר של ${biz(p.business)} חסרים עוד:`,
    bullets(p.missing),
    `כשהכל מלא עוברים לתשלום, ומשם מתחילה העבודה על הסקיצות: ${p.link}`,
    'להשלים עכשיו?',
    OPT_OUT_LINE,
  ].join('\n'),
  x2_pay_reminder: (p) => [
    `${hi(p.name)} כל החומרים לאתר של ${biz(p.business)} מוכנים ומחכים. העבודה על שתי הסקיצות מתחילה מיד אחרי התשלום: ${p.pay_url}`,
    'להשלים עכשיו?',
    OPT_OUT_LINE,
  ].join('\n'),
  x2_purge_d7: (p) => [
    `${hi(p.name)} ההזמנה של האתר ל${biz(p.business)} שמורה עד ${p.date}, ואחרי זה תימחק.`,
    'מה נשאר:',
    bullets(leftItems(p.missing)),
    `להמשיך מאיפה שעצרתם? ${p.link}`,
    OPT_OUT_LINE,
  ].join('\n'),
  x2_purge_d5: (p) => [
    `${p.name ? `שלום ${p.name},` : 'שלום,'} נשארו ${p.days_left ?? 5} ימים. ב-${p.date} התשובות והקבצים ששלחתם על ${biz(p.business)} יימחקו.`,
    'מה נשאר:',
    bullets(leftItems(p.missing)),
    `כדי לשמור אותם, משלימים כאן: ${p.link}`,
    'להמשיך עכשיו?',
    OPT_OUT_LINE,
  ].join('\n'),
  x2_purge_d1: (p) => [
    `${hi(p.name)} מחר התהליך שהתחלתם יימחק כולו: התשובות, הקבצים והפרטים שמסרתם על ${biz(p.business)}. אחרי זה לא תקבלו ממני עוד הודעות.`,
    `רוצים להשלים היום? ${p.link}`,
    'ואם לא עכשיו, תמיד אפשר להתחיל תהליך חדש, בהודעה אליי כאן. מה מתאים לכם?',
  ].join('\n'),
  x2_materials_done: (p) => [
    hi(p.name),
    `מעולה, יש את כל מה שצריך לאתר של ${biz(p.business)}. נשאר רק התשלום הראשון: ${priceText(p.price)} לחודש, בלי התחייבות.`,
    'לשלוח קישור לתשלום?',
  ].join('\n'),
  x2_paid: (p) => (p.confirm === true ? x2PaidConfirm(p) : [
    hi(p.name),
    `התשלום התקבל, תודה. שתי הסקיצות של ${biz(p.business)} יגיעו לכאן עד ${p.due}.`,
    'רוצים להוסיף משהו בינתיים?',
  ].join('\n')),
  // p.url = the root of the temporary address (the chooser page); the two sketches are its /variation-1 and /variation-2.
  // Diva's wording of 22.12 16:46, word for word (no greeting line in it).
  x2_sketches_ready: (p) => [
    `שתי הסקיצות של ${biz(p.business)} מוכנות!`,
    '',
    `סקיצה 1: ${sketchLink(p.url, 1)}`,
    `סקיצה 2: ${sketchLink(p.url, 2)}`,
    '',
    'בחרו את הסקיצה שהסגנון שלה הכי קרוב אליכם. היא לא סופית: אחרי הבחירה נדייק אותה יחד, עם עד 3 סבבי תיקונים.',
    '',
    'במידה ואף אחת מהן לא מדברת אליכם, אפשר להזמין סקיצה נוספת ב-99 ₪ + מע"מ, בתשלום חד-פעמי.',
  ].join('\n'),
  // The paid third sketch is ready (Booster's x2_sketch3_ready, spec 2026-12-23 §6): the same root, /variation-1..3.
  // Proposed wording, waiting for Diva's approval.
  x2_sketch3_ready: (p) => [
    `הסקיצה הנוספת של ${biz(p.business)} מוכנה!`,
    '',
    `סקיצה 1: ${sketchLink(p.url, 1)}`,
    `סקיצה 2: ${sketchLink(p.url, 2)}`,
    `סקיצה 3: ${sketchLink(p.url, 3)}`,
    '',
    'בחרו את הסקיצה שהסגנון שלה הכי קרוב אליכם. אחרי הבחירה נדייק אותה יחד, עם עד 3 סבבי תיקונים.',
  ].join('\n'),
  x2_change_ready: (p) => [
    hi(p.name),
    `השינוי "${p.title}" מוכן. כך הוא ייראה: ${p.url}`,
    'לפרסם באתר?',
  ].join('\n'),
  x2_change_live: (p) => [
    hi(p.name),
    `השינוי "${p.title}" עלה לאתר: ${p.url}`,
    'הכל נראה טוב? אנא אשרו.',
  ].join('\n'),
  // A change request the client sent (from Lizi or the personal area), after Booster sorted it (x2-request-updates.ts):
  // state 'queued' (units it counts as, left = requests left this month after it), 'short' (more than what is left:
  // the three choices of Lizi's own quota message), 'review' (Diva looks at it first).
  x2_request_received: (p) => {
    const got = `${hi(p.name)}\nקיבלתי את הבקשה לאתר של ${biz(p.business)}`;
    if (p.state === 'short') return `${got}.\n${shortText(Number(p.units), Number(p.left))}`;
    if (p.state === 'review') return `${got}. דיוה עוברת עליה קודם, ואעדכן אתכם כשהעבודה עליה מתחילה.\nצריך עוד משהו?`;
    return [
      `${got}, והיא בתור לעבודה.`,
      `היא נספרת בתור ${unitsText(p.units)}. ${leftText(p.left)}`,
      'כשהשינוי יעלה לאתר אשלח לכם הודעה. צריך עוד משהו?',
    ].join('\n');
  },
  x2_request_started: (p) => [
    hi(p.name),
    `העבודה על הבקשה לאתר של ${biz(p.business)} התחילה. כשהשינוי יעלה לאתר אשלח לכם הודעה עם קישור.`,
    'צריך עוד משהו?',
  ].join('\n'),
  // An add-on the client said "כן, להוסיף" to (Booster 208b5dc7, render() in lib/express/x2-messages.ts): the one-time
  // Morning link, then "paid". Diva's approved wording (17.12), word for word; no buttons, the voice line at the end.
  x2_addon_pay: (p) => [
    `${hello(p.name)}, הנה הקישור לתשלום על ${String(p.addon).trim()}:`,
    String(p.link).trim(),
    `הסכום: ${addonPrice(p.price)}${p.yearly ? ' לשנה' : ', תשלום חד-פעמי'}.`,
    p.pack ? `5 העדכונים לניצול תוך ${PACK_DAYS} יום מרגע התשלום. ברגע שהתשלום עובר, החבילה מתרחבת.`
      : extraSketch(p) ? EXTRA_SKETCH_BACK
        : 'מיד אחרי התשלום מתחילים לעבוד על זה.',
    // A third sketch goes out with "סקיצה 1" · "סקיצה 2" (x2-outbox.js): a choice, so no voice line.
    ...(extraSketch(p) && !p.pack ? [] : [VOICE_LINE]),
  ].join('\n'),
  x2_addon_paid: (p) => (p.pack
    ? [
      'התשלום התקבל, תודה! החבילה הורחבה ב-5 עדכונים נוספים.',
      `הם לניצול תוך ${PACK_DAYS} יום מרגע התשלום, עד ${ilDate(p.until)}. עדכון שלא נוצל עד אז לא נשמר.`,
      'אפשר לשלוח בקשה חדשה כבר עכשיו.',
      VOICE_LINE,
    ]
    // A third sketch (addon_key extra_sketch): the direction question; the next message goes to Booster (x2-sketch.js).
    : extraSketch(p) ? [SKETCH_DIRECTION_ASK, VOICE_LINE]
      : [`התשלום על ${String(p.addon).trim()} התקבל, תודה! מתחילים לעבוד על זה, ואעדכן כשזה באתר.`, VOICE_LINE]).join('\n'),
  // Booster 2931ce9b (lib/express/x2-lizi-events.ts): the wordings document of 23.12, approved with the flowchart.
  // [חדש 18] Diva's "האתר מוכן — לשלוח ללקוח" with the preview link.
  x2_site_ready: (p) => `האתר של ${biz(p.business)} מוכן: ${p.url}. להעלות אותו לאוויר?`,
  // [חדש 19] the lead reached x2_live, with the site's address.
  x2_site_live: (p) => `מזל טוב, האתר של ${biz(p.business)} באוויר: ${p.url}. מעכשיו יש לכם עד 10 עדכונים בחודש, ומבקשים אותם כאן.`,
  // [חדש 23] as extended in the document (the recommended option): the last message of the process, no buttons.
  x2_refund_done: () => 'ההחזר בוצע, והכסף חוזר לאמצעי התשלום שבו שילמתם. המנוי בוטל, ולא יהיו חיובים נוספים. תודה שניסיתם אותנו!',
  // Stage 18 [failed]: with Booster's link and last day when it sends them; without, the sentence without them.
  x2_charge_failed: (p) => (p.link && p.date
    ? `החיוב החודשי של ${biz(p.business)} לא עבר. כדי שהאתר יישאר באוויר צריך לעדכן אמצעי תשלום עד ${p.date}: ${p.link}. לעדכן עכשיו?`
    : `החיוב החודשי של ${biz(p.business)} לא עבר. כדי שהאתר יישאר באוויר צריך לעדכן אמצעי תשלום. לעדכן עכשיו?`),
  // [חדש 42] Diva tapped "עניתי": the stage line comes from x2-outbox.js (p.stage_text).
  x2_diva_answered: (p) => [X2_DIVA_ANSWERED, p.stage_text].filter(Boolean).join('\n'),
};

// The payment link of a third sketch (spec 2026-12-23 §6; Booster sends addon_key): the way back to sketches 1 and 2.
// Proposed wording, waiting for Diva's approval.
export const extraSketch = (p) => p?.addon_key === 'extra_sketch';
export const EXTRA_SKETCH_BACK = 'התחרטתם? אפשר עדיין לבחור באחת משתי הסקיצות.';
// After its payment: the direction question [חדש 35] with "להתחיל בלי הערות", and [חדש 36] once Booster kept the
// direction (flowchart stage 11, approved 23.12 22:12). The button's title is the direction itself (handler.js reads the
// message after the question as the direction).
export const SKETCH_DIRECTION_ASK = 'התשלום התקבל, תודה! מה תרצו לראות בסקיצה השלישית? כתבו לי כאן, למשל צבעים, סגנון או אתר שאהבתם.';
export const SKETCH_DIRECTION_DONE = 'מעולה, מתחילים. הסקיצה השלישית תגיע לכאן עד 48 שעות, בימי עסקים.';
export const SKETCH_NO_NOTES = { id: 'x2x:nonotes', title: 'להתחיל בלי הערות' };

// "בקשה אחת" / "3 בקשות" — a request's size, and what is left of the month (also the template params).
export const unitsText = (n) => (Number(n) === 1 ? 'בקשה אחת' : `${Number(n)} בקשות`);
function leftText(n) {
  const l = Math.max(0, Number(n) || 0);
  if (l === 0) return 'הבקשות של החודש נוצלו.';
  return l === 1 ? 'נשארה לכם החודש עוד בקשה אחת.' : `נשארו לכם החודש עוד ${l} בקשות.`;
}

// ── Quota: the list needs more than what is left this month ─────────────────
// x2_request_short (spec §9) / quota (Diva's script, without the renewal date
// the bot does not know). Lizi's own count (agents/client.js) and Booster's
// "received, short" update (x2_request_received above) say it the same way.
export const CHANGES_PER_REQUEST = 5;
export const PACK_PRICE = '49 ₪ + מע"מ';
export const SHORT_MARK = 'מה מתאים לכם?';
export const NONE_MARK = 'העדכונים של החודש נוצלו';
export const PACK_DAYS = 60;
// The first choice says what is left in fact (Diva 16.12): "השינוי הראשון" / "2 השינויים הראשונים" — the part that
// opens now is that many changes from the top of the list (agents/client.js).
export const firstChanges = (left) => (left === 1 ? 'השינוי הראשון' : `${left} השינויים הראשונים`);

export function shortText(units, left, perMonth = 10) {
  if (left <= 0) {
    return [
      `${perMonth} העדכונים של החודש נוצלו. אפשר להוסיף עכשיו חבילה של 5 עדכונים ב-${PACK_PRICE}, והעדכונים לניצול תוך ${PACK_DAYS} יום מרגע התשלום. להוסיף?`,
    ].join('\n');
  }
  const leftText = left === 1 ? 'ונשארה לכם החודש בקשה אחת' : `ונשארו לכם החודש ${left} בקשות`;
  return [
    `הרשימה נספרת כ-${units} בקשות, ${leftText}. ${SHORT_MARK}`,
    `• לבצע עכשיו את ${firstChanges(left)}`,
    `• להוסיף 5 עדכונים ב-${PACK_PRICE}, לניצול תוך ${PACK_DAYS} יום מהתשלום, ולבצע הכל`,
    '• לחכות לחודש הבא',
  ].join('\n');
}

export function shortButtons(left) {
  const pack = { id: 'x2r:pack', title: left <= 0 ? 'כן, להוסיף' : 'להוסיף 5 עדכונים' };
  const wait = { id: 'x2r:wait', title: 'לחכות לחודש הבא' };
  return left <= 0 ? [pack, wait] : [{ id: 'x2r:part', title: left === 1 ? 'רק הראשון' : `רק ${left} הראשונים` }, pack, wait];
}

// ── E2: Lizi's menus and fixed answers ──────────────────────────────────────
// Diva's wording of 02.12 (x2-scripts.js: menu, unknown, status, missing,
// human); spec §10 where her scripts say nothing. WhatsApp limits: a list has
// up to 10 rows, 24 characters a row title and 20 for its button; reply
// buttons up to 3, 20 characters each. No row and no button "לדבר עם דיוה" — ever.
export const MENU_BUTTON = 'בחירה מהתפריט';
// [menu]
export const menuText = (name) => `${name ? `שלום ${name}` : 'שלום'}, כאן ליזי, העוזרת של דיוה אוסט. במה אוכל לעזור?`;

// Main menu of a lead before payment, and of a paying client ([menu]).
export const MENU_PREPAID = [
  { id: 'x2m:status', title: 'מה מצב האתר' },
  { id: 'x2m:resume', title: 'להשלים את השאלון' },
  { id: 'x2m:question', title: 'יש לי שאלה' },
];
export const MENU_PAID = [
  { id: 'x2m:status', title: 'מה מצב האתר' },
  { id: 'x2m:request', title: 'בקשת עדכון' },
  { id: 'x2m:materials', title: 'שליחת חומרים' },
  { id: 'x2m:billing', title: 'חיוב וביטול' },
  { id: 'x2m:question', title: 'יש לי שאלה' },
];
export const MENU_MATERIALS = [
  { id: 'x2m:mat:logo', title: 'לוגו' },
  { id: 'x2m:mat:photos', title: 'תמונות' },
  { id: 'x2m:mat:texts', title: 'טקסטים', description: 'קישור לגוגל דרייב, לגוגל דוקס או PDF' },
  { id: 'x2m:mat:other', title: 'משהו אחר' },
];
export const MENU_BILLING = [
  { id: 'x2m:bill:next', title: 'מתי החיוב הבא' },
  { id: 'x2m:bill:refund', title: 'עד מתי החזר מלא' },
  { id: 'x2m:bill:cancel', title: 'לבטל את המנוי' },
  { id: 'x2m:bill:pack', title: 'חבילת 5 עדכונים' },
];

// Reply buttons under a fixed answer.
export const MENU_BUTTONS = {
  menu: { id: 'x2m:menu', title: 'תפריט ראשי' },
  request: { id: 'x2m:request', title: 'בקשת עדכון' },
  materials: { id: 'x2m:materials', title: 'שליחת חומרים' },
  allGood: { id: 'x2m:ok', title: 'הכל בסדר' },
  complete: { id: 'x2m:resume', title: 'להשלים עכשיו' },
  question: { id: 'x2m:question', title: 'יש לי שאלה' },
};

// [unknown] — Diva's fixed sentence, then her question.
export const X2_UNKNOWN_MSG = `${X2_UNSURE} רוצים להוסיף פרטים בינתיים?`;
export const X2_UNKNOWN_BUTTONS = [{ id: 'x2u:add', title: 'כן, אוסיף' }, { id: 'x2u:wait', title: 'לא, מחכים' }];
// [human] — only on an explicit wish to talk to Diva.
export const X2_HUMAN_MSG = `${X2_HANDOFF_DIVA} רוצים לכתוב לה על מה מדובר?`;
export const X2_HUMAN_BUTTONS = [{ id: 'x2h:write', title: 'כן, אכתוב' }, { id: 'x2h:no', title: 'לא צריך' }];
// After "כן, אוסיף" / "כן, אכתוב": the next message goes to Diva as it is.
export const X2_WRITE_PROMPT = ['מה להעביר לדיוה?', VOICE_LINE].join('\n');
// After "לא, מחכים" / "לא צריך" / "הכל בסדר": a closing line, nothing more to ask.
export const X2_WAIT_OK = 'בסדר גמור. אני כאן אם תצטרכו משהו.';

// "השלמתי את התשלום" / "שילמתי" before Booster has the payment (Diva 22.12 15:55, approved in the chat).
export const X2_PAY_CHECKING = 'תודה! אני בודקת שהתשלום נקלט, וזה יכול לקחת כמה דקות. ברגע שהוא יאושר אשלח לכם כאן את סיכום הפרטים, ונמשיך משם לסקיצות.';
// Back from the payment, the flowchart of 23.12 (wordings approved 23.12 22:12). [חדש 8]: after the quiet checks at 1
// and 3 minutes (x2-paycheck.js), still not in Booster at 5. "לתשלום" sends the link and a code (as "כן, לשלוח
// קישור": the questionnaire's summary, and from there the payment page); "כבר שילמתי" → [חדש 9].
export const X2_PAY_NOT_FOUND = 'בדקתי כמה פעמים, והתשלום עדיין לא נקלט. ננסה שוב? אם כבר קיבלתם אישור או חשבונית, אל תשלמו שוב. לחצו "כבר שילמתי" ואבדוק את זה.';
export const X2_PAY_NOT_FOUND_BUTTONS = [{ id: 'x2:paylink', title: 'לתשלום' }, { id: 'x2:paidclaim', title: 'כבר שילמתי' }, X2_BUTTONS.question];
// [חדש 9] "כבר שילמתי": Diva gets a line to check it; the summary comes with Booster's "התשלום התקבל".
export const X2_PAY_ALREADY_PAID = 'תודה, אין צורך לשלם שוב. העברתי את זה לדיוה לבדיקה, וברגע שהתשלום יאושר אשלח לכם כאן את סיכום הפרטים.';
// [חדש 10] the check could not be made (Booster / Morning did not answer) — never "לא נקלט".
export const X2_PAY_CHECK_SLOW = 'הבדיקה מתעכבת אצלי. אין צורך לשלם שוב, ואעדכן אתכם כאן ברגע שאדע.';
// [חדש 11] the payment link went out and half an hour later nothing was paid: once, with the buttons of [חדש 8].
export const X2_PAY_LEFT = 'ראיתי שהתשלום עוד לא הושלם. להמשיך מאיפה שעצרתם?';
// "מוכן לתשלום" (stage 5 of the flowchart): send the link · fix an answer · a question.
export const X2_PAY_READY_BUTTONS = [X2_BUTTONS.sendPayLink, X2_BUTTONS.fixAnswer, X2_BUTTONS.question];
// The client says they paid while Booster waits for the confirm: the closing lines of x2PaidConfirm, Diva's 16.12 wording.
export const X2_PAID_CONFIRM_AGAIN = [
  'התשלום התקבל, תודה!',
  'רוצים להוסיף משהו לפני שמתחילים את הסקיצות? אפשר לכתוב או להקליט הודעה קולית.',
  'כשתאשרו, שתי הסקיצות יהיו מוכנות תוך 48 שעות מרגע אישורכם, ותקבלו כאן הודעת עדכון.',
].join('\n');

// "השלמתי את התשלום", "שילמתי", "העברתי תשלום", "התשלום בוצע"… — a claim, never a question about paying, a refund or
// cancelling (those keep their own answers). Lizi never marks anything paid by these words: Booster decides.
const PAID_CLAIM_RE = /שילמ(?:תי|נו)|(?:השלמ|העבר|ביצע|סיימ)(?:תי|נו) (?:את ה)?תשלום|התשלום (?:בוצע|עבר|הושלם|הועבר)|כבר שול?ם|^\s*שולם/;
const NOT_PAID_CLAIM_RE = /החזר|לבטל|ביטול|איך|כמה/;
export const claimsPaid = (text) => {
  const t = String(text ?? '');
  return PAID_CLAIM_RE.test(t) && !NOT_PAID_CLAIM_RE.test(t);
};

// The six stages the client sees (spec §4 "מה הלקוח רואה"), by Booster status.
export const STAGES = ['השאלון והחומרים', 'התשלום', 'הסקיצות בהכנה', 'בחירה ותיקונים', 'בניית האתר', 'האתר באוויר'];
const STAGE_OF = {
  x2_contacted: 1, x2_filling: 1, x2_materials_done: 2, x2_checkout: 2,
  x2_paid: 3, x2_sketching: 3, x2_sketch_review: 3, x2_sketches_sent: 4, x2_revisions: 4,
  x2_building: 5, x2_live: 6,
};
export const stageOf = (status) => STAGE_OF[status] ?? null;

// The questionnaire's required keys (portal src/express/required.ts) in the client's words.
const MISSING_LABEL = {
  phoneVerified: 'כניסה עם הקוד מהוואטסאפ', contactName: 'השם שלכם', email: 'כתובת מייל',
  'consents.privacy': 'אישור מדיניות הפרטיות', 'consents.site_terms': 'אישור התקנון',
  businessName: 'שם העסק', what: 'במה העסק עוסק', pkg: 'בחירת החבילה', sections: 'החלקים באתר',
  pages: 'העמודים באתר', audience: 'למי האתר פונה', where: 'איפה העסק פועל', services: 'השירותים',
  why: 'למה לבחור בכם', theme: 'הסגנון', color: 'הצבעים', lang: 'השפה', contact: 'פרטי ההתקשרות באתר',
};
export function missingLabels(keys = []) {
  const out = [];
  for (const k of keys) {
    const label = MISSING_LABEL[k] ?? 'עוד פרט בשאלון';
    if (!out.includes(label)) out.push(label);
  }
  return out;
}

// Jerusalem time, e.g. "יום שני 7.12 בשעה 14:00".
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
export function dayText(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem', weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return `יום ${DAYS[wd]} ${Number(p.day)}.${Number(p.month)} בשעה ${p.hour}:${p.minute}`;
}
// A calendar day 'YYYY-MM-DD', e.g. "יום שני 7.12" (no hour).
export function ymdDayText(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd ?? ''));
  if (!m) return null;
  const wd = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return `יום ${DAYS[wd]} ${Number(m[3])}.${Number(m[2])}`;
}
export function dateText(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', year: 'numeric' }).format(d);
}

// [status]: the stage, the six stages, what happens now, the question.
function statusLines({ business, stage, now }) {
  return [
    `האתר ${business ? `של ${business}` : 'שלכם'} נמצא עכשיו בשלב ${stage} מתוך 6: ${STAGES[stage - 1]}.`,
    'השלבים:',
    bullets(STAGES, stage), // the current stage in WhatsApp bold, the words as they are
    ...now,
  ];
}

// Before payment: what is missing, as bullet lines ([status] + [missing]).
export function prepaidStatusText({ status, missing = null, business = null, link }) {
  const stage = stageOf(status);
  const now = stage === 1
    ? (missing?.length
      ? ['כדי להתקדם חסרים עוד:', bullets(missingLabels(missing)), 'כשהכל מלא עוברים לתשלום, ומשם מתחילה העבודה על הסקיצות. להשלים עכשיו?']
      : [`מה עוד חסר אפשר לראות בשאלון: ${link}`, 'כשהכל מלא עוברים לתשלום, ומשם מתחילה העבודה על הסקיצות. להשלים עכשיו?'])
    : ['יש את כל מה שצריך. נשאר רק התשלום, ומשם מתחילה העבודה על הסקיצות. צריך עוד משהו?'];
  return statusLines({ business, stage, now }).join('\n');
}

// After payment, from Booster's state for the personal area (x_state). business: the client's name in the portal,
// when the state has no business name (tester 24.12, x2-65: never "האתר שלכם" when the name is known).
const SKETCHES_NOW = 'בחרו את הסקיצה שהסגנון שלה הכי קרוב אליכם. אחרי הבחירה נדייק אותה יחד, עם עד 3 סבבי תיקונים.';
export function paidStatusText(state, { business = null, now: at = Date.now() } = {}) {
  const stage = state.stage ?? stageOf(state.status);
  const q = state.quota;
  const left = q && Number.isFinite(q.requests_month) && Number.isFinite(q.used)
    ? Math.max(0, q.requests_month - q.used) + (q.packs_left ?? 0) : null;
  const now = {
    3: sketchesLate(state, at) ? X2_SKETCHING_LATE : X2_SKETCHING_NOW,
    // The sketches sent, none chosen yet: what is now and what comes next, in Diva's words of "הסקיצות מוכנות".
    4: state.round ? `זה סבב ${state.round} מתוך ${state.rounds_total ?? 3} של תיקונים.`
      : state.status === 'x2_sketches_sent' ? SKETCHES_NOW : null,
    5: 'האתר נבנה לפי הסקיצה שבחרתם, ותקבלו כאן קישור לאישור לפני שהוא עולה.',
    6: left !== null ? `נשארו לכם ${left} בקשות החודש.` : null,
  }[stage];
  return statusLines({ business: state.business_name ?? business ?? null, stage, now: [now, 'צריך עוד משהו?'].filter(Boolean) }).join('\n');
}

export const X2_MATERIALS_PROMPT = {
  logo: ['שלחו לי כאן את הלוגו, כתמונה או כקובץ. מה שולחים?', VOICE_LINE].join('\n'),
  photos: ['שלחו לי כאן את התמונות, כמה שרוצים. כמה תמונות יש?', VOICE_LINE].join('\n'),
  texts: ['שלחו לי כאן קישור לגוגל דרייב, לגוגל דוקס או קובץ PDF. מה שולחים?', VOICE_LINE].join('\n'),
  other: ['מה תרצו לשלוח?', VOICE_LINE].join('\n'),
};
// "שליחת חומרים" while the sketches are in the works (Diva in the chat, 24.12.2026 15:01, "כן, לאשר" — word for word).
export const X2_MATERIALS_SKETCHING = 'אפשר לשלוח לי כאן לוגו, תמונות או טקסטים. הסקיצות כבר בעבודה, ולכן החומרים ייכנסו לאתר אחרי שתבחרו סקיצה.';
// The out row of a materials prompt: the client's next message (a file, a photo, a text) is materials (handler.js).
export const MATERIALS_TYPE = 'x2_materials_ask';
// Diva 24.12 23:50, word for word: materials really kept in Booster while the sketches are in the works (stage 3) —
// in place of SKETCH_FAILED, in that case only.
export const X2_MATERIALS_KEPT = 'קיבלתי ושמרתי את החומרים. הם ייכנסו לאתר אחרי שתבחרו סקיצה.';
export const X2_REQUEST_PROMPT = ['מה לשנות באתר?', VOICE_LINE].join('\n');
// [חדש 20] "בקשת עדכון" (flowchart stage 15, approved 23.12 22:12). X2_REQUEST_PROMPT stays for "יש הערות" / "יש הערה".
export const X2_UPDATE_ASK = 'מה לשנות באתר? כתבו לי כאן, עד 5 שינויים בבקשה.';
// Collecting the request's updates after "בקשת עדכון" (Diva 26.12.2026 16:26, "מאשרת" — word for word; x2-collect.js).
export const X2_COLLECT_GO = { id: 'x2l:go', title: 'להתחיל לעבוד על זה' };
export const X2_COLLECT_MORE = { id: 'x2l:more', title: 'עדכון נוסף' };
export const X2_COLLECT_GOT = 'קיבלתי! יש עדכון נוסף, או להתחיל לעבוד על זה?';
export const X2_COLLECT_GOT_BUTTONS = [X2_COLLECT_MORE, X2_COLLECT_GO];
// The one reminder of an open list nobody tapped (Diva 26.12.2026 23:42, "לאשר את הנוסח" — word for word; x2-followups.js),
// with X2_COLLECT_GOT_BUTTONS.
export const X2_COLLECT_REMIND = 'העדכונים שכתבתם שמורים אצלי. להתחיל לעבוד עליהם?';
export const X2_COLLECT_NEXT = 'מה עוד תרצו לעדכן?';
export const X2_COLLECT_FIVE = 'קיבלתי! הגענו ל-5 שינויים בבקשה הזאת. להתחיל לעבוד עליהם?';
export const X2_COLLECT_FIVE_BUTTONS = [X2_COLLECT_GO];

// "חיוב וביטול", from the same state.
export function nextChargeText({ next_charge_at, next_charge_ils }) {
  return `החיוב הבא: ${dateText(next_charge_at)}, ${priceText(next_charge_ils)}. צריך עוד משהו?`;
}
export function refundText({ refund_until }, now = Date.now()) {
  const open = Date.parse(refund_until) >= now;
  return `${open ? `אפשר לקבל החזר מלא עד ${dateText(refund_until)}.` : `תקופת ההחזר המלא הסתיימה ב-${dateText(refund_until)}.`} צריך עוד משהו?`;
}
