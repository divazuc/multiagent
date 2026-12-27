// The sandbox world (spec 2026-12-23 "lizi tester sandbox" §6): Lizi's REAL
// code — the client gate and everything behind it — runs in this process with
// every test seam wired to ONE fake world:
//
//   Booster  — a lead by stage (new … revisions), extend / opt-out / start /
//              sketch / request choice, and a Booster event into the outbox;
//   portal   — /bot/lookup (contact or not), login codes (3 an hour), the
//              express state, the client agent's tools (eval.js fakePortal);
//   recorder — everything Lizi "sends": text, buttons, list, template, code,
//              and every line to Diva (notify / Telegram / Booster alert);
//   memdb    — one in-memory database under every module's own store code;
//   clock    — world.now(), moved by world.tick(ms) ("3 days later" in a call);
//   failures — world.fail.booster / .portal / .codes = null | 'down' | 'error'.
//
// No behaviour of Lizi changes: only the seams the code already exposes are set.
// guard.install() must have run first (run.mjs does it; tests import ./setup.js).

import crypto from 'node:crypto';
import { LIVE_DB, LIVE_ENV, LIVE_UNSET } from './live-switches.js';
import { memDb } from './memdb.js';
import { ONLY_PHONE } from './guard.js';
import { x2Outbound } from '../lib/client-mode/x2-texts.js';
import * as lastQ from '../lib/client-mode/x2-last-question.js';

export const BIZ = '86efa161-sandbox';
export const PNID = 'sandbox-pnid';
export const FROM = ONLY_PHONE;            // 972528250088 — Diva's own number, the only phone here
export const PHONE = '0528250088';
export const QUESTIONNAIRE_URL = 'https://divazuc.com/express/questionnaire';

// Booster lead by stage. Before payment the lead is not a portal contact (X2 flow);
// from 'paid' on it is a contact and reaches client mode.
export const STAGES = {
  new: { lead: null, contact: false },
  questionnaire: { lead: { status: 'x2_filling', requiredMissing: ['logo'], price: null }, contact: false },
  pay: { lead: { status: 'x2_checkout', requiredMissing: [], price: 1490, business: 'עסק בדיקה' }, contact: false },
  paid: { lead: { status: 'x2_paid' }, contact: true },
  // Marked paid by hand in Booster, the portal does not know the phone (Diva 24.12 12:42, lead 49327767): X2 flow, never client mode.
  paid_by_hand: { lead: { status: 'x2_sketch_review' }, contact: false },
  // After the confirm, before "הסקיצות מוכנות" (Booster x2_sketching, stage 3).
  sketching: { lead: { status: 'x2_sketching' }, contact: true },
  sketches: { lead: { status: 'x2_sketches_sent' }, contact: true },
  revisions: { lead: { status: 'x2_revisions' }, contact: true },
  building: { lead: { status: 'x2_building' }, contact: true },
  live: { lead: { status: 'x2_live' }, contact: true },
};

const FAIL_ERR = { down: () => new Error('sandbox: service down (timeout)'), error: () => new Error('sandbox: service error 500') };

let mods = null;
async function load() {
  if (mods) return mods;
  const [gate, x2, confirm, menus, sketch, choice, outbox, updates, handler, notify, shadow, playbook, coex, evalMod] = await Promise.all([
    import('../lib/client-mode/gate.js'), import('../lib/client-mode/x2-entry.js'), import('../lib/client-mode/x2-confirm.js'),
    import('../lib/client-mode/x2-menus.js'), import('../lib/client-mode/x2-sketch.js'), import('../lib/client-mode/x2-request-choice.js'),
    import('../lib/client-mode/x2-outbox.js'), import('../lib/client-mode/updates.js'), import('../lib/client-mode/handler.js'),
    import('../lib/client-mode/notify.js'), import('../lib/client-mode/shadow.js'), import('../lib/client-mode/playbook.js'),
    import('../lib/coexistence.js'), import('../lib/client-mode/eval.js'),
  ]);
  // Modules a branch that is not live yet may add (x2-taps / x2-paycheck: 36765f8c): wired when present.
  const [taps, paycheck, followups, glitch, optout, collect] = await Promise.all([
    import('../lib/client-mode/x2-taps.js').catch(() => null), import('../lib/client-mode/x2-paycheck.js').catch(() => null),
    import('../lib/client-mode/x2-followups.js').catch(() => null), import('../lib/client-mode/x2-glitch.js').catch(() => null),
    import('../lib/client-mode/x2-optout.js').catch(() => null), import('../lib/client-mode/x2-collect.js').catch(() => null),
  ]);
  mods = { gate, x2, confirm, menus, sketch, choice, outbox, updates, handler, notify, shadow, playbook, coex, evalMod, taps, paycheck, followups, glitch, optout, collect };
  return mods;
}

