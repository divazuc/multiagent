// A client who paid by Booster (Diva's hand mark) while the portal does not know the phone (Diva's live check, 24.12.2026
// 14:54–14:58, real environment: every button and every input got only the site's status, a photo was lost):
// the whole path of a paying client — the menus, every button, the materials, a question to Diva.
// Also: materials while the sketches are in the works (Diva 24.12 15:01, her wording word for word), a double tap
// answered once, "לא, להמשיך" of a paying client, and the code that is promised only when the portal gives one.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const gate = await import('../lib/client-mode/gate.js');
const x2 = await import('../lib/client-mode/x2-entry.js');
const menus = await import('../lib/client-mode/x2-menus.js');
const h = await import('../lib/client-mode/handler.js');
const texts = await import('../lib/client-mode/x2-texts.js');
const sketch = await import('../lib/client-mode/x2-sketch.js');
const optout = await import('../lib/client-mode/x2-optout.js');

const BIZ = 'biz-x2';
const PNID = 'pnid-x2';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const tap = (id, title = id) => ({ id: crypto.randomUUID(), type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } } });
const txt = (body) => ({ id: crypto.randomUUID(), type: 'text', text: { body } });

function gateWorld({ lead, contact = null, clientMode = true } = {}) {
  process.env.LIZI_X2 = 'on';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  process.env.LIZI_X2_MENUS = 'on';
  const turns = [];
  const x2Turns = [];
  const menuCalls = [];
  gate._clearCacheForTest();
  gate._setDbForTest({
    async getBusinessByPhoneNumberId() { return { id: BIZ }; },
    async isClientModeEnabled() { return clientMode; },
    async saveClientMessage() {},
  });
  gate._setPortalLookupForTest(async () => contact);
  gate._setBoosterLookupForTest(async () => lead);
  gate._setStanddownForTest(async () => false);
  gate._setHandlerForTest(async (a) => { turns.push(a); });
  gate._setX2HandlerForTest(async (a) => { x2Turns.push(a); });
  gate._setMenuForTest(async (a) => { menuCalls.push(a); return null; });
  gate._setChangeNotesForTest(async () => false);
  gate._setConfirmWaitForTest(async () => false);
  gate._setPaidOptOutForTest(async () => false);
  gate._setX2TapForTest(async () => false);
  return { turns, x2Turns, menuCalls, say: (m, now = Date.now()) => gate.routeClientMessage({ phoneNumberId: PNID, from: FROM, message: m, profileName: 'דיוה' }, now) };
}

// ── the gate ────────────────────────────────────────────────────────────────
for (const lead of [
  { status: 'x2_paid' }, { status: 'x2_sketch_review' }, { status: 'x2_sketches_sent' }, { status: 'x2_live' },
  { status: 'x2_payment_failed' }, { status: 'x2_down' }, { status: 'x2_checkout', paidAt: '2026-12-24T10:00:00Z' },
]) {
  test(`paid by Booster (${lead.status}${lead.paidAt ? ' + paid_at' : ''}), portal does not know → the client path, not Lizi of the express`, async () => {
    const w = gateWorld({ lead: { ...lead, business: 'עסק בדיקה PWTEST' } });
    assert.equal(await w.say(txt('יש לי שאלה על הדומיין')), true);
    assert.equal(w.x2Turns.length, 0);
    assert.equal(w.turns.length, 1);
    assert.deepEqual(w.turns[0].contact.clients, []);
    assert.equal(w.turns[0].contact.booster.status, lead.status);
    // a menu tap reaches the paid menus
    await w.say(tap('x2m:materials', 'שליחת חומרים'));
    assert.equal(w.menuCalls.filter((a) => a.message?.interactive?.button_reply?.id === 'x2m:materials').length, 1);
  });
}

test('refund eligibility is never guessed from Booster\'s status alone (refund_used unknown)', async () => {
  const { refundUntil } = await import('../lib/client-mode/x2-cancel.js');
  assert.equal(refundUntil({ status: 'x2_paid', paid_at: new Date().toISOString(), source: 'booster' }), null);
  assert.ok(refundUntil({ status: 'x2_paid', paid_at: new Date().toISOString() }));
  const C = await import('../lib/client-mode/x2-cancel.js');
  assert.equal(C.refundAnswer(C.REFUND_TEXT, { status: 'x2_paid', paid_at: '2026-01-01T10:00:00Z', source: 'booster' }), null);
  assert.match(C.refundLine('דיוה', { until: null }), /לא יודעת אם/);
});

test('a refunded or closed lead with a paid_at is not paying', () => {
  for (const status of ['x2_refund', 'x2_closed', 'x2_purged']) assert.equal(x2.payingLead({ status, paidAt: '2026-12-01T10:00:00Z' }), false, status);
  assert.equal(x2.payingLead({ status: 'x2_cancelled', paidAt: '2026-12-01T10:00:00Z' }), true); // served to the period's end
});

