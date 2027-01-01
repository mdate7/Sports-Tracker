let userTeams = [];
let teamsSubView = "list"; // "list" | "create" | "join"
let currentTeamId = null;

async function loadUserTeams() {
  const userId = await ensureSignedIn();
  if (!userId) return [];
  const { data, error } = await supabaseClient
    .from("team_members")
    .select("team_id, role, teams(id, name, sport, invite_code)")
    .eq("user_id", userId);
  if (error) { console.error("Failed to load teams:", error); return []; }
  return data.map(row => ({ ...row.teams, role: row.role }));
}

function generateInviteCode() {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

async function loadTeamDetail(teamId) {
  const { data: team, error: teamError } = await supabaseClient
    .from("teams")
    .select("*")
    .eq("id", teamId)
    .single();

  const { data: members, error: membersError } = await supabaseClient
    .from("team_members")
    .select("user_id, role, profiles(display_name)")
    .eq("team_id", teamId);

  const { data: fixtures, error: fixturesError } = await supabaseClient
    .from("fixtures")
    .select("*")
    .eq("team_id", teamId)
    .order("date", { ascending: false });

  if (teamError || membersError || fixturesError) {
    console.error("Failed to load team:", teamError || membersError || fixturesError);
    return null;
  }
  return { ...team, members, fixtures: fixtures || [] };
}

// --- Team view helpers -------------------------------------------------------
// Football seasons run August to July, so a game in Sep 2025 and one in
// Mar 2026 are both "2025/26". Keyed by the starting year.
function seasonStartYear(isoDate) {
  const d = new Date(isoDate + "T00:00");
  return d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1;
}
function seasonLabel(startYear) {
  return `${startYear}/${String(startYear + 1).slice(-2)}`;
}
function formatFixtureDate(isoDate, withYear = false) {
  return new Date(isoDate + "T00:00").toLocaleDateString("en-GB", {
    weekday: "short", day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {})
  });
}
function fixtureIsPlayed(f) {
  return f.goals_for !== null && f.goals_for !== undefined;
}
// "A" for abandoned. A tag picked on the result screen wins over the score
// (e.g. a game awarded to one side); with no tag it comes from the score.
const OUTCOME_BY_TAG = { won: "W", drawn: "D", lost: "L", abandoned: "A" };
function fixtureOutcome(f) {
  if (!fixtureIsPlayed(f)) return null;
  if (OUTCOME_BY_TAG[f.result_tag]) return OUTCOME_BY_TAG[f.result_tag];
  if (f.goals_for > f.goals_against) return "W";
  if (f.goals_for < f.goals_against) return "L";
  return "D";
}
// W-D-L and goals for any list of fixtures (unplayed ones are ignored).
function teamRecord(fixtures) {
  const played = fixtures.filter(fixtureCounts);
  const rec = { p: played.length, w: 0, d: 0, l: 0, gf: 0, ga: 0, cleanSheets: 0 };
  played.forEach(f => {
    const o = fixtureOutcome(f);
    if (o === "W") rec.w++; else if (o === "L") rec.l++; else rec.d++;
    rec.gf += f.goals_for;
    rec.ga += f.goals_against;
    if (f.goals_against === 0) rec.cleanSheets++;
  });
  return rec;
}

// Runs over played games, oldest first: the run the team is on now, plus the
// longest winning and unbeaten runs in the period.
function teamRuns(playedOldestFirst) {
  const outcomes = playedOldestFirst.map(fixtureOutcome);
  const longest = (test) => {
    let best = 0, cur = 0;
    outcomes.forEach(o => { cur = test(o) ? cur + 1 : 0; best = Math.max(best, cur); });
    return best;
  };
  const trailing = (test) => {
    let n = 0;
    for (let i = outcomes.length - 1; i >= 0 && test(outcomes[i]); i--) n++;
    return n;
  };
  const wins = trailing(o => o === "W");
  const unbeaten = trailing(o => o !== "L");
  const losses = trailing(o => o === "L");
  const winless = trailing(o => o !== "W");
  const last = outcomes[outcomes.length - 1];

  let current = "";
  if (wins >= 2) current = `Won ${wins} in a row`;
  else if (unbeaten >= 2) current = `Unbeaten in ${unbeaten}`;
  else if (losses >= 2) current = `Lost ${losses} in a row`;
  else if (winless >= 2) current = `${winless} without a win`;
  else if (last) current = { W: "Won the last game", D: "Drew the last game", L: "Lost the last game" }[last];

  return { current, bestWins: longest(o => o === "W"), bestUnbeaten: longest(o => o !== "L") };
}

// The game with the widest margin in the given direction ("W" or "L").
// Ties go to the most goals scored (wins) or conceded (defeats).
function widestMargin(fixtures, outcome) {
  const pool = fixtures.filter(f => fixtureOutcome(f) === outcome);
  const sign = outcome === "W" ? 1 : -1;
  return pool.sort((x, y) =>
    sign * ((y.goals_for - y.goals_against) - (x.goals_for - x.goals_against)) ||
    (outcome === "W" ? y.goals_for - x.goals_for : y.goals_against - x.goals_against)
  )[0] || null;
}

// Record against each opponent, most-played first. Games with no opponent
// recorded (some first-season backfills) are left out rather than lumped together.
function headToHead(fixtures) {
  const byOpp = new Map();
  fixtures.filter(f => fixtureCounts(f) && f.opponent).forEach(f => {
    const key = f.opponent.trim().toLowerCase();
    const row = byOpp.get(key) || { name: f.opponent.trim(), games: [] };
    row.games.push(f);
    byOpp.set(key, row);
  });
  return [...byOpp.values()]
    .map(row => ({ name: row.name, ...teamRecord(row.games) }))
    .sort((x, y) => y.p - x.p || (y.w - y.l) - (x.w - x.l) || x.name.localeCompare(y.name));
}

function recordText(rec) {
  return `${rec.w}–${rec.d}–${rec.l}`;
}

// Played and counts: abandoned games keep their score on the results list
// but stay out of the record, form, runs and player stats.
function fixtureCounts(f) {
  return fixtureIsPlayed(f) && fixtureOutcome(f) !== "A";
}

function opponentName(f) {
  return f.opponent ? escapeHtml(f.opponent) : `<span style="color:var(--muted);">Unknown opponent</span>`;
}

// The team view itself (header, tabs, match report, player pages) lives in
// team-view.js. This file keeps the data helpers above and the result entry flow.

// One delegated listener for every fixture-row button, attached exactly once.
//
// This used to be two separate listeners with { once: true }, which quietly
// broke each other: `once` removes a listener after the first event it
// RECEIVES, not the first time its body does any work — so clicking "Team
// sheet" also removed the "Add result" listener (it fired, matched nothing,
// returned, and was discarded anyway). Delegating from a single permanent
// listener avoids both that and the duplicate-listener stacking that { once }
// was presumably there to prevent.
let currentTeamDetail = null;
let teamFixtureClicksWired = false;

function wireTeamFixtureClicks() {
  if (teamFixtureClicksWired) return;
  teamFixtureClicksWired = true;

  matchList.addEventListener("click", async (event) => {
    const team = currentTeamDetail;
    if (!team) return;

    const sheetBtn = event.target.closest("[data-team-sheet-fixture]");
    if (sheetBtn) {
      const fixture = team.fixtures.find(f => f.id === sheetBtn.dataset.teamSheetFixture);
      if (fixture) await renderTeamSheetScreen(fixture, team);
      return;
    }

    const resultBtn = event.target.closest("[data-add-result-fixture]");
    if (resultBtn) {
      const fixture = team.fixtures.find(f => f.id === resultBtn.dataset.addResultFixture);
      if (fixture) await renderAddResultScreen(fixture, team);
    }
  });
}

// --- Opponent suggestions ------------------------------------------------------
//
// Teams we've played before, as tap-to-fill chips under an Opponent box, so
// the same club is written the same way each time (which is what keeps the
// head-to-head records together). Most-played first, then most recent;
// narrowed as you type.
const OPPONENT_SUGGESTIONS_SHOWN = 6;
function opponentSuggestions(team, exceptFixtureId = null) {
  const byKey = new Map();
  [...(team.fixtures || [])]
    .filter(f => f.id !== exceptFixtureId && (f.opponent || "").trim())
    .sort((x, y) => (y.date || "").localeCompare(x.date || ""))
    .forEach(f => {
      const name = f.opponent.trim();
      const key = name.toLowerCase();
      const row = byKey.get(key);
      // The newest spelling wins; its competition is the one to suggest.
      if (row) row.count += 1;
      else byKey.set(key, { name, count: 1, last: f.date || "", competition: f.competition || "" });
    });
  return [...byKey.values()].sort((x, y) => y.count - x.count || y.last.localeCompare(x.last));
}

// Draws the chips under `input` and keeps them in step with typing.
// onPick(suggestion) runs after a chip fills the box.
function wireOpponentSuggestions(input, chipsEl, team, { exceptFixtureId = null, onPick = () => {} } = {}) {
  const all = opponentSuggestions(team, exceptFixtureId);
  if (!all.length) { chipsEl.hidden = true; return; }
  function paint() {
    const q = input.value.trim().toLowerCase();
    const shown = all
      .filter(s => !q || (s.name.toLowerCase().includes(q) && s.name.toLowerCase() !== q))
      .slice(0, OPPONENT_SUGGESTIONS_SHOWN);
    chipsEl.hidden = !shown.length;
    chipsEl.innerHTML = shown.map(s => `<button type="button" class="chip chip--sm" data-opponent-suggestion="${escapeHtml(s.name)}">${escapeHtml(s.name)}</button>`).join("");
  }
  input.addEventListener("input", paint);
  chipsEl.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-opponent-suggestion]");
    if (!chip) return;
    input.value = chip.dataset.opponentSuggestion;
    input.dispatchEvent(new Event("input", { bubbles: true })); // so listeners (and the draft) see it
    onPick(all.find(s => s.name === chip.dataset.opponentSuggestion));
  });
  paint();
}

function renderAddFixtureForm(team) {
  matchList.innerHTML = `
    <div class="card" data-sport="${team.sport}">
      <div class="field">
        <label class="label" for="fixture-opponent">Opponent</label>
        <input type="text" id="fixture-opponent" autocomplete="off">
      </div>
      <div class="chips opponent-suggestions" id="fixture-opponent-suggestions" aria-label="Teams played before"></div>
      <div class="field">
        <label class="label" for="fixture-date">Date</label>
        <input type="date" id="fixture-date" value="${todayISODate()}">
      </div>
      <p class="label" style="margin-top:12px;">Venue</p>
      <div class="chips" id="fixture-venue-chips">
        <button type="button" class="chip" data-venue="home" aria-pressed="true">Home</button>
        <button type="button" class="chip" data-venue="away" aria-pressed="false">Away</button>
      </div>
      <div class="field" style="margin-top:12px;">
        <label class="label" for="fixture-competition">Competition (optional)</label>
        <input type="text" id="fixture-competition">
      </div>
      <button type="button" id="fixture-save-btn" class="btn" style="margin-top:16px;">Save fixture</button>
      <button type="button" id="fixture-cancel-btn" class="btn btn--ghost" style="margin-top:10px;">Cancel</button>
      <p id="fixture-status" class="tiny" style="color:var(--muted);margin-top:10px;"></p>
    </div>
  `;

  document.getElementById("fixture-cancel-btn").addEventListener("click", () => renderTeamDetail());

  // Picking a known opponent also fills in last time's competition, if blank.
  wireOpponentSuggestions(document.getElementById("fixture-opponent"), document.getElementById("fixture-opponent-suggestions"), team, {
    onPick: (s) => {
      const comp = document.getElementById("fixture-competition");
      if (s?.competition && !comp.value.trim()) comp.value = s.competition;
    }
  });

  document.getElementById("fixture-venue-chips").addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip) return;
    document.querySelectorAll("#fixture-venue-chips .chip").forEach(c => c.setAttribute("aria-pressed", "false"));
    chip.setAttribute("aria-pressed", "true");
  });

  document.getElementById("fixture-save-btn").addEventListener("click", async () => {
    const opponent = document.getElementById("fixture-opponent").value.trim();
    const date = document.getElementById("fixture-date").value;
    const isHome = document.querySelector('#fixture-venue-chips .chip[aria-pressed="true"]').dataset.venue === "home";
    const competition = document.getElementById("fixture-competition").value.trim() || null;
    const statusEl = document.getElementById("fixture-status");

    if (!opponent || !date) {
      statusEl.textContent = "Opponent and date are required.";
      return;
    }

    const userId = await ensureSignedIn();
    if (!userId) return;

    const { error } = await supabaseClient
      .from("fixtures")
      .insert({ team_id: team.id, opponent, date, is_home: isHome, competition, created_by: userId });

    if (error) {
      console.error("Failed to save fixture:", error);
      statusEl.textContent = "Something went wrong — try again.";
      return;
    }

    renderTeamDetail();
  });
}

