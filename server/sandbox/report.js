// The round report (spec 2026-12-23 §6, task "ליזי בוחן 3"): sandbox/out/round-N.md and round-N.html, in Hebrew.
// Numbers, time and cost · what changed since the round before (fixed / broke again) · the case table · the
// recommendations (case, what Lizi said, what is proposed, severity, fix alone on the branch or for Diva) ·
// the questions to Diva (no rule in the book).

import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { recommendations } from './tester.js';

const FIX = { self: 'מותר לתקן לבד', diva: 'לאישור דיוה', question: 'שאלה לדיוה' };
const status = (r) => (r.skipped ? 'לא רץ' : r.pass ? 'עבר' : r.notBuilt ? 'עוד לא נבנה' : 'נכשל');
const usd = (n) => `$${(n ?? 0).toFixed(2)}`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const short = (s, n = 140) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t; };

// What moved since the round before: fixed = failed then, passes now; broke = passed then, fails now.
export function compare(prev, results) {
  if (!prev?.results) return null;
  const was = new Map(prev.results.map((r) => [r.id, r]));
  const fixed = [], broke = [];
  for (const r of results) {
    const p = was.get(r.id);
    if (!p || r.skipped || p.skipped) continue;
    if (!p.pass && r.pass) fixed.push(r.id);
    if (p.pass && !r.pass) broke.push(r.id);
  }
  return { round: prev.round, passedBefore: prev.passed, fixed, broke };
}

export function buildReport(summary, prev = null) {
  const res = summary.results;
  const run = res.filter((r) => !r.skipped);
  const count = (st) => res.filter((r) => status(r) === st).length;
  const recs = recommendations(res);
  const diff = compare(prev, res);
  const questions = recs.filter((r) => r.fix === 'question');
  const fixes = recs.filter((r) => r.fix !== 'question');
  const n = {
    cases: res.length, run: run.length, passed: count('עבר'), failed: count('נכשל'), gaps: count('עוד לא נבנה'), skipped: count('לא רץ'),
    variants: res.filter((r) => r.variantOf).length, judged: run.reduce((a, r) => a + (r.judged?.filter((j) => j.verdict !== 'skipped').length ?? 0), 0),
    self: fixes.filter((r) => r.fix === 'self').length, diva: fixes.filter((r) => r.fix === 'diva').length, questions: questions.length,
  };
  return { n, recs: fixes, questions, diff, summary };
}

export function toMarkdown({ n, recs, questions, diff, summary }) {
  const L = [];
  L.push(`# בוחן ליזי — סבב ${summary.round}`, '');
  L.push(`${summary.at.slice(0, 16).replace('T', ' ')} · ענף \`${summary.branch ?? '?'}\` · ${summary.model ? 'עם המודל' : 'בלי מודל (תשובות הסוכן מדומות)'}`, '');
  L.push('## במספרים', '');
  L.push(`- מקרים: ${n.cases} (מתוכם ${n.variants} ניסוחים של הלקוח המדומה)`);
  L.push(`- עברו: ${n.passed} · נכשלו: ${n.failed} · עוד לא נבנה: ${n.gaps}${n.skipped ? ` · לא רצו (תקרת עלות): ${n.skipped}` : ''}`);
  L.push(`- תשובות חופשיות שנשפטו מול ספר ליזי: ${n.judged}`);
  L.push(`- זמן: ${(summary.ms / 1000).toFixed(1)} שניות`);
  L.push(`- עלות: ${usd(summary.cost?.total)} מתוך תקרה של ${usd(summary.budget)}${Object.keys(summary.cost?.by ?? {}).length ? ` (${Object.entries(summary.cost.by).map(([k, v]) => `${k} ${usd(v)}`).join(' · ')})` : ''}`);
  L.push(`- המלצות: ${n.self} מותר לתקן לבד · ${n.diva} לאישור דיוה · ${n.questions} שאלות לדיוה`, '');
  if (diff) {
    L.push(`## מול סבב ${diff.round}`, '');
    L.push(`- עברו אז ${diff.passedBefore}, עכשיו ${n.passed}`);
    L.push(`- תוקנו: ${diff.fixed.join(', ') || 'אין'}`);
    L.push(`- חזרו להישבר: ${diff.broke.join(', ') || 'אין'}`, '');
  }
  L.push('## המלצות', '');
  if (!recs.length) L.push('אין.', '');
  else {
    L.push('| מקרה | תור | מה ליזי ענתה | מה מוצע | חומרה | מי מתקן |', '|---|---|---|---|---|---|');
    for (const r of recs) L.push(`| ${r.case} ${cell(short(r.name, 60))} | ${r.step} | ${cell(short(r.said))} | ${cell(short(r.proposed, 180))}${r.notBuilt ? ` (עוד לא נבנה: ${cell(r.notBuilt)})` : ''} | ${r.severity} | ${FIX[r.fix]} · ${r.kind} |`);
    L.push('');
  }
  if (questions.length) {
    L.push('## שאלות לדיוה (אין כלל בספר)', '');
    for (const q of questions) L.push(`- ${q.case}, תור ${q.step}: ${q.proposed} · ליזי ענתה: "${short(q.said)}"`);
    L.push('');
  }
  L.push('## כל המקרים', '', '| מקרה | שם | תוצאה | הכישלון הראשון |', '|---|---|---|---|');
  for (const r of summary.results) L.push(`| ${r.id} | ${cell(r.name)} | ${status(r)} | ${cell(short(r.failures?.[0] ?? '', 160))} |`);
  L.push('', '> החיבור בקובץ הראשי של השרת (סדר הבדיקות לפני השער) לא נבדק בסביבה הזו. כשל שנובע מהמסד המדומה מסומן "לבדוק" ולא מתוקן לבד.');
  return L.join('\n');
}

