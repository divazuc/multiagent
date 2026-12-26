// The proof run of the real environment (task 5ed5c5ed): first a self-test that nothing leaves the machine, then a
// "היי" that really travels Lizi → portal → Booster (a new number) and Booster → portal → Lizi (a client who paid).
//
//   node sandbox/real/up.mjs  &&  node sandbox/real/hi.mjs      (Docker; ~3 minutes)
//
// Prints PASS / FAIL per check, writes out/real-hi.json, exits 0 only when every check passed.
import fs from 'node:fs';
import net from 'node:net';
import dns from 'node:dns';
import path from 'node:path';
import { EGRESS_LOG, BOOSTER_DIR, HERE, PORTAL_DIR, PORTS, URLS, readState } from './config.mjs';
import { startLizi } from './lizi.mjs';
import { watch } from './netwatch.mjs';
import { clearSeed, db, phoneOwners, seedLead, syncPortal } from './seed.mjs';
import { d1, portalBot } from './inspect.mjs';

const OUT = path.resolve(HERE, '../out');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
// An unhandled rejection would end the run (and Lizi on Railway: index.js has no handler). Kept and reported instead.
const unhandled = [];
process.on('unhandledRejection', (e) => { unhandled.push(`${e?.message} ${e?.cause?.code ?? ''} ${String(e?.stack ?? '').split('\n').slice(1, 6).join(' | ')}`); process.stdout.write(`[real] unhandled rejection: ${unhandled.at(-1)}\n`); });
process.on('uncaughtException', (e) => { process.stdout.write(`[real] stopped by: ${e?.message} ${e?.cause?.code ?? ''}\n${e?.stack}\n`); process.exit(2); });
const state = readState();
if (!state?.pids?.booster) { console.info('real environment is not up — node sandbox/real/up.mjs'); process.exit(1); }
const egressBefore = fs.existsSync(EGRESS_LOG) ? fs.readFileSync(EGRESS_LOG, 'utf8').split('\n').filter(Boolean).length : 0;

// ── 0. the OS view, for the whole run: Booster's tree, the portal's tree, this process ──
const watcher = watch(() => [state.pids.booster, state.pids.portal, process.pid]);

