// Training plans: goals to train for, the plan of weekly sessions towards one,
// and ticking sessions off from what you log. Loads after goals.js, whose tab
// it adds to, and plan-templates.js. Functions prefixed `plan`.
//
// Data (see 20261227200000_training_plans.sql): training_goals, training_plans
// and plan_sessions, one row per session per week. Weeks run Monday to Sunday
// and sessions have no day. A session is one of:
//   done     an activity is linked (match_id), or it was ticked by hand
//   skipped  chosen at the end of its week (or it was carried over: a copy
//            goes in the later week and this one stays as not done)
//   todo     everything else
//
// Ticking off is done here, not on the server: whenever the activities or the
// plan have changed (planEnsure), planSync links each new activity to a session
// of the same type in that week and saves the link. Links are stored rather
// than worked out each time so that logging something else later can't
// reshuffle what's already ticked.
//
// One plan at a time is offered for now (planActive), but nothing is stored
// that assumes it.

// ready: loaded for userId. missing: the tables aren't there yet (SQL not run).
const planState = { userId: null, goals: [], plans: [], sessions: [], results: null, events: false, sharing: false, moving: false, ready: false, loading: null, failed: false, missing: false, syncedFor: null };
const PLAN_STARTED_KEY = "planStarted"; // the session "Start" was pressed on

const PLAN_TYPES = GOALS_TYPES.map(t => ({ ...t, icon: SPORTS.find(s => s.id === t.colour)?.icon || "" }));
const planType = (id) => PLAN_TYPES.find(t => t.id === id) || { id, name: id, colour: "gym", counts: () => false };

// --- Loading and saving --------------------------------------------------------------

async function planLoad() {
  const userId = await ensureSignedIn();
  if (!userId) return false;
  const get = (table, order) => supabaseClient.from(table).select("*").eq("user_id", userId).order(order);
  const [goals, plans, sessions, results, events, sharing, moving] = await Promise.all([get("training_goals", "created_at"), get("training_plans", "created_at"), planLoadSessions(userId), get("checkin_results", "date"),
    // These only ask whether the column, the table and the function are there.
    supabaseClient.from("training_goals").select("event").limit(1), shareReady(),
    supabaseClient.rpc("move_plan", { p_plan: null, p_from: null, p_change: null, p_sessions: null, p_drop: null })]);
  const absent = (e) => ["42P01", "PGRST205"].includes(e?.code);
  // Without the check-ins table the rest still works: results stays null.
  const error = goals.error || plans.error || sessions.error || (absent(results.error) ? null : results.error);
  if (error) {
    // The tables not existing yet isn't worth an error message on the tab.
    planState.missing = absent(error);
    planState.failed = true;
    console.error("Failed to load training plans:", error);
    return false;
  }
  Object.assign(planState, { userId, goals: goals.data || [], plans: plans.data || [], sessions: sessions.data || [], results: results.error ? null : results.data || [], events: !events.error, sharing: !sharing.error, moving: !moving.error, ready: true, failed: false, missing: false, syncedFor: null });
  return true;
}

// A few long plans pass the 1,000 rows one request can return.
async function planLoadSessions(userId) {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseClient.from("plan_sessions").select("*").eq("user_id", userId).order("id").range(from, from + 999);
    if (error) return { error };
    all.push(...(data || []));
    if ((data || []).length < 1000) return { data: all };
  }
}

const planReady = () => planState.ready && (!userProfile || userProfile.id === planState.userId);

// Called each time a tab is drawn: loads once, then keeps ticks up to date
// with the activities (a new array each time they're reloaded).
function planEnsure() {
  if (planState.loading || (planState.failed && !planState.ready)) return;
  if (planReady() && planState.syncedFor === matches) { planPaintTicks(); return; }
  planState.loading = (planReady() ? Promise.resolve(true) : planLoad())
    .then(ok => (ok ? planSync() : false))
    .catch(err => { console.error("Training plans threw:", err); planState.failed = !planState.ready; })
    .then(() => {
      planState.loading = null;
      if (currentMode === "goals" && !navEntryScreenOpen()) goalsRender();
      else planPaintTicks();
    });
}

const planFailed = (what, error) => { console.error(`Failed to ${what}:`, error); alert("That didn't save. Check your signal and try again."); return false; };

// Changes some sessions, all or none, then the copy in memory.
async function planPut(rows) {
  const { data, error } = await supabaseClient.from("plan_sessions").upsert(rows).select();
  if (error || (data || []).length !== rows.length) return planFailed("save plan sessions", error || "rows missing");
  const ids = new Set(rows.map(r => r.id));
  planState.sessions = [...planState.sessions.filter(s => !ids.has(s.id)), ...data];
  return true;
}
async function planDrop(ids) {
  const { error } = await supabaseClient.from("plan_sessions").delete().in("id", ids);
  if (error) return planFailed("remove plan sessions", error);
  planState.sessions = planState.sessions.filter(s => !ids.includes(s.id));
  return true;
}

// --- Working it out --------------------------------------------------------------------

const planActive = () => planState.plans.find(p => !p.ended_at) || null;
const planFor = (goal) => planState.plans.find(p => p.goal_id === goal.id && !p.ended_at) || null;
const planDays = (from, to) => Math.round((parseIso(to) - parseIso(from)) / 86400000); // rounded: clocks change
// The plan's week a date falls in: below 1 before it starts, above plan.weeks after.
const planWeekOf = (plan, iso) => Math.floor(planDays(plan.start_date, iso) / 7) + 1;
const planWeekNow = (plan) => planWeekOf(plan, todayISODate());
const planWeekStart = (plan, week) => addDaysIso(plan.start_date, 7 * (week - 1));
const planWeekDates = (plan, week) => `${shortDate(planWeekStart(plan, week))} to ${shortDate(addDaysIso(planWeekStart(plan, week), 6))}`;
const planDone = (s) => !!(s.match_id || s.done_manual);
const planTodo = (s) => !planDone(s) && !s.skipped;
const planSort = (a, b) => Number(a.optional) - Number(b.optional) || a.position - b.position || a.name.localeCompare(b.name);
const planSessionsIn = (plan, week) => planState.sessions.filter(s => s.plan_id === plan.id && s.week === week).sort(planSort);

function planCount(list) {
  const must = list.filter(s => !s.optional);
  return { of: must.length, done: must.filter(planDone).length, extra: list.filter(s => s.optional && planDone(s)).length };
}

// Sessions from weeks gone by that nobody has decided about. Optional ones
// never need deciding.
function planLeftOver(plan) {
  const now = planWeekNow(plan);
  return planState.sessions.filter(s => s.plan_id === plan.id && s.week < now && !s.optional && planTodo(s))
    .sort((a, b) => a.week - b.week || planSort(a, b));
}

