// server/test/booster-webhook.test.js
//
// The booster webhook now speaks only Express 2.0 (x2_message, covered in
// client-mode-x2-outbox.test.js). Every event of the old express outbox —
// signed summary, meeting reminder, payment details/reminder, expiry,
// materials, review deadline — is acked as skipped and remembered: Booster no
// longer sends them (16.12), and a stray one must never reach a client.
process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';
process.env.BOT_WEBHOOK_SECRET = 'test-secret-0123456789abcdef';

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

// Dynamic import, not static: booster-webhook.js -> x2-outbox.js -> supabase.js
// calls createClient(SUPABASE_URL, ...) at module-evaluation time, and ESM
// hoists static imports ahead of this file's own top-level statements — the
// env vars above would not be set yet. A dynamic import() is a runtime
// expression, evaluated in place, so it runs after they are.
const { default: boosterWebhookRouter } = await import('../routes/booster-webhook.js');

function startServer() {
  const app = express();
  app.use(express.json());
  app.use(boosterWebhookRouter);
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve(server));
  });
}

async function post(server, body, { bearer = process.env.BOT_WEBHOOK_SECRET } = {}) {
  const { port } = server.address();
  const res = await fetch(`http://127.0.0.1:${port}/booster-webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(bearer !== null ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const lead = { name: 'PWTEST Lead', phone: '0528250088' };
const body = (event_id, event, payload = {}) => ({ event_id, lead_id: 'PWTEST-lead', event, payload, lead });

const OLD_EVENTS = [
  'send_personal_link', 'send_signed_summary', 'send_meeting_reminder',
  'send_payment_details', 'send_payment_reminder', 'send_expiry_notice',
  'send_materials_checklist', 'send_deliverables_ready', 'ack_materials',
  'send_start_date', 'notify_live', 'ack_payment_proof',
  'send_review_reminder', 'send_review_extended', 'send_review_closed',
  'owner_approval_request',
];

test('every old express event is acked as skipped and remembered — nothing is sent', async () => {
  const server = await startServer();
  try {
    for (const event of OLD_EVENTS) {
      const first = await post(server, body(`evt-old-${event}`, event, { quote_number: 'DZ-1', total: 500 }));
      assert.equal(first.status, 200, event);
      assert.deepEqual(first.json, { ok: true, skipped: true }, event);
      const again = await post(server, body(`evt-old-${event}`, event));
      assert.deepEqual(again.json, { ok: true, deduped: true }, `${event} must not retry forever`);
    }
  } finally {
    server.close();
  }
});

test('an unknown event is acked as skipped too', async () => {
  const server = await startServer();
  try {
    const r = await post(server, body('evt-unknown-1', 'some_future_event'));
    assert.deepEqual(r.json, { ok: true, skipped: true });
  } finally {
    server.close();
  }
});

test('wrong or missing bearer is rejected with 401', async () => {
  const server = await startServer();
  try {
    assert.equal((await post(server, body('evt-auth-1', 'send_signed_summary'), { bearer: 'wrong' })).status, 401);
    assert.equal((await post(server, body('evt-auth-2', 'send_signed_summary'), { bearer: null })).status, 401);
  } finally {
    server.close();
  }
});

test('a body without event_id or event is a 400', async () => {
  const server = await startServer();
  try {
    assert.equal((await post(server, { event: 'x2_message' })).status, 400);
    assert.equal((await post(server, { event_id: 'evt-shape-1' })).status, 400);
  } finally {
    server.close();
  }
});
