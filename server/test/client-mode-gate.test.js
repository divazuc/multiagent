// Client gate on the bot number (lib/client-mode/gate.js, spec §6.1): every
// branch of the routing decision, plus the portal signature and the REAL store
// against the in-memory supabase fake (switch column missing = leads).

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const gate = await import('../lib/client-mode/gate.js');
const { fakeSupabase } = await import('./helpers/fake-supabase.js');
const {
  routeClientMessage, portalLookup, signBotRequest, _realDbWith, LOOKUP_CACHE_MS, NOT_CONTACT_CACHE_MS,
  _setDbForTest, _setPortalLookupForTest, _setBoosterLookupForTest,
  _setStanddownForTest, _setHandlerForTest, _clearCacheForTest,
} = gate;

const BIZ = '86efa161-divaz';
const PNID = 'pnid-divaz-555';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const TEXT_MSG = { id: 'wamid.1', type: 'text', text: { body: 'האתר לא עולה' } };
const CONTACT = { name: 'דיוה', clients: [{ client_ref: 'c-1', name: 'לקוח בדיקה' }] };

function setup({ enabled = true, biz = { id: BIZ }, contact = CONTACT, portalErr = null,
  lead = null, boosterErr = null, stoodDown = false, dbErr = null } = {}) {
  const saved = [];
  const handled = [];
  const calls = { portal: 0 };
  _clearCacheForTest();
  _setDbForTest({
    async getBusinessByPhoneNumberId() { if (dbErr) throw dbErr; return biz; },
    async isClientModeEnabled() { return enabled; },
    async saveClientMessage(row) { saved.push(row); },
  });
  _setPortalLookupForTest(async () => { calls.portal++; if (portalErr) throw portalErr; return contact; });
  _setBoosterLookupForTest(async () => { if (boosterErr) throw boosterErr; return lead; });
  _setStanddownForTest(async () => stoodDown);
  _setHandlerForTest(async (args) => { handled.push(args); });
  return { saved, handled, calls };
}

const run = (msg = TEXT_MSG, now) =>
  routeClientMessage({ phoneNumberId: PNID, from: FROM, message: msg }, now);

test('switch off (default) → leads, portal never asked', async () => {
  const s = setup({ enabled: false });
  assert.equal(await run(), false);
  assert.equal(s.calls.portal, 0);
  assert.equal(s.saved.length, 0);
});

test('no business owns the number → leads', async () => {
  const s = setup({ biz: null });
  assert.equal(await run(), false);
  assert.equal(s.calls.portal, 0);
});

test('DB error on business lookup → leads', async () => {
  setup({ dbErr: new Error('db down') });
  assert.equal(await run(), false);
});

test('not a portal contact (or blocked) → leads, nothing stored', async () => {
  const s = setup({ contact: null });
  assert.equal(await run(), false);
  assert.equal(s.saved.length, 0);
  assert.equal(s.handled.length, 0);
});

test('portal error → leads (and the error is not cached)', async () => {
  const s = setup({ portalErr: new Error('portal 500') });
  assert.equal(await run(), false);
  assert.equal(await run(), false);
  assert.equal(s.calls.portal, 2);
});

test('contact with an active express lead → leads', async () => {
  for (const status of ['awaiting_meeting', 'awaiting_payment', 'payment_proof_sent', 'awaiting_materials', 'materials_declared']) {
    const s = setup({ lead: { leadId: 'L1', status } });
    assert.equal(await run(), false, status);
    assert.equal(s.saved.length, 0, status);
  }
});

test('contact whose lead finished the funnel → client mode', async () => {
  const s = setup({ lead: { leadId: 'L1', status: 'in_progress' } });
  assert.equal(await run(), true);
  assert.equal(s.handled.length, 1);
});

test('booster error → leads', async () => {
  const s = setup({ boosterErr: new Error('booster timeout') });
  assert.equal(await run(), false);
  assert.equal(s.saved.length, 0);
});

test('contact → client mode: stored in client_messages and handed to the handler', async () => {
  const s = setup();
  assert.equal(await run(), true);
  assert.equal(s.saved.length, 1);
  const row = s.saved[0];
  assert.equal(row.business_id, BIZ);
  assert.equal(row.session_id, FROM);
  assert.equal(row.direction, 'in');
  assert.equal(row.text, 'האתר לא עולה');
  assert.equal(row.handled, 'client_mode');
  assert.deepEqual(row.client_refs, CONTACT.clients);
  assert.equal(s.handled.length, 1);
  assert.equal(s.handled[0].businessId, BIZ);
});

