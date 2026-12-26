// Client gate on the one bot number (spec 2026-11-05 "client mode on the bot
// number", §6.1, stage 2).
//
// Sits in /wa-inbound after the business-contact gate (lib/relay/intercept.js),
// for text AND media (before the payment-proof handler). It decides whether a
// sender is an existing CLIENT (a contact in Booster, looked up through the
// portal's signed POST /bot/lookup) or anyone else, who keeps today's leads
// pipeline untouched:
//
//   client_mode_enabled off for the receiving business → leads (the default)
//   not a portal contact, or blocked                     → leads
//   contact WITH an active express lead (meeting..materials) → leads (spec assumption 3)
//   portal (or booster) error                           → leads + a log line (assumption 2)
//   contact → client mode: stored in client_messages, never in the leads tables
//   not a contact, LIZI_X2=on for this business (LIZI_X2_BUSINESS_ID) → x2-entry.js
//   (every such sender, old leads included — the old funnel is cancelled, 03.12.2026)
//
// FAILS SOFT toward the leads pipeline, the opposite of the contact gate: a
// lead that gets no answer is a lead lost, a client who once gets a leads
// answer is a smaller harm (spec assumption 2). Same lazy-import discipline as
// lib/relay — supabase.js is never imported at module top level.
//
// Returns TRUE when the message was claimed by client mode (the caller must
// not run the leads pipeline / payment-proof / fallback for it).

import crypto from 'node:crypto';
import { normalizeIlPhone } from '../booster-client.js';
import { cachedBusinessRead, _clearBusinessCacheForTest } from '../business-identity.js';
import { inHandling, once, prefetch, leadKey, current, latencyLine } from './turn-memo.js';

// Booster lead statuses in which the express funnel is still running — the
// leads pipeline knows how to handle these stages and client mode does not.
export const ACTIVE_EXPRESS_STATUSES = new Set([
  'awaiting_meeting', 'awaiting_payment', 'payment_proof_sent',
  'awaiting_materials', 'materials_declared',
]);

export const LOOKUP_CACHE_MS = 10 * 60 * 1000;
// "Not a contact" is kept only a minute (full-server check #6): an express lead who
// just paid becomes a portal contact, and must not wait 10 minutes to be seen as one.
export const NOT_CONTACT_CACHE_MS = 60 * 1000;
export const PORTAL_TIMEOUT_MS = 3000;

// ── test seams ──────────────────────────────────────────────────────────────
let db = null;
export function _setDbForTest(fake) { db = fake; }
let portalLookupFn = null;
export function _setPortalLookupForTest(fn) { portalLookupFn = fn; }
let boosterLookupFn = null;
export function _setBoosterLookupForTest(fn) { boosterLookupFn = fn; }
let standdownFn = null;
export function _setStanddownForTest(fn) { standdownFn = fn; }
let handlerFn = null;
export function _setHandlerForTest(fn) { handlerFn = fn; }
let tapFn = null;
export function _setTapForTest(fn) { tapFn = fn; }
let menuFn = null;
export function _setMenuForTest(fn) { menuFn = fn; }
let glitchFn = null;
export function _setGlitchForTest(fn) { glitchFn = fn; }
let sketchTapFn = null;
export function _setSketchTapForTest(fn) { sketchTapFn = fn; }
let choiceFn = null;
export function _setChoiceForTest(fn) { choiceFn = fn; }
let x2HandlerFn = null;
export function _setX2HandlerForTest(fn) { x2HandlerFn = fn; }
let resendFn = null;
export function _setResendForTest(fn) { resendFn = fn; }
let confirmFn = null;
export function _setConfirmWaitForTest(fn) { confirmFn = fn; }
let notesFn = null;
export function _setChangeNotesForTest(fn) { notesFn = fn; }
let x2TapFn = null;
export function _setX2TapForTest(fn) { x2TapFn = fn; }
let paidOptOutFn = null;
export function _setPaidOptOutForTest(fn) { paidOptOutFn = fn; }

