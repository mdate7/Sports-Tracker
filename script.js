if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").then((registration) => {
      registration.addEventListener("updatefound", () => {
        const newWorker = registration.installing;
        newWorker.addEventListener("statechange", () => {
          if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
            if (confirm("A new version of the app is available. Reload now?")) {
              newWorker.postMessage({ type: "SKIP_WAITING" });
              window.location.reload();
            }
          }
        });
      });
    }).catch(err => console.error("Service worker registration failed:", err));
  });
}

async function loadMatchesFromSupabase() {
  const userId = await ensureSignedIn();
  if (!userId) return [];

  const { data, error } = await supabaseClient
    .from("matches")
    .select("*, football_details(*), cricket_details(*), squash_details(*), cardio_details(*), golf_details(*), golf_holes(*), golf_match_players(*), golf_practice(*), golf_practice_clubs(*), gym_details(*), gym_sets(*)")
    .eq("user_id", userId);

  if (error) {
    console.error("Failed to load matches:", error);
    return [];
  }

  return data.map(flattenMatchRow);
}

function flattenMatchRow(row) {
  const base = {
    id: row.id,
    sport: row.sport,
    userId: row.user_id,
    date: row.date,
    createdAt: row.created_at ?? "",
    matchRating: row.match_rating,
    notes: row.notes,
    source: row.source ?? null,
    onlyMe: !!row.only_me
  };

  if (row.sport === "football" && row.football_details) {
    const d = row.football_details;
    return {
      ...base,
      opponent: d.opponent,
      goalsFor: d.goals_for,
      goalsAgainst: d.goals_against,
      goals: d.goals,
      assists: d.assists,
      position: d.position,
      minutesPlayed: d.minutes_played,
      momVotes: d.mom_votes,
      dodVotes: d.dod_votes,
      fixtureId: d.fixture_id
    };
  }

  if (row.sport === "squash" && row.squash_details) {
    const d = row.squash_details;
    return {
      ...base,
      opponent: d.opponent,
      gamesWon: d.games_won,
      gamesLost: d.games_lost,
      venue: d.venue,
      games: Array.isArray(d.game_scores) ? d.game_scores.filter(g => Array.isArray(g) && g.length === 2) : []
    };
  }

  if (isCardio(row.sport) && row.cardio_details) {
    return { ...base, ...cardioFlatten(row.sport, row.cardio_details) };
  }

  if (row.sport === "cricket" && row.cricket_details) {
    const d = row.cricket_details;
    return {
      ...base,
      opponent: d.opponent,
      runsScored: d.runs_scored,
      ballsFaced: d.balls_faced,
      battingNumber: d.batting_number,
      fours: d.fours,
      sixes: d.sixes,
      wicketsTaken: d.wickets_taken,
      oversBowled: d.overs_bowled,
      runsConceded: d.runs_conceded,
      catches: d.catches
    };
  }

  // A golf match is a round (golf_details) or a practice session
  // (golf_practice), never both. golf_practice is one-to-one with matches so
  // it normally comes back as an object; the array check is belt and braces.
  const practice = Array.isArray(row.golf_practice) ? row.golf_practice[0] : row.golf_practice;
  if (row.sport === "golf" && practice) {
    return {
      ...base,
      golfKind: "practice",
      practiceType: practice.practice_type,
      practiceTypeLabel: practiceTypeLabel(practice.practice_type),
      focus: practice.focus || "",
      venue: practice.venue || "",
      totalBalls: practice.total_balls ?? null,
      clubs: (row.golf_practice_clubs || [])
        .sort((a, b) => a.position - b.position)
        .map(c => ({ club: c.club, balls: c.balls ?? null, carries: c.carries || [] }))
    };
  }

  if (row.sport === "golf" && row.golf_details) {
    const d = row.golf_details;
    return {
      ...base,
      golfKind: "round",
      courseName: d.course_name,
      playedWith: d.played_with,
      strokes: d.strokes,
      par: d.par,
      holesPlayed: d.holes_played,
      playingHandicap: d.playing_handicap ?? null,
      stablefordPoints: d.stableford_points ?? null,
      // "Yellow · 6,120 yds", from course search. Empty for typed-in rounds.
      teeLabel: d.tee_name ? `${d.tee_name}${d.tee_yards ? ` · ${Number(d.tee_yards).toLocaleString("en-GB")} yds` : ""}` : null,
      courseApiId: d.course_api_id ?? null,
      teeName: d.tee_name ?? null,
      teeYards: d.tee_yards ?? null,
      courseRating: d.course_rating ?? null,
      slopeRating: d.slope_rating ?? null,
      holes: (row.golf_holes || [])
        .sort((a, b) => a.hole_number - b.hole_number)
        .map(h => ({ par: h.par, strokes: h.strokes, putts: h.putts, si: h.stroke_index ?? "", yards: h.yardage ?? null })),
      // A match against other people, when the round was one.
      // Foursomes and scramble: the score is the team's, not yours.
      teamScore: d.match_format === "foursomes" || d.match_format === "scramble",
      golfMatch: d.match_format ? {
        format: d.match_format,
        result: d.match_result ?? null,
        margin: d.match_margin ?? null,
        allowance: d.match_allowance ?? null,
        players: (row.golf_match_players || [])
          .sort((a, b) => a.position - b.position)
          .map(p => ({ name: p.name, side: p.side, playingHandicap: p.playing_handicap ?? "", strokes: p.strokes || [], tee: p.tee_name ?? null, pars: p.pars ?? null, sis: p.stroke_indexes ?? null }))
      } : null
    };
  }

if (row.sport === "gym" && row.gym_details) {
  const d = row.gym_details;
  return {
    ...base,
    type: d.type,
    typeLabel: gymTypeLabel(d.type),
    sessionName: d.name || "",
    // From Garmin: how long the session was, and often nothing about sets.
    sessionSeconds: d.duration_seconds ?? null,
    heartRate: d.avg_heart_rate ?? null,
    sets: (row.gym_sets || [])
      .sort((a, b) => a.set_number - b.set_number)
      .map(s => ({
        exercise: s.exercise, muscleGroup: s.muscle_group,
        // Rows from before timed sets existed have no measure column value.
        measure: s.measure || "reps",
        weight: s.weight ?? "", reps: s.reps ?? "", rounds: s.rounds ?? "",
        duration: s.duration_seconds ?? "",
        distance: s.distance_m === null || s.distance_m === undefined ? "" : s.distance_m / 1000,
        block: s.block_id
          ? { id: s.block_id, kind: s.block_kind || "intervals", work: s.block_work_seconds ?? "", rest: s.block_rest_seconds ?? "", rounds: s.block_rounds ?? "" }
          : null
      }))
  };
}

  return base;
}

const commonFields = [
  { key: "date", label: "Date", type: "date", summary: true, default: todayISODate() },
  { key: "matchRating", label: "Rating", type: "number", summary: true },
  { key: "notes", label: "Notes", type: "text" }
];

const sportFields = {
  football: [
    { key: "opponent", label: "Opponent", type: "text", summary: true, autocomplete: true },
    { key: "goalsFor", label: "Goals For", type: "number", summary: true },
    { key: "goalsAgainst", label: "Goals Against", type: "number", summary: true },
    { key: "goals", label: "Your Goals", type: "number", summary: true },
    { key: "assists", label: "Your Assists", type: "number" },
    { key: "position", label: "Position Played", type: "select-chips", options: ["GK", "RB", "CB", "LB", "CM", "CAM", "RW", "LW", "ST"] },
    { key: "minutesPlayed", label: "Minutes Played", type: "number" },
    { key: "momVotes", label: "MOM Votes", type: "number" },
    { key: "dodVotes", label: "DOD Votes", type: "number" }
  ],
  // These have their own forms (cardio.js, squash.js); the fields are for
  // the detail page and friends' cards.
  run: cardioFields("run"),
  ride: cardioFields("ride"),
  swim: cardioFields("swim"),
  squash: [
    { key: "opponent", label: "Opponent", type: "text", summary: true },
    { key: "gamesWon", label: "Games won", type: "number", summary: true },
    { key: "gamesLost", label: "Games lost", type: "number", summary: true },
    { key: "venue", label: "Venue", type: "text" }
  ],
  cricket: [
    { key: "opponent", label: "Opponent", type: "text", summary: true, autocomplete: true },
    { key: "runsScored", label: "Runs Scored", type: "number", summary: true },
    { key: "ballsFaced", label: "Balls Faced", type: "number" },
    { key: "battingNumber", label: "Batting Number", type: "number" },
    { key: "fours", label: "Fours Hit", type: "number" },
    { key: "sixes", label: "Sixes Hit", type: "number" },
    { key: "wicketsTaken", label: "Wickets Taken", type: "number", summary: true },
    { key: "oversBowled", label: "Overs Bowled", type: "number" },
    { key: "runsConceded", label: "Runs Conceded", type: "number" },
    { key: "catches", label: "Catches", type: "number" }
  ],
  golf: [
    { key: "courseName", label: "Course Name", type: "text", summary: true, autocomplete: true },
    { key: "strokes", label: "Total Strokes", type: "number", summary: true },
    { key: "par", label: "Course Par", type: "number" },
    { key: "holesPlayed", label: "Holes Played", type: "number" },
    { key: "playedWith", label: "Played With", type: "text", summary: true, autocomplete: true },
    { key: "stablefordPoints", label: "Stableford points", type: "number" },
    { key: "playingHandicap", label: "Playing handicap", type: "number" },
    { key: "teeLabel", label: "Tees", type: "text" }
  ],
  gym: [
    { key: "typeLabel", label: "Session Type", type: "text", summary: true },
  ],
  // Not a sport of its own: golf matches with a golf_practice row use these
  // instead of the round fields (see fieldsForMatch).
  golfPractice: [
    { key: "practiceTypeLabel", label: "Practice", type: "text", summary: true },
    { key: "totalBalls", label: "Balls", type: "number", summary: true },
    { key: "venue", label: "Where", type: "text" }
  ]
};

