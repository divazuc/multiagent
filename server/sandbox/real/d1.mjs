// A read or write of the portal's LOCAL D1 (wrangler d1 execute --local): the scratch clone's own database, never live.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { EGRESS_LOG, HERE, PORTAL_DIR } from './config.mjs';

export function d1(sql) {
  const wrangler = path.join(PORTAL_DIR, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const r = spawnSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', '--local', '--json', '--command', sql], {
    cwd: PORTAL_DIR, encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: `--require "${path.join(HERE, 'egress-guard.cjs').replace(/\\/g, '/')}"`, EGRESS_LOG, EGRESS_WHO: 'portal-d1', WRANGLER_SEND_METRICS: 'false', CI: '1' },
  });
  if (r.status !== 0) throw new Error(`d1: ${String(r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ')}`);
  return JSON.parse(r.stdout)[0]?.results ?? [];
}