for (const status of ['x2_contacted', 'x2_filling', 'x2_checkout', 'x2_purged']) {
  test(`not paid (${status}), portal does not know → Lizi of the express, as before`, async () => {
    const w = gateWorld({ lead: { status } });
    await w.say(txt('היי'));
    assert.equal(w.x2Turns.length, 1);
    assert.equal(w.turns.length, 0);
  });
}

// Live has client_mode_enabled = false (task b7c3e912, Diva 25.12 07:35): a paying express client gets the client's
// whole path all the same, and is never in the shadow week (contact.express).
test('client mode off: a paid lead the portal does not know gets the paying client\'s whole path', async () => {
  const w = gateWorld({ lead: { status: 'x2_paid' }, clientMode: false });
  await w.say(txt('היי'));
  assert.equal(w.x2Turns.length, 0);
  assert.equal(w.turns.length, 1);
  assert.equal(w.turns[0].contact.express, true);
});

test('a double tap: the same button under the same message inside 10 seconds is answered once', async () => {
  const w = gateWorld({ lead: { status: 'x2_live' } });
  const t0 = Date.parse('2026-12-24T12:00:00Z');
  const m = tap('x2m:request', 'בקשת עדכון');
  await w.say(m, t0);
  await w.say({ ...m, id: crypto.randomUUID() }, t0 + 2_000);
  assert.equal(w.menuCalls.length, 1);
  await w.say({ ...m, id: crypto.randomUUID() }, t0 + 2_000 + gate.TAP_REPEAT_MS + 1);
  assert.equal(w.menuCalls.length, 2);
  // another button right after is not a repeat
  await w.say(tap('x2m:materials'), t0 + 2_000 + gate.TAP_REPEAT_MS + 2);
  assert.equal(w.menuCalls.length, 3);
});

// The real environment (task ff035bbb): a double "כן, לפרסם" under "השינוי מוכן" got "העברתי לדיוה" twice. Only the
// choices under Booster's request update (x2r:) have their own second-tap answer ("כבר קיבלתי את הבחירה").
test('a double tap on the change buttons (x2c:) is answered once; the request choices (x2r:) are never swallowed', () => {
  const t0 = Date.parse('2026-12-27T12:00:00Z');
  const under = (id) => ({ type: 'interactive', context: { id: 'wamid.ready-1' }, interactive: { type: 'button_reply', button_reply: { id, title: id } } });
  for (const id of ['x2c:publish', 'x2c:notes', 'x2c:ok', 'x2c:note']) {
    assert.equal(gate.repeatTap(FROM, under(id), t0), false, id);
    assert.equal(gate.repeatTap(FROM, under(id), t0 + 1_000), true, `${id} again`);
  }
  assert.equal(gate.repeatTap(FROM, under('x2r:wait'), t0 + 2_000), false);
  assert.equal(gate.repeatTap(FROM, under('x2r:wait'), t0 + 3_000), false);
});

// ── the menus: Booster's state when the portal has none ─────────────────────
function menuWorld({ portalState = null, lead = null } = {}) {
  const sent = [];
  const saved = [];
  const notes = [];
  menus._setDepsForTest({
    fetchXState: async () => portalState,
    lookupLead: async () => lead,
    io: {
      async sendText({ text }) { sent.push({ text }); return { messages: [{ id: 'w1' }] }; },
      async sendButtons({ text, buttons }) { sent.push({ text, buttons }); return { messages: [{ id: 'w1' }] }; },
      async sendList({ text, rows }) { sent.push({ text, rows }); return { messages: [{ id: 'w1' }] }; },
      async notify(kind, text) { notes.push(text); },
      async saveOut(row) { saved.push(row); },
    },
  });
  process.env.LIZI_X2_MENUS = 'on';
  return { sent, saved, notes };
}
const listTap = (id) => ({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: '' } } });

test('expressState: the portal has none, Booster has a paying client → Booster\'s status (source booster); not paying → null', async () => {
  menuWorld({ lead: { status: 'x2_sketch_review', business: 'עסק בדיקה PWTEST' } });
  const st = await menus.expressState(FROM);
  assert.equal(st.status, 'x2_sketch_review');
  assert.equal(st.source, 'booster');
  menuWorld({ lead: { status: 'x2_filling' } });
  assert.equal(await menus.expressState(FROM), null);
  menuWorld({ portalState: { status: 'x2_live', stage: 6 }, lead: { status: 'x2_sketch_review' } });
  assert.equal((await menus.expressState(FROM)).status, 'x2_live'); // the portal wins when it knows
});

