// The exercises in a planned gym session, and weights that build up over the
// plan. Loads after plans.js. Functions prefixed `planW`.
//
// A session's exercises are its workout.sets, in the gym's own set format, so
// Start can open them ready to log. A set can also say per: "length" (sleds and
// carries), which only changes the wording: a length is logged as a rep.
//
// How a weight builds up belongs to the plan, by exercise, whichever sessions
// it's in (training_plans.weights):
//   { key, name, start, from, step, every, target, note }
//   start   kg in week `from`; null = still to be found, by adding weight each
//           set the first time it's done
//   step    kg it goes up by, after `every` weeks with every set finished
//   target  where it stops, or null
// Each week's weight is worked out from those and from what was logged
// (planWWalk), never stored. Changing it part way through starts again from
// the week it's changed in, so weeks gone by can't be rewritten.

const PLAN_W_STEPS = [1, 2, 2.5, 5, 10];

// False until the weights column has been added (SQL not run).
const planWHas = (plan) => Array.isArray(plan?.weights);
const planWFor = (plan, name) => (planWHas(plan) && plan.weights.find(w => w.key === normExercise(name))) || null;
const planWKg = (kg) => `${Number(kg)} kg`;
const planWCount = (x) => Math.max(1, Number(x.rounds) || 1); // "3 rounds" is three sets
const planWOf = (sets, name) => (sets || []).filter(x => !x.block && normExercise(x.exercise) === normExercise(name));
const planWUses = (s, name) => planWOf(s.workout?.sets, name).some(x => x.measure !== "time");

// "4 × 8", "3 × 500 m", "10, 8, 6 reps".
function planWWords(sets) {
  const one = (x) => (x.measure === "time"
    ? [x.duration ? formatDuration(x.duration) : "", x.distance ? (x.distance < 1 ? `${Math.round(x.distance * 1000)} m` : `${Number(x.distance)} km`) : ""].filter(Boolean).join(", ") || "any time"
    : String(x.reps || "?"));
  const n = sets.reduce((sum, x) => sum + planWCount(x), 0), all = sets.map(one);
  const unit = sets[0].measure === "time" ? "" : sets[0].per === "length" ? " lengths" : " reps";
  return all.every(t => t === all[0]) ? `${n} × ${all[0]}${unit}` : `${all.join(", ")}${unit}`;
}

// --- Working out the weights --------------------------------------------------------

// Whether everything planned was done at `kg` or more: the lightest weight
// that got them all done, or null if they weren't. Each planned set needs one
// of its own with enough reps.
function planWFinished(planned, logged, kg) {
  const each = (sets) => sets.flatMap(x => Array(planWCount(x)).fill({ kg: Number(x.weight) || 0, reps: Number(x.reps) || 0 }));
  const free = each(logged).filter(x => x.kg >= kg).sort((a, b) => b.kg - a.kg);
  let lightest = Infinity;
  for (const want of each(planned).sort((a, b) => b.reps - a.reps)) {
    const i = free.findIndex(x => x.reps >= want.reps);
    if (i < 0) return null;
    lightest = Math.min(lightest, free.splice(i, 1)[0].kg);
  }
  return lightest === Infinity ? null : lightest;
}

function planWLighter(kg, step) {
  return Math.min(kg, Math.max(step, Number((Math.round((kg * 0.7) / step) * step).toFixed(2))));
}

