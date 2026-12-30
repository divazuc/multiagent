// The Lizi tester screen (WA Studio tab "בוחן ליזי", spec 2026-12-23 lizi-tester-sandbox §6, task 0609e34d).
// Data: lizi_test_runs (one row per round, uploaded by sandbox/upload.mjs) and lizi_test_flags (Diva's flag on one
// message) — wa-studio/docs/sql/2026-12-23-lizi-tester.sql. Reached only through the tester* ops of lib/studio.js,
// and those only with the admin key (index.js /studio/rpc).
//
// Pure parts (tested in test/lizi-tester.test.js): the status of a case, the flow map by the approved panel
// flowchart (23.12 14:35), and the before / after of a conversation against the round before, word by word.

// ── the flow map: the stages of the approved flowchart, in its order ──
// keys = ROWS of sandbox/x2-catalog.js (the test checks they match)
export const FLOW_GROUPS = [
  { title: 'לפני המנוי', nodes: [
    ['new', 'פנייה ראשונה'], ['filling', 'באמצע השאלון'], ['pay', 'מוכן לתשלום'], ['unclear', 'חזרו מהתשלום'],
  ] },
  { title: 'אחרי המנוי', nodes: [
    ['confirm', 'סיכום ואישור'], ['sketches', 'סקיצות ותיקונים'], ['sketches_off', 'סקיצות, מצב לקוחות כבוי'], ['live', 'האתר באוויר'],
  ] },
  { title: 'עוד מקרים', nodes: [
    ['charge_failed', 'חיוב נכשל'], ['cancel', 'ביטול'], ['deleted', 'טיוטה שנמחקה'], ['opted_out', '"הסר"'],
  ] },
];
export const STATUSES = ['pass', 'fixed', 'fail', 'diva'];
export const FLAG_STATUSES = ['open', 'approved', 'rejected', 'fixed'];

// One case of a round → its status on the screen.
//   pass  — passed, and passed (or did not run) in the round before
//   fixed — passes now, failed in the round before
//   diva  — waits for Diva: a question with no rule in the book, or a failure only she can approve (new wording)
//   fail  — failed (a gap against the flowchart included)
export function caseStatus(r, before = null) {
  if (r.skipped) return 'skip';
  const divaRecs = r.divaRecs ?? r.questions?.length ?? 0;
  if (r.pass) {
    if (r.questions?.length) return 'diva';
    return before && !before.pass && !before.skipped ? 'fixed' : 'pass';
  }
  return divaRecs > 0 ? 'diva' : 'fail';
}

// The flow map: every node with its counts and one color — fail beats diva beats fixed beats pass.
export function flowMap(cases) {
  const by = {};
  for (const c of cases) (by[c.row ?? 'other'] ??= []).push(c);
  const node = ([key, title]) => {
    const list = by[key] ?? [];
    const n = { pass: 0, fixed: 0, fail: 0, diva: 0 };
    for (const c of list) if (n[c.status] !== undefined) n[c.status]++;
    const status = !list.length ? 'none' : n.fail ? 'fail' : n.diva ? 'diva' : n.fixed ? 'fixed' : 'pass';
    return { key, title, total: list.length, ...n, status };
  };
  const groups = FLOW_GROUPS.map((g) => ({ title: g.title, nodes: g.nodes.map(node) }));
  const known = new Set(FLOW_GROUPS.flatMap((g) => g.nodes.map(([k]) => k)));
  const other = Object.keys(by).filter((k) => !known.has(k));
  if (other.length) groups.push({ title: 'אחר', nodes: other.map((k) => node([k, k === 'other' ? 'בלי שלב' : k])) });
  return groups;
}

// ── before / after ──
const tokens = (s) => String(s ?? '').split(/(\s+)/).filter((t) => t !== '');

