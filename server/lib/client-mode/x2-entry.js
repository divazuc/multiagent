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
  x2Welcome, x2Resume, X2_CODE_WAIT, X2_ASK, X2_UNSURE, X2_HANDOFF_DIVA,
  X2_UNKNOWN_MSG, X2_UNKNOWN_BUTTONS, X2_HUMAN_MSG, X2_HUMAN_BUTTONS, X2_WRITE_PROMPT, X2_OPTED_OUT,
  WELCOME_BUTTONS, RESEND_BUTTONS, X2_PAY_READY_BUTTONS, x2Extended, x2ExtendUsed, X2_BUTTONS, X2_LATER, X2_ALL_GOOD,
  X2_FREE_TEXT, MENU_BUTTONS, stageOf, paidStatusText, X2_PAY_CHECKING, claimsPaid,
} from './x2-texts.js';

export const CODE_GAP_MS = 60 * 1000;           // at most one code request a minute
export const CODE_TTL_MS = 10 * 60 * 1000;      // the template says 10 minutes
export const UNSURE_GAP_MS = 30 * 60 * 1000;    // the "not sure" sentence once in 30 minutes
export const SESSION_DAYS = 30;                 // a lead is purged on day 30 (spec §9)
export const EXTEND_DAYS = 3;                   // the one extension before the purge (decisions 02.12)
export const DEFAULT_QUESTIONNAIRE_URL = 'https://divazuc.com/express/questionnaire';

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

export const asksForCode = (text) => /קוד/.test(String(text ?? ''));
// The site's order button again from a lead who already got the welcome
// ("היי, אני רוצה להתחיל אתר בחבילות אקספרס"): the link and a new code, never the "not sure" sentence.
export const wantsStart = (text) => /להתחיל אתר|רוצ\S* להתחיל/.test(String(text ?? ''));
// A lead who comes back (Diva 22.12): the site's questionnaire button ("היי ליזי, אשמח להתחיל את השאלון של חבילות
// אקספרס") and close wordings — continue, back to the questionnaire, pay, a payment link, update an answer. Never a
// question about price, refund, cancelling or "when": those keep their own answers.
const RESUME_RE = /שאלון|להמשיך|ממשיכ|נמשיך|להתחיל|מתחיל|לחזור|לשלם|משלמ|תשלום|קישור|לינק/;
const EDIT_RE = /(?:לעדכן|לשנות|לתקן|לערוך)[\s\S]*(?:תשוב|שאלון|פרט)/;
const NOT_RESUME_RE = /כמה|מחיר|עלות|החזר|לבטל|ביטול|מתי|מע"?מ/;
export const wantsResume = (text) => {
  const t = String(text ?? '');
  return (RESUME_RE.test(t) || EDIT_RE.test(t)) && !NOT_RESUME_RE.test(t);
};
// "לעדכן תשובה בשאלון" before paying: always the link and a code — the answers are kept, the questionnaire opens on
// its summary, and from there any screen can be changed.
export const wantsEdit = (text) => EDIT_RE.test(String(text ?? '')) && !NOT_RESUME_RE.test(String(text ?? ''));

