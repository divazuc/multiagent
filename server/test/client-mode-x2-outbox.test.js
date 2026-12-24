// Booster's messages to express leads, sent by Lizi (lib/client-mode/x2-outbox.js,
// step E1b): free text inside the 24h window, the approved template outside it,
// a ready message to Diva while the template is not approved, never two
// reminders a day. Fake log, fake WhatsApp — nothing is sent.

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';
process.env.BOT_WEBHOOK_SECRET = 'test-secret-0123456789abcdef';

const ob = await import('../lib/client-mode/x2-outbox.js');
const texts = await import('../lib/client-mode/x2-texts.js');
const { default: router } = await import('../routes/booster-webhook.js');

const BIZ = '86efa161-divaz';
const PHONE = '0528250088'; // Diva's own number — the only phone tests may use
const TO = '972528250088';
const T0 = Date.parse('2026-12-02T10:00:00+02:00');
const HOUR = 3600 * 1000;

const PARAMS = {
  x2_materials_daily: { business: 'סטודיו בדיקה', missing: ['צבע ראשי', 'תיאור השירותים'], link: 'https://divazuc.com/express/q' },
  x2_pay_reminder: { business: 'סטודיו בדיקה', pay_url: 'https://divazuc.com/express/start?t=tok1', pay_token: 'tok1' },
  x2_purge_d7: { business: 'סטודיו בדיקה', date: 'יום ראשון 28.12', missing: ['צבע ראשי'], link: 'https://divazuc.com/express/q' },
  x2_purge_d5: { business: 'סטודיו בדיקה', date: 'יום ראשון 28.12', missing: [], link: 'https://divazuc.com/express/q' },
  x2_purge_d1: { business: 'סטודיו בדיקה', link: 'https://divazuc.com/express/q' },
  x2_materials_done: { business: 'סטודיו בדיקה', package_name: 'דף נחיתה', price: 199, pay_url: 'https://divazuc.com/express/start?t=tok1', pay_token: 'tok1', later: ['לוגו'] },
  x2_paid: { business: 'סטודיו בדיקה', due: 'יום רביעי 17.12, 14:00' },
  x2_sketches_ready: { business: 'סטודיו בדיקה', url: 'https://portal.divdev.co/x/abc' },
  x2_sketch3_ready: { business: 'סטודיו בדיקה', url: 'https://s-a7k2q9.divdev.co/' },
  x2_change_ready: { title: 'החלפת תמונה', url: 'https://portal.divdev.co/x/abc' },
  x2_change_live: { title: 'החלפת תמונה', url: 'https://example.com' },
  x2_request_received: { business: 'סטודיו בדיקה', state: 'queued', units: 1, left: 9 },
  x2_request_started: { business: 'סטודיו בדיקה' },
  x2_addon_pay: { business: 'סטודיו בדיקה', addon: 'חבילת 5 עדכונים', price: 49, link: 'https://www.greeninvoice.co.il/p/abc', yearly: false, pack: true },
  x2_addon_paid: { business: 'סטודיו בדיקה', addon: 'חבילת 5 עדכונים', pack: true, units: 5, until: '2027-02-14T21:59:59.000Z' },
  x2_site_ready: { business: 'סטודיו בדיקה', url: 'https://s-a7k2q9.divdev.co/' },
  x2_site_live: { business: 'סטודיו בדיקה', url: 'https://studio.example.com/' },
  x2_refund_done: { business: 'סטודיו בדיקה' },
  x2_charge_failed: { business: 'סטודיו בדיקה' },
  x2_diva_answered: { business: 'סטודיו בדיקה', stage_text: 'עצרנו בשאלון של סטודיו בדיקה. להשלים עכשיו?' },
};

