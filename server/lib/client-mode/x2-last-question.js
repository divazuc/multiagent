// The last question with buttons Lizi sent to a chat, so an old button gets the open question again
// (Diva 23.12 22:07–22:10, tester 4b #16, x2-80 / x2-86): "תמיד חוזרים לנקודה האחרונה".
//
//   every message with buttons, a list or a template with quick replies (wa-send.js) → the chat's last question
//   a tap on that very message (context.id)                                          → it is answered
//   a tap on an older message (context.id differs):
//     the last question not answered yet → it goes out again, the same text and buttons
//     answered (no open question)        → live client: the main menu; not live yet: the current stage
//
// In this process only: after a restart nothing is known, and a tap is handled as before.
// Plain texts leave the open question as it is (an answer in between does not close it).

export const KEEP_MS = 7 * 24 * 3600 * 1000;
const last = new Map(); // business|digits of the phone → { waId, kind, args, ids, at, answered }
const key = (businessId, to) => `${businessId ?? ''}|${String(to ?? '').replace(/\D/g, '')}`;

export function _clearForTest() { last.clear(); }

export function rememberQuestion(to, waId, kind, args, ids, now = Date.now()) {
  if (!waId || !ids?.length) return;
  const k = key(args?.businessId, to);
  // The same question again (its text and buttons): its earlier copies stay its own — a tap on one answers it.
  const prev = last.get(k);
  const same = prev && prev.kind === kind && prev.args?.text === args?.text && [...prev.ids].join('|') === ids.join('|');
  const waIds = new Set(same && !prev.answered ? [...prev.waIds, waId] : [waId]);
  last.set(k, { waId, waIds, kind, args, ids: new Set(ids), at: now, answered: false });
  if (last.size > 5000) last.delete(last.keys().next().value);
}

export function lastQuestionOf(businessId, to, now = Date.now()) {
  const q = last.get(key(businessId, to));
  return q && now - q.at < KEEP_MS ? q : null;
}

// The buttons the rule covers: the agent's, the lead's and the handoff ones. Booster's own decisions (a sketch,
// a request's choice, a ready change, the confirm) keep their handlers: they check doubles themselves.
const OLD_RULE = /^(?:x2r:(?:yes|fix)|x2a:|x2b:|x2x:|x2:|x2u:|x2h:)/;

const tapOf = (message) => ({
  id: message?.interactive?.button_reply?.id ?? message?.interactive?.list_reply?.id ?? message?.button?.payload ?? null,
  context: message?.context?.id ?? null,
});

// What to do with a tap: 'resend' (the open question again), 'stage' (no open question), or null (as before).
export function oldTap(businessId, from, message, now = Date.now()) {
  const { id, context } = tapOf(message);
  if (!id || !context) return null;
  const q = lastQuestionOf(businessId, from, now);
  if (!q || q.args?.businessId !== businessId) return null;
  // On the question itself — or on an earlier copy of the same question (it went out again): an answer.
  if (q.waIds.has(context)) { q.answered = true; return null; }
  if (!OLD_RULE.test(String(id))) return null;
  return q.answered ? { act: 'stage' } : { act: 'resend', question: q };
}

// The open question again, through the same exit (wa-send.js records it as the last question once more).
export async function resendQuestion(q, wa) {
  if (q.kind === 'buttons') return wa.sendWhatsAppButtons(q.args);
  if (q.kind === 'list') return wa.sendWhatsAppList(q.args);
  if (q.kind === 'template') return wa.sendWhatsAppTemplate(q.args);
  return null;
}
