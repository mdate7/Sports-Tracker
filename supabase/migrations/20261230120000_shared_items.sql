-- Sharing by link, for anything rather than only training plans. Turns
-- shared_plans into shared_items: `kind` says what a row is ('plan' for now)
-- and `source_id` which one it was made from. Existing links keep their ids,
-- so ones already sent still work.
--
-- To share something new later: add its rule to the policy below, and a trigger
-- like shared_items_plan_deleted so its link ends when it's deleted. The app's
-- side is one entry in SHARE_KINDS (share.js).
--
-- As before, nobody but the owner can read the table. Whoever has a link,
-- signed in or not, reads that one item through shared_item(id).
--
-- Run before the app update is merged. In between, "Share this plan" is hidden
-- and links already sent keep working. Run after
-- 20261228000000_shared_plans.sql. Idempotent.

begin;

do $$
declare c record;
begin
  if to_regclass('public.shared_items') is null then
    alter table public.shared_plans rename to shared_items;
    alter table public.shared_items rename column plan_id to source_id;
    alter table public.shared_items rename column plan to content;
    alter table public.shared_items add column kind text not null default 'plan';
    alter table public.shared_items alter column kind drop default;
    -- The link to training_plans, and one row per plan id: both are replaced
    -- below by versions that work for any kind.
    for c in
      select conname from pg_constraint
      where conrelid = 'public.shared_items'::regclass
        and (contype = 'u' or (contype = 'f' and confrelid = 'public.training_plans'::regclass))
    loop
      execute format('alter table public.shared_items drop constraint %I', c.conname);
    end loop;
    alter table public.shared_items
      add constraint shared_items_source_key unique (user_id, kind, source_id),
      add constraint shared_items_kind_check check (kind ~ '^[a-z_]{1,20}$');
  end if;
end $$;

alter table public.shared_items enable row level security;
revoke all on public.shared_items from anon;
grant select, insert, update, delete on public.shared_items to authenticated;

-- You can only share something of yours that exists, so this can't be used
-- to put up anything else.
drop policy if exists shared_plans_owner_all on public.shared_items;
drop policy if exists shared_items_owner_all on public.shared_items;
create policy shared_items_owner_all on public.shared_items
  for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and case kind
      when 'plan' then exists (
        select 1 from public.training_plans p
        where p.id = source_id and p.user_id = auth.uid())
      else false
    end
  );

-- Deleting a plan ends its link. This was a foreign key while the table only
-- held plans.
create or replace function public.shared_items_plan_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.shared_items
  where kind = 'plan' and source_id = old.id and user_id = old.user_id;
  return old;
end $$;
revoke all on function public.shared_items_plan_deleted() from public, anon, authenticated;

drop trigger if exists shared_items_plan_deleted on public.training_plans;
create trigger shared_items_plan_deleted
  after delete on public.training_plans
  for each row execute function public.shared_items_plan_deleted();

-- One shared item, by its id; null if there isn't one. Security definer, as
-- whoever has the link can't read the table.
create or replace function public.shared_item(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'kind', s.kind,
    'name', s.name,
    'by', s.shared_by,
    'content', s.content,
    'mine', coalesce(s.user_id = auth.uid(), false))
  from public.shared_items s
  where s.id = p_id
$$;
revoke all on function public.shared_item(uuid) from public;
grant execute on function public.shared_item(uuid) to anon, authenticated;

-- What the app used before: kept for anyone whose app hasn't updated yet.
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
    'plan', s.content,
    'mine', coalesce(s.user_id = auth.uid(), false))
  from public.shared_items s
  where s.id = p_id and s.kind = 'plan'
$$;
revoke all on function public.shared_plan(uuid) from public;
grant execute on function public.shared_plan(uuid) to anon, authenticated;

commit;

-- So the API sees the new names straight away.
notify pgrst, 'reload schema';