function renderTeamsScreen() {
  setAppHeaderHidden(false); // the team view hides it for its own header
  currentTeamScreen = null;
  if (teamsSubView === "create") return renderCreateTeamForm();
  if (teamsSubView === "join") return renderJoinTeamForm();

const teamsHtml = userTeams.map(t => `
  <div class="card" style="margin-bottom:10px;cursor:pointer;" data-sport="${t.sport}" data-team-id="${t.id}">
    <p class="stat-value">${escapeHtml(t.name)}</p>
    <p class="label" style="margin-top:4px;">${sportNames[t.sport]} · Invite code: ${t.invite_code}</p>
  </div>
`).join("");

matchList.innerHTML = `
  <div id="teams-list">
    ${teamsHtml || `<p class="empty-state">No teams yet.</p>`}
  </div>
  <button type="button" id="create-team-btn" class="btn" style="margin-top:8px;">Create a team</button>
  <button type="button" id="join-team-btn" class="btn btn--ghost" style="margin-top:10px;">Join a team</button>
`;

  document.getElementById("teams-list").addEventListener("click", async (event) => {
  const card = event.target.closest("[data-team-id]");
  if (!card) return;
  currentTeamId = card.dataset.teamId;
  await renderTeamDetail();
    });
  document.getElementById("create-team-btn").addEventListener("click", () => {
    teamsSubView = "create";
    renderTeamsScreen();
  });
  document.getElementById("join-team-btn").addEventListener("click", () => {
    teamsSubView = "join";
    renderTeamsScreen();
  });
  recordNav();
}

function renderCreateTeamForm() {
  matchList.innerHTML = `
    <div class="card">
      <div class="field">
        <label class="label" for="team-name">Team name</label>
        <input type="text" id="team-name">
      </div>
      <p class="label" style="margin-top:12px;">Sport</p>
      <div class="chips" id="team-sport-chips">
        <button type="button" class="chip" data-sport-option="football" data-sport="football" aria-pressed="false">⚽ Football</button>
        <button type="button" class="chip" data-sport-option="cricket" data-sport="cricket" aria-pressed="false">🏏 Cricket</button>
        <button type="button" class="chip" data-sport-option="golf" data-sport="golf" aria-pressed="false">⛳ Golf</button>
      </div>
      <button type="button" id="team-create-save-btn" class="btn" style="margin-top:16px;">Create</button>
      <button type="button" id="team-cancel-btn" class="btn btn--ghost" style="margin-top:10px;">Cancel</button>
      <p id="team-status" class="tiny" style="color:var(--muted);margin-top:10px;"></p>
    </div>
  `;

  document.getElementById("team-cancel-btn").addEventListener("click", () => {
    teamsSubView = "list";
    renderTeamsScreen();
  });

  document.getElementById("team-sport-chips").addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip) return;
    document.querySelectorAll("#team-sport-chips .chip").forEach(c => c.setAttribute("aria-pressed", "false"));
    chip.setAttribute("aria-pressed", "true");
  });

  document.getElementById("team-create-save-btn").addEventListener("click", async () => {
    const name = document.getElementById("team-name").value.trim();
    const sportChip = document.querySelector('#team-sport-chips .chip[aria-pressed="true"]');
    const statusEl = document.getElementById("team-status");

    if (!name) {
      statusEl.textContent = "Enter a team name first.";
      return;
    }
    if (!sportChip) {
      statusEl.textContent = "Pick a sport first.";
      return;
    }

    const userId = await ensureSignedIn();
    if (!userId) return;

    const { data: team, error: teamError } = await supabaseClient
      .from("teams")
      .insert({ name, sport: sportChip.dataset.sportOption, invite_code: generateInviteCode(), created_by: userId })
      .select()
      .single();

    if (teamError) {
      console.error("Failed to create team:", teamError);
      statusEl.textContent = "Something went wrong — try again.";
      return;
    }

    const { error: memberError } = await supabaseClient
      .from("team_members")
      .insert({ team_id: team.id, user_id: userId, role: "owner" });
    if (memberError) console.error("Failed to add you as owner:", memberError);

    userTeams = await loadUserTeams();
    teamsSubView = "list";
    renderTeamsScreen();
  });
}

function renderJoinTeamForm() {
  matchList.innerHTML = `
    <div class="card">
      <div class="field">
        <label class="label" for="team-search">Find a team</label>
        <input type="search" id="team-search" placeholder="Team name" autocomplete="off" enterkeyhint="search">
      </div>
      <ul id="team-search-results" class="team-search-results" aria-live="polite"></ul>
    </div>
    <div class="card" style="margin-top:10px;">
      <div class="field">
        <label class="label" for="join-code">Or use an invite code</label>
        <input type="text" id="join-code" style="text-transform:uppercase;">
      </div>
      <button type="button" id="team-join-save-btn" class="btn" style="margin-top:12px;">Join</button>
      <p id="join-status" class="tiny" style="color:var(--muted);margin-top:10px;"></p>
    </div>
    <button type="button" id="team-join-cancel-btn" class="btn btn--ghost" style="margin-top:10px;">Cancel</button>
  `;

  document.getElementById("team-join-cancel-btn").addEventListener("click", () => {
    teamsSubView = "list";
    renderTeamsScreen();
  });

  const searchInput = document.getElementById("team-search");
  const resultsEl = document.getElementById("team-search-results");
  let searchTimer = null;
  let searchSeq = 0; // ignore replies to older searches that arrive late
  searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runTeamSearch(searchInput.value, ++searchSeq), 250);
  });
  async function runTeamSearch(raw, seq) {
    const q = raw.trim();
    if (q.length < 2) { resultsEl.innerHTML = ""; return; }
    const { data, error } = await searchTeamsByName(q);
    if (seq !== searchSeq) return;
    resultsEl.innerHTML = error
      ? `<li class="tiny" style="color:var(--muted);">Couldn't search right now. Try again, or use an invite code.</li>`
      : teamSearchRowsHtml(data);
  }
  // One listener on the list (the rows are redrawn on every search).
  resultsEl.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-join-team]");
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    btn.textContent = "Joining…";
    const message = await joinTeam(btn.dataset.joinTeam);
    if (message) { btn.disabled = false; btn.textContent = "Join"; document.getElementById("join-status").textContent = message; }
  });

  document.getElementById("team-join-save-btn").addEventListener("click", async () => {
    const code = document.getElementById("join-code").value.trim().toUpperCase();
    const statusEl = document.getElementById("join-status");
    if (!code) {
      statusEl.textContent = "Enter an invite code first.";
      return;
    }

    const userId = await ensureSignedIn();
    if (!userId) return;

    const { data: team, error: findError } = await supabaseClient
      .from("teams")
      .select("id, name")
      .eq("invite_code", code)
      .maybeSingle();

    if (findError || !team) {
      statusEl.textContent = "Couldn't find a team with that code.";
      return;
    }
    const message = await joinTeam(team.id);
    if (message) statusEl.textContent = message;
  });
}

// Team search by name, shared by Teams → "Join a team" and the first-run
// "Find your team" step. Only name and sport: never pull other teams'
// invite codes into the page.
async function searchTeamsByName(q) {
  // % and _ are wildcards in ilike, so escape them in what was typed.
  const pattern = `%${q.replace(/[\\%_]/g, c => "\\" + c)}%`;
  const { data, error } = await supabaseClient
    .from("teams")
    .select("id, name, sport")
    .ilike("name", pattern)
    .order("name")
    .limit(20);
  if (error) console.error("Team search failed:", error);
  return { data: data || [], error };
}

// Result rows with a Join button (data-join-team) for teams you're not in.
function teamSearchRowsHtml(teams) {
  const mine = new Set((userTeams || []).map(t => t.id));
  return teams.map(t => `
    <li class="team-search-row" data-sport="${t.sport}">
      <div>
        <p class="team-search-row__name">${escapeHtml(t.name)}</p>
        <p class="label">${sportNames[t.sport] || ""}</p>
      </div>
      ${mine.has(t.id)
        ? `<span class="label">You're in</span>`
        : `<button type="button" class="btn btn--sm" data-join-team="${t.id}" aria-label="Join ${escapeHtml(t.name)}">Join</button>`}
    </li>`).join("")
    || `<li class="tiny" style="color:var(--muted);">No teams called that. Check the spelling, or ask a teammate for an invite code.</li>`;
}

// Adds the signed-in user to a team. Returns an error message, or nothing.
async function addMeToTeam(teamId) {
  const userId = await ensureSignedIn();
  if (!userId) return "Sign in first.";
  const { error: joinError } = await supabaseClient
    .from("team_members")
    .insert({ team_id: teamId, user_id: userId, role: "member" });
  if (joinError) {
    console.error("Failed to join team:", joinError);
    return joinError.code === "23505" ? "You're already in this team." : "Something went wrong — try again.";
  }
}

// Joins from the Teams tab and goes back to the teams list.
// Returns an error message to show, or nothing on success.
async function joinTeam(teamId) {
  const message = await addMeToTeam(teamId);
  if (message) return message;
  userTeams = await loadUserTeams();
  teamsSubView = "list";
  renderTeamsScreen();
}

// ── Squad picker (team sheet and "who played?") ─────────────────────────
//
// A squad builds up years of one-off and long-gone players (the WhatsApp
// backfill alone added dozens), so a flat list of everyone is mostly noise.
// The picker shows the regulars first: the SQUAD_SHORTLIST players with the
// most appearances in the last year (all-time as the tie-break), plus anyone
// already picked. Everyone else sits under "Other squad players" with a
// search, so it's clear they're existing players, not new ones. Adding a new
// player is a separate, explicit step, and it checks the name against the
// squad first so the same person doesn't end up in `players` twice.
const SQUAD_SHORTLIST = 15;
const SQUAD_RECENT_DAYS = 365;

// playerId -> { recent, total } appearance counts for this team.
async function loadSquadUsage(teamId) {
  const usage = new Map();
  try {
    const { data: fixtures, error } = await supabaseClient.from("fixtures").select("id, date").eq("team_id", teamId);
    if (error) throw error;
    const dateById = new Map((fixtures || []).map(f => [f.id, f.date]));
    if (!dateById.size) return usage;
    let { data: apps, error: appsError } = await supabaseClient
      .from("fixture_appearances").select("*").in("fixture_id", [...dateById.keys()]);
    if (appsError) throw appsError;
    // Rows for DOTD votes from outside the squad aren't games played.
    apps = (apps || []).filter(a => a.played !== false);
    const cutoff = new Date(Date.now() - SQUAD_RECENT_DAYS * 86400000).toISOString().slice(0, 10);
    (apps || []).forEach(a => {
      const u = usage.get(a.player_id) || { recent: 0, total: 0 };
      u.total++;
      if ((dateById.get(a.fixture_id) || "") >= cutoff) u.recent++;
      usage.set(a.player_id, u);
    });
  } catch (err) {
    // Without counts the picker still works: it just falls back to members
    // first, then A–Z.
    console.error("Failed to load squad usage:", err);
  }
  return usage;
}

function normalisePlayerName(name) {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

// ── Paste a squad from WhatsApp ───────────────────────────────────────
// The captain posts the squad in the group chat as one name per line, wrapped
// in a date, the opposition, meet/KO times and a sign-off. Rather than tick
// 14 chips by hand, the whole message can be pasted and the names pulled out.

// One line of a pasted message, tidied: drops a WhatsApp export prefix
// ("19/09/2024, 11:01 - Jack: "), *bold*/_italic_ markers, list numbers,
// bullets and emoji at either end, and captain/keeper tags.
function cleanSquadLine(line) {
  return String(line || "")
    .replace(/^\[?\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(:\d{2})?\]?\s*-?\s*[^:]{1,40}:\s*/, "")
    .replace(/[*_~]/g, "")
    .replace(/\((c|vc|gk|capt?)\)/gi, "")
    .replace(/^[^\p{L}]+/u, "")
    .replace(/[^\p{L}.'’)]+$/u, "")
    .replace(/\s+/g, " ")
    .trim();
}

// A name is a short line with no digits or colon ("Meet: 13:15", "KO: 14:00",
// "SATURDAY 5th DECEMBER" all fail) and isn't a fixture line ("GCAFC vs X").
function looksLikeSquadName(line) {
  if (!line || line.length > 30) return false;
  if (/[\d:@/]/.test(line)) return false;
  if (/\b(vs?|squad|team|kit|location|meet|ko|kick|opposition|subs?)\b/i.test(line)) return false;
  const words = line.split(" ").length;
  return words >= 1 && words <= 3;
}

// The names, in order. The squad is the longest run of name-like lines, so a
// stray one-liner such as "Let's win" at the end is left behind. A list with
// a blank line between every name has no long run, so then every name-like
// line is taken and anything wrong can be left out on the review step.
function parseSquadMessage(text) {
  const blocks = [];
  let run = [];
  String(text || "").split(/\r?\n/).map(cleanSquadLine).forEach(line => {
    if (looksLikeSquadName(line)) { run.push(line); return; }
    if (run.length) blocks.push(run);
    run = [];
  });
  if (run.length) blocks.push(run);
  const longest = blocks.reduce((best, b) => (b.length > best.length ? b : best), []);
  const names = longest.length >= 3 ? longest : blocks.flat();
  const seen = new Set();
  return names.filter(n => {
    const key = normaliseForSquadMatch(n);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normaliseForSquadMatch(name) {
  return normalisePlayerName(name).replace(/[’`]/g, "'").replace(/\./g, "");
}