// Every week of the plan for one exercise, from w.from on:
//   { kg, full, light, used, why, was }
// kg is null while it's to be found. full: before a lighter week takes some off. used: it's in a session that week.
// why: "start", "found", "up" (from `was`), "short" (a set wasn't finished),
// "missed" or "same". Weeks still to come are worked out as if every set gets done.
function planWWalk(plan, w) {
  const now = planWeekNow(plan), weeks = [];
  const phases = planShownPhases(plan);
  const byId = new Map(matches.map(m => [m.id, m]));
  let kg = w.start === null || w.start === undefined ? null : Number(w.start), good = 0, why = "start", was = null;
  for (let week = Math.max(1, w.from || 1); week <= plan.weeks; week++) {
    const mine = planState.sessions.filter(s => s.plan_id === plan.id && s.week === week && planWUses(s, w.name));
    const light = !!phases.find(p => week >= p.from && week < p.from + p.weeks)?.light;
    weeks[week] = { kg: light && kg !== null ? planWLighter(kg, w.step) : kg, full: kg, light, used: mine.length > 0, why, was };
    if (!mine.length || light) continue;
    const done = mine.map(s => ({ s, sets: planWOf(byId.get(s.match_id)?.sets, w.name) })).filter(x => x.sets.length);
    if (kg === null) {
      // The heaviest with enough reps, or the heaviest at all if none had.
      const least = Math.min(...mine.flatMap(x => planWOf(x.workout.sets, w.name).map(y => Number(y.reps) || 0)));
      const best = (reps) => Math.max(0, ...done.flatMap(x => x.sets.filter(y => (Number(y.reps) || 0) >= reps).map(y => Number(y.weight) || 0)));
      const top = best(least) || best(0);
      if (top) { kg = top; why = "found"; }
      continue;
    }
    let lifted = kg;
    if (done.length) {
      const got = done.map(x => planWFinished(planWOf(x.s.workout.sets, w.name), x.sets, kg));
      if (got.includes(null)) { why = "short"; continue; }
      lifted = Math.min(...got); // more than was planned: go on from there
    } else if (week < now || !mine.some(planTodo)) { why = "missed"; continue; }
    good++;
    const before = kg;
    kg = Math.max(kg, lifted);
    why = "same";
    if (good >= w.every) {
      good = 0;
      if (!w.target || kg < w.target) kg = Math.min(Number((kg + w.step).toFixed(2)), w.target || Infinity);
    }
    if (kg > before) { why = "up"; was = before; }
  }
  return weeks;
}

const planWAt = (plan, name, week) => { const w = planWFor(plan, name); return w ? planWWalk(plan, w)[week] || null : null; };

function planWWhy(x, w) {
  if (x.kg === null) return "Find your weight: add some each set until it's hard but steady";
  if (x.light) return "Lighter this week";
  if (w.target && x.kg >= w.target) return `${x.why === "up" ? `Up from ${planWKg(x.was)}. ` : ""}As heavy as it goes`;
  return { up: `Up from ${planWKg(x.was)}`, short: "Same as last time, until you finish every set", missed: "Same again: nothing logged last time", same: "Same as last time", found: "Your starting weight, from last time" }[x.why] || "Starting weight";
}

// The heaviest you did last time you logged it, or null.
function planWLast(name) {
  const m = matches.filter(x => x.sport === "gym" && planWOf(x.sets, name).some(y => Number(y.weight) > 0)).sort((a, b) => (b.date || "").localeCompare(a.date || ""))[0];
  return m ? Math.max(...planWOf(m.sets, name).map(y => Number(y.weight) || 0)) : null;
}
const planWNew = (name, from, rest = {}) => ({ key: normExercise(name), name, start: planWLast(name), from, step: 2.5, every: 1, target: null, note: "", ...rest });

// The workout with this week's weights in, to log from.
function planWSets(s) {
  const plan = planState.plans.find(p => p.id === s.plan_id);
  return copySetsForRepeat(s.workout?.sets).map(x => {
    const at = !x.block && x.measure !== "time" && planWAt(plan, x.exercise, s.week);
    return at ? { ...x, weight: at.kg ?? "" } : x;
  });
}
// What the plan asks for, shown while logging: the numbers there change as you go.
function planWTips(s) {
  const plan = planState.plans.find(p => p.id === s.plan_id), tips = {};
  (s.workout?.sets || []).filter(x => !x.block).forEach(x => {
    const key = normExercise(x.exercise);
    if (tips[key]) return;
    const sets = planWOf(s.workout.sets, x.exercise), at = x.measure !== "time" && planWAt(plan, x.exercise, s.week);
    tips[key] = `Plan: ${planWWords(sets)}${at?.kg ? ` at ${planWKg(at.kg)}` : ""}.${at && at.kg === null ? " Add weight each set until it's hard but steady." : ""}${x.per === "length" ? " Log each length as a rep." : ""}`;
  });
  return tips;
}

async function planWSave(plan, weights, more = {}) {
  const { data, error } = await supabaseClient.from("training_plans").update({ weights, ...more }).eq("id", plan.id).select().single();
  if (error) return planFailed("save the weights", error);
  Object.assign(plan, data);
  return true;
}

// --- From a template ------------------------------------------------------------------

