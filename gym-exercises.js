// My exercises: the list to choose from when logging a gym session.
//
// The list is everything you've logged before, plus what's been added by
// hand, minus what's been taken off. Only those changes, and how much the
// − / + buttons move for an exercise, are stored (table gym_exercises), so the
// list is right from the start and can't drift from what's been logged.
//
// Loads after gym.js and before gym-entry.js. Functions are prefixed `gymEx`.

const gymExSaved = { userId: null, rows: new Map(), loading: null, retryAt: 0 };

// How far one tap moves the weight or time. Always by the same amount, from
// whatever number is there.
const GYM_EX_STEPS = {
  reps: { of: "weight", usual: 2.5, sizes: [[1, "1 kg"], [2.5, "2.5 kg"], [5, "5 kg"]] },
  time: { of: "duration", usual: 60, sizes: [[15, "15 sec"], [60, "1 min"], [300, "5 min"]] }
};

// Loaded once per person, when they first open a gym screen. If it fails the
// list still works from what's been logged.
async function gymExLoad() {
  const userId = await ensureSignedIn();
  if (!userId || gymExSaved.userId === userId) return false;
  const { data, error } = await supabaseClient.from("gym_exercises").select("*").eq("user_id", userId);
  if (error) { console.error("Failed to load your exercises:", error); gymExSaved.retryAt = Date.now() + 60000; return false; }
  // Someone else signed in on this phone: their list, not the last person's.
  // Otherwise anything changed while this was loading is newer than it.
  const newer = gymExSaved.userId ? [] : [...gymExSaved.rows];
  gymExSaved.userId = userId;
  gymExSaved.rows = new Map([...(data || []).map(r => [r.key, r]), ...newer]);
  return gymExSaved.rows.size > 0;
}

// Loads, then redraws the exercise list if it's on screen and nothing has
// been typed yet.
function gymExEnsure() {
  if (gymExSaved.loading || Date.now() < gymExSaved.retryAt) return;
  gymExSaved.loading = gymExLoad()
    .then(changed => {
      const find = document.getElementById("gym-find");
      if (changed && gymSession && find && !find.value && document.activeElement !== find) renderGymSets();
    })
    .catch(err => console.error("Loading your exercises threw:", err))
    .finally(() => { gymExSaved.loading = null; });
}

// Saves a change to one exercise. The screen changes straight away; false
// means it didn't reach the database.
async function gymExSave(name, change) {
  const key = normExercise(name);
  if (!key) return false;
  const was = gymExSaved.rows.get(key);
  const row = { key, name: String(name).trim().slice(0, 60), muscle_group: muscleGroupFor(name) || null, measure: lastMeasureFor(name) || "reps", step: null, hidden: false, ...was, ...change };
  gymExSaved.rows.set(key, row);
  const userId = await ensureSignedIn();
  const { error } = userId
    ? await supabaseClient.from("gym_exercises").upsert(
      { user_id: userId, key, name: row.name, muscle_group: row.muscle_group, measure: row.measure, step: row.step, hidden: row.hidden },
      { onConflict: "user_id,key" })
    : { error: new Error("Not signed in") };
  if (!error) return true;
  console.error("Failed to save the exercise:", error);
  // With no signal, a new step or exercise still works for this session. One
  // that couldn't be removed goes back, as it would be back next time anyway.
  if (change.hidden) { if (was) gymExSaved.rows.set(key, was); else gymExSaved.rows.delete(key); }
  return false;
}

// The step for an exercise: the one picked for it, else the usual one.
function gymExStep(name, measure) {
  const steps = GYM_EX_STEPS[measure];
  const saved = Number(gymExSaved.rows.get(normExercise(name))?.step);
  return steps.sizes.some(([size]) => size === saved) ? saved : steps.usual;
}

