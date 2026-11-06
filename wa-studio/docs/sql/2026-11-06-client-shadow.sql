-- Client-mode shadow week (spec 2026-11-05 "client mode on the bot number",
-- §6.3, stage 5).
--
-- While business_profiles.client_shadow is true (the default) nothing the
-- client agent writes goes to the client by itself: every answer becomes a
-- row in client_drafts and a Telegram message to Diva with three one-time
-- links (send / edit and send / I'll answer) — server/lib/client-mode/shadow.js,
-- server/routes/client-drafts.js. The token is stored only as a SHA-256 hash.
-- No auto-send on timeout: a draft nobody tapped just expires.
--
-- Every edit is kept in client_corrections as (context, draft, final). The
-- newest ones go into the client agent's prompt as examples, and the eval
-- script runs them as extra cases (--live-playbook).
--
-- Leaving the shadow week is Diva's call: set client_shadow = false for her
-- business. The bot suggests it in Telegram after 8 of the last 10 drafts went
-- out unedited.
--
-- Run after 2026-11-06-client-agent.sql. NOT yet applied to production.
begin;

alter table business_profiles
  add column if not exists client_shadow boolean not null default true;

comment on column business_profiles.client_shadow is
  'Client-mode shadow week: true = every client-mode answer waits for the owner in Telegram (server/lib/client-mode/shadow.js).';

create table if not exists client_drafts (
  id             bigint generated always as identity primary key,
  business_id    uuid not null references businesses(id) on delete cascade,
  session_id     text not null,            -- the client's WhatsApp number
  token_hash     text not null unique,     -- sha256 of the one-time token in the Telegram links
  status         text not null default 'pending'
                 check (status in ('pending', 'sending', 'sent', 'edited', 'mine', 'superseded')),
  client_message text,                     -- what the client wrote (the turn)
  context        jsonb,                    -- {who, history, client_refs}
  draft          text not null,            -- what the agent proposed
  final          text,                     -- what went out (sent / edited)
  request_id     text,                     -- the portal request the answer was about
  created_at     timestamptz not null default now(),
  decided_at     timestamptz
);

create index if not exists client_drafts_biz_idx
  on client_drafts (business_id, created_at desc);
create index if not exists client_drafts_pending_idx
  on client_drafts (business_id, session_id) where status = 'pending';

create table if not exists client_corrections (
  id          bigint generated always as identity primary key,
  business_id uuid not null references businesses(id) on delete cascade,
  session_id  text,
  draft_id    bigint references client_drafts(id) on delete set null,
  context     jsonb,                       -- {message, who, history}
  draft       text not null,
  final       text not null,
  created_at  timestamptz not null default now()
);

create index if not exists client_corrections_biz_idx
  on client_corrections (business_id, created_at desc);

alter table client_drafts enable row level security;
alter table client_corrections enable row level security;

grant select, insert, update, delete on public.client_drafts to service_role;
grant select, insert, update, delete on public.client_corrections to service_role;
grant usage, select on sequence public.client_drafts_id_seq to service_role;
grant usage, select on sequence public.client_corrections_id_seq to service_role;

commit;
