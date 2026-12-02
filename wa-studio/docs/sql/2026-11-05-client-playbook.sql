-- Client-mode playbook (spec 2026-11-05 "client mode on the bot number", stage 1).
--
-- server/lib/client-mode/playbook.js#loadPlaybook reads this column for the
-- owner's business and falls back to the code default (DEFAULT_PLAYBOOK, seeded
-- from the Diva Ost leads persona) when the row, the column or the value is
-- missing — so nothing breaks before this runs. Stored partial: any section left
-- out keeps the code default. Edited later from the WA Studio "לקוחות" tab
-- (stage 7). A column on an existing table: no new grants needed.
--
-- NOT yet applied to production.
begin;

alter table business_profiles
  add column if not exists client_playbook jsonb;

comment on column business_profiles.client_playbook is
  'Client-mode playbook: {voice, do, dont, examples, states}. Null = code default (server/lib/client-mode/playbook.js).';

commit;
