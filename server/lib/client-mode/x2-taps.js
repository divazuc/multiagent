// The express buttons that had no answer (Diva 22.12: "שתמיד יהיה איזשהו מענה הגיוני"):
//
//   under "התשלום התקבל" (x2_paid, the message without the confirm):
//     "לא, מחכים לסקיצות" (x2p:no)   → X2_WAIT_OK
//     "שליחת חומרים"     (x2p:add)  → "בשמחה, מה להוסיף?" (the wait for the confirm answers it itself, x2-confirm.js)
//   under "השינוי מוכן" (x2_change_ready):
//     "כן, לפרסם"   (x2c:publish)   → to Booster (/api/bot/x2/change) → "העברתי לדיוה"; Booster down → the same
//                                      answer and a line to Diva, as before (spec row 6, 23.12)
//     "יש הערות"    (x2c:notes)     → "מה לשנות באתר?"; the next text goes to Booster as the notes (handleChangeNotes),
//                                      Booster down → the message goes on as any message, as before
//   under "השינוי עלה לאתר" (x2_change_live):
//     "מאושר"       (x2c:ok)        → X2_WAIT_OK
//     "יש הערה"     (x2c:note)      → "מה לשנות באתר?"
//
//   under "האתר מוכן" (Booster's x2_site_ready, [חדש 18]):
//     "כן, להעלות"     (x2w:up)       → to Booster (/api/bot/x2/site, action publish; Booster sends Diva the line) →
//                                      "העברתי לדיוה"; Booster did not take it → the same answer and Lizi's line to Diva
//     "יש לי תיקונים"  (x2w:fix)      → [חדש 15] "מה לשנות?"; the next text goes to Booster as the notes (one fix task
//                                      there) with the approved short thanks; Booster did not take it → Lizi's line to Diva
//   a voice note right after either question (Diva 24.12, "אחרי המנוי: תמלול ורשימה לאישור") → transcribed, and the
//   transcript comes back as the numbered list with "כן, לשלוח" · "לתקן את הרשימה" (x2c:send/relist, x2w:send/relist);
//   only "כן, לשלוח" sends it to Booster, like the text; "לתקן את הרשימה" asks the question again. No transcript → as before
//   the address, after the sketch is approved (x2-sketch.js, stage 12):
//     "יש לנו כתובת"   (x2n:own)      → [חדש 17] "מה הכתובת?"; the next text goes to Diva, as above
//     "כתובת חדשה" / "כתובת חינם"     → "העברתי לדיוה" and Diva a line with the choice
//   under "החיוב החודשי לא עבר" (Booster's x2_charge_failed, stage 18):
//     "לעדכן עכשיו"    (x2f:update)   → "העברתי לדיוה" and Diva a line to send the link of the payment method
//
// Only wordings Diva already approved — no new text. After a question ("מה להוסיף?", "מה לשנות?") the next message
// goes on as any message: the client agent for a client, and for an express lead without client mode the "not sure"
// sentence is skipped once (last_unsure_at) so the words reach Diva as a line, like "כן, אוסיף".
// Called from the client gate (gate.js) on the X2 business, after the confirm wait. Fixed wording: sent at once.
import { X2_BUTTONS as B, X2_WAIT_OK, X2_CONFIRM_ADD_PROMPT, X2_REQUEST_PROMPT, X2_CONFIRM_ALREADY, X2_FIX_ASK, X2_ADDRESS_OWN, X2_SITE_FIX } from './x2-texts.js';
import { SKETCH_FAILED } from './x2-sketch.js';

