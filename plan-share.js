// Sharing a training plan, and using one someone else shared. The links
// themselves (opening, previewing, sending) are share.js, which this adds plans
// to. Loads after plan-event.js. Functions prefixed `planS`.
//
// What's shared is a copy of the plan (planSCopy) without results, dates or
// ticks. What comes back was written by someone else, so planSRead rebuilds it
// field by field before anything is drawn or saved.

// --- The copy ----------------------------------------------------------------------

// weights: whether to put your own weights in, as a guide.
function planSCopy(plan, { weights = false } = {}) {
  const goal = planState.goals.find(g => g.id === plan.goal_id), event = goal && planEOf(goal);
  // Not the copies made by carrying a session over: that's how it went for you.
  const mine = planState.sessions.filter(s => s.plan_id === plan.id && !s.carried_from).sort((a, b) => a.week - b.week || a.position - b.position || a.name.localeCompare(b.name));
  const series = [...new Set(mine.map(s => s.series))], workouts = [], keys = new Map();
  // Weeks mostly repeat, so each different workout is kept once.
  const workout = (w) => {
    if (!w?.sets?.length) return null;
    const blocks = [];
    const sets = w.sets.map(x => {
      const block = x.block?.id ? (blocks.includes(x.block.id) ? blocks.indexOf(x.block.id) : blocks.push(x.block.id) - 1) : null;
      return { ...planSSet(x), weight: weights ? planSNum(x.weight, 1000) : "", ...(block === null ? {} : { block: { ...planSBlock(x.block), id: String(block) } }) };
    });
    const made = { type: w.type || "strength", sets }, key = JSON.stringify(made);
    if (!keys.has(key)) { keys.set(key, workouts.length); workouts.push(made); }
    return keys.get(key);
  };
  return {
    v: 1,
    weeks: plan.weeks,
    eventWeek: goal?.kind === "event" && goal.event_date ? Math.min(plan.weeks, Math.max(1, planWeekOf(plan, goal.event_date))) : null,
    goal: { kind: goal?.kind || "event", unit: goal?.unit || null, event: event ? { kind: event.kind, ...(event.kind === "hyrox" ? { division: event.division || null } : { metres: event.metres || null }) } : null },
    phases: (plan.phases || []).map(p => ({ name: p.name, note: p.note || "", weeks: p.weeks, light: !!p.light })),
    sessions: mine.map(s => ({ series: series.indexOf(s.series), week: s.week, position: s.position, type: s.type, name: s.name, detail: s.detail || null, optional: !!s.optional, workout: workout(s.workout) })),
    workouts,
    weights: (planWHas(plan) ? plan.weights : []).filter(w => mine.some(s => planWUses(s, w.name)))
      .map(w => ({ name: w.name, step: w.step, every: w.every, target: w.target || null, note: w.note || "", start: weights ? w.start ?? null : null })),
    checkins: planCList(plan).map(c => ({ name: c.name, kind: c.kind, sport: c.sport || null, metres: c.metres || null, from: c.from, every: c.every, note: c.note || "" }))
  };
}

// --- Reading one safely ---------------------------------------------------------------

const planSText = shareText;
const planSNum = (v, max) => { const n = Number(v); return v !== "" && v !== null && Number.isFinite(n) && n > 0 && n <= max ? n : ""; };
const planSInt = (v, min, max, or) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : or; };
const planSArray = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []).filter(x => x && typeof x === "object");
const planSBlock = (b) => ({ kind: ["intervals", "amrap", "core", "stretch"].includes(b.kind) ? b.kind : "intervals", work: planSNum(b.work, 86400), rest: planSNum(b.rest, 86400), rounds: planSNum(b.rounds, 1000) });
function planSSet(x) {
  return { ...blankGymSet(x.measure === "time" ? "time" : "reps"), exercise: planSText(x.exercise, 60), muscleGroup: planSText(x.muscleGroup, 40), weight: planSNum(x.weight, 1000),
    reps: planSNum(x.reps, 10000), rounds: planSNum(x.rounds, 1000), duration: planSNum(x.duration, 86400), distance: planSNum(x.distance, 1000), ...(x.per === "length" ? { per: "length" } : {}) };
}

