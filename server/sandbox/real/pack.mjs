// The 5-update pack from the order to the wider quota, on the real environment (task aa79bf29, part 5 of b4a6dc92).
// A sibling of change.mjs (the live client, the chat) and pay-detect.mjs (the local Morning and its swap point).
//
//   menu   — "חבילת 5 עדכונים" in the billing menu → the quote → "כן, להזמין" → the portal's x_addon_orders → Booster's
//            bridge round: one addon_orders row (awaiting_payment, 49) → Lizi sends the payment link (x2_addon_pay) →
//            a Morning document of 57.82 → Booster's 10-minute round: the order paid (payment_ref, by morning) →
//            "התשלום התקבל, החבילה הורחבה" with the last day of the 60 → the portal's quota (packs_left 5), Booster's
//            quota, Lizi's "נשארו לכם" → a full month (10 used) + a request of 1 → in the queue, from the pack (4 left).
//   short  — the month full, a request of 1 → the three choices → "כן, להוסיף" → Booster's one pack order for the request →
//            the link → 57.82 → paid → the held request goes to the queue.
// The local Morning (127.0.0.1:REAL_MORNING_PORT) answers the document search in the real shape; a swap point in the
// scratch clone of Booster only (x2-addon-pay.ts, morning.ts — put back when the script ends) lets sweepX2AddonPay read it
// on the local DB. The add-on row's payment page (addons.pay_url, null in the test DB; live it is Diva's Morning page) is
// set for the run and put back. Nothing is sent and nothing is paid.
//
//   node sandbox/real/pack.mjs [--cases menu,short] [--out pack]   → out/<out>.json + .md, exit 1 on a failed check
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LIZI_CODE, URLS, BOOSTER_DIR, readState } from './config.mjs';

const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const only = flag('cases')?.split(',');
const outName = flag('out') ?? (only ? `pack-${only.join('-')}` : 'pack');
const MORNING_PORT = Number(process.env.REAL_MORNING_PORT ?? 3096);
const PAY_PAGE = 'https://pay.example.com/pwtest-updates-5';
const LIMIT = { update: 7000, tap: 2500 };

// ── the local Morning (as pay-detect.mjs) ──────────────────────────────────────────────────────────────────────────
const morning = { docs: [], calls: [] };
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = null;
    try { body = JSON.parse(raw); } catch { /* recorded as null */ }
    morning.calls.push({ at: Date.now(), path: req.url, body });
    if (req.method !== 'POST' || req.url !== '/documents/search') { res.writeHead(404).end('{}'); return; }
    const types = Array.isArray(body?.type) ? body.type : [];
    const from = String(body?.fromDate ?? '');
    const page = Number(body?.page ?? 1), size = Number(body?.pageSize ?? 100);
    const items = morning.docs.filter((d) => types.includes(d.type) && (!from || d.documentDate >= from)).slice((page - 1) * size, page * size);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ total: items.length, page, pageSize: size, pages: 1, items }));
  });
});
await new Promise((r, j) => server.once('error', j).listen(MORNING_PORT, '127.0.0.1', r));

