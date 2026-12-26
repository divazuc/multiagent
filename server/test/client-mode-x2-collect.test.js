// Collecting an express client's update request after "בקשת עדכון" (task d2449325, part 2): each message is an update,
// answered at once in Diva's approved words; the list lives in the database and holds through a restart; anything that
// is not an update goes its own way and the list stays.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const h = await import('../lib/client-mode/handler.js');
const C = await import('../lib/client-mode/x2-collect.js');
const T = await import('../lib/client-mode/x2-texts.js');
const R = await import('../lib/client-mode/x2-requests.js');
const menus = await import('../lib/client-mode/x2-menus.js');
const lqReal = await import('../lib/client-mode/x2-last-question.js');
const realSketch = await import('../lib/client-mode/x2-sketch.js');

const BIZ = 'biz-collect';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const contact = { name: 'דיוה', clients: [], booster: { status: 'x2_live', business: 'העסק' }, express: true };
const GOT = 'קיבלתי! יש עדכון נוסף, או להתחיל לעבוד על זה?';
const NEXT = 'מה עוד תרצו לעדכן?';
const FIVE = 'קיבלתי! הגענו ל-5 שינויים בבקשה הזאת. להתחיל לעבוד עליהם?';

function world({ q = null } = {}) {
  process.env.LIZI_X2 = 'on'; process.env.LIZI_X2_BUSINESS_ID = BIZ;
  let t = Date.now() - 300_000;
  let n = 0;
  const rows = [];
  const w = { rows, sent: [], telegram: [], questions: [], agent: 0 };
  const add = (r) => { rows.push({ id: ++n, handled: 'client_mode', created_at: new Date(t += 1000).toISOString(), ...r }); };
  const db = {
    async recentRows() { return rows.slice(-30); },
    async lastList() { return rows.filter((r) => r.direction === 'out' && r.message_type === C.LIST_TYPE).at(-1) ?? null; },
    async requestOfSent() { return null; }, async saveMedia() {}, async hasAnswered() { return true; },
    async saveOut(r) { add(r); },
  };
  h._setDbForTest(db);
  h._setDepsForTest({
    standdown: async () => false, armStanddown: async () => {},
    shadow: { isShadow: async () => false },
    send: async (m) => { w.sent.push(m); return { messages: [{ id: `wo${n}` }] }; },
    sendButtons: async (m) => { w.sent.push(m); return { messages: [{ id: `wo${n}` }] }; },
    sendTelegram: async (x) => { w.telegram.push(String(x)); return true; },
    menus: { menusOn: () => true, expressState: async () => ({ status: 'x2_live', stage: 6, source: 'booster' }), handlePaidMenu: async () => null },
    lastQuestion: { ...lqReal, openQuestionOf: () => q, lastQuestionOf: () => q },
    phoneOnly: async () => null,
    sketch: realSketch,
    question: async (a) => { w.questions.push(a); return { ok: true }; },
    agent: async () => { w.agent++; return { reply: 'סוכן' }; },
    tools: {}, playbook: { voice: {} },
  });
  C._setDepsForTest({ question: async (a) => { w.questions.push(a); return { ok: true }; } });
  h._unreadForTest().clear();
  w.db = db;
  // The client's message(s), then one turn.
  w.say = async (...texts) => {
    for (const x of texts) {
      const tap = typeof x === 'object';
      add({ direction: 'in', message_type: tap ? 'interactive' : 'text', text: tap ? x.tap : x, wa_message_id: `wi${n + 1}` });
    }
    w.sent.length = 0;
    await h.answerTurn({ businessId: BIZ, from: FROM, contact });
    return w.sent.at(-1) ?? null;
  };
  w.open = async () => add({ direction: 'out', message_type: C.LIST_TYPE, text: T.X2_UPDATE_ASK, sent_text: T.X2_UPDATE_ASK, media: C.listMedia('ask', []) });
  w.list = () => C.listOf(rows.filter((r) => r.message_type === C.LIST_TYPE).at(-1));
  return w;
}

