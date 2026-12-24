// Lizi's book for a paying EXPRESS client (step E2; Diva's scripts of 02.12,
// decisions 01.12 evening). The client agent (agents/client.js) gets the 06.11
// book with this on top: plural address, Diva's two fixed sentences, bullet
// lists, and the scripts as written examples. Retainer clients (the pilot) keep
// the 06.11 book.
//
// The voice line (Diva 06.12): a question with fixed options goes out with a
// button for every option and never the voice line; the line stays only on a
// question that wants a free answer. Code adds the buttons to what the agent
// wrote (choiceReply): the buttons of Diva's script with the same question,
// else "כן" / "לא" for a yes/no question, else the voice line.
//
// Prices: Lizi still never names a price of her own. The only sums she may say
// are the ones in the approved scripts (they are "grounding" for the outbound
// guard); a price list item is the add-ons step's job, not the book's.
import { X2_SCRIPTS } from './x2-scripts.js';
import { X2_UNSURE, X2_HANDOFF_DIVA, VOICE_LINE, withoutVoiceLine, X2_UNKNOWN_BUTTONS, X2_HUMAN_BUTTONS, X2_OPTOUT_PAID_BUTTONS } from './x2-texts.js';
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
    `הנוסח:\n${withoutVoiceLine(s.text)}`,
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
    refund: cancel ? { until: refund?.until ?? null, paid_at: refund?.paid_at ?? null, business: refund?.business ?? null, used: refund?.used === true, cancelled: refund?.cancelled === true } : null,
    voice_line: VOICE_LINE,
    voice: {
      ...v,
      identity: 'ליזי, העוזרת של דיוה אוסט',
      summary: 'ליזי, גוף ראשון, נקבה. פונה ללקוחות ברבים (אתם), בעברית פשוטה. אף פעם לא "אנחנו", ובלי שם של שירות. קצרה וברורה.',
      tone: ['חמה', 'פשוטה', 'קצרה'],
      signature_phrases: ['מעולה', 'אין שום בעיה', 'בכיף'],
      intro: `שלום {name}, כאן ליזי, העוזרת של דיוה אוסט. במה אוכל לעזור?\n${VOICE_LINE}`, // an open question: free answer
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
      'כל הודעה נגמרת בשאלה ברורה.',
      'שאלה עם אפשרויות קבועות (כן / לא, או בחירה מהאפשרויות של התסריט): השאלה של התסריט מילה במילה, בלי השורה "' + VOICE_LINE + '". הכפתורים נוספים לבד.',
      // Diva 23.12 (tester 4b #32): the voice line leaves every message — a free question goes without it too.
      'שאלה שמחכה לתשובה חופשית (מה לשנות, מה השאלה, פרטים, מה לשלוח): בלי השורה "' + VOICE_LINE + '", ובלי כפתורים.',
      'רשימה: כל פריט בשורה משלו, עם "• " בתחילתה. לפני ביצוע: רשימה ממוספרת "1." "2." של מה שהבנת, ושאלה אם לבצע.',
      'בקשה אחת כוללת עד 5 שינויים; מעבר לזה היא נספרת כשתי בקשות או יותר, באישור הלקוח.',
      // The flowchart of 23.12, "עוד מקרים" (tester x2-81 / x2-110 / x2-111): one rule for each, so a turn never guesses.
      'הודעה קולית (מגיעה כתמלול): כשהיא בקשת שינוי באתר — בדיוק כמו בקשה כתובה, הרשימה הממוספרת של update-ask ושאלת הביצוע ("הקלטה אחרי המנוי: תמלול ורשימה לאישור"). כל הודעה קולית אחרת — התסריט voice מילה במילה: "הקשבתי להודעה. כך הבנתי: [סיכום]. זה נכון?".',
      'תמונה או קובץ בלי טקסט, כשאין שאלה פתוחה: הקובץ נשמר אצלך לבקשה, ושואלים לאן באתר להכניס אותו ("תמונה אחרי המנוי: נשמרת ושואלים לאן"). לא "מה תרצו לעשות איתה?".',
      // Diva 24.12 09:27: a paying client is never removed — the site is run with Lizi here.
      'לקוח שמבקש להפסיק לקבל הודעות או להסיר אותו (במילים שלו): אין הסרה במנוי פעיל. התסריט optout מילה במילה, ושום דבר לא נרשם כביטול.',
      'לכתוב לפי התסריטים של דיוה (למטה), מילה במילה איפה שאפשר, ולמלא את [הסוגריים] רק ממה שידוע מהכלים או מההקשר.',
      ...playbook.do.filter((d) => !/לשון שמתאימה ללקוח|את \/ אתה/.test(d)),
      // Booster's refund_used (spec 2026-12-16 §6): the one full refund is gone for this client.
      ...(refund?.used === true ? ['הלקוח הזה כבר קיבל החזר מלא בהצטרפות קודמת: ההחזר המלא ב-30 הימים לא עומד לו שוב. שאלה על הצטרפות מחדש או על החזר: לפי התסריט rejoin, ואף פעם לא להבטיח החזר.'] : []),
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

// ── buttons for what the agent wrote (Diva 06.12) ───────────────────────────
// A question with fixed options gets a button for each option, never the voice
// line; a question that wants a free answer keeps the line.
const HE = '\\u0590-\\u05FF';
const FREE_QUESTION = new RegExp(`^(?:על |ב|ל|מ)?(?:מה|מהו|מהי|מהם|איזה|איזו|אילו|איך|כיצד|מתי|למה|מדוע|כמה|איפה|היכן|מי|לאן|מאיפה|אן)(?=$|[^${HE}])`);
// The question a text ends with: the last sentence of its last line, when it asks.
export function lastQuestion(text) {
  const line = String(text ?? '').trim().split('\n').at(-1)?.trim() ?? '';
  if (!line.endsWith('?')) return null;
  const parts = line.split(/(?<=[.!?:])\s+/);
  return parts.at(-1).trim();
}
const words = (t) => new Set(String(t).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3));
// Scripts the agent writes itself (code sends the others with their own buttons).
// optout: the two buttons of the whole "הסר" (x2-optout.js answers them, also under the agent's own wording).
const SPECIAL_BUTTONS = { unknown: X2_UNKNOWN_BUTTONS, 'addon-yes': X2_UNKNOWN_BUTTONS, human: X2_HUMAN_BUTTONS, optout: X2_OPTOUT_PAID_BUTTONS };
const AGENT_SCRIPTS = (scripts) => scripts
  .filter((s) => !SENT_BY_SYSTEM.has(s.id) && s.buttons.length)
  .map((s) => ({ ...s, question: lastQuestion(withoutVoiceLine(s.text)), words: words(withoutVoiceLine(s.text)) }));
