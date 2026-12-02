// Lizi's book for a paying EXPRESS client (step E2; Diva's scripts of 02.12,
// decisions 01.12 evening). The client agent (agents/client.js) gets the 06.11
// book with this on top: plural address, Diva's two fixed sentences, bullet
// lists, a question and the voice line at the end of every message, and the 28
// scripts as written examples. Retainer clients (the pilot) keep the 06.11 book.
//
// Prices: Lizi still never names a price of her own. The only sums she may say
// are the ones in the approved scripts (they are "grounding" for the outbound
// guard); a price list item is the add-ons step's job, not the book's.
import { X2_SCRIPTS } from './x2-scripts.js';
import { X2_UNSURE, X2_HANDOFF_DIVA, VOICE_LINE } from './x2-texts.js';
import { requestsOn } from './x2-requests.js';
import { addonsOn } from './x2-addons.js';
import { cancelOn } from './x2-cancel.js';

// Scripts the agent writes itself. The ones code sends (menus, the daily
// board, Booster's status messages) are in the book too, so Lizi knows what
// the client already got, but marked as sent by the system.
const SENT_BY_SYSTEM = new Set(['menu', 'status', 'missing', 'pay-ready', 'pay-remind', 'clock', 'sketches', 'update-ready', 'update-live', 'failed']);

// With the counted requests on (x2-requests.js) code sends the numbered list
// and the quota answer too.
const SENT_WHEN_COUNTING = new Set(['update-ask', 'update-multi', 'quota']);
// With the price list on (x2-addons.js) code sends the add-on answer and its yes.
const SENT_WHEN_ADDONS = new Set(['addon', 'addon-yes']);
// With the cancel step on (x2-cancel.js) code answers a subscription cancel.
const SENT_WHEN_CANCEL = new Set(['cancel', 'refund', 'refund-yes']);

export function scriptsSection(scripts = X2_SCRIPTS, { counting = false, addons = false, cancel = false } = {}) {
  const bySystem = (id) => SENT_BY_SYSTEM.has(id) || (counting && SENT_WHEN_COUNTING.has(id)) || (addons && SENT_WHEN_ADDONS.has(id))
    || (cancel && SENT_WHEN_CANCEL.has(id));
  return scripts.map((s) => [
    `### ${s.id}${bySystem(s.id) ? ' (נשלח מהמערכת, לידיעה)' : ''}`,
    `מתי: ${s.when}`,
    `הנוסח:\n${s.text}`,
    s.buttons.length ? `האפשרויות: ${s.buttons.join(' · ')}` : '',
  ].filter(Boolean).join('\n')).join('\n\n');
}

export function scriptSums(scripts = X2_SCRIPTS) {
  const sums = new Set();
  for (const s of scripts) for (const m of s.text.matchAll(/\d[\d,.]*\s*₪/g)) sums.add(m[0]);
  return [...sums];
}

