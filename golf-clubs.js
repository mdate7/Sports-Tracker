// Club distances: how far you carry each club, from shots measured in practice.
//
// You add distances under a club while logging a practice session (golf.js
// draws that form and calls the pieces here). Each shot is kept, in yards, in
// golf_practice_clubs.carries. Everything else (averages, spread, progress) is
// worked out from `matches`, so editing a session puts it right.
//
// Shown as a card on Insights with every club's number, and a screen with
// each club's spread and how it has changed.
//
// Loads after golf.js; uses insights.js helpers inside functions only.
// Functions are prefixed `clubs`.

const CLUBS_MIN = 10, CLUBS_MAX = 400; // yards: outside this it's a typing slip
const CLUBS_MAX_SHOTS = 200;           // per club per session; the database agrees
const CLUBS_ENOUGH = 10;               // shots before an average stands on its own
const CLUBS_RETEST_DAYS = 90;

const clubsAverage = (shots) => Math.round(shots.reduce((s, n) => s + n, 0) / shots.length);
const clubsSpread = (shots) => {
  const lo = Math.min(...shots), hi = Math.max(...shots);
  return lo === hi ? `${lo}` : `${lo}–${hi}`;
};
const clubsShots = (n) => `${n} shot${n === 1 ? "" : "s"}`;

// --- Adding them to a practice session --------------------------------------------

// Only where a number means a full shot: a chip's distance would drag the
// average down. A club that already has some keeps showing them.
const clubsCanMeasure = (session, c) => session.type === "range" || session.type === "sim" || (c.carries || []).length > 0;

function clubsToggleHtml(session, c, i) {
  if (!clubsCanMeasure(session, c)) return "";
  const shots = c.carries || [];
  const open = session.carryOpen === i;
  const text = shots.length ? `${clubsAverage(shots)} yds · ${clubsShots(shots.length)}` : "Add distances";
  return `<button type="button" class="team-link clubs-toggle" data-carry-toggle="${i}" aria-expanded="${open}">${text}</button>`;
}

function clubsPanelHtml(session, c, i) {
  if (session.carryOpen !== i || !clubsCanMeasure(session, c)) return "";
  const shots = c.carries || [];
  const name = escapeHtml(c.club);
  return `
    <div class="clubs-panel">
      <div class="clubs-add">
        <div class="field">
          <label class="label" for="carry-input">Carry, in yards</label>
          <input type="text" inputmode="numeric" enterkeyhint="done" autocomplete="off" id="carry-input" value="${escapeHtml(session.carryDraft || "")}" placeholder="e.g. 150">
        </div>
        <button type="button" class="btn btn--sm" data-carry-add="${i}">Add shot</button>
      </div>
      <p class="field-error" id="carry-error" role="alert" hidden></p>
      ${shots.length ? `
        <div class="clubs-shots" role="group" aria-label="${name} shots">
          ${shots.map((n, j) => `<button type="button" class="chip" data-carry-remove="${i}:${j}" aria-label="Remove ${n} yards">${n} <span aria-hidden="true">✕</span></button>`).join("")}
        </div>
        <p class="insight-note">Average ${clubsAverage(shots)}${shots.length > 1 ? `, from ${clubsSpread(shots)}` : ""}. Tap a mis-hit to take it out.</p>`
      : `<p class="insight-note">Add one number per shot, from the range's screen or a launch monitor. Leave out mis-hits.</p>`}
    </div>`;
}

// Adds what's typed to the open club. Returns a message if it can't, or "".
// Several numbers at once work too ("150 148 155").
function clubsTakeTyped(session) {
  const c = session.clubs[session.carryOpen];
  const typed = (session.carryDraft || "").trim();
  if (!c || !typed) return "";
  const shots = (typed.match(/\d+(\.\d+)?/g) || []).map(n => Math.round(Number(n)));
  if (!shots.length || shots.some(n => n < CLUBS_MIN || n > CLUBS_MAX)) return `Enter a distance from ${CLUBS_MIN} to ${CLUBS_MAX} yards.`;
  if ((c.carries || []).length + shots.length > CLUBS_MAX_SHOTS) return `That's the most for one club (${CLUBS_MAX_SHOTS}).`;
  c.carries = [...(c.carries || []), ...shots];
  session.carryDraft = "";
  clubsKeepBalls(c);
  return "";
}

