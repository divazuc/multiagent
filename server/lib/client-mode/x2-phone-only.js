// A paying express client the portal knows by phone only (task 31c2d903): Booster opens the client card of every
// express client after the payment — Diva's "שולם" and Morning's own match alike — without a portal contact, so
// /bot/lookup answers 403 and gate.js serves the client from Booster (handler.js boosterOnly). The portal still knows
// the client by phone in x_state (GET /bot/x/state), and its three express routes work by the phone alone:
// POST /bot/x/cancel-request, GET /bot/x/addons, POST /bot/x/addon-order. So the steps of a portal contact run here
// too, with the same code and the same approved wordings — no contact is opened, the menus and buttons stay as they are:
//   the yes / "להמשיך עם האתר" under the cancel or refund question → agents/client.js cancelTurn, recorded in the
//     portal (kind refund inside the 30 days, regular after them) for Booster to pull. The portal did not take it →
//     { failed }: the caller fails closed (nothing promised, a line to Diva). Lizi never cancels and never refunds.
//   a price question on an add-on ("כמה עולה להוסיף דומיין?") → the row of the approved list, x2-addons.js quoteText
//     with its buttons; no row → null (Diva, as before). The yes on that quote → agents/client.js addonTurn (the order).
// Not an express client in x_state (the state is Booster's own, source 'booster') or anything else → null: as before.
import { normalizeIlPhone } from '../booster-client.js';

// A price word: only a question about what an add-on costs is quoted here, never a change request that names a part
// of the site ("להוסיף תמונה לדף הבית") — those stay with Diva, as before.
const PRICE_ASK = /כמה (?:זה )?(?:עולה|עולים|עולות|יעלה|תעלה|זה)|מחיר|עלות|₪|שקל|להזמין|לרכוש|לקנות/;
const NOT_ADDON = /לבטל|ביטול|החזר|מנוי|חיוב/;
// The billing menu's "חבילת 5 עדכונים" (x2-menus.js passes the tap on to the add-ons step): the pack's own quote, as a
// price question on it (task c4d8f0a3 — it went to Diva for every client after "שולם").
const PACK_TAP = /^חבילת 5 עדכונים$/;

let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

export async function phoneOnlyTurn({ from, who, message, history, sendTelegram, now = Date.now() }) {
  if (!message) return null;
  const menus = deps.menus ?? await import('./x2-menus.js');
  let state = null;
  try { state = await menus.expressState(from, now); } catch { state = null; }
  if (!state || state.source === 'booster') return null;
  const tools = deps.tools ?? (await import('./portal-tools.js')).makePortalTools({
    phone: normalizeIlPhone(from), clientRef: null, who, sendTelegram,
  });
  const call = async (name, args) => tools[name](args);
  let asked = false;
  const askDiva = async (args) => {
    if (asked) return { ok: true, already_sent: true };
    asked = true;
    try { return await call('ask_diva', args); } catch (e) { return { ok: false, error: e.message }; }
  };
  const agent = deps.agent ?? await import('../../agents/client.js');

  const C = await import('./x2-cancel.js');
  if (C.cancelOn(deps.env ?? process.env)) {
    const refund = {
      until: C.refundUntil(state), paid_at: state.paid_at ?? null, business: state.business_name ?? null,
      used: state.refund_used === true, cancelled: state.status === 'x2_cancelled',
    };
    const done = await agent.cancelTurn({ message, history, askDiva, call, who, refund, now, strict: true });
    if (done) return done;
  }

  const A = await import('./x2-addons.js');
  if (A.addonsOn(deps.env ?? process.env)) {
    const ordered = await agent.addonTurn({ message, history, call, askDiva, who, state: {} });
    if (ordered) return ordered;
    if (PRICE_ASK.test(message) && !NOT_ADDON.test(message) || PACK_TAP.test(message.trim())) {
      let rows = null;
      try {
        const r = await call('get_addons', {});
        if (r?.ok) rows = A.cleanAddons(r.addons);
      } catch { rows = null; }
      const m = rows ? A.matchAddon(rows, message, state.pkg ?? null) : null;
      if (m?.row) return { reply: A.quoteText(m.row), buttons: A.QUOTE_BUTTONS };
    }
  }
  return null;
}
