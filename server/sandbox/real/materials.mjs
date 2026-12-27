// Materials during the sketches, up to the fix task, on the real environment (task a1b71767, part 3 of b4a6dc92), and the
// update request collected (x2-collect.js) in the stages before the site is live: 3 (x2_sketching, x2_sketch_review),
// 4 (x2_sketches_sent before a choice and after it, x2_revisions), 5 (x2_building) and a cancelled subscription.
// Per step: the exact text to the client, Booster's lead_materials / revision rounds / tasks (and which task took each
// material), the portal's requests, what reached Diva, and the reply time. The quiet windows are the real ones.
// Fixes nothing; records.
//
//   node sandbox/real/materials.mjs [--cases sketching,review,…] [--out materials]   → out/<out>.json + .md (written after
//   every case), exit 1 on a failed check
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LIZI_CODE, URLS } from './config.mjs';
import { lizi, sb, q, d1, seedLead, syncPortal, clearSeed, resetMemory, OUT, unhandled } from './kit.mjs';

const code = (p) => import(pathToFileURL(path.join(LIZI_CODE, 'lib', p)).href);
(await code('client-mode/handler.js'))._setDepsForTest({}); // the real quiet windows (kit.mjs set 1.5 s)
const T = await code('client-mode/x2-texts.js');
const SK = await code('client-mode/x2-sketch.js');

const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const only = flag('cases')?.split(',');
const outName = flag('out') ?? (only ? `materials-${only.join('-')}` : 'materials');
const LIMIT = { update: 7000, media: 32000, tap: 2500 };
const BIZ = 'PWTEST lizi-real עסק';
const retry = (fn) => fn().catch((e) => (/fetch failed/.test(e.message) ? new Promise((r) => setTimeout(r, 1000)).then(fn) : Promise.reject(e)));

let leadId = null, projectId = null;
const setLead = (f) => retry(() => sb.update('leads', `id=eq.${leadId}`, f));
const round = () => retry(() => syncPortal({ leadIds: [leadId] }));
const EMPTY = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and n_live_tup=0 and relname not in ('businesses','business_profiles');`);

// A paid express client as Diva's live one (REAL_LEAD_SHAPE=live), at `status`; the sketches due tomorrow (not late).
async function scene(status, fields = {}) {
  await clearSeed();
  if (EMPTY) lizi.psql(`truncate ${EMPTY} cascade;`);
  const r = await seedLead({ status, paid: 'auto', business: BIZ, shape: 'live', sync: false });
  leadId = r.leadId;
  projectId = (await retry(() => sb.select('leads', `select=project_id&id=eq.${leadId}`)))[0]?.project_id;
  if (!projectId) throw new Error('scene: no project (REAL_LEAD_SHAPE=live?)');
  await setLead({ sketch_due_at: new Date(Date.now() + 864e5).toISOString(), ...fields });
  if (['x2_sketches_sent', 'x2_revisions', 'x2_building', 'x2_cancelled'].includes(status)) await sketches();
  await round();
  await resetMemory();
}
// The two sketch rows the sketch site opens (x2-sketch-site.ts openSketchRows), as in path.mjs.
async function sketches() {
  const had = await retry(() => sb.select('deliverables', `select=id,sort_order&lead_id=eq.${leadId}&kind=eq.sketch`));
  if (had.length) return had;
  const out = [];
  for (const n of [1, 2]) out.push(await retry(() => sb.insert('deliverables', { lead_id: leadId, kind: 'sketch', title: `סקיצה ${n}`, url: `http://127.0.0.1:3099/variation-${n}`, sort_order: n, visible: true })));
  return out;
}
const action = async (name, body = {}) => {
  const r = await fetch(`${URLS.booster}/api/lead-actions/${leadId}/x2`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: name, portal_url: URLS.portal, ...body }), signal: AbortSignal.timeout(90000) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

