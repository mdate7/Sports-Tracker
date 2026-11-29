// The team view: a club header (badge, name, season picker), four tabs
// (Overview, Results, Squad, Stats), and two sub-pages reached from them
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
let teamTab = "overview";      // "overview" | "results" | "squad" | "stats"
let teamPage = null;           // null, { kind: "match", id } or { kind: "player", id }
let teamSquadQuery = "";
let teamEvents = null;         // appearances, goals and names for the open team
let teamRenderToken = 0;
let teamLeague = null;         // { teamId, status: "loading" | "ok" | "error", data?, error? }

const TEAM_TABS = [
  { id: "overview", label: "Overview" },
  { id: "results", label: "Results" },
  { id: "squad", label: "Squad" },
  { id: "stats", label: "Stats" }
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
  const [playersRes, appsRes, goalsRes] = await Promise.all([
    supabaseClient.from("players").select("id, display_name").eq("team_id", team.id),
    selectWhereIn("fixture_appearances", "fixture_id, player_id, goals, assists, is_motm, is_dotd, motm_votes, dotd_votes, yellow_cards, red_card", "fixture_id", ids),
    selectWhereIn("fixture_goals", "fixture_id, position, scorer_player_id, assist_player_id, own_goal", "fixture_id", ids)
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
  return {
    names,
    apps: appsRes.data || [],
    appsByFixture: group(appsRes.data || [], "fixture_id"),
    appsByPlayer: group(appsRes.data || [], "player_id"),
    goals,
    goalsByFixture: group(goals, "fixture_id")
  };
}

// The league table comes from the league-table Edge Function (which reads FA
// Full-Time and caches it). It loads after the page is drawn, so a slow or
// unavailable Full-Time never holds up the team view.
async function tvLoadLeague(team, refresh = false) {
  if (!team.league_table_url) { teamLeague = null; return; }
  teamLeague = { teamId: team.id, status: "loading", data: teamLeague?.teamId === team.id ? teamLeague.data : null };
  const { data, error } = await supabaseClient.functions.invoke("league-table", { body: { teamId: team.id, refresh } });
  if (currentTeamDetail?.id !== team.id) return; // they've moved on
  // On a non-2xx reply supabase-js only says "Edge Function returned a
  // non-2xx status code"; the function's own reason is in the response
  // body (error.context), so read it from there.
  let reason = data?.error || error?.message || "Unavailable";
  if (error?.context && typeof error.context.json === "function") {
    try {
      const body = await error.context.clone().json();
      if (body?.error) reason = body.error;
    } catch (_) {
      if (error.context.status === 404) reason = "the league-table function isn't deployed";
    }
    if (error.context.status) reason += ` (${error.context.status})`;
  }
  teamLeague = error || !data?.rows
    ? { teamId: team.id, status: "error", data: teamLeague.data, error: reason }
    : { teamId: team.id, status: "ok", data };
  if (error) console.error("League table:", error);
  // Don't redraw under someone typing in the squad search.
  if (!(teamTab === "squad" && !teamPage)) paintTeamView();
}

function tvNormName(name) {
  return String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
// The table row for a team name: exact first, then one name containing the
// other ("GCOBAFC" ↔ "GCOBAFC First").
function tvLeagueRowFor(name, exact = null) {
  const rows = teamLeague?.data?.rows || [];
  if (exact) return rows.find(r => tvNormName(r.team) === tvNormName(exact)) || null;
  const n = tvNormName(name);
  if (!n) return null;
  return rows.find(r => tvNormName(r.team) === n)
    || rows.find(r => tvNormName(r.team).includes(n) || n.includes(tvNormName(r.team)))
    || null;
}
function tvOurLeagueRow(team) {
  return tvLeagueRowFor(team.name, teamLeague?.data?.leagueTeamName || null);
}
function tvOrdinal(n) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// --- Small helpers -----------------------------------------------------------------

function tvPlayerName(id) {
  return teamEvents?.names.get(id) || "Unknown player";
}
// "Harry Shepherd" → "Shepherd"; a one-word name stays as it is.
function tvSurname(name) {
  const parts = String(name || "").trim().split(/\s+/);
  return parts[parts.length - 1] || "";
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
      else if (g.scorer_player_id) add(tvSurname(tvPlayerName(g.scorer_player_id)));
    });
  } else {
    (teamEvents?.appsByFixture.get(fixtureId) || []).forEach(a => {
      for (let i = 0; i < (a.goals || 0); i++) add(tvSurname(tvPlayerName(a.player_id)));
    });
  }
  return [...counts.entries()].map(([n, c]) => (c > 1 ? `${n} ${c}` : n)).join(", ");
}