test('media from a client → client mode, media id kept', async () => {
  const s = setup();
  const img = { id: 'wamid.2', type: 'image', image: { id: 'media-9', mime_type: 'image/jpeg', caption: 'צילום' } };
  assert.equal(await run(img), true);
  assert.deepEqual(s.saved[0].media, [{ type: 'image', id: 'media-9', mime: 'image/jpeg', caption: 'צילום' }]);
  assert.equal(s.saved[0].text, 'צילום');
});

test('a document keeps its file name, a voice note its voice flag; both go to the handler (same burst)', async () => {
  const s = setup();
  await run({ id: 'wamid.3', type: 'document', document: { id: 'media-10', mime_type: 'application/pdf', filename: 'תוכן.pdf' } });
  await run({ id: 'wamid.4', type: 'audio', audio: { id: 'media-11', mime_type: 'audio/ogg; codecs=opus', voice: true } });
  assert.deepEqual(s.saved[0].media, [{ type: 'document', id: 'media-10', mime: 'application/pdf', caption: null, filename: 'תוכן.pdf' }]);
  assert.deepEqual(s.saved[1].media, [{ type: 'audio', id: 'media-11', mime: 'audio/ogg; codecs=opus', caption: null, voice: true }]);
  assert.equal(s.handled.length, 2);
});

test('client during owner standdown → claimed and stored, but no handler (silence)', async () => {
  const s = setup({ stoodDown: true });
  assert.equal(await run(), true);
  assert.equal(s.saved[0].handled, 'standdown');
  assert.equal(s.handled.length, 0);
});

test('lookup is cached for 10 minutes', async () => {
  const s = setup();
  const t0 = 1_800_000_000_000;
  await run(TEXT_MSG, t0);
  await run(TEXT_MSG, t0 + LOOKUP_CACHE_MS - 1);
  assert.equal(s.calls.portal, 1);
  await run(TEXT_MSG, t0 + LOOKUP_CACHE_MS + 1);
  assert.equal(s.calls.portal, 2);
});

test('"not a contact" is kept only a minute — a lead who just paid is seen as a client soon (full-server #6)', async () => {
  const s = setup({ contact: null });
  const t0 = 1_800_000_000_000;
  await run(TEXT_MSG, t0);
  await run(TEXT_MSG, t0 + NOT_CONTACT_CACHE_MS - 1);
  assert.equal(s.calls.portal, 1);
  await run(TEXT_MSG, t0 + NOT_CONTACT_CACHE_MS + 1);
  assert.equal(s.calls.portal, 2);
  assert.ok(NOT_CONTACT_CACHE_MS < LOOKUP_CACHE_MS);
});

test('non-Israeli or missing sender → leads, untouched', async () => {
  const s = setup();
  assert.equal(await routeClientMessage({ phoneNumberId: PNID, from: '15551234567', message: TEXT_MSG }), false);
  assert.equal(await routeClientMessage({ phoneNumberId: null, from: FROM, message: TEXT_MSG }), false);
  assert.equal(s.calls.portal, 0);
});

test('real store: switch column missing (SQL not applied) → leads', async () => {
  setup();
  const sb = fakeSupabase({
    tables: { businesses: [{ id: BIZ, wa_phone_number_id: PNID }], business_profiles: [{ business_id: BIZ }] },
    missingColumns: { business_profiles: ['client_mode_enabled'] },
  });
  _setDbForTest(_realDbWith(sb));
  assert.equal(await run(), false);
});

test('real store: switch on → message lands in client_messages only', async () => {
  setup();
  const sb = fakeSupabase({
    tables: {
      businesses: [{ id: BIZ, wa_phone_number_id: PNID }],
      business_profiles: [{ business_id: BIZ, client_mode_enabled: true }],
      client_messages: [],
    },
  });
  _setDbForTest(_realDbWith(sb));
  assert.equal(await run(), true);
  const writes = sb.log.filter((l) => l.op !== 'select');
  assert.deepEqual(writes.map((w) => w.table), ['client_messages']);
});