const lookupCache = new Map(); // normalized phone → { at, contact }
export function _clearCacheForTest() { lookupCache.clear(); lastTaps.clear(); _clearBusinessCacheForTest(); }

export const TAP_REPEAT_MS = 10 * 1000;
const lastTaps = new Map(); // phone → { key, at }
export function repeatTap(phone, message, now = Date.now()) {
  const id = message?.interactive?.button_reply?.id ?? message?.interactive?.list_reply?.id ?? message?.button?.payload ?? null;
  // The choices under Booster's request update have their own approved second-tap answer ("כבר קיבלתי את הבחירה") —
  // those are never swallowed. The change's buttons (x2c:) have none: a second "כן, לפרסם" was "העברתי לדיוה" again.
  if (!id || /^x2r:/.test(String(id))) return false;
  const key = `${id}|${message?.context?.id ?? ''}`;
  const last = lastTaps.get(phone);
  lastTaps.set(phone, { key, at: now });
  if (lastTaps.size > 5000) lastTaps.delete(lastTaps.keys().next().value);
  return Boolean(last && last.key === key && now - last.at < TAP_REPEAT_MS);
}

export function _realDbWith(supabase) {
  return {
    // Kept a minute (business-identity.js): they change only when Diva changes them.
    getBusinessByPhoneNumberId(phoneNumberId) {
      // The same read and key as the contact gate's (relay/intercept.js): one read for both.
      return cachedBusinessRead(supabase, `biz-by-pnid:${phoneNumberId}`, async () => {
        const { data, error } = await supabase.from('businesses')
          .select('id, name').eq('wa_phone_number_id', phoneNumberId).maybeSingle();
        if (error) throw error;
        return data ?? null;
      });
    },
    isClientModeEnabled(businessId) {
      return cachedBusinessRead(supabase, `client-mode:${businessId}`, async () => {
        const { data, error } = await supabase.from('business_profiles')
          .select('client_mode_enabled').eq('business_id', businessId).maybeSingle();
        if (error) throw error;
        return data?.client_mode_enabled === true;
      });
    },
    async saveClientMessage(row) {
      const { error } = await supabase.from('client_messages').insert(row);
      if (error) throw error;
    },
  };
}

async function getDb() {
  if (db) return db;
  const { supabase } = await import('../supabase.js');
  return _realDbWith(supabase);
}

// ── portal /bot/lookup ──────────────────────────────────────────────────────
// Signed like the portal's bridge: HMAC-SHA256 over `timestamp.nonce.body`
// with BOT_SECRET (separate from the Booster bridge secret), hex.
export function signBotRequest(body, secret, now = Date.now(), nonce = crypto.randomUUID()) {
  const timestamp = String(Math.floor(now / 1000));
  // `body` may be bytes (a multipart upload): signed as bytes, like the portal checks it.
  const signature = crypto.createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.`).update(body).digest('hex');
  return {
    'x-bridge-timestamp': timestamp,
    'x-bridge-nonce': nonce,
    'x-bridge-signature': signature,
  };
}

// null = not a contact (unknown or blocked). Throws on anything else, so the
// caller can tell "not a client" from "we do not know".
export async function portalLookup(phone, { fetchFn = fetch, env = process.env } = {}) {
  const base = (env.PORTAL_URL || 'https://portal.divdev.co').replace(/\/+$/, '');
  const secret = env.BOT_SECRET;
  if (!secret) throw new Error('BOT_SECRET is not configured');
  const body = JSON.stringify({ phone });
  const res = await fetchFn(`${base}/bot/lookup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...signBotRequest(body, secret) },
    body,
    signal: AbortSignal.timeout(PORTAL_TIMEOUT_MS),
  });
  // The portal answers an unknown (or blocked) phone with 403 not_allowed.
  if (res.status === 404 || res.status === 403) return null;
  if (!res.ok) throw new Error(`portal /bot/lookup ${res.status}`);
  const data = await res.json();
  const clients = Array.isArray(data?.clients) ? data.clients
    : data?.client ? [data.client] : [];
  if (data?.found === false || data?.blocked === true || !clients.length) return null;
  return { name: data.name ?? data.contact_name ?? null, clients };
}

