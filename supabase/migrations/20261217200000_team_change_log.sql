-- Change history for teams: who changed what, and when.
--
-- Any member can edit a team's results, squads and votes (Mihir's choice, Dec
-- 2026: trust people, but be able to see what happened). Triggers write the
-- log, not the app, so nothing can change these tables without a row here,
-- including a change made outside the app.
--
-- * One row per changed row, with the values before and after.
-- * The app re-saves whole squads and team sheets each time, so a save that
--   leaves a row as it was isn't logged.
-- * Changes made in the SQL Editor have no signed-in user: user_id is null.
-- * Members can read their team's log. Nobody can write, edit or delete it
--   through the app: there are no policies or grants for that.
-- * If logging ever fails, the save still goes through (with a warning in the
--   database logs). Losing a log line beats losing someone's result.
--
-- Run BEFORE merging the PR (the History screen reads this table).
-- Changes no existing data. Idempotent.

begin;

-- No foreign keys on purpose: the log has to outlive what it describes.
create table if not exists public.team_change_log (
  id          bigint generated always as identity primary key,
  changed_at  timestamptz not null default now(),
  team_id     uuid,
  fixture_id  uuid,
  user_id     uuid,
  actor_name  text,       -- their name at the time
  table_name  text not null,
  action      text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_row     jsonb,
  new_row     jsonb
);
create index if not exists team_change_log_team_idx on public.team_change_log (team_id, id desc);
create index if not exists team_change_log_fixture_idx on public.team_change_log (fixture_id, id desc);

alter table public.team_change_log enable row level security;
revoke all on public.team_change_log from anon, authenticated;
grant select on public.team_change_log to authenticated;

drop policy if exists team_change_log_select_team_members on public.team_change_log;
create policy team_change_log_select_team_members on public.team_change_log
  for select to authenticated
  using (exists (
    select 1 from public.team_members tm
    where tm.team_id = team_change_log.team_id and tm.user_id = auth.uid()
  ));

-- Runs as its owner so it can write the log, which the person can't.
create or replace function public.log_team_change()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  -- Never worth logging: bookkeeping, and the invite code.
  skip constant text[] := array['created_at', 'updated_at', 'joined_at', 'invite_code'];
  o jsonb; n jsonb; r jsonb;
  v_fixture uuid; v_team uuid;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old) - skip; end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new) - skip; end if;
  if tg_op = 'UPDATE' and o = n then return null; end if;
  r := coalesce(n, o);

  -- A new team sheet saves a row for everyone who ISN'T picked too.
  if tg_table_name = 'team_sheet_selections' and tg_op = 'INSERT' and not (n ->> 'is_in')::boolean then
    return null;
  end if;

  v_fixture := case tg_table_name
    when 'fixtures' then (r ->> 'id')::uuid
    when 'team_sheet_selections' then (select s.fixture_id from team_sheets s where s.id = (r ->> 'team_sheet_id')::uuid)
    else (r ->> 'fixture_id')::uuid
  end;
  v_team := case
    when tg_table_name = 'teams' then (r ->> 'id')::uuid
    when r ? 'team_id' then (r ->> 'team_id')::uuid
    else (select f.team_id from fixtures f where f.id = v_fixture)
  end;

  insert into team_change_log (team_id, fixture_id, user_id, actor_name, table_name, action, old_row, new_row)
  values (v_team, v_fixture, auth.uid(), person_display_name(auth.uid()), tg_table_name, tg_op, o, n);
  return null;
exception when others then
  raise warning 'team_change_log: % on % not logged: %', tg_op, tg_table_name, sqlerrm;
  return null;
end
$function$;
revoke execute on function public.log_team_change() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'teams', 'team_members', 'players', 'fixtures',
    'fixture_appearances', 'fixture_goals', 'fixture_social_players', 'fixture_media',
    'team_sheets', 'team_sheet_selections',
    'player_season_votes', 'player_season_totals', 'team_season_records'
  ] loop
    execute format('drop trigger if exists log_team_change on public.%I', t);
    execute format('create trigger log_team_change after insert or update or delete on public.%I for each row execute function public.log_team_change()', t);
  end loop;
end $$;

commit;
