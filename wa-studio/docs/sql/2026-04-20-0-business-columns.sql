-- Columns the server code reads that no earlier schema file defines.
-- Idempotent; sorts before every other migration so a fresh database gets them first.
alter table businesses add column if not exists contact_name text;
alter table businesses add column if not exists wa_phone_number_id text;
alter table businesses add column if not exists owner_name text;
alter table businesses add column if not exists contact_email text;
alter table businesses add column if not exists phone text;
alter table business_profiles add column if not exists contact_name text;
alter table business_profiles add column if not exists contact_email text;
alter table business_profiles add column if not exists contact_phone text;
