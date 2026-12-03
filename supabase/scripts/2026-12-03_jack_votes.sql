-- MOTM and DOTD votes ("noms") from Jack's spreadsheet, as season totals
-- per player: 25/26 (whole season) and 26/27 (games up to West Wickham,
-- 28 Nov). Jack's sheet has each game's winners but not each game's votes,
-- so these can't be split by game.
--
-- Paste the whole thing into the Supabase SQL Editor and run it. It's all
-- or nothing: if any name doesn't match exactly one GCOBAFC player it stops
-- with the names and changes nothing. Re-running replaces these seasons'
-- rows. It doesn't touch winners, goals, squads or per-game votes.
--
-- Also creates the player_season_votes table if it isn't there yet (the
-- same as migration 20261203000000_player_season_votes.sql).
--
-- Totals: 25/26 MOTM 274, DOTD 270 · 26/27 MOTM 107, DOTD 107.
begin;

create table if not exists player_season_votes (
  team_id      uuid not null references teams(id) on delete cascade,
  season_start integer not null,
  player_id    uuid not null references players(id) on delete cascade,
  motm_votes   integer not null default 0 check (motm_votes >= 0),
  dotd_votes   integer not null default 0 check (dotd_votes >= 0),
  votes_up_to  date,
  primary key (team_id, season_start, player_id)
);
alter table player_season_votes enable row level security;
grant select on player_season_votes to authenticated;
drop policy if exists player_season_votes_select_team_members on player_season_votes;
create policy player_season_votes_select_team_members on player_season_votes
  for select to authenticated
  using (exists (select 1 from team_members
                 where team_members.team_id = player_season_votes.team_id and team_members.user_id = auth.uid()));

-- Jack's name, the app player it means, MOTM votes, DOTD votes, last game covered.
create temp table sheet_votes (season_start int, sheet_name text, app_name text,
  motm int, dotd int, up_to date) on commit drop;
insert into sheet_votes values
  (2025, 'Kaye'          , 'Chris Kaye'          , 12, 16, null),
  (2025, 'Wilson'        , 'Dan Wilson', 28, 26, null),
  (2025, 'Luff'          , 'Jake Luff'           , 16, 40, null),
  (2025, 'Legg'          , 'Rafe Legg', 42,  0, null),
  (2025, 'Date'          , 'Mihir Date', 18, 13, null),
  (2025, 'Cooper'        , 'Adam Cooper', 14,  7, null),
  (2025, 'Broadbridge'   , 'Tom Broadbridge', 17,  8, null),
  (2025, 'Perry'         , 'David Perry'         , 10,  3, null),
  (2025, 'Bullman'       , 'Andrew Bullman'      ,  6,  2, null),
  (2025, 'Ray'           , 'Will Ray'            , 15,  9, null),
  (2025, 'Bradly'        , 'Matt Bradly'         ,  4,  3, null),
  (2025, 'Shepherd'      , 'Harry Shepherd'      ,  0, 14, null),
  (2025, 'Thompson'      , 'Charlie Thompson', 22,  8, null),
  (2025, 'Kirchner'      , 'Jack Kirchner'       , 10, 25, null),
  (2025, 'Jenkins'       , 'Ross Jenkins',  3,  7, null),
  (2025, 'Holley'        , 'Oliver Holley'       , 19,  3, null),
  (2025, 'Copsey'        , 'Ewan Copsey'         ,  9, 29, null),
  (2025, 'Dormor'        , 'Alex Dormor',  8,  0, null),
  (2025, 'Nightingale'   , 'Sam Nightingale'     ,  1,  3, null),
  (2025, 'F Daintith'    , 'Freddie Daintith'    ,  0, 27, null),
  (2025, 'MacCoughlan'   , 'John MacCoughlan'    ,  1,  2, null),
  (2025, 'Cooper-Rendu'  , 'Fred Cooper-Rendu'   ,  3, 13, null),
  (2025, 'Whear'         , 'George Whear'        ,  2,  0, null),
  (2025, 'McNaughton'    , 'Euan McNaughton'     ,  1,  0, null),
  (2025, 'Breedon'       , 'Harry Brendon'       ,  1,  0, null),
  (2025, 'Cuin'          , 'Jamie Cuin'          ,  0,  3, null),
  (2025, 'Begg'          , 'Callum Begg'         ,  4,  0, null),
  (2025, 'Graham'        , 'Louis Graham'        ,  1,  0, null),
  (2025, 'Clacy'         , 'Robbie Broderick-Clacy',  7,  0, null),
  (2025, 'Sidwell'       , 'Ben Sidwell',  0,  2, null),
  (2025, 'Gosnold'       , 'Ollie Gosnold'       ,  0,  7, null),
  (2026, 'Thompson'      , 'Charlie Thompson',  8, 11, '2026-11-28'),
  (2026, 'Luff'          , 'Jake Luff'           , 12,  6, '2026-11-28'),
  (2026, 'Legg'          , 'Rafe Legg',  2,  4, '2026-11-28'),
  (2026, 'Clacy'         , 'Robbie Broderick-Clacy',  0, 21, '2026-11-28'),
  (2026, 'Cooper'        , 'Adam Cooper', 10,  7, '2026-11-28'),
  (2026, 'Kaye'          , 'Chris Kaye'          , 11,  1, '2026-11-28'),
  (2026, 'Bullman'       , 'Andrew Bullman'      ,  0,  7, '2026-11-28'),
  (2026, 'Kirchner'      , 'Jack Kirchner'       ,  8,  7, '2026-11-28'),
  (2026, 'Ray'           , 'Will Ray'            ,  3,  0, '2026-11-28'),
  (2026, 'Copsey'        , 'Ewan Copsey'         ,  4,  1, '2026-11-28'),
  (2026, 'Dormor'        , 'Alex Dormor',  2,  0, '2026-11-28'),
  (2026, 'F Daintith'    , 'Freddie Daintith'    ,  2, 13, '2026-11-28'),
  (2026, 'McKay'         , 'Aidan'               ,  5,  0, '2026-11-28'),
  (2026, 'Date'          , 'Mihir Date',  5,  2, '2026-11-28'),
  (2026, 'Perry'         , 'David Perry'         ,  4,  1, '2026-11-28'),
  (2026, 'Bradly'        , 'Matt Bradly'         ,  3,  1, '2026-11-28'),
  (2026, 'Parr'          , 'Sammy Parr',  3, 11, '2026-11-28'),
  (2026, 'Philpott'      , 'James Philpott',  9,  0, '2026-11-28'),
  (2026, 'Wilson'        , 'Dan Wilson',  8,  4, '2026-11-28'),
  (2026, 'Mussert'       , 'Luke Mussert'        ,  4,  0, '2026-11-28'),
  (2026, 'Broadbridge'   , 'Tom Broadbridge',  2,  0, '2026-11-28'),
  (2026, 'Graham'        , 'Louis Graham'        ,  1,  0, '2026-11-28'),
  (2026, 'Cuin'          , 'Jamie Cuin'          ,  1,  7, '2026-11-28'),
  (2026, 'Jenkins'       , 'Ross Jenkins',  0,  1, '2026-11-28'),
  (2026, 'Sidwell'       , 'Ben Sidwell',  0,  2, '2026-11-28');

