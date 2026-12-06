// server/test/booster-client-optout.test.js
//
// optOutX2Lead — Lizi marks a lead's "לא מעוניינים" / "הסר" in Booster
// herself (Diva 03.12). Contract (Booster builds its half against it):
//   POST {BOOSTER_BASE_URL}/api/bot/x2/opt-out
//   Authorization: Bearer BOOSTER_BOT_LOOKUP_SECRET, body { phone_norm, opted_out_at }
//   200 { ok: true } (also when marked before) · anything else { error }
// NEVER throws. fetch is stubbed — obviously fake fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.BOOSTER_BASE_URL = 'http://booster.invalid';
process.env.BOOSTER_BOT_LOOKUP_SECRET = 'stub-bot-lookup-secret';
delete process.env.BOOSTER_CF_ACCESS_CLIENT_ID;
delete process.env.BOOSTER_CF_ACCESS_CLIENT_SECRET;

const { optOutX2Lead } = await import('../lib/booster-client.js');

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

function stubFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const { status = 200, body = {} } = await handler();
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return calls;
}

const AT = '2026-12-03T10:00:00.000Z';

test('optOutX2Lead POSTs {phone_norm, opted_out_at} to /api/bot/x2/opt-out with the bot-lookup bearer and a timeout', async () => {
  const calls = stubFetch(async () => ({ status: 200, body: { ok: true } }));
  assert.deepEqual(await optOutX2Lead({ phone: '+972528250088', at: AT }), { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://booster.invalid/api/bot/x2/opt-out');
  assert.equal(calls[0].opts.method, 'POST');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer stub-bot-lookup-secret');
  assert.deepEqual(JSON.parse(calls[0].opts.body), { phone_norm: '0528250088', opted_out_at: AT });
  assert.ok(calls[0].opts.signal);
});

test('optOutX2Lead: 404 not_found / 200 without ok / network → { ok:false, error }, never throws', async () => {
  stubFetch(async () => ({ status: 404, body: { error: 'not_found' } }));
  assert.deepEqual(await optOutX2Lead({ phone: '0528250088', at: AT }), { ok: false, error: 'not_found' });
  stubFetch(async () => ({ status: 200, body: {} }));
  assert.deepEqual(await optOutX2Lead({ phone: '0528250088', at: AT }), { ok: false, error: 'http_200' });
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  assert.deepEqual(await optOutX2Lead({ phone: '0528250088', at: AT }), { ok: false, error: 'network' });
});
