// HTTP client for the booster (divaz_booster). The booster owns all lead
// state; the bot looks a lead up by a client_ref derived from the phone, and
// calls the Express 2.0 endpoints (extend, opt-out) and notify. The OLD express
// calls (lead intake, materials-declared, payment proof, approvals execute)
// were removed with that flow (12.2026, archive/express-v1).
import { forget, leadKey } from './client-mode/turn-memo.js';

const BASE = () => (process.env.BOOSTER_BASE_URL ?? 'https://booster.divdev.co').replace(/\/$/, '');

// Production sits behind a Cloudflare Access app that requires service-token
// headers (booster repo memory: 'divazuc-lead-intake-access'); local dev has
// no Access in front of it, so the headers are optional there.
const cfAccessHeaders = () => {
  const id = process.env.BOOSTER_CF_ACCESS_CLIENT_ID;
  const secret = process.env.BOOSTER_CF_ACCESS_CLIENT_SECRET;
  return id && secret ? { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret } : {};
};

// ── Deploy visibility (plan T17) ─────────────────────────────────────────────
//
// Every one of these degrades the express funnel SILENTLY when it is missing,
// which is exactly how a skipped deploy step survives unnoticed:
//   · BOT_WEBHOOK_SECRET        — the booster's events all bounce off as 401
//   · BOOSTER_BOT_LOOKUP_SECRET — lookup / extend / opt-out / notify calls fail
//   · DIVAZ_BUSINESS_ID         — the quietest of all: module_events.business_id
//     is NOT NULL, so every meeting note is skipped, the slot-offer append
//     no-ops, and the reminder-suppression read refuses. Nothing 500s; the
//     funnel just stops doing half its job.
// So say it once, loudly, at boot.
export const REQUIRED_BOOSTER_ENV = [
  'BOT_WEBHOOK_SECRET',
  'BOOSTER_BOT_LOOKUP_SECRET',
  'DIVAZ_BUSINESS_ID',
];

export function missingBoosterEnv(env = process.env) {
  const missing = REQUIRED_BOOSTER_ENV.filter(k => !env[k]);
  // The Cloudflare Access pair is production-only, so absent is fine — but
  // HALF a pair never is: cfAccessHeaders() drops both and every call 403s.
  const hasId = !!env.BOOSTER_CF_ACCESS_CLIENT_ID;
  const hasSecret = !!env.BOOSTER_CF_ACCESS_CLIENT_SECRET;
  if (hasId !== hasSecret) missing.push(hasId ? 'BOOSTER_CF_ACCESS_CLIENT_SECRET' : 'BOOSTER_CF_ACCESS_CLIENT_ID');
  return missing;
}

export function warnOnIncompleteBoosterEnv(env = process.env) {
  const missing = missingBoosterEnv(env);
  if (missing.length) {
    console.warn('[booster] env incomplete — the express funnel is degraded. Missing:', missing.join(', '));
  }
  return missing;
}

// A write to Booster for this phone: the lead read earlier in the same handling is stale (client-mode/turn-memo.js).
function forgetLead(phone) {
  const p = normalizeIlPhone(phone);
  if (p) forget(leadKey(p));
}

export function normalizeIlPhone(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.startsWith('972')) d = '0' + d.slice(3);
  return /^0\d{8,9}$/.test(d) ? d : null;
}

export const boosterClientRef = (phone) => `wa-${normalizeIlPhone(phone)}`;

// The booster names a bot-created lead "ליד וואטסאפ" until a real name arrives
// (questionnaire / signature). That placeholder must never be treated as the
// client's name — a bot that says "היי ליד וואטסאפ" or books a meeting under
// it is worse than one that asks. One check, shared by every consumer.
const LEAD_NAME_PLACEHOLDER = 'ליד וואטסאפ';
export function realLeadName(raw) {
  const name = String(raw ?? '').trim();
  return name && name !== LEAD_NAME_PLACEHOLDER ? name : null;
}

