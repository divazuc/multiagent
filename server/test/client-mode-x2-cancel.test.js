// E2d (LIZI_X2_CANCEL=on): cancelling the subscription in the first 30 days.
// Inside the window → Diva's refund question with buttons; the yes → a line to
// Diva with the two separate Morning actions (cancel the standing order, refund
// the transaction) + Diva's refund-yes; "להמשיך עם האתר" → nothing to Diva.
// After the window, or unknown → Diva, as before. Scripted model, fake portal.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const { runClientAgent, _setMessagesCreateForTest, agentTools, buildSystemPrompt } = await import('../agents/client.js');
const { normalizePlaybook } = await import('../lib/client-mode/playbook.js');
const { expressPlaybook } = await import('../lib/client-mode/x2-book.js');
const { fakePortal } = await import('../lib/client-mode/eval.js');
const C = await import('../lib/client-mode/x2-cancel.js');
const menus = await import('../lib/client-mode/x2-menus.js');
const { VOICE_LINE, X2_UNKNOWN_MSG } = await import('../lib/client-mode/x2-texts.js');

const client = { name: 'מיכל', phone: '972528250088', sites: ['michal.co.il'] };
const NOW = Date.parse('2026-11-10T11:00:00+02:00');
const INSIDE = { until: '2026-11-25T23:59:00+02:00', paid_at: '2026-10-26T10:00:00+02:00', business: 'הסטודיו של מיכל' };
const AFTER = { until: '2026-11-01T23:59:00+02:00', paid_at: '2026-10-02T10:00:00+02:00' };
const book = (refund = INSIDE, more = {}) => expressPlaybook(normalizePlaybook(null), { counting: false, addons: false, cancel: true, refund, ...more });

const usage = { input_tokens: 1000, output_tokens: 100 };
const toolUse = (name, input) => ({ stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id: `tu_${name}`, name, input }] });
const text = (t) => ({ stop_reason: 'end_turn', usage, content: [{ type: 'text', text: t }] });
function script(...responses) {
  const seen = [];
  _setMessagesCreateForTest(async (params) => { seen.push(params); return responses.shift() ?? text('...'); });
  return seen;
}
const portal = () => fakePortal({ client }, NOW);
const run = (p, input, playbook = book()) => runClientAgent({ client, playbook, tools: p.tools, history: [], now: NOW, ...input });
const diva = (p) => p.calls.filter((c) => c.tool === 'ask_diva');
const asked = [{ role: 'user', content: 'רוצים לבטל' }, { role: 'assistant', content: C.REFUND_TEXT }];

// ── pure ─────────────────────────────────────────────────────────────────────

test('the window: refund_until from Booster, else 30 days from paid_at, else unknown', () => {
  assert.equal(C.refundUntil({ refund_until: '2026-11-25T21:59:00Z' }), '2026-11-25T21:59:00.000Z');
  assert.equal(C.refundUntil({ paid_at: '2026-11-01T10:00:00Z' }), '2026-12-01T10:00:00.000Z');
  assert.equal(C.refundUntil({ status: 'x2_live' }), null);
  assert.equal(C.inRefundWindow(INSIDE.until, NOW), true);
  assert.equal(C.inRefundWindow(AFTER.until, NOW), false);
  assert.equal(C.inRefundWindow(null, NOW), null);
});

