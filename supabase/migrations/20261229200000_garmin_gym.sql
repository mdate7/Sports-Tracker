-- Garmin import: gym sessions (strength, HIIT, Pilates, cardio) for people who
-- want them. Off unless garmin_links.include_gym is on, because anyone who
-- logs their sets in the app would get each session twice.
--
-- A watch knows how long a session was and the heart rate, not the exercises,
-- so gym_details gets both and there are no gym_sets.
--
-- Order: this, deploy garmin-sync, merge, then turn it on for someone with
-- supabase/scripts/garmin_include_gym.sql. Changes no existing data. Idempotent.

begin;

alter table public.garmin_links add column if not exists include_gym boolean not null default false;

alter table public.gym_details add column if not exists duration_seconds integer;
alter table public.gym_details add column if not exists avg_heart_rate smallint;
alter table public.gym_details drop constraint if exists gym_details_garmin_values_check;
alter table public.gym_details add constraint gym_details_garmin_values_check check (
  (duration_seconds is null or duration_seconds between 1 and 360000)
  and (avg_heart_rate is null or avg_heart_rate between 30 and 250)
);

-- As in 20261218000000_garmin_import.sql, plus gym. Each item: { id, sport,
-- name, kind, date, distance_m, duration_seconds, elevation_m, avg_heart_rate }.
-- For gym, kind is the session type (strength, hiit, class, cardio).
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
      if i ->> 'sport' = 'gym' then
        -- Logged by hand already? Same day and type: a hand-logged session
        -- has no overall time to compare.
        select m.id into found_match
        from matches m join gym_details d on d.match_id = m.id
        where m.user_id = person and m.source is null
          and m.sport = 'gym' and m.date = (i ->> 'date')::date and d.type = i ->> 'kind'
          and not exists (select 1 from garmin_activities g where g.match_id = m.id)
        limit 1;
      else
        -- Same sport and day, and within 10% on distance (or on time, if
        -- either has no distance).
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
      end if;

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
        if i ->> 'sport' = 'gym' then
          insert into gym_details (match_id, name, type, duration_seconds, avg_heart_rate)
          values (found_match, i ->> 'name', i ->> 'kind', (i ->> 'duration_seconds')::int, (i ->> 'avg_heart_rate')::smallint);
        else
          insert into cardio_details (match_id, name, kind, distance_m, duration_seconds, elevation_m, avg_heart_rate)
          values (found_match, i ->> 'name', i ->> 'kind', (i ->> 'distance_m')::int, (i ->> 'duration_seconds')::int,
                  (i ->> 'elevation_m')::int, (i ->> 'avg_heart_rate')::smallint);
        end if;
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
