-- My exercises: the list you choose from when logging a gym session.
--
-- The list itself is worked out in the app from what you've logged, so
-- nothing needs copying in here. A row only records what can't be worked out:
-- an exercise added before it's ever been logged, one taken off the list
-- (hidden), and how much the weight or time buttons move for it (step: kg
-- for exercises measured in reps, seconds for timed ones).
--
-- Private to its owner. Followers don't need it: their cards are drawn from
-- gym_sets.
--
-- Safe to run before or after the app update; without it the list still
-- works, but changes to it can't be saved. Idempotent.

begin;

create table if not exists public.gym_exercises (
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key           text not null,       -- the name in lower case, so "bench press" and "Bench press" are one
  name          text not null,
  muscle_group  text,
  measure       text not null default 'reps',
  step          numeric,
  hidden        boolean not null default false,
  created_at    timestamptz not null default now(),
  primary key (user_id, key),
  constraint gym_exercises_name_check check (char_length(name) between 1 and 60 and char_length(key) between 1 and 60),
  constraint gym_exercises_muscle_group_check check (char_length(muscle_group) <= 40),
  constraint gym_exercises_measure_check check (measure in ('reps', 'time')),
  constraint gym_exercises_step_check check (step > 0 and step <= 3600)
);

alter table public.gym_exercises enable row level security;
grant select, insert, update, delete on public.gym_exercises to authenticated;

drop policy if exists gym_exercises_owner_all on public.gym_exercises;
create policy gym_exercises_owner_all on public.gym_exercises
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

commit;
