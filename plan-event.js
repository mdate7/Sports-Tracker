// What an event involves: a Hyrox's eight stations with estimated times, or
// the pace a run's target takes. Opened from the goal's card. Loads after
// plan-checkins.js. Functions prefixed `planE`.
//
// training_goals.event is null (guess from the name) or one of
//   { kind: "hyrox", division, pace, times: { ski: 240, … } }
//       pace (seconds per km) and times (seconds) are only the ones you've
//       changed; the rest are typical for the division
//   { kind: "run", metres, seconds }
//   { kind: "other" }

// Typical times are medians, in seconds, from athlete.tools/hyrox/benchmarks
// (season 8, read on 27 Dec 2026): the eight stations in order, all the
// running, and moving between (the "Roxzone"). Weights are 2026/27's, sleds
// included. Medians of parts don't add up exactly to the median finish.
const PLAN_E_LIGHT = [102, 78, 16, 10, 4], PLAN_E_MID = [152, 103, 24, 20, 6], PLAN_E_HEAVY = [202, 153, 32, 30, 9];
const PLAN_E_DIVISIONS = {
  "doubles-mixed": { name: "Mixed doubles", pair: true, kg: PLAN_E_MID, times: [262, 134, 240, 216, 288, 110, 243, 278], run: 2720, rox: 435 },
  "doubles-men": { name: "Men's doubles", pair: true, kg: PLAN_E_MID, times: [245, 112, 202, 193, 272, 100, 216, 267], run: 2509, rox: 406 },
  "doubles-women": { name: "Women's doubles", pair: true, kg: PLAN_E_LIGHT, times: [290, 113, 254, 258, 313, 113, 227, 266], run: 2938, rox: 471 },
  men: { name: "Men's singles", kg: PLAN_E_MID, times: [275, 187, 299, 336, 294, 131, 320, 431], run: 2477, rox: 447 },
  women: { name: "Women's singles", kg: PLAN_E_LIGHT, times: [318, 176, 348, 405, 332, 139, 314, 411], run: 2790, rox: 485 },
  "men-pro": { name: "Men's Pro singles", kg: PLAN_E_HEAVY, times: [258, 232, 344, 263, 275, 131, 302, 412], run: 2190, rox: 375 },
  "women-pro": { name: "Women's Pro singles", kg: PLAN_E_MID, times: [294, 240, 348, 313, 307, 156, 310, 381], run: 2401, rox: 398 }
};
// kg: where its weight is in a division's list. ex: its name in the template.
const PLAN_E_STATIONS = [
  { id: "ski", name: "SkiErg", what: "1,000 m", ex: "SkiErg" },
  { id: "push", name: "Sled push", what: "50 m", kg: 0, ex: "Sled push" },
  { id: "pull", name: "Sled pull", what: "50 m", kg: 1, ex: "Sled pull" },
  { id: "burpees", name: "Burpee broad jumps", what: "80 m" },
  { id: "row", name: "Rowing", what: "1,000 m", ex: "Rowing" },
  { id: "carry", name: "Farmers carry", what: "200 m", kg: 2, each: true, ex: "Farmers carry" },
  { id: "lunges", name: "Sandbag lunges", what: "100 m", kg: 3, ex: "Sandbag lunges" },
  { id: "wall", name: "Wall balls", what: "100 reps", kg: 4, ex: "Wall balls" }
];
const PLAN_E_RUNS = [[5000, "5 km"], [10000, "10 km"], [21097.5, "Half"], [42195, "Marathon"]];

