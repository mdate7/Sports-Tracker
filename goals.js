// Goals: how many activities you want to do each month and each year, overall
// and by type. The Goals tab shows how you're getting on, and "Set your goals"
// changes them.
//
// A goal is one number, kept in `activity_goals` (one row per person, period
// and type) and the same every month or year until it's changed. Progress is
// never stored: it's counted from `matches` each time, the way Stats
// counts everything else, so editing or deleting an activity puts it right.
//
// Types are the sports, with gym split in two:
//   gym   a proper gym session
//   core  a core or stretch, by itself or done as part of a gym session
// So a gym session with core in it counts towards both, but is still one
// activity in the overall goal.
//
// Loads after insights.js, whose helpers it uses. Prefixed `goals`.

const GOALS_TYPES = SPORTS.flatMap(s => s.id !== "gym"
  ? [{ id: s.id, name: s.name, colour: s.id, counts: (m) => m.sport === s.id }]
  : [
    { id: "gym", name: "Gym", colour: "gym", counts: (m) => m.sport === "gym" && !gymQuickOnly(m.sets) },
    { id: "core", name: "Core & stretch", colour: "gym", counts: (m) => m.sport === "gym" && (m.sets || []).some(s => isGymQuick(s.block)) }
  ]);
const GOALS_ALL = { id: "all", name: "All activities", counts: () => true };

// by: how far one tap moves the number. A year's goal can also be typed.
const GOALS_PERIODS = {
  month: { every: "month", by: 1, max: 200 },
  year: { every: "year", by: 5, max: 2000 }
};

// targets: { month: { all: 20, gym: 8 }, year: {} }. Null until loaded.
const goalsState = { userId: null, targets: null, loading: null, failed: false };
const GOALS_PERIOD_KEY = "goalsPeriod"; // which side of the card was last open

// --- Loading and saving ------------------------------------------------------------

async function goalsLoad() {
  const userId = await ensureSignedIn();
  if (!userId || goalsState.userId === userId) return false;
  const { data, error } = await supabaseClient.from("activity_goals").select("*").eq("user_id", userId);
  if (error) { console.error("Failed to load your goals:", error); goalsState.failed = true; return false; }
  const targets = { month: {}, year: {} };
  (data || []).forEach(r => { if (targets[r.period] && r.target > 0) targets[r.period][r.type] = r.target; });
  Object.assign(goalsState, { userId, targets });
  return true;
}

// Loads once per person, then redraws the tab if that's still what's showing.
// A failure waits for "Try again" rather than looping.
function goalsEnsure() {
  if (goalsState.loading || goalsState.failed) return;
  const redraw = () => { if (currentMode === "goals" && !navEntryScreenOpen()) goalsRender(); };
  goalsState.loading = goalsLoad()
    .catch(err => { console.error("Loading your goals threw:", err); goalsState.failed = true; return false; })
    .then(loaded => { goalsState.loading = null; if (loaded || goalsState.failed) redraw(); });
}

// Saves every number on the screen in one go, so they can't half-save. No goal
// is saved as 0.
async function goalsSave(targets) {
  const userId = await ensureSignedIn();
  if (!userId) return false;
  const rows = Object.keys(GOALS_PERIODS).flatMap(period => [GOALS_ALL, ...GOALS_TYPES]
    .filter(t => (targets[period][t.id] || 0) !== (goalsState.targets[period][t.id] || 0))
    .map(t => ({ user_id: userId, period, type: t.id, target: targets[period][t.id] || 0 })));
  if (rows.length) {
    const { error } = await supabaseClient.from("activity_goals").upsert(rows, { onConflict: "user_id,period,type" });
    if (error) { console.error("Failed to save your goals:", error); return false; }
  }
  goalsState.targets = targets;
  return true;
}

// --- Counting ----------------------------------------------------------------------

// This month or year, how far through it today is, and the one before.
function goalsPeriodNow(period) {
  const today = todayISODate();
  const d = parseIso(today);
  const y = d.getFullYear(), m = d.getMonth();
  const month = period === "month";
  const first = month ? new Date(y, m, 1) : new Date(y, 0, 1);
  const next = month ? new Date(y, m + 1, 1) : new Date(y + 1, 0, 1);
  const before = month ? new Date(y, m - 1, 1) : new Date(y - 1, 0, 1);
  const days = (a, b) => Math.round((b - a) / 86400000); // rounded: clocks change
  const length = month ? 7 : 4; // "2026-12" or "2026"
  return {
    name: month ? d.toLocaleDateString("en-GB", { month: "long" }) : String(y),
    full: month ? d.toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : String(y),
    key: today.slice(0, length),
    beforeKey: isoDate(before).slice(0, length),
    beforeName: month ? before.toLocaleDateString("en-GB", { month: "long" }) : String(y - 1),
    gone: (days(first, d) + 1) / days(first, next),
    left: days(d, next) - 1
  };
}

