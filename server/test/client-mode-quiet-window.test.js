// The quiet window by the message (task 64bdb9c3, 26.12.2026). Live, a typed "היי" of a paying client waited 30 s
// before Lizi answered (38 s in all); every test before ran with a 20 ms or 1.5 s window, so none saw it. Here the
// REAL default windows of handler.js, on node's mocked clock (no real waiting):
//   a message with a fixed answer → answered within 2 s (fails above 3 s); any other → 6 s;
//   a burst → one answer, at most 15 s from its first message — 30 s for photos / files / voice and while the client
//   answers the materials, fix or sketch-notes question, so no part is lost or answered apart.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const h = await import('../lib/client-mode/handler.js');
const texts = await import('../lib/client-mode/x2-texts.js');
const realSketch = await import('../lib/client-mode/x2-sketch.js');
// Warm the modules the turn imports on the way, so the mocked clock is the only thing that moves.
await Promise.all(['../lib/client-mode/x2-entry.js', '../lib/client-mode/x2-menus.js', '../lib/client-mode/x2-cancel.js',
  '../lib/client-mode/guards.js', '../lib/client-mode/updates.js', '../lib/client-mode/notify.js', '../lib/client-mode/media.js',
  '../lib/client-mode/x2-last-question.js', '../lib/booster-client.js'].map((m) => import(m)));

const BIZ = 'biz-quiet';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const contact = { name: 'דיוה', clients: [], booster: { status: 'x2_sketch_review' } };
const flush = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

function world({ lastOut = null, x2 = true } = {}) {
  if (x2) { process.env.LIZI_X2 = 'on'; process.env.LIZI_X2_BUSINESS_ID = BIZ; } else delete process.env.LIZI_X2;
  for (const k of ['LIZI_QUIET_FAST_MS', 'LIZI_QUIET_MS', 'LIZI_QUIET_MAX_MS', 'LIZI_QUIET_BATCH_MAX_MS']) delete process.env[k];
  const rows = lastOut ? [{ direction: 'out', created_at: new Date(Date.now() - 60_000).toISOString(), ...lastOut }] : [];
  // On the express business a paying client the portal knows by phone only; elsewhere a regular portal contact.
  const who = x2 ? contact : { name: 'מיכל', clients: [{ client_ref: 'c-1', client_name: 'מיכל בע"מ', contact_name: 'מיכל' }] };
  const w = { rows, sent: [], toBooster: [], fixes: [], notes: [], menus: 0, agent: [] };
  h._setDbForTest({ async recentRows() { if (w.readMs) await new Promise((r) => setTimeout(r, w.readMs)); return rows.slice(); }, async requestOfSent() { return null; }, async saveOut(r) { rows.push({ ...r, created_at: new Date().toISOString() }); }, async saveMedia() {} });
  h._setDepsForTest({
    // no quietMs: the real default windows
    standdown: async () => false,
    shadow: { isShadow: async () => false },
    send: async (m) => { w.sent.push(m); return { messages: [{ id: `w${w.sent.length}` }] }; },
    sendButtons: async (m) => { w.sent.push(m); return { messages: [{ id: `w${w.sent.length}` }] }; },
    sendTelegram: async () => true,
    media: { token: async () => 'tok', download: async () => ({ bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), size: 7, mime: 'image/jpeg' }) },
    menus: {
      menusOn: () => true,
      expressState: async () => ({ status: 'x2_sketch_review', stage: 3, source: 'booster' }),
      handlePaidMenu: async () => { w.menus++; w.sent.push({ text: 'menu' }); return { handled: true, done: 'status' }; },
    },
    lastQuestion: { openQuestionOf: () => null, answeredByText: () => false, lastQuestionOf: () => null },
    materials: async (a) => { w.toBooster.push(a); return { ok: true }; },
    updates: { FIX_TYPE: 'fix_question', recordFix: async (a) => { w.fixes.push(a); } },
    sketch: { ...realSketch, recordSketchNotes: async (a) => { w.notes.push(a); } },
    question: async () => ({ ok: true }),
    tools: {},
    playbook: { voice: {} },
    agent: async (input) => {
      w.agent.push(input);
      if (w.slowAgent) await w.slowAgent;
      if (w.agentMs) await new Promise((r) => setTimeout(r, w.agentMs));
      return { reply: 'קיבלתי 🙏' };
    },
  });
  let n = 0;
  // What the gate does for a stored message: the row, then the schedule with the window of the message's kind.
  w.say = async (message) => {
    n++;
    const type = message.type;
    rows.push({
      id: n, direction: 'in', handled: 'client_mode', message_type: type, wa_message_id: `wamid.in-${n}`,
      text: message.text?.body ?? message.interactive?.button_reply?.title ?? null,
      media: type === 'image' ? [{ type: 'image', id: `m-${n}`, mime: 'image/jpeg' }] : null,
      created_at: new Date().toISOString(),
    });
    message = { id: `wamid.in-${n}`, ...message };
    h.scheduleClientReply({ businessId: BIZ, from: FROM, contact: who, message, quiet: await h.quietKind({ businessId: BIZ, from: FROM, message }) });
    await flush();
  };
  return w;
}
const txt = (body) => ({ type: 'text', text: { body } });
const img = () => ({ type: 'image', image: { id: 'x', mime_type: 'image/jpeg' } });
async function tick(ms) { mock.timers.tick(ms); await flush(); }

