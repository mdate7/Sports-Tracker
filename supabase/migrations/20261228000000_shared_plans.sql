-- Sharing a training plan by link. A row holds a copy of the plan as it was
-- when it was shared: weeks, sessions, how weights build up and check-ins, but
-- no results, dates or ticks (the app leaves them out, see plan-share.js).
--
-- The id is the secret in the link. Nobody but the owner can read the table,
-- so links can't be listed or guessed at; anyone who has one, signed in or
-- not, reads that one plan through shared_plan(id). This is the only thing in
-- the app that can be read without signing in.
--
-- Deleting the row (Stop sharing) or the plan ends the link. Copies people
-- have already made are theirs and stay.
--
-- Run after 20261227200000_training_plans.sql. Safe before or after the app
-- update: sharing stays hidden until it's run. Changes no existing data.
-- Idempotent.

begin;

create table if not exists public.shared_plans (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  plan_id     uuid not null unique,
  name        text not null,
  shared_by   text not null,
  plan        jsonb not null,
  created_at  timestamptz not null default now(),
  foreign key (plan_id, user_id) references public.training_plans (id, user_id) on delete cascade,
  constraint shared_plans_text_check check (char_length(name) between 1 and 60 and char_length(shared_by) between 1 and 40),
  constraint shared_plans_plan_check check (jsonb_typeof(plan) = 'object' and octet_length(plan::text) <= 400000)
);

alter table public.shared_plans enable row level security;
revoke all on public.shared_plans from anon;
grant select, insert, update, delete on public.shared_plans to authenticated;

drop policy if exists shared_plans_owner_all on public.shared_plans;
create policy shared_plans_owner_all on public.shared_plans
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- One shared plan, by its id; null if there isn't one. Security definer, as
-- whoever has the link can't read the table. Returns nothing that says whose
-- account it is beyond the name they chose to show.
create or replace function public.shared_plan(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', s.name,
    'by', s.shared_by,
    'plan', s.plan,
    'mine', coalesce(s.user_id = auth.uid(), false))
  from public.shared_plans s
  where s.id = p_id
$$;

revoke all on function public.shared_plan(uuid) from public;
grant execute on function public.shared_plan(uuid) to anon, authenticated;

commit;
