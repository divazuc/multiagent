// The switches of the live bot (055, Diva's business), in ONE place — no secrets, names and on/off only.
// Every test environment starts from this file by default: the in-process world (sandbox/world.js), the full server
// (sandbox/fullserver/run.mjs) and the real stack (sandbox/real/lizi.mjs). test/sandbox-live-switches.test.js fails
// when one of them drifts from it. A test that wants another switch passes it explicitly, by name, in its own case.
//
// Why (task b7c3e912, Diva 25.12 07:35): the environments started with client_mode_enabled = true and shadow off, so
// 162/162 and 99/99 passed on a state that does not exist live — and the paying client of 07:35 got only the status.
// When a switch changes in Railway / Supabase / Booster, change it here in the same breath.

// business_profiles of Diva's business, live.
export const LIVE_DB = { client_mode_enabled: false, client_shadow: true };

// The approved WhatsApp templates listed in Railway's LIZI_X2_TEMPLATES (a list, never 'all'). Live has 40 names
// (Diva, 25.12); the agent that wrote this file could not read Railway, and the last value on record is the 13 names
// of the upload kit of 24.12 (vault, runs/2026-12-24). Replace this list with Railway's exact value when it is at hand:
// the cases that depend on a template (a reminder outside the 24 hours) follow it.
export const LIVE_TEMPLATES = [
  'x2_materials_reminder', 'x2_materials_reminder_2', 'x2_pay_reminder', 'x2_purge_d7', 'x2_purge_d5', 'x2_purge_d1',
  'x2_purge_d1_final', 'x2_materials_done', 'x2_paid', 'x2_paid_confirm', 'x2_sketches_ready', 'x2_change_ready',
  'x2_change_live',
];

// The bot's env switches, live (Railway). LIZI_X2_BUSINESS_ID is each environment's own fake business id.
export const LIVE_ENV = {
  LIZI_X2: 'on',
  LIZI_X2_MENUS: 'on',
  LIZI_X2_CANCEL: 'on',
  LIZI_X2_REQUESTS: 'on',
  LIZI_X2_ADDONS: 'on',
  LIZI_X2_FAQ: 'on',
  LIZI_X2_REMINDERS: 'on',
  LIZI_BOOSTER_NOTIFY: 'on',
  LIZI_X2_TEMPLATES: LIVE_TEMPLATES.join(','),
};

// Not set live: no transcription (CF_*), no client-status templates, the portal at its default address.
export const LIVE_UNSET = ['CF_ACCOUNT_ID', 'CF_AI_TOKEN', 'CLIENT_STATUS_TEMPLATES', 'PORTAL_URL'];

// Booster's switches (its own settings, live) and the add-on price list Diva approved — only these 3 rows.
export const LIVE_BOOSTER = { express2_lizi_send: true, x2_change_ready_send: true, x2_lizi_events_send: true };
export const LIVE_ADDONS = [
  { key: 'extra_sketch', price_ils: 99 },
  { key: 'updates_5', price_ils: 49 },
  { key: 'domain', price_ils: 100, per: 'year' },
];

// The env of a test process, from the live switches: LIVE_ENV on top, LIVE_UNSET removed. `extra` wins (a case's own).
export function liveEnv(base = process.env, extra = {}) {
  const env = { ...base, ...LIVE_ENV, ...extra };
  for (const k of LIVE_UNSET) if (!(k in extra)) delete env[k];
  return env;
}
