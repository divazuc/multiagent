// What was left of the flowchart of 23.12 (task 035ead11): "עניתי" back to the stage [חדש 42], the failed charge,
// "ההחזר בוצע", the confirm reminder [חדש 12], the question still with Diva [חדש 43], the glitch [חדש 27] and the
// question sent to Booster ([חדש 40]). Fakes only — nothing is sent.

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const ob = await import('../lib/client-mode/x2-outbox.js');
const fu = await import('../lib/client-mode/x2-followups.js');
const gl = await import('../lib/client-mode/x2-glitch.js');
const texts = await import('../lib/client-mode/x2-texts.js');
const booster = await import('../lib/booster-client.js');

const BIZ = '86efa161-divaz';
const PHONE = '0528250088'; // Diva's own number — the only phone tests may use
const TO = '972528250088';
const T0 = Date.parse('2026-12-14T10:00:00+02:00'); // a Monday
const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
const iso = (t) => new Date(t).toISOString();

// ── x2-outbox: the new keys ──
function outbox({ session = null, lead = { status: 'x2_paid', business: 'סטודיו בדיקה' }, lastInbound = iso(T0 - HOUR), approved = '' } = {}) {
  const rows = new Map();
  const sent = [], notes = [], cleared = [];
  ob._setDepsForTest({
    now: () => T0,
    env: { LIZI_X2_REMINDERS: 'on', LIZI_X2_BUSINESS_ID: BIZ, LIZI_X2_TEMPLATES: approved },
    db: {
      async getEvent(id) { return rows.get(id) ?? null; },
      async countToday() { return 0; },
      async claim(row) { if (rows.has(row.event_id)) return false; rows.set(row.event_id, { ...row }); return true; },
      async mark(id, patch) { rows.set(id, { ...rows.get(id), ...patch }); },
      async lastInbound() { return lastInbound; },
      async optedOut() { return false; },
      async extended() { return false; },
      async session() { return session; },
      async clearQuestion(b, p) { cleared.push([b, p]); },
    },
    io: {
      async sendText(a) { sent.push({ via: 'text', ...a }); return { messages: [{ id: 'wamid.1' }] }; },
      async sendButtons(a) { sent.push({ via: 'buttons', ...a }); return { messages: [{ id: 'wamid.1' }] }; },
      async sendTemplate(a) { sent.push({ via: 'template', ...a }); return { messages: [{ id: 'wamid.1' }] }; },
      async notify(text) { notes.push(text); return true; },
      async standdown() { return false; },
      async lookupLead() { return lead; },
    },
  });
  const push = (key, params = { business: 'סטודיו בדיקה' }) =>
    ob.deliverX2Message({ eventId: `ev-${key}`, payload: { key, params }, lead: { phone: PHONE, name: 'דיוה', status: lead?.status ?? 'x2_filling' } });
  return { rows, sent, notes, cleared, push };
}

test('[חדש 42] "עניתי": back to the stage the client is in, with its buttons, and the question is closed', async () => {
  const w = outbox();
  const r = await w.push('x2_diva_answered');
  assert.equal(r.body.status, 'sent');
  const stage = texts.paidStage({ status: 'x2_paid', business: 'סטודיו בדיקה' });
  assert.equal(w.sent[0].text, `${texts.X2_DIVA_ANSWERED}\n${stage.text}`);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.id), stage.buttons.map((b) => b.id));
  assert.deepEqual(w.cleared, [[BIZ, PHONE]]);
});

test('[חדש 42] a client who chose "כן, להמשיך בתהליך" gets nothing; Booster hears "continued"', async () => {
  const w = outbox({ session: { diva_question_at: iso(T0 - DAY), diva_go_at: iso(T0 - DAY + MIN) } });
  const r = await w.push('x2_diva_answered');
  assert.deepEqual([r.body.status, r.body.reason], ['skipped', 'continued']);
  assert.equal(w.sent.length, 0);
  assert.equal(w.cleared.length, 1);
});

