// What client mode passes to Diva (decisions 06.11 §7): a Booster notification
// first (POST /api/bot/notify, by her settings per kind), Telegram as backup.
//
// LIZI_BOOSTER_NOTIFY=on turns Booster on; off (the default) = Telegram only,
// as before. Booster down, refusing or slow → the same message goes to Telegram,
// so no message is lost.
import { notifyBooster } from '../booster-client.js';

export const KIND = {
  contact: 'lizi_contact',     // a client waits for Diva to get in touch
  question: 'lizi_question',   // Lizi passed something to Diva
  urgent: 'lizi_urgent',       // an urgent fault from a client
  addition: 'lizi_addition',   // an addition to a request already in work
  draft: 'lizi_draft',         // a shadow-week draft to approve
  daily: 'lizi_daily',         // the daily summary
};

let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; }

export const boosterOn = (env = process.env) => env.LIZI_BOOSTER_NOTIFY === 'on';

// { kind, text, client?, url?, telegram? } — telegram: the Telegram text when it
// differs from Booster's (the draft's three links; in Booster the tap opens the page).
// Resolves what the Telegram send resolves when it falls back there, true when Booster took it.
export async function notifyDiva({ kind, text, client = null, url = null, telegram = null }, { sendTelegram } = {}) {
  if (boosterOn(deps.env ?? process.env)) {
    const r = await (deps.postBooster ?? notifyBooster)({ kind, text, client, url });
    if (r.ok) return true;
    console.error(`[client-notify] Booster did not take ${kind} (${r.error}) — sent in Telegram`);
  }
  const send = sendTelegram ?? deps.sendTelegram ?? (await import('../approvals.js')).sendTelegramText;
  return send(telegram ?? text);
}
