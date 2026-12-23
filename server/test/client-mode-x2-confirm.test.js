// After payment, before the sketches (16.12): the x2_paid message with the
// summary and the confirm button (x2-outbox.js), and the client's additions and
// confirm while Booster holds the sketch task (x2-confirm.js). Fake DB, fake
// WhatsApp, fake Booster — nothing is sent.

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const ob = await import('../lib/client-mode/x2-outbox.js');
const cf = await import('../lib/client-mode/x2-confirm.js');
const texts = await import('../lib/client-mode/x2-texts.js');

const BIZ = '86efa161-divaz';
const PHONE = '0528250088'; // Diva's own number — the only phone tests may use
const TO = '972528250088';
const T0 = Date.parse('2026-12-16T10:00:00+02:00');
const HOUR = 3600 * 1000;
const PAID = { business: 'סטודיו בדיקה', due: 'יום חמישי 17.12, 10:00', confirm: true, summary: 'דף נחיתה · שיעורי פילאטיס · צבעים: ירוק ושמנת' };

// ── x2-outbox.js: the x2_paid message ───────────────────────────────────────
function outbox({ lastInbound = new Date(T0 - HOUR).toISOString(), approved = '' } = {}) {
  const rows = new Map();
  const sent = [];
  const notes = [];
  const waits = [];
  ob._setDepsForTest({
    now: () => T0,
    env: { LIZI_X2_REMINDERS: 'on', LIZI_X2_BUSINESS_ID: BIZ, LIZI_X2_TEMPLATES: approved },
    markConfirmWait: async (a) => { waits.push(a); },
    db: {
      async getEvent(id) { return rows.get(id) ?? null; },
      async countToday() { return 0; },
      async claim(row) { rows.set(row.event_id, { ...row }); return true; },
      async mark(id, patch) { rows.set(id, { ...rows.get(id), ...patch }); },
      async lastInbound() { return lastInbound; },
      async optedOut() { return false; },
      async extended() { return false; },
    },
    io: {
      async sendText(a) { sent.push({ via: 'text', ...a }); return { messages: [{ id: 'wamid.1' }] }; },
      async sendButtons(a) { sent.push({ via: 'buttons', ...a }); return { messages: [{ id: 'wamid.1' }] }; },
      async sendTemplate(a) { sent.push({ via: 'template', ...a }); return { messages: [{ id: 'wamid.1' }] }; },
      async notify(text) { notes.push(text); return true; },
      async standdown() { return false; },
    },
  });
  let ev = 0;
  const push = (params) => ob.deliverX2Message({ eventId: `ev-${++ev}`, payload: { key: 'x2_paid', params }, lead: { phone: PHONE, name: 'דיוה', status: 'x2_paid' } });
  return { sent, notes, waits, push };
}

test('x2_paid with confirm, inside the window: the summary, the question and the two buttons; the lead waits', async () => {
  const w = outbox();
  const r = await w.push(PAID);
  assert.equal(r.body.status, 'sent');
  assert.equal(w.sent[0].via, 'buttons');
  assert.equal(w.sent[0].to, TO);
  const t = w.sent[0].text;
  assert.match(t, /^שלום דיוה, כאן ליזי\.\nהתשלום התקבל, תודה!\nזה מה שיש לי על סטודיו בדיקה:\nדף נחיתה · שיעורי פילאטיס · צבעים: ירוק ושמנת\n/);
  assert.match(t, /רוצים להוסיף משהו לפני שמתחילים את הסקיצות\? אפשר לכתוב או להקליט הודעה קולית\./);
  assert.match(t, /\nכשתאשרו, שתי הסקיצות יהיו מוכנות תוך 48 שעות מרגע אישורכם, ותקבלו כאן הודעת עדכון\.$/);
  assert.doesNotMatch(t, /יום|17\.12/);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.title), ['מאושר, נצא לדרך', 'רוצים להוסיף משהו']);
  w.sent[0].buttons.forEach((b) => assert.ok(b.title.length <= 20));
  assert.deepEqual(w.waits, [{ businessId: BIZ, phone: PHONE, at: new Date(T0).toISOString() }]);
});

test('x2_paid without confirm (older leads): today\'s text and buttons, no wait', async () => {
  const w = outbox();
  await w.push({ business: 'סטודיו בדיקה', due: 'יום רביעי 17.12' });
  assert.match(w.sent[0].text, /שתי הסקיצות של סטודיו בדיקה יגיעו לכאן עד יום רביעי 17\.12\.\nרוצים להוסיף משהו בינתיים\?$/);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.title), ['שליחת חומרים', 'לא, מחכים לסקיצות']);
  assert.equal(w.waits.length, 0);
});

test('confirm without a summary: missing_params, nothing sent', async () => {
  const w = outbox();
  const r = await w.push({ ...PAID, summary: '  ' });
  assert.equal(r.body.reason, 'missing_params');
  assert.deepEqual(r.body.missing, ['summary']);
  assert.equal(w.sent.length, 0);
});

