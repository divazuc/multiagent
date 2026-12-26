// The client's answer on the two sketches (spec 2026-12-16 express2 §6 "ליזי"). Booster's
// "הסקיצות מוכנות" (x2-outbox.js) carries three buttons; each answer goes to Booster
// (POST /api/bot/x2/sketch, booster-client.js), which owns the choice, the notes and the approval:
//
//   "סקיצה 1/2/3" (x2s:1..3)             → choice n (3: after Booster's x2_sketch3_ready), then "מעולה, סקיצה N נבחרה. תרצו שינויים…"
//                                          with "הכל מושלם אוהבים ככה" · "יש לי תיקונים"
//   "סקיצה נוספת ב-99 ₪" (x2s:extra)    → an order in the portal (order_addon, extra_sketch, the price from the
//                                          portal's list) and "הקישור בדרך"; Booster pulls it and sends the payment
//                                          link (x2_addon_pay, with "סקיצה 1" · "סקיצה 2" back). A second tap → "כבר
//                                          הזמנתם". The list or the portal fails → a line to Diva, the client "העברתי לדיוה"
//   Booster's x2_addon_paid of the extra sketch (x2-outbox.js) → the direction question; the next text or voice
//                                          (handler.js) → Booster's 'direction' (one task "סקיצה 3") → "רשמתי, עד 48
//                                          שעות". Booster down → kept and retried (x2-confirm.js), "אני רק מוודאת"
//   "יש לי תיקונים" / the old "רוצים תיקונים" → the changes question, a free answer; changes open only after a
//                                          choice: Booster's no_sketch_chosen → the choice again, three buttons
//   the next text or voice after either question (handler.js) → notes; "הכל מושלם" in words → approve
//   "הכל מושלם אוהבים ככה" (x2s:ok)     → approve, then the address with its three buttons (stage 12)
//
// Fixed wording, no agent turn, sent at once (also in the shadow week, like the menus).
// Booster refused or is down → the client gets a short "passed to Diva" and Diva a line
// with what the client chose or wrote, so nothing the client said is lost.
import { normalizeIlPhone } from '../booster-client.js';
import { X2_BUTTONS as B, SKETCH_DIRECTION_DONE, X2_CONFIRM_PENDING, X2_FIX_ASK, X2_ADDRESS_ASK, X2_ADDRESS_BUTTONS } from './x2-texts.js';
import { cleanAddons, priceText } from './x2-addons.js';

// client_messages.message_type of a question whose next message is the notes.
export const SKETCH_NOTES_TYPE = 'sketch_notes_question';

export const sketchChosenText = (n) => `מעולה, סקיצה ${n} נבחרה. תרצו שינויים או תיקונים? כתבו או הקליטו מה הייתם משנים.`;
export const SKETCH_CHOSEN_BUTTONS = [B.sketchOk, B.sketchFix];
// [חדש 15] (flowchart stage 10, approved 23.12 22:12).
export const SKETCH_NOTES_ASK = X2_FIX_ASK;
// Flowchart stage 10: the notes as a list with the round number, "כן, לשלוח" · "לתקן את הרשימה"; only "כן, לשלוח"
// sends them to Booster. The wording around the list is a proposal (not in the flowchart), waiting for Diva.
export const SKETCH_LIST_TYPE = 'sketch_notes_list';
export const SKETCH_SENT_TYPE = 'sketch_notes_sent';
export const SKETCH_LIST_BUTTONS = [B.sketchSend, B.sketchRelist];
export const SKETCH_ROUNDS = 3;
const LIST_HEAD = (n) => `סבב תיקונים ${n}${n <= SKETCH_ROUNDS ? ` מתוך ${SKETCH_ROUNDS}` : ''}. הנה מה שהבנתי:`;
const LIST_ASK = 'לשלוח את התיקונים?';
export const notesItems = (note) => String(note ?? '').split('\n')
  .map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim()).filter(Boolean);
