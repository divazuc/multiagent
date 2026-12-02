// Client-mode status updates (spec 2026-11-05 §6.6, stage 6): inside 24h of the
// client's last message plain text, outside a template (held for Diva until the
// templates are approved); a notice is never sent twice; standdown waits;
// one reminder after 3 business days on an unanswered 'ready'.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const u = await import('../lib/client-mode/updates.js');

const BIZ = 'biz-client';
const TO = '972528250088';
const HOUR = 3600 * 1000;
// Wednesday 11.11.2026, 10:00 Jerusalem (UTC+2).
const WED_10 = Date.parse('2026-11-11T08:00:00Z');

function fakeStore({ lastIn = null } = {}) {
  const s = {
    notices: new Map(), outs: [], lastIn,
    async clientModeBusinesses() { return [BIZ]; },
    async lastInbound() { return s.lastIn ? { business_id: BIZ, created_at: s.lastIn } : null; },
    async claimNotice(row) {
      if (s.notices.has(row.notice_id)) return false;
      s.notices.set(row.notice_id, { ...row }); return true;
    },
    async getNotice(id) { return s.notices.get(id) ?? null; },
    async reclaimFailed(id, attempts) {
      const n = s.notices.get(id);
      if (n?.status !== 'failed' || n.attempts !== attempts) return false;
      Object.assign(n, { status: 'sending', attempts: attempts + 1 }); return true;
    },
    async markNotice(id, patch) { Object.assign(s.notices.get(id), patch); },
    async reminderCandidates() {
      return [...s.notices.values()].filter((n) => n.kind === 'ready' && n.status === 'sent' && !n.reminded_at);
    },
    async hasLaterNotice(requestId, createdAt) {
      return [...s.notices.values()].some((n) => n.request_id === requestId && n.created_at > createdAt);
    },
    async claimReminder(id, at) {
      const n = s.notices.get(id);
      if (n.reminded_at) return false;
      n.reminded_at = at; return true;
    },
    async tapAfterReady(requestId, kind) {
      const rows = [...s.notices.values()].filter((n) => n.request_id === requestId);
      const ready = rows.filter((n) => n.kind === 'ready').map((n) => n.created_at).sort().at(-1);
      return rows.some((n) => n.kind === kind && String(n.notice_id).startsWith('tap:') && (!ready || n.created_at > ready));
    },
    async saveOut(row) { s.outs.push(row); },
  };
  return s;
}

function fakeIo({ fail = false, stood = false } = {}) {
  const io = {
    texts: [], templates: [], telegrams: [], stood,
    async sendText(m) { if (fail) return undefined; io.texts.push(m); return { messages: [{ id: `wamid.t${io.texts.length}` }] }; },
    async sendButtons(m) { if (fail) return undefined; io.texts.push(m); return { messages: [{ id: `wamid.b${io.texts.length}` }] }; },
    async sendTemplate(m) { if (fail) return undefined; io.templates.push(m); return { messages: [{ id: `wamid.p${io.templates.length}` }] }; },
    async sendTelegram(t) { io.telegrams.push(t); return true; },
    async standdown() { return io.stood; },
  };
  return io;
}

const notice = (id, status, extra = {}) => ({
  id, request_id: 'req-1', client_ref: 'c-1', status, title: 'החלפת תמונה בדף הבית',
  billed_hours: null, track_url: 'https://portal.divdev.co/t/abc', contact: { name: 'מיכל כהן', phone: '0528250088' }, ...extra,
});

test.afterEach(() => { u._setDepsForTest(null); u._setDbForTest(null); });

test('window: inside 24h is open, outside (or never wrote) is closed', () => {
  assert.equal(u.inWindow(new Date(WED_10 - 2 * HOUR).toISOString(), WED_10), true);
  assert.equal(u.inWindow(new Date(WED_10 - 23.95 * HOUR).toISOString(), WED_10), false); // safety margin
  assert.equal(u.inWindow(new Date(WED_10 - 30 * HOUR).toISOString(), WED_10), false);
  assert.equal(u.inWindow(null, WED_10), false);
});

test('phone: the portal 05… number becomes the WhatsApp session number', () => {
  assert.equal(u.waPhone('0528250088'), TO);
  assert.equal(u.waPhone('+972-52-825-0088'), TO);
  assert.equal(u.waPhone('abc'), null);
});

