// Task 31c2d903: a paying express client the portal knows by phone only (x_state, no portal contact — every client
// after Diva's "שולם", also Morning's own match). Before: "כן, לבטל ולקבל החזר" recorded nothing (Booster's "ההחזר
// בוצע" was refused, no refund message), and "כמה עולה להוסיף דומיין?" went to Diva. Now the cancel and the add-on go
// to the portal by the phone, with the code and the approved wordings of a portal contact.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const P = await import('../lib/client-mode/x2-phone-only.js');
const C = await import('../lib/client-mode/x2-cancel.js');
const A = await import('../lib/client-mode/x2-addons.js');
const { PACK_TEXT } = await import('../lib/client-mode/x2-requests.js');
const { makePortalTools } = await import('../lib/client-mode/portal-tools.js');
const h = await import('../lib/client-mode/handler.js');

const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-25T10:00:00Z');
const ENV = { LIZI_X2_CANCEL: 'on', LIZI_X2_ADDONS: 'on' };
const ADDONS = [
  { key: 'domain', name: 'דומיין', aliases: ['כתובת לאתר'], builds: ['רישום הכתובת'], price_ils: 120, recurring: 'yearly', status: 'approved' },
  { key: 'blog', name: 'בלוג', price_ils: 290, status: 'approved' },
];
const inside = { status: 'x2_live', stage: 6, pkg: 'x2_landing', paid_at: new Date(NOW - 10 * DAY).toISOString(), refund_until: new Date(NOW + 20 * DAY).toISOString(), business_name: 'עסק בדיקה PWTEST' };
const after = { ...inside, paid_at: new Date(NOW - 40 * DAY).toISOString(), refund_until: new Date(NOW - 10 * DAY).toISOString() };

function world({ state = inside, record = { ok: true, id: 'CAN-1' }, order = { ok: true, id: 'ADD-1' }, addons = { ok: true, addons: ADDONS } } = {}) {
  const calls = [];
  P._setDepsForTest({
    env: ENV,
    menus: { expressState: async () => state },
    tools: {
      async record_cancel(a) { calls.push(['record_cancel', a]); return record; },
      async get_addons() { calls.push(['get_addons']); return addons; },
      async order_addon(a) { calls.push(['order_addon', a]); return order; },
      async ask_diva(a) { calls.push(['ask_diva', a]); return { ok: true }; },
    },
  });
  const turn = (message, last) => P.phoneOnlyTurn({ from: FROM, who: 'דיוה', message, history: last ? [{ role: 'assistant', content: last }] : [], now: NOW });
  return { calls, turn, of: (name) => calls.filter((c) => c[0] === name) };
}

test('inside the 30 days, "כן, לבטל ולקבל החזר" → recorded in the portal (refund), Diva\'s line, the approved refund-yes', async () => {
  const w = world();
  const r = await w.turn('כן, לבטל ולקבל החזר', C.REFUND_TEXT);
  assert.equal(r.reply, C.REFUND_YES_TEXT);
  assert.equal(w.of('record_cancel').length, 1);
  assert.equal(w.of('record_cancel')[0][1].kind, 'refund');
  assert.equal(w.of('record_cancel')[0][1].refund_until, new Date(inside.refund_until).toISOString());
  assert.equal(w.of('ask_diva').length, 1);
  assert.match(w.of('ask_diva')[0][1].summary, /החזר מלא/);
});

test('after the 30 days, "כן, לבטל" under the [cancel] question → recorded (regular), Diva\'s one action, the paid period', async () => {
  const w = world({ state: after });
  const through = C.paidThrough(after.paid_at, NOW);
  const r = await w.turn('כן, לבטל', C.cancelText(through));
  assert.equal(r.reply, C.cancelDoneText(through));
  assert.equal(w.of('record_cancel')[0][1].kind, 'regular');
  assert.equal(w.of('ask_diva').length, 1);
  assert.doesNotMatch(r.reply, /החזר/);
});

