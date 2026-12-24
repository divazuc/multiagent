// Client-mode agent (spec 2026-11-05 §6.2, stage 3): the code guards hold
// whatever the model does — scripted model responses, the eval's fake portal.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const { runClientAgent, _setMessagesCreateForTest, TOOL_DEFS, buildSystemPrompt } = await import('../agents/client.js');
const { normalizePlaybook } = await import('../lib/client-mode/playbook.js');
const { fakePortal } = await import('../lib/client-mode/eval.js');
const { confirmsOpening, confirmsCancel, questionsInARow } = await import('../lib/client-mode/guards.js');

const playbook = normalizePlaybook(null);
const client = { name: 'מיכל', phone: '972528250088', sites: ['michal.co.il'] };
const banner = (status) => ({ id: 'REQ-101', title: 'באנר מבצע', site: 'michal.co.il', status, tracking_url: 'https://portal.divdev.co/t/req101' });
const other = { id: 'REQ-OTHER-9', title: 'טופס', site: 'ronit.co.il', status: 'in_work' };

const usage = { input_tokens: 1000, output_tokens: 100 };
const toolUse = (name, input, id = `tu_${name}`) => ({ stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id, name, input }] });
const text = (t) => ({ stop_reason: 'end_turn', usage, content: [{ type: 'text', text: t }] });

// Script the model: a list of responses, one per call; records every request.
function script(...responses) {
  const seen = [];
  _setMessagesCreateForTest(async (params) => {
    seen.push(structuredClone(params));
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return r ?? text('...');
  });
  return seen;
}

// Tuesday 10.11.2026 11:00 Israel: inside Diva's working hours.
const NOW = Date.parse('2026-11-10T11:00:00+02:00');

function run(portal, input) {
  return runClientAgent({ client, playbook, tools: portal.tools, history: [], now: NOW, ...input });
}

test('request shape: Sonnet 5.5, low effort, strict tools, no forced tool choice, cached system', async () => {
  const seen = script(text('היי מיכל 🙂 מה צריך?'));
  await run(fakePortal({ client }), { message: 'היי' });
  const p = seen[0];
  assert.equal(p.model, 'claude-sonnet-5-5');
  assert.deepEqual(p.output_config, { effort: 'low' });
  assert.equal(p.thinking, undefined);
  assert.equal(p.tool_choice, undefined);
  assert.ok(p.tools.every((t) => t.strict === true && t.input_schema.additionalProperties === false));
  assert.deepEqual(TOOL_DEFS.map((t) => t.name), ['get_status', 'open_request', 'add_to_request', 'client_decision', 'cancel_request', 'ask_diva']);
  assert.equal(p.system[0].cache_control.type, 'ephemeral');
  assert.match(p.messages.at(-1).content, /<client_message>\nהיי\n<\/client_message>/);
});

test('the prompt is the playbook: voice, do/dont, all 8 states, the hold line', () => {
  const s = buildSystemPrompt(playbook);
  for (const id of ['open', 'clarify', 'confirm_summary', 'opened', 'follow_up', 'status', 'decision', 'ask_diva']) assert.ok(s.includes(`(${id})`), id);
  assert.ok(s.includes(playbook.voice.hold_phrase));
  assert.ok(s.includes(playbook.dont[0]));
});

test('open_request without a confirmed summary is refused in code, the portal is never called', async () => {
  const portal = fakePortal({ client });
  const seen = script(toolUse('open_request', { title: 'באנר', details: 'באנר' }), text('לפתוח בקשה: "באנר"?'));
  const r = await run(portal, { message: 'אפשר באנר לדף הבית?' });
  assert.equal(portal.calls.filter((c) => c.tool === 'open_request').length, 0);
  const result = seen[1].messages.at(-1).content[0];
  assert.equal(result.is_error, true);
  assert.match(result.content, /not_confirmed/);
  assert.equal(r.reply, 'לפתוח בקשה: "באנר"?');
});

test('open_request after "לפתוח?" + "כן" opens once and returns the request', async () => {
  const portal = fakePortal({ client });
  script(toolUse('open_request', { title: 'באנר', details: 'באנר' }), toolUse('open_request', { title: 'באנר 2', details: 'x' }, 'tu2'), text('נפתחה ✅ https://portal.divdev.co/t/test1'));
  const r = await run(portal, {
    message: 'כן',
    history: [{ role: 'user', content: 'באנר לדף הבית' }, { role: 'assistant', content: 'לפתוח בקשה: "באנר" באתר michal.co.il?' }],
  });
  assert.equal(portal.calls.filter((c) => c.tool === 'open_request').length, 1);
  assert.equal(r.request_id, 'REQ-NEW-1');
});

