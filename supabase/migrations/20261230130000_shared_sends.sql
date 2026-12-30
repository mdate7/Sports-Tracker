-- Sending something shared to a person inside the app, instead of by link.
-- A row says who sent which shared_items row to whom; it's what makes the card
-- appear in their app.
--
-- You can only send your own things, and only to people you follow. The person
-- it's for can clear it, and it then can't be sent to them again: one row per
-- item and person. Whether they have cleared it isn't readable by the sender.
-- Stop sharing (deleting the item) takes it away from everyone.
--
-- Run after 20261230120000_shared_items.sql. Safe before or after the app
-- update: sending stays hidden until it's run. Changes no existing data.
-- Idempotent.

begin;

create table if not exists public.shared_sends (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references public.shared_items(id) on delete cascade,
  from_user   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  to_user     uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  done_at     timestamptz, -- used or cleared by the person it was sent to
  unique (item_id, to_user),
  check (from_user <> to_user)
);
create index if not exists shared_sends_waiting on public.shared_sends (to_user) where done_at is null;

alter table public.shared_sends enable row level security;
revoke all on public.shared_sends from anon, authenticated;
grant select (id, item_id, from_user, to_user, created_at) on public.shared_sends to authenticated;
grant insert (item_id, from_user, to_user) on public.shared_sends to authenticated;
grant update (done_at) on public.shared_sends to authenticated;

drop policy if exists shared_sends_select on public.shared_sends;
create policy shared_sends_select on public.shared_sends
  for select to authenticated
  using (from_user = auth.uid() or to_user = auth.uid());

drop policy if exists shared_sends_insert on public.shared_sends;
create policy shared_sends_insert on public.shared_sends
  for insert to authenticated
  with check (
    from_user = auth.uid()
    and exists (select 1 from public.shared_items i where i.id = item_id and i.user_id = auth.uid())
    and exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = to_user)
  );

drop policy if exists shared_sends_done on public.shared_sends;
create policy shared_sends_done on public.shared_sends
  for update to authenticated
  using (to_user = auth.uid())
  with check (to_user = auth.uid());

-- What's waiting for you. Security definer because the item's name is in a
-- table only its owner can read.
create or replace function public.shared_inbox()
returns table (id uuid, item_id uuid, kind text, name text, from_user uuid, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.item_id, i.kind, i.name, s.from_user, s.created_at
  from public.shared_sends s
  join public.shared_items i on i.id = s.item_id
  where s.to_user = auth.uid() and s.done_at is null
  order by s.created_at desc
  limit 20
$$;
revoke all on function public.shared_inbox() from public, anon;
grant execute on function public.shared_inbox() to authenticated;

commit;

notify pgrst, 'reload schema';