export async function createWorld({
  stage = 'new', lead, contact, xState = null, clientMode = LIVE_DB.client_mode_enabled, shadowMode = LIVE_DB.client_shadow, start = Date.now(),
  env: envExtra = {}, agent = null, portalTools = null, quietMs = 20, transcript = null,
  // The latency bench (sandbox/latency.mjs, task 64bdb9c3): { db, booster, portal, meta } ms added to every call of that
  // kind, so the bench measures the real code's waits. null = no delay (every other use of the world).
  latency = null,
} = {}) {
  const m = await load();
  const st = STAGES[stage];
  if (!st) throw new Error(`world: unknown stage ${stage}`);

  let now = start;
  let waSeq = 0;
  const sent = [];      // { kind: text|buttons|list|template|code, to, text?, buttons?, ..., wa_id, at, source }
  const notes = [];     // lines to Diva: { source, kind, text, at }
  const booster = [];   // calls into Booster: { fn, args }
  const portal = [];    // calls into the portal: { fn, args }
  const fail = { booster: null, portal: null, codes: null, lookup: null };
  const state = {
    lead: lead !== undefined ? lead : (st.lead ? { ...st.lead } : null),
    contact: contact !== undefined ? contact
      : st.contact ? { name: 'דיוה', clients: [{ client_ref: 'c-sandbox', client_name: 'עסק בדיקה', contact_name: 'דיוה' }] } : null,
    xState: xState ?? (st.contact ? { status: st.lead.status } : null),
    extended: false,
    transcript,
  };
  const failIf = (svc) => { if (fail[svc]) throw FAIL_ERR[fail[svc]](); };
  const sleep = (ms) => (ms ? new Promise((r) => setTimeout(r, ms)) : null);
  const trace = (what) => { if (process.env.LATENCY_TRACE) console.error(`[trace] ${Date.now() % 100000} ${what}`); };
  const slow = (kind, fn) => (latency?.[kind] ? async (...a) => { trace(`${kind} start`); await sleep(latency[kind]); trace(`${kind} end`); return fn(...a); } : fn);

  // ── env the bot's switches read (fake secrets stay from guard.install) ──
  // The live switches by default (sandbox/live-switches.js, task b7c3e912); a case's own env wins.
  for (const k of LIVE_UNSET) if (!(k in envExtra) && k !== 'PORTAL_URL') delete process.env[k]; // PORTAL_URL: the guard's fake host
  Object.assign(process.env, LIVE_ENV, { LIZI_X2_BUSINESS_ID: BIZ, X2_QUESTIONNAIRE_URL: QUESTIONNAIRE_URL }, envExtra);
  const env = { ...process.env };

  // ── one database ──
  const db = memDb({ now: () => now });
  if (latency?.db) {
    const from = db.from.bind(db);
    db.from = (t) => {
      const b = from(t);
      trace(`db ${t}`);
      const then = b.then.bind(b);
      b.then = (res, rej) => sleep(latency.db).then(() => then(res, rej));
      return b;
    };
  }
  db.tables.businesses = [{ id: BIZ, wa_phone_number_id: PNID, name: 'דיוה אוסט בניית אתרים' }];
  db.tables.business_profiles = [{ business_id: BIZ, client_mode_enabled: clientMode, client_shadow: shadowMode }];

  // ── the recorder ──
  const rec = (kind, source) => async (args = {}) => {
    if (latency?.meta) await sleep(latency.meta);
    const wa_id = `wamid.sandbox-${++waSeq}`;
    if (args.to && String(args.to).replace(/\D/g, '') !== FROM) throw new Error(`sandbox: a send to a phone that is not Diva's (${args.to})`);
    // What lib/wa-send.js does at the exit (x2Outbound): no voice line, no "הכל עובד" / "הכל בסדר"; templates as they are.
    if (kind === 'text' || kind === 'buttons' || kind === 'list') {
      const o = x2Outbound({ text: args.text, buttons: kind === 'list' ? args.rows : args.buttons });
      args = { ...args, text: o.text, ...(kind === 'list' ? { rows: o.buttons } : { buttons: o.buttons }) };
      if (kind === 'buttons' && !o.buttons?.length) kind = 'text';
    }
    sent.push({ kind, source, ...structuredClone(args), wa_id, at: now, ...(latency ? { realAt: Date.now() } : {}) });
    // …and what it remembers there: the chat's last question with buttons (x2-last-question.js).
    if (kind === 'buttons') lastQ.rememberQuestion(args.to, wa_id, 'buttons', { ...args, businessId: args.businessId ?? BIZ }, (args.buttons ?? []).map((b) => b.id), now);
    if (kind === 'list') lastQ.rememberQuestion(args.to, wa_id, 'list', { ...args, businessId: args.businessId ?? BIZ }, (args.rows ?? []).map((r) => r.id), now);
    if (kind === 'template') {
      const ids = Array.isArray(args.buttonParams) ? args.buttonParams.filter((b) => b?.sub_type === 'quick_reply').map((b) => String(b.value))
        : Array.isArray(args.buttonPayloads) ? args.buttonPayloads.map(String) : [];
      lastQ.rememberQuestion(args.to, wa_id, 'template', { ...args, businessId: args.businessId ?? BIZ }, ids, now);
    }
    return { messages: [{ id: wa_id }] };
  };
  const note = (source) => async (a, b) => {
    const [kind, text] = b === undefined ? ['question', a] : [a, b];
    notes.push({ source, kind, text: typeof text === 'string' ? text : JSON.stringify(text), at: now });
    return true;
  };
  const io = (source, extra = {}) => ({
    sendText: rec('text', source), sendButtons: rec('buttons', source), sendList: rec('list', source),
    sendCode: rec('code', source), sendTemplate: rec('template', source),
    notify: note(source),
    async saveOut(row) { await db.from('client_messages').insert(row); },
    ...extra,
  });

  // ── Booster ──
  const lookupLead = slow('booster', async () => { booster.push({ fn: 'lookupLead' }); failIf('booster'); return state.lead ? { ...state.lead } : null; });
  const boosterCall = (fn, answer) => slow('booster', async (args) => {
    booster.push({ fn, args });
    if (fail.booster === 'down') return { ok: false, error: 'timeout' };
    if (fail.booster === 'error') return { ok: false, error: 'http_500' };
    return answer(args);
  });
  const extendLead = boosterCall('extendLead', () => {
    if (state.extended) return { ok: false, error: 'already_extended' };
    state.extended = true;
    return { ok: true, keepUntil: new Date(now + 3 * 86400e3).toISOString().slice(0, 10) };
  });
  const optOutLead = boosterCall('optOutLead', () => ({ ok: true }));
  // A question for Diva (POST /api/bot/x2/question, Booster 2931ce9b): Booster keeps it and sends Diva its own line.
  const questionLead = boosterCall('questionX2Lead', (args = {}) => {
    notes.push({ source: 'booster-question', kind: 'question', text: `❓ ליזי · שאל/ה: "${args.text ?? ''}"`, at: now });
    return { ok: true, questionId: `q-${crypto.randomUUID()}` };
  });
  const startAction = boosterCall('x2StartAction', () => ({ ok: true, data: {} }));
  // Notes on the sketches before one was chosen: Booster refuses them (no_sketch_chosen). Chosen = a choice through Booster
  // in this world, or the lead already past it (x2_revisions).
  const sketchCall = boosterCall('sketchX2Lead', (args = {}) => {
    if (args.action === 'choice') state.sketchChosen = true;
    if (args.action === 'notes' && state.lead?.status === 'x2_sketches_sent' && !state.sketchChosen) return { ok: false, error: 'no_sketch_chosen' };
    return { ok: true };
  });
  // The lead's materials in Booster (POST /api/bot/x2/materials): kept once by the message id, as Booster does.
  const keptMaterials = new Set();
  const materialsCall = boosterCall('materialsX2Lead', (args = {}) => {
    const dup = keptMaterials.has(args.messageId);
    keptMaterials.add(args.messageId);
    return { ok: true, duplicate: dup };
  });
  // Booster takes one choice per request; a second one is refused (already_chosen), as in its contract.
  const chosen = new Set();
  const sendChoice = boosterCall('sendX2RequestChoice', (args = {}) => {
    const key = args.requestId ?? args.request_id ?? args.eventId ?? 'one';
    if (chosen.has(key)) return { ok: false, error: 'already_chosen' };
    chosen.add(key);
    return { ok: true, changes: 5 };
  });

  // Booster's immediate pay check (POST /api/bot/x2/pay-check, c93f5a17 rows 1-3): the lead's status as Booster has it;
  // Lizi decides paid from it (checkPaidNow). Down / error → { ok:false } and Lizi falls back to the by-ref status.
  const payCheck = boosterCall('payCheckX2Lead', () => ({ ok: true, paid: false, status: state.lead?.status ?? null }));
  // "השינוי מוכן" answers (POST /api/bot/x2/change, c93f5a17 row 6): one answer per request, as in Booster's contract.
  const changed = new Set();
  const sendChange = boosterCall('sendX2Change', (args = {}) => {
    const key = `${args.requestId ?? 'one'}:${args.action}`;
    if (changed.has(key)) return { ok: false, error: 'already_answered' };
    changed.add(key);
    return { ok: true };
  });
  // "האתר מוכן" answers (POST /api/bot/x2/site, Booster e4ac1a51): one answer per lead. Diva's line is Booster's own.
  let siteAnswer = null;
  const sendSite = boosterCall('sendX2Site', (args = {}) => {
    if (siteAnswer) return { ok: false, error: 'already_answered' };
    siteAnswer = args.action;
    return { ok: true, action: args.action, ...(args.action === 'notes' ? { task_id: 'site-notes', queued: true } : {}) };
  });

  // ── portal ──
  let codes = 0;
  const portalLookup = slow('portal', async (phone) => { portal.push({ fn: 'lookup', args: { phone } }); failIf('lookup'); failIf('portal'); return state.contact; });
  const requestCode = async (args) => {
    const lastHour = portal.filter((c) => c.fn === 'requestCode' && c.at > now - 3600e3).length;
    portal.push({ fn: 'requestCode', args, at: now });
    failIf('codes'); failIf('portal');
    if (lastHour >= 3) return { limited: true }; // the portal's own limit: 3 an hour per phone
    return { code: String(100000 + ++codes) };
  };
  const fetchXState = slow('portal', async (phone) => { portal.push({ fn: 'xState', args: { phone } }); failIf('portal'); return state.xState; });
  // The portal's price list as Booster sends it (approved rows only): the 5-update pack of 17.12, 49 ₪ + VAT, 60 days.
  const ADDONS = [{ key: 'updates_5', name: 'חבילת 5 עדכונים', price_ils: 49, recurring: 'none', status: 'approved', packages: ['x2_landing', 'x2_site'], builds: ['5 בקשות עדכון נוספות', 'לניצול תוך 60 יום מרגע התשלום'] },
    { key: 'extra_sketch', name: 'סקיצה נוספת', price_ils: 99, recurring: 'none', status: 'approved', packages: ['x2_landing', 'x2_site'] }];
  const fake = portalTools ?? m.evalMod.fakePortal({ client: { name: 'עסק בדיקה', sites: ['sandbox.example.com'] }, addons: ADDONS }, now);
  const portalRest = slow('portal', async (method, path, body) => { portal.push({ fn: 'rest', args: { method, path, body } }); failIf('portal'); return { ok: true, updates: [] }; });

  // ── wire every seam ──
  const g = m.gate;
  g._clearCacheForTest();
  g._setDbForTest(g._realDbWith(db));
  g._setPortalLookupForTest(portalLookup);
  g._setBoosterLookupForTest(lookupLead);
  g._setStanddownForTest(null);
  g._setHandlerForTest(null);
  g._setTapForTest(null);
  g._setMenuForTest(null);
  g._setSketchTapForTest(null);
  g._setChoiceForTest(null);
  g._setX2HandlerForTest(null);
  g._setConfirmWaitForTest(null);
  lastQ._clearForTest();
  const resend = (q) => rec(q.kind, 'resend')(q.args);
  g._setResendForTest(resend);

  m.coex._setDbForTest(m.coex._realDbWith(db));
  m.x2._setDbForTest(m.x2._realDbWith(db));
  m.x2._setDepsForTest({ now: () => now, env, io: io('x2-entry'), lookupLead, payCheck, extendLead, optOutLead, requestCode, questionLead });
  m.confirm._setDepsForTest({
    now: () => now, db: m.confirm._realDbWith(db),
    io: io('x2-confirm', {
      standdown: (...a) => m.coex.standdownActive(...a), start: startAction, sketch: sketchCall,
      async transcribe() { return state.transcript ?? null; },
    }),
  });
  // A confirmed update list (x2-collect.js confirmList): live → one request in the portal (POST /bot/x/request; the same
  // changes again join the open one, as the portal does), stage 3 → the lead's materials, 4–5 → the sketch notes.
  const xRequests = [];
  m.collect?._setDepsForTest({
    question: questionLead, materials: materialsCall, sketch: sketchCall,
    tools: {
      async x_request(args = {}) {
        portal.push({ fn: 'x_request', args });
        if (fail.portal) return { ok: false, error: 'portal_down' };
        if (state.xState?.status !== 'x2_live') return { ok: false, error: 'not_live' };
        const same = xRequests.find((r) => JSON.stringify(r.changes) === JSON.stringify(args.changes));
        if (same) return { ok: true, id: same.id, joined: true, over_quota: false, units: 1 };
        const r = { id: `req-${xRequests.length + 1}`, changes: args.changes };
        xRequests.push(r);
        return { ok: true, id: r.id, joined: false, over_quota: false, units: 1 };
      },
    },
  });
  m.menus._setDepsForTest({
    now: () => now, env, fetchXState, lookupLead,
    // The chat's last update list, as the live io (x2-menus.js): without it "בקשת עדכון" opened no list here (task b4a6dc92).
    io: io('x2-menus', {
      async lastList(businessId, sessionId) {
        const { LIST_TYPE } = await import('../lib/client-mode/x2-collect.js');
        const { data } = await db.from('client_messages').select('*')
          .eq('business_id', businessId).eq('session_id', sessionId).eq('direction', 'out').eq('message_type', LIST_TYPE)
          .order('created_at', { ascending: false }).limit(1);
        return data?.[0] ?? null;
      },
    }),
  });
  m.taps?._setDepsForTest({
    now: () => now,
    io: io('x2-taps', {
      standdown: (...a) => m.coex.standdownActive(...a),
      sendChange,
      sendSite,
      async transcribe() { return state.transcript ?? null; },
      async readyRequest(businessId, phone, waMessageId) {
        const { data } = await db.from('x2_outbox_log').select('event_id, key')
          .eq('business_id', businessId).eq('phone', phone).eq('wa_message_id', waMessageId).maybeSingle();
        return data?.key === 'x2_change_ready' ? (/^x2:[^:]+:x2_change_ready:([^:]+)$/.exec(String(data.event_id ?? ''))?.[1] ?? null) : null;
      },
      async lastRow(businessId, from) {
        const { data } = await db.from('client_messages').select('direction, handled, created_at, text')
          .eq('business_id', businessId).eq('session_id', from).order('created_at', { ascending: false }).limit(1).maybeSingle();
        return data ?? null;
      },
      async skipUnsure(businessId, phone, at) {
        await db.from('x2_sessions').update({ last_unsure_at: at }).eq('business_id', businessId).eq('phone', phone);
      },
      // "מאושר, נצא לדרך" after the wait: "already started" only with confirmed_at (task 15d8f57f).
      async session(businessId, phone) {
        const { data } = await db.from('x2_sessions').select('*').eq('business_id', businessId).eq('phone', phone).maybeSingle();
        return data ?? null;
      },
    }),
  });
  m.paycheck?._setDepsForTest({
    now: () => now, env, db: m.paycheck._realDbWith(db),
    io: io('x2-paycheck', { standdown: (...a) => m.coex.standdownActive(...a), lookupLead, payCheck }),
  });
  m.sketch._setDepsForTest({
    io: io('x2-sketch', {
      async choseSketch(b, f) {
        return (db.tables.client_messages ?? []).some((r) => r.business_id === b && r.session_id === f && r.direction === 'out'
          && r.message_type === m.sketch.SKETCH_NOTES_TYPE && String(r.text ?? '').startsWith('מעולה, סקיצה '));
      },
      async lastList(b, f) {
        const row = (db.tables.client_messages ?? []).filter((r) => r.business_id === b && r.session_id === f && r.direction === 'out').at(-1);
        return row?.message_type === m.sketch.SKETCH_LIST_TYPE ? row.text : null;
      },
      async orderedExtra(b, f) {
        return (db.tables.client_messages ?? []).some((r) => r.business_id === b && r.session_id === f && r.direction === 'out'
          && r.message_type === m.sketch.SKETCH_EXTRA_TYPE);
      },
      async sentRounds(b, f) {
        return (db.tables.client_messages ?? []).filter((r) => r.business_id === b && r.session_id === f && r.direction === 'out'
          && r.message_type === m.sketch.SKETCH_SENT_TYPE).length;
      },
    }),
    sketch: sketchCall, resend, portal: fake.tools,
  });
  m.choice._setDepsForTest({
    io: io('x2-request-choice', {
      sendChoice,
      async outboxRow(businessId, phone, waMessageId) {
        const { data } = await db.from('x2_outbox_log').select('event_id, key')
          .eq('business_id', businessId).eq('phone', phone).eq('wa_message_id', waMessageId).maybeSingle();
        return data ?? null;
      },
    }),
  });
  m.outbox._setDepsForTest({
    now: () => now, env, db: m.outbox._realDbWith(db),
    io: io('x2-outbox', { standdown: (...a) => m.coex.standdownActive(...a), lookupLead }),
  });
  m.followups?._setDepsForTest({
    now: () => now, env, db: m.followups._realDbWith(db),
    io: io('x2-followups', { standdown: (...a) => m.coex.standdownActive(...a), lookupLead }),
  });
  m.glitch?._setDepsForTest({ now: () => now, io: io('x2-glitch') });
  // "הסר" of a paying client (Diva 24.12): the real menus and last question of this world.
  m.optout?._setDepsForTest({
    now: () => now,
    io: io('x2-optout', {
      standdown: (...a) => m.coex.standdownActive(...a), lookupLead, resend,
      async session(b, p) { const { data } = await db.from('x2_sessions').select('*').eq('business_id', b).eq('phone', p).maybeSingle(); return data ?? null; },
    }),
  });
  g._setGlitchForTest?.(null);
  m.updates._setDbForTest(m.updates._realDbWith(db));
  m.updates._setDepsForTest({
    now: () => now, portal: portalRest, send: rec('text', 'updates'), sendButtons: rec('buttons', 'updates'),
    sendTemplate: rec('template', 'updates'), sendTelegram: note('telegram'), templatesOn: false,
    standdown: (...a) => m.coex.standdownActive(...a), tools: () => fake.tools,
  });
  m.notify._setDepsForTest({ env, sendTelegram: note('telegram'), postBooster: async ({ kind, text }) => { notes.push({ source: 'booster-alert', kind, text, at: now }); return { ok: true }; } });
  m.shadow._setDbForTest(m.shadow._realDbWith(db));
  m.shadow._setDepsForTest({ now: () => now, send: rec('text', 'shadow'), sendTelegram: note('telegram'), armStanddown: (...a) => m.coex.armStanddown(...a) });
  m.playbook._setSupabaseForTest(db);
  m.handler._setDbForTest(m.handler._realDbWith(db));
  m.handler._setDepsForTest({
    quietMs, send: rec('text', 'client-agent'), sendButtons: rec('buttons', 'client-agent'), sendTelegram: note('telegram'),
    tools: fake.tools,
    question: questionLead,
    media: {
      async download() { return { bytes: Buffer.from('OggS-sandbox'), mime: 'audio/ogg' }; },
      async transcribe() { return state.transcript ?? null; },
      async token() { return 'sandbox-fake-wa-token'; },
    },
    ...(agent ? { agent } : {}),
  });

  // ── the customer's side ──
  const lastSentId = () => sent.at(-1)?.wa_id ?? null;
  const msg = {
    text: (body) => ({ id: `in-${crypto.randomUUID()}`, type: 'text', text: { body } }),
    tap: (id, title, { context = lastSentId() } = {}) => ({
      id: `in-${crypto.randomUUID()}`, type: 'interactive', ...(context ? { context: { id: context } } : {}),
      interactive: { type: 'button_reply', button_reply: { id, title } },
    }),
    row: (id, title, { context = lastSentId() } = {}) => ({
      id: `in-${crypto.randomUUID()}`, type: 'interactive', ...(context ? { context: { id: context } } : {}),
      interactive: { type: 'list_reply', list_reply: { id, title } },
    }),
    voice: ({ id = `media-${crypto.randomUUID()}` } = {}) => ({ id: `in-${crypto.randomUUID()}`, type: 'audio', audio: { id, mime_type: 'audio/ogg; codecs=opus', voice: true } }),
    image: ({ caption = null } = {}) => ({ id: `in-${crypto.randomUUID()}`, type: 'image', image: { id: `media-${crypto.randomUUID()}`, mime_type: 'image/jpeg', ...(caption ? { caption } : {}) } }),
  };

  // Any Meta-shaped message, the way index.js#clientGate hands text and media to the gate.
  async function say(message, profileName = 'דיוה צוקר') {
    const message_ = typeof message === 'string' ? msg.text(message) : message;
    const claimed = await m.gate.routeClientMessage({ phoneNumberId: PNID, from: FROM, message: message_, profileName }, now);
    await settle();
    return claimed;
  }

  // Waits for the client agent's quiet window (handler.js) to fire and finish.
  async function settle(timeoutMs = 120_000) {
    const pending = m.handler._pendingForTest();
    const until = Date.now() + timeoutMs;
    while (pending.size && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
  }

  // Booster sends an event for this lead (sketches ready, payment, a request update …) → the outbox.
  async function boosterEvent(key, params = {}, { eventId = `ev-${crypto.randomUUID()}` } = {}) {
    return m.outbox.deliverX2Message({ eventId, payload: { key, phone: PHONE, params }, lead: { phone: PHONE, name: 'דיוה' } }, now);
  }

  return {
    say, msg, boosterEvent, settle, sent, notes, booster, portal, fail, state, db, xRequests,
    // Lizi's own timers, when the branch has them (36765f8c: pay checks; 1a7e9a2a: pending confirms) — once, now
    async sweep() {
      await m.paycheck?.runPayChecks?.(now);
      await m.confirm.retryPendingConfirms?.(now);
      await m.followups?.runX2Followups?.(now);
      await m.glitch?.retryGlitches?.(now);
      await settle();
    },
    now: () => now,
    tick(ms) { now += ms; },
    setStage(name) {
      const s = STAGES[name];
      state.lead = s.lead ? { ...s.lead } : null;
      state.contact = s.contact ? (state.contact ?? { name: 'דיוה', clients: [{ client_ref: 'c-sandbox', client_name: 'עסק בדיקה', contact_name: 'דיוה' }] }) : null;
      // the portal's other fields (billing dates …) given to createWorld stay; only the status moves
      state.xState = s.contact ? { ...(xState ?? {}), status: s.lead.status } : null;
      m.gate._clearCacheForTest();
    },
    session: () => (db.tables.x2_sessions ?? []).find((r) => r.business_id === BIZ && r.phone === PHONE) ?? null,
    portalTools: fake,
  };
}
