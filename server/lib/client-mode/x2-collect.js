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
//     confirmList below opens the request by the stage of the site (task daadcb01).
//   A change typed with no "בקשת עדכון" by a live client opens the list only when sure (typedRequest, item 7).
//   "היי" or nothing to add → the open question again, with the same buttons.
//   A photo / file / voice note in an open list (part 4) → one update (its caption + a mark that the file is in the lead's
//     card), kept at once in the lead's materials in Booster; a voice note with no transcript → one line to Diva too.
//   Not an update — "נציג", a cancel, a billing question, a clear question, any other button, the answer to another
//     question → null: its own route, and the list stays as it is.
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
import { wantsToCancel } from './x2-cancel.js';

export const LIST_TYPE = 'x2_update_list';
// A list nobody touched for 30 days is not open any more (a new "בקשת עדכון" starts a new one).
export const LIST_KEEP_MS = 30 * 24 * 3600 * 1000;
// ask: X2_UPDATE_ASK sent · more: "מה עוד תרצו לעדכן?" · short: after "לקצר את הרשימה" (the next list replaces it)
// got / five / over: the question after an update is open · done: confirmed (its route on the row).
const WAITING = new Set(['ask', 'more', 'short']);
const ASKING = new Set(['got', 'five', 'over']);

let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

// Who collects: a paying express client with no portal client (the portal knows the phone only, or not at all).
export const collects = (contact) => !!contact?.booster && !(contact?.clients?.length);

// The list of a row (LIST_TYPE), or null.
export function listOf(row) {
  const m = Array.isArray(row?.media) ? row.media.find((x) => x?.type === LIST_TYPE) : null;
  if (!m || typeof m.state !== 'string') return null;
  return { state: m.state, changes: Array.isArray(m.changes) ? m.changes.map(String) : [], ...(m.reminded_at && { reminded_at: m.reminded_at }) };
}
// Open: not confirmed, and touched in the last 30 days.
export function openList(row, now = Date.now()) {
  const l = listOf(row);
  if (!l || l.state === 'done') return null;
  return now - Date.parse(row.created_at ?? 0) <= LIST_KEEP_MS ? l : null;
}
// The question after an update is open and not tapped: the one reminder of the list (x2-followups.js, task b137a6c2).
export const waitsForTap = (row, now = Date.now()) => ASKING.has(openList(row, now)?.state);

// When that reminder may go out (Diva 26.12.2026): 20 hours after the client's last update, only 09:00–20:00 Israel time
// and not on Saturday; outside those hours earlier, inside them, and at least 2 hours after the update; always inside
// the 24 hours of the client's last message with 30 minutes to spare. → { from, to } (to exclusive), or null: none.
// The sweep runs every 10 minutes, so a reminder moved earlier gets the last half hour of its daytime (3 rounds).
export const REMIND_AFTER_MS = 20 * 3600 * 1000;
export const REMIND_MIN_MS = 2 * 3600 * 1000;
export const REMIND_SPARE_MS = 30 * 60 * 1000;
export const REMIND_HOURS = [9, 20];
const HOUR_MS = 3600 * 1000;
const local = (ms) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, s: +p.second, sat: p.weekday === 'Sat' };
};
// The instant of hour h (Israel) on the date y-m-d (DST changes at 02:00, far from 09:00 / 20:00).
const atHour = (y, m, d, h) => {
  const g = Date.UTC(y, m - 1, d, h);
  const L = local(g);
  return g - (Date.UTC(L.y, L.m - 1, L.d, L.h, L.min, L.s) - g);
};
const dayBlock = (y, m, d) => {
  const L = local(Date.UTC(y, m - 1, d, 12));
  return L.sat ? null : { start: atHour(y, m, d, REMIND_HOURS[0]), end: atHour(y, m, d, REMIND_HOURS[1]) };
};
export const isRemindHour = (ms) => { const L = local(ms); return !L.sat && L.h >= REMIND_HOURS[0] && L.h < REMIND_HOURS[1]; };
// The last daytime stretch at or before t: { start, end } with end ≤ t (or t itself inside it).
function lastBlock(t) {
  const L = local(t);
  for (let i = 0; i < 4; i++) {
    const b = dayBlock(L.y, L.m, L.d - i);
    if (!b || t < b.start) continue;
    return { start: b.start, end: Math.min(b.end, t) };
  }
  return null;
}
export function remindWindow(lastUpdateMs, lastInMs) {
  if (!Number.isFinite(lastUpdateMs) || !Number.isFinite(lastInMs)) return null;
  const deadline = lastInMs + 24 * HOUR_MS - REMIND_SPARE_MS;
  const earliest = lastUpdateMs + REMIND_MIN_MS;
  const target = lastUpdateMs + REMIND_AFTER_MS;
  if (target < deadline && isRemindHour(target)) {
    const L = local(target);
    return { from: target, to: Math.min(dayBlock(L.y, L.m, L.d).end, deadline) };
  }
  const b = lastBlock(Math.min(target, deadline));
  if (!b) return null;
  const from = Math.max(earliest, b.start, b.end - REMIND_SPARE_MS);
  return from < b.end ? { from, to: b.end } : null;
}

