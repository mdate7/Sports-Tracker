-- Changing a training plan's start date.
--
-- Run after the other training plan SQL (it needs their columns, and stops
-- with a message if they aren't there). Safe to run twice.
--
-- Moving a plan changes the plan and most of its sessions together. Done from
-- the phone that would be three separate saves, and losing signal between them
-- would leave every session in the wrong week. In here it's all or nothing.
-- It runs as the person calling it, so the tables' own row security decides
-- what they can touch: only their own plans.

begin;

do $$
begin
  if (select count(*) from information_schema.columns
      where table_schema = 'public' and table_name = 'training_plans' and column_name in ('start_date', 'weights', 'checkins')) < 3 then
    raise exception 'Run the earlier training plan SQL first: training_plans, plan_weights and checkins.';
  end if;
end $$;

-- p_from is the start date the phone thinks the plan has. If it has been moved
-- somewhere else since, nothing is changed.
-- Called with no plan it does nothing: the app uses that to see if it exists.
create or replace function public.move_plan(p_plan uuid, p_from date, p_change jsonb, p_sessions jsonb, p_drop uuid[])
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_plan is null then return false; end if;

  update public.training_plans set
    start_date = (p_change->>'start_date')::date,
    weeks      = (p_change->>'weeks')::integer,
    phases     = p_change->'phases',
    weights    = p_change->'weights',
    checkins   = p_change->'checkins'
  where id = p_plan and start_date = p_from;
  if not found then
    raise exception 'This plan has changed since it was opened.';
  end if;

  delete from public.plan_sessions where plan_id = p_plan and id = any (p_drop);

  -- New rows go in whole; ones already there only change what moving changes.
  insert into public.plan_sessions as s
    select r.* from jsonb_populate_recordset(null::public.plan_sessions, p_sessions) r where r.plan_id = p_plan
  on conflict (id) do update set
    week         = excluded.week,
    carried_from = excluded.carried_from,
    match_id     = case when excluded.match_id is null then null else s.match_id end,
    done_manual  = excluded.done_manual,
    skipped      = excluded.skipped;

  return true;
end;
$$;

revoke all on function public.move_plan(uuid, date, jsonb, jsonb, uuid[]) from public, anon;
grant execute on function public.move_plan(uuid, date, jsonb, jsonb, uuid[]) to authenticated;

commit;