test('Diva\'s wording: the refund question and its yes, buttons up to 20 characters, a choice without the voice line', () => {
  assert.match(C.REFUND_TEXT, /תקבלו החזר מלא/);
  assert.match(C.REFUND_TEXT, /יימחק/);
  assert.match(C.REFUND_TEXT, /מאשרים את הביטול\?/);
  assert.deepEqual(C.REFUND_BUTTONS.map((b) => b.title), ['כן, לבטל ולקבל החזר', 'להמשיך עם האתר']);
  for (const t of [C.REFUND_TEXT, C.KEEP_TEXT, C.cancelText('2026-12-01')]) {
    assert.ok(t.endsWith('?') && !t.includes(VOICE_LINE), t); // Diva 06.12: a choice, buttons only
    assert.doesNotMatch(t, /אנחנו|חבילות אקספרס/);
  }
  for (const b of [...C.REFUND_BUTTONS, ...C.CANCEL_BUTTONS, ...C.KEEP_BUTTONS]) assert.ok([...b.title].length <= 20, b.title);
  // Diva 23.12 22:08: the buttons by the refund entitlement; "להישאר" is gone.
  assert.deepEqual(C.CANCEL_BUTTONS.map((b) => b.title), ['כן, לבטל', 'להמשיך עם האתר']);
  // Diva 23.12 22:10, word for word.
  assert.equal(C.REFUND_YES_TEXT, 'בקשת הביטול התקבלה, ולא יהיו חיובים נוספים. החזר מלא על דמי המנוי יבוצע בתוך 14 יום, לאמצעי התשלום שבו שילמתם, ואעדכן אתכם כאן כשהוא בוצע. האתר יורד מהאוויר עם הביטול.');
  assert.equal(C.REFUND_YES_BUTTONS, null);
  assert.equal(C.cancelDoneText('2026-12-01'), 'בקשת הביטול התקבלה, ולא יהיו חיובים נוספים בהוראת הקבע. המנוי שלכם פעיל עד 1.12.2026, סוף התקופה ששילמתם עליה, והאתר נשאר באוויר עד אז.');
  assert.equal(C.cancelText('2026-12-01'), 'אפשר לבטל בכל רגע. האתר יישאר באוויר עד 1.12.2026, סוף התקופה ששולמה, ואז יירד. לבטל את המנוי?');
});

test('the end of the paid period: the day before the next charge by the first payment\'s day; 29–31 → the 28th + the 5.6 days', () => {
  const at = (iso) => Date.parse(iso);
  assert.equal(C.paidThrough('2026-10-02T10:00:00+03:00', at('2026-11-10T11:00:00+02:00')), '2026-12-01');
  assert.equal(C.paidThrough('2026-10-15T10:00:00+03:00', at('2026-11-10T11:00:00+02:00')), '2026-11-14');
  assert.equal(C.paidThrough('2026-10-15T10:00:00+03:00', at('2026-11-15T11:00:00+02:00')), '2026-12-14'); // a charge day counts as charged
  assert.equal(C.paidThrough('2026-10-31T10:00:00+02:00', at('2026-11-10T11:00:00+02:00')), '2026-11-30'); // 27th + 3 days
  assert.equal(C.paidThrough('2026-10-29T10:00:00+02:00', at('2027-01-30T11:00:00+02:00')), '2027-02-28'); // 27.2 + 1
  assert.equal(C.paidThrough('2026-10-31T10:00:00+02:00', at('2027-01-30T11:00:00+02:00')), '2027-03-02'); // 27.2 + 3
  assert.equal(C.paidThrough('2026-11-30T23:30:00+02:00', at('2026-12-10T11:00:00+02:00')), '2026-12-29'); // joined the 30th: 27.12 + 2
  assert.equal(C.paidThrough('2026-12-01T00:30:00+02:00', at('2026-12-10T11:00:00+02:00')), '2026-12-31'); // just after midnight Israel = the 1st
  assert.equal(C.paidThrough('2026-11-20T10:00:00+02:00', at('2026-12-28T11:00:00+02:00')), '2027-01-19'); // over the year
  assert.equal(C.paidThrough(null, NOW), null);
});

test('yes / keep: the button titles and plain words', () => {
  assert.equal(C.askedRefund(C.REFUND_TEXT), true);
  assert.equal(C.askedRefund('לבטל את "באנר"?'), false);
  for (const y of ['כן, לבטל ולקבל החזר', 'כן, לבטל', 'כן', 'מאשרים', 'לבטל']) assert.equal(C.confirmsRefund(y), true, y);
  assert.equal(C.askedCancel(C.cancelText('2026-12-01')), true);
  assert.equal(C.askedCancel(C.REFUND_TEXT), false);
  assert.equal(C.askedRefund(C.cancelText('2026-12-01')), false);
  for (const n of ['להמשיך עם האתר', 'לא', 'רגע, עוד לא', 'בעצם להישאר']) assert.equal(C.confirmsRefund(n), false, n);
  assert.equal(C.keepsSite('להמשיך עם האתר'), true);
});

