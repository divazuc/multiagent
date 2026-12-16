// E2 (LIZI_X2_REQUESTS=on): Lizi's numbered list and request count for express
// clients — up to 5 changes = one request, more = ceil(n/5); the request opens
// in code on the client's yes, with its changes and units; a short quota gets
// the three choices, never Lizi's own decision. Scripted model, fake portal.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const { runClientAgent, _setMessagesCreateForTest, TOOL_DEFS, buildSystemPrompt } = await import('../agents/client.js');
const { normalizePlaybook } = await import('../lib/client-mode/playbook.js');
const { expressPlaybook } = await import('../lib/client-mode/x2-book.js');
const { fakePortal } = await import('../lib/client-mode/eval.js');
const { makePortalTools } = await import('../lib/client-mode/portal-tools.js');
const R = await import('../lib/client-mode/x2-requests.js');
const { VOICE_LINE } = await import('../lib/client-mode/x2-texts.js');

const client = { name: 'מיכל', phone: '972528250088', sites: ['michal.co.il'] };
const counting = expressPlaybook(normalizePlaybook(null), { counting: true });
const NOW = Date.parse('2026-11-10T11:00:00+02:00');

const usage = { input_tokens: 1000, output_tokens: 100 };
const toolUse = (name, input, id = `tu_${name}`) => ({ stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id, name, input }] });
const text = (t) => ({ stop_reason: 'end_turn', usage, content: [{ type: 'text', text: t }] });
function script(...responses) {
  const seen = [];
  _setMessagesCreateForTest(async (params) => {
    seen.push(structuredClone(params));
    return responses.shift() ?? text('...');
  });
  return seen;
}
const portalWith = (quota = { requests_month: 10, used: 2, packs_left: 0 }) => fakePortal({ client, quota }, NOW);
const run = (portal, input, playbook = counting) => runClientAgent({ client, playbook, tools: portal.tools, history: [], now: NOW, ...input });
const opens = (portal) => portal.calls.filter((c) => c.tool === 'open_request');
const seven = ['כותרת חדשה', 'שעות פתיחה', 'תמונה ראשית', 'המלצה של רונית', 'להסיר שאלה', 'צבע כפתורים', 'לינק לאינסטגרם'];

// ── pure ─────────────────────────────────────────────────────────────────────

test('count: 3, 5, 6, 11 changes are 1, 1, 2, 3 requests', () => {
  assert.deepEqual([3, 5, 6, 10, 11].map(R.unitsOf), [1, 1, 2, 2, 3]);
});

test('echo: up to 5 → "one request of 10" (update-ask); more → the count said twice (update-multi); a choice: no voice line', () => {
  const one = R.echoText(['א', 'ב', 'ג']);
  assert.match(one, /^הנה מה שהבנתי מהבקשה שלכם:\n1\. א\n2\. ב\n3\. ג\n/);
  assert.ok(one.includes('כל אלה נספרים כבקשה אחת מתוך 10 החודשיות. לבצע?'));
  assert.ok(one.endsWith('לבצע?') && !one.includes(VOICE_LINE));
  const multi = R.echoText(seven);
  assert.ok(multi.includes('7. לינק לאינסטגרם'));
  assert.ok(multi.includes('בקשה אחת כוללת עד 5 שינויים, ולכן הרשימה הזאת נספרת כ-2 בקשות. מאשרים 2 בקשות לביצוע של כל הרשימה?'));
  assert.deepEqual(R.echoButtons(3).map((b) => b.title), ['כן, לבצע', 'לתקן את הרשימה']);
  assert.deepEqual(R.echoButtons(7).map((b) => b.title), ['כן, מאשרים', 'לקצר את הרשימה']);
  assert.ok([...R.echoButtons(7), ...R.shortButtons(1), ...R.shortButtons(0)].every((b) => b.title.length <= 20));
});

test('parseEcho reads back what the client saw; cleanChanges drops the model\'s own numbering', () => {
  assert.deepEqual(R.parseEcho(R.echoText(seven)), seven);
  assert.equal(R.parseEcho('1. משהו\n2. עוד'), null); // not an echo
  assert.deepEqual(R.cleanChanges(['1. א', '• ב', '  ', 'ג\nד']), ['א', 'ב', 'ג ד']);
});

test('quota left = month - used + packs; unknown → null', () => {
  assert.equal(R.quotaLeft({ requests_month: 10, used: 9, packs_left: 5 }), 6);
  assert.equal(R.quotaLeft({ requests_month: 10, used: 12 }), 0);
  assert.equal(R.quotaLeft(null), null);
  assert.equal(R.quotaLeft({ used: 1 }), null);
});

