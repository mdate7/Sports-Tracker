// Logging a gym session, one exercise at a time, the way golf does one hole
// at a time. The screens, all drawn into the form:
//
//   setup     pick a type, or repeat a recent session
//   picker    My exercises (gym-exercises.js), by body area, or a new one
//   exercise  weight and reps, each with its own − and +, and "Log set"
//   overview  "Session so far": what's done, what's still to do
//   routines  the core and stretch routines done before, to add (gym-quick.js)
//   quick     a core or stretch, timed or just its length (gym-quick.js)
//   finish    name, date, rating, notes and Save
//
// The bar at the top of the picker and the exercise screens says how much is
// done and opens the overview, so there's never a need to finish to find out.
//
// gymSession (gym.js) holds the session. On top of its sets it has:
//   entry  what's on screen: null for the overview, { finish: true },
//          { pick: true } for the picker, { exercises: true } to edit the list,
//          { create: true, name, area, measure } for a new exercise,
//          { routines: true, picked } to add a core or stretch done before,
//          { blockId } for a timer block, { quick } for a core or stretch, or an exercise:
//          { name, muscleGroup, measure, draft, editing, dirty, step, details }.
//          step is how far one tap moves the weight or time; details is
//          whether the name, body area and reps/time are open for changing.
//          draft is what the numbers show; it only becomes a set when it's
//          logged, so opening an exercise never leaves an empty set behind.
//          editing is the index of the set being changed, or null for a new one.
//   tips   { exercise key: what the training plan asks for }, if started from one
//   extra  { date, rating, notes }, kept here so going back to an exercise
//          doesn't lose them.
// A repeated session's sets start as `todo`: last time's numbers, waiting to
// be logged. So does an added core or stretch routine. Only what's been done is saved (gymKeptSets).
//
// Loads after gym.js and gym-exercises.js. Functions are prefixed `gymEntry`
// unless another file calls them (buildGymSetup, renderGymSets,
// repeatGymSession, editGymSession).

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
    .filter(m => m.sport === "gym" && (m.sets || []).length && !gymQuickOnly(m.sets))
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
    <p class="label">Full session</p>
    <div class="gym-types">
      ${GYM_TYPES.map(t => `<button type="button" class="gym-type" data-gym-type="${t.id}">${t.label}</button>`).join("")}
    </div>
    <p class="label" style="margin-top:var(--s-4);">Quick</p>
    <div class="gym-types">
      ${GYM_QUICK.map(k => { const last = gymQuickLast(k.id); return `<button type="button" class="gym-type gym-type--quick" data-gym-quick="${k.id}">${k.label}${last ? `<span>Last one ${last.minutes} min</span>` : ""}</button>`; }).join("")}
    </div>
    ${recent.length ? `
      <p class="label" style="margin-top:var(--s-4);">Repeat</p>
      <div class="card gym-list">
        ${recent.map(m => gymEntryRowHtml(`data-repeat-session="${m.id}"`, gymSessionTitle(m), [m.date ? formatFixtureDate(m.date) : "", gymCountText(m.sets)].filter(Boolean).join(" · "))).join("")}
      </div>` : ""}`;

  form.querySelectorAll("[data-gym-type]").forEach(btn => btn.addEventListener("click", () => {
    gymSession = { type: btn.dataset.gymType, name: "", sets: [], entry: { pick: true } };
    renderGymSets();
  }));
  form.querySelectorAll("[data-gym-quick]").forEach(btn => btn.addEventListener("click", () => gymQuickStart(btn.dataset.gymQuick)));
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
    sets: copySetsForRepeat(match.sets).map(s => ({ ...s, todo: true })),
    repeatedFrom: match.date || null,
    entry: null
  };
  gymEntrySave();
  renderGymSets();
}

// From a past session's detail screen. Doesn't silently throw away a session
// that's already in progress.
function repeatGymSession(match) {
  if (gymQuickOnly(match.sets)) {
    setView("gym");
    openScreen("Log a session");
    gymSession = { quick: true, type: match.type, name: "", sets: [], entry: { quick: gymQuickFrom(match.sets) } };
    renderGymSets();
    return;
  }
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
  if (gymQuickOnly(match.sets) && gymSetGroups(match.sets).length === 1) {
    gymSession.quick = true;
    gymSession.entry = { quick: gymQuickFrom(match.sets) };
  }
  openScreen("Edit session");
  renderGymSets();
}

// --- The session's state -----------------------------------------------------------

// Keeps an unfinished session for later. Edits to a saved one aren't kept, and
// nor is a session with nothing in it yet.
function gymEntrySave() {
  if (gymSession.editingMatchId || gymSession.quick) return;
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

// What will be saved: the sets that have been done. Ones copied from last time
// and never logged are left out.
const gymKeptSets = () => gymSession.sets.filter(s => !s.todo);

// Last session's sets of an exercise, as "60×8, 60×8, 55×10 · 12 Nov".
function gymEntryLastTime(name, most = 4) {
  const key = normExercise(name);
  const m = matches
    .filter(x => x.sport === "gym" && x.id !== gymSession.editingMatchId)
    .sort((x, y) => (y.date || "").localeCompare(x.date || ""))
    .find(x => (x.sets || []).some(s => !s.block && normExercise(s.exercise) === key));
  if (!m) return "";
  const sets = m.sets.filter(s => !s.block && normExercise(s.exercise) === key);
  const shown = sets.slice(0, most).map(shortSetLabel).join(", ") + (sets.length > most && most > 1 ? "…" : "");
  return most === 1 || !m.date ? shown : `${shown} · ${formatFixtureDate(m.date)}`;
}

const gymEntryDraftOf = (s) => ({ weight: s?.weight ?? "", reps: s?.reps ?? "", rounds: s?.block ? "" : s?.rounds ?? "", duration: s?.duration ?? "", distance: s?.distance ?? "" });

// Opens an exercise on the first set still to log, or ready for a new one
// with the last numbers filled in.
// `fresh` is what a brand new exercise was set up with.
function gymEntryOpen(name, editing = null, fresh = {}) {
  const at = gymEntrySetsOf(name);
  const next = editing ?? at.find(i => gymSession.sets[i].todo) ?? null;
  const here = next !== null ? gymSession.sets[next] : at.length ? gymSession.sets[at[at.length - 1]] : null;
  const before = here || lastSetFor(name, 0)?.set || null;
  gymSession.entry = {
    // Your usual spelling, so "bench press" and "Bench press" stay one exercise.
    name: (before?.exercise || name).trim(),
    muscleGroup: here?.muscleGroup || fresh.muscleGroup || muscleGroupFor(name) || gymExSaved.rows.get(normExercise(name))?.muscle_group || "",
    measure: here?.measure || fresh.measure || lastMeasureFor(name) || gymExSaved.rows.get(normExercise(name))?.measure || (["cardio", "class"].includes(gymSession.type) ? "time" : "reps"),
    // Once some rounds are logged, the next set starts from one round, so a
    // second tap can't log them all again.
    draft: { ...gymEntryDraftOf(before), ...(next === null && at.length ? { rounds: "" } : {}) },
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
  gymExEnsure();
  if (e?.quick) gymQuickScreen();
  else if (e?.routines && gymQuickRoutines().length) gymQuickRoutinesScreen();
  else if (e?.blockId && gymSession.sets.some(s => s.block?.id === e.blockId)) gymEntryBlockScreen();
  else if (e?.draft) gymEntryExerciseScreen();
  else if (e?.create) gymExNewScreen();
  else if (e?.exercises) gymExEditScreen();
  else if (e?.finish && gymKeptSets().length) gymEntryFinishScreen();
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

function gymEntryWireLinks() {
  form.querySelectorAll("[data-gym-goto]").forEach(btn => btn.addEventListener("click", () => {
    if (gymEntryLeave()) gymEntryOpen(btn.dataset.gymGoto);
  }));
  form.querySelectorAll("[data-gym-pick]").forEach(btn => btn.addEventListener("click", () => gymEntryGo({ pick: true })));
  form.querySelectorAll("[data-gym-overview]").forEach(btn => btn.addEventListener("click", () => gymEntryGo(null)));
  form.querySelectorAll("[data-gym-timer]").forEach(btn => btn.addEventListener("click", () => { if (gymEntryLeave()) openGymTimerSheet(); }));
}

// How much is done, at the top of the logging screens. Opens the overview.
function gymEntryBarHtml() {
  if (!gymSession.sets.length) return "";
  const kept = gymKeptSets();
  const n = new Set(kept.filter(s => !s.block).map(s => normExercise(s.exercise))).size;
  return `
    <button type="button" class="gym-bar" data-gym-overview data-done="${kept.length > 0}">
      <span class="gym-tick" data-on="${kept.length > 0}" aria-hidden="true"></span>
      <span class="gym-bar__text">${kept.length ? `${escapeHtml(gymCountText(kept))} done` : "Nothing logged yet"}</span>
      ${n ? `<span class="gym-bar__more">${n} exercise${n === 1 ? "" : "s"}</span>` : ""}
      <span class="gym-chevron" aria-hidden="true">›</span>
    </button>`;
}

// --- Choosing an exercise ------------------------------------------------------------

function gymEntryPickerScreen() {
  const list = gymExList();
  const routines = gymQuickRoutines().length;
  const label = gymSession.type === "class" ? "Find a class or exercise" : "Find an exercise";
  // The body areas on the list, usual ones first. No point filtering by one.
  const areas = [...new Set(list.map(x => x.area).filter(Boolean))]
    .sort((a, b) => (GYM_USUAL_AREAS.indexOf(a) + 1 || 99) - (GYM_USUAL_AREAS.indexOf(b) + 1 || 99));
  form.innerHTML = `
    ${gymEntryBarHtml()}
    <input type="search" id="gym-find" autocomplete="off" maxlength="60" placeholder="${label}" aria-label="${label}">
    ${areas.length > 1 ? `<div class="rail gym-areas" role="group" aria-label="Body area">
      ${["", ...areas].map(a => `<button type="button" class="chip" data-gym-area="${escapeHtml(a)}" data-sport="gym" aria-pressed="${!a}">${escapeHtml(a || "All")}</button>`).join("")}
    </div>` : ""}
    ${routines ? `<div class="card gym-list gym-list--routines">
      ${gymEntryRowHtml("data-gym-routines", "Core and stretch", `${routines} routine${routines === 1 ? "" : "s"} you've done before`)}
    </div>` : ""}
    ${list.length ? `<div class="gym-list-head">
      <p class="label">My exercises</p>
      <button type="button" class="team-link" id="gym-edit-list">Edit list</button>
    </div>` : ""}
    <div class="card gym-list" id="gym-found"></div>
    <div class="gym-foot gym-foot--stick">
      <button type="button" class="btn btn--ghost" id="gym-new">New exercise</button>
      <button type="button" class="btn btn--ghost" data-gym-timer>Intervals / timer</button>
    </div>`;
  if (rest.endAt) showRestBar(); else hideRestBar();
  gymEntryWireLinks();

  const find = document.getElementById("gym-find");
  const found = document.getElementById("gym-found");
  let area = "";
  const paint = () => {
    const typed = find.value.trim();
    const q = typed.toLowerCase();
    // Typing looks through the whole list, body areas ("legs") included.
    const hits = typed
      ? list.filter(x => x.name.toLowerCase().includes(q) || (q.length > 2 && `${x.area} ${x.muscle}`.toLowerCase().includes(q)))
      : list.filter(x => !area || x.area === area);
    const rows = hits.map(x => {
      const done = gymEntrySetsOf(x.name).map(i => gymSession.sets[i]).filter(s => !s.todo);
      const last = done.length ? "" : gymEntryLastTime(x.name, 1);
      return gymEntryRowHtml(`data-gym-choose="${escapeHtml(x.name)}"`, x.name,
        done.length ? `${gymSetsWord(done.length)} done today` : [x.area, last && `last ${last}`].filter(Boolean).join(" · "));
    });
    if (typed && !list.some(x => x.key === q)) rows.push(gymEntryRowHtml(`data-gym-add="${escapeHtml(typed)}"`, `Add “${typed}”`, ""));
    found.innerHTML = rows.join("");
    found.hidden = !rows.length;
  };
  paint();
  find.addEventListener("input", paint);
  find.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    found.querySelector("button")?.click();
  });
  form.querySelectorAll("[data-gym-area]").forEach(btn => btn.addEventListener("click", () => {
    area = btn.dataset.gymArea;
    find.value = "";
    form.querySelectorAll("[data-gym-area]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
    paint();
  }));
  found.addEventListener("click", (event) => {
    const row = event.target.closest("[data-gym-choose]");
    if (row) { gymEntryOpen(row.dataset.gymChoose); return; }
    const add = event.target.closest("[data-gym-add]");
    if (add) gymEntryGo({ create: true, name: add.dataset.gymAdd });
  });
  form.querySelector("[data-gym-routines]")?.addEventListener("click", gymQuickOpen);
  document.getElementById("gym-new").addEventListener("click", () => gymEntryGo({ create: true, name: find.value.trim() }));
  document.getElementById("gym-edit-list")?.addEventListener("click", () => gymEntryGo({ exercises: true }));
}

