// The tester's sandbox (server/sandbox/, spec 2026-12-23 "lizi tester sandbox"
// §6–7): (1) nothing leaves the process — every outside host is blocked and
// recorded, secrets are fakes; (2) the sandbox reproduces the real thing — five
// conversations of client-mode-x2.test.js give the same answers through the
// sandbox world (the real gate, the real store code on the in-memory db).

import test from 'node:test';
import assert from 'node:assert/strict';

const guard = await import('../sandbox/guard.js');
guard.install(); // before any of the bot's modules is imported
const { createWorld, FROM, PHONE, QUESTIONNAIRE_URL } = await import('../sandbox/world.js');
const texts = await import('../lib/client-mode/x2-texts.js');

const T0 = Date.parse('2026-12-02T10:00:00+02:00');
const codesSent = (w) => w.sent.filter((s) => s.kind === 'code');
const codeCalls = (w) => w.portal.filter((c) => c.fn === 'requestCode');
const clean = (w) => assert.deepEqual(guard.blockedAttempts(), [], `blocked calls in the conversation: ${JSON.stringify(guard.blockedAttempts())}`);

test.beforeEach(() => guard.clearAttempts());

// ── (1) nothing goes out ────────────────────────────────────────────────────
test('guard: the self-test passes — WhatsApp, Telegram, Booster, portal and Morning are blocked', async () => {
  const r = await guard.selfTest();
  assert.equal(r.ok, true);
  assert.equal(r.probes, guard.PROBES.length);
  assert.deepEqual(guard.blockedAttempts(), []); // the probes are not counted
});

test('guard: a real WhatsApp send from the bot\'s own code is blocked and recorded as an outbound attempt', async () => {
  const wa = await import('../lib/wa-send.js');
  await wa.sendWhatsAppMessage({ to: FROM, text: 'לא אמור לצאת', businessId: 'x' }).catch(() => null);
  const out = guard.outboundAttempts();
  assert.equal(out.length, 1);
  assert.equal(out[0].host, 'graph.facebook.com');
});

test('guard: Telegram, Booster and the portal from the bot\'s own code are blocked too', async () => {
  const { sendTelegramText } = await import('../lib/approvals.js');
  await Promise.resolve(sendTelegramText('לא אמור לצאת')).catch(() => null);
  const booster = await import('../lib/booster-client.js');
  await booster.lookupBoosterLeadByPhone(PHONE).catch(() => null);
  const gate = await import('../lib/client-mode/gate.js');
  await gate.portalLookup(PHONE).catch(() => null);
  const hosts = guard.blockedAttempts().map((a) => a.host);
  assert.ok(!hosts.some((h) => !h.endsWith('.invalid') && h !== 'api.telegram.org'), hosts.join(','));
  // every URL the bot builds points at sandbox.invalid, the one fixed host (Telegram) is blocked as outbound
  assert.ok(hosts.includes('sandbox.invalid'), hosts.join(','));
  assert.ok(guard.outboundAttempts().every((a) => a.host === 'api.telegram.org'));
});

test('guard: a fetch to any other host is refused, api.anthropic.com is the only one let through', async () => {
  await assert.rejects(fetch('https://example.com/'), /sandbox: blocked/);
  assert.equal(guard.outboundAttempts().at(-1).host, 'example.com');
  assert.deepEqual([...guard.ALLOWED_HOSTS], ['api.anthropic.com']);
});

test('guard: no real secret in the env — fakes only, URLs at sandbox.invalid, the db at supabase.invalid', () => {
  const env = guard.sandboxEnv({ WHATSAPP_ACCESS_TOKEN: 'EAAG-real', BOOSTER_BOT_LOOKUP_SECRET: 's3cret', ANTHROPIC_API_KEY: 'sk-keep', PORTAL_URL: 'https://portal.divdev.co', OTHER: 'x' });
  assert.equal(env.WHATSAPP_ACCESS_TOKEN, 'sandbox-fake-whatsapp_access_token');
  assert.equal(env.BOOSTER_BOT_LOOKUP_SECRET, 'sandbox-fake-booster_bot_lookup_secret');
  assert.equal(env.ANTHROPIC_API_KEY, 'sk-keep');
  assert.equal(env.PORTAL_URL, 'https://sandbox.invalid');
  assert.equal(env.SUPABASE_URL, 'http://supabase.invalid');
  assert.equal(env.OTHER, 'x');
  for (const [k, v] of Object.entries(process.env)) {
    if (/TOKEN|SECRET/.test(k)) assert.match(String(v), /^sandbox-fake-/, k);
  }
});

