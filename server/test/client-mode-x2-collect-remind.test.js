// The one reminder of an update list nobody tapped (task b137a6c2, Diva 26.12.2026 23:42): 20 hours after the last
// update, 09:00–20:00 Israel time and not on Saturday, earlier when the 20 hours fall outside them (at least 2 hours
// after the update), always inside the client's 24-hour window with 30 minutes to spare; once per list, marked in the
// database before the send; never while Diva is in the chat, after "נציג" / "הסר" / a cancel, or another question.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const C = await import('../lib/client-mode/x2-collect.js');
const T = await import('../lib/client-mode/x2-texts.js');
const fu = await import('../lib/client-mode/x2-followups.js');

const HOUR = 3600 * 1000;
const MIN = 60 * 1000;
const BIZ = 'biz-remind';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const REMIND = 'העדכונים שכתבתם שמורים אצלי. להתחיל לעבוד עליהם?';

// Israel wall time → ms (winter +02:00, summer +03:00, as the offset given).
const il = (s, off = '+02:00') => Date.parse(`${s}${off}`);
const hm = (ms) => new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Jerusalem', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
// The window of an update at that wall time, the client's last message a few seconds before.
const win = (s, off) => { const t = il(s, off); return C.remindWindow(t, t - 5000); };
const show = (w) => (w ? [hm(w.from), hm(w.to)] : null);

// 2027-01-06 is a Wednesday.
test('window: update at 10:00 → the 20 hours fall at 06:00 → earlier, the last half hour of the same day (19:30–20:00)', () => {
  assert.deepEqual(show(win('2027-01-06T10:00:00')), ['Wed 06/01, 19:30', 'Wed 06/01, 20:00']);
});
test('window: update at 14:00 → 10:00 the next day, until the 24 hours less 30 minutes (13:30)', () => {
  assert.deepEqual(show(win('2027-01-06T14:00:00')), ['Thu 07/01, 10:00', 'Thu 07/01, 13:29']);
  const w = win('2027-01-06T14:00:00');
  assert.equal(w.to, il('2027-01-06T14:00:00') - 5000 + 24 * HOUR - 30 * MIN);
});
test('window: update at 19:00 → 15:00 the next day until 18:30', () => {
  const w = win('2027-01-06T19:00:00');
  assert.equal(w.from, il('2027-01-07T15:00:00'));
  assert.equal(w.to, il('2027-01-07T18:30:00') - 5000);
});
test('window: update at 23:00 → 19:00 the next day until 20:00 (never at night)', () => {
  const w = win('2027-01-06T23:00:00');
  assert.equal(w.from, il('2027-01-07T19:00:00'));
  assert.equal(w.to, il('2027-01-07T20:00:00'));
});
test('window: update at 02:00 → the 20 hours fall at 22:00 → earlier, 19:30–20:00 the same day', () => {
  const w = win('2027-01-06T02:00:00');
  assert.equal(w.from, il('2027-01-06T19:30:00'));
  assert.equal(w.to, il('2027-01-06T20:00:00'));
});
test('window: every moment it allows is 09:00–20:00, not Saturday, ≥ 2 hours after the update, inside the 24 hours less 30 minutes', () => {
  for (let t = il('2027-01-01T00:00:00'); t < il('2027-01-15T00:00:00'); t += 17 * MIN) {
    const w = C.remindWindow(t, t);
    if (!w) continue;
    for (const x of [w.from, w.to - 1]) {
      assert.ok(C.isRemindHour(x), `${hm(t)} → ${hm(x)}`);
      assert.ok(x >= t + 2 * HOUR && x < t + 24 * HOUR - 30 * MIN, `${hm(t)} → ${hm(x)}`);
    }
    assert.ok(w.from <= t + 20 * HOUR, `${hm(t)}: never later than the 20 hours`);
  }
});
test('window: no daytime hour that fits → null (no reminder, no template, no other wording)', () => {
  // Friday 20:30: Friday is over, Saturday is out, Sunday is past the 24 hours.
  assert.equal(win('2027-01-08T20:30:00'), null);
  // Friday 18:30: the 2 hours fall after 20:00.
  assert.equal(win('2027-01-08T18:30:00'), null);
  // An update at 15:00 whose client's last message was 22 hours before it: the 24 hours less 30 minutes end at 16:30,
  // before the 2 hours (17:00) — nothing fits. 18.5 hours before: they end at 20:00, so 19:30–20:00.
  const t = il('2027-01-06T15:00:00');
  assert.equal(C.remindWindow(t, t - 22 * HOUR), null);
  assert.deepEqual(show(C.remindWindow(t, t - 18.5 * HOUR)), ['Wed 06/01, 19:30', 'Wed 06/01, 20:00']);
  assert.equal(C.remindWindow(t, NaN), null);
});
test('window: not on Saturday — Friday 14:00 → Friday 19:30; Saturday 15:00 → Sunday 11:00', () => {
  assert.deepEqual(show(win('2027-01-08T14:00:00')), ['Fri 08/01, 19:30', 'Fri 08/01, 20:00']);
  assert.equal(win('2027-01-09T15:00:00').from, il('2027-01-10T11:00:00'));
});
test('window: across the clock change — summer time starts (26.03.2027) and ends (25.10.2026) in Israel time', () => {
  // Thursday 25.03.2027 14:00 (+02) → 20 hours = Friday 11:00 summer time (+03), until 14:30.
  const s = win('2027-03-25T14:00:00', '+02:00');
  assert.equal(s.from, il('2027-03-26T11:00:00', '+03:00'));
  assert.deepEqual(show(s), ['Fri 26/03, 11:00', 'Fri 26/03, 14:29']);
  // Saturday 24.10.2026 14:00 (+03) → 20 hours = Sunday 09:00 winter time (+02): just inside the hours.
  const f = win('2026-10-24T14:00:00', '+03:00');
  assert.equal(f.from, il('2026-10-25T09:00:00', '+02:00'));
  assert.equal(hm(f.from), 'Sun 25/10, 09:00');
  // Saturday 24.10.2026 13:00 (+03) → 08:00 winter time: earlier is Saturday or before the 2 hours → none.
  assert.equal(win('2026-10-24T13:00:00', '+03:00'), null);
});

