// An express client's update request on the real environment (task e7436606, part 5 of d2449325): the collecting after
// "בקשת עדכון", the confirm that opens the request in the portal, Booster's own round after it (the bridge pulls the
// request, sorts it, and its 10-minute round sends "received" to Lizi), and the three choices of a short request.
// Per step: the exact text and buttons to the client (against the approved constants in the code), the portal's
// requests rows, Booster's client_requests rows, Lizi's list row, what reached Diva, and the reply time.
// The quiet windows are the real ones (no quietMs): an update answers in "fast" (2 s), a button with none.
//
//   node sandbox/real/collect.mjs [--cases one,two,…] [--out collect]   → out/<out>.json + .md, exit 1 on a failed check
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { LIZI_CODE, PORTS, URLS, readState } from './config.mjs';
import { lizi, sb, q, d1, seedLead, syncPortal, clearSeed, resetMemory, OUT, unhandled } from './kit.mjs';

const code = (p) => import(pathToFileURL(path.join(LIZI_CODE, 'lib', p)).href);
const handler = await code('client-mode/handler.js');
handler._setDepsForTest({}); // kit.mjs fixed every window at 1.5 s — here the real ones, so the times are live's
const T = await code('client-mode/x2-texts.js');
const R = await code('client-mode/x2-requests.js');
const { SKETCH_FAILED } = await code('client-mode/x2-sketch.js');
const { FILE_MARK } = await code('client-mode/x2-collect.js');

const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const only = flag('cases')?.split(',');
const outName = flag('out') ?? (only ? `collect-${only.join('-')}` : 'collect');
const LIMIT = { update: 7000, tap: 2500 };
const BIZ = 'PWTEST lizi-real עסק'; // the card "שולם" opens is named after the business: PWTEST → Booster's sorting uses its fake model

// ── a refused portal, as when it is down (under lizi.mjs's own fetch) ───────────────────────────────────────────────────
let portalDown = false;
const inner = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const u = new URL(typeof input === 'string' ? input : input.url ?? String(input));
  if (portalDown && Number(u.port) === PORTS.portal) throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
  return inner(input, init);
};

