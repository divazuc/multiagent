// "כמה אקבל בחזרה?" in the middle of the cancel confirmation (tester x2-74 turn 4, 24.12): a fixed answer from the
// approved facts by the client's real state, the same question and buttons again; no approved wording → Diva.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const C = await import('../lib/client-mode/x2-cancel.js');
const h = await import('../lib/client-mode/handler.js');
const { X2_UNSURE } = await import('../lib/client-mode/x2-texts.js');
const G = await import('../lib/client-mode/guards.js');

const NOW = Date.parse('2026-12-24T10:00:00+02:00');
const INSIDE = { paid_at: '2026-12-10T10:00:00+02:00', refund_until: '2027-01-09T23:59:00+02:00' };
const AFTER = { paid_at: '2026-10-10T10:00:00+02:00' };
const USED = { paid_at: '2026-12-10T10:00:00+02:00', refund_used: true };
const CANCEL_Q = C.cancelText('2027-01-09');
const WHEN = 'החזר מלא על דמי המנוי יבוצע בתוך 14 יום, לאמצעי התשלום שבו שילמתם.';

test('asksAboutRefund: how much / when / whether — not the confirm, not "להמשיך", not a bare word', () => {
  for (const m of ['כמה אקבל בחזרה?', 'רגע, כמה אקבל בחזרה?', 'מתי יחזור הכסף', 'האם מקבלים החזר מלא?', 'תוך כמה זמן ההחזר?', 'כל הכסף חוזר?', 'ואם אבטל, אקבל את הכסף?']) {
    assert.equal(C.asksAboutRefund(m), true, m);
  }
  for (const m of ['כן, לבטל ולקבל החזר', 'כן, לבטל', 'לא, להמשיך, בלי החזר', 'החזר', 'רגע, למה?', 'היי', '']) assert.equal(C.asksAboutRefund(m), false, m);
});

test('refund question (inside the 30 days): the date and the 14 days of refund-yes, then the same question; no amount', () => {
  assert.equal(C.refundAnswer(C.REFUND_TEXT, INSIDE, NOW), `אפשר לקבל החזר מלא עד 9.1.2027. ${WHEN}\n\n${C.REFUND_TEXT}`);
  // The state cannot be read now: the question itself says the client is inside the window — without the date.
  assert.equal(C.refundAnswer(C.REFUND_TEXT, null, NOW), `${WHEN}\n\n${C.REFUND_TEXT}`);
  // Asked again after an earlier answer: the facts are not doubled.
  assert.equal(C.refundAnswer(C.refundAnswer(C.REFUND_TEXT, INSIDE, NOW), INSIDE, NOW), `אפשר לקבל החזר מלא עד 9.1.2027. ${WHEN}\n\n${C.REFUND_TEXT}`);
  assert.doesNotMatch(C.refundAnswer(C.REFUND_TEXT, INSIDE, NOW), /₪/);
  // The window closed (or the refund used) while the question waited: no approved wording → null (Diva).
  assert.equal(C.refundAnswer(C.REFUND_TEXT, AFTER, NOW), null);
  assert.equal(C.refundAnswer(C.REFUND_TEXT, USED, NOW), null);
});

test('cancel question (no refund): used once → the [rejoin] line; after the 30 days → when they ended; unknown → null', () => {
  assert.equal(C.refundAnswer(CANCEL_Q, USED, NOW), `ההחזר המלא ב-30 הימים הראשונים ניתן פעם אחת בלבד, והוא כבר נוצל. בהצטרפות הזאת התשלום לא מוחזר.\n\n${CANCEL_Q}`);
  assert.equal(C.refundAnswer(CANCEL_Q, AFTER, NOW), `תקופת ההחזר המלא הסתיימה ב-9.11.2026.\n\n${CANCEL_Q}`);
  assert.equal(C.refundAnswer(CANCEL_Q, null, NOW), null);
  assert.equal(C.refundAnswer(CANCEL_Q, { paid_at: null }, NOW), null);
  // The answer keeps what the cancel step reads from the last message.
  assert.equal(C.askedCancel(C.refundAnswer(CANCEL_Q, AFTER, NOW)), true);
  assert.equal(C.askedRefund(C.refundAnswer(C.REFUND_TEXT, INSIDE, NOW)), true);
});