test('the approved texts, word for word; both button titles fit WhatsApp (20)', () => {
  assert.equal(T.X2_COLLECT_GOT, GOT);
  assert.equal(T.X2_COLLECT_NEXT, NEXT);
  assert.equal(T.X2_COLLECT_FIVE, FIVE);
  assert.deepEqual(T.X2_COLLECT_GOT_BUTTONS.map((b) => b.title), ['עדכון נוסף', 'להתחיל לעבוד על זה']);
  assert.deepEqual(T.X2_COLLECT_FIVE_BUTTONS.map((b) => b.title), ['להתחיל לעבוד על זה']);
  for (const b of T.X2_COLLECT_GOT_BUTTONS) assert.ok(b.title.length <= 20);
});

test('updatesOf: one per line, numbering and bullets off, empty lines out', () => {
  assert.deepEqual(C.updatesOf('1. לשנות כותרת\n2) להוסיף טלפון\n\n• להחליף תמונה'), ['לשנות כותרת', 'להוסיף טלפון', 'להחליף תמונה']);
  assert.deepEqual(C.updatesOf('לשנות את הצבע לכחול'), ['לשנות את הצבע לכחול']);
});

test('notAnUpdate: questions, cancel and billing are not updates; a change asked as a question is', () => {
  for (const t of ['מתי זה יהיה מוכן?', 'כמה זה עולה', 'איך מעלים תמונה', 'למה זה לוקח זמן', 'האם יש אחריות', 'מה המצב?', 'אני רוצה לבטל', 'מתי החיוב הבא?', 'קיבלתי חשבונית?', 'זה עובד בנייד?']) {
    assert.ok(C.notAnUpdate(t), t);
  }
  for (const t of ['אפשר לשנות את הכותרת?', 'תשנו את הצבע לכחול', 'להוסיף את שעות הפתיחה', 'הטלפון באתר לא נכון']) assert.ok(!C.notAnUpdate(t), t);
});

test('one update → the approved line with its two buttons; the list is on the row in the database', async () => {
  const w = world();
  await w.open();
  const out = await w.say('לשנות את הכותרת ל"ברוכים הבאים"');
  assert.equal(out.text, GOT);
  assert.deepEqual(out.buttons.map((b) => b.title), ['עדכון נוסף', 'להתחיל לעבוד על זה']);
  assert.deepEqual(w.list(), { state: 'got', changes: ['לשנות את הכותרת ל"ברוכים הבאים"'] });
  assert.equal(w.agent, 0, 'no model');
  assert.equal(w.questions.length, 0, 'nothing to Diva yet');
});

test('two messages together → two updates, one answer; a numbered list → one update per line', async () => {
  const w = world();
  await w.open();
  await w.say('להחליף את הלוגו', 'לתקן את הטלפון');
  assert.equal(w.sent.length, 1);
  assert.deepEqual(w.list().changes, ['להחליף את הלוגו', 'לתקן את הטלפון']);
  await w.say('1. להוסיף שעות פתיחה\n2. למחוק את העמוד הישן');
  assert.equal(w.list().changes.length, 4);
});

test('"עדכון נוסף" → "מה עוד תרצו לעדכן?", then the update is added', async () => {
  const w = world();
  await w.open();
  await w.say('שינוי ראשון');
  const more = await w.say({ tap: 'עדכון נוסף' });
  assert.equal(more.text, NEXT);
  assert.equal(more.buttons ?? null, null);
  assert.equal(w.list().state, 'more');
  const got = await w.say('שינוי שני');
  assert.equal(got.text, GOT);
  assert.deepEqual(w.list().changes, ['שינוי ראשון', 'שינוי שני']);
});

test('exactly 5 → the approved 5 line with one button; a sixth → the approved update-multi echo', async () => {
  const w = world();
  await w.open();
  await w.say('1. א\n2. ב\n3. ג\n4. ד');
  const five = await w.say('ה');
  assert.equal(five.text, FIVE);
  assert.deepEqual(five.buttons.map((b) => b.title), ['להתחיל לעבוד על זה']);
  const six = await w.say('ו');
  const changes = ['א', 'ב', 'ג', 'ד', 'ה', 'ו'];
  assert.equal(six.text, R.echoText(changes));
  assert.deepEqual(six.buttons, R.echoButtons(6));
  assert.deepEqual(six.buttons.map((b) => b.title), ['כן, מאשרים', 'לקצר את הרשימה']);
});

