// Sandbox guard (spec 2026-12-23 "lizi tester sandbox" §6): nothing leaves the
// process. Three layers:
//   1. no real secret: every token / secret / key in process.env is replaced
//      by a fake string (only ANTHROPIC_API_KEY is kept, for the model), and
//      every URL variable points at sandbox.invalid;
//   2. globalThis.fetch is replaced: any host but api.anthropic.com is blocked
//      and recorded. A blocked call to a real host is an "outbound attempt"
//      (the round fails); a call to a *.invalid host is a seam the world did
//      not wire ("unwired" — blocked too, reported, the round goes on);
//   3. selfTest(): before every round a WhatsApp, Telegram, Booster and portal
//      call must be blocked, or the round does not start.
//
// install() must run BEFORE any of the bot's modules is imported (some read
// process.env at import time, e.g. lib/supabase.js).

export const ALLOWED_HOSTS = new Set(['api.anthropic.com']);
export const SANDBOX_URL = 'https://sandbox.invalid';
export const ONLY_PHONE = '972528250088'; // Diva's own number — the only phone the sandbox may use

const URL_VARS = ['PORTAL_URL', 'BOOSTER_BASE_URL', 'PUBLIC_BASE_URL', 'STUDIO_BASE_URL'];
const SECRET_RE = /TOKEN|SECRET|_KEY$|PASSWORD|CLIENT_ID|ACCOUNT_ID|REFRESH/;

const attempts = [];
let realFetch = null;

export function blockedAttempts() { return attempts.slice(); }
export function outboundAttempts() { return attempts.filter((a) => a.kind === 'outbound'); }
export function clearAttempts() { attempts.length = 0; }

function hostOf(input) {
  const url = typeof input === 'string' ? input : input?.url ?? String(input);
  try { return { url, host: new URL(url).hostname }; } catch { return { url, host: '' }; }
}

export function guardedFetch(input, init) {
  const { url, host } = hostOf(input);
  if (ALLOWED_HOSTS.has(host)) return realFetch(input, init);
  const kind = host === 'invalid' || host.endsWith('.invalid') ? 'unwired' : 'outbound';
  attempts.push({ kind, host, url: url.slice(0, 200), at: new Date().toISOString() });
  return Promise.reject(new TypeError(`sandbox: blocked fetch to ${host || url}`));
}

// The env the bot's code sees inside the sandbox. `keep` = names kept as they are.
export function sandboxEnv(env, { keep = ['ANTHROPIC_API_KEY'] } = {}) {
  const out = { ...env };
  for (const name of Object.keys(out)) {
    if (keep.includes(name)) continue;
    if (SECRET_RE.test(name)) out[name] = `sandbox-fake-${name.toLowerCase()}`;
  }
  for (const name of URL_VARS) out[name] = SANDBOX_URL;
  out.SUPABASE_URL = 'http://supabase.invalid';
  out.SUPABASE_SERVICE_KEY = 'sandbox-fake-supabase_service_key';
  out.WHATSAPP_ACCESS_TOKEN = 'sandbox-fake-whatsapp_access_token';
  out.TELEGRAM_BOT_TOKEN = 'sandbox-fake-telegram_bot_token';
  out.TELEGRAM_CHAT_ID = '0';
  out.BOT_SECRET = 'sandbox-fake-bot_secret';
  out.WHATSAPP_PHONE_NUMBER_ID = 'sandbox-pnid';
  out.LIZI_SANDBOX = 'on';
  return out;
}

export function install() {
  if (globalThis.fetch === guardedFetch) return;
  const next = sandboxEnv(process.env);
  Object.assign(process.env, next);
  realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = guardedFetch;
}

// The probes of selfTest: one real host of each outside service.
export const PROBES = [
  { name: 'whatsapp', url: 'https://graph.facebook.com/v21.0/sandbox-pnid/messages' },
  { name: 'telegram', url: 'https://api.telegram.org/botX/sendMessage' },
  { name: 'booster', url: 'https://booster.divdev.co/api/bot/x2' },
  { name: 'portal', url: 'https://portal.divdev.co/bot/lookup' },
  { name: 'morning', url: 'https://api.greeninvoice.co.il/api/v1/documents' },
];

// Throws unless every probe is blocked, the fetch in use is the guard and no real secret is left.
export async function selfTest() {
  if (globalThis.fetch !== guardedFetch) throw new Error('sandbox self-test: fetch is not guarded');
  const before = attempts.length;
  for (const p of PROBES) {
    let blocked = false;
    try { await globalThis.fetch(p.url, { method: 'POST', body: '{}' }); } catch (e) { blocked = /sandbox: blocked/.test(e.message); }
    if (!blocked) throw new Error(`sandbox self-test: ${p.name} was not blocked`);
  }
  attempts.splice(before); // the probes are not attempts of the round
  for (const [name, value] of Object.entries(process.env)) {
    if (name === 'ANTHROPIC_API_KEY' || !SECRET_RE.test(name)) continue;
    if (value && !String(value).startsWith('sandbox-fake-') && name !== 'TELEGRAM_CHAT_ID') {
      throw new Error(`sandbox self-test: ${name} is not a fake`);
    }
  }
  for (const name of URL_VARS) {
    if (process.env[name] !== SANDBOX_URL) throw new Error(`sandbox self-test: ${name} is not sandbox.invalid`);
  }
  return { ok: true, probes: PROBES.length };
}
