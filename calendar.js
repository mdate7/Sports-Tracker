// The calendar: the other way to look at your feed (List | Calendar switch).
//
// One grid with three zooms (week, month, season) and three scopes: Me (what
// you've logged), Both, and your team(s). A day shows its results rather than
// a dot. The sport rail above filters it, exactly as it does the list.
//
// A team game you logged is ONE event: your activity and the fixture are
// joined by football_details.fixture_id, so "Both" never shows it twice.
//
// Loads before script.js, so script.js globals are only used inside
// functions. Everything here is prefixed `cal`.

const CAL_PREFS_KEY = "feedCalendar";
const CAL_ZOOMS = [["week", "Week"], ["month", "Month"], ["season", "Season"]];
const CAL_SCOPES = ["me", "both", "team"];

// Layout, scope and zoom are remembered on this device; the day is not, so
// the calendar always opens on today.
const calState = { layout: "list", scope: "both", zoom: "month", day: null };
try {
  const saved = JSON.parse(localStorage.getItem(CAL_PREFS_KEY) || "{}") || {};
  if (saved.layout === "calendar") calState.layout = "calendar";
  if (CAL_SCOPES.includes(saved.scope)) calState.scope = saved.scope;
  if (CAL_ZOOMS.some(z => z[0] === saved.zoom)) calState.zoom = saved.zoom;
} catch (_) { /* unreadable or no storage: the defaults are fine */ }

function calSavePrefs() {
  try {
    localStorage.setItem(CAL_PREFS_KEY, JSON.stringify({ layout: calState.layout, scope: calState.scope, zoom: calState.zoom }));
  } catch (_) { /* still applies for this visit */ }
}

// null = not loaded yet. Each is { ...fixture, team, iPlayed }.
let calFixtures = null;
let calFixturesFailed = false;
let calLoadToken = 0;

// "Just me" hides teams everywhere else, so it hides them here too.
function calTeams() {
  return modeAllowed("teams") ? (userTeams || []).filter(t => t && t.id) : [];
}
function calScope() {
  return calTeams().length ? calState.scope : "me";
}

// --- Data ---------------------------------------------------------------------

async function calLoadFixtures() {
  const teams = calTeams();
  const token = ++calLoadToken;
  if (!teams.length) { calFixtures = []; return true; }
  const ids = teams.map(t => t.id);
  const userId = await ensureSignedIn();
  const [fixturesRes, playersRes] = await Promise.all([
    selectWhereIn("fixtures", "*", "team_id", ids),
    supabaseClient.from("players").select("id").eq("user_id", userId).in("team_id", ids)
  ]);
  if (token !== calLoadToken) return false;
  if (fixturesRes.error) {
    console.error("Failed to load fixtures for the calendar:", fixturesRes.error);
    calFixturesFailed = true;
    return true;
  }
  // Games you played in but never added to your own record still count as
  // yours in "Both". Nice to have: without it they just show as team games.
  const played = new Set();
  const playerIds = (playersRes.data || []).map(p => p.id);
  if (playerIds.length) {
    const apps = await selectWhereIn("fixture_appearances", "fixture_id, player_id, played", "player_id", playerIds);
    if (token !== calLoadToken) return false;
    if (apps.error) console.error("Failed to load your appearances:", apps.error);
    // played: false is a row for someone who only got DOTD votes.
    (apps.data || []).forEach(a => { if (a.played !== false) played.add(a.fixture_id); });
  }
  const byId = new Map(teams.map(t => [t.id, t]));
  calFixtures = fixturesRes.data.filter(f => f.date).map(f => ({ ...f, team: byId.get(f.team_id), iPlayed: played.has(f.id) }));
  calFixturesFailed = false;
  return true;
}

// The short text in a day's chip.
function calMatchText(m) {
  const num = Number.isFinite;
  if (m.sport === "football") return num(m.goalsFor) && num(m.goalsAgainst) ? `${m.goalsFor}–${m.goalsAgainst}` : "✓";
  if (m.sport === "squash") return m.gamesWon || m.gamesLost ? `${m.gamesWon || 0}–${m.gamesLost || 0}` : "✓";
  if (m.golfKind === "practice") return num(m.totalBalls) ? String(m.totalBalls) : "✓";
  if (m.sport === "golf") return num(m.strokes) ? String(m.strokes) : "✓";
  if (m.sport === "cricket") return num(m.runsScored) ? String(m.runsScored) : "✓";
  if (m.sport === "gym") {
    const counts = gymCounts(m.sets);
    if (counts.sets) return String(counts.sets);
    const mins = Math.round((m.sets || []).reduce((s, x) => s + (Number(x.duration) || 0), 0) / 60);
    return mins ? `${mins}m` : "✓";
  }
  return "✓";
}

