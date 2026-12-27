// Lizi's own follow-ups of the express flow (the flowchart of 23.12, wordings approved 22:12):
//
//   [חדש 12] the summary waits for the confirm (x2-confirm.js, confirm_wait_at) a day → one reminder with its two
//            buttons. Inside the 24-hour window: the text; outside: the x2_confirm_reminder template once it is approved
//            (LIZI_X2_TEMPLATES), until then a ready message to Diva. Once (confirm_reminded_at).
//   [חדש 43] a question Lizi passed on to Diva ([חדש 40], x2-entry.js) has no "עניתי" after a business day → once
//            (diva_still_at): Diva a line; the client, only if they wrote in the last 24 hours and did not choose
//            "כן, להמשיך בתהליך", "השאלה שלכם עדיין אצל דיוה…" with "כן, להמשיך בתהליך" · "לחכות לתשובה".
//            Outside the window nothing goes to the client (the wordings document of 23.12).
//   [חדש 39] the opening ([חדש 1]) without "יאללה, מתחילים" (no code asked) 23 hours → once (start_reminded_at):
//            "עצרנו לפני השאלון" with the opening's buttons ("תזכורת למחרת", flowchart stage 1).
//   [חדש 39] "הסקיצות מוכנות" (x2-outbox.js, sketches_ready_at) two days without a choice → once (sketch_reminded_at):
//            "שתי הסקיצות של {עסק} מחכות לבחירה שלכם: {קישורים}. מה בוחרים?" with the three buttons (stage 9).
//            Both: inside the 24-hour window the text; outside it the approved template (x2_start_reminder /
//            x2_sketches_reminder, LIZI_X2_TEMPLATES — Diva's wordings of 24.12), until then a ready message to Diva. Not after a question to Diva that waits ([חדש 41]: no reminders), nor while "לדבר עם דיוה" is open.
//   [חדש 27] the retries of x2-glitch.js, every minute.
//   An update list (x2-collect.js) whose question ("קיבלתי! יש עדכון נוסף…", the 5, the long list) waits with no tap →
//            once per list (reminded_at on the list, marked on its row before the send): "העדכונים שכתבתם שמורים
//            אצלי. להתחיל לעבוד עליהם?" with X2_COLLECT_GOT_BUTTONS, at the time remindWindow gives (20 hours after the
//            last update, 09:00–20:00 not on Saturday, inside the client's 24-hour window — no template, ever). Not while
//            Diva is in the chat, after "נציג" / "הסר" / a cancel, or when another question went out after the list.
//
// Diva in the chat → nothing to the client this round; after a lead's "הסר" (opted_out_at, or optout_ask_at while the
// question waits — Diva 24.12) never, nor to a client who cancelled (cancelled_at, "ההחזר בוצע"). A paying client's
// "הסר" removes nothing (x2-optout.js): the reminders of the site go on. Off unless LIZI_X2=on and
// LIZI_X2_REMINDERS=on (the switch of Booster's reminders, x2-outbox.js). Before
// wa-studio/docs/sql/2026-12-24-x2-flow-state.sql runs, the reads fail and are logged: nothing goes out.

import { waPhone, inWindow } from './updates.js';
import { JEWISH_HOLIDAYS } from '../holidays.js';
import { x2ConfirmRemind, X2_BUTTONS as B, X2_DIVA_STILL, X2_DIVA_STILL_BUTTONS, REMIND_OPENING, whereStopped, sketchLink } from './x2-texts.js';
import { templateApproved } from './x2-outbox.js';
import { LIST_TYPE, listOf, waitsForTap, remindWindow, listMedia } from './x2-collect.js';
import { X2_COLLECT_REMIND, X2_COLLECT_GOT_BUTTONS } from './x2-texts.js';
import { normalizeIlPhone } from '../booster-client.js';

