// Express leads on the bot number (lib/client-mode/x2-entry.js, spec 2026-12-01
// "ליזי (ה1)"): unit checks, then scripted conversations through the real gate
// with a fake portal, a fake store and a fake WhatsApp — nothing is sent.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const gate = await import('../lib/client-mode/gate.js');
gate._setConfirmWaitForTest(async () => false); // x2-confirm.js has its own tests
const x2 = await import('../lib/client-mode/x2-entry.js');
const optout = await import('../lib/client-mode/x2-optout.js');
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

let lastOptoutDeps = null;
const optoutDepsOf = () => lastOptoutDeps;
// One world: the switches, the portal, Booster, the bot's store and WhatsApp.
function world({ payCheck, x2On = true, clientMode = true, contact = null, lead = null, leadLookupErr = null, leadsBot = false,
  portal = 'ok', sessionErr = null, faq = false, extend = { ok: true, keepUntil: '2026-12-07' }, optOut = { ok: true } } = {}) {
  process.env.LIZI_X2 = x2On ? 'on' : '';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  const sessions = new Map();
  const sent = [];       // { kind: text|buttons|code, to, text?, buttons?, code? }
  const notes = [];      // { kind, text }
  const codeCalls = [];
  const clientTurns = [];
  const extendCalls = [];
  const optOutCalls = [];
  let now = T0;
  let issued = 0;

  gate._clearCacheForTest();
  gate._setDbForTest({
    async getBusinessByPhoneNumberId() { return { id: BIZ }; },
    async isClientModeEnabled() { return clientMode; },
    async saveClientMessage() {},
  });
  gate._setPortalLookupForTest(async () => contact);
  gate._setBoosterLookupForTest(async () => { if (leadLookupErr) throw leadLookupErr; return typeof lead === 'function' ? lead() : lead; });
  gate._setStanddownForTest(async () => false);
  gate._setHandlerForTest(async (a) => { clientTurns.push(a); });
  gate._setX2HandlerForTest(null);
  gate._setChangeNotesForTest(async () => false); // no real Booster/Supabase call per message

  x2._setDbForTest({
    async getSession(b, p) { if (sessionErr) throw sessionErr; return sessions.get(`${b}|${p}`) ?? null; },
    // an upsert keeps the columns the row does not carry (confirmed_at …), as Supabase does
    async saveSession(row) { const k = `${row.business_id}|${row.phone}`; sessions.set(k, { ...(sessions.get(k) ?? {}), ...row }); },
  });
  x2._setDepsForTest({
    now: () => now,
    env: { X2_QUESTIONNAIRE_URL: 'https://divazuc.com/express/questionnaire', ...(faq ? { LIZI_X2_FAQ: 'on' } : {}) },
    async extendLead(args) { extendCalls.push(args); return extend; },
    async optOutLead(args) { optOutCalls.push(args); return optOut; },
    ...(payCheck ? { payCheck } : {}),
    async lookupLead() { if (leadLookupErr) throw leadLookupErr; return typeof lead === 'function' ? lead() : lead; },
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
      async sendList({ to, text, rows }) { sent.push({ kind: 'list', to, text, rows }); return { messages: [{}] }; },
      async sendCode({ to, code }) { sent.push({ kind: 'code', to, code }); return { messages: [{}] }; },
      async notify(kind, text) { notes.push({ kind, text }); },
    },
  });

  // "הסר" of a paying client (x2-optout.js): the same WhatsApp, Booster and store; the menus off.
  const resent = [];
  optout._setDepsForTest(lastOptoutDeps = {
    now: () => now,
    menus: { menusOn: () => false },
    lastQuestion: { openQuestionOf: () => null, KEEP_MS: 7 * 24 * 3600 * 1000 },
    io: {
      async sendText({ to, text }) { sent.push({ kind: 'text', to, text }); return { messages: [{}] }; },
      async sendButtons({ to, text, buttons }) { sent.push({ kind: 'buttons', to, text, buttons }); return { messages: [{}] }; },
      async resend(q) { resent.push(q); sent.push({ kind: 'buttons', to: FROM, text: q.args.text, buttons: q.args.buttons }); },
      async notify(text) { notes.push({ kind: 'question', text }); },
      async standdown() { return false; },
      async lookupLead() { if (leadLookupErr) throw leadLookupErr; return typeof lead === 'function' ? lead() : lead; },
      async session(b, p) { return sessions.get(`${b}|${p}`) ?? null; },
    },
  });

  const say = (message, profileName = 'דיוה צוקר') =>
    gate.routeClientMessage({ phoneNumberId: PNID, from: FROM, message, profileName }, now);
  return {
    say, sent, notes, codeCalls, clientTurns, sessions, extendCalls, optOutCalls, resent,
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
  // "נציג" is always heard (task b7c3e912), alone or asking to talk / be passed on — never as content of the site.
  for (const t of ['נציג', 'נציג.', 'נציגה', 'נציג בבקשה', 'אני רוצה לדבר עם נציג', 'תעבירו אותי לנציג', 'אפשר לדבר עם מישהו?', 'בן אדם בבקשה', 'אפשר לדבר עם בן אדם?']) {
    assert.equal(x2.asksForDiva(t), true, t);
  }
  for (const t of ['תוסיפו תמונה של הנציג שלנו', 'הנציג שלנו יופיע בעמוד הבית', 'מה המחיר?', 'שלום', 'מישהו שאל אותי על האתר']) {
    assert.equal(x2.asksForDiva(t), false, t);
  }
});

test('firstName: a plain first word only', () => {
  assert.equal(x2.firstName('דיוה צוקר'), 'דיוה');
  assert.equal(x2.firstName('Dana'), 'Dana');
  assert.equal(x2.firstName('🌸🌸'), null);
  assert.equal(x2.firstName(''), null);
});

test('texts: plural, no "אנחנו", no service name, the fixed sentences word for word', () => {
  const all = [texts.x2Welcome({ name: 'דנה' }), texts.x2Resume({ link: 'L', newCode: true }),
    texts.x2Resume({ link: 'L', newCode: false }), texts.X2_CODE_WAIT, texts.X2_QUESTIONS_ASK];
  for (const t of all) assert.doesNotMatch(t, /אנחנו|חבילות אקספרס|לדבר עם דיוה/);
  // Diva 06.12: a choice shows its buttons and never the voice line.
  for (const t of all) assert.ok(!t.includes(texts.VOICE_LINE), t);
  // The welcome (flowchart 23.12, [חדש 1]): who Lizi is and what to prepare — no link, no code.
  assert.match(all[0], /^היי, נעים מאוד דנה! אני ליזי, מנהלת האתר הווירטואלית של דיוה, ואני כאן ללוות אתכם בתהליך\./);
  assert.doesNotMatch(all[0], /https?:|קוד הכניסה/);
  assert.match(texts.x2Welcome({ name: null }), /^היי, נעים מאוד! אני ליזי,/);
  // [חדש 30]: the link now, the code in the next message; a second start while the code is live points back at it
  assert.equal(all[1], 'הנה הקישור לשאלון: L. קוד הכניסה מגיע אליכם בהודעה הבאה, והוא תקף ל-10 דקות.');
  assert.match(all[2], /הקוד נמצא בהודעה הקודמת/);
  assert.equal(texts.X2_QUESTIONS_ASK, 'בשמחה. על מה השאלה?');
  assert.deepEqual(texts.WELCOME_BUTTONS.map((b) => b.title), ['יאללה, מתחילים', 'יש לי שאלה']);
  // under the link: a new code or a question (no "הכל עובד" any more)
  assert.deepEqual(texts.RESEND_BUTTONS.map((b) => b.id), ['x2:code', 'x2:question']);
  assert.deepEqual(texts.RESEND_BUTTONS.map((b) => b.title), ['לשלוח קוד חדש', 'יש לי שאלה']);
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

test('conversation: a new number → the welcome only (no link, no code); "יאללה, מתחילים" → the link, then a code in the template', async () => {
  const w = world();
  assert.equal(await w.say(txt('שלום, כמה עולה אתר?')), true);
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].kind, 'buttons');
  assert.equal(w.sent[0].text, texts.x2Welcome({ name: 'דיוה' }));
  assert.ok(!w.sent[0].text.includes(texts.VOICE_LINE));
  assert.doesNotMatch(w.sent[0].text, /https?:/);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.id), ['x2:start', 'x2:question']);
  assert.equal(w.codeCalls.length, 0);
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w.sent.length, 3);
  assert.equal(w.sent[1].kind, 'buttons');
  assert.equal(w.sent[1].text, texts.x2Resume({ link: 'https://divazuc.com/express/questionnaire', newCode: true }));
  assert.deepEqual(w.sent[1].buttons.map((b) => b.id), ['x2:code', 'x2:question']);
  assert.deepEqual(w.sent[2], { kind: 'code', to: FROM, code: '100001' });
  assert.deepEqual(w.codeCalls[0], { phone: PHONE, name: 'דיוה', pkg: null, campaign: null });
  // the code is never stored
  assert.doesNotMatch(JSON.stringify(w.session()), /100001/);
  assert.equal(w.clientTurns.length, 0);
});

