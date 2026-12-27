// The portal's state after it moved (task aa79bf29, part 5 of b4a6dc92, pack.mjs on the real environment): Lizi keeps
// the portal's express state 10 minutes. After "התשלום התקבל, החבילה הורחבה" and the bridge round, "מה המצב" said
// "נשארו לכם 0 בקשות החודש" — the copy read at the confirm before. A message from Booster, or a request Lizi opened,
// drops the copy: the next answer reads the portal again.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://supabase.invalid';
process.env.SUPABASE_SERVICE_KEY = 'stub-service-key';

const menus = await import('../lib/client-mode/x2-menus.js');
const ob = await import('../lib/client-mode/x2-outbox.js');
const C = await import('../lib/client-mode/x2-collect.js');

const PHONE = '0528250088'; // Diva's own number — the only phone tests may use
const FROM = '972528250088';
const BIZ = 'biz-pack-state';

function portal() {
  const p = { calls: 0, quota: { requests_month: 10, used: 10 } };
  menus._setDepsForTest({ fetchXState: async () => { p.calls++; return { status: 'x2_live', stage: 6, quota: { ...p.quota } }; } });
  return p;
}
const left = (s) => s.quota.requests_month - s.quota.used + (s.quota.packs_left ?? 0);

test('forgetState: the next read goes to the portal, in any phone format', async () => {
  const p = portal();
  assert.equal(left(await menus.expressState(FROM)), 0);
  p.quota = { requests_month: 10, used: 10, packs_left: 5, packs_until: '2027-02-25T00:00:00.000Z' };
  assert.equal(left(await menus.expressState(FROM)), 0, 'the 10-minute copy, as before');
  menus.forgetState(PHONE);
  assert.equal(left(await menus.expressState(FROM)), 5);
  assert.equal(p.calls, 2);
  menus._setDepsForTest({});
});

test('a message from Booster (the pack paid) drops the copy', async () => {
  const p = portal();
  await menus.expressState(FROM);
  p.quota = { requests_month: 10, used: 10, packs_left: 5, packs_until: '2027-02-25T00:00:00.000Z' };
  const rows = new Map();
  ob._setDepsForTest({
    now: () => Date.now(),
    env: { LIZI_X2_REMINDERS: 'on', LIZI_X2_BUSINESS_ID: BIZ, LIZI_X2_TEMPLATES: '' },
    db: {
      async getEvent(id) { return rows.get(id) ?? null; }, async countToday() { return 0; },
      async claim(row) { if (rows.has(row.event_id)) return false; rows.set(row.event_id, { ...row }); return true; },
      async mark(id, patch) { rows.set(id, { ...rows.get(id), ...patch }); },
      async lastInbound() { return new Date().toISOString(); }, async optedOut() { return false; }, async extended() { return false; },
    },
    io: {
      async sendText() { return { messages: [{ id: 'wamid.1' }] }; }, async sendButtons() { return { messages: [{ id: 'wamid.2' }] }; },
      async sendTemplate() { return { messages: [{ id: 'wamid.3' }] }; }, async notify() { return true; }, async standdown() { return false; },
    },
  });
  const r = await ob.deliverX2Message({ eventId: 'ev-pack', payload: { key: 'x2_addon_paid', params: { addon: 'חבילת 5 עדכונים', pack: true, units: 5, until: '2027-02-25T00:00:00.000Z' } }, lead: { phone: PHONE, name: 'דיוה', status: 'x2_live' } });
  assert.equal(r.body.status, 'sent');
  assert.equal(left(await menus.expressState(FROM)), 5, '"מה המצב" after the pack: the portal of now');
  ob._setDepsForTest({});
  menus._setDepsForTest({});
});

test('a request Lizi opened drops the copy (x2-collect confirm, stage 6)', async () => {
  const forgot = [];
  C._setDepsForTest({
    state: async () => ({ status: 'x2_live', stage: 6, quota: { requests_month: 10, used: 3 } }),
    tools: { x_request: async () => ({ ok: true, id: 'req-1' }) },
    forgetState: (ph) => forgot.push(ph),
  });
  const res = await C.confirmList({ businessId: BIZ, from: FROM, who: 'דיוה', changes: ['לשנות את הכותרת'], sendTelegram: async () => true });
  assert.equal(res.route, 'portal');
  assert.deepEqual(forgot, [FROM]);
  C._setDepsForTest({});
});
