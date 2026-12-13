-- Squash: a new sport.
--
-- 1. squash_details: one row per squash match (a `matches` row with
--    sport = 'squash'), like the other *_details tables. game_scores holds
--    the points per game as [[you, them], ...] when they were entered.
-- 2. RLS: the owner can do everything; followers can read (so squash shows
--    on friends' Following feed), the same two policies as every other
--    per-activity table.
-- 3. If matches.sport, or profiles.sports_tracked, has a CHECK listing the
--    allowed sports (those tables were made in the Dashboard, so their SQL
--    isn't in the repo), it's widened to include 'squash'. Any such check is
--    found by looking for one that mentions 'cricket', dropped, and re-added
--    with squash; if there isn't one, nothing changes.
--
-- Run BEFORE merging the squash PR: the feed query asks for squash_details,
-- and the whole feed fails to load if it doesn't exist. Idempotent.

create table if not exists squash_details (
  match_id     uuid primary key references matches(id) on delete cascade,
  opponent     text not null,
  games_won    smallint not null default 0,
  games_lost   smallint not null default 0,
  game_scores  jsonb not null default '[]'::jsonb,
  venue        text,
  created_at   timestamptz not null default now(),
  constraint squash_details_games_check
    check (games_won between 0 and 5 and games_lost between 0 and 5),
  constraint squash_details_opponent_check check (char_length(opponent) between 1 and 60),
  constraint squash_details_scores_check check (jsonb_typeof(game_scores) = 'array')
);

alter table squash_details enable row level security;
grant select, insert, update, delete on squash_details to authenticated;

drop policy if exists squash_details_owner_all on squash_details;
create policy squash_details_owner_all on squash_details
  for all to authenticated
  using (exists (select 1 from matches m where m.id = squash_details.match_id and m.user_id = auth.uid()))
  with check (exists (select 1 from matches m where m.id = squash_details.match_id and m.user_id = auth.uid()));

drop policy if exists squash_details_select_followers on squash_details;
create policy squash_details_select_followers on squash_details
  for select to authenticated
  using (exists (
    select 1 from matches m
    join follows f on f.followee_id = m.user_id
    where m.id = squash_details.match_id and f.follower_id = auth.uid()
  ));

-- Widen any sport-list check that doesn't know about squash yet.
do $$
declare
  c record;
  def text;
begin
  for c in
    select con.conname, rel.relname, pg_get_constraintdef(con.oid) as d
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
    where ns.nspname = 'public'
      and rel.relname in ('matches', 'profiles')
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%cricket%'
      and pg_get_constraintdef(con.oid) not ilike '%squash%'
  loop
    -- e.g. CHECK ((sport = ANY (ARRAY['football'::text, ..., 'cricket'::text])))
    def := regexp_replace(c.d, '''cricket''(::[a-z ]+)?', '''cricket''\1, ''squash''\1');
    execute format('alter table %I drop constraint %I', c.relname, c.conname);
    execute format('alter table %I add constraint %I %s', c.relname, c.conname, def);
    raise notice 'Widened %.% to include squash: %', c.relname, c.conname, def;
  end loop;
end $$;