// Who a pasted name could be. "sure" means it can be ticked without asking:
// one player has that exact name or alias, or that surname ("Kirchner" →
// "Jack Kirchner"). A first-name-only match is offered but must be checked.
function matchSquadName(raw, squad, aliasesById) {
  const key = normaliseForSquadMatch(raw);
  const exact = squad.filter(p =>
    normaliseForSquadMatch(p.name) === key ||
    (aliasesById.get(p.playerId) || []).some(a => normaliseForSquadMatch(a) === key));
  if (exact.length) return { candidates: exact, sure: exact.length === 1, viaAlias: true };
  const bySurname = squad.filter(p => {
    const words = normaliseForSquadMatch(p.name).split(" ");
    return words.length > 1 && (words.slice(1).join(" ") === key || words[words.length - 1] === key);
  });
  if (bySurname.length) return { candidates: bySurname, sure: bySurname.length === 1 };
  const byFirst = squad.filter(p => normaliseForSquadMatch(p.name).split(" ")[0] === key);
  return { candidates: byFirst, sure: false };
}

// squad: [{ playerId, userId, name, ... }]; `pickedKey` is the boolean field
// that means "picked" on those objects ("isIn" on the sheet, "inSquad" on a
// result). makeEntry(newPlayerRow) builds a squad entry for a new player.
// The container is re-created whenever its screen re-renders, so the
// listeners below are attached once per container.
function mountSquadPicker({ el, team, squad, pickedKey, usage, makeEntry, onChange }) {
  const rankOf = (p) => {
    const u = usage.get(p.playerId) || { recent: 0, total: 0 };
    return [u.recent, u.total, p.userId ? 1 : 0];
  };
  const byRank = (a, b) => {
    const ra = rankOf(a), rb = rankOf(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return rb[i] - ra[i];
    return a.name.localeCompare(b.name);
  };
  const ranked = [...squad].sort(byRank);
  // Shortlisted for this visit; doesn't change as people are ticked, so
  // chips don't jump about. Picking someone from "Other" promotes them.
  const shortlist = new Set(ranked.slice(0, SQUAD_SHORTLIST).map(p => p.playerId));
  squad.forEach(p => { if (p[pickedKey]) shortlist.add(p.playerId); });

  el.innerHTML = `
    <p class="label squad-picker__count" data-squad-count></p>
    <div class="squad-picker__paste">
      <button type="button" class="btn btn--ghost btn--sm" data-paste-open>Paste squad from WhatsApp</button>
      <div data-paste-panel hidden>
        <div class="field">
          <label class="label" for="${el.id}-paste">The squad message</label>
          <textarea id="${el.id}-paste" data-paste-text rows="6" placeholder="Copy the captain's squad message in WhatsApp and paste it here"></textarea>
        </div>
        <div class="squad-picker__new-actions">
          <button type="button" class="btn btn--sm" data-paste-read>Find names</button>
          <button type="button" class="btn btn--ghost btn--sm" data-paste-cancel>Cancel</button>
        </div>
        <div data-paste-review hidden></div>
      </div>
    </div>
    <div class="chips squad-picker__main" data-squad-main></div>
    <details class="squad-picker__others" data-squad-others-wrap>
      <summary data-squad-others-summary></summary>
      <div class="field squad-picker__search">
        <label class="label" for="${el.id}-search">Search the squad</label>
        <input type="search" id="${el.id}-search" data-squad-search placeholder="Name" autocomplete="off">
      </div>
      <div class="chips" data-squad-others></div>
      <p class="tiny squad-picker__empty" data-squad-none hidden>No one in the squad matches. If they've never played for ${escapeHtml(team.name)}, add them as a new player below.</p>
    </details>
    <div class="squad-picker__new">
      <button type="button" class="btn btn--ghost btn--sm" data-squad-new-open>+ New player</button>
      <div data-squad-new hidden>
        <div class="field">
          <label class="label" for="${el.id}-new">New player's first and last name</label>
          <input type="text" id="${el.id}-new" data-squad-new-input maxlength="40" autocomplete="off" placeholder="Someone who's never played for us">
        </div>
        <div class="squad-picker__new-actions">
          <button type="button" class="btn btn--sm" data-squad-new-add>Add to squad</button>
          <button type="button" class="btn btn--ghost btn--sm" data-squad-new-cancel>Cancel</button>
        </div>
      </div>
      <p class="tiny squad-picker__msg" data-squad-msg role="status"></p>
    </div>`;

  const q = (sel) => el.querySelector(sel);
  const chip = (p) => `<button type="button" class="chip" data-squad-pick="${p.playerId}" aria-pressed="${!!p[pickedKey]}">${escapeHtml(p.name)}</button>`;

  function paint() {
    const main = ranked.filter(p => shortlist.has(p.playerId));
    const others = ranked.filter(p => !shortlist.has(p.playerId)).sort((a, b) => a.name.localeCompare(b.name));
    const term = normalisePlayerName(q("[data-squad-search]").value);
    const shown = term ? others.filter(p => normalisePlayerName(p.name).includes(term)) : others;
    q("[data-squad-main]").innerHTML = main.map(chip).join("");
    q("[data-squad-others]").innerHTML = shown.map(chip).join("");
    q("[data-squad-none]").hidden = !(term && !shown.length);
    q("[data-squad-others-wrap]").hidden = !others.length;
    q("[data-squad-others-summary]").textContent = `Other squad players (${others.length})`;
    const picked = squad.filter(p => p[pickedKey]).length;
    q("[data-squad-count]").textContent = `Picked: ${picked}`;
    onChange?.(picked);
  }

  function say(text) { q("[data-squad-msg]").textContent = text; }

  // The review step: one row per pasted name. Rows start on the player
  // they surely are; anything else waits for a choice, so a name is never
  // silently dropped or given to the wrong person.
  let pasteRows = [];
  function closePaste() {
    q("[data-paste-panel]").hidden = true;
    q("[data-paste-open]").hidden = false;
    q("[data-paste-text]").value = "";
    q("[data-paste-review]").hidden = true;
    q("[data-paste-review]").innerHTML = "";
    pasteRows = [];
  }

  async function readPaste() {
    const names = parseSquadMessage(q("[data-paste-text]").value);
    const review = q("[data-paste-review]");
    if (!names.length) {
      review.hidden = false;
      review.innerHTML = `<p class="tiny squad-paste__note">No names found. Paste the message with one name per line.</p>`;
      return;
    }
    // Aliases ("Shep", "Rendu") come straight from the players table, so a
    // match confirmed on another screen or device is known here too.
    const aliasesById = new Map();
    const { data: aliasRows, error } = await supabaseClient
      .from("players").select("id, aliases").eq("team_id", team.id);
    if (error) console.error("Failed to load player aliases:", error);
    (aliasRows || []).forEach(r => aliasesById.set(r.id, r.aliases || []));

    pasteRows = names.map(raw => {
      const m = matchSquadName(raw, squad, aliasesById);
      return {
        raw,
        candidates: m.candidates,
        sure: m.sure,
        viaAlias: !!m.viaAlias,
        choice: m.sure || m.candidates.length === 1 ? m.candidates[0].playerId : "",
        newName: ""
      };
    });
    paintPasteReview();
  }

  function paintPasteReview() {
    const review = q("[data-paste-review]");
    const everyone = [...squad].sort((a, b) => a.name.localeCompare(b.name));
    const option = (p, chosen) => `<option value="${p.playerId}" ${p.playerId === chosen ? "selected" : ""}>${escapeHtml(p.name)}</option>`;
    const alreadyPicked = squad.filter(p => p[pickedKey]).length;
    review.hidden = false;
    review.innerHTML = `
      <p class="label squad-paste__heading">Found ${pasteRows.length} name${pasteRows.length === 1 ? "" : "s"}</p>
      ${pasteRows.map((r, i) => `
        <div class="squad-paste__row" data-paste-row="${i}">
          <div class="squad-paste__raw">
            <span>${escapeHtml(r.raw)}</span>
            <span class="tiny squad-paste__state" data-paste-state="${i}"></span>
          </div>
          <div class="field">
            <label class="sr-only" for="${el.id}-paste-${i}">Who is ${escapeHtml(r.raw)}?</label>
            <select id="${el.id}-paste-${i}" data-paste-choice="${i}">
              <option value="" ${r.choice ? "" : "selected"}>Choose…</option>
              ${r.candidates.length && !r.sure ? `<optgroup label="Best matches">${r.candidates.map(p => option(p, r.choice)).join("")}</optgroup>` : ""}
              <optgroup label="Squad">${everyone.map(p => option(p, r.choice)).join("")}</optgroup>
              <optgroup label="Not in the squad">
                <option value="__new" ${r.choice === "__new" ? "selected" : ""}>Add as a new player</option>
                <option value="__skip" ${r.choice === "__skip" ? "selected" : ""}>Leave out</option>
              </optgroup>
            </select>
          </div>
          <div class="field" data-paste-new-wrap="${i}" ${r.choice === "__new" ? "" : "hidden"}>
            <label class="label" for="${el.id}-paste-new-${i}">New player's first and last name</label>
            <input type="text" id="${el.id}-paste-new-${i}" data-paste-new="${i}" maxlength="40" autocomplete="off" value="${escapeHtml(r.newName)}" placeholder="e.g. Tom ${escapeHtml(r.raw)}">
          </div>
        </div>`).join("")}
      ${alreadyPicked ? `<label class="squad-paste__replace tiny"><input type="checkbox" data-paste-replace checked> Replace the ${alreadyPicked} already picked</label>` : ""}
      <p class="tiny squad-paste__note" data-paste-todo></p>
      <button type="button" class="btn btn--sm" data-paste-apply>Pick these players</button>`;
    paintPasteStates();
  }

  // Updates the per-row labels and the button without redrawing the rows,
  // so a half-typed new name doesn't lose focus.
  function paintPasteStates() {
    let todo = 0;
    pasteRows.forEach((r, i) => {
      const state = q(`[data-paste-state="${i}"]`);
      const chosen = squad.find(p => p.playerId === r.choice);
      let text = "";
      if (r.choice === "__skip") text = "Left out";
      else if (r.choice === "__new") text = "New player";
      else if (chosen && r.sure && r.choice === r.candidates[0].playerId) text = "✓";
      else if (chosen) text = "Check";
      else { text = r.candidates.length ? "Which one?" : "Not recognised"; todo++; }
      state.textContent = text;
      state.dataset.state = text === "✓" ? "ok" : chosen || r.choice ? "set" : "todo";
    });
    q("[data-paste-todo]").textContent = todo
      ? `${todo} name${todo === 1 ? " needs" : "s need"} a choice before they can be picked.`
      : "";
    q("[data-paste-apply]").disabled = todo > 0;
  }

  async function applyPaste(button) {
    const newRows = pasteRows.filter(r => r.choice === "__new");
    for (const r of newRows) {
      r.newName = r.newName.trim().replace(/\s+/g, " ");
      if (!r.newName.includes(" ")) {
        q("[data-paste-todo]").textContent = `Add a first and last name for “${r.raw}”, e.g. “Tom ${r.raw}”.`;
        q(`[data-paste-new="${pasteRows.indexOf(r)}"]`)?.focus();
        return;
      }
    }
    button.disabled = true;

    // New players are created in one go. The pasted name is kept as an
    // alias when it differs, so next week's "Copsey" finds "Tom Copsey".
    if (newRows.length) {
      const { data: created, error } = await supabaseClient
        .from("players")
        .insert(newRows.map(r => ({
          team_id: team.id,
          display_name: r.newName,
          aliases: normaliseForSquadMatch(r.raw) === normaliseForSquadMatch(r.newName) ? [] : [r.raw]
        })))
        .select();
      if (error) {
        console.error("Failed to add pasted players:", error);
        q("[data-paste-todo]").textContent = "Couldn't add the new players. Try again.";
        button.disabled = false;
        return;
      }
      newRows.forEach((r, i) => {
        const entry = makeEntry(created[i]);
        squad.push(entry);
        ranked.push(entry);
        r.choice = entry.playerId;
      });
    }

    const replace = q("[data-paste-replace]")?.checked;
    if (replace) squad.forEach(p => { p[pickedKey] = false; });
    const picked = new Set();
    pasteRows.forEach(r => {
      const p = squad.find(x => x.playerId === r.choice);
      if (!p) return;
      p[pickedKey] = true;
      shortlist.add(p.playerId);
      picked.add(p.playerId);
    });

    // A name matched by hand becomes an alias of that player, so the same
    // name is recognised straight away next time. Not saving it only means
    // asking again, so a failure here doesn't stop the picks.
    const learnt = pasteRows.filter(r => !newRows.includes(r) && !r.viaAlias &&
      squad.some(p => p.playerId === r.choice) &&
      !(r.sure && r.choice === r.candidates[0].playerId));
    if (learnt.length) {
      const { data: rows } = await supabaseClient
        .from("players").select("id, aliases").in("id", [...new Set(learnt.map(r => r.choice))]);
      for (const row of rows || []) {
        const extra = learnt.filter(r => r.choice === row.id).map(r => r.raw);
        const aliases = [...new Set([...(row.aliases || []), ...extra])];
        const { error } = await supabaseClient.from("players").update({ aliases }).eq("id", row.id);
        if (error) console.error("Failed to save player alias:", error);
      }
    }

    const skipped = pasteRows.filter(r => r.choice === "__skip").length;
    closePaste();
    say(`${picked.size} picked from the message` +
      (newRows.length ? `, including ${newRows.length} new player${newRows.length === 1 ? "" : "s"}` : "") +
      (skipped ? `. ${skipped} left out` : "") + ".");
    paint();
    // The draft autosave runs off clicks, which fired before the saves above
    // finished, so save once more now the picks are in.
    if (typeof saveTeamDraft === "function") saveTeamDraft();
  }

  el.addEventListener("click", async (event) => {
    const pick = event.target.closest("[data-squad-pick]");
    if (pick) {
      const p = squad.find(x => x.playerId === pick.dataset.squadPick);
      if (!p) return;
      p[pickedKey] = !p[pickedKey];
      if (p[pickedKey] && !shortlist.has(p.playerId)) {
        shortlist.add(p.playerId); // moves up into the main list
        say(`${p.name} added to the picks.`);
      }
      paint();
      return;
    }
    if (event.target.closest("[data-paste-open]")) {
      q("[data-paste-panel]").hidden = false;
      q("[data-paste-open]").hidden = true;
      q("[data-paste-text]").focus();
      return;
    }
    if (event.target.closest("[data-paste-cancel]")) { closePaste(); return; }
    const readBtn = event.target.closest("[data-paste-read]");
    if (readBtn) {
      readBtn.disabled = true;
      await readPaste();
      readBtn.disabled = false;
      return;
    }
    const applyBtn = event.target.closest("[data-paste-apply]");
    if (applyBtn) { await applyPaste(applyBtn); return; }
    if (event.target.closest("[data-squad-new-open]")) {
      q("[data-squad-new]").hidden = false;
      q("[data-squad-new-open]").hidden = true;
      q("[data-squad-new-input]").focus();
      return;
    }
    if (event.target.closest("[data-squad-new-cancel]")) {
      q("[data-squad-new]").hidden = true;
      q("[data-squad-new-open]").hidden = false;
      q("[data-squad-new-input]").value = "";
      return;
    }
    const addBtn = event.target.closest("[data-squad-new-add]");
    if (addBtn) {
      const input = q("[data-squad-new-input]");
      const name = input.value.trim().replace(/\s+/g, " ");
      if (!name) { input.focus(); return; }
      const existing = squad.find(p => normalisePlayerName(p.name) === normalisePlayerName(name));
      if (existing) {
        existing[pickedKey] = true;
        shortlist.add(existing.playerId);
        input.value = "";
        say(`${existing.name} is already in the squad, so they've been picked rather than added again.`);
        paint();
        return;
      }
      // First and last name, so short names ("Shepherd", "J. Smith") work
      // on the pitch and in scorer lines.
      if (!name.includes(" ")) { say("Add their surname too, e.g. “Harry Shepherd”."); input.focus(); return; }
      addBtn.disabled = true;
      const { data: newPlayer, error } = await supabaseClient
        .from("players")
        .insert({ team_id: team.id, display_name: name })
        .select()
        .single();
      addBtn.disabled = false;
      if (error) { console.error("Failed to add player:", error); say("Couldn't add that player. Try again."); return; }
      const entry = makeEntry(newPlayer);
      entry[pickedKey] = true;
      squad.push(entry);
      ranked.push(entry);
      shortlist.add(entry.playerId);
      input.value = "";
      say(`${newPlayer.display_name} added to the squad and picked.`);
      paint();
    }
  });
  el.addEventListener("input", (event) => {
    if (event.target.matches("[data-squad-search]")) paint();
    if (event.target.matches("[data-paste-new]")) pasteRows[+event.target.dataset.pasteNew].newName = event.target.value;
  });
  el.addEventListener("change", (event) => {
    const select = event.target.closest("[data-paste-choice]");
    if (!select) return;
    const i = +select.dataset.pasteChoice;
    pasteRows[i].choice = select.value;
    const wrap = q(`[data-paste-new-wrap="${i}"]`);
    wrap.hidden = select.value !== "__new";
    if (!wrap.hidden) q(`[data-paste-new="${i}"]`).focus();
    paintPasteStates();
  });
  el.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.matches("[data-squad-new-input]")) {
      event.preventDefault();
      q("[data-squad-new-add]").click();
    }
  });

  paint();
}

