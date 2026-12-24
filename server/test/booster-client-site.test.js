// sendX2Site — the client's answer on "האתר מוכן" goes to Booster (e4ac1a51, 24.12):
//   POST {BOOSTER_BASE_URL}/api/bot/x2/site, Bearer BOOSTER_BOT_LOOKUP_SECRET,
//   body { phone_norm, action: 'publish' | 'notes', text?, message_id? } — no request_id (one site per lead).
// sendX2Change keeps its body (request_id included). NEVER throws. fetch is stubbed.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.BOOSTER_BASE_URL = 'http://booster.invalid';
process.env.BOOSTER_BOT_LOOKUP_SECRET = 'stub-bot-lookup-secret';
delete process.env.BOOSTER_CF_ACCESS_CLIENT_ID;
delete process.env.BOOSTER_CF_ACCESS_CLIENT_SECRET;

const { sendX2Site, sendX2Change } = await import('../lib/booster-client.js');

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });
function stubFetch(status, body) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts, body: JSON.parse(opts.body) });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return calls;
}

test('publish and notes go to /api/bot/x2/site with the bearer, without request_id', async () => {
  const calls = stubFetch(200, { ok: true, action: 'publish' });
  assert.deepEqual(await sendX2Site({ phone: '+972528250088', action: 'publish', messageId: 'wamid.tap' }), { ok: true });
  assert.equal(calls[0].url, 'http://booster.invalid/api/bot/x2/site');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer stub-bot-lookup-secret');
  assert.deepEqual(calls[0].body, { phone_norm: '0528250088', action: 'publish', message_id: 'wamid.tap' });

  const n = stubFetch(200, { ok: true, action: 'notes', task_id: 't1', queued: true });
  assert.deepEqual(await sendX2Site({ phone: '0528250088', action: 'notes', text: 'להגדיל את הלוגו', messageId: 'wamid.in' }), { ok: true });
  assert.deepEqual(n[0].body, { phone_norm: '0528250088', action: 'notes', text: 'להגדיל את הלוגו', message_id: 'wamid.in' });
});

test('Booster refuses or is down → { ok:false, error }, never throws', async () => {
  stubFetch(409, { error: 'already_answered', action: 'publish' });
  assert.deepEqual(await sendX2Site({ phone: '0528250088', action: 'publish' }), { ok: false, error: 'already_answered' });
  globalThis.fetch = async () => { throw new Error('network down'); };
  assert.deepEqual(await sendX2Site({ phone: '0528250088', action: 'publish' }), { ok: false, error: 'network' });
});

test('sendX2Change keeps its address and request_id', async () => {
  const calls = stubFetch(200, { ok: true });
  await sendX2Change({ phone: '0528250088', action: 'publish' });
  assert.equal(calls[0].url, 'http://booster.invalid/api/bot/x2/change');
  assert.deepEqual(calls[0].body, { phone_norm: '0528250088', request_id: null, action: 'publish' });
});