export const sketchListText = (n, note) => [LIST_HEAD(n), ...notesItems(note).map((c, i) => `${i + 1}. ${c}`), LIST_ASK].join('\n');
// The notes of a list Lizi sent (what the client saw is what goes to Booster), or null.
export function parseSketchList(text) {
  const lines = String(text ?? '').split('\n');
  if (!/^סבב תיקונים \d+/.test(lines[0] ?? '')) return null;
  const items = [];
  for (const line of lines.slice(1)) {
    const m = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (m) items.push(m[1].trim());
  }
  return items.length ? items.join('\n') : null;
}
export const SKETCH_NOTES_DONE = 'תודה, רשמתי את התיקונים. אעדכן אתכם כאן כשהסקיצה המעודכנת מוכנה.';
export const SKETCH_APPROVED = 'מעולה, שמחה שאהבתם! רשמתי שהסקיצה מאושרת, ואעדכן אתכם כאן בהמשך.';
// Stage 12: after the approval, the address — Diva's [domain] script with its three buttons (x2-taps.js answers them).
export const SKETCH_APPROVED_ADDRESS = `מעולה, שמחה שאהבתם! רשמתי שהסקיצה מאושרת.\n${X2_ADDRESS_ASK}`;
export const SKETCH_PICK = 'תודה, העברתי את התיקונים לדיוה. ואיזו סקיצה בחרתם?';
export const SKETCH_PICK_BUTTONS = [B.sketch1, B.sketch2, B.sketchExtra];
export const SKETCH_FAILED = 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.';
// A third sketch ordered (spec 2026-12-23 §6). Proposed wording, waiting for Diva's approval.
export const EXTRA_KEY = 'extra_sketch';
export const SKETCH_EXTRA_TYPE = 'sketch_extra_ordered';
export const SKETCH_EXTRA_ORDERED = 'מעולה! הקישור לתשלום יגיע לכאן בעוד רגע. אחרי התשלום אשאל אתכם מה לשנות בכיוון, והסקיצה הנוספת תגיע עד 48 שעות בימי עסקים.';
export const SKETCH_DIRECTION_TYPE = 'sketch_direction_question';
export const SKETCH_EXTRA_AGAIN = 'כבר הזמנתם סקיצה נוספת, הקישור לתשלום נמצא למעלה בשיחה.';

