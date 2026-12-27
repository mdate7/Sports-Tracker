-- Goals to train for, and training plans.
--
-- training_goals   an event on a date, or a number to reach. (Monthly and
--                  yearly habits stay in activity_goals.)
-- training_plans   weeks of planned sessions, Monday to Sunday, usually for a
--                  goal. The app shows one at a time for now; nothing here
--                  stops several running together.
-- plan_sessions    one planned session in one week. The same session in every
--                  week shares a `series`, so "this and later weeks" can find
--                  them. It's done when an activity is linked (match_id) or it
--                  was ticked by hand (done_manual). Deleting the activity
--                  unticks it. An activity someone has unlinked goes in
--                  unlinked, so the app doesn't tick the session with it again.
--
-- Private to their owner, followers included. The (id, user_id) keys mean a
-- plan or session can only ever hang off something of your own.
--
-- Safe to run before or after the app update; without it the Goals tab works
-- as it does today. Idempotent.

begin;

create table if not exists public.training_goals (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind          text not null,
  name          text not null,
  event_date    date,
  target        text,
  unit          text,
  start_value   numeric,
  current_value numeric,
  target_value  numeric,
  finished_at   timestamptz,
  created_at    timestamptz not null default now(),
  unique (id, user_id),
  constraint training_goals_kind_check check (kind in ('event', 'number')),
  constraint training_goals_text_check check (
    char_length(name) between 1 and 60 and char_length(target) <= 60 and char_length(unit) <= 20),
  constraint training_goals_event_check check (kind <> 'event' or event_date is not null),
  constraint training_goals_number_check check (
    kind <> 'number' or (start_value is not null and current_value is not null and target_value is not null))
);

create table if not exists public.training_plans (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  goal_id    uuid,
  name       text not null,
  template   text,
  start_date date not null,
  weeks      integer not null,
  phases     jsonb not null default '[]'::jsonb,
  ended_at   timestamptz,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (goal_id, user_id) references public.training_goals (id, user_id) on delete cascade,
  constraint training_plans_name_check check (char_length(name) between 1 and 60),
  constraint training_plans_monday_check check (extract(isodow from start_date) = 1),
  constraint training_plans_weeks_check check (weeks between 1 and 52),
  constraint training_plans_phases_check check (jsonb_typeof(phases) = 'array')
);

create table if not exists public.plan_sessions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  plan_id      uuid not null,
  series       uuid not null,
  week         integer not null,
  position     integer not null default 0,
  type         text not null,
  name         text not null,
  detail       text,
  optional     boolean not null default false,
  workout      jsonb,
  match_id     uuid references public.matches(id) on delete set null,
  done_manual  boolean not null default false,
  skipped      boolean not null default false,
  carried_from integer,
  unlinked     uuid[] not null default '{}',
  foreign key (plan_id, user_id) references public.training_plans (id, user_id) on delete cascade,
  constraint plan_sessions_week_check check (week between 1 and 52),
  constraint plan_sessions_text_check check (
    char_length(type) between 1 and 30 and char_length(name) between 1 and 60 and char_length(detail) <= 500)
);

create index if not exists training_goals_user_idx on public.training_goals (user_id);
create index if not exists training_plans_user_idx on public.training_plans (user_id);
create index if not exists training_plans_goal_idx on public.training_plans (goal_id);
create index if not exists plan_sessions_plan_idx on public.plan_sessions (plan_id, week);
create index if not exists plan_sessions_match_idx on public.plan_sessions (match_id);

do $$
declare t text;
begin
  foreach t in array array['training_goals', 'training_plans', 'plan_sessions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_all', t);
    execute format('create policy %I on public.%I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t || '_owner_all', t);
  end loop;
end $$;

commit;