// [["Squat", 3, 10], ["Rowing", 3, "500 m"]] → a workout.
function planWWorkout(list) {
  return { type: "strength", sets: list.flatMap(([name, n, amount]) => {
    const x = PLAN_EXERCISES[name] || {}, metres = parseInt(amount, 10);
    const set = { ...blankGymSet(typeof amount === "string" ? "time" : "reps"), exercise: name, muscleGroup: x.muscle || "", ...(typeof amount === "string" ? { distance: metres / 1000 } : { reps: amount }), ...(x.per ? { per: x.per } : {}) };
    return Array.from({ length: n }, () => ({ ...set }));
  }) };
}
// The template's weights for the exercises these sessions use, starting from
// what you did last if you've logged it, else to be found.
// Race weights are the goal's division's, if it has said.
function planWFromTemplate(rows, from, goal) {
  const names = [...new Set(rows.flatMap(r => (r.workout?.sets || []).map(x => x.exercise)))];
  return names.filter(n => PLAN_EXERCISES[n]?.weight).map(n => planWNew(n, from, { ...PLAN_EXERCISES[n].weight, ...(PLAN_EXERCISES[n].weight.target ? planERace(goal && planEOf(goal)?.division, n) : {}) }));
}

// A plan made from a template before it had exercises: what they'd be, for the
// sessions still to do. Empty if there's nothing to add.
function planWMissing(plan) {
  const t = planWHas(plan) && PLAN_TEMPLATES.find(x => x.id === plan.template);
  const mine = planState.sessions.filter(s => s.plan_id === plan.id && s.type === "gym");
  if (!t || mine.some(s => s.workout)) return [];
  const { series } = t.build(plan.weeks);
  return mine.filter(s => planTodo(s) && s.week >= planWeekNow(plan)).flatMap(s => {
    const list = series.find(x => x.name === s.name)?.at(s.week)?.exercises;
    return list ? [{ ...s, workout: planWWorkout(list) }] : [];
  });
}
async function planWFill(plan) {
  const rows = planWMissing(plan);
  const { phases } = PLAN_TEMPLATES.find(x => x.id === plan.template).build(plan.weeks);
  return (await planWSave(plan, planWFromTemplate(rows, Math.max(1, planWeekNow(plan)), planState.goals.find(g => g.id === plan.goal_id)), { phases: phases.filter(p => p.weeks) })) && planPut(rows);
}

// --- On a session's screen ----------------------------------------------------------------

function planWListHtml(s, plan) {
  const sets = s.workout?.sets || [];
  const names = [...new Map(sets.filter(x => x.exercise).map(x => [normExercise(x.exercise), x.exercise])).values()];
  if (!names.length) return "";
  const linked = s.match_id && matches.find(m => m.id === s.match_id);
  return `<div class="card gym-list">${names.map(n => {
    const mine = planWOf(sets, n);
    if (!mine.length) return `<div class="plan-ex"><span class="plan-ex__text"><b>${escapeHtml(n)}</b><small>${escapeHtml(describeGymSet(sets.find(x => x.exercise === n)))}</small></span></div>`; // part of a timer or core block
    const words = planWWords(mine);
    if (linked) {
      const did = planWOf(linked.sets, n);
      return `<div class="plan-ex"><span class="plan-ex__text"><b>${escapeHtml(n)}</b><small>Planned ${escapeHtml(words)}</small></span><span class="plan-ex__side num">${did.length ? escapeHtml(did.map(shortSetLabel).join(", ")) : "Not logged"}</span></div>`;
    }
    const w = mine[0].measure !== "time" ? planWFor(plan, n) : null, at = w && planWAt(plan, n, s.week);
    const own = Math.max(0, ...mine.map(x => Number(x.weight) || 0)); // copied from a session you've done
    const body = `<span class="plan-ex__text"><b>${escapeHtml(n)}</b><small>${escapeHtml(words)}</small>${at ? `<small>${escapeHtml(planWWhy(at, w))}</small>` : ""}</span>
      <span class="plan-ex__side">${at ? (at.kg === null ? "" : `<b class="num">${planWKg(at.kg)}</b>`) : own ? `<b class="num">${planWKg(own)}</b>` : ""}</span>`;
    return planWHas(plan) && (w || own)
      ? `<button type="button" class="plan-ex" data-weight="${escapeHtml(n)}">${body}<span class="gym-chevron" aria-hidden="true">›</span></button>`
      : `<div class="plan-ex">${body}</div>`;
  }).join("")}</div>`;
}

