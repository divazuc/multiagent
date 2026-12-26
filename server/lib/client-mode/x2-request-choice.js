// The client's choice on Booster's "received, short" update (Diva, 16.12).
//
// Booster sorted a change request that needs more than what is left this month,
// parked it waiting for the client, and sent through Lizi x2_request_received
// with state 'short' and the three buttons (x2-outbox.js):
//   רק הראשונים (x2r:part) · להוסיף 5 עדכונים / כן, להוסיף (x2r:pack) · לחכות לחודש הבא (x2r:wait)
// A tap on one of them, ON THAT MESSAGE (the tap's context id is the message
// Lizi logged in x2_outbox_log), goes to Booster with the request's id
// (booster-client.js sendX2RequestChoice), and the request waiting there goes on
// by itself. The client gets a short fixed answer at once (also in the shadow week:
// fixed wording, like the menus).
//
// The same ids on Lizi's own quota message (agents/client.js, countedTurn) have
// no outbox row behind them: null here, and the agent's turn answers as before.
// Booster did not take the choice → Diva gets a line and the client the "not sure"
// sentence (the pack: Diva's addon-yes sentence, as Lizi's own pack choice).
//
// Lizi's own quota answer before Booster's event for that request came in (task 5d0b7e14): Booster has not sorted the
// request yet, so the choice is held on the list row (x2-told.js) and the client gets the same answer at once; the event
// (x2-outbox.js) passes it to Booster with its request id, once. After the event the tap finds the event's row by the
// id of Lizi's message (the outbox row keeps it) and goes as a tap on Booster's own message.
import { normalizeIlPhone } from '../booster-client.js';
import { X2_UNKNOWN_MSG, X2_UNKNOWN_BUTTONS, MENU_BUTTONS } from './x2-texts.js';
import { PACK_TEXT, PACK_BUTTONS } from './x2-requests.js';

const CHOICE_OF = { 'x2r:part': 'part', 'x2r:pack': 'pack', 'x2r:wait': 'wait' };
export const CHOICE_HE = { part: 'רק הראשונים', pack: 'להוסיף 5 עדכונים', wait: 'לחכות לחודש הבא' };
const MORE = [MENU_BUTTONS.menu, MENU_BUTTONS.allGood];

// 'part' | 'pack' | 'wait' | null — a reply button (free text) or a template quick reply.
export function shortTap(message) {
  const id = message?.interactive?.button_reply?.id ?? message?.button?.payload ?? null;
  return CHOICE_OF[String(id ?? '')] ?? null;
}

// x2:<lead>:x2_request_received:<request> → the request id (Booster's requestEventId).
export function requestOfEvent(eventId) {
  const m = /^x2:[^:]+:x2_request_received:([^:]+)$/.exec(String(eventId ?? ''));
  return m ? m[1] : null;
}

// Lizi's answers (her own wording: Diva has no script for these).
export const partText = (n) => `מעולה, ${n ? `${n} השינויים הראשונים נשלחו` : 'השינויים הראשונים נשלחו'} לביצוע. כשהם יעלו לאתר אשלח לכם הודעה עם קישור. צריך עוד משהו?`;
export const WAIT_NEXT_TEXT = 'אין בעיה, הבקשה שמורה ותצא לביצוע בחודש הבא, כשהבקשות של החודש מתחדשות. אעדכן אתכם כשהעבודה עליה מתחילה. צריך עוד משהו?';
export const ALREADY_TEXT = 'כבר קיבלתי את הבחירה שלכם על הבקשה הזו. צריך עוד משהו?';

// ── test seams ──────────────────────────────────────────────────────────────
let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

