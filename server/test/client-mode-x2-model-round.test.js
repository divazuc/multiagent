// The real model round on the real environment (task ef6cb346, 25.12.2026): a client the PORTAL KNOWS (the client agent
// answers him) met three answers that were not Lizi's book:
//   1. "אפשר לשלוח לכם את הלוגו?" / "שכחתי לשלוח תמונות" while the sketches are in the works → the agent asked "לאן באתר?"
//      and kept the photo for a request. Now: Diva's 15:01 wording, and what comes next is kept in Booster's materials.
//   2. "אני רוצה להמשיך עם האתר" at the sketches → "אין לכם בקשות פתוחות". Now: the site's status.
//   3. A client who cancelled (x2_cancelled, the portal has no site state) asked to come back / the price → the agent asked
//      him "כשביטלתם, קיבלתם החזר מלא?" and nothing reached Diva. Now: it goes to Diva with its words.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const h = await import('../lib/client-mode/handler.js');
const texts = await import('../lib/client-mode/x2-texts.js');

const BIZ = 'biz-x2';
const FROM = '972528250088'; // Diva's own number — the only phone tests may use
const at = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const STATUS_OF = { 3: 'x2_sketch_review', 4: 'x2_sketches_sent', 6: 'x2_live' };
const contact = { name: 'דיוה', clients: [{ client_ref: 'c-1', client_name: 'עסק בדיקה PWTEST', contact_name: 'דיוה' }] };

function world({ rows, stage = 3, status = STATUS_OF[stage], lastQ = null, questionResult = { ok: true } }) {
  process.env.LIZI_X2 = 'on';
  process.env.LIZI_X2_BUSINESS_ID = BIZ;
  const sent = [];
  const saved = [];
  const toBooster = [];
  const questions = [];
  const agent = [];
  const tg = [];
  h._setDbForTest({ async recentRows() { return rows; }, async requestOfSent() { return null; }, async saveOut(r) { saved.push(r); }, async saveMedia() {}, async hasAnswered() { return true; } });
  h._setDepsForTest({
    standdown: async () => false,
    shadow: { isShadow: async () => false, recentCorrections: async () => [], withCorrections: (p) => p },
    send: async (m) => { sent.push(m); return { messages: [{ id: 'w2' }] }; },
    sendButtons: async (m) => { sent.push(m); return { messages: [{ id: 'w2' }] }; },
    sendTelegram: async (t) => { tg.push(t); return true; },
    media: { token: async () => 'tok', download: async () => ({ bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), size: 7, mime: 'image/jpeg' }) },
    menus: { menusOn: () => true, expressState: async () => ({ status, stage: stage ?? undefined, source: 'portal' }) },
    lastQuestion: { openQuestionOf: () => null, answeredByText: () => false, lastQuestionOf: () => lastQ },
    materials: async (a) => { toBooster.push(a); return { ok: true }; },
    question: async (a) => { questions.push(a); return questionResult; },
    playbook: {}, tools: {},
    agent: async (a) => { agent.push(a); return { reply: 'תשובת הסוכן' }; },
  });
  return { sent, saved, toBooster, questions, agent, tg };
}
const inText = (text, msAgo = 1_000) => ({ direction: 'in', handled: 'client_mode', message_type: 'text', text, wa_message_id: `wamid.${msAgo}`, created_at: at(msAgo) });
const inImage = (msAgo = 1_000) => ({ id: 7, direction: 'in', handled: 'client_mode', message_type: 'image', text: null, wa_message_id: 'wamid.IMG', media: [{ type: 'image', id: 'm-1', mime: 'image/jpeg' }], created_at: at(msAgo) });

for (const text of ['אפשר לשלוח לכם עכשיו את הלוגו והתמונות?', 'שכחתי לשלוח תמונות של העסק, זה עוד יכנס לסקיצות?', 'אני שולחת לך את הטקסטים לאתר']) {
  test(`materials offered while the sketches are in the works, portal knows the client: Diva's wording, not the agent ("${text}")`, async () => {
    const w = world({ rows: [inText(text)] });
    const reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact });
    assert.equal(reply, texts.X2_MATERIALS_SKETCHING);
    assert.equal(w.agent.length, 0);
    assert.equal(w.saved.at(-1).message_type, texts.MATERIALS_TYPE); // the next photo is the materials
  });
}

test('the photo after it is kept in Booster\'s materials, Diva\'s 23:50 line — the portal knows the client', async () => {
  const prompt = { direction: 'out', message_type: texts.MATERIALS_TYPE, sent_text: texts.X2_MATERIALS_SKETCHING, text: texts.X2_MATERIALS_SKETCHING, created_at: at(5_000) };
  const w = world({ rows: [inText('אפשר לשלוח את הלוגו?', 8_000), prompt, inImage()] });
  const reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact });
  assert.equal(reply, texts.X2_MATERIALS_KEPT);
  assert.equal(w.toBooster.length, 1);
  assert.equal(w.agent.length, 0);
});