function world({ optedOut = false, extended = false, on = true, approved = '', lastInbound = null, standdown = false, logDown = false, sendOk = true } = {}) {
  const rows = new Map();
  const sent = [];
  const notes = [];
  const directions = [];
  const cancelled = [];
  let now = T0;
  let n = 0;
  const msg = () => (sendOk ? { messages: [{ id: `wamid.${++n}` }] } : { error: { code: 131047 } });
  ob._setDepsForTest({
    now: () => now,
    markDirectionAsked: async (a) => { directions.push(a); },
    markCancelled: async (a) => { cancelled.push(a); },
    env: { LIZI_X2_REMINDERS: on ? 'on' : '', LIZI_X2_BUSINESS_ID: BIZ, LIZI_X2_TEMPLATES: approved },
    db: {
      async getEvent(id) { if (logDown) throw new Error('down'); return rows.get(id) ?? null; },
      async countToday(b, p, day) {
        return [...rows.values()].filter((r) => r.business_id === b && r.phone === p && r.day === day && ['sending', 'sent', 'held'].includes(r.status)).length;
      },
      async claim(row) { if (rows.has(row.event_id)) return false; rows.set(row.event_id, { ...row }); return true; },
      async mark(id, patch) { rows.set(id, { ...rows.get(id), ...patch }); },
      async lastInbound() { return lastInbound; },
      async failSent(waId, reason) {
        const r = [...rows.values()].find((x) => x.wa_message_id === waId && x.status === 'sent');
        if (!r) return null;
        Object.assign(r, { status: 'failed', reason });
        return { event_id: r.event_id, phone: r.phone, key: r.key };
      },
      async optedOut() { return optedOut; },
      async extended() { return extended; },
    },
    io: {
      async sendText(a) { sent.push({ via: 'text', ...a }); return msg(); },
      async sendButtons(a) { sent.push({ via: 'buttons', ...a }); return msg(); },
      async sendTemplate(a) { sent.push({ via: 'template', ...a }); return msg(); },
      async notify(text) { notes.push(text); return true; },
      async standdown() { return standdown; },
    },
  });
  let ev = 0;
  const push = (key, { params = PARAMS[key], lead = {}, id = `ev-${++ev}` } = {}) =>
    ob.deliverX2Message({ eventId: id, payload: { key, params }, lead: { phone: PHONE, name: 'דיוה', status: 'x2_filling', ...lead } });
  return { rows, sent, notes, directions, cancelled, push, setNow: (t) => { now = t; } };
}

test('off by default: 409 off, nothing sent — Booster keeps its ready message', async () => {
  const w = world({ on: false });
  const r = await w.push('x2_materials_daily');
  assert.equal(r.http, 409);
  assert.equal(r.body.status, 'off');
  assert.equal(w.sent.length, 0);
});

test('inside the 24h window: the free text with bullet lines and reply buttons', async () => {
  const w = world({ lastInbound: new Date(T0 - 2 * HOUR).toISOString() });
  const r = await w.push('x2_materials_daily');
  assert.equal(r.http, 200);
  assert.deepEqual([r.body.status, r.body.channel], ['sent', 'text']);
  assert.equal(w.sent[0].via, 'buttons');
  assert.equal(w.sent[0].to, TO);
  assert.match(w.sent[0].text, /^שלום דיוה, כאן ליזי\./);
  assert.match(w.sent[0].text, /\n• צבע ראשי\n• תיאור השירותים\n/);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.title), ['להשלים עכשיו', 'יש לי שאלה', 'לא מעוניינים']);
  assert.equal(w.rows.get('ev-1').status, 'sent');
});

test('Booster\'s lead time counts for the window too', async () => {
  const w = world();
  const r = await w.push('x2_paid', { lead: { status: 'x2_paid', last_inbound_at: new Date(T0 - HOUR).toISOString() } });
  assert.equal(r.body.channel, 'text');
});

test('outside the window, template not approved: a ready message to Diva, held', async () => {
  const w = world({ lastInbound: new Date(T0 - 30 * HOUR).toISOString() });
  const r = await w.push('x2_pay_reminder');
  assert.deepEqual([r.http, r.body.status, r.body.channel, r.body.reason], [200, 'held', 'diva', 'template_not_approved']);
  assert.equal(w.sent.length, 0);
  assert.equal(w.notes.length, 1);
  assert.match(w.notes[0], /אפשר לשלוח בעצמך/);
  assert.match(w.notes[0], /https:\/\/divazuc\.com\/express\/start\?t=tok1/);
  // A held message is the day's message.
  const again = await w.push('x2_purge_d7');
  assert.equal(again.body.reason, 'already_today');
});

test('outside the window, template approved: the template with its params and buttons', async () => {
  const w = world({ approved: 'x2_pay_reminder,x2_materials_reminder_2' });
  const r = await w.push('x2_pay_reminder');
  assert.deepEqual([r.body.status, r.body.channel], ['sent', 'template']);
  const t = w.sent[0];
  assert.equal(t.templateName, 'x2_pay_reminder');
  assert.deepEqual(t.bodyParams, ['דיוה', 'סטודיו בדיקה']);
  assert.deepEqual(t.buttonParams, [
    { sub_type: 'url', value: 'tok1' },
    { sub_type: 'quick_reply', value: 'x2:question' },
    { sub_type: 'quick_reply', value: 'x2:optout' },
  ]);
  w.setNow(T0 + 24 * HOUR);
  await w.push('x2_materials_daily', { params: { ...PARAMS.x2_materials_daily, variant: 2 } });
  assert.equal(w.sent[1].templateName, 'x2_materials_reminder_2');
  assert.deepEqual(w.sent[1].bodyParams, ['דיוה', 'סטודיו בדיקה', '2 פרטים']);
});

test('"all" approves every template; purge warnings say "רק התשלום" when nothing is missing', async () => {
  const w = world({ approved: 'all' });
  await w.push('x2_purge_d5');
  assert.deepEqual(w.sent[0].bodyParams, ['דיוה', '5', 'יום ראשון 28.12', 'סטודיו בדיקה', 'רק התשלום', 'https://divazuc.com/express/q']);
});

