-- Garmin import for more than one person. Each person runs their own copy of
-- tools/garmin_google.gs, with their own key, in their own Google account. The
-- key never comes here.
--
-- garmin_links.token_hash says whose script is calling: the SHA-256 of that
-- person's upload token. The token itself isn't stored, and can't be worked
-- out from the hash. The row without one is the original link, which goes on
-- using the secret GARMIN_UPLOAD_TOKEN, so that set-up needs no changes.
--
-- Order: this, then deploy garmin-sync, then link the second person
-- (supabase/scripts/garmin_link_person.sql). The old function stops working if
-- it finds two people. Changes no existing data. Idempotent.

begin;

alter table public.garmin_links add column if not exists token_hash text;
alter table public.garmin_links drop constraint if exists garmin_links_token_hash_check;
alter table public.garmin_links add constraint garmin_links_token_hash_check check (token_hash ~ '^[0-9a-f]{64}$');

-- One token, one person, or someone would get another person's activities.
create unique index if not exists garmin_links_token_hash_key on public.garmin_links (token_hash);

-- Was one row in all. Now one row without a token of its own, because they
-- would all share the secret.
create unique index if not exists garmin_links_one_on_secret on public.garmin_links ((true)) where token_hash is null;
drop index if exists public.garmin_links_only_one;

commit;
