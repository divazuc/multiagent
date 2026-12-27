// Client-mode turn (spec 2026-11-05 §6.2, stage 3): what happens to a client's
// message after the gate (gate.js) stored it in client_messages.
//
//   A short quiet window by the message (task 64bdb9c3, 26.12; it was 30 s for every
//   message): 2 s for a message with a fixed answer and no model (a greeting, "מה המצב",
//   "נציג", the next charge / the refund date, "תפריט", a typed answer to the open
//   question, a tap), 6 s for any other text, photo, file or voice note. Every new
//   message of the chat resets the timer, so a burst gets ONE answer, at most 15 s after
//   its first message — 30 s while the client sends materials, fixes or sketch notes
//   (or any photo / file / voice note), where no part may be lost or answered apart.
//   Messages of the last 10 minutes since the bot last answered are one turn.
//   Then: the agent (agents/client.js) with the portal tools of this client,
//   one WhatsApp reply, stored as an 'out' row with the request it was about
//   (so a later quote of that reply attaches to the right request).
//
// Never throws to the caller. Timers live in memory: a restart inside the window
// drops that pending answer (the messages stay stored; Diva sees them).
// Media (stage 4, media.js): the burst's photos, files and voice notes are
// fetched and checked before the agent runs (a voice note is transcribed, so
// it is part of the message), and go with the next open_request /
// add_to_request.
// Shadow week (stage 5, shadow.js): while client_shadow is on, the answer is a
// draft in Telegram for Diva, not a WhatsApp message; her corrections are
// examples in the playbook the agent gets.
import { normalizeIlPhone } from '../booster-client.js';
import { mediaLabel, prepareMedia, turnAttachments, pendingMedia } from './media.js';
import { inHandling, outsideHandling, current, once, latencyLine } from './turn-memo.js';

// The quiet windows (ms), each can be set by its env var; the defaults need nothing set on Railway.
export const QUIET_FAST_MS = 2_000;   // LIZI_QUIET_FAST_MS — a message with a fixed answer
export const QUIET_MS = 6_000;        // LIZI_QUIET_MS — any other message
export const QUIET_MAX_MS = 15_000;   // LIZI_QUIET_MAX_MS — the longest a burst waits from its first message
export const QUIET_BATCH_MAX_MS = 30_000; // LIZI_QUIET_BATCH_MAX_MS — the same while materials / fixes / notes / media come in
export function quietWindows(env = process.env) {
  const n = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
  return {
    fast: n(env.LIZI_QUIET_FAST_MS, QUIET_FAST_MS), normal: n(env.LIZI_QUIET_MS, QUIET_MS),
    max: n(env.LIZI_QUIET_MAX_MS, QUIET_MAX_MS), batchMax: n(env.LIZI_QUIET_BATCH_MAX_MS, QUIET_BATCH_MAX_MS),
  };
}
// The client's answer to these questions may come in several messages: never answered before the normal window.
const BATCH_TYPES = new Set(['fix_question', 'sketch_notes_question', 'sketch_direction_question', 'x2_materials_ask']);
const MEDIA_TYPES = new Set(['image', 'document', 'video', 'audio', 'sticker']);
export const BURST_WINDOW_MS = 10 * 60 * 1000;
export const HISTORY_ROWS = 30;
// A client who asked for Diva (decisions 06.11 §3): Lizi stays quiet until Diva
// answers (her own reply re-arms the usual standdown from then), at most a week.
export const WANTS_DIVA_MINUTES = 7 * 24 * 60;

const pending = new Map(); // `${businessId}:${from}` → { timer, running, again, contact, quotedWaId, firstAt, lastAt, fast, batch, timing }
// The messages scheduled for an answer that no turn has read yet (task 137caa25): `${businessId}:${from}` → Map(WhatsApp
// id → when). A message that comes while an answer is being built is stored BEFORE that answer's row, so the cut by the
// last answer (splitTurn) would leave it out of the next turn; by its id it is in, once. In memory: after a restart
// nothing is waiting here and the turn cuts by the last answer as before (no message answered twice).
const unread = new Map();
export function _unreadForTest() { return unread; }
function unreadOf(key, now = Date.now()) {
  const m = unread.get(key);
  if (!m) return new Set();
  for (const [id, at] of m) if (now - at > BURST_WINDOW_MS) m.delete(id);
  if (!m.size) unread.delete(key);
  return new Set(m.keys());
}
function markRead(key, ids) {
  const m = unread.get(key);
  if (!m) return;
  for (const id of ids) m.delete(id);
  if (!m.size) unread.delete(key);
}

// ── seams ────────────────────────────────────────────────────────────────────
let db = null;
export function _setDbForTest(fake) { db = fake; }
// A photo / file with no text, or a bare greeting, and the open question it may not leave (x2-last-question.js): the
// last question with buttons Lizi sent in this chat that the client has not answered yet (Diva 23.12 22:06–22:10).
// Free answers of the agent in between leave it open; a typed answer to it ("כן", "לא", a button's title) closes it.
const MEDIA_ONLY = new Set(['image', 'document', 'video']);
const ASKS_TO_DO = /לבצע\?|לפתוח\?/;
// A question, not a change: price, time, how — the agent answers it (x2-65), also while the sketch choice waits.
// A wish to cancel is x2-cancel.js wantsToCancel (task 4c08b70c): "תבטלו את התמונה השנייה" is notes, not a question.
const ASKS_NOT_NOTES = /כמה|מחיר|עולה|₪|מתי|איך|למה|האם|^\s*מה\s|^\s*מי\s|איפה|דיוה|החזר/;
// "היי", "שלום?", "הי ליזי", "בוקר טוב" — nothing but a greeting (tester 24.12, x2-65 / 74 / 81 / 82).
// Offering or asking to send materials (logo, photos, texts) — answered by Diva's wording while the sketches are in the works.
const MATERIALS_OFFER = /(?:לשלוח|אשלח|שולח|שולחת|שולחים|להעביר|אעביר|לצרף|אצרף)[^\n]{0,30}(?:לוגו|תמונ|טקסט|חומר|קבצ|קובץ)/;
// A bare "continue" from a paying client: "להמשיך", "אני רוצה להמשיך עם האתר", "נמשיך בתהליך".
const CONTINUE_ONLY = /^\s*(?:אני\s+|אנחנו\s+)?(?:רוצה\s+|רוצים\s+|אשמח\s+|נשמח\s+)?(?:להמשיך|נמשיך|ממשיכים)(?:\s+(?:עם|ב|את)\s*(?:ה?אתר|ה?תהליך|העבודה))?[\s.!?]*$/;
// A wish to cancel is x2-cancel.js wantsToCancel (task 4c08b70c): "תבטלו את התמונה השנייה" is a material's note.
const MATERIALS_NOT = /כמה|מחיר|עולה|₪|החזר|דיוה/;
// From a client who cancelled (served to the period's end): coming back, the subscription, a price or a refund.
const CANCELLED_ASK = /לחזור|חוזר|חוזרת|מחדש|לחדש|שוב|התחרט|מנוי|לבטל|ביטול|החזר|כמה|מחיר|עולה|עלות|₪|תשלום|חיוב|לשלם/;
const GREETING_ONLY = /^\s*(?:היי+|הי|שלום|אהלן|הלו+|בוקר טוב|צהריים טובים|ערב טוב)[\s,]*(?:ליזי)?[\s.,!?]*$/;
// A bare "why" ("למה", "רגע, למה?", "למה בדיוק"): in a cancel confirmation the question itself says what happens.
// A wish to cancel or how to ("אני רוצה לבטל…", "איך מבטלים?", "ביטול המנוי"): the cancel flow, not a question about the
// refund. Only the conditional "אם אבטל / נבטל…" is a question (the real model round, 25.12).
const CANCEL_WISH = /מבטל|לבטל|ביטול|תבטל|בטלו|בטלי/;
// A short, explicit typed question on the next charge (Duet 25.12 12:00): "מתי החיוב הבא?", "מתי מחייבים אותי?",
// "מתי יורד התשלום הבא?". The whole message is the question — a complaint, a sum or a mixed question stays with Diva.
const NEXT_CHARGE_ASK = /^\s*(?:ו?מתי\s+(?:(?:יהיה|יבוא|יורד|ירד)\s+)?(?:ה?חיוב|ה?תשלום)(?:\s+ה?חודשי)?\s+(?:ה?בא|הקרוב)|ו?מתי\s+(?:(?:אתם|את)\s+)?(?:מחייבים|מחייבת|תחייבו|תחייבי)\s+אותי(?:\s+(?:שוב|בפעם הבאה|בחודש הבא))?|ו?מתי\s+יורד\s+(?:ה?תשלום|ה?חיוב|הכסף)(?:\s+ה?חודשי)?|(?:ה?חיוב|ה?תשלום)\s+ה?בא\s+מתי)[\s.!?]*$/;
// "כמה אקבל בחזרה?" is a sum, not the date of the refund row: Diva, as the brief asks (25.12). "תוך כמה זמן" is a time.
const REFUND_SUM = /סכום|כמה(?!\s+(?:זמן|ימים))/;
const WHY_ONLY = /^\s*(?:רגע[\s,]*)?(?:אבל\s+)?למה(?:\s+(?:בדיוק|זה|ככה))?[\s.,!?]*$/;
async function openQuestion(businessId, from, message) {
  try {
    const lq = deps.lastQuestion ?? await import('./x2-last-question.js');
    const q = await questionOf(businessId, from, 'openQuestionOf');
    if (!q || q.kind !== 'buttons') return null;
    if (message && lq.answeredByText(q, message, (await import('./guards.js')).isPlainYes)) { q.answered = true; return null; }
    return q;
  } catch { return null; }
}