// --- One exercise ----------------------------------------------------------------------

const GYM_NUMBERS = {
  weight: { label: "kg", name: "Weight in kg", mode: "decimal", less: "Less weight", more: "More weight" },
  reps: { label: "reps", name: "Reps", mode: "numeric", less: "Fewer reps", more: "More reps", by: 1 },
  duration: { label: "min:sec", name: "Time", mode: "text", less: "Less time", more: "More time" },
  distance: { label: "km", name: "Distance in km", mode: "decimal", less: "Less distance", more: "More distance", by: 0.5 },
  rounds: { label: "Rounds", name: "Rounds", mode: "numeric", less: "Fewer rounds", more: "More rounds", by: 1 }
};

// One number with its own − and +. Tapping the number types it.
function gymEntryNumberHtml(f, value) {
  const n = GYM_NUMBERS[f];
  const small = f === "rounds";
  return `
    <div class="gym-number${small ? " gym-number--small" : ""}">
      ${small ? `<label class="gym-number__name" for="gym-rounds">${n.label}</label>` : ""}
      <button type="button" data-gym-step="${f}" data-dir="-1" aria-label="${n.less}">−</button>
      <div class="gym-number__value">
        <input id="gym-${f}" class="num" type="${f === "duration" ? "text" : "number"}" inputmode="${n.mode}" step="any" autocomplete="off" value="${value}" placeholder="${f === "duration" ? "0:00" : "0"}" aria-label="${n.name}">
        ${small ? "" : `<span aria-hidden="true">${n.label}</span>`}
      </div>
      <button type="button" data-gym-step="${f}" data-dir="1" aria-label="${n.more}">+</button>
    </div>`;
}

