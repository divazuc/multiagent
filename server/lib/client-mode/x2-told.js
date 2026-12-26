// What Lizi already told the client about a request she opened from the chat (task 5d0b7e14, of d2449325).
//
// A confirmed update list (x2-collect.js confirmList, live) opens the request in the portal (POST /bot/x/request) and Lizi
// answers at once: OPENED_TEXT ("נשלח לביצוע", route portal / joined) or shortText with the three choices (route quota,
// over the month's requests). Up to ~10 minutes later Booster's round sends x2_request_received for the same request
// (x2-outbox.js). When that event says what Lizi already said, no second message goes to the client:
//   route portal / joined + state 'queued'                     → the same news
//   route quota           + state 'short' with the same `left` → the same news (the same three choices)
// Anything else (Lizi said "נשלח לביצוע" and Booster says short or review; Lizi showed the choices and Booster says
// queued) still goes out. The match is by the request itself: Booster's params.portal_request_id (its
// client_requests.portal_request_id) against the portal id Lizi saved on the list row (request_id). No id on the event,
// or no list row with it → not certain → sent as today.
//
// A tap on Lizi's three choices before Booster's event (x2-request-choice.js) is held on the list row (choice, choice_at)
// and answered at once; when the event comes in it goes to Booster with the event's request id, once (choice_sent_at,
// claimed on the row as read).
import { LIST_TYPE } from './x2-collect.js';

const SAME_ROUTES = new Set(['portal', 'joined']);

export const listOfRow = (row) => (Array.isArray(row?.media) ? row.media : []).find((m) => m?.type === LIST_TYPE) ?? null;

// pure: does the event say what the list's answer said?
export function sameNews(list, params) {
  if (!list || list.state !== 'done') return false;
  if (SAME_ROUTES.has(list.route)) return params?.state === 'queued';
  if (list.route === 'quota') {
    return params?.state === 'short' && Number.isInteger(list.left) && Number(params.left) === list.left;
  }
  return false;
}

// The rows behind it (client_messages), given to each function: x2-outbox.js (db.told) and x2-request-choice.js (io.told).
export function toldStore(supabase) {
  const rows = async (businessId, to) => {
    const { data, error } = await supabase.from('client_messages').select('id, wa_message_id, media, created_at')
      .eq('business_id', businessId).eq('session_id', to).eq('direction', 'out').eq('message_type', LIST_TYPE)
      .order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    return data ?? [];
  };
  return {
    rows,
    // The media as read → the new one; false when another writer changed it first.
    async swapMedia(id, before, after) {
      const { data, error } = await supabase.from('client_messages').update({ media: after })
        .eq('id', id).eq('media', JSON.stringify(before)).select('id');
      if (error) throw error;
      return Boolean(data?.length);
    },
    async row(id) {
      const { data, error } = await supabase.from('client_messages').select('id, wa_message_id, media, created_at').eq('id', id).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
  };
}

// The confirmed list row of this portal request, newest first, or null.
export async function toldRow(s, { businessId, to, portalRequestId }) {
  if (!portalRequestId) return null;
  const all = await s.rows(businessId, to);
  return all.find((r) => {
    const l = listOfRow(r);
    return l?.state === 'done' && l.request_id && String(l.request_id) === String(portalRequestId);
  }) ?? null;
}

const withList = (row, patch) => row.media.map((m) => (m?.type === LIST_TYPE ? { ...m, ...patch } : m));

// A tap before Booster's event: the choice on the row. → 'held' | 'already' (a choice is there) | 'lost' (a race).
export async function holdChoice(s, row, choice, now = Date.now()) {
  const l = listOfRow(row);
  if (!l) return 'lost';
  if (l.choice) return 'already';
  return (await s.swapMedia(row.id, row.media, withList(row, { choice, choice_at: new Date(now).toISOString() }))) ? 'held' : 'lost';
}

// The held choice, claimed once for sending → the choice, or null (none, already sent, or another claim won).
export async function claimHeld(s, rowId, now = Date.now()) {
  const row = await s.row(rowId);
  const l = listOfRow(row);
  if (!l?.choice || l.choice_sent_at) return null;
  return (await s.swapMedia(row.id, row.media, withList(row, { choice_sent_at: new Date(now).toISOString() }))) ? l.choice : null;
}

// Held choices of this chat that no event took yet (quota lists of the last week): for Booster's event without
// portal_request_id, which cannot be tied to one of them.
export async function heldOpen(s, { businessId, to }, now = Date.now()) {
  return (await s.rows(businessId, to)).filter((r) => {
    const l = listOfRow(r);
    return l?.route === 'quota' && l.choice && !l.choice_sent_at && now - Date.parse(r.created_at ?? 0) <= 7 * 24 * 3600 * 1000;
  });
}