// Links new activities to sessions of the same type in the same week.
async function planSync() {
  const seen = matches;
  // Before anything can fail: a tab redraw asks again whenever this differs,
  // so a save that keeps failing waits for the next reload instead of looping.
  planState.syncedFor = seen;
  if (!seen.length) return; // nothing logged, or they didn't load: touch nothing
  const ids = new Set(seen.map(m => m.id));
  // The server unlinks a deleted activity itself; this only catches up.
  planState.sessions.forEach(s => { if (s.match_id && !ids.has(s.match_id)) s.match_id = null; });

  let started = null;
  try { started = JSON.parse(localStorage.getItem(PLAN_STARTED_KEY) || "null"); } catch (_) { /* unreadable: no hint */ }
  const links = [];
  planState.plans.filter(p => !p.ended_at).forEach(plan => {
    const mine = planState.sessions.filter(s => s.plan_id === plan.id);
    // A gym session with core in it can tick off one of each, hence the type.
    const used = new Set(mine.filter(s => s.match_id).map(s => `${s.match_id}:${s.type}`));
    [...seen].filter(m => typeof m.date === "string").sort((a, b) => a.date.localeCompare(b.date)).forEach(m => {
      const week = planWeekOf(plan, m.date);
      if (week < 1 || week > plan.weeks) return;
      [...new Set(mine.map(s => s.type))].filter(t => planType(t).counts(m) && !used.has(`${m.id}:${t}`)).forEach(type => {
        const open = mine.filter(s => s.week === week && s.type === type && planTodo(s) && !(s.unlinked || []).includes(m.id)).sort(planSort);
        if (!open.length) return;
        const title = planWords(activityTitle(m));
        const pick = (started && m.createdAt >= started.at && open.find(s => s.id === started.id))
          || (title && open.find(s => planWords(s.name) === title)) || open[0];
        pick.match_id = m.id;
        used.add(`${m.id}:${type}`);
        links.push(pick);
        if (pick.id === started?.id) { try { localStorage.removeItem(PLAN_STARTED_KEY); } catch (_) { /* storage blocked */ } }
      });
    });
  });
  // Only ever fills an empty link, so two phones can't fight over one. If a
  // save fails it's worked out again the next time activities load.
  await Promise.all(links.map(async s => {
    const { error } = await supabaseClient.from("plan_sessions").update({ match_id: s.match_id }).eq("id", s.id).is("match_id", null);
    if (error) { console.error("Failed to tick off a session:", error); s.match_id = null; }
  }));
}
const planWords = (text) => String(text || "").trim().toLowerCase();

// --- On your activities ------------------------------------------------------------------

function planNoteFor(match) {
  const s = planReady() && planState.sessions.find(x => x.match_id === match.id);
  const plan = s && planState.plans.find(p => p.id === s.plan_id);
  return plan ? `${plan.name}: ${s.name}, week ${s.week}` : "";
}

// The feed is usually drawn before the plan has loaded, so its notes are
// filled in afterwards rather than drawing the whole feed again.
function planPaintTicks() {
  document.querySelectorAll("[data-plan-tick]").forEach(el => {
    const note = planNoteFor({ id: el.dataset.planTick });
    el.hidden = !note;
    el.innerHTML = note ? `<span class="gym-tick" data-on="true" aria-hidden="true"></span><span>${escapeHtml(note)}</span>` : "";
  });
}

// --- On the Goals tab ----------------------------------------------------------------------

const planWhen = (iso) => friendlyDate(iso).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase());

const planTickHtml = (s) => `<span class="gym-tick" data-on="${planDone(s)}" data-sport="${planType(s.type).colour}" aria-hidden="true"></span>`;

function planSessionMeta(s) {
  if (s.match_id) {
    const m = matches.find(x => x.id === s.match_id);
    return m ? `Done ${planWhen(m.date)}${m.source === "garmin" ? ", from Garmin" : ""}` : "Done";
  }
  if (s.done_manual) return "Done";
  if (s.skipped) return planState.sessions.some(x => x.series === s.series && x.carried_from === s.week) ? "Carried over" : "Skipped";
  return [s.optional ? "Optional" : "", s.carried_from ? `From week ${s.carried_from}` : "", s.detail || planType(s.type).name].filter(Boolean).join(" · ");
}

const planRowHtml = (s) => `
  <li class="plan-row" data-state="${planDone(s) ? "done" : s.skipped ? "skipped" : "todo"}">
    <button type="button" class="plan-row__open" data-plan-session="${s.id}">
      ${planTickHtml(s)}
      <span class="plan-row__text"><span class="plan-row__name">${escapeHtml(s.name)}</span><span class="plan-row__meta">${escapeHtml(planSessionMeta(s))}</span></span>
      <span class="gym-chevron" aria-hidden="true">›</span>
    </button>
  </li>`;

function planGoalHtml(goal) {
  const plan = planFor(goal);
  const today = todayISODate();
  let hero = "", sub = "", bar = "", over = false;
  if (goal.kind === "event") {
    const days = planDays(today, goal.event_date);
    over = days < 0;
    hero = days > 0 ? `<b class="num">${days}</b> day${days === 1 ? "" : "s"} to go` : days === 0 ? "<b>Today</b>" : "Finished";
    sub = [parseIso(goal.event_date).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }), goal.target ? `Target ${goal.target}` : ""].filter(Boolean).join(" · ");
  } else {
    const [a, b, c] = [goal.start_value, goal.target_value, goal.current_value].map(Number);
    const share = b === a ? (c === b ? 1 : 0) : Math.max(0, Math.min(1, (c - a) / (b - a)));
    const unit = goal.unit ? ` ${escapeHtml(goal.unit)}` : "";
    hero = `<b class="num">${c}</b>${unit}`;
    sub = `From ${a} to ${b}${goal.unit ? ` ${goal.unit}` : ""}${goal.event_date ? ` by ${shortDate(goal.event_date)}` : ""}${share === 1 ? " · Reached" : ""}`;
    bar = `<div class="goals-bar plan-bar" aria-hidden="true" style="--done:${Math.round(share * 100)}%"><i></i></div>`;
  }
  if (plan) {
    const now = planWeekNow(plan), phase = (plan.phases || []).length && planShownPhases(plan).find(p => now >= p.from && now < p.from + p.weeks);
    bar += `
      <div class="plan-weeks" aria-hidden="true">${Array.from({ length: plan.weeks }, (_, i) => `<i data-at="${i + 1 < now ? "past" : i + 1 === now ? "now" : "next"}"></i>`).join("")}</div>
      <p class="insight-note">${now < 1 ? `Starts ${parseIso(plan.start_date).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}` : now > plan.weeks ? "All weeks done" : `Week ${now} of ${plan.weeks}${phase ? `: ${escapeHtml(phase.name)}` : ""}`}</p>`;
  }
  return `
    <section class="card plan-goal">
      <div class="plan-goal__top">
        <div><h2 class="card-title">${escapeHtml(goal.name)}</h2><p class="insight-note">${escapeHtml(sub)}</p></div>
        <p class="plan-goal__hero">${hero}</p>
      </div>
      ${bar}
      <div class="plan-links">
        ${plan ? `<button type="button" class="team-link" data-plan-open="${plan.id}">Whole plan</button><button type="button" class="team-link" data-plan-progress="${plan.id}">Progress</button>`
          : over ? `<button type="button" class="team-link" data-goal-finish="${goal.id}">Move to finished</button>`
          : planActive() ? "" : `<button type="button" class="team-link" data-plan-new="${goal.id}">Add a training plan</button>`}
        ${planELinkText(goal) ? `<button type="button" class="team-link" data-goal-event="${goal.id}">${planELinkText(goal)}</button>` : ""}
        <button type="button" class="team-link" data-goal-edit="${goal.id}">${goal.kind === "number" ? "Update" : "Edit goal"}</button>
      </div>
    </section>`;
}

