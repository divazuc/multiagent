// Cancelling the subscription in the first 30 days (step E2d; decisions 01.12
// evening; Diva's scripts of 02.12: refund, refund-yes). Off unless LIZI_X2_CANCEL=on.
//
//   the client wants to cancel the subscription ("חיוב וביטול" → "לבטל את
//   המנוי", or in his own words → the agent's cancel_subscription):
//     inside the 30 days from the first payment → Diva's refund script: the
//       subscription is cancelled with a full refund, everything built is
//       deleted, "מאשרים את הביטול?" with two buttons
//     after them, or the date is unknown → to Diva, as before this step
//       (the "not sure" sentence and a line to her)
//   the yes on that question (no model turn) → a line to Diva with TWO separate
//     actions in Morning, both hers by hand: cancel the standing order, refund
//     the transaction. The bot never touches money. Then Diva's refund-yes.
//   "להמשיך עם האתר" → a short closing line, nothing to Diva.
//
// The 30 days: Booster's refund_until (personal-area state) when it gives one,
// else 30 days from paid_at. The full refund is once per client (spec 2026-12-16 §6):
// Booster's refund_used = true (its refund_until then empty) → no window at all, never the
// paid_at fallback; the cancel goes to Diva as a regular one, with "ההחזר כבר נוצל".
import { scriptOf } from './x2-scripts.js';
import { X2_HUMAN_BUTTONS, MENU_BUTTONS, withoutVoiceLine, dateText } from './x2-texts.js';
import { isPlainYes } from './guards.js';

export const cancelOn = (env = process.env) => env.LIZI_X2_CANCEL === 'on';
export const REFUND_DAYS = 30;

// The first payment in the express state. Booster pushes it to the portal as `joined_at` (x2-portal-state.ts
// x2PortalState); `paid_at` is only on Booster's own status (x2-menus.js) — without this, the [cancel] question after the
// 30 days never went out on live (task 46f0a9d8).
export const paidAtOf = (state) => state?.paid_at ?? state?.joined_at ?? null;

// The last moment of the full refund (ISO), or null when the state cannot tell.
export function refundUntil(state) {
  if (state?.refund_used === true) return null;
  // Booster's status alone (the portal has no state, x2-menus.js): whether the refund was used is not known — never a
  // window from paid_at; the cancel and the refund questions go to Diva.
  if (state?.source === 'booster') return null;
  if (state?.refund_until && !Number.isNaN(Date.parse(state.refund_until))) return new Date(state.refund_until).toISOString();
  const paidAt = paidAtOf(state);
  if (paidAt && !Number.isNaN(Date.parse(paidAt))) {
    return new Date(Date.parse(paidAt) + REFUND_DAYS * 24 * 3600 * 1000).toISOString();
  }
  return null;
}
// true inside the window, false after it, null unknown.
export function inRefundWindow(until, now = Date.now()) {
  if (!until || Number.isNaN(Date.parse(until))) return null;
  return now <= Date.parse(until);
}

// Diva's scripts; a choice goes out without the voice line (Diva 06.12).
export const REFUND_TEXT = withoutVoiceLine(scriptOf('refund').text);
export const REFUND_BUTTONS = [
  { id: 'x2x:yes', title: scriptOf('refund').buttons[0] }, // כן, לבטל ולקבל החזר
  { id: 'x2x:no', title: scriptOf('refund').buttons[1] },  // להמשיך עם האתר
];
// After "כן, לבטל ולקבל החזר" — Diva's wording of 23.12 22:10 (14 days, as in 7.2 of the terms); no question, no buttons.
export const REFUND_YES_TEXT = withoutVoiceLine(scriptOf('refund-yes').text);
export const REFUND_YES_BUTTONS = null;

// Not entitled to the refund (after the 30 days, or the refund already used; Diva 23.12 22:08):
// Diva's [cancel] question with the end of the paid period, "כן, לבטל" · "להמשיך עם האתר".
export const CANCEL_BUTTONS = [
  { id: 'x2x:yes', title: scriptOf('cancel').buttons[0] }, // כן, לבטל
  { id: 'x2x:no', title: scriptOf('cancel').buttons[1] },  // להמשיך עם האתר
];
const fill = (text, date) => withoutVoiceLine(text).replace('[תאריך]', date).replace('{תאריך}', date);
export const CANCEL_SCRIPT = withoutVoiceLine(scriptOf('cancel').text); // with its [תאריך]
export const cancelText = (until) => fill(CANCEL_SCRIPT, dateText(until));
// After "כן, לבטל" — Diva's wording of 23.12 22:10.
export const CANCEL_DONE_SCRIPT = 'בקשת הביטול התקבלה, ולא יהיו חיובים נוספים בהוראת הקבע. המנוי שלכם פעיל עד {תאריך}, סוף התקופה ששילמתם עליה, והאתר נשאר באוויר עד אז.';
export const cancelDoneText = (until) => fill(CANCEL_DONE_SCRIPT, dateText(until));

