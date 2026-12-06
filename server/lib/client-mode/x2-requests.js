// Lizi counts an express client's change request (spec 2026-12-01 §7, §9,
// "ליזי (ה1, ה2)"; decisions 01.12 evening; Diva's scripts of 02.12:
// update-ask, update-multi, quota, addon-yes). Off unless LIZI_X2_REQUESTS=on.
//
//   the client's text or voice transcript → the agent lists the changes
//   (echo_changes, one line per thing that changes) → Lizi sends the numbered
//   list in Diva's wording: up to 5 = one request, more = ceil(n/5) requests,
//   with the count said before the yes → a plain yes opens ONE portal request
//   with `changes` and `units` (the existing request-open call, extended).
//   A correction → the agent lists again, the full corrected list.
//
// The quota (Booster D1, through the portal's /bot/status `quota`): when the
// list needs more than what is left, nothing is opened and the client gets the
// three choices of D1 (only the first part now, the 5-updates pack, wait). Lizi
// never chooses for him. Unknown quota → the request opens and Booster's own
// triage decides; a portal answer `quota_short` gets the same three choices.
//
// Pure wording and parsing; the flow itself is in agents/client.js.
import { MENU_BUTTONS } from './x2-texts.js';

export const requestsOn = (env = process.env) => env.LIZI_X2_REQUESTS === 'on';

export const CHANGES_PER_REQUEST = 5;
export const PACK_PRICE = '49 ₪ + מע"מ';
export const unitsOf = (n) => Math.ceil(n / CHANGES_PER_REQUEST);

const MAX_CHANGES = 50;
const MAX_CHANGE_CHARS = 300;

// One clean line per change: no numbering or bullet of its own, no line breaks.
export function cleanChanges(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((c) => String(c ?? '').replace(/\s+/g, ' ').replace(/^\s*(?:\d+[.)]|[•\-*])\s*/, '').trim().slice(0, MAX_CHANGE_CHARS))
    .filter(Boolean)
    .slice(0, MAX_CHANGES);
}

// What is left of the month: requests_month - used + packs_left. null = unknown.
export function quotaLeft(quota) {
  const m = Number(quota?.requests_month);
  const used = Number(quota?.used);
  if (!quota || !Number.isFinite(m) || !Number.isFinite(used)) return null;
  const packs = Number(quota.packs_left);
  return Math.max(0, m - used + (Number.isFinite(packs) ? packs : 0));
}

const numbered = (changes) => changes.map((c, i) => `${i + 1}. ${c}`).join('\n');
const ECHO_HEAD = 'הנה מה שהבנתי מהבקשה שלכם:';

// update-ask / update-multi, word for word.
export function echoText(changes, { perMonth } = {}) {
  const n = changes.length;
  const units = unitsOf(n);
  const ask = units <= 1
    ? `כל אלה נספרים כבקשה אחת מתוך ${Number.isFinite(perMonth) && perMonth > 0 ? perMonth : 10} החודשיות. לבצע?`
    : `בקשה אחת כוללת עד 5 שינויים, ולכן הרשימה הזאת נספרת כ-${units} בקשות. מאשרים ${units} בקשות לביצוע של כל הרשימה?`;
  return [ECHO_HEAD, numbered(changes), ask].join('\n');
}

export function echoButtons(n) {
  return unitsOf(n) <= 1
    ? [{ id: 'x2r:yes', title: 'כן, לבצע' }, { id: 'x2r:fix', title: 'לתקן את הרשימה' }]
    : [{ id: 'x2r:yes', title: 'כן, מאשרים' }, { id: 'x2r:fix', title: 'לקצר את הרשימה' }];
}

// The list of a numbered echo Lizi sent (also one Diva edited in the shadow
// week: what the client saw is what is opened), or null.
export function parseEcho(text) {
  const t = String(text ?? '');
  if (!t.includes(ECHO_HEAD)) return null;
  const changes = [];
  for (const line of t.split('\n')) {
    const m = /^\s*(\d+)[.)]\s+(.+)$/.exec(line);
    if (m) changes.push(m[2].trim());
  }
  return changes.length ? changes : null;
}

