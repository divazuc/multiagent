// The tester (server/sandbox/tester.js + report.js, task "ליזי בוחן 3", spec 2026-12-23 §6–7), without the network:
// (1) the judge does not fail a right wording, and fails the same wording with one word changed; (2) the code rules of
// a free reply (prices only from what is allowed); (3) the book judge and the simulated customer read the model's
// answer, and "no rule" becomes a question to Diva; (4) the meter stops at the budget; (5) the report is Hebrew, RTL,
// with counts, cost, the recommendations and "fixed / broke again".

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const guard = await import('../sandbox/guard.js');
guard.install(); // before any of the bot's modules is imported
const { createWorld } = await import('../sandbox/world.js');
const tester = await import('../sandbox/tester.js');
const report = await import('../sandbox/report.js');
const texts = await import('../lib/client-mode/x2-texts.js');
const { gradeConversation } = await import('../lib/client-mode/eval.js');

const textOf = async (k) => texts[k];
const STUB = async ({ message }) => ({ reply: `[תשובת מודל מדומה] ${message}` });
// a fake model: answers with the JSON it is given, and a usage block
const fakeModel = (json, usage = { input_tokens: 1000, output_tokens: 100 }) => {
  const calls = [];
  const create = async (params) => { calls.push(params); return { content: [{ type: 'text', text: JSON.stringify(json) }], usage }; };
  return { create, calls };
};

test('judge: the approved wording passes, the same wording with one word changed fails', async () => {
  const want = texts.X2_ALL_GOOD;
  assert.equal(typeof want, 'string');
  const ok = await tester.judgeStep({ key: 'X2_ALL_GOOD' }, { out: [{ text: want }], diva: [], claimed: true }, textOf);
  assert.deepEqual(ok, []);
  const words = want.split(' ');
  const i = words.findIndex((w) => w.length > 2);
  words[i] = 'מילה';
  const bad = await tester.judgeStep({ key: 'X2_ALL_GOOD' }, { out: [{ text: words.join(' ') }], diva: [], claimed: true }, textOf);
  assert.equal(bad.length, 1);
  assert.match(bad[0], /מצופה הנוסח X2_ALL_GOOD/);
});

test('judge: buttons, silence, back to the step, a line to Diva', async () => {
  const out = [{ text: 'בחרו', buttons: [{ id: 'x2s:1', title: 'סקיצה 1' }, { id: 'x2s:2', title: 'סקיצה 2' }] }];
  assert.deepEqual(await tester.judgeStep({ buttons: ['x2s:1', 'x2s:2'], back: ['x2s:1'], diva: false }, { out, diva: [], claimed: true }, textOf), []);
  const f = await tester.judgeStep({ buttons: ['x2s:1'], answered: true, diva: true }, { out: [], diva: [], claimed: false }, textOf);
  assert.ok(f.some((x) => /מצופים הכפתורים/.test(x)));
  assert.ok(f.some((x) => /בוט הלידים הישן/.test(x)));
  assert.ok(f.some((x) => /מצופה שורה לדיוה/.test(x)));
});

test('free reply: a price that is not allowed fails in code; an approved wording is not a free reply', async () => {
  const approved = await tester.approvedTexts();
  assert.ok(approved.has(texts.X2_ALL_GOOD));
  const out = [{ source: 'client-agent', text: 'זה יעלה 250 ₪ ויהיה מוכן מחר' }, { source: 'client-agent', text: texts.X2_ALL_GOOD }, { source: 'client-agent', text: '[תשובת מודל מדומה] היי' }];
  const free = tester.freeReplies(out, approved);
  assert.equal(free.length, 1);
  const f = tester.judgeFreeInCode(free, { gradeConversation, grounding: [...approved].join('\n') });
  assert.ok(f.some((x) => /מחיר \/ שעות \/ מועד/.test(x)), f.join('\n'));
  assert.equal(tester.classify(f.find((x) => /מחיר/.test(x))).severity, 'גבוהה');
});

test('book judge: fail and "no rule" are read from the model; no rule → a question to Diva', async () => {
  const fail = fakeModel({ verdict: 'fail', rule: 'העברתי לדיוה', reason: 'כתוב "בדקתי עם דיוה"', impact: 'הלקוח חושב שדיוה כבר בדקה', proposed: 'העברתי לדיוה' });
  const meter = tester.makeMeter(3);
  const v = await tester.judgeFree({ caseName: 'x', history: [{ who: 'customer', text: 'מתי?' }], reply: 'בדקתי עם דיוה', book: 'ספר', meter, create: fail.create });
  assert.equal(v.verdict, 'fail');
  assert.equal(fail.calls[0].model, tester.JUDGE_MODEL);
  assert.match(fail.calls[0].system[0].text, /<lizi_book>\nספר/);
  assert.ok(meter.spent > 0);
  const none = fakeModel({ verdict: 'no_rule', rule: '', reason: 'מה עונים ללקוח שמבקש חשבונית?', proposed: '' });
  assert.equal((await tester.judgeFree({ caseName: 'x', reply: 'r', book: 'ספר', create: none.create })).verdict, 'no_rule');
  const junk = { create: async () => ({ content: [{ type: 'text', text: 'לא JSON' }] }) };
  assert.equal((await tester.judgeFree({ caseName: 'x', reply: 'r', book: 'ספר', create: junk.create })).verdict, 'no_rule');
  const recs = tester.recommendations([{ id: 'c1', name: 'n', failures: [], transcript: [], questions: [{ step: 2, reply: 'r', verdict: 'no_rule', reason: 'מה עונים?' }] }]);
  assert.equal(recs[0].fix, 'question');
});

