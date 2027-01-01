// Sync from the club's stats spreadsheet (Jack's Google Sheet).
//
// Jack keeps the season's games in a Google Sheet: a totals table at the top,
// then one block per game ("Witan (A) 3-0", then "Scorer (Assister)" lines,
// with MOTM / DOTD in columns D and E). He publishes that tab as CSV
// (File → Share → Publish to web), and the link is kept on the team
// (teams.stats_sheet_url, set by hand in the SQL Editor).
//
// The sheet is the source of truth for who scored, who assisted, MOTM,
// DOTD, and the season's MOTM/DOTD vote totals (player_season_votes). This screen reads it, pairs each of Jack's games with the app's game
// (same season, same score, same opponent), and shows what would change.
// Nothing is written until "Apply". Squads, cards, votes, line-ups and
// photos are left alone. The sheet has no dates, so a game the app doesn't
// have yet is listed, never created.
//
// Runs in the browser: Google sends published CSVs with open CORS headers,
// and team members can already write results, so no Edge Function is needed.
// Same pairing rules as supabase/scripts/captain_sheet (the one-off backfill).
// Functions are prefixed `ss`.

let ssState = null;   // { teamId, status, message, plan, choices, newNames }
let ssWired = false;

// Jack's spellings → the app player's display name, for names the app can't
// work out from a player's name or aliases (mostly surnames for players
// saved under a first name). From captain_sheet/names.py, with the 26/27
// meanings. Every name matched this way is saved as an alias on Apply, so
// after the first sync the app knows them without this list.
const SS_NAME_HINTS = {
  "luff": "Jake Luff", "kaye": "Chris Kaye", "kirchner": "Jack Kirchner", "kirch": "Jack Kirchner",
  "bradly": "Matt Bradly", "shepherd": "Harry Shepherd", "shep": "Harry Shepherd",
  "f daintith": "Freddie Daintith", "freddie": "Freddie Daintith", "daintith": "Freddie Daintith",
  "j daintith": "Jimmy Daintith", "jimmy": "Jimmy Daintith",
  "maccoughlan": "John MacCoughlan", "ray": "Will Ray", "perry": "David Perry",
  "cooper-rendu": "Fred Cooper-Rendu", "fcr": "Fred Cooper-Rendu", "fred": "Fred Cooper-Rendu",
  "copsey": "Ewan Copsey", "bullman": "Andrew Bullman", "andrew": "Andrew Bullman",
  "whear": "George Whear", "nightingale": "Sam Nightingale", "holley": "Oliver Holley", "cuin": "Jamie Cuin",
  "gray": "Ross Gray", "macnaughton": "Euan McNaughton", "mcnaughton": "Euan McNaughton", "euan": "Euan McNaughton",
  "clacy": "Robbie", "brodrick-clacy": "Robbie", "mussert": "Luke Mussert", "evenden": "Bradley Evenden",
  "graham": "Louis Graham", "begg": "Callum Begg", "lavelle": "Ed Lavelle", "mcdonald": "Andrew McDonald",
  "gosnold": "Ollie Gosnold", "ollie": "Ollie Gosnold", "reid": "Tardelli-Reid",
  "thompson": "Charlie", "broadbridge": "Tom", "wilson": "Dan", "jenkins": "Ross", "legg": "Rafe",
  "cooper": "Adam", "parr": "Sammy", "date": "Mihir", "mckay": "Aidan", "hayes": "Finn", "breedon": "Harry Brendon"
};

// --- Reading the sheet -------------------------------------------------------

