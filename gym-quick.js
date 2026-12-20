// Quick core and stretch sessions: how long, and (if you like) what you did,
// on one screen. One can be logged on its own or added to a gym session.
//
// It's a block, like a timer run (gym.js): one row per exercise sharing a
// block whose kind is "core" or "stretch" and whose `work` is the whole
// length in seconds. The length is also the first row's duration, so anything
// that adds up a session's time gets it right. It's never counted as sets.
//
// On screen: gymSession.entry.quick = { kind, minutes, moves, added, id }.
// id is the block being changed, or null for a new one. A session that's
// only this has gymSession.quick = true; it isn't kept as a draft, so it
// can't replace a full session that's half done.
//
// Loads after gym-exercises.js and before gym-entry.js. Prefixed `gymQuick`.

const GYM_QUICK_MOVES = {
  core: ["Plank", "Side plank", "Dead bug", "Leg raise", "Russian twist", "Crunches", "Bird dog", "Hollow hold"],
  stretch: ["Hamstrings", "Hip flexors", "Quads", "Calves", "Glutes", "Lower back", "Shoulders", "Chest"]
};

function gymQuickSets({ kind, minutes, moves, id }) {
  const block = { id: id || newBlockId(), kind, work: Math.round(minutes * 60), rest: 0, rounds: "" };
  const names = moves.length ? moves : [gymTypeLabel(kind)];
  return names.map((exercise, i) => ({ ...blankGymSet("time"), exercise, duration: i ? "" : block.work, block }));
}

// A block's rows → what the screen needs.
function gymQuickFrom(sets, id = null) {
  const { kind, work } = sets[0].block;
  return { kind, minutes: Math.max(1, Math.round((Number(work) || 0) / 60)), moves: gymQuickMoves(sets), id };
}

// The last one of a kind: { minutes } or null.
function gymQuickLast(kind) {
  const m = matches.filter(x => x.sport === "gym" && (x.sets || []).some(s => s.block?.kind === kind))
    .sort((x, y) => (y.date || "").localeCompare(x.date || ""))[0];
  return m ? gymQuickFrom(m.sets.filter(s => s.block?.kind === kind)) : null;
}

const gymQuickNew = (kind) => ({ kind, minutes: gymQuickLast(kind)?.minutes || 10, moves: [], id: null });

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

