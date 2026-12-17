-- Garmin import: runs, rides and swims from Garmin Connect into the feed.
--
-- garmin_links       who is linked (one person: Garmin's personal key only
--                    covers its owner's data), since when to import, and how
--                    the last sync went. Added by hand in the SQL Editor.
-- garmin_activities  every Garmin activity already dealt with, so nothing
--                    comes in twice, and one you delete here stays deleted.
-- matches.source     'garmin' for imported activities, null for logged ones.
-- matches.only_me    hides an activity from followers. Imports start hidden:
--                    Garmin's terms are for personal use and don't clearly
--                    cover showing the data to other people.
--
-- The garmin-sync Edge Function does the importing (service role). The app
-- can only read its own garmin_links row.
--
-- Run AFTER 20261217210000_cardio.sql and BEFORE merging the PR. Changes no
-- existing data. Idempotent.

begin;

alter table public.matches add column if not exists source text;
alter table public.matches add column if not exists only_me boolean not null default false;
alter table public.matches drop constraint if exists matches_source_check;
alter table public.matches add constraint matches_source_check check (source in ('garmin'));

-- The *_details follower policies look the activity up in matches as the
-- follower, so hiding it here hides its details and beers too.
drop policy if exists matches_select_followers on public.matches;
create policy matches_select_followers on public.matches
  for select to authenticated
  using (not only_me and exists (
    select 1 from public.follows f
    where f.follower_id = auth.uid() and f.followee_id = matches.user_id
  ));

create table if not exists public.garmin_links (
  user_id         uuid primary key references public.profiles(id) on delete cascade,
  import_from     date,          -- null until they've picked where to start
  last_synced_at  timestamptz,
  last_error      text           -- 'key' | 'limit' | 'garmin', null when fine
);
-- One key, one person. A second row would give someone else his activities.
create unique index if not exists garmin_links_only_one on public.garmin_links ((true));

create table if not exists public.garmin_activities (
  activity_id  bigint primary key,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  match_id     uuid references public.matches(id) on delete set null,
  imported_at  timestamptz not null default now()
);

alter table public.garmin_links enable row level security;
alter table public.garmin_activities enable row level security;
revoke all on public.garmin_links, public.garmin_activities from anon, authenticated;
grant select on public.garmin_links to authenticated;
grant all on public.garmin_links, public.garmin_activities to service_role;

drop policy if exists garmin_links_select_own on public.garmin_links;
create policy garmin_links_select_own on public.garmin_links
  for select to authenticated using (user_id = auth.uid());

-- Saves a batch in one go. Each item: { id, sport, name, kind, date,
-- distance_m, duration_seconds, elevation_m, avg_heart_rate }.
-- dry_run counts without saving anything.
create or replace function public.import_garmin_activities(person uuid, items jsonb, dry_run boolean)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  i jsonb;
  found_match uuid;
  added jsonb := '{}';
  linked int := 0; already int := 0; failed int := 0;
begin
  for i in select * from jsonb_array_elements(items) loop
    if exists (select 1 from garmin_activities g where g.activity_id = (i ->> 'id')::bigint) then
      already := already + 1;
      continue;
    end if;
    begin
      -- Logged by hand already? Same sport and day, and within 10% on
      -- distance (or on time, if either has no distance).
      select m.id into found_match
      from matches m join cardio_details c on c.match_id = m.id
      where m.user_id = person and m.source is null
        and m.sport = i ->> 'sport' and m.date = (i ->> 'date')::date
        and not exists (select 1 from garmin_activities g where g.match_id = m.id)
        and case
          when c.distance_m is not null and i ->> 'distance_m' is not null
            then abs(c.distance_m - (i ->> 'distance_m')::numeric) <= 0.1 * (i ->> 'distance_m')::numeric
          else abs(c.duration_seconds - (i ->> 'duration_seconds')::numeric) <= 0.1 * (i ->> 'duration_seconds')::numeric
        end
      limit 1;

      if found_match is not null then
        if not dry_run then
          insert into garmin_activities (activity_id, user_id, match_id) values ((i ->> 'id')::bigint, person, found_match);
        end if;
        linked := linked + 1;
        continue;
      end if;

      if not dry_run then
        insert into matches (user_id, sport, date, source, only_me)
        values (person, i ->> 'sport', (i ->> 'date')::date, 'garmin', true)
        returning id into found_match;
        insert into cardio_details (match_id, name, kind, distance_m, duration_seconds, elevation_m, avg_heart_rate)
        values (found_match, i ->> 'name', i ->> 'kind', (i ->> 'distance_m')::int, (i ->> 'duration_seconds')::int,
                (i ->> 'elevation_m')::int, (i ->> 'avg_heart_rate')::smallint);
        -- If another sync got here first this fails, and the two rows above
        -- are undone with it.
        insert into garmin_activities (activity_id, user_id, match_id) values ((i ->> 'id')::bigint, person, found_match);
      end if;
      added := jsonb_set(added, array[i ->> 'sport'], to_jsonb(coalesce((added ->> (i ->> 'sport'))::int, 0) + 1));
    exception when others then
      -- One odd activity mustn't stop the rest.
      raise warning 'garmin activity % not imported: %', i ->> 'id', sqlerrm;
      failed := failed + 1;
    end;
  end loop;
  return jsonb_build_object('added', added, 'linked', linked, 'already', already, 'failed', failed);
end
$function$;
revoke execute on function public.import_garmin_activities(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.import_garmin_activities(uuid, jsonb, boolean) to service_role;

commit;
