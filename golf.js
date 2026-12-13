let golfRound = null;
// shape while in progress:
// { courseName, numHoles, playingHandicap, holes: [{par, strokes, putts, si}, ...], holeIndex,
//   match?: { format: "singles", players: [{ name, side: "opponent", playingHandicap, strokes: [per hole] }] } }

// --- Stableford ------------------------------------------------------------
// Shots received per hole: the playing handicap is spread across the holes
// in stroke-index order (SI 1 = hardest gets the first shot). Over n holes,
// every hole gets floor(PH / n) and the PH % n hardest get one more, which
// handles 9- and 18-hole rounds alike. A plus handicap (negative PH) gives
// shots back on the easiest holes instead.
function shotsReceived(holes, playingHandicap) {
  const n = holes.length;
  if (!n) return [];
  const order = holes.map((h, i) => ({ i, si: Number(h.si) })).sort((a, b) => a.si - b.si || a.i - b.i);
  const rank = new Array(n);
  order.forEach((o, r) => { rank[o.i] = r + 1; });
  const abs = Math.abs(playingHandicap), base = Math.floor(abs / n), extra = abs % n;
  return holes.map((_, i) => playingHandicap >= 0
    ? base + (rank[i] <= extra ? 1 : 0)
    : -(base + (rank[i] > n - extra ? 1 : 0)));
}

// Stableford: 2 points for a net par, one more per shot better, one fewer per
// shot worse, never below 0. Returns null when it can't be worked out: no
// playing handicap, a hole without par, or (with a non-zero handicap) a hole
// without a stroke index.
function stablefordFor(holes, playingHandicap) {
  if (playingHandicap === "" || playingHandicap === null || playingHandicap === undefined) return null;
  const ph = Math.round(Number(playingHandicap));
  if (!Number.isFinite(ph) || !holes.length) return null;
  if (holes.some(h => !Number(h.par))) return null;
  if (ph !== 0 && holes.some(h => !Number(h.si))) return null;
  const shots = ph === 0 ? holes.map(() => 0) : shotsReceived(holes, ph);
  const perHole = holes.map((h, i) => (Number(h.strokes) ? Math.max(0, 2 + Number(h.par) + shots[i] - Number(h.strokes)) : 0));
  return { shots, perHole, total: perHole.reduce((a, b) => a + b, 0) };
}

// --- Match play ------------------------------------------------------------
// A round can also be a match. Everyone's score is entered hole by hole (your
// own score is the round's usual one), and the app works out each hole with
// handicap shots, the running state ("2 UP") and how it finished ("3&2").
// Singles for now; the data (golf_details.match_format plus a row per other
// player in golf_match_players) already allows the team formats.

const MATCH_FORMATS = [
  { id: "singles", label: "Singles (1 v 1)" }
];

// Singles allowance (WHS): the higher handicap gets the whole difference,
// placed by stroke index like Stableford shots; the lower plays off scratch.
// Without both handicaps the match is played level. A hole's entry is null
// when shots are due but its SI isn't known yet.
function matchShots(holes, myPH, oppPH) {
  const zero = holes.map(() => 0);
  const mine = Number.isFinite(myPH) ? myPH : null, theirs = Number.isFinite(oppPH) ? oppPH : null;
  if (mine === null || theirs === null || mine === theirs) return { me: zero, opp: zero };
  const diff = Math.abs(theirs - mine);
  let given;
  if (holes.every(h => Number(h.si))) {
    given = shotsReceived(holes, diff);
  } else if (holes.length === 18) {
    // SIs typed in as the round goes: on a full card SI 1–18 ranks itself,
    // so each hole can be worked out on its own (a shot where SI <= the
    // difference, a second where SI <= difference - 18).
    given = holes.map(h => (Number(h.si) ? Math.floor(diff / 18) + (Number(h.si) <= diff % 18 ? 1 : 0) : null));
  } else {
    given = holes.map(() => null); // 9 holes: needs every SI to rank them
  }
  return theirs > mine ? { me: zero, opp: given } : { me: given, opp: zero };
}

// The whole match from your side: each hole's result (1 won, 0 halved, -1
// lost, null not played or after the match was decided), the lead, and the
// result once it's settled. Holes without both scores don't count yet.
function matchPlayState(holes, myPH, match) {
  const opp = match?.players?.find(p => p.side === "opponent");
  if (!opp) return null;
  const n = holes.length;
  const shots = matchShots(holes, myPH, opp.playingHandicap);
  // A played hole whose shots can't be placed is scored level, and flagged.
  let noSi = false;
  let lead = 0, thru = 0, decidedAt = null;
  const perHole = holes.map((h, i) => {
    const mine = Number(h.strokes), theirs = Number(opp.strokes?.[i]);
    if (decidedAt !== null || !mine || !theirs) return null;
    if (shots.me[i] === null || shots.opp[i] === null) noSi = true;
    const r = Math.sign((theirs - (shots.opp[i] || 0)) - (mine - (shots.me[i] || 0)));
    lead += r;
    thru = i + 1;
    // More holes up than are left to play: it's over.
    if (Math.abs(lead) > n - thru) decidedAt = thru;
    return r;
  });
  const remaining = n - thru;
  const allIn = perHole.every((r, i) => r !== null || (decidedAt !== null && i >= decidedAt));
  const finished = decidedAt !== null || (allIn && thru === n);
  const up = Math.abs(lead);
  return {
    opponent: opp, perHole, shots, noSi, lead, thru, remaining, finished,
    dormie: !finished && up > 0 && up === remaining,
    result: finished ? (lead > 0 ? "won" : lead < 0 ? "lost" : "halved") : null,
    margin: finished ? (lead === 0 ? "AS" : remaining ? `${up}&${remaining}` : `${up} up`) : null
  };
}

// "2 UP", "1 DOWN", "All square": the running state from your side.
function matchStateText(st) {
  if (!st.thru) return "Not started";
  const up = Math.abs(st.lead);
  return st.lead === 0 ? "All square" : `${up} ${st.lead > 0 ? "UP" : "DOWN"}`;
}

// "Won 3&2 v Dave", "Halved v Dave", "Lost 1 up v Dave".
function matchResultText(result, margin, name) {
  const v = name ? ` v ${name}` : "";
  if (result === "won") return `Won ${margin}${v}`;
  if (result === "lost") return `Lost ${margin}${v}`;
  if (result === "halved") return `Halved${v}`;
  return "";
}

// Names (and the handicap they last played off) from earlier matches, to
// suggest when typing an opponent.
function pastMatchOpponents() {
  const byName = new Map();
  matches
    .filter(m => m.sport === "golf" && m.golfMatch)
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
    .forEach(m => m.golfMatch.players.forEach(p => {
      if (p.side === "opponent" && p.name) byName.set(p.name.toLowerCase(), { name: p.name, playingHandicap: p.playingHandicap });
    }));
  return [...byName.values()];
}

// The playing handicap used last time, to pre-fill the next round. "" if none.
function lastPlayingHandicap() {
  const last = matches
    .filter(m => m.sport === "golf" && Number.isFinite(m.playingHandicap))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))[0];
  return last ? last.playingHandicap : "";
}

function readHandicapInput(id) {
  const raw = document.getElementById(id)?.value.trim() ?? "";
  if (raw === "") return "";
  const n = Math.round(Number(raw.replace(/^\+/, "-")));   // "+2" means a plus handicap
  return Number.isFinite(n) && n >= -10 && n <= 54 ? n : "";
}
const handicapLabel = (ph) => (ph === "" || ph === null || ph === undefined ? "" : ph < 0 ? `+${-ph}` : `${ph}`);

async function getCourseProfile(courseName) {
  const userId = await ensureSignedIn();
  if (!userId) return null;

  const { data, error } = await supabaseClient
    .from("courses")
    .select("par_per_hole, stroke_index_per_hole")
    .eq("user_id", userId)
    .eq("course_name", courseName)
    .maybeSingle();

  if (error) {
    console.error("Failed to look up course:", error);
    return null;
  }
  return data ? { parPerHole: data.par_per_hole || [], strokeIndexPerHole: data.stroke_index_per_hole || [] } : null;
}

async function saveCourseProfile(courseName, parPerHole, strokeIndexPerHole = null) {
  const userId = await ensureSignedIn();
  if (!userId) return;

  const { error } = await supabaseClient
    .from("courses")
    .upsert(
      {
        user_id: userId, course_name: courseName, par_per_hole: parPerHole,
        // Only overwrite the saved SI when this round has a full, valid set.
        ...(strokeIndexPerHole && strokeIndexPerHole.every(v => Number(v) >= 1 && Number(v) <= 18)
          ? { stroke_index_per_hole: strokeIndexPerHole.map(Number) } : {})
      },
      { onConflict: "user_id,course_name" }
    );

  if (error) console.error("Failed to save course profile:", error);
}

