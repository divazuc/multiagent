// The WA Studio tab "בוחן ליזי" (task 0609e34d): lib/lizi-tester.js, the tester* ops of lib/studio.js, and the
// admin-key-only gate. No real database: a small fake of the supabase query builder.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost:0';
process.env.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || 'test-key';

const T = await import('../lib/lizi-tester.js');
const { runStudioOp, isAdminOnlyOp } = await import('../lib/studio.js');
const { hasAdminKey } = await import('../lib/auth.js');
const { ROWS } = await import('../sandbox/x2-catalog.js');

function fakeDb(tables = {}, { missing = false } = {}) {
  const state = { tables: { lizi_test_runs: [], lizi_test_flags: [], ...tables }, n: 0 };
  const from = (name) => {
    let rows = null, op = 'select', payload = null; const filters = [];
    let order = null, limit = null;
    const run = () => {
      if (missing) return { data: null, error: { code: 'PGRST205', message: `Could not find the table 'public.${name}' in the schema cache` } };
      const t = state.tables[name];
      const match = (r) => filters.every(([k, v, how]) => (how === 'lt' ? r[k] < v : r[k] === v));
      if (op === 'insert') { const row = { id: `id${++state.n}`, created_at: new Date().toISOString(), ...payload }; t.push(row); return { data: [row], error: null }; }
      if (op === 'update') { const hit = t.filter(match); hit.forEach((r) => Object.assign(r, payload)); return { data: hit, error: null }; }
      rows = t.filter(match);
      if (order) rows = [...rows].sort((a, b) => (a[order.k] < b[order.k] ? -1 : 1) * (order.asc ? 1 : -1));
      if (limit) rows = rows.slice(0, limit);
      return { data: rows, error: null };
    };
    const q = {
      select() { return q; }, insert(p) { op = 'insert'; payload = p; return q; }, update(p) { op = 'update'; payload = p; return q; },
      eq(k, v) { filters.push([k, v]); return q; }, lt(k, v) { filters.push([k, v, 'lt']); return q; },
      order(k, o) { order = { k, asc: o?.ascending !== false }; return q; }, limit(n) { limit = n; return q; },
      async maybeSingle() { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; },
      then(res, rej) { return Promise.resolve(run()).then(res, rej); },
    };
    return q;
  };
  return { state, from };
}

const turn = (texts, buttons = []) => ({ move: { text: 'היי' }, out: texts.map((t, i) => ({ kind: 'text', text: t, buttons: i === texts.length - 1 ? buttons : [] })), diva: [] });

test('the flow map has exactly the stages of the tester catalog', () => {
  const keys = T.FLOW_GROUPS.flatMap((g) => g.nodes.map(([k]) => k)).sort();
  assert.deepEqual(keys, Object.keys(ROWS).sort());
});

test('caseStatus: pass, fixed (failed in the round before), fail, and waiting for Diva', () => {
  assert.equal(T.caseStatus({ pass: true }), 'pass');
  assert.equal(T.caseStatus({ pass: true }, { pass: false }), 'fixed');
  assert.equal(T.caseStatus({ pass: true }, { pass: true }), 'pass');
  assert.equal(T.caseStatus({ pass: false, divaRecs: 0, failures: ['x'] }), 'fail');
  assert.equal(T.caseStatus({ pass: false, divaRecs: 2 }), 'diva');
  assert.equal(T.caseStatus({ pass: true, questions: [{ step: 1 }] }), 'diva');
  assert.equal(T.caseStatus({ skipped: true }), 'skip');
});

test('flowMap colors a node by its worst case: fail > diva > fixed > pass', () => {
  const g = T.flowMap([
    { row: 'new', status: 'pass' }, { row: 'new', status: 'fixed' },
    { row: 'pay', status: 'pass' }, { row: 'pay', status: 'diva' },
    { row: 'live', status: 'diva' }, { row: 'live', status: 'fail' },
    { row: 'filling', status: 'pass' },
  ]);
  const node = (k) => g.flatMap((x) => x.nodes).find((n) => n.key === k);
  assert.equal(node('new').status, 'fixed');
  assert.equal(node('pay').status, 'diva');
  assert.equal(node('live').status, 'fail');
  assert.equal(node('filling').status, 'pass');
  assert.equal(node('cancel').status, 'none');
  assert.equal(node('new').total, 2);
});

test('wordDiff marks only the changed words', () => {
  const d = T.wordDiff('הנה הקישור לשאלון', 'הנה הקישור לתשלום');
  assert.deepEqual(d.before.filter((s) => s.op === 'del').map((s) => s.t), ['לשאלון']);
  assert.deepEqual(d.after.filter((s) => s.op === 'add').map((s) => s.t), ['לתשלום']);
  assert.equal(d.after.map((s) => s.t).join(''), 'הנה הקישור לתשלום');
});

test('diffTranscripts: same, changed (text or buttons), added, removed', () => {
  const before = [turn(['שלום', 'מה לשנות?'], ['א']), turn(['ביי'])];
  const after = [turn(['שלום', 'מה לשנות באתר?'], ['א']), turn(['ביי'], ['ב']), turn(['חדש'])];
  const t = T.diffTranscripts(before, after);
  assert.deepEqual(t[0].msgs.map((m) => m.change), ['same', 'changed']);
  assert.equal(t[1].msgs[0].change, 'changed');
  assert.equal(t[1].msgs[0].buttonsChanged, true);
  assert.equal(t[2].msgs[0].change, 'added');
  assert.equal(T.diffTranscripts([turn(['a', 'b'])], [turn(['a'])])[0].msgs[1].change, 'removed');
  assert.equal(T.changedCount(t), 3);
});