// ── what the three DBs hold ──────────────────────────────────────────────────────────────────────────────────────────
async function boosterNow() {
  const [lead] = await retry(() => sb.select('leads', `select=status,x2_chosen_sketch_id,x2_sketch_approved_at,revision_rounds_used&id=eq.${leadId}`));
  const mats = await retry(() => sb.select('lead_materials', `select=id,kind,text,message_id,task_id&lead_id=eq.${leadId}&order=created_at`));
  const tasks = await retry(() => sb.select('tasks', `select=id,name,source,status,agent_status,notes&project_id=eq.${projectId}&order=created_at`));
  const rounds = await retry(() => sb.select('revision_sessions', `select=round_no,status&lead_id=eq.${leadId}&order=round_no`));
  return {
    status: lead?.status, chosen: !!lead?.x2_chosen_sketch_id, approved: !!lead?.x2_sketch_approved_at, roundsUsed: lead?.revision_rounds_used ?? 0,
    materials: mats.map((m) => ({ kind: m.kind, text: String(m.text ?? '').slice(0, 80), task: m.task_id })),
    tasks: tasks.map((t) => ({ id: t.id, name: t.name, source: t.source, agent: t.agent_status, notes: t.notes ?? '' })),
    rounds: rounds.map((r) => r.round_no),
  };
}
const portalRequests = () => Number(d1('SELECT count(*) AS n FROM requests')[0]?.n ?? 0);

// ── one step ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const steps = [];
let current = '';
const view = (r) => ({
  wa: r.wa.filter((w) => w.method === 'POST').map((w) => ({ text: lizi.waText(w), buttons: lizi.waButtons(w).map((b) => b.id) })),
  tg: r.tg.map((x) => String(x.body?.text ?? '')),
  boosterCalls: r.bo.map((b) => `${b.method} ${b.path.split('?')[0]} ${b.status}`),
  portalCalls: r.po.map((p) => `${p.method} ${p.path.split('?')[0]} ${p.status}`),
  errors: lizi.errors(r.logs).map((l) => l.slice(0, 200)),
});
const toDiva = (s) => s.tg.length > 0 || s.boosterCalls.some((b) => /\/api\/bot\/(notify|x2\/question)\S* 2/.test(b));

async function record(name, kind, fn, checks = []) {
  const t0 = Date.now();
  let r;
  try { r = await fn(); } catch (e) { r = { wa: [], tg: [], po: [], bo: [], logs: [], harness: e.message }; }
  const s = view(r);
  if (r.harness) s.errors.push(`harness: ${r.harness}`);
  s.ms = r.firstMs ?? (s.wa.length || s.tg.length ? Date.now() - t0 : null);
  s.after = { booster: await boosterNow(), portal: portalRequests() };
  const problems = [];
  for (const c of checks) problems.push(...(c(s) ?? []));
  if (LIMIT[kind] && s.ms != null && s.ms > LIMIT[kind]) problems.push(`זמן תשובה ${s.ms} ms (מעל ${LIMIT[kind]})`);
  if (s.errors.length) problems.push(`שגיאה בלוג של ליזי: ${s.errors[0].slice(0, 140)}`);
  steps.push({ case: current, name, kind, ...s, problems });
  const b = s.after.booster;
  console.info(`${problems.length ? 'FAIL' : 'PASS'} [${current}] ${name}${s.ms != null ? ` (${s.ms} ms)` : ''} — ${s.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').slice(0, 90) || '(ללקוח: כלום)'}  {${b.status} · חומרים ${b.materials.length} · משימות ${b.tasks.length} · סבבים ${b.rounds.join(',') || 0}}${problems.length ? ` · ${problems.join(' · ')}` : ''}`);
  return s;
}
const turn = (msg) => async () => lizi.turn(msg, { ms: 40000, quiet: 1500 });
const together = (msgs) => async () => {
  const m = lizi.mark();
  const t0 = Date.now();
  for (const x of msgs) await lizi.inbound(x);
  await lizi.waitFor(() => lizi.rec.wa.length > m.wa || lizi.rec.telegram.length > m.tg, 20000);
  const firstMs = lizi.rec.wa.length > m.wa ? Date.now() - t0 : null;
  await lizi.settle(3000);
  return { firstMs, ...lizi.since(m) };
};
async function divaStep(name, fn, checks) {
  return record(name, 'diva', async () => {
    const m = lizi.mark();
    const res = await fn();
    if (res.status >= 300) throw new Error(`booster action ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`);
    await lizi.waitFor(() => lizi.rec.wa.length > m.wa || lizi.rec.telegram.length > m.tg, 20000);
    await lizi.settle(2500);
    return lizi.since(m);
  }, checks);
}
const list = (id, title = '') => ({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title } } });
const say = (name, text, checks) => record(name, 'update', turn(lizi.text(text)), checks);
const tap = (name, id, title, checks) => record(name, 'tap', turn(lizi.tap(id, title)), checks);

