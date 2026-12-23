// Diva 06.12: in Lizi's express flow a message that only asks for a choice
// shows a button for every option and never the voice line; the line stays
// only where a free answer is wanted. These cover what the agent writes
// (choiceReply), the book's rule and the eval's check.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const { choiceReply, scriptOfReply, lastQuestion, YES_NO_BUTTONS, expressPlaybook } = await import('../lib/client-mode/x2-book.js');
const { VOICE_LINE, X2_UNSURE, X2_UNKNOWN_BUTTONS, X2_HANDOFF_DIVA, X2_HUMAN_BUTTONS, withoutVoiceLine } = await import('../lib/client-mode/x2-texts.js');
const { scriptOf } = await import('../lib/client-mode/x2-scripts.js');
const { normalizePlaybook } = await import('../lib/client-mode/playbook.js');
const { gradeConversation } = await import('../lib/client-mode/eval.js');

const titles = (r) => r.buttons?.map((b) => b.title) ?? null;

test('withoutVoiceLine / lastQuestion', () => {
  assert.equal(withoutVoiceLine(`מה בוחרים?\n${VOICE_LINE}`), 'מה בוחרים?');
  assert.equal(withoutVoiceLine('מה בוחרים?'), 'מה בוחרים?');
  assert.equal(lastQuestion('שלום. מה מתאים לכם?'), 'מה מתאים לכם?');
  assert.equal(lastQuestion('בוטלה ✅'), null);
  assert.equal(lastQuestion('מה מתאים לכם?\nבוטלה.'), null);
});

test('a script\'s question → its buttons, no voice line', () => {
  const legal = choiceReply(scriptOf('legal').text);
  assert.deepEqual(titles(legal), ['כן, שולחים', 'עדיין לא']);
  assert.ok(!legal.reply.includes(VOICE_LINE));
  // "מה מתאים לכם?" ends three scripts: the one the text is about wins
  const domain = choiceReply('יש שלוש אפשרויות: כתובת שכבר יש לכם, כתובת חדשה ב-100 ₪ + מע"מ לשנה, או כתובת חינם על שם כללי של השירות. מה מתאים לכם?');
  assert.deepEqual(titles(domain), ['יש לנו כתובת', 'כתובת חדשה', 'כתובת חינם']);
  const rounds = choiceReply(`שלושת סבבי התיקונים נוצלו. אפשר לאשר את הסקיצה כמו שהיא, או להזמין סקיצה נוספת ב-99 ₪ + מע"מ. מה מתאים לכם?\n${VOICE_LINE}`);
  assert.deepEqual(titles(rounds), ['מאשרים את הסקיצה', 'סקיצה נוספת']);
  assert.ok(!rounds.reply.includes(VOICE_LINE));
  // the sentences with code buttons keep the ids the menus handle
  assert.deepEqual(choiceReply(`${X2_UNSURE} רוצים להוסיף פרטים בינתיים?`).buttons, X2_UNKNOWN_BUTTONS);
  assert.deepEqual(choiceReply(`${X2_HANDOFF_DIVA} רוצים לכתוב לה על מה מדובר?`).buttons, X2_HUMAN_BUTTONS);
  // a script's question in another text is not that script
  assert.equal(scriptOfReply('הכל ברור. מה מתאים לכם?'), null);
});

test('a yes/no question of the agent → "כן" / "לא"; an open question → the voice line', () => {
  const cancel = choiceReply('לבטל את "באנר בעמוד הבית"?');
  assert.deepEqual(cancel.buttons, YES_NO_BUTTONS);
  assert.equal(cancel.reply, 'לבטל את "באנר בעמוד הבית"?');
  for (const q of ['איזה טקסט להחליף?', 'מה עוד תרצו לשנות?', 'באיזה עמוד?', 'מתי נוח לכם?']) {
    const r = choiceReply(q);
    assert.equal(r.buttons, null, q);
    assert.equal(r.reply, `${q}\n${VOICE_LINE}`);
  }
  // the agent asked for a free answer itself: kept as it is
  const own = `יש עוד משהו לספר על העסק?\n${VOICE_LINE}`;
  assert.deepEqual(choiceReply(own), { reply: own, buttons: null });
  // no question: nothing added
  assert.deepEqual(choiceReply('בוטלה ✅'), { reply: 'בוטלה ✅', buttons: null });
  for (const b of YES_NO_BUTTONS) assert.match(b.id, /^x2b:/); // never a menu id (x2m/x2u/x2h)
});

test('the express book: the scripts without the voice line, and the new rule', () => {
  const book = expressPlaybook(normalizePlaybook(null), { counting: false, addons: false, cancel: false });
  assert.ok(!book.scripts.includes(VOICE_LINE));
  assert.ok(!book.do.some((d) => d.includes('כל הודעה נגמרת בשאלה ברורה, ואחריה')));
  assert.ok(book.do.some((d) => d.includes('אפשרויות קבועות') && d.includes('בלי השורה')));
  assert.ok(book.do.some((d) => d.includes('תשובה חופשית') && d.includes(VOICE_LINE)));
});

test('eval: express replies — buttons without the voice line; a question without buttons is fine (the line leaves at the exit, 23.12)', () => {
  const c = { express: true, turns: [{ text: 'x' }], expect: [] };
  const grade = (reply, buttons) => gradeConversation(c, { calls: [], violations: [], replies: [reply], buttons: [buttons], grounding: '' });
  assert.deepEqual(grade('יש לכם נוסח מוכן?', [{ id: 'a', title: 'כן' }]), []);
  assert.deepEqual(grade(`מה לשנות באתר?\n${VOICE_LINE}`, null), []);
  assert.equal(grade(`יש לכם נוסח מוכן?\n${VOICE_LINE}`, [{ id: 'a', title: 'כן' }]).length, 1);
  assert.deepEqual(grade('יש לכם נוסח מוכן?', null), []);
  assert.deepEqual(grade('בוטלה ✅', null), []);
});