function planWeekHtml(plan) {
  const now = planWeekNow(plan);
  if (now > plan.weeks) {
    const c = planCount(planState.sessions.filter(s => s.plan_id === plan.id));
    return `
      <section class="card plan-week">
        <h2 class="card-title">Plan finished</h2>
        <p class="insight-note">You did ${c.done} of ${c.of} sessions${c.extra ? `, plus ${c.extra} optional` : ""}.</p>
        <button type="button" class="btn btn--ghost" data-plan-end="${plan.id}">Put it away</button>
      </section>`;
  }
  const week = Math.max(1, now);
  const list = planSessionsIn(plan, week);
  const c = planCount(list), left = list.filter(s => !s.optional && planTodo(s)).length;
  return `
    <section class="card plan-week">
      <div class="card-head"><h2 class="card-title">${now < 1 ? "First week" : "This week"}</h2><p class="insight-note"><b>${c.done}</b> of ${c.of} done</p></div>
      <p class="insight-note">${now < 1 ? `${planWeekDates(plan, 1)}, in any order` : left ? `${left} to go by Sunday, in any order` : c.of ? "All done for the week" : "Nothing you have to do this week"}</p>
      ${list.length ? `<ul class="plan-list">${list.map(planRowHtml).join("")}</ul>` : ""}
      ${planCWeekHtml(plan, week)}
    </section>`;
}

// Everything above the monthly and yearly goals.
function planTabHtml() {
  planEnsure();
  if (!planReady()) {
    if (!planState.failed) return goalsState.targets ? `<p class="empty-state">Loading…</p>` : ""; // one "Loading…" is enough
    return planState.missing ? "" : `
      <section class="card goals"><p class="insight-note">Your training plan didn't load. Check your signal and try again.</p>
        <button type="button" class="btn btn--ghost" data-plan-retry>Try again</button></section>`;
  }
  const plan = planActive();
  const now = plan ? planWeekNow(plan) : 0;
  const left = plan && now <= plan.weeks ? planLeftOver(plan) : []; // once it's over there's nothing to carry over to
  const goals = planState.goals.filter(g => !g.finished_at)
    .sort((a, b) => (a.event_date || "9999").localeCompare(b.event_date || "9999"));
  return `
    ${left.length ? `
      <section class="card plan-review">
        <h2 class="card-title">${left.every(s => s.week === now - 1) ? "Last week is over" : "Some sessions are left over"}</h2>
        <p class="insight-note">${left.length === 1 ? "One session wasn't" : `${left.length} sessions weren't`} done. Carry ${left.length === 1 ? "it" : "them"} over or skip ${left.length === 1 ? "it" : "them"}.</p>
        <button type="button" class="btn" data-plan-review="${plan.id}">Decide</button>
      </section>` : ""}
    ${goals.map(planGoalHtml).join("")}
    ${plan ? planWeekHtml(plan) : ""}
    ${goals.length ? "" : `
      <section class="card goals">
        <h2 class="card-title">Training for something?</h2>
        <p class="insight-note">Set a race, an event or a number to reach, and build a weekly plan towards it.</p>
      </section>`}
    <button type="button" class="btn${goals.length ? " btn--ghost" : ""} plan-new" data-goal-new>New goal</button>
    ${sharePasteButtonHtml()}`;
}

function planWireTab() {
  const on = (attr, fn) => matchList.querySelectorAll(`[${attr}]`).forEach(b => b.addEventListener("click", () => fn(b.getAttribute(attr))));
  const goal = (id) => planState.goals.find(g => g.id === id), plan = (id) => planState.plans.find(p => p.id === id);
  on("data-plan-retry", () => { planState.failed = false; goalsRender(); });
  on("data-share-paste", () => sharePasteScreen());
  on("data-goal-new", () => planOpen("New goal", () => planGoalScreen(null)));
  on("data-goal-edit", (id) => planOpen("Goal", () => planGoalScreen(goal(id))));
  on("data-goal-event", (id) => planOpen(planELinkText(goal(id)), () => planEOpen(goal(id))));
  on("data-goal-finish", (id) => planFinishGoal(goal(id)));
  on("data-plan-new", (id) => planOpen("Training plan", () => planPickScreen(goal(id))));
  on("data-plan-open", (id) => planOpen("Training plan", () => planOverviewScreen(plan(id))));
  on("data-plan-progress", (id) => planOpen("Progress", () => planCProgressScreen(plan(id))));
  on("data-checkin", (key) => planOpen("Check-in", () => planCOpen(planActive(), key, null)));
  on("data-plan-review", (id) => planOpen("Left over", () => planReviewScreen(plan(id))));
  on("data-plan-end", (id) => planEnd(plan(id)));
  on("data-plan-session", (id) => planOpen("Session", () => planSessionScreen(id, null)));
}

// --- Screens --------------------------------------------------------------------------------

function planOpen(title, draw) {
  openScreen(title);
  draw();
}
function planClose() {
  closeEntryScreen();
  renderView();
  window.scrollTo(0, 0);
}
// Draws a screen in the form. Enter in a text box would otherwise submit the
// form to whichever sport's save handler was used last.
// `back` is where the Back button at the top goes; without it, to the tab.
let planBackTo = null;
function planDraw(html, { sport = null, back = null } = {}) {
  planBackTo = back;
  if (sport) form.dataset.sport = sport; else delete form.dataset.sport;
  form.innerHTML = `<div class="plan-screen">${html}</div>`;
  form.firstElementChild.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input")) { e.preventDefault(); e.target.blur(); } });
  window.scrollTo(0, 0);
}
const planOn = (sel, fn) => form.querySelectorAll(sel).forEach(el => el.addEventListener("click", () => fn(el)));
// A button that saves: off while it does, so a second tap can't save twice.
const planSaves = (sel, fn) => planOn(sel, async (el) => {
  el.disabled = true;
  try { await fn(el); }
  catch (err) { planFailed("save", err); }
  finally { if (el.isConnected) el.disabled = false; }
});
const planHead = (title, sub = "") => `<div><h2 class="gym-heading">${title}</h2>${sub ? `<p class="gym-sub">${sub}</p>` : ""}</div>`;
// From the Back button's listener in script.js: true if it's been dealt with.
function planStepBack() {
  if (!planBackTo || !form.querySelector(".plan-screen")) return false;
  planBackTo();
  return true;
}
const planField = (id, label, input) => `<div class="field"><label class="label" for="${id}">${label}</label>${input}</div>`;
const planVal = (id) => document.getElementById(id)?.value.trim() || "";

