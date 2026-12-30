// After payment, before the sketches (Diva 16.12): Booster holds the sketch
// task until the client confirms in WhatsApp. The x2_paid message with
// params.confirm (x2-outbox.js) shows the summary of what was collected and
// asks "רוצים להוסיף משהו לפני שמתחילים את הסקיצות?", and marks the lead as
// waiting here (x2_sessions.confirm_wait_at). While it waits:
//
//   "מאושר, נצא לדרך" or a clear "כן, אפשר להתחיל"   → Booster confirm → "תוך 48 שעות"
//   "רוצים להוסיף משהו"                              → "מה להוסיף?"
//   "השלמתי את התשלום" / "שילמתי"                    → "התשלום התקבל" and the confirm question again
//   free text / a voice note (transcribed)           → Booster add → "הוספתי… מתחילים?"
//   Booster did not save it (after 3 tries)          → kept, retried every 2 min (below)
//   Booster 409 (already_started / not_waiting / wrong_status) → the wait ends here, normal flow
//   anything else (a photo, a file, Diva in the chat) → normal flow, as before
//
// Called from the client gate (gate.js) on the X2 business, before client mode
// and the X2 flow. Never throws: any failure here → normal flow (false).
// No reminder and no start without the confirm: Booster starts nothing by itself.

import { X2_UNSURE, X2_BUTTONS as B, X2_CONFIRM_ADD_PROMPT, X2_CONFIRM_ADDED, X2_CONFIRM_STARTED, X2_CONFIRM_ALREADY, X2_CONFIRM_PENDING, X2_PAID_CONFIRM_AGAIN, claimsPaid, SKETCH_DIRECTION_DONE } from './x2-texts.js';
import { waPhone } from './updates.js';
import { SKETCH_FAILED } from './x2-sketch.js';
import { X2_HANDOFF_DIVA } from './x2-texts.js';
import { asksForDiva } from './x2-entry.js';

const BUTTONS = [B.confirmStart, B.addMore];
const END_WAIT = new Set(['already_started', 'not_waiting', 'wrong_status']);

// A clear yes to start, as the whole message — never a bare "כן" (it may mean
// "yes, I want to add something").
const CONFIRM_RE = /^(?:כן )?(?:אפשר להתחיל|אפשר להתחיל בסקיצות|אפשר להתחיל את הסקיצות|מאשר|מאשרת|מאשרים|מאשרים מתחילים|מאשר מתחילים|מאשרת מתחילים|מתחילים|יאללה|יאללה מתחילים|תתחילו|תתחילי|מאושר|אישור|נצא לדרך|מאושר נצא לדרך|אפשר לצאת לדרך|יוצאים לדרך)(?: תודה)?$/;
export const wantsConfirm = (text) => CONFIRM_RE.test(String(text ?? '').replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim());

const tapId = (m) => m?.interactive?.button_reply?.id ?? m?.button?.payload ?? null;
const textOf = (m) => m?.text?.body ?? m?.interactive?.button_reply?.title ?? m?.button?.text ?? '';

// ── test seams ──────────────────────────────────────────────────────────────
let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

export function _realDbWith(supabase) {
  return {
    // '*' so a table without the columns (the file not run yet) reads as "not waiting".
    async getSession(businessId, phone) {
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId).eq('phone', phone).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    async update(businessId, phone, patch) {
      const { data, error } = await supabase.from('x2_sessions').update(patch).eq('business_id', businessId).eq('phone', phone).select('phone');
      if (error) throw error;
      return (data ?? []).length;
    },
    async insert(row) {
      const { error } = await supabase.from('x2_sessions').insert(row);
      if (error) throw error;
    },
    // Sessions with something still waiting for Booster (2026-12-22-x2-confirm-pending.sql).
    async listPending(businessId) {
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId).not('confirm_pending', 'is', null).limit(50);
      if (error) throw error;
      return data ?? [];
    },
  };
}

async function getDb() {
  if (deps.db) return deps.db;
  const { supabase } = await import('../supabase.js');
  return _realDbWith(supabase);
}

