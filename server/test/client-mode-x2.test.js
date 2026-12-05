// Express leads on the bot number (lib/client-mode/x2-entry.js, spec 2026-12-01
// "ליזי (ה1)"): unit checks, then scripted conversations through the real gate
// with a fake portal, a fake store and a fake WhatsApp — nothing is sent.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const gate = await import('../lib/client-mode/gate.js');
const x2 = await import('../lib/client-mode/x2-entry.js');
const texts = await import('../lib/client-mode/x2-texts.js');
const { authCodeBody } = await import('../lib/wa-send.js');

const BIZ = '86efa161-divaz';
const PNID = 'pnid-divaz-555';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const PHONE = '0528250088';
const CONTACT = { name: 'דיוה', clients: [{ client_ref: 'c-1', name: 'לקוח בדיקה' }] };
const T0 = Date.parse('2026-12-02T10:00:00+02:00');

const txt = (body, id = crypto.randomUUID()) => ({ id, type: 'text', text: { body } });
const tap = (id, title) => ({ id: crypto.randomUUID(), type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });

// One world: the switches, the portal, Booster, the bot's store and WhatsApp.
function world({ x2On = true, clientMode = true, contact = null, lead = null, leadLookupErr = null,
  portal = 'ok', sessionErr = null } = {}) {
  process.env.LIZI_X2 = x2On ? 'on' : '';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  const sessions = new Map();
  const sent = [];       // { kind: text|buttons|code, to, text?, buttons?, code? }
  const notes = [];      // { kind, text }
  const codeCalls = [];
  const clientTurns = [];
  let now = T0;
  let issued = 0;

  gate._clearCacheForTest();
  gate._setDbForTest({
    async getBusinessByPhoneNumberId() { return { id: BIZ }; },
    async isClientModeEnabled() { return clientMode; },
    async saveClientMessage() {},
  });
  gate._setPortalLookupForTest(async () => contact);
  gate._setBoosterLookupForTest(async () => { if (leadLookupErr) throw leadLookupErr; return lead; });
  gate._setStanddownForTest(async () => false);
  gate._setHandlerForTest(async (a) => { clientTurns.push(a); });
  gate._setX2HandlerForTest(null);

  x2._setDbForTest({
    async getSession(b, p) { if (sessionErr) throw sessionErr; return sessions.get(`${b}|${p}`) ?? null; },
    async saveSession(row) { sessions.set(`${row.business_id}|${row.phone}`, { ...row }); },
  });
  x2._setDepsForTest({
    now: () => now,
    env: { X2_QUESTIONNAIRE_URL: 'https://divazuc.com/express/questionnaire' },
    async requestCode(args) {
      codeCalls.push(args);
      if (portal === 'down') throw new Error('portal 500');
      // the portal's own limit: 3 an hour per phone
      if (portal === 'limited' || codeCalls.length > 3) return { limited: true };
      issued++;
      return { code: String(100000 + issued) };
    },
    io: {
      async sendText({ to, text }) { sent.push({ kind: 'text', to, text }); return { messages: [{}] }; },
      async sendButtons({ to, text, buttons }) { sent.push({ kind: 'buttons', to, text, buttons }); return { messages: [{}] }; },
      async sendCode({ to, code }) { sent.push({ kind: 'code', to, code }); return { messages: [{}] }; },
      async notify(kind, text) { notes.push({ kind, text }); },
    },
  });

  const say = (message, profileName = 'דיוה צוקר') =>
    gate.routeClientMessage({ phoneNumberId: PNID, from: FROM, message, profileName }, now);
  return {
    say, sent, notes, codeCalls, clientTurns, sessions,
    tick(ms) { now += ms; },
    session: () => sessions.get(`${BIZ}|${PHONE}`),
  };
}

// ── units ───────────────────────────────────────────────────────────────────
test('parseX2: package and campaign from the ready message', () => {
  assert.deepEqual(x2.parseX2('היי, אני רוצה להתחיל אתר · דף נחיתה (קוד X2-L)'), { pkg: 'x2_landing', campaign: null });
  assert.deepEqual(x2.parseX2('קוד x2-s-fb1'), { pkg: 'x2_site', campaign: 'fb1' });
  assert.equal(x2.parseX2('שלום'), null);
  assert.equal(x2.parseX2('AX2-L'), null);
  // no code: the package from the words of the site's message (03.12.2026)
  assert.deepEqual(x2.parseX2('היי, אני רוצה להתחיל אתר · דף נחיתה'), { pkg: 'x2_landing', campaign: null });
  assert.deepEqual(x2.parseX2('היי, אני רוצה להתחיל אתר · אתר תדמית'), { pkg: 'x2_site', campaign: null });
  assert.equal(x2.parseX2('היי, אני רוצה להתחיל אתר בחבילות אקספרס'), null);
  // a code still wins over the words
  assert.deepEqual(x2.parseX2('אתר תדמית (קוד X2-L-fb1)'), { pkg: 'x2_landing', campaign: 'fb1' });
  assert.equal(x2.parseX2('X2-Q'), null);
});