const EMPTY = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and n_live_tup=0 and relname not in ('businesses','business_profiles');`);
let leadId = null, projectId = null, cardId = null;
const retry = (fn) => fn().catch((e) => (/fetch failed/.test(e.message) ? new Promise((r) => setTimeout(r, 1000)).then(fn) : Promise.reject(e)));

// A live express client as Diva's live one (REAL_LEAD_SHAPE=live): paid, the card and project "שולם" opens, with the
// project's express setup as openX2Project leaves it (lead_id, requests of the month), the portal knowing the phone only.
async function scene() {
  await clearSeed();
  if (EMPTY) lizi.psql(`truncate ${EMPTY} cascade;`);
  const r = await seedLead({ status: 'x2_live', paid: 'auto', business: BIZ, shape: 'live', sync: false });
  leadId = r.leadId;
  projectId = (await retry(() => sb.select('leads', `select=project_id&id=eq.${leadId}`)))[0]?.project_id;
  cardId = (await retry(() => sb.select('projects', `select=client_id&id=eq.${projectId}`)))[0]?.client_id;
  if (!projectId || !cardId) throw new Error('scene: no card / project (REAL_LEAD_SHAPE=live?)');
  await retry(() => sb.update('projects', `id=eq.${projectId}`, { agent_enabled: true, agent_setup: { express2: { lead_id: leadId, requests_month: 10 } } }));
  await retry(() => syncPortal({ clientIds: [cardId], leadIds: [leadId] }));
  await resetMemory();
}

// The month's requests used: the month is always 10 (openX2Project / x2PortalState REQUESTS_PER_MONTH). A request that
// went to work this month holds its units (x2Quota: units + units_reserved_at); the first request of the case, opened in
// the chat and queued by Booster's round, is given `units` so the month holds that many — then a round tells the portal.
async function useMonth(units) {
  const r = (await retry(() => sb.select('client_requests', `select=id,units_reserved_at&project_id=eq.${projectId}&order=created_at&limit=1`)))[0];
  if (!r?.units_reserved_at) throw new Error('useMonth: the first request holds no units');
  await retry(() => sb.update('client_requests', `id=eq.${r.id}`, { units }));
}

// ── what the three DBs hold ──────────────────────────────────────────────────────────────────────────────────────────
const portalRequests = () => d1('SELECT id, source, units, over_quota, changes FROM requests ORDER BY created_at').map((r) => ({ ...r, changes: JSON.parse(r.changes ?? '[]').map((c) => c.text ?? c) }));
const boosterRequests = async () => (await retry(() => sb.select('client_requests', `select=id,portal_request_id,source,status,units,changes,triage,task_id&project_id=eq.${projectId}&order=created_at`)))
  .map((r) => ({ id: r.id, portal_request_id: r.portal_request_id, source: r.source, status: r.status, units: r.units, route: r.triage?.route ?? null, reason: r.triage?.reason ?? null, choice: r.triage?.x2?.choice ?? null, changes: (r.changes ?? []).map((c) => c.text ?? c) }));
const materials = async () => (await retry(() => sb.select('lead_materials', `select=kind,text,message_id&lead_id=eq.${leadId}&order=created_at`))).map((m) => `${m.kind}:${String(m.text ?? '').slice(0, 60)}`);
const listRow = () => { try { const r = JSON.parse(q(`select coalesce(json_agg(media), '[]') from (select media from client_messages where message_type = 'x2_update_list' order by created_at desc limit 1) x;`))[0]; return r?.find?.((m) => m?.type === 'x2_update_list') ?? null; } catch { return null; } };
const outboxLog = () => { try { return JSON.parse(q(`select coalesce(json_agg(json_build_object('event', event_id, 'status', status, 'reason', reason)), '[]') from x2_outbox_log;`)); } catch { return []; } };

// ── one step ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const steps = [];
let current = '';
const view = (r) => ({
  wa: r.wa.filter((w) => w.method === 'POST').map((w) => ({ at: w.at, text: lizi.waText(w), buttons: lizi.waButtons(w).map((b) => b.id) })),
  tg: r.tg.map((x) => String(x.body?.text ?? '')),
  portalCalls: r.po.map((p) => `${p.method} ${p.path.split('?')[0]} ${p.status}`),
  boosterCalls: r.bo.map((b) => `${b.method} ${b.path.split('?')[0]} ${b.status}`),
  errors: lizi.errors(r.logs).map((l) => l.slice(0, 200)),
});
const toDiva = (s) => s.tg.length > 0 || s.boosterCalls.some((b) => /\/api\/bot\/(notify|x2\/question)/.test(b));
// The client got exactly these messages (text + button ids), in order.
const exact = (...want) => (s) => {
  const got = s.wa.map((w) => ({ text: w.text, buttons: w.buttons }));
  // …as the send layer puts it on the wire (x2Outbound: no voice line, no "הכל בסדר" / "הכל עובד" — Diva's rule).
  const norm = want.map(([text, buttons]) => { const o = T.x2Outbound({ text, buttons: buttons ?? [] }); return { text: o.text, buttons: (o.buttons ?? []).map((b) => b.id ?? b) }; });
  return JSON.stringify(got) === JSON.stringify(norm) ? [] : [`טקסט ללקוח לא מדויק: ציפינו ${JSON.stringify(norm).slice(0, 220)} · קיבל ${JSON.stringify(got).slice(0, 220)}`];
};
const nothingToClient = (s) => (s.wa.length ? [`הלקוח קיבל ${s.wa.length} הודעות, ציפינו לאף אחת: ${s.wa.map((w) => w.text).join(' ‖ ').slice(0, 160)}`] : []);

async function record(name, kind, fn, checks = []) {
  const t0 = Date.now();
  const sentBefore = lizi.rec.wa.filter((w) => w.method === 'POST' && /\/messages$/.test(w.path)).length; // the mock's ids: wamid.real-<n>
  let r;
  try { r = await fn(); } catch (e) { r = { wa: [], tg: [], po: [], bo: [], logs: [], harness: e.message }; }
  const s = view(r);
  if (r.harness) s.errors.push(`harness: ${r.harness}`);
  s.ms = s.wa[0] ? s.wa[0].at - t0 : null;
  s.wa.forEach((w, i) => { w.id = `wamid.real-${sentBefore + i + 1}`; });
  s.after = { portal: portalRequests(), booster: await boosterRequests(), list: listRow(), materials: await materials(), outbox: outboxLog() };
  const problems = [];
  for (const c of checks) problems.push(...(c(s) ?? []));
  if (LIMIT[kind] && s.ms != null && s.ms > LIMIT[kind]) problems.push(`זמן תשובה ${s.ms} ms (מעל ${LIMIT[kind]})`);
  if (s.errors.length) problems.push(`שגיאה בלוג של ליזי: ${s.errors[0].slice(0, 140)}`);
  const rec = { case: current, name, kind, ...s, problems };
  delete rec.at;
  steps.push(rec);
  console.info(`${problems.length ? 'FAIL' : 'PASS'} [${current}] ${name}${s.ms != null ? ` (${s.ms} ms)` : ''} — ${s.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').slice(0, 90) || '(ללקוח: כלום)'}${problems.length ? ` · ${problems.join(' · ')}` : ''}`);
  return rec;
}
const turn = (msg) => () => lizi.turn(msg, { ms: 15000, quiet: 1500 });
// Several messages at the same moment (no wait between them), then the same wait as one turn.
const together = (msgs, { quiet = 2500 } = {}) => async () => {
  const m = lizi.mark();
  for (const x of msgs) await lizi.inbound(x);
  await lizi.waitFor(() => lizi.rec.wa.length > m.wa || lizi.rec.telegram.length > m.tg, 15000);
  await lizi.settle(quiet);
  return lizi.since(m);
};
const say = (name, text, checks) => record(name, 'update', turn(lizi.text(text)), checks);
// ctx: the WhatsApp id of the message the button sits under (default: the last one Lizi sent).
const tap = (name, id, title, checks, ctx) => record(name, 'tap', turn(lizi.tap(id, title, ...(ctx ? [ctx] : []))), checks);
const menuRequest = () => record('"בקשת עדכון" מהתפריט', 'tap', turn({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'x2m:request', title: 'בקשת עדכון' } } }), [exact([T.X2_UPDATE_ASK])]);
const media = (type, opts) => turn(lizi.addMedia(type, opts));

