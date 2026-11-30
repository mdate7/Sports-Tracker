-- Official season totals, for seasons whose numbers come from the club's own
-- records (Jack's spreadsheet) rather than from the games logged in the app.
--
-- team_season_records: the team's played / W / D / L / goals for a season.
-- player_season_totals: each player's apps, goals, assists, MOTM and DOTD.
--
-- When a season has a team_season_records row, the team view shows these
-- numbers for that season instead of adding up its games (the app doesn't
-- have every game, or every squad, from before it was used). Clean sheets,
-- cards, form and match reports still come from the games themselves.
--
-- season_start is the year the season starts: 2024 = 2024/25.
-- Filled by supabase/scripts/2026-11-30_captain_sheet_2_apply.sql, run in
-- the SQL Editor (which skips RLS); the app only reads.
--
-- Run this BEFORE merging, and before the apply script.

create table if not exists team_season_records (
  team_id       uuid not null references teams(id) on delete cascade,
  season_start  integer not null,
  played        integer not null,
  won           integer not null,
  drawn         integer not null,
  lost          integer not null,
  goals_for     integer not null,
  goals_against integer not null,
  updated_at    timestamptz not null default now(),
  primary key (team_id, season_start)
);

create table if not exists player_season_totals (
  team_id      uuid not null references teams(id) on delete cascade,
  season_start integer not null,
  player_id    uuid not null references players(id) on delete cascade,
  apps         integer not null default 0,
  goals        integer not null default 0,
  assists      integer not null default 0,
  motm         integer not null default 0,
  dotd         integer not null default 0,
  primary key (team_id, season_start, player_id)
);

alter table team_season_records enable row level security;
alter table player_season_totals enable row level security;
grant select on team_season_records to authenticated;
grant select on player_season_totals to authenticated;

-- Team members can read their team's rows. No write policies: only the SQL
-- Editor writes these.
drop policy if exists team_season_records_select_team_members on team_season_records;
create policy team_season_records_select_team_members on team_season_records
  for select to authenticated
  using (exists (select 1 from team_members
                 where team_members.team_id = team_season_records.team_id and team_members.user_id = auth.uid()));

drop policy if exists player_season_totals_select_team_members on player_season_totals;
create policy player_season_totals_select_team_members on player_season_totals
  for select to authenticated
  using (exists (select 1 from team_members
                 where team_members.team_id = player_season_totals.team_id and team_members.user_id = auth.uid()));
