// "לבטל את המנוי" after N days, with real dates on both sides (task 315f7bcd, Diva's note 25.12 00:00): Booster's
// paid_at and first_payment_at are moved back N days BEFORE the bridge round, so Booster itself computes the refund date
// (lead-view.ts refundUntil: first payment + 30 days) and the portal gets it in its x_state. Then the client taps
// "לבטל את המנוי" in the billing menu. Inside the first 30 days only (29): Diva's refund question. From day 30 on (30, 31,
// 45): never a full refund — her [cancel] question, or Diva. Three kinds of client: paid in Booster and the portal has
// the site's state (no portal contact, as the full path), the same with a portal contact, and paid BY HAND (status only)
// that the portal does not know at all.
//
//   node sandbox/real/refund-days.mjs        → out/refund-days.json, exit 1 when a cell fails
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HERE, LIZI_CODE, readState } from './config.mjs';

const OUT = path.resolve(HERE, '../out');
if (!readState()?.pids?.booster) { console.info('real environment is not up — node sandbox/real/up.mjs'); process.exit(1); }
const { startLizi } = await import('./lizi.mjs');
const { clearSeed, seedLead, syncPortal, db } = await import('./seed.mjs');
const { d1 } = await import('./d1.mjs');
const code = (p) => import(pathToFileURL(path.join(LIZI_CODE, 'lib', p)).href);

const DAYS = [29, 30, 31, 45];
const KINDS = [
  { key: 'state', label: 'שילם, לפורטל יש מצב האתר (בלי איש קשר)', paid: 'auto', portalClient: false, sync: true },
  { key: 'contact', label: 'שילם, הפורטל מכיר את איש הקשר', paid: 'auto', portalClient: true, sync: true },
  { key: 'hand', label: 'סומן כשילם ידנית, הפורטל לא מכיר', paid: 'hand', portalClient: false, sync: false },
];
const ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
const list = (id) => ({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: '' } } });
const FULL_REFUND = /החזר מלא|תקבלו החזר/;

const lizi = await startLizi();
try { (await code('client-mode/handler.js'))._setDepsForTest({ quietMs: 1500 }); } catch {}
const q = (sql) => lizi.psql(`\\pset tuples_only on\n\\pset format unaligned\n${sql}`).trim();
const tables = q(`select string_agg(quote_ident(relname), ',') from pg_stat_user_tables where schemaname='public' and n_live_tup=0 and relname not in ('businesses','business_profiles');`);
const resetMemory = async () => {
  for (const [f, fn, arg] of [['client-mode/x2-menus.js', '_setDepsForTest', {}], ['client-mode/x2-last-question.js', '_clearForTest'],
    ['coexistence.js', '_clearInboundForTest'], ['sent-ids.js', '_clearSentIdsForTest'], ['modules/booster.js', '_clearStatusCacheForTest']]) {
    try { const m = await code(f); m[fn]?.(arg); } catch {}
  }
};

const cells = [];
for (const kind of KINDS) {
  for (const n of DAYS) {
    const t0 = Date.now();
    const seeded = await seedLead({ status: 'x2_live', paid: kind.paid, portalClient: kind.portalClient, sync: false });
    if (kind.paid === 'auto') {
      const at = ago(n);
      try { await db().update('leads', `id=eq.${seeded.leadId}`, { paid_at: at, first_payment_at: at }); } catch { await db().update('leads', `id=eq.${seeded.leadId}`, { paid_at: at }); }
    }
    if (kind.sync) await syncPortal({ clientIds: seeded.clientId ? [seeded.clientId] : [], leadIds: [seeded.leadId] });
    if (tables) lizi.psql(`truncate ${tables} cascade;`);
    await lizi.clearGateCache();
    await resetMemory();
    const lead = (await db().select('leads', `select=status,paid_at,first_payment_at&id=eq.${seeded.leadId}`))[0] ?? null;
    const portal = d1(`SELECT json_extract(state,'$.status') AS status, json_extract(state,'$.paid_at') AS paid_at, json_extract(state,'$.refund_until') AS refund_until FROM x_state ORDER BY updated_at DESC LIMIT 1`)[0] ?? null;
    const r = await lizi.turn(list('x2m:bill:cancel'), { ms: 15000, quiet: 1500 });
    const t = { wa: r.wa.filter((w) => w.method === 'POST').map((w) => ({ text: lizi.waText(w).slice(0, 400), buttons: lizi.waButtons(w).map((b) => `${b.id}|${b.title}`) })), tg: r.tg.map((x) => String(x.body?.text ?? '').slice(0, 300)) };
    const buttons = t.wa.flatMap((w) => w.buttons ?? []);
    const text = t.wa.map((w) => w.text).join(' ‖ ');
    const offered = FULL_REFUND.test(text) || buttons.some((b) => /^x2x:yes\|.*החזר/.test(b));
    const problems = [];
    if (!t.wa.length) problems.push('אין תשובה');
    if (n >= 30 && offered) problems.push(`אחרי ${n} יום הוצע החזר מלא`);
    if (n < 30 && kind.paid === 'auto' && !offered) problems.push(`אחרי ${n} יום לא הוצע החזר`);
    if (kind.paid === 'hand' && offered) problems.push('סומן ידנית והוצע החזר בלי תאריך ידוע');
    cells.push({ kind: kind.key, label: kind.label, days: n, ms: Date.now() - t0, lead, portal, wa: t.wa, tg: t.tg, offered, problems });
    console.info(`${problems.length ? 'FAIL' : 'PASS'}  ${kind.key} × ${n} יום — ${offered ? 'הוצע החזר' : 'לא הוצע החזר'} · ${text.replace(/\n/g, ' ').slice(0, 90)} {booster paid ${lead?.first_payment_at ?? lead?.paid_at ?? '-'} · portal until ${portal?.refund_until ?? '-'}}${problems.length ? ` · ${problems.join(' · ')}` : ''}`);
  }
}
await clearSeed();
await lizi.stop();
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'refund-days.json'), JSON.stringify({ at: new Date().toISOString(), cells }, null, 2));
const failed = cells.filter((c) => c.problems.length).length;
console.info(`HQ_REAL refund-days · ${cells.length} cells · ${failed} failed`);
process.exit(failed ? 1 : 0);