for (const status of ['x2_paid', 'x2_sketching', 'x2_sketch_review']) {
  test(`"שליחת חומרים" while the sketches are in the works (${status}) → Diva's wording word for word, kept as a materials prompt`, async () => {
    const w = menuWorld({ lead: { status } });
    const r = await menus.handlePaidMenu({ businessId: BIZ, from: FROM, contact: { clients: [] }, message: listTap('x2m:materials'), text: null });
    assert.equal(r.done, 'materials');
    assert.equal(w.sent[0].text, 'אפשר לשלוח לי כאן לוגו, תמונות או טקסטים. הסקיצות כבר בעבודה, ולכן החומרים ייכנסו לאתר אחרי שתבחרו סקיצה.');
    assert.equal(w.saved[0].message_type, texts.MATERIALS_TYPE);
  });
}

test('"שליחת חומרים" after the sketches (live) → the materials list, as before', async () => {
  const w = menuWorld({ portalState: { status: 'x2_live', stage: 6 } });
  await menus.handlePaidMenu({ businessId: BIZ, from: FROM, contact: { clients: [] }, message: listTap('x2m:materials'), text: null });
  assert.deepEqual(w.sent[0].rows, texts.MENU_MATERIALS);
});

test('a client the portal does not know: "תפריט", "מה מצב האתר" and "בקשת עדכון" answer from Booster\'s status', async () => {
  const w = menuWorld({ lead: { status: 'x2_live', business: 'עסק בדיקה PWTEST' } });
  const c = { clients: [], booster: { status: 'x2_live' } };
  assert.equal((await menus.handlePaidMenu({ businessId: BIZ, from: FROM, contact: c, message: txt('תפריט'), text: 'תפריט' })).done, 'menu');
  assert.equal((await menus.handlePaidMenu({ businessId: BIZ, from: FROM, contact: c, message: listTap('x2m:status'), text: null })).done, 'status');
  assert.equal((await menus.handlePaidMenu({ businessId: BIZ, from: FROM, contact: c, message: listTap('x2m:request'), text: null })).done, 'request');
  assert.equal(w.sent[2].text, texts.X2_UPDATE_ASK);
  // the next charge is only in the portal's state → Diva, never a guess
  assert.equal((await menus.handlePaidMenu({ businessId: BIZ, from: FROM, contact: c, message: listTap('x2m:bill:next'), text: null })).done, 'unsure');
  assert.equal(w.notes.length, 1);
});

// ── the turn: materials to Booster, a question to Diva ──────────────────────
const at = (msAgo) => new Date(Date.now() - msAgo).toISOString();
function turnWorld({ rows, materials = async () => ({ ok: true }), question = async () => ({ ok: true }), stage = 3, lastQ = null }) {
  process.env.LIZI_X2 = 'on';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  const sent = [];
  const toBooster = [];
  const questions = [];
  const tg = [];
  h._setDbForTest({ async recentRows() { return rows; }, async requestOfSent() { return null; }, async saveOut() {}, async saveMedia() {} });
  h._setDepsForTest({
    standdown: async () => false,
    shadow: { isShadow: async () => false },
    send: async (m) => { sent.push(m); return { messages: [{ id: 'w2' }] }; },
    sendButtons: async (m) => { sent.push(m); return { messages: [{ id: 'w2' }] }; },
    sendTelegram: async (t) => { tg.push(t); return true; },
    media: { token: async () => 'tok', download: async () => ({ bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), size: 7, mime: 'image/jpeg' }) },
    menus: { menusOn: () => true, expressState: async () => ({ status: stage === 3 ? 'x2_sketch_review' : 'x2_live', stage, source: 'booster' }) },
    lastQuestion: { openQuestionOf: () => null, answeredByText: () => false, lastQuestionOf: () => lastQ },
    materials: async (a) => { toBooster.push(a); return materials(a); },
    question: async (a) => { questions.push(a); return question(a); },
    agent: async () => { throw new Error('the agent must not answer here'); },
  });
  return { sent, toBooster, questions, tg };
}
const outPrompt = (msAgo) => ({ direction: 'out', message_type: texts.MATERIALS_TYPE, sent_text: texts.X2_MATERIALS_SKETCHING, text: texts.X2_MATERIALS_SKETCHING, created_at: at(msAgo) });
const inImage = (msAgo, extra = {}) => ({ id: 7, direction: 'in', handled: 'client_mode', message_type: 'image', text: null, wa_message_id: 'wamid.IMG', media: [{ type: 'image', id: 'm-1', mime: 'image/jpeg' }], created_at: at(msAgo), ...extra });
const bc = { name: 'דיוה', clients: [], booster: { status: 'x2_sketch_review' } };

