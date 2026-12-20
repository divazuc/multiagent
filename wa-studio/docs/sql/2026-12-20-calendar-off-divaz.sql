-- 2026-12-20 — Lizi no longer schedules meetings in chat (Diva, 20.12: "מאשרת להסיר").
-- The calendar module on Diva's business (the only enabled calendar row) was
-- the old express characterization meeting. Turning it off removes the slot
-- offer from Lizi's prompt and the calendar.book action. Reversible: set
-- enabled = true again (settings and the Google connection are kept).
-- Run once, before or right after the server branch goes up.
update public.business_modules
   set enabled = false
 where module_key = 'calendar'
   and business_id = '86efa161-9af8-45c1-924f-6ec39850f114';
