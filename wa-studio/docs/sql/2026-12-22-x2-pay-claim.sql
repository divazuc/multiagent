-- "השלמתי את התשלום" before Booster has the payment (Diva 22.12).
--
-- server/lib/client-mode/x2-entry.js sets pay_claim_at when an express lead
-- says they paid and Booster does not show the payment yet; x2-paycheck.js
-- checks Booster every 2 minutes and clears it when the payment is there, or
-- after 10 minutes with one message to the client and one line to Diva.
-- Before this runs: the client still gets "אני בודקת", but no checks follow
-- (the session save logs the missing column).
-- Run after 2026-12-01-x2-sessions.sql.
--
-- NOT yet applied to production.
begin;

alter table x2_sessions add column if not exists pay_claim_at timestamptz;

commit;
