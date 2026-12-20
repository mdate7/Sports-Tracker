-- Quick core and stretch sessions.
--
-- Each is saved as one block of gym_sets rows, like a timer run: a row per
-- exercise sharing a block_id, with the length in block_work_seconds. That
-- way one can stand alone or sit at the end of a gym session, and the
-- existing policies already cover it. All this adds is the two new kinds.
--
-- Run BEFORE merging: without it, saving a core or stretch session is refused
-- (nothing is lost, but nothing is saved). Existing rows don't change. Idempotent.

begin;

alter table public.gym_sets drop constraint if exists gym_sets_block_kind_check;
alter table public.gym_sets add constraint gym_sets_block_kind_check
  check (block_kind is null or block_kind in ('intervals', 'amrap', 'core', 'stretch'));

commit;