const CURRENT_USER_ID = "me";

const tabBar = document.getElementById("tab-bar");
const form = document.getElementById("match-form");
const addMatchBtn = document.getElementById("add-match-btn");
const matchList = document.getElementById("match-list");
const viewLabel = document.getElementById("view-label");
const viewTitle = document.getElementById("view-title");

let currentMode = "feed"; // "feed" | "goals" | "insights" (the Stats tab) | "teams" | "me"
let currentView = "all";  // sport filter, only meaningful while currentMode === "feed"
let matches = [];
let currentDetailMatchId = null;
let editingId = null;
let userProfile = null;

let wakeLock = null;

async function requestWakeLock() {
  try {
    if ("wakeLock" in navigator) {
      wakeLock = await navigator.wakeLock.request("screen");
    }
  } catch (err) {
    console.error("Wake lock request failed:", err);
  }
}

function releaseWakeLock() {
  if (wakeLock) {
    wakeLock.release();
    wakeLock = null;
  }
}

document.addEventListener("visibilitychange", async () => {
  if (wakeLock !== null && document.visibilityState === "visible") {
    await requestWakeLock();
  }
});

function openScreen(title) {
  document.querySelector(".app-header").style.display = "none";
  sportRail.style.display = "none";
  feedScopeEl.style.display = "none";
  matchList.style.display = "none";
  tabBar.style.display = "none";
  document.getElementById("screen-header").style.display = "flex";
  document.getElementById("screen-title").textContent = title;
  form.style.display = "flex";
  requestWakeLock();
  if (typeof recordNav === "function") recordNav();
}

function closeScreen() {
  document.querySelector(".app-header").style.display = "";
  matchList.style.display = "";
  tabBar.style.display = "";
  document.getElementById("screen-header").style.display = "none";
  form.style.display = "none";
  if (currentMode === "feed") {
    sportRail.style.display = "flex";
    feedScopeEl.style.display = "";
  }
  releaseWakeLock();
}

function closeEntryScreen() {
  // The gym rest bar sits outside the form, so it has to be put away explicitly.
  if (typeof hideRestBar === "function") hideRestBar();
  if (typeof stopScorecardWatching === "function") stopScorecardWatching();
  if (typeof closeGymTimer === "function") closeGymTimer();
  editingId = null;
  golfRound = null;
  golfPractice = null;
  gymSession = null;
  closeScreen();
  if (typeof navAfterEntryClose === "function") navAfterEntryClose();
}

// Re-render on the way out so a draft left half-done (a round, a session, a
// practice) shows its Resume card straight away, not only after a reload.
document.getElementById("screen-back-btn").addEventListener("click", () => {
  if (typeof planStepBack === "function" && planStepBack()) return; // one screen back within a training plan
  // Opened from somewhere in the back history: step back to it.
  if (history.state?.screen?.kind === "entry" && (history.state.depth || 0) > 0) {
    history.back();
    return;
  }
  closeEntryScreen();
  currentDetailMatchId = null;
  renderView();
});

// How a stored field reads on cards: a plus handicap is stored as a negative
// number but golfers write it "+2".
function fieldDisplay(f, match) {
  const v = match[f.key];
  if (f.key === "playingHandicap" && Number.isFinite(v)) return handicapLabel(v);
  return v;
}

function getFieldsForSport(sport) {
  return [...commonFields, ...sportFields[sport]];
}

// Like getFieldsForSport, but for one activity: a golf practice session
// shows practice fields, not course/strokes/par.
function fieldsForMatch(match) {
  return match.golfKind === "practice" ? getFieldsForSport("golfPractice") : getFieldsForSport(match.sport);
}

// The name shown after the sport on every card and the detail page.
function activityTitle(match) {
  if (match.golfKind === "practice") return golfPracticeTitle(match);
  if (isCardio(match.sport)) return match.name || "";
  return match.opponent || match.courseName || (match.sport === "gym" ? gymSessionTitle(match) : "");
}

function getDistinctFieldValues(sport, key) {
  const values = matches
    .filter(m => m.sport === sport && m[key])
    .map(m => m[key]);
  return [...new Set(values)];
}

function openSportForm(sport) {
  if (sport === "golf") {
    const saved = localStorage.getItem("inProgressGolfRound");
    if (saved) {
      const resume = confirm("You have an unfinished round in progress. Resume it?");
      if (resume) {
        golfRound = JSON.parse(saved);
        openScreen("Resume round");
        renderHoleStep();
      } else {
        clearRoundProgress();
        openScreen("Log a round");
        buildGolfSetup();
      }
    } else {
      openScreen("Log a round");
      buildGolfSetup();
    }
  } else if (sport === "gym") {
    const saved = localStorage.getItem("inProgressGymSession");
    if (saved) {
        const resume = confirm("You have an unfinished gym session. OK carries on with it. Cancel deletes it and starts a new one.");
        if (resume) {
            gymSession = JSON.parse(saved);
            openScreen("Resume session");
            renderGymSets();
        } else {
            clearSessionProgress();
            openScreen("Log a session");
            buildGymSetup();
        }
    } else {
        openScreen("Log a session");
        buildGymSetup();
    } 
    } else if (sport === "football") {
  buildFootballForm();
  } else if (sport === "squash") {
    buildSquashForm();
  } else if (isCardio(sport)) {
    buildCardioForm(sport);
  } else {
    buildForm(sport);
    form.style.display = "flex";
  }
}


function buildDetailPayload(sport, values) {
  if (sport === "football") {
    return {
      opponent: values.opponent,
      goals_for: values.goalsFor,
      goals_against: values.goalsAgainst,
      goals: values.goals,
      assists: values.assists,
      position: values.position,
      minutes_played: values.minutesPlayed,
      mom_votes: values.momVotes,
      dod_votes: values.dodVotes,
      fixture_id: values.fixtureId || null
    };
  }
  if (sport === "cricket") {
    return {
      opponent: values.opponent,
      runs_scored: values.runsScored,
      balls_faced: values.ballsFaced,
      batting_number: values.battingNumber,
      fours: values.fours,
      sixes: values.sixes,
      wickets_taken: values.wicketsTaken,
      overs_bowled: values.oversBowled,
      runs_conceded: values.runsConceded,
      catches: values.catches
    };
  }
  return null; // golf is handled separately below, since it also needs golf_holes rows
}

function todayISODate() {
  const d = new Date();
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60000);
  return local.toISOString().slice(0, 10);
}

function renderGolfDetailHtml(match) {
  if (match.golfKind === "practice") return renderGolfPracticeDetailHtml(match);
  if (!match.holes || match.holes.length === 0) return "";
  const birdies = match.holes.filter(h => h.strokes && h.par && h.strokes - h.par < 0).length;
  const pars = match.holes.filter(h => h.strokes && h.par && h.strokes - h.par === 0).length;
  const bogeysPlus = match.holes.filter(h => h.strokes && h.par && h.strokes - h.par > 0).length;
  const totalPutts = match.holes.reduce((sum, h) => sum + (h.putts || 0), 0);

  const front = match.holes.slice(0, 9);
  const back = match.holes.slice(9);

  return `
    ${front.length ? `<p class="label" style="margin-top:10px;">Front ${front.length}</p><div class="strip">${buildStrip(front)}</div>` : ""}
    ${back.length ? `<p class="label" style="margin-top:8px;">Back ${back.length}</p><div class="strip">${buildStrip(back)}</div>` : ""}
    <div class="stats" style="margin-top:12px;">
      <div><span class="stat-value num">${birdies}</span><p class="label">Birdies</p></div>
      <div><span class="stat-value num">${pars}</span><p class="label">Pars</p></div>
      <div><span class="stat-value num">${bogeysPlus}</span><p class="label">Bogeys+</p></div>
      <div><span class="stat-value num">${totalPutts}</span><p class="label">Putts</p></div>
      ${Number.isFinite(match.stablefordPoints) ? `<div><span class="stat-value num">${match.stablefordPoints}</span><p class="label">Points</p></div>` : ""}
    </div>
    ${golfMatchDetailHtml(match)}
  `;
}

