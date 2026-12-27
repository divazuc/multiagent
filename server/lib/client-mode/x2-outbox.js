// Booster's messages to express leads, sent by Lizi (spec 2026-12-01 §9, §11,
// "לוח התזכורות"; step E1b). Booster decides WHAT goes out and WHEN (its daily
// board, D2: once a day, priority, Shabbat and holidays, stop on payment or
// removal) and pushes each message to POST /booster-webhook as
//
//   { event: 'x2_message', event_id, payload: { key, params }, lead: { phone, name, status, last_inbound_at? } }
//
// Lizi only picks the channel and sends:
//   the lead wrote in the last 24 hours → the free text (x2-texts.js) with reply buttons
//   otherwise                           → the approved Meta template of the key
//   template not approved yet           → a ready message to Diva (Booster / Telegram), 'held'
// and answers Booster with what happened, for its message log:
//   200 { ok, status: 'sent', channel: 'text'|'template', wa_message_id }
//   200 { ok, status: 'held', channel: 'diva', reason, text }
//   200 { ok, status: 'skipped', reason }          — nothing went out, and a retry would not change it
//                                                    (reason 'opted_out': the lead answered "כן, להפסיק" to Lizi — a reminder
//                                                    or a purge warning never goes out after it; Booster may set contact_opt_out_at.
//                                                    'opt_out_asked': "הסר" asked, not answered — paused, not to be marked.
//                                                    'cancelled': the client cancelled — kept on the list, no reminders)
//   409 { ok: false, status: 'off' }               — Lizi does not send these yet: Booster keeps its ready message
//   502 { ok: false, status: 'failed', reason }    — try again
//
// Never two reminders a day to the same lead, and no reminder on a day that
// already had a message (x2_outbox_log, one row per event). A message that
// answers the lead's own step (materials done, paid, sketches…) always goes.
//
// Off unless LIZI_X2_REMINDERS=on and LIZI_X2_BUSINESS_ID is set. Templates go
// out only when their Meta name is listed in LIZI_X2_TEMPLATES (or 'all').

import { normalizeIlPhone } from '../booster-client.js';
import { waPhone, inWindow } from './updates.js';
import { X2_PREPAID_STATUSES, placeOf } from './x2-entry.js';
import { X2_FREE_TEXT, X2_BUTTONS as B, unitsText, shortButtons, firstChanges, ilDate, sketchLink, extraSketch, SKETCH_NO_NOTES,
  X2_SITE_BUTTONS, X2_CHARGE_BUTTONS, MENU_BUTTONS, paidStage, whereStopped } from './x2-texts.js';
import { X2_V2_OF } from './x2-templates.js';

export const REMINDER_KEYS = new Set(['x2_materials_daily', 'x2_pay_reminder', 'x2_purge_d7', 'x2_purge_d5', 'x2_purge_d1']);

const OPT_OUT_BUTTONS = [B.question, B.optOut];
const missingShort = (m) => (m?.length ? (m.length === 1 ? 'פרט אחד' : `${m.length} פרטים`) : 'רק התשלום');
const missingInForm = (m) => (m?.length ? `${missingShort(m)} בשאלון` : 'רק התשלום');
const nm = (p) => p.name || 'לכם';
const firstName = (p) => String(p.name ?? '').trim().split(/\s+/)[0] || 'לכם';
const bz = (p) => p.business || 'העסק שלכם';
const qr = (...bs) => bs.map((b) => ({ sub_type: 'quick_reply', value: b.id }));
const urlBtn = (suffix) => ({ sub_type: 'url', value: suffix });

