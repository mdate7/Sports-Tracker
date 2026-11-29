-- DOTD votes for people who weren't in the squad.
--
-- Votes and the DOTD award live on fixture_appearances, one row per player
-- per game, and a row there has always meant "played". A row with
-- played = false now means "didn't play, but got DOTD votes": it counts
-- towards DOTD and nothing else (no app, no clean sheet, no squad spot).
--
-- Every existing row played, so the default keeps them exactly as they are.
-- No new policies: the app already writes fixture_appearances.
--
-- Run this BEFORE merging: publishing a result writes this column.

alter table fixture_appearances add column if not exists played boolean not null default true;
