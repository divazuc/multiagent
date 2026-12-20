// Booster (divaz_booster) module. The OLD express flow (quote link, payment
// screenshot, "סיימתי") is gone from Booster (12.2026, archive/express-v1), so
// its actions and prompt text were removed here, and so was the in-chat
// characterization meeting (slot offer, one-meeting gate, approval notes —
// 12.2026). What stays: the sender's Booster lead (by-ref lookup, still alive)
// steers the model — the client's known name — and any call or meeting
// request goes to the callback escalation, never to the calendar.
//
// No OAuth, no per-business secrets: auth to the booster is a single shared
// bearer token read from env inside booster-client.js.
import { z } from 'zod';
import * as boosterClientReal from '../booster-client.js';
import { realLeadName } from '../booster-client.js';

// Test seam (inject a stub sender in tests):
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

// ── Status-aware context (T4) ────────────────────────────────────────────────

// Pinned copy: the one line the client gets after a callback request.
const CALLBACK_REPLY = 'דיוה תחזור אליך בהקדם 🙂';

// Any known express lead: no meeting is scheduled in chat any more (the old
// express characterization meeting was removed, 12.2026) — a call or meeting
// request routes to Diva, never to the calendar.
const EXPRESS_RULE = `## לקוח מסלול אקספרס — בלי תיאום פגישות בצ'אט
ללקוח הזה יש הזמנה במסלול האקספרס. אם הלקוח מבקש שיחה או פגישה — אל תתאם/י ביומן, אל תציע/י מועדים ואל תבטיח/י מועד; הוסף/י בסוף התשובה שורה נפרדת בפורמט המדויק:
<<ACTION:booster.request_callback{}>>
המערכת מעדכנת את דיוה, והלקוח מקבל מענה קבוע מיד אחרי השורה הזאת.`;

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

async function statusContext(sessionId) {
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
  const blocks = [EXPRESS_RULE];
  // The signed quote already carries the client's name — asking for it again
  // ("רק צריכה את שמך המלא", live bug) reads as not knowing your own customer.
  // realLeadName filters the booster's "ליד וואטסאפ" placeholder, which is not
  // a name anyone should be greeted by.
  const knownName = realLeadName(lead.name);
  if (knownName) {
    blocks.push(`## שם הלקוח ידוע\nהשם של הלקוח הזה כבר ידוע מההצעה: ${knownName}. לעולם אל תבקש/י ממנו את שמו — השתמש/י בשם הזה בכל מקום שנדרש שם.`);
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
    return statusContext(sessionCtx?.session_id);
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
            question: 'לקוח אקספרס מבקש שיחה או פגישה עם דיוה',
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
