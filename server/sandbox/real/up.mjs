// Start the real environment: Booster (next dev) on its local test DB and the portal (wrangler dev --local, local D1),
// both from scratch clones of their live branch (main) in LIZI_REAL_DIR — never a project folder. Lizi is not started
// here: every run boots her in its own process from this worktree (lizi.mjs), pointed at these two.
//
//   node sandbox/real/up.mjs [--update]     --update: fetch the newest main of both repos first
//
// Secrets are generated locally (config.mjs secrets()), written only to the scratch clones' env files; the real ones
// are never read. Outside services (Telegram, Morning, the model, Google, mail) get no key at all.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BOOSTER_DIR, DIR, EGRESS_LOG, HERE, PORTAL_DIR, PORTS, REPOS, URLS, childEnv, readState, secrets, writeState } from './config.mjs';

const log = (...a) => console.info('[real:up]', ...a);
const prev = readState();
if (prev?.pids && Object.values(prev.pids).some(alive)) {
  log('already up — run down.mjs first. pids:', JSON.stringify(prev.pids));
  process.exit(0);
}
fs.mkdirSync(DIR, { recursive: true });
const S = secrets(prev?.secrets);

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
// git / gh / npm need the network (clone, install): no guard for them. No shell secret for git / npm; gh keeps its own login.
const plainEnv = () => { const e = childEnv('setup'); delete e.NODE_OPTIONS; return e; };
const sh = (cmd, args, cwd, opts = {}) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' && cmd === 'npm', env: cmd === 'gh' ? process.env : plainEnv(), ...opts });
const lockHash = (dir) => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'package-lock.json'))).digest('hex').slice(0, 16);

// ── 1. the clones, at the live branch ───────────────────────────────────────
const commits = {};
for (const [name, dir] of [['booster', BOOSTER_DIR], ['portal', PORTAL_DIR]]) {
  if (!fs.existsSync(path.join(dir, '.git'))) {
    log(`cloning ${REPOS[name]} → ${dir}`);
    sh('gh', ['repo', 'clone', REPOS[name], dir, '--', '--depth', '1', '--branch', 'main', '-q'], DIR);
  } else if (process.argv.includes('--update')) {
    sh('git', ['fetch', '-q', '--depth', '1', 'origin', 'main'], dir);
    sh('git', ['checkout', '-q', '--detach', 'FETCH_HEAD'], dir);
  }
  commits[name] = sh('git', ['log', '-1', '--format=%h %cI %s'], dir).trim();
  const want = lockHash(dir);
  if (!fs.existsSync(path.join(dir, 'node_modules')) || prev?.locks?.[name] !== want) {
    log(`npm ci in ${name} (~2 min)`);
    sh('npm', ['ci', '--no-audit', '--no-fund', '--loglevel=error'], dir, { stdio: 'inherit' });
  }
  log(`${name}: ${commits[name]}`);
}
const locks = { booster: lockHash(BOOSTER_DIR), portal: lockHash(PORTAL_DIR) };

