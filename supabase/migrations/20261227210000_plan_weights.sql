-- Weights that build up over a training plan: one entry per exercise, saying
-- where it starts, how much it goes up by and how often, and what to stop at.
-- The weight for a given week isn't stored. The app works it out from these
-- and from what was actually logged (plan-weights.js).
--
-- Run after 20261227200000_training_plans.sql. Safe before or after the app
-- update: without it, plans work as before with no weights. Changes no
-- existing data. Idempotent.

alter table public.training_plans add column if not exists weights jsonb not null default '[]'::jsonb;

alter table public.training_plans drop constraint if exists training_plans_weights_check;
alter table public.training_plans add constraint training_plans_weights_check check (jsonb_typeof(weights) = 'array');