// ── the swap point in the scratch clone (put back at the end) ────────────────────────────────────────────────────────
const MORNING_TS = path.join(BOOSTER_DIR, 'lib', 'morning.ts');
const ADDON_TS = path.join(BOOSTER_DIR, 'lib', 'express', 'x2-addon-pay.ts');
const orig = { morning: fs.readFileSync(MORNING_TS, 'utf8'), addon: fs.readFileSync(ADDON_TS, 'utf8') };
const MARK = 'LIZI-REAL-SANDBOX';
const IMPORT = "import { RECEIPT_TYPES, isDocCancelled, morningClientDocsPaged, type MorningClientDoc } from '@/lib/morning'";
const REAL = 'const realMorning: AddonMorning = fromDate => morningClientDocsPaged(null, RECEIPT_TYPES, fromDate, 3)';
const RES = 'const res: AddonSweepResult = { links: 0, checked: 0, paid: [], several: [], late: [], answers: 0 }';
const fail0 = (why) => { server.close(); console.info(`HQ_PACK FAIL · ${why}`); process.exit(1); };
if (!orig.morning.includes('const toClientDoc = (d: any): MorningClientDoc =>') || ![IMPORT, REAL, RES].every((s) => orig.addon.includes(s))) fail0("Booster's add-on pay code changed: the swap point does not fit (x2-addon-pay.ts / morning.ts)");
const reader = `
// ${MARK} (sandbox/real/pack.mjs — the scratch clone only, put back when it ends): a local DB reads the harness's local
// Morning, with the body and paging of morningClientDocsPaged and the real mapping (toClientDoc).
const sandboxMorning: AddonMorning = async fromDate => {
  const docs: MorningClientDoc[] = []
  for (let page = 1; page <= 3; page++) {
    const res = await fetch('http://127.0.0.1:${MORNING_PORT}/documents/search', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: RECEIPT_TYPES, fromDate, pageSize: 100, page }), signal: AbortSignal.timeout(8000) })
    if (!res.ok) throw new Error('sandbox morning ' + res.status)
    const items = ((await res.json()) as any).items ?? []
    docs.push(...items.map(toClientDoc))
    if (items.length < 100) return { docs, complete: true }
  }
  return { docs, complete: false }
}
`;
const patched = {
  morning: orig.morning.replace('const toClientDoc = (d: any): MorningClientDoc =>', 'export const toClientDoc = (d: any): MorningClientDoc =>'),
  addon: orig.addon.replace(IMPORT, IMPORT.replace('morningClientDocsPaged, type', 'morningClientDocsPaged, toClientDoc, type'))
    .replace(REAL, `${REAL}\n${reader}`)
    .replace(RES, `${RES}\n  if (!opts.morning && isLocalDb()) opts = { ...opts, morning: sandboxMorning } // ${MARK}`),
};
const restore = () => { fs.writeFileSync(MORNING_TS, orig.morning); fs.writeFileSync(ADDON_TS, orig.addon); };
// pay-detect.mjs patches morning.ts the same way: never both at once.
if (orig.morning.includes(MARK) || orig.addon.includes(MARK)) fail0('a swap point is already in the clone (another sandbox script running?)');
fs.writeFileSync(MORNING_TS, patched.morning);
fs.writeFileSync(ADDON_TS, patched.addon);
process.on('exit', restore);