test('conversation: X2 code in the text → package and campaign are kept, and go to the portal with the code', async () => {
  const w = world({ lead: { status: 'awaiting_payment' } }); // X2 wins over an old lead
  assert.equal(await w.say(txt('היי, אני רוצה להתחיל אתר · אתר תדמית (קוד X2-S-fb1)')), true);
  assert.equal(w.codeCalls.length, 0);
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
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

test('conversation: a client while client mode is off → Lizi of the express, never the old leads bot (tester 4b #1)', async () => {
  const w = world({ contact: CONTACT, clientMode: false });
  assert.equal(await w.say(txt('שלום')), true);
  assert.equal(w.clientTurns.length, 0);
  assert.ok(w.sent.length >= 1);
});

test('conversation: an old lead (Booster status not express) is now claimed, with or without a code', async () => {
  const w = world({ lead: { status: 'awaiting_meeting' } });
  assert.equal(await w.say(txt('היי')), true);
  assert.equal(w.sent[0].kind, 'buttons');
  assert.match(w.sent[0].text, /נעים מאוד/);
  assert.equal(w.sent.filter((s) => s.kind === 'code').length, 0);
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w.sent.filter((s) => s.kind === 'code').length, 1);
  assert.deepEqual(w.codeCalls[0], { phone: PHONE, name: 'דיוה', pkg: null, campaign: null });
  const w2 = world({ lead: { status: 'awaiting_payment' } });
  assert.equal(await w2.say(txt('היי, אני רוצה להתחיל אתר · דף נחיתה')), true);
  await w2.say(tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w2.codeCalls[0].pkg, 'x2_landing');
  assert.equal(w2.clientTurns.length, 0);
});

test('conversation: the order button without a code — package from the words, none for "בחבילות אקספרס"', async () => {
  const w = world();
  await w.say(txt('היי, אני רוצה להתחיל אתר · אתר תדמית'));
  assert.equal(w.session().pkg, 'x2_site');
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w.codeCalls[0].pkg, 'x2_site');
  const w2 = world();
  await w2.say(txt('היי, אני רוצה להתחיל אתר בחבילות אקספרס'));
  await w2.say(tap('x2:start', 'יאללה, מתחילים'));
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
  assert.equal(w.sent.filter((s) => s.kind === 'code').length, 0);
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w.sent.filter((s) => s.kind === 'code').length, 1);
});

test('conversation: a pre-payment x2 lead in Booster → X2 flow', async () => {
  const w = world({ lead: { status: 'x2_filling' } });
  assert.equal(await w.say(txt('שלום')), true);
  assert.equal(w.sent[0].kind, 'buttons');
});

test('conversation: the order button again a day later (no package in the words) → the link and a new code, not the "not sure" sentence', async () => {
  const w = world();
  await w.say(txt('היי, אני רוצה להתחיל אתר · דף נחיתה'));   // the welcome
  await w.say(tap('x2:start', 'יאללה, מתחילים'));              // the link + code 1
  w.tick(11 * 3600 * 1000);
  await w.say(txt('היי, אני רוצה להתחיל אתר בחבילות אקספרס'));
  assert.equal(w.codeCalls.length, 2);
  assert.match(w.sent.at(-2).text, /express.questionnaire/);
  assert.equal(w.sent.at(-1).kind, 'code');
  assert.equal(w.notes.length, 0);
  assert.equal(w.session().pkg, 'x2_landing');
});

test('conversation: repeat requests for a code — one a minute, then the portal limit, never a loop', async () => {
  const w = world();
  await w.say(txt('X2-L'));                       // the welcome
  await w.say(tap('x2:start', 'יאללה, מתחילים'));  // the link + code 1
  w.tick(5 * 1000);
  assert.equal(await w.say(txt('X2-L')), true);   // a burst: silent, no portal call
  assert.equal(w.codeCalls.length, 1);
  assert.equal(w.sent.length, 3);

  w.tick(2 * 60 * 1000);
  await w.say(txt('לא קיבלתי קוד'));              // code 2, with the link again
  assert.equal(w.codeCalls.length, 2);
  assert.equal(w.sent.at(-2).text, texts.x2Resume({ link: 'https://divazuc.com/express/questionnaire', newCode: true }));
  assert.equal(w.sent.at(-1).code, '100002');

  w.tick(2 * 60 * 1000);
  await w.say(tap('x2:code', 'לשלוח קוד חדש'));    // code 3
  w.tick(2 * 60 * 1000);
  await w.say(txt('קוד בבקשה'));                  // the portal refuses the 4th
  assert.equal(w.codeCalls.length, 4);
  assert.equal(w.sent.filter((s) => s.kind === 'code').length, 3);
  assert.equal(w.sent.at(-1).text, texts.X2_CODE_WAIT);
  // a button for "לשלוח קוד חדש", no option only by typing, no voice line
  assert.equal(w.sent.at(-1).kind, 'buttons');
  assert.ok(w.sent.at(-1).buttons.some((b) => b.id === 'x2:code'));
  assert.ok(!w.sent.at(-1).text.includes(texts.VOICE_LINE));
});

test('conversation: "מתחילים" while the code is live → the link, no new code', async () => {
  const w = world();
  await w.say(txt('X2-L'));
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w.codeCalls.length, 1);
  w.tick(3 * 60 * 1000);
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w.codeCalls.length, 1);
  assert.equal(w.sent.at(-1).text, texts.x2Resume({ link: 'https://divazuc.com/express/questionnaire', newCode: false }));
  assert.match(w.sent.at(-1).text, /הקוד נמצא בהודעה הקודמת/);
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => b.id), ['x2:code', 'x2:question']);
  w.tick(15 * 60 * 1000);                         // expired → a new one
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w.codeCalls.length, 2);
});

test('conversation: "הכל עובד" under the link → a short closing line, no code, nothing to Diva', async () => {
  const w = world();
  await w.say(txt('X2-L'));
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  w.tick(3 * 60 * 1000);
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  // the button is gone from the new messages, but an old message's tap still gets the closing line
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => b.id), ['x2:code', 'x2:question']);
  const notes = w.notes.length;
  await w.say(tap('x2:ok', 'הכל עובד'));
  assert.equal(w.sent.at(-1).text, texts.X2_ALL_GOOD);
  assert.equal(w.codeCalls.length, 1);
  assert.equal(w.notes.length, notes);
});