function renderGymDetailHtml(match) {
  const heartHtml = match.heartRate ? `<div><span class="stat-value num">${match.heartRate}</span><p class="label">Avg heart rate</p></div>` : "";
  if (!match.sets || match.sets.length === 0) {
    if (!match.sessionSeconds && !heartHtml) return "";
    return `
      <div class="stats" style="margin-top:12px;">
        ${match.sessionSeconds ? `<div><span class="stat-value num">${formatDuration(match.sessionSeconds)}</span><p class="label">Time</p></div>` : ""}
        ${heartHtml}
      </div>`;
  }

  const focusAreas = [...new Set(match.sets.map(s => s.muscleGroup).filter(Boolean))];
  const counts = gymCounts(match.sets);

  // Timer blocks as one card each; everything else grouped by exercise.
  const blocksHtml = gymSetGroups(match.sets).filter(g => g.block).map(g => gymBlockCardHtml(g.block, g.sets)).join("");
  const groups = {};
  match.sets.filter(s => !s.block).forEach(s => {
    const key = s.exercise || "Unnamed exercise";
    if (!groups[key]) groups[key] = [];
    groups[key].push(s);
  });

  const groupsHtml = Object.entries(groups).map(([exercise, sets]) => `
    <div style="margin-top:14px;">
      <p class="stat-value" style="font-size:0.95rem;">${escapeHtml(exercise)}</p>
      ${sets.map(s => `<p class="label" style="margin-top:4px;">${describeGymSet(s)}</p>`).join("")}
    </div>
  `).join("");

  const totalSeconds = match.sessionSeconds || match.sets.reduce((sum, s) => sum + (s.measure === "time" ? Number(s.duration) || 0 : 0), 0);
  const totalKm = match.sets.reduce((sum, s) => sum + (s.measure === "time" ? Number(s.distance) || 0 : 0), 0);

  if (gymQuickOnly(match.sets)) return blocksHtml; // it says the time itself
  return `
    <div class="stats" style="margin-top:12px;">
      ${counts.sets ? `<div><span class="stat-value num">${counts.sets}</span><p class="label">Sets</p></div>` : ""}
      ${counts.exercises ? `<div><span class="stat-value num">${counts.exercises}</span><p class="label">Exercises</p></div>` : ""}
      ${totalSeconds ? `<div><span class="stat-value num">${formatDuration(totalSeconds)}</span><p class="label">Time</p></div>` : ""}
      ${totalKm ? `<div><span class="stat-value num">${totalKm.toLocaleString("en-GB", { maximumFractionDigits: 2 })}</span><p class="label">km</p></div>` : ""}
      ${heartHtml}
    </div>
      ${focusAreas.length ? `<p class="label" style="margin-top:10px;">Focus areas</p><p class="stat-value" style="font-size:0.95rem;margin-top:2px;">${escapeHtml(focusAreas.join(", "))}</p>` : ""}
    ${blocksHtml}
    ${groupsHtml}
  `;
}

// Practice leads with how many balls were hit; there's no score.
function practiceHeroHtml(match) {
  return Number.isFinite(match.totalBalls)
    ? `<span class="delta num">${match.totalBalls} balls</span>`
    : `<span class="delta">Practice</span>`;
}

function getGolfScoreVsPar(match) {
  const diff = match.strokes - match.par;
  if (diff === 0) return "E";
  return diff > 0 ? `+${diff}` : `${diff}`;
}

function getFootballResult(match) {
  if (match.goalsFor > match.goalsAgainst) return "Win";
  if (match.goalsFor < match.goalsAgainst) return "Loss";
  return "Draw";
}

function buildForm(sport, existingMatch = null) {
  form.innerHTML = "";
  getFieldsForSport(sport).forEach(field => {
    const wrapper = document.createElement("div");
    wrapper.className = "field";

    const label = document.createElement("label");
    label.className = "label";
    label.textContent = field.summary ? field.label : `${field.label} (optional)`;
    label.setAttribute("for", field.key);
    wrapper.appendChild(label);                              // ← moved earlier (see note below)

    if (field.type === "select-chips") {                      // ← NEW branch entirely
      const existingValue = existingMatch ? existingMatch[field.key] : "";
      const chipsWrapper = document.createElement("div");
      chipsWrapper.className = "chips";

      field.options.forEach(option => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip";
        chip.dataset.value = option;
        chip.setAttribute("aria-pressed", option === existingValue ? "true" : "false");
        chip.textContent = option;
        chipsWrapper.appendChild(chip);
      });

      const hiddenInput = document.createElement("input");
      hiddenInput.type = "hidden";
      hiddenInput.id = field.key;
      hiddenInput.value = existingValue || "";

      chipsWrapper.addEventListener("click", (event) => {
        const chip = event.target.closest(".chip");
        if (!chip) return;
        chipsWrapper.querySelectorAll(".chip").forEach(c => c.setAttribute("aria-pressed", "false"));
        chip.setAttribute("aria-pressed", "true");
        hiddenInput.value = chip.dataset.value;
      });

      wrapper.appendChild(chipsWrapper);
      wrapper.appendChild(hiddenInput);

    } else {                                                   // ← old logic moved in here, mostly unchanged
      const input = document.createElement("input");
      input.type = field.type;
      input.id = field.key;
      input.required = !!field.summary;
      if (existingMatch) {
        input.value = existingMatch[field.key] ?? "";
      } else if (field.type === "date") {
        input.value = todayISODate();
      }

      if (field.autocomplete) {                                // ← NEW block
        const listId = `${field.key}-list`;
        input.setAttribute("list", listId);
        const datalist = document.createElement("datalist");
        datalist.id = listId;
        getDistinctFieldValues(sport, field.key).forEach(val => {
          const opt = document.createElement("option");
          opt.value = val;
          datalist.appendChild(opt);
        });
        wrapper.appendChild(input);
        wrapper.appendChild(datalist);
      } else {
        wrapper.appendChild(input);                            // ← same as old, just nested one level deeper
      }
    }

    form.appendChild(wrapper);
  });

  const button = document.createElement("button");             // ← completely unchanged from here down
  button.type = "submit";
  button.className = "btn";
  button.textContent = existingMatch ? "Save Changes" : "Add Activity";
  form.appendChild(button);
}

function renderProfileScreen() {
  const themePref = getThemePref();
  const sizePref = getTextSizePref();
  const appMode = getAppMode();
  const APP_MODE_OPTIONS = [
    ["both", "Me and my teams", "Everything: your own activities and your teams."],
    ["individual", "Just me", "Your own activities. Hides the Teams tab."],
    ["team", "Just my teams", "Teams only. Hides your feed, goals, stats and Log."]
  ];
  matchList.innerHTML = `
  <div class="field">
  <label class="label" for="me-display-name">Display name</label>
  <input type="text" id="me-display-name" maxlength="40" autocomplete="name" value="${escapeHtml(userProfile?.display_name)}">
    </div>
    <div class="card">
      <p class="label">Use The Clubhouse for</p>
      <div class="rail" id="me-app-mode" style="flex-wrap:wrap;margin-top:10px;">
        ${APP_MODE_OPTIONS.map(([id, label]) => `<button type="button" class="chip" data-app-mode="${id}" aria-pressed="${appMode === id}">${label}</button>`).join("")}
      </div>
      <p class="tiny" style="font:var(--t-body);color:var(--muted);margin:8px 0 0;">${APP_MODE_OPTIONS.find(o => o[0] === appMode)[2]}</p>
    </div>
    <div class="card">
      <div ${appMode === "team" ? "hidden" : ""}>
        <p class="label">Favourite sports</p>
        <p class="tiny" style="font:var(--t-body);color:var(--muted);margin:4px 0 0;">Up to four. These are your filters; the rest are under More.</p>
        <div class="rail" id="me-sports" style="flex-wrap:wrap;margin-top:10px;"></div>
        <p class="tiny" id="me-sports-note" role="status" style="font:var(--t-body);color:var(--text);margin:0;"></p>
      </div>
      <button type="button" id="me-save-btn" class="btn" style="margin-top:16px;">Save</button>
      <button type="button" id="me-signout-btn" class="btn btn--ghost" style="margin-top:12px;">Sign out</button>
      <p id="me-status" class="tiny" style="color:var(--muted);margin-top:10px;"></p>
    </div>
    <div class="card">
      <p class="label">Appearance</p>
      <div class="rail" id="me-theme" style="flex-wrap:wrap;margin-top:10px;">
        <button type="button" class="chip" data-theme-option="dark" aria-pressed="${themePref === "dark"}">Dark</button>
        <button type="button" class="chip" data-theme-option="light" aria-pressed="${themePref === "light"}">Light</button>
        <button type="button" class="chip" data-theme-option="system" aria-pressed="${themePref === "system"}">Match phone</button>
      </div>
      <p class="label" style="margin-top:18px;">OAP</p>
      <p class="tiny" style="font:var(--t-body);color:var(--muted);margin:4px 0 0;">Larger text, more space and stronger contrast, with less on each card.</p>
      <div class="rail" id="me-size" style="flex-wrap:wrap;margin-top:10px;">
        <button type="button" class="chip" data-size-option="off" aria-pressed="${sizePref === "off"}">Off</button>
        <button type="button" class="chip" data-size-option="on" aria-pressed="${sizePref === "on"}">On</button>
        <button type="button" class="chip" data-size-option="auto" aria-pressed="${sizePref === "auto"}">Match phone</button>
      </div>
      ${sizePref === "auto" ? `<p style="font:var(--t-body);color:var(--muted);margin:8px 0 0;">${isClearMode() ? "On, because your phone's text size is set large." : "Off, because your phone's text size is normal."}</p>` : ""}
    </div>
    <div class="card">
      <p class="label">Open the app on</p>
      <div class="rail" id="me-start" style="flex-wrap:wrap;margin-top:10px;">
        <button type="button" class="chip" data-start-option="last" aria-pressed="${getStartPlace() === "last"}">Where I left off</button>
        ${appMode !== "team" ? `<button type="button" class="chip" data-start-option="feed" aria-pressed="${getStartPlace() === "feed"}">My feed</button>` : ""}
        ${userTeams.length && appMode !== "individual" ? `<button type="button" class="chip" data-start-option="team" aria-pressed="${getStartPlace() === "team"}">${userTeams.length === 1 ? escapeHtml(userTeams[0].name) : "My team"}</button>` : ""}
      </div>
    </div>
    ${appMode !== "team" ? `<div id="garmin-slot" class="card-slot">${garminCardHtml()}</div>` : ""}
    ${installCardHtml()}
    ${appMode !== "team" ? peopleSummaryCardHtml() : ""}
  `;

  document.getElementById("me-app-mode").addEventListener("click", async (event) => {
    const chip = event.target.closest("[data-app-mode]");
    if (!chip || chip.getAttribute("aria-pressed") === "true") return;
    await setAppMode(chip.dataset.appMode);
    renderView(); // redraw Me for the new set of options
  });

  // Saved per device, like the appearance settings.
  document.getElementById("me-start").addEventListener("click", (event) => {
    const chip = event.target.closest("[data-start-option]");
    if (!chip) return;
    setStartPlace(chip.dataset.startOption);
    document.querySelectorAll("#me-start .chip").forEach(c => c.setAttribute("aria-pressed", String(c === chip)));
  });

  // Takes effect immediately and is saved per device, so it sits outside the
  // profile Save button (which writes to Supabase).
  // Re-renders the whole screen so the new size takes effect immediately.
  document.getElementById("me-size").addEventListener("click", (event) => {
    const chip = event.target.closest("[data-size-option]");
    if (!chip) return;
    applyTextSize(chip.dataset.sizeOption);
    renderView();
  });

  document.getElementById("me-theme").addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (!chip) return;
    applyTheme(chip.dataset.themeOption);
    document.querySelectorAll("#me-theme .chip").forEach((c) => {
      c.setAttribute("aria-pressed", c === chip ? "true" : "false");
    });
  });

  const pickedSports = mountSportPicker(document.getElementById("me-sports"), document.getElementById("me-sports-note"), favouriteSports());

  document.getElementById("me-save-btn").addEventListener("click", async () => {
    const selected = pickedSports();
    const statusEl = document.getElementById("me-status");
    const name = document.getElementById("me-display-name").value.trim();
    // Search and the Following feed rely on a name, so it can be changed but not removed.
    if (!name) {
      statusEl.textContent = "Your name can't be empty. It's how people find you.";
      return;
    }

    const { data, error } = await supabaseClient
      .from("profiles")
      .update({ sports_tracked: selected, display_name: name })
      .eq("id", userProfile.id)
      .select()
      .single();

    if (error) {
      console.error("Failed to update profile:", error);
      statusEl.textContent = "Something went wrong saving — try again.";
      return;
    }
    userProfile = data;
    statusEl.textContent = "Saved.";
});

    document.getElementById("me-signout-btn").addEventListener("click", async () => {
  await supabaseClient.auth.signOut();
});
}