test('outside the window, template approved: x2_paid_confirm with the summary as one line', async () => {
  const w = outbox({ lastInbound: null, approved: 'x2_paid_confirm' });
  await w.push({ ...PAID, summary: 'דף נחיתה\nצבעים: ירוק' });
  assert.equal(w.sent[0].templateName, 'x2_paid_confirm');
  assert.deepEqual(w.sent[0].bodyParams, ['דיוה', 'סטודיו בדיקה', 'דף נחיתה · צבעים: ירוק']);
  assert.deepEqual(w.sent[0].buttonParams.map((b) => b.value), ['x2p:go', 'x2p:more']);
  assert.equal(w.waits.length, 1);
});

test('outside the window, template not approved: held for Diva, and the lead still waits', async () => {
  const w = outbox({ lastInbound: null });
  const r = await w.push(PAID);
  assert.equal(r.body.status, 'held');
  assert.equal(w.sent.length, 0);
  assert.match(w.notes[0], /זה מה שיש לי על סטודיו בדיקה/);
  assert.equal(w.waits.length, 1);
});

test('the summary is cut to 500 characters', async () => {
  const w = outbox({ lastInbound: null, approved: 'all' });
  await w.push({ ...PAID, summary: 'א'.repeat(800) });
  assert.equal(w.sent[0].bodyParams[2].length, 500);
});

// ── x2-confirm.js: while the lead waits ─────────────────────────────────────
function waiting({ wait = true, standdown = false, start = () => ({ ok: true, data: { count: 1 } }), transcript = 'רוצה גם עמוד אודות' } = {}) {
  const session = { business_id: BIZ, phone: PHONE, name: 'דיוה', confirm_wait_at: wait ? new Date(T0 - HOUR).toISOString() : null };
  const calls = [];
  const sent = [];
  const notes = [];
  cf._setDepsForTest({
    now: () => T0,
    db: {
      async getSession() { return session; },
      async update(b, p, patch) { Object.assign(session, patch); return 1; },
      async insert() { throw new Error('no insert expected'); },
    },
    io: {
      async sendText(a) { sent.push({ via: 'text', ...a }); return {}; },
      async sendButtons(a) { sent.push({ via: 'buttons', ...a }); return {}; },
      async notify(text) { notes.push(text); },
      async standdown() { return standdown; },
      async start(a) { calls.push(a); return start(a); },
      async transcribe() { return transcript; },
    },
  });
  const say = (message) => cf.handleConfirmWait({ businessId: BIZ, from: TO, phone: PHONE, message: { id: 'wamid.in1', ...message } });
  return { session, calls, sent, notes, say };
}
const txt = (body) => ({ type: 'text', text: { body } });
const tap = (id, title) => ({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });

test('not waiting: not handled, nothing sent', async () => {
  const w = waiting({ wait: false });
  assert.equal(await w.say(txt('שלום')), false);
  assert.equal(w.calls.length + w.sent.length, 0);
});

test('the confirm button: Booster confirm, the wait ends, "48 שעות" with no day', async () => {
  const w = waiting({ start: () => ({ ok: true, data: { confirmed_at: '2026-12-16T08:00:00Z', sketch_due_at: '2026-12-17T08:00:00Z', queued: true } }) });
  assert.equal(await w.say(tap('x2p:go', 'מאושר, נצא לדרך')), true);
  assert.deepEqual(w.calls, [{ phone: PHONE, action: 'confirm', messageId: 'wamid.in1' }]);
  assert.equal(w.session.confirm_wait_at, null);
  assert.equal(w.session.confirmed_at, '2026-12-16T08:00:00Z');
  assert.equal(w.sent[0].text, 'מעולה, מתחילים את הסקיצות! שתי הסקיצות יגיעו לכאן תוך 48 שעות.');
});

test('a template quick reply (button payload) confirms too', async () => {
  const w = waiting({ start: () => ({ ok: true, data: { sketch_due_at: '2026-12-17T08:00:00Z' } }) });
  assert.equal(await w.say({ type: 'button', button: { payload: 'x2p:go', text: 'מאושר, נצא לדרך' } }), true);
  assert.equal(w.calls[0].action, 'confirm');
});

test('a second confirm (already): one start, "already started"', async () => {
  const w = waiting({ start: () => ({ ok: true, data: { already: true, sketch_due_at: '2026-12-17T08:00:00Z' } }) });
  await w.say(tap('x2p:go', 'מאושר, נצא לדרך'));
  assert.equal(w.sent[0].text, texts.X2_CONFIRM_ALREADY);
});

test('a clear "כן, אפשר להתחיל" confirms; a bare "כן" is an addition', async () => {
  for (const words of ['כן, אפשר להתחיל', 'מאשרים!', 'יאללה מתחילים', 'מאושר', 'נצא לדרך', 'אפשר לצאת לדרך', 'מאושר, נצא לדרך']) {
    const w = waiting({ start: () => ({ ok: true, data: {} }) });
    await w.say(txt(words));
    assert.equal(w.calls[0].action, 'confirm', words);
  }
  const w = waiting();
  await w.say(txt('כן'));
  assert.equal(w.calls[0].action, 'add');
});