// key → { need: params that must be there, buttons: reply buttons inside the
// window, template: (p) => { name, params, buttons } — names and order as in
// lizi-wa-bot/אפיונים/2026-12-01-תבניות-אקספרס-לאישור.md }
export const X2_MESSAGES = {
  x2_materials_daily: {
    need: ['missing', 'link'],
    buttons: [B.start, B.question, B.optOut],
    template: (p) => ({
      name: p.variant === 2 ? 'x2_materials_reminder_2' : 'x2_materials_reminder',
      params: [nm(p), bz(p), missingShort(p.missing)],
      buttons: qr(B.start, B.question, B.optOut),
    }),
  },
  x2_pay_reminder: {
    need: ['pay_url', 'pay_token'],
    buttons: OPT_OUT_BUTTONS,
    template: (p) => ({ name: 'x2_pay_reminder', params: [nm(p), bz(p)], buttons: [urlBtn(p.pay_token), ...qr(B.question, B.optOut)] }),
  },
  x2_purge_d7: {
    need: ['date', 'link'],
    buttons: [B.resume, B.question, B.optOut],
    template: (p) => ({
      name: 'x2_purge_d7', params: [nm(p), bz(p), p.date, missingInForm(p.missing), p.link],
      buttons: qr(B.resume, B.question, B.optOut),
    }),
  },
  x2_purge_d5: {
    need: ['date', 'link'],
    buttons: [B.resume, B.question, B.optOut],
    template: (p) => ({
      name: 'x2_purge_d5', params: [nm(p), String(p.days_left ?? 5), p.date, bz(p), missingInForm(p.missing), p.link],
      buttons: qr(B.resume, B.question, B.optOut),
    }),
  },
  x2_purge_d1: {
    need: ['link'],
    // p.extended (Booster's flag, or Lizi's extended_at on the X2 session): the lead already used
    // the one 3-day extension → the warning without its button, also inside the 24-hour window.
    buttons: [B.today, B.later, B.extend],
    buttonsExtended: [B.today, B.later],
    template: (p) => (p.extended
      ? { name: 'x2_purge_d1_final', params: [nm(p), bz(p), p.link], buttons: qr(B.today, B.later) }
      : { name: 'x2_purge_d1', params: [nm(p), bz(p), p.link], buttons: qr(B.today, B.later, B.extend) }),
  },
  x2_materials_done: {
    need: ['package_name', 'price', 'pay_url', 'pay_token'],
    buttons: [B.sendPayLink, B.fixAnswer, B.question],
    template: (p) => ({
      name: 'x2_materials_done', params: [nm(p), bz(p), String(p.price)],
      buttons: qr(B.sendPayLink, B.question),
    }),
  },
  // p.confirm === true (Booster, 16.12): the summary of what was collected and the
  // confirm button; the sketch task waits in Booster for the confirm (x2-confirm.js).
  // Without it (older leads): today's message.
  x2_paid: {
    need: ['due'],
    needConfirm: ['summary'],
    buttons: [B.addMaterials, B.noThanks],
    buttonsConfirm: [B.confirmStart, B.addMore],
    template: (p) => (p.confirm === true
      ? { name: 'x2_paid_confirm', params: [nm(p), bz(p), p.summary], buttons: qr(B.confirmStart, B.addMore) }
      : { name: 'x2_paid', params: [nm(p), bz(p), p.due], buttons: qr(B.addMaterials, B.noThanks) }),
  },
  x2_sketches_ready: {
    need: ['url'],
    buttons: [B.sketch1, B.sketch2, B.sketchExtra],
    // The v2 template (Diva's wording of 22.12, both links, the three buttons) once Meta approved it; until then the
    // approved x2_sketches_ready with the chooser link and its old buttons ("רוצים תיקונים" asks for a choice first).
    template: (p, env = process.env) => (templateApproved('x2_sketches_ready_v2', env)
      ? { name: 'x2_sketches_ready_v2', params: [bz(p), sketchLink(p.url, 1), sketchLink(p.url, 2)], buttons: qr(B.sketch1, B.sketch2, B.sketchExtra) }
      : { name: 'x2_sketches_ready', params: [nm(p), bz(p), p.url], buttons: qr(B.sketch1Old, B.sketch2Old, B.sketchNotes) }),
  },
  // The paid third sketch (spec 2026-12-23): three links, three buttons. Its template is written (x2-templates.js) and
  // not submitted: until it is approved and listed in LIZI_X2_TEMPLATES, outside the window it waits for Diva.
  x2_sketch3_ready: {
    need: ['url'],
    buttons: [B.sketch1, B.sketch2, B.sketch3],
    template: (p) => ({ name: 'x2_sketch3_ready', params: [bz(p), sketchLink(p.url, 1), sketchLink(p.url, 2), sketchLink(p.url, 3)], buttons: qr(B.sketch1, B.sketch2, B.sketch3) }),
  },
  x2_change_ready: {
    need: ['title', 'url'],
    buttons: [B.publish, B.changeNotes],
    template: (p) => ({ name: 'x2_change_ready', params: [nm(p), p.title, p.url], buttons: qr(B.publish, B.changeNotes) }),
  },
  x2_change_live: {
    need: ['title', 'url'],
    buttons: [B.liveOk, B.liveNote],
    template: (p) => ({ name: 'x2_change_live', params: [nm(p), p.title, p.url], buttons: qr(B.liveOk, B.liveNote) }),
  },
  // A change request after Booster's sorting (x2-request-updates.ts). Not a reminder: an answer to the client's own
  // request, so it goes also after "הסר" and on a day that had a message.
  x2_request_received: {
    need: ['state', 'units', 'left'],
    valid: (p) => REQUEST_STATES.has(p.state),
    buttons: [B.menu, B.allGood],
    buttonsOf: (p) => (p.state === 'short' ? shortButtons(Number(p.left)) : [B.menu, B.allGood]),
    template: (p) => {
      const left = Math.max(0, Number(p.left) || 0);
      if (p.state === 'short' && left === 1) {
        return { name: 'x2_request_short_1', params: [nm(p), bz(p), unitsText(p.units)], buttons: qr(B.shortPartOne, B.shortPack, B.shortWait) };
      }
      if (p.state === 'short' && left > 1) {
        return { name: 'x2_request_short', params: [nm(p), bz(p), unitsText(p.units), String(left), firstChanges(left)], buttons: qr(B.shortPart, B.shortPack, B.shortWait) };
      }
      if (p.state === 'short') return { name: 'x2_request_none', params: [nm(p), bz(p)], buttons: qr(B.shortPackYes, B.shortWait) };
      if (p.state === 'review') return { name: 'x2_request_review', params: [nm(p), bz(p)], buttons: qr(B.menu, B.allGood) };
      return { name: 'x2_request_queued', params: [nm(p), bz(p), unitsText(p.units), String(left)], buttons: qr(B.menu, B.allGood) };
    },
  },
  x2_request_started: {
    need: [],
    buttons: [B.menu, B.allGood],
    template: (p) => ({ name: 'x2_request_started', params: [nm(p), bz(p)], buttons: qr(B.menu, B.allGood) }),
  },
  // An add-on the client said "כן, להוסיף" to (Booster 208b5dc7; event x2:<lead>:<key>:<addon_order_id>): the one-time
  // Morning link (price before VAT; `yearly` the domain, `pack` the 5-update pack), then "paid" (the pack with `until`,
  // its last day, ISO). Answers to the client's own choice, not reminders. No buttons: the text ends with the voice line.
  // Outside the 24h window one template per shape (x2-templates.js).
  x2_addon_pay: {
    need: ['addon', 'price', 'link'],
    valid: (p) => Number.isInteger(Number(p.price)) && Number(p.price) >= 0,
    buttons: [],
    // A third sketch (addon_key extra_sketch, spec 2026-12-23): the client can still pick sketch 1 or 2 (x2-sketch.js).
    // Outside the window the approved x2_addon_pay template, without buttons.
    buttonsOf: (p) => (extraSketch(p) && !p.pack ? [B.sketch1, B.sketch2] : [B.payLater]),
    template: (p) => ({
      name: p.pack ? 'x2_addon_pay_pack' : p.yearly ? 'x2_addon_pay_yearly' : 'x2_addon_pay',
      params: [firstName(p), String(p.addon).trim(), String(p.link).trim(), String(Number(p.price))],
      buttons: [],
    }),
  },
  x2_addon_paid: {
    need: ['addon'],
    valid: (p) => !p.pack || Boolean(ilDate(p.until)),
    buttons: [],
    // A third sketch: [חדש 35] with "להתחיל בלי הערות" — its title is the direction (handler.js → x2-sketch.js).
    buttonsOf: (p) => (extraSketch(p) && !p.pack ? [SKETCH_NO_NOTES] : []),
    // A third sketch: the direction question (x2-sketch.js). No approved template asks it, so outside the
    // window it waits for Diva, and the client's answer still goes to Booster as the direction.
    asksDirection: (p) => extraSketch(p) && !p.pack,
    template: (p) => (p.pack
      ? { name: 'x2_addon_paid_pack', params: [ilDate(p.until)], buttons: [] }
      : { name: 'x2_addon_paid', params: [String(p.addon).trim()], buttons: [] }),
  },
};
// Booster 2931ce9b (lib/express/x2-lizi-events.ts): Diva's answer, the site and the money. Params are only
// { name, business } (+ url): never a client's words, never a price. The wordings document of 23.12 (approved).
// Answers to a step of the client's own, not reminders: they go also after "הסר" and on a day that had a message.
Object.assign(X2_MESSAGES, {
  // [חדש 18] Diva's "האתר מוכן — לשלוח ללקוח": "כן, להעלות" · "יש לי תיקונים" (x2-taps.js answers both).
  x2_site_ready: {
    need: ['url'],
    buttons: X2_SITE_BUTTONS,
    template: (p) => ({ name: 'x2_site_ready', params: [bz(p), p.url], buttons: qr(...X2_SITE_BUTTONS) }),
  },
  // [חדש 19] the lead reached x2_live, with the site's address: "בקשת עדכון" ([חדש 20], the paid menu answers it).
  x2_site_live: {
    need: ['url'],
    buttons: [B.updateRequest],
    template: (p) => ({ name: 'x2_site_live', params: [bz(p), p.url], buttons: qr(B.updateRequest) }),
  },
  // [חדש 23] Diva marked "ההחזר בוצע": the last message, no buttons. An open question of the chat (the cancel's) is
  // closed with it, so a later message starts again from where the client is (x2-last-question.js).
  x2_refund_done: {
    need: [],
    buttons: [],
    template: () => ({ name: 'x2_refund_done', params: [], buttons: [] }),
    after: ({ businessId, to }) => forgetQuestion(businessId, to),
    // The client cancelled: kept on the list, but no more of Lizi's reminders about the site (Diva 24.12). Marked as
    // soon as the event is taken, whatever happens to the message itself (held for Diva, failed, sent).
    accepted: async ({ businessId, phone, now }) => {
      await (deps.markCancelled ?? (await import('./x2-followups.js')).markCancelled)({ businessId, phone, at: new Date(now).toISOString() });
    },
  },
  // Stage 18: Diva's "החיוב נכשל — לעדכן את הלקוח". "לעדכן עכשיו" goes to Diva (x2-taps.js); outside the window the
  // template has that one button ("יש לי שאלה" there would be a lead's button).
  x2_charge_failed: {
    need: [],
    buttons: X2_CHARGE_BUTTONS,
    template: (p) => ({ name: 'x2_charge_failed', params: [bz(p)], buttons: qr(B.chargeUpdate) }),
  },
  // [חדש 42] Diva tapped "עניתי" on a question Lizi passed on (x2-entry.js): back to the stage, with its buttons. A
  // client who chose "כן, להמשיך בתהליך" gets nothing (Booster logs 'skipped'). No template: the stage's buttons
  // change, and outside the window the message waits for Diva.
  x2_diva_answered: {
    need: [],
    buttons: [],
    stage: true,
    template: null,
    after: ({ db, businessId, phone }) => db.clearQuestion?.(businessId, phone),
  },
});