async function cachedLookup(phone, now) {
  const hit = lookupCache.get(phone);
  if (hit && now - hit.at < (hit.contact ? LOOKUP_CACHE_MS : NOT_CONTACT_CACHE_MS)) return hit.contact;
  const contact = await (portalLookupFn ?? portalLookup)(phone);
  // Only clean answers are cached — an error must be retried on the next message.
  lookupCache.set(phone, { at: now, contact });
  if (lookupCache.size > 5000) lookupCache.delete(lookupCache.keys().next().value);
  return contact;
}

// What a stored client message keeps of the raw Meta message.
function messageRow({ businessId, from, message, contact, handled }) {
  const type = message?.type ?? 'text';
  const media = message?.[type]?.id
    ? {
      type, id: message[type].id, mime: message[type].mime_type ?? null, caption: message[type].caption ?? null,
      ...(message[type].filename ? { filename: message[type].filename } : {}),
      ...(message[type].voice ? { voice: true } : {}),
    }
    : null;
  return {
    business_id: businessId,
    session_id: from,
    direction: 'in',
    wa_message_id: message?.id ?? null,
    message_type: type,
    text: message?.text?.body ?? message?.[type]?.caption
      ?? message?.interactive?.button_reply?.title ?? message?.interactive?.list_reply?.title
      ?? message?.button?.text ?? null,
    media: media ? [media] : null,
    client_refs: contact.clients,
    handled,
  };
}

// Express leads (x2-entry.js, LIZI_X2=on): a sender who is not a portal
// contact. A failure before the claim → leads; after it the message is ours.
// asClient: a portal contact (or one we could not check) sent here as a fallback — Diva answering the chat herself
// (the stand-down) keeps Lizi quiet, as in the client path. A plain lead goes on as before (opt-outs included).
async function routeX2({ businessId, from, message, profileName, asClient = false }) {
  if (asClient && await divaInChat(from, businessId)) return true;
  let mod, claim;
  try {
    mod = await import('./x2-entry.js');
    claim = await mod.claimsX2({ businessId, from, message }, { lookupLead: boosterLookupFn ?? undefined });
  } catch (e) {
    console.error('[client-gate] express check failed — leads pipeline:', e.message);
    return false;
  }
  if (!claim) return false;
  try {
    await (x2HandlerFn ?? mod.handleX2Message)({ businessId, from, message, profileName, claim });
  } catch (e) {
    console.error('[client-gate] express handler failed:', e.message);
  }
  return true;
}

// Booster's lead (by-ref) once per handling of a message (turn-memo.js): every step below shares the one answer.
async function boosterLead(from) {
  const lookupLead = boosterLookupFn ?? (await import('../booster-client.js')).lookupBoosterLeadByPhone;
  return once(leadKey(normalizeIlPhone(from)), () => lookupLead(from));
}

// The portal is down: is this a paying express client? Booster's status after the payment, or Booster down too.
async function paidOrUnknown(from) {
  try {
    const lead = await boosterLead(from);
    const { X2_PREPAID_STATUSES } = await import('./x2-entry.js');
    return Boolean(lead?.status) && /^x2_/.test(lead.status) && lead.status !== 'x2_purged' && !X2_PREPAID_STATUSES.has(lead.status);
  } catch {
    return true;
  }
}

// Booster has this phone as an express lead that has not paid yet. Unreadable → false (as before).
async function prepaidLead(from) {
  try {
    const lead = await boosterLead(from);
    return !!lead && (await import('./x2-entry.js')).X2_PREPAID_STATUSES.has(lead.status);
  } catch { return false; }
}