// On the whole plan's screen: every weight that's building up.
function planWCardHtml(plan) {
  const missing = planWMissing(plan).length;
  if (missing) return `
    <section class="card plan-week">
      <h3 class="card-title">Exercises and weights</h3>
      <p class="insight-note">This template now has the exercises for each gym session, with weights that build up. Adding them doesn't change anything you've done.</p>
      <button type="button" class="btn" data-w-fill>Add them</button>
    </section>`;
  const week = Math.min(plan.weeks, Math.max(1, planWeekNow(plan)));
  const list = (planWHas(plan) ? plan.weights : []).filter(w => planState.sessions.some(s => s.plan_id === plan.id && planWUses(s, w.name)));
  if (!list.length) return "";
  return `
    <section class="card">
      <h3 class="card-title">Weights</h3>
      <p class="insight-note">They go up when you finish every set. Tap one to change it.</p>
      ${list.map(w => {
        const at = planWWalk(plan, w)[week];
        return `<button type="button" class="plan-ex" data-weight="${escapeHtml(w.name)}"><span class="plan-ex__text"><b>${escapeHtml(w.name)}</b><small>${planWKg(w.step)} more every ${w.every === 1 ? "week" : `${w.every} weeks`}${w.target ? `, up to ${planWKg(w.target)}` : ""}</small></span>
          <span class="plan-ex__side">${!at || at.kg === null ? "To find" : `<b class="num">${planWKg(at.kg)}</b>`}</span><span class="gym-chevron" aria-hidden="true">›</span></button>`;
      }).join("")}
    </section>`;
}

// --- How one weight builds up --------------------------------------------------------------