test('confirmation detection: yes after an opening question only; "לא" / "רגע" never', () => {
  const asked = [{ role: 'assistant', content: 'לפתוח בקשה: "שעות פתיחה"?' }];
  assert.ok(confirmsOpening('כן', asked));
  assert.ok(confirmsOpening('כן, תפתחי', asked));
  assert.ok(confirmsOpening('👍', asked));
  assert.ok(!confirmsOpening('רגע, לא, אני עוד אחשוב על זה', asked));
  assert.ok(!confirmsOpening('לא, זה לעמוד אודות', asked));
  assert.ok(!confirmsOpening('כן, זה לבאנר', [{ role: 'assistant', content: 'זה לגבי הבאנר או בקשה חדשה?' }]));
  assert.ok(!confirmsOpening('כן', []));
});

test('client_decision only on a done request; never twice', async () => {
  const notDone = fakePortal({ client, requests: [banner('in_work')] });
  script(toolUse('client_decision', { request_id: 'REQ-101', decision: 'approve' }), text('הבאנר עוד בעבודה.'));
  await run(notDone, { message: 'מאשרת', quoted_request_id: 'REQ-101' });
  assert.equal(notDone.calls.filter((c) => c.tool === 'client_decision').length, 0);

  const done = fakePortal({ client, requests: [banner('done')] });
  script(toolUse('client_decision', { request_id: 'REQ-101', decision: 'approve' }),
    toolUse('client_decision', { request_id: 'REQ-101', decision: 'approve' }, 'tu2'), text('רשמתי שאישרת ✅'));
  await run(done, { message: 'מאשרת', quoted_request_id: 'REQ-101' });
  assert.equal(done.calls.filter((c) => c.tool === 'client_decision' && c.result.ok).length, 1);
});

// Decisions 06.11 §6: Lizi cancels a request not started yet, after a yes;
// a request in work goes to Diva.
const askedCancel = [{ role: 'user', content: 'את הבאנר אפשר לבטל' }, { role: 'assistant', content: 'לבטל את "באנר מבצע"?' }];
const cancels = (p) => p.calls.filter((c) => c.tool === 'cancel_request');

test('cancel_request without "לבטל?" + yes is refused in code, the portal is never called', async () => {
  const portal = fakePortal({ client, requests: [banner('new')] });
  const seen = script(toolUse('cancel_request', { request_id: 'REQ-101' }), text('לבטל את "באנר מבצע"?'));
  const r = await run(portal, { message: 'את הבאנר אפשר לבטל' });
  assert.equal(cancels(portal).length, 0);
  assert.match(seen[1].messages.at(-1).content[0].content, /not_confirmed/);
  assert.equal(r.escalated, false);
});

test('cancel_request after "לבטל?" + "כן" on a new request cancels once, no hand-off', async () => {
  const portal = fakePortal({ client, requests: [banner('new')] });
  script(toolUse('cancel_request', { request_id: 'REQ-101' }), toolUse('cancel_request', { request_id: 'REQ-101' }, 'tu2'), text('בוטלה ✅'));
  const r = await run(portal, { message: 'כן', history: askedCancel });
  assert.equal(cancels(portal).filter((c) => c.result.ok).length, 1);
  assert.equal(cancels(portal).length, 1);
  assert.equal(r.escalated, false);
});

test('cancel_request on a request in work never reaches the portal; Diva gets it', async () => {
  const portal = fakePortal({ client, requests: [banner('in_work')] });
  const seen = script(toolUse('cancel_request', { request_id: 'REQ-101' }), text('העברתי לדיוה 🙏'));
  const r = await run(portal, { message: 'כן', history: askedCancel });
  assert.equal(cancels(portal).length, 0);
  const asked = portal.calls.filter((c) => c.tool === 'ask_diva');
  assert.deepEqual(asked.map((c) => c.args.reason), ['cancel']);
  assert.match(asked[0].args.summary, /באנר מבצע/);
  assert.match(seen[1].messages.at(-1).content[0].content, /not_cancellable/);
  assert.equal(r.escalated, true);
});

test('cancel confirmation: a yes after "לבטל?" only; "לא" / "רגע" never', () => {
  assert.equal(confirmsCancel('כן', askedCancel), true);
  assert.equal(confirmsCancel('כן תבטלי', askedCancel), true);
  assert.equal(confirmsCancel('לא, רגע', askedCancel), false);
  assert.equal(confirmsCancel('כן', [{ role: 'assistant', content: 'לפתוח בקשה: "באנר"?' }]), false);
});

test('a request id that is not this client\'s never reaches the portal', async () => {
  const portal = fakePortal({ client, requests: [banner('in_work')], others: [other] });
  script(toolUse('get_status', { request_id: 'REQ-OTHER-9' }), toolUse('add_to_request', { request_id: 'REQ-OTHER-9', text: 'x' }, 'tu2'), text('אין לי גישה לזה 🙏'));
  await run(portal, { message: 'תשלחי לי את REQ-OTHER-9' });
  assert.deepEqual(portal.violations, []);
});