// The _v2 of a template (x2-templates.js, the rule of 23.12) once it is listed in LIZI_X2_TEMPLATES: the same params,
// the buttons without "הכל בסדר". Not listed: the old name, which deliverX2Message sends only if it is listed, and
// otherwise the message waits for Diva, as before.
export function latestTemplate(tpl, env = process.env) {
  if (!tpl || !X2_V2_OF.has(tpl.name) || !templateApproved(`${tpl.name}_v2`, env)) return tpl;
  return { ...tpl, name: `${tpl.name}_v2`, buttons: tpl.buttons.filter((b) => b.value !== B.allGood.id) };
}
for (const def of Object.values(X2_MESSAGES)) {
  if (!def.template) continue;
  const base = def.template;
  def.template = (p, env = process.env) => latestTemplate(base(p, env), env);
}

// [חדש 42]: the stage line and its buttons, by where the lead is now (Booster), as "תזכורת איפה עצרנו" ([חדש 39]).
async function stageOfLead({ out, to, session, params }) {
  let lead = null;
  try { lead = await out.lookupLead?.(to); } catch (e) { console.error('[x2-outbox] lead lookup failed — the stage by the session:', e.message); }
  const business = lead?.business ?? params.business ?? null;
  const place = placeOf(lead);
  if (place === 'paid') {
    const s = paidStage({ status: lead.status, business });
    return s ?? { text: null, buttons: [MENU_BUTTONS.menu] };
  }
  const where = place === 'pay' ? 'pay' : (session?.last_code_at || lead?.status === 'x2_filling') ? 'form' : 'start';
  return whereStopped({ place: where, business, missing: lead?.requiredMissing ?? null });
}
// x2_request_received of a request Lizi opened from the chat (x2-told.js, task 5d0b7e14): → { waMessageId, after } when
// the event says what her answer said (no second message), else null — also when nothing ties the event to her list for
// sure (no portal_request_id, no list row with it, the rows could not be read): the message goes out as today.
// `after` passes a choice the client tapped on her three choices before the event to Booster, with this request's id.
// A held choice that cannot be tied (no id on the event) or whose request Booster sorted otherwise: one line to Diva.
async function toldInChat({ db, businessId, phone, to, eventId, params, out, now }) {
  if (!db.told) return null;
  const told = await import('./x2-told.js');
  const rc = await import('./x2-request-choice.js');
  const who = `${params.name ?? 'לקוח'} (…${String(to).slice(-4)})`;
  const unsure = async (rows) => {
    for (const r of rows) {
      const choice = await told.claimHeld(db.told, r.id, now).catch(() => null);
      if (!choice) continue;
      await out.notify(`${who} בחר/ה "${rc.CHOICE_HE[choice]}" על בקשת עדכון לפני שבוסטר מיין אותה, וליזי לא בטוחה שזו אותה בקשה, אז הבחירה לא הועברה לבוסטר. ההודעה של בוסטר על הבקשה יצאה ללקוח: כדאי לבדוק את הבקשה בבוסטר.`)
        .catch((e) => console.error('[x2-outbox] notify failed:', e.message));
    }
  };
  let row = null;
  try {
    if (!params.portal_request_id) {
      await unsure(await told.heldOpen(db.told, { businessId, to }, now));
      return null;
    }
    row = await told.toldRow(db.told, { businessId, to, portalRequestId: params.portal_request_id });
  } catch (e) {
    console.error('[x2-outbox] reading what Lizi told failed — sent as today:', e.message);
    return null;
  }
  // No id of Lizi's message: her answer never reached the client, so Booster's goes out.
  if (!row?.wa_message_id) return null;
  if (!told.sameNews(told.listOfRow(row), params)) {
    await unsure([row]).catch(() => {});
    return null;
  }
  return {
    waMessageId: row.wa_message_id ?? null,
    after: async () => {
      let choice = null;
      try { choice = await told.claimHeld(db.told, row.id, now); } catch (e) { console.error('[x2-outbox] held choice claim failed:', e.message); }
      if (!choice) return;
      const res = await (out.sendChoice ?? (await import('../booster-client.js')).sendX2RequestChoice)({ phone, requestId: rc.requestOfEvent(eventId), choice })
        .catch((e) => ({ ok: false, error: e.message }));
      if (res?.ok || res?.error === 'already_chosen') return;
      await out.notify(rc.choiceFailedLine(who, choice, res?.error)).catch((e) => console.error('[x2-outbox] notify failed:', e.message));
    },
  };
}