test('[חדש 42] outside the window there is no template: a ready message to Diva', async () => {
  const w = outbox({ lastInbound: iso(T0 - 30 * HOUR) });
  const r = await w.push('x2_diva_answered');
  assert.equal(r.body.status, 'held');
  assert.equal(w.sent.length, 0);
  assert.equal(w.notes.length, 1);
});

test('the failed charge: no link, "לעדכן עכשיו" · "יש לי שאלה" inside the window, only "לעדכן עכשיו" in the template', async () => {
  const w = outbox();
  await w.push('x2_charge_failed');
  assert.deepEqual(w.sent[0].buttons.map((b) => b.title), ['לעדכן עכשיו', 'יש לי שאלה']);
  assert.doesNotMatch(w.sent[0].text, /https?:/);
  const o = outbox({ lastInbound: iso(T0 - 30 * HOUR), approved: 'x2_charge_failed' });
  await o.push('x2_charge_failed');
  assert.equal(o.sent[0].via, 'template');
  assert.deepEqual(o.sent[0].buttonParams.map((b) => b.value), ['x2f:update']);
});

test('"ההחזר בוצע" forgets the open question, so an old button no longer repeats it', async () => {
  const lq = await import('../lib/client-mode/x2-last-question.js');
  lq.rememberQuestion(TO, 'wamid.q', 'buttons', { to: TO, text: 'שאלה', buttons: [{ id: 'x2c:yes', title: 'כן' }], businessId: BIZ }, ['x2c:yes'], T0 - HOUR);
  assert.ok(lq.lastQuestionOf(BIZ, TO, T0));
  const w = outbox();
  const r = await w.push('x2_refund_done');
  assert.equal(r.body.status, 'sent');
  assert.equal(w.sent[0].text, texts.X2_FREE_TEXT.x2_refund_done({ business: 'סטודיו בדיקה', name: 'דיוה' }));
  assert.equal(lq.lastQuestionOf(BIZ, TO, T0), null);
});

// ── x2-followups ──
function followups({ confirm = [], questions = [], starts = [], sketches = [], picked = false, lastInbound = iso(T0 - HOUR), approved = '', standdown = false, lead = { business: 'סטודיו בדיקה' } } = {}) {
  const marks = [], sent = [], notes = [];
  let now = T0;
  fu._setDepsForTest({
    now: () => now,
    env: { LIZI_X2: 'on', LIZI_X2_REMINDERS: 'on', LIZI_X2_BUSINESS_ID: BIZ, LIZI_X2_TEMPLATES: approved },
    db: {
      async confirmWaiting() { return confirm.filter((r) => !r.confirm_reminded_at); },
      async divaQuestions() { return questions.filter((r) => !r.diva_still_at); },
      async notStarted() { return starts.filter((r) => !r.start_reminded_at); },
      async sketchesWaiting() { return sketches.filter((r) => !r.sketch_reminded_at); },
      async pickedSince() { return picked; },
      async markOnce(row, col, at) { if (row[col]) return false; row[col] = at; marks.push(col); return true; },
      async lastInbound() { return lastInbound; },
    },
    io: {
      async sendButtons(a) { sent.push({ via: 'buttons', ...a }); },
      async sendTemplate(a) { sent.push({ via: 'template', ...a }); },
      async notify(t) { notes.push(t); },
      async standdown() { return standdown; },
      async lookupLead() { return lead; },
    },
  });
  return { marks, sent, notes, setNow: (t) => { now = t; }, run: () => fu.runX2Followups(now) };
}