test('the portal does not take the cancel (unknown phone / down) → { failed }: nothing promised, no line from here', async () => {
  for (const record of [{ ok: false, error: 'unknown_client', status: 404 }, { ok: false, error: 'http_502' }]) {
    let w = world({ record });
    assert.deepEqual(await w.turn('כן, לבטל ולקבל החזר', C.REFUND_TEXT), { failed: record.error });
    assert.equal(w.of('ask_diva').length, 0);
    w = world({ state: after, record });
    assert.deepEqual(await w.turn('כן, לבטל', C.cancelText(C.paidThrough(after.paid_at, NOW))), { failed: record.error });
  }
});

test('"להמשיך עם האתר" under the refund question → the approved keep line, nothing recorded', async () => {
  const w = world();
  const r = await w.turn('להמשיך עם האתר', C.REFUND_TEXT);
  assert.equal(r.reply, C.KEEP_TEXT);
  assert.equal(w.calls.length, 0);
});

test('"כמה עולה להוסיף דומיין?" → the row of the approved list (quoteText with its buttons); its yes → the order, addon-yes', async () => {
  const w = world();
  const q = await w.turn('כמה עולה להוסיף דומיין?');
  assert.equal(q.reply, A.quoteText(A.cleanAddons(ADDONS)[0]));
  assert.match(q.reply, /120 ₪ \+ מע"מ לשנה/);
  assert.deepEqual(q.buttons, A.QUOTE_BUTTONS);
  const y = await w.turn('כן, להזמין', q.reply);
  assert.equal(y.reply, PACK_TEXT);
  assert.deepEqual(w.of('order_addon')[0][1], { addon_key: 'domain', price_ils: 120 });
  assert.equal(w.of('ask_diva').length, 0);
});

test('the billing menu\'s "חבילת 5 עדכונים" tap → the pack\'s quote from the approved list (task c4d8f0a3; was Diva)', async () => {
  const pack = { key: 'updates_5', name: 'חבילת 5 עדכונים', aliases: ['עוד עדכונים'], builds: ['5 בקשות נוספות', 'לניצול תוך 60 יום מרגע התשלום'], price_ils: 49, recurring: 'none', status: 'approved' };
  const w = world({ addons: { ok: true, addons: [...ADDONS, pack] } });
  const r = await w.turn('חבילת 5 עדכונים');
  assert.equal(r.reply, A.quoteText(A.cleanAddons([pack])[0]));
  assert.match(r.reply, /49 ₪/);
  assert.deepEqual(r.buttons, A.QUOTE_BUTTONS);
  assert.equal(w.of('ask_diva').length, 0);
  // the words alone, not the tap, still need a price word
  assert.equal(await world({ addons: { ok: true, addons: [pack] } }).turn('יש חבילת 5 עדכונים חדשה?'), null);
});

test('no quote without a row or a price word: a change request, an add-on not in the list, an unreadable list → null (Diva, as before)', async () => {
  for (const [msg, opts] of [
    ['אפשר להוסיף עמוד צור קשר?', {}],
    ['כמה עולה חנות אונליין?', {}],
    ['כמה עולה להוסיף דומיין?', { addons: { ok: false, error: 'http_502' } }],
    ['רוצה לבטל, כמה עולה?', {}],
  ]) {
    const w = world(opts);
    assert.equal(await w.turn(msg), null, msg);
    assert.equal(w.of('order_addon').length, 0);
  }
});

test('the state is Booster\'s own (the portal has no x_state for the phone) → null: nothing recorded, Diva as before', async () => {
  const w = world({ state: { status: 'x2_live', source: 'booster' } });
  assert.equal(await w.turn('כן, לבטל ולקבל החזר', C.REFUND_TEXT), null);
  assert.equal(await w.turn('כמה עולה להוסיף דומיין?'), null);
  assert.equal(w.calls.length, 0);
});

test('the portal tools by phone alone: the cancel and the order carry client_ref null, the portal finds the lead by phone', async () => {
  const bodies = [];
  const fetchFn = async (url, init) => { bodies.push({ url, body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify({ id: 'X-1' }), { status: 200 }); };
  const t = makePortalTools({ phone: '0528250088', clientRef: null, fetchFn, env: { BOT_SECRET: 'test-secret', PORTAL_URL: 'http://portal.test' } });
  assert.deepEqual(await t.record_cancel({ kind: 'refund', confirmed_at: new Date(NOW).toISOString() }), { ok: true, id: 'X-1' });
  assert.deepEqual(await t.order_addon({ addon_key: 'domain', price_ils: 120 }), { ok: true, order_id: 'X-1' });
  assert.match(bodies[0].url, /\/bot\/x\/cancel-request$/);
  assert.equal(bodies[0].body.client_ref, null);
  assert.equal(bodies[0].body.phone_norm, '0528250088');
  assert.match(bodies[1].url, /\/bot\/x\/addon-order$/);
  assert.equal(bodies[1].body.client_ref, null);
});

// ── the handler: the client the portal does not know as a contact (boosterOnly) ─────────────────────────────────
const at = (msAgo) => new Date(Date.now() - msAgo).toISOString();
function turnWorld({ rows, own }) {
  process.env.LIZI_X2 = 'on';
  process.env.LIZI_X2_BUSINESS_ID = 'biz-x2';
  const sent = [];
  const tg = [];
  const questions = [];
  h._setDbForTest({ async recentRows() { return rows; }, async requestOfSent() { return null; }, async saveOut() {}, async saveMedia() {} });
  h._setDepsForTest({
    standdown: async () => false,
    shadow: { isShadow: async () => false },
    send: async (m) => { sent.push(m); return { messages: [{ id: 'w2' }] }; },
    sendButtons: async (m) => { sent.push(m); return { messages: [{ id: 'w2' }] }; },
    sendTelegram: async (t) => { tg.push(t); return true; },
    menus: { menusOn: () => true, expressState: async () => ({ ...inside }) },
    lastQuestion: { openQuestionOf: () => null, answeredByText: () => false, lastQuestionOf: () => ({ ids: new Set(['x2x:yes', 'x2x:no']) }) },
    question: async (a) => { questions.push(a); return { ok: true }; },
    phoneOnly: async () => own,
    agent: async () => { throw new Error('the agent must not answer here'); },
  });
  return { sent, tg, questions };
}
const yesRows = [
  { direction: 'out', message_type: 'text', sent_text: C.REFUND_TEXT, text: C.REFUND_TEXT, created_at: at(5_000) },
  { direction: 'in', handled: 'client_mode', message_type: 'text', text: 'כן, לבטל ולקבל החזר', created_at: at(1_000) },
];
const phoneOnly = { name: 'דיוה', clients: [], booster: { status: 'x2_live' } };

test('handler: the phone-only turn answered → its reply and buttons go out, nothing else to Diva or Booster', async () => {
  const w = turnWorld({ rows: yesRows, own: { reply: C.REFUND_YES_TEXT, buttons: null } });
  const reply = await h.answerTurn({ businessId: 'biz-x2', from: FROM, contact: phoneOnly });
  assert.equal(reply, C.REFUND_YES_TEXT);
  assert.equal(w.sent[0].text, C.REFUND_YES_TEXT);
  assert.equal(w.tg.length, 0);
  assert.equal(w.questions.length, 0);
});

test('handler: the portal did not take the cancel → fail closed: the hold phrase, one line to Diva with the reason, no refund promise', async () => {
  const w = turnWorld({ rows: yesRows, own: { failed: 'unknown_client' } });
  const reply = await h.answerTurn({ businessId: 'biz-x2', from: FROM, contact: phoneOnly });
  assert.doesNotMatch(String(reply), /החזר מלא על דמי המנוי/);
  assert.equal(w.tg.length, 1);
  assert.match(w.tg[0], /לא קיבל את רישום הביטול \(unknown_client\)/);
  assert.match(w.tg[0], /לא הבטיחה החזר/);
  assert.equal(w.questions.length, 0);
});

test('handler: nothing for the phone-only turn → as before (the question to Booster with its words)', async () => {
  const w = turnWorld({ rows: [{ direction: 'in', handled: 'client_mode', message_type: 'text', text: 'אפשר להוסיף עמוד צור קשר?', created_at: at(1_000) }], own: null });
  await h.answerTurn({ businessId: 'biz-x2', from: FROM, contact: phoneOnly });
  assert.equal(w.questions.length, 1);
  assert.match(w.questions[0].text, /עמוד צור קשר/);
});
