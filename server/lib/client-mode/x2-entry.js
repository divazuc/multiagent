// Express leads on the bot number (spec 2026-12-01 "ליזי (ה1)", "כניסה בקוד";
// decisions 01.12 evening): a new lead writes to Lizi, gets the welcome with
// the questionnaire link, and a one-time login code from the portal in the
// approved authentication template.
//
// Called from the client gate (gate.js) for a sender who is NOT a portal
// contact — existing clients keep client mode. Off unless LIZI_X2=on, and only
// for the business in LIZI_X2_BUSINESS_ID (the 055 number; other tenants never).
//
// Since 03.12.2026 the old sales funnel is cancelled: on this business EVERY
// sender who is not a portal contact gets the express flow — old leads of the
// leads bot too, with or without a code. A failed lookup never sends the
// message to the leads pipeline.
//
//   the text carries X2-L / X2-S (also with a campaign suffix, X2-L-fb1)  → X2
//   the text names the package ("דף נחיתה" / "אתר תדמית")                  → X2, with that package
//   anyone else (any Booster status, any history with the leads bot)      → X2
//
// In the X2 flow:
//   first message                    → x2_welcome (Diva's 06.12 wording + 2 buttons), then a code
//   asks for a code / "מתחילים" late → the link again + a new code
//   anything else                    → Diva's "not sure" sentence + a line to Diva
//   asks explicitly for Diva         → Diva's handoff sentence + a line to Diva
//   "לא מעוניינים" / "הסר"           → a short confirmation, reminders stop, marked in Booster (else a line to Diva)
//   "להאריך ב-3 ימים" (last warning) → Booster extends the purge by 3 days, once per lead
//   "להתחיל מחדש בהמשך" (last warning) → a short confirmation and how to come back ("קוד חדש")
//
// The code is never stored here: the portal makes it, keeps only its hash and
// limits it to 3 an hour per phone (429). Lizi asks for a code only when the
// lead's own message calls for one, and never twice inside CODE_GAP_MS — so a
// burst of messages, or a Meta retry, can never become a loop of codes.
//
// Booster's x2_contacted lead: registered by the portal from this same call
// (name, package, campaign ride along with the request); the bot never writes
// to Booster directly (code map 01.12 §1).

import { normalizeIlPhone } from '../booster-client.js';
import { signBotRequest, PORTAL_TIMEOUT_MS } from './gate.js';
import { SKETCH_FAILED } from './x2-sketch.js';
import {
  x2Welcome, x2Resume, x2PayLink, X2_CODE_WAIT, X2_UNSURE,
  X2_UNKNOWN_MSG, X2_UNKNOWN_BUTTONS, X2_WRITE_PROMPT, X2_OPTED_OUT, X2_OPTOUT_ASK, X2_OPTOUT_ASK_BUTTONS,
  X2_QUESTIONS_ASK, X2_QUESTIONS_BUTTON, X2_QUESTION_ROWS, X2_QUESTION_AFTER_BUTTONS, X2_QUESTION_ANSWERS, faqOn, faqTopic,
  isQuestion, asksToAsk, X2_TALK_DIVA, X2_TALK_DIVA_BUTTONS, TALK_DIVA_HOURS, X2_DIVA_QUESTION, X2_DIVA_QUESTION_BUTTONS, X2_DIVA_WAIT,
  REMIND_OPENING, whereStopped, X2_STUCK, X2_STUCK_DIVA,
  WELCOME_BUTTONS, RESEND_BUTTONS, X2_PAY_READY_BUTTONS, x2Extended, x2ExtendUsed, X2_BUTTONS, X2_LATER, X2_ALL_GOOD,
  X2_FREE_TEXT, MENU_BUTTONS, stageOf, paidStatusText, sketchesLateNotice, X2_PAY_CHECKING, claimsPaid, X2_PAY_ALREADY_PAID, X2_PAY_CHECK_SLOW,
  x2Rejoin, X2_REJOIN_BUTTONS, X2_REJOIN_RESTART,
} from './x2-texts.js';

export const CODE_GAP_MS = 60 * 1000;           // at most one code request a minute
export const CODE_TTL_MS = 10 * 60 * 1000;      // the template says 10 minutes
export const UNSURE_GAP_MS = 30 * 60 * 1000;    // the "not sure" sentence once in 30 minutes
export const BURST_MS = 60 * 1000;              // "כמה הודעות ברצף: תשובה אחת" (flowchart 23.12): a minute after a reminder
export const SESSION_DAYS = 30;                 // a lead is purged on day 30 (spec §9)
export const EXTEND_DAYS = 3;                   // the one extension before the purge (decisions 02.12)
export const DEFAULT_QUESTIONNAIRE_URL = 'https://divazuc.com/express/questionnaire';
// The x2_sessions columns of 2026-12-24-x2-flow-state.sql (the flowchart of 23.12).
export const FLOW_COLUMNS = ['talk_diva_at', 'talk_diva_sent_at', 'diva_question_at', 'diva_wait_at', 'unclear_count', 'ask_at',
  'diva_question', 'diva_go_at', 'diva_still_at', 'pay_link_at', 'pay_left_at', 'optout_ask_at', 'rejoin_at'];

// Booster statuses of an express lead before payment: still Lizi's X2 flow.
// From x2_paid on the lead is a portal contact and reaches client mode.
export const X2_PREPAID_STATUSES = new Set(['x2_contacted', 'x2_filling', 'x2_materials_done', 'x2_checkout']);

// X2-L (landing page) / X2-S (site), optionally with a campaign: X2-L-fb1.
const X2_RE = /(?:^|[^A-Za-z0-9])X2-([LS])(?:-([A-Za-z0-9_]{1,20}))?(?![A-Za-z0-9])/i;
// Without a code the package comes from the words of the site's message
// ("היי, אני רוצה להתחיל אתר · דף נחיתה" / "· אתר תדמית"); no package named → null.
export function parseX2(text) {
  const t = String(text ?? '');
  const m = t.match(X2_RE);
  if (m) return { pkg: m[1].toUpperCase() === 'L' ? 'x2_landing' : 'x2_site', campaign: m[2] ?? null };
  if (/דף נחיתה/.test(t)) return { pkg: 'x2_landing', campaign: null };
  if (/אתר תדמית/.test(t)) return { pkg: 'x2_site', campaign: null };
  return null;
}

// "קוד", "קוד חדש", "הקוד" — never "קודם" / "הקודמת" (tester 24.12, x2-92: "רציתי לדעת קודם אם…" got a code).
export const asksForCode = (text) => /קוד(?!ם|מ)/.test(String(text ?? ''));
// The site's order button again from a lead who already got the welcome
// ("היי, אני רוצה להתחיל אתר בחבילות אקספרס"): the link and a new code, never the "not sure" sentence.
export const wantsStart = (text) => /להתחיל אתר|רוצ\S* להתחיל/.test(String(text ?? ''));
// A lead who comes back (Diva 22.12): the site's questionnaire button ("היי ליזי, אשמח להתחיל את השאלון של חבילות
// אקספרס") and close wordings — continue, back to the questionnaire, pay, a payment link, update an answer. Never a
// question about price, refund, cancelling or "when": those keep their own answers — nor one the client says is a
// question ("…ורציתי לשאול לפני שאני משלם", tester 24.12 x2-92): that goes to Diva.
const RESUME_RE = /שאלון|להמשיך|ממשיכ|נמשיך|להתחיל|מתחיל|לחזור|לשלם|משלמ|תשלום|קישור|לינק/;
const EDIT_RE = /(?:לעדכן|לשנות|לתקן|לערוך)[\s\S]*(?:תשוב|שאלון|פרט)/;
const NOT_RESUME_RE = /כמה|מחיר|עלות|החזר|לבטל|ביטול|מתי|מע"?מ|הנחה/;
export const wantsResume = (text) => {
  const t = String(text ?? '');
  return (RESUME_RE.test(t) || EDIT_RE.test(t)) && !NOT_RESUME_RE.test(t) && !asksToAsk(t);
};
// "לעדכן תשובה בשאלון" before paying: always the link and a code — the answers are kept, the questionnaire opens on
// its summary, and from there any screen can be changed.
export const wantsEdit = (text) => EDIT_RE.test(String(text ?? '')) && !NOT_RESUME_RE.test(String(text ?? ''));