// Apps, goals, assists, MOTMs and cards per player across the given games.
function tvPlayerStatsFor(fixtures) {
  const ids = new Set(fixtures.filter(fixtureCounts).map(f => f.id));
  const byPlayer = new Map();
  (teamEvents?.apps || []).filter(a => ids.has(a.fixture_id)).forEach(a => {
    const row = byPlayer.get(a.player_id) || { id: a.player_id, name: tvPlayerName(a.player_id), apps: 0, goals: 0, assists: 0, motm: 0, cards: 0 };
    row.apps += 1;
    row.goals += a.goals || 0;
    row.assists += a.assists || 0;
    row.motm += a.is_motm ? 1 : 0;
    row.cards += (a.yellow_cards || 0) + (a.red_card ? 1 : 0);
    byPlayer.set(a.player_id, row);
  });
  return [...byPlayer.values()];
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

async function renderTeamDetail() {
  const token = ++teamRenderToken;
  const team = await loadTeamDetail(currentTeamId);
  if (!team || token !== teamRenderToken) return;
  // `team` is re-fetched on every render, so the delegated listeners read it
  // from here rather than from a stale closure.
  currentTeamDetail = team;
  wireTeamFixtureClicks();
  wireTeamViewEvents();

  if (teamViewSeasonTeamId !== team.id) {
    teamTab = "overview";
    teamPage = null;
    teamSquadQuery = "";
  }
  const seasons = teamSeasons(team);
  const valid = seasons.includes(teamViewSeason) || (seasons.length > 1 && teamViewSeason === "all");
  if (teamViewSeasonTeamId !== team.id || !valid) {
    teamViewSeason = seasons[0] ?? null;
    teamViewSeasonTeamId = team.id;
  }

  // Results may have just been edited, so every visit loads fresh events.
  const events = await loadTeamEvents(team);
  if (token !== teamRenderToken) return;
  teamEvents = events;
  if (teamLeague?.teamId !== team.id) teamLeague = null;
  paintTeamView();
  tvLoadLeague(team);
}

function teamSeasons(team) {
  const today = todayISODate();
  return [...new Set(team.fixtures.filter(f => f.date < today).map(f => seasonStartYear(f.date)))].sort((x, y) => y - x);
}

// Draws the whole view from what's already loaded (no requests), so tabs,
// the season picker and sub-pages switch instantly.
function paintTeamView() {
  const team = currentTeamDetail;
  if (!team) return;
  // The team has its own header; the app's "Teams / Your teams" one would
  // just repeat it. renderTeamsScreen and renderView put it back.
  setAppHeaderHidden(true);

  const seasons = teamSeasons(team);
  const fixtures = tvPeriodFixtures(team);
  const rec = teamRecord(fixtures);
  const activeTab = teamPage?.kind === "match" ? "results" : teamPage?.kind === "player" ? "squad" : teamTab;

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
  } else {
    body = {
      overview: tvOverviewHtml,
      results: tvResultsHtml,
      squad: tvSquadHtml,
      stats: tvStatsHtml
    }[teamTab](team, fixtures);
  }

  matchList.innerHTML = `
    <div class="team-view" data-sport="${team.sport}" style="${tvClubStyle(team)}">
      <div class="team-hero">
        <div class="team-hero__bar">
          <button type="button" class="team-link" data-team-nav="list">← Teams</button>
          ${seasonPicker}
        </div>
        <div class="team-hero__id">
          ${tvBadgeHtml(team)}
          <div style="min-width:0;">
            <p class="eyebrow">${sportNames[team.sport]}</p>
            <h2 class="team-hero__name">${escapeHtml(team.name)}</h2>
            <p class="team-hero__sub">${tvHeroSub(team, rec)}</p>
          </div>
        </div>
        <nav class="team-tabs" aria-label="Team sections">
          ${TEAM_TABS.map(t => `<button type="button" class="team-tab" data-team-tab="${t.id}" ${t.id === activeTab ? `aria-current="page"` : ""}>${t.label}</button>`).join("")}
        </nav>
      </div>
      <div class="team-body">${body}</div>
    </div>
  `;
}