test('"לקצר את הרשימה" → the update ask; the next list replaces the old one', async () => {
  const w = world();
  await w.open();
  await w.say('1. א\n2. ב\n3. ג\n4. ד\n5. ה\n6. ו');
  const ask = await w.say({ tap: 'לקצר את הרשימה' });
  assert.equal(ask.text, T.X2_UPDATE_ASK);
  await w.say('1. א\n2. ב');
  assert.deepEqual(w.list(), { state: 'got', changes: ['א', 'ב'] });
});

test('"היי" in the middle → the open question again, the same buttons; the list unchanged', async () => {
  const w = world();
  await w.open();
  await w.say('שינוי ראשון');
  const again = await w.say('היי');
  assert.equal(again.text, GOT);
  assert.deepEqual(again.buttons.map((b) => b.title), ['עדכון נוסף', 'להתחיל לעבוד על זה']);
  assert.deepEqual(w.list().changes, ['שינוי ראשון']);
});

test('not an update in the middle: "נציג", a clear question, a cancel go their own way — the list stays', async () => {
  const w = world();
  await w.open();
  await w.say('שינוי ראשון');
  const before = w.rows.filter((r) => r.message_type === C.LIST_TYPE).length;
  const diva = await w.say('נציג');
  assert.equal(diva.text, T.X2_HANDOFF_DIVA);
  const q = await w.say('מתי זה יהיה מוכן?');
  assert.notEqual(q?.text, GOT);
  await w.say('אני רוצה לבטל את המנוי');
  assert.equal(w.rows.filter((r) => r.message_type === C.LIST_TYPE).length, before, 'no list row for them');
  assert.deepEqual(w.list().changes, ['שינוי ראשון']);
  // …and an update written later without a tap is added to the same list.
  const got = await w.say('להוסיף כתובת');
  assert.equal(got.text, GOT);
  assert.deepEqual(w.list().changes, ['שינוי ראשון', 'להוסיף כתובת']);
});

test('another question open (a cancel): its "כן" is its own, not the list\'s', async () => {
  const q = { kind: 'buttons', ids: new Set(['x2x:yes', 'x2x:no']), at: Date.now(), answered: false,
    args: { businessId: BIZ, text: 'לבטל?', buttons: [{ id: 'x2x:yes', title: 'כן, לבטל' }, { id: 'x2x:no', title: 'לא, להמשיך' }] } };
  const w = world({ q });
  await w.open();
  await w.say('שינוי ראשון');
  w.rows.push({ id: 999, direction: 'out', message_type: 'text', text: 'לבטל?', sent_text: 'לבטל?', handled: 'client_mode', created_at: new Date().toISOString() });
  const yes = await w.say('כן');
  assert.notEqual(yes?.text, GOT);
  assert.equal(w.questions.length === 0 || !w.questions.some((a) => a.text.includes('בקשת עדכון')), true, 'nothing confirmed');
  assert.equal(w.list().state, 'got');
});

test('after a restart (nothing in memory): the list from the database; a typed "כן" under the question confirms it, once', async () => {
  const w = world();
  await w.open();
  await w.say('שינוי ראשון', 'שינוי שני');
  lqReal._clearForTest(); h._unreadForTest().clear();
  const done = await w.say('כן');
  assert.equal(done.text, realSketch.SKETCH_FAILED);
  assert.equal(w.questions.length, 1);
  assert.match(w.questions[0].text, /1\. שינוי ראשון\n2\. שינוי שני/);
  assert.deepEqual(w.list(), { state: 'done', changes: ['שינוי ראשון', 'שינוי שני'] });
  // "להתחיל לעבוד על זה" again (an old copy): the same answer, nothing confirmed twice.
  const again = await w.say({ tap: 'להתחיל לעבוד על זה' });
  assert.equal(again.text, realSketch.SKETCH_FAILED);
  assert.equal(w.questions.length, 1);
});