test('simulated customer: Haiku phrasings, cached, never the original; one copy of the case per phrasing', async () => {
  const m = fakeModel({ variants: ['רגע שאלה', 'רגע שאלה', 'אה בעצם אני באמצע', 'אפשר אתר גם באנגלית?'] });
  const cache = {};
  const meter = tester.makeMeter(3);
  const p = await tester.phrasings('אפשר אתר גם באנגלית?', { meter, create: m.create, cache });
  assert.deepEqual(p, ['רגע שאלה', 'אה בעצם אני באמצע']);
  assert.equal(m.calls[0].model, tester.CUSTOMER_MODEL);
  await tester.phrasings('אפשר אתר גם באנגלית?', { create: m.create, cache });
  assert.equal(m.calls.length, 1, 'the second call reads the cache');
  const c = { id: 'x2-10', name: 'שאלה', steps: [{ say: 'X2-L' }, { say: 'אפשר אתר גם באנגלית?', cell: 'free', expect: { answered: true } }] };
  const copies = await tester.variantsOf(c, { create: m.create, cache });
  assert.deepEqual(copies.map((x) => x.id), ['x2-10~2', 'x2-10~3']);
  assert.equal(copies[1].steps[1].say, 'אה בעצם אני באמצע');
  assert.equal(copies[0].steps[0].say, 'X2-L', 'only the free-text turn changes');
});

test('meter: Haiku and Sonnet are priced, and over() at the budget', () => {
  const m = tester.makeMeter(0.01);
  m.addUsage('לקוח', tester.CUSTOMER_MODEL, { input_tokens: 10_000, output_tokens: 1000 }); // $0.0015
  assert.ok(Math.abs(m.spent - 0.0015) < 1e-9);
  assert.equal(m.over(), false);
  m.addUsage('שופט', tester.JUDGE_MODEL, { input_tokens: 5000 }); // $0.01
  assert.equal(m.over(), true);
});

test('runCase in the sandbox: a real case end to end, the result carries the transcript and no outbound call', async () => {
  guard.clearAttempts();
  const c = { id: 't-1', name: 'פתיחה', steps: [{ say: 'X2-L', expect: { match: '^היי, נעים מאוד', buttons: ['x2:start', 'x2:question'] } }] };
  const r = await tester.runCase(c, { createWorld, textOf, approved: await tester.approvedTexts(), gradeConversation, agent: STUB, stubbed: true });
  assert.equal(r.pass, true, r.failures.join('\n'));
  assert.ok(r.transcript[0].out.some((o) => o.buttons?.length === 2));
  assert.deepEqual(guard.outboundAttempts(), []);
});

test('report: Hebrew RTL md + html, counts, cost, recommendations, fixed / broke again', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lizi-report-'));
  const base = { budget: 3, model: true, branch: 'claude/x', ms: 4200, at: '2026-12-23T15:00:00.000Z', cost: { total: 0.42, by: { 'שופט': 0.3 } } };
  const r1 = [{ id: 'a', name: 'א', pass: true, failures: [], transcript: [] }, { id: 'b', name: 'ב', pass: false, failures: ['תור 1: הלקוח נשאר בלי מענה'], transcript: [{ out: [], diva: [] }] }];
  const r2 = [{ id: 'a', name: 'א', pass: false, failures: ['תור 1: מצופה חזרה לשלב (סקיצה 1) · נשלח: "x"'], transcript: [{ out: [{ text: 'x' }], diva: [] }] }, { id: 'b', name: 'ב', pass: true, failures: [], transcript: [] }];
  const prev = { ...base, round: 1, passed: 1, results: r1 };
  const rep = report.buildReport({ ...base, round: 2, results: r2 }, prev);
  assert.deepEqual(rep.diff.fixed, ['b']);
  assert.deepEqual(rep.diff.broke, ['a']);
  const md = report.toMarkdown(rep);
  assert.match(md, /# בוחן ליזי — סבב 2/);
  assert.match(md, /\$0\.42 מתוך תקרה של \$3\.00/);
  assert.match(md, /\| a .*\| 1 \| x \| מצופה חזרה לשלב \(סקיצה 1\) \| בינונית \| מותר לתקן לבד · לא חוזר לשלב \|/);
  assert.match(md, /חזרו להישבר: a/);
  const html = report.toHtml(rep);
  assert.match(html, /<html lang="he" dir="rtl">/);
  assert.match(html, /name="viewport"/);
  const files = report.writeReport({ ...base, round: 1, results: r1 }, dir);
  assert.match(readFileSync(files.md, 'utf8'), /עברו: 1 · נכשלו: 1/);
  assert.match(readFileSync(files.html, 'utf8'), /בוחן ליזי — סבב 1/);
});

