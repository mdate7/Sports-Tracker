-- Turns on gym sessions from Garmin for one linked person. Run in the SQL
-- Editor after the 20261229200000_garmin_gym.sql migration, the garmin-sync
-- deploy AND the merge. Put their display name in the quotes.
--
-- Clearing last_synced_at makes the next check go back to their start date, so
-- earlier sessions come in too. Nothing already imported comes in twice.

update public.garmin_links l
set include_gym = true, last_synced_at = null
from public.profiles p
where p.id = l.user_id and p.display_name = 'THEIR NAME'
returning p.display_name, l.include_gym;