test('the tap "להתחיל לעבוד על זה" confirms; Booster did not take it → a line to Diva with the list', async () => {
  const w = world();
  C._setDepsForTest({ question: async () => ({ ok: false, error: 'down' }) });
  await w.open();
  await w.say('שינוי ראשון');
  const done = await w.say({ tap: 'להתחיל לעבוד על זה' });
  assert.equal(done.text, realSketch.SKETCH_FAILED);
  assert.ok(w.telegram.some((t) => t.includes('אישר/ה בקשת עדכון') && t.includes('1. שינוי ראשון')));
});

test('a list 31 days old is not open; a portal contact is never collected (the agent, as before)', async () => {
  const w = world();
  w.rows.push({ id: 500, direction: 'out', message_type: C.LIST_TYPE, text: GOT, sent_text: GOT, media: C.listMedia('got', ['ישן']), handled: 'client_mode', created_at: new Date(Date.now() - 31 * 86400_000).toISOString() });
  assert.equal(C.openList(w.rows.at(-1)), null);
  assert.equal(C.collects({ clients: [{ client_ref: 'c1' }], booster: { status: 'x2_live' } }), false);
  assert.equal(C.collects(contact), true);
});

test('no list open: nothing changes (the turn goes on as before)', async () => {
  const w = world();
  const out = await w.say('לשנות את הכותרת');
  assert.notEqual(out?.text, GOT);
  assert.equal(w.list(), null);
});

test('quietKind: a message while the list is open is answered in the fast window', async () => {
  const w = world();
  h._setDepsForTest({ lastQuestion: { ...lqReal, openQuestionOf: () => null } });
  const msg = { type: 'text', text: { body: 'לשנות את הכותרת לבקשה ארוכה' } };
  assert.equal(await h.quietKind({ businessId: BIZ, from: FROM, message: msg }), 'normal');
  await w.open();
  assert.equal(await h.quietKind({ businessId: BIZ, from: FROM, message: msg }), 'fast');
});

test('"בקשת עדכון": a new list opens with the update ask; an open one goes on with "מה עוד תרצו לעדכן?"', async () => {
  process.env.LIZI_X2_MENUS = 'on';
  const saved = [];
  const sent = [];
  let last = null;
  menus._setDepsForTest({
    fetchXState: async () => ({ status: 'x2_live', stage: 6 }),
    io: {
      sendText: async (m) => { sent.push(m); return { messages: [{ id: 'm1' }] }; },
      sendButtons: async (m) => { sent.push(m); return { messages: [{ id: 'm1' }] }; },
      sendList: async (m) => { sent.push(m); return { messages: [{ id: 'm1' }] }; },
      notify: async () => {},
      saveOut: async (r) => { saved.push(r); last = r.message_type === C.LIST_TYPE ? { ...r, created_at: new Date().toISOString() } : last; },
      lastList: async () => last,
    },
  });
  const tap = { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'x2m:request', title: 'בקשת עדכון' } } };
  await menus.handlePaidMenu({ businessId: BIZ, from: FROM, contact, message: tap, text: null });
  assert.equal(sent.at(-1).text, T.X2_UPDATE_ASK);
  assert.deepEqual(C.listOf(saved.at(-1)), { state: 'ask', changes: [] });
  last = { ...last, media: C.listMedia('got', ['שינוי ראשון']) };
  await menus.handlePaidMenu({ businessId: BIZ, from: FROM, contact, message: tap, text: null });
  assert.equal(sent.at(-1).text, NEXT);
  assert.deepEqual(C.listOf(saved.at(-1)), { state: 'more', changes: ['שינוי ראשון'] }, 'the same list goes on');
  // A portal contact: the update ask as before, no list.
  await menus.handlePaidMenu({ businessId: BIZ, from: FROM, contact: { name: 'x', clients: [{ client_ref: 'c1', client_name: 'ע' }] }, message: tap, text: null });
  assert.equal(sent.at(-1).text, T.X2_UPDATE_ASK);
  assert.equal(saved.at(-1).message_type, 'text');
  menus._setDepsForTest({});
});
