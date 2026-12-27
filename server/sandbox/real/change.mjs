// A live express client's update request after it opens (task ff035bbb, part 4 of b4a6dc92), a sibling of collect.mjs:
// the request opened in the chat (1, 5 and 6 changes) → Booster's round: one client_requests row, one task, the units →
// the agent picks the task up ("בטיפול") → the task done with a public preview ("השינוי מוכן") → "כן, לפרסם" / "יש הערות"
// back to Booster (the answer on the request, the line on the task, one notes task) → the go-live ("השינוי באוויר").
// Also the task done with NO public preview: what the client gets, and what reaches Diva.
// The agent and Diva's go-live are simulated on Booster's rows only (tasks.agent_status, agent_runs.links.preview,
// merge_requests release done) — everything after them is Booster's and Lizi's own code.
//
//   node sandbox/real/change.mjs [--cases one,five,…] [--out change]   → out/<out>.json + .md, exit 1 on a failed check
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LIZI_CODE, URLS, readState } from './config.mjs';
import { lizi, sb, q, d1, seedLead, syncPortal, clearSeed, resetMemory, OUT, unhandled } from './kit.mjs';

const code = (p) => import(pathToFileURL(path.join(LIZI_CODE, 'lib', p)).href);
const handler = await code('client-mode/handler.js');
handler._setDepsForTest({}); // the real quiet windows, as collect.mjs
const T = await code('client-mode/x2-texts.js');
const R = await code('client-mode/x2-requests.js');
const { SKETCH_FAILED } = await code('client-mode/x2-sketch.js');
const B = T.X2_BUTTONS;

const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const only = flag('cases')?.split(',');
const outName = flag('out') ?? (only ? `change-${only.join('-')}` : 'change');
const LIMIT = { update: 7000, tap: 2500 };
const BIZ = 'PWTEST lizi-real עסק';
const PREVIEW = 'https://preview-pwtest.example.com/';

