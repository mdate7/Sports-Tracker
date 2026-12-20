// Quick core and stretch sessions, on one screen. Two ways to do one:
//
//   timed         pick the exercises, a time for each, the rest between and
//                 the rounds, then run it on the workout timer (gym.js) or
//                 save it as done
//   just minutes  how long, and (if you like) what you did
//
// One can be logged on its own or added to a gym session. In a session, the
// timed ones done before are listed to pick from (gymQuickRoutines); picked
// ones wait under "Still to do" until they're run or marked as done.
//
// It's a block, like a timer run: one row per exercise sharing a block whose
// kind is "core" or "stretch" and whose `work` is the whole length in
// seconds, rests included. A timed one also has the block's rest and rounds,
// and each row has its own rounds and total time. Just minutes has no rounds,
// and puts the length on the first row, so anything that adds up a session's
// time gets it right. Never counted as sets.
//
// On screen: gymSession.entry.quick = { kind, timed, minutes, moves, secs,
// times, rest, rounds, added, id, todo, fresh }. moves are names in the order
// picked; times holds the seconds of any that differ from secs. id is the block
// being changed, or null for a new one; todo says that block hasn't been done
// yet; fresh is one started empty rather than from last time. A session that's only this has
// gymSession.quick = true; it isn't kept as a draft, so it can't replace a
// full session that's half done.
//
// Loads after gym-exercises.js and before gym-entry.js. Prefixed `gymQuick`.

const GYM_QUICK_MOVES = {
  core: ["Plank", "Side plank", "Dead bug", "Leg raise", "Russian twist", "Crunches", "Bird dog", "Hollow hold"],
  stretch: ["Hamstrings", "Hip flexors", "Quads", "Calves", "Glutes", "Lower back", "Shoulders", "Chest"]
};

const gymQuickSecs = (q, name) => q.times[normExercise(name)] || q.secs;
const gymQuickPlan = (q) => q.moves.map(name => ({ name, secs: gymQuickSecs(q, name) }));

// The whole length in seconds: no rest after the last one.
function gymQuickLength(moves, rest, done) {
  let total = rest * Math.max(0, done - 1);
  for (let i = 0; i < done; i++) total += moves[i % moves.length].secs;
  return total;
}

// A timed one → sets. `done` is how many goes were finished, in order, so
// stopping early only logs what was done.
function gymQuickTimedSets({ kind, moves, rest, id }, done) {
  if (!done || !moves.length) return [];
  const n = moves.length;
  const block = { id: id || newBlockId(), kind, work: gymQuickLength(moves, rest, done), rest, rounds: Math.max(1, Math.floor(done / n)) };
  return moves.slice(0, done).map((m, i) => {
    const goes = Math.floor(done / n) + (i < done % n ? 1 : 0);
    return { ...blankGymSet("time"), exercise: m.name, duration: m.secs * goes, rounds: goes, block };
  });
}

function gymQuickSets(q) {
  if (q.timed) return gymQuickTimedSets({ ...q, moves: gymQuickPlan(q) }, q.moves.length * q.rounds);
  const block = { id: q.id || newBlockId(), kind: q.kind, work: Math.round(q.minutes * 60), rest: 0, rounds: "" };
  const names = q.moves.length ? q.moves : [gymTypeLabel(q.kind)];
  return names.map((exercise, i) => ({ ...blankGymSet("time"), exercise, duration: i ? "" : block.work, block }));
}

const GYM_QUICK_USUAL = { timed: true, minutes: 10, moves: [], secs: 45, times: {}, rest: 15, rounds: 3, added: [] };

// A block's rows → what the screen needs.
function gymQuickFrom(sets, id = null) {
  const { block } = sets[0];
  const q = { ...GYM_QUICK_USUAL, times: {}, added: [], kind: block.kind, timed: gymQuickTimed(block), minutes: gymQuickMinutes(block), moves: gymQuickMoves(sets), id };
  if (!q.timed) return q;
  q.secs = gymQuickEach(sets[0]) || q.secs;
  sets.forEach(s => { if (gymQuickEach(s)) q.times[normExercise(s.exercise)] = gymQuickEach(s); });
  return { ...q, rest: Number(block.rest) || 0, rounds: Number(block.rounds) };
}

