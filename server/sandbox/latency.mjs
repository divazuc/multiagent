// Latency bench (task 64bdb9c3, 26.12): how long a paying express client waits for Lizi's answer, with the delays
// measured live on 26.12 injected (DB 250 ms a query, Booster 700 ms, portal 400 ms, Meta 1100 ms a send) and the REAL
// quiet windows of handler.js (not shortened). The live shape: a client the portal knows by phone only (x_state, no
// contact), Booster at x2_sketch_review, the live switches (client mode off, shadow on). No model, no network: the
// sandbox world (world.js) with its fakes, plus the contact gate of index.js (relay/intercept.js) in front.
//
//   node sandbox/latency.mjs [--out before|after] [--only hi,status,…] [--warm]
//
// Prints one table row per case (ms from the webhook to Lizi's last send) and writes sandbox/out/latency-<out>.json
// with the answers too, so a before/after run can prove no answer changed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const guard = await import('./guard.js');
guard.install();
const { createWorld, PNID, FROM, BIZ } = await import('./world.js');
const intercept = await import('../lib/relay/intercept.js');

const LATENCY = { db: 250, booster: 700, portal: 400, meta: 1100 };
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const OUT = arg('out', 'run');
const ONLY = arg('only', null)?.split(',');
// --warm: the container answered another message in the last minute (the business' one-minute cache is full), as
// on 26.12 when the buttons came 20–40 s after "היי". Without it every case starts with that cache empty.
const WARM = process.argv.includes('--warm');

const CASES = [
  { id: 'hi', label: '"היי"', msg: (w) => w.msg.text('היי') },
  { id: 'status', label: '"מה המצב?"', msg: (w) => w.msg.text('מה המצב?') },
  { id: 'rep', label: '"נציג"', msg: (w) => w.msg.text('נציג') },
  { id: 'free', label: 'שאלה חופשית', msg: (w) => w.msg.text('אפשר לשנות את הצבע של הכותרת לכחול?') },
  { id: 'materials', label: 'כפתור "שליחת חומרים"', msg: (w) => w.msg.row('x2m:materials', 'שליחת חומרים', { context: null }) },
  { id: 'request', label: 'כפתור "בקשת עדכון"', msg: (w) => w.msg.row('x2m:request', 'בקשת עדכון', { context: null }) },
];

async function runCase(c) {
  const w = await createWorld({ stage: 'paid_by_hand', xState: { status: 'x2_sketch_review' }, quietMs: null, latency: LATENCY });
  // index.js: the contact gate first — the business, its persona, and a fresh business_contacts read (relay).
  const slowDb = w.db;
  if (intercept._realDbWith) intercept._setDbForTest(intercept._realDbWith(slowDb));
  else {
    intercept._setDbForTest({
      async getBusinessByPhoneNumberId(pnid) { const { data } = await slowDb.from('businesses').select('id, name').eq('wa_phone_number_id', pnid).maybeSingle(); return data ?? null; },
      async getPersona(id) { const { data } = await slowDb.from('business_profiles').select('persona').eq('business_id', id).maybeSingle(); return data?.persona ?? null; },
    });
  }
  intercept._setHandlerForTest(async ({ business }) => {
    await slowDb.from('business_contacts').select('*').eq('business_id', business.id).maybeSingle();
    return false; // not a listed contact of the business
  });
  if (WARM) {
    const gate = await import('../lib/client-mode/gate.js');
    const g = gate._realDbWith(slowDb);
    const r = intercept._realDbWith?.(slowDb);
    await r?.getBusinessByPhoneNumberId(PNID); await r?.getPersona(BIZ);
    await g.getBusinessByPhoneNumberId(PNID); await g.isClientModeEnabled(BIZ);
  }
  const message = c.msg(w);
  const t0 = Date.now();
  const consumed = await intercept.interceptContactMessage({ phoneNumberId: PNID, from: FROM, text: message.text?.body ?? '', contextId: null });
  if (consumed) throw new Error(`${c.id}: the contact gate consumed the message`);
  await w.say(message);
  const sends = w.sent.filter((s) => s.realAt);
  const notes = w.notes.map((n) => n.text);
  return {
    id: c.id, label: c.label,
    firstMs: sends.length ? sends[0].realAt - t0 : null,
    lastMs: sends.length ? sends.at(-1).realAt - t0 : null,
    answers: w.sent.map((s) => ({ kind: s.kind, text: s.text ?? null, buttons: (s.buttons ?? s.rows ?? []).map((b) => b.title) })),
    notes,
  };
}

const rows = [];
for (const c of CASES) {
  if (ONLY && !ONLY.includes(c.id)) continue;
  const r = await runCase(c);
  rows.push(r);
  console.log(`${r.label.padEnd(24)} ${String(r.lastMs).padStart(6)} ms  (${r.answers.length} sends, ${r.notes.length} lines to Diva)`);
}
fs.mkdirSync(path.join(HERE, 'out'), { recursive: true });
fs.writeFileSync(path.join(HERE, 'out', `latency-${OUT}.json`), JSON.stringify({ latency: LATENCY, biz: BIZ, rows }, null, 2));
process.exit(0);
