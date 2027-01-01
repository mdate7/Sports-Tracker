// The team view: a club header (badge, name, season picker), five tabs
// (Overview, Results, Squad, Stats, Awards), and two sub-pages reached from them
// (a read-only match report, and a player page).
//
// Loads after teams.js and uses its helpers (loadTeamDetail, fixtureOutcome,
// teamRecord, teamRuns, seasonStartYear…) and its result/team-sheet screens.
//
// Everything is rendered into #match-list like the rest of the app. All
// clicks go through ONE delegated listener (wireTeamViewEvents), so
// re-rendering can never stack duplicate handlers.

let teamViewSeason = null;     // a season's start year, or "all"
let teamViewSeasonTeamId = null;
let teamTab = "overview";      // "overview" | "results" | "squad" | "stats" | "awards"
let teamTabRequested = null;  // a bottom-bar section tapped before the team had loaded
let teamPage = null;         // null, { kind: "match", id }, { kind: "player", id } or { kind: "sync" }
let teamSquadQuery = "";
let teamSquadSort = "apps";    // "apps" | "goals" | "assists"
// Stats tab tables, sorted by tapping a column header: { key, dir: "asc" | "desc" }.
let teamStatsSort = tvDefaultStatsSort();
let teamEvents = null;         // appearances, goals and names for the open team
let teamRenderToken = 0;

const TEAM_TABS = [
  { id: "overview", label: "Overview" },
  { id: "results", label: "Results" },
  { id: "squad", label: "Squad" },
  { id: "stats", label: "Stats" },
  { id: "awards", label: "Awards" }
];
const PARTNERSHIPS_SHOWN = 8;

// --- Loading -------------------------------------------------------------------

// `.in()` with every fixture id of a few seasons makes a long URL, and
// PostgREST returns at most 1000 rows a request; all-time appearances pass
// that. So ask in chunks of ids, and page each chunk.
async function selectWhereIn(table, columns, key, ids) {
  const rows = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabaseClient.from(table).select(columns).in(key, chunk).range(from, from + 999);
      if (error) return { data: null, error };
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
  }
  return { data: rows, error: null };
}

// Everything the tabs need about who did what, for every game the team has
// played, loaded once per visit. Season switching then needs no new requests.
async function loadTeamEvents(team) {
  const ids = team.fixtures.filter(fixtureIsPlayed).map(f => f.id);
  const [playersRes, appsRes, goalsRes, sheetsRes, recordsRes, totalsRes, votesRes] = await Promise.all([
    supabaseClient.from("players").select("id, display_name, user_id, aliases").eq("team_id", team.id),
    // "*" rather than a column list, so a column added by a migration that
    // hasn't been run yet can't stop the whole team view loading.
    selectWhereIn("fixture_appearances", "*", "fixture_id", ids),
    selectWhereIn("fixture_goals", "*", "fixture_id", ids),
    selectWhereIn("team_sheets", "id, fixture_id, formation", "fixture_id", ids),
    supabaseClient.from("team_season_records").select("*").eq("team_id", team.id),
    supabaseClient.from("player_season_totals").select("*").eq("team_id", team.id),
    supabaseClient.from("player_season_votes").select("*").eq("team_id", team.id)
  ]);
  if (playersRes.error || appsRes.error) {
    console.error("Failed to load team events:", playersRes.error || appsRes.error);
    return null;
  }
  // Goals are a nice-to-have: without them the report falls back to totals.
  if (goalsRes.error) console.error("Failed to load goal list:", goalsRes.error);

  const names = new Map((playersRes.data || []).map(p => [p.id, p.display_name]));
  const group = (rows, key) => {
    const map = new Map();
    rows.forEach(r => { if (!map.has(r[key])) map.set(r[key], []); map.get(r[key]).push(r); });
    return map;
  };
  const goals = (goalsRes.data || []).slice().sort((x, y) => x.position - y.position);

  // Line-ups: each played game's sheet with a formation, and who was placed
  // where. Selections are keyed by user_id for members, player_id otherwise.
  if (sheetsRes.error) console.error("Failed to load line-ups:", sheetsRes.error);
  const sheets = (sheetsRes.data || []).filter(s => s.formation);
  const lineups = new Map();
  if (sheets.length) {
    const sels = await selectWhereIn("team_sheet_selections", "team_sheet_id, user_id, player_id, is_in, position_slot, sub_role", "team_sheet_id", sheets.map(s => s.id));
    if (sels.error) console.error("Failed to load line-up positions:", sels.error);
    const playerByUser = new Map((playersRes.data || []).filter(p => p.user_id).map(p => [p.user_id, p.id]));
    const bySheet = new Map(sheets.map(s => [s.id, { formation: s.formation, slots: Array(11).fill(null), subs: [] }]));
    (sels.data || []).forEach(sel => {
      const lineup = bySheet.get(sel.team_sheet_id);
      const pid = sel.player_id || playerByUser.get(sel.user_id);
      if (!lineup || !pid) return;
      if (sel.position_slot >= 1 && sel.position_slot <= 11) lineup.slots[sel.position_slot - 1] = pid;
      else if (sel.is_in) lineup.subs.push({ playerId: pid, role: sel.sub_role || null });
    });
    sheets.forEach(s => lineups.set(s.fixture_id, bySheet.get(s.id)));
  }

  // Official season totals (the club's records) for seasons the app doesn't
  // fully have. Missing tables (migration not run) just mean none.
  if (recordsRes.error || totalsRes.error) console.error("Failed to load season totals:", recordsRes.error || totalsRes.error);
  const officialRecords = new Map((recordsRes.error ? [] : recordsRes.data || []).map(r => [r.season_start, r]));
  const officialPlayers = new Map();
  (totalsRes.error ? [] : totalsRes.data || []).forEach(t => {
    if (!officialPlayers.has(t.season_start)) officialPlayers.set(t.season_start, new Map());
    officialPlayers.get(t.season_start).set(t.player_id, t);
  });

  // Season vote totals from the club's records (Jack's sheet), for games
  // whose votes weren't entered one by one. A missing table just means none.
  if (votesRes.error) console.error("Failed to load season votes:", votesRes.error);
  const seasonVotes = new Map();
  (votesRes.error ? [] : votesRes.data || []).forEach(v => {
    if (!seasonVotes.has(v.season_start)) seasonVotes.set(v.season_start, { upTo: v.votes_up_to || null, byPlayer: new Map() });
    seasonVotes.get(v.season_start).byPlayer.set(v.player_id, { motm: v.motm_votes || 0, dotd: v.dotd_votes || 0 });
  });

  // played === false rows are DOTD votes for someone who wasn't in the
  // squad: they count for DOTD only, so they're kept apart from `apps`.
  const allApps = appsRes.data || [];
  const apps = allApps.filter(a => a.played !== false);
  const offSquad = allApps.filter(a => a.played === false);
  return {
    lineups,
    names,
    aliases: new Map((playersRes.data || []).map(p => [p.id, p.aliases || []])),
    // Team-wide, so a player gets the same short name on every screen.
    shortName: makeShortNamer([...names.values()]),
    apps,
    appsByFixture: group(apps, "fixture_id"),
    appsByPlayer: group(apps, "player_id"),
    offSquad,
    offSquadByFixture: group(offSquad, "fixture_id"),
    goals,
    goalsByFixture: group(goals, "fixture_id"),
    officialRecords,
    officialPlayers,
    seasonVotes,
    teamId: team.id
  };
}

// --- Official season totals -----------------------------------------------------
//
// For seasons with a team_season_records row (filled from the club's own
// spreadsheet), the team's record and each player's apps, goals, assists,
// MOTM and DOTD come from there, not from adding up the games in the app,
// which for those seasons doesn't have every game or every squad. Clean
// sheets, cards, form, partnerships and match reports still use the games.

function tvIsOfficial(year) {
  return !!teamEvents?.officialRecords?.has(year);
}
// The official seasons the chosen period covers.
function tvPeriodOfficialYears() {
  const years = [...(teamEvents?.officialRecords?.keys() || [])];
  return teamViewSeason === "all" ? years : years.filter(y => y === teamViewSeason);
}
// W-D-L for the period: games for normal seasons, the club's record for
// official ones. Clean sheets always come from the games we have.
function tvRecordFor(fixtures) {
  const rec = teamRecord(fixtures.filter(f => !tvIsOfficial(seasonStartYear(f.date))));
  rec.cleanSheets = teamRecord(fixtures).cleanSheets;
  tvPeriodOfficialYears().forEach(y => {
    const r = teamEvents.officialRecords.get(y);
    rec.p += r.played; rec.w += r.won; rec.d += r.drawn; rec.l += r.lost;
    rec.gf += r.goals_for; rec.ga += r.goals_against;
  });
  return rec;
}
// "The app has 15 of the 20 games": shown wherever official totals are in play.
function tvOfficialNoteHtml(team) {
  const years = tvPeriodOfficialYears();
  if (!years.length) return "";
  const have = team.fixtures.filter(f => fixtureCounts(f) && years.includes(seasonStartYear(f.date))).length;
  const total = years.reduce((t, y) => t + teamEvents.officialRecords.get(y).played, 0);
  const which = years.length === 1 ? seasonLabel(years[0]) : `${seasonLabel(Math.min(...years))}–${seasonLabel(Math.max(...years)).slice(-2)}`;
  // A season can have extra games the club doesn't count (friendlies), so
  // only mention the gap when the app has fewer.
  const gap = have < total ? ` The app has ${have} of those ${total} games, so match-by-match details are incomplete.` : "";
  return `<p class="insight-note official-note">Totals for ${which} are from the club's records.${gap}</p>`;
}

// --- Small helpers -----------------------------------------------------------------