// --- Feed cards ---------------------------------------------------------------
// One tap target per activity: the whole card opens its detail page, which
// carries Edit and Delete. Each sport leads with its real result (a score, a
// score vs par, balls hit, sets), and the line under the title says when and
// anything worth knowing at a glance.

// "Today", "Yesterday", "Sat 5 Dec"; the year only when it isn't this year.
function friendlyDate(iso, { long = false } = {}) {
  if (!iso) return "";
  const day = String(iso).slice(0, 10);
  const today = todayISODate();
  const d = new Date(day + "T00:00");
  if (Number.isNaN(d.getTime())) return String(iso);
  if (!long) {
    if (day === today) return "Today";
    const y = new Date(today + "T00:00"); y.setDate(y.getDate() - 1);
    if (day === `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, "0")}-${String(y.getDate()).padStart(2, "0")}`) return "Yesterday";
  }
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  // en-GB puts a comma after the weekday once a year is added; drop it.
  return d.toLocaleDateString("en-GB", {
    weekday: long ? "long" : "short", day: "numeric", month: long ? "long" : "short",
    ...(sameYear && !long ? {} : { year: "numeric" })
  }).replace(",", "");
}

// Small stroke icons, coloured by the card's sport accent (currentColor).
const FEED_ICONS = {
  football: '<circle cx="12" cy="12" r="9"/><path d="M12 7l4 3-1.5 4.5h-5L8 10z"/><path d="M12 3v4M20.5 9.5 16 10M17.5 19l-3-4.5M6.5 19l3-4.5M3.5 9.5 8 10"/>',
  golf: '<path d="M7 21V3l10 4-10 4"/><path d="M4 21h10"/>',
  practice: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".6"/>',
  gym: '<path d="M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12"/>',
  cricket: '<path d="M14.5 3.5l6 6-9 9-6-6z"/><path d="M5.5 12.5 3 15l6 6 2.5-2.5"/><circle cx="18.5" cy="18.5" r="2"/>',
  // A racket: strung oval head, long handle, and the ball.
  squash: '<ellipse cx="9" cy="8.5" rx="4.6" ry="6" transform="rotate(-45 9 8.5)"/><path d="M6.2 7.4 10.3 11.5M7.6 5.6l4.1 4.1M5.7 10.2l2.9-4.6M7.9 12.1l3.9-5"/><path d="M12.4 12 20 19.6"/><circle cx="19" cy="6" r="1.6"/>',
  run: '<circle cx="14.5" cy="4" r="1.8"/><path d="M7 9.5 11 7l3.5 1.5 2 3 3 .5M14 8.5l-2.5 5 3 3-.5 5M11.5 13.5 10 17l-5 1"/>',
  ride: '<circle cx="6" cy="16" r="3.8"/><circle cx="18" cy="16" r="3.8"/><path d="M6 16l3.5-7h6L18 16M9.5 9l3 7h-6.500M15.500 9l-3 7M8 9h3M15.500 9 15 6h2.500"/>',
  swim: '<circle cx="17.500" cy="7" r="1.800"/><path d="M5 13l5-4.500 5 5M8 6.500l5 1.500"/><path d="M3 17c1.500 1.300 3 1.300 4.500 0s3-1.300 4.500 0 3 1.300 4.500 0 3-1.300 4.500 0M3 21c1.500 1.300 3 1.300 4.500 0s3-1.300 4.500 0 3 1.300 4.500 0 3-1.300 4.500 0"/>'
};
function feedIconHtml(match) {
  const key = match.golfKind === "practice" ? "practice" : match.sport;
  return `<span class="feed-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${FEED_ICONS[key] || FEED_ICONS.gym}</svg></span>`;
}

// One coloured tick per hole: birdie or better, par, bogey, double or worse.
// Only for rounds where every hole has strokes and par.
function golfStripHtml(match) {
  const holes = match.holes || [];
  if (holes.length < 9 || !holes.every(h => Number(h.strokes) > 0 && Number(h.par) > 0)) return "";
  const kinds = holes.map(h => {
    const d = Number(h.strokes) - Number(h.par);
    return d <= -1 ? "birdie" : d === 0 ? "par" : d === 1 ? "bogey" : "double";
  });
  const count = (k) => kinds.filter(x => x === k).length;
  const label = `Hole by hole: ${count("birdie")} birdies or better, ${count("par")} pars, ${count("bogey")} bogeys, ${count("double")} doubles or worse`;
  return `<span class="golf-strip" style="--holes:${holes.length}" role="img" aria-label="${label}">${kinds.map(k => `<span class="golf-strip__hole golf-strip__hole--${k}"></span>`).join("")}</span>`;
}

// { result, sub, meta: [..], chips: [..] } for a card.
function feedCardParts(match) {
  const n = (v) => Number(v) || 0;
  const plural = (v, one, many = one + "s") => `${v} ${v === 1 ? one : many}`;
  if (match.sport === "football") {
    const scored = Number.isFinite(match.goalsFor) && Number.isFinite(match.goalsAgainst);
    const r = getFootballResult(match);
    const cls = r === "Loss" ? "verdict--loss" : r === "Draw" ? "verdict--draw" : "";
    const chips = [];
    if (n(match.goals)) chips.push(plural(n(match.goals), "goal"));
    if (n(match.assists)) chips.push(plural(n(match.assists), "assist"));
    return {
      result: scored ? `<span class="feed-result num">${match.goalsFor}–${match.goalsAgainst}</span>` : "",
      sub: `<span class="verdict ${cls}">${r.toUpperCase()}</span>`,
      meta: [match.position].filter(Boolean),
      chips
    };
  }
  if (match.golfKind === "practice") {
    const clubs = (match.clubs || []).map(c => c.club).filter(Boolean);
    return {
      result: Number.isFinite(match.totalBalls) ? `<span class="feed-result num">${match.totalBalls}</span>` : "",
      sub: Number.isFinite(match.totalBalls) ? `<span class="feed-result__sub">balls</span>` : "",
      meta: [match.venue, clubs.slice(0, 3).join(", ") + (clubs.length > 3 ? ` +${clubs.length - 3}` : "")].filter(Boolean),
      chips: []
    };
  }
  if (match.sport === "golf") {
    const hasScore = Number.isFinite(match.strokes) && Number.isFinite(match.par) && match.par > 0;
    return {
      result: hasScore ? `<span class="feed-result feed-result--accent num">${getGolfScoreVsPar(match)}</span>` : "",
      sub: Number.isFinite(match.strokes) ? `<span class="feed-result__sub">${match.strokes} shots</span>` : "",
      meta: [match.teeName ? `${match.teeName} tees` : "", Number.isFinite(match.stablefordPoints) ? `${match.stablefordPoints} pts` : "", match.holesPlayed && match.holesPlayed !== 18 ? `${match.holesPlayed} holes` : ""].filter(Boolean),
      chips: golfMatchChip(match)
    };
  }
  if (match.sport === "gym" && gymQuickOnly(match.sets)) {
    return { result: "", sub: "", meta: gymQuickMoves(match.sets).length ? [gymQuickMoves(match.sets).join(", ")] : [], chips: [] };
  }
  if (match.sport === "gym" && !(match.sets || []).length && match.sessionSeconds) {
    return {
      result: `<span class="feed-result num">${formatDuration(match.sessionSeconds)}</span>`,
      sub: "",
      meta: [gymTypeLabel(match.type), match.heartRate ? `${match.heartRate} bpm` : ""].filter(Boolean),
      chips: []
    };
  }
  if (match.sport === "gym") {
    const sets = match.sets || [];
    const allTimed = sets.length && sets.every(s => s.measure === "time");
    const seconds = sets.reduce((sum, s) => sum + (Number(s.duration) || 0), 0);
    // A named session shows its muscle groups as chips; an unnamed one is
    // already titled by them.
    const named = String(match.sessionName ?? match.name ?? "").trim();
    // Sets lead; a timer block is mentioned alongside rather than counted as
    // one set per exercise. A session that's all timer leads with its time.
    const counts = gymCounts(sets);
    const showTime = (allTimed || !counts.sets) && seconds;
    const lead = counts.sets ? counts.sets : counts.blocks;
    const leadNoun = counts.sets ? (counts.sets === 1 ? "set" : "sets") : gymBlocksText({ ...counts, quick: [] }).replace(/^\d+ /, "");
    return {
      result: showTime ? `<span class="feed-result num">${formatDuration(seconds)}</span>` : `<span class="feed-result num">${lead}</span>`,
      sub: showTime ? "" : `<span class="feed-result__sub">${leadNoun}</span>`,
      meta: [typeof gymTypeLabel === "function" ? gymTypeLabel(match.type) : "", counts.sets && (counts.blocks || counts.quick.length) ? `+ ${gymBlocksText(counts)}` : counts.quick.length ? `+ ${gymBlocksText({ ...counts, blocks: 0 })}` : ""].filter(Boolean),
      chips: named ? gymMuscleGroups(sets).slice(0, 3) : []
    };
  }
  if (isCardio(match.sport) && match.durationLabel) return cardioCardParts(match);
  if (match.sport === "squash") {
    const w = Number(match.gamesWon) || 0, l = Number(match.gamesLost) || 0;
    const r = w > l ? "Win" : w < l ? "Loss" : "Level";
    return {
      result: w || l ? `<span class="feed-result num">${w}–${l}</span>` : "",
      sub: w || l ? `<span class="verdict ${r === "Loss" ? "verdict--loss" : r === "Level" ? "verdict--draw" : ""}">${r.toUpperCase()}</span>` : "",
      meta: [match.venue].filter(Boolean),
      chips: (match.games || []).map(g => `${g[0]}–${g[1]}`)
    };
  }
  if (match.sport === "cricket") {
    return {
      result: Number.isFinite(match.runsScored) ? `<span class="feed-result num">${match.runsScored}</span>` : "",
      sub: Number.isFinite(match.runsScored) ? `<span class="feed-result__sub">runs</span>` : "",
      meta: [n(match.wicketsTaken) ? plural(n(match.wicketsTaken), "wicket") : "", n(match.catches) ? plural(n(match.catches), "catch", "catches") : ""].filter(Boolean),
      chips: []
    };
  }
  return { result: "", sub: "", meta: [], chips: [] };
}

