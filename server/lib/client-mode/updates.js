// Client-mode status updates (spec 2026-11-05 §6.6, stage 6): what the portal
// tells the bot to tell a client when Diva moves a WhatsApp request in Booster.
//
//   Every 2 minutes: GET /bot/updates (portal_divdev src/bot.ts, oldest first)
//   → one WhatsApp message per request → POST /bot/ack for what was handled.
//   Only the newest notice of a request in a batch is told; older ones are
//   acked without a message (the client hears the current state once).
//
//   Inside 24h of the client's last message: a fixed plain text.
//   Outside: an approved utility template (request_in_work / request_done /
//   request_reminder). Until Diva's wording is approved in Meta
//   (CLIENT_STATUS_TEMPLATES=on), an update outside the window is not sent:
//   Diva gets its text in Telegram instead.
//
//   Never twice: a notice is claimed in client_notices (notice_id is the
//   primary key) BEFORE the send. A claim left in 'sending' (crash mid-send) is
//   treated as sent. A failed send is retried on the next polls, up to
//   MAX_ATTEMPTS, then Diva is told. Standdown (Diva in the chat) → the notice
//   stays in the portal queue and is retried after it ends.
//
//   One reminder on a 'ready' that got no answer for 3 business days (Sun–Thu,
//   no Yom Tov), sent inside working hours; reminded_at is claimed first.
//
// These texts are fixed and follow Diva's own action in Booster (she moved the
// request, she set the hours), so they are not shadow-week drafts.
// Inert while no business has client mode on, or BOT_SECRET is missing.
import { signBotRequest, PORTAL_TIMEOUT_MS } from './gate.js';
import { normalizeIlPhone } from '../booster-client.js';
import { JEWISH_HOLIDAYS } from '../holidays.js';

export const POLL_MS = 2 * 60 * 1000;
export const WINDOW_MS = 24 * 3600 * 1000 - 10 * 60 * 1000; // 10 minutes of safety before Meta's 24h
export const MAX_ATTEMPTS = 3;
export const REMIND_AFTER_BUSINESS_DAYS = 3;
export const WORK_HOURS = [9, 18]; // reminders only between these (Jerusalem)

// Diva's approved wording (06.11, ספר ליזי סעיף 9), submitted by
// scripts/create-client-status-templates.mjs. {{1}} the request title, {{2}}
// the tracking link. The closing question ("ready", reminder) carries two quick
// replies — the only buttons the bot ever sends (CLOSE_BUTTONS).
const LIZI = 'היי, כאן ליזי, העוזרת של דיוה.';
export const CLOSE_QUESTION = 'יש אישור לסגור את הבקשה?';
export const TEMPLATES = {
  request_in_work: `${LIZI}\nהבקשה שלך "{{1}}" בטיפול עכשיו.\nאפשר לעקוב אחרי המצב כאן: {{2}}\nאעדכן שוב כשהיא מוכנה.`,
  request_done: `${LIZI}\nהבקשה שלך "{{1}}" מוכנה.\nהפרטים כאן: {{2}}\n${CLOSE_QUESTION}`,
  request_reminder: `${LIZI}\nרציתי להזכיר שהבקשה שלך "{{1}}" מוכנה ומחכה לאישור שלך.\nהפרטים כאן: {{2}}\n${CLOSE_QUESTION}`,
  // 4th template (06.11, סעיף 9.4): a complex request is late. {{2}} is the new due date as Lizi says it. No buttons.
  request_delay: `${LIZI}
הבקשה שלך "{{1}}" מורכבת מהרגיל, והיא צפויה להסתיים עד {{2}}.
אעדכן אותך כשהיא מוכנה.`,
};
// The tap comes back as `close:<answer>:<request id>` (the reply id inside the
// window, the button payload of a template outside it).
export const CLOSE_BUTTONS = [{ answer: 'yes', title: 'כן, מאושר' }, { answer: 'fix', title: 'עוד לא, צריך תיקונים' }];
export const closeButtons = (requestId) => CLOSE_BUTTONS.map((b) => ({ id: `close:${b.answer}:${requestId}`, title: b.title }));
const ASKS_CLOSE = new Set(['ready', 'reminder']);
const TEMPLATE_OF = { in_work: 'request_in_work', returned: 'request_in_work', ready: 'request_done', reminder: 'request_reminder' };