function tvPlayerName(id) {
  return teamEvents?.names.get(id) || "Unknown player";
}
// Short name for tight spots: "Shepherd", or "H. Shepherd" if the squad
// has another Shepherd. See makeShortNamer in teams.js.
function tvShortName(id) {
  const name = tvPlayerName(id);
  return teamEvents?.shortName ? teamEvents.shortName(name) : name;
}
function tvInitialsOf(name) {
  const words = String(name || "?").split(/[\s-]+/).filter(Boolean);
  // One word ("GCOBAFC") gives its first two letters, not a lone "G".
  return (words.length === 1 ? words[0].slice(0, 2) : words.map(w => w[0]).join("").slice(0, 2)).toUpperCase();
}
function tvMonthLabel(isoDate) {
  return new Date(isoDate + "T00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}
// The club colour and crest are optional team columns. Until they exist (or
// for a team without them) the header uses initials and the sport accent.
// A club colour replaces the accent (--sport) on every team page; a dark one
// (like a deep red) gets white text on top instead of the usual near-black.
function tvClubStyle(team) {
  const hex = team.colour || "";
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return "";
  const lin = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
  return `--sport:${hex};--on-accent:${lum < 0.18 ? "#FFFFFF" : "#0A0C0E"};`;
}
function tvBadgeHtml(team, size = "") {
  const crest = typeof team.badge_url === "string" && /^(https:\/\/|\.?\/|[\w-]+\/)/.test(team.badge_url) ? team.badge_url : null;
  return crest
    ? `<span class="team-badge team-badge--crest ${size}"><img src="${escapeHtml(crest)}" alt=""></span>`
    : `<span class="team-badge ${size}" aria-hidden="true">${escapeHtml(tvInitialsOf(team.name))}</span>`;
}
function tvPipHtml(outcome) {
  return `<span class="form-pip" data-outcome="${outcome || "none"}">${outcome || "–"}</span>`;
}
function tvOutcomeWord(outcome) {
  return { W: "Win", D: "Draw", L: "Defeat", A: "Abandoned" }[outcome] || "";
}

// Fixtures in the selected season (or all time), newest first.
function tvPeriodFixtures(team) {
  const today = todayISODate();
  return team.fixtures
    .filter(f => f.date < today)
    .filter(f => teamViewSeason === "all" || seasonStartYear(f.date) === teamViewSeason)
    .slice()
    .sort((x, y) => y.date.localeCompare(x.date));
}
function tvPeriodLabel() {
  // A team with no games yet has no season at all.
  if (teamViewSeason === null || teamViewSeason === undefined) return "this season";
  return teamViewSeason === "all" ? "All time" : seasonLabel(teamViewSeason);
}

// "Shepherd 2, Luff, OG" for one game: from the goal-by-goal list when the
// game has one, otherwise from per-player totals.
function tvScorerLine(fixtureId) {
  const goals = teamEvents?.goalsByFixture.get(fixtureId);
  const counts = new Map();
  const add = (label) => counts.set(label, (counts.get(label) || 0) + 1);
  if (goals?.length) {
    goals.forEach(g => {
      if (g.own_goal) add("OG");
      else if (g.scorer_player_id) add(tvShortName(g.scorer_player_id));
    });
  } else {
    (teamEvents?.appsByFixture.get(fixtureId) || []).forEach(a => {
      for (let i = 0; i < (a.goals || 0); i++) add(tvShortName(a.player_id));
    });
  }
  return [...counts.entries()].map(([n, c]) => (c > 1 ? `${n} ${c}` : n)).join(", ");
}

// Apps, goals, assists, MOTMs and cards per player across the given games.
function tvPlayerStatsFor(fixtures) {
  const ids = new Set(fixtures.filter(fixtureCounts).map(f => f.id));
  const byPlayer = new Map();
  const rowFor = (pid) => {
    if (!byPlayer.has(pid)) byPlayer.set(pid, { id: pid, name: tvPlayerName(pid), apps: 0, goals: 0, assists: 0, motm: 0, dotd: 0, cleanSheets: 0, cards: 0 });
    return byPlayer.get(pid);
  };
  // Games in official seasons only add cards; the rest comes from the club's totals.
  const official = new Set(fixtures.filter(f => ids.has(f.id) && tvIsOfficial(seasonStartYear(f.date))).map(f => f.id));
  (teamEvents?.apps || []).filter(a => ids.has(a.fixture_id)).forEach(a => {
    const cards = (a.yellow_cards || 0) + (a.red_card ? 1 : 0);
    if (official.has(a.fixture_id)) {
      if (cards) rowFor(a.player_id).cards += cards;
      return;
    }
    const row = rowFor(a.player_id);
    row.cards += cards;
    row.apps += 1;
    row.goals += a.goals || 0;
    row.assists += a.assists || 0;
    row.motm += a.is_motm ? 1 : 0;
    row.dotd += a.is_dotd ? 1 : 0;
  });
  // DOTDs won by people who weren't playing.
  (teamEvents?.offSquad || []).filter(a => ids.has(a.fixture_id) && !official.has(a.fixture_id) && a.is_dotd).forEach(a => { rowFor(a.player_id).dotd += 1; });
  tvPeriodOfficialYears().forEach(y => {
    (teamEvents.officialPlayers.get(y) || new Map()).forEach((t, pid) => {
      const row = rowFor(pid);
      row.apps += t.apps; row.goals += t.goals; row.assists += t.assists; row.motm += t.motm; row.dotd += t.dotd;
    });
  });
  tvCleanSheetsFor(fixtures).forEach(({ playerId }) => { rowFor(playerId).cleanSheets += 1; });
  return [...byPlayer.values()];
}

// How many defenders a formation plays: the first number ("4-4-2" → 4).
function tvDefendersIn(formation) {
  return Number(String(formation || "").split("-")[0]) || 0;
}

// Who usually plays at the back, from every saved line-up: players placed
// in defence (started in the back line, or came on as GK/DEF) in more than
// half the games they're placed in. Most backfilled games have no line-up,
// so this is how those games still hand out clean sheets. Worked out once
// per team load and kept on teamEvents.
function tvUsualDefenders() {
  if (!teamEvents?.lineups) return new Set();
  if (teamEvents.usualDefenders) return teamEvents.usualDefenders;
  const tally = new Map(); // playerId → { back, all }
  const add = (pid, back) => {
    const t = tally.get(pid) || { back: 0, all: 0 };
    t.all += 1;
    if (back) t.back += 1;
    tally.set(pid, t);
  };
  teamEvents.lineups.forEach((lineup, fixtureId) => {
    const played = new Set((teamEvents.appsByFixture.get(fixtureId) || []).map(a => a.player_id));
    const backLine = 1 + tvDefendersIn(lineup.formation);
    lineup.slots.forEach((pid, i) => { if (pid && (!played.size || played.has(pid))) add(pid, i < backLine); });
    (lineup.subs || []).forEach(sb => { if (played.has(sb.playerId)) add(sb.playerId, sb.role === "gk" || sb.role === "def"); });
  });
  teamEvents.usualDefenders = new Set([...tally].filter(([, t]) => t.back * 2 > t.all).map(([pid]) => pid));
  return teamEvents.usualDefenders;
}

// Individual clean sheets: the keeper and the back line, plus subs given a
// GK or DEF position who played, in games we didn't concede, taken from the
// saved line-up. Wing-backs count as defenders in a back five (5-3-2) but
// as midfielders in 3-5-2, which is what the formation's first number says.
// Games without a line-up can't say who was in defence, so there the clean
// sheet goes to everyone who played and usually plays at the back
// (tvUsualDefenders), marked `estimated`.
// Returns [{ playerId, fixture, estimated }], one per player per clean sheet.
function tvCleanSheetsFor(fixtures) {
  const out = [];
  fixtures.filter(f => fixtureCounts(f) && f.goals_against === 0).forEach(f => {
    const lineup = teamEvents?.lineups?.get(f.id);
    if (!lineup) {
      const defenders = tvUsualDefenders();
      (teamEvents?.appsByFixture?.get(f.id) || []).forEach(a => {
        if (defenders.has(a.player_id)) out.push({ playerId: a.player_id, fixture: f, estimated: true });
      });
      return;
    }
    // When the result lists who played, a defender on the sheet who didn't
    // actually play doesn't get one.
    const played = new Set((teamEvents.appsByFixture.get(f.id) || []).map(a => a.player_id));
    // Subs only count if they actually got on: when the result lists who
    // played, they must be in it; without that list, a sub can't be credited.
    const defence = lineup.slots.slice(0, 1 + tvDefendersIn(lineup.formation)).filter(Boolean);
    const defSubs = (lineup.subs || []).filter(sb => sb.role === "gk" || sb.role === "def").map(sb => sb.playerId)
      .filter(pid => played.has(pid));
    [...new Set([...defence, ...defSubs])].forEach(pid => {
      if (!played.size || played.has(pid)) out.push({ playerId: pid, fixture: f, estimated: false });
    });
  });
  return out;
}

// Where a player has played, from saved line-ups: their slot's label in
// the formation when they started (CB, LW…), or their sub position (DEF…)
// when they came off the bench. Same "did they play" rule as clean sheets:
// a starter counts unless the result lists who played and they're not in
// it; a sub only counts if the result lists them.
const TV_POSITION_ORDER = ["GK", "LWB", "LB", "CB", "RB", "RWB", "DM", "LM", "CM", "RM", "AM", "LW", "RW", "ST"];
function tvPositionsFor(fixtures, playerId) {
  const counts = new Map(); // key → { label, sub, n }
  const add = (label, sub) => {
    const key = (sub ? "sub:" : "") + label;
    const row = counts.get(key) || { label, sub, n: 0 };
    row.n += 1;
    counts.set(key, row);
  };
  fixtures.filter(fixtureCounts).forEach(f => {
    const lineup = teamEvents?.lineups?.get(f.id);
    if (!lineup) return;
    const played = new Set((teamEvents.appsByFixture.get(f.id) || []).map(a => a.player_id));
    const slot = lineup.slots.indexOf(playerId);
    const positions = FORMATIONS[lineup.formation];
    if (slot !== -1 && positions) {
      if (!played.size || played.has(playerId)) add(positions[slot][0], false);
      return;
    }
    const sub = (lineup.subs || []).find(sb => sb.playerId === playerId);
    if (sub && played.has(playerId)) add(SUB_ROLES.find(r => r.id === sub.role)?.label || "No position", true);
  });
  const rank = (r) => (r.sub ? 100 : 0) + (TV_POSITION_ORDER.indexOf(r.label) + 1 || 50);
  return [...counts.values()].sort((a, b) => b.n - a.n || rank(a) - rank(b));
}

// "Usually plays CB" (or "CB and LB" when two are close), from starts only.
function tvUsualPositionText(rows) {
  const starts = rows.filter(r => !r.sub);
  if (!starts.length) return "";
  const [first, second] = starts;
  const close = second && second.n >= first.n * 0.6;
  return `Usually plays ${first.label}${close ? ` or ${second.label}` : ""}`;
}

function tvPositionsHtml(rows) {
  if (!rows.length) return "";
  const max = Math.max(...rows.map(r => r.n));
  const games = rows.reduce((t, r) => t + r.n, 0);
  return `
    <div class="card">
      <div class="ranked" style="margin-top:0;">
        ${rows.map(r => `
          <div class="ranked__row">
            <span class="ranked__name">${r.sub ? `Sub · ${escapeHtml(r.label)}` : escapeHtml(r.label)}</span>
            <span class="ranked__track"><span class="ranked__bar" style="width:${Math.max((r.n / max) * 100, 3)}%;background:var(--chart-football);${r.sub ? "opacity:.55;" : ""}"></span></span>
            <span class="ranked__value num">${r.n}</span>
          </div>`).join("")}
      </div>
      <p class="insight-note" style="margin-top:8px;">From ${games} game${games === 1 ? "" : "s"} with a saved line-up. Subs count when they're listed as having played.</p>
    </div>`;
}

// Assister → scorer pairs across the given games.
function tvPartnershipsFor(fixtures, playerId = null) {
  const ids = new Set(fixtures.filter(fixtureCounts).map(f => f.id));
  const goals = (teamEvents?.goals || []).filter(g => ids.has(g.fixture_id));
  const byPair = new Map();
  goals.forEach(g => {
    if (g.own_goal || !g.scorer_player_id || !g.assist_player_id) return;
    if (playerId && g.scorer_player_id !== playerId && g.assist_player_id !== playerId) return;
    const k = `${g.assist_player_id}>${g.scorer_player_id}`;
    byPair.set(k, (byPair.get(k) || 0) + 1);
  });
  return {
    linkedGames: new Set(goals.map(g => g.fixture_id)).size,
    pairs: [...byPair.entries()].map(([k, count]) => {
      const [assistId, scorerId] = k.split(">");
      return { assistId, scorerId, count };
    }).sort((x, y) => y.count - x.count || tvPlayerName(x.assistId).localeCompare(tvPlayerName(y.assistId)))
  };
}

// --- The page -----------------------------------------------------------------------

// The last loaded copy of each team, so opening it again (the Teams tab, Back
// from a team sheet) draws instantly instead of waiting on two round trips.
const teamViewCache = new Map();

async function renderTeamDetail() {
  const token = ++teamRenderToken;
  currentTeamScreen = null;
  const teamId = currentTeamId;

  const cached = teamViewCache.get(teamId);
  if (cached) {
    tvUseTeam(cached.team);
    teamEvents = cached.events;
    paintTeamView();
  }

  // Then load fresh (results may have just been edited) and redraw quietly.
  const team = await loadTeamDetail(teamId);
  if (!team || token !== teamRenderToken) return;
  tvUseTeam(team);
  const events = await loadTeamEvents(team);
  if (token !== teamRenderToken) return;
  teamEvents = events;
  if (events) teamViewCache.set(team.id, { team, events });

  // Only redraw if they're still looking at this team's view, and not
  // mid-search in the squad (a redraw would close the keyboard).
  const stillHere = currentMode === "teams" && currentTeamId === team.id && !currentTeamScreen;
  const typing = document.activeElement?.id === "team-squad-search";
  if (stillHere && !(cached && typing)) {
    const y = window.scrollY;
    paintTeamView();
    if (cached) window.scrollTo(0, y);
  }
}

// Make `team` the open team. `team` is re-fetched on every render, so the
// delegated listeners read it from currentTeamDetail, never a stale closure.
function tvUseTeam(team) {
  currentTeamDetail = team;
  wireTeamFixtureClicks();
  wireTeamViewEvents();

  if (teamViewSeasonTeamId !== team.id) {
    teamTab = teamTabRequested || "overview";
    teamPage = null;
    teamSquadQuery = "";
    teamSquadSort = "apps";
    teamStatsSort = tvDefaultStatsSort();
  }
  const seasons = teamSeasons(team);
  const valid = seasons.includes(teamViewSeason) || (seasons.length > 1 && teamViewSeason === "all");
  if (teamViewSeasonTeamId !== team.id || !valid) {
    teamViewSeason = seasons[0] ?? null;
    teamViewSeasonTeamId = team.id;
  }
}

function teamSeasons(team) {
  const today = todayISODate();
  const official = teamEvents?.teamId === team.id ? [...teamEvents.officialRecords.keys()] : [];
  return [...new Set(team.fixtures.filter(f => f.date < today).map(f => seasonStartYear(f.date)).concat(official))].sort((x, y) => y - x);
}

// Draws the whole view from what's already loaded (no requests), so tabs,
// the season picker and sub-pages switch instantly.
function paintTeamView() {
  const team = currentTeamDetail;
  if (!team) return;
  currentTeamScreen = null;
  // The team has its own header; the app's "Teams / Your teams" one would
  // just repeat it. renderTeamsScreen and renderView put it back.
  setAppHeaderHidden(true);

  teamTabRequested = null;
  // "Just my teams": the bottom bar carries the sections, so the header drops
  // its own tab row and "← Teams" link, and Awards folds into Stats (five
  // thumb-sized tabs fit a phone; six don't).
  const teamOnly = getAppMode() === "team";
  if (teamOnly && teamTab === "awards") teamTab = "stats";

  const seasons = teamSeasons(team);
  const fixtures = tvPeriodFixtures(team);
  const rec = teamEvents ? tvRecordFor(fixtures) : teamRecord(fixtures);
  const activeTab = ["match", "sync", "history"].includes(teamPage?.kind) ? "results" : teamPage?.kind === "player" ? "squad" : teamTab;

  const seasonPicker = seasons.length ? `
    <label class="team-season">
      <span class="sr-only">Season</span>
      <select id="team-season-select">
        ${seasons.map(y => `<option value="${y}" ${y === teamViewSeason ? "selected" : ""}>${seasonLabel(y)}</option>`).join("")}
        ${seasons.length > 1 ? `<option value="all" ${teamViewSeason === "all" ? "selected" : ""}>All time</option>` : ""}
      </select>
    </label>` : "";

  let body;
  if (teamEvents === null) {
    body = `<div class="card"><p class="empty-state" style="padding:8px;">Couldn't load this team's games. Pull to refresh or try again in a moment.</p></div>`;
  } else if (teamPage?.kind === "match") {
    body = tvMatchReportHtml(team, teamPage.id);
  } else if (teamPage?.kind === "player") {
    body = tvPlayerPageHtml(team, teamPage.id);
  } else if (teamPage?.kind === "sync") {
    ssWire();
    body = ssPageHtml(team);
  } else if (teamPage?.kind === "history") {
    body = thPageHtml(team, teamPage.fixtureId);
  } else if (teamOnly && teamTab === "stats") {
    body = tvStatsAndAwardsHtml(team, fixtures);
  } else {
    body = {
      overview: tvOverviewHtml,
      results: tvResultsHtml,
      squad: tvSquadHtml,
      stats: tvStatsHtml,
      awards: tvAwardsHtml
    }[teamTab](team, fixtures);
  }

  // Tapping the club name opens the team switcher (which also leads to
  // joining or creating a team, now that there's no "← Teams" link).
  const name = teamOnly
    ? `<button type="button" class="team-hero__switch" data-team-switch aria-haspopup="dialog">${escapeHtml(team.name)}<span class="team-hero__caret" aria-hidden="true">▾</span></button>`
    : escapeHtml(team.name);

  matchList.innerHTML = `
    <div class="team-view${teamOnly ? " team-view--solo" : ""}" data-sport="${team.sport}" style="${tvClubStyle(team)}">
      <div class="team-hero">
        ${teamOnly ? "" : `
        <div class="team-hero__bar">
          <button type="button" class="team-link" data-team-nav="list">← Teams</button>
          <div class="team-hero__right">${seasonPicker}${meButtonHtml()}</div>
        </div>`}
        <div class="team-hero__id">
          ${tvBadgeHtml(team)}
          <div class="team-hero__text">
            <p class="eyebrow">${sportNames[team.sport]}</p>
            <h2 class="team-hero__name">${name}</h2>
            ${teamOnly ? `
            <div class="team-hero__meta">
              ${seasonPicker}
              <p class="team-hero__sub">${tvHeroSub(team, rec, false)}</p>
            </div>` : `<p class="team-hero__sub">${tvHeroSub(team, rec)}</p>`}
          </div>
        </div>
        ${teamOnly ? "" : `
        <nav class="team-tabs" aria-label="Team sections">
          ${TEAM_TABS.map(t => `<button type="button" class="team-tab" data-team-tab="${t.id}" ${t.id === activeTab ? `aria-current="page"` : ""}>${t.label}</button>`).join("")}
        </nav>`}
      </div>
      <div class="team-body">${body}</div>
    </div>
  `;
  tvMarkBottomBar(team, teamOnly ? activeTab : null);
  recordNav();
}

// Highlights the open section in the bottom bar, in the club's colour.
function tvMarkBottomBar(team, section) {
  const bar = document.getElementById("tab-bar");
  if (!bar) return;
  bar.querySelectorAll("[data-team-section]").forEach(link => {
    if (link.dataset.teamSection === section) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (!section) return;
  bar.dataset.sport = team.sport;
  bar.setAttribute("style", tvClubStyle(team));
}

// Stats, then Awards underneath, for "Just my teams" (no Awards tab there).
function tvStatsAndAwardsHtml(team, fixtures) {
  const stats = tvStatsHtml(team, fixtures);
  const { played } = tvAwardsFor(fixtures);
  // Both would say "No results yet": once is enough.
  if (!played.length && !tvPeriodOfficialYears().length) return stats;
  return `${stats}<h3 class="team-section-head">Awards</h3>${tvAwardsHtml(team, fixtures)}`;
}

// --- Team switcher ("Just my teams") -------------------------------------------------

let teamSwitchSheet = null;
let teamSwitchReturnFocus = null;

function tvOpenTeamSwitcher() {
  if (!teamSwitchSheet) {
    // Same slide-up panel as the Log sheet, built once and reused.
    teamSwitchSheet = document.createElement("div");
    teamSwitchSheet.className = "sheet";
    teamSwitchSheet.hidden = true;
    teamSwitchSheet.innerHTML = `
      <div class="sheet__backdrop" data-close-team-switch></div>
      <div class="sheet__panel" role="dialog" aria-modal="true" aria-labelledby="team-switch-title">
        <div class="sheet__head">
          <h2 id="team-switch-title" class="sheet__title">Your teams</h2>
          <button type="button" class="btn btn--ghost btn--sm" data-close-team-switch>Close</button>
        </div>
        <div class="sheet-list"></div>
      </div>`;
    document.body.appendChild(teamSwitchSheet);
    teamSwitchSheet.addEventListener("click", (event) => {
      if (event.target.closest("[data-close-team-switch]")) { tvCloseTeamSwitcher(); return; }
      const pick = event.target.closest("[data-switch-team]");
      if (!pick) return;
      tvCloseTeamSwitcher();
      if (pick.dataset.switchTeam === "list") {
        currentTeamId = null;
        currentTeamDetail = null;
        teamPage = null;
        renderTeamsScreen();
        tvMarkBottomBar(null, null);
        return;
      }
      if (pick.dataset.switchTeam === currentTeamId) return;
      currentTeamId = pick.dataset.switchTeam;
      teamPage = null;
      window.scrollTo(0, 0);
      renderTeamDetail();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !teamSwitchSheet.hidden) tvCloseTeamSwitcher();
    });
  }

  // userTeams has no crest or colour; use the loaded copy where there is one.
  const rows = userTeams.map(t => {
    const full = teamViewCache.get(t.id)?.team || t;
    const here = t.id === currentTeamId;
    return `
      <button type="button" class="sheet-row" data-switch-team="${t.id}" data-sport="${t.sport}" style="${tvClubStyle(full)}" ${here ? `aria-current="true"` : ""}>
        ${tvBadgeHtml(full, "team-badge--sm")}
        <span class="sheet-row__main"><span class="sheet-row__title">${escapeHtml(t.name)}</span>
        <span class="label">${sportNames[t.sport]}</span></span>
        ${here ? `<span class="chip" aria-hidden="true">Open</span>` : ""}
      </button>`;
  }).join("");
  teamSwitchSheet.querySelector(".sheet-list").innerHTML = `${rows}
    <button type="button" class="sheet-row" data-switch-team="list">
      <span class="sheet-row__icon" aria-hidden="true">＋</span>
      <span class="sheet-row__main"><span class="sheet-row__title">Join or create a team</span></span>
    </button>`;

  teamSwitchReturnFocus = document.activeElement;
  teamSwitchSheet.hidden = false;
  requestAnimationFrame(() => teamSwitchSheet.classList.add("is-open"));
  teamSwitchSheet.querySelector(".sheet-row")?.focus();
}

function tvCloseTeamSwitcher() {
  if (!teamSwitchSheet || teamSwitchSheet.hidden) return;
  teamSwitchSheet.classList.remove("is-open");
  teamSwitchSheet.hidden = true;
  teamSwitchReturnFocus?.focus?.();
}

// Under the team name: the season's record, or the squad size before any results.
// `withSeason`: false when the season picker sits right next to it.
function tvHeroSub(team, rec, withSeason = true) {
  if (rec.p) return `${withSeason ? `${tvPeriodLabel()} · ` : ""}<span class="nowrap"><span class="num">${recordText(rec)}</span> W–D–L</span>`;
  return `${team.members.length} member${team.members.length === 1 ? "" : "s"}`;
}

function setAppHeaderHidden(hidden) {
  const header = document.querySelector(".app-header");
  if (header) header.hidden = hidden;
}

// --- Overview ----------------------------------------------------------------------

function tvOverviewHtml(team, fixtures) {
  const today = todayISODate();
  const upcoming = team.fixtures.filter(f => f.date >= today).sort((x, y) => x.date.localeCompare(y.date));
  const next = upcoming[0];
  const played = fixtures.filter(fixtureCounts);
  const last = fixtures.find(fixtureIsPlayed);
  const rec = tvRecordFor(played);
  const runs = teamRuns([...played].reverse());
  const form = played.slice(0, 5).reverse();

  const nextHtml = next ? `
    <div class="card team-card">
      <div class="card-head">
        <p class="label">Next match · ${formatFixtureDate(next.date)}</p>
        <span class="team-tag">${next.is_home ? "Home" : "Away"}</span>
      </div>
      <p class="team-next__opp">${opponentName(next)}</p>
      ${next.venue || next.kit ? `<p class="team-muted">${[next.venue ? escapeHtml(next.venue) : "", next.kit ? `${escapeHtml(next.kit)} kit` : ""].filter(Boolean).join(" · ")}</p>` : ""}
      <div class="team-actions">
        <button type="button" class="btn btn--sm team-btn" data-team-sheet-fixture="${next.id}">Team sheet</button>
        <button type="button" class="btn btn--ghost btn--sm" data-add-result-fixture="${next.id}">Add result</button>
      </div>
    </div>
  ` : `<div class="card"><p class="empty-state" style="padding:8px;">No upcoming fixtures.</p></div>`;

  const laterHtml = upcoming.slice(1).map(f => `
    <div class="fixture-row">
      <div class="fixture-row__main">
        <p class="fixture-row__opp">${opponentName(f)} <span class="label">${f.is_home ? "H" : "A"}</span></p>
        <p class="label">${formatFixtureDate(f.date)}</p>
      </div>
      <button type="button" class="btn btn--ghost btn--sm" data-team-sheet-fixture="${f.id}">Team sheet</button>
    </div>
  `).join("");

  const lastHtml = last ? `
    <button type="button" class="card team-card team-card--link" data-match-report="${last.id}">
      <span class="card-head">
        <span class="label">Last result · ${formatFixtureDate(last.date)}</span>
        <span class="team-muted">Report →</span>
      </span>
      <span class="team-last">
        ${tvPipHtml(fixtureOutcome(last))}
        <span class="team-last__opp">${opponentName(last)} <span class="label">${last.is_home ? "H" : "A"}</span></span>
        <span class="team-last__score num">${last.goals_for}–${last.goals_against}</span>
      </span>
      ${tvScorerLine(last.id) ? `<span class="team-muted team-scorers">Goals: ${escapeHtml(tvScorerLine(last.id))}</span>` : ""}
    </button>` : "";

  const formHtml = played.length ? `
    <div class="card team-card">
      <div class="card-head">
        <p class="label">Form · ${tvPeriodLabel()}</p>
        <div class="form-strip" aria-label="Last ${form.length} results">${form.map(f => tvPipHtml(fixtureOutcome(f))).join("")}</div>
      </div>
      <p class="team-run">${runs.current}</p>
      <div class="stats">
        <div><span class="stat-value num">${rec.p}</span><p class="label">Played</p></div>
        <div><span class="stat-value num">${recordText(rec)}</span><p class="label">W–D–L</p></div>
        <div><span class="stat-value num">${rec.gf}–${rec.ga}</span><p class="label">Goals</p></div>
        <div><span class="delta num ${rec.gf - rec.ga < 0 ? "delta--neg" : ""}">${rec.gf - rec.ga > 0 ? "+" : ""}${rec.gf - rec.ga}</span><p class="label">GD</p></div>
      </div>
      ${tvOfficialNoteHtml(team)}
    </div>` : "";

  const stats = tvPlayerStatsFor(fixtures);
  const leader = (key) => stats.filter(p => p[key] > 0).sort((x, y) => y[key] - x[key] || y.apps - x.apps)[0];
  const tiles = [["Goals", "goals"], ["Assists", "assists"], ["MOTM", "motm"]]
    .map(([label, key]) => ({ label, p: leader(key), key }))
    .filter(t => t.p);
  const leadersHtml = tiles.length ? `
    <p class="label section-label">Leaders · ${tvPeriodLabel()}</p>
    <div class="team-leaders">
      ${tiles.map(t => `
        <button type="button" class="card team-leader" data-player-page="${t.p.id}" aria-label="${t.label}: ${escapeHtml(t.p.name)}, ${t.p[t.key]}">
          <span class="label">${t.label}</span>
          <span class="team-leader__n num">${t.p[t.key]}</span>
          <!-- Surname only: full names don't fit three tiles across a phone. -->
          <span class="team-leader__who">${escapeHtml(tvShortName(t.p.id))}</span>
        </button>`).join("")}
    </div>` : "";

  return `
    ${nextHtml}
    ${laterHtml ? `<p class="label section-label">Coming up</p><div class="card" style="padding-top:4px;padding-bottom:4px;">${laterHtml}</div>` : ""}
    <button type="button" class="btn btn--ghost btn--sm" data-team-action="add-fixture">+ Add fixture</button>
    ${lastHtml}
    ${formHtml}
    ${leadersHtml}
  `;
}

// --- Results ------------------------------------------------------------------------

function tvResultsHtml(team, fixtures) {
  // Only once a stats sheet is linked (teams.stats_sheet_url).
  const sync = team.stats_sheet_url
    ? `<button type="button" class="btn btn--ghost btn--sm sync-open" data-team-sync>Sync from Jack's sheet</button>`
    : "";
  const history = `<button type="button" class="team-link team-link--small history-open" data-team-history>Change history</button>`;
  if (!fixtures.length) return `${sync}<div class="card"><p class="empty-state" style="padding:8px;">No games in ${tvPeriodLabel()} yet.</p></div>${history}`;

  const months = [];
  fixtures.forEach(f => {
    const key = f.date.slice(0, 7);
    if (!months.length || months[months.length - 1].key !== key) months.push({ key, label: tvMonthLabel(f.date), games: [] });
    months[months.length - 1].games.push(f);
  });

  return sync + months.map(m => {
    const r = teamRecord(m.games);
    const rows = m.games.map(f => {
      const outcome = fixtureOutcome(f);
      const scorers = outcome ? (outcome === "A" ? "Abandoned" : tvScorerLine(f.id)) : "";
      const attr = outcome ? `data-match-report="${f.id}"` : `data-add-result-fixture="${f.id}"`;
      return `
        <button type="button" class="fixture-row fixture-row--result" ${attr}>
          ${tvPipHtml(outcome)}
          <span class="fixture-row__main">
            <span class="fixture-row__opp">${opponentName(f)} <span class="label">${f.is_home ? "H" : "A"}</span></span>
            <span class="team-muted team-row-sub">${formatFixtureDate(f.date)}${scorers ? ` · ${escapeHtml(scorers)}` : ""}</span>
          </span>
          <span class="fixture-row__score num">${outcome ? `${f.goals_for}–${f.goals_against}` : `<span class="label">Add result</span>`}</span>
        </button>`;
    }).join("");
    return `
      <div class="team-month">
        <div class="card-head team-month__head">
          <p class="label">${m.label}</p>
          ${r.p ? `<p class="label num">W${r.w} D${r.d} L${r.l}</p>` : ""}
        </div>
        <div class="card" style="padding-top:4px;padding-bottom:4px;">${rows}</div>
      </div>`;
  }).join("") + history;
}

// --- Match report ----------------------------------------------------------------------

// Who a goal's description could be about: the game's squad, plus whoever's
// credited with the goal.
function tvGoalPlayers(fixtureId, g) {
  const ids = new Set([...(teamEvents.appsByFixture.get(fixtureId) || []).map(a => a.player_id), g.scorer_player_id, g.assist_player_id].filter(Boolean));
  return goalReplayPlayers([...ids].map(id => ({ id, name: tvPlayerName(id), aliases: teamEvents.aliases?.get(id) })));
}
const tvGoalCredit = (g) => ({ scorer: g.scorer_player_id, assist: g.assist_player_id, ownGoal: g.own_goal });
// Only offer a replay when the words can be pictured.
function tvGoalTold(fixtureId, g) {
  try { return !!goalTell(g.description, tvGoalPlayers(fixtureId, g), tvGoalCredit(g)); } catch (err) { console.error("Couldn't picture the goal:", err); return false; }
}

function tvMatchReportHtml(team, fixtureId) {
  const f = team.fixtures.find(x => x.id === fixtureId);
  if (!f) return `<button type="button" class="team-link" data-team-nav="back">← Back</button><p class="empty-state">That game couldn't be found.</p>`;
  const outcome = fixtureOutcome(f);
  const apps = (teamEvents.appsByFixture.get(f.id) || []).slice().sort((x, y) => tvPlayerName(x.player_id).localeCompare(tvPlayerName(y.player_id)));
  const goals = teamEvents.goalsByFixture.get(f.id) || [];

  const goalsHtml = goals.length
    ? goals.map((g, i) => `
        <li class="report-goal">
          <span class="report-goal__n num">${i + 1}</span>
          <span class="report-goal__main">
            ${g.own_goal ? `<span class="report-goal__who">Own goal</span><span class="team-muted">Theirs</span>`
              : g.scorer_player_id ? `<button type="button" class="team-link report-goal__who" data-player-page="${g.scorer_player_id}">${escapeHtml(tvPlayerName(g.scorer_player_id))}</button>
                <span class="team-muted">${g.assist_player_id ? `Assist ${escapeHtml(tvPlayerName(g.assist_player_id))}` : "No assist"}</span>`
              : `<span class="report-goal__who">Scorer not recorded</span>`}
          </span>
          ${g.description ? `
            ${tvGoalTold(f.id, g) ? `<button type="button" class="chip report-goal__play" data-goal-replay="${i}" aria-expanded="false" aria-label="Play goal ${i + 1}">▶︎</button>` : ""}
            <p class="report-goal__how">${escapeHtml(g.description)}</p>
            <div class="goal-replay" hidden></div>` : ""}
        </li>`).join("")
    : tvScorerLine(f.id)
      ? `<li class="report-goal"><span class="report-goal__main"><span class="report-goal__who">${escapeHtml(tvScorerLine(f.id))}</span><span class="team-muted">Entered as totals, so the order and assists aren't linked.</span></span></li>`
      : `<li class="report-goal"><span class="team-muted">${f.goals_for ? "No scorers recorded." : "No goals for us."}</span></li>`;

  const award = (flag, votes, title) => {
    // DOTD can go to someone who wasn't playing.
    const offSquad = flag === "is_dotd" ? teamEvents.offSquadByFixture?.get(f.id) || [] : [];
    // MOTM can be shared, so there may be more than one winner: one card each.
    const winners = [...apps, ...offSquad].filter(x => x[flag]);
    if (!winners.length) return "";
    const label = winners.length > 1 ? `Joint ${title.charAt(0).toLowerCase()}${title.slice(1)}` : title;
    // Everyone else who got votes, so a close call shows as one. Shown once,
    // under the last winner's card.
    const others = [...apps, ...offSquad]
      .filter(x => x[votes] > 0 && !winners.includes(x))
      .sort((x, y) => y[votes] - x[votes])
      .map(x => `${escapeHtml(tvShortName(x.player_id))} ${x[votes]}`).join(" · ");
    return winners.map((a, i) => {
      const notes = [a[votes] ? `${a[votes]} vote${a[votes] === 1 ? "" : "s"}` : "", a.played === false ? "not playing" : ""].filter(Boolean).join(" · ");
      const last = i === winners.length - 1;
      return `
      <button type="button" class="card team-award" data-player-page="${a.player_id}">
        <span class="label">${label}</span>
        <span class="team-award__who">${escapeHtml(tvPlayerName(a.player_id))}</span>
        ${notes ? `<span class="team-muted">${notes}</span>` : ""}
        ${last && others ? `<span class="team-muted team-award__others">Also: ${others}</span>` : ""}
      </button>`;
    }).join("");
  };
  const awards = award("is_motm", "motm_votes", "Man of the match") + award("is_dotd", "dotd_votes", "DOTD");
  const cards = apps.filter(a => a.yellow_cards || a.red_card)
    .map(a => `${a.red_card ? "🟥" : "🟨"} ${escapeHtml(tvShortName(a.player_id))}`).join(" · ");
  const extras = [f.venue ? `Venue: ${escapeHtml(f.venue)}` : "", f.kit ? `Kit: ${escapeHtml(f.kit)}` : ""].filter(Boolean).join(" · ");

  return `
    <button type="button" class="team-link" data-team-nav="back">← Back</button>
    <div class="card report-head">
      <p class="label">${formatFixtureDate(f.date, true)} · ${f.is_home ? "Home" : "Away"}</p>
      <div class="report-score">
        <span class="report-side">${tvBadgeHtml(team, "team-badge--sm")}<span>${escapeHtml(team.name)}</span></span>
        <span class="report-score__n num">${outcome ? `${f.goals_for}–${f.goals_against}` : "v"}</span>
        <span class="report-side"><span class="team-badge team-badge--sm team-badge--opp" aria-hidden="true">${escapeHtml(tvInitialsOf(f.opponent || "?"))}</span><span>${opponentName(f)}</span></span>
      </div>
      ${outcome ? `<p class="report-result"><span class="team-tag" data-outcome="${outcome}">${tvOutcomeWord(outcome)}</span></p>` : ""}
    </div>

    <p class="label section-label">Our goals</p>
    <div class="card" style="padding-top:4px;padding-bottom:4px;"><ol class="report-goals">${goalsHtml}</ol></div>

    ${awards ? `<div class="team-awards">${awards}</div>` : ""}
    ${cards ? `<div class="card team-card"><div class="card-head"><p class="label">Cards</p><span>${cards}</span></div></div>` : ""}

    ${apps.length ? `
      <p class="label section-label">Squad · ${apps.length}</p>
      <div class="chips team-squad-chips">
        ${apps.map(a => `<button type="button" class="chip" data-player-page="${a.player_id}">${escapeHtml(tvPlayerName(a.player_id))}</button>`).join("")}
      </div>` : ""}
    ${tvLineupHtml(f)}
    ${mxReportHtml(team, f)}
    ${extras ? `<p class="team-muted">${extras}</p>` : ""}
    <button type="button" class="btn btn--ghost" data-add-result-fixture="${f.id}">Edit result</button>
    <button type="button" class="team-link team-link--small history-open" data-team-history="${f.id}">Change history</button>
  `;
}

// The line-up on a match report: the formation on a pitch if one was saved,
// otherwise a way to add one after the fact (the team sheet screen, which for
// a past game starts from who played).
function tvLineupHtml(f) {
  const lineup = teamEvents.lineups?.get(f.id);
  if (!lineup) {
    return `
      <p class="label section-label">Line-up</p>
      <div class="card team-card">
        <p class="team-muted">No formation recorded for this game.</p>
        <button type="button" class="btn btn--ghost btn--sm" data-team-sheet-fixture="${f.id}">+ Add line-up</button>
      </div>`;
  }
  const names = lineup.slots.map(id => (id ? tvPlayerName(id) : null));
  const subs = (lineup.subs || []).map(sb => ({ name: tvPlayerName(sb.playerId), role: sb.role }));
  return `
    <div class="card-head squad-head">
      <p class="label">Line-up · <span class="num">${lineup.formation}</span></p>
      <button type="button" class="team-link team-link--small" data-team-sheet-fixture="${f.id}">Edit</button>
    </div>
    ${formationPitchHtml(lineup.formation, names, subs, teamEvents.shortName)}`;
}

// Longest run of consecutive items passing `test` (items oldest first).
function tvLongestRun(items, test) {
  let best = 0, cur = 0;
  items.forEach(x => { cur = test(x) ? cur + 1 : 0; best = Math.max(best, cur); });
  return best;
}

// Each player's longest run of consecutive appearances with a goal, across
// the given games. Counts the games they played, so a week out doesn't end
// a run. Only runs of 2+ are returned, best first.
function tvScoringRunsFor(fixtures) {
  const byId = new Map(fixtures.filter(fixtureCounts).map(f => [f.id, f]));
  const out = [];
  (teamEvents?.appsByPlayer || new Map()).forEach((apps, pid) => {
    const games = apps.filter(a => byId.has(a.fixture_id))
      .sort((x, y) => byId.get(x.fixture_id).date.localeCompare(byId.get(y.fixture_id).date));
    const best = tvLongestRun(games, a => (a.goals || 0) > 0);
    if (best >= 2) out.push({ id: pid, name: tvPlayerName(pid), best });
  });
  return out.sort((x, y) => y.best - x.best || x.name.localeCompare(y.name));
}

// W-D-L from the games a player played in (only games the app has, so in
// seasons kept as the club's totals it can cover fewer games than their apps).
function tvPlayerRecord(fixtures, playerId) {
  const byId = new Map(fixtures.filter(fixtureCounts).map(f => [f.id, f]));
  const rec = { p: 0, w: 0, d: 0, l: 0 };
  (teamEvents?.appsByPlayer?.get(playerId) || []).forEach(a => {
    const f = byId.get(a.fixture_id);
    if (!f) return;
    const o = fixtureOutcome(f);
    rec.p += 1;
    if (o === "W") rec.w += 1; else if (o === "D") rec.d += 1; else if (o === "L") rec.l += 1;
  });
  return rec;
}

const TV_SQUAD_SORTS = [
  { id: "apps", label: "Apps" },
  { id: "goals", label: "Goals" },
  { id: "assists", label: "Assists" }
];

// --- Squad ----------------------------------------------------------------------------

function tvSquadHtml(team, fixtures) {
  // Ties fall back to apps, then name, whichever column leads.
  const key = TV_SQUAD_SORTS.some(o => o.id === teamSquadSort) ? teamSquadSort : "apps";
  const stats = tvPlayerStatsFor(fixtures).sort((x, y) => y[key] - x[key] || y.apps - x.apps || y.goals - x.goals || x.name.localeCompare(y.name));
  const q = teamSquadQuery.trim().toLowerCase();
  const shown = q ? stats.filter(p => p.name.toLowerCase().includes(q)) : stats;

  const rows = shown.map(p => `
    <button type="button" class="squad-row" data-player-page="${p.id}">
      <span class="team-avatar" aria-hidden="true">${escapeHtml(tvInitialsOf(p.name))}</span>
      <span class="squad-row__name">${escapeHtml(p.name)}</span>
      <span class="squad-row__nums num"><span>${p.apps}</span><span>${p.goals || "–"}</span><span>${p.assists || "–"}</span></span>
    </button>`).join("");

  return `
    <label class="field team-search">
      <span class="sr-only">Find a player</span>
      <input type="search" id="team-squad-search" placeholder="Find a player" value="${escapeHtml(teamSquadQuery)}" autocomplete="off">
    </label>
    ${stats.length ? `
      <div class="chips squad-sort" role="group" aria-label="Sort players by">
        <span class="label">Sort by</span>
        ${TV_SQUAD_SORTS.map(o => `<button type="button" class="chip" data-squad-sort="${o.id}" aria-pressed="${o.id === key}">${o.label}</button>`).join("")}
      </div>
      <div class="card-head squad-head">
        <p class="label">${tvPeriodLabel()} · ${stats.length} player${stats.length === 1 ? "" : "s"}</p>
        <span class="squad-row__nums label"><span>Apps</span><span>G</span><span>A</span></span>
      </div>
      <div class="card" style="padding-top:4px;padding-bottom:4px;">
        ${rows || `<p class="empty-state" style="padding:8px;">No one called “${escapeHtml(teamSquadQuery)}”.</p>`}
      </div>` : `<div class="card"><p class="empty-state" style="padding:8px;">No appearances recorded in ${tvPeriodLabel()}.</p></div>`}

    <details class="card team-members">
      <summary class="label">Members (${team.members.length}) · Invite code <span class="num" style="color:var(--text);">${escapeHtml(team.invite_code)}</span></summary>
      ${team.members.map(m => `
        <div class="fixture-row">
          <span>${escapeHtml(m.profiles?.display_name || "Unnamed player")}</span>
          <span class="label">${escapeHtml(m.role)}</span>
        </div>
      `).join("")}
    </details>
    <button type="button" class="btn btn--ghost" data-team-action="leave">Leave team</button>
  `;
}

// --- Player page -------------------------------------------------------------------------

function tvPlayerPageHtml(team, playerId) {
  const name = tvPlayerName(playerId);
  const fixtures = tvPeriodFixtures(team);
  const mine = tvPlayerStatsFor(fixtures).find(p => p.id === playerId) || { apps: 0, goals: 0, assists: 0, motm: 0, dotd: 0, cleanSheets: 0 };
  const record = tvPlayerRecord(fixtures, playerId);
  const winPct = record.p ? Math.round((record.w / record.p) * 100) : null;
  const perGame = mine.apps ? (mine.goals / mine.apps).toFixed(2) : null;
  const scoringRun = tvScoringRunsFor(fixtures).find(r => r.id === playerId)?.best || 0;
  const byId = new Map(team.fixtures.map(f => [f.id, f]));
  const myApps = (teamEvents.appsByPlayer.get(playerId) || [])
    .map(a => ({ a, f: byId.get(a.fixture_id) }))
    .filter(x => x.f && fixtureCounts(x.f))
    .sort((x, y) => y.f.date.localeCompare(x.f.date));

  const contribution = (a) => [
    a.goals ? `${a.goals} goal${a.goals === 1 ? "" : "s"}` : "",
    a.assists ? `${a.assists} assist${a.assists === 1 ? "" : "s"}` : "",
    a.is_motm ? "MOTM" : ""
  ].filter(Boolean).join(", ") || "–";
  const lastFive = myApps.slice(0, 5).map(({ a, f }) => `
    <button type="button" class="fixture-row fixture-row--result" data-match-report="${f.id}">
      ${tvPipHtml(fixtureOutcome(f))}
      <span class="fixture-row__main">
        <span class="fixture-row__opp">${opponentName(f)} <span class="num">${f.goals_for}–${f.goals_against}</span></span>
        <span class="team-muted team-row-sub">${formatFixtureDate(f.date, true)}</span>
      </span>
      <span class="team-muted">${contribution(a)}</span>
    </button>`).join("");

  const partners = tvPartnershipsFor(fixtures, playerId).pairs.slice(0, 5).map(p => {
    const text = p.scorerId === playerId
      ? `Set up by ${escapeHtml(tvPlayerName(p.assistId))}`
      : `Set up ${escapeHtml(tvPlayerName(p.scorerId))}`;
    return `<li><span>${text}</span><span class="num partner-list__count">${p.count}</span></li>`;
  }).join("");

  // Season by season, newest first, plus a total.
  const seasons = new Map();
  const blank = () => ({ apps: 0, goals: 0, assists: 0, motm: 0, dotd: 0, cs: 0 });
  myApps.forEach(({ a, f }) => {
    const y = seasonStartYear(f.date);
    if (tvIsOfficial(y)) return; // the club's totals below
    const row = seasons.get(y) || blank();
    row.apps += 1; row.goals += a.goals || 0; row.assists += a.assists || 0;
    row.motm += a.is_motm ? 1 : 0; row.dotd += a.is_dotd ? 1 : 0;
    seasons.set(y, row);
  });
  (teamEvents.offSquad || []).filter(a => a.player_id === playerId && a.is_dotd).forEach(a => {
    const f = byId.get(a.fixture_id);
    if (!f || !fixtureCounts(f)) return;
    const y = seasonStartYear(f.date);
    if (tvIsOfficial(y)) return;
    if (!seasons.has(y)) seasons.set(y, blank());
    seasons.get(y).dotd += 1;
  });
  (teamEvents.officialPlayers || new Map()).forEach((rows, y) => {
    const t = rows.get(playerId);
    if (!t) return;
    seasons.set(y, { apps: t.apps, goals: t.goals, assists: t.assists, motm: t.motm, dotd: t.dotd, cs: 0 });
  });
  const myCleanSheets = tvCleanSheetsFor(team.fixtures).filter(c => c.playerId === playerId);
  const estimatedCs = myCleanSheets.filter(c => c.estimated).length;
  myCleanSheets.forEach(({ fixture }) => {
    const y = seasonStartYear(fixture.date);
    if (!seasons.has(y)) seasons.set(y, blank());
    seasons.get(y).cs += 1;
  });
  const total = [...seasons.values()].reduce((t, r) => {
    Object.keys(t).forEach(k => { t[k] += r[k]; });
    return t;
  }, blank());
  const seasonRows = [...seasons.entries()].sort((x, y) => y[0] - x[0])
    .map(([y, r]) => [seasonLabel(y), r]).concat(seasons.size > 1 ? [["All time", total]] : [])
    .map(([label, r]) => `<tr><td>${label}</td><td class="num">${r.apps}</td><td class="num">${r.goals || ""}</td><td class="num">${r.assists || ""}</td><td class="num">${r.motm || ""}</td><td class="num">${r.dotd || ""}</td><td class="num">${r.cs || ""}</td></tr>`).join("");
  const firstSeason = seasons.size ? seasonLabel(Math.min(...seasons.keys())) : null;
  // All time under the name; the chosen season (or all time) in the card.
  const usual = tvUsualPositionText(tvPositionsFor(team.fixtures, playerId));
  const positionsCard = tvPositionsHtml(tvPositionsFor(fixtures, playerId));

  return `
    <button type="button" class="team-link" data-team-nav="back">← Back</button>
    <div class="player-id">
      <span class="team-avatar team-avatar--lg" aria-hidden="true">${escapeHtml(tvInitialsOf(name))}</span>
      <div style="min-width:0;">
        <h3 class="player-id__name">${escapeHtml(name)}</h3>
        <p class="team-muted">${total.apps} app${total.apps === 1 ? "" : "s"}${firstSeason ? ` since ${firstSeason}` : ""}</p>
        ${usual ? `<p class="team-muted player-id__usual">${usual}</p>` : ""}
      </div>
    </div>
    <p class="label section-label">${tvPeriodLabel()}</p>
    <div class="team-leaders">
      ${[["Apps", mine.apps], ["Goals", mine.goals], ["Assists", mine.assists], ["MOTM", mine.motm], ["DOTD", mine.dotd], ["Clean sheets", mine.cleanSheets]].map(([l, n]) => `
        <div class="card team-leader"><span class="label">${l}</span><span class="team-leader__n num">${n}</span></div>`).join("")}
    </div>
    ${record.p ? `
      <div class="card team-card">
        <div class="stats">
          <div><span class="stat-value num">${recordText(record)}</span><p class="label">W–D–L</p></div>
          <div><span class="stat-value num">${winPct}%</span><p class="label">Win rate</p></div>
          <div><span class="stat-value num">${perGame ?? "–"}</span><p class="label">Goals per game</p></div>
        </div>
        ${scoringRun ? `<p class="team-muted" style="margin-top:8px;">Longest scoring run: <span class="num">${scoringRun}</span> games in a row</p>` : ""}
        ${record.p < mine.apps ? `<p class="insight-note" style="margin-top:8px;">W–D–L and win rate from the ${record.p} of ${mine.apps} games the app has.</p>` : ""}
      </div>` : ""}
    ${positionsCard ? `<p class="label section-label">Positions · ${tvPeriodLabel()}</p>${positionsCard}` : ""}
    ${lastFive ? `<p class="label section-label">Last five games</p><div class="card" style="padding-top:4px;padding-bottom:4px;">${lastFive}</div>` : ""}
    ${partners ? `<p class="label section-label">Partnerships · ${tvPeriodLabel()}</p><div class="card"><ul class="partner-list">${partners}</ul></div>` : ""}
    ${seasonRows ? `
      <p class="label section-label">By season</p>
      <div class="card">
        <div class="table-scroll">
          <table class="season-table season-table--wide">
            <thead><tr><th>Season</th><th>Apps</th><th>G</th><th>A</th><th>MOTM</th><th>DOTD</th><th><abbr title="Clean sheets">CS</abbr></th></tr></thead>
            <tbody>${seasonRows}</tbody>
          </table>
        </div>
        <p class="insight-note" style="margin-top:8px;">Clean sheets go to the keeper and defenders (subs too, if given GK or DEF). In games without a saved line-up, they go to anyone who played and usually plays at the back.${estimatedCs ? ` ${estimatedCs} of ${escapeHtml(name)}'s are estimated that way.` : ""}</p>
      </div>` : ""}
  `;
}

// --- Stats -------------------------------------------------------------------------------

// Full-Time refuses requests from servers (403), so rather than copying the
// table into the app, link to it. Opens Full-Time in the browser, where it
// works as normal.
// The Full-Time link, or null if the team has no (valid) one.
function tvLeagueUrl(team) {
  try {
    const url = new URL(team.league_table_url);
    return url.protocol === "https:" && url.hostname === "fulltime.thefa.com" ? url.toString() : null;
  } catch (_) { return null; }
}

function tvLeagueHtml(team) {
  const url = tvLeagueUrl(team);
  return `
    ${url ? `
    <a class="card league-link" href="${escapeHtml(url)}" target="_blank" rel="noopener">
      <span>
        <span class="label">League table</span>
        <span class="league-link__title">See the table on FA Full-Time</span>
      </span>
      <span class="league-link__arrow" aria-hidden="true">↗</span>
    </a>` : ""}
    <div data-league-shot-slot>${tvLeagueShotHtml(team)}</div>`;
}

// --- League table screenshot ----------------------------------------------------
//
// A screenshot of the table someone in the team uploaded, for a quick look
// without leaving the app. It goes stale, so it always says when it was
// uploaded (on the card, and stamped onto the image itself) and points at
// Full-Time for the latest. Stored in the private "league-tables" bucket at
// <team_id>/<upload time in ms>.jpg; the time in the name is the "uploaded".

const LEAGUE_SHOT_BUCKET = "league-tables";
let tvLeagueShot = null; // { teamId, loading } | { teamId, path, at, url } | { teamId, none: true } | { teamId, error: true }

function tvShotWhen(at) {
  return new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function tvLeagueShotHtml(team) {
  const shot = tvLeagueShot?.teamId === team.id ? tvLeagueShot : null;
  if (!shot) { tvLoadLeagueShot(team.id); return ""; }
  if (shot.loading || shot.error) return "";
  const input = `<input type="file" id="league-shot-input" accept="image/*" hidden>`;
  if (shot.none) {
    return `
      <div class="card league-shot league-shot--empty">
        <p class="team-muted" style="margin:0;">Add a screenshot of the table so it's here at a glance.</p>
        <button type="button" class="btn btn--ghost btn--sm" data-league-shot-add>Upload a screenshot</button>
        ${input}
      </div>`;
  }
  const url = tvLeagueUrl(team);
  const daysOld = Math.floor((Date.now() - shot.at) / 86400000);
  return `
    <div class="card league-shot">
      <div class="league-shot__stamp" role="note">
        <p class="league-shot__when">Screenshot from ${tvShotWhen(shot.at)}${daysOld >= 1 ? ` · ${daysOld} day${daysOld === 1 ? "" : "s"} ago` : ""}</p>
        <p class="league-shot__warn">It may be out of date. ${url
          ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">Check the latest table on FA Full-Time ↗</a>`
          : "Check the league's website for the latest table."}</p>
      </div>
      <a href="${escapeHtml(shot.url)}" target="_blank" rel="noopener" class="league-shot__img-link">
        <img class="league-shot__img" src="${escapeHtml(shot.url)}" alt="League table screenshot from ${tvShotWhen(shot.at)}" loading="lazy">
      </a>
      <div class="league-shot__actions">
        <button type="button" class="team-link team-link--small" data-league-shot-add>Replace screenshot</button>
        <button type="button" class="team-link team-link--small" data-league-shot-remove>Remove</button>
      </div>
      ${input}
    </div>`;
}

// Swap in the screenshot card where it's shown, without redrawing the page.
function tvRepaintLeagueShot() {
  const slot = document.querySelector("[data-league-shot-slot]");
  if (slot && currentTeamDetail) slot.innerHTML = tvLeagueShotHtml(currentTeamDetail);
}

async function tvLoadLeagueShot(teamId) {
  if (tvLeagueShot?.teamId === teamId && tvLeagueShot.loading) return;
  tvLeagueShot = { teamId, loading: true };
  const bucket = supabaseClient.storage.from(LEAGUE_SHOT_BUCKET);
  const { data, error } = await bucket.list(teamId, { limit: 100 });
  if (error) {
    // Most likely the bucket's migration hasn't been run: just show no screenshot.
    console.error("Failed to look for a league table screenshot:", error);
    tvLeagueShot = { teamId, error: true };
    return;
  }
  const newest = (data || [])
    .map(o => ({ name: o.name, at: Number(o.name.replace(/\.jpg$/, "")) }))
    .filter(o => Number.isFinite(o.at))
    .sort((a, b) => b.at - a.at)[0];
  if (!newest) {
    tvLeagueShot = { teamId, none: true };
  } else {
    const path = `${teamId}/${newest.name}`;
    // Private bucket, so a link that works for a day (plenty for a visit).
    const { data: signed, error: signError } = await bucket.createSignedUrl(path, 86400);
    tvLeagueShot = signError
      ? { teamId, error: true }
      : { teamId, path, at: newest.at, url: signed.signedUrl };
    if (signError) console.error("Failed to open the league table screenshot:", signError);
  }
  if (currentTeamDetail?.id === teamId) tvRepaintLeagueShot();
}

// Shrinks the screenshot to a sensible size and stamps the date across the
// top, so even opened on its own it says how old it is.
async function tvLeagueShotBlob(file, at) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / bitmap.width);
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const band = Math.max(56, Math.round(w * 0.075));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h + band;
  const ctx = canvas.getContext("2d");
  const css = getComputedStyle(document.documentElement);
  const token = (name) => css.getPropertyValue(name).trim();
  ctx.fillStyle = token("--surface");
  ctx.fillRect(0, 0, w, band);
  ctx.drawImage(bitmap, 0, band, w, h);
  const pad = Math.round(band * 0.28);
  ctx.textBaseline = "top";
  ctx.fillStyle = token("--text");
  ctx.font = `700 ${Math.round(band * 0.3)}px ${token("--font-ui")}`;
  ctx.fillText(`Table as of ${tvShotWhen(at)}`, pad, Math.round(band * 0.16), w - pad * 2);
  ctx.fillStyle = token("--muted");
  ctx.font = `400 ${Math.round(band * 0.22)}px ${token("--font-ui")}`;
  ctx.fillText("May be out of date: check the league website for the latest", pad, Math.round(band * 0.56), w - pad * 2);
  return await new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Couldn't read that image"))), "image/jpeg", 0.85));
}

async function tvUploadLeagueShot(team, file) {
  const slot = document.querySelector("[data-league-shot-slot]");
  if (slot) slot.innerHTML = `<div class="card league-shot"><p class="team-muted" style="margin:0;">Uploading the screenshot…</p></div>`;
  const at = Date.now();
  const path = `${team.id}/${at}.jpg`;
  const bucket = supabaseClient.storage.from(LEAGUE_SHOT_BUCKET);
  let error;
  try {
    const blob = await tvLeagueShotBlob(file, at);
    ({ error } = await bucket.upload(path, blob, { contentType: "image/jpeg" }));
  } catch (e) { error = e; }
  if (error) {
    console.error("Failed to upload the league table screenshot:", error);
    alert("Couldn't upload that screenshot. Try again, or try a different image.");
    tvRepaintLeagueShot();
    return;
  }
  // Only the newest is shown, so clear out the old ones. If this fails the
  // new one still shows; the old file just lingers.
  const { data: old } = await bucket.list(team.id, { limit: 100 });
  const stale = (old || []).map(o => `${team.id}/${o.name}`).filter(p => p !== path);
  if (stale.length) {
    const { error: removeError } = await bucket.remove(stale);
    if (removeError) console.error("Failed to remove the old screenshot:", removeError);
  }
  tvLeagueShot = null;
  await tvLoadLeagueShot(team.id);
}

async function tvRemoveLeagueShot(team) {
  if (!confirm("Remove the league table screenshot?")) return;
  const bucket = supabaseClient.storage.from(LEAGUE_SHOT_BUCKET);
  const { data } = await bucket.list(team.id, { limit: 100 });
  const paths = (data || []).map(o => `${team.id}/${o.name}`);
  const { error } = paths.length ? await bucket.remove(paths) : { error: null };
  if (error) {
    console.error("Failed to remove the league table screenshot:", error);
    alert("Couldn't remove the screenshot. Try again.");
    return;
  }
  tvLeagueShot = { teamId: team.id, none: true };
  tvRepaintLeagueShot();
}

function tvStatsHtml(team, fixtures) {
  const allTime = teamViewSeason === "all";
  const played = fixtures.filter(fixtureCounts);
  const league = tvLeagueHtml(team);
  if (!played.length) return `${league}<div class="card"><p class="empty-state" style="padding:8px;">No results in ${tvPeriodLabel()} yet.</p></div>`;

  const { cleanSheets } = teamRecord(played);
  const officialNote = tvOfficialNoteHtml(team);
  const home = teamRecord(played.filter(f => f.is_home));
  const away = teamRecord(played.filter(f => !f.is_home));
  const runs = teamRuns([...played].reverse());
  const csRun = tvLongestRun([...played].reverse(), f => f.goals_against === 0);
  const scoredRun = tvLongestRun([...played].reverse(), f => f.goals_for > 0);
  const scoringRuns = tvScoringRunsFor(fixtures).slice(0, 5);
  const bigWin = widestMargin(played, "W");
  const bigLoss = widestMargin(played, "L");
  const marginLine = (f) => f
    ? `<span><span class="num team-margins__score">${f.goals_for}–${f.goals_against}</span> v ${f.opponent ? escapeHtml(f.opponent) : "unknown opponent"}${allTime ? ` <span class="team-margins__when">· ${seasonLabel(seasonStartYear(f.date))}</span>` : ""}</span>`
    : `<span class="team-margins__when">None yet</span>`;

  const stats = tvSortRows(tvPlayerStatsFor(fixtures), "players", TV_PLAYER_COLS,
    (x, y) => y.goals - x.goals || y.assists - x.assists || y.apps - x.apps || x.name.localeCompare(y.name));
  const { pairs, linkedGames } = tvPartnershipsFor(fixtures);
  const h2h = allTime ? tvSortRows(headToHead(played), "opponents", TV_OPP_COLS,
    (x, y) => y.p - x.p || (y.w - y.l) - (x.w - x.l) || x.name.localeCompare(y.name)) : [];

  return `
    ${league}
    <div class="card team-card">
      <p class="label">Runs · ${tvPeriodLabel()}</p>
      <p class="team-run">${runs.current}</p>
      <div class="stats">
        <div><span class="stat-value num">${runs.bestWins}</span><p class="label">Most wins in a row</p></div>
        <div><span class="stat-value num">${runs.bestUnbeaten}</span><p class="label">Longest unbeaten</p></div>
      </div>
      <div class="stats">
        <div><span class="stat-value num">${csRun}</span><p class="label">Clean sheets in a row</p></div>
        <div><span class="stat-value num">${scoredRun}</span><p class="label">Scored in, in a row</p></div>
      </div>
      <div class="stats">
        <div><span class="stat-value num">${recordText(home)}</span><p class="label">Home (${home.p})</p></div>
        <div><span class="stat-value num">${recordText(away)}</span><p class="label">Away (${away.p})</p></div>
        <div><span class="stat-value num">${cleanSheets}</span><p class="label">Clean sheets</p></div>
      </div>
      <div class="team-margins">
        <p><span class="label">Biggest win</span> ${marginLine(bigWin)}</p>
        <p><span class="label">Heaviest defeat</span> ${marginLine(bigLoss)}</p>
      </div>
    </div>

    ${stats.length ? `
      <p class="label section-label">Players</p>
      <div class="card">
        ${officialNote}
        <div class="table-scroll" data-scroll-key="players">
          <table class="season-table season-table--wide">
            <thead>${tvSortHeadHtml("players", TV_PLAYER_COLS)}</thead>
            <tbody>
              ${stats.map(p => `
                <tr>
                  <td><button type="button" class="team-link team-link--cell" data-player-page="${p.id}" aria-label="${escapeHtml(p.name)}">${escapeHtml(tvShortName(p.id))}</button></td>
                  <td class="num">${p.apps}</td>
                  <td class="num">${p.goals || ""}</td>
                  <td class="num">${p.assists || ""}</td>
                  <td class="num">${p.motm || ""}</td>
                  <td class="num">${p.dotd || ""}</td>
                  <td class="num">${p.cleanSheets || ""}</td>
                </tr>`).join("")}
            </tbody>
          </table>
        </div>
        <p class="insight-note" style="margin-top:8px;">Tap a heading to sort. CS: clean sheets, for the keeper and defenders (subs too, if given GK or DEF). In games without a saved line-up, they go to anyone who played and usually plays at the back.</p>
      </div>` : ""}

    ${scoringRuns.length ? `
      <p class="label section-label">Scoring runs</p>
      <div class="card">
        <ul class="partner-list">
          ${scoringRuns.map(r => `
            <li>
              <button type="button" class="team-link" data-player-page="${r.id}">${escapeHtml(tvShortName(r.id))}</button>
              <span class="num partner-list__count">${r.best}</span>
            </li>`).join("")}
        </ul>
        <p class="insight-note" style="margin-top:8px;">Most games in a row with a goal, counting only the games each player played.</p>
      </div>` : ""}

    <p class="label section-label">Partnerships</p>
    <div class="card">
      ${pairs.length ? `
        <ul class="partner-list">
          ${pairs.slice(0, PARTNERSHIPS_SHOWN).map(p => `
            <li>
              <span class="partner-list__names">${escapeHtml(tvShortName(p.assistId))} <span class="partner-list__arrow" aria-label="set up">→</span> ${escapeHtml(tvShortName(p.scorerId))}</span>
              <span class="num partner-list__count">${p.count}</span>
            </li>`).join("")}
        </ul>
        ${linkedGames < played.length ? `<p class="insight-note" style="margin-top:8px;">From ${linkedGames} of ${played.length} games: only results entered goal by goal link each assist to its goal.</p>` : ""}
      ` : `<p class="empty-state" style="padding:8px;">No linked goals yet. Pick the scorer and assist for each goal when entering a result, and who sets up whom shows here.</p>`}
    </div>

    ${h2h.length ? `
      <p class="label section-label">Opponents</p>
      <div class="card">
        <table class="season-table h2h-table">
          <thead>${tvSortHeadHtml("opponents", TV_OPP_COLS)}</thead>
          <tbody>
            ${h2h.map(o => `
              <tr>
                <td>${escapeHtml(o.name)}</td>
                <td class="num">${o.p}</td>
                <td class="num">${recordText(o)}</td>
                <td class="num">${o.gf - o.ga > 0 ? "+" : ""}${o.gf - o.ga}</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>` : ""}
  `;
}

// --- Sortable Stats tables --------------------------------------------------------------
//
// Tap a column header to sort by it (biggest first; names A–Z); tap it again
// to flip. Ties fall back to each table's usual order, so an equal column
// still reads sensibly.

const TV_PLAYER_COLS = [
  // By the name as shown in the table (often a surname), not the full name.
  { id: "name", label: "Player", value: p => tvShortName(p.id) },
  { id: "apps", label: "Apps", value: p => p.apps },
  { id: "goals", label: "G", title: "Goals", value: p => p.goals },
  { id: "assists", label: "A", title: "Assists", value: p => p.assists },
  { id: "motm", label: "MOTM", title: "Man of the match", value: p => p.motm },
  { id: "dotd", label: "DOTD", value: p => p.dotd },
  { id: "cleanSheets", label: "CS", title: "Clean sheets", value: p => p.cleanSheets }
];
const TV_OPP_COLS = [
  { id: "name", label: "Opponent", value: o => o.name },
  { id: "p", label: "P", title: "Played", value: o => o.p },
  // W–D–L as a single number: league points, so a win outranks two draws.
  { id: "record", label: "W–D–L", title: "Won, drawn, lost", value: o => o.w * 3 + o.d },
  { id: "gd", label: "GD", title: "Goal difference", value: o => o.gf - o.ga }
];

function tvDefaultStatsSort() {
  return { players: { key: "goals", dir: "desc" }, opponents: { key: "p", dir: "desc" } };
}

function tvSortRows(rows, table, cols, tiebreak) {
  const { key, dir } = teamStatsSort[table];
  const col = cols.find(c => c.id === key);
  if (!col) return rows.sort(tiebreak);
  const sign = dir === "asc" ? 1 : -1;
  return rows.sort((x, y) => {
    const a = col.value(x), b = col.value(y);
    const c = typeof a === "string" ? a.localeCompare(b) : (a || 0) - (b || 0);
    return c * sign || tiebreak(x, y);
  });
}

function tvSortHeadHtml(table, cols) {
  const { key, dir } = teamStatsSort[table];
  return `<tr>${cols.map(c => {
    const on = c.id === key;
    const label = c.title ? `<abbr title="${c.title}">${c.label}</abbr>` : c.label;
    return `<th ${on ? `aria-sort="${dir === "asc" ? "ascending" : "descending"}"` : ""}>
      <button type="button" class="th-sort" data-stats-sort="${table}:${c.id}" aria-label="Sort by ${c.title || c.label}">${label}<span class="th-sort__arrow" aria-hidden="true">${on ? (dir === "asc" ? "▲" : "▼") : ""}</span></button>
    </th>`;
  }).join("")}</tr>`;
}

// --- Awards ---------------------------------------------------------------------------
//
// MOTM and DOTD: who won them and how the votes went. Wins use the same
// numbers as the Stats tab (the club's totals for official seasons). Votes
// come from two places: season totals from the club's records
// (player_season_votes, which cover a season up to `votes_up_to`), and
// votes tallied game by game in result entry for every game after that.
// Seasons with neither show winners without votes, and the tab says so.

// Per player: awards won and votes received in the given games, plus how
// many of those games had any votes counted.
function tvAwardsFor(fixtures) {
  const played = fixtures.filter(fixtureCounts);
  const ids = new Set(played.map(f => f.id));
  const rows = new Map();
  const rowFor = (pid) => {
    if (!rows.has(pid)) rows.set(pid, { id: pid, name: tvPlayerName(pid), motm: 0, dotd: 0, motmVotes: 0, dotdVotes: 0 });
    return rows.get(pid);
  };
  tvPlayerStatsFor(fixtures).forEach(p => {
    if (p.motm || p.dotd) Object.assign(rowFor(p.id), { motm: p.motm, dotd: p.dotd });
  });
  const voted = { motm: new Set(), dotd: new Set() };
  // Games the club's season totals already cover: their own votes would be
  // counted twice, so they're skipped here and the totals added instead.
  const seasons = new Set(played.map(f => seasonStartYear(f.date)).concat(tvPeriodOfficialYears()));
  const sheet = [...seasons].map(y => [y, teamEvents?.seasonVotes?.get(y)]).filter(([, v]) => v);
  const covered = new Set(played.filter(f => {
    const v = teamEvents?.seasonVotes?.get(seasonStartYear(f.date));
    return v && (!v.upTo || f.date <= v.upTo);
  }).map(f => f.id));
  covered.forEach(id => { voted.motm.add(id); voted.dotd.add(id); });
  sheet.forEach(([, v]) => v.byPlayer.forEach((t, pid) => {
    rowFor(pid).motmVotes += t.motm;
    rowFor(pid).dotdVotes += t.dotd;
  }));
  [...(teamEvents?.apps || []), ...(teamEvents?.offSquad || [])]
    .filter(a => ids.has(a.fixture_id) && !covered.has(a.fixture_id))
    .forEach(a => {
      if (a.motm_votes > 0) { rowFor(a.player_id).motmVotes += a.motm_votes; voted.motm.add(a.fixture_id); }
      if (a.dotd_votes > 0) { rowFor(a.player_id).dotdVotes += a.dotd_votes; voted.dotd.add(a.fixture_id); }
    });
  return { rows: [...rows.values()], played, voted, sheet };
}

function tvAwardTableHtml(rows, won, votes, title, votedGames, playedCount) {
  const list = rows.filter(r => r[won] || r[votes])
    .sort((x, y) => y[won] - x[won] || y[votes] - x[votes] || x.name.localeCompare(y.name));
  if (!list.length) return "";
  const note = votedGames === 0
    ? `No ${title} votes recorded in ${tvPeriodLabel()}, only the winners.`
    : votedGames < playedCount
      ? `Votes from ${votedGames} of ${playedCount} games. Wins count every game.`
      : "";
  return `
    <p class="label section-label">${title}</p>
    <div class="card">
      <table class="season-table">
        <thead><tr><th>Player</th><th>Won</th><th>Votes</th></tr></thead>
        <tbody>
          ${list.map(r => `
            <tr>
              <td><button type="button" class="team-link team-link--cell" data-player-page="${r.id}" aria-label="${escapeHtml(r.name)}">${escapeHtml(tvShortName(r.id))}</button></td>
              <td class="num">${r[won] || ""}</td>
              <td class="num">${r[votes] || ""}</td>
            </tr>`).join("")}
        </tbody>
      </table>
      ${note ? `<p class="insight-note" style="margin-top:8px;">${note}</p>` : ""}
    </div>`;
}

function tvAwardsHtml(team, fixtures) {
  const { rows, played, voted, sheet } = tvAwardsFor(fixtures);
  if (!played.length && !tvPeriodOfficialYears().length) {
    return `<div class="card"><p class="empty-state" style="padding:8px;">No results in ${tvPeriodLabel()} yet.</p></div>`;
  }
  const anyVotes = voted.motm.size + voted.dotd.size > 0 || sheet.length > 0;
  const sheetNote = sheet.length
    ? `Votes for ${sheet.map(([y, v]) => v.upTo ? `${seasonLabel(y)} up to ${formatFixtureDate(v.upTo)}` : seasonLabel(y)).join(" and ")} are season totals from the club's records, so they aren't shown game by game.`
    : "";

  // Game by game, newest first: each award's winner and their votes.
  const winnerOf = (f, flag, votes) => {
    const all = [...(teamEvents.appsByFixture.get(f.id) || []), ...(teamEvents.offSquadByFixture?.get(f.id) || [])];
    // Joint winners are listed together.
    return all.filter(x => x[flag])
      .map(a => `${escapeHtml(tvShortName(a.player_id))}${a[votes] ? ` <span class="num team-muted">(${a[votes]})</span>` : ""}`)
      .join(" & ");
  };
  const games = played.map(f => ({ f, motm: winnerOf(f, "is_motm", "motm_votes"), dotd: winnerOf(f, "is_dotd", "dotd_votes") }))
    .filter(g => g.motm || g.dotd);

  return `
    ${tvOfficialNoteHtml(team)}
    <div class="card team-card">
      <p class="label">Votes counted · ${tvPeriodLabel()}</p>
      <div class="stats">
        <div><span class="stat-value num">${voted.motm.size}<span class="team-muted"> / ${played.length}</span></span><p class="label">Games with MOTM votes</p></div>
        <div><span class="stat-value num">${voted.dotd.size}<span class="team-muted"> / ${played.length}</span></span><p class="label">Games with DOTD votes</p></div>
      </div>
      ${sheetNote ? `<p class="insight-note">${sheetNote}</p>` : ""}
      ${anyVotes ? "" : `<p class="insight-note">Votes are counted in step 3 of entering a result. They'll show here for games entered that way; earlier games only have the winners.</p>`}
    </div>
    ${tvAwardTableHtml(rows, "motm", "motmVotes", "Man of the match", voted.motm.size, played.length)}
    ${tvAwardTableHtml(rows, "dotd", "dotdVotes", "DOTD", voted.dotd.size, played.length)}
    ${games.length ? `
      <p class="label section-label">Game by game</p>
      <div class="card award-games">
        ${games.map(({ f, motm, dotd }) => `
          <button type="button" class="award-game" data-match-report="${f.id}">
            <span class="award-game__when">${formatFixtureDate(f.date, teamViewSeason === "all")} · ${f.opponent ? escapeHtml(f.opponent) : "Unknown opponent"}</span>
            <span class="award-game__who">
              ${motm ? `<span><span class="label">MOTM</span> ${motm}</span>` : ""}
              ${dotd ? `<span><span class="label">DOTD</span> ${dotd}</span>` : ""}
            </span>
          </button>`).join("")}
      </div>` : ""}
  `;
}

// --- Events ------------------------------------------------------------------------------

let teamViewEventsWired = false;
function wireTeamViewEvents() {
  if (teamViewEventsWired) return;
  teamViewEventsWired = true;

  matchList.addEventListener("click", async (event) => {
    const team = currentTeamDetail;
    if (!team || !event.target.closest(".team-view")) return;

    if (event.target.closest("[data-league-shot-add]")) {
      document.getElementById("league-shot-input")?.click();
      return;
    }
    if (event.target.closest("[data-league-shot-remove]")) {
      await tvRemoveLeagueShot(team);
      return;
    }
    if (event.target.closest("[data-team-switch]")) {
      tvOpenTeamSwitcher();
      return;
    }
    const tab = event.target.closest("[data-team-tab]");
    if (tab) {
      teamTab = tab.dataset.teamTab;
      teamPage = null;
      paintTeamView();
      window.scrollTo(0, 0);
      return;
    }
    const statsSort = event.target.closest("[data-stats-sort]");
    if (statsSort) {
      const [table, key] = statsSort.dataset.statsSort.split(":");
      const cur = teamStatsSort[table];
      // Same column flips it; a new one starts biggest first (names A–Z).
      teamStatsSort[table] = cur.key === key
        ? { key, dir: cur.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "name" ? "asc" : "desc" };
      // Redraw in place: same scroll, same sideways scroll on the wide
      // table, and focus back on the header that was tapped.
      const y = window.scrollY;
      const sideways = matchList.querySelector(`[data-scroll-key="${table}"]`)?.scrollLeft || 0;
      paintTeamView();
      window.scrollTo(0, y);
      const wrap = matchList.querySelector(`[data-scroll-key="${table}"]`);
      if (wrap) wrap.scrollLeft = sideways;
      matchList.querySelector(`[data-stats-sort="${table}:${key}"]`)?.focus({ preventScroll: true });
      return;
    }
    const sortBtn = event.target.closest("[data-squad-sort]");
    if (sortBtn) {
      teamSquadSort = sortBtn.dataset.squadSort;
      paintTeamView();
      return;
    }
    const replay = event.target.closest("[data-goal-replay]");
    if (replay) {
      // The replay carries the words itself, so they swap places.
      const row = replay.closest(".report-goal"), stage = row.querySelector(".goal-replay"), words = row.querySelector(".report-goal__how");
      const g = (teamEvents.goalsByFixture.get(teamPage.id) || [])[Number(replay.dataset.goalReplay)];
      const open = stage.hidden && !!g;
      stage.hidden = !open;
      words.hidden = open;
      replay.setAttribute("aria-expanded", String(open));
      replay.textContent = open ? "×" : "▶︎";
      replay.setAttribute("aria-label", `${open ? "Close" : "Play"} goal ${Number(replay.dataset.goalReplay) + 1}`);
      if (open) goalTellShow(stage, g.description, tvGoalPlayers(teamPage.id, g), tvGoalCredit(g));
      else stage.replaceChildren();
      return;
    }
    const report = event.target.closest("[data-match-report]");
    if (report) {
      teamPage = { kind: "match", id: report.dataset.matchReport };
      paintTeamView();
      window.scrollTo(0, 0);
      return;
    }
    if (event.target.closest("[data-team-sync]")) {
      teamPage = { kind: "sync" };
      paintTeamView();
      window.scrollTo(0, 0);
      return;
    }
    const player = event.target.closest("[data-player-page]");
    if (player) {
      teamPage = { kind: "player", id: player.dataset.playerPage };
      paintTeamView();
      window.scrollTo(0, 0);
      return;
    }
    const nav = event.target.closest("[data-team-nav]");
    if (nav?.dataset.teamNav === "back") {
      navBack(() => {
        teamTab = teamPage?.kind === "player" ? "squad" : "results";
        teamPage = null;
        paintTeamView();
      });
      return;
    }
    if (nav?.dataset.teamNav === "list") {
      currentTeamId = null;
      currentTeamDetail = null;
      teamPage = null;
      renderTeamsScreen();
      return;
    }

    const action = event.target.closest("[data-team-action]")?.dataset.teamAction;
    if (action === "add-fixture") {
      setAppHeaderHidden(false);
      renderAddFixtureForm(team);
    } else if (action === "leave") {
      if (!confirm(`Leave ${team.name}?`)) return;
      const userId = await ensureSignedIn();
      // .select() returns the deleted row. A delete that RLS blocks isn't an
      // error, just zero rows, so without it a failed leave looks like success.
      const { data: left, error } = await supabaseClient.from("team_members").delete().eq("team_id", team.id).eq("user_id", userId).select("id");
      if (error || !left?.length) {
        console.error("Failed to leave team:", error || "no membership row deleted");
        alert("Couldn't leave the team. Try again.");
        return;
      }
      currentTeamId = null;
      currentTeamDetail = null;
      userTeams = await loadUserTeams();
      renderTeamsScreen();
    }
  });

  matchList.addEventListener("change", (event) => {
    if (event.target.id === "league-shot-input") {
      const file = event.target.files?.[0];
      if (file && currentTeamDetail) tvUploadLeagueShot(currentTeamDetail, file);
      return;
    }
    if (event.target.id !== "team-season-select") return;
    const v = event.target.value;
    teamViewSeason = v === "all" ? "all" : Number(v);
    paintTeamView();
  });

  // Filter the squad as you type, without redrawing the search box (which
  // would close the keyboard): only the list is swapped.
  matchList.addEventListener("input", (event) => {
    if (event.target.id !== "team-squad-search") return;
    teamSquadQuery = event.target.value;
    const q = teamSquadQuery.trim().toLowerCase();
    matchList.querySelectorAll(".squad-row").forEach(row => {
      row.hidden = !!q && !row.querySelector(".squad-row__name").textContent.toLowerCase().includes(q);
    });
  });
}
