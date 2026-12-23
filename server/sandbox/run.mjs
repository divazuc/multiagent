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
  const files = readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
  const all = [];
  for (const f of files) all.push(...(await import(pathToFileURL(path.join(dir, f)).href)).default);
  return only ? all.filter((c) => c.id === only) : all;
}

async function check(expect = {}, { out, diva, claimed, boosterFns }) {
  const fails = [];
  const last = out.at(-1);
  const want = expect.key ? await textOf(expect.key) : expect.text;
  if (expect.key && typeof want !== 'string') fails.push(`אין נוסח קבוע בשם ${expect.key}`);
  if (want !== undefined && !out.some((s) => s.text === want)) fails.push(`מצופה הנוסח ${expect.key ?? ''}: "${want}" · נשלח: "${last?.text ?? '(כלום)'}"`);
  if (expect.match && !out.some((s) => new RegExp(expect.match).test(s.text ?? ''))) fails.push(`מצופה תשובה שמתאימה ל-/${expect.match}/ · נשלח: "${last?.text ?? '(כלום)'}"`);
  if (expect.buttons) {
    const got = idsOf(out) ?? [];
    if (JSON.stringify(got) !== JSON.stringify(expect.buttons)) fails.push(`מצופים הכפתורים ${expect.buttons.join(',')} · נשלחו: ${got.join(',') || '(אין)'}`);
  }
  if (expect.silent && out.length) fails.push(`מצופה שקט · נשלחו ${out.length} הודעות`);
  if (expect.answered && claimed === false) fails.push('↪ ההודעה הלכה לבוט הלידים הישן, לא לליזי של האקספרס');
  else if (expect.answered && !out.length) fails.push(diva.length ? 'הלקוח נשאר בלי מענה (רק שורה לדיוה)' : 'הלקוח נשאר בלי מענה');
  if (expect.back) {
    const ok = out.some((s) => (expect.back === 'link' ? /divazuc\.com\/express\/questionnaire/.test(s.text ?? '')
      : (s.buttons ?? s.rows ?? s.sections?.flatMap((x) => x.rows) ?? []).some((b) => expect.back.includes(b.id))));
    if (!ok) fails.push(`מצופה חזרה לשלב (${expect.back === 'link' ? 'הקישור לשאלון' : expect.back.join(' / ')}) · נשלח: "${last?.text?.slice(0, 80) ?? '(כלום)'}"`);
  }
  if (expect.booster && !boosterFns.includes(expect.booster)) fails.push(`מצופה רישום בבוסטר (${expect.booster}) · לא נשלח`);
  if (expect.noVoice) { const v = out.find((s) => /להקליט/.test(s.text ?? '')); if (v) fails.push(`לפני התשלום בלי "אפשר לכתוב או להקליט" · נשלח: "${v.text.slice(-60)}"`); }
  if (expect.diva === true && !diva.length) fails.push('מצופה שורה לדיוה · לא נשלחה');
  if (expect.diva === false && diva.length) fails.push(`לא מצופה שורה לדיוה · נשלחה: "${diva[0].text.slice(0, 80)}"`);
  return fails;
}