// ── checks ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const exact = (...want) => (s) => {
  const got = s.wa.map((w) => ({ text: w.text, buttons: w.buttons }));
  const norm = want.map(([text, buttons]) => { const o = T.x2Outbound({ text, buttons: buttons ?? [] }); return { text: o.text, buttons: (o.buttons ?? []).map((b) => b.id ?? b) }; });
  return JSON.stringify(got) === JSON.stringify(norm) ? [] : [`טקסט ללקוח לא מדויק: ציפינו ${JSON.stringify(norm).slice(0, 200)} · קיבל ${JSON.stringify(got).slice(0, 200)}`];
};
const firstIs = (text) => (s) => (s.wa[0]?.text === T.x2Outbound({ text, buttons: [] }).text ? [] : [`ציפינו ל-"${text.slice(0, 50)}…" · קיבל ${JSON.stringify(s.wa.map((w) => w.text)).slice(0, 200)}`]);
const someWa = (s) => (s.wa.length ? [] : [`הלקוח לא קיבל אף הודעה${toDiva(s) ? ' (רק דיוה)' : ''}`]);
const mats = (n, kinds) => (s) => {
  const m = s.after.booster.materials;
  const out = m.length === n ? [] : [`בבוסטר ${m.length} חומרים, ולא ${n} (${m.map((x) => x.kind).join(',')})`];
  if (kinds && JSON.stringify(m.map((x) => x.kind)) !== JSON.stringify(kinds)) out.push(`סוגי החומרים ${m.map((x) => x.kind).join(',')}`);
  return out;
};
const revTasks = (s) => s.after.booster.tasks.filter((t) => t.source === 'express2-revision');
const tasksN = (n) => (s) => (revTasks(s).length === n ? [] : [`${revTasks(s).length} משימות תיקונים, ולא ${n}`]);
const roundsAre = (...r) => (s) => (JSON.stringify(s.after.booster.rounds) === JSON.stringify(r) ? [] : [`סבבי התיקונים בבוסטר ${JSON.stringify(s.after.booster.rounds)}, ולא ${JSON.stringify(r)}`]);
// Every material of the lead taken by the (single) fix task, and each one quoted in its notes, under the materials head.
const taskHoldsAll = (words) => (s) => {
  const t = revTasks(s);
  if (t.length !== 1) return [`${t.length} משימות תיקונים`];
  const m = s.after.booster.materials;
  const out = [];
  const loose = m.filter((x) => x.task !== t[0].id);
  if (loose.length) out.push(`${loose.length} חומרים שלא נכנסו למשימת התיקונים (${loose.map((x) => x.kind).join(',')})`);
  if (!t[0].notes.includes(`בזמן שהסקיצות היו בעבודה (${m.length})`)) out.push('במשימה אין את פסקת החומרים עם המספר הנכון');
  if (!t[0].notes.includes('<client-materials>')) out.push('במשימה אין <client-materials>');
  for (const w of words) if (!t[0].notes.includes(w)) out.push(`במשימה חסר: ${w.slice(0, 40)}`);
  return out;
};
const statusIs = (st) => (s) => (s.after.booster.status === st ? [] : [`בבוסטר ${s.after.booster.status}, ולא ${st}`]);
const divaGot = (s) => (toDiva(s) ? [] : ['לא הגיע לדיוה']);
const divaNot = (s) => (s.tg.length ? [`דיוה קיבלה שורה: ${s.tg[0].slice(0, 100)}`] : []);
const noPortal = (s) => (s.after.portal === 0 ? [] : [`בפורטל ${s.after.portal} בקשות`]);
const all = (...fs) => (s) => fs.flatMap((f) => f(s));