export const CONFIRM_REMIND_MS = 24 * 3600 * 1000;
export const START_REMIND_MS = 23 * 3600 * 1000;    // "למחרת": the next day, still inside the 24 hours of the opening
export const SKETCH_REMIND_MS = 48 * 3600 * 1000;   // "תזכורת אחרי יומיים"
export const FOLLOWUP_EVERY_MS = 10 * 60 * 1000;   // the database reads: every 10 minutes (Supabase disk IO, 20.12)
export const GLITCH_EVERY_MS = 60 * 1000;         // the [חדש 27] retries: in memory, every minute

const DAY = 24 * 3600 * 1000;
const ymd = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
const weekday = (ms) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'Asia/Jerusalem', weekday: 'short' });
// Sunday to Thursday, not a holiday (Israel).
export const isBusinessDay = (ms) => !['Fri', 'Sat'].includes(weekday(ms)) && !JEWISH_HOLIDAYS.has(ymd(ms));
// "After a business day": the same hour on the next business day.
export function afterBusinessDay(ms) {
  let t = ms + DAY;
  while (!isBusinessDay(t)) t += DAY;
  return t;
}

// ── test seams ──────────────────────────────────────────────────────────────
let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

export function _realDbWith(supabase) {
  return {
    async confirmWaiting(businessId) {
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId)
        .not('confirm_wait_at', 'is', null).is('confirm_reminded_at', null).limit(100);
      if (error) throw error;
      return data ?? [];
    },
    async notStarted(businessId) {
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId)
        .not('welcome_sent_at', 'is', null).is('last_code_at', null).is('start_reminded_at', null).limit(100);
      if (error) throw error;
      return data ?? [];
    },
    async sketchesWaiting(businessId) {
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId)
        .not('sketches_ready_at', 'is', null).is('sketch_reminded_at', null).limit(100);
      if (error) throw error;
      return data ?? [];
    },
    // A sketch chosen or the extra one ordered since the sketches were sent (x2-sketch.js writes both in the history).
    async pickedSince(businessId, phone, since) {
      const { data, error } = await supabase.from('client_messages').select('message_type, text').eq('business_id', businessId)
        .eq('session_id', waPhone(phone)).eq('direction', 'out').gte('created_at', since)
        .in('message_type', ['sketch_notes_question', 'sketch_extra_ordered']).limit(20);
      if (error) throw error;
      return (data ?? []).some((r) => r.message_type === 'sketch_extra_ordered' || String(r.text ?? '').startsWith('מעולה, סקיצה '));
    },
    async setSession(businessId, phone, patch) {
      const { data, error } = await supabase.from('x2_sessions').update(patch).eq('business_id', businessId).eq('phone', phone).select('phone');
      if (error) throw error;
      if (!(data ?? []).length) {
        const { error: e2 } = await supabase.from('x2_sessions').insert({ business_id: businessId, phone, ...patch });
        if (e2) throw e2;
      }
    },
    async divaQuestions(businessId) {
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId)
        .not('diva_question_at', 'is', null).is('diva_still_at', null).limit(100);
      if (error) throw error;
      return data ?? [];
    },
    // Only the row as it was read: an answer in between (a confirm, "עניתי") wins.
    async markOnce(row, col, at, sameCol) {
      const { data, error } = await supabase.from('x2_sessions').update({ [col]: at })
        .eq('business_id', row.business_id).eq('phone', row.phone).eq(sameCol, row[sameCol]).is(col, null).select('phone');
      if (error) throw error;
      return (data ?? []).length > 0;
    },
    // The update lists of the last day (x2-collect.js), newest first.
    async listsWaiting(businessId, since) {
      const { data, error } = await supabase.from('client_messages').select('id, session_id, message_type, media, created_at')
        .eq('business_id', businessId).eq('direction', 'out').eq('message_type', LIST_TYPE).gte('created_at', since)
        .order('created_at', { ascending: false }).limit(500);
      if (error) throw error;
      return data ?? [];
    },
    async lastOut(businessId, sessionId) {
      const { data, error } = await supabase.from('client_messages').select('id, message_type, created_at').eq('business_id', businessId)
        .eq('session_id', sessionId).eq('direction', 'out').order('created_at', { ascending: false }).limit(1);
      if (error) throw error;
      return data?.[0] ?? null;
    },
    async getSession(businessId, phone) {
      const { data, error } = await supabase.from('x2_sessions').select('*').eq('business_id', businessId).eq('phone', phone).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    // The list's reminder, once: only a row with no reminded_at yet (a second round in parallel updates nothing).
    async claimListReminder(row, at) {
      const media = (row.media ?? []).map((m) => (m?.type === LIST_TYPE ? { ...m, reminded: true, reminded_at: at } : m));
      const { data, error } = await supabase.from('client_messages').update({ media }).eq('id', row.id)
        .not('media', 'cs', JSON.stringify([{ type: LIST_TYPE, reminded: true }])).select('id');
      if (error) throw error;
      return (data ?? []).length > 0;
    },
    async saveOut(row) {
      const { error } = await supabase.from('client_messages').insert(row);
      if (error) throw error;
    },
    async lastInbound(businessId, phone, sessionAt) {
      const { data } = await supabase.from('client_messages').select('created_at').eq('business_id', businessId)
        .eq('session_id', waPhone(phone)).eq('direction', 'in').order('created_at', { ascending: false }).limit(1);
      const c = data?.[0]?.created_at ?? null;
      return [sessionAt, c].filter((s) => Number.isFinite(Date.parse(s ?? ''))).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
    },
  };
}

