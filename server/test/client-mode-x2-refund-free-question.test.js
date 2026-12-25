// A free question about the refund from a paying client the portal knows (task 5a76afe3, 25.12.2026), no cancel
// question open. The real model round answered "אם אבטל עכשיו אני מקבל את הכסף בחזרה?" (45 days) and "עבר חודש, עדיין
// אפשר לקבל החזר?" (31 days) with "אני לא בטוחה" although the date was known, and "אם אני לא מרוצה אפשר לקבל החזר?"
// (10 days) with the cancel question itself. Now: the approved answer of "עד מתי החזר מלא" from the date Booster sent —
// inside the 30 days "אפשר לקבל החזר מלא עד …", after them "תקופת ההחזר המלא הסתיימה ב-…" — nothing cancelled. No date: to Diva.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const h = await import('../lib/client-mode/handler.js');
const menus = await import('../lib/client-mode/x2-menus.js');
const texts = await import('../lib/client-mode/x2-texts.js');
const { REFUND_USED_TEXT } = await import('../lib/client-mode/x2-cancel.js');

const BIZ = 'biz-x2';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const DAY = 864e5;
const at = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const contact = { name: 'דיוה', clients: [{ client_ref: 'c-1', client_name: 'עסק בדיקה PWTEST', contact_name: 'דיוה' }] };
const inText = (text) => ({ direction: 'in', handled: 'client_mode', message_type: 'text', text, wa_message_id: 'wamid.R1', created_at: at(1_000) });

function world(state, text, lastQ = null) {
  process.env.LIZI_X2 = 'on';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  process.env.LIZI_X2_MENUS = 'on';
  const sent = [];
  const agent = [];
  const notes = [];
  const portal = [];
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
    sendTelegram: async () => true,
    menus,
    lastQuestion: { openQuestionOf: () => lastQ, answeredByText: () => false, lastQuestionOf: () => lastQ },
    playbook: {}, tools: { cancel: async (a) => { portal.push(a); } },
    agent: async (a) => { agent.push(a); return { reply: 'תשובת הסוכן' }; },
  });
  return { sent, agent, notes, portal };
}
const live = (extra) => ({ status: 'x2_live', stage: 6, pkg: 'x2_landing', ...extra });

for (const [text, days] of [['אם אבטל עכשיו אני מקבל את הכסף בחזרה?', 45], ['עבר חודש, עדיין אפשר לקבל החזר?', 31]]) {
  test(`after the 30 days (${days}): "תקופת ההחזר המלא הסתיימה ב-…" from Booster's date, not "אני לא בטוחה" ("${text}")`, async () => {
    const until = at((days - 30) * DAY);
    const w = world(live({ refund_until: until }), text);
    assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'refund');
    assert.equal(w.agent.length, 0, 'no model');
    assert.equal(w.sent.length, 1);
    assert.equal(w.sent[0].text, texts.refundText({ refund_until: until }));
    assert.match(w.sent[0].text, /^תקופת ההחזר המלא הסתיימה ב-/);
    assert.equal(w.portal.length, 0, 'nothing cancelled');
  });
}

test('inside the 30 days, a theoretical question: "אפשר לקבל החזר מלא עד …" first — not the cancel question', async () => {
  const until = new Date(Date.now() + 20 * DAY).toISOString();
  const w = world(live({ refund_until: until }), 'אם אני לא מרוצה אפשר לקבל החזר?');
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'refund');
  assert.equal(w.agent.length, 0);
  assert.equal(w.sent[0].text, texts.refundText({ refund_until: until }));
  assert.match(w.sent[0].text, /^אפשר לקבל החזר מלא עד /);
  assert.ok(!w.sent[0].buttons?.some((b) => /^x2x:/.test(b.id)), 'no cancel buttons');
  assert.equal(w.portal.length, 0, 'nothing cancelled');
});

test('the refund already used: the approved once-per-client line', async () => {
  const w = world(live({ refund_used: true }), 'אם אבטל אפשר לקבל החזר?');
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'refund_used');
  assert.equal(w.agent.length, 0);
  assert.equal(w.sent[0].text, REFUND_USED_TEXT);
});

test('no date in the state: "אני לא בטוחה" and the question to Diva, as today — never a date', async () => {
  const w = world(live({}), 'עבר חודש, עדיין אפשר לקבל החזר?');
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'unsure');
  assert.equal(w.agent.length, 0);
  assert.equal(w.sent[0].text, texts.X2_UNKNOWN_MSG);
  assert.equal(w.notes.length, 1, 'Diva got the question');
});

for (const text of ['אני רוצה לבטל ולקבל החזר', 'אני רוצה לבטל, אפשר לקבל החזר?', 'איך מבטלים את המנוי? אני רוצה לקבל את הכסף בחזרה']) {
  test(`an explicit wish to cancel is the agent's (the cancel flow), as before ("${text}")`, async () => {
    const w = world(live({ refund_until: new Date(Date.now() + 20 * DAY).toISOString() }), text);
    assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'תשובת הסוכן');
    assert.equal(w.agent.length, 1);
  });
}

test('a question about something else: the agent, as before', async () => {
  const w = world(live({ refund_until: new Date(Date.now() + 20 * DAY).toISOString() }), 'כמה עולה דומיין?');
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'תשובת הסוכן');
  assert.equal(w.agent.length, 1);
});
