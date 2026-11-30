"""Parse the captain's GCOBAFC workbook into games + season totals (JSON).

Only reads the season tabs ('XIs Squad' = 23/24, 'Old Boys YY-ZZ'); any
other tab (e.g. contacts) is ignored.
"""
import json, re, sys
import openpyxl
from openpyxl.utils import column_index_from_string as col_idx, get_column_letter as col_letter

HEADER = re.compile(r"^(?P<opp>.+?)\s+(?P<a>\d+)\s*-\s*(?P<b>\d+)(?P<tail>.*)$")
SCORE = re.compile(r"^\s*(\d+)\s*-\s*(\d+)\s*$")
GOAL = re.compile(r"^(?P<who>[A-Za-z][A-Za-z .'\-]*?)\s*(?:\((?P<extra>[^)]*)\))?\s*$")

def s(v):
    return v.strip() if isinstance(v, str) else v

def competition(text):
    t = text.upper()
    if "FINAL" in t and "CUP" in t: return "cup"
    return "cup" if "CUP" in t else "league"

def parse_goal(line):
    m = GOAL.match(line)
    if not m: return None
    who, extra = m["who"].strip(), (m["extra"] or "").strip()
    g = {"scorer": who, "assister": None, "pen": False, "og": who.upper() == "OG"}
    if extra.upper() == "P": g["pen"] = True
    elif extra: g["assister"] = extra
    if g["og"]: g["scorer"] = None
    return g

def split_names(v):
    """'Wilson/Thompson' -> both; 'Everyone' -> []; drops the reason after ' - ' or '('."""
    if not v: return [], None
    v = str(v).strip()
    reason = None
    m = re.match(r"^(.*?)(?:\s+-\s*|-\s+|\s*–\s*|\s*\()(.*)$", v)
    names_part = v
    if m and m.group(1):
        names_part, reason = m.group(1), m.group(2).rstrip(")").strip() or None
    if names_part.strip().lower() == "everyone": return [], reason
    return [n.strip() for n in names_part.split("/") if n.strip()], reason

def totals_block(ws, top_row, name_col, season):
    """Rows under a 'Apps Goals Assists MOTM DOTD' header until a blank name."""
    c = col_idx(name_col)
    out = {}
    r = top_row + 1
    while True:
        name = s(ws.cell(r, c).value)
        if not name or not isinstance(name, str): break
        vals = [ws.cell(r, c + k).value for k in range(1, 6)]
        if all(isinstance(v, (int, float)) for v in vals):
            out[name] = dict(zip(["apps", "goals", "assists", "motm", "dotd"], [int(v) for v in vals]))
        r += 1
    return out

def parse_old_boys(ws, season):
    games, cur = [], None
    max_r = ws.max_row
    for r in range(1, max_r + 1):
        a = s(ws.cell(r, 1).value)
        m = HEADER.match(a) if isinstance(a, str) else None
        if m:
            cur = {"season": season, "sheet": ws.title, "row": r, "header": a,
                   "opponent": m["opp"].strip(), "gf": int(m["a"]), "ga": int(m["b"]),
                   "competition": competition(a), "goals": [], "motm": [], "dotd": [],
                   "motm_raw": None, "dotd_raw": None, "dotd_reason": None}
            games.append(cur)
        # MOTM/DOTD label anywhere in columns B..F, value in the next column
        # (the header row itself can carry them)
        for c in range(2, 7):
            lab = s(ws.cell(r, c).value)
            if isinstance(lab, str) and lab.upper() in ("MOTM", "DOTD") and cur is not None:
                raw = s(ws.cell(r, c + 1).value)
                names, reason = split_names(raw)
                cur[lab.lower()] = names
                cur[lab.lower() + "_raw"] = raw
                if lab.upper() == "DOTD": cur["dotd_reason"] = reason
        if m or not isinstance(a, str): continue
        if cur is None or r > cur["row"] + 25: continue
        if games and r <= games[-1]["row"] + 25:
            g = parse_goal(a)
            if g and len(cur["goals"]) < cur["gf"] + 3:
                cur["goals"].append(g)
    # a season tab's game list ends where the trailing summary list starts:
    # drop "goals" beyond the score (the stray name lists at the bottom)
    for g in games:
        if len(g["goals"]) > g["gf"]:
            g["extra_lines"] = [x["scorer"] for x in g["goals"][g["gf"]:]]
            g["goals"] = g["goals"][:g["gf"]]
    return games