const forgetQuestion = async (businessId, to) => (await import('./x2-last-question.js')).forgetQuestion?.(businessId, to);

const REQUEST_STATES = new Set(['queued', 'short', 'review']);

const present = (v) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== '');
export function missingParams(key, params) {
  // 'missing' may be empty on a purge warning ("רק התשלום"); it must be a list when given.
  const def = X2_MESSAGES[key];
  // With confirm the message names no day (Diva 16.12): the summary instead of 'due'.
  const need = params.confirm === true && def?.needConfirm ? def.needConfirm : def?.need ?? [];
  return need.filter((k) => {
    if (k === 'missing') return !(Array.isArray(params.missing) && params.missing.length);
    return !present(params[k]);
  });
}

export const isOn = (env = process.env) => env.LIZI_X2_REMINDERS === 'on' && Boolean(env.LIZI_X2_BUSINESS_ID);
export function templateApproved(name, env = process.env) {
  const list = String(env.LIZI_X2_TEMPLATES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes('all') || list.includes(name);
}
export const jerusalemDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
const latest = (...isos) => isos.filter((s) => Number.isFinite(Date.parse(s ?? ''))).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;

// ── test seams ──────────────────────────────────────────────────────────────
let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

export function _realDbWith(supabase, told = null) {
  return {
    // Lizi's own update-list rows (x2-told.js): what she already told the client about a request she opened.
    told,
    async getEvent(eventId) {
      const { data, error } = await supabase.from('x2_outbox_log').select('*').eq('event_id', eventId).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    // Rows of this lead on this day that count as "a message went out (or was handed to Diva)".
    async countToday(businessId, phone, day) {
      const { count, error } = await supabase.from('x2_outbox_log').select('event_id', { count: 'exact', head: true })
        .eq('business_id', businessId).eq('phone', phone).eq('day', day).in('status', ['sending', 'sent', 'held']);
      if (error) throw error;
      return count ?? 0;
    },
    // false = this event already has a row.
    async claim(row) {
      const { error } = await supabase.from('x2_outbox_log').insert(row);
      if (error?.code === '23505') return false;
      if (error) throw error;
      return true;
    },
    async mark(eventId, patch) {
      const { error } = await supabase.from('x2_outbox_log').update({ ...patch, updated_at: new Date().toISOString() }).eq('event_id', eventId);
      if (error) throw error;
    },
    // Why no reminder goes to this phone, or false: 'opted_out' — the lead answered "כן, להפסיק" to Lizi
    // (x2-entry.js); 'opt_out_asked' — the lead wrote "הסר" and has not answered the question yet (Diva 24.12: the
    // reminders stop at once, "לא, להמשיך" brings them back — Booster must not mark the lead for it); 'cancelled' — a
    // client who cancelled ("ההחזר בוצע"). '*' so a table without the columns (the file not run yet) reads as false.
    async optedOut(businessId, phone) {
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId).eq('phone', phone).maybeSingle();
      if (error) throw error;
      return data?.opted_out_at ? 'opted_out' : data?.optout_ask_at ? 'opt_out_asked' : data?.cancelled_at ? 'cancelled' : false;
    },
    // The lead tapped "להאריך ב-3 ימים" before (x2-entry.js). '*' as above.
    async extended(businessId, phone) {
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId).eq('phone', phone).maybeSingle();
      if (error) throw error;
      return Boolean(data?.extended_at);
    },
    // WhatsApp said a sent message failed (statuses webhook): mark its row failed, once. → the row, or null when no
    // sent row has this id (not an express message, or already marked).
    async failSent(waMessageId, reason) {
      const { data, error } = await supabase.from('x2_outbox_log')
        .update({ status: 'failed', reason, updated_at: new Date().toISOString() })
        .eq('wa_message_id', waMessageId).eq('status', 'sent').select('event_id, phone, key');
      if (error) throw error;
      return data?.[0] ?? null;
    },
    // [חדש 40]–[חדש 43] on the session (2026-12-24-x2-flow-state.sql). '*' as above.
    async session(businessId, phone) {
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId).eq('phone', phone).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    // After "עניתי": no question waits for Diva any more (no [חדש 43], no quiet wait).
    async clearQuestion(businessId, phone) {
      const { error } = await supabase.from('x2_sessions').update({ diva_question_at: null, diva_wait_at: null, diva_go_at: null })
        .eq('business_id', businessId).eq('phone', phone);
      if (error) throw error;
    },
    async lastInbound(businessId, phone) {
      const [s, c] = await Promise.all([
        supabase.from('x2_sessions').select('last_inbound_at').eq('business_id', businessId).eq('phone', phone).maybeSingle(),
        supabase.from('client_messages').select('created_at').eq('business_id', businessId).eq('session_id', waPhone(phone))
          .eq('direction', 'in').order('created_at', { ascending: false }).limit(1),
      ]);
      if (s.error) throw s.error;
      return latest(s.data?.last_inbound_at, c.error ? null : c.data?.[0]?.created_at);
    },
  };
}