function planGoalScreen(goal, kind = goal?.kind || "event") {
  const v = (x) => escapeHtml(x ?? "");
  const num = (id, label, value) => planField(id, label, `<input type="number" step="any" inputmode="decimal" id="${id}" value="${v(value)}">`);
  planDraw(`
    ${planHead(goal ? escapeHtml(goal.name) : "What are you aiming for?")}
    ${goal ? "" : `<div class="plan-choices" role="group" aria-label="Kind of goal">
      ${[["event", "An event", "A race, match or trip on a date"], ["number", "A number to reach", "A score, time, weight or distance"], ["habit", "A habit", "So many activities a month or year"]]
        .map(([id, name, sub]) => `<button type="button" class="plan-choice" data-goal-kind="${id}" aria-pressed="${id === kind}"><b>${name}</b><span>${sub}</span></button>`).join("")}
    </div>`}
    ${planField("goal-name", "Name", `<input type="text" id="goal-name" maxlength="60" autocomplete="off" placeholder="${kind === "event" ? "e.g. Hyrox doubles" : "e.g. Golf handicap"}" value="${v(goal?.name)}">`)}
    ${kind === "event" ? `
      ${planField("goal-date", "Date", `<input type="date" id="goal-date" value="${v(goal?.event_date)}">`)}
      ${planEFieldsHtml(goal, kind)}
      ${planField("goal-target", "Target (optional)", `<input type="text" id="goal-target" maxlength="60" autocomplete="off" placeholder="Decide later" value="${v(goal?.target)}">`)}` : `
      ${goal ? num("goal-now", "Now", goal.current_value) : ""}
      <div class="gym-when">${num("goal-from", goal ? "Started at" : "Now", goal?.start_value)}${num("goal-to", "Target", goal?.target_value)}</div>
      ${planField("goal-unit", "Unit (optional)", `<input type="text" id="goal-unit" maxlength="20" autocomplete="off" placeholder="e.g. kg" value="${v(goal?.unit)}">`)}
      ${planField("goal-date", "By (optional)", `<input type="date" id="goal-date" value="${v(goal?.event_date)}">`)}`}
    ${goal || planActive() ? "" : `<button type="button" class="btn" data-goal-save="plan">Next: add a training plan</button>`}
    <button type="button" class="btn${goal || planActive() ? "" : " btn--ghost"}" data-goal-save="only">${goal ? "Save changes" : "Save goal"}</button>
    ${goal ? `<button type="button" class="btn btn--ghost" data-goal-finish>Move to finished</button>
      <button type="button" class="team-link plan-delete" data-goal-delete>Delete goal${planState.plans.some(p => p.goal_id === goal.id) ? " and its plan" : ""}</button>` : ""}`);

  planEWireFields(goal);
  planOn("[data-goal-kind]", (b) => {
    // Habits are the monthly and yearly goals, which have their own screen.
    if (b.dataset.goalKind === "habit") {
      if (!goalsState.targets) return;
      goalsScreen(insightsActivities(), { month: { ...goalsState.targets.month }, year: { ...goalsState.targets.year } }, goalsPeriodShown(), false);
      window.scrollTo(0, 0);
      return;
    }
    const name = planVal("goal-name");
    planGoalScreen(null, b.dataset.goalKind);
    document.getElementById("goal-name").value = name;
  });
  planSaves("[data-goal-save]", async (b) => {
    const need = (id, label, extra = {}) => ({ id, rule: { required: true, label, ...extra } });
    if (!validateFields(kind === "event" ? [need("goal-name", "Name"), need("goal-date", "Date")]
      : [need("goal-name", "Name"), ...(goal ? [need("goal-now", "Now")] : []), need("goal-from", goal ? "Started at" : "Now"), need("goal-to", "Target")])) return;
    if (kind === "event" && !goal && planVal("goal-date") < todayISODate()) { showFieldError(document.getElementById("goal-date"), "Pick a date that hasn't been yet."); return; }
    const n = (id) => Number(planVal(id));
    const row = { kind, name: planVal("goal-name"), event_date: planVal("goal-date") || null, ...(kind === "event"
      ? { target: planVal("goal-target") || null, ...planEFromForm(goal, planVal("goal-name")) }
      : { unit: planVal("goal-unit") || null, start_value: n("goal-from"), current_value: goal ? n("goal-now") : n("goal-from"), target_value: n("goal-to") }) };
    const saved = await planSaveGoal(goal, row);
    if (!saved) return;
    if (b.dataset.goalSave === "plan") planPickScreen(saved); else planClose();
  });
  planSaves("[data-goal-finish]", () => planFinishGoal(goal));
  planSaves("[data-goal-delete]", async () => {
    if (!confirm(`Delete ${goal.name}${planState.plans.some(p => p.goal_id === goal.id) ? " and its training plan" : ""}? Your activities stay. This can't be undone.`)) return;
    const { error } = await supabaseClient.from("training_goals").delete().eq("id", goal.id);
    if (error) { planFailed("delete goal", error); return; }
    const gone = planState.plans.filter(p => p.goal_id === goal.id).map(p => p.id);
    planState.goals = planState.goals.filter(g => g.id !== goal.id);
    planState.plans = planState.plans.filter(p => !gone.includes(p.id));
    planState.sessions = planState.sessions.filter(s => !gone.includes(s.plan_id));
    planClose();
  });
}

async function planSaveGoal(goal, row) {
  const table = supabaseClient.from("training_goals");
  const { data, error } = await (goal ? table.update(row).eq("id", goal.id) : table.insert({ ...row, user_id: planState.userId })).select().single();
  if (error) { planFailed("save goal", error); return null; }
  planState.goals = [...planState.goals.filter(g => g.id !== data.id), data];
  return data;
}

async function planFinishGoal(goal) {
  const plan = planFor(goal);
  if (!confirm(`Move ${goal.name} to finished?${plan ? " Its training plan ends too." : ""}`)) return;
  if (plan && !(await planSetEnded(plan))) return;
  if (await planSaveGoal(goal, { finished_at: new Date().toISOString() })) planClose();
}
async function planSetEnded(plan) {
  const { data, error } = await supabaseClient.from("training_plans").update({ ended_at: new Date().toISOString() }).eq("id", plan.id).select().single();
  if (error) return planFailed("end plan", error);
  Object.assign(plan, data);
  return true;
}
async function planEnd(plan) {
  if (planWeekNow(plan) <= plan.weeks && !confirm("End this plan? Its sessions stop showing. Your activities stay.")) return;
  if (await planSetEnded(plan)) planClose();
}

// --- Making a plan ----------------------------------------------------------------------------