test('the line to Diva: two separate actions, both hers; dates; a warning after the window', () => {
  const line = C.refundLine('מיכל (…0088)', { until: INSIDE.until, paidAt: INSIDE.paid_at, business: INSIDE.business, now: NOW });
  assert.match(line, /1\. לבטל את הוראת הקבע/);
  assert.match(line, /2\. לזכות את העסקה/);
  assert.match(line, /הבוט לא נוגע בכסף/);
  assert.match(line, /הסטודיו של מיכל/);
  assert.match(line, /החזר מלא עד: 25\.11\.2026/);
  assert.doesNotMatch(line, /⚠️/);
  assert.match(C.refundLine('x', { until: AFTER.until, now: NOW }), /⚠️/);
});

// ── the agent ────────────────────────────────────────────────────────────────

test('off: no cancel_subscription tool and the scripts stay the agent\'s', () => {
  const off = expressPlaybook(normalizePlaybook(null), { counting: false, addons: false, cancel: false });
  assert.ok(!agentTools(off).some((t) => t.name === 'cancel_subscription'));
  assert.equal(off.refund, null);
  assert.ok(agentTools(book()).some((t) => t.name === 'cancel_subscription'));
  assert.match(buildSystemPrompt(book()), /### refund \(נשלח מהמערכת/);
  assert.doesNotMatch(buildSystemPrompt(off), /### refund \(נשלח מהמערכת/);
});

test('inside 30 days: the tool sends the refund question with buttons, no Diva, no money', async () => {
  const p = portal();
  script(toolUse('cancel_subscription', { words: 'לבטל את המנוי' }), text('לא אמור לצאת'));
  const r = await run(p, { message: 'אנחנו רוצים לבטל את המנוי' });
  assert.equal(r.reply, C.REFUND_TEXT);
  assert.deepEqual(r.buttons, C.REFUND_BUTTONS);
  assert.equal(diva(p).length, 0);
  assert.equal(r.escalated, false);
});

test('inside 30 days, the yes: no model turn, Diva gets the two actions, the client gets refund-yes', async () => {
  const p = portal();
  const seen = script();
  const r = await run(p, { message: 'כן, לבטל ולקבל החזר', history: asked });
  assert.equal(seen.length, 0);
  assert.equal(r.reply, C.REFUND_YES_TEXT);
  assert.deepEqual(r.buttons, C.REFUND_YES_BUTTONS);
  assert.equal(diva(p).length, 1);
  assert.equal(diva(p)[0].args.reason, 'cancel');
  assert.match(diva(p)[0].args.summary, /הוראת הקבע[\s\S]*לזכות את העסקה/);
  assert.equal(p.calls.filter((c) => c.tool === 'cancel_request').length, 0);
});

test('inside 30 days, "להמשיך עם האתר": a closing line, nothing to Diva', async () => {
  const p = portal();
  const seen = script();
  const r = await run(p, { message: 'להמשיך עם האתר', history: asked });
  assert.equal(seen.length, 0);
  assert.equal(r.reply, C.KEEP_TEXT);
  assert.equal(diva(p).length, 0);
});

test('the yes after the window closed (asked yesterday): Diva with a warning, no refund promise', async () => {
  const p = portal();
  script();
  const r = await run(p, { message: 'כן', history: asked }, book(AFTER));
  assert.equal(r.reply, X2_UNKNOWN_MSG);
  assert.match(diva(p)[0].args.summary, /⚠️/);
  assert.equal(p.calls.filter((c) => c.tool === 'record_cancel').length, 0);
});

test('after 30 days: Diva\'s [cancel] question with the end of the paid period, "כן, לבטל" · "להמשיך עם האתר", nothing to Diva yet', async () => {
  const p = portal();
  script(toolUse('cancel_subscription', { words: 'לבטל את המנוי' }));
  const r = await run(p, { message: 'אני רוצה לבטל את המנוי' }, book(AFTER));
  assert.equal(r.reply, C.cancelText('2026-12-01'));
  assert.deepEqual(r.buttons, C.CANCEL_BUTTONS);
  assert.equal(diva(p).length, 0);
  assert.doesNotMatch(r.reply, /החזר/);
});

test('after 30 days, "כן, לבטל": no model turn, Diva\'s wording with the date, one Morning action to Diva, no refund', async () => {
  const p = portal();
  const seen = script();
  const history = [{ role: 'user', content: 'רוצים לבטל' }, { role: 'assistant', content: C.cancelText('2026-12-01') }];
  const r = await run(p, { message: 'כן, לבטל', history }, book(AFTER));
  assert.equal(seen.length, 0);
  assert.equal(r.reply, 'בקשת הביטול התקבלה, ולא יהיו חיובים נוספים בהוראת הקבע. המנוי שלכם פעיל עד 1.12.2026, סוף התקופה ששילמתם עליה, והאתר נשאר באוויר עד אז.');
  assert.equal(r.buttons, null);
  assert.equal(diva(p).length, 1);
  assert.equal(diva(p)[0].args.reason, 'cancel');
  assert.match(diva(p)[0].args.summary, /לבטל את הוראת הקבע/);
  assert.match(diva(p)[0].args.summary, /האתר באוויר עד: 1\.12\.2026/);
  assert.doesNotMatch(diva(p)[0].args.summary, /לזכות את העסקה/);
  assert.equal(p.calls.filter((c) => c.tool === 'record_cancel').length, 0);
  const k = await run(portal(), { message: 'להמשיך עם האתר', history }, book(AFTER));
  assert.equal(k.reply, C.KEEP_TEXT);
});

test('a joiner on the 31st: the date and Diva\'s line carry the 5.6 days', async () => {
  const p = portal();
  script();
  const late = { until: '2026-10-01T23:59:00+02:00', paid_at: '2026-08-31T10:00:00+03:00' };
  const history = [{ role: 'assistant', content: C.cancelText('2026-11-30') }];
  const r = await run(p, { message: 'כן, לבטל', history }, book(late));
  assert.match(r.reply, /פעיל עד 30\.11\.2026/);
  assert.match(diva(p)[0].args.summary, /כולל 3 ימי הטבה, סעיף 5\.6/);
});

test('unknown dates: to Diva as before, the "not sure" sentence, no refund', async () => {
  for (const refund of [null, { until: null, paid_at: null }]) {
    const p = portal();
    script(toolUse('cancel_subscription', { words: 'לבטל את המנוי' }));
    const r = await run(p, { message: 'אני רוצה לבטל את המנוי' }, book(refund));
    assert.equal(r.reply, X2_UNKNOWN_MSG);
    assert.equal(diva(p).length, 1);
    assert.equal(diva(p)[0].args.reason, 'cancel');
    assert.doesNotMatch(r.reply, /החזר/);
  }
});

// ── the billing menu ─────────────────────────────────────────────────────────

const CONTACT = { clients: [{ ref: 'c1', contact_name: 'מיכל' }] };
const tap = { interactive: { list_reply: { id: 'x2m:bill:cancel', title: 'לבטל את המנוי' } } };
function menuWorld(state, env) {
  const sent = [];
  menus._setDepsForTest({
    now: () => NOW, env,
    async fetchXState() { return state; },
    io: {
      async sendText(m) { sent.push(m); return {}; },
      async sendButtons(m) { sent.push(m); return {}; },
      async sendList(m) { sent.push(m); return {}; },
      async notify() {},
      async saveOut() {},
    },
  });
  return { sent, go: () => menus.handlePaidMenu({ businessId: 'b', from: '972528250088', contact: CONTACT, message: tap, text: null }, NOW) };
}

test('menu "לבטל את המנוי": inside 30 days the refund question at once; after, unknown or off → the agent', async () => {
  const a = menuWorld({ status: 'x2_live', paid_at: INSIDE.paid_at }, { LIZI_X2_CANCEL: 'on' });
  assert.deepEqual(await a.go(), { handled: true, done: 'refund_ask' });
  assert.equal(a.sent[0].text, C.REFUND_TEXT);
  assert.deepEqual(a.sent[0].buttons, C.REFUND_BUTTONS);

  for (const [state, env] of [
    [{ status: 'x2_live', refund_until: AFTER.until }, { LIZI_X2_CANCEL: 'on' }],
    [{ status: 'x2_live' }, { LIZI_X2_CANCEL: 'on' }],
    [{ status: 'x2_live', paid_at: INSIDE.paid_at }, {}],
  ]) {
    const w = menuWorld(state, env);
    assert.deepEqual(await w.go(), { passOn: true });
    assert.equal(w.sent.length, 0);
  }
  menus._setDepsForTest(null);
});

// The state as Booster pushes it to the portal (x2-portal-state.ts x2PortalState): the first payment is `joined_at`,
// never `paid_at` (task 46f0a9d8). After the 30 days, "לבטל את המנוי" got "העברתי לדיוה" on the real environment.
test('menu "לבטל את המנוי" after 30 days, on the state Booster pushes (joined_at): the [cancel] question, and the yes records the date', async () => {
  const pushed = { status: 'x2_live', stage: 6, joined_at: '2026-10-02T08:00:00.000Z', refund_until: '2026-11-01T08:00:00.000Z', billing_day: 2, next_charge_at: '2026-12-02', next_charge_ils: 199 };
  const w = menuWorld(pushed, { LIZI_X2_CANCEL: 'on' });
  assert.deepEqual(await w.go(), { handled: true, done: 'cancel_ask' });
  assert.deepEqual(w.sent[0].buttons, C.CANCEL_BUTTONS);
  assert.match(w.sent[0].text, /סוף התקופה ששולמה/);
  menus._setDepsForTest(null);
  const inside = menuWorld({ ...pushed, joined_at: '2026-10-26T08:00:00.000Z', refund_until: '2026-11-25T08:00:00.000Z' }, { LIZI_X2_CANCEL: 'on' });
  assert.deepEqual(await inside.go(), { handled: true, done: 'refund_ask' });
  menus._setDepsForTest(null);
  assert.equal(C.paidAtOf(pushed), pushed.joined_at);
  assert.equal(C.paidAtOf({ paid_at: AFTER.paid_at, joined_at: pushed.joined_at }), AFTER.paid_at);
});

// ── the portal record (Booster pulls it) ─────────────────────────────────────

test('inside 30 days, the yes is recorded once in the portal as a refund cancel, with the dates', async () => {
  const p = portal();
  script();
  await run(p, { message: 'כן, לבטל ולקבל החזר', history: asked });
  const rec = p.calls.filter((c) => c.tool === 'record_cancel');
  assert.equal(rec.length, 1);
  assert.deepEqual(rec[0].args, { kind: 'refund', paid_at: INSIDE.paid_at, refund_until: INSIDE.until, confirmed_at: new Date(NOW).toISOString() });
  assert.equal(diva(p).length, 1);
});

test('a failed portal record: the client still gets refund-yes and Diva her line', async () => {
  const p = portal();
  p.tools.record_cancel = async () => { throw new Error('down'); };
  script();
  const r = await run(p, { message: 'כן', history: asked });
  assert.equal(r.reply, C.REFUND_YES_TEXT);
  assert.equal(diva(p).length, 1);
});

test('"להמשיך עם האתר": nothing recorded', async () => {
  const p = portal();
  script();
  await run(p, { message: 'להמשיך עם האתר', history: asked });
  assert.equal(p.calls.filter((c) => c.tool === 'record_cancel').length, 0);
});

test('portal tools: POST /bot/x/cancel-request, signed, with the phone, client and dates', async () => {
  const { makePortalTools } = await import('../lib/client-mode/portal-tools.js');
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, body: JSON.parse(init.body), signed: !!Object.keys(init.headers).find((h) => /sig/i.test(h)) });
    return new Response(JSON.stringify({ id: 'x1' }), { status: 200 });
  };
  const tools = makePortalTools({ phone: '972528250088', clientRef: 'c1', fetchFn, env: { BOT_SECRET: 's', PORTAL_URL: 'https://p.invalid' } });
  const args = { kind: 'refund', paid_at: '2026-10-26T08:00:00.000Z', refund_until: '2026-11-25T21:59:00.000Z', confirmed_at: '2026-11-10T09:00:00.000Z' };
  assert.deepEqual(await tools.record_cancel(args), { ok: true, id: 'x1' });
  assert.equal(seen[0].url, 'https://p.invalid/bot/x/cancel-request');
  assert.deepEqual(seen[0].body, { phone_norm: '972528250088', client_ref: 'c1', ...args });
  assert.ok(seen[0].signed);
});

