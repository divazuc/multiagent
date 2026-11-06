// Lizi's book, Diva's decisions of 06.11 (vault lizi-wa-bot/אפיונים/2026-11-06-ספר-ליזי-החלטות.md):
// the expected end in 2 business days, working hours, "תודה" is not an approval,
// a fix sends Diva the comparison, "wants Diva" → silence, the first intro,
// urgent / wants-Diva lines to Diva, and voice notes over 5 minutes.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const { expectedBy, expectedText, isOverdue, isWorkingHours, wallText } = await import('../lib/client-mode/deadline.js');
const { confirmsApproval, findUngroundedCommitments } = await import('../lib/client-mode/guards.js');
const { runClientAgent, _setMessagesCreateForTest } = await import('../agents/client.js');
const { normalizePlaybook } = await import('../lib/client-mode/playbook.js');
const { fakePortal } = await import('../lib/client-mode/eval.js');
const { makePortalTools } = await import('../lib/client-mode/portal-tools.js');
const { oggSeconds, isLongVoice, mediaLabel } = await import('../lib/client-mode/media.js');
const h = await import('../lib/client-mode/handler.js');

const il = (s) => Date.parse(`${s}+02:00`); // November: Israel is UTC+2
const TUE = il('2026-11-10T11:00:00');

// ── deadline.js ──────────────────────────────────────────────────────────────

test('expected end: 2 business days (Sun-Thu) from opening, same hour', () => {
  assert.equal(wallText(expectedBy(il('2026-11-10T11:00:00'))), 'יום ה׳ 12.11 ב-11:00'); // Tue → Thu
  assert.equal(wallText(expectedBy(il('2026-11-11T15:30:00'))), 'יום א׳ 15.11 ב-15:30'); // Wed → Sun, over the weekend
  assert.equal(wallText(expectedBy(il('2026-11-12T15:30:00'))), 'יום ב׳ 16.11 ב-15:30'); // Thu → Mon
  assert.equal(wallText(expectedBy(il('2026-11-13T20:00:00'))), 'יום ג׳ 17.11 ב-09:00'); // Fri → from Sun 09:00
  assert.equal(expectedText(TUE), 'תוך 2 ימי עסקים, עד יום ה׳ 12.11 ב-11:00');
  assert.equal(isOverdue(il('2026-11-05T10:00:00'), TUE), true);
  assert.equal(isOverdue(il('2026-11-09T11:00:00'), TUE), false);
});

test('working hours: Sun-Thu 09:00-18:00 Israel', () => {
  assert.equal(isWorkingHours(TUE), true);
  assert.equal(isWorkingHours(il('2026-11-10T21:00:00')), false);
  assert.equal(isWorkingHours(il('2026-11-13T11:00:00')), false); // Friday
  assert.equal(isWorkingHours(il('2026-11-15T09:00:00')), true); // Sunday
});

// ── guards.js ────────────────────────────────────────────────────────────────

test('approval: "תודה" / 👍 alone is not; an approval word or a yes to "לרשום שאישרת" is', () => {
  const ready = [{ role: 'assistant', content: 'הבקשה "באנר" מוכנה. יש אישור לסגור את הבקשה?' }];
  assert.equal(confirmsApproval('תודה! 👍', ready), false);
  assert.equal(confirmsApproval('👍', ready), false);
  assert.equal(confirmsApproval('מאשרת, תודה', ready), true);
  assert.equal(confirmsApproval('כן, מאושר', ready), true);
  assert.equal(confirmsApproval('עוד לא מאשרת', ready), false);
  const asked = [{ role: 'assistant', content: 'בשמחה 🙂 לרשום שאישרת את "באנר"?' }];
  assert.equal(confirmsApproval('כן', asked), true);
  assert.equal(confirmsApproval('לא, רגע', asked), false);
});

test('a date the client wrote is not grounding: Lizi does not repeat it as a promise', async () => {
  const portal = fakePortal({ client, requests: [banner('new', TUE)] }, TUE);
  script(text('בטח, יהיה מוכן עד מחר 🙂'), text('העברתי לדיוה את המועד שביקשת 🙏'));
  const r = await run(portal, { message: 'אפשר עד מחר?' });
  assert.equal(r.reply, 'העברתי לדיוה את המועד שביקשת 🙏'); // rewritten by the outbound guard
  assert.ok(findUngroundedCommitments('עד מחר', r.grounding).length);
});

