"""Turn Jack's GCOBAFC workbook into two SQL files for the Dashboard SQL Editor.

  python3 build_sql.py path/to/GCOBAFC.xlsx

writes, next to this script:
  2026-11-30_captain_sheet_1_dry_run.sql  read-only: what would match and change
  2026-11-30_captain_sheet_2_apply.sql    does it, in one transaction

What it does (see the apply file's header for the detail):
  * Jack's season totals for 23/24, 24/25 and 25/26 go into
    player_season_totals and team_season_records, and the app shows those
    instead of counting games for those seasons.
  * Each of Jack's games (all four seasons) is matched to the app's game by
    season + score + opponent, and its scorers, assists, MOTM and DOTD
    replace the app's for that game. Games the app doesn't have are listed,
    not created (Jack's sheet has no dates).
"""
import json, re, subprocess, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from names import app_name

HERE = Path(__file__).parent
OFFICIAL_SEASONS = ["23/24", "24/25", "25/26"]   # 26/27 is still being played: it counts from games

def season_start(s):
    return 2000 + int(s[:2])

def q(v):
    if v is None: return "null"
    if isinstance(v, bool): return "true" if v else "false"
    if isinstance(v, int): return str(v)
    return "'" + str(v).replace("'", "''") + "'"

def venue(text):
    t = text.upper()
    return True if "(H)" in t else False if "(A)" in t else None

def build(xlsx):
    raw = json.loads(subprocess.check_output([sys.executable, "-I", str(HERE / "parse_sheet.py"), xlsx]))
    seasons = raw["seasons"]

    # 23/24 comes as two lists: games in order (with DOTD) and scorer lists.
    s = seasons["23/24"]
    def k(o): return re.sub(r"[^a-z]", "", re.sub(r"\b(old|cup|3rd|\(a\)|\(h\))\b", "", o.lower()))[:3]
    used, games2324 = set(), []
    for g in s["dotd_games"]:
        goals = None
        for i, sg in enumerate(s["scorer_games"]):
            if i not in used and sg["gf"] is not None and k(sg["opponent"]) == k(g["opponent"]) and (sg["gf"], sg["ga"]) == (g["gf"], g["ga"]):
                used.add(i); goals = sg["goals"]; break
        games2324.append({"opponent": g["opponent"], "gf": g["gf"], "ga": g["ga"], "header": g["opponent"],
                          "goals": goals or [], "goals_known": goals is not None,
                          "motm": [], "motm_known": False, "dotd": g["dotd"], "dotd_known": True})
    # The one game only in the scorer lists (Reigatians (H) 0-0) goes last;
    # "Wokingians (A) 1-0" is the 0-1 already in the list (a typo), so skipped.
    for i, sg in enumerate(s["scorer_games"]):
        if i not in used and sg["gf"] is not None and (sg["opponent"], sg["gf"]) == ("Reigatians (H)", 0):
            games2324.append({"opponent": sg["opponent"], "gf": 0, "ga": 0, "header": sg["opponent"], "goals": [],
                              "goals_known": True, "motm": [], "motm_known": False, "dotd": [], "dotd_known": False})
    s["games"] = games2324
    for sname in ("24/25", "25/26", "26/27"):
        for g in seasons[sname]["games"]:
            g["goals_known"] = True
            g["motm_known"] = g.get("motm_raw") is not None
            g["dotd_known"] = g.get("dotd_raw") is not None

    games, goals, awards = [], [], []
    for sname in ("23/24", "24/25", "25/26", "26/27"):
        for seq, g in enumerate(seasons[sname]["games"], 1):
            gid = f"{sname[:2]}{seq:02d}"
            opp = re.sub(r"\s+\d+\s*-\s*\d+.*$", "", g["header"]).strip()
            games.append((gid, season_start(sname), seq, opp, g["gf"], g["ga"], venue(g["header"]),
                          g["goals_known"], g["motm_known"], g["dotd_known"]))
            if g["goals_known"]:
                listed = g["goals"][: g["gf"]]
                for pos in range(1, g["gf"] + 1):
                    x = listed[pos - 1] if pos <= len(listed) else {"scorer": None, "assister": None, "og": False}
                    scorer = app_name(x["scorer"], sname) if not x["og"] else None
                    assister = app_name(x["assister"], sname) if not x["og"] else None
                    if assister and assister == scorer: assister = None
                    goals.append((gid, pos, scorer, assister, bool(x["og"])))
            for kind in ("motm", "dotd"):
                if g[f"{kind}_known"]:
                    for n in g[kind]:
                        awards.append((gid, kind, app_name(n, sname)))

    totals, records = [], []
    for sname in OFFICIAL_SEASONS:
        merged = {}
        for n, t in seasons[sname]["totals"].items():
            a = app_name(n, sname)
            row = merged.setdefault(a, dict(apps=0, goals=0, assists=0, motm=0, dotd=0))
            for f in row: row[f] += t[f]
        if sname == "24/25":
            # Jack's totals give Robbie the DOTD that was Gosnold's (Witan (H), confirmed by Mihir).
            merged["Robbie"]["dotd"] -= 1
            merged["Ollie Gosnold"]["dotd"] += 1
        for a, t in merged.items():
            totals.append((season_start(sname), a, t["apps"], t["goals"], t["assists"], t["motm"], t["dotd"]))
        r = raw["records"][sname]
        played = r["won"] + r["drawn"] + r["lost"]   # 25/26 says 21 played but W15 D5 L2 is 22
        records.append((season_start(sname), played, r["won"], r["drawn"], r["lost"], r["gf"], r["ga"]))

    names_used = sorted({x for (_, _, x, y, _) in goals for x in (x, y) if x}
                        | {x for (_, _, x) in awards if x} | {a for (_, a, *_) in totals})
    return games, goals, awards, totals, records, names_used