// ── seams ────────────────────────────────────────────────────────────────────
let db = null;
export function _setDbForTest(fake) { db = fake; }
let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

export function _realDbWith(supabase) {
  return {
    async clientModeBusinesses() {
      const { data, error } = await supabase.from('business_profiles')
        .select('business_id').eq('client_mode_enabled', true);
      if (error) throw error;
      return (data ?? []).map((r) => r.business_id);
    },
    async lastInbound(businessIds, sessionId) {
      const { data, error } = await supabase.from('client_messages').select('business_id, created_at')
        .in('business_id', businessIds).eq('session_id', sessionId).eq('direction', 'in')
        .order('created_at', { ascending: false }).limit(1);
      if (error) throw error;
      return data?.[0] ?? null;
    },
    // false = this notice was already claimed (sent, sending or failed).
    async claimNotice(row) {
      const { error } = await supabase.from('client_notices').insert(row);
      if (error?.code === '23505') return false;
      if (error) throw error;
      return true;
    },
    async getNotice(noticeId) {
      const { data, error } = await supabase.from('client_notices').select('*').eq('notice_id', noticeId).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    async reclaimFailed(noticeId, attempts) {
      const { data, error } = await supabase.from('client_notices').update({ status: 'sending', attempts: attempts + 1 })
        .eq('notice_id', noticeId).eq('status', 'failed').eq('attempts', attempts).select('notice_id');
      if (error) throw error;
      return !!data?.length;
    },
    async markNotice(noticeId, patch) {
      const { error } = await supabase.from('client_notices').update(patch).eq('notice_id', noticeId);
      if (error) throw error;
    },
    async reminderCandidates() {
      const { data, error } = await supabase.from('client_notices').select('*')
        .eq('kind', 'ready').eq('status', 'sent').is('reminded_at', null).limit(100);
      if (error) throw error;
      return data ?? [];
    },
    async hasLaterNotice(requestId, createdAt) {
      const { count, error } = await supabase.from('client_notices').select('notice_id', { count: 'exact', head: true })
        .eq('request_id', requestId).gt('created_at', createdAt);
      if (error) throw error;
      return (count ?? 0) > 0;
    },
    async claimReminder(noticeId, at) {
      const { data, error } = await supabase.from('client_notices').update({ reminded_at: at })
        .eq('notice_id', noticeId).is('reminded_at', null).select('notice_id');
      if (error) throw error;
      return !!data?.length;
    },
    // Did the client already answer this way by a tap, after the last 'ready'?
    async tapAfterReady(requestId, kind) {
      const last = async (q) => {
        const { data, error } = await q.order('created_at', { ascending: false }).limit(1);
        if (error) throw error;
        return data?.[0]?.created_at ?? null;
      };
      const base = () => supabase.from('client_notices').select('created_at').eq('request_id', requestId);
      const [tap, ready] = await Promise.all([last(base().eq('kind', kind).like('notice_id', 'tap:%')), last(base().eq('kind', 'ready'))]);
      return !!tap && (!ready || tap > ready);
    },
    async saveOut(row) {
      const { _realDbWith: handlerDb } = await import('./handler.js');
      return handlerDb(supabase).saveOut(row);
    },
  };
}

async function getDb() {
  if (db) return db;
  const { supabase } = await import('../supabase.js');
  return _realDbWith(supabase);
}

// ── pure parts ───────────────────────────────────────────────────────────────

// 05XXXXXXXX (as the portal keeps it) → 9725XXXXXXXX (Meta's `from`, our session_id).
export function waPhone(phone) {
  const d = normalizeIlPhone(phone);
  return d ? `972${d.slice(1)}` : null;
}

export function inWindow(lastInboundAt, now = Date.now()) {
  const t = Date.parse(lastInboundAt ?? '');
  return Number.isFinite(t) && now - t < WINDOW_MS;
}

// The newest notice of each request is told; the older ones are only acked.
export function latestPerRequest(updates) {
  const last = new Map();
  for (const u of updates) last.set(u.request_id, u);
  const latest = [...last.values()];
  const keep = new Set(latest.map((u) => u.id));
  return { latest, stale: updates.filter((u) => !keep.has(u.id)) };
}

const jerusalemDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
const jerusalemHour = (ms) => Number(new Date(ms).toLocaleString('en-US', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hour12: false }));
const weekday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 Sunday … 6 Saturday
export const isBusinessDay = (day) => weekday(day) <= 4 && !JEWISH_HOLIDAYS.has(day);