function calMatchEvent(m) {
  return { date: String(m.date).slice(0, 10), sport: m.sport, match: m, kind: "mine", text: calMatchText(m) };
}

// kind: "mine" (solid), "team" (outlined), "next" (dashed: nothing played yet).
function calFixtureEvent(f) {
  const played = fixtureIsPlayed(f);
  return {
    date: f.date, sport: f.team.sport, fixture: f, outcome: fixtureOutcome(f),
    kind: !played ? "next" : f.iPlayed ? "mine" : "team",
    text: played ? `${f.goals_for}–${f.goals_against}` : f.is_home ? "H" : "A"
  };
}

// The fixture a personal activity belongs to. Older activities typed in by
// hand have no fixture_id, so the same sport, day and score counts as well.
function calFixtureFor(m, fixtures) {
  if (m.fixtureId) return fixtures.find(f => f.id === m.fixtureId) || null;
  if (m.sport !== "football") return null;
  const day = String(m.date).slice(0, 10);
  return fixtures.find(f => f.team.sport === "football" && f.date === day && fixtureIsPlayed(f)
    && f.goals_for === m.goalsFor && f.goals_against === m.goalsAgainst) || null;
}

function calEvents() {
  const scope = calScope();
  const fixtures = calFixtures || [];
  const events = [];
  if (scope !== "team") {
    matches.forEach(m => {
      // One bad row must not take the whole calendar down.
      try { if (m.date) events.push(calMatchEvent(m)); } catch (err) { console.error("Skipped an activity:", m, err); }
    });
  }
  if (scope !== "me") {
    const joined = new Set(scope === "both" ? matches.map(m => calFixtureFor(m, fixtures)?.id).filter(Boolean) : []);
    fixtures.forEach(f => { if (!joined.has(f.id)) events.push(calFixtureEvent(f)); });
  }
  return events.filter(e => currentView === "all" || e.sport === currentView);
}

// --- Dates --------------------------------------------------------------------

function calSeasonStart(iso) { return `${seasonStartYear(iso)}-08-01`; }
function calAddMonths(iso, n) {
  const d = parseIso(iso);
  return isoDate(new Date(d.getFullYear(), d.getMonth() + n, 1));
}
// [first, last] day showing at the current zoom.
function calRange() {
  const day = calState.day;
  if (calState.zoom === "week") { const a = weekStartIso(day); return [a, addDaysIso(a, 6)]; }
  const first = calState.zoom === "month" ? day.slice(0, 7) + "-01" : calSeasonStart(day);
  return [first, addDaysIso(calAddMonths(first, calState.zoom === "month" ? 1 : 12), -1)];
}
function calHeading([from, to]) {
  if (calState.zoom === "month") return parseIso(from).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  if (calState.zoom === "season") return `${seasonLabel(seasonStartYear(from))} season`;
  return `${shortDate(from)} – ${shortDate(to)}`;
}

// Landing on a month: today if it's this month, else its latest day with
// something on it, so the list underneath isn't empty.
function calDayInMonth(first, events) {
  const today = todayISODate();
  if (monthKey(first) === monthKey(today)) return today;
  const days = events.filter(e => monthKey(e.date) === monthKey(first)).map(e => e.date).sort();
  return days[days.length - 1] || first;
}

function calMove(step) {
  if (calState.zoom === "week") calState.day = addDaysIso(calState.day, 7 * step);
  else if (calState.zoom === "month") calState.day = calDayInMonth(calAddMonths(calState.day, step), calEvents());
  else calState.day = calAddMonths(calSeasonStart(calState.day), 12 * step);
}

// --- Drawing --------------------------------------------------------------------

// "Win", "Football 3–0", … for screen readers and the day's label.
function calEventLabel(e) {
  if (e.fixture) {
    const vs = `${e.fixture.team.name} ${e.fixture.is_home ? "at home to" : "away to"} ${e.fixture.opponent || "unknown opponent"}`;
    return e.kind === "next" ? vs : `${vs}, ${e.text}`;
  }
  return `${sportNames[e.sport] || e.sport} ${e.text === "✓" ? "" : e.text}`.trim();
}

