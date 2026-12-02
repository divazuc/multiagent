// Client-mode shadow week (spec 2026-11-05 §6.3, stage 5): every answer is a
// Telegram draft with three one-time links; nothing goes out without a tap;
// forged / expired / used tokens do nothing; an edit becomes a correction
// (prompt example + eval case); "I'll answer" arms the 12h standdown; the exit
// suggestion fires once at 8 of 10; the daily summary.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';
process.env.PUBLIC_BASE_URL = 'https://bot.example.com';

const shadow = await import('../lib/client-mode/shadow.js');
const h = await import('../lib/client-mode/handler.js');
const { buildSystemPrompt } = await import('../agents/client.js');
const { normalizePlaybook } = await import('../lib/client-mode/playbook.js');
const { default: router } = await import('../routes/client-drafts.js');

const BIZ = 'biz-shadow';
const FROM = '972528250088';
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function fakeStore({ shadowFlag = true, decided = [] } = {}) {
  const s = {
    drafts: [], corrections: [], outs: [], decided: [...decided],
    async isShadow() { return shadowFlag; },
    async supersedePending(b, sid) {
      for (const d of s.drafts) if (d.business_id === b && d.session_id === sid && d.status === 'pending') d.status = 'superseded';
    },
    async insertDraft(row) { const r = { id: s.drafts.length + 1, ...row }; s.drafts.push(r); return { id: r.id }; },
    async findDraftByHash(hash) { return s.drafts.find((d) => d.token_hash === hash) ?? null; },
    async claim(id, from, to) {
      const d = s.drafts.find((x) => x.id === id);
      if (!d || d.status !== from) return false;
      d.status = to; return true;
    },
    async updateDraft(id, patch) {
      const d = s.drafts.find((x) => x.id === id);
      Object.assign(d, patch);
      if (['sent', 'edited', 'mine'].includes(d.status)) s.decided.unshift(d.status);
    },
    async insertCorrection(row) { s.corrections.push(row); },
    async recentCorrections(_b, limit) { return [...s.corrections].reverse().slice(0, limit); },
    async recentDecided(_b, limit) { return s.decided.slice(0, limit); },
    async saveOut(row) { s.outs.push(row); },
  };
  return s;
}

function setup(opts = {}) {
  const store = fakeStore(opts);
  const telegrams = [];
  const sent = [];
  const standdowns = [];
  shadow._setDbForTest(store);
  shadow._setDepsForTest({
    sendTelegram: async (t) => { telegrams.push(t); return true; },
    send: async (m) => { if (opts.sendFails) throw new Error('wa down'); sent.push(m); return { messages: [{ id: 'wamid.S' }] }; },
    armStanddown: async (sid, b) => { standdowns.push([sid, b]); },
  });
  return { store, telegrams, sent, standdowns };
}

const tokenOf = (telegram) => telegram.match(/client-draft\/([A-Za-z0-9_-]+)\/send/)[1];

async function newDraft(extra = {}) {
  return shadow.createDraft({ businessId: BIZ, sessionId: FROM, message: 'אפשר להחליף את הבאנר?', draft: 'בטח, יש לך תמונה?', who: 'מיכל', ...extra });
}

function listen() {
  const app = express();
  app.use(router);
  return new Promise((resolve) => { const server = app.listen(0, () => resolve(server)); });
}
async function call(server, method, path, form = null) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, ...(form ? { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() } : {}),
  });
  return { status: res.status, body: await res.text() };
}

test('createDraft: hash only, three links, nothing sent to the client', async () => {
  const { store, telegrams, sent } = setup();
  const token = await newDraft();
  assert.equal(store.drafts.length, 1);
  assert.equal(store.drafts[0].token_hash, sha256(token));
  assert.ok(!JSON.stringify(store.drafts).includes(token));
  assert.equal(telegrams.length, 1);
  for (const a of ['send', 'edit', 'mine']) assert.ok(telegrams[0].includes(`https://bot.example.com/client-draft/${token}/${a}`), a);
  assert.ok(telegrams[0].includes('אפשר להחליף את הבאנר?') && telegrams[0].includes('בטח, יש לך תמונה?'));
  assert.equal(sent.length, 0);
});

