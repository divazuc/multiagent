// A client who opened a request through Lizi does not get the same news twice (task 5d0b7e14, of d2449325):
// Booster's x2_request_received for a request Lizi opened from the chat, saying what she already said, sends nothing
// to the client (lib/client-mode/x2-told.js + x2-outbox.js); a tap on her three choices before that event is held and
// reaches the right request once the event is in (x2-request-choice.js). Fake log, chat rows, WhatsApp and Booster —
// nothing is sent.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const ob = await import('../lib/client-mode/x2-outbox.js');
const choice = await import('../lib/client-mode/x2-request-choice.js');
const told = await import('../lib/client-mode/x2-told.js');
const { LIST_TYPE } = await import('../lib/client-mode/x2-collect.js');
const { OPENED_TEXT, PACK_TEXT } = await import('../lib/client-mode/x2-requests.js');

const BIZ = '86efa161-divaz';
const PHONE = '0528250088'; // Diva's own number — the only phone tests may use
const TO = '972528250088';
const LEAD = 'lead-1';
const PORTAL = 'p-0001';            // the portal's request id (Lizi's list row: request_id)
const BREQ = '7f3c2a10-0000-4000-8000-000000000001'; // Booster's client_requests.id (the event id)
const EVENT = `x2:${LEAD}:x2_request_received:${BREQ}`;
const LIZI_MSG = 'wamid.lizi-answer';
const T0 = Date.parse('2026-12-26T18:00:00+02:00');
const CONTACT = { name: 'דיוה', booster: { status: 'x2_live' }, clients: [] };

function world({ list = { route: 'portal' }, wa = LIZI_MSG, rowsDown = false, booster = { ok: true, changes: 5 } } = {}) {
  const log = new Map();
  const chat = new Map();
  const sent = [];
  const notes = [];
  const calls = [];
  const saved = [];
  let n = 0;
  if (list) {
    chat.set('row-1', {
      id: 'row-1', wa_message_id: wa, created_at: new Date(T0 - 60_000).toISOString(),
      media: [{ type: LIST_TYPE, state: 'done', changes: ['להחליף את הכותרת'], request_id: PORTAL, ...list }],
    });
  }
  const store = {
    async rows() { if (rowsDown) throw new Error('down'); return [...chat.values()].map((r) => structuredClone(r)); },
    async row(id) { return structuredClone(chat.get(id) ?? null); },
    async swapMedia(id, before, after) {
      const r = chat.get(id);
      if (!r || JSON.stringify(r.media) !== JSON.stringify(before)) return false;
      r.media = structuredClone(after);
      return true;
    },
  };
  const io = {
    async sendText(a) { sent.push({ via: 'text', ...a }); return { messages: [{ id: `wamid.${++n}` }] }; },
    async sendButtons(a) { sent.push({ via: 'buttons', ...a }); return { messages: [{ id: `wamid.${++n}` }] }; },
    async sendTemplate(a) { sent.push({ via: 'template', ...a }); return { messages: [{ id: `wamid.${++n}` }] }; },
    async notify(t) { notes.push(t); },
    async standdown() { return false; },
    async lookupLead() { return null; },
    async sendChoice(a) { calls.push(a); return booster; },
  };
  ob._setDepsForTest({
    now: () => T0,
    env: { LIZI_X2_REMINDERS: 'on', LIZI_X2_BUSINESS_ID: BIZ, LIZI_X2_TEMPLATES: 'all' },
    io,
    db: {
      async getEvent(id) { return log.get(id) ?? null; },
      async countToday() { return 0; },
      async claim(row) { if (log.has(row.event_id)) return false; log.set(row.event_id, { ...row }); return true; },
      async mark(id, patch) { log.set(id, { ...log.get(id), ...patch }); },
      async lastInbound() { return new Date(T0 - 5 * 60_000).toISOString(); },
      async optedOut() { return false; },
      async extended() { return false; },
      told: store,
    },
  });
  const cio = {
      sendButtons: io.sendButtons,
      notify: io.notify,
      sendChoice: io.sendChoice,
      async outboxRow(b, p, waId) { return [...log.values()].find((r) => r.phone === p && r.wa_message_id === waId) ?? null; },
      async quotaList(b, f, waId) {
        const r = [...chat.values()].find((x) => x.wa_message_id === waId);
        const m = told.listOfRow(r);
        return m?.state === 'done' && m.route === 'quota' ? { ...m, row: structuredClone(r) } : null;
      },
      async saveOut(r) { saved.push(r); },
      told: store,
  };
  choice._setDepsForTest({ io: cio });
  const event = (params, { id = EVENT } = {}) => ob.deliverX2Message({
    eventId: id, payload: { key: 'x2_request_received', params: { business: 'סטודיו בדיקה', ...params } },
    lead: { phone: PHONE, name: 'דיוה', status: 'x2_live' },
  });
  const tap = (id, ctx = LIZI_MSG) => choice.handleRequestChoice({
    businessId: BIZ, from: TO, contact: CONTACT,
    message: { id: crypto.randomUUID(), type: 'interactive', context: { id: ctx }, interactive: { type: 'button_reply', button_reply: { id, title: 'x' } } },
  });
  return { log, chat, sent, notes, calls, saved, event, tap, io: cio, listOf: () => told.listOfRow(chat.get('row-1')) };
}