const goalsCount = (all, type, key) => all.filter(m => m.date.startsWith(key) && type.counts(m)).length;

// How one goal is going. Behind only counts whole activities, so a goal of
// two a month doesn't nag on the 2nd.
function goalsProgress(done, target, gone) {
  const behind = Math.floor(target * gone) - done;
  return {
    done, target,
    width: Math.min(100, Math.round(100 * done / target)),
    status: done >= target ? "Done ✓" : behind > 0 ? `${behind} behind` : "On track"
  };
}

// --- The Goals tab -------------------------------------------------------------------

function goalsRender() {
  viewLabel.textContent = "Goals";
  viewTitle.textContent = "Your goals";
  const all = insightsActivities();
  matchList.innerHTML = sharePInboxHtml() + planTabHtml() + goalsCardHtml(all);
  goalsWireCard(all);
  planWireTab();
}

function goalsPeriodShown() {
  const has = (p) => Object.keys(goalsState.targets[p]).length > 0;
  let saved = null;
  try { saved = localStorage.getItem(GOALS_PERIOD_KEY); } catch (_) { /* storage blocked */ }
  return GOALS_PERIODS[saved] ? saved : !has("month") && has("year") ? "year" : "month";
}

// Named for the month and year they're about ("December", "2026").
const goalsTabsHtml = (shown) => `
  <div class="gym-kind goals-tabs" role="group" aria-label="Month or year">
    ${Object.keys(GOALS_PERIODS).map(id => `<button type="button" data-goals-period="${id}" aria-pressed="${id === shown}">${goalsPeriodNow(id).name}</button>`).join("")}
  </div>`;

const goalsBarHtml = (p, gone, colour) => `
  <div class="goals-bar" aria-hidden="true" style="--done:${p.width}%;--today:${(gone * 100).toFixed(1)}%;${colour ? `--bar:var(--chart-${colour})` : ""}"><i></i></div>`;

