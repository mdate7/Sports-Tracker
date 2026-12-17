-- Run, Ride and Swim: three new sports that share one detail table.
--
-- cardio_details: one row per activity (a `matches` row with sport = 'run',
-- 'ride' or 'swim'), like the other *_details tables. Distance is stored in
-- metres and time in seconds whatever the sport; the app turns them into km,
-- min/km, km/h or /100m. At least one of the two is needed.
--
-- RLS is the same pair every per-activity table has: the owner can do
-- everything, followers can read.
--
-- Run BEFORE merging the PR: the feed query asks for cardio_details, and the
-- whole feed fails to load if it doesn't exist. Idempotent.

begin;

create table if not exists public.cardio_details (
  match_id          uuid primary key references public.matches(id) on delete cascade,
  name              text,
  kind              text,       -- road, trail, treadmill, pool, ...
  distance_m        integer,
  duration_seconds  integer,
  elevation_m       integer,
  avg_heart_rate    smallint,
  created_at        timestamptz not null default now(),
  constraint cardio_details_something_check check (distance_m is not null or duration_seconds is not null),
  constraint cardio_details_distance_check check (distance_m between 1 and 1000000),
  constraint cardio_details_duration_check check (duration_seconds between 1 and 360000),
  constraint cardio_details_elevation_check check (elevation_m between 0 and 20000),
  constraint cardio_details_heart_rate_check check (avg_heart_rate between 30 and 250),
  constraint cardio_details_name_check check (char_length(name) <= 60),
  constraint cardio_details_kind_check check (kind in
    ('road', 'trail', 'track', 'treadmill', 'gravel', 'mountain', 'indoor', 'pool', 'open_water'))
);

alter table public.cardio_details enable row level security;
grant select, insert, update, delete on public.cardio_details to authenticated;

drop policy if exists cardio_details_owner_all on public.cardio_details;
create policy cardio_details_owner_all on public.cardio_details
  for all to authenticated
  using (exists (select 1 from public.matches m where m.id = cardio_details.match_id and m.user_id = auth.uid()))
  with check (exists (select 1 from public.matches m where m.id = cardio_details.match_id and m.user_id = auth.uid()));

drop policy if exists cardio_details_select_followers on public.cardio_details;
create policy cardio_details_select_followers on public.cardio_details
  for select to authenticated
  using (exists (
    select 1 from public.matches m
    join public.follows f on f.followee_id = m.user_id
    where m.id = cardio_details.match_id and f.follower_id = auth.uid()
  ));

commit;