// Business days after the day of `sinceMs`, up to and including today (Jerusalem).
export function businessDaysSince(sinceMs, now = Date.now()) {
  const today = jerusalemDay(now);
  let day = jerusalemDay(sinceMs);
  let n = 0;
  for (let i = 0; i < 60 && day < today; i++) {
    const next = new Date(`${day}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    day = next.toISOString().slice(0, 10);
    if (isBusinessDay(day)) n++;
  }
  return n;
}

export function isWorkingTime(now = Date.now()) {
  const h = jerusalemHour(now);
  return isBusinessDay(jerusalemDay(now)) && h >= WORK_HOURS[0] && h < WORK_HOURS[1];
}

const oneLine = (s, n = 60) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const hoursText = (h) => (h === 1 ? 'שעה אחת' : `${String(h).replace(/\.0+$/, '')} שעות`);

// The plain text inside the 24h window. null = nothing to tell for this status.
export function updateText(kind, { title, track_url: url, billed_hours: hours, contact } = {}) {
  const first = String(contact?.name ?? '').trim().split(/\s+/)[0];
  const hi = first ? `היי ${first}, ` : 'היי, ';
  const t = oneLine(title) || 'הבקשה';
  const link = url ? `\nאפשר לעקוב אחרי המצב כאן: ${url}` : '';
  const details = url ? `\nהפרטים כאן: ${url}` : '';
  const spent = typeof hours === 'number' && hours > 0 ? `\nזמן העבודה: ${hoursText(hours)}` : '';
  switch (kind) {
    case 'in_work': return `${hi}הבקשה "${t}" בטיפול עכשיו.${link}\nאעדכן שוב כשהיא מוכנה.`;
    case 'returned': return `${hi}קיבלתי את ההערות על "${t}", אנחנו חוזרים לעבוד על זה. אעדכן כשזה מוכן.`;
    case 'ready': return `${hi}הבקשה "${t}" מוכנה ✅${spent}${details}\n${CLOSE_QUESTION}`;
    case 'approved': return `תודה! הבקשה "${t}" סגורה 🙏`;
    case 'reminder': return `${hi}רציתי להזכיר שהבקשה "${t}" מוכנה ומחכה לאישור שלך.${details}\n${CLOSE_QUESTION}`;
    default: return null;
  }
}

// The template outside the window, or null when this status has none.
export function updateTemplate(kind, { title, track_url: url } = {}, env = process.env) {
  const name = TEMPLATE_OF[kind];
  if (!name) return null;
  const params = [oneLine(title) || 'הבקשה', url || (env.PORTAL_URL || 'https://portal.divdev.co')];
  return { name, params, text: TEMPLATES[name].replace('{{1}}', params[0]).replace('{{2}}', params[1]) };
}

// The delay template (no trigger wired yet — Booster plan cc64229c decides when it goes out).
export function delayTemplate({ title, due } = {}) {
  const params = [oneLine(title) || 'הבקשה', oneLine(due, 40)];
  return { name: 'request_delay', params, text: TEMPLATES.request_delay.replace('{{1}}', params[0]).replace('{{2}}', params[1]) };
}

// Sends it as an approved template (the 24h window is the caller's concern). → { sent, id, text }
export async function sendDelayNotice({ to, businessId, title, due }, io) {
  if (!due || !String(due).trim()) throw new Error('delay notice needs the new due date');
  const tpl = delayTemplate({ title, due });
  const res = await io.sendTemplate({ to, templateName: tpl.name, langCode: 'he', bodyParams: tpl.params, businessId });
  const id = res?.messages?.[0]?.id;
  return id ? { sent: true, id, text: tpl.text } : { sent: false, text: tpl.text };
}

// ── portal ───────────────────────────────────────────────────────────────────

async function portal(method, path, body, env = process.env) {
  if (deps.portal) return deps.portal(method, path, body);
  if (!env.BOT_SECRET) throw new Error('BOT_SECRET is not configured');
  const base = (env.PORTAL_URL || 'https://portal.divdev.co').replace(/\/+$/, '');
  const raw = body ? JSON.stringify(body) : '';
  const res = await fetch(`${base}/bot${path}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...signBotRequest(raw, env.BOT_SECRET) },
    ...(body ? { body: raw } : {}),
    signal: AbortSignal.timeout(PORTAL_TIMEOUT_MS * 2),
  });
  if (!res.ok) throw new Error(`portal /bot${path} ${res.status}`);
  return res.json();
}

