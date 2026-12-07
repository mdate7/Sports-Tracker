// Navigation, start-up and "pick up where you left off".
//
// Loads just before script.js (which starts the app as soon as it loads, so
// navStart has to exist by then). Everything here that touches script.js
// globals does so inside functions, at run time. Three jobs:
//
// 1. Back history. Every screen change records a small snapshot of where you
//    are (tab, team, team tab/sub-page, team sheet or result step, feed
//    detail page) with history.pushState, so the phone's back swipe/button
//    walks back through the app instead of closing it, and lands at the same
//    scroll position. In-app "← Back" buttons go through navBack(), which
//    uses the same history when it can.
//
// 2. Start-up. The app opens on the place set under Me → "Open the app on":
//    where you left off (default), your feed, or your team.
//
// 3. Drafts. A team sheet or result being entered is saved to localStorage as
//    you go (and when the app is hidden), and restored, at the same step, if
//    the app was closed or reloaded before it was saved.

let navReady = false;       // nothing is recorded until start-up has run
let navRestoring = false;   // applying a history entry: replace, don't push
let navLastScrollY = 0;
let currentTeamScreen = null; // null, { kind: "sheet" | "offpitch", fixtureId } or { kind: "result", fixtureId, step }
let activeTeamSheet = null;   // the open team sheet's { fixtureId, squad, lineup }
// Results published this session: their wizard steps may still be in the
// back history, and stepping back into one should skip past it, not reopen it.
const navPublishedResults = new Set();

const START_PLACE_KEY = "startPlace";   // "last" | "feed" | "team"
const LAST_PLACE_KEY = "lastPlace";
const LAST_TEAM_KEY = "lastTeamId";
const DRAFT_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

if ("scrollRestoration" in history) history.scrollRestoration = "manual";
window.addEventListener("scroll", () => { navLastScrollY = window.scrollY; }, { passive: true });

// --- Snapshots -------------------------------------------------------------------

function navEntryScreenOpen() {
  return document.getElementById("screen-header")?.style.display === "flex";
}

function navSnapshot() {
  if (navEntryScreenOpen()) return { mode: currentMode, screen: { kind: "entry" } };
  if (currentMode === "teams") {
    if (!currentTeamId) return { mode: "teams" };
    return {
      mode: "teams",
      teamId: currentTeamId,
      tab: teamTab,
      page: teamPage,
      season: teamViewSeason,
      screen: currentTeamScreen
    };
  }
  return {
    mode: currentMode,
    // Only while the detail page is actually showing.
    detailId: currentMode === "feed" && document.getElementById("detail-back-btn") ? currentDetailMatchId : null,
    meSub: currentMode === "me" ? meSubView : null
  };
}

function navKey(s) {
  return JSON.stringify([s.mode, s.teamId ?? null, s.tab ?? null, s.page ?? null, s.season ?? null, s.screen ?? null, s.detailId ?? null, s.meSub ?? null]);
}

// Called after every screen change. Pushes a new history entry, or replaces
// the current one when nothing meaningful changed (a repaint).
function recordNav() {
  if (!navReady) return;
  const snap = navSnapshot();
  const key = navKey(snap);
  const cur = history.state;

  try {
    if (snap.screen?.kind !== "entry") {
      localStorage.setItem(LAST_PLACE_KEY, JSON.stringify({ ...snap, at: Date.now() }));
    }
    if (snap.teamId) localStorage.setItem(LAST_TEAM_KEY, snap.teamId);
  } catch (_) { /* storage full or blocked: history still works */ }

  if (navRestoring || !cur || cur.key === key) {
    history.replaceState({ ...snap, key, depth: cur?.depth ?? 0, scroll: cur?.key === key ? cur.scroll : 0 }, "");
  } else {
    // Remember how far down the screen we're leaving was scrolled.
    history.replaceState({ ...cur, scroll: navLastScrollY }, "");
    history.pushState({ ...snap, key, depth: (cur.depth || 0) + 1, scroll: 0 }, "");
  }
  saveTeamDraft();
}

// In-app back buttons: step back through history when there's somewhere to
// go back to, so they and the phone's back gesture agree.
function navBack(fallback) {
  if ((history.state?.depth || 0) > 0) history.back();
  else fallback();
}

// After a wizard closes itself (saved, or cancelled from its own button),
// its history entry would otherwise still say "entry".
function navAfterEntryClose() {
  if (!navReady || history.state?.screen?.kind !== "entry") return;
  const snap = navSnapshot();
  history.replaceState({ ...snap, key: navKey(snap), depth: history.state.depth || 0, scroll: 0 }, "");
}

// --- Applying a snapshot -------------------------------------------------------------