// A paying express client by Booster (x2-entry.js payingLead). Booster cannot be read → the portal's express state
// (pushed by Booster) at a paid stage, as x2-entry.js's paid guard. Booster answered (a lead that is not paying, or
// none) → its answer. → { status, business, name } | null.
async function expressPayingLead(from, now) {
  const entry = await import('./x2-entry.js');
  try {
    const lead = await boosterLead(from);
    return lead && entry.payingLead(lead) ? lead : null;
  } catch { /* Booster unreadable: the portal's state below */ }
  try {
    const { expressState } = await import('./x2-menus.js');
    const { stageOf } = await import('./x2-texts.js');
    const st = await expressState(from, now);
    if (st && st.source !== 'booster' && !entry.REJOIN_STATUSES.has(st.status) && (st.stage ?? stageOf(st.status)) >= 3) {
      return { status: st.status, business: st.business_name ?? null, name: null };
    }
  } catch (e) {
    console.error('[client-gate] express state failed:', e.message);
  }
  return null;
}

// Read fresh for every message (never kept between messages), once in its handling.
async function divaInChat(from, businessId) {
  try {
    const isStoodDown = standdownFn ?? (await import('../coexistence.js')).standdownActive;
    return await once(`standdown:${businessId}:${from}`, () => isStoodDown(from, { businessId }));
  } catch { return false; } // standdownActive fails soft itself
}

// One handling per message (turn-memo.js): Booster's lead and the portal are read once and shared by every step; one
// latency line when the gate answered the message itself (a message left to the client agent gets its line there).
export async function routeClientMessage(args, now = Date.now()) {
  const receivedAt = args.receivedAt ?? Date.now();
  const ts = Number(args.message?.timestamp);
  const timing = { type: args.message?.type ?? null, receivedAt, metaMs: Number.isFinite(ts) && ts > 0 ? receivedAt - ts * 1000 : null };
  return inHandling(async () => {
    const claimed = await routeInHandling(args, now);
    const h = current();
    if (claimed && !h.scheduled && h.sendMs > 0) {
      const totalMs = Date.now() - receivedAt;
      console.log(latencyLine({ path: 'gate', type: timing.type, metaMs: timing.metaMs, gateMs: totalMs - h.sendMs, sendMs: h.sendMs, totalMs }));
    }
    return claimed;
  }, timing);
}