function buildGolfSetup() {
  pickedCourse = null;
  form.innerHTML = `
    <div class="field">
      <label class="label" for="course-search-input">Find your course</label>
      <div class="course-search">
        <input type="search" id="course-search-input" placeholder="e.g. Royal Blackheath" autocomplete="off" enterkeyhint="search">
        <button type="button" id="course-search-btn" class="btn btn--ghost btn--sm">Search</button>
      </div>
      <div id="course-search-results" class="course-results"></div>
    </div>
    <div class="field">
      <label class="label" for="golf-course-name">Course Name</label>
      <input type="text" id="golf-course-name" required>
    </div>
    <div class="field">
      <label class="label" for="golf-num-holes">Number of Holes</label>
      <input type="number" id="golf-num-holes" value="18" required>
    </div>
    <div class="field">
      <label class="label" for="golf-handicap">Playing handicap (optional, for Stableford)</label>
      <input type="text" inputmode="numeric" id="golf-handicap" value="${escapeHtml(handicapLabel(lastPlayingHandicap()))}" placeholder="e.g. 18, or +2">
    </div>
    <p class="label">Playing a match?</p>
    <div class="rail" id="golf-match-format" role="group" aria-label="Match" style="flex-wrap:wrap;margin-top:8px;">
      <button type="button" class="chip" data-match-format="" aria-pressed="true">No match</button>
      ${MATCH_FORMATS.map(f => `<button type="button" class="chip" data-match-format="${f.id}" aria-pressed="false">${f.label}</button>`).join("")}
    </div>
    <div id="golf-match-fields" hidden>
      <div class="field">
        <label class="label" for="golf-opp-name">Opponent</label>
        <input type="text" id="golf-opp-name" maxlength="60" list="golf-opp-names" autocomplete="off" placeholder="Their name">
        <datalist id="golf-opp-names">${pastMatchOpponents().map(o => `<option value="${escapeHtml(o.name)}"></option>`).join("")}</datalist>
      </div>
      <div class="field">
        <label class="label" for="golf-opp-handicap">Their playing handicap (for shots)</label>
        <input type="text" inputmode="numeric" id="golf-opp-handicap" placeholder="e.g. 12, or +1">
      </div>
    </div>
    <button type="button" id="golf-start-btn" class="btn">Start Round</button>
    <button type="button" id="golf-camera-btn" class="btn btn--ghost" style="margin-top:8px;">📷 Take Scorecard Photo</button>
    <button type="button" id="golf-upload-btn" class="btn btn--ghost" style="margin-top:8px;">🖼️ Choose from Library</button>
    <input type="file" id="golf-scorecard-camera" accept="image/*" capture="environment" style="display:none">
    <input type="file" id="golf-scorecard-input" accept="image/*" style="display:none">
  `;
  document.getElementById("golf-start-btn").addEventListener("click", startGolfRound);
  wireCourseSearch();
  wireMatchSetup();

  document.getElementById("golf-camera-btn").addEventListener("click", () => {
    document.getElementById("golf-scorecard-camera").click();
  });
  document.getElementById("golf-scorecard-camera").addEventListener("change", (e) => {
    if (e.target.files[0]) handleScorecardUpload(e.target.files[0]);
  });

  document.getElementById("golf-upload-btn").addEventListener("click", () => {
    document.getElementById("golf-scorecard-input").click();
  });
  document.getElementById("golf-scorecard-input").addEventListener("change", (e) => {
    if (e.target.files[0]) handleScorecardUpload(e.target.files[0]);
  });
}

function wireMatchSetup() {
  const rail = document.getElementById("golf-match-format");
  rail.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-match-format]");
    if (!chip) return;
    rail.querySelectorAll("[data-match-format]").forEach(c => c.setAttribute("aria-pressed", String(c === chip)));
    const on = !!chip.dataset.matchFormat;
    document.getElementById("golf-match-fields").hidden = !on;
    if (on) document.getElementById("golf-opp-name").focus();
  });
  // Someone you've played before: bring back the handicap they played off.
  document.getElementById("golf-opp-name").addEventListener("change", (event) => {
    const hcp = document.getElementById("golf-opp-handicap");
    const known = pastMatchOpponents().find(o => o.name.toLowerCase() === event.target.value.trim().toLowerCase());
    if (known && !hcp.value) hcp.value = handicapLabel(known.playingHandicap);
  });
}

// The match picked on the setup screen, or null. "missing" when a match was
// picked but the opponent's name is still empty.
function readMatchSetup() {
  const format = document.querySelector("#golf-match-format [aria-pressed='true']")?.dataset.matchFormat;
  if (!format) return null;
  const name = document.getElementById("golf-opp-name").value.trim();
  if (!name) return "missing";
  return { format, players: [{ name, side: "opponent", playingHandicap: readHandicapInput("golf-opp-handicap"), strokes: [] }] };
}

// --- Course search ------------------------------------------------------------
// Find the course and tee before the round, so par, stroke index and yards
// fill in by themselves. Goes through the golf-courses Edge Function, which
// keeps the GolfCourseAPI key and caches answers (the free plan allows 35
// requests a day). Typing the course in by hand still works as before.
let pickedCourse = null; // { id, name, tee: { label, rating, slope, holes: [{ par, si, yards }] } }

async function golfCoursesCall(body) {
  const { data, error } = await supabaseClient.functions.invoke("golf-courses", { body });
  if (error) {
    // The function's own message (e.g. today's limit reached) is in the response.
    let message = "Course search isn't working right now. Type the course in instead.";
    try { message = (await error.context.json()).error || message; } catch (e) { /* keep the default */ }
    throw new Error(message);
  }
  return data;
}

function wireCourseSearch() {
  const input = document.getElementById("course-search-input");
  const box = document.getElementById("course-search-results");
  if (!input || !box) return;
  const nameOf = (c) => c.course && c.course !== c.club ? `${c.club} – ${c.course}` : c.club || c.course;

  const search = async () => {
    const q = input.value.trim();
    if (q.length < 3) { box.innerHTML = `<p class="tiny course-results__note">Type at least 3 letters.</p>`; return; }
    box.innerHTML = `<p class="tiny course-results__note">Searching…</p>`;
    try {
      const { results } = await golfCoursesCall({ action: "search", query: q });
      box.innerHTML = results.length
        ? results.map(c => `
            <button type="button" class="course-result" data-course-id="${escapeHtml(c.id)}">
              <span class="course-result__name">${escapeHtml(nameOf(c))}</span>
              ${c.place ? `<span class="tiny course-result__place">${escapeHtml(c.place)}</span>` : ""}
            </button>`).join("")
        : `<p class="tiny course-results__note">No courses found. Try the club's name, or type the course in below.</p>`;
    } catch (err) {
      box.innerHTML = `<p class="tiny course-results__note">${escapeHtml(err.message)}</p>`;
    }
  };
  document.getElementById("course-search-btn").addEventListener("click", search);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); search(); } });

  // The results box is redrawn as you go, so one delegated listener covers it.
  box.addEventListener("click", async (e) => {
    const result = e.target.closest("[data-course-id]");
    const teeBtn = e.target.closest("[data-tee]");
    if (result) {
      box.innerHTML = `<p class="tiny course-results__note">Loading the scorecard…</p>`;
      try {
        const { course } = await golfCoursesCall({ action: "course", id: result.dataset.courseId });
        if (!course.tees.length) {
          box.innerHTML = `<p class="tiny course-results__note">No scorecard for ${escapeHtml(nameOf(course))} yet. Type the course in below.</p>`;
          return;
        }
        pickedCourse = { id: course.id, name: nameOf(course), tees: course.tees, tee: null };
        box.innerHTML = `
          <p class="course-picked">${escapeHtml(pickedCourse.name)}</p>
          <p class="label">Which tees?</p>
          <div class="chips course-tees">
            ${course.tees.map((t, i) => `
              <button type="button" class="chip" data-tee="${i}" aria-pressed="false">
                ${escapeHtml(t.name)}${t.gender === "women" ? " (W)" : ""} · <span class="num">${t.yards ? `${Number(t.yards).toLocaleString("en-GB")} yds` : `par ${t.par}`}</span>
              </button>`).join("")}
          </div>`;
      } catch (err) {
        box.innerHTML = `<p class="tiny course-results__note">${escapeHtml(err.message)}</p>`;
      }
      return;
    }
    if (teeBtn && pickedCourse) {
      const t = pickedCourse.tees[Number(teeBtn.dataset.tee)];
      pickedCourse.tee = { label: t.gender === "women" ? `${t.name} (W)` : t.name, rating: t.rating, slope: t.slope, holes: t.holes };
      box.querySelectorAll("[data-tee]").forEach(b => b.setAttribute("aria-pressed", String(b === teeBtn)));
      document.getElementById("golf-course-name").value = pickedCourse.name;
      document.getElementById("golf-num-holes").value = t.holes.length;
    }
  });

  // Typing a different course name by hand drops the picked tee, so a typed
  // course never gets another course's par and SI.
  document.getElementById("golf-course-name").addEventListener("input", (e) => {
    if (pickedCourse && e.target.value.trim() !== pickedCourse.name) {
      pickedCourse = null;
      box.innerHTML = "";
    }
  });
}

// The tee columns for golf_details: only when the round came from course
// search, so editing an older or typed-in round leaves them as they were.
function teeColumns(round) {
  if (!round.tee) return {};
  return {
    course_api_id: round.tee.apiId || null,
    tee_name: round.tee.name || null,
    tee_yards: round.tee.yards || null,
    course_rating: round.tee.rating ?? null,
    slope_rating: round.tee.slope ?? null
  };
}

