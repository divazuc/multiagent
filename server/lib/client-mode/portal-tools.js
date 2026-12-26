// The client agent's tools against the real portal (spec 2026-11-05 §6.2, stage 3):
// get_status, open_request, add_to_request, client_decision, cancel_request → the portal's signed
// /bot/* endpoints (portal_divdev src/bot.ts), ask_diva → Diva (notify.js: Booster, Telegram as backup).
//
// Every call carries the phone that wrote and the ONE client it acts for; the
// portal refuses anything else (another client's request is "not_found"). The
// agent sees the portal's statuses in its own words, the same ones the eval's
// fake portal uses:  new · in_work (in_work, returned) · done (ready) · closed (approved).
// Hours are not passed to the agent: what the client hears about hours comes
// from the status updates (stage 6), after Diva set them.
//
// Files (stage 4): `attachments` (media.js turnAttachments) holds the client's
// photos, files and voice notes not yet attached. The first open_request /
// add_to_request of a turn takes them: multipart (JSON in `data`, files in
// `files`), at most 5 files a call, the rest as further notes on the same
// request. The portal refused the files → the call is sent again without them,
// so the request itself is never lost, and the agent is told.
import { signBotRequest, PORTAL_TIMEOUT_MS } from './gate.js';
import { partsOf } from './media.js';
import { notifyDiva, KIND } from './notify.js';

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

const FILE_ERRORS = new Set(['too_many_files', 'file_too_large', 'file_type', 'empty_file', 'payload_too_large', 'http_413']);
const transcriptOf = (files) => files.filter((f) => f.transcript).map((f) => f.transcript).join('\n\n');

const REASON_HE = {
  price: 'מחיר', deadline: 'מועד', hours: 'שעות', scope: 'מעבר לחבילה', complaint: 'תלונה', cancel: 'ביטול',
  new_project: 'פרויקט חדש', live_change: 'שינוי באתר החי', fix: 'תיקון', unclear: 'לא ברור', other: 'אחר',
};