// The last day the site stays up after a cancel without a refund (Diva 23.12 22:10):
// the end of the period paid for, by the day of the first payment (terms 5.5) — the day
// before the next monthly charge. Who joined on the 29th–31st is charged on the 28th
// (terms 5.6) and gets the days between the 28th and the joining day on top.
// A charge day counts as charged. Israel dates; null when paid_at is unknown.
const IL = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' });
const ilDay = (ms) => { const [y, m, d] = IL.format(new Date(ms)).split('-').map(Number); return { y, m, d }; };
export function paidThrough(paidAt, now = Date.now()) {
  if (!paidAt || Number.isNaN(Date.parse(paidAt))) return null;
  const joined = ilDay(Date.parse(paidAt)).d;
  const chargeDay = Math.min(joined, 28);
  const today = ilDay(now);
  // The next charge: the charge day strictly after today.
  let y = today.y; let m = today.m;
  if (today.d >= chargeDay) { m += 1; if (m > 12) { m = 1; y += 1; } }
  const extra = joined - chargeDay; // 0, or 1–3 days of the 5.6 bonus
  const last = new Date(Date.UTC(y, m - 1, chargeDay - 1 + extra, 12)); // noon UTC = the same Israel day
  return last.toISOString().slice(0, 10);
}

// The bot's last message was the [cancel] question (no refund).
export const askedCancel = (lastText) => /לבטל את המנוי\?/.test(lastText ?? '') && /סוף התקופה ששולמה/.test(lastText ?? '');
// No script for "להמשיך עם האתר": a closing line in the scripts' voice.
export const KEEP_TEXT = 'מעולה, האתר ממשיך כרגיל. צריך עוד משהו?';
export const KEEP_BUTTONS = [MENU_BUTTONS.menu, MENU_BUTTONS.allGood];

// The client asks about the refund after using it once: the facts of Diva's [rejoin] script, no question of its own.
export const REFUND_USED_TEXT = `${scriptOf('rejoin').text.split('\n').find((l) => l.includes('פעם אחת בלבד')).replace(/^•\s*/, '')} צריך עוד משהו?`;

// The bot's last message was the refund question (also after a shadow-week edit
// that kept its question).
export const askedRefund = (lastText) => /החזר מלא/.test(lastText ?? '') && /לבטל|הביטול/.test(lastText ?? '') && /\?/.test(lastText ?? '');

// Hebrew has no \b: a word ends at the text's end or at a non-Hebrew character.
const END = '(?=$|[^\\u0590-\\u05FF])';
const KEEP = new RegExp(`להמשיך|להישאר|לא לבטל|^\\s*(לא|רגע|עוד לא)${END}|טעות|התחרטתי`);
export const keepsSite = (message) => KEEP.test(String(message ?? '').trim());
// A wish to cancel the subscription or to get the money back, in the client's own words (task 15d8f57f: while the
// summary waits for the confirm, "אני רוצה לבטל את המנוי" was recorded as an addition). A cancel word alone is not
// enough — the site's content has cancels too ("תבטלו את התמונה השנייה", "בלי ביטול תורים באתר", "מדיניות הביטולים"):
// the money back; or a cancel word with the subscription / the order / everything; or a cancel word with nothing
// after it but "לי", "את זה", "בבקשה" (a bare "אני רוצה לבטל" — in doubt, the cancel question, never a silent addition).
const H = '\\u0590-\\u05FF';
const CANCEL_WORD = new RegExp(`(?:^|[^${H}])[וש]?(?:לבטל|תבטלו|תבטלי|תבטל|בטלו|בטלי|מבטל|מבטלת|מבטלים|אבטל|נבטל|ביטול)(?=$|[^${H}])`);
const CANCEL_WHAT = /מנוי|הזמנה|ההזמנה|העסקה|החבילה|ההתקשרות|ההרשמה|הוראת הקבע|את הכל|את הכול|הכל$|הכול$|את האתר[\s.!?]*$/;
const CANCEL_BARE = new RegExp(`(?:לבטל|תבטלו|תבטלי|תבטל|בטלו|בטלי|ביטול)(?:\\s+(?:לי|לנו|את זה|זה|הכל|הכול|בבקשה|אותו|אותה|עכשיו|מיד))*[\\s.!?,🙏]*$`);
const MONEY_BACK = /החזר כספי|החזר מלא|לקבל החזר|רוצה החזר|רוצים החזר|את הכסף|הכסף בחזרה|כסף בחזרה|תחזירו לי|תחזירי לי|להחזיר לי|להחזיר לנו|זיכוי/;
export function wantsToCancel(message) {
  const t = String(message ?? '').trim();
  if (!t) return false;
  if (MONEY_BACK.test(t)) return true;
  return CANCEL_WORD.test(t) && (CANCEL_WHAT.test(t) || CANCEL_BARE.test(t));
}