// Booster's own round after a request: the bridge (pulls the request, sorts it, pushes the area state), then the
// 10-minute round (engine-check → sweepX2Work: "received" through Lizi, the held choices).
async function boosterRound(name, checks) {
  return record(name, 'round', async () => {
    const m = lizi.mark();
    await retry(() => syncPortal({ clientIds: [cardId], leadIds: [leadId] }));
    const r = await fetch(`${URLS.booster}/api/telegram/engine-check`, { method: 'POST', headers: { authorization: `Bearer ${readState().secrets.cronSecret}` }, signal: AbortSignal.timeout(120000) });
    if (!r.ok) throw new Error(`engine-check ${r.status}`);
    await lizi.settle(2500);
    return lizi.since(m);
  }, checks);
}

// ── checks on the DBs ────────────────────────────────────────────────────────────────────────────────────────────────
const portalHas = (n, changes, extra = {}) => (s) => {
  const p = s.after.portal;
  const out = [];
  if (p.length !== n) out.push(`בפורטל ${p.length} בקשות, ולא ${n}`);
  const last = p[p.length - 1];
  if (changes && last && JSON.stringify(last.changes) !== JSON.stringify(changes)) out.push(`השינויים בפורטל ${JSON.stringify(last.changes).slice(0, 160)}`);
  if (extra.source && last?.source !== extra.source) out.push(`מקור הבקשה בפורטל ${last?.source}`);
  if (extra.over != null && !!last?.over_quota !== extra.over) out.push(`over_quota בפורטל ${last?.over_quota}`);
  if (extra.units != null && last?.units !== extra.units) out.push(`units בפורטל ${last?.units}`);
  return out;
};
const xPostCount = (n) => (s) => { const c = s.portalCalls.filter((p) => /^POST \/bot\/x\/request /.test(p)).length; return c === n ? [] : [`${c} קריאות לפתיחת בקשה, ולא ${n}`]; };
const listIs = (state, changes) => (s) => {
  const l = s.after.list;
  const out = [];
  if ((l?.state ?? null) !== state) out.push(`מצב הרשימה ${l?.state ?? 'אין'}, ולא ${state}`);
  if (changes && JSON.stringify(l?.changes ?? []) !== JSON.stringify(changes)) out.push(`הרשימה ${JSON.stringify(l?.changes ?? []).slice(0, 160)}`);
  return out;
};
const boosterHas = (n, f = () => []) => (s) => { const b = s.after.booster; return b.length === n ? f(b) : [`בבוסטר ${b.length} בקשות, ולא ${n}`]; };
const told = (n) => (s) => { const c = s.after.outbox.filter((o) => /x2_request_received/.test(o.event) && o.reason === 'told_in_chat').length; return c === n ? [] : [`${c} אירועי "התקבלה" שליזי לא שלחה כי כבר אמרה (told_in_chat), ולא ${n}`]; };
const divaGot = (re) => (s) => (toDiva(s) && (!re || s.tg.some((t) => re.test(t)) || s.boosterCalls.some((b) => /notify|question/.test(b))) ? [] : ['לא הגיע לדיוה']);
const divaNot = (s) => (s.tg.length ? [`דיוה קיבלה שורה: ${s.tg[0].slice(0, 100)}`] : []);
const GOT = [T.X2_COLLECT_GOT, T.X2_COLLECT_GOT_BUTTONS];
const OPENED = [R.OPENED_TEXT, R.MORE_BUTTONS];
const U = ['לשנות את הכותרת בדף הבית ל"ברוכים הבאים"', 'להחליף את מספר הטלפון בתחתית ל-0528250088', 'להוסיף המלצה של PWTEST', 'להסתיר את הגלריה', 'לשנות את שעות הפתיחה לא\'-ה\' 9:00-18:00', 'להחליף את הצבע של הכפתור לכחול'];

