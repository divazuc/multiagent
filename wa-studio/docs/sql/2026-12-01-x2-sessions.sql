-- Express leads on the bot number (spec 2026-12-01 "ליזי (ה1)").
--
-- server/lib/client-mode/x2-entry.js keeps one row per express lead who wrote
-- to Lizi: when the welcome went out, when a login code was last asked for
-- (never the code itself — only the portal keeps its hash), and when the lead
-- last wrote (the 24-hour window for the reminders of the next steps).
-- Read and written only while LIZI_X2=on; before this runs and with the switch
-- off nothing touches it. Run after the client-mode files (playbook, gate,
-- agent, shadow, updates).
--
-- NOT yet applied to production.
begin;

create table if not exists x2_sessions (
  business_id     uuid not null references businesses(id) on delete cascade,
  phone           text not null,            -- 05XXXXXXXX
  name            text,                     -- first name from the WhatsApp profile
  pkg             text check (pkg in ('x2_landing', 'x2_site')),
  campaign        text,
  created_at      timestamptz not null default now(),
  welcome_sent_at timestamptz,
  last_code_at    timestamptz,              -- last code request (anti-loop: one a minute)
  last_unsure_at  timestamptz,
  last_inbound_at timestamptz,
  opted_out_at    timestamptz,              -- "לא מעוניינים" / "הסר": no more reminders (x2-outbox.js)
  extended_at     timestamptz,              -- "להאריך ב-3 ימים": the one extension was used (x2-entry.js)
  primary key (business_id, phone)
);

-- 02.12: in case the table was created before the column was added.
alter table x2_sessions add column if not exists opted_out_at timestamptz;
-- 03.12: the one 3-day extension before the purge.
alter table x2_sessions add column if not exists extended_at timestamptz;

alter table x2_sessions enable row level security;

grant select, insert, update, delete on public.x2_sessions to service_role;

commit;
