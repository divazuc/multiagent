// Seed helper of the real environment: one express 2.0 lead in Booster's LOCAL test DB for Diva's phone, at any status,
// in any phone format, with or without a portal client — then one real bridge round, so the portal learns what Booster
// knows exactly the way it does on live (Booster pushes, the portal never calls Booster).
//
//   node sandbox/real/seed.mjs <status|alias> [--format local|dashed|intl|plus|spaced] [--paid auto|hand|none]
//                              [--portal | --no-portal] [--no-sync]
//   node sandbox/real/seed.mjs --clear        removes everything this helper made (PWTEST rows only)
//   node sandbox/real/seed.mjs --list         the statuses and aliases
//
// Only PWTEST rows are written (Booster's teardown rule), only the phone 0528250088, only @example.com emails.
// The shared test DB is never cleared wholesale: --clear touches the rows marked by this helper and nothing else.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BOOSTER_DIR, PHONE_FORMATS, URLS, readState } from './config.mjs';
import { d1 } from './d1.mjs';

// The portal tables a seed wipes (local D1 only). Not the migrations' own tables.
const PORTAL_TABLES = ['directory', 'client_view', 'requests', 'request_files', 'bot_notices', 'outbox', 'x_codes', 'x_drafts',
  'x_sessions', 'x_files', 'x_outbox', 'x_state', 'x_devices', 'x_sketches', 'x_sketch_notes', 'x_actions', 'x_leads', 'x_addon_orders',
  'rate_counts']; // the portal's own limits (3 codes an hour per phone): a case starts with none used

export const STATUSES = ['x2_contacted', 'x2_filling', 'x2_materials_done', 'x2_checkout', 'x2_paid', 'x2_sketching',
  'x2_sketch_review', 'x2_sketches_sent', 'x2_revisions', 'x2_building', 'x2_live', 'x2_refund', 'x2_cancelled',
  'x2_payment_failed', 'x2_down', 'x2_closed', 'x2_purged'];
export const ALIASES = {
  contacted: 'x2_contacted', filling: 'x2_filling', materials: 'x2_materials_done', checkout: 'x2_checkout', paid: 'x2_paid',
  sketching: 'x2_sketching', sketches: 'x2_sketches_sent', approved: 'x2_building', revisions: 'x2_revisions',
  live: 'x2_live', cancelled: 'x2_cancelled', refunded: 'x2_refund', deleted: 'x2_purged',
};
// From x2_paid on, the money is in (lib/express/lead-view.ts of Booster); x2_purged never paid.
export const PAID = new Set(STATUSES.slice(STATUSES.indexOf('x2_paid')).filter((s) => s !== 'x2_purged'));
export const TAG = 'pwtest-lizi-real';
const NAME = 'PWTEST lizi-real';
const EMAIL = 'pwtest-lizi-real@example.com';