// ── (2) five conversations of client-mode-x2.test.js, through the world ─────
test('reproduced: a new number → the welcome only; "יאללה, מתחילים" → the link, then a code in the template', async () => {
  const w = await createWorld({ start: T0 });
  assert.equal(await w.say('שלום, כמה עולה אתר?'), true);
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].kind, 'buttons');
  assert.equal(w.sent[0].text, texts.x2Welcome({ name: 'דיוה' }));
  assert.ok(!w.sent[0].text.includes(texts.VOICE_LINE));
  assert.ok(!w.sent[0].text.includes(QUESTIONNAIRE_URL));
  assert.deepEqual(w.sent[0].buttons.map((b) => b.id), ['x2:start', 'x2:question']);
  assert.equal(codeCalls(w).length, 0);
  await w.say(w.msg.tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w.sent.length, 3);
  assert.ok(w.sent[1].text.includes(QUESTIONNAIRE_URL));
  assert.deepEqual(w.sent[1].buttons.map((b) => b.id), ['x2:code', 'x2:question']);
  assert.equal(w.sent[2].kind, 'code');
  assert.equal(w.sent[2].to, FROM);
  assert.equal(w.sent[2].code, '100001');
  assert.deepEqual(codeCalls(w)[0].args, { phone: PHONE, name: 'דיוה', pkg: null, campaign: null });
  assert.doesNotMatch(JSON.stringify(w.session()), /100001/); // the code is never stored
  clean(w);
});

test('reproduced: repeat requests for a code — one a minute, then the portal limit, never a loop', async () => {
  const w = await createWorld({ start: T0 });
  await w.say('X2-L');
  await w.say(w.msg.tap('x2:start', 'יאללה, מתחילים'));
  w.tick(5 * 1000);
  assert.equal(await w.say('X2-L'), true);
  assert.equal(codeCalls(w).length, 1);
  assert.equal(w.sent.length, 3);
  w.tick(2 * 60 * 1000);
  await w.say('לא קיבלתי קוד');
  assert.equal(codeCalls(w).length, 2);
  assert.equal(w.sent.at(-2).text, texts.x2Resume({ link: QUESTIONNAIRE_URL, newCode: true }));
  assert.equal(w.sent.at(-1).code, '100002');
  w.tick(2 * 60 * 1000);
  await w.say(w.msg.tap('x2:code', 'לשלוח קוד חדש'));
  w.tick(2 * 60 * 1000);
  await w.say('קוד בבקשה');
  assert.equal(codeCalls(w).length, 4);
  assert.equal(codesSent(w).length, 3);
  assert.equal(w.sent.at(-1).text, texts.X2_CODE_WAIT);
  assert.equal(w.sent.at(-1).kind, 'buttons');
  assert.ok(w.sent.at(-1).buttons.some((b) => b.id === 'x2:code'));
  clean(w);
});

test('reproduced: "הכל עובד" under the link → a short closing line, no code, nothing to Diva', async () => {
  const w = await createWorld({ start: T0 });
  await w.say('X2-L');
  await w.say(w.msg.tap('x2:start', 'יאללה, מתחילים'));
  w.tick(3 * 60 * 1000);
  await w.say(w.msg.tap('x2:start', 'יאללה, מתחילים'));
  // "הכל עובד" no longer goes out (tester 4b #33, 23.12); an old tap on it still gets the closing line.
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => b.id), ['x2:code', 'x2:question']);
  const notes = w.notes.length;
  await w.say(w.msg.tap('x2:ok', 'הכל עובד'));
  assert.equal(w.sent.at(-1).text, texts.X2_ALL_GOOD);
  assert.equal(codeCalls(w).length, 1);
  assert.equal(w.notes.length, notes);
  clean(w);
});