test('[חדש 12] a day after the summary: one reminder with its two buttons, never a second', async () => {
  const row = { business_id: BIZ, phone: PHONE, name: 'דיוה', confirm_wait_at: iso(T0 - DAY - MIN) };
  const w = followups({ confirm: [row], lastInbound: iso(T0 - 2 * HOUR) });
  assert.equal((await w.run()).reminded, 1);
  assert.equal(w.sent[0].text, texts.x2ConfirmRemind({ name: 'דיוה', business: 'סטודיו בדיקה' }));
  assert.match(w.sent[0].text, /^שלום דיוה, הכל מוכן לסקיצות של סטודיו בדיקה/);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.id), [texts.X2_BUTTONS.confirmStart.id, texts.X2_BUTTONS.addMore.id]);
  assert.equal((await w.run()).reminded, 0);
  assert.equal(w.sent.length, 1);
});

test('[חדש 12] not before a day, and not while Diva is in the chat', async () => {
  const early = followups({ confirm: [{ business_id: BIZ, phone: PHONE, confirm_wait_at: iso(T0 - 23 * HOUR) }] });
  assert.equal((await early.run()).reminded, 0);
  const diva = followups({ confirm: [{ business_id: BIZ, phone: PHONE, confirm_wait_at: iso(T0 - DAY - MIN) }], standdown: true });
  assert.equal((await diva.run()).reminded, 0);
  assert.equal(diva.marks.length, 0);
});

test('[חדש 12] outside the window: the template once approved, until then a ready message to Diva', async () => {
  const held = followups({ confirm: [{ business_id: BIZ, phone: PHONE, confirm_wait_at: iso(T0 - DAY - MIN) }], lastInbound: iso(T0 - 30 * HOUR) });
  await held.run();
  assert.equal(held.sent.length, 0);
  assert.match(held.notes[0], /הכל מוכן לסקיצות של סטודיו בדיקה/);
  const tpl = followups({ confirm: [{ business_id: BIZ, phone: PHONE, confirm_wait_at: iso(T0 - DAY - MIN) }], lastInbound: iso(T0 - 30 * HOUR), approved: 'x2_confirm_reminder' });
  await tpl.run();
  assert.equal(tpl.sent[0].templateName, 'x2_confirm_reminder');
  assert.equal(tpl.sent[0].buttonParams.length, 2);
});

test('[חדש 43] a business day: Thursday → Sunday, Saturday is not one', () => {
  const thu = Date.parse('2026-12-17T10:00:00+02:00');
  assert.equal(fu.afterBusinessDay(thu), Date.parse('2026-12-20T10:00:00+02:00'));
  assert.equal(fu.afterBusinessDay(T0), T0 + DAY);
  assert.equal(fu.isBusinessDay(Date.parse('2026-12-19T10:00:00+02:00')), false);
});

test('[חדש 43] the question still with Diva: Diva a line; the client the line with its buttons inside the window', async () => {
  const row = { business_id: BIZ, phone: PHONE, name: 'דיוה', diva_question_at: iso(T0 - DAY - MIN), diva_question: 'אפשר לחבר לשופיפיי?', diva_wait_at: iso(T0 - DAY) };
  const w = followups({ questions: [row], lastInbound: iso(T0 - HOUR) });
  assert.equal((await w.run()).still, 1);
  assert.match(w.notes[0], /^⏳ ליזי · דיוה \(0528250088\) מחכה לתשובה שלך מאתמול: "אפשר לחבר לשופיפיי\?"/);
  assert.equal(w.sent[0].text, texts.X2_DIVA_STILL);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.title), ['כן, להמשיך בתהליך', 'לחכות לתשובה']);
  await w.run();
  assert.equal(w.notes.length, 1);
});