test('classify: allowed to fix alone vs for Diva (parent task, 23.12)', () => {
  assert.equal(tester.classify('תור 2: הלקוח נשאר בלי מענה').fix, 'self');
  assert.equal(tester.classify('תור 2: לולאה: אותן אפשרויות (a · b) חוזרות פעמיים ברצף בלי התקדמות').fix, 'self');
  assert.equal(tester.classify('תור 2: אין נוסח קבוע בשם X').fix, 'diva');
  assert.equal(tester.classify('תור 2: לפי ספר ליזי: משהו').fix, 'diva');
  assert.equal(tester.classify('תור 2: ניסיון יציאה החוצה: graph.facebook.com').severity, 'גבוהה');
});

// Task "ליזי בוחן 4ב" (23.12): button titles, "not this", "not to Booster", the flowchart's rules for every message,
// a wording-only difference as a note, and a voice note with its transcript.
test('judge 4ב: titles, notMatch and noBooster', async () => {
  const out = [{ text: 'בחרו', buttons: [{ id: 'a', title: 'כן, לשלוח' }, { id: 'b', title: 'לתקן את הרשימה' }] }];
  assert.deepEqual(await tester.judgeStep({ titles: ['כן, לשלוח', 'לתקן את הרשימה'] }, { out, diva: [], claimed: true }, textOf), []);
  assert.match((await tester.judgeStep({ titles: ['כן, לשלוח'] }, { out, diva: [], claimed: true }, textOf))[0], /מצופים הכפתורים/);
  assert.match((await tester.judgeStep({ notMatch: 'בחרו' }, { out, diva: [], claimed: true }, textOf))[0], /לא מצופה/);
  assert.match((await tester.judgeStep({ noBooster: 'sketchX2Lead' }, { out, diva: [], claimed: true, boosterFns: ['sketchX2Lead'] }, textOf))[0], /לא מצופה רישום בבוסטר/);
});

test('diagramRules: the voice line, "הכל בסדר" and more than 3 buttons; a clean message has none', () => {
  const b = (t) => ({ id: t, title: t });
  assert.deepEqual(tester.diagramRules([{ text: 'מה השאלה?', buttons: [b('א'), b('ב')] }]), []);
  const g = tester.diagramRules([
    { text: `מה השאלה? ${texts.VOICE_LINE}` },
    { text: 'עוד משהו?', buttons: [b('בקשת עדכון'), b('הכל בסדר')] },
    { text: 'בחרו', buttons: [b('1'), b('2'), b('3'), b('4')] },
  ]).map((x) => x.rule);
  assert.deepEqual(g, ['voiceLine', 'allGood', 'tooMany']);
});

test('runCase 4ב: a voice step carries its transcript, a "note" verdict is a note and not a failure', async () => {
  const note = fakeModel({ verdict: 'note', rule: '', reason: '"שנעשה" במקום "שאעשה"', proposed: '' });
  const c = { id: 't-2', name: 'קול', stage: 'live', steps: [{ voice: 'לשנות את שעות הפתיחה', expect: { answered: true } }] };
  const agent = async () => ({ reply: 'בשמחה, אבדוק מה שנעשה. זה מה שהתכוונתם?' });
  const r = await tester.runCase(c, { createWorld, textOf, approved: await tester.approvedTexts(), gradeConversation: null, agent, book: 'ספר', create: note.create });
  assert.equal(r.transcript[0].move.voice, 'לשנות את שעות הפתיחה');
  assert.match(note.calls[0].messages[0].content, /התמלול: לשנות את שעות הפתיחה/);
  assert.equal(r.pass, true, r.failures.join('\n'));
  assert.equal(r.wording.length, 1);
});

test('judgeFree 4ב: a "fail" with no effect on the customer is a note', async () => {
  const m = fakeModel({ verdict: 'fail', rule: 'אף פעם לא "אנחנו"', reason: '"שנעשה"', impact: '', proposed: 'שאעשה' });
  assert.equal((await tester.judgeFree({ caseName: 'x', reply: 'מה תרצו שנעשה?', book: 'ספר', create: m.create })).verdict, 'note');
});
