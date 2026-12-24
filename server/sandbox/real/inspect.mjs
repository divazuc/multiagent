// Read the three databases of the real environment, for checks after every step:
//   portalBot(path, body?)  — a signed call to the portal's /bot API, as Lizi makes it (BOT_SECRET)
//   d1(sql)                 — a read of the portal's local D1 (wrangler d1 execute --local)
//   booster()               — PostgREST of Booster's local test DB (seed.mjs db())
// Lizi's own DB is in the run's process (lizi.mjs: env.psql).
//   node sandbox/real/inspect.mjs lookup | state | d1 "<sql>"
import crypto from 'node:crypto';
import path from 'node:path';
import { PHONE, URLS, readState } from './config.mjs';
import { d1 } from './d1.mjs';

export { d1 };
import { db } from './seed.mjs';

export const booster = db;

export async function portalBot(p, body) {
  const s = readState();
  const raw = body === undefined ? '' : JSON.stringify(body);
  const t = String(Math.floor(Date.now() / 1000));
  const n = crypto.randomUUID();
  const sig = crypto.createHmac('sha256', s.secrets.botSecret).update(`${t}.${n}.${raw}`).digest('hex');
  const r = await fetch(`${URLS.portal}${p}`, {
    method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : raw,
    headers: { 'x-bridge-timestamp': t, 'x-bridge-nonce': n, 'x-bridge-signature': sig, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, body: json ?? text };
}


if (process.argv[1] && path.basename(process.argv[1]) === 'inspect.mjs') {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'lookup') console.info(JSON.stringify(await portalBot('/bot/lookup', { phone: PHONE })));
  else if (cmd === 'state') console.info(JSON.stringify(await portalBot(`/bot/x/state?phone=${PHONE}`)));
  else if (cmd === 'd1') console.info(JSON.stringify(d1(arg), null, 1));
  else console.info('usage: inspect.mjs lookup | state | d1 "<sql>"');
}