// Plain CSV: quoted cells may hold commas, quotes ("") and line breaks.
function ssParseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// "Wilson/Thompson" → both; "Clacy - shorts, self sub" → Clacy (the reason
// after " - " or "(" is dropped); "Everyone" → nobody.
function ssSplitNames(value) {
  let v = String(value || "").trim();
  if (!v) return [];
  const m = v.match(/^(.*?)(?:\s+-\s*|-\s+|\s*–\s*|\s*\()(.*)$/);
  if (m && m[1]) v = m[1];
  if (/^everyone$/i.test(v.trim())) return [];
  return v.split(/\s*[\/&]\s*/).map(s => s.trim()).filter(Boolean);
}

// The season's vote totals ("noms") from the table at the top of the tab:
// the header row has "MOTM noms" and "DOTD noms" columns, then one row per
// player until the first blank row. Jack counts votes per game but only
// keeps the season totals, so that's all the sheet can give. Players with
// no votes are left out (no need to place names that add nothing).
// Returns [{ name, motm, dotd }], or null if the columns aren't there.
function ssParseVotes(rows) {
  const cell = (r, i) => String(r[i] ?? "").trim();
  const head = rows.findIndex(r => r.some(c => /^motm noms$/i.test(String(c).trim())));
  if (head === -1) return null;
  const mCol = rows[head].findIndex(c => /^motm noms$/i.test(String(c).trim()));
  const dCol = rows[head].findIndex(c => /^dotd noms$/i.test(String(c).trim()));
  if (dCol === -1) return null;
  const out = [];
  for (let i = head + 1; i < rows.length && cell(rows[i], 0); i++) {
    const motm = Number(cell(rows[i], mCol)) || 0, dotd = Number(cell(rows[i], dCol)) || 0;
    if (motm || dotd) out.push({ name: cell(rows[i], 0), motm, dotd });
  }
  return out;
}

// Jack's tab → { seasonStart, games: [{ header, opponent, gf, ga, goals, motm, dotd }] }.
// A header with a score starts a game. A header with no score is a game not
// played yet (Jack sketches its line-up underneath), so everything until the
// next scored header is skipped. The attendance grid at the bottom (a row of
// dates like "19-Sep") ends the games.
function ssParseSheet(rows) {
  const cell = (r, i) => String(r[i] ?? "").trim();
  const restEmpty = (r) => r.slice(1).every(c => !String(c).trim());
  const season = cell(rows[0] || [], 0).match(/^(\d{2})\s*\/\s*(\d{2})$/);
  const seasonStart = season ? 2000 + Number(season[1]) : seasonStartYear(todayISODate());

  const games = [];
  let cur = null;
  for (const r of rows) {
    const a = cell(r, 0);
    if (!a && /^\d{1,2}-[A-Za-z]{3}$/.test(cell(r, 1))) break;
    const header = a.match(/^(.+?)\s+(\d+)\s*-\s*(\d+)\b(.*)$/);
    if (header && restEmpty(r)) {
      cur = { header: a, opponent: header[1].trim(), gf: Number(header[2]), ga: Number(header[3]), goals: [], motm: null, dotd: null };
      games.push(cur);
      continue;
    }
    if (a && /\((h|a)\)/i.test(a) && restEmpty(r)) { cur = null; continue; }
    if (!cur) continue;

    if (a) {
      const g = a.match(/^(.+?)\s*(?:\(([^)]*)\))?\s*$/);
      if (g) {
        const who = g[1].trim(), extra = (g[2] || "").trim();
        const og = who.toUpperCase() === "OG";
        cur.goals.push({ scorer: og ? null : who, assister: !og && extra && extra.toUpperCase() !== "P" ? extra : null, og });
      }
    }
    const tag = cell(r, 3).toUpperCase();
    if (tag === "MOTM") cur.motm = ssSplitNames(cell(r, 4));
    if (tag === "DOTD") cur.dotd = ssSplitNames(cell(r, 4));
  }
  return { seasonStart, games };
}

// Opponent key, as the backfill: lower case, without "Old", venue, cup and
// team-number words, first three letters ("Old Pauline 3rd (H)" and
// "Old Paulines" are both "pau").
function ssOppKey(text) {
  return String(text || "").toLowerCase()
    .replace(/\b(old|the|cup|final|fc|afc|\d+(st|nd|rd|th))\b|\((h|a|cup|cup final)\)/g, "")
    .replace(/[^a-z]/g, "")
    .slice(0, 3);
}

// --- Working out the changes ---------------------------------------------------

// Who a name in Jack's sheet is: an exact name or saved alias first, then
// the hint list, then a lone surname match. Anything else waits for a choice.
function ssResolveName(raw, players) {
  const squad = players.map(p => ({ playerId: p.id, name: p.display_name }));
  const aliasesById = new Map(players.map(p => [p.id, p.aliases || []]));
  const m = matchSquadName(raw, squad, aliasesById);
  if (m.sure && m.viaAlias) return { id: m.candidates[0].playerId, learn: false };
  const hint = SS_NAME_HINTS[normaliseForSquadMatch(raw)];
  const hinted = hint && players.find(p => normaliseForSquadMatch(p.display_name) === normaliseForSquadMatch(hint));
  if (hinted) return { id: hinted.id, learn: true };
  if (m.sure) return { id: m.candidates[0].playerId, learn: true };
  return { id: null, candidates: m.candidates.map(c => c.playerId) };
}