// ── the full refund is once per client (spec 2026-12-16 §6, Booster's refund_used) ──

test('refund_used: no window, never the paid_at fallback; the refund row answers with the [rejoin] facts', async () => {
  assert.equal(C.refundUntil({ refund_used: true, refund_until: null, paid_at: INSIDE.paid_at }), null);
  assert.equal(C.refundUntil({ refund_used: false, paid_at: '2026-11-01T10:00:00Z' }), '2026-12-01T10:00:00.000Z');
  assert.match(C.REFUND_USED_TEXT, /פעם אחת בלבד, והוא כבר נוצל/);

  const w = menuWorld({ status: 'x2_live', refund_used: true, paid_at: INSIDE.paid_at }, { LIZI_X2_CANCEL: 'on' });
  assert.deepEqual(await w.go(), { handled: true, done: 'cancel_ask' }); // "לבטל את המנוי" → the [cancel] question, not the refund one
  assert.equal(w.sent[0].text, C.cancelText('2026-11-25'));
  assert.deepEqual(w.sent[0].buttons, C.CANCEL_BUTTONS);

  const r = menuWorld({ status: 'x2_live', refund_used: true }, { LIZI_X2_CANCEL: 'on' });
  const refundTap = { interactive: { list_reply: { id: 'x2m:bill:refund', title: 'החזר' } } };
  assert.deepEqual(await menus.handlePaidMenu({ businessId: 'b', from: '972528250088', contact: CONTACT, message: refundTap, text: null }, NOW), { handled: true, done: 'refund_used' });
  assert.equal(r.sent[0].text, C.REFUND_USED_TEXT);
  menus._setDepsForTest(null);
});

