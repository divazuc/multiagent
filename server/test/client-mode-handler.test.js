// Client-mode turn (spec 2026-11-05 §6.2, stage 3): the ~30s quiet window, one
// answer per burst, the stand-down check, the stored reply, and the real portal
// tools (signed, scoped, statuses in the agent's words).
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const h = await import('../lib/client-mode/handler.js');
const { makePortalTools, matchSite, agentStatus } = await import('../lib/client-mode/portal-tools.js');

const BIZ = 'biz-1';
const FROM = '972528250088';
const contact = { clients: [{ client_ref: 'c-1', client_name: 'מיכל בע"מ', contact_name: 'מיכל' }] };
const at = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const inRow = (text, msAgo, extra = {}) => ({ direction: 'in', text, handled: 'client_mode', created_at: at(msAgo), ...extra });
const outRow = (text, msAgo) => ({ direction: 'out', sent_text: text, created_at: at(msAgo) });

function setup({ rows = [], standdown = false, quoted = null } = {}) {
  const saved = [];
  const sent = [];
  const agentCalls = [];
  h._setDbForTest({
    async recentRows() { return rows; },
    async requestOfSent(_b, waId) { return waId === 'wamid.OUT1' ? quoted : null; },
    async saveOut(row) { saved.push(row); },
  });
  h._setDepsForTest({
    quietMs: 20,
    standdown: async () => standdown,
    shadow: { isShadow: async () => false },
    send: async (m) => { sent.push(m); return { messages: [{ id: 'wamid.NEW' }] }; },
    sendTelegram: async () => true,
    tools: {},
    playbook: { voice: {} },
    agent: async (input) => { agentCalls.push(input); return { reply: 'קיבלתי 🙏', request_id: 'REQ-1' }; },
  });
  return { saved, sent, agentCalls };
}

test('splitTurn: the burst is the client messages after the last answer, inside 10 minutes', () => {
  const rows = [inRow('היי', 60_000 * 30), outRow('היי 🙂 מה צריך?', 60_000 * 29), inRow('ישן', 60_000 * 20), inRow('באנר', 5_000), inRow('ותמונה', 1_000, { media: [{ type: 'image' }] })];
  const { burst, history } = h.splitTurn(rows);
  assert.deepEqual(burst.map((r) => r.text), ['באנר', 'ותמונה']);
  assert.deepEqual(history, [{ role: 'user', content: 'היי' }, { role: 'assistant', content: 'היי 🙂 מה צריך?' }]);
  assert.deepEqual(h.splitTurn([...rows, outRow('קיבלתי', 0)]).burst, []);
});

test('one answer for a burst: each message resets the quiet window', async () => {
  const { sent, agentCalls } = setup({ rows: [inRow('באנר לדף הבית', 2_000), inRow('[תמונה]', 1_000)] });
  h.scheduleClientReply({ businessId: BIZ, from: FROM, contact, message: { id: 'm1' } });
  await new Promise((r) => setTimeout(r, 10));
  h.scheduleClientReply({ businessId: BIZ, from: FROM, contact, message: { id: 'm2' } });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(agentCalls.length, 1);
  assert.equal(agentCalls[0].message, 'באנר לדף הבית\n[תמונה]');
  assert.equal(sent.length, 1);
  assert.equal(h._pendingForTest().size, 0);
});

test('answerTurn: agent with history, quoted request, reply sent and stored with its request', async () => {
  const { sent, saved, agentCalls } = setup({ rows: [outRow('נפתחה ✅', 60_000), inRow('והנה הטקסט', 1_000)], quoted: 'REQ-9' });
  const reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact, quotedWaId: 'wamid.OUT1' });
  assert.equal(reply, 'קיבלתי 🙏');
  assert.equal(agentCalls[0].quoted_request_id, 'REQ-9');
  assert.deepEqual(agentCalls[0].history, [{ role: 'assistant', content: 'נפתחה ✅' }]);
  assert.equal(agentCalls[0].client.name, 'מיכל');
  assert.deepEqual(sent, [{ to: FROM, text: 'קיבלתי 🙏', businessId: BIZ }]);
  assert.equal(saved[0].direction, 'out');
  assert.equal(saved[0].wa_message_id, 'wamid.NEW');
  assert.equal(saved[0].request_id, 'REQ-1');
});

