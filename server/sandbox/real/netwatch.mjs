// The outside view of "nothing leaves the machine": the OS's own TCP table, for every process of the harness and
// their children (Next's Turbopack, workerd, esbuild…), including the ones egress-guard.cjs cannot see into.
// sample(pids) → { procs, foreign: [{ pid, name, remote, port, state }] }   watch(pids) → { stop() → all foreign seen }
import { execFile } from 'node:child_process';

const PS = (script) => new Promise((resolve) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, maxBuffer: 16 << 20 },
    (err, out) => resolve(err ? null : out));
});

const LOCAL = /^(127\.|::1$|0\.0\.0\.0$|::$|::ffff:127\.)/;

export async function sample(rootPids) {
  if (process.platform !== 'win32') return { procs: [], foreign: [], unsupported: true };
  const roots = rootPids.filter(Boolean).join(',');
  const script = `
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name
$set = New-Object 'System.Collections.Generic.HashSet[int]'
foreach ($r in @(${roots})) { [void]$set.Add([int]$r) }
do { $n = $set.Count; foreach ($p in $all) { if ($set.Contains([int]$p.ParentProcessId)) { [void]$set.Add([int]$p.ProcessId) } } } while ($set.Count -ne $n)
$procs = $all | Where-Object { $set.Contains([int]$_.ProcessId) } | ForEach-Object { @{ pid = $_.ProcessId; name = $_.Name } }
$all_tcp = @(Get-NetTCPConnection -ErrorAction Stop)
$tcp = $all_tcp | Where-Object { $set.Contains([int]$_.OwningProcess) } |
  ForEach-Object { @{ pid = $_.OwningProcess; remote = $_.RemoteAddress; port = $_.RemotePort; state = "$($_.State)" } }
$udp = Get-NetUDPEndpoint -ErrorAction SilentlyContinue | Where-Object { $set.Contains([int]$_.OwningProcess) } |
  ForEach-Object { @{ pid = $_.OwningProcess; local = $_.LocalAddress; port = $_.LocalPort } }
@{ procs = @($procs); tcp = @($tcp); udp = @($udp); tcpAll = $all_tcp.Count } | ConvertTo-Json -Depth 4 -Compress`;
  const out = await PS(script);
  if (!out) return { procs: [], foreign: [], error: 'powershell failed' };
  const j = JSON.parse(out);
  const names = new Map((j.procs ?? []).map((p) => [p.pid, p.name]));
  const foreign = (j.tcp ?? []).filter((c) => !LOCAL.test(String(c.remote)) && c.state !== 'Listen')
    .map((c) => ({ ...c, name: names.get(c.pid) ?? '?' }));
  // A UDP socket bound to a non-loopback address is a way out too (DNS of a non-Node process).
  const udpOut = (j.udp ?? []).filter((u) => !LOCAL.test(String(u.local))).map((u) => ({ ...u, name: names.get(u.pid) ?? '?' }));
  // The machine always has listening sockets: an empty table means the read failed, not that nothing is open.
  if (!(j.tcpAll > 0)) return { procs: j.procs ?? [], foreign, udp: udpOut, error: 'empty TCP table' };
  const missing = rootPids.filter((p) => p && !(j.procs ?? []).some((x) => x.pid === p));
  return { procs: j.procs ?? [], foreign, udp: udpOut, ...(missing.length ? { error: `pids not found: ${missing.join(',')}` } : {}) };
}

export function watch(rootPids, everyMs = 1500) {
  const seen = new Map();
  const udp = new Map();
  let samples = 0; // valid ones only
  let failed = 0;
  let running = true;
  const loop = (async () => {
    while (running) {
      const s = await sample(rootPids());
      if (s.error || s.unsupported || !s.procs.length) { failed++; } else samples++;
      for (const f of s.foreign) seen.set(`${f.name}:${f.remote}:${f.port}`, f);
      for (const u of s.udp ?? []) udp.set(`${u.name}:${u.local}:${u.port}`, u);
      await new Promise((r) => setTimeout(r, everyMs));
    }
  })();
  return { async stop() { running = false; await loop; return { samples, failed, foreign: [...seen.values()], udp: [...udp.values()] }; } };
}