// ── agents/client.js ─────────────────────────────────────────────────────────

const playbook = normalizePlaybook(null);
const client = { name: 'מיכל כהן', phone: '972528250088', sites: ['michal.co.il'] };
const banner = (status, created_at = il('2026-11-09T11:00:00')) => ({
  id: 'REQ-101', title: 'באנר מבצע', site: 'michal.co.il', status, created_at: new Date(created_at).toISOString(),
  tracking_url: 'https://portal.divdev.co/t/req101',
});
const usage = { input_tokens: 1000, output_tokens: 100 };
const toolUse = (name, input, id = `tu_${name}`) => ({ stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id, name, input }] });
const text = (t) => ({ stop_reason: 'end_turn', usage, content: [{ type: 'text', text: t }] });
function script(...responses) {
  const seen = [];
  _setMessagesCreateForTest(async (params) => { seen.push(structuredClone(params)); return responses.shift() ?? text('...'); });
  return seen;
}
const run = (portal, input) => runClientAgent({ client, playbook, tools: portal.tools, history: [], now: TUE, ...input });
const contextOf = (seen) => seen[0].messages.at(-1).content;

test('context: now, the expected end of a new request and of each open request; the system prompt is Lizi', async () => {
  const portal = fakePortal({ client, requests: [banner('in_work')] }, TUE);
  const seen = script(text('הבקשה בעבודה, צפויה להסתיים תוך 2 ימי עסקים, עד יום ד׳ 11.11 ב-11:00 🙂'));
  const r = await run(portal, { message: 'מתי זה יהיה מוכן?' });
  const ctx = contextOf(seen);
  assert.ok(ctx.includes('עכשיו: יום ג׳ 10.11 ב-11:00'));
  assert.ok(!ctx.includes('מחוץ לשעות'));
  assert.ok(ctx.includes('בקשה שתיפתח עכשיו צפויה להסתיים תוך 2 ימי עסקים, עד יום ה׳ 12.11 ב-11:00'));
  assert.ok(ctx.includes('expected: תוך 2 ימי עסקים, עד יום ד׳ 11.11 ב-11:00'));
  assert.ok(ctx.includes('לא חוזרים על ההצגה') && ctx.includes('היי מיכל, כאן ליזי 🙂'));
  assert.ok(seen[0].system[0].text.startsWith('את ליזי, העוזרת של דיוה.'));
  // the computed date passes the outbound guard: no rewrite, no hold
  assert.equal(seen.length, 1);
  assert.ok(r.reply.includes('11.11'));
  assert.ok(r.grounding.includes('11.11'));
});

test('context: the first meeting gets the full intro with the first name; overdue and returned get no date', async () => {
  const portal = fakePortal({ client, requests: [banner('in_work', il('2026-11-01T10:00:00')), { ...banner('in_work'), id: 'REQ-2', returned: true }] }, TUE);
  const seen = script(text('היי מיכל 🙂 ...'));
  await run(portal, { message: 'היי', first_meeting: true });
  const ctx = contextOf(seen);
  assert.ok(ctx.includes('"היי מיכל 🙂 כאן ליזי, העוזרת של דיוה.'));
  assert.ok(ctx.includes('REQ-101') && ctx.includes('המועד הצפוי עבר'));
  assert.ok(/REQ-2 .*מועד צפוי לא ידוע/.test(ctx));
});

test('after hours: the holding line says the next working day', async () => {
  const portal = fakePortal({ client, requests: [] }, TUE);
  script({ stop_reason: 'refusal', usage, content: [] });
  const r = await run(portal, { message: 'כמה זה עולה?', now: il('2026-11-10T21:00:00') });
  assert.equal(r.reply, playbook.voice.after_hours_phrase);
  assert.ok(r.reply.includes('ביום העבודה הבא'));
});