// ── the round (x2-followups.js) ──
function world({ updateAt = il('2027-01-06T14:00:00'), state = 'got', changes = ['לשנות את הכותרת'], session = null, standdown = false, question = null, env = {} } = {}) {
  const rows = [
    { id: 1, session_id: FROM, direction: 'in', message_type: 'text', text: changes.at(-1), created_at: new Date(updateAt - 3000).toISOString() },
    { id: 2, session_id: FROM, direction: 'out', message_type: C.LIST_TYPE, text: T.X2_COLLECT_GOT, media: C.listMedia(state, changes), created_at: new Date(updateAt).toISOString() },
  ];
  const w = { rows, sent: [], notes: [], templates: [], claims: 0, now: updateAt };
  fu._setDepsForTest({
    now: () => w.now,
    env: { LIZI_X2: 'on', LIZI_X2_REMINDERS: 'on', LIZI_X2_BUSINESS_ID: BIZ, ...env },
    db: {
      async confirmWaiting() { return []; }, async divaQuestions() { return []; }, async notStarted() { return []; }, async sketchesWaiting() { return []; },
      async listsWaiting(b, since) {
        return rows.filter((r) => r.direction === 'out' && r.message_type === C.LIST_TYPE && r.created_at >= since).reverse().map((r) => ({ ...r, media: structuredClone(r.media) }));
      },
      async lastOut() { return rows.filter((r) => r.direction === 'out').at(-1) ?? null; },
      async lastInbound() { return rows.filter((r) => r.direction === 'in').at(-1)?.created_at ?? null; },
      async getSession(b, phone) { assert.equal(phone, '0528250088'); if (w.sessionError) throw new Error('down'); return session; },
      // Atomic, as the conditional update in the database: only a row with no mark yet.
      async claimListReminder(row, at) {
        const r = rows.find((x) => x.id === row.id);
        if (r.media.some((m) => m.reminded)) return false;
        r.media = r.media.map((m) => ({ ...m, reminded: true, reminded_at: at }));
        w.claims += 1;
        return true;
      },
      async saveOut(r) { rows.push({ id: rows.length + 1, created_at: new Date(w.now).toISOString(), ...r }); },
    },
    io: {
      async sendButtons(a) { w.sent.push(a); return { messages: [{ id: `wamid.${w.sent.length}` }] }; },
      async sendTemplate(a) { w.templates.push(a); },
      async notify(t) { w.notes.push(t); },
      async standdown() { return standdown; },
      async lookupLead() { return null; },
      lastQuestion: () => question,
    },
  });
  w.run = async (at) => { w.now = at; return (await fu.runX2Followups(at)).collect; };
  return w;
}