def values(rows):
    return ",\n  ".join("(" + ", ".join(q(v) for v in r) + ")" for r in rows)

def data_sql(games, goals, awards, totals, records, names_used, existing):
    return f"""
-- ── Jack's data ────────────────────────────────────────────────────────────
drop table if exists pg_temp.sheet_games;
create temp table sheet_games (gid text primary key, season_start int, seq int, opponent text,
  gf int, ga int, is_home boolean, goals_known boolean, motm_known boolean, dotd_known boolean);
insert into sheet_games values
  {values(games)};

drop table if exists pg_temp.sheet_goals;
create temp table sheet_goals (gid text, position int, scorer text, assister text, own_goal boolean);
insert into sheet_goals values
  {values(goals)};

drop table if exists pg_temp.sheet_awards;
create temp table sheet_awards (gid text, kind text, player text);
insert into sheet_awards values
  {values(awards)};

drop table if exists pg_temp.sheet_totals;
create temp table sheet_totals (season_start int, player text, apps int, goals int, assists int, motm int, dotd int);
insert into sheet_totals values
  {values(totals)};

drop table if exists pg_temp.sheet_records;
create temp table sheet_records (season_start int, played int, won int, drawn int, lost int, gf int, ga int);
insert into sheet_records values
  {values(records)};

-- Every name Jack's data uses, and whether it should already be in the app.
drop table if exists pg_temp.sheet_names;
create temp table sheet_names (name text primary key, expected_in_app boolean);
insert into sheet_names values
  {values([(n, n in existing) for n in names_used])};
"""

