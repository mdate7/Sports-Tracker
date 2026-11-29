-- Merge the player "Bullman" into "Andrew Bullman" (GCOBAFC).
-- Run in the Supabase Dashboard SQL Editor. All or nothing: if any check
-- fails, it stops with a message and changes nothing.
--
-- Everything recorded against "Bullman" moves to "Andrew Bullman":
--   appearances (if both somehow played the same game, the numbers are added
--   together), goal-by-goal scorers and assisters, and team sheet picks.
--   If "Bullman" is linked to an app account and Andrew isn't, the link moves.
-- "Bullman" is then added to Andrew's aliases (if that column exists), so
-- future chat imports recognise it, and the duplicate record is deleted.

begin;

do $$
declare
  v_team uuid;
  v_keep uuid;
  v_dup uuid;
  v_dup_user uuid;
  v_keep_user uuid;
  n int;
begin
  select id into v_team from teams where name = 'GCOBAFC';
  if v_team is null then raise exception 'No team called GCOBAFC.'; end if;

  select count(*) into n from players where team_id = v_team and lower(trim(display_name)) = 'andrew bullman';
  if n <> 1 then raise exception 'Expected one player called "Andrew Bullman", found %. Nothing changed.', n; end if;
  select count(*) into n from players where team_id = v_team and lower(trim(display_name)) = 'bullman';
  if n <> 1 then raise exception 'Expected one player called "Bullman", found %. Nothing changed.', n; end if;

  select id, user_id into v_keep, v_keep_user from players where team_id = v_team and lower(trim(display_name)) = 'andrew bullman';
  select id, user_id into v_dup, v_dup_user from players where team_id = v_team and lower(trim(display_name)) = 'bullman';

  -- Same game under both names: add the duplicate's numbers onto the kept row.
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

  delete from team_sheet_selections d using team_sheet_selections k
  where d.player_id = v_dup and k.player_id = v_keep and k.team_sheet_id = d.team_sheet_id;
  update team_sheet_selections set player_id = v_keep where player_id = v_dup;

  if v_dup_user is not null then
    if v_keep_user is not null and v_keep_user <> v_dup_user then
      raise exception 'Both Bullman records are linked to different app accounts. Nothing changed.';
    end if;
    update players set user_id = null where id = v_dup;
    update players set user_id = v_dup_user where id = v_keep;
  end if;

  if exists (select 1 from information_schema.columns where table_name = 'players' and column_name = 'aliases') then
    execute 'update players set aliases = array(select distinct x from unnest(coalesce(aliases, ''{}''::text[]) || array[''Bullman'']) as x) where id = $1'
      using v_keep;
  end if;

  delete from players where id = v_dup;
  raise notice 'Merged Bullman into Andrew Bullman.';
end $$;

commit;

-- Check: one row, with the combined totals.
select p.display_name,
       count(a.*) as apps,
       coalesce(sum(a.goals), 0) as goals,
       coalesce(sum(a.assists), 0) as assists
from players p
join teams t on t.id = p.team_id and t.name = 'GCOBAFC'
left join fixture_appearances a on a.player_id = p.id
where lower(p.display_name) like '%bullman%'
group by p.display_name;
