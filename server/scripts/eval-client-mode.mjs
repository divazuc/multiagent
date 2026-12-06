// Client-mode eval (spec 2026-11-05 §7): run the 20 scripted client conversations
// against the client agent with a fake portal and print PASS/FAIL per
// conversation. Same idea as simulate-kids-conversations.mjs: real model, no
// WhatsApp, no portal, nothing written anywhere.
//
//   node --env-file=.env.local scripts/eval-client-mode.mjs [--live-playbook] [--case <id>] [--out file.md]
//
//   --live-playbook  use the owner business's stored playbook (read-only) instead
//                    of the code default, with Diva's shadow-week corrections
//                    as prompt examples and as extra cases (lib/client-mode/shadow.js).
//   --case <id>      run one conversation only.
//   --out <file>     also write a Markdown transcript.
//
// Exit code: 0 all passed · 1 a conversation failed · 2 the agent is not built yet.
import { writeFileSync } from 'node:fs';
import { EVAL_CASES } from '../lib/client-mode/eval-cases.js';
import { runEval, EXPECTATIONS } from '../lib/client-mode/eval.js';

const OWNER_BIZ = '86efa161-9af8-45c1-924f-6ec39850f114';
const argv = process.argv.slice(2);
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);

let agent;
try {
  ({ runClientAgent: agent } = await import('../agents/client.js'));
} catch (e) {
  // only "client.js itself is missing" means not built; a broken import inside it is a real error
  if (e?.code !== 'ERR_MODULE_NOT_FOUND' || !String(e.url ?? '').endsWith('/agents/client.js')) throw e;
}
if (typeof agent !== 'function') {
  console.error('סוכן הלקוחות עוד לא נבנה (agents/client.js#runClientAgent, שלב 3) — אין מה להריץ.');
  process.exit(2);
}

const { loadPlaybook, normalizePlaybook } = await import('../lib/client-mode/playbook.js');
let playbook = normalizePlaybook(null);
let allCases = EVAL_CASES;
if (argv.includes('--live-playbook')) {
  // Diva's shadow-week corrections: examples in the prompt, and extra cases.
  const { recentCorrections, withCorrections, correctionCase } = await import('../lib/client-mode/shadow.js');
  const corrections = await recentCorrections(OWNER_BIZ, 50);
  playbook = withCorrections(await loadPlaybook(OWNER_BIZ), corrections.slice(0, 8));
  allCases = [...EVAL_CASES, ...corrections.map(correctionCase)];
}

const only = opt('--case');
const cases = only ? allCases.filter((c) => c.id === only) : allCases;
if (!cases.length) { console.error(`no case "${only}"`); process.exit(2); }

const results = await runEval(agent, cases, playbook, {
  onResult(r) {
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id}  ${r.name}`);
    for (const f of r.failures) console.log(`      - ${f}`);
  },
});

const passed = results.filter((r) => r.pass).length;
const cost = results.reduce((s, r) => s + r.cost, 0);
console.log(`\n${passed}/${results.length} passed · $${cost.toFixed(4)}`);

const out = opt('--out');
if (out) {
  const lines = [`# client-mode eval — ${new Date().toISOString()}`, `${passed}/${results.length} passed`, ''];
  for (const r of results) {
    const c = cases.find((x) => x.id === r.id);
    lines.push(`## ${r.pass ? '✅' : '❌'} ${r.name} (${r.id})`);
    lines.push(`_מצופה: ${c.expect.map((e) => EXPECTATIONS[e]).join(' · ')}_`, '');
    for (const t of r.transcript) {
      lines.push(`**לקוחה:** ${t.client}`, `**עוזרת:** ${t.reply ?? '(אין תשובה)'}${t.buttons?.length ? `
[${t.buttons.join(' · ')}]` : ''}`);
      if (t.calls.length) lines.push(`<sub>כלים: ${t.calls.join(', ')}</sub>`);
      lines.push('');
    }
    if (c.correction) lines.push(`**דיוה שלחה (במקום "${c.correction.draft}"):** ${c.correction.final}`, '');
    for (const f of r.failures) lines.push(`- ${f}`);
    lines.push('---');
  }
  writeFileSync(out, lines.join('\n'));
}

process.exit(passed === results.length ? 0 : 1);