test('conversation: a question → the list; a question the list does not cover goes to Diva ([חדש 40]); Diva by name → a free talk', async () => {
  const w = world();
  await w.say(txt('X2-L'));
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  await w.say(tap('x2:question', 'יש לי שאלה'));
  assert.deepEqual(w.sent.at(-1), { kind: 'list', to: FROM, text: texts.X2_QUESTIONS_ASK, rows: texts.X2_QUESTION_ROWS });
  await w.say(txt('אפשר אתר בשלוש שפות?'));
  assert.equal(w.sent.at(-1).text, texts.X2_DIVA_QUESTION);
  assert.deepEqual(w.sent.at(-1).buttons, texts.X2_DIVA_QUESTION_BUTTONS);
  assert.equal(w.notes.at(-1).kind, 'question');
  assert.equal(w.notes.length, 1);
  await w.say(txt('ועוד שאלה'));                  // every written question reaches Diva, no "not sure" sentence
  assert.equal(w.sent.at(-1).text, texts.X2_DIVA_QUESTION);
  assert.equal(w.notes.length, 2);
  assert.ok(!w.sent.some((m) => m.text === texts.X2_UNSURE));
  await w.say(txt('אני רוצה לדבר עם דיוה'));
  assert.equal(w.sent.at(-1).text, texts.X2_TALK_DIVA);
  assert.deepEqual(w.sent.at(-1).buttons, texts.X2_TALK_DIVA_BUTTONS);
  assert.equal(w.notes.at(-1).kind, 'contact');
  assert.equal(w.codeCalls.length, 1);
});

test('conversation: a question with no question mark in the middle of the questionnaire goes to Diva ([חדש 40]), never the link or the reminder (tester 24.12, x2-92)', async () => {
  const asks = [
    'אני לא בטוח אם אפשר לחבר את האתר שלי בחבילת אקספרס לחנות שלי בשופיפיי, או שזה לא עובד ביחד בכלל, ורציתי לשאול לפני שאני משלם',
    'רגע, בעצם אני באמצע הבחירה של החבילה, ורציתי לדעת קודם אם אפשר לחבר את האתר לשופיפיי',
  ];
  for (const q of asks) {
    const w = world();
    await w.say(txt('X2-L'));
    await w.say(tap('x2:start', 'יאללה, מתחילים'));
    const codes = w.codeCalls.length;
    w.tick(60 * 60 * 1000);
    await w.say(txt(q));
    assert.equal(w.sent.at(-1).text, texts.X2_DIVA_QUESTION, JSON.stringify(w.sent.at(-1)));
    assert.deepEqual(w.sent.at(-1).buttons, texts.X2_DIVA_QUESTION_BUTTONS);
    assert.equal(w.notes.at(-1).kind, 'question');
    assert.equal(w.codeCalls.length, codes);
  }
  // Not questions, still the way back: "להמשיך", "לשלם", "רציתי לשלם".
  for (const t of ['להמשיך', 'לשלם', 'רציתי לשלם', 'אשמח להתחיל את השאלון']) {
    assert.equal(texts.isQuestion(t), false, t);
    assert.equal(x2.wantsResume(t), true, t);
  }
});

test('conversation: list rows with FAQ off go to Diva, with FAQ on get an answer; a written question a topic covers gets the answer and no line to Diva', async () => {
  const row = (id, title) => ({ id: crypto.randomUUID(), type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title } } });
  const off = world();
  await off.say(txt('X2-L'));
  await off.say(tap('x2:question', 'יש לי שאלה'));
  await off.say(row('x2q:cancel', 'ביטול והחזר'));
  assert.equal(off.sent.at(-1).text, texts.X2_DIVA_QUESTION);
  assert.equal(off.notes.at(-1).kind, 'question');
  const w = world({ faq: true });
  await w.say(txt('X2-L'));
  await w.say(tap('x2:question', 'יש לי שאלה'));
  await w.say(row('x2q:cancel', 'ביטול והחזר'));
  assert.equal(w.sent.at(-1).text, texts.X2_QUESTION_ANSWERS['x2q:cancel']({}));
  assert.deepEqual(w.sent.at(-1).buttons, texts.X2_QUESTION_AFTER_BUTTONS);
  assert.equal(w.notes.length, 0);
  await w.say(txt('אפשר לבטל?'));
  assert.equal(w.notes.length, 0);
  assert.ok(w.sent.at(-1).text.startsWith(texts.X2_QUESTION_ANSWERS['x2q:cancel']({})));
});

test('conversation: "לדבר עם דיוה" → the next free message goes to Diva once, Lizi is silent, "לחזור לתהליך" ends it', async () => {
  const w = world();
  await w.say(txt('X2-L'));
  await w.say(txt('אפשר לדבר עם דיוה?'));
  assert.equal(w.sent.at(-1).text, texts.X2_TALK_DIVA);
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => b.id), ['x2d:back']);
  assert.equal(w.notes.at(-1).kind, 'contact');
  const sent = w.sent.length;
  const notes = w.notes.length;
  await w.say(txt('הנה מה שרציתי להגיד'));
  assert.equal(w.sent.length, sent);               // Lizi sends nothing
  assert.equal(w.notes.length, notes + 1);         // …and Diva gets the message once
  assert.match(w.notes.at(-1).text, /הנה מה שרציתי להגיד/);
  await w.say(txt('ועוד משהו'));
  assert.equal(w.sent.length, sent);
  assert.equal(w.notes.length, notes + 1);
  await w.say(tap('x2d:back', 'לחזור לתהליך'));
  assert.equal(w.sent.at(-1).kind, 'buttons');
  assert.equal(w.sent.length, sent + 1);
});

test('conversation: any other text → the reminder with the stage line; the second in 30 minutes → "כדי שלא ניתקע"; from the third Diva gets a line', async () => {
  const w = world();
  await w.say(txt('X2-L'));
  await w.say(txt('היי'));
  const s = texts.whereStopped({ place: 'start' });
  assert.deepEqual(w.sent.at(-1), { kind: 'buttons', to: FROM, text: `${texts.REMIND_OPENING}\n${s.text}`, buttons: s.buttons });
  assert.equal(w.notes.length, 0);
  // a second text within a minute is part of the same burst: one answer (flowchart 23.12, x2-119)
  const n = w.sent.length;
  await w.say(txt('רגע'));
  assert.equal(w.sent.length, n);
  w.tick(2 * 60 * 1000);
  await w.say(txt('😀'));
  assert.equal(w.sent.at(-1).text, texts.X2_STUCK);
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => b.id), [s.buttons[0].id, 'x2:question', 'x2q:diva']);
  assert.equal(w.notes.length, 0);
  w.tick(2 * 60 * 1000);
  await w.say(txt('שלום'));
  assert.equal(w.sent.at(-1).text, texts.X2_STUCK);
  assert.equal(w.notes.length, 1);
  assert.equal(w.notes.at(-1).kind, 'question');
});

test('conversation: the portal is down → the welcome alone, and only on a code request the "not sure" sentence and Diva told', async () => {
  const w = world({ portal: 'down' });
  assert.equal(await w.say(txt('X2-L')), true);
  assert.deepEqual(w.sent.map((s) => s.kind), ['buttons']);
  assert.equal(w.notes.length, 0);
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  // no link that says "the code comes in the next message" when no code will come (real environment 24.12)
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
  assert.equal(w.sent.filter((s) => s.kind === 'buttons' && /נעים מאוד/.test(s.text)).length, 2);
});

