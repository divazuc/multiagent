import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
process.env.MODULE_SECRETS_KEY = crypto.randomBytes(32).toString('base64');
const booster = (await import('../lib/modules/booster.js')).default;
const { _setBoosterClientForTest, _setRelayForTest, _clearStatusCacheForTest } =
  await import('../lib/modules/booster.js');

const BIZ = { id: 'b1', name: 'Diva Ost' };
const ROW = { business_id: 'b1', module_key: 'booster', enabled: true, status: 'connected', secrets: {}, settings: {} };
const SENDER = { session_id: '0501234567' };

function stubClient(overrides = {}) {
  return {
    lookupBoosterLeadByPhone: async () => { throw new Error('lookupBoosterLeadByPhone not stubbed'); },
    ...overrides,
  };
}

test.afterEach(() => {
  _setBoosterClientForTest(null);
  _setRelayForTest(null);
  _clearStatusCacheForTest();
});

// ── settingsSchema / contextProvider ─────────────────────────────────────────

test('settingsSchema accepts an empty object (no per-business settings)', () => {
  const parsed = booster.settingsSchema.safeParse({});
  assert.ok(parsed.success);
});

// The OLD express flow (quote link, payment screenshot, "סיימתי") is gone from
// Booster (12.2026): its endpoints answer 404. The model must no longer be
// offered any of its actions, and the handlers must not exist.
test('the old express actions are gone — only request_callback remains', () => {
  assert.deepEqual(Object.keys(booster.actions), ['request_callback']);
});

test('contextProvider without a session adds nothing — no old quote-link block', async () => {
  let lookedUp = false;
  _setBoosterClientForTest(stubClient({
    lookupBoosterLeadByPhone: async () => { lookedUp = true; return null; },
  }));
  const ctx = await booster.contextProvider(BIZ, ROW);
  assert.equal(ctx, null);
  assert.equal(lookedUp, false);
});

test('no lead context ever offers create_quote_lead / resend_quote_link / materials_done', async () => {
  const statuses = ['lead', 'signed', 'awaiting_meeting', 'awaiting_payment', 'payment_proof_sent',
    'awaiting_materials', 'materials_declared', 'in_production'];
  for (const status of statuses) {
    _clearStatusCacheForTest();
    _setBoosterClientForTest(stubClient({
      lookupBoosterLeadByPhone: async () => ({ leadId: 'l1', name: 'דנה', status }),
    }));
    const ctx = await booster.contextProvider(BIZ, ROW, SENDER);
    for (const gone of ['create_quote_lead', 'resend_quote_link', 'materials_done']) {
      assert.ok(!ctx.includes(gone), `status ${status}: still offers ${gone}`);
    }
    assert.doesNotMatch(ctx, /צילום מסך/, `status ${status}: no payment-screenshot request (nothing forwards it any more)`);
  }
});

// ── T4: status-aware context (F4 mitigation) ─────────────────────────────────
// The webhook's own messages never reach conversation history, so the bot
// would otherwise not know WHERE in the funnel the sender is. The context
// block now reads the lead's status (cached 60s, fail-soft) and steers the
// model per stage.

test('contextProvider (awaiting_meeting lead): express rule + the callback escalation action, no meeting scheduling', async () => {
  _setBoosterClientForTest(stubClient({
    lookupBoosterLeadByPhone: async () => ({ leadId: 'l1', name: 'דנה', status: 'awaiting_meeting' }),
  }));
  const ctx = await booster.contextProvider(BIZ, ROW, SENDER);
  assert.doesNotMatch(ctx, /פגישת האפיון/, 'the model is not steered to schedule a meeting in chat');
  assert.match(ctx, /בלי תיאום פגישות/, 'the express rule is present');
  assert.ok(ctx.includes('<<ACTION:booster.request_callback{}>>'),
    'an extra-meeting request must route to the callback escalation, not the calendar');
});

// The "רק צריכה את שמך המלא" live bug, prompt half: a signed lead's name is
// already known, and the model must be told so — explicitly, with a ban on
// asking — or it interrogates the client right after they picked a slot.
test('contextProvider tells the model the lead\'s known name and forbids asking for it', async () => {
  _setBoosterClientForTest(stubClient({
    lookupBoosterLeadByPhone: async () => ({ leadId: 'l1', name: 'דנה כהן', status: 'awaiting_meeting' }),
  }));
  const ctx = await booster.contextProvider(BIZ, ROW, SENDER);
  assert.match(ctx, /דנה כהן/, 'the known name itself is in the context');
  assert.match(ctx, /אל תבקש\/י ממנו את שמו/, 'and the ban on asking is explicit');
});

test('the booster\'s "ליד וואטסאפ" placeholder is not a name — no known-name block, no ban', async () => {
  _setBoosterClientForTest(stubClient({
    lookupBoosterLeadByPhone: async () => ({ leadId: 'l1', name: 'ליד וואטסאפ', status: 'awaiting_meeting' }),
  }));
  const ctx = await booster.contextProvider(BIZ, ROW, SENDER);
  assert.ok(!ctx.includes('שם הלקוח ידוע'),
    'a placeholder must not be presented as the client\'s name');
  assert.ok(!ctx.includes('ליד וואטסאפ'), 'and must never leak into the prompt as one');
  assert.match(ctx, /בלי תיאום פגישות/, 'the express rule is unaffected');
});