// ── sending ──────────────────────────────────────────────────────────────────

async function sender() {
  const wa = deps.send && deps.sendTemplate && deps.sendButtons ? null : await import('../wa-send.js');
  const telegram = deps.sendTelegram ?? (await import('../approvals.js')).sendTelegramText;
  const { notifyDiva, KIND } = await import('./notify.js');
  // To Diva: Booster first, Telegram as backup (notify.js). Each of these is something for her to handle.
  const sendTelegram = (text) => notifyDiva({ kind: KIND.question, text }, { sendTelegram: telegram });
  const standdown = deps.standdown ?? (await import('../coexistence.js')).standdownActive;
  return {
    sendText: deps.send ?? wa.sendWhatsAppMessage,
    sendTemplate: deps.sendTemplate ?? wa.sendWhatsAppTemplate,
    sendButtons: deps.sendButtons ?? wa.sendWhatsAppButtons,
    sendTelegram,
    standdown,
  };
}

const templatesOn = () => (deps.templatesOn ?? (process.env.CLIENT_STATUS_TEMPLATES === 'on'));
const tail = (phone) => `…${String(phone ?? '').slice(-4)}`;

// One message to the client: text inside the window, template outside.
// → { sent: true, id, text, channel } | { held: true, text } | { none: true } | { sent: false }
async function sendOne(io, { to, businessId, kind, data, open }) {
  if (open) {
    const text = updateText(kind, data);
    if (!text) return { none: true };
    const res = ASKS_CLOSE.has(kind)
      ? await io.sendButtons({ to, text, buttons: closeButtons(data.request_id), businessId })
      : await io.sendText({ to, text, businessId });
    const id = res?.messages?.[0]?.id;
    return id ? { sent: true, id, text, channel: 'text' } : { sent: false };
  }
  const tpl = updateTemplate(kind, data);
  if (!tpl) return { none: true };
  if (!templatesOn()) return { held: true, text: updateText(kind, data) };
  const res = await io.sendTemplate({ to, templateName: tpl.name, langCode: 'he', bodyParams: tpl.params,
    ...(ASKS_CLOSE.has(kind) ? { buttonPayloads: closeButtons(data.request_id).map((b) => b.id) } : {}), businessId });
  const id = res?.messages?.[0]?.id;
  return id ? { sent: true, id, text: tpl.text, channel: 'template' } : { sent: false };
}