async function loadOrCreateTeamSheet(fixtureId) {
  const { data: existing } = await supabaseClient
    .from("team_sheets")
    .select("*")
    .eq("fixture_id", fixtureId)
    .maybeSingle();

  if (existing) return existing;

  const userId = await ensureSignedIn();
  const { data: created, error } = await supabaseClient
    .from("team_sheets")
    .insert({ fixture_id: fixtureId, created_by: userId })
    .select()
    .single();

  if (error) { console.error("Failed to create team sheet:", error); return null; }
  return created;
}

async function renderTeamSheetScreen(fixture, team) {
  const sheet = await loadOrCreateTeamSheet(fixture.id);
  if (!sheet) return;

  // A past game gets the same screen, for recording the line-up after the
  // fact. With nothing picked yet, start from who actually played.
  const isPast = fixture.date < todayISODate();
  const [players, { data: selections }, usage, { data: played }] = await Promise.all([
    ensurePlayersForTeam(team.id, team.members),
    supabaseClient.from("team_sheet_selections").select("*").eq("team_sheet_id", sheet.id),
    loadSquadUsage(team.id),
    isPast
      ? supabaseClient.from("fixture_appearances").select("*").eq("fixture_id", fixture.id)
      : Promise.resolve({ data: [] })
  ]);
  const playedIds = new Set((played || []).filter(a => a.played !== false).map(a => a.player_id));
  const startFromPlayed = isPast && !(selections || []).some(s => s.is_in) && playedIds.size > 0;

  const selectionByUser = new Map();
  const selectionByPlayer = new Map();
  const slotByUser = new Map();
  const slotByPlayer = new Map();
  const roleByUser = new Map();
  const roleByPlayer = new Map();
  (selections || []).forEach(s => {
    if (s.user_id) { selectionByUser.set(s.user_id, s.is_in); slotByUser.set(s.user_id, s.position_slot); roleByUser.set(s.user_id, s.sub_role); }
    if (s.player_id) { selectionByPlayer.set(s.player_id, s.is_in); slotByPlayer.set(s.player_id, s.position_slot); roleByPlayer.set(s.player_id, s.sub_role); }
  });

  const squad = players.map(p => ({
    playerId: p.id,
    userId: p.user_id,
    name: p.display_name,
    isIn: startFromPlayed
      ? playedIds.has(p.id)
      : p.user_id ? !!selectionByUser.get(p.user_id) : !!selectionByPlayer.get(p.id)
  }));

  // The line-up: 11 slots of player ids (or null), in the formation's order.
  const lineup = {
    formation: FORMATIONS[sheet.formation] ? sheet.formation : DEFAULT_FORMATION,
    slots: Array(11).fill(null),
    subRoles: {}, // playerId → "gk" | "def" | "mid" | "fwd", for picked players not on the pitch
    sel: null
  };
  squad.forEach(p => {
    const slot = p.userId ? slotByUser.get(p.userId) : slotByPlayer.get(p.playerId);
    if (p.isIn && slot >= 1 && slot <= 11 && !lineup.slots[slot - 1]) lineup.slots[slot - 1] = p.playerId;
    const role = p.userId ? roleByUser.get(p.userId) : roleByPlayer.get(p.playerId);
    if (p.isIn && SUB_ROLES.some(r => r.id === role)) lineup.subRoles[p.playerId] = role;
  });

  // Unsaved picks from before the app was closed win over the saved sheet.
  const restored = restoreTeamDraft("sheet", fixture.id);
  if (restored) {
    const inIds = new Set(restored.data.inIds || []);
    squad.forEach(p => { p.isIn = inIds.has(p.playerId); });
    if (FORMATIONS[restored.data.formation]) lineup.formation = restored.data.formation;
    lineup.slots = (restored.data.slots || []).slice(0, 11).map(id => (id && inIds.has(id) ? id : null));
    while (lineup.slots.length < 11) lineup.slots.push(null);
    lineup.subRoles = Object.fromEntries(Object.entries(restored.data.subRoles || {}).filter(([id]) => inIds.has(id)));
  }
  activeTeamSheet = { fixtureId: fixture.id, squad, lineup };
  currentTeamScreen = { kind: "sheet", fixtureId: fixture.id };

  matchList.innerHTML = `
    <div class="card" data-sport="${team.sport}">
      <p class="stat-value">${escapeHtml(fixture.opponent)} (${fixture.is_home ? "H" : "A"})</p>
      <p class="label" style="margin-top:4px;">${fixture.date} · ${isPast ? "Line-up" : sheet.status === "published" ? "Published" : "Draft"}</p>
      ${startFromPlayed ? `<p class="tiny" style="color:var(--muted);margin-top:8px;">Squad filled in from who played. Place them on the pitch below.</p>` : ""}
    </div>

    <p class="label" style="margin-top:16px;">Squad</p>
    <div class="card squad-picker" id="sheet-squad-picker"></div>

    <p class="label" style="margin-top:16px;">Formation</p>
    <div id="sheet-formation" data-sport="${team.sport}" style="${tvClubStyle(team)}"></div>

    ${isPast ? "" : `<button type="button" id="sheet-save-draft-btn" class="btn btn--ghost" style="margin-top:16px;">Save draft</button>`}
    <button type="button" id="sheet-publish-btn" class="btn" style="margin-top:${isPast ? 16 : 10}px;">${isPast ? "Save line-up" : "Publish"}</button>
    <button type="button" id="sheet-back-btn" class="btn btn--ghost" style="margin-top:10px;">Back</button>
    <p id="sheet-status" class="tiny" style="color:var(--muted);margin-top:10px;"></p>
  `;

  mountSquadPicker({
    el: document.getElementById("sheet-squad-picker"),
    team, squad, usage,
    pickedKey: "isIn",
    makeEntry: (row) => ({ playerId: row.id, userId: null, name: row.display_name, isIn: true }),
    // Someone unticked from the squad comes off the pitch too.
    onChange: () => {
      lineup.slots = lineup.slots.map(id => (id && squad.find(p => p.playerId === id)?.isIn ? id : null));
      paintFormation(document.getElementById("sheet-formation"), lineup, squad);
    }
  });
  wireFormation(document.getElementById("sheet-formation"), lineup, squad);

  document.getElementById("sheet-back-btn").addEventListener("click", () => navBack(() => renderTeamDetail()));
  if (restored) {
    showRestoredNote(() => {
      discardTeamDraft("sheet", fixture.id);
      renderTeamSheetScreen(fixture, team);
    });
  }
  recordNav();

  async function saveSelections(newStatus) {
    const statusEl = document.getElementById("sheet-status");

    const memberRows = [];
    const adHocRows = [];
    squad.forEach(p => {
      const isIn = !!p.isIn;
      const slot = lineup.slots.indexOf(p.playerId);
      const position_slot = isIn && slot !== -1 ? slot + 1 : null;
      // A position for the bench only: starters' come from their slot.
      const sub_role = isIn && slot === -1 ? lineup.subRoles[p.playerId] || null : null;
      if (p.userId) {
        memberRows.push({ team_sheet_id: sheet.id, user_id: p.userId, is_in: isIn, position_slot, sub_role });
      } else {
        adHocRows.push({ team_sheet_id: sheet.id, player_id: p.playerId, is_in: isIn, position_slot, sub_role });
      }
    });

    if (memberRows.length) {
      const { error } = await supabaseClient
        .from("team_sheet_selections")
        .upsert(memberRows, { onConflict: "team_sheet_id,user_id" });
      if (error) { console.error("Failed to save member selections:", error); statusEl.textContent = "Something went wrong."; return; }
    }
    if (adHocRows.length) {
      const { error } = await supabaseClient
        .from("team_sheet_selections")
        .upsert(adHocRows, { onConflict: "team_sheet_id,player_id" });
      if (error) { console.error("Failed to save ad-hoc selections:", error); statusEl.textContent = "Something went wrong."; return; }
    }

    const { error: statusError } = await supabaseClient
      .from("team_sheets")
      .update({ status: newStatus, formation: lineup.formation })
      .eq("id", sheet.id);
    if (statusError) {
      console.error("Failed to update sheet:", statusError);
      statusEl.textContent = "The squad saved, but the formation didn't. Try again.";
      return;
    }

    markTeamDraftSaved("sheet", fixture.id);
    statusEl.textContent = isPast ? "Line-up saved." : newStatus === "published" ? "Published." : "Draft saved.";
  }

  document.getElementById("sheet-save-draft-btn")?.addEventListener("click", () => saveSelections("draft"));
  document.getElementById("sheet-publish-btn").addEventListener("click", () => saveSelections("published"));
}