// The booster module's context provider runs this on EVERY inbound message,
// in front of the model, so it is the one booster call that sits directly in
// the reply path. Unbounded, a hung booster just stalls the answer — there are
// no Meta retries to cut it short, because /wa-inbound fast-acks; the client
// simply waits. Give up quickly instead and let the callers' existing
// fail-soft paths (static context, fail-open gate) do their job.
// 2s (was 1.5s): the E2E of 2026-08-29 logged four timeouts in a row — a cold
// booster function behind CF Access needs ~1.5-2s — and every one of them
// dropped the client's name and stage from the model's context. One retry
// on a timeout (a warm function answers fast) keeps the worst case at 4s.
export const LOOKUP_TIMEOUT_MS = 2000;
const isTimeout = (e) => e?.name === 'TimeoutError' || e?.name === 'AbortError';

export async function lookupBoosterLeadByPhone(phone) {
  const normalized = normalizeIlPhone(phone);
  if (!normalized) return null;
  const attempt = () => fetch(`${BASE()}/api/leads/by-ref/${boosterClientRef(normalized)}`, {
    headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, ...cfAccessHeaders() },
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  let res;
  try { res = await attempt(); }
  catch (e) { if (!isTimeout(e)) throw e; res = await attempt(); } // one retry, timeouts only
  if (res.status === 404) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`booster-client: by-ref ${res.status}`);
  // status lets a caller gate on lifecycle stage (client-mode gate, x2 menus).
  // email is OPTIONAL on the wire: the booster is extending this response in
  // parallel (email + the real signer name after signing). Both shapes must
  // work, so absence normalizes to null and nothing downstream may require it.
  // required_missing (express leads, spec 2026-12-01 §4) is optional too: Lizi's
  // "מצב ההזמנה" lists it when Booster sends it, and points to the questionnaire when not.
  return {
    leadId: data.lead_id, name: data.name, packageId: data.package_id, quoteUrl: data.quote_url, status: data.status, email: data.email ?? null,
    requiredMissing: Array.isArray(data.required_missing) ? data.required_missing.filter((k) => typeof k === 'string') : null,
    // An express lead before payment (Diva 22.12): the business name and the package's monthly price before VAT, for
    // Diva's "pay-ready" when a lead who finished the questionnaire comes back. Optional: without the price Lizi sends
    // the questionnaire link and a code (its summary leads to the payment).
    business: typeof data.business === 'string' && data.business.trim() ? data.business.trim() : null,
    price: Number.isFinite(data.price) && data.price > 0 ? data.price : null,
    // Booster's own paid_at when it sends one: paid even if the status is not a paid one yet (Diva 24.12).
    paidAt: typeof data.paid_at === 'string' && data.paid_at ? data.paid_at : null,
    // A client back after a cancel or a refund (Diva 24.12 16:18 / 18:29; the Booster part of task 315f7bcd). Optional:
    // the day the subscription ended, the day the sketches were sent, and whether the site is still kept (terms §7.6).
    endedAt: typeof data.ended_at === 'string' && data.ended_at ? data.ended_at : null,
    // a date = sent · false = Booster says none were sent (null on the wire) · undefined = Booster did not say
    sketchesAt: !('sketches_sent_at' in data) ? undefined : (typeof data.sketches_sent_at === 'string' && data.sketches_sent_at ? data.sketches_sent_at : false),
    siteKept: typeof data.site_kept === 'boolean' ? data.site_kept : null,
  };
}

// The one 3-day extension before the purge (decisions 02.12: "להאריך ב-3 ימים"
// on the last warning, once per lead). Booster owns the purge date and the
// daily board, so it is Booster that extends:
//   POST /api/bot/x2/extend
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET (+ CF Access headers in production)
//   body { phone_norm: '05XXXXXXXX' }
//   → 200 { ok: true, keep_until: 'YYYY-MM-DD' }            — extended now; the last day the order is kept
//   → 409 { error: 'already_extended', keep_until? }          — the one extension was used before
//   → 404 { error: 'not_found' } · 409 { error: 'not_purgeable' } · 401 / 400 { error }
// NEVER throws — resolves { ok:true, keepUntil } | { ok:false, error, keepUntil? }.
export const EXTEND_TIMEOUT_MS = 5000;