function navPreferredTeamId() {
  const last = localStorage.getItem(LAST_TEAM_KEY);
  if (last && userTeams.some(t => t.id === last)) return last;
  return userTeams.length === 1 ? userTeams[0].id : null;
}

async function navApply(s) {
  if (navEntryScreenOpen()) closeEntryScreen(); // its draft is already saved
  currentTeamScreen = null;
  // A saved place on a tab this person has hidden: go to their home tab.
  if (typeof modeAllowed === "function" && !modeAllowed(s.mode || "feed")) s = { mode: homeMode() };

  if (s.mode !== "teams") {
    meSubView = s.meSub ?? null;
    currentDetailMatchId = s.detailId ?? null;
    setMode(s.mode || "feed");
    if (currentDetailMatchId && matches.some(m => m.id === currentDetailMatchId)) renderMatchDetailScreen();
    return;
  }

  if (!s.teamId || !userTeams.some(t => t.id === s.teamId)) {
    currentTeamId = null;
    await setMode("teams");
    return;
  }

  // Put the team view back exactly: claiming the season state for this team
  // stops renderTeamDetail resetting to Overview as if it were a new team.
  currentTeamId = s.teamId;
  teamTab = s.tab || "overview";
  teamPage = s.page || null;
  if (s.season !== undefined && s.season !== null) teamViewSeason = s.season;
  teamViewSeasonTeamId = s.teamId;

  const screen = s.screen;
  if (screen?.kind === "result" && navPublishedResults.has(screen.fixtureId)) {
    if ((s.depth || 0) > 0) { history.back(); return; }
    await setMode("teams");
    return;
  }
  if (screen?.kind === "sheet" || screen?.kind === "result" || screen?.kind === "offpitch") {
    setModeChrome("teams");
    // These screens sit inside the team, which has its own header.
    setAppHeaderHidden(true);
    const team = await navLoadTeam(s.teamId);
    const fixture = team?.fixtures.find(f => f.id === screen.fixtureId);
    if (!fixture) { await renderTeamDetail(); return; }
    if (screen.kind === "sheet") {
      await renderTeamSheetScreen(fixture, team);
    } else if (screen.kind === "offpitch") {
      await mxRenderOffPitchScreen(fixture, team);
    } else if (resultDraft && resultDraft.fixture.id === fixture.id) {
      // Still in memory (stepping back through the wizard): no reload.
      ({ score: renderResultScoreStep, events: renderResultEventsStep, publish: renderResultPublishStep }[screen.step] || renderResultScoreStep)();
    } else {
      await renderAddResultScreen(fixture, team);
    }
    return;
  }
  await setMode("teams");
}

async function navLoadTeam(teamId) {
  if (currentTeamDetail?.id === teamId) return currentTeamDetail;
  const team = await loadTeamDetail(teamId);
  if (team) {
    currentTeamDetail = team;
    wireTeamFixtureClicks();
    wireTeamViewEvents();
  }
  return team;
}

window.addEventListener("popstate", async (event) => {
  const s = event.state;
  if (!s || !navReady) return;
  navRestoring = true;
  try {
    await navApply(s);
  } finally {
    navRestoring = false;
  }
  requestAnimationFrame(() => window.scrollTo(0, s.scroll || 0));
});

// --- Start-up ---------------------------------------------------------------------

function getStartPlace() {
  const v = localStorage.getItem(START_PLACE_KEY);
  return v === "feed" || v === "team" ? v : "last";
}
function setStartPlace(v) {
  localStorage.setItem(START_PLACE_KEY, v);
}

// `forced`: open here instead (e.g. the team someone just joined).
async function navStart(forced = null) {
  const pref = getStartPlace();
  let target = { mode: "feed" };
  if (forced) {
    target = forced;
  } else if (pref === "team") {
    const tid = navPreferredTeamId();
    target = tid ? { mode: "teams", teamId: tid, tab: "overview" } : { mode: "teams" };
  } else if (pref === "last") {
    try {
      const last = JSON.parse(localStorage.getItem(LAST_PLACE_KEY) || "null");
      if (last?.mode) target = last;
    } catch (_) { /* unreadable: start on the feed */ }
  }
  if (target.screen?.kind === "entry") target = { mode: target.mode };
  // "Just my teams" always opens on the team (the feed isn't there).
  if (getAppMode() === "team" && target.mode !== "teams") {
    const tid = navPreferredTeamId();
    target = tid ? { mode: "teams", teamId: tid, tab: "overview" } : { mode: "teams" };
  }
  // A team you've left, or a match since deleted, falls back gracefully.
  if (target.mode === "teams" && target.teamId && !userTeams.some(t => t.id === target.teamId)) target = { mode: "teams" };

  navReady = true;
  navRestoring = true;
  try {
    await navApply(target);
  } finally {
    navRestoring = false;
  }
  // A reload keeps the tab's older history entries, so keep counting from
  // where this one was rather than starting again at 0.
  const snap = navSnapshot();
  history.replaceState({ ...snap, key: navKey(snap), depth: history.state?.depth || 0, scroll: 0 }, "");
  if (pref === "last" && target.scroll) requestAnimationFrame(() => window.scrollTo(0, target.scroll));
}