async function io() {
  if (deps.io) return deps.io;
  const wa = await import('../wa-send.js');
  const { notifyDiva, KIND } = await import('./notify.js');
  const { standdownActive } = await import('../coexistence.js');
  const booster = await import('../booster-client.js');
  const media = await import('./media.js');
  return {
    sendText: wa.sendWhatsAppMessage,
    sendButtons: wa.sendWhatsAppButtons,
    notify: (text) => notifyDiva({ kind: KIND.question, text }),
    standdown: standdownActive,
    start: booster.x2StartAction,
    sketch: booster.sketchX2Lead,
    // → the transcript, or null (no transcription configured, a failed download).
    async transcribe(mediaId, businessId) {
      const token = await media.waTokenReal(businessId);
      if (!token) return null;
      const got = await media.downloadMetaMediaReal(mediaId, token);
      if (!got?.bytes) return null;
      return media.transcribeReal(got.bytes);
    },
  };
}

// x2-outbox.js, after the x2_paid message with confirm went out (or was handed to Diva).
export async function markConfirmWait({ businessId, phone, at }) {
  const db = await getDb();
  const n = await db.update(businessId, phone, { confirm_wait_at: at, confirmed_at: null });
  // No X2 session (the lead never wrote to Lizi): a row that is past the welcome.
  if (!n) await db.insert({ business_id: businessId, phone, created_at: at, welcome_sent_at: at, confirm_wait_at: at });
}

// ── Saved in Booster, or kept until it is (Diva 22.12) ──────────────────────
// 22.12 17:55 Booster answered 200 without saving, and Lizi still said "הוספתי".
// Now: each addition / confirm is tried 3 times; what Booster still did not
// save is kept on the session (confirm_pending) and tried again every 2
// minutes, up to 6 hours. The client hears "הוספתי" / "מתחילים" only after
// Booster saved it; meanwhile X2_CONFIRM_PENDING ("אני רק מוודאת שזה נרשם"),
// and Diva gets the reason. Saved later: the success reply then, and a line to
// Diva that nothing is left to do by hand. Given up: the words to Diva.
export const RETRY_DELAYS_MS = [1000, 3000];
export const PENDING_GIVE_UP_MS = 6 * 3600 * 1000;
export const PENDING_POLL_MS = 2 * 60 * 1000;

// One at a time per phone: a message and the retry pass never work the same
// queue together (one server; Booster also skips a repeated message_id).
const locks = new Map();
function withLock(key, fn) {
  const prev = locks.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}

const sleep = (ms) => (deps.sleep ?? ((t) => new Promise((r) => setTimeout(r, t))))(ms);

// The reason, in words Diva reads on her phone (the code stays in brackets).
export function reasonText(error) {
  const e = String(error ?? '');
  if (e === 'timeout') return 'בוסטר לא ענה בזמן';
  if (e === 'network') return 'אין חיבור לבוסטר';
  if (e.startsWith('http_200')) return 'בוסטר ענה בלי אישור שמירה';
  if (/^http_5\d\d$/.test(e)) return 'תקלה בבוסטר';
  if (e === 'http_401' || e === 'http_403' || e === 'unauthorized') return 'בוסטר סירב לגישה';
  if (e === 'not_saved') return 'לא נשמר לניסיון חוזר';
  return 'בוסטר לא שמר';
}
const reasonOf = (error) => `${reasonText(error)} (${error})`;

// The extra sketch's direction (x2-sketch.js, spec 2026-12-23) shares this queue: Booster's /x2/sketch, not /x2/start.
const callOf = (out, phone, item) => (item.action === 'direction'
  ? out.sketch({ phone, action: 'direction', text: item.text, messageId: item.messageId })
  : out.start(item.action === 'add'
    ? { phone, action: 'add', text: item.text, kind: item.kind, messageId: item.messageId }
    : { phone, action: 'confirm', messageId: item.messageId }));

// A direction is tried again only when Booster was down; its refusals (no_extra_sketch, already_given, …) are final.
const DOWN_RE = /^(?:timeout|network|retry|http_5\d\d|http_200.*)$/;
const isEnd = (item, error) => (item.action === 'direction' ? !DOWN_RE.test(String(error ?? '')) : END_WAIT.has(error));

