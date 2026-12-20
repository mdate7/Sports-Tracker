let gymSession = null; // { type, name, sets: [set, ...], editingMatchId?, repeatedFrom? }
// set = { exercise, muscleGroup, measure: "reps" | "time", weight, reps, rounds,
//         duration (seconds), distance (km), block }. Unused fields stay "".
// block = null, or { id, kind: "intervals" | "amrap" | "core" | "stretch", work, rest, rounds } when
// the set came from the workout timer: every set of one run shares the same
// block, so the run shows (and saves) as one Intervals/AMRAP card.

const GYM_TYPES = [
  { id: "strength", label: "Strength" },
  { id: "hiit", label: "HIIT" },
  { id: "class", label: "Class" },
  { id: "cardio", label: "Cardio" }
];
// Quick ones (gym-quick.js): a length and what you did, no sets.
const GYM_QUICK = [{ id: "core", label: "Core" }, { id: "stretch", label: "Stretch" }];
const gymTypeLabel = (id) => [...GYM_TYPES, ...GYM_QUICK].find(t => t.id === id)?.label || id || "Session";
const isGymQuick = (block) => GYM_QUICK.some(k => k.id === block?.kind);
// A session that's only a quick core or stretch.
const gymQuickOnly = (sets) => !!(sets || []).length && sets.every(s => isGymQuick(s.block));
const gymQuickMinutes = (block) => Math.max(1, Math.round((Number(block.work) || 0) / 60));
// Timed exercise by exercise (it has rounds), rather than just a length.
const gymQuickTimed = (block) => isGymQuick(block) && Number(block.rounds) > 0;
// Seconds of each go at one exercise.
const gymQuickEach = (s) => Math.round((Number(s.duration) || 0) / (Number(s.rounds) || 1));
// What was done in one, or [] if it wasn't said (its one row is then just "Core").
const gymQuickMoves = (sets) => sets.map(s => String(s.exercise || "").trim()).filter(x => x && x !== gymTypeLabel(sets[0].block.kind));

function blankGymSet(measure = "reps") {
  return { exercise: "", muscleGroup: "", measure, weight: "", reps: "", rounds: "", duration: "", distance: "", block: null };
}

