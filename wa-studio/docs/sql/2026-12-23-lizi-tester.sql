-- Lizi tester screen (WA Studio tab "בוחן ליזי", spec 2026-12-23 lizi-tester-sandbox §6, task 0609e34d).
-- NOT run by the agent. Run once in the bot's Supabase (SQL editor). Safe to run again.
--
-- lizi_test_runs  — one row per tester round (server/sandbox/run.mjs → sandbox/upload.mjs).
--                   results = the round's cases with their WhatsApp-like transcripts (jsonb).
-- lizi_test_flags — a flag Diva puts on one message of a conversation: what Lizi should have
--                   answered, a note, and a status (open · approved for a fix · rejected · fixed).
--
-- Only the server (service_role) reads and writes; the studio reaches them through
-- /studio/rpc (lib/studio.js, tester* ops, admin key only). No anon / authenticated grant.

create table if not exists public.lizi_test_runs (
  id          uuid primary key default gen_random_uuid(),
  round       integer not null,
  branch      text,
  model       boolean not null default false,
  cases       integer not null default 0,
  passed      integer not null default 0,
  failed      integer not null default 0,
  not_built   integer not null default 0,
  cost_usd    numeric(10,4) not null default 0,
  ms          integer not null default 0,
  ran_at      timestamptz not null,
  results     jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists lizi_test_runs_ran_at_idx on public.lizi_test_runs (ran_at desc);

create table if not exists public.lizi_test_flags (
  id          uuid primary key default gen_random_uuid(),
  run_id      uuid not null references public.lizi_test_runs(id) on delete cascade,
  case_id     text not null,
  turn        integer not null,
  msg         integer not null default 0,
  said        text,
  expected    text,
  note        text,
  status      text not null default 'open'
              check (status in ('open', 'approved', 'rejected', 'fixed')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists lizi_test_flags_run_idx on public.lizi_test_flags (run_id, case_id);
create index if not exists lizi_test_flags_status_idx on public.lizi_test_flags (status);

alter table public.lizi_test_runs  enable row level security;
alter table public.lizi_test_flags enable row level security;

grant select, insert, update, delete on public.lizi_test_runs  to service_role;
grant select, insert, update, delete on public.lizi_test_flags to service_role;