test('"רוצים להוסיף משהו": the prompt with the voice line, nothing to Booster', async () => {
  const w = waiting();
  assert.equal(await w.say(tap('x2p:more', 'רוצים להוסיף משהו')), true);
  assert.equal(w.calls.length, 0);
  assert.equal(w.sent[0].text, 'בשמחה, מה להוסיף? אפשר גם לכתוב או להקליט הודעה קולית.');
});

test('free text: added in Booster, then "added" and the two buttons again', async () => {
  const w = waiting();
  assert.equal(await w.say(txt('תוסיפו גם את שעות הפעילות: א-ה 9-18')), true);
  assert.deepEqual(w.calls, [{ phone: PHONE, action: 'add', text: 'תוסיפו גם את שעות הפעילות: א-ה 9-18', kind: 'text', messageId: 'wamid.in1' }]);
  assert.equal(w.sent[0].via, 'buttons');
  assert.equal(w.sent[0].text, texts.X2_CONFIRM_ADDED);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.id), ['x2p:go', 'x2p:more']);
  assert.ok(w.session.confirm_wait_at, 'still waiting');
});

test('a repeated message (Meta retry): Booster says repeat, no second reply', async () => {
  const w = waiting({ start: () => ({ ok: true, data: { repeat: true } }) });
  assert.equal(await w.say(txt('עוד משהו')), true);
  assert.equal(w.sent.length, 0);
});

test('a voice note: transcribed and added as voice', async () => {
  const w = waiting();
  assert.equal(await w.say({ type: 'audio', audio: { id: 'media-1' } }), true);
  assert.deepEqual(w.calls[0], { phone: PHONE, action: 'add', text: 'רוצה גם עמוד אודות', kind: 'voice', messageId: 'wamid.in1' });
});

test('a voice note without a transcript, a photo: the normal flow', async () => {
  const w = waiting({ transcript: null });
  assert.equal(await w.say({ type: 'audio', audio: { id: 'media-1' } }), false);
  assert.equal(await w.say({ type: 'image', image: { id: 'media-2' } }), false);
  assert.equal(w.calls.length + w.sent.length, 0);
});

test('Booster 409 not_waiting / wrong_status / already_started on an addition: the wait ends, the normal flow', async () => {
  for (const error of ['not_waiting', 'wrong_status', 'already_started']) {
    const w = waiting({ start: () => ({ ok: false, error }) });
    assert.equal(await w.say(txt('שאלה על הדומיין')), false, error);
    assert.equal(w.session.confirm_wait_at, null);
    assert.equal(w.sent.length, 0);
  }
});

test('Booster down on an addition: the words go to Diva, the client gets "added"', async () => {
  const w = waiting({ start: () => ({ ok: false, error: 'timeout' }) });
  assert.equal(await w.say(txt('הלוגו בדרך במייל')), true);
  assert.match(w.notes[0], /הלוגו בדרך במייל/);
  assert.equal(w.sent[0].text, texts.X2_CONFIRM_ADDED);
});

test('Booster down on the confirm: "not sure" to the client, a line to Diva, still waiting', async () => {
  const w = waiting({ start: () => ({ ok: false, error: 'network' }) });
  assert.equal(await w.say(tap('x2p:go', 'מאושר, נצא לדרך')), true);
  assert.equal(w.sent[0].text, texts.X2_UNSURE);
  assert.match(w.notes[0], /אישר\/ה בוואטסאפ להתחיל את הסקיצות/);
  assert.ok(w.session.confirm_wait_at);
});

test('Diva is in the chat: not handled here', async () => {
  const w = waiting({ standdown: true });
  assert.equal(await w.say(txt('מאשרים')), false);
  assert.equal(w.calls.length, 0);
});

test('markConfirmWait: updates the session, or adds one past the welcome', async () => {
  const ops = [];
  let rows = 0;
  cf._setDepsForTest({ db: { async update(b, p, patch) { ops.push(['update', patch]); return rows; }, async insert(row) { ops.push(['insert', row]); } } });
  await cf.markConfirmWait({ businessId: BIZ, phone: PHONE, at: 'T' });
  rows = 1;
  await cf.markConfirmWait({ businessId: BIZ, phone: PHONE, at: 'T' });
  assert.deepEqual(ops.map((o) => o[0]), ['update', 'insert', 'update']);
  assert.deepEqual(ops[1][1], { business_id: BIZ, phone: PHONE, created_at: 'T', welcome_sent_at: 'T', confirm_wait_at: 'T' });
  assert.deepEqual(ops[0][1], { confirm_wait_at: 'T', confirmed_at: null });
});

test('with confirm, no due is needed (no day in the message)', async () => {
  const w = outbox();
  const { due, ...noDue } = PAID;
  const r = await w.push(noDue);
  assert.equal(r.body.status, 'sent');
});

test('"השלמתי את התשלום" while waiting: not an addition — "התשלום התקבל" and the confirm question again', async () => {
  const w = waiting();
  assert.equal(await w.say(txt('השלמתי את התשלום')), true);
  assert.equal(w.calls.length, 0);
  assert.equal(w.sent[0].text, texts.X2_PAID_CONFIRM_AGAIN);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.id), ['x2p:go', 'x2p:more']);
  assert.ok(w.session.confirm_wait_at);
});