const TAPS = new Set(['x2s:1', 'x2s:2', 'x2s:3', 'x2s:extra', 'x2s:notes', 'x2s:fix', 'x2s:ok', 'x2s:send', 'x2s:relist']);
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
export const _depsForTest = () => deps;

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
    // A sketch was already chosen in this chat: Lizi's "מעולה, סקיצה N נבחרה" is in its history.
    async choseSketch(businessId, from) {
      const { count, error } = await supabase.from('client_messages').select('id', { count: 'exact', head: true })
        .eq('business_id', businessId).eq('session_id', from).eq('direction', 'out').eq('message_type', SKETCH_NOTES_TYPE)
        .like('text', 'מעולה, סקיצה %');
      if (error) throw error;
      return (count ?? 0) > 0;
    },
    // The last list of notes Lizi sent in this chat, and how many rounds were sent to Booster before it.
    async lastList(businessId, from) {
      const { data, error } = await supabase.from('client_messages').select('text, message_type')
        .eq('business_id', businessId).eq('session_id', from).eq('direction', 'out')
        .order('created_at', { ascending: false }).limit(1);
      if (error) throw error;
      const row = data?.[0];
      return row?.message_type === SKETCH_LIST_TYPE ? row.text : null;
    },
    async sentRounds(businessId, from) {
      const { count, error } = await supabase.from('client_messages').select('id', { count: 'exact', head: true })
        .eq('business_id', businessId).eq('session_id', from).eq('direction', 'out').eq('message_type', SKETCH_SENT_TYPE);
      if (error) throw error;
      // An update list confirmed after the sketches (x2-collect.js, route 'notes') was a round sent to Booster too.
      const { LIST_TYPE } = await import('./x2-collect.js');
      const { data: lists, error: e2 } = await supabase.from('client_messages').select('media')
        .eq('business_id', businessId).eq('session_id', from).eq('direction', 'out').eq('message_type', LIST_TYPE);
      if (e2) throw e2;
      const notes = (lists ?? []).filter((r) => (Array.isArray(r.media) ? r.media : []).some((m) => m?.type === LIST_TYPE && m.state === 'done' && m.route === 'notes')).length;
      return (count ?? 0) + notes;
    },
    // A third sketch was already ordered in this chat: Lizi's "הקישור בדרך" is in its history.
    async orderedExtra(businessId, from) {
      const { count, error } = await supabase.from('client_messages').select('id', { count: 'exact', head: true })
        .eq('business_id', businessId).eq('session_id', from).eq('direction', 'out').eq('message_type', SKETCH_EXTRA_TYPE);
      if (error) throw error;
      return (count ?? 0) > 0;
    },
  };
}
// The portal's add-on list and order (portal-tools.js), for the one client of this chat.
async function portalOf(contact, phone) {
  if (deps.portal) return deps.portal;
  const { makePortalTools } = await import('./portal-tools.js');
  // A paying client the portal knows by phone only (no contact, task 31c2d903): the order goes by the phone alone.
  const c = contact?.clients?.[0] ?? null;
  return makePortalTools({ phone, clientRef: c?.client_ref ?? null, who: c?.client_name ?? c?.contact_name ?? contact?.name ?? 'לקוח' });
}
const saveDirection = async (args) => (deps.saveDirection ?? (await import('./x2-confirm.js')).saveDirection)(args);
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
  // The old "רוצים תיקונים" (the template of before 22.12) before a sketch was chosen (tester 4b #15, Diva 22.12
  // 16:42): back to the current stage — the "הסקיצות מוכנות" question again, the same message. Unknown → as before.
  if (tap === 'x2s:notes' && await backToChoice(out, { businessId, from, contact })) return 'pick';
  if (tap === 'x2s:notes' || tap === 'x2s:fix' || tap === 'x2s:relist') {
    await reply(out, { businessId, from, contact, text: SKETCH_NOTES_ASK, type: SKETCH_NOTES_TYPE });
    return 'asked';
  }
  if (tap === 'x2s:ok') return approve(out, { businessId, from, contact, phone, messageId });
  if (tap === 'x2s:extra') return orderExtra(out, { businessId, from, contact, phone });
  if (tap === 'x2s:send') return sendList(out, { businessId, from, contact, phone, messageId });
  const n = Number(tap.slice(4));
  const r = await toBooster({ phone, action: 'choice', n, messageId });
  if (!r.ok) {
    await out.notify(`⚠️ ${whoOf(contact, from)} בחר/ה בסקיצה ${n}, והבחירה לא נרשמה בבוסטר (${r.error}). כדאי לסמן בליד.`).catch(() => {});
    await reply(out, { businessId, from, contact, text: SKETCH_FAILED });
    return 'failed';
  }
  await reply(out, { businessId, from, contact, text: sketchChosenText(n), buttons: SKETCH_CHOSEN_BUTTONS, type: SKETCH_NOTES_TYPE });
  return 'chosen';
}

async function backToChoice(out, { businessId, from, contact }) {
  try {
    if (await out.choseSketch(businessId, from)) return false;
    const lq = deps.lastQuestion ?? await import('./x2-last-question.js');
    const q = lq.lastQuestionOf(businessId, from);
    if (!q || !q.ids.has('x2s:1')) return false;
    const sent = await (deps.resend ?? (async (x) => lq.resendQuestion(x, await import('../wa-send.js'))))(q);
    if (q.args?.text) {
      await out.saveOut({
        business_id: businessId, session_id: from, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null,
        message_type: 'text', text: q.args.text, sent_text: q.args.text, client_refs: contact?.clients ?? null, handled: 'client_mode',
      }).catch(() => {});
    }
    return true;
  } catch (e) {
    console.error('[x2-sketch] back to the choice failed — as before:', e.message);
    return false;
  }
}