const GOT = [T.X2_COLLECT_GOT, T.X2_COLLECT_GOT_BUTTONS];
const U = ['לשנות את הכותרת בדף הבית ל"ברוכים הבאים"', 'להחליף את מספר הטלפון בתחתית ל-0528250088', 'להוסיף המלצה של PWTEST'];
const NUMBERED = U.map((u, i) => `${i + 1}. ${u}`).join('\n');
const FIX = 'להחליף את הצבע של הכותרת לכחול';

// The collecting of one list with every turn the brief names: "בקשת עדכון", an update, "עדכון נוסף", an update, "היי"
// in the middle, an update, then the confirm twice at the same moment (a double tap) — what the confirm answers is per stage.
async function collect(confirm) {
  await record('"בקשת עדכון" מהתפריט', 'tap', turn(list('x2m:request', 'בקשת עדכון')), [exact([T.X2_UPDATE_ASK])]);
  await say('עדכון 1', U[0], [exact(GOT)]);
  await tap('"עדכון נוסף"', 'x2l:more', 'עדכון נוסף', [exact([T.X2_COLLECT_NEXT])]);
  await say('עדכון 2', U[1], [exact(GOT)]);
  await say('"היי" באמצע', 'היי', [exact(GOT)]);
  await say('עוד עדכון (3)', U[2], [exact(GOT)]);
  return record('"להתחיל לעבוד על זה" — לחיצה כפולה', 'tap', together([lizi.tap('x2l:go', 'להתחיל לעבוד על זה'), lizi.tap('x2l:go', 'להתחיל לעבוד על זה')]), confirm);
}
const once = (text) => (s) => (s.wa.length >= 1 && s.wa.every((w) => w.text === T.x2Outbound({ text, buttons: [] }).text) ? [] : [`ציפינו ל-"${text.slice(0, 40)}…" בלבד: ${s.wa.map((w) => w.text).join(' ‖ ').slice(0, 200)}`]);

// To the sketches ready → choice 1 → "יש לי תיקונים" → a fix → "כן, לשלוח" twice: ONE round, ONE fix task holding them all.
async function toFixTask(words) {
  await setLead({ status: 'x2_sketch_review', x2_sketch_host: '127.0.0.1:3099', x2_sketch_live_at: new Date().toISOString() });
  await sketches();
  await divaStep('דיוה מאשרת את הסקיצות → "הסקיצות מוכנות"', () => action('sketches_approve'), [someWa, (s) => (s.wa.some((w) => /סקיצ/.test(w.text)) ? [] : ['לא נשלח "הסקיצות מוכנות"']), tasksN(0)]);
  await setLead({ status: 'x2_sketches_sent' });
  await round(); await resetMemory();
  await tap('בוחרים בסקיצה 1', 'x2s:1', 'סקיצה 1', [someWa, (s) => (s.after.booster.chosen ? [] : ['הבחירה לא נרשמה בבוסטר']), tasksN(0)]);
  await tap('"יש לי תיקונים"', 'x2s:fix', 'יש לי תיקונים', [someWa]);
  await say('התיקון בטקסט', FIX, [someWa, tasksN(0)]);
  await record('"כן, לשלוח" — לחיצה כפולה', 'tap', together([lizi.tap('x2s:send', 'כן, לשלוח'), lizi.tap('x2s:send', 'כן, לשלוח')]),
    [someWa, roundsAre(1), statusIs('x2_revisions'), tasksN(1), taskHoldsAll([FIX, ...words])]);
}