// The plan as the rest of this file uses it, or null if it isn't one.
function planSRead(raw) {
  const weeks = planSInt(raw?.weeks, 1, 52, 0);
  if (!weeks || raw.v !== 1) return null;
  const workouts = planSArray(raw.workouts, 1000).map(w => ({ type: GYM_TYPES.some(t => t.id === w.type) ? w.type : "strength",
    sets: planSArray(w.sets, 200).map(x => ({ ...planSSet(x), ...(x.block && typeof x.block === "object" ? { block: { ...planSBlock(x.block), id: planSText(x.block.id, 10) || "0" } } : {}) })) }));
  const sessions = planSArray(raw.sessions, 1500).flatMap(s => {
    const week = planSInt(s.week, 1, weeks, 0), name = planSText(s.name, 60).trim();
    if (!week || !name || !PLAN_TYPES.some(t => t.id === s.type)) return [];
    return [{ series: planSInt(s.series, 0, 1500, 0), week, position: planSInt(s.position, 0, 1000, 0), type: s.type, name, detail: planSText(s.detail, 500) || null, optional: s.optional === true,
      workout: (s.type === "gym" && Number.isInteger(s.workout) && workouts[s.workout]) || null }];
  });
  if (!sessions.length) return null;
  let left = weeks;
  const phases = planSArray(raw.phases, 20).map(p => { const n = Math.min(left, planSInt(p.weeks, 0, 52, 0)); left -= n; return { name: planSText(p.name, 60), note: planSText(p.note, 200), weeks: n, light: p.light === true }; }).filter(p => p.weeks);
  const e = raw.goal?.event, number = raw.goal?.kind === "number";
  return {
    weeks, sessions, phases: left ? [] : phases,
    eventWeek: number ? null : planSInt(raw.eventWeek, 1, weeks, weeks),
    goal: { kind: number ? "number" : "event", unit: planSText(raw.goal?.unit, 20) || null,
      event: e?.kind === "hyrox" ? { kind: "hyrox", division: Object.keys(PLAN_E_DIVISIONS).includes(e.division) ? e.division : null } : e?.kind === "run" ? { kind: "run", metres: planSNum(e.metres, 200000) || null, seconds: null } : null },
    weights: planSArray(raw.weights, 100).flatMap(w => { const name = planSText(w.name, 60).trim(); return name ? [{ key: normExercise(name), name, step: planSNum(w.step, 100) || 2.5, every: planSInt(w.every, 1, 12, 1), target: planSNum(w.target, 1000) || null, note: planSText(w.note, 120), start: planSNum(w.start, 1000) || null }] : []; }),
    checkins: planSArray(raw.checkins, 30).flatMap(c => { const name = planSText(c.name, 60).trim(); return name && Object.keys(PLAN_C_KINDS).includes(c.kind) ? [{ name, kind: c.kind, sport: Object.keys(CARDIO).includes(c.sport) ? c.sport : null, metres: planSNum(c.metres, 1000000) || null, from: planSInt(c.from, 1, 52, 1), every: planSInt(c.every, 1, 52, 4), note: planSText(c.note, 120) }] : []; })
  };
}

// --- Looking through one ------------------------------------------------------------------

function planSUsual(p) {
  // A normal week is the most common one: the last often has less in it.
  const count = (optional) => {
    const all = Array.from({ length: p.weeks }, (_, i) => p.sessions.filter(s => s.week === i + 1 && s.optional === optional).length).sort((a, b) => a - b);
    return all[Math.floor(all.length / 2)];
  };
  const must = count(false), extra = count(true);
  return `${p.weeks} week${p.weeks === 1 ? "" : "s"}, ${must} session${must === 1 ? "" : "s"} a week${extra ? ` and ${extra} optional` : ""}`;
}

function planSExercises(w) {
  const names = [...new Map(w.sets.filter(x => x.exercise && !x.block).map(x => [normExercise(x.exercise), x.exercise])).values()];
  return [...names.map(n => `${n}, ${planWWords(planWOf(w.sets, n))}`), ...gymSetGroups(w.sets).filter(g => g.block).map(g => `${gymTypeLabel(g.block.kind).replace(/^./, x => x.toUpperCase())}: ${[...new Set(g.sets.map(x => x.exercise).filter(Boolean))].join(", ")}`)];
}

