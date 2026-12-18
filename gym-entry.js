// Logging a gym session, one exercise at a time, the way golf does one hole
// at a time. Four screens, all drawn into the form:
//
//   setup     pick a type, or repeat a recent session
//   picker    choose the next exercise (your usual ones, or type a new one)
//   exercise  big steppers for weight and reps, and "Log set"
//   overview  everything so far, then date, rating, notes and Save
//
// gymSession (gym.js) holds the session. On top of its sets it has:
//   entry  what's on screen: null for the overview, { pick: true } for the
//          picker, { blockId } for a timer block, or an exercise:
//          { name, muscleGroup, measure, draft, editing, dirty }.
//          draft is what the steppers show; it only becomes a set when it's
//          logged, so opening an exercise never leaves an empty set behind.
//          editing is the index of the set being changed, or null for a new one.
//   extra  { date, rating, notes } typed on the overview, so going back to
//          an exercise doesn't lose them.
// A repeated session's sets start as `todo`: last time's numbers, waiting to
// be logged. gymKeptSets decides what happens to any that never are.
//
// Loads after gym.js. Functions are prefixed `gymEntry` unless another file
// calls them (buildGymSetup, renderGymSets, repeatGymSession, editGymSession).

const GYM_USUAL_AREAS = ["Chest", "Back", "Shoulders", "Arms", "Legs", "Core"];

const gymDatalist = () => `<datalist id="exercise-options">${getDistinctGymValues("exercise").map(v => `<option value="${escapeHtml(v)}"></option>`).join("")}</datalist>`;
const gymSetsWord = (n) => `${n} set${n === 1 ? "" : "s"}`;
const gymIsBlank = (s) => !s.block && !String(s.exercise || "").trim() && !s.weight && !s.reps && !s.duration && !s.distance;

// --- Setup ---------------------------------------------------------------------

function buildGymSetup() {
  // Most recent first. A named session (e.g. "Push day") appears once, as its
  // latest version, so a regular routine doesn't fill the whole list.
  const seenNames = new Set();
  const recent = matches
    .filter(m => m.sport === "gym" && (m.sets || []).length)
    .sort((x, y) => (y.date || "").localeCompare(x.date || ""))
    .filter(m => {
      const name = String(m.sessionName || "").trim().toLowerCase();
      if (!name) return true;
      if (seenNames.has(name)) return false;
      seenNames.add(name);
      return true;
    })
    .slice(0, 6);

  form.dataset.sport = "gym";
  form.innerHTML = `
    <p class="label">New</p>
    <div class="gym-types">
      ${GYM_TYPES.map(t => `<button type="button" class="gym-type" data-gym-type="${t.id}">${t.label}</button>`).join("")}
    </div>
    ${recent.length ? `
      <p class="label" style="margin-top:var(--s-5);">Repeat</p>
      <div class="card gym-list">
        ${recent.map(m => gymEntryRowHtml(`data-repeat-session="${m.id}"`, gymSessionTitle(m), [m.date ? formatFixtureDate(m.date) : "", gymCountText(m.sets)].filter(Boolean).join(" · "))).join("")}
      </div>` : ""}`;

  form.querySelectorAll("[data-gym-type]").forEach(btn => btn.addEventListener("click", () => {
    gymSession = { type: btn.dataset.gymType, name: "", sets: [], entry: { pick: true } };
    renderGymSets();
  }));
  form.querySelectorAll("[data-repeat-session]").forEach(btn => btn.addEventListener("click", () => {
    const match = matches.find(m => m.id === btn.dataset.repeatSession);
    if (match) startRepeatSession(match);
  }));
}

const gymEntryRowHtml = (attrs, title, meta) => `
  <button type="button" class="repeat-row" ${attrs}>
    <span class="repeat-row__main">
      <span class="repeat-row__title">${escapeHtml(title)}</span>
      ${meta ? `<span class="repeat-row__meta">${escapeHtml(meta)}</span>` : ""}
    </span>
    <span class="gym-chevron" aria-hidden="true">›</span>
  </button>`;

function startRepeatSession(match) {
  gymSession = {
    type: match.type,
    name: match.sessionName || "",
    sets: copySetsForRepeat(match.sets).map(s => (s.block ? s : { ...s, todo: true })),
    repeatedFrom: match.date || null,
    entry: null
  };
  gymEntrySave();
  renderGymSets();
}

// From a past session's detail screen. Doesn't silently throw away a session
// that's already in progress.
function repeatGymSession(match) {
  if (localStorage.getItem("inProgressGymSession")) {
    const replace = confirm("You already have a gym session in progress. Replace it with a copy of this one?");
    if (!replace) return;
  }
  setView("gym");
  openScreen("Log a session");
  startRepeatSession(match);
}

function editGymSession(match) {
  gymSession = {
    editingMatchId: match.id,
    type: match.type,
    name: match.sessionName || "",
    sets: copySetsForRepeat(match.sets),
    extra: { date: match.date, rating: match.matchRating ?? "", notes: match.notes || "" },
    entry: null
  };
  openScreen("Edit session");
  renderGymSets();
}

