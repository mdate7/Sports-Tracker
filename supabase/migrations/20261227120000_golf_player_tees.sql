-- Golf: other players in a match can play off different tees from you, with
-- their own par and stroke index per hole. Empty means "same as the round".
-- Arrays run hole by hole, like strokes; an empty place in one falls back to
-- the round's own par or stroke index for that hole. Idempotent.
--
-- No policy changes: golf_match_players' existing ones cover new columns.
-- Run before merging: without it, a round where someone has different tees
-- can't be saved. Everything else works either way.

alter table public.golf_match_players
  add column if not exists tee_name text,
  add column if not exists pars smallint[],
  add column if not exists stroke_indexes smallint[];

alter table public.golf_match_players drop constraint if exists golf_match_players_tees_check;
alter table public.golf_match_players add constraint golf_match_players_tees_check check (
  (tee_name is null or char_length(tee_name) <= 60)
  and (pars is null or (cardinality(pars) <= 18 and 1 <= all (pars) and 9 >= all (pars)))
  and (stroke_indexes is null or (cardinality(stroke_indexes) <= 18 and 1 <= all (stroke_indexes) and 18 >= all (stroke_indexes)))
);