// ── the cases ────────────────────────────────────────────────────────────────────────────────────────────────────────
const CASES = {
  // Stage 3: "שליחת חומרים", a photo, a file, a text (and the same text delivered twice by WhatsApp), then the update
  // list collected and confirmed → all in lead_materials, each once → after the choice and fixes, ONE fix task holds them.
  async sketching() {
    await scene('x2_sketching');
    await record('"שליחת חומרים"', 'tap', turn(list('x2m:materials', 'שליחת חומרים')), [exact([T.X2_MATERIALS_SKETCHING])]);
    await record('תמונה עם כיתוב', 'media', turn(lizi.addMedia('image', { caption: 'הלוגו החדש לראש העמוד' })), [exact([T.X2_MATERIALS_KEPT]), mats(1, ['image']), divaNot]);
    await record('קובץ PDF', 'media', turn(lizi.addMedia('document', { filename: 'תפריט PWTEST.pdf' })), [exact([T.X2_MATERIALS_KEPT]), mats(2, ['image', 'document']), divaNot]);
    const again = { ...lizi.text('שעות הפתיחה: א\'-ה\' 9:00-18:00'), id: `wamid.in-pwtest-${Date.now()}` };
    await record('טקסט', 'update', turn(again), [someWa, mats(3, ['image', 'document', 'text'])]);
    await record('אותו טקסט שוב (וואטסאפ שולח שוב את אותה הודעה)', 'update', together([again]), [mats(3), (s) => (s.wa.length ? [`הלקוח קיבל שוב: ${s.wa[0].text.slice(0, 60)}`] : [])]);
    await collect([once(T.X2_MATERIALS_KEPT), mats(4, ['image', 'document', 'text', 'text']), noPortal, divaNot,
      (s) => (s.after.booster.materials[3]?.text === NUMBERED.slice(0, 80) ? [] : [`הרשימה בחומרים: ${s.after.booster.materials[3]?.text}`])]);
    await tap('ועוד לחיצה מאוחרת על "להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [someWa, mats(4), noPortal]);
    await toFixTask(['הלוגו החדש לראש העמוד', 'תפריט PWTEST.pdf', 'שעות הפתיחה', U[0], U[1], U[2]]);
    // After the choice the materials prompt is closed: a photo goes to Diva ("העברתי לדיוה"), the fix task stays as it was.
    await record('תמונה אחרי שמשימת התיקונים נפתחה', 'media', turn(lizi.addMedia('image', { caption: 'עוד תמונה לגלריה' })), [someWa, divaGot, tasksN(1), mats(4)]);
  },
  // Stage 3, the sketches waiting for Diva's review: the list in the materials, once.
  async review() {
    await scene('x2_sketch_review', { x2_sketch_host: '127.0.0.1:3099', x2_sketch_live_at: new Date().toISOString() });
    await collect([once(T.X2_MATERIALS_KEPT), mats(1, ['text']), noPortal, divaNot]);
    await toFixTask([U[0], U[2]]);
  },
  // Stage 4, the sketches sent and none chosen: the choice is asked, Diva gets the words, nothing in Booster.
  async 'sent-before'() {
    await scene('x2_sketches_sent');
    await collect([(s) => (s.wa.length >= 1 && s.wa.every((w) => w.text === T.x2Outbound({ text: SK.SKETCH_PICK, buttons: [] }).text) ? [] : [`ציפינו ל-SKETCH_PICK: ${s.wa.map((w) => w.text).join(' ‖ ').slice(0, 160)}`]),
      divaGot, roundsAre(), tasksN(0), noPortal, (s) => (s.tg.some((t) => t.includes(U[0])) || s.boosterCalls.some((b) => /notify/.test(b)) ? [] : ['דיוה לא קיבלה את המילים של הלקוח'])]);
    await tap('בוחרים בסקיצה 1 אחרי זה', 'x2s:1', 'סקיצה 1', [someWa, (s) => (s.after.booster.chosen ? [] : ['הבחירה לא נרשמה']), roundsAre(), tasksN(0)]);
  },
  // Stage 4 after a choice: the list is the round of fixes, once, into ONE fix task.
  async 'sent-after'() {
    await scene('x2_sketches_sent');
    await tap('בוחרים בסקיצה 1', 'x2s:1', 'סקיצה 1', [someWa, (s) => (s.after.booster.chosen ? [] : ['הבחירה לא נרשמה'])]);
    await collect([once(SK.SKETCH_NOTES_DONE), roundsAre(1), statusIs('x2_revisions'), tasksN(1), noPortal,
      (s) => (revTasks(s)[0] && U.every((u) => revTasks(s)[0].notes.includes(u.replace(/"/g, '&quot;')) || revTasks(s)[0].notes.includes(u)) ? [] : ['השינויים לא במשימת התיקונים'])]);
    await tap('ועוד לחיצה מאוחרת', 'x2l:go', 'להתחיל לעבוד על זה', [someWa, roundsAre(1), tasksN(1)]);
  },
  // Stage 4, fixes already sent once: the list is round 2, once.
  async revisions() {
    await scene('x2_sketches_sent');
    await tap('בוחרים בסקיצה 1', 'x2s:1', 'סקיצה 1', [someWa]);
    await tap('"יש לי תיקונים"', 'x2s:fix', 'יש לי תיקונים', [someWa]);
    await say('תיקון לסבב 1', FIX, [someWa]);
    await tap('"כן, לשלוח" (סבב 1)', 'x2s:send', 'כן, לשלוח', [someWa, roundsAre(1), statusIs('x2_revisions'), tasksN(1)]);
    await round(); await resetMemory();
    await collect([once(SK.SKETCH_NOTES_DONE), roundsAre(1, 2), statusIs('x2_revisions'), tasksN(2), noPortal]);
  },
  // Stage 5, the site being built.
  async building() {
    await scene('x2_building', {});
    await setLead({ x2_sketch_approved_at: new Date().toISOString(), x2_chosen_sketch_id: (await sketches())[0].id });
    await round(); await resetMemory();
    await collect([someWa, (s) => [...divaGot(s), ...(s.wa.length === 1 ? [] : [`${s.wa.length} הודעות ללקוח בלחיצה כפולה`])], noPortal]);
  },
  // A cancelled subscription.
  async cancelled() {
    await scene('x2_cancelled');
    await record('"בקשת עדכון" מהתפריט', 'tap', turn(list('x2m:request', 'בקשת עדכון')), [someWa]);
    await say('עדכון 1', U[0], [someWa]);
    await tap('"עדכון נוסף"', 'x2l:more', 'עדכון נוסף', [someWa]);
    await say('עדכון 2', U[1], [someWa]);
    await say('"היי" באמצע', 'היי', [someWa]);
    await record('"להתחיל לעבוד על זה" — לחיצה כפולה', 'tap', together([lizi.tap('x2l:go', 'להתחיל לעבוד על זה'), lizi.tap('x2l:go', 'להתחיל לעבוד על זה')]), [someWa, noPortal, tasksN(0)]);
  },
  // Stage 3 materials, then the sketch approved with no fixes ("הכל מושלם"): where do the materials go?
  async 'approve-no-fix'() {
    await scene('x2_sketching');
    await record('"שליחת חומרים"', 'tap', turn(list('x2m:materials', 'שליחת חומרים')), [exact([T.X2_MATERIALS_SKETCHING])]);
    await record('תמונה', 'media', turn(lizi.addMedia('image', { caption: 'תמונה לדף הבית' })), [exact([T.X2_MATERIALS_KEPT]), mats(1)]);
    await setLead({ status: 'x2_sketch_review', x2_sketch_host: '127.0.0.1:3099', x2_sketch_live_at: new Date().toISOString() });
    await sketches();
    await divaStep('דיוה מאשרת את הסקיצות', () => action('sketches_approve'), [someWa]);
    await setLead({ status: 'x2_sketches_sent' });
    await round(); await resetMemory();
    await tap('בוחרים בסקיצה 1', 'x2s:1', 'סקיצה 1', [someWa]);
    await tap('"הכל מושלם אוהבים ככה"', 'x2s:ok', 'הכל מושלם אוהבים ככה', [someWa, statusIs('x2_building'),
      (s) => { const m = s.after.booster.materials; const t = s.after.booster.tasks; return m.every((x) => x.task) ? [] : [`${m.filter((x) => !x.task).length} חומרים בלי משימה (משימות בפרויקט: ${t.length}) — נשארו בכרטיס הליד`]; }]);
  },
};

// ── run, the result after every case ─────────────────────────────────────────────────────────────────────────────────
fs.mkdirSync(OUT, { recursive: true });
const names = only ?? Object.keys(CASES);
const write = () => {
  const fail = steps.filter((s) => s.problems.length).length;
  const max = (k) => { const a = steps.filter((s) => s.kind === k && s.ms != null).map((s) => s.ms); return a.length ? Math.max(...a) : null; };
  const summary = { at: new Date().toISOString(), cases: names, steps: steps.length, fail, unhandled, maxMs: { update: max('update'), media: max('media'), tap: max('tap'), diva: max('diva') } };
  fs.writeFileSync(path.join(OUT, `${outName}.json`), JSON.stringify({ summary, steps: steps.map((s) => ({ ...s, after: { ...s.after, booster: { ...s.after.booster, tasks: s.after.booster.tasks.map((t) => ({ ...t, notes: t.notes.slice(-900) })) } } })) }, null, 2));
  const md = [`# חומרים ואיסוף לפני "באוויר" בסביבה האמיתית — ${steps.length - fail}/${steps.length}`, '',
    '| | מקרה | צעד | ms | ללקוח | בוסטר: סטטוס · חומרים (במשימה) · סבבים · משימות תיקונים | פורטל | בעיות |', '|---|---|---|---|---|---|---|---|',
    ...steps.map((s) => { const b = s.after.booster; return `| ${s.problems.length ? '❌' : '✅'} | ${s.case} | ${s.name} | ${s.ms ?? ''} | ${s.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').replace(/\|/g, '/').slice(0, 160)}${toDiva(s) ? ' · ⟶דיוה' : ''} | ${b.status} · ${b.materials.length} (${b.materials.filter((m) => m.task).length}) · ${b.rounds.join(',') || 0} · ${b.tasks.filter((t) => t.source === 'express2-revision').length} | ${s.after.portal} | ${s.problems.join(' · ').replace(/\|/g, '/')} |`; })];
  fs.writeFileSync(path.join(OUT, `${outName}.md`), md.join('\n') + '\n');
  return summary;
};
for (const n of names) {
  current = n;
  try { await CASES[n](); } catch (e) { steps.push({ case: n, name: 'harness stopped', kind: 'x', wa: [], tg: [], boosterCalls: [], portalCalls: [], errors: [], after: { booster: { materials: [], tasks: [], rounds: [] }, portal: 0 }, problems: [`harness: ${e.message}`] }); console.info(`HARNESS STOP [${n}] ${e.message}`); }
  write();
}
await clearSeed().catch(() => null);
const summary = write();
console.info(`HQ_REAL ${outName} · ${summary.steps - summary.fail}/${summary.steps} pass · max ${JSON.stringify(summary.maxMs)} · unhandled ${unhandled.length} → out/${outName}.json`);
await lizi.stop();
process.exit(summary.fail || unhandled.length ? 1 : 0);
