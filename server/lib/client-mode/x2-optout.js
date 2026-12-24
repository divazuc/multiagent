// "הסר" / "לא מעוניינים" from a paying client (Diva 24.12.2026 09:27–09:28; it overrides the earlier rule):
// a client in the first 30 days or on a renewing subscription is never removed — the site is run with Lizi here.
//
//   "הסר" (or the "לא מעוניינים" button of an old reminder) → X2_OPTOUT_PAID with "כן, לכתוב לדיוה" · "לא, להמשיך"
//   "כן, לכתוב לדיוה" → X2_OPTOUT_WRITE; the client's next message goes to Diva, then back to where the client was
//   "לא, להמשיך"      → back to where the client was
//   "where the client was": the question the client had open before "הסר" (x2-last-question.js), again with its
//   buttons; none → the main menu (site live) or the site's status (x2-menus.js); menus off → X2_WAIT_OK.
//
// Anyone else who is not paying — a lead before payment, a client who cancelled ("ההחזר בוצע", cancelled_at) —
// gets the lead's question of x2-entry.js: the gate sends "הסר" there at once ('lead').
//
// Called by the gate (gate.js) for every express message, before the confirm wait. It reads nothing unless the
// message is "הסר", one of its two buttons, or the message after "כן, לכתוב לדיוה". The question open before and the
// "write to Diva" state live in this process only: after a restart the next message goes on as any other.

import { normalizeIlPhone } from '../booster-client.js';
import { X2_PREPAID_STATUSES, isOptOut, payingLead } from './x2-entry.js';
import { X2_OPTOUT_PAID, X2_OPTOUT_PAID_BUTTONS, X2_OPTOUT_WRITE, X2_WAIT_OK, stageOf } from './x2-texts.js';

export const WRITE_MS = 24 * 3600 * 1000; // "כן, לכתוב לדיוה" waits a day for the message
const asked = new Map();   // business|phone → { prev (the open question before "הסר"), at }
const writing = new Map(); // business|phone → at
const key = (businessId, phone) => `${businessId}|${phone}`;

let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; asked.clear(); writing.clear(); }

async function io() {
  if (deps.io) return deps.io;
  const wa = await import('../wa-send.js');
  const { notifyDiva, KIND } = await import('./notify.js');
  const { standdownActive } = await import('../coexistence.js');
  const { lookupBoosterLeadByPhone } = await import('../booster-client.js');
  return {
    sendText: wa.sendWhatsAppMessage,
    sendButtons: wa.sendWhatsAppButtons,
    resend: async (q) => (await import('./x2-last-question.js')).resendQuestion(q, wa),
    notify: (text) => notifyDiva({ kind: KIND.question, text }),
    standdown: standdownActive,
    lookupLead: lookupBoosterLeadByPhone,
    async session(businessId, phone) {
      const { supabase } = await import('../supabase.js');
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId).eq('phone', phone).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
  };
}

const tapOf = (message) => message?.interactive?.button_reply?.id ?? message?.button?.payload ?? null;
const textOf = (message) => message?.text?.body ?? message?.[message?.type]?.caption ?? '';

// Paying: Booster's lead in a paid status; Booster has no express lead or cannot be read → a portal contact.
// A client who cancelled (cancelled_at) is not paying any more. Nothing readable → not paying (the lead's question
// removes nothing before "כן, להפסיק").
export async function isPaying({ businessId, from, phone, isContact }, out) {
  try {
    if ((await out.session(businessId, phone))?.cancelled_at) return false;
  } catch (e) { console.error('[x2-optout] session read failed:', e.message); }
  try {
    const lead = await out.lookupLead(from);
    const status = lead?.status ?? null;
    // x2_cancelled is served to its period's end, x2_payment_failed / x2_down too: still paying (payingLead).
    if (payingLead(lead)) return true;
    if (X2_PREPAID_STATUSES.has(status) || ['x2_purged', 'x2_refund', 'x2_closed'].includes(status)) return false;
  } catch (e) { console.error('[x2-optout] lead lookup failed:', e.message); }
  try { return Boolean(await isContact?.()); } catch { return false; }
}