async function ssBuildPlan(team) {
  if (!team.stats_sheet_url) throw new Error("This team has no stats sheet link yet.");
  const res = await fetch(team.stats_sheet_url, { cache: "no-store" });
  if (!res.ok) throw new Error(`The sheet didn't load (${res.status}). Is it still published?`);
  const rows = ssParseCsv(await res.text());
  const sheet = ssParseSheet(rows);
  const votes = ssParseVotes(rows);
  if (!sheet.games.length) throw new Error("No games found in the sheet. Has the layout changed?");

  const { data: players, error: playersError } = await supabaseClient
    .from("players").select("id, display_name, aliases").eq("team_id", team.id);
  if (playersError) throw new Error("Couldn't load the squad.");

  // Pair games: same season, score and opponent key, in order.
  const appGames = team.fixtures
    .filter(f => f.goals_for !== null && f.goals_for !== undefined && seasonStartYear(f.date) === sheet.seasonStart)
    .slice().sort((x, y) => x.date.localeCompare(y.date) || String(x.id).localeCompare(String(y.id)));
  const pool = new Map();
  appGames.forEach(f => {
    const k = `${ssOppKey(f.opponent)}|${f.goals_for}|${f.goals_against}`;
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k).push(f);
  });
  const pairs = sheet.games.map(g => ({ g, f: (pool.get(`${ssOppKey(g.opponent)}|${g.gf}|${g.ga}`) || []).shift() || null }));
  const matchedIds = new Set(pairs.filter(p => p.f).map(p => p.f.id));

  // Fresh rows for the matched games, so the comparison is against what's
  // saved now, not what the team view loaded earlier.
  const ids = [...matchedIds];
  const [appsRes, goalsRes, votesRes] = await Promise.all([
    selectWhereIn("fixture_appearances", "*", "fixture_id", ids),
    selectWhereIn("fixture_goals", "*", "fixture_id", ids),
    supabaseClient.from("player_season_votes").select("*").eq("team_id", team.id).eq("season_start", sheet.seasonStart)
  ]);
  if (appsRes.error || goalsRes.error) throw new Error("Couldn't load the app's games to compare.");
  if (votesRes.error) console.error("Failed to load season votes:", votesRes.error);

  const names = new Map();   // raw → resolution
  const nameOf = (raw) => {
    if (raw && !names.has(raw)) names.set(raw, ssResolveName(raw, players));
  };
  pairs.forEach(({ g }) => {
    g.goals.forEach(x => { nameOf(x.scorer); nameOf(x.assister); });
    (g.motm || []).forEach(nameOf);
    (g.dotd || []).forEach(nameOf);
  });
  (votes || []).forEach(v => nameOf(v.name));

  // Jack's vote totals cover his games, so they count up to the latest of
  // those the app has. The Awards tab adds per-game votes from app games
  // after that date (results entered before Jack has caught up).
  const coveredDates = pairs.filter(p => p.f).map(p => p.f.date).sort();

  return {
    seasonStart: sheet.seasonStart,
    players,
    names,
    pairs,
    appsByFixture: groupRows(appsRes.data, "fixture_id"),
    goalsByFixture: groupRows(goalsRes.data, "fixture_id"),
    votes,
    votesUpTo: coveredDates[coveredDates.length - 1] || null,
    savedVotes: votesRes.error ? [] : votesRes.data || [],
    appOnly: appGames.filter(f => !matchedIds.has(f.id))
  };
}

function groupRows(rows, key) {
  const map = new Map();
  (rows || []).forEach(r => { if (!map.has(r[key])) map.set(r[key], []); map.get(r[key]).push(r); });
  return map;
}

// The player id a sheet name stands for, after any choice made on screen.
// null = unknown (the goal stays unattributed, the award is dropped).
function ssIdFor(raw) {
  if (!raw) return null;
  const choice = ssState.choices[raw];
  if (choice === "__skip") return null;
  if (choice && choice !== "__new") return choice;
  if (choice === "__new") return `new:${raw}`;
  return ssState.plan.names.get(raw)?.id || null;
}