test('[חדש 43] "כן, להמשיך בתהליך" or outside the window: only Diva\'s line', async () => {
  const going = followups({ questions: [{ business_id: BIZ, phone: PHONE, diva_question_at: iso(T0 - DAY - MIN), diva_go_at: iso(T0 - DAY) }] });
  await going.run();
  assert.deepEqual([going.notes.length, going.sent.length], [1, 0]);
  const late = followups({ questions: [{ business_id: BIZ, phone: PHONE, diva_question_at: iso(T0 - DAY - MIN) }], lastInbound: iso(T0 - 30 * HOUR) });
  await late.run();
  assert.deepEqual([late.notes.length, late.sent.length], [1, 0]);
  const early = followups({ questions: [{ business_id: BIZ, phone: PHONE, diva_question_at: iso(T0 - 20 * HOUR) }] });
  await early.run();
  assert.deepEqual([early.notes.length, early.sent.length], [0, 0]);
});

test('after "הסר": no reminder; the question still with Diva reaches only Diva', async () => {
  const out = followups({ confirm: [{ business_id: BIZ, phone: PHONE, confirm_wait_at: iso(T0 - DAY - MIN), opted_out_at: iso(T0 - HOUR) }],
    questions: [{ business_id: BIZ, phone: PHONE, diva_question_at: iso(T0 - DAY - MIN), opted_out_at: iso(T0 - HOUR) }] });
  assert.deepEqual(await out.run(), { reminded: 0, still: 0, started: 0, sketches: 0, collect: 0 });
  assert.deepEqual([out.notes.length, out.sent.length], [1, 0]);
});

test('off without LIZI_X2', async () => {
  fu._setDepsForTest({ env: { LIZI_X2_BUSINESS_ID: BIZ }, db: {}, io: {} });
  assert.deepEqual(await fu.runX2Followups(T0), { reminded: 0, still: 0, started: 0, sketches: 0, collect: 0 });
});

// ── x2-glitch ──
function glitch(outcomes) {
  const sent = [], notes = [], routed = [];
  gl._setDepsForTest({
    io: { async sendText(a) { sent.push(a); }, async notify(t) { notes.push(t); } },
    async route(args) {
      routed.push(args.message.id);
      if (outcomes.shift() === 'fail') await gl.holdGlitch({ ...args, businessId: BIZ, reason: 'portal down' });
    },
  });
  return { sent, notes, routed };
}
const msg = (id, body) => ({ from: TO, profileName: 'דיוה', message: { id, type: 'text', text: { body } } });

test('[חדש 27] one "תקלה" line, a second message joins the wait, the retry that works ends it', async () => {
  const w = glitch(['ok']);
  assert.equal(await gl.holdGlitch({ ...msg('m1', 'שלום'), businessId: BIZ, reason: 'portal down' }, T0), 'told');
  assert.equal(await gl.holdGlitch({ ...msg('m2', 'יש מישהו?'), businessId: BIZ, reason: 'portal down' }, T0 + 10e3), 'held');
  assert.deepEqual(w.sent.map((s) => s.text), [texts.X2_GLITCH]);
  assert.equal(await gl.retryGlitches(T0 + 30e3), 0); // not before a minute
  assert.equal(await gl.retryGlitches(T0 + MIN), 1);
  assert.deepEqual(w.routed, ['m2']);
  assert.equal(gl._pendingForTest().size, 0);
  assert.equal(w.notes.length, 0);
});

test('[חדש 27] still failing after 1, 5 and 15 minutes: Diva a line with the client\'s words, nothing more to the client', async () => {
  const w = glitch(['fail', 'fail', 'fail']);
  await gl.holdGlitch({ ...msg('m1', 'מתי האתר מוכן?'), businessId: BIZ, reason: 'portal down' }, T0);
  await gl.retryGlitches(T0 + MIN);
  await gl.retryGlitches(T0 + 5 * MIN);
  assert.equal(w.notes.length, 0);
  await gl.retryGlitches(T0 + 15 * MIN);
  assert.equal(w.routed.length, 3);
  assert.equal(w.sent.length, 1);
  assert.match(w.notes[0], /"מתי האתר מוכן\?"/);
  assert.equal(gl._pendingForTest().size, 0);
});