// From next Monday late in the week, else this one.
function planDefaultStart() {
  const monday = weekStartIso(todayISODate());
  return planDays(monday, todayISODate()) >= 3 ? addDaysIso(monday, 7) : monday;
}
// Up to and including the week of the event. Null when there's no date.
const planWeeksTo = (start, goal) => (goal.event_date ? Math.floor(planDays(start, goal.event_date) / 7) + 1 : null);

// keep: the date box is being typed in, so draw everything but that.
function planPickScreen(goal, pick = null, start = null, weeks = 8, keep = false) {
  const thisMonday = weekStartIso(todayISODate()), nextMonday = addDaysIso(thisMonday, 7);
  start = start || planDefaultStart();
  if (goal.event_date && start > goal.event_date) start = thisMonday; // the event is this week
  const toEvent = planWeeksTo(start, goal);
  // A plan is at most 52 weeks: for something further off, start nearer to it.
  const late = toEvent > 52;
  if (late) { start = addDaysIso(start, 7 * (toEvent - 52)); }
  const n = toEvent === null ? weeks : Math.min(52, Math.max(1, toEvent));
  const fits = n >= 4 || toEvent === null;
  pick = pick || (/hyrox/i.test(goal.name) ? "hyrox" : /\b10 ?k/i.test(goal.name) ? "10k" : "own");
  if (!fits) pick = "own"; // templates need a few weeks to mean anything
  const t = PLAN_TEMPLATES.find(x => x.id === pick);
  const phases = t ? t.build(n).phases.filter(p => p.weeks) : [];
  const choice = (id, name, sub) => `
    <button type="button" class="plan-choice" data-pick="${id}" aria-pressed="${id === pick}"><b>${name}</b><span>${sub}</span>
      ${id === pick && phases.length ? `<span class="plan-choice__phases">${phases.map(p => `${p.weeks} week${p.weeks === 1 ? "" : "s"}: ${p.name.toLowerCase()}`).join("<br>")}</span>` : ""}
    </button>`;
  const gone = Math.round(planDays(start, thisMonday) / 7);
  // Neither can be picked when the event is over a year off.
  const chips = late ? "" : `<div class="chips" role="group" aria-label="Start">
        ${[[thisMonday, "This week"], [nextMonday, "Next week"]].filter(([d]) => !goal.event_date || d <= goal.event_date)
          .map(([d, name]) => `<button type="button" class="chip" data-start="${d}" aria-pressed="${d === start}">${name}, from ${shortDate(d)}</button>`).join("")}
      </div>`;
  const rest = `
    <p class="gym-sub" role="status">${late ? `A plan can be up to 52 weeks, so it would start on ${planMDay(start)}.` : `Week 1 is ${shortDate(start)} to ${shortDate(addDaysIso(start, 6))}.${gone > 0 ? ` ${gone === 1 ? "One week has" : `${gone} weeks have`} already gone by, and what you logged then counts.` : ""}`}</p>
    ${toEvent === null ? `
      <div class="card goals-set"><div class="gym-number gym-number--small">
        <span class="gym-number__name">Weeks</span>
        <button type="button" data-weeks="-1" aria-label="Fewer weeks">−</button><div class="gym-number__value"><output class="plan-weeks-out num">${n}</output></div><button type="button" data-weeks="1" aria-label="More weeks">+</button>
      </div></div>` : `<p class="gym-sub">${n === 1 ? "Just the week of the event." : `${n - 1} week${n === 2 ? "" : "s"}, then the week of the event.`}</p>`}
    ${fits ? `<p class="label gym-part">Templates</p>
      <div class="plan-choices">${PLAN_TEMPLATES.map(x => choice(x.id, x.name, x.sub)).join("")}</div>
      <p class="label gym-part">Or make your own</p>` : ""}
    <div class="plan-choices">${choice("own", "Build it myself", "Set up one week and repeat it")}</div>
    <button type="button" class="btn" data-next>${pick === "own" ? "Set up my week" : "Use this template"}</button>
    <button type="button" class="btn btn--ghost" data-later>Not now</button>`;
  if (keep) {
    form.querySelector("[data-pick-chips]").innerHTML = chips;
    form.querySelector("[data-pick-rest]").innerHTML = rest;
  } else {
    planDraw(`
      ${planHead("Add a training plan", `For ${escapeHtml(goal.name)}`)}
      <p class="label gym-part">Start</p>
      <div class="plan-part" data-pick-chips>${chips}</div>
      ${planField("pp-date", "Or pick a date", `<input type="date" id="pp-date" value="${start}">`)}
      <div class="plan-part" data-pick-rest>${rest}</div>`);
  }
  // Set, not added, so drawing around it doesn't leave the last one behind.
  // Any day will do: the plan starts on that week's Monday.
  const date = document.getElementById("pp-date");
  date.oninput = () => {
    const monday = date.value && weekStartIso(date.value);
    const bad = monday ? planMBad(monday, planWeeksTo(monday, goal) ?? n, goal) : "Pick a date.";
    showFieldError(date, bad);
    if (bad) form.querySelector("[data-next]").disabled = true;
    else planPickScreen(goal, pick, monday, n, true);
  };
  planOn("[data-start]", (b) => planPickScreen(goal, pick, b.dataset.start, n));
  planOn("[data-weeks]", (b) => planPickScreen(goal, pick, start, Math.min(52, Math.max(1, n + Number(b.dataset.weeks)))));
  planOn("[data-pick]", (b) => planPickScreen(goal, b.dataset.pick, start, n));
  planOn("[data-later]", planClose);
  planOn("[data-next]", () => {
    const built = t ? t.build(n) : { phases: [], series: [] };
    planTypicalScreen({ goal, start, weeks: n, template: t?.id || null, phases: built.phases.filter(p => p.weeks), list: built.series.map(s => ({ ...s, series: crypto.randomUUID(), optional: !!s.optional })) });
  });
}

