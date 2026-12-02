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

alter table client_messages
  add column if not exists request_id text;   -- the portal request this reply was about

create index if not exists client_messages_wa_idx
  on client_messages (business_id, wa_message_id) where direction = 'out';

commit;
