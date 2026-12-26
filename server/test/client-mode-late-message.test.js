// A message stored while Lizi built an answer (task 137caa25) is answered by the next turn — read as the client wrote
// it: a question Lizi sent after it was not seen by the client, so a late "כן" never confirms it.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const h = await import('../lib/client-mode/handler.js');
const realSketch = await import('../lib/client-mode/x2-sketch.js');

const BIZ = 'biz-late';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const contact = { name: 'דיוה', clients: [], booster: { status: 'x2_live', business: 'העסק' } };
const CANCEL_Q = 'לבטל את המנוי ולקבל החזר מלא?';

function world({ late }) {
  process.env.LIZI_X2 = 'on'; process.env.LIZI_X2_BUSINESS_ID = BIZ;
  const t0 = Date.now() - 60_000;
  const at = (s) => new Date(t0 + s * 1000).toISOString();
  // in1 "רוצה לבטל" → (in2 "כן" while the answer is built) → out1 the cancel question. Not late: "כן" after out1.
  const yes = { id: 2, direction: 'in', handled: 'client_mode', message_type: 'text', wa_message_id: 'wamid.yes', text: 'כן', created_at: at(late ? 1 : 3) };
  const rows = [
    { id: 1, direction: 'in', handled: 'client_mode', message_type: 'text', wa_message_id: 'wamid.wish', text: 'רוצה לבטל', created_at: at(0) },
    { id: 3, direction: 'out', handled: 'client_mode', message_type: 'text', text: CANCEL_Q, sent_text: CANCEL_Q, created_at: at(2) },
    yes,
  ].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const q = { kind: 'buttons', ids: new Set(['x2x:yes', 'x2x:no']), at: Date.parse(at(2)), answered: false, menu: false,
    args: { businessId: BIZ, text: CANCEL_Q, buttons: [{ id: 'x2x:yes', title: 'כן, לבטל' }, { id: 'x2x:no', title: 'לא, להמשיך' }] } };
  const w = { sent: [], telegram: [], phoneOnly: [] };
  h._setDbForTest({ async recentRows() { return rows.slice(); }, async requestOfSent() { return null; }, async saveOut() {}, async saveMedia() {}, async hasAnswered() { return true; } });
  h._setDepsForTest({
    standdown: async () => false,
    shadow: { isShadow: async () => false },
    send: async (m) => { w.sent.push(m); return { messages: [{ id: 'w1' }] }; },
    sendButtons: async (m) => { w.sent.push(m); return { messages: [{ id: 'w1' }] }; },
    sendTelegram: async (t) => { w.telegram.push(String(t)); return true; },
    menus: { menusOn: () => true, expressState: async () => ({ status: 'x2_live', stage: 6, source: 'booster' }) },
    lastQuestion: { openQuestionOf: () => q, lastQuestionOf: () => q, answeredByText: () => false },
    phoneOnly: async (a) => { w.phoneOnly.push(a); return null; },
    sketch: realSketch,
    question: async () => ({ ok: true }),
    agent: async () => ({ reply: 'קיבלתי' }),
    tools: {}, playbook: { voice: {} },
  });
  h._unreadForTest().clear();
  if (late) h._unreadForTest().set(`${BIZ}:${FROM}`, new Map([['wamid.yes', Date.now()]]));
  return w;
}

test('splitTurn: the late message is the burst, the answer sent after it is not in its history', () => {
  const rows = [
    { direction: 'in', handled: 'client_mode', wa_message_id: 'a', text: 'שאלה', created_at: new Date(Date.now() - 3000).toISOString() },
    { direction: 'in', handled: 'client_mode', wa_message_id: 'b', text: 'ועוד', created_at: new Date(Date.now() - 2000).toISOString() },
    { direction: 'out', handled: 'client_mode', sent_text: 'תשובה', created_at: new Date(Date.now() - 1000).toISOString() },
  ];
  const old = h.splitTurn(rows);
  assert.deepEqual(old.burst, [], 'without the waiting ids: the cut at the last answer, as before');
  assert.equal(old.lateAt, null);
  const r = h.splitTurn(rows, Date.now(), new Set(['b']));
  assert.deepEqual(r.burst.map((x) => x.text), ['ועוד']);
  assert.deepEqual(r.history.map((m) => m.content), ['שאלה']);
  assert.ok(!r.seen.some((x) => x.direction === 'out'), 'the answer after it is not what the client saw');
  assert.equal(r.lateAt, Date.parse(rows[1].created_at));
});

test('a late "כן" written before the cancel question was sent never confirms the cancel', async () => {
  const w = world({ late: true });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact });
  assert.ok(!w.telegram.some((t) => t.includes('אישר/ה ביטול')), 'no cancel confirmed to Diva');
  assert.ok(w.phoneOnly.every((a) => !a.history.some((m) => m.content === CANCEL_Q)), 'the unseen question is not in the history');
  assert.equal(h._unreadForTest().size, 0, 'read once');
});

test('control: the same "כן" written after the cancel question is its confirmation (as before)', async () => {
  const w = world({ late: false });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact });
  assert.ok(w.telegram.some((t) => t.includes('אישר/ה ביטול')), 'the cancel reaches Diva');
});
