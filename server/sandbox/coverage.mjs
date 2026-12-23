// Do the express cases cover the mapping? (task "ליזי בוחן 2", 23.12)
//
//   node sandbox/coverage.mjs
//
// Fails (exit 1) when a button id of the mapping §3 (x2-catalog.js BUTTONS) is not tapped in any case, when a row
// of the table §5 (ROWS) has no case, or when a cell of the table (row × message type, not "—") has no step.
// A case names its row (row: 'filling'); a step names its cell's column (cell: 'voice'). Nothing runs: the cases
// are only read, so this costs nothing and needs no model.

import { readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { BUTTONS, ROWS, COLS } from './x2-catalog.js';

export async function coverage(dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cases')) {
  const files = readdirSync(dir).filter((f) => /^x2-.*\.js$/.test(f)).sort();
  const cases = [];
  for (const f of files) cases.push(...(await import(pathToFileURL(path.join(dir, f)).href)).default);

  const tapped = new Set();
  const rows = new Set();
  const cells = new Set();
  const problems = [];
  const ids = new Set();
  for (const c of cases) {
    if (ids.has(c.id)) problems.push(`מקרה כפול: ${c.id}`);
    ids.add(c.id);
    if (c.row && !ROWS[c.row]) problems.push(`${c.id}: שורה לא מוכרת "${c.row}"`);
    if (c.row) rows.add(c.row);
    for (const s of c.steps) {
      const tap = s.tap ?? s.row;
      if (tap) tapped.add(tap[0]);
      if (s.cell && !COLS[s.cell]) problems.push(`${c.id}: עמודה לא מוכרת "${s.cell}"`);
      if (s.cell && c.row) cells.add(`${c.row}:${s.cell}`);
    }
  }
  const missingButtons = Object.keys(BUTTONS).filter((id) => !tapped.has(id));
  const missingRows = Object.keys(ROWS).filter((r) => !rows.has(r));
  const missingCells = [];
  for (const [r, def] of Object.entries(ROWS)) {
    for (const col of Object.keys(COLS)) if (!def.none.includes(col) && !cells.has(`${r}:${col}`)) missingCells.push(`${r}:${col}`);
  }
  const unknownTaps = [...tapped].filter((id) => !BUTTONS[id]);
  return { cases: cases.length, files: files.length, missingButtons, missingRows, missingCells, unknownTaps, problems };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await coverage();
  const total = Object.keys(BUTTONS).length;
  const cellTotal = Object.values(ROWS).reduce((n, d) => n + Object.keys(COLS).length - d.none.length, 0);
  console.log(`${r.cases} מקרים ב-${r.files} קבצים`);
  console.log(`כפתורים: ${total - r.missingButtons.length}/${total}${r.missingButtons.length ? ` · חסרים: ${r.missingButtons.join(', ')}` : ''}`);
  console.log(`שורות בטבלה: ${Object.keys(ROWS).length - r.missingRows.length}/${Object.keys(ROWS).length}${r.missingRows.length ? ` · חסרות: ${r.missingRows.join(', ')}` : ''}`);
  console.log(`תאים בטבלה: ${cellTotal - r.missingCells.length}/${cellTotal}${r.missingCells.length ? ` · חסרים: ${r.missingCells.join(', ')}` : ''}`);
  if (r.unknownTaps.length) console.log(`כפתורים שאינם במיפוי (לבדוק): ${r.unknownTaps.join(', ')}`);
  for (const p of r.problems) console.log(`- ${p}`);
  const bad = r.missingButtons.length || r.missingRows.length || r.missingCells.length || r.problems.length;
  console.log(bad ? 'FAIL' : 'PASS');
  process.exit(bad ? 1 : 0);
}
