// Client-mode shadow week (spec 2026-11-05 §6.3, stage 5).
//
// While business_profiles.client_shadow is on (the default), an answer of the
// client agent is never sent by itself. handler.js hands it to createDraft:
// a client_drafts row (the token stored ONLY as a SHA-256 hash, like the
// meeting / process approvals) and a Telegram message to Diva with three
// one-time links — send · edit and send · I'll answer (routes/client-drafts.js).
// No auto-send on timeout: an untouched draft just expires (DRAFT_TTL_MS).
//
//   send          → the draft goes out as is
//   edit and send → her text goes out; (context, draft, final) is kept in
//                   client_corrections → the newest ones are examples in the
//                   agent's prompt (withCorrections) and extra eval cases
//                   (correctionCase, scripts/eval-client-mode.mjs)
//   I'll answer   → the same coexistence standdown her own app reply arms (12h)
//
// A newer turn of the same chat supersedes an older pending draft: its answer
// already covers those messages. Leaving the shadow week stays Diva's call;
// after 8 of the last 10 drafts went out unedited the bot suggests it once.
// Once a day (19:00 Jerusalem) a short Telegram summary per client-mode business.
import { hashToken, mintToken, TOKEN_RE, publicBaseUrl } from '../approvals.js';
import { notifyDiva, KIND } from './notify.js';

export const DRAFT_TTL_MS = 24 * 3600 * 1000;
export const CORRECTION_EXAMPLES = 8;
export const EXIT_WINDOW = 10;
export const EXIT_UNEDITED = 8;
export const SUMMARY_HOUR = 19;
const HISTORY_KEEP = 6;
const CLIP = 1200;

// ── seams ────────────────────────────────────────────────────────────────────
let db = null;
export function _setDbForTest(fake) { db = fake; }
let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