// Booster statuses after payment (stage 3 on): Lizi answers with the site's status, never the questionnaire.
export const PAID_STATUSES = new Set(['x2_paid', 'x2_sketching', 'x2_sketch_review', 'x2_sketches_sent', 'x2_revisions', 'x2_building', 'x2_live']);
// A client still served after paying (Booster's X2_CANCELLABLE): the paid stages, plus a failed monthly charge and a
// site that went down (matrix 24.12: both got the welcome and the questionnaire like a new lead).
// x2_cancelled is "בוטל, פעיל עד סוף התקופה": still served until its period ends (Diva 24.12 16:18: not a return).
export const PAYING_STATUSES = new Set([...PAID_STATUSES, 'x2_payment_failed', 'x2_down', 'x2_cancelled']);
// The subscription ended in a refund, or in a cancel whose period is over (Booster closes it): the client may come
// back with a new subscription (Diva 24.12.2026 16:18). x2_cancelled is still served to the end of its period — not this.
export const REJOIN_STATUSES = new Set(['x2_refund', 'x2_closed']);
// The sketch line of Diva 18:29–18:30: back within 12 months of the end, after the sketches were sent → true; back
// later, or no sketches → false; Booster did not say (or the site is still kept, terms §7.6) → null = Diva decides.
export const REJOIN_SKETCH_DAYS = 365;
export function rejoinSketchLine(lead, now = Date.now()) {
  if (!lead || lead.siteKept === true) return null;
  if (!lead.endedAt || Number.isNaN(Date.parse(lead.endedAt))) return null;
  const within = now - Date.parse(lead.endedAt) < REJOIN_SKETCH_DAYS * 24 * 3600 * 1000;
  if (!within) return false;                      // back after 12 months: the regular path
  if (lead.sketchesAt === false) return false;    // no sketches were sent
  if (typeof lead.sketchesAt !== 'string' || Number.isNaN(Date.parse(lead.sketchesAt))) return null;
  return true;
}
// Booster says this lead is a paying client: a paying status, or Booster's paid_at on a status that has not ended.
// x2_cancelled is still served to the end of its period ("בוטל, פעיל עד סוף התקופה"); a refund, a closed site and the
// purge are not paying any more.
export const payingLead = (lead) => Boolean(lead?.status) && !['x2_purged', 'x2_refund', 'x2_closed'].includes(lead.status)
  && (PAYING_STATUSES.has(lead.status) || Boolean(lead.paidAt));
const COMPLETE_STATUSES = new Set(['x2_materials_done', 'x2_checkout']);
// Where the lead stopped, from Booster's lead (null = not known → the questionnaire link and a code, which is always
// right: the questionnaire opens on the screen the lead stopped at, and its summary leads to the payment).
//   'purged' — Booster deleted the draft → a new start (the link and a code, a new 30 days) · 'paid' → the site's status
//   'pay'    — everything required is filled, not paid, and Booster sent the price → Diva's "pay-ready"
//   'form'   — anything else → the link and a new code
export function placeOf(lead) {
  const status = lead?.status;
  if (status === 'x2_purged') return 'purged';
  if (PAID_STATUSES.has(status)) return 'paid';
  const complete = COMPLETE_STATUSES.has(status) || (X2_PREPAID_STATUSES.has(status) && Array.isArray(lead.requiredMissing) && lead.requiredMissing.length === 0);
  if (complete && Number.isFinite(lead.price) && lead.price > 0) return 'pay';
  return 'form';
}
// "Did this phone pay?" (spec rows 1-3): Booster's own check first (POST /api/bot/x2/pay-check — it looks at Morning now and
// marks the payment itself); the route missing, down or rate-limited → the by-ref status, as before. Paid only when
// Booster says so — never by the client's words. → { paid, lead } (lead = what Booster showed, maybe null); throws only
// when neither answered (the caller treats that as "could not read Booster").
export async function checkPaidNow(phone, { payCheck, lookupLead }) {
  let r = { ok: false };
  try { if (payCheck) r = await payCheck({ phone }); } catch (e) { console.error('[x2] pay-check failed:', e.message); }
  if (r?.ok) return { paid: r.paid === true || placeOf({ status: r.status }) === 'paid', lead: { status: r.status } };
  const lead = await lookupLead(phone);
  return { paid: placeOf(lead) === 'paid', lead };
}
// "הסר" / "לא מעוניינים" as the whole message (spec §9 rule 8) — never a word
// inside a longer question ("מה קורה אם לא מעוניינים בדומיין?").
const OPT_OUT_RE = /^(?:הסר|הסירו|תסירו|להסיר|הסר אותי|הסירו אותי|תסירו אותי|לא מעוניין|לא מעוניינת|לא מעוניינים|לא מעונינים|לא מעונין|stop)$/i;
export const wantsOptOut = (text) => OPT_OUT_RE.test(String(text ?? '').replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim());
// Only an explicit wish to talk to Diva herself (decisions 01.12: never offered), or to a person: "נציג" is always
// heard (the approved flowchart), alone or in a sentence that asks to talk or be passed on ("אני רוצה לדבר עם נציג",
// "תעבירו אותי לנציג", "אפשר לדבר עם מישהו?", "בן אדם בבקשה"). Diva 22.12 15:54: only when they ask to talk — a
// sentence where the word is content of the site ("תוסיפו תמונה של הנציג שלנו") is not. One test for every stage
// (x2-entry.js before the payment, handler.js and x2-confirm.js after it).
const TALK_RE = /(לדבר|לשוחח|שיחה|תתקשר|שתתקשר|להתקשר|תחזור|שתחזור|תיצור קשר|שתיצור)/;
const PASS_RE = /(תעביר|להעביר|העבר|תחבר|לחבר|לעבור)/;
const PERSON_RE = /(נציג|נציגה|בן אדם|בנאדם|אדם אמיתי|מישהו אמיתי)/;
const PERSON_ONLY_RE = /^(?:נציג|נציגה|נציג אנושי|נציגה אנושית|בן אדם|בנאדם|אדם אמיתי)(?: בבקשה| אפשר| עכשיו)?$/;
const PERSON_OF_SITE_RE = /ה(?:נציג|נציגה|נציגים)\s+(?:של|שלנו|שלי|שלכם)|נציג(?:ה|י)?\s+(?:מכירות|שירות)\s+(?:של|שלנו)/;
export const asksForDiva = (text) => {
  const t = String(text ?? '');
  if (/דיוה/.test(t) && TALK_RE.test(t)) return true;
  const bare = t.replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (PERSON_ONLY_RE.test(bare)) return true;
  if (PERSON_OF_SITE_RE.test(t)) return false;
  if (PERSON_RE.test(t) && (TALK_RE.test(t) || PASS_RE.test(t))) return true;
  return /(?:לדבר|לשוחח)\s+עם\s+מישהו/.test(t);
};