// Path 24.12: a client the portal does not know taps "כן, לבטל" under the cancel question.
test('"כן, לבטל" from a client the portal does not know: Diva gets the cancel itself; nothing recorded, no refund promised', async () => {
  const yes = [{ direction: 'in', handled: 'client_mode', message_type: 'text', text: 'כן, לבטל ולקבל החזר', created_at: at(1_000) }];
  let w = turnWorld({ rows: yes, stage: 6, lastQ: { ids: new Set(['x2x:yes', 'x2x:no']) } });
  const reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact: { ...bc, booster: { status: 'x2_live' } } });
  assert.equal(w.questions.length, 0);
  assert.equal(w.tg.length, 1);
  assert.match(w.tg[0], /אישר\/ה ביטול מנוי/);
  assert.match(w.tg[0], /לא הבטיחה החזר/);
  assert.doesNotMatch(String(reply), /תקבלו החזר|ההחזר יבוצע/);
  // No cancel question before it: a plain question, as before.
  w = turnWorld({ rows: yes, stage: 6, lastQ: null });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact: { ...bc, booster: { status: 'x2_live' } } });
  assert.equal(w.questions.length, 1);
});

test('Diva\'s case: "שליחת חומרים" → a photo → kept in the client\'s materials in Booster, Diva\'s 23:50 line word for word', async () => {
  const w = turnWorld({ rows: [outPrompt(5_000), inImage(1_000)] });
  const reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact: bc });
  assert.equal(reply, 'קיבלתי ושמרתי את החומרים. הם ייכנסו לאתר אחרי שתבחרו סקיצה.');
  assert.equal(texts.X2_MATERIALS_KEPT, reply);
  assert.equal(w.toBooster.length, 1);
  assert.equal(w.toBooster[0].kind, 'image');
  assert.equal(w.toBooster[0].messageId, 'wamid.IMG');
  assert.ok(w.toBooster[0].file.bytes.length > 0);
  assert.equal(w.tg.length, 0);
});

test('materials Booster could not keep (the route is missing) → one line to Diva with what was sent', async () => {
  const w = turnWorld({ rows: [outPrompt(5_000), inImage(1_000)], materials: async () => ({ ok: false, error: 'http_404' }) });
  const reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact: bc });
  assert.equal(reply, sketch.SKETCH_FAILED);
  assert.equal(w.tg.length, 1);
  assert.match(w.tg[0], /חומרים/);
  assert.match(w.tg[0], /תמונה/);
});

test('the 23:50 line only when kept and the sketches are in the works: a site already live → "העברתי לדיוה"; one of two not kept → "העברתי לדיוה"', async () => {
  let w = turnWorld({ rows: [outPrompt(5_000), inImage(1_000)], stage: 6 });
  let reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact: { ...bc, booster: { status: 'x2_live' } } });
  assert.equal(w.toBooster.length, 1);
  assert.equal(reply, sketch.SKETCH_FAILED);
  let n = 0;
  w = turnWorld({ rows: [outPrompt(5_000), inImage(2_000), inImage(1_000, { id: 8, wa_message_id: 'wamid.IMG2' })], materials: async () => (n++ ? { ok: false, error: 'http_500' } : { ok: true }) });
  reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact: bc });
  assert.equal(reply, sketch.SKETCH_FAILED);
  assert.equal(w.tg.length, 1);
});

test('a photo alone while the sketches are in the works (no prompt) is materials too; a text after the prompt as well', async () => {
  let w = turnWorld({ rows: [inImage(1_000)] });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact: bc });
  assert.equal(w.toBooster.length, 1);
  w = turnWorld({ rows: [outPrompt(5_000), { direction: 'in', handled: 'client_mode', message_type: 'text', text: 'הסלוגן: הכי טעים בעיר', wa_message_id: 'wamid.T', created_at: at(1_000) }] });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact: bc });
  assert.equal(w.toBooster[0].kind, 'text');
  assert.equal(w.toBooster[0].text, 'הסלוגן: הכי טעים בעיר');
});

test('a client the portal does not know asks a question → it reaches Diva with its words (Booster keeps it, else a line)', async () => {
  let w = turnWorld({ rows: [{ direction: 'in', handled: 'client_mode', message_type: 'text', text: 'אפשר להוסיף עמוד צור קשר?', wa_message_id: 'wamid.Q', created_at: at(1_000) }], stage: 6 });
  const reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact: { ...bc, booster: { status: 'x2_live' } } });
  assert.ok(reply);
  assert.equal(w.questions.length, 1);
  assert.match(w.questions[0].text, /עמוד צור קשר/);
  assert.equal(w.tg.length, 0);
  w = turnWorld({ rows: [{ direction: 'in', handled: 'client_mode', message_type: 'text', text: 'אפשר להוסיף עמוד צור קשר?', created_at: at(1_000) }], stage: 6, question: async () => ({ ok: false, error: 'http_404' }) });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact: { ...bc, booster: { status: 'x2_live' } } });
  assert.equal(w.tg.length, 1);
  assert.match(w.tg[0], /עמוד צור קשר/);
});

