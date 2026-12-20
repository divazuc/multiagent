-- After payment, before the sketches (Diva 16.12): Booster holds the sketch
-- task until the client confirms in WhatsApp.
--
-- server/lib/client-mode/x2-outbox.js sets confirm_wait_at when the x2_paid
-- message with the summary and the confirm button goes out; x2-confirm.js sends
-- the client's additions and confirm to Booster while it is set, and clears it
-- on the confirm (confirmed_at) or when Booster says the lead is not waiting.
-- Before this runs nothing breaks: the outbox logs that the wait was not saved,
-- and the client's messages take the normal flow (no additions, no confirm).
-- Run after 2026-12-01-x2-sessions.sql.
--
-- NOT yet applied to production.
begin;

alter table x2_sessions add column if not exists confirm_wait_at timestamptz;
alter table x2_sessions add column if not exists confirmed_at    timestamptz;

commit;