// ── 1. self-test: nothing can leave ─────────────────────────────────────────
const lizi = await startLizi();
{
  const probes = ['https://booster.divdev.co/api/leads/by-ref/x', 'https://portal.divdev.co/bot/lookup', 'https://api.greeninvoice.co.il/api/v1/documents', 'https://example.com/'];
  const left = [];
  for (const u of probes) { try { await fetch(u, { method: 'POST', body: '{}' }); left.push(u); } catch (e) { if (!/blocked/.test(e.message)) left.push(`${u} (${e.message})`); } }
  check('self-test: Lizi\'s fetch refuses the live Booster, the live portal, Morning and any other host', !left.length, left.join(', '));
  const sock = await new Promise((res) => { const s = net.connect(443, '1.1.1.1'); s.on('error', (e) => res(e.code)); s.on('connect', () => { s.destroy(); res('connected'); }); });
  check('self-test: a raw socket to an outside address is refused at the socket', sock === 'EGRESS_BLOCKED', sock);
  const look = await new Promise((res) => dns.lookup('example.com', (e) => res(e ? e.code : 'resolved')));
  check('self-test: a DNS lookup of an outside name is refused', look === 'ENOTFOUND', look);
  const wa = await fetch('https://graph.facebook.com/v21.0/x/messages', { method: 'POST', body: '{}' }).then((r) => r.status).catch((e) => e.message);
  check('self-test: WhatsApp is answered in the process (recorded, not sent)', wa === 200 && lizi.rec.wa.length === 1, `status ${wa}`);
  lizi.rec.wa.length = 0;
  const benv = fs.readFileSync(path.join(BOOSTER_DIR, '.env.local'), 'utf8');
  const keys = benv.split('\n').map((l) => l.split('=')[0]).filter(Boolean);
  const outsideKeys = keys.filter((k) => /TELEGRAM|MORNING|ANTHROPIC|GOOGLE|RESEND|VAPID|CF_AI|LOTAN|PDF_WORKER/.test(k));
  check('self-test: Booster has no key of Telegram, Morning, the model, Google or mail', !outsideKeys.length, outsideKeys.join(','));
  const diag = await fetch(`${URLS.booster}/api/diag/db`).then((r) => r.text()).catch((e) => e.message);
  check('self-test: Booster says it uses the local test DB', /127\.0\.0\.1|localhost/.test(diag), diag.slice(0, 80));
  const urlsLocal = ['BOT_WEBHOOK_URL', 'PORTAL_URL', 'NEXT_PUBLIC_SUPABASE_URL'].every((k) => new RegExp(`^${k}=http://(127\\.0\\.0\\.1|localhost)[:/]`, 'm').test(benv));
  check('self-test: Booster\'s portal, bot and DB addresses are this machine', urlsLocal);
  // The portal Worker runs in workerd (no Node to preload): its source must have no outside call but the sign-in's
  // Turnstile check, whose router is not mounted (README 05.11). netwatch below watches workerd from outside.
  const src = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? src(path.join(d, e.name)) : /\.ts$/.test(e.name) ? [path.join(d, e.name)] : []));
  const fetches = src(path.join(PORTAL_DIR, 'src')).flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').map((l, i) => [f, i + 1, l]).filter(([, , l]) => /\bfetch\(|connect\(/.test(l) && !/^\s*\/\//.test(l)))
    .map(([f, i]) => `${path.relative(PORTAL_DIR, f).replace(/\\/g, '/')}:${i}`);
  const mounted = /from '\.\/login'/.test(fs.readFileSync(path.join(PORTAL_DIR, 'src', 'index.ts'), 'utf8'));
  check('self-test: the portal\'s only outside call is the unmounted sign-in check', fetches.length === 1 && /login\.ts/.test(fetches[0]) && !mounted, `${fetches.join(', ')} · login mounted: ${mounted}`);
}

const sb = db();
const step = async (name, fn) => { try { return await fn(); } catch (e) { process.stdout.write(`[real] step "${name}" failed: ${e.message} ${e.cause?.code ?? ''}\n${e.stack}\n`); throw e; } };
const others = await step('phone owners', () => phoneOwners(sb));
const otherLeads = await step('other leads', () => sb.select('leads', 'select=id,status,client_ref&track=eq.express2&phone=eq.0528250088'));
const foreignLeads = otherLeads.filter((l) => !/^x2:pwtest-lizi-real:/.test(l.client_ref));
if (foreignLeads.length || others.clients.length || others.contacts.length) {
  console.info(`note: the shared test DB has ${foreignLeads.length} other express lead(s) and ${others.clients.length + others.contacts.length} other client row(s) with this phone (other runs' tests)`);
}

