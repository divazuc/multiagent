// Collecting an express client's update request (task d2449325, part 2; Diva 26.12.2026 16:25–16:26).
//
//   "בקשת עדכון" (x2m:request, x2-menus.js) → X2_UPDATE_ASK — the list opens (empty), or an open list goes on
//     ("מה עוד תרצו לעדכן?"): never a second list, never a lost one
//   every message of the client while it is open = one update (several lines / a numbered list = one per line, as the
//     portal's parseChanges), answered at once with no model:
//       under 5  → "קיבלתי! יש עדכון נוסף, או להתחיל לעבוד על זה?"  ·  "עדכון נוסף" · "להתחיל לעבוד על זה"
//       exactly 5 → "קיבלתי! הגענו ל-5 שינויים בבקשה הזאת. להתחיל לעבוד עליהם?"  ·  "להתחיל לעבוד על זה"
//       over 5   → the approved update-multi echo (x2-requests.js echoText / echoButtons): "כן, מאשרים" · "לקצר את הרשימה";
//                  "לקצר את הרשימה" → X2_UPDATE_ASK, and the next message is the list in place of the old one
//   "עדכון נוסף" → "מה עוד תרצו לעדכן?"
//   "להתחיל לעבוד על זה" (or "כן" / "להתחיל" / "זהו" / "זה הכול" typed while that question is open) → the confirm:
//     confirmList below (part 3 opens the request by the stage there).
//   "היי" or nothing to add → the open question again, with the same buttons.
//   Not an update — "נציג", a cancel, a billing question, a clear question, any other button, a photo / file / voice note
//     (part 4), the answer to another question → null: its own route, and the list stays as it is.
//
// The list lives in the database, on Lizi's own answer rows (client_messages, direction 'out', message_type LIST_TYPE,
// media = [{ type: LIST_TYPE, state, changes }]), so it holds through a restart, a day or a week; no migration.
// Only a paying express client the portal knows by phone only (handler.js boosterOnly: no portal client): a portal
// contact's request stays the agent's (x2-requests.js), as before.
import {
  X2_UPDATE_ASK, X2_COLLECT_GOT, X2_COLLECT_GOT_BUTTONS, X2_COLLECT_NEXT, X2_COLLECT_FIVE, X2_COLLECT_FIVE_BUTTONS,
  X2_COLLECT_GO, X2_COLLECT_MORE, X2_ASK, X2_WRITE_PROMPT, CHANGES_PER_REQUEST,
} from './x2-texts.js';
import { echoText, echoButtons } from './x2-requests.js';
import { normalizeIlPhone } from '../booster-client.js';

export const LIST_TYPE = 'x2_update_list';
// A list nobody touched for 30 days is not open any more (a new "בקשת עדכון" starts a new one).
export const LIST_KEEP_MS = 30 * 24 * 3600 * 1000;
// ask: X2_UPDATE_ASK sent · more: "מה עוד תרצו לעדכן?" · short: after "לקצר את הרשימה" (the next list replaces it)
// got / five / over: the question after an update is open · done: confirmed (part 3 opens it).
const WAITING = new Set(['ask', 'more', 'short']);
const ASKING = new Set(['got', 'five', 'over']);

let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

// Who collects: a paying express client with no portal client (the portal knows the phone only, or not at all).
export const collects = (contact) => !!contact?.booster && !(contact?.clients?.length);

// The list of a row (LIST_TYPE), or null.
export function listOf(row) {
  const m = Array.isArray(row?.media) ? row.media.find((x) => x?.type === LIST_TYPE) : null;
  return m && typeof m.state === 'string' ? { state: m.state, changes: Array.isArray(m.changes) ? m.changes.map(String) : [] } : null;
}
// Open: not confirmed, and touched in the last 30 days.
export function openList(row, now = Date.now()) {
  const l = listOf(row);
  if (!l || l.state === 'done') return null;
  return now - Date.parse(row.created_at ?? 0) <= LIST_KEEP_MS ? l : null;
}
// The hook for a future reminder to a client who did not tap (not built: it waits for an approved wording). It would
// read the chat's last LIST_TYPE row and send once when openList(row) is in ASKING for more than a set time.
export const waitsForTap = (row, now = Date.now()) => ASKING.has(openList(row, now)?.state);

