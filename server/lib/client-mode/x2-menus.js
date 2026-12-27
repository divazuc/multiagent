// Lizi's menus and fixed answers for express clients (spec 2026-12-01 §10,
// "ליזי (ה1, ה2)"; decisions 01.12 evening). Off unless LIZI_X2_MENUS=on.
//
// Wording: Diva's scripts of 02.12 (x2-scripts.js; menu, unknown, status, missing, human).
//
//   before payment (x2-entry.js): "תפריט" or a message with nothing in it
//     → the main menu (מה מצב האתר · להשלים את השאלון · יש לי שאלה)
//     מה מצב האתר → the stage and what is missing, from Booster's lead
//   after payment (gate.js, a portal contact with an express state):
//     "תפריט" or a menu tap → the main menu (מה מצב האתר · בקשת עדכון ·
//     שליחת חומרים · חיוב וביטול · יש לי שאלה); the fixed answers come from Booster's state
//     for the personal area (x_state), read through the portal's signed
//     GET /bot/x/state. Anything the state does not hold → Diva's "not sure"
//     sentence and a line to her. Cancelling and the 5-updates pack go on to
//     the client agent as the client's own words (their own steps build them).
//
// No row and no button ever offers Diva. A menu reply is fixed wording that
// comes from Booster's data, so it goes out at once, also in the shadow week.
import { signBotRequest, PORTAL_TIMEOUT_MS } from './gate.js';
import { normalizeIlPhone } from '../booster-client.js';
import { once, prefetch, leadKey, xStateKey } from './turn-memo.js';
import {
  menuText, MENU_BUTTON, MENU_PREPAID, MENU_PAID, MENU_MATERIALS, MENU_BILLING, MENU_BUTTONS,
  X2_UNKNOWN_MSG, X2_UNKNOWN_BUTTONS, X2_WRITE_PROMPT, X2_WAIT_OK, X2_ASK, X2_MATERIALS_PROMPT, X2_UPDATE_ASK,
  stageOf, prepaidStatusText, paidStatusText, sketchesLateNotice, nextChargeText, refundText, claimsPaid, X2_MATERIALS_SKETCHING, MATERIALS_TYPE,
} from './x2-texts.js';
import { cancelOn, refundUntil, inRefundWindow, REFUND_TEXT, REFUND_BUTTONS, REFUND_USED_TEXT, paidThrough, paidAtOf, cancelText, CANCEL_BUTTONS } from './x2-cancel.js';

import { SKETCH_FAILED } from './x2-sketch.js';

export const menusOn = (env = process.env) => env.LIZI_X2_MENUS === 'on';

// "החיוב לא עבר" in the client's words (tester 4b #10). Booster does not send the failed
// charge's link and last date yet (task c93f5a17, row 11), so Diva's [failed] script cannot be
// filled: Diva gets a line, the client the approved "העברתי לדיוה" — never silence or a new opening.
const CHARGE_FAILED_RE = /(?:החיוב|התשלום|הכרטיס|האשראי|הוראת הקבע|הוראת קבע)[^.?!\n]{0,25}(?:לא עבר|נכשל|נדחה|לא הצליח|לא נקלט|לא אושר)|(?:חיוב|תשלום) (?:ש)?נכשל/;
export const chargeFailed = (text) => CHARGE_FAILED_RE.test(String(text ?? ''));
export const STATE_CACHE_MS = 10 * 60 * 1000;

// The id of a menu row or button the client tapped (x2m: menus, x2u: under
// the "not sure" sentence, x2h: under the handoff sentence), or null.
export function menuTap(message) {
  const id = message?.interactive?.list_reply?.id ?? message?.interactive?.button_reply?.id ?? message?.button?.payload;
  return /^x2[muh]:[a-z:]+$/.test(String(id ?? '')) ? String(id) : null;
}
const WRITE_TAPS = new Set(['x2u:add', 'x2h:write']);
const DONE_TAPS = new Set(['x2u:wait', 'x2h:no', 'x2m:ok']);
export const isWriteTap = (id) => WRITE_TAPS.has(id);

export const wantsMenu = (text) => /^\s*(התפריט|תפריט|תפריט ראשי|menu)\s*[.!?]*\s*$/i.test(String(text ?? ''));