// extra: on a confirmed list, where it went (route: portal · joined · quota · materials · notes · pick · diva) and the
// portal's request id (and on 'quota' the requests left that its three choices were for — x2-told.js compares them).
export const listMedia = (state, changes, extra = null) => [{ type: LIST_TYPE, state, changes, ...(extra ?? {}) }];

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
// The subscription, the money back (x2-cancel.js wantsToCancel), or the request / the list itself — never the site's own
// cancels ("תבטלו את התמונה השנייה", "בלי ביטול תורים באתר", "מדיניות הביטולים" are updates, task 4c08b70c).
const CANCEL_OWN = /בקשה|הבקשה|הרשימה|העדכון|העדכונים|השינוי|השינויים/;
const cancels = (t) => CANCEL.test(t) && (wantsToCancel(t) || CANCEL_OWN.test(t));
const BILLING = /חיוב|תשלום|לשלם|שילמתי|חשבונית|קבלה|מנוי|החזר|אשראי|כמה עולה|מחיר|₪/;
const STATUS = /^(?:היי,?\s*|שלום,?\s*)?(?:מה המצב|מה קורה עם|מה עם)/;
// A clear question: it starts with מתי / כמה / איך / למה / האם, or ends with "?" and asks for no change.
const QUESTION_START = /^\s*ו?(?:מתי|כמה|איך|למה|האם)(?:\s|$)/;
const CHANGE_WORD = /(?:^|[\s,])(?:ל|ת|נ)?(?:שנות|שנו|שני|החליף|חליפו|חליפי|הוסיף|וסיפו|וסיפי|הוריד|ורידו|ורידי|מחוק|מחקו|מחקי|עדכן|עדכנו|עדכני|תקן|תקנו|תקני|הגדיל|גדילו|הקטין|קטינו|שים|שימו|שימי|הזיז|זיזו|העלות|עלו)(?=[\s,.?!]|$)/;
export function notAnUpdate(text, asksForDiva = () => false) {
  const t = String(text ?? '').trim();
  if (asksForDiva(t) || cancels(t) || BILLING.test(t) || STATUS.test(t)) return true;
  if (QUESTION_START.test(t)) return true;
  return /\?\s*$/.test(t) && !CHANGE_WORD.test(t);
}

