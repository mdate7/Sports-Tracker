-- Club distances: how far each measured shot carried, in yards, on the club's
-- row in a practice session. One number per shot rather than an average, so
-- a mis-hit can be taken out and averages can span sessions.
--
-- The table's policies already cover the new column: you can change your own,
-- and followers can read them along with the rest of the session.
--
-- Run this BEFORE merging: a session with distances can't be saved without it.

alter table public.golf_practice_clubs add column if not exists carries smallint[] not null default '{}';

alter table public.golf_practice_clubs drop constraint if exists golf_practice_clubs_carries_check;
alter table public.golf_practice_clubs add constraint golf_practice_clubs_carries_check
  check (cardinality(carries) <= 200 and array_position(carries, null) is null
         and 1 <= all (carries) and 500 >= all (carries));
