-- Workout-timer runs saved as one block instead of loose sets.
--
-- Every gym_sets row from one timer run (an Intervals or AMRAP) shares a
-- block_id and carries the block's shape: its kind, the work and rest
-- seconds, and how many rounds were finished. The app groups rows by
-- block_id and shows each block as one card. Ordinary sets leave these null.
--
-- Columns rather than a new table, so the existing gym_sets policies (owner,
-- and followers' read access) already cover them; nothing else to grant.
-- This also gives interval rest a real home: it used to live only in the
-- set's name ("Intervals 45s on / 15s off").
--
-- Run this BEFORE merging: saving a session writes these columns.

alter table gym_sets add column if not exists block_id uuid;
alter table gym_sets add column if not exists block_kind text;
alter table gym_sets add column if not exists block_work_seconds integer;
alter table gym_sets add column if not exists block_rest_seconds integer;
alter table gym_sets add column if not exists block_rounds integer;

alter table gym_sets drop constraint if exists gym_sets_block_kind_check;
alter table gym_sets add constraint gym_sets_block_kind_check
  check (block_kind is null or block_kind in ('intervals', 'amrap'));

create index if not exists gym_sets_block_id_idx on gym_sets(block_id) where block_id is not null;