test('runRow keeps what the screen needs from a round summary', () => {
  const row = T.runRow({ round: 3, branch: 'b', model: false, at: '2026-12-24T10:00:00Z', ms: 1234.5, cost: { total: 0.5 },
    results: [{ id: 'x2-1', name: 'n', row: 'new', pass: true, transcript: [turn(['a'])], judged: [{ big: 1 }] },
      { id: 'x2-2', name: 'm', row: 'pay', pass: false, notBuilt: true, failures: ['f'], divaRecs: 1, transcript: [] }] });
  assert.equal(row.cases, 2); assert.equal(row.passed, 1); assert.equal(row.failed, 1); assert.equal(row.not_built, 1);
  assert.equal(row.ms, 1235); assert.equal(row.results[0].judged, undefined); assert.equal(row.results[1].divaRecs, 1);
});

test('the tester* ops are admin-key only, whatever STUDIO_AUTH_REQUIRED says', () => {
  assert.equal(isAdminOnlyOp('testerRuns'), true);
  assert.equal(isAdminOnlyOp('listBusinesses'), false);
  const prev = process.env.ADMIN_API_KEY;
  process.env.ADMIN_API_KEY = 'k-123';
  assert.equal(hasAdminKey({ headers: { authorization: 'Bearer k-123' } }), true);
  assert.equal(hasAdminKey({ headers: { authorization: 'Bearer nope!' } }), false);
  assert.equal(hasAdminKey({ headers: {} }), false);
  delete process.env.ADMIN_API_KEY;
  assert.equal(hasAdminKey({ headers: { authorization: 'Bearer ' } }), false, 'no key set → refused');
  if (prev !== undefined) process.env.ADMIN_API_KEY = prev;
});

test('testerRuns before the SQL file is run: ready false, no error', async () => {
  T._setDbForTest(fakeDb({}, { missing: true }));
  assert.deepEqual(await runStudioOp('testerRuns', []), { ready: false, runs: [] });
});

test('testerRun / testerCase: statuses against the round before, before / after of a conversation, flags', async () => {
  const r1 = { id: 'r1', round: 1, ran_at: '2026-12-23T10:00:00Z', results: [
    { id: 'x2-1', name: 'פתיחה', row: 'new', pass: false, failures: ['תור 1: מצופה הנוסח'], divaRecs: 0, transcript: [turn(['הנה הקישור לשאלון'])] },
    { id: 'x2-2', name: 'תשלום', row: 'pay', pass: true, transcript: [turn(['שולם'])] }] };
  const r2 = { id: 'r2', round: 2, ran_at: '2026-12-24T10:00:00Z', results: [
    { id: 'x2-1', name: 'פתיחה', row: 'new', pass: true, failures: [], transcript: [turn(['הנה הקישור לתשלום'])] },
    { id: 'x2-2', name: 'תשלום', row: 'pay', pass: false, failures: ['f'], divaRecs: 1, transcript: [turn(['שולם'])] }] };
  const db = fakeDb({ lizi_test_runs: [r1, r2] });
  T._setDbForTest(db);

  const list = await runStudioOp('testerRuns', []);
  assert.equal(list.ready, true);
  assert.deepEqual(list.runs.map((r) => r.id), ['r2', 'r1']);

  const run = await runStudioOp('testerRun', ['r2']);
  assert.equal(run.before.id, 'r1');
  assert.deepEqual(run.cases.map((c) => [c.id, c.status, c.changed]), [['x2-1', 'fixed', 1], ['x2-2', 'diva', 0]]);
  assert.equal(run.flow[0].nodes.find((n) => n.key === 'new').status, 'fixed');
  assert.equal(run.cases[0].transcript, undefined, 'the list has no transcripts');

  const c = await runStudioOp('testerCase', ['r2', 'x2-1']);
  assert.equal(c.hasBefore, true);
  assert.equal(c.turns[0].msgs[0].change, 'changed');
  assert.ok(c.turns[0].msgs[0].diff.after.some((s) => s.op === 'add' && s.t === 'לתשלום'));

  const first = await runStudioOp('testerCase', ['r1', 'x2-1']);
  assert.equal(first.hasBefore, false);
  assert.equal(first.turns[0].msgs[0].change, 'added');

  const f = await runStudioOp('testerSaveFlag', [{ run_id: 'r2', case_id: 'x2-1', turn: 1, msg: 0, said: 'הנה', expected: 'נוסח אחר', note: 'למה' }]);
  assert.equal(f.status, 'open');
  const g = await runStudioOp('testerSaveFlag', [{ id: f.id, expected: 'נוסח שלישי', note: null }]);
  assert.equal(g.expected, 'נוסח שלישי');
  assert.equal((await runStudioOp('testerSetFlagStatus', [f.id, 'approved'])).status, 'approved');
  await assert.rejects(runStudioOp('testerSetFlagStatus', [f.id, 'maybe']), /bad status/);
  await assert.rejects(runStudioOp('testerSaveFlag', [{ run_id: 'r2' }]), /required/);
  const again = await runStudioOp('testerRun', ['r2']);
  assert.equal(again.cases[0].flags, 1);
  assert.equal((await runStudioOp('testerCase', ['r2', 'x2-1'])).flags.length, 1);
});

test('an op name that is not a string never reaches a tester op (no bypass of the admin-only check)', async () => {
  assert.equal(isAdminOnlyOp(['testerRuns']), false);
  await assert.rejects(runStudioOp(['testerRuns'], []), /unknown studio op/);
  await assert.rejects(runStudioOp('toString', []), /unknown studio op/);
});