async function io() {
  if (deps.io) return deps.io;
  const wa = await import('../wa-send.js');
  const { notifyDiva, KIND } = await import('./notify.js');
  const { supabase } = await import('../supabase.js');
  const booster = await import('../booster-client.js');
  return {
    sendButtons: wa.sendWhatsAppButtons,
    notify: (text) => notifyDiva({ kind: KIND.question, text }),
    sendChoice: booster.sendX2RequestChoice,
    told: (await import('./x2-told.js')).toldStore(supabase),
    // The outbox row of the message the button was on: only Booster's request update counts.
    async outboxRow(businessId, phone, waMessageId) {
      const { data, error } = await supabase.from('x2_outbox_log').select('event_id, key')
        .eq('business_id', businessId).eq('phone', phone).eq('wa_message_id', waMessageId).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    // Lizi's own answer row of a confirmed update list that went over the month's requests (x2-collect.js), by the
    // WhatsApp id of the message the button was on.
    async quotaList(businessId, from, waMessageId) {
      const { LIST_TYPE } = await import('./x2-collect.js');
      const { data, error } = await supabase.from('client_messages').select('id, wa_message_id, media, created_at')
        .eq('business_id', businessId).eq('session_id', from).eq('direction', 'out').eq('message_type', LIST_TYPE)
        .eq('wa_message_id', waMessageId).limit(1);
      if (error) throw error;
      const m = (Array.isArray(data?.[0]?.media) ? data[0].media : []).find((x) => x?.type === LIST_TYPE);
      return m?.state === 'done' && m.route === 'quota' ? { ...m, row: data[0] } : null;
    },
    // The answer joins the chat's history, so the agent's next turn sees it.
    async saveOut(row) {
      const { error } = await supabase.from('client_messages').insert(row);
      if (error) throw error;
    },
  };
}

// Returns { handled: true, done } when the tap was on Booster's update, or null
// (not one of the three, not on Booster's message, or the log could not be read:
// the agent answers as before).
export async function handleRequestChoice({ businessId, from, contact, message }) {
  const choice = shortTap(message);
  const quoted = message?.context?.id;
  if (!choice || !quoted) return null;
  const phone = normalizeIlPhone(from);
  if (!phone) return null;
  const out = await io();
  let row;
  try {
    row = await out.outboxRow(businessId, phone, quoted);
  } catch (e) {
    console.error('[x2-request-choice] outbox log read failed — the agent answers:', e.message);
    return null;
  }
  // Lizi's own quota answer on a confirmed update list (x2-collect.js, route 'quota'): the request was opened in the
  // portal over the month's requests and Booster parks it — the choice goes to Booster's one waiting request (no id).
  let requestId = null;
  if (row?.key === 'x2_request_received') requestId = requestOfEvent(row.event_id);
  else {
    let mine = null;
    try { mine = typeof out.quotaList === 'function' ? await out.quotaList(businessId, from, quoted) : null; } catch (e) {
      console.error('[x2-request-choice] reading the update list failed — the agent answers:', e.message);
    }
    if (!mine) return null;
    if (mine.request_id && mine.row && out.told) return holdTap({ out, businessId, from, contact, phone, quoted, choice, mine });
  }

  const send = sender({ out, businessId, from, contact });
  return passOn({ out, send, phone, requestId, choice, from, contact });
}

const whoOf = (contact, from) => `${contact?.clients?.[0]?.contact_name ?? contact?.name ?? 'לקוח'} (…${String(from).slice(-4)})`;
// Diva's line when Booster did not take a choice (also for a held one, x2-outbox.js).
export const choiceFailedLine = (who, choice, error) =>
  `${who} בחר/ה "${CHOICE_HE[choice]}" על בקשת עדכון שגדולה ממה שנשאר החודש, ובוסטר לא קיבל את הבחירה (${error ?? 'לא ידוע'}). הבקשה מחכה ללקוח בבוסטר: כדאי להמשיך אותה בעצמך.`;

const sender = ({ out, businessId, from, contact }) => async (text, buttons) => {
  let sent = null;
  try { sent = await out.sendButtons({ to: from, text, buttons, businessId }); } catch (e) {
    console.error('[x2-request-choice] send failed:', e.message);
  }
  await out.saveOut({
    business_id: businessId, session_id: from, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null,
    message_type: 'text', text, sent_text: text, client_refs: contact?.clients ?? null, handled: 'client_mode',
  }).catch((e) => console.error('[x2-request-choice] saving the answer failed:', e.message));
};

const answerOf = (choice, changes = null) => (choice === 'part' ? [partText(changes), MORE]
  : choice === 'pack' ? [PACK_TEXT, PACK_BUTTONS] : [WAIT_NEXT_TEXT, MORE]);

async function passOn({ out, send, phone, requestId, choice, from, contact }) {
  const res = await out.sendChoice({ phone, requestId, choice });
  if (res?.ok) {
    await send(...answerOf(choice, res.changes));
    return { handled: true, done: choice };
  }
  if (res?.error === 'already_chosen') {
    await send(ALREADY_TEXT, MORE);
    return { handled: true, done: 'already' };
  }
  await out.notify(choiceFailedLine(whoOf(contact, from), choice, res?.error))
    .catch((e) => console.error('[x2-request-choice] notify failed:', e.message));
  if (choice === 'pack') await send(PACK_TEXT, PACK_BUTTONS);
  else await send(X2_UNKNOWN_MSG, X2_UNKNOWN_BUTTONS);
  return { handled: true, done: 'diva' };
}

// A tap on Lizi's own three choices before Booster's event (the request not sorted there yet): held on the list row, and
// the client gets the answer of the choice at once (no count of changes: Booster has not said it). A second tap: the
// "already" answer. Booster's event came in meanwhile (its row has Lizi's message id now): the held choice goes to it
// here, claimed once, so the event and the tap never both send it.
async function holdTap({ out, businessId, from, contact, phone, quoted, choice, mine }) {
  const told = await import('./x2-told.js');
  const send = sender({ out, businessId, from, contact });
  let held;
  try { held = await told.holdChoice(out.told, mine.row, choice); } catch (e) {
    console.error('[x2-request-choice] holding the choice failed — Booster without the id:', e.message);
    return passOn({ out, send, phone, requestId: null, choice, from, contact });
  }
  if (held !== 'held') {
    await send(ALREADY_TEXT, MORE);
    return { handled: true, done: 'already' };
  }
  let row = null;
  try { row = await out.outboxRow(businessId, phone, quoted); } catch { /* the event delivers it */ }
  const requestId = row?.key === 'x2_request_received' ? requestOfEvent(row.event_id) : null;
  if (requestId) {
    let mineNow = null;
    try { mineNow = await told.claimHeld(out.told, mine.row.id); } catch (e) { console.error('[x2-request-choice] claim failed:', e.message); }
    if (mineNow) return passOn({ out, send, phone, requestId, choice, from, contact });
  }
  await send(...answerOf(choice));
  return { handled: true, done: 'held' };
}