test('pure: the same news only for the same route and state (short: the same requests left too)', () => {
  const l = (x) => ({ type: LIST_TYPE, state: 'done', request_id: PORTAL, ...x });
  assert.equal(told.sameNews(l({ route: 'portal' }), { state: 'queued' }), true);
  assert.equal(told.sameNews(l({ route: 'joined' }), { state: 'queued' }), true);
  assert.equal(told.sameNews(l({ route: 'portal' }), { state: 'short', left: 1 }), false);
  assert.equal(told.sameNews(l({ route: 'portal' }), { state: 'review' }), false);
  assert.equal(told.sameNews(l({ route: 'quota', left: 1 }), { state: 'short', left: 1 }), true);
  assert.equal(told.sameNews(l({ route: 'quota', left: 1 }), { state: 'short', left: 0 }), false);
  assert.equal(told.sameNews(l({ route: 'quota' }), { state: 'short', left: 1 }), false); // no left saved: not sure
  assert.equal(told.sameNews(l({ route: 'quota', left: 1 }), { state: 'queued' }), false);
  assert.equal(told.sameNews(l({ route: 'materials' }), { state: 'queued' }), false);
  assert.equal(told.sameNews({ ...l({ route: 'portal' }), state: 'got' }, { state: 'queued' }), false);
});

test('Lizi said "נשלח לביצוע" (opened or joined), Booster says queued for that request → nothing to the client, the row final as sent', async () => {
  for (const route of ['portal', 'joined']) {
    const w = world({ list: { route } });
    const r = await w.event({ state: 'queued', units: 1, left: 8, portal_request_id: PORTAL });
    assert.equal(w.sent.length, 0, route);
    assert.deepEqual(r, { http: 200, body: { ok: true, status: 'sent', channel: 'text', reason: 'told_in_chat', wa_message_id: LIZI_MSG } });
    const row = w.log.get(EVENT);
    assert.equal(row.status, 'sent');
    assert.equal(row.wa_message_id, LIZI_MSG);
    assert.equal(w.notes.length, 0);
    // Booster's retry of the same event: deduped, still nothing.
    const again = await w.event({ state: 'queued', units: 1, left: 8, portal_request_id: PORTAL });
    assert.equal(again.body.deduped, true);
    assert.equal(w.sent.length, 0);
  }
});

test('Lizi showed the three choices, Booster says short with the same left → no second three choices', async () => {
  const w = world({ list: { route: 'quota', left: 1 } });
  const r = await w.event({ state: 'short', units: 2, left: 1, portal_request_id: PORTAL });
  assert.equal(w.sent.length, 0);
  assert.equal(r.body.status, 'sent');
  assert.equal(w.calls.length, 0); // no choice was tapped: nothing to Booster
});