test('portalLookup signs timestamp.nonce.body with BOT_SECRET and reads the answer', async () => {
  let seen;
  const fetchFn = async (url, init) => {
    seen = { url, init };
    return { ok: true, status: 200, json: async () => ({ name: 'דיוה', clients: [{ client_ref: 'c-1' }] }) };
  };
  const env = { BOT_SECRET: 's3cret', PORTAL_URL: 'https://portal.example.com/' };
  const out = await portalLookup('0528250088', { fetchFn, env });
  assert.equal(seen.url, 'https://portal.example.com/bot/lookup');
  assert.equal(seen.init.method, 'POST');
  const h = seen.init.headers;
  const expected = crypto.createHmac('sha256', 's3cret')
    .update(`${h['x-bridge-timestamp']}.${h['x-bridge-nonce']}.${seen.init.body}`).digest('hex');
  assert.equal(h['x-bridge-signature'], expected);
  assert.deepEqual(JSON.parse(seen.init.body), { phone: '0528250088' });
  assert.deepEqual(out, { name: 'דיוה', clients: [{ client_ref: 'c-1' }] });
});

test('portalLookup: 404 / empty → null; 5xx and missing secret → throw', async () => {
  const env = { BOT_SECRET: 'x' };
  const reply = (status, body = {}) => async () => ({ ok: status < 300, status, json: async () => body });
  assert.equal(await portalLookup('0528250088', { fetchFn: reply(404), env }), null);
  assert.equal(await portalLookup('0528250088', { fetchFn: reply(403), env }), null);
  assert.equal(await portalLookup('0528250088', { fetchFn: reply(200, { found: false }), env }), null);
  assert.equal(await portalLookup('0528250088', { fetchFn: reply(200, { clients: [] }), env }), null);
  await assert.rejects(portalLookup('0528250088', { fetchFn: reply(500), env }));
  await assert.rejects(portalLookup('0528250088', { fetchFn: reply(200), env: {} }));
});

test('signBotRequest is deterministic for a fixed time and nonce', () => {
  const a = signBotRequest('{}', 'k', 1_000_000, 'n');
  assert.equal(a['x-bridge-timestamp'], '1000');
  assert.equal(a['x-bridge-signature'],
    crypto.createHmac('sha256', 'k').update('1000.n.{}').digest('hex'));
});

test('a tap on the closing question gets the fixed answer, not an agent turn (stage 6)', async () => {
  const { saved, handled } = setup();
  const taps = [];
  gate._setTapForTest(async (a) => { taps.push(a); });
  const tap = { id: 'wamid.T', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'close:yes:req-1', title: 'כן, מאושר' } } };
  assert.equal(await run(tap), true);
  gate._setTapForTest(null);
  assert.equal(handled.length, 0);
  assert.deepEqual(taps[0].tap, { answer: 'yes', requestId: 'req-1' });
  assert.equal(saved[0].text, 'כן, מאושר');
});

test('a tap under "הסקיצות מוכנות" goes to the sketch step with its message id, not an agent turn', async () => {
  const { handled } = setup();
  const taps = [];
  gate._setSketchTapForTest(async (a) => { taps.push(a); });
  const tap = { id: 'wamid.S', type: 'button', button: { payload: 'x2s:2', text: 'בוחרים בסקיצה 2' } };
  assert.equal(await run(tap), true);
  gate._setSketchTapForTest(null);
  assert.equal(handled.length, 0);
  assert.deepEqual([taps[0].tap, taps[0].messageId], ['x2s:2', 'wamid.S']);
});

test('express: Booster unreadable, a tap under "הסקיצות מוכנות" → the sketch step (x2-64); Diva in the chat → nothing', async () => {
  const env = { x2: process.env.LIZI_X2, id: process.env.LIZI_X2_BUSINESS_ID };
  process.env.LIZI_X2 = 'on'; process.env.LIZI_X2_BUSINESS_ID = BIZ;
  try {
    const tap = { id: 'wamid.S3', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'x2s:1', title: 'סקיצה 1' } } };
    for (const stoodDown of [false, true]) {
      const { handled } = setup({ boosterErr: new Error('booster 500'), stoodDown });
      const taps = [];
      gate._setSketchTapForTest(async (a) => { taps.push(a); });
      assert.equal(await run(tap), true);
      gate._setSketchTapForTest(null);
      assert.equal(handled.length, 0);
      assert.deepEqual(taps.map((t) => t.tap), stoodDown ? [] : ['x2s:1']);
    }
  } finally {
    if (env.x2 === undefined) delete process.env.LIZI_X2; else process.env.LIZI_X2 = env.x2;
    if (env.id === undefined) delete process.env.LIZI_X2_BUSINESS_ID; else process.env.LIZI_X2_BUSINESS_ID = env.id;
  }
});
