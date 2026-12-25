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
  gate._setChangeNotesForTest(async () => false);
  gate._setBoosterLookupForTest(async () => null);
  gate._setX2HandlerForTest(async () => {});
  try {
    assert.equal(await gate.routeClientMessage({ phoneNumberId: 'pnid', from: FROM, message: tapOf('x2c:publish', 'כן, לפרסם'), profileName: 'נועה' }), true);
    assert.deepEqual(taps, [{ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2c:publish', name: 'נועה', contextId: null, messageId: 'wamid.tap' }]);
    assert.equal(portal, 0);
    // Diva in the chat (null): on to the portal as before.
    gate._setX2TapForTest(async () => null);
    await gate.routeClientMessage({ phoneNumberId: 'pnid', from: FROM, message: tapOf('x2p:no') });
    assert.equal(portal, 1);
  } finally {
    gate._setX2TapForTest(null);
    gate._setChangeNotesForTest(null);
    gate._setX2HandlerForTest(null);
    gate._setBoosterLookupForTest(null);
    gate._setConfirmWaitForTest(null);
    gate._setPortalLookupForTest(null);
    gate._setDbForTest(null);
    for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

// ── spec row 6: "כן, לפרסם" and the notes go to Booster (23.12) ─────────────────────────────
function setupChange({ change, last = null, ready = 'req-1' } = {}) {
  const w = setup();
  w.changes = [];
  Object.assign(w, {});
  const io = {
    standdown: async () => false,
    sendText: async (m) => { w.sent.push(m); return { messages: [{ id: 'wamid.out' }] }; },
    saveOut: async (r) => { w.saved.push(r); },
    notify: async (t) => { w.notes.push(t); },
    skipUnsure: async (...a) => { w.skipped.push(a); },
    readyRequest: async () => ready,
    sendChange: async (b) => { w.changes.push(b); return change(b); },
    lastRow: async () => last,
  };
  T._setDepsForTest({ now: () => Date.parse('2026-12-22T12:00:00Z'), io });
  return w;
}
const NOW_ISO = '2026-12-22T11:00:00Z';
const textMsg = (body) => ({ id: 'wamid.in', type: 'text', text: { body } });

test('publish: Booster took it → the approved answer, no line to Diva', async () => {
  const w = setupChange({ change: () => ({ ok: true }) });
  await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2c:publish', contextId: 'wamid.ready', messageId: 'wamid.tap' });
  assert.deepEqual(w.changes, [{ phone: PHONE, requestId: 'req-1', action: 'publish', messageId: 'wamid.tap' }]);
  assert.equal(w.sent[0].text, SKETCH_FAILED);
  assert.equal(w.notes.length, 0);
});

test('publish: a second tap (already_answered) → the same answer, no line', async () => {
  const w = setupChange({ change: () => ({ ok: false, error: 'already_answered' }) });
  await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2c:publish' });
  assert.equal(w.sent[0].text, SKETCH_FAILED);
  assert.equal(w.notes.length, 0);
});

test('publish: Booster down → today\'s answer and a line to Diva', async () => {
  const w = setupChange({ change: () => ({ ok: false, error: 'timeout' }) });
  await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2c:publish', name: 'נועה' });
  assert.equal(w.sent[0].text, SKETCH_FAILED);
  assert.equal(w.notes.length, 1);
});

test('notes tap: the prompt as before, the row marked with the request, the next message left to Diva as a fallback', async () => {
  const w = setupChange({ change: () => ({ ok: true }) });
  await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2c:notes', contextId: 'wamid.ready' });
  assert.equal(w.sent[0].text, X2_REQUEST_PROMPT);
  assert.equal(w.saved[0].handled, 'x2_change_notes:req-1');
  assert.equal(w.skipped.length, 1);
  assert.equal(w.changes.length, 0); // nothing goes to Booster before the text
});

test('notes text: right after the prompt → Booster notes, the approved answer; on as before when not', async () => {
  const w = setupChange({ change: () => ({ ok: true }), last: { direction: 'out', handled: 'x2_change_notes:req-1', created_at: NOW_ISO } });
  assert.equal(await T.handleChangeNotes({ businessId: BIZ, from: FROM, phone: PHONE, message: textMsg('להחליף את התמונה') }), true);
  assert.deepEqual(w.changes, [{ phone: PHONE, requestId: 'req-1', action: 'notes', text: 'להחליף את התמונה', messageId: 'wamid.in' }]);
  assert.equal(w.sent[0].text, SKETCH_FAILED);
  assert.deepEqual(w.saved.map((r) => r.direction), ['in', 'out']);

  const down = setupChange({ change: () => ({ ok: false, error: 'network' }), last: { direction: 'out', handled: 'x2_change_notes:', created_at: NOW_ISO } });
  assert.equal(await T.handleChangeNotes({ businessId: BIZ, from: FROM, phone: PHONE, message: textMsg('שלום') }), false);
  assert.equal(down.sent.length, 0);
  assert.equal(down.changes[0].requestId, null);

  for (const last of [null, { direction: 'out', handled: 'client_mode', created_at: NOW_ISO }, { direction: 'in', handled: 'x2_change_notes:', created_at: NOW_ISO },
    { direction: 'out', handled: 'x2_change_notes:', created_at: '2026-12-20T11:00:00Z' }]) {
    const n = setupChange({ change: () => ({ ok: true }), last });
    assert.equal(await T.handleChangeNotes({ businessId: BIZ, from: FROM, phone: PHONE, message: textMsg('הערה') }), false);
    assert.equal(n.changes.length, 0);
  }
  const voice = setupChange({ change: () => ({ ok: true }), last: { direction: 'out', handled: 'x2_change_notes:', created_at: NOW_ISO } });
  assert.equal(await T.handleChangeNotes({ businessId: BIZ, from: FROM, phone: PHONE, message: { type: 'audio', id: 'a' } }), false);
});

test('requestOfReadyEvent: only x2_change_ready events', () => {
  assert.equal(T.requestOfReadyEvent('x2:lead1:x2_change_ready:req9'), 'req9');
  assert.equal(T.requestOfReadyEvent('x2:lead1:x2_request_received:req9'), null);
});

// ── "האתר מוכן" answered → Booster /api/bot/x2/site (e4ac1a51, 24.12) ─────────────────────────
function setupSite({ site, last = null } = {}) {
  const w = { sent: [], saved: [], notes: [], skipped: [], changes: [], sites: [] };
  T._setDepsForTest({ now: () => Date.parse('2026-12-22T12:00:00Z'), io: {
    standdown: async () => false,
    sendText: async (m) => { w.sent.push(m); return { messages: [{ id: 'wamid.out' }] }; },
    saveOut: async (r) => { w.saved.push(r); },
    notify: async (t) => { w.notes.push(t); },
    skipUnsure: async (...a) => { w.skipped.push(a); },
    readyRequest: async () => null,
    sendChange: async (b) => { w.changes.push(b); return { ok: true }; },
    sendSite: async (b) => { w.sites.push(b); return site(b); },
    lastRow: async () => last,
  } });
  return w;
}

test('"כן, להעלות": Booster took it (or took it before) → the approved answer, no line from Lizi', async () => {
  for (const r of [{ ok: true }, { ok: false, error: 'already_answered' }]) {
    const w = setupSite({ site: () => r });
    assert.equal(await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2w:up', messageId: 'wamid.tap' }), 'x2w:up');
    assert.deepEqual(w.sites, [{ phone: PHONE, action: 'publish', messageId: 'wamid.tap' }]);
    assert.equal(w.changes.length, 0);
    assert.equal(w.sent[0].text, SKETCH_FAILED);
    assert.equal(w.notes.length, 0);
  }
});

test('"כן, להעלות": Booster did not take it → the same answer and Lizi\'s line to Diva', async () => {
  for (const site of [() => ({ ok: false, error: 'not_ready' }), () => { throw new Error('boom'); }]) {
    const w = setupSite({ site });
    await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2w:up', name: 'נועה' });
    assert.equal(w.sent[0].text, SKETCH_FAILED);
    assert.equal(w.notes.length, 1);
    assert.match(w.notes[0], /נועה.*להעלות/);
  }
});

test('"יש לי תיקונים": the text after "מה לשנות?" → Booster notes, the short thanks, no line; not taken → the line', async () => {
  const last = { direction: 'out', handled: 'x2_site_fix:', created_at: NOW_ISO };
  const w = setupSite({ site: () => ({ ok: true, action: 'notes', task_id: 't1', queued: true }), last });
  assert.equal(await T.handleChangeNotes({ businessId: BIZ, from: FROM, phone: PHONE, message: textMsg('להגדיל את הלוגו') }), true);
  assert.deepEqual(w.sites, [{ phone: PHONE, action: 'notes', text: 'להגדיל את הלוגו', messageId: 'wamid.in' }]);
  assert.equal(w.changes.length, 0);
  assert.equal(w.notes.length, 0);
  assert.equal(w.sent[0].text, SKETCH_FAILED);
  assert.deepEqual(w.saved.map((r) => r.direction), ['in', 'out']);

  for (const site of [() => ({ ok: false, error: 'timeout' }), () => ({ ok: false, error: 'already_answered' })]) {
    const d = setupSite({ site, last });
    assert.equal(await T.handleChangeNotes({ businessId: BIZ, from: FROM, phone: PHONE, message: textMsg('להגדיל את הלוגו'), name: 'נועה' }), true);
    assert.equal(d.notes.length, 1);
    assert.match(d.notes[0], /נועה.*תיקונים לאתר[\s\S]*להגדיל את הלוגו/);
    assert.equal(d.sent[0].text, SKETCH_FAILED);
  }
});

test('the address after "יש לנו כתובת" still goes to Diva only, never to Booster\'s /site', async () => {
  const w = setupSite({ site: () => ({ ok: true }), last: { direction: 'out', handled: 'x2_address:', created_at: NOW_ISO } });
  assert.equal(await T.handleChangeNotes({ businessId: BIZ, from: FROM, phone: PHONE, message: textMsg('example.com') }), true);
  assert.equal(w.sites.length, 0);
  assert.equal(w.notes.length, 1);
});

// ── a voice note after "יש הערות" / "יש לי תיקונים" (Diva 24.12): transcript → the list for approval → Booster ──────
function setupVoice({ last, transcript = 'להחליף את התמונה הראשית', change = () => ({ ok: true }), site = () => ({ ok: true }) } = {}) {
  const w = { sent: [], buttons: [], saved: [], notes: [], skipped: [], changes: [], sites: [] };
  T._setDepsForTest({ now: () => Date.parse('2026-12-22T12:00:00Z'), io: {
    standdown: async () => false,
    sendText: async (m) => { w.sent.push(m); return { messages: [{ id: 'wamid.out' }] }; },
    sendButtons: async (m) => { w.buttons.push(m); return { messages: [{ id: 'wamid.list' }] }; },
    transcribe: async () => transcript,
    saveOut: async (r) => { w.saved.push(r); },
    notify: async (t) => { w.notes.push(t); },
    skipUnsure: async (...a) => { w.skipped.push(a); },
    readyRequest: async () => null,
    sendChange: async (b) => { w.changes.push(b); return change(b); },
    sendSite: async (b) => { w.sites.push(b); return site(b); },
    lastRow: async () => last,
  } });
  return w;
}
const voiceMsg = { id: 'wamid.voice', type: 'audio', audio: { id: 'media-1' } };
const LIST = T.voiceListText('להחליף את התמונה הראשית');

test('voice list text: the head of update-ask, the numbered list, the ask; parsed back to the notes', () => {
  assert.equal(LIST, 'הנה מה שהבנתי מהבקשה שלכם:\n1. להחליף את התמונה הראשית\nלשלוח את התיקונים?');
  assert.equal(T.parseVoiceList(LIST), 'להחליף את התמונה הראשית');
  assert.equal(T.parseVoiceList('משהו אחר'), null);
  for (const id of ['x2c:send', 'x2c:relist', 'x2w:send', 'x2w:relist']) assert.equal(T.x2Tap(tapOf(id)), id);
});

test('script — "יש הערות" + voice: the list with "כן, לשלוח" · "לתקן את הרשימה", nothing to Booster yet', async () => {
  const w = setupVoice({ last: { direction: 'out', handled: 'x2_change_notes:req-1', created_at: NOW_ISO } });
  assert.equal(await T.handleChangeNotes({ businessId: BIZ, from: FROM, phone: PHONE, message: voiceMsg }), true);
  assert.equal(w.changes.length, 0);
  assert.equal(w.sent.length, 0);
  assert.deepEqual(w.buttons, [{ to: FROM, text: LIST, buttons: T.VOICE_LIST_BUTTONS.change, businessId: BIZ }]);
  assert.deepEqual(w.saved.map((r) => [r.direction, r.message_type, r.handled]), [['in', 'audio', 'client_mode'], ['out', 'text', 'x2_change_list:req-1']]);
  assert.equal(w.saved[0].text, 'להחליף את התמונה הראשית');
});

test('script — "יש הערות" + voice + "כן, לשלוח": the list to Booster as the change\'s notes, the short thanks', async () => {
  const w = setupVoice({ last: { direction: 'out', handled: 'x2_change_list:req-1', created_at: NOW_ISO, text: LIST } });
  assert.equal(await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2c:send', messageId: 'wamid.tap' }), 'x2c:send');
  assert.deepEqual(w.changes, [{ phone: PHONE, requestId: 'req-1', action: 'notes', text: 'להחליף את התמונה הראשית', messageId: 'wamid.tap' }]);
  assert.equal(w.sent[0].text, SKETCH_FAILED);
  assert.equal(w.notes.length, 0);
  // Booster did not take it → the same thanks and a line to Diva with the list.
  const d = setupVoice({ last: { direction: 'out', handled: 'x2_change_list:', created_at: NOW_ISO, text: LIST }, change: () => ({ ok: false, error: 'timeout' }) });
  await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2c:send', name: 'נועה' });
  assert.equal(d.changes[0].requestId, null);
  assert.equal(d.sent[0].text, SKETCH_FAILED);
  assert.match(d.notes[0], /נועה.*יש הערות[\s\S]*להחליף את התמונה הראשית/);
});

test('script — "לתקן את הרשימה" (or "כן, לשלוח" with no list): the question again, the next message is the notes', async () => {
  const w = setupVoice({ last: { direction: 'out', handled: 'x2_change_list:req-1', created_at: NOW_ISO, text: LIST } });
  await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2c:relist' });
  assert.equal(w.changes.length, 0);
  assert.equal(w.sent[0].text, X2_REQUEST_PROMPT);
  assert.equal(w.saved[0].handled, 'x2_change_notes:req-1');
  assert.equal(w.skipped.length, 1);
  const s = setupVoice({ last: { direction: 'out', handled: 'client_mode', created_at: NOW_ISO, text: 'היי' } });
  await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2w:send' });
  assert.equal(s.sites.length, 0);
  assert.equal(s.saved[0].handled, 'x2_site_fix:');
});

test('script — "יש לי תיקונים" (האתר מוכן) + voice + "כן, לשלוח": the list to Booster\'s /site notes', async () => {
  const w = setupVoice({ last: { direction: 'out', handled: 'x2_site_fix:', created_at: NOW_ISO }, transcript: 'להגדיל את הלוגו' });
  assert.equal(await T.handleChangeNotes({ businessId: BIZ, from: FROM, phone: PHONE, message: voiceMsg }), true);
  assert.deepEqual(w.buttons[0].buttons, T.VOICE_LIST_BUTTONS.site);
  assert.equal(w.saved.at(-1).handled, 'x2_site_list:');
  assert.equal(w.sites.length, 0);
  const list = w.saved.at(-1).text;
  const t = setupVoice({ last: { direction: 'out', handled: 'x2_site_list:', created_at: NOW_ISO, text: list } });
  await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2w:send', messageId: 'wamid.tap' });
  assert.deepEqual(t.sites, [{ phone: PHONE, action: 'notes', text: 'להגדיל את הלוגו', messageId: 'wamid.tap' }]);
  assert.equal(t.sent[0].text, SKETCH_FAILED);
  assert.equal(t.notes.length, 0);
  const d = setupVoice({ last: { direction: 'out', handled: 'x2_site_list:', created_at: NOW_ISO, text: list }, site: () => ({ ok: false, error: 'already_answered' }) });
  await T.handleX2Tap({ businessId: BIZ, from: FROM, phone: PHONE, tap: 'x2w:send', name: 'נועה' });
  assert.match(d.notes[0], /נועה.*תיקונים לאתר.*בהקלטה[\s\S]*להגדיל את הלוגו/);
});

test('voice: no transcript, the address question, or another last message → on as before (false)', async () => {
  for (const [last, transcript] of [
    [{ direction: 'out', handled: 'x2_change_notes:', created_at: NOW_ISO }, null],
    [{ direction: 'out', handled: 'x2_site_fix:', created_at: NOW_ISO }, '  '],
    [{ direction: 'out', handled: 'x2_address:', created_at: NOW_ISO }, 'example.com'],
    [{ direction: 'out', handled: 'client_mode', created_at: NOW_ISO }, 'שלום'],
    [{ direction: 'out', handled: 'x2_change_notes:', created_at: '2026-12-20T11:00:00Z' }, 'שלום'],
  ]) {
    const w = setupVoice({ last, transcript });
    assert.equal(await T.handleChangeNotes({ businessId: BIZ, from: FROM, phone: PHONE, message: voiceMsg }), false);
    assert.equal(w.buttons.length + w.sent.length + w.changes.length + w.sites.length + w.notes.length, 0);
  }
});

// Real-env path 24.12: "כן, להעלות" answered by x2-taps, then "היי" got "להעלות אותו לאוויר?" again.
test('gate: a tap x2-taps answered closes its question — no "the question again" after it', async () => {
  const lq = await import('../lib/client-mode/x2-last-question.js');
  lq._clearForTest();
  const env = { LIZI_X2: process.env.LIZI_X2, LIZI_X2_BUSINESS_ID: process.env.LIZI_X2_BUSINESS_ID };
  process.env.LIZI_X2 = 'on';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  gate._clearCacheForTest();
  gate._setDbForTest({ async getBusinessByPhoneNumberId() { return { id: BIZ }; }, async isClientModeEnabled() { return false; }, async saveClientMessage() {} });
  gate._setConfirmWaitForTest(async () => false);
  gate._setPortalLookupForTest(async () => null);
  gate._setX2TapForTest(async (a) => a.tap);
  gate._setChangeNotesForTest(async () => false);
  gate._setBoosterLookupForTest(async () => null);
  gate._setX2HandlerForTest(async () => {});
  const Q = { to: FROM, text: 'האתר מוכן. להעלות אותו לאוויר?', buttons: [{ id: 'x2w:up', title: 'כן, להעלות' }, { id: 'x2w:fix', title: 'יש לי תיקונים' }], businessId: BIZ };
  lq.rememberQuestion(FROM, 'wamid.site', 'buttons', Q, Q.buttons.map((b) => b.id));
  assert.ok(lq.openQuestionOf(BIZ, FROM));
  try {
    const m = { ...tapOf('x2w:up', 'כן, להעלות'), context: { id: 'wamid.site' } };
    assert.equal(await gate.routeClientMessage({ phoneNumberId: 'pnid', from: FROM, message: m }), true);
    assert.equal(lq.openQuestionOf(BIZ, FROM), null);
  } finally {
    gate._setX2TapForTest(null); gate._setChangeNotesForTest(null); gate._setX2HandlerForTest(null); gate._setBoosterLookupForTest(null);
    gate._setConfirmWaitForTest(null); gate._setPortalLookupForTest(null); gate._setDbForTest(null); lq._clearForTest();
    for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