const describe = (item) => (item.action === 'confirm' ? 'אישור להתחיל את הסקיצות'
  : item.action === 'direction' ? `כיוון לסקיצה הנוספת: "${String(item.text ?? '').slice(0, 500)}"`
    : `תוספת ${item.kind === 'voice' ? 'בהקלטה (בתמלול)' : 'בכתב'}: "${String(item.text ?? '').slice(0, 500)}"`);

async function startWithRetry(out, phone, item, retry) {
  let r = await callOf(out, phone, item);
  for (const ms of retry ? RETRY_DELAYS_MS : []) {
    if (r.ok || isEnd(item, r.error)) return r;
    await sleep(ms);
    r = await callOf(out, phone, item);
  }
  return r;
}

// In order; stops at the first one Booster did not save.
// → { saved: [{ item, data }], left: [items], error?, end? }
async function flush(out, phone, queue, retry) {
  const saved = [];
  for (let i = 0; i < queue.length; i++) {
    const r = await startWithRetry(out, phone, queue[i], retry);
    if (r.ok) { saved.push({ item: queue[i], data: r.data ?? {} }); continue; }
    if (isEnd(queue[i], r.error)) return { saved, left: [], end: r.error, endItem: queue[i] };
    return { saved, left: queue.slice(i), error: r.error };
  }
  return { saved, left: [] };
}

const pendingOf = (session) => (Array.isArray(session?.confirm_pending) ? session.confirm_pending : []);

// The success reply, for what Booster saved. → 'started' | 'added' | 'direction' | null
async function replySaved(out, { to, businessId, saved }) {
  const direction = saved.find((s) => s.item.action === 'direction' && !s.data.repeat);
  if (direction) await out.sendText({ to, text: SKETCH_DIRECTION_DONE, businessId });
  saved = saved.filter((s) => s.item.action !== 'direction');
  if (!saved.length) return direction ? 'direction' : null;
  const confirm = saved.find((s) => s.item.action === 'confirm');
  if (confirm) {
    // [חדש 33]: the sketches started, with "שליחת חומרים" (x2-taps.js answers it).
    if (confirm.data.already) await out.sendText({ to, text: X2_CONFIRM_ALREADY, businessId });
    else await out.sendButtons({ to, text: X2_CONFIRM_STARTED, buttons: [B.addMaterials], businessId });
    return 'started';
  }
  if (saved.some((s) => !s.data.repeat)) {
    await out.sendButtons({ to, text: X2_CONFIRM_ADDED, buttons: BUTTONS, businessId });
    return 'added';
  }
  return null;
}

// → true when the message was handled here.
export function handleConfirmWait(args, now = deps.now?.() ?? Date.now()) {
  return withLock(`${args.businessId}:${args.phone}`, () => handleLocked(args, now));
}

// "דיוה" with a wish to talk, or "נציג" (x2-entry.js asksForDiva, one test for every stage).
const wantsDivaNow = (t) => asksForDiva(t);
// A question, not an addition: a question mark, or a question word first.
const asksAQuestion = (t) => /\?\s*$/.test(t) || /^\s*(?:מתי|איך|למה|כמה|האם|איפה|מה קורה|מה עם)(?=\s|$)/.test(t);

// The last question to this chat was the refund / cancel question (x2-last-question.js, as handler.js reads it).
async function cancelAsked(businessId, from) {
  try {
    const lq = deps.lastQuestion ?? await import('./x2-last-question.js');
    const q = lq.lastQuestionOf(businessId, from);
    return !!(q?.ids?.has?.('x2x:yes') || q?.ids?.has?.('x2x:no'));
  } catch { return false; }
}