// A change request typed with no "בקשת עדכון" before it (item 7 of d2449325), recognized only when sure: one text
// message (no button, no file), no question waiting for its answer, no other prompt of Lizi's just before it, not a
// question ("?"), not for Diva / a cancel / billing / the status, and it opens with a verb of change, as a request
// ("תשנו את הכותרת ל…", "אפשר להוסיף…", "להחליף את התמונה…"). The updates (one per line), or null.
const TYPED_CHANGE = /^(?:(?:היי+|הי|שלום|ליזי|בבקשה|דיוה)[,\s]+)*(?:(?:אפשר|אני רוצה|רוצה|רוצים|נא|צריך|בבקשה)\s+)?(?:ל|ת)?(?:שנות|שנו|שני|החליף|חליפו|חליפי|הוסיף|וסיפו|וסיפי|הוריד|ורידו|ורידי|מחוק|מחקו|מחקי|עדכן|עדכנו|עדכני|תקן|תקנו|תקני)(?=[\s,.:]|$)/;
export function typedRequest({ burst, lastOut, openQ = null, asksForDiva = () => false }) {
  if (burst?.length !== 1 || openQ) return null;
  const r = burst[0];
  if ((r.message_type && r.message_type !== 'text') || r.media?.length) return null;
  if (lastOut && ((lastOut.message_type && lastOut.message_type !== 'text') || OTHER_PROMPTS.has(lastOut.sent_text ?? lastOut.text))) return null;
  const t = String(r.text ?? '').trim();
  if (!t || /\?/.test(t) || !TYPED_CHANGE.test(t) || notAnUpdate(t, asksForDiva)) return null;
  const lines = updatesOf(t);
  return lines.length ? lines : null;
}

// The chat's last list row (direction 'out', LIST_TYPE). A store without the read (an older seam): no list.
async function lastListRow(store, businessId, from) {
  if (typeof store?.lastList !== 'function') return null;
  return store.lastList(businessId, from);
}

// "בקשת עדכון" (x2-menus.js): what goes out and the row's list. An open list goes on (its changes stay); none → a new one.
export async function startCollect({ store, businessId, from }, now = Date.now()) {
  const open = openList(await lastListRow(store, businessId, from).catch(() => null), now);
  if (open?.changes.length) return { text: X2_COLLECT_NEXT, buttons: null, media: listMedia('more', open.changes, keepOf(open)) };
  return { text: X2_UPDATE_ASK, buttons: null, media: listMedia('ask', []) };
}

// The list's one reminder stays on it: a new update after it opens no second reminder (task b137a6c2).
const keepOf = (list) => (list?.reminded_at ? { reminded: true, reminded_at: list.reminded_at } : null);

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

// A photo / file / voice note in an open list (part 4 of d2449325): one update — its caption (a voice note: its transcript)
// and a short mark that the file is in the lead's card in Booster.
const KIND_HE = { image: 'תמונה', document: 'קובץ', video: 'וידאו', audio: 'הקלטה' };
export const FILE_MARK = (type) => `(📎 ${KIND_HE[type] ?? 'קובץ'} בכרטיס הליד)`;
export function mediaUpdate(m, text = null) {
  const words = String((m?.type === 'audio' && !m.too_long ? m.transcript : null) ?? m?.caption ?? text ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000);
  return [words, FILE_MARK(m?.type)].filter(Boolean).join(' ');
}

