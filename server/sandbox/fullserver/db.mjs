// A local test database for the full-server run (task 3d5b6439): Postgres +
// PostgREST in two throwaway Docker containers, bound to 127.0.0.1 only.
// The schema is ONLY what the repo holds (base schemas + wa-studio/docs/sql in
// date order + server/schema) — nothing is read from the live database. What
// the repo does not define is reported, and created minimally from the code
// (MISSING_TABLES below), so the run can go on.
//
// up()   → { restUrl, serviceKey, notes[] }   down() → removes both containers.

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const TAG = `lizi-fs-${process.pid}`;
const NET = `${TAG}-net`;
const PG = `${TAG}-pg`;
const REST = `${TAG}-rest`;
const PG_PORT = Number(process.env.FS_PG_PORT ?? 3071);
const REST_PORT = Number(process.env.FS_REST_PORT ?? 3072);
const JWT_SECRET = crypto.randomBytes(32).toString('hex'); // local only, dies with the container
const PG_PASS = crypto.randomBytes(12).toString('hex');

const docker = (args, opts = {}) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });

function jwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64(payload);
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

// Supabase's roles and the two helpers the migrations call, on a plain Postgres.
const PRELUDE = `
create extension if not exists pgcrypto;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator login noinherit password '${PG_PASS}'; end if;
end $$;
grant anon, authenticated, service_role to authenticator;
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $f$ select null::uuid $f$;
create or replace function auth.role() returns text language sql stable as $f$ select current_setting('request.jwt.claim.role', true) $f$;
grant usage on schema public, auth to anon, authenticated, service_role;
`;

// SQL files, in the order the repo's history applies them.
function sqlFiles() {
  const base = [
    'workflow-generator/projects/whatsapp-ai-sales-agent/schema.sql',
    'workflow-generator/projects/whatsapp-ai-sales-agent/schema_v2.sql',
    'server/schema/agent_runs.sql',
  ];
  const dir = path.join(REPO, 'wa-studio/docs/sql');
  const migs = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => `wa-studio/docs/sql/${f}`);
  return [...base, ...migs];
}

function psql(sql, { onError = 'stop' } = {}) {
  return docker(['exec', '-i', PG, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', `ON_ERROR_STOP=${onError === 'stop' ? 1 : 0}`, '-q'], { input: sql });
}

export async function up({ extraSql = '', fetchFn = fetch } = {}) {
  const notes = [];
  down({ quiet: true });
  docker(['network', 'create', NET]);
  docker(['run', '-d', '--name', PG, '--network', NET, '-p', `127.0.0.1:${PG_PORT}:5432`,
    '-e', `POSTGRES_PASSWORD=${PG_PASS}`, 'postgres:16']);
  for (let i = 0; ; i++) {
    try { docker(['exec', PG, 'pg_isready', '-U', 'postgres']); psql('select 1;'); break; }
    catch (e) { if (i > 60) throw new Error('postgres did not start'); await new Promise((r) => setTimeout(r, 500)); }
  }
  psql(PRELUDE);
  const apply = (f) => {
    const r = spawnSync('docker', ['exec', '-i', PG, 'psql', '-U', 'postgres', '-d', 'postgres', '-q', '-v', 'ON_ERROR_STOP=0'],
      { input: fs.readFileSync(path.join(REPO, f), 'utf8'), encoding: 'utf8' });
    const errors = String(r.stderr ?? '').split('\n').filter((l) => /ERROR/.test(l)).map((l) => l.replace(/^psql:<stdin>:/, 'line '));
    return errors;
  };
  // Each file on its own, errors kept: a file that fails on a fresh database is itself a finding.
  for (const f of sqlFiles()) notes.push({ file: f, errors: apply(f) });
  if (extraSql) psql(extraSql);
  // Second pass: a file that failed only because it sorts before the one that creates its table.
  for (const n of notes) if (n.errors.length) { n.secondPass = apply(n.file); }
  psql(`grant all on all tables in schema public to service_role;
        grant all on all sequences in schema public to service_role;
        grant execute on all functions in schema public to service_role;
        notify pgrst, 'reload schema';`);
  docker(['run', '-d', '--name', REST, '--network', NET, '-p', `127.0.0.1:${REST_PORT}:3000`,
    '-e', `PGRST_DB_URI=postgres://authenticator:${PG_PASS}@${PG}:5432/postgres`,
    '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=anon',
    '-e', `PGRST_JWT_SECRET=${JWT_SECRET}`, 'public.ecr.aws/supabase/postgrest:v16.5']);
  const restUrl = `http://127.0.0.1:${REST_PORT}`;
  for (let i = 0; ; i++) {
    try { const r = await fetchFn(`${restUrl}/`); if (r.ok) break; } catch {}
    if (i > 60) throw new Error('postgrest did not start');
    await new Promise((r) => setTimeout(r, 500));
  }
  return { restUrl, serviceKey: jwt({ role: 'service_role', iss: 'lizi-sandbox' }), notes, psql };
}

export function down({ quiet = false } = {}) {
  for (const args of [['rm', '-f', REST], ['rm', '-f', PG], ['network', 'rm', NET]]) {
    try { docker(args); } catch (e) { if (!quiet) console.error('[db] cleanup:', args.join(' '), String(e.stderr ?? '').trim()); }
  }
}

export { PG, REST, PG_PORT, REST_PORT };