function planWScreen(plan, name, back) {
  const now = Math.min(plan.weeks, Math.max(1, planWeekNow(plan)));
  const saved = planWFor(plan, name);
  const current = saved && planWWalk(plan, saved)[now];
  const own = Math.max(0, ...planState.sessions.filter(s => s.plan_id === plan.id).flatMap(s => planWOf(s.workout?.sets, name).map(x => Number(x.weight) || 0)));
  const w = saved ? { ...saved } : planWNew(name, now, own ? { start: own } : {});
  // Lighter weeks show less than the weight it's built up to; that's what's edited.
  const nowKg = current ? current.full : w.start;
  const d = { find: nowKg === null, start: nowKg ?? w.step, step: w.step, every: w.every, target: w.target };
  const draft = () => ({ ...w, start: d.find ? null : d.start, from: d.find && saved && w.start === null ? w.from : now, step: d.step, every: d.every, target: d.target || null });
  const draw = () => {
    const y = window.scrollY, chips = (attr, list, on) => `<div class="chips plan-wrap" role="group">${list.map(([v, text]) => `<button type="button" class="chip" ${attr}="${v}" aria-pressed="${v === on}">${text}</button>`).join("")}</div>`;
    planDraw(`
      ${planHead(escapeHtml(name), "It goes up when you finish every set. Miss one and it stays the same next time.")}
      <section class="card goals-set plan-w">
        <button type="button" class="plan-switch" role="switch" id="pw-find" aria-checked="${d.find}"><span><b>Find my weight first</b><small>Add some each set until it's hard but steady. It builds up from the heaviest you finish.</small></span><span class="toggle" aria-hidden="true" aria-checked="${d.find}"></span></button>
        ${d.find ? "" : `
        <div class="gym-number gym-number--small">
          <label class="gym-number__name" for="pw-start">${now > 1 || planWeekNow(plan) === 1 ? "This week" : "Start at"}<small>kg</small></label>
          <button type="button" data-kg="-1" aria-label="Less weight">−</button><div class="gym-number__value"><input type="number" class="num" inputmode="decimal" step="any" id="pw-start" value="${d.start}"></div><button type="button" data-kg="1" aria-label="More weight">+</button>
        </div>`}
        <div class="plan-w__part"><b>Go up by</b>${chips("data-step", [...new Set([...PLAN_W_STEPS, d.step])].sort((a, b) => a - b).map(v => [v, planWKg(v)]), d.step)}</div>
        <div class="plan-w__part"><b>How often</b>${chips("data-every", [[1, "Every week"], [2, "Every 2 weeks"]], d.every)}</div>
        <div class="gym-number gym-number--small">
          <label class="gym-number__name" for="pw-target">Build up to<small>${escapeHtml(w.note || "kg (optional)")}</small></label>
          <div class="gym-number__value"><input type="number" class="num" inputmode="decimal" step="any" id="pw-target" value="${d.target ?? ""}" placeholder="–"></div>
        </div>
      </section>
      ${planWChartHtml(plan, draft())}
      <button type="button" class="btn" data-save>Save</button>
      ${saved ? `<button type="button" class="team-link plan-delete" data-w-drop>Stop planning this weight</button>` : ""}`, { sport: "gym", back });
    window.scrollTo(0, y);
    const good = (v) => Number.isFinite(v) && v >= 0 && v <= 1000;
    planOn("#pw-find", () => { d.find = !d.find; draw(); });
    planOn("[data-kg]", (b) => { d.start = Math.min(1000, Math.max(0, Number((d.start + d.step * Number(b.dataset.kg)).toFixed(2)))); draw(); form.querySelector(`[data-kg="${b.dataset.kg}"]`).focus({ preventScroll: true }); });
    planOn("[data-step]", (b) => { d.step = Number(b.dataset.step); draw(); form.querySelector(`[data-step="${b.dataset.step}"]`).focus({ preventScroll: true }); });
    planOn("[data-every]", (b) => { d.every = Number(b.dataset.every); draw(); form.querySelector(`[data-every="${b.dataset.every}"]`).focus({ preventScroll: true }); });
    // Redrawing straight away would swallow the tap that left the box.
    const chart = () => { const el = form.querySelector(".plan-w-chart"); if (el) el.outerHTML = planWChartHtml(plan, draft()); };
    document.getElementById("pw-start")?.addEventListener("input", (e) => { const v = Number(e.target.value); if (e.target.value && good(v)) { d.start = v; chart(); } });
    document.getElementById("pw-target").addEventListener("input", (e) => { const v = Number(e.target.value); if (good(v)) { d.target = v || null; chart(); } });
    planSaves("[data-save]", async () => {
      if (!validateFields([...(d.find ? [] : [{ id: "pw-start", rule: { min: 0, max: 1000, required: true, label: "Weight" } }]), { id: "pw-target", rule: { min: 0, max: 1000, label: "Weight" } }])) return;
      if (await planWSave(plan, [...plan.weights.filter(x => x.key !== w.key), draft()])) back();
    });
    planSaves("[data-w-drop]", async () => {
      if (confirm(`Stop planning the weight for ${name}? The exercise stays in your sessions.`) && await planWSave(plan, plan.weights.filter(x => x.key !== w.key))) back();
    });
  };
  draw();
}

function planWChartHtml(plan, w) {
  const weeks = planWWalk(plan, w).map((x, week) => ({ ...x, week })).filter(x => x && x.used && x.kg !== null);
  const heavy = weeks.filter(x => !x.light);
  if (!heavy.length) return `<section class="card plan-w-chart"><p class="insight-note">${w.start === null ? "How it builds up shows here once you've found your weight." : "It isn't in any sessions still to come."}</p></section>`;
  const last = heavy[heavy.length - 1], top = Math.max(...weeks.map(x => x.kg), 1);
  const hit = w.target ? heavy.find(x => x.kg >= w.target) : null;
  const eased = weeks.some(x => x.light && x.week > last.week);
  return `
    <section class="card plan-w-chart">
      <h3 class="card-title">${planWKg((hit || last).kg)} by week ${(hit || last).week}</h3>
      <p class="insight-note">${w.target && !hit ? `${planWKg(Number((w.target - last.kg).toFixed(2)))} short of ${planWKg(w.target)}. Start higher or go up faster to get there.` : `If you finish every set.${eased ? " It eases off after that." : ""}`}</p>
      <div class="plan-w-bars" role="img" aria-label="${weeks.map(x => `Week ${x.week}, ${planWKg(x.kg)}`).join("; ")}">${weeks.map(x => `<i style="--h:${Math.round((x.kg / top) * 100)}%"${w.target && x.kg >= w.target ? " data-hit" : ""}></i>`).join("")}</div>
      <div class="plan-w-ends" aria-hidden="true"><span>Week ${weeks[0].week}, ${planWKg(weeks[0].kg)}</span><span>Week ${weeks[weeks.length - 1].week}, ${planWKg(weeks[weeks.length - 1].kg)}</span></div>
    </section>`;
}