const MIN_SHARED = 3;
export const YES_NO_BUTTONS = [{ id: 'x2b:yes', title: 'כן' }, { id: 'x2b:no', title: 'לא' }];

// The script whose question the reply ends with (the most shared words wins
// among scripts with the same question; a few shared words at least), or null.
export function scriptOfReply(reply, scripts = X2_SCRIPTS) {
  const text = withoutVoiceLine(reply);
  const q = lastQuestion(text);
  if (!q) return null;
  const mine = words(text);
  let best = null;
  let bestShared = 0;
  for (const s of AGENT_SCRIPTS(scripts)) {
    if (s.question !== q) continue;
    let shared = 0;
    for (const w of s.words) if (mine.has(w)) shared++;
    if (shared > bestShared) { best = s; bestShared = shared; }
  }
  return best && bestShared >= MIN_SHARED ? best : null;
}

// The agent's express reply as it goes out: { reply, buttons }.
export function choiceReply(reply, scripts = X2_SCRIPTS) {
  const raw = String(reply ?? '').trim();
  const text = withoutVoiceLine(raw);
  const hadLine = text !== raw;
  const q = lastQuestion(text);
  if (!q) return { reply: raw, buttons: null };
  const s = scriptOfReply(text, scripts);
  if (s) {
    return { reply: text, buttons: SPECIAL_BUTTONS[s.id] ?? s.buttons.slice(0, 3).map((title, i) => ({ id: `x2b:${s.id}:${i}`, title })) };
  }
  if (hadLine) return { reply: raw, buttons: null };
  if (FREE_QUESTION.test(q)) return { reply: `${text}\n${VOICE_LINE}`, buttons: null };
  return { reply: text, buttons: YES_NO_BUTTONS };
}
