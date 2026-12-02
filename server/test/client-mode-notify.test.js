// Lizi's messages to Diva go through Booster (decisions 06.11 §7): one kind per
// message, Telegram when Booster does not take it, Telegram only while the
// switch LIZI_BOOSTER_NOTIFY is off.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const notify = await import('../lib/client-mode/notify.js');
const { notifyBooster } = await import('../lib/booster-client.js');
const { makePortalTools } = await import('../lib/client-mode/portal-tools.js');
const shadow = await import('../lib/client-mode/shadow.js');
const updates = await import('../lib/client-mode/updates.js');

const ON = { LIZI_BOOSTER_NOTIFY: 'on' };
const env = { BOT_SECRET: 's3cret', PORTAL_URL: 'https://portal.test' };

// Booster as the bot sees it: took it, or refused / was down.
function wire({ boosterOk = true, switchEnv = ON } = {}) {
  const booster = [];
  const telegrams = [];
  const sendTelegram = async (t) => { telegrams.push(t); return true; };
  notify._setDepsForTest({
    env: switchEnv,
    postBooster: async (m) => { booster.push(m); return boosterOk ? { ok: true } : { ok: false, error: 'http_500' }; },
  });
  return { booster, telegrams, sendTelegram };
}

const portalWith = (requests) => async (url, init) => {
  const path = new URL(url).pathname;
  if (init.method === 'GET') return new Response(JSON.stringify({ sites: [], requests }));
  return new Response(JSON.stringify(path.endsWith('/note') ? { ok: true, event_id: 'e1' } : { ok: true }));
};

test.afterEach(() => notify._setDepsForTest({}));

// ── the switch and the fallback ─────────────────────────────────────────────

test('switch off (the default): Telegram only, Booster never called', async () => {
  const w = wire({ switchEnv: {} });
  assert.equal(await notify.notifyDiva({ kind: notify.KIND.question, text: 'שאלה' }, { sendTelegram: w.sendTelegram }), true);
  assert.deepEqual(w.booster, []);
  assert.deepEqual(w.telegrams, ['שאלה']);
  assert.equal(notify.boosterOn({}), false);
  assert.equal(notify.boosterOn({ LIZI_BOOSTER_NOTIFY: 'off' }), false);
});

test('switch on, Booster took it: no Telegram', async () => {
  const w = wire();
  assert.equal(await notify.notifyDiva({ kind: notify.KIND.urgent, text: 'האתר לא עולה', client: 'מיכל' }, { sendTelegram: w.sendTelegram }), true);
  assert.deepEqual(w.booster, [{ kind: 'lizi_urgent', text: 'האתר לא עולה', client: 'מיכל', url: null }]);
  assert.deepEqual(w.telegrams, []);
});

test('switch on, Booster refused or is down: the same message in Telegram', async () => {
  const w = wire({ boosterOk: false });
  await notify.notifyDiva({ kind: notify.KIND.draft, text: 'בלי קישורים', telegram: 'עם קישורים' }, { sendTelegram: w.sendTelegram });
  assert.equal(w.booster.length, 1);
  assert.deepEqual(w.telegrams, ['עם קישורים']);
});

test('notifyBooster: the contract, and never throws', async () => {
  const real = globalThis.fetch;
  process.env.BOOSTER_BOT_LOOKUP_SECRET = 'lookup';
  try {
    let seen;
    globalThis.fetch = async (url, init) => { seen = { url, init }; return new Response(JSON.stringify({ ok: true, sent: true })); };
    assert.deepEqual(await notifyBooster({ kind: 'lizi_daily', text: 'סיכום' }), { ok: true });
    assert.match(seen.url, /\/api\/bot\/notify$/);
    assert.equal(seen.init.headers.Authorization, 'Bearer lookup');
    assert.deepEqual(JSON.parse(seen.init.body), { kind: 'lizi_daily', text: 'סיכום' });

    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'bad_url' }), { status: 400 });
    assert.deepEqual(await notifyBooster({ kind: 'lizi_draft', text: 'x', url: 'https://evil.test' }), { ok: false, error: 'bad_url' });
    globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
    assert.deepEqual(await notifyBooster({ kind: 'lizi_daily', text: 'x' }), { ok: false, error: 'network' });
  } finally {
    globalThis.fetch = real;
  }
});

// ── each kind ───────────────────────────────────────────────────────────────

test('ask_diva: wants Diva → contact, urgent → urgent, anything else → question', async () => {
  const w = wire();
  const tools = makePortalTools({ phone: '0528250088', clientRef: 'c-1', who: 'מיכל', sendTelegram: w.sendTelegram, env });
  assert.deepEqual(await tools.ask_diva({ reason: 'wants_diva', summary: 'הצעה' }), { ok: true });
  await tools.ask_diva({ reason: 'urgent', summary: 'האתר לא עולה' });
  await tools.ask_diva({ reason: 'price', summary: 'כמה עולה עמוד' });
  assert.deepEqual(w.booster.map((b) => b.kind), ['lizi_contact', 'lizi_urgent', 'lizi_question']);
  assert.ok(w.booster.every((b) => b.client === 'מיכל'));
  assert.match(w.booster[0].text, /מחכה שתיצרי.*לגבי: הצעה/);
  assert.deepEqual(w.telegrams, []);
});