async function getDb() {
  if (deps.db) return deps.db;
  const { supabase } = await import('../supabase.js');
  return _realDbWith(supabase);
}

async function io() {
  if (deps.io) return deps.io;
  const wa = await import('../wa-send.js');
  const { notifyDiva, KIND } = await import('./notify.js');
  const { standdownActive } = await import('../coexistence.js');
  const { lookupBoosterLeadByPhone } = await import('../booster-client.js');
  return {
    sendButtons: wa.sendWhatsAppButtons,
    sendTemplate: wa.sendWhatsAppTemplate,
    notify: (text) => notifyDiva({ kind: KIND.question, text }),
    standdown: standdownActive,
    lookupLead: lookupBoosterLeadByPhone,
    lastQuestion: (await import('./x2-last-question.js')).lastQuestionOf,
  };
}

const who = (row) => `${row.name ?? 'לקוח/ה'} (${row.phone})`;

async function confirmReminders({ db, out, businessId, env, now }) {
  let sent = 0;
  for (const row of await db.confirmWaiting(businessId)) {
    if (now - Date.parse(row.confirm_wait_at) < CONFIRM_REMIND_MS || stopped(row)) continue;
    const to = waPhone(row.phone);
    if (await out.standdown(to, { businessId }).catch(() => false)) continue; // Diva is in the chat: next round
    if (!(await db.markOnce(row, 'confirm_reminded_at', new Date(now).toISOString(), 'confirm_wait_at'))) continue;
    let business = null;
    try { business = (await out.lookupLead(to))?.business ?? null; } catch (e) { console.error('[x2-followups] lead lookup failed:', e.message); }
    const name = row.name ?? null;
    const text = x2ConfirmRemind({ name, business });
    const buttons = [B.confirmStart, B.addMore];
    const lastIn = await db.lastInbound(businessId, row.phone, row.last_inbound_at).catch(() => row.last_inbound_at ?? null);
    if (inWindow(lastIn, now)) {
      await out.sendButtons({ to, text, buttons, businessId });
    } else if (templateApproved('x2_confirm_reminder', env)) {
      await out.sendTemplate({
        to, templateName: 'x2_confirm_reminder', langCode: 'he', bodyParams: [name ?? 'לכם', business ?? 'העסק שלכם'],
        buttonParams: buttons.map((b) => ({ sub_type: 'quick_reply', value: b.id })), businessId,
      });
    } else {
      await out.notify(`📭 ליזי · תזכורת ל${who(row)} לא יצאה: הסיכום מחכה לאישור יום שלם, הוא לא כתב ב-24 השעות האחרונות, והנוסח הקבוע עוד לא אושר בוואטסאפ. אפשר לשלוח בעצמך:\n\n${text}`);
      continue;
    }
    sent += 1;
  }
  return sent;
}