test('materials words outside the sketches, or with a price / Diva: the agent, as before', async () => {
  for (const [text, stage] of [['אפשר לשלוח לכם את הלוגו?', 6], ['כמה עולה לשלוח לכם עוד תמונות?', 3], ['אפשר לשלוח לדיוה את הלוגו?', 3]]) {
    const w = world({ rows: [inText(text)], stage });
    assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'תשובת הסוכן', text);
    assert.equal(w.agent.length, 1);
  }
});

for (const [text, stage] of [['אני רוצה להמשיך עם האתר', 4], ['להמשיך', 3], ['נמשיך בתהליך', 6]]) {
  test(`"${text}" from a client the portal knows (stage ${stage}): the site's status, never the agent`, async () => {
    const w = world({ rows: [inText(text)], stage });
    const reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact });
    assert.match(reply, /נמצא עכשיו בשלב \d מתוך 6/);
    assert.match(reply, new RegExp(`בשלב ${stage} מתוך`));
    assert.equal(w.agent.length, 0);
  });
}

test('"להמשיך עם האתר" typed under the cancel question keeps the site — the agent\'s line, not the status', async () => {
  const w = world({ rows: [inText('להמשיך עם האתר')], stage: 6, lastQ: { ids: new Set(['x2x:yes', 'x2x:no']) } });
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'תשובת הסוכן');
  assert.equal(w.agent.length, 1);
});

test('a longer message with "להמשיך" in it is the agent\'s, as before', async () => {
  const w = world({ rows: [inText('אני רוצה להמשיך עם האתר אבל להחליף את הצבע של הכותרת')], stage: 6 });
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'תשובת הסוכן');
  assert.equal(w.agent.length, 1);
});

for (const text of ['היי, ביטלתי לפני כמה זמן ורוצה לחזור', 'כמה יעלה לי לחזור למנוי?', 'אפשר לבטל את הביטול?']) {
  test(`cancelled (x2_cancelled), portal knows the client, no site state: "${text}" reaches Diva with its words`, async () => {
    const w = world({ rows: [inText(text)], stage: null, status: 'x2_cancelled' });
    const reply = await h.answerTurn({ businessId: BIZ, from: FROM, contact });
    assert.equal(w.agent.length, 0);
    assert.equal(w.questions.length, 1);
    assert.equal(w.questions[0].text, text);
    assert.doesNotMatch(reply, /החזר מלא|קיבלתם החזר/);
    assert.ok(reply);
  });
}

test('cancelled, Booster could not keep the question: a line to Diva that says the client cancelled', async () => {
  const w = world({ rows: [inText('רוצה לחזור')], stage: null, status: 'x2_cancelled', questionResult: { ok: false, error: 'http_404' } });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact });
  assert.equal(w.agent.length, 0);
  assert.equal(w.tg.length, 1);
  assert.match(w.tg[0], /ביטל\/ה את המנוי/);
  assert.match(w.tg[0], /רוצה לחזור/);
});

test('cancelled, a request for the site (not about the subscription): the agent, as before', async () => {
  const w = world({ rows: [inText('אפשר להחליף את התמונה בדף הבית?')], stage: null, status: 'x2_cancelled' });
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), 'תשובת הסוכן');
  assert.equal(w.agent.length, 1);
});

// Real environment 27.12 (task a1b71767): "שליחת חומרים", a photo, a file, then a text — the text got "העברתי לדיוה" and
// was kept as a question, not a material, so it never reached the fix task. "קיבלתי ושמרתי" now keeps the prompt open.
const keptOut = (msAgo) => ({ direction: 'out', message_type: texts.MATERIALS_TYPE, sent_text: texts.X2_MATERIALS_KEPT, text: texts.X2_MATERIALS_KEPT, created_at: at(msAgo) });
test('the photo\'s "קיבלתי ושמרתי" keeps the materials prompt open', async () => {
  const prompt = { direction: 'out', message_type: texts.MATERIALS_TYPE, sent_text: texts.X2_MATERIALS_SKETCHING, text: texts.X2_MATERIALS_SKETCHING, created_at: at(5_000) };
  const w = world({ rows: [prompt, inImage()] });
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), texts.X2_MATERIALS_KEPT);
  assert.equal(w.saved.at(-1).message_type, texts.MATERIALS_TYPE);
});
test('a text after "קיבלתי ושמרתי" is kept in Booster\'s materials too, once', async () => {
  const w = world({ rows: [inImage(9_000), keptOut(6_000), inText('שעות הפתיחה: א\'-ה\' 9:00-18:00')] });
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), texts.X2_MATERIALS_KEPT);
  assert.equal(w.toBooster.length, 1);
  assert.equal(w.toBooster[0].kind, 'text');
  assert.equal(w.questions.length, 0);
  assert.equal(w.agent.length, 0);
});
for (const text of ['מתי הסקיצות יהיו מוכנות?', 'אפשר לדבר עם דיוה', 'זה ייכנס לסקיצה?', 'אני רוצה לבטל את המנוי', 'אני רוצה החזר']) {
  test(`after "קיבלתי ושמרתי", "${text}" is not kept as a material`, async () => {
    const w = world({ rows: [inImage(9_000), keptOut(6_000), inText(text)] });
    assert.notEqual(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), texts.X2_MATERIALS_KEPT);
    assert.equal(w.toBooster.length, 0);
  });
}
