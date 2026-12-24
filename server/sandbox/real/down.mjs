// Stop what up.mjs started (by its own pids, the whole process tree). The Booster test DB is shared with every Booster
// worktree, so it stays up unless --db is given — and even then Booster's own script refuses while another run uses it.
//   node sandbox/real/down.mjs [--db]
import { spawnSync } from 'node:child_process';
import { BOOSTER_DIR, readState, writeState } from './config.mjs';

const s = readState();
for (const [name, pid] of Object.entries(s?.pids ?? {})) {
  if (!pid) continue;
  const r = process.platform === 'win32'
    ? spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8' })
    : spawnSync('kill', ['-TERM', `-${pid}`], { encoding: 'utf8' });
  console.info(`[real:down] ${name} (pid ${pid}): ${r.status === 0 ? 'stopped' : 'not running'}`);
}
if (s) writeState({ ...s, pids: {} });
if (process.argv.includes('--db')) {
  const r = spawnSync(process.execPath, ['scripts/test-db.mjs', 'down'], { cwd: BOOSTER_DIR, encoding: 'utf8' });
  console.info(String(r.stdout).trim().split('\n').pop());
}