// Word diff (LCS) → { before: [{t, op}], after: [{t, op}] }, op = same | del (only before) | add (only after).
export function wordDiff(a, b) {
  const x = tokens(a), y = tokens(b);
  if (x.length * y.length > 250000) return { before: [{ t: a, op: 'del' }], after: [{ t: b, op: 'add' }] };
  const L = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) {
    L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  const before = [], after = [];
  const push = (arr, t, op) => { const last = arr[arr.length - 1]; if (last && last.op === op) last.t += t; else arr.push({ t, op }); };
  let i = 0, j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { push(before, x[i], 'same'); push(after, y[j], 'same'); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) push(before, x[i++], 'del');
    else push(after, y[j++], 'add');
  }
  while (i < x.length) push(before, x[i++], 'del');
  while (j < y.length) push(after, y[j++], 'add');
  return { before, after };
}

const msgText = (o) => o?.text ?? (o?.code ? `קוד ${o.code}` : o?.kind ?? '');
const sameButtons = (a, b) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

// The two transcripts side by side, turn by turn and message by message:
// every message → { change: same | changed | added | removed, before, after, diff }.
export function diffTranscripts(before = [], after = []) {
  const turns = [];
  const n = Math.max(before?.length ?? 0, after?.length ?? 0);
  for (let i = 0; i < n; i++) {
    const b = before?.[i] ?? null, a = after?.[i] ?? null;
    const m = Math.max(b?.out?.length ?? 0, a?.out?.length ?? 0);
    const msgs = [];
    for (let k = 0; k < m; k++) {
      const bo = b?.out?.[k] ?? null, ao = a?.out?.[k] ?? null;
      let change = 'same', diff = null;
      if (!bo) change = 'added';
      else if (!ao) change = 'removed';
      else if (msgText(bo) !== msgText(ao) || !sameButtons(bo.buttons, ao.buttons)) {
        change = 'changed';
        diff = wordDiff(msgText(bo), msgText(ao));
      }
      msgs.push({ change, before: bo, after: ao, diff, buttonsChanged: !!(bo && ao && !sameButtons(bo.buttons, ao.buttons)) });
    }
    const divaChanged = JSON.stringify(b?.diva ?? []) !== JSON.stringify(a?.diva ?? []);
    turns.push({ turn: i + 1, move: a?.move ?? b?.move ?? null, moveBefore: b?.move ?? null, msgs,
      diva: { before: b?.diva ?? [], after: a?.diva ?? [], changed: !!(b && a && divaChanged) } });
  }
  return turns;
}

export const changedCount = (turns) => turns.reduce((s, t) => s + t.msgs.filter((m) => m.change !== 'same').length + (t.diva.changed ? 1 : 0), 0);

// ── the upload (sandbox/upload.mjs): a round summary (sandbox/out/round-N.json) → one lizi_test_runs row ──
export function runRow(summary) {
  const results = (summary.results ?? []).map((r) => ({
    id: r.id, name: r.name, row: r.row ?? null, variantOf: r.variantOf ?? null,
    pass: !!r.pass, skipped: !!r.skipped, notBuilt: !!r.notBuilt,
    failures: r.failures ?? [], questions: (r.questions ?? []).map((q) => ({ step: q.step, reply: q.reply, reason: q.reason })),
    divaRecs: r.divaRecs ?? (r.questions?.length ?? 0), transcript: r.transcript ?? [],
  }));
  return {
    round: summary.round ?? 1, branch: summary.branch ?? null, model: !!summary.model,
    cases: results.length, passed: results.filter((r) => r.pass).length,
    failed: results.filter((r) => !r.pass && !r.skipped).length, not_built: results.filter((r) => !r.pass && r.notBuilt).length,
    cost_usd: Number(summary.cost?.total ?? 0), ms: Math.round(summary.ms ?? 0), ran_at: summary.at ?? new Date().toISOString(),
    results,
  };
}

// ── the ops (lib/studio.js) ──
let db = null;
async function getDb() {
  if (!db) db = (await import('./supabase.js')).supabase;
  return db;
}
export function _setDbForTest(fake) { db = fake; }

// A missing table: Postgres 42P01, or PostgREST's "not in the schema cache" (PGRST205 / 42P01 text)
export const tableMissing = (e) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache/i.test(e.message ?? ''));

const RUN_COLS = 'id, round, branch, model, cases, passed, failed, not_built, cost_usd, ms, ran_at';

export async function listRuns() {
  const { data, error } = await (await getDb()).from('lizi_test_runs').select(RUN_COLS).order('ran_at', { ascending: false }).limit(50);
  if (error) { if (tableMissing(error)) return { ready: false, runs: [] }; throw error; }
  return { ready: true, runs: data ?? [] };
}