const EMPTY = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and n_live_tup=0 and relname not in ('businesses','business_profiles');`);
let leadId = null, projectId = null, cardId = null;
const retry = (fn) => fn().catch((e) => (/fetch failed/.test(e.message) ? new Promise((r) => setTimeout(r, 1000)).then(fn) : Promise.reject(e)));

// The site's address in "אתרים בתחזוקה" (maint_sites): since Booster's 094475c "השינוי באוויר" is held without it.
const SITE = 'https://pwtest-site.example.com/';
const addSite = () => retry(() => sb.insert('maint_sites', { client_id: cardId, project_id: projectId, url: SITE, name: `${BIZ} · אתר`, kind: 'other', monitor: false }));

// The same live client as collect.mjs (paid, the card and project "שולם" opens, the portal knowing the phone only).
// site: false → the project has no address in maint_sites (the case nosite).
async function scene({ site = true } = {}) {
  await clearSeed();
  if (EMPTY) lizi.psql(`truncate ${EMPTY} cascade;`);
  const r = await seedLead({ status: 'x2_live', paid: 'auto', business: BIZ, shape: 'live', sync: false });
  leadId = r.leadId;
  projectId = (await retry(() => sb.select('leads', `select=project_id&id=eq.${leadId}`)))[0]?.project_id;
  cardId = (await retry(() => sb.select('projects', `select=client_id&id=eq.${projectId}`)))[0]?.client_id;
  if (!projectId || !cardId) throw new Error('scene: no card / project (REAL_LEAD_SHAPE=live?)');
  await retry(() => sb.update('projects', `id=eq.${projectId}`, { agent_enabled: true, agent_setup: { express2: { lead_id: leadId, requests_month: 10 } } }));
  if (site) await addSite();
  await retry(() => syncPortal({ clientIds: [cardId], leadIds: [leadId] }));
  await resetMemory();
}

// ── what Booster holds ───────────────────────────────────────────────────────────────────────────────────────────────
const requests = async () => (await retry(() => sb.select('client_requests', `select=id,task_id,split_of,status,units,units_counted_at,triage&project_id=eq.${projectId}&order=created_at`)))
  .map((r) => ({ id: r.id, task_id: r.task_id, split_of: r.split_of, status: r.status, units: r.units, counted: !!r.units_counted_at, route: r.triage?.route ?? null, left: r.triage?.x2?.left ?? null, answer: r.triage?.x2?.change_answer?.action ?? null }));
const tasks = async () => (await retry(() => sb.select('tasks', `select=id,name,source,status,agent_status,notes&project_id=eq.${projectId}&order=created_at`)))
  .map((t) => ({ id: t.id, name: t.name, source: t.source, status: t.status, agent: t.agent_status, published: /אישר בוואטסאפ לפרסם/.test(t.notes ?? ''), notes: /<client-notes>/.test(t.notes ?? '') ? String(t.notes).split('<client-notes>')[1].slice(0, 160) : null }));
const liziEvents = async () => (await retry(() => sb.select('x2_lizi_messages', `select=event_id,status&lead_id=eq.${leadId}&order=created_at`)))
  .map((m) => `${String(m.event_id).split(':')[2]}:${m.status}`).filter((e) => /request|change/.test(e));
const reqTask = async () => (await requests()).find((r) => !r.split_of)?.task_id ?? null;
// Booster's one line to Diva per request (094475c): for a PWTEST lead it is a system_logs row, not a Telegram message.
const divaLines = async (flag) => {
  const ids = new Set((await requests()).map((r) => r.id));
  return (await retry(() => sb.select('system_logs', 'select=message,context&source=eq.express2-request-updates&order=created_at')))
    .filter((l) => ids.has(l.context?.request_id) && l.context?.flag === flag);
};
const linesToDiva = (flag, n) => async () => { const l = await divaLines(flag); return l.length === n ? [] : [`${l.length} שורות ${flag} לדיוה בבוסטר, ולא ${n}`]; };

// ── one step (as collect.mjs) ────────────────────────────────────────────────────────────────────────────────────────
const steps = [];
let current = '';
const view = (r) => ({
  wa: r.wa.filter((w) => w.method === 'POST').map((w) => ({ at: w.at, text: lizi.waText(w), buttons: lizi.waButtons(w).map((b) => b.id) })),
  tg: r.tg.map((x) => String(x.body?.text ?? '')),
  boosterCalls: r.bo.map((b) => `${b.method} ${b.path.split('?')[0]} ${b.status}`),
  errors: lizi.errors(r.logs).map((l) => l.slice(0, 200)),
});
const norm = (text, buttons = []) => { const o = T.x2Outbound({ text, buttons }); return { text: o.text, buttons: (o.buttons ?? []).map((b) => b.id ?? b) }; };
const exact = (...want) => (s) => {
  const got = JSON.stringify(s.wa.map((w) => ({ text: w.text, buttons: w.buttons })));
  const exp = JSON.stringify(want.map(([t, b]) => norm(t, b)));
  return got === exp ? [] : [`טקסט ללקוח לא מדויק: ציפינו ${exp.slice(0, 200)} · קיבל ${got.slice(0, 200)}`];
};
// One message to the client with these buttons, its text holding each of `has`.
const oneWith = (buttons, ...has) => (s) => {
  if (s.wa.length !== 1) return [`${s.wa.length} הודעות ללקוח, ולא אחת: ${s.wa.map((w) => w.text).join(' ‖ ').slice(0, 160)}`];
  const w = s.wa[0], want = norm('x', buttons).buttons;
  const out = [];
  if (JSON.stringify(w.buttons) !== JSON.stringify(want)) out.push(`הכפתורים ${w.buttons.join(',')}, ולא ${want.join(',')}`);
  for (const h of has) if (!w.text.includes(h)) out.push(`בטקסט אין "${h}"`);
  return out;
};
const nothingToClient = (s) => (s.wa.length ? [`הלקוח קיבל ${s.wa.length} הודעות, ציפינו לאף אחת: ${s.wa.map((w) => w.text).join(' ‖ ').slice(0, 160)}`] : []);
const divaNot = (s) => (s.tg.length ? [`דיוה קיבלה שורה: ${s.tg[0].slice(0, 100)}`] : []);
const changeCall = (n) => (s) => { const c = s.boosterCalls.filter((b) => /\/api\/bot\/x2\/change /.test(b)).length; return c === n ? [] : [`${c} פניות ל-/api/bot/x2/change, ולא ${n} (${s.boosterCalls.join(', ').slice(0, 120)})`]; };

async function record(name, kind, fn, checks = []) {
  const t0 = Date.now();
  const sentBefore = lizi.rec.wa.filter((w) => w.method === 'POST' && /\/messages$/.test(w.path)).length;
  let r;
  try { r = await fn(); } catch (e) { r = { wa: [], tg: [], po: [], bo: [], logs: [], harness: e.message }; }
  const s = view(r);
  if (r.harness) s.errors.push(`harness: ${r.harness}`);
  s.ms = s.wa[0] ? s.wa[0].at - t0 : null;
  s.wa.forEach((w, i) => { w.id = `wamid.real-${sentBefore + i + 1}`; });
  s.after = { requests: await requests(), tasks: await tasks(), events: await liziEvents() };
  const problems = [];
  for (const c of checks) problems.push(...(await c(s) ?? []));
  if (LIMIT[kind] && s.ms != null && s.ms > LIMIT[kind]) problems.push(`זמן תשובה ${s.ms} ms (מעל ${LIMIT[kind]})`);
  if (s.errors.length) problems.push(`שגיאה בלוג של ליזי: ${s.errors[0].slice(0, 140)}`);
  const rec = { case: current, name, kind, ...s, problems };
  steps.push(rec);
  console.info(`${problems.length ? 'FAIL' : 'PASS'} [${current}] ${name}${s.ms != null ? ` (${s.ms} ms)` : ''} — ${s.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').slice(0, 90) || '(ללקוח: כלום)'}${s.tg.length ? ` · לדיוה: ${s.tg[0].replace(/\n/g, ' ').slice(0, 60)}` : ''}${problems.length ? ` · ${problems.join(' · ')}` : ''}`);
  return rec;
}
const turn = (msg) => () => lizi.turn(msg, { ms: 15000, quiet: 1500 });
const together = (msgs) => async () => {
  const m = lizi.mark();
  for (const x of msgs) await lizi.inbound(x);
  await lizi.waitFor(() => lizi.rec.wa.length > m.wa || lizi.rec.telegram.length > m.tg, 15000);
  await lizi.settle(2500);
  return lizi.since(m);
};
const say = (name, text, checks) => record(name, 'update', turn(lizi.text(text)), checks);
const tap = (name, id, title, checks, ctx) => record(name, 'tap', turn(lizi.tap(id, title, ...(ctx ? [ctx] : []))), checks);
const menuRequest = () => record('"בקשת עדכון" מהתפריט', 'tap', turn({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'x2m:request', title: 'בקשת עדכון' } } }), [exact([T.X2_UPDATE_ASK])]);

