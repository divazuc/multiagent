// Express 2.0: the client's answer on the two sketches (spec 2026-12-16 §6 "ליזי"): the buttons
// under "הסקיצות מוכנות", the changes question, the notes and "הכל מושלם" — each to Booster once.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const S = await import('../lib/client-mode/x2-sketch.js');
const h = await import('../lib/client-mode/handler.js');
const { X2_FREE_TEXT, X2_BUTTONS } = await import('../lib/client-mode/x2-texts.js');

const BIZ = 'biz-1';
const FROM = '972528250088';
const contact = { clients: [{ client_ref: 'c-1', client_name: 'סטודיו ליה', contact_name: 'נועה' }] };

function setup(answers = {}) {
  const calls = [];
  const sent = [];
  const saved = [];
  const notes = [];
  S._setDepsForTest({
    sketch: async (a) => { calls.push(a); return answers[a.action] ?? { ok: true }; },
    io: {
      sendText: async (m) => { sent.push(m); return { messages: [{ id: 'wamid.T' }] }; },
      sendButtons: async (m) => { sent.push(m); return { messages: [{ id: 'wamid.B' }] }; },
      notify: async (t) => { notes.push(t); },
      saveOut: async (r) => { saved.push(r); },
      lastList: async () => saved.at(-1)?.message_type === S.SKETCH_LIST_TYPE ? saved.at(-1).text : null,
      sentRounds: async () => saved.filter((r) => r.message_type === S.SKETCH_SENT_TYPE).length,
    },
  });
  return { calls, sent, saved, notes };
}
// The notes as the client gives them: the message (→ the list), then "כן, לשלוח" under it.
async function notesAndSend(note, messageId) {
  assert.equal(await S.recordSketchNotes({ businessId: BIZ, from: FROM, contact, note, messageId: `${messageId}.in` }), 'listed');
  return S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:send', messageId });
}
const tapOf = (id) => ({ type: 'interactive', interactive: { button_reply: { id } } });

test('sketchTap: the sketch buttons, from a reply button or a template quick reply; nothing else', () => {
  assert.equal(S.sketchTap(tapOf('x2s:2')), 'x2s:2');
  assert.equal(S.sketchTap(tapOf('x2s:3')), 'x2s:3');
  assert.equal(S.sketchTap({ type: 'button', button: { payload: 'x2s:notes' } }), 'x2s:notes');
  assert.equal(S.sketchTap(tapOf('x2s:ok')), 'x2s:ok');
  assert.equal(S.sketchTap(tapOf('x2s:extra')), 'x2s:extra');
  assert.equal(S.sketchTap(tapOf('x2c:publish')), null);
  assert.equal(S.sketchTap({ type: 'text', text: { body: 'x2s:1' } }), null);
});

test('"הסקיצות מוכנות": Diva\'s wording of 22.12 word for word, both links; titles fit WhatsApp', () => {
  const t = X2_FREE_TEXT.x2_sketches_ready({ name: 'נועה', business: 'סטודיו ליה', url: 'https://s-a7k2q9.divdev.co/' });
  assert.equal(t, [
    'שתי הסקיצות של סטודיו ליה מוכנות!',
    '',
    'סקיצה 1: https://s-a7k2q9.divdev.co/variation-1',
    'סקיצה 2: https://s-a7k2q9.divdev.co/variation-2',
    '',
    'בחרו את הסקיצה שהסגנון שלה הכי קרוב אליכם. היא לא סופית: אחרי הבחירה נדייק אותה יחד, עם עד 3 סבבי תיקונים.',
    '',
    'במידה ואף אחת מהן לא מדברת אליכם, אפשר להזמין סקיצה נוספת ב-99 ₪ + מע"מ, בתשלום חד-פעמי.',
  ].join('\n'));
  for (const b of Object.values(X2_BUTTONS)) assert.ok([...b.title].length <= 20, b.title);
});