// --- The session's state -----------------------------------------------------------

// Keeps an unfinished session for later. Edits to a saved one aren't kept, and
// nor is a session with nothing in it yet.
function gymEntrySave() {
  if (gymSession.editingMatchId) return;
  if (gymSession.sets.length || gymSession.entry?.dirty) saveSessionProgress();
  else clearSessionProgress();
}

// The ordinary exercises in the order first done: [{ key, name, at: [set index] }].
function gymEntryExercises() {
  const found = new Map();
  gymSession.sets.forEach((s, i) => {
    if (s.block) return;
    const key = normExercise(s.exercise);
    if (!found.has(key)) found.set(key, { key, name: s.exercise, at: [] });
    found.get(key).at.push(i);
  });
  return [...found.values()];
}

const gymEntrySetsOf = (name) => gymEntryExercises().find(x => x.key === normExercise(name))?.at || [];

// What will be saved. Sets copied from last time but never logged are left
// out once you've logged any of them; if you haven't touched one, you're
// writing up a session you've already done, so they all count.
function gymKeptSets() {
  const todo = gymSession.sets.filter(s => s.todo);
  const ticking = todo.length && gymSession.sets.some(s => !s.todo && !s.block);
  return ticking && !gymSession.keepTodo ? gymSession.sets.filter(s => !s.todo) : gymSession.sets;
}

// Last session's sets of an exercise, as "60×8, 60×8, 55×10 · 12 Nov".
function gymEntryLastTime(name) {
  const key = normExercise(name);
  const m = matches
    .filter(x => x.sport === "gym" && x.id !== gymSession.editingMatchId)
    .sort((x, y) => (y.date || "").localeCompare(x.date || ""))
    .find(x => (x.sets || []).some(s => !s.block && normExercise(s.exercise) === key));
  if (!m) return "";
  const sets = m.sets.filter(s => !s.block && normExercise(s.exercise) === key);
  const shown = sets.slice(0, 4).map(shortSetLabel).join(", ") + (sets.length > 4 ? "…" : "");
  return `${shown}${m.date ? ` · ${formatFixtureDate(m.date)}` : ""}`;
}

const gymEntryDraftOf = (s) => ({ weight: s?.weight ?? "", reps: s?.reps ?? "", rounds: s?.block ? "" : s?.rounds ?? "", duration: s?.duration ?? "", distance: s?.distance ?? "" });

// Opens an exercise on the first set still to log, or ready for a new one
// with the last numbers filled in.
function gymEntryOpen(name, editing = null) {
  const at = gymEntrySetsOf(name);
  const next = editing ?? at.find(i => gymSession.sets[i].todo) ?? null;
  const here = next !== null ? gymSession.sets[next] : at.length ? gymSession.sets[at[at.length - 1]] : null;
  const before = here || lastSetFor(name, 0)?.set || null;
  gymSession.entry = {
    // Your usual spelling, so "bench press" and "Bench press" stay one exercise.
    name: (before?.exercise || name).trim(),
    muscleGroup: here?.muscleGroup || muscleGroupFor(name) || "",
    measure: here?.measure || lastMeasureFor(name) || (["cardio", "class"].includes(gymSession.type) ? "time" : "reps"),
    draft: gymEntryDraftOf(before),
    editing: next,
    dirty: false
  };
  gymEntrySave();
  renderGymSets();
  window.scrollTo(0, 0);
}

// --- Which screen --------------------------------------------------------------------

function renderGymSets() {
  // Sessions left unfinished in the old layout can have empty rows.
  gymSession.sets = gymSession.sets.filter(s => !gymIsBlank(s));
  const e = gymSession.entry;
  form.dataset.sport = "gym";
  if (e?.blockId && gymSession.sets.some(s => s.block?.id === e.blockId)) gymEntryBlockScreen();
  else if (e?.draft) gymEntryExerciseScreen();
  else if (e?.pick || !gymSession.sets.length) gymEntryPickerScreen();
  else gymEntryOverviewScreen();
}

function gymEntryGo(entry) {
  if (!gymEntryLeave()) return;
  gymSession.entry = entry;
  gymEntrySave();
  renderGymSets();
  window.scrollTo(0, 0);
}

// The session so far, along the top: tap to jump, + for another.
function gymEntryRailHtml(current) {
  const chips = gymEntryExercises().map(x => {
    const left = x.at.filter(i => gymSession.sets[i].todo).length;
    return { key: x.key, html: `<button type="button" class="chip" data-gym-goto="${escapeHtml(x.name)}" data-sport="gym" aria-pressed="${x.key === current}">${escapeHtml(x.name || "Unnamed")} <span class="num">${left ? `${x.at.length - left}/${x.at.length}` : x.at.length}</span></button>` };
  });
  const entry = gymSession.entry;
  // Picked but nothing logged yet.
  if (entry?.draft && !chips.some(c => c.key === current)) chips.push({ html: `<button type="button" class="chip" data-sport="gym" aria-pressed="true">${escapeHtml(entry.name)}</button>` });
  if (!chips.length) return "";
  return `<div class="rail gym-rail" role="group" aria-label="Exercises in this session">
    ${chips.map(c => c.html).join("")}
    <button type="button" class="chip" data-gym-pick aria-pressed="${!!entry?.pick}" aria-label="Another exercise">+</button>
  </div>`;
}