export async function extendX2Lead({ phone }) {
  forgetLead(phone); // a write: a later read in the same handling is fresh (client-mode/turn-memo.js)
  try {
    const res = await fetch(`${BASE()}/api/bot/x2/extend`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
      body: JSON.stringify({ phone_norm: normalizeIlPhone(phone) }),
      signal: AbortSignal.timeout(EXTEND_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    const keepUntil = /^\d{4}-\d{2}-\d{2}$/.test(data.keep_until ?? '') ? data.keep_until : null;
    if (res.ok && data.ok === true) return { ok: true, keepUntil };
    return { ok: false, error: data.error ?? `http_${res.status}`, keepUntil };
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError' || /timed?\s*out/i.test(e?.message ?? '');
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  }
}

// The client's choice on Booster's "received, short" update (x2_request_received,
// state 'short': the request needs more than what is left this month). The
// request waits in Booster for the client (triage x2.waiting 'client'); Lizi
// only passes the choice on, and Booster continues the request by itself:
//   part → the first <left × 5> changes go to work now · pack → the 5-updates
//   pack is ordered (Diva's approval and payment link), and the whole list goes
//   on after it · wait → the request is kept and sorted again when the month renews.
//   POST /api/bot/x2/request-choice
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET (+ CF Access headers in production)
//   body { phone_norm: '05XXXXXXXX', request_id: uuid | null, choice: 'part' | 'pack' | 'wait' }
//     (request_id from the event id of the message the button was on; null → the lead's one waiting request)
//   → 200 { ok: true, choice, changes? }                — taken now; changes = how many went to work (part)
//   → 409 { error: 'already_chosen', choice? }          — the request already has a choice (a second tap)
//   → 409 { error: 'not_waiting' } · 404 { error: 'not_found' } · 401 / 400 { error }
// NEVER throws — resolves { ok:true, changes } | { ok:false, error, choice? }.
export const REQUEST_CHOICE_TIMEOUT_MS = 8000;

export async function sendX2RequestChoice({ phone, requestId = null, choice }) {
  forgetLead(phone); // a write: a later read in the same handling is fresh (client-mode/turn-memo.js)
  try {
    const res = await fetch(`${BASE()}/api/bot/x2/request-choice`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
      body: JSON.stringify({ phone_norm: normalizeIlPhone(phone), request_id: requestId, choice }),
      signal: AbortSignal.timeout(REQUEST_CHOICE_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    const changes = Number.isInteger(data.changes) && data.changes > 0 ? data.changes : null;
    if (res.ok && data.ok === true) return { ok: true, changes };
    return { ok: false, error: data.error ?? `http_${res.status}`, choice: data.choice ?? null };
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError' || /timed?\s*out/i.test(e?.message ?? '');
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  }
}

// "השינוי מוכן" answered (spec row 6, 23.12): "כן, לפרסם" / the text after "יש הערות" go to Booster, which records them on the
// request (notes → one fix task). Lizi only carries the client's answer.
//   POST /api/bot/x2/change
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET (+ CF Access headers in production)
//   body { phone_norm: '05XXXXXXXX', request_id: uuid | null, action: 'publish' | 'notes', text?, message_id? }
//   → 200 { ok: true, action, repeat?, task_id?, queued? }
//   → 409 { error: 'already_answered' | 'not_ready' | 'ambiguous' } · 404 { error: 'not_found' } · 400 / 401 { error } · 500 { error: 'retry' }
// NEVER throws — resolves { ok:true } | { ok:false, error } ('already_answered' is the caller's to treat as taken).
export const CHANGE_TIMEOUT_MS = 8000;

export async function sendX2Change({ phone, requestId = null, action, text = null, messageId = null }) {
  return postX2Answer('change', { phone, requestId, action, text, messageId });
}

// "האתר מוכן" answered (Booster e4ac1a51, 24.12): "כן, להעלות" / the text after "יש לי תיקונים" go to Booster, which sends
// Diva the line itself (publish) or opens one fix task (notes). The same shape as /change, without a request id.
//   POST /api/bot/x2/site
//   body { phone_norm: '05XXXXXXXX', action: 'publish' | 'notes', text?, message_id? }
//   → 200 { ok: true, action, repeat?, task_id?, queued? }
//   → 409 { error: 'already_answered' | 'not_ready' } · 404 { error: 'not_found' } · 400 / 401 { error } · 500 { error: 'retry' }
// NEVER throws — resolves { ok:true } | { ok:false, error }.
export async function sendX2Site({ phone, action, text = null, messageId = null }) {
  return postX2Answer('site', { phone, requestId: undefined, action, text, messageId });
}

async function postX2Answer(path, { phone, requestId, action, text, messageId }) {
  forgetLead(phone); // a write: a later read in the same handling is fresh (client-mode/turn-memo.js)
  if (!process.env.BOOSTER_BOT_LOOKUP_SECRET) return { ok: false, error: 'not_configured' };
  const phoneNorm = normalizeIlPhone(phone);
  if (!phoneNorm) return { ok: false, error: 'bad_phone' };
  try {
    const res = await fetch(`${BASE()}/api/bot/x2/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
      body: JSON.stringify({ phone_norm: phoneNorm, ...(requestId !== undefined ? { request_id: requestId } : {}), action, ...(text ? { text } : {}), ...(messageId ? { message_id: messageId } : {}) }),
      signal: AbortSignal.timeout(CHANGE_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok === true) return { ok: true };
    return { ok: false, error: data.error ?? `http_${res.status}` };
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError' || /timed?\s*out/i.test(e?.message ?? '');
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  }
}

// A specific question of an express client that Lizi passes on to Diva ([חדש 40], Booster 2931ce9b): Booster keeps it
// on the lead with a "עניתי" button and sends Diva its own line; "עניתי" comes back as the x2_diva_answered event.
//   POST /api/bot/x2/question
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET (+ CF Access headers in production)
//   body { phone_norm: '05XXXXXXXX', text, message_id? }
//   → 200 { ok: true, question_id, repeat? } · 404 { error: 'not_found' } · 400 / 401 { error } · 500 { error: 'retry' }
// NEVER throws — resolves { ok:true, questionId } | { ok:false, error }. Not ok → Lizi sends Diva her own line.
export const QUESTION_TIMEOUT_MS = 5000;

export async function questionX2Lead({ phone, text, messageId = null }) {
  if (!process.env.BOOSTER_BOT_LOOKUP_SECRET) return { ok: false, error: 'not_configured' };
  const phoneNorm = normalizeIlPhone(phone);
  if (!phoneNorm) return { ok: false, error: 'bad_phone' };
  try {
    const res = await fetch(`${BASE()}/api/bot/x2/question`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
      body: JSON.stringify({ phone_norm: phoneNorm, text, ...(messageId ? { message_id: messageId } : {}) }),
      signal: AbortSignal.timeout(QUESTION_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok === true) return { ok: true, questionId: data.question_id ?? null };
    return { ok: false, error: data.error ?? `http_${res.status}` };
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError' || /timed?\s*out/i.test(e?.message ?? '');
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  }
}

// Materials a paying express client sends while the sketches are in the works (Diva 24.12.2026 15:01): Booster keeps
// them in the client's materials at once, and hands them to the revisions task it opens after the sketch is chosen
// (never a 4th round of revisions). A route of its own (Booster handoff of task 315f7bcd); until it exists → 404 and
// Diva gets Lizi's line (the file stays in the WhatsApp chat).
//   POST /api/bot/x2/materials
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET (+ CF Access headers in production)
//   body { phone_norm, message_id, kind: 'text'|'image'|'document'|'audio'|'video', text?, file?: { name, mime, b64 } }
//   → 200 { ok: true, repeat? } (the same message_id again: kept once) · 404 { error } · 400 / 401 { error }
// NEVER throws — resolves { ok:true } | { ok:false, error }.
export const MATERIALS_TIMEOUT_MS = 20000;

export async function materialsX2Lead({ phone, messageId, kind, text = null, file = null }) {
  if (!process.env.BOOSTER_BOT_LOOKUP_SECRET) return { ok: false, error: 'not_configured' };
  const phoneNorm = normalizeIlPhone(phone);
  if (!phoneNorm) return { ok: false, error: 'bad_phone' };
  try {
    const res = await fetch(`${BASE()}/api/bot/x2/materials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
      body: JSON.stringify({
        phone_norm: phoneNorm, message_id: messageId, kind,
        ...(text ? { text } : {}),
        ...(file ? { file: { name: file.name, mime: file.mime, b64: Buffer.from(file.bytes).toString('base64') } } : {}),
      }),
      signal: AbortSignal.timeout(MATERIALS_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok === true) return { ok: true };
    return { ok: false, error: data.error ?? `http_${res.status}` };
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError' || /timed?\s*out/i.test(e?.message ?? '');
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  }
}

// "תבדוק עכשיו אם שולם" (spec rows 1-3, 23.12): Booster runs its 10-minute Morning round now, for this phone's lead only,
// and marks the payment itself. Lizi only asks; it never marks a lead paid.
//   POST /api/bot/x2/pay-check
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET (+ CF Access headers in production)
//   body { phone_norm: '05XXXXXXXX' }
//   → 200 { paid: boolean, status } · 429 { error: 'too_soon', paid: false, status, retry_after } (once a minute per lead)
//   → 404 { error: 'not_found' } · 400 / 401 { error } · 500 { error: 'retry' }
// NEVER throws — resolves { ok:true, paid, status } | { ok:false, error } (error 'not_configured' without the secret;
// 404 / 5xx / timeout = the route is missing or down: the caller falls back to the by-ref status).
export const PAY_CHECK_TIMEOUT_MS = 8000;

export async function payCheckX2Lead({ phone }) {
  forgetLead(phone); // a write: a later read in the same handling is fresh (client-mode/turn-memo.js)
  if (!process.env.BOOSTER_BOT_LOOKUP_SECRET) return { ok: false, error: 'not_configured' };
  const phoneNorm = normalizeIlPhone(phone);
  if (!phoneNorm) return { ok: false, error: 'bad_phone' };
  try {
    const res = await fetch(`${BASE()}/api/bot/x2/pay-check`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
      body: JSON.stringify({ phone_norm: phoneNorm }),
      signal: AbortSignal.timeout(PAY_CHECK_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && typeof data.paid === 'boolean') return { ok: true, paid: data.paid, status: typeof data.status === 'string' ? data.status : null };
    return { ok: false, error: data.error ?? `http_${res.status}` };
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError' || /timed?\s*out/i.test(e?.message ?? '');
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  }
}

// A lead's "לא מעוניינים" / "הסר" (decisions 02.12, Diva 03.12): Lizi marks it
// in Booster herself, so Diva does not tap "להסיר מההודעות" by hand. Booster
// stops its own reminders and purge warnings for the lead; the purge date stays.
//   POST /api/bot/x2/opt-out
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET (+ CF Access headers in production)
//   body { phone_norm: '05XXXXXXXX', opted_out_at: ISO }
//   → 200 { ok: true }                       — marked now, or marked before (idempotent)
//   → 404 { error: 'not_found' } · 401 / 400 { error }
// NEVER throws — resolves { ok:true } | { ok:false, error }.
export const OPT_OUT_TIMEOUT_MS = 5000;

export async function optOutX2Lead({ phone, at }) {
  forgetLead(phone); // a write: a later read in the same handling is fresh (client-mode/turn-memo.js)
  try {
    const res = await fetch(`${BASE()}/api/bot/x2/opt-out`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
      body: JSON.stringify({ phone_norm: normalizeIlPhone(phone), opted_out_at: at }),
      signal: AbortSignal.timeout(OPT_OUT_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok === true) return { ok: true };
    return { ok: false, error: data.error ?? `http_${res.status}` };
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError' || /timed?\s*out/i.test(e?.message ?? '');
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  }
}

// The client's answer on the two sketches (spec 2026-12-16 express2 §6 "תשובת הלקוח"):
// a choice, notes or the approval, mapped by Booster onto the personal area's path.
//   POST /api/bot/x2/sketch
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET (+ CF Access headers in production)
//   body { phone_norm, action: 'choice'|'notes'|'approve'|'direction', n?: 1|2, text?, message_id }
//   → 200 { ok: true, repeat? }  — a repeat of the same message_id does nothing twice
//     direction (text, after the extra sketch was paid, spec 2026-12-23): { ok: true, task_id } — one task "סקיצה 3"
//   → 404 not_found · 409 not_sketch_step | no_extra_sketch | already_given
//   → 400 no_sketch | no_sketch_chosen | no_text | bad_* · 500 retry
// NEVER throws — resolves { ok:true, data } | { ok:false, error }.
export const SKETCH_TIMEOUT_MS = 5000;

export async function sketchX2Lead({ phone, action, n = null, text = null, messageId }) {
  forgetLead(phone); // a write: a later read in the same handling is fresh (client-mode/turn-memo.js)
  try {
    const res = await fetch(`${BASE()}/api/bot/x2/sketch`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
      body: JSON.stringify({ phone_norm: normalizeIlPhone(phone), action, ...(n ? { n } : {}), ...(text ? { text } : {}), message_id: messageId }),
      signal: AbortSignal.timeout(SKETCH_TIMEOUT_MS),
    });
    let json = true;
    const data = await res.json().catch(() => { json = false; return {}; });
    if (res.ok && data.ok === true) return { ok: true, data };
    // 200 without { ok: true } is not a save (as x2StartAction).
    return { ok: false, error: data.error ?? (res.ok && !json ? `http_${res.status}_not_json` : `http_${res.status}`) };
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError' || /timed?\s*out/i.test(e?.message ?? '');
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  }
}

// After payment Booster holds the sketch task until the client confirms in
// WhatsApp (16.12). Lizi sends what the client adds meanwhile, and the confirm:
//   POST /api/bot/x2/start
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET (+ CF Access headers in production)
//   body { phone_norm, action: 'add', text, kind: 'text'|'voice', message_id }
//     → 200 { ok, count } | { ok, repeat }
//   body { phone_norm, action: 'confirm', message_id }
//     → 200 { ok, confirmed_at, sketch_due_at, queued } | { ok, already: true, … }
//   → 409 { error: 'already_started' | 'not_waiting' | 'wrong_status' } · 404 / 401 / 400 { error }
// NEVER throws — resolves { ok:true, data } | { ok:false, error }.
export const X2_START_TIMEOUT_MS = 5000;

export async function x2StartAction({ phone, action, text, kind, messageId }) {
  forgetLead(phone); // a write: a later read in the same handling is fresh (client-mode/turn-memo.js)
  try {
    const body = action === 'add'
      ? { phone_norm: normalizeIlPhone(phone), action, text, kind, message_id: messageId }
      : { phone_norm: normalizeIlPhone(phone), action, message_id: messageId };
    const res = await fetch(`${BASE()}/api/bot/x2/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(X2_START_TIMEOUT_MS),
    });
    let json = true;
    const data = await res.json().catch(() => { json = false; return {}; });
    if (res.ok && data.ok === true) return { ok: true, data };
    // 200 without { ok: true } is not a save (22.12: a page, not Booster's answer → http_200_not_json).
    return { ok: false, error: data.error ?? (res.ok && !json ? `http_${res.status}_not_json` : `http_${res.status}`) };
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError' || /timed?\s*out/i.test(e?.message ?? '');
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  }
}

// Lizi's messages to Diva (decisions 06.11 §7) — a Booster notification by her
// settings per kind, Telegram as backup (lib/client-mode/notify.js decides):
//   POST /api/bot/notify
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET (+ CF Access headers in production)
//   body { kind: 'lizi_contact' | 'lizi_question' | 'lizi_urgent' | 'lizi_addition' | 'lizi_draft' | 'lizi_daily',
//          text, client?, url?: a page on https://wagent.divdev.co }
//   → 200 { ok: true, sent } · 401 / 400 { error }
// NEVER throws — resolves { ok:true } | { ok:false, error }.
export const NOTIFY_TIMEOUT_MS = 5000;

export async function notifyBooster({ kind, text, client = null, url = null }) {
  try {
    const res = await fetch(`${BASE()}/api/bot/notify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
      body: JSON.stringify({ kind, text, ...(client ? { client } : {}), ...(url ? { url } : {}) }),
      signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok === true) return { ok: true };
    return { ok: false, error: data.error ?? `http_${res.status}` };
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError' || /timed?\s*out/i.test(e?.message ?? '');
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  }
}