async function loadRun(id) {
  const { data, error } = await (await getDb()).from('lizi_test_runs').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) { const e = new Error('run not found'); e.status = 404; throw e; }
  return data;
}

async function loadBefore(run) {
  const { data, error } = await (await getDb()).from('lizi_test_runs').select('*').lt('ran_at', run.ran_at).order('ran_at', { ascending: false }).limit(1);
  if (error) throw error;
  return data?.[0] ?? null;
}

async function loadFlags(runId, caseId = null) {
  let q = (await getDb()).from('lizi_test_flags').select('*').eq('run_id', runId);
  if (caseId) q = q.eq('case_id', caseId);
  const { data, error } = await q.order('created_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

// One round: the case list (no transcripts) with statuses, flag counts and how many messages changed, + the flow map.
export async function getRun(id) {
  const run = await loadRun(id);
  const before = await loadBefore(run);
  const flags = await loadFlags(id);
  const was = new Map((before?.results ?? []).map((r) => [r.id, r]));
  const cases = (run.results ?? []).map((r) => {
    const b = was.get(r.id) ?? null;
    const open = flags.filter((f) => f.case_id === r.id);
    return {
      id: r.id, name: r.name, row: r.row, variantOf: r.variantOf, notBuilt: r.notBuilt,
      status: caseStatus(r, b), failures: r.failures?.length ?? 0, turns: r.transcript?.length ?? 0,
      flags: open.length, openFlags: open.filter((f) => f.status === 'open').length,
      changed: b ? changedCount(diffTranscripts(b.transcript, r.transcript)) : null,
    };
  });
  const { results, ...meta } = run;
  return { run: meta, before: before ? { id: before.id, round: before.round, ran_at: before.ran_at, branch: before.branch } : null, cases, flow: flowMap(cases) };
}

// One conversation: after (this round) and before (the round before), diffed, + its flags.
export async function getCase(runId, caseId) {
  const run = await loadRun(runId);
  const r = (run.results ?? []).find((x) => x.id === caseId);
  if (!r) { const e = new Error('case not found'); e.status = 404; throw e; }
  const before = await loadBefore(run);
  const b = (before?.results ?? []).find((x) => x.id === caseId) ?? null;
  return {
    case: { id: r.id, name: r.name, row: r.row, status: caseStatus(r, b), failures: r.failures ?? [], questions: r.questions ?? [], notBuilt: r.notBuilt },
    beforeRun: b ? { id: before.id, round: before.round, ran_at: before.ran_at } : null,
    beforeStatus: b ? caseStatus(b) : null,
    turns: diffTranscripts(b?.transcript ?? [], r.transcript ?? []),
    hasBefore: !!b,
    flags: await loadFlags(runId, caseId),
  };
}

const clip = (s, n) => (s == null ? null : String(s).slice(0, n));

export async function saveFlag({ id = null, run_id, case_id, turn, msg = 0, said = null, expected = null, note = null } = {}) {
  if (!id && (!run_id || !case_id || !Number.isInteger(turn))) { const e = new Error('run_id, case_id and turn are required'); e.status = 400; throw e; }
  const d = await getDb();
  const fields = { expected: clip(expected, 4000), note: clip(note, 4000), updated_at: new Date().toISOString() };
  const q = id
    ? d.from('lizi_test_flags').update(fields).eq('id', id)
    : d.from('lizi_test_flags').insert({ run_id, case_id: clip(case_id, 80), turn, msg: Number.isInteger(msg) ? msg : 0, said: clip(said, 4000), ...fields, status: 'open' });
  const { data, error } = await q.select().maybeSingle();
  if (error) throw error;
  return data;
}

export async function setFlagStatus(id, status) {
  if (!FLAG_STATUSES.includes(status)) { const e = new Error(`bad status: ${status}`); e.status = 400; throw e; }
  const { data, error } = await (await getDb()).from('lizi_test_flags').update({ status, updated_at: new Date().toISOString() }).eq('id', id).select().maybeSingle();
  if (error) throw error;
  return data;
}
