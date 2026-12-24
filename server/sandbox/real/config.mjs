// The real-environment harness (task 5ed5c5ed): shared paths, ports and the state file.
// Booster and the portal run from scratch clones OUTSIDE every project folder (LIZI_REAL_DIR);
// nothing here ever writes into a project's own folder.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SERVER = path.resolve(HERE, '../..');
// The Lizi code the run boots: this worktree's server, or (LIZI_SERVER_DIR) another checkout's server/ folder — e.g. a scratch
// worktree of the commit before a fix, to prove a test fails there. Needs its own node_modules (a junction to ours is enough).
export const LIZI_CODE = path.resolve(process.env.LIZI_SERVER_DIR ?? SERVER);
export const DIR = path.resolve(process.env.LIZI_REAL_DIR ?? path.join(os.tmpdir(), 'lizi-real'));
export const BOOSTER_DIR = path.join(DIR, 'divaz-booster');
export const PORTAL_DIR = path.join(DIR, 'portal_divdev');
export const STATE_FILE = path.join(DIR, 'state.json');
export const EGRESS_LOG = path.join(DIR, 'egress.log');

export const REPOS = { booster: 'divazuc/divaz-booster', portal: 'divazuc/portal_divdev' };
export const PORTS = {
  booster: Number(process.env.REAL_BOOSTER_PORT ?? 3061),
  portal: Number(process.env.REAL_PORTAL_PORT ?? 3062),
  lizi: Number(process.env.REAL_LIZI_PORT ?? 3063),
  liziPg: Number(process.env.REAL_LIZI_PG_PORT ?? 3064),
  liziRest: Number(process.env.REAL_LIZI_REST_PORT ?? 3065),
};
export const URLS = {
  booster: `http://127.0.0.1:${PORTS.booster}`,
  portal: `http://127.0.0.1:${PORTS.portal}`,
  lizi: `http://127.0.0.1:${PORTS.lizi}`,
};

// Diva's own number — the only phone the harness may use, in the formats the seed can store.
export const PHONE = '0528250088';
export const PHONE_FORMATS = {
  local: '0528250088', dashed: '052-825-0088', intl: '972528250088', plus: '+972528250088', spaced: '052 825 0088',
};

export function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return null; }
}
export function writeState(s) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

// Locally generated, never real: one value per secret the three systems share, made once per scratch folder.
export function secrets(prev = readState()?.secrets) {
  if (prev) return prev;
  const r = () => `local-${crypto.randomBytes(24).toString('hex')}`;
  return {
    botSecret: r(),        // portal BOT_SECRET      = Lizi BOT_SECRET
    bridgeSecret: r(),     // portal BRIDGE_SECRET   = Booster PORTAL_BRIDGE_SECRET
    lookupSecret: r(),     // Booster BOT_LOOKUP_SECRET = Lizi BOOSTER_BOT_LOOKUP_SECRET
    webhookSecret: r(),    // Booster BOT_WEBHOOK_SECRET = Lizi BOT_WEBHOOK_SECRET
    cronSecret: r(),       // Booster CRON_SECRET (the bridge round is run by hand)
    directoryKey: r(), mailKey: r(), turnstile: r(), credentialsKey: r(), reportSecret: r(),
    whatsappAppSecret: r(), adminKey: r(),
  };
}

// The loopback hosts every process of the harness may reach; anything else is an outside call.
export const isLoopback = (host) => /^(127\.\d+\.\d+\.\d+|::1|localhost|0\.0\.0\.0|::)$/i.test(String(host ?? '').replace(/^\[|\]$/g, ''));

// The env every child process of the harness gets: the shell's env without any secret-like name (a real key of the
// shell never reaches Booster, the portal, npm or the CLIs), plus the egress guard and telemetry off.
export const SECRET_NAME = /TOKEN|SECRET|_KEY$|KEY_|PASSWORD|PASS$|_PAT$|AUTH|CREDENTIAL|DATABASE_URL|_DSN|ANTHROPIC|OPENAI|SONIOX|GOOGLE|AWS_|SUPABASE|MORNING|TELEGRAM|CLOUDFLARE|CF_|GH_|GITHUB/i;
export function childEnv(who, extra = {}) {
  const guard = path.join(HERE, 'egress-guard.cjs').replace(/\\/g, '/');
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRET_NAME.test(k))),
    NODE_OPTIONS: `--require "${guard}"`, EGRESS_LOG, EGRESS_WHO: who,
    NEXT_TELEMETRY_DISABLED: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_SEND_ERROR_REPORTS: 'false', NO_UPDATE_NOTIFIER: '1', CI: '1',
    ...extra,
  };
}