// A reminder of Lizi's own: inside the window the text and its buttons; outside it the template once it is approved,
// until then Diva sends it.
async function remind({ out, db, businessId, row, now, text, buttons, why, env = {}, template = null }) {
  const to = waPhone(row.phone);
  const lastIn = await db.lastInbound(businessId, row.phone, row.last_inbound_at).catch(() => row.last_inbound_at ?? null);
  if (inWindow(lastIn, now)) {
    await out.sendButtons({ to, text, buttons, businessId });
    return 1;
  }
  if (template && templateApproved(template.name, env)) {
    await out.sendTemplate({
      to, templateName: template.name, langCode: 'he', bodyParams: template.params,
      buttonParams: buttons.map((b) => ({ sub_type: 'quick_reply', value: b.id })), businessId,
    });
    return 1;
  }
  await out.notify(`📭 ליזי · תזכורת ל${who(row)} לא יצאה: ${why}, הוא לא כתב ב-24 השעות האחרונות, ואין נוסח קבוע מאושר לתזכורת הזו. אפשר לשלוח בעצמך:\n\n${text}`);
  return 0;
}
// No reminder while Lizi waits for Diva ([חדש 41]) or a talk with Diva is open ([חדש 6]), after a lead's "הסר" (asked
// or answered), or to a client who cancelled.
const stopped = (row) => row.opted_out_at || row.optout_ask_at || row.cancelled_at;
const quietRow = (row) => stopped(row) || row.diva_wait_at || row.talk_diva_at || (row.diva_question_at && !row.diva_go_at);

async function startReminders({ db, out, businessId, env, now }) {
  let sent = 0;
  for (const row of await db.notStarted(businessId)) {
    if (now - Date.parse(row.welcome_sent_at) < START_REMIND_MS || quietRow(row)) continue;
    if (row.confirm_wait_at || row.sketches_ready_at || row.pay_link_at) continue; // past the questionnaire
    // Only a lead Booster has before the questionnaire, or not at all (a paid client's session may have no code: x2-confirm.js).
    let lead = null;
    try { lead = await out.lookupLead(waPhone(row.phone)); } catch (e) { console.error('[x2-followups] lead lookup failed — no reminder:', e.message); continue; }
    if (lead && lead.status !== 'x2_contacted') continue; // no lead yet: the code was never asked
    if (await out.standdown(waPhone(row.phone), { businessId }).catch(() => false)) continue;
    if (!(await db.markOnce(row, 'start_reminded_at', new Date(now).toISOString(), 'welcome_sent_at'))) continue;
    const s = whereStopped({ place: 'start' });
    sent += await remind({ out, db, businessId, row, now, text: `${REMIND_OPENING}\n${s.text}`, buttons: s.buttons, why: 'יום אחרי הפתיחה, בלי "יאללה, מתחילים"', env, template: { name: 'x2_start_reminder', params: [] } });
  }
  return sent;
}