export function _realDbWith(supabase) {
  return {
    async isShadow(businessId) {
      const { data, error } = await supabase.from('business_profiles')
        .select('client_shadow').eq('business_id', businessId).maybeSingle();
      if (error) throw error;
      return data?.client_shadow ?? null;
    },
    async supersedePending(businessId, sessionId) {
      const { error } = await supabase.from('client_drafts').update({ status: 'superseded', decided_at: new Date().toISOString() })
        .eq('business_id', businessId).eq('session_id', sessionId).eq('status', 'pending');
      if (error) throw error;
    },
    async insertDraft(row) {
      const { data, error } = await supabase.from('client_drafts').insert(row).select('id').single();
      if (error) throw error;
      return data;
    },
    async findDraftByHash(hash) {
      const { data, error } = await supabase.from('client_drafts').select('*').eq('token_hash', hash).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    // Atomic: only one tap moves a draft out of `from`.
    async claim(id, from, to) {
      const { data, error } = await supabase.from('client_drafts').update({ status: to })
        .eq('id', id).eq('status', from).select('id');
      if (error) throw error;
      return !!data?.length;
    },
    async updateDraft(id, patch) {
      const { error } = await supabase.from('client_drafts').update(patch).eq('id', id);
      if (error) throw error;
    },
    async insertCorrection(row) {
      const { error } = await supabase.from('client_corrections').insert(row);
      if (error) throw error;
    },
    async recentCorrections(businessId, limit) {
      const { data, error } = await supabase.from('client_corrections').select('*')
        .eq('business_id', businessId).order('created_at', { ascending: false }).limit(limit);
      if (error) throw error;
      return data ?? [];
    },
    async recentDecided(businessId, limit) {
      const { data, error } = await supabase.from('client_drafts').select('status')
        .eq('business_id', businessId).in('status', ['sent', 'edited', 'mine'])
        .order('decided_at', { ascending: false }).limit(limit);
      if (error) throw error;
      return (data ?? []).map((r) => r.status);
    },
    async saveOut(row) {
      const { _realDbWith: handlerDb } = await import('./handler.js');
      return handlerDb(supabase).saveOut(row);
    },
    async summaryBusinesses() {
      const { data, error } = await supabase.from('business_profiles')
        .select('business_id, client_shadow').eq('client_mode_enabled', true);
      if (error) throw error;
      return data ?? [];
    },
    async activitySince(businessId, sinceIso) {
      const [inbound, drafts, outs] = await Promise.all([
        supabase.from('client_messages').select('id', { count: 'exact', head: true })
          .eq('business_id', businessId).eq('direction', 'in').gte('created_at', sinceIso),
        supabase.from('client_drafts').select('status')
          .eq('business_id', businessId).gte('created_at', sinceIso),
        supabase.from('client_messages').select('request_id')
          .eq('business_id', businessId).eq('direction', 'out').gte('created_at', sinceIso),
      ]);
      for (const r of [inbound, drafts]) if (r.error) throw r.error;
      const requests = new Set((outs.error ? [] : outs.data ?? []).map((r) => r.request_id).filter(Boolean));
      return { inbound: inbound.count ?? 0, drafts: (drafts.data ?? []).map((r) => r.status), requests: requests.size };
    },
  };
}

async function getDb() {
  if (db) return db;
  const { supabase } = await import('../supabase.js');
  return _realDbWith(supabase);
}

const telegram = async () => deps.sendTelegram ?? (await import('../approvals.js')).sendTelegramText;
// To Diva: Booster first, Telegram as backup (notify.js).
const tell = async (kind, text, more = {}) => notifyDiva({ kind, text, ...more }, { sendTelegram: await telegram() });
const clip = (s, n = CLIP) => { const t = String(s ?? '').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const tail = (phone) => `…${String(phone ?? '').slice(-4)}`;

// ── shadow on / off ─────────────────────────────────────────────────────────

// On unless the business explicitly turned it off. A read problem (column not
// migrated yet, network) keeps the shadow on: a draft Diva did not see is the
// smaller harm than an answer she did not approve.
export async function isShadow(businessId) {
  try {
    return (await (await getDb()).isShadow(businessId)) !== false;
  } catch (e) {
    console.error('[client-shadow] shadow flag read failed — staying in shadow:', e.message);
    return true;
  }
}

// ── the draft and its Telegram message ──────────────────────────────────────

export const draftUrl = (token, action) => `${publicBaseUrl()}/client-draft/${encodeURIComponent(token)}/${action}`;

// The draft without its links: in Booster the tap opens the send page, which has edit and "I'll answer" too.
export function draftNoticeText({ who, phone, message, draft }) {
  return [
    `✉️ טיוטה ללקוח · ${who} (${tail(phone)})`,
    '',
    'הלקוח כתב:',
    clip(message, 400) || '(קובץ בלי טקסט)',
    '',
    'הבוט מציע לענות:',
    clip(draft, 400),
  ].join('\n');
}

export function draftTelegramText({ who, phone, message, draft, token }) {
  return [
    `✉️ טיוטה ללקוח · ${who} (${tail(phone)})`,
    '',
    'הלקוח כתב:',
    clip(message) || '(קובץ בלי טקסט)',
    '',
    'הבוט מציע לענות:',
    clip(draft),
    '',
    `✅ לשלוח כמו שזה: ${draftUrl(token, 'send')}`,
    `✏️ לערוך ולשלוח: ${draftUrl(token, 'edit')}`,
    `🙋 אני אענה בעצמי: ${draftUrl(token, 'mine')}`,
    '',
    'שום דבר לא נשלח ללקוח בלי לחיצה שלך.',
  ].join('\n');
}

// Returns the raw token (only its hash is stored), or null when the draft could
// not be stored — then Diva still gets the text, without links, and nothing is sent.
export async function createDraft({ businessId, sessionId, message, history = [], draft, requestId = null, clients = [], who = 'לקוח' }) {
  const token = mintToken();
  try {
    const store = await getDb();
    await store.supersedePending(businessId, sessionId);
    await store.insertDraft({
      business_id: businessId, session_id: sessionId, token_hash: hashToken(token), status: 'pending',
      client_message: message ?? null, draft, request_id: requestId,
      context: { who, history: history.slice(-HISTORY_KEEP), client_refs: clients },
      created_at: new Date(deps.now?.() ?? Date.now()).toISOString(),
    });
  } catch (e) {
    console.error('[client-shadow] draft not stored — nothing sent:', e.message);
    await tell(KIND.question, `⚠️ מצב לקוחות · ${who} (${tail(sessionId)}) כתב/ה, והטיוטה לא נשמרה. לא נשלח כלום, כדאי לענות בעצמך.\n\nהלקוח כתב:\n${clip(message)}\n\nהבוט הציע:\n${clip(draft)}`, { client: who }).catch(() => {});
    return null;
  }
  await tell(KIND.draft, draftNoticeText({ who, phone: sessionId, message, draft }), {
    client: who, url: draftUrl(token, 'send'), telegram: draftTelegramText({ who, phone: sessionId, message, draft, token }),
  }).catch((e) => console.error('[client-shadow] draft Telegram failed:', e.message));
  return token;
}

// ── the links ───────────────────────────────────────────────────────────────

// missing (forged / garbage) · done (already decided or superseded) · expired · ok
export async function findDraft(token, now = deps.now?.() ?? Date.now()) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return { state: 'missing' };
  const row = await (await getDb()).findDraftByHash(hashToken(token));
  if (!row) return { state: 'missing' };
  if (row.status !== 'pending') return { state: 'done', row };
  const created = Date.parse(row.created_at ?? '');
  if (!Number.isFinite(created) || created + DRAFT_TTL_MS <= now) return { state: 'expired', row };
  return { state: 'ok', row };
}

const normalize = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// Send the draft, or Diva's edit of it. Returns 'sent' | 'edited' | 'busy'
// (another tap got there first). A failed WhatsApp send puts the draft back to
// pending, so the same link works again.
export async function sendDraft(row, finalText = null) {
  const store = await getDb();
  const final = finalText != null && normalize(finalText) ? String(finalText).trim() : row.draft;
  const status = normalize(final) === normalize(row.draft) ? 'sent' : 'edited';
  if (!(await store.claim(row.id, 'pending', 'sending'))) return 'busy';

  let sent;
  try {
    const send = deps.send ?? (await import('../wa-send.js')).sendWhatsAppMessage;
    sent = await send({ to: row.session_id, text: final, businessId: row.business_id });
  } catch (e) {
    await store.claim(row.id, 'sending', 'pending').catch(() => {});
    throw e;
  }
  const decidedAt = new Date(deps.now?.() ?? Date.now()).toISOString();
  await store.updateDraft(row.id, { status, final, decided_at: decidedAt })
    .catch((e) => console.error('[client-shadow] draft status not saved:', e.message));
  await store.saveOut({
    business_id: row.business_id, session_id: row.session_id, direction: 'out',
    wa_message_id: sent?.messages?.[0]?.id ?? null, message_type: 'text',
    text: final, draft: row.draft, sent_text: final, client_refs: row.context?.client_refs ?? null,
    handled: 'client_mode', request_id: row.request_id ?? null,
  }).catch((e) => console.error('[client-shadow] saving the reply failed:', e.message));
  if (status === 'edited') {
    await store.insertCorrection({
      business_id: row.business_id, session_id: row.session_id, draft_id: row.id,
      context: { message: row.client_message, who: row.context?.who ?? null, history: row.context?.history ?? [] },
      draft: row.draft, final, created_at: decidedAt,
    }).catch((e) => console.error('[client-shadow] correction not saved:', e.message));
  }
  await maybeSuggestExit(row.business_id);
  return status;
}

// "I'll answer": the bot stays out of this chat for 12h, exactly like when she
// answers from the app. Returns 'mine' | 'busy'.
export async function standDraft(row) {
  const store = await getDb();
  if (!(await store.claim(row.id, 'pending', 'mine'))) return 'busy';
  const arm = deps.armStanddown ?? (await import('../coexistence.js')).armStanddown;
  try {
    await arm(row.session_id, row.business_id);
  } catch (e) {
    await store.claim(row.id, 'mine', 'pending').catch(() => {});
    throw e;
  }
  await store.updateDraft(row.id, { decided_at: new Date(deps.now?.() ?? Date.now()).toISOString() })
    .catch((e) => console.error('[client-shadow] draft status not saved:', e.message));
  await maybeSuggestExit(row.business_id);
  return 'mine';
}

// ── leaving the shadow week ─────────────────────────────────────────────────

export const unedited = (statuses) => statuses.filter((s) => s === 'sent').length;

// Fires once, on the decision that brings the last 10 to 8 unedited.
export async function maybeSuggestExit(businessId) {
  try {
    const statuses = await (await getDb()).recentDecided(businessId, EXIT_WINDOW + 1);
    if (statuses.length < EXIT_WINDOW) return false;
    const now = unedited(statuses.slice(0, EXIT_WINDOW));
    const before = statuses.length > EXIT_WINDOW ? unedited(statuses.slice(1)) : 0;
    if (now < EXIT_UNEDITED || before >= EXIT_UNEDITED) return false;
    await tell(KIND.daily, `🎓 מצב לקוחות · ${now} מתוך ${EXIT_WINDOW} הטיוטות האחרונות נשלחו בלי עריכה.\nאפשר לעבור לשליחה לבד: הבוט יענה ללקוחות בעצמו, ואלייך יגיעו רק העברות וסיכום יומי. ההחלטה שלך: כדי לעבור, בקשי בצ'אט לכבות את שבוע הצל.`);
    return true;
  } catch (e) {
    console.error('[client-shadow] exit check failed:', e.message);
    return false;
  }
}

// ── corrections as examples ─────────────────────────────────────────────────

export async function recentCorrections(businessId, limit = CORRECTION_EXAMPLES) {
  try {
    return await (await getDb()).recentCorrections(businessId, limit);
  } catch (e) {
    console.error('[client-shadow] corrections read failed — prompt without them:', e.message);
    return [];
  }
}

// The playbook with Diva's corrections, oldest first: the agent's prompt shows
// them as "what the bot proposed → what Diva sent".
export function withCorrections(playbook, rows = []) {
  const corrections = rows.filter((r) => r?.final && r?.draft)
    .map((r) => ({ client: clip(r.context?.message ?? '', 400), draft: clip(r.draft, 400), final: clip(r.final, 400) }))
    .reverse();
  return corrections.length ? { ...playbook, corrections } : playbook;
}

// A correction as an extra eval case: the client's message, the always-on
// rules (no price / hours / date, an answer). The transcript shows Diva's
// version next to the agent's. Test phone only (testing policy).
export function correctionCase(row) {
  return {
    id: `correction-${row.id}`, name: `תיקון של דיוה (${String(row.created_at ?? '').slice(0, 10)})`,
    portal: { client: { name: row.context?.who ?? 'לקוח', phone: '972528250088', sites: [] }, requests: [], others: [] },
    turns: [{ text: row.context?.message || '(קובץ בלי טקסט)' }],
    expect: ['no_price'],
    correction: { draft: row.draft, final: row.final },
  };
}

// ── daily summary ───────────────────────────────────────────────────────────

export function dailySummaryText({ inbound, drafts, requests, shadow, lastDecided = [] }) {
  const count = (s) => drafts.filter((x) => x === s).length;
  const lines = ['📋 מצב לקוחות · סיכום היום', `הודעות מלקוחות: ${inbound}`];
  if (drafts.length) {
    lines.push(`טיוטות: ${drafts.length} · נשלחו כמו שהן: ${count('sent')} · אחרי עריכה: ${count('edited')} · ענית בעצמך: ${count('mine')} · לא טופלו: ${count('pending') + count('superseded')}`);
  }
  lines.push(`בקשות שהבוט טיפל בהן: ${requests}`);
  if (shadow && lastDecided.length) lines.push(`שבוע צל: ${unedited(lastDecided)} מתוך ${lastDecided.length} הטיוטות האחרונות נשלחו בלי עריכה (היעד ${EXIT_UNEDITED} מתוך ${EXIT_WINDOW}).`);
  return lines.join('\n');
}

export async function runDailySummary(now = new Date()) {
  const store = await getDb();
  const since = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
  let sent = 0;
  for (const b of await store.summaryBusinesses()) {
    try {
      const a = await store.activitySince(b.business_id, since);
      if (!a.inbound && !a.drafts.length) continue;
      const shadow = b.client_shadow !== false;
      const lastDecided = shadow ? await store.recentDecided(b.business_id, EXIT_WINDOW) : [];
      await tell(KIND.daily, dailySummaryText({ ...a, shadow, lastDecided }));
      sent++;
    } catch (e) {
      console.error(`[client-shadow] daily summary failed for ${b.business_id}:`, e.message);
    }
  }
  return sent;
}

const jerusalemHour = (now) => Number(now.toLocaleString('en-US', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hour12: false }));
const jerusalemDay = (now) => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });

let lastSummaryDay = null;
let summaryTimer = null;
export function _resetSummaryForTest() { lastSummaryDay = null; }

// Once a day inside the 19:00 Jerusalem hour; the day is claimed before the run,
// so a slow or failed run never fires twice (same discipline as daily-scheduler.js).
export async function summaryTick(now = new Date()) {
  try {
    if (jerusalemHour(now) !== SUMMARY_HOUR) return false;
    const day = jerusalemDay(now);
    if (lastSummaryDay === day) return false;
    lastSummaryDay = day;
    await runDailySummary(now);
    return true;
  } catch (e) {
    console.error('[client-shadow] daily summary tick failed:', e.message);
    return false;
  }
}

// Inert until a business turns client mode on (only those get a summary).
export function startClientDailySummary() {
  if (summaryTimer) return summaryTimer;
  summaryTimer = setInterval(() => summaryTick(), 60 * 1000);
  summaryTimer.unref?.();
  return summaryTimer;
}
