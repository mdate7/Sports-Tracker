-- League table from FA Full-Time.
--
-- teams.league_table_url: the Full-Time page for the team's division (only
--   https://fulltime.thefa.com addresses are accepted by the function).
-- teams.league_team_name: how the team is written in that table, if it
--   differs from teams.name (null = match on teams.name).
-- league_tables: the last table read, one row per team, so the app shows it
--   instantly and Full-Time is asked at most every few hours.
--
-- Only the league-table Edge Function writes league_tables (with the service
-- role key, which skips RLS); team members can read their team's row.
--
-- Safe to run before merging: the live app ignores all of this.

alter table teams add column if not exists league_table_url text;
alter table teams add column if not exists league_team_name text;

create table if not exists league_tables (
  team_id    uuid primary key references teams(id) on delete cascade,
  source_url text not null,
  division   text,
  rows       jsonb not null,
  fetched_at timestamptz not null default now()
);

alter table league_tables enable row level security;
grant select on league_tables to authenticated;

drop policy if exists league_tables_select_team_members on league_tables;
create policy league_tables_select_team_members on league_tables
  for select to authenticated
  using (exists (
    select 1 from team_members
    where team_members.team_id = league_tables.team_id
      and team_members.user_id = auth.uid()
  ));

update teams
set league_table_url = 'https://fulltime.thefa.com/index.html?selectedSeason=782162040&selectedFixtureGroupAgeGroup=0&selectedCompetition=0&selectedDivision=275103753'
where name = 'GCOBAFC';
