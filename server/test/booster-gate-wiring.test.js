// server/test/booster-gate-wiring.test.js
//
// T7 (funnel track 1) — enforcement in the pipeline:
//   · index.js runs gateCalendarBooking BEFORE executeModuleAction; a block
//     swaps the whole reply for the fixed line + relays to Diva (source-pinned
//     here the same way conversation-modules.test.js pins index.js wiring,
//     because index.js itself boots the full server).
//   · handleBlockedBooking (the functional half of that wiring) really pings
//     the relay and always returns the fixed reply.
process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';
process.env.DIVAZ_BUSINESS_ID = 'biz-diva-test';
process.env.MODULE_SECRETS_KEY = Buffer.alloc(32).toString('base64');

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const meeting = await import('../lib/booster-meeting.js');
const { handleBlockedBooking, BLOCKED_REPLY, _setRelayForTest, _setDbForTest } = meeting;

test.afterEach(() => {
  _setRelayForTest(null);
  _setDbForTest(null);
});

// ── handleBlockedBooking ─────────────────────────────────────────────────────

test('handleBlockedBooking pings Diva through the relay and returns the fixed reply', async () => {
  const raised = [];
  _setRelayForTest(async (args) => { raised.push(args); return { holdingLine: 'x' }; });
  const reply = await handleBlockedBooking({
    business: { id: 'b1', name: 'Diva Ost' },
    session_id: '972521234567',
    question: 'אפשר לקבוע עוד פגישה מחר?',
    history: [{ role: 'user', content: 'היי' }],
    persona: { bot_gender: 'female' },
  });
  assert.equal(reply, BLOCKED_REPLY);
  assert.equal(reply, 'דיוה תחזור אליך בהקדם 🙂');
  assert.equal(raised.length, 1);
  assert.equal(raised[0].business.id, 'b1');
  assert.equal(raised[0].session_id, '972521234567');
  assert.equal(raised[0].question, 'אפשר לקבוע עוד פגישה מחר?', 'Diva must see the actual request');
});

test('handleBlockedBooking returns the fixed reply even when the relay throws — the client is never left unanswered', async () => {
  _setRelayForTest(async () => { throw new Error('no escalation template'); });
  const reply = await handleBlockedBooking({
    business: { id: 'b1', name: 'Diva Ost' }, session_id: '972521234567', question: 'עוד פגישה?',
  });
  assert.equal(reply, BLOCKED_REPLY);
});

// ── index.js wiring (source pins — the pipeline boots a full server) ─────────

// The step's BEHAVIOUR is asserted for real in module-action-step.test.js
// (these pins used to be all there was, and `gateIdx < execIdx` would pass
// even with an inverted condition). What is left here is only the wiring a
// unit test cannot see: index.js delegates to the step, and sends the composed
// reply exactly once.
test('index.js delegates the module action to the tested step and sends its reply exactly once', () => {
  const src = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(src, /runModuleActionStep\(/, 'the pipeline must go through the tested step');
  assert.doesNotMatch(src, /נתפס|לא זמין/,
    'the pipeline must not sniff the calendar module\'s Hebrew copy to detect success');
  assert.match(src, /const outbound_response = moduleStep\.text/,
    'the step composes the whole reply — a block replaces it rather than being appended to');
  const sends = src.match(/sendWhatsAppMessage\(\{ to: session_id, text: outbound_response/g) ?? [];
  assert.equal(sends.length, 1, 'exactly one outbound send per reply, blocked or not');
});