const ANSWERS = {
  [B.noThanks.id]: { text: X2_WAIT_OK },
  [B.addMaterials.id]: { text: X2_CONFIRM_ADD_PROMPT, next: true },
  [B.publish.id]: { text: SKETCH_FAILED, tell: 'אישר/ה לפרסם באתר את השינוי שמוכן ("כן, לפרסם")' },
  [B.changeNotes.id]: { text: X2_REQUEST_PROMPT, next: true, notes: true },
  [B.liveOk.id]: { text: X2_WAIT_OK },
  [B.liveNote.id]: { text: X2_REQUEST_PROMPT, next: true },
  [B.siteUp.id]: { text: SKETCH_FAILED, tell: 'אישר/ה להעלות את האתר לאוויר ("כן, להעלות"). לאשר עלייה' },
  [X2_SITE_FIX.id]: { text: X2_FIX_ASK, next: true, mark: 'x2_site_fix:' },
  'x2n:own': { text: X2_ADDRESS_OWN, next: true, mark: 'x2_address:' },
  'x2n:new': { text: SKETCH_FAILED, tell: 'בחר/ה כתובת חדשה לאתר ("כתובת חדשה", 100 ₪ + מע"מ לשנה)' },
  'x2n:free': { text: SKETCH_FAILED, tell: 'בחר/ה כתובת חינם לאתר ("כתובת חינם")' },
  [B.chargeUpdate.id]: { text: SKETCH_FAILED, tell: 'לחץ/ה "לעדכן עכשיו" אחרי שהחיוב החודשי לא עבר. לשלוח לו/ה קישור לעדכון אמצעי התשלום' },
};
// What the text after a question with a mark is, in Diva's line.
const MARKS = { 'x2_site_fix:': 'כתב/ה תיקונים לאתר שמוכן לעלייה (אחרי "יש לי תיקונים")', 'x2_address:': 'כתב/ה את הכתובת שיש לו/ה לאתר' };

// A paid client only (tester 4b #7, 23.12): "מאושר, נצא לדרך" again, after the confirm wait is over — the sketches
// already started. Asked by the gate in the client path, after the confirm wait had its turn.
const CLIENT_ANSWERS = {
  [B.confirmStart.id]: { text: X2_CONFIRM_ALREADY },
  [B.payLater.id]: { text: X2_WAIT_OK }, // "לא עכשיו" under an add-on's payment link (stage 17)
};

// The mark on the "מה לשנות באתר?" row: the next text of this chat is the notes of that "השינוי מוכן" (x2_change_ready).
const NOTES_MARK = 'x2_change_notes:';
const NOTES_WINDOW_MS = 24 * 60 * 60 * 1000;

// A voice note after the question: its transcript as a list for approval first (the head of update-ask, the ask and
// the buttons of the sketch notes' list). The list row's mark: x2_change_list:<request> / x2_site_list:.
const CHANGE_LIST_MARK = 'x2_change_list:';
const SITE_LIST_MARK = 'x2_site_list:';
const LIST_HEAD = 'הנה מה שהבנתי מהבקשה שלכם:';
const LIST_ASK = 'לשלוח את התיקונים?';
export const VOICE_LIST_BUTTONS = {
  change: [{ id: 'x2c:send', title: 'כן, לשלוח' }, { id: 'x2c:relist', title: 'לתקן את הרשימה' }],
  site: [{ id: 'x2w:send', title: 'כן, לשלוח' }, { id: 'x2w:relist', title: 'לתקן את הרשימה' }],
};
const LIST_TAPS = { 'x2c:send': 'change', 'x2c:relist': 'change', 'x2w:send': 'site', 'x2w:relist': 'site' };
const listItems = (t) => String(t ?? '').split('\n').map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim()).filter(Boolean);
export const voiceListText = (transcript) => [LIST_HEAD, ...listItems(transcript).map((c, i) => `${i + 1}. ${c}`), LIST_ASK].join('\n');
// The notes of a list Lizi sent (what the client saw is what goes to Booster), or null.
export function parseVoiceList(text) {
  const lines = String(text ?? '').split('\n');
  if (lines[0] !== LIST_HEAD) return null;
  const items = lines.slice(1).map((l) => /^\s*\d+[.)]\s+(.+)$/.exec(l)?.[1]?.trim()).filter(Boolean);
  return items.length ? items.join('\n') : null;
}

// x2:<lead>:x2_change_ready:<request> → the request id (Booster's requestEventId).
export function requestOfReadyEvent(eventId) {
  const m = /^x2:[^:]+:x2_change_ready:([^:]+)$/.exec(String(eventId ?? ''));
  return m ? m[1] : null;
}

