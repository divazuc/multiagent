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
import { normalizeIlPhone } from '../booster-client.js';
import { X2_UNKNOWN_MSG, X2_UNKNOWN_BUTTONS, MENU_BUTTONS } from './x2-texts.js';
import { PACK_TEXT, PACK_BUTTONS } from './x2-requests.js';

const CHOICE_OF = { 'x2r:part': 'part', 'x2r:pack': 'pack', 'x2r:wait': 'wait' };
const CHOICE_HE = { part: 'רק הראשונים', pack: 'להוסיף 5 עדכונים', wait: 'לחכות לחודש הבא' };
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
      const { data, error } = await supabase.from('client_messages').select('media')
        .eq('business_id', businessId).eq('session_id', from).eq('direction', 'out').eq('message_type', LIST_TYPE)
        .eq('wa_message_id', waMessageId).limit(1);
      if (error) throw error;
      const m = (Array.isArray(data?.[0]?.media) ? data[0].media : []).find((x) => x?.type === LIST_TYPE);
      return m?.state === 'done' && m.route === 'quota' ? m : null;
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
  }

  const send = async (text, buttons) => {
    let sent = null;
    try { sent = await out.sendButtons({ to: from, text, buttons, businessId }); } catch (e) {
      console.error('[x2-request-choice] send failed:', e.message);
    }
    await out.saveOut({
      business_id: businessId, session_id: from, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null,
      message_type: 'text', text, sent_text: text, client_refs: contact?.clients ?? null, handled: 'client_mode',
    }).catch((e) => console.error('[x2-request-choice] saving the answer failed:', e.message));
  };

  const res = await out.sendChoice({ phone, requestId, choice });
  if (res?.ok) {
    if (choice === 'part') await send(partText(res.changes), MORE);
    else if (choice === 'pack') await send(PACK_TEXT, PACK_BUTTONS);
    else await send(WAIT_NEXT_TEXT, MORE);
    return { handled: true, done: choice };
  }
  if (res?.error === 'already_chosen') {
    await send(ALREADY_TEXT, MORE);
    return { handled: true, done: 'already' };
  }
  const who = `${contact?.clients?.[0]?.contact_name ?? contact?.name ?? 'לקוח'} (…${String(from).slice(-4)})`;
  await out.notify(`${who} בחר/ה "${CHOICE_HE[choice]}" על בקשת עדכון שגדולה ממה שנשאר החודש, ובוסטר לא קיבל את הבחירה (${res?.error ?? 'לא ידוע'}). הבקשה מחכה ללקוח בבוסטר: כדאי להמשיך אותה בעצמך.`)
    .catch((e) => console.error('[x2-request-choice] notify failed:', e.message));
  if (choice === 'pack') await send(PACK_TEXT, PACK_BUTTONS);
  else await send(X2_UNKNOWN_MSG, X2_UNKNOWN_BUTTONS);
  return { handled: true, done: 'diva' };
}
