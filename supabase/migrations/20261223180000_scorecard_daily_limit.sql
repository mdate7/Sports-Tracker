-- A daily limit on scorecard photos, because each one costs money to read and
-- anyone can sign up.
--
--   scorecard_reads         one row per photo sent to be read
--   claim_scorecard_read()  takes one of today's, or says there are none left
--
-- Only the parse-scorecard function uses these (as the service role). The
-- limit itself is set there, so changing it needs no SQL.
--
-- Run this BEFORE deploying parse-scorecard: without it, no photo is read.

begin;

create table if not exists public.scorecard_reads (
  id       bigint generated always as identity primary key,
  user_id  uuid not null references auth.users(id) on delete cascade,
  read_at  timestamptz not null default now()
);
create index if not exists scorecard_reads_user_idx on public.scorecard_reads (user_id, read_at desc);

-- On, with no policies: nobody can see or clear their own count.
alter table public.scorecard_reads enable row level security;
revoke all on public.scorecard_reads from anon, authenticated;
grant all on public.scorecard_reads to service_role;

-- Returns the new row's id, or null when today's are used up. Days run
-- midnight to midnight in the UK.
create or replace function public.claim_scorecard_read(person uuid, daily_limit integer)
returns bigint
language plpgsql
set search_path to 'public'
as $function$
declare
  today timestamptz := date_trunc('day', now() at time zone 'Europe/London') at time zone 'Europe/London';
  new_id bigint;
begin
  -- One at a time per person, so several photos sent at once can't all be
  -- counted before any of them is saved.
  perform pg_advisory_xact_lock(hashtextextended('scorecard_reads:' || person, 0));
  if (select count(*) from scorecard_reads r where r.user_id = person and r.read_at >= today) >= daily_limit then
    return null;
  end if;
  insert into scorecard_reads (user_id) values (person) returning id into new_id;
  return new_id;
end
$function$;
revoke execute on function public.claim_scorecard_read(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_scorecard_read(uuid, integer) to service_role;

commit;
