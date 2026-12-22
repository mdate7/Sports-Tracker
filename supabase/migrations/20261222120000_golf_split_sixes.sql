-- Golf: allow the Split Sixes format (three players, six points a hole).
-- Only the list of allowed formats changes; the points are worked out from the
-- scores already kept in golf_holes and golf_match_players. Idempotent.
--
-- Run before merging: without it, saving a Split Sixes round is refused.
-- Everything else works either way.

alter table golf_details drop constraint if exists golf_details_match_format_check;
alter table golf_details add constraint golf_details_match_format_check
  check (match_format is null or match_format in ('singles', 'fourball', 'foursomes', 'threeball', 'scramble', 'sixes'));