async function startGolfRound() {
  const courseName = document.getElementById("golf-course-name").value.trim();
  const numHoles = Number(document.getElementById("golf-num-holes").value);
  if (!courseName || !numHoles) return;

  const playingHandicap = readHandicapInput("golf-handicap");
  const match = readMatchSetup();
  if (match === "missing") {
    document.getElementById("golf-opp-name").focus();
    return;
  }
  // A tee picked from course search fills par, SI and yards hole by hole.
  // Otherwise the course's saved par and SI from earlier rounds, if any.
  const tee = pickedCourse?.tee || null;
  const profile = tee ? null : await getCourseProfile(courseName);
  const holes = [];
  for (let i = 0; i < numHoles; i++) {
    const t = tee?.holes[i];
    holes.push({
      par: t ? t.par ?? "" : profile && profile.parPerHole[i] ? profile.parPerHole[i] : "",
      si: t ? t.si ?? "" : profile && profile.strokeIndexPerHole[i] ? profile.strokeIndexPerHole[i] : "",
      yards: t?.yards ?? null,
      strokes: "",
      putts: ""
    });
  }

  golfRound = { courseName, numHoles, playingHandicap, holes, holeIndex: 0 };
  if (match) {
    match.players.forEach(p => { p.strokes = holes.map(() => null); });
    golfRound.match = match;
  }
  if (tee) {
    golfRound.tee = {
      apiId: pickedCourse.id, name: tee.label, rating: tee.rating, slope: tee.slope,
      // Yards for the holes actually played (front nine of an 18-hole tee, say).
      yards: holes.reduce((s, h) => s + (h.yards || 0), 0) || null
    };
  }
  saveRoundProgress();
  renderHoleStep();
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]); // strip the data: prefix
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// --- Scorecard photo: loading screen, and reading in the background ----------
// Reading a card takes 10-30 seconds. The result is kept on this device under
// SCORECARD_KEY, so someone can leave the loading screen (or the app) and come
// back to review it from a card at the top of the feed.
const SCORECARD_KEY = "pendingScorecard";
const SCORECARD_STALE_MS = 3 * 60 * 1000; // a read still "reading" after this was lost
let scorecardWatching = false;   // is the loading screen showing the read in flight?
let scorecardRequest = 0;        // id of the latest read, so an older one can't win
let scorecardInFlight = false;
let scorecardTicker = null;

function readPendingScorecard() {
  try { return JSON.parse(localStorage.getItem(SCORECARD_KEY)); } catch (e) { return null; }
}
function writePendingScorecard(value) {
  try {
    if (value) localStorage.setItem(SCORECARD_KEY, JSON.stringify(value));
    else localStorage.removeItem(SCORECARD_KEY);
  } catch (e) { /* storage full or blocked: the loading screen still works */ }
}
function clearPendingScorecard() { writePendingScorecard(null); }

function stopScorecardWatching() {
  scorecardWatching = false;
  clearInterval(scorecardTicker);
}

// A small copy of the photo for the loading screen and the feed card.
async function makeScorecardThumb(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 240 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.7);
  } catch (e) {
    return null;
  }
}

function refreshFeedIfVisible() {
  if (currentMode === "feed" && form.style.display !== "flex") renderView();
}

function showScorecardLoading() {
  const pending = readPendingScorecard();
  if (!pending) return;
  scorecardWatching = true;
  const steps = ["Finding the holes…", "Reading the scores…", "Checking par and stroke index…", "Nearly there…"];
  form.dataset.sport = "golf";
  form.innerHTML = `
    <div class="sc-loading" role="status" aria-live="polite">
      ${pending.thumb ? `<img class="sc-loading__photo" src="${pending.thumb}" alt="Your scorecard photo">` : ""}
      <div class="sc-loading__spinner" aria-hidden="true"></div>
      <p class="sc-loading__title">Reading your scorecard</p>
      <p class="sc-loading__step" id="sc-loading-step">${steps[0]}</p>
      <p class="sc-loading__time num" id="sc-loading-time"></p>
      <p class="sc-loading__note">This usually takes 10 to 30 seconds. You don't have to wait: it'll be at the top of your feed when it's ready.</p>
      <button type="button" id="sc-loading-leave" class="btn btn--ghost">Keep using the app</button>
    </div>`;
  const paint = () => {
    const secs = Math.floor((Date.now() - pending.startedAt) / 1000);
    const step = document.getElementById("sc-loading-step");
    const time = document.getElementById("sc-loading-time");
    if (!step || !time) return clearInterval(scorecardTicker);
    step.textContent = steps[Math.min(steps.length - 1, Math.floor(secs / 7))];
    time.textContent = `${secs}s`;
  };
  clearInterval(scorecardTicker);
  scorecardTicker = setInterval(paint, 1000);
  paint();
  document.getElementById("sc-loading-leave").addEventListener("click", () => {
    stopScorecardWatching();
    closeEntryScreen();
    refreshFeedIfVisible(); // closeScreen only un-hides the feed; draw the "reading" card
  });
}

async function handleScorecardUpload(file) {
  const id = ++scorecardRequest;
  const startedAt = Date.now();
  writePendingScorecard({ status: "reading", startedAt, thumb: null });
  showScorecardLoading();
  scorecardInFlight = true;

  // The thumbnail is made alongside the upload so it never delays the read.
  let thumb = null;
  makeScorecardThumb(file).then((t) => {
    thumb = t;
    if (!t || id !== scorecardRequest) return;
    const p = readPendingScorecard();
    if (p && p.status === "reading") writePendingScorecard({ ...p, thumb: t });
    if (scorecardWatching && !document.querySelector(".sc-loading__photo")) {
      document.querySelector(".sc-loading__spinner")
        ?.insertAdjacentHTML("beforebegin", `<img class="sc-loading__photo" src="${t}" alt="Your scorecard photo">`);
    }
  });

  let result;
  try {
    const imageBase64 = await fileToBase64(file);
    const { data, error } = await supabaseClient.functions.invoke("parse-scorecard", {
      body: { imageBase64, mediaType: file.type || "image/jpeg" }
    });
    if (error) console.error("Scorecard parse failed:", error);
    result = error ? { status: "failed", startedAt, thumb } : { status: "ready", startedAt, thumb, parsed: data };
  } catch (err) {
    console.error("Unexpected error during scorecard upload:", err);
    result = { status: "failed", startedAt, thumb };
  }
  scorecardInFlight = false;
  if (id !== scorecardRequest) return; // a newer photo has replaced this one
  writePendingScorecard(result);

  if (scorecardWatching) {
    stopScorecardWatching();
    if (result.status === "ready") {
      buildScorecardReview(result.parsed);
    } else {
      clearPendingScorecard();
      buildGolfSetup();
      form.insertAdjacentHTML("afterbegin", `<p class="sc-note" role="alert">Couldn't read that scorecard. Try a clearer, flatter photo, or enter the round hole by hole.</p>`);
    }
  } else {
    refreshFeedIfVisible();
  }
}

// The feed card for a scorecard read that's waiting, finished or failed.
function pendingScorecardCardHtml() {
  const p = readPendingScorecard();
  if (!p) return "";
  const lost = p.status === "reading" && (!scorecardInFlight || Date.now() - p.startedAt > SCORECARD_STALE_MS);
  const status = lost ? "lost" : p.status;
  const text = {
    reading: ["Reading your scorecard…", "Usually takes 10 to 30 seconds"],
    ready: ["Scorecard ready to review", escapeHtml(p.parsed?.courseName || "Check the scores, then save the round")],
    failed: ["Couldn't read that scorecard", "Try a clearer, flatter photo"],
    lost: ["Scorecard didn't finish reading", "The app closed while it was reading. Try again."]
  }[status];
  const actions = {
    reading: `<button type="button" class="chip" data-scorecard-action="watch">Watch</button>`,
    ready: `<button type="button" class="chip" aria-pressed="true" data-scorecard-action="review">Review</button>`,
    failed: `<button type="button" class="chip" data-scorecard-action="retry">Try again</button>`,
    lost: `<button type="button" class="chip" data-scorecard-action="retry">Try again</button>`
  }[status];
  return `
    <div class="card sc-pending" data-sport="golf" data-scorecard-status="${status}">
      <div class="sc-pending__row">
        ${p.thumb ? `<img class="sc-pending__thumb" src="${p.thumb}" alt="">` : `<span class="sc-pending__thumb sc-pending__thumb--empty" aria-hidden="true">⛳</span>`}
        <div class="sc-pending__main">
          <p class="eyebrow">Golf · ${text[0]}</p>
          <p class="card-meta">${text[1]}</p>
        </div>
      </div>
      <div class="sc-pending__actions">
        ${actions}
        ${status === "reading" ? "" : `<button type="button" class="chip" data-scorecard-action="dismiss">Dismiss</button>`}
      </div>
    </div>`;
}

document.getElementById("match-list").addEventListener("click", (event) => {
  const btn = event.target.closest("[data-scorecard-action]");
  if (!btn) return;
  const action = btn.dataset.scorecardAction;
  const p = readPendingScorecard();
  if (action === "dismiss") { clearPendingScorecard(); renderView(); return; }
  if (action === "retry") { clearPendingScorecard(); setView("golf"); openSportForm("golf"); return; }
  if (action === "watch" && p) { setView("golf"); openScreen("Log a round"); showScorecardLoading(); return; }
  if (action === "review" && p?.parsed) { setView("golf"); openScreen("Log a round"); buildScorecardReview(p.parsed); }
});


function getStrokeLabel(strokes, par) {
  if (!strokes || !par) return "";
  const diff = strokes - par;
  if (diff <= -2) return { text: "EAGLE", cls: "" };
  if (diff === -1) return { text: "BIRDIE", cls: "" };
  if (diff === 0) return { text: "PAR", cls: "" };
  if (diff === 1) return { text: `BOGEY · +${diff}`, cls: "delta--neg" };
  return { text: `+${diff}`, cls: "delta--neg" };
}

