-- What an event goal is, so the app can show what it involves: a Hyrox (which
-- division, and your own estimates for the running and each station) or a run
-- (distance and target time). Null means it hasn't been said, and the app
-- guesses from the goal's name.
--
-- Run after 20261227200000_training_plans.sql. Safe before or after the app
-- update: the new screens stay hidden until it's run. Changes no existing
-- data. Idempotent.

alter table public.training_goals add column if not exists event jsonb;

alter table public.training_goals drop constraint if exists training_goals_event_kind_check;
alter table public.training_goals add constraint training_goals_event_kind_check
  check (event is null or (jsonb_typeof(event) = 'object' and coalesce(event->>'kind' in ('hyrox', 'run', 'other'), false)));