// The last echo in the history (the "only the first ones" answer needs it).
export function lastEcho(history = []) {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.role !== 'assistant') continue;
    const c = parseEcho(history[i].content);
    if (c) return c;
  }
  return null;
}

// x2_request_short (spec §9) / quota (Diva's script, without the renewal date
// the bot does not know).
const SHORT_MARK = 'מה מתאים לכם?';
const NONE_MARK = 'העדכונים של החודש נוצלו';

export function shortText(units, left, perMonth = 10) {
  if (left <= 0) {
    return [
      `${perMonth} העדכונים של החודש נוצלו. אפשר להוסיף עכשיו חבילה של 5 עדכונים ב-${PACK_PRICE}, והיא נשמרת עד שמנצלים אותה. להוסיף?`,
    ].join('\n');
  }
  const leftText = left === 1 ? 'ונשארה לכם החודש בקשה אחת' : `ונשארו לכם החודש ${left} בקשות`;
  return [
    `הרשימה נספרת כ-${units} בקשות, ${leftText}. ${SHORT_MARK}`,
    `• לבצע עכשיו את ${left * CHANGES_PER_REQUEST} השינויים הראשונים`,
    `• להוסיף 5 עדכונים ב-${PACK_PRICE} ולבצע הכל`,
    '• לחכות לחודש הבא',
  ].join('\n');
}

export function shortButtons(left) {
  const pack = { id: 'x2r:pack', title: left <= 0 ? 'כן, להוסיף' : 'להוסיף 5 עדכונים' };
  const wait = { id: 'x2r:wait', title: 'לחכות לחודש הבא' };
  return left <= 0 ? [pack, wait] : [{ id: 'x2r:part', title: `רק ${left * CHANGES_PER_REQUEST} הראשונים` }, pack, wait];
}

export const isShortMessage = (text) => {
  const t = String(text ?? '');
  return (t.includes(SHORT_MARK) && t.includes('לחכות לחודש הבא')) || t.includes(NONE_MARK);
};

// The client's answer to the three choices (a button title or his own words).
export function shortChoice(message) {
  const t = String(message ?? '').trim();
  if (!t) return null;
  if (/הראשונים|רק את ה?\d|חלק עכשיו/.test(t)) return 'part';
  if (/לחכות|נחכה|חודש הבא/.test(t)) return 'wait';
  if (/להוסיף|תוסיפי|חבילה|^כן[\s,.!]*$|^כן, להוסיף/.test(t)) return 'pack';
  return null;
}

export function requestTitle(changes) {
  const first = changes[0] ?? '';
  return (changes.length === 1 ? first : `${changes.length} שינויים: ${first}`).slice(0, 120);
}

export const requestDetails = (changes) => numbered(changes);

// After the yes (Lizi's own wording, in the scripts' voice).
export const OPENED_TEXT = 'מעולה, נשלח לביצוע. כשהשינויים יהיו מוכנים אשלח לכם קישור לראות אותם לפני שהם עולים לאתר. צריך עוד משהו?';

export const WAIT_TEXT = 'אין בעיה, הרשימה לא נשלחה לביצוע. אפשר לשלוח אותה שוב כשתרצו. צריך עוד משהו?';
// Under "צריך עוד משהו?": the menu or "הכל בסדר" (a choice: no voice line).
export const MORE_BUTTONS = [MENU_BUTTONS.menu, MENU_BUTTONS.allGood];

// addon-yes, word for word: the pack goes through Diva and a payment link.
export const PACK_TEXT = 'הבקשה נשלחה לדיוה לאישור. מכיוון שזו בקשה מותאמת אישית, היא עוברת לדיוה, וברגע שהיא תאשר תקבלו כאן עדכון וקישור לתשלום עבור הבקשה. רוצים להוסיף פרטים בינתיים?';
export const PACK_BUTTONS = [{ id: 'x2u:add', title: 'כן, אוסיף' }, { id: 'x2u:wait', title: 'לא, מחכים' }];
