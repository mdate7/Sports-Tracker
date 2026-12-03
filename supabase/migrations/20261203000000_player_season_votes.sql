-- MOTM and DOTD votes ("noms") per player per season, from the club's own
-- records (Jack's spreadsheet), for seasons where votes were counted but not
-- entered game by game in the app. The Awards tab adds these to votes from
-- games entered in the app after `votes_up_to` (null = the whole season).
--
-- Idempotent, so it's safe to run from the SQL Editor and again via db push.
create table if not exists player_season_votes (
  team_id      uuid not null references teams(id) on delete cascade,
  season_start integer not null,
  player_id    uuid not null references players(id) on delete cascade,
  motm_votes   integer not null default 0 check (motm_votes >= 0),
  dotd_votes   integer not null default 0 check (dotd_votes >= 0),
  votes_up_to  date,
  primary key (team_id, season_start, player_id)
);

alter table player_season_votes enable row level security;
grant select on player_season_votes to authenticated;

-- Team members can read their team's rows. No write policies: only the SQL
-- Editor writes these, like player_season_totals.
drop policy if exists player_season_votes_select_team_members on player_season_votes;
create policy player_season_votes_select_team_members on player_season_votes
  for select to authenticated
  using (exists (select 1 from team_members
                 where team_members.team_id = player_season_votes.team_id and team_members.user_id = auth.uid()));