test('asksForDiva: only an explicit wish to talk to Diva', () => {
  assert.equal(x2.asksForDiva('אפשר לדבר עם דיוה?'), true);
  assert.equal(x2.asksForDiva('שדיוה תתקשר אליי'), true);
  assert.equal(x2.asksForDiva('דיוה בנתה לחברה שלי אתר'), false);
  assert.equal(x2.asksForDiva('אפשר לדבר עם מישהו?'), false);
});

test('firstName: a plain first word only', () => {
  assert.equal(x2.firstName('דיוה צוקר'), 'דיוה');
  assert.equal(x2.firstName('Dana'), 'Dana');
  assert.equal(x2.firstName('🌸🌸'), null);
  assert.equal(x2.firstName(''), null);
});

test('texts: plural, no "אנחנו", no service name, the fixed sentences word for word', () => {
  const all = [texts.x2Welcome({ name: 'דנה', link: 'L' }), texts.x2Resume({ link: 'L', newCode: true }),
    texts.x2Resume({ link: 'L', newCode: false }), texts.X2_CODE_WAIT, texts.X2_ASK];
  for (const t of all) {
    assert.doesNotMatch(t, /אנחנו|חבילות אקספרס|לדבר עם דיוה/);
    assert.match(t, /\?/); // ends with a question
  }
  assert.match(all[0], /^שלום דנה, כאן ליזי, העוזרת של דיוה אוסט\./);
  assert.equal(texts.X2_UNSURE, 'אני לא בטוחה לגבי זה. אבדוק עם דיוה ואחזור אליכם.');
  assert.equal(texts.X2_HANDOFF_DIVA, 'אין שום בעיה, אני מעבירה את זה לדיוה, והיא תיצור איתכם קשר בקרוב.');
  for (const b of [...texts.WELCOME_BUTTONS, ...texts.RESEND_BUTTONS]) assert.ok(b.title.length <= 20, b.title);
  assert.ok(![...texts.WELCOME_BUTTONS, ...texts.RESEND_BUTTONS].some((b) => /דיוה/.test(b.title)));
});

test('authCodeBody: the code in the body and in the copy-code button', () => {
  const b = authCodeBody({ to: FROM, code: '123456' });
  assert.equal(b.template.name, 'login_code');
  assert.equal(b.template.language.code, 'he');
  assert.deepEqual(b.template.components[0], { type: 'body', parameters: [{ type: 'text', text: '123456' }] });
  assert.deepEqual(b.template.components[1], { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '123456' }] });
});

test('requestCode: signed POST /bot/x/code; 429 = limited; no code = error', async () => {
  const env = { PORTAL_URL: 'https://portal.test', BOT_SECRET: 's3cret' };
  let seen;
  const ok = await x2.requestCode({ phone: PHONE, name: 'דיוה', pkg: 'x2_landing' }, {
    env, fetchFn: async (url, init) => { seen = { url, init }; return new Response(JSON.stringify({ code: '654321', phone_norm: PHONE }), { status: 200 }); },
  });
  assert.deepEqual(ok, { code: '654321' });
  assert.equal(seen.url, 'https://portal.test/bot/x/code');
  assert.deepEqual(JSON.parse(seen.init.body), { phone_norm: PHONE, name: 'דיוה', pkg: 'x2_landing' });
  const h = seen.init.headers;
  const expect = crypto.createHmac('sha256', 's3cret').update(`${h['x-bridge-timestamp']}.${h['x-bridge-nonce']}.${seen.init.body}`).digest('hex');
  assert.equal(h['x-bridge-signature'], expect);
  assert.deepEqual(await x2.requestCode({ phone: PHONE }, { env, fetchFn: async () => new Response('{}', { status: 429 }) }), { limited: true });
  await assert.rejects(x2.requestCode({ phone: PHONE }, { env, fetchFn: async () => new Response('{}', { status: 200 }) }));
  await assert.rejects(x2.requestCode({ phone: PHONE }, { env: {}, fetchFn: async () => new Response('{}') }), /BOT_SECRET/);
});