async function sketchReminders({ db, out, businessId, env, now }) {
  let sent = 0;
  for (const row of await db.sketchesWaiting(businessId)) {
    if (now - Date.parse(row.sketches_ready_at) < SKETCH_REMIND_MS || quietRow(row)) continue;
    if (await db.pickedSince(businessId, row.phone, row.sketches_ready_at)) {
      await db.markOnce(row, 'sketch_reminded_at', new Date(now).toISOString(), 'sketches_ready_at');
      continue;
    }
    if (await out.standdown(waPhone(row.phone), { businessId }).catch(() => false)) continue;
    if (!(await db.markOnce(row, 'sketch_reminded_at', new Date(now).toISOString(), 'sketches_ready_at'))) continue;
    let business = null;
    try { business = (await out.lookupLead(waPhone(row.phone)))?.business ?? null; } catch (e) { console.error('[x2-followups] lead lookup failed:', e.message); }
    const links = row.sketches_url ? `\nסקיצה 1: ${sketchLink(row.sketches_url, 1)}\nסקיצה 2: ${sketchLink(row.sketches_url, 2)}\n` : ' ';
    const text = `${REMIND_OPENING}\nשתי הסקיצות של ${business ?? 'העסק שלכם'} מחכות לבחירה שלכם:${links}מה בוחרים?`;
    sent += await remind({ out, db, businessId, row, now, text, buttons: [B.sketch1, B.sketch2, B.sketchExtra], why: 'הסקיצות מחכות לבחירה יומיים', env,
      template: row.sketches_url ? { name: 'x2_sketches_reminder', params: [business ?? 'העסק שלכם', sketchLink(row.sketches_url, 1), sketchLink(row.sketches_url, 2)] } : null });
  }
  return sent;
}

// The update list nobody tapped (x2-collect.js): one reminder per list, inside the client's 24-hour window only.
// The chat's newest list of the last day; it must still be Lizi's last message and the client's last word before it.
async function collectReminders({ db, out, businessId, now }) {
  let sent = 0;
  const seen = new Set();
  for (const row of await db.listsWaiting(businessId, new Date(now - DAY).toISOString())) {
    if (seen.has(row.session_id)) continue;
    seen.add(row.session_id);
    const list = listOf(row);
    if (!waitsForTap(row, now) || list.reminded_at) continue;
    const at = Date.parse(row.created_at);
    const phone = normalizeIlPhone(row.session_id);
    if (!phone) continue;
    const lastIn = await db.lastInbound(businessId, phone, null);
    const w = remindWindow(at, Date.parse(lastIn ?? ''));
    if (!w || now < w.from || now >= w.to) continue;
    if (Date.parse(lastIn) > at) continue; // the client wrote after the list: its answer is not the list's
    const last = await db.lastOut(businessId, row.session_id);
    if (last && String(last.id) !== String(row.id)) continue; // another answer or question went out after the list
    const q = out.lastQuestion?.(businessId, row.session_id, now);
    if (q && q.at > at && ![...(q.ids ?? [])].every((id) => /^x2l:/.test(String(id)))) continue;
    let session;
    try { session = await db.getSession(businessId, phone); } catch (e) { console.error('[x2-followups] session read failed — no list reminder this round:', e.message); continue; }
    if (session && quietRow(session)) continue; // "נציג", "הסר", a cancel, a question waiting for Diva
    if (await out.standdown(row.session_id, { businessId }).catch(() => true)) continue; // Diva is in the chat
    const iso = new Date(now).toISOString();
    if (!(await db.claimListReminder(row, iso))) continue;
    let res = null;
    try {
      res = await out.sendButtons({ to: row.session_id, text: X2_COLLECT_REMIND, buttons: X2_COLLECT_GOT_BUTTONS, businessId });
    } catch (e) { console.error('[x2-followups] the list reminder failed (not again):', e.message); continue; }
    sent += 1;
    // The reminder is the list's question now: "להתחיל לעבוד על זה", "עדכון נוסף", "כן" or an update answer it as before.
    await db.saveOut({
      business_id: businessId, session_id: row.session_id, direction: 'out', wa_message_id: res?.messages?.[0]?.id ?? null,
      message_type: LIST_TYPE, text: X2_COLLECT_REMIND, sent_text: X2_COLLECT_REMIND, handled: 'client_mode',
      media: listMedia(list.state, list.changes, { reminded: true, reminded_at: iso }),
    }).catch((e) => console.error('[x2-followups] saving the list reminder failed:', e.message));
  }
  return sent;
}