test('another business on the same server: LIZI_X2=on never takes its new numbers', async () => {
  const w = world();
  process.env.LIZI_X2_BUSINESS_ID = 'some-other-business';
  assert.equal(await w.say(txt('X2-L')), false);
  delete process.env.LIZI_X2_BUSINESS_ID;
  assert.equal(await w.say(txt('X2-L')), false);
  assert.equal(w.sent.length, 0);
});

// ── "לא מעוניינים" / "הסר" (spec §9 rule 8) ────────────────────────────────
test('wantsOptOut: the whole message only', () => {
  for (const t of ['הסר', '"הסר"', 'הסר.', 'לא מעוניינים', 'לא מעוניינת', 'הסירו אותי', 'STOP']) assert.equal(x2.wantsOptOut(t), true, t);
  for (const t of ['מה קורה אם לא מעוניינים בדומיין?', 'איך מסירים את הלוגו', 'הסר את התמונה מהשאלון', 'שלום', '']) assert.equal(x2.wantsOptOut(t), false, t);
});

// "הסר" by the stage (Diva 24.12.2026 09:27–09:28): a lead is asked first, a paying client is never removed.
const ASK_IDS = ['x2:optyes', 'x2:optno'];
test('conversation: a lead\'s "לא מעוניינים" tap → the question; the reminders stop at once; "כן, להפסיק" → the ending, opted out, marked in Booster once; "הסר" again → the ending only', async () => {
  const w = world({ lead: { status: 'x2_filling' } });
  await w.say(txt('X2-L'));
  const notesBefore = w.notes.length;
  assert.equal(await w.say(tap('x2:optout', 'לא מעוניינים')), true);
  assert.equal(w.sent.at(-1).text, texts.X2_OPTOUT_ASK);
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => [b.id, b.title]), [['x2:optyes', 'כן, להפסיק'], ['x2:optno', 'לא, להמשיך']]);
  assert.ok(w.session().optout_ask_at); // no reminders from here, answered or not
  assert.equal(w.session().opted_out_at, null);
  assert.equal(w.optOutCalls.length, 0);
  await w.say(tap('x2:optyes', 'כן, להפסיק'));
  assert.deepEqual(w.sent.at(-1), { kind: 'text', to: FROM, text: texts.X2_OPTED_OUT });
  assert.equal(texts.X2_OPTED_OUT, 'קיבלתי, לא תקבלו ממני יותר הודעות. יום טוב!');
  assert.ok(w.session().opted_out_at);
  assert.equal(w.session().optout_ask_at, null);
  assert.deepEqual(w.optOutCalls, [{ phone: PHONE, at: w.session().opted_out_at }]);
  assert.equal(w.notes.length, notesBefore);
  w.tick(60 * 1000);
  await w.say(txt('הסר'));
  assert.equal(w.sent.at(-1).text, texts.X2_OPTED_OUT);
  assert.equal(w.optOutCalls.length, 1);
  assert.equal(w.notes.length, notesBefore);
  // later messages keep the mark (the reminders stay stopped)
  await w.say(txt('שלום'));
  assert.ok(w.session().opted_out_at);
});

test('conversation: a lead\'s "הסר", then "לא, להמשיך" → back where the lead stopped, the reminders back, nothing marked', async () => {
  const w = world({ lead: { status: 'x2_filling', business: 'סטודיו בדיקה', requiredMissing: [] } });
  await w.say(txt('X2-L'));
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  await w.say(txt('הסר'));
  assert.equal(w.sent.at(-1).text, texts.X2_OPTOUT_ASK);
  assert.ok(w.session().optout_ask_at);
  w.tick(60 * 1000);
  assert.equal(await w.say(tap('x2:optno', 'לא, להמשיך')), true);
  assert.equal(w.sent.at(-1).kind, 'buttons');
  assert.match(w.sent.at(-1).text, /^עצרנו בשאלון של סטודיו בדיקה/);
  assert.equal(w.session().optout_ask_at, null);
  assert.equal(w.session().opted_out_at, null);
  assert.equal(w.optOutCalls.length, 0);
});

test('conversation: a lead who does not answer the question → the reminders stay stopped, the flow answers as usual', async () => {
  const w = world({ lead: { status: 'x2_filling' } });
  await w.say(txt('X2-L'));
  await w.say(txt('הסר'));
  const asked = w.session().optout_ask_at;
  assert.ok(asked);
  w.tick(60 * 1000);
  await w.say(txt('קוד חדש'));
  assert.equal(w.sent.at(-1).kind, 'code'); // the process goes on if the lead wants it
  assert.equal(w.session().optout_ask_at, asked); // still no reminders: only "לא, להמשיך" brings them back
  assert.equal(w.optOutCalls.length, 0);
});

test('conversation: Booster cannot mark the opt-out → the lead still gets the ending, Diva gets one line to mark it by hand', async () => {
  const w = world({ lead: { status: 'x2_filling' }, optOut: { ok: false, error: 'timeout' } });
  await w.say(txt('X2-L'));
  const notesBefore = w.notes.length;
  await w.say(txt('הסר'));
  await w.say(tap('x2:optyes', 'כן, להפסיק'));
  assert.equal(w.sent.at(-1).text, texts.X2_OPTED_OUT);
  assert.ok(w.session().opted_out_at);
  assert.equal(w.notes.length, notesBefore + 1);
  assert.match(w.notes.at(-1).text, /להפסיק לקבל הודעות/);
  assert.match(w.notes.at(-1).text, /לא הצליחה לסמן את זה בבוסטר/);
  w.tick(60 * 1000);
  await w.say(txt('הסר'));
  assert.equal(w.optOutCalls.length, 1);
  assert.equal(w.notes.length, notesBefore + 1);
});

test('conversation: "הסר" as the very first message → the question, no welcome and no code', async () => {
  const w = world();
  assert.equal(await w.say(txt('הסר')), true);
  assert.deepEqual(w.sent.map((s) => s.kind), ['buttons']);
  assert.equal(w.sent[0].text, texts.X2_OPTOUT_ASK);
  assert.deepEqual(w.sent[0].buttons.map((b) => b.id), ASK_IDS);
  assert.equal(w.codeCalls.length, 0);
});

test('conversation: a paying client\'s "הסר" → never removed: the explanation, "כן, לכתוב לדיוה" → the next message goes to Diva, then back to the open question', async () => {
  const w = world({ contact: CONTACT, lead: { status: 'x2_sketches_sent' } });
  assert.equal(await w.say(txt('הסר')), true);
  assert.equal(w.sent.at(-1).text, texts.X2_OPTOUT_PAID);
  assert.equal(texts.X2_OPTOUT_PAID, 'מכיוון שאתם במנוי פעיל, אני לא יכולה להסיר אתכם מההודעות, כי ניהול האתר שלכם נעשה מולי כאן בוואטסאפ. רוצים לכתוב לדיוה למה ביקשתם להסיר?');
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => [b.id, b.title]), [['x2o:diva', 'כן, לכתוב לדיוה'], ['x2o:back', 'לא, להמשיך']]);
  assert.equal(w.optOutCalls.length, 0);
  assert.equal(w.clientTurns.length, 0); // not the agent
  assert.equal(w.session()?.opted_out_at ?? null, null);
  await w.say(tap('x2o:diva', 'כן, לכתוב לדיוה'));
  assert.deepEqual(w.sent.at(-1), { kind: 'text', to: FROM, text: 'כתבו לי כאן בהודעה אחת, ואעביר לדיוה.' });
  const notesBefore = w.notes.length;
  await w.say(txt('יותר מדי הודעות בזמן האחרון'));
  assert.equal(w.notes.length, notesBefore + 1);
  assert.match(w.notes.at(-1).text, /יותר מדי הודעות בזמן האחרון/);
  assert.equal(w.sent.at(-1).text, texts.X2_WAIT_OK); // no open question, menus off
  assert.equal(w.clientTurns.length, 0);
  // the message after that is the client's own again: the agent
  await w.say(txt('מתי הסקיצות?'));
  assert.equal(w.clientTurns.length, 1);
  assert.equal(w.notes.length, notesBefore + 1);
});

