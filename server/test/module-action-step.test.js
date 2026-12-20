// server/test/module-action-step.test.js
//
// The reply pipeline's module-action step, tested for what it DOES:
//   · an action's text is appended to the model reply, unless the action
//     claims the whole reply (replaceResponse)
//   · no action leaves the reply untouched
//   · the WhatsApp profile name travels on sessionCtx, never from the model
// The old express meeting layer (one-meeting gate, meeting notes) was removed
// in 12.2026, and with it the tests that pinned it.
import test from 'node:test';
import assert from 'node:assert/strict';

const engine = await import('../lib/modules/engine.js');
const { runModuleActionStep, _setExecutorForTest } = await import('../lib/module-action-step.js');

const BIZ = { id: 'b1', name: 'Diva Ost' };
const SESSION = '972521234567';        // the sender's WhatsApp id
const MODEL_TEXT = 'בטח, אשריין לך שלישי ב-10';

function seed() {
  engine._setDbForTest({
    enabledRows: [
      { business_id: 'b1', module_key: 'booster', enabled: true, status: 'connected', secrets: {}, settings: {} },
    ],
    onEvent: () => {},
  });
}

test.afterEach(() => {
  engine._setDbForTest(null);
  _setExecutorForTest(null);
});

test('a non-calendar action is appended to the model reply', async () => {
  seed();
  // The booster module's appending actions left with the old express flow
  // (12.2026); a throwaway action stands in for "any non-calendar action".
  const boosterMod = await import('../lib/modules/booster.js');
  const { z } = await import('zod');
  boosterMod.default.actions._test_append = {
    schema: z.object({}),
    handler: async () => ({ confirmationText: 'https://booster.invalid/flow/share/abc' }),
  };
  try {
    const step = await runModuleActionStep({
      business: BIZ, action: { module: 'booster', name: '_test_append', payload: {} },
      session_id: SESSION, finalResponse: 'רגע, מחפש',
    });
    assert.ok(step.text.startsWith('רגע, מחפש'));
    assert.match(step.text, /flow\/share\/abc/);
  } finally {
    delete boosterMod.default.actions._test_append;
  }
});

test('request_callback REPLACES the reply — the pinned line is sent once, not stapled under a contradicting answer', async () => {
  seed();
  const boosterMod = await import('../lib/modules/booster.js');
  boosterMod._setRelayForTest(async () => ({ holdingLine: 'x' }));
  try {
    const step = await runModuleActionStep({
      business: BIZ, action: { module: 'booster', name: 'request_callback', payload: {} },
      session_id: SESSION, finalResponse: MODEL_TEXT,
    });
    // `${model text}\nדיוה תחזור אליך בהקדם`
    // reads as a promise immediately contradicted.
    assert.equal(step.text, 'דיוה תחזור אליך בהקדם 🙂');
    assert.ok(!step.text.includes('שלישי'), 'the model\'s improvised appointment must not survive');
    assert.equal((step.text.match(/דיוה תחזור אליך בהקדם/g) ?? []).length, 1, 'the pinned line appears exactly once');
  } finally {
    boosterMod._setRelayForTest(null);
  }
});

test('no module action at all leaves the model reply exactly as it was', async () => {
  seed();
  const step = await runModuleActionStep({ business: BIZ, action: null, session_id: SESSION, finalResponse: MODEL_TEXT });
  assert.equal(step.text, MODEL_TEXT);
  assert.equal(step.moduleText, null);
  assert.equal(step.booking, null);
});

// The WhatsApp profile name travels the same route as the phone: from the
// webhook, through sessionCtx, never from the model. create_quote_lead uses it
// to name a lead the customer was never interrogated for.
test('the WhatsApp profile name reaches the module handler on sessionCtx', async () => {
  seed();
  let seenCtx = null;
  _setExecutorForTest(async (_biz, _action, sessionCtx) => {
    seenCtx = sessionCtx;
    return { text: 'ok', result: null };
  });
  try {
    await runModuleActionStep({
      business: BIZ, action: { module: 'booster', name: 'create_quote_lead', payload: { package_id: 'mini' } },
      session_id: SESSION, profile_name: 'דנה כהן', finalResponse: MODEL_TEXT,
    });
    assert.equal(seenCtx.session_id, SESSION);
    assert.equal(seenCtx.profile_name, 'דנה כהן');
  } finally {
    _setExecutorForTest(null);
  }
});


test('a step with no profile name puts no profile_name on sessionCtx', async () => {
  seed();
  let seenCtx = null;
  _setExecutorForTest(async (_biz, _action, sessionCtx) => { seenCtx = sessionCtx; return { text: 'ok', result: null }; });
  try {
    await runModuleActionStep({
      business: BIZ, action: { module: 'booster', name: 'create_quote_lead', payload: { package_id: 'mini' } },
      session_id: SESSION, finalResponse: MODEL_TEXT,
    });
    assert.equal(seenCtx.profile_name, undefined, 'absent stays absent — the module falls back to the booster default');
  } finally {
    _setExecutorForTest(null);
  }
});

test('index.js threads the profile name from the webhook into the action step', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(src, /const \{ message, session_id, phone_number_id, profile_name \} = normalized\.result/,
    'the pipeline must read profile_name out of the normalized message');
  assert.match(src, /runModuleActionStep\(\{[\s\S]{0,400}?profile_name,/,
    'and hand it to the module-action step, or create_quote_lead can never see it');
});

// index.js wiring (source pin — the pipeline boots a full server). Moved here
// from booster-gate-wiring.test.js when the express meeting gate was removed.
test('index.js delegates the module action to the tested step and sends its reply exactly once', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(src, /runModuleActionStep\(/, 'the pipeline must go through the tested step');
  assert.doesNotMatch(src, /נתפס|לא זמין/,
    'the pipeline must not sniff the calendar module\'s Hebrew copy to detect success');
  assert.match(src, /const outbound_response = moduleStep\.text/,
    'the step composes the whole reply');
  const sends = src.match(/sendWhatsAppMessage\(\{ to: session_id, text: outbound_response/g) ?? [];
  assert.equal(sends.length, 1, 'exactly one outbound send per reply');
});