test('refund_used: a regular cancel ([cancel] question, then "ההחזר כבר נוצל" to Diva), no refund promise, and the book points to [rejoin]', async () => {
  const p = portal();
  script(toolUse('cancel_subscription', { words: 'לבטל ולקבל החזר' }));
  const used = book({ until: null, paid_at: INSIDE.paid_at, used: true });
  const r = await run(p, { message: 'אני רוצה לבטל ולקבל החזר' }, used);
  assert.equal(r.reply, C.cancelText('2026-11-25'));
  assert.deepEqual(r.buttons, C.CANCEL_BUTTONS);
  assert.equal(diva(p).length, 0);
  const y = await run(p, { message: 'כן, לבטל', history: [{ role: 'assistant', content: r.reply }] }, used);
  assert.match(y.reply, /פעיל עד 25\.11\.2026/);
  assert.equal(diva(p).length, 1);
  assert.match(diva(p)[0].args.summary, /ההחזר המלא כבר נוצל/);
  assert.doesNotMatch(y.reply, /החזר/);
  assert.equal(p.calls.filter((c) => c.tool === 'record_cancel').length, 0);
  assert.ok(used.do.some((d) => /rejoin/.test(d)));
  assert.ok(!book().do.some((d) => /rejoin/.test(d)));
});

