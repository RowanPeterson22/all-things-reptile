-- NOT YET APPLIED. Apply AFTER feature/accounts is merged and deployed.
-- The plaque email waitlist (20261220090000_plaques.sql) is replaced by ATR
-- accounts and plaque claims (20261221090000_accounts_animals.sql). Only test
-- rows ever existed. Kept separate so main's code keeps working until the
-- accounts code is live.
drop table if exists public.plaque_registrations;
drop function if exists public.plaque_registrations_keep_consent();