// ── "לא, להמשיך" from a paying client ───────────────────────────────────────
test('"לא, להמשיך" (an old lead message) from a paying client → back to the client\'s point, never the lead\'s stage', async () => {
  const sent = [];
  optout._setDepsForTest({
    menus: { menusOn: () => false },
    lastQuestion: { openQuestionOf: () => null, KEEP_MS: 1 },
    io: {
      async sendText({ text }) { sent.push(text); }, async sendButtons({ text }) { sent.push(text); },
      async resend() {}, async notify() {}, async standdown() { return false; },
      async lookupLead() { return { status: 'x2_sketches_sent' }; }, async session() { return null; },
    },
  });
  assert.equal(await optout.handlePaidOptOut({ businessId: BIZ, from: FROM, message: tap('x2:optno', 'לא, להמשיך') }), true);
  assert.deepEqual(sent, [texts.X2_WAIT_OK]);
  optout._setDepsForTest({
    io: { async lookupLead() { return { status: 'x2_filling' }; }, async session() { return null; }, async standdown() { return false; } },
  });
  assert.equal(await optout.handlePaidOptOut({ businessId: BIZ, from: FROM, message: tap('x2:optno', 'לא, להמשיך') }), 'lead');
});

// Real environment r2-e (24.12): x2_cancelled (served to its period's end) unknown to the portal got the questionnaire.
test('"לא, להמשיך" — x2_cancelled / x2_payment_failed / x2_down are still paying; refund and closed are not', async () => {
  const cases = { x2_cancelled: true, x2_payment_failed: true, x2_down: true, x2_refund: 'lead', x2_closed: 'lead' };
  for (const [status, want] of Object.entries(cases)) {
    const sent = [];
    optout._setDepsForTest({
      menus: { menusOn: () => false },
      lastQuestion: { openQuestionOf: () => null, KEEP_MS: 1 },
      io: {
        async sendText({ text }) { sent.push(text); }, async sendButtons({ text }) { sent.push(text); },
        async resend() {}, async notify() {}, async standdown() { return false; },
        async lookupLead() { return { status }; }, async session() { return null; },
      },
    });
    assert.equal(await optout.handlePaidOptOut({ businessId: BIZ, from: FROM, message: tap('x2:optno', 'לא, להמשיך') }), want, status);
  }
});

// ── the code: promised only when the portal gives one ───────────────────────
let lastX2Deps = null;
const x2Deps = () => lastX2Deps;
function codeWorld({ limited }) {
  const sessions = new Map();
  const sent = [];
  x2._setDbForTest({
    async getSession(b, p) { return sessions.get(`${b}|${p}`) ?? null; },
    async saveSession(row) { sessions.set(`${row.business_id}|${row.phone}`, { ...(sessions.get(`${row.business_id}|${row.phone}`) ?? {}), ...row }); },
  });
  let now = Date.parse('2026-12-24T10:00:00Z');
  x2._setDepsForTest(lastX2Deps = {
    now: () => now,
    env: { X2_QUESTIONNAIRE_URL: 'https://divazuc.com/express/questionnaire' },
    lookupLead: async () => ({ status: 'x2_filling' }),
    requestCode: async () => (limited ? { limited: true } : { code: '123456' }),
    menus: { menusOn: () => false },
    io: {
      async sendText({ text }) { sent.push({ text }); return { messages: [{}] }; },
      async sendButtons({ text }) { sent.push({ text }); return { messages: [{}] }; },
      async sendCode({ code }) { sent.push({ code }); return { messages: [{}] }; },
      async sendList({ text }) { sent.push({ text }); return { messages: [{}] }; },
      async notify() {},
    },
  });
  sessions.set(`${BIZ}|0528250088`, { business_id: BIZ, phone: '0528250088', created_at: new Date(now - 3600e3).toISOString(), welcome_sent_at: new Date(now - 3600e3).toISOString() });
  return { sent, tick: (ms) => { now += ms; }, claim: { phone: '0528250088', x2: null, session: sessions.get(`${BIZ}|0528250088`) } };
}

test('the 4th code in an hour: no "the code comes in the next message" — only the approved wait message', async () => {
  const w = codeWorld({ limited: true });
  await x2.handleX2Message({ businessId: BIZ, from: FROM, message: tap('x2:code', 'לשלוח קוד חדש'), claim: w.claim });
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].text, texts.X2_CODE_WAIT);
  assert.ok(!w.sent.some((m) => /בהודעה הבאה/.test(m.text ?? '')));
});