test('"בוחרים בסקיצה 2" → Booster choice 2, then the changes question with its two buttons', async () => {
  const s = setup();
  assert.equal(await S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:2', messageId: 'wamid.IN1' }), 'chosen');
  assert.deepEqual(s.calls, [{ phone: '0528250088', action: 'choice', n: 2, messageId: 'wamid.IN1' }]);
  assert.equal(s.sent[0].text, 'מעולה, סקיצה 2 נבחרה. תרצו שינויים או תיקונים? כתבו או הקליטו מה הייתם משנים.');
  assert.deepEqual(s.sent[0].buttons.map((b) => b.title), ['הכל מושלם אוהבים ככה', 'יש לי תיקונים']);
  assert.equal(s.saved[0].message_type, S.SKETCH_NOTES_TYPE);
  assert.equal(s.notes.length, 0);
});

test('"רוצים תיקונים" / "יש לי תיקונים" → straight to the changes question, nothing to Booster yet', async () => {
  for (const tap of ['x2s:notes', 'x2s:fix']) {
    const s = setup();
    assert.equal(await S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap, messageId: 'wamid.IN2' }), 'asked');
    assert.equal(s.calls.length, 0);
    assert.equal(s.sent[0].text, S.SKETCH_NOTES_ASK);
    assert.equal(s.sent[0].text, 'מה לשנות? כתבו לי כאן הכל בהודעה אחת.'); // [חדש 15]
    assert.equal(s.saved[0].message_type, S.SKETCH_NOTES_TYPE);
  }
});