test('never two reminders a day; the next day it goes', async () => {
  const w = world({ lastInbound: new Date(T0 - HOUR).toISOString() });
  assert.equal((await w.push('x2_materials_daily')).body.status, 'sent');
  const second = await w.push('x2_purge_d7');
  assert.deepEqual([second.http, second.body.status, second.body.reason], [200, 'skipped', 'already_today']);
  assert.equal(w.sent.length, 1);
  w.setNow(T0 + 24 * HOUR);
  assert.equal((await w.push('x2_purge_d7', { lead: { last_inbound_at: new Date(T0 + 23 * HOUR).toISOString() } })).body.status, 'sent');
});

test('a response to the lead\'s own step goes out even after the day\'s reminder', async () => {
  const w = world({ lastInbound: new Date(T0 - HOUR).toISOString() });
  await w.push('x2_materials_daily');
  const r = await w.push('x2_materials_done', { lead: { status: 'x2_materials_done' } });
  assert.equal(r.body.status, 'sent');
  assert.match(w.sent[1].text, /נשאר רק התשלום הראשון: 199 ₪ \+ מע"מ לחודש, בלי התחייבות/);
  // …and after it, no reminder that day.
  assert.equal((await w.push('x2_pay_reminder')).body.reason, 'already_today');
});

test('the same event twice: one message; a failed send is tried again; "sending" never resends', async () => {
  const w = world({ lastInbound: new Date(T0 - HOUR).toISOString() });
  await w.push('x2_paid', { id: 'e1' });
  const again = await w.push('x2_paid', { id: 'e1' });
  assert.deepEqual([again.body.status, again.body.deduped], ['sent', true]);
  assert.equal(w.sent.length, 1);

  w.rows.set('e2', { event_id: 'e2', status: 'sending' });
  assert.equal((await w.push('x2_paid', { id: 'e2' })).body.reason, 'maybe_sent');
  assert.equal(w.sent.length, 1);

  const f = world({ lastInbound: new Date(T0 - HOUR).toISOString(), sendOk: false });
  const r1 = await f.push('x2_materials_daily', { id: 'e3' });
  assert.deepEqual([r1.http, r1.body.status], [502, 'failed']);
  assert.equal(f.rows.get('e3').status, 'failed');
  // A failed row does not block the retry of the same reminder that day.
  const r2 = await f.push('x2_materials_daily', { id: 'e3' });
  assert.equal(r2.http, 502);
  assert.equal(f.sent.length, 2);
  assert.equal(f.rows.get('e3').attempts, 2);
});

test('guards: missing params, unknown key, bad phone, paid lead, Diva in the chat, log down', async () => {
  const w = world();
  const a = await w.push('x2_pay_reminder', { params: { pay_url: 'x' } });
  assert.deepEqual([a.body.reason, a.body.missing], ['missing_params', ['pay_token']]);
  assert.equal((await w.push('x2_nope')).body.reason, 'unknown_key');
  assert.equal((await w.push('x2_paid', { lead: { phone: '12' } })).body.reason, 'bad_phone');
  assert.equal((await w.push('x2_materials_daily', { lead: { status: 'x2_paid' } })).body.reason, 'not_prepaid');
  assert.equal((await w.push('x2_materials_daily', { params: { ...PARAMS.x2_materials_daily, missing: [] } })).body.reason, 'missing_params');

  const s = world({ standdown: true, lastInbound: new Date(T0 - HOUR).toISOString() });
  assert.equal((await s.push('x2_materials_daily')).body.reason, 'diva_in_chat');
  assert.equal((await s.push('x2_paid')).body.status, 'sent'); // a response still goes

  const d = world({ logDown: true, lastInbound: new Date(T0 - HOUR).toISOString() });
  const r = await d.push('x2_materials_daily');
  assert.deepEqual([r.http, r.body.reason], [502, 'log_unavailable']);
  assert.equal(d.sent.length, 0);
});

test('Booster\'s own wording (its text bank) is used inside the window when it sends one', async () => {
  const w = world({ lastInbound: new Date(T0 - HOUR).toISOString() });
  await ob.deliverX2Message({ eventId: 'b1', payload: { key: 'x2_paid', params: PARAMS.x2_paid, text: 'נוסח מהמאגר. רוצים להוסיף משהו?' }, lead: { phone: PHONE } });
  assert.equal(w.sent[0].text, 'נוסח מהמאגר. רוצים להוסיף משהו?');
});

test('every wording: plural voice rules, ends with a question, buttons fit WhatsApp', () => {
  for (const [key, def] of Object.entries(ob.X2_MESSAGES)) {
    const params = { name: 'דיוה', ...PARAMS[key] };
    const text = texts.X2_FREE_TEXT[key](params);
    assert.doesNotMatch(text, /אנחנו|חבילות אקספרס|חבילת אקספרס/, key);
    assert.ok(text.length <= 1024, `${key} fits an interactive body`);
    // "ההחזר בוצע" is the last message of the process: no question, no buttons, no voice line (Diva 23.12).
    if (key === 'x2_refund_done') { assert.doesNotMatch(text, /\?|להקליט/, key); continue; }
    // "דיוה ענתה": the stage's line and buttons (x2-outbox.js stageOfLead; client-mode-x2-flowchart-rest.test.js).
    if (def.stage) { assert.match(text, /^דיוה ענתה על השאלה שלכם/); continue; }
    // No buttons (the add-on's link and "paid", Diva 17.12): no question, the voice line closes it.
    if (!def.buttons.length) { assert.ok(text.endsWith(texts.VOICE_LINE), `${key} ends with the voice line`); continue; }
    // "הסקיצות מוכנות" in Diva's wording of 22.12 asks with "בחרו…", not with a question mark.
    // [חדש 19] "האתר באוויר" ends with "ומבקשים אותם כאן." — its one button is the next step (the approved wording).
    assert.match(text, ['x2_sketches_ready', 'x2_sketch3_ready'].includes(key) ? /בחרו את הסקיצה/ : key === 'x2_site_live' ? /ומבקשים אותם כאן\.$/ : /\?/, `${key} asks a question`);
    assert.ok(def.buttons.length <= 3, key);
    for (const b of def.buttons) assert.ok(b.title.length <= 20, `${key}: ${b.title}`);
    assert.doesNotMatch(def.buttons.map((b) => b.title).join(' '), /דיוה/, `${key}: never "talk to Diva"`);
    const tpl = def.template(params);
    for (const p of tpl.params) assert.ok(p && !/\n/.test(p), `${key}: template param without a line break`);
    assert.ok(tpl.buttons.length <= 3, key);
  }
});

test('the webhook route: x2_message gets Lizi\'s answer; "off" is not remembered', async () => {
  const w = world({ on: false });
  const app = express();
  app.use(express.json());
  app.use(router);
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const post = async (body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/booster-webhook`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.BOT_WEBHOOK_SECRET}` },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  try {
    const body = { event_id: 'route-1', lead_id: 'PWTEST-x2', event: 'x2_message', payload: { key: 'x2_paid', params: PARAMS.x2_paid }, lead: { phone: PHONE, name: 'דיוה' } };
    const off = await post(body);
    assert.deepEqual([off.status, off.json.status], [409, 'off']);
    world({ lastInbound: new Date(T0 - HOUR).toISOString() });
    const on = await post(body);
    assert.deepEqual([on.status, on.json.status, on.json.channel], [200, 'sent', 'text']);
    const dup = await post(body);
    assert.equal(dup.json.deduped, true);
  } finally {
    server.close();
    ob._setDepsForTest(null);
  }
});

test('opted out ("הסר" to Lizi): no reminder or purge warning, skipped opted_out; a response to the lead’s own step still goes', async () => {
  const w = world({ optedOut: true, lastInbound: new Date(T0 - 2 * HOUR).toISOString() });
  for (const key of ['x2_materials_daily', 'x2_pay_reminder', 'x2_purge_d7', 'x2_purge_d5', 'x2_purge_d1']) {
    const r = await w.push(key);
    assert.equal(r.http, 200);
    assert.equal(r.body.status, 'skipped', key);
    assert.equal(r.body.reason, 'opted_out', key);
  }
  assert.equal(w.sent.length, 0);
  assert.equal((await w.push('x2_paid')).body.status, 'sent');
  assert.equal(w.sent.length, 1);
});

// "הסר" by the stage (Diva 24.12): asked and not answered yet → paused, a reason Booster does not mark the lead for;
// a client who cancelled → no reminders either, and "ההחזר בוצע" is what marks it.
test('"הסר" asked, not answered: reminders skipped opt_out_asked (not opted_out); a cancelled client: skipped cancelled', async () => {
  for (const why of ['opt_out_asked', 'cancelled']) {
    const w = world({ optedOut: why, lastInbound: new Date(T0 - 2 * HOUR).toISOString() });
    for (const key of ['x2_materials_daily', 'x2_pay_reminder', 'x2_purge_d1']) {
      const r = await w.push(key);
      assert.deepEqual([r.body.status, r.body.reason], ['skipped', why], key);
    }
    assert.equal(w.sent.length, 0);
  }
});

test('"ההחזר בוצע": the client is marked cancelled (kept on the list, no more reminders), also when the message waits for Diva or fails', async () => {
  const w = world({ lastInbound: new Date(T0 - 2 * HOUR).toISOString() });
  await w.push('x2_refund_done');
  assert.equal(w.cancelled.length, 1);
  assert.equal(w.cancelled[0].phone, PHONE);
  assert.equal(w.cancelled[0].businessId, BIZ);
  const held = world({ lastInbound: new Date(T0 - 3 * 24 * HOUR).toISOString() }); // outside the window, not approved
  assert.equal((await held.push('x2_refund_done')).body.status, 'held');
  assert.equal(held.cancelled.length, 1);
  const failed = world({ lastInbound: new Date(T0 - 2 * HOUR).toISOString(), sendOk: false });
  assert.equal((await failed.push('x2_refund_done')).body.status, 'failed');
  assert.equal(failed.cancelled.length, 1);
});

// ── "להאריך ב-3 ימים" (decisions 02.12: once per lead) ──────────────────────
test('last warning after the extension (Lizi’s own mark): the free text without the extend button, the template without it', async () => {
  const inWin = world({ extended: true, lastInbound: new Date(T0 - 2 * HOUR).toISOString() });
  await inWin.push('x2_purge_d1');
  assert.deepEqual(inWin.sent[0].buttons.map((b) => b.id), ['x2:start', 'x2:later']);
  const outWin = world({ extended: true, approved: 'all' });
  await outWin.push('x2_purge_d1');
  assert.equal(outWin.sent[0].templateName, 'x2_purge_d1_final');
  assert.ok(!outWin.sent[0].buttonParams.some((b) => b.value === 'x2:extend'));
  // Booster's flag alone does the same
  const flag = world({ approved: 'all' });
  await flag.push('x2_purge_d1', { params: { ...PARAMS.x2_purge_d1, extended: true } });
  assert.equal(flag.sent[0].templateName, 'x2_purge_d1_final');
  // never extended: the button is there
  const first = world({ lastInbound: new Date(T0 - 2 * HOUR).toISOString() });
  await first.push('x2_purge_d1');
  assert.deepEqual(first.sent[0].buttons.map((b) => b.id), ['x2:start', 'x2:later', 'x2:extend']);
});

test('a change request\'s updates: received in each state, started — answers to the client, not reminders', async () => {
  const w = world({ lastInbound: new Date(T0 - HOUR).toISOString(), optedOut: true });
  const recv = (params, id) => w.push('x2_request_received', { params: { business: 'סטודיו בדיקה', ...params }, id, lead: { status: 'x2_live' } });

  assert.equal((await recv({ state: 'queued', units: 2, left: 7 }, 'q')).body.status, 'sent');
  let m = w.sent.at(-1);
  assert.match(m.text, /קיבלתי את הבקשה לאתר של סטודיו בדיקה, והיא בתור לעבודה/);
  assert.match(m.text, /נספרת בתור 2 בקשות\. נשארו לכם החודש עוד 7 בקשות\./);
  assert.deepEqual(m.buttons.map((b) => b.id), ['x2m:menu', 'x2m:ok']);
  await recv({ state: 'queued', units: 1, left: 1 }, 'q1');
  assert.match(w.sent.at(-1).text, /נספרת בתור בקשה אחת\. נשארה לכם החודש עוד בקשה אחת\./);
  await recv({ state: 'queued', units: 1, left: 0 }, 'q0');
  assert.match(w.sent.at(-1).text, /הבקשות של החודש נוצלו\./);

  await recv({ state: 'short', units: 3, left: 1 }, 's');
  m = w.sent.at(-1);
  assert.match(m.text, /הרשימה נספרת כ-3 בקשות, ונשארה לכם החודש בקשה אחת\. מה מתאים לכם\?/);
  assert.match(m.text, /לבצע עכשיו את השינוי הראשון/);
  assert.deepEqual(m.buttons.map((b) => b.title), ['רק הראשון', 'להוסיף 5 עדכונים', 'לחכות לחודש הבא']);
  await recv({ state: 'short', units: 1, left: 0 }, 's0');
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => b.id), ['x2r:pack', 'x2r:wait']);
  assert.match(w.sent.at(-1).text, /העדכונים של החודש נוצלו/);

  await recv({ state: 'review', units: 0, left: 4 }, 'r');
  m = w.sent.at(-1);
  assert.match(m.text, /דיוה עוברת עליה קודם/);
  assert.doesNotMatch(m.text, /נספרת|נשארו/);

  assert.equal((await w.push('x2_request_started', { id: 'st', lead: { status: 'x2_live' } })).body.status, 'sent');
  assert.match(w.sent.at(-1).text, /העבודה על הבקשה לאתר של סטודיו בדיקה התחילה/);
  assert.equal(w.sent.length, 7, 'every update went out the same day, after "הסר" too');

  assert.equal((await recv({ state: 'other', units: 1, left: 1 }, 'bad')).body.reason, 'bad_params');
  assert.equal((await recv({ state: 'queued', units: 1 }, 'nol')).body.reason, 'missing_params');
  assert.equal(w.sent.length, 7);
});