function ssUnresolved() {
  return [...ssState.plan.names.entries()].filter(([raw, r]) => !r.id && !ssState.choices[raw]).map(([raw]) => raw);
}

// What the game should look like per Jack, as ids.
function ssTarget(g) {
  const listed = g.goals.slice(0, g.gf);
  const goals = [];
  for (let i = 0; i < g.gf; i++) {
    const x = listed[i];
    const scorer = x && !x.og ? ssIdFor(x.scorer) : null;
    let assist = x && !x.og ? ssIdFor(x.assister) : null;
    if (assist === scorer) assist = null;
    goals.push({ scorer, assist, og: !!x?.og });
  }
  const ids = (list) => list === null ? null : [...new Set(list.map(ssIdFor).filter(Boolean))];
  return { goals, motm: ids(g.motm), dotd: ids(g.dotd) };
}

// Human-readable differences between the app's game and Jack's, or [].
function ssDiffs(pair) {
  const { g, f } = pair;
  const plan = ssState.plan;
  const t = ssTarget(g);
  const apps = plan.appsByFixture.get(f.id) || [];
  const name = (id) => id && id.startsWith("new:") ? id.slice(4) : tvPlayerName(id);
  const goalText = (list) => list.map(x => x.og ? "OG" : x.scorer ? `${name(x.scorer)}${x.assist ? ` (${name(x.assist)})` : ""}` : "unknown").sort().join(", ") || "none";
  const out = [];

  const appGoals = (plan.goalsByFixture.get(f.id) || [])
    .map(x => ({ scorer: x.scorer_player_id, assist: x.own_goal ? null : x.assist_player_id, og: !!x.own_goal }));
  // Also catch per-player totals that disagree (results entered as totals
  // without a goal-by-goal list).
  const count = (key) => {
    const m = new Map();
    t.goals.forEach(x => { if (x[key]) m.set(x[key], (m.get(x[key]) || 0) + 1); });
    return m;
  };
  const wantGoals = count("scorer"), wantAssists = count("assist");
  const totalsDiffer = apps.some(a => (a.goals || 0) !== (wantGoals.get(a.player_id) || 0) || (a.assists || 0) !== (wantAssists.get(a.player_id) || 0)) ||
    [...wantGoals.keys(), ...wantAssists.keys()].some(id => !apps.some(a => a.player_id === id && a.played !== false));
  if (goalText(appGoals) !== goalText(t.goals) || totalsDiffer) {
    out.push(`Goals: ${goalText(t.goals)}${appGoals.length ? ` (app had ${goalText(appGoals)})` : ""}`);
  }

  [["motm", "is_motm", "MOTM"], ["dotd", "is_dotd", "DOTD"]].forEach(([k, col, label]) => {
    if (t[k] === null) return;
    const had = apps.filter(a => a[col]).map(a => a.player_id);
    const same = had.length === t[k].length && had.every(id => t[k].includes(id));
    if (!same) out.push(`${label}: ${t[k].map(name).join(" & ") || "none"}${had.length ? ` (app had ${had.map(name).join(" & ")})` : ""}`);
  });
  return out;
}

// Season vote totals as they'd be saved: player id → { motm, dotd }. Two
// sheet names for one player are added together.
function ssTargetVotes() {
  const out = new Map();
  (ssState.plan.votes || []).forEach(v => {
    const id = ssIdFor(v.name);
    if (!id) return;
    const t = out.get(id) || { motm: 0, dotd: 0 };
    t.motm += v.motm; t.dotd += v.dotd;
    out.set(id, t);
  });
  return out;
}