// Under the team name: league position when the table has loaded, else the
// season's record.
function tvHeroSub(team, rec) {
  const ours = tvOurLeagueRow(team);
  if (ours) {
    const division = teamLeague.data.division ? escapeHtml(teamLeague.data.division) : "the league";
    return `<span class="team-hero__pos">${tvOrdinal(ours.pos)}</span> in ${division} · <span class="num">${ours.pts}</span> pts`;
  }
  if (rec.p) return `${tvPeriodLabel()} · <span class="num">${recordText(rec)}</span> W–D–L`;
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
  const rec = teamRecord(played);
  const runs = teamRuns([...played].reverse());
  const form = played.slice(0, 5).reverse();

  const nextHtml = next ? `
    <div class="card team-card">
      <div class="card-head">
        <p class="label">Next match · ${formatFixtureDate(next.date)}</p>
        <span class="team-tag">${next.is_home ? "Home" : "Away"}</span>
      </div>
      <p class="team-next__opp">${opponentName(next)}</p>
      ${(() => {
        const them = tvLeagueRowFor(next.opponent);
        const us = tvOurLeagueRow(team);
        if (!them || them === us) return "";
        const gap = us ? us.pts - them.pts : null;
        const rel = gap === null ? "" : gap === 0 ? ", level on points" : gap > 0 ? `, ${gap} pt${gap === 1 ? "" : "s"} behind us` : `, ${-gap} pt${gap === -1 ? "" : "s"} ahead of us`;
        return `<p class="team-muted">They're ${tvOrdinal(them.pos)}${rel}</p>`;
      })()}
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
        <button type="button" class="card team-leader" data-player-page="${t.p.id}">
          <span class="label">${t.label}</span>
          <span class="team-leader__n num">${t.p[t.key]}</span>
          <span class="team-leader__who">${escapeHtml(t.p.name)}</span>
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
  if (!fixtures.length) return `<div class="card"><p class="empty-state" style="padding:8px;">No games in ${tvPeriodLabel()} yet.</p></div>`;

  const months = [];
  fixtures.forEach(f => {
    const key = f.date.slice(0, 7);
    if (!months.length || months[months.length - 1].key !== key) months.push({ key, label: tvMonthLabel(f.date), games: [] });
    months[months.length - 1].games.push(f);
  });

  return months.map(m => {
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
  }).join("");
}

// --- Match report ----------------------------------------------------------------------

function tvMatchReportHtml(team, fixtureId) {
  const f = team.fixtures.find(x => x.id === fixtureId);
  if (!f) return `<button type="button" class="team-link" data-team-nav="back">← Results</button><p class="empty-state">That game couldn't be found.</p>`;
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
        </li>`).join("")
    : tvScorerLine(f.id)
      ? `<li class="report-goal"><span class="report-goal__main"><span class="report-goal__who">${escapeHtml(tvScorerLine(f.id))}</span><span class="team-muted">Entered as totals, so the order and assists aren't linked.</span></span></li>`
      : `<li class="report-goal"><span class="team-muted">${f.goals_for ? "No scorers recorded." : "No goals for us."}</span></li>`;

  const award = (flag, votes, title) => {
    const a = apps.find(x => x[flag]);
    return a ? `
      <button type="button" class="card team-award" data-player-page="${a.player_id}">
        <span class="label">${title}</span>
        <span class="team-award__who">${escapeHtml(tvPlayerName(a.player_id))}</span>
        ${a[votes] ? `<span class="team-muted">${a[votes]} vote${a[votes] === 1 ? "" : "s"}</span>` : ""}
      </button>` : "";
  };
  const awards = award("is_motm", "motm_votes", "Man of the match") + award("is_dotd", "dotd_votes", "DOTD");
  const cards = apps.filter(a => a.yellow_cards || a.red_card)
    .map(a => `${a.red_card ? "🟥" : "🟨"} ${escapeHtml(tvSurname(tvPlayerName(a.player_id)))}`).join(" · ");
  const extras = [f.venue ? `Venue: ${escapeHtml(f.venue)}` : "", f.kit ? `Kit: ${escapeHtml(f.kit)}` : ""].filter(Boolean).join(" · ");

  return `
    <button type="button" class="team-link" data-team-nav="back">← Results</button>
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
    ${extras ? `<p class="team-muted">${extras}</p>` : ""}
    <button type="button" class="btn btn--ghost" data-add-result-fixture="${f.id}">Edit result</button>
  `;
}

// --- Squad ----------------------------------------------------------------------------