def parse_2324(ws):
    season = "23/24"
    # DOTD list: column O opponent, next row "score" in O + DOTD name in P + reason in Q
    dotd_games = []
    r = 34
    while r <= 95:
        o = s(ws[f"O{r}"].value)
        nxt = s(ws[f"O{r+1}"].value)
        if isinstance(o, str) and not SCORE.match(o) and isinstance(nxt, str) and SCORE.match(nxt):
            gf, ga = map(int, SCORE.match(nxt).groups())
            name = s(ws[f"P{r+1}"].value)
            dotd_games.append({"opponent": o, "gf": gf, "ga": ga, "competition": competition(o),
                               "dotd": [name] if name else [], "dotd_raw": name,
                               "dotd_reason": s(ws[f"Q{r+1}"].value), "row": r})
            r += 2; continue
        r += 1
    # Scorer lists: two columns (H/I and O/P), header "Opponent" + score in next column
    scorer_games = []
    for nc, sc in (("H", "I"), ("O", "P")):
        for r in range(95, 170):
            opp, sco = s(ws[f"{nc}{r}"].value), s(ws[f"{sc}{r}"].value)
            if isinstance(opp, str) and isinstance(sco, str) and SCORE.match(sco):
                gf, ga = map(int, SCORE.match(sco).groups())
                goals = []
                rr = r + 1
                while rr < r + 20:
                    v = s(ws[f"{nc}{rr}"].value)
                    nxt_score = s(ws[f"{sc}{rr}"].value)
                    if isinstance(nxt_score, str) and SCORE.match(nxt_score): break  # next game's header
                    if not isinstance(v, str):
                        # gaps are allowed, but two blank rows end the list
                        if not isinstance(s(ws[f"{nc}{rr+1}"].value), str): break
                        rr += 1; continue
                    if v in ("Old Tiffians (A)",): break
                    g = parse_goal(v)
                    if g: goals.append(g)
                    rr += 1
                scorer_games.append({"opponent": opp, "gf": gf, "ga": ga, "goals": goals, "col": nc, "row": r})
            elif isinstance(opp, str) and r in (125,) and nc == "H":
                scorer_games.append({"opponent": opp, "gf": None, "ga": None, "goals": [], "col": nc, "row": r})
    totals = totals_block(ws, 36, "H", season)
    return dotd_games, scorer_games, totals

def main(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    out = {"seasons": {}}
    for ws in wb.worksheets:
        m = re.match(r"Old Boys (\d\d)-(\d\d)", ws.title)
        if m:
            season = f"{m[1]}/{m[2]}"
            games = parse_old_boys(ws, season)
            out["seasons"][season] = {"games": games, "totals": totals_block(ws, 1, "A", season)}
        elif ws.title == "XIs Squad":
            dotd_games, scorer_games, totals = parse_2324(ws)
            out["seasons"]["23/24"] = {"dotd_games": dotd_games, "scorer_games": scorer_games, "totals": totals}
            # team record per season, from the summary block
            rec = {}
            for r in range(19, 27, 2):
                lab = s(ws[f"U{r}"].value)
                if isinstance(lab, str) and re.match(r"\d\d/\d\d", lab):
                    vals = [ws[f"{c}{r+1}"].value for c in "VWXYZ"] + [ws[f"AA{r+1}"].value]
                    rec[lab] = dict(zip(["played", "won", "drawn", "lost", "gf", "ga"], [int(v) for v in vals]))
            out["records"] = rec
    json.dump(out, sys.stdout, indent=1)

if __name__ == "__main__":
    main(sys.argv[1])