export function confirmsRefund(message) {
  const t = String(message ?? '').trim();
  if (!t || keepsSite(t)) return false;
  return t === REFUND_BUTTONS[0].title || t === CANCEL_BUTTONS[0].title || isPlainYes(t) || new RegExp(`^(לבטל|תבטלי|בטלי)${END}`).test(t);
}

// The line to Diva after the client's yes: two separate actions, both hers.
export function refundLine(who, { until, paidAt = null, business = null, now = Date.now() } = {}) {
  const late = inRefundWindow(until, now) === false;
  return [
    `${who}${business ? ` (${business})` : ''}: אישר/ה ביטול המנוי עם החזר מלא, בתוך 30 הימים הראשונים.`,
    'שתי פעולות נפרדות אצלך במורנינג (הבוט לא נוגע בכסף):',
    '1. לבטל את הוראת הקבע (בתפריט של ההוראה).',
    '2. לזכות את העסקה (עסקאות ← ביטול עסקה).',
    [paidAt && dateText(paidAt) ? `תשלום ראשון: ${dateText(paidAt)}` : null, until ? `החזר מלא עד: ${dateText(until)}` : null].filter(Boolean).join(' · '),
    late ? `⚠️ האישור הגיע אחרי סוף תקופת ההחזר (${dateText(until)}). ללקוח נאמר שהבקשה עברה אלייך, בלי הבטחה להחזר.` : null,
    !until ? '⚠️ ליזי לא יודעת אם הלקוח/ה עדיין בתוך 30 הימים או אם ההחזר כבר נוצל. כדאי לבדוק לפני ההחזר.' : null,
    'הלקוח/ה קיבל/ה: "החזר מלא על דמי המנוי יבוצע בתוך 14 יום... האתר יורד מהאוויר עם הביטול". אחרי ההחזר: לשלוח לו/ה הודעה, ולמחוק את מה שנבנה.',
  ].filter(Boolean).join('\n');
}

// The line to Diva after "כן, לבטל" without a refund: one action, hers.
export function cancelLine(who, { until, paidAt = null, business = null, used = false } = {}) {
  const extra = paidAt ? ilDay(Date.parse(paidAt)).d - 28 : 0;
  return [
    `${who}${business ? ` (${business})` : ''}: אישר/ה ביטול המנוי, בלי החזר (${used ? 'ההחזר המלא כבר נוצל בהצטרפות קודמת' : 'אחרי 30 הימים הראשונים'}).`,
    'פעולה אחת אצלך במורנינג (הבוט לא נוגע בכסף): לבטל את הוראת הקבע, כך שלא יהיו חיובים נוספים.',
    [paidAt && dateText(paidAt) ? `תשלום ראשון: ${dateText(paidAt)}` : null, `האתר באוויר עד: ${dateText(until)}${extra > 0 ? ` (כולל ${extra} ימי הטבה, סעיף 5.6)` : ''}`].filter(Boolean).join(' · '),
    `הלקוח/ה קיבל/ה: "לא יהיו חיובים נוספים בהוראת הקבע. המנוי שלכם פעיל עד ${dateText(until)}". אחרי התאריך: להוריד את האתר.`,
  ].join('\n');
}