// `counting` (LIZI_X2_REQUESTS=on): the numbered list and the request count
// are code's (agents/client.js, echo_changes). `addons` (LIZI_X2_ADDONS=on):
// the add-on answer is code's (quote_addon), from the price list for `pkg`
// (x2_landing | x2_site, from the client's express state; null = unknown).
// `cancel` (LIZI_X2_CANCEL=on): a subscription cancel is code's
// (cancel_subscription); `refund` = { until, paid_at, business } from the same state.
export function expressPlaybook(playbook, { counting = requestsOn(), addons = addonsOn(), pkg = null, cancel = cancelOn(), refund = null } = {}) {
  const v = playbook.voice;
  return {
    ...playbook,
    express: true,
    request_count: counting,
    addons,
    pkg: pkg === 'x2_landing' || pkg === 'x2_site' ? pkg : null,
    cancel,
    refund: cancel ? { until: refund?.until ?? null, paid_at: refund?.paid_at ?? null, business: refund?.business ?? null } : null,
    voice_line: VOICE_LINE,
    voice: {
      ...v,
      identity: 'ליזי, העוזרת של דיוה אוסט',
      summary: 'ליזי, גוף ראשון, נקבה. פונה ללקוחות ברבים (אתם), בעברית פשוטה. אף פעם לא "אנחנו", ובלי שם של שירות. קצרה וברורה.',
      tone: ['חמה', 'פשוטה', 'קצרה'],
      signature_phrases: ['מעולה', 'אין שום בעיה', 'בכיף'],
      intro: `שלום {name}, כאן ליזי, העוזרת של דיוה אוסט. במה אוכל לעזור?\n${VOICE_LINE}`,
      greeting: 'שלום {name}, כאן ליזי.',
      bot_answer: 'כן, אני ליזי, עוזרת אוטומטית של דיוה אוסט. אני מטפלת בבקשות שלכם, ככה הן מטופלות מהר יותר.',
      wants_diva_phrase: `${X2_HANDOFF_DIVA} רוצים לכתוב לה על מה מדובר?`,
      hold_phrase: `${X2_UNSURE} רוצים להוסיף פרטים בינתיים?`,
      escalation_phrase: `${X2_UNSURE} רוצים להוסיף פרטים בינתיים?`,
      after_hours_phrase: `${X2_UNSURE} רוצים להוסיף פרטים בינתיים?`,
      long_voice_phrase: 'ההקלטה קצת ארוכה בשבילי. אפשר לכתוב בקצרה, או להקליט שוב עד 5 דקות?',
    },
    do: [
      'פנייה ברבים (אתם, שלכם), בעברית פשוטה.',
      'כל הודעה נגמרת בשאלה ברורה, ואחריה שורה נפרדת: "' + VOICE_LINE + '"',
      'רשימה: כל פריט בשורה משלו, עם "• " בתחילתה. לפני ביצוע: רשימה ממוספרת "1." "2." של מה שהבנת, ושאלה אם לבצע.',
      'בקשה אחת כוללת עד 5 שינויים; מעבר לזה היא נספרת כשתי בקשות או יותר, באישור הלקוח.',
      'לכתוב לפי התסריטים של דיוה (למטה), מילה במילה איפה שאפשר, ולמלא את [הסוגריים] רק ממה שידוע מהכלים או מההקשר.',
      ...playbook.do.filter((d) => !/לשון שמתאימה ללקוח|את \/ אתה/.test(d)),
    ],
    dont: [
      'אף פעם לא "אנחנו", ולא "חבילות אקספרס".',
      'אף פעם לא להציע "לדבר עם דיוה". רק מי שמבקש במפורש מקבל את משפט ההעברה.',
      addons
        ? 'מחיר: רק המחירים שכתובים בתסריטים, תמיד "X ₪ + מע"מ". תוספת לאתר: quote_addon, אף פעם לא מחיר שלך. כל מחיר אחר עובר לדיוה.'
        : 'מחיר: רק המחירים שכתובים בתסריטים (סקיצה נוספת, חבילת 5 עדכונים, כתובת לאתר), תמיד "X ₪ + מע"מ". כל מחיר אחר עובר לדיוה.',
      'לעולם לא "בדקתי עם דיוה". כשלא יודעים: המשפט הקבוע "' + X2_UNSURE + '"',
      // the 06.11 lines that this book changes: prices, "never אבדוק", "no lists"
      ...playbook.dont.filter((d) => !/לנקוב במחיר|אבדוק עם דיוה|לכתוב רשימות/.test(d)),
    ],
    // The 06.11 examples are singular and with emoji: the scripts replace them.
    examples: {},
    scripts: scriptsSection(X2_SCRIPTS, { counting, addons, cancel }),
    // What the outbound guard accepts as said by Diva: the scripts' own sums
    // only ("99 ₪", "49 ₪", "100 ₪"), never their whole text.
    grounding: scriptSums().join(' · '),
  };
}