// 'done' → ack it · 'retry' → leave it in the portal queue.
export async function deliver(u, { store, io, businesses, now = Date.now() }) {
  const to = waPhone(u.contact?.phone);
  const who = u.contact?.name || 'לקוח';
  if (!to) {
    await io.sendTelegram(`⚠️ מצב לקוחות · עדכון על "${oneLine(u.title)}" לא נשלח: אין טלפון תקין לאיש הקשר.`).catch(() => {});
    return 'done';
  }
  const last = await store.lastInbound(businesses, to);
  const businessId = last?.business_id ?? businesses[0];
  if (await io.standdown(to, { businessId })) return 'retry';

  const base = {
    notice_id: u.id, business_id: businessId, session_id: to, request_id: u.request_id,
    client_ref: u.client_ref ?? null, kind: u.status, title: u.title ?? null, track_url: u.track_url ?? null,
    contact_name: u.contact?.name ?? null, created_at: new Date(now).toISOString(),
  };
  // The client closed or returned it by a tap: Lizi already answered then.
  const tapped = ['approved', 'returned'].includes(u.status) && await store.tapAfterReady(u.request_id, u.status);
  let attempts = 1;
  if (!(await store.claimNotice({ ...base, status: 'sending', attempts }))) {
    const row = await store.getNotice(u.id);
    // 'sending' left by a crash may have gone out: never risk a second message.
    const tried = row?.attempts ?? MAX_ATTEMPTS;
    if (row?.status !== 'failed' || tried >= MAX_ATTEMPTS) return 'done';
    if (!(await store.reclaimFailed(u.id, tried))) return 'done';
    attempts = tried + 1;
  }

  if (tapped) { await store.markNotice(u.id, { status: 'skipped' }); return 'done'; }
  const r = await sendOne(io, { to, businessId, kind: u.status, data: u, open: inWindow(last?.created_at, now) })
    .catch((e) => { console.error('[client-updates] send failed:', e.message); return { sent: false }; });
  if (r.none) { await store.markNotice(u.id, { status: 'skipped' }); return 'done'; }
  if (r.held) {
    await store.markNotice(u.id, { status: 'held' });
    await io.sendTelegram(`📭 מצב לקוחות · ${who} (${tail(to)}) לא כתב/ה ב-24 השעות האחרונות, והתבניות עוד לא אושרו, אז העדכון לא נשלח. אפשר לשלוח בעצמך:\n\n${r.text}`).catch(() => {});
    return 'done';
  }
  if (!r.sent) {
    await store.markNotice(u.id, { status: 'failed' });
    if (attempts < MAX_ATTEMPTS) return 'retry';
    await io.sendTelegram(`⚠️ מצב לקוחות · עדכון ל${who} (${tail(to)}) על "${oneLine(u.title)}" לא נשלח אחרי ${MAX_ATTEMPTS} ניסיונות. כדאי לעדכן בעצמך.`).catch(() => {});
    return 'done';
  }
  await store.markNotice(u.id, { status: 'sent', channel: r.channel, wa_message_id: r.id, sent_at: new Date(now).toISOString() });
  await store.saveOut({
    business_id: businessId, session_id: to, direction: 'out', wa_message_id: r.id, message_type: 'text',
    text: r.text, sent_text: r.text, client_refs: u.client_ref ? [{ client_ref: u.client_ref }] : null,
    handled: 'client_mode', request_id: u.request_id,
  }).catch((e) => console.error('[client-updates] saving the message failed:', e.message));
  return 'done';
}