// The list, the ones you do most in this type of session first:
// [{ key, name, muscle, area, score }].
function gymExList() {
  const found = new Map();
  matches.filter(m => m.sport === "gym").sort((x, y) => (y.date || "").localeCompare(x.date || "")).forEach(m => {
    const seen = new Set();
    (m.sets || []).forEach(s => {
      const key = normExercise(s.exercise);
      if (!key || s.block) return;
      if (!found.has(key)) found.set(key, { key, name: s.exercise.trim(), muscle: "", score: 0 });
      const x = found.get(key);
      if (!x.muscle) x.muscle = String(s.muscleGroup || "").trim();
      if (!seen.has(key)) x.score += m.type === gymSession?.type ? 3 : 1;
      seen.add(key);
    });
  });
  gymExSaved.rows.forEach((row, key) => {
    if (row.hidden) { found.delete(key); return; }
    if (!found.has(key)) found.set(key, { key, name: row.name, muscle: "", score: 0 });
    const x = found.get(key);
    if (!x.muscle) x.muscle = row.muscle_group || "";
  });
  return [...found.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .map(x => ({ ...x, area: (gymAreasIn(x.muscle)[0] || x.muscle).replace("Delts", "Shoulders") }));
}

// --- Taking exercises off the list ------------------------------------------------------

function gymExEditScreen() {
  const list = gymExList().sort((a, b) => a.name.localeCompare(b.name));
  hideRestBar();
  form.innerHTML = `
    <h2 class="gym-heading">My exercises</h2>
    <p class="gym-sub">Removing one only takes it off this list. Sessions you've logged don't change.</p>
    ${list.length ? `<div class="card gym-list">
      ${list.map(x => `
        <div class="gym-ex-edit">
          <span class="repeat-row__main">
            <span class="repeat-row__title">${escapeHtml(x.name)}</span>
            ${x.muscle ? `<span class="repeat-row__meta">${escapeHtml(x.muscle)}</span>` : ""}
          </span>
          <button type="button" class="btn btn--ghost btn--sm" data-gymex-remove="${escapeHtml(x.name)}" aria-label="Remove ${escapeHtml(x.name)}">Remove</button>
        </div>`).join("")}
    </div>` : `<p class="gym-sub">Nothing here yet.</p>`}
    <div class="gym-foot gym-foot--stick">
      <button type="button" class="btn btn--ghost" id="gymex-new">New exercise</button>
      <button type="button" class="btn" id="gymex-done">Done</button>
    </div>`;
  form.querySelectorAll("[data-gymex-remove]").forEach(btn => btn.addEventListener("click", async () => {
    const name = btn.dataset.gymexRemove;
    btn.disabled = true;
    const ok = await gymExSave(name, { hidden: true });
    if (!ok) { btn.disabled = false; alert(`Couldn't remove ${name}. Try again.`); return; }
    btn.closest(".gym-ex-edit").remove();
  }));
  document.getElementById("gymex-new").addEventListener("click", () => gymEntryGo({ create: true, name: "" }));
  document.getElementById("gymex-done").addEventListener("click", () => gymEntryGo({ pick: true }));
}

// --- Adding one ---------------------------------------------------------------------------

function gymExNewScreen() {
  const e = gymSession.entry;
  e.measure = e.measure || (["cardio", "class"].includes(gymSession.type) ? "time" : "reps");
  e.area = e.area || "";
  hideRestBar();
  form.innerHTML = `
    <h2 class="gym-heading">New exercise</h2>
    <div class="field">
      <label class="label" for="gymex-name">Name</label>
      <input type="text" id="gymex-name" maxlength="60" autocomplete="off" value="${escapeHtml(e.name || "")}">
    </div>
    <p class="label" id="gymex-area-label">Body area</p>
    <div class="gym-choices" role="group" aria-labelledby="gymex-area-label">
      ${GYM_USUAL_AREAS.map(a => `<button type="button" class="chip" data-gymex-area="${a}" data-sport="gym" aria-pressed="${a === e.area}">${a}</button>`).join("")}
    </div>
    <p class="label" id="gymex-measure-label">Measured by</p>
    <div class="gym-choices" role="group" aria-labelledby="gymex-measure-label">
      <button type="button" class="chip" data-gymex-measure="reps" data-sport="gym" aria-pressed="${e.measure === "reps"}">Weight and reps</button>
      <button type="button" class="chip" data-gymex-measure="time" data-sport="gym" aria-pressed="${e.measure === "time"}">Time</button>
    </div>
    <div class="gym-foot">
      <button type="button" class="btn btn--ghost" id="gymex-cancel">Cancel</button>
      <button type="button" class="btn" id="gymex-add">Add and log</button>
    </div>`;
  const name = document.getElementById("gymex-name");
  const pick = (attr, apply) => form.querySelectorAll(`[${attr}]`).forEach(btn => btn.addEventListener("click", () => {
    apply(btn.getAttribute(attr));
    form.querySelectorAll(`[${attr}]`).forEach(b => b.setAttribute("aria-pressed", String(b === btn && (attr !== "data-gymex-area" || !!e.area))));
  }));
  pick("data-gymex-area", (a) => { e.area = e.area === a ? "" : a; });
  pick("data-gymex-measure", (m) => { e.measure = m; });
  name.addEventListener("input", () => { e.name = name.value; showFieldError(name, ""); });
  document.getElementById("gymex-cancel").addEventListener("click", () => gymEntryGo({ pick: true }));
  const add = () => {
    const typed = name.value.trim();
    if (!typed) { showFieldError(name, "Give it a name."); name.focus(); return; }
    const { area, measure } = e;
    // Logging it doesn't wait for this: once a set is saved it's on the list anyway.
    gymExSave(typed, { name: typed, hidden: false, measure, ...(area ? { muscle_group: area } : {}) });
    gymEntryOpen(typed, null, { muscleGroup: area, measure });
  };
  document.getElementById("gymex-add").addEventListener("click", add);
  name.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); add(); } });
  if (!name.value) name.focus();
}
