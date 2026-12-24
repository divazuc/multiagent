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
  // A menu (the main menu, the status message, "תפריט ראשי": only x2m: buttons) is not a question: it never takes the
  // place of a question still open (tester 24.12, x2-65: the status answer in the middle of the sketches choice).
  if (ids.every((id) => MENU_ID.test(String(id))) && prev && !prev.answered && !prev.menu && !isLeadQuestion(prev) && now - prev.at < KEEP_MS) return;
  const same = prev && prev.kind === kind && prev.args?.text === args?.text && [...prev.ids].join('|') === ids.join('|');
  const waIds = new Set(same && !prev.answered ? [...prev.waIds, waId] : [waId]);
  last.set(k, { waId, waIds, kind, args, ids: new Set(ids), at: now, answered: false, menu: ids.every((id) => MENU_ID.test(String(id))) });
  if (last.size > 5000) last.delete(last.keys().next().value);
}

// The chat's process ended (Booster's "ההחזר בוצע", x2-outbox.js): no question of it is open any more.
export function forgetQuestion(businessId, to) { last.delete(key(businessId, to)); }

export function lastQuestionOf(businessId, to, now = Date.now()) {
  const q = last.get(key(businessId, to));
  return q && now - q.at < KEEP_MS ? q : null;
}

const MENU_ID = /^x2m:/;
// A lead's button (before payment: "יאללה, מתחילים", "יש לי שאלה", "לא מעוניינים"…) — never an answer for a client.
export const LEAD_ID = /^x2:/;
export const isLeadQuestion = (q) => !!q && [...q.ids].every((id) => LEAD_ID.test(String(id)));

// The question a paying client has not answered yet (Diva 23.12 22:06–22:10): not a menu, not a lead's question.
// Plain texts in between leave it open; a typed answer closes it (answeredByText).
export function openQuestionOf(businessId, to, now = Date.now()) {
  const q = lastQuestionOf(businessId, to, now);
  return q && !q.answered && !q.menu && !isLeadQuestion(q) && q.args?.businessId === businessId ? q : null;
}

// A typed answer to the open question: one of its button titles, or a plain yes / no.
export function answeredByText(q, text, isPlainYes) {
  const t = String(text ?? '').trim().replace(/[.!?\s]+$/u, '');
  if (!q || !t) return false;
  const titles = (q.args?.buttons ?? []).map((b) => String(b.title ?? '').trim());
  // "לא" alone, or a short no ("לא, תודה", "לא עכשיו") — not "לא הבנתי למה", which is a question.
  return titles.includes(t) || /^לא(?:[\s,]+(?:תודה|עכשיו|צריך|רוצה|רוצים|מעוניין|מעוניינת|מעוניינים))?$/.test(t) || !!isPlainYes?.(t);
}

// The buttons the rule covers: the agent's, the lead's and the handoff ones. Booster's own decisions (a sketch,
// a request's choice, a ready change, the confirm) keep their handlers: they check doubles themselves.
// A bare "כן, מאושר" / "עוד לא, צריך תיקונים" with no request in its id (no handler can decide it) is one too.
const OLD_RULE = /^(?:x2r:(?:yes|fix)|x2a:|x2b:|x2x:|x2:|x2u:|x2h:|close:(?:yes|fix)$)/;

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
  // A button that message never had (tester 24.12, x2-80: the agent's "כן, לבצע" under the welcome or the menu) is
  // not its answer: an old button — the client's open question again, none open → the menu / the stage.
  const onIt = q.waIds.has(context);
  if (onIt && q.ids.has(String(id))) { q.answered = true; return null; }
  if (!OLD_RULE.test(String(id))) return null;
  if (onIt) {
    const open = openQuestionOf(businessId, from, now);
    return open ? { act: 'resend', question: open } : { act: 'stage' };
  }
  return q.answered ? { act: 'stage' } : { act: 'resend', question: q };
}

// The open question again, through the same exit (wa-send.js records it as the last question once more).
export async function resendQuestion(q, wa) {
  if (q.kind === 'buttons') return wa.sendWhatsAppButtons(q.args);
  if (q.kind === 'list') return wa.sendWhatsAppList(q.args);
  if (q.kind === 'template') return wa.sendWhatsAppTemplate(q.args);
  return null;
}