test('a code granted: the link first, then the code', async () => {
  const w = codeWorld({ limited: false });
  await x2.handleX2Message({ businessId: BIZ, from: FROM, message: tap('x2:code', 'לשלוח קוד חדש'), claim: w.claim });
  assert.match(w.sent[0].text, /בהודעה הבאה/);
  assert.equal(w.sent[1].code, '123456');
});

test('a second "לשלוח קוד חדש" inside the minute → the link with "the code is in the previous message", no silence, no code', async () => {
  const w = codeWorld({ limited: false });
  await x2.handleX2Message({ businessId: BIZ, from: FROM, message: tap('x2:code'), claim: w.claim });
  w.tick(5_000);
  const claim2 = { ...w.claim, session: { ...w.claim.session, last_code_at: new Date(Date.parse('2026-12-24T10:00:00Z')).toISOString() } };
  await x2.handleX2Message({ businessId: BIZ, from: FROM, message: tap('x2:code'), claim: claim2 });
  assert.equal(w.sent.at(-1).text, texts.x2Resume({ link: 'https://divazuc.com/express/questionnaire', newCode: false }));
  assert.equal(w.sent.filter((m) => m.code).length, 1);
});

// ── mismatch 24.12: the lead Booster has mid-way, Booster down, the portal behind Booster ───────────────────────────
test('a lead Booster has in the questionnaire writes for the first time here (no session) → where the lead stopped, not the welcome', async () => {
  for (const status of ['x2_filling', 'x2_checkout']) {
    const w = codeWorld({ limited: false });
    x2._setDepsForTest({ ...x2Deps(w), lookupLead: async () => ({ status, requiredMissing: ['what'] }) });
    await x2.handleX2Message({ businessId: BIZ, from: FROM, message: txt('היי'), claim: { phone: '0528250088', x2: null, session: null, lead: { status, requiredMissing: ['what'] } } });
    assert.ok(w.sent.length >= 1);
    assert.doesNotMatch(w.sent[0].text, /נעים מאוד/, status);
    assert.match(w.sent[0].text, new RegExp(texts.REMIND_OPENING.slice(0, 12)), status);
  }
});

// Matrix R4 (real env 24.12): a question or a voice note as the very first message reached nobody.
test('a question / a voice note as the first message: the opening as always, and the question to Diva (Booster, else Lizi\'s line)', async () => {
  const voice = { type: 'audio', id: 'wamid.v1', audio: { id: 'media-1', mime_type: 'audio/ogg', voice: true } };
  for (const [status, msg] of [[null, txt('אפשר לחבר לאתר את היומן של גוגל שלי?')], ['x2_filling', txt('אפשר לחבר לאתר את היומן של גוגל שלי?')], ['x2_checkout', voice]]) {
    const w = codeWorld({ limited: false });
    const kept = []; const notes = [];
    const lead = status ? { status, requiredMissing: ['what'] } : null;
    const d = x2Deps(w);
    x2._setDepsForTest({ ...d, lookupLead: async () => lead, questionLead: async (q) => { kept.push(q); return { ok: false, error: 'http_404' }; }, io: { ...d.io, async notify(kind, text) { notes.push(text); } } });
    await x2.handleX2Message({ businessId: BIZ, from: FROM, message: msg, claim: { phone: '0528250088', x2: null, session: null, lead } });
    assert.equal(w.sent.length, 1, String(status));
    assert.match(w.sent[0].text, status ? new RegExp(texts.REMIND_OPENING.slice(0, 12)) : /נעים מאוד/, String(status));
    assert.equal(kept.length, 1, String(status));
    assert.equal(notes.length, 1, String(status));
    assert.match(notes[0], msg.type === 'audio' ? /הקלטה/ : /היומן של גוגל/);
  }
  // Booster kept it → no second line from Lizi; "היי" is not a question → nothing to Diva.
  for (const [msg, n] of [[txt('אפשר לחבר לאתר את היומן של גוגל שלי?'), 1], [txt('היי'), 0]]) {
    const w = codeWorld({ limited: false });
    const kept = []; const notes = [];
    const d = x2Deps(w);
    x2._setDepsForTest({ ...d, lookupLead: async () => null, questionLead: async (q) => { kept.push(q); return { ok: true }; }, io: { ...d.io, async notify(kind, text) { notes.push(text); } } });
    await x2.handleX2Message({ businessId: BIZ, from: FROM, message: msg, claim: { phone: '0528250088', x2: null, session: null, lead: null } });
    assert.equal(kept.length, n);
    assert.equal(notes.length, 0);
  }
});