export function makePortalTools({ phone, clientRef, who = 'לקוח', sendTelegram, attachments = null, fetchFn = fetch, env = process.env }) {
  const base = (env.PORTAL_URL || 'https://portal.divdev.co').replace(/\/+$/, '');

  async function bot(method, path, body, files = []) {
    if (!env.BOT_SECRET) throw new Error('BOT_SECRET is not configured');
    let raw = body ? JSON.stringify(body) : '';
    let type = body ? 'application/json' : null;
    if (files.length) {
      const form = new FormData();
      form.set('data', raw);
      for (const f of files) form.append('files', new Blob([f.bytes], { type: f.mime }), f.name);
      const packed = new Request('http://form.invalid', { method: 'POST', body: form });
      raw = Buffer.from(await packed.arrayBuffer());
      type = packed.headers.get('content-type');
    }
    const res = await fetchFn(`${base}/bot${path}`, {
      method,
      headers: { ...(type ? { 'content-type': type } : {}), ...signBotRequest(raw, env.BOT_SECRET) },
      ...(body ? { body: raw } : {}),
      signal: AbortSignal.timeout(PORTAL_TIMEOUT_MS * (files.length ? 10 : 2)),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, ...data } : { ok: false, error: data?.error ?? `http_${res.status}`, status: res.status };
  }

  let sites = [];
  // created_at → the expected end (agents/client.js, deadline.js); a returned
  // request restarts the count from a time the portal does not give.
  const view = (r) => ({
    id: r.id, title: r.title, status: agentStatus(r.status), ready_note: r.ready_note ?? null, ready_url: r.ready_url ?? null,
    created_at: r.created_at ?? null, ...(r.status === 'returned' ? { returned: true } : {}),
  });
  async function status() {
    const q = new URLSearchParams({ phone, client_ref: clientRef });
    const res = await bot('GET', `/status?${q}`);
    if (!res.ok) return res;
    sites = Array.isArray(res.sites) ? res.sites : [];
    // E2: Booster's quota of an express client (D1), when the portal has it.
    return { ok: true, sites, requests: (res.requests ?? []).map(view), ...(res.quota ? { quota: res.quota } : {}) };
  }

  // One call with the turn's files: the first part goes with the call itself,
  // the rest as notes on the request it made. Returns { res, files }.
  async function withFiles(send, requestIdOf) {
    const files = attachments ? (await attachments.take()) ?? [] : [];
    if (!files.length) return { res: await send([]), files: null };
    const [first, ...rest] = partsOf(files);
    let res = await send(first);
    if (!res.ok && FILE_ERRORS.has(res.error)) {
      attachments.putBack();
      const again = await send([]);
      return { res: again, files: { attached: 0, refused: res.error } };
    }
    if (!res.ok) { attachments.putBack(); return { res, files: null }; }
    const id = requestIdOf(res);
    let attached = first.length;
    for (const part of rest) {
      const t = transcriptOf(part);
      const more = await bot('POST', `/request/${encodeURIComponent(id)}/note`, { phone, client_ref: clientRef, text: t ? `תמלול ההקלטה: ${t}`.slice(0, 4000) : '' }, part).catch(() => ({ ok: false }));
      if (more.ok) attached += part.length;
    }
    await attachments.done(id);
    return { res, files: { attached, of: files.length } };
  }

  // Decisions 06.11 §7: an addition to a request already in work (not a new one,
  // not one waiting for the client) is a notice of its own. Never fails the tool.
  async function tellAddition(requestId, text) {
    try {
      const s = await status();
      const r = s.ok ? s.requests.find((x) => x.id === requestId) : null;
      if (r?.status !== 'in_work') return;
      const what = String(text ?? '').trim() || 'קובץ בלי טקסט';
      await notifyDiva({
        kind: KIND.addition, client: who,
        text: `➕ ${who} (…${String(phone).slice(-4)}) הוסיף/ה לבקשה "${r.title}" שכבר בעבודה:\n${what}`,
      }, { sendTelegram });
    } catch (e) {
      console.error('[client-mode] addition notice failed:', e.message);
    }
  }

  return {
    async get_status({ request_id } = {}) {
      const s = await status();
      if (!s.ok) return s;
      if (!request_id) {
        return {
          ok: true, sites: s.sites.map((x) => x.name), requests: s.requests.filter((r) => r.status !== 'closed'),
          ...(s.quota ? { quota: s.quota } : {}),
        };
      }
      const r = s.requests.find((x) => x.id === request_id);
      return r ? { ok: true, request: r } : { ok: false, error: 'not_found' };
    },

    // E2: an express list carries its numbered changes and units (= ceil(n/5)).
    async open_request({ title, details, site, kind, changes, units } = {}) {
      if (!sites.length) await status();
      const match = matchSite(sites, site);
      const body = {
        phone, client_ref: clientRef,
        kind: ['visual', 'fix', 'content', 'brief', 'other'].includes(kind) ? kind : 'other',
        title: String(title ?? '').trim().slice(0, 120),
        body: String(details ?? '').trim().slice(0, 4000),
        ...(match ? { site: match.id } : {}),
        ...(Array.isArray(changes) && changes.length ? { changes: changes.map((text, i) => ({ n: i + 1, text })), units } : {}),
      };
      const { res, files } = await withFiles((part) => {
        const transcript = transcriptOf(part).slice(0, 20_000);
        return bot('POST', '/request', { ...body, ...(transcript ? { transcript } : {}) }, part);
      }, (r) => r.id);
      if (!res.ok) return res.error === 'site_required' ? { ...res, sites: sites.map((x) => x.name) } : res;
      return {
        ok: true, request_id: res.id, tracking_url: res.track_url, created_at: res.created_at ?? null,
        ...(Number.isFinite(res.units_left) ? { units_left: res.units_left } : {}), ...(files ? { files } : {}),
      };
    },

    async add_to_request({ request_id, text } = {}) {
      const path = `/request/${encodeURIComponent(request_id)}/note`;
      const { res, files } = await withFiles((part) => {
        const transcript = transcriptOf(part);
        const note = [String(text ?? '').trim(), transcript ? `תמלול ההקלטה: ${transcript}` : ''].filter(Boolean).join('\n\n');
        return bot('POST', path, { phone, client_ref: clientRef, text: note.slice(0, 4000) }, part);
      }, () => request_id);
      if (res.ok) await tellAddition(request_id, text);
      return res.ok ? { ok: true, ...(files ? { files } : {}) } : res;
    },

    async client_decision({ request_id, decision, note } = {}) {
      const res = await bot('POST', `/request/${encodeURIComponent(request_id)}/decision`, {
        phone, client_ref: clientRef, decision, ...(decision === 'return' ? { note: String(note ?? '') } : {}),
      });
      return res.ok ? { ok: true, status: agentStatus(res.status) } : res;
    },

    // Decisions 06.11 §6: the portal cancels only a request still "new"; any
    // other status comes back not_cancellable and changes nothing.
    async cancel_request({ request_id } = {}) {
      const res = await bot('POST', `/request/${encodeURIComponent(request_id)}/cancel`, { phone, client_ref: clientRef });
      return res.ok ? { ok: true, status: agentStatus(res.status ?? 'cancelled') } : res;
    },

    // E2 (x2-addons.js): the add-ons Diva approved, as Booster pushed them to
    // the portal (GET /bot/x/addons), and a client's yes on one of them
    // (POST /bot/x/addon-order → Booster's addon_orders, awaiting payment).
    async get_addons() {
      const res = await bot('GET', '/x/addons');
      return res.ok ? { ok: true, addons: Array.isArray(res.addons) ? res.addons : [] } : res;
    },

    async order_addon({ addon_key, price_ils } = {}) {
      const res = await bot('POST', '/x/addon-order', { phone_norm: phone, client_ref: clientRef, addon_key, price_ils });
      return res.ok ? { ok: true, order_id: res.id ?? null } : res;
    },

    // An express client's confirmed update list (x2-collect.js): one request by the phone (POST /bot/x/request); the
    // same list again joins the open request (joined), never a second one. 409 not_live: the site is not live yet.
    async x_request({ changes, mode = 'all' } = {}) {
      const res = await bot('POST', '/x/request', { phone_norm: phone, changes, mode });
      return res.ok ? { ok: true, joined: res.joined === true, id: res.id ?? null, units: res.units ?? null, over_quota: res.over_quota === true } : res;
    },

    // The client's yes on the subscription cancel (E2d): Booster pulls it from the portal.
    async record_cancel({ kind, paid_at = null, refund_until = null, confirmed_at } = {}) {
      const res = await bot('POST', '/x/cancel-request', { phone_norm: phone, client_ref: clientRef, kind, paid_at, refund_until, confirmed_at });
      return res.ok ? { ok: true, id: res.id ?? null } : res;
    },

    // The reason in Hebrew in Diva's line (tester full-server check #5: "unclear:" went out in English).
    async ask_diva({ reason, summary } = {}) {
      const tail = `(…${String(phone).slice(-4)})`;
      const about = String(summary ?? '').trim();
      const text = reason === 'wants_diva'
        ? `🙋 ${who} ${tail} מחכה שתיצרי איתו/ה קשר${about ? ` · לגבי: ${about}` : ''}`
        : reason === 'urgent'
          ? `🚨 דחוף · מצב לקוחות · ${who} ${tail}\n${about}`
          : `🙋 מצב לקוחות · ${who} ${tail}\n${REASON_HE[reason] ? `${REASON_HE[reason]}: ` : ''}${about}`;
      const kind = reason === 'wants_diva' ? KIND.contact : reason === 'urgent' ? KIND.urgent : KIND.question;
      const sent = await notifyDiva({ kind, text, client: who }, { sendTelegram });
      return sent ? { ok: true } : { ok: false, error: 'telegram_failed' };
    },
  };
}
