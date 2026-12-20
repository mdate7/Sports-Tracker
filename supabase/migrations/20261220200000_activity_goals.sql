-- Goals: how many activities someone wants to do each month and each year,
-- overall ("all") and by type (a sport, or "core" for core and stretch).
--
-- One row per person, period and type. The number applies to every month or
-- year until it's changed; 0 means no goal. Progress isn't stored: the app
-- counts it from matches.
--
-- `type` isn't limited to a fixed list, so adding a sport to the app doesn't
-- need a change here.
--
-- Private to its owner, followers included.
--
-- Safe to run before or after the app update; without it the Goals card just
-- doesn't appear. Idempotent.

begin;

create table if not exists public.activity_goals (
  user_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  period   text not null,
  type     text not null,
  target   integer not null,
  primary key (user_id, period, type),
  constraint activity_goals_period_check check (period in ('month', 'year')),
  constraint activity_goals_type_check check (char_length(type) between 1 and 30),
  constraint activity_goals_target_check check (target between 0 and 2000)
);

alter table public.activity_goals enable row level security;
grant select, insert, update, delete on public.activity_goals to authenticated;

drop policy if exists activity_goals_owner_all on public.activity_goals;
create policy activity_goals_owner_all on public.activity_goals
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

commit;
