-- Tables the server reads/writes that no other schema file creates:
-- automation_logs, portal_accounts, wa_billing_events, lead_followups.
-- Idempotent. Sorts before 2026-05-20-enable-rls-and-tighten-grants.sql, which
-- enables RLS on automation_logs.
begin;

create table if not exists automation_logs (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid references businesses(id) on delete cascade,
  type        text,
  payload     jsonb,
  created_at  timestamptz not null default now()
);

create table if not exists portal_accounts (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references businesses(id) on delete cascade,
  email         text not null unique,          -- upsert onConflict: 'email' (lib/studio.js)
  password_hash text not null,
  last_login_at timestamptz,
  created_at    timestamptz not null default now()
);

create table if not exists wa_billing_events (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  session_id  text not null,
  type        text not null default 'user_initiated',  -- user_initiated | business_initiated
  window_date date not null,
  created_at  timestamptz not null default now(),
  unique (business_id, session_id, window_date)        -- upsert onConflict (index.js logBillingEvent)
);

create table if not exists lead_followups (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references businesses(id) on delete cascade,
  session_id    text not null,
  status        text,
  message       text,
  scheduled_for timestamptz,
  sent_at       timestamptz,
  created_at    timestamptz not null default now(),
  unique (business_id, session_id)                     -- upsert onConflict (index.js follow-up)
);

alter table automation_logs   enable row level security;
alter table portal_accounts   enable row level security;
alter table wa_billing_events enable row level security;
alter table lead_followups    enable row level security;

grant select, insert, update, delete on public.automation_logs   to service_role;
grant select, insert, update, delete on public.portal_accounts   to service_role;
grant select, insert, update, delete on public.wa_billing_events to service_role;
grant select, insert, update, delete on public.lead_followups    to service_role;

-- Legacy tables no server code touches, but 2026-05-20-enable-rls-and-tighten-grants.sql
-- names them (they exist on the live DB); placeholders so that file applies on a fresh DB.
create table if not exists chat_sessions (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid references businesses(id) on delete cascade,
  created_at  timestamptz not null default now()
);
create table if not exists messages (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid references businesses(id) on delete cascade,
  created_at  timestamptz not null default now()
);
create table if not exists webhook_logs (
  id          uuid primary key default gen_random_uuid(),
  payload     jsonb,
  created_at  timestamptz not null default now()
);

alter table chat_sessions     enable row level security;
alter table messages          enable row level security;
alter table webhook_logs      enable row level security;
grant select, insert, update, delete on public.chat_sessions to service_role;
grant select, insert, update, delete on public.messages      to service_role;
grant select, insert, update, delete on public.webhook_logs  to service_role;

commit;
