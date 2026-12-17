-- Security check-up (Dec 2026), after auditing every policy and grant.
--
-- 1. Leaving a team: team_members had no DELETE policy, so "Leave team"
--    removed nothing and reported no error. You can now delete your own row.
-- 2. Joining a team: you could add yourself with any role. Now it's 'member',
--    or 'owner' only for a team you created. (Nothing reads the role for
--    permissions yet; this keeps it trustworthy for when something does.)
-- 3. Deleting players: the app never does it, but the policy let any member
--    do it, and a player's appearances, season totals and votes are deleted
--    with them. Removed. Merging duplicates in the SQL Editor still works
--    (it runs as postgres, which RLS doesn't apply to).
-- 4. Grants: signed-out visitors (anon) had every privilege on every table,
--    with RLS the only thing in the way. The app only reads data once you're
--    signed in, so anon now gets nothing. Signed-in users lose TRUNCATE,
--    which RLS doesn't cover, plus REFERENCES and TRIGGER, which the app
--    never needs. Tables only Edge Functions write lose client writes.
--
-- Changes no data. Safe to run before or after the PR is merged. Idempotent.

begin;

drop policy if exists team_members_delete_self on public.team_members;
create policy team_members_delete_self on public.team_members
  for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "Users join teams as themselves" on public.team_members;
create policy "Users join teams as themselves" on public.team_members
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and (
      role = 'member'
      or (role = 'owner' and exists (
        select 1 from public.teams t
        where t.id = team_members.team_id and t.created_by = auth.uid()
      ))
    )
  );

drop policy if exists players_delete_team_members on public.players;

revoke all on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
revoke all on public.golf_api_cache from authenticated;
revoke insert, update, delete on public.league_tables from authenticated;

-- The same for tables made from now on. New migrations should still grant
-- what they need to authenticated, as they already do.
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke truncate, references, trigger on tables from authenticated;

revoke execute on function public.auth_user_team_ids() from public, anon;
grant execute on function public.auth_user_team_ids() to authenticated;

commit;
