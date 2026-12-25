// Lizi's menus for express clients (lib/client-mode/x2-menus.js, spec
// 2026-12-01 §10, step E2): WhatsApp limits, the fixed answers, and scripted
// conversations through the real gate with a fake portal, Booster and
// WhatsApp — nothing is sent.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const gate = await import('../lib/client-mode/gate.js');
gate._setConfirmWaitForTest(async () => false); // x2-confirm.js has its own tests
const x2 = await import('../lib/client-mode/x2-entry.js');
const menus = await import('../lib/client-mode/x2-menus.js');
const texts = await import('../lib/client-mode/x2-texts.js');
const { listBody } = await import('../lib/wa-send.js');

const BIZ = '86efa161-divaz';
const PNID = 'pnid-divaz-555';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const CONTACT = { name: 'דיוה', clients: [{ client_ref: 'c-x2', client_name: 'DIVAZUC', contact_name: 'דיוה' }] };
const T0 = Date.parse('2026-12-02T10:00:00+02:00');

const txt = (body) => ({ id: crypto.randomUUID(), type: 'text', text: { body } });
const row = (id, title) => ({ id: crypto.randomUUID(), type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title } } });
const btn = (id, title) => ({ id: crypto.randomUUID(), type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });

function world({ menusOn = true, contact = null, lead = null, state = null, stateErr = null } = {}) {
  process.env.LIZI_X2 = 'on';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  process.env.LIZI_X2_MENUS = menusOn ? 'on' : '';
  const sessions = new Map();
  const sent = [];
  const notes = [];
  const saved = [];
  const agentTurns = [];
  const now = T0;
  const io = {
    async sendText({ text }) { sent.push({ kind: 'text', text }); return { messages: [{ id: 'w1' }] }; },
    async sendButtons({ text, buttons }) { sent.push({ kind: 'buttons', text, buttons }); return { messages: [{}] }; },
    async sendList({ text, button, rows }) { sent.push({ kind: 'list', text, button, rows }); return { messages: [{}] }; },
    async sendCode({ code }) { sent.push({ kind: 'code', code }); return { messages: [{}] }; },
    async notify(kind, text) { notes.push({ kind, text }); },
    async saveOut(r) { saved.push(r); },
  };

  gate._clearCacheForTest();
  gate._setDbForTest({
    async getBusinessByPhoneNumberId() { return { id: BIZ }; },
    async isClientModeEnabled() { return true; },
    async saveClientMessage() {},
  });
  gate._setPortalLookupForTest(async () => contact);
  gate._setBoosterLookupForTest(async () => lead);
  gate._setStanddownForTest(async () => false);
  gate._setHandlerForTest(async (a) => { agentTurns.push(a); });
  gate._setTapForTest(null);
  gate._setX2HandlerForTest(null);
  gate._setMenuForTest(null);
  gate._setChangeNotesForTest(async () => false); // no real Booster/Supabase call per message

  x2._setDbForTest({
    async getSession(b, p) { return sessions.get(`${b}|${p}`) ?? null; },
    async saveSession(r) { sessions.set(`${r.business_id}|${r.phone}`, { ...r }); },
  });
  let issued = 0;
  x2._setDepsForTest({
    now: () => now,
    env: { X2_QUESTIONNAIRE_URL: 'https://divazuc.com/express/questionnaire', LIZI_X2_MENUS: menusOn ? 'on' : '' },
    async requestCode() { issued++; return { code: String(200000 + issued) }; },
    lookupLead: async () => lead,
    io,
  });
  menus._setDepsForTest({
    now: () => now,
    async fetchXState() { if (stateErr) throw stateErr; return state; },
    io,
  });

  const say = (message) => gate.routeClientMessage({ phoneNumberId: PNID, from: FROM, message, profileName: 'דיוה צוקר' }, now);
  return { say, sent, notes, saved, agentTurns };
}

// ── limits and wording ──────────────────────────────────────────────────────
test('menus: up to 10 rows, 24 characters a row, 20 a button; never a Diva row', () => {
  const all = [texts.MENU_PREPAID, texts.MENU_PAID, texts.MENU_MATERIALS, texts.MENU_BILLING];
  for (const rows of all) {
    assert.ok(rows.length >= 1 && rows.length <= 10);
    for (const r of rows) {
      assert.ok([...r.title].length <= 24, r.title);
      assert.ok(!r.description || [...r.description].length <= 72, r.description);
      assert.match(r.id, /^x2m:[a-z:]+$/);
      assert.doesNotMatch(r.title, /דיוה/);
    }
    assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  }
  assert.ok([...texts.MENU_BUTTON].length <= 20);
  for (const b of Object.values(texts.MENU_BUTTONS)) {
    assert.ok([...b.title].length <= 20, b.title);
    assert.doesNotMatch(b.title, /דיוה/);
  }
  // Diva's [menu] script: these four, in this order, and "יש לי שאלה" (the
  // menu goes without the voice line since 06.12: a free question is a row).
  assert.deepEqual(texts.MENU_PAID.map((r) => r.title), ['מה מצב האתר', 'בקשת עדכון', 'שליחת חומרים', 'חיוב וביטול', 'יש לי שאלה']);
  assert.deepEqual(texts.MENU_PREPAID.map((r) => r.title), ['מה מצב האתר', 'להשלים את השאלון', 'יש לי שאלה']);
  for (const b of [...texts.X2_UNKNOWN_BUTTONS, ...texts.X2_HUMAN_BUTTONS]) assert.ok([...b.title].length <= 20, b.title);
});

