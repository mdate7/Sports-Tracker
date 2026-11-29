#!/usr/bin/env python3
"""
Backdate goal-by-goal partnerships (fixture_goals) from the WhatsApp chat.

Games entered before fixture_goals existed only have per-player goal and
assist totals. The team chat usually says who scored and who assisted each
goal, so this re-reads it:

  1. Splits the chat export into one section per game (each game starts with
     an announcement containing "Meet:" or "KO:").
  2. Matches each section to a fixture in the app by date.
  3. For fixtures we scored in that have no goal list yet, sends that section
     to the parse-team-chat Edge Function, which returns scorer + assist per
     goal (cached, so re-runs cost nothing).
  4. Resolves the names to players, preferring who played in that game.
  5. Keeps a game ONLY if the result reconciles exactly with what's already
     saved: the number of goals, and every player's goal and assist totals.
     Anything else is listed in the report with the reason, untouched.

Writes, under supabase/scripts/out/ (git-ignored):
  goal_partnerships.sql   inserts for the games that reconcile: review, then
                          run it in the Supabase Dashboard SQL Editor
  goal_partnerships.md    what was matched, what was skipped and why
  chat_extract_cache.json the function's answers, so re-runs are free

Run from the repo root:

  python3 supabase/scripts/backfill_goal_partnerships.py \
      --chat "path/to/WhatsApp Chat with GCOBAFC Official.txt" \
      --token "<access token>"

The token is your own login (Supabase reads data as you, so RLS applies and
it only sees your teams). Get it from the app in a desktop browser: DevTools →
Application → Local Storage → https://myclubhouse.org → the sb-…-auth-token
entry → "access_token". It lasts about an hour.

Names the script can't place (nicknames, phone-number senders) go in the
report. Add them to supabase/scripts/out/name_map.json, e.g.
  {"Shep": "Harry Shepherd", "+44 7547 867208": "Jake Luff"}
and run again: cached sections aren't re-sent.

Nothing here writes to the database. Only the SQL file does, when you run it.
"""

import argparse
import hashlib
import concurrent.futures
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

SUPABASE_URL = "https://saaiukdzwllatqtdqqhf.supabase.co"
# The publishable key from auth.js: public by design; RLS does the protecting.
ANON_KEY_PATTERN = re.compile(r'SUPABASE_KEY\s*=\s*"([^"]+)"')

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
CACHE_PATH = os.path.join(OUT_DIR, "chat_extract_cache.json")
NAME_MAP_PATH = os.path.join(OUT_DIR, "name_map.json")

MSG_START = re.compile(r"^(\d{2})/(\d{2})/(\d{4}), (\d{2}):(\d{2}) - ")
ANNOUNCE = re.compile(r"\b(meet|ko)\s*:", re.I)
NOISE = re.compile(
    r"(<Media omitted>|was added$|were added$|left$|was removed$|joined using|created group|changed the (group|subject)|"
    r"changed this group|Messages and calls are end-to-end encrypted|security code changed|deleted this message)",
    re.I,
)

# --- The chat -----------------------------------------------------------------------


def read_messages(path):
    """[(date, text)], one per message, continuation lines joined, noise dropped."""
    messages = []
    with open(path, encoding="utf-8", errors="replace") as f:
        for raw in f:
            line = raw.rstrip("\n").replace("‎", "").replace(" ", " ")
            m = MSG_START.match(line)
            if m:
                d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
                messages.append([dt.date(y, mo, d), line])
            elif messages:
                messages[-1][1] += "\n" + line
    cleaned = []
    for date, text in messages:
        body = MSG_START.sub("", text, count=1)
        if NOISE.search(body.split("\n")[0]):
            continue
        cleaned.append((date, text.replace(" <This message was edited>", "")))
    return cleaned


def split_into_games(messages, merge_days=3):
    """Sections that each start at a fixture announcement. Announcements within
    a few days of each other (a reminder, a corrected time) are one game."""
    starts = []
    for i, (date, text) in enumerate(messages):
        if ANNOUNCE.search(text):
            if starts and (date - messages[starts[-1]][0]).days <= merge_days:
                continue
            starts.append(i)
    sections = []
    for n, s in enumerate(starts):
        e = starts[n + 1] if n + 1 < len(starts) else len(messages)
        part = messages[s:e]
        sections.append({
            "start": part[0][0],
            "end": part[-1][0],
            "text": "\n".join(t for _, t in part),
        })
    return sections


# --- Supabase (as the signed-in user) -----------------------------------------------