// The first name from the WhatsApp profile, when it is a plain word.
export function firstName(profileName) {
  const w = String(profileName ?? '').trim().split(/\s+/)[0] ?? '';
  return /^[\p{L}'"׳-]{2,20}$/u.test(w) ? w : null;
}

function messageText(message) {
  return message?.text?.body ?? message?.interactive?.button_reply?.title
    ?? message?.interactive?.list_reply?.title ?? message?.button?.text ?? message?.[message?.type]?.caption ?? '';
}
const tapId = (message) => message?.interactive?.button_reply?.id ?? message?.button?.payload ?? null;
// "הסר" by a tap (a free button or a template's) or as the whole text, read as step 1 below reads it.
export const isOptOut = (message) => tapId(message) === 'x2:optout' || wantsOptOut(messageText(message));

// ── test seams ──────────────────────────────────────────────────────────────
let db = null;
export function _setDbForTest(fake) { db = fake; }
let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

export function _realDbWith(supabase) {
  return {
    async getSession(businessId, phone) {
      const { data, error } = await supabase.from('x2_sessions')
        .select('*').eq('business_id', businessId).eq('phone', phone).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    async saveSession(row) {
      const { error } = await supabase.from('x2_sessions').upsert(row, { onConflict: 'business_id,phone' });
      if (error) throw error;
    },
  };
}

async function getDb() {
  if (db) return db;
  const { supabase } = await import('../supabase.js');
  return _realDbWith(supabase);
}

async function io() {
  if (deps.io) return deps.io;
  const wa = await import('../wa-send.js');
  const { notifyDiva, KIND } = await import('./notify.js');
  return {
    sendText: wa.sendWhatsAppMessage,
    sendButtons: wa.sendWhatsAppButtons,
    sendCode: wa.sendWhatsAppAuthCode,
    sendList: wa.sendWhatsAppList,
    notify: (kind, text) => notifyDiva({ kind: KIND[kind], text }),
  };
}

// ── portal POST /bot/x/code ─────────────────────────────────────────────────
// { phone_norm, name?, pkg?, campaign? } → 200 { code, phone_norm, expires_at } ·
// 429 rate_limited (3 an hour per phone). Throws on anything else.
export async function requestCode({ phone, name, pkg, campaign }, { fetchFn = fetch, env = process.env } = {}) {
  const base = (env.PORTAL_URL || 'https://portal.divdev.co').replace(/\/+$/, '');
  const secret = env.BOT_SECRET;
  if (!secret) throw new Error('BOT_SECRET is not configured');
  const body = JSON.stringify({
    phone_norm: phone,
    ...(name ? { name } : {}), ...(pkg ? { pkg } : {}), ...(campaign ? { campaign } : {}),
  });
  const res = await fetchFn(`${base}/bot/x/code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...signBotRequest(body, secret) },
    body,
    signal: AbortSignal.timeout(PORTAL_TIMEOUT_MS),
  });
  if (res.status === 429) return { limited: true };
  if (!res.ok) throw new Error(`portal /bot/x/code ${res.status}`);
  const data = await res.json();
  if (!/^\d{4,8}$/.test(String(data?.code ?? ''))) throw new Error('portal /bot/x/code: no code in the answer');
  return { code: String(data.code) };
}

// Does this message belong to the X2 flow? Always, for a valid Israeli phone
// (the old leads funnel is cancelled, 03.12.2026). The Booster lookup only
// attaches the lead when it is still before payment; a failed lookup or session
// read is logged and the message is claimed anyway.
export async function claimsX2({ businessId, from, message }, { lookupLead } = {}) {
  const phone = normalizeIlPhone(from);
  if (!phone) return null;
  const x2 = parseX2(messageText(message));
  const store = await getDb();
  let session = null;
  try { session = await store.getSession(businessId, phone); } catch (e) {
    console.error('[x2] session read failed:', e.message);
  }
  if (session) return { phone, x2, session };
  try {
    const lead = await (lookupLead ?? (await import('../booster-client.js')).lookupBoosterLeadByPhone)(from);
    if (lead && X2_PREPAID_STATUSES.has(lead.status)) return { phone, x2, session, lead };
  } catch (e) {
    console.error('[x2] lead lookup failed — claimed anyway:', e.message);
  }
  return { phone, x2, session };
}

// Asks the portal for a code and sends it in the login_code template.
// Returns 'sent' | 'limited' | 'failed'.
// before(): sent only once the portal gave a code — the link message that says "the code comes in the next message"
// never goes out when no code will follow (the 4th code in an hour, real environment 24.12: 429 after the promise).
async function sendCode({ businessId, from, phone, name, pkg, campaign }, out, before = null) {
  try {
    const r = await (deps.requestCode ?? requestCode)({ phone, name, pkg, campaign });
    if (r.limited) return 'limited';
    if (before) await before();
    const sent = await out.sendCode({ to: from, code: r.code, businessId });
    if (sent?.error || !sent) throw new Error('template send failed');
    return 'sent';
  } catch (e) {
    console.error('[x2] login code failed:', e.message);
    return 'failed';
  }
}

export async function handleX2Message({ businessId, from, message, profileName, claim }, now = deps.now?.() ?? Date.now()) {
  const store = await getDb();
  const out = await io();
  const { phone, x2 } = claim;
  const fresh = (s) => s && now - Date.parse(s.created_at) < (SESSION_DAYS + (s.extended_at ? EXTEND_DAYS : 0)) * 24 * 3600 * 1000;
  const session = fresh(claim.session) ? claim.session : null;
  const name = firstName(profileName) ?? session?.name ?? null;
  const link = (deps.env ?? process.env).X2_QUESTIONNAIRE_URL || DEFAULT_QUESTIONNAIRE_URL;
  const text = messageText(message);
  const tap = tapId(message);
  const menus = deps.menus ?? await import('./x2-menus.js');
  const menusOn = menus.menusOn(deps.env ?? process.env);
  const menuId = menusOn ? menus.menuTap(message) : null;
  const iso = new Date(now).toISOString();
  const row = {
    business_id: businessId, phone,
    name, pkg: x2?.pkg ?? session?.pkg ?? null, campaign: x2?.campaign ?? session?.campaign ?? null,
    created_at: session?.created_at ?? iso,
    welcome_sent_at: session?.welcome_sent_at ?? null,
    last_code_at: session?.last_code_at ?? null,
    last_unsure_at: session?.last_unsure_at ?? null,
    last_inbound_at: iso,
    opted_out_at: session?.opted_out_at ?? null,
    extended_at: session?.extended_at ?? null,
    // The flowchart of 23.12 (2026-12-24-x2-flow-state.sql): the free talk with Diva ([חדש 6]), a specific question
    // with Diva ([חדש 40]–[חדש 43]), and the unclear messages in a row ([חדש 25]).
    talk_diva_at: session?.talk_diva_at ?? null,
    talk_diva_sent_at: session?.talk_diva_sent_at ?? null,
    diva_question_at: session?.diva_question_at ?? null,
    diva_wait_at: session?.diva_wait_at ?? null,
    // The question itself, "כן, להמשיך בתהליך" ([חדש 42]: then "עניתי" sends nothing) and [חדש 43] sent (x2-followups.js).
    diva_question: session?.diva_question ?? null,
    diva_go_at: session?.diva_go_at ?? null,
    diva_still_at: session?.diva_still_at ?? null,
    unclear_count: session?.unclear_count ?? 0,
    ask_at: session?.ask_at ?? null, // "יש לי שאלה": a voice or a photo right after it is the question
    optout_ask_at: session?.optout_ask_at ?? null, // "הסר" asked, not answered yet: no reminders (24.12)
    rejoin_at: session?.rejoin_at ?? null, // back after a cancel or a refund: "להתחיל מחדש" tapped (24.12 16:18)
  };
  // Before 2026-12-24-x2-flow-state.sql runs, the new columns are missing and the whole upsert would fail: then the
  // row is saved again without them, so the opt-out, the code clock and the rest are always kept.
  const save = async () => {
    try { await store.saveSession(row); } catch (e) {
      console.error('[x2] session save failed:', e.message);
      if (!FLOW_COLUMNS.some((c) => String(e.message ?? '').includes(c))) return;
      const base = Object.fromEntries(Object.entries(row).filter(([k]) => !FLOW_COLUMNS.includes(k)));
      // "הסר" asked must not be lost with its column: the stop is kept in opted_out_at ("לא, להמשיך" clears both).
      if (row.optout_ask_at && !base.opted_out_at) base.opted_out_at = row.optout_ask_at;
      try { await store.saveSession(base); } catch (e2) { console.error('[x2] session save (without the flow columns) failed:', e2.message); }
    }
  };
  const codeGapOk = !row.last_code_at || now - Date.parse(row.last_code_at) >= CODE_GAP_MS;
  const who = `${name ?? 'ליד חדש'} (${phone})`;

  const codeFlow = async (first = null) => {
    let ran = false;
    const before = first && (async () => { if (ran) return; ran = true; await first(); });
    row.last_code_at = iso;
    await save(); // before the portal call: a parallel message sees the gap at once
    const r = await sendCode({ businessId, from, phone, name, pkg: row.pkg, campaign: row.campaign }, out, before);
    if (r === 'limited') await out.sendButtons({ to: from, text: X2_CODE_WAIT, buttons: RESEND_BUTTONS, businessId });
    if (r === 'failed') {
      await out.sendText({ to: from, text: X2_UNSURE, businessId });
      await out.notify('question', `ליזי לא הצליחה לשלוח קוד כניסה לשאלון ל${who}. אפשר לשלוח לו קוד מבוסטר ("ליד חדש מוואטסאפ").`);
    }
    return r;
  };

  // A tap on the three choices under Booster's "received, short" request update
  // (x2-request-choice.js): the choice goes to Booster, and the request goes on there.
  if (message?.context?.id && String(tap ?? '').startsWith('x2r:')) {
    const choice = deps.requestChoice ?? (await import('./x2-request-choice.js')).handleRequestChoice;
    let r = null;
    try { r = await choice({ businessId, from, contact: { name }, message }); } catch (e) {
      console.error('[x2] request choice failed:', e.message);
    }
    if (r?.handled) { await save(); return r.done; }
  }

  // Where the lead stopped ([חדש 39]): Booster's lead, read once per message.
  let leadRead = false;
  let leadNow = claim.lead ?? null;
  const readLead = async () => {
    if (leadRead || leadNow) return leadNow;
    leadRead = true;
    try { leadNow = await (deps.lookupLead ?? (await import('../booster-client.js')).lookupBoosterLeadByPhone)(from); } catch (e) {
      console.error('[x2] lead lookup failed:', e.message);
    }
    return leadNow;
  };
  const stageNow = async () => {
    const lead = await readLead();
    const place = placeOf(lead) === 'pay' ? 'pay' : (row.last_code_at || lead?.status === 'x2_filling') ? 'form' : 'start';
    return whereStopped({ place, business: lead?.business ?? null, missing: lead?.requiredMissing ?? null });
  };
  // welcome: a new contact whose very first message asked for Diva never got the welcome — on the way back it gets it.
  const backToStage = async (opening = false, welcome = false) => {
    const s = await stageNow();
    if (welcome && s.buttons === WELCOME_BUTTONS) {
      await out.sendButtons({ to: from, text: x2Welcome({ name }), buttons: WELCOME_BUTTONS, businessId });
      return;
    }
    await out.sendButtons({ to: from, text: opening ? `${REMIND_OPENING}\n${s.text}` : s.text, buttons: s.buttons, businessId });
  };

  // 0. "לא מעוניינים" / "הסר" before payment (Diva 24.12 09:27–09:28): Lizi asks first, and the reminders stop at once
  //    (optout_ask_at — x2-outbox.js and x2-followups.js read it), also when the lead does not answer.
  //    "כן, להפסיק" → the short ending, no more messages (opted_out_at), the lead marked in Booster by Lizi herself
  //    (Diva 03.12; only when Booster could not mark it is Diva told once). "לא, להמשיך" → back where the lead stopped,
  //    and the reminders come back. Already opted out: the ending again, nothing asked.
  //    A paying client never reaches here with "הסר" (x2-optout.js, in the gate).
  if (tap === 'x2:optout' || wantsOptOut(text)) {
    if (row.opted_out_at) {
      await save();
      await out.sendText({ to: from, text: X2_OPTED_OUT, businessId });
      return 'opt_out';
    }
    row.optout_ask_at = iso;
    await save();
    await out.sendButtons({ to: from, text: X2_OPTOUT_ASK, buttons: X2_OPTOUT_ASK_BUTTONS, businessId });
    return 'opt_out_ask';
  }
  if (tap === 'x2:optyes') {
    row.opted_out_at ??= iso;
    row.optout_ask_at = null;
    await save();
    await out.sendText({ to: from, text: X2_OPTED_OUT, businessId });
    // Always marked on "כן, להפסיק" (Booster's opt-out is idempotent): opted_out_at alone may be the stop kept before
    // the 24.12 columns exist, which Booster never heard of.
    const marked = await (deps.optOutLead ?? (await import('../booster-client.js')).optOutX2Lead)({ phone, at: row.opted_out_at });
    if (!marked?.ok) {
      console.error('[x2] booster opt-out failed:', marked?.error);
      await out.notify('question', `${who} ביקש/ה להפסיק לקבל הודעות (ענה/תה "כן, להפסיק"). ליזי אישרה לו/ה ועצרה את התזכורות, אבל לא הצליחה לסמן את זה בבוסטר. בבוסטר: בליד, "להסיר מההודעות". המחיקה נשארת במועד.`);
    }
    return 'opt_out';
  }
  if (tap === 'x2:optno') {
    row.optout_ask_at = null;
    row.opted_out_at = null; // "לא, להמשיך": the lead wants the messages (also when the stop was kept in opted_out_at)
    await save();
    await backToStage();
    return 'opt_out_kept';
  }

  // 0b. "להאריך ב-3 ימים" on the last purge warning: once per lead. Booster
  //     owns the purge date and the daily board, so Booster extends; Lizi
  //     keeps extended_at so the next last warning goes without the button
  //     (x2-outbox.js) and a second tap gets "already used".
  if (tap === X2_BUTTONS.extend.id) {
    const out2 = [X2_BUTTONS.today, X2_BUTTONS.later];
    if (row.extended_at) {
      await save();
      await out.sendButtons({ to: from, text: x2ExtendUsed({ link }), buttons: out2, businessId });
      return 'extend_used';
    }
    const r = await (deps.extendLead ?? (await import('../booster-client.js')).extendX2Lead)({ phone });
    if (r.ok || r.error === 'already_extended') {
      row.extended_at = iso;
      await save();
      if (r.ok) {
        await out.sendButtons({ to: from, text: x2Extended({ keepUntil: r.keepUntil, link }), buttons: [X2_BUTTONS.start, X2_BUTTONS.question], businessId });
        return 'extended';
      }
      await out.sendButtons({ to: from, text: x2ExtendUsed({ link }), buttons: out2, businessId });
      return 'extend_used';
    }
    console.error('[x2] extend failed:', r.error);
    await save();
    await out.sendText({ to: from, text: X2_UNSURE, businessId });
    await out.notify('question', `${who} לחץ/ה "להאריך ב-3 ימים" בהתראה האחרונה לפני המחיקה, וליזי לא הצליחה לרשום את ההארכה בבוסטר (${r.error}). ללקוח נאמר שתבדקי. אם מאריכים: בליד בבוסטר, ולכתוב לו/ה עד מתי.`);
    return 'extend_failed';
  }

  // 0c. "להתחיל מחדש בהמשך" on the last purge warning: a short confirmation
  //     and how to come back. Nothing changes: the purge stays on its day.
  if (tap === X2_BUTTONS.later.id) {
    await save();
    await out.sendText({ to: from, text: X2_LATER, businessId });
    return 'later';
  }

  // 0d. Booster says the lead PAID (any status from x2_paid on, or a paid_at) — also when the portal does not know the
  //     phone (a payment Diva marked by hand in Booster, 24.12 12:42): never the questionnaire, never a payment link, not
  //     for "היי", "שאלון", "לשלם", an old lead button or "השלמתי את התשלום". The site's real stage, in the approved
  //     status text. Booster cannot be read (or has no lead) while this session shows a confirmed payment
  //     (confirmed_at): not "unpaid" either — the approved "אבדוק עם דיוה" sentence and one line to Diva.
  //     After "לדבר עם דיוה" the free talk goes to her as before (section 2) — the guard waits for the way back.
  const talkingToDiva = row.talk_diva_at && now - Date.parse(row.talk_diva_at) < TALK_DIVA_HOURS * 3600 * 1000
    && !tap && !(x2 || wantsStart(text) || wantsResume(text) || asksForCode(text) || claimsPaid(text));
  if (!talkingToDiva && !(asksForDiva(text) || tap === 'x2q:diva' || menuId === 'x2q:diva')) {
    let paidLead = claim.lead ?? null;
    let readable = true;
    if (!paidLead) {
      try { paidLead = await (deps.lookupLead ?? (await import('../booster-client.js')).lookupBoosterLeadByPhone)(from); } catch (e) {
        readable = false;
        console.error('[x2] lead lookup failed (paid guard):', e.message);
      }
      if (readable) { leadRead = true; leadNow = paidLead; }
    }
    let isPaid = payingLead(paidLead);
    // Booster cannot be read and Lizi has no session (mismatch 24.12, bdown-sketches-nosess): the portal's own state of
    // the personal area — a paying stage there is a paying client (the site's status), never the welcome.
    if (!readable && !isPaid && !claim.session) {
      try {
        const st = await menus.expressState(from, now);
        if (st && st.source !== 'booster' && (st.stage ?? stageOf(st.status)) >= 3) { paidLead = { status: st.status, business: st.business_name ?? null }; isPaid = true; }
      } catch (e) { console.error('[x2] express state failed (Booster unreadable):', e.message); }
    }
    if (isPaid) {
      row.rejoin_at = null; // paying again: a later end is a new return
      let state = null;
      try { state = await menus.expressState(from, now); } catch (e) { console.error('[x2] express state failed:', e.message); }
      // The portal has no state for this phone (not a contact, or down): the answer comes from Booster's status, and Diva
      // gets one line (not on every message) — the portal should know a paying client.
      const portalState = Boolean(state && state.source !== 'booster' && (state.stage ?? stageOf(state.status)));
      if (!portalState) state = { status: paidLead.status };
      if (state.stage ?? stageOf(state.status)) {
        if (!portalState && !(row.last_unsure_at && now - Date.parse(row.last_unsure_at) < UNSURE_GAP_MS)) {
          row.last_unsure_at = iso;
          await out.notify('question', `${who} שילם/ה לפי בוסטר (${paidLead.status}) והפורטל לא מכיר אותו/ה כלקוח (או לא ענה). ליזי ענתה לו/ה את מצב האתר לפי בוסטר, בלי שאלון ובלי תשלום. כדאי לבדוק שהפורטל מכיר את הטלפון.`);
        }
        await save();
        await out.sendButtons({ to: from, text: paidStatusText(state, { business: paidLead.business ?? null, now }), buttons: [MENU_BUTTONS.request, MENU_BUTTONS.materials, MENU_BUTTONS.allGood], businessId });
        { const late = sketchesLateNotice({ from, who: who, state }, now); if (late) await out.notify('question', late); }
        return 'paid_status';
      }
    }
    if (isPaid || (!paidLead && claim.session?.confirmed_at)) {
      const recentUnsure = row.last_unsure_at && now - Date.parse(row.last_unsure_at) < UNSURE_GAP_MS;
      row.last_unsure_at = iso;
      await save();
      await out.sendText({ to: from, text: X2_UNSURE, businessId });
      if (!recentUnsure) await out.notify('question', `${who} שילם/ה (${isPaid ? `בבוסטר: ${paidLead.status}` : 'לפי הסיכום שליזי שמרה, ובוסטר לא נקרא'}) וכתב/ה לליזי ("${(text || message?.type || '').slice(0, 120)}"), וליזי לא מצאה את מצב האתר. ליזי לא שלחה שאלון או תשלום. כדאי לענות לו/ה בעצמך.`);
      return 'unsure';
    }
  }

  // 0e. Back after a cancel or a refund (Diva 24.12.2026 16:18): the subscription ended (REJOIN_STATUSES). Her message
  //     with "להתחיל מחדש" · "לדבר עם דיוה" — not the welcome, not the questionnaire. "להתחיל מחדש" → her second line,
  //     then the questionnaire link and a code (the answers are kept; the payment is for a NEW subscription, its date
  //     from today, no 30-day refund — Booster's part). Nothing of the old subscription counts as paid for the new one:
  //     the session's confirmed payment and cancel marks are cleared. "לדבר עם דיוה" → the handoff (section 2).
  //     The sketch line (Diva 18:29–18:30) only when Booster says it applies; Booster did not say → no line, Diva told.
  if (tap === 'x2j:restart') {
    const lead = await readLead();
    if (REJOIN_STATUSES.has(lead?.status) || row.rejoin_at) {
      row.rejoin_at = iso;
      row.confirmed_at = null;
      row.cancelled_at = null;
      row.created_at = iso;
      row.extended_at = null;
      row.welcome_sent_at = iso;
      row.unclear_count = 0;
      await save();
      await out.sendText({ to: from, text: X2_REJOIN_RESTART, businessId });
      if (!codeGapOk) {
        await out.sendButtons({ to: from, text: x2Resume({ link, newCode: false }), buttons: RESEND_BUTTONS, businessId });
        return 'rejoin_restart';
      }
      const r = await codeFlow(() => out.sendButtons({ to: from, text: x2Resume({ link, newCode: true }), buttons: RESEND_BUTTONS, businessId }));
      return r === 'sent' ? 'rejoin_restart' : r;
    }
  }
  if (tap !== 'x2j:diva' && !row.rejoin_at && !asksForDiva(text)) {
    const lead = await readLead();
    if (REJOIN_STATUSES.has(lead?.status)) {
      const line = rejoinSketchLine(lead, now);
      row.welcome_sent_at ??= iso;
      row.unclear_count = 0;
      await save();
      await out.sendButtons({ to: from, text: x2Rejoin({ sketchLine: line === true }), buttons: X2_REJOIN_BUTTONS, businessId });
      if (line === null && !(row.last_unsure_at && now - Date.parse(row.last_unsure_at) < UNSURE_GAP_MS)) {
        row.last_unsure_at = iso;
        await save();
        await out.notify('question', `${who} חזר/ה אחרי ${lead.status === 'x2_refund' ? 'החזר' : 'ביטול'} וקיבל/ה את הודעת החזרה (מנוי חדש, בלי החזר 30 יום). ליזי לא יודעת אם קיבל/ה סקיצות בשנה האחרונה${lead.siteKept ? ' — והאתר עוד שמור (סעיף 7.6)' : ''}, ולכן לא נכתבה שורת הסקיצה ב-99 ₪ + מע"מ. כדאי לבדוק ולעדכן אותו/ה.`);
      }
      return 'rejoin_ask';
    }
  }

  // 1. The first message: the welcome ([חדש 1]) with its two buttons — the link and the code come after
  //    "יאללה, מתחילים" ([חדש 30]).
  //    A tap of "יאללה, מתחילים" / "לשלוח קוד חדש" on an old welcome (a deleted draft) is the start itself: below.
  //    "נציג" / a wish to talk to Diva as the very first message (Duet 25.12 11:25; the flowchart: '"נציג" מזוהה תמיד'):
  //    not the welcome — the handoff of section 2. welcome_sent_at is the same moment as talk_diva_at, so "לחזור לתהליך"
  //    knows the welcome never went out (1b): a known lead goes back where it stopped, a new contact gets the welcome.
  if (!row.welcome_sent_at && !tap && asksForDiva(text)) row.welcome_sent_at = iso;
  if (!row.welcome_sent_at && tap !== 'x2:start' && tap !== 'x2:code') {
    // Booster already has this lead in the questionnaire or after it (mismatch 24.12: a session lost or never kept, a
    // lead who stopped mid-way writing for the first time here): where the lead stopped, with that stage's buttons —
    // never the welcome again. A plain new contact (x2_contacted, no answers yet) gets the welcome.
    const known = !x2 ? await readLead() : null;
    // A question (or a voice note) as the very first message (matrix R4, 24.12): the opening goes out as always, and the
    // question reaches Diva — kept on the lead in Booster, else Lizi's own line to her. Nothing new is said to the client.
    const firstQuestion = async () => {
      const voice = !tap && !String(text ?? '').trim() && message?.type === 'audio';
      if (!voice && (tap || !isQuestion(text) || claimsPaid(text))) return;
      const question = voice ? '(הקלטה בוואטסאפ, בהודעה הראשונה)' : text.slice(0, 300);
      let kept = null;
      try { kept = await (deps.questionLead ?? (await import('../booster-client.js')).questionX2Lead)({ phone, text: question, messageId: message?.id ?? null }); } catch (e) {
        kept = { ok: false, error: e.message };
      }
      if (!kept?.ok) await out.notify('question', `${who} כתב/ה לליזי בהודעה הראשונה ${voice ? question : `שאלה: "${question}"`}. ליזי שלחה את הודעת הפתיחה ולא ענתה על השאלה, ולכן כדאי לענות לו/ה בעצמך.`);
    };
    if (known && ['x2_filling', 'x2_materials_done', 'x2_checkout'].includes(known.status)) {
      row.welcome_sent_at = iso;
      await save();
      await backToStage(true);
      await firstQuestion();
      return 'remind';
    }
    row.welcome_sent_at = iso;
    await save();
    await out.sendButtons({ to: from, text: x2Welcome({ name }), buttons: WELCOME_BUTTONS, businessId });
    await firstQuestion();
    return 'welcome';
  }
  row.welcome_sent_at ??= iso;

  const clearTalk = () => { row.talk_diva_at = null; row.talk_diva_sent_at = null; };

  // 1b. Back to the process: "לחזור לתהליך" ([חדש 6]), "להמשיך בתהליך" ([חדש 5]), "כן, להמשיך בתהליך" ([חדש 40]).
  if (tap === 'x2d:back' || tap === 'x2q:back' || tap === 'x2k:go') {
    const noWelcomeYet = Boolean(row.talk_diva_at) && Date.parse(row.talk_diva_at) === Date.parse(row.welcome_sent_at);
    clearTalk();
    row.diva_wait_at = null;
    if (tap === 'x2k:go' && row.diva_question_at) row.diva_go_at = iso;
    row.unclear_count = 0;
    await save();
    await backToStage(false, noWelcomeYet);
    return 'back';
  }
  // 1c. "לא, קודם תשובה מדיוה" ([חדש 41]): no reminders while Diva's answer is waited for (x2-outbox.js reads diva_wait_at).
  if (tap === 'x2k:wait') {
    row.diva_wait_at = iso;
    row.diva_go_at = null;
    await save();
    await out.sendText({ to: from, text: X2_DIVA_WAIT, businessId });
    return 'diva_wait';
  }

  // 2. An explicit wish to talk to Diva, or "לדבר עם דיוה" from the list ([חדש 6]): the first message after it goes to
  //    her, then Lizi is quiet until "לחזור לתהליך" (or a day later).
  if (asksForDiva(text) || tap === 'x2q:diva' || menuId === 'x2q:diva' || tap === 'x2j:diva') {
    row.talk_diva_at = iso;
    row.talk_diva_sent_at = null;
    row.unclear_count = 0;
    await save();
    await out.sendButtons({ to: from, text: X2_TALK_DIVA, buttons: X2_TALK_DIVA_BUTTONS, businessId });
    await out.notify('contact', `${who} מבקש/ת לדבר איתך${tap ? '' : `. ההודעה: "${text.slice(0, 300)}"`}`);
    return 'handoff';
  }
  // The way back into the process ends the free talk too: the site's message, a code, "להמשיך", "שילמתי".
  const backInWords = x2 || wantsStart(text) || wantsResume(text) || asksForCode(text) || claimsPaid(text);
  const talking = row.talk_diva_at && now - Date.parse(row.talk_diva_at) < TALK_DIVA_HOURS * 3600 * 1000;
  if (talking && backInWords) clearTalk();
  if (talking && !tap && !backInWords) {
    const first = !row.talk_diva_sent_at;
    if (first) {
      row.talk_diva_sent_at = iso;
      await out.notify('contact', `${who} כתב/ה לך (אחרי "לדבר עם דיוה"): "${(text || `(${message?.type ?? 'הודעה'})`).slice(0, 300)}"`);
    }
    await save();
    return first ? 'diva_talk' : 'quiet';
  }

  // 3. "יש לי שאלה" / "עוד שאלה": the list of the questions ([חדש 4]).
  if (tap === 'x2:question' || menuId === 'x2m:question' || tap === 'x2q:more') {
    row.unclear_count = 0;
    row.ask_at = iso;
    await save();
    await out.sendList({ to: from, text: X2_QUESTIONS_ASK, button: X2_QUESTIONS_BUTTON, rows: X2_QUESTION_ROWS, businessId });
    return 'ask';
  }

  // 3b. "הכל עובד" under the link: a short closing line.
  if (tap === 'x2:ok') {
    await save();
    await out.sendText({ to: from, text: X2_ALL_GOOD, businessId });
    return 'all_good';
  }

  // 3c. "השלמתי את התשלום" / "שילמתי" (Diva 22.12): Booster decides, never the client's words. Paid there → the
  //     site's status, as for a returning paid lead. Not yet → Diva's "אני בודקת" sentence, and x2-paycheck.js checks
  //     again quietly at 1 and 3 minutes (pay_claim_at): paid → Booster's "התשלום התקבל"; still not at 5 minutes →
  //     [חדש 8]. Booster could not be read at all → [חדש 10] "הבדיקה מתעכבת" instead (never "לא נקלט"), same checks.
  let claimBack = false; // "שילמתי" from a lead still in the questionnaire: the way back below (section 4)
  if (!tap && claimsPaid(text)) {
    let paid = placeOf(claim.lead ?? null) === 'paid';
    let unreadable = false;
    let seen = null;
    try {
      const bc = await import('../booster-client.js');
      ({ paid, lead: seen } = await checkPaidNow(from, { payCheck: deps.payCheck ?? bc.payCheckX2Lead, lookupLead: deps.lookupLead ?? bc.lookupBoosterLeadByPhone }));
    } catch (e) {
      console.error('[x2] lead lookup failed:', e.message);
      unreadable = !paid;
    }
    if (paid) {
      await save();
      let state = null;
      try { state = await menus.expressState(from, now); } catch (e) { console.error('[x2] express state failed:', e.message); }
      if (state && (state.stage ?? stageOf(state.status))) {
        await out.sendButtons({ to: from, text: paidStatusText(state, { business: claim.lead?.business ?? null, now }), buttons: [MENU_BUTTONS.request, MENU_BUTTONS.materials, MENU_BUTTONS.allGood], businessId });
        { const late = sketchesLateNotice({ from, who: who, state }, now); if (late) await out.notify('question', late); }
        return 'paid_status';
      }
    }
    // Not paid, and the lead never reached the payment (no payment link, no claim yet, the questionnaire not complete
    // in Booster — tester x2-48~3): no payment check — back where the lead stopped, in the approved wording. A lead
    // Booster knows → the questionnaire link and a code, as "לא הצלחתי לשלם" (it opens on the screen the lead stopped
    // at, and its summary leads to the payment); a lead Booster does not know yet → the stage ("עצרנו לפני השאלון").
    if (!paid && !unreadable && !session?.pay_link_at && !session?.pay_left_at && !session?.pay_claim_at
      && !COMPLETE_STATUSES.has(seen?.status) && !COMPLETE_STATUSES.has(claim.lead?.status)) {
      const lead = claim.lead ?? await readLead();
      if (!COMPLETE_STATUSES.has(lead?.status) && placeOf(lead) !== 'pay') {
        if (lead?.status) claimBack = true;
        else {
          row.unclear_count = 0;
          await save();
          await backToStage();
          return 'back';
        }
      }
    }
    if (!claimBack) {
      // Not paid in Booster (or no state to show): the check, once per claim; a second message keeps the first clock.
      row.pay_claim_at = session?.pay_claim_at ?? iso;
      if (session?.pay_link_at) row.pay_link_at = null; // the claim answers from here: no [חדש 11] on top of [חדש 8]
      await save();
      await out.sendText({ to: from, text: unreadable ? X2_PAY_CHECK_SLOW : X2_PAY_CHECKING, businessId });
      return unreadable ? 'pay_check_slow' : 'pay_checking';
    }
  }

  // 3d. "כבר שילמתי" under [חדש 8] / [חדש 11] → [חדש 9]: no second payment; Diva checks it. Never marked paid here —
  //     the summary comes with Booster's "התשלום התקבל" once the payment is in.
  if (tap === 'x2:paidclaim') {
    // No [חדש 11] after it, ever: a reminder to pay would invite a second payment while Diva checks.
    row.pay_link_at = null;
    row.pay_left_at = session?.pay_left_at ?? iso;
    await save();
    await out.sendText({ to: from, text: X2_PAY_ALREADY_PAID, businessId });
    await out.notify('question', `${who} לחץ/ה "כבר שילמתי": ליזי לא מצאה את התשלום בבוסטר אחרי כמה בדיקות. ללקוח נאמר שאין צורך לשלם שוב ושהעברת לבדיקה. כדאי לבדוק במורנינג, ואם התשלום שם, לסמן אותו בליד (הסיכום יוצא לבד).`);
    return 'paid_claim';
  }

  // 4. The code again: an X2 code, "קוד", "לשלוח קוד חדש", "כן, לשלוח קישור", "מתחילים" after the code expired, or a
  //    lead coming back ("אשמח להתחיל את השאלון", "להמשיך", "לשלם"…) — by where the lead stopped (placeOf).
  const lastCodeLive = row.last_code_at && now - Date.parse(row.last_code_at) < CODE_TTL_MS;
  const explicitCode = tap === 'x2:code' || tap === 'x2:paylink' || tap === X2_BUTTONS.fixAnswer.id || asksForCode(text);
  const comesBack = menuId === 'x2m:resume' || x2 || wantsStart(text) || (!tap && wantsResume(text)) || claimBack;
  const wantsCode = explicitCode || comesBack || (tap === 'x2:start' && !lastCodeLive);
  if (tap === 'x2:start' && lastCodeLive) {
    await save();
    await out.sendButtons({ to: from, text: x2Resume({ link, newCode: false }), buttons: RESEND_BUTTONS, businessId });
    return 'resume';
  }
  if (comesBack && !explicitCode && !wantsEdit(text)) {
    let lead = claim.lead ?? null;
    if (!lead) {
      try { lead = await (deps.lookupLead ?? (await import('../booster-client.js')).lookupBoosterLeadByPhone)(from); } catch (e) {
        console.error('[x2] lead lookup failed:', e.message);
      }
    }
    const place = placeOf(lead);
    if (place === 'pay') {
      await save();
      const t = X2_FREE_TEXT.x2_materials_done({ name, business: lead.business, price: lead.price });
      await out.sendButtons({ to: from, text: t, buttons: X2_PAY_READY_BUTTONS, businessId });
      return 'pay_ready';
    }
    if (place === 'paid') {
      await save();
      let state = null;
      try { state = await menus.expressState(from, now); } catch (e) { console.error('[x2] express state failed:', e.message); }
      if (state && (state.stage ?? stageOf(state.status))) {
        await out.sendButtons({ to: from, text: paidStatusText(state, { business: lead?.business ?? null, now }), buttons: [MENU_BUTTONS.request, MENU_BUTTONS.materials, MENU_BUTTONS.allGood], businessId });
        { const late = sketchesLateNotice({ from, who: who, state }, now); if (late) await out.notify('question', late); }
        return 'status';
      }
      await out.sendButtons({ to: from, text: X2_UNKNOWN_MSG, buttons: X2_UNKNOWN_BUTTONS, businessId });
      await out.notify('question', `${who} שילם/ה וחזר/ה לליזי ("${text.slice(0, 120)}"), וליזי לא מצאה את מצב האתר. כדאי לענות לו/ה בעצמך.`);
      return 'unsure';
    }
    // The draft was deleted: a new start in the questionnaire (the portal opens a new draft) — the link and a code
    // below, under the same one-a-minute guard, and a new 30 days here.
    if (place === 'purged') { row.created_at = iso; row.extended_at = null; }
  }
  if (wantsCode) {
    // A code is already on its way. A second TAP inside the minute (buttons 24.12: no answer at all) → the link with
    // the approved "the code is in the previous message", no second code; typed messages in a burst stay quiet.
    if (!codeGapOk) {
      await save();
      if (!tap) return 'quiet';
      await out.sendButtons({ to: from, text: x2Resume({ link, newCode: false }), buttons: RESEND_BUTTONS, businessId });
      return 'resume';
    }
    // "כן, לשלוח קישור" → [חדש 3] (the link opens the summary, and from there the payment); anything else → [חדש 30].
    const t = tap === 'x2:paylink' ? x2PayLink({ link }) : x2Resume({ link, newCode: true });
    row.unclear_count = 0;
    // [חדש 11]: the payment link went out — half an hour without a payment, one reminder (x2-paycheck.js). Once only.
    if (tap === 'x2:paylink' && !session?.pay_left_at) row.pay_link_at = iso;
    const r = await codeFlow(() => out.sendButtons({ to: from, text: t, buttons: RESEND_BUTTONS, businessId }));
    return r === 'sent' ? 'code' : r;
  }

  // 3a. A question: a row of the list, or the client's own words. One the list answers (LIZI_X2_FAQ=on, the answers
  //     are not approved yet) → the answer and [חדש 5]; anything else → Diva ([חדש 40]), and the client chooses.
  const rowId = message?.interactive?.list_reply?.id ?? null;
  const media = !tap && !rowId && !String(text ?? '').trim() && ['audio', 'image', 'document', 'video'].includes(message?.type);
  const afterAsk = row.ask_at && now - Date.parse(row.ask_at) < UNSURE_GAP_MS;
  const topic = rowId && X2_QUESTION_ANSWERS[rowId] ? rowId
    : (!tap && !rowId && isQuestion(text) && !claimsPaid(text)) ? (faqTopic(text) ?? 'specific')
      : (media && afterAsk) ? 'specific' : null;
  if (topic) {
    row.unclear_count = 0;
    row.ask_at = null;
    const answer = topic !== 'specific' && faqOn(deps.env ?? process.env) ? X2_QUESTION_ANSWERS[topic]({ price: (await readLead())?.price }) : null;
    if (answer && rowId) { // a row of the list: the answer, then "להמשיך בתהליך" · "עוד שאלה" ([חדש 5])
      await save();
      await out.sendButtons({ to: from, text: answer, buttons: X2_QUESTION_AFTER_BUTTONS, businessId });
      return 'answer';
    }
    if (answer) { // the client's own words: the answer, then where we stopped (flowchart rules)
      await save();
      const s = await stageNow();
      await out.sendButtons({ to: from, text: `${answer}\n${s.text}`, buttons: s.buttons, businessId });
      return 'answer';
    }
    const question = rowId ? `${message?.interactive?.list_reply?.title ?? ''} (מרשימת השאלות)`
      : media ? `(${message.type === 'audio' ? 'הקלטה' : 'קובץ'} בוואטסאפ, אחרי "יש לי שאלה")` : text.slice(0, 300);
    row.diva_question_at = iso;
    row.diva_wait_at = null;
    row.diva_question = question;
    row.diva_go_at = null;
    row.diva_still_at = null;
    await save();
    await out.sendButtons({ to: from, text: X2_DIVA_QUESTION, buttons: X2_DIVA_QUESTION_BUTTONS, businessId });
    // Booster keeps the question on the lead with "עניתי" and sends Diva its own line (2931ce9b); it did not → Lizi's line.
    let kept = null;
    try { kept = await (deps.questionLead ?? (await import('../booster-client.js')).questionX2Lead)({ phone, text: question, messageId: message?.id ?? null }); } catch (e) {
      kept = { ok: false, error: e.message };
    }
    if (!kept?.ok) {
      const asked = rowId || media ? question : `"${question}"`;
      await out.notify('question', `${who} שאל/ה את ליזי שאלה שמחכה לתשובה שלך: ${asked}. ליזי אמרה שהעברת לך, ושאלה אם להמשיך בינתיים.`);
    }
    return 'diva_question';
  }

  // 5. The menus (E2, LIZI_X2_MENUS=on): a menu tap, "תפריט", or a message
  //    with nothing in it → the menu or its fixed answer.
  if (menusOn && menus.isWriteTap(menuId)) {
    // "כן, אוסיף" / "כן, אכתוב" (old messages): the next message goes to Diva as it is (unclear_count -1 marks it).
    row.last_unsure_at = iso;
    row.unclear_count = -1;
    await save();
    await out.sendText({ to: from, text: X2_WRITE_PROMPT, businessId });
    return 'write';
  }
  // A message with nothing in it is not a menu request any more (flowchart 23.12: "כל טקסט אחר: תזכורת").
  if (menusOn && (menuId || menus.wantsMenu(text))) {
    const done = await menus.handlePrepaidMenu({
      businessId, from, text, tap: menuId, who, name, link,
      lookupLead: deps.lookupLead,
    }, out);
    if (done) { await save(); return done; }
  }

  // 6. Anything else ([חדש 39], [חדש 25]): where the lead stopped, with that stage's buttons — no line to Diva. The
  //    second unclear message in 30 minutes: "כדי שלא ניתקע"; from the third, Diva gets a line too. The message after
  //    an old "כן, אוסיף" / "כן, אכתוב" goes to Diva, with the approved short thanks (tester 4b #2).
  const recent = row.last_unsure_at && now - Date.parse(row.last_unsure_at) < UNSURE_GAP_MS;
  const what = (text || `(${message?.type ?? 'הודעה'})`).slice(0, 300);
  // Several messages in a row (flowchart 23.12, x2-119): the reminder just sent answers them all — no second one, and
  // it is not a second unclear message ([חדש 25] is for one written after the reminder was read).
  // Text only: a voice note or a photo right after still gets its answer.
  if (message?.type === 'text' && recent && row.unclear_count > 0 && now - Date.parse(row.last_unsure_at) < BURST_MS) return 'burst';
  if (recent && row.unclear_count === -1) {
    row.unclear_count = 0;
    await save();
    await out.sendText({ to: from, text: SKETCH_FAILED, businessId });
    await out.notify('question', `${who} כתב/ה לליזי בזמן מילוי השאלון, אחרי "כן, אוסיף": "${what}"`);
    return 'unsure';
  }
  row.unclear_count = recent ? Math.max(0, row.unclear_count ?? 0) + 1 : 1;
  row.last_unsure_at = iso;
  await save();
  const s = await stageNow();
  if (row.unclear_count === 1) {
    await out.sendButtons({ to: from, text: `${REMIND_OPENING}\n${s.text}`, buttons: s.buttons, businessId });
    return 'remind';
  }
  await out.sendButtons({ to: from, text: X2_STUCK, buttons: [s.buttons[0], X2_BUTTONS.question, X2_STUCK_DIVA], businessId });
  if (row.unclear_count >= 3) {
    await out.notify('question', `${who} כתב/ה לליזי ${row.unclear_count} הודעות ברצף שליזי לא הבינה, לפני המנוי. האחרונה: "${what}"`);
  }
  return 'stuck';
}