// Mismatch lag-live-cancelled (real env 24.12): the portal says live, Booster already has the cancel.
test('the portal lags: live there, cancelled in Booster → the cancel wins (the stage stays), and "לבטל את המנוי" never asks again', async () => {
  menuWorld({ portalState: { status: 'x2_live', stage: 6, paid_at: new Date(Date.now() - 5 * 864e5).toISOString(), business_name: 'עסק בדיקה PWTEST' }, lead: { status: 'x2_cancelled' } });
  const st = await menus.expressState(FROM);
  assert.equal(st.status, 'x2_cancelled');
  assert.equal(st.stage, 6);
  const prev = process.env.LIZI_X2_CANCEL;
  process.env.LIZI_X2_CANCEL = 'on';
  try {
    const w = menuWorld({ portalState: { status: 'x2_live', stage: 6, paid_at: new Date(Date.now() - 5 * 864e5).toISOString() }, lead: { status: 'x2_cancelled' } });
    const r = await menus.handlePaidMenu({ businessId: BIZ, from: FROM, contact: { clients: [] }, message: listTap('x2m:bill:cancel'), text: null });
    assert.equal(r.passOn, true);
    assert.ok(!w.sent.some((m) => (m.buttons ?? []).some((b) => b.id === 'x2x:yes')));
  } finally { if (prev === undefined) delete process.env.LIZI_X2_CANCEL; else process.env.LIZI_X2_CANCEL = prev; }
});

test('the portal lags behind Booster (stage 4 there, x2_live in Booster) → Booster\'s later stage', async () => {
  menuWorld({ portalState: { status: 'x2_sketches_sent', stage: 4, business_name: 'עסק בדיקה PWTEST' }, lead: { status: 'x2_live' } });
  const st = await menus.expressState(FROM);
  assert.equal(st.status, 'x2_live');
  assert.equal(st.stage, 6);
  assert.equal(st.business_name, 'עסק בדיקה PWTEST');
  menuWorld({ portalState: { status: 'x2_live', stage: 6 }, lead: { status: 'x2_sketches_sent' } });
  assert.equal((await menus.expressState(FROM)).stage, 6); // Booster behind: the portal's
});

test('Booster cannot be read, no session, the portal has a paying stage → the site\'s status, never the welcome', async () => {
  const w = codeWorld({ limited: false });
  const state = { status: 'x2_sketches_sent', stage: 4, business_name: 'עסק בדיקה PWTEST' };
  x2._setDepsForTest({
    ...x2Deps(), lookupLead: async () => { throw new Error('booster down'); },
    menus: { menusOn: () => false, menuTap: () => null, expressState: async () => state },
  });
  await x2.handleX2Message({ businessId: BIZ, from: FROM, message: txt('היי'), claim: { phone: '0528250088', x2: null, session: null } });
  assert.equal(w.sent.at(-1).text, texts.paidStatusText(state, { business: 'עסק בדיקה PWTEST' }));
});

// ── back after a cancel or a refund (Diva 24.12.2026 16:18–16:19, 18:29–18:30) ──────────────────────────────────────
const REJOIN_1 = 'היי, טוב לראות אתכם שוב! המנוי הקודם הסתיים, ואפשר להתחיל מנוי חדש מהיום. זה תשלום על מנוי חדש, וההחזר המלא של 30 יום לא חל עליו, כי הוא ניתן פעם אחת לכל לקוח. איך תרצו להמשיך?';
const REJOIN_1_SKETCH = 'היי, טוב לראות אתכם שוב! המנוי הקודם הסתיים, ואפשר להתחיל מנוי חדש מהיום. זה תשלום על מנוי חדש, וההחזר המלא של 30 יום לא חל עליו, כי הוא ניתן פעם אחת לכל לקוח. כבר קיבלתם סקיצות בשנה האחרונה, ולכן סקיצה חדשה לאתר עולה 99 ₪ + מע"מ, בתשלום חד-פעמי. איך תרצו להמשיך?';
const REJOIN_2 = 'מעולה! הפרטים שלכם שמורים. אם תרצו לשנות או לדייק משהו, אפשר לערוך אותם בשאלון.';
function rejoinWorld(lead, session = {}) {
  const w = codeWorld({ limited: false });
  const notes = [];
  const base = x2Deps();
  x2._setDepsForTest({ ...base, lookupLead: async () => lead, io: { ...base.io, async notify(kind, text) { notes.push(text); } } });
  const claim = { phone: '0528250088', x2: null, session: { ...w.claim.session, confirmed_at: '2026-10-01T10:00:00Z', ...session } };
  return { ...w, notes, claim, say: (m, c = claim) => x2.handleX2Message({ businessId: BIZ, from: FROM, message: m, claim: c }) };
}
const DAYS = (n) => new Date(Date.parse('2026-12-24T10:00:00Z') - n * 24 * 3600 * 1000).toISOString();