class Api:
    def __init__(self, token, anon_key):
        self.headers = {"apikey": anon_key, "Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    def get(self, path, params):
        url = f"{SUPABASE_URL}/rest/v1/{path}?{urllib.parse.urlencode(params)}"
        rows, start = [], 0
        while True:  # PostgREST pages at 1000 rows
            req = urllib.request.Request(url, headers={**self.headers, "Range": f"{start}-{start + 999}"})
            with urllib.request.urlopen(req, timeout=60) as r:
                page = json.loads(r.read())
            rows += page
            if len(page) < 1000:
                return rows
            start += 1000

    def extract(self, text):
        req = urllib.request.Request(
            f"{SUPABASE_URL}/functions/v1/parse-team-chat",
            data=json.dumps({"transcriptChunk": text}).encode(),
            headers=self.headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=180) as r:
            return json.loads(r.read())


def anon_key():
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "..", "..", "auth.js"), encoding="utf-8") as f:
        m = ANON_KEY_PATTERN.search(f.read())
    if not m:
        sys.exit("Couldn't find the publishable key in auth.js (run from the repo).")
    return m.group(1)


# --- Names ------------------------------------------------------------------------------


def norm(name):
    return re.sub(r"[^a-z0-9+]", "", str(name or "").lower())


def resolve(name, candidates, everyone, name_map):
    """Player id for a name as written in the chat, or None.

    Tries the people who played in that game first, then the whole squad:
    exact name or alias, then a unique first name or surname, then a unique
    name that starts with what was written ("Shep" → Shepherd)."""
    if name is None or str(name).strip() == "":
        return None
    mapped = name_map.get(name) or name_map.get(str(name).strip())
    target = norm(mapped or name)
    for pool in (candidates, everyone):
        exact = [p for p in pool if target in p["keys"]]
        if len(exact) == 1:
            return exact[0]["id"]
        parts = [p for p in pool if target in p["parts"]]
        if len(parts) == 1:
            return parts[0]["id"]
        if len(target) >= 3:
            prefix = [p for p in pool if any(k.startswith(target) for k in p["parts"] | p["keys"])]
            if len(prefix) == 1:
                return prefix[0]["id"]
    return None


def player_index(players):
    out = {}
    for p in players:
        names = [p.get("display_name") or ""] + list(p.get("aliases") or [])
        keys = {norm(n) for n in names if norm(n)}
        parts = {norm(w) for n in names for w in re.split(r"[\s\-]+", n) if len(norm(w)) >= 2}
        out[p["id"]] = {"id": p["id"], "name": p.get("display_name") or "?", "keys": keys, "parts": parts}
    return out


# --- Matching and checking ------------------------------------------------------------------


def section_for(fixture, sections):
    """The chat section covering this fixture's date: from its announcement up
    to the next game's announcement."""
    d = dt.date.fromisoformat(fixture["date"])
    best = None
    for n, s in enumerate(sections):
        nxt = sections[n + 1]["start"] if n + 1 < len(sections) else dt.date.max
        if s["start"] <= d < nxt and (d - s["start"]).days <= 10:
            best = s
    return best