function renderHoleStep() {
  const { holeIndex, numHoles, holes } = golfRound;
  const hole = holes[holeIndex];
  form.dataset.sport = "golf";

  const label = getStrokeLabel(hole.strokes, hole.par);

  form.innerHTML = `
    <p class="label" style="text-align:center;">Hole ${holeIndex + 1} of ${numHoles}</p>
    <p class="stat-value" style="text-align:center;font:var(--t-hero);margin:2px 0;">Par ${hole.par || "?"}</p>
    ${hole.yards ? `<p class="label num" style="text-align:center;">${hole.yards} yds${golfRound.tee?.name ? ` · ${escapeHtml(golfRound.tee.name)}` : ""}</p>` : ""}

    <div class="stepper stepper--lg" style="justify-content:center;gap:24px;margin:24px 0 6px;">
      <button type="button" id="strokes-minus">−</button>
      <output id="strokes-output">${hole.strokes || 0}</output>
      <button type="button" class="plus" id="strokes-plus">+</button>
    </div>
    <p id="stroke-label" class="delta num ${label.cls}" style="text-align:center;">${label.text}</p>
    <p id="hole-points" class="label" style="text-align:center;margin-top:4px;"></p>
    ${matchHoleHtml()}

    <div style="display:flex;gap:8px;margin-top:20px;">
      <div class="field" style="flex:1;">
        <label class="label" for="hole-par">Par</label>
        <input type="number" id="hole-par" value="${hole.par}">
      </div>
      <div class="field" style="flex:1;">
        <label class="label" for="hole-si">SI</label>
        <input type="number" inputmode="numeric" id="hole-si" min="1" max="18" value="${hole.si ?? ""}">
      </div>
      <div class="field" style="flex:1;">
        <label class="label" for="hole-putts">Putts</label>
        <input type="number" id="hole-putts" value="${hole.putts}">
      </div>
    </div>

    <div style="display:flex; gap:8px; margin-top:16px;">
      ${holeIndex > 0 ? `<button type="button" id="hole-back-btn" class="btn btn--ghost">Back</button>` : ""}
      <button type="button" id="hole-next-btn" class="btn">${holeIndex === numHoles - 1 ? "Finish Round" : "Next Hole"}</button>
    </div>
    <button type="button" id="hole-cancel-btn" class="btn btn--ghost btn--sm round-cancel">${golfRound.editingMatchId ? "Discard changes" : "Cancel round"}</button>
  `;

  function refreshLabel() {
    const par = Number(document.getElementById("hole-par").value) || hole.par;
    const strokes = Number(document.getElementById("strokes-output").textContent);
    const l = getStrokeLabel(strokes, par);
    const labelEl = document.getElementById("stroke-label");
    labelEl.textContent = l.text;
    labelEl.className = `delta num ${l.cls}`;
    // Points for this hole, using the whole round's SIs to place the shots.
    const ptsEl = document.getElementById("hole-points");
    const si = Number(document.getElementById("hole-si").value) || "";
    const holesNow = golfRound.holes.map((h, i) => (i === holeIndex ? { ...h, par, si, strokes } : h));
    const r = strokes ? stablefordFor(holesNow, golfRound.playingHandicap) : null;
    ptsEl.textContent = r ? `${r.perHole[holeIndex]} Stableford point${r.perHole[holeIndex] === 1 ? "" : "s"}${r.shots[holeIndex] ? ` · ${r.shots[holeIndex] > 0 ? "+" : ""}${r.shots[holeIndex]} shot${Math.abs(r.shots[holeIndex]) === 1 ? "" : "s"}` : ""}` : "";
    paintMatchHole(holesNow, holeIndex);
  }

  document.getElementById("strokes-minus").addEventListener("click", () => {
    const output = document.getElementById("strokes-output");
    output.textContent = Math.max(0, Number(output.textContent) - 1);
    refreshLabel();
  });
  document.getElementById("strokes-plus").addEventListener("click", () => {
    const output = document.getElementById("strokes-output");
    output.textContent = Number(output.textContent) + 1;
    refreshLabel();
  });
  document.getElementById("hole-par").addEventListener("input", refreshLabel);
  document.getElementById("hole-si").addEventListener("input", refreshLabel);
  document.getElementById("opp-strokes-minus")?.addEventListener("click", () => {
    const output = document.getElementById("opp-strokes-output");
    output.textContent = Math.max(0, Number(output.textContent) - 1);
    refreshLabel();
  });
  document.getElementById("opp-strokes-plus")?.addEventListener("click", () => {
    const output = document.getElementById("opp-strokes-output");
    output.textContent = Number(output.textContent) + 1;
    refreshLabel();
  });
  refreshLabel();

  if (holeIndex > 0) {
    document.getElementById("hole-back-btn").addEventListener("click", () => {
      saveCurrentHoleInputs();
      if (!golfRound.editingMatchId) saveRoundProgress();
      golfRound.holeIndex--;
      renderHoleStep();
    });
  }

  wireRoundCancel();

  document.getElementById("hole-next-btn").addEventListener("click", () => {
    saveCurrentHoleInputs();
    if (!golfRound.editingMatchId) saveRoundProgress();
    if (holeIndex === numHoles - 1) {
      finishGolfRound();
    } else {
      golfRound.holeIndex++;
      renderHoleStep();
    }
  });
}

// The match part of the hole screen: the opponent's score for this hole and
// where the match stands. Empty for a round that isn't a match.
function matchHoleHtml() {
  const opp = golfRound.match?.players.find(p => p.side === "opponent");
  if (!opp) return "";
  const strokes = opp.strokes[golfRound.holeIndex] || 0;
  return `
    <div class="card mp-hole">
      <div class="mp-hole__row">
        <div class="mp-hole__who">
          <p class="mp-hole__name">${escapeHtml(opp.name)}</p>
          <p class="label" id="mp-shot-note"></p>
        </div>
        <div class="stepper">
          <button type="button" id="opp-strokes-minus" aria-label="One fewer for ${escapeHtml(opp.name)}">−</button>
          <output id="opp-strokes-output" aria-label="${escapeHtml(opp.name)}'s score">${strokes}</output>
          <button type="button" class="plus" id="opp-strokes-plus" aria-label="One more for ${escapeHtml(opp.name)}">+</button>
        </div>
      </div>
      <p class="mp-hole__state" id="mp-state" aria-live="polite"></p>
    </div>`;
}

// Recomputed on every tap, from this hole's unsaved numbers plus the rest.
function paintMatchHole(holesNow, i) {
  if (!golfRound.match) return;
  const out = document.getElementById("opp-strokes-output");
  const match = {
    ...golfRound.match,
    players: golfRound.match.players.map(p => p.side === "opponent"
      ? { ...p, strokes: p.strokes.map((v, j) => (j === i ? Number(out.textContent) || null : v)) } : p)
  };
  const st = matchPlayState(holesNow, golfRound.playingHandicap, match);
  if (!st) return;
  const note = document.getElementById("mp-shot-note");
  const mine = st.shots.me[i], theirs = st.shots.opp[i];
  note.textContent = mine === null || theirs === null ? "Add this hole's SI to work out shots"
    : theirs ? `Gets ${theirs === 1 ? "a shot" : `${theirs} shots`} here`
    : mine ? `You get ${mine === 1 ? "a shot" : `${mine} shots`} here` : "No shots here";
  const r = st.perHole[i];
  const decidedBefore = st.finished && st.thru < i + 1;
  const hole = r === 1 ? "You win the hole" : r === -1 ? `${st.opponent.name} wins the hole` : r === 0 ? "Hole halved" : "";
  document.getElementById("mp-state").textContent = decidedBefore
    ? `Match over: ${matchResultText(st.result, st.margin, "").toLowerCase()} after ${st.thru}`
    : st.finished ? `${hole} · ${matchResultText(st.result, st.margin, st.opponent.name)}`
    : r === null ? `${matchStateText(st)}${st.thru ? ` thru ${st.thru}` : ""}`
    : `${hole} · ${matchStateText(st)}${st.dormie ? " (dormie)" : ""} thru ${st.thru}`;
}

// Leaving with the header's back button keeps the round for later (a Resume
// card in the feed). Cancel throws it away instead. When editing a saved
// round it only drops the changes; the saved round is untouched.
function wireRoundCancel() {
  const btn = document.getElementById("hole-cancel-btn");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const editing = !!golfRound?.editingMatchId;
    const ok = confirm(editing
      ? "Discard your changes to this round? The saved round stays as it was."
      : "Cancel this round? The scores entered so far will be deleted.");
    if (!ok) return;
    if (!editing) clearRoundProgress();
    document.getElementById("screen-back-btn").click();
  });
}

function saveCurrentHoleInputs() {
  const hole = golfRound.holes[golfRound.holeIndex];
  hole.par = document.getElementById("hole-par").value !== ""
    ? Number(document.getElementById("hole-par").value)
    : null;
  hole.strokes = Number(document.getElementById("strokes-output").textContent) || null;
  hole.si = Number(document.getElementById("hole-si").value) || "";
  hole.putts = document.getElementById("hole-putts").value !== ""
    ? Number(document.getElementById("hole-putts").value)
    : null;
  const opp = golfRound.match?.players.find(p => p.side === "opponent");
  if (opp) opp.strokes[golfRound.holeIndex] = Number(document.getElementById("opp-strokes-output").textContent) || null;
}