export function toHtml({ n, recs, questions, diff, summary }) {
  const badge = (st) => `<span class="b ${{ 'עבר': 'ok', 'נכשל': 'bad', 'עוד לא נבנה': 'gap', 'לא רץ': 'skip' }[st]}">${st}</span>`;
  const sev = (s) => `<span class="b ${{ 'גבוהה': 'bad', 'בינונית': 'gap', 'נמוכה': 'skip' }[s]}">${s}</span>`;
  const rows = recs.map((r) => `<tr><td><b>${esc(r.case)}</b><br><small>${esc(short(r.name, 80))}</small></td><td>${r.step}</td><td>${esc(short(r.said, 220))}</td><td>${esc(short(r.proposed, 260))}${r.notBuilt ? `<br><small>עוד לא נבנה: ${esc(r.notBuilt)}</small>` : ''}</td><td>${sev(r.severity)}</td><td>${FIX[r.fix]}<br><small>${esc(r.kind)}</small></td></tr>`).join('');
  const cases = summary.results.map((r) => `<details><summary>${badge(status(r))} <b>${esc(r.id)}</b> ${esc(r.name)}</summary>${r.failures?.length ? `<ul>${r.failures.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}${(r.transcript ?? []).map((t) => `<div class="turn">${t.move ? `<div class="me">${esc(t.move.text ?? (t.move.tap ? `[${t.move.tap}]` : t.move.voice ? '[הקלטה]' : t.move.image ? '[תמונה]' : `[בוסטר: ${t.move.booster}]`))}</div>` : ''}${t.out.map((o) => `<div class="lz">${esc(o.text ?? (o.code ? `קוד ${o.code}` : o.kind))}${o.buttons?.length ? `<div class="bt">${o.buttons.map((b) => `<span>${esc(b)}</span>`).join('')}</div>` : ''}</div>`).join('')}${t.diva.map((d) => `<div class="dv">לדיוה: ${esc(short(d, 200))}</div>`).join('')}</div>`).join('')}</details>`).join('');
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>בוחן ליזי — סבב ${summary.round}</title><style>
body{font-family:system-ui,-apple-system,"Segoe UI",Arial,sans-serif;margin:0;padding:16px;background:#f6f7f9;color:#1d2430;line-height:1.5}
h1{font-size:22px;margin:0 0 4px}h2{font-size:18px;margin:24px 0 8px}.meta{color:#5b6472;font-size:14px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}.card{background:#fff;border-radius:10px;padding:10px;box-shadow:0 1px 2px #0001}.card b{display:block;font-size:22px}
table{width:100%;border-collapse:collapse;background:#fff;font-size:14px}td,th{border-bottom:1px solid #e3e6ea;padding:6px;text-align:right;vertical-align:top}.wrap{overflow-x:auto}
.b{display:inline-block;border-radius:8px;padding:0 6px;font-size:12px}.ok{background:#d9f5e1;color:#126b2f}.bad{background:#fde0e0;color:#9b1c1c}.gap{background:#fff1cc;color:#7a5200}.skip{background:#eceef1;color:#4a5260}
details{background:#fff;border-radius:8px;margin:6px 0;padding:6px 10px}summary{cursor:pointer}.turn{margin:6px 0}
.me{background:#d9fdd3;margin-right:auto;margin-left:0;max-width:80%;border-radius:8px;padding:4px 8px;width:fit-content}.lz{background:#fff;border:1px solid #e3e6ea;max-width:80%;border-radius:8px;padding:4px 8px;margin:3px 0;white-space:pre-wrap;width:fit-content}
.bt span{display:inline-block;border:1px solid #6b8afd;color:#2747c9;border-radius:6px;padding:0 6px;margin:3px 0 0 4px;font-size:13px}.dv{color:#7a5200;font-size:13px}
</style></head><body>
<h1>בוחן ליזי — סבב ${summary.round}</h1><div class="meta">${esc(summary.at.slice(0, 16).replace('T', ' '))} · ענף ${esc(summary.branch ?? '?')} · ${summary.model ? 'עם המודל' : 'בלי מודל'}</div>
<h2>במספרים</h2><div class="cards">
<div class="card"><b>${n.passed}/${n.cases}</b>עברו</div><div class="card"><b>${n.failed}</b>נכשלו</div><div class="card"><b>${n.gaps}</b>עוד לא נבנה</div>
<div class="card"><b>${(summary.ms / 1000).toFixed(0)} שנ׳</b>זמן</div><div class="card"><b>${usd(summary.cost?.total)}</b>עלות (תקרה ${usd(summary.budget)})</div>
<div class="card"><b>${n.self} · ${n.diva} · ${n.questions}</b>לתקן לבד · לדיוה · שאלות</div></div>
${diff ? `<h2>מול סבב ${diff.round}</h2><p>עברו אז ${diff.passedBefore}, עכשיו ${n.passed}. תוקנו: ${esc(diff.fixed.join(', ') || 'אין')}. חזרו להישבר: ${esc(diff.broke.join(', ') || 'אין')}.</p>` : ''}
<h2>המלצות</h2>${recs.length ? `<div class="wrap"><table><tr><th>מקרה</th><th>תור</th><th>מה ליזי ענתה</th><th>מה מוצע</th><th>חומרה</th><th>מי מתקן</th></tr>${rows}</table></div>` : '<p>אין.</p>'}
${questions.length ? `<h2>שאלות לדיוה</h2><ul>${questions.map((q) => `<li><b>${esc(q.case)}</b>, תור ${q.step}: ${esc(q.proposed)}<br><small>ליזי ענתה: ${esc(short(q.said))}</small></li>`).join('')}</ul>` : ''}
<h2>כל המקרים</h2>${cases}
<p class="meta">החיבור בקובץ הראשי של השרת לא נבדק בסביבה הזו.</p></body></html>`;
}

// writeReport(summary, outDir) → { md, html } paths. Reads round-(N-1).json for "fixed / broke again".
export function writeReport(summary, outDir) {
  const prevFile = path.join(outDir, `round-${summary.round - 1}.json`);
  let prev = null;
  if (summary.round > 1 && existsSync(prevFile)) { try { prev = JSON.parse(readFileSync(prevFile, 'utf8')); } catch { prev = null; } }
  const rep = buildReport(summary, prev);
  const md = path.join(outDir, `round-${summary.round}.md`), html = path.join(outDir, `round-${summary.round}.html`);
  writeFileSync(md, toMarkdown(rep));
  writeFileSync(html, toHtml(rep));
  return { md, html, n: rep.n };
}