function gymQuickScreen() {
  const q = gymSession.entry.quick;
  const alone = !!gymSession.quick;
  const extra = gymSession.extra = gymSession.extra || { date: "", rating: "", notes: "" };
  const saveText = () => `${alone ? "Save" : q.id ? "Change to" : "Add"} ${q.minutes || 0} min ${q.kind}`;
  const has = (name) => q.moves.some(x => normExercise(x) === normExercise(name));
  hideRestBar();
  form.innerHTML = `
    <div class="gym-kind" role="group" aria-label="Type">
      ${GYM_QUICK.map(k => `<button type="button" data-quick-kind="${k.id}" aria-pressed="${k.id === q.kind}">${k.label}</button>`).join("")}
    </div>
    <div class="gym-number gym-quick-time">
      <button type="button" data-quick-step="-1" aria-label="Less time">−</button>
      <div class="gym-number__value">
        <input id="gym-quick-min" class="num" type="number" inputmode="numeric" autocomplete="off" value="${q.minutes}" aria-label="Minutes">
        <span aria-hidden="true">minutes</span>
      </div>
      <button type="button" data-quick-step="1" aria-label="More time">+</button>
    </div>
    <p class="label" id="gym-quick-what">What you did (optional)</p>
    <div class="gym-quick-moves" role="group" aria-labelledby="gym-quick-what">
      ${gymQuickOptions(q).map(name => `<button type="button" data-quick-move="${escapeHtml(name)}" aria-pressed="${has(name)}">${escapeHtml(name)}</button>`).join("")}
    </div>
    <div class="gym-quick-add">
      <input type="text" id="gym-quick-other" maxlength="60" autocomplete="off" placeholder="Something else" aria-label="Something else">
      <button type="button" class="btn btn--ghost" id="gym-quick-add">Add</button>
    </div>
    ${alone ? `<div class="field">
      <label class="label" for="gym-date">Date</label>
      <input type="date" id="gym-date" max="${todayISODate()}" value="${escapeHtml(extra.date || todayISODate())}" required>
    </div>` : ""}
    <button type="button" class="btn" id="gym-save-btn">${saveText()}</button>
    ${alone ? "" : `<div class="gym-foot">
      <button type="button" class="btn btn--ghost" id="gym-quick-cancel">Cancel</button>
      ${q.id ? `<button type="button" class="btn btn--ghost" id="gym-quick-remove">Remove</button>` : ""}
    </div>`}`;

  const min = document.getElementById("gym-quick-min");
  const save = document.getElementById("gym-save-btn");
  const setMinutes = (v) => { q.minutes = Math.min(600, Math.max(0, Math.round(Number(v) || 0))); save.textContent = saveText(); showFieldError(min, ""); gymEntrySave(); };
  min.addEventListener("focus", () => min.select());
  min.addEventListener("input", () => setMinutes(min.value));
  min.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); min.blur(); } });
  form.querySelectorAll("[data-quick-step]").forEach(btn => btn.addEventListener("click", () => {
    setMinutes(Math.max(1, q.minutes + Number(btn.dataset.quickStep)));
    min.value = q.minutes;
  }));
  form.querySelectorAll("[data-quick-kind]").forEach(btn => btn.addEventListener("click", () => {
    if (btn.dataset.quickKind === q.kind) return;
    // The time you've set stays; what you ticked belongs to the other kind.
    Object.assign(q, { kind: btn.dataset.quickKind, moves: [], added: [] });
    if (alone) gymSession.type = q.kind;
    gymEntrySave();
    renderGymSets();
  }));
  form.querySelectorAll("[data-quick-move]").forEach(btn => btn.addEventListener("click", () => {
    const name = btn.dataset.quickMove;
    q.moves = has(name) ? q.moves.filter(x => normExercise(x) !== normExercise(name)) : [...q.moves, name];
    btn.setAttribute("aria-pressed", String(has(name)));
    gymEntrySave();
  }));
  const other = document.getElementById("gym-quick-other");
  const addOther = () => {
    const typed = other.value.trim();
    if (!typed) { other.focus(); return; }
    // One that's already there is ticked, not added twice.
    const name = gymQuickOptions(q).find(x => normExercise(x) === normExercise(typed)) || typed;
    q.added = [...(q.added || []), name];
    if (!has(name)) q.moves.push(name);
    gymEntrySave();
    renderGymSets();
  };
  document.getElementById("gym-quick-add").addEventListener("click", addOther);
  other.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); addOther(); } });
  document.getElementById("gym-date")?.addEventListener("change", (event) => { extra.date = event.target.value; });

  save.addEventListener("click", () => {
    if (!q.minutes) { showFieldError(min, "Add the minutes."); min.focus(); return; }
    // Typed but not added yet: it was meant to count.
    const typed = other.value.trim();
    if (typed && !has(typed)) q.moves.push(typed);
    const sets = gymQuickSets(q);
    if (alone) { gymSession.sets = sets; gymEntrySaveSession(); return; }
    const at = q.id ? gymSession.sets.findIndex(s => s.block?.id === q.id) : -1;
    gymSession.sets = gymSession.sets.filter(s => !q.id || s.block?.id !== q.id);
    gymSession.sets.splice(at < 0 ? gymSession.sets.length : at, 0, ...sets);
    gymEntryGo(null);
  });
  document.getElementById("gym-quick-cancel")?.addEventListener("click", () => gymEntryGo(null));
  document.getElementById("gym-quick-remove")?.addEventListener("click", () => {
    gymSession.sets = gymSession.sets.filter(s => s.block?.id !== q.id);
    gymEntryGo(null);
  });
}