// Each file at once in the lead's materials in Booster (booster-client.js materialsX2Lead), once by its WhatsApp id.
// What was not kept, and a voice note with no transcript (so it is on live: no transcription), → one line to Diva.
async function keepFiles({ files, cache, from, who, sendTelegram }) {
  const phone = normalizeIlPhone(from);
  const lines = [];
  for (const { r, m } of files) {
    const got = m.id ? cache.get(m.id) : null;
    const label = KIND_HE[m.type] ?? 'קובץ';
    let res;
    if (!got) res = { ok: false, error: m.state ?? 'not_downloaded' };
    else {
      try {
        res = await (deps.materials ?? (await import('../booster-client.js')).materialsX2Lead)({
          phone, messageId: r.wa_message_id ?? `${from}:${r.created_at}`, kind: m.type,
          text: (m.type === 'audio' ? m.transcript : null) ?? m.caption ?? null,
          file: { name: got.name, mime: got.mime, bytes: got.bytes },
        });
      } catch (e) { res = { ok: false, error: e.message }; }
    }
    if (!res?.ok) lines.push(`${label}${m.caption ? ` ("${String(m.caption).slice(0, 100)}")` : ''} לא נשמר/ה בחומרים בבוסטר (${res?.error ?? 'לא ידוע'}), הקובץ בשיחה בוואטסאפ`);
    else if (m.type === 'audio' && !m.transcript) lines.push(`הקלטה${m.too_long ? ' ארוכה מ-5 דקות' : ''} בלי תמלול, נשמרה בכרטיס הליד: כדאי להאזין לה`);
  }
  if (!lines.length) return;
  const { notifyDiva, KIND } = await import('./notify.js');
  await notifyDiva({
    kind: KIND.question, client: who,
    text: `📎 ${who} (…${String(from).slice(-4)}) שלח/ה קובץ כעדכון בבקשת העדכון: ${lines.join(' · ')}.`,
  }, { sendTelegram }).catch(() => {});
}