// The last one of a kind, or null.
function gymQuickLast(kind) {
  const m = matches.filter(x => x.sport === "gym" && (x.sets || []).some(s => s.block?.kind === kind))
    .sort((x, y) => (y.date || "").localeCompare(x.date || ""))[0];
  if (!m) return null;
  const id = m.sets.find(s => s.block?.kind === kind).block.id;
  return gymQuickFrom(m.sets.filter(s => s.block?.id === id));
}

// A new one starts as the last one was. A timed routine comes back whole;
// for just minutes, what you did is left to tick, so nothing's logged that
// wasn't done.
function gymQuickNew(kind) {
  const last = gymQuickLast(kind);
  if (!last) return { ...GYM_QUICK_USUAL, times: {}, moves: [], added: [], kind, id: null };
  return last.timed ? last : { ...last, moves: [] };
}

const gymQuickBlank = (kind) => ({ ...GYM_QUICK_USUAL, times: {}, moves: [], added: [], kind, id: null, fresh: true });

// --- Routines: the timed ones done before ----------------------------------------

// Nothing extra is stored: the list is worked out from saved sessions, newest
// first. The same exercises, times, rest and rounds is one routine, however
// often it's been done. One stopped part-way through a round only counts if
// the routine was never finished, so stopping early doesn't add near-copies.
function gymQuickRoutines() {
  const found = new Map();
  const partial = [];
  const shapeOf = (q) => JSON.stringify([q.kind, gymQuickPlan(q).map(m => [normExercise(m.name), m.secs]), q.rest]);
  const add = (q, date) => {
    const key = `${shapeOf(q)}x${q.rounds}`;
    const same = found.get(key);
    if (same) { same.times++; return; }
    found.set(key, { key, q, date, times: 1 });
  };
  matches.filter(m => m.sport === "gym")
    .sort((x, y) => (y.date || "").localeCompare(x.date || ""))
    .forEach(m => gymSetGroups(m.sets).forEach(({ block, sets }) => {
      if (!block || !gymQuickTimed(block)) return;
      const q = gymQuickFrom(sets);
      if (!q.moves.length) return;
      if (sets.some(s => Number(s.rounds) !== q.rounds)) partial.push([q, m.date]);
      else add(q, m.date);
    }));
  const whole = new Set([...found.values()].map(r => shapeOf(r.q)));
  partial.forEach(([q, date]) => { if (!whole.has(shapeOf(q))) add(q, date); });
  return [...found.values()].sort((x, y) => (y.date || "").localeCompare(x.date || ""));
}

// Where "Core or stretch" goes: what you've done before, or straight to a new
// one if there's nothing to pick from yet.
function gymQuickOpen() {
  gymEntryGo(gymQuickRoutines().length ? { routines: true, picked: [] } : { quick: gymQuickNew("core") });
}

const GYM_ROUTINES_SHOWN = 5; // of each kind, before "Show more"

