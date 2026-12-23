// "השלמתי את התשלום" before Booster has the payment (Diva 22.12): Lizi checks Booster at once (x2-entry.js); not
// there yet → Diva's approved "אני בודקת" sentence, and x2_sessions.pay_claim_at is set. This sweep checks again
// every 2 minutes:
//
//   Booster's own check (POST /api/bot/x2/pay-check, fallback: the by-ref status) shows the lead paid                    → the check ends; Booster's own "התשלום התקבל" goes out as always
//   still not paid PAY_GIVE_UP_MS after the claim   → one message to the client (the link again) + one line to Diva
//   Booster cannot be read for LOOKUP_GIVE_UP_MS    → one line to Diva, nothing to the client
//   Diva is in the chat                             → no message to the client, only her line
//
// Lizi never marks a lead paid by the client's words. Off unless LIZI_X2=on. Before
// wa-studio/docs/sql/2026-12-22-x2-pay-claim.sql runs, nothing is pending and the sweep reads nothing.

import { waPhone } from './updates.js';
import { checkPaidNow } from './x2-entry.js';
import { X2_PAY_NOT_FOUND, X2_PAY_NOT_FOUND_BUTTONS } from './x2-texts.js';

export const PAY_CHECK_MS = 2 * 60 * 1000;
export const PAY_GIVE_UP_MS = 10 * 60 * 1000;
export const LOOKUP_GIVE_UP_MS = 30 * 60 * 1000;

let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

export function _realDbWith(supabase) {
  return {
    async listPending() {
      const { data, error } = await supabase.from('x2_sessions')
        .select('business_id, phone, name, pay_claim_at').not('pay_claim_at', 'is', null).limit(200);
      if (error) throw error;
      return data ?? [];
    },
    // Only the claim that was read: a new claim in between keeps its own clock.
    async clear(row) {
      const { data, error } = await supabase.from('x2_sessions').update({ pay_claim_at: null })
        .eq('business_id', row.business_id).eq('phone', row.phone).eq('pay_claim_at', row.pay_claim_at).select('phone');
      if (error) throw error;
      return (data ?? []).length > 0;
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
  const { lookupBoosterLeadByPhone, payCheckX2Lead } = await import('../booster-client.js');
  return {
    sendButtons: wa.sendWhatsAppButtons,
    notify: (text) => notifyDiva({ kind: KIND.question, text }),
    standdown: standdownActive,
    lookupLead: lookupBoosterLeadByPhone,
    payCheck: payCheckX2Lead,
  };
}

// → { checked, paid, told } (null when the pending list could not be read).
export async function runPayChecks(now = deps.now?.() ?? Date.now()) {
  let db, rows;
  try {
    db = await getDb();
    rows = await db.listPending();
  } catch (e) {
    console.error('[x2-paycheck] pending read failed:', e.message);
    return null;
  }
  const out = await io();
  const res = { checked: 0, paid: 0, told: 0 };
  for (const row of rows) {
    res.checked += 1;
    const age = now - Date.parse(row.pay_claim_at);
    const to = waPhone(row.phone);
    const who = `${row.name ?? 'ליד'} (${row.phone})`;
    try {
      let lead, paid;
      try { ({ lead, paid } = await checkPaidNow(to, { payCheck: out.payCheck, lookupLead: out.lookupLead })); } catch (e) {
        console.error('[x2-paycheck] lead lookup failed:', e.message);
        if (age >= LOOKUP_GIVE_UP_MS && await db.clear(row)) {
          await out.notify(`${who} כתב/ה לליזי שהשלים/ה את התשלום, וליזי לא הצליחה לבדוק בבוסטר אם הוא נקלט (${e.message}). ללקוח נאמר שהיא בודקת. כדאי לבדוק בליד ולענות לו/ה.`);
        }
        continue;
      }
      if (paid) {
        if (await db.clear(row)) res.paid += 1;
        continue;
      }
      if (age < PAY_GIVE_UP_MS) continue;
      if (!(await db.clear(row))) continue; // a new claim in between, or another sweep took it
      let stoodDown = false;
      try { stoodDown = await out.standdown(to, { businessId: row.business_id }); } catch { /* fails soft */ }
      if (!stoodDown) {
        await out.sendButtons({ to, text: X2_PAY_NOT_FOUND, buttons: X2_PAY_NOT_FOUND_BUTTONS, businessId: row.business_id });
        res.told += 1;
      }
      const mins = Math.round(age / 60000);
      await out.notify(stoodDown
        ? `${who} כתב/ה לליזי שהשלים/ה את התשלום, ואחרי ${mins} דקות הוא עדיין לא נקלט בבוסטר (${lead?.status ?? 'אין ליד'}). את בשיחה, אז ליזי לא כתבה לו/ה.`
        : `${who} כתב/ה לליזי שהשלים/ה את התשלום, ואחרי ${mins} דקות הוא עדיין לא נקלט בבוסטר (${lead?.status ?? 'אין ליד'}). ליזי כתבה לו/ה שהתשלום לא נקלט והציעה לשלוח שוב את הקישור.`);
    } catch (e) {
      console.error('[x2-paycheck] check failed:', e.message);
    }
  }
  return res;
}

let timer = null;
let running = false;
export function startPayChecks(env = process.env) {
  if (timer || env.LIZI_X2 !== 'on') return timer;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await runPayChecks(); } finally { running = false; }
  }, PAY_CHECK_MS);
  timer.unref?.();
  return timer;
}
