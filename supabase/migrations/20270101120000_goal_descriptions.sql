-- How each goal was scored, in someone's own words. Optional. The app turns it
-- into a short replay on the match report; only the words are stored.
--
-- Safe before or after the app update: the box stays hidden until this is run.
-- Changes no existing data. Idempotent. Team members can already read and
-- write fixture_goals, and its changes are already logged, so nothing else is
-- needed.

alter table public.fixture_goals add column if not exists description text;

alter table public.fixture_goals drop constraint if exists fixture_goals_description_check;
alter table public.fixture_goals add constraint fixture_goals_description_check
  check (description is null or char_length(description) <= 1000);