// x2-outbox.js, after Booster's "ההחזר בוצע": the client cancelled — kept on the list, no more reminders (Diva 24.12).
export async function markCancelled({ businessId, phone, at }) {
  const db = await getDb();
  await db.setSession(businessId, phone, { cancelled_at: at });
}

// x2-outbox.js, after "הסקיצות מוכנות": the time and the link, for the reminder two days later.
export async function markSketchesReady({ businessId, phone, at, url = null }) {
  const db = await getDb();
  await db.setSession(businessId, phone, { sketches_ready_at: at, sketches_url: url ?? null, sketch_reminded_at: null });
}

async function divaStill({ db, out, businessId, now }) {
  let sent = 0;
  for (const row of await db.divaQuestions(businessId)) {
    if (now < afterBusinessDay(Date.parse(row.diva_question_at))) continue;
    if (!(await db.markOnce(row, 'diva_still_at', new Date(now).toISOString(), 'diva_question_at'))) continue;
    const to = waPhone(row.phone);
    const going = Boolean(row.diva_go_at);
    const question = row.diva_question ? `: "${String(row.diva_question).slice(0, 300)}"` : '';
    await out.notify(`⏳ ליזי · ${who(row)} מחכה לתשובה שלך מאתמול${question}. בחר/ה: ${going ? 'ממשיך בינתיים' : row.diva_wait_at ? 'מחכה לך' : 'עוד לא בחר/ה'}.`);
    if (going || stopped(row)) continue; // "הסר" or cancelled: Diva's line only
    const lastIn = await db.lastInbound(businessId, row.phone, row.last_inbound_at).catch(() => row.last_inbound_at ?? null);
    if (!inWindow(lastIn, now)) continue; // outside the window nothing to the client (no template for it)
    if (await out.standdown(to, { businessId }).catch(() => false)) continue;
    await out.sendButtons({ to, text: X2_DIVA_STILL, buttons: X2_DIVA_STILL_BUTTONS, businessId });
    sent += 1;
  }
  return sent;
}

// → { reminded, still, started, sketches } (a part that could not be read counts 0 and is logged).
export async function runX2Followups(now = deps.now?.() ?? Date.now()) {
  const env = deps.env ?? process.env;
  const businessId = env.LIZI_X2_BUSINESS_ID;
  const res = { reminded: 0, still: 0, started: 0, sketches: 0, collect: 0 };
  if (env.LIZI_X2 !== 'on' || env.LIZI_X2_REMINDERS !== 'on' || !businessId) return res;
  const db = await getDb();
  const out = await io();
  try { res.reminded = await confirmReminders({ db, out, businessId, env, now }); } catch (e) { console.error('[x2-followups] [12] failed:', e.message); }
  try { res.still = await divaStill({ db, out, businessId, now }); } catch (e) { console.error('[x2-followups] [43] failed:', e.message); }
  try { res.started = await startReminders({ db, out, businessId, env, now }); } catch (e) { console.error('[x2-followups] [39] start failed:', e.message); }
  try { res.sketches = await sketchReminders({ db, out, businessId, env, now }); } catch (e) { console.error('[x2-followups] [39] sketches failed:', e.message); }
  try { res.collect = await collectReminders({ db, out, businessId, now }); } catch (e) { console.error('[x2-followups] list reminders failed:', e.message); }
  return res;
}

let timer = null;
let running = false;
export function startX2Followups(env = process.env) {
  if (timer || env.LIZI_X2 !== 'on') return timer;
  let ticks = 0;
  timer = setInterval(async () => {
    try { await (await import('./x2-glitch.js')).retryGlitches(); } catch (e) { console.error('[x2-followups] glitch retries failed:', e.message); }
    ticks += 1;
    if (ticks % (FOLLOWUP_EVERY_MS / GLITCH_EVERY_MS) || running) return;
    running = true;
    try { await runX2Followups(); } finally { running = false; }
  }, GLITCH_EVERY_MS);
  timer.unref?.();
  return timer;
}