test('short quota: three choices with the pack price; none left → Diva\'s quota script', () => {
  const t = R.shortText(2, 1);
  assert.ok(t.includes('הרשימה נספרת כ-2 בקשות, ונשארה לכם החודש בקשה אחת. מה מתאים לכם?'));
  assert.ok(t.includes('• לבצע עכשיו את השינוי הראשון'));
  assert.ok(t.includes('• להוסיף 5 עדכונים ב-49 ₪ + מע"מ, לניצול תוך 60 יום מהתשלום, ולבצע הכל'));
  assert.ok(R.shortText(3, 2).includes('• לבצע עכשיו את 2 השינויים הראשונים'));
  assert.deepEqual(R.shortButtons(2).map((b) => b.title), ['רק 2 הראשונים', 'להוסיף 5 עדכונים', 'לחכות לחודש הבא']);
  assert.ok(R.shortText(1, 0).includes('והעדכונים לניצול תוך 60 יום מרגע התשלום. להוסיף?'));
  assert.ok(t.includes('• לחכות לחודש הבא'));
  assert.ok(R.isShortMessage(t));
  assert.ok(R.shortText(3, 2).includes('ונשארו לכם החודש 2 בקשות'));
  assert.ok(R.shortText(1, 0).startsWith('10 העדכונים של החודש נוצלו.'));
  assert.deepEqual(['רק הראשון', 'להוסיף 5 עדכונים', 'לחכות לחודש הבא', 'כן, להוסיף', 'מה?'].map(R.shortChoice), ['part', 'pack', 'wait', 'pack', null]);
});

// ── the agent ────────────────────────────────────────────────────────────────

test('counting on: echo_changes replaces open_request; the prompt says code sends the list', async () => {
  const seen = script(text('...'));
  await run(portalWith(), { message: 'היי' });
  const names = seen[0].tools.map((t) => t.name);
  assert.ok(names.includes('echo_changes') && !names.includes('open_request'));
  assert.ok(seen[0].tools.every((t) => t.strict === true));
  assert.ok(buildSystemPrompt(counting).includes('echo_changes'));
  assert.ok(buildSystemPrompt(counting).includes('update-ask (נשלח מהמערכת, לידיעה)'));
  // counting off: the 06.11 tools, as before
  const off = script(text('...'));
  await run(portalWith(), { message: 'היי' }, expressPlaybook(normalizePlaybook(null), { counting: false }));
  assert.deepEqual(off[0].tools.map((t) => t.name), TOOL_DEFS.map((t) => t.name));
});

test('a list of 7 → the numbered echo with "2 requests" and its buttons; nothing opened; one model call', async () => {
  const seen = script(toolUse('echo_changes', { changes: seven }), text('לא אמור להישלח'));
  const portal = portalWith();
  const res = await run(portal, { message: 'שבעה שינויים...' });
  assert.equal(seen.length, 1);
  assert.equal(res.reply, R.echoText(seven, { perMonth: 10 }));
  assert.deepEqual(res.buttons.map((b) => b.id), ['x2r:yes', 'x2r:fix']);
  assert.equal(opens(portal).length, 0);
});

test('yes on the echo → ONE request with the changes and units, in code (no model call)', async () => {
  const seen = script();
  const portal = portalWith();
  const history = [{ role: 'user', content: '...' }, { role: 'assistant', content: R.echoText(seven) }];
  const res = await run(portal, { message: 'כן, מאשרים', history });
  assert.equal(seen.length, 0);
  const [o] = opens(portal);
  assert.equal(o.args.units, 2);
  assert.deepEqual(o.args.changes, seven);
  assert.match(o.args.title, /^7 שינויים: כותרת חדשה/);
  assert.ok(o.args.details.includes('7. לינק לאינסטגרם'));
  assert.equal(res.reply, R.OPENED_TEXT);
  assert.equal(res.request_id, 'REQ-NEW-1');
});

test('not a plain yes on the echo ("לא, רגע…") → the agent answers, nothing opened', async () => {
  const seen = script(toolUse('echo_changes', { changes: ['כותרת חדשה', 'שעות פתיחה'] }));
  const portal = portalWith();
  const history = [{ role: 'user', content: '...' }, { role: 'assistant', content: R.echoText(['כותרת חדשה', 'שעות פתיחה', 'תמונה ראשית']) }];
  const res = await run(portal, { message: 'לא, רגע, את התמונה לא צריך', history });
  assert.equal(seen.length, 1);
  assert.equal(opens(portal).length, 0);
  assert.deepEqual(R.parseEcho(res.reply), ['כותרת חדשה', 'שעות פתיחה']); // the corrected list, straight away
});

