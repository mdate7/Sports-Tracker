-- Check-ins on a training plan: something you repeat every few weeks, such as
-- a 1 km run, to see whether you're getting better.
--
-- training_plans.checkins   what they are and which weeks they're due
-- checkin_results           one row per result. A row each rather than in the
--                           plan, so two phones can't overwrite each other's.
--                           value is seconds, reps, kg or metres, depending on
--                           the check-in. match_id is set when it came from a
--                           logged run; deleting the run keeps the result.
--
-- Private to their owner, followers included, like the plan itself. Deleting
-- the plan deletes its results.
--
-- Run after 20261227200000_training_plans.sql. Safe before or after the app
-- update: check-ins stay hidden until it's run. Changes no existing data.
-- Idempotent.

begin;

alter table public.training_plans add column if not exists checkins jsonb not null default '[]'::jsonb;
alter table public.training_plans drop constraint if exists training_plans_checkins_check;
alter table public.training_plans add constraint training_plans_checkins_check check (jsonb_typeof(checkins) = 'array');

create table if not exists public.checkin_results (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  plan_id     uuid not null,
  checkin     uuid not null,
  date        date not null,
  value       numeric not null,
  match_id    uuid references public.matches(id) on delete set null,
  created_at  timestamptz not null default now(),
  foreign key (plan_id, user_id) references public.training_plans (id, user_id) on delete cascade,
  constraint checkin_results_value_check check (value > 0 and value <= 1000000)
);

create index if not exists checkin_results_plan_idx on public.checkin_results (plan_id);
create index if not exists checkin_results_match_idx on public.checkin_results (match_id);

alter table public.checkin_results enable row level security;
grant select, insert, update, delete on public.checkin_results to authenticated;

drop policy if exists checkin_results_owner_all on public.checkin_results;
create policy checkin_results_owner_all on public.checkin_results
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

commit;