test('round: the reminder goes out once, at its time, with the approved text and the same buttons and ids', async () => {
  const w = world();
  assert.equal(await w.run(il('2027-01-07T09:50:00')), 0, 'not before 10:00 (20 hours)');
  assert.equal(await w.run(il('2027-01-07T10:00:00')), 1);
  assert.deepEqual(w.sent, [{ to: FROM, text: REMIND, buttons: T.X2_COLLECT_GOT_BUTTONS, businessId: BIZ }]);
  assert.deepEqual(T.X2_COLLECT_GOT_BUTTONS.map((b) => [b.id, b.title]), [['x2l:more', 'עדכון נוסף'], ['x2l:go', 'להתחיל לעבוד על זה']]);
  // The reminder row: the list's question now, with its mark.
  const row = w.rows.at(-1);
  assert.equal(row.message_type, C.LIST_TYPE);
  assert.equal(row.sent_text, REMIND);
  assert.equal(row.wa_message_id, 'wamid.1');
  assert.deepEqual(C.listOf(row), { state: 'got', changes: ['לשנות את הכותרת'], reminded_at: new Date(il('2027-01-07T10:00:00')).toISOString() });
  assert.equal(await w.run(il('2027-01-07T10:10:00')), 0);
  assert.equal(await w.run(il('2027-01-07T12:00:00')), 0);
  assert.equal(w.sent.length, 1, 'once');
  assert.equal(w.templates.length + w.notes.length, 0, 'no template, nothing to Diva');
});

test('round: the five and the long list get the same reminder; the list being collected ("ask" / "more") gets none', async () => {
  for (const state of ['five', 'over']) {
    const w = world({ state, changes: ['א', 'ב', 'ג', 'ד', 'ה', ...(state === 'over' ? ['ו'] : [])] });
    assert.equal(await w.run(il('2027-01-07T10:00:00')), 1, state);
    assert.equal(w.sent[0].text, REMIND);
    assert.deepEqual(C.listOf(w.rows.at(-1)).changes, C.listOf(w.rows[1]).changes);
  }
  for (const state of ['ask', 'more', 'short', 'done']) {
    const w = world({ state });
    assert.equal(await w.run(il('2027-01-07T10:00:00')), 0, state);
  }
});

test('round: two rounds at once (two servers) → one claim, one message', async () => {
  const w = world();
  const at = il('2027-01-07T10:00:00');
  w.now = at;
  const [a, b] = await Promise.all([fu.runX2Followups(at), fu.runX2Followups(at)]);
  assert.equal(a.collect + b.collect, 1);
  assert.equal(w.sent.length, 1);
  assert.equal(w.claims, 1);
});

test('round: survives a restart — the mark is on the row in the database, the time is read from it', async () => {
  const w = world();
  await w.run(il('2027-01-07T10:00:00'));
  // A fresh process: nothing in memory, the same rows.
  const rows = w.rows;
  const w2 = world();
  w2.rows.length = 0; w2.rows.push(...rows);
  assert.equal(await w2.run(il('2027-01-07T10:20:00')), 0);
  // And before any reminder, a restart in between still sends at the time.
  const w3 = world();
  assert.equal(await w3.run(il('2027-01-07T11:00:00')), 1);
});

test('round: a new update after the reminder opens no second reminder for the same list', async () => {
  const w = world();
  await w.run(il('2027-01-07T10:00:00'));
  const l = C.listOf(w.rows.at(-1));
  // The client adds an update at 11:00; Lizi answers with the list carrying the mark (x2-collect.js keepOf).
  w.rows.push({ id: 50, session_id: FROM, direction: 'in', message_type: 'text', text: 'עוד אחד', created_at: new Date(il('2027-01-07T11:00:00')).toISOString() });
  w.rows.push({ id: 51, session_id: FROM, direction: 'out', message_type: C.LIST_TYPE, text: T.X2_COLLECT_GOT, created_at: new Date(il('2027-01-07T11:00:05')).toISOString(),
    media: C.listMedia('got', [...l.changes, 'עוד אחד'], { reminded: true, reminded_at: l.reminded_at }) });
  for (const t of ['2027-01-07T19:30:00', '2027-01-08T07:00:00', '2027-01-08T08:00:00']) assert.equal(await w.run(il(t)), 0, t);
  assert.equal(w.sent.length, 1);
});