// A message with nothing to answer: a greeting, a sign, an emoji. A real
// question is not "unclear" — it gets the "not sure" sentence and goes to Diva.
export function isUnclear(text) {
  const t = String(text ?? '').trim();
  if (!t) return true;
  if (!/[\p{L}\p{N}]/u.test(t)) return true; // only signs / emoji
  return /^(היי|הי|שלום|אהלן|הלו|בוקר טוב|ערב טוב|hi|hello|hey)[\s!?.,]*$/i.test(t);
}

// ── test seams ──────────────────────────────────────────────────────────────
let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; stateCache.clear(); }

const stateCache = new Map(); // phone → { at, portal } — the portal's state only
// The portal's state moved for this phone: a message from Booster (a payment, the 5-update pack, a request's stage) or a
// request Lizi opened. The next read goes to the portal (pack.mjs 27.12: "נשארו לכם 0" after the pack was paid and the
// portal already had it, from the copy of the confirm before).
export function forgetState(phone) { const p = normalizeIlPhone(phone); if (p) stateCache.delete(p); }

// ── portal GET /bot/x/state?phone= → { lead_ref, state, updated_at } · 404 ──
// The state Booster pushed for the personal area (PUT /bridge/x/state). null =
// not an express client. Throws on anything else.
export async function fetchXState(phone, { fetchFn = fetch, env = process.env } = {}) {
  const base = (env.PORTAL_URL || 'https://portal.divdev.co').replace(/\/+$/, '');
  if (!env.BOT_SECRET) throw new Error('BOT_SECRET is not configured');
  const q = new URLSearchParams({ phone });
  const res = await fetchFn(`${base}/bot/x/state?${q}`, {
    method: 'GET',
    headers: signBotRequest('', env.BOT_SECRET),
    signal: AbortSignal.timeout(PORTAL_TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`portal /bot/x/state ${res.status}`);
  const data = await res.json();
  const state = data?.state;
  return state && typeof state === 'object' && typeof state.status === 'string' ? state : null;
}

// Booster's lead once per handling of a message (turn-memo.js), shared with the gate's own read.
async function leadOnce(from) {
  const lookupLead = deps.lookupLead ?? (await import('../booster-client.js')).lookupBoosterLeadByPhone;
  return once(leadKey(normalizeIlPhone(from)), () => lookupLead(from));
}

async function boosterState(from) {
  try {
    const lead = await leadOnce(from);
    const { payingLead } = await import('./x2-entry.js');
    if (!payingLead(lead)) return null;
    return { status: lead.status, paid_at: lead.paidAt ?? null, business_name: lead.business ?? null, source: 'booster' };
  } catch (e) {
    console.error('[x2-menus] booster state failed:', e.message);
    return null;
  }
}

async function newerFromBooster(from, state) {
  const b = await boosterState(from);
  const later = b && (stageOf(b.status) ?? 0) > (state.stage ?? stageOf(state.status) ?? 0);
  if (later) return { ...state, status: b.status, stage: stageOf(b.status) };
  // Booster already has the cancel and the portal does not (mismatch 24.12 lag-live-cancelled): the cancel wins, the
  // portal's stage stays — the site is served to its period's end.
  if (b?.status === 'x2_cancelled' && state.status !== 'x2_cancelled') return { ...state, status: b.status };
  return state;
}

// The portal's state is kept 10 minutes (as before); Booster's status is never kept between messages (task 64bdb9c3):
// it is read for every message, once in its handling and in parallel with the portal (turn-memo.js), so after a
// payment or an approval the next message is answered by the new status.
// { fresh }: past the cached copy (the confirm of an update list, x2-collect.js: the month's quota may have changed since).
export async function expressState(from, now = Date.now(), { fresh = false } = {}) {
  const phone = normalizeIlPhone(from);
  if (!phone) return null;
  const withBooster = Boolean(deps.lookupLead || !deps.fetchXState);
  if (withBooster) prefetch(leadKey(phone), async () => (deps.lookupLead ?? (await import('../booster-client.js')).lookupBoosterLeadByPhone)(from));
  const hit = stateCache.get(phone);
  let portal;
  if (hit && !fresh && now - hit.at < STATE_CACHE_MS) portal = hit.portal;
  else {
    try {
      portal = await once(xStateKey(phone), () => (deps.fetchXState ?? fetchXState)(phone));
      stateCache.set(phone, { at: now, portal });
      if (stateCache.size > 5000) stateCache.delete(stateCache.keys().next().value);
    } catch (e) {
      // A fresh read the portal did not answer: the cached copy, as without { fresh }.
      if (!(fresh && hit && now - hit.at < STATE_CACHE_MS)) throw e;
      portal = hit.portal;
    }
  }
  // The portal has no state for this phone while Booster has it as a paying client (a payment marked by hand, 24.12
  // 14:58): the state is Booster's status, marked source 'booster' — every menu works, and a fact only the portal's
  // state holds (the next charge, the refund date) goes to Diva as an unknown.
  if (!portal) return boosterState(from);
  // The portal lags behind Booster (no bridge round yet, mismatch 24.12 lag-sketches-live: stage 4 told, Booster at 6):
  // Booster's later stage wins; the portal's other facts stay.
  return withBooster ? newerFromBooster(from, portal) : portal;
}

// The portal's express state for this phone, started early by the gate (turn-memo.js): the same read expressState
// makes, in parallel with the gate's other reads. Only the portal call itself; nothing is kept beyond the handling.
export function prefetchState(from) {
  const phone = normalizeIlPhone(from);
  if (!phone || !menusOn()) return;
  const hit = stateCache.get(phone);
  if (hit && (deps.now?.() ?? Date.now()) - hit.at < STATE_CACHE_MS) return; // expressState answers from its own cache
  prefetch(xStateKey(phone), () => (deps.fetchXState ?? fetchXState)(phone));
}

// ── before payment (called from x2-entry.js) ────────────────────────────────
// out = { sendText, sendButtons, sendList, notify }. Returns what was done, or
// null when this message is not for the menus.
// ("להשלים את השאלון", "יש לי שאלה" and "כן, אוסיף" / "כן, אכתוב" are the
// entry flow's own steps: a code, the question, the line to Diva.)
export async function handlePrepaidMenu({ businessId, from, text, tap, who, name, link, lookupLead }, out) {
  if (DONE_TAPS.has(tap)) {
    await out.sendText({ to: from, text: X2_WAIT_OK, businessId });
    return 'done';
  }
  if (tap === 'x2m:status') {
    let lead = null;
    try {
      const read = lookupLead ?? (await import('../booster-client.js')).lookupBoosterLeadByPhone;
      lead = await once(leadKey(normalizeIlPhone(from)), () => read(from));
    } catch (e) { console.error('[x2-menus] lead lookup failed:', e.message); }
    if (!lead || !stageOf(lead.status) || stageOf(lead.status) > 2) {
      await out.sendButtons({ to: from, text: X2_UNKNOWN_MSG, buttons: X2_UNKNOWN_BUTTONS, businessId });
      await out.notify('question', `${who} ביקש/ה מליזי את מצב ההזמנה, ובבוסטר אין ליד אקספרס לפני תשלום (${lead?.status ?? 'לא נמצא'}).`);
      return 'unsure';
    }
    const text2 = prepaidStatusText({ status: lead.status, missing: lead.requiredMissing, link });
    const buttons = stageOf(lead.status) === 1 ? [MENU_BUTTONS.complete, MENU_BUTTONS.question] : [MENU_BUTTONS.question, MENU_BUTTONS.menu, MENU_BUTTONS.allGood];
    await out.sendButtons({ to: from, text: text2, buttons, businessId });
    return 'status';
  }
  if (tap === 'x2m:menu' || (!tap && (wantsMenu(text) || isUnclear(text))) || (tap && tap.startsWith('x2m:') && tap !== 'x2m:resume' && tap !== 'x2m:question')) {
    await out.sendList({ to: from, text: menuText(name), button: MENU_BUTTON, rows: MENU_PREPAID, businessId });
    return 'menu';
  }
  return null;
}

// ── after payment (called from gate.js for a portal contact) ────────────────
async function io() {
  if (deps.io) return deps.io;
  const wa = await import('../wa-send.js');
  const { notifyDiva, KIND } = await import('./notify.js');
  return {
    sendText: wa.sendWhatsAppMessage,
    sendButtons: wa.sendWhatsAppButtons,
    sendList: wa.sendWhatsAppList,
    notify: (kind, text) => notifyDiva({ kind: KIND[kind], text }),
    // The answer joins the chat's history, so the agent's next turn sees it.
    async saveOut(row) {
      const { supabase } = await import('../supabase.js');
      const { error } = await supabase.from('client_messages').insert(row);
      if (error) throw error;
    },
    // The chat's last update list (x2-collect.js): "בקשת עדכון" again goes on with an open one.
    async lastList(businessId, sessionId) {
      const { supabase } = await import('../supabase.js');
      const { LIST_TYPE } = await import('./x2-collect.js');
      const { data, error } = await supabase.from('client_messages').select('*')
        .eq('business_id', businessId).eq('session_id', sessionId).eq('direction', 'out').eq('message_type', LIST_TYPE)
        .order('created_at', { ascending: false }).limit(1);
      if (error) throw error;
      return data?.[0] ?? null;
    },
  };
}

// Returns { handled: true } when the menu answered, { passOn: true } when the
// client agent answers (the row's title is the client's words), or null when
// the message is not for the menus (not an express client, or no trigger).
export async function handlePaidMenu({ businessId, from, contact, message, text }, now = deps.now?.() ?? Date.now()) {
  // "השלמתי את התשלום" from a paid client (Diva 22.12): the site's status, as the "מה מצב האתר" answer.
  const tap = menuTap(message) ?? (chargeFailed(text) ? 'x2m:bill:failed' : claimsPaid(text) ? 'x2m:status' : null);
  if (!tap && !wantsMenu(text)) return null;
  const state = await expressState(from, now);
  if (!state) return null;
  const out = await io();
  const who = `${contact?.clients?.[0]?.contact_name ?? contact?.name ?? 'לקוח'} (…${String(from).slice(-4)})`;
  const record = (sent, t, type = 'text', media = null) => out.saveOut({
    business_id: businessId, session_id: from, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null,
    message_type: type, text: t, sent_text: t, client_refs: contact?.clients ?? null, handled: 'client_mode', ...(media ? { media } : {}),
  }).catch((e) => console.error('[x2-menus] saving the answer failed:', e.message));
  const send = async (t, buttons, type, media) => {
    const sent = await (buttons
      ? out.sendButtons({ to: from, text: t, buttons, businessId })
      : out.sendText({ to: from, text: t, businessId }));
    await record(sent, t, type, media);
  };
  const unsure = async (what) => {
    await send(X2_UNKNOWN_MSG, X2_UNKNOWN_BUTTONS);
    await out.notify('question', `${who} ביקש/ה מליזי ${what}, והנתון לא נמצא במצב הלקוח שבוסטר שלח. כדאי לענות לו/ה בעצמך.`);
    return { handled: true, done: 'unsure' };
  };
  const first = String(contact?.clients?.[0]?.contact_name ?? contact?.name ?? '').trim().split(/\s+/)[0] || null;
  const list = async (rows) => {
    const t = menuText(first);
    const sent = await out.sendList({ to: from, text: t, button: MENU_BUTTON, rows, businessId });
    await record(sent, [t, ...rows.map((r) => `• ${r.title}`)].join('\n'));
    return { handled: true, done: 'menu' };
  };

  switch (tap) {
    case 'x2m:status':
      if (!(state.stage ?? stageOf(state.status))) return unsure('את מצב ההזמנה');
      await send(paidStatusText(state, { business: contact?.clients?.[0]?.client_name ?? null, now }), [MENU_BUTTONS.request, MENU_BUTTONS.materials, MENU_BUTTONS.allGood]);
      { const late = sketchesLateNotice({ from, who: contact?.clients?.[0]?.contact_name ?? contact?.name ?? null, state }, now); if (late) await out.notify('question', late); }
      return { handled: true, done: 'status' };
    case 'x2m:materials':
      // The sketches in the works (stage 3, Diva 24.12 15:01): her wording, word for word; what the client sends next is
      // kept in the client's materials in Booster (handler.js, MATERIALS_TYPE) and joins the site after the choice.
      if ((state.stage ?? stageOf(state.status)) === 3) {
        await send(X2_MATERIALS_SKETCHING, null, MATERIALS_TYPE);
        return { handled: true, done: 'materials' };
      }
      return list(MENU_MATERIALS);
    case 'x2m:mat:logo': case 'x2m:mat:photos': case 'x2m:mat:texts': case 'x2m:mat:other':
      await send(X2_MATERIALS_PROMPT[tap.split(':')[2]], null, MATERIALS_TYPE);
      return { handled: true, done: 'materials' };
    case 'x2m:request': {
      // A paying client the portal knows by phone only: the list of updates opens, or an open one goes on (x2-collect.js).
      const collect = await import('./x2-collect.js');
      if (collect.collects(contact) && typeof out.lastList === 'function') {
        const c = await collect.startCollect({ store: out, businessId, from }, now);
        await send(c.text, c.buttons, collect.LIST_TYPE, c.media);
        return { handled: true, done: 'request' };
      }
      await send(X2_UPDATE_ASK); // [חדש 20]
      return { handled: true, done: 'request' };
    }
    case 'x2m:question':
      await send(X2_ASK);
      return { handled: true, done: 'ask' };
    case 'x2m:billing': return list(MENU_BILLING);
    case 'x2u:add': case 'x2h:write':
      await send(X2_WRITE_PROMPT);
      return { handled: true, done: 'write' };
    case 'x2u:wait': case 'x2h:no': case 'x2m:ok':
      await send(X2_WAIT_OK);
      return { handled: true, done: 'done' };
    case 'x2m:bill:next':
      if (!state.next_charge_at || !Number.isFinite(state.next_charge_ils)) return unsure('את מועד החיוב הבא');
      await send(nextChargeText(state), [MENU_BUTTONS.menu, MENU_BUTTONS.allGood]);
      return { handled: true, done: 'next_charge' };
    case 'x2m:bill:refund':
      if (state.refund_used === true) {
        await send(REFUND_USED_TEXT, [MENU_BUTTONS.menu, MENU_BUTTONS.allGood]);
        return { handled: true, done: 'refund_used' };
      }
      if (!state.refund_until || Number.isNaN(Date.parse(state.refund_until))) return unsure('עד מתי אפשר לקבל החזר מלא');
      await send(refundText(state, now), [MENU_BUTTONS.menu, MENU_BUTTONS.allGood]);
      return { handled: true, done: 'refund' };
    // E2d (LIZI_X2_CANCEL=on, x2-cancel.js): inside the 30 days, Diva's refund
    // question with its buttons; its yes is the agent's turn (no model). After
    // them, or unknown, the agent passes it to Diva as before.
    case 'x2m:bill:cancel':
      // Already cancelled (served to its period's end): never the cancel question again — the agent / Diva as before.
      if (state.status === 'x2_cancelled') return { passOn: true };
      if (cancelOn(deps.env ?? process.env) && inRefundWindow(refundUntil(state), now)) {
        await send(REFUND_TEXT, REFUND_BUTTONS);
        return { handled: true, done: 'refund_ask' };
      }
      // Not entitled (Diva 23.12 22:08): her [cancel] question, "כן, לבטל" · "להמשיך עם האתר".
      if (cancelOn(deps.env ?? process.env) && (state.refund_used === true || inRefundWindow(refundUntil(state), now) === false)) {
        const through = paidThrough(paidAtOf(state), now);
        if (through) {
          await send(cancelText(through), CANCEL_BUTTONS);
          return { handled: true, done: 'cancel_ask' };
        }
      }
      return { passOn: true };
    case 'x2m:bill:failed':
      await send(SKETCH_FAILED);
      await out.notify('question', `${who} כתב/ה לליזי שהחיוב החודשי לא עבר: "${String(text ?? '').slice(0, 200)}". הקישור לעדכון אמצעי התשלום עוד לא מגיע מבוסטר, ולכן כדאי לשלוח לו/ה אותו בעצמך.`);
      return { handled: true, done: 'charge_failed' };
    // The add-ons step answers this one.
    case 'x2m:bill:pack': return { passOn: true };
    default: return list(MENU_PAID); // "תפריט", "תפריט ראשי", or a row of the other menu
  }
}