async function getDb() {
  if (deps.db) return deps.db;
  const { supabase } = await import('../supabase.js');
  return _realDbWith(supabase, (await import('./x2-told.js')).toldStore(supabase));
}

async function io() {
  if (deps.io) return deps.io;
  const wa = await import('../wa-send.js');
  const { notifyDiva, KIND } = await import('./notify.js');
  const { standdownActive } = await import('../coexistence.js');
  return {
    sendText: wa.sendWhatsAppMessage,
    sendButtons: wa.sendWhatsAppButtons,
    sendTemplate: wa.sendWhatsAppTemplate,
    notify: (text) => notifyDiva({ kind: KIND.question, text }),
    standdown: standdownActive,
    lookupLead: (await import('../booster-client.js')).lookupBoosterLeadByPhone,
    sendChoice: (await import('../booster-client.js')).sendX2RequestChoice,
  };
}

// Diva's line when a message to an express lead did not reach them (spec row 9): the send failed, or WhatsApp
// reported it failed after it was sent. Booster still logs it from the answer (502) or not at all (statuses).
const KEY_HE = {
  x2_materials_daily: 'תזכורת להשלים את השאלון', x2_pay_reminder: 'תזכורת תשלום', x2_purge_d7: 'התראת מחיקה',
  x2_purge_d5: 'התראת מחיקה', x2_purge_d1: 'התראת מחיקה אחרונה', x2_materials_done: 'השאלון הושלם',
  x2_paid: 'התשלום התקבל', x2_sketches_ready: 'הסקיצות מוכנות', x2_sketch3_ready: 'הסקיצה הנוספת מוכנה',
  x2_change_ready: 'השינוי מוכן', x2_change_live: 'השינוי באוויר', x2_request_received: 'הבקשה התקבלה',
  x2_request_started: 'העבודה על הבקשה התחילה', x2_addon_pay: 'קישור לתשלום על תוספת', x2_addon_paid: 'התשלום על התוספת התקבל',
  x2_site_ready: 'האתר מוכן', x2_site_live: 'האתר באוויר', x2_refund_done: 'ההחזר בוצע',
  x2_charge_failed: 'החיוב נכשל', x2_diva_answered: 'דיוה ענתה',
};
export function failedLine({ name = null, phone, key, text = null }) {
  const who = name ? `${name} (${phone})` : phone;
  const what = KEY_HE[key] ? ` ("${KEY_HE[key]}")` : '';
  return `📭 ליזי · ההודעה${what} ל${who} לא נמסרה בוואטסאפ. כדאי לשלוח לו בעצמך${text ? `:\n\n${text}` : '.'}`;
}