test('texts: plural, no "אנחנו", no service name; a choice ends with its question, a free answer with the voice line', () => {
  // Diva 06.12: these go with buttons or a list — never the voice line.
  const choices = [
    texts.menuText('דיוה'), texts.menuText(null), texts.X2_UNKNOWN_MSG, texts.X2_HUMAN_MSG,
    texts.prepaidStatusText({ status: 'x2_filling', missing: ['businessName', 'color', 'consents.privacy'], link: 'L' }),
    texts.prepaidStatusText({ status: 'x2_materials_done', link: 'L' }),
    texts.paidStatusText({ status: 'x2_sketching', due_at: '2026-12-07T12:00:00Z' }),
    texts.paidStatusText({ status: 'x2_live', quota: { requests_month: 10, used: 3, packs_left: 5 } }),
    texts.nextChargeText({ next_charge_at: '2027-01-01T08:00:00Z', next_charge_ils: 249 }),
    texts.refundText({ refund_until: '2026-12-31T22:00:00Z' }, T0),
  ];
  // These want a free answer: the question, then the voice line.
  const free = [texts.X2_WRITE_PROMPT, ...Object.values(texts.X2_MATERIALS_PROMPT), texts.X2_REQUEST_PROMPT];
  // "בקשת עדכון" in the paid menu: Diva's short ask, no voice line (the 5-changes limit is in it)
  assert.equal(texts.X2_UPDATE_ASK, 'מה לשנות באתר? כתבו לי כאן, עד 5 שינויים בבקשה.');
  for (const s of [...choices, ...free, texts.X2_ASK, texts.X2_UPDATE_ASK]) assert.doesNotMatch(s, /אנחנו|חבילות אקספרס|undefined|null|NaN/, s);
  for (const s of choices) assert.ok(s.endsWith('?') && !s.includes(texts.VOICE_LINE), s);
  for (const s of free) assert.ok(s.endsWith(`?\n${texts.VOICE_LINE}`), s);
  assert.ok(texts.X2_ASK.endsWith(`? ${texts.VOICE_LINE}`));
});

