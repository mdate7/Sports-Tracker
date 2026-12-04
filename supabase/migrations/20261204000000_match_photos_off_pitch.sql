-- Two optional extras for a played game, added from its match report:
--
-- 1. Off the pitch: the social result against the same opposition (won,
--    drawn or lost, an optional score) and who from our side was there.
-- 2. Photos and videos, in the public Storage bucket "match-media" at
--    <team_id>/<fixture_id>/<file>, listed in fixture_media.
--
-- Media is visible to anyone using the app (Mihir's choice): the bucket is
-- public, so a file's link works anywhere, and any signed-in user can read
-- the list. Only members of the team can add or remove a game's media.
--
-- Free plan: Supabase caps each file at 50 MB, so the bucket does too. The
-- app shrinks photos itself (and makes a small thumbnail of each), so
-- photos stay well under that and video is what uses the space.
--
-- Idempotent. If the storage policies fail with "must be owner of table
-- objects", create them in Dashboard → Storage → Policies (same rules).

-- 1. Off the pitch ---------------------------------------------------------------
alter table fixtures add column if not exists social_result text;
alter table fixtures add column if not exists social_for integer;
alter table fixtures add column if not exists social_against integer;
alter table fixtures drop constraint if exists fixtures_social_result_check;
alter table fixtures add constraint fixtures_social_result_check
  check (social_result is null or social_result in ('won', 'drawn', 'lost'));
alter table fixtures drop constraint if exists fixtures_social_score_check;
alter table fixtures add constraint fixtures_social_score_check
  check ((social_for is null or social_for >= 0) and (social_against is null or social_against >= 0));

create table if not exists fixture_social_players (
  fixture_id uuid not null references fixtures(id) on delete cascade,
  player_id  uuid not null references players(id) on delete cascade,
  primary key (fixture_id, player_id)
);
alter table fixture_social_players enable row level security;
grant select, insert, delete on fixture_social_players to authenticated;

drop policy if exists fixture_social_players_select_team_members on fixture_social_players;
create policy fixture_social_players_select_team_members on fixture_social_players
  for select to authenticated
  using (exists (select 1 from fixtures f join team_members tm on tm.team_id = f.team_id
                 where f.id = fixture_social_players.fixture_id and tm.user_id = auth.uid()));
drop policy if exists fixture_social_players_insert_team_members on fixture_social_players;
create policy fixture_social_players_insert_team_members on fixture_social_players
  for insert to authenticated
  with check (exists (select 1 from fixtures f join team_members tm on tm.team_id = f.team_id
                      where f.id = fixture_social_players.fixture_id and tm.user_id = auth.uid()));
drop policy if exists fixture_social_players_delete_team_members on fixture_social_players;
create policy fixture_social_players_delete_team_members on fixture_social_players
  for delete to authenticated
  using (exists (select 1 from fixtures f join team_members tm on tm.team_id = f.team_id
                 where f.id = fixture_social_players.fixture_id and tm.user_id = auth.uid()));

-- 2. Photos and videos -------------------------------------------------------------
create table if not exists fixture_media (
  id          uuid primary key default gen_random_uuid(),
  fixture_id  uuid not null references fixtures(id) on delete cascade,
  team_id     uuid not null references teams(id) on delete cascade,
  kind        text not null check (kind in ('photo', 'video')),
  path        text not null unique,
  thumb_path  text,
  width       integer,
  height      integer,
  size_bytes  bigint,
  uploaded_by uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists fixture_media_fixture_idx on fixture_media (fixture_id, created_at);
alter table fixture_media enable row level security;
grant select, insert, delete on fixture_media to authenticated;

drop policy if exists fixture_media_select_all on fixture_media;
create policy fixture_media_select_all on fixture_media
  for select to authenticated using (true);
drop policy if exists fixture_media_insert_team_members on fixture_media;
create policy fixture_media_insert_team_members on fixture_media
  for insert to authenticated
  with check (uploaded_by = auth.uid() and exists (
    select 1 from fixtures f join team_members tm on tm.team_id = f.team_id
    where f.id = fixture_media.fixture_id and f.team_id = fixture_media.team_id and tm.user_id = auth.uid()));
drop policy if exists fixture_media_delete_team_members on fixture_media;
create policy fixture_media_delete_team_members on fixture_media
  for delete to authenticated
  using (exists (select 1 from team_members tm
                 where tm.team_id = fixture_media.team_id and tm.user_id = auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('match-media', 'match-media', true, 52428800,
        array['image/jpeg', 'video/mp4', 'video/quicktime', 'video/webm'])
on conflict (id) do update
  set public = true, file_size_limit = 52428800,
      allowed_mime_types = array['image/jpeg', 'video/mp4', 'video/quicktime', 'video/webm'];

-- Public bucket, so files open by link without a policy. Storage still
-- needs a select policy to remove a file, and anyone can see these anyway.
-- Adding and removing is for the team's members, by the first folder.
drop policy if exists match_media_select_all on storage.objects;
create policy match_media_select_all on storage.objects
  for select to authenticated using (bucket_id = 'match-media');
drop policy if exists match_media_insert_team_members on storage.objects;
create policy match_media_insert_team_members on storage.objects
  for insert to authenticated
  with check (bucket_id = 'match-media' and exists (
    select 1 from public.team_members tm
    where tm.team_id::text = (storage.foldername(name))[1] and tm.user_id = auth.uid()));
drop policy if exists match_media_delete_team_members on storage.objects;
create policy match_media_delete_team_members on storage.objects
  for delete to authenticated
  using (bucket_id = 'match-media' and exists (
    select 1 from public.team_members tm
    where tm.team_id::text = (storage.foldername(name))[1] and tm.user_id = auth.uid()));
