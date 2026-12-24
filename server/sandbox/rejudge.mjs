// Re-judges the book failures of a round already run, with the judge of today (tester.js#judgeFree), without
// running Lizi again: the conversation is rebuilt from the round's transcript (task "ליזי בוחן 4ב", 23.12).
// Only the "fail" verdicts are judged again — a stricter judge only turns a failure into a note, never the reverse.
//
//   node --env-file=.env.local sandbox/rejudge.mjs <round N> [<round M> …]
//
// Rewrites out/round-N.json in place (the old one kept as round-N.before-rejudge.json) and its report.

import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as guard from './guard.js';

guard.install();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out');
const { judgeFree, makeMeter, loadBook, expressRules, withExpressRules } = await import('./tester.js');
const { writeReport } = await import('./report.js');
const book = withExpressRules(loadBook(), await expressRules());
const meter = makeMeter(1);

const said = (m) => (m?.text !== undefined ? m.text : m?.tap ? `[לחיצה: ${m.tap}]` : m?.voice ? `[הקלטה קולית, התמלול: ${m.voice}]`
  : m?.image ? '[תמונה]' : m?.raw ? `[${m.raw}]` : null);

for (const n of process.argv.slice(2)) {
  const file = path.join(OUT, `round-${n}.json`);
  const before = path.join(OUT, `round-${n}.before-rejudge.json`);
  if (!existsSync(before)) copyFileSync(file, before);
  const summary = JSON.parse(readFileSync(before, 'utf8'));
  let changed = 0;
  for (const r of summary.results) {
    for (const j of r.judged ?? []) {
      if (j.verdict !== 'fail') continue;
      const history = [];
      for (const [i, t] of r.transcript.entries()) {
        const c = said(t.move);
        if (c !== null) history.push({ who: 'customer', text: c });
        if (i + 1 === j.step) break;
        for (const o of t.out) if (o.text) history.push({ who: 'lizi', text: o.text });
      }
      const old = j.reason;
      const v = await judgeFree({ caseName: r.name, history, reply: j.reply, book, meter });
      if (v.verdict === 'fail') { Object.assign(j, v); continue; }
      changed++;
      Object.assign(j, v);
      r.failures = r.failures.filter((f) => !f.includes(`לפי ספר ליזי: ${old}`));
      if (v.verdict === 'note') (r.wording ??= []).push({ step: j.step, reply: j.reply, reason: v.reason });
      if (v.verdict === 'no_rule') (r.questions ??= []).push(j);
    }
    r.pass = !r.failures.length;
    r.notBuilt = r.failures.length > 0 && r.failures.every((f) => f.includes('[עוד לא נבנה'));
  }
  summary.passed = summary.results.filter((r) => r.pass).length;
  summary.notBuilt = summary.results.filter((r) => !r.pass && r.notBuilt).length;
  summary.rejudged = { at: new Date().toISOString(), changed, cost: meter.spent };
  writeFileSync(file, JSON.stringify(summary, null, 2));
  writeReport(summary, OUT);
  console.log(`round ${n}: ${changed} failures of the book judged again as a note / pass · ${summary.passed}/${summary.results.length} · $${meter.spent.toFixed(3)}`);
}
