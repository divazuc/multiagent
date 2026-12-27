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
function waiting({ wait = true, standdown = false, start = () => ({ ok: true, data: { count: 1 } }), transcript = 'רוצה גם עמוד אודות', pendingCol = true, pending = null, menus = undefined, lastQ = null } = {}) {
  const session = { business_id: BIZ, phone: PHONE, name: 'דיוה', confirm_wait_at: wait ? new Date(T0 - HOUR).toISOString() : null };
  if (pendingCol) session.confirm_pending = pending;
  const calls = [];
  const sent = [];
  const notes = [];
  const sleeps = [];
  cf._setDepsForTest({
    now: () => T0,
    sleep: async (ms) => { sleeps.push(ms); },
    env: { LIZI_X2_BUSINESS_ID: BIZ, ...(menus ? { LIZI_X2_MENUS: 'on' } : {}) },
    menus,
    lastQuestion: { lastQuestionOf: () => lastQ },
    db: {
      async listPending() { return session.confirm_pending ? [session] : []; },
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
  return { session, calls, sent, notes, sleeps, say };
}
const txt = (body) => ({ type: 'text', text: { body } });
const tap = (id, title) => ({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });

test('not waiting: not handled, nothing sent', async () => {
  const w = waiting({ wait: false });
  assert.equal(await w.say(txt('שלום')), false);
  assert.equal(w.calls.length + w.sent.length, 0);
});

test('the confirm button: Booster confirm, the wait ends, [חדש 33] "48 שעות, בימי עסקים" with "שליחת חומרים"', async () => {
  const w = waiting({ start: () => ({ ok: true, data: { confirmed_at: '2026-12-16T08:00:00Z', sketch_due_at: '2026-12-17T08:00:00Z', queued: true } }) });
  assert.equal(await w.say(tap('x2p:go', 'מאושר, נצא לדרך')), true);
  assert.deepEqual(w.calls, [{ phone: PHONE, action: 'confirm', messageId: 'wamid.in1' }]);
  assert.equal(w.session.confirm_wait_at, null);
  assert.equal(w.session.confirmed_at, '2026-12-16T08:00:00Z');
  assert.equal(w.sent[0].text, 'מעולה, מתחילים את הסקיצות! שתי הסקיצות יגיעו לכאן עד 48 שעות, בימי עסקים.');
  assert.deepEqual(w.sent[0].buttons?.map((b) => b.title), ['שליחת חומרים']);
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

test('a voice note without a transcript: the normal flow; a photo: the short thanks with the two buttons, Diva a line (tester 4b #11)', async () => {
  const w = waiting({ transcript: null });
  assert.equal(await w.say({ type: 'audio', audio: { id: 'media-1' } }), false);
  assert.equal(w.calls.length + w.sent.length, 0);
  assert.equal(await w.say({ type: 'image', image: { id: 'media-2' } }), true);
  assert.equal(w.calls.length, 0);
  assert.equal(w.sent.at(-1).text, 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.');
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => b.id), ['x2p:go', 'x2p:more']);
});

test('Booster 409 not_waiting / wrong_status / already_started on an addition: the wait ends, the normal flow', async () => {
  for (const error of ['not_waiting', 'wrong_status', 'already_started']) {
    const w = waiting({ start: () => ({ ok: false, error }) });
    assert.equal(await w.say(txt('שאלה על הדומיין')), false, error);
    assert.equal(w.session.confirm_wait_at, null);
    assert.equal(w.sent.length, 0);
  }
});

// ── Saved in Booster, or kept until it is (Diva 22.12) ──────────────────────
const FAILED = 'קיבלתי, תודה! אני רק מוודאת שזה נרשם אצלנו, ואעדכן אתכם כאן ממש בקרוב.';
const down = (error) => () => ({ ok: false, error });

test('22.12 17:55: Booster answers 200 without saving an addition — 3 tries, no "added", kept, Diva gets the reason', async () => {
  const w = waiting({ start: down('http_200_not_json') });
  assert.equal(await w.say(txt('הלוגו בדרך במייל')), true);
  assert.equal(w.calls.length, 3);
  assert.deepEqual(w.sleeps, [1000, 3000]);
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].text, FAILED);
  assert.ok(!w.sent.some((m) => m.text === texts.X2_CONFIRM_ADDED));
  assert.equal(w.session.confirm_pending.length, 1);
  assert.deepEqual({ ...w.session.confirm_pending[0], at: 'x' }, { action: 'add', text: 'הלוגו בדרך במייל', kind: 'text', messageId: 'wamid.in1', at: 'x' });
  assert.equal(w.notes.length, 1);
  assert.match(w.notes[0], /בוסטר ענה בלי אישור שמירה \(http_200_not_json\)/);
  assert.match(w.notes[0], /הלוגו בדרך במייל/);
  assert.match(w.notes[0], /מנסה שוב כל 2 דקות/);
  assert.match(w.notes[0], /ללקוח נאמר שליזי מוודאת שזה נרשם/);
});

test('Diva 22.12 19:13: the not-saved reply is her new wording, word for word — not the old "העברתי לדיוה"', () => {
  assert.equal(texts.X2_CONFIRM_PENDING, FAILED);
  assert.ok(!FAILED.includes('העברתי לדיוה'));
});

test('the confirm fails: no "not sure", no "started", still waiting, kept, Diva gets the reason', async () => {
  const w = waiting({ start: down('network') });
  assert.equal(await w.say(tap('x2p:go', 'מאושר, נצא לדרך')), true);
  assert.equal(w.calls.length, 3);
  assert.deepEqual(w.sent.map((m) => m.text), [FAILED]);
  assert.ok(w.session.confirm_wait_at);
  assert.equal(w.session.confirm_pending[0].action, 'confirm');
  assert.match(w.notes[0], /אישור להתחיל את הסקיצות — אין חיבור לבוסטר \(network\)/);
});

test('a failure then a save on the second try: the success reply only, nothing to Diva', async () => {
  let n = 0;
  const w = waiting({ start: () => (++n === 1 ? { ok: false, error: 'timeout' } : { ok: true, data: { count: 1 } }) });
  await w.say(txt('תוסיפו גם וואטסאפ צף'));
  assert.equal(w.calls.length, 2);
  assert.deepEqual(w.sent.map((m) => m.text), [texts.X2_CONFIRM_ADDED]);
  assert.equal(w.notes.length, 0);
  assert.equal(w.session.confirm_pending, null);
});

test('the next message while something waits: the waiting one first, in order; then one success reply and a line to Diva', async () => {
  const pending = [{ action: 'add', text: 'הלוגו בדרך', kind: 'text', messageId: 'wamid.old', at: new Date(T0 - 60000).toISOString() }];
  const w = waiting({ pending });
  await w.say(tap('x2p:go', 'מאושר, נצא לדרך'));
  assert.deepEqual(w.calls.map((c) => [c.action, c.messageId]), [['add', 'wamid.old'], ['confirm', 'wamid.in1']]);
  assert.deepEqual(w.sent.map((m) => m.text), [texts.X2_CONFIRM_STARTED]);
  assert.equal(w.session.confirm_pending, null);
  assert.equal(w.session.confirm_wait_at, null);
  assert.match(w.notes[0], /נשמר עכשיו.*אין צורך לרשום ידנית/);
});

test('still down on the next message: added to the queue, no second line to Diva', async () => {
  const pending = [{ action: 'add', text: 'הלוגו בדרך', kind: 'text', messageId: 'wamid.old', at: new Date(T0 - 60000).toISOString() }];
  const w = waiting({ pending, start: down('http_502') });
  await w.say(txt('ועוד דבר'));
  assert.equal(w.session.confirm_pending.length, 2);
  assert.equal(w.notes.length, 0);
  assert.deepEqual(w.sent.map((m) => m.text), [FAILED]);
});

test('no column for the queue yet: the words to Diva, no retry promised, no "added"', async () => {
  const w = waiting({ pendingCol: false, start: down('timeout') });
  await w.say(txt('הלוגו בדרך במייל'));
  assert.deepEqual(w.sent.map((m) => m.text), [FAILED]);
  assert.match(w.notes[0], /אין ניסיון חוזר.*הלוגו בדרך במייל/);
  assert.ok(!('confirm_pending' in w.session));
});

test('the retry: Booster saves later — the success reply then, the wait ends, a line to Diva', async () => {
  const pending = [{ action: 'confirm', messageId: 'wamid.old', at: new Date(T0 - 10 * 60000).toISOString() }];
  const w = waiting({ pending, start: () => ({ ok: true, data: { confirmed_at: '2026-12-16T08:00:00Z' } }) });
  assert.equal(await cf.retryPendingConfirms(T0), 1);
  assert.equal(w.calls.length, 1, 'one try per pass');
  assert.deepEqual(w.sent.map((m) => m.text), [texts.X2_CONFIRM_STARTED]);
  assert.equal(w.session.confirm_pending, null);
  assert.equal(w.session.confirm_wait_at, null);
  assert.equal(w.session.confirmed_at, '2026-12-16T08:00:00Z');
  assert.match(w.notes[0], /נשמר עכשיו בבוסטר/);
});

test('the retry: still down — nothing to anyone, kept', async () => {
  const pending = [{ action: 'add', text: 'x', kind: 'text', messageId: 'm', at: new Date(T0 - 10 * 60000).toISOString() }];
  const w = waiting({ pending, start: down('http_200_not_json') });
  assert.equal(await cf.retryPendingConfirms(T0), 0);
  assert.equal(w.sent.length + w.notes.length, 0);
  assert.equal(w.session.confirm_pending.length, 1);
});

test('the retry: after 6 hours it stops, and the words go to Diva', async () => {
  const pending = [{ action: 'add', text: 'שעות פעילות א-ה', kind: 'text', messageId: 'm', at: new Date(T0 - 7 * HOUR).toISOString() }];
  const w = waiting({ pending, start: down('timeout') });
  await cf.retryPendingConfirms(T0);
  assert.equal(w.calls.length, 0);
  assert.equal(w.session.confirm_pending, null);
  assert.ok(w.session.confirm_wait_at, 'the wait stays');
  assert.match(w.notes[0], /6 שעות.*שעות פעילות א-ה/);
  assert.equal(w.sent.length, 0);
});

test('the retry: Booster no longer waits — the wait ends and Diva hears what was not saved', async () => {
  const pending = [{ action: 'add', text: 'שעות פעילות', kind: 'text', messageId: 'm', at: new Date(T0 - 10 * 60000).toISOString() }];
  const w = waiting({ pending, start: down('not_waiting') });
  await cf.retryPendingConfirms(T0);
  assert.equal(w.session.confirm_wait_at, null);
  assert.equal(w.session.confirm_pending, null);
  assert.match(w.notes[0], /not_waiting.*שעות פעילות/);
});

test('the retry: Diva is in the chat — no try and no reply, kept', async () => {
  const pending = [{ action: 'confirm', messageId: 'm', at: new Date(T0 - 10 * 60000).toISOString() }];
  const w = waiting({ pending, standdown: true });
  assert.equal(await cf.retryPendingConfirms(T0), 0);
  assert.equal(w.calls.length + w.sent.length + w.notes.length, 0);
  assert.equal(w.session.confirm_pending.length, 1);
});

test('a message and the retry pass at the same moment: one works the queue, the other finds it empty', async () => {
  const pending = [{ action: 'add', text: 'הלוגו', kind: 'text', messageId: 'wamid.old', at: new Date(T0 - 60000).toISOString() }];
  const w = waiting({ pending });
  await Promise.all([w.say(txt('ועוד משהו')), cf.retryPendingConfirms(T0)]);
  assert.deepEqual(w.calls.map((c) => c.messageId), ['wamid.old', 'wamid.in1']);
  assert.equal(w.session.confirm_pending, null);
});

test('reasonText: plain words for Diva', () => {
  assert.equal(cf.reasonText('http_200_not_json'), 'בוסטר ענה בלי אישור שמירה');
  assert.equal(cf.reasonText('http_503'), 'תקלה בבוסטר');
  assert.equal(cf.reasonText('timeout'), 'בוסטר לא ענה בזמן');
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

// ── The extra sketch's direction (spec 2026-12-23): Booster's /x2/sketch 'direction', the same queue ───────────
function direction({ sketch = () => ({ ok: true, data: { task_id: 't-3' } }), pendingCol = true, session: hasSession = true } = {}) {
  const w = waiting({ wait: false, pendingCol });
  const dirCalls = [];
  cf._setDepsForTest({
    now: () => T0,
    sleep: async () => {},
    env: { LIZI_X2_BUSINESS_ID: BIZ },
    db: {
      async listPending() { return w.session.confirm_pending ? [w.session] : []; },
      async getSession() { return hasSession ? w.session : null; },
      async update(b, p, patch) { Object.assign(w.session, patch); return 1; },
    },
    io: {
      async sendText(a) { w.sent.push({ via: 'text', ...a }); return {}; },
      async notify(text) { w.notes.push(text); },
      async standdown() { return false; },
      async start() { throw new Error('no /x2/start for a direction'); },
      async sketch(a) { dirCalls.push(a); return sketch(a); },
    },
  });
  const save = () => cf.saveDirection({ businessId: BIZ, phone: PHONE, text: 'יותר צבעוני, כמו האתר של X', messageId: 'wamid.dir1' });
  return { ...w, dirCalls, save };
}

test('direction: Booster keeps it → saved, one call with the words and the message id', async () => {
  const w = direction();
  assert.deepEqual(await w.save(), { status: 'saved', repeat: false });
  assert.deepEqual(w.dirCalls, [{ phone: PHONE, action: 'direction', text: 'יותר צבעוני, כמו האתר של X', messageId: 'wamid.dir1' }]);
  assert.equal(w.sent.length, 0, 'the reply is x2-sketch\'s');
});

test('direction: Booster down 3 times → kept on the session for the retry; the retry saves it → "רשמתי", a line to Diva', async () => {
  let up = false;
  const w = direction({ sketch: () => (up ? { ok: true, data: { task_id: 't-3' } } : { ok: false, error: 'timeout' }) });
  assert.deepEqual(await w.save(), { status: 'kept', error: 'timeout' });
  assert.equal(w.dirCalls.length, 3);
  assert.equal(w.session.confirm_pending.length, 1);
  assert.equal(w.session.confirm_pending[0].action, 'direction');
  up = true;
  assert.equal(await cf.retryPendingConfirms(T0 + 2 * 60000), 1);
  assert.deepEqual(w.sent.map((m) => m.text), [texts.SKETCH_DIRECTION_DONE]);
  assert.equal(w.session.confirm_pending, null);
  assert.match(w.notes.at(-1), /נשמר עכשיו בבוסטר \(כיוון לסקיצה הנוספת: "יותר צבעוני/);
});

test('direction: a refusal (already_given / no_extra_sketch) is final — no retry, nothing kept', async () => {
  for (const error of ['already_given', 'no_extra_sketch', 'not_found']) {
    const w = direction({ sketch: () => ({ ok: false, error }) });
    assert.deepEqual(await w.save(), { status: 'final', error });
    assert.equal(w.dirCalls.length, 1);
    assert.equal(w.session.confirm_pending ?? null, null);
  }
});

test('direction: no queue column (or no session) → not kept, so Diva gets the words', async () => {
  assert.equal((await direction({ pendingCol: false, sketch: () => ({ ok: false, error: 'http_502' }) }).save()).status, 'not_kept');
  assert.equal((await direction({ session: false, sketch: () => ({ ok: false, error: 'network' }) }).save()).status, 'not_kept');
});

test('direction in the retry: Booster now refuses it → dropped, Diva hears it with the words; the confirm wait is untouched', async () => {
  let refuse = false;
  const w = direction({ sketch: () => (refuse ? { ok: false, error: 'already_given' } : { ok: false, error: 'http_500' }) });
  await w.save();
  w.session.confirm_wait_at = 'keep';
  refuse = true;
  assert.equal(await cf.retryPendingConfirms(T0 + 2 * 60000), 0);
  assert.equal(w.session.confirm_pending, null);
  assert.equal(w.session.confirm_wait_at, 'keep');
  assert.match(w.notes.at(-1), /בוסטר לא קיבל את הכיוון לסקיצה הנוספת \(already_given\).*יותר צבעוני/);
  assert.equal(w.sent.length, 0);
});

test('"הסר" while the summary waits: not an addition, and the [חדש 12] reminder is closed (not opted_out_at) — Diva in the chat too', async () => {
  for (const standdown of [false, true]) {
    const w = waiting({ standdown });
    assert.equal(await w.say(txt('הסר')), false);
    assert.equal(w.calls.length + w.sent.length, 0);
    assert.equal(w.session.confirm_reminded_at, new Date(T0).toISOString());
    assert.equal(w.session.opted_out_at, undefined); // x2-entry.js sets it, and then marks the lead in Booster
  }
});

// ── task 15d8f57f: a cancel while the summary waits ─────────────────────────
const CANCELS = ['אני רוצה לבטל את המנוי', 'התחרטתי, תבטלו לי ותחזירו לי את הכסף', 'אני רוצה לבטל', 'אפשר לקבל החזר כספי?', 'ביטול המנוי בבקשה', 'תבטלו לי את ההזמנה'];
const CONTENT = ['תבטלו את התמונה השנייה', 'בלי ביטול תורים באתר', 'להוסיף את מדיניות הביטולים שלנו', 'לבטל את הכפתור של הוואטסאפ בתחתית', 'להחזיר את הלוגו הישן'];

test('a wish to cancel / the money back, and "תפריט": not an addition — the normal flow answers (task 15d8f57f)', async () => {
  for (const body of [...CANCELS, 'תפריט', 'התפריט']) {
    const w = waiting();
    assert.equal(await w.say(txt(body)), false, body);
    assert.equal(w.calls.length + w.sent.length + w.notes.length, 0, body);
    assert.ok(w.session.confirm_wait_at, `${body}: the wait stays until the yes`);
  }
});

test('the site\'s own cancels stay additions (task 15d8f57f)', async () => {
  for (const body of CONTENT) {
    const w = waiting();
    assert.equal(await w.say(txt(body)), true, body);
    assert.deepEqual(w.calls, [{ phone: PHONE, action: 'add', text: body, kind: 'text', messageId: 'wamid.in1' }], body);
    assert.equal(w.sent[0].text, texts.X2_CONFIRM_ADDED, body);
  }
});

test('a voice note whose transcript asks to cancel: not an addition (task 15d8f57f)', async () => {
  const w = waiting({ transcript: 'היי, אני רוצה לבטל את המנוי ולקבל את הכסף בחזרה' });
  assert.equal(await w.say({ type: 'audio', audio: { id: 'm1' } }), false);
  assert.equal(w.calls.length + w.sent.length, 0);
  const v = waiting({ transcript: 'תבטלו את התמונה השנייה בבקשה' });
  assert.equal(await v.say({ type: 'audio', audio: { id: 'm1' } }), true);
  assert.equal(v.calls[0].action, 'add');
});

test('after the yes to the cancel: the wait, its queue and the reminder close; the confirm then starts nothing (task 15d8f57f)', async () => {
  const w = waiting({ pending: [{ action: 'add', text: 'עוד דבר', kind: 'text', messageId: 'm0', at: 'T' }] });
  assert.equal(await cf.endWaitOnCancel({ businessId: BIZ, phone: PHONE }), true);
  assert.equal(w.session.confirm_wait_at, null);
  assert.equal(w.session.confirm_pending, null);
  assert.equal(w.session.confirmed_at, null);
  assert.equal(w.session.confirm_reminded_at, new Date(T0).toISOString());
  assert.equal(await w.say(tap('x2p:go', 'מאושר, נצא לדרך')), false); // not waiting: Booster is never asked to start
  assert.equal(w.calls.length + w.sent.length, 0);
  assert.equal(await cf.endWaitOnCancel({ businessId: BIZ, phone: PHONE }), false); // twice: nothing more
});

test('no wait: the cancel closes nothing (task 15d8f57f)', async () => {
  const w = waiting({ wait: false });
  assert.equal(await cf.endWaitOnCancel({ businessId: BIZ, phone: PHONE }), false);
  assert.equal(w.session.confirm_reminded_at, undefined);
});

test('"להמשיך עם האתר": nothing closes it, and the confirm works as always (task 15d8f57f)', async () => {
  const w = waiting({ start: () => ({ ok: true, data: { confirmed_at: '2026-12-16T08:00:00Z' } }) });
  assert.equal(await w.say(txt('אני רוצה לבטל את המנוי')), false);
  assert.ok(w.session.confirm_wait_at);
  assert.equal(await w.say(tap('x2p:go', 'מאושר, נצא לדרך')), true);
  assert.equal(w.calls[0].action, 'confirm');
  assert.equal(w.session.confirmed_at, '2026-12-16T08:00:00Z');
});

test('Booster says already started: confirmed_at is set, so a later tap gets "already started" (task 15d8f57f)', async () => {
  const w = waiting({ start: () => ({ ok: false, error: 'already_started' }) });
  assert.equal(await w.say(tap('x2p:go', 'מאושר, נצא לדרך')), true);
  assert.equal(w.sent[0].text, texts.X2_CONFIRM_ALREADY);
  assert.equal(w.session.confirmed_at, new Date(T0).toISOString());
});

// x2-taps.js: "מאושר, נצא לדרך" after the wait closed.
const tp = await import('../lib/client-mode/x2-taps.js');
function lateTap(session, fail = false) {
  const sent = [];
  const notes = [];
  tp._setDepsForTest({
    io: {
      async standdown() { return false; },
      async session() { if (fail) throw new Error('down'); return session; },
      async sendText(a) { sent.push(a); return {}; },
      async saveOut() {},
      async notify(t) { notes.push(t); },
    },
  });
  return { sent, notes, run: () => tp.handleX2Tap({ businessId: BIZ, from: TO, phone: PHONE, tap: 'x2p:go', name: 'דיוה' }) };
}

test('a late "מאושר, נצא לדרך": "already started" only after a real confirm; after a cancel nothing is promised (task 15d8f57f)', async () => {
  const ok = lateTap({ confirmed_at: '2026-12-16T08:00:00Z' });
  await ok.run();
  assert.equal(ok.sent[0].text, texts.X2_CONFIRM_ALREADY);
  assert.equal(ok.notes.length, 0);
  for (const [s, fail] of [[{ confirmed_at: null, confirm_reminded_at: 'T' }, false], [null, false], [null, true]]) {
    const c = lateTap(s, fail);
    await c.run();
    assert.equal(c.sent.length, 1);
    assert.doesNotMatch(c.sent[0].text, /סקיצות/);
    assert.equal(c.sent[0].text, 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.');
    assert.match(c.notes[0], /הסקיצות לא התחילו/);
  }
  tp._setDepsForTest({});
});

test('menus on: a typed or recorded cancel gets the menu\'s "לבטל את המנוי" (its question); a state it cannot answer → the normal flow (task 15d8f57f)', async () => {
  const rows = [];
  const menus = (answer) => ({ menusOn: (env) => env.LIZI_X2_MENUS === 'on', async handlePaidMenu(a) { rows.push(a); return answer; } });
  const w = waiting({ menus: menus({ handled: true, done: 'refund_ask' }) });
  assert.equal(await w.say(txt('אני רוצה לבטל את המנוי')), true);
  assert.equal(rows[0].message.interactive.list_reply.id, 'x2m:bill:cancel');
  assert.equal(rows[0].from, TO);
  assert.equal(w.calls.length + w.sent.length, 0);
  assert.ok(w.session.confirm_wait_at, 'the wait stays until the yes');
  const v = waiting({ menus: menus({ handled: true }), transcript: 'תבטלו לי את המנוי בבקשה' });
  assert.equal(await v.say({ type: 'audio', audio: { id: 'm1' } }), true);
  assert.equal(rows.at(-1).text, 'תבטלו לי את המנוי בבקשה');
  const p = waiting({ menus: menus({ passOn: true }) });
  assert.equal(await p.say(txt('אני רוצה לבטל את המנוי')), false);
  const c = waiting({ menus: menus({ handled: true }) });
  assert.equal(await c.say(txt('תבטלו את התמונה השנייה')), true);
  assert.equal(c.calls[0].action, 'add'); // the site's content: still an addition, never the menu
  assert.equal(rows.length, 3);
});

test('the refund / cancel question is open: its typed or recorded answer is the normal flow\'s — never an addition or the question again (task 15d8f57f)', async () => {
  const rows = [];
  const menus = { menusOn: () => true, async handlePaidMenu(a) { rows.push(a); return { handled: true }; } };
  const lastQ = { ids: new Set(['x2x:yes', 'x2x:no']) };
  for (const body of ['כן', 'כן, לבטל', 'כן, לבטל ולקבל החזר', 'להמשיך עם האתר', 'רגע, עוד לא']) {
    const w = waiting({ menus, lastQ });
    assert.equal(await w.say(txt(body)), false, body);
    assert.equal(w.calls.length + w.sent.length, 0, body);
  }
  const v = waiting({ menus, lastQ, transcript: 'כן, תבטלו' });
  assert.equal(await v.say({ type: 'audio', audio: { id: 'm1' } }), false);
  assert.equal(v.calls.length, 0);
  assert.equal(rows.length, 0);
  // Another question open (the menu's): an addition as always.
  const o = waiting({ menus, lastQ: { ids: new Set(['x2m:menu']) } });
  assert.equal(await o.say(txt('רוצה גם עמוד צור קשר')), true);
  assert.equal(o.calls[0].action, 'add');
});

test('Diva is in the chat: a typed cancel sends nothing from here (task 15d8f57f)', async () => {
  const rows = [];
  const w = waiting({ standdown: true, menus: { menusOn: () => true, async handlePaidMenu(a) { rows.push(a); return { handled: true }; } } });
  assert.equal(await w.say(txt('אני רוצה לבטל את המנוי')), false);
  assert.equal(rows.length + w.sent.length + w.calls.length, 0);
});