// In the team scope a chip's colour is the result, not the sport.
function calMarkAttrs(e) {
  const team = calScope() === "team";
  return `data-sport="${escapeHtml(e.sport)}" data-kind="${team && e.kind === "team" ? "mine" : e.kind}"${team && e.outcome ? ` data-outcome="${e.outcome}"` : ""}`;
}

function calSummary(events) {
  const next = events.filter(e => e.kind === "next" && e.date >= todayISODate()).length;
  const done = events.filter(e => e.kind !== "next");
  const toPlay = next ? ` · ${next} to play` : "";
  if (calScope() === "team") {
    const rec = teamRecord(done.map(e => e.fixture));
    return `W${rec.w} D${rec.d} L${rec.l}${toPlay}`;
  }
  return `${done.length} ${done.length === 1 ? "activity" : "activities"}${toPlay}`;
}

function calMonthHtml([from, to], byDay) {
  const today = todayISODate();
  const lead = (parseIso(from).getDay() + 6) % 7;
  const cells = Array(lead).fill(`<span></span>`);
  for (let d = from; d <= to; d = addDaysIso(d, 1)) {
    const ev = byDay.get(d) || [];
    const shown = ev.length > 2 ? ev.slice(0, 1) : ev;
    const long = parseIso(d).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    cells.push(`
      <button type="button" class="cal-day${ev.length ? " cal-day--on" : ""}${d === today ? " cal-day--today" : ""}" data-cal-day="${d}"
        aria-pressed="${d === calState.day}" aria-label="${escapeHtml(`${long}${d === today ? ", today" : ""}: ${ev.map(calEventLabel).join("; ") || "nothing on"}`)}">
        <span class="cal-day__n num">${Number(d.slice(8))}</span>
        ${shown.map(e => `<span class="cal-chip num" ${calMarkAttrs(e)}>${escapeHtml(e.text)}</span>`).join("")}
        ${ev.length > 2 ? `<span class="cal-more num">+${ev.length - 1}</span>` : ""}
      </button>`);
  }
  return `
    <div class="cal-grid">
      ${["M", "T", "W", "T", "F", "S", "S"].map(d => `<span class="cal-dow" aria-hidden="true">${d}</span>`).join("")}
      ${cells.join("")}
    </div>
    <h2 class="cal-day-title">${friendlyDate(calState.day)}</h2>
    <div class="cal-cards" data-cal-cards="${calState.day}"></div>`;
}

function calWeekHtml([from], byDay) {
  const today = todayISODate();
  return `<div class="cal-week">${Array.from({ length: 7 }, (_, i) => addDaysIso(from, i)).map(d => `
    <div class="cal-week__row${d === today ? " cal-week__row--today" : ""}">
      <p class="cal-week__date"><span>${parseIso(d).toLocaleDateString("en-GB", { weekday: "short" })}</span><b class="num">${Number(d.slice(8))}</b></p>
      ${byDay.has(d) ? `<div class="cal-cards" data-cal-cards="${d}"></div>` : `<span class="cal-week__none"><span class="sr-only">Nothing on</span></span>`}
    </div>`).join("")}</div>`;
}

function calSeasonHtml([from], byDay) {
  return `<div class="cal-season">${Array.from({ length: 12 }, (_, i) => calAddMonths(from, i)).map(first => {
    const last = addDaysIso(calAddMonths(first, 1), -1);
    const squares = Array((parseIso(first).getDay() + 6) % 7).fill("<i></i>");
    let count = 0;
    for (let d = first; d <= last; d = addDaysIso(d, 1)) {
      const ev = byDay.get(d) || [];
      count += ev.length;
      // Two things on one day split the square between them.
      squares.push(ev.length > 1
        ? `<i class="cal-sq cal-sq--split"><i ${calMarkAttrs(ev[0])}></i><i ${calMarkAttrs(ev[1])}></i></i>`
        : `<i class="cal-sq" ${ev.length ? calMarkAttrs(ev[0]) : ""}></i>`);
    }
    const name = parseIso(first).toLocaleDateString("en-GB", { month: "long" });
    return `
      <button type="button" class="cal-mini" data-cal-month="${first}" aria-label="${name}, ${count} on. Open month">
        <span class="cal-mini__head"><b>${name.slice(0, 3)}</b><span class="num">${count || ""}</span></span>
        <span class="cal-mini__grid" aria-hidden="true">${squares.join("")}</span>
      </button>`;
  }).join("")}</div>`;
}

