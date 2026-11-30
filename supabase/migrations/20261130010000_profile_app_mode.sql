-- What each person uses The Clubhouse for, so the app can hide the half
-- they don't (Me → "Use The Clubhouse for"):
--   'both'        everything (the default, and how it was before)
--   'individual'  their own activities only: no Teams tab
--   'team'        their teams only: no Feed, Insights or Log
--
-- On the profile rather than the device, so it follows them to a new phone.
-- People already update their own profile row (name, sports), so no new
-- policy is needed.
--
-- Safe to run before or after merging: until it's run, the setting is kept
-- on the device only.

alter table profiles add column if not exists app_mode text not null default 'both';
alter table profiles drop constraint if exists profiles_app_mode_check;
alter table profiles add constraint profiles_app_mode_check check (app_mode in ('both', 'individual', 'team'));