// ── Formations (11-a-side) ───────────────────────────────────────────────
// Each formation is 11 [label, x%, y%] positions, keeper first, then
// defenders, midfielders, forwards. Keeping that order across every shape is
// what lets a switch from 4-4-2 to 4-3-3 keep most players where they were:
// slot N is always "the Nth player back to front".
const FORMATIONS = {
  "4-4-2":   [["GK", 50, 89], ["LB", 14, 71], ["CB", 38, 74], ["CB", 62, 74], ["RB", 86, 71], ["LM", 14, 46], ["CM", 38, 49], ["CM", 62, 49], ["RM", 86, 46], ["ST", 36, 20], ["ST", 64, 20]],
  "4-3-3":   [["GK", 50, 89], ["LB", 14, 71], ["CB", 38, 74], ["CB", 62, 74], ["RB", 86, 71], ["CM", 26, 49], ["CM", 50, 52], ["CM", 74, 49], ["LW", 16, 22], ["ST", 50, 17], ["RW", 84, 22]],
  "4-2-3-1": [["GK", 50, 89], ["LB", 14, 72], ["CB", 38, 75], ["CB", 62, 75], ["RB", 86, 72], ["DM", 36, 57], ["DM", 64, 57], ["LW", 16, 36], ["AM", 50, 38], ["RW", 84, 36], ["ST", 50, 15]],
  "3-5-2":   [["GK", 50, 89], ["CB", 26, 73], ["CB", 50, 75], ["CB", 74, 73], ["LWB", 11, 48], ["CM", 30, 51], ["CM", 50, 46], ["CM", 70, 51], ["RWB", 89, 48], ["ST", 36, 20], ["ST", 64, 20]],
  "5-3-2":   [["GK", 50, 89], ["LWB", 10, 66], ["CB", 30, 74], ["CB", 50, 76], ["CB", 70, 74], ["RWB", 90, 66], ["CM", 26, 47], ["CM", 50, 49], ["CM", 74, 47], ["ST", 36, 20], ["ST", 64, 20]]
};
const DEFAULT_FORMATION = "4-4-2";
// Positions for subs (picked, not on the pitch), so they count in
// position-based stats like clean sheets.
const SUB_ROLES = [
  { id: "gk", label: "GK", name: "Goalkeeper" },
  { id: "def", label: "DEF", name: "Defence" },
  { id: "mid", label: "MID", name: "Midfield" },
  { id: "fwd", label: "FWD", name: "Attack" }
];

function formationInitials(name) {
  const words = String(name || "?").split(/[\s-]+/).filter(Boolean);
  return (words.length === 1 ? words[0].slice(0, 2) : words.map(w => w[0]).join("").slice(0, 2)).toUpperCase();
}

// Short names for tight spots (pitch, scorer lines, wide tables): the
// surname alone, "J. Smith" when someone else in `allNames` shares the
// surname, and the full name if the initial clashes too. One-word names
// (nicknames not yet tidied up) stay as they are. Pass every name that
// could appear alongside, so the same person reads the same everywhere.
function makeShortNamer(allNames) {
  const split = (name) => {
    const words = String(name || "").trim().split(/\s+/).filter(Boolean);
    return { first: words.length > 1 ? words[0] : "", last: words[words.length - 1] || "" };
  };
  const bySurname = new Map();
  new Set(allNames.filter(Boolean)).forEach(n => {
    const key = split(n).last.toLowerCase();
    if (!bySurname.has(key)) bySurname.set(key, []);
    bySurname.get(key).push(n);
  });
  return (name) => {
    const { first, last } = split(name);
    if (!first) return last;
    const others = (bySurname.get(last.toLowerCase()) || []).filter(n => n !== name);
    if (!others.length) return last;
    const initial = first[0].toUpperCase();
    const sameInitial = others.some(n => (split(n).first[0] || "").toUpperCase() === initial);
    return sameInitial ? String(name).trim() : `${initial}. ${last}`;
  };
}

// The squad as goal-read.js wants it: with the short name to show on the pitch.
function goalReplayPlayers(players) {
  const short = makeShortNamer(players.map(p => p.name));
  return players.map(p => ({ ...p, label: short(p.name) }));
}

// A read-only pitch for the match report: no chips, no picking.
// `slots` is 11 player names (or null), in the formation's order; `subs` is
// [{ name, role }] for the bench. `shortName` turns a full name into what
// fits under a disc; without one, every name in the line-up is the pool.
function formationPitchHtml(formation, slots, subs = [], shortName = null) {
  shortName = shortName || makeShortNamer([...slots, ...subs.map(sb => sb.name)]);
  const positions = FORMATIONS[formation];
  if (!positions) return "";
  const placed = slots.filter(Boolean).length;
  return `
    <div class="pitch pitch--static" role="img" aria-label="${formation}, ${placed} of 11 placed: ${positions.map(([label], i) => `${label} ${slots[i] ? escapeHtml(slots[i]) : "empty"}`).join(", ")}">
      <span class="pitch__line pitch__line--box-top" aria-hidden="true"></span>
      <span class="pitch__line pitch__line--half" aria-hidden="true"></span>
      <span class="pitch__line pitch__line--circle" aria-hidden="true"></span>
      <span class="pitch__line pitch__line--box-bottom" aria-hidden="true"></span>
      ${positions.map(([label, x, y], i) => `
        <span class="pitch__slot" style="left:${x}%;top:${y}%;" aria-hidden="true">
          <span class="pitch__disc ${slots[i] ? "pitch__disc--filled" : ""}">${slots[i] ? escapeHtml(formationInitials(slots[i])) : ""}</span>
          <span class="pitch__name">${slots[i] ? escapeHtml(shortName(slots[i])) : label}</span>
        </span>`).join("")}
    </div>
    ${subs.length ? `<p class="team-muted pitch-subs">Subs: ${subs.map(sb => `${escapeHtml(shortName(sb.name))}${sb.role ? ` <span class="label">${SUB_ROLES.find(r => r.id === sb.role)?.label || ""}</span>` : ""}`).join(", ")}</p>` : ""}`;
}

// Draws the formation chips, the pitch and the "pick for…" list from
// `lineup` (no listeners here: wireFormation adds one, once).
function paintFormation(el, lineup, squad) {
  if (!el) return;
  const positions = FORMATIONS[lineup.formation];
  const nameOf = (id) => squad.find(p => p.playerId === id)?.name || "";
  const shortName = makeShortNamer(squad.map(p => p.name));
  const placed = new Set(lineup.slots.filter(Boolean));
  const available = squad.filter(p => p.isIn && !placed.has(p.playerId)).sort((a, b) => a.name.localeCompare(b.name));
  const filled = placed.size;
  const sel = lineup.sel;

  el.innerHTML = `
    <div class="chips formation-chips" role="group" aria-label="Formation">
      ${Object.keys(FORMATIONS).map(f => `<button type="button" class="chip" data-formation="${f}" aria-pressed="${f === lineup.formation}">${f}</button>`).join("")}
    </div>
    <div class="pitch" role="group" aria-label="${lineup.formation} line-up, ${filled} of 11 placed">
      <span class="pitch__line pitch__line--box-top" aria-hidden="true"></span>
      <span class="pitch__line pitch__line--half" aria-hidden="true"></span>
      <span class="pitch__line pitch__line--circle" aria-hidden="true"></span>
      <span class="pitch__line pitch__line--box-bottom" aria-hidden="true"></span>
      ${positions.map(([label, x, y], i) => {
        const id = lineup.slots[i];
        const name = id ? nameOf(id) : "";
        return `
          <button type="button" class="pitch__slot" data-slot="${i}" style="left:${x}%;top:${y}%;"
            aria-pressed="${sel === i}" aria-label="${label}${name ? `, ${escapeHtml(name)}` : ", empty"}">
            <span class="pitch__disc ${id ? "pitch__disc--filled" : ""}">${id ? escapeHtml(formationInitials(name)) : "+"}</span>
            <span class="pitch__name">${id ? escapeHtml(shortName(name)) : label}</span>
          </button>`;
      }).join("")}
    </div>
    <div class="card formation-bench">
      <div class="card-head">
        <p class="label">${sel === null ? `Placed ${filled} of 11 · tap a position, then a player` : `Pick for ${positions[sel][0]}`}</p>
        ${sel !== null && lineup.slots[sel] ? `<button type="button" class="team-link team-link--small" data-slot-clear>Leave empty</button>` : ""}
      </div>
      ${available.length ? `
        <p class="tiny" style="color:var(--muted);margin:8px 0 0;">${filled >= 11 ? "Subs: give each a position so they count in the stats." : "Tap a name to put them on the pitch. Subs: give them a position so they count in the stats."}</p>
        <ul class="bench-list">
          ${available.map(p => `
            <li class="bench-row">
              <button type="button" class="chip bench-row__name" data-bench="${p.playerId}" aria-label="Put ${escapeHtml(p.name)} on the pitch">${escapeHtml(p.name)}</button>
              <span class="chips bench-row__roles" role="group" aria-label="${escapeHtml(p.name)}'s position as a sub">
                ${SUB_ROLES.map(r => `<button type="button" class="chip chip--sm" data-sub-role="${r.id}" data-pid="${p.playerId}" aria-pressed="${lineup.subRoles[p.playerId] === r.id}" aria-label="${r.name}">${r.label}</button>`).join("")}
              </span>
            </li>`).join("")}
        </ul>`
        : `<p class="tiny" style="color:var(--muted);margin:8px 0 0;">${squad.some(p => p.isIn) ? "Everyone picked is on the pitch." : "Pick the squad above first."}</p>`}
    </div>`;
}

function wireFormation(el, lineup, squad) {
  el.addEventListener("click", (event) => {
    const f = event.target.closest("[data-formation]");
    if (f) {
      lineup.formation = f.dataset.formation;
      lineup.sel = null;
      return paintFormation(el, lineup, squad);
    }
    const slot = event.target.closest("[data-slot]");
    if (slot) {
      const i = Number(slot.dataset.slot);
      if (lineup.sel === null || lineup.sel === i) {
        lineup.sel = lineup.sel === i ? null : i;
      } else {
        // A second position while one is selected swaps the two.
        [lineup.slots[lineup.sel], lineup.slots[i]] = [lineup.slots[i], lineup.slots[lineup.sel]];
        lineup.sel = null;
      }
      return paintFormation(el, lineup, squad);
    }
    const role = event.target.closest("[data-sub-role]");
    if (role) {
      const pid = role.dataset.pid;
      // Tapping the chosen position again clears it.
      if (lineup.subRoles[pid] === role.dataset.subRole) delete lineup.subRoles[pid];
      else lineup.subRoles[pid] = role.dataset.subRole;
      return paintFormation(el, lineup, squad);
    }
    const bench = event.target.closest("[data-bench]");
    if (bench) {
      const target = lineup.sel !== null ? lineup.sel : lineup.slots.indexOf(null);
      if (target !== -1) lineup.slots[target] = bench.dataset.bench;
      lineup.sel = null;
      return paintFormation(el, lineup, squad);
    }
    if (event.target.closest("[data-slot-clear]")) {
      lineup.slots[lineup.sel] = null;
      lineup.sel = null;
      paintFormation(el, lineup, squad);
    }
  });
}

// ── Result entry: score → goals/cards → MOTM/DOTD votes → publish ──────
//
// Every credited player needs a row in `players` (fixture_appearances
// references players, not team_members/auth.users directly, so the same
// table also works for backfilled people who never signed up). This lazily
// creates a players row for any current team member who doesn't have one
// yet, rather than requiring a one-off migration of existing members.
async function ensurePlayersForTeam(teamId, members) {
  const { data: existing, error: existingError } = await supabaseClient
    .from("players")
    .select("id, user_id, display_name, aliases")
    .eq("team_id", teamId);
  if (existingError) { console.error("Failed to load players:", existingError); return []; }

  const byUserId = new Map((existing || []).filter(p => p.user_id).map(p => [p.user_id, p]));
  const toInsert = members
    .filter(m => !byUserId.has(m.user_id))
    .map(m => ({ team_id: teamId, user_id: m.user_id, display_name: m.profiles?.display_name || "Unnamed player" }));

  if (toInsert.length) {
    const { data: inserted, error: insertError } = await supabaseClient
      .from("players")
      .insert(toInsert)
      .select();
    if (insertError) {
      console.error("Failed to create player rows for members:", insertError);
    } else {
      inserted.forEach(p => byUserId.set(p.user_id, p));
    }
  }

  return [...(existing || []).filter(p => !p.user_id), ...byUserId.values()];
}

