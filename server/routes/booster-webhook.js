import express from 'express';
import crypto from 'node:crypto';
import { deliverX2Message } from '../lib/client-mode/x2-outbox.js';

const router = express.Router();

// At-least-once delivery from the booster's outbox → in-memory dedup by
// event_id (bounded). Survives normal operation; a restart may re-send at
// most one 10-minute batch — accepted for v1 (documented in the plan).
// An event_id is only ever remembered once it is either delivered or
// legitimately skipped (malformed/unroutable) — a FAILED send must never be
// remembered, or the booster's outbox would mark it 'sent' while the client
// silently got nothing.
const seen = new Set();
const remember = (id) => { seen.add(id); if (seen.size > 1000) seen.delete(seen.values().next().value); };

// Same pattern as lib/auth.js's ADMIN_API_KEY check: constant-time compare,
// length pre-checked first because timingSafeEqual throws on a length
// mismatch rather than returning false.
function bearerOk(req) {
  const key = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const expected = process.env.BOT_WEBHOOK_SECRET ?? '';
  try {
    return !!(expected && key.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(key), Buffer.from(expected)));
  } catch {
    return false; // length mismatch
  }
}

// The booster expects a 2xx within 8s and retries otherwise, and a retry that
// lands before `seen` holds the event_id is a DOUBLE SEND on the client's
// phone. 7s leaves ~1s for the response itself to reach the booster inside its
// 8s window.
const REQUEST_BUDGET_MS = 7000;
const TIMED_OUT = Symbol('booster-webhook-send-timeout');
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

router.post('/booster-webhook', async (req, res) => {
  if (!bearerOk(req)) {
    return res.status(401).json({ ok: false });
  }
  const { event_id, event, payload, lead } = req.body ?? {};
  if (!event_id || !event) return res.status(400).json({ ok: false, error: 'bad_shape' });
  if (seen.has(event_id)) return res.json({ ok: true, deduped: true });

  // Express leads (spec 2026-12-01 §9): Booster's board decides what and when;
  // Lizi picks free text or template and reports back (lib/client-mode/x2-outbox.js).
  // Its own log (x2_outbox_log) dedups by event_id, so a timeout here never sends twice.
  if (event === 'x2_message') {
    const r = await withTimeout(deliverX2Message({ eventId: event_id, payload: payload ?? req.body, lead }), REQUEST_BUDGET_MS)
      .catch((e) => { console.error('[booster-webhook] x2_message threw', event_id, e.message); return null; });
    if (r === TIMED_OUT || !r) return res.status(502).json({ ok: false, status: 'failed', reason: r ? 'timeout' : 'error' });
    if (r.http === 200) remember(event_id);
    return res.status(r.http).json(r.body);
  }

  // Every other event belonged to the old express outbox (signed summary,
  // meeting reminder, payment details/reminder, expiry, materials, review
  // deadline...). Booster no longer sends any of them (Express 2.0 speaks only
  // through x2_message), so a stray one is acked and remembered, never sent.
  console.warn('[booster-webhook] skipped old event', event, event_id);
  remember(event_id);
  return res.json({ ok: true, skipped: true });
});

export default router;