function newBlockId() {
  return (crypto.randomUUID && crypto.randomUUID()) || `b-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Sets in display order, as groups: one per timer block (all its sets
// together), and runs of ordinary sets in between.
function gymSetGroups(sets) {
  const groups = [];
  (sets || []).forEach(s => {
    const id = s.block?.id || null;
    const last = groups[groups.length - 1];
    if (last && (last.block?.id || null) === id) last.sets.push(s);
    else groups.push({ block: id ? s.block : null, sets: [s] });
  });
  return groups;
}

// One line for a block: "Intervals · 45s on / 15s off · 4 rounds",
// "Intervals · 60s each · 1 round" (no rest), "AMRAP 12 min · 5 rounds".
function gymBlockTitle(block) {
  if (isGymQuick(block)) return `${gymTypeLabel(block.kind)} · ${gymQuickMinutes(block)} min`;
  const r = Number(block.rounds) || 0;
  const rounds = r ? ` · ${r} round${r === 1 ? "" : "s"}` : "";
  if (block.kind === "amrap") return `AMRAP ${Math.round((Number(block.work) || 0) / 60)} min${rounds}`;
  const rest = Number(block.rest) || 0;
  return `Intervals · ${block.work}s ${rest ? `on / ${rest}s off` : "each"}${rounds}`;
}

// One exercise inside a block: "10 reps × 4", or "3:00 (4 × 45s)".
function gymBlockLine(s, block) {
  const n = Number(s.rounds) || 0;
  if (s.measure === "time") {
    const each = block.kind === "intervals" && n > 1 ? ` (${n} × ${block.work}s)` : "";
    return `${formatDuration(s.duration)}${each}`;
  }
  const load = Number(s.weight) ? `${s.weight}kg × ` : "";
  if (!s.reps) return n ? `${n} round${n === 1 ? "" : "s"}` : "";
  return `${load}${s.reps} reps${n > 1 ? ` × ${n}` : ""}`;
}

// How long a block took: an AMRAP is its countdown; intervals add up the
// exercises' times (reps-based intervals have none, so no total is shown).
function gymBlockSeconds(block, sets) {
  if (block.kind === "amrap" || isGymQuick(block)) return Number(block.work) || 0;
  return sets.reduce((sum, s) => sum + (s.measure === "time" ? Number(s.duration) || 0 : 0), 0);
}

// A core or stretch in words: "Plank 45s, Dead bug 30s", or the names alone
// when the times are all the same, and "45s each · 15s rest · 3 rounds".
function gymQuickWords(block, sets) {
  if (!gymQuickTimed(block)) return { moves: gymQuickMoves(sets).join(", "), shape: "" };
  const same = new Set(sets.map(gymQuickEach)).size === 1;
  const r = Number(block.rounds);
  return {
    moves: (same ? gymQuickMoves(sets) : sets.map(s => `${s.exercise} ${gymSecs(gymQuickEach(s))}`)).join(", "),
    shape: [same ? `${gymSecs(gymQuickEach(sets[0]))} each` : "", Number(block.rest) ? `${gymSecs(block.rest)} rest` : "", `${r} round${r === 1 ? "" : "s"}`].filter(Boolean).join(" · ")
  };
}

// A timer run is one block: a title with its total time, then just the
// exercise names. Each row's value is only shown when they differ, since
// "1:00" on every line of a 60s-each circuit says nothing the title doesn't.
function gymBlockCardHtml(block, sets) {
  if (isGymQuick(block)) {
    const { moves, shape } = gymQuickWords(block, sets);
    return `
    <div class="gym-quick">
      <span class="gym-quick__min num">${gymQuickMinutes(block)}<small>min</small></span>
      <span class="gym-quick__main">
        <span class="gym-quick__title">${gymTypeLabel(block.kind)}</span>
        ${moves ? `<span class="gym-quick__moves">${escapeHtml(moves)}</span>` : ""}
        ${shape ? `<span class="gym-quick__moves">${shape}</span>` : ""}
      </span>
    </div>`;
  }
  const lines = sets.map(s => gymBlockLine(s, block));
  const showLines = new Set(lines).size > 1 || block.kind === "amrap";
  const total = gymBlockSeconds(block, sets);
  const label = block.kind === "amrap" ? "AMRAP" : "Intervals";
  const r = Number(block.rounds) || 0;
  const rest = Number(block.rest) || 0;
  const detail = [
    block.kind === "amrap" ? "" : `${block.work}s ${rest ? `on / ${rest}s off` : "each"}`,
    r ? `${r} round${r === 1 ? "" : "s"}` : ""
  ].filter(Boolean).join(" · ");
  return `
    <div class="gym-block">
      <div class="gym-block__head">
        <p class="gym-block__title">${label}</p>
        ${total ? `<span class="num gym-block__total">${formatDuration(total)}</span>` : ""}
      </div>
      <p class="gym-block__meta">${escapeHtml([`${sets.length} exercise${sets.length === 1 ? "" : "s"}`, detail].filter(Boolean).join(" · "))}</p>
      ${sets.map((s, i) => `
        <div class="gym-block__row">
          <span class="gym-block__ex">${escapeHtml(s.exercise || "Unnamed")}</span>
          ${showLines ? `<span class="num gym-block__val">${escapeHtml(lines[i])}</span>` : ""}
        </div>`).join("")}
    </div>`;
}

// How a session counts, used everywhere a number of sets is shown. Each
// ordinary row is one set, even when it's logged "× 3 rounds" (Mihir's call:
// the summary counts what was logged, not every round). A timer run is one
// block however many exercises it lists, and isn't counted as sets or exercises.
function gymCounts(sets) {
  const list = sets || [];
  const plain = list.filter(s => !s.block);
  const blocks = new Map();
  const quick = new Map();
  list.forEach(s => { if (s.block?.id) (isGymQuick(s.block) ? quick : blocks).set(s.block.id, isGymQuick(s.block) ? s.block : s.block.kind); });
  return {
    sets: plain.length,
    exercises: new Set(plain.map(s => String(s.exercise || "").trim().toLowerCase()).filter(Boolean)).size,
    blocks: blocks.size,
    blockKinds: [...new Set(blocks.values())],
    quick: [...quick.values()] // core and stretch blocks, counted in minutes
  };
}

// "1 interval block", "2 AMRAPs", "3 timer blocks" (mixed kinds), "10 min core".
function gymBlocksText(counts) {
  const n = counts.blocks;
  const quick = (counts.quick || []).map(b => `${gymQuickMinutes(b)} min ${b.kind}`).join(" + ");
  if (!n) return quick;
  const kind = counts.blockKinds.length === 1 ? counts.blockKinds[0] : null;
  const noun = kind === "amrap" ? "AMRAP" : kind === "intervals" ? "interval block" : "timer block";
  return [`${n} ${noun}${n === 1 ? "" : "s"}`, quick].filter(Boolean).join(" + ");
}

// "15 sets", "15 sets + 1 interval block", or "1 AMRAP" alone.
function gymCountText(sets) {
  const c = gymCounts(sets);
  return [c.sets ? `${c.sets} set${c.sets === 1 ? "" : "s"}` : "", gymBlocksText(c)].filter(Boolean).join(" + ") || "0 sets";
}

// "25" → 25 min, "25:30" → 25m30s, "1:05:00" → 1h5m. Returns seconds, or "" if unreadable.
function parseDuration(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  const parts = t.split(":").map(Number);
  if (parts.some(n => !Number.isFinite(n) || n < 0)) return "";
  if (parts.length === 1) return Math.round(parts[0] * 60);
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return "";
}

function formatDuration(seconds) {
  if (seconds === "" || seconds === null || seconds === undefined) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const sec = String(seconds % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// "45s", "1:30".
const gymSecs = (n) => (Number(n) < 60 ? `${Number(n) || 0}s` : formatDuration(Number(n)));

// One line describing a set, used on the feed, detail screen and repeat list.
function describeGymSet(s) {
  if (s.measure === "time") {
    const bits = [];
    if (s.duration) bits.push(formatDuration(s.duration));
    if (s.distance) bits.push(`${Number(s.distance).toLocaleString("en-GB", { maximumFractionDigits: 2 })} km`);
    if (s.rounds && s.rounds > 1) bits.push(`${s.rounds} rounds`);
    return bits.join(" · ") || "Time / distance";
  }
  return `${s.weight ? `${s.weight}kg × ` : ""}${s.reps || 0} reps${s.rounds && s.rounds > 1 ? ` × ${s.rounds} rounds` : ""}`;
}

// Muscle groups in the order they were first trained, ignoring case and blanks.
function gymMuscleGroups(sets) {
  const seen = new Map();
  (sets || []).forEach(s => {
    const g = String(s.muscleGroup || "").trim();
    if (g && !seen.has(g.toLowerCase())) seen.set(g.toLowerCase(), g[0].toUpperCase() + g.slice(1));
  });
  return [...seen.values()];
}

// What a session is called everywhere: its name if it has one, otherwise the
// muscle groups trained, otherwise just the type.
function gymSessionTitle(session) {
  const name = String(session.sessionName ?? session.name ?? "").trim();
  if (name) return name;
  const groups = gymMuscleGroups(session.sets);
  if (groups.length) return groups.slice(0, 3).join(" · ") + (groups.length > 3 ? ` +${groups.length - 3}` : "");
  return gymTypeLabel(session.type);
}

// Muscle groups are typed freely, so they're matched on how the word starts.
// The area names are short enough for a calendar day.
const GYM_AREAS = [
  ["Chest", /\b(chest|pec)/],
  ["Back", /\b(back|lat\b|lats\b|rhomboid|trap|row)/],
  ["Delts", /\b(shoulder|delt)/],
  ["Arms", /\b(arm|bi\b|bis\b|tri\b|tris\b|bicep|tricep|forearm|grip)/],
  ["Legs", /\b(leg|quad|ham|glute|cal[fv]|thigh|hip|adductor|abductor|lower body)/],
  ["Core", /\b(core|ab\b|abs\b|abdom|oblique|lower back)/],
  ["Push", /\bpush\b/],
  ["Pull", /\bpull\b/],
  ["Upper", /\bupper body|\bupper\b(?! back)/],
  ["Full", /\b(full|whole|total)[ -]?body/]
];
function gymAreasIn(text) {
  const t = String(text || "").toLowerCase();
  const found = GYM_AREAS.filter(([, words]) => words.test(t)).map(([area]) => area);
  // "Lower back" is core work here, not a back day.
  return /\blower back\b/.test(t) ? found.filter(a => a !== "Back") : found;
}

// The part of the body a session was mostly about, in one short word, or ""
// if it doesn't say. The session's name wins if it names one area ("Leg day").
// Otherwise it's the area with at least half the sets; failing that, "Upper"
// or "Full".
function gymFocus(session) {
  // "Stretch" is too long for a calendar day.
  if (gymQuickOnly(session.sets)) return session.sets[0].block.kind === "stretch" ? "Flex" : "Core";
  const named = gymAreasIn(session.sessionName ?? session.name);
  if (named.length === 1) return named[0];
  const sets = new Map();
  let total = 0;
  (session.sets || []).forEach(s => {
    const areas = gymAreasIn(s.muscleGroup);
    const n = Math.max(1, Number(s.rounds) || 1);
    areas.forEach(a => sets.set(a, (sets.get(a) || 0) + n / areas.length));
    if (areas.length) total += n;
  });
  if (!total) return "";
  const [top, most] = [...sets].sort((a, b) => b[1] - a[1])[0];
  if (most >= total / 2) return top;
  // A bit of core at the end doesn't make an upper-body day a full-body one.
  return sets.has("Legs") || sets.has("Full") ? "Full" : "Upper";
}

function getDistinctGymValues(key) {
  const values = matches
    .filter(m => m.sport === "gym")
    .flatMap(m => m.sets || [])
    .map(s => s[key])
    .filter(Boolean);
  return [...new Set(values)];
}

const normExercise = (name) => String(name || "").trim().toLowerCase();

// The most recent set of an exercise, for suggestions: earlier in this
// session first (the set you just did), otherwise the last set of it in your
// latest past session. The session being edited doesn't count as "past".
function lastSetFor(exercise, beforeIndex) {
  const name = normExercise(exercise);
  if (!name || !gymSession) return null;
  const filled = (s) => s.weight !== "" || s.reps !== "" || s.duration !== "" || s.distance !== "";
  const here = gymSession.sets.slice(0, beforeIndex).reverse().find(s => normExercise(s.exercise) === name && filled(s));
  if (here) return { set: here, date: null };
  const sessions = matches
    .filter(m => m.sport === "gym" && m.id !== gymSession.editingMatchId)
    .sort((x, y) => (y.date || "").localeCompare(x.date || ""));
  for (const m of sessions) {
    const hits = (m.sets || []).filter(s => normExercise(s.exercise) === name && !isGymQuick(s.block));
    if (hits.length) return { set: hits[hits.length - 1], date: m.date };
  }
  return null;
}

// The muscle group this exercise is usually logged under: this session's,
// else the most recent one recorded for it.
function muscleGroupFor(exercise) {
  const name = normExercise(exercise);
  if (!name) return "";
  const pick = (sets) => (sets || []).filter(s => normExercise(s.exercise) === name && String(s.muscleGroup || "").trim()).pop();
  const here = pick(gymSession?.sets);
  if (here) return here.muscleGroup;
  const sessions = matches.filter(m => m.sport === "gym").sort((x, y) => (y.date || "").localeCompare(x.date || ""));
  for (const m of sessions) {
    const hit = pick(m.sets);
    if (hit) return hit.muscleGroup;
  }
  return "";
}

// How an exercise was measured last time, so typing "Rowing" flips the set
// to time/distance without being asked.
function lastMeasureFor(exercise) {
  const name = String(exercise || "").trim().toLowerCase();
  if (!name) return null;
  const sessions = matches.filter(m => m.sport === "gym").sort((x, y) => (y.date || "").localeCompare(x.date || ""));
  for (const m of sessions) {
    const hit = (m.sets || []).find(s => (s.exercise || "").trim().toLowerCase() === name && !isGymQuick(s.block));
    if (hit) return hit.measure || "reps";
  }
  return null;
}

function copySetsForRepeat(sets) {
  // Blocks keep their shape when repeated, but get a fresh id each copy.
  const fresh = new Map();
  return (sets || []).map(s => {
    const copy = { ...blankGymSet(s.measure || "reps"), ...s, measure: s.measure || "reps" };
    if (s.block?.id) {
      if (!fresh.has(s.block.id)) fresh.set(s.block.id, { ...s.block, id: newBlockId() });
      copy.block = fresh.get(s.block.id);
    }
    return copy;
  });
}

// --- Rest timer ---------------------------------------------------------------
// A bar pinned to the bottom of the exercise screen. It lives outside the form
// (which is rebuilt on every edit) and counts down from a fixed end time, so
// re-renders and switching apps don't lose it.
const rest = { endAt: null, duration: null, interval: null, doneTimer: null, audio: null };

function restBarEl() {
  let bar = document.getElementById("rest-timer");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "rest-timer";
    bar.className = "rest-bar";
    bar.setAttribute("role", "timer");
    bar.hidden = true;
    document.body.appendChild(bar);
    bar.addEventListener("click", onRestBarClick);
    document.addEventListener("visibilitychange", () => { if (rest.endAt) tickRest(); });
  }
  return bar;
}

function lastRestPreset() {
  try { return Number(localStorage.getItem("gymRestSeconds")) || 90; } catch (e) { return 90; }
}

function showRestBar() {
  const bar = restBarEl();
  bar.hidden = false;
  document.body.classList.add("rest-bar-on");
  paintRest();
}

function hideRestBar() {
  const bar = document.getElementById("rest-timer");
  if (bar) bar.hidden = true;
  document.body.classList.remove("rest-bar-on");
}

function paintRest(state) {
  const bar = restBarEl();
  if (state === "done") {
    bar.dataset.state = "done";
    bar.innerHTML = `
      <span class="rest-bar__done">Rest over</span>
      <button type="button" class="chip" data-rest-start="${rest.duration}">Again</button>
      <button type="button" class="chip" data-rest-dismiss>OK</button>`;
    return;
  }
  if (rest.endAt) {
    const left = Math.max(0, Math.ceil((rest.endAt - Date.now()) / 1000));
    const pct = rest.duration ? Math.min(100, 100 * (1 - left / rest.duration)) : 0;
    bar.dataset.state = "running";
    bar.innerHTML = `
      <span class="rest-bar__time num" aria-live="off">${formatDuration(left)}</span>
      <span class="rest-bar__track" aria-hidden="true"><i style="width:${pct}%"></i></span>
      <button type="button" class="chip" data-rest-add="-15" aria-label="Take off 15 seconds">−15s</button>
      <button type="button" class="chip" data-rest-add="15" aria-label="Add 15 seconds">+15s</button>
      <button type="button" class="chip" data-rest-stop>Stop</button>`;
    return;
  }
  // One button, for the length you last used. −15s and +15s while it runs
  // change that length, so there's no list of times to choose from.
  const last = lastRestPreset();
  bar.dataset.state = "idle";
  bar.innerHTML = `<button type="button" class="rest-bar__start" data-rest-start="${last}">Rest <span class="num">${formatDuration(last)}</span></button>`;
}

function startRest(seconds) {
  clearTimeout(rest.doneTimer);
  rest.duration = seconds;
  rest.endAt = Date.now() + seconds * 1000;
  try { localStorage.setItem("gymRestSeconds", String(seconds)); } catch (e) { /* fine */ }
  unlockGymAudio();
  clearInterval(rest.interval);
  rest.interval = setInterval(tickRest, 250);
  paintRest();
}

function stopRest() {
  clearInterval(rest.interval);
  rest.endAt = null;
  paintRest();
}

function tickRest() {
  if (!rest.endAt) return;
  if (Date.now() >= rest.endAt) {
    clearInterval(rest.interval);
    rest.endAt = null;
    restDone();
    return;
  }
  const bar = document.getElementById("rest-timer");
  if (!bar || bar.hidden) return;
  const left = Math.max(0, Math.ceil((rest.endAt - Date.now()) / 1000));
  const time = bar.querySelector(".rest-bar__time");
  const fill = bar.querySelector(".rest-bar__track i");
  if (time) time.textContent = formatDuration(left);
  if (fill) fill.style.width = `${Math.min(100, 100 * (1 - left / rest.duration))}%`;
}

function restDone() {
  paintRest("done");
  // Buzz where the phone supports it (Android); beep everywhere else too.
  try { navigator.vibrate?.([300, 120, 300]); } catch (e) { /* not supported */ }
  gymBeep([[880, 0], [880, 0.28]]);
  rest.doneTimer = setTimeout(() => { if (!rest.endAt) paintRest(); }, 8000);
}

// Sound needs to be unlocked by a tap, so this runs when a timer is started
// rather than when it ends.
function unlockGymAudio() {
  try {
    rest.audio = rest.audio || new (window.AudioContext || window.webkitAudioContext)();
    rest.audio.resume?.();
  } catch (e) { rest.audio = null; }
}

// notes: [[frequency, offset seconds, length seconds?], ...]
function gymBeep(notes) {
  try {
    const ctx = rest.audio;
    if (!ctx || document.visibilityState !== "visible") return;
    notes.forEach(([freq, offset, len = 0.2]) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      const t = ctx.currentTime + offset;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + len + 0.02);
    });
  } catch (e) { /* sound is a nice-to-have */ }
}

function onRestBarClick(event) {
  const start = event.target.closest("[data-rest-start]");
  if (start) { startRest(Number(start.dataset.restStart)); return; }
  const add = event.target.closest("[data-rest-add]");
  if (add && rest.endAt) {
    const change = Number(add.dataset.restAdd);
    rest.endAt += change * 1000;
    rest.duration = Math.max(15, rest.duration + change);
    try { localStorage.setItem("gymRestSeconds", String(rest.duration)); } catch (e) { /* fine */ }
    tickRest();
    return;
  }
  if (event.target.closest("[data-rest-stop]")) { stopRest(); return; }
  if (event.target.closest("[data-rest-dismiss]")) { clearTimeout(rest.doneTimer); paintRest(); }
}

// --- Workout timer: intervals, AMRAP, stopwatch --------------------------------
// A full-screen timer for timed work (core circuits, AMRAPs, plank holds), as
// opposed to the rest bar between sets. Like the rest bar it runs off a start
// time rather than counting ticks, so switching apps or locking the phone
// doesn't make it drift. When it ends, what was done is added to the session as
// time sets, which can be edited like any other set before saving (gym-entry.js).
const GYM_TIMER_LEAD = 5; // seconds of "get ready" before intervals and AMRAP
const gymTimer = { cfg: null, startedAt: 0, pausedAt: 0, pausedMs: 0, count: 0, key: "", beeped: "", ticker: null, finished: false };

function loadGymTimerCfg() {
  const defaults = { mode: "intervals", work: 45, rest: 15, rounds: 8, exercises: "", minutes: 12, name: "", muscle: "" };
  try { return { ...defaults, ...JSON.parse(localStorage.getItem("gymTimerCfg") || "{}") }; } catch (e) { return defaults; }
}

function gymTimerSheetEl() {
  let sheet = document.getElementById("gym-timer-sheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "gym-timer-sheet";
    sheet.className = "sheet";
    sheet.hidden = true;
    sheet.dataset.sport = "gym";
    document.body.appendChild(sheet);
    // One listener for the life of the page; the contents are redrawn freely.
    sheet.addEventListener("click", onGymTimerSheetClick);
  }
  return sheet;
}

function openGymTimerSheet() {
  const sheet = gymTimerSheetEl();
  paintGymTimerSheet(loadGymTimerCfg());
  sheet.hidden = false;
  requestAnimationFrame(() => sheet.classList.add("is-open"));
}

function closeGymTimerSheet() {
  const sheet = document.getElementById("gym-timer-sheet");
  if (!sheet) return;
  sheet.classList.remove("is-open");
  sheet.hidden = true;
}

function paintGymTimerSheet(cfg) {
  const sheet = gymTimerSheetEl();
  const field = (id, label, value, attrs = "") => `
    <div class="field">
      <label class="label" for="${id}">${label}</label>
      <input id="${id}" value="${escapeHtml(value)}" ${attrs}>
    </div>`;
  const muscleOptions = getDistinctGymValues("muscleGroup").map(v => `<option value="${escapeHtml(v)}"></option>`).join("");
  const modeFields = {
    intervals: `
      <div class="set-numbers">
        ${field("gt-work", "Work (sec)", cfg.work, 'type="number" inputmode="numeric" min="1"')}
        ${field("gt-rest", "Rest (sec)", cfg.rest, 'type="number" inputmode="numeric" min="0"')}
        ${field("gt-rounds", "Rounds", cfg.rounds, 'type="number" inputmode="numeric" min="1"')}
      </div>
      ${field("gt-exercises", "Exercises", cfg.exercises, 'type="text" placeholder="e.g. Burpees 10, Plank, Squats 15"')}
      <p class="gt-hint">Add a number for reps: Burpees 10.</p>`,
    amrap: `
      ${field("gt-minutes", "Minutes", cfg.minutes, 'type="number" inputmode="numeric" min="1"')}
      ${field("gt-name", "Name", cfg.name, 'type="text" placeholder="AMRAP"')}
      ${field("gt-amrap-exercises", "Exercises in a round", cfg.amrapExercises || "", 'type="text" placeholder="e.g. Pull-ups 5, Push-ups 10, Squats 15"')}
      `,
    stopwatch: `
      ${field("gt-name", "Exercise", cfg.name, 'type="text" placeholder="e.g. Plank" list="exercise-options"')}
      `
  }[cfg.mode];
  sheet.innerHTML = `
    <div class="sheet__backdrop" data-gt-close></div>
    <div class="sheet__panel" role="dialog" aria-modal="true" aria-labelledby="gt-sheet-title">
      <div class="sheet__head">
        <h2 id="gt-sheet-title" class="sheet__title">Timer</h2>
        <button type="button" class="btn btn--ghost btn--sm" data-gt-close>Close</button>
      </div>
      <div class="sheet__body">
        <div class="chips gt-modes" role="group" aria-label="Timer type">
          ${[["intervals", "Intervals"], ["amrap", "AMRAP"], ["stopwatch", "Stopwatch"]].map(([id, label]) =>
            `<button type="button" class="chip" data-gt-mode="${id}" aria-pressed="${cfg.mode === id}">${label}</button>`).join("")}
        </div>
        ${modeFields}
        <datalist id="gt-muscle-options">${muscleOptions}</datalist>
        ${field("gt-muscle", "Body area", cfg.muscle, 'type="text" list="gt-muscle-options" placeholder="e.g. Core"')}
        <p class="gt-error" id="gt-error" role="alert"></p>
        <button type="button" class="btn" data-gt-start>Start</button>
      </div>
    </div>`;
}

// What's typed in the sheet, merged over the saved settings.
function readGymTimerSheet() {
  const cfg = loadGymTimerCfg();
  const sheet = gymTimerSheetEl();
  cfg.mode = sheet.querySelector('[data-gt-mode][aria-pressed="true"]')?.dataset.gtMode || cfg.mode;
  const v = (id) => document.getElementById(id)?.value;
  const int = (id) => Math.round(Number(v(id)));
  if (v("gt-work") !== undefined) { cfg.work = int("gt-work"); cfg.rest = int("gt-rest"); cfg.rounds = int("gt-rounds"); cfg.exercises = v("gt-exercises").trim(); }
  if (v("gt-minutes") !== undefined) cfg.minutes = Number(v("gt-minutes"));
  if (v("gt-name") !== undefined) cfg.name = v("gt-name").trim();
  if (v("gt-amrap-exercises") !== undefined) cfg.amrapExercises = v("gt-amrap-exercises").trim();
  cfg.muscle = (v("gt-muscle") || "").trim();
  return cfg;
}

function saveGymTimerCfg(cfg) {
  try { localStorage.setItem("gymTimerCfg", JSON.stringify(cfg)); } catch (e) { /* settings just won't stick */ }
}

function onGymTimerSheetClick(event) {
  if (event.target.closest("[data-gt-close]")) { closeGymTimerSheet(); return; }
  const mode = event.target.closest("[data-gt-mode]");
  if (mode) {
    const cfg = readGymTimerSheet();
    cfg.mode = mode.dataset.gtMode;
    saveGymTimerCfg(cfg);
    paintGymTimerSheet(cfg);
    return;
  }
  if (event.target.closest("[data-gt-start]")) {
    const cfg = readGymTimerSheet();
    const problem =
      cfg.mode === "intervals" && !(cfg.work >= 1 && cfg.rest >= 0 && cfg.rounds >= 1) ? "Work and rounds need to be at least 1." :
      cfg.mode === "amrap" && !(cfg.minutes > 0) ? "Set how many minutes." : "";
    if (problem) { document.getElementById("gt-error").textContent = problem; return; }
    saveGymTimerCfg(cfg);
    closeGymTimerSheet();
    startGymTimer(cfg);
  }
}

// "Burpees 10, Plank, Squats x15" → [{ name: "Burpees", reps: 10 }, { name: "Plank", reps: null }, …].
// A trailing number means reps per round; without one, the exercise is timed.
function gymTimerItems(text) {
  return String(text || "").split(/[,\n]/).map(s => s.trim()).filter(Boolean).map(part => {
    const m = part.match(/^(.*?\S)\s*(?:[x×*]\s*)?(\d{1,3})\s*(?:reps?)?$/i);
    return m && m[1].trim() ? { name: m[1].trim(), reps: Number(m[2]) } : { name: part, reps: null };
  });
}

// What the timer shows for each interval: "Burpees × 10", "Plank".
function gymTimerExercises(cfg) {
  if (cfg.quick) return cfg.quick.moves.map(m => m.name);
  return gymTimerItems(cfg.exercises).map(it => (it.reps ? `${it.name} × ${it.reps}` : it.name));
}

// A round is once through the exercise list, so 3 exercises x 4 rounds is
// 12 work intervals. With no list, each interval is a round.
function gymIntervalCount(cfg) {
  return cfg.rounds * Math.max(1, gymTimerExercises(cfg).length);
}

// Seconds of work in interval i. Core and stretch give each exercise its own.
const gymIntervalWork = (cfg, i) => (cfg.quick ? cfg.quick.moves[i % cfg.quick.moves.length].secs : cfg.work);

function gymTimerEl() {
  let el = document.getElementById("gym-timer");
  if (!el) {
    el = document.createElement("div");
    el.id = "gym-timer";
    el.className = "gym-timer";
    el.dataset.sport = "gym";
    el.setAttribute("role", "timer");
    el.hidden = true;
    document.body.appendChild(el);
    el.addEventListener("click", onGymTimerClick);
    document.addEventListener("visibilitychange", () => { if (gymTimer.cfg && !gymTimer.finished) tickGymTimer(); });
  }
  return el;
}

function startGymTimer(cfg) {
  unlockGymAudio();
  Object.assign(gymTimer, { cfg, startedAt: Date.now(), pausedAt: 0, pausedMs: 0, count: 0, key: "", beeped: "", finished: false });
  const el = gymTimerEl();
  el.hidden = false;
  document.body.classList.add("gym-timer-on");
  clearInterval(gymTimer.ticker);
  gymTimer.ticker = setInterval(tickGymTimer, 200);
  tickGymTimer();
}

function gymTimerElapsed() {
  const now = gymTimer.pausedAt || Date.now();
  return Math.max(0, (now - gymTimer.startedAt - gymTimer.pausedMs) / 1000);
}

// Where the timer is at a given number of seconds in. Pure, so it can be
// recomputed from scratch after the phone has been asleep.
function gymTimerState(cfg, elapsed, count) {
  if (cfg.mode === "stopwatch") return { phase: "go", shown: Math.floor(elapsed), progress: null, done: false };
  const t = elapsed - GYM_TIMER_LEAD;
  if (t < 0) return { phase: "ready", shown: Math.ceil(-t), progress: 1 - (-t / GYM_TIMER_LEAD), done: false, left: Math.ceil(-t) };
  if (cfg.mode === "amrap") {
    const total = cfg.minutes * 60;
    if (t >= total) return { phase: "done", done: true };
    return { phase: "work", shown: Math.ceil(total - t), progress: t / total, left: Math.ceil(total - t), done: false, count };
  }
  // Walk through the intervals to the one `t` falls in.
  const n = gymIntervalCount(cfg);
  for (let round = 0, start = 0; round < n; round++) {
    const work = gymIntervalWork(cfg, round);
    const restFor = round < n - 1 ? cfg.rest : 0;
    const within = t - start;
    if (within < work + restFor) {
      const working = within < work;
      const left = working ? work - within : work + restFor - within;
      return { phase: working ? "work" : "rest", round, shown: Math.ceil(left), left: Math.ceil(left), progress: 1 - left / (working ? work : restFor), done: false };
    }
    start += work + restFor;
  }
  return { phase: "done", done: true };
}

// Work intervals finished by `elapsed`.
function gymIntervalsDone(cfg, elapsed) {
  const t = elapsed - GYM_TIMER_LEAD;
  const n = gymIntervalCount(cfg);
  let done = 0;
  for (let end = gymIntervalWork(cfg, 0); done < n && t >= end; ) {
    done++;
    end += cfg.rest + gymIntervalWork(cfg, done);
  }
  return done;
}

function tickGymTimer() {
  const cfg = gymTimer.cfg;
  if (!cfg || gymTimer.finished) return;
  const elapsed = gymTimerElapsed();
  const st = gymTimerState(cfg, elapsed, gymTimer.count);
  if (st.done) { finishGymTimer(false); return; }

  // Beeps: short pips for the last three seconds of a phase, a long one when
  // work starts, a low double when rest starts.
  const key = `${st.phase}:${st.round ?? ""}`;
  if (!gymTimer.pausedAt) {
    if (key !== gymTimer.key && gymTimer.key) {
      if (st.phase === "work") gymBeep([[990, 0, 0.45]]);
      else if (st.phase === "rest") gymBeep([[520, 0], [520, 0.25]]);
      if (st.phase !== "ready") try { navigator.vibrate?.(st.phase === "work" ? 400 : [150, 100, 150]); } catch (e) { /* fine */ }
    }
    const pip = `${key}:${st.left}`;
    if (st.left && st.left <= 3 && st.phase !== "go" && gymTimer.beeped !== pip) {
      gymTimer.beeped = pip;
      gymBeep([[660, 0, 0.1]]);
    }
  }
  if (key !== gymTimer.key || gymTimer.pausedChanged) {
    gymTimer.key = key;
    gymTimer.pausedChanged = false;
    paintGymTimer(st);
  }
  const el = document.getElementById("gym-timer");
  const time = el?.querySelector(".gt__time");
  const fill = el?.querySelector(".gt__track i");
  if (time) time.textContent = formatDuration(st.shown);
  if (fill && st.progress !== null) fill.style.width = `${Math.min(100, st.progress * 100)}%`;
}

function paintGymTimer(st) {
  const cfg = gymTimer.cfg;
  const el = gymTimerEl();
  const exercises = gymTimerExercises(cfg);
  const paused = Boolean(gymTimer.pausedAt);
  el.dataset.phase = st.phase;
  const exAt = (i) => exercises.length ? exercises[i % exercises.length] : "";
  let heading = "", eyebrow = "", sub = "", next = "", big = "";
  if (cfg.mode === "intervals") {
    const i = st.phase === "ready" ? 0 : st.round; // which work interval
    const per = Math.max(1, exercises.length);
    const total = gymIntervalCount(cfg);
    heading = cfg.quick ? gymTypeLabel(cfg.quick.kind) : `Intervals · ${cfg.work}s on / ${cfg.rest}s off`;
    eyebrow = { ready: "Get ready", work: "Work", rest: "Rest" }[st.phase];
    sub = st.phase === "rest" ? (exAt(i + 1) ? `Next: ${exAt(i + 1)}` : "Rest") : (exAt(i) || (st.phase === "work" ? "Go" : `${cfg.work}s on`));
    next = `Round ${Math.floor(i / per) + 1} of ${cfg.rounds}` + (exercises.length > 1 ? ` · ${(i % per) + 1} of ${per}` : "") +
      (st.phase === "work" && i + 1 < total && cfg.rest ? ` · then ${cfg.rest}s rest` : "");
  } else if (cfg.mode === "amrap") {
    heading = `AMRAP · ${cfg.minutes} min${cfg.name ? ` · ${cfg.name}` : ""}`;
    eyebrow = st.phase === "ready" ? "Get ready" : "Time left";
    sub = cfg.name || "AMRAP";
    if (st.phase !== "ready") big = `
      <button type="button" class="gt__count" data-gt-round aria-label="Finished a round. ${gymTimer.count} so far">
        <span class="gt__count-n num">${gymTimer.count}</span>
        <span class="gt__count-l">rounds · tap +1</span>
      </button>
      <button type="button" class="chip" data-gt-undo ${gymTimer.count ? "" : "disabled"}>Undo</button>`;
  } else {
    heading = "Stopwatch";
    sub = cfg.name || "Hold";
  }
  el.innerHTML = `
    <div class="gt__top">
      <p class="label">${escapeHtml(heading)}</p>
    </div>
    <div class="gt__main">
      ${eyebrow ? `<p class="label gt__eyebrow">${paused ? "Paused" : eyebrow}</p>` : ""}
      <p class="gt__phase">${escapeHtml(paused && !eyebrow ? "Paused" : sub)}</p>
      <p class="gt__time num">${formatDuration(st.shown)}</p>
      ${st.progress === null ? "" : `<div class="gt__track" aria-hidden="true"><i></i></div>`}
      ${next ? `<p class="gt__next">${escapeHtml(next)}</p>` : ""}
      ${big}
    </div>
    <div class="gt__controls">
      <button type="button" class="btn btn--ghost" data-gt-pause>${paused ? "Resume" : "Pause"}</button>
      <button type="button" class="btn" data-gt-finish>${cfg.mode === "stopwatch" ? "Stop" : "Finish"}</button>
    </div>`;
}

// The sets this run adds to the session. Time is the total time worked, so
// session totals and Insights stay right; rounds says how many.
function gymTimerSets(cfg, elapsed, count) {
  if (cfg.quick) return gymQuickTimedSets(cfg.quick, gymIntervalsDone(cfg, elapsed));
  const muscleGroup = cfg.muscle || "";
  const set = (exercise, duration, rounds) => ({ ...blankGymSet("time"), exercise, muscleGroup, duration: Math.round(duration), rounds: rounds > 1 ? rounds : "" });
  const repsSet = (exercise, reps, rounds) => ({ ...blankGymSet("reps"), exercise, muscleGroup, reps: reps ?? "", rounds: rounds || "" });
  if (cfg.mode === "stopwatch") {
    return elapsed >= 1 ? [set(cfg.name || "Hold", elapsed, 1)] : [];
  }
  if (cfg.mode === "amrap") {
    const worked = Math.min(cfg.minutes * 60, Math.max(0, elapsed - GYM_TIMER_LEAD));
    if (worked < 1) return [];
    const block = { id: newBlockId(), kind: "amrap", work: Math.round(cfg.minutes * 60), rest: 0, rounds: count || 0 };
    const items = gymTimerItems(cfg.amrapExercises);
    if (items.length) {
      // Each exercise in the round, done once per completed round.
      return items.map(it => ({ ...repsSet(it.name, it.reps, count), block }));
    }
    const s = set(cfg.name || "AMRAP", worked, count);
    s.rounds = count || ""; // even 1 round is worth saying for an AMRAP
    return [{ ...s, block }];
  }
  const done = gymIntervalsDone(cfg, elapsed);
  if (!done) return [];
  const items = gymTimerItems(cfg.exercises);
  const per = Math.max(1, items.length);
  // Rounds of the whole list finished; a part-done last round still counts
  // on each exercise's own line below.
  const block = { id: newBlockId(), kind: "intervals", work: cfg.work, rest: cfg.rest, rounds: Math.floor(done / per) || (done ? 1 : 0) };
  if (!items.length) return [{ ...set("Intervals", done * cfg.work, done), block }];
  // Same exercise typed twice is one set; order is the order they were done.
  const tally = new Map();
  for (let i = 0; i < done; i++) {
    const it = items[i % items.length];
    const k = it.name.toLowerCase();
    if (!tally.has(k)) tally.set(k, { it, n: 0 });
    tally.get(k).n++;
  }
  return [...tally.values()].map(({ it, n }) =>
    ({ ...(it.reps ? repsSet(it.name, it.reps, n) : set(it.name, n * cfg.work, n)), block }));
}

function finishGymTimer(early) {
  const cfg = gymTimer.cfg;
  if (!cfg) return;
  const elapsed = early ? gymTimerElapsed() : Infinity;
  gymTimer.finished = true;
  clearInterval(gymTimer.ticker);
  if (!early) {
    gymBeep([[990, 0, 0.15], [990, 0.22, 0.15], [1320, 0.44, 0.5]]);
    try { navigator.vibrate?.([300, 120, 300, 120, 500]); } catch (e) { /* fine */ }
  }
  const sets = gymTimerSets(cfg, elapsed, gymTimer.count);
  gymTimer.pending = sets;
  const alone = cfg.quick && gymSession?.quick; // a core or stretch by itself
  const el = gymTimerEl();
  el.dataset.phase = "done";
  el.innerHTML = `
    <div class="gt__main">
      <p class="gt__phase">${early ? "Stopped" : "Done"}</p>
      ${sets.length ? `
        <p class="gt__next">${alone ? "Save this?" : "Add this to your session?"}</p>
        <div class="card gt__result">
          ${gymSetGroups(sets).map(g => g.block ? gymBlockCardHtml(g.block, g.sets) : g.sets.map(s => `
            <div class="review-ex">
              <div class="review-ex__head">
                <span class="review-ex__name">${escapeHtml(s.exercise)}</span>
                ${s.muscleGroup ? `<span class="label">${escapeHtml(s.muscleGroup)}</span>` : ""}
              </div>
              <div class="review-ex__sets"><span class="set-pill num">${escapeHtml(describeGymSet(s))}</span></div>
            </div>`).join("")).join("")}
        </div>
        `
      : `<p class="gt__next">Nothing to log: nothing was finished.</p>`}
    </div>
    <div class="gt__controls">
      <button type="button" class="btn btn--ghost" data-gt-discard>${!sets.length ? "Close" : alone ? "Don't save" : "Don't add"}</button>
      ${sets.length ? `<button type="button" class="btn" data-gt-add>${alone ? "Save" : sets[0].block ? "Add to session" : "Add set"}</button>` : ""}
    </div>`;
}

function closeGymTimer() {
  clearInterval(gymTimer.ticker);
  gymTimer.cfg = null;
  gymTimer.pending = null;
  const el = document.getElementById("gym-timer");
  if (el) { el.hidden = true; el.innerHTML = ""; }
  document.body.classList.remove("gym-timer-on");
  closeGymTimerSheet();
}

function onGymTimerClick(event) {
  if (event.target.closest("[data-gt-round]")) {
    gymTimer.count++;
    try { navigator.vibrate?.(40); } catch (e) { /* fine */ }
    const n = document.querySelector(".gt__count-n");
    if (n) n.textContent = gymTimer.count;
    const undo = document.querySelector("[data-gt-undo]");
    if (undo) undo.disabled = false;
    return;
  }
  if (event.target.closest("[data-gt-undo]")) {
    gymTimer.count = Math.max(0, gymTimer.count - 1);
    gymTimer.pausedChanged = true;
    tickGymTimer();
    return;
  }
  if (event.target.closest("[data-gt-pause]")) {
    if (gymTimer.pausedAt) { gymTimer.pausedMs += Date.now() - gymTimer.pausedAt; gymTimer.pausedAt = 0; }
    else gymTimer.pausedAt = Date.now();
    gymTimer.pausedChanged = true;
    tickGymTimer();
    return;
  }
  if (event.target.closest("[data-gt-finish]")) { finishGymTimer(true); return; }
  if (event.target.closest("[data-gt-discard]")) { closeGymTimer(); return; }
  if (event.target.closest("[data-gt-add]")) {
    const sets = gymTimer.pending || [];
    const quick = gymTimer.cfg?.quick;
    closeGymTimer();
    if (!gymSession) return;
    if (quick) { gymQuickKeep(sets, quick.id); return; }
    gymSession.sets.push(...sets);
    gymEntryGo(null); // the overview, where it can be seen and changed
  }
}

// --- Review ------------------------------------------------------------------

// Exercises in the order first done, each with its sets, plus anything that
// looks unfinished, for the review step before saving.
function summariseGymSession(sets) {
  const byExercise = [];
  const problems = [];
  sets.forEach((s, i) => {
    const name = String(s.exercise || "").trim();
    if (!name) problems.push({ i, text: s.block ? "An exercise in the timer block has no name" : `Set ${i + 1} has no exercise name` });
    // A timer block's sets are complete by definition (an AMRAP exercise
    // can be logged as rounds only), so they're never flagged as empty.
    const empty = !s.block && (s.measure === "time" ? !s.duration && !s.distance : !s.reps);
    if (empty) problems.push({ i, text: `Set ${i + 1}${name ? ` (${name})` : ""} has no ${s.measure === "time" ? "time or distance" : "reps"}` });
    if (s.block) return; // shown as its own block card
    const key = name.toLowerCase() || `__unnamed${i}`;
    let group = byExercise.find(g => g.key === key);
    if (!group) { group = { key, name: name || "Unnamed", muscle: s.muscleGroup, sets: [] }; byExercise.push(group); }
    group.sets.push(s);
  });
  const blocks = gymSetGroups(sets).filter(g => g.block);
  const volume = sets.reduce((sum, s) => sum + (s.measure !== "time" ? (Number(s.weight) || 0) * (Number(s.reps) || 0) * (Number(s.rounds) || 1) : 0), 0);
  const seconds = sets.reduce((sum, s) => sum + (s.measure === "time" ? Number(s.duration) || 0 : 0), 0);
  const km = sets.reduce((sum, s) => sum + (s.measure === "time" ? Number(s.distance) || 0 : 0), 0);
  return { byExercise, blocks, problems, volume, seconds, km };
}

function shortSetLabel(s) {
  if (s.measure === "time") {
    return [s.duration ? formatDuration(s.duration) : "", s.distance ? `${Number(s.distance).toLocaleString("en-GB", { maximumFractionDigits: 2 })} km` : "",
      s.rounds && s.rounds > 1 ? `×${s.rounds}` : ""].filter(Boolean).join(" · ") || "–";
  }
  const base = s.weight ? `${s.weight}×${s.reps || "?"}` : `${s.reps || "?"} reps`;
  return s.rounds && s.rounds > 1 ? `${base} ×${s.rounds}` : base;
}

// What gets written to gym_sets. A set stores only the fields for its measure,
// so a set switched from reps to time doesn't keep stale weights.
function gymSetRow(set, index, matchId) {
  const isTime = set.measure === "time";
  const num = (v) => (v === "" || v === null || v === undefined ? null : Number(v));
  return {
    match_id: matchId,
    set_number: index + 1,
    exercise: set.exercise,
    muscle_group: set.muscleGroup,
    measure: isTime ? "time" : "reps",
    weight: isTime ? null : num(set.weight),
    reps: isTime ? null : num(set.reps),
    rounds: num(set.rounds), // time sets use it too: interval blocks and AMRAPs
    duration_seconds: isTime ? num(set.duration) : null,
    distance_m: isTime && set.distance !== "" ? Math.round(Number(set.distance) * 1000) : null,
    // Timer blocks: every set of one run carries the same block fields.
    block_id: set.block?.id || null,
    block_kind: set.block?.kind || null,
    block_work_seconds: set.block ? num(set.block.work) : null,
    block_rest_seconds: set.block ? num(set.block.rest) : null,
    block_rounds: set.block ? num(set.block.rounds) : null
  };
}

function saveSessionProgress() {
  localStorage.setItem("inProgressGymSession", JSON.stringify(gymSession));
}

function clearSessionProgress() {
  localStorage.removeItem("inProgressGymSession");
}