async function routeInHandling({ phoneNumberId, from, message, profileName = null }, now) {
  if (!phoneNumberId || !from) return false;
  const phone = normalizeIlPhone(from);
  if (!phone) return false; // portal directory holds Israeli numbers only

  let store, biz, clientModeOn = false, modeP = null;
  try {
    store = await getDb();
    biz = await store.getBusinessByPhoneNumberId(phoneNumberId);
    if (!biz) return false;
    // Missing column (SQL not applied yet) throws → leads, as before. Read in parallel with the reads below.
    modeP = Promise.resolve().then(() => store.isClientModeEnabled(biz.id));
    modeP.catch(() => {});
  } catch (e) {
    console.error('[client-gate] business / switch lookup failed — leads pipeline:', e.message);
    if (!biz) return false;
  }
  // Express leads: only on the one business the switch names (other tenants'
  // new numbers stay with their own leads bots, whatever LIZI_X2 says).
  const x2 = process.env.LIZI_X2 === 'on' && Boolean(process.env.LIZI_X2_BUSINESS_ID)
    && biz.id === process.env.LIZI_X2_BUSINESS_ID;
  // A reaction (a heart on one of Lizi's messages) is never answered (tester 4b #31).
  if (x2 && message?.type === 'reaction') return true;
  // A double tap (buttons 24.12: two same answers): the same button, under the same message, again within a few
  // seconds is the same tap — answered once.
  if (x2 && repeatTap(phone, message, now)) return true;
  // The reads almost every step below needs, at once and in parallel (each step then gets the same answer): the
  // portal's contact, its express state, Booster's lead and whether Diva is in the chat. A tap may be answered before
  // the portal is needed (an express button with a fixed answer, x2-taps.js below): no portal read is started for it.
  const portalContact = () => once(`portal-contact:${phone}`, () => cachedLookup(phone, now));
  if (x2) {
    let fixedTap = false;
    try { fixedTap = Boolean((await import('./x2-taps.js')).x2Tap(message)); } catch { /* as a plain message */ }
    if (!fixedTap) {
      prefetch(`portal-contact:${phone}`, () => cachedLookup(phone, now));
      (await import('./x2-menus.js')).prefetchState(from);
    }
    prefetch(leadKey(phone), async () => (boosterLookupFn ?? (await import('../booster-client.js')).lookupBoosterLeadByPhone)(from));
    divaInChat(from, biz.id);
  }
  try {
    if (modeP) clientModeOn = await modeP;
  } catch (e) {
    console.error('[client-gate] business / switch lookup failed — leads pipeline:', e.message);
  }
  if (!clientModeOn && !x2) return false;

  // "הסר" by the stage (Diva 24.12): a paying client is never removed — Lizi explains and offers to write to Diva
  // (x2-optout.js, also its two buttons and the message after "כן, לכתוב לדיוה"); anyone else gets the lead's question
  // (x2-entry.js) at once, Diva in the chat or not, portal up or down.
  if (x2) {
    try {
      const r = await (paidOptOutFn ?? (await import('./x2-optout.js')).handlePaidOptOut)({
        businessId: biz.id, from, message, name: profileName, isContact: portalContact,
      }, now);
      if (r === 'lead') return routeX2({ businessId: biz.id, from, message, profileName });
      if (r) return true;
    } catch (e) {
      console.error('[client-gate] opt-out check failed — on as before:', e.message);
    }
  }

  // After payment, before the sketches (16.12): a lead Booster holds for the
  // confirm — the confirm, or what the client adds, goes to Booster
  // (x2-confirm.js). Not waiting, or any failure → on as before.
  if (x2) {
    try {
      const handle = confirmFn ?? (await import('./x2-confirm.js')).handleConfirmWait;
      if (await handle({ businessId: biz.id, from, phone, message, name: profileName })) return true;
    } catch (e) {
      console.error('[client-gate] confirm wait check failed — on as before:', e.message);
    }
    // The express buttons with a fixed answer (x2-taps.js): under "התשלום התקבל", "השינוי מוכן" and
    // "השינוי עלה לאתר" — for a lead and for a client, client mode on or off.
    try {
      const taps = await import('./x2-taps.js');
      const tap = taps.x2Tap(message);
      if (tap) {
        // A lead before the payment tapping a client's button ("כן, לפרסם", x2-85): not an answer of a client — on to
        // Lizi of the express, which reminds where the lead stopped, with that stage's buttons.
        if (await prepaidLead(from)) { /* falls through to routeX2 */ } else if (await (x2TapFn ?? taps.handleX2Tap)({
          businessId: biz.id, from, phone, tap, name: profileName, contextId: message?.context?.id ?? null, messageId: message?.id ?? null,
        })) {
          // The tap answered its question (path 24.12: "כן, להעלות", then "היי" got "להעלות אותו לאוויר?" again).
          try { (await import('./x2-last-question.js')).oldTap(biz.id, from, message, now); } catch { /* as before */ }
          return true;
        }
      } else if (await (notesFn ?? taps.handleChangeNotes)({ businessId: biz.id, from, phone, message, name: profileName })) {
        return true; // the text after "יש הערות": Booster took it as the change's notes
      }
    } catch (e) {
      console.error('[client-gate] express tap failed — on as before:', e.message);
    }
  }

  let contact;
  try {
    contact = await portalContact();
  } catch (e) {
    // Express (23.12, tester 4b #1): the old leads bot never answers an express sender — Lizi of the express does.
    console.error(`[client-gate] portal lookup failed — ${x2 ? 'express' : 'leads pipeline'}:`, e.message);
    if (!x2) return false;
    // [חדש 27]: a paying express client (Booster says so, or Booster cannot be read either) gets "יש אצלי תקלה קטנה",
    // and the message is tried again after 1, 5 and 15 minutes (x2-glitch.js). A lead before payment: Lizi of the
    // express, as before (its flow needs no portal).
    // "הסר" never waits: the opt-out needs no portal and must not be lost with a wait.
    const optOut = (await import('./x2-entry.js')).isOptOut(message);
    if (!optOut && await paidOrUnknown(from)) {
      try {
        await (glitchFn ?? (await import('./x2-glitch.js')).holdGlitch)({ phoneNumberId, from, message, profileName, businessId: biz.id, reason: e.message }, now);
        return true;
      } catch (e2) {
        console.error('[client-gate] glitch hold failed — express:', e2.message);
      }
    }
    return routeX2({ businessId: biz.id, from, message, profileName, asClient: !optOut }); // "הסר" is kept, Diva in the chat or not
  }
  if (!contact) {
    if (!x2) return false;
    // A client who paid by Booster (a payment Diva marked by hand, 24.12 14:58) while the portal does not know the
    // phone: the whole path of a paying client — the menus, every button, the materials, a question to Diva — not
    // only the site's status. The contact carries no portal client; the steps that need one fall to Diva.
    // Also with client mode off (Diva 25.12: live has client_mode_enabled = false): a paying express client is served
    // whatever that switch says — it is for Diva's other contacts only.
    const paid = await expressPayingLead(from, now);
    if (!paid) return routeX2({ businessId: biz.id, from, message, profileName });
    contact = { name: profileName ?? paid.name ?? null, clients: [], booster: { status: paid.status, business: paid.business ?? null } };
  }
  // A paying express client on the express business (Booster says so, or the portal's express state when Booster has
  // no answer) gets the whole path of a paying client with client mode off too, and is never in the shadow week
  // (handler.js reads contact.express). Any other contact of Diva's: exactly as before.
  const express = x2 && (Boolean(contact.booster) || Boolean(await expressPayingLead(from, now)));
  if (express) contact = { ...contact, express: true };
  const served = clientModeOn || express;
  // A client, but client mode is off: leads, as before — on the express business, Lizi of the express.
  if (!served && x2 && (message?.type === 'interactive' || message?.type === 'button')) {
    // …and a tap under "הסקיצות מוכנות" still reaches Booster (x2-sketch.js), as with client mode on.
    if (await divaInChat(from, biz.id)) return true; // Diva is answering this chat herself
    try {
      const sketch = await import('./x2-sketch.js');
      const tap = sketch.sketchTap(message);
      if (tap) {
        await (sketchTapFn ?? sketch.handleSketchTap)({ businessId: biz.id, from, contact, tap, messageId: message.id ?? `${from}:${now}` });
        return true;
      }
    } catch (e) {
      console.error('[client-gate] sketch tap failed (client mode off):', e.message);
    }
  }
  if (!served) return x2 ? routeX2({ businessId: biz.id, from, message, profileName, asClient: true }) : false;

  try {
    const lead = await boosterLead(from);
    if (lead && ACTIVE_EXPRESS_STATUSES.has(lead.status)) return false;
    // A portal contact whose subscription ended in a refund or a closed cancel (Diva 24.12 16:18): Lizi of the express
    // offers the new start ("להתחיל מחדש" · "לדבר עם דיוה"), never the client agent of a paying client.
    if (x2 && lead && (await import('./x2-entry.js')).REJOIN_STATUSES.has(lead.status)) {
      return routeX2({ businessId: biz.id, from, message, profileName, asClient: true });
    }
  } catch (e) {
    console.error(`[client-gate] booster lead lookup failed — ${x2 ? 'express' : 'leads pipeline'}:`, e.message);
    // A tap under "הסקיצות מוכנות" comes only from a paying client (x2-64): the sketch answer, which tells the client
    // "העברתי לדיוה" and Diva what was chosen when Booster cannot take it — never the lead's reminder.
    if (x2) {
      try {
        const sketch = await import('./x2-sketch.js');
        const tap = sketch.sketchTap(message);
        if (tap) {
          if (await divaInChat(from, biz.id)) return true; // Diva is answering this chat herself
          await (sketchTapFn ?? sketch.handleSketchTap)({ businessId: biz.id, from, contact, tap, messageId: message.id ?? `${from}:${now}` });
          return true;
        }
      } catch (e2) {
        console.error('[client-gate] sketch tap failed (Booster unreadable):', e2.message);
      }
    }
    return x2 ? routeX2({ businessId: biz.id, from, message, profileName, asClient: true }) : false;
  }

  // From here the sender is a client: the message never reaches the leads
  // tables, whatever happens next.
  const stoodDown = await divaInChat(from, biz.id);

  try {
    await store.saveClientMessage(messageRow({
      businessId: biz.id, from, message, contact, handled: stoodDown ? 'standdown' : 'client_mode',
    }));
  } catch (e) {
    console.error('[client-gate] saving client message failed:', e.message);
  }

  if (stoodDown) {
    // After a paying express client asked for Diva: the first message then reaches her ([חדש 6]), Lizi stays quiet.
    if (express) await (await import('./handler.js')).afterHandoff({ businessId: biz.id, from, message }, {}, now).catch(() => {});
    return true; // Diva is answering this chat herself — silence
  }
  // An old button (Diva 23.12 22:07–22:10, tester 4b #16): the open question again; none open → live: the
  // main menu, not live yet: the current stage. Nothing known (after a restart): as before.
  if (x2 && (message?.type === 'interactive' || message?.type === 'button')) {
    try {
      const lq = await import('./x2-last-question.js');
      // The lead's "יש לי שאלה" from a paying client (buttons 24.12: it got the site's status): the client's own
      // "יש לי שאלה" — Lizi asks what the question is, and the next message is the question (to Diva when she must).
      const idNow = message?.interactive?.button_reply?.id ?? message?.button?.payload ?? '';
      if (idNow === 'x2:question') {
        const menus = await import('./x2-menus.js');
        if (menus.menusOn()) {
          const r = await (menuFn ?? menus.handlePaidMenu)({
            businessId: biz.id, from, contact, message: { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'x2m:question', title: '' } } }, text: null,
          }, now);
          if (r?.handled) return true;
        }
      }
      let old = lq.oldTap(biz.id, from, message, now);
      // A lead's button from a client (tester 24.12, x2-86: "יאללה, מתחילים" after the payment) answers nothing
      // here: a client's open question again, otherwise the stage — never the lead's question, never the agent.
      const tapId = message?.interactive?.button_reply?.id ?? message?.interactive?.list_reply?.id ?? message?.button?.payload ?? '';
      if (lq.LEAD_ID.test(String(tapId)) && (!old || lq.isLeadQuestion(old.question))) {
        const open = lq.openQuestionOf(biz.id, from, now);
        old = open ? { act: 'resend', question: open } : { act: 'stage' };
      }
      if (old?.act === 'resend') {
        const sent = await (resendFn ?? (async (q) => lq.resendQuestion(q, await import('../wa-send.js'))))(old.question);
        const t = old.question.args?.text ?? null;
        if (t) {
          await store.saveClientMessage({
            business_id: biz.id, session_id: from, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null,
            message_type: 'text', text: t, sent_text: t, client_refs: contact?.clients ?? null, handled: 'client_mode',
          }).catch((e) => console.error('[client-gate] saving the repeated question failed:', e.message));
        }
        return true;
      }
      if (old?.act === 'stage') {
        const menus = await import('./x2-menus.js');
        if (menus.menusOn()) {
          const { stageOf } = await import('./x2-texts.js');
          const st = await menus.expressState(from, now);
          const live = (st?.stage ?? stageOf(st?.status)) === 6;
          const id = live ? 'x2m:menu' : 'x2m:status';
          const r = await (menuFn ?? menus.handlePaidMenu)({
            businessId: biz.id, from, contact, message: { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: '' } } }, text: null,
          }, now);
          if (r?.handled) return true;
        }
      }
    } catch (e) {
      console.error('[client-gate] old button check failed — on as before:', e.message);
    }
  }
  // A tap on the three choices under Booster's "received, short" request update:
  // the choice goes to Booster (x2-request-choice.js); null → the agent, as before.
  if (message?.context?.id && (message?.type === 'interactive' || message?.type === 'button')) {
    try {
      const r = await (choiceFn ?? (await import('./x2-request-choice.js')).handleRequestChoice)({
        businessId: biz.id, from, contact, message,
      });
      if (r?.handled) return true;
    } catch (e) {
      console.error('[client-gate] request choice failed — the agent answers:', e.message);
    }
  }
  // E2 (LIZI_X2_MENUS=on): an express client's menu tap or "תפריט" gets the
  // menu or its fixed answer. Cancel / 5 updates go on to the agent, which
  // reads the row's title ("לבטל את המנוי") as the client's words.
  try {
    const menus = await import('./x2-menus.js');
    if (menus.menusOn()) {
      const r = await (menuFn ?? menus.handlePaidMenu)({
        businessId: biz.id, from, contact, message, text: message?.text?.body ?? null,
      }, now);
      if (r?.handled) return true;
    }
  } catch (e) {
    console.error('[client-gate] express menu failed — the agent answers:', e.message);
  }
  // "מאושר, נצא לדרך" again after the confirm wait (tester 4b #7): "the sketches already started", not the agent.
  if (x2) {
    try {
      const taps = await import('./x2-taps.js');
      const tap = taps.x2Tap(message, { client: true });
      if (tap && await (x2TapFn ?? taps.handleX2Tap)({ businessId: biz.id, from, phone, tap, name: profileName })) return true;
    } catch (e) {
      console.error('[client-gate] express client tap failed — on as before:', e.message);
    }
  }
  // Stage 6: a tap on the closing question ("כן, מאושר" / "עוד לא, צריך תיקונים")
  // gets a fixed answer, not an agent turn.
  if (message?.type === 'interactive' || message?.type === 'button') {
    // Express 2.0: a tap under "הסקיצות מוכנות" or the changes question (x2-sketch.js) goes to Booster.
    try {
      const sketch = await import('./x2-sketch.js');
      const tap = sketch.sketchTap(message);
      if (tap) {
        await (sketchTapFn ?? sketch.handleSketchTap)({ businessId: biz.id, from, contact, tap, messageId: message.id ?? `${from}:${now}` });
        return true;
      }
    } catch (e) {
      console.error('[client-gate] sketch tap failed:', e.message);
      return true;
    }
    try {
      const updates = await import('./updates.js');
      const tap = updates.closeTap(message);
      if (tap) {
        await (tapFn ?? updates.handleCloseTap)({ businessId: biz.id, from, contact, tap });
        return true;
      }
    } catch (e) {
      console.error('[client-gate] closing tap failed:', e.message);
      return true;
    }
  }
  try {
    await (handlerFn ?? handleClientMessage)({ businessId: biz.id, from, message, contact });
  } catch (e) {
    console.error('[client-gate] client handler failed:', e.message);
  }
  return true;
}

// Stage 3: the client agent answers after a short quiet window by the message (handler.js: 2 s for a message with a
// fixed answer, 6 s for anything else).
export async function handleClientMessage(args) {
  const { scheduleClientReply, quietKind } = await import('./handler.js');
  const h = current();
  if (h) h.scheduled = true;
  const quiet = await quietKind(args);
  scheduleClientReply({ ...args, quiet, timing: h?.timing ? { ...h.timing, gateMs: Date.now() - h.timing.receivedAt } : null });
}