function getHoleState(hole) {
  if (!hole.strokes || !hole.par) return "par";
  const diff = hole.strokes - hole.par;
  if (diff < 0) return "under";
  if (diff === 0) return "par";
  if (diff === 1) return "over";
  return "worse";
}

function buildStrip(holes) {
  return holes.map(h => `<i data-v="${getHoleState(h)}"></i>`).join("");
}

// Traditional scorecard marks: circle = birdie, double circle = eagle or
// better, square = bogey, filled square = double bogey or worse. Shape carries
// the meaning, so it reads at a glance and doesn't rely on colour alone.
function getScoreMark(strokes, par) {
  if (!strokes) return "missing";
  if (!par) return "par";
  const diff = strokes - par;
  if (diff <= -2) return "eagle";
  if (diff === -1) return "birdie";
  if (diff === 0) return "par";
  if (diff === 1) return "bogey";
  return "double";
}

function formatVsPar(diff) {
  return diff === 0 ? "E" : diff > 0 ? `+${diff}` : `${diff}`;
}

function buildScorecardReview(parsed) {
  const holes = parsed.holes.map(h => ({
    par: h.par ?? "",
    si: h.strokeIndex ?? "",
    strokes: h.strokes ?? "",
    putts: h.putts ?? ""
  }));
  // Handicap: what the card says, else what was used last time.
  const startHandicap = Number.isFinite(parsed.playingHandicap) ? parsed.playingHandicap : lastPlayingHandicap();

  // Front 9 / back 9, like a paper card. A 9-hole round is just one section.
  const nines = holes.length > 9
    ? [{ label: "Front 9", total: "Out", from: 0, to: 9 }, { label: "Back 9", total: "In", from: 9, to: holes.length }]
    : [{ label: `${holes.length} holes`, total: "Total", from: 0, to: holes.length }];

  const rowHtml = (h, i) => `
    <div class="sc-row" data-i="${i}">
      <span class="sc-hole num">${i + 1}</span>
      <input type="number" inputmode="numeric" class="sc-input sc-input--si review-si" data-i="${i}" value="${h.si}" aria-label="Hole ${i + 1} stroke index">
      <input type="number" inputmode="numeric" class="sc-input review-par" data-i="${i}" value="${h.par}" aria-label="Hole ${i + 1} par">
      <span class="score-mark" data-mark="${getScoreMark(Number(h.strokes), Number(h.par))}">
        <input type="number" inputmode="numeric" class="sc-input review-strokes" data-i="${i}" value="${h.strokes}" placeholder="?" aria-label="Hole ${i + 1} score">
      </span>
      <input type="number" inputmode="numeric" class="sc-input review-putts" data-i="${i}" value="${h.putts}" aria-label="Hole ${i + 1} putts">
    </div>
  `;

  const ninesHtml = nines.map((n, idx) => `
    <section class="nine" data-from="${n.from}" data-to="${n.to}" data-total-label="${n.total}">
      <div class="nine-head">
        <p class="label">${n.label}</p>
        <p class="label num nine-total" id="nine-total-${idx}"></p>
      </div>
      <div class="sc-row sc-row--head" aria-hidden="true">
        <span>Hole</span><span>SI</span><span>Par</span><span>Score</span><span>Putts</span>
      </div>
      ${holes.slice(n.from, n.to).map((h, j) => rowHtml(h, n.from + j)).join("")}
    </section>
  `).join("");

  form.dataset.sport = "golf";
  form.innerHTML = `
    <p class="label">Check your scorecard</p>
    <p id="review-summary" style="font:var(--t-body);color:var(--muted);margin:4px 0 14px;"></p>
    <div class="field">
      <label class="label" for="review-course-name">Course</label>
      <input type="text" id="review-course-name" value="${escapeHtml(parsed.courseName)}">
    </div>
    <div class="field">
      <label class="label" for="review-handicap">Playing handicap (optional, for Stableford)</label>
      <input type="text" inputmode="numeric" id="review-handicap" value="${escapeHtml(handicapLabel(startHandicap))}" placeholder="e.g. 18, or +2">
    </div>
    <div class="sc-total">
      <div><span class="stat-value num" id="review-total-strokes">–</span><p class="label">Score</p></div>
      <div><span class="delta num" id="review-total-vs-par">–</span><p class="label">vs par</p></div>
      <div><span class="stat-value num" id="review-total-points">–</span><p class="label">Points</p></div>
    </div>
    <p id="review-points-note" class="sc-note" hidden></p>
    ${ninesHtml}
    <div class="sc-legend" aria-hidden="true">
      <span><i class="score-mark" data-mark="eagle"></i>Eagle</span>
      <span><i class="score-mark" data-mark="birdie"></i>Birdie</span>
      <span><i class="score-mark" data-mark="bogey"></i>Bogey</span>
      <span><i class="score-mark" data-mark="double"></i>Double+</span>
    </div>
    <button type="button" id="review-confirm-btn" class="btn">Looks good, continue</button>
    <button type="button" id="review-cancel-btn" class="btn btn--ghost" style="margin-top:8px;">Start over</button>
  `;

  const readHoles = () => holes.map((_, i) => ({
    par: Number(form.querySelector(`.review-par[data-i="${i}"]`).value) || "",
    si: Number(form.querySelector(`.review-si[data-i="${i}"]`).value) || "",
    strokes: Number(form.querySelector(`.review-strokes[data-i="${i}"]`).value) || "",
    putts: Number(form.querySelector(`.review-putts[data-i="${i}"]`).value) || ""
  }));

  // Recompute marks, subtotals and the "still missing" count on every edit,
  // so fixing the AI's misreads gives instant feedback.
  const refresh = () => {
    const current = readHoles();
    const ph = readHandicapInput("review-handicap");
    const stbl = stablefordFor(current, ph);
    current.forEach((h, i) => {
      form.querySelector(`.review-strokes[data-i="${i}"]`).parentElement.dataset.mark = getScoreMark(h.strokes, h.par);
    });
    form.querySelectorAll(".nine").forEach((section, idx) => {
      const slice = current.slice(Number(section.dataset.from), Number(section.dataset.to));
      const strokes = slice.reduce((sum, h) => sum + (h.strokes || 0), 0);
      const scoredPar = slice.reduce((sum, h) => sum + (h.strokes && h.par ? h.par : 0), 0);
      const from = Number(section.dataset.from), to = Number(section.dataset.to);
      const pts = stbl ? stbl.perHole.slice(from, to).reduce((a, b) => a + b, 0) : null;
      document.getElementById(`nine-total-${idx}`).textContent =
        `${section.dataset.totalLabel} ${strokes || "–"}${scoredPar ? ` · ${formatVsPar(strokes - scoredPar)}` : ""}${pts !== null ? ` · ${pts} pts` : ""}`;
    });
    const total = current.reduce((sum, h) => sum + (h.strokes || 0), 0);
    const scoredPar = current.reduce((sum, h) => sum + (h.strokes && h.par ? h.par : 0), 0);
    document.getElementById("review-total-strokes").textContent = total || "–";
    const vs = document.getElementById("review-total-vs-par");
    vs.textContent = scoredPar ? formatVsPar(total - scoredPar) : "–";
    vs.classList.toggle("delta--neg", total > scoredPar);
    document.getElementById("review-total-points").textContent = stbl ? stbl.total : "–";
    const note = document.getElementById("review-points-note");
    const noSi = current.filter(h => !h.si).length;
    note.hidden = !(ph !== "" && ph !== 0 && noSi);
    note.textContent = `Add the stroke index for ${noSi} hole${noSi === 1 ? "" : "s"} to see Stableford points.`;
    const missing = current.filter(h => !h.strokes).length;
    document.getElementById("review-summary").textContent = missing
      ? `${missing} hole${missing === 1 ? "" : "s"} still need${missing === 1 ? "s" : ""} a score. They're marked with ?.`
      : "All holes read. Check anything that looks off, then continue.";
  };
  form.querySelectorAll(".sc-input").forEach(input => input.addEventListener("input", refresh));
  document.getElementById("review-handicap").addEventListener("input", refresh);
  refresh();

  // Stroke indexes saved for this course from a previous round fill any the
  // photo didn't read, so a course only ever needs fixing once.
  (async () => {
    const name = document.getElementById("review-course-name").value.trim();
    const profile = name ? await getCourseProfile(name) : null;
    if (!profile) return;
    let filled = false;
    holes.forEach((_, i) => {
      const siInput = form.querySelector(`.review-si[data-i="${i}"]`);
      const parInput = form.querySelector(`.review-par[data-i="${i}"]`);
      if (siInput && !siInput.value && profile.strokeIndexPerHole[i]) { siInput.value = profile.strokeIndexPerHole[i]; filled = true; }
      if (parInput && !parInput.value && profile.parPerHole[i]) { parInput.value = profile.parPerHole[i]; filled = true; }
    });
    if (filled) refresh();
  })();

  document.getElementById("review-cancel-btn").addEventListener("click", () => {
    clearPendingScorecard();
    buildGolfSetup();
  });

  document.getElementById("review-confirm-btn").addEventListener("click", () => {
    const updatedHoles = readHoles();
    const firstMissing = updatedHoles.findIndex(h => h.strokes === "");
    if (firstMissing !== -1) {
      const input = form.querySelector(`.review-strokes[data-i="${firstMissing}"]`);
      input.scrollIntoView({ block: "center", behavior: "smooth" });
      input.focus();
      return;
    }

    clearPendingScorecard(); // it's now an in-progress round, saved as usual
    golfRound = {
      courseName: document.getElementById("review-course-name").value.trim(),
      playingHandicap: readHandicapInput("review-handicap"),
      numHoles: updatedHoles.length,
      holes: updatedHoles,
      holeIndex: updatedHoles.length - 1
    };
    saveRoundProgress();
    finishGolfRound();
  });
}