let resultDraft = null;
// { fixture, team, goalsFor, goalsAgainst, resultTag, venue, kit,
//   squad: [{ playerId, userId, name, inSquad, goals, assists, yellowCards, redCard, motmVotes, dotdVotes }],
//   motmPlayerIds, dotdPlayerId, addToMyRecord }
// MOTM can be shared (a joint award), so it's a list; DOTD stays one person.

async function renderAddResultScreen(fixture, team) {
  const [sheet, players, { data: existingAppearances, error: appearancesError }, usage, { data: savedGoals, error: goalsError }, { error: noDescriptions }] = await Promise.all([
    loadOrCreateTeamSheet(fixture.id),
    ensurePlayersForTeam(team.id, team.members),
    supabaseClient.from("fixture_appearances").select("*").eq("fixture_id", fixture.id),
    loadSquadUsage(team.id),
    supabaseClient.from("fixture_goals").select("*").eq("fixture_id", fixture.id),
    // Is the description column there yet? Until its SQL is run the box stays
    // hidden, and it's never sent, so results still save.
    supabaseClient.from("fixture_goals").select("description").eq("fixture_id", fixture.id).limit(1)
  ]);
  if (appearancesError) console.error("Failed to load existing appearances:", appearancesError);
  if (goalsError) console.error("Failed to load saved goals:", goalsError);

  let selectionMap = {};
  if (sheet) {
    const { data: selections } = await supabaseClient
      .from("team_sheet_selections")
      .select("*")
      .eq("team_sheet_id", sheet.id);
    (selections || []).forEach(s => {
      const player = s.player_id
        ? players.find(p => p.id === s.player_id)
        : players.find(p => p.user_id === s.user_id);
      if (player) selectionMap[player.id] = s.is_in;
    });
  }

  // Re-opening a fixture that already has saved appearances (i.e. "Edit
  // result") should restore exactly what was published last time, not start
  // the wizard from a blank slate — so any existing row per player wins over
  // the team-sheet in/out guess, and its stats/votes seed the squad.
  const appearanceByPlayer = new Map((existingAppearances || []).map(a => [a.player_id, a]));

  const squad = players.map(p => {
    const existing = appearanceByPlayer.get(p.id);
    return {
      playerId: p.id,
      userId: p.user_id,
      name: p.display_name,
      aliases: p.aliases || [],
      // A saved row with played === false is only DOTD votes from outside the squad.
      inSquad: existing ? existing.played !== false : !!selectionMap[p.id],
      goals: existing?.goals ?? 0,
      assists: existing?.assists ?? 0,
      yellowCards: existing?.yellow_cards ?? 0,
      redCard: existing?.red_card ?? false,
      motmVotes: existing?.motm_votes ?? 0,
      dotdVotes: existing?.dotd_votes ?? 0
    };
  });

  const motmPlayerIds = (existingAppearances || []).filter(a => a.is_motm).map(a => a.player_id);
  const dotdPlayerId = (existingAppearances || []).find(a => a.is_dotd)?.player_id ?? null;

  resultDraft = {
    fixture, team, squad, usage,
    canDescribe: !noDescriptions,
    goalsFor: fixture.goals_for ?? 0,
    goalsAgainst: fixture.goals_against ?? 0,
    resultTag: fixture.result_tag || null,
    // A saved tag that doesn't match the score was picked by hand, so score
    // changes mustn't overwrite it. Same once someone taps a tag chip.
    tagLocked: !!fixture.result_tag && fixture.result_tag !== tagForScore(fixture.goals_for ?? 0, fixture.goals_against ?? 0),
    venue: fixture.venue || "",
    kit: fixture.kit || "",
    // The game itself, editable here so a wrong or missing opponent, date or
    // home/away can be fixed after the game (there's nowhere else to).
    opponent: fixture.opponent || "",
    date: fixture.date,
    isHome: fixture.is_home !== false,
    competition: fixture.competition || "",
    motmPlayerIds,
    dotdPlayerId,
    // Team-only people don't keep a personal record, so don't make them one.
    addToMyRecord: getAppMode() !== "team",
    // The saved goal-by-goal list, when there is one, so "Edit result" shows
    // exactly who set up whom. Without it the list is rebuilt from totals.
    goalList: (savedGoals || []).length
      ? [...savedGoals].sort((x, y) => x.position - y.position).map(g => ({
          scorerId: g.own_goal ? "og" : (g.scorer_player_id || ""),
          assistId: g.assist_player_id || "",
          how: g.description || ""
        }))
      : undefined,
    goalsEdited: false
  };

  // Unsaved entries from before the app was closed: restore them, at the
  // step they were on.
  const restored = restoreTeamDraft("result", fixture.id);
  if (restored) {
    Object.assign(resultDraft, restored.data);
    // Drafts saved before MOTM could be shared hold a single id instead.
    if (!Array.isArray(resultDraft.motmPlayerIds)) {
      resultDraft.motmPlayerIds = resultDraft.motmPlayerId ? [resultDraft.motmPlayerId] : [];
    }
    delete resultDraft.motmPlayerId;
    if (resultDraft.goalList === null) resultDraft.goalList = undefined;
  }
  ({ events: renderResultEventsStep, publish: renderResultPublishStep }[restored?.step] || renderResultScoreStep)();
  if (restored) {
    showRestoredNote(() => {
      discardTeamDraft("result", fixture.id);
      resultDraft = null;
      renderAddResultScreen(fixture, team);
    });
  }
}

// Each result step marks where we are, so the back history and the saved
// draft know which step to come back to.
function noteResultStep(step) {
  // Where we came from, so publishing can step back past the wizard.
  if (resultDraft.navStartDepth === undefined) resultDraft.navStartDepth = history.state?.depth || 0;
  currentTeamScreen = { kind: "result", fixtureId: resultDraft.fixture.id, step };
  recordNav();
}

function tagForScore(goalsFor, goalsAgainst) {
  if (goalsFor > goalsAgainst) return "won";
  if (goalsFor < goalsAgainst) return "lost";
  return "drawn";
}
function resultTagFromScore() {
  return tagForScore(resultDraft.goalsFor, resultDraft.goalsAgainst);
}

function renderResultScoreStep() {
  const { fixture, team, squad } = resultDraft;
  const tag = resultDraft.resultTag || resultTagFromScore();

  matchList.innerHTML = `
    <button type="button" id="result-back-btn" class="btn btn--ghost btn--sm" style="margin-bottom:12px;">← Back</button>
    <div class="card result-game" data-sport="${team.sport}">
      <div class="field">
        <label class="label" for="result-opponent">Opponent</label>
        <input type="text" id="result-opponent" maxlength="80" autocomplete="off" value="${escapeHtml(resultDraft.opponent)}">
        <div class="chips opponent-suggestions" id="result-opponent-suggestions" aria-label="Teams played before"></div>
      </div>
      <div class="result-game__row">
        <div class="field">
          <label class="label" for="result-date">Date</label>
          <input type="date" id="result-date" value="${escapeHtml(resultDraft.date)}">
        </div>
        <div class="chips" id="result-home-chips" role="group" aria-label="Home or away">
          <button type="button" class="chip" data-home="1" aria-pressed="${resultDraft.isHome}">Home</button>
          <button type="button" class="chip" data-home="0" aria-pressed="${!resultDraft.isHome}">Away</button>
        </div>
      </div>
      <div class="field">
        <label class="label" for="result-competition">Competition (optional)</label>
        <input type="text" id="result-competition" maxlength="80" value="${escapeHtml(resultDraft.competition)}">
      </div>
    </div>

    <p class="label" style="margin-top:16px;">Full time</p>
    <div class="card" style="display:flex;gap:16px;">
      <div style="flex:1;text-align:center;">
        <p class="label">${escapeHtml(team.name)}</p>
        <div class="stepper stepper--lg" style="justify-content:center;margin-top:8px;">
          <button type="button" id="gf-minus">−</button>
          <output id="gf-output">${resultDraft.goalsFor}</output>
          <button type="button" class="plus" id="gf-plus">+</button>
        </div>
      </div>
      <div style="flex:1;text-align:center;">
        <p class="label" id="result-opponent-label">${escapeHtml(resultDraft.opponent || "Opponent")}</p>
        <div class="stepper stepper--lg" style="justify-content:center;margin-top:8px;">
          <button type="button" id="ga-minus">−</button>
          <output id="ga-output">${resultDraft.goalsAgainst}</output>
          <button type="button" class="plus" id="ga-plus">+</button>
        </div>
      </div>
    </div>
    <div class="chips" id="result-tag-chips" style="margin-top:10px;justify-content:center;">
      <button type="button" class="chip" data-tag="won" aria-pressed="${tag === "won"}">Won</button>
      <button type="button" class="chip" data-tag="drawn" aria-pressed="${tag === "drawn"}">Drawn</button>
      <button type="button" class="chip" data-tag="lost" aria-pressed="${tag === "lost"}">Lost</button>
      <button type="button" class="chip" data-tag="abandoned" aria-pressed="${tag === "abandoned"}">Abandoned</button>
    </div>

    <div class="field" style="margin-top:16px;">
      <label class="label" for="result-venue">Venue (optional)</label>
      <input type="text" id="result-venue" value="${escapeHtml(resultDraft.venue)}">
    </div>
    <div class="field">
      <label class="label" for="result-kit">Kit (optional)</label>
      <input type="text" id="result-kit" value="${escapeHtml(resultDraft.kit)}">
    </div>

    <p class="label" style="margin-top:16px;">Who played?</p>
    <div class="card squad-picker" id="result-squad-picker"></div>

    <button type="button" id="result-next-btn" class="btn" style="margin-top:20px;">Next — goals</button>
    <button type="button" id="result-save-score-btn" class="btn btn--ghost" style="margin-top:10px;">Save just the score</button>
  `;

  // Leaving keeps the draft, so coming back to this result picks up again.
  document.getElementById("result-back-btn").addEventListener("click", () => navBack(() => renderTeamDetail()));
  noteResultStep("score");

  // Lives on the draft (not a local) so a hand-picked tag survives going
  // forward to goals and back again.
  const autoTag = () => !resultDraft.tagLocked;
  function syncTag(newTag) {
    resultDraft.resultTag = newTag;
    document.querySelectorAll("#result-tag-chips .chip").forEach(c => c.setAttribute("aria-pressed", c.dataset.tag === newTag ? "true" : "false"));
  }

  document.getElementById("gf-minus").addEventListener("click", () => { resultDraft.goalsFor = Math.max(0, resultDraft.goalsFor - 1); document.getElementById("gf-output").textContent = resultDraft.goalsFor; if (autoTag()) syncTag(resultTagFromScore()); });
  document.getElementById("gf-plus").addEventListener("click", () => { resultDraft.goalsFor += 1; document.getElementById("gf-output").textContent = resultDraft.goalsFor; if (autoTag()) syncTag(resultTagFromScore()); });
  document.getElementById("ga-minus").addEventListener("click", () => { resultDraft.goalsAgainst = Math.max(0, resultDraft.goalsAgainst - 1); document.getElementById("ga-output").textContent = resultDraft.goalsAgainst; if (autoTag()) syncTag(resultTagFromScore()); });
  document.getElementById("ga-plus").addEventListener("click", () => { resultDraft.goalsAgainst += 1; document.getElementById("ga-output").textContent = resultDraft.goalsAgainst; if (autoTag()) syncTag(resultTagFromScore()); });

  // The game's details: kept on the draft as they're typed, saved with the result.
  document.getElementById("result-opponent").addEventListener("input", (event) => {
    resultDraft.opponent = event.target.value;
    document.getElementById("result-opponent-label").textContent = event.target.value.trim() || "Opponent";
  });
  wireOpponentSuggestions(document.getElementById("result-opponent"), document.getElementById("result-opponent-suggestions"), team, {
    exceptFixtureId: fixture.id,
    onPick: (s) => {
      if (s?.competition && !(resultDraft.competition || "").trim()) {
        resultDraft.competition = s.competition;
        document.getElementById("result-competition").value = s.competition;
      }
    }
  });
  document.getElementById("result-date").addEventListener("change", (event) => {
    if (event.target.value) resultDraft.date = event.target.value;
  });
  document.getElementById("result-competition").addEventListener("input", (event) => {
    resultDraft.competition = event.target.value;
  });
  document.getElementById("result-home-chips").addEventListener("click", (event) => {
    const chip = event.target.closest("[data-home]");
    if (!chip) return;
    resultDraft.isHome = chip.dataset.home === "1";
    document.querySelectorAll("#result-home-chips .chip").forEach(c => c.setAttribute("aria-pressed", String(c === chip)));
  });

  document.getElementById("result-tag-chips").addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip) return;
    resultDraft.tagLocked = true;
    syncTag(chip.dataset.tag);
  });

  mountSquadPicker({
    el: document.getElementById("result-squad-picker"),
    team, squad,
    usage: resultDraft.usage || new Map(),
    pickedKey: "inSquad",
    makeEntry: (row) => ({ playerId: row.id, userId: null, name: row.display_name, inSquad: true, goals: 0, assists: 0, yellowCards: 0, redCard: false, motmVotes: 0, dotdVotes: 0 })
  });

  document.getElementById("result-next-btn").addEventListener("click", () => {
    resultDraft.venue = document.getElementById("result-venue").value.trim() || null;
    resultDraft.kit = document.getElementById("result-kit").value.trim() || null;
    if (!resultDraft.resultTag) resultDraft.resultTag = resultTagFromScore();
    renderResultEventsStep();
  });

  document.getElementById("result-save-score-btn").addEventListener("click", async () => {
    resultDraft.venue = document.getElementById("result-venue").value.trim() || null;
    resultDraft.kit = document.getElementById("result-kit").value.trim() || null;
    if (!resultDraft.resultTag) resultDraft.resultTag = resultTagFromScore();
    await publishResult();
  });
}