// `into`: the calendar puts the same cards under a day instead of in the feed.
function renderMatch(match, into = matchList) {
  const parts = feedCardParts(match);
  const title = (match.sport === "football" || match.sport === "squash") && match.opponent ? `vs ${match.opponent}` : activityTitle(match) || sportNames[match.sport];
  const meta = [friendlyDate(match.date), ...parts.meta.filter(m => m !== title)].filter(Boolean).join(" · ");
  const strip = match.sport === "golf" && match.golfKind !== "practice" ? golfStripHtml(match) : "";

  const card = document.createElement("button");
  card.type = "button";
  // A quick core or stretch is a slimmer card that leads with its minutes.
  const quick = match.sport === "gym" && gymQuickOnly(match.sets);
  card.className = `card feed-card${quick ? " feed-card--quick" : ""}`;
  card.dataset.sport = match.sport;
  card.innerHTML = `
    <span class="feed-card__row">
      ${quick ? `<span class="gym-quick__min num">${gymQuickMinutes(match.sets[0].block)}<small>min</small></span>` : feedIconHtml(match)}
      <span class="feed-card__body">
        <span class="feed-card__title">${escapeHtml(title)}</span>
        <span class="feed-card__meta">${escapeHtml(meta)}</span>
        ${parts.chips.length ? `<span class="feed-chips">${parts.chips.map(c => `<span class="feed-chip">${escapeHtml(c)}</span>`).join("")}</span>` : ""}
      </span>
      ${parts.result || parts.sub ? `<span class="feed-card__result">${parts.result}${parts.sub}</span>` : ""}
    </span>
    ${strip}
    <span class="plan-tick" data-plan-tick="${match.id}" hidden></span>
    <span class="likes-line" data-likes-for="${match.id}" hidden></span>
  `;
  card.addEventListener("click", () => {
    currentDetailMatchId = match.id;
    renderMatchDetailScreen();
  });
  into.appendChild(card);
}

// Unfinished round / practice / gym session, as Resume cards at the top of
// the feed. A draft that won't parse is skipped rather than breaking the feed.
function readDraft(key) {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch (err) { console.error("Unreadable draft:", key, err); return null; }
}

function renderInProgressCards() {
  let html = (currentView === "all" || currentView === "golf") ? pendingScorecardCardHtml() : "";

  const golfSaved = readDraft("inProgressGolfRound");
  if (golfSaved && (currentView === "all" || currentView === "golf")) {
    const round = golfSaved;
    html += `
      <div class="card" data-sport="golf" data-resume="golf" style="cursor:pointer;">
        <div class="card-head">
          <div>
            <p class="eyebrow">Golf · ${escapeHtml(round.courseName || "In progress")}</p>
            <p class="card-meta">Hole ${round.holeIndex + 1} of ${round.numHoles}</p>
          </div>
          <div class="resume-actions">
            <button type="button" class="chip" data-discard="golf">Discard</button>
            <span class="chip" aria-pressed="true">Resume</span>
          </div>
        </div>
      </div>
    `;
  }

  const practiceSaved = readDraft("inProgressGolfPractice");
  if (practiceSaved && (currentView === "all" || currentView === "golf")) {
    const p = practiceSaved;
    const balls = practiceTotalBalls(p);
    html += `
      <div class="card" data-sport="golf" data-resume="golf-practice" style="cursor:pointer;">
        <div class="card-head">
          <div>
            <p class="eyebrow">Golf practice · ${escapeHtml(golfPracticeTitle(p))}</p>
            <p class="card-meta">${balls ? `${balls} balls so far` : `${p.clubs.length} club${p.clubs.length === 1 ? "" : "s"} added`}</p>
          </div>
          <div class="resume-actions">
            <button type="button" class="chip" data-discard="golf-practice">Discard</button>
            <span class="chip" aria-pressed="true">Resume</span>
          </div>
        </div>
      </div>
    `;
  }

  const gymSaved = readDraft("inProgressGymSession");
  if (gymSaved && (currentView === "all" || currentView === "gym")) {
    const session = gymSaved;
    html += `
      <div class="card" data-sport="gym" data-resume="gym" style="cursor:pointer;">
        <div class="card-head">
          <div>
            <p class="eyebrow">Gym · ${escapeHtml(gymSessionTitle(session))}</p>
            <p class="card-meta">${escapeHtml(gymCountText(session.sets.filter(s => !s.todo)))} logged</p>
          </div>
          <div class="resume-actions">
            <button type="button" class="chip" data-discard="gym">Discard</button>
            <span class="chip" aria-pressed="true">Resume</span>
          </div>
        </div>
      </div>
    `;
  }

  return html;
}


function renderList(list) {
  const sorted = [...list].sort((a, b) => new Date(b.date) - new Date(a.date));
  const inProgressHtml = renderInProgressCards();
  matchList.innerHTML = inProgressHtml;

  if (list.length === 0) {
    if (!inProgressHtml) {
      matchList.innerHTML = `<p class="empty-state">No activities yet.</p>`;
    }
    return;
  }
  // Grouped by month, newest first. Only the first few months are drawn;
  // "Show older" adds more, so a long history isn't one endless scroll.
  const groups = [];
  sorted.forEach(m => {
    const key = (m.date || "").slice(0, 7) || "undated";
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(m);
    else groups.push({ key, items: [m] });
  });
  const visibleKey = `${currentView}`;
  if (feedMonthsShown.view !== visibleKey) feedMonthsShown = { view: visibleKey, count: FEED_MONTHS_STEP };
  // Always show at least ~10 activities, even if the latest months are quiet.
  let shown = 0, cards = 0;
  while (shown < groups.length && (shown < feedMonthsShown.count || cards < 10)) cards += groups[shown++].items.length;

  groups.slice(0, shown).forEach(group => {
    const head = document.createElement("p");
    head.className = "month-head";
    head.innerHTML = `${group.key === "undated" ? "No date" : monthHeading(group.key)} <span class="num">${group.items.length}</span>`;
    matchList.appendChild(head);
    // One malformed row (e.g. a match whose detail row never saved) used to throw
    // here and silently stop every older match from rendering. Skip just that one.
    group.items.forEach((match) => {
      try {
        renderMatch(match);
      } catch (err) {
        console.error("Skipped a match that failed to render:", match, err);
      }
    });
  });

  if (shown < groups.length) {
    const remaining = groups.slice(shown).reduce((s, g) => s + g.items.length, 0);
    const more = document.createElement("button");
    more.type = "button";
    more.className = "btn btn--ghost show-older";
    more.textContent = `Show older · ${remaining} more`;
    more.addEventListener("click", () => {
      feedMonthsShown.count = shown + FEED_MONTHS_STEP;
      const y = window.scrollY;
      renderView();
      window.scrollTo(0, y); // stay where you were; the older months appear below
    });
    matchList.appendChild(more);
  }
  // Beers from followers arrive separately and are painted onto the cards.
  refreshOwnLikes();
}

const FEED_MONTHS_STEP = 3;
let feedMonthsShown = { view: null, count: FEED_MONTHS_STEP };

function monthHeading(key) {
  const d = new Date(key + "-01T00:00");
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-GB", { month: "long", ...(sameYear ? {} : { year: "numeric" }) });
}

