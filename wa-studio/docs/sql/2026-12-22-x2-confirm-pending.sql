-- What the client added, or the confirm, that Booster did not save yet (Diva 22.12).
--
-- server/lib/client-mode/x2-confirm.js keeps it here and tries again every 2
-- minutes, up to 6 hours; the client hears "הוספתי" / "מתחילים" only after
-- Booster saved it. Before this runs nothing breaks: a failed save goes to Diva
-- with the words, and is not retried.
-- Run after 2026-12-16-x2-confirm.sql.
--
-- NOT yet applied to production.
begin;

alter table x2_sessions add column if not exists confirm_pending jsonb;

commit;