test('round: outside the 24 hours or past the hours → nothing, no template, nothing to Diva', async () => {
  const w = world({ env: { LIZI_X2_TEMPLATES: 'x2_confirm_reminder,x2_sketches_reminder' } });
  assert.equal(await w.run(il('2027-01-07T13:40:00')), 0, 'past the 24 hours less 30 minutes');
  assert.equal(await w.run(il('2027-01-07T15:00:00')), 0);
  assert.equal(w.sent.length + w.templates.length + w.notes.length, 0);
  const n = world({ updateAt: il('2027-01-06T23:00:00') });
  assert.equal(await n.run(il('2027-01-07T03:00:00')), 0, 'never at night');
  assert.equal(await n.run(il('2027-01-07T20:00:00')), 0, '20:00 is over');
  assert.equal(n.sent.length, 0);
});

test('round: Diva in the chat → not this round (later, while the window lasts)', async () => {
  const w = world({ standdown: true });
  assert.equal(await w.run(il('2027-01-07T10:00:00')), 0);
  assert.equal(w.claims, 0, 'nothing marked');
});

test('round: "נציג", "הסר", a cancel or a question waiting for Diva → never', async () => {
  const at = new Date(il('2027-01-06T15:00:00')).toISOString();
  for (const k of ['talk_diva_at', 'opted_out_at', 'optout_ask_at', 'cancelled_at', 'diva_wait_at', 'diva_question_at']) {
    const w = world({ session: { phone: '0528250088', [k]: at } });
    assert.equal(await w.run(il('2027-01-07T10:00:00')), 0, k);
    assert.equal(w.sent.length, 0, k);
  }
});

test('round: another question after the list (a message of Lizi, the client\'s reply, or other buttons) → never', async () => {
  // Lizi answered something else after the list (e.g. the handoff after "נציג", the cancel question).
  const a = world();
  a.rows.push({ id: 60, session_id: FROM, direction: 'out', message_type: 'text', text: 'שאלה אחרת', created_at: new Date(il('2027-01-06T15:00:00')).toISOString() });
  assert.equal(await a.run(il('2027-01-07T10:00:00')), 0);
  // The client wrote after the list (an answer still in work, or one that was not the list's).
  const b = world();
  b.rows.push({ id: 61, session_id: FROM, direction: 'in', message_type: 'text', text: 'היי', created_at: new Date(il('2027-01-06T15:00:00')).toISOString() });
  assert.equal(await b.run(il('2027-01-07T10:00:00')), 0);
  // Buttons of another question went out after the list (in this process).
  const c = world({ question: { ids: new Set(['x2c:cancel_yes']), at: il('2027-01-06T15:00:00') } });
  assert.equal(await c.run(il('2027-01-07T10:00:00')), 0);
  // The list's own buttons as the last question: it goes.
  const d = world({ question: { ids: new Set(['x2l:more', 'x2l:go']), at: il('2027-01-06T14:00:01') } });
  assert.equal(await d.run(il('2027-01-07T10:00:00')), 1);
});

test('round: the session cannot be read → no reminder this round (fails closed), and it goes on the next one', async () => {
  const w = world();
  w.sessionError = true;
  assert.equal(await w.run(il('2027-01-07T10:00:00')), 0);
  assert.equal(w.claims, 0, 'nothing marked');
  w.sessionError = false;
  assert.equal(await w.run(il('2027-01-07T10:10:00')), 1);
});

test('round: off unless LIZI_X2_REMINDERS=on (the existing switch)', async () => {
  const w = world({ env: { LIZI_X2_REMINDERS: 'off' } });
  assert.equal(await w.run(il('2027-01-07T10:00:00')), 0);
  assert.equal(w.sent.length, 0);
});