test('answerTurn: nothing new, or Diva took over → no agent, nothing sent', async () => {
  let s = setup({ rows: [inRow('היי', 2_000), outRow('היי 🙂', 1_000)] });
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), null);
  assert.equal(s.agentCalls.length, 0);
  s = setup({ rows: [inRow('היי', 1_000)], standdown: true });
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), null);
  assert.deepEqual([s.agentCalls.length, s.sent.length], [0, 0]);
});

test('answerTurn: a phone at two clients gets the hold line, no agent', async () => {
  const s = setup({ rows: [inRow('היי', 1_000)] });
  const two = { clients: [{ client_ref: 'a', client_name: 'א' }, { client_ref: 'b', client_name: 'ב' }] };
  const reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact: two });
  assert.match(reply, /דיוה/);
  assert.equal(s.agentCalls.length, 0);
  assert.equal(s.sent.length, 1);
});

// ── the real portal tools ────────────────────────────────────────────────────

function portalFetch(routes) {
  const seen = [];
  const fetchFn = async (url, init) => {
    const u = new URL(url);
    seen.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    const [status, body] = routes[`${init.method} ${u.pathname}`] ?? [404, { error: 'not_found' }];
    return { ok: status < 300, status, json: async () => body };
  };
  return { fetchFn, seen };
}

const statusBody = {
  client: { client_ref: 'c-1' },
  sites: [{ id: 's1', name: 'החנות', url: 'https://www.michal.co.il' }, { id: 's2', name: 'הבלוג', url: 'https://blog.michal.co.il' }],
  requests: [
    { id: 'r1', title: 'באנר', status: 'ready', ready_note: 'מוכן', billed_hours: 2 },
    { id: 'r2', title: 'טופס', status: 'returned' },
    { id: 'r3', title: 'ישן', status: 'approved' },
  ],
};
const env = { BOT_SECRET: 'secret', PORTAL_URL: 'https://portal.test' };

test('portal tools: signed, scoped to phone + client, statuses in the agent\'s words, no hours', async () => {
  const { fetchFn, seen } = portalFetch({ 'GET /bot/status': [200, statusBody] });
  const tools = makePortalTools({ phone: '0528250088', clientRef: 'c-1', fetchFn, env });
  const list = await tools.get_status({});
  assert.deepEqual(list.requests.map((r) => [r.id, r.status]), [['r1', 'done'], ['r2', 'in_work']]);
  assert.ok(!JSON.stringify(list).includes('billed_hours'));
  assert.deepEqual(seen[0].query, { phone: '0528250088', client_ref: 'c-1' });
  assert.ok(seen[0].headers['x-bridge-signature']);
  assert.deepEqual(await tools.get_status({ request_id: 'zzz' }), { ok: false, error: 'not_found' });
  assert.equal(agentStatus('ready'), 'done');
});

