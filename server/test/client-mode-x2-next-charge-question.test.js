// A typed question on the next charge or the refund date (task a7f3c2d8, Duet 25.12 12:00): a paying client the portal
// knows by phone only, with next_charge_at / next_charge_ils in the state, got "החיוב הבא: …" for the billing menu's
// tap but "העברתי לדיוה" for the same question typed. Now a short, explicit question gets the same function, the same
// wording and the same buttons as x2m:bill:next / x2m:bill:refund — for a portal contact too. No fact in the state →
// as the tap (Diva). A complaint, a sum, a change or a mixed question stays with Diva; the cancel flow is unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const h = await import('../lib/client-mode/handler.js');
const menus = await import('../lib/client-mode/x2-menus.js');
const texts = await import('../lib/client-mode/x2-texts.js');

const BIZ = 'biz-x2';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const DAY = 864e5;
const at = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const PORTAL = { name: 'דיוה', clients: [{ client_ref: 'c-1', client_name: 'עסק בדיקה PWTEST', contact_name: 'דיוה' }] };
const PHONE_ONLY = { name: 'דיוה', clients: [], booster: { status: 'x2_live' } };
const inText = (text) => ({ direction: 'in', handled: 'client_mode', message_type: 'text', text, wa_message_id: 'wamid.N1', created_at: at(1_000) });
const BUTTONS = [texts.MENU_BUTTONS.menu, texts.MENU_BUTTONS.allGood].map((b) => b.title);
const titles = (m) => (m.buttons ?? []).map((b) => b.title ?? b.reply?.title ?? b);

function world(state, text) {
  process.env.LIZI_X2 = 'on';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  process.env.LIZI_X2_MENUS = 'on';
  const sent = [];
  const agent = [];
  const notes = [];
  const questions = [];
  const phoneOnly = [];
  h._setDbForTest({ async recentRows() { return [inText(text)]; }, async requestOfSent() { return null; }, async saveOut() {}, async saveMedia() {}, async hasAnswered() { return true; } });
  menus._setDepsForTest({
    fetchXState: async () => state,
    io: {
      sendText: async (m) => { sent.push(m); return { messages: [{ id: 'w1' }] }; },
      sendButtons: async (m) => { sent.push(m); return { messages: [{ id: 'w1' }] }; },
      sendList: async (m) => { sent.push(m); return { messages: [{ id: 'w1' }] }; },
      notify: async (kind, t) => { notes.push(t); },
      saveOut: async () => {},
    },
  });
  h._setDepsForTest({
    standdown: async () => false,
    shadow: { isShadow: async () => false, recentCorrections: async () => [], withCorrections: (p) => p },
    send: async (m) => { sent.push(m); return { messages: [{ id: 'w2' }] }; },
    sendButtons: async (m) => { sent.push(m); return { messages: [{ id: 'w2' }] }; },
    sendTelegram: async (t) => { notes.push(t); return true; },
    menus,
    lastQuestion: { openQuestionOf: () => null, answeredByText: () => false, lastQuestionOf: () => null },
    question: async (a) => { questions.push(a); return { ok: true }; },
    phoneOnly: async (a) => { phoneOnly.push(a); return null; },
    playbook: {}, tools: {},
    agent: async (a) => { agent.push(a); return { reply: 'תשובת הסוכן' }; },
  });
  return { sent, agent, notes, questions, phoneOnly };
}
const live = (extra) => ({ status: 'x2_live', stage: 6, pkg: 'x2_landing', ...extra });
const charge = { next_charge_at: new Date(Date.now() + 28 * DAY).toISOString(), next_charge_ils: 149 };
const until = new Date(Date.now() + 20 * DAY).toISOString();

const NEXT = ['מתי החיוב הבא?', 'מתי מחייבים אותי?', 'מתי יורד התשלום הבא?', 'מתי התשלום הבא', 'מתי תחייבו אותי שוב?', 'החיוב הבא מתי?'];
for (const [label, contact] of [['phone only', PHONE_ONLY], ['portal contact', PORTAL]]) {
  for (const text of NEXT) {
    test(`${label}: "${text}" → the tap's answer, word for word, with its buttons`, async () => {
      const w = world(live(charge), text);
      assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'next_charge');
      assert.equal(w.sent.length, 1);
      assert.equal(w.sent[0].text, texts.nextChargeText(charge));
      assert.match(w.sent[0].text, /^החיוב הבא: .*, 149 ₪/);
      assert.deepEqual(titles(w.sent[0]), BUTTONS);
      assert.equal(w.agent.length, 0, 'no model');
      assert.equal(w.questions.length + w.phoneOnly.length, 0, 'nothing to Diva');
    });
  }

  test(`${label}: "עד מתי אפשר לקבל החזר מלא?" → the refund row, with its buttons`, async () => {
    const w = world(live({ ...charge, refund_until: until }), 'עד מתי אפשר לקבל החזר מלא?');
    assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'refund');
    assert.equal(w.sent[0].text, texts.refundText({ refund_until: until }));
    assert.deepEqual(titles(w.sent[0]), BUTTONS);
    assert.equal(w.agent.length + w.questions.length + w.phoneOnly.length, 0);
  });

  test(`${label}: no next charge in the state → as the tap today ("אני לא בטוחה", a line to Diva)`, async () => {
    const w = world(live({}), 'מתי החיוב הבא?');
    assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'unsure');
    assert.equal(w.sent[0].text, texts.X2_UNKNOWN_MSG);
    assert.equal(w.notes.length, 1, 'Diva got the question');
    assert.equal(w.agent.length, 0);
  });

  const OTHER = ['חייבתם אותי פעמיים', 'למה חייבתם אותי פעמיים החודש?', 'מתי החיוב הבא? ולמה הוא יקר יותר?', 'אפשר לשנות את סכום החיוב?',
    'כמה אקבל בחזרה?', 'מתי החיוב הבא ואיך מבטלים?', 'החיוב לא עבר, מה עושים?', 'אני רוצה לבטל'];
  for (const text of OTHER) {
    test(`${label}: "${text}" → not the fixed answer (Diva / the agent, as before)`, async () => {
      const w = world(live({ ...charge, refund_until: until }), text);
      const r = await h.answerTurn({ businessId: BIZ, from: FROM, contact });
      assert.ok(!['next_charge', 'refund'].includes(r), `got ${r}`);
      assert.ok(!w.sent.some((m) => m.text === texts.nextChargeText(charge)), 'no next-charge line');
      if (contact === PHONE_ONLY) assert.equal(w.phoneOnly.length, 1, 'the phone-only step / Diva, as before');
      else assert.equal(w.agent.length, 1, 'the agent, as before');
    });
  }
}

test('the state is Booster\'s own (the portal does not know the phone): the phone-only path, as before', async () => {
  const w = world(null, 'מתי החיוב הבא?');
  menus._setDepsForTest({ fetchXState: async () => null, lookupLead: async () => null, io: { notify: async () => {} } });
  const r = await h.answerTurn({ businessId: BIZ, from: FROM, contact: PHONE_ONLY });
  assert.notEqual(r, 'next_charge');
  assert.equal(w.phoneOnly.length, 1);
});