for (const status of ['x2_refund', 'x2_closed']) {
  test(`back after ${status}: "היי" → Diva's message word for word with "להתחיל מחדש" · "לדבר עם דיוה" — no welcome, no questionnaire`, async () => {
    const w = rejoinWorld({ status, endedAt: DAYS(20), sketchesAt: false });
    await w.say(txt('היי'));
    assert.equal(w.sent.length, 1);
    assert.equal(w.sent[0].text, REJOIN_1);
    assert.equal(w.notes.length, 0);
  });
}

test('back within 12 months after sketches were sent → the 99 ₪ line, before "איך תרצו להמשיך?"', async () => {
  const w = rejoinWorld({ status: 'x2_refund', endedAt: DAYS(100), sketchesAt: DAYS(130) });
  await w.say(txt('היי'));
  assert.equal(w.sent[0].text, REJOIN_1_SKETCH);
});

test('back after 12 months, or no sketches → no line; Booster did not say, or the site is still kept → no line and Diva told', async () => {
  let w = rejoinWorld({ status: 'x2_refund', endedAt: DAYS(400), sketchesAt: DAYS(430) });
  await w.say(txt('היי'));
  assert.equal(w.sent[0].text, REJOIN_1);
  assert.equal(w.notes.length, 0);
  w = rejoinWorld({ status: 'x2_closed', endedAt: DAYS(10) }); // sketches not said
  await w.say(txt('היי'));
  assert.equal(w.sent[0].text, REJOIN_1);
  assert.equal(w.notes.length, 1);
  w = rejoinWorld({ status: 'x2_closed', endedAt: DAYS(10), sketchesAt: DAYS(40), siteKept: true });
  await w.say(txt('היי'));
  assert.equal(w.sent[0].text, REJOIN_1);
  assert.match(w.notes[0], /7\.6/);
});

test('"להתחיל מחדש" → Diva\'s second line, then the questionnaire link and a code; the old payment never counts', async () => {
  const w = rejoinWorld({ status: 'x2_refund', endedAt: DAYS(20), sketchesAt: false });
  await w.say(tap('x2j:restart', 'להתחיל מחדש'));
  assert.equal(w.sent[0].text, REJOIN_2);
  assert.match(w.sent[1].text, /הנה הקישור לשאלון/);
  assert.equal(w.sent[2].code, '123456');
  // the session: a new start, no confirmed payment, no cancel mark of the old subscription
  const sess = await (async () => { let got; x2._setDbForTest({ async getSession() { return null; }, async saveSession(r) { got = r; } }); await w.say(txt('שאלה'), { ...w.claim, session: null }); return got; })();
  assert.ok(sess);
});

test('after "להתחיל מחדש" the old payment is not a payment: no paid status, the rejoin message not again', async () => {
  const w = rejoinWorld({ status: 'x2_refund', endedAt: DAYS(20), sketchesAt: false });
  await w.say(tap('x2j:restart', 'להתחיל מחדש'));
  const saved = w.claim; // the world's store keeps the row
  const store = new Map();
  x2._setDbForTest({ async getSession() { return null; }, async saveSession(r) { store.set('s', { ...(store.get('s') ?? {}), ...r }); } });
  await w.say(tap('x2j:restart', 'להתחיל מחדש'));
  const row = store.get('s');
  assert.equal(row.confirmed_at, null);
  assert.equal(row.cancelled_at, null);
  assert.ok(row.rejoin_at);
  // the next message with rejoin_at: the regular flow (where the lead stopped), not the rejoin message, not a paid status
  const before = w.sent.length;
  await w.say(txt('היי'), { ...saved, session: { ...saved.session, ...row } });
  const out = w.sent.slice(before);
  assert.ok(out.length >= 1);
  assert.notEqual(out[0].text, REJOIN_1);
  assert.doesNotMatch(out[0].text, /נמצא עכשיו בשלב/);
});

test('"לדבר עם דיוה" under the rejoin message → the handoff to Diva', async () => {
  const w = rejoinWorld({ status: 'x2_closed', endedAt: DAYS(20), sketchesAt: false });
  await w.say(tap('x2j:diva', 'לדבר עם דיוה'));
  assert.equal(w.sent[0].text, texts.X2_TALK_DIVA);
  assert.equal(w.notes.length, 1);
});

test('a cancel still served to the end of its period (x2_cancelled) is not a return', () => {
  assert.equal(x2.REJOIN_STATUSES.has('x2_cancelled'), false);
  assert.equal(x2.payingLead({ status: 'x2_cancelled' }), true); // still a client: never the questionnaire
});

test('the lead\'s "יש לי שאלה" from a paying client → the client\'s "יש לי שאלה" (what is the question), not the site\'s status', async () => {
  const w = gateWorld({ lead: { status: 'x2_sketch_review' } });
  await w.say(tap('x2:question', 'יש לי שאלה'));
  const asked = w.menuCalls.find((a) => a.message?.interactive?.list_reply?.id === 'x2m:question');
  assert.ok(asked);
});