test('opened: the result carries the expected end, and the reply may say it', async () => {
  const portal = fakePortal({ client, requests: [] }, TUE);
  const seen = script(toolUse('open_request', { title: 'באנר', details: 'באנר מבצע' }), text('נפתחה ✅ צפויה להסתיים תוך 2 ימי עסקים, עד יום ה׳ 12.11 ב-11:00, ואולי אפילו לפני 🙂'));
  const r = await run(portal, {
    message: 'כן', history: [{ role: 'user', content: 'באנר' }, { role: 'assistant', content: 'לפתוח בקשה: "באנר"?' }],
  });
  const result = JSON.parse(seen[1].messages.at(-1).content[0].content);
  assert.equal(result.expected, 'תוך 2 ימי עסקים, עד יום ה׳ 12.11 ב-11:00');
  assert.ok(r.reply.includes('12.11'));
  assert.equal(seen.length, 2); // no rewrite
});

test('"תודה" after ready: approve is refused with the question to ask; a fix sends Diva the comparison', async () => {
  const portal = fakePortal({ client, requests: [banner('done')] }, TUE);
  const seen = script(toolUse('client_decision', { request_id: 'REQ-101', decision: 'approve' }), text('לרשום שאישרת את "באנר מבצע"?'));
  await run(portal, { message: 'תודה! 👍' });
  const refused = JSON.parse(seen[1].messages.at(-1).content[0].content);
  assert.equal(refused.error, 'not_confirmed');
  assert.ok(refused.hint.includes('לרשום שאישרת את'));
  assert.equal(portal.calls.filter((c) => c.tool === 'client_decision').length, 0);

  const p2 = fakePortal({ client, requests: [banner('done')] }, TUE);
  script(toolUse('client_decision', { request_id: 'REQ-101', decision: 'return', note: 'הכותרת קטנה', compare: 'הכותרת הייתה בבקשה המקורית: כנראה טעות שלנו' }), text('קיבלתי, רשמתי את התיקון והעברתי לדיוה 🙏'));
  const r = await run(p2, { message: 'צריך תיקון: הכותרת קטנה', quoted_request_id: 'REQ-101' });
  const decision = p2.calls.find((c) => c.tool === 'client_decision');
  assert.equal(decision.args.compare, undefined); // the comparison goes to Diva, not to the portal
  const ask = p2.calls.find((c) => c.tool === 'ask_diva');
  assert.equal(ask.args.reason, 'fix');
  assert.ok(ask.args.summary.includes('באנר מבצע') && ask.args.summary.includes('הכותרת קטנה') && ask.args.summary.includes('טעות שלנו'));
  assert.equal(r.escalated, true);
});

test('wants Diva: one hand-off, and the turn returns silence', async () => {
  const portal = fakePortal({ client, requests: [] }, TUE);
  script(toolUse('ask_diva', { reason: 'wants_diva', summary: 'התמונה בדף הבית' }), text('בטח 🙂 העברתי לדיוה שאת מחכה לה לגבי התמונה בדף הבית. היא תיצור איתך קשר.'));
  const r = await run(portal, { message: 'אפשר לדבר עם דיוה?' });
  assert.equal(r.silence, true);
  assert.equal(portal.calls.filter((c) => c.tool === 'ask_diva').length, 1);
  script(text('היי 🙂'));
  assert.equal((await run(fakePortal({ client }, TUE), { message: 'היי' })).silence, false);
});

// ── portal-tools.js: the lines Diva gets ─────────────────────────────────────

test('ask_diva: "X מחכה שתיצרי איתו/ה קשר · לגבי", urgent marked 🚨 דחוף', async () => {
  const lines = [];
  const tools = makePortalTools({ phone: '0528250088', clientRef: 'c-1', who: 'מיכל', sendTelegram: async (t) => { lines.push(t); return true; }, env: { BOT_SECRET: 'x' } });
  await tools.ask_diva({ reason: 'wants_diva', summary: 'התמונה בדף הבית' });
  await tools.ask_diva({ reason: 'wants_diva', summary: '' });
  await tools.ask_diva({ reason: 'urgent', summary: 'האתר לא עולה' });
  assert.equal(lines[0], '🙋 מיכל (…0088) מחכה שתיצרי איתו/ה קשר · לגבי: התמונה בדף הבית');
  assert.equal(lines[1], '🙋 מיכל (…0088) מחכה שתיצרי איתו/ה קשר');
  assert.ok(lines[2].startsWith('🚨 דחוף') && lines[2].includes('האתר לא עולה'));
});

