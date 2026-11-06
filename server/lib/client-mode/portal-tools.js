// The client agent's tools against the real portal (spec 2026-11-05 §6.2, stage 3):
// get_status, open_request, add_to_request, client_decision → the portal's signed
// /bot/* endpoints (portal_divdev src/bot.ts), ask_diva → Telegram.
//
// Every call carries the phone that wrote and the ONE client it acts for; the
// portal refuses anything else (another client's request is "not_found"). The
// agent sees the portal's statuses in its own words, the same ones the eval's
// fake portal uses:  new · in_work (in_work, returned) · done (ready) · closed (approved).
// Hours are not passed to the agent: what the client hears about hours comes
// from the status updates (stage 6), after Diva set them.
import { signBotRequest, PORTAL_TIMEOUT_MS } from './gate.js';

const STATUS = { new: 'new', in_work: 'in_work', returned: 'in_work', ready: 'done', approved: 'closed' };
export const agentStatus = (s) => STATUS[s] ?? s;

const bare = (s) => String(s ?? '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '').trim();

// The portal's site id for what the model wrote ("michal.co.il", "האתר של החנות").
export function matchSite(sites, wanted) {
  if (!wanted || !sites?.length) return null;
  const w = bare(wanted);
  return sites.find((s) => s.id === wanted || bare(s.url) === w || bare(s.name) === w)
    ?? sites.find((s) => (s.url && w.includes(bare(s.url))) || (s.name && w.includes(bare(s.name))))
    ?? null;
}

export function makePortalTools({ phone, clientRef, who = 'לקוח', sendTelegram, fetchFn = fetch, env = process.env }) {
  const base = (env.PORTAL_URL || 'https://portal.divdev.co').replace(/\/+$/, '');

  async function bot(method, path, body) {
    if (!env.BOT_SECRET) throw new Error('BOT_SECRET is not configured');
    const raw = body ? JSON.stringify(body) : '';
    const res = await fetchFn(`${base}/bot${path}`, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...signBotRequest(raw, env.BOT_SECRET) },
      ...(body ? { body: raw } : {}),
      signal: AbortSignal.timeout(PORTAL_TIMEOUT_MS * 2),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, ...data } : { ok: false, error: data?.error ?? `http_${res.status}`, status: res.status };
  }

  let sites = [];
  const view = (r) => ({ id: r.id, title: r.title, status: agentStatus(r.status), ready_note: r.ready_note ?? null, ready_url: r.ready_url ?? null });
  async function status() {
    const q = new URLSearchParams({ phone, client_ref: clientRef });
    const res = await bot('GET', `/status?${q}`);
    if (!res.ok) return res;
    sites = Array.isArray(res.sites) ? res.sites : [];
    return { ok: true, sites, requests: (res.requests ?? []).map(view) };
  }

  return {
    async get_status({ request_id } = {}) {
      const s = await status();
      if (!s.ok) return s;
      if (!request_id) {
        return { ok: true, sites: s.sites.map((x) => x.name), requests: s.requests.filter((r) => r.status !== 'closed') };
      }
      const r = s.requests.find((x) => x.id === request_id);
      return r ? { ok: true, request: r } : { ok: false, error: 'not_found' };
    },

    async open_request({ title, details, site, kind } = {}) {
      if (!sites.length) await status();
      const match = matchSite(sites, site);
      const res = await bot('POST', '/request', {
        phone, client_ref: clientRef,
        kind: ['visual', 'fix', 'content', 'brief', 'other'].includes(kind) ? kind : 'other',
        title: String(title ?? '').trim().slice(0, 120),
        body: String(details ?? '').trim().slice(0, 4000),
        ...(match ? { site: match.id } : {}),
      });
      if (!res.ok) return res.error === 'site_required' ? { ...res, sites: sites.map((x) => x.name) } : res;
      return { ok: true, request_id: res.id, tracking_url: res.track_url };
    },

    async add_to_request({ request_id, text } = {}) {
      const res = await bot('POST', `/request/${encodeURIComponent(request_id)}/note`, { phone, client_ref: clientRef, text: String(text ?? '') });
      return res.ok ? { ok: true } : res;
    },

    async client_decision({ request_id, decision, note } = {}) {
      const res = await bot('POST', `/request/${encodeURIComponent(request_id)}/decision`, {
        phone, client_ref: clientRef, decision, ...(decision === 'return' ? { note: String(note ?? '') } : {}),
      });
      return res.ok ? { ok: true, status: agentStatus(res.status) } : res;
    },

    async ask_diva({ reason, summary } = {}) {
      const send = sendTelegram ?? (await import('../approvals.js')).sendTelegramText;
      const sent = await send(`🙋 מצב לקוחות · ${who} (…${String(phone).slice(-4)})\n${reason ?? ''}: ${summary ?? ''}`);
      return sent ? { ok: true } : { ok: false, error: 'telegram_failed' };
    },
  };
}