// "כמה אקבל בחזרה?" / "מתי יחזור הכסף?" / "האם מקבלים החזר?" in the middle of the cancel confirmation (tester x2-74
// turn 4, 24.12): a fixed answer, no model. Only facts and wordings already approved — the refund script, refund-yes
// (14 days, terms 7.2), the menu's "עד מתי החזר מלא" and the [rejoin] once-per-client line — by the client's real state,
// then the same question with the same buttons. Never an amount or a date that is not known. A state no approved
// wording covers (the window closed while the question waited, or the state cannot be read) → null: Diva answers.
const REFUND_WORD = /החזר|בחזרה|יוחזר|יחזור|מוחזר|להחזיר|תחזירו|זיכוי|יזוכה|לזכות|הכסף/;
const ASKING = /\?|^\s*(?:רגע[\s,]*)?(?:ו?כמה|ו?מתי|ו?האם|ו?איך|תוך כמה|ו?כל ה)|אקבל|נקבל|מקבלים|יחזור|יוחזר|אפשר לקבל/;
export function asksAboutRefund(message) {
  const t = String(message ?? '').trim();
  if (!t || !REFUND_WORD.test(t) || !ASKING.test(t)) return false;
  if (/להמשיך|להישאר|לא לבטל|התחרטתי/.test(t)) return false;
  return t !== REFUND_BUTTONS[0].title && t !== CANCEL_BUTTONS[0].title;
}
// The approved question itself, without facts Lizi put before it on an earlier turn.
const QUESTION_START = [REFUND_TEXT.slice(0, 12), CANCEL_SCRIPT.slice(0, 15)];
export function cancelQuestionOf(text) {
  const t = String(text ?? '');
  const at = Math.max(...QUESTION_START.map((s) => t.lastIndexOf(s)));
  return at > 0 ? t.slice(at) : t;
}
const REFUND_WHEN = withoutVoiceLine(scriptOf('refund-yes').text).match(/החזר מלא על דמי המנוי[^.]*?(?=, ואעדכן|\.)/)[0] + '.';
const REFUND_USED_LINE = REFUND_USED_TEXT.replace(/\s*צריך עוד משהו\?$/, '');
// The answers, whole (the tester knows an approved wording by its exported text; {תאריך} / [תאריך] = a date the code fills).
export const REFUND_ANSWER_DATED = `אפשר לקבל החזר מלא עד {תאריך}. ${REFUND_WHEN}\n\n${REFUND_TEXT}`;
export const REFUND_ANSWER = `${REFUND_WHEN}\n\n${REFUND_TEXT}`;
export const REFUND_USED_ANSWER = `${REFUND_USED_LINE}\n\n${CANCEL_SCRIPT}`;
export const REFUND_OVER_ANSWER = `תקופת ההחזר המלא הסתיימה ב-{תאריך}.\n\n${CANCEL_SCRIPT}`;
// No approved wording for the state: Diva's "not sure" sentence (X2_UNSURE), then the question again.
export const REFUND_UNSURE_REFUND = `אני לא בטוחה לגבי זה. אבדוק עם דיוה ואחזור אליכם.\n\n${REFUND_TEXT}`;
export const REFUND_UNSURE_CANCEL = `אני לא בטוחה לגבי זה. אבדוק עם דיוה ואחזור אליכם.\n\n${CANCEL_SCRIPT}`;
// question: the open question's text; state: the express state now (null = cannot be read).
export function refundAnswer(question, state, now = Date.now()) {
  const q = cancelQuestionOf(question);
  const until = refundUntil(state);
  if (q.startsWith(QUESTION_START[0])) {
    // The refund question (asked inside the 30 days). Closed or used since → not covered.
    if (state && (state.source === 'booster' || state.refund_used === true || inRefundWindow(until, now) === false)) return null;
    const by = until && inRefundWindow(until, now) ? `אפשר לקבל החזר מלא עד ${dateText(until)}. ` : '';
    return `${by}${REFUND_WHEN}\n\n${q}`;
  }
  if (q.startsWith(QUESTION_START[1])) {
    // The cancel question without a refund: the once-per-client refund already used, or the 30 days over.
    if (state?.refund_used === true) return `${REFUND_USED_LINE}\n\n${q}`;
    if (until && inRefundWindow(until, now) === false) return `תקופת ההחזר המלא הסתיימה ב-${dateText(until)}.\n\n${q}`;
    return null;
  }
  return null;
}