test('a newer turn supersedes the older pending draft of the same chat', async () => {
  const { store } = setup();
  const first = await newDraft();
  await newDraft({ message: 'והלוגו', draft: 'קיבלתי' });
  assert.deepEqual(store.drafts.map((d) => d.status), ['superseded', 'pending']);
  assert.equal((await shadow.findDraft(first)).state, 'done');
});

test('findDraft rejects forged, garbage and expired tokens', async () => {
  setup();
  const token = await newDraft();
  assert.equal((await shadow.findDraft(token)).state, 'ok');
  assert.equal((await shadow.findDraft(crypto.randomBytes(32).toString('base64url'))).state, 'missing');
  assert.equal((await shadow.findDraft('../../etc')).state, 'missing');
  assert.equal((await shadow.findDraft(token, Date.now() + shadow.DRAFT_TTL_MS + 1)).state, 'expired');
});

test('a draft that could not be stored: Diva gets the text without links, nothing is sent', async () => {
  const { store, telegrams, sent } = setup();
  store.insertDraft = async () => { throw new Error('no table'); };
  assert.equal(await newDraft(), null);
  assert.equal(telegrams.length, 1);
  assert.ok(!telegrams[0].includes('/client-draft/'));
  assert.equal(sent.length, 0);
});

test('isShadow: on by default, on when the read fails, off only when false', async () => {
  const { store } = setup({ shadowFlag: null });
  assert.equal(await shadow.isShadow(BIZ), true);
  store.isShadow = async () => { throw new Error('column missing'); };
  assert.equal(await shadow.isShadow(BIZ), true);
  store.isShadow = async () => false;
  assert.equal(await shadow.isShadow(BIZ), false);
});

test('GET pages have no side effects; send link sends the draft once', async () => {
  const { store, sent } = setup();
  const token = await newDraft();
  const server = await listen();
  try {
    for (const a of ['send', 'edit', 'mine']) {
      const r = await call(server, 'GET', `/client-draft/${token}/${a}`);
      assert.equal(r.status, 200, a);
    }
    assert.ok((await call(server, 'GET', `/client-draft/${token}/edit`)).body.includes('<textarea'));
    assert.equal(sent.length, 0);
    assert.equal(store.drafts[0].status, 'pending');

    const r = await call(server, 'POST', `/client-draft/${token}/send`);
    assert.equal(r.status, 200);
    assert.deepEqual(sent, [{ to: FROM, text: 'בטח, יש לך תמונה?', businessId: BIZ }]);
    assert.equal(store.drafts[0].status, 'sent');
    assert.equal(store.corrections.length, 0);
    assert.equal(store.outs[0].sent_text, 'בטח, יש לך תמונה?');

    const again = await call(server, 'POST', `/client-draft/${token}/send`);
    assert.ok(again.body.includes('כבר טופל'));
    assert.equal(sent.length, 1);
  } finally { server.close(); }
});

test('forged and expired tokens are rejected by every route, nothing happens', async () => {
  const { store, sent, standdowns } = setup();
  const token = await newDraft();
  store.drafts[0].created_at = new Date(Date.now() - shadow.DRAFT_TTL_MS - 1000).toISOString();
  const forged = crypto.randomBytes(32).toString('base64url');
  const server = await listen();
  try {
    for (const t of [token, forged]) {
      assert.equal((await call(server, 'GET', `/client-draft/${t}/send`)).status, 404);
      assert.equal((await call(server, 'POST', `/client-draft/${t}/send`, { text: 'x' })).status, 404);
      assert.equal((await call(server, 'POST', `/client-draft/${t}/mine`)).status, 404);
    }
    assert.equal(sent.length, 0);
    assert.equal(standdowns.length, 0);
    assert.equal(store.drafts[0].status, 'pending');
  } finally { server.close(); }
});