// Mismatch lag-live-cancelled (real env 24.12): the subscription is already cancelled in Booster (x2_cancelled).
test('already cancelled in Booster: the tool never asks again, an old yes records nothing and promises no refund — Diva gets one line', async () => {
  const cancelled = { ...INSIDE, cancelled: true };
  assert.equal(book(cancelled).refund.cancelled, true);
  let p = portal();
  script(toolUse('cancel_subscription', { words: 'לבטל את המנוי' }), text('לא אמור לצאת'));
  let r = await run(p, { message: 'אנחנו רוצים לבטל את המנוי' }, book(cancelled));
  assert.equal(r.reply, X2_UNKNOWN_MSG);
  assert.equal(diva(p).length, 1);
  assert.match(diva(p)[0].args.summary, /כבר מבוטל/);
  p = portal();
  script();
  r = await run(p, { message: 'כן, לבטל ולקבל החזר', history: asked }, book(cancelled));
  assert.equal(r.reply, X2_UNKNOWN_MSG);
  assert.notEqual(r.reply, C.REFUND_YES_TEXT);
  assert.equal(p.calls.filter((c) => c.tool === 'record_cancel').length, 0);
  assert.equal(diva(p).length, 1);
  assert.match(diva(p)[0].args.summary, /כבר מבוטל/);
});
