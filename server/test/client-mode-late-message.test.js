// A message stored while Lizi built an answer (task 137caa25) is answered by the next turn — read as the client wrote
// it: a late confirmation ("כן", "לבטל") never confirms anything — the question it had not read is asked again.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const h = await import('../lib/client-mode/handler.js');
const realSketch = await import('../lib/client-mode/x2-sketch.js');
const lqReal = await import('../lib/client-mode/x2-last-question.js');

const BIZ = 'biz-late';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const contact = { name: 'דיוה', clients: [], booster: { status: 'x2_live', business: 'העסק' } };
const CANCEL_Q = 'לבטל את המנוי ולקבל החזר מלא?';

// rows: [text, sec, dir] in order of time; q: the chat's last question (its time in sec); late: the WhatsApp ids no
// turn read yet (stored while the answer after them was built).
function world({ rows: spec, q = null, late = [] }) {
  process.env.LIZI_X2 = 'on'; process.env.LIZI_X2_BUSINESS_ID = BIZ;
  const t0 = Date.now() - 60_000;
  const at = (sec) => new Date(t0 + sec * 1000).toISOString();
  const rows = spec.map(([text, sec, dir = 'in'], i) => ({
    id: i + 1, direction: dir, handled: 'client_mode', message_type: 'text', wa_message_id: dir === 'in' ? `wamid.${i + 1}` : `wamid.out${i + 1}`,
    text, sent_text: dir === 'out' ? text : null, created_at: at(sec),
  }));
  const question = q && { kind: 'buttons', ids: new Set(['x2x:yes', 'x2x:no']), at: Date.parse(at(q)), answered: false, menu: false,
    args: { businessId: BIZ, to: FROM, text: CANCEL_Q, buttons: [{ id: 'x2x:yes', title: 'כן, לבטל' }, { id: 'x2x:no', title: 'לא, להמשיך' }] } };
  const w = { sent: [], buttons: [], telegram: [], phoneOnly: [], saved: [] };
  h._setDbForTest({ async recentRows() { return rows.slice(); }, async requestOfSent() { return null; }, async saveOut(r) { w.saved.push(r); }, async saveMedia() {}, async hasAnswered() { return true; } });
  h._setDepsForTest({
    standdown: async () => false,
    shadow: { isShadow: async () => false },
    send: async (m) => { w.sent.push(m); return { messages: [{ id: 'w1' }] }; },
    sendButtons: async (m) => { w.sent.push(m); return { messages: [{ id: 'w1' }] }; },
    wa: { sendWhatsAppButtons: async (a) => { w.buttons.push(a); return { messages: [{ id: 'wb' }] }; } },
    sendTelegram: async (t) => { w.telegram.push(String(t)); return true; },
    menus: { menusOn: () => true, expressState: async () => ({ status: 'x2_live', stage: 6, source: 'booster' }) },
    lastQuestion: { ...lqReal, openQuestionOf: () => question, lastQuestionOf: () => question },
    phoneOnly: async (a) => { w.phoneOnly.push(a); return null; },
    sketch: realSketch,
    question: async () => ({ ok: true }),
    agent: async () => ({ reply: 'קיבלתי' }),
    tools: {}, playbook: { voice: {} },
  });
  h._unreadForTest().clear();
  if (late.length) h._unreadForTest().set(`${BIZ}:${FROM}`, new Map(late.map((n) => [`wamid.${n}`, Date.now()])));
  return w;
}
const cancelToDiva = (w) => w.telegram.some((t) => t.includes('אישר/ה ביטול'));

test('splitTurn: the late message is in the burst once, not in the history; without the waiting ids the cut as before', () => {
  const rows = [
    { direction: 'in', handled: 'client_mode', wa_message_id: 'a', text: 'שאלה', created_at: new Date(Date.now() - 3000).toISOString() },
    { direction: 'in', handled: 'client_mode', wa_message_id: 'b', text: 'ועוד', created_at: new Date(Date.now() - 2000).toISOString() },
    { direction: 'out', handled: 'client_mode', sent_text: 'תשובה', created_at: new Date(Date.now() - 1000).toISOString() },
  ];
  const old = h.splitTurn(rows);
  assert.deepEqual(old.burst, []);
  assert.equal(old.lateAt, null);
  const r = h.splitTurn(rows, Date.now(), new Set(['b']));
  assert.deepEqual(r.burst.map((x) => x.text), ['ועוד']);
  assert.deepEqual(r.history.map((m) => m.content), ['שאלה', 'תשובה']);
  assert.equal(r.lateAt, Date.parse(rows[1].created_at));
});

test('a late "כן" written before the cancel question was sent never confirms it: the question again, with its buttons', async () => {
  const w = world({ rows: [['רוצה לבטל', 0], ['כן', 1], [CANCEL_Q, 2, 'out']], q: 2, late: [2] });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact });
  assert.ok(!cancelToDiva(w), 'no cancel');
  assert.equal(w.phoneOnly.length, 0, 'nothing recorded through the portal');
  assert.equal(w.buttons.length, 1);
  assert.equal(w.buttons[0].text, CANCEL_Q, 'the same question, word for word');
  assert.equal(w.saved.at(-1)?.sent_text, CANCEL_Q);
  assert.equal(h._unreadForTest().size, 0, 'read once');
});

test('a late second "כן" after a cancel already answered: no second cancel, nothing more sent', async () => {
  const w = world({ rows: [[CANCEL_Q, 0, 'out'], ['כן', 1], ['כן', 1.5], ['העברתי לדיוה', 3, 'out']], q: 0, late: [3] });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact });
  assert.ok(!cancelToDiva(w), 'no second cancel');
  assert.equal(w.sent.length + w.buttons.length, 0);
});

test('a late message that is not a confirmation is answered as usual, once', async () => {
  const w = world({ rows: [['שאלה', 0], ['ומה עם הלוגו?', 1], ['תשובה', 2, 'out']], late: [2] });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact });
  assert.equal(w.phoneOnly.length, 1);
  assert.equal(w.phoneOnly[0].message, 'ומה עם הלוגו?');
});

test('control: "כן" written after the cancel question is its confirmation (as before)', async () => {
  const w = world({ rows: [['רוצה לבטל', 0], [CANCEL_Q, 2, 'out'], ['כן', 3]], q: 2 });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact });
  assert.ok(cancelToDiva(w), 'the cancel reaches Diva');
});