// ── the cases ────────────────────────────────────────────────────────────────────────────────────────────────────────
const CASES = {
  async one() {
    await scene();
    await menuRequest();
    await say('עדכון אחד', U[0], [exact(GOT), listIs('got', [U[0]]), portalHas(0)]);
    await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), xPostCount(1), portalHas(1, [U[0]], { source: 'whatsapp', units: 1, over: false }), listIs('done')]);
    await boosterRound('סבב בוסטר', [nothingToClient, boosterHas(1, (b) => (b[0].route === 'queue' && b[0].portal_request_id ? [] : [`בבוסטר route ${b[0].route} / ${b[0].reason}`])), told(1)]);
    await boosterRound('סבב בוסטר שני', [nothingToClient, boosterHas(1), told(1)]);
  },
  async two() {
    await scene();
    await menuRequest();
    await say('עדכון 1', U[0], [exact(GOT)]);
    await tap('"עדכון נוסף"', 'x2l:more', 'עדכון נוסף', [exact([T.X2_COLLECT_NEXT])]);
    await say('עדכון 2', U[1], [exact(GOT), listIs('got', U.slice(0, 2))]);
    await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), portalHas(1, U.slice(0, 2), { units: 1 })]);
    await boosterRound('סבב בוסטר', [nothingToClient, boosterHas(1, (b) => (JSON.stringify(b[0].changes) === JSON.stringify(U.slice(0, 2)) ? [] : ['השינויים בבוסטר לא כמו בצ\'אט'])), told(1)]);
  },
  async five() {
    await scene();
    await menuRequest();
    for (let i = 0; i < 4; i++) await say(`עדכון ${i + 1} (בלי ללחוץ)`, U[i], [exact(GOT)]);
    await say('עדכון 5', U[4], [exact([T.X2_COLLECT_FIVE, T.X2_COLLECT_FIVE_BUTTONS]), listIs('five', U.slice(0, 5))]);
    await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), portalHas(1, U.slice(0, 5), { units: 1 })]);
    await boosterRound('סבב בוסטר', [nothingToClient, boosterHas(1), told(1)]);
  },
  async six() {
    await scene();
    await menuRequest();
    for (let i = 0; i < 4; i++) await say(`עדכון ${i + 1}`, U[i], [exact(GOT)]);
    await say('עדכון 5', U[4], [exact([T.X2_COLLECT_FIVE, T.X2_COLLECT_FIVE_BUTTONS])]);
    await say('עדכון 6', U[5], [exact([R.echoText(U, { perMonth: 10 }), R.echoButtons(6)]), listIs('over', U)]);
    await tap('"כן, מאשרים"', 'x2r:yes', 'כן, מאשרים', [exact(OPENED), portalHas(1, U, { units: 2, over: false })]);
    await boosterRound('סבב בוסטר', [nothingToClient, boosterHas(1, (b) => (b[0].units === 2 ? [] : [`units בבוסטר ${b[0].units}`])), told(1)]);
  },
  async shorten() {
    await scene();
    await menuRequest();
    await say('שש שורות בהודעה אחת', U.join('\n'), [exact([R.echoText(U, { perMonth: 10 }), R.echoButtons(6)]), listIs('over', U)]);
    await tap('"לקצר את הרשימה"', 'x2r:fix', 'לקצר את הרשימה', [exact([T.X2_UPDATE_ASK]), listIs('short')]);
    await say('רשימה מקוצרת (3 שורות)', U.slice(0, 3).join('\n'), [exact(GOT), listIs('got', U.slice(0, 3))]);
    await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), portalHas(1, U.slice(0, 3), { units: 1 })]);
  },
  async together() {
    await scene();
    await menuRequest();
    await record('שתי הודעות ביחד', 'update', together([lizi.text(U[0]), lizi.text(U[1])]), [exact(GOT), listIs('got', U.slice(0, 2))]);
    await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), portalHas(1, U.slice(0, 2))]);
  },
  async image() {
    await scene();
    await menuRequest();
    await record('תמונה עם כיתוב', 'update', media('image', { caption: 'התמונה הזאת לראש העמוד' }), [exact(GOT), listIs('got', [`התמונה הזאת לראש העמוד ${FILE_MARK('image')}`]), divaNot,
      (s) => (s.after.materials.some((m) => m.startsWith('image')) ? [] : ['התמונה לא נשמרה בחומרים בבוסטר'])]);
    await record('תמונה בלי כיתוב', 'update', media('image'), [exact(GOT), listIs('got', [`התמונה הזאת לראש העמוד ${FILE_MARK('image')}`, FILE_MARK('image')]),
      (s) => (s.after.materials.filter((m) => m.startsWith('image')).length === 2 ? [] : [`${s.after.materials.length} חומרים בבוסטר, ולא 2`])]);
    await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), portalHas(1, [`התמונה הזאת לראש העמוד ${FILE_MARK('image')}`, FILE_MARK('image')])]);
    await boosterRound('סבב בוסטר', [nothingToClient, boosterHas(1), told(1)]);
  },
  async voice() {
    await scene();
    await menuRequest();
    await record('הקלטה (בלי תמלול, כמו באוויר)', 'update', media('audio'), [exact(GOT), listIs('got', [FILE_MARK('audio')]), divaGot(/הקלטה/),
      (s) => (s.after.materials.some((m) => m.startsWith('audio') || m.startsWith('voice')) ? [] : [`ההקלטה לא נשמרה בחומרים בבוסטר (${s.after.materials.join(', ')})`])]);
    await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), portalHas(1, [FILE_MARK('audio')])]);
  },
  async hi() {
    await scene();
    await menuRequest();
    await say('עדכון 1', U[0], [exact(GOT)]);
    await say('"היי" באמצע', 'היי', [exact(GOT), listIs('got', [U[0]])]);
    await say('עדכון 2', U[1], [exact(GOT), listIs('got', U.slice(0, 2))]);
    await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), portalHas(1, U.slice(0, 2))]);
  },
  async restart() {
    await scene();
    await menuRequest();
    await say('עדכון 1', U[0], [exact(GOT)]);
    await say('עדכון 2', U[1], [exact(GOT)]);
    // A restart: everything Lizi holds in memory is gone (the pending turns, the caches, the last question); the DB stays.
    handler._pendingForTest().clear?.();
    await resetMemory();
    await say('אחרי הפעלה מחדש: עדכון 3', U[2], [exact(GOT), listIs('got', U.slice(0, 3))]);
    await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), portalHas(1, U.slice(0, 3))]);
  },
  async double() {
    await scene();
    await menuRequest();
    await say('עדכון 1', U[0], [exact(GOT)]);
    await record('לחיצה כפולה על "להתחיל לעבוד על זה"', 'tap', together([lizi.tap('x2l:go', 'להתחיל לעבוד על זה'), lizi.tap('x2l:go', 'להתחיל לעבוד על זה')]), [
      (s) => (s.wa.length >= 1 && s.wa.every((w) => w.text === R.OPENED_TEXT) ? [] : [`ציפינו ל-OPENED_TEXT בלבד: ${s.wa.map((w) => w.text).join(' ‖ ').slice(0, 160)}`]),
      xPostCount(1), portalHas(1, [U[0]])]);
    await tap('ועוד לחיצה מאוחרת', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), xPostCount(0), portalHas(1)]);
    await boosterRound('סבב בוסטר', [nothingToClient, boosterHas(1), told(1)]);
  },
  // The month's requests used: the first request (one update) takes the last one; the second is over the month.
  async quota() {
    await scene();
    await menuRequest();
    await say('עדכון לבקשה הראשונה', U[0], [exact(GOT)]);
    await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), portalHas(1, [U[0]], { over: false })]);
    await boosterRound('סבב בוסטר (הבקשה הראשונה בתור)', [nothingToClient, boosterHas(1, (b) => (b[0].route === 'queue' ? [] : [`route ${b[0].route}`])), told(1)]);
    await useMonth(10);
    await boosterRound('סבב בוסטר (החודש מלא, לפורטל)', [nothingToClient]);
    await menuRequest();
    await say('עדכון לבקשה השנייה', U[1], [exact(GOT)]);
    const shortMsg = await tap('"להתחיל לעבוד על זה" — מעבר למכסה', 'x2l:go', 'להתחיל לעבוד על זה', [exact([T.shortText(1, 0, 10), T.shortButtons(0)]), portalHas(2, [U[1]], { over: true })]);
    await boosterRound('סבב בוסטר (הבקשה מעבר למכסה)', [nothingToClient, boosterHas(2, (b) => (b[1].reason === 'x2_short' ? [] : [`בבוסטר ${b[1].route}/${b[1].reason}`])), told(2)]);
    await tap('"לחכות לחודש הבא" אחרי הסבב', 'x2r:wait', 'לחכות לחודש הבא', [(s) => (s.wa.length === 1 ? [] : [`${s.wa.length} הודעות`]),
      (s) => (s.boosterCalls.filter((b) => /request-choice/.test(b)).length === 1 ? [] : [`קריאות לבחירה בבוסטר: ${s.boosterCalls.join(', ')}`]),
      boosterHas(2, (b) => (b[1].choice === 'wait' && b[0].choice == null ? [] : [`הבחירה בבוסטר: ${b.map((x) => x.choice).join('/')}`]))]);
    await tap('ושוב "לחכות לחודש הבא" על אותה הודעה', 'x2r:wait', 'לחכות לחודש הבא', [(s) => (s.wa.length === 1 ? [] : [`${s.wa.length} הודעות`]), boosterHas(2, (b) => (b[1].choice === 'wait' ? [] : ['הבחירה השתנתה']))], shortMsg.wa[0]?.id);
  },
  // Over what is left (one request left, a list of six = two requests), the choice tapped BEFORE Booster's round.
  async short() {
    await scene();
    await menuRequest();
    await say('בקשה ראשונה', 'להוסיף את הלוגו החדש לראש העמוד', [exact(GOT)]);
    await tap('"להתחיל לעבוד על זה"', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED)]);
    await boosterRound('סבב בוסטר (הבקשה הראשונה בתור)', [nothingToClient, told(1)]);
    await useMonth(9);
    await boosterRound('סבב בוסטר (נשארה בקשה אחת, לפורטל)', [nothingToClient]);
    await menuRequest();
    await say('שש שורות', U.join('\n'), [exact([R.echoText(U, { perMonth: 10 }), R.echoButtons(6)])]);
    await tap('"כן, מאשרים" — מעבר למה שנשאר', 'x2r:yes', 'כן, מאשרים', [exact([T.shortText(2, 1, 10), T.shortButtons(1)]), portalHas(2, U, { over: true, units: 2 })]);
    await tap('"רק הראשון" לפני הסבב', 'x2r:part', 'רק הראשון', [(s) => (s.wa.length === 1 ? [] : [`${s.wa.length} הודעות`]), boosterHas(1)]);
    await boosterRound('סבב בוסטר', [nothingToClient, told(2), boosterHas(2, (b) => (b[1].choice === 'part' ? [] : [`הבחירה בבוסטר: ${b[1].choice} (${b[1].route}/${b[1].reason})`]))]);
    await boosterRound('סבב בוסטר שני', [nothingToClient, told(2), boosterHas(2, (b) => (b[1].choice === 'part' ? [] : [`הבחירה בבוסטר: ${b[1].choice}`]))]);
  },
  async down() {
    await scene();
    await menuRequest();
    await say('עדכון 1', U[0], [exact(GOT)]);
    portalDown = true;
    await tap('"להתחיל" כשהפורטל לא עונה', 'x2l:go', 'להתחיל לעבוד על זה', [exact([SKETCH_FAILED]), divaGot(), portalHas(0),
      (s) => (s.tg.some((t) => t.includes(U[0])) || s.boosterCalls.some((b) => /question|notify/.test(b)) ? [] : ['דיוה לא קיבלה את המילים של הלקוח'])]);
    portalDown = false;
    await boosterRound('סבב בוסטר', [nothingToClient, boosterHas(0)]);
  },
  // A request from the personal area (as the area's form leaves it in the portal): Booster's "received" still goes out.
  async area() {
    await scene();
    const s = d1(`SELECT lead_ref, json_extract(state,'$.client_ref') AS client_ref FROM x_state ORDER BY updated_at DESC LIMIT 1`)[0];
    if (!s) throw new Error('area: the portal has no x_state');
    const id = crypto.randomUUID(), at = Math.floor(Date.now() / 1000), ref = s.client_ref ?? s.lead_ref;
    d1(`INSERT INTO requests (id, client_ref, kind, title, body, created_at, updated_at, source, due_at, due_reason, lead_ref, changes, units)
        VALUES ('${id}', '${ref}', 'other', 'עדכון לאתר: ${U[3]}', '1. ${U[3]}', ${at}, ${at}, 'portal', ${at + 30 * 3600}, 'open', '${s.lead_ref}', '${JSON.stringify([{ n: 1, text: U[3] }]).replace(/'/g, "''")}', 1);
        INSERT INTO outbox (kind, id, request_id, client_ref, created_at) VALUES ('request', '${id}', '${id}', '${ref}', ${at});`);
    await boosterRound('סבב בוסטר על בקשה מהאזור האישי', [(s2) => (s2.wa.length === 1 ? [] : [`${s2.wa.length} הודעות ללקוח, ולא אחת`]), boosterHas(1), told(0)]);
    await boosterRound('סבב בוסטר שני', [nothingToClient]);
  },
  // The one reminder of a list nobody tapped (task b137a6c2): Lizi's own 10-minute round (x2-followups.js), run by hand
  // at the time remindWindow gives — before it nothing; two rounds at once: one message, one mark in the database
  // (the conditional update on the list row in Lizi's real PostgREST); a round after it nothing; then "להתחיל לעבוד על
  // זה" under the reminder opens the request once, as after the first wording.
  async remind() {
    await scene();
    await menuRequest();
    await say('עדכון אחד', U[0], [exact(GOT), listIs('got', [U[0]])]);
    const F = await code('client-mode/x2-followups.js');
    const C = await code('client-mode/x2-collect.js');
    const ms = (sql) => Number(q(sql));
    const at = ms(`select (extract(epoch from created_at) * 1000)::bigint from client_messages where message_type = 'x2_update_list' order by created_at desc limit 1;`);
    const lastIn = ms(`select (extract(epoch from created_at) * 1000)::bigint from client_messages where direction = 'in' order by created_at desc limit 1;`);
    const w = C.remindWindow(at, lastIn);
    if (!w) throw new Error(`remind: no window for an update at ${new Date(at).toISOString()} (run it on another hour)`);
    const round = (name, ...nows) => record(name, 'round', async () => {
      const m = lizi.mark();
      await Promise.all(nows.map((n) => F.runX2Followups(n)));
      await lizi.settle(1000);
      return lizi.since(m);
    }, []);
    const marked = () => ms(`select count(*) from client_messages where media @> '[{"type":"x2_update_list","reminded":true}]';`);
    const r0 = await round('סבב לפני הזמן', w.from - 60000);
    r0.problems.push(...nothingToClient(r0));
    const r1 = await round('שני סבבים במקביל בזמן התזכורת', w.from, w.from);
    r1.problems.push(...exact([T.X2_COLLECT_REMIND, T.X2_COLLECT_GOT_BUTTONS])(r1), ...divaNot(r1), ...listIs('got', [U[0]])(r1));
    if (marked() !== 2) r1.problems.push(`${marked()} שורות מסומנות, ולא 2 (הרשימה והתזכורת)`);
    if (!r1.after.list?.reminded_at) r1.problems.push('אין reminded_at על הרשימה');
    const r2 = await round('סבב אחרי התזכורת', w.from + 10 * 60000);
    r2.problems.push(...nothingToClient(r2));
    for (const r of [r0, r1, r2]) if (r.problems.length) console.info(`FAIL [remind] ${r.name} · ${r.problems.join(' · ')}`);
    await tap('"להתחיל לעבוד על זה" מתחת לתזכורת', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), xPostCount(1), portalHas(1, [U[0]], { source: 'whatsapp', units: 1, over: false }), listIs('done')]);
    await tap('לחיצה שנייה', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED), xPostCount(0), portalHas(1)]);
  },
};