function finishGolfRound() {
  const holes = golfRound.holes;
  const totalStrokes = holes.reduce((sum, h) => sum + (h.strokes || 0), 0);
  const totalPar = holes.reduce((sum, h) => sum + (h.par || 0), 0);
  const diff = totalStrokes - totalPar;
  const scoreLabel = diff === 0 ? "E" : diff > 0 ? `+${diff}` : `${diff}`;

  const totalPutts = holes.reduce((sum, h) => sum + (h.putts || 0), 0);
  const birdies = holes.filter(h => h.strokes && h.par && h.strokes - h.par < 0).length;
  const pars = holes.filter(h => h.strokes && h.par && h.strokes - h.par === 0).length;
  const bogeysPlus = holes.filter(h => h.strokes && h.par && h.strokes - h.par > 0).length;

  const front = holes.slice(0, 9);
  const back = holes.slice(9);

  const existing = golfRound.editingMatchId ? matches.find(m => m.id === golfRound.editingMatchId) : null;
  const finishOpponent = golfRound.match?.players.find(p => p.side === "opponent") || null;

  form.dataset.sport = "golf";
  form.innerHTML = `
    <p class="label" style="text-align:center;">${existing ? "Review round" : "Round complete"}</p>
    <p class="stat-value" style="text-align:center;font:var(--t-hero-xl);margin:4px 0 0;">${totalStrokes}</p>
    <p class="delta num ${diff > 0 ? "delta--neg" : ""}" style="text-align:center;">${scoreLabel}</p>
    <p id="finish-points" class="finish-points"></p>
    ${golfRound.match ? `<p id="finish-match" class="mp-result"></p>` : ""}

    ${front.length ? `<p class="label" style="margin-top:20px;">Front ${front.length}</p><div class="strip">${buildStrip(front)}</div>` : ""}
    ${back.length ? `<p class="label" style="margin-top:12px;">Back ${back.length}</p><div class="strip">${buildStrip(back)}</div>` : ""}

    <div class="stats" style="margin-top:20px;">
      <div><span class="stat-value num">${birdies}</span><p class="label">Birdies</p></div>
      <div><span class="stat-value num">${pars}</span><p class="label">Pars</p></div>
      <div><span class="stat-value num">${bogeysPlus}</span><p class="label">Bogeys+</p></div>
      <div><span class="stat-value num">${totalPutts}</span><p class="label">Putts</p></div>
    </div>

    <div class="field" style="margin-top:20px;">
      <label class="label" for="golf-finish-handicap">Playing handicap (optional, for Stableford)</label>
      <input type="text" inputmode="numeric" id="golf-finish-handicap" value="${escapeHtml(handicapLabel(golfRound.playingHandicap ?? ""))}" placeholder="e.g. 18, or +2">
    </div>
    ${finishOpponent ? `
    <div class="field">
      <label class="label" for="golf-finish-opp-handicap">${escapeHtml(finishOpponent.name)}'s playing handicap (for shots)</label>
      <input type="text" inputmode="numeric" id="golf-finish-opp-handicap" value="${escapeHtml(handicapLabel(finishOpponent.playingHandicap ?? ""))}" placeholder="e.g. 12, or +1">
    </div>` : ""}
    <div class="field">
      <label class="label" for="golf-date">Date</label>
      <input type="date" id="golf-date" value="${existing ? existing.date : todayISODate()}" required>
    </div>
    <div class="field">
      <label class="label" for="golf-rating">Rating</label>
      <input type="number" id="golf-rating" value="${existing ? existing.matchRating ?? "" : ""}" required>
    </div>
    <div class="field">
      <label class="label" for="golf-played-with">Played With (optional)</label>
      <input type="text" id="golf-played-with" value="${escapeHtml(existing ? existing.playedWith : finishOpponent?.name)}">
    </div>
    <div class="field">
      <label class="label" for="golf-notes">Notes (optional)</label>
      <input type="text" id="golf-notes" value="${escapeHtml(existing?.notes)}">
    </div>
    <button type="button" id="golf-save-btn" class="btn" style="margin-top:8px;">${existing ? "Save Changes" : "Save Round"}</button>
  `;

  // Points update as the handicap is typed; the hero shows them under the score.
  const paintPoints = () => {
    const ph = readHandicapInput("golf-finish-handicap");
    golfRound.playingHandicap = ph;
    const r = stablefordFor(holes, ph);
    const el = document.getElementById("finish-points");
    const noSi = holes.filter(h => !h.si).length;
    el.textContent = r ? `${r.total} Stableford points`
      : ph !== "" && noSi ? `Add stroke index on ${noSi} hole${noSi === 1 ? "" : "s"} for Stableford points` : "";
    return r;
  };
  document.getElementById("golf-finish-handicap").addEventListener("input", paintPoints);
  paintPoints();

  // The match result, which handicap changes can flip.
  const paintMatch = () => {
    if (!finishOpponent) return null;
    finishOpponent.playingHandicap = readHandicapInput("golf-finish-opp-handicap");
    const st = matchPlayState(holes, golfRound.playingHandicap, golfRound.match);
    document.getElementById("finish-match").textContent = !st ? ""
      : st.finished ? matchResultText(st.result, st.margin, finishOpponent.name)
      : `${matchStateText(st)} thru ${st.thru} v ${finishOpponent.name} (not finished)`;
    return st;
  };
  document.getElementById("golf-finish-handicap").addEventListener("input", paintMatch);
  document.getElementById("golf-finish-opp-handicap")?.addEventListener("input", paintMatch);
  paintMatch();

  document.getElementById("golf-save-btn").addEventListener("click", async () => {
    const userId = await ensureSignedIn();
    if (!userId) {
      alert("Couldn't verify your session — try again.");
      return;
    }

    const dateValue = document.getElementById("golf-date").value;
    const ratingValue = Number(document.getElementById("golf-rating").value);
    const playedWithValue = document.getElementById("golf-played-with").value || null;
    const notesValue = document.getElementById("golf-notes").value || null;
    const parPerHole = holes.map(h => h.par);

    const stbl = paintPoints();
    const handicapValue = golfRound.playingHandicap === "" ? null : golfRound.playingHandicap;
    const pointsValue = stbl ? stbl.total : null;
    const mp = paintMatch();
    // Unfinished matches keep their scores but no result.
    const matchColumns = {
      match_format: golfRound.match?.format ?? null,
      match_result: mp?.result ?? null,
      match_margin: mp?.margin ?? null
    };
    const matchPlayerRows = (id) => (golfRound.match?.players || []).map((pl, index) => ({
      match_id: id, position: index + 1, name: pl.name, side: pl.side,
      playing_handicap: Number.isFinite(pl.playingHandicap) ? pl.playingHandicap : null,
      strokes: holes.map((_, i) => Number(pl.strokes?.[i]) || null)
    }));
    await saveCourseProfile(golfRound.courseName, parPerHole, holes.map(h => h.si || null));

    if (golfRound.editingMatchId) {
      const matchId = golfRound.editingMatchId;

      const { error: matchError } = await supabaseClient
        .from("matches")
        .update({ date: dateValue, match_rating: ratingValue, notes: notesValue })
        .eq("id", matchId);
      if (matchError) {
        console.error("Failed to update round:", matchError);
        alert("Something went wrong updating this round — check the console.");
        return;
      }

      const { error: detailError } = await supabaseClient
        .from("golf_details")
        .update({ course_name: golfRound.courseName, played_with: playedWithValue, strokes: totalStrokes, par: totalPar, holes_played: golfRound.numHoles, playing_handicap: handicapValue, stableford_points: pointsValue, ...teeColumns(golfRound), ...matchColumns })
        .eq("match_id", matchId);
      // An edit can't be rolled back, so say exactly what didn't save and leave
      // the screen open so they can try again, instead of failing silently.
      if (detailError) {
        console.error("Failed to update golf details:", detailError);
        alert("The round's date and notes saved, but the course and score didn't. Try saving again.");
        return;
      }

      const { error: deleteHolesError } = await supabaseClient.from("golf_holes").delete().eq("match_id", matchId);
      if (deleteHolesError) {
        console.error("Failed to clear old holes:", deleteHolesError);
        alert("The round saved, but the hole-by-hole scores couldn't be updated. Try saving again.");
        return;
      }

      const holeRows = holes.map((h, index) => ({
        match_id: matchId, hole_number: index + 1, par: h.par, strokes: h.strokes, putts: h.putts,
        stroke_index: h.si || null, yardage: h.yards || null
      }));
      const { error: holesError } = await supabaseClient.from("golf_holes").insert(holeRows);
      if (holesError) {
        console.error("Failed to save updated holes:", holesError);
        alert("The round saved, but the hole-by-hole scores didn't. Try saving again.");
        return;
      }

      // Same for the other players: replace them with what's on screen.
      const { error: deletePlayersError } = await supabaseClient.from("golf_match_players").delete().eq("match_id", matchId);
      const playerRows = matchPlayerRows(matchId);
      const { error: playersError } = deletePlayersError ? { error: deletePlayersError }
        : playerRows.length ? await supabaseClient.from("golf_match_players").insert(playerRows) : { error: null };
      if (playersError) {
        console.error("Failed to save match players:", playersError);
        alert("The round saved, but the other players' scores didn't. Try saving again.");
        return;
      }

    } else {
      const { data: matchRow, error: matchError } = await supabaseClient
        .from("matches")
        .insert({ user_id: userId, sport: "golf", date: dateValue, match_rating: ratingValue, notes: notesValue })
        .select()
        .single();
      if (matchError) {
        console.error("Failed to save round:", matchError);
        alert("Something went wrong saving this round — check the console.");
        return;
      }

      const { error: detailError } = await supabaseClient
        .from("golf_details")
        .insert({ match_id: matchRow.id, course_name: golfRound.courseName, played_with: playedWithValue, strokes: totalStrokes, par: totalPar, holes_played: golfRound.numHoles, playing_handicap: handicapValue, stableford_points: pointsValue, ...teeColumns(golfRound), ...matchColumns });
      const holeRows = holes.map((h, index) => ({
        match_id: matchRow.id, hole_number: index + 1, par: h.par, strokes: h.strokes, putts: h.putts,
        stroke_index: h.si || null, yardage: h.yards || null
      }));
      const { error: holesError } = detailError
        ? { error: null }
        : await supabaseClient.from("golf_holes").insert(holeRows);
      const playerRows = matchPlayerRows(matchRow.id);
      const { error: playersError } = detailError || holesError || !playerRows.length
        ? { error: null }
        : await supabaseClient.from("golf_match_players").insert(playerRows);

      // A matches row without its golf_details/holes is what used to break the
      // feed. Undo the half-save (child rows go with it) and keep the round in
      // progress so nothing typed is lost.
      if (detailError || holesError || playersError) {
        console.error("Failed to save round details:", detailError || holesError || playersError);
        await supabaseClient.from("matches").delete().eq("id", matchRow.id);
        alert("Something went wrong saving this round, so nothing was saved. Your scores are still here; try again.");
        return;
      }

      clearRoundProgress();
    }

    golfRound = null;
    matches = await loadMatchesFromSupabase();
    currentDetailMatchId = null;
    renderView();
    closeEntryScreen();
  });
}