test('"הכל מושלם" (tap or words) → Booster approve; a note in words → notes', async () => {
  let s = setup();
  assert.equal(await S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:ok', messageId: 'wamid.IN3' }), 'approved');
  assert.deepEqual(s.calls, [{ phone: '0528250088', action: 'approve', messageId: 'wamid.IN3' }]);
  // Stage 12: the approval, then the address with its three buttons ([domain] script; x2-taps.js answers them).
  assert.equal(s.sent[0].text, S.SKETCH_APPROVED_ADDRESS);
  assert.deepEqual(s.sent[0].buttons.map((b) => b.title), ['יש לנו כתובת', 'כתובת חדשה', 'כתובת חינם']);

  s = setup();
  assert.equal(await S.recordSketchNotes({ businessId: BIZ, from: FROM, contact, note: 'הכל מושלם, תודה!', messageId: 'wamid.IN4' }), 'approved');
  assert.equal(s.calls[0].action, 'approve');

  s = setup();
  assert.equal(await notesAndSend('הלוגו קטן מדי, ואפשר כחול יותר?', 'wamid.IN5'), 'notes');
  assert.deepEqual(s.calls, [{ phone: '0528250088', action: 'notes', text: 'הלוגו קטן מדי, ואפשר כחול יותר?', messageId: 'wamid.IN5' }]);
  assert.equal(s.sent[1].text, S.SKETCH_NOTES_DONE);
  assert.equal(s.saved[1].message_type, S.SKETCH_SENT_TYPE); // the next message is not notes again
});

test('flowchart stage 10: the notes come back as a list with the round number; only "כן, לשלוח" sends them', async () => {
  const s = setup();
  assert.equal(await S.recordSketchNotes({ businessId: BIZ, from: FROM, contact, note: 'כותרת קטנה יותר\n- טלפון נכון בתחתית', messageId: 'a' }), 'listed');
  assert.equal(s.calls.length, 0);
  assert.equal(s.sent[0].text, 'סבב תיקונים 1 מתוך 3. הנה מה שהבנתי:\n1. כותרת קטנה יותר\n2. טלפון נכון בתחתית\nלשלוח את התיקונים?');
  assert.deepEqual(s.sent[0].buttons.map((b) => [b.id, b.title]), [['x2s:send', 'כן, לשלוח'], ['x2s:relist', 'לתקן את הרשימה']]);
  // "לתקן את הרשימה" → the changes question again; the next message makes a new list
  assert.equal(await S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:relist', messageId: 'b' }), 'asked');
  assert.equal(s.saved.at(-1).message_type, S.SKETCH_NOTES_TYPE);
  assert.equal(await notesAndSend('רק הכותרת', 'c'), 'notes');
  assert.deepEqual(s.calls, [{ phone: '0528250088', action: 'notes', text: 'רק הכותרת', messageId: 'c' }]);
  // the second round says 2
  await S.recordSketchNotes({ businessId: BIZ, from: FROM, contact, note: 'עוד שינוי', messageId: 'd' });
  assert.match(s.sent.at(-1).text, /^סבב תיקונים 2 מתוך 3\./);
  // "כן, לשלוח" with no list as the last message → the question, nothing to Booster
  await S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:relist', messageId: 'e' });
  assert.equal(await S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:send', messageId: 'f' }), 'asked');
  assert.equal(s.calls.length, 1);
});

test('notes before any choice (also after the old "רוצים תיקונים") → the notes to Diva, the choice again with three buttons', async () => {
  let s = setup();
  assert.equal(await S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:notes', messageId: 'wamid.OLD' }), 'asked');
  assert.equal(s.calls.length, 0);
  s = setup({ notes: { ok: false, error: 'no_sketch_chosen' } });
  assert.equal(await notesAndSend('צבעים בהירים יותר', 'wamid.IN6'), 'pick');
  assert.match(s.notes[0], /צבעים בהירים יותר/);
  assert.equal(s.sent[1].text, S.SKETCH_PICK);
  assert.deepEqual(s.sent[1].buttons.map((b) => [b.id, b.title]), [['x2s:1', 'סקיצה 1'], ['x2s:2', 'סקיצה 2'], ['x2s:extra', 'סקיצה נוספת ב-99 ₪']]);
  assert.notEqual(s.saved[1].message_type, S.SKETCH_NOTES_TYPE); // the next message is not notes again
});

const LIST = [
  { key: 'blog', name: 'בלוג', price_ils: 290, status: 'approved' },
  { key: 'extra_sketch', name: 'סקיצה נוספת', price_ils: 99, status: 'approved' },
];
function withPortal({ list = { ok: true, addons: LIST }, order = { ok: true, order_id: 'ADD-1' }, before = false, throws = false } = {}) {
  const s = setup();
  const portal = [];
  const d = { ...S._depsForTest() };
  d.io = { ...d.io, orderedExtra: async () => { if (before === 'down') throw new Error('down'); return before; } };
  d.portal = {
    async get_addons() { portal.push(['get_addons']); if (throws) throw new Error('timeout'); return list; },
    async order_addon(a) { portal.push(['order_addon', a]); return order; },
  };
  S._setDepsForTest(d);
  return { ...s, portal };
}

test('"סקיצה נוספת ב-99 ₪" → an order in the portal at the price of its list, then "הקישור בדרך"; nothing to Booster', async () => {
  const s = withPortal({ list: { ok: true, addons: [{ ...LIST[1], price_ils: 120 }] } });
  assert.equal(await S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:extra', messageId: 'wamid.IN8' }), 'extra');
  assert.deepEqual(s.portal, [['get_addons'], ['order_addon', { addon_key: 'extra_sketch', price_ils: 120 }]]);
  assert.equal(s.calls.length, 0);
  assert.equal(s.notes.length, 0);
  assert.equal(s.sent[0].text, S.SKETCH_EXTRA_ORDERED);
  assert.match(s.sent[0].text, /הקישור לתשלום יגיע לכאן/);
  assert.equal(s.sent[0].buttons, undefined);
  assert.equal(s.saved[0].message_type, S.SKETCH_EXTRA_TYPE);
});

// Task 31c2d903: every express client after the payment is a client card in Booster without a portal contact; the
// portal finds the lead by the phone (x_state) — the order goes as for a contact, never "no_client" to Diva.
test('"סקיצה נוספת" from a paying client the portal knows by phone only → the same order, "הקישור בדרך"', async () => {
  const s = withPortal();
  const phoneOnly = { name: 'דיוה', clients: [], booster: { status: 'x2_sketches_sent' } };
  assert.equal(await S.handleSketchTap({ businessId: BIZ, from: FROM, contact: phoneOnly, tap: 'x2s:extra', messageId: 'wamid.IN10' }), 'extra');
  assert.deepEqual(s.portal, [['get_addons'], ['order_addon', { addon_key: 'extra_sketch', price_ils: 99 }]]);
  assert.equal(s.notes.length, 0);
  assert.equal(s.sent[0].text, S.SKETCH_EXTRA_ORDERED);
});

test('a second tap on "סקיצה נוספת" → "כבר הזמנתם", no second order', async () => {
  const s = withPortal({ before: true });
  assert.equal(await S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:extra', messageId: 'wamid.IN9' }), 'extra_again');
  assert.equal(s.portal.length, 0);
  assert.equal(s.sent[0].text, S.SKETCH_EXTRA_AGAIN);
  assert.notEqual(s.saved[0].message_type, S.SKETCH_EXTRA_TYPE);
});

test('the list or the portal fails → no order guessed: a line to Diva, the client the approved "העברתי לדיוה"', async () => {
  for (const [opts, why, orders] of [
    [{ list: { ok: false, error: 'http_502' } }, /http_502/, 0],
    [{ list: { ok: true, addons: [LIST[0]] } }, /not_in_list/, 0],
    [{ list: { ok: true, addons: [{ ...LIST[1], status: 'draft' }] } }, /not_in_list/, 0],
    [{ order: { ok: false, error: 'http_404' } }, /http_404/, 1],
    [{ throws: true }, /timeout/, 0],
    [{ before: 'down' }, /history_unavailable/, 0],
    [{ who: { clients: [...contact.clients, { client_ref: 'c-2', client_name: 'עוד עסק' }] } }, /multiple_clients/, 0],
    [{ who: { clients: [] } }, /no_client/, 0], // neither a portal contact nor a paying client of Booster
    [{ who: { clients: [], booster: { status: 'x2_sketches_sent' } }, order: { ok: false, error: 'not_found', status: 404 } }, /not_found/, 1], // the portal does not know the phone
  ]) {
    const s = withPortal(opts);
    const c = opts.who ?? contact;
    assert.equal(await S.handleSketchTap({ businessId: BIZ, from: FROM, contact: c, tap: 'x2s:extra', messageId: 'wamid.X' }), 'extra_failed');
    assert.equal(s.portal.filter((c) => c[0] === 'order_addon').length, orders);
    assert.match(s.notes[0], /סקיצה נוספת/);
    assert.match(s.notes[0], why);
    assert.equal(s.sent[0].text, 'תודה! העברתי לדיוה, והיא תעדכן אתכם בקרוב.');
    assert.notEqual(s.saved[0].message_type, S.SKETCH_EXTRA_TYPE); // a later tap may order again
  }
});

test('Booster refused or down → a short "passed to Diva", and Diva gets what the client chose or wrote', async () => {
  for (const [run, words] of [
    [() => S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:1', messageId: 'm' }), /סקיצה 1/],
    [() => S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:ok', messageId: 'm' }), /הכל מושלם/],
    [() => notesAndSend('כותרת גדולה יותר', 'm'), /כותרת גדולה יותר/],
  ]) {
    const s = setup({ choice: { ok: false, error: 'timeout' }, approve: { ok: false, error: 'not_sketch_step' }, notes: { ok: false, error: 'retry' } });
    assert.equal(await run(), 'failed');
    assert.match(s.notes[0], words);
    assert.equal(s.sent.at(-1).text, S.SKETCH_FAILED);
  }
});

test('answerTurn: the message after the changes question (text or a transcribed voice) is the notes, no agent', async () => {
  const at = (ago) => new Date(Date.now() - ago).toISOString();
  const agent = [];
  const got = [];
  h._setDbForTest({
    async recentRows() {
      return [
        { direction: 'out', sent_text: S.sketchChosenText(1), message_type: S.SKETCH_NOTES_TYPE, created_at: at(60_000) },
        { direction: 'in', text: 'להחליף את התמונה הראשית', handled: 'client_mode', wa_message_id: 'wamid.IN7', created_at: at(1_000) },
      ];
    },
    async requestOfSent() { return null; },
    async saveOut() {},
  });
  h._setDepsForTest({
    standdown: async () => false, send: async () => ({}), agent: async (a) => { agent.push(a); return { reply: 'x' }; },
    sketch: { SKETCH_NOTES_TYPE: S.SKETCH_NOTES_TYPE, recordSketchNotes: async (a) => { got.push(a); } },
  });
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), null);
  assert.equal(agent.length, 0);
  assert.deepEqual([got[0].note, got[0].messageId], ['להחליף את התמונה הראשית', 'wamid.IN7']);
});

// Real model round, x2_live (task 5a76afe3): an old "כן, לבטל ולקבל החזר" tapped while the changes question was open
// became the list "סבב תיקונים 1 … 1. כן, לבטל ולקבל החזר". A tap is a button's title, never the client's own words.
test('answerTurn: a tap of a button after the changes question is not the notes — the agent answers it', async () => {
  const at = (ago) => new Date(Date.now() - ago).toISOString();
  const agent = [];
  const got = [];
  h._setDbForTest({
    async recentRows() {
      return [
        { direction: 'out', sent_text: S.sketchChosenText(1), message_type: S.SKETCH_NOTES_TYPE, created_at: at(60_000) },
        { direction: 'in', text: 'כן, לבטל ולקבל החזר', message_type: 'interactive', handled: 'client_mode', wa_message_id: 'wamid.IN8', created_at: at(1_000) },
      ];
    },
    async requestOfSent() { return null; },
    async saveOut() {},
  });
  h._setDepsForTest({
    standdown: async () => false, send: async () => ({}), agent: async (a) => { agent.push(a); return { reply: 'x' }; },
    shadow: { isShadow: async () => false, recentCorrections: async () => [], withCorrections: (p) => p },
    sketch: { SKETCH_NOTES_TYPE: S.SKETCH_NOTES_TYPE, recordSketchNotes: async (a) => { got.push(a); } },
  });
  await h.answerTurn({ businessId: BIZ, from: FROM, contact });
  assert.equal(got.length, 0, 'not recorded as the sketch notes');
  assert.equal(agent.length, 1, 'the agent answers the tap');
});

// ── The extra sketch's direction (spec 2026-12-23 §6) ───────────────────────
function directionSetup(result) {
  const s = setup();
  const asked = [];
  S._setDepsForTest({ ...S._depsForTest(), saveDirection: async (a) => { asked.push(a); return typeof result === 'function' ? result(a) : result; } });
  return { ...s, asked };
}
const say = (note) => S.recordSketchDirection({ businessId: BIZ, from: FROM, contact, note, messageId: 'wamid.D1' });

test('"התשלום התקבל" of the extra sketch: the direction question [חדש 35] (the voice line leaves at the outbound point)', () => {
  assert.equal(X2_FREE_TEXT.x2_addon_paid({ addon: 'סקיצה נוספת', addon_key: 'extra_sketch' }), [
    'התשלום התקבל, תודה! מה תרצו לראות בסקיצה השלישית? כתבו לי כאן, למשל צבעים, סגנון או אתר שאהבתם.',
    'אפשר גם לכתוב או להקליט הודעה קולית.',
  ].join('\n'));
});

test('the direction kept in Booster → [חדש 36]; the words and the message id to Booster', async () => {
  const s = directionSetup({ status: 'saved', repeat: false });
  assert.equal(await say('יותר צבעוני ושמח'), 'direction');
  assert.deepEqual(s.asked, [{ businessId: BIZ, phone: '0528250088', text: 'יותר צבעוני ושמח', messageId: 'wamid.D1' }]);
  assert.deepEqual(s.sent.map((m) => m.text), ['מעולה, מתחילים. הסקיצה השלישית תגיע לכאן עד 48 שעות, בימי עסקים.']);
  assert.equal(s.saved[0].message_type, 'text', 'the next message is no longer a direction');
  assert.equal(s.notes.length, 0);
});

test('a repeat (Meta retry): nothing said twice', async () => {
  const s = directionSetup({ status: 'saved', repeat: true });
  assert.equal(await say('x'), 'direction');
  assert.equal(s.sent.length, 0);
});

test('Booster down → the 22.12 wording "אני רק מוודאת", Diva gets the reason; no retry → Diva gets the words', async () => {
  const k = directionSetup({ status: 'kept', error: 'timeout' });
  assert.equal(await say('כמו האתר של המתחרה'), 'direction_kept');
  assert.deepEqual(k.sent.map((m) => m.text), ['קיבלתי, תודה! אני רק מוודאת שזה נרשם אצלנו, ואעדכן אתכם כאן ממש בקרוב.']);
  assert.match(k.notes[0], /מנסה שוב כל 2 דקות/);
  const n = directionSetup({ status: 'not_kept', error: 'network' });
  assert.equal(await say('כמו האתר של המתחרה'), 'direction_not_kept');
  assert.match(n.notes[0], /אין ניסיון חוזר[\s\S]*כמו האתר של המתחרה/);
});

test('Booster refuses (already_given) → the approved "העברתי לדיוה", Diva gets the words', async () => {
  const s = directionSetup({ status: 'final', error: 'already_given' });
  assert.equal(await say('עוד משהו'), 'direction_failed');
  assert.deepEqual(s.sent.map((m) => m.text), [S.SKETCH_FAILED]);
  assert.match(s.notes[0], /already_given[\s\S]*עוד משהו/);
});

test('markDirectionAsked: the question joins the chat history as sketch_direction_question', async () => {
  const s = setup();
  await S.markDirectionAsked({ businessId: BIZ, to: FROM, text: 'שאלה', waMessageId: 'wamid.Q' });
  assert.deepEqual([s.saved[0].session_id, s.saved[0].message_type, s.saved[0].wa_message_id, s.saved[0].direction], [FROM, 'sketch_direction_question', 'wamid.Q', 'out']);
});

test('answerTurn: the message after the direction question is the direction, no agent', async () => {
  const at = (ago) => new Date(Date.now() - ago).toISOString();
  const agent = [];
  const got = [];
  h._setDbForTest({
    async recentRows() {
      return [
        { direction: 'out', sent_text: 'שאלת הכיוון', message_type: S.SKETCH_DIRECTION_TYPE, created_at: at(60_000) },
        { direction: 'in', text: 'משהו יותר מינימליסטי', handled: 'client_mode', wa_message_id: 'wamid.IN9', created_at: at(1_000) },
      ];
    },
    async requestOfSent() { return null; },
    async saveOut() {},
  });
  h._setDepsForTest({
    standdown: async () => false, send: async () => ({}), agent: async (a) => { agent.push(a); return { reply: 'x' }; },
    sketch: { SKETCH_NOTES_TYPE: S.SKETCH_NOTES_TYPE, SKETCH_DIRECTION_TYPE: S.SKETCH_DIRECTION_TYPE, recordSketchDirection: async (a) => { got.push(a); } },
  });
  assert.equal(await h.answerTurn({ businessId: BIZ, from: FROM, contact }), null);
  assert.equal(agent.length, 0);
  assert.deepEqual([got[0].note, got[0].messageId], ['משהו יותר מינימליסטי', 'wamid.IN9']);
});

test('"הסקיצה הנוספת מוכנה": three links; "סקיצה 3" → Booster choice 3, then the changes question as with 1 and 2', async () => {
  const t = X2_FREE_TEXT.x2_sketch3_ready({ name: 'נועה', business: 'סטודיו ליה', url: 'https://s-a7k2q9.divdev.co/' });
  assert.equal(t, [
    'הסקיצה הנוספת של סטודיו ליה מוכנה!',
    '',
    'סקיצה 1: https://s-a7k2q9.divdev.co/variation-1',
    'סקיצה 2: https://s-a7k2q9.divdev.co/variation-2',
    'סקיצה 3: https://s-a7k2q9.divdev.co/variation-3',
    '',
    'בחרו את הסקיצה שהסגנון שלה הכי קרוב אליכם. אחרי הבחירה נדייק אותה יחד, עם עד 3 סבבי תיקונים.',
  ].join('\n'));
  const s = setup();
  assert.equal(await S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:3', messageId: 'wamid.IN3' }), 'chosen');
  assert.deepEqual(s.calls, [{ phone: '0528250088', action: 'choice', n: 3, messageId: 'wamid.IN3' }]);
  assert.equal(s.sent[0].text, S.sketchChosenText(3));
  assert.deepEqual(s.sent[0].buttons.map((b) => b.title), ['הכל מושלם אוהבים ככה', 'יש לי תיקונים']);
  assert.equal(s.saved[0].message_type, S.SKETCH_NOTES_TYPE);
});

test('old "רוצים תיקונים" before a choice: the "הסקיצות מוכנות" question again, not the changes question (tester 4b #15)', async () => {
  const lq = await import('../lib/client-mode/x2-last-question.js');
  lq._clearForTest();
  const ready = { to: FROM, templateName: 'x2_sketches_ready', bodyParams: ['נועה', 'סטודיו ליה', 'https://s.example.com/'], buttonPayloads: ['x2s:1', 'x2s:2', 'x2s:notes'], businessId: BIZ };
  lq.rememberQuestion(FROM, 'wamid.R', 'template', ready, ready.buttonPayloads);
  const run = async (chose) => {
    const w = setup();
    const resent = [];
    S._setDepsForTest({ ...S._depsForTest(), resend: async (q) => { resent.push(q); return { messages: [{ id: 'wamid.R2' }] }; },
      io: { ...S._depsForTest().io, choseSketch: async () => chose } });
    const r = await S.handleSketchTap({ businessId: BIZ, from: FROM, contact, tap: 'x2s:notes', messageId: 'wamid.N' });
    return { r, resent, w };
  };
  const a = await run(false);
  assert.equal(a.r, 'pick');
  assert.deepEqual(a.resent[0].args, ready);
  assert.equal(a.w.calls.length, 0); // nothing to Booster
  const b = await run(true); // a sketch was chosen: the changes question, as before
  assert.equal(b.r, 'asked');
  assert.equal(b.resent.length, 0);
  lq._clearForTest();
});
