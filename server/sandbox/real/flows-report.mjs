// Merges the button cells, the input runs and the sequences into out/flows.json (+ a short summary on stdout) for the fix subtask.
import fs from 'node:fs';
import path from 'node:path';
import { OUT } from './kit-lite.mjs';
const read = (d, files) => files.flatMap((f) => { try { return JSON.parse(fs.readFileSync(path.join(OUT, d, f))).steps; } catch { return []; } });
const bf = ['p1', 'p-sr', 'p-a', 'p-b', 'p-c', 'p-d', 'p-e', 'p-f', 'p-sr2'].map((x) => `${x}.json`);
const dedupe = new Map();
for (const s of read('buttons', bf)) if (s.cell) dedupe.set(`${s.cell.status}|${s.cell.portal}|${s.cell.id}`, s); // later parts replace earlier
const buttons = [...dedupe.values()].filter((s) => s.cell.id);
const inputs = read('inputs', ['i-1.json', 'i-2.json']).filter((s) => s.name.startsWith('  └'));
const seqs = read('seqs', ['s-1.json', 's-2.json']);
const bad = (a) => a.filter((s) => s.problems.length);
const harness = (s) => s.problems.some((p) => /^HARNESS|model loop failed|529|overloaded/.test(p)) && s.problems.every((p) => /^HARNESS|שגיאה בלוג|model loop|529/.test(p));
const out = { at: new Date().toISOString(), counts: { buttons: buttons.length, buttonsFail: bad(buttons).length, inputs: inputs.length, inputsFail: bad(inputs).length, seqs: seqs.length, seqsFail: bad(seqs).length }, buttons, inputs, seqs };
fs.writeFileSync(path.join(OUT, 'flows.json'), JSON.stringify(out, null, 2));
console.info(JSON.stringify(out.counts));
const g = {};
for (const s of bad(buttons)) for (const p of s.problems) { const k = p.replace(/"[^"]*"/g, '"…"').slice(0, 70); (g[k] ??= new Set()).add(s.cell.id); }
for (const [k, v] of Object.entries(g)) console.info(v.size, k);