// --- Team drafts ------------------------------------------------------------------

function draftKey(kind, fixtureId) {
  return `teamDraft:${kind}:${fixtureId}`;
}

// What of each screen is worth keeping: the things someone has typed or picked.
function teamDraftData() {
  if (currentTeamScreen?.kind === "result" && resultDraft && resultDraft.fixture.id === currentTeamScreen.fixtureId) {
    const d = resultDraft;
    return {
      kind: "result",
      fixtureId: d.fixture.id,
      step: currentTeamScreen.step || "score",
      data: {
        squad: d.squad, goalsFor: d.goalsFor, goalsAgainst: d.goalsAgainst,
        resultTag: d.resultTag, tagLocked: d.tagLocked, venue: d.venue, kit: d.kit,
        opponent: d.opponent, date: d.date, isHome: d.isHome, competition: d.competition,
        motmPlayerIds: d.motmPlayerIds, dotdPlayerId: d.dotdPlayerId, addToMyRecord: d.addToMyRecord,
        goalList: d.goalList, goalsEdited: d.goalsEdited
      }
    };
  }
  if (currentTeamScreen?.kind === "sheet" && activeTeamSheet && activeTeamSheet.fixtureId === currentTeamScreen.fixtureId) {
    const { squad, lineup } = activeTeamSheet;
    return {
      kind: "sheet",
      fixtureId: activeTeamSheet.fixtureId,
      data: { inIds: squad.filter(p => p.isIn).map(p => p.playerId), formation: lineup.formation, slots: lineup.slots, subRoles: lineup.subRoles }
    };
  }
  return null;
}

// What was last saved to the server for each draft, so an unchanged screen
// doesn't leave a "restored" draft behind.
const draftBaseline = new Map();

function saveTeamDraft() {
  const d = teamDraftData();
  if (!d) return;
  const key = draftKey(d.kind, d.fixtureId);
  const json = JSON.stringify(d.data);
  try {
    if (draftBaseline.get(key) === json) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify({ step: d.step, data: d.data, at: Date.now() }));
  } catch (_) { /* storage full: nothing more we can do */ }
}

// Call when the screen's current state is safely on the server.
function markTeamDraftSaved(kind, fixtureId) {
  const d = teamDraftData();
  const key = draftKey(kind, fixtureId);
  if (d && d.kind === kind && d.fixtureId === fixtureId) draftBaseline.set(key, JSON.stringify(d.data));
  localStorage.removeItem(key);
}

function restoreTeamDraft(kind, fixtureId) {
  const key = draftKey(kind, fixtureId);
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (!saved) return null;
    if (Date.now() - saved.at > DRAFT_MAX_AGE_MS) { localStorage.removeItem(key); return null; }
    return saved;
  } catch (_) {
    localStorage.removeItem(key);
    return null;
  }
}

function discardTeamDraft(kind, fixtureId) {
  localStorage.removeItem(draftKey(kind, fixtureId));
  draftBaseline.delete(draftKey(kind, fixtureId));
}

// A line at the top of a restored screen, with a way to throw the draft away.
function showRestoredNote(onStartAgain) {
  const note = document.createElement("div");
  note.className = "card restored-note";
  note.setAttribute("role", "status");
  note.innerHTML = `<span>Picked up where you left off.</span><button type="button" class="team-link team-link--small">Start again</button>`;
  note.querySelector("button").addEventListener("click", onStartAgain);
  matchList.prepend(note);
}

// Save while typing or picking (debounced), and whenever the app is hidden:
// on a phone, switching away can be the last chance before it's closed.
let draftTimer = null;
["click", "input", "change"].forEach(type => {
  document.getElementById("match-list").addEventListener(type, () => {
    if (!currentTeamScreen) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveTeamDraft, 250);
  });
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "hidden") return;
  saveTeamDraft();
  if (navReady && history.state && !navEntryScreenOpen()) {
    history.replaceState({ ...history.state, scroll: window.scrollY }, "");
    try {
      const last = JSON.parse(localStorage.getItem(LAST_PLACE_KEY) || "null");
      if (last) localStorage.setItem(LAST_PLACE_KEY, JSON.stringify({ ...last, scroll: window.scrollY }));
    } catch (_) { /* ignore */ }
  }
});
window.addEventListener("pagehide", saveTeamDraft);