function gymEntryWireRail() {
  form.querySelectorAll("[data-gym-goto]").forEach(btn => btn.addEventListener("click", () => {
    if (gymEntryLeave()) gymEntryOpen(btn.dataset.gymGoto);
  }));
  form.querySelectorAll("[data-gym-pick]").forEach(btn => btn.addEventListener("click", () => gymEntryGo({ pick: true })));
  form.querySelectorAll("[data-gym-finish]").forEach(btn => btn.addEventListener("click", () => gymEntryGo(null)));
  form.querySelectorAll("[data-gym-timer]").forEach(btn => btn.addEventListener("click", () => { if (gymEntryLeave()) openGymTimerSheet(); }));
  const on = form.querySelector('.gym-rail [aria-pressed="true"]');
  if (on) on.parentElement.scrollLeft = on.offsetLeft - on.parentElement.offsetLeft - 60;
}

// --- Choosing an exercise ------------------------------------------------------------

// Your exercises, the ones you do most in this type of session first.
function gymEntryUsuals() {
  const found = new Map();
  matches.filter(m => m.sport === "gym").sort((x, y) => (y.date || "").localeCompare(x.date || "")).forEach(m => {
    const seen = new Set();
    (m.sets || []).forEach(s => {
      const key = normExercise(s.exercise);
      if (!key || s.block) return;
      if (!found.has(key)) found.set(key, { key, name: s.exercise.trim(), muscle: "", score: 0 });
      const x = found.get(key);
      if (!x.muscle) x.muscle = String(s.muscleGroup || "").trim();
      if (!seen.has(key)) x.score += m.type === gymSession.type ? 3 : 1;
      seen.add(key);
    });
  });
  const here = new Set(gymEntryExercises().map(x => x.key));
  return [...found.values()].filter(x => !here.has(x.key)).sort((a, b) => b.score - a.score)
    .map(x => ({ ...x, area: (gymAreasIn(x.muscle)[0] || x.muscle).replace("Delts", "Shoulders") }));
}

function gymEntryPickerScreen() {
  const usuals = gymEntryUsuals();
  const areas = [...new Set(usuals.map(x => x.area).filter(Boolean))].slice(0, 8);
  const isClass = gymSession.type === "class";
  form.innerHTML = `
    ${gymDatalist()}
    ${gymEntryRailHtml(null)}
    <input type="text" id="gym-find" autocomplete="off" maxlength="60" placeholder="${isClass ? "Class or exercise" : "Exercise"}" aria-label="${isClass ? "Class or exercise" : "Exercise"}">
    ${areas.length > 1 ? `<div class="rail" id="gym-areas" role="group" aria-label="Body area">${areas.map(a => `<button type="button" class="chip" data-gym-area="${escapeHtml(a)}" data-sport="gym" aria-pressed="false">${escapeHtml(a)}</button>`).join("")}</div>` : ""}
    <div class="card gym-list" id="gym-found"></div>
    <div class="gym-foot">
      <button type="button" class="btn btn--ghost" data-gym-timer>Timer</button>
      ${gymSession.sets.length ? `<button type="button" class="btn btn--ghost" data-gym-finish>Finish</button>` : ""}
    </div>`;
  showRestBar();
  if (!gymSession.sets.length) hideRestBar(); // nothing to rest from yet
  gymEntryWireRail();

  const find = document.getElementById("gym-find");
  const list = document.getElementById("gym-found");
  let area = "";
  const paint = () => {
    const typed = find.value.trim();
    const q = typed.toLowerCase();
    const hits = usuals.filter(x => (!area || x.area === area) && x.name.toLowerCase().includes(q)).slice(0, 8);
    const known = usuals.some(x => x.key === q) || gymEntrySetsOf(typed).length;
    const rows = hits.map(x => gymEntryRowHtml(`data-gym-choose="${escapeHtml(x.name)}"`, x.name, gymEntryLastTime(x.name)));
    if (typed && !known) rows.unshift(gymEntryRowHtml(`data-gym-choose="${escapeHtml(typed)}"`, `Add “${typed}”`, ""));
    list.innerHTML = rows.join("");
    list.hidden = !rows.length;
  };
  paint();
  find.addEventListener("input", paint);
  find.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (find.value.trim()) gymEntryOpen(find.value.trim());
  });
  document.getElementById("gym-areas")?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-gym-area]");
    if (!chip) return;
    area = area === chip.dataset.gymArea ? "" : chip.dataset.gymArea;
    form.querySelectorAll("[data-gym-area]").forEach(c => c.setAttribute("aria-pressed", String(c.dataset.gymArea === area)));
    paint();
  });
  list.addEventListener("click", (event) => {
    const row = event.target.closest("[data-gym-choose]");
    if (row) gymEntryOpen(row.dataset.gymChoose);
  });
}