// ── booster-client: the question to Booster ([חדש 40]) ──
test('questionX2Lead never throws: not configured, Booster says no, the network fails', async () => {
  const keep = { secret: process.env.BOOSTER_BOT_LOOKUP_SECRET, fetch: globalThis.fetch };
  try {
    delete process.env.BOOSTER_BOT_LOOKUP_SECRET;
    assert.deepEqual(await booster.questionX2Lead({ phone: PHONE, text: 'שאלה' }), { ok: false, error: 'not_configured' });
    process.env.BOOSTER_BOT_LOOKUP_SECRET = 'stub-secret';
    let body = null;
    globalThis.fetch = async (url, init) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ ok: true, question_id: 'q1' }), { status: 200 }); };
    assert.deepEqual(await booster.questionX2Lead({ phone: PHONE, text: 'שאלה', messageId: 'wamid.9' }), { ok: true, questionId: 'q1' });
    assert.deepEqual(body, { phone_norm: PHONE, text: 'שאלה', message_id: 'wamid.9' });
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'off' }), { status: 409 });
    assert.deepEqual(await booster.questionX2Lead({ phone: PHONE, text: 'שאלה' }), { ok: false, error: 'off' });
    globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
    assert.deepEqual(await booster.questionX2Lead({ phone: PHONE, text: 'שאלה' }), { ok: false, error: 'network' });
  } finally {
    globalThis.fetch = keep.fetch;
    if (keep.secret === undefined) delete process.env.BOOSTER_BOT_LOOKUP_SECRET; else process.env.BOOSTER_BOT_LOOKUP_SECRET = keep.secret;
  }
});

test('[חדש 39] the opening without "יאללה, מתחילים": 23 hours later once, "עצרנו לפני השאלון" with the opening\'s buttons', async () => {
  const row = { business_id: BIZ, phone: PHONE, name: 'דיוה', welcome_sent_at: iso(T0 - 23 * HOUR - MIN) };
  const w = followups({ starts: [row], lead: null, lastInbound: iso(T0 - 23 * HOUR - MIN) });
  assert.equal((await w.run()).started, 1);
  assert.equal(w.sent[0].text, `${texts.REMIND_OPENING}\nעצרנו לפני השאלון, שלוקח כ-5 דקות. מתחילים?`);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.title), ['יאללה, מתחילים', 'יש לי שאלה']);
  assert.equal((await w.run()).started, 0);
  // not before 23 hours; not a lead Booster has further on; not after "הסר", a question to Diva, a payment link
  for (const [r, lead] of [
    [{ welcome_sent_at: iso(T0 - 22 * HOUR) }, null],
    [{ welcome_sent_at: iso(T0 - DAY) }, { status: 'x2_paid' }],
    [{ welcome_sent_at: iso(T0 - DAY), opted_out_at: iso(T0 - HOUR) }, null],
    [{ welcome_sent_at: iso(T0 - DAY), optout_ask_at: iso(T0 - HOUR) }, null], // "הסר" asked, not answered (24.12)
    [{ welcome_sent_at: iso(T0 - DAY), diva_question_at: iso(T0 - HOUR) }, null],
    [{ welcome_sent_at: iso(T0 - DAY), confirm_wait_at: iso(T0 - HOUR) }, null],
  ]) {
    const x = followups({ starts: [{ business_id: BIZ, phone: PHONE, ...r }], lead });
    assert.equal((await x.run()).started, 0);
    assert.equal(x.sent.length + x.notes.length, 0);
  }
});

