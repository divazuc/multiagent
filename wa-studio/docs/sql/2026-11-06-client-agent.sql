-- Client-mode agent (spec 2026-11-05 "client mode on the bot number", §6.2,
-- stage 3).
--
-- server/lib/client-mode/handler.js stores every reply of the client agent as
-- an 'out' row with the portal request it was about, so a client who later
-- quotes that reply is attached to the same request. Before this runs the
-- insert is retried without the column and a quote just is not mapped.
--
-- Run after 2026-11-06-client-mode-gate.sql. NOT yet applied to production.
begin;

-- client_messages is created by 2026-11-06-client-mode-gate.sql, which sorts
-- after this file; the identical create here lets a fresh database apply in one pass.
create table if not exists client_messages (
  id            bigint generated always as identity primary key,
  business_id   uuid not null references businesses(id) on delete cascade,
  session_id    text not null,            -- the client's WhatsApp number, as Meta sends it
  direction     text not null check (direction in ('in', 'out')),
  wa_message_id text,
  message_type  text,
  text          text,
  media         jsonb,                    -- [{type, id, mime, caption}]
  client_refs   jsonb,                    -- the portal's clients for this contact
  draft         text,                     -- shadow week: what the agent proposed
  sent_text     text,                     -- what actually went out
  handled       text,                     -- client_mode | standdown
  created_at    timestamptz not null default now()
);
-- As in 2026-11-06-client-mode-gate.sql: service role only.
alter table client_messages enable row level security;
grant select, insert, update, delete on public.client_messages to service_role;
grant usage, select on sequence public.client_messages_id_seq to service_role;

alter table client_messages
  add column if not exists request_id text;   -- the portal request this reply was about

create index if not exists client_messages_wa_idx
  on client_messages (business_id, wa_message_id) where direction = 'out';

commit;
