// The client's choice on Booster's "received, short" request update
// (lib/client-mode/x2-request-choice.js, Diva 16.12): a tap on one of the three
// buttons of THAT message goes to Booster with the request id, and the client
// gets a short answer. Fake WhatsApp, Booster and log — nothing is sent.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const choice = await import('../lib/client-mode/x2-request-choice.js');
const gate = await import('../lib/client-mode/gate.js');
const x2 = await import('../lib/client-mode/x2-entry.js');
const texts = await import('../lib/client-mode/x2-texts.js');
const { PACK_TEXT } = await import('../lib/client-mode/x2-requests.js');

const BIZ = '86efa161-divaz';
const PNID = 'pnid-divaz-555';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const LEAD = 'lead-1';
const REQ = '7f3c2a10-0000-4000-8000-000000000001';
const BOOSTER_MSG = 'wamid.booster-short';
const CONTACT = { name: 'דיוה', clients: [{ client_ref: 'c-x2', client_name: 'DIVAZUC', contact_name: 'דיוה' }] };

const tap = (id, title, ctx = BOOSTER_MSG) => ({
  id: crypto.randomUUID(), type: 'interactive', ...(ctx && { context: { id: ctx } }),
  interactive: { type: 'button_reply', button_reply: { id, title } },
});
// A template's quick reply comes as type 'button' with the payload.
const quick = (payload, ctx = BOOSTER_MSG) => ({ id: crypto.randomUUID(), type: 'button', context: { id: ctx }, button: { payload, text: 'x' } });

function world({ booster = { ok: true, changes: 10 }, rows = null, readErr = null } = {}) {
  const sent = [];
  const notes = [];
  const saved = [];
  const calls = [];
  const log = rows ?? { [BOOSTER_MSG]: { event_id: `x2:${LEAD}:x2_request_received:${REQ}`, key: 'x2_request_received' } };
  choice._setDepsForTest({
    io: {
      async sendButtons({ text, buttons }) { sent.push({ text, buttons }); return { messages: [{ id: 'w-out' }] }; },
      async notify(text) { notes.push(text); },
      async sendChoice(a) { calls.push(a); return booster; },
      async outboxRow(b, p, wa) { if (readErr) throw readErr; assert.equal(b, BIZ); assert.equal(p, '0528250088'); return log[wa] ?? null; },
      async saveOut(r) { saved.push(r); },
    },
  });
  const run = (message) => choice.handleRequestChoice({ businessId: BIZ, from: FROM, contact: CONTACT, message });
  return { run, sent, notes, saved, calls };
}

test('pure: the three ids, template payloads too; the request id from the event id', () => {
  assert.equal(choice.shortTap(tap('x2r:part', 'רק הראשונים')), 'part');
  assert.equal(choice.shortTap(tap('x2r:pack', 'כן, להוסיף')), 'pack');
  assert.equal(choice.shortTap(quick('x2r:wait')), 'wait');
  assert.equal(choice.shortTap(tap('x2r:yes', 'כן, לבצע')), null);
  assert.equal(choice.shortTap(tap('x2m:ok', 'הכל בסדר')), null);
  assert.equal(choice.requestOfEvent(`x2:${LEAD}:x2_request_received:${REQ}`), REQ);
  assert.equal(choice.requestOfEvent(`x2:${LEAD}:x2_request_started:${REQ}`), null);
  assert.equal(choice.requestOfEvent(`x2:${LEAD}:x2_materials_daily:2026-12-16`), null);
});

test('texts: a choice question, no voice line, no "אנחנו"; buttons up to 20 characters', () => {
  for (const s of [choice.partText(10), choice.partText(null), choice.WAIT_NEXT_TEXT, choice.ALREADY_TEXT]) {
    assert.ok(s.endsWith('?') && !s.includes(texts.VOICE_LINE), s);
    assert.doesNotMatch(s, /אנחנו|undefined|null|NaN/, s);
  }
  assert.match(choice.partText(10), /10 השינויים הראשונים נשלחו לביצוע/);
});

test('"רק הראשונים" on Booster\'s message → Booster gets the request id, the client how many went to work', async () => {
  const w = world({ booster: { ok: true, changes: 10 } });
  const r = await w.run(tap('x2r:part', 'רק 10 הראשונים'));
  assert.deepEqual(r, { handled: true, done: 'part' });
  assert.deepEqual(w.calls, [{ phone: '0528250088', requestId: REQ, choice: 'part' }]);
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].text, choice.partText(10));
  assert.deepEqual(w.sent[0].buttons.map((b) => b.id), ['x2m:menu', 'x2m:ok']);
  assert.equal(w.notes.length, 0);
  assert.equal(w.saved[0].direction, 'out');
  assert.equal(w.saved[0].text, choice.partText(10));
});

test('"להוסיף 5 עדכונים" (a template quick reply) → Booster orders the pack; Diva\'s addon-yes sentence, no line from Lizi', async () => {
  const w = world();
  const r = await w.run(quick('x2r:pack'));
  assert.equal(r.done, 'pack');
  assert.equal(w.calls[0].choice, 'pack');
  assert.equal(w.sent[0].text, PACK_TEXT);
  assert.equal(w.notes.length, 0);
});

