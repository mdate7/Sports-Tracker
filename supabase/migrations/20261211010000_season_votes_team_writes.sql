-- Let team members write their team's season vote totals, so "Sync from
-- Jack's sheet" (sheet-sync.js) can refresh them from his MOTM/DOTD noms.
-- Until now only the SQL Editor wrote player_season_votes.
--
-- Same rule as players and fixture_appearances: any member of the team.
-- Idempotent. Safe to run before merging: the live app doesn't write here.

grant insert, update, delete on player_season_votes to authenticated;

drop policy if exists player_season_votes_insert_team_members on player_season_votes;
create policy player_season_votes_insert_team_members on player_season_votes
  for insert to authenticated
  with check (exists (select 1 from team_members
                      where team_members.team_id = player_season_votes.team_id and team_members.user_id = auth.uid()));

drop policy if exists player_season_votes_update_team_members on player_season_votes;
create policy player_season_votes_update_team_members on player_season_votes
  for update to authenticated
  using (exists (select 1 from team_members
                 where team_members.team_id = player_season_votes.team_id and team_members.user_id = auth.uid()))
  with check (exists (select 1 from team_members
                      where team_members.team_id = player_season_votes.team_id and team_members.user_id = auth.uid()));

drop policy if exists player_season_votes_delete_team_members on player_season_votes;
create policy player_season_votes_delete_team_members on player_season_votes
  for delete to authenticated
  using (exists (select 1 from team_members
                 where team_members.team_id = player_season_votes.team_id and team_members.user_id = auth.uid()));
