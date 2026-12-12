-- players.aliases: other names a player goes by ("Shep", "FCR", Jack's
-- surnames for players saved under a first name). Used by the squad paste
-- (matchSquadName in teams.js) and "Sync from Jack's sheet", which save hand
-- matches here so they're recognised next time.
--
-- The column was added in the SQL Editor in Oct 2026 for the WhatsApp
-- backfill, before it was kept as a migration. This file records it so the
-- repo's history is complete. It changes nothing if the column is already
-- there.

alter table players add column if not exists aliases text[] not null default '{}';
