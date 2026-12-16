// Booster (divaz_booster) module. The OLD express flow (quote link, payment
// screenshot, "סיימתי") is gone from Booster (12.2026, archive/express-v1), so
// its actions and prompt text were removed here. What stays: the sender's
// Booster lead (by-ref lookup, still alive) steers the model — the client's
// known name, the one-meeting rule and the in-chat meeting at awaiting_meeting
// — and an extra-meeting request goes to the callback escalation.
//
// No OAuth, no per-business secrets: auth to the booster is a single shared
// bearer token read from env inside booster-client.js.
import { z } from 'zod';
import * as boosterClientReal from '../booster-client.js';
import { realLeadName } from '../booster-client.js';
import { hebDateDMY } from '../heb-date.js';

// Test seam — same convention as booster-webhook.js's _setSendForTest:
// production always uses the real HTTP client; tests inject a stub so
// success/idempotent/not-found paths can be asserted without a network call.
let boosterClient = boosterClientReal;
export function _setBoosterClientForTest(fake) { boosterClient = fake ?? boosterClientReal; }

// Relay seam — the callback escalation goes through lib/relay's
// raiseEscalation (lazy import, same discipline as conversation.js: the relay
// pulls in supabase-touching modules that tests must never load).
let relayRaise = null;
export function _setRelayForTest(fn) { relayRaise = fn; }
async function raiseRelay(args) {
  const raise = relayRaise ?? (await import('../relay/index.js')).raiseEscalation;
  return raise(args);
}

const settingsSchema = z.object({}).passthrough();

const HEB_DAY_NAMES = ['יום ראשון', 'יום שני', 'יום שלישי', 'יום רביעי', 'יום חמישי', 'יום שישי', 'שבת'];

// ── Status-aware context (T4) ────────────────────────────────────────────────

// Pinned copy: the one line the client gets after a callback request.
const CALLBACK_REPLY = 'דיוה תחזור אליך בהקדם 🙂';

// Any known express lead: one characterization meeting per order (handoff §2)
// — an extra-meeting request routes to Diva, never to the calendar.
const EXPRESS_RULE = `## לקוח מסלול אקספרס — כלל פגישת אפיון אחת
ללקוח הזה יש הזמנה במסלול האקספרס, הכוללת פגישת אפיון אחת בלבד. אם הלקוח מבקש שיחה או פגישה נוספת מעבר לפגישת האפיון של ההזמנה — אל תתאם/י ביומן ואל תבטיח/י מועד; הוסף/י בסוף התשובה שורה נפרדת בפורמט המדויק:
<<ACTION:booster.request_callback{}>>
המערכת מעדכנת את דיוה, והלקוח מקבל מענה קבוע מיד אחרי השורה הזאת.`;

const STAGE_GUIDANCE = {
  awaiting_meeting: `הלקוח חתם על ההצעה והשלב הנוכחי שלו הוא פגישת האפיון עם דיוה — תיאום פגישת האפיון כאן בצ'אט הוא הזרימה הרגילה: הצע/י מועדים אמיתיים מתוך מודול תיאום הפגישות וקבע/י דרכו. אל תשלח/י שוב את קישור ההצעה, ואל תדון/י בסכומים — פרטי ההמשך יגיעו מדיוה אחרי הפגישה.`,
};

// 60s cache per sender: one booster round-trip per conversation turn burst,
// and one more a minute later. Bounded like the webhook's dedup Set.
//
// KNOWN LIMITATION (accepted for v1, noted in review): the key is the phone
// alone, not (business_id, phone). The booster is Diva's tenant only and its
// leads are global to the booster anyway, so today every hit is the same
// answer — but if a second tenant ever enables this module, a sender who talks
// to both would share one cache entry. Key it on the business too at that
// point.
const STATUS_TTL_MS = 60_000;
// Stale-while-error horizon (owner E2E 2026-08-29): a lookup that fails must not
// erase what we already knew about the client mid-conversation — a signed lead
// was asked for her name. Within this window the last fetched lead still drives
// the context; beyond it we admit we do not know.
const STATUS_STALE_OK_MS = 24 * 60 * 60_000;
const statusCache = new Map(); // session_id -> { at, lead }
export function _clearStatusCacheForTest() { statusCache.clear(); }
export function _seedStatusCacheForTest(sessionId, lead, at = Date.now()) { statusCache.set(sessionId, { at, lead }); }

function rememberLead(sessionId, lead) {
  statusCache.set(sessionId, { at: Date.now(), lead });
  if (statusCache.size > 500) statusCache.delete(statusCache.keys().next().value);
}