function tvSquadHtml(team, fixtures) {
  const stats = tvPlayerStatsFor(fixtures).sort((x, y) => y.apps - x.apps || y.goals - x.goals || x.name.localeCompare(y.name));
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
  const mine = tvPlayerStatsFor(fixtures).find(p => p.id === playerId) || { apps: 0, goals: 0, assists: 0, motm: 0 };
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
  myApps.forEach(({ a, f }) => {
    const y = seasonStartYear(f.date);
    const row = seasons.get(y) || { apps: 0, goals: 0, assists: 0, motm: 0 };
    row.apps += 1; row.goals += a.goals || 0; row.assists += a.assists || 0; row.motm += a.is_motm ? 1 : 0;
    seasons.set(y, row);
  });
  const total = [...seasons.values()].reduce((t, r) => ({ apps: t.apps + r.apps, goals: t.goals + r.goals, assists: t.assists + r.assists, motm: t.motm + r.motm }), { apps: 0, goals: 0, assists: 0, motm: 0 });
  const seasonRows = [...seasons.entries()].sort((x, y) => y[0] - x[0])
    .map(([y, r]) => [seasonLabel(y), r]).concat(seasons.size > 1 ? [["All time", total]] : [])
    .map(([label, r]) => `<tr><td>${label}</td><td class="num">${r.apps}</td><td class="num">${r.goals || ""}</td><td class="num">${r.assists || ""}</td><td class="num">${r.motm || ""}</td></tr>`).join("");
  const firstSeason = seasons.size ? seasonLabel(Math.min(...seasons.keys())) : null;

  return `
    <button type="button" class="team-link" data-team-nav="back">← Squad</button>
    <div class="player-id">
      <span class="team-avatar team-avatar--lg" aria-hidden="true">${escapeHtml(tvInitialsOf(name))}</span>
      <div style="min-width:0;">
        <h3 class="player-id__name">${escapeHtml(name)}</h3>
        <p class="team-muted">${total.apps} app${total.apps === 1 ? "" : "s"}${firstSeason ? ` since ${firstSeason}` : ""}</p>
      </div>
    </div>
    <p class="label section-label">${tvPeriodLabel()}</p>
    <div class="team-leaders team-leaders--4">
      ${[["Apps", mine.apps], ["Goals", mine.goals], ["Assists", mine.assists], ["MOTM", mine.motm]].map(([l, n]) => `
        <div class="card team-leader"><span class="label">${l}</span><span class="team-leader__n num">${n}</span></div>`).join("")}
    </div>
    ${lastFive ? `<p class="label section-label">Last five games</p><div class="card" style="padding-top:4px;padding-bottom:4px;">${lastFive}</div>` : ""}
    ${partners ? `<p class="label section-label">Partnerships · ${tvPeriodLabel()}</p><div class="card"><ul class="partner-list">${partners}</ul></div>` : ""}
    ${seasonRows ? `
      <p class="label section-label">By season</p>
      <div class="card">
        <table class="season-table">
          <thead><tr><th>Season</th><th>Apps</th><th>G</th><th>A</th><th>MOTM</th></tr></thead>
          <tbody>${seasonRows}</tbody>
        </table>
      </div>` : ""}
  `;
}

// --- Stats -------------------------------------------------------------------------------

function tvLeagueHtml(team) {
  if (!team.league_table_url || !teamLeague) return "";
  const { status, data, error } = teamLeague;
  if (!data) {
    return status === "loading"
      ? `<p class="label section-label">League table</p><div class="card"><p class="label">Loading…</p></div>`
      : `<p class="label section-label">League table</p><div class="card"><p class="empty-state" style="padding:8px;">Couldn't load the league table (${escapeHtml(error || "unavailable")}).</p><button type="button" class="btn btn--ghost btn--sm" data-team-action="league-refresh">Try again</button></div>`;
  }
  const ours = tvOurLeagueRow(team);
  const updated = new Date(data.fetchedAt);
  const when = isNaN(updated) ? "" : updated.toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const gd = (r) => (r.gd === null ? "" : `${r.gd > 0 ? "+" : ""}${r.gd}`);
  return `
    <div class="card-head squad-head">
      <p class="label">${data.division ? escapeHtml(data.division) : "League table"}</p>
      <button type="button" class="team-link team-link--small" data-team-action="league-refresh" ${status === "loading" ? "disabled" : ""}>${status === "loading" ? "Updating…" : "Refresh"}</button>
    </div>
    <div class="card league-card">
      <table class="season-table league-table">
        <thead><tr><th>#</th><th>Team</th><th>P</th><th>GD</th><th>Pts</th></tr></thead>
        <tbody>
          ${data.rows.map(r => `
            <tr ${r === ours ? `class="league-table__us" aria-current="true"` : ""}>
              <td class="num">${r.pos}</td>
              <td>${escapeHtml(r.team)}</td>
              <td class="num">${r.p ?? ""}</td>
              <td class="num">${gd(r)}</td>
              <td class="num">${r.pts}</td>
            </tr>`).join("")}
        </tbody>
      </table>
      <p class="insight-note league-source">
        From <a href="${escapeHtml(data.sourceUrl)}" target="_blank" rel="noopener">FA Full-Time</a>${when ? ` · updated ${when}` : ""}${data.stale ? " · Full-Time couldn't be reached, so this is the last copy" : ""}
      </p>
    </div>`;
}