// Goals are entered in order (Goal 1 → scorer, assister) rather than as
// per-player counters against the whole squad. Results published since
// fixture_goals existed restore their exact list; older ones are rebuilt here
// from per-player totals: every count survives, but which assist went with
// which goal may not.
function buildGoalListFromSquad() {
  const scorers = [];
  const assisters = [];
  resultDraft.squad.filter(p => p.inSquad).forEach(p => {
    for (let i = 0; i < (p.goals || 0); i++) scorers.push(p.playerId);
    for (let i = 0; i < (p.assists || 0); i++) assisters.push(p.playerId);
  });
  const goals = scorers.map(id => ({ scorerId: id, assistId: "" }));
  assisters.forEach(id => {
    const slot = goals.find(g => !g.assistId && g.scorerId !== id);
    if (slot) slot.assistId = id;
  });
  return goals;
}

// Keep the per-player counts the rest of the flow (and the database) uses in
// step with the goal list.
function applyGoalListToSquad() {
  resultDraft.squad.forEach(p => {
    p.goals = resultDraft.goalList.filter(g => g.scorerId === p.playerId).length;
    p.assists = resultDraft.goalList.filter(g => g.assistId === p.playerId).length;
  });
}

function renderResultEventsStep() {
  // Only write fixture_goals for results that went through this step, so a
  // "Save just the score" never overwrites a goal list with a guess.
  resultDraft.goalsEdited = true;
  const squadIn = resultDraft.squad.filter(p => p.inSquad);
  const squadIds = new Set(squadIn.map(p => p.playerId));

  if (!resultDraft.goalList) resultDraft.goalList = buildGoalListFromSquad();
  // Match the list to the full-time score, and drop anyone taken out of the squad.
  const list = resultDraft.goalList
    .map(g => ({
      scorerId: g.scorerId === "og" || squadIds.has(g.scorerId) ? g.scorerId : "",
      assistId: squadIds.has(g.assistId) ? g.assistId : "",
      how: g.how || ""
    }))
    .slice(0, resultDraft.goalsFor);
  while (list.length < resultDraft.goalsFor) list.push({ scorerId: "", assistId: "", how: "" });
  resultDraft.goalList = list;

  const playerOptions = (selectedId, excludeId) => squadIn
    .filter(p => p.playerId !== excludeId)
    .map(p => `<option value="${p.playerId}" ${p.playerId === selectedId ? "selected" : ""}>${escapeHtml(p.name)}</option>`)
    .join("");

  const goalRow = (g, i) => `
    <div class="goal-row" data-goal="${i}">
      <p class="goal-num num">${i + 1}</p>
      <div class="field">
        <label class="label" for="goal-scorer-${i}">Scorer</label>
        <select id="goal-scorer-${i}" data-goal-scorer="${i}">
          <option value="">Not sure</option>
          ${playerOptions(g.scorerId)}
          <option value="og" ${g.scorerId === "og" ? "selected" : ""}>Own goal (theirs)</option>
        </select>
      </div>
      <div class="field">
        <label class="label" for="goal-assist-${i}">Assist</label>
        <select id="goal-assist-${i}" data-goal-assist="${i}" ${g.scorerId === "og" ? "disabled" : ""}>
          <option value="">None</option>
          ${playerOptions(g.assistId, g.scorerId)}
        </select>
      </div>
      ${resultDraft.canDescribe ? `
      <div class="goal-how">
        <button type="button" class="team-link team-link--small" data-goal-describe="${i}" ${g.how ? "hidden" : ""}>+ How was it scored?</button>
        <div class="goal-how__open" ${g.how ? "" : "hidden"}>
          <div class="field">
            <label class="label" for="goal-how-${i}">How was it scored? (optional)</label>
            <textarea id="goal-how-${i}" data-goal-how="${i}" rows="3" maxlength="${GOAL_TELL_MAX}" placeholder="Header from a corner, far post">${escapeHtml(g.how)}</textarea>
          </div>
          <button type="button" class="team-link team-link--small" data-goal-preview="${i}">▶︎ Preview the replay</button>
          <div class="goal-replay" data-goal-stage="${i}"></div>
          <p class="tiny goal-how__note" role="status"></p>
        </div>
      </div>` : ""}
    </div>
  `;

  const goalsHtml = resultDraft.goalsFor === 0
    ? `<p class="empty-state" style="padding:16px 8px;">No goals for us.</p>`
    : list.map(goalRow).join("");

  matchList.innerHTML = `
    <button type="button" id="events-back-btn" class="btn btn--ghost btn--sm" style="margin-bottom:12px;">← Back</button>
    <div class="card" data-sport="football">
      <div class="card-head">
        <p class="label">Our goals</p>
        <p class="label num" id="events-accounted-label"></p>
      </div>
      ${squadIn.length ? goalsHtml : `<p class="empty-state">No one's marked as playing yet. Go back and pick the squad.</p>`}
    </div>
    ${squadIn.length ? `
    <div class="result-cards">
      <div class="chips" id="result-card-chips"></div>
      <details class="result-cards__add" id="result-card-add">
        <summary class="team-link team-link--small">+ Add a yellow or red card</summary>
        <div class="result-cards__row">
          <div class="field">
            <label class="label" for="result-card-player">Player</label>
            <select id="result-card-player"><option value="">Choose</option>${playerOptions("")}</select>
          </div>
          <button type="button" class="chip" data-give-card="yellow" aria-label="Yellow card">🟨</button>
          <button type="button" class="chip" data-give-card="red" aria-label="Red card">🟥</button>
        </div>
        <p class="tiny result-cards__note" id="result-card-note" role="status"></p>
      </details>
    </div>` : ""}
    <button type="button" id="events-next-btn" class="btn" style="margin-top:16px;">Next — MOTM & DOTD</button>
  `;

  const refreshAccounted = () => {
    const known = list.filter(g => g.scorerId).length;
    const el = document.getElementById("events-accounted-label");
    if (el) el.textContent = resultDraft.goalsFor ? `${known} of ${resultDraft.goalsFor} scorers in` : "";
  };
  refreshAccounted();

  document.getElementById("events-back-btn").addEventListener("click", () => {
    applyGoalListToSquad();
    navBack(renderResultScoreStep);
  });
  noteResultStep("events");

  matchList.querySelectorAll("[data-goal-scorer]").forEach(select => {
    select.addEventListener("change", () => {
      const i = Number(select.dataset.goalScorer);
      list[i].scorerId = select.value;
      // Someone can't assist their own goal, and own goals have no assist:
      // rebuild just this row's assist options.
      if (list[i].assistId === select.value || select.value === "og") list[i].assistId = "";
      const assist = document.getElementById(`goal-assist-${i}`);
      assist.innerHTML = `<option value="">None</option>${playerOptions(list[i].assistId, list[i].scorerId)}`;
      assist.disabled = select.value === "og";
      applyGoalListToSquad();
      refreshAccounted();
    });
  });

  matchList.querySelectorAll("[data-goal-assist]").forEach(select => {
    select.addEventListener("change", () => {
      list[Number(select.dataset.goalAssist)].assistId = select.value;
      applyGoalListToSquad();
    });
  });

  // Describing a goal is optional and folded away; the preview shows what
  // the match report will play.
  const replayPlayers = () => goalReplayPlayers(squadIn.map(p => ({ id: p.playerId, name: p.name, aliases: p.aliases })));
  matchList.querySelectorAll("[data-goal-describe]").forEach(btn => btn.addEventListener("click", () => {
    btn.hidden = true;
    btn.nextElementSibling.hidden = false;
    btn.nextElementSibling.querySelector("textarea").focus();
  }));
  matchList.querySelectorAll("[data-goal-how]").forEach(box => box.addEventListener("input", () => {
    list[Number(box.dataset.goalHow)].how = box.value;
  }));
  matchList.querySelectorAll("[data-goal-preview]").forEach(btn => btn.addEventListener("click", () => {
    const g = list[Number(btn.dataset.goalPreview)], own = g.scorerId === "og";
    const wrap = btn.closest(".goal-how");
    const shown = goalTellShow(wrap.querySelector(".goal-replay"), g.how, replayPlayers(), { scorer: own ? null : g.scorerId, assist: own ? null : g.assistId, ownGoal: own });
    wrap.querySelector(".goal-how__note").textContent = shown ? "" : !g.how.trim() ? "Write a few words first." : "No replay for this one, but the words will still show. Names and words like cross, header or corner help.";
  }));

  // Most games have no cards, so only the ones given are listed; adding one
  // is folded away. Tapping a card takes it off.
  const cardChips = document.getElementById("result-card-chips");
  const paintCards = () => {
    if (!cardChips) return;
    const chip = (p, kind, icon, count) => `
      <button type="button" class="chip" data-drop-card="${kind}" data-card-player="${p.playerId}" aria-label="Remove ${kind} card for ${escapeHtml(p.name)}">${icon}${count > 1 ? ` ×${count}` : ""} ${escapeHtml(p.name)} <span aria-hidden="true">×</span></button>`;
    cardChips.innerHTML = squadIn.map(p =>
      (p.yellowCards > 0 ? chip(p, "yellow", "🟨", p.yellowCards) : "") + (p.redCard ? chip(p, "red", "🟥", 1) : "")
    ).join("");
  };
  paintCards();

  cardChips?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-drop-card]");
    if (!btn) return;
    const player = squadIn.find(p => p.playerId === btn.dataset.cardPlayer);
    if (btn.dataset.dropCard === "red") player.redCard = false;
    else player.yellowCards = 0;
    paintCards();
  });

  document.getElementById("result-card-add")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-give-card]");
    if (!btn) return;
    const select = document.getElementById("result-card-player");
    const note = document.getElementById("result-card-note");
    const player = squadIn.find(p => p.playerId === select.value);
    if (!player) {
      note.textContent = "Choose a player first.";
      select.focus();
      return;
    }
    if (btn.dataset.giveCard === "red") player.redCard = true;
    else player.yellowCards = Math.max(1, player.yellowCards);
    note.textContent = "";
    select.value = "";
    paintCards();
  });

  document.getElementById("events-next-btn").addEventListener("click", () => {
    applyGoalListToSquad();
    renderResultPublishStep();
  });
}

function renderResultPublishStep() {
  matchList.innerHTML = `
    <button type="button" id="publish-back-btn" class="btn btn--ghost btn--sm" style="margin-bottom:12px;">← Back</button>

    <p class="label">MOTM votes · tap a name for each vote, − to take one off</p>
    <div class="chips vote-chips" id="motm-vote-chips" style="margin-top:8px;"></div>

    <p class="label" style="margin-top:16px;">DOTD votes · tap a name for each vote, − to take one off</p>
    <div class="chips vote-chips" id="dotd-vote-chips" style="margin-top:8px;"></div>
    <details class="vote-others" id="dotd-others">
      <summary class="team-link team-link--small">+ Vote for someone not in the squad</summary>
      <div class="field vote-others__search">
        <label class="label" for="dotd-others-search">Find a player</label>
        <input type="search" id="dotd-others-search" placeholder="Name" autocomplete="off">
      </div>
      <div class="chips" id="dotd-others-chips" style="margin-top:8px;"></div>
    </details>

    <p class="label" style="margin-top:16px;">Confirmed MOTM · tap more than one if it was shared</p>
    <div class="chips" id="motm-winner-chips" style="margin-top:8px;"></div>

    <p class="label" style="margin-top:16px;">Confirmed DOTD</p>
    <div class="chips" id="dotd-winner-chips" style="margin-top:8px;"></div>

    ${getAppMode() === "team" ? "" : resultDraft.resultTag === "abandoned" ? `
    <p class="label" style="padding:14px 0;border-top:1px solid var(--line);margin-top:16px;text-transform:none;letter-spacing:0;">Abandoned games aren't added to personal records.</p>
    ` : `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:14px 0;border-top:1px solid var(--line);margin-top:16px;">
      <span class="sp">Add this to my personal record too</span>
      <span class="toggle" id="add-to-my-record-toggle" role="switch" aria-checked="${resultDraft.addToMyRecord}"></span>
    </div>`}

    <button type="button" id="publish-result-btn" class="btn" style="margin-top:16px;">Publish result</button>
    <p id="publish-status" class="tiny" style="color:var(--muted);margin-top:10px;"></p>
  `;

  document.getElementById("publish-back-btn").addEventListener("click", () => navBack(renderResultEventsStep));
  noteResultStep("publish");

  const byId = (id) => resultDraft.squad.find(p => p.playerId === id);
  // MOTM is for the squad. DOTD can also go to someone who wasn't playing:
  // they join the DOTD list once they have a vote (or are the confirmed DOTD).
  const motmPool = () => resultDraft.squad.filter(p => p.inSquad);
  const dotdPool = () => resultDraft.squad.filter(p => p.inSquad || p.dotdVotes > 0 || resultDraft.dotdPlayerId === p.playerId);

  const voteChip = (p, field) => `
    <span class="vote-chip">
      <button type="button" class="chip" data-vote-player="${p.playerId}" aria-label="Add a vote for ${escapeHtml(p.name)}">${escapeHtml(p.name)}${p[field] ? ` <span class="num">${p[field]}</span>` : ""}${!p.inSquad ? ` <span class="vote-chip__note">not playing</span>` : ""}</button>
      ${p[field] ? `<button type="button" class="chip vote-chip__minus" data-unvote-player="${p.playerId}" aria-label="Take a vote off ${escapeHtml(p.name)}">−</button>` : ""}
    </span>`;
  // A field holding an array (MOTM) allows several winners; a single id (DOTD) one.
  const isWinner = (field, id) => Array.isArray(resultDraft[field]) ? resultDraft[field].includes(id) : resultDraft[field] === id;
  const winnerChips = (pool, field) => pool.map(p => `
    <button type="button" class="chip" data-winner-player="${p.playerId}" aria-pressed="${isWinner(field, p.playerId)}">${escapeHtml(p.name)}</button>
  `).join("");

  const othersSearch = document.getElementById("dotd-others-search");
  function paintVotes() {
    document.getElementById("motm-vote-chips").innerHTML = motmPool().map(p => voteChip(p, "motmVotes")).join("");
    document.getElementById("dotd-vote-chips").innerHTML = dotdPool().map(p => voteChip(p, "dotdVotes")).join("");
    document.getElementById("motm-winner-chips").innerHTML = winnerChips(motmPool(), "motmPlayerIds");
    document.getElementById("dotd-winner-chips").innerHTML = winnerChips(dotdPool(), "dotdPlayerId");
    paintOthers();
  }
  // Everyone in the team's player list who isn't already in the DOTD list.
  function paintOthers() {
    const q = othersSearch.value.trim().toLowerCase();
    const inPool = new Set(dotdPool().map(p => p.playerId));
    const others = resultDraft.squad
      .filter(p => !inPool.has(p.playerId) && (!q || p.name.toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name));
    document.getElementById("dotd-others-chips").innerHTML = others.slice(0, 12)
      .map(p => `<button type="button" class="chip" data-vote-player="${p.playerId}">${escapeHtml(p.name)}</button>`).join("")
      + (others.length > 12 ? `<p class="tiny" style="color:var(--muted);margin:4px 0 0;width:100%;">${others.length - 12} more: type a name to narrow it down.</p>` : "")
      || `<p class="tiny" style="color:var(--muted);margin:0;">${q ? "No one by that name." : "Everyone's already in the list."}</p>`;
  }

  // One listener per container, attached once: paintVotes() only swaps the
  // chips inside them.
  function wireVotes(containerId, field) {
    document.getElementById(containerId).addEventListener("click", (e) => {
      const minus = e.target.closest("[data-unvote-player]");
      const add = e.target.closest("[data-vote-player]");
      const player = byId((minus || add)?.dataset.unvotePlayer || (minus || add)?.dataset.votePlayer);
      if (!player) return;
      player[field] = Math.max(0, (player[field] || 0) + (minus ? -1 : 1));
      paintVotes();
    });
  }
  wireVotes("motm-vote-chips", "motmVotes");
  wireVotes("dotd-vote-chips", "dotdVotes");
  wireVotes("dotd-others-chips", "dotdVotes");
  // Once someone's picked they move up into the DOTD list, so start the
  // search afresh for the next one.
  document.getElementById("dotd-others-chips").addEventListener("click", (e) => {
    if (e.target.closest("[data-vote-player]")) { othersSearch.value = ""; paintOthers(); }
  });
  othersSearch.addEventListener("input", paintOthers);

  function wireWinnerChips(containerId, field) {
    document.getElementById(containerId).addEventListener("click", (e) => {
      const chip = e.target.closest("[data-winner-player]");
      if (!chip) return;
      const id = chip.dataset.winnerPlayer;
      if (Array.isArray(resultDraft[field])) {
        // Toggle this person in or out, keeping anyone else already picked.
        resultDraft[field] = resultDraft[field].includes(id)
          ? resultDraft[field].filter(x => x !== id)
          : [...resultDraft[field], id];
      } else {
        resultDraft[field] = resultDraft[field] === id ? null : id;
      }
      paintVotes();
    });
  }
  wireWinnerChips("motm-winner-chips", "motmPlayerIds");
  wireWinnerChips("dotd-winner-chips", "dotdPlayerId");
  paintVotes();

  document.getElementById("add-to-my-record-toggle")?.addEventListener("click", (e) => {
    resultDraft.addToMyRecord = !resultDraft.addToMyRecord;
    e.currentTarget.setAttribute("aria-checked", resultDraft.addToMyRecord ? "true" : "false");
  });

  document.getElementById("publish-result-btn").addEventListener("click", publishResult);
}

// Only ever writes the CURRENT user's own personal record — Supabase RLS on
// `matches` requires auth.uid() = user_id on insert, so a single client
// session can't create personal log entries for teammates. "Add to
// everyone's record" (as sketched in the designs) would need a server-side
// function (Edge Function or trigger) running with elevated privilege; this
// is deliberately scoped down to "add to MY record" until that exists.
async function publishResult() {
  const statusEl = document.getElementById("publish-status");
  const { fixture, squad } = resultDraft;
  const userId = await ensureSignedIn();
  if (!userId) return;

  const { error: fixtureError } = await supabaseClient
    .from("fixtures")
    .update({
      goals_for: resultDraft.goalsFor,
      goals_against: resultDraft.goalsAgainst,
      result_tag: resultDraft.resultTag || resultTagFromScore(),
      venue: resultDraft.venue,
      kit: resultDraft.kit,
      opponent: (resultDraft.opponent || "").trim() || null,
      date: resultDraft.date || fixture.date,
      is_home: resultDraft.isHome,
      competition: (resultDraft.competition || "").trim() || null
    })
    .eq("id", fixture.id);

  if (fixtureError) {
    console.error("Failed to save fixture result:", fixtureError);
    if (statusEl) statusEl.textContent = "Something went wrong saving the result — try again.";
    return;
  }

  const appearanceRows = squad.filter(p => p.inSquad).map(p => ({
    fixture_id: fixture.id,
    player_id: p.playerId,
    goals: p.goals || 0,
    assists: p.assists || 0,
    yellow_cards: p.yellowCards || 0,
    red_card: !!p.redCard,
    motm_votes: p.motmVotes || 0,
    dotd_votes: p.dotdVotes || 0,
    is_motm: resultDraft.motmPlayerIds.includes(p.playerId),
    is_dotd: resultDraft.dotdPlayerId === p.playerId,
    played: true
  }));
  // DOTD votes (or the award) for people who weren't in the squad: a row
  // that says so, counting for DOTD only.
  squad.filter(p => !p.inSquad && (p.dotdVotes > 0 || resultDraft.dotdPlayerId === p.playerId)).forEach(p => {
    appearanceRows.push({
      fixture_id: fixture.id, player_id: p.playerId,
      goals: 0, assists: 0, yellow_cards: 0, red_card: false,
      motm_votes: 0, dotd_votes: p.dotdVotes || 0,
      is_motm: false, is_dotd: resultDraft.dotdPlayerId === p.playerId,
      played: false
    });
  });

  if (appearanceRows.length) {
    const { error: appearancesError } = await supabaseClient
      .from("fixture_appearances")
      .upsert(appearanceRows, { onConflict: "fixture_id,player_id" });
    if (appearancesError) {
      console.error("Failed to save appearances:", appearancesError);
      if (statusEl) statusEl.textContent = "Result saved, but appearances failed — check the console.";
      return;
    }
  }

  // Upsert only adds and updates, so anyone taken out of the squad on "Edit
  // result" kept their old row (and its apps, goals and votes). Remove every
  // appearance for this game that isn't in the squad being published.
  const keptIds = appearanceRows.map(r => r.player_id);
  let removeQuery = supabaseClient.from("fixture_appearances").delete().eq("fixture_id", fixture.id);
  if (keptIds.length) removeQuery = removeQuery.not("player_id", "in", `(${keptIds.join(",")})`);
  const { error: removeError } = await removeQuery;
  if (removeError) {
    console.error("Failed to remove dropped players' appearances:", removeError);
    if (statusEl) statusEl.textContent = "Result saved, but players taken out of the squad still show as playing. Publish again to retry.";
    return;
  }

  // An abandoned game isn't a result, so it doesn't go on anyone's record.
  if (resultDraft.goalsEdited) {
    const goalRows = (resultDraft.goalList || []).slice(0, resultDraft.goalsFor).map((g, i) => ({
      fixture_id: fixture.id,
      position: i + 1,
      scorer_player_id: g.scorerId && g.scorerId !== "og" ? g.scorerId : null,
      assist_player_id: g.scorerId !== "og" && g.assistId ? g.assistId : null,
      own_goal: g.scorerId === "og",
      ...(resultDraft.canDescribe ? { description: (g.how || "").trim() || null } : {})
    }));
    // Replace rather than diff: it's a handful of rows.
    const { error: clearError } = await supabaseClient.from("fixture_goals").delete().eq("fixture_id", fixture.id);
    const { error: goalsError } = clearError || !goalRows.length
      ? { error: clearError }
      : await supabaseClient.from("fixture_goals").insert(goalRows);
    if (goalsError) {
      console.error("Failed to save goal list:", goalsError);
      if (statusEl) statusEl.textContent = "Result and appearances saved, but the goal-by-goal list didn't. Publish again to retry.";
      return;
    }
  }

  if (resultDraft.addToMyRecord && resultDraft.resultTag !== "abandoned") {
    const mine = squad.find(p => p.userId === userId && p.inSquad);
    if (mine) {
      // Check MY records only. This used to query football_details by
      // fixture_id, which (since followers can read each other's details)
      // could find a followed teammate's record and wrongly skip creating
      // mine. `matches` only ever holds the signed-in user's own rows.
      const existingLink = matches.some(m => m.sport === "football" && m.fixtureId === fixture.id);

      if (!existingLink) {
        const { data: matchRow, error: matchError } = await supabaseClient
          .from("matches")
          .insert({ user_id: userId, sport: "football", date: resultDraft.date || fixture.date, notes: null })
          .select()
          .single();

        if (matchError) {
          console.error("Failed to create personal record:", matchError);
        } else {
          const { error: detailError } = await supabaseClient
            .from("football_details")
            .insert({
              match_id: matchRow.id,
              opponent: (resultDraft.opponent || "").trim() || fixture.opponent,
              goals_for: resultDraft.goalsFor,
              goals_against: resultDraft.goalsAgainst,
              goals: mine.goals || 0,
              assists: mine.assists || 0,
              fixture_id: fixture.id
            });
          if (detailError) {
            // Don't leave a matches row with no details behind.
            console.error("Failed to save personal match details:", detailError);
            await supabaseClient.from("matches").delete().eq("id", matchRow.id);
            alert("The result was published, but adding it to your personal record failed. Re-open the result and publish again to retry.");
          }
        }
      }
    }
  }

  markTeamDraftSaved("result", fixture.id);
  navPublishedResults.add(fixture.id);
  const stepsIn = (history.state?.depth || 0) - (resultDraft.navStartDepth ?? Infinity);
  resultDraft = null;
  matches = await loadMatchesFromSupabase();
  // Back to where the result was opened from (report or overview), dropping
  // the wizard's steps from the back history; it redraws with the new result.
  if (stepsIn > 0) {
    history.go(-stepsIn);
    return;
  }
  await renderTeamDetail();
}