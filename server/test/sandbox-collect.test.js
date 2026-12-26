// "בקשת עדכון" in the tester's sandbox world, as live (task b4a6dc92): the world's x2-menus io had no lastList, so the
// tap opened no list there and the sandbox answered differently from the real environment (collect.mjs, e7436606).
// One conversation per stage — 3 (sketches in the works), 4 (sketches sent, before and after a choice), 6 (live):
// "בקשת עדכון" · an update · "עדכון נוסף" · an update · "היי" · "להתחיל לעבוד על זה" · the same tap again.

import test from 'node:test';
import assert from 'node:assert/strict';

const guard = await import('../sandbox/guard.js');
guard.install(); // before any of the bot's modules is imported
const { createWorld } = await import('../sandbox/world.js');
const T = await import('../lib/client-mode/x2-texts.js');
const { OPENED_TEXT } = await import('../lib/client-mode/x2-requests.js');
const { SKETCH_PICK, SKETCH_NOTES_DONE } = await import('../lib/client-mode/x2-sketch.js');

const T0 = Date.parse('2026-12-27T10:00:00+02:00');
const ids = (s) => (s?.buttons ?? []).map((b) => b.id ?? b);
const GOT = ['x2l:more', 'x2l:go'];

// The conversation; returns what Lizi sent at each step (all of it, so a second message would show).
async function talk(w) {
  const steps = [
    w.msg.row('x2m:request', 'בקשת עדכון'),
    'לשנות את שעות הפתיחה בעמוד הבית',
    w.msg.tap('x2l:more', 'עדכון נוסף'),
    'להוסיף תמונה של הצוות לעמוד אודות',
    'היי',
    w.msg.tap('x2l:go', 'להתחיל לעבוד על זה'),
  ];
  const out = [];
  for (const m of steps) { const k = w.sent.length; await w.say(m); out.push(w.sent.slice(k)); }
  const goId = w.sent.at(-1)?.wa_id;
  const k = w.sent.length;
  await w.say(w.msg.tap('x2l:go', 'להתחיל לעבוד על זה', { context: goId }));
  out.push(w.sent.slice(k));
  return out;
}

// The collecting part, the same in every stage.
function collected(out) {
  assert.deepEqual(out[0].map((s) => s.text), [T.X2_UPDATE_ASK], '"בקשת עדכון" opens the list');
  for (const i of [1, 3, 4]) {
    assert.deepEqual(out[i].map((s) => s.text), [T.X2_COLLECT_GOT], `step ${i + 1}: one answer, the approved text`);
    assert.deepEqual(ids(out[i][0]), GOT);
  }
  assert.deepEqual(out[2].map((s) => s.text), [T.X2_COLLECT_NEXT], '"עדכון נוסף"');
}
const calls = (list, fn) => list.filter((c) => c.fn === fn);
const listRow = (w) => (w.db.tables.client_messages ?? []).filter((r) => r.direction === 'out' && r.message_type === 'x2_update_list').at(-1);

test.beforeEach(() => guard.clearAttempts());

test('sandbox collect: stage 3 (x2_sketching) — the list goes to the lead\'s materials in Booster, once', async () => {
  const w = await createWorld({ stage: 'sketching', contact: null, start: T0 });
  const out = await talk(w);
  collected(out);
  assert.deepEqual(out[5].map((s) => s.text), [T.X2_MATERIALS_KEPT]);
  const kept = calls(w.booster, 'materialsX2Lead');
  assert.equal(kept.length, 1, 'kept once, also after the double tap');
  assert.match(kept[0].args.text, /1\. לשנות את שעות הפתיחה[\s\S]*2\. להוסיף תמונה של הצוות/);
  assert.equal(calls(w.portal, 'x_request').length, 0);
  assert.ok(out[6].length <= 1 && out[6].every((s) => s.text === T.X2_MATERIALS_KEPT), 'a repeat tap: the same answer at most');
  assert.equal(w.notes.length, 0, 'nothing to Diva');
  assert.deepEqual(guard.blockedAttempts(), []);
});

test('sandbox collect: stage 4 before a choice (x2_sketches_sent) — "which sketch?", the notes not kept, one line to Diva', async () => {
  const w = await createWorld({ stage: 'sketches', contact: null, start: T0 });
  const out = await talk(w);
  collected(out);
  assert.deepEqual(out[5].map((s) => s.text), [SKETCH_PICK]);
  assert.equal(calls(w.booster, 'sketchX2Lead').length, 1, 'one try, also after the double tap');
  assert.equal(w.notes.length, 1, 'Diva gets the notes with the words');
  assert.match(w.notes[0].text, /לשנות את שעות הפתיחה/);
  assert.equal(calls(w.portal, 'x_request').length, 0);
  assert.deepEqual(guard.blockedAttempts(), []);
});

test('sandbox collect: stage 4 after a choice (x2_revisions) — kept as fixes in Booster, once', async () => {
  const w = await createWorld({ stage: 'revisions', contact: null, start: T0 });
  const out = await talk(w);
  collected(out);
  assert.deepEqual(out[5].map((s) => s.text), [SKETCH_NOTES_DONE]);
  const notes = calls(w.booster, 'sketchX2Lead');
  assert.equal(notes.length, 1, 'once, also after the double tap');
  assert.equal(notes[0].args.action, 'notes');
  assert.equal(w.notes.length, 0);
  assert.deepEqual(guard.blockedAttempts(), []);
});

test('sandbox collect: stage 6 (x2_live) — one request in the portal, "נשלח לביצוע", a double tap opens no second', async () => {
  const w = await createWorld({ stage: 'live', contact: null, start: T0 });
  const out = await talk(w);
  collected(out);
  assert.deepEqual(out[5].map((s) => s.text), [OPENED_TEXT]);
  const opened = calls(w.portal, 'x_request');
  assert.equal(opened.length, 1, 'one request, also after the double tap');
  assert.deepEqual(opened[0].args.changes, ['לשנות את שעות הפתיחה בעמוד הבית', 'להוסיף תמונה של הצוות לעמוד אודות']);
  assert.equal(w.xRequests.length, 1);
  assert.ok(listRow(w), 'the list lives on Lizi\'s own answer row');
  assert.equal(w.notes.length, 0);
  assert.deepEqual(guard.blockedAttempts(), []);
});
