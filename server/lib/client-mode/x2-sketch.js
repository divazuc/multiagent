// The client's answer on the two sketches (spec 2026-12-16 express2 §6 "ליזי"). Booster's
// "הסקיצות מוכנות" (x2-outbox.js) carries three buttons; each answer goes to Booster
// (POST /api/bot/x2/sketch, booster-client.js), which owns the choice, the notes and the approval:
//
//   "סקיצה 1/2" (x2s:1 / x2s:2)          → choice n, then "מעולה, סקיצה N נבחרה. תרצו שינויים…"
//                                          with "הכל מושלם אוהבים ככה" · "יש לי תיקונים"
//   "סקיצה נוספת ב-99 ₪" (x2s:extra)    → a line to Diva, the client "העברתי לדיוה" (until the paid path is built)
//   "יש לי תיקונים" / the old "רוצים תיקונים" → the changes question, a free answer; changes open only after a
//                                          choice: Booster's no_sketch_chosen → the choice again, three buttons
//   the next text or voice after either question (handler.js) → notes; "הכל מושלם" in words → approve
//   "הכל מושלם אוהבים ככה" (x2s:ok)     → approve
//
// Fixed wording, no agent turn, sent at once (also in the shadow week, like the menus).
// Booster refused or is down → the client gets a short "passed to Diva" and Diva a line
// with what the client chose or wrote, so nothing the client said is lost.
import { normalizeIlPhone } from '../booster-client.js';
import { X2_BUTTONS as B, VOICE_LINE } from './x2-texts.js';

// client_messages.message_type of a question whose next message is the notes.
export const SKETCH_NOTES_TYPE = 'sketch_notes_question';

export const sketchChosenText = (n) => `מעולה, סקיצה ${n} נבחרה. תרצו שינויים או תיקונים? כתבו או הקליטו מה הייתם משנים.`;
export const SKETCH_CHOSEN_BUTTONS = [B.sketchOk, B.sketchFix];
export const SKETCH_NOTES_ASK = `בשמחה. מה הייתם משנים?\n${VOICE_LINE}`;
export const SKETCH_NOTES_DONE = 'תודה, רשמתי את התיקונים. אעדכן אתכם כאן כשהסקיצה המעודכנת מוכנה.';
export const SKETCH_APPROVED = 'מעולה, שמחה שאהבתם! רשמתי שהסקיצה מאושרת, ואעדכן אתכם כאן בהמשך.';
export const SKETCH_PICK = 'תודה, העברתי את התיקונים לדיוה. ואיזו סקיצה בחרתם?';
export const SKETCH_PICK_BUTTONS = [B.sketch1, B.sketch2, B.sketchExtra];
export const SKETCH_FAILED = 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.';

const TAPS = new Set(['x2s:1', 'x2s:2', 'x2s:extra', 'x2s:notes', 'x2s:fix', 'x2s:ok']);
export function sketchTap(message) {
  const id = String(message?.interactive?.button_reply?.id ?? message?.button?.payload ?? '');
  return TAPS.has(id) ? id : null;
}

// "הכל מושלם" in the client's own words after the changes question: the approval, not a note.
export const approvesInWords = (text) => {
  const t = String(text ?? '').trim();
  return t.length <= 40 && /מושלם|אוהבים ככה|אוהב(?:ת)? ככה|אין תיקונים|בלי תיקונים|אין שינויים|בלי שינויים/.test(t);
};

// ── test seams ──────────────────────────────────────────────────────────────
let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

async function io() {
  if (deps.io) return deps.io;
  const wa = await import('../wa-send.js');
  const { notifyDiva, KIND } = await import('./notify.js');
  const { supabase } = await import('../supabase.js');
  return {
    sendText: wa.sendWhatsAppMessage,
    sendButtons: wa.sendWhatsAppButtons,
    notify: (text) => notifyDiva({ kind: KIND.question, text }),
    // The answer joins the chat's history; its type tells handler.js the next message is the notes.
    async saveOut(row) {
      const { error } = await supabase.from('client_messages').insert(row);
      if (error) throw error;
    },
  };
}
const toBooster = async (args) => (deps.sketch ?? (await import('../booster-client.js')).sketchX2Lead)(args);