function calLegendHtml() {
  const scope = calScope();
  if (scope === "me") return "";
  const items = scope === "team"
    ? [["Win", `data-kind="mine" data-outcome="W"`], ["Draw", `data-kind="mine" data-outcome="D"`], ["Loss", `data-kind="mine" data-outcome="L"`], ["No result yet", `data-kind="next"`]]
    : [["You played", `data-kind="mine"`], ["Team only", `data-kind="team"`], ["No result yet", `data-kind="next"`]];
  return `<p class="cal-legend">${items.map(([label, attrs]) => `<span><i class="cal-key" data-sport="football" ${attrs}></i>${label}</span>`).join("")}</p>`;
}

// A team game's card: the same shape as a feed card, opening the team page.
function calFixtureCard(e) {
  const f = e.fixture;
  const played = e.kind !== "next";
  const verdict = { W: ["", "WIN"], D: ["verdict--draw", "DRAW"], L: ["verdict--loss", "LOSS"], A: ["verdict--draw", "ABANDONED"] }[e.outcome];
  const status = f.iPlayed ? "You played" : !played ? (f.date < todayISODate() ? "Needs a result" : "Fixture") : "";
  const meta = [f.team.name, f.is_home ? "Home" : "Away", status].filter(Boolean).join(" · ");
  const card = document.createElement("button");
  card.type = "button";
  card.className = "card feed-card";
  card.dataset.sport = e.sport;
  card.innerHTML = `
    <span class="feed-card__row">
      ${feedIconHtml({ sport: e.sport })}
      <span class="feed-card__body">
        <span class="feed-card__title">${f.opponent ? `vs ${escapeHtml(f.opponent)}` : "Unknown opponent"}</span>
        <span class="feed-card__meta">${escapeHtml(meta)}</span>
      </span>
      ${played ? `<span class="feed-card__result"><span class="feed-result num">${f.goals_for}–${f.goals_against}</span><span class="verdict ${verdict[0]}">${verdict[1]}</span></span>` : ""}
    </span>`;
  card.addEventListener("click", () => calOpenFixture(f));
  return card;
}

// Played: its match report. Coming up: the team's Overview, which has the
// team sheet. Past with no score: Results, where you add one.
async function calOpenFixture(f) {
  const played = fixtureIsPlayed(f);
  window.scrollTo(0, 0);
  await navApply({
    mode: "teams", teamId: f.team_id, season: seasonStartYear(f.date),
    tab: !played && f.date >= todayISODate() ? "overview" : "results",
    page: played ? { kind: "match", id: f.id } : null
  });
}

function calPaint() {
  if (!calState.day) calState.day = todayISODate();
  const scope = calScope();
  const teams = calTeams();
  // Your one team by name when it fits the button; otherwise just "Team".
  const teamLabel = teams.length === 1 && teams[0].name.length <= 10 ? teams[0].name : teams.length > 1 ? "Teams" : "Team";
  const range = calRange();
  const events = calEvents().filter(e => e.date >= range[0] && e.date <= range[1]);
  const byDay = new Map();
  events.forEach(e => { if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e); });
  const chip = (attr, id, label, on) => `<button type="button" class="chip" ${attr}="${id}" aria-pressed="${on}">${escapeHtml(label)}</button>`;
  const arrow = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const today = todayISODate();
  const note = scope === "me" ? ""
    : calFixturesFailed ? `<p class="cal-note">Couldn't load your team's games. Switch tabs to try again.</p>`
    : calFixtures === null ? `<p class="cal-note">Loading team games…</p>` : "";

  matchList.innerHTML = `
    ${renderInProgressCards()}
    <section class="cal" aria-label="Calendar">
      ${teams.length ? `<div class="segmented cal-seg" role="group" aria-label="Whose activities">
        ${chip("data-cal-scope", "me", "Me", scope === "me")}${chip("data-cal-scope", "both", "Both", scope === "both")}${chip("data-cal-scope", "team", teamLabel, scope === "team")}
      </div>` : ""}
      <div class="segmented cal-seg" role="group" aria-label="Period">
        ${CAL_ZOOMS.map(([id, label]) => chip("data-cal-zoom", id, label, calState.zoom === id)).join("")}
      </div>
      <div class="cal-nav">
        <button type="button" class="cal-arrow" data-cal-move="-1" aria-label="Previous ${calState.zoom}">${arrow("M15 5l-7 7 7 7")}</button>
        <div class="cal-nav__mid" aria-live="polite">
          <h2>${calHeading(range)}</h2>
          <p class="num">${calSummary(events)}</p>
        </div>
        <button type="button" class="cal-arrow" data-cal-move="1" aria-label="Next ${calState.zoom}">${arrow("M9 5l7 7-7 7")}</button>
      </div>
      ${today < range[0] || today > range[1] ? `<button type="button" class="btn btn--ghost btn--sm cal-today" data-cal-today>Back to today</button>` : ""}
      ${note}
      ${{ week: calWeekHtml, month: calMonthHtml, season: calSeasonHtml }[calState.zoom](range, byDay)}
      ${calLegendHtml()}
    </section>`;

  matchList.querySelectorAll("[data-cal-cards]").forEach(box => {
    const list = byDay.get(box.dataset.calCards) || [];
    if (!list.length) box.innerHTML = `<p class="cal-note">Nothing on this day.</p>`;
    list.forEach(e => {
      try {
        if (e.match) renderMatch(e.match, box);
        else box.appendChild(calFixtureCard(e));
      } catch (err) {
        console.error("Skipped a calendar card that failed to render:", e, err);
      }
    });
  });
  refreshOwnLikes();
}