// ── 2. Booster's local test DB (shared by every Booster worktree; up = no-op when already up) ─────────────
// REAL_OWN_DB=<name>: a stack of this harness alone (project booster-test-<name>, ports 54620–54622, its own lock and
// users folder), so another worktree's rows on Diva's phone never reach a run (25.12). Only the scratch clone is patched.
const OWN = process.env.REAL_OWN_DB;
if (OWN) {
  if (!/^[a-z0-9-]{2,20}$/.test(OWN)) { log('REAL_OWN_DB: a-z 0-9 - only'); process.exit(1); }
  const patch = (rel, pairs) => {
    const f = path.join(BOOSTER_DIR, rel);
    let t = fs.readFileSync(f, 'utf8');
    for (const [a, b] of pairs) t = t.split(a).join(b);
    fs.writeFileSync(f, t);
  };
  sh('git', ['checkout', '-q', '--', 'supabase/config.toml', 'scripts/test-db.mjs', 'scripts/test-db/users.mjs'], BOOSTER_DIR);
  // REAL_OWN_DB_PORT: the stack's first port (default 54620), when another own stack already holds 54620–54622.
  const base = Number(process.env.REAL_OWN_DB_PORT ?? 54620);
  patch('supabase/config.toml', [['"booster-test"', `"booster-test-${OWN}"`], ['54421', String(base + 1)], ['54422', String(base + 2)], ['54420', String(base)]]);
  patch('scripts/test-db.mjs', [["'booster-test'", `'booster-test-${OWN}'`], ["'divaz-booster-test-db'", `'divaz-booster-test-db-${OWN}'`]]);
  patch('scripts/test-db/users.mjs', [["'booster-test'", `'booster-test-${OWN}'`], ["'divaz-booster-test-db.lock'", `'divaz-booster-test-db-${OWN}.lock'`]]);
  log(`own test DB: booster-test-${OWN} on ${base + 1}`);
}
const db =spawnSync(process.execPath, ['scripts/test-db.mjs', 'up'], { cwd: BOOSTER_DIR, encoding: 'utf8', env: plainEnv() });
const dbLine = String(db.stdout).trim().split('\n').pop();
log(dbLine);
if (db.status !== 0) process.exit(1);
const dbEnv = Object.fromEntries(String(spawnSync(process.execPath, ['scripts/test-db.mjs', 'env'], { cwd: BOOSTER_DIR, encoding: 'utf8', env: plainEnv() }).stdout)
  .split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
if (!/^http:\/\/(127\.0\.0\.1|localhost)/.test(dbEnv.NEXT_PUBLIC_SUPABASE_URL ?? '')) { log('the test DB address is not local — stop'); process.exit(1); }

// ── 3. env files of the clones (gitignored there; only local values) ───────
const envFile = (obj) => Object.entries(obj).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
const boosterEnv = {
  ...dbEnv,
  NEXT_PUBLIC_APP_URL: URLS.booster,
  BOT_LOOKUP_SECRET: S.lookupSecret,
  BOT_WEBHOOK_SECRET: S.webhookSecret,
  BOT_WEBHOOK_URL: URLS.lizi,
  PORTAL_URL: URLS.portal,
  PORTAL_BRIDGE_SECRET: S.bridgeSecret,
  CRON_SECRET: S.cronSecret,
  CLIENT_CREDENTIALS_KEY: S.credentialsKey,
  REPORT_TOKEN_SECRET: S.reportSecret,
  NEXT_TELEMETRY_DISABLED: '1',
};
fs.writeFileSync(path.join(BOOSTER_DIR, '.env.local'), envFile(boosterEnv));
const portalVars = { BOT_SECRET: S.botSecret, BRIDGE_SECRET: S.bridgeSecret, DIRECTORY_KEY: S.directoryKey, MAIL_KEY: S.mailKey, TURNSTILE_SECRET: S.turnstile };
fs.writeFileSync(path.join(PORTAL_DIR, '.dev.vars'), envFile(portalVars));

// Every Node process of the harness: the egress guard preloaded, telemetry off, no update checks, no shell secret.
// next/font/google is answered from a local file instead of fonts.googleapis.com (Next's own test hook).
const quietEnv = (who) => childEnv(who, { NEXT_FONT_GOOGLE_MOCKED_RESPONSES: path.join(HERE, 'font-mock.cjs') });

// ── 4. the portal's local D1: the repo's migrations ────────────────────────
const wrangler = path.join(PORTAL_DIR, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const mig = spawnSync(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'DB', '--local'], { cwd: PORTAL_DIR, encoding: 'utf8', env: quietEnv('portal-d1') });
log(`portal D1 migrations: ${mig.status === 0 ? 'applied' : 'FAILED'} · ${String(mig.stdout + mig.stderr).trim().split('\n').filter((l) => /✅|No migrations|error/i.test(l)).slice(-2).join(' | ')}`);
if (mig.status !== 0) process.exit(1);

// ── 5. start both, detached, logs in the scratch folder ────────────────────
function start(name, cwd, args) {
  const out = fs.openSync(path.join(DIR, `${name}.log`), 'w');
  const child = spawn(process.execPath, args, { cwd, detached: true, stdio: ['ignore', out, out], windowsHide: true, env: quietEnv(name) });
  child.unref();
  return child.pid;
}
fs.writeFileSync(EGRESS_LOG, '');
const pids = {
  portal: start('portal', PORTAL_DIR, [wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(PORTS.portal), '--inspector-port', '0', '--show-interactive-dev-session=false']),
  booster: start('booster', BOOSTER_DIR, [path.join(BOOSTER_DIR, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '-H', '127.0.0.1', '-p', String(PORTS.booster)]),
};
writeState({ ...prev, secrets: S, locks, commits, pids, urls: URLS, ports: PORTS, startedAt: new Date().toISOString() });

async function waitUp(name, url, ok, ms = 240000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(30000) }); if (await ok(r)) return true; } catch {}
    if (!alive(pids[name])) { log(`${name} exited — see ${path.join(DIR, `${name}.log`)}`); return false; }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}
const portalUp = await waitUp('portal', `${URLS.portal}/`, async (r) => r.status === 200);
log(`portal ${portalUp ? 'up' : 'NOT up'} on ${URLS.portal}`);
// Booster's own answer of which DB it uses (the live-db guard of its tests reads the same route).
const boosterUp = await waitUp('booster', `${URLS.booster}/api/diag/db`, async (r) => r.ok && /127\.0\.0\.1|localhost/.test(await r.text()));
log(`booster ${boosterUp ? 'up (on the local test DB)' : 'NOT up'} on ${URLS.booster}`);
console.info(`HQ_REAL ${portalUp && boosterUp ? 'PASS' : 'FAIL'} · booster ${commits.booster} · portal ${commits.portal}`);
process.exit(portalUp && boosterUp ? 0 : 1);