function planSBodyHtml(p) {
  let from = 1;
  const row = (name, sub) => `<div class="plan-ex"><span class="plan-ex__text"><b>${escapeHtml(name)}</b><small>${escapeHtml(sub)}</small></span></div>`;
  return `
    ${p.phases.length ? `<section class="card"><h2 class="card-title">How it builds</h2>${p.phases.map(x => { const to = from + x.weeks - 1, when = x.weeks === 1 ? `Week ${from}` : `Weeks ${from} to ${to}`; from = to + 1; return row(x.name, `${when}${x.note ? `. ${x.note}` : ""}`); }).join("")}</section>` : ""}
    <section class="card"><h2 class="card-title">Week by week</h2>
      ${Array.from({ length: p.weeks }, (_, i) => i + 1).map(week => {
        const list = p.sessions.filter(s => s.week === week).sort(planSort);
        return `<details class="plan-s-week"><summary><b>Week ${week}</b><span>${list.length ? `${list.length} session${list.length === 1 ? "" : "s"}` : p.eventWeek === week ? "The event" : "Nothing planned"}</span></summary>
          ${list.map(s => `<div class="plan-s-session"><span class="plan-dot" data-sport="${planType(s.type).colour}" aria-hidden="true"></span><div><b>${escapeHtml(s.name)}</b>${s.optional ? " <small>Optional</small>" : ""}${s.detail ? `<p>${escapeHtml(s.detail)}</p>` : ""}${s.workout ? `<ul>${planSExercises(s.workout).map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul>` : ""}</div></div>`).join("")}
        </details>`;
      }).join("")}</section>
    ${p.weights.length ? `<section class="card"><h2 class="card-title">Weights that build up</h2><p class="insight-note">You choose where to start.</p>${p.weights.map(w => row(w.name, planSBuild(w))).join("")}</section>` : ""}
    ${p.checkins.length ? `<section class="card"><h2 class="card-title">Check-ins</h2>${p.checkins.map(c => row(c.name, `Every ${c.every === 1 ? "week" : `${c.every} weeks`}, from week ${c.from}`)).join("")}</section>` : ""}`;
}
const planSBuild = (w) => `${planWKg(w.step)} more every ${w.every === 1 ? "week" : `${w.every} weeks`}${w.target ? `, up to ${planWKg(w.target)}` : ""}`;

SHARE_KINDS.plan = {
  noun: "training plan",
  title: "Shared plan",
  read: planSRead,
  sub: (p) => `${planSUsual(p)}.`,
  bodyHtml: planSBodyHtml,
  useLabel: "Use this plan",
  copyNote: "You get your own copy to change.",
  prepare: async () => {
    if (planReady()) return true;
    planState.failed = false; // so trying again does
    planEnsure();
    await planState.loading;
    return planReady();
  },
  blocked: () => {
    const running = planActive();
    return running ? `<p class="gym-sub">You already have a plan running (${escapeHtml(running.name)}). To use this one, end that first under Goals, then Whole plan, and open the link again.</p>` : "";
  },
  use: () => planSUseScreen()
};

// --- Making it yours -----------------------------------------------------------------------------

// Where the plan's weeks land for an event on `date`. One that's sooner than
// the plan is long misses the first weeks, not the last.
function planSFit(p, date) {
  const eventWeek = weekStartIso(date), whole = addDaysIso(eventWeek, -7 * (p.eventWeek - 1)), thisMonday = weekStartIso(todayISODate());
  if (whole >= thisMonday) return { start: whole, skip: 0 };
  const start = planDefaultStart() <= eventWeek ? planDefaultStart() : thisMonday;
  return { start, skip: Math.round(planDays(whole, start) / 7) };
}
function planSFitText(p, { start, skip }) {
  const when = parseIso(start).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }), left = p.weeks - skip;
  return `${start <= todayISODate() ? "Starts this week, from" : "Starts on"} ${when}.${skip ? ` Your event is sooner than the plan is long, so it skips the first ${skip === 1 ? "week" : `${skip} weeks`} and runs for ${left}.` : ""}`;
}

