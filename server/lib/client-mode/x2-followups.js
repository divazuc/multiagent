// Lizi's own follow-ups of the express flow (the flowchart of 23.12, wordings approved 22:12):
//
//   [חדש 12] the summary waits for the confirm (x2-confirm.js, confirm_wait_at) a day → one reminder with its two
//            buttons. Inside the 24-hour window: the text; outside: the x2_confirm_reminder template once it is approved
//            (LIZI_X2_TEMPLATES), until then a ready message to Diva. Once (confirm_reminded_at).
//   [חדש 43] a question Lizi passed on to Diva ([חדש 40], x2-entry.js) has no "עניתי" after a business day → once
//            (diva_still_at): Diva a line; the client, only if they wrote in the last 24 hours and did not choose
//            "כן, להמשיך בתהליך", "השאלה שלכם עדיין אצל דיוה…" with "כן, להמשיך בתהליך" · "לחכות לתשובה".
//            Outside the window nothing goes to the client (the wordings document of 23.12).
//   [חדש 27] the retries of x2-glitch.js, every minute.
//
// Diva in the chat → nothing to the client this round; after "הסר" (opted_out_at) never. Off unless LIZI_X2=on and
// LIZI_X2_REMINDERS=on (the switch of Booster's reminders, x2-outbox.js). Before
// wa-studio/docs/sql/2026-12-24-x2-flow-state.sql runs, the reads fail and are logged: nothing goes out.

import { waPhone, inWindow } from './updates.js';
import { JEWISH_HOLIDAYS } from '../holidays.js';
import { x2ConfirmRemind, X2_BUTTONS as B, X2_DIVA_STILL, X2_DIVA_STILL_BUTTONS } from './x2-texts.js';
import { templateApproved } from './x2-outbox.js';

export const CONFIRM_REMIND_MS = 24 * 3600 * 1000;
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
  };
}

const who = (row) => `${row.name ?? 'לקוח/ה'} (${row.phone})`;

async function confirmReminders({ db, out, businessId, env, now }) {
  let sent = 0;
  for (const row of await db.confirmWaiting(businessId)) {
    if (now - Date.parse(row.confirm_wait_at) < CONFIRM_REMIND_MS || row.opted_out_at) continue;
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

async function divaStill({ db, out, businessId, now }) {
  let sent = 0;
  for (const row of await db.divaQuestions(businessId)) {
    if (now < afterBusinessDay(Date.parse(row.diva_question_at))) continue;
    if (!(await db.markOnce(row, 'diva_still_at', new Date(now).toISOString(), 'diva_question_at'))) continue;
    const to = waPhone(row.phone);
    const going = Boolean(row.diva_go_at);
    const question = row.diva_question ? `: "${String(row.diva_question).slice(0, 300)}"` : '';
    await out.notify(`⏳ ליזי · ${who(row)} מחכה לתשובה שלך מאתמול${question}. בחר/ה: ${going ? 'ממשיך בינתיים' : row.diva_wait_at ? 'מחכה לך' : 'עוד לא בחר/ה'}.`);
    if (going || row.opted_out_at) continue; // "הסר": Diva's line only
    const lastIn = await db.lastInbound(businessId, row.phone, row.last_inbound_at).catch(() => row.last_inbound_at ?? null);
    if (!inWindow(lastIn, now)) continue; // outside the window nothing to the client (no template for it)
    if (await out.standdown(to, { businessId }).catch(() => false)) continue;
    await out.sendButtons({ to, text: X2_DIVA_STILL, buttons: X2_DIVA_STILL_BUTTONS, businessId });
    sent += 1;
  }
  return sent;
}

// → { reminded, still } (a part that could not be read counts 0 and is logged).
export async function runX2Followups(now = deps.now?.() ?? Date.now()) {
  const env = deps.env ?? process.env;
  const businessId = env.LIZI_X2_BUSINESS_ID;
  const res = { reminded: 0, still: 0 };
  if (env.LIZI_X2 !== 'on' || env.LIZI_X2_REMINDERS !== 'on' || !businessId) return res;
  const db = await getDb();
  const out = await io();
  try { res.reminded = await confirmReminders({ db, out, businessId, env, now }); } catch (e) { console.error('[x2-followups] [12] failed:', e.message); }
  try { res.still = await divaStill({ db, out, businessId, now }); } catch (e) { console.error('[x2-followups] [43] failed:', e.message); }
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