// Draws at once from what's in memory (so the back gesture lands where you
// were), then fetches team games quietly in case a result was just added.
async function renderCalendar() {
  calPaint();
  let loaded;
  try {
    loaded = await calLoadFixtures();
  } catch (err) {
    console.error("Failed to load team games for the calendar:", err);
    calFixturesFailed = true;
    loaded = true;
  }
  // Only if the calendar is still what's on screen.
  if (loaded && currentMode === "feed" && matchList.querySelector(".cal")) calRepaint();
}

// Redraw in place: same scroll, and focus back on the control that was used
// (innerHTML throws the old one away).
function calRepaint(focus = null) {
  const y = window.scrollY;
  const active = document.activeElement;
  const attr = focus ? null : [...(matchList.contains(active) ? active.attributes : [])].find(a => a.name.startsWith("data-cal-"));
  calPaint();
  window.scrollTo(0, y);
  const selector = focus || (attr ? `[${attr.name}="${attr.value}"]` : null);
  if (selector) matchList.querySelector(selector)?.focus({ preventScroll: true });
}

// --- The List | Calendar switch, and taps --------------------------------------------

function calIsOn() {
  return calState.layout === "calendar" && feedScope === "mine";
}

// Following is a list only: the calendar is about you and your teams.
function calSyncSwitch() {
  const el = document.getElementById("feed-layout");
  el.hidden = feedScope !== "mine";
  el.querySelectorAll("[data-feed-layout]").forEach(c =>
    c.setAttribute("aria-pressed", c.dataset.feedLayout === calState.layout ? "true" : "false"));
}

document.getElementById("feed-layout").addEventListener("click", (event) => {
  const chip = event.target.closest("[data-feed-layout]");
  if (!chip || editingId !== null || chip.dataset.feedLayout === calState.layout) return;
  calState.layout = chip.dataset.feedLayout;
  calState.day = null;
  calSavePrefs();
  currentDetailMatchId = null;
  renderView();
});

// One permanent listener, so redraws can't stack duplicates.
document.getElementById("match-list").addEventListener("click", (event) => {
  const btn = event.target.closest(".cal button");
  if (!btn) return;
  const d = btn.dataset;
  let focus = null;
  if (d.calScope) calState.scope = d.calScope;
  else if (d.calZoom) calState.zoom = d.calZoom;
  else if (d.calMove) calMove(Number(d.calMove));
  else if (d.calDay) calState.day = d.calDay;
  else if ("calToday" in d) { calState.day = todayISODate(); focus = `[data-cal-zoom="${calState.zoom}"]`; }
  else if (d.calMonth) {
    calState.zoom = "month";
    calState.day = calDayInMonth(d.calMonth, calEvents());
    focus = `[data-cal-zoom="month"]`;
  } else return; // a card: it has its own listener
  calSavePrefs();
  calRepaint(focus);
});
