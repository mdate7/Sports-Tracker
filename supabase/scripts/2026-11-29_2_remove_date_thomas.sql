-- Remove the players "Date" and "Thomas" (GCOBAFC).
-- Run in the Supabase Dashboard SQL Editor, after the Bullman merge.
--
-- Deliberately careful: it only deletes a player with NOTHING recorded
-- against them (no appearances, goals or assists). If either has played
-- games, it stops, changes nothing, and says what they have.
--
-- "Thomas" is linked to an old test account of Mihir's. A player linked to
-- an account is recreated whenever the team sheet loads (every team member
-- gets one), so for him the account is also taken out of the team's members.
-- The account itself is left alone (delete it in Authentication → Users if
-- wanted). It refuses to remove the team's owner.
-- Unused team sheet picks for them are removed with them.

begin;

do $$
declare
  v_team uuid;
  r record;
  v_apps int;
  v_goal_rows int;
  found_names text[] := '{}';
begin
  select id into v_team from teams where name = 'GCOBAFC';
  if v_team is null then raise exception 'No team called GCOBAFC.'; end if;

  for r in
    select id, display_name, user_id from players
    where team_id = v_team and lower(trim(display_name)) in ('date', 'thomas')
  loop
    select count(*) into v_apps from fixture_appearances where player_id = r.id;
    select count(*) into v_goal_rows from fixture_goals where scorer_player_id = r.id or assist_player_id = r.id;
    if v_apps > 0 or v_goal_rows > 0 then
      raise exception '"%" has % appearance(s) and % goal/assist record(s), so they were NOT removed (nothing changed). Check who they are before deleting.', r.display_name, v_apps, v_goal_rows;
    end if;
    if r.user_id is not null then
      if exists (select 1 from team_members where team_id = v_team and user_id = r.user_id and role = 'owner') then
        raise exception '"%" is the team owner''s account, so they were NOT removed (nothing changed).', r.display_name;
      end if;
      -- Members are picked by user_id on team sheets, not player_id.
      delete from team_sheet_selections
      where user_id = r.user_id
        and team_sheet_id in (select ts.id from team_sheets ts join fixtures f on f.id = ts.fixture_id where f.team_id = v_team);
      delete from team_members where team_id = v_team and user_id = r.user_id;
    end if;
    delete from team_sheet_selections where player_id = r.id;
    delete from players where id = r.id;
    found_names := found_names || r.display_name;
  end loop;

  if cardinality(found_names) = 0 then
    raise exception 'No players called "Date" or "Thomas" found. Nothing changed.';
  end if;
  raise notice 'Removed: %', array_to_string(found_names, ', ');
end $$;

commit;

-- Check: should return no rows.
select p.display_name from players p
join teams t on t.id = p.team_id and t.name = 'GCOBAFC'
where lower(trim(p.display_name)) in ('date', 'thomas');