function goalsCardHtml(all) {
  goalsEnsure();
  const { targets, userId } = goalsState;
  // Not loaded yet, or still the last person's on a shared phone.
  if (!targets || (userProfile && userProfile.id !== userId)) {
    return goalsState.failed ? `
      <section class="card goals">
        <p class="insight-note">Your goals didn't load. Check your signal and try again.</p>
        <button type="button" class="btn btn--ghost" data-goals-retry>Try again</button>
      </section>` : `<p class="empty-state">Loading…</p>`;
  }

  if (!Object.values(targets).some(t => Object.keys(t).length)) {
    return `
      <section class="card goals">
        <h2 class="card-title">Set a goal</h2>
        <p class="insight-note">Choose how many activities you want to do each month or year, overall or by type.</p>
        <button type="button" class="btn" data-goals-edit>Set a goal</button>
      </section>`;
  }

  const period = goalsPeriodShown();
  const now = goalsPeriodNow(period);
  const progress = (type) => goalsProgress(goalsCount(all, type, now.key), targets[period][type.id], now.gone);
  const types = GOALS_TYPES.filter(t => targets[period][t.id]);
  const overall = targets[period].all ? progress(GOALS_ALL) : null;
  const toGo = overall ? Math.max(0, overall.target - overall.done) : 0;
  const daysLeft = now.left ? `${now.left} day${now.left === 1 ? "" : "s"} left in ${now.name}` : `Last day of ${now.name}`;
  return `
    <section class="card goals">
      <div class="card-head">
        <h2 class="card-title">How often you train</h2>
        <button type="button" class="team-link goals-edit" data-goals-edit>Edit</button>
      </div>
      ${goalsTabsHtml(period)}
      ${overall ? `
        <div class="goals-line goals-line--all">
          <span class="goals-line__big num">${overall.done}</span>
          <span class="goals-line__of">of ${overall.target} activities</span>
          <span class="goals-line__status">${overall.status}</span>
        </div>
        ${goalsBarHtml(overall, now.gone)}` : ""}
      ${overall || types.length
        ? `<p class="insight-note">${toGo ? `${toGo} to go · ` : ""}${daysLeft}. Line marks today's pace.</p>`
        : `<p class="insight-note">No goals for ${now.full} yet. Tap Edit to set some.</p>`}
      ${types.map(t => {
        const p = progress(t);
        return `
          <div class="goals-row">
            <div class="goals-line">
              <span class="goals-line__name">${t.name}</span>
              <span class="goals-line__of">${p.status}</span>
              <span class="num"><b>${p.done}</b> of ${p.target}</span>
            </div>
            ${goalsBarHtml(p, now.gone, t.colour)}
          </div>`;
      }).join("")}
    </section>`;
}

// Called after the tab is drawn. The card's elements are new each time.
function goalsWireCard(all) {
  matchList.querySelector("[data-goals-edit]")?.addEventListener("click", () => goalsOpen(all));
  matchList.querySelector("[data-goals-retry]")?.addEventListener("click", () => { goalsState.failed = false; goalsRender(); });
  matchList.querySelectorAll(".goals [data-goals-period]").forEach(btn => btn.addEventListener("click", () => {
    const period = btn.dataset.goalsPeriod;
    try { localStorage.setItem(GOALS_PERIOD_KEY, period); } catch (_) { /* storage blocked */ }
    goalsRender();
    matchList.querySelector(`.goals [data-goals-period="${period}"]`)?.focus();
  }));
}

// --- Setting them ----------------------------------------------------------------------

function goalsOpen(all) {
  const draft = { month: { ...goalsState.targets.month }, year: { ...goalsState.targets.year } };
  openScreen("Goals");
  goalsScreen(all, draft, goalsPeriodShown(), false);
  window.scrollTo(0, 0);
}

function goalsScreen(all, draft, period, showAll) {
  const p = GOALS_PERIODS[period];
  const now = goalsPeriodNow(period);
  // What you do or have a goal for; the rest are a tap away.
  const year = todayISODate().slice(0, 4);
  const mine = GOALS_TYPES.filter(t => showAll || draft.month[t.id] || draft.year[t.id]
    || favouriteSports().includes(t.id === "core" ? "gym" : t.id) || goalsCount(all, t, year) || goalsCount(all, t, String(year - 1)));
  const row = (t) => `
    <div class="gym-number gym-number--small" data-goals-type="${t.id}">
      <span class="gym-number__name">${t.name}<small>${goalsCount(all, t, now.beforeKey)} in ${now.beforeName}</small></span>
      <button type="button" data-by="-1" aria-label="Lower the ${t.name} goal">−</button>
      <div class="gym-number__value"><input class="num" type="number" inputmode="numeric" autocomplete="off" min="0" max="${p.max}" value="${draft[period][t.id] || ""}" placeholder="–" aria-label="${t.name} goal for ${now.full}"></div>
      <button type="button" data-by="1" aria-label="Raise the ${t.name} goal">+</button>
    </div>`;
  delete form.dataset.sport; // a gym screen may have left its colour behind
  form.innerHTML = `
    <div>
      <h2 class="gym-heading">Goals for ${now.full}</h2>
      <p class="gym-sub">They carry on every ${p.every} after that until you change them. Leave any blank for no goal.</p>
    </div>
    ${goalsTabsHtml(period)}
    <div class="card goals-set">${row(GOALS_ALL)}</div>
    <p class="label gym-part">By type</p>
    <div class="card goals-set">${mine.map(row).join("")}</div>
    ${mine.some(t => t.id === "core") ? `<p class="gym-sub">A gym session with core or stretch in it counts towards both, and once overall.</p>` : ""}
    ${mine.length < GOALS_TYPES.length ? `<button type="button" class="team-link goals-more" id="goals-more">Add another sport</button>` : ""}
    <p class="field-error" id="goals-error" role="alert" hidden></p>
    <button type="button" class="btn" id="goals-save">Save goals</button>`;

  form.querySelectorAll("[data-goals-type]").forEach(el => {
    const input = el.querySelector("input");
    const set = (v) => {
      const n = Math.min(p.max, Math.max(0, Math.round(Number(v) || 0)));
      if (n) draft[period][el.dataset.goalsType] = n; else delete draft[period][el.dataset.goalsType];
      return n || "";
    };
    el.querySelectorAll("[data-by]").forEach(btn => btn.addEventListener("click", () => {
      input.value = set((Number(input.value) || 0) + p.by * Number(btn.dataset.by));
    }));
    input.addEventListener("focus", () => input.select());
    input.addEventListener("input", () => set(input.value));
    input.addEventListener("blur", () => { input.value = set(input.value); });
    input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); input.blur(); } });
  });
  form.querySelectorAll("[data-goals-period]").forEach(btn => btn.addEventListener("click", () => goalsScreen(all, draft, btn.dataset.goalsPeriod, showAll)));
  document.getElementById("goals-more")?.addEventListener("click", () => goalsScreen(all, draft, period, true));
  document.getElementById("goals-save").addEventListener("click", async (event) => {
    const button = event.currentTarget; // a second tap would save twice
    const error = document.getElementById("goals-error");
    button.disabled = true;
    error.hidden = true;
    const saved = await goalsSave(draft).catch(err => { console.error("Saving your goals threw:", err); return false; });
    if (!button.isConnected) return; // left the screen while it was saving
    if (!saved) {
      button.disabled = false;
      error.textContent = "Your goals didn't save. Check your signal and try again.";
      error.hidden = false;
      return;
    }
    try { localStorage.setItem(GOALS_PERIOD_KEY, period); } catch (_) { /* storage blocked */ }
    closeEntryScreen();
    renderView();
    window.scrollTo(0, 0);
  });
}
