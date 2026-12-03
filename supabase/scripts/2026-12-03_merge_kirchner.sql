-- Merge Jack Kirchner's two GCOBAFC player rows into one.
--   keep: e8c29ce0-7920-4bb5-9e3f-2eb438b93b3d  (52 games, not linked to an account)
--   drop: 3705091d-6795-4c07-988d-315273b0340c  (0 games, linked to Jack's account)
-- Everything moves to the kept row, and the account link moves with it, so
-- Jack's games, goals and awards follow his login. (Deleting the account row
-- without moving the link would make the app create it again next visit.)
--
-- Paste into the Supabase SQL Editor and run. All or nothing: if a check
-- fails it stops with a message and changes nothing.
begin;

do $$
declare
  v_keep uuid := 'e8c29ce0-7920-4bb5-9e3f-2eb438b93b3d';
  v_dup  uuid := '3705091d-6795-4c07-988d-315273b0340c';
  v_keep_user uuid;
  v_dup_user uuid;
begin
  if (select count(*) from players p join teams t on t.id = p.team_id and t.name = 'GCOBAFC'
      where p.id in (v_keep, v_dup) and p.display_name ilike '%kirchner%') <> 2 then
    raise exception 'Couldn''t find both Jack Kirchner rows in GCOBAFC. Nothing changed.';
  end if;
  select user_id into v_keep_user from players where id = v_keep;
  select user_id into v_dup_user from players where id = v_dup;
  if v_keep_user is not null and v_dup_user is not null and v_keep_user <> v_dup_user then
    raise exception 'Both rows are linked to different accounts. Nothing changed.';
  end if;

  -- Appearances: same game under both rows adds the numbers together.
  update fixture_appearances k set
    goals        = coalesce(k.goals, 0) + coalesce(d.goals, 0),
    assists      = coalesce(k.assists, 0) + coalesce(d.assists, 0),
    is_motm      = coalesce(k.is_motm, false) or coalesce(d.is_motm, false),
    is_dotd      = coalesce(k.is_dotd, false) or coalesce(d.is_dotd, false),
    motm_votes   = coalesce(k.motm_votes, 0) + coalesce(d.motm_votes, 0),
    dotd_votes   = coalesce(k.dotd_votes, 0) + coalesce(d.dotd_votes, 0),
    yellow_cards = coalesce(k.yellow_cards, 0) + coalesce(d.yellow_cards, 0),
    red_card     = coalesce(k.red_card, false) or coalesce(d.red_card, false)
  from fixture_appearances d
  where k.player_id = v_keep and d.player_id = v_dup and d.fixture_id = k.fixture_id;
  delete from fixture_appearances d using fixture_appearances k
  where d.player_id = v_dup and k.player_id = v_keep and k.fixture_id = d.fixture_id;
  update fixture_appearances set player_id = v_keep where player_id = v_dup;

  update fixture_goals set scorer_player_id = v_keep where scorer_player_id = v_dup;
  update fixture_goals set assist_player_id = v_keep where assist_player_id = v_dup;

  -- Club season totals and votes: add together if both rows have a season.
  update player_season_totals k set apps = k.apps + d.apps, goals = k.goals + d.goals,
    assists = k.assists + d.assists, motm = k.motm + d.motm, dotd = k.dotd + d.dotd
  from player_season_totals d
  where k.player_id = v_keep and d.player_id = v_dup and k.team_id = d.team_id and k.season_start = d.season_start;
  delete from player_season_totals d using player_season_totals k
  where d.player_id = v_dup and k.player_id = v_keep and k.team_id = d.team_id and k.season_start = d.season_start;
  update player_season_totals set player_id = v_keep where player_id = v_dup;

  update player_season_votes k set motm_votes = k.motm_votes + d.motm_votes, dotd_votes = k.dotd_votes + d.dotd_votes
  from player_season_votes d
  where k.player_id = v_keep and d.player_id = v_dup and k.team_id = d.team_id and k.season_start = d.season_start;
  delete from player_season_votes d using player_season_votes k
  where d.player_id = v_dup and k.player_id = v_keep and k.team_id = d.team_id and k.season_start = d.season_start;
  update player_season_votes set player_id = v_keep where player_id = v_dup;

  -- Team sheets: rows for a player with an account are keyed by user_id,
  -- for anyone else by player_id. Once the kept row has the account, its
  -- player_id rows become user_id rows. Where a sheet has both, the one
  -- that picked him (or, if both did, the one with his pitch position) stays.
  update team_sheet_selections set player_id = v_keep where player_id = v_dup;
  if coalesce(v_dup_user, v_keep_user) is not null then
    delete from team_sheet_selections u using team_sheet_selections p
    where u.user_id = coalesce(v_dup_user, v_keep_user) and u.player_id is null
      and p.player_id = v_keep and p.team_sheet_id = u.team_sheet_id
      and (p.is_in or not coalesce(u.is_in, false)) and (p.position_slot is not null or u.position_slot is null or not coalesce(u.is_in, false));
    delete from team_sheet_selections p using team_sheet_selections u
    where p.player_id = v_keep and u.user_id = coalesce(v_dup_user, v_keep_user) and u.player_id is null
      and p.team_sheet_id = u.team_sheet_id;
    update team_sheet_selections set user_id = coalesce(v_dup_user, v_keep_user), player_id = null
    where player_id = v_keep;
  end if;

  -- Account link and aliases move to the kept row, then the duplicate goes.
  update players set user_id = null where id = v_dup;
  update players k set
    user_id = coalesce(v_dup_user, v_keep_user),
    aliases = array(select distinct x from unnest(coalesce(k.aliases, '{}') || coalesce(d.aliases, '{}')) as x)
  from players d
  where k.id = v_keep and d.id = v_dup;
  delete from players where id = v_dup;
end $$;

commit;

-- Check: one Jack Kirchner, linked to his account, with his games.
select p.id, p.display_name, p.user_id is not null as linked_to_account,
       (select count(*) from fixture_appearances a where a.player_id = p.id) as games,
       (select coalesce(sum(goals), 0) from fixture_appearances a where a.player_id = p.id) as goals
from players p join teams t on t.id = p.team_id and t.name = 'GCOBAFC'
where p.display_name ilike '%kirchner%';
