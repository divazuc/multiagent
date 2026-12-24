// The tester's express cases (sandbox/cases/x2-*.js, task "ליזי בוחן 2"): (1) they cover every button id and
// every row × message type of the mapping (sandbox/coverage.mjs); (2) a round without the model has no failure
// other than the gaps the cases mark "עוד לא נבנה" — so a fixed path that breaks is caught before going live.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Tester 4b list → the case that shows it: #1 old bot (x2-18, 66, 67, 81) · #2 silence after "כן, אכתוב" (x2-27, 29,
// 30) · #3 "מה עם הסקיצות?" (x2-87) · #4 Diva / a question in the confirm wait (x2-51, 103) · #7 a second confirm
// (x2-49) · #9 the 5-update pack (x2-72) · #12 "נציג" (x2-116) · #11 a sticker (x2-118) · #31 a heart (x2-117) ·
// #21 "לתקן תשובה" (x2-41, 42) · #27 "לא עכשיו" (x2-112) · #32/#33 no voice line, no "הכל עובד/בסדר" (x2-04, 45, 71, 78).
const FIXED_4B = ['x2-04', 'x2-18', 'x2-27', 'x2-29', 'x2-30', 'x2-41', 'x2-42', 'x2-45', 'x2-49', 'x2-51', 'x2-66',
  'x2-67', 'x2-71', 'x2-72', 'x2-78', 'x2-81', 'x2-87', 'x2-103', 'x2-112', 'x2-116', 'x2-117', 'x2-118',
  // task a61e3f70 (23.12): "החיוב לא עבר", the cancel by the refund entitlement, the old button, a photo in an open question.
  'x2-73', 'x2-82', 'x2-114', 'x2-123', 'x2-124', 'x2-125', 'x2-126',
  // task 3b5fb4b1 (24.12): the [חדש N] wordings Diva approved 23.12 22:12 — before the subscription ([חדש 1–6, 25, 30,
  // 39, 40, 41]) and [חדש 20, 33, 35, 36] after it.
  'x2-10', 'x2-11', 'x2-22', 'x2-23', 'x2-24', 'x2-35', 'x2-38', 'x2-46', 'x2-88', 'x2-90', 'x2-91', 'x2-93',
  'x2-94', 'x2-95', 'x2-96', 'x2-97', 'x2-98', 'x2-104', 'x2-109', 'x2-120'];

test('x2 cases: every button id, table row and cell of the mapping has a case', async () => {
  const { coverage } = await import('../sandbox/coverage.mjs');
  const r = await coverage();
  assert.ok(r.cases >= 70, `only ${r.cases} cases`);
  assert.deepEqual(r.missingButtons, []);
  assert.deepEqual(r.missingRows, []);
  assert.deepEqual(r.missingCells, []);
  assert.deepEqual(r.problems, []);
});

test('x2 cases: a round without the model — every case passes or is a marked gap, nothing goes out', () => {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  const res = spawnSync(process.execPath, ['sandbox/run.mjs', '--no-model', '--round', '0'], { cwd: SERVER, env, encoding: 'utf8', timeout: 240_000 });
  const out = res.stdout ?? '';
  assert.notEqual(res.status, 3, `the round did not start:\n${res.stderr}`);
  assert.notEqual(res.status, 4, `an outbound attempt:\n${out.slice(-2000)}`);
  const unexpected = out.split('\n').filter((l) => l.startsWith('FAIL'));
  assert.deepEqual(unexpected, [], out.split('\n').filter((l) => l.startsWith('FAIL') || l.startsWith('      -')).join('\n').slice(0, 4000));
  assert.match(out, /עברו/);
  // The cases fixed in branch B (task 0fed8f6c, tester 4b list, 23.12): each passes in full — never a gap again.
  const passed = new Set(out.split('\n').filter((l) => l.startsWith('PASS')).map((l) => l.split(/\s+/)[1]));
  const notPassing = FIXED_4B.filter((id) => !passed.has(id));
  assert.deepEqual(notPassing, [], `fixed in 4b and no longer passing: ${notPassing.join(' ')}`);
});
