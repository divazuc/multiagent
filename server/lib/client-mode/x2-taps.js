// The express buttons that had no answer (Diva 22.12: "שתמיד יהיה איזשהו מענה הגיוני"):
//
//   under "התשלום התקבל" (x2_paid, the message without the confirm):
//     "לא, מחכים לסקיצות" (x2p:no)   → X2_WAIT_OK
//     "שליחת חומרים"     (x2p:add)  → "בשמחה, מה להוסיף?" (the wait for the confirm answers it itself, x2-confirm.js)
//   under "השינוי מוכן" (x2_change_ready):
//     "כן, לפרסם"   (x2c:publish)   → "העברתי לדיוה" and a line to Diva (Booster takes no publish answer)
//     "יש הערות"    (x2c:notes)     → "מה לשנות באתר?"
//   under "השינוי עלה לאתר" (x2_change_live):
//     "מאושר"       (x2c:ok)        → X2_WAIT_OK
//     "יש הערה"     (x2c:note)      → "מה לשנות באתר?"
//
// Only wordings Diva already approved — no new text. After a question ("מה להוסיף?", "מה לשנות?") the next message
// goes on as any message: the client agent for a client, and for an express lead without client mode the "not sure"
// sentence is skipped once (last_unsure_at) so the words reach Diva as a line, like "כן, אוסיף".
// Called from the client gate (gate.js) on the X2 business, after the confirm wait. Fixed wording: sent at once.
import { X2_BUTTONS as B, X2_WAIT_OK, X2_CONFIRM_ADD_PROMPT, X2_REQUEST_PROMPT, X2_CONFIRM_ALREADY } from './x2-texts.js';
import { SKETCH_FAILED } from './x2-sketch.js';

const ANSWERS = {
  [B.noThanks.id]: { text: X2_WAIT_OK },
  [B.addMaterials.id]: { text: X2_CONFIRM_ADD_PROMPT, next: true },
  [B.publish.id]: { text: SKETCH_FAILED, tell: 'אישר/ה לפרסם באתר את השינוי שמוכן ("כן, לפרסם")' },
  [B.changeNotes.id]: { text: X2_REQUEST_PROMPT, next: true },
  [B.liveOk.id]: { text: X2_WAIT_OK },
  [B.liveNote.id]: { text: X2_REQUEST_PROMPT, next: true },
};

// A paid client only (tester 4b #7, 23.12): "מאושר, נצא לדרך" again, after the confirm wait is over — the sketches
// already started. Asked by the gate in the client path, after the confirm wait had its turn.
const CLIENT_ANSWERS = {
  [B.confirmStart.id]: { text: X2_CONFIRM_ALREADY },
  [B.payLater.id]: { text: X2_WAIT_OK }, // "לא עכשיו" under an add-on's payment link (stage 17)
};

export function x2Tap(message, { client = false } = {}) {
  const id = String(message?.interactive?.button_reply?.id ?? message?.button?.payload ?? '');
  if (Object.hasOwn(ANSWERS, id)) return id;
  return client && Object.hasOwn(CLIENT_ANSWERS, id) ? id : null;
}

// ── test seams ──────────────────────────────────────────────────────────────
let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

async function io() {
  if (deps.io) return deps.io;
  const wa = await import('../wa-send.js');
  const { notifyDiva, KIND } = await import('./notify.js');
  const { supabase } = await import('../supabase.js');
  const { standdownActive } = await import('../coexistence.js');
  return {
    standdown: standdownActive,
    sendText: wa.sendWhatsAppMessage,
    notify: (text) => notifyDiva({ kind: KIND.question, text }),
    async saveOut(row) {
      const { error } = await supabase.from('client_messages').insert(row);
      if (error) throw error;
    },
    // The next message of an express lead goes to Diva without the "not sure" sentence (x2-entry.js step 6).
    async skipUnsure(businessId, phone, at) {
      const { error } = await supabase.from('x2_sessions').update({ last_unsure_at: at }).eq('business_id', businessId).eq('phone', phone);
      if (error) throw error;
    },
  };
}

// → the tap when answered here, null when Diva is in the chat.
export async function handleX2Tap({ businessId, from, phone, tap, name = null }, now = deps.now?.() ?? Date.now()) {
  const a = ANSWERS[tap] ?? CLIENT_ANSWERS[tap];
  const out = await io();
  try {
    if (await out.standdown(from, { businessId })) return null; // Diva is in this chat: on as before
  } catch { /* fails soft: go on */ }
  const sent = await out.sendText({ to: from, text: a.text, businessId });
  await out.saveOut({
    business_id: businessId, session_id: from, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null,
    message_type: 'text', text: a.text, sent_text: a.text, client_refs: null, handled: 'client_mode',
  }).catch((e) => console.error('[x2-taps] saving the answer failed:', e.message));
  if (a.next) await out.skipUnsure(businessId, phone, new Date(now).toISOString()).catch((e) => console.error('[x2-taps] session not marked:', e.message));
  if (a.tell) await out.notify(`${name ?? 'לקוח/ה'} (…${String(from).slice(-4)}) ${a.tell}. ללקוח נאמר שהעברתי אלייך.`).catch(() => {});
  return tap;
}
