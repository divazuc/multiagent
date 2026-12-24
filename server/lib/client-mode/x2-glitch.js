// [חדש 27] (the flowchart of 23.12, approved 22:12): a paying express client writes while Lizi cannot read the
// portal — she does not know who the client is, so she cannot answer as herself. The client gets, once:
//   "יש אצלי תקלה קטנה. אני ממשיכה לנסות, ואחזור אליכם כאן."
// and the message is tried again after 1, 5 and 15 minutes (x2-followups.js runs retryGlitches every minute). It goes
// through → the normal answer. Still failing after 15 minutes → Diva a line with the client's words, nothing more to
// the client. A message the client writes meanwhile joins the same wait (no second "תקלה").
//
// In this process only: after a restart the waits are lost (Diva hears of nothing then — accepted, as the retry pass
// of the shadow week).
import { X2_GLITCH } from './x2-texts.js';

export const RETRY_AT_MS = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000];
const items = new Map(); // digits of the phone → { args, texts, startedAt, attempts, nextAt, retrying, failedAgain }
const keyOf = (from) => String(from ?? '').replace(/\D/g, '');
const textOf = (m) => m?.text?.body ?? m?.interactive?.button_reply?.title ?? m?.interactive?.list_reply?.title
  ?? m?.button?.text ?? (m?.type ? `(${m.type === 'audio' ? 'הקלטה' : m.type === 'image' ? 'תמונה' : 'הודעה'})` : '');

// ── test seams ──────────────────────────────────────────────────────────────
let deps = {};
export function _setDepsForTest(d) { deps = d ?? {}; items.clear(); }
export const _pendingForTest = () => items;

async function io() {
  if (deps.io) return deps.io;
  const wa = await import('../wa-send.js');
  const { notifyDiva, KIND } = await import('./notify.js');
  return { sendText: wa.sendWhatsAppMessage, notify: (text) => notifyDiva({ kind: KIND.question, text }) };
}
const route = async (args, now) => (deps.route ?? (await import('./gate.js')).routeClientMessage)(args, now);

// From the gate (gate.js), when the portal could not be read for a paying express client.
// args = what routeClientMessage got. → 'told' (the [חדש 27] line went out) | 'held' (already waiting).
export async function holdGlitch({ businessId, reason, ...args }, now = Date.now()) {
  const k = keyOf(args.from);
  const it = items.get(k);
  if (it) {
    if (it.retrying) it.failedAgain = true;
    else if (args.message?.id !== it.args.message?.id) it.texts.push(textOf(args.message));
    if (args.message?.id !== it.args.message?.id) it.args = args; // the newest message is the one tried again
    it.reason = reason ?? it.reason;
    return 'held';
  }
  items.set(k, { args, businessId, reason, texts: [textOf(args.message)], startedAt: now, attempts: 0, nextAt: now + RETRY_AT_MS[0] });
  const out = await io();
  await out.sendText({ to: args.from, text: X2_GLITCH, businessId }).catch((e) => console.error('[x2-glitch] the line failed:', e.message));
  return 'told';
}

// Every minute: the waits that are due go through the gate again.
export async function retryGlitches(now = deps.now?.() ?? Date.now()) {
  let done = 0;
  for (const [k, it] of [...items]) {
    if (it.retrying || now < it.nextAt) continue;
    it.retrying = true;
    it.failedAgain = false;
    try { await route(it.args, now); } catch (e) { it.failedAgain = true; console.error('[x2-glitch] retry threw:', e.message); }
    it.retrying = false;
    if (!it.failedAgain) { items.delete(k); done += 1; continue; }
    it.attempts += 1;
    if (it.attempts < RETRY_AT_MS.length) { it.nextAt = it.startedAt + RETRY_AT_MS[it.attempts]; continue; }
    items.delete(k);
    const out = await io();
    const words = it.texts.filter(Boolean).map((t) => `"${String(t).slice(0, 300)}"`).join(' · ');
    await out.notify(`⚠️ ליזי · ${it.args.profileName ?? 'לקוח/ה'} (…${k.slice(-4)}) כתב/ה לליזי, וליזי לא מצליחה כבר 15 דקות לבדוק בפורטל מי הלקוח (${it.reason ?? 'תקלה'}). ללקוח נאמר "יש אצלי תקלה קטנה", וליזי הפסיקה לנסות. כדאי לענות לו/ה בעצמך. ההודעה: ${words}`)
      .catch((e) => console.error('[x2-glitch] notify failed:', e.message));
  }
  return done;
}
