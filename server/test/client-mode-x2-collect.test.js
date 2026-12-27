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
  const w = { rows, sent: [], telegram: [], questions: [], agent: 0, site: { status: 'x2_live', stage: 6, source: 'booster' } };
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
    menus: { menusOn: () => true, expressState: async () => w.site, handlePaidMenu: async () => null },
    lastQuestion: { ...lqReal, openQuestionOf: () => q, lastQuestionOf: () => q },
    phoneOnly: async () => null,
    sketch: realSketch,
    question: async (a) => { w.questions.push(a); return { ok: true }; },
    agent: async () => { w.agent++; return { reply: 'סוכן' }; },
    tools: {}, playbook: { voice: {} },
    // Media (part 4): a fake WhatsApp download — JPEG / Ogg bytes by the media id, 'big' over 16MB; no transcription.
    media: {
      token: async () => 'tok',
      download: async (id) => (id.startsWith('big') ? { too_large: true, size: 20e6 }
        : { bytes: Buffer.from(id.startsWith('aud') ? [0x4f, 0x67, 0x67, 0x53, 0, 0, 0, 0] : [0xff, 0xd8, 0xff, 0xe0, 1, 2]), size: 6 }),
      transcribe: async () => w.transcript ?? null,
    },
  });
  // The stage (part 3): none known by default → Diva, as before. w.state / w.portalRes / w.boosterRes set per test.
  w.state = null; w.portal = []; w.materials = []; w.notes = [];
  w.portalRes = () => ({ ok: true, joined: false, id: 'req-1', units: 1, over_quota: false });
  w.boosterRes = () => ({ ok: true });
  C._setDepsForTest({
    question: async (a) => { w.questions.push(a); return { ok: true }; },
    state: async (f, n, o) => { w.stateOpts = o; return w.state; },
    tools: { x_request: async (a) => { w.portal.push(a); return w.portalRes(a); } },
    materials: async (a) => { w.materials.push(a); return w.boosterRes(a); },
    sketch: async (a) => { w.notes.push(a); return w.boosterRes(a); },
  });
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
  // A photo / file / voice note of the client (one message per item), then one turn.
  w.sayMedia = async (...items) => {
    for (const it of items) {
      add({ direction: 'in', message_type: it.type, text: it.caption ?? null, wa_message_id: `wi${n + 1}`, media: [{ id: it.id, type: it.type, caption: it.caption ?? null, filename: it.filename ?? null }] });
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
  C._setDepsForTest({ question: async () => ({ ok: false, error: 'down' }), state: async () => null });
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
  w.site = { status: 'x2_building', stage: 5, source: 'booster' }; // not live: a typed change is not collected (item 7)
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

// ── Part 3 (task daadcb01): the confirm opens the request by the stage ─────────────────────────────────────────────
const live = { status: 'x2_live', stage: 6, quota: { requests_month: 10, used: 2, packs_left: 0 } };
const GO = { tap: 'להתחיל לעבוד על זה' };

test('live: the confirm opens ONE portal request with the list → OPENED_TEXT and its buttons; a double tap opens nothing more', async () => {
  const w = world();
  w.state = live;
  await w.open();
  await w.say('שינוי ראשון\nשינוי שני');
  const done = await w.say(GO);
  assert.equal(done.text, R.OPENED_TEXT);
  assert.deepEqual(done.buttons, R.MORE_BUTTONS);
  assert.deepEqual(w.portal, [{ changes: ['שינוי ראשון', 'שינוי שני'], mode: 'all' }]);
  const row = w.rows.filter((r) => r.message_type === C.LIST_TYPE).at(-1);
  assert.equal(row.media[0].route, 'portal');
  assert.equal(row.media[0].request_id, 'req-1');
  assert.equal(w.questions.length, 0, 'nothing to Diva');
  const again = await w.say(GO);
  assert.equal(again.text, R.OPENED_TEXT);
  assert.deepEqual(again.buttons, R.MORE_BUTTONS, 'the same answer, its buttons too (real environment 26.12: they were dropped)');
  assert.equal(w.portal.length, 1, 'never a second request');
  // two taps in one turn: one call
  const w2 = world(); w2.state = live;
  await w2.open(); await w2.say('שינוי');
  await w2.say(GO, GO);
  assert.equal(w2.portal.length, 1);
});

test('live: the same list again (joined) → the same OPENED_TEXT', async () => {
  const w = world();
  w.state = live;
  w.portalRes = () => ({ ok: true, joined: true, id: 'req-0' });
  await w.open(); await w.say('שינוי');
  assert.equal((await w.say('כן')).text, R.OPENED_TEXT);
  assert.equal(w.list().state, 'done');
});

test('live, over the month: the existing three choices (shortText / shortButtons) from what is left', async () => {
  const w = world();
  w.state = { ...live, quota: { requests_month: 10, used: 9, packs_left: 0 } };
  w.portalRes = () => ({ ok: true, joined: false, id: 'req-9', units: 2, over_quota: true });
  await w.open();
  await w.say('1\n2\n3\n4\n5\n6');
  const done = await w.say({ tap: 'כן, מאשרים' });
  assert.equal(done.text, R.shortText(2, 1, 10));
  assert.deepEqual(done.buttons, R.shortButtons(1));
  assert.equal(w.rows.filter((r) => r.message_type === C.LIST_TYPE).at(-1).media[0].route, 'quota');
  const again = await w.say(GO);
  assert.equal(again.text, done.text);
  assert.equal(w.stateOpts?.fresh, true, 'the confirm reads the stage and the month fresh, not a cached copy');
  assert.deepEqual(again.buttons, R.shortButtons(1), 'an old copy of the tap: the same three choices again');
  assert.equal(w.portal.length, 1);
});

test('live, the portal fails or answers not_live → the list to Diva with one line why, SKETCH_FAILED; the list is kept', async () => {
  for (const [res, why] of [[{ ok: false, error: 'network' }, 'לא נפתחה בפורטל (network)'], [{ ok: false, error: 'not_live', status: 409 }, 'האתר עוד לא באוויר לפי הפורטל']]) {
    const w = world();
    w.state = live;
    w.portalRes = () => res;
    await w.open(); await w.say('שינוי ראשון');
    const done = await w.say(GO);
    assert.equal(done.text, realSketch.SKETCH_FAILED);
    assert.equal(w.questions.length, 1);
    assert.ok(w.questions[0].text.includes(why), w.questions[0].text);
    assert.ok(w.questions[0].text.includes('1. שינוי ראשון'));
    const row = w.rows.filter((r) => r.message_type === C.LIST_TYPE).at(-1);
    assert.deepEqual(row.media[0].changes, ['שינוי ראשון']);
    assert.equal(row.media[0].route, 'diva');
  }
});

test('sketches in work (stage 3): the whole list in the client\'s materials in Booster → X2_MATERIALS_KEPT', async () => {
  const w = world();
  w.state = { status: 'x2_sketching', stage: 3 };
  await w.open(); await w.say('לוגו כחול', 'טלפון 03');
  const done = await w.say(GO);
  assert.equal(done.text, T.X2_MATERIALS_KEPT);
  assert.equal(w.materials.length, 1);
  assert.equal(w.materials[0].kind, 'text');
  assert.equal(w.materials[0].text, '1. לוגו כחול\n2. טלפון 03');
  assert.equal(w.portal.length, 0);
  // Booster did not keep them → Diva, SKETCH_FAILED
  const w2 = world();
  w2.state = { status: 'x2_sketching', stage: 3 };
  w2.boosterRes = () => ({ ok: false, error: 'down' });
  await w2.open(); await w2.say('לוגו');
  assert.equal((await w2.say(GO)).text, realSketch.SKETCH_FAILED);
  assert.equal(w2.questions.length, 1);
});

test('sketches sent / building (stages 4–5): the notes of the sketch in Booster; no sketch chosen → the choice first', async () => {
  const w = world();
  w.state = { status: 'x2_revisions', stage: 4 };
  await w.open(); await w.say('כותרת גדולה יותר', 'צבע אחר');
  const done = await w.say(GO);
  assert.equal(done.text, realSketch.SKETCH_NOTES_DONE);
  assert.deepEqual(w.notes.map((n) => [n.action, n.text]), [['notes', 'כותרת גדולה יותר\nצבע אחר']]);
  const w2 = world();
  w2.state = { status: 'x2_sketches_sent', stage: 4 };
  w2.boosterRes = () => ({ ok: false, error: 'no_sketch_chosen' });
  await w2.open(); await w2.say('כותרת');
  const pick = await w2.say(GO);
  assert.equal(pick.text, realSketch.SKETCH_PICK);
  assert.deepEqual(pick.buttons, realSketch.SKETCH_PICK_BUTTONS);
  assert.ok(w2.telegram.some((t) => t.includes('לפני שבחר/ה סקיצה') && t.includes('1. כותרת')));
  const w3 = world();
  w3.state = { status: 'x2_building', stage: 5 };
  w3.boosterRes = () => ({ ok: false, error: 'not_in_revisions' });
  await w3.open(); await w3.say('כותרת');
  assert.equal((await w3.say(GO)).text, realSketch.SKETCH_FAILED);
  assert.equal(w3.questions.length, 1);
});

test('any other stage (before the sketches, unknown) → Diva in the client\'s words, SKETCH_FAILED', async () => {
  const w = world();
  w.state = { status: 'x2_checkout', stage: 2 };
  await w.open(); await w.say('שינוי');
  assert.equal((await w.say(GO)).text, realSketch.SKETCH_FAILED);
  assert.match(w.questions[0].text, /בשלב 2 מתוך 6/);
  assert.equal(w.portal.length + w.materials.length + w.notes.length, 0);
});

test('item 7: a change typed with no "בקשת עדכון" by a live client opens the list only when sure', async () => {
  const w = world();
  const out = await w.say('תשנו את הכותרת ל"ברוכים הבאים"');
  assert.equal(out.text, GOT);
  assert.deepEqual(w.list(), { state: 'got', changes: ['תשנו את הכותרת ל"ברוכים הבאים"'] });
  // not sure → as before (no list)
  for (const text of ['אפשר לשנות את הכותרת?', 'הכותרת לא נראית טוב', 'לבטל את המנוי', 'היי']) {
    const x = world();
    await x.say(text);
    assert.equal(x.list(), null, text);
  }
  assert.equal(C.typedRequest({ burst: [{ message_type: 'text', text: 'להוסיף תמונה בדף הבית' }], openQ: { ids: new Set(['x2x:yes']) } }), null, 'a question open');
  assert.deepEqual(C.typedRequest({ burst: [{ message_type: 'text', text: 'היי, אפשר להוסיף תמונה בדף הבית' }] }), ['היי, אפשר להוסיף תמונה בדף הבית']);
  assert.equal(C.typedRequest({ burst: [{ message_type: 'text', text: 'להוסיף תמונה' }], lastOut: { message_type: 'text', sent_text: T.X2_ASK } }), null, 'the answer to "יש לי שאלה"');
});

test('a tap on Lizi\'s own quota answer goes to Booster\'s waiting request (no id); any other message of hers → as before', async () => {
  const RC = await import('../lib/client-mode/x2-request-choice.js');
  const choices = [];
  const sent = [];
  RC._setDepsForTest({ io: {
    outboxRow: async () => null,
    quotaList: async (b, f, wa) => (wa === 'wq1' ? { type: C.LIST_TYPE, state: 'done', route: 'quota' } : null),
    sendChoice: async (a) => { choices.push(a); return { ok: true, changes: 5 }; },
    sendButtons: async (m) => { sent.push(m); return { messages: [{ id: 'x' }] }; },
    saveOut: async () => {}, notify: async () => {},
  } });
  const tap = (ctx) => ({ type: 'interactive', context: { id: ctx }, interactive: { type: 'button_reply', button_reply: { id: 'x2r:part', title: 'רק הראשון' } } });
  const r = await RC.handleRequestChoice({ businessId: BIZ, from: FROM, contact, message: tap('wq1') });
  assert.equal(r?.handled, true);
  assert.deepEqual(choices, [{ phone: '0528250088', requestId: null, choice: 'part' }]);
  assert.equal(sent[0].text, RC.partText(5));
  assert.equal(await RC.handleRequestChoice({ businessId: BIZ, from: FROM, contact, message: tap('other') }), null);
  RC._setDepsForTest({});
});

// ── part 4: a photo, a file or a voice note as an update (task f7567d50) ──────────────────────────────────────────

test('a photo with a caption in an open list: one update (caption + the mark), kept at once in the lead\'s materials', async () => {
  const w = world();
  await w.open();
  const out = await w.sayMedia({ type: 'image', id: 'img1', caption: 'זאת התמונה לראש העמוד' });
  assert.equal(out.text, GOT);
  assert.deepEqual(out.buttons.map((b) => b.title), ['עדכון נוסף', 'להתחיל לעבוד על זה']);
  assert.deepEqual(w.list().changes, [`זאת התמונה לראש העמוד ${C.FILE_MARK('image')}`]);
  assert.equal(w.materials.length, 1);
  assert.equal(w.materials[0].kind, 'image');
  assert.equal(w.materials[0].text, 'זאת התמונה לראש העמוד');
  assert.equal(w.materials[0].file.mime, 'image/jpeg');
  assert.ok(w.materials[0].messageId, 'once by its WhatsApp id');
  assert.equal(w.telegram.length, 0, 'nothing to Diva');
  assert.equal(w.agent, 0);
});

test('a photo with no caption → the mark alone; a file and text together → two updates, one answer', async () => {
  const w = world();
  await w.open();
  await w.sayMedia({ type: 'image', id: 'img2' });
  assert.deepEqual(w.list().changes, [C.FILE_MARK('image')]);
  add2(w, 'לשים את הקובץ בעמוד אודות');
  await w.sayMedia({ type: 'document', id: 'doc1', filename: 'menu.pdf' });
  assert.equal(w.sent.length, 1);
  assert.deepEqual(w.list().changes, [C.FILE_MARK('image'), 'לשים את הקובץ בעמוד אודות', C.FILE_MARK('document')]);
  assert.equal(w.materials.length, 2);
});

test('a voice note with no transcript (as live): counted, saved, and one line to Diva', async () => {
  const w = world();
  await w.open();
  const out = await w.sayMedia({ type: 'audio', id: 'aud1' });
  assert.equal(out.text, GOT);
  assert.deepEqual(w.list().changes, [C.FILE_MARK('audio')]);
  assert.equal(w.materials.length, 1);
  assert.equal(w.materials[0].kind, 'audio');
  assert.equal(w.telegram.length, 1);
  assert.ok(w.telegram[0].includes('הקלטה בלי תמלול'), w.telegram[0]);
  // With a transcript: its words are the update, nothing to Diva.
  const w2 = world();
  w2.transcript = 'להחליף את הכותרת';
  await w2.open();
  await w2.sayMedia({ type: 'audio', id: 'aud2' });
  assert.deepEqual(w2.list().changes, [`להחליף את הכותרת ${C.FILE_MARK('audio')}`]);
  assert.equal(w2.telegram.length, 0);
});

test('the fifth update a photo → the approved 5 line; a file Booster could not keep / too large → counted, one line to Diva', async () => {
  const w = world();
  await w.open();
  await w.say('א1', 'א2', 'א3', 'א4');
  const out = await w.sayMedia({ type: 'image', id: 'img5' });
  assert.equal(out.text, FIVE);
  const w2 = world();
  w2.boosterRes = () => ({ ok: false, error: 'down' });
  await w2.open();
  assert.equal((await w2.sayMedia({ type: 'image', id: 'img6' })).text, GOT);
  assert.equal(w2.list().changes.length, 1);
  assert.equal(w2.telegram.length, 1);
  assert.ok(w2.telegram[0].includes('down'));
  const w3 = world();
  await w3.open();
  await w3.sayMedia({ type: 'video', id: 'big1' });
  assert.equal(w3.list().changes.length, 1);
  assert.equal(w3.materials.length, 0, 'never sent: not downloaded');
  assert.ok(w3.telegram[0].includes('too_large'));
});

test('a photo with no list open: as before (not collected, nothing kept by the list)', async () => {
  const w = world();
  await w.sayMedia({ type: 'image', id: 'img7', caption: 'תשנו את זה' });
  assert.equal(w.list(), null);
});

test('the confirm after a photo (live): the portal request has the caption with the mark', async () => {
  const w = world();
  w.state = { status: 'x2_live', stage: 6, quota: {} };
  await w.open();
  await w.sayMedia({ type: 'image', id: 'img8', caption: 'הלוגו החדש' });
  await w.say(GO);
  assert.equal(w.portal.length, 1);
  assert.deepEqual(w.portal[0].changes, [`הלוגו החדש ${C.FILE_MARK('image')}`]);
});

function add2(w, text) { w.rows.push({ id: w.rows.length + 1000, handled: 'client_mode', direction: 'in', message_type: 'text', text, wa_message_id: `wt${w.rows.length}`, created_at: new Date(Date.parse(w.rows.at(-1).created_at) + 500).toISOString() }); }

test('expressState { fresh }: past the cached copy — the month as the portal holds it now (real environment 26.12)', async () => {
  // The portal's state is cached 10 minutes; a request that went to work in between fills the month, and the cached copy
  // still says 10 left: Lizi's three choices then told "10 left" and Booster's round sent the true numbers after them.
  let calls = 0;
  let quota = { requests_month: 10, used: 0 };
  menus._setDepsForTest({ fetchXState: async () => { calls++; return { status: 'x2_live', stage: 6, quota: { ...quota } }; } });
  assert.equal((await menus.expressState(FROM)).quota.used, 0);
  quota = { requests_month: 10, used: 10 };
  assert.equal((await menus.expressState(FROM)).quota.used, 0, 'the cache, as before');
  assert.equal((await menus.expressState(FROM, Date.now(), { fresh: true })).quota.used, 10);
  assert.equal((await menus.expressState(FROM)).quota.used, 10, 'the fresh read is kept');
  assert.equal(calls, 2);
  // The portal does not answer the fresh read: the cached copy, as before (the request call then fails on its own).
  menus._setDepsForTest({ fetchXState: async () => { calls++; if (calls === 2) return { status: 'x2_live', stage: 6, quota: { requests_month: 10, used: 3 } }; throw new Error('fetch failed'); } });
  calls = 1;
  const PH = '0528250088';
  await menus.expressState(PH, Date.now(), { fresh: true });
  assert.equal((await menus.expressState(PH, Date.now(), { fresh: true })).quota.used, 3);
  menus._setDepsForTest({});
});

// ── The one reminder of a list nobody tapped (task b137a6c2, x2-followups.js): after it, the list answers as before ──
const REMIND = 'העדכונים שכתבתם שמורים אצלי. להתחיל לעבוד עליהם?';
// The reminder row, as the sweep writes it: the list's state and changes, and its mark.
const remindRow = (w) => {
  const l = w.list();
  w.rows.push({ id: 9000 + w.rows.length, direction: 'out', message_type: C.LIST_TYPE, text: REMIND, sent_text: REMIND, handled: 'client_mode',
    media: C.listMedia(l.state, l.changes, { reminded: true, reminded_at: new Date().toISOString() }), created_at: new Date().toISOString() });
};
// The same client turn after the first wording and after the reminder → the same answer, the same list.
async function sameAfterReminder(msg, setup = (w) => { w.state = live; }) {
  // One world at a time (the handler's seams are global).
  const a = world(); setup(a); await a.open(); await a.say('שינוי ראשון');
  const ra = await a.say(msg);
  const b = world(); setup(b); await b.open(); await b.say('שינוי ראשון'); remindRow(b);
  const rb = await b.say(msg);
  return { a, b, ra, rb };
}

test('reminder: the approved text word for word, the buttons of X2_COLLECT_GOT_BUTTONS', () => {
  assert.equal(T.X2_COLLECT_REMIND, REMIND);
});

test('after the reminder: "להתחיל לעבוד על זה" opens the request once, as after the first wording', async () => {
  const { a, b, ra, rb } = await sameAfterReminder(GO);
  assert.equal(rb.text, R.OPENED_TEXT);
  assert.deepEqual([rb.text, rb.buttons], [ra.text, ra.buttons]);
  assert.deepEqual(b.portal, a.portal);
  assert.deepEqual(b.portal, [{ changes: ['שינוי ראשון'], mode: 'all' }]);
  await b.say(GO);
  assert.equal(b.portal.length, 1, 'a double tap opens nothing more');
});

test('after the reminder: "כן" confirms, "עדכון נוסף" asks what else, a typed update is added — as after the first wording', async () => {
  for (const msg of ['כן', { tap: 'עדכון נוסף' }, 'להוסיף את שעות הפתיחה']) {
    const { a, b, ra, rb } = await sameAfterReminder(msg);
    assert.deepEqual([rb.text, rb.buttons], [ra.text, ra.buttons], JSON.stringify(msg));
    assert.deepEqual({ state: b.list().state, changes: b.list().changes }, a.list(), JSON.stringify(msg));
    assert.deepEqual(b.portal, a.portal);
  }
});

test('after the reminder: a new update keeps the mark on the list (no second reminder for it); a new list has none', async () => {
  const w = world(); w.state = live;
  await w.open(); await w.say('שינוי ראשון'); remindRow(w);
  const at = w.list().reminded_at;
  await w.say('שינוי שני');
  assert.deepEqual(w.list(), { state: 'got', changes: ['שינוי ראשון', 'שינוי שני'], reminded_at: at });
  await w.say({ tap: 'עדכון נוסף' });
  assert.equal(w.list().reminded_at, at);
  await w.say(GO);
  await w.open();
  await w.say('רשימה חדשה');
  assert.equal(w.list().reminded_at, undefined, 'a new list may get its own reminder');
});