// Booster's own round: the bridge (pulls and sorts the request, counts the units of what went live), then the 10-minute
// round (engine-check → sweepX2Work → sweepX2RequestUpdates: the updates through Lizi).
const boosterRound = (name, checks) => record(name, 'round', async () => {
  const m = lizi.mark();
  await retry(() => syncPortal({ clientIds: [cardId], leadIds: [leadId] }));
  const r = await fetch(`${URLS.booster}/api/telegram/engine-check`, { method: 'POST', headers: { authorization: `Bearer ${readState().secrets.cronSecret}` }, signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`engine-check ${r.status}`);
  await lizi.settle(2500);
  return lizi.since(m);
}, checks);

// ── the agent and Diva, on Booster's rows only ───────────────────────────────────────────────────────────────────────
async function agent(status, preview) {
  const id = await reqTask();
  if (!id) throw new Error('agent: the request has no task');
  await retry(() => sb.update('tasks', `id=eq.${id}`, { agent_status: status, ...(status === 'done' ? { status: 'DONE' } : {}) }));
  if (preview !== undefined) await retry(() => sb.insert('agent_runs', { task_id: id, agent: 'hq-dev', status: 'done', started_at: new Date().toISOString(), links: preview ? { preview } : {} }));
}
// Diva's "העלה ללייב" in the project: a release that finished now.
const release = () => retry(() => sb.insert('merge_requests', { project_id: projectId, branch: 'claude/pwtest', task_ids: [], action: 'release', status: 'done', finished_at: new Date().toISOString() }));

// ── checks on Booster ────────────────────────────────────────────────────────────────────────────────────────────────
const U = ['לשנות את הכותרת בדף הבית ל"ברוכים הבאים"', 'להחליף את מספר הטלפון בתחתית ל-0528250088', 'להוסיף המלצה של PWTEST', 'להסתיר את הגלריה', 'לשנות את שעות הפתיחה לא\'-ה\' 9:00-18:00', 'להחליף את הצבע של הכפתור לכחול'];
const OPENED = [R.OPENED_TEXT, R.MORE_BUTTONS];
const GOT = [T.X2_COLLECT_GOT, T.X2_COLLECT_GOT_BUTTONS];
// One request (no split), its units, the month left after it, one task of the request queued for the agents.
const counted = (units, left) => (s) => {
  const main = s.after.requests.filter((r) => !r.split_of);
  const out = [];
  if (main.length !== 1) return [`${main.length} בקשות בבוסטר, ולא אחת`];
  const r = main[0];
  if (r.route !== 'queue') out.push(`route ${r.route}`);
  if (r.units !== units) out.push(`units ${r.units}, ולא ${units}`);
  if (r.left != null && r.left - r.units !== left) out.push(`נשארו ${r.left - r.units}, ולא ${left}`);
  if (s.after.requests.length !== 1) out.push(`${s.after.requests.length} שורות client_requests (פיצול?)`);
  const t = s.after.tasks.filter((x) => x.id === r.task_id);
  if (t.length !== 1) out.push('אין משימה לבקשה');
  else if (t[0].agent !== 'queued') out.push(`המשימה ${t[0].agent}, ולא queued`);
  if (s.after.tasks.length !== 1) out.push(`${s.after.tasks.length} משימות בפרויקט, ולא אחת`);
  return out;
};
const answerIs = (a) => (s) => { const r = s.after.requests.find((x) => !x.split_of); return r?.answer === a ? [] : [`התשובה על הבקשה בבוסטר ${r?.answer}, ולא ${a}`]; };
const taskPublished = (s) => (s.after.tasks.some((t) => t.published) ? [] : ['אין שורת "הלקוח אישר לפרסם" במשימה']);
const notesTasks = (n, has) => (s) => {
  const t = s.after.tasks.filter((x) => x.source === 'express2-change-notes');
  if (t.length !== n) return [`${t.length} משימות הערות, ולא ${n}`];
  if (n && has && !t[0].notes?.includes(has)) return [`ההערות במשימה: ${t[0].notes}`];
  if (n && t[0].agent !== 'queued') return [`משימת ההערות ${t[0].agent}, ולא queued`];
  return [];
};
const event = (k, st = 'sent') => (s) => (s.after.events.includes(`${k}:${st}`) ? [] : [`אין ${k}:${st} בבוסטר (${s.after.events.join(', ')})`]);
const noEvent = (k) => (s) => (s.after.events.some((e) => e.startsWith(`${k}:`)) ? [`יש ${k} בבוסטר`] : []);

// Open a request of `n` changes in the chat (as collect.mjs), and Booster's round sorts it.
async function open(n, units, left) {
  await menuRequest();
  if (n === 6) await say('שש שורות בהודעה אחת', U.join('\n'), [exact([R.echoText(U, { perMonth: 10 }), R.echoButtons(6)])]);
  else for (let i = 0; i < n; i++) await say(`עדכון ${i + 1}`, U[i], [exact(i === 4 ? [T.X2_COLLECT_FIVE, T.X2_COLLECT_FIVE_BUTTONS] : GOT)]);
  if (n === 6) await tap('"כן, מאשרים"', 'x2r:yes', 'כן, מאשרים', [exact(OPENED)]);
  else await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED)]);
  await boosterRound(`סבב בוסטר: בקשה אחת, ${units === 1 ? 'בקשה אחת' : `${units} בקשות`}, משימה אחת`, [nothingToClient, counted(units, left)]);
}
async function started() {
  await agent('running');
  await boosterRound('הסוכן התחיל → "בטיפול"', [oneWith([B.menu, B.allGood]), event('x2_request_started')]);
  await boosterRound('סבב שני', [nothingToClient]);
}