function tvStatsHtml(team, fixtures) {
  const allTime = teamViewSeason === "all";
  const played = fixtures.filter(fixtureCounts);
  const league = tvLeagueHtml(team);
  if (!played.length) return `${league}<div class="card"><p class="empty-state" style="padding:8px;">No results in ${tvPeriodLabel()} yet.</p></div>`;

  const { cleanSheets } = teamRecord(played);
  const home = teamRecord(played.filter(f => f.is_home));
  const away = teamRecord(played.filter(f => !f.is_home));
  const runs = teamRuns([...played].reverse());
  const bigWin = widestMargin(played, "W");
  const bigLoss = widestMargin(played, "L");
  const marginLine = (f) => f
    ? `<span><span class="num team-margins__score">${f.goals_for}–${f.goals_against}</span> v ${f.opponent ? escapeHtml(f.opponent) : "unknown opponent"}${allTime ? ` <span class="team-margins__when">· ${seasonLabel(seasonStartYear(f.date))}</span>` : ""}</span>`
    : `<span class="team-margins__when">None yet</span>`;

  const stats = tvPlayerStatsFor(fixtures).sort((x, y) => y.goals - x.goals || y.assists - x.assists || y.apps - x.apps || x.name.localeCompare(y.name));
  const { pairs, linkedGames } = tvPartnershipsFor(fixtures);
  const h2h = allTime ? headToHead(played) : [];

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
        <table class="season-table">
          <thead><tr><th>Player</th><th>Apps</th><th>G</th><th>A</th><th>MOTM</th></tr></thead>
          <tbody>
            ${stats.map(p => `
              <tr>
                <td><button type="button" class="team-link team-link--cell" data-player-page="${p.id}">${escapeHtml(p.name)}</button></td>
                <td class="num">${p.apps}</td>
                <td class="num">${p.goals || ""}</td>
                <td class="num">${p.assists || ""}</td>
                <td class="num">${p.motm || ""}</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>` : ""}

    <p class="label section-label">Partnerships</p>
    <div class="card">
      ${pairs.length ? `
        <ul class="partner-list">
          ${pairs.slice(0, PARTNERSHIPS_SHOWN).map(p => `
            <li>
              <span class="partner-list__names">${escapeHtml(tvPlayerName(p.assistId))} <span class="partner-list__arrow" aria-label="set up">→</span> ${escapeHtml(tvPlayerName(p.scorerId))}</span>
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
          <thead><tr><th>Opponent</th><th>P</th><th>W–D–L</th><th>GD</th></tr></thead>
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

// --- Events ------------------------------------------------------------------------------

let teamViewEventsWired = false;
function wireTeamViewEvents() {
  if (teamViewEventsWired) return;
  teamViewEventsWired = true;

  matchList.addEventListener("click", async (event) => {
    const team = currentTeamDetail;
    if (!team || !event.target.closest(".team-view")) return;

    const tab = event.target.closest("[data-team-tab]");
    if (tab) {
      teamTab = tab.dataset.teamTab;
      teamPage = null;
      paintTeamView();
      window.scrollTo(0, 0);
      return;
    }
    const report = event.target.closest("[data-match-report]");
    if (report) {
      teamPage = { kind: "match", id: report.dataset.matchReport };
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
      teamTab = teamPage?.kind === "player" ? "squad" : "results";
      teamPage = null;
      paintTeamView();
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
    if (action === "league-refresh") {
      tvLoadLeague(team, true);
      paintTeamView();
      return;
    }
    if (action === "add-fixture") {
      setAppHeaderHidden(false);
      renderAddFixtureForm(team);
    } else if (action === "leave") {
      if (!confirm(`Leave ${team.name}?`)) return;
      const userId = await ensureSignedIn();
      const { error } = await supabaseClient.from("team_members").delete().eq("team_id", team.id).eq("user_id", userId);
      if (error) {
        console.error("Failed to leave team:", error);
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