MATCH_SQL = """
-- ── Match names and games ─────────────────────────────────────────────────
drop table if exists pg_temp.team_ref;
create temp table team_ref as select id from teams where name = 'GCOBAFC';

drop table if exists pg_temp.name_map;
create temp table name_map as
select n.name, n.expected_in_app,
       (select count(*) from players p where p.team_id = (select id from team_ref) and lower(trim(p.display_name)) = lower(n.name)) as matches,
       (select min(p.id::text)::uuid from players p where p.team_id = (select id from team_ref) and lower(trim(p.display_name)) = lower(n.name)) as player_id
from sheet_names n;

-- Opponent key: lower case, without "Old", venue, cup and team-number words,
-- first three letters ("Old Pauline 3rd (H)" and "Old Paulines" both "pau").
create or replace function pg_temp.opp_key(t text) returns text language sql immutable as $f$
  select left(regexp_replace(
           regexp_replace(lower(coalesce(t, '')), '\\m(old|the|cup|final|fc|afc|\\d+(st|nd|rd|th))\\M|\\((h|a|cup|cup final)\\)', '', 'g'),
           '[^a-z]', '', 'g'), 3)
$f$;

drop table if exists pg_temp.app_games;
create temp table app_games as
select f.*, case when extract(month from f.date) >= 8 then extract(year from f.date)::int else extract(year from f.date)::int - 1 end as season_start,
       pg_temp.opp_key(f.opponent) as k
from fixtures f
where f.team_id = (select id from team_ref) and f.goals_for is not null;

-- Pair games with the same season, score and opponent key, in date order.
drop table if exists pg_temp.game_match;
create temp table game_match as
with s as (select g.*, pg_temp.opp_key(g.opponent) as k,
                  row_number() over (partition by season_start, gf, ga, pg_temp.opp_key(g.opponent) order by seq) as n
           from sheet_games g),
     a as (select a.*, row_number() over (partition by season_start, goals_for, goals_against, k order by date, id) as n
           from app_games a)
select s.gid, a.id as fixture_id, a.date, a.opponent as app_opponent, a.is_home as app_is_home,
       a.goals_for as app_gf, a.goals_against as app_ga, 'exact'::text as how
from s join a on a.season_start = s.season_start and a.goals_for = s.gf and a.goals_against = s.ga and a.k = s.k and a.n = s.n;

-- Second pass: app games saved with no opponent. Paired with Jack's games
-- still unmatched in the same season, in date order, but only when both
-- sides have the same number left (so the order can't drift). The apply
-- step fills in the opponent and takes Jack's score if it differs.
insert into game_match
with s as (select g.*, row_number() over (partition by season_start order by seq) as n
           from sheet_games g where gid not in (select gid from game_match)),
     a as (select a.*, row_number() over (partition by season_start order by date, id) as n
           from app_games a where coalesce(trim(a.opponent), '') = '' and a.id not in (select fixture_id from game_match)),
     ok as (select season_start from s group by 1
            having count(*) = (select count(*) from a where a.season_start = s.season_start))
select s.gid, a.id, a.date, a.opponent, a.is_home, a.goals_for, a.goals_against, 'by order'
from s join a on a.season_start = s.season_start and a.n = s.n
where s.season_start in (select season_start from ok);
"""

def dry_run_sql(data):
    return f"""-- Jack's spreadsheet backfill: DRY RUN. Reads only; changes nothing.
-- Paste into the Dashboard SQL Editor and run. One table comes back: read it
-- top to bottom. Generated by supabase/scripts/captain_sheet/build_sql.py.
{data}{MATCH_SQL}
select section, detail from (
  select 1 as o, '1 Players' as section,
         name || case when matches = 1 then ' ✓'
                      when matches > 1 then '  ⚠ more than one player with this name (apply will stop)'
                      when expected_in_app then '  ⚠ expected in the app but not found (apply will stop)'
                      else '  + new player, will be created' end as detail, name as sort
  from name_map where matches <> 1 or not expected_in_app
  union all
  select 1, '1 Players', count(*) || ' of Jack''s names found in the app', '' from name_map where matches = 1
  union all
  select 2, '2 Matched games', g.season_start || '/' || (g.season_start + 1) % 100 || '  ' || g.opponent || ' ' || g.gf || '-' || g.ga
         || '  →  ' || to_char(m.date, 'DD Mon YYYY') || ' v ' || coalesce(m.app_opponent, '?')
         || case when m.how = 'by order' then '  (no opponent in the app: matched by date order, opponent will be filled in)' else '' end
         || case when (m.app_gf, m.app_ga) is distinct from (g.gf, g.ga) then '  ⚠ app score ' || m.app_gf || '-' || m.app_ga || ' will change to Jack''s ' || g.gf || '-' || g.ga else '' end
         || case when g.is_home is not null and m.app_is_home is not null and g.is_home <> m.app_is_home then '  (home/away differs)' else '' end,
         g.gid
  from sheet_games g join game_match m using (gid)
  union all
  select 3, '3 Jack''s games not found in the app (left alone)', g.season_start || '/' || (g.season_start + 1) % 100 || '  ' || g.opponent || ' ' || g.gf || '-' || g.ga, g.gid
  from sheet_games g where gid not in (select gid from game_match)
  union all
  select 4, '4 App games in these seasons not in Jack''s sheet (left alone)', to_char(a.date, 'DD Mon YYYY') || ' v ' || coalesce(a.opponent, '?') || ' ' || a.goals_for || '-' || a.goals_against, a.date::text
  from app_games a where a.season_start between 2023 and 2026 and a.id not in (select fixture_id from game_match)
  union all
  select 5, '5 Season totals', r.season_start || '/' || (r.season_start + 1) % 100 || ': ' || r.played || ' played, W' || r.won || ' D' || r.drawn || ' L' || r.lost || ', ' || r.gf || '-' || r.ga
         || ', ' || (select count(*) from sheet_totals t where t.season_start = r.season_start) || ' players. App has '
         || (select count(*) from app_games a where a.season_start = r.season_start) || ' of these games.', r.season_start::text
  from sheet_records r
) x order by o, sort;
"""