// ── conversations ───────────────────────────────────────────────────────────
test('switch off (default): a new number goes to the leads bot, nothing sent', async () => {
  const w = world({ x2On: false, clientMode: false });
  assert.equal(await w.say(txt('היי, אני רוצה להתחיל אתר (קוד X2-L)')), false);
  assert.equal(w.sent.length, 0);
});

test('conversation: a new number → welcome with the link, then a code in the template', async () => {
  const w = world();
  assert.equal(await w.say(txt('שלום, כמה עולה אתר?')), true);
  assert.equal(w.sent.length, 2);
  assert.equal(w.sent[0].kind, 'buttons');
  assert.match(w.sent[0].text, /^שלום דיוה, כאן ליזי, העוזרת של דיוה אוסט\. כיף שכתבתם!/);
  assert.match(w.sent[0].text, /https:\/\/divazuc\.com\/express\/questionnaire/);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.id), ['x2:start', 'x2:question']);
  assert.deepEqual(w.sent[1], { kind: 'code', to: FROM, code: '100001' });
  assert.deepEqual(w.codeCalls[0], { phone: PHONE, name: 'דיוה', pkg: null, campaign: null });
  // the code is never stored
  assert.doesNotMatch(JSON.stringify(w.session()), /100001/);
  assert.equal(w.clientTurns.length, 0);
});

test('conversation: X2 code in the text → package and campaign go to the portal', async () => {
  const w = world({ lead: { status: 'awaiting_payment' } }); // X2 wins over an old lead
  assert.equal(await w.say(txt('היי, אני רוצה להתחיל אתר · אתר תדמית (קוד X2-S-fb1)')), true);
  assert.deepEqual(w.codeCalls[0], { phone: PHONE, name: 'דיוה', pkg: 'x2_site', campaign: 'fb1' });
  assert.equal(w.session().pkg, 'x2_site');
  assert.equal(w.sent.filter((s) => s.kind === 'code').length, 1);
});

test('conversation: an existing client keeps client mode, even with an X2 code', async () => {
  const w = world({ contact: CONTACT });
  assert.equal(await w.say(txt('X2-L')), true);
  assert.equal(w.clientTurns.length, 1);
  assert.equal(w.sent.length, 0);
  assert.equal(w.codeCalls.length, 0);
});

test('conversation: a client while client mode is off → leads, as before', async () => {
  const w = world({ contact: CONTACT, clientMode: false });
  assert.equal(await w.say(txt('שלום')), false);
  assert.equal(w.clientTurns.length, 0);
  assert.equal(w.sent.length, 0);
});

test('conversation: an old lead (Booster status not express) is now claimed, with or without a code', async () => {
  const w = world({ lead: { status: 'awaiting_meeting' } });
  assert.equal(await w.say(txt('היי')), true);
  assert.equal(w.sent[0].kind, 'buttons');
  assert.match(w.sent[0].text, /כיף שכתבתם/);
  assert.equal(w.sent.filter((s) => s.kind === 'code').length, 1);
  assert.deepEqual(w.codeCalls[0], { phone: PHONE, name: 'דיוה', pkg: null, campaign: null });
  const w2 = world({ lead: { status: 'awaiting_payment' } });
  assert.equal(await w2.say(txt('היי, אני רוצה להתחיל אתר · דף נחיתה')), true);
  assert.equal(w2.codeCalls[0].pkg, 'x2_landing');
  assert.equal(w2.clientTurns.length, 0);
});

test('conversation: the order button without a code — package from the words, none for "בחבילות אקספרס"', async () => {
  const w = world();
  await w.say(txt('היי, אני רוצה להתחיל אתר · אתר תדמית'));
  assert.equal(w.codeCalls[0].pkg, 'x2_site');
  assert.equal(w.session().pkg, 'x2_site');
  const w2 = world();
  await w2.say(txt('היי, אני רוצה להתחיל אתר בחבילות אקספרס'));
  assert.equal(w2.codeCalls[0].pkg, null);
});

test('claimsX2: a number known to the leads bot is claimed (no leads-bot lookup any more)', async () => {
  const w = world();
  assert.equal(typeof (await x2.claimsX2({ businessId: BIZ, from: FROM, message: txt('שלום') }, { lookupLead: async () => null })), 'object');
  assert.equal(await w.say(txt('שלום')), true);
});

test('conversation: a Booster lookup failure no longer sends the message to the leads bot', async () => {
  const w = world({ leadLookupErr: new Error('booster down') });
  assert.equal(await w.say(txt('שלום')), true);
  assert.equal(w.sent[0].kind, 'buttons');
  assert.equal(w.sent.filter((s) => s.kind === 'code').length, 1);
});