test('edit and send: her text goes out and (context, draft, final) is kept', async () => {
  const { store, sent } = setup();
  const token = await newDraft();
  const server = await listen();
  try {
    assert.equal((await call(server, 'POST', `/client-draft/${token}/send`, { text: '   ' })).status, 400);
    assert.equal(sent.length, 0);
    const r = await call(server, 'POST', `/client-draft/${token}/send`, { text: 'בשמחה מיכל! תשלחי לי את התמונה 🙏' });
    assert.ok(r.body.includes('התיקון נשמר'));
  } finally { server.close(); }
  assert.equal(sent[0].text, 'בשמחה מיכל! תשלחי לי את התמונה 🙏');
  assert.equal(store.drafts[0].status, 'edited');
  assert.equal(store.corrections.length, 1);
  const c = store.corrections[0];
  assert.equal(c.draft, 'בטח, יש לך תמונה?');
  assert.equal(c.final, 'בשמחה מיכל! תשלחי לי את התמונה 🙏');
  assert.equal(c.context.message, 'אפשר להחליף את הבאנר?');
  assert.equal(store.outs[0].draft, 'בטח, יש לך תמונה?');
});

test('an edit that only changes spacing counts as sent unedited', async () => {
  const { store } = setup();
  const token = await newDraft();
  const { row } = await shadow.findDraft(token);
  assert.equal(await shadow.sendDraft(row, '  בטח,  יש לך תמונה?\n'), 'sent');
  assert.equal(store.corrections.length, 0);
});

test('a failed WhatsApp send leaves the draft pending so the link works again', async () => {
  const { store } = setup({ sendFails: true });
  const token = await newDraft();
  const { row } = await shadow.findDraft(token);
  await assert.rejects(shadow.sendDraft(row));
  assert.equal(store.drafts[0].status, 'pending');
});

test("I'll answer: the 12h standdown is armed and the draft never goes out", async () => {
  const { store, sent, standdowns } = setup();
  const token = await newDraft();
  const server = await listen();
  try {
    const r = await call(server, 'POST', `/client-draft/${token}/mine`);
    assert.equal(r.status, 200);
    assert.ok((await call(server, 'POST', `/client-draft/${token}/send`)).body.includes('כבר טופל'));
  } finally { server.close(); }
  assert.deepEqual(standdowns, [[FROM, BIZ]]);
  assert.equal(store.drafts[0].status, 'mine');
  assert.equal(sent.length, 0);
});

test('coexistence.armStanddown writes the same 12h standdown as an owner echo', async () => {
  const co = await import('../lib/coexistence.js');
  const writes = [];
  co._setDbForTest({ async setStanddown(...a) { writes.push(a); } });
  const now = new Date('2026-11-06T10:00:00Z');
  const until = await co.armStanddown(FROM, BIZ, undefined, now);
  co._setDbForTest(null);
  assert.equal(until, '2026-11-06T22:00:00.000Z');
  assert.deepEqual(writes, [[FROM, BIZ, until]]);
});

test('exit suggestion: once, when the last 10 reach 8 unedited', async () => {
  const seven = ['sent', 'sent', 'sent', 'sent', 'sent', 'sent', 'sent', 'edited', 'edited', 'mine'];
  const { telegrams, store } = setup({ decided: seven });
  assert.equal(await shadow.maybeSuggestExit(BIZ), false);
  store.decided.unshift('sent'); // 8 of the last 10
  assert.equal(await shadow.maybeSuggestExit(BIZ), true);
  assert.ok(telegrams.at(-1).includes('8 מתוך 10'));
  store.decided.unshift('sent'); // still ≥ 8: no second message
  assert.equal(await shadow.maybeSuggestExit(BIZ), false);
  assert.equal(telegrams.length, 1);
});

test('exit suggestion: not before 10 decided drafts', async () => {
  setup({ decided: ['sent', 'sent', 'sent', 'sent', 'sent', 'sent', 'sent', 'sent'] });
  assert.equal(await shadow.maybeSuggestExit(BIZ), false);
});