// → true when the menu's cancel row answered; false → the normal flow (never throws). Also handler.js, after the confirm
// (task 4c08b70c): the same question at every stage after the payment.
const CANCEL_ROW = { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'x2m:bill:cancel', title: 'לבטל את המנוי' } } };
export async function cancelAsMenu({ businessId, from, text, contact = null, menus: given = null, env = null }) {
  try {
    const menus = given ?? deps.menus ?? await import('./x2-menus.js');
    if (!menus.menusOn(env ?? deps.env ?? process.env)) return false;
    const r = await menus.handlePaidMenu({ businessId, from, contact, message: CANCEL_ROW, text });
    return !!r?.handled;
  } catch (e) {
    console.error('[x2-confirm] the cancel question failed — normal flow:', e.message);
    return false;
  }
}

async function handleLocked({ businessId, from, phone, message, name = null }, now) {
  let db, session;
  try {
    db = await getDb();
    session = await db.getSession(businessId, phone);
  } catch (e) {
    console.error('[x2-confirm] session read failed — normal flow:', e.message);
    return false;
  }
  if (!session?.confirm_wait_at) return false;
  // "הסר" is not an addition to the summary: the normal flow answers it. After the payment that flow is the client
  // agent, which marks nothing — so the [חדש 12] reminder is closed here (confirm_reminded_at, also when Diva is in the
  // chat): no more reminders (flowchart 23.12, x2-102b). Not opted_out_at: x2-entry.js owns it, and marks the lead in
  // Booster only when it sets it first.
  if ((await import('./x2-entry.js')).isOptOut(message)) {
    if (!session.confirm_reminded_at) {
      await db.update(businessId, phone, { confirm_reminded_at: new Date(now).toISOString() })
        .catch((e) => console.error('[x2-confirm] "הסר": the reminder not closed:', e.message));
    }
    return false;
  }
  // A wish to cancel the subscription or to get the money back, and "תפריט" (task 15d8f57f), are not additions to the
  // summary: the normal flow of a paying client answers them — the approved cancel question by the 30 days, or the
  // menu with "חיוב וביטול". The wait stays until the client says yes to the cancel (endWaitOnCancel below).
  const out = await io();
  try {
    if (await out.standdown(from, { businessId })) return false; // Diva is in this chat
  } catch { /* fails soft: go on */ }

  // The cancel / refund question is open (task 15d8f57f): its answer — "כן", "כן, לבטל", "להמשיך עם האתר", typed or
  // recorded — is the normal flow's (agents/client.js cancelTurn), never an addition or the question again.
  if (await cancelAsked(businessId, from)) return false;
  // A wish to cancel / the money back is not an addition: with client mode off (as on live) a typed cancel got "העברתי
  // לדיוה", so it goes as the menu's "לבטל את המנוי" (x2-menus.js: the same question and buttons, the same record for its
  // yes); a state the menu cannot answer → the normal flow. "תפריט" → the menu, with "חיוב וביטול". The wait stays until
  // the yes (endWaitOnCancel below).
  if (message?.type === 'text') {
    const body = String(textOf(message)).trim();
    if ((await import('./x2-cancel.js')).wantsToCancel(body)) return cancelAsMenu({ businessId, from, text: body });
    if ((await import('./x2-menus.js')).wantsMenu(body)) return false;
  }

  const iso = new Date(now).toISOString();
  // confirm_pending only where the column exists (its file may not be run yet).
  const hasPendingCol = 'confirm_pending' in session;
  const clearPending = hasPendingCol ? { confirm_pending: null } : {};
  const endWait = (patch = {}) => db.update(businessId, phone, { confirm_wait_at: null, ...clearPending, ...patch })
    .catch((e) => console.error('[x2-confirm] wait not cleared:', e.message));
  const to = waPhone(phone);
  const who = `${name ?? session.name ?? 'לקוח/ה'} (${phone})`;
  const tap = tapId(message);
  const text = String(textOf(message)).trim();
  const messageId = message?.id ?? null;

  // 1. The confirm.
  let item = null;
  if (tap === B.confirmStart.id || (message?.type === 'text' && wantsConfirm(text))) {
    item = { action: 'confirm', messageId, at: iso };
  } else if (tap === B.addMore.id || tap === B.addMaterials.id) {
    // 2. "רוצים להוסיף משהו" (and the old "שליחת חומרים").
    await out.sendText({ to, text: X2_CONFIRM_ADD_PROMPT, businessId });
    return true;
  } else if (message?.type === 'text' && claimsPaid(text)) {
    // 2b. "השלמתי את התשלום" (Diva 22.12): Booster already has the payment — not an addition; the closing lines of
    //     the approved "התשלום התקבל" again, with its two buttons.
    await out.sendButtons({ to, text: X2_PAID_CONFIRM_AGAIN, buttons: BUTTONS, businessId });
    return true;
  } else if (message?.type === 'text' && wantsDivaNow(text)) {
    // 2c. "אני רוצה לדבר עם דיוה" (tester 4b #4): a wish to talk to her, never an addition. The wait stays.
    await out.sendText({ to, text: X2_HANDOFF_DIVA, businessId });
    await out.notify(`${who} מבקש/ת שתיצרי איתו/ה קשר (בזמן ההמתנה לאישור הסיכום). ההודעה: "${text.slice(0, 300)}"`);
    return true;
  } else if (message?.type === 'text' && asksAQuestion(text)) {
    // 2d. A question (tester 4b #4) is answered, never recorded as an addition: about the sketches' time → the
    //     approved closing lines (48 hours from the confirm) with the two buttons; anything else → Diva, and the
    //     approved short thanks.
    if (/סקיצ|מתי|כמה זמן|מוכן|מוכנות/.test(text)) {
      await out.sendButtons({ to, text: X2_PAID_CONFIRM_AGAIN, buttons: BUTTONS, businessId });
    } else {
      await out.sendText({ to, text: SKETCH_FAILED, businessId });
      await out.notify(`${who} שאל/ה בזמן ההמתנה לאישור הסיכום (לא נרשם כתוספת): "${text.slice(0, 300)}"`);
    }
    return true;
  } else {
    // 3. An addition: free text, or a voice note with its transcript.
    if (message?.type === 'text' && text) item = { action: 'add', text, kind: 'text', messageId, at: iso };
    if (message?.type === 'audio' && message.audio?.id) {
      let transcript = null;
      try { transcript = await out.transcribe(message.audio.id, businessId); } catch (e) {
        console.error('[x2-confirm] transcription failed:', e.message);
      }
      // A voice note asking to cancel: as the typed one, the normal flow answers it.
      if (transcript && (await import('./x2-cancel.js')).wantsToCancel(transcript)) return cancelAsMenu({ businessId, from, text: transcript });
      if (transcript) item = { action: 'add', text: transcript, kind: 'voice', messageId, at: iso };
    }
  }
  if (!item && ['image', 'document', 'video', 'sticker'].includes(message?.type)) {
    // A photo or a file in the wait (tester 4b #11): never the agent's fresh start — the approved short thanks with
    // the two buttons of the wait, and Diva a line (the file is in the chat; Booster takes text only here).
    await out.sendButtons({ to, text: SKETCH_FAILED, buttons: BUTTONS, businessId });
    await out.notify(`${who} שלח/ה ${message.type === 'image' ? 'תמונה' : 'קובץ'} בזמן ההמתנה לאישור הסיכום. הקובץ בצ'אט בוואטסאפ, ולא נרשם בבוסטר.`);
    return true;
  }
  if (!item) return false; // a voice note without a transcript: as before

  // What is still waiting for Booster goes first, in order.
  const before = pendingOf(session);
  const res = await flush(out, phone, [...before, item], true);

  if (res.end) {
    // "already started": the sketches did start — a later "מאושר, נצא לדרך" gets "already started" (x2-taps.js).
    await endWait(item.action === 'confirm' && res.end === 'already_started' ? { confirmed_at: iso } : {});
    const lost = before.slice(res.saved.length);
    if (lost.length) await out.notify(`${who}: בוסטר כבר לא מחכה לאישור בליד (${res.end}), ולכן לא נשמר: ${lost.map(describe).join(' · ')}`);
    if (item.action === 'confirm' && res.end === 'already_started') {
      await out.sendText({ to, text: X2_CONFIRM_ALREADY, businessId });
      return true;
    }
    return false;
  }

  if (!res.left.length) {
    const confirm = res.saved.find((s) => s.item.action === 'confirm');
    if (confirm) await endWait({ confirmed_at: confirm.data.confirmed_at ?? iso });
    else if (before.length) await db.update(businessId, phone, clearPending).catch((e) => console.error('[x2-confirm] pending not cleared:', e.message));
    await replySaved(out, { to, businessId, saved: res.saved });
    if (before.length) await out.notify(`${who}: מה שחיכה לבוסטר נשמר עכשיו (${before.map(describe).join(' · ')}). אין צורך לרשום ידנית.`);
    return true;
  }

  // Booster did not save it: kept for the retry, never "הוספתי" / "מתחילים".
  console.error(`[x2-confirm] ${item.action} not saved:`, res.error);
  let kept = false;
  if (hasPendingCol) {
    try { kept = (await db.update(businessId, phone, { confirm_pending: res.left })) > 0; } catch (e) {
      console.error('[x2-confirm] pending not kept:', e.message);
    }
  }
  await out.sendText({ to, text: X2_CONFIRM_PENDING, businessId });
  if (kept) {
    // One line per outage: when something already waited, Diva has heard of it.
    if (!before.length) await out.notify(`${who}: ליזי לא הצליחה לשמור בבוסטר את ה${describe(item)} — ${reasonOf(res.error)}. ללקוח נאמר שליזי מוודאת שזה נרשם ותעדכן בקרוב. ליזי מנסה שוב כל 2 דקות עד 6 שעות, ותענה ללקוח רק אחרי שבוסטר שמר.`);
  } else {
    await out.notify(`${who}: ליזי לא הצליחה לשמור בבוסטר — ${reasonOf(res.error)}, ואין ניסיון חוזר. ללקוח נאמר שליזי מוודאת שזה נרשם ותעדכן בקרוב. לרשום בליד בבוסטר: ${res.left.map(describe).join(' · ')}`);
  }
  return true;
}