export const listMedia = (state, changes) => [{ type: LIST_TYPE, state, changes }];

// One update per line, as the portal's parseChanges: no numbering or bullet of its own, no empty line.
export function updatesOf(text) {
  return String(text ?? '').split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:\d+\s*[.)\-]|[•\-*–])\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 1000))
    .filter((l) => /[\p{L}\p{N}]/u.test(l));
}

const bare = (t) => String(t ?? '').trim().replace(/[\s.!?,🙂😊🙏👍]+$/u, '').trim();
const GO_WORDS = /^(?:כן|כן,? (?:מאשרים|מאשר|מאשרת|להתחיל|תתחילו)|מאשרים|מאשר|מאשרת|להתחיל|להתחיל לעבוד על זה|להתחיל לעבוד עליהם|תתחילו|אפשר להתחיל|יאללה|זהו|זה הכול|זה הכל|זהו,? זה הכול|זהו,? זה הכל|סיימתי|אין עוד|לא,? זהו|לא,? זה הכול|לא,? זה הכל)$/;
const DONE_WORDS = /^(?:זהו|זה הכול|זה הכל|זהו,? זה הכול|זהו,? זה הכל|סיימתי|אין עוד|לא,? זהו|לא,? זה הכול|לא,? זה הכל|להתחיל|להתחיל לעבוד על זה|להתחיל לעבוד עליהם)$/;
const MORE_WORDS = /^(?:עדכון נוסף|יש עוד|יש עוד עדכון|יש עדכון נוסף|עוד עדכון|כן,? יש עוד|כן,? עדכון נוסף)$/;
const SHORT_WORDS = /^(?:לקצר את הרשימה|לתקן את הרשימה)$/;
// A short yes / no / ok with nothing to change in it.
const NOISE = /^(?:כן|לא|אוקי|אוקיי|ok|בסדר|תודה|תודה רבה|סבבה|מעולה|רגע|שנייה|היי+|הי|שלום|אהלן|הלו+|בוקר טוב|ערב טוב)(?:[\s,]+(?:תודה|ליזי|רבה))?$/i;
// Not an update: a cancel, a billing question, the site's status.
const CANCEL = /מבטל|לבטל|ביטול|תבטל|בטלו|בטלי/;
const BILLING = /חיוב|תשלום|לשלם|שילמתי|חשבונית|קבלה|מנוי|החזר|אשראי|כמה עולה|מחיר|₪/;
const STATUS = /^(?:היי,?\s*|שלום,?\s*)?(?:מה המצב|מה קורה עם|מה עם)/;
// A clear question: it starts with מתי / כמה / איך / למה / האם, or ends with "?" and asks for no change.
const QUESTION_START = /^\s*ו?(?:מתי|כמה|איך|למה|האם)(?:\s|$)/;
const CHANGE_WORD = /(?:^|[\s,])(?:ל|ת|נ)?(?:שנות|שנו|שני|החליף|חליפו|חליפי|הוסיף|וסיפו|וסיפי|הוריד|ורידו|ורידי|מחוק|מחקו|מחקי|עדכן|עדכנו|עדכני|תקן|תקנו|תקני|הגדיל|גדילו|הקטין|קטינו|שים|שימו|שימי|הזיז|זיזו|העלות|עלו)(?=[\s,.?!]|$)/;
export function notAnUpdate(text, asksForDiva = () => false) {
  const t = String(text ?? '').trim();
  if (asksForDiva(t) || CANCEL.test(t) || BILLING.test(t) || STATUS.test(t)) return true;
  if (QUESTION_START.test(t)) return true;
  return /\?\s*$/.test(t) && !CHANGE_WORD.test(t);
}

