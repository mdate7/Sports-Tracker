-- Golf match play: a round can also be a match against other people.
--
-- 1. golf_details gets the match's format and how it finished, from the
--    signed-in player's side. All null for a round that wasn't a match.
--      match_format  'singles' for now; 'fourball', 'foursomes', 'threeball'
--                    and 'scramble' are allowed already so later formats
--                    need no further migration for this column.
--      match_result  'won' | 'lost' | 'halved'
--      match_margin  as golfers write it: '3&2', '2 up', 'AS'
--    The result is stored (not just worked out from the scores) so the feed,
--    friends' cards and Insights can show it without the other players' rows.
--
-- 2. golf_match_players: the other people in the match (opponents now,
--    partners later), as typed names. Their hole-by-hole scores are an array
--    in hole order (strokes[1] is hole 1), with nulls for holes not entered,
--    so the app can work out each hole's result with handicap shots.
--
-- Run this BEFORE merging the match-play PR: the app's feed query asks for
-- golf_match_players, and the whole feed fails to load without it.
-- Idempotent.

alter table golf_details add column if not exists match_format text;
alter table golf_details add column if not exists match_result text;
alter table golf_details add column if not exists match_margin text;

alter table golf_details drop constraint if exists golf_details_match_format_check;
alter table golf_details add constraint golf_details_match_format_check
  check (match_format is null or match_format in ('singles', 'fourball', 'foursomes', 'threeball', 'scramble'));
alter table golf_details drop constraint if exists golf_details_match_result_check;
alter table golf_details add constraint golf_details_match_result_check
  check (match_result is null or match_result in ('won', 'lost', 'halved'));

create table if not exists golf_match_players (
  id                uuid primary key default gen_random_uuid(),
  match_id          uuid not null references matches(id) on delete cascade,
  position          integer not null,
  name              text not null,
  side              text not null,
  playing_handicap  integer,
  strokes           smallint[] not null default '{}',
  created_at        timestamptz not null default now(),
  constraint golf_match_players_position_unique unique (match_id, position),
  constraint golf_match_players_side_check check (side in ('partner', 'opponent')),
  constraint golf_match_players_handicap_check
    check (playing_handicap is null or playing_handicap between -10 and 54),
  constraint golf_match_players_name_check check (char_length(name) between 1 and 60)
);

create index if not exists golf_match_players_match_id_idx on golf_match_players(match_id);

alter table golf_match_players enable row level security;
grant select, insert, update, delete on golf_match_players to authenticated;

-- Same two policies as every other per-activity table: the round's owner can
-- do anything, followers can read (so the match shows on friends' cards).
drop policy if exists golf_match_players_owner_all on golf_match_players;
create policy golf_match_players_owner_all on golf_match_players
  for all to authenticated
  using (exists (select 1 from matches m where m.id = golf_match_players.match_id and m.user_id = auth.uid()))
  with check (exists (select 1 from matches m where m.id = golf_match_players.match_id and m.user_id = auth.uid()));

drop policy if exists golf_match_players_select_followers on golf_match_players;
create policy golf_match_players_select_followers on golf_match_players
  for select to authenticated
  using (exists (
    select 1 from matches m
    join follows f on f.followee_id = m.user_id
    where m.id = golf_match_players.match_id and f.follower_id = auth.uid()
  ));