test.beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-26T14:15:47Z') }));
test.afterEach(() => { mock.timers.reset(); h._pendingForTest().clear(); h._unreadForTest().clear(); });

test('the defaults: fixed answer 2 s, any other 6 s, a burst at most 15 s, materials / fixes / media 30 s — none set on Railway', () => {
  delete process.env.LIZI_QUIET_FAST_MS;
  const q = h.quietWindows({});
  assert.deepEqual(q, { fast: 2000, normal: 6000, max: 15000, batchMax: 30000 });
  assert.ok(q.fast <= 3000, 'a greeting must never wait more than 3 s again');
  assert.equal(h.quietWindows({ LIZI_QUIET_FAST_MS: '1500', LIZI_QUIET_MS: '5000' }).fast, 1500);
  assert.equal(h.quietWindows({ LIZI_QUIET_MS: 'abc' }).normal, 6000);
});

test('which messages get the short window: the fixed answers without the model; anything else the normal one', async () => {
  world();
  const kind = (message) => h.quietKind({ businessId: BIZ, from: FROM, message });
  for (const t of ['היי', 'שלום', 'מה המצב?', 'מתי הסקיצות יגיעו?', 'נציג', 'אני רוצה לדבר עם דיוה', 'מתי החיוב הבא?', 'עד מתי אפשר לקבל החזר מלא?', 'תפריט']) {
    assert.equal(await kind(txt(t)), 'fast', t);
  }
  assert.equal(await kind({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'x2m:status', title: 'מה מצב האתר' } } }), 'fast');
  for (const t of ['אפשר לשנות את הצבע של הכותרת לכחול?', 'כמה אקבל בחזרה?', 'אני רוצה לבטל']) assert.equal(await kind(txt(t)), 'normal', t);
  assert.equal(await kind(img()), 'normal');
  assert.equal(await kind({ type: 'audio', audio: { id: 'a', voice: true } }), 'normal');
  // Another business (Diva's other contacts): the agent answers everything — the normal window.
  assert.equal(await h.quietKind({ businessId: 'other', from: FROM, message: txt('היי') }), 'normal');
});

test('"היי" of a paying client is answered 2 s after it — fails if the greeting waits more than 3 s again', async () => {
  const w = world();
  await w.say(txt('היי'));
  await tick(1_900);
  assert.equal(w.sent.length, 0, 'not before the window');
  await tick(1_100); // 3 s after the message
  assert.equal(w.menus, 1, 'the greeting was not answered within 3 s');
  assert.equal(w.sent.length, 1);
  assert.equal(h._pendingForTest().size, 0);
});

test('a free question waits 6 s of quiet; a second line inside them → one answer to both', async () => {
  const w = world({ x2: false });
  await w.say(txt('אפשר להוסיף עמוד?'));
  await tick(4_000);
  await w.say(txt('עם טופס יצירת קשר'));
  await tick(5_900);
  assert.equal(w.agent.length, 0);
  await tick(200);
  assert.equal(w.agent.length, 1);
  assert.equal(w.agent[0].message, 'אפשר להוסיף עמוד?\nעם טופס יצירת קשר');
  assert.equal(w.sent.length, 1);
});

test('a burst is answered at most 15 s after its first message, even if the client keeps writing', async () => {
  const w = world({ x2: false });
  await w.say(txt('שורה 1'));
  for (let i = 2; i <= 3; i++) { await tick(5_000); await w.say(txt(`שורה ${i}`)); }
  await tick(4_900); // 14.9 s from the first
  assert.equal(w.agent.length, 0);
  await tick(100);
  assert.equal(w.agent.length, 1);
  assert.equal(w.agent[0].message, 'שורה 1\nשורה 2\nשורה 3');
});

test('4 photos 3 s apart → ONE answer, and all 4 are kept in Booster', async () => {
  const w = world();
  for (let i = 0; i < 4; i++) { if (i) await tick(3_000); await w.say(img()); }
  await tick(5_900); // 14.9 s from the first, 5.9 s after the last
  assert.equal(w.sent.length, 0);
  await tick(200);
  assert.equal(w.sent.length, 1, 'one answer');
  assert.deepEqual(w.toBooster.map((m) => m.messageId), ['wamid.in-1', 'wamid.in-2', 'wamid.in-3', 'wamid.in-4']);
  assert.equal(w.sent[0].text, texts.X2_MATERIALS_KEPT);
});

test('photos past 15 s: 7 photos 3 s apart (18 s) still get one answer with all 7 — the media cap is 30 s', async () => {
  const w = world();
  for (let i = 0; i < 7; i++) { if (i) await tick(3_000); await w.say(img()); }
  assert.equal(w.sent.length, 0, 'not answered in the middle of the photos');
  await tick(6_000);
  assert.equal(w.sent.length, 1);
  assert.equal(w.toBooster.length, 7);
});