// After the client's yes to the cancel (handler.js, the approved refund-yes or cancel-done reply went out; task
// 15d8f57f): the wait is over — no [חדש 12] reminder (x2-followups.js reads confirm_wait_at), nothing kept for Booster
// is sent later, and a late "מאושר, נצא לדרך" starts nothing (confirmed_at stays empty: x2-taps.js promises nothing).
// → true when a wait was closed. Never throws.
export function endWaitOnCancel({ businessId, phone }, now = deps.now?.() ?? Date.now()) {
  return withLock(`${businessId}:${phone}`, async () => {
    try {
      const db = await getDb();
      const session = await db.getSession(businessId, phone);
      if (!session?.confirm_wait_at) return false;
      const patch = { confirm_wait_at: null, confirmed_at: null };
      if ('confirm_pending' in session) patch.confirm_pending = null;
      if (!session.confirm_reminded_at) patch.confirm_reminded_at = new Date(now).toISOString();
      await db.update(businessId, phone, patch);
      return true;
    } catch (e) {
      console.error('[x2-confirm] wait not closed after the cancel:', e.message);
      return false;
    }
  });
}

// ── The retry, every 2 minutes ──────────────────────────────────────────────
let retrying = false;
export async function retryPendingConfirms(now = deps.now?.() ?? Date.now()) {
  if (retrying) return null;
  retrying = true;
  let done = 0;
  try {
    const db = await getDb();
    const out = await io();
    const businessId = deps.env?.LIZI_X2_BUSINESS_ID ?? process.env.LIZI_X2_BUSINESS_ID;
    if (!businessId || !db.listPending) return 0;
    for (const listed of await db.listPending(businessId)) {
      const { phone } = listed;
      const to = waPhone(phone);
      try {
        done += await withLock(`${businessId}:${phone}`, async () => {
          // Read again inside the lock: a message may have just worked the queue.
          const session = await db.getSession(businessId, phone);
          const queue = pendingOf(session);
          if (!queue.length) return 0;
          // Diva is in this chat: no reply now; the queue waits (still counts toward the 6 hours).
          let quiet = false;
          try { quiet = await out.standdown(to, { businessId }); } catch { /* fails soft */ }
          return retryOne({ db, out, businessId, phone, to, session, queue, quiet, now });
        });
      } catch (e) {
        console.error('[x2-confirm] retry failed:', e.message);
      }
    }
    return done;
  } catch (e) {
    console.error('[x2-confirm] retry pass failed:', e.message);
    return null;
  } finally {
    retrying = false;
  }
}

