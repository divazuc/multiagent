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
//   Booster 409 (already_started / not_waiting / wrong_status) → the wait ends here, normal flow
//   anything else (a photo, a file, Diva in the chat) → normal flow, as before
//
// Called from the client gate (gate.js) on the X2 business, before client mode
// and the X2 flow. Never throws: any failure here → normal flow (false).
// No reminder and no start without the confirm: Booster starts nothing by itself.

import { X2_UNSURE, X2_BUTTONS as B, X2_CONFIRM_ADD_PROMPT, X2_CONFIRM_ADDED, X2_CONFIRM_STARTED, X2_CONFIRM_ALREADY, X2_PAID_CONFIRM_AGAIN, claimsPaid } from './x2-texts.js';
import { waPhone } from './updates.js';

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

// → true when the message was handled here.
export async function handleConfirmWait({ businessId, from, phone, message, name = null }, now = deps.now?.() ?? Date.now()) {
  let db, session;
  try {
    db = await getDb();
    session = await db.getSession(businessId, phone);
  } catch (e) {
    console.error('[x2-confirm] session read failed — normal flow:', e.message);
    return false;
  }
  if (!session?.confirm_wait_at) return false;

  const out = await io();
  try {
    if (await out.standdown(from, { businessId })) return false; // Diva is in this chat
  } catch { /* fails soft: go on */ }

  const iso = new Date(now).toISOString();
  const endWait = (patch = {}) => db.update(businessId, phone, { confirm_wait_at: null, ...patch })
    .catch((e) => console.error('[x2-confirm] wait not cleared:', e.message));
  const to = waPhone(phone);
  const who = `${name ?? session.name ?? 'לקוח/ה'} (${phone})`;
  const tap = tapId(message);
  const text = String(textOf(message)).trim();
  const messageId = message?.id ?? null;

  // 1. The confirm.
  if (tap === B.confirmStart.id || (message?.type === 'text' && wantsConfirm(text))) {
    const r = await out.start({ phone, action: 'confirm', messageId });
    if (r.ok) {
      await endWait({ confirmed_at: r.data?.confirmed_at ?? iso });
      await out.sendText({ to, text: r.data?.already ? X2_CONFIRM_ALREADY : X2_CONFIRM_STARTED, businessId });
      return true;
    }
    if (r.error === 'already_started') {
      await endWait();
      await out.sendText({ to, text: X2_CONFIRM_ALREADY, businessId });
      return true;
    }
    if (END_WAIT.has(r.error)) { await endWait(); return false; }
    console.error('[x2-confirm] confirm failed:', r.error);
    await out.sendText({ to, text: X2_UNSURE, businessId });
    await out.notify(`${who} אישר/ה בוואטסאפ להתחיל את הסקיצות, וליזי לא הצליחה לרשום את האישור בבוסטר (${r.error}). ללקוח נאמר שתבדקי. בבוסטר: לאשר את תחילת הסקיצות בליד.`);
    return true;
  }

  // 2. "רוצים להוסיף משהו" (and the old "שליחת חומרים").
  if (tap === B.addMore.id || tap === B.addMaterials.id) {
    await out.sendText({ to, text: X2_CONFIRM_ADD_PROMPT, businessId });
    return true;
  }

  // 2b. "השלמתי את התשלום" (Diva 22.12): Booster already has the payment — not an addition; the closing lines of
  //     the approved "התשלום התקבל" again, with its two buttons.
  if (message?.type === 'text' && claimsPaid(text)) {
    await out.sendButtons({ to, text: X2_PAID_CONFIRM_AGAIN, buttons: BUTTONS, businessId });
    return true;
  }

  // 3. An addition: free text, or a voice note with its transcript.
  let add = null;
  if (message?.type === 'text' && text) add = { text, kind: 'text' };
  if (message?.type === 'audio' && message.audio?.id) {
    let transcript = null;
    try { transcript = await out.transcribe(message.audio.id, businessId); } catch (e) {
      console.error('[x2-confirm] transcription failed:', e.message);
    }
    if (transcript) add = { text: transcript, kind: 'voice' };
  }
  if (!add) return false; // a photo, a file, a voice note without a transcript: as before

  const r = await out.start({ phone, action: 'add', ...add, messageId });
  if (r.ok) {
    if (!r.data?.repeat) await out.sendButtons({ to, text: X2_CONFIRM_ADDED, buttons: BUTTONS, businessId });
    return true;
  }
  if (END_WAIT.has(r.error)) { await endWait(); return false; }
  // Booster did not take it: the words reach Diva, so the client is not asked again.
  console.error('[x2-confirm] add failed:', r.error);
  await out.notify(`${who} הוסיף/ה לפני תחילת הסקיצות (${add.kind === 'voice' ? 'הקלטה, בתמלול' : 'בכתב'}), וליזי לא הצליחה לרשום את זה בבוסטר (${r.error}). להוסיף בליד: "${add.text.slice(0, 500)}"`);
  await out.sendButtons({ to, text: X2_CONFIRM_ADDED, buttons: BUTTONS, businessId });
  return true;
}