// One turn of a client with an open list (handler.js, before any other fixed answer). Returns
//   { reply, buttons, media } — the answer, and the list to keep on its row (LIST_TYPE)
//   null — not for the list: the turn goes on as before, and the list stays.
// lastOut: the chat's last answer row; lastQ: the chat's last question with buttons (x2-last-question.js), if known.
export async function collectTurn({ store, businessId, from, who, burst, lastOut, lastQ = null, openQ = null, isLive = async () => false, asksForDiva, sendTelegram, cache = new Map() }, now = Date.now()) {
  if (!burst?.length) return null;
  const hasMedia = (r) => MEDIA.has(r.message_type) || r.media?.length;
  // Stickers only: not an update (their own fixed answer).
  if (burst.every((r) => r.message_type === 'sticker')) return null;
  const row = await lastListRow(store, businessId, from);
  const list = openList(row, now);
  const taps = burst.every((r) => TAP.has(r.message_type));
  // A photo / file / voice note counts only in an open list (part 4); with no list open: as before.
  if (!list && burst.some(hasMedia)) return null;
  if (!list) {
    // Confirmed already: "להתחיל לעבוד על זה" again (an old copy, a late double tap) — the same answer, nothing again.
    const done = listOf(row);
    if (done?.state === 'done' && burst.every((r) => bare(r.text) === X2_COLLECT_GO.title) && now - Date.parse(row.created_at ?? 0) <= LIST_KEEP_MS) {
      // …its buttons too, by the route the confirm took (real environment 26.12: they were dropped).
      const m = row.media.find((x) => x?.type === LIST_TYPE);
      const R = await import('./x2-requests.js');
      const buttons = m.route === 'portal' || m.route === 'joined' ? R.MORE_BUTTONS
        : m.route === 'quota' && Number.isInteger(m.left) ? R.shortButtons(m.left) : null;
      return { reply: row.sent_text ?? row.text, buttons, media: row.media };
    }
    // A change typed without "בקשת עדכון" by a client whose site is live (item 7): only when the rule below is sure —
    // the same collection from its first update. Anything else: as before.
    const lines = typedRequest({ burst, lastOut, openQ, asksForDiva });
    if (lines && await isLive().catch(() => false)) {
      const a = afterUpdate(lines);
      return { reply: a.reply, buttons: a.buttons, media: listMedia(a.state, lines) };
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
  const files = []; // the media updates of this turn, kept in the lead's materials below
  for (const r of burst) {
    if (r.message_type === 'sticker') continue;
    if (hasMedia(r)) {
      const m = r.media?.[0] ?? { type: r.message_type };
      const text = mediaUpdate(m, r.text);
      changes = state === 'short' ? [text] : [...changes, text];
      state = 'got';
      added = true;
      files.push({ r, m });
      continue;
    }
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
  if (files.length) await keepFiles({ files, cache, from, who, sendTelegram });
  if (go && changes.length) {
    const messageId = burst.at(-1)?.wa_message_id ?? null;
    const done = await (deps.confirm ?? confirmList)({ businessId, from, who, changes, sendTelegram, messageId }, now);
    return { reply: done.reply, buttons: done.buttons ?? null, media: listMedia('done', changes, { route: done.route ?? null, request_id: done.requestId ?? null, ...(Number.isInteger(done.left) && { left: done.left }) }) };
  }
  if (added) {
    const a = afterUpdate(changes);
    return { reply: a.reply, buttons: a.buttons, media: listMedia(a.state, changes, keepOf(list)) };
  }
  if (moved) {
    const a = askAgain(state, changes);
    return { ...a, media: listMedia(state, changes, keepOf(list)) };
  }
  // Nothing to add ("היי", "אוקי", a tap with nothing in the list yet): the open question again, its buttons too.
  if (taps && !mine && !changes.length) return null;
  return { ...askAgain(state, changes), media: listMedia(state, changes, keepOf(list)) };
}

// The confirm of the list ("להתחיל לעבוד על זה", task daadcb01, part 3 of d2449325), by the stage of the site — only
// approved wordings that exist already:
//   live (stage 6)          → the portal's POST /bot/x/request, once (the same list again joins the open request):
//                             opened or joined → OPENED_TEXT with MORE_BUTTONS; over the month's requests (the portal
//                             opens it flagged, Booster parks it) → shortText / shortButtons, and a tap on them goes to
//                             Booster (x2-request-choice.js); 409 not_live or any failure → Diva, below
//   sketches in work (3)    → the whole list in the client's materials in Booster (materialsX2Lead, kind text) →
//                             X2_MATERIALS_KEPT
//   sketches sent / fixes (4–5) → the notes of the sketch in Booster (sketchX2Lead 'notes', as "כן, לשלוח" under the
//                             notes list): SKETCH_NOTES_DONE; no sketch chosen → the choice first (SKETCH_PICK)
//   any other stage, or a failure → the list to Diva in the client's words with one line why (kept on the lead in
//                             Booster as a question, else a line to her), and SKETCH_FAILED ("תודה! העברתי לדיוה…").
// Returns { reply, buttons, route } — route goes on the list row (state 'done'), the list itself is never dropped.
export async function confirmList({ businessId, from, who, changes, sendTelegram, messageId = null }, now = Date.now()) {
  const phone = normalizeIlPhone(from);
  const numbered = changes.map((c, i) => `${i + 1}. ${c}`).join('\n');
  const toDiva = async (why) => {
    let kept;
    try {
      kept = await (deps.question ?? (await import('../booster-client.js')).questionX2Lead)({
        phone, text: `בקשת עדכון (${changes.length} שינויים), ${why}:\n${numbered}`.slice(0, 1000), messageId: null,
      });
    } catch (e) { kept = { ok: false, error: e.message }; }
    if (!kept?.ok) {
      const { notifyDiva, KIND } = await import('./notify.js');
      await notifyDiva({
        kind: KIND.question, client: who,
        text: `📝 ${who} (…${String(from).slice(-4)}) אישר/ה בקשת עדכון של ${changes.length} שינויים, ${why}, והיא לא נשמרה בליד בבוסטר (${kept?.error ?? 'לא ידוע'}):\n${numbered.slice(0, 3000)}`,
      }, { sendTelegram }).catch(() => {});
    }
    const { SKETCH_FAILED } = await import('./x2-sketch.js');
    return { reply: SKETCH_FAILED, buttons: null, route: 'diva' };
  };

  let state = null;
  // Fresh, not the 10-minute copy: the month's quota may have moved since (a request that went to work) — the numbers
  // told here are the portal's of now, the same ones Booster's "received" carries (real environment 26.12).
  try { state = await (deps.state ?? (await import('./x2-menus.js')).expressState)(from, now, { fresh: true }); } catch (e) {
    console.error('[x2-collect] reading the stage failed — Diva:', e.message);
  }
  const { stageOf } = await import('./x2-texts.js');
  const stage = state ? state.stage ?? stageOf(state.status) : null;

  if (stage === 6) {
    let res;
    try {
      const tools = deps.tools ?? (await import('./portal-tools.js')).makePortalTools({ phone, clientRef: null, who, sendTelegram });
      res = await tools.x_request({ changes, mode: 'all' });
    } catch (e) { res = { ok: false, error: e.message }; }
    if (!res?.ok) return toDiva(res?.error === 'not_live' ? 'האתר עוד לא באוויר לפי הפורטל' : `והיא לא נפתחה בפורטל (${res?.error ?? 'לא ידוע'})`);
    // The request counts from now: the next "מה המצב" reads the portal, not the copy of this confirm.
    try { (deps.forgetState ?? (await import('./x2-menus.js')).forgetState)(from); } catch { /* expires by itself */ }
    const R = await import('./x2-requests.js');
    if (res.over_quota && !res.joined) {
      const left = R.quotaLeft(state.quota);
      if (left === null) return toDiva('והיא נפתחה בפורטל מעל הבקשות שנשארו החודש, ולליזי אין את המכסה');
      const units = Number.isInteger(res.units) && res.units > 0 ? res.units : R.unitsOf(changes.length);
      return { reply: R.shortText(units, left, Number(state.quota?.requests_month) || undefined), buttons: R.shortButtons(left), route: 'quota', requestId: res.id ?? null, left };
    }
    return { reply: R.OPENED_TEXT, buttons: R.MORE_BUTTONS, route: res.joined ? 'joined' : 'portal', requestId: res.id ?? null };
  }
  if (stage === 3) {
    let res;
    try {
      res = await (deps.materials ?? (await import('../booster-client.js')).materialsX2Lead)({
        phone, messageId: messageId ?? `x2l:${from}:${now}`, kind: 'text', text: numbered.slice(0, 4000),
      });
    } catch (e) { res = { ok: false, error: e.message }; }
    if (!res?.ok) return toDiva(`בזמן שהסקיצות בעבודה, והיא לא נשמרה בחומרים בבוסטר (${res?.error ?? 'לא ידוע'})`);
    const { X2_MATERIALS_KEPT } = await import('./x2-texts.js');
    return { reply: X2_MATERIALS_KEPT, buttons: null, route: 'materials' };
  }
  if (stage === 4 || stage === 5) {
    const sk = await import('./x2-sketch.js');
    let res;
    try {
      res = await (deps.sketch ?? (await import('../booster-client.js')).sketchX2Lead)({
        phone, action: 'notes', text: changes.join('\n').slice(0, 2000), messageId: messageId ?? `x2l:${from}:${now}`,
      });
    } catch (e) { res = { ok: false, error: e.message }; }
    if (res?.ok) return { reply: sk.SKETCH_NOTES_DONE, buttons: null, route: 'notes' };
    if (res?.error === 'no_sketch_chosen') {
      const { notifyDiva, KIND } = await import('./notify.js');
      await notifyDiva({ kind: KIND.question, client: who, text: `✏️ ${who} (…${String(from).slice(-4)}) כתב/ה תיקונים לסקיצות לפני שבחר/ה סקיצה, והם לא נרשמו בבוסטר:\n${numbered.slice(0, 1000)}` }, { sendTelegram }).catch(() => {});
      return { reply: sk.SKETCH_PICK, buttons: sk.SKETCH_PICK_BUTTONS, route: 'pick' };
    }
    return toDiva(`אחרי הסקיצות, והיא לא נרשמה כתיקונים בבוסטר (${res?.error ?? 'לא ידוע'})`);
  }
  return toDiva(stage ? `בשלב ${stage} מתוך 6 (לא באוויר)` : 'ולליזי אין את מצב האתר');
}