let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }
export function _pendingForTest() { return pending; }

export function _realDbWith(supabase) {
  return {
    async recentRows(businessId, sessionId) {
      const { data, error } = await supabase.from('client_messages').select('*')
        .eq('business_id', businessId).eq('session_id', sessionId)
        .order('created_at', { ascending: false }).limit(HISTORY_ROWS);
      if (error) throw error;
      return (data ?? []).reverse();
    },
    async requestOfSent(businessId, waMessageId) {
      const { data, error } = await supabase.from('client_messages').select('request_id')
        .eq('business_id', businessId).eq('wa_message_id', waMessageId).eq('direction', 'out').maybeSingle();
      if (error) return null; // request_id column not migrated yet
      return data?.request_id ?? null;
    },
    // Lizi introduces herself in full only the first time (decisions 06.11 §2).
    async hasAnswered(businessId, sessionId) {
      const { data, error } = await supabase.from('client_messages').select('id')
        .eq('business_id', businessId).eq('session_id', sessionId).eq('direction', 'out').limit(1);
      if (error) return true; // unsure → no second intro
      return !!data?.length;
    },
    async saveMedia(id, media) {
      const { error } = await supabase.from('client_messages').update({ media }).eq('id', id);
      if (error) throw error;
    },
    // The chat's last update list (x2-collect.js): Lizi's last answer row of that type, any age.
    async lastList(businessId, sessionId) {
      const { LIST_TYPE } = await import('./x2-collect.js');
      const { data, error } = await supabase.from('client_messages').select('*')
        .eq('business_id', businessId).eq('session_id', sessionId).eq('direction', 'out').eq('message_type', LIST_TYPE)
        .order('created_at', { ascending: false }).limit(1);
      if (error) throw error;
      return data?.[0] ?? null;
    },
    async saveOut(row) {
      let { error } = await supabase.from('client_messages').insert(row);
      if (error && row.request_id !== undefined) {
        const { request_id: _drop, ...rest } = row; // column not migrated yet
        ({ error } = await supabase.from('client_messages').insert(rest));
      }
      if (error) throw error;
    },
  };
}

async function getDb() {
  if (db) return db;
  const { supabase } = await import('../supabase.js');
  return _realDbWith(supabase);
}

// ── the quiet window ─────────────────────────────────────────────────────────

// Which window a message gets (called by the gate, gate.js handleClientMessage): 'fast' for a message with a fixed
// answer and no model — on the express business only, as the fixed answers in answerTurn — 'normal' for anything else.
export async function quietKind({ businessId, from, message }) {
  try {
    if (!(process.env.LIZI_X2 === 'on' && businessId === process.env.LIZI_X2_BUSINESS_ID)) return 'normal';
    if (message?.type === 'interactive' || message?.type === 'button') return 'fast';
    if (message?.type !== 'text') return 'normal';
    const t = String(message?.text?.body ?? '');
    if (!t.trim()) return 'normal';
    if (GREETING_ONLY.test(t) || STATUS_Q.test(t) || NEXT_CHARGE_ASK.test(t)) return 'fast';
    if ((await import('./x2-entry.js')).asksForDiva(t)) return 'fast';
    if ((await import('./x2-menus.js')).wantsMenu(t)) return 'fast';
    if (!CANCEL_WISH.test(t) && !REFUND_SUM.test(t) && (await import('./x2-cancel.js')).asksAboutRefund(t)) return 'fast';
    const lq = deps.lastQuestion ?? await import('./x2-last-question.js');
    const q = lq.openQuestionOf(businessId, from);
    if (q?.kind === 'buttons' && lq.answeredByText(q, t, (await import('./guards.js')).isPlainYes)) return 'fast';
    // An update request being collected (x2-collect.js): every message is answered at once, no model.
    if ((await import('./x2-collect.js')).openList(await (await getDb()).lastList?.(businessId, from))) return 'fast';
    return 'normal';
  } catch { return 'normal'; }
}

// Called by the gate for every stored client message (not stood down).
// quietMs (tests): one fixed window for every message, as before.
const newBurst = (at) => ({ firstAt: at, lastAt: at, fast: true, batch: false, timing: null, lastTiming: null });
export function scheduleClientReply({ businessId, from, message, contact, quiet = 'normal', timing = null }, quietMs = deps.quietMs ?? null) {
  const key = `${businessId}:${from}`;
  const p = pending.get(key) ?? { timer: null, running: false, again: false, burst: null, next: null };
  p.contact = contact;
  if (message?.context?.id) p.quotedWaId = message.context.id;
  const at = Date.now();
  if (message?.id) {
    if (!unread.has(key)) unread.set(key, new Map());
    unread.get(key).set(message.id, at);
  }
  // A message while the answer is being built belongs to the next burst (one answer to it after this one).
  const b = p.running ? (p.next ??= newBurst(at)) : (p.burst ??= newBurst(at));
  b.lastAt = at;
  b.fast = b.fast && quiet === 'fast';
  if (MEDIA_TYPES.has(message?.type)) b.batch = true;
  b.timing ??= timing; // the first message of the burst: the total runs from it
  b.lastTiming = timing ?? b.lastTiming;
  clearTimeout(p.timer);
  pending.set(key, p);
  if (p.running) { p.again = true; return; }
  arm(key, businessId, from, quietMs);
}

