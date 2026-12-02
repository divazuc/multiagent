-- Client-mode status updates (spec 2026-11-05 "client mode on the bot number",
-- §6.6, stage 6).
--
-- Every 2 minutes the bot reads the portal's queue (GET /bot/updates) and tells
-- the client when Diva moved a WhatsApp request in Booster — plain text inside
-- 24h of the client's last message, an approved utility template outside it —
-- then acks it (POST /bot/ack). server/lib/client-mode/updates.js.
--
-- client_notices is what makes it "never twice": a notice is claimed here
-- (notice_id = the portal's notice id, primary key) before the send. It also
-- holds the one reminder on a 'ready' nobody answered for 3 business days
-- (reminded_at, claimed before the send).
--
-- Run after 2026-11-06-client-shadow.sql. NOT yet applied to production.
begin;

create table if not exists client_notices (
  notice_id     text primary key,          -- the portal's bot_notices.id
  business_id   uuid not null references businesses(id) on delete cascade,
  session_id    text not null,             -- the client's WhatsApp number
  request_id    text not null,             -- the portal request
  client_ref    text,
  kind          text not null,             -- the portal status: in_work · ready · returned · approved
  title         text,
  track_url     text,
  contact_name  text,
  status        text not null default 'sending'
                check (status in ('sending', 'sent', 'failed', 'held', 'skipped')),
  channel       text check (channel in ('text', 'template')),
  attempts      int not null default 1,
  wa_message_id text,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz,
  reminded_at   timestamptz
);

create index if not exists client_notices_request_idx
  on client_notices (request_id, created_at);
create index if not exists client_notices_remind_idx
  on client_notices (status) where kind = 'ready' and reminded_at is null;

alter table client_notices enable row level security;

grant select, insert, update, delete on public.client_notices to service_role;

commit;