// Booster statuses after payment (stage 3 on): Lizi answers with the site's status, never the questionnaire.
const PAID_STATUSES = new Set(['x2_paid', 'x2_sketching', 'x2_sketch_review', 'x2_sketches_sent', 'x2_revisions', 'x2_building', 'x2_live']);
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
// Only an explicit wish to talk to Diva herself (decisions 01.12: never offered).
export const asksForDiva = (text) => {
  const t = String(text ?? '');
  return /דיוה/.test(t) && /(לדבר|לשוחח|שיחה|תתקשר|שתתקשר|להתקשר|תחזור|שתחזור|תיצור קשר|שתיצור)/.test(t);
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
async function sendCode({ businessId, from, phone, name, pkg, campaign }, out) {
  try {
    const r = await (deps.requestCode ?? requestCode)({ phone, name, pkg, campaign });
    if (r.limited) return 'limited';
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
  };
  const save = async () => { try { await store.saveSession(row); } catch (e) { console.error('[x2] session save failed:', e.message); } };
  const codeGapOk = !row.last_code_at || now - Date.parse(row.last_code_at) >= CODE_GAP_MS;
  const who = `${name ?? 'ליד חדש'} (${phone})`;

  const codeFlow = async () => {
    row.last_code_at = iso;
    await save(); // before the portal call: a parallel message sees the gap at once
    const r = await sendCode({ businessId, from, phone, name, pkg: row.pkg, campaign: row.campaign }, out);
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

  // 0. "לא מעוניינים" / "הסר": a short confirmation, no more reminders from
  //    Lizi (x2-outbox.js reads opted_out_at), and the lead marked in Booster
  //    by Lizi herself (Diva 03.12). Only when Booster could not mark it is
  //    Diva told once — in Booster when its notifications are on — to do it.
  if (tap === 'x2:optout' || wantsOptOut(text)) {
    const first = !row.opted_out_at;
    if (first) row.opted_out_at = iso;
    await save();
    await out.sendText({ to: from, text: X2_OPTED_OUT, businessId });
    const marked = first
      ? await (deps.optOutLead ?? (await import('../booster-client.js')).optOutX2Lead)({ phone, at: iso })
      : null;
    if (first && !marked?.ok) {
      console.error('[x2] booster opt-out failed:', marked?.error);
      await out.notify('question', `${who} ביקש/ה להפסיק לקבל הודעות ("${(text || 'לא מעוניינים').slice(0, 60)}"). ליזי אישרה לו/ה ועצרה את התזכורות, אבל לא הצליחה לסמן את זה בבוסטר. בבוסטר: בליד, "להסיר מההודעות". המחיקה נשארת במועד.`);
    }
    return 'opt_out';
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

  // 1. The first message: the welcome, then the code.
  if (!row.welcome_sent_at) {
    row.welcome_sent_at = iso;
    await save();
    await out.sendButtons({ to: from, text: x2Welcome({ name, link }), buttons: WELCOME_BUTTONS, businessId });
    if (asksForDiva(text)) {
      await out.notify('contact', `${who} פנה לליזי וביקש לדבר איתך. ההודעה: "${text.slice(0, 300)}"`);
    }
    await codeFlow();
    return 'welcome';
  }

  // 2. An explicit wish to talk to Diva.
  if (asksForDiva(text)) {
    await save();
    if (menusOn) await out.sendButtons({ to: from, text: X2_HUMAN_MSG, buttons: X2_HUMAN_BUTTONS, businessId });
    else await out.sendText({ to: from, text: X2_HANDOFF_DIVA, businessId });
    await out.notify('contact', `${who} מבקש שתיצרי איתו קשר. ההודעה: "${text.slice(0, 300)}"`);
    return 'handoff';
  }

  // 3. "יש לי שאלה"
  if (tap === 'x2:question' || menuId === 'x2m:question') {
    await save();
    await out.sendText({ to: from, text: X2_ASK, businessId });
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
  //     again every 2 minutes (pay_claim_at): paid → Booster's "התשלום התקבל"; still not after 10 minutes → the link again.
  if (!tap && claimsPaid(text)) {
    let paid = placeOf(claim.lead ?? null) === 'paid';
    try {
      const bc = await import('../booster-client.js');
      paid = (await checkPaidNow(from, { payCheck: deps.payCheck ?? bc.payCheckX2Lead, lookupLead: deps.lookupLead ?? bc.lookupBoosterLeadByPhone })).paid;
    } catch (e) {
      console.error('[x2] lead lookup failed:', e.message);
    }
    if (paid) {
      await save();
      let state = null;
      try { state = await menus.expressState(from, now); } catch (e) { console.error('[x2] express state failed:', e.message); }
      if (state && (state.stage ?? stageOf(state.status))) {
        await out.sendButtons({ to: from, text: paidStatusText(state), buttons: [MENU_BUTTONS.request, MENU_BUTTONS.materials, MENU_BUTTONS.allGood], businessId });
        return 'paid_status';
      }
    }
    // Not paid in Booster (or no state to show): the check, once per claim; a second message keeps the first clock.
    row.pay_claim_at = session?.pay_claim_at ?? iso;
    await save();
    await out.sendText({ to: from, text: X2_PAY_CHECKING, businessId });
    return 'pay_checking';
  }

  // 4. The code again: an X2 code, "קוד", "לשלוח קוד חדש", "כן, לשלוח קישור", "מתחילים" after the code expired, or a
  //    lead coming back ("אשמח להתחיל את השאלון", "להמשיך", "לשלם"…) — by where the lead stopped (placeOf).
  const lastCodeLive = row.last_code_at && now - Date.parse(row.last_code_at) < CODE_TTL_MS;
  const explicitCode = tap === 'x2:code' || tap === 'x2:paylink' || tap === X2_BUTTONS.fixAnswer.id || asksForCode(text);
  const comesBack = menuId === 'x2m:resume' || x2 || wantsStart(text) || (!tap && wantsResume(text));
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
        await out.sendButtons({ to: from, text: paidStatusText(state), buttons: [MENU_BUTTONS.request, MENU_BUTTONS.materials, MENU_BUTTONS.allGood], businessId });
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
    if (!codeGapOk) { await save(); return 'quiet'; } // a code is already on its way
    await out.sendButtons({ to: from, text: x2Resume({ link, newCode: true }), buttons: RESEND_BUTTONS, businessId });
    const r = await codeFlow();
    return r === 'sent' ? 'code' : r;
  }

  // 5. The menus (E2, LIZI_X2_MENUS=on): a menu tap, "תפריט", or a message
  //    with nothing in it → the menu or its fixed answer.
  if (menusOn && menus.isWriteTap(menuId)) {
    // "כן, אוסיף" / "כן, אכתוב": the next message goes to Diva without the sentence again.
    row.last_unsure_at = iso;
    await save();
    await out.sendText({ to: from, text: X2_WRITE_PROMPT, businessId });
    return 'write';
  }
  if (menusOn) {
    const done = await menus.handlePrepaidMenu({
      businessId, from, text, tap: menuId, who, name, link,
      lookupLead: deps.lookupLead,
    }, out);
    if (done) { await save(); return done; }
  }

  // 6. Anything else: Diva's "not sure" sentence (once in 30 minutes) and a line to her.
  const said = row.last_unsure_at && now - Date.parse(row.last_unsure_at) < UNSURE_GAP_MS;
  if (!said) row.last_unsure_at = iso;
  await save();
  if (!said && menusOn) await out.sendButtons({ to: from, text: X2_UNKNOWN_MSG, buttons: X2_UNKNOWN_BUTTONS, businessId });
  else if (!said) await out.sendText({ to: from, text: X2_UNSURE, businessId });
  // A second message within the 30 minutes, or the message after "כן, אכתוב" / "כן, אוסיף" (tester 4b #2): the
  // client is never left with nothing — the approved short thanks, and the line to Diva below.
  else await out.sendText({ to: from, text: SKETCH_FAILED, businessId });
  await out.notify('question', `${who} כתב לליזי בזמן מילוי השאלון, וליזי לא ידעה לענות: "${(text || `(${message?.type ?? 'הודעה'})`).slice(0, 300)}"`);
  return 'unsure';
}