async function reply(out, { businessId, from, contact, text, buttons = null, type = 'text' }) {
  const sent = await (buttons ? out.sendButtons({ to: from, text, buttons, businessId }) : out.sendText({ to: from, text, businessId }));
  await out.saveOut({
    business_id: businessId, session_id: from, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null,
    message_type: type, text, sent_text: text, client_refs: contact?.clients ?? null, handled: 'client_mode',
  }).catch((e) => console.error('[x2-sketch] saving the answer failed:', e.message));
}
const whoOf = (contact, from) => `${contact?.clients?.[0]?.contact_name ?? contact?.name ?? 'לקוח'} (…${String(from).slice(-4)})`;

// A tap (gate.js). messageId = the WhatsApp id of the tap, so a Meta retry does nothing twice in Booster.
export async function handleSketchTap({ businessId, from, contact, tap, messageId }) {
  const out = await io();
  const phone = normalizeIlPhone(from);
  if (tap === 'x2s:notes' || tap === 'x2s:fix') {
    await reply(out, { businessId, from, contact, text: SKETCH_NOTES_ASK, type: SKETCH_NOTES_TYPE });
    return 'asked';
  }
  if (tap === 'x2s:ok') return approve(out, { businessId, from, contact, phone, messageId });
  // A third sketch (99 ₪ + VAT): the paid path is not built yet, so Diva gets a line and the client the approved wording.
  if (tap === 'x2s:extra') {
    await out.notify(`🎨 ${whoOf(contact, from)} ביקש/ה סקיצה נוספת ב-99 ₪ + מע"מ. כדאי לשלוח קישור לתשלום ולעדכן בליד.`).catch(() => {});
    await reply(out, { businessId, from, contact, text: SKETCH_FAILED });
    return 'extra';
  }
  const n = tap === 'x2s:1' ? 1 : 2;
  const r = await toBooster({ phone, action: 'choice', n, messageId });
  if (!r.ok) {
    await out.notify(`⚠️ ${whoOf(contact, from)} בחר/ה בסקיצה ${n}, והבחירה לא נרשמה בבוסטר (${r.error}). כדאי לסמן בליד.`).catch(() => {});
    await reply(out, { businessId, from, contact, text: SKETCH_FAILED });
    return 'failed';
  }
  await reply(out, { businessId, from, contact, text: sketchChosenText(n), buttons: SKETCH_CHOSEN_BUTTONS, type: SKETCH_NOTES_TYPE });
  return 'chosen';
}

async function approve(out, { businessId, from, contact, phone, messageId }) {
  const r = await toBooster({ phone, action: 'approve', messageId });
  if (!r.ok) {
    await out.notify(`⚠️ ${whoOf(contact, from)} אישר/ה את הסקיצה ("הכל מושלם"), והאישור לא נרשם בבוסטר (${r.error}). כדאי לאשר בליד.`).catch(() => {});
    await reply(out, { businessId, from, contact, text: SKETCH_FAILED });
    return 'failed';
  }
  await reply(out, { businessId, from, contact, text: SKETCH_APPROVED });
  return 'approved';
}

// The client's message right after a changes question (handler.js): the notes, or the approval in words.
export async function recordSketchNotes({ businessId, from, contact, note, messageId }) {
  const out = await io();
  const phone = normalizeIlPhone(from);
  if (approvesInWords(note)) return approve(out, { businessId, from, contact, phone, messageId });
  const r = await toBooster({ phone, action: 'notes', text: note, messageId });
  if (r.ok) {
    await reply(out, { businessId, from, contact, text: SKETCH_NOTES_DONE });
    return 'notes';
  }
  // No sketch chosen yet ("רוצים תיקונים" straight from the ready message): the notes go to Diva, the choice is asked.
  if (r.error === 'no_sketch_chosen') {
    await out.notify(`✏️ ${whoOf(contact, from)} כתב/ה תיקונים לסקיצות לפני שבחר/ה סקיצה, והם לא נרשמו בבוסטר:\n${note}`).catch(() => {});
    await reply(out, { businessId, from, contact, text: SKETCH_PICK, buttons: SKETCH_PICK_BUTTONS });
    return 'pick';
  }
  await out.notify(`⚠️ ${whoOf(contact, from)} כתב/ה תיקונים לסקיצות, והם לא נרשמו בבוסטר (${r.error}):\n${note}`).catch(() => {});
  await reply(out, { businessId, from, contact, text: SKETCH_FAILED });
  return 'failed';
}