async function runCase(c) {
  const w = await createWorld({ stage: c.stage ?? 'new', ...(noModel ? { agent: STUB } : {}), ...(c.world ?? {}) });
  const transcript = [];
  const failures = [];
  const offers = [];
  let lastCtx = null; // per step: the button ids Lizi offered last, and whether the customer tapped one of the previous offer
  for (const [i, step] of c.steps.entries()) {
    const s0 = w.sent.length, n0 = w.notes.length, b0 = w.booster.length;
    let move = null, claimed = null;
    if (step.tick) w.tick(step.tick);
    if (step.fail) Object.assign(w.fail, step.fail);
    if (step.stage) w.setStage(step.stage);
    if (step.booster) { move = { booster: step.booster[0] }; await w.boosterEvent(...step.booster); }
    if (step.say !== undefined) { move = { text: step.say }; claimed = await w.say(step.say); }
    if (step.tap) {
      // context: 'old' = a tap on the first message of the chat; 'prev' = on the same message as the tap before (a double tap)
      const ctx = step.context === 'old' ? w.sent[0]?.wa_id : step.context === 'prev' ? lastCtx : w.sent.at(-1)?.wa_id;
      lastCtx = ctx;
      move = { tap: step.tap[1] }; claimed = await w.say(w.msg.tap(...step.tap, { context: ctx ?? null }));
    }
    if (step.row) { move = { tap: step.row[1] }; claimed = await w.say(w.msg.row(...step.row)); }
    if (step.voice) { move = { voice: true }; claimed = await w.say(w.msg.voice()); }
    if (step.image) { move = { image: true }; claimed = await w.say(w.msg.image()); }
    const out = w.sent.slice(s0), diva = w.notes.slice(n0), boosterFns = w.booster.slice(b0).map((b) => b.fn);
    const fails = [];
    if (step.expect?.codes !== undefined && codeCount(w) !== step.expect.codes) fails.push(`מצופים ${step.expect.codes} קודים · נשלחו ${codeCount(w)}`);
    // A step the client agent answers with its own fixed steps (cancel, quota, add-on, close): with the stub only "answered".
    const exp = step.viaAgent && noModel ? { answered: true } : step.expect;
    fails.push(...(await check(exp, { out, diva, claimed, boosterFns })));
    const ids = idsOf(out);
    if (ids) {
      const prev = offers.at(-1);
      const tappedOwn = prev && (step.tap || step.row) && prev.ids.includes((step.tap ?? step.row)[0]);
      // progress = something moved: a code went out, Booster got a call, or the text changed
      const text = out.findLast((s) => s.buttons || s.rows || s.sections)?.text ?? '';
      const moved = out.some((s) => s.kind === 'code') || boosterFns.some((f) => f !== 'lookupLead');
      const same = prev && tappedOwn && !moved && prev.ids.join() === ids.join() && prev.text === text;
      offers.push({ ids, text, repeat: same ? (prev.repeat ?? 0) + 1 : 0 });
      if (same && offers.at(-1).repeat >= 2) fails.push(`לולאה: אותן אפשרויות (${ids.join(' · ')}) חוזרות פעמיים ברצף בלי התקדמות`);
    }
    const nb = step.notBuilt ?? c.notBuilt;
    for (const f of fails) failures.push(`תור ${i + 1}: ${nb ? `[עוד לא נבנה: ${nb}] ` : ''}${f}`);
    transcript.push({ move, claimed, out: out.map(({ kind, text, buttons, code, rows, sections }) => ({ kind, text, buttons: (buttons ?? rows ?? sections?.flatMap((x) => x.rows))?.map((b) => b.title), code })), diva: diva.map((d) => d.text) });
  }
  // a gap only when every failure of the case is a marked gap; one unmarked failure makes it FAIL
  const notBuilt = failures.length > 0 && failures.every((f) => f.includes('[עוד לא נבנה'));
  return { id: c.id, name: c.name, row: c.row ?? null, pass: !failures.length, notBuilt, failures, transcript };
}
const codeCount = (w) => w.sent.filter((s) => s.kind === 'code').length;
// The choice Lizi offered in this step: reply buttons, or the rows of a list.
const idsOf = (out) => {
  const m = out.findLast((s) => s.buttons || s.rows || s.sections);
  return m ? (m.buttons ?? m.rows ?? m.sections.flatMap((x) => x.rows)).map((b) => b.id) : null;
};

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
  console.log(`${r.pass ? 'PASS' : r.notBuilt ? 'GAP ' : 'FAIL'}  ${r.id}  ${r.name}`);
  for (const f of r.failures) console.log(`      - ${f}`);
  if (outbound.length) {
    console.error('ניסיון יציאה החוצה — הסבב נעצר.');
    break;
  }
}
const passed = results.filter((r) => r.pass).length;
const summary = { round, budget, model: !noModel, cases: results.length, passed, notBuilt: results.filter((r) => !r.pass && r.notBuilt).length, ms: Date.now() - started, at: new Date().toISOString(), results };
mkdirSync(path.join(HERE, 'out'), { recursive: true });
writeFileSync(path.join(HERE, 'out', `round-${round}.json`), JSON.stringify(summary, null, 2));
console.log(`\n${passed}/${results.length} עברו (${summary.notBuilt} מהנכשלים: עוד לא נבנה) · ${noModel ? 'בלי מודל · ' : ''}${(summary.ms / 1000).toFixed(1)} שניות · sandbox/out/round-${round}.json`);
if (results.some((r) => r.failures.some((f) => f.startsWith('ניסיון יציאה')))) process.exit(4);
process.exit(passed === results.length ? 0 : 1);
