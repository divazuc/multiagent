// Regenerates lib/client-mode/x2-scripts.js from Diva's exported scripts:
//   node scripts/gen-x2-scripts.mjs "<vault>/חבילות-אקספרס-2-0/2026-12-02-תסריטי-ליזי-ייצוא.md" lib/client-mode/x2-scripts.js
import { readFileSync, writeFileSync } from 'node:fs';
const src = readFileSync(process.argv[2], 'utf8').replace(/\r/g, '');
const part = src.split('## תסריטי השיחה')[1].split('## מחירון התוספות')[0];
const scripts = [];
for (const block of part.split(/\n(?=\*\*\[)/).slice(1)) {
  const m = /^\*\*\[([a-z-]+)\] מתי:\*\* (.+)\n\*\*ליזי עונה:\*\*\n((?:> .*\n?)+)(?:\*\*כפתורים:\*\* (.+))?/.exec(block);
  if (!m) throw new Error('bad block: ' + block.slice(0, 60));
  scripts.push({ id: m[1], when: m[2].trim(), text: m[3].trim().split('\n').map((l) => l.replace(/^> ?/, '')).join('\n'), buttons: m[4] ? m[4].trim().split(' · ') : [] });
}
const out = `// Lizi's conversation scripts for the express clients — Diva's wording, exported
// 02.12.2026 from her editing page (vault: חבילות-אקספרס-2-0/2026-12-02-תסריטי-ליזי-ייצוא.md).
// GENERATED from that export: change the export, not this file by hand.
// Not marked "approved" on the page yet; Diva's changes come later through Booster.
// [placeholders] are filled by code or by the agent from real data, never invented.

export const X2_SCRIPTS = Object.freeze(${JSON.stringify(scripts, null, 2)});

export const scriptOf = (id) => X2_SCRIPTS.find((s) => s.id === id) ?? null;
`;
writeFileSync(process.argv[3], out);
console.log(scripts.length, scripts.map((s) => s.id).join(' '));