function renderMatchDetailScreen() {
  const match = matches.find(m => m.id === currentDetailMatchId);
  if (!match) { renderView(); return; }

  const fields = fieldsForMatch(match);
  const summaryFields = fields.filter(f => f.summary);

  const statBlocks = summaryFields.map(f => `
    <div>
      <span class="stat-value num">${escapeHtml(match[f.key])}</span>
      <p class="label">${f.label}</p>
    </div>
  `).join("");

  const golfBreakdown = match.sport === "golf" ? renderGolfDetailHtml(match) : "";
  const gymBreakdown = match.sport === "gym" ? renderGymDetailHtml(match)
    : match.sport === "squash" ? renderSquashDetailHtml(match) : "";
  const title = activityTitle(match);
  // Fields that aren't summary stats (notes, assists, position...), which the
  // feed card keeps behind "View details". Shown here in full.
  const extraRows = fields.filter(f => !f.summary && match[f.key] !== null && match[f.key] !== undefined && match[f.key] !== "")
    .map(f => `<li>${f.label}: ${escapeHtml(fieldDisplay(f, match))}</li>`).join("");
  const editNoun = isCardio(match.sport) ? CARDIO[match.sport].noun : match.golfKind === "practice" ? "session" : match.sport === "golf" ? "round" : match.sport === "gym" ? "session" : "match";
  const editButton = `
    <div class="detail-actions">
      <button type="button" id="detail-edit-btn" class="btn btn--ghost btn--sm">${match.sport === "gym" && match.sessionSeconds && !(match.sets || []).length ? "Add exercises" : `Edit ${editNoun}`}</button>
      ${match.sport === "gym" && (match.sets || []).length ? `<button type="button" id="detail-repeat-btn" class="btn btn--sm">Repeat session</button>` : ""}
      <button type="button" id="detail-delete-btn" class="btn btn--ghost btn--sm">Delete</button>
    </div>`;

  matchList.innerHTML = `
    <div class="card detail-card" data-sport="${match.sport}">
      <button type="button" id="detail-back-btn" class="btn btn--ghost btn--sm" style="margin-bottom:12px;">← Back</button>
      <p class="eyebrow">${sportNames[match.sport]}${title ? ` · ${escapeHtml(title)}` : ""}</p>
      <p class="card-meta">${escapeHtml(friendlyDate(match.date, { long: true }))}</p>
      <div class="stats" style="margin-top:12px;">${statBlocks}</div>
      ${extraRows ? `<ul class="detail-list">${extraRows}</ul>` : ""}
      ${golfBreakdown}
      ${graCanOpen(match) ? `<button type="button" id="detail-analysis-btn" class="btn" style="margin-top:var(--s-4);">Round analysis</button>` : ""}
      ${gymBreakdown}
      <p class="plan-tick" data-plan-tick="${match.id}" hidden></p>
      ${garminDetailHtml(match)}
      ${editButton}
    </div>
  `;


  planPaintTicks();
  document.getElementById("detail-back-btn").addEventListener("click", () => {
    navBack(() => {
      currentDetailMatchId = null;
      renderView();
    });
  });
  recordNav();

  // editButton is "" for football/cricket, so this element often doesn't
  // exist — calling .addEventListener on the null threw a TypeError and
  // killed the rest of this render. Same unguarded-access class of bug as
  // the match.sets one from earlier.
  document.getElementById("detail-repeat-btn")?.addEventListener("click", () => {
    currentDetailMatchId = null;
    repeatGymSession(match);
  });

  document.getElementById("detail-analysis-btn")?.addEventListener("click", () => graOpen(match));

  document.getElementById("detail-edit-btn")?.addEventListener("click", () => {
    if (match.golfKind === "practice") {
      editGolfPractice(match);
    } else if (match.sport === "golf") {
      editGolfRound(match);
    } else if (match.sport === "gym") {
      editGymSession(match);
    } else {
      currentDetailMatchId = null;
      startEdit(match.id);
    }
  });

  document.getElementById("detail-delete-btn")?.addEventListener("click", async () => {
    const id = match.id;
    await deleteMatch(id); // asks to confirm; re-renders the feed if it deletes
    if (!matches.some(m => m.id === id)) {
      currentDetailMatchId = null;
      renderView();
    }
  });
}

// Draws the current tab, then records it in the back history (nav.js). The
// team view records itself, since it draws asynchronously.
// --- Add to home screen -----------------------------------------------------------
//
// The app is a PWA, so it installs from the browser rather than an app store.
// The Me tab has the steps for the phone you're on (and the others behind a
// "More devices" toggle); the feed shows a one-time tip until it's dismissed
// or the app is opened from the home screen. On Android/desktop Chrome the
// browser offers its own install prompt, which we keep for an Install button.

const INSTALL_TIP_KEY = "installTipDismissed";
let deferredInstallPrompt = null;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault(); // show our button instead of Chrome's mini-bar
  deferredInstallPrompt = event;
  refreshInstallUi();
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  refreshInstallUi();
});

function isInstalledApp() {
  return window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
}

function installPlatform() {
  const ua = navigator.userAgent || "";
  // iPadOS says it's a Mac, but Macs don't have touch screens.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(ua)) return "android";
  return "desktop";
}

const INSTALL_STEPS = {
  ios: {
    title: "iPhone or iPad",
    steps: [
      "Open <strong>myclubhouse.org</strong> in Safari.",
      "Tap the <strong>Share</strong> button (the square with an arrow). On newer iPhones it's in the <strong>⋯</strong> menu at the bottom.",
      "Scroll down and tap <strong>Add to Home Screen</strong>.",
      "If you see <strong>Open as Web App</strong>, leave it on. Then tap <strong>Add</strong>.",
      "Open The Clubhouse from your home screen and sign in once more. Use the <strong>8-digit code</strong> from the email: the link would open Safari instead."
    ]
  },
  android: {
    title: "Android",
    steps: [
      "Open <strong>myclubhouse.org</strong> in Chrome.",
      "Tap the <strong>⋮</strong> menu at the top right.",
      "Tap <strong>Add to Home screen</strong> (or <strong>Install app</strong>), then <strong>Install</strong>.",
      "Open The Clubhouse from your home screen or app drawer."
    ]
  },
  desktop: {
    title: "Computer",
    steps: [
      "Open <strong>myclubhouse.org</strong> in Chrome or Edge.",
      "Click the <strong>install</strong> icon at the right-hand end of the address bar (or open the browser menu and choose <strong>Install The Clubhouse</strong>).",
      "It opens in its own window and appears with your other apps."
    ]
  }
};

function installStepsListHtml(platform) {
  return `<ol class="install-steps">${INSTALL_STEPS[platform].steps.map(step => `<li>${step}</li>`).join("")}</ol>`;
}

// The Me tab card: this device's steps, then the rest folded away.
function installCardHtml() {
  if (isInstalledApp()) {
    return `
      <div class="card" id="install-card">
        <p class="label">Home screen app</p>
        <p class="tiny" style="font:var(--t-body);color:var(--muted);margin:4px 0 0;">You're using the installed app. ✓</p>
      </div>`;
  }
  const platform = installPlatform();
  const others = Object.keys(INSTALL_STEPS).filter(k => k !== platform);
  return `
    <div class="card" id="install-card">
      <p class="label">Add to your home screen</p>
      <p class="tiny" style="font:var(--t-body);color:var(--muted);margin:4px 0 0;">Opens full screen like any other app, with no browser bars, and is quicker to get to after a game.</p>
      ${deferredInstallPrompt ? `<button type="button" class="btn" data-install-now style="margin-top:12px;">Install the app</button>
        <p class="tiny" style="font:var(--t-body);color:var(--muted);margin:10px 0 0;">Or do it yourself:</p>` : ""}
      ${installStepsListHtml(platform)}
      <details class="install-more">
        <summary class="team-link team-link--small">Steps for other devices</summary>
        ${others.map(k => `<p class="label" style="margin-top:12px;">${INSTALL_STEPS[k].title}</p>${installStepsListHtml(k)}`).join("")}
      </details>
    </div>`;
}

// One-time tip at the top of your feed.
function installTipHtml() {
  if (isInstalledApp()) return "";
  try { if (localStorage.getItem(INSTALL_TIP_KEY)) return ""; } catch (_) { return ""; }
  return `
    <div class="card install-tip" id="install-tip" role="note">
      <div>
        <p class="install-tip__title">Put The Clubhouse on your home screen</p>
        <p class="tiny" style="font:var(--t-body);color:var(--muted);margin:2px 0 0;">It opens like an app, one tap after a game.</p>
      </div>
      <div class="install-tip__actions">
        <button type="button" class="btn btn--sm" data-install-show>${deferredInstallPrompt ? "Install" : "Show me how"}</button>
        <button type="button" class="btn btn--ghost btn--sm" data-install-dismiss aria-label="Hide this tip">Not now</button>
      </div>
    </div>`;
}

// Redraw whatever install UI is on screen (the browser's prompt can arrive
// after the page has drawn).
function refreshInstallUi() {
  const card = document.getElementById("install-card");
  if (card) card.outerHTML = installCardHtml();
  const tip = document.getElementById("install-tip");
  if (tip) tip.outerHTML = installTipHtml();
}

function dismissInstallTip() {
  try { localStorage.setItem(INSTALL_TIP_KEY, "1"); } catch (_) { /* blocked storage: it just shows again */ }
  document.getElementById("install-tip")?.remove();
}

async function runInstallPrompt() {
  const promptEvent = deferredInstallPrompt;
  if (!promptEvent) return false;
  deferredInstallPrompt = null; // a prompt can only be used once
  promptEvent.prompt();
  const { outcome } = await promptEvent.userChoice;
  if (outcome === "accepted") dismissInstallTip();
  refreshInstallUi();
  return true;
}