test('different news still goes out: "נשלח לביצוע" then short or review; the choices then queued; another left', async () => {
  const cases = [
    [{ route: 'portal' }, { state: 'short', units: 2, left: 1 }],
    [{ route: 'portal' }, { state: 'review', units: 0, left: 3 }],
    [{ route: 'quota', left: 1 }, { state: 'queued', units: 2, left: 0 }],
    [{ route: 'quota', left: 1 }, { state: 'short', units: 2, left: 0 }],
  ];
  for (const [list, params] of cases) {
    const w = world({ list });
    const r = await w.event({ ...params, portal_request_id: PORTAL });
    assert.equal(r.body.status, 'sent', JSON.stringify(params));
    assert.equal(w.sent.length, 1, JSON.stringify(params));
    assert.notEqual(r.body.reason, 'told_in_chat');
  }
});

test('not certain → sent as today: no portal id on the event, a request from the personal area, rows unreadable, Lizi\'s answer never sent', async () => {
  const runs = [
    [{}, { state: 'queued', units: 1, left: 8 }],                                         // Booster without the id
    [{}, { state: 'queued', units: 1, left: 8, portal_request_id: 'p-personal-area' }],   // not opened in the chat
    [{ rowsDown: true }, { state: 'queued', units: 1, left: 8, portal_request_id: PORTAL }],
    [{ wa: null }, { state: 'queued', units: 1, left: 8, portal_request_id: PORTAL }],
    [{ list: null }, { state: 'queued', units: 1, left: 8, portal_request_id: PORTAL }],
  ];
  for (const [opts, params] of runs) {
    const w = world(opts);
    const r = await w.event(params);
    assert.equal(r.body.status, 'sent', JSON.stringify(opts));
    assert.equal(w.sent.length, 1, JSON.stringify(opts));
    assert.equal(w.notes.length, 0);
  }
});

test('a tap on Lizi\'s choices before Booster\'s event: answered at once, held; the event passes it to that request, once', async () => {
  const w = world({ list: { route: 'quota', left: 1 } });
  const r = await w.tap('x2r:part');
  assert.deepEqual(r, { handled: true, done: 'held' });
  assert.equal(w.calls.length, 0); // Booster has not sorted it: nothing sent there yet
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].text, choice.partText(null));
  assert.equal(w.listOf().choice, 'part');

  // A second tap before the event: the "already" answer, the choice not changed.
  const r2 = await w.tap('x2r:wait');
  assert.equal(r2.done, 'already');
  assert.equal(w.sent[1].text, choice.ALREADY_TEXT);
  assert.equal(w.listOf().choice, 'part');

  const e = await w.event({ state: 'short', units: 2, left: 1, portal_request_id: PORTAL });
  assert.equal(e.body.reason, 'told_in_chat');
  assert.deepEqual(w.calls, [{ phone: PHONE, requestId: BREQ, choice: 'part' }]);
  assert.equal(w.sent.length, 2); // nothing more to the client
  assert.ok(w.listOf().choice_sent_at);

  // The same event again (Booster's retry) and a later event: the choice never goes twice.
  await w.event({ state: 'short', units: 2, left: 1, portal_request_id: PORTAL });
  assert.equal(w.calls.length, 1);
  assert.equal(w.notes.length, 0);
});

test('a tap after the event finds the request by Lizi\'s message (the event\'s row keeps its id) and goes at once', async () => {
  const w = world({ list: { route: 'quota', left: 1 } });
  await w.event({ state: 'short', units: 2, left: 1, portal_request_id: PORTAL });
  const r = await w.tap('x2r:pack');
  assert.deepEqual(r, { handled: true, done: 'pack' });
  assert.deepEqual(w.calls, [{ phone: PHONE, requestId: BREQ, choice: 'pack' }]);
  assert.equal(w.sent.at(-1).text, PACK_TEXT);
});