// The sessions of a normal week, before the plan exists. Ones a template only
// uses in the last week are listed apart by their note.
function planTypicalScreen(draft) {
  const must = draft.list.filter(s => !s.optional && planOften(draft, s)).length, extra = draft.list.filter(s => s.optional).length;
  planDraw(`
    ${planHead("Your typical week", `Repeated for ${draft.weeks} week${draft.weeks === 1 ? "" : "s"}. ${draft.template ? "The template changes what's in each session as you go. " : ""}You can change any week later.`)}
    ${draft.list.length ? `<div class="card gym-list">${draft.list.map((s, i) => `
      <div class="plan-draft">
        <button type="button" class="plan-row__open" data-edit="${i}">
          <span class="plan-dot" data-sport="${planType(s.type).colour}" aria-hidden="true"></span>
          <span class="plan-row__text"><span class="plan-row__name">${escapeHtml(s.name)}</span><span class="plan-row__meta">${escapeHtml([s.optional ? "Optional" : "", planType(s.type).name, planOften(draft, s) ? "" : "Last week only", s.detail].filter(Boolean).join(" · "))}</span></span>
          <span class="gym-chevron" aria-hidden="true">›</span>
        </button>
      </div>`).join("")}</div>` : ""}
    <button type="button" class="btn btn--ghost" data-add>Add a session</button>
    ${draft.list.length ? `<p class="gym-sub">${must} session${must === 1 ? "" : "s"} a week${extra ? `, plus ${extra} optional` : ""}. Do them in any order. Optional ones never count as missed.</p>
      <button type="button" class="btn" data-create>Create plan</button>` : ""}`, { back: () => planPickScreen(draft.goal, draft.template || "own", draft.start, draft.weeks) });
  const edit = (i) => planEditScreen(draft.list[i] || null, {
    back: () => planTypicalScreen(draft),
    note: draft.list[i]?.at ? "The template fills in the details week by week. Type something here to use that every week instead. You can change the exercises once the plan is made." : "",
    buttons: [["Done", async (fields) => {
      const old = draft.list[i] || { series: crypto.randomUUID() };
      // The template's weeks stay, with anything typed or picked here over the
      // top. Changed to another type of session, they don't fit any more.
      const next = { ...old, ...fields, at: fields.type === (old.type || fields.type) ? old.at : undefined };
      if (draft.list[i]) draft.list[i] = next; else draft.list.push(next);
      planTypicalScreen(draft);
    }]],
    remove: draft.list[i] ? [["Remove", async () => { draft.list.splice(i, 1); planTypicalScreen(draft); }]] : []
  });
  planOn("[data-edit]", (b) => edit(Number(b.dataset.edit)));
  planOn("[data-add]", () => edit(-1));
  planSaves("[data-create]", async () => { if (await planCreate(draft)) planClose(); });
}
const planOften = (draft, s) => !s.at || draft.weeks === 1 || !!s.at(1);

async function planCreate(draft) {
  if (planActive()) { alert("You already have a plan running. End that one first."); return false; }
  const rows = [], planned = [];
  for (let week = 1; week <= draft.weeks; week++) {
    draft.list.forEach((s, position) => {
      const at = s.at ? s.at(week) : {};
      if (!at) return;
      const workout = s.workout || (at.exercises ? planWWorkout(at.exercises) : null);
      rows.push({ id: crypto.randomUUID(), user_id: planState.userId, series: s.series, week, position, type: s.type, name: s.name, detail: s.detail || at.detail || null, optional: s.optional, workout });
      if (!s.workout && workout) planned.push({ workout });
    });
  }
  return planInsert({ user_id: planState.userId, goal_id: draft.goal.id, name: draft.goal.name, template: draft.template, start_date: draft.start, weeks: draft.weeks, phases: draft.phases },
    { weights: planWFromTemplate(planned, 1, draft.goal), checkins: planCFromTemplate(draft.template, draft.weeks) }, rows);
}

// Saves a new plan and its sessions, both or neither.
async function planInsert(row, { weights, checkins }, rows) {
  const insert = (more) => supabaseClient.from("training_plans").insert({ ...row, ...more }).select().single();
  let plan, error;
  // A column that isn't there yet (its SQL not run) is left out.
  for (const more of [{ weights, checkins }, { weights }, {}]) {
    ({ data: plan, error } = await insert(more));
    if (error?.code !== "PGRST204") break;
  }
  if (error) return planFailed("create plan", error);
  const { data: sessions, error: e2 } = await supabaseClient.from("plan_sessions").insert(rows.map(r => ({ ...r, plan_id: plan.id }))).select();
  if (e2 || (sessions || []).length !== rows.length) {
    // No half-made plans: undo the first part.
    await supabaseClient.from("training_plans").delete().eq("id", plan.id);
    return planFailed("create plan sessions", e2 || "rows missing");
  }
  planState.plans.push(plan);
  planState.sessions.push(...sessions);
  planState.syncedFor = null; // this week's activities may already count
  return true;
}

// --- Editing a session -----------------------------------------------------------------------------