function saveRoundProgress() {
  localStorage.setItem("inProgressGolfRound", JSON.stringify(golfRound));
}

function clearRoundProgress() {
  localStorage.removeItem("inProgressGolfRound");
}

function editGolfRound(match) {
  golfRound = {
    editingMatchId: match.id,
    courseName: match.courseName,
    playingHandicap: Number.isFinite(match.playingHandicap) ? match.playingHandicap : "",
    numHoles: match.holes.length,
    holes: match.holes.map(h => ({ ...h })),
    holeIndex: 0
  };
  if (match.golfMatch) {
    golfRound.match = {
      format: match.golfMatch.format,
      players: match.golfMatch.players.map(p => ({ ...p, strokes: match.holes.map((_, i) => p.strokes[i] ?? null) }))
    };
  }
  openScreen("Edit round");
  renderHoleStep();
}
// --- Practice sessions --------------------------------------------------------
// A practice session is a golf `matches` row with a golf_practice row instead
// of golf_details (and golf_practice_clubs instead of golf_holes). Clubs are
// logged as you go, club + ball count, with no separate "plan" step. Each
// club is its own row so the club distance tracker can hang carry distances
// off it later.

const PRACTICE_TYPES = [
  { id: "range", label: "Driving range" },
  { id: "short_game", label: "Short game" },
  { id: "putting", label: "Putting" },
  { id: "sim", label: "Simulator / net" }
];

const FULL_BAG = ["Driver", "3W", "5W", "Hybrid", "4i", "5i", "6i", "7i", "8i", "9i", "PW", "GW", "SW", "LW"];
// The quick-add chips change with the type, so the clubs you'd actually use
// are one tap away. Anything else can be typed in.
const PRACTICE_CLUB_CHIPS = {
  range: FULL_BAG,
  sim: FULL_BAG,
  short_game: ["9i", "PW", "GW", "SW", "LW"],
  putting: ["Putter"]
};

const PRACTICE_BALL_STEP = 5;
let golfPractice = null; // { type, focus, venue, totalBalls, clubs: [{ club, balls }], date, rating, notes, editingMatchId? }

function practiceTypeLabel(id) {
  return PRACTICE_TYPES.find(t => t.id === id)?.label || "Practice";
}

// What a practice session is called everywhere: its focus if it has one,
// otherwise the type ("Driving range").
function golfPracticeTitle(match) {
  const focus = String(match.focus ?? "").trim();
  return focus || practiceTypeLabel(match.practiceType ?? match.type);
}

// If any club has a ball count, the total is their sum; otherwise it's the
// single number typed in (a "just hit a bucket" session).
function practiceClubBalls(clubs) {
  return (clubs || []).reduce((sum, c) => sum + (Number(c.balls) || 0), 0);
}
function practiceTotalBalls(session) {
  const fromClubs = practiceClubBalls(session.clubs);
  if (fromClubs) return fromClubs;
  const typed = Number(session.totalBalls);
  return Number.isFinite(typed) && typed > 0 ? typed : null;
}

function savePracticeProgress() {
  // Edits aren't drafts: they come back from the database if abandoned.
  if (golfPractice && !golfPractice.editingMatchId) {
    localStorage.setItem("inProgressGolfPractice", JSON.stringify(golfPractice));
  }
}
function clearPracticeProgress() {
  localStorage.removeItem("inProgressGolfPractice");
}

function newGolfPractice() {
  // Start from the type used last time: most people practise the same way.
  const last = [...matches].filter(m => m.golfKind === "practice").sort((a, b) => b.date.localeCompare(a.date))[0];
  return { type: last?.practiceType || "range", focus: "", venue: last?.venue || "", totalBalls: "", clubs: [], date: todayISODate(), rating: null, notes: "" };
}

function openGolfPractice() {
  const saved = localStorage.getItem("inProgressGolfPractice");
  if (saved && confirm("You have an unfinished practice session. Resume it?")) {
    golfPractice = JSON.parse(saved);
  } else {
    clearPracticeProgress();
    golfPractice = newGolfPractice();
  }
  openScreen("Log practice");
  renderPracticeForm();
}

function resumeGolfPractice() {
  const saved = localStorage.getItem("inProgressGolfPractice");
  if (!saved) return;
  golfPractice = JSON.parse(saved);
  openScreen("Practice");
  renderPracticeForm();
}

function editGolfPractice(match) {
  golfPractice = {
    editingMatchId: match.id,
    type: match.practiceType || "range",
    focus: match.focus || "",
    venue: match.venue || "",
    totalBalls: match.totalBalls ?? "",
    clubs: (match.clubs || []).map(c => ({ club: c.club, balls: c.balls ?? "" })),
    date: match.date,
    rating: match.matchRating ?? null,
    notes: match.notes || ""
  };
  openScreen("Edit practice");
  renderPracticeForm();
}