-- Each name to one GCOBAFC player: a full-name match beats an alias match,
-- and if a name is still on two rows (someone added twice), the row with
-- the most games wins. Stops only if a name matches no one.
create temp table candidates on commit drop as
select v.season_start, v.sheet_name, v.app_name, p.id as player_id,
       case when lower(p.display_name) = lower(v.app_name) then 0 else 1 end as how,
       (select count(*) from fixture_appearances fa where fa.player_id = p.id) as games
from sheet_votes v
join players p on p.team_id = (select id from teams where name = 'GCOBAFC')
  and (lower(p.display_name) = lower(v.app_name)
       or exists (select 1 from unnest(coalesce(p.aliases, '{}')) a where lower(a) = lower(v.app_name)));

create temp table matched on commit drop as
select distinct on (v.season_start, v.sheet_name) v.*, c.player_id,
       (select count(*) from candidates c2 where c2.season_start = v.season_start and c2.sheet_name = v.sheet_name) as options
from sheet_votes v
left join candidates c on c.season_start = v.season_start and c.sheet_name = v.sheet_name
order by v.season_start, v.sheet_name, c.how, c.games desc, c.player_id;

do $$
declare bad text;
begin
  if (select count(*) from teams where name = 'GCOBAFC') <> 1 then
    raise exception 'Expected exactly one team called GCOBAFC';
  end if;
  select string_agg(distinct sheet_name || ' → ' || app_name, ', ') into bad from matched where player_id is null;
  if bad is not null then
    raise exception 'Names that match no player: %', bad;
  end if;
end $$;

delete from player_season_votes
where team_id = (select id from teams where name = 'GCOBAFC') and season_start in (2025, 2026);

insert into player_season_votes (team_id, season_start, player_id, motm_votes, dotd_votes, votes_up_to)
select (select id from teams where name = 'GCOBAFC'), season_start, player_id, motm, dotd, up_to
from matched;

commit;

-- What was written (shown last so the SQL Editor displays it): expect
-- 2025: 31 players, 274 MOTM, 270 DOTD · 2026: 25 players, 107, 107.
-- Then one line per player who is in the app twice, to tidy up later.
select season_start::text as what, count(*)::text as players, sum(motm_votes)::text as motm_votes, sum(dotd_votes)::text as dotd_votes
from player_season_votes
where team_id = (select id from teams where name = 'GCOBAFC')
group by season_start
union all
select 'Twice in the app: ' || p.display_name, count(*)::text,
       string_agg(p.id::text || ' (' || (select count(*) from fixture_appearances fa where fa.player_id = p.id) || ' games'
                  || case when p.user_id is not null then ', member' else '' end || ')', '; '), ''
from players p
where p.team_id = (select id from teams where name = 'GCOBAFC')
group by p.display_name having count(*) > 1
order by 1;