// --- One exercise ----------------------------------------------------------------------

const GYM_STEPS = {
  weight: { label: "Weight", unit: "kg", mode: "decimal", less: "Less weight", more: "More weight" },
  reps: { label: "Reps", mode: "numeric", less: "Fewer reps", more: "More reps" },
  duration: { label: "Time", mode: "decimal", less: "Less time", more: "More time" },
  distance: { label: "Distance", unit: "km", mode: "decimal", less: "Less distance", more: "More distance" },
  rounds: { label: "Rounds", mode: "numeric", less: "Fewer rounds", more: "More rounds" }
};

// Where + and − go next: to the next multiple, so 61 goes to 62.5, not 63.5.
function gymEntryStep(field, value, dir) {
  const v = Number(value) || 0;
  const size = { weight: v < 10 || (v === 10 && dir < 0) ? 1 : 2.5, reps: 1, rounds: 1, distance: 0.5, duration: v < 600 || (v === 600 && dir < 0) ? 15 : 60 }[field];
  const next = dir > 0 ? (Math.floor(v / size + 1e-9) + 1) * size : (Math.ceil(v / size - 1e-9) - 1) * size;
  return Math.max(field === "rounds" ? 1 : 0, Number(next.toFixed(2)));
}

function gymEntryExerciseScreen() {
  const e = gymSession.entry;
  const at = gymEntrySetsOf(e.name);
  const time = e.measure === "time";
  const set = e.editing !== null ? gymSession.sets[e.editing] : null;
  const changing = set && !set.todo;
  const number = set ? at.indexOf(e.editing) + 1 : at.length + 1;
  const last = at.some(i => !gymSession.sets[i].todo) ? "" : gymEntryLastTime(e.name);
  const shown = (f) => f === "duration" ? formatDuration(e.draft.duration || "") : f === "rounds" ? e.draft.rounds || 1 : e.draft[f] || "";
  const stepper = (f, big = true) => {
    const s = GYM_STEPS[f];
    return `
      <div class="gym-step${big ? "" : " gym-step--small"}">
        <label class="label" for="gym-${f}">${s.label}${s.unit ? ` <span class="gym-unit">${s.unit}</span>` : ""}</label>
        <div class="stepper${big ? " stepper--lg" : ""}">
          <button type="button" data-gym-step="${f}" data-dir="-1" aria-label="${s.less}">−</button>
          <input id="gym-${f}" class="num" type="${f === "duration" ? "text" : "number"}" inputmode="${s.mode}" step="any" autocomplete="off" value="${shown(f)}" placeholder="${f === "duration" ? "0:00" : "0"}">
          <button type="button" class="plus" data-gym-step="${f}" data-dir="1" aria-label="${s.more}">+</button>
        </div>
      </div>`;
  };

  form.innerHTML = `
    ${gymDatalist()}
    ${gymEntryRailHtml(normExercise(e.name))}
    <input type="text" id="gym-name" class="gym-name" maxlength="60" autocomplete="off" value="${escapeHtml(e.name)}" aria-label="Exercise name">
    <div class="gym-tags">
      <button type="button" class="chip chip--sm" id="gym-area-btn" aria-expanded="${!!e.areas}">${escapeHtml(e.muscleGroup || "+ Body area")}</button>
      <button type="button" class="chip chip--sm" data-gym-measure="reps" data-sport="gym" aria-pressed="${!time}">Reps</button>
      <button type="button" class="chip chip--sm" data-gym-measure="time" data-sport="gym" aria-pressed="${time}">Time</button>
    </div>
    ${e.areas ? `
      <div class="rail gym-areas" role="group" aria-label="Body area">
        ${[...new Set([...GYM_USUAL_AREAS, ...getDistinctGymValues("muscleGroup").map(v => v.trim()).filter(v => !GYM_USUAL_AREAS.some(a => a.toLowerCase() === v.toLowerCase()))])].map(a =>
          `<button type="button" class="chip chip--sm" data-gym-muscle="${escapeHtml(a)}" data-sport="gym" aria-pressed="${a.toLowerCase() === e.muscleGroup.toLowerCase()}">${escapeHtml(a)}</button>`).join("")}
        <button type="button" class="chip chip--sm" data-gym-muscle-other>Other…</button>
      </div>` : ""}
    ${at.length ? `<div class="gym-pills" role="group" aria-label="Sets">
      ${at.map((i, n) => `<button type="button" class="set-pill num" data-gym-set="${i}" data-todo="${!!gymSession.sets[i].todo}" aria-pressed="${i === e.editing}" aria-label="Set ${n + 1}, ${escapeHtml(shortSetLabel(gymSession.sets[i]))}${gymSession.sets[i].todo ? ", not logged yet" : ""}">${escapeHtml(shortSetLabel(gymSession.sets[i]))}</button>`).join("")}
    </div>` : last ? `<p class="gym-last">Last ${escapeHtml(last)}</p>` : ""}
    ${time ? stepper("duration") + stepper("distance") : stepper("weight") + stepper("reps")}
    ${stepper("rounds", false)}
    <button type="button" id="gym-log" class="btn">${changing ? "Save" : "Log"} set ${number}</button>
    ${changing ? `
      <div class="gym-foot">
        <button type="button" class="btn btn--ghost" id="gym-remove">Remove</button>
        <button type="button" class="btn btn--ghost" id="gym-cancel">Cancel</button>
      </div>` : `
      <div class="gym-foot">
        <button type="button" class="btn btn--ghost" id="gym-next">Next exercise</button>
        <button type="button" class="btn btn--ghost" data-gym-finish>Finish</button>
      </div>`}
    <p class="sr-only" role="status" id="gym-status"></p>`;
  showRestBar();
  gymEntryWireRail();

  // Longer numbers (102.5, 45:00) are drawn smaller so they aren't cut off.
  const fit = (f) => { const input = document.getElementById(`gym-${f}`); if (input) input.dataset.len = Math.min(input.value.length, 7); };
  Object.keys(GYM_STEPS).forEach(fit);

  // Typing and stepping both go into the draft.
  Object.keys(GYM_STEPS).forEach(f => document.getElementById(`gym-${f}`)?.addEventListener("input", () => { gymEntryRead(); e.dirty = true; fit(f); gymEntrySave(); }));
  form.querySelectorAll("[data-gym-step]").forEach(btn => btn.addEventListener("click", () => {
    const f = btn.dataset.gymStep;
    gymEntryRead();
    e.draft[f] = gymEntryStep(f, f === "rounds" ? e.draft.rounds || 1 : e.draft[f], Number(btn.dataset.dir));
    e.dirty = true;
    const input = document.getElementById(`gym-${f}`);
    input.value = f === "duration" ? formatDuration(e.draft[f]) : e.draft[f];
    fit(f);
    showFieldError(input, "");
    gymEntrySave();
  }));

  document.getElementById("gym-log").addEventListener("click", () => {
    const todo = !!set?.todo;
    if (!gymEntryLog()) return;
    try { navigator.vibrate?.(30); } catch (_) { /* not supported */ }
    gymEntryOpen(e.name); // on to the next one
    const status = document.getElementById("gym-status");
    if (status) status.textContent = `Set ${number} ${changing && !todo ? "saved" : "logged"}`;
    document.getElementById("gym-log")?.focus({ preventScroll: true });
  });
  document.getElementById("gym-remove")?.addEventListener("click", () => {
    gymSession.sets.splice(e.editing, 1);
    if (gymEntrySetsOf(e.name).length) gymEntryOpen(e.name);
    else { gymSession.entry = gymSession.sets.length ? null : { pick: true }; gymEntrySave(); renderGymSets(); }
  });
  document.getElementById("gym-cancel")?.addEventListener("click", () => gymEntryOpen(e.name));
  document.getElementById("gym-next")?.addEventListener("click", () => {
    if (!gymEntryLeave()) return;
    // In a repeated session: the next exercise with sets still to log.
    const all = gymEntryExercises();
    const here = all.findIndex(x => x.key === normExercise(e.name));
    const next = [...all.slice(here + 1), ...all.slice(0, Math.max(here, 0))].find(x => x.at.some(i => gymSession.sets[i].todo));
    if (next) gymEntryOpen(next.name);
    else { gymSession.entry = { pick: true }; gymEntrySave(); renderGymSets(); window.scrollTo(0, 0); }
  });

  form.querySelectorAll("[data-gym-set]").forEach(btn => btn.addEventListener("click", () => {
    const i = Number(btn.dataset.gymSet);
    const target = gymSession.sets[i];
    if (gymEntryLeave()) gymEntryOpen(e.name, gymSession.sets.indexOf(target));
  }));
  form.querySelectorAll("[data-gym-measure]").forEach(btn => btn.addEventListener("click", () => {
    gymEntryRead();
    e.measure = btn.dataset.gymMeasure;
    gymEntrySave();
    renderGymSets();
  }));
  document.getElementById("gym-area-btn").addEventListener("click", () => { gymEntryRead(); e.areas = !e.areas; renderGymSets(); });
  const setMuscle = (area) => {
    gymEntryRead();
    e.muscleGroup = area;
    e.areas = false;
    gymEntrySetsOf(e.name).forEach(i => { gymSession.sets[i].muscleGroup = area; });
    gymEntrySave();
    renderGymSets();
  };
  form.querySelectorAll("[data-gym-muscle]").forEach(btn => btn.addEventListener("click", () => setMuscle(btn.getAttribute("aria-pressed") === "true" ? "" : btn.dataset.gymMuscle)));
  form.querySelector("[data-gym-muscle-other]")?.addEventListener("click", () => {
    const typed = prompt("Body area", e.muscleGroup);
    if (typed !== null) setMuscle(typed.trim().slice(0, 40));
  });

  const name = document.getElementById("gym-name");
  name.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); name.blur(); } });
  name.addEventListener("change", () => {
    const typed = name.value.trim();
    if (!typed) { name.value = e.name; return; }
    gymEntryRead();
    gymEntrySetsOf(e.name).forEach(i => { gymSession.sets[i].exercise = typed; });
    e.name = typed;
    if (!e.muscleGroup) e.muscleGroup = muscleGroupFor(typed) || "";
    gymEntrySave();
    renderGymSets();
  });
}