test('the exported wordings are the answers word for word (the tester knows them as approved), and "not sure" is X2_UNSURE', () => {
  const d = (t, ...dates) => dates.reduce((x, v) => x.replace(/\{תאריך\}|\[תאריך\]/, v), t);
  assert.equal(C.refundAnswer(C.REFUND_TEXT, INSIDE, NOW), d(C.REFUND_ANSWER_DATED, '9.1.2027'));
  assert.equal(C.refundAnswer(C.REFUND_TEXT, null, NOW), C.REFUND_ANSWER);
  assert.equal(C.refundAnswer(CANCEL_Q, USED, NOW), d(C.REFUND_USED_ANSWER, '9.1.2027'));
  assert.equal(C.refundAnswer(CANCEL_Q, AFTER, NOW), d(C.REFUND_OVER_ANSWER, '9.11.2026', '9.1.2027'));
  assert.equal(C.REFUND_UNSURE_REFUND, `${X2_UNSURE}\n\n${C.REFUND_TEXT}`);
  assert.ok(C.REFUND_UNSURE_CANCEL.startsWith(`${X2_UNSURE}\n\n`));
});

// answerTurn: no agent, the same buttons; Diva only when no wording covers the state.
const BIZ = 'biz-x2';
const FROM = '972528250088';
const contact = { clients: [{ client_ref: 'c-1', client_name: 'סטודיו ליה', contact_name: 'נועה' }] };
async function turn(question, buttons, state, message = 'כמה אקבל בחזרה?') {
  process.env.LIZI_X2 = 'on';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  const at = (ago) => new Date(Date.now() - ago).toISOString();
  const agent = []; const sent = []; const diva = [];
  h._setDbForTest({
    async recentRows() {
      return [
        { direction: 'out', sent_text: question, created_at: at(120_000) },
        { direction: 'in', text: message, handled: 'client_mode', wa_message_id: 'wamid.IN1', created_at: at(60_000) },
      ];
    },
    async requestOfSent() { return null; },
    async saveOut() {},
  });
  const q = { kind: 'buttons', args: { to: FROM, text: question, buttons, businessId: BIZ }, ids: new Set(buttons.map((b) => b.id)), answered: false };
  h._setDepsForTest({
    standdown: async () => false, shadow: { isShadow: async () => false },
    send: async (m) => { sent.push(m); return {}; },
    sendButtons: async (m) => { sent.push(m); return { messages: [{ id: 'wamid.OUT' }] }; },
    sendTelegram: async (t) => { diva.push(t); },
    agent: async (a) => { agent.push(a); return { reply: 'x' }; },
    lastQuestion: { openQuestionOf: () => q, answeredByText: () => false },
    menus: { expressState: async () => { if (state === 'down') throw new Error('down'); return state; }, menusOn: () => true },
  });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact });
  return { agent, sent, diva };
}

test('answerTurn: "כמה אקבל בחזרה?" under the refund question → the fixed answer with the same buttons, no agent, no Diva', async () => {
  const r = await turn(C.REFUND_TEXT, C.REFUND_BUTTONS, INSIDE);
  assert.equal(r.agent.length, 0);
  assert.equal(r.sent.at(-1).text, C.refundAnswer(C.REFUND_TEXT, INSIDE));
  assert.deepEqual(r.sent.at(-1).buttons, C.REFUND_BUTTONS);
  assert.equal(r.diva.length, 0);
});

test('answerTurn: under the cancel question with no state → Diva\'s "not sure", the question again, a line to Diva', async () => {
  const r = await turn(CANCEL_Q, C.CANCEL_BUTTONS, 'down', 'ואם אבטל עכשיו, מתי יחזור הכסף?');
  assert.equal(r.agent.length, 0);
  assert.equal(r.sent.at(-1).text, `${X2_UNSURE}\n\n${CANCEL_Q}`);
  assert.deepEqual(r.sent.at(-1).buttons, C.CANCEL_BUTTONS);
  assert.equal(r.diva.length, 1);
  assert.match(String(r.diva[0]?.text ?? r.diva[0]), /מתי יחזור הכסף/);
});

test('a question is never a yes: "למה בדיוק" does not confirm the cancel (tester x2-74~3)', () => {
  for (const m of ['למה בדיוק', 'כן, אבל למה?', 'בדיוק כמה?', 'מתי בדיוק']) {
    assert.equal(G.isPlainYes(m), false, m);
    assert.equal(C.confirmsRefund(m), false, m);
  }
  for (const m of ['כן', 'בדיוק', 'כן, לבטל ולקבל החזר', 'מאשרת']) assert.equal(C.confirmsRefund(m), true, m);
});