function gymQuickRoutinesScreen() {
  const e = gymSession.entry;
  const all = gymQuickRoutines();
  e.picked = (e.picked || []).filter(key => all.some(r => r.key === key));
  const row = (r) => {
    const sets = gymQuickSets(r.q);
    const { moves, shape } = gymQuickWords(sets[0].block, sets);
    const often = r.times === 1 ? "Done once" : r.times === 2 ? "Done twice" : `Done ${r.times} times`;
    return `
      <button type="button" class="gym-routine" data-routine="${all.indexOf(r)}" aria-pressed="${e.picked.includes(r.key)}">
        <span class="gym-quick__min num">${gymQuickMinutes(sets[0].block)}<small>min</small></span>
        <span class="gym-quick__main">
          <span class="gym-quick__title">${escapeHtml(moves)}</span>
          <span class="gym-quick__moves">${shape}</span>
          <span class="gym-quick__moves">${often}${r.date ? ` · last ${formatFixtureDate(r.date)}` : ""}</span>
        </span>
        <span class="gym-tick" data-on="${e.picked.includes(r.key)}" aria-hidden="true"></span>
      </button>`;
  };
  hideRestBar();
  form.innerHTML = `
    <div>
      <h2 class="gym-heading">Core and stretch</h2>
      <p class="gym-sub">Ones you've done before. Pick one or more.</p>
    </div>
    ${GYM_QUICK.map(k => {
      const mine = all.filter(r => r.q.kind === k.id);
      if (!mine.length) return "";
      // Anything picked stays in view.
      const shown = e.showAll ? mine : mine.filter((r, i) => i < GYM_ROUTINES_SHOWN || e.picked.includes(r.key));
      return `
        <p class="label gym-part">${k.label}</p>
        <div class="card gym-list">${shown.map(row).join("")}</div>
        ${shown.length < mine.length ? `<button type="button" class="team-link gym-discard" data-routines-all>Show ${mine.length - shown.length} more</button>` : ""}`;
    }).join("")}
    <div class="gym-foot--stick">
      <button type="button" class="btn" id="gym-routines-add"></button>
      <div class="gym-foot">
        <button type="button" class="btn btn--ghost" id="gym-routines-cancel">Cancel</button>
        <button type="button" class="btn btn--ghost" id="gym-routines-new">New or just minutes</button>
      </div>
    </div>`;

  const addBtn = document.getElementById("gym-routines-add");
  const paint = () => {
    addBtn.disabled = !e.picked.length;
    addBtn.textContent = e.picked.length ? `Add ${e.picked.length} to session` : "Add to session";
  };
  form.querySelectorAll("[data-routine]").forEach(btn => btn.addEventListener("click", () => {
    const { key } = all[btn.dataset.routine];
    const on = !e.picked.includes(key);
    e.picked = on ? [...e.picked, key] : e.picked.filter(x => x !== key);
    btn.setAttribute("aria-pressed", String(on));
    btn.querySelector(".gym-tick").dataset.on = String(on);
    paint();
  }));
  form.querySelectorAll("[data-routines-all]").forEach(btn => btn.addEventListener("click", () => { e.showAll = true; renderGymSets(); }));
  addBtn.addEventListener("click", () => {
    // Waiting to be done, unless it's a saved session being corrected: what's
    // added to that has already happened.
    const todo = !gymSession.editingMatchId;
    e.picked.forEach(key => gymSession.sets.push(...gymQuickSets(all.find(r => r.key === key).q).map(s => (todo ? { ...s, todo: true } : s))));
    gymEntryGo(null);
  });
  document.getElementById("gym-routines-cancel").addEventListener("click", () => gymEntryGo(null));
  document.getElementById("gym-routines-new").addEventListener("click", () => gymEntryGo({ quick: gymQuickBlank("core") }));
  paint();
}

// Runs one on the workout timer. With an id, what's done replaces that block.
function gymQuickRun(q) {
  startGymTimer({ mode: "intervals", rest: q.rest, rounds: q.rounds, quick: { kind: q.kind, moves: gymQuickPlan(q), rest: q.rest, id: q.id } });
}

// --- The screen for one ------------------------------------------------------------

function gymQuickStart(kind) {
  gymSession = { quick: true, type: kind, name: "", sets: [], entry: { quick: gymQuickNew(kind) } };
  renderGymSets();
  window.scrollTo(0, 0);
}

// The usual ones, then any of your own from before, then what's ticked.
function gymQuickOptions(q) {
  const all = new Map();
  const add = (name) => { const key = normExercise(name); if (key && !all.has(key)) all.set(key, String(name).trim()); };
  GYM_QUICK_MOVES[q.kind].forEach(add);
  const past = new Map();
  matches.filter(m => m.sport === "gym").forEach(m => gymQuickMoves((m.sets || []).filter(s => s.block?.kind === q.kind)).forEach(x => past.set(x, (past.get(x) || 0) + 1)));
  [...past].sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([name]) => add(name));
  (q.added || []).forEach(add);
  q.moves.forEach(add);
  return [...all.values()];
}