test('two fix messages 4 s apart after "מה צריך לתקן?" → both reach Booster as one fix', async () => {
  const w = world({ lastOut: { message_type: 'fix_question', request_id: 'REQ-1', sent_text: 'מה צריך לתקן?' } });
  await w.say(txt('הכותרת צריכה להיות גדולה יותר'));
  await tick(4_000);
  await w.say(txt('וגם הטלפון בתחתית לא נכון'));
  await tick(6_000);
  assert.equal(w.fixes.length, 1);
  assert.equal(w.fixes[0].note, 'הכותרת צריכה להיות גדולה יותר\nוגם הטלפון בתחתית לא נכון');
  assert.equal(w.sent.length, 0);
});

test('a short message after a fix / notes question still waits the normal 6 s (no part answered apart)', async () => {
  const w = world({ lastOut: { message_type: realSketch.SKETCH_NOTES_TYPE, sent_text: 'מה לשנות?' } });
  await w.say(txt('היי')); // "fast" by itself
  await tick(3_000);
  await w.say(txt('בסקיצה 2 להחליף את התמונה הראשית'));
  await tick(5_900);
  assert.equal(w.notes.length, 0);
  await tick(200);
  assert.equal(w.notes.length, 1);
  assert.equal(w.notes[0].note, 'היי\nבסקיצה 2 להחליף את התמונה הראשית');
  // alone: 6 s, not 2
  const w2 = world({ lastOut: { message_type: 'fix_question', request_id: 'REQ-2', sent_text: 'מה צריך לתקן?' } });
  await w2.say(txt('היי'));
  await tick(2_500);
  assert.equal(w2.fixes.length, 0);
  await tick(3_600);
  assert.equal(w2.fixes.length, 1);
  assert.equal(w2.fixes[0].note, 'היי');
});

// A message while the answer is being built (p.again, task 137caa25): it is stored BEFORE that answer's row, and the
// next turn used to cut by the last answer — so it was never answered and Diva never knew. Now it goes into the next
// turn by its id: answered once, and the first message never again.
test('a message while the answer is being built → answered by the next turn, once; the first message never again', async () => {
  const w = world({ x2: false });
  let release;
  w.slowAgent = new Promise((r) => { release = r; });
  await w.say(txt('שאלה ראשונה'));
  await tick(6_000);
  assert.equal(w.agent.length, 1, 'the first turn is running');
  await w.say(txt('ועוד משהו')); // while the first answer is being built
  assert.equal(h._pendingForTest().get(`${BIZ}:${FROM}`).again, true);
  release();
  await flush();
  assert.equal(w.sent.length, 1);
  assert.ok(h._pendingForTest().get(`${BIZ}:${FROM}`)?.burst, 'armed again for the continuation');
  await tick(6_000);
  assert.equal(h._pendingForTest().size, 0);
  assert.equal(w.sent.length, 2, 'the late message gets its own answer');
  assert.equal(w.agent[1].message, 'ועוד משהו', 'the second turn is the late message alone');
  assert.ok(!w.agent[1].history.some((m) => m.content === 'ועוד משהו'), 'not also in the history');
  await tick(60_000);
  assert.equal(w.sent.length, 2, 'never a third answer');
});

// The permanent check of the brief: 0.5 s, 1 s and 3 s after the build started (the agent takes 5 s), with the chat
// read at once and with a slow read (1.5 s: the message at 0.5 s / 1 s is already in the rows the turn reads).
for (const readMs of [0, 1_500]) {
  for (const late of [500, 1_000, 3_000]) {
    test(`a message ${late / 1000} s after the build started (chat read in ${readMs / 1000} s) → answered exactly once, the first once`, async () => {
      const w = world({ x2: false });
      w.agentMs = 5_000;
      w.readMs = readMs;
      await w.say(txt('שאלה ראשונה'));
      await tick(6_000); // the turn starts
      await tick(late);
      await w.say(txt('הודעה באמצע'));
      for (let i = 0; i < 20; i++) await tick(1_000);
      const answered = (t) => w.agent.filter((a) => a.message.split('\n').includes(t)).length;
      assert.equal(answered('שאלה ראשונה'), 1, 'the first message is answered once');
      assert.equal(answered('הודעה באמצע'), 1, 'the late message is answered once');
      assert.equal(w.sent.length, w.agent.length, 'one WhatsApp answer per turn');
      assert.equal(h._pendingForTest().size, 0);
      assert.equal(h._unreadForTest().size, 0, 'nothing left waiting');
    });
  }
}

test('after a restart nothing is answered twice: the next message gets one answer, about itself only', async () => {
  const w = world({ x2: false });
  await w.say(txt('שאלה ראשונה'));
  await tick(6_000);
  assert.equal(w.sent.length, 1);
  // A restart: the timers and what waited in memory are gone; the rows stay.
  h._pendingForTest().clear();
  h._unreadForTest().clear();
  await w.say(txt('שאלה שנייה'));
  await tick(6_000);
  assert.equal(w.sent.length, 2);
  assert.equal(w.agent[1].message, 'שאלה שנייה', 'the answered message is not answered again');
  await tick(60_000);
  assert.equal(w.sent.length, 2);
});
