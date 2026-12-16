// HTTP client for the booster (divaz_booster) — seam 1 of the integration
// contract: the bot creates leads and recovers links; the booster owns all
// quote state. client_ref is derived from the phone so the same caller is
// always the same lead (idempotent create + trivial link recovery).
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
//   · BOOSTER_*_SECRET          — lead creation / lookup / materials calls fail
//   · DIVAZ_BUSINESS_ID         — the quietest of all: module_events.business_id
//     is NOT NULL, so every meeting note is skipped, the slot-offer append
//     no-ops, and the reminder-suppression read refuses. Nothing 500s; the
//     funnel just stops doing half its job.
// So say it once, loudly, at boot.
export const REQUIRED_BOOSTER_ENV = [
  'BOT_WEBHOOK_SECRET',
  'BOOSTER_LEAD_INTAKE_SECRET',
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

export async function createBoosterLead({ name, phone, email, packageId, businessNote, utm = {} }) {
  const normalized = normalizeIlPhone(phone);
  if (!normalized) throw new Error(`booster-client: bad phone ${phone}`);
  const res = await fetch(`${BASE()}/api/leads`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.BOOSTER_LEAD_INTAKE_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
    body: JSON.stringify({
      client_ref: boosterClientRef(normalized), name, phone: normalized, email,
      package_id: packageId, business_note: businessNote ?? undefined,
      source: 'whatsapp_bot', attribution: utm,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`booster-client: POST /api/leads ${res.status} ${data.error ?? ''}`);
  // validDays is the PRE-SIGNATURE LINK window the booster stamped on THIS
  // lead — the same field its outbox sends as payload.valid_days (see
  // lib/booster-messages.js, which carries the full three-clocks warning).
  // Passed through rather than re-derived, so the in-chat confirmation quotes
  // the booster's own number; undefined when the booster sends none, and the
  // caller falls back to the express default.
  return {
    leadId: data.lead_id,
    linkUrl: data.link_url,
    created: data.status === 'created',
    validDays: data.valid_days,
  };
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
  // status (Task 17) lets a caller gate on lifecycle stage — e.g. only a lead
  // sitting at awaiting_payment/payment_proof_sent accepts a forwarded screenshot.
  // email is OPTIONAL on the wire: the booster is extending this response in
  // parallel (email + the real signer name after signing). Both shapes must
  // work, so absence normalizes to null and nothing downstream may require it.
  // required_missing (express leads, spec 2026-12-01 §4) is optional too: Lizi's
  // "מצב ההזמנה" lists it when Booster sends it, and points to the questionnaire when not.
  return {
    leadId: data.lead_id, name: data.name, packageId: data.package_id, quoteUrl: data.quote_url, status: data.status, email: data.email ?? null,
    requiredMissing: Array.isArray(data.required_missing) ? data.required_missing.filter((k) => typeof k === 'string') : null,
  };
}

// T5 (funnel track 1): the client said "סיימתי" in chat — tell the booster,
// which owns the awaiting_materials → materials_declared transition and
// Diva's Telegram ping (no ack_materials back: the bot already acked in
// chat). Contract: 200 {ok, status} / {ok, already:true} on a repeat;
// 409 wrong_status and 401/404 throw so the caller can answer honestly.
export async function declareMaterialsDone({ leadId, note }) {
  const trimmed = typeof note === 'string' && note.trim() ? note.slice(0, 2000) : null;
  const res = await fetch(`${BASE()}/api/leads/${leadId}/materials-declared`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
    body: JSON.stringify(trimmed ? { note: trimmed } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Carry the status/code on the error: 409 wrong_status is a permanent
    // "this lead is not at the materials stage", not a hiccup worth retrying,
    // and the caller answers differently for the two.
    const e = new Error(`booster-client: materials-declared ${res.status} ${data.error ?? ''}`);
    e.status = res.status;
    e.code = data.error ?? null;
    throw e;
  }
  return { already: data.already === true, status: data.status ?? null };
}

// Task 17: the client sent a payment-confirmation screenshot in WhatsApp — forward
// it to the booster, which owns storage, the payment_proof_sent transition, and
// Diva's Telegram alert. Payload shape mirrors the booster's bot-friendly JSON+
// base64 route (app/api/leads/[id]/payment-proof/route.ts), not multipart.
export async function forwardPaymentProof({ leadId, imageBase64, mime, caption }) {
  const res = await fetch(`${BASE()}/api/leads/${leadId}/payment-proof`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
    body: JSON.stringify({ image_base64: imageBase64, mime, ...(caption ? { caption } : {}) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`booster-client: payment-proof ${res.status} ${data.error ?? ''}`);
  return { screenshotId: data.screenshot_id };
}

// Deep link into the booster's panel for a lead — the secondary line on every
// owner Telegram notification, so Diva can open the full picture when the
// one-tap button is not enough.
export function boosterLeadPanelUrl(leadId) {
  return `${BASE()}/leads/${encodeURIComponent(leadId)}`;
}

// Process approvals (funnel — "לאשר תהליכים בטלגרם"): Diva tapped אישור on a
// process-approval page, and the booster owns the actual transition (verify
// the payment / start the work). One generic execute endpoint per the
// two-sided contract being built tonight:
//   POST /api/bot/approvals/execute
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET (+ CF Access service-token
//   headers in production, same as every other bot→booster call)
//   body { kind: 'payment_verify' | 'work_confirm', lead_id }
//   → 200 { ok: true } on success; any other status carries { error } JSON.
//
// NEVER throws — resolves { ok:true } | { ok:false, error } so the approval
// page can show a human reason and leave the token usable for a retry.
export const EXECUTE_APPROVAL_TIMEOUT_MS = 5000;

export async function executeApproval({ kind, leadId }) {
  try {
    const res = await fetch(`${BASE()}/api/bot/approvals/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.BOOSTER_BOT_LOOKUP_SECRET}`, 'Content-Type': 'application/json', ...cfAccessHeaders() },
      body: JSON.stringify({ kind, lead_id: leadId }),
      signal: AbortSignal.timeout(EXECUTE_APPROVAL_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok === true) return { ok: true };
    return { ok: false, error: data.error ?? `http_${res.status}` };
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError' || /timed?\s*out/i.test(e?.message ?? '');
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  }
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