async function retryOne({ db, out, businessId, phone, to, session, queue, quiet, now }) {
  const who = `${session.name ?? 'לקוח/ה'} (${phone})`;
  const oldest = Date.parse(queue[0].at ?? '') || now;
  if (now - oldest > PENDING_GIVE_UP_MS) {
    await db.update(businessId, phone, { confirm_pending: null });
    await out.notify(`${who}: אחרי 6 שעות בוסטר עדיין לא שמר, וליזי הפסיקה לנסות. ללקוח לא נאמר שנשמר. לרשום בליד בבוסטר: ${queue.map(describe).join(' · ')}`);
    return 0;
  }
  if (quiet) return 0;
  const res = await flush(out, phone, queue, false);
  if (res.end) {
    const direction = res.endItem?.action === 'direction';
    const started = res.endItem?.action === 'confirm' && res.end === 'already_started' ? { confirmed_at: new Date(now).toISOString() } : {};
    await db.update(businessId, phone, direction ? { confirm_pending: null } : { confirm_wait_at: null, confirm_pending: null, ...started });
    const why = direction ? `בוסטר לא קיבל את הכיוון לסקיצה הנוספת (${res.end})` : `בוסטר כבר לא מחכה לאישור בליד (${res.end})`;
    await out.notify(`${who}: ${why}, ולכן לא נשמר: ${queue.slice(res.saved.length).map(describe).join(' · ')}`);
    return 0;
  }
  if (!res.saved.length) return 0; // still down: try again next time
  const confirm = res.saved.find((s) => s.item.action === 'confirm');
  const patch = { confirm_pending: res.left.length ? res.left : null };
  if (confirm && !res.left.length) Object.assign(patch, { confirm_wait_at: null, confirmed_at: confirm.data.confirmed_at ?? new Date(now).toISOString() });
  await db.update(businessId, phone, patch);
  if (!res.left.length) await replySaved(out, { to, businessId, saved: res.saved });
  await out.notify(`${who}: נשמר עכשיו בבוסטר (${res.saved.map((s) => describe(s.item)).join(' · ')}).${res.left.length ? '' : ' ליזי עדכנה את הלקוח. אין צורך לרשום ידנית.'}`);
  return res.saved.length;
}