test('conversation: a paying client\'s "לא, להמשיך" → the question open before "הסר", again with its buttons', async () => {
  const open = { kind: 'buttons', ids: new Set(['x2s:1', 'x2s:2']), args: { text: 'איזו סקיצה?', buttons: [{ id: 'x2s:1', title: 'סקיצה 1' }, { id: 'x2s:2', title: 'סקיצה 2' }] } };
  const w = world({ contact: CONTACT, lead: { status: 'x2_sketches_sent' } });
  optout._setDepsForTest({ ...optoutDepsOf(w), lastQuestion: { openQuestionOf: () => open, KEEP_MS: 7 * 24 * 3600 * 1000 } });
  await w.say(txt('לא מעוניינים'));
  assert.equal(w.sent.at(-1).text, texts.X2_OPTOUT_PAID);
  await w.say(tap('x2o:back', 'לא, להמשיך'));
  assert.deepEqual(w.resent, [open]);
  assert.equal(w.sent.at(-1).text, 'איזו סקיצה?');
  assert.equal(w.notes.length, 0);
});

test('conversation: a client who cancelled ("ההחזר בוצע") is not paying: "הסר" gets the lead\'s question', async () => {
  const w = world({ contact: CONTACT, lead: { status: 'x2_paid' } });
  w.sessions.set(`${BIZ}|${PHONE}`, { business_id: BIZ, phone: PHONE, created_at: new Date(T0).toISOString(), welcome_sent_at: new Date(T0).toISOString(), cancelled_at: new Date(T0).toISOString() });
  await w.say(txt('הסר'));
  assert.equal(w.sent.at(-1).text, texts.X2_OPTOUT_ASK);
  assert.equal(w.clientTurns.length, 0);
  // its answer reaches the lead's flow too, though the portal still has the contact
  await w.say(tap('x2:optyes', 'כן, להפסיק'));
  assert.equal(w.sent.at(-1).text, texts.X2_OPTED_OUT);
  assert.ok(w.session().opted_out_at);
  assert.equal(w.optOutCalls.length, 1);
  assert.equal(w.clientTurns.length, 0);
});

test('conversation: before the 24.12 columns exist, the lead\'s "הסר" still stops the reminders (kept in opted_out_at); "לא, להמשיך" clears it', async () => {
  const w = world({ lead: { status: 'x2_filling' } });
  await w.say(txt('X2-L'));
  const real = w.sessions;
  x2._setDbForTest({
    async getSession(b, p) { return real.get(`${b}|${p}`) ?? null; },
    async saveSession(row) {
      if ('optout_ask_at' in row) throw new Error('column "optout_ask_at" of relation "x2_sessions" does not exist');
      real.set(`${row.business_id}|${row.phone}`, { ...row });
    },
  });
  await w.say(txt('הסר'));
  assert.equal(w.sent.at(-1).text, texts.X2_OPTOUT_ASK);
  assert.ok(w.session().opted_out_at);
  assert.equal(w.optOutCalls.length, 0); // nothing marked in Booster without "כן, להפסיק"
  await w.say(tap('x2:optno', 'לא, להמשיך'));
  assert.equal(w.session().opted_out_at, null);
  // and "כן, להפסיק" after a kept stop still marks the lead in Booster
  await w.say(txt('הסר'));
  await w.say(tap('x2:optyes', 'כן, להפסיק'));
  assert.equal(w.optOutCalls.length, 1);
});

// ── "להאריך ב-3 ימים" on the last purge warning (decisions 02.12) ───────────
const extendTap = () => tap('x2:extend', 'להאריך ב-3 ימים');

test('ymdDayText: a calendar day without an hour', () => {
  assert.equal(texts.ymdDayText('2026-12-07'), 'יום שני 7.12');
  assert.equal(texts.ymdDayText('bad'), null);
});

test('conversation: "להאריך ב-3 ימים" → Booster extends once, the new day and the daily reminder; a second tap → already used, no second call', async () => {
  const w = world({ lead: { status: 'x2_filling' } });
  await w.say(txt('X2-L'));
  const notesBefore = w.notes.length;
  assert.equal(await w.say(extendTap()), true);
  assert.deepEqual(w.extendCalls, [{ phone: PHONE }]);
  const reply = w.sent.at(-1);
  assert.equal(reply.kind, 'buttons');
  assert.match(reply.text, /הארכתי ב-3 ימים/);
  assert.match(reply.text, /עד יום שני 7\.12/);
  assert.match(reply.text, /תזכורת אחת ביום/);
  assert.ok(reply.text.endsWith('להשלים עכשיו?') && !reply.text.includes(texts.VOICE_LINE)); // a choice: buttons only
  assert.deepEqual(reply.buttons.map((b) => b.id), ['x2:start', 'x2:question']);
  assert.ok(w.session().extended_at);
  assert.equal(w.notes.length, notesBefore);

  w.tick(24 * 3600 * 1000);
  await w.say(extendTap());
  assert.equal(w.extendCalls.length, 1);
  assert.match(w.sent.at(-1).text, /כבר נוצלה/);
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => b.id), ['x2:start', 'x2:later']);
});

test('conversation: Booster says the extension was used before → "already used", marked here too', async () => {
  const w = world({ lead: { status: 'x2_filling' }, extend: { ok: false, error: 'already_extended' } });
  await w.say(txt('X2-L'));
  await w.say(extendTap());
  assert.match(w.sent.at(-1).text, /כבר נוצלה/);
  assert.ok(w.session().extended_at);
});

test('conversation: Booster cannot extend → the "not sure" sentence, a line to Diva, nothing marked (a later tap tries again)', async () => {
  const w = world({ lead: { status: 'x2_filling' }, extend: { ok: false, error: 'timeout' } });
  await w.say(txt('X2-L'));
  await w.say(extendTap());
  assert.deepEqual(w.sent.at(-1), { kind: 'text', to: FROM, text: texts.X2_UNSURE });
  assert.match(w.notes.at(-1).text, /להאריך ב-3 ימים/);
  assert.equal(w.session().extended_at, null);
  w.tick(60 * 1000);
  await w.say(extendTap());
  assert.equal(w.extendCalls.length, 2);
});

test('conversation: an extended lead still has its X2 session on day 31', async () => {
  const w = world({ lead: { status: 'x2_filling' } });
  await w.say(txt('X2-L'));
  await w.say(extendTap());
  const welcomes = w.sent.filter((s) => s.text?.includes('נעים מאוד')).length;
  w.tick(31 * 24 * 3600 * 1000);
  await w.say(txt('שלום'));
  assert.equal(w.sent.filter((s) => s.text?.includes('נעים מאוד')).length, welcomes);
});

test('texts of the extension: plural, no "אנחנו"', () => {
  for (const t of [texts.x2Extended({ keepUntil: '2026-12-07', link: 'L' }), texts.x2Extended({ keepUntil: null, link: 'L' }), texts.x2ExtendUsed({ link: 'L' })]) {
    assert.ok(!/אנחנו/.test(t), t);
    assert.match(t, /\?/);
  }
  assert.match(texts.x2Extended({ keepUntil: null, link: 'L' }), /עוד 3 ימים/);
});