test('a change request\'s updates outside the 24 hours: the template of the state, or held for Diva until approved', async () => {
  const held = world();
  const h = await held.push('x2_request_received', { params: { business: 'סטודיו בדיקה', state: 'review', units: 0, left: 3 } });
  assert.equal(h.body.status, 'held');
  assert.equal(held.sent.length, 0);
  assert.match(held.notes[0], /דיוה עוברת עליה קודם/);

  const w = world({ approved: 'x2_request_queued,x2_request_short_1,x2_request_short,x2_request_none,x2_request_review,x2_request_started' });
  const cases = [
    [{ state: 'queued', units: 1, left: 9 }, 'x2_request_queued', ['דיוה', 'סטודיו בדיקה', 'בקשה אחת', '9']],
    [{ state: 'short', units: 3, left: 1 }, 'x2_request_short_1', ['דיוה', 'סטודיו בדיקה', '3 בקשות']],
    [{ state: 'short', units: 3, left: 2 }, 'x2_request_short', ['דיוה', 'סטודיו בדיקה', '3 בקשות', '2', '2 השינויים הראשונים']],
    [{ state: 'short', units: 2, left: 0 }, 'x2_request_none', ['דיוה', 'סטודיו בדיקה']],
    [{ state: 'review', units: 0, left: 9 }, 'x2_request_review', ['דיוה', 'סטודיו בדיקה']],
  ];
  for (const [params, name, bodyParams] of cases) {
    await w.push('x2_request_received', { params: { business: 'סטודיו בדיקה', ...params } });
    assert.equal(w.sent.at(-1).templateName, name);
    assert.deepEqual(w.sent.at(-1).bodyParams, bodyParams);
  }
  await w.push('x2_request_started');
  assert.equal(w.sent.at(-1).templateName, 'x2_request_started');
  assert.deepEqual(w.sent.at(-1).buttonParams.map((b) => b.value), ['x2m:menu', 'x2m:ok']);
});