// The extra sketch's direction (x2-sketch.js): tried 3 times; Booster still down → kept on the session for the retry
// pass above. → { status: 'saved', repeat } | { status: 'final' | 'kept' | 'not_kept', error }
export function saveDirection({ businessId, phone, text, messageId }, now = deps.now?.() ?? Date.now()) {
  return withLock(`${businessId}:${phone}`, async () => {
    const out = await io();
    const item = { action: 'direction', text, messageId, at: new Date(now).toISOString() };
    const res = await flush(out, phone, [item], true);
    if (res.end) return { status: 'final', error: res.end };
    if (!res.left.length) return { status: 'saved', repeat: Boolean(res.saved[0]?.data?.repeat) };
    console.error('[x2-confirm] direction not saved:', res.error);
    let kept = false;
    try {
      const db = await getDb();
      const session = await db.getSession(businessId, phone);
      // No session or no column (its file not run yet): no retry.
      if (session && 'confirm_pending' in session) kept = (await db.update(businessId, phone, { confirm_pending: [...pendingOf(session), item] })) > 0;
    } catch (e) {
      console.error('[x2-confirm] direction not kept:', e.message);
    }
    return { status: kept ? 'kept' : 'not_kept', error: res.error };
  });
}

let timer = null;
export function startConfirmRetry() {
  if (timer) return timer;
  timer = setInterval(() => retryPendingConfirms(), PENDING_POLL_MS);
  timer.unref?.();
  return timer;
}
