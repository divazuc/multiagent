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

// The last moment of the full refund (ISO), or null when the state cannot tell.
export function refundUntil(state) {
  if (state?.refund_used === true) return null;
  if (state?.refund_until && !Number.isNaN(Date.parse(state.refund_until))) return new Date(state.refund_until).toISOString();
  if (state?.paid_at && !Number.isNaN(Date.parse(state.paid_at))) {
    return new Date(Date.parse(state.paid_at) + REFUND_DAYS * 24 * 3600 * 1000).toISOString();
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