test('portal tools: cancel_request posts a signed /bot/request/:id/cancel and maps the answer', async () => {
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, init });
    return url.includes('REQ-2') ? new Response(JSON.stringify({ error: 'not_cancellable', status: 'in_work' }), { status: 409 })
      : new Response(JSON.stringify({ ok: true, status: 'cancelled' }), { status: 200 });
  };
  const tools = makePortalTools({ phone: '0528250088', clientRef: 'c-1', fetchFn, env: { BOT_SECRET: 'x', PORTAL_URL: 'https://portal.test' } });
  assert.deepEqual(await tools.cancel_request({ request_id: 'REQ-1' }), { ok: true, status: 'cancelled' });
  assert.equal(seen[0].url, 'https://portal.test/bot/request/REQ-1/cancel');
  assert.equal(seen[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(seen[0].init.body), { phone: '0528250088', client_ref: 'c-1' });
  const refused = await tools.cancel_request({ request_id: 'REQ-2' });
  assert.deepEqual([refused.ok, refused.error], [false, 'not_cancellable']);
});

// ── handler.js: silence after "wants Diva", the first meeting ────────────────

const contact = { clients: [{ client_ref: 'c-1', client_name: 'מיכל בע"מ', contact_name: 'מיכל' }] };
const inRow = (t) => ({ direction: 'in', text: t, handled: 'client_mode', created_at: new Date(Date.now() - 1000).toISOString() });

function setup({ rows, answered = false, silence = false, shadow = false }) {
  const armed = [];
  const agentCalls = [];
  h._setDbForTest({
    async recentRows() { return rows; },
    async requestOfSent() { return null; },
    async hasAnswered() { return answered; },
    async saveOut() {},
  });
  h._setDepsForTest({
    standdown: async () => false,
    shadow: { isShadow: async () => shadow, createDraft: async () => {} },
    send: async () => ({ messages: [{ id: 'wamid.X' }] }),
    sendTelegram: async () => true,
    armStanddown: async (...a) => { armed.push(a); },
    tools: {}, playbook: { voice: {} },
    agent: async (input) => { agentCalls.push(input); return { reply: 'בטח 🙂 העברתי לדיוה', silence }; },
  });
  return { armed, agentCalls };
}

test('handler: a client who asked for Diva → the chat stands down for a week (also in the shadow week)', async () => {
  for (const shadow of [false, true]) {
    const { armed } = setup({ rows: [inRow('אפשר את דיוה?')], silence: true, shadow });
    await h.answerTurn({ businessId: 'biz', from: '972528250088', contact });
    assert.deepEqual(armed, [['972528250088', 'biz', h.WANTS_DIVA_MINUTES]]);
  }
  const { armed } = setup({ rows: [inRow('היי')], silence: false });
  await h.answerTurn({ businessId: 'biz', from: '972528250088', contact });
  assert.equal(armed.length, 0);
});

test('handler: first meeting only when Lizi never answered this chat', async () => {
  let s = setup({ rows: [inRow('היי')], answered: false });
  await h.answerTurn({ businessId: 'biz', from: '972528250088', contact });
  assert.equal(s.agentCalls[0].first_meeting, true);
  s = setup({ rows: [inRow('היי')], answered: true });
  await h.answerTurn({ businessId: 'biz', from: '972528250088', contact });
  assert.equal(s.agentCalls[0].first_meeting, false);
});

// ── media.js: voice notes up to 5 minutes ────────────────────────────────────

function ogg(seconds) {
  const page = Buffer.alloc(27);
  page.write('OggS', 0);
  page.writeBigInt64LE(BigInt(Math.round(seconds * 48_000)), 6);
  return Buffer.concat([Buffer.from('OggS'), Buffer.alloc(40), page]);
}

test('voice: length from the Ogg file, m4a by size; a long one is labelled for Lizi', () => {
  assert.equal(Math.round(oggSeconds(ogg(42))), 42);
  assert.equal(isLongVoice(ogg(4 * 60), 'audio/ogg'), false);
  assert.equal(isLongVoice(ogg(6 * 60), 'audio/ogg'), true);
  assert.equal(isLongVoice(Buffer.alloc(3_000_000), 'audio/mp4'), true);
  assert.equal(isLongVoice(Buffer.alloc(500_000), 'audio/mp4'), false);
  assert.equal(mediaLabel({ type: 'audio', too_long: true }), '[הקלטה · ארוכה מ-5 דקות]');
});