// ── Lizi and the DBs ────────────────────────────────────────────────────────────────────────────────────────────────
const { lizi, sb, q, d1, seedLead, syncPortal, clearSeed, resetMemory, OUT, unhandled } = await import('./kit.mjs');
const code = (p) => import(pathToFileURL(path.join(LIZI_CODE, 'lib', p)).href);
const handler = await code('client-mode/handler.js');
handler._setDepsForTest({}); // the real quiet windows
const T = await code('client-mode/x2-texts.js');
const R = await code('client-mode/x2-requests.js');
const A = await code('client-mode/x2-addons.js');
const B = T.X2_BUTTONS;
const BIZ = 'PWTEST lizi-real עסק';
const retry = (fn) => fn().catch((e) => (/fetch failed/.test(e.message) ? new Promise((r) => setTimeout(r, 1000)).then(fn) : Promise.reject(e)));
const EMPTY = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and n_live_tup=0 and relname not in ('businesses','business_profiles');`);

// The pack's payment page for the run (put back at the end).
const pageWas = (await retry(() => sb.select('addons', 'select=pay_url&key=eq.updates_5')))[0]?.pay_url ?? null;
await retry(() => sb.update('addons', 'key=eq.updates_5', { pay_url: PAY_PAGE }));
const ROW = (await retry(() => sb.select('addons', 'select=key,name,aliases,builds,price_ils,recurring,later_use,counts_as_request,packages,status&key=eq.updates_5')))[0];
const QUOTE = A.quoteText(A.cleanAddons([ROW])[0]);

let leadId = null, projectId = null, cardId = null, leadPhone = null, leadName = null;
async function dropOrders() { if (leadId) await retry(() => sb.remove('addon_orders', `lead_id=eq.${leadId}`)).catch(() => null); }
async function scene() {
  await dropOrders();
  await clearSeed();
  if (EMPTY) lizi.psql(`truncate ${EMPTY} cascade;`);
  morning.docs = [];
  const r = await seedLead({ status: 'x2_live', paid: 'auto', business: BIZ, shape: 'live', sync: false });
  leadId = r.leadId;
  const l = (await retry(() => sb.select('leads', `select=project_id,phone,name&id=eq.${leadId}`)))[0];
  projectId = l?.project_id; leadPhone = l?.phone; leadName = l?.name;
  cardId = (await retry(() => sb.select('projects', `select=client_id&id=eq.${projectId}`)))[0]?.client_id;
  if (!projectId || !cardId) throw new Error('scene: no card / project (REAL_LEAD_SHAPE=live?)');
  await retry(() => sb.update('projects', `id=eq.${projectId}`, { agent_enabled: true, agent_setup: { express2: { lead_id: leadId, requests_month: 10 } } }));
  await retry(() => syncPortal({ clientIds: [cardId], leadIds: [leadId] }));
  await resetMemory();
}
// A month already used up: one request of 10 that went up to the site this month (test rows only).
async function fullMonth() {
  const at = new Date(Date.now() - 3600e3).toISOString();
  // client_requests needs a portal row; the card has none (the portal knows the phone only, as live), and giving it one
  // would make the portal know it as a contact. So the row hangs on a PWTEST card of its own, never pushed to the portal.
  const one = (r) => (Array.isArray(r) ? r[0] : r);
  const dummy = one(await retry(() => sb.insert('clients', { name: 'PWTEST lizi-real dummy-portal', email: 'pwtest-lizi-real@example.com' })));
  const portalId = one(await retry(() => sb.insert('client_portals', { client_id: dummy.id, token: `pwtest-${Date.now().toString(36)}`, active: false })))?.id;
  if (!portalId) throw new Error('fullMonth: no portal row');
  await retry(() => sb.insert('client_requests', { portal_id: portalId, project_id: projectId, client_id: cardId, kind: 'fix', title: 'PWTEST חודש מלא', body: 'PWTEST', status: 'approved', units: 10, units_reserved_at: at, units_counted_at: at, triage: { route: 'queue', at } }));
  await retry(() => syncPortal({ clientIds: [cardId], leadIds: [leadId] }));
  // Booster's round tells the client about that row once ("בתור"): a harness row, so it is taken here, not in a step.
  await fetch(`${URLS.booster}/api/telegram/engine-check`, { method: 'POST', headers: { authorization: `Bearer ${readState().secrets.cronSecret}` }, signal: AbortSignal.timeout(180000) });
  await lizi.settle(2500);
  await resetMemory();
}

// The Morning document of the pack: 49 + 18% VAT = 57.82, in the shape of the real search.
let docSeq = 0;
function packDoc({ phone = leadPhone ?? '052-825-0088', emails = ['pwtest-lizi-real@example.com'], amount = 57.82, at = Date.now() } = {}) {
  docSeq += 1;
  const day = new Date(at).toISOString().slice(0, 10);
  return {
    id: `pwtest-pack-${Date.now().toString(36)}-${docSeq}`, number: String(50000 + docSeq), type: 320, status: 1, lang: 'he',
    currency: 'ILS', vatType: 0, amount, amountDueVat: Math.round(amount / 1.18 * 100) / 100, amountOpened: 0,
    documentDate: day, creationDate: Math.floor(at / 1000), description: 'חבילת 5 עדכונים',
    client: { id: `pwtest-client-p${docSeq}`, name: 'PWTEST lizi-real', phone, emails, email: emails[0] ?? null },
    income: [{ description: 'חבילת 5 עדכונים', price: 49, quantity: 1, currency: 'ILS', vatType: 0 }],
    payment: [{ date: day, type: 3, price: amount, currency: 'ILS' }],
  };
}

// ── what the three DBs hold ─────────────────────────────────────────────────────────────────────────────────────────
async function dbs() {
  const orders = await retry(() => sb.select('addon_orders', `select=id,addon_key,price_ils,status,payment_ref,paid_at,portal_ref,task_id&lead_id=eq.${leadId}&order=created_at`));
  const events = await retry(() => sb.select('lead_events', `select=meta&lead_id=eq.${leadId}`));
  const reqs = (await retry(() => sb.select('client_requests', `select=id,title,status,units,task_id,triage&project_id=eq.${projectId}&order=created_at`))).filter((r) => r.title !== 'PWTEST חודש מלא');
  const tasks = await retry(() => sb.select('tasks', `select=id,name,source,agent_status&project_id=eq.${projectId}`));
  const lizi = await retry(() => sb.select('x2_lizi_messages', `select=event_id,status&lead_id=eq.${leadId}&order=created_at`));
  let portalOrders = null, quota = null;
  try {
    const p = d1(`SELECT (SELECT count(*) FROM x_addon_orders WHERE acked_at IS NULL) AS orders, (SELECT json_extract(state,'$.quota') FROM x_state ORDER BY updated_at DESC LIMIT 1) AS quota`)[0];
    portalOrders = p?.orders ?? null;
    quota = p?.quota ? JSON.parse(p.quota) : null;
  } catch { /* portal read failed: shown as null */ }
  return {
    orders: orders.map((o) => ({ key: o.addon_key, price: o.price_ils, status: o.status, ref: o.payment_ref, paid_at: o.paid_at, portal_ref: o.portal_ref, task: o.task_id })),
    paidEvents: events.filter((e) => e.meta?.addon_paid).map((e) => e.meta.by),
    requests: reqs.map((r) => ({ status: r.status, units: r.units, route: r.triage?.route ?? null, reason: r.triage?.reason ?? null, choice: r.triage?.x2?.choice ?? null, task: r.task_id })),
    tasks: tasks.map((t) => `${t.source ?? '-'}:${t.agent_status ?? '-'}`),
    liziEvents: lizi.map((m) => `${String(m.event_id).split(':')[2]}:${m.status}`).filter((e) => /addon|request/.test(e)),
    portal: { orders: portalOrders, quota },
  };
}

// ── one step ───────────────────────────────────────────────────────────────────────────────────────────────────────
const steps = [];
let current = '';
const view = (r) => ({
  wa: r.wa.filter((w) => w.method === 'POST').map((w) => ({ at: w.at, text: lizi.waText(w), buttons: lizi.waButtons(w).map((b) => b.id) })),
  tg: r.tg.map((x) => String(x.body?.text ?? '')),
  calls: [...r.po.map((p) => `portal ${p.method} ${p.path.split('?')[0]} ${p.status}`), ...r.bo.map((b) => `booster ${b.method} ${b.path.split('?')[0]} ${b.status}`)],
  errors: lizi.errors(r.logs).map((l) => l.slice(0, 200)),
});
async function record(name, kind, fn, checks = []) {
  const t0 = Date.now();
  const sentBefore = lizi.rec.wa.filter((w) => w.method === 'POST' && /\/messages$/.test(w.path)).length;
  let r;
  try { r = await fn(); } catch (e) { r = { wa: [], tg: [], po: [], bo: [], logs: [], harness: e.message }; }
  const s = view(r);
  if (r.harness) s.errors.push(`harness: ${r.harness}`);
  s.ms = s.wa[0] ? s.wa[0].at - t0 : null;
  s.wa.forEach((w, i) => { w.id = `wamid.real-${sentBefore + i + 1}`; });
  s.after = await dbs();
  const problems = [];
  for (const c of checks) problems.push(...(await c(s) ?? []));
  if (LIMIT[kind] && s.ms != null && s.ms > LIMIT[kind]) problems.push(`זמן תשובה ${s.ms} ms (מעל ${LIMIT[kind]})`);
  if (s.errors.length) problems.push(`שגיאה בלוג של ליזי: ${s.errors[0].slice(0, 140)}`);
  steps.push({ case: current, name, kind, ...s, problems });
  const o = s.after.orders.map((x) => `${x.key}:${x.status}${x.ref ? ':ref' : ''}`).join(',') || '-';
  console.info(`${problems.length ? 'FAIL' : 'PASS'} [${current}] ${name}${s.ms != null ? ` (${s.ms} ms)` : ''} — ${s.wa.map((w) => w.text).join(' ‖ ').replace(/\n/g, ' ').slice(0, 100) || '(ללקוח: כלום)'}${s.tg.length ? ` · לדיוה: ${s.tg[0].replace(/\n/g, ' ').slice(0, 60)}` : ''} {orders:${o} portal:${s.after.portal.orders}/${JSON.stringify(s.after.portal.quota)}}${problems.length ? ` · ${problems.join(' · ')}` : ''}`);
  return { ...s, problems };
}
const turn = (msg) => () => lizi.turn(msg, { ms: 15000, quiet: 1500 });
const say = (name, text, checks) => record(name, 'update', turn(lizi.text(text)), checks);
const tap = (name, id, title, checks, ctx) => record(name, 'tap', turn(lizi.tap(id, title, ...(ctx ? [ctx] : []))), checks);
const list = (name, id, title, checks) => record(name, 'tap', turn({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title } } }), checks);
// Booster's rounds: the bridge (every 2 minutes) and the 10-minute round (engine-check → sweepX2Work → sweepX2AddonPay).
const bridge = (name, checks) => record(name, 'round', async () => {
  const m = lizi.mark();
  await retry(() => syncPortal({ clientIds: [cardId], leadIds: [leadId] }));
  await lizi.settle(2500);
  return lizi.since(m);
}, checks);
const tenMin = (name, checks) => record(name, 'round', async () => {
  const m = lizi.mark();
  const r = await fetch(`${URLS.booster}/api/telegram/engine-check`, { method: 'POST', headers: { authorization: `Bearer ${readState().secrets.cronSecret}` }, signal: AbortSignal.timeout(180000) });
  if (!r.ok) throw new Error(`engine-check ${r.status}`);
  await lizi.settle(2500);
  return lizi.since(m);
}, checks);

// ── checks ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const norm = (text, buttons = []) => { const o = T.x2Outbound({ text, buttons }); return { text: o.text, buttons: (o.buttons ?? []).map((b) => b.id ?? b) }; };
const exact = (...want) => (s) => {
  const got = JSON.stringify(s.wa.map((w) => ({ text: w.text, buttons: w.buttons })));
  const exp = JSON.stringify(want.map(([t, b]) => norm(t, b)));
  return got === exp ? [] : [`טקסט ללקוח לא מדויק: ציפינו ${exp.slice(0, 220)} · קיבל ${got.slice(0, 220)}`];
};
const nothing = (s) => (s.wa.length ? [`הלקוח קיבל ${s.wa.length} הודעות, ציפינו לאף אחת: ${s.wa.map((w) => w.text).join(' ‖ ').slice(0, 160)}`] : []);
const divaNot = (s) => (s.tg.length ? [`דיוה קיבלה שורה: ${s.tg[0].slice(0, 100)}`] : []);
const orders = (n, status, extra = () => []) => (s) => {
  const o = s.after.orders.filter((x) => x.key === 'updates_5');
  if (o.length !== n || s.after.orders.length !== n) return [`${s.after.orders.length} הזמנות בבוסטר, ולא ${n}`];
  const out = [];
  for (const x of o) {
    if (x.status !== status) out.push(`ההזמנה ${x.status}, ולא ${status}`);
    if (x.price !== 49) out.push(`המחיר ${x.price}, ולא 49`);
    if (x.task) out.push('נפתחה משימה לחבילה (לא אמורה)');
  }
  return [...out, ...extra(o)];
};
const paidBy = (docId) => (o) => {
  const out = [];
  if (o[0]?.ref !== docId) out.push(`payment_ref ${o[0]?.ref ?? 'ריק'}, ולא המסמך`);
  return out;
};
const paidEventOnce = (s) => (s.after.paidEvents.length === 1 && s.after.paidEvents[0] === 'morning' ? [] : [`אירועי תשלום: ${JSON.stringify(s.after.paidEvents)} (צריך אחד, by morning)`]);
const portalOrders = (n) => (s) => (s.after.portal.orders === n ? [] : [`בפורטל ${s.after.portal.orders} הזמנות ממתינות, ולא ${n}`]);
const quota = (used, packs) => (s) => {
  const qq = s.after.portal.quota;
  const out = [];
  if (qq?.used !== used) out.push(`בפורטל used ${qq?.used}, ולא ${used}`);
  if ((qq?.packs_left ?? 0) !== packs) out.push(`בפורטל packs_left ${qq?.packs_left ?? 0}, ולא ${packs}`);
  if (packs && !qq?.packs_until) out.push('אין packs_until בפורטל');
  return out;
};
const liziEvent = (k, st = 'sent') => (s) => (s.after.liziEvents.includes(`${k}:${st}`) ? [] : [`אין ${k}:${st} בבוסטר (${s.after.liziEvents.join(', ')})`]);
const untilOf = (s) => { const p = s.after.orders.find((o) => o.paid_at)?.paid_at; return p ? new Date(Date.parse(p) + 60 * 86400e3).toISOString() : null; };
const paidText = (s) => {
  const until = untilOf(s);
  return until ? exact([T.X2_FREE_TEXT?.x2_addon_paid ? T.X2_FREE_TEXT.x2_addon_paid({ pack: true, until }) : null, []])(s) : ['אין paid_at לחישוב היום האחרון'];
};
const payText = (s) => exact([T.X2_FREE_TEXT.x2_addon_pay({ name: leadName, addon: ROW.name, price: 49, link: PAY_PAGE, pack: true }), [B.payLater]])(s);
const leftSays = (n) => (s) => (s.wa.some((w) => w.text.includes(`נשארו לכם ${n} בקשות החודש`)) ? [] : [`ליזי לא אמרה "נשארו לכם ${n} בקשות החודש": ${s.wa.map((w) => w.text).join(' ‖ ').slice(0, 160)}`]);
const lastReq = (fn) => (s) => { const r = s.after.requests.at(-1); return r ? fn(r, s) : ['אין בקשה בבוסטר']; };

// ── the cases ───────────────────────────────────────────────────────────────────────────────────────────────────────
const U1 = 'לשנות את הכותרת בדף הבית ל"ברוכים הבאים"';
const OPENED = [R.OPENED_TEXT, R.MORE_BUTTONS];
const GOT = [T.X2_COLLECT_GOT, T.X2_COLLECT_GOT_BUTTONS];

async function payAndExtend(label, { decoy = true } = {}) {
  const doc = packDoc();
  // Another client's payment of the same sum in the same hour, and the landing package's sum on this phone: neither is taken.
  morning.docs = decoy ? [doc, packDoc({ phone: '03-0000000', emails: ['other-pwtest@example.com'] }), packDoc({ amount: 234.82 })] : [doc];
  const c0 = morning.calls.length;
  await tenMin(`${label}: מסמך 57.82 במורנינג → הסבב של 10 הדקות → "התשלום התקבל, החבילה הורחבה"`, [paidText, orders(1, 'paid', paidBy(doc.id)), paidEventOnce, liziEvent('x2_addon_paid'), divaNot,
    () => (morning.calls.slice(c0).some((c) => c.path === '/documents/search') ? [] : ['בוסטר לא חיפש במורנינג'])]);
  await tenMin('הסבב שוב (אותו מסמך) → כלום', [nothing, orders(1, 'paid', paidBy(doc.id)), paidEventOnce]);
  return doc;
}

const CASES = {
  async menu() {
    await scene();
    await fullMonth();
    await bridge('חודש מלא (10 עלו לאתר) → הפורטל: used 10', [nothing, quota(10, 0)]);
    await record('"חבילת 5 עדכונים" בתפריט החיובים → הצעת המחיר', 'update', turn({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'x2m:bill:pack', title: 'חבילת 5 עדכונים' } } }), [exact([QUOTE, A.QUOTE_BUTTONS]), portalOrders(0)]);
    await tap('"כן, להזמין" → נוסח addon-yes, הזמנה אחת בפורטל', 'x2a:yes', 'כן, להזמין', [exact([R.PACK_TEXT, R.PACK_BUTTONS]), portalOrders(1), orders(0, '-'), divaNot]);
    await tap('שוב "כן, להזמין" (לחיצה כפולה) → אין הזמנה שנייה', 'x2a:yes', 'כן, להזמין', [(s) => (s.wa.length <= 1 ? [] : [`${s.wa.length} הודעות`]), portalOrders(1), divaNot]);
    await bridge('סבב הגשר: הזמנה אחת בבוסטר → הקישור לתשלום', [payText, orders(1, 'awaiting_payment', (o) => (o[0]?.portal_ref ? [] : ['אין portal_ref'])), portalOrders(0), liziEvent('x2_addon_pay'), divaNot]);
    await bridge('סבב הגשר שוב → כלום', [nothing, orders(1, 'awaiting_payment')]);
    await tenMin('הסבב של 10 הדקות, אין מסמך → כלום', [nothing, orders(1, 'awaiting_payment'), divaNot]);
    await payAndExtend('חבילה מהתפריט');
    // "אפשר לשלוח בקשה חדשה כבר עכשיו": right after the message, before the next bridge round.
    await list('מיד אחרי: "בקשת עדכון"', 'x2m:request', 'בקשת עדכון', [exact([T.X2_UPDATE_ASK])]);
    await say('עדכון אחד', U1, [exact(GOT)]);
    await tap('"להתחיל לעבוד על זה" → נשלח לביצוע (לא שלוש האפשרויות)', 'x2l:go', 'להתחיל לעבוד על זה', [exact(OPENED)]);
    await bridge('סבב הגשר: הבקשה בתור מתוך החבילה, והפורטל: חבילה 4', [nothing, lastReq((r) => (r.route === 'queue' && r.units === 1 ? [] : [`route ${r.route} · ${r.reason} · units ${r.units}`])), quota(11, 4)]);
    await say('"מה המצב" → ליזי סופרת 4', 'מה המצב?', [leftSays(4)]);
  },
  async short() {
    await scene();
    await fullMonth();
    await list('"בקשת עדכון" (החודש מלא)', 'x2m:request', 'בקשת עדכון', [exact([T.X2_UPDATE_ASK])]);
    await say('עדכון אחד', U1, [exact(GOT)]);
    const over = await tap('"להתחיל לעבוד על זה" → שלוש האפשרויות', 'x2l:go', 'להתחיל לעבוד על זה', [(s) => (s.wa.length === 1 && s.wa[0].buttons.includes('x2r:pack') ? [] : [`אין "להוסיף 5 עדכונים": ${s.wa.map((w) => `${w.text} [${w.buttons}]`).join(' ‖ ').slice(0, 200)}`])]);
    await bridge('סבב הגשר: הבקשה מחכה לבחירה', [nothing, lastReq((r) => (r.reason === 'x2_short' ? [] : [`הבקשה ${r.route} · ${r.reason}`]))]);
    const packBtn = over.wa[0]?.buttons.includes('x2r:pack') ? 'x2r:pack' : 'x2r:pack';
    // The choice waits on Lizi until Booster's "received" of this request (the 10-minute round), then goes to it (5d0b7e14).
    await tap('"כן, להוסיף" → נוסח addon-yes מיד', packBtn, 'כן, להוסיף', [exact([R.PACK_TEXT, R.PACK_BUTTONS]), orders(0, '-')], over.wa[0]?.id);
    await bridge('סבב הגשר → עוד אין הזמנה (הבחירה מחכה לסבב של 10 הדקות)', [nothing, orders(0, '-')]);
    await tenMin('הסבב של 10 הדקות: הבחירה עוברת לבקשה → הזמנה אחת → הקישור', [payText, orders(1, 'awaiting_payment', (o) => (/^x2req:/.test(o[0]?.portal_ref ?? '') ? [] : [`portal_ref ${o[0]?.portal_ref}`])),
      lastReq((r) => (r.choice === 'pack' ? [] : [`הבחירה בבוסטר ${r.choice}`])), liziEvent('x2_addon_pay'), divaNot]);
    await tap('שוב "כן, להוסיף" → אין הזמנה שנייה', packBtn, 'כן, להוסיף', [(s) => (s.wa.length <= 1 ? [] : [`${s.wa.length} הודעות`]), orders(1, 'awaiting_payment')], over.wa[0]?.id);
    await tenMin('הסבב שוב, אין מסמך → כלום', [nothing, orders(1, 'awaiting_payment')]);
    await payAndExtend('חבילה מבקשה גדולה', { decoy: false });
    await bridge('סבב הגשר: הבקשה שחיכתה יוצאת לתור', [lastReq((r) => (r.route === 'queue' && r.units === 1 ? [] : [`route ${r.route} · ${r.reason} · units ${r.units}`])), quota(11, 4)]);
  },
};

fs.mkdirSync(OUT, { recursive: true });
try {
  for (const n of only ?? Object.keys(CASES)) {
    current = n;
    if (!CASES[n]) throw new Error(`unknown case ${n}`);
    try { await CASES[n](); } catch (e) { steps.push({ case: n, name: 'harness stopped', problems: [`harness: ${e.message}`], wa: [], tg: [] }); console.info(`HARNESS STOP [${n}] ${e.message}`); }
    fs.writeFileSync(path.join(OUT, `${outName}.json`), JSON.stringify({ at: new Date().toISOString(), commits: readState().commits, steps }, null, 2));
  }
} finally {
  restore();
  await dropOrders();
  await retry(() => sb.update('addons', 'key=eq.updates_5', { pay_url: pageWas })).catch(() => null);
  await clearSeed().catch(() => null);
  server.close();
}
const fail = steps.filter((s) => s.problems.length).length;
const md = [`# חבילת 5 עדכונים מהזמנה ועד הרחבה בסביבה האמיתית — ${steps.length - fail}/${steps.length}`, '',
  '| | מקרה | צעד | ms | ללקוח | לדיוה | בוסטר: הזמנות · בקשות | פורטל: ממתינות · מכסה | בעיות |', '|---|---|---|---|---|---|---|---|---|',
  ...steps.map((s) => `| ${s.problems.length ? '❌' : '✅'} | ${s.case} | ${s.name} | ${s.ms ?? ''} | ${(s.wa ?? []).map((w) => `${w.text}${w.buttons?.length ? ` [${w.buttons.join(',')}]` : ''}`).join(' ‖ ').replace(/\n/g, ' ').replace(/\|/g, '/').slice(0, 220)} | ${(s.tg ?? []).join(' ‖ ').replace(/\n/g, ' ').replace(/\|/g, '/').slice(0, 100)} | ${(s.after?.orders ?? []).map((o) => `${o.status}${o.ref ? '·ref' : ''}`).join(',')} · ${(s.after?.requests ?? []).map((r) => `${r.route}·${r.units}${r.choice ? `·${r.choice}` : ''}`).join(',')} | ${s.after?.portal?.orders ?? ''} · ${s.after?.portal?.quota ? `used ${s.after.portal.quota.used}, packs ${s.after.portal.quota.packs_left ?? 0}` : ''} | ${s.problems.join(' · ').replace(/\|/g, '/')} |`)];
fs.writeFileSync(path.join(OUT, `${outName}.md`), md.join('\n') + '\n');
console.info(`HQ_REAL ${outName} · ${steps.length - fail}/${steps.length} pass · morning searches ${morning.calls.length} · unhandled ${unhandled.length} → out/${outName}.json`);
await lizi.stop();
process.exit(fail || unhandled.length ? 1 : 0);