// --- Changing a session's exercises -----------------------------------------------------------

function planWEditScreen(s, plan, back) {
  // Timer and core blocks, from a copied session, are kept but not edited here.
  const all = s.workout?.sets || [], blocks = all.filter(x => x.block);
  const names = [...new Map(all.filter(x => !x.block).map(x => [normExercise(x.exercise), x.exercise])).values()];
  const list = names.map(n => ({ name: n, sets: planWOf(all, n), plan: !!planWFor(plan, n), from: n }));
  const later = s.carried_from ? [] : planLater(s);
  const save = async (rows) => {
    const sets = [...list.flatMap(x => x.sets), ...blocks];
    const workout = sets.length ? { type: s.workout?.type || "strength", sets } : null;
    if (planWHas(plan)) {
      let weights = plan.weights;
      const week = Math.min(plan.weeks, Math.max(1, s.week, planWeekNow(plan)));
      list.filter(x => x.changed && x.sets[0].measure !== "time").forEach(x => {
        const key = normExercise(x.name), has = weights.find(w => w.key === key), old = weights.find(w => w.key === normExercise(x.from));
        if (!x.plan) weights = weights.filter(w => w.key !== key);
        // Renamed: the new name carries on from where the old one had got to.
        else if (!has) weights = [...weights, old ? { ...old, key, name: x.name, start: planWWalk(plan, old)[week]?.kg ?? null, from: week } : planWNew(x.name, week)];
      });
      if (weights !== plan.weights && !(await planWSave(plan, weights))) return;
    }
    if (await planPut(rows.map(r => ({ ...r, workout })))) back();
  };
  const draw = () => {
    planDraw(`
      ${planHead("Exercises", `${escapeHtml(s.name)}, week ${s.week}`)}
      ${list.length ? `<div class="card gym-list">${list.map((x, i) => gymEntryRowHtml(`data-ex="${i}"`, x.name, planWWords(x.sets))).join("")}</div>` : `<p class="gym-sub">Add what you want to do. Start then opens the session ready to log.</p>`}
      <button type="button" class="btn btn--ghost" data-ex="-1">Add an exercise</button>
      ${later.length ? `<p class="gym-sub">${later.some(x => x.workout && JSON.stringify(x.workout.sets) !== JSON.stringify(all)) ? "Later weeks have their own sets and exercises. Saving for later weeks too replaces them with these." : ""}</p>` : ""}
      <button type="button" class="btn" data-save="one">${later.length ? "Save for this week" : "Save"}</button>
      ${later.length ? `<button type="button" class="btn btn--ghost" data-save="all">Save for this and later weeks</button>` : ""}`, { sport: "gym", back });
    planOn("[data-ex]", (b) => planWExerciseScreen(list, Number(b.dataset.ex), plan, draw));
    planSaves("[data-save]", (b) => save(b.dataset.save === "all" ? [s, ...later] : [s]));
  };
  draw();
}