// The chat's last list row (direction 'out', LIST_TYPE). A store without the read (an older seam): no list.
async function lastListRow(store, businessId, from) {
  if (typeof store?.lastList !== 'function') return null;
  return store.lastList(businessId, from);
}

// "בקשת עדכון" (x2-menus.js): what goes out and the row's list. An open list goes on (its changes stay); none → a new one.
export async function startCollect({ store, businessId, from }, now = Date.now()) {
  const open = openList(await lastListRow(store, businessId, from).catch(() => null), now);
  if (open?.changes.length) return { text: X2_COLLECT_NEXT, buttons: null, media: listMedia('more', open.changes) };
  return { text: X2_UPDATE_ASK, buttons: null, media: listMedia('ask', []) };
}

// The open question of a state, as it went out (the same text and buttons).
function askAgain(state, changes) {
  if (state === 'got') return { reply: X2_COLLECT_GOT, buttons: X2_COLLECT_GOT_BUTTONS };
  if (state === 'five') return { reply: X2_COLLECT_FIVE, buttons: X2_COLLECT_FIVE_BUTTONS };
  if (state === 'over') return { reply: echoText(changes), buttons: echoButtons(changes.length) };
  if (state === 'more') return { reply: X2_COLLECT_NEXT, buttons: null };
  return { reply: X2_UPDATE_ASK, buttons: null };
}
function afterUpdate(changes) {
  if (changes.length < CHANGES_PER_REQUEST) return { state: 'got', reply: X2_COLLECT_GOT, buttons: X2_COLLECT_GOT_BUTTONS };
  if (changes.length === CHANGES_PER_REQUEST) return { state: 'five', reply: X2_COLLECT_FIVE, buttons: X2_COLLECT_FIVE_BUTTONS };
  return { state: 'over', reply: echoText(changes), buttons: echoButtons(changes.length) };
}

const MEDIA = new Set(['image', 'document', 'video', 'audio', 'sticker']);
const TAP = new Set(['interactive', 'button']);
// Prompts whose answer is not an update: "יש לי שאלה" and "כן, אוסיף" (x2-menus.js).
const OTHER_PROMPTS = new Set([X2_ASK, X2_WRITE_PROMPT]);

