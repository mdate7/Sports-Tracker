-- Golf match play, the other formats (four-ball, three-ball, foursomes,
-- scramble). The formats themselves were already allowed by
-- 20261213000000_golf_match_play.sql; this adds the handicap allowance used
-- (a percentage, e.g. 90 for four-ball), so a match's hole-by-hole result can
-- be worked out again exactly as it was played. Null = the format's WHS
-- default (and always null for scramble, whose team handicap uses fixed
-- shares). Idempotent.
--
-- Run before merging: the app saves this column with every round.

alter table golf_details add column if not exists match_allowance smallint;

alter table golf_details drop constraint if exists golf_details_match_allowance_check;
alter table golf_details add constraint golf_details_match_allowance_check
  check (match_allowance is null or match_allowance between 0 and 100);