function renderPracticeForm() {
  const p = golfPractice;
  const chips = PRACTICE_CLUB_CHIPS[p.type] || FULL_BAG;
  const usedClubs = new Set(p.clubs.map(c => c.club));
  const venues = [...new Set(matches.filter(m => m.golfKind === "practice" && m.venue).map(m => m.venue))];
  const clubBalls = practiceClubBalls(p.clubs);

  const clubRows = p.clubs.map((c, i) => `
    <div class="practice-club">
      <span class="practice-club__name">${escapeHtml(c.club)}</span>
      <div class="stepper practice-club__stepper">
        <button type="button" data-ball-step="-1" data-i="${i}" aria-label="${PRACTICE_BALL_STEP} fewer balls, ${escapeHtml(c.club)}">−</button>
        <input type="text" inputmode="numeric" class="practice-club__balls" data-club-balls="${i}" value="${escapeHtml(c.balls)}" placeholder="0" aria-label="Balls hit with ${escapeHtml(c.club)}">
        <button type="button" class="plus" data-ball-step="1" data-i="${i}" aria-label="${PRACTICE_BALL_STEP} more balls, ${escapeHtml(c.club)}">+</button>
      </div>
      <button type="button" class="btn btn--ghost btn--sm" data-remove-club="${i}" aria-label="Remove ${escapeHtml(c.club)}">✕</button>
    </div>`).join("");

  form.dataset.sport = "golf";
  form.innerHTML = `
    <div id="practice-root">
      <p class="label">What kind of practice?</p>
      <div class="chips" style="flex-wrap:wrap;margin-top:8px;" role="group" aria-label="Practice type">
        ${PRACTICE_TYPES.map(t => `<button type="button" class="chip" data-sport="golf" data-practice-type="${t.id}" aria-pressed="${p.type === t.id}">${t.label}</button>`).join("")}
      </div>

      <div class="field" style="margin-top:16px;">
        <label class="label" for="practice-focus">Focus (optional)</label>
        <input type="text" id="practice-focus" value="${escapeHtml(p.focus)}" placeholder="e.g. Wedges inside 100">
      </div>
      <div class="field">
        <label class="label" for="practice-venue">Where (optional)</label>
        <input type="text" id="practice-venue" list="practice-venue-options" value="${escapeHtml(p.venue)}" placeholder="e.g. Chingford range">
        <datalist id="practice-venue-options">${venues.map(v => `<option value="${escapeHtml(v)}">`).join("")}</datalist>
      </div>

      <p class="label" style="margin-top:8px;">Clubs hit</p>
      <p style="font:var(--t-body);color:var(--muted);margin:4px 0 8px;">Tap a club to add it, then count the balls as you go.</p>
      <div class="chips" style="flex-wrap:wrap;" role="group" aria-label="Add a club">
        ${chips.map(c => `<button type="button" class="chip chip--sm" data-sport="golf" data-add-club="${escapeHtml(c)}" aria-pressed="${usedClubs.has(c)}">${escapeHtml(c)}</button>`).join("")}
      </div>
      <div class="practice-add-other">
        <div class="field" style="flex:1;margin:0;">
          <label class="label" for="practice-other-club">Other club</label>
          <input type="text" id="practice-other-club" placeholder="e.g. 2i, 56°">
        </div>
        <button type="button" id="practice-other-add" class="btn btn--ghost btn--sm">Add</button>
      </div>
      ${clubRows ? `<div class="practice-clubs">${clubRows}</div>` : ""}

      <div class="field" style="margin-top:16px;">
        <label class="label" for="practice-total">Total balls</label>
        ${clubBalls
          ? `<p class="stat-value num" id="practice-total-out" style="margin:4px 0 0;">${clubBalls}</p>`
          : `<input type="text" inputmode="numeric" id="practice-total" value="${escapeHtml(p.totalBalls)}" placeholder="e.g. 80">`}
      </div>

      <p class="label" style="margin-top:8px;">Rating <span style="text-transform:none;letter-spacing:0;">(optional, out of 10)</span></p>
      <div class="chips rating-chips" role="group" aria-label="Rating out of 10">
        ${Array.from({ length: 10 }, (_, i) => i + 1).map(n => `<button type="button" class="chip" data-sport="golf" data-practice-rating="${n}" aria-pressed="${Number(p.rating) === n}">${n}</button>`).join("")}
      </div>

      <div class="field" style="margin-top:16px;">
        <label class="label" for="practice-date">Date</label>
        <input type="date" id="practice-date" value="${escapeHtml(p.date)}" required>
      </div>
      <div class="field">
        <label class="label" for="practice-notes">Notes (optional)</label>
        <input type="text" id="practice-notes" value="${escapeHtml(p.notes)}" placeholder="What clicked, what to work on next time">
      </div>
      <button type="button" id="practice-save-btn" class="btn" style="margin-top:8px;">${p.editingMatchId ? "Save Changes" : "Save Practice"}</button>
    </div>
  `;

  // Every listener hangs off #practice-root, which is brand new on each
  // render, so re-rendering can never stack duplicate handlers.
  const root = document.getElementById("practice-root");

  root.addEventListener("click", (event) => {
    const typeChip = event.target.closest("[data-practice-type]");
    if (typeChip) { p.type = typeChip.dataset.practiceType; return rerender(); }

    const addChip = event.target.closest("[data-add-club]");
    if (addChip) { return addClub(addChip.dataset.addClub); }

    const step = event.target.closest("[data-ball-step]");
    if (step) {
      const c = p.clubs[Number(step.dataset.i)];
      const next = (Number(c.balls) || 0) + Number(step.dataset.ballStep) * PRACTICE_BALL_STEP;
      c.balls = Math.max(0, next);
      return rerender();
    }

    const remove = event.target.closest("[data-remove-club]");
    if (remove) { p.clubs.splice(Number(remove.dataset.removeClub), 1); return rerender(); }

    const rating = event.target.closest("[data-practice-rating]");
    if (rating) {
      const n = Number(rating.dataset.practiceRating);
      p.rating = p.rating === n ? null : n; // tapping the chosen one again clears it
      return rerender();
    }

    if (event.target.closest("#practice-other-add")) {
      const input = document.getElementById("practice-other-club");
      const name = input.value.trim();
      if (name) addClub(name);
      return;
    }

    if (event.target.closest("#practice-save-btn")) saveGolfPractice();
  });

  // Typing updates state without a re-render, so the keyboard stays put.
  root.addEventListener("input", (event) => {
    const t = event.target;
    if (t.id === "practice-focus") p.focus = t.value;
    else if (t.id === "practice-venue") p.venue = t.value;
    else if (t.id === "practice-total") p.totalBalls = t.value.replace(/\D/g, "");
    else if (t.id === "practice-date") p.date = t.value;
    else if (t.id === "practice-notes") p.notes = t.value;
    else if (t.dataset.clubBalls !== undefined) {
      p.clubs[Number(t.dataset.clubBalls)].balls = t.value.replace(/\D/g, "");
      const out = document.getElementById("practice-total-out");
      // The total switches between a typed field and a live sum, which needs
      // a re-render; once it's already a sum, just update the number.
      if (out && practiceClubBalls(p.clubs)) out.textContent = practiceClubBalls(p.clubs);
    }
    savePracticeProgress();
  });
  // Changing a club's count to/from zero changes which total is shown.
  root.addEventListener("change", (event) => {
    if (event.target.dataset.clubBalls !== undefined) rerender();
  });
  document.getElementById("practice-other-club").addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); document.getElementById("practice-other-add").click(); }
  });

  function addClub(name) {
    const existing = p.clubs.findIndex(c => c.club.toLowerCase() === name.toLowerCase());
    if (existing === -1) p.clubs.push({ club: name, balls: "" });
    rerender();
    const index = existing === -1 ? p.clubs.length - 1 : existing;
    document.querySelector(`[data-club-balls="${index}"]`)?.focus();
  }

  function rerender() {
    savePracticeProgress();
    renderPracticeForm();
  }
}

async function saveGolfPractice() {
  const p = golfPractice;
  const userId = await ensureSignedIn();
  if (!userId) {
    alert("Couldn't verify your session — try again.");
    return;
  }
  if (!p.date) {
    alert("Add a date for this session.");
    return;
  }

  const clubs = p.clubs.filter(c => c.club.trim());
  const detail = {
    practice_type: p.type,
    focus: p.focus.trim() || null,
    venue: p.venue.trim() || null,
    total_balls: practiceTotalBalls(p)
  };
  const matchFields = { date: p.date, match_rating: p.rating || null, notes: p.notes.trim() || null };
  const clubRows = (matchId) => clubs.map((c, i) => ({
    match_id: matchId, position: i + 1, club: c.club.trim(), balls: c.balls === "" ? null : Number(c.balls)
  }));

  if (p.editingMatchId) {
    const matchId = p.editingMatchId;
    const { error: matchError } = await supabaseClient.from("matches").update(matchFields).eq("id", matchId);
    if (matchError) {
      console.error("Failed to update practice:", matchError);
      alert("Something went wrong updating this session — check the console.");
      return;
    }
    const { error: detailError } = await supabaseClient.from("golf_practice").update(detail).eq("match_id", matchId);
    if (detailError) {
      console.error("Failed to update practice details:", detailError);
      alert("The date and notes saved, but the practice details didn't. Try saving again.");
      return;
    }
    // Replace the club list wholesale: simpler than diffing, and it's a handful of rows.
    const { error: deleteError } = await supabaseClient.from("golf_practice_clubs").delete().eq("match_id", matchId);
    const { error: clubsError } = deleteError || !clubs.length
      ? { error: deleteError }
      : await supabaseClient.from("golf_practice_clubs").insert(clubRows(matchId));
    if (clubsError) {
      console.error("Failed to update practice clubs:", clubsError);
      alert("The session saved, but the club list couldn't be updated. Try saving again.");
      return;
    }
  } else {
    const { data: matchRow, error: matchError } = await supabaseClient
      .from("matches")
      .insert({ user_id: userId, sport: "golf", ...matchFields })
      .select()
      .single();
    if (matchError) {
      console.error("Failed to save practice:", matchError);
      alert("Something went wrong saving this session — check the console.");
      return;
    }

    const { error: detailError } = await supabaseClient.from("golf_practice").insert({ match_id: matchRow.id, ...detail });
    const { error: clubsError } = detailError || !clubs.length
      ? { error: null }
      : await supabaseClient.from("golf_practice_clubs").insert(clubRows(matchRow.id));

    // Same rule as rounds: never leave a matches row without its details.
    // Undo the half-save and keep the draft so nothing typed is lost.
    if (detailError || clubsError) {
      console.error("Failed to save practice details:", detailError || clubsError);
      await supabaseClient.from("matches").delete().eq("id", matchRow.id);
      alert("Something went wrong saving this session, so nothing was saved. Everything you entered is still here; try again.");
      return;
    }
    clearPracticeProgress();
  }

  golfPractice = null;
  matches = await loadMatchesFromSupabase();
  currentDetailMatchId = null;
  renderView();
  closeEntryScreen();
}

// The breakdown on the detail page and friends' cards: one line per club.
function renderGolfPracticeDetailHtml(match) {
  const clubs = match.clubs || [];
  const most = clubs.reduce((b, c) => ((Number(c.balls) || 0) > (Number(b?.balls) || 0) ? c : b), null);
  return `
    <div class="stats" style="margin-top:12px;">
      <div><span class="stat-value num">${clubs.length}</span><p class="label">Club${clubs.length === 1 ? "" : "s"}</p></div>
      ${most && Number(most.balls) ? `<div><span class="stat-value" style="font-size:1rem;">${escapeHtml(most.club)}</span><p class="label">Most used</p></div>` : ""}
    </div>
    ${clubs.length ? `
      <ul class="detail-list practice-club-list">
        ${clubs.map(c => `<li><span>${escapeHtml(c.club)}</span><span class="num">${Number.isFinite(c.balls) ? `${c.balls} ball${c.balls === 1 ? "" : "s"}` : ""}</span></li>`).join("")}
      </ul>` : ""}
  `;
}
