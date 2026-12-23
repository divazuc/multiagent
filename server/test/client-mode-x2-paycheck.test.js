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

function world({ lead = { status: 'x2_checkout' }, lookupErr = null, standdown = false } = {}) {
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