const names = only ?? Object.keys(CASES);
for (const n of names) {
  current = n;
  try { await CASES[n](); } catch (e) { steps.push({ case: n, name: 'harness stopped', problems: [`harness: ${e.message}`], wa: [], tg: [] }); console.info(`HARNESS STOP [${n}] ${e.message}`); }
  portalDown = false;
}
await clearSeed().catch(() => null);
fs.mkdirSync(OUT, { recursive: true });
const fail = steps.filter((s) => s.problems.length).length;
const times = (k) => steps.filter((s) => s.kind === k && s.ms != null).map((s) => s.ms);
const max = (a) => (a.length ? Math.max(...a) : null);
const summary = { at: new Date().toISOString(), commits: readState().commits, cases: names, steps: steps.length, fail, unhandled,
  maxMs: { update: max(times('update')), tap: max(times('tap')) } };
fs.writeFileSync(path.join(OUT, `${outName}.json`), JSON.stringify({ summary, steps }, null, 2));
const md = [`# איסוף בקשת עדכון בסביבה האמיתית — ${steps.length - fail}/${steps.length} · עדכון עד ${summary.maxMs.update} ms · כפתור עד ${summary.maxMs.tap} ms`, '',
  '| | מקרה | צעד | ms | ללקוח | פורטל (בקשות) | בוסטר (client_requests) | הרשימה אצל ליזי | בעיות |', '|---|---|---|---|---|---|---|---|---|',
  ...steps.map((s) => `| ${s.problems.length ? '❌' : '✅'} | ${s.case} | ${s.name} | ${s.ms ?? ''} | ${(s.wa ?? []).map((w) => `${w.text}${w.buttons?.length ? ` [${w.buttons.join(',')}]` : ''}`).join(' ‖ ').replace(/\n/g, ' ').replace(/\|/g, '/').slice(0, 200)} | ${(s.after?.portal ?? []).map((p) => `${p.source}·${p.units}${p.over_quota ? '·מעבר' : ''}·${p.changes.length}`).join(', ')} | ${(s.after?.booster ?? []).map((b) => `${b.route ?? '-'}${b.reason === 'x2_short' ? '(short)' : ''}${b.choice ? `·${b.choice}` : ''}`).join(', ')} | ${s.after?.list?.state ?? '-'}·${s.after?.list?.changes?.length ?? 0} | ${s.problems.join(' · ').replace(/\|/g, '/')} |`)];
fs.writeFileSync(path.join(OUT, `${outName}.md`), md.join('\n') + '\n');
console.info(`HQ_REAL ${outName} · ${steps.length - fail}/${steps.length} pass · max update ${summary.maxMs.update} ms · max tap ${summary.maxMs.tap} ms · unhandled ${unhandled.length} → out/${outName}.json`);
await lizi.stop();
process.exit(fail || unhandled.length ? 1 : 0);