function dueIn(b, quietMs, now = Date.now()) {
  if (quietMs != null) return Math.max(0, b.lastAt + quietMs - now);
  const w = quietWindows();
  const quiet = b.fast && !b.batch ? w.fast : w.normal;
  const due = Math.min(b.lastAt + quiet, b.firstAt + (b.batch ? w.batchMax : w.max));
  return Math.max(0, due - now);
}

function arm(key, businessId, from, quietMs) {
  const p = pending.get(key);
  // The turn is a handling of its own (turn-memo.js): never the one of the message that set the timer.
  p.timer = outsideHandling(() => setTimeout(() => fire(key, businessId, from, quietMs), dueIn(p.burst, quietMs)));
  p.timer.unref?.();
}

// After the turn read the chat: an answer to a question whose answer may come in several messages (materials, fixes,
// sketch notes, the direction) waits the normal window since the last message, up to the longer cap.
function holdFor(b, quietMs) {
  return (rows) => {
    if (quietMs != null || !b || b.batch) return false;
    const lastOut = rows.filter((r) => r.direction === 'out').at(-1);
    if (!BATCH_TYPES.has(lastOut?.message_type)) return false;
    b.batch = true;
    return dueIn(b, quietMs) > 0;
  };
}

async function fire(key, businessId, from, quietMs) {
  const p = pending.get(key);
  if (!p?.burst) return;
  p.running = true;
  p.again = false;
  const { contact, quotedWaId, burst: b } = p;
  p.quotedWaId = null;
  const firedAt = Date.now();
  let held = false;
  const type = b.lastTiming?.type ?? b.timing?.type ?? null;
  await inHandling(async () => {
    try {
      held = (await answerTurn({ businessId, from, contact, quotedWaId, hold: holdFor(b, quietMs) })) === HOLD;
    } catch (e) {
      console.error('[client-mode] turn failed:', e.message);
    }
    // One latency line per answered burst (turn-memo.js): no phone, no name, no content.
    if (!held && b.timing?.receivedAt) {
      const h = current();
      const done = Date.now();
      const last = b.lastTiming ?? b.timing;
      const gateMs = last.gateMs ?? null;
      console.log(latencyLine({
        path: 'turn', type, metaMs: last.metaMs, gateMs, waitMs: firedAt - (last.receivedAt + (gateMs ?? 0)),
        prepMs: done - firedAt - h.sendMs, sendMs: h.sendMs, totalMs: done - b.timing.receivedAt,
      }));
    }
  }, { type });
  p.running = false;
  if (held) {
    // Not answered yet: the same burst waits on, with what came meanwhile.
    p.quotedWaId ??= quotedWaId;
    if (p.next) {
      Object.assign(b, { lastAt: p.next.lastAt, fast: b.fast && p.next.fast, batch: true, lastTiming: p.next.lastTiming ?? b.lastTiming });
      p.next = null;
    }
    p.again = false;
    arm(key, businessId, from, quietMs);
    return;
  }
  p.burst = p.next;
  p.next = null;
  if (p.burst) arm(key, businessId, from, quietMs);
  else pending.delete(key);
}

export const HOLD = Symbol('hold');

// ── one turn ─────────────────────────────────────────────────────────────────

const rowText = (r) => {
  if (r.direction === 'out') return r.sent_text ?? r.text ?? '';
  const media = (r.media ?? []).map(mediaLabel).join(' ');
  return [media, r.text && r.text !== r.media?.[0]?.caption ? r.text : ''].filter(Boolean).join(' ');
};

// The rows of this turn: the client's messages after the bot's last answer, and the ones still waiting for a turn
// (`waiting`: their WhatsApp ids, stored before that answer while it was being built), inside the burst window.
// Everything before them is history. A late message is read as the client wrote it: `seen` is the chat as it was then
// (the answers after it are not in it, nor in the history), and `lateAt` its time — a question sent after it was not
// seen, so the message never answers it (never a "כן" to a question the client had not read). `consumed`: a message
// of the client already came after the last answer it saw (the one the earlier turn answered), so that answer's
// question is answered already — the late message confirms nothing (never a second cancel or order). The history then
// ends with the client's message, where no confirmation guard finds a question (guards.js lastAssistantText).
export function splitTurn(rows, now = Date.now(), waiting = null) {
  let lastOut = -1;
  rows.forEach((r, i) => { if (r.direction === 'out') lastOut = i; });
  const isLate = (r, i) => i <= lastOut && !!r.wa_message_id && !!waiting?.has(r.wa_message_id);
  const inWindow = (r) => now - new Date(r.created_at).getTime() <= BURST_WINDOW_MS;
  const first = rows.findIndex((r, i) => isLate(r, i) && r.direction === 'in' && r.handled === 'client_mode' && inWindow(r));
  const cut = first >= 0 ? first : lastOut + 1;
  const burst = rows.filter((r, i) => (i > lastOut || (first >= 0 && i >= first && isLate(r, i)))
    && r.direction === 'in' && r.handled === 'client_mode' && inWindow(r));
  const seen = first >= 0 ? [...rows.slice(0, first), ...burst] : rows;
  const history = rows.slice(0, cut).map((r) => ({ role: r.direction === 'out' ? 'assistant' : 'user', content: rowText(r) }));
  const lastSeenOut = rows.slice(0, cut).findLastIndex((r) => r.direction === 'out');
  const consumed = first >= 0 && rows.slice(lastSeenOut + 1, first).some((r) => r.direction === 'in');
  return { burst, history, seen, lateAt: first >= 0 ? new Date(rows[first].created_at).getTime() : null, consumed };
}

// The chat's last question with buttons (x2-last-question.js), as the client of this turn saw it: one sent after the
// late message of the turn (splitTurn lateAt), or one already answered (consumed), is none.
const lateTurns = new Map(); // `${businessId}:${from}` → { lateAt, consumed }, while that turn runs
async function questionOf(businessId, from, which) {
  const lq = deps.lastQuestion ?? await import('./x2-last-question.js');
  const q = lq[which]?.(businessId, from);
  const late = lateTurns.get(`${businessId}:${from}`);
  return q && late && (late.consumed || q.at > late.lateAt) ? null : q;
}

async function expressKnown(from) {
  try {
    const menus = deps.menus ?? await import('./x2-menus.js');
    return Boolean(await menus.expressState(from));
  } catch { return false; }
}

// A question about where things stand — short, about the sketches / the site / readiness / time.
const STATUS_Q = /^(?:היי,?\s*|שלום,?\s*)?(?:מתי|מה עם|מה קורה עם|מה המצב|כמה זמן)[^\n]{0,40}(?:סקיצ|אתר|מוכנ|מוכן|יגיע|מצב)|^(?:היי,?\s*)?מה המצב\??$/;