def check(fixture, extracted, apps, players, name_map):
    """(rows, problem). rows only when everything reconciles."""
    if (extracted.get("status") or "played") != "played":
        return None, f"chat says the game was {extracted.get('status')}"
    events = extracted.get("goalEvents") or []
    if len(events) != fixture["goals_for"]:
        return None, f"chat lists {len(events)} goals, the app has {fixture['goals_for']}"

    candidates = [players[a["player_id"]] for a in apps if a["player_id"] in players]
    everyone = list(players.values())
    rows, unknown = [], []
    for i, ev in enumerate(events, start=1):
        # The extraction sometimes writes an own goal as a scorer called
        # "Own goal"/"OG"/"O.G." rather than setting ownGoal.
        own_name = bool(re.fullmatch(r"(own\s*goal|o\.?\s*g\.?)", str(ev.get("scorer") or "").strip(), re.I))
        own = own_name or bool(ev.get("ownGoal")) or ev.get("scorer") is None and str(ev.get("assist") or "").strip() == ""
        scorer = None if own else resolve(ev.get("scorer"), candidates, everyone, name_map)
        assist = None
        if not own and ev.get("assist"):
            assist = resolve(ev.get("assist"), candidates, everyone, name_map)
            if assist is None:
                unknown.append(ev["assist"])
        if not own and scorer is None:
            unknown.append(ev.get("scorer") or "(no scorer)")
        if assist and assist == scorer:
            return None, f"goal {i}: {ev.get('scorer')} assisting themselves"
        rows.append({"position": i, "scorer": scorer, "assist": assist, "own_goal": own})
    if unknown:
        return None, "couldn't place " + ", ".join(sorted({f'"{u}"' for u in unknown}))

    # Every player's totals must match what's already saved.
    goals, assists = {}, {}
    for r in rows:
        if r["scorer"]:
            goals[r["scorer"]] = goals.get(r["scorer"], 0) + 1
        if r["assist"]:
            assists[r["assist"]] = assists.get(r["assist"], 0) + 1
    saved_g = {a["player_id"]: a.get("goals") or 0 for a in apps if (a.get("goals") or 0)}
    saved_a = {a["player_id"]: a.get("assists") or 0 for a in apps if (a.get("assists") or 0)}
    name = lambda pid: players.get(pid, {}).get("name", pid)
    diffs = []
    for pid in set(goals) | set(saved_g):
        if goals.get(pid, 0) != saved_g.get(pid, 0):
            diffs.append(f"{name(pid)} goals {goals.get(pid, 0)} vs saved {saved_g.get(pid, 0)}")
    for pid in set(assists) | set(saved_a):
        if assists.get(pid, 0) != saved_a.get(pid, 0):
            diffs.append(f"{name(pid)} assists {assists.get(pid, 0)} vs saved {saved_a.get(pid, 0)}")
    if diffs:
        return None, "doesn't match saved stats: " + "; ".join(sorted(diffs))
    return rows, None


def sql_for(accepted):
    lines = [
        "-- Goal-by-goal partnerships backdated from the WhatsApp chat.",
        f"-- Generated {dt.datetime.now():%Y-%m-%d %H:%M} by backfill_goal_partnerships.py.",
        "-- Only games whose goals and every player's goal/assist totals matched",
        "-- what was already saved. Skips any game that has a goal list by now.",
        "begin;",
    ]
    for fx, rows in accepted:
        vals = ",\n  ".join(
            "({f}, {p}, {s}, {a}, {o})".format(
                f=f"'{fx['id']}'::uuid", p=r["position"],
                s=f"'{r['scorer']}'::uuid" if r["scorer"] else "null::uuid",
                a=f"'{r['assist']}'::uuid" if r["assist"] else "null::uuid",
                o="true" if r["own_goal"] else "false",
            ) for r in rows
        )
        lines.append(
            f"\n-- {fx['date']} v {fx.get('opponent') or 'unknown'} ({fx['goals_for']}-{fx['goals_against']})\n"
            "insert into fixture_goals (fixture_id, position, scorer_player_id, assist_player_id, own_goal)\n"
            f"select * from (values\n  {vals}\n) as v(fixture_id, position, scorer_player_id, assist_player_id, own_goal)\n"
            f"where not exists (select 1 from fixture_goals g where g.fixture_id = '{fx['id']}'::uuid);"
        )
    lines.append("\ncommit;")
    return "\n".join(lines)