function boosterEnv() {
  const raw = fs.readFileSync(path.join(BOOSTER_DIR, '.env.local'), 'utf8');
  return Object.fromEntries(raw.split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}

// PostgREST of the local test DB, with its local service key (refuses anything that is not 127.0.0.1 / localhost).
export function db() {
  const env = boosterEnv();
  const base = env.NEXT_PUBLIC_SUPABASE_URL;
  if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(base ?? '')) throw new Error('seed: Booster is not on a local DB — refusing');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const call = async (method, table, { query = '', body, prefer = 'return=representation' } = {}) => {
    const go = () => fetch(`${base}/rest/v1/${table}${query ? `?${query}` : ''}`, {
      method, headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', prefer }, body: body ? JSON.stringify(body) : undefined,
    });
    // One retry on a dropped connection (the local gateway closes idle keep-alive sockets).
    const r = await go().catch((e) => (/fetch failed/.test(e.message) ? new Promise((res) => setTimeout(res, 300)).then(go) : Promise.reject(e)));
    const text = await r.text();
    if (!r.ok) throw new Error(`seed: ${method} ${table} ${r.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  return {
    select: (t, q) => call('GET', t, { query: q }),
    insert: (t, row) => call('POST', t, { body: row }).then((r) => r[0]),
    update: (t, q, row) => call('PATCH', t, { query: q, body: row }),
    remove: (t, q) => call('DELETE', t, { query: q }),
  };
}

// One real bridge round for our rows only (a test round of Booster's own route: names its clients and leads).
export async function syncPortal({ clientIds = [], leadIds = [] } = {}) {
  const s = readState();
  const r = await fetch(`${URLS.booster}/api/portal-bridge/sync`, {
    method: 'POST', headers: { authorization: `Bearer ${s.secrets.cronSecret}`, 'content-type': 'application/json' },
    body: JSON.stringify({ portal_url: URLS.portal, clients: clientIds, express: true, x2_leads: leadIds }),
    signal: AbortSignal.timeout(90000),
  });
  const body = await r.json().catch(() => null);
  return { status: r.status, ok: r.ok, body };
}

// Every other client / contact in the shared DB with this phone: the portal sends no phone that two clients share.
export async function phoneOwners(sb = db()) {
  const variants = Object.values(PHONE_FORMATS).map((v) => `"${v}"`).join(',');
  const [clients, contacts] = await Promise.all([
    sb.select('clients', `select=id,name&phone=in.(${variants})`),
    sb.select('client_contacts', `select=client_id,full_name&phone=in.(${variants})`),
  ]);
  return { clients, contacts };
}

export async function clearSeed({ sync = true } = {}) {
  const sb = db();
  // …plus the card Booster's own "שולם" opens for a paying express lead (x2-project.ts x2ClientId: named after the
  // business, tagged as an express client) — path.mjs presses that button; the name holds PWTEST.
  const ours = [...await sb.select('clients', `select=id&name=like.${encodeURIComponent(NAME)}*`),
    ...await sb.select('clients', `select=id&name=like.${encodeURIComponent('עסק בדיקה PWTEST')}*&phone=eq.0528250088`)];
  const ids = ours.map((c) => c.id);
  // The local portal D1 belongs to this harness alone: the leads its WhatsApp-lead rows made in Booster are ours too.
  const portalLeads = d1('SELECT id FROM x_leads').map((r) => r.id);
  const waLeads = portalLeads.length ? await sb.select('leads', `select=id&source=eq.express2_whatsapp&portal_ref=in.(${portalLeads.join(',')})`) : [];
  const leads = [...await sb.select('leads', `select=id&client_ref=like.x2:${TAG}:*`), ...waLeads];
  if (ids.length && sync) {
    // Shut the phone first and push that, so the portal forgets it exactly as on live (a removed contact is not pushed).
    await sb.update('client_contacts', `client_id=in.(${ids.join(',')})`, { permissions: ['no-portal'] });
    await syncPortal({ clientIds: ids, leadIds: leads.map((l) => l.id) }).catch(() => null);
  }
  if (leads.length) {
    const inList = `in.(${leads.map((l) => l.id).join(',')})`;
    await sb.remove('leads', `id=${inList}`);
  }
  if (ids.length) {
    const inList = `in.(${ids.join(',')})`;
    const projects = await sb.select('projects', `select=id&client_id=${inList}`).catch(() => []);
    if (projects.length) await sb.remove('tasks', `project_id=in.(${projects.map((x) => x.id).join(',')})`).catch(() => null);
    for (const t of ['client_portals', 'client_contacts', 'projects']) await sb.remove(t, `client_id=${inList}`).catch(() => null);
    await sb.remove('clients', `id=${inList}`);
  }
  // …and so is everything in it: a stale row there (an old personal area, a code, a lead) must not leak into the next case.
  // Booster's sent-table keeps its memory, but every seed makes new ids, so the next round sends them fresh.
  d1(PORTAL_TABLES.map((t) => `DELETE FROM ${t}`).join('; ')); // one wrangler call (each costs ~2 s)
  return { leads: leads.length, clients: ids.length };
}

// status: a Booster status or an alias. paid: 'auto' (paid_at + settled, as the Morning check leaves it) | 'hand'
// (only the status, as Diva's hand mark leaves it — the case of 12:42) | 'none'. portalClient: a Booster client with
// Diva's phone as its contact and a portal row, pushed to the portal by the bridge round.
// shape 'live' (REAL_LEAD_SHAPE=live, task c4d8f0a3): a paid lead built like Diva's live one of 25.12 — later_missing
// testimonials, the 48-hour clock started 3 days ago and already past, and the client card Booster's "שולם" opens
// (x2-project.ts x2ClientId: the lead's phone on the card, no contact, tagged express2) with its project. The portal then
// knows no contact for the phone, only the x_state the bridge round pushes.
export async function seedLead({ status, format = 'local', paid, portalClient = false, sync = true, business = 'עסק בדיקה PWTEST', clear = true,
  shape = process.env.REAL_LEAD_SHAPE ?? 'plain' } = {}) {
  const st = ALIASES[status] ?? status;
  if (!STATUSES.includes(st)) throw new Error(`seed: unknown status ${status}`);
  const phone = PHONE_FORMATS[format];
  if (!phone) throw new Error(`seed: unknown phone format ${format}`);
  const sb = db();
  if (clear) await clearSeed({ sync });
  const isPaid = PAID.has(st);
  const how = paid ?? (isPaid ? 'auto' : 'none');
  const now = new Date();
  const live = shape === 'live' && isPaid;
  const lead = await sb.insert('leads', {
    client_ref: `x2:${TAG}:${crypto.randomUUID()}`, track: 'express2', source: 'express2_whatsapp', status: st,
    name: `${NAME} ${st}`, phone, email: EMAIL, package_id: 'x2_landing',
    questionnaire: { businessName: business }, required_missing: ['x2_contacted', 'x2_filling'].includes(st) ? ['what', 'audience'] : [],
    ...(how === 'auto' ? { paid_at: new Date(now - 3 * 864e5).toISOString(), first_payment_at: new Date(now - 3 * 864e5).toISOString(), payment_settled: true } : {}),
    ...(live ? { later_missing: ['testimonials'], materials_completed_at: new Date(now - 3 * 864e5).toISOString(),
      sketch_clock_start_at: new Date(now - 3 * 864e5).toISOString(), sketch_due_at: new Date(now - 3600e3).toISOString() } : {}),
  });
  if (live) {
    // The card and project "שולם" opens: named after the business (clearSeed finds it by that name + the phone).
    const card = await sb.insert('clients', { name: business, phone, email: EMAIL, tags: ['express2'], lead_source: 'express2', notes: 'PWTEST lizi-real live shape' });
    const project = await sb.insert('projects', { client_id: card.id, name: `${business} · אתר`, status: 'ACTIVE', project_type: 'fixed', agent_enabled: false });
    await sb.update('leads', `id=eq.${lead.id}`, { project_id: project.id });
  }
  let client = null;
  if (portalClient) {
    client = await sb.insert('clients', { name: `${NAME} ${business}`, email: EMAIL });
    const project = await sb.insert('projects', { client_id: client.id, name: `${NAME} אתר`, status: 'ACTIVE', agent_enabled: false });
    await sb.insert('client_contacts', { client_id: client.id, full_name: 'דיוה PWTEST', phone, email: EMAIL, is_primary: true });
    await sb.insert('client_portals', { client_id: client.id, project_id: project.id, token: `${TAG}-${crypto.randomUUID()}`, monthly_hours: 2, email: EMAIL });
  }
  const round = sync ? await syncPortal({ clientIds: client ? [client.id] : [], leadIds: [lead.id] }) : null;
  return { leadId: lead.id, clientId: client?.id ?? null, status: st, phone, paid: how, round };
}

// ── CLI ─────────────────────────────────────────────────────────────────────
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))) {
  const argv = process.argv.slice(2);
  const flag = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
  if (argv.includes('--list')) { console.info(STATUSES.join(' '), '\naliases:', JSON.stringify(ALIASES)); process.exit(0); }
  if (argv.includes('--clear')) { console.info('cleared', JSON.stringify(await clearSeed())); process.exit(0); }
  const owners = await phoneOwners();
  const r = await seedLead({ status: argv[0], format: flag('format') ?? 'local', paid: flag('paid'), portalClient: argv.includes('--portal'), sync: !argv.includes('--no-sync') });
  console.info(JSON.stringify({ ...r, round: r.round && { status: r.round.status, ok: r.round.ok } }, null, 2));
  const others = [...owners.clients, ...owners.contacts].length;
  if (others) console.warn(`note: ${others} other row(s) in the shared test DB hold this phone — the portal skips a phone two clients share`);
}