// You can't have measured more shots than you hit.
function clubsKeepBalls(c) {
  const measured = (c.carries || []).length;
  if (measured && (Number(c.balls) || 0) < measured) c.balls = measured;
}

// Keeps carryOpen pointing at the same club when one above it is removed.
function clubsAfterRemove(session, removed) {
  if (session.carryOpen === removed) { session.carryOpen = null; session.carryDraft = ""; }
  else if (session.carryOpen > removed) session.carryOpen--;
}

// Taps inside the practice form. True if it was one of ours.
function clubsHandleClick(event, session, rerender) {
  const toggle = event.target.closest("[data-carry-toggle]");
  const add = event.target.closest("[data-carry-add]");
  const remove = event.target.closest("[data-carry-remove]");
  if (!toggle && !add && !remove) return false;
  if (remove) {
    const [i, j] = remove.dataset.carryRemove.split(":").map(Number);
    session.clubs[i].carries.splice(j, 1);
    rerender();
    return true;
  }
  if (toggle) {
    const i = Number(toggle.dataset.carryToggle);
    const problem = clubsTakeTyped(session); // don't lose a number typed but not added
    if (problem) { clubsShowError(problem); return true; }
    session.carryOpen = session.carryOpen === i ? null : i;
    rerender();
    if (session.carryOpen === null) document.querySelector(`[data-carry-toggle="${i}"]`)?.focus();
    else document.getElementById("carry-input")?.focus();
    return true;
  }
  const problem = clubsTakeTyped(session);
  if (problem) { clubsShowError(problem); return true; }
  rerender();
  document.getElementById("carry-input")?.focus(); // straight on to the next shot
  return true;
}

function clubsShowError(message) {
  const error = document.getElementById("carry-error");
  if (!error) return;
  error.textContent = message;
  error.hidden = false;
  document.getElementById("carry-input")?.focus();
}

// --- Working them out -----------------------------------------------------------------

// Every club with measured shots, longest first:
// { club, sessions: [{ date, shots, venue }] newest first, shots, average, last }
function clubsAll(all) {
  const byClub = new Map();
  all.filter(m => m.golfKind === "practice").forEach(m => (m.clubs || []).forEach(c => {
    const name = String(c.club || "").trim();
    if (!name || !(c.carries || []).length) return;
    const key = name.toLowerCase(); // "7i" and "7I" are one club
    if (!byClub.has(key)) byClub.set(key, { key, club: name, sessions: [] });
    byClub.get(key).sessions.push({ date: m.date.slice(0, 10), shots: c.carries, venue: m.venue || "" });
  }));
  return [...byClub.values()].map(c => {
    c.sessions.sort((a, b) => b.date.localeCompare(a.date));
    // The latest session, plus earlier ones until there are enough shots: a
    // quick two-ball check shouldn't replace a proper test.
    const shots = [];
    for (const s of c.sessions) {
      if (shots.length >= CLUBS_ENOUGH) break;
      shots.push(...s.shots);
    }
    return { ...c, shots, average: clubsAverage(shots), last: c.sessions[0].date };
  }).sort((a, b) => b.average - a.average || a.club.localeCompare(b.club));
}

