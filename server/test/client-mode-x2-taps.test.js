// The express buttons that had no answer (Diva 22.12): under "התשלום התקבל", "השינוי מוכן" and
// "השינוי עלה לאתר" — each gets a fixed, already-approved answer at once, never the agent or "not sure".
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const T = await import('../lib/client-mode/x2-taps.js');
const gate = await import('../lib/client-mode/gate.js');
const { X2_WAIT_OK, X2_CONFIRM_ADD_PROMPT, X2_REQUEST_PROMPT } = await import('../lib/client-mode/x2-texts.js');
const { SKETCH_FAILED } = await import('../lib/client-mode/x2-sketch.js');

const BIZ = 'biz-x2';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const PHONE = '0528250088';
const tapOf = (id, title = '') => ({ id: 'wamid.tap', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });

function setup({ standdown = false } = {}) {
  const w = { sent: [], saved: [], notes: [], skipped: [] };
  T._setDepsForTest({
    now: () => Date.parse('2026-12-22T12:00:00Z'),
    io: {
      standdown: async () => standdown,
      sendText: async (m) => { w.sent.push(m); return { messages: [{ id: 'wamid.out' }] }; },
      saveOut: async (r) => { w.saved.push(r); },
      notify: async (t) => { w.notes.push(t); },
      skipUnsure: async (...a) => { w.skipped.push(a); },
    },
  });
  return w;
}

test('x2Tap: the six buttons, from a reply button or a template quick reply; nothing else', () => {
  for (const id of ['x2p:no', 'x2p:add', 'x2c:publish', 'x2c:notes', 'x2c:ok', 'x2c:note']) assert.equal(T.x2Tap(tapOf(id)), id);
  assert.equal(T.x2Tap({ type: 'button', button: { payload: 'x2c:publish', text: 'כן, לפרסם' } }), 'x2c:publish');
  assert.equal(T.x2Tap(tapOf('x2p:go')), null); // the confirm wait owns it
  assert.equal(T.x2Tap(tapOf('x2s:1')), null);
  assert.equal(T.x2Tap({ type: 'text', text: { body: 'x2p:no' } }), null);
});

const CASES = [
  ['x2p:no', X2_WAIT_OK, false, false],
  ['x2p:add', X2_CONFIRM_ADD_PROMPT, true, false],
  ['x2c:publish', SKETCH_FAILED, false, true],
  ['x2c:notes', X2_REQUEST_PROMPT, true, false],
  ['x2c:ok', X2_WAIT_OK, false, false],
  ['x2c:note', X2_REQUEST_PROMPT, true, false],
];
for (const [tap, text, next, tell] of CASES) {
  test(`${tap}: the fixed answer, saved in the chat${next ? ', the next message to Diva' : ''}${tell ? ', a line to Diva' : ''}`, async () => {
    const w = setup();
    assert.equal(await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap, name: 'נועה' }), tap);
    assert.deepEqual(w.sent, [{ to: FROM, text, businessId: BIZ }]);
    assert.equal(w.saved[0].text, text);
    assert.equal(w.saved[0].direction, 'out');
    assert.equal(w.skipped.length, next ? 1 : 0);
    if (next) assert.deepEqual(w.skipped[0], [BIZ, PHONE, '2026-12-22T12:00:00.000Z']);
    assert.equal(w.notes.length, tell ? 1 : 0);
    if (tell) assert.match(w.notes[0], /נועה.*לפרסם/);
  });
}

test('Diva is in the chat: nothing sent, the gate goes on as before', async () => {
  const w = setup({ standdown: true });
  assert.equal(await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2p:no' }), null);
  assert.equal(w.sent.length, 0);
});

test('gate: on the X2 business the tap is answered before the portal, client mode off too', async () => {
  const env = { LIZI_X2: process.env.LIZI_X2, LIZI_X2_BUSINESS_ID: process.env.LIZI_X2_BUSINESS_ID };
  process.env.LIZI_X2 = 'on';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  let portal = 0;
  const taps = [];
  gate._clearCacheForTest();
  gate._setDbForTest({
    async getBusinessByPhoneNumberId() { return { id: BIZ }; },
    async isClientModeEnabled() { return false; },
    async saveClientMessage() {},
  });
  gate._setConfirmWaitForTest(async () => false);
  gate._setPortalLookupForTest(async () => { portal++; return null; });
  gate._setX2TapForTest(async (a) => { taps.push(a); return a.tap; });
  gate._setBoosterLookupForTest(async () => null);
  gate._setX2HandlerForTest(async () => {});
  try {
    assert.equal(await gate.routeClientMessage({ phoneNumberId: 'pnid', from: FROM, message: tapOf('x2c:publish', 'כן, לפרסם'), profileName: 'נועה' }), true);
    assert.deepEqual(taps, [{ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2c:publish', name: 'נועה' }]);
    assert.equal(portal, 0);
    // Diva in the chat (null): on to the portal as before.
    gate._setX2TapForTest(async () => null);
    await gate.routeClientMessage({ phoneNumberId: 'pnid', from: FROM, message: tapOf('x2p:no') });
    assert.equal(portal, 1);
  } finally {
    gate._setX2TapForTest(null);
    gate._setX2HandlerForTest(null);
    gate._setBoosterLookupForTest(null);
    gate._setConfirmWaitForTest(null);
    gate._setPortalLookupForTest(null);
    gate._setDbForTest(null);
    for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
