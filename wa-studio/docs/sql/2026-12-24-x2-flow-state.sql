-- The approved flowchart of 23.12 before the subscription (Diva approved the wordings 23.12 22:12).
--
-- server/lib/client-mode/x2-entry.js keeps, per express lead:
--   talk_diva_at / talk_diva_sent_at — "לדבר עם דיוה" ([חדש 6]): the first message after it goes to Diva, then Lizi
--                                      is quiet until "לחזור לתהליך" (or a day later)
--   diva_question_at / diva_wait_at  — a specific question sent to Diva ([חדש 40]) and "לא, קודם תשובה מדיוה"
--                                      ([חדש 41]: no reminders while waiting)
--   unclear_count                    — unclear messages in a row ([חדש 25] from the second, a line to Diva from the third)
--   ask_at                           — "יש לי שאלה": a voice or a photo in the next 30 minutes is the question
--   diva_question / diva_go_at       — the question's words, and "כן, להמשיך בתהליך" (then Diva's "עניתי" sends
--                                      nothing, [חדש 42]); cleared by "עניתי" (x2-outbox.js)
--   diva_still_at                    — [חדש 43] sent, once: a business day without "עניתי" (x2-followups.js)
--   confirm_reminded_at              — [חדש 12] sent, once: a day after the summary without the confirm (x2-followups.js)
--   pay_link_at / pay_left_at        — the payment link went out ("כן, לשלוח קישור" / "לתשלום"), and [חדש 11] sent,
--                                      once: half an hour later without a payment (x2-paycheck.js)
--   start_reminded_at                — [חדש 39] "עצרנו לפני השאלון" sent, once: 23 hours after the opening without
--                                      "יאללה, מתחילים" (x2-followups.js)
--   sketches_ready_at / sketches_url — "הסקיצות מוכנות" went out (x2-outbox.js); sketch_reminded_at — [חדש 39] "מחכות
--                                      לבחירה שלכם" sent, once: two days later without a choice (x2-followups.js)
--   optout_ask_at                    — "הסר" from a lead before payment (Diva 24.12 09:28): Lizi asked "להפסיק לשלוח
--                                      לכם הודעות ותזכורות?"; no reminder until "לא, להמשיך" clears it (x2-entry.js)
--   cancelled_at                     — Booster's "ההחזר בוצע" went out (x2-outbox.js): a client who cancelled stays on
--                                      the list, with no more reminders about the site (x2-followups.js)
-- Before this runs: the session save fails and is logged; the lead still gets the answers of each message.
-- Run after 2026-12-01-x2-sessions.sql.
--
-- NOT yet applied to production.
begin;

alter table x2_sessions add column if not exists talk_diva_at timestamptz;
alter table x2_sessions add column if not exists talk_diva_sent_at timestamptz;
alter table x2_sessions add column if not exists diva_question_at timestamptz;
alter table x2_sessions add column if not exists diva_wait_at timestamptz;
alter table x2_sessions add column if not exists unclear_count integer not null default 0;
alter table x2_sessions add column if not exists ask_at timestamptz;
alter table x2_sessions add column if not exists diva_question text;
alter table x2_sessions add column if not exists diva_go_at timestamptz;
alter table x2_sessions add column if not exists diva_still_at timestamptz;
alter table x2_sessions add column if not exists confirm_reminded_at timestamptz;
alter table x2_sessions add column if not exists pay_link_at timestamptz;
alter table x2_sessions add column if not exists pay_left_at timestamptz;
alter table x2_sessions add column if not exists start_reminded_at timestamptz;
alter table x2_sessions add column if not exists sketches_ready_at timestamptz;
alter table x2_sessions add column if not exists sketches_url text;
alter table x2_sessions add column if not exists sketch_reminded_at timestamptz;
alter table x2_sessions add column if not exists optout_ask_at timestamptz;
alter table x2_sessions add column if not exists cancelled_at timestamptz;
-- A client back after a cancel or a refund tapped "להתחיל מחדש" (Diva 24.12.2026 16:18): the new start, once.
alter table x2_sessions add column if not exists rejoin_at timestamptz;

commit;