// ── the cases ────────────────────────────────────────────────────────────────────────────────────────────────────────
const CASES = {
  // One change, the preview, "כן, לפרסם", then Diva's go-live.
  async one() {
    await scene();
    await open(1, 1, 9);
    await started();
    await agent('done', PREVIEW);
    const ready = await boosterRound('המשימה הסתיימה עם תצוגה → "השינוי מוכן"', [oneWith([B.publish, B.changeNotes], PREVIEW, U[0].slice(0, 20)), event('x2_change_ready')]);
    await boosterRound('סבב שני', [nothingToClient]);
    await tap('"כן, לפרסם"', B.publish.id, B.publish.title, [exact([SKETCH_FAILED]), changeCall(1), answerIs('publish'), taskPublished, divaNot], ready.wa[0]?.id);
    await tap('שוב "כן, לפרסם" על אותה הודעה', B.publish.id, B.publish.title, [exact([SKETCH_FAILED]), answerIs('publish'), divaNot], ready.wa[0]?.id);
    await boosterRound('לפני ההעלאה: סבב', [nothingToClient, noEvent('x2_change_live')]);
    await release();
    const live = await boosterRound('דיוה העלתה ללייב → "השינוי באוויר"', [oneWith([B.liveOk, B.liveNote], U[0].slice(0, 20)), event('x2_change_live'),
      (s) => (s.after.requests.find((r) => !r.split_of)?.counted ? [] : ['היחידות לא נספרו (units_counted_at)'])]);
    await boosterRound('סבב שני', [nothingToClient]);
    await tap('"מאושר"', B.liveOk.id, B.liveOk.title, [exact([T.X2_WAIT_OK]), divaNot], live.wa[0]?.id);
  },
  // Five changes = one request; "יש הערות" → the notes → one notes task; "יש הערה" after "באוויר".
  async five() {
    await scene();
    await open(5, 1, 9);
    await started();
    await agent('done', PREVIEW);
    const ready = await boosterRound('"השינוי מוכן"', [oneWith([B.publish, B.changeNotes], PREVIEW, 'ועוד 4'), event('x2_change_ready')]);
    await tap('"יש הערות"', B.changeNotes.id, B.changeNotes.title, [exact([T.X2_REQUEST_PROMPT]), changeCall(0), notesTasks(0)], ready.wa[0]?.id);
    await say('ההערות', 'הכותרת יצאה קטנה מדי, להגדיל', [exact([SKETCH_FAILED]), changeCall(1), answerIs('notes'), notesTasks(1, 'להגדיל'), divaNot]);
    await say('עוד הודעה אחרי ההערות', 'תודה רבה', [(s) => (s.wa.length + s.tg.length ? [] : ['הלקוח לא קיבל כלום ולא הגיע לדיוה']), changeCall(0), notesTasks(1)]);
    await tap('"כן, לפרסם" אחרי ההערות', B.publish.id, B.publish.title, [(s) => (s.wa.length === 1 ? [] : [`${s.wa.length} הודעות`]), answerIs('notes'), notesTasks(1)], ready.wa[0]?.id);
    await release();
    const live = await boosterRound('"השינוי באוויר"', [oneWith([B.liveOk, B.liveNote]), event('x2_change_live')]);
    await tap('"יש הערה"', B.liveNote.id, B.liveNote.title, [exact([T.X2_REQUEST_PROMPT])], live.wa[0]?.id);
    await say('ההערה אחרי "באוויר"', 'הצבע של הכותרת לא נכון', [(s) => (s.wa.length ? [] : ['הלקוח לא קיבל כלום']), (s) => (s.tg.length || s.boosterCalls.some((b) => /notify|question|request/.test(b)) || s.wa.some((w) => w.text === T.X2_COLLECT_GOT) ? [] : ['ההערה לא הגיעה לשום מקום'])]);
  },
  // Six changes = two requests of the month; a double "כן, לפרסם".
  async six() {
    await scene();
    await open(6, 2, 8);
    await started();
    await agent('done', PREVIEW);
    const ready = await boosterRound('"השינוי מוכן"', [oneWith([B.publish, B.changeNotes], PREVIEW, 'ועוד 5'), event('x2_change_ready')]);
    await record('לחיצה כפולה על "כן, לפרסם"', 'tap', together([lizi.tap(B.publish.id, B.publish.title, ready.wa[0]?.id), lizi.tap(B.publish.id, B.publish.title, ready.wa[0]?.id)]),
      [(s) => (s.wa.length === 1 && s.wa[0].text === SKETCH_FAILED ? [] : [`ציפינו ל"העברתי לדיוה" פעם אחת: ${s.wa.map((w) => w.text).join(' ‖ ').slice(0, 120)}`]), answerIs('publish'), divaNot]);
    await release();
    await boosterRound('"השינוי באוויר"', [oneWith([B.liveOk, B.liveNote]), event('x2_change_live'), (s) => (s.after.requests[0]?.counted ? [] : ['היחידות לא נספרו'])]);
  },
  // The task done and its run left NO public preview (a run on the agent's own computer, or none at all).
  async nopreview() {
    await scene();
    await open(1, 1, 9);
    await started();
    await agent('done', 'http://localhost:3001/');
    // Booster's 094475c: nothing to the client; 30 minutes after the run ended, one line to Diva per request.
    await boosterRound('המשימה הסתיימה בלי תצוגה ציבורית → כלום (עוד לא 30 דקות)', [nothingToClient, noEvent('x2_change_ready'), linesToDiva('no_preview_at', 0)]);
    // The run ended 31 minutes ago: written on Booster's row as a run that long ago leaves it (the clock is not moved).
    const taskId = await reqTask();
    await retry(() => sb.update('agent_runs', `task_id=eq.${taskId}`, { ended_at: new Date(Date.now() - 31 * 60e3).toISOString() }));
    await boosterRound('30 דקות אחרי סוף המשימה, בלי תצוגה → שורה אחת לדיוה, כלום ללקוח', [nothingToClient, noEvent('x2_change_ready'), linesToDiva('no_preview_at', 1)]);
    await boosterRound('עוד סבב (עדיין לא באוויר) → אין שורה שנייה', [nothingToClient, linesToDiva('no_preview_at', 1)]);
    await release();
    await boosterRound('דיוה העלתה ללייב → "השינוי באוויר" עם כתובת האתר', [oneWith([B.liveOk, B.liveNote], SITE.replace(/\/$/, '')), event('x2_change_live'), linesToDiva('no_preview_at', 1)]);
    await boosterRound('סבב שני → כלום', [nothingToClient]);
  },
  // Live, and the project has no site address in maint_sites (094475c): "השינוי באוויר" is held (never the portal as the
  // site), one line to Diva; it goes out in the first round after the address is added.
  async nosite() {
    await scene({ site: false });
    await open(1, 1, 9);
    await started();
    await agent('done', PREVIEW);
    await boosterRound('המשימה הסתיימה עם תצוגה → "השינוי מוכן"', [oneWith([B.publish, B.changeNotes], PREVIEW), event('x2_change_ready')]);
    await release();
    const noLive = [nothingToClient, noEvent('x2_change_live'), (s) => (s.wa.some((w) => w.text.includes('portal.divdev.co')) ? ['כתובת הפורטל נשלחה כ"האתר שלכם"'] : [])];
    await boosterRound('דיוה העלתה ללייב, אין כתובת אתר → כלום ללקוח, שורה אחת לדיוה', [...noLive, linesToDiva('no_site_at', 1)]);
    await boosterRound('עוד סבב בלי כתובת → אין שורה שנייה', [...noLive, linesToDiva('no_site_at', 1)]);
    await addSite();
    await boosterRound('הכתובת נוספה → "השינוי באוויר" פעם אחת, עם הכתובת', [oneWith([B.liveOk, B.liveNote], SITE.replace(/\/$/, '')), event('x2_change_live'), linesToDiva('no_site_at', 1),
      (s) => (s.wa.some((w) => w.text.includes('portal.divdev.co')) ? ['כתובת הפורטל בהודעה'] : [])]);
    await boosterRound('סבב שני → כלום', [nothingToClient]);
  },
};