// What's in the boxes → the draft.
function gymEntryRead() {
  const d = gymSession.entry.draft;
  Object.keys(GYM_STEPS).forEach(f => {
    const input = document.getElementById(`gym-${f}`);
    if (!input) return; // the other measure's numbers are kept
    if (f === "duration") d.duration = parseDuration(input.value);
    else d[f] = input.value === "" || Number(input.value) === 0 ? "" : Number(input.value);
  });
  if (Number(d.rounds) === 1) d.rounds = "";
}

// The draft → a set. False if something needs fixing first.
function gymEntryLog() {
  const e = gymSession.entry;
  const time = e.measure === "time";
  if (!validateFields((time ? ["distance", "rounds"] : ["weight", "reps", "rounds"]).map(f => ({ id: `gym-${f}`, rule: f })))) return false;
  const typedTime = document.getElementById("gym-duration")?.value.trim();
  gymEntryRead();
  const d = e.draft;
  const complain = (f, text) => { const el = document.getElementById(`gym-${f}`); showFieldError(el, text); el.focus(); return false; };
  if (time && typedTime && d.duration === "") return complain("duration", "Use 25 or 25:30.");
  if (time && !d.duration && !d.distance) return complain("duration", "Add a time or distance.");
  if (!time && !d.reps) return complain("reps", "Add some reps.");
  const set = { ...blankGymSet(e.measure), ...d, exercise: e.name, muscleGroup: e.muscleGroup };
  if (e.editing !== null) gymSession.sets[e.editing] = set;
  else gymSession.sets.push(set);
  e.dirty = false;
  return true;
}