test('contextProvider caches the status lookup for 60s — one lookup for two builds', async () => {
  let lookups = 0;
  _setBoosterClientForTest(stubClient({
    lookupBoosterLeadByPhone: async () => { lookups++; return { leadId: 'l1', status: 'awaiting_meeting' }; },
  }));
  await booster.contextProvider(BIZ, ROW, SENDER);
  await booster.contextProvider(BIZ, ROW, SENDER);
  assert.equal(lookups, 1, 'a second build inside the TTL must not re-hit the booster');
});

test('the status cache is keyed per sender — one client\'s stage is never served to another', async () => {
  const looked = [];
  _setBoosterClientForTest(stubClient({
    lookupBoosterLeadByPhone: async (phone) => {
      looked.push(phone);
      return { leadId: `l-${phone}`, name: phone.endsWith('7') ? 'דנה כהן' : 'רון לוי', status: 'awaiting_meeting' };
    },
  }));
  const a1 = await booster.contextProvider(BIZ, ROW, { session_id: '972501234567' });
  const b1 = await booster.contextProvider(BIZ, ROW, { session_id: '972529999999' });
  const a2 = await booster.contextProvider(BIZ, ROW, { session_id: '972501234567' });

  assert.deepEqual(looked, ['972501234567', '972529999999'],
    'a second sender is a second lookup; a repeat of the first is served from cache');
  assert.ok(a1.includes('דנה כהן'));
  assert.ok(b1.includes('רון לוי') && !b1.includes('דנה כהן'), 'the second sender gets their OWN lead');
  assert.equal(a2, a1, 'the cached hit is the first sender\'s own context, not the last one looked up');
});

test('a failed status lookup is NOT cached — the very next message retries', async () => {
  let calls = 0;
  _setBoosterClientForTest(stubClient({
    lookupBoosterLeadByPhone: async () => {
      calls++;
      if (calls === 1) throw new Error('booster down');
      return { leadId: 'l1', status: 'awaiting_meeting' };
    },
  }));
  const first = await booster.contextProvider(BIZ, ROW, SENDER);
  assert.equal(first, null, 'the error adds no lead context');

  const second = await booster.contextProvider(BIZ, ROW, SENDER);
  assert.equal(calls, 2, 'caching the error would leave the client stage-blind for a full minute');
  assert.match(second, /בלי תיאום פגישות/, 'the retry picks the real status up');
});

test('contextProvider fail-soft: a status lookup error never throws and invents nothing', async () => {
  _setBoosterClientForTest(stubClient({
    lookupBoosterLeadByPhone: async () => { throw new Error('booster down'); },
  }));
  const ctx = await booster.contextProvider(BIZ, ROW, SENDER);
  assert.equal(ctx, null, 'no invented status guidance on an error');
});

test('the dynamic context never prints a ₪ for any status', async () => {
  const statuses = ['lead', 'signed', 'awaiting_meeting', 'awaiting_payment', 'payment_proof_sent',
    'awaiting_materials', 'materials_declared', 'in_production'];
  for (const status of statuses) {
    _clearStatusCacheForTest();
    _setBoosterClientForTest(stubClient({
      lookupBoosterLeadByPhone: async () => ({ leadId: 'l1', name: 'דנה', status }),
    }));
    const ctx = await booster.contextProvider(BIZ, ROW, SENDER);
    assert.doesNotMatch(ctx, /₪/, `status ${status}: the bot never prints prices of its own`);
  }
});

// ── T4: request_callback ─────────────────────────────────────────────────────

test('request_callback schema is an empty object that drops an injected phone', () => {
  const parsed = booster.actions.request_callback.schema.safeParse({ phone: '0509999999', slot: 'x' });
  assert.ok(parsed.success);
  assert.deepEqual(parsed.data, {}, 'phone only ever comes from sessionCtx.session_id');
});

test('request_callback raises the relay escalation for the SENDER and replies the exact pinned line', async () => {
  const raised = [];
  _setRelayForTest(async (args) => { raised.push(args); return { holdingLine: 'x' }; });
  const r = await booster.actions.request_callback.handler(BIZ, ROW, {}, { session_id: '972501234567' });
  assert.equal(r.confirmationText, 'דיוה תחזור אליך בהקדם 🙂');
  assert.equal(raised.length, 1);
  assert.equal(raised[0].business.id, 'b1');
  assert.equal(raised[0].session_id, '972501234567');
  assert.ok(raised[0].question, 'Diva must see WHAT to do — a callback request');
});

test('request_callback asks to REPLACE the reply rather than be appended to it', async () => {
  _setRelayForTest(async () => ({ holdingLine: 'x' }));
  const r = await booster.actions.request_callback.handler(BIZ, ROW, {}, { session_id: '972501234567' });
  assert.equal(r.replaceResponse, true,
    'appending the pinned line under a model answer like "בטח, אשריין לך שלישי ב-10" contradicts it');
});

test('request_callback still replies the pinned line when the relay fails or is unavailable (F1)', async () => {
  _setRelayForTest(async () => { throw new Error('no escalation template'); });
  const r = await booster.actions.request_callback.handler(BIZ, ROW, {}, { session_id: '972501234567' });
  assert.equal(r.confirmationText, 'דיוה תחזור אליך בהקדם 🙂',
    'the client is answered even when Diva could not be pinged — F1 is a known, accepted gap');
});

// Owner, live demo: the word "מחשבון" is banned — "נשמע זול ומיושן". Banned
// from every line the bot says, not only from the one she happened to be shown.
test('the word "מחשבון" appears nowhere in the booster\'s bot copy', () => {
  for (const file of ['../lib/modules/booster.js', '../lib/booster-messages.js']) {
    const src = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.ok(!src.includes('מחשבון'), `${file} still says "מחשבון" — the owner banned the word`);
  }
});
