// Fewer reads one after the other before Lizi answers (task 64bdb9c3, 26.12.2026): the business behind the number is
// kept a minute; Booster's lead and the portal are read once per message and shared by every step of it, never kept
// between messages; the contact gate still fails closed; business_contacts and the standdown stay fresh.
import test from 'node:test';
import assert from 'node:assert/strict';

const guard = await import('../sandbox/guard.js');
guard.install();
const memo = await import('../lib/client-mode/turn-memo.js');
const identity = await import('../lib/business-identity.js');
const intercept = await import('../lib/relay/intercept.js');
const gate = await import('../lib/client-mode/gate.js');
const { createWorld } = await import('../sandbox/world.js');

test('turn-memo: one read per handling, shared; a new handling reads again; a Booster write forgets the lead', async () => {
  let n = 0;
  const read = () => memo.once('k', async () => ++n);
  await memo.inHandling(async () => {
    assert.deepEqual(await Promise.all([read(), read(), read()]), [1, 1, 1]);
    memo.forget('k');
    assert.equal(await read(), 2);
  });
  await memo.inHandling(async () => assert.equal(await read(), 3)); // the next message: fresh
  assert.equal(await read(), 4); // outside a handling: as before, every call reads
  assert.equal(await read(), 5);
  // an error is shared inside the handling (not tried twice), and never kept after it
  let bad = 0;
  await memo.inHandling(async () => {
    const fail = () => memo.once('e', async () => { bad++; throw new Error('down'); });
    await assert.rejects(fail());
    await assert.rejects(fail());
  });
  assert.equal(bad, 1);
  // a timer set inside a handling belongs to none (the client agent's turn is a handling of its own)
  await memo.inHandling(async () => {
    const inside = await new Promise((r) => memo.outsideHandling(() => setTimeout(() => r(memo.current()), 1)));
    assert.equal(inside, null);
  });
});

test('the latency line: the type and the times only — no phone, no name, no words', () => {
  const line = memo.latencyLine({ path: 'turn', type: 'text', metaMs: 820, gateMs: 1210.4, waitMs: 2000, prepMs: 700, sendMs: 1100, totalMs: 5030 });
  assert.equal(line, '[latency] path=turn type=text meta_ms=820 gate_ms=1210 wait_ms=2000 prep_ms=700 send_ms=1100 total_ms=5030');
  assert.doesNotMatch(line, /972|05\d{8}|דיוה/);
});

// A supabase stand-in that counts the reads.
function countingSupabase(tables, { failFirst = 0 } = {}) {
  const reads = [];
  let fails = failFirst;
  return {
    reads,
    from(table) {
      const filters = [];
      const b = {
        select() { return b; },
        eq(c, v) { filters.push([c, v]); return b; },
        maybeSingle() { return b; },
        then(res, rej) {
          reads.push(table);
          if (fails > 0) { fails--; return Promise.resolve({ data: null, error: new Error('db blip') }).then(res, rej); }
          const row = (tables[table] ?? []).find((r) => filters.every(([c, v]) => r[c] === v)) ?? null;
          return Promise.resolve({ data: row, error: null }).then(res, rej);
        },
      };
      return b;
    },
  };
}
const TABLES = {
  businesses: [{ id: 'biz-1', name: 'עסק', wa_phone_number_id: 'pnid-1' }],
  business_profiles: [{ business_id: 'biz-1', persona: 'female', client_mode_enabled: false }],
};

test('the business, its persona and its switch: read once a minute, one read for both gates; an error is not kept', async () => {
  identity._clearBusinessCacheForTest();
  const sb = countingSupabase(TABLES);
  const r = intercept._realDbWith(sb);
  const g = gate._realDbWith(sb);
  const t0 = Date.now();
  assert.equal((await r.getBusinessByPhoneNumberId('pnid-1')).id, 'biz-1');
  assert.equal((await g.getBusinessByPhoneNumberId('pnid-1')).id, 'biz-1'); // the same read and key as the contact gate
  assert.equal(await r.getPersona('biz-1'), 'female');
  assert.equal(await g.isClientModeEnabled('biz-1'), false);
  for (let i = 0; i < 5; i++) { await r.getBusinessByPhoneNumberId('pnid-1'); await g.isClientModeEnabled('biz-1'); }
  assert.deepEqual(sb.reads, ['businesses', 'business_profiles', 'business_profiles']);
  // after a minute: read again
  await identity.cachedBusinessRead(sb, 'biz-by-pnid:pnid-1', async () => { sb.reads.push('again'); return null; }, t0 + identity.BUSINESS_CACHE_MS + 1);
  assert.equal(sb.reads.at(-1), 'again');

  // A failed read throws and is not kept: the next message reads again.
  identity._clearBusinessCacheForTest();
  const flaky = countingSupabase(TABLES, { failFirst: 1 });
  const g2 = gate._realDbWith(flaky);
  await assert.rejects(g2.getBusinessByPhoneNumberId('pnid-1'), /db blip/);
  assert.equal((await g2.getBusinessByPhoneNumberId('pnid-1')).id, 'biz-1');
});

test('the contact gate still fails closed on a business lookup error, and reads business_contacts fresh every message', async () => {
  identity._clearBusinessCacheForTest();
  const sb = countingSupabase(TABLES, { failFirst: 1 });
  intercept._setDbForTest(intercept._realDbWith(sb));
  let contactReads = 0;
  intercept._setHandlerForTest(async () => { contactReads++; return false; });
  try {
    const args = { phoneNumberId: 'pnid-1', from: '972528250088', text: 'היי', contextId: null };
    assert.equal(await intercept.interceptContactMessage(args), true, 'a lookup error must not reach the pipeline');
    assert.equal(contactReads, 0);
    assert.equal(await intercept.interceptContactMessage(args), false);
    assert.equal(await intercept.interceptContactMessage(args), false);
    assert.equal(contactReads, 2, 'business_contacts is read for every message');
    assert.equal(sb.reads.filter((t) => t === 'businesses').length, 2, 'the failed read, then one kept read');
  } finally {
    intercept._setDbForTest(null);
    intercept._setHandlerForTest(null);
  }
});

test('a paying client the portal knows by phone only: Booster\'s lead once per message, the portal\'s state once; a new status is seen by the next message', async () => {
  const w = await createWorld({ stage: 'paid_by_hand', xState: { status: 'x2_sketch_review' } });
  const lookups = () => w.booster.filter((c) => c.fn === 'lookupLead').length;
  const xStates = () => w.portal.filter((c) => c.fn === 'xState').length;
  await w.say(w.msg.row('x2m:materials', 'שליחת חומרים', { context: null }));
  assert.equal(lookups(), 1, 'one Booster read for the button (it was two)');
  assert.equal(xStates(), 1);
  assert.equal(w.sent.length, 1);
  // Booster moves on (Diva marked the sketches sent): the very next message is answered by the new status.
  w.state.lead = { status: 'x2_sketches_sent' };
  await w.say(w.msg.row('x2m:request', 'בקשת עדכון', { context: null }));
  assert.equal(lookups(), 2, 'never kept between messages');
});