const names = only ?? Object.keys(CASES);
for (const n of names) {
  current = n;
  try { await CASES[n](); } catch (e) { steps.push({ case: n, name: 'harness stopped', problems: [`harness: ${e.message}`], wa: [], tg: [] }); console.info(`HARNESS STOP [${n}] ${e.message}`); }
  // Write after every case (a failed case runs again alone).
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `${outName}.json`), JSON.stringify({ at: new Date().toISOString(), commits: readState().commits, steps }, null, 2));
}
await clearSeed().catch(() => null);
const fail = steps.filter((s) => s.problems.length).length;
const md = [`# בקשת עדכון עד "השינוי באוויר" בסביבה האמיתית — ${steps.length - fail}/${steps.length}`, '',
  '| | מקרה | צעד | ms | ללקוח | לדיוה | בוסטר: בקשות · משימות · אירועים | בעיות |', '|---|---|---|---|---|---|---|---|',
  ...steps.map((s) => `| ${s.problems.length ? '❌' : '✅'} | ${s.case} | ${s.name} | ${s.ms ?? ''} | ${(s.wa ?? []).map((w) => `${w.text}${w.buttons?.length ? ` [${w.buttons.join(',')}]` : ''}`).join(' ‖ ').replace(/\n/g, ' ').replace(/\|/g, '/').slice(0, 220)} | ${(s.tg ?? []).join(' ‖ ').replace(/\n/g, ' ').replace(/\|/g, '/').slice(0, 100)} | ${(s.after?.requests ?? []).map((r) => `${r.route}·${r.units}${r.counted ? '·נספר' : ''}${r.answer ? `·${r.answer}` : ''}`).join(', ')} · ${(s.after?.tasks ?? []).map((t) => `${t.source ?? 'req'}:${t.agent}`).join(', ')} · ${(s.after?.events ?? []).join(', ')} | ${s.problems.join(' · ').replace(/\|/g, '/')} |`)];
fs.writeFileSync(path.join(OUT, `${outName}.md`), md.join('\n') + '\n');
console.info(`HQ_REAL ${outName} · ${steps.length - fail}/${steps.length} pass · unhandled ${unhandled.length} → out/${outName}.json`);
await lizi.stop();
process.exit(fail || unhandled.length ? 1 : 0);