// Before moving off an exercise: numbers you changed but didn't log are
// logged, as golf's Next Hole does, rather than quietly dropped. Numbers you
// didn't touch aren't. False if what's typed can't be saved yet.
function gymEntryLeave() {
  const e = gymSession.entry;
  if (!e?.draft || !e.dirty) return true;
  gymEntryRead();
  const d = e.draft;
  const enough = e.measure === "time" ? d.duration || d.distance : d.reps;
  if (!enough) return true;
  return gymEntryLog();
}

// --- A timer block ------------------------------------------------------------------------

function gymEntryBlockScreen() {
  const id = gymSession.entry.blockId;
  const rows = gymSession.sets.map((set, index) => ({ set, index })).filter(r => r.set.block?.id === id);
  hideRestBar();
  form.innerHTML = `
    ${gymDatalist()}
    <h2 class="review-title">${escapeHtml(gymBlockTitle(rows[0].set.block))}</h2>
    <div class="gym-block-edit">
      ${rows.map(({ set, index }) => `
        <div class="gym-block-edit__row">
          <input type="text" data-block-name="${index}" value="${escapeHtml(set.exercise)}" list="exercise-options" aria-label="Exercise" placeholder="Exercise">
          ${set.measure === "time"
            ? `<input type="text" inputmode="decimal" data-block-time="${index}" class="num" value="${escapeHtml(formatDuration(set.duration))}" aria-label="Time" placeholder="0:00">`
            : `<input type="number" inputmode="numeric" data-block-reps="${index}" class="num" value="${set.reps}" aria-label="Reps" placeholder="reps">`}
          <button type="button" class="gym-block-edit__x" data-block-remove="${index}" aria-label="Remove ${escapeHtml(set.exercise || "exercise")}">×</button>
        </div>`).join("")}
    </div>
    <button type="button" class="btn" id="gym-block-done" style="margin-top:var(--s-4);">Done</button>
    <button type="button" class="btn btn--ghost" id="gym-block-remove">Remove timer</button>`;

  // Only the name and the number that varies are here. Weight, muscle group
  // and rounds keep what the timer filled in.
  const read = () => {
    form.querySelectorAll("[data-block-name]").forEach(x => { gymSession.sets[x.dataset.blockName].exercise = x.value.trim(); });
    form.querySelectorAll("[data-block-time]").forEach(x => { gymSession.sets[x.dataset.blockTime].duration = parseDuration(x.value); });
    form.querySelectorAll("[data-block-reps]").forEach(x => { gymSession.sets[x.dataset.blockReps].reps = Number(x.value) || ""; });
  };
  document.getElementById("gym-block-done").addEventListener("click", () => {
    const bad = [...form.querySelectorAll("[data-block-time]")].find(x => x.value.trim() && parseDuration(x.value) === "");
    if (bad) { alert("That time doesn't look right. Use 25 or 25:30."); bad.focus(); return; }
    const unnamed = [...form.querySelectorAll("[data-block-name]")].find(x => !x.value.trim());
    if (unnamed) { alert("Give each exercise a name, or remove it."); unnamed.focus(); return; }
    read();
    gymEntryGo(null);
  });
  form.querySelectorAll("[data-block-remove]").forEach(btn => btn.addEventListener("click", () => {
    read();
    gymSession.sets.splice(Number(btn.dataset.blockRemove), 1);
    if (!gymSession.sets.some(s => s.block?.id === id)) gymSession.entry = null;
    gymEntrySave();
    renderGymSets();
  }));
  document.getElementById("gym-block-remove").addEventListener("click", () => {
    gymSession.sets = gymSession.sets.filter(s => s.block?.id !== id);
    gymEntryGo(null);
  });
}