// "1 hr 23 min": the finish is only ever a rough figure.
const planELong = (s) => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`; };
const planETime = (s) => formatDuration(Math.round(s));

// --- What the goal is ------------------------------------------------------------------

function planEGuess(name) {
  const n = String(name || "").toLowerCase();
  if (/hyrox/.test(n)) return { kind: "hyrox", division: /mixed/.test(n) ? "doubles-mixed" : null };
  const km = n.match(/\b(\d+(?:\.\d+)?) ?k(?:m|ms)?\b/);
  const metres = /half/.test(n) && /marathon/.test(n) ? 21097.5 : /marathon/.test(n) ? 42195 : /parkrun/.test(n) ? 5000 : km && !/ride|cycl|bike|swim|row|walk/.test(n) ? Number(km[1]) * 1000 : null;
  return metres >= 1000 && metres <= 200000 ? { kind: "run", metres, seconds: null } : { kind: "other" };
}
// Null when there's nothing to show, or the column isn't there yet.
function planEOf(goal) {
  if (!planState.events || goal?.kind !== "event") return null;
  const e = goal.event || planEGuess(goal.name);
  return e.kind === "other" ? null : e;
}
const planELinkText = (goal) => ({ hyrox: "What it involves", run: "Target and pace" }[planEOf(goal)?.kind] || "");
const planEOpen = (goal) => (planEOf(goal).kind === "hyrox" ? planEHyroxScreen(goal) : planERunScreen(goal));

async function planESave(goal, event, more = {}) {
  const { data, error } = await supabaseClient.from("training_goals").update({ event, ...more }).eq("id", goal.id).select().single();
  if (error) return planFailed("save the event", error);
  Object.assign(goal, data);
  return true;
}

// The two boxes on the goal's own form.
function planEFieldsHtml(goal, kind) {
  if (!planState.events || kind !== "event") return "";
  const e = goal?.event || (goal ? planEGuess(goal.name) : { kind: "other" });
  return `
    ${planField("goal-what", "What is it?", `<select id="goal-what">${[["other", "Something else"], ["hyrox", "Hyrox"], ["run", "A run"]].map(([id, name]) => `<option value="${id}"${id === e.kind ? " selected" : ""}>${name}</option>`).join("")}</select>`)}
    <div id="goal-division-box"${e.kind === "hyrox" ? "" : " hidden"}>${planField("goal-division", "Division", planEDivisionSelect("goal-division", e.division))}</div>`;
}
const planEDivisionSelect = (id, on) => `<select id="${id}">${on ? "" : `<option value="">Choose</option>`}${Object.entries(PLAN_E_DIVISIONS).map(([k, d]) => `<option value="${k}"${k === on ? " selected" : ""}>${d.name}</option>`).join("")}</select>`;
function planEWireFields(goal) {
  const what = document.getElementById("goal-what"), name = document.getElementById("goal-name");
  if (!what) return;
  let touched = !!goal?.event;
  const show = () => { document.getElementById("goal-division-box").hidden = what.value !== "hyrox"; };
  what.addEventListener("change", () => { touched = true; show(); });
  // Naming it is usually enough to know.
  name.addEventListener("input", () => { if (!touched) { what.value = planEGuess(name.value).kind; show(); } });
}
// What the form's boxes say, keeping your times if it's still the same thing.
function planEFromForm(goal, name) {
  const what = document.getElementById("goal-what");
  if (!what) return {};
  const was = goal?.event?.kind === what.value ? goal.event : {};
  const guess = planEGuess(name);
  if (what.value === "hyrox") return { event: { ...was, kind: "hyrox", division: planVal("goal-division") || null } };
  if (what.value === "run") return { event: { metres: guess.metres || null, seconds: null, ...was, kind: "run" } };
  return { event: { kind: "other" } };
}

// --- From what you've logged ----------------------------------------------------------------

// How long you'd take over `metres` of ordinary running, going by your best
// recent run or check-in: Riegel's formula, the usual one for this. Runs under
// 3 km say too little about longer ones. Null if there's nothing to go on.
function planEPredict(metres) {
  const since = addDaysIso(todayISODate(), -90);
  const runs = matches.filter(m => m.sport === "run" && m.date >= since && m.distanceM >= 3000 && m.durationS).map(m => ({ metres: m.distanceM, seconds: m.durationS }));
  planState.plans.forEach(p => planCList(p).filter(c => c.kind === "fast" && c.sport === "run" && c.metres >= 3000)
    .forEach(c => planCResults(p, c).filter(r => r.date >= since).forEach(r => runs.push({ metres: c.metres, seconds: Number(r.value) }))));
  return runs.map(r => ({ ...r, time: r.seconds * (metres / r.metres) ** 1.06 })).sort((a, b) => a.time - b.time)[0] || null;
}
const planEFrom = (p) => `${planETime(p.seconds)} for ${cardioDistance("run", p.metres)}`;

// --- Hyrox -----------------------------------------------------------------------------------------

function planEHyrox(e) {
  const d = PLAN_E_DIVISIONS[e.division], own = e.times || {};
  const stations = PLAN_E_STATIONS.map((s, i) => ({ ...s, typical: d.times[i], time: own[s.id] || d.times[i], mine: !!own[s.id],
    detail: s.kg === undefined ? s.what : `${s.what}, ${s.each ? "2 × " : ""}${planWKg(d.kg[s.kg])}` }));
  const pace = e.pace || Math.round(d.run / 8), rox = own.rox || d.rox, total = stations.reduce((sum, s) => sum + s.time, 0);
  return { d, stations, pace, run: pace * 8, rox, station: total, finish: pace * 8 + rox + total };
}
// Race weight for one of the template's exercises, or null.
function planERace(division, exercise) {
  const s = PLAN_E_STATIONS.find(x => x.ex && x.kg !== undefined && normExercise(x.ex) === normExercise(exercise)), d = PLAN_E_DIVISIONS[division];
  return s && d ? { target: d.kg[s.kg], note: `kg${s.each ? " in each hand" : ""}, race weight for ${d.name.replace(/^[MW]/, x => x.toLowerCase())}` } : null;
}

function planEHyroxScreen(goal, draft = null) {
  const e = draft || { ...planEOf(goal), times: { ...planEOf(goal).times } };
  const changed = JSON.stringify(e) !== JSON.stringify({ ...planEOf(goal), times: { ...planEOf(goal).times } });
  const y = draft ? window.scrollY : 0;
  const again = (next) => planEHyroxScreen(goal, next);
  const x = e.division ? planEHyrox(e) : null;
  const guess = x && planEPredict(8000), plan = planFor(goal);
  // Weights in the plan still set for another division.
  const off = x && planWHas(plan) ? plan.weights.filter(w => w.target && /race weight/.test(w.note || "") && planERace(e.division, w.name) && planERace(e.division, w.name).target !== Number(w.target)) : [];
  planDraw(`
    ${planHead("What a Hyrox involves", `Eight rounds of a 1 km run, then a station.${x?.d.pair ? " You run together and share each station however you like." : ""}`)}
    ${planField("pe-division", "Division", planEDivisionSelect("pe-division", e.division))}
    ${!x ? `<p class="gym-sub">Choose your division to see the weights and estimated times.</p>` : `
      <section class="card goals-set plan-e">
        <p class="insight-note">Estimated finish</p>
        <p class="plan-e__big num">${planELong(x.finish)}</p>
        <div class="plan-e__bar" aria-hidden="true"><i style="flex:${x.run};background:var(--chart-run)"></i><i style="flex:${x.station};background:var(--chart-gym)"></i><i style="flex:${x.rox}"></i></div>
        <div class="plan-e__parts">${[["Running", x.run, "var(--chart-run)"], ["Stations", x.station, "var(--chart-gym)"], ["Moving between", x.rox, ""]].map(([n, t, c]) => `<span><b class="num">${planETime(t)}</b><small><i${c ? ` style="background:${c}"` : ""} aria-hidden="true"></i>${n}</small></span>`).join("")}</div>
        <div class="gym-number gym-number--small"><span class="gym-number__name">Run pace<small>per km${e.pace ? "" : ", typical"}</small></span>
          <button type="button" data-pace="-5" aria-label="Faster">−</button><div class="gym-number__value"><output class="plan-weeks-out num">${planETime(x.pace)}</output></div><button type="button" data-pace="5" aria-label="Slower">+</button></div>
        ${guess ? `<p class="insight-note plan-e__note">Your ${planEFrom(guess)} suggests about ${planETime(guess.time / 8)} per km over 8 km of ordinary running. Expect the race to be slower, as you run on tired legs.${x.d.pair ? " Go by whichever of you is slower." : ""}</p>` : x.d.pair ? `<p class="insight-note plan-e__note">You run together, so go by whichever of you is slower.</p>` : ""}
      </section>
      <section class="card">
        <h3 class="card-title">The eight stations</h3>
        <p class="insight-note">In race order. Tap one to put in your own time.</p>
        ${x.stations.map((s, i) => `<button type="button" class="plan-ex" data-station="${s.id}"><span class="plan-e__n num" aria-hidden="true">${i + 1}</span><span class="plan-ex__text"><b>${s.name}</b><small>${s.detail}</small></span><span class="plan-ex__side"><b class="num">${planETime(s.time)}</b>${s.mine ? "<br>Yours" : ""}</span><span class="gym-chevron" aria-hidden="true">›</span></button>`).join("")}
        <button type="button" class="plan-ex" data-station="rox"><span class="plan-e__n"></span><span class="plan-ex__text"><b>Moving between</b><small>In and out of the stations, 16 times</small></span><span class="plan-ex__side"><b class="num">${planETime(x.rox)}</b>${e.times.rox ? "<br>Yours" : ""}</span><span class="gym-chevron" aria-hidden="true">›</span></button>
      </section>
      ${off.length ? `<section class="card plan-week"><h3 class="card-title">Your plan's weights</h3>
        <p class="insight-note">They build up to race weight for a different division. For yours: ${off.map(w => `${escapeHtml(w.name.toLowerCase())} ${planWKg(planERace(e.division, w.name).target)}`).join(", ")}.</p>
        <button type="button" class="btn btn--ghost" data-weights>${changed ? "Save and change them" : "Change them"}</button></section>` : ""}
      ${changed ? `<button type="button" class="btn" data-save>Save</button>` : ""}
      ${goal.target === planELong(x.finish) ? `<p class="gym-sub">This is your target.</p>` : `<button type="button" class="btn btn--ghost" data-target>${changed ? "Save and make" : "Make"} ${planELong(x.finish)} my target</button>`}
      <p class="gym-sub">Typical times are the middle result in ${x.d.name.replace(/^[MW]/, v => v.toLowerCase())}, from athlete.tools (Hyrox season 8). Weights are for 2026/27.</p>`}`);
  window.scrollTo(0, y);
  document.getElementById("pe-division").addEventListener("change", (ev) => again({ ...e, division: ev.target.value || null }));
  planOn("[data-pace]", (b) => { again({ ...e, pace: Math.min(900, Math.max(150, x.pace + Number(b.dataset.pace))) }); form.querySelector(`[data-pace="${b.dataset.pace}"]`).focus({ preventScroll: true }); });
  planOn("[data-station]", (b) => planEStationScreen(e, b.dataset.station, again));
  planSaves("[data-save]", async () => { if (await planESave(goal, e)) planClose(); });
  planSaves("[data-target]", async () => { if (await planESave(goal, e, { target: planELong(x.finish) })) planClose(); });
  planSaves("[data-weights]", async () => {
    if (!(await planESave(goal, e))) return;
    const now = Math.min(plan.weeks, Math.max(1, planWeekNow(plan)));
    const weights = plan.weights.map(w => {
      if (!off.includes(w)) return w;
      // From this week, like any other change, so weeks gone by stay as they were.
      const race = planERace(e.division, w.name), kg = planWWalk(plan, w)[now]?.full ?? null;
      return { ...w, ...race, ...(kg === null ? {} : { start: Math.min(kg, race.target), from: now }) };
    });
    if (await planWSave(plan, weights)) planEHyroxScreen(goal);
  });
}

function planEStationScreen(e, id, back) {
  const x = planEHyrox(e), s = x.stations.find(v => v.id === id) || { name: "Moving between", detail: "The time from finishing a run to starting a station, and back out again.", typical: x.d.rox, time: x.rox, mine: !!e.times.rox };
  // A timed 1,000 m on the SkiErg or rower is the station itself.
  const did = s.ex && s.what === "1,000 m" ? matches.filter(m => m.sport === "gym").flatMap(m => planWOf(m.sets, s.ex).filter(v => v.measure === "time" && Number(v.distance) === 1 && v.duration && planWCount(v) === 1).map(v => ({ date: m.date, time: Number(v.duration) }))).sort((a, b) => a.time - b.time)[0] : null;
  const set = (time) => { const times = { ...e.times }; if (time && time !== s.typical) times[id] = time; else delete times[id]; back({ ...e, times }); };
  planDraw(`
    ${planHead(s.name, s.detail)}
    <p class="gym-sub">Typical in this division: ${planETime(s.typical)}.${did ? ` Your best logged is ${planETime(did.time)}, ${planWhen(did.date)}${x.d.pair ? ", on your own" : ""}.` : ""}</p>
    <div class="gym-when">${planField("pe-min", "Minutes", `<input type="number" inputmode="numeric" id="pe-min" value="${Math.floor(s.time / 60)}">`)}${planField("pe-sec", "Seconds", `<input type="number" inputmode="numeric" id="pe-sec" value="${s.time % 60}">`)}</div>
    <button type="button" class="btn" data-done>Done</button>
    ${s.mine ? `<button type="button" class="btn btn--ghost" data-typical>Use the typical time</button>` : ""}`, { sport: "gym", back: () => back(e) });
  planOn("[data-typical]", () => set(null));
  planOn("[data-done]", () => {
    if (!validateFields([{ id: "pe-min", rule: { int: true, min: 0, max: 60, label: "Minutes" } }, { id: "pe-sec", rule: { int: true, min: 0, max: 59, label: "Seconds" } }])) return;
    const time = Number(planVal("pe-min")) * 60 + Number(planVal("pe-sec"));
    if (!time) { const el = document.getElementById("pe-min"); showFieldError(el, "Add a time."); el.focus(); return; }
    set(time);
  });
}

// --- A run ---------------------------------------------------------------------------------------

function planERunScreen(goal) {
  const e = planEOf(goal), d = { metres: e.metres || null, seconds: e.seconds || null };
  const draw = () => {
    const y = window.scrollY, usual = PLAN_E_RUNS.some(([m]) => m === d.metres);
    const s = d.seconds, part = (v) => (s ? v : "");
    planDraw(`
      ${planHead("Your run target", "Put in a target time to see the pace it takes.")}
      <div class="chips plan-wrap" role="group" aria-label="Distance">${PLAN_E_RUNS.map(([m, name]) => `<button type="button" class="chip" data-m="${m}" aria-pressed="${m === d.metres}">${name}</button>`).join("")}<button type="button" class="chip" data-m="" aria-pressed="${!usual}">Other</button></div>
      ${usual ? "" : planField("pe-km", "Distance in km", `<input type="number" step="any" inputmode="decimal" id="pe-km" value="${d.metres ? d.metres / 1000 : ""}">`)}
      <div class="plan-e__time">${planField("pe-h", "Hours", `<input type="number" inputmode="numeric" id="pe-h" value="${part(Math.floor(s / 3600))}">`)}${planField("pe-m", "Min", `<input type="number" inputmode="numeric" id="pe-m" value="${part(Math.floor((s % 3600) / 60))}">`)}${planField("pe-s", "Sec", `<input type="number" inputmode="numeric" id="pe-s" value="${part(s % 60)}">`)}</div>
      <div id="pe-out">${planEPaceHtml(d)}</div>
      <button type="button" class="btn" data-save>Save</button>`, { sport: "run" });
    window.scrollTo(0, y);
    const read = () => {
      if (document.getElementById("pe-km")) { const km = Number(planVal("pe-km")); d.metres = km >= 1 && km <= 200 ? km * 1000 : null; }
      const [h, m, sec] = ["pe-h", "pe-m", "pe-s"].map(id => Math.max(0, Math.round(Number(planVal(id)) || 0)));
      d.seconds = h * 3600 + m * 60 + sec || null;
    };
    ["pe-km", "pe-h", "pe-m", "pe-s"].forEach(id => document.getElementById(id)?.addEventListener("input", () => { read(); document.getElementById("pe-out").innerHTML = planEPaceHtml(d); }));
    planOn("[data-m]", (b) => { read(); d.metres = Number(b.dataset.m) || null; draw(); });
    planSaves("[data-save]", async () => {
      read();
      if (!validateFields([...(document.getElementById("pe-km") ? [{ id: "pe-km", rule: { required: true, min: 1, max: 200, label: "Distance" } }] : []), { id: "pe-h", rule: { int: true, min: 0, max: 48, label: "Hours" } }, { id: "pe-m", rule: { int: true, min: 0, max: 59, label: "Minutes" } }, { id: "pe-s", rule: { int: true, min: 0, max: 59, label: "Seconds" } }])) return;
      if (d.seconds && d.metres && (d.seconds / d.metres * 1000 < 150 || d.seconds / d.metres * 1000 > 1800)) { const el = document.getElementById("pe-m"); showFieldError(el, `That's ${planETime(d.seconds / d.metres * 1000)} per km. Check the time.`); el.focus(); return; }
      // The target on the goal follows this one, unless it was typed as words.
      const own = goal.target && goal.target !== (e.seconds ? planETime(e.seconds) : "") && !/^[\d:]+$/.test(goal.target);
      if (await planESave(goal, { kind: "run", ...d }, own ? {} : { target: d.seconds ? planETime(d.seconds) : null })) planClose();
    });
  };
  draw();
}

