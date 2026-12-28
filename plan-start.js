// Changing the start date of a plan that already exists. Loads after
// plan-share.js. Functions prefixed `planM` (move).
//
// Weeks run Monday to Sunday, so a plan starts on the Monday of whichever day
// is picked. What moves depends on what the plan is for (planMWork):
//   the event is in the plan   the event's week can't move, so weeks come off
//                              the front or go on it, and every other session
//                              stays in its own calendar week
//   otherwise                  the whole plan moves, same weeks, new dates
//
// It's saved by move_plan() in one go (20261228120000_move_plan.sql), and
// hidden until that exists (planState.moving).

const planMDay = (iso) => parseIso(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const planMWeeks = (n) => `${n} week${n === 1 ? "" : "s"}`;

// Why a plan can't start in this week, or "". Used when making a plan too.
function planMBad(start, weeks, goal) {
  if (goal?.event_date && start > goal.event_date) return "That's after your event. Pick an earlier date.";
  if (addDaysIso(start, 7 * weeks) <= todayISODate()) return "The plan would already be over. Pick a later date.";
  return "";
}

// Everything that changes if `plan` starts in the week of `iso`:
//   { bad } or { same } or { change, rows, drop, says, asks }
function planMWork(plan, iso) {
  const start = weekStartIso(iso), by = Math.round(planDays(plan.start_date, start) / 7); // weeks later
  if (!by) return { same: true };
  const goal = planState.goals.find(g => g.id === plan.goal_id);
  const eventWeek = goal?.event_date ? planWeekOf(plan, goal.event_date) : 0;
  const fixed = eventWeek >= 1 && eventWeek <= plan.weeks;
  const weeks = fixed ? plan.weeks - by : plan.weeks;
  const bad = planMBad(start, weeks, goal);
  if (bad) return { bad };
  if (weeks > 52) return { bad: "A plan can be up to 52 weeks. Pick a later date." };
  const mine = planState.sessions.filter(s => s.plan_id === plan.id);
  const change = { start_date: start, weeks, phases: plan.phases || [], weights: plan.weights || [], checkins: plan.checkins || [] };
  const out = fixed ? planMTrim(plan, mine, by, change) : planMShift(plan, mine, start, change);
  const gone = planWeekOf({ start_date: start }, todayISODate()) - 1;
  return { ...out, change, says: [`${start < todayISODate() ? "Started" : "Starts"} on ${planMDay(start)}.`, ...out.says,
    gone > 0 ? `${gone === 1 ? "One week has" : `${gone} weeks have`} already gone by, so you'll be asked about anything in ${gone === 1 ? "it" : "them"} you haven't done.` : ""].filter(Boolean) };
}

// The end stays put. `by` weeks come off the front, or -by go on it.
function planMTrim(plan, mine, by, change) {
  const keep = mine.filter(s => s.week > by), drop = mine.filter(s => s.week <= by);
  const rows = keep.map(s => ({ ...s, week: s.week - by, carried_from: s.carried_from > by ? s.carried_from - by : null }));
  const now = planWeekNow(plan);
  if (by > 0) {
    let cut = by;
    change.phases = change.phases.map(p => { const n = Math.min(cut, p.weeks); cut -= n; return { ...p, weeks: p.weeks - n }; }).filter(p => p.weeks);
    // A weight that has already built up carries on from there.
    const at = Math.min(by + 1, Math.max(1, now));
    change.weights = change.weights.map(w => ({ ...w, from: Math.max(1, w.from - by), start: w.from <= by ? planWWalk(plan, w)[at]?.full ?? w.start : w.start }));
    // Due in a week that's gone: on to its next turn.
    change.checkins = change.checkins.map(c => { let from = c.from - by; while (from < 1) from += Math.max(1, c.every); return { ...c, from }; });
    const done = drop.filter(planDone).length;
    const text = `${by === 1 ? "The first week comes" : `The first ${by} weeks come`} off, so it runs for ${planMWeeks(change.weeks)}. The weeks up to your event stay as they are.`;
    return { rows, drop: drop.map(s => s.id), says: [text, done ? `That includes ${done === 1 ? "a session" : `${done} sessions`} you've done. What you logged stays in your feed.` : ""],
      asks: `Take ${by === 1 ? "the first week" : `the first ${by} weeks`} off this plan? Moving it back later won't bring back what was in ${by === 1 ? "it" : "them"}.` };
  }
  const more = -by;
  if (change.phases.length) change.phases = change.phases.map((p, i) => (i ? p : { ...p, weeks: p.weeks + more }));
  // From the very start means from the new start: more weeks to build up in.
  change.weights = change.weights.map(w => ({ ...w, from: w.from > 1 ? w.from + more : 1 }));
  change.checkins = change.checkins.map(c => ({ ...c, from: c.from + more }));
  // A plan of one week is only the event, which isn't something to repeat.
  const first = plan.weeks > 1 ? mine.filter(s => s.week === 1 && !s.carried_from) : [];
  for (let week = 1; week <= more; week++) {
    rows.push(...first.map(s => ({ ...s, id: crypto.randomUUID(), week, match_id: null, done_manual: false, skipped: false, carried_from: null, unlinked: [] })));
  }
  return { rows, drop: [], says: [`${planMWeeks(more).replace(/^1 week$/, "One week")} ${more === 1 ? "goes" : "go"} on the front, ${first.length ? "copied from your first week" : "with nothing in yet"}, so it runs for ${planMWeeks(change.weeks)}. Everything else stays as it is.`], asks: "" };
}

// Every week moves. What was ticked, skipped or carried over in weeks that no
// longer hold it goes back to how it was planned.
function planMShift(plan, mine, start, change) {
  const next = { ...plan, ...change }, was = planWeekNow(plan), now = planWeekNow(next);
  const again = (week) => week <= was && week > now; // begun before, not begun now
  const reopened = (week) => week < was && week >= now; // over before, not over now
  const dates = new Map(matches.map(m => [m.id, m.date]));
  let rows = mine.map(s => {
    const r = { ...s };
    if (r.match_id && (!dates.has(r.match_id) || planWeekOf(next, dates.get(r.match_id)) !== r.week)) r.match_id = null;
    if (again(r.week)) r.done_manual = false;
    return r;
  });
  const copies = rows.filter(s => s.carried_from && reopened(s.carried_from));
  const drop = new Set(copies.filter(s => !planDone(s)).map(s => s.id));
  rows = rows.filter(s => !drop.has(s.id)).map(s => (s.skipped && reopened(s.week)
    && !copies.some(c => !drop.has(c.id) && c.series === s.series && c.carried_from === s.week) ? { ...s, skipped: false } : s));
  const before = new Map(mine.map(s => [s.id, s])), undone = rows.filter(s => planDone(before.get(s.id)) && !planDone(s)).length;
  const goal = planState.goals.find(g => g.id === plan.goal_id), end = addDaysIso(start, 7 * plan.weeks - 1);
  return { rows, drop: [...drop], says: [`Every week moves with it, so it ends on ${planMDay(end)}.`,
    goal?.event_date && goal.event_date > end ? `That's before ${escapeHtml(goal.name)}, on ${planMDay(goal.event_date)}.` : "",
    undone ? `${undone === 1 ? "One session you've done is" : `${undone} sessions you've done are`} unticked, unless what you logged fits the new weeks. Your activities stay in your feed.` : ""], asks: "" };
}

function planMScreen(plan, back) {
  planDraw(`
    ${planHead("Change the start date", `${escapeHtml(plan.name)} ${plan.start_date < todayISODate() ? "started" : "starts"} on ${planMDay(plan.start_date)}.`)}
    ${planField("pm-date", "New start date", `<input type="date" id="pm-date" value="${plan.start_date}">`)}
    <p class="gym-sub" role="status" data-says></p>
    <button type="button" class="btn" data-save>Save</button>`, { back });
  const el = document.getElementById("pm-date"), says = form.querySelector("[data-says]"), save = form.querySelector("[data-save]");
  const show = () => {
    const w = el.value ? planMWork(plan, el.value) : { bad: "Pick a date." };
    showFieldError(el, w.bad || "");
    says.innerHTML = w.bad ? "" : w.same ? "Plans start on a Monday. Pick any day and it starts that week." : w.says.join(" ");
    save.disabled = !w.change;
    return w;
  };
  show();
  el.addEventListener("input", show);
  planSaves("[data-save]", async () => {
    const w = show();
    if (!w.change || (w.asks && !confirm(w.asks))) return;
    if (await planMSave(plan, w)) back();
  });
}

async function planMSave(plan, { change, rows, drop }) {
  const { error } = await supabaseClient.rpc("move_plan", { p_plan: plan.id, p_from: plan.start_date, p_change: change, p_sessions: rows, p_drop: drop });
  if (error) return planFailed("change the start date", error);
  Object.assign(plan, change);
  planState.sessions = [...planState.sessions.filter(s => s.plan_id !== plan.id), ...rows];
  planState.syncedFor = null; // what's logged may fit different sessions now
  return true;
}