// --- Overview and saving ---------------------------------------------------------------------

function gymEntryOverviewScreen() {
  const all = gymSession.sets;
  const kept = gymKeptSets();
  const sum = summariseGymSession(kept);
  const extra = gymSession.extra = gymSession.extra || { date: "", rating: "", notes: "" };
  const unlogged = all.filter(s => s.todo).length;
  const asking = unlogged && all.some(s => !s.todo && !s.block);
  const names = [...new Set(matches.filter(m => m.sport === "gym").map(m => String(m.sessionName || "").trim()).filter(Boolean))];
  const totals = [
    gymCountText(kept),
    sum.volume ? `${Math.round(sum.volume).toLocaleString("en-GB")} kg` : "",
    sum.seconds ? formatDuration(sum.seconds) : "",
    sum.km ? `${sum.km.toLocaleString("en-GB", { maximumFractionDigits: 2 })} km` : ""
  ].filter(Boolean).join(" · ");
  hideRestBar();

  form.innerHTML = `
    ${gymDatalist()}
    <datalist id="session-name-options">${names.map(v => `<option value="${escapeHtml(v)}"></option>`).join("")}</datalist>
    <input type="text" id="gym-session-name" class="gym-name" maxlength="60" autocomplete="off" list="session-name-options" value="${escapeHtml(gymSession.name)}" placeholder="${escapeHtml(gymSessionTitle({ ...gymSession, name: "" }))}" aria-label="Session name (optional)">
    <p class="gym-last num">${escapeHtml(totals)}</p>
    ${asking ? `
      <div class="gym-ask">
        <span>${gymSetsWord(unlogged)} not logged</span>
        <button type="button" class="chip chip--sm" data-keep-todo="" data-sport="gym" aria-pressed="${!gymSession.keepTodo}">Leave out</button>
        <button type="button" class="chip chip--sm" data-keep-todo="1" data-sport="gym" aria-pressed="${!!gymSession.keepTodo}">Include</button>
      </div>` : ""}
    ${sum.problems.length ? `<div class="review-warn" role="alert">${sum.problems.map(p => `<p>${escapeHtml(p.text)}</p>`).join("")}</div>` : ""}
    <div class="card gym-list">
      ${gymEntryExercises().map(x => `
        <button type="button" class="gym-ex" data-gym-goto="${escapeHtml(x.name)}">
          <span class="review-ex__head">
            <span class="review-ex__name">${escapeHtml(x.name || "Unnamed")}</span>
            <span class="gym-chevron" aria-hidden="true">›</span>
          </span>
          <span class="review-ex__sets">${x.at.map(i => `<span class="set-pill num" data-todo="${!!(asking && all[i].todo && !gymSession.keepTodo)}">${escapeHtml(shortSetLabel(all[i]))}</span>`).join("")}</span>
        </button>`).join("")}
      ${gymSetGroups(all).filter(g => g.block).map(g => `
        <div class="gym-ex">
          ${gymBlockCardHtml(g.block, g.sets)}
          <button type="button" class="team-link" data-gym-block="${escapeHtml(g.block.id)}">Edit timer</button>
        </div>`).join("")}
    </div>
    <div class="gym-foot">
      <button type="button" class="btn btn--ghost" data-gym-pick>+ Exercise</button>
      <button type="button" class="btn btn--ghost" data-gym-timer>+ Timer</button>
    </div>
    <div class="field" style="margin-top:var(--s-4);">
      <label class="label" for="gym-date">Date</label>
      <input type="date" id="gym-date" max="${todayISODate()}" value="${escapeHtml(extra.date || todayISODate())}" required>
    </div>
    <p class="label">Rating</p>
    <div class="chips rating-chips" id="gym-rating" role="group" aria-label="Rating out of 10 (optional)">
      ${Array.from({ length: 10 }, (_, i) => i + 1).map(n => `<button type="button" class="chip" data-sport="gym" data-rating="${n}" aria-pressed="${Number(extra.rating) === n}">${n}</button>`).join("")}
    </div>
    <div class="field" style="margin-top:var(--s-3);">
      <label class="label" for="gym-notes">Notes</label>
      <input type="text" id="gym-notes" value="${escapeHtml(extra.notes)}">
    </div>
    <button type="button" id="gym-save-btn" class="btn">${gymSession.editingMatchId ? "Save changes" : "Save session"}</button>`;

  gymEntryWireRail();
  const nameInput = document.getElementById("gym-session-name");
  nameInput.addEventListener("input", () => { gymSession.name = nameInput.value.trim(); gymEntrySave(); });
  document.getElementById("gym-date").addEventListener("change", (event) => { extra.date = event.target.value; gymEntrySave(); });
  document.getElementById("gym-notes").addEventListener("input", (event) => { extra.notes = event.target.value; gymEntrySave(); });
  document.getElementById("gym-rating").addEventListener("click", (event) => {
    const chip = event.target.closest("[data-rating]");
    if (!chip) return;
    extra.rating = Number(extra.rating) === Number(chip.dataset.rating) ? "" : Number(chip.dataset.rating);
    form.querySelectorAll("#gym-rating .chip").forEach(c => c.setAttribute("aria-pressed", String(Number(c.dataset.rating) === extra.rating)));
    gymEntrySave();
  });
  form.querySelectorAll("[data-keep-todo]").forEach(btn => btn.addEventListener("click", () => {
    gymSession.keepTodo = !!btn.dataset.keepTodo;
    gymEntrySave();
    renderGymSets();
  }));
  form.querySelectorAll("[data-gym-block]").forEach(btn => btn.addEventListener("click", () => gymEntryGo({ blockId: btn.dataset.gymBlock })));
  document.getElementById("gym-save-btn").addEventListener("click", gymEntrySaveSession);
}