test('portal tools: open maps the site, asks for it when unclear; note and decision carry phone + client', async () => {
  const { fetchFn, seen } = portalFetch({
    'GET /bot/status': [200, statusBody],
    'POST /bot/request': [200, { id: 'new1', track_url: 'https://portal.test/t/abc' }],
    'POST /bot/request/r2/note': [200, { ok: true }],
    'POST /bot/request/r1/decision': [200, { ok: true, status: 'returned' }],
  });
  const texts = [];
  const tools = makePortalTools({ phone: '0528250088', clientRef: 'c-1', fetchFn, env, sendTelegram: async (t) => { texts.push(t); return true; } });
  const opened = await tools.open_request({ title: 'באנר', details: 'באנר מבצע', site: 'michal.co.il', kind: 'visual' });
  assert.deepEqual(opened, { ok: true, request_id: 'new1', tracking_url: 'https://portal.test/t/abc', created_at: null });
  const body = seen.find((s) => s.path === '/bot/request').body;
  assert.deepEqual([body.site, body.kind, body.client_ref, body.phone], ['s1', 'visual', 'c-1', '0528250088']);

  await tools.add_to_request({ request_id: 'r2', text: 'עוד' });
  assert.deepEqual(seen.find((x) => x.path === '/bot/request/r2/note').body, { phone: '0528250088', client_ref: 'c-1', text: 'עוד' });
  assert.equal(texts.length, 1); // r2 is back in work → an addition notice
  const d = await tools.client_decision({ request_id: 'r1', decision: 'return', note: 'הכותרת קטנה' });
  assert.deepEqual(d, { ok: true, status: 'in_work' });

  assert.equal(matchSite(statusBody.sites, 'blog.michal.co.il').id, 's2');
  assert.equal(matchSite(statusBody.sites, 'משהו אחר'), null);
  const { fetchFn: f2 } = portalFetch({ 'GET /bot/status': [200, statusBody], 'POST /bot/request': [400, { error: 'site_required' }] });
  const t2 = makePortalTools({ phone: '0528250088', clientRef: 'c-1', fetchFn: f2, env });
  const r = await t2.open_request({ title: 'x', details: 'x' });
  assert.deepEqual([r.ok, r.error, r.sites], [false, 'site_required', ['החנות', 'הבלוג']]);
});

test('portal tools: ask_diva goes to Telegram; no secret → throws (the agent holds)', async () => {
  const texts = [];
  const tools = makePortalTools({ phone: '0528250088', clientRef: 'c-1', who: 'מיכל', sendTelegram: async (t) => { texts.push(t); return true; }, env: {} });
  assert.deepEqual(await tools.ask_diva({ reason: 'price', summary: 'מיכל שואלת כמה עולה עמוד' }), { ok: true });
  assert.match(texts[0], /מיכל.*0088/);
  await assert.rejects(tools.get_status({}));
});

test('answerTurn: the answer to "מה צריך לתקן?" is recorded as the fix, no agent (stage 6)', async () => {
  const s = setup({ rows: [
    { direction: 'out', sent_text: 'מה צריך לתקן?', message_type: 'fix_question', request_id: 'REQ-7', created_at: at(60_000) },
    inRow('הלוגו קטן מדי', 1_000),
  ] });
  const fixes = [];
  h._setDepsForTest({ standdown: async () => false, send: async (m) => { s.sent.push(m); }, updates: { FIX_TYPE: 'fix_question', recordFix: async (a) => { fixes.push(a); } } });
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), null);
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].requestId, 'REQ-7');
  assert.equal(fixes[0].note, 'הלוגו קטן מדי');
  assert.deepEqual([s.agentCalls.length, s.sent.length], [0, 0]);
});

test('answerTurn: the agent\'s buttons (E2 numbered list) go out as a button message; too long → plain text', async () => {
  const buttons = [{ id: 'x2r:yes', title: 'כן, לבצע' }, { id: 'x2r:fix', title: 'לתקן את הרשימה' }];
  for (const [reply, viaButtons] of [['הנה מה שהבנתי מהבקשה שלכם:\n1. א', true], ['x'.repeat(1100), false]]) {
    const sent = [];
    const withButtons = [];
    h._setDbForTest({ async recentRows() { return [inRow('שינוי', 1_000)]; }, async requestOfSent() { return null; }, async saveOut() {} });
    h._setDepsForTest({
      standdown: async () => false, shadow: { isShadow: async () => false }, sendTelegram: async () => true, tools: {}, playbook: { voice: {} },
      send: async (m) => { sent.push(m); return {}; },
      sendButtons: async (m) => { withButtons.push(m); return {}; },
      agent: async () => ({ reply, buttons }),
    });
    await h.answerTurn({ businessId: BIZ, from: FROM, contact });
    assert.equal(withButtons.length, viaButtons ? 1 : 0);
    assert.equal(sent.length, viaButtons ? 0 : 1);
    if (viaButtons) assert.deepEqual(withButtons[0].buttons, buttons);
  }
});