export function x2Tap(message, { client = false } = {}) {
  const id = String(message?.interactive?.button_reply?.id ?? message?.button?.payload ?? '');
  if (Object.hasOwn(ANSWERS, id) || Object.hasOwn(LIST_TAPS, id)) return id;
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
  const { sendX2Change, sendX2Site } = await import('../booster-client.js');
  return {
    sendChange: sendX2Change,
    sendSite: sendX2Site,
    // The request of the "השינוי מוכן" the button was on (x2_outbox_log); null → Booster takes the lead's one ready request.
    async readyRequest(businessId, phone, waMessageId) {
      const { data, error } = await supabase.from('x2_outbox_log').select('event_id, key')
        .eq('business_id', businessId).eq('phone', phone).eq('wa_message_id', waMessageId).maybeSingle();
      if (error) throw error;
      return data?.key === 'x2_change_ready' ? requestOfReadyEvent(data.event_id) : null;
    },
    async lastRow(businessId, from) {
      const { data, error } = await supabase.from('client_messages').select('direction, handled, created_at, text')
        .eq('business_id', businessId).eq('session_id', from).order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    standdown: standdownActive,
    sendText: wa.sendWhatsAppMessage,
    sendButtons: wa.sendWhatsAppButtons,
    // → the transcript of a voice note, or null (no transcription configured, a failed download).
    async transcribe(mediaId, businessId) {
      const media = await import('./media.js');
      const token = await media.waTokenReal(businessId);
      if (!token) return null;
      const got = await media.downloadMetaMediaReal(mediaId, token);
      // The checks of prepareMedia: audio only, 5 minutes at most (a longer one goes on as before: "ההקלטה קצת ארוכה").
      const mime = got?.bytes ? media.sniff(got.bytes) : null;
      if (!mime?.startsWith('audio/') || media.isLongVoice(got.bytes, mime)) return null;
      return media.transcribeReal(got.bytes);
    },
    notify: (text) => notifyDiva({ kind: KIND.question, text }),
    // '*' so a table without the columns reads as empty.
    async session(businessId, phone) {
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId).eq('phone', phone).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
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
export async function handleX2Tap({ businessId, from, phone, tap, name = null, contextId = null, messageId = null }, now = deps.now?.() ?? Date.now()) {
  const out = await io();
  try {
    if (await out.standdown(from, { businessId })) return null; // Diva is in this chat: on as before
  } catch { /* fails soft: go on */ }
  if (LIST_TAPS[tap]) return listTap(out, { businessId, from, phone, tap, name, messageId }, now);
  let a = ANSWERS[tap] ?? CLIENT_ANSWERS[tap];
  if (tap === B.confirmStart.id) {
    // "already started" only when the sketches did start (confirmed_at, x2-confirm.js). The wait closed without it —
    // the client cancelled ("כן, לבטל ולקבל החזר", task 15d8f57f), or Booster stopped waiting — or the session cannot be
    // read: nothing is promised; the approved short thanks, and Diva a line.
    let s = null;
    try { s = await out.session(businessId, phone); } catch { s = null; }
    if (!s?.confirmed_at) a = { text: SKETCH_FAILED, tell: 'לחץ/ה "מאושר, נצא לדרך" אחרי שההמתנה לאישור הסיכום נסגרה בלי אישור (ביטול, או שבוסטר כבר לא חיכה). הסקיצות לא התחילו דרך ליזי, ולא נאמר ללקוח שהן בעבודה. לבדוק בליד' };
  }
  let tell = a.tell;
  let requestId = null;
  if ((tap === B.publish.id || a.notes) && out.readyRequest && contextId) {
    requestId = await out.readyRequest(businessId, phone, contextId).catch(() => null);
  }
  if (tap === B.publish.id && out.sendChange) {
    // "כן, לפרסם" goes to Booster; taken (or taken before) → no line to Diva. Anything else → today's line.
    const r = await out.sendChange({ phone, requestId, action: 'publish', messageId }).catch(() => ({ ok: false }));
    if (r?.ok || r?.error === 'already_answered') tell = null;
  }
  if (tap === B.siteUp.id && out.sendSite) {
    // "כן, להעלות" goes to Booster, which sends Diva the line itself; taken (or taken before) → no line from Lizi.
    const r = await out.sendSite({ phone, action: 'publish', messageId }).catch(() => ({ ok: false }));
    if (r?.ok || r?.error === 'already_answered') tell = null;
  }
  const sent = await out.sendText({ to: from, text: a.text, businessId });
  await out.saveOut({
    business_id: businessId, session_id: from, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null,
    message_type: 'text', text: a.text, sent_text: a.text, client_refs: null,
    handled: a.mark ?? (a.notes && out.sendChange ? `${NOTES_MARK}${requestId ?? ''}` : 'client_mode'),
  }).catch((e) => console.error('[x2-taps] saving the answer failed:', e.message));
  if (a.next) await out.skipUnsure(businessId, phone, new Date(now).toISOString()).catch((e) => console.error('[x2-taps] session not marked:', e.message));
  if (tell) await out.notify(`${name ?? 'לקוח/ה'} (…${String(from).slice(-4)}) ${tell}. ללקוח נאמר שהעברתי אלייך.`).catch(() => {});
  return tap;
}

// "כן, לשלוח" / "לתקן את הרשימה" under the list of a voice note. Send: the list (the last message of the chat) to
// Booster, as the text would go; not taken → the short thanks and a line to Diva with the list. "לתקן את הרשימה", or no
// list to send → the question again, so the next text or voice is the notes.
async function listTap(out, { businessId, from, phone, tap, name, messageId }, now) {
  const kind = LIST_TAPS[tap];
  const last = out.lastRow ? await out.lastRow(businessId, from).catch(() => null) : null;
  const listMark = kind === 'change' ? CHANGE_LIST_MARK : SITE_LIST_MARK;
  const isList = last?.direction === 'out' && String(last.handled ?? '').startsWith(listMark);
  const requestId = kind === 'change' && isList ? (last.handled.slice(listMark.length) || null) : null;
  const note = isList && tap.endsWith(':send') ? parseVoiceList(last.text) : null;
  const row = { business_id: businessId, session_id: from, direction: 'out', message_type: 'text', client_refs: null };
  if (!note) {
    const text = kind === 'change' ? X2_REQUEST_PROMPT : X2_FIX_ASK;
    const sent = await out.sendText({ to: from, text, businessId });
    await out.saveOut({ ...row, wa_message_id: sent?.messages?.[0]?.id ?? null, text, sent_text: text,
      handled: kind === 'change' ? `${NOTES_MARK}${requestId ?? ''}` : 'x2_site_fix:' }).catch((e) => console.error('[x2-taps] saving the question failed:', e.message));
    await out.skipUnsure(businessId, phone, new Date(now).toISOString()).catch(() => {});
    return tap;
  }
  const r = kind === 'change'
    ? await out.sendChange({ phone, requestId, action: 'notes', text: note, messageId }).catch(() => ({ ok: false }))
    : await out.sendSite({ phone, action: 'notes', text: note, messageId }).catch(() => ({ ok: false }));
  if (!r?.ok) {
    const what = kind === 'change' ? 'הקליט/ה הערות על השינוי שמוכן (אחרי "יש הערות"), והן לא נרשמו בבוסטר' : `${MARKS['x2_site_fix:']}, בהקלטה`;
    await out.notify(`${name ?? 'לקוח/ה'} (…${String(from).slice(-4)}) ${what}:\n${note.slice(0, 1000)}`).catch(() => {});
  }
  const sent = await out.sendText({ to: from, text: SKETCH_FAILED, businessId });
  await out.saveOut({ ...row, wa_message_id: sent?.messages?.[0]?.id ?? null, text: SKETCH_FAILED, sent_text: SKETCH_FAILED, handled: 'client_mode' }).catch(() => {});
  return tap;
}

// A voice note right after the question: transcribed, and the list goes back for approval. No transcript → false.
async function voiceList(out, { businessId, from, message, kind, requestId }) {
  if (!out.transcribe || !out.sendButtons) return false;
  const transcript = String(await out.transcribe(message.audio.id, businessId).catch((e) => {
    console.error('[x2-taps] transcription failed:', e.message);
    return null;
  }) ?? '').trim();
  if (!listItems(transcript).length) return false;
  const text = voiceListText(transcript.slice(0, 2000));
  const row = { business_id: businessId, session_id: from, client_refs: null };
  await out.saveOut({ ...row, direction: 'in', wa_message_id: message.id ?? null, message_type: 'audio', text: transcript, handled: 'client_mode' }).catch(() => {});
  const sent = await out.sendButtons({ to: from, text, buttons: VOICE_LIST_BUTTONS[kind], businessId });
  await out.saveOut({ ...row, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null, message_type: 'text', text, sent_text: text,
    handled: kind === 'change' ? `${CHANGE_LIST_MARK}${requestId ?? ''}` : SITE_LIST_MARK }).catch((e) => console.error('[x2-taps] saving the list failed:', e.message));
  return true;
}

// The text right after "יש הערות" → Booster, as the notes of that change (one fix task there). Taken → the approved
// "העברתי לדיוה"; Booster did not take it (or anything else) → false: the message goes on as any message, as before.
// Called from the client gate on the X2 business. Never throws.
export async function handleChangeNotes({ businessId, from, phone, message, name = null }, now = deps.now?.() ?? Date.now()) {
  try {
    const text = String(message?.text?.body ?? '').trim();
    const voice = message?.type === 'audio' && Boolean(message.audio?.id);
    if (!voice && (message?.type !== 'text' || !text)) return false;
    const out = await io();
    if (!out.lastRow) return false;
    const last = await out.lastRow(businessId, from);
    const mark = Object.keys(MARKS).find((m) => String(last?.handled ?? '') === m);
    if (last?.direction !== 'out' || (!mark && !String(last.handled ?? '').startsWith(NOTES_MARK))) return false;
    if (now - Date.parse(last.created_at) > NOTES_WINDOW_MS) return false;
    if (await out.standdown(from, { businessId }).catch(() => false)) return false;
    if (voice) {
      // Only the two notes questions; the address ("מה הכתובת?") by voice goes on as before.
      if (mark === 'x2_site_fix:' && out.sendSite) return voiceList(out, { businessId, from, message, kind: 'site' });
      if (!mark && out.sendChange) return voiceList(out, { businessId, from, message, kind: 'change', requestId: last.handled.slice(NOTES_MARK.length) || null });
      return false;
    }
    if (mark) {
      // [חדש 15] under "האתר מוכן": the words go to Booster as the notes (one fix task, Diva's line is Booster's).
      // Not taken, and [חדש 17] (Booster does not take the address yet): the words go to Diva. The client: the short thanks.
      const r = mark === 'x2_site_fix:' && out.sendSite
        ? await out.sendSite({ phone, action: 'notes', text, messageId: message.id ?? null }).catch(() => ({ ok: false }))
        : null;
      if (!r?.ok) await out.notify(`${name ?? 'לקוח/ה'} (…${String(from).slice(-4)}) ${MARKS[mark]}:\n${text.slice(0, 1000)}`);
      const row = { business_id: businessId, session_id: from, message_type: 'text', client_refs: null, handled: 'client_mode' };
      await out.saveOut({ ...row, direction: 'in', wa_message_id: message.id ?? null, text }).catch(() => {});
      const sent = await out.sendText({ to: from, text: SKETCH_FAILED, businessId });
      await out.saveOut({ ...row, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null, text: SKETCH_FAILED, sent_text: SKETCH_FAILED }).catch(() => {});
      return true;
    }
    if (!out.sendChange) return false;
    const requestId = last.handled.slice(NOTES_MARK.length) || null;
    const r = await out.sendChange({ phone, requestId, action: 'notes', text, messageId: message.id ?? null });
    if (!r?.ok) return false;
    const row = { business_id: businessId, session_id: from, message_type: 'text', client_refs: null, handled: 'client_mode' };
    await out.saveOut({ ...row, direction: 'in', wa_message_id: message.id ?? null, text }).catch(() => {});
    const sent = await out.sendText({ to: from, text: SKETCH_FAILED, businessId });
    await out.saveOut({ ...row, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null, text: SKETCH_FAILED, sent_text: SKETCH_FAILED }).catch(() => {});
    return true;
  } catch (e) {
    console.error('[x2-taps] change notes failed — on as before:', e.message);
    return false;
  }
}