// One reminder per 'ready' with no answer for 3 business days.
export async function sendReminders({ store, io, businesses, now = Date.now() }) {
  if (!isWorkingTime(now)) return 0;
  let sent = 0;
  for (const row of await store.reminderCandidates()) {
    const sentAt = Date.parse(row.sent_at ?? '');
    if (!Number.isFinite(sentAt) || businessDaysSince(sentAt, now) < REMIND_AFTER_BUSINESS_DAYS) continue;
    if (await store.hasLaterNotice(row.request_id, row.created_at)) continue;
    const last = await store.lastInbound(businesses, row.session_id);
    if (last && Date.parse(last.created_at) > sentAt) continue; // the client wrote since: not unanswered
    if (await io.standdown(row.session_id, { businessId: row.business_id })) continue;
    if (!(await store.claimReminder(row.notice_id, new Date(now).toISOString()))) continue;
    const data = { request_id: row.request_id, title: row.title, track_url: row.track_url, contact: { name: row.contact_name } };
    const r = await sendOne(io, { to: row.session_id, businessId: row.business_id, kind: 'reminder', data, open: inWindow(last?.created_at, now) })
      .catch(() => ({ sent: false }));
    if (r.held) {
      await io.sendTelegram(`📭 מצב לקוחות · תזכורת ל${row.contact_name || 'לקוח'} (${tail(row.session_id)}) לא נשלחה: התבניות עוד לא אושרו. אפשר לשלוח בעצמך:\n\n${r.text}`).catch(() => {});
    } else if (!r.sent) {
      console.error('[client-updates] reminder not sent for', row.notice_id); // claimed: never retried, never twice
    } else {
      sent++;
      await store.saveOut({
        business_id: row.business_id, session_id: row.session_id, direction: 'out', wa_message_id: r.id, message_type: 'text',
        text: r.text, sent_text: r.text, client_refs: row.client_ref ? [{ client_ref: row.client_ref }] : null,
        handled: 'client_mode', request_id: row.request_id,
      }).catch((e) => console.error('[client-updates] saving the reminder failed:', e.message));
    }
  }
  return sent;
}

// ── the closing question's two buttons ──────────────────────────────────────

export const FIX_QUESTION = 'מה צריך לתקן?';
export const FIX_TYPE = 'fix_question'; // client_messages.message_type of that question

// A tap on "כן, מאושר" / "עוד לא, צריך תיקונים": { answer, requestId } or null.
export function closeTap(message) {
  const id = message?.interactive?.button_reply?.id ?? message?.button?.payload;
  const m = /^close:(yes|fix):(.+)$/.exec(String(id ?? ''));
  return m ? { answer: m[1], requestId: m[2] } : null;
}

// The decision for the one client of this contact that owns the request
// (the portal answers another client's request with not_found).
async function decide({ contact, from, requestId, decision, note }) {
  const make = deps.tools ?? (await import('./portal-tools.js')).makePortalTools;
  let res = { ok: false, error: 'not_found' };
  for (const c of contact?.clients ?? []) {
    res = await make({ phone: normalizeIlPhone(from), clientRef: c.client_ref })
      .client_decision({ request_id: requestId, decision, ...(note ? { note } : {}) })
      .catch((e) => ({ ok: false, error: e.message }));
    if (res.ok || res.error !== 'not_found') return res;
  }
  return res;
}

async function reply(store, io, { businessId, from, text, requestId, type = 'text' }) {
  const sent = await io.sendText({ to: from, text, businessId });
  await store.saveOut({
    business_id: businessId, session_id: from, direction: 'out', wa_message_id: sent?.messages?.[0]?.id ?? null,
    message_type: type, text, sent_text: text, handled: 'client_mode', request_id: requestId,
  }).catch((e) => console.error('[client-updates] saving the reply failed:', e.message));
}

// The answer is recorded as a tap row, so the portal's own notice of it is not told again.
const markTap = (store, { businessId, from, requestId, kind, now }) => store.claimNotice({
  notice_id: `tap:${requestId}:${now}`, business_id: businessId, session_id: from, request_id: requestId,
  kind, status: 'sent', created_at: new Date(now).toISOString(),
}).catch((e) => console.error('[client-updates] tap not recorded:', e.message));

