-- Client gate on the bot number (spec 2026-11-05 "client mode on the bot
-- number", §6.1, stage 2).
--
-- server/lib/client-mode/gate.js reads business_profiles.client_mode_enabled
-- for the business that owns the receiving number. Before this runs the read
-- fails and the gate sends everything to the leads pipeline, exactly as today.
-- After it runs the switch is still off (default false) for every business.
--
-- client_messages holds client-mode traffic only — never the leads tables
-- (leads / contacts / conversation_messages), so nothing here shows up in the
-- leads board or the WA Studio statistics.
--
-- NOT yet applied to production.
begin;

alter table business_profiles
  add column if not exists client_mode_enabled boolean not null default false;

comment on column business_profiles.client_mode_enabled is
  'Client mode on this business number: known Booster client contacts go to client mode instead of the leads pipeline (server/lib/client-mode/gate.js).';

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

create index if not exists client_messages_conv_idx
  on client_messages (business_id, session_id, created_at desc);

alter table client_messages enable row level security;

grant select, insert, update, delete on public.client_messages to service_role;
grant usage, select on sequence public.client_messages_id_seq to service_role;

commit;