// Where Next goes in a repeated session: the next exercise with sets to do.
function gymEntryNextTodo(name) {
  const all = gymEntryExercises();
  const here = all.findIndex(x => x.key === normExercise(name));
  return [...all.slice(here + 1), ...all.slice(0, Math.max(here, 0))].find(x => x.at.some(i => gymSession.sets[i].todo)) || null;
}

function gymEntryExerciseScreen() {
  const e = gymSession.entry;
  const at = gymEntrySetsOf(e.name);
  const time = e.measure === "time";
  const set = e.editing !== null ? gymSession.sets[e.editing] : null;
  const changing = set && !set.todo;
  const number = set ? at.indexOf(e.editing) + 1 : at.length + 1;
  const last = gymEntryLastTime(e.name);
  const steps = GYM_EX_STEPS[e.measure];
  const step = gymExStep(e.name, e.measure);
  const fields = time ? ["duration", "distance", "rounds"] : ["weight", "reps", "rounds"];
  const shown = (f) => f === "duration" ? formatDuration(e.draft.duration || "") : f === "rounds" ? e.draft.rounds || 1 : e.draft[f] || "";
  const next = gymSession.editingMatchId ? null : gymEntryNextTodo(e.name);
  // "Log 3 rounds" says the number is already in there, so it isn't logged
  // three times over.
  const logText = () => changing ? "Save set" : Number(e.draft.rounds) > 1 ? `Log ${e.draft.rounds} rounds` : `Log set ${number}`;

  form.innerHTML = `
    ${gymDatalist()}
    ${gymEntryBarHtml()}
    <button type="button" class="gym-title" id="gym-title" aria-expanded="${!!e.details}">
      <span class="gym-heading">${escapeHtml(e.name)}</span>
      <span class="gym-sub">${escapeHtml([e.muscleGroup, time ? "Time" : "Reps"].filter(Boolean).join(" · "))} · <u>${e.details ? "Close" : "Change"}</u></span>
    </button>
    ${e.details ? `
      <div class="gym-details">
        <input type="text" id="gym-name" maxlength="60" autocomplete="off" value="${escapeHtml(e.name)}" aria-label="Exercise name">
        <input type="text" id="gym-area" maxlength="40" autocomplete="off" list="gym-area-options" value="${escapeHtml(e.muscleGroup)}" placeholder="Body area" aria-label="Body area">
        <datalist id="gym-area-options">${[...new Set([...GYM_USUAL_AREAS, ...getDistinctGymValues("muscleGroup")])].map(a => `<option value="${escapeHtml(a)}"></option>`).join("")}</datalist>
        <select id="gym-measure" aria-label="Measured by">
          <option value="reps"${time ? "" : " selected"}>Reps</option>
          <option value="time"${time ? " selected" : ""}>Time</option>
        </select>
      </div>` : ""}
    ${gymSession.tips?.[normExercise(e.name)] ? `<p class="gym-sub">${escapeHtml(gymSession.tips[normExercise(e.name)])}</p>` : ""}
    ${last ? `<p class="gym-sub">Last time ${escapeHtml(last)}</p>` : ""}
    <div class="gym-pills" role="group" aria-label="Sets">
      ${at.map((i, n) => { const s = gymSession.sets[i]; return `<button type="button" class="set-pill num" data-gym-set="${i}" data-done="${!s.todo}" data-todo="${!!s.todo}" aria-pressed="${i === e.editing}" aria-label="Set ${n + 1}, ${escapeHtml(shortSetLabel(s))}, ${s.todo ? "not done yet" : "done"}">${escapeHtml(shortSetLabel(s))}</button>`; }).join("")}
      ${set ? "" : `<span class="set-pill gym-pill--next">Set ${number}</span>`}
    </div>
    <div class="card gym-numbers">
      ${gymEntryNumberHtml(fields[0], shown(fields[0]))}
      <div class="gym-goes" role="group" aria-label="One tap changes it by">
        <span>One tap is</span>
        ${steps.sizes.map(([size, text]) => `<button type="button" class="chip" data-gym-size="${size}" data-sport="gym" aria-pressed="${size === step}">${text}</button>`).join("")}
      </div>
      ${gymEntryNumberHtml(fields[1], shown(fields[1]))}
      ${gymEntryNumberHtml("rounds", shown("rounds"))}
    </div>
    <button type="button" id="gym-log" class="btn">${logText()}</button>
    ${changing ? `
      <div class="gym-foot">
        <button type="button" class="btn btn--ghost" id="gym-remove">Remove</button>
        <button type="button" class="btn btn--ghost" id="gym-cancel">Cancel</button>
      </div>` : `<button type="button" class="btn btn--ghost gym-next" id="gym-next">${gymSession.editingMatchId ? "Done" : next ? `Next: ${escapeHtml(next.name)}` : "Next exercise"}</button>`}
    <p class="sr-only" role="status" id="gym-status"></p>`;
  // There's nothing to rest from until something's been logged.
  if (rest.endAt || at.some(i => !gymSession.sets[i].todo)) showRestBar(); else hideRestBar();
  gymEntryWireLinks();

  // Longer numbers (102.5, 45:00) are drawn smaller so they aren't cut off.
  const fit = (f) => { const input = document.getElementById(`gym-${f}`); input.dataset.len = Math.min(input.value.length, 7); };
  const changed = (f) => {
    e.dirty = true;
    fit(f);
    document.getElementById("gym-log").textContent = logText();
    gymEntrySave();
  };
  fields.forEach(f => {
    const input = document.getElementById(`gym-${f}`);
    fit(f);
    input.addEventListener("focus", () => input.select()); // typing replaces the number
    input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); input.blur(); } });
    input.addEventListener("input", () => { gymEntryRead(); changed(f); });
  });
  form.querySelectorAll("[data-gym-step]").forEach(btn => btn.addEventListener("click", () => {
    const f = btn.dataset.gymStep;
    const by = f === steps.of ? gymExStep(e.name, e.measure) : GYM_NUMBERS[f].by;
    gymEntryRead();
    const value = (Number(e.draft[f]) || (f === "rounds" ? 1 : 0)) + by * Number(btn.dataset.dir);
    e.draft[f] = Math.max(f === "rounds" ? 1 : 0, Number(value.toFixed(2)));
    const input = document.getElementById(`gym-${f}`);
    input.value = f === "duration" ? formatDuration(e.draft[f]) : e.draft[f];
    showFieldError(input, "");
    changed(f);
  }));
  form.querySelectorAll("[data-gym-size]").forEach(btn => btn.addEventListener("click", () => {
    form.querySelectorAll("[data-gym-size]").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
    // Remembered for this exercise. If that fails it only costs a tap next time.
    gymExSave(e.name, { step: Number(btn.dataset.gymSize), measure: e.measure }).then(ok => {
      if (!ok && btn.isConnected) document.getElementById("gym-status").textContent = "That couldn't be saved for next time.";
    });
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
    if (next && gymEntryLeave()) { gymEntryOpen(next.name); return; }
    if (!next) gymEntryGo(gymSession.editingMatchId ? null : { pick: true });
  });

  form.querySelectorAll("[data-gym-set]").forEach(btn => btn.addEventListener("click", () => {
    const i = Number(btn.dataset.gymSet);
    const target = gymSession.sets[i];
    if (gymEntryLeave()) gymEntryOpen(e.name, gymSession.sets.indexOf(target));
  }));
  document.getElementById("gym-title").addEventListener("click", () => { gymEntryRead(); e.details = !e.details; renderGymSets(); });
  const change = (id, apply) => document.getElementById(id)?.addEventListener("change", (event) => {
    gymEntryRead();
    apply(event.target.value.trim());
    gymEntrySave();
    renderGymSets();
  });
  change("gym-name", (typed) => {
    if (!typed) return;
    gymEntrySetsOf(e.name).forEach(i => { gymSession.sets[i].exercise = typed; });
    e.name = typed;
    if (!e.muscleGroup) e.muscleGroup = muscleGroupFor(typed) || "";
  });
  change("gym-area", (typed) => {
    e.muscleGroup = typed;
    gymEntrySetsOf(e.name).forEach(i => { gymSession.sets[i].muscleGroup = typed; });
  });
  change("gym-measure", (picked) => { e.measure = picked; });
}