test('an addition to a request in work → addition; a new one, a ready one → nothing', async () => {
  const w = wire();
  const requests = [
    { id: 'w1', title: 'טופס', status: 'in_work' }, { id: 'w2', title: 'באנר', status: 'returned' },
    { id: 'n1', title: 'חדש', status: 'new' }, { id: 'd1', title: 'מוכן', status: 'ready' },
  ];
  const tools = makePortalTools({ phone: '0528250088', clientRef: 'c-1', who: 'מיכל', sendTelegram: w.sendTelegram, fetchFn: portalWith(requests), env });
  for (const id of ['w1', 'w2', 'n1', 'd1']) assert.equal((await tools.add_to_request({ request_id: id, text: 'גם כפתור' })).ok, true);
  assert.deepEqual(w.booster.map((b) => b.kind), ['lizi_addition', 'lizi_addition']);
  assert.match(w.booster[0].text, /"טופס" שכבר בעבודה:\nגם כפתור/);
  assert.match(w.booster[1].text, /"באנר"/);
});

test('addition: switch off → in Telegram; the status read fails → the note still goes, no notice', async () => {
  const w = wire({ switchEnv: {} });
  const tools = makePortalTools({ phone: '0528250088', clientRef: 'c-1', sendTelegram: w.sendTelegram, fetchFn: portalWith([{ id: 'w1', title: 'טופס', status: 'in_work' }]), env });
  await tools.add_to_request({ request_id: 'w1', text: 'עוד' });
  assert.equal(w.telegrams.length, 1);

  const broken = async (url, init) => (init.method === 'GET' ? new Response('{}', { status: 500 }) : new Response('{"ok":true}'));
  const t2 = makePortalTools({ phone: '0528250088', clientRef: 'c-1', sendTelegram: w.sendTelegram, fetchFn: broken, env });
  assert.equal((await t2.add_to_request({ request_id: 'w1', text: 'עוד' })).ok, true);
  assert.equal(w.telegrams.length, 1);
});

function shadowStore() {
  const s = {
    drafts: [],
    async supersedePending() {},
    async insertDraft(row) { s.drafts.push(row); return { id: 1 }; },
    async summaryBusinesses() { return [{ business_id: 'b1', client_shadow: false }]; },
    async activitySince() { return { inbound: 3, drafts: [], requests: 1 }; },
    async recentDecided() { return []; },
  };
  return s;
}

test('a shadow-week draft → draft, opening the send page; Telegram fallback keeps the three links', async () => {
  const w = wire();
  shadow._setDbForTest(shadowStore());
  shadow._setDepsForTest({ sendTelegram: w.sendTelegram });
  const token = await shadow.createDraft({ businessId: 'b1', sessionId: '972528250088', message: 'אפשר לשנות כותרת?', draft: 'בטח', who: 'מיכל' });
  const [b] = w.booster;
  assert.equal(b.kind, 'lizi_draft');
  assert.equal(b.url, shadow.draftUrl(token, 'send'));
  assert.match(b.url, /^https:\/\/wagent\.divdev\.co\/client-draft\//);
  assert.doesNotMatch(b.text, /client-draft/);
  assert.match(b.text, /אפשר לשנות כותרת\?[\s\S]*בטח/);

  const down = wire({ boosterOk: false });
  shadow._setDepsForTest({ sendTelegram: down.sendTelegram });
  const t2 = await shadow.createDraft({ businessId: 'b1', sessionId: '972528250088', message: 'שאלה', draft: 'תשובה', who: 'מיכל' });
  assert.equal(down.telegrams.length, 1);
  for (const a of ['send', 'edit', 'mine']) assert.ok(down.telegrams[0].includes(shadow.draftUrl(t2, a)));
});

test('the daily summary → daily', async () => {
  const w = wire();
  shadow._setDbForTest(shadowStore());
  shadow._setDepsForTest({ sendTelegram: w.sendTelegram });
  assert.equal(await shadow.runDailySummary(new Date('2026-11-06T17:00:00Z')), 1);
  assert.deepEqual(w.booster.map((b) => b.kind), ['lizi_daily']);
  assert.match(w.booster[0].text, /סיכום היום/);
});

test('the send page of a draft offers edit and "I\'ll answer" too', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../routes/client-drafts.js', import.meta.url), 'utf8');
  const sendPage = src.slice(src.indexOf("action === 'send'"));
  assert.match(sendPage, /\/edit">לערוך קודם/);
  assert.match(sendPage, /\/mine">אני אענה בעצמי/);
});

test('status updates: what Diva has to handle → question', async () => {
  const w = wire();
  const outs = [];
  updates._setDbForTest({ async saveOut(r) { outs.push(r); }, async claimNotice() { return true; } });
  updates._setDepsForTest({
    sendTelegram: w.sendTelegram, standdown: async () => false,
    send: async () => ({ messages: [{ id: 'wamid.U' }] }), sendTemplate: async () => ({}), sendButtons: async () => ({}),
    tools: () => ({ client_decision: async () => ({ ok: false, error: 'not_ready' }) }),
  });
  const contact = { name: 'מיכל', clients: [{ client_ref: 'c-1' }] };
  assert.equal(await updates.recordFix({ businessId: 'b1', from: '972528250088', contact, requestId: 'req-1', note: 'הלוגו קטן' }), 'failed');
  assert.deepEqual(w.booster.map((b) => b.kind), ['lizi_question']);
  assert.match(w.booster[0].text, /not_ready[\s\S]*הלוגו קטן/);
  assert.deepEqual(w.telegrams, []);
  updates._setDepsForTest({});
});
