// "השלמתי את התשלום" before Booster has it (lib/client-mode/x2-paycheck.js): the checks every 2 minutes,
// with a fake store, a fake Booster and a fake WhatsApp — nothing is sent.

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const pc = await import('../lib/client-mode/x2-paycheck.js');
const texts = await import('../lib/client-mode/x2-texts.js');

const BIZ = '86efa161-divaz';
const PHONE = '0528250088'; // Diva's own number — the only phone tests may use
const T0 = Date.parse('2026-12-22T14:30:00+02:00');
const MIN = 60 * 1000;

function world({ lead = { status: 'x2_checkout' }, lookupErr = null, standdown = false, payCheck } = {}) {
  const rows = new Map([[PHONE, { business_id: BIZ, phone: PHONE, name: 'דיוה', pay_claim_at: new Date(T0).toISOString() }]]);
  const sent = [];
  const notes = [];
  let now = T0;
  pc._setDepsForTest({
    now: () => now,
    db: {
      async listPending() { return [...rows.values()].filter((r) => r.pay_claim_at).map((r) => ({ ...r })); },
      async clear(row) {
        const r = rows.get(row.phone);
        if (!r || r.pay_claim_at !== row.pay_claim_at) return false;
        r.pay_claim_at = null;
        return true;
      },
    },
    io: {
      async sendButtons(m) { sent.push(m); return { messages: [{}] }; },
      async notify(t) { notes.push(t); },
      async standdown() { return standdown; },
      ...(payCheck ? { payCheck } : {}),
      async lookupLead() { if (lookupErr) throw lookupErr; return typeof lead === 'function' ? lead() : lead; },
    },
  });
  return { rows, sent, notes, tick(ms) { now += ms; }, run: () => pc.runPayChecks(now) };
}

test('paycheck: paid on a later check → the check ends quietly (Booster sends its own "התשלום התקבל")', async () => {
  let status = 'x2_checkout';
  const w = world({ lead: () => ({ status }) });
  w.tick(2 * MIN); await w.run();
  assert.ok(w.rows.get(PHONE).pay_claim_at);
  status = 'x2_paid';
  w.tick(2 * MIN);
  const r = await w.run();
  assert.equal(r.paid, 1);
  assert.equal(w.rows.get(PHONE).pay_claim_at, null);
  assert.equal(w.sent.length, 0);
  assert.equal(w.notes.length, 0);
});

test('paycheck: still not paid after 10 minutes → one message with the link button, one line to Diva, once', async () => {
  const w = world();
  w.tick(8 * MIN); await w.run();
  assert.equal(w.sent.length, 0);
  w.tick(2 * MIN); await w.run();
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].to, '972528250088');
  assert.equal(w.sent[0].text, texts.X2_PAY_NOT_FOUND);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.id), ['x2:paylink', 'x2:question']);
  assert.equal(w.notes.length, 1);
  assert.match(w.notes[0], /עדיין לא נקלט/);
  w.tick(2 * MIN); await w.run();
  assert.equal(w.sent.length, 1);
  assert.equal(w.notes.length, 1);
});

test('paycheck: Diva is in the chat → no message to the client, only her line', async () => {
  const w = world({ standdown: true });
  w.tick(10 * MIN); await w.run();
  assert.equal(w.sent.length, 0);
  assert.equal(w.notes.length, 1);
  assert.match(w.notes[0], /את בשיחה/);
});

test('paycheck: Booster cannot be read → keeps checking; after 30 minutes one line to Diva, nothing to the client', async () => {
  const w = world({ lookupErr: new Error('booster 502') });
  w.tick(12 * MIN); await w.run();
  assert.equal(w.notes.length, 0);
  assert.ok(w.rows.get(PHONE).pay_claim_at);
  w.tick(18 * MIN); await w.run();
  assert.equal(w.notes.length, 1);
  assert.equal(w.sent.length, 0);
  assert.equal(w.rows.get(PHONE).pay_claim_at, null);
});

test('paycheck: off unless LIZI_X2=on', () => {
  assert.equal(pc.startPayChecks({ LIZI_X2: '' }), null);
});

// ── Booster's own check: POST /api/bot/x2/pay-check (spec rows 1-3) ──────────────────────────────────────────
test('paycheck: Booster pay-check says paid → the check ends, even when the by-ref status is still behind', async () => {
  const calls = [];
  const w = world({ lead: { status: 'x2_checkout' }, payCheck: async (a) => { calls.push(a.phone); return { ok: true, paid: true, status: 'x2_paid' }; } });
  w.tick(2 * MIN);
  const r = await w.run();
  assert.equal(r.paid, 1);
  assert.deepEqual(calls, [PHONE.replace(/^0/, '972')]);
  assert.equal(w.rows.get(PHONE).pay_claim_at, null);
  assert.equal(w.sent.length, 0);
});

test('paycheck: Booster pay-check says not paid → keeps waiting, and after 10 minutes the usual message', async () => {
  const w = world({ payCheck: async () => ({ ok: true, paid: false, status: 'x2_checkout' }) });
  w.tick(4 * MIN); await w.run();
  assert.ok(w.rows.get(PHONE).pay_claim_at);
  w.tick(7 * MIN); const r = await w.run();
  assert.equal(r.told, 1);
  assert.equal(w.sent.length, 1);
});

test('paycheck: route missing / down / too soon → falls back to the by-ref status', async () => {
  for (const error of ['not_found', 'http_502', 'too_soon', 'timeout', 'not_configured']) {
    const w = world({ lead: { status: 'x2_paid' }, payCheck: async () => ({ ok: false, error }) });
    w.tick(2 * MIN);
    const r = await w.run();
    assert.equal(r.paid, 1, error);
  }
  const w = world({ lead: { status: 'x2_checkout' }, payCheck: async () => { throw new Error('boom'); } });
  w.tick(2 * MIN); assert.equal((await w.run()).paid, 0);
});

test('paycheck: never paid by words — pay-check not paid and by-ref not paid keeps the claim pending', async () => {
  const w = world({ lead: { status: 'x2_checkout' }, payCheck: async () => ({ ok: false, error: 'not_found' }) });
  w.tick(2 * MIN); const r = await w.run();
  assert.equal(r.paid, 0);
  assert.ok(w.rows.get(PHONE).pay_claim_at);
});