# --- Main ---------------------------------------------------------------------------------


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--chat", required=True, help="the WhatsApp export (.txt)")
    ap.add_argument("--token", default=os.environ.get("SUPABASE_JWT"), help="your access token (or set SUPABASE_JWT)")
    ap.add_argument("--team", default="GCOBAFC", help="team name in the app")
    ap.add_argument("--dry-run", action="store_true", help="match games only; don't call the function")
    args = ap.parse_args()
    # Copying from a chat app or notes often wraps the token in curly quotes
    # or adds a space; a token is only letters, digits, '.', '-' and '_'.
    args.token = (args.token or "").strip().strip("'\"\u2018\u2019\u201c\u201d ").strip()
    if args.token.lower().startswith("bearer "):
        args.token = args.token[7:].strip()
    if not args.token:
        sys.exit("Pass --token (see the top of this file for where to find it).")
    if not re.fullmatch(r"[A-Za-z0-9._-]+", args.token):
        sys.exit("That token has characters a token can't contain. Copy access_token again and paste it with no quotes around it.")
    args.chat = args.chat.strip().strip("'\"\u2018\u2019\u201c\u201d")

    os.makedirs(OUT_DIR, exist_ok=True)
    cache = json.load(open(CACHE_PATH)) if os.path.exists(CACHE_PATH) else {}
    name_map = json.load(open(NAME_MAP_PATH)) if os.path.exists(NAME_MAP_PATH) else {}

    api = Api(args.token, anon_key())
    try:
        teams = api.get("teams", {"select": "id,name", "name": f"eq.{args.team}"})
    except urllib.error.HTTPError as e:
        sys.exit(f"Supabase said {e.code}. If it's 401 the token has expired: copy a fresh one.")
    if not teams:
        sys.exit(f'No team called "{args.team}" that you\'re a member of.')
    team_id = teams[0]["id"]

    fixtures = api.get("fixtures", {"select": "id,date,opponent,goals_for,goals_against", "team_id": f"eq.{team_id}", "order": "date"})
    players = player_index(api.get("players", {"select": "*", "team_id": f"eq.{team_id}"}))
    played = [f for f in fixtures if f.get("goals_for")]
    ids = [f["id"] for f in played]
    apps, goals = [], []
    for i in range(0, len(ids), 80):
        chunk = "(" + ",".join(ids[i:i + 80]) + ")"
        apps += api.get("fixture_appearances", {"select": "fixture_id,player_id,goals,assists", "fixture_id": f"in.{chunk}"})
        goals += api.get("fixture_goals", {"select": "fixture_id", "fixture_id": f"in.{chunk}"})
    has_goals = {g["fixture_id"] for g in goals}
    apps_by = {}
    for a in apps:
        apps_by.setdefault(a["fixture_id"], []).append(a)

    sections = split_into_games(read_messages(args.chat))
    todo, skipped = [], []
    for f in played:
        if f["id"] in has_goals:
            continue  # already has a goal list
        if not any((a.get("assists") or 0) for a in apps_by.get(f["id"], [])):
            skipped.append((f, "no assists recorded, so there are no partnerships to add"))
            continue
        s = section_for(f, sections)
        if not s:
            skipped.append((f, "no chat section around this date"))
            continue
        todo.append((f, s))

    print(f"{len(sections)} games in the chat, {len(played)} played fixtures with goals, "
          f"{len(has_goals)} already have goal lists, {len(todo)} to read.")
    if args.dry_run:
        for f, s in todo:
            print(f"  {f['date']} v {f.get('opponent')}: chat section from {s['start']} ({len(s['text'].splitlines())} lines)")
        return

    def fetch(item):
        f, s = item
        # Same chat text, same answer: keyed by content so re-runs are free.
        key = f["date"] + "|" + hashlib.sha1(s["text"].encode()).hexdigest()[:16]
        if key in cache:
            return f, cache[key], None
        try:
            return f, api.extract(s["text"]), key
        except urllib.error.HTTPError as e:
            return f, {"error": f"function answered {e.code}: {e.read()[:200]!r}"}, None
        except Exception as e:  # noqa: BLE001 - report and carry on
            return f, {"error": str(e)}, None

    accepted = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        for n, (f, extracted, key) in enumerate(pool.map(fetch, todo), start=1):
            print(f"  [{n}/{len(todo)}] {f['date']} v {f.get('opponent')}", flush=True)
            if key:
                cache[key] = extracted
                json.dump(cache, open(CACHE_PATH, "w"), indent=1)
            if extracted.get("error"):
                skipped.append((f, extracted["error"]))
                continue
            rows, problem = check(f, extracted, apps_by.get(f["id"], []), players, name_map)
            if problem:
                skipped.append((f, problem))
            else:
                accepted.append((f, rows))

    with open(os.path.join(OUT_DIR, "goal_partnerships.sql"), "w") as out:
        out.write(sql_for(accepted))
    name = lambda pid: players.get(pid, {}).get("name", "?")
    games = lambda n: f"{n} game{'' if n == 1 else 's'}"
    report = [f"# Goal partnerships from the chat\n", f"**{games(len(accepted))} ready** in goal_partnerships.sql, **{len(skipped)} skipped**.\n", "## Ready\n"]
    for f, rows in accepted:
        pairs = ", ".join(
            "OG" if r["own_goal"] else f"{name(r['scorer'])}" + (f" (assist {name(r['assist'])})" if r["assist"] else "")
            for r in rows
        )
        report.append(f"- {f['date']} v {f.get('opponent') or '?'} {f['goals_for']}-{f['goals_against']}: {pairs}")
    report.append("\n## Skipped\n")
    for f, why in sorted(skipped, key=lambda x: x[0]["date"]):
        report.append(f"- {f['date']} v {f.get('opponent') or '?'}: {why}")
    with open(os.path.join(OUT_DIR, "goal_partnerships.md"), "w") as out:
        out.write("\n".join(report) + "\n")
    print(f"\n{games(len(accepted))} ready, {len(skipped)} skipped. See supabase/scripts/out/goal_partnerships.md")


if __name__ == "__main__":
    main()
