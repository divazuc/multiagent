-- Booster's messages to express leads, sent by Lizi (spec 2026-12-01 §9, step E1b).
--
-- server/lib/client-mode/x2-outbox.js writes one row per Booster event
-- (x2_message): what went out, by which channel, or why not. It is the guard
-- against a second reminder on the same day and against sending one event
-- twice (Booster retries). Read and written only while LIZI_X2_REMINDERS=on.
-- Run after 2026-12-01-x2-sessions.sql.
--
-- NOT yet applied to production.
begin;

create table if not exists x2_outbox_log (
  event_id      text primary key,          -- Booster's outbox event id
  business_id   uuid not null references businesses(id) on delete cascade,
  phone         text not null,             -- 05XXXXXXXX
  day           date not null,             -- Asia/Jerusalem
  key           text not null,             -- x2_materials_daily, x2_paid, …
  kind          text not null check (kind in ('reminder', 'response')),
  status        text not null check (status in ('sending', 'sent', 'held', 'skipped', 'failed')),
  channel       text check (channel in ('text', 'template', 'diva')),
  reason        text,
  attempts      int not null default 1,
  wa_message_id text,
  sent_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists x2_outbox_log_lead_day on x2_outbox_log (business_id, phone, day);

alter table x2_outbox_log enable row level security;

grant select, insert, update, delete on public.x2_outbox_log to service_role;

commit;