// One listener for all the install buttons, wherever they're drawn.
document.addEventListener("click", async (event) => {
  if (event.target.closest("[data-install-now]")) { await runInstallPrompt(); return; }
  if (event.target.closest("[data-install-dismiss]")) { dismissInstallTip(); return; }
  if (event.target.closest("[data-install-show]")) {
    if (await runInstallPrompt()) return;
    dismissInstallTip(); // they've seen it; the steps live on the Me tab from now on
    setMode("me");
    requestAnimationFrame(() => document.getElementById("install-card")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }
});

function renderView() {
  let result;
  try {
    result = renderViewInner();
  } catch (err) {
    // A tab that fails to draw must not leave the previous tab's content on
    // screen under this tab's header (it looked like the team view had moved
    // into the feed). Clear it and say so.
    console.error("Failed to draw this tab:", err);
    matchList.innerHTML = `<div class="card"><p class="empty-state" style="padding:8px;">Something went wrong showing this page. Try another tab, or pull to refresh.</p></div>`;
  }
  if (currentMode !== "teams" && typeof recordNav === "function") recordNav();
  return result;
}

function renderViewInner() {
  form.style.display = "none";
  setAppHeaderHidden(false); // the team view hides it while open
  calSyncControls();
  paintMeButton();

  if (currentMode === "goals") {
    goalsRender();
    return;
  }
  if (currentMode === "insights") {
    renderInsights();
    return;
  }
  if (currentMode === "teams") {
    viewLabel.textContent = "Teams";
    viewTitle.textContent = "Your teams";
    if (currentTeamId && userTeams.some(t => t.id === currentTeamId)) return renderTeamDetail();
    renderTeamsScreen();
    return;
  }
  if (currentMode === "me") {
    if (meSubView === "people") { renderPeopleScreen(); return; }
    viewLabel.textContent = "Me";
    viewTitle.textContent = getAppMode() === "team" ? "Your settings" : "Your sports";
    renderProfileScreen();
    return;
}

  if (feedScope === "following") {
    viewLabel.textContent = currentView === "all" ? "All sports" : sportNames[currentView];
    viewTitle.textContent = "Following";
    renderFollowingFeed();
    return;
  }

  if (calIsOn()) {
    viewLabel.textContent = calTeam()?.name || (currentView === "all" ? "All sports" : sportNames[currentView]);
    viewTitle.textContent = "Your calendar";
    renderCalendar();
    return;
  }

  // currentMode === "feed"
  if (currentView === "all") {
    viewLabel.textContent = "All sports";
    viewTitle.textContent = "Your feed";
    renderList(matches);
  } else {
    viewLabel.textContent = sportNames[currentView];
    viewTitle.textContent = "Your feed";
    renderList(matches.filter(m => m.sport === currentView));
  }
  matchList.insertAdjacentHTML("afterbegin", installTipHtml());
  planEnsure(); // ticks off planned sessions, and says so on their cards
}

function setMode(mode) {
  // A tab hidden by "Use The Clubhouse for" (an old link, a saved place)
  // lands on the person's home tab instead.
  if (!modeAllowed(mode)) mode = homeMode();
  setModeChrome(mode);
  return renderView();
}

// --- "Use The Clubhouse for": me, my teams, or both --------------------------
//
// Someone who only plays for a team doesn't need the personal feed, goals,
// stats or the Log button; someone who only logs their own sport doesn't need
// Teams. Kept on the profile (profiles.app_mode) so it follows them, and
// cached on the device so the tab bar is right before the profile loads.

const APP_MODE_KEY = "appMode";
function getAppMode() {
  let m = userProfile?.app_mode;
  if (!m) { try { m = localStorage.getItem(APP_MODE_KEY); } catch (_) { /* no storage: default */ } }
  return m === "individual" || m === "team" ? m : "both";
}
function modeAllowed(mode, appMode = getAppMode()) {
  if (appMode === "team") return mode === "teams" || mode === "me";
  if (appMode === "individual") return mode !== "teams";
  return true;
}
function homeMode() {
  return getAppMode() === "team" ? "teams" : "feed";
}
// --- The profile button --------------------------------------------------------
//
// With everything on, the bar is Feed, Goals, Log, Stats, Teams, and Me is
// opened from the round button at the top of every main screen. "Just me" and
// "Just my teams" have room for a Me tab, so they keep it.

const meHasTab = (appMode = getAppMode()) => appMode !== "both";
let meReturnMode = null; // the tab Done goes back to

function meButtonHtml() {
  if (meHasTab()) return "";
  const initial = [...String(userProfile?.display_name || "").trim()][0];
  const face = initial ? escapeHtml(initial.toUpperCase())
    : `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.500-4 4.500-6 8-6s6.500 2 8 6"/></svg>`;
  return `<button type="button" class="me-btn" data-open-me aria-label="Your profile and settings">${face}</button>`;
}

function paintMeButton() {
  const onMe = currentMode === "me" && !meHasTab();
  // People has its own Back, to Me.
  document.getElementById("me-slot").innerHTML = !onMe ? meButtonHtml()
    : meSubView ? "" : `<button type="button" class="chip me-done" data-close-me>Done</button>`;
}

// One listener for both headers that carry the button (this one and a team's).
document.addEventListener("click", (event) => {
  const open = event.target.closest("[data-open-me]");
  if (!open && !event.target.closest("[data-close-me]")) return;
  if (editingId !== null) return;
  meSubView = null;
  currentDetailMatchId = null;
  setMode(open ? "me" : meReturnMode || homeMode());
  window.scrollTo(0, 0);
});

function applyAppMode() {
  const m = getAppMode();
  document.documentElement.dataset.appMode = m;
  // In "Just my teams" the bar becomes the team's own sections (Home, Results,
  // Squad, Stats) instead of a lone Teams tab: the team IS the app for these
  // people, so its sections sit under their thumb rather than in a second row
  // of tabs at the top.
  document.querySelectorAll("#tab-bar [data-mode]").forEach(tab => {
    const section = !!tab.dataset.teamSection;
    const swapped = m === "team" ? tab.dataset.mode === "teams" && !section : section;
    // Me lives behind the profile button, unless Teams has left a gap to fill.
    const behindButton = tab.dataset.mode === "me" && !meHasTab(m);
    tab.hidden = !modeAllowed(tab.dataset.mode, m) || swapped || behindButton;
  });
  if (m !== "team") { tabBar.removeAttribute("style"); delete tabBar.dataset.sport; }
  addMatchBtn.hidden = m === "team";
}
async function setAppMode(m) {
  try { localStorage.setItem(APP_MODE_KEY, m); } catch (_) { /* fine: the profile has it */ }
  if (userProfile) userProfile.app_mode = m;
  applyAppMode();
  const userId = await ensureSignedIn();
  if (!userId) return;
  const { error } = await supabaseClient.from("profiles").update({ app_mode: m }).eq("id", userId);
  // Most likely the column's migration hasn't been run: it still works on this device.
  if (error) console.error("Failed to save app mode:", error);
}
applyAppMode();

// The tab bar and feed controls for a tab, without drawing it.
function setModeChrome(mode) {
  if (mode === "me" && currentMode !== "me") meReturnMode = currentMode;
  currentMode = mode;
  document.querySelectorAll(".tabs a").forEach(link => {
    // Team sections are marked by paintTeamView, which knows the open tab.
    if (link.dataset.mode === mode && !link.dataset.teamSection) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  sportRail.style.display = mode === "feed" ? "flex" : "none";
  feedScopeEl.style.display = mode === "feed" ? "" : "none";
}

function setView(view) {
  currentView = view;
  calState.teamId = null; // a sport replaces the calendar's team filter
  railMoreOpen = false;
  renderView(); // redraws the rail too (calSyncControls)
}

function resumeInProgress(sport) {
  if (sport === "golf") {
    const saved = localStorage.getItem("inProgressGolfRound");
    if (!saved) return;
    golfRound = JSON.parse(saved);
    setView("golf");
    openScreen("Resume round");
    renderHoleStep();
  } else if (sport === "golf-practice") {
    setView("golf");
    resumeGolfPractice();
  } else if (sport === "gym") {
    const saved = localStorage.getItem("inProgressGymSession");
    if (!saved) return;
    gymSession = JSON.parse(saved);
    setView("gym");
    openScreen("Resume session");
    renderGymSets();
  }
}

matchList.addEventListener("click", (event) => {
  // Discard sits inside the Resume card, so it's checked first.
  const discard = event.target.closest("[data-discard]");
  if (discard) {
    const draft = {
      golf: ["this unfinished round? The scores entered so far will be lost.", clearRoundProgress],
      "golf-practice": ["this unfinished practice? What you've entered so far will be lost.", clearPracticeProgress],
      gym: ["this unfinished session? The sets logged so far will be lost.", clearSessionProgress]
    }[discard.dataset.discard];
    if (draft && confirm(`Delete ${draft[0]}`)) {
      draft[1]();
      renderView();
    }
    return;
  }
  const resumeCard = event.target.closest("[data-resume]");
  if (!resumeCard) return;
  resumeInProgress(resumeCard.dataset.resume);
});

// --- Log panel -------------------------------------------------------------
// "+" used to drop a sport picker underneath the whole feed, so on a long feed
// you had to scroll to the bottom to find it. It now slides up over the feed.
const logSheet = document.getElementById("log-sheet");
let logSheetReturnFocus = null;

function openLogSheet() {
  const favourites = favouriteSports();
  // Favourites first, in your order.
  const rank = (id) => (favourites.includes(id) ? favourites.indexOf(id) : favourites.length);
  const sports = [...SPORTS].sort((a, b) => rank(a.id) - rank(b.id));

  logSheet.querySelector(".sheet__body").innerHTML = `
    <p class="label">What did you do?</p>
    <div class="sheet-sports">
      ${sports.map(s => `<button type="button" class="sheet-sport" data-sheet-sport="${s.id}" data-sport="${s.id}">
        <span aria-hidden="true">${s.icon}</span>${s.name}</button>`).join("")}
    </div>
    <p class="label" style="margin-top:18px;">Training</p>
    <div class="sheet-list">
      <button type="button" class="sheet-row" data-sheet-practice="golf" data-sport="golf">
        <span class="sheet-row__icon" aria-hidden="true">⛳</span>
        <span class="sheet-row__main"><span class="sheet-row__title">Golf practice</span>
        <span class="label">Range, short game, putting, sim</span></span>
        <span class="chip" aria-hidden="true">Log</span>
      </button>
    </div>`;
  logSheetReturnFocus = document.activeElement;
  logSheet.hidden = false;
  requestAnimationFrame(() => logSheet.classList.add("is-open"));
  logSheet.querySelector(".sheet-sport, .sheet-row")?.focus();
}

function closeLogSheet() {
  if (logSheet.hidden) return;
  logSheet.classList.remove("is-open");
  logSheet.hidden = true;
  logSheetReturnFocus?.focus?.();
}

logSheet.addEventListener("click", (event) => {
  if (event.target.closest("[data-close-sheet]")) { closeLogSheet(); return; }
  const sport = event.target.closest("[data-sheet-sport]");
  if (sport) {
    closeLogSheet();
    setView(sport.dataset.sheetSport);
    openSportForm(sport.dataset.sheetSport);
    return;
  }
  if (event.target.closest("[data-sheet-practice]")) {
    closeLogSheet();
    setView("golf");
    openGolfPractice();
    return;
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !logSheet.hidden) closeLogSheet();
});

function startEdit(id) {
  const match = matches.find(m => m.id === id);
  if (!match) return;
  setView(match.sport);

  // Football, golf and gym each have their own form builder AND their own
  // save path — the generic submit handler below explicitly bails out for
  // football/gym, and can't write golf holes. Routing them through buildForm
  // rendered a "Save Changes" button that nothing was listening for, so the
  // click silently did nothing. These three track their own editing state
  // (existingMatch closure / golfRound.editingMatchId / gymSession.editingMatchId),
  // so editingId stays null for them, same as the detail-view edit button.
  if (match.sport === "football") { buildFootballForm(match); return; }
  if (match.golfKind === "practice") { editGolfPractice(match); return; }
  if (match.sport === "golf") { editGolfRound(match); return; }
  if (match.sport === "gym") { editGymSession(match); return; }
  if (match.sport === "squash") { buildSquashForm(match); return; }
  if (isCardio(match.sport)) { buildCardioForm(match.sport, match); return; }

  editingId = id;
  buildForm(match.sport, match);
  form.style.display = "flex";
}

async function deleteMatch(id) {
  const match = matches.find(m => m.id === id);
  const label = activityTitle(match) || "this activity";
  const confirmed = confirm(`Delete ${label}? This can't be undone.`);
  if (!confirmed) return;

  const { error } = await supabaseClient.from("matches").delete().eq("id", id);
  if (error) {
    console.error("Failed to delete match:", error);
    alert("Something went wrong deleting this activity — check the console.");
    return;
  }

  matches = await loadMatchesFromSupabase();
  renderView();
}

const sportRail = document.getElementById("sport-rail");
const feedScopeEl = document.getElementById("feed-scope");
feedScopeEl.addEventListener("click", (event) => {
  const chip = event.target.closest("[data-feed-scope]");
  if (chip) setFeedScope(chip.dataset.feedScope);
});

tabBar.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-mode]");
  if (!link) return;
  event.preventDefault();
  if (editingId !== null) return;
  // A tab tap always lands on that tab's main screen; "Find people" buttons
  // set meSubView themselves before switching.
  meSubView = null;
  currentDetailMatchId = null;
  if (link.dataset.teamSection) {
    if (!currentTeamId) currentTeamId = navPreferredTeamId();
    teamTab = link.dataset.teamSection;
    teamTabRequested = teamTab; // survives the reset when a team first opens
    teamPage = null;
    window.scrollTo(0, 0);
  } else if (link.dataset.mode === "teams") {
    if (currentMode === "teams" && currentTeamId) {
      // Tapping Teams while in a team goes back to its Overview.
      teamTab = "overview";
      teamPage = null;
    } else if (!currentTeamId) {
      // Straight into the team you used last (or your only team), not the list.
      currentTeamId = navPreferredTeamId();
    }
  }
  setMode(link.dataset.mode);
});