test('quota short → no request, the three choices; "only the first" → opens the first change as 1 request (Diva 16.12)', async () => {
  script();
  const portal = portalWith({ requests_month: 10, used: 9, packs_left: 0 });
  const echo = R.echoText(seven);
  const r1 = await run(portal, { message: 'כן', history: [{ role: 'user', content: '...' }, { role: 'assistant', content: echo }] });
  assert.equal(opens(portal).length, 0);
  assert.ok(R.isShortMessage(r1.reply));
  assert.deepEqual(r1.buttons.map((b) => b.title), ['רק הראשון', 'להוסיף 5 עדכונים', 'לחכות לחודש הבא']);
  const history = [{ role: 'user', content: '...' }, { role: 'assistant', content: echo }, { role: 'user', content: 'כן' }, { role: 'assistant', content: r1.reply }];
  const r2 = await run(portal, { message: 'רק הראשון', history });
  const [o] = opens(portal);
  assert.equal(o.args.units, 1);
  assert.deepEqual(o.args.changes, seven.slice(0, 1));
  assert.equal(r2.reply, R.OPENED_TEXT);
});

test('quota short → "add 5 updates" goes to Diva with the list (addon-yes); "wait" opens nothing', async () => {
  script();
  const portal = portalWith({ requests_month: 10, used: 9, packs_left: 0 });
  const history = [{ role: 'assistant', content: R.echoText(seven) }, { role: 'user', content: 'כן' }, { role: 'assistant', content: R.shortText(2, 1) }];
  const pack = await run(portal, { message: 'להוסיף 5 עדכונים', history });
  assert.equal(pack.reply, R.PACK_TEXT);
  const ask = portal.calls.find((c) => c.tool === 'ask_diva');
  assert.equal(ask.args.reason, 'price');
  assert.ok(ask.args.summary.includes('7. לינק לאינסטגרם'));
  const wait = await run(portal, { message: 'לחכות לחודש הבא', history });
  assert.equal(wait.reply, R.WAIT_TEXT);
  assert.equal(opens(portal).length, 0);
});

test('the portal says quota_short (Booster D1) → the same three choices, from its units_left', async () => {
  script();
  const portal = portalWith(null); // quota unknown to Lizi
  portal.tools.open_request = async () => ({ ok: false, error: 'quota_short', units_left: 1 });
  const res = await run(portal, { message: 'כן', history: [{ role: 'assistant', content: R.echoText(seven) }] });
  assert.ok(res.reply.includes('ונשארה לכם החודש בקשה אחת'));
});

test('the portal fails the opening → Diva gets the list, the client the "not sure" sentence', async () => {
  script();
  const portal = portalWith();
  portal.tools.open_request = async () => ({ ok: false, error: 'http_500' });
  const res = await run(portal, { message: 'כן', history: [{ role: 'assistant', content: R.echoText(['א', 'ב']) }] });
  assert.ok(res.reply.startsWith('אני לא בטוחה לגבי זה.'));
  assert.ok(portal.calls.find((c) => c.tool === 'ask_diva').args.summary.includes('1. א'));
});

test('echo_changes is refused when counting is off', async () => {
  script(toolUse('echo_changes', { changes: ['א'] }), text('בסדר'));
  const res = await run(portalWith(), { message: 'שינוי' }, expressPlaybook(normalizePlaybook(null), { counting: false }));
  assert.equal(res.buttons, null);
  assert.equal(R.parseEcho(res.reply), null);
});

test('portal tools: open_request sends the numbered changes and units; get_status passes the quota', async () => {
  const sent = [];
  const fetchFn = async (url, init) => {
    sent.push({ url, body: init.body ? JSON.parse(init.body) : null });
    if (url.includes('/bot/status')) {
      return new Response(JSON.stringify({ sites: [{ id: 's1', name: 'michal.co.il' }], requests: [], quota: { requests_month: 10, used: 1, packs_left: 0 } }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: 'R1', track_url: 'https://portal.divdev.co/t/r1', units_left: 7 }), { status: 200 });
  };
  const tools = makePortalTools({ phone: '0528250088', clientRef: 'c-1', fetchFn, env: { BOT_SECRET: 'x' } });
  const s = await tools.get_status({});
  assert.deepEqual(s.quota, { requests_month: 10, used: 1, packs_left: 0 });
  const o = await tools.open_request({ title: 't', details: 'd', changes: ['א', 'ב'], units: 1 });
  assert.equal(o.units_left, 7);
  const body = sent.find((x) => x.url.endsWith('/bot/request')).body;
  assert.deepEqual(body.changes, [{ n: 1, text: 'א' }, { n: 2, text: 'ב' }]);
  assert.equal(body.units, 1);
  // a retainer request (no list) is sent as before
  await tools.open_request({ title: 't', details: 'd' });
  assert.equal(sent.filter((x) => x.url.endsWith('/bot/request')).at(-1).body.changes, undefined);
});

test('guard: "מתוך 10" in update-ask is not a deadline; "תוך / בתוך / ותוך" still are', async () => {
  const { findUngroundedCommitments } = await import('../lib/client-mode/guards.js');
  assert.deepEqual(findUngroundedCommitments('כל אלה נספרים כבקשה אחת מתוך 10 החודשיות. לבצע?', ''), []);
  for (const t of ['מוכן תוך שבוע', 'בתוך שבוע', 'ותוך שבוע']) assert.ok(findUngroundedCommitments(t, '').includes('תוך שבוע'), t);
});
