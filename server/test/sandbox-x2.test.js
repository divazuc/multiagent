// The tester's express cases (sandbox/cases/x2-*.js, task "ליזי בוחן 2"): (1) they cover every button id and
// every row × message type of the mapping (sandbox/coverage.mjs); (2) a round without the model has no failure
// other than the gaps the cases mark "עוד לא נבנה" — so a fixed path that breaks is caught before going live.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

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
});