test('in the window: plain text with the title, hours on ready and the link', async () => {
  const store = fakeStore({ lastIn: new Date(WED_10 - HOUR).toISOString() });
  const io = fakeIo();
  const r = await u.deliver(notice('n1', 'ready', { billed_hours: 1.5 }), { store, io, businesses: [BIZ], now: WED_10 });
  assert.equal(r, 'done');
  assert.equal(io.texts.length, 1);
  assert.equal(io.templates.length, 0);
  assert.equal(io.texts[0].to, TO);
  assert.match(io.texts[0].text, /היי מיכל/);
  assert.match(io.texts[0].text, /מוכנה/);
  assert.match(io.texts[0].text, /1\.5 שעות/);
  assert.match(io.texts[0].text, /portal\.divdev\.co\/t\/abc/);
  assert.match(io.texts[0].text, /יש אישור לסגור את הבקשה\?$/);
  assert.deepEqual(io.texts[0].buttons, [
    { id: 'close:yes:req-1', title: 'כן, מאושר' }, { id: 'close:fix:req-1', title: 'עוד לא, צריך תיקונים' },
  ]);
  assert.equal(store.notices.get('n1').status, 'sent');
  assert.equal(store.notices.get('n1').channel, 'text');
  assert.equal(store.outs[0].request_id, 'req-1');
});

test('outside the window: the utility template with title and link', async () => {
  u._setDepsForTest({ templatesOn: true });
  const store = fakeStore({ lastIn: new Date(WED_10 - 48 * HOUR).toISOString() });
  const io = fakeIo();
  await u.deliver(notice('n1', 'in_work'), { store, io, businesses: [BIZ], now: WED_10 });
  assert.equal(io.texts.length, 0);
  assert.deepEqual(io.templates[0].bodyParams, ['החלפת תמונה בדף הבית', 'https://portal.divdev.co/t/abc']);
  assert.equal(io.templates[0].templateName, 'request_in_work');
  assert.equal(io.templates[0].buttonPayloads, undefined); // buttons only on the closing question
  assert.equal(store.notices.get('n1').channel, 'template');
});

test('outside the window before the templates are approved: nothing to the client, the text to Diva', async () => {
  u._setDepsForTest({ templatesOn: false });
  const store = fakeStore();
  const io = fakeIo();
  const r = await u.deliver(notice('n1', 'ready'), { store, io, businesses: [BIZ], now: WED_10 });
  assert.equal(r, 'done');
  assert.equal(io.texts.length + io.templates.length, 0);
  assert.equal(io.telegrams.length, 1);
  assert.match(io.telegrams[0], /מוכנה/);
  assert.equal(store.notices.get('n1').status, 'held');
});

test('approved outside the window has no template: skipped, nothing sent', async () => {
  u._setDepsForTest({ templatesOn: true });
  const store = fakeStore();
  const io = fakeIo();
  assert.equal(await u.deliver(notice('n1', 'approved'), { store, io, businesses: [BIZ], now: WED_10 }), 'done');
  assert.equal(io.templates.length + io.texts.length, 0);
  assert.equal(store.notices.get('n1').status, 'skipped');
});

test('dedupe: the same notice twice (ack lost, crash mid-send) is sent once', async () => {
  const store = fakeStore({ lastIn: new Date(WED_10 - HOUR).toISOString() });
  const io = fakeIo();
  const n = notice('n1', 'in_work');
  await u.deliver(n, { store, io, businesses: [BIZ], now: WED_10 });
  assert.equal(await u.deliver(n, { store, io, businesses: [BIZ], now: WED_10 + 1000 }), 'done');
  assert.equal(io.texts.length, 1);
  store.notices.set('n2', { notice_id: 'n2', status: 'sending', attempts: 1 }); // crashed mid-send
  assert.equal(await u.deliver(notice('n2', 'ready'), { store, io, businesses: [BIZ], now: WED_10 }), 'done');
  assert.equal(io.texts.length, 1);
});

test('dedupe: only the newest notice of a request in a batch is told', () => {
  const { latest, stale } = u.latestPerRequest([
    notice('a', 'in_work'), notice('b', 'in_work', { request_id: 'req-2' }), notice('c', 'ready'),
  ]);
  assert.deepEqual(latest.map((x) => x.id).sort(), ['b', 'c']);
  assert.deepEqual(stale.map((x) => x.id), ['a']);
});