test('conversation: a pre-payment x2 lead in Booster → X2 flow', async () => {
  const w = world({ lead: { status: 'x2_filling' } });
  assert.equal(await w.say(txt('שלום')), true);
  assert.equal(w.sent[0].kind, 'buttons');
});

test('conversation: repeat requests for a code — one a minute, then the portal limit, never a loop', async () => {
  const w = world();
  await w.say(txt('X2-L'));                       // welcome + code 1
  w.tick(5 * 1000);
  assert.equal(await w.say(txt('X2-L')), true);   // a burst: silent, no portal call
  assert.equal(w.codeCalls.length, 1);
  assert.equal(w.sent.length, 2);

  w.tick(2 * 60 * 1000);
  await w.say(txt('לא קיבלתי קוד'));              // code 2, with the link again
  assert.equal(w.codeCalls.length, 2);
  assert.match(w.sent.at(-2).text, /קוד כניסה חדש מגיע/);
  assert.equal(w.sent.at(-1).code, '100002');

  w.tick(2 * 60 * 1000);
  await w.say(tap('x2:code', 'לשלוח קוד חדש'));    // code 3
  w.tick(2 * 60 * 1000);
  await w.say(txt('קוד בבקשה'));                  // the portal refuses the 4th
  assert.equal(w.codeCalls.length, 4);
  assert.equal(w.sent.filter((s) => s.kind === 'code').length, 3);
  assert.equal(w.sent.at(-1).text, texts.X2_CODE_WAIT);
});

test('conversation: "מתחילים" while the code is live → the link, no new code', async () => {
  const w = world();
  await w.say(txt('X2-L'));
  w.tick(3 * 60 * 1000);
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w.codeCalls.length, 1);
  assert.match(w.sent.at(-1).text, /הקוד נמצא בהודעה הקודמת/);
  w.tick(15 * 60 * 1000);                         // expired → a new one
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w.codeCalls.length, 2);
});

test('conversation: a question, then something Lizi does not know, then Diva by name', async () => {
  const w = world();
  await w.say(txt('X2-L'));
  await w.say(tap('x2:question', 'יש לי שאלה'));
  assert.equal(w.sent.at(-1).text, texts.X2_ASK);
  await w.say(txt('אפשר אתר בשלוש שפות?'));
  assert.equal(w.sent.at(-1).text, texts.X2_UNSURE);
  assert.equal(w.notes.at(-1).kind, 'question');
  const before = w.sent.length;
  await w.say(txt('ועוד שאלה'));                  // the sentence once in 30 minutes; Diva still told
  assert.equal(w.sent.length, before);
  assert.equal(w.notes.length, 2);
  await w.say(txt('אני רוצה לדבר עם דיוה'));
  assert.equal(w.sent.at(-1).text, texts.X2_HANDOFF_DIVA);
  assert.equal(w.notes.at(-1).kind, 'contact');
  assert.equal(w.codeCalls.length, 1);
});

test('conversation: the portal is down → the welcome, the "not sure" sentence, and Diva told', async () => {
  const w = world({ portal: 'down' });
  assert.equal(await w.say(txt('X2-L')), true);
  assert.deepEqual(w.sent.map((s) => s.kind), ['buttons', 'text']);
  assert.equal(w.sent[1].text, texts.X2_UNSURE);
  assert.match(w.notes[0].text, /קוד כניסה/);
});

test('store error: claimed anyway, with or without a code', async () => {
  assert.equal(await world({ sessionErr: new Error('no table') }).say(txt('שלום')), true);
  const w = world({ sessionErr: new Error('no table') });
  assert.equal(await w.say(txt('X2-L')), true);
  assert.equal(w.sent[0].kind, 'buttons');
});

test('a session older than 30 days starts over with the welcome', async () => {
  const w = world();
  await w.say(txt('X2-L'));
  w.tick(31 * 24 * 3600 * 1000);
  await w.say(txt('שלום שוב'));
  assert.equal(w.sent.filter((s) => s.kind === 'buttons' && /כיף שכתבתם/.test(s.text)).length, 2);
});

test('another business on the same server: LIZI_X2=on never takes its new numbers', async () => {
  const w = world();
  process.env.LIZI_X2_BUSINESS_ID = 'some-other-business';
  assert.equal(await w.say(txt('X2-L')), false);
  delete process.env.LIZI_X2_BUSINESS_ID;
  assert.equal(await w.say(txt('X2-L')), false);
  assert.equal(w.sent.length, 0);
});
