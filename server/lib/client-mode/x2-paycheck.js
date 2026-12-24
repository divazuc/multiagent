// Back from the payment (the flowchart of 23.12, wordings approved 22:12). "השלמתי את התשלום": Lizi checks Booster at
// once (x2-entry.js); not there yet → "אני בודקת" (or [חדש 10] "הבדיקה מתעכבת" when Booster could not be read), and
// x2_sessions.pay_claim_at is set. This sweep runs every minute and checks quietly at 1 and 3 minutes:
//
//   Booster's own check (POST /api/bot/x2/pay-check, fallback: the by-ref status) shows the lead paid                    → the check ends; Booster's own "התשלום התקבל" goes out as always
//   still not paid PAY_GIVE_UP_MS after the claim   → [חדש 8] with "לתשלום" · "כבר שילמתי" · "יש לי שאלה" + one line to Diva
//   Booster cannot be read for LOOKUP_GIVE_UP_MS    → one line to Diva, nothing more to the client
//   Diva is in the chat                             → no message to the client, only her line
//
// [חדש 11] the payment link went out ("כן, לשלוח קישור" / "לתשלום", pay_link_at) and PAY_LEFT_MS later nothing was
// paid and nothing was claimed → once (pay_left_at) "ראיתי שהתשלום עוד לא הושלם…" with the buttons of [חדש 8].
// Paid in between → the clock ends quietly. After "הסר" or with Diva in the chat → nothing to the client.
//
// Lizi never marks a lead paid by the client's words. Off unless LIZI_X2=on. Before
// wa-studio/docs/sql/2026-12-22-x2-pay-claim.sql (and 2026-12-24-x2-flow-state.sql for [חדש 11]) runs, nothing is
// pending and the sweep reads nothing.

import { waPhone } from './updates.js';
import { checkPaidNow } from './x2-entry.js';
import { X2_PAY_NOT_FOUND, X2_PAY_NOT_FOUND_BUTTONS, X2_PAY_LEFT } from './x2-texts.js';

const MIN = 60 * 1000;
export const PAY_CHECK_MS = MIN;
export const QUIET_CHECK_MINUTES = [1, 3];
export const PAY_GIVE_UP_MS = 5 * MIN;
export const LOOKUP_GIVE_UP_MS = 30 * MIN;
export const PAY_LEFT_MS = 30 * MIN;
export const PAY_LEFT_GIVE_UP_MS = 6 * 60 * MIN; // Booster unreadable this long after the link → the clock ends quietly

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
    // [חדש 11]: the payment links not yet followed up.
    async listLeft() {
      const { data, error } = await supabase.from('x2_sessions')
        .select('business_id, phone, name, pay_link_at, pay_claim_at, opted_out_at, optout_ask_at, cancelled_at').not('pay_link_at', 'is', null).is('pay_left_at', null).limit(200);
      if (error) throw error;
      return data ?? [];
    },
    // Ends the clock of the link that was read; sent = [חדש 11] goes out now (pay_left_at: never again).
    async endLeft(row, { sent, at }) {
      const { data, error } = await supabase.from('x2_sessions')
        .update(sent ? { pay_link_at: null, pay_left_at: at } : { pay_link_at: null })
        .eq('business_id', row.business_id).eq('phone', row.phone).eq('pay_link_at', row.pay_link_at).select('phone');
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
    // The quiet checks at 1 and 3 minutes, then every round from 5 (Booster allows one a minute per lead).
    const minute = Math.floor(age / MIN);
    if (age < PAY_GIVE_UP_MS && !QUIET_CHECK_MINUTES.includes(minute)) continue;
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
        : `${who} כתב/ה לליזי שהשלים/ה את התשלום, ואחרי ${mins} דקות הוא עדיין לא נקלט בבוסטר (${lead?.status ?? 'אין ליד'}). ליזי כתבה לו/ה שהתשלום עדיין לא נקלט, עם "לתשלום" ו"כבר שילמתי".`);
    } catch (e) {
      console.error('[x2-paycheck] check failed:', e.message);
    }
  }
  await runLeftChecks(db, out, now, res);
  return res;
}

// [חדש 11] — see the head of the file.
async function runLeftChecks(db, out, now, res) {
  if (!db.listLeft) return;
  let rows;
  try { rows = await db.listLeft(); } catch (e) {
    console.error('[x2-paycheck] payment links read failed:', e.message);
    return;
  }
  res.left = 0;
  for (const row of rows) {
    const age = now - Date.parse(row.pay_link_at);
    if (age < PAY_LEFT_MS) continue;
    try {
      // "השלמתי את התשלום" or "הסר" since the link: that flow answers; this clock ends.
      // "הסר" asked and not answered yet stops it too (Diva 24.12: the reminders stop at once), and so does a cancel.
      if (row.pay_claim_at || row.opted_out_at || row.optout_ask_at || row.cancelled_at) { await db.endLeft(row, { sent: false }); continue; }
      const to = waPhone(row.phone);
      let paid;
      try { ({ paid } = await checkPaidNow(to, { payCheck: out.payCheck, lookupLead: out.lookupLead })); } catch (e) {
        console.error('[x2-paycheck] lead lookup failed (payment link):', e.message);
        if (age >= PAY_LEFT_GIVE_UP_MS) await db.endLeft(row, { sent: false });
        continue;
      }
      if (paid) { await db.endLeft(row, { sent: false }); continue; }
      let stoodDown = false;
      try { stoodDown = await out.standdown(to, { businessId: row.business_id }); } catch { /* fails soft */ }
      if (stoodDown) continue; // Diva is in the chat: the next round, once she has left it
      if (!(await db.endLeft(row, { sent: true, at: new Date(now).toISOString() }))) continue; // a new link in between, or another sweep took it
      await out.sendButtons({ to, text: X2_PAY_LEFT, buttons: X2_PAY_NOT_FOUND_BUTTONS, businessId: row.business_id });
      res.left += 1;
    } catch (e) {
      console.error('[x2-paycheck] payment link check failed:', e.message);
    }
  }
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