test('corrections become prompt examples and eval cases', () => {
  const rows = [
    { id: 2, created_at: '2026-11-07T08:00:00Z', context: { message: 'מה עם הבאנר?', who: 'מיכל' }, draft: 'בעבודה.', final: 'היי מיכל 🙂 הבאנר בעבודה, אעדכן!' },
    { id: 1, created_at: '2026-11-06T08:00:00Z', context: { message: 'תודה' }, draft: 'בבקשה.', final: 'איזה כיף 🙏' },
  ];
  const pb = shadow.withCorrections(normalizePlaybook(null), rows);
  assert.deepEqual(pb.corrections.map((c) => c.final), ['איזה כיף 🙏', 'היי מיכל 🙂 הבאנר בעבודה, אעדכן!']);
  const prompt = buildSystemPrompt(pb);
  assert.ok(prompt.includes('## תיקונים של דיוה') && prompt.includes('דיוה שלחה: איזה כיף 🙏'));
  assert.ok(!buildSystemPrompt(normalizePlaybook(null)).includes('תיקונים של דיוה'));
  assert.equal(shadow.withCorrections(normalizePlaybook(null), []).corrections, undefined);

  const c = shadow.correctionCase(rows[0]);
  assert.equal(c.id, 'correction-2');
  assert.equal(c.turns[0].text, 'מה עם הבאנר?');
  assert.equal(c.portal.client.phone, '972528250088');
  assert.deepEqual(c.correction, { draft: 'בעבודה.', final: 'היי מיכל 🙂 הבאנר בעבודה, אעדכן!' });
});

test('handler in shadow: a draft to Telegram, no WhatsApp send, no out row', async () => {
  const drafts = [];
  const sent = [];
  const saved = [];
  h._setDbForTest({
    async recentRows() { return [{ direction: 'in', text: 'מה עם הבאנר?', handled: 'client_mode', created_at: new Date().toISOString() }]; },
    async requestOfSent() { return null; },
    async saveOut(r) { saved.push(r); },
  });
  h._setDepsForTest({
    standdown: async () => false,
    shadow: { isShadow: async () => true, createDraft: async (d) => { drafts.push(d); return 'tok'; } },
    send: async (m) => { sent.push(m); },
    sendTelegram: async () => true, tools: {}, playbook: { voice: {} },
    agent: async () => ({ reply: 'בעבודה, אעדכן 🙏', request_id: 'REQ-1' }),
  });
  const contact = { clients: [{ client_ref: 'c-1', client_name: 'מיכל בע"מ', contact_name: 'מיכל' }] };
  const reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact });
  h._setDepsForTest(null);
  h._setDbForTest(null);
  assert.equal(reply, 'בעבודה, אעדכן 🙏');
  assert.equal(sent.length, 0);
  assert.equal(saved.length, 0);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].draft, 'בעבודה, אעדכן 🙏');
  assert.equal(drafts[0].message, 'מה עם הבאנר?');
  assert.equal(drafts[0].requestId, 'REQ-1');
  assert.equal(drafts[0].who, 'מיכל');
});

test('daily summary: counts per business, silent when nothing happened, fires once a day at 19:00', async () => {
  const { telegrams, store } = setup({ decided: ['sent', 'edited', 'sent'] });
  store.summaryBusinesses = async () => [{ business_id: BIZ, client_shadow: true }, { business_id: 'quiet', client_shadow: true }];
  store.activitySince = async (b) => (b === BIZ
    ? { inbound: 5, drafts: ['sent', 'edited', 'mine', 'pending'], requests: 2 }
    : { inbound: 0, drafts: [], requests: 0 });
  shadow._resetSummaryForTest();
  assert.equal(await shadow.summaryTick(new Date('2026-11-06T10:00:00Z')), false); // 12:00 Jerusalem
  const at19 = new Date('2026-11-06T17:30:00Z'); // 19:30 Jerusalem (IST, UTC+2)
  assert.equal(await shadow.summaryTick(at19), true);
  assert.equal(await shadow.summaryTick(new Date('2026-11-06T17:45:00Z')), false);
  assert.equal(telegrams.length, 1);
  const t = telegrams[0];
  assert.ok(t.includes('הודעות מלקוחות: 5'));
  assert.ok(t.includes('נשלחו כמו שהן: 1') && t.includes('אחרי עריכה: 1') && t.includes('ענית בעצמך: 1') && t.includes('לא טופלו: 1'));
  assert.ok(t.includes('בקשות שהבוט טיפל בהן: 2'));
  assert.ok(t.includes('2 מתוך 3'));
});