// The three numbers of a timed one. Rest can be none.
const GYM_QUICK_NUMBERS = {
  secs: { label: "Time each", unit: "sec", by: 5, min: 5, max: 900, less: "Less time each", more: "More time each" },
  rest: { label: "Rest between", unit: "sec", by: 5, min: 0, max: 600, less: "Less rest", more: "More rest" },
  rounds: { label: "Rounds", unit: "", by: 1, min: 1, max: 50, less: "Fewer rounds", more: "More rounds" }
};

const gymQuickStepHtml = (attrs, { label, unit, less, more }, value) => `
  <div class="gym-number gym-number--small" ${attrs}>
    <span class="gym-number__name">${escapeHtml(label)}${unit ? ` <small>${unit}</small>` : ""}</span>
    <button type="button" data-by="-1" aria-label="${escapeHtml(less)}">−</button>
    <div class="gym-number__value"><input class="num" type="number" inputmode="numeric" autocomplete="off" value="${value}" aria-label="${escapeHtml(label)}${unit ? " in seconds" : ""}"></div>
    <button type="button" data-by="1" aria-label="${escapeHtml(more)}">+</button>
  </div>`;

function gymQuickScreen() {
  const q = gymSession.entry.quick;
  const alone = !!gymSession.quick;
  const extra = gymSession.extra = gymSession.extra || { date: "", rating: "", notes: "" };
  const has = (name) => q.moves.some(x => normExercise(x) === normExercise(name));
  const length = () => gymQuickLength(gymQuickPlan(q), q.rest, q.moves.length * q.rounds);
  const verb = alone ? "Save" : q.id ? "Change" : "Add";
  const saveText = () => q.todo ? "Save changes" : q.timed ? `${verb} without the timer` : `${verb}${verb === "Change" ? " to" : ""} ${q.minutes || 0} min ${q.kind}`;
  hideRestBar();
  form.innerHTML = `
    <div class="gym-kind" role="group" aria-label="Type">
      ${GYM_QUICK.map(k => `<button type="button" data-quick-kind="${k.id}" aria-pressed="${k.id === q.kind}">${k.label}</button>`).join("")}
    </div>
    <div class="gym-choices" role="group" aria-label="How to log it">
      <button type="button" class="chip" data-quick-timed="1" data-sport="gym" aria-pressed="${q.timed}">Timed exercises</button>
      <button type="button" class="chip" data-quick-timed="" data-sport="gym" aria-pressed="${!q.timed}">Just minutes</button>
    </div>
    ${q.timed ? "" : `<div class="gym-number gym-quick-time">
      <button type="button" data-quick-step="-1" aria-label="Less time">−</button>
      <div class="gym-number__value">
        <input id="gym-quick-min" class="num" type="number" inputmode="numeric" autocomplete="off" value="${q.minutes}" aria-label="Minutes">
        <span aria-hidden="true">minutes</span>
      </div>
      <button type="button" data-quick-step="1" aria-label="More time">+</button>
    </div>`}
    <p class="label" id="gym-quick-what">${q.timed ? "Exercises, in order" : "What you did (optional)"}</p>
    <div class="gym-quick-moves" role="group" aria-labelledby="gym-quick-what" data-timed="${q.timed}">
      ${gymQuickOptions(q).map(name => `<button type="button" data-quick-move="${escapeHtml(name)}" aria-pressed="${has(name)}"><span>${escapeHtml(name)}</span></button>`).join("")}
    </div>
    <div class="gym-quick-add">
      <input type="text" id="gym-quick-other" maxlength="60" autocomplete="off" placeholder="Something else" aria-label="Something else">
      <button type="button" class="btn btn--ghost" id="gym-quick-add">Add</button>
    </div>
    ${q.timed ? `
      <div class="card gym-quick-plan">
        ${Object.entries(GYM_QUICK_NUMBERS).map(([f, n]) => gymQuickStepHtml(`data-quick-number="${f}"`, n, q[f])).join("")}
      </div>
      <div id="gym-quick-own"></div>` : ""}
    ${alone ? `<div class="field">
      <label class="label" for="gym-date">Date</label>
      <input type="date" id="gym-date" max="${todayISODate()}" value="${escapeHtml(extra.date || todayISODate())}" required>
    </div>` : ""}
    <p class="field-error" id="gym-quick-error" role="alert" hidden></p>
    ${q.timed ? `<button type="button" class="btn" id="gym-quick-go"></button>` : ""}
    <button type="button" class="btn${q.timed ? " btn--ghost" : ""}" id="gym-save-btn"></button>
    ${alone ? "" : `<div class="gym-foot">
      <button type="button" class="btn btn--ghost" id="gym-quick-cancel">Cancel</button>
      ${q.id ? `<button type="button" class="btn btn--ghost" id="gym-quick-remove">Remove</button>` : ""}
    </div>`}`;

  const $ = (id) => document.getElementById(id);
  const complain = (text) => { $("gym-quick-error").textContent = text; $("gym-quick-error").hidden = !text; };

  // What follows from the numbers: the buttons, and the order on each tile.
  const paint = () => {
    $("gym-save-btn").textContent = saveText();
    if ($("gym-quick-go")) $("gym-quick-go").textContent = q.moves.length ? `Start timer · ${formatDuration(length())}` : "Start timer";
    form.querySelectorAll("[data-quick-move]").forEach(btn => {
      const at = q.moves.findIndex(x => normExercise(x) === normExercise(btn.dataset.quickMove));
      btn.setAttribute("aria-pressed", String(at >= 0));
      btn.dataset.order = at >= 0 && q.timed ? at + 1 : "✓";
    });
    complain("");
    gymEntrySave();
  };

  // − value + rows, with typing. `set` gets a number already in range.
  const wire = (row, n, set) => {
    const input = row.querySelector("input");
    const keep = (v) => Math.min(n.max, Math.max(n.min, Math.round(Number(v) || 0)));
    row.querySelectorAll("[data-by]").forEach(btn => btn.addEventListener("click", () => {
      input.value = keep((Number(input.value) || 0) + n.by * Number(btn.dataset.by));
      set(Number(input.value));
      paint();
    }));
    input.addEventListener("focus", () => input.select());
    input.addEventListener("input", () => { set(keep(input.value)); paint(); });
    input.addEventListener("blur", () => { input.value = keep(input.value); });
    input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); input.blur(); } });
  };

  // Each exercise's own time, folded away: most routines use one for all.
  const paintOwn = () => {
    const box = $("gym-quick-own");
    if (!box) return;
    const differs = q.moves.some(name => gymQuickSecs(q, name) !== q.secs);
    const open = differs || box.querySelector("details")?.open;
    box.innerHTML = q.moves.length < 2 ? "" : `
      <details class="card gym-quick-own"${open ? " open" : ""}>
        <summary>Different times for each</summary>
        ${q.moves.map((name, i) => gymQuickStepHtml(`data-quick-own="${i}"`, { label: name, unit: "", less: `Less time for ${name}`, more: `More time for ${name}` }, gymQuickSecs(q, name))).join("")}
      </details>`;
    box.querySelectorAll("[data-quick-own]").forEach(row =>
      wire(row, GYM_QUICK_NUMBERS.secs, (v) => { q.times[normExercise(q.moves[row.dataset.quickOwn])] = v; }));
  };
  form.querySelectorAll("[data-quick-number]").forEach(row => {
    const f = row.dataset.quickNumber;
    wire(row, GYM_QUICK_NUMBERS[f], (v) => {
      q[f] = v;
      if (f === "secs") { q.times = {}; paintOwn(); } // one time for all again
    });
  });

  const min = $("gym-quick-min");
  const setMinutes = (v) => { q.minutes = Math.min(600, Math.max(0, Math.round(Number(v) || 0))); paint(); };
  min?.addEventListener("focus", () => min.select());
  min?.addEventListener("input", () => setMinutes(min.value));
  min?.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); min.blur(); } });
  form.querySelectorAll("[data-quick-step]").forEach(btn => btn.addEventListener("click", () => {
    setMinutes(Math.max(1, q.minutes + Number(btn.dataset.quickStep)));
    min.value = q.minutes;
  }));

  form.querySelectorAll("[data-quick-kind]").forEach(btn => btn.addEventListener("click", () => {
    const kind = btn.dataset.quickKind;
    if (kind === q.kind) return;
    // The other kind as it was last done, in the way you're logging this one.
    const next = q.fresh ? gymQuickBlank(kind) : gymQuickNew(kind);
    gymSession.entry.quick = { ...next, timed: q.timed, moves: q.timed && next.timed ? next.moves : [], id: q.id, todo: q.todo };
    if (alone) gymSession.type = kind;
    gymEntrySave();
    renderGymSets();
  }));
  form.querySelectorAll("[data-quick-timed]").forEach(btn => btn.addEventListener("click", () => {
    if (!!btn.dataset.quickTimed === q.timed) return;
    q.timed = !!btn.dataset.quickTimed;
    gymEntrySave();
    renderGymSets();
  }));
  form.querySelectorAll("[data-quick-move]").forEach(btn => btn.addEventListener("click", () => {
    const name = btn.dataset.quickMove;
    q.moves = has(name) ? q.moves.filter(x => normExercise(x) !== normExercise(name)) : [...q.moves, name];
    paint();
    paintOwn();
  }));
  const other = $("gym-quick-other");
  // One that's already there is ticked, not added twice.
  const takeTyped = () => {
    const typed = other.value.trim();
    if (!typed) return false;
    const name = gymQuickOptions(q).find(x => normExercise(x) === normExercise(typed)) || typed;
    q.added = [...(q.added || []), name];
    if (!has(name)) q.moves.push(name);
    return true;
  };
  const addOther = () => {
    if (!takeTyped()) { other.focus(); return; }
    gymEntrySave();
    renderGymSets();
  };
  $("gym-quick-add").addEventListener("click", addOther);
  other.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); addOther(); } });
  $("gym-date")?.addEventListener("change", (event) => { extra.date = event.target.value; });

  // Typed but not added yet: it was meant to count.
  const ready = () => {
    takeTyped();
    other.value = "";
    if (!q.timed && !q.minutes) { complain("Add the minutes."); min.focus(); return false; }
    if (q.timed && !q.moves.length) { complain("Pick at least one exercise."); return false; }
    return true;
  };
  $("gym-quick-go")?.addEventListener("click", () => {
    if (ready()) gymQuickRun(q);
  });
  $("gym-save-btn").addEventListener("click", () => { if (ready()) gymQuickKeep(gymQuickSets(q).map(s => (q.todo ? { ...s, todo: true } : s)), q.id); });
  $("gym-quick-cancel")?.addEventListener("click", () => gymEntryGo(null));
  $("gym-quick-remove")?.addEventListener("click", () => {
    gymSession.sets = gymSession.sets.filter(s => s.block?.id !== q.id);
    gymEntryGo(null);
  });
  paint();
  paintOwn();
}

// Saves it if it's by itself, or puts it in the session: where it was, if
// it's one being changed (id).
function gymQuickKeep(sets, id) {
  if (gymSession.quick) { gymSession.sets = sets; gymEntrySaveSession(); return; }
  const at = id ? gymSession.sets.findIndex(s => s.block?.id === id) : -1;
  gymSession.sets = gymSession.sets.filter(s => !id || s.block?.id !== id);
  gymSession.sets.splice(at < 0 ? gymSession.sets.length : at, 0, ...sets);
  gymEntryGo(null);
}