// What's in the boxes → the draft.
function gymEntryRead() {
  const d = gymSession.entry.draft;
  Object.keys(GYM_NUMBERS).forEach(f => {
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
  // Doing one you'd taken off the list puts it back.
  if (gymExSaved.rows.get(normExercise(e.name))?.hidden) gymExSave(e.name, { hidden: false });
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

// Done and still to do, kept apart so it's plain what has been logged.
function gymEntryOverviewScreen() {
  const all = gymSession.sets;
  const kept = gymKeptSets();
  const editing = !!gymSession.editingMatchId;
  const sum = summariseGymSession(kept);
  const left = all.length - kept.length;
  const totals = [
    kept.length ? `${gymCountText(kept)} done` : "Nothing logged yet",
    sum.volume ? `${Math.round(sum.volume).toLocaleString("en-GB")} kg` : "",
    sum.seconds ? formatDuration(sum.seconds) : "",
    sum.km ? `${sum.km.toLocaleString("en-GB", { maximumFractionDigits: 2 })} km` : "",
    left ? `${gymCountText(all.filter(s => s.todo))} to go` : ""
  ].filter(Boolean).join(" · ");
  hideRestBar();

  const exercises = gymEntryExercises();
  const row = (x, todo) => {
    const sets = x.at.map(i => all[i]).filter(s => !!s.todo === todo);
    if (!sets.length) return "";
    return `
      <button type="button" class="gym-ex" data-gym-goto="${escapeHtml(x.name)}">
        <span class="gym-tick" data-on="${!todo}" aria-hidden="true"></span>
        <span class="gym-ex__main">
          <span class="review-ex__head">
            <span class="review-ex__name">${escapeHtml(x.name || "Unnamed")}</span>
            <span class="gym-ex__count">${sets.length === 1 && Number(sets[0].rounds) > 1 ? `${sets[0].rounds} rounds` : gymSetsWord(sets.length)}</span>
          </span>
          <span class="gym-ex__sets num">${sets.map(s => `<span>${escapeHtml(shortSetLabel(s))}</span>`).join("")}</span>
        </span>
        <span class="gym-chevron" aria-hidden="true">›</span>
      </button>`;
  };
  // A core or stretch still to do: tap it to change it, or run it from here.
  const quickTodoRow = (g) => `
    <div class="gym-todo-quick">
      <button type="button" class="gym-todo-quick__open" data-gym-block="${escapeHtml(g.block.id)}">
        ${gymBlockCardHtml(g.block, g.sets)}
        <span class="gym-chevron" aria-hidden="true">›</span>
      </button>
      <div class="gym-foot">
        ${gymQuickTimed(g.block) ? `<button type="button" class="btn" data-gym-quick-run="${escapeHtml(g.block.id)}">Start timer</button>` : ""}
        <button type="button" class="btn btn--ghost" data-gym-block-done="${escapeHtml(g.block.id)}">Mark as done</button>
      </div>
    </div>`;
  const blockRow = (g, todo) => todo && isGymQuick(g.block) ? quickTodoRow(g) : `
    <div class="gym-ex">
      <span class="gym-tick" data-on="${!todo}" aria-hidden="true"></span>
      <div class="gym-ex__main">
        ${gymBlockCardHtml(g.block, g.sets)}
        ${todo
          ? `<button type="button" class="team-link" data-gym-block-done="${escapeHtml(g.block.id)}">Mark as done</button>`
          : `<button type="button" class="team-link" data-gym-block="${escapeHtml(g.block.id)}">${isGymQuick(g.block) ? "Edit" : "Edit timer"}</button>`}
      </div>
    </div>`;
  const listOf = (todo) => exercises.map(x => row(x, todo)).join("")
    + gymSetGroups(all).filter(g => g.block && !!g.sets[0].todo === todo).map(g => blockRow(g, todo)).join("");

  form.innerHTML = `
    <h2 class="gym-heading">${editing ? "Your session" : "Session so far"}</h2>
    <p class="gym-sub num">${escapeHtml(totals)}</p>
    ${sum.problems.length ? `<div class="review-warn" role="alert">${sum.problems.map(p => `<p>${escapeHtml(p.text)}</p>`).join("")}</div>` : ""}
    ${kept.length ? `
      ${left ? `<p class="label gym-part">Done</p>` : ""}
      <div class="card gym-list">${listOf(false)}</div>` : ""}
    ${left ? `
      <div class="gym-list-head">
        <p class="label">Still to do</p>
        <button type="button" class="team-link" id="gym-all-done">Mark all as done</button>
      </div>
      <div class="gym-list gym-list--todo">${listOf(true)}</div>` : ""}
    <div class="gym-foot">
      <button type="button" class="btn btn--ghost" data-gym-pick>Add exercise</button>
      <button type="button" class="btn btn--ghost" data-gym-timer>Intervals / timer</button>
    </div>
    <button type="button" class="btn btn--ghost" id="gym-add-quick">Core or stretch</button>
    ${editing ? gymEntryDetailsHtml() : kept.length ? `
      <button type="button" class="btn" id="gym-finish">Finish</button>
      ${left ? `<p class="gym-sub">Only what's under Done is saved.</p>` : ""}` : ""}
    ${editing ? "" : `<button type="button" class="team-link gym-discard" id="gym-discard">Discard session</button>`}`;

  gymEntryWireLinks();
  if (editing) gymEntryWireDetails();
  document.getElementById("gym-finish")?.addEventListener("click", () => gymEntryGo({ finish: true }));
  document.getElementById("gym-discard")?.addEventListener("click", () => {
    if (!confirm("Delete this unfinished session? The sets logged so far will be lost.")) return;
    clearSessionProgress();
    gymSession = null;
    if (rest.endAt) stopRest();
    renderView();
    closeEntryScreen();
  });
  const mark = (which) => { all.filter(which).forEach(s => { delete s.todo; }); gymEntrySave(); renderGymSets(); };
  document.getElementById("gym-all-done")?.addEventListener("click", () => mark(() => true));
  form.querySelectorAll("[data-gym-block-done]").forEach(btn => btn.addEventListener("click", () => mark(s => s.block?.id === btn.dataset.gymBlockDone)));
  const blockSets = (id) => all.filter(s => s.block?.id === id);
  form.querySelectorAll("[data-gym-block]").forEach(btn => btn.addEventListener("click", () => {
    const id = btn.dataset.gymBlock;
    const sets = blockSets(id);
    gymEntryGo(isGymQuick(sets[0].block) ? { quick: { ...gymQuickFrom(sets, id), todo: !!sets[0].todo } } : { blockId: id });
  }));
  form.querySelectorAll("[data-gym-quick-run]").forEach(btn => btn.addEventListener("click", () => {
    const id = btn.dataset.gymQuickRun;
    gymQuickRun(gymQuickFrom(blockSets(id), id));
  }));
  document.getElementById("gym-add-quick").addEventListener("click", gymQuickOpen);
}

function gymEntryFinishScreen() {
  const left = gymSession.sets.filter(s => s.todo);
  hideRestBar();
  form.innerHTML = `
    <h2 class="gym-heading">Finish session</h2>
    <p class="gym-sub num">${escapeHtml(gymCountText(gymKeptSets()))}${left.length ? ` · ${gymCountText(left)} not done, left out` : ""}</p>
    ${gymEntryDetailsHtml()}
    <button type="button" class="btn btn--ghost" data-gym-overview>Back to session</button>`;
  gymEntryWireLinks();
  gymEntryWireDetails();
}

// Name, date, rating, notes and Save: the finish screen, and the bottom of
// the overview when changing a saved session.
function gymEntryDetailsHtml() {
  const extra = gymSession.extra = gymSession.extra || { date: "", rating: "", notes: "" };
  const names = [...new Set(matches.filter(m => m.sport === "gym").map(m => String(m.sessionName || "").trim()).filter(Boolean))];
  return `
    <datalist id="session-name-options">${names.map(v => `<option value="${escapeHtml(v)}"></option>`).join("")}</datalist>
    <div class="field">
      <label class="label" for="gym-session-name">Name</label>
      <input type="text" id="gym-session-name" maxlength="60" autocomplete="off" list="session-name-options" value="${escapeHtml(gymSession.name)}" placeholder="${escapeHtml(gymSessionTitle({ ...gymSession, name: "", sets: gymKeptSets() }))}">
    </div>
    <div class="gym-when">
      <div class="field">
        <label class="label" for="gym-date">Date</label>
        <input type="date" id="gym-date" max="${todayISODate()}" value="${escapeHtml(extra.date || todayISODate())}" required>
      </div>
      <div class="field">
        <label class="label" for="gym-rating">Rating</label>
        <select id="gym-rating">
          <option value="">–</option>
          ${Array.from({ length: 10 }, (_, i) => 10 - i).map(n => `<option${Number(extra.rating) === n ? " selected" : ""}>${n}</option>`).join("")}
        </select>
      </div>
    </div>
    <div class="field">
      <label class="label" for="gym-notes">Notes</label>
      <input type="text" id="gym-notes" value="${escapeHtml(extra.notes)}">
    </div>
    <button type="button" id="gym-save-btn" class="btn">${gymSession.editingMatchId ? "Save changes" : "Save session"}</button>`;
}

function gymEntryWireDetails() {
  const extra = gymSession.extra;
  const nameInput = document.getElementById("gym-session-name");
  nameInput.addEventListener("input", () => { gymSession.name = nameInput.value.trim(); gymEntrySave(); });
  document.getElementById("gym-date").addEventListener("change", (event) => { extra.date = event.target.value; gymEntrySave(); });
  document.getElementById("gym-notes").addEventListener("input", (event) => { extra.notes = event.target.value; gymEntrySave(); });
  document.getElementById("gym-rating").addEventListener("change", (event) => { extra.rating = Number(event.target.value) || ""; gymEntrySave(); });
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
    notes: String(gymSession.extra.notes || "").trim() || null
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
  if (!gymSession.quick) clearSessionProgress(); // a full session half done is still there
  return true;
}