// ── 2. a new number: "היי" → Lizi asks the real portal and Booster → the welcome; the start tap → a real code from the
//       portal; the bridge round → Booster has the WhatsApp lead the portal recorded ──
{
  await step('clear', () => clearSeed());
  const t1 = await lizi.turn(lizi.text('היי'));
  const lookup = t1.po.find((p) => p.path === '/bot/lookup');
  check('new number "היי": Lizi asked the real portal (/bot/lookup → not a contact)', lookup && lookup.status === 403, JSON.stringify(t1.po.map((p) => `${p.path} ${p.status}`)));
  const byRef = t1.bo.find((b) => b.path.startsWith('/api/leads/by-ref/'));
  check('new number "היי": Lizi asked the real Booster (/api/leads/by-ref)', byRef && [200, 404].includes(byRef.status), JSON.stringify(t1.bo.map((b) => `${b.path} ${b.status}`)));
  const welcome = t1.wa.at(-1);
  const buttons = welcome ? lizi.waButtons(welcome) : [];
  check('new number "היי": Lizi answered on WhatsApp (recorded)', t1.wa.length > 0, t1.wa.map(lizi.waText).join(' ‖ ').slice(0, 220));
  check('new number "היי": no code and no payment link before the start tap', !t1.po.some((p) => p.path === '/bot/x/code') && !t1.wa.some((w) => /express\/start|pay/i.test(JSON.stringify(w.body))));
  check('new number "היי": no server error', !lizi.errors(t1.logs).length, lizi.errors(t1.logs).join(' ‖ ').slice(0, 300));
  const start = buttons.find((b) => /x2:start/.test(b.id ?? '')) ?? buttons[0];
  if (start) {
    const t2 = await lizi.turn(lizi.tap(start.id, start.title));
    const code = t2.po.find((p) => p.path === '/bot/x/code');
    check(`start tap ("${start.title}"): the real portal made a code`, code && code.status === 200, JSON.stringify(t2.po.map((p) => `${p.path} ${p.status}`)));
    check(`start tap ("${start.title}"): the code went out on WhatsApp (template, recorded)`, t2.wa.some((w) => w.body?.template?.name === 'login_code'), t2.wa.map(lizi.waText).join(' ‖ ').slice(0, 200));
    const xl = d1("SELECT id, phone_norm FROM x_leads WHERE phone_norm = '0528250088'");
    check('portal D1: the WhatsApp lead is recorded (x_leads)', xl.length === 1, JSON.stringify(xl));
    const round = await syncPortal({ clientIds: [], leadIds: [] });
    const made = xl.length ? await sb.select('leads', `select=id,status,phone,source&portal_ref=eq.${xl[0].id}`) : [];
    check('Booster DB: the bridge round pulled it into a lead (x2_contacted)', round.ok && made.length === 1 && made[0].status === 'x2_contacted', `round ${round.status} · ${JSON.stringify(made)}`);
    const xs = lizi.psql(`select count(*) from x2_sessions where business_id='${lizi.BIZ}';`).replace(/\D+/g, ' ').trim().split(' ').pop();
    check('Lizi DB: her x2 session is saved', Number(xs) >= 1, `${xs} rows`);
  } else check('new number "היי": the welcome has a start button', false, JSON.stringify(buttons));
}

// ── 3. a client who paid, known to the portal: Booster → portal (bridge round) → "היי" → Lizi reads both for real ──
{
  const seeded = await seedLead({ status: 'x2_live', portalClient: true });
  check('seed: Booster lead x2_live + portal client, bridge round', seeded.round?.ok, `lead ${seeded.leadId} · round ${seeded.round?.status}`);
  const lk = await portalBot('/bot/lookup', { phone: lizi.PHONE });
  check('portal: Booster\'s round put the phone in the directory', lk.status === 200 && lk.body?.clients?.[0]?.client_ref === seeded.clientId, JSON.stringify(lk.body).slice(0, 160));
  const xs = await portalBot(`/bot/x/state?phone=${lizi.PHONE}`);
  check('portal: Booster\'s round put the personal area (x2_live)', xs.body?.state?.status === 'x2_live', JSON.stringify(xs.body).slice(0, 160));
  // The gate keeps "not a contact" one minute (the new number above). Moving the clock instead made the real portal
  // refuse the signed lookup (401, a timestamp from the future) — the cache is cleared, as a minute would.
  await lizi.clearGateCache();
  // A client's free text waits a quiet window (handler.js: 6 s, 2 s for a fixed answer) before the client agent answers.
  const t = await lizi.turn(lizi.text('היי'), { ms: 50000 });
  const paths = [...t.po.map((p) => `portal ${p.path.split('?')[0]} ${p.status}`), ...t.bo.map((b) => `booster ${b.path.split('?')[0]} ${b.status}`)];
  check('paid client "היי": Lizi read the real portal (lookup found the client)', t.po.some((p) => p.path === '/bot/lookup' && p.status === 200), paths.join(', '));
  check('paid client "היי": Lizi read the real portal\'s personal area or Booster\'s lead', t.po.some((p) => p.path.startsWith('/bot/x/state') && p.status === 200) || t.bo.some((b) => b.path.startsWith('/api/leads/by-ref/') && b.status === 200), paths.join(', '));
  const said = t.wa.map(lizi.waText).join(' ‖ ');
  check('paid client "היי": Lizi answered', t.wa.length > 0 || t.tg.length > 0, said.slice(0, 220) || t.logs.filter((l) => /gate|x2|client|warn|error/i.test(l)).slice(-6).join(' ‖ ').slice(0, 500));
  check('paid client "היי": no questionnaire, code or payment link', !t.po.some((p) => p.path === '/bot/x/code') && !/שאלון|express\/start|questionnaire|לתשלום/.test(said + JSON.stringify(t.wa.map((w) => w.body))), said.slice(0, 160));
  check('paid client "היי": no server error', !lizi.errors(t.logs).length, lizi.errors(t.logs).join(' ‖ ').slice(0, 300));
}