// "סקיצה נוספת ב-99 ₪": the order goes to the portal at the price of its list (never a sum in code); Booster
// pulls it (awaiting payment) and sends the payment link as x2_addon_pay with addon_key extra_sketch.
async function orderExtra(out, { businessId, from, contact, phone }) {
  const who = whoOf(contact, from);
  const toDiva = async (why) => {
    await out.notify(`🎨 ${who} ביקש/ה סקיצה נוספת, וההזמנה לא נרשמה בפורטל (${why}). כדאי לשלוח קישור לתשלום ולעדכן בליד.`).catch(() => {});
    await reply(out, { businessId, from, contact, text: SKETCH_FAILED });
    return 'extra_failed';
  };
  // The order is for the ONE client of this chat (like handler.js); more than one → Diva. None: a paying client the
  // portal knows by phone only (Booster's card without a contact, task 31c2d903) orders by the phone — the portal finds
  // the lead in x_state, and answers not_found (→ Diva) when it does not know the phone.
  const clients = contact?.clients ?? [];
  if (clients.length > 1) return toDiva('multiple_clients');
  if (clients.length === 1 ? !clients[0]?.client_ref : !contact?.booster) return toDiva('no_client');
  // No second order: an unreadable history goes to Diva rather than risk one.
  let before;
  try { before = await out.orderedExtra(businessId, from); } catch (e) {
    return toDiva(`history_unavailable: ${e.message}`);
  }
  if (before) {
    await reply(out, { businessId, from, contact, text: SKETCH_EXTRA_AGAIN });
    return 'extra_again';
  }
  let row = null;
  let res;
  try {
    const tools = await portalOf(contact, phone);
    const list = await tools.get_addons();
    if (!list.ok) return toDiva(list.error ?? 'no_list');
    row = cleanAddons(list.addons).find((r) => r.key === EXTRA_KEY);
    if (!row) return toDiva('not_in_list');
    res = await tools.order_addon({ addon_key: EXTRA_KEY, price_ils: row.price_ils });
  } catch (e) {
    return toDiva(e.message);
  }
  if (!res?.ok) return toDiva(res?.error ?? 'order_failed');
  console.log(`[x2-sketch] extra sketch ordered for …${String(from).slice(-4)} (${priceText(row)}, order ${res.order_id ?? '?'})`);
  await reply(out, { businessId, from, contact, text: SKETCH_EXTRA_ORDERED, type: SKETCH_EXTRA_TYPE });
  return 'extra';
}

async function approve(out, { businessId, from, contact, phone, messageId }) {
  const r = await toBooster({ phone, action: 'approve', messageId });
  if (!r.ok) {
    await out.notify(`⚠️ ${whoOf(contact, from)} אישר/ה את הסקיצה ("הכל מושלם"), והאישור לא נרשם בבוסטר (${r.error}). כדאי לאשר בליד.`).catch(() => {});
    await reply(out, { businessId, from, contact, text: SKETCH_FAILED });
    return 'failed';
  }
  await reply(out, { businessId, from, contact, text: SKETCH_APPROVED_ADDRESS, buttons: X2_ADDRESS_BUTTONS });
  return 'approved';
}