// ── "להתחיל מחדש בהמשך" on the last purge warning ──────────────────────────
test('conversation: "להתחיל מחדש בהמשך" → a short confirmation and how to come back, no line to Diva; "קוד חדש" then brings the link and a code', async () => {
  const w = world({ lead: { status: 'x2_filling' } });
  await w.say(txt('X2-L'));
  const notesBefore = w.notes.length;
  const codesBefore = w.codeCalls.length;
  assert.equal(await w.say(tap('x2:later', 'להתחיל מחדש בהמשך')), true);
  assert.deepEqual(w.sent.at(-1), { kind: 'text', to: FROM, text: texts.X2_LATER });
  assert.ok(!/לא בטוחה|אנחנו/.test(texts.X2_LATER));
  assert.match(texts.X2_LATER, /שלחו לי הודעה כאן ואתחיל אתכם מחדש/);
  assert.equal(w.notes.length, notesBefore);
  assert.equal(w.session().opted_out_at, null);
  w.tick(2 * 60 * 1000);
  await w.say(txt('קוד חדש'));
  assert.equal(w.codeCalls.length, codesBefore + 1);
});

test('after payment, a lead Booster holds for the confirm: handled by x2-confirm before client mode and the X2 flow (16.12)', async () => {
  for (const contact of [null, CONTACT]) {
    const w = world({ contact });
    const seen = [];
    gate._setConfirmWaitForTest(async (a) => { seen.push(a); return true; });
    try {
      const r = await gate.routeClientMessage({ phoneNumberId: PNID, from: FROM, message: txt('מאשרים') }, T0);
      assert.equal(r, true);
      assert.equal(seen[0].phone, PHONE);
      assert.equal(seen[0].businessId, BIZ);
      assert.equal(w.sent.length, 0);
    } finally { gate._setConfirmWaitForTest(async () => false); }
  }
});

test('the confirm check off with LIZI_X2 off: never called', async () => {
  world({ x2On: false, contact: CONTACT });
  let called = false;
  gate._setConfirmWaitForTest(async () => { called = true; return true; });
  try {
    await gate.routeClientMessage({ phoneNumberId: PNID, from: FROM, message: txt('מאשרים') }, T0);
    assert.equal(called, false);
  } finally { gate._setConfirmWaitForTest(async () => false); }
});

// ── a lead who comes back (Diva 22.12) ──────────────────────────────────────
const menusMod = await import('../lib/client-mode/x2-menus.js');
const SITE_TEXT = 'היי ליזי, אשמח להתחיל את השאלון של חבילות אקספרס';
const DAY = 24 * 3600 * 1000;
// Welcomed on 21.12 in the evening, back the next morning (the code long expired).
async function welcomedYesterday(w) {
  await w.say(txt('היי'));                                   // the welcome
  await w.say(tap('x2:start', 'יאללה, מתחילים'));              // the link + code 1
  assert.equal(w.codeCalls.length, 1);
  w.tick(10 * 3600 * 1000);
}

// A lead that pays AFTER the welcome: Booster's status flips from checkout to the paid one.
function paysLater(status) {
  const st = { v: 'x2_checkout' };
  return { lead: () => ({ status: st.v }), flip: () => { st.v = status; } };
}

test('wantsResume / wantsEdit: the site button and close wordings, never a price or cancel question', () => {
  for (const t of [SITE_TEXT, 'אני רוצה להמשיך', 'איך חוזרים לשאלון?', 'אפשר קישור לתשלום', 'רוצה לשלם', 'הקישור לא עובד',
    'אני רוצה לחזור לשאלון', 'אפשר לעדכן תשובה בשאלון?']) assert.equal(x2.wantsResume(t), true, t);
  for (const t of ['כמה עולה התשלום?', 'מתי מתחילים הסקיצות?', 'אפשר אתר בשלוש שפות?', 'רוצה לבטל את התשלום', 'שלום',
    'דיוה בנתה לחברה שלי אתר']) assert.equal(x2.wantsResume(t), false, t);
  assert.equal(x2.wantsEdit('אפשר לעדכן תשובה בשאלון?'), true);
  assert.equal(x2.wantsEdit('רוצה לשנות פרט בשאלון'), true);
  assert.equal(x2.wantsEdit(SITE_TEXT), false);
});

test('placeOf: by the Booster lead', () => {
  assert.equal(x2.placeOf(null), 'form');
  assert.equal(x2.placeOf({ status: 'x2_filling', requiredMissing: ['email'] }), 'form');
  assert.equal(x2.placeOf({ status: 'x2_checkout', requiredMissing: [], price: 199 }), 'pay');
  assert.equal(x2.placeOf({ status: 'x2_materials_done', price: 349 }), 'pay');
  assert.equal(x2.placeOf({ status: 'x2_filling', requiredMissing: [], price: 199 }), 'pay');
  assert.equal(x2.placeOf({ status: 'x2_checkout', requiredMissing: [] }), 'form');   // no price from Booster → never invented
  assert.equal(x2.placeOf({ status: 'x2_paid' }), 'paid');
  assert.equal(x2.placeOf({ status: 'x2_live' }), 'paid');
  assert.equal(x2.placeOf({ status: 'x2_purged' }), 'purged');
});

test('come back: the site button, questionnaire not finished → the link and a new code, never "not sure"', async () => {
  const w = world({ lead: { status: 'x2_filling', requiredMissing: ['email', 'color'] } });
  await welcomedYesterday(w);
  await w.say(txt(SITE_TEXT));
  const reply = w.sent.at(-2);
  assert.equal(reply.text, texts.x2Resume({ link: 'https://divazuc.com/express/questionnaire', newCode: true }));
  assert.equal(w.sent.at(-1).kind, 'code');
  assert.equal(w.codeCalls.length, 2);
  assert.ok(!w.sent.some((m) => m.text?.includes(texts.X2_UNSURE)));
  assert.equal(w.notes.length, 0);
});