function planEPaceHtml({ metres, seconds }) {
  if (!metres) return "";
  const best = planEPredict(metres);
  const now = best ? `Your ${planEFrom(best)} suggests about ${metres >= 15000 ? planELong(best.time) : planETime(best.time)} now` : "";
  if (!seconds) return now ? `<p class="gym-sub">${now}.</p>` : `<p class="gym-sub">Log a run of 3 km or more to see what you could do now.</p>`;
  const pace = seconds / metres * 1000, gap = best ? Math.round((best.time - seconds) / 60) : 0, km = metres / 1000;
  const mins = `${Math.abs(gap)} minute${Math.abs(gap) === 1 ? "" : "s"}`;
  const marks = [1, 5, 10, 15, 20, 30, 40].filter(k => k < km - 0.5 && (km <= 10 || k > 1));
  const row = (name, v) => `<div class="plan-ex"><span class="plan-ex__text"><b>${name}</b></span><span class="plan-ex__side"><b class="num">${v}</b></span></div>`;
  return `
    <section class="card"><p class="insight-note">Goal pace</p><p class="plan-e__big"><span class="num">${planETime(pace)}</span> <small>per km</small></p>
      ${best ? `<p class="insight-note">${now}, so the target is ${gap > 0 ? `${mins} faster` : gap < 0 ? `${mins} slower` : "about the same"}.</p>` : ""}</section>
    <section class="card"><h3 class="card-title">On the day</h3>${marks.map(k => row(`${k} km`, planETime(pace * k))).join("")}${row("Finish", planETime(seconds))}</section>
    <section class="card"><h3 class="card-title">In training</h3><p class="insight-note">Rough guides. If you can't talk on an easy run, slow down.</p>
      ${row("Easy runs, per km", `${planETime(pace + 60)} to ${planETime(pace + 90)}`)}${row("1 km intervals", `${planETime(pace - 15)} to ${planETime(pace - 5)}`)}</section>`;
}

// On a planned session that talks about race or target pace: what that is.
function planEPaceNote(s, plan) {
  if (!/\b(race|target) pace\b|pace you want/i.test(s.detail || "")) return "";
  const goal = planState.goals.find(g => g.id === plan.goal_id), e = goal && planEOf(goal);
  const pace = e?.kind === "hyrox" && e.division ? planEHyrox(e).pace : e?.kind === "run" && e.seconds && e.metres ? e.seconds / e.metres * 1000 : null;
  return pace ? `${e.kind === "hyrox" ? "Race" : "Target"} pace is ${planETime(pace)} per km${e.kind === "hyrox" && !e.pace ? ", typical for your division" : ""}.` : "";
}