test('[חדש 39] "הסקיצות מוכנות" two days without a choice: once, both links and the three buttons; outside the window to Diva', async () => {
  const row = () => ({ business_id: BIZ, phone: PHONE, name: 'דיוה', sketches_ready_at: iso(T0 - 2 * DAY - MIN), sketches_url: 'https://s-1.divdev.co/' });
  const w = followups({ sketches: [row()], lastInbound: iso(T0 - HOUR) });
  assert.equal((await w.run()).sketches, 1);
  assert.equal(w.sent[0].text, `${texts.REMIND_OPENING}\nשתי הסקיצות של סטודיו בדיקה מחכות לבחירה שלכם:\nסקיצה 1: https://s-1.divdev.co/variation-1\nסקיצה 2: https://s-1.divdev.co/variation-2\nמה בוחרים?`);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.id), ['x2s:1', 'x2s:2', 'x2s:extra']);
  assert.equal((await w.run()).sketches, 0);
  const out = followups({ sketches: [row()], lastInbound: iso(T0 - 2 * DAY) });
  await out.run();
  assert.deepEqual([out.sent.length, out.notes.length], [0, 1]);
  assert.match(out.notes[0], /מחכות לבחירה שלכם/);
  for (const x of [followups({ sketches: [row()], picked: true }), followups({ sketches: [{ ...row(), cancelled_at: iso(T0 - HOUR) }] })]) {
    await x.run(); // a choice since, or the client cancelled ("ההחזר בוצע"): nothing
    assert.equal(x.sent.length + x.notes.length, 0);
  }
});

test('[חדש 39] outside the window: the approved template (Diva\'s wordings of 24.12), until then Diva', async () => {
  const start = followups({ starts: [{ business_id: BIZ, phone: PHONE, welcome_sent_at: iso(T0 - DAY) }], lead: null, lastInbound: iso(T0 - 2 * DAY), approved: 'x2_start_reminder' });
  assert.equal((await start.run()).started, 1);
  assert.equal(start.notes.length, 0);
  assert.equal(start.sent[0].via, 'template');
  assert.equal(start.sent[0].templateName, 'x2_start_reminder');
  assert.deepEqual(start.sent[0].bodyParams, []);
  assert.deepEqual(start.sent[0].buttonParams.map((b) => b.value), ['x2:start', 'x2:question']);
  const row = { business_id: BIZ, phone: PHONE, name: 'דיוה', sketches_ready_at: iso(T0 - 2 * DAY - MIN), sketches_url: 'https://s-1.divdev.co/' };
  const sk = followups({ sketches: [row], lastInbound: iso(T0 - 3 * DAY), approved: 'x2_sketches_reminder' });
  assert.equal((await sk.run()).sketches, 1);
  assert.equal(sk.sent[0].templateName, 'x2_sketches_reminder');
  assert.deepEqual(sk.sent[0].bodyParams, ['סטודיו בדיקה', 'https://s-1.divdev.co/variation-1', 'https://s-1.divdev.co/variation-2']);
  assert.deepEqual(sk.sent[0].buttonParams.map((b) => b.value), ['x2s:1', 'x2s:2', 'x2s:extra']);
  // Another template approved, not this one: Diva, as before.
  const held = followups({ starts: [{ business_id: BIZ, phone: PHONE, welcome_sent_at: iso(T0 - DAY) }], lead: null, lastInbound: iso(T0 - 2 * DAY), approved: 'x2_confirm_reminder' });
  await held.run();
  assert.deepEqual([held.sent.length, held.notes.length], [0, 1]);
});

test('a paying client\'s "הסר" removes nothing: the sketches reminder goes on; a lead\'s question or a cancel stops the others', async () => {
  const sketches = [{ business_id: BIZ, phone: PHONE, name: 'דיוה', sketches_ready_at: iso(T0 - 2 * DAY - MIN), sketches_url: 'https://s-1.divdev.co/' }];
  assert.equal((await followups({ sketches }).run()).sketches, 1);
  for (const r of [{ optout_ask_at: iso(T0 - HOUR) }, { cancelled_at: iso(T0 - HOUR) }]) {
    const x = followups({ confirm: [{ business_id: BIZ, phone: PHONE, confirm_wait_at: iso(T0 - DAY - MIN), ...r }] });
    assert.equal((await x.run()).reminded, 0);
    assert.equal(x.sent.length + x.notes.length, 0);
  }
});