test('come back: questionnaire full, not paid → the pay-ready script with "כן, לשלוח קישור"; the tap → the link and a code', async () => {
  const w = world({ lead: { status: 'x2_checkout', requiredMissing: [], business: 'סטודיו בדיקה', price: 199 } });
  await welcomedYesterday(w);
  await w.say(txt(SITE_TEXT));
  const reply = w.sent.at(-1);
  assert.equal(reply.text, texts.X2_FREE_TEXT.x2_materials_done({ name: 'דיוה', business: 'סטודיו בדיקה', price: 199 }));
  assert.match(reply.text, /נשאר רק התשלום הראשון: 199 ₪ \+ מע"מ לחודש/);
  assert.deepEqual(reply.buttons.map((b) => [b.id, b.title]), [['x2:paylink', 'כן, לשלוח קישור'], ['x2:fix', 'לתקן תשובה'], ['x2:question', 'יש לי שאלה']]);
  assert.equal(w.codeCalls.length, 1);                 // no code yet
  await w.say(tap('x2:paylink', 'כן, לשלוח קישור'));
  assert.equal(w.sent.at(-2).text, texts.x2PayLink({ link: 'https://divazuc.com/express/questionnaire' }));
  assert.equal(w.sent.at(-1).kind, 'code');
  assert.equal(w.notes.length, 0);
});

test('come back: other wordings of a full questionnaire ("להמשיך", "לשלם", "קישור לתשלום") → pay-ready', async () => {
  for (const t of ['אני רוצה להמשיך', 'רוצה לשלם', 'אפשר קישור לתשלום']) {
    const w = world({ lead: { status: 'x2_materials_done', requiredMissing: [], price: 349 } });
    await welcomedYesterday(w);
    await w.say(txt(t));
    assert.deepEqual(w.sent.at(-1).buttons.map((b) => b.id), ['x2:paylink', 'x2:fix', 'x2:question'], t);
  }
});

test('come back: "לעדכן תשובה" before paying → the link and a code even when the questionnaire is full', async () => {
  const w = world({ lead: { status: 'x2_checkout', requiredMissing: [], price: 199 } });
  await welcomedYesterday(w);
  await w.say(txt('אפשר לעדכן תשובה בשאלון?'));
  assert.equal(w.sent.at(-1).kind, 'code');
  assert.match(w.sent.at(-2).text, /הנה הקישור לשאלון/);
});

test('come back: Booster does not know the lead (or is down) → the link and a code', async () => {
  for (const opts of [{ lead: null }, { leadLookupErr: new Error('booster down') }, { lead: { status: 'x2_checkout', requiredMissing: [] } }]) {
    const w = world(opts);
    await welcomedYesterday(w);
    await w.say(txt(SITE_TEXT));
    assert.equal(w.sent.at(-1).kind, 'code');
    assert.equal(w.notes.length, 0);
  }
});

test('come back: "קוד חדש" a day later, the code long expired → the link and a new code', async () => {
  const w = world({ lead: { status: 'x2_checkout', requiredMissing: [], price: 199 } });
  await welcomedYesterday(w);
  w.tick(DAY);
  await w.say(txt('קוד חדש'));
  assert.equal(w.sent.at(-1).kind, 'code');
  assert.equal(w.codeCalls.length, 2);
});

test('come back: after payment → the site status (key status), no questionnaire link', async () => {
  const p = paysLater('x2_sketching');
  const w = world({ clientMode: false, lead: p.lead });
  menusMod._setDepsForTest({ fetchXState: async () => ({ status: 'x2_sketching', stage: 3, business_name: 'סטודיו בדיקה' }) });
  try {
    await welcomedYesterday(w);
    p.flip();
    await w.say(txt(SITE_TEXT));
    // Client mode off too (task b7c3e912): a paying express client gets the client's whole path, not the lead's flow.
    assert.equal(w.clientTurns.length, 1);
    assert.equal(w.clientTurns[0].contact.express, true);
    assert.equal(w.codeCalls.length, 1);
  } finally { menusMod._setDepsForTest(null); }
});

test('come back: after payment, the portal does not know the phone → the site status from Booster, no questionnaire', async () => {
  const p = paysLater('x2_paid');
  const w = world({ clientMode: false, lead: p.lead });
  menusMod._setDepsForTest({ fetchXState: async () => null });
  try {
    await welcomedYesterday(w);
    p.flip();
    await w.say(txt(SITE_TEXT));
    // Client mode off too (task b7c3e912): a paying express client gets the client's whole path, not the lead's flow.
    assert.equal(w.clientTurns.length, 1);
    assert.equal(w.clientTurns[0].contact.express, true);
    assert.equal(w.codeCalls.length, 1);
  } finally { menusMod._setDepsForTest(null); }
});

test('come back: the draft was deleted in Booster → a new start (the link and a code, a new 30 days), one code a minute', async () => {
  const w = world({ lead: { status: 'x2_purged' } });
  await welcomedYesterday(w);
  const before = w.session().created_at;
  await w.say(txt(SITE_TEXT));
  assert.match(w.sent.at(-2).text, /הנה הקישור לשאלון/);
  assert.equal(w.sent.at(-1).kind, 'code');
  assert.notEqual(w.session().created_at, before);
  await w.say(txt(SITE_TEXT));                    // a burst: no second code inside the minute
  assert.equal(w.codeCalls.length, 2);
});

test('come back: the Lizi session older than 30 days → the welcome again (the code comes after "יאללה, מתחילים")', async () => {
  const w = world({ lead: null });
  await w.say(txt('היי'));
  w.tick(31 * DAY);
  await w.say(txt(SITE_TEXT));
  assert.match(w.sent.at(-1).text, /^היי, נעים מאוד דיוה!/);
  assert.equal(w.codeCalls.length, 0);
  await w.say(tap('x2:start', 'יאללה, מתחילים'));
  assert.equal(w.sent.at(-1).kind, 'code');
});

// ── "השלמתי את התשלום" (Diva 22.12) ─────────────────────────────────────────
test('paid claim: the wordings are recognized, questions about paying are not', () => {
  for (const t of ['השלמתי את התשלום', 'שילמתי', 'שילמנו עכשיו', 'העברתי תשלום', 'ביצעתי את התשלום', 'התשלום בוצע', 'היי, סיימתי את התשלום 🙂', 'שולם']) {
    assert.equal(texts.claimsPaid(t), true, t);
  }
  for (const t of ['איך משלמים?', 'כמה צריך לשלם?', 'שילמתי ורוצה לבטל', 'שילמתי, מגיע לי החזר?', 'לשלוח קישור לתשלום', 'תשלום']) {
    assert.equal(texts.claimsPaid(t), false, t);
  }
});

test('paid claim: Booster does not have the payment → Diva\'s "אני בודקת" sentence, the check is set, no code and no line to Diva', async () => {
  const w = world({ lead: { status: 'x2_checkout', requiredMissing: [], price: 199 } });
  await welcomedYesterday(w);
  const codes = w.codeCalls.length;
  await w.say(txt('השלמתי את התשלום'));
  assert.equal(w.sent.at(-1).text, texts.X2_PAY_CHECKING);
  assert.ok(w.session().pay_claim_at);
  assert.equal(w.codeCalls.length, codes);
  assert.equal(w.notes.length, 0);
  // a second message keeps the first clock
  const first = w.session().pay_claim_at;
  w.tick(60 * 1000);
  await w.say(txt('שילמתי'));
  assert.equal(w.session().pay_claim_at, first);
});

test('paid claim: a lead that never reached the payment (questionnaire not complete, no link) → back where it stopped, no check (x2-48~3)', async () => {
  for (const lead of [{ status: 'x2_filling', requiredMissing: ['logo'], price: null }, { status: 'x2_checkout_abandoned', requiredMissing: [], price: 1490 }]) {
    const w = world({ lead });
    await welcomedYesterday(w);
    const codes = w.codeCalls.length;
    await w.say(txt('שילמתי ולא עבר לי כלום'));
    assert.notEqual(w.sent.at(-1).text, texts.X2_PAY_CHECKING, lead.status);
    assert.ok(w.sent.some((m) => /divazuc\.com\/express\/questionnaire/.test(m.text ?? '')), lead.status);
    assert.equal(w.session().pay_claim_at, undefined, lead.status);
    assert.ok(w.codeCalls.length > codes, `${lead.status}: the link and a code, as "לא הצלחתי לשלם"`);
  }
  // Booster does not know the lead yet: the stage, no check
  const w = world({ lead: null });
  await welcomedYesterday(w);
  await w.say(txt('שילמתי'));
  assert.notEqual(w.sent.at(-1).text, texts.X2_PAY_CHECKING);
  assert.equal(w.session().pay_claim_at, undefined);
});

test('paid claim: Booster has the payment → the site status, nothing pending', async () => {
  const p = paysLater('x2_paid');
  const w = world({ clientMode: false, lead: p.lead });
  menusMod._setDepsForTest({ fetchXState: async () => ({ status: 'x2_paid', stage: 3, business_name: 'סטודיו בדיקה' }) });
  try {
    await welcomedYesterday(w);
    p.flip();
    await w.say(txt('השלמתי את התשלום'));
    // Client mode off too (task b7c3e912): a paying express client gets the client's whole path, not the lead's flow.
    assert.equal(w.clientTurns.length, 1);
    assert.equal(w.clientTurns[0].contact.express, true);
    assert.equal(w.session().pay_claim_at, undefined);
  } finally { menusMod._setDepsForTest(null); }
});

test('paid claim: Booster pay-check says paid (by-ref still behind) → the site status; not paid → "אני בודקת"', async () => {
  menusMod._setDepsForTest({ fetchXState: async () => ({ status: 'x2_paid', stage: 3, business_name: 'סטודיו בדיקה' }) });
  try {
    const calls = [];
    const w = world({ lead: { status: 'x2_checkout' }, payCheck: async (a) => { calls.push(a.phone); return { ok: true, paid: true, status: 'x2_paid' }; } });
    await welcomedYesterday(w);
    await w.say(txt('שילמתי'));
    assert.equal(calls.length, 1);
    assert.equal(w.session().pay_claim_at, undefined);
    const w2 = world({ lead: { status: 'x2_checkout' }, payCheck: async () => ({ ok: true, paid: false, status: 'x2_checkout' }) });
    await welcomedYesterday(w2);
    await w2.say(txt('שילמתי'));
    assert.equal(w2.sent.at(-1).text, texts.X2_PAY_CHECKING);
    assert.ok(w2.session().pay_claim_at);
  } finally { menusMod._setDepsForTest(null); }
});

test('paid claim: Booster cannot be read → [חדש 10] "הבדיקה מתעכבת", never "לא נקלט" (the sweep checks again)', async () => {
  const w = world({ leadLookupErr: new Error('booster down') });
  await welcomedYesterday(w);
  await w.say(txt('העברתי תשלום'));
  assert.equal(w.sent.at(-1).text, texts.X2_PAY_CHECK_SLOW);
  assert.doesNotMatch(w.sent.at(-1).text, /לא נקלט/);
  assert.ok(w.session().pay_claim_at);
});

test('"כבר שילמתי" [חדש 9] → "אין צורך לשלם שוב" and a line to Diva; never marked paid by Lizi', async () => {
  const w = world();
  await welcomedYesterday(w);
  await w.say(tap('x2:paidclaim', 'כבר שילמתי'));
  assert.equal(w.sent.at(-1).text, texts.X2_PAY_ALREADY_PAID);
  assert.ok(w.notes.some((n) => n.kind === 'question' && /כבר שילמתי/.test(n.text)));
});

test('"לתשלום" then "שילמתי" or "כבר שילמתי" → the [חדש 11] clock ends; after "כבר שילמתי" a new link does not restart it', async () => {
  const w = world({ lead: { status: 'x2_checkout' } });
  await welcomedYesterday(w);
  await w.say(tap('x2:paylink', 'לתשלום'));
  assert.ok(w.session().pay_link_at);
  await w.say(txt('שילמתי'));
  assert.equal(w.session().pay_link_at, null);
  await w.say(tap('x2:paidclaim', 'כבר שילמתי'));
  assert.ok(w.session().pay_left_at);
  await w.say(tap('x2:paylink', 'לתשלום'));
  assert.ok(!w.session().pay_link_at);
});

test('"לתשלום" / "כן, לשלוח קישור" starts the [חדש 11] clock once', async () => {
  const w = world();
  await welcomedYesterday(w);
  await w.say(tap('x2:paylink', 'לתשלום'));
  assert.ok(w.session().pay_link_at);
});

test('session save: before the flow-state migration, the row is saved again without the new columns', async () => {
  const w = world();
  const saved = [];
  x2._setDbForTest({
    async getSession() { return null; },
    async saveSession(row) {
      if ('ask_at' in row) throw new Error("Could not find the 'ask_at' column of 'x2_sessions'");
      saved.push({ ...row });
    },
  });
  await w.say(txt('X2-L'));
  assert.equal(saved.length, 1);
  for (const c of x2.FLOW_COLUMNS) assert.ok(!(c in saved[0]), c);
  assert.ok(saved[0].welcome_sent_at);
});

// ── a client Booster marks paid by hand, the portal does not know the phone (Diva 24.12 12:42, lead 49327767) ──
// "היי", "שאלון", "לשלם", an old lead button, "השלמתי את התשלום": never the questionnaire, never a payment link, never a code.
const PAID_AFTER = ['x2_paid', 'x2_sketching', 'x2_sketch_review', 'x2_sketches_sent', 'x2_revisions', 'x2_building', 'x2_live'];
const seedPaidSession = (w, extra = {}) => w.sessions.set(`${BIZ}|${PHONE}`, {
  business_id: BIZ, phone: PHONE, name: 'דיוה', created_at: new Date(T0 - DAY).toISOString(), welcome_sent_at: new Date(T0 - DAY).toISOString(),
  last_code_at: new Date(T0 - 20 * 3600 * 1000).toISOString(), last_unsure_at: null, confirmed_at: new Date(T0 - 3600 * 1000).toISOString(), ...extra,
});
const FIRSTS = [
  () => txt('היי'), () => txt('שאלון'), () => txt('לשלם'), () => txt('השלמתי את התשלום'), () => txt(SITE_TEXT),
  () => tap('x2:start', 'יאללה, מתחילים'), () => tap('x2:code', 'לשלוח קוד חדש'), () => tap('x2:paylink', 'כן, לשלוח קישור'),
];

for (const status of PAID_AFTER) {
  test(`paid by hand in Booster (${status}), portal does not know the phone → the site status, never the questionnaire or a payment`, async () => {
    const w = world({ clientMode: false, lead: { status } });
    menusMod._setDepsForTest({ fetchXState: async () => null });
    try {
      seedPaidSession(w);
      for (const make of FIRSTS) {
        const before = w.sent.length;
        const turns = w.clientTurns.length;
        assert.equal(await w.say(make()), true);
        const out = w.sent.slice(before);
        // Client mode off too (task b7c3e912): the whole path of a paying client — never the express lead's flow.
        assert.ok(out.length >= 1 || w.clientTurns.length === turns + 1, 'no silence');
        if (w.clientTurns.length > turns) assert.equal(w.clientTurns.at(-1).contact.express, true);
        assert.equal(w.codeCalls.length, 0);
        for (const m of out) {
          assert.notEqual(m.kind, 'code');
          assert.doesNotMatch(m.text ?? '', /הנה הקישור לשאלון|divazuc\.com\/express|מוכן לתשלום|עצרנו לפני/);
        }
      }
    } finally { menusMod._setDepsForTest(null); }
  });
}

test('paid_at from Booster alone (a status that is not a paid one) → the site status, no questionnaire', async () => {
  const w = world({ clientMode: false, lead: { status: 'x2_checkout', paidAt: '2026-12-22T13:57:00Z' } });
  menusMod._setDepsForTest({ fetchXState: async () => ({ status: 'x2_paid', stage: 3 }) });
  try {
    seedPaidSession(w);
    await w.say(txt('היי'));
    assert.equal(w.codeCalls.length, 0);
    // Client mode off too (task b7c3e912): a paying express client gets the client's whole path, not the lead's flow.
    assert.equal(w.clientTurns.length, 1);
    assert.equal(w.clientTurns[0].contact.express, true);
  } finally { menusMod._setDepsForTest(null); }
});

test('Booster cannot be read, the session shows a confirmed payment → never "unpaid": the approved sentence and one line to Diva', async () => {
  const w = world({ leadLookupErr: new Error('booster down') });
  seedPaidSession(w);
  for (const make of FIRSTS) {
    await w.say(make());
    assert.equal(w.codeCalls.length, 0);
    assert.ok(!w.sent.some((m) => m.kind === 'code'));
    assert.doesNotMatch(w.sent.at(-1).text, /הנה הקישור לשאלון|divazuc\.com\/express|מוכן לתשלום/);
  }
  assert.equal(w.sent.at(-1).text, texts.X2_UNSURE);
  assert.equal(w.notes.length, 1); // once inside the 30 minutes, not on every message
});