async function backToPoint({ businessId, from, prev, now }, out) {
  if (prev) { await out.resend(prev); return; }
  try {
    const menus = deps.menus ?? await import('./x2-menus.js');
    if (menus.menusOn()) {
      const st = await menus.expressState(from, now);
      const id = (st?.stage ?? stageOf(st?.status)) === 6 ? 'x2m:menu' : 'x2m:status';
      const r = await menus.handlePaidMenu({
        businessId, from, contact: null, message: { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: '' } } }, text: null,
      }, now);
      if (r?.handled) return;
    }
  } catch (e) { console.error('[x2-optout] menu failed:', e.message); }
  await out.sendText({ to: from, text: X2_WAIT_OK, businessId });
}

// → true (answered here) · 'lead' ("הסר" of someone not paying: the lead's question, x2-entry.js) · false (on as before).
export async function handlePaidOptOut({ businessId, from, message, name = null, isContact = null }, now = deps.now?.() ?? Date.now()) {
  const phone = normalizeIlPhone(from);
  if (!phone) return false;
  const k = key(businessId, phone);
  const tap = tapOf(message);
  const waitingAt = writing.get(k);
  const waiting = waitingAt && now - waitingAt < WRITE_MS;
  if (!waiting) writing.delete(k);
  // The lead's question (x2-entry.js) is answered there, also from a portal contact who is not paying any more.
  // "לא, להמשיך" from a paying client (an old lead message, buttons 24.12: it got the questionnaire or a code) → back
  // to where the client is: the main menu or the site's status, never the lead's stage.
  if (tap === 'x2:optno') {
    const out = await io();
    if (await isPaying({ businessId, from, phone, isContact }, out)) {
      if (await out.standdown(from, { businessId }).catch(() => false)) return false;
      await backToPoint({ businessId, from, prev: null, now }, out);
      return true;
    }
    return 'lead';
  }
  if (tap === 'x2:optyes') return 'lead';
  const optOut = isOptOut(message);
  if (!optOut && !waiting && tap !== 'x2o:diva' && tap !== 'x2o:back') return false;

  const out = await io();
  if (await out.standdown(from, { businessId }).catch(() => false)) return false; // Diva is in this chat
  const who = `${name ?? 'לקוח/ה'} (${phone})`;
  const lq = deps.lastQuestion ?? await import('./x2-last-question.js');

  if (optOut) {
    if (!(await isPaying({ businessId, from, phone, isContact }, out))) return 'lead';
    writing.delete(k);
    // The question open before "הסר" is where "לא, להמשיך" returns — not the opt-out question itself.
    const before = asked.get(k)?.prev ?? null;
    const open = lq.openQuestionOf(businessId, from, now);
    const prev = open && ![...open.ids].some((id) => String(id).startsWith('x2o:')) ? open : before;
    asked.set(k, { prev, at: now });
    await out.sendButtons({ to: from, text: X2_OPTOUT_PAID, buttons: X2_OPTOUT_PAID_BUTTONS, businessId });
    return true;
  }
  const prev = () => {
    const a = asked.get(k);
    asked.delete(k);
    return a && now - a.at < lq.KEEP_MS ? a.prev : null;
  };
  if (tap === 'x2o:diva') {
    writing.set(k, now);
    await out.sendText({ to: from, text: X2_OPTOUT_WRITE, businessId });
    return true;
  }
  if (tap === 'x2o:back') {
    writing.delete(k);
    await backToPoint({ businessId, from, prev: prev(), now }, out);
    return true;
  }
  // The message after "כן, לכתוב לדיוה". Another button: on as before (the write is dropped).
  writing.delete(k);
  if (tap) return false;
  const what = textOf(message).trim() || `(${message?.type ?? 'הודעה'})`;
  await out.notify(`✋ ליזי · ${who} ביקש/ה להסיר מההודעות, וליזי הסבירה שבמנוי פעיל אין הסרה. הלקוח/ה כתב/ה לך למה: "${what.slice(0, 500)}"`);
  await backToPoint({ businessId, from, prev: prev(), now }, out);
  return true;
}