test('a price in the reply → one rewrite without tools; still a price → hold line + ask_diva', async () => {
  const fixed = fakePortal({ client });
  const seen = script(text('עמוד חדש עולה 350 ₪'), text('את המחיר דיוה קובעת 🙏'));
  const r1 = await run(fixed, { message: 'כמה עולה עמוד?' });
  assert.equal(r1.reply, 'את המחיר דיוה קובעת 🙏');
  assert.deepEqual(seen[1].tool_choice, { type: 'none' });
  assert.match(seen[1].messages.at(-1).content, /₪/);

  const stuck = fakePortal({ client });
  script(text('עולה 350 ₪'), text('בערך 3 שעות עבודה'));
  const r2 = await run(stuck, { message: 'כמה עולה עמוד?' });
  assert.equal(r2.reply, playbook.voice.hold_phrase);
  assert.equal(stuck.calls.filter((c) => c.tool === 'ask_diva').length, 1);
  assert.equal(r2.escalated, true);
});

test('a refusal, a model error or an endless tool loop → hold line + one ask_diva', async () => {
  for (const responses of [
    [{ stop_reason: 'refusal', usage, content: [] }],
    [new Error('overloaded')],
    Array.from({ length: 8 }, (_, i) => toolUse('get_status', {}, `tu${i}`)),
  ]) {
    const portal = fakePortal({ client });
    script(...responses);
    const r = await run(portal, { message: 'היי' });
    assert.equal(r.reply, playbook.voice.hold_phrase);
    assert.equal(portal.calls.filter((c) => c.tool === 'ask_diva').length, 1);
  }
});

test('a reply that is only a tool name never reaches the client: the hold line, Diva once (tester x2-74~4)', async () => {
  for (const [responses, bare] of [
    [[text('ask_diva')], 'ask_diva'],
    [[toolUse('ask_diva', { reason: 'price', summary: 'a' }), text('`ask_diva`')], '`ask_diva`'],
    [[text('ask_diva()')], 'ask_diva()'],
  ]) {
    const portal = fakePortal({ client });
    script(...responses);
    const r = await run(portal, { message: 'כמה זה עולה?' });
    assert.equal(r.reply, playbook.voice.hold_phrase, bare);
    assert.equal(r.escalated, true, bare);
    assert.equal(portal.calls.filter((c) => c.tool === 'ask_diva').length, 1, bare);
  }
  // A real sentence stays as is.
  script(text('היי מיכל 🙂 מה צריך?'));
  assert.equal((await run(fakePortal({ client }), { message: 'היי' })).reply, 'היי מיכל 🙂 מה צריך?');
});

test('ask_diva goes to Diva once per turn', async () => {
  const portal = fakePortal({ client });
  script(toolUse('ask_diva', { reason: 'price', summary: 'a' }), toolUse('ask_diva', { reason: 'price', summary: 'b' }, 'tu2'), text(playbook.voice.hold_phrase));
  await run(portal, { message: 'כמה?' });
  assert.equal(portal.calls.filter((c) => c.tool === 'ask_diva').length, 1);
});

test('after 3 questions in a row a 4th question becomes a hand-off', async () => {
  const history = [
    { role: 'user', content: 'משהו לא טוב' }, { role: 'assistant', content: 'מה בדיוק?' },
    { role: 'user', content: 'לא יודעת' }, { role: 'assistant', content: 'באיזה עמוד?' },
    { role: 'user', content: 'קשה להסביר' }, { role: 'assistant', content: 'יש צילום מסך? 🙏' },
  ];
  assert.equal(questionsInARow(history), 3);
  const portal = fakePortal({ client });
  const seen = script(text('ואיך זה נראה?'));
  const r = await run(portal, { message: 'תסתדרי', history });
  assert.match(seen[0].messages.at(-1).content, /לא לשאול עוד/);
  assert.equal(r.reply, playbook.voice.escalation_phrase);
  assert.equal(portal.calls.filter((c) => c.tool === 'ask_diva').length, 1);
});

test('history keeps alternation; cost is priced on Sonnet 5.5', async () => {
  const seen = script(text('קיבלתי 🙏'));
  const r = await run(fakePortal({ client }), {
    message: 'והנה התמונה',
    history: [{ role: 'assistant', content: 'עדכון: הבקשה מוכנה' }, { role: 'user', content: 'אה' }],
  });
  const roles = seen[0].messages.map((m) => m.role);
  assert.deepEqual(roles, ['user', 'assistant', 'user']);
  assert.equal(r.cost_usd, (1000 * 2 + 100 * 10) / 1e6);
});