test('fixed answers: the stage, the missing items as bullet lines, dates and prices', () => {
  const pre = texts.prepaidStatusText({ status: 'x2_filling', missing: ['businessName', 'color', 'unknownKey', 'other'], link: 'L' });
  // the current stage in WhatsApp bold, the words as they are (task b7c3e912)
  assert.match(pre, /האתר שלכם נמצא עכשיו בשלב 1 מתוך 6: השאלון והחומרים\.\nהשלבים:\n• \*השאלון והחומרים\*\n• התשלום\n/);
  assert.match(pre, /\n• שם העסק\n• הצבעים\n• עוד פרט בשאלון\n/); // an unknown key once, never its raw name
  assert.doesNotMatch(pre, /unknownKey/);
  assert.match(texts.prepaidStatusText({ status: 'x2_checkout', link: 'L' }), /שלב 2 מתוך 6: התשלום[\s\S]*נשאר רק התשלום/);
  // stage 3: never a day or an hour (Diva 16.12) — [חדש 39] before the due time, her second line after it
  const sk = { status: 'x2_sketching', due_at: '2026-12-07T12:00:00Z' };
  const early = texts.paidStatusText(sk, { now: Date.parse('2026-12-06T12:00:00Z') });
  const late = texts.paidStatusText(sk, { now: Date.parse('2026-12-08T12:00:00Z') });
  assert.ok(early.includes(texts.X2_SKETCHING_NOW) && late.includes(texts.X2_SKETCHING_LATE), early + late);
  assert.match(early, /• \*הסקיצות בהכנה\*\n/);
  for (const t of [early, late]) assert.doesNotMatch(t, /יום (?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)|בשעה|\d{1,2}:\d{2}/);
  assert.match(texts.paidStatusText({ status: 'x2_revisions', round: 2, business_name: 'פרחי דיוה' }), /האתר של פרחי דיוה[\s\S]*סבב 2 מתוך 3/);
  assert.match(texts.paidStatusText({ status: 'x2_live', quota: { requests_month: 10, used: 3, packs_left: 5 } }), /נשארו לכם 12 בקשות החודש/);
  assert.match(texts.nextChargeText({ next_charge_at: '2027-01-01T08:00:00Z', next_charge_ils: 249 }), /249 ₪ \+ מע"מ/);
  assert.match(texts.refundText({ refund_until: '2026-11-30T22:00:00Z' }, T0), /הסתיימה/);
  // Diva's [menu] opening and her two fixed sentences, word for word
  assert.equal(texts.menuText('דיוה'), 'שלום דיוה, כאן ליזי, העוזרת של דיוה אוסט. במה אוכל לעזור?');
  assert.ok(texts.X2_UNKNOWN_MSG.startsWith('אני לא בטוחה לגבי זה. אבדוק עם דיוה ואחזור אליכם. רוצים להוסיף פרטים בינתיים?'));
  assert.ok(texts.X2_HUMAN_MSG.startsWith('אין שום בעיה, אני מעבירה את זה לדיוה, והיא תיצור איתכם קשר בקרוב. רוצים לכתוב לה על מה מדובר?'));
});

test('menuTap / wantsMenu / isUnclear', () => {
  assert.equal(menus.menuTap(row('x2m:status', 'מצב ההזמנה')), 'x2m:status');
  assert.equal(menus.menuTap(btn('x2m:menu', 'תפריט ראשי')), 'x2m:menu');
  assert.equal(menus.menuTap(btn('close:yes:r1', 'כן, מאושר')), null);
  assert.equal(menus.menuTap(txt('x2m:status')), null);
  assert.ok(menus.wantsMenu('תפריט') && menus.wantsMenu(' תפריט ראשי ') && menus.wantsMenu('menu'));
  assert.ok(!menus.wantsMenu('מה יש בתפריט של האתר?'));
  assert.ok(menus.isUnclear('היי') && menus.isUnclear('👍') && menus.isUnclear('?') && menus.isUnclear(''));
  assert.ok(!menus.isUnclear('כמה עולה בלוג?'));
});

test('listBody: one section, the button and the rows as WhatsApp wants them', () => {
  const b = listBody({ to: FROM, text: 'T', button: texts.MENU_BUTTON, rows: texts.MENU_MATERIALS });
  assert.equal(b.type, 'interactive');
  assert.equal(b.interactive.type, 'list');
  assert.equal(b.interactive.action.button, texts.MENU_BUTTON);
  assert.equal(b.interactive.action.sections[0].rows.length, 4);
  assert.equal(b.interactive.action.sections[0].rows[2].description, 'קישור לגוגל דרייב, לגוגל דוקס או PDF');
  assert.equal(b.interactive.action.sections[0].rows[0].description, undefined);
});

// ── before payment (the entry flow) ─────────────────────────────────────────
test('switch off: "תפריט" in the entry flow is like any other text — the reminder, no menu', async () => {
  const w = world({ menusOn: false });
  await w.say(txt('X2-L'));
  await w.say(txt('תפריט'));
  assert.ok(w.sent.at(-1).text.startsWith(texts.REMIND_OPENING));
  assert.ok(!w.sent.some((s) => s.kind === 'list'));
});

test('before payment: "היי" is the reminder, "תפריט" opens the menu; a real question goes to Diva ([חדש 40])', async () => {
  const w = world();
  await w.say(txt('X2-L'));
  await w.say(txt('היי'));
  assert.ok(w.sent.at(-1).text.startsWith(texts.REMIND_OPENING));
  assert.equal(w.notes.length, 0);
  assert.ok(!w.sent.some((s) => s.kind === 'list'));
  await w.say(txt('תפריט'));
  const menu = w.sent.at(-1);
  assert.equal(menu.kind, 'list');
  assert.deepEqual(menu.rows, texts.MENU_PREPAID);
  assert.match(menu.text, /^שלום דיוה, כאן ליזי/);
  await w.say(txt('אפשר אתר בשלוש שפות?'));
  assert.equal(w.sent.at(-1).text, texts.X2_DIVA_QUESTION);
  assert.deepEqual(w.sent.at(-1).buttons, texts.X2_DIVA_QUESTION_BUTTONS);
  assert.equal(w.notes.at(-1).kind, 'question');
  // an old "כן, אוסיף" → the prompt; the next message reaches Diva without the sentence again
  await w.say(btn('x2u:add', 'כן, אוסיף'));
  assert.equal(w.sent.at(-1).text, texts.X2_WRITE_PROMPT);
  const before = w.sent.length;
  await w.say(txt('בעברית, אנגלית ורוסית'));
  assert.equal(w.sent.length, before + 1); // the client is never left with nothing (tester 4b #2, 23.12)
  assert.equal(w.sent.at(-1).text, 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.');
  assert.match(w.notes.at(-1).text, /אנגלית ורוסית/);
  await w.say(btn('x2u:wait', 'לא, מחכים'));
  assert.equal(w.sent.at(-1).text, texts.X2_WAIT_OK);
});

test('before payment: מצב ההזמנה → the stage and what is missing from Booster', async () => {
  const w = world({ lead: { status: 'x2_filling', requiredMissing: ['email', 'color'] } });
  await w.say(txt('X2-S'));
  await w.say(row('x2m:status', 'מצב ההזמנה'));
  const m = w.sent.at(-1);
  assert.equal(m.kind, 'buttons');
  assert.match(m.text, /שלב 1 מתוך 6[\s\S]*חסרים עוד:\n• כתובת מייל\n• הצבעים\n/);
  assert.deepEqual(m.buttons.map((b) => b.title), ['להשלים עכשיו', 'יש לי שאלה']);
  assert.equal(m.buttons[0].id, 'x2m:resume'); // the entry flow's code step (tested below)
});

test('before payment: מצב ההזמנה with no lead in Booster → "not sure" and Diva', async () => {
  const w = world({ lead: null });
  await w.say(txt('X2-L'));
  await w.say(row('x2m:status', 'מה מצב האתר'));
  assert.equal(w.sent.at(-1).text, texts.X2_UNKNOWN_MSG);
  assert.match(w.notes.at(-1).text, /מצב ההזמנה/);
});

test('before payment: להמשיך בשאלון → the link and a new code (the welcome sent none); יש לי שאלה → the list of questions', async () => {
  const w = world();
  await w.say(txt('X2-L'));
  assert.equal(w.sent.filter((s) => s.kind === 'code').length, 0);
  await w.say(row('x2m:resume', 'להמשיך בשאלון'));
  assert.equal(w.sent.filter((s) => s.kind === 'code').length, 1);
  assert.equal(w.sent.at(-2).text, texts.x2Resume({ link: 'https://divazuc.com/express/questionnaire', newCode: true }));
  await w.say(row('x2m:question', 'יש לי שאלה'));
  assert.equal(w.sent.at(-1).kind, 'list');
  assert.equal(w.sent.at(-1).text, texts.X2_QUESTIONS_ASK);
  assert.deepEqual(w.sent.at(-1).rows, texts.X2_QUESTION_ROWS);
});

test('before payment: an explicit wish for Diva gets the free-talk sentence with "לחזור לתהליך"', async () => {
  const w = world();
  await w.say(txt('X2-L'));
  await w.say(txt('אני רוצה לדבר עם דיוה'));
  assert.equal(w.sent.at(-1).text, texts.X2_TALK_DIVA);
  assert.deepEqual(w.sent.at(-1).buttons, texts.X2_TALK_DIVA_BUTTONS);
  assert.equal(w.notes.at(-1).kind, 'contact');
});

// ── after payment (a portal contact with an express state) ──────────────────
const PAID = {
  status: 'x2_live', quota: { requests_month: 10, used: 4, packs_left: 0 },
  next_charge_at: '2027-01-01T08:00:00Z', next_charge_ils: 249, refund_until: '2026-12-20T22:00:00Z',
};

test('after payment: "תפריט" → the main menu, saved to the chat history; no agent turn', async () => {
  const w = world({ contact: CONTACT, state: PAID });
  assert.equal(await w.say(txt('תפריט')), true);
  assert.equal(w.sent.at(-1).kind, 'list');
  assert.deepEqual(w.sent.at(-1).rows, texts.MENU_PAID);
  assert.equal(w.agentTurns.length, 0);
  assert.equal(w.saved.at(-1).direction, 'out');
  assert.match(w.saved.at(-1).text, /^שלום דיוה, כאן ליזי[\s\S]*• בקשת עדכון/);
});

test('after payment: מצב ההזמנה, חיוב וביטול, החזר — fixed answers from the state', async () => {
  const w = world({ contact: CONTACT, state: PAID });
  await w.say(row('x2m:status', 'מצב ההזמנה'));
  assert.match(w.sent.at(-1).text, /שלב 6 מתוך 6: האתר באוויר[\s\S]*נשארו לכם 6 בקשות/);
  assert.deepEqual(w.sent.at(-1).buttons.map((b) => b.title), ['בקשת עדכון', 'שליחת חומרים', 'הכל בסדר']);
  await w.say(btn('x2m:ok', 'הכל בסדר'));
  assert.equal(w.sent.at(-1).text, texts.X2_WAIT_OK);
  await w.say(row('x2m:billing', 'חיוב וביטול'));
  assert.deepEqual(w.sent.at(-1).rows, texts.MENU_BILLING);
  await w.say(row('x2m:bill:next', 'מתי החיוב הבא'));
  assert.match(w.sent.at(-1).text, /החיוב הבא: 1\.1\.2027, 249 ₪ \+ מע"מ/);
  await w.say(row('x2m:bill:refund', 'עד מתי החזר מלא'));
  assert.match(w.sent.at(-1).text, /החזר מלא עד 21\.12\.2026/);
  assert.equal(w.agentTurns.length, 0);
});

test('after payment: materials and a request get their prompt; the next message goes to the agent', async () => {
  const w = world({ contact: CONTACT, state: PAID });
  await w.say(row('x2m:materials', 'לשלוח חומרים'));
  assert.deepEqual(w.sent.at(-1).rows, texts.MENU_MATERIALS);
  await w.say(row('x2m:mat:photos', 'תמונות'));
  assert.equal(w.sent.at(-1).text, texts.X2_MATERIALS_PROMPT.photos);
  await w.say(btn('x2m:request', 'לבקש עדכון'));
  assert.equal(w.sent.at(-1).text, texts.X2_UPDATE_ASK);
  await w.say(txt('להחליף את הטלפון בכותרת'));
  assert.equal(w.agentTurns.length, 1);
});

test('after payment: cancel and the 5-updates pack go on to the agent', async () => {
  const w = world({ contact: CONTACT, state: PAID });
  await w.say(row('x2m:bill:cancel', 'לבטל את המנוי'));
  await w.say(row('x2m:bill:pack', 'חבילת 5 עדכונים'));
  assert.equal(w.agentTurns.length, 2);
  assert.equal(w.sent.length, 0);
});

test('after payment: a missing value → "not sure" and a line to Diva, never a guess', async () => {
  const w = world({ contact: CONTACT, state: { status: 'x2_live' } });
  await w.say(row('x2m:bill:next', 'מתי החיוב הבא'));
  assert.equal(w.sent.at(-1).text, texts.X2_UNKNOWN_MSG);
  assert.match(w.notes.at(-1).text, /החיוב הבא/);
});

test('after payment: not an express client, or the portal fails → the agent, as today', async () => {
  const a = world({ contact: CONTACT, state: null });
  await a.say(txt('תפריט'));
  assert.equal(a.agentTurns.length, 1);
  assert.equal(a.sent.length, 0);
  const b = world({ contact: CONTACT, stateErr: new Error('portal 500') });
  await b.say(row('x2m:status', 'מצב ההזמנה'));
  assert.equal(b.agentTurns.length, 1);
});

test('after payment: free text never touches the menus or the portal state', async () => {
  let calls = 0;
  const w = world({ contact: CONTACT, state: PAID });
  menus._setDepsForTest({ now: () => T0, async fetchXState() { calls++; return PAID; }, io: {} });
  await w.say(txt('אפשר לשנות את הצבע של הכפתור?'));
  assert.ok(calls <= 1, String(calls)); // the gate's one check that this is an express client (task b7c3e912), no menu
  assert.equal(w.agentTurns.length, 1);
});

test('switch off: an express client\'s "תפריט" goes to the agent', async () => {
  const w = world({ menusOn: false, contact: CONTACT, state: PAID });
  await w.say(txt('תפריט'));
  assert.equal(w.agentTurns.length, 1);
  assert.equal(w.sent.length, 0);
});

test('fetchXState: signed GET, 404 = not an express client, a state without status = none', async () => {
  const env = { BOT_SECRET: 's', PORTAL_URL: 'https://portal.test' };
  let seen;
  const ok = await menus.fetchXState('0528250088', { env, fetchFn: async (url, init) => { seen = { url, init }; return new Response(JSON.stringify({ lead_ref: 'L1', state: { status: 'x2_live' } }), { status: 200 }); } });
  assert.deepEqual(ok, { status: 'x2_live' });
  assert.equal(seen.url, 'https://portal.test/bot/x/state?phone=0528250088');
  assert.ok(seen.init.headers['x-bridge-signature']);
  assert.equal(await menus.fetchXState('0528250088', { env, fetchFn: async () => new Response('{}', { status: 404 }) }), null);
  assert.equal(await menus.fetchXState('0528250088', { env, fetchFn: async () => new Response('{"state":{}}', { status: 200 }) }), null);
  await assert.rejects(menus.fetchXState('0528250088', { env, fetchFn: async () => new Response('{}', { status: 500 }) }));
});

// ── Lizi's book for express clients (x2-scripts.js, x2-book.js) ──────────────
test('scripts: the 31 of Diva\'s export and "optout" (24.12), each ends with the voice line (a choice goes out without it), plural, no "אנחנו"', async () => {
  const { X2_SCRIPTS, scriptOf } = await import('../lib/client-mode/x2-scripts.js');
  assert.equal(X2_SCRIPTS.length, 32);
  assert.equal(new Set(X2_SCRIPTS.map((s) => s.id)).size, 32);
  assert.equal(texts.withoutVoiceLine(scriptOf('optout').text), texts.X2_OPTOUT_PAID); // Diva's wording of 24.12
  for (const s of X2_SCRIPTS) {
    assert.ok(s.text.endsWith(texts.VOICE_LINE), s.id);
    assert.doesNotMatch(s.text, /אנחנו|חבילות אקספרס/, s.id);
    if (s.id !== 'menu') assert.ok(s.buttons.length <= 3, s.id); // the menu's 4 go out as a list
    for (const b of s.buttons) assert.ok([...b].length <= 20, `${s.id}: ${b}`);
  }
  // the code's fixed messages are the scripts' own words
  assert.ok(scriptOf('unknown').text.startsWith(texts.X2_UNKNOWN_MSG.split('\n')[0]));
  assert.ok(scriptOf('human').text.startsWith(texts.X2_HUMAN_MSG.split('\n')[0]));
  assert.deepEqual([...scriptOf('menu').buttons, 'יש לי שאלה'], texts.MENU_PAID.map((r) => r.title));
});

test('express book: plural voice, the two fixed sentences, the scripts in the prompt, script prices grounded', async () => {
  const { normalizePlaybook } = await import('../lib/client-mode/playbook.js');
  const { expressPlaybook } = await import('../lib/client-mode/x2-book.js');
  const { buildSystemPrompt } = await import('../agents/client.js');
  const base = normalizePlaybook(null);
  const pb = expressPlaybook(base);
  assert.ok(pb.express);
  assert.match(pb.voice.hold_phrase, /^אני לא בטוחה לגבי זה\. אבדוק עם דיוה ואחזור אליכם\./);
  assert.match(pb.voice.wants_diva_phrase, /^אין שום בעיה, אני מעבירה את זה לדיוה/);
  const prompt = buildSystemPrompt(pb);
  assert.match(prompt, /## התסריטים של דיוה ללקוחות האקספרס/);
  assert.match(prompt, /### rounds-over/);
  assert.doesNotMatch(prompt, /לעולם לא "בדקתי עם דיוה" או "אבדוק עם דיוה"/);
  assert.doesNotMatch(prompt, /לא לכתוב רשימות/);
  assert.match(pb.grounding, /99 ₪/);
  assert.doesNotMatch(pb.grounding, /390|ליזי/); // the sums only, never the scripts' text
  // the retainer clients keep the 06.11 book untouched
  const old = buildSystemPrompt(base);
  assert.doesNotMatch(old, /התסריטים של דיוה/);
  assert.match(old, /לעולם לא "בדקתי עם דיוה" או "אבדוק עם דיוה"/);
});

test('price guard: only the scripts\' own sums are grounded, any other sum is caught', async () => {
  const { expressPlaybook, scriptSums } = await import('../lib/client-mode/x2-book.js');
  const { normalizePlaybook } = await import('../lib/client-mode/playbook.js');
  const { findUngroundedCommitments } = await import('../lib/client-mode/guards.js');
  assert.deepEqual(scriptSums().sort(), ['100 ₪', '49 ₪', '99 ₪']);
  const g = expressPlaybook(normalizePlaybook(null)).grounding;
  assert.deepEqual(findUngroundedCommitments('סקיצה נוספת עולה 99 ₪ + מע"מ', g), []);
  assert.deepEqual(findUngroundedCommitments('בלוג עולה 390 ₪ + מע"מ', g), ['390 ₪']);
  assert.deepEqual(findUngroundedCommitments('זה 150 ש"ח', g), ['ש"ח', '150 ש"ח']);
});

test('after payment: "השלמתי את התשלום" → the site status from the state, not an agent turn', async () => {
  const w = world({ contact: CONTACT, state: PAID });
  assert.equal(await w.say(txt('השלמתי את התשלום')), true);
  assert.match(w.sent.at(-1).text, /שלב 6 מתוך 6/);
  assert.equal(w.agentTurns.length, 0);
});

test('after payment: "החיוב לא עבר" → the approved "העברתי לדיוה" and a line to Diva, no new opening, no agent turn (tester 4b #10)', async () => {
  const w = world({ contact: CONTACT, state: PAID });
  assert.equal(await w.say(txt('קיבלתי הודעה שהחיוב נכשל')), true);
  assert.equal(w.sent.at(-1).text, 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.');
  assert.equal(w.notes.length, 1);
  assert.match(w.notes[0].text, /החיוב החודשי לא עבר/);
  assert.equal(w.agentTurns.length, 0);
  for (const t of ['החיוב לא עבר', 'התשלום החודשי לא עבר, מה עושים?', 'הכרטיס נדחה']) assert.equal(menus.chargeFailed(t), true, t);
  assert.equal(menus.chargeFailed('שילמתי'), false);
  assert.equal(menus.chargeFailed('מתי החיוב הבא?'), false);
});

// ── an old button (Diva 23.12 22:07–22:10, tester 4b #16) ──────────────────
const lq = await import('../lib/client-mode/x2-last-question.js');
const tapOn = (id, title, context) => ({ ...btn(id, title), context: { id: context } });
const Q = { to: FROM, text: 'לבצע את השינויים?', buttons: [{ id: 'x2r:yes', title: 'כן, לבצע' }, { id: 'x2r:fix', title: 'לתקן את הרשימה' }], businessId: BIZ };

test('old button with an open question: the same question again, its buttons, no agent turn; then a tap on it is answered', async () => {
  lq._clearForTest();
  const w = world({ contact: CONTACT, state: PAID });
  const resent = [];
  gate._setResendForTest(async (q) => { resent.push(q); return { messages: [{ id: 'wamid.Q2' }] }; });
  lq.rememberQuestion(FROM, 'wamid.Q', 'buttons', Q, Q.buttons.map((b) => b.id), T0);
  assert.equal(await w.say(tapOn('x2:start', 'יאללה, מתחילים', 'wamid.OLD')), true);
  assert.equal(resent.length, 1);
  assert.deepEqual(resent[0].args, Q);
  assert.equal(w.agentTurns.length, 0);
  // A tap on the question itself: not old — it goes on as before, and the question is answered.
  assert.equal(lq.oldTap(BIZ, FROM, tapOn('x2r:yes', 'כן, לבצע', 'wamid.Q'), T0), null);
  assert.equal(lq.lastQuestionOf(BIZ, FROM, T0).answered, true);
  gate._setResendForTest(null);
});

test('old button, no open question: a live client gets the main menu, one not live yet the current stage', async () => {
  for (const [state, kind] of [[PAID, 'list'], [{ ...PAID, status: 'x2_sketches_sent', stage: 4 }, 'buttons']]) {
    lq._clearForTest();
    const w = world({ contact: CONTACT, state });
    lq.rememberQuestion(FROM, 'wamid.Q', 'buttons', Q, Q.buttons.map((b) => b.id), T0);
    lq.oldTap(BIZ, FROM, tapOn('x2r:yes', 'כן, לבצע', 'wamid.Q'), T0); // answered
    assert.equal(await w.say(tapOn('x2a:no', 'לא עכשיו', 'wamid.OLD')), true);
    assert.equal(w.sent.at(-1).kind, kind);
    if (kind === 'list') assert.deepEqual(w.sent.at(-1).rows.map((r) => r.id), texts.MENU_PAID.map((r) => r.id));
    else assert.match(w.sent.at(-1).text, /שלב 4 מתוך 6/);
    assert.equal(w.agentTurns.length, 0);
  }
});

test('an agent\'s button tapped on a message that never had it (the welcome, the menu), nothing open: a live client gets the main menu, never the agent (tester 24.12, x2-80)', async () => {
  for (const [id, title] of [['x2r:yes', 'כן, לבצע'], ['x2b:yes', 'כן'], ['close:yes', 'כן, מאושר'], ['x2a:no', 'לא עכשיו']]) {
    lq._clearForTest();
    const w = world({ contact: CONTACT, state: PAID });
    const welcome = { to: FROM, text: 'מתחילים?', buttons: [{ id: 'x2:start', title: 'יאללה, מתחילים' }], businessId: BIZ };
    lq.rememberQuestion(FROM, 'wamid.W', 'buttons', welcome, ['x2:start'], T0);
    assert.equal(await w.say(tapOn(id, title, 'wamid.W')), true, id);
    assert.equal(w.sent.at(-1).kind, 'list', id);
    assert.deepEqual(w.sent.at(-1).rows.map((r) => r.id), texts.MENU_PAID.map((r) => r.id));
    assert.equal(w.agentTurns.length, 0, id);
  }
  // A question of the client's still open, and the tap on another message's button: that question again.
  lq._clearForTest();
  lq.rememberQuestion(FROM, 'wamid.Q', 'buttons', Q, Q.buttons.map((b) => b.id), T0);
  assert.equal(lq.oldTap(BIZ, FROM, tapOn('x2b:yes', 'כן', 'wamid.Q'), T0).act, 'resend');
  // Its own button on it: the answer, as before.
  assert.equal(lq.oldTap(BIZ, FROM, tapOn('x2r:yes', 'כן, לבצע', 'wamid.Q'), T0), null);
  // A real closing tap (with its request) keeps its own handler.
  assert.equal(lq.oldTap(BIZ, FROM, tapOn('close:yes:r1', 'כן, מאושר', 'wamid.OLD'), T0), null);
});

test('old button rule: Booster\'s own decisions, no context, or nothing known → as before', () => {
  lq._clearForTest();
  assert.equal(lq.oldTap(BIZ, FROM, tapOn('x2b:yes', 'כן', 'wamid.OLD'), T0), null); // nothing known (a restart)
  lq.rememberQuestion(FROM, 'wamid.Q', 'buttons', Q, ['x2r:yes'], T0);
  for (const id of ['x2s:1', 'x2r:part', 'x2c:publish', 'x2p:go', 'x2m:menu']) assert.equal(lq.oldTap(BIZ, FROM, tapOn(id, 't', 'wamid.OLD'), T0), null, id);
  assert.equal(lq.oldTap(BIZ, FROM, btn('x2b:yes', 'כן'), T0), null);
  assert.equal(lq.oldTap(BIZ, FROM, tapOn('x2b:yes', 'כן', 'wamid.OLD'), T0 + lq.KEEP_MS + 1), null);
  assert.equal(lq.oldTap(BIZ, FROM, tapOn('x2b:yes', 'כן', 'wamid.OLD'), T0).act, 'resend');
  assert.equal(lq.oldTap('another-business', FROM, tapOn('x2b:yes', 'כן', 'wamid.OLD'), T0), null); // per business
  // The same question sent again: a tap on its earlier copy answers it; the same button of ANOTHER message does not.
  lq.rememberQuestion(FROM, 'wamid.Q2', 'buttons', Q, ['x2r:yes'], T0);
  assert.equal(lq.oldTap(BIZ, FROM, tapOn('x2r:yes', 'כן, לבצע', 'wamid.OTHER'), T0).act, 'resend');
  assert.equal(lq.oldTap(BIZ, FROM, tapOn('x2r:yes', 'כן, לבצע', 'wamid.Q'), T0), null);
  assert.equal(lq.lastQuestionOf(BIZ, FROM, T0).answered, true);
});

test('a lead\'s button from a client, nothing open (tester 24.12, x2-86): the stage, never the agent or the lead\'s question', async () => {
  lq._clearForTest();
  const w = world({ contact: CONTACT, state: PAID });
  const welcome = { to: FROM, text: 'מתחילים?', buttons: [{ id: 'x2:start', title: 'יאללה, מתחילים' }, { id: 'x2:question', title: 'יש לי שאלה' }], businessId: BIZ };
  lq.rememberQuestion(FROM, 'wamid.W', 'buttons', welcome, welcome.buttons.map((b) => b.id), T0);
  assert.equal(await w.say(tapOn('x2:start', 'יאללה, מתחילים', 'wamid.W')), true);
  assert.equal(w.sent.at(-1).kind, 'list'); // live: the main menu
  assert.equal(w.agentTurns.length, 0);
});

test('open question: a menu does not take its place; a typed answer closes it; a lead\'s question is never open for a client', () => {
  lq._clearForTest();
  lq.rememberQuestion(FROM, 'wamid.Q', 'buttons', Q, Q.buttons.map((b) => b.id), T0);
  lq.rememberQuestion(FROM, 'wamid.M', 'buttons', { to: FROM, text: 'צריך עוד משהו?', buttons: [{ id: 'x2m:request', title: 'בקשת עדכון' }], businessId: BIZ }, ['x2m:request'], T0 + 1);
  const q = lq.openQuestionOf(BIZ, FROM, T0 + 2);
  assert.equal(q?.waId, 'wamid.Q');
  assert.equal(lq.answeredByText(q, 'רגע, למה?', () => false), false);
  assert.equal(lq.answeredByText(q, 'כן, לבצע', () => false), true);
  assert.equal(lq.answeredByText(q, 'לא, תודה', () => false), true);
  assert.equal(lq.answeredByText(q, 'לא הבנתי למה', () => false), false);
  lq._clearForTest();
  lq.rememberQuestion(FROM, 'wamid.W', 'buttons', { to: FROM, text: 'מתחילים?', buttons: [{ id: 'x2:start', title: 'יאללה, מתחילים' }], businessId: BIZ }, ['x2:start'], T0);
  assert.equal(lq.openQuestionOf(BIZ, FROM, T0 + 1), null);
});