test('a failed send is retried, at most 3 times, then Diva is told', async () => {
  const store = fakeStore({ lastIn: new Date(WED_10 - HOUR).toISOString() });
  const io = fakeIo({ fail: true });
  const n = notice('n1', 'in_work');
  assert.equal(await u.deliver(n, { store, io, businesses: [BIZ], now: WED_10 }), 'retry');
  assert.equal(await u.deliver(n, { store, io, businesses: [BIZ], now: WED_10 }), 'retry');
  assert.equal(await u.deliver(n, { store, io, businesses: [BIZ], now: WED_10 }), 'done');
  assert.equal(store.notices.get('n1').attempts, 3);
  assert.equal(io.telegrams.length, 1);
  assert.equal(await u.deliver(n, { store, io, businesses: [BIZ], now: WED_10 }), 'done'); // no 4th try
});

test('standdown: nothing is sent and the notice stays in the portal queue', async () => {
  const store = fakeStore({ lastIn: new Date(WED_10 - HOUR).toISOString() });
  const io = fakeIo({ stood: true });
  assert.equal(await u.deliver(notice('n1', 'ready'), { store, io, businesses: [BIZ], now: WED_10 }), 'retry');
  assert.equal(io.texts.length, 0);
  assert.equal(store.notices.size, 0);
});

test('business days: Fri and Sat do not count; Thu ready → reminder from Tue', () => {
  const thu = Date.parse('2026-11-05T10:00:00Z');
  assert.equal(u.businessDaysSince(thu, Date.parse('2026-11-08T08:00:00Z')), 1); // Sun
  assert.equal(u.businessDaysSince(thu, Date.parse('2026-11-10T08:00:00Z')), 3); // Tue
  assert.equal(u.isWorkingTime(Date.parse('2026-11-07T08:00:00Z')), false); // Saturday
  assert.equal(u.isWorkingTime(Date.parse('2026-11-11T19:00:00Z')), false); // Wed 21:00
  assert.equal(u.isWorkingTime(WED_10), true);
});

async function readySentOn(store, io, sentMs) {
  store.lastIn = new Date(sentMs - HOUR).toISOString();
  await u.deliver(notice('n1', 'ready'), { store, io, businesses: [BIZ], now: sentMs });
  store.notices.get('n1').sent_at = new Date(sentMs).toISOString();
}

test('reminder: once after 3 business days on an unanswered ready', async () => {
  u._setDepsForTest({ templatesOn: true });
  const store = fakeStore();
  const io = fakeIo();
  await readySentOn(store, io, Date.parse('2026-11-05T10:00:00Z')); // Thursday
  assert.equal(await u.sendReminders({ store, io, businesses: [BIZ], now: Date.parse('2026-11-09T08:00:00Z') }), 0); // Mon: 2
  assert.equal(await u.sendReminders({ store, io, businesses: [BIZ], now: Date.parse('2026-11-10T08:00:00Z') }), 1); // Tue: 3
  assert.equal(io.templates.at(-1).templateName, 'request_reminder'); // the window closed long ago
  assert.deepEqual(io.templates.at(-1).buttonPayloads, ['close:yes:req-1', 'close:fix:req-1']);
  assert.equal(await u.sendReminders({ store, io, businesses: [BIZ], now: Date.parse('2026-11-11T08:00:00Z') }), 0); // never twice
});

test('reminder: none when the client wrote since, or the request moved on', async () => {
  u._setDepsForTest({ templatesOn: true });
  const store = fakeStore();
  const io = fakeIo();
  const sent = Date.parse('2026-11-05T10:00:00Z');
  await readySentOn(store, io, sent);
  store.lastIn = new Date(sent + 2 * HOUR).toISOString();
  assert.equal(await u.sendReminders({ store, io, businesses: [BIZ], now: WED_10 }), 0);
  store.lastIn = null;
  await store.claimNotice({ notice_id: 'n2', request_id: 'req-1', kind: 'approved', status: 'sent', created_at: new Date(sent + HOUR).toISOString() });
  assert.equal(await u.sendReminders({ store, io, businesses: [BIZ], now: WED_10 }), 0);
});