test('reproduced: a question → the list, something the list does not cover goes to Diva, then Diva by name', async () => {
  const w = await createWorld({ start: T0 });
  await w.say('X2-L');
  await w.say(w.msg.tap('x2:start', 'יאללה, מתחילים'));
  await w.say(w.msg.tap('x2:question', 'יש לי שאלה'));
  assert.equal(w.sent.at(-1).kind, 'list');
  assert.equal(w.sent.at(-1).text, texts.X2_QUESTIONS_ASK);
  assert.deepEqual(w.sent.at(-1).rows, texts.X2_QUESTION_ROWS);
  await w.say('אפשר אתר בשלוש שפות?');
  assert.equal(w.sent.at(-1).text, texts.X2_DIVA_QUESTION);
  assert.deepEqual(w.sent.at(-1).buttons, texts.X2_DIVA_QUESTION_BUTTONS);
  assert.equal(w.notes.at(-1).kind, 'question');
  await w.say('ועוד שאלה');
  assert.equal(w.sent.at(-1).text, texts.X2_DIVA_QUESTION);
  assert.equal(w.notes.length, 2);
  await w.say('אני רוצה לדבר עם דיוה');
  assert.equal(w.sent.at(-1).text, texts.X2_TALK_DIVA);
  assert.deepEqual(w.sent.at(-1).buttons, texts.X2_TALK_DIVA_BUTTONS);
  assert.equal(w.notes.at(-1).kind, 'contact');
  assert.equal(codeCalls(w).length, 1);
  clean(w);
});

test('reproduced: "לא מעוניינים" → the question (Diva 24.12); "כן, להפסיק" → the ending, opted out, marked in Booster once, no line to Diva', async () => {
  const w = await createWorld({ stage: 'questionnaire', start: T0 });
  await w.say('X2-L');
  const notesBefore = w.notes.length;
  assert.equal(await w.say(w.msg.tap('x2:optout', 'לא מעוניינים')), true);
  assert.equal(w.sent.at(-1).text, texts.X2_OPTOUT_ASK);
  assert.ok(w.session().optout_ask_at);
  await w.say(w.msg.tap('x2:optyes', 'כן, להפסיק'));
  assert.equal(w.sent.at(-1).kind, 'text');
  assert.equal(w.sent.at(-1).text, texts.X2_OPTED_OUT);
  assert.ok(w.session().opted_out_at);
  const optOuts = () => w.booster.filter((c) => c.fn === 'optOutLead');
  assert.deepEqual(optOuts().map((c) => c.args), [{ phone: PHONE, at: w.session().opted_out_at }]);
  assert.equal(w.notes.length, notesBefore);
  w.tick(60 * 1000);
  await w.say('הסר');
  assert.equal(w.sent.at(-1).text, texts.X2_OPTED_OUT);
  assert.equal(optOuts().length, 1);
  await w.say('שלום');
  assert.ok(w.session().opted_out_at);
  clean(w);
});

// ── the world's switches ─────────────────────────────────────────────────────
test('world: the portal down for codes → the welcome; on a code request the "not sure" sentence and Diva told (same as the x2 test)', async () => {
  const w = await createWorld({ start: T0 });
  w.fail.codes = 'down';
  await w.say('X2-L');
  assert.equal(w.notes.length, 0);
  await w.say(w.msg.tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(codesSent(w).length, 0);
  assert.equal(w.sent.at(-1).text, texts.X2_UNSURE);
  assert.ok(w.notes.length >= 1);
  clean(w);
});

test('world: a fresh world forgets the last one, the clock moves and the stage reaches Booster', async () => {
  const a = await createWorld({ start: T0 });
  await a.say('X2-L');
  const b = await createWorld({ stage: 'pay', start: T0 });
  assert.equal(b.session(), null);
  await b.say('היי');                      // welcomed, then back 10 hours later (the x2 test's welcomedYesterday)
  await b.say(b.msg.tap('x2:start', 'יאללה, מתחילים'));
  b.tick(10 * 3600e3);
  assert.equal(b.now(), T0 + 10 * 3600e3);
  await b.say('היי ליזי, אשמח להתחיל את השאלון של חבילות אקספרס');
  assert.deepEqual(b.sent.at(-1).buttons?.map((x) => x.id), ['x2:paylink', 'x2:fix', 'x2:question']);
  clean(b);
});

test('world: a paid client\'s message reaches client mode — the quiet window, the agent (stub), the reply recorded, nothing blocked', async () => {
  const turns = [];
  const agent = async (args) => { turns.push(args); return { reply: 'תשובת בדיקה של ליזי' }; };
  const w = await createWorld({ stage: 'paid', agent });
  assert.equal(await w.say('היי, אפשר לשנות את הטלפון באתר?'), true);
  assert.equal(turns.length, 1);
  assert.match(turns[0].message, /לשנות את הטלפון/);
  assert.equal(w.sent.at(-1)?.text, 'תשובת בדיקה של ליזי');
  assert.equal(w.sent.at(-1).source, 'client-agent');
  const rows = w.db.tables.client_messages ?? [];
  assert.deepEqual(rows.map((r) => r.direction), ['in', 'out']);
  clean(w);
});
