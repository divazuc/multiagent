// Runs one round of the tester's cases in the sandbox (spec 2026-12-23 §6).
//
//   node --env-file=.env.local sandbox/run.mjs [--case id] [--round N] [--budget 3]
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
//   expect: { text?: exact, key?: x2-texts export name, match?: regex source, buttons?: [ids],
//             codes?: n (codes sent so far), diva?: true|false (a line to Diva in this step), silent?: true, answered?: true }
// The judge of the tester (subtask 3) builds on the same result shape.

import { readdirSync, mkdirSync, writeFileSync } from 'node:fs';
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

try {
  await guard.selfTest();
} catch (e) {
  console.error(`הסבב לא התחיל: ${e.message}`);
  process.exit(3);
}

const { createWorld } = await import('./world.js');
const texts = await import('../lib/client-mode/x2-texts.js');

async function loadCases() {
  const dir = path.join(HERE, 'cases');
  const files = readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
  const all = [];
  for (const f of files) all.push(...(await import(pathToFileURL(path.join(dir, f)).href)).default);
  return only ? all.filter((c) => c.id === only) : all;
}

function check(expect = {}, { out, diva }) {
  const fails = [];
  const last = out.at(-1);
  const want = expect.key ? texts[expect.key] : expect.text;
  if (want !== undefined && !out.some((s) => s.text === want)) fails.push(`מצופה הנוסח ${expect.key ?? ''}: "${want}" · נשלח: "${last?.text ?? '(כלום)'}"`);
  if (expect.match && !out.some((s) => new RegExp(expect.match).test(s.text ?? ''))) fails.push(`מצופה תשובה שמתאימה ל-/${expect.match}/ · נשלח: "${last?.text ?? '(כלום)'}"`);
  if (expect.buttons) {
    const got = out.findLast((s) => s.buttons)?.buttons?.map((b) => b.id) ?? [];
    if (JSON.stringify(got) !== JSON.stringify(expect.buttons)) fails.push(`מצופים הכפתורים ${expect.buttons.join(',')} · נשלחו: ${got.join(',') || '(אין)'}`);
  }
  if (expect.silent && out.length) fails.push(`מצופה שקט · נשלחו ${out.length} הודעות`);
  if (expect.answered && !out.length && !diva.length) fails.push('הלקוח נשאר בלי מענה');
  if (expect.diva === true && !diva.length) fails.push('מצופה שורה לדיוה · לא נשלחה');
  if (expect.diva === false && diva.length) fails.push(`לא מצופה שורה לדיוה · נשלחה: "${diva[0].text.slice(0, 80)}"`);
  return fails;
}

async function runCase(c) {
  const w = await createWorld({ stage: c.stage ?? 'new', ...(c.world ?? {}) });
  const transcript = [];
  const failures = [];
  for (const [i, step] of c.steps.entries()) {
    const s0 = w.sent.length, n0 = w.notes.length;
    let move = null;
    if (step.tick) w.tick(step.tick);
    if (step.fail) Object.assign(w.fail, step.fail);
    if (step.stage) w.setStage(step.stage);
    if (step.booster) { move = { booster: step.booster[0] }; await w.boosterEvent(...step.booster); }
    if (step.say !== undefined) { move = { text: step.say }; await w.say(step.say); }
    if (step.tap) { move = { tap: step.tap[1] }; await w.say(w.msg.tap(...step.tap, step.context === 'old' ? { context: w.sent[0]?.wa_id } : {})); }
    if (step.row) { move = { tap: step.row[1] }; await w.say(w.msg.row(...step.row)); }
    if (step.voice) { move = { voice: true }; await w.say(w.msg.voice()); }
    if (step.image) { move = { image: true }; await w.say(w.msg.image()); }
    const out = w.sent.slice(s0), diva = w.notes.slice(n0);
    if (step.expect?.codes !== undefined && codeCount(w) !== step.expect.codes) {
      failures.push(`תור ${i + 1}: מצופים ${step.expect.codes} קודים · נשלחו ${codeCount(w)}`);
    }
    for (const f of check(step.expect, { out, diva })) failures.push(`תור ${i + 1}: ${f}`);
    transcript.push({ move, out: out.map(({ kind, text, buttons, code }) => ({ kind, text, buttons: buttons?.map((b) => b.title), code })), diva: diva.map((d) => d.text) });
  }
  return { id: c.id, name: c.name, pass: !failures.length, failures, transcript };
}
const codeCount = (w) => w.sent.filter((s) => s.kind === 'code').length;

const cases = await loadCases();
if (!cases.length) { console.error(`אין מקרה "${only}"`); process.exit(2); }
const started = Date.now();
const results = [];
for (const c of cases) {
  guard.clearAttempts();
  const r = await runCase(c);
  const outbound = guard.outboundAttempts();
  const unwired = guard.blockedAttempts().filter((a) => a.kind === 'unwired');
  if (outbound.length) { r.pass = false; r.failures.push(`ניסיון יציאה החוצה: ${outbound.map((a) => a.host).join(', ')}`); }
  r.unwired = unwired.map((a) => a.url);
  results.push(r);
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id}  ${r.name}`);
  for (const f of r.failures) console.log(`      - ${f}`);
  if (outbound.length) {
    console.error('ניסיון יציאה החוצה — הסבב נעצר.');
    break;
  }
}
const passed = results.filter((r) => r.pass).length;
const summary = { round, budget, cases: results.length, passed, ms: Date.now() - started, at: new Date().toISOString(), results };
mkdirSync(path.join(HERE, 'out'), { recursive: true });
writeFileSync(path.join(HERE, 'out', `round-${round}.json`), JSON.stringify(summary, null, 2));
console.log(`\n${passed}/${results.length} עברו · ${(summary.ms / 1000).toFixed(1)} שניות · sandbox/out/round-${round}.json`);
if (results.some((r) => r.failures.some((f) => f.startsWith('ניסיון יציאה')))) process.exit(4);
process.exit(passed === results.length ? 0 : 1);