async function leadForSession(sessionId) {
  const hit = statusCache.get(sessionId);
  if (hit && Date.now() - hit.at < STATUS_TTL_MS) return hit.lead;
  try {
    const lead = await boosterClient.lookupBoosterLeadByPhone(sessionId);
    rememberLead(sessionId, lead);
    return lead;
  } catch (e) {
    if (hit?.lead && Date.now() - hit.at < STATUS_STALE_OK_MS) {
      console.error('[booster] status lookup failed — serving the last known lead:', e.message);
      return hit.lead;
    }
    throw e;
  }
}

async function statusContext(sessionId, businessId = null) {
  if (!sessionId) return null;
  // Fail-soft: an unreachable booster must never break the reply pipeline —
  // no block at all is the safe answer.
  // Errors are NOT cached, so the very next message retries.
  let lead;
  try {
    lead = await leadForSession(sessionId);
  } catch (e) {
    console.error('[booster] status lookup failed — no lead context:', e.message);
    return null;
  }
  if (!lead) return null;
  const stage = STAGE_GUIDANCE[lead.status];
  const blocks = [EXPRESS_RULE];
  // The signed quote already carries the client's name — asking for it again
  // ("רק צריכה את שמך המלא", live bug) reads as not knowing your own customer.
  // realLeadName filters the booster's "ליד וואטסאפ" placeholder, which is not
  // a name anyone should be greeted by. Telling the model is HALF the fix; the
  // reply pipeline also injects the name into a calendar booking the model
  // sent without one (lib/module-action-step.js).
  const knownName = realLeadName(lead.name);
  if (knownName) {
    blocks.push(`## שם הלקוח ידוע\nהשם של הלקוח הזה כבר ידוע מההצעה: ${knownName}. לעולם אל תבקש/י ממנו את שמו — השתמש/י בשם הזה בכל מקום שנדרש שם (למשל בקביעת פגישה).`);
  }
  if (stage) blocks.push(`## השלב הנוכחי של הלקוח בתהליך\n${stage}`);
  // Owner, 2026-08-29: a client with a CONFIRMED meeting who asks about it or
  // wants another time is offered a change — on the same road as the first
  // booking, through Diva's approval. The model must name the meeting that
  // exists and never announce a move before it is approved.
  if (lead.status === 'awaiting_meeting') {
    // Lazy: booster-meeting.js reaches the module registry, which loads this file — a static import would be a cycle.
    const booked = await import('../booster-meeting.js').then(m => m.getLatestMeetingEvent({ businessId, type: 'meeting_booked', phone: sessionId })).catch(() => null);
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(booked?.detail?.slot ?? ''));
    if (m) {
      const day = HEB_DAY_NAMES[new Date(`${m[1]}T00:00:00`).getDay()];
      blocks.push(`## פגישה קבועה\nללקוח הזה כבר קבועה פגישת אפיון: ${day ? `${day} ` : ''}${hebDateDMY(m[1])} בשעה ${m[2]}. אם הוא שואל על הפגישה או מבקש מועד אחר — ציין/י את המועד הקבוע ושאל/י אם הוא רוצה להחליף אותו. אם כן — הצע/י מועדים מהרשימה ושלח/י calendar.book עם המועד החדש כרגיל; הבקשה תעבור לאישור דיוה, והמועד הקודם יוחלף רק אחרי האישור. אל תבטיח/י שהפגישה הוזזה.`);
    }
  }
  return blocks.join('\n\n');
}

const boosterModule = {
  key: 'booster',
  name: 'הצעת מחיר אישית (בוסטר)',
  portalVisible: false, // v1: not shown in the client portal
  settingsSchema,
  defaultSettings: settingsSchema.parse({}),

  async contextProvider(_business, _row, sessionCtx) {
    return statusContext(sessionCtx?.session_id, _business?.id ?? null);
  },

  actions: {
    // T4 — the "another call" escalation (handoff §3): Diva is pinged through
    // the relay; the client always gets the one pinned line, even when the
    // relay cannot deliver (F1: WHATSAPP_ESCALATION_TEMPLATE unset in prod is
    // a known, accepted gap — Diva's action item, never the client's problem).
    // Empty schema: the phone comes only from sessionCtx.
    request_callback: {
      schema: z.object({}),
      async handler(business, _row, _payload, sessionCtx) {
        try {
          await raiseRelay({
            business,
            session_id: sessionCtx?.session_id,
            question: 'לקוח אקספרס מבקש שיחה נוספת עם דיוה (מעבר לפגישת האפיון של ההזמנה)',
            reason: 'callback_request',
          });
        } catch (e) {
          console.error('[booster] callback escalation failed — the client still gets the fixed reply:', e.message);
        }
        // replaceResponse: this line IS the answer. The model's own text is
        // what triggered the escalation in the first place — often an
        // improvised "בטח, אשריין לך שלישי ב-10" — so appending the pinned
        // line under it hands the client a promise and its retraction in one
        // message. The gate replaces; so does this.
        return { confirmationText: CALLBACK_REPLY, replaceResponse: true };
      },
    },

  },

  adminUI: { fields: [] },
};

export default boosterModule;