test('add-on pay and paid: Diva\'s approved wording (17.12), "לא עכשיו" under the link (23.12), the voice line — free text or template', async () => {
  const w = world({ lastInbound: new Date(T0 - HOUR).toISOString() });
  const lead = { phone: PHONE, name: 'דיוה אוסט', status: 'x2_live' };
  await w.push('x2_addon_pay', { lead });
  assert.equal(w.sent.at(-1).text, [
    'שלום דיוה, הנה הקישור לתשלום על חבילת 5 עדכונים:',
    'https://www.greeninvoice.co.il/p/abc',
    'הסכום: 49 ₪ + מע"מ, תשלום חד-פעמי.',
    '5 העדכונים לניצול תוך 60 יום מרגע התשלום. ברגע שהתשלום עובר, החבילה מתרחבת.',
    'אפשר גם לכתוב או להקליט הודעה קולית.',
  ].join('\n'));
  // "לא עכשיו" under the link (flowchart stage 17, tester 4b #27).
  assert.deepEqual(w.sent.at(-1).buttons, [{ id: 'x2a:later', title: 'לא עכשיו' }]);
  await w.push('x2_addon_pay', { lead, params: { addon: 'סקיצה נוספת', price: 99, link: 'https://p/x', pack: false } });
  assert.match(w.sent.at(-1).text, /הסכום: 99 ₪ \+ מע"מ, תשלום חד-פעמי\.\nמיד אחרי התשלום מתחילים לעבוד על זה\.\nאפשר גם/);
  await w.push('x2_addon_pay', { lead, params: { addon: 'כתובת לאתר (דומיין)', price: 100, link: 'https://p/y', yearly: true } });
  assert.match(w.sent.at(-1).text, /הסכום: 100 ₪ \+ מע"מ לשנה\.\nמיד אחרי/);
  // A third sketch (addon_key from Booster): "סקיצה 1" · "סקיצה 2" back, the way back instead of "מיד אחרי התשלום".
  await w.push('x2_addon_pay', { lead, params: { addon: 'סקיצה נוספת', addon_key: 'extra_sketch', price: 99, link: 'https://p/z' } });
  assert.equal(w.sent.at(-1).text, [
    'שלום דיוה, הנה הקישור לתשלום על סקיצה נוספת:',
    'https://p/z',
    'הסכום: 99 ₪ + מע"מ, תשלום חד-פעמי.',
    'התחרטתם? אפשר עדיין לבחור באחת משתי הסקיצות.',
  ].join('\n'));
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => [b.id, b.title]), [['x2s:1', 'סקיצה 1'], ['x2s:2', 'סקיצה 2']]);
  await w.push('x2_addon_pay', { lead, params: { addon: 'בלוג', addon_key: 'blog', price: 290, link: 'https://p/b' } });
  assert.deepEqual(w.sent.at(-1).buttons, [{ id: 'x2a:later', title: 'לא עכשיו' }]);
  assert.match(w.sent.at(-1).text, /מיד אחרי התשלום מתחילים לעבוד על זה\.\nאפשר גם/);

  await w.push('x2_addon_paid', { lead });
  assert.equal(w.sent.at(-1).text, [
    'התשלום התקבל, תודה! החבילה הורחבה ב-5 עדכונים נוספים.',
    'הם לניצול תוך 60 יום מרגע התשלום, עד 14.2.2027. עדכון שלא נוצל עד אז לא נשמר.',
    'אפשר לשלוח בקשה חדשה כבר עכשיו.',
    'אפשר גם לכתוב או להקליט הודעה קולית.',
  ].join('\n'));
  await w.push('x2_addon_paid', { lead, params: { addon: 'סקיצה נוספת' } });
  assert.equal(w.sent.at(-1).text, 'התשלום על סקיצה נוספת התקבל, תודה! מתחילים לעבוד על זה, ואעדכן כשזה באתר.\nאפשר גם לכתוב או להקליט הודעה קולית.');

  assert.equal((await w.push('x2_addon_pay', { params: { addon: 'x', price: 49 } })).body.reason, 'missing_params');
  assert.equal((await w.push('x2_addon_paid', { params: { addon: 'x', pack: true, until: 'לא תאריך' } })).body.reason, 'bad_params');

  const t = world({ approved: 'x2_addon_pay_pack,x2_addon_paid_pack,x2_addon_pay_yearly' });
  await t.push('x2_addon_pay', { lead });
  assert.equal(t.sent.at(-1).templateName, 'x2_addon_pay_pack');
  assert.deepEqual(t.sent.at(-1).bodyParams, ['דיוה', 'חבילת 5 עדכונים', 'https://www.greeninvoice.co.il/p/abc', '49']);
  await t.push('x2_addon_pay', { lead, params: { addon: 'דומיין', price: 100, link: 'https://p/y', yearly: true } });
  assert.equal(t.sent.at(-1).templateName, 'x2_addon_pay_yearly');
  await t.push('x2_addon_paid', { lead });
  assert.equal(t.sent.at(-1).templateName, 'x2_addon_paid_pack');
  assert.deepEqual(t.sent.at(-1).bodyParams, ['14.2.2027']);
  // The one-time add-on template is not approved yet: Diva gets the ready text.
  const held = await t.push('x2_addon_paid', { lead, params: { addon: 'סקיצה נוספת' } });
  assert.equal(held.body.status, 'held');
  // Outside the window a third sketch's link is the approved x2_addon_pay, without buttons.
  const u = world({ approved: 'x2_addon_pay' });
  await u.push('x2_addon_pay', { lead, params: { addon: 'סקיצה נוספת', addon_key: 'extra_sketch', price: 99, link: 'https://p/z' } });
  assert.equal(u.sent.at(-1).templateName, 'x2_addon_pay');
  assert.deepEqual(u.sent.at(-1).bodyParams, ['דיוה', 'סקיצה נוספת', 'https://p/z', '99']);
  assert.deepEqual(u.sent.at(-1).buttonParams, []);
});