test('Booster did not take the held choice → one line to Diva, nothing more to the client', async () => {
  const w = world({ list: { route: 'quota', left: 1 }, booster: { ok: false, error: 'not_waiting' } });
  await w.tap('x2r:wait');
  await w.event({ state: 'short', units: 2, left: 1, portal_request_id: PORTAL });
  assert.equal(w.calls.length, 1);
  assert.equal(w.notes.length, 1);
  assert.match(w.notes[0], /לחכות לחודש הבא/);
  assert.equal(w.sent.length, 1);
});

test('a held choice the event cannot be tied to (no id), or whose request Booster sorted otherwise → the message goes, one line to Diva, never to Booster', async () => {
  for (const params of [{ state: 'short', units: 2, left: 1 }, { state: 'queued', units: 2, left: 0, portal_request_id: PORTAL }]) {
    const w = world({ list: { route: 'quota', left: 1 } });
    await w.tap('x2r:part');
    const r = await w.event(params);
    assert.equal(r.body.status, 'sent');
    assert.equal(w.sent.length, 2, JSON.stringify(params));
    assert.equal(w.calls.length, 0);
    assert.equal(w.notes.length, 1);
    assert.match(w.notes[0], /רק הראשונים/);
    // Another event later: the line is not repeated.
    await w.event({ ...params, units: 3 }, { id: `x2:${LEAD}:x2_request_received:other` });
    assert.equal(w.notes.length, 1);
  }
});

test('a request from the personal area: its event is sent as today, and a held choice of Lizi\'s request is not touched', async () => {
  const w = world({ list: { route: 'quota', left: 1 } });
  await w.tap('x2r:part');
  const r = await w.event({ state: 'queued', units: 1, left: 8, portal_request_id: 'p-personal-area' }, { id: `x2:${LEAD}:x2_request_received:other` });
  assert.equal(r.body.status, 'sent');
  assert.equal(w.calls.length, 0);
  assert.equal(w.notes.length, 0);
  assert.equal(w.listOf().choice_sent_at, undefined);
  await w.event({ state: 'short', units: 2, left: 1, portal_request_id: PORTAL });
  assert.deepEqual(w.calls, [{ phone: PHONE, requestId: BREQ, choice: 'part' }]);
});

test('the confirm keeps on the list row how many requests were left for the three choices', async () => {
  const C = await import('../lib/client-mode/x2-collect.js');
  C._setDepsForTest({
    state: async () => ({ stage: 6, status: 'x2_live', quota: { requests_month: 2, used: 1 } }),
    tools: { x_request: async () => ({ ok: true, id: PORTAL, over_quota: true, joined: false, units: 2 }) },
  });
  const done = await C.confirmList({ businessId: BIZ, from: TO, who: 'דיוה', changes: Array.from({ length: 7 }, (_, i) => `שינוי ${i + 1}`) }, T0);
  C._setDepsForTest({});
  assert.equal(done.route, 'quota');
  assert.equal(done.requestId, PORTAL);
  assert.equal(done.left, 1);
  assert.notEqual(done.reply, OPENED_TEXT);
});

test('a tap while the event comes in: the event took no choice yet, the tap finds its row after holding and sends once', async () => {
  const w = world({ list: { route: 'quota', left: 1 } });
  await w.event({ state: 'short', units: 2, left: 1, portal_request_id: PORTAL });
  // The tap read the log just before the event's row had Lizi's message id.
  let first = true;
  const real = w.log;
  choice._setDepsForTest({ io: { ...w.io, outboxRow: async (b, p, waId) => (first ? ((first = false), null) : [...real.values()].find((r) => r.wa_message_id === waId) ?? null) } });
  const r = await w.tap('x2r:part');
  assert.deepEqual(r, { handled: true, done: 'part' });
  assert.deepEqual(w.calls, [{ phone: PHONE, requestId: BREQ, choice: 'part' }]);
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].text, choice.partText(5));
});
