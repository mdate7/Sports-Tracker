-- League table screenshots, shown beside the FA Full-Time link.
--
-- A private Storage bucket, "league-tables", with one image per team at
-- <team_id>/<upload time in ms>.jpg. The time in the file name is what the
-- app shows as "uploaded", so no table or column is needed. The app always
-- uploads a JPEG it has shrunk itself, hence the type and size limits.
--
-- Only members of the team can see, upload, replace or delete its
-- screenshot: the first folder in the path must be a team they're in.
--
-- If the policies fail with "must be owner of table objects", create the
-- bucket's policies in Dashboard → Storage → Policies instead (same rules).
--
-- Run this BEFORE merging: the Stats tab reads the bucket.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('league-tables', 'league-tables', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg'];

drop policy if exists league_tables_select_team_members on storage.objects;
create policy league_tables_select_team_members on storage.objects
  for select to authenticated
  using (bucket_id = 'league-tables' and exists (
    select 1 from public.team_members tm
    where tm.team_id::text = (storage.foldername(name))[1] and tm.user_id = auth.uid()));

drop policy if exists league_tables_insert_team_members on storage.objects;
create policy league_tables_insert_team_members on storage.objects
  for insert to authenticated
  with check (bucket_id = 'league-tables' and exists (
    select 1 from public.team_members tm
    where tm.team_id::text = (storage.foldername(name))[1] and tm.user_id = auth.uid()));

drop policy if exists league_tables_update_team_members on storage.objects;
create policy league_tables_update_team_members on storage.objects
  for update to authenticated
  using (bucket_id = 'league-tables' and exists (
    select 1 from public.team_members tm
    where tm.team_id::text = (storage.foldername(name))[1] and tm.user_id = auth.uid()))
  with check (bucket_id = 'league-tables' and exists (
    select 1 from public.team_members tm
    where tm.team_id::text = (storage.foldername(name))[1] and tm.user_id = auth.uid()));

drop policy if exists league_tables_delete_team_members on storage.objects;
create policy league_tables_delete_team_members on storage.objects
  for delete to authenticated
  using (bucket_id = 'league-tables' and exists (
    select 1 from public.team_members tm
    where tm.team_id::text = (storage.foldername(name))[1] and tm.user_id = auth.uid()));