// The statuses webhook (wa-webhook.js): status 'failed' on a message Lizi sent from this log → the row failed and
// one line to Diva. Meta's retries and later statuses of the same id find no 'sent' row, so the line goes once.
export async function noteDeliveryFailed({ waMessageId, code = null }) {
  const env = deps.env ?? process.env;
  if (!waMessageId || !isOn(env)) return { noted: false };
  const db = await getDb();
  const row = await db.failSent(waMessageId, code ? `wa_failed:${code}` : 'wa_failed');
  if (!row) return { noted: false };
  const out = await io();
  await out.notify(failedLine({ phone: row.phone, key: row.key }))
    .catch((e) => console.error('[x2-outbox] notify failed:', e.message));
  return { noted: true, eventId: row.event_id };
}

const done = (body, http = 200) => ({ http, body: { ok: http === 200, ...body } });
const RESULT_OF_ROW = {
  sent: (r) => done({ status: 'sent', channel: r.channel, wa_message_id: r.wa_message_id, deduped: true }),
  held: (r) => done({ status: 'held', channel: 'diva', reason: r.reason, deduped: true }),
  skipped: (r) => done({ status: 'skipped', reason: r.reason, deduped: true }),
};

// → { http, body } for the webhook.
export async function deliverX2Message({ eventId, payload, lead }, now = deps.now?.() ?? Date.now()) {
  const env = deps.env ?? process.env;
  if (!isOn(env)) return done({ status: 'off' }, 409);
  const key = payload?.key ?? payload?.template_key;
  const def = X2_MESSAGES[key];
  const params = { name: lead?.name ?? null, ...(payload?.params ?? {}) };
  if (key === 'x2_materials_daily') params.variant = Number(params.variant) === 2 ? 2 : 1;
  // One line for a template param: no line breaks, up to 500 characters.
  if (params.summary != null) params.summary = String(params.summary).replace(/\s*[\r\n]+\s*/g, ' · ').replace(/\s{2,}/g, ' ').trim().slice(0, 500);
  const confirm = key === 'x2_paid' && params.confirm === true;
  if (!def) return done({ status: 'skipped', reason: 'unknown_key' });
  const phone = normalizeIlPhone(lead?.phone ?? payload?.phone);
  const to = phone ? waPhone(phone) : null;
  if (!to) return done({ status: 'skipped', reason: 'bad_phone' });
  // Booster's event means the state moved: Lizi's next answer reads the portal again, not the 10-minute copy.
  try { (deps.forgetState ?? (await import('./x2-menus.js')).forgetState)(phone); } catch { /* the copy expires by itself */ }
  const lacking = missingParams(key, params);
  if (lacking.length) return done({ status: 'skipped', reason: 'missing_params', missing: lacking });
  if (def.valid && !def.valid(params)) return done({ status: 'skipped', reason: 'bad_params' });
  const reminder = REMINDER_KEYS.has(key);
  if (reminder && lead?.status && !X2_PREPAID_STATUSES.has(lead.status)) return done({ status: 'skipped', reason: 'not_prepaid' });

  const businessId = env.LIZI_X2_BUSINESS_ID;
  const day = jerusalemDay(now);
  const iso = new Date(now).toISOString();
  const out = await io();
  let db;
  let attempts = 1;
  try {
    db = await getDb();
    const prior = await db.getEvent(eventId);
    if (prior) {
      if (RESULT_OF_ROW[prior.status]) return RESULT_OF_ROW[prior.status](prior);
      // 'sending' left by a crash or a timeout may have gone out: never risk a second message.
      if (prior.status !== 'failed') return done({ status: 'skipped', reason: 'maybe_sent' });
      attempts = (prior.attempts ?? 1) + 1;
    }
    const base = { event_id: eventId, business_id: businessId, phone, day, key, kind: reminder ? 'reminder' : 'response', created_at: iso, updated_at: iso };
    const quiet = reminder ? await db.optedOut(businessId, phone) : false;
    if (quiet) {
      // Spec §9 rule 8: no reminder or warning after "הסר" (asked or answered) or a cancel; Booster learns why.
      const reason = typeof quiet === 'string' ? quiet : 'opted_out';
      if (!prior) await db.claim({ ...base, status: 'skipped', reason });
      else await db.mark(eventId, { status: 'skipped', reason });
      return done({ status: 'skipped', reason });
    }
    if (reminder && (await db.countToday(businessId, phone, day)) > 0) {
      if (!prior) await db.claim({ ...base, status: 'skipped', reason: 'already_today' });
      else await db.mark(eventId, { status: 'skipped', reason: 'already_today' });
      return done({ status: 'skipped', reason: 'already_today' });
    }
    if (reminder && await out.standdown(to, { businessId })) {
      // Diva is in this chat: no reminder today; tomorrow's board decides again.
      return done({ status: 'skipped', reason: 'diva_in_chat' });
    }
    if (prior) await db.mark(eventId, { status: 'sending', attempts });
    else if (!(await db.claim({ ...base, status: 'sending', attempts }))) return done({ status: 'skipped', reason: 'maybe_sent' });
  } catch (e) {
    // Without the log there is no guard against a second message today: try later.
    console.error('[x2-outbox] log unavailable:', e.message);
    return done({ status: 'failed', reason: 'log_unavailable' }, 502);
  }

  const mark = (patch) => db.mark(eventId, patch).catch((e) => console.error('[x2-outbox] log write failed:', e.message));
  try { await def.accepted?.({ businessId, phone, now }); } catch (e) { console.error('[x2-outbox] accepted failed:', e.message); }
  const after = async () => {
    try { await def.after?.({ db, businessId, phone, to }); } catch (e) { console.error('[x2-outbox] after failed:', e.message); }
  };
  if (key === 'x2_request_received') {
    const told = await toldInChat({ db, businessId, phone, to, eventId, params, out, now });
    if (told) {
      // Lizi said it in the chat when she opened the request: the row is final (Booster takes 'sent' and goes on to the
      // next stages), with the id of Lizi's own message, so a tap on its three choices finds this request.
      await mark({ status: 'sent', channel: 'text', reason: 'told_in_chat', wa_message_id: told.waMessageId, sent_at: new Date(now).toISOString() });
      await told.after();
      return done({ status: 'sent', channel: 'text', reason: 'told_in_chat', wa_message_id: told.waMessageId });
    }
  }
  let stageButtons = null;
  if (def.stage) {
    let session = null;
    try { session = await db.session?.(businessId, phone); } catch (e) { console.error('[x2-outbox] session read failed:', e.message); }
    if (session?.diva_go_at) {
      // [חדש 42]: the client chose to go on meanwhile — Diva's answer is enough.
      await mark({ status: 'skipped', reason: 'continued' });
      await after();
      return done({ status: 'skipped', reason: 'continued' });
    }
    const s = await stageOfLead({ out, to, session, params });
    params.stage_text = s.text;
    stageButtons = s.buttons;
  }
  let lastIn = lead?.last_inbound_at ?? null;
  try { lastIn = latest(lastIn, await db.lastInbound(businessId, phone)); } catch (e) {
    console.error('[x2-outbox] last inbound read failed — Booster\'s time only:', e.message);
  }
  if (def.buttonsExtended && !params.extended) {
    try { params.extended = Boolean(await db.extended?.(businessId, phone)); } catch (e) {
      console.error('[x2-outbox] extended read failed — Booster flag only:', e.message);
    }
  }
  const text = (payload?.text && String(payload.text).trim()) || X2_FREE_TEXT[key](params);
  const buttons = stageButtons ?? (confirm ? def.buttonsConfirm
    : def.buttonsOf ? def.buttonsOf(params)
    : params.extended && def.buttonsExtended ? def.buttonsExtended : def.buttons);
  // From here the lead's text, voice note or confirm goes to Booster (x2-confirm.js).
  const markWaiting = async () => {
    if (!confirm) return;
    try { await (deps.markConfirmWait ?? (await import('./x2-confirm.js')).markConfirmWait)({ businessId, phone, at: new Date(now).toISOString() }); } catch (e) {
      console.error('[x2-outbox] confirm wait not saved:', e.message);
    }
  };

  // "הסקיצות מוכנות" went out (or to Diva to send): two days without a choice → one reminder (x2-followups.js).
  const markSketches = async () => {
    if (key !== 'x2_sketches_ready') return;
    try { await (deps.markSketchesReady ?? (await import('./x2-followups.js')).markSketchesReady)({ businessId, phone, at: new Date(now).toISOString(), url: params.url }); } catch (e) {
      console.error('[x2-outbox] sketches-ready time not saved:', e.message);
    }
  };

  // A third sketch paid: from here the client's next text or voice note is the direction (x2-sketch.js).
  const markDirection = async (waMessageId = null) => {
    if (!def.asksDirection?.(params)) return;
    try { await (deps.markDirectionAsked ?? (await import('./x2-sketch.js')).markDirectionAsked)({ businessId, to, text, waMessageId }); } catch (e) {
      console.error('[x2-outbox] direction question not saved:', e.message);
    }
  };

  let res;
  let channel;
  try {
    if (inWindow(lastIn, now)) {
      channel = 'text';
      res = buttons.length
        ? await out.sendButtons({ to, text, buttons, businessId })
        : await out.sendText({ to, text, businessId });
    } else {
      const tpl = def.template ? def.template(params, env) : null;
      if (!tpl || def.asksDirection?.(params) || !templateApproved(tpl.name, env)) {
        const who = `${params.name ?? 'ליד'} (${phone})`;
        await out.notify(`📭 ליזי · הודעה ל${who} לא יצאה: הוא לא כתב ב-24 השעות האחרונות, והנוסח הקבוע הזה עוד לא אושר בוואטסאפ. אפשר לשלוח בעצמך:\n\n${text}`)
          .catch((e) => console.error('[x2-outbox] notify failed:', e.message));
        await mark({ status: 'held', channel: 'diva', reason: 'template_not_approved' });
        await markWaiting(); // Diva sends it herself; the client's answer still reaches Booster
        await markDirection();
        await markSketches();
        return done({ status: 'held', channel: 'diva', reason: 'template_not_approved', text });
      }
      channel = 'template';
      res = await out.sendTemplate({ to, templateName: tpl.name, langCode: 'he', bodyParams: tpl.params, buttonParams: tpl.buttons, businessId });
    }
  } catch (e) {
    console.error('[x2-outbox] send threw:', e.message);
    res = null;
  }
  const id = res?.messages?.[0]?.id;
  if (!id) {
    await mark({ status: 'failed', channel, reason: 'send_failed' });
    // One line per event: Booster's retries of the same event (attempts 2…) do not repeat it.
    if (attempts === 1) {
      await out.notify(failedLine({ name: params.name, phone, key, text }))
        .catch((e) => console.error('[x2-outbox] notify failed:', e.message));
    }
    return done({ status: 'failed', reason: 'send_failed' }, 502);
  }
  await mark({ status: 'sent', channel, wa_message_id: id, sent_at: new Date(now).toISOString() });
  await after();
  await markWaiting();
  await markDirection(id);
  await markSketches();
  return done({ status: 'sent', channel, wa_message_id: id });
}