let gymSaving = false; // a second tap while saving would save it twice

async function gymEntrySaveSession() {
  if (gymSaving || !validateFields([{ id: "gym-date", rule: "date" }])) return;
  gymSaving = true;
  const button = document.getElementById("gym-save-btn");
  button.disabled = true;
  try {
    if (!(await gymEntryWrite(gymKeptSets()))) return;
    gymSession = null;
    matches = await loadMatchesFromSupabase();
    renderView();
    closeEntryScreen();
  } catch (err) {
    console.error("Saving the session threw:", err);
    alert("Something went wrong saving this session. Try again.");
  } finally {
    gymSaving = false;
    button.disabled = false;
  }
}

// True once everything is saved.
async function gymEntryWrite(sets) {
  const userId = await ensureSignedIn();
  if (!userId) { alert("Couldn't verify your session. Try again."); return false; }
  const fields = {
    date: document.getElementById("gym-date").value,
    match_rating: Number(gymSession.extra.rating) || null,
    notes: document.getElementById("gym-notes").value.trim() || null
  };
  const details = { type: gymSession.type, name: gymSession.name || null };

  if (gymSession.editingMatchId) {
    const matchId = gymSession.editingMatchId;
    // An edit can't be rolled back, so say exactly what didn't save and leave
    // the screen open to try again, instead of failing silently.
    const failed = (what, error, text) => { console.error(`Failed to ${what}:`, error); alert(text); return false; };
    const { error: e1 } = await supabaseClient.from("matches").update(fields).eq("id", matchId);
    if (e1) return failed("update session", e1, "Something went wrong updating this session. Try again.");
    const { error: e2 } = await supabaseClient.from("gym_details").update(details).eq("match_id", matchId);
    if (e2) return failed("update gym details", e2, "The session's date and notes saved, but the session type didn't. Try saving again.");
    const { error: e3 } = await supabaseClient.from("gym_sets").delete().eq("match_id", matchId);
    if (e3) return failed("clear old sets", e3, "The session saved, but the sets couldn't be updated. Try saving again.");
    const { error: e4 } = await supabaseClient.from("gym_sets").insert(sets.map((s, i) => gymSetRow(s, i, matchId)));
    if (e4) return failed("save updated sets", e4, "The session saved, but the sets didn't. Try saving again.");
    return true;
  }

  const { data: row, error: matchError } = await supabaseClient.from("matches")
    .insert({ user_id: userId, sport: "gym", ...fields }).select().single();
  if (matchError) {
    console.error("Failed to save session:", matchError);
    alert("Something went wrong saving this session. Try again.");
    return false;
  }
  const { error: detailError } = await supabaseClient.from("gym_details").insert({ match_id: row.id, ...details });
  const { error: setsError } = detailError
    ? { error: null }
    : await supabaseClient.from("gym_sets").insert(sets.map((s, i) => gymSetRow(s, i, row.id)));
  // A matches row without its gym_details/sets is what used to break the
  // feed. Undo the half-save (child rows go with it) and keep the session in
  // progress so nothing typed is lost.
  if (detailError || setsError) {
    console.error("Failed to save session details:", detailError || setsError);
    await supabaseClient.from("matches").delete().eq("id", row.id);
    alert("Something went wrong saving this session, so nothing was saved. Your sets are still here; try again.");
    return false;
  }
  clearSessionProgress();
  return true;
}