const clubsDaysSince = (date) => Math.round((parseIso(todayISODate()) - parseIso(date)) / 86400000);
const clubsDate = (iso) => iso.slice(0, 4) === todayISODate().slice(0, 4)
  ? shortDate(iso) : parseIso(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

// --- The card on Insights ----------------------------------------------------------------

function clubsCardHtml(all) {
  const clubs = clubsAll(all);
  if (!clubs.length) return "";
  const old = clubs.filter(c => clubsDaysSince(c.last) >= CLUBS_RETEST_DAYS).length;
  return `
    <section class="card clubs-card" data-sport="golf">
      <div class="card-head">
        <h2 class="card-title">Club distances</h2>
        <button type="button" class="team-link clubs-open" data-clubs-open>Progress</button>
      </div>
      <dl class="clubs-grid">
        ${clubs.map(c => `<div><dt>${escapeHtml(c.club)}</dt><dd class="num">${c.average}</dd></div>`).join("")}
      </dl>
      <p class="insight-note">Average carry in yards.${old ? ` ${old === 1 ? "One club hasn't" : `${old} clubs haven't`} been tested in the last three months.` : ""}</p>
    </section>`;
}

function clubsWireCard(all) {
  matchList.querySelector("[data-clubs-open]")?.addEventListener("click", () => {
    openScreen("Club distances");
    clubsScreen(all, null);
    window.scrollTo(0, 0);
  });
}

// --- The screen ------------------------------------------------------------------------------

function clubsScreen(all, openKey) {
  const clubs = clubsAll(all);
  const longest = Math.max(...clubs.map(c => c.average));
  form.dataset.sport = "golf";
  form.innerHTML = `
    <div>
      <h2 class="gym-heading">Average carry</h2>
      <p class="gym-sub">In yards, from your latest session with each club. If that was fewer than ${CLUBS_ENOUGH} shots, earlier ones are added in. Tap a club for its progress.</p>
    </div>
    <ul class="card clubs-list" role="list">
      ${clubs.map((c, i) => `
        <li>
          <button type="button" class="clubs-row" data-club="${i}" aria-expanded="${c.key === openKey}">
            <span class="clubs-row__name">${escapeHtml(c.club)}</span>
            <span class="clubs-row__track" aria-hidden="true"><i style="width:${Math.max(Math.round(100 * c.average / longest), 3)}%"></i></span>
            <span class="clubs-row__value num">${c.average}</span>
            <span class="clubs-row__sub">${clubsShots(c.shots.length)}${c.shots.length > 1 ? `, ${clubsSpread(c.shots)}` : ""} · ${clubsDaysSince(c.last) >= CLUBS_RETEST_DAYS ? `not tested since ${clubsDate(c.last)}` : clubsDate(c.last)}</span>
          </button>
          ${c.key === openKey ? clubsProgressHtml(c) : ""}
        </li>`).join("")}
    </ul>`;
  form.querySelectorAll("[data-club]").forEach(btn => btn.addEventListener("click", () => {
    const key = clubs[Number(btn.dataset.club)].key;
    clubsScreen(all, key === openKey ? null : key);
    form.querySelector(`[data-club="${btn.dataset.club}"]`)?.focus();
  }));
  insightsWireTips(form);
}

function clubsProgressHtml(c) {
  const oldestFirst = [...c.sessions].reverse();
  const table = tableView("Show as table", ["Date", "Average", "Shots", "Spread"],
    c.sessions.map(s => [clubsDate(s.date), clubsAverage(s.shots), s.shots.length, clubsSpread(s.shots)]));
  if (oldestFirst.length < 2) {
    return `<div class="clubs-progress"><p class="insight-note">One session so far. Measure it again in a few months and your progress will show here.</p></div>`;
  }
  const recent = oldestFirst.slice(-12);
  const change = clubsAverage(recent[recent.length - 1].shots) - clubsAverage(recent[0].shots);
  return `
    <div class="clubs-progress chart">
      <p class="insight-note"><b>${change > 0 ? `${change} yards longer` : change < 0 ? `${-change} yards shorter` : "No change"}</b> since ${clubsDate(recent[0].date)}. Average carry each session:</p>
      ${lineChartSvg(recent.map(s => ({
        x: shortDate(s.date), y: clubsAverage(s.shots),
        tip: `<strong>${clubsAverage(s.shots)} yds</strong><br>${clubsDate(s.date)} · ${clubsShots(s.shots.length)}${s.venue ? `<br>${escapeHtml(s.venue)}` : ""}`
      })), { sport: "golf", invertNote: `Average carry with ${c.club} over ${recent.length} sessions` })}
      ${table}
    </div>`;
}