// The client's message right after a changes question (handler.js): the list for "כן, לשלוח", or the approval in words.
export async function recordSketchNotes({ businessId, from, contact, note, messageId }) {
  const out = await io();
  const phone = normalizeIlPhone(from);
  if (approvesInWords(note)) return approve(out, { businessId, from, contact, phone, messageId });
  if (!notesItems(note).length) {
    await reply(out, { businessId, from, contact, text: SKETCH_NOTES_ASK, type: SKETCH_NOTES_TYPE });
    return 'asked';
  }
  let rounds = 0;
  try { rounds = await out.sentRounds(businessId, from); } catch (e) {
    console.error('[x2-sketch] reading the rounds failed — round 1:', e.message);
  }
  await reply(out, { businessId, from, contact, text: sketchListText(rounds + 1, note), buttons: SKETCH_LIST_BUTTONS, type: SKETCH_LIST_TYPE });
  return 'listed';
}

// "כן, לשלוח" under the list: the notes of the list (the last message of the chat) to Booster. No list → the question.
async function sendList(out, { businessId, from, contact, phone, messageId }) {
  let note = null;
  try { note = parseSketchList(await out.lastList(businessId, from)); } catch (e) {
    console.error('[x2-sketch] reading the list failed:', e.message);
  }
  if (!note) {
    await reply(out, { businessId, from, contact, text: SKETCH_NOTES_ASK, type: SKETCH_NOTES_TYPE });
    return 'asked';
  }
  const r = await toBooster({ phone, action: 'notes', text: note, messageId });
  if (r.ok) {
    await reply(out, { businessId, from, contact, text: SKETCH_NOTES_DONE, type: SKETCH_SENT_TYPE });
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

// x2-outbox.js, after the direction question went out (or was handed to Diva): the question joins the chat's history,
// so handler.js reads the next message as the direction.
export async function markDirectionAsked({ businessId, to, text, waMessageId = null }) {
  const out = await io();
  await out.saveOut({
    business_id: businessId, session_id: to, direction: 'out', wa_message_id: waMessageId,
    message_type: SKETCH_DIRECTION_TYPE, text, sent_text: text, client_refs: null, handled: 'client_mode',
  });
}

// The client's message right after the direction question (handler.js) → Booster's 'direction', which opens the one
// task "סקיצה 3". "רשמתי" only after Booster kept it; down → kept and retried (x2-confirm.js), the 22.12 wording.
export async function recordSketchDirection({ businessId, from, contact, note, messageId }) {
  const out = await io();
  const phone = normalizeIlPhone(from);
  const who = whoOf(contact, from);
  let r;
  try { r = await saveDirection({ businessId, phone, text: note, messageId }); } catch (e) {
    r = { status: 'not_kept', error: e.message };
  }
  if (r.status === 'saved') {
    if (!r.repeat) await reply(out, { businessId, from, contact, text: SKETCH_DIRECTION_DONE });
    return 'direction';
  }
  if (r.status === 'final') {
    await out.notify(`🎨 ${who} כתב/ה כיוון לסקיצה הנוספת, ובוסטר לא קיבל אותו (${r.error}). לבדוק בליד ולפתוח משימת סקיצה 3 בעצמך:\n${note}`).catch(() => {});
    await reply(out, { businessId, from, contact, text: SKETCH_FAILED });
    return 'direction_failed';
  }
  await reply(out, { businessId, from, contact, text: X2_CONFIRM_PENDING });
  const line = r.status === 'kept'
    ? `ליזי לא הצליחה לשמור בבוסטר את הכיוון לסקיצה הנוספת (${r.error}). ללקוח נאמר שליזי מוודאת שזה נרשם. ליזי מנסה שוב כל 2 דקות עד 6 שעות, ותענה ללקוח רק אחרי שבוסטר שמר.`
    : `ליזי לא הצליחה לשמור בבוסטר את הכיוון לסקיצה הנוספת (${r.error}), ואין ניסיון חוזר. ללקוח נאמר שליזי מוודאת שזה נרשם. לרשום בליד ולפתוח משימת סקיצה 3:\n${note}`;
  await out.notify(`🎨 ${who}: ${line}`).catch(() => {});
  return r.status === 'kept' ? 'direction_kept' : 'direction_not_kept';
}