function planWExerciseScreen(list, i, plan, back) {
  const x = list[i] || null, first = x?.sets[0];
  const d = { name: x?.name || "", time: first?.measure === "time", n: x ? x.sets.reduce((sum, y) => sum + planWCount(y), 0) : 3, reps: Number(first?.reps) || 10,
    metres: first?.distance ? Math.round(first.distance * 1000) : "", mins: first?.duration ? formatDuration(first.duration) : "", per: first?.per === "length", plan: x ? x.plan : true };
  const uneven = x && new Set(x.sets.map(y => [y.reps, y.duration, y.distance].join())).size > 1;
  const read = () => {
    d.name = planVal("pe-name");
    if (d.time) { d.metres = planVal("pe-metres"); d.mins = planVal("pe-mins"); }
  };
  const draw = () => {
    const y = window.scrollY;
    const num = (id, label, value) => `<div class="gym-number gym-number--small"><span class="gym-number__name">${label}</span><button type="button" data-n="${id}:-1" aria-label="Fewer ${label.toLowerCase()}">−</button><div class="gym-number__value"><output class="plan-weeks-out num">${value}</output></div><button type="button" data-n="${id}:1" aria-label="More ${label.toLowerCase()}">+</button></div>`;
    const sw = (id, on, name, sub) => `<button type="button" class="plan-switch" role="switch" id="${id}" aria-checked="${on}"><span><b>${name}</b><small>${sub}</small></span><span class="toggle" aria-hidden="true" aria-checked="${on}"></span></button>`;
    planDraw(`
      ${planHead(x ? "Change exercise" : "Add an exercise")}
      ${gymDatalist()}
      ${planField("pe-name", "Name", `<input type="text" id="pe-name" maxlength="60" autocomplete="off" list="exercise-options" placeholder="e.g. Squat" value="${escapeHtml(d.name)}">`)}
      <div class="gym-kind goals-tabs" role="group" aria-label="Measured by">
        <button type="button" data-time="" aria-pressed="${!d.time}">Reps</button><button type="button" data-time="1" aria-pressed="${d.time}">Time or distance</button></div>
      <section class="card goals-set">${num("n", "Sets", d.n)}${d.time ? "" : num("reps", d.per ? "Lengths" : "Reps", d.reps)}</section>
      ${uneven ? `<p class="gym-sub">The sets differ now (${escapeHtml(planWWords(x.sets))}). Saving makes them all the same.</p>` : ""}
      ${d.time ? `<div class="gym-when">${planField("pe-metres", "Metres", `<input type="number" inputmode="numeric" id="pe-metres" value="${escapeHtml(String(d.metres))}">`)}${planField("pe-mins", "Time (min:sec)", `<input type="text" id="pe-mins" autocomplete="off" value="${escapeHtml(d.mins)}">`)}</div>`
        : `${sw("pe-per", d.per, "Count lengths", "For sleds and carries")}${planWHas(plan) ? sw("pe-plan", d.plan, "Build up the weight", "Goes up when you finish every set. Leave off for bodyweight.") : ""}`}
      <button type="button" class="btn" data-done>Done</button>
      ${x ? `<button type="button" class="team-link plan-delete" data-out>Remove</button>` : ""}`, { sport: "gym", back });
    window.scrollTo(0, y);
    planOn("[data-time]", (b) => { read(); d.time = !!b.dataset.time; draw(); });
    planOn("[data-n]", (b) => { read(); const [k, by] = b.dataset.n.split(":"); d[k] = Math.min(k === "n" ? 20 : 200, Math.max(1, d[k] + Number(by))); draw(); form.querySelector(`[data-n="${b.dataset.n}"]`).focus({ preventScroll: true }); });
    planOn("#pe-per", () => { read(); d.per = !d.per; draw(); });
    planOn("#pe-plan", () => { read(); d.plan = !d.plan; draw(); });
    planOn("[data-out]", () => { list.splice(i, 1); back(); });
    planOn("[data-done]", () => {
      read();
      if (!validateFields([{ id: "pe-name", rule: { required: true, label: "Name" } }, ...(d.time ? [{ id: "pe-metres", rule: { min: 1, max: 100000, label: "Metres" } }] : [])])) return;
      const complain = (id, text) => { const el = document.getElementById(id); showFieldError(el, text); el.focus(); };
      if (list.some((y, j) => j !== i && normExercise(y.name) === normExercise(d.name))) { complain("pe-name", "That's already in this session."); return; }
      const duration = d.mins ? parseDuration(d.mins) : "";
      if (d.time && d.mins && duration === "") { complain("pe-mins", "Use 25 or 25:30."); return; }
      if (d.time && !duration && !Number(d.metres)) { complain("pe-metres", "Add a distance or a time."); return; }
      const set = { ...blankGymSet(d.time ? "time" : "reps"), exercise: d.name, muscleGroup: first?.muscleGroup || muscleGroupFor(d.name) || "",
        ...(d.time ? { duration, distance: Number(d.metres) ? Number(d.metres) / 1000 : "" } : { reps: d.reps, weight: first?.weight ?? "", ...(d.per ? { per: "length" } : {}) }) };
      const next = { name: d.name, sets: Array.from({ length: d.n }, () => ({ ...set })), plan: !d.time && d.plan, from: x?.from || d.name, changed: true };
      if (x) list[i] = next; else list.push(next);
      back();
    });
  };
  draw();
}