test('"לחכות לחודש הבא" → kept in Booster for next month', async () => {
  const w = world();
  const r = await w.run(tap('x2r:wait', 'לחכות לחודש הבא'));
  assert.equal(r.done, 'wait');
  assert.equal(w.calls[0].choice, 'wait');
  assert.equal(w.sent[0].text, choice.WAIT_NEXT_TEXT);
});

test('a second tap → "already got it", nothing to Diva', async () => {
  const w = world({ booster: { ok: false, error: 'already_chosen', choice: 'part' } });
  const r = await w.run(tap('x2r:wait', 'לחכות לחודש הבא'));
  assert.equal(r.done, 'already');
  assert.equal(w.sent[0].text, choice.ALREADY_TEXT);
  assert.equal(w.notes.length, 0);
});

test('Booster did not take it → a line to Diva; "not sure" to the client (the pack: the addon-yes sentence)', async () => {
  for (const [id, text] of [['x2r:part', texts.X2_UNKNOWN_MSG], ['x2r:wait', texts.X2_UNKNOWN_MSG], ['x2r:pack', PACK_TEXT]]) {
    const w = world({ booster: { ok: false, error: 'http_404' } });
    const r = await w.run(tap(id, 'x'));
    assert.equal(r.done, 'diva');
    assert.equal(w.sent[0].text, text);
    assert.equal(w.notes.length, 1);
    assert.match(w.notes[0], /בוסטר לא קיבל את הבחירה \(http_404\)/);
  }
});

test('not Booster\'s update → null, nothing sent: Lizi\'s own quota message, another update, no context, a log error', async () => {
  const other = { 'wamid.live': { event_id: `x2:${LEAD}:x2_change_live:${REQ}`, key: 'x2_change_live' } };
  const cases = [
    [world(), tap('x2r:part', 'x', 'wamid.lizi-own')],
    [world({ rows: other }), tap('x2r:part', 'x', 'wamid.live')],
    [world(), tap('x2r:part', 'x', null)],
    [world(), tap('x2m:ok', 'הכל בסדר')],
    [world({ readErr: new Error('db down') }), tap('x2r:part', 'x')],
  ];
  for (const [w, m] of cases) {
    assert.equal(await w.run(m), null);
    assert.equal(w.sent.length + w.calls.length + w.notes.length, 0);
  }
});

// ── through the gate ────────────────────────────────────────────────────────
function gateWorld({ contact = CONTACT } = {}) {
  process.env.LIZI_X2 = 'on';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  process.env.LIZI_X2_MENUS = 'on';
  const agentTurns = [];
  const x2Turns = [];
  gate._clearCacheForTest();
  gate._setDbForTest({
    async getBusinessByPhoneNumberId() { return { id: BIZ }; },
    async isClientModeEnabled() { return true; },
    async saveClientMessage() {},
  });
  gate._setPortalLookupForTest(async () => contact);
  gate._setBoosterLookupForTest(async () => null);
  gate._setStanddownForTest(async () => false);
  gate._setHandlerForTest(async (a) => { agentTurns.push(a); });
  gate._setTapForTest(null);
  gate._setMenuForTest(null);
  gate._setChoiceForTest(null);
  gate._setX2HandlerForTest(null);
  const say = (message) => gate.routeClientMessage({ phoneNumberId: PNID, from: FROM, message, profileName: 'דיוה' }, Date.now());
  return { say, agentTurns, x2Turns };
}

test('gate: a portal client\'s tap on Booster\'s update never reaches the agent; on Lizi\'s own message it does', async () => {
  const g = gateWorld();
  const w = world();
  assert.equal(await g.say(tap('x2r:part', 'רק הראשונים')), true);
  assert.equal(w.calls.length, 1);
  assert.equal(g.agentTurns.length, 0);

  assert.equal(await g.say(tap('x2r:part', 'רק הראשונים', 'wamid.lizi-own')), true);
  assert.equal(g.agentTurns.length, 1);
  assert.equal(w.calls.length, 1);
});

test('x2 entry: a client who is not a portal contact (express session) — the same choice', async () => {
  const g = gateWorld({ contact: null });
  const w = world();
  const sessions = new Map([[`${BIZ}|0528250088`, { business_id: BIZ, phone: '0528250088', created_at: new Date().toISOString() }]]);
  x2._setDbForTest({
    async getSession(b, p) { return sessions.get(`${b}|${p}`) ?? null; },
    async saveSession(r) { sessions.set(`${r.business_id}|${r.phone}`, { ...r }); },
  });
  const other = [];
  x2._setDepsForTest({
    now: () => Date.now(),
    env: { LIZI_X2_MENUS: 'on' },
    io: {
      async sendText(a) { other.push(a); return { messages: [{}] }; },
      async sendButtons(a) { other.push(a); return { messages: [{}] }; },
      async sendList(a) { other.push(a); return { messages: [{}] }; },
      async notify() {},
    },
  });
  assert.equal(await g.say(tap('x2r:wait', 'לחכות לחודש הבא')), true);
  assert.deepEqual(w.calls, [{ phone: '0528250088', requestId: REQ, choice: 'wait' }]);
  assert.equal(w.sent[0].text, choice.WAIT_NEXT_TEXT);
  assert.equal(other.length, 0);
  assert.ok(sessions.get(`${BIZ}|0528250088`).last_inbound_at);
});