// The express state from Booster and its stage (1–6); unknown → null. Once per turn (turn-memo.js).
function expressStatus(from) {
  return once(`express-status:${from}`, () => readExpressStatus(from));
}
async function readExpressStatus(from) {
  try {
    const menus = deps.menus ?? await import('./x2-menus.js');
    const state = await menus.expressState(from);
    const { stageOf } = await import('./x2-texts.js');
    const stage = state ? (state.stage ?? stageOf(state.status)) : null;
    return stage ? { state, stage } : null;
  } catch { return null; }
}

// E2 (LIZI_X2_MENUS=on): a paying express client gets Lizi's express book
// (x2-book.js, Diva's scripts of 02.12) on top of the 06.11 one. Not an express
// client, or the portal cannot tell: the 06.11 book, as today.
async function forExpress(from, playbook) {
  try {
    const menus = deps.menus ?? await import('./x2-menus.js');
    const state = menus.menusOn() ? await menus.expressState(from) : null;
    if (!state) return playbook;
    const { refundUntil, paidAtOf } = await import('./x2-cancel.js');
    return (await import('./x2-book.js')).expressPlaybook(playbook, {
      pkg: state.pkg ?? null,
      refund: { until: refundUntil(state), paid_at: paidAtOf(state), business: state.business_name ?? null, used: state.refund_used === true, cancelled: state.status === 'x2_cancelled' },
    });
  } catch (e) {
    console.error('[client-mode] express check failed — the 06.11 book:', e.message);
    return playbook;
  }
}

// The materials of one turn to Booster (booster-client.js materialsX2Lead), each message once (its WhatsApp id). What
// Booster did not keep → one line to Diva with what was sent (the files stay in the WhatsApp chat). The client gets the
// approved "העברתי לדיוה" either way.
async function keepMaterials({ burst, cache, from, who, sendTelegram, sketch, sketching = false }) {
  const toBooster = deps.materials ?? (await import('../booster-client.js')).materialsX2Lead;
  const phone = normalizeIlPhone(from);
  const failed = [];
  for (const r of burst) {
    const m = r.media?.[0] ?? null;
    const got = m?.id ? cache.get(m.id) : null;
    const text = m ? (m.transcript ?? m.caption ?? r.text ?? null) : r.text;
    const res = m && !got
      ? { ok: false, error: m.state ?? 'not_downloaded' }
      : await toBooster({
        phone, messageId: r.wa_message_id ?? `${from}:${r.created_at}`, kind: m ? m.type : 'text', text,
        file: got ? { name: got.name, mime: got.mime, bytes: got.bytes } : null,
      }).catch((e) => ({ ok: false, error: e.message }));
    if (!res?.ok) failed.push({ label: m ? mediaLabel(m) : `"${String(r.text ?? '').slice(0, 300)}"`, error: res?.error });
  }
  if (failed.length) {
    const { notifyDiva, KIND } = await import('./notify.js');
    await notifyDiva({
      kind: KIND.question, client: who,
      text: `📎 ${who} (…${String(from).slice(-4)}) שלח/ה חומרים לאתר, והם לא נשמרו בחומרים של הלקוח בבוסטר (${[...new Set(failed.map((f) => f.error))].join(', ')}): ${failed.map((f) => f.label).join(' ')}. הקבצים בשיחה בוואטסאפ; כדאי לשמור אותם בחומרים שלו/ה, כדי שייכנסו לאתר אחרי בחירת הסקיצה.`,
    }, { sendTelegram }).catch(() => {});
  }
  // Kept, all of it, while the sketches are in the works → Diva's 23:50 line; anything else → the "העברתי לדיוה" as before.
  return !failed.length && sketching ? (await import('./x2-texts.js')).X2_MATERIALS_KEPT : sketch.SKETCH_FAILED;
}

// [חדש 6] for a paying express client (task b7c3e912, x2-66): after the handoff Lizi is quiet, and the first message the
// client writes then goes to Diva with its words — once. In this process only (a restart forgets it: the chat is there).
const handoffs = new Map(); // `${businessId}:${from}` → { at, sent, who }
export function _clearHandoffsForTest() { handoffs.clear(); }
export async function afterHandoff({ businessId, from, message }, { sendTelegram } = {}, now = Date.now()) {
  const k = `${businessId}:${from}`;
  const h = handoffs.get(k);
  if (!h || h.sent || now - h.at > WANTS_DIVA_MINUTES * 60 * 1000) return false;
  h.sent = true;
  const t = message?.text?.body ?? message?.interactive?.button_reply?.title ?? message?.interactive?.list_reply?.title
    ?? message?.button?.text ?? message?.[message?.type]?.caption ?? `(${message?.type === 'audio' ? 'הקלטה' : message?.type === 'image' ? 'תמונה' : 'הודעה'})`;
  const { notifyDiva, KIND } = await import('./notify.js');
  await notifyDiva({ kind: KIND.contact, client: h.who, text: `${h.who} (…${String(from).slice(-4)}) כתב/ה לך (אחרי שביקש/ה לדבר איתך): "${String(t).slice(0, 300)}"` }, { sendTelegram }).catch(() => {});
  return true;
}

export async function answerTurn({ businessId, from, contact, quotedWaId = null, hold = null }, now = Date.now()) {
  const store = await getDb();
  // In parallel with the chat (turn-memo.js, once in this turn): whether Diva is in the chat, and on the express
  // business the client's express state (the portal and Booster), which most fixed answers below need.
  const isStoodDown = deps.standdown ?? (await import('../coexistence.js')).standdownActive;
  const stoodDownP = Promise.resolve().then(() => isStoodDown(from, { businessId }));
  stoodDownP.catch(() => {});
  if (current() && process.env.LIZI_X2 === 'on' && businessId === process.env.LIZI_X2_BUSINESS_ID) expressStatus(from);
  const rows = await store.recentRows(businessId, from);
  if (hold?.(rows)) return HOLD;
  const key = `${businessId}:${from}`;
  const { burst, history, seen, lateAt, consumed } = splitTurn(rows, now, unreadOf(key, now));
  // Every message this turn read is taken: answered here, never again (its id leaves the waiting list).
  markRead(key, rows.filter((r) => r.direction === 'in' && r.wa_message_id).map((r) => r.wa_message_id));
  if (!burst.length) return null;
  if (lateAt == null) return turnOf({ businessId, from, contact, quotedWaId, store, stoodDownP, isStoodDown, rows, burst, history }, now);
  lateTurns.set(key, { lateAt, consumed });
  try {
    return await turnOf({ businessId, from, contact, quotedWaId, store, stoodDownP, isStoodDown, rows: seen, burst, history }, now);
  } finally {
    lateTurns.delete(key);
  }
}