sportRail.addEventListener("click", (event) => {
  const chip = event.target.closest(".chip");
  if (!chip) return;
  if (editingId !== null) return;
  if ("railMore" in chip.dataset) {
    railMoreOpen = !railMoreOpen;
    calSyncControls();
    const more = sportRail.querySelector("[data-rail-more]");
    more.focus({ preventScroll: true });
    // Bring the sports that just appeared into view.
    sportRail.scrollTo({ left: railMoreOpen ? sportRail.scrollWidth : 0, behavior: "smooth" });
    return;
  }
  if (chip.dataset.teamFilter) calPickTeam(chip.dataset.teamFilter);
  else setView(chip.dataset.sportFilter);
});

addMatchBtn.addEventListener("click", () => {
  const isOpen = form.style.display === "flex";
if (isOpen) {
  closeEntryScreen();
  return;
}

  if (currentMode !== "feed") setMode("feed");
  // Logging something is about your own feed: show it, so the saved activity
  // appears where you'd expect instead of behind the Following view.
  if (feedScope !== "mine") setFeedScope("mine");

  if (currentView === "all") {
    openLogSheet();
  } else {
    openSportForm(currentView);
  }
});

form.addEventListener("submit", async function (event) {
  event.preventDefault();

  if (currentView === "gym") return;
  if (currentView === "football") return;
  if (currentView === "squash") return; // squash.js has its own submit
  if (isCardio(currentView)) return;    // and so does cardio.js

  const sport = currentView;
  const fields = getFieldsForSport(sport);
  // Impossible values (a future date, 12 wickets) are pointed out, not saved.
  // Summary fields (the ones on the card) are required, as before.
  const ruleFor = (f) => {
    const key = f.key === "date" ? "date" : f.key === "matchRating" ? "rating" : f.key;
    const base = VALIDATION_RULES[key] || {};
    return { ...base, label: base.label || f.label, ...(f.summary ? { required: true } : {}) };
  };
  if (!validateFields(fields.filter(f => f.type !== "select-chips").map(f => ({ id: f.key, rule: ruleFor(f) })))) return;
  const values = {};
  fields.forEach(field => {
    const inputEl = document.getElementById(field.key);
    values[field.key] = field.type === "number" ? Number(inputEl.value) : inputEl.value;
  });

  const userId = await ensureSignedIn();
  if (!userId) {
    alert("Couldn't verify your session — try refreshing and saving again.");
    return;
  }

  if (editingId !== null) {
    const { error: matchError } = await supabaseClient
      .from("matches")
      .update({ date: values.date, match_rating: values.matchRating, notes: values.notes || null })
      .eq("id", editingId);

    if (matchError) {
      console.error("Failed to update match:", matchError);
      alert("Something went wrong updating this activity — check the console.");
      return;
    }

    const { error: detailError } = await supabaseClient
      .from(`${sport}_details`)
      .update(buildDetailPayload(sport, values))
      .eq("match_id", editingId);

    if (detailError) console.error("Failed to update match details:", detailError);
    editingId = null;

  } else {
    const { data: matchRow, error: matchError } = await supabaseClient
      .from("matches")
      .insert({ user_id: userId, sport, date: values.date, match_rating: values.matchRating, notes: values.notes || null })
      .select()
      .single();

    if (matchError) {
      console.error("Failed to save match:", matchError);
      alert("Something went wrong saving this activity — check the console.");
      return;
    }

    const { error: detailError } = await supabaseClient
      .from(`${sport}_details`)
      .insert({ match_id: matchRow.id, ...buildDetailPayload(sport, values) });

    if (detailError) console.error("Failed to save match details:", detailError);
  }

  matches = await loadMatchesFromSupabase();
  renderView();
  form.reset();
  form.style.display = "none";
});

// `teamId`: a team just joined during first-run setup, opened instead of
// the usual start place.
async function showApp({ teamId = null } = {}) {
  const wasSharing = planSShowing(); // starting again puts away whatever is open
  document.getElementById("auth-screen").style.display = "none";
  document.getElementById("onboarding-screen").style.display = "none";
  document.querySelector(".app").style.display = "block";
  matches = await loadMatchesFromSupabase();
  userTeams = await loadUserTeams();
  await loadFollows();
  // Otherwise opens on the place chosen under Me → "Open the app on".
  await navStart(teamId ? { mode: "teams", teamId, tab: "overview" } : null);
  planSArrive(wasSharing).catch(err => console.error("Opening a shared plan threw:", err));
  garminLoadLink(); // in the background: only the card on Me needs it
}

async function handleSignedIn(userId) {
  planSHide();
  userProfile = await loadProfile(userId);
  if (userProfile?.app_mode) {
    try { localStorage.setItem(APP_MODE_KEY, userProfile.app_mode); } catch (_) { /* fine */ }
  }
  applyAppMode();
  if (!userProfile) {
    showOnboarding();
  } else if (!hasDisplayName(userProfile)) {
    showNamePrompt();
  } else {
    await showApp();
  }
}

supabaseClient.auth.onAuthStateChange((event, session) => {
  if (event === "SIGNED_IN" && session) handleSignedIn(session.user.id);
  if (event === "SIGNED_OUT") showAuthScreen();
});

async function init() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (session) {
    await handleSignedIn(session.user.id);
  } else if (!(await planSSignedOut())) {
    showAuthScreen();
  }
}
init();