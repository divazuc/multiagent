// A read or write of the portal's LOCAL D1 (wrangler d1 execute --local): the scratch clone's own database, never live.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { PORTAL_DIR, childEnv } from './config.mjs';

export function d1(sql) {
  const wrangler = path.join(PORTAL_DIR, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const r = spawnSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', '--local', '--json', '--command', sql], {
    cwd: PORTAL_DIR, encoding: 'utf8',
    env: childEnv('portal-d1'),
  });
  if (r.status !== 0) throw new Error(`d1: ${String(r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ')}`);
  return JSON.parse(r.stdout)[0]?.results ?? [];
}