test('poll: acks what was handled, keeps a stood-down notice, sends nothing twice', async () => {
  const store = fakeStore({ lastIn: new Date(WED_10 - HOUR).toISOString() });
  const io = fakeIo();
  const acks = [];
  let queue = [notice('a', 'in_work'), notice('b', 'ready')];
  u._setDbForTest(store);
  u._setDepsForTest({
    send: io.sendText, sendTemplate: io.sendTemplate, sendButtons: io.sendButtons, sendTelegram: io.sendTelegram, standdown: io.standdown,
    now: () => WED_10,
    async portal(method, path, body) {
      if (method === 'GET') return { updates: queue };
      acks.push(...body.ids); queue = queue.filter((x) => !body.ids.includes(x.id));
      return { ok: true };
    },
  });
  const r = await u.pollUpdates();
  assert.deepEqual(acks.sort(), ['a', 'b']);
  assert.equal(r.told, 1);
  assert.equal(io.texts.length, 1);
  assert.match(io.texts[0].text, /מוכנה/);
  queue = [notice('b', 'ready')]; // the ack was lost on the portal side
  await u.pollUpdates();
  assert.equal(io.texts.length, 1);
});

test('templates: Diva\'s wording, Lizi in first person, buttons fit WhatsApp (20 characters)', () => {
  for (const t of Object.values(u.TEMPLATES)) assert.ok(t.startsWith('היי, כאן ליזי, העוזרת של דיוה.\n'));
  assert.ok(u.TEMPLATES.request_done.endsWith('יש אישור לסגור את הבקשה?'));
  assert.ok(u.TEMPLATES.request_reminder.includes('\nרציתי להזכיר שהבקשה שלך "{{1}}" מוכנה ומחכה לאישור שלך.\n'));
  assert.ok(u.CLOSE_BUTTONS.every((b) => b.title.length <= 20));
  assert.equal(u.updateText('in_work', notice('x', 'in_work')).includes('יש אישור'), false);
});

test('tap: reads the id inside the window and the template payload outside it', () => {
  assert.deepEqual(u.closeTap({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'close:yes:req-1', title: 'כן, מאושר' } } }), { answer: 'yes', requestId: 'req-1' });
  assert.deepEqual(u.closeTap({ type: 'button', button: { payload: 'close:fix:req-9', text: 'עוד לא, צריך תיקונים' } }), { answer: 'fix', requestId: 'req-9' });
  assert.equal(u.closeTap({ type: 'button', button: { payload: 'something else' } }), null);
  assert.equal(u.closeTap({ type: 'text', text: { body: 'close:yes:req-1' } }), null);
});

function tapDeps(io, decisions, result = { ok: true }) {
  return {
    send: io.sendText, sendTemplate: io.sendTemplate, sendButtons: io.sendButtons, sendTelegram: io.sendTelegram, standdown: io.standdown,
    now: () => WED_10,
    tools: ({ clientRef }) => ({ async client_decision(d) { decisions.push({ clientRef, ...d }); return result; } }),
  };
}
const CONTACT = { name: 'מיכל', clients: [{ client_ref: 'c-1' }] };

test('tap "כן, מאושר": the request is approved and the portal\'s "closed" is not told again', async () => {
  const store = fakeStore({ lastIn: new Date(WED_10 - HOUR).toISOString() });
  const io = fakeIo();
  const decisions = [];
  u._setDbForTest(store);
  u._setDepsForTest(tapDeps(io, decisions));
  await u.deliver(notice('n1', 'ready'), { store, io, businesses: [BIZ], now: WED_10 - 1000 });
  assert.equal(await u.handleCloseTap({ businessId: BIZ, from: TO, contact: CONTACT, tap: { answer: 'yes', requestId: 'req-1' } }), 'approved');
  assert.deepEqual(decisions, [{ clientRef: 'c-1', request_id: 'req-1', decision: 'approve' }]);
  assert.match(io.texts.at(-1).text, /סגרתי את הבקשה/);
  const before = io.texts.length;
  await u.deliver(notice('n2', 'approved'), { store, io, businesses: [BIZ], now: WED_10 + 1000 });
  assert.equal(io.texts.length, before);
  assert.equal(store.notices.get('n2').status, 'skipped');
});

test('tap "עוד לא, צריך תיקונים": Lizi asks what to fix, the next message is the fix', async () => {
  const store = fakeStore({ lastIn: new Date(WED_10 - HOUR).toISOString() });
  const io = fakeIo();
  const decisions = [];
  u._setDbForTest(store);
  u._setDepsForTest(tapDeps(io, decisions));
  assert.equal(await u.handleCloseTap({ businessId: BIZ, from: TO, contact: CONTACT, tap: { answer: 'fix', requestId: 'req-1' } }), 'asked');
  assert.equal(io.texts.at(-1).text, u.FIX_QUESTION);
  assert.equal(io.texts.at(-1).buttons, undefined); // no buttons outside the closing question
  assert.equal(store.outs.at(-1).message_type, u.FIX_TYPE);
  assert.equal(decisions.length, 0);
  assert.equal(await u.recordFix({ businessId: BIZ, from: TO, contact: CONTACT, requestId: 'req-1', note: 'הלוגו קטן מדי' }), 'returned');
  assert.deepEqual(decisions, [{ clientRef: 'c-1', request_id: 'req-1', decision: 'return', note: 'הלוגו קטן מדי' }]);
  assert.match(io.texts.at(-1).text, /רשמתי את התיקונים/);
});