test('the change is on the site: "עלה לאתר" with the link (Diva 16.12)', async () => {
  const w = world({ lastInbound: new Date(T0 - HOUR).toISOString() });
  await w.push('x2_change_live');
  assert.match(w.sent.at(-1).text, /השינוי "החלפת תמונה" עלה לאתר: https:\/\/example\.com/);
});

test('the extra sketch paid (addon_key): the direction question, and the chat marks it so the answer goes to Booster', async () => {
  const lead = { status: 'x2_sketches' };
  const w = world({ lastInbound: new Date(T0 - HOUR).toISOString() });
  const r = await w.push('x2_addon_paid', { lead, params: { addon: 'סקיצה נוספת', addon_key: 'extra_sketch' } });
  assert.equal(r.body.status, 'sent');
  assert.match(w.sent[0].text, /^התשלום התקבל, תודה! מה תרצו לראות בסקיצה השלישית\?/); // [חדש 35]
  assert.deepEqual(w.sent[0].buttons?.map((b) => b.title), ['להתחיל בלי הערות']);
  assert.deepEqual(w.directions, [{ businessId: BIZ, to: TO, text: w.sent[0].text, waMessageId: r.body.wa_message_id }]);
  // Other add-ons: no question, no mark.
  await w.push('x2_addon_paid', { lead, params: { addon: 'בלוג', addon_key: 'blog' } });
  assert.equal(w.directions.length, 1);
  // Outside the window no approved template asks for the direction: held for Diva with the question, still marked.
  const t = world({ approved: 'x2_addon_paid' });
  const held = await t.push('x2_addon_paid', { lead, params: { addon: 'סקיצה נוספת', addon_key: 'extra_sketch' } });
  assert.deepEqual([held.body.status, held.body.reason], ['held', 'template_not_approved']);
  assert.equal(t.sent.length, 0);
  assert.match(t.notes[0], /מה תרצו לראות בסקיצה השלישית/);
  assert.equal(t.directions.length, 1);
  assert.equal(t.directions[0].waMessageId, null);
});