// Called by the gate for a tap (fixed answers, no agent): "yes" approves the
// request; "fix" asks what to fix, and the next message is the fix (recordFix).
export async function handleCloseTap({ businessId, from, contact, tap }, now = deps.now?.() ?? Date.now()) {
  const store = await getDb();
  const io = await sender();
  const { requestId } = tap;
  if (tap.answer === 'fix') {
    await reply(store, io, { businessId, from, text: FIX_QUESTION, requestId, type: FIX_TYPE });
    return 'asked';
  }
  const r = await decide({ contact, from, requestId, decision: 'approve' });
  if (r.ok) {
    await markTap(store, { businessId, from, requestId, kind: 'approved', now });
    await reply(store, io, { businessId, from, text: 'מעולה, תודה! סגרתי את הבקשה 🙏', requestId });
    return 'approved';
  }
  await io.sendTelegram(`⚠️ מצב לקוחות · ${contact?.name ?? 'לקוח'} (${tail(from)}) לחץ/ה "כן, מאושר", והאישור לא נרשם בפורטל (${r.error}). כדאי לסגור בעצמך.`).catch(() => {});
  await reply(store, io, { businessId, from, text: 'תודה! אני בודקת ומעדכנת.', requestId });
  return 'failed';
}

// The client's message right after "מה צריך לתקן?" (handler.js): it is the
// fix — the request goes back to work with it as the note.
export async function recordFix({ businessId, from, contact, requestId, note }, now = deps.now?.() ?? Date.now()) {
  const store = await getDb();
  const io = await sender();
  const r = await decide({ contact, from, requestId, decision: 'return', note });
  if (r.ok) {
    await markTap(store, { businessId, from, requestId, kind: 'returned', now });
    await reply(store, io, { businessId, from, text: 'תודה, רשמתי את התיקונים. חוזרים לעבוד על זה ואעדכן כשזה מוכן.', requestId });
    return 'returned';
  }
  await io.sendTelegram(`⚠️ מצב לקוחות · ${contact?.name ?? 'לקוח'} (${tail(from)}) ביקש/ה תיקונים, והם לא נרשמו בפורטל (${r.error}):
${note}`).catch(() => {});
  await reply(store, io, { businessId, from, text: 'תודה! העברתי לדיוה ואעדכן.', requestId });
  return 'failed';
}

// ── the poll ─────────────────────────────────────────────────────────────────

let polling = false;
export async function pollUpdates(now = deps.now?.() ?? Date.now()) {
  if (polling) return null;
  polling = true;
  try {
    if (!deps.portal && !process.env.BOT_SECRET) return null;
    const store = await getDb();
    const businesses = await store.clientModeBusinesses();
    if (!businesses.length) return null; // client mode off everywhere: the queue waits in the portal
    const io = await sender();
    const { updates = [] } = await portal('GET', '/updates');
    const { latest, stale } = latestPerRequest(Array.isArray(updates) ? updates : []);
    const ack = stale.map((u) => u.id);
    for (const u of latest) {
      const r = await deliver(u, { store, io, businesses, now })
        .catch((e) => { console.error('[client-updates] notice failed:', e.message); return 'retry'; });
      if (r === 'done') ack.push(u.id);
    }
    if (ack.length) await portal('POST', '/ack', { ids: ack });
    const reminded = await sendReminders({ store, io, businesses, now });
    return { told: latest.length, acked: ack.length, reminded };
  } catch (e) {
    console.error('[client-updates] poll failed:', e.message);
    return null;
  } finally {
    polling = false;
  }
}

let timer = null;
export function startClientUpdates() {
  if (timer) return timer;
  timer = setInterval(() => pollUpdates(), POLL_MS);
  timer.unref?.();
  return timer;
}
