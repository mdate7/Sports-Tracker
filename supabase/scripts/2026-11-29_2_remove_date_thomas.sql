-- Remove the players "Date" and "Thomas" (GCOBAFC).
-- Run in the Supabase Dashboard SQL Editor, after the Bullman merge.
--
-- Deliberately careful: it only deletes a player with NOTHING recorded
-- against them (no appearances, goals, assists, or account link). If either
-- has played games, it stops, changes nothing, and says what they have, so
-- you can decide whether they're really someone else to merge into.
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
      raise exception '"%" is linked to an app account, so they were NOT removed (nothing changed).', r.display_name;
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