// buttons and remove: [label, async (fields) => …]. The first button is the main one.
function planEditScreen(s, { back, note = "", buttons, remove = [] }) {
  let optional = !!s?.optional, workout = s?.workout || null;
  const type = s?.type || (favouriteSports().includes("gym") ? "gym" : favouriteSports()[0] || "run");
  const past = matches.filter(m => m.sport === "gym" && (m.sets || []).length && !gymQuickOnly(m.sets)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);
  planDraw(`
    ${planHead(s ? "Edit session" : "Add a session")}
    ${planField("ps-name", "Name", `<input type="text" id="ps-name" maxlength="60" autocomplete="off" placeholder="e.g. Long run" value="${escapeHtml(s?.name ?? "")}">`)}
    ${planField("ps-type", "Type", `<select id="ps-type">${PLAN_TYPES.map(t => `<option value="${t.id}"${t.id === type ? " selected" : ""}>${t.name}</option>`).join("")}</select>`)}
    ${planField("ps-detail", "What to do (optional)", `<textarea id="ps-detail" rows="3" maxlength="500" placeholder="e.g. 45 min, easy">${escapeHtml(s?.detail ?? "")}</textarea>`)}
    ${note ? `<p class="gym-sub">${note}</p>` : ""}
    <div id="ps-workout-box">${past.length || workout ? planField("ps-workout", "Full workout (optional)", `
      <select id="ps-workout">
        <option value="">None, just the outline</option>
        ${workout ? `<option value="keep" selected>${escapeHtml(gymCountText(workout.sets))}, as set now</option>` : ""}
        ${past.map(m => `<option value="${m.id}">${escapeHtml(gymSessionTitle(m))}, ${shortDate(m.date)}</option>`).join("")}
      </select>`) + `<p class="gym-sub plan-hint">Copies a gym session you've done, so Start opens it ready to log.</p>` : ""}</div>
    <button type="button" class="plan-switch" role="switch" id="ps-optional" aria-checked="${optional}"><span><b>Optional</b><small>Never counts as missed</small></span><span class="toggle" aria-hidden="true" aria-checked="${optional}"></span></button>
    ${buttons.map(([label], i) => `<button type="button" class="btn${i ? " btn--ghost" : ""}" data-do="${i}">${label}</button>`).join("")}
    ${remove.map(([label], i) => `<button type="button" class="team-link plan-delete" data-remove="${i}">${label}</button>`).join("")}`, { back });
  const typeEl = document.getElementById("ps-type"), box = document.getElementById("ps-workout-box");
  const showBox = () => { box.hidden = typeEl.value !== "gym"; };
  showBox();
  typeEl.addEventListener("change", showBox);
  const flip = document.getElementById("ps-optional");
  flip.addEventListener("click", () => {
    optional = !optional;
    flip.setAttribute("aria-checked", String(optional));
    flip.querySelector(".toggle").setAttribute("aria-checked", String(optional));
  });
  planSaves("[data-do]", async (b) => {
    if (!validateFields([{ id: "ps-name", rule: { required: true, label: "Name" } }])) return;
    const chosen = typeEl.value === "gym" ? document.getElementById("ps-workout")?.value : "";
    const match = chosen && chosen !== "keep" ? matches.find(m => m.id === chosen) : null;
    if (match) workout = { type: match.type, sets: copySetsForRepeat(match.sets) };
    else if (chosen !== "keep") workout = null;
    await buttons[Number(b.dataset.do)][1]({ name: planVal("ps-name"), type: typeEl.value, detail: planVal("ps-detail") || null, optional, workout });
  });
  planSaves("[data-remove]", (b) => remove[Number(b.dataset.remove)][1]());
}

// The same session in later weeks: not carried-over copies, nor any done or skipped.
const planLater = (s) => planState.sessions.filter(x => x.plan_id === s.plan_id && x.series === s.series && x.week > s.week && !x.carried_from && planTodo(x));

function planEditSaved(s, back) {
  const later = s.carried_from ? [] : planLater(s);
  const save = (rows) => async (fields) => { if (await planPut(rows().map(r => ({ ...r, ...fields })))) { planState.syncedFor = null; back(); } };
  const drop = (rows, after) => async () => { if (confirm(`Remove ${s.name} from ${rows.length === 1 ? "this week" : `these ${rows.length} weeks`}?`) && await planDrop(rows.map(r => r.id))) after(); };
  const plan = planState.plans.find(p => p.id === s.plan_id);
  const gone = () => planWeekScreen(plan, s.week);
  planEditScreen(s, {
    back,
    note: later.some(x => x.detail !== s.detail) ? "Later weeks have their own details. Saving for later weeks too replaces them with these." : "",
    buttons: [[later.length ? "Save for this week" : "Save", save(() => [s])], ...(later.length ? [["Save for this and later weeks", save(() => [s, ...later])]] : [])],
    remove: [["Remove from this week", drop([s], gone)], ...(later.length ? [["Remove from this and later weeks", drop([s, ...later], gone)]] : [])]
  });
}

// --- The whole plan, a week, a session ------------------------------------------------------------------

function planShownPhases(plan) {
  let from = 1;
  const phases = (Array.isArray(plan.phases) ? plan.phases : []).map(p => { const x = { ...p, from }; from += p.weeks; return x; });
  // Your own plans have none: show them in fours so a long one still reads.
  return phases.length ? phases : Array.from({ length: Math.ceil(plan.weeks / 4) }, (_, i) => ({ name: `Weeks ${i * 4 + 1} to ${Math.min(plan.weeks, i * 4 + 4)}`, note: "", from: i * 4 + 1, weeks: Math.min(4, plan.weeks - i * 4) }));
}

function planOverviewScreen(plan) {
  const now = planWeekNow(plan);
  const gone = planCount(planState.sessions.filter(s => s.plan_id === plan.id && (s.week < now || (s.week === now && planDone(s)))));
  planDraw(`
    ${planHead(escapeHtml(plan.name), `${plan.weeks} weeks, ${shortDate(plan.start_date)} to ${shortDate(addDaysIso(planWeekStart(plan, plan.weeks), 6))}. Tap one to see or change it.`)}
    ${now > 1 || gone.done ? `<div class="stat-grid">${statTile("Sessions done", gone.done, `of ${gone.of} so far`)}${statTile("Optional ones", gone.extra, "on top")}</div>` : ""}
    ${planShownPhases(plan).map(p => `
      <section class="card">
        <div class="card-head"><h3 class="card-title">${escapeHtml(p.name)}</h3><span class="insight-note">${shortDate(planWeekStart(plan, p.from))} to ${shortDate(addDaysIso(planWeekStart(plan, p.from + p.weeks - 1), 6))}</span></div>
        ${p.note ? `<p class="insight-note">${escapeHtml(p.note)}</p>` : ""}
        <div class="plan-chips">${Array.from({ length: p.weeks }, (_, i) => {
          const week = p.from + i, c = planCount(planSessionsIn(plan, week));
          const says = week <= now ? `${c.done}/${c.of}` : c.of;
          return `<button type="button" class="plan-chip" data-week="${week}" data-at="${week < now ? "past" : week === now ? "now" : "next"}" aria-label="Week ${week}, ${week <= now ? `${c.done} of ${c.of} done` : `${c.of} planned`}"><b>${week}</b><span>${says}</span></button>`;
        }).join("")}</div>
      </section>`).join("")}
    ${planWCardHtml(plan)}
    ${planState.moving && now <= plan.weeks ? `<button type="button" class="btn btn--ghost" data-move>Change the start date</button>` : ""}
    ${planState.sharing ? `<button type="button" class="btn btn--ghost" data-share>Share this plan</button>` : ""}
    <button type="button" class="team-link plan-delete" data-end>End this plan</button>`);
  const again = () => planOverviewScreen(plan);
  planOn("[data-weight]", (b) => planWScreen(plan, b.dataset.weight, again));
  planSaves("[data-w-fill]", async () => { if (await planWFill(plan)) again(); });
  planOn("[data-week]", (b) => planWeekScreen(plan, Number(b.dataset.week)));
  planOn("[data-move]", () => planMScreen(plan, again));
  planOn("[data-share]", () => planSShareScreen(plan, again));
  planSaves("[data-end]", () => planEnd(plan));
}

function planWeekScreen(plan, week) {
  const list = planSessionsIn(plan, week);
  const c = planCount(list);
  planDraw(`
    ${planHead(`Week ${week}`, `${planWeekDates(plan, week)} · ${c.done} of ${c.of} done${c.extra ? `, plus ${c.extra} optional` : ""}`)}
    ${list.length ? `<div class="card plan-week"><ul class="plan-list">${list.map(planRowHtml).join("")}</ul></div>` : `<p class="gym-sub">Nothing planned this week.</p>`}
    ${planCIn(plan, week).length ? `<div class="card plan-week">${planCWeekHtml(plan, week)}</div>` : ""}
    <button type="button" class="btn btn--ghost" data-add>Add a session</button>`, { back: () => planOverviewScreen(plan) });
  const again = () => planWeekScreen(plan, week);
  planOn("[data-plan-session]", (b) => planSessionScreen(b.dataset.planSession, again));
  planOn("[data-checkin]", (b) => planCOpen(plan, b.dataset.checkin, again));
  planOn("[data-add]", () => {
    const add = (weeks) => async (fields) => {
      const series = crypto.randomUUID();
      const position = Math.max(0, ...planState.sessions.filter(s => s.plan_id === plan.id).map(s => s.position)) + 1;
      if (await planPut(weeks.map(w => ({ ...fields, id: crypto.randomUUID(), user_id: planState.userId, plan_id: plan.id, series, week: w, position })))) { planState.syncedFor = null; again(); }
    };
    const rest = Array.from({ length: plan.weeks - week + 1 }, (_, i) => week + i);
    planEditScreen(null, { back: again, buttons: [["Add to this week", add([week])], ...(rest.length > 1 ? [["Add to this and later weeks", add(rest)]] : [])] });
  });
}

// back: where Back goes, or null when it was opened from the tab.
function planSessionScreen(id, back) {
  const s = planState.sessions.find(x => x.id === id);
  if (!s) { if (back) back(); else planClose(); return; }
  const plan = planState.plans.find(p => p.id === s.plan_id);
  const type = planType(s.type);
  const again = () => planSessionScreen(id, back);
  const linked = s.match_id && matches.find(m => m.id === s.match_id);
  const used = new Set(planState.sessions.filter(x => x.match_id && x.type === s.type).map(x => x.match_id));
  // Something logged that week that could be this one, if it was matched wrongly.
  const others = matches.filter(m => type.counts(m) && !used.has(m.id) && planWeekOf(plan, m.date) === s.week).sort((a, b) => a.date.localeCompare(b.date));
  planDraw(`
    <div><p class="eyebrow">${type.name} · Week ${s.week}${s.optional ? " · Optional" : ""}</p>${planHead(escapeHtml(s.name), s.detail ? escapeHtml(s.detail) : "")}</div>
    ${planEPaceNote(s, plan) ? `<p class="gym-sub">${planEPaceNote(s, plan)}</p>` : ""}
    ${planWListHtml(s, plan)}
    ${planDone(s) ? `
      <div class="card plan-done"><span class="gym-tick" data-on="true" aria-hidden="true"></span><p>${linked ? `Ticked off by ${escapeHtml(activityTitle(linked) || sportNames[linked.sport])}, ${escapeHtml(planWhen(linked.date))}` : "You ticked this off yourself"}</p></div>
      <button type="button" class="btn btn--ghost" data-undo>${linked ? "That wasn't this session" : "Undo"}</button>` : `
      ${s.skipped ? `<p class="gym-sub">${planSessionMeta(s)}.</p>` : ""}
      <button type="button" class="btn" data-start>Start</button>
      <button type="button" class="btn btn--ghost" data-tick>I've already done it</button>
      ${s.skipped ? `<button type="button" class="btn btn--ghost" data-unskip>Put it back</button>` : ""}`}
    ${!planDone(s) && others.length ? `
      <p class="label gym-part">Or it was one of these</p>
      <div class="card gym-list">${others.map(m => gymEntryRowHtml(`data-link="${m.id}"`, activityTitle(m) || sportNames[m.sport], friendlyDate(m.date))).join("")}</div>` : ""}
    ${s.type === "gym" && !planDone(s) ? `<button type="button" class="btn btn--ghost" data-exercises>${s.workout ? "Change exercises" : "Add exercises"}</button>` : ""}
    <button type="button" class="team-link plan-delete" data-edit>Edit session</button>`, { sport: type.colour, back });
  // An activity set loose here may be a different session's, so look again.
  const put = (change) => async () => { if (await planPut([{ ...s, ...change }])) { planState.syncedFor = null; again(); } };
  planOn("[data-edit]", () => planEditSaved(s, again));
  planOn("[data-exercises]", () => planWEditScreen(s, plan, again));
  planOn("[data-weight]", (b) => planWScreen(plan, b.dataset.weight, again));
  planOn("[data-start]", () => planStart(s));
  planSaves("[data-tick]", put({ done_manual: true, skipped: false }));
  planSaves("[data-unskip]", put({ skipped: false }));
  planSaves("[data-undo]", put({ done_manual: false, match_id: null, unlinked: s.match_id ? [...new Set([...(s.unlinked || []), s.match_id])] : s.unlinked || [] }));
  planSaves("[data-link]", (b) => put({ match_id: b.dataset.link, skipped: false, unlinked: (s.unlinked || []).filter(x => x !== b.dataset.link) })());
}

// Opens the log form for a session, filled in where it can be. Saving it ticks
// the session off through planSync, which looks for this note first.
function planStart(s) {
  const sport = planType(s.type).colour;
  if (s.type === "gym" && s.workout?.sets?.length && localStorage.getItem("inProgressGymSession")
    && !confirm("You already have a gym session in progress. Replace it with this one?")) return;
  try { localStorage.setItem(PLAN_STARTED_KEY, JSON.stringify({ id: s.id, at: new Date(Date.now() - 120000).toISOString() })); // the phone's clock may be a little fast
  } catch (_) { /* then it's matched by type */ }
  closeEntryScreen();
  setView(sport);
  if (s.type === "gym" && s.workout?.sets?.length) {
    openScreen("Log a session");
    gymSession = { type: s.workout.type, name: s.name, sets: planWSets(s).map(x => ({ ...x, todo: true })), tips: planWTips(s), repeatedFrom: null, entry: null };
    gymEntrySave();
    renderGymSets();
  } else if (s.type === "core") {
    openScreen("Log a session");
    form.dataset.sport = "gym";
    gymQuickStart("core");
  } else {
    openSportForm(sport);
    const name = document.getElementById("cd-name");
    if (name) name.value = s.name;
  }
}

// --- What was left over ------------------------------------------------------------------------------------

function planReviewScreen(plan) {
  const list = planLeftOver(plan);
  const now = planWeekNow(plan);
  const choice = new Map(list.map(s => [s.id, s.week === now - 1 ? "carry" : "skip"]));
  const draw = () => {
    const carried = [...choice.values()].filter(v => v === "carry").length;
    const next = planCount(planSessionsIn(plan, now)).of + carried;
    planDraw(`
      ${planHead(list.length === 1 ? "One session left over" : `${list.length} sessions left over`, "Carry over puts it in this week's list.")}
      ${list.map(s => `
        <section class="card plan-left">
          <p class="eyebrow" data-sport="${planType(s.type).colour}">${planType(s.type).name} · Week ${s.week}</p>
          <h3 class="card-title">${escapeHtml(s.name)}</h3>
          <div class="gym-kind goals-tabs" role="group" aria-label="${escapeHtml(s.name)}">
            <button type="button" data-choose="${s.id}:carry" aria-pressed="${choice.get(s.id) === "carry"}">Carry over</button>
            <button type="button" data-choose="${s.id}:skip" aria-pressed="${choice.get(s.id) === "skip"}">Skip it</button></div>
        </section>`).join("")}
      <p class="gym-sub" role="status">This week would have ${next} session${next === 1 ? "" : "s"}.</p>
      <button type="button" class="btn" data-save>Save</button>`);
    planOn("[data-choose]", (b) => { const [id, v] = b.dataset.choose.split(":"); choice.set(id, v); const y = window.scrollY; draw(); window.scrollTo(0, y); });
    planSaves("[data-save]", async () => {
      // The old row and its copy go together, so neither can be lost or doubled.
      const rows = list.flatMap(s => [{ ...s, skipped: true }, ...(choice.get(s.id) === "carry"
        ? [{ ...s, id: crypto.randomUUID(), week: now, carried_from: s.week, position: s.position + 100, skipped: false, unlinked: [] }] : [])]);
      if (await planPut(rows)) { planState.syncedFor = null; planClose(); }
    });
  };
  draw();
}
