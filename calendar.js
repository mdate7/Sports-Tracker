// The calendar: the other way to look at your feed (the button by the title).
//
// One row of filters: the sport rail, plus a chip for each of your teams.
// A day shows its results rather than a dot. Tapping the month's name zooms
// out to the season, and tapping a month there goes back in.
//
// A team game you logged is ONE event: your activity and the fixture are
// joined by football_details.fixture_id, so "Both" never shows it twice.
//
// Loads before script.js, so script.js globals are only used inside
// functions. Everything here is prefixed `cal`.

const CAL_PREFS_KEY = "feedCalendar";

// Only the layout is remembered on this device: the calendar always opens on
// this month with nothing filtered out. teamId: the team chip that's on.
const calState = { layout: "list", zoom: "month", day: null, teamId: null };
try {
  if (JSON.parse(localStorage.getItem(CAL_PREFS_KEY) || "{}")?.layout === "calendar") calState.layout = "calendar";
} catch (_) { /* unreadable or no storage: the defaults are fine */ }

function calSavePrefs() {
  try {
    localStorage.setItem(CAL_PREFS_KEY, JSON.stringify({ layout: calState.layout }));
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
// The team whose chip is on, or null (you and your teams together).
function calTeam() {
  return calTeams().find(t => t.id === calState.teamId) || null;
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

// The short text under a day's icon, or "" when there's nothing to add to it.
function calMatchText(m) {
  const num = Number.isFinite;
  if (m.sport === "football") return num(m.goalsFor) && num(m.goalsAgainst) ? `${m.goalsFor}–${m.goalsAgainst}` : "";
  if (m.sport === "squash") return m.gamesWon || m.gamesLost ? `${m.gamesWon || 0}–${m.gamesLost || 0}` : "";
  if (m.golfKind === "practice") return num(m.totalBalls) ? String(m.totalBalls) : "";
  if (m.sport === "golf") {
    const round = calGolfRound(m);
    return round ? formatVsPar(round.vs) : num(m.strokes) ? String(m.strokes) : "";
  }
  if (isCardio(m.sport)) return cardioCalText(m);
  if (m.sport === "cricket") return num(m.runsScored) ? String(m.runsScored) : "";
  if (m.sport === "gym") return calGymText(m);
  return "";
}

// Weights: the body area, else how long. The icon already says what the
// others were, so they lead with how long.
function calGymText(m) {
  if (gymQuickOnly(m.sets)) return `${gymQuickMinutes(m.sets[0].block)}min`;
  const time = m.sessionSeconds ? calMinutes(m.sessionSeconds) : "";
  return activityIconKey(m) === "gym" ? gymFocus(m) || time : time || gymFocus(m);
}

// Golf shows the score against par ("+16", "E"), with "(9)" after it unless it
// was 18 holes ("9h" would look like the hours on a long ride). Without par
// it's the shots; a practice session's number is balls hit. calLegendHtml
// explains each.
// How a round went: { vs, holes } against par, or null if par isn't known.
function calGolfRound(m) {
  const scored = (m.holes || []).filter(h => Number(h.strokes) > 0);
  if (scored.length) {
    // Only holes with a score: one left blank would still count towards par.
    if (!scored.every(h => Number(h.par) > 0)) return null;
    return { vs: scored.reduce((s, h) => s + Number(h.strokes) - Number(h.par), 0), holes: scored.length };
  }
  return Number.isFinite(m.strokes) && m.par > 0 ? { vs: m.strokes - m.par, holes: m.holesPlayed || 18 } : null;
}

// "par", "shots", "practice", or "" when there's no number to explain.
const calGolfKind = (e) => (e.sport !== "golf" || !e.match || !e.text ? ""
  : e.match.golfKind === "practice" ? "practice" : calGolfRound(e.match) ? "par" : "shots");
const calShortRound = (e) => {
  const holes = calGolfKind(e) === "par" ? calGolfRound(e.match).holes : 18;
  return holes === 18 ? 0 : holes;
};
const calIconKey = (e) => activityIconKey(e.match || { sport: e.sport });

// A day with one thing on it has room for its number; two share the row as
// icons, and the numbers are in the cards underneath.
function calChipHtml(e, iconOnly) {
  const short = calShortRound(e);
  const wide = e.text.length > 3 || short;
  return `<span class="cal-chip${wide ? " cal-chip--wide" : ""}" ${calMarkAttrs(e)}>${activityIconSvg(calIconKey(e), 17)}${
    e.text && !iconOnly ? `<span class="num">${escapeHtml(e.text).replace(/min$/, "<small>min</small>")}${short ? `<small>(${short})</small>` : ""}</span>` : ""}</span>`;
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
  const fixtures = calFixtures || [];
  const team = calTeam();
  if (team) return fixtures.filter(f => f.team_id === team.id).map(calFixtureEvent);

  const events = [];
  matches.forEach(m => {
    // One bad row must not take the whole calendar down.
    try { if (m.date) events.push(calMatchEvent(m)); } catch (err) { console.error("Skipped an activity:", m, err); }
  });
  const joined = new Set(matches.map(m => calFixtureFor(m, fixtures)?.id).filter(Boolean));
  fixtures.forEach(f => { if (!joined.has(f.id)) events.push(calFixtureEvent(f)); });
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
  const first = calState.zoom === "month" ? day.slice(0, 7) + "-01" : calSeasonStart(day);
  return [first, addDaysIso(calAddMonths(first, calState.zoom === "month" ? 1 : 12), -1)];
}
function calHeading([from]) {
  return calState.zoom === "season" ? `${seasonLabel(seasonStartYear(from))} season`
    : parseIso(from).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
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
  if (calState.zoom === "month") { calState.day = calDayInMonth(calAddMonths(calState.day, step), calEvents()); return; }
  // Passing back through this season lands on today, so zooming in does too.
  const start = calAddMonths(calSeasonStart(calState.day), 12 * step);
  const today = todayISODate();
  calState.day = start === calSeasonStart(today) ? today : start;
}

// --- Drawing --------------------------------------------------------------------

// "Win", "Football 3–0", … for screen readers and the day's label.
function calEventLabel(e) {
  if (e.fixture) {
    const vs = `${e.fixture.team.name} ${e.fixture.is_home ? "at home to" : "away to"} ${e.fixture.opponent || "unknown opponent"}`;
    return e.kind === "next" ? vs : `${vs}, ${e.text}`;
  }
  const golf = calGolfKind(e);
  if (golf === "practice") return `Golf practice, ${e.text} balls`;
  if (golf === "shots") return `Golf, ${e.text} shots`;
  if (golf === "par") {
    const { vs, holes } = calGolfRound(e.match);
    return `Golf, ${vs ? `${Math.abs(vs)} ${vs > 0 ? "over" : "under"} par` : "level par"} for ${holes} holes`;
  }
  if (isCardio(e.sport) && e.match?.distanceM) return `${sportNames[e.sport]} ${cardioDistance(e.sport, e.match.distanceM)}`;
  // The icon's meaning, in words: "HIIT 30min", "Core 10min", "Gym Legs".
  const kind = calIconKey(e);
  const name = e.sport === "gym" && kind !== "gym" ? gymTypeLabel(kind) : sportNames[e.sport] || e.sport;
  return `${name} ${e.text}`.trim();
}

// With a team's chip on, a mark's colour is the result, not the sport.
function calMarkAttrs(e) {
  const team = !!calTeam();
  return `data-sport="${escapeHtml(e.sport)}" data-kind="${team && e.kind === "team" ? "mine" : e.kind}"${team && e.outcome ? ` data-outcome="${e.outcome}"` : ""}`;
}

function calSummary(events) {
  const next = events.filter(e => e.kind === "next" && e.date >= todayISODate()).length;
  const done = events.filter(e => e.kind !== "next");
  const toPlay = next ? ` · ${next} to play` : "";
  if (calTeam()) {
    const rec = teamRecord(done.map(e => e.fixture));
    return `W${rec.w} D${rec.d} L${rec.l}${toPlay}`;
  }
  // Team games you weren't in are on the calendar but aren't your activities.
  const mine = done.filter(e => e.kind === "mine").length;
  return `${mine} ${mine === 1 ? "activity" : "activities"}${toPlay}`;
}

function calMonthHtml([from, to], byDay) {
  const today = todayISODate();
  const lead = (parseIso(from).getDay() + 6) % 7;
  const cells = Array(lead).fill(`<span></span>`);
  for (let d = from; d <= to; d = addDaysIso(d, 1)) {
    const ev = byDay.get(d) || [];
    const long = parseIso(d).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    cells.push(`
      <button type="button" class="cal-day${ev.length ? " cal-day--on" : ""}${d === today ? " cal-day--today" : ""}" data-cal-day="${d}"
        aria-pressed="${d === calState.day}" aria-label="${escapeHtml(`${long}${d === today ? ", today" : ""}: ${ev.map(calEventLabel).join("; ") || "nothing on"}`)}">
        <span class="cal-day__n num">${Number(d.slice(8))}</span>
        ${ev.length ? `<span class="cal-chips">${ev.slice(0, 2).map(e => calChipHtml(e, ev.length > 1)).join("")}</span>` : ""}
        ${ev.length > 2 ? `<span class="cal-more num">+${ev.length - 2}</span>` : ""}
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

// Only what needs explaining: your own sports on their own need no key.
function calLegendHtml(events) {
  const items = calTeam()
    ? [["Win", `data-kind="mine" data-outcome="W"`], ["Draw", `data-kind="mine" data-outcome="D"`], ["Loss", `data-kind="mine" data-outcome="L"`]]
    : events.some(e => e.kind === "team") ? [["You played", `data-kind="mine"`], ["You didn't", `data-kind="team"`]] : [];
  if (events.some(e => e.kind === "next")) items.push(["No result yet", `data-kind="next"`]);
  const keys = items.map(([label, attrs]) => `<span><i class="cal-key" data-sport="football" ${attrs}></i>${label}</span>`);
  // Only the month view has numbers to explain.
  const golf = calState.zoom === "month" ? events.map(calGolfKind) : [];
  if (golf.includes("par")) keys.push(`<span>Golf: score against par${events.some(calShortRound) ? ". (9) means 9 holes" : ""}</span>`);
  if (golf.includes("shots")) keys.push(`<span>Golf${golf.includes("par") ? " with no + or −" : ""}: shots taken</span>`);
  if (golf.includes("practice")) keys.push(`<span>${activityIconSvg("practice", 14)}Practice balls</span>`);
  return keys.length ? `<p class="cal-legend">${keys.join("")}</p>` : "";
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
  const range = calRange();
  const events = calEvents().filter(e => e.date >= range[0] && e.date <= range[1]);
  const byDay = new Map();
  events.forEach(e => { if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e); });
  const arrow = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const today = todayISODate();
  const note = !calTeams().length ? ""
    : calFixturesFailed ? `<p class="cal-note">Couldn't load your team's games. Switch tabs to try again.</p>`
    : calFixtures === null ? `<p class="cal-note">Loading team games…</p>` : "";
  const month = calState.zoom === "month";

  matchList.innerHTML = `
    ${sharePInboxHtml()}
    ${renderInProgressCards()}
    <section class="cal" aria-label="Calendar">
      <div class="cal-nav">
        <button type="button" class="cal-arrow" data-cal-move="-1" aria-label="Previous ${calState.zoom}">${arrow("M15 5l-7 7 7 7")}</button>
        <div class="cal-nav__mid" aria-live="polite">
          <h2><button type="button" class="cal-zoom" data-cal-zoom="${month ? "season" : "month"}">
            ${calHeading(range)}<span class="sr-only">. ${month ? "Show the whole season" : "Back to the month"}</span>${arrow(month ? "M5 9l7 7 7-7" : "M5 15l7-7 7 7")}
          </button></h2>
          <p class="num">${calSummary(events)}</p>
        </div>
        <button type="button" class="cal-arrow" data-cal-move="1" aria-label="Next ${calState.zoom}">${arrow("M9 5l7 7-7 7")}</button>
      </div>
      ${today < range[0] || today > range[1] ? `<button type="button" class="btn btn--ghost btn--sm cal-today" data-cal-today>Back to today</button>` : ""}
      ${note}
      ${(month ? calMonthHtml : calSeasonHtml)(range, byDay)}
      ${calLegendHtml(events)}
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

// --- The button by the title, and taps --------------------------------------------------

function calIsOn() {
  return calState.layout === "calendar" && feedScope === "mine";
}

const CAL_VIEW_ICONS = {
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  calendar: "M5 6h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM4 11h16M8 3v4M16 3v4"
};

// Puts the feed's controls in step with the layout. The button names the view
// it leads to. On the calendar, You | Following steps aside (Following is a
// list only) and the teams join the sports in the one row of filters.
function calSyncControls() {
  const onFeed = currentMode === "feed";
  const on = onFeed && calIsOn();
  const other = on ? "list" : "calendar";
  const btn = document.getElementById("feed-layout");
  btn.hidden = !onFeed || feedScope !== "mine";
  btn.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${CAL_VIEW_ICONS[other]}"/></svg>${on ? "List" : "Calendar"}`;
  feedScopeEl.hidden = on;

  const team = on ? calTeam() : null;
  document.getElementById("rail-teams").innerHTML = on ? calTeams().map(t =>
    `<button type="button" class="chip" data-team-filter="${escapeHtml(t.id)}" aria-pressed="${t.id === team?.id}">${escapeHtml(t.name)}</button>`).join("") : "";
  paintSportRail(team ? null : currentView);
}

// A team and a sport are one choice, so picking either clears the other.
function calPickTeam(id) {
  calState.teamId = id;
  currentView = "all";
  currentDetailMatchId = null;
  renderView();
}

document.getElementById("feed-layout").addEventListener("click", () => {
  if (editingId !== null) return;
  calState.layout = calIsOn() ? "list" : "calendar";
  Object.assign(calState, { day: null, zoom: "month", teamId: null });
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
  if (d.calZoom) { calState.zoom = d.calZoom; focus = ".cal-zoom"; }
  else if (d.calMove) calMove(Number(d.calMove));
  else if (d.calDay) calState.day = d.calDay;
  else if ("calToday" in d) { calState.day = todayISODate(); focus = ".cal-zoom"; }
  else if (d.calMonth) {
    calState.zoom = "month";
    calState.day = calDayInMonth(d.calMonth, calEvents());
    focus = ".cal-zoom";
  } else return; // a card: it has its own listener
  calRepaint(focus);
});