// What changes in the season's vote totals, as lines, or [] if nothing.
function ssVoteDiffs() {
  const plan = ssState.plan;
  if (!plan.votes) return [];
  const want = ssTargetVotes();
  const had = new Map(plan.savedVotes.map(v => [v.player_id, v]));
  const name = (id) => id.startsWith("new:") ? id.slice(4) : tvPlayerName(id);
  const lines = [];
  new Set([...want.keys(), ...had.keys()]).forEach(id => {
    const w = want.get(id) || { motm: 0, dotd: 0 };
    const h = had.get(id);
    const hm = h?.motm_votes || 0, hd = h?.dotd_votes || 0;
    if (w.motm === hm && w.dotd === hd) return;
    const part = (label, a, b) => a === b ? "" : `${label} ${a}→${b}`;
    lines.push(`${name(id)}: ${[part("MOTM", hm, w.motm), part("DOTD", hd, w.dotd)].filter(Boolean).join(", ")}`);
  });
  lines.sort((a, b) => a.localeCompare(b));
  // Same totals but now covering more games: the date still needs saving,
  // or the Awards tab would count those games' app votes on top.
  const savedUpTo = plan.savedVotes[0]?.votes_up_to || null;
  if (!lines.length && want.size && savedUpTo !== plan.votesUpTo) {
    lines.push(`Totals now cover games up to ${plan.votesUpTo ? formatFixtureDate(plan.votesUpTo) : "the end of the season"}`);
  }
  return lines;
}

// --- Writing ---------------------------------------------------------------------

async function ssApply(team) {
  const plan = ssState.plan;

  // 1. New players, created once, with Jack's spelling kept as an alias.
  const newRaws = Object.entries(ssState.choices).filter(([, c]) => c === "__new").map(([raw]) => raw);
  const newIds = new Map();
  if (newRaws.length) {
    const rows = newRaws.map(raw => {
      const display = (ssState.newNames[raw] || raw).trim().replace(/\s+/g, " ");
      return { team_id: team.id, display_name: display, aliases: normaliseForSquadMatch(display) === normaliseForSquadMatch(raw) ? [] : [raw] };
    });
    const { data, error } = await supabaseClient.from("players").insert(rows).select("id");
    if (error) throw new Error("Couldn't add the new players.");
    newRaws.forEach((raw, i) => newIds.set(`new:${raw}`, data[i].id));
  }
  const real = (id) => (id && id.startsWith("new:") ? newIds.get(id) : id) || null;

  // 2. Each game that differs: goal list replaced, appearances upserted.
  let updated = 0;
  const failed = [];
  for (const pair of plan.pairs) {
    if (!pair.f || !ssDiffs(pair).length) continue;
    const { f } = pair;
    const t = ssTarget(pair.g);
    const goals = t.goals.map(x => ({ scorer: real(x.scorer), assist: real(x.assist), og: x.og }));
    const motm = t.motm && t.motm.map(real), dotd = t.dotd && t.dotd.map(real);
    // Jack's sheet doesn't say how goals were scored, so what's been written
    // here moves to the same person's next goal in the new list.
    const described = (plan.goalsByFixture.get(f.id) || []).filter(g => g.description).sort((a, b) => a.position - b.position);
    const hasDescriptions = (plan.goalsByFixture.get(f.id) || []).some(g => "description" in g);
    const how = goals.map(x => {
      const i = described.findIndex(g => (x.og ? g.own_goal : !g.own_goal && g.scorer_player_id === x.scorer));
      return i < 0 ? null : described.splice(i, 1)[0].description;
    });
    try {
      const { error: clearError } = await supabaseClient.from("fixture_goals").delete().eq("fixture_id", f.id);
      if (clearError) throw clearError;
      if (goals.length) {
        const { error } = await supabaseClient.from("fixture_goals").insert(goals.map((x, i) => ({
          fixture_id: f.id, position: i + 1, scorer_player_id: x.scorer, assist_player_id: x.assist, own_goal: x.og,
          ...(hasDescriptions ? { description: how[i] } : {})
        })));
        if (error) throw error;
      }

      // Every row gets the same columns: an upsert fills a column some rows
      // leave out with null, which would wipe `played`.
      const existing = new Map((plan.appsByFixture.get(f.id) || []).map(a => [a.player_id, a]));
      const played = new Set([...goals.flatMap(x => [x.scorer, x.assist]), ...(motm || [])].filter(Boolean));
      const everyone = new Set([...existing.keys(), ...played, ...(dotd || [])]);
      const rows = [...everyone].map(pid => {
        const was = existing.get(pid);
        return {
          fixture_id: f.id,
          player_id: pid,
          played: played.has(pid) ? true : was ? was.played !== false : false,
          goals: goals.filter(x => x.scorer === pid).length,
          assists: goals.filter(x => x.assist === pid).length,
          is_motm: motm ? motm.includes(pid) : !!was?.is_motm,
          is_dotd: dotd ? dotd.includes(pid) : !!was?.is_dotd
        };
      });
      const { error: appsError } = await supabaseClient.from("fixture_appearances").upsert(rows, { onConflict: "fixture_id,player_id" });
      if (appsError) throw appsError;
      updated++;
    } catch (err) {
      console.error("Sheet sync failed for", f.id, err);
      failed.push(`${f.opponent || "Unknown"} ${f.goals_for}–${f.goals_against}`);
    }
  }

  // 3. The season's vote totals, replaced whole: Jack's table is the full
  // list, so anyone missing from it has no votes.
  let votesSaved = false;
  if (plan.votes && ssVoteDiffs().length) {
    const rows = [...ssTargetVotes()].map(([id, t]) => ({
      team_id: team.id, season_start: plan.seasonStart, player_id: real(id),
      motm_votes: t.motm, dotd_votes: t.dotd, votes_up_to: plan.votesUpTo
    })).filter(r => r.player_id);
    const { error: clearError } = await supabaseClient.from("player_season_votes").delete()
      .eq("team_id", team.id).eq("season_start", plan.seasonStart);
    const { error } = clearError ? { error: clearError } : rows.length
      ? await supabaseClient.from("player_season_votes").insert(rows)
      : { error: null };
    if (error) {
      console.error("Failed to save season votes:", error);
      failed.push("the vote totals");
    } else votesSaved = true;
  }

  // 4. Teach the app the names matched by hint, surname or by hand, so the
  // next sync (and pasted squads) recognise them straight away. Not saving
  // one only means it's worked out again next time.
  const learn = new Map(); // player id → [raw]
  plan.names.forEach((r, raw) => {
    const choice = ssState.choices[raw];
    const id = choice && !choice.startsWith("__") ? choice : r.learn ? r.id : null;
    if (id) learn.set(id, [...(learn.get(id) || []), raw]);
  });
  for (const [id, raws] of learn) {
    const p = plan.players.find(x => x.id === id);
    if (!p) continue;
    const extra = raws.filter(raw => normaliseForSquadMatch(raw) !== normaliseForSquadMatch(p.display_name) &&
      !(p.aliases || []).some(a => normaliseForSquadMatch(a) === normaliseForSquadMatch(raw)));
    if (!extra.length) continue;
    const { error } = await supabaseClient.from("players").update({ aliases: [...(p.aliases || []), ...extra] }).eq("id", id);
    if (error) console.error("Failed to save alias:", error);
  }

  return { updated, failed, newPlayers: newRaws.length, votesSaved };
}