test('the third sketch is ready: three links and "סקיצה 1" · "סקיצה 2" · "סקיצה 3"; outside the window held for Diva until approved', async () => {
  const w = world({ lastInbound: new Date(T0 - 2 * HOUR).toISOString() });
  const r = await w.push('x2_sketch3_ready');
  assert.deepEqual([r.body.status, r.body.channel], ['sent', 'text']);
  assert.match(w.sent[0].text, /\nסקיצה 1: https:\/\/s-a7k2q9\.divdev\.co\/variation-1\nסקיצה 2: https:\/\/s-a7k2q9\.divdev\.co\/variation-2\nסקיצה 3: https:\/\/s-a7k2q9\.divdev\.co\/variation-3\n/);
  assert.deepEqual(w.sent[0].buttons.map((b) => [b.id, b.title]), [['x2s:1', 'סקיצה 1'], ['x2s:2', 'סקיצה 2'], ['x2s:3', 'סקיצה 3']]);
  assert.equal((await w.push('x2_sketch3_ready', { params: { business: 'סטודיו בדיקה' } })).body.status !== 'sent', true, 'no url, nothing sent');

  const held = world({ lastInbound: new Date(T0 - 30 * HOUR).toISOString() });
  const h = await held.push('x2_sketch3_ready');
  assert.deepEqual([h.body.status, h.body.reason], ['held', 'template_not_approved']);
  assert.equal(held.sent.length, 0);
  assert.match(held.notes[0], /variation-3/);

  const ok = world({ lastInbound: new Date(T0 - 30 * HOUR).toISOString(), approved: 'x2_sketch3_ready' });
  await ok.push('x2_sketch3_ready');
  assert.equal(ok.sent[0].templateName, 'x2_sketch3_ready');
  assert.equal(ok.sent[0].bodyParams.length, 4);
});

