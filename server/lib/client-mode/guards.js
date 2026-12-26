// Code guards of client mode (spec 2026-11-05 §6.2 "שומרים בקוד") — the rules
// that hold whatever the model says. Pure functions, no I/O: agents/client.js
// applies them around every tool call and every reply, and the eval grader
// (eval.js) uses the same commitment check, so both judge by one rule.

const HEB = '\\u0590-\\u05FF';

// Promises the bot may never make on its own: money, hours, dates, deadlines.
// A hit is fine only when the same text came from the portal (or, for a date,
// from the expected-by rule in deadline.js).
const COMMITMENT_PATTERNS = [
  /₪|ש["״]ח|שקל/g,
  // The sum itself: once one sum is given (an express script's price), the bare
  // sign is in the grounding, and only the amount tells two prices apart.
  /\d[\d,.]*\s*(?:₪|ש["״]ח|שקלים|שקל)|(?:₪|ש["״]ח)\s*\d[\d,.]*/g,
  // A number of hours ("3 שעות", "1.5 שעה"), not a list's number before a topic ("1. שעות פעילות", tester x2-109~2).
  /(?<![\d.,])\d+(?:[.,]\d+)?\s*(?:שעות|שעה)/g,
  new RegExp(`(?:^|[^${HEB}])(שעתיים|יומיים)(?=$|[^${HEB}])`, 'g'),
  /\b\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?\b/g,
  /עד (?:יום|מחר|סוף|השבוע|שבוע)/g,
  // "מתוך 10" (of 10) is not a deadline; "בתוך" / "ותוך" still are
  /(?<!מ)תוך \S+/g,
  /\d+\s*ימי (?:עסקים|עבודה)/g,
  new RegExp(`(?:^|[^${HEB}])(מחר)(?=$|[^${HEB}])`, 'g'),
];

export function findUngroundedCommitments(reply, grounding = '') {
  if (!reply) return [];
  const hits = [];
  for (const re of COMMITMENT_PATTERNS) {
    for (const m of reply.matchAll(re)) {
      const text = (m[1] ?? m[0]).trim();
      if (text && !grounding.includes(text)) hits.push(text);
    }
  }
  return hits;
}

// "Open only after explicit confirmation": the bot's previous message asked
// whether to open a request, and the client's answer is a plain yes.
// "לבצע?" is the express scripts' question (update-ask).
const ASKED_TO_OPEN = /לפתוח|לפתיחה|שאפתח|אפתח|לבצע/;
const YES = /(?:^|[^֐-׿])(כן|יאללה|סבבה|בטח|נכון|מאשר|מאשרת|מאשרים|אוקיי|אוקי|תפתחי|תפתח|פתחי|בדיוק|מעולה)(?=$|[^֐-׿])|👍|✅|^ok\b/i;
const NOT_YET = /(?:^|[^֐-׿])(לא|רגע|אל|עוד לא|אחשוב|תחכי|חכי|בעצם)(?=$|[^֐-׿])/;

export function lastAssistantText(history = []) {
  // A history that ends with the client's own message (a late message, handler.js splitTurn): its question was
  // answered already — none here, so no confirmation matches it (fail closed).
  if (history.at(-1)?.role === 'user') return '';
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.role === 'assistant') return String(history[i].content ?? '');
  }
  return '';
}

// A question is never a yes: "למה בדיוק" has "בדיוק" in it (tester x2-74~3, 24.12 — it confirmed a cancel).
const ASKS = /(?:^|[^֐-׿])(למה|איך|כמה|מתי|האם)(?=$|[^֐-׿])/;
// A plain yes, with no "wait" / "no" in it, and not a question.
export function isPlainYes(message) {
  const text = String(message ?? '').trim();
  return !!text && YES.test(text) && !NOT_YET.test(text) && !ASKS.test(text);
}

export function confirmsOpening(message, history) {
  const text = String(message ?? '').trim();
  if (!text || !ASKED_TO_OPEN.test(lastAssistantText(history))) return false;
  return YES.test(text) && !NOT_YET.test(text);
}

// Cancel only after confirmation (decisions 06.11 §6): the bot's previous
// message asked whether to cancel, and the client's answer is a plain yes.
const ASKED_TO_CANCEL = /לבטל|שאבטל|אבטל/;

export function confirmsCancel(message, history) {
  const text = String(message ?? '').trim();
  if (!text || !ASKED_TO_CANCEL.test(lastAssistantText(history))) return false;
  return (YES.test(text) || /(?:^|[^֐-׿])(תבטלי|בטלי|לבטל)(?=$|[^֐-׿])/.test(text)) && !NOT_YET.test(text) && !ASKS.test(text);
}

// "תודה" or 👍 after a ready message is not an approval (decisions 06.11 §4):
// approve only on an explicit approval word, or a yes to Lizi's own
// "לרשום שאישרת את ...?".
const APPROVAL = /(?:^|[^֐-׿])(מאשר|מאשרת|מאשרים|מאושר|מאושרת|אישרתי|לסגור|תסגרי|סגרי)(?=$|[^֐-׿])/;
const NEGATED = /(?:^|[^֐-׿])(לא|עוד לא)\s+(מאשר|מאשרת|מאשרים|מאושר|מאושרת|לסגור)/;
const ASKED_TO_RECORD = /לרשום שאישר/;

export function confirmsApproval(message, history) {
  const text = String(message ?? '').trim();
  if (!text || NEGATED.test(text)) return false;
  if (APPROVAL.test(text)) return true;
  return ASKED_TO_RECORD.test(lastAssistantText(history)) && YES.test(text) && !NOT_YET.test(text);
}

// How many clarifying questions in a row the bot has asked (spec: max 3).
export function questionsInARow(history = []) {
  let n = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h?.role !== 'assistant') continue;
    if (/\?\s*\S{0,3}\s*$/.test(String(h.content ?? '').trim())) n++;
    else break;
  }
  return n;
}

export const MAX_CLARIFY = 3;