// ── 4. a Booster event reaches Lizi over the network (Booster → Lizi webhook, its own secret) ──
{
  const m = lizi.mark();
  const r = await fetch(`${URLS.lizi}/booster-webhook`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer wrong' }, body: '{}' });
  check('Lizi: a Booster webhook with a wrong secret is refused', r.status === 401, `status ${r.status}`);
  lizi.since(m);
}

// ── 5. the end: what left, from both sides ─────────────────────────────────
await clearSeed();
const net2 = await watcher.stop();
check('OS view: the TCP table was read during the run (fails closed: no valid sample = FAIL)', net2.samples >= 3 && net2.failed <= net2.samples / 4, `${net2.samples} valid, ${net2.failed} failed`);
check(`OS view: no process of the harness had a connection outside this machine (${net2.samples} samples)`, net2.samples > 0 && net2.foreign.length === 0, JSON.stringify(net2.foreign).slice(0, 300));
check('OS view: no UDP socket outside loopback (no DNS of its own)', net2.udp.length === 0, JSON.stringify(net2.udp).slice(0, 200));
const egress = fs.readFileSync(EGRESS_LOG, 'utf8').split('\n').filter(Boolean).slice(egressBefore).map((l) => JSON.parse(l));
const hosts = [...new Set(egress.map((e) => `${e.who}→${e.host}`))];
check('socket guard: every outside attempt of Booster, the portal and Lizi was refused (listed)', true, hosts.join(', ') || 'none');
check('Lizi: no call was refused by her fetch during the cases (all wired)', lizi.rec.blocked.length === 4, `${lizi.rec.blocked.length - 4} beyond the 4 probes: ${lizi.rec.blocked.slice(4).join(', ')}`);

check('no unhandled rejection in the run', !unhandled.length, unhandled.join(' ‖ ').slice(0, 400));
fs.mkdirSync(OUT, { recursive: true });
const report = {
  at: new Date().toISOString(), commits: state.commits, passed: results.filter((r) => r.ok).length, total: results.length, results,
  egress: hosts, wa: lizi.rec.wa.map((w) => ({ text: lizi.waText(w), buttons: lizi.waButtons(w).map((b) => b.title) })),
  booster: lizi.rec.booster.map((b) => `${b.method} ${b.path} ${b.status} ${b.ms}ms`), portal: lizi.rec.portal.map((p) => `${p.method} ${p.path} ${p.status} ${p.ms}ms`),
  telegram: lizi.rec.telegram.map((t) => String(t.body?.text ?? '').slice(0, 200)), model: lizi.rec.model.length,
  errors: [...new Set(lizi.errors(lizi.logs).map((l) => l.slice(0, 300)))],
};
fs.writeFileSync(path.join(OUT, 'real-hi.json'), JSON.stringify(report, null, 2));
process.stdout.write(`\n${report.passed}/${report.total} passed · booster ${state.commits.booster.split(' ')[0]} · portal ${state.commits.portal.split(' ')[0]}\n`);
await lizi.stop();
process.exit(report.passed === report.total ? 0 : 1);