function planSUseScreen() {
  const o = shareOpened, s = o.s, p = s.content, event = p.goal.kind === "event";
  // A goal of the same kind you've already set can have it.
  const mine = planState.goals.filter(g => !g.finished_at && !planFor(g) && g.kind === p.goal.kind && (!event || g.event_date >= todayISODate()));
  const hyrox = p.goal.event?.kind === "hyrox" && planState.events, own = (id) => mine.find(g => g.id === id);
  const d = o.d = o.d || { goal: mine.length === 1 && (!event || (planEOf(mine[0])?.kind || null) === (p.goal.event?.kind || null)) ? mine[0].id : "", name: s.name, date: "", from: "", to: "", unit: p.goal.unit || "",
    division: "", start: planDefaultStart(), kg: Object.fromEntries(p.weights.map(w => [w.key, planWLast(w.name) ?? w.start ?? ""])) };
  if (d.goal && !own(d.goal)) d.goal = "";
  const read = () => {
    ["name", "date", "from", "to", "unit", "division"].forEach(k => { const el = document.getElementById(`su-${k}`); if (el) d[k] = el.value.trim(); });
    p.weights.forEach((w, i) => { d.kg[w.key] = planVal(`su-kg-${i}`); });
  };
  const goal = own(d.goal), dated = () => (goal ? goal.event_date : d.date);
  const division = goal ? planEOf(goal)?.division || d.division : d.division;
  const input = (id, label, attrs, value) => planField(`su-${id}`, label, `<input id="su-${id}" ${attrs} value="${escapeHtml(String(value))}">`);
  const thisMonday = weekStartIso(todayISODate()), y = window.scrollY;
  planDraw(`${SHARE_MARK}
    ${planHead("Make it yours", `${escapeHtml(s.name)}. ${planSUsual(p)}.`)}
    ${mine.length ? planField("su-goal", "What it's for", `<select id="su-goal"><option value="">A new goal</option>${mine.map(g => `<option value="${g.id}"${g.id === d.goal ? " selected" : ""}>${escapeHtml(g.name)}</option>`).join("")}</select>`) : ""}
    ${goal ? "" : `${input("name", event ? "Your event" : "Your goal", `type="text" maxlength="60" autocomplete="off"`, d.name)}
      ${event ? input("date", "Its date", `type="date" min="${todayISODate()}"`, d.date) : `<div class="gym-when">${input("from", "Now", `type="number" step="any" inputmode="decimal"`, d.from)}${input("to", "Target", `type="number" step="any" inputmode="decimal"`, d.to)}</div>${input("unit", "Unit (optional)", `type="text" maxlength="20" autocomplete="off"`, d.unit)}`}`}
    ${hyrox && !(goal && planEOf(goal)?.division) ? planField("su-division", "Division", planEDivisionSelect("su-division", d.division)) : ""}
    ${event ? `<p class="gym-sub" id="su-fit" role="status">${dated() ? planSFitText(p, planSFit(p, dated())) : "Put in the date to see when it starts."}</p>` : `
      <p class="label gym-part">Start</p><div class="chips" role="group" aria-label="Start">${[[thisMonday, "This week"], [addDaysIso(thisMonday, 7), "Next week"]].map(([day, name]) => `<button type="button" class="chip" data-start="${day}" aria-pressed="${day === d.start}">${name}, from ${shortDate(day)}</button>`).join("")}</div>`}
    ${p.weights.length ? `<section class="card"><h3 class="card-title">Your starting weights</h3><p class="insight-note">In kg. Leave one blank to find it the first time you do it.</p>
      ${p.weights.map((w, i) => { const race = /race weight/.test(w.note) && planERace(division, w.name); return `<div class="plan-ex"><label class="plan-ex__text" for="su-kg-${i}"><b>${escapeHtml(w.name)}</b><small>${escapeHtml(planSBuild({ ...w, ...race }))}</small></label><input class="plan-s-kg num" type="number" step="any" inputmode="decimal" id="su-kg-${i}" placeholder="–" value="${escapeHtml(String(d.kg[w.key]))}"></div>`; }).join("")}</section>` : ""}
    ${getAppMode() === "team" ? `<p class="gym-sub">You're using “Just my teams”, which has no Goals tab. Starting this plan changes that to “Me and my teams”, which you can change back on Me.</p>` : ""}
    <button type="button" class="btn" data-go>Start this plan</button>
    <button type="button" class="btn btn--ghost" data-look>Look through the weeks</button>`, { back: () => { read(); sharePreview(); } });
  window.scrollTo(0, o.drawn ? y : 0);
  o.drawn = true;
  document.getElementById("su-goal")?.addEventListener("change", (e) => { read(); d.goal = e.target.value; planSUseScreen(); });
  document.getElementById("su-division")?.addEventListener("change", () => { read(); planSUseScreen(); });
  document.getElementById("su-date")?.addEventListener("input", (e) => {
    document.getElementById("su-fit").textContent = e.target.value >= todayISODate() ? planSFitText(p, planSFit(p, e.target.value)) : "Put in the date to see when it starts.";
  });
  planOn("[data-start]", (b) => { read(); d.start = b.dataset.start; planSUseScreen(); });
  planOn("[data-look]", () => { read(); sharePreview(); });
  planSaves("[data-go]", async () => {
    read();
    const need = (id, label) => ({ id: `su-${id}`, rule: { required: true, label } });
    if (!validateFields([...(goal ? [] : [need("name", "Name"), ...(event ? [need("date", "Date")] : [need("from", "Now"), need("to", "Target")])]),
      ...p.weights.map((w, i) => ({ id: `su-kg-${i}`, rule: { min: 0, max: 1000, label: "Weight" } }))])) return;
    if (!goal && event && d.date < todayISODate()) { const el = document.getElementById("su-date"); showFieldError(el, "Pick a date that hasn't been yet."); el.focus(); return; }
    if (!(await planSUse(p, d, goal, division))) return;
    shareUsed();
    if (getAppMode() === "team") await setAppMode("both");
    if (currentMode !== "goals") { closeEntryScreen(); setMode("goals"); } else planClose();
  });
}

async function planSUse(p, d, goal, division) {
  if (planActive()) { alert("You already have a plan running. End that one first."); return false; }
  const event = p.goal.kind === "event", made = !goal;
  const what = p.goal.event && planState.events ? { event: { ...p.goal.event, ...(p.goal.event.kind === "hyrox" ? { division: division || null } : {}) } } : {};
  if (made) {
    goal = await planSaveGoal(null, { kind: p.goal.kind, name: d.name, ...(event ? { event_date: d.date, ...what } : { unit: d.unit || null, start_value: Number(d.from), current_value: Number(d.from), target_value: Number(d.to) }) });
    if (!goal) return false;
  } else if (what.event?.division && !planEOf(goal)?.division && !(await planESave(goal, { ...planEOf(goal), ...what.event }))) return false;
  const { start, skip } = event ? planSFit(p, goal.event_date) : { start: d.start, skip: 0 };
  const series = new Map(), id = (n) => { if (!series.has(n)) series.set(n, crypto.randomUUID()); return series.get(n); };
  const rows = p.sessions.filter(s => s.week > skip).map(s => ({ id: crypto.randomUUID(), user_id: planState.userId, series: id(s.series), week: s.week - skip, position: s.position, type: s.type, name: s.name, detail: s.detail, optional: s.optional,
    workout: s.workout ? { ...s.workout, sets: copySetsForRepeat(s.workout.sets) } : null }));
  let cut = skip;
  const phases = p.phases.map(x => { const n = Math.min(cut, x.weeks); cut -= n; return { ...x, weeks: x.weeks - n }; }).filter(x => x.weeks);
  const weights = p.weights.map(w => ({ ...w, ...(/race weight/.test(w.note) ? planERace(division, w.name) : {}), start: d.kg[w.key] === "" ? null : Number(d.kg[w.key]), from: 1 }));
  // Ones due in the weeks that were skipped move on to their next turn.
  const checkins = p.checkins.map(c => { let from = c.from - skip; while (from < 1) from += c.every; return { ...c, id: crypto.randomUUID(), from }; });
  const done = await planInsert({ user_id: planState.userId, goal_id: goal.id, name: goal.name, template: null, start_date: start, weeks: p.weeks - skip, phases }, { weights, checkins }, rows);
  if (!done && made) {
    // No goal left behind by a plan that didn't save: trying again makes both.
    const { error } = await supabaseClient.from("training_goals").delete().eq("id", goal.id);
    if (!error) planState.goals = planState.goals.filter(g => g.id !== goal.id);
    else d.goal = goal.id;
  }
  return done;
}

// --- Sharing yours ----------------------------------------------------------------------------------

async function planSShareScreen(plan, back) {
  planDraw(`${planHead("Share your plan")}<p class="empty-state">Loading…</p>`, { back });
  const waiting = form.firstElementChild;
  const { data, error } = await shareLoad("plan", plan.id);
  const sent = error ? null : (await Promise.all([sharePSent(data), ensurePeople([...followingIds])]))[0];
  if (!waiting.isConnected) return; // left while it was loading
  if (error) {
    console.error("Failed to load sharing:", error);
    planDraw(`${planHead("Share your plan", "It didn't load. Check your signal and try again.")}<button type="button" class="btn" data-retry>Try again</button>`, { back });
    planOn("[data-retry]", () => planSShareScreen(plan, back));
    return;
  }
  planSShareDraw(plan, back, data, sent);
}

// sent: who it's already gone to.
function planSShareDraw(plan, back, row, sent, d = null, note = "") {
  d = d || { name: row?.name || plan.name, by: row?.shared_by || String(userProfile?.display_name || "").slice(0, 40), kg: row ? (row.content.weights || []).some(w => w.start) || (row.content.workouts || []).some(w => w.sets.some(x => x.weight)) : false };
  const copy = planSCopy(plan, { weights: d.kg }), y = window.scrollY;
  const changed = row && (!shareSame(copy, row.content) || d.name !== row.name || d.by !== row.shared_by);
  const line = (yes, name, sub) => `<div class="plan-ex"><span class="gym-tick" data-on="${yes}" aria-hidden="true"></span><span class="plan-ex__text"><b>${name}</b><small>${sub}</small></span></div>`;
  const read = () => { d.name = planVal("sh-name"); d.by = planVal("sh-by"); };
  const hasKg = planWHas(plan) && plan.weights.some(w => w.start) || planState.sessions.some(s => s.plan_id === plan.id && (s.workout?.sets || []).some(x => Number(x.weight)));
  planDraw(`
    ${planHead("Share your plan", "Send it to someone, or make a link anyone can open. They get their own copy, and yours stays as it is.")}
    ${row ? shareLinkCardHtml(row, note) : ""}
    ${planField("sh-name", "Plan name", `<input type="text" id="sh-name" maxlength="60" autocomplete="off" value="${escapeHtml(d.name)}">`)}
    ${planField("sh-by", "Shared by", `<input type="text" id="sh-by" maxlength="40" autocomplete="off" value="${escapeHtml(d.by)}">`)}
    ${hasKg ? `<button type="button" class="plan-switch" role="switch" id="sh-kg" aria-checked="${d.kg}"><span><b>Include my weights</b><small>${d.kg ? "They're shown as a starting point" : "Off, so they only see how fast it builds up"}</small></span><span class="toggle" aria-hidden="true" aria-checked="${d.kg}"></span></button>` : ""}
    ${sharePSendHtml(sent)}
    <section class="card"><h3 class="card-title">What they see</h3>
      ${line(true, "Every week and session", "Including what you've written about each one")}
      ${copy.weights.length ? line(true, "How the weights build up", "They choose their own starting weights") : ""}
      ${copy.checkins.length ? line(true, "Check-ins to do", escapeHtml(copy.checkins.map(c => c.name).join(", "))) : ""}
      ${line(false, "Not your results", "What you've done, missed or scored, and your dates and target, stay private")}
    </section>
    ${row ? "" : `<button type="button" class="btn" data-save>Create link</button>`}
    ${row && changed ? `<p class="gym-sub">You've changed something since you shared it. People see the old version until you update it.</p>` : ""}
    ${row ? `<button type="button" class="btn btn--ghost" data-save>Update what they see</button><button type="button" class="team-link plan-delete" data-stop>Stop sharing</button>` : ""}`, { back });
  window.scrollTo(0, y);
  planOn("#sh-kg", () => { read(); d.kg = !d.kg; planSShareDraw(plan, back, row, sent, d, note); });
  if (row) shareWireLinkCard(row);
  const save = async () => {
    read();
    if (!validateFields([{ id: "sh-name", rule: { required: true, label: "Name" } }, { id: "sh-by", rule: { required: true, label: "A name" } }])) return null;
    const { data, error } = await shareSave(row, { kind: "plan", sourceId: plan.id, userId: planState.userId, name: d.name, by: d.by, content: planSCopy(plan, { weights: d.kg }) });
    if (error) { planFailed("share the plan", error); return null; }
    return data;
  };
  planSaves("[data-save]", async () => {
    const data = await save();
    if (!data) return;
    planSShareDraw(plan, back, data, sent, d, row ? "Updated. The link is the same." : "Your link is ready.");
    window.scrollTo(0, 0);
  });
  // Kept in `row`, so if sending fails the next try doesn't make another.
  sharePWireSend(async () => (row = row || await save()), (saved, id) => {
    read();
    planSShareDraw(plan, back, saved, new Set([...sent, id]), d, note);
    form.querySelector("[data-sent-note]").textContent = `Sent to ${personName(id)}.`;
  });
  planSaves("[data-stop]", async () => { if (await shareStop(row.id)) back(); });
}