// ── Spec row 9: a message that did not reach the lead → one line to Diva ──
test('send failed: the row failed, one line to Diva with the text; Booster\'s retry of the event adds no line', async () => {
  const f = world({ lastInbound: new Date(T0 - HOUR).toISOString(), sendOk: false });
  await f.push('x2_paid', { id: 'sf1' });
  assert.equal(f.notes.length, 1);
  assert.match(f.notes[0], /^📭 ליזי · ההודעה \("התשלום התקבל"\) לדיוה \(0528250088\) לא נמסרה בוואטסאפ/);
  assert.ok(f.notes[0].includes(texts.X2_FREE_TEXT.x2_paid({ name: 'דיוה', ...PARAMS.x2_paid })));
  await f.push('x2_paid', { id: 'sf1' });
  assert.equal(f.notes.length, 1);
});

test('WhatsApp reports a sent message failed: the row failed with the code, one line; again or unknown id: nothing', async () => {
  const w = world({ lastInbound: new Date(T0 - HOUR).toISOString() });
  const r = await w.push('x2_sketches_ready', { id: 'st1' });
  const id = r.body.wa_message_id;
  const a = await ob.noteDeliveryFailed({ waMessageId: id, code: 131026 });
  assert.deepEqual(a, { noted: true, eventId: 'st1' });
  assert.equal(w.rows.get('st1').status, 'failed');
  assert.equal(w.rows.get('st1').reason, 'wa_failed:131026');
  assert.equal(w.notes.length, 1);
  assert.match(w.notes[0], /^📭 ליזי · ההודעה \("הסקיצות מוכנות"\) ל0528250088 לא נמסרה בוואטסאפ\. כדאי לשלוח לו בעצמך\.$/);
  assert.deepEqual(await ob.noteDeliveryFailed({ waMessageId: id, code: 131026 }), { noted: false });
  assert.deepEqual(await ob.noteDeliveryFailed({ waMessageId: 'wamid.other' }), { noted: false });
  assert.equal(w.notes.length, 1);
});

test('WhatsApp failure while Lizi does not send express messages: nothing read, nothing noted', async () => {
  const w = world({ on: false });
  assert.deepEqual(await ob.noteDeliveryFailed({ waMessageId: 'wamid.1' }), { noted: false });
  assert.equal(w.notes.length, 0);
});

test('statuses webhook: only failed entries with an id reach the log, with their error code', async () => {
  const wh = await import('../lib/wa-webhook.js');
  const value = { statuses: [
    { id: 'wamid.a', status: 'delivered' },
    { id: 'wamid.b', status: 'failed', errors: [{ code: 131047, title: 'Re-engagement message' }] },
    { status: 'failed' },
  ] };
  assert.equal(wh.classifyMetaPayload({ entry: [{ changes: [{ value }] }] }).kind, 'ignore');
  const seen = [];
  await wh.handleFailedStatuses(value, async (f) => { seen.push(f); });
  assert.deepEqual(seen, [{ waMessageId: 'wamid.b', code: 131047 }]);
  await wh.handleFailedStatuses({ messages: [{ id: 'x', type: 'text' }] }, async () => { throw new Error('not called'); });
  await wh.handleFailedStatuses(value, async () => { throw new Error('db down'); }); // logged, never thrown
  await wh.handleFailedStatuses({ statuses: 'bad' }, async () => { throw new Error('not called'); });
});