async function turnOf({ businessId, from, contact, quotedWaId, store, stoodDownP, isStoodDown, rows, burst, history }, now) {

  if (await stoodDownP) return null; // Diva took over meanwhile

  // Before the agent reads the burst: check and transcribe its media (saved on the rows).
  const saveMedia = store.saveMedia?.bind(store);
  const mediaDeps = { businessId, saveMedia, ...(deps.media ?? {}) };
  const cache = await prepareMedia(burst, mediaDeps).catch((e) => {
    console.error('[client-mode] media check failed:', e.message);
    return new Map();
  });

  const send = deps.send ?? (await import('../wa-send.js')).sendWhatsAppMessage;
  const shadow = deps.shadow ?? await import('./shadow.js');
  const sendTelegram = deps.sendTelegram ?? (await import('../approvals.js')).sendTelegramText;
  const clients = contact?.clients ?? [];
  const who = clients[0]?.contact_name ?? contact?.name ?? 'לקוח';
  const message = burst.map(rowText).filter(Boolean).join('\n');
  // Only taps of buttons (an old button the routers did not take): a button's title, never the client's own words —
  // not a fix, not the sketch notes (task 5a76afe3: "כן, לבטל ולקבל החזר" became a list of changes). The direction
  // question below has a button of its own ("להתחיל בלי הערות"), so a tap there stays its answer.
  const tapsOnly = burst.every((r) => r.message_type === 'interactive' || r.message_type === 'button');

  // Stage 6: the answer to "מה צריך לתקן?" (after a tap on "עוד לא, צריך תיקונים") is the fix.
  const lastOut = rows.filter((r) => r.direction === 'out').at(-1);
  const { FIX_TYPE, recordFix } = deps.updates ?? await import('./updates.js');
  // A wish to talk to Diva or a person is never the fix, the notes or the direction (x2-66): the handoff below.
  const wantsPerson = Boolean(message) && (await import('./x2-entry.js')).asksForDiva(message);
  // Nor is a wish to cancel the subscription or to get the money back, on the express business (task 4c08b70c): the
  // menu's cancel question below. The site's own cancels ("תבטלו את התמונה השנייה") stay the fix / the notes.
  const wantsCancel = Boolean(message) && !tapsOnly && process.env.LIZI_X2 === 'on' && businessId === process.env.LIZI_X2_BUSINESS_ID
    && (await import('./x2-cancel.js')).wantsToCancel(message);
  if (lastOut?.message_type === FIX_TYPE && lastOut.request_id && message && !tapsOnly && !wantsPerson && !wantsCancel) {
    await recordFix({ businessId, from, contact, requestId: lastOut.request_id, note: message.slice(0, 4000) });
    return null;
  }
  // Express 2.0: the answer to the sketches' changes question is the notes (or "הכל מושלם") — to Booster.
  const sketch = deps.sketch ?? await import('./x2-sketch.js');
  if (lastOut?.message_type === sketch.SKETCH_NOTES_TYPE && message && !tapsOnly && !wantsPerson && !wantsCancel) {
    const last = burst.at(-1);
    await sketch.recordSketchNotes({ businessId, from, contact, note: message.slice(0, 2000), messageId: last.wa_message_id ?? `${from}:${last.created_at}` });
    return null;
  }
  // The answer to the extra sketch's direction question (after its payment) is the direction — to Booster.
  if (lastOut?.message_type === sketch.SKETCH_DIRECTION_TYPE && message && !wantsPerson && !wantsCancel) {
    const last = burst.at(-1);
    await sketch.recordSketchDirection({ businessId, from, contact, note: message.slice(0, 2000), messageId: last.wa_message_id ?? `${from}:${last.created_at}` });
    return null;
  }

  let reply;
  let requestId = null;
  let silence = false;
  let buttons = null;
  // Express clients (tester 4b #12, #11, 23.12), fixed answers before the agent, only Diva's approved wording:
  //   "נציג" / an explicit wish to talk to Diva → the handoff sentence, a line to Diva, and Lizi quiet in the chat;
  //   only stickers → "בסדר גמור. אני כאן אם תצטרכו משהו." with the menu.
  const x2Biz = process.env.LIZI_X2 === 'on' && businessId === process.env.LIZI_X2_BUSINESS_ID;
  let status = null;
  let openQ = null;
  const x2Texts = x2Biz ? await import('./x2-texts.js') : null;
  const { asksForDiva } = x2Biz ? await import('./x2-entry.js') : {};
  // A typed answer to the open question closes it, whoever answers the turn (the agent, as before).
  if (x2Biz && message) openQ = await openQuestion(businessId, from, message);
  const mediaOnly = burst.every((r) => MEDIA_ONLY.has(r.message_type) && !r.text && !r.media?.[0]?.caption);
  const greeting = x2Biz && GREETING_ONLY.test(message);
  // An update request being collected after "בקשת עדכון" (x2-collect.js, task d2449325): each message is an update and
  // gets Diva's approved line at once; anything that is not an update goes on below, and the list stays.
  let collected = null;
  let fixed = false;
  let outType = 'text';
  const collect = x2Biz && message ? deps.collect ?? await import('./x2-collect.js') : null;
  if (collect?.collects(contact)) {
    collected = await collect.collectTurn({
      store, businessId, from, who, burst, lastOut, lastQ: await questionOf(businessId, from, 'lastQuestionOf'), openQ, asksForDiva, sendTelegram, cache,
      isLive: async () => (status ??= await expressStatus(from))?.stage === 6,
    }, now).catch((e) => { console.error('[client-mode] update list failed — on as before:', e.message); return null; });
    if (collected) {
      reply = collected.reply;
      buttons = collected.buttons;
      outType = collect.LIST_TYPE;
      fixed = true;
    }
  }
  if (greeting && !openQ && !collected && (status = await expressStatus(from))) {
    // A bare greeting, no open question (x2-81 "שלום?"): a live client gets the greeting and the main menu, one not
    // live yet the current stage — as for an old button. The menu module sends and records it itself.
    const menus = deps.menus ?? await import('./x2-menus.js');
    const id = status.stage === 6 ? 'x2m:menu' : 'x2m:status';
    const r = menus.menusOn?.() === false ? null : await menus.handlePaidMenu({
      businessId, from, contact, message: { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: '' } } }, text: null,
    }, now).catch((e) => { console.error('[client-mode] greeting menu failed — the agent answers:', e.message); return null; });
    if (r?.handled) return r.done;
  }
  // Materials (Diva 24.12.2026 15:01): what the client sends after "שליחת חומרים" while the sketches are in the works —
  // or a photo / a file with nothing else while they are — is kept at once in the client's materials in Booster, and
  // joins the site after the sketch is chosen. A client the portal does not know: the same after any materials prompt.
  // "קיבלתי ושמרתי" keeps the prompt open (real environment 27.12: a text after a photo went to Diva, not to the
  // materials); a question, "מה המצב", asking for Diva, a cancel, a refund, a price or a charge in plain text is never
  // kept as a material — it goes on to its own flow.
  let materials = false;
  if (x2Biz && x2Texts) {
    const asksBack = !!message && !burst.some((r) => r.media?.length)
      && (/\?\s*$/.test(message) || STATUS_Q.test(message) || MATERIALS_NOT.test(message) || wantsCancel || NEXT_CHARGE_ASK.test(message) || asksForDiva(message));
    const asked = lastOut?.message_type === x2Texts.MATERIALS_TYPE && !asksBack;
    if (asked || (mediaOnly && !(openQ ??= await openQuestion(businessId, from, null)))) {
      status ??= await expressStatus(from);
      materials = asked ? (status?.stage === 3 || !clients.length) : status?.stage === 3;
    }
  }
  // Fixed, approved wording (as the menus, and the update list above): it goes out at once, also in the shadow week.
  // A client the portal knows, whose subscription was cancelled (x2_cancelled, served to its period's end): the portal
  // has no site state for him, so the agent answered blind — "כשביטלתם, קיבלתם החזר מלא?" and nothing to Diva (real
  // model round 25.12). A message about coming back, the subscription, a price or a refund goes to Diva with its words.
  let boosterOnly = !clients.length ? contact?.booster ?? null : null;
  if (x2Biz && clients.length === 1 && message && !mediaOnly && CANCELLED_ASK.test(message)) {
    try {
      const st = await (deps.menus ?? await import('./x2-menus.js')).expressState(from);
      if (st?.status === 'x2_cancelled') boosterOnly = { status: st.status, business: clients[0]?.client_name ?? null, portalKnows: true };
    } catch { /* unknown → the agent, as before */ }
  }
  // A wish to cancel the subscription or to get the money back, typed or recorded, at any stage after the confirm (task
  // 4c08b70c: on live, client mode off, "אני רוצה לבטל את המנוי" got "העברתי לדיוה" — only the menu's row asked): the
  // menu's "לבטל את המנוי", the same way as before the confirm (x2-confirm.js cancelAsMenu, x2-cancel.js wantsToCancel) —
  // the refund question inside the 30 days, the cancel question after them or when the refund was used. Not while the
  // cancel question is open (its answer is cancelTurn's), nor with a wish for Diva (the handoff). Cancelled already, or a
  // state the menu cannot answer → on as before. The portal does not know the client (Booster's state only) → as before:
  // nothing is promised, Diva gets a line.
  if (wantsCancel && !collected && !materials && !wantsPerson && !mediaOnly
      && (clients.length === 1 ? !boosterOnly : !!boosterOnly && !boosterOnly.portalKnows)) {
    const q = await questionOf(businessId, from, 'lastQuestionOf');
    const known = clients.length === 1
      || await (deps.menus ?? await import('./x2-menus.js')).expressState(from).then((st) => !!st && st.source !== 'booster', () => false);
    if (!q?.ids?.has?.('x2x:yes') && !q?.ids?.has?.('x2x:no') && known) {
      const { cancelAsMenu } = await import('./x2-confirm.js');
      if (await cancelAsMenu({ businessId, from, text: message, contact, menus: deps.menus ?? null, env: process.env })) return 'cancel';
    }
  }
  // A free question about the refund, no cancel question open (real model round, task 5a76afe3): "אם אבטל עכשיו אני מקבל
  // את הכסף בחזרה?" got "אני לא בטוחה" although Booster sent the date, and "אם אני לא מרוצה אפשר לקבל החזר?" got the
  // cancel question. The approved answer of the "עד מתי החזר מלא" row from the client's own date: inside the 30 days
  // "אפשר לקבל החזר מלא עד …", after them "תקופת ההחזר המלא הסתיימה ב-…", the refund used: its line; no date → Diva.
  // Nothing is cancelled. An explicit wish to cancel ("אני רוצה לבטל…") stays the agent's cancel flow.
  // A paying client the portal knows by phone only (task 31c2d903) too, when the portal has its x_state (its dates).
  if (!collected && x2Biz && (clients.length === 1 ? !boosterOnly : !!boosterOnly && !boosterOnly.portalKnows) && message && !mediaOnly && !materials && !openQ?.ids?.has('x2x:yes')
      && (NEXT_CHARGE_ASK.test(message) || !CANCEL_WISH.test(message) && !REFUND_SUM.test(message) && (await import('./x2-cancel.js')).asksAboutRefund(message))
      && (clients.length === 1 || await (deps.menus ?? await import('./x2-menus.js')).expressState(from).then((st) => !!st && st.source !== 'booster', () => false))) {
    // The same row as the billing menu's tap: "מתי החיוב הבא" (x2m:bill:next) or "עד מתי החזר מלא" (x2m:bill:refund).
    const id = NEXT_CHARGE_ASK.test(message) ? 'x2m:bill:next' : 'x2m:bill:refund';
    const menus = deps.menus ?? await import('./x2-menus.js');
    const r = menus.menusOn?.() === false ? null : await menus.handlePaidMenu({
      businessId, from, contact, message: { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: '' } } }, text: null,
    }, now).catch((e) => { console.error('[client-mode] billing answer failed — the agent answers:', e.message); return null; });
    if (r?.handled) return r.done;
  }
  if (collected) {
    // answered above
  } else if (materials) {
    reply = await keepMaterials({ burst, cache, from, who, sendTelegram, sketch, sketching: status?.stage === 3 });
    if (reply === x2Texts.X2_MATERIALS_KEPT) outType = x2Texts.MATERIALS_TYPE;
    fixed = true;
  } else if (x2Biz && asksForDiva(message)) {
    reply = x2Texts.X2_HANDOFF_DIVA;
    silence = true;
    const { notifyDiva, KIND } = await import('./notify.js');
    await notifyDiva({ kind: KIND.contact, client: who, text: `${who} (…${String(from).slice(-4)}) מחכה שתיצרי איתו/ה קשר. ההודעה: "${message.slice(0, 300)}"` }, { sendTelegram }).catch(() => {});
  } else if (greeting && openQ) {
    // A bare greeting while a question waits (Diva 23.12 22:07–22:10, x2-65 / x2-74): the question again, its buttons too.
    reply = openQ.args.text;
    buttons = openQ.args.buttons;
  } else if (x2Biz && openQ?.ids?.has('x2x:yes') && WHY_ONLY.test(message)) {
    // "למה" in the middle of a cancel confirmation (tester x2-74~2): the approved question answers it (what is cancelled,
    // what is refunded, what is deleted) — Lizi sends it again with the same buttons, never "מה הכוונה?".
    reply = openQ.args.text;
    buttons = openQ.args.buttons;
  } else if (x2Biz && openQ?.ids?.has('x2x:yes') && (await import('./x2-cancel.js')).asksAboutRefund(message)) {
    // "כמה אקבל בחזרה?" in the middle of a cancel confirmation (tester x2-74 turn 4): a fixed answer from the approved
    // facts by the client's real state, then the same question with its buttons. No approved wording for the state →
    // Diva's "not sure" sentence, the question to her, and the question again.
    const C = await import('./x2-cancel.js');
    let state = null;
    try { state = await (deps.menus ?? await import('./x2-menus.js')).expressState(from); } catch { state = null; }
    const text = C.refundAnswer(openQ.args.text, state, now);
    buttons = openQ.args.buttons;
    if (text) reply = text;
    else {
      reply = `${x2Texts.X2_UNSURE}\n\n${C.cancelQuestionOf(openQ.args.text)}`;
      const { notifyDiva, KIND } = await import('./notify.js');
      await notifyDiva({ kind: KIND.question, client: who, text: `💸 ${who} (…${String(from).slice(-4)}) שאל/ה באמצע אישור הביטול: "${message.slice(0, 300)}". אין לליזי נוסח מאושר למצב שלו/ה (${state ? 'תקופת ההחזר נסגרה או שההחזר נוצל מאז השאלה' : 'מצב הלקוח לא נקרא מבוסטר'}), ולכן כדאי לענות לו/ה בעצמך. ליזי חזרה על שאלת האישור.` }, { sendTelegram }).catch(() => {});
    }
  } else if (x2Biz && !openQ && MATERIALS_OFFER.test(message) && !MATERIALS_NOT.test(message) && (status ??= await expressStatus(from))?.stage === 3) {
    // "אפשר לשלוח לכם את הלוגו?" / "שכחתי לשלוח תמונות" while the sketches are in the works (real model round 25.12:
    // the agent asked "לאן באתר?" and kept the photo for a request). Diva's 15:01 wording, as the "שליחת חומרים" button;
    // what comes next is kept in the client's materials in Booster (the MATERIALS_TYPE prompt above).
    reply = x2Texts.X2_MATERIALS_SKETCHING;
    outType = x2Texts.MATERIALS_TYPE;
    fixed = true;
  } else if (x2Biz && STATUS_Q.test(message) && (status = await expressStatus(from))) {
    // "מתי זה מוכן?" / "מה עם הסקיצות?" / "מה המצב?" (tester 4b #3): never "no open request" or "not sure".
    // The sketches in the works (stage 3) → the approved "the work on the sketches already started"; any other
    // stage → the approved status message (x2 script "status") with its buttons, as for a returning client.
    if (status.stage === 3) reply = x2Texts.X2_CONFIRM_ALREADY;
    else {
      reply = x2Texts.paidStatusText(status.state, { business: clients[0]?.client_name ?? null, now });
      buttons = [x2Texts.MENU_BUTTONS.request, x2Texts.MENU_BUTTONS.materials];
    }
  } else if (x2Biz && openQ?.ids?.has('x2s:1') && message && !ASKS_NOT_NOTES.test(message)) {
    // Changes written before a sketch was chosen (22.12 16:42, x2-60): the notes to Diva, and the choice again with its
    // buttons — the approved SKETCH_PICK. A question (price, when, how) still goes to the agent.
    reply = sketch.SKETCH_PICK;
    buttons = sketch.SKETCH_PICK_BUTTONS;
    const { notifyDiva, KIND } = await import('./notify.js');
    await notifyDiva({ kind: KIND.question, client: who, text: `✏️ ${who} (…${String(from).slice(-4)}) כתב/ה תיקונים לסקיצות לפני שבחר/ה סקיצה, והם לא נרשמו בבוסטר:\n${message.slice(0, 1000)}` }, { sendTelegram }).catch(() => {});
  } else if (x2Biz && burst.every((r) => r.message_type === 'sticker')) {
    reply = x2Texts.X2_WAIT_OK;
    buttons = [x2Texts.MENU_BUTTONS.menu];
  } else if (x2Biz && mediaOnly && (openQ ??= await openQuestion(businessId, from, null))) {
    // A photo or a file with no text while a question waits (Diva 23.12 22:06, x2-74 / 81 / 82): never "what to do
    // with it?". In a change request ("לבצע?") it stays with the request (attached when it opens); in a cancel
    // confirmation (or any other) it goes to Diva. Either way Lizi asks the open question again, its buttons too.
    reply = openQ.args.text;
    buttons = openQ.args.buttons;
    if (!ASKS_TO_DO.test(openQ.args.text)) {
      const { notifyDiva, KIND } = await import('./notify.js');
      await notifyDiva({ kind: KIND.question, client: who, text: `📎 ${who} (…${String(from).slice(-4)}) שלח/ה ${burst.map((r) => mediaLabel(r.media?.[0] ?? { type: r.message_type })).join(' ')} בלי טקסט, באמצע השאלה "${openQ.args.text.split('\n').at(-1).slice(0, 120)}". הקובץ בשיחה; ליזי חזרה על השאלה.` }, { sendTelegram }).catch(() => {});
    }
  } else if (x2Biz && mediaOnly && (status ??= await expressStatus(from))?.state?.charge_failed) {
    // A photo with no text after a failed charge, no question open (Diva 23.12 22:06, x2-82): it goes to Diva, and
    // the client gets the approved "העברתי לדיוה" — never "what to do with it?".
    reply = sketch.SKETCH_FAILED;
    const { notifyDiva, KIND } = await import('./notify.js');
    await notifyDiva({ kind: KIND.question, client: who, text: `📎 ${who} (…${String(from).slice(-4)}) שלח/ה ${burst.map((r) => mediaLabel(r.media?.[0] ?? { type: r.message_type })).join(' ')} בלי טקסט, אחרי שהחיוב החודשי לא עבר. הקובץ בשיחה.` }, { sendTelegram }).catch(() => {});
  } else if ((!clients.length && contact?.booster && (await import('./x2-entry.js')).wantsResume(message)
      // The portal knows the client (real model round 25.12): "אני רוצה להמשיך עם האתר" at the sketches got "אין לכם
      // בקשות פתוחות" from the agent. A bare "continue" is the site's status here too — not under the cancel question,
      // whose "להמשיך עם האתר" keeps the site (the agent's approved line).
      || x2Biz && clients.length === 1 && CONTINUE_ONLY.test(message)
        && !(await questionOf(businessId, from, 'lastQuestionOf'))?.ids?.has('x2x:no'))
    && (status ??= await expressStatus(from))) {
    // "שאלון", "לשלם", "להמשיך" from a client who already paid (a91d5c37): the site's status, never the questionnaire.
    reply = x2Texts.paidStatusText(status.state, { business: contact?.booster?.business ?? clients[0]?.client_name ?? null, now });
    { const late = x2Texts.sketchesLateNotice({ from, who, state: status.state }, now); if (late) { const { notifyDiva, KIND } = await import('./notify.js'); await notifyDiva({ kind: KIND.question, client: who, text: late }, { sendTelegram }).catch(() => {}); } }
    buttons = [x2Texts.MENU_BUTTONS.request, x2Texts.MENU_BUTTONS.materials];
    fixed = true;
  } else if (boosterOnly) {
    // A client who paid by Booster and the portal does not know (24.12 14:58), or one who cancelled whose site state
    // the portal does not have (boosterOnly above): no portal request can be opened — the
    // question (or the request) goes to Diva with its words, kept on the lead in Booster with "עניתי" when it can be.
    const { notifyDiva, KIND } = await import('./notify.js');
    const { normalizePlaybook } = await import('./playbook.js');
    // "כן, לבטל" under the cancel / refund question (path 24.12): no portal client to record the cancel on — nothing is
    // recorded and no refund is promised (fail closed); Diva gets the cancel itself, not a bare "כן, לבטל".
    const lastQ = (await questionOf(businessId, from, 'lastQuestionOf'));
    const C = await import('./x2-cancel.js');
    const cancelYes = lastQ?.ids?.has('x2x:yes') && C.confirmsRefund(message);
    // The portal knows the client by phone (x_state, task 31c2d903): the cancel after "כן" and the add-on's price and
    // order go there, as for a portal contact (x2-phone-only.js). A record the portal did not take → below, fail closed.
    const own = x2Biz && !boosterOnly.portalKnows && !mediaOnly
      ? await (deps.phoneOnly ?? (await import('./x2-phone-only.js')).phoneOnlyTurn)({ from, who, message, history, sendTelegram, now })
        .catch((e) => { console.error('[client-mode] phone-only turn failed — Diva, as before:', e.message); return null; })
      : null;
    let kept = null;
    if (own && !own.failed) {
      reply = own.reply;
      buttons = own.buttons ?? null;
      kept = { ok: true };
    } else if (cancelYes || own?.failed) {
      kept = { ok: false };
      await notifyDiva({
        kind: KIND.question, client: who,
        text: `💸 ${who} (…${String(from).slice(-4)}) אישר/ה ביטול מנוי ("${message.slice(0, 100)}") אחרי השאלה של ליזי. שילם/ה לפי בוסטר (${boosterOnly.status}), ${boosterOnly.portalKnows ? 'לפורטל אין את מצב האתר' : own?.failed ? `הפורטל לא קיבל את רישום הביטול (${own.failed})` : 'הפורטל לא מכיר את הטלפון'}, ולכן ליזי לא רשמה ביטול ולא הבטיחה החזר. כדאי לבדוק אם מגיע החזר ולבטל בעצמך.`,
      }, { sendTelegram }).catch(() => {});
    } else try { kept = await (deps.question ?? (await import('../booster-client.js')).questionX2Lead)({ phone: normalizeIlPhone(from), text: message.slice(0, 1000), messageId: burst.at(-1)?.wa_message_id ?? null }); } catch (e) { kept = { ok: false, error: e.message }; }
    if (!kept?.ok && !cancelYes && !own?.failed) {
      await notifyDiva({
        kind: KIND.question, client: who,
        text: `🙋 ${who} (…${String(from).slice(-4)}) ${boosterOnly.portalKnows ? 'ביטל/ה את המנוי לפי בוסטר (x2_cancelled), ולפורטל אין את מצב האתר שלו/ה' : `שילם/ה לפי בוסטר (${boosterOnly.status}), הפורטל לא מכיר את הטלפון`}, וכתב/ה לליזי: "${message.slice(0, 1000)}". ליזי ענתה שהעברת לך. ${boosterOnly.portalKnows ? 'כדאי לענות לו/ה בעצמך.' : 'כדאי לענות לו/ה ולבדוק שהפורטל מכיר את הטלפון.'}`,
      }, { sendTelegram }).catch(() => {});
    }
    if (!own || own.failed) reply = normalizePlaybook(null).voice.hold_phrase;
    fixed = true;
  } else if (clients.length !== 1) {
    // A phone at two clients: which one is Diva's call for now (pilot is 1–2 clients).
    const { notifyDiva, KIND } = await import('./notify.js');
    await notifyDiva({
      kind: KIND.question, client: who,
      text: `🙋 מצב לקוחות · ${who} (…${String(from).slice(-4)}) רשום אצל ${clients.length} לקוחות: ${clients.map((c) => c.client_name).join(', ')}\n"${message}"`,
    }, { sendTelegram }).catch(() => {});
    const { normalizePlaybook } = await import('./playbook.js');
    reply = normalizePlaybook(null).voice.hold_phrase;
  } else {
    const c = clients[0];
    const { withCorrections } = await import('./shadow.js');
    const [{ loadPlaybook }, { runClientAgent }, { makePortalTools }] = await Promise.all([
      import('./playbook.js'), deps.agent ? { runClientAgent: deps.agent } : import('../../agents/client.js'), import('./portal-tools.js'),
    ]);
    const quoted = quotedWaId ? await store.requestOfSent(businessId, quotedWaId) : null;
    const attachments = turnAttachments(rows, { ...mediaDeps, cache, now });
    const tools = deps.tools ?? makePortalTools({
      phone: normalizeIlPhone(from), clientRef: c.client_ref, who: `${who} (${c.client_name ?? c.client_ref})`, sendTelegram, attachments,
    });
    // A paying express client met Lizi already (the welcome, the code, the payment messages — not all of them are
    // rows here): never the full intro again in the middle of the conversation (tester 4b #8).
    const met = rows.some((r) => r.direction === 'out') || (await store.hasAnswered?.(businessId, from)) !== false
      || (x2Biz && await expressKnown(from));
    const res = await runClientAgent({
      message, quoted_request_id: quoted, first_meeting: !met,
      media: burst.flatMap((r) => r.media ?? []),
      pending_files: pendingMedia(rows, now).length,
      history, client: { name: who, client_ref: c.client_ref },
      playbook: await forExpress(from, deps.playbook ?? withCorrections(await loadPlaybook(businessId), await shadow.recentCorrections(businessId))), tools,
    });
    reply = res?.reply;
    requestId = res?.request_id ?? null;
    silence = !!res?.silence;
    buttons = res?.buttons ?? null;
  }
  if (!reply) return null;
  // The client said yes to the cancel (cancelTurn's approved refund-yes / cancel-done — the cancel is recorded, or Diva
  // has it): a summary still waiting for the confirm closes now, even when Diva took the chat meanwhile — no reminder,
  // and a late "מאושר, נצא לדרך" starts nothing (x2-confirm.js, task 15d8f57f).
  if (x2Biz) {
    const C = await import('./x2-cancel.js');
    if (reply === C.REFUND_YES_TEXT || reply.startsWith(C.CANCEL_DONE_SCRIPT.split('{')[0])) {
      await (deps.endWaitOnCancel ?? (await import('./x2-confirm.js')).endWaitOnCancel)({ businessId, phone: normalizeIlPhone(from) })
        .catch((e) => console.error('[client-mode] confirm wait not closed after the cancel:', e.message));
    }
  }

  // Diva may have answered from the app while the agent was thinking.
  if (await isStoodDown(from, { businessId })) return null;
  // The client asked for Diva: after this answer Lizi stays quiet in the chat.
  const quiet = async () => {
    if (!silence) return;
    const arm = deps.armStanddown ?? (await import('../coexistence.js')).armStanddown;
    await arm(from, businessId, WANTS_DIVA_MINUTES).catch((e) => console.error('[client-mode] standdown for "wants Diva" failed:', e.message));
    handoffs.set(`${businessId}:${from}`, { at: now, sent: false, who });
  };
  // A paying express client is never in the shadow week (Diva 25.12): its answer goes out at once, as tested.
  if (!fixed && !contact?.express && await shadow.isShadow(businessId)) {
    await shadow.createDraft({ businessId, sessionId: from, message, history, draft: reply, requestId, clients, who });
    await quiet();
    return reply;
  }
  // E2: the numbered list and the quota choices go with reply buttons (a
  // WhatsApp button message holds up to 1024 characters; longer → plain text,
  // the question already names the choices).
  const sent = buttons?.length && reply.length <= 1024
    ? await (deps.sendButtons ?? (await import('../wa-send.js')).sendWhatsAppButtons)({ to: from, text: reply, buttons, businessId })
    : await send({ to: from, text: reply, businessId });
  await store.saveOut({
    business_id: businessId, session_id: from, direction: 'out',
    wa_message_id: sent?.messages?.[0]?.id ?? null, message_type: outType,
    text: reply, draft: reply, sent_text: reply, client_refs: clients,
    handled: 'client_mode', request_id: requestId, ...(collected ? { media: collected.media } : {}),
  }).catch((e) => console.error('[client-mode] saving the reply failed:', e.message));
  await quiet();
  return reply;
}