def apply_sql(data):
    return f"""-- Jack's spreadsheet backfill: APPLY. Run the dry run first and check it.
-- Paste into the Dashboard SQL Editor and run. All or nothing: if anything
-- is wrong it stops with a message and changes nothing.
--
-- 1. Creates players Jack has that the app doesn't (one-off guests).
-- 2. Writes Jack's season totals (23/24-25/26) to player_season_totals and
--    team_season_records. Re-running replaces them.
-- 3. For each of Jack's games matched to an app game: replaces its goal list
--    (scorer + assist, in order) and each player's goals/assists, and sets
--    MOTM/DOTD from Jack's. Scorers, assisters and MOTMs missing from the
--    app's squad are added as having played; a DOTD who wasn't in the squad
--    is added as "didn't play". Squads, cards, votes and line-ups are kept.
--    For 23/24, only games with a scorer list get goals, and MOTM is left as
--    it is (Jack's sheet has no 23/24 MOTMs per game).
--
-- Needs the 20261130000000_season_totals migration (run with db push first).
-- Generated by supabase/scripts/captain_sheet/build_sql.py.
begin;
{data}{MATCH_SQL}
do $$
declare bad text;
begin
  if (select count(*) from team_ref) <> 1 then raise exception 'No (or more than one) team called GCOBAFC. Nothing changed.'; end if;
  select string_agg(name, ', ') into bad from name_map where matches > 1;
  if bad is not null then raise exception 'More than one player called: %. Nothing changed.', bad; end if;
  select string_agg(name, ', ') into bad from name_map where matches = 0 and expected_in_app;
  if bad is not null then raise exception 'Expected in the app but not found: %. Nothing changed.', bad; end if;
end $$;

-- 1. New players
insert into players (team_id, display_name)
select (select id from team_ref), name from name_map where matches = 0;
update name_map n set player_id = p.id from players p
where n.player_id is null and p.team_id = (select id from team_ref) and lower(trim(p.display_name)) = lower(n.name);

-- 2. Season totals
insert into team_season_records (team_id, season_start, played, won, drawn, lost, goals_for, goals_against)
select (select id from team_ref), season_start, played, won, drawn, lost, gf, ga from sheet_records
on conflict (team_id, season_start) do update set played = excluded.played, won = excluded.won, drawn = excluded.drawn,
  lost = excluded.lost, goals_for = excluded.goals_for, goals_against = excluded.goals_against, updated_at = now();

delete from player_season_totals
where team_id = (select id from team_ref) and season_start in (select season_start from sheet_records);
insert into player_season_totals (team_id, season_start, player_id, apps, goals, assists, motm, dotd)
select (select id from team_ref), t.season_start, n.player_id, t.apps, t.goals, t.assists, t.motm, t.dotd
from sheet_totals t join name_map n on n.name = t.player;

-- 3. Game details
-- Games the app had with no opponent: take Jack's opponent and score.
update fixtures f set
  opponent = trim(regexp_replace(g.opponent, '\\s*(\\((H|A|CUP|CUP FINAL)\\)|-\\s*CUP)\\s*', ' ', 'gi')),
  goals_for = g.gf, goals_against = g.ga
from game_match m join sheet_games g using (gid)
where m.how = 'by order' and f.id = m.fixture_id;

drop table if exists pg_temp.m_goals;
create temp table m_goals as
select m.fixture_id, g.position, sc.player_id as scorer, asx.player_id as assister, g.own_goal
from sheet_goals g join game_match m using (gid)
left join name_map sc on sc.name = g.scorer
left join name_map asx on asx.name = g.assister;

drop table if exists pg_temp.m_known;
create temp table m_known as
select m.fixture_id, s.goals_known, s.motm_known, s.dotd_known from sheet_games s join game_match m using (gid);

drop table if exists pg_temp.m_awards;
create temp table m_awards as
select m.fixture_id, a.kind, n.player_id from sheet_awards a join game_match m using (gid) join name_map n on n.name = a.player;

-- Goal lists
delete from fixture_goals where fixture_id in (select fixture_id from m_known where goals_known);
insert into fixture_goals (fixture_id, position, scorer_player_id, assist_player_id, own_goal)
select fixture_id, position, scorer, assister, own_goal from m_goals;

-- Everyone who scored, assisted or was MOTM played: add them if the squad missed them
insert into fixture_appearances (fixture_id, player_id, played)
select distinct x.fixture_id, x.pid, true from (
  select fixture_id, scorer as pid from m_goals where scorer is not null
  union select fixture_id, assister from m_goals where assister is not null
  union select fixture_id, player_id from m_awards where kind = 'motm'
) x
on conflict (fixture_id, player_id) do update set played = true;

-- A DOTD who wasn't in the squad: "didn't play" (counts for DOTD only)
insert into fixture_appearances (fixture_id, player_id, played)
select fixture_id, player_id, false from m_awards where kind = 'dotd'
on conflict (fixture_id, player_id) do nothing;

-- Per-player goals and assists from the goal list
update fixture_appearances a set
  goals = (select count(*) from m_goals g where g.fixture_id = a.fixture_id and g.scorer = a.player_id),
  assists = (select count(*) from m_goals g where g.fixture_id = a.fixture_id and g.assister = a.player_id)
where a.fixture_id in (select fixture_id from m_known where goals_known);

update fixture_appearances a set is_motm = exists (select 1 from m_awards w where w.fixture_id = a.fixture_id and w.kind = 'motm' and w.player_id = a.player_id)
where a.fixture_id in (select fixture_id from m_known where motm_known);
update fixture_appearances a set is_dotd = exists (select 1 from m_awards w where w.fixture_id = a.fixture_id and w.kind = 'dotd' and w.player_id = a.player_id)
where a.fixture_id in (select fixture_id from m_known where dotd_known);

select 'Done' as result,
       (select count(*) from name_map where matches = 0) as new_players,
       (select count(*) from player_season_totals where team_id = (select id from team_ref)) as season_total_rows,
       (select count(*) from game_match) as games_updated;
commit;
"""

if __name__ == "__main__":
    from names import APP_PLAYERS
    games, goals, awards, totals, records, names_used = build(sys.argv[1])
    data = data_sql(games, goals, awards, totals, records, names_used, APP_PLAYERS)
    (HERE.parent / "2026-11-30_captain_sheet_1_dry_run.sql").write_text(dry_run_sql(data))
    (HERE.parent / "2026-11-30_captain_sheet_2_apply.sql").write_text(apply_sql(data))
    print(f"{len(games)} games, {len(goals)} goals, {len(awards)} awards, {len(totals)} season-total rows, {len(names_used)} names")