// One turn of a client with an open list (handler.js, before any other fixed answer). Returns
//   { reply, buttons, media } — the answer, and the list to keep on its row (LIST_TYPE)
//   null — not for the list: the turn goes on as before, and the list stays.
// lastOut: the chat's last answer row; lastQ: the chat's last question with buttons (x2-last-question.js), if known.
export async function collectTurn({ store, businessId, from, who, burst, lastOut, lastQ = null, asksForDiva, sendTelegram }, now = Date.now()) {
  if (!burst?.length || burst.some((r) => MEDIA.has(r.message_type) || r.media?.length)) return null; // media: part 4
  const row = await lastListRow(store, businessId, from);
  const list = openList(row, now);
  const taps = burst.every((r) => TAP.has(r.message_type));
  if (!list) {
    // Confirmed already: "להתחיל לעבוד על זה" again (an old copy, a late double tap) — the same answer, nothing again.
    const done = listOf(row);
    if (done?.state === 'done' && burst.every((r) => bare(r.text) === X2_COLLECT_GO.title) && now - Date.parse(row.created_at ?? 0) <= LIST_KEEP_MS) {
      return { reply: row.sent_text ?? row.text, buttons: null, media: listMedia('done', done.changes) };
    }
    return null;
  }
  // Lizi asked something else since (materials, a fix, the sketch notes, "יש לי שאלה"…): its answer is not an update.
  const mine = lastOut?.message_type === LIST_TYPE;
  if (!mine && lastOut && ((lastOut.message_type && lastOut.message_type !== 'text') || OTHER_PROMPTS.has(lastOut.sent_text ?? lastOut.text))) return null;
  // Another question with buttons was the last one (a cancel, a sketch, a quota choice): a title of it, or a bare yes / no,
  // is its answer. (Its "answered" mark may come from this very message — handler.js openQuestion — so it is not read.)
  const otherQ = lastQ && ![...(lastQ.ids ?? [])].some((id) => /^x2l:|^x2r:/.test(String(id))) ? lastQ : null;
  const otherTitles = new Set((otherQ?.args?.buttons ?? []).map((b) => bare(b.title)));

  let { state, changes } = list;
  changes = [...changes];
  let added = false;
  let go = false;
  let moved = false;
  for (const r of burst) {
    const t = bare(r.text);
    if (!t) continue;
    const asking = ASKING.has(state) && (mine || added || moved);
    if (t === X2_COLLECT_GO.title || (asking && GO_WORDS.test(t)) || (WAITING.has(state) && changes.length && DONE_WORDS.test(t))) {
      if (otherQ && !mine && !added && otherTitles.has(t)) return null;
      go = true;
      continue;
    }
    if (t === X2_COLLECT_MORE.title || MORE_WORDS.test(t)) { state = 'more'; moved = true; continue; }
    if (state === 'over' && (t === 'כן, מאשרים')) { go = true; continue; }
    if (state === 'over' && SHORT_WORDS.test(t)) { state = 'short'; moved = true; continue; }
    if (TAP.has(r.message_type)) return null; // any other button: its own route
    if (otherTitles.has(t)) return null;
    if (NOISE.test(t)) {
      if (otherQ && !mine) return null; // a bare "כן" / "לא" while another question waits: that question's
      continue;
    }
    if (notAnUpdate(r.text, asksForDiva)) return null;
    const lines = updatesOf(r.text);
    if (!lines.length) continue;
    changes = state === 'short' ? lines : [...changes, ...lines];
    state = 'got';
    added = true;
  }
  if (go && changes.length) {
    const done = await (deps.confirm ?? confirmList)({ businessId, from, who, changes, sendTelegram }, now);
    return { reply: done.reply, buttons: done.buttons ?? null, media: listMedia('done', changes) };
  }
  if (added) {
    const a = afterUpdate(changes);
    return { reply: a.reply, buttons: a.buttons, media: listMedia(a.state, changes) };
  }
  if (moved) {
    const a = askAgain(state, changes);
    return { ...a, media: listMedia(state, changes) };
  }
  // Nothing to add ("היי", "אוקי", a tap with nothing in the list yet): the open question again, its buttons too.
  if (taps && !mine && !changes.length) return null;
  return { ...askAgain(state, changes), media: listMedia(state, changes) };
}

// The confirm of the list ("להתחיל לעבוד על זה"). Part 3 of d2449325 opens the request here by the stage (the portal's
// POST /bot/x/request when the site is live, the materials at the sketches, the fixes after them). Until then: the
// list is kept on the lead in Booster as a question to Diva, or a line to her when Booster did not take it, and the
// client gets the approved "תודה! העברתי לדיוה…". The confirmed list stays on its row (state 'done').
export async function confirmList({ from, who, changes, sendTelegram }) {
  const numbered = changes.map((c, i) => `${i + 1}. ${c}`).join('\n');
  let kept;
  try {
    kept = await (deps.question ?? (await import('../booster-client.js')).questionX2Lead)({
      phone: normalizeIlPhone(from), text: `בקשת עדכון (${changes.length} שינויים):\n${numbered}`.slice(0, 1000), messageId: null,
    });
  } catch (e) { kept = { ok: false, error: e.message }; }
  if (!kept?.ok) {
    const { notifyDiva, KIND } = await import('./notify.js');
    await notifyDiva({
      kind: KIND.question, client: who,
      text: `📝 ${who} (…${String(from).slice(-4)}) אישר/ה בקשת עדכון של ${changes.length} שינויים, והיא לא נשמרה בליד בבוסטר (${kept?.error ?? 'לא ידוע'}):\n${numbered.slice(0, 3000)}`,
    }, { sendTelegram }).catch(() => {});
  }
  const { SKETCH_FAILED } = await import('./x2-sketch.js');
  return { reply: SKETCH_FAILED, buttons: null };
}
