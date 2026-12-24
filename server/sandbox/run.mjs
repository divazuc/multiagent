// Runs one round of the tester's cases in the sandbox (spec 2026-12-23 §6).
//
//   node --env-file=.env.local sandbox/run.mjs [--case id] [--files x2-1,x2-2] [--round N] [--budget 3] [--no-model] [--no-phrasings] [--fresh-phrasings]
//
// Runs on the branch it sits in — a branch that is not live yet included. The
// guard is installed before any of the bot's code is loaded, and the self-test
// must pass before the first case: otherwise the round does not start (exit 3).
// A blocked call to a real host during the round fails the round (exit 4).
// Exit 0 all passed · 1 a case failed.
//
// Cases: every sandbox/cases/*.js default-exports an array of
//   { id, name, stage?, world?: {…createWorld options}, steps: [step, …] }
// and a step is one customer move plus what is expected right after it:
//   { say: 'text' } · { tap: ['x2:start', 'יאללה, מתחילים'] } · { row: [id, title] } · { voice: true } · { image: true }
//   { tick: ms }  (the clock — "3 days later") · { fail: { booster: 'down' } } · { stage: 'paid' }
//   { booster: ['x2_sketches_ready', {params}] }  (an event from Booster)
//   expect: { text?: exact, key?: x2-texts export name or 'module.NAME' (lib/client-mode/<module>.js),
//             match?: regex source, buttons?: [ids], codes?: n (codes sent so far),
//             diva?: true|false (a line to Diva in this step), silent?: true, answered?: true,
//             back?: [ids] | 'link' (the reply leads back to the step: one of these buttons, or the questionnaire link),
//             booster?: 'fn' (Lizi called Booster's fn in this step), noVoice?: true (no "אפשר לכתוב או להקליט") }
//   A step or a case may carry notBuilt: '<what>' — the approved flowchart wants it, the code does not do it yet:
//   its failures are marked "עוד לא נבנה" (still a failure: a gap against the flowchart).
//   A message the gate does not claim goes to the old leads bot: recorded as claimed:false, and fails answered.
//   Loops (Diva 23.12 14:52): the same choice offered again right after a tap on it, twice in a row → a failure.
//   A step with viaAgent: true is answered inside the client agent (its cancel / quota / add-on / close steps):
//   with the stub only "answered" is checked. Cases tag row: '<ROWS key>' and steps cell: '<COLS key>' (coverage.mjs).
//   A tap may carry context: 'old' (on the first message of the chat) or 'prev' (on the same message as the last tap).
//   --no-model: the client agent is a stub (no Anthropic call, no cost) — the fixed paths are checked, a model
//   turn only for "answered". Without ANTHROPIC_API_KEY the stub is used anyway.
// The tester (tester.js, subtask 3) judges every step. With the model on, a free-text turn (cell: 'free') gets 2–3
// phrasings of a simulated customer (Haiku), each one more run of the case, and a free reply of client mode is judged
// against the Lizi book (Sonnet). Every model call is priced; past --budget no new case starts ("לא רץ").
// The phrasings are kept in out/phrasings.json, so a re-run after a fix tests the same ones (--fresh-phrasings: new).
// The report: sandbox/out/round-N.md + round-N.html (report.js), with "fixed / broke again" against round N-1.

import { readdirSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import * as guard from './guard.js';

guard.install();

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const round = Number(opt('--round', 1));
const budget = Number(opt('--budget', 3));
const only = opt('--case');
const noModel = argv.includes('--no-model') || !process.env.ANTHROPIC_API_KEY;
const STUB = async ({ message }) => ({ reply: `[תשובת מודל מדומה] ${String(message ?? '').slice(0, 60)}` });

try {
  await guard.selfTest();
} catch (e) {
  console.error(`הסבב לא התחיל: ${e.message}`);
  process.exit(3);
}

const { createWorld } = await import('./world.js');
const texts = await import('../lib/client-mode/x2-texts.js');
const modCache = {};
async function textOf(key) {
  if (!key.includes('.')) return texts[key];
  const [mod, name] = key.split('.');
  modCache[mod] ??= await import(`../lib/client-mode/${mod}.js`);
  return modCache[mod][name];
}

async function loadCases() {
  const dir = path.join(HERE, 'cases');
  // --files x2-1,x2-2: only the case files whose name starts with one of these (a round split in parts, each < 10 min)
  const parts = opt('--files')?.split(',') ?? null;
  const files = readdirSync(dir).filter((f) => f.endsWith('.js') && (!parts || parts.some((p) => f.startsWith(p)))).sort();
  const all = [];
  for (const f of files) all.push(...(await import(pathToFileURL(path.join(dir, f)).href)).default);
  return only ? all.filter((c) => c.id === only) : all;
}

const { runCase, makeMeter, variantsOf, approvedTexts, loadBook, expressRules, withExpressRules, recommendations } = await import('./tester.js');
const { gradeConversation } = await import('../lib/client-mode/eval.js');
const { writeReport } = await import('./report.js');
const OUT = path.join(HERE, 'out');
mkdirSync(OUT, { recursive: true });

const meter = makeMeter(budget);
const approved = await approvedTexts();
const book = noModel ? null : withExpressRules(loadBook(), await expressRules());
let agent = STUB;
if (!noModel) {
  const { runClientAgent } = await import('../agents/client.js');
  agent = async (args) => { const r = await runClientAgent(args); meter.add('ליזי (מצב לקוחות)', r?.cost_usd ?? 0); return r; };
}
const phrasingsFile = path.join(OUT, 'phrasings.json');
const phrasingCache = !argv.includes('--fresh-phrasings') && existsSync(phrasingsFile) ? JSON.parse(readFileSync(phrasingsFile, 'utf8')) : {};
const withPhrasings = !noModel && !argv.includes('--no-phrasings');

const cases = await loadCases();
if (!cases.length) { console.error(`אין מקרה "${only}"`); process.exit(2); }
const started = Date.now();
const results = [];
let stopped = false;
const queue = [...cases];
while (queue.length) {
  const c = queue.shift();
  if (meter.over()) {
    results.push({ id: c.id, name: c.name, row: c.row ?? null, pass: false, skipped: true, notBuilt: false, failures: [], judged: [], questions: [], transcript: [] });
    continue;
  }
  guard.clearAttempts();
  let r;
  try {
    r = await runCase(c, { createWorld, textOf, approved, gradeConversation, agent, stubbed: noModel, book, meter });
  } catch (e) {
    r = { id: c.id, name: c.name, row: c.row ?? null, pass: false, notBuilt: false, failures: [`תור 0: שגיאה בהרצה: ${e.message}`], judged: [], questions: [], transcript: [] };
  }
  if (c.variantOf) r.variantOf = c.variantOf;
  const outbound = guard.outboundAttempts();
  const unwired = guard.blockedAttempts().filter((a) => a.kind === 'unwired');
  if (outbound.length) { r.pass = false; r.notBuilt = false; r.failures.push(`ניסיון יציאה החוצה: ${outbound.map((a) => a.host).join(', ')}`); }
  r.unwired = unwired.map((a) => a.url);
  // for the studio screen (upload.mjs): how many of its recommendations only Diva can decide
  r.divaRecs = recommendations([r]).filter((x) => x.fix !== 'self').length;
  results.push(r);
  console.log(`${r.pass ? 'PASS' : r.notBuilt ? 'GAP ' : 'FAIL'}  ${r.id}  ${r.name}`);
  for (const f of r.failures) console.log(`      - ${f}`);
  if (outbound.length) {
    console.error('ניסיון יציאה החוצה — הסבב נעצר.');
    stopped = true;
    break;
  }
  // the simulated customer: the same case with other phrasings of its free-text turns, right after it
  if (withPhrasings && !c.variantOf && !meter.over()) {
    try { queue.unshift(...(await variantsOf(c, { meter, cache: phrasingCache }))); } catch (e) { console.log(`      (ניסוחים: ${e.message})`); }
  }
}
if (withPhrasings) writeFileSync(phrasingsFile, JSON.stringify(phrasingCache, null, 2));
const passed = results.filter((r) => r.pass).length;
let branch = null;
try { branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: HERE, encoding: 'utf8' }).trim(); } catch { /* not a git checkout */ }
const summary = {
  round, budget, model: !noModel, branch, cases: results.length, passed,
  notBuilt: results.filter((r) => !r.pass && r.notBuilt).length, skipped: results.filter((r) => r.skipped).length,
  cost: { total: meter.spent, by: meter.by }, ms: Date.now() - started, at: new Date().toISOString(), results,
};
writeFileSync(path.join(OUT, `round-${round}.json`), JSON.stringify(summary, null, 2));
const rep = writeReport(summary, OUT);
console.log(`\n${passed}/${results.length} עברו (${summary.notBuilt} מהנכשלים: עוד לא נבנה${summary.skipped ? ` · ${summary.skipped} לא רצו, תקרת עלות` : ''}) · ${noModel ? 'בלי מודל · ' : ''}$${meter.spent.toFixed(2)} · ${(summary.ms / 1000).toFixed(1)} שניות`);
console.log(`דוח: sandbox/out/round-${round}.md · sandbox/out/round-${round}.html · ${rep.n.self} לתקן לבד · ${rep.n.diva} לדיוה · ${rep.n.questions} שאלות`);
console.log(`למסך "בוחן ליזי" ב-WA Studio: node --env-file=.env.local sandbox/upload.mjs --round ${round}`);
if (results.some((r) => r.failures.some((f) => f.startsWith('ניסיון יציאה')))) process.exit(4);
process.exit(passed === results.length ? 0 : 1);