test('tap: a decision the portal refused goes to Diva, the client gets a holding answer', async () => {
  const store = fakeStore();
  const io = fakeIo();
  u._setDbForTest(store);
  u._setDepsForTest(tapDeps(io, [], { ok: false, error: 'not_ready' }));
  assert.equal(await u.handleCloseTap({ businessId: BIZ, from: TO, contact: CONTACT, tap: { answer: 'yes', requestId: 'req-1' } }), 'failed');
  assert.match(io.telegrams[0], /not_ready/);
  assert.match(io.texts.at(-1).text, /אני בודקת/);
});

test('request_delay: Diva\'s exact wording, no buttons, filled from title and due date', () => {
  assert.equal(u.TEMPLATES.request_delay,
    'היי, כאן ליזי, העוזרת של דיוה.\nהבקשה שלך "{{1}}" מורכבת מהרגיל, והיא צפויה להסתיים עד {{2}}.\nאעדכן אותך כשהיא מוכנה.');
  const t = u.delayTemplate({ title: 'החלפת תמונה', due: 'יום א׳ 10.11 ב-12:00' });
  assert.equal(t.name, 'request_delay');
  assert.deepEqual(t.params, ['החלפת תמונה', 'יום א׳ 10.11 ב-12:00']);
  assert.ok(t.text.includes('"החלפת תמונה" מורכבת מהרגיל, והיא צפויה להסתיים עד יום א׳ 10.11 ב-12:00.'));
});

test('sendDelayNotice: sends the template without buttons; refuses a missing date', async () => {
  const sent = [];
  const io = { async sendTemplate(m) { sent.push(m); return { messages: [{ id: 'wamid.d1' }] }; } };
  const r = await u.sendDelayNotice({ to: '972528250088', businessId: 'b1', title: 'דף נחיתה', due: 'יום ב׳ 11.11 ב-10:00' }, io);
  assert.equal(r.sent, true);
  assert.equal(r.id, 'wamid.d1');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].templateName, 'request_delay');
  assert.equal(sent[0].langCode, 'he');
  assert.deepEqual(sent[0].bodyParams, ['דף נחיתה', 'יום ב׳ 11.11 ב-10:00']);
  assert.equal('buttonPayloads' in sent[0], false);
  assert.deepEqual(await u.sendDelayNotice({ to: 'x', title: 't', due: 'd' }, { sendTemplate: async () => undefined }).then((x) => x.sent), false);
  await assert.rejects(u.sendDelayNotice({ to: 'x', title: 't', due: ' ' }, io), /due date/);
});

test('submit script: with a name it posts only that template', async () => {
  const { createServer } = await import('node:http');
  const { fileURLToPath } = await import('node:url');
  const posts = [];
  const srv = createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => { posts.push(JSON.parse(b)); res.setHeader('content-type', 'application/json'); res.end('{"id":"1","status":"PENDING"}'); });
  });
  await new Promise((r) => srv.listen(0, r));
  const port = srv.address().port;
  const script = fileURLToPath(new URL('../scripts/create-client-status-templates.mjs', import.meta.url));
  const hook = `data:text/javascript,const f=globalThis.fetch;globalThis.fetch=(u,o)=>f(String(u).replace('https://graph.facebook.com','http://127.0.0.1:${port}'),o);`;
  const { spawn } = await import('node:child_process');
  const code = await new Promise((resolve) => {
    const p = spawn(process.execPath, ['--import', hook, script, 'WABA1', 'request_delay'], { env: { ...process.env, WHATSAPP_ACCESS_TOKEN: 't' }, stdio: 'ignore' });
    p.on('exit', resolve);
  });
  srv.close();
  assert.equal(code, 0);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].name, 'request_delay');
  assert.equal(posts[0].components.length, 1); // BODY only: no buttons
  assert.deepEqual(posts[0].components[0].example.body_text, [['החלפת תמונה בדף הבית', 'יום א׳ 10.11 ב-12:00']]);
});
