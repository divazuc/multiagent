// Lizi in the real environment: index.js of THIS worktree, in this process, on her own local DB (Postgres + PostgREST
// in Docker, ../fullserver/db.mjs), calling the real Booster and portal that up.mjs started. Only WhatsApp, Telegram
// and the model are answered here (recorded, never reached); Morning is never called by Lizi. Every other host is
// refused twice: by the fetch below and, under it, by egress-guard.cjs at the socket.
//
//   const lizi = await startLizi();  await lizi.inbound(lizi.text('היי'));  …  await lizi.stop();
//
// Import nothing of the bot before startLizi(): some modules read process.env when they load.
import crypto from 'node:crypto';
import { LIVE_DB, LIVE_ENV, LIVE_UNSET } from '../live-switches.js';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { BOOSTER_DIR, EGRESS_LOG, LIZI_CODE, PHONE, PORTS, SECRET_NAME, URLS, isLoopback, readState } from './config.mjs';

const FROM = '972528250088'; // Diva's own number, as Meta sends it
const PNID = 'real-sandbox-pnid';

// The live switches by default (sandbox/live-switches.js, task b7c3e912): REAL_SHADOW / REAL_CLIENT_MODE = on|off override.
export async function startLizi({ shadow = process.env.REAL_SHADOW ? process.env.REAL_SHADOW === 'on' : LIVE_DB.client_shadow,
  clientMode = process.env.REAL_CLIENT_MODE ? process.env.REAL_CLIENT_MODE === 'on' : LIVE_DB.client_mode_enabled, verbose = !!process.env.REAL_VERBOSE, env: extraEnv = {} } = {}) {
  const state = readState();
  if (!state?.pids?.booster) throw new Error('real environment is not up — run sandbox/real/up.mjs');
  const S = state.secrets;

  // ── 1. the socket guard of this process, then no real secret in the env ──
  // REAL_MODEL=on (task ef6cb346): the model is the real one. Its key comes from the worktree's .env.local
  // (node --env-file), is kept in this process only, and api.anthropic.com is the one outside host it may reach.
  // Every call is priced; past REAL_MODEL_BUDGET dollars (default 3) the model answers "overloaded" again.
  const realModel = process.env.REAL_MODEL === 'on';
  const modelKey = realModel ? process.env.ANTHROPIC_API_KEY : null;
  if (realModel && !modelKey) throw new Error('REAL_MODEL=on needs ANTHROPIC_API_KEY (node --env-file=.env.local …)');
  const budget = Number(process.env.REAL_MODEL_BUDGET ?? 3);
  process.env.EGRESS_LOG = EGRESS_LOG;
  process.env.EGRESS_WHO = 'lizi';
  if (realModel) process.env.EGRESS_ALLOW = 'api.anthropic.com';
  createRequire(import.meta.url)('./egress-guard.cjs');
  for (const k of Object.keys(process.env)) if (SECRET_NAME.test(k)) delete process.env[k];
  process.env.FS_PG_PORT = String(PORTS.liziPg);
  process.env.FS_REST_PORT = String(PORTS.liziRest);

  const nativeFetch = globalThis.fetch.bind(globalThis);
  const db = await import('../fullserver/db.mjs');
  const dbInfo = await db.up({ fetchFn: nativeFetch });
  process.on('exit', () => db.down({ quiet: true })); // also on a crash: her DB never outlives the run
  const BIZ = crypto.randomUUID();
  for (const k of LIVE_UNSET) if (!(k in extraEnv)) delete process.env[k]; // set again below where this stack needs it
  Object.assign(process.env, {
    SUPABASE_URL: 'http://db.lizi.invalid', SUPABASE_SERVICE_KEY: dbInfo.serviceKey, SUPABASE_ANON_KEY: dbInfo.serviceKey,
    PORTAL_URL: URLS.portal, BOT_SECRET: S.botSecret,
    BOOSTER_BASE_URL: URLS.booster, BOOSTER_BOT_LOOKUP_SECRET: S.lookupSecret, BOT_WEBHOOK_SECRET: S.webhookSecret,
    PUBLIC_BASE_URL: URLS.lizi, PORT: String(PORTS.lizi),
    WHATSAPP_APP_SECRET: S.whatsappAppSecret, WHATSAPP_ACCESS_TOKEN: 'local-fake-whatsapp-token', WHATSAPP_PHONE_NUMBER_ID: PNID,
    TELEGRAM_BOT_TOKEN: 'local-fake-telegram-token', TELEGRAM_CHAT_ID: '1',
    ANTHROPIC_API_KEY: modelKey ?? 'local-fake-anthropic-key', // mocked below unless REAL_MODEL=on
    DIVAZ_BUSINESS_ID: BIZ, STUDIO_AUTH_REQUIRED: 'true', ADMIN_API_KEY: S.adminKey, CRON_SECRET: S.cronSecret,
    ...LIVE_ENV, LIZI_X2_BUSINESS_ID: BIZ,
    ...extraEnv,
  });

  // ── 2. the outside world: three hosts answered here, loopback passed through, the rest refused ──
  const rec = { wa: [], telegram: [], model: [], booster: [], portal: [], blocked: [], cost: { usd: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, refused: 0 } };
  const { priceUsage } = realModel ? await import(pathToFileURL(path.join(LIZI_CODE, 'lib/model-usage.js')).href) : {};
  // The budget holds for the whole round, across the batches: every priced call is added to one ledger file.
  const LEDGER = path.resolve(path.dirname(EGRESS_LOG), 'model-ledger.json');
  const ledger = () => { try { return JSON.parse(fs.readFileSync(LEDGER, 'utf8')); } catch { return { usd: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 }; } };
  const spentBefore = realModel ? ledger().usd : 0;
  let waSeq = 0;
  const media = new Map(); // id → { bytes, mime }: what a client's photo / file / voice note downloads as
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const bodyOf = (init) => { try { return JSON.parse(init?.body ?? 'null'); } catch { return typeof init?.body === 'string' ? init.body : null; } };
  // Booster's app/api tree of the clone: a path is a route when each segment is a folder or a [dynamic] one.
  const boosterHasRoute = (pathname) => {
    let dir = path.join(BOOSTER_DIR, 'app');
    for (const seg of pathname.split('/').filter(Boolean)) {
      if (fs.existsSync(path.join(dir, seg))) { dir = path.join(dir, seg); continue; }
      const dyn = fs.existsSync(dir) ? fs.readdirSync(dir).find((d) => /^\[.+\]$/.test(d)) : null;
      if (!dyn) return false;
      dir = path.join(dir, dyn);
    }
    return fs.existsSync(path.join(dir, 'route.ts')) || fs.existsSync(path.join(dir, 'route.js'));
  };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? String(input));
    const method = (init.method ?? input?.method ?? 'GET').toUpperCase();
    if (url.hostname === 'db.lizi.invalid') return nativeFetch(`${dbInfo.restUrl}${url.pathname.replace(/^\/rest\/v1/, '')}${url.search}`, init);
    if (url.hostname === 'graph.facebook.com') {
      const b = bodyOf(init);
      rec.wa.push({ at: Date.now(), method, path: url.pathname, body: b });
      if (method === 'POST' && /\/messages$/.test(url.pathname)) return json({ messages: [{ id: `wamid.real-${++waSeq}` }] });
      const mid = method === 'GET' ? url.pathname.split('/').pop() : null; // a media the case registered (lizi.addMedia)
      if (mid && media.has(mid)) { const m = media.get(mid); return json({ url: `https://lookaside.fbsbx.com/real-env/${mid}`, mime_type: m.mime, file_size: m.bytes.length, id: mid }); }
      return json({ error: { message: 'sandbox: no media' } }, 404);
    }
    if (url.hostname === 'lookaside.fbsbx.com') { // the second hop of a WhatsApp media download: the bytes, answered here
      const m = media.get(url.pathname.split('/').pop());
      return m ? new Response(m.bytes, { status: 200, headers: { 'content-type': m.mime } }) : new Response('gone', { status: 404 });
    }
    if (url.hostname === 'api.telegram.org') { rec.telegram.push({ at: Date.now(), body: bodyOf(init) }); return json({ ok: true, result: { message_id: 1 } }); }
    if (url.hostname === 'api.anthropic.com' && realModel && spentBefore + rec.cost.usd < budget) {
      const started = Date.now();
      const res = await nativeFetch(input, init);
      const out = await res.clone().json().catch(() => null);
      const u = out?.usage ?? {};
      const model = out?.model ?? bodyOf(init)?.model;
      // An unpriced model (a fallback) is priced as the dearest one we know, so the stop never comes late.
      const usd = priceUsage({ model, ...u }) ?? priceUsage({ model: 'claude-sonnet-4-6', ...u }) ?? 0;
      Object.assign(rec.cost, { usd: rec.cost.usd + usd, input: rec.cost.input + (u.input_tokens ?? 0), output: rec.cost.output + (u.output_tokens ?? 0),
        cacheRead: rec.cost.cacheRead + (u.cache_read_input_tokens ?? 0), cacheWrite: rec.cost.cacheWrite + (u.cache_creation_input_tokens ?? 0), calls: rec.cost.calls + 1 });
      rec.model.push({ at: started, path: url.pathname, status: res.status, model, usd, ms: Date.now() - started, real: true });
      const L = ledger();
      fs.writeFileSync(LEDGER, JSON.stringify({ usd: L.usd + usd, input: L.input + (u.input_tokens ?? 0), output: L.output + (u.output_tokens ?? 0),
        cacheRead: L.cacheRead + (u.cache_read_input_tokens ?? 0), cacheWrite: L.cacheWrite + (u.cache_creation_input_tokens ?? 0), calls: L.calls + 1 }));
      return res;
    }
    if (url.hostname === 'api.anthropic.com') {
      if (realModel) rec.cost.refused++;
      rec.model.push({ at: Date.now(), path: url.pathname, ...(realModel ? { overBudget: true } : {}) });
      return json({ type: 'error', error: { type: 'overloaded_error', message: 'real-env: the model is mocked' } }, 529);
    }
    if (isLoopback(url.hostname)) { // this machine: Booster, the portal, Lizi herself, the test DBs
      const to = Number(url.port) === PORTS.booster ? rec.booster : Number(url.port) === PORTS.portal ? rec.portal : null;
      // A Booster API route its live code does not have yet (e.g. /api/bot/x2/materials, a handoff of 315f7bcd): a JSON
      // 404 here, as production answers it — a real call would make `next dev` render its not-found page, whose font
      // import breaks every later route of that dev server (24.12: all by-ref answers turned into 500).
      if (Number(url.port) === PORTS.booster && url.pathname.startsWith('/api/') && !boosterHasRoute(url.pathname)) {
        to.push({ at: Date.now(), method, path: url.pathname + url.search, status: 404, ms: 0, missing: true });
        return json({ error: 'not_found' }, 404);
      }
      const started = Date.now();
      const res = await nativeFetch(input, init);
      to?.push({ at: started, method, path: url.pathname + url.search, status: res.status, ms: Date.now() - started });
      return res;
    }
    rec.blocked.push(`${method} ${url.hostname}${url.pathname}`);
    throw new TypeError(`real-env: blocked fetch to ${url.hostname}`);
  };

  // ── 3. Diva's business, as the switches expect it ─────────────────────────
  const { psql } = dbInfo;
  psql(`insert into businesses (id, name, status, wa_phone_number_id) values ('${BIZ}', 'דיוה אוסט בניית אתרים', 'active', '${PNID}');
        insert into business_profiles (business_id, client_mode_enabled, client_shadow) values ('${BIZ}', ${clientMode}, ${shadow});`);

  // ── 4. boot index.js ──────────────────────────────────────────────────────
  const logs = [];
  for (const lvl of ['log', 'info', 'warn', 'error']) {
    const orig = console[lvl].bind(console);
    console[lvl] = (...a) => {
      const line = a.map((x) => (typeof x === 'string' ? x : x?.message ?? JSON.stringify(x))).join(' ');
      logs.push(`[${lvl}] ${line}`);
      if (verbose || lvl === 'info' && /^\[(real|PASS|FAIL)/.test(line) || /^(PASS|FAIL)\s/.test(line) || /^HQ_/.test(line)) orig(...a);
    };
  }
  await import(pathToFileURL(path.join(LIZI_CODE, 'index.js')).href);
  const base = URLS.lizi;
  for (let i = 0; ; i++) {
    try { if ((await nativeFetch(`${base}/health`)).ok) break; } catch {}
    if (i > 150) throw new Error('Lizi did not start');
    await new Promise((r) => setTimeout(r, 100));
  }

  // ── helpers for the runs ──────────────────────────────────────────────────
  const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));
  const metaBody = (message) => ({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '972559489893', phone_number_id: PNID },
    contacts: [{ profile: { name: 'דיוה' }, wa_id: FROM }],
    messages: [{ from: FROM, id: `wamid.in-${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), ...message }],
  } }] }] });
  async function inbound(message) {
    const raw = JSON.stringify(metaBody(message));
    const sig = 'sha256=' + crypto.createHmac('sha256', process.env.WHATSAPP_APP_SECRET).update(raw).digest('hex');
    const send = () => nativeFetch(`${base}/wa-inbound`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
    // A kept-alive socket the server already closed (Node's 5 s keep-alive) resets before the request is read: once more.
    const r = await send().catch((e) => (e?.cause?.code === 'ECONNRESET' ? send() : Promise.reject(e)));
    return { status: r.status, body: await r.json().catch(() => null) };
  }
  const mark = () => ({ wa: rec.wa.length, tg: rec.telegram.length, bo: rec.booster.length, po: rec.portal.length, model: rec.model.length, logs: logs.length, blocked: rec.blocked.length });
  const since = (m) => ({ wa: rec.wa.slice(m.wa), tg: rec.telegram.slice(m.tg), bo: rec.booster.slice(m.bo), po: rec.portal.slice(m.po), model: rec.model.slice(m.model), logs: logs.slice(m.logs), blocked: rec.blocked.slice(m.blocked) });
  async function waitFor(pred, ms = 8000) { const end = Date.now() + ms; while (Date.now() < end) { if (pred()) return true; await settle(60); } return pred(); }
  // One customer turn: send, wait until Lizi's answer has gone out and things are quiet, return what happened.
  async function turn(message, { ms = 12000, quiet = 1200 } = {}) {
    const m = mark();
    const t0 = Date.now();
    const ack = await inbound(message);
    await waitFor(() => rec.wa.length > m.wa || rec.telegram.length > m.tg, ms);
    // The time to the first message out (the client's, else Diva's): the reply time, without the settle below.
    const firstMs = rec.wa.length > m.wa || rec.telegram.length > m.tg ? Date.now() - t0 : null;
    let last = rec.wa.length + rec.telegram.length;
    for (;;) { await settle(quiet); const now = rec.wa.length + rec.telegram.length; if (now === last) break; last = now; }
    return { ack, firstMs, ...since(m) };
  }

  return {
    BIZ, PHONE, FROM, rec, logs, psql, dbInfo, nativeFetch, inbound, turn, mark, since, waitFor, settle,
    text: (body) => ({ type: 'text', text: { body } }),
    // A media message of the client: registers its bytes (so Lizi's download works) and returns the inbound message.
    addMedia(type, { id = `media-${crypto.randomUUID()}`, caption, filename, bytes, mime } = {}) {
      const def = { image: [Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(300)]), 'image/jpeg'],
        document: [Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(300)]), 'application/pdf'],
        audio: [Buffer.concat([Buffer.from('OggS'), Buffer.alloc(40), crypto.randomBytes(200)]), 'audio/ogg'] }[type];
      media.set(id, { bytes: bytes ?? def[0], mime: mime ?? def[1] });
      return { type, [type]: { id, mime_type: mime ?? def[1], ...(caption ? { caption } : {}), ...(filename ? { filename } : {}), ...(type === 'audio' ? { voice: true } : {}) } };
    },
    tap: (id, title, contextId = `wamid.real-${waSeq}`) => ({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } }, context: { id: contextId } }),
    voice: (id = `media-${crypto.randomUUID()}`) => ({ type: 'audio', audio: { id, mime_type: 'audio/ogg; codecs=opus', voice: true } }),
    waText: (m) => m?.body?.text?.body ?? m?.body?.interactive?.body?.text ?? (m?.body?.template ? `[template ${m.body.template.name}]` : JSON.stringify(m?.body ?? '').slice(0, 120)),
    // reply buttons, and the rows of a list message (the menus: "תפריט", "שליחת חומרים" — 24.12, read as buttons)
    waButtons: (m) => [
      ...(m?.body?.interactive?.action?.buttons ?? []).map((b) => ({ id: b.reply?.id, title: b.reply?.title })),
      ...(m?.body?.interactive?.action?.sections ?? []).flatMap((sec) => sec.rows ?? []).map((r) => ({ id: r.id, title: r.title })),
    ],
    errors: (lines) => lines.filter((l) => /^\[error\]/.test(l)),
    // The gate keeps "not a contact" a minute. Never move the clock instead: the portal refuses a signature from the future.
    async clearGateCache() { (await import(pathToFileURL(path.join(LIZI_CODE, 'lib/client-mode/gate.js')).href))._clearCacheForTest(); },
    async stop() { db.down({ quiet: true }); },
  };
}