// --- Screen ------------------------------------------------------------------------

function ssPageHtml(team) {
  const back = `<button type="button" class="team-link" data-team-nav="back">← Back</button>`;
  const intro = `<h3 class="sync-title">Sync from Jack's sheet</h3>`;
  if (!team.stats_sheet_url) {
    return `${back}${intro}<div class="card"><p class="empty-state" style="padding:8px;">No sheet linked to this team yet.</p></div>`;
  }
  const s = ssState && ssState.teamId === team.id ? ssState : null;
  if (!s || s.status === "idle" || s.status === "error") {
    return `${back}${intro}
      <div class="card">
        <p class="team-muted">Reads the season's games from Jack's sheet and shows what would change here: scorers, assists, MOTM and DOTD. Nothing is saved until you apply it.</p>
        ${s?.status === "error" ? `<p class="sync-error">${escapeHtml(s.message)}</p>` : ""}
        <button type="button" class="btn" data-sync-action="check" style="margin-top:12px;">Check the sheet</button>
      </div>`;
  }
  if (s.status === "loading" || s.status === "applying") {
    return `${back}${intro}<div class="card"><p class="team-muted">${s.status === "loading" ? "Reading the sheet…" : "Saving…"}</p></div>`;
  }
  if (s.status === "done") {
    return `${back}${intro}<div class="card"><p>${escapeHtml(s.message)}</p>
      <button type="button" class="btn btn--ghost" data-sync-action="check" style="margin-top:12px;">Check again</button></div>`;
  }

  // Ready: the preview.
  const plan = s.plan;
  const unresolved = [...plan.names.entries()].filter(([, r]) => !r.id);
  const everyone = [...plan.players].sort((a, b) => a.display_name.localeCompare(b.display_name));
  const namesHtml = unresolved.length ? `
    <p class="label section-label">Names to check</p>
    <div class="card">
      <p class="team-muted">The app couldn't tell who these are. Pick each one once; it's remembered for next time.</p>
      ${unresolved.map(([raw, r]) => {
        const choice = s.choices[raw] || "";
        const best = (r.candidates || []).map(id => plan.players.find(p => p.id === id)).filter(Boolean);
        const opt = (p) => `<option value="${p.id}" ${choice === p.id ? "selected" : ""}>${escapeHtml(p.display_name)}</option>`;
        return `
          <div class="sync-name">
            <label class="label" for="sync-name-${escapeHtml(raw)}">${escapeHtml(raw)}</label>
            <select id="sync-name-${escapeHtml(raw)}" data-sync-name="${escapeHtml(raw)}">
              <option value="" ${choice ? "" : "selected"}>Choose…</option>
              ${best.length ? `<optgroup label="Best matches">${best.map(opt).join("")}</optgroup>` : ""}
              <optgroup label="Squad">${everyone.map(opt).join("")}</optgroup>
              <optgroup label="Not in the squad">
                <option value="__new" ${choice === "__new" ? "selected" : ""}>Add as a new player</option>
                <option value="__skip" ${choice === "__skip" ? "selected" : ""}>Leave out</option>
              </optgroup>
            </select>
            ${choice === "__new" ? `<input type="text" data-sync-new="${escapeHtml(raw)}" maxlength="40" autocomplete="off" placeholder="First and last name, e.g. Tom ${escapeHtml(raw)}" value="${escapeHtml(s.newNames[raw] || "")}">` : ""}
          </div>`;
      }).join("")}
    </div>` : "";

  const todo = ssUnresolved().length;
  const changes = plan.pairs.filter(p => p.f).map(p => ({ p, diffs: todo ? [] : ssDiffs(p) }));
  const changed = changes.filter(c => c.diffs.length);
  const same = changes.length - changed.length;
  const missing = plan.pairs.filter(p => !p.f);
  const voteLines = todo ? [] : ssVoteDiffs();
  const total = changed.length + (voteLines.length ? 1 : 0);
  const when = (f) => formatFixtureDate(f.date);

  return `${back}${intro}
    <p class="team-muted">${seasonLabel(plan.seasonStart)} · ${plan.pairs.length} game${plan.pairs.length === 1 ? "" : "s"} in the sheet</p>
    ${namesHtml}
    ${todo ? `<p class="team-muted" style="margin-top:12px;">Choose ${todo === 1 ? "that name" : `those ${todo} names`} to see the changes.</p>` : `
      <p class="label section-label">Games (${changed.length} to change)</p>
      <div class="card">
        ${changed.length ? changed.map(({ p, diffs }) => `
          <div class="sync-game">
            <p class="sync-game__head">${escapeHtml(p.f.opponent || p.g.opponent)} <span class="num">${p.g.gf}–${p.g.ga}</span> <span class="team-muted">· ${when(p.f)}</span></p>
            ${diffs.map(d => `<p class="team-muted sync-game__line">${escapeHtml(d)}</p>`).join("")}
          </div>`).join("") : `<p class="team-muted">Every game already matches the sheet.</p>`}
        ${same && changed.length ? `<p class="insight-note" style="margin-top:8px;">${same} other game${same === 1 ? " already matches" : "s already match"}.</p>` : ""}
      </div>`}
    ${!todo && plan.votes ? `
      <p class="label section-label">Votes${voteLines.length ? ` (${voteLines.length} change${voteLines.length === 1 ? "" : "s"})` : ""}</p>
      <div class="card">
        ${voteLines.length ? voteLines.map(l => `<p class="sync-game__line">${escapeHtml(l)}</p>`).join("") : `<p class="team-muted">The season's MOTM and DOTD votes already match the sheet.</p>`}
        <p class="insight-note" style="margin-top:8px;">Jack keeps season totals, not each game's votes. These cover his games up to ${plan.votesUpTo ? formatFixtureDate(plan.votesUpTo) : "the latest one"}; votes entered in the app for later games are added on top.</p>
      </div>` : ""}
    ${!todo && !plan.votes ? `<p class="insight-note" style="margin-top:12px;">No "MOTM noms" / "DOTD noms" columns found in the sheet, so votes weren't checked.</p>` : ""}
    ${missing.length ? `
      <p class="label section-label">In the sheet, not in the app (${missing.length})</p>
      <div class="card">
        ${missing.map(p => `<p class="sync-game__line">${escapeHtml(p.g.header)}</p>`).join("")}
        <p class="insight-note" style="margin-top:8px;">Add the result in the app (opponent and score), then sync again. The sheet has no dates, so these can't be created from it.</p>
      </div>` : ""}
    ${plan.appOnly.length ? `
      <p class="label section-label">In the app, not in the sheet (${plan.appOnly.length})</p>
      <div class="card">
        ${plan.appOnly.map(f => `<p class="sync-game__line">${escapeHtml(f.opponent || "Unknown opponent")} <span class="num">${f.goals_for}–${f.goals_against}</span> <span class="team-muted">· ${when(f)}</span></p>`).join("")}
        <p class="insight-note" style="margin-top:8px;">Left alone. If one of these is a game in the sheet, the opponent or score differs between the two.</p>
      </div>` : ""}
    ${!todo && total ? `<button type="button" class="btn" data-sync-action="apply" style="margin-top:16px;">Apply ${total} change${total === 1 ? "" : "s"}</button>` : ""}
  `;
}

// The sync screen's own listeners, attached once to #match-list (which is
// never replaced). Everything else on the team view is wired in team-view.js.
function ssWire() {
  if (ssWired) return;
  ssWired = true;
  matchList.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-sync-action]");
    const team = currentTeamDetail;
    if (!btn || !team || teamPage?.kind !== "sync") return;

    if (btn.dataset.syncAction === "check") {
      ssState = { teamId: team.id, status: "loading", choices: {}, newNames: {} };
      paintTeamView();
      try {
        ssState.plan = await ssBuildPlan(team);
        ssState.status = "ready";
      } catch (err) {
        console.error("Sheet sync check failed:", err);
        ssState.status = "error";
        ssState.message = err.message || "Something went wrong reading the sheet.";
      }
      if (teamPage?.kind === "sync") paintTeamView();
      return;
    }

    if (btn.dataset.syncAction === "apply" && ssState?.status === "ready") {
      const missingName = Object.entries(ssState.choices).find(([raw, c]) => c === "__new" && !(ssState.newNames[raw] || "").trim().includes(" "));
      if (missingName) {
        alert(`Add a first and last name for “${missingName[0]}”.`);
        return;
      }
      ssState.status = "applying";
      paintTeamView();
      try {
        const r = await ssApply(team);
        ssState.status = "done";
        ssState.message = `Updated ${r.updated} game${r.updated === 1 ? "" : "s"}` +
          (r.newPlayers ? `, added ${r.newPlayers} new player${r.newPlayers === 1 ? "" : "s"}` : "") +
          (r.votesSaved ? " and the season's votes" : "") + "." +
          (r.failed.length ? ` Couldn't save: ${r.failed.join(", ")}. Check again to retry.` : "");
      } catch (err) {
        console.error("Sheet sync apply failed:", err);
        ssState.status = "error";
        ssState.message = err.message || "Something went wrong saving.";
      }
      // Drop the cached copy so the team view reloads with the new numbers.
      teamViewCache.delete(team.id);
      const events = await loadTeamEvents(team);
      if (events) { teamEvents = events; teamViewCache.set(team.id, { team, events }); }
      if (teamPage?.kind === "sync") paintTeamView();
    }
  });

  matchList.addEventListener("change", (event) => {
    if (!ssState?.plan) return;
    const sel = event.target.closest("[data-sync-name]");
    if (sel) {
      if (sel.value) ssState.choices[sel.dataset.syncName] = sel.value;
      else delete ssState.choices[sel.dataset.syncName];
      paintTeamView();
    }
  });
  // Typed new names are kept without redrawing, so the keyboard stays open.
  matchList.addEventListener("input", (event) => {
    const input = event.target.closest("[data-sync-new]");
    if (input && ssState) ssState.newNames[input.dataset.syncNew] = input.value;
  });
}
