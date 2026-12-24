// Uploads one tester round to the WA Studio tab "בוחן ליזי" (task 0609e34d):
//
//   node --env-file=.env.local sandbox/upload.mjs [--round N]     (default: the newest sandbox/out/round-N.json)
//
// A separate process on purpose: run.mjs runs behind the guard (no real secret, every host but Anthropic blocked),
// and this one needs the real database. It only writes one lizi_test_runs row — it sends nothing to anyone.
// The tables come from wa-studio/docs/sql/2026-12-23-lizi-tester.sql; until that file is run, it says so and exits 0.

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runRow, tableMissing } from '../lib/lizi-tester.js';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
const argv = process.argv.slice(2);
let round = argv.includes('--round') ? Number(argv[argv.indexOf('--round') + 1]) : null;
if (!round) {
  const nums = existsSync(OUT) ? readdirSync(OUT).map((f) => Number(f.match(/^round-(\d+)\.json$/)?.[1])).filter(Boolean) : [];
  round = nums.length ? Math.max(...nums) : null;
}
const file = round ? path.join(OUT, `round-${round}.json`) : null;
if (!file || !existsSync(file)) { console.error('אין סבב להעלות (sandbox/out/round-N.json).'); process.exit(2); }

const { supabase } = await import('../lib/supabase.js');
const probe = await supabase.from('lizi_test_runs').select('id').limit(1);
if (probe.error) {
  if (tableMissing(probe.error)) { console.log('הטבלאות של הבוחן עוד לא קיימות (wa-studio/docs/sql/2026-12-23-lizi-tester.sql) — לא הועלה כלום.'); process.exit(0); }
  console.error(`העלאה נכשלה: ${probe.error.message}`); process.exit(1);
}
const row = runRow(JSON.parse(readFileSync(file, 'utf8')));
const { data, error } = await supabase.from('lizi_test_runs').insert(row).select('id').maybeSingle();
if (error) { console.error(`העלאה נכשלה: ${error.message}`); process.exit(1); }
console.log(`סבב ${row.round} הועלה למסך "בוחן ליזי" (${row.passed}/${row.cases} עברו) · ${data.id}`);
