// Check-ins: something you repeat every few weeks of a plan (a 1 km run, wall
// balls in a row) to see whether you're getting better, and the plan's
// Progress screen. Loads after plan-weights.js. Functions prefixed `planC`.
//
// training_plans.checkins holds what they are:
//   { id, name, kind, sport, metres, from, every, note }
//   kind          what's written down, see PLAN_C_KINDS
//   sport, metres for a timed run, ride or swim: logged ones of about that
//                 distance are offered as the result
//   from, every   the weeks it's due in: `from`, then every `every` weeks
// Results are rows in checkin_results. A check-in is never one of the week's
// sessions and never counts as missed: it's a reminder for its own week and
// the one after.

const PLAN_C_KINDS = {
  fast: { name: "Time, faster is better", time: true, less: true, better: "faster", worse: "slower" },
  hold: { name: "Time, longer is better", time: true, better: "longer", worse: "shorter" },
  reps: { name: "Reps", unit: "reps", better: "more", worse: "fewer" },
  kg: { name: "Weight", unit: "kg", better: "heavier", worse: "lighter" },
  metres: { name: "Distance", unit: "m", better: "further", worse: "less far" }
};
const planCKind = (c) => PLAN_C_KINDS[c.kind] || PLAN_C_KINDS.reps;

// False until the column and table have been added (SQL not run).
const planCHas = (plan) => Array.isArray(plan?.checkins) && Array.isArray(planState.results);
const planCList = (plan) => (planCHas(plan) ? plan.checkins : []);
const planCResults = (plan, c) => (planState.results || []).filter(r => r.plan_id === plan.id && r.checkin === c.id)
  .sort((a, b) => a.date.localeCompare(b.date) || String(a.created_at).localeCompare(String(b.created_at)));

const planCSay = (c, value) => { const k = planCKind(c), v = Number(value); return k.time ? formatDuration(Math.round(v)) : `${v.toLocaleString("en-GB")} ${k.unit}`; };

// "16 sec faster", "3 reps fewer", "the same".
function planCChange(c, from, to) {
  const k = planCKind(c), gap = Number((Number(to) - Number(from)).toFixed(2));
  if (!gap) return "the same";
  const size = Math.abs(gap), word = (k.less ? gap < 0 : gap > 0) ? k.better : k.worse;
  if (k.time) return `${size < 60 ? `${size} sec` : `${formatDuration(size)} min`} ${word}`;
  return ["more", "fewer"].includes(word) ? `${size} ${word}` : `${size} ${k.unit} ${word}`;
}

// --- When they're due ---------------------------------------------------------------

// Not in lighter weeks, nor the week of the event.
function planCWeeks(plan, c) {
  const phases = planShownPhases(plan), event = planState.goals.find(g => g.id === plan.goal_id)?.event_date;
  const weeks = [];
  for (let w = Math.max(1, c.from); w <= plan.weeks; w += Math.max(1, c.every)) {
    if (!phases.some(p => p.light && w >= p.from && w < p.from + p.weeks) && !(event && planWeekOf(plan, event) === w)) weeks.push(w);
  }
  return weeks;
}
// The result that answers the one due in `week`: any from then until the next.
function planCAnswer(plan, c, week) {
  const next = planCWeeks(plan, c).find(w => w > week) || Infinity;
  return planCResults(plan, c).filter(r => { const w = planWeekOf(plan, r.date); return w >= week && w < next; }).pop() || null;
}
// What to show in a week: [{ c, week, result }], week being when it was due.
function planCIn(plan, week) {
  const now = planWeekNow(plan);
  return planCList(plan).flatMap(c => {
    const due = planCWeeks(plan, c).filter(w => w === week || (week === now && w === week - 1)).pop();
    if (!due) return [];
    const result = planCAnswer(plan, c, due);
    return due === week || !result ? [{ c, week: due, result }] : [];
  });
}

// Logged ones of about the right distance that haven't been used. A GPS is
// rarely spot on, so the time is worked out for the exact distance.
function planCLogged(plan, c) {
  if (c.kind !== "fast" || !c.sport || !c.metres) return [];
  const used = new Set(planState.results.map(r => r.match_id).filter(Boolean)), since = addDaysIso(todayISODate(), -14);
  return matches.filter(m => m.sport === c.sport && m.durationS && m.distanceM >= c.metres * 0.99 && m.distanceM <= c.metres * 1.05
    && m.date >= since && m.date >= plan.start_date && m.date <= todayISODate() && !used.has(m.id))
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3)
    .map(m => ({ m, value: Math.round(m.durationS * c.metres / m.distanceM) }));
}

function planCRowHtml(plan, { c, week, result }) {
  const all = planCResults(plan, c), first = all[0], logged = !result && week <= planWeekNow(plan) ? planCLogged(plan, c)[0] : null;
  const meta = result ? `${planCSay(c, result.value)}${first !== result ? `, ${planCChange(c, first.value, result.value)} than the first`.replace("the same than", "the same as") : ""}`
    : logged ? `Was it your ${cardioDistance(c.sport, logged.m.distanceM)} ${CARDIO[c.sport].noun}, ${planWhen(logged.m.date)}?`
    : c.note || "On any day this week";
  return `
    <li class="plan-row" data-state="${result ? "done" : "todo"}">
      <button type="button" class="plan-row__open" data-checkin="${c.id}:${week}">
        <span class="gym-tick" data-on="${!!result}" data-sport="${c.sport || "gym"}" aria-hidden="true"></span>
        <span class="plan-row__text"><span class="plan-row__name">${escapeHtml(c.name)}</span><span class="plan-row__meta">${escapeHtml(meta)}</span></span>
        <span class="gym-chevron" aria-hidden="true">›</span>
      </button>
    </li>`;
}
function planCWeekHtml(plan, week) {
  const list = planCIn(plan, week);
  return list.length ? `<div class="plan-c"><p class="label">Check-in${list.length === 1 ? "" : "s"}</p><ul class="plan-list">${list.map(x => planCRowHtml(plan, x)).join("")}</ul></div>` : "";
}
// key: "id:week". One that's due goes straight to adding the result.
function planCOpen(plan, key, back) {
  const [id, week] = key.split(":"), c = planCList(plan).find(x => x.id === id);
  if (!c) return;
  if (planCAnswer(plan, c, Number(week)) || Number(week) > planWeekNow(plan)) planCScreen(plan, c, back);
  else planCResultScreen(plan, c, null, back);
}

// --- Saving -----------------------------------------------------------------------------

async function planCSave(plan, checkins) {
  const { data, error } = await supabaseClient.from("training_plans").update({ checkins }).eq("id", plan.id).select().single();
  if (error) return planFailed("save the check-in", error);
  Object.assign(plan, data);
  return true;
}

// A template's check-ins for a plan that's in week `now`.
const planCFromTemplate = (template, weeks, now = 1) => (PLAN_TEMPLATES.find(t => t.id === template)?.build(weeks).checkins || [])
  .map(c => ({ sport: null, metres: null, note: "", ...c, id: crypto.randomUUID(), from: c.from + now - 1 }));

// --- Progress ------------------------------------------------------------------------------

const planCWeekName = (plan, date) => { const w = planWeekOf(plan, date); return w >= 1 && w <= plan.weeks ? `week ${w}` : shortDate(date); };

function planCSummary(plan, c) {
  const all = planCResults(plan, c), next = planCWeeks(plan, c).find(w => w >= planWeekNow(plan) && !planCAnswer(plan, c, w));
  const when = next ? (next === planWeekNow(plan) ? "Due this week" : `Next one in week ${next}`) : "";
  if (!all.length) return when || "No results yet";
  if (all.length === 1) return `First one ${shortDate(all[0].date)}${when ? ` · ${when}` : ""}`;
  const change = planCChange(c, all[0].value, all[all.length - 1].value);
  return `${change === "the same" ? "The same as" : `${change} than`} ${planCWeekName(plan, all[0].date)}`.replace(/^./, x => x.toUpperCase());
}

// Better is always up, so a faster time climbs.
function planCChartHtml(plan, c) {
  const all = planCResults(plan, c), k = planCKind(c);
  if (all.length < 2) return "";
  const name = (r) => planCWeekName(plan, r.date).replace(/^w/, "W");
  return `<div class="chart">${lineChartSvg(all.map(r => ({ x: name(r), y: k.less ? -r.value : Number(r.value), tip: `${name(r)}: ${planCSay(c, r.value)}` })), {
    sport: c.sport || "gym", format: (v) => (k.time ? formatDuration(Math.abs(Math.round(v))) : v),
    invertNote: `${c.name}: ${all.map(r => `${planCSay(c, r.value)} on ${shortDate(r.date)}`).join(", ")}`
  })}</div>`;
}
function planCWireCharts() {
  form.querySelectorAll(".chart-hit").forEach(el => {
    ["pointerenter", "focus", "click"].forEach(type => el.addEventListener(type, () => showTip(el, escapeHtml(el.dataset.tip))));
    ["pointerleave", "blur"].forEach(type => el.addEventListener(type, hideTip));
  });
}

function planCProgressScreen(plan) {
  const now = planWeekNow(plan), goal = planState.goals.find(g => g.id === plan.goal_id);
  const days = goal?.event_date ? planDays(todayISODate(), goal.event_date) : null;
  const again = () => planCProgressScreen(plan);
  const total = planCount(planState.sessions.filter(s => s.plan_id === plan.id && (s.week < now || (s.week === now && planDone(s)))));
  const to = Math.min(plan.weeks, now), weeks = Array.from({ length: Math.max(0, Math.min(8, to)) }, (_, i) => to - Math.min(8, to) + 1 + i);
  const list = planCList(plan), offer = planCHas(plan) && !list.length ? planCFromTemplate(plan.template, plan.weeks, Math.max(1, now)) : [];
  planDraw(`
    ${planHead(escapeHtml(plan.name), [days > 0 ? `${days} day${days === 1 ? "" : "s"} to go` : "", now < 1 ? `starts ${shortDate(plan.start_date)}` : now > plan.weeks ? "all weeks done" : `week ${now} of ${plan.weeks}`].filter(Boolean).join(", ").replace(/^./, x => x.toUpperCase()))}
    <section class="card">
      <h3 class="card-title">Sessions done</h3>
      ${weeks.length ? `<p class="plan-c__big"><b class="num">${total.done}</b> of ${total.of} so far${total.extra ? `, plus ${total.extra} optional` : ""}</p>
        <div class="plan-c__weeks">${weeks.map(w => { const c = planCount(planSessionsIn(plan, w)); return `<div role="img" aria-label="Week ${w}: ${c.done} of ${c.of}"><span class="plan-c__stack">${Array.from({ length: c.of }, (_, i) => `<i${i < c.done ? " data-on" : ""}></i>`).join("")}</span><small>${w}</small></div>`; }).join("")}</div>
        <p class="insight-note plan-c__axis">Week</p>` : `<p class="insight-note">Your weeks show here once the plan starts.</p>`}
    </section>
    ${planCHas(plan) ? `
      <section class="card">
        <h3 class="card-title">Check-ins</h3>
        ${list.length ? list.map(c => {
          const last = planCResults(plan, c).pop();
          return `<div class="plan-c__item"><button type="button" class="plan-ex" data-c="${c.id}"><span class="plan-ex__text"><b>${escapeHtml(c.name)}</b><small>${escapeHtml(planCSummary(plan, c))}</small></span><span class="plan-ex__side">${last ? `<b class="num">${planCSay(c, last.value)}</b>` : "–"}</span><span class="gym-chevron" aria-hidden="true">›</span></button>${planCChartHtml(plan, c)}</div>`;
        }).join("") : `<p class="insight-note">Repeat the same thing every few weeks, such as a timed run, to see whether you're getting better.</p>`}
      </section>
      ${offer.length ? `<button type="button" class="btn" data-c-offer>Add the template's: ${escapeHtml(offer.map(c => c.name).join(", "))}</button>` : ""}
      <button type="button" class="btn btn--ghost" data-c-new>Add a check-in</button>` : ""}`);
  planCWireCharts();
  planOn("[data-c]", (b) => planCScreen(plan, list.find(c => c.id === b.dataset.c), again));
  planOn("[data-c-new]", () => planCEditScreen(plan, null, again));
  planSaves("[data-c-offer]", async () => { if (await planCSave(plan, offer)) again(); });
}

// One check-in: how it's going and every result.
function planCScreen(plan, c, back) {
  const again = () => planCScreen(plan, planCList(plan).find(x => x.id === c.id) || c, back);
  const all = planCResults(plan, c), k = planCKind(c), best = all.length ? (k.less ? Math.min : Math.max)(...all.map(r => Number(r.value))) : null;
  const weeks = planCWeeks(plan, c).filter(w => w >= planWeekNow(plan) && !planCAnswer(plan, c, w));
  planDraw(`
    ${planHead(escapeHtml(c.name), escapeHtml(c.note || ""))}
    ${all.length > 1 ? `<section class="card"><h3 class="card-title">${escapeHtml(planCSummary(plan, c))}</h3>${planCChartHtml(plan, c)}${k.less ? `<p class="insight-note">Higher on the chart is faster.</p>` : ""}</section>` : ""}
    ${all.length ? `<div class="card gym-list">${[...all].reverse().map(r => `
      <button type="button" class="plan-ex" data-r="${r.id}"><span class="plan-ex__text"><b>${shortDate(r.date)}</b><small>${escapeHtml(planCWeekName(plan, r.date).replace(/^w/, "W"))}${all.length > 1 && Number(r.value) === best ? " · Best" : ""}</small></span><span class="plan-ex__side"><b class="num">${planCSay(c, r.value)}</b></span><span class="gym-chevron" aria-hidden="true">›</span></button>`).join("")}</div>` : `<p class="gym-sub">No results yet.</p>`}
    <p class="gym-sub">${weeks.length ? `Due in week${weeks.length === 1 ? "" : "s"} ${weeks.join(", ")}. You can add a result at any time.` : "None left to do in this plan. You can still add a result."}</p>
    <button type="button" class="btn" data-add>Add a result</button>
    <button type="button" class="team-link plan-delete" data-edit>Edit check-in</button>`, { sport: c.sport || "gym", back });
  planCWireCharts();
  planOn("[data-add]", () => planCResultScreen(plan, c, null, again));
  planOn("[data-r]", (b) => planCResultScreen(plan, c, all.find(r => r.id === b.dataset.r), again));
  planOn("[data-edit]", () => planCEditScreen(plan, c, again, back));
}

function planCResultScreen(plan, c, r, back) {
  const k = planCKind(c), logged = r ? [] : planCLogged(plan, c), last = planCResults(plan, c).filter(x => x !== r).pop();
  let matchId = r?.match_id || null;
  const num = (id, label, value, mode = "numeric") => planField(id, label, `<input type="number" id="${id}" inputmode="${mode}" step="any" value="${value ?? ""}">`);
  planDraw(`
    ${planHead(escapeHtml(c.name), [c.note, last ? `Last time ${planCSay(c, last.value)}, ${shortDate(last.date)}.` : ""].filter(Boolean).map(escapeHtml).join(" "))}
    ${logged.length ? `<p class="label gym-part">Use one you've logged</p><div class="card gym-list">${logged.map(({ m, value }, i) => gymEntryRowHtml(`data-use="${i}"`, `${formatDuration(value)} for ${cardioDistance(c.sport, c.metres)}`, `${cardioTitle(m)}, ${cardioDistance(c.sport, m.distanceM)} in ${formatDuration(m.durationS)}, ${planWhen(m.date)}`)).join("")}</div><p class="label gym-part">Or type it</p>` : ""}
    ${k.time ? `<div class="gym-when">${num("cr-min", "Minutes", r ? Math.floor(r.value / 60) : "")}${num("cr-sec", "Seconds", r ? Math.round(r.value % 60) : "")}</div>`
      : num("cr-value", k.unit === "m" ? "Metres" : k.unit === "kg" ? "Weight in kg" : "Reps", r ? Number(r.value) : "", k.unit === "reps" ? "numeric" : "decimal")}
    ${planField("cr-date", "Date", `<input type="date" id="cr-date" max="${todayISODate()}" value="${r?.date || todayISODate()}">`)}
    <button type="button" class="btn" data-save>Save</button>
    ${r ? `<button type="button" class="team-link plan-delete" data-drop>Delete this result</button>` : ""}`, { sport: c.sport || "gym", back });
  const save = async (value, date) => {
    const row = { value, date, match_id: matchId }, table = supabaseClient.from("checkin_results");
    const { data, error } = await (r ? table.update(row).eq("id", r.id) : table.insert({ ...row, user_id: planState.userId, plan_id: plan.id, checkin: c.id })).select().single();
    if (error) return planFailed("save the result", error);
    planState.results = [...planState.results.filter(x => x.id !== data.id), data];
    // Straight on to how it compares, unless that's where this came from.
    if (r) back(); else planCScreen(plan, c, back);
    return true;
  };
  planSaves("[data-use]", async (b) => { const { m, value } = logged[Number(b.dataset.use)]; matchId = m.id; if (!(await save(value, m.date))) matchId = null; });
  planSaves("[data-save]", async () => {
    if (!validateFields([...(k.time ? [{ id: "cr-min", rule: { int: true, min: 0, max: 6000, label: "Minutes" } }, { id: "cr-sec", rule: { min: 0, max: 59, int: true, label: "Seconds" } }]
      : [{ id: "cr-value", rule: { required: true, min: 0, max: 1000000, int: c.kind === "reps", label: "This" } }]), { id: "cr-date", rule: "date" }])) return;
    const value = k.time ? Number(planVal("cr-min")) * 60 + Number(planVal("cr-sec")) : Number(planVal("cr-value"));
    if (!value) { const el = document.getElementById(k.time ? "cr-min" : "cr-value"); showFieldError(el, k.time ? "Add a time." : "Add a number above 0."); el.focus(); return; }
    await save(value, planVal("cr-date"));
  });
  planSaves("[data-drop]", async () => {
    if (!confirm("Delete this result?")) return;
    const { error } = await supabaseClient.from("checkin_results").delete().eq("id", r.id);
    if (error) { planFailed("delete the result", error); return; }
    planState.results = planState.results.filter(x => x.id !== r.id);
    back();
  });
}

// gone: where to go if it's deleted, as its own screen won't be there.
function planCEditScreen(plan, c, back, gone = null) {
  const has = c ? planCResults(plan, c).length : 0, now = Math.min(plan.weeks, Math.max(1, planWeekNow(plan)));
  const d = { name: c?.name || "", kind: c?.kind || "fast", sport: c?.sport || "", metres: c?.metres || "", note: c?.note || "", from: c?.from || now, every: c?.every || 4 };
  const read = () => { d.name = planVal("ce-name"); d.note = planVal("ce-note"); if (document.getElementById("ce-sport")) { d.sport = planVal("ce-sport"); d.metres = planVal("ce-metres"); } };
  const draw = () => {
    const y = window.scrollY, made = { ...c, ...d };
    const step = (id, label, sub, value) => `<div class="gym-number gym-number--small"><span class="gym-number__name">${label}<small>${sub}</small></span><button type="button" data-n="${id}:-1" aria-label="Lower">−</button><div class="gym-number__value"><output class="plan-weeks-out num">${value}</output></div><button type="button" data-n="${id}:1" aria-label="Higher">+</button></div>`;
    const weeks = planCWeeks(plan, made);
    planDraw(`
      ${planHead(c ? "Edit check-in" : "Add a check-in")}
      ${planField("ce-name", "Name", `<input type="text" id="ce-name" maxlength="60" autocomplete="off" placeholder="e.g. 1 km run" value="${escapeHtml(d.name)}">`)}
      ${has ? `<p class="gym-sub">Measured by: ${PLAN_C_KINDS[d.kind].name.toLowerCase()}. That can't change now it has results.</p>` : `
        <p class="label gym-part">Measured by</p>
        <div class="chips plan-wrap" role="group" aria-label="Measured by">${Object.entries(PLAN_C_KINDS).map(([id, k]) => `<button type="button" class="chip" data-kind="${id}" aria-pressed="${id === d.kind}">${k.name}</button>`).join("")}</div>`}
      ${d.kind === "fast" ? `<div class="gym-when">
        ${planField("ce-sport", "Activity", `<select id="ce-sport"><option value="">Other</option>${Object.keys(CARDIO).map(s => `<option value="${s}"${s === d.sport ? " selected" : ""}>${sportNames[s]}</option>`).join("")}</select>`)}
        ${planField("ce-metres", "Metres (optional)", `<input type="number" id="ce-metres" inputmode="numeric" placeholder="e.g. 5000" value="${escapeHtml(String(d.metres))}">`)}</div>
        <p class="gym-sub plan-hint">With both, ones you've logged at that distance are offered as the result.</p>` : ""}
      ${planField("ce-note", "How to do it (optional)", `<input type="text" id="ce-note" maxlength="120" autocomplete="off" placeholder="e.g. Flat out, after a warm-up" value="${escapeHtml(d.note)}">`)}
      <section class="card goals-set">${step("from", "First in week", `of ${plan.weeks}`, d.from)}${step("every", "Then every", d.every === 1 ? "week" : "weeks", d.every)}</section>
      <p class="gym-sub" role="status">${weeks.length ? `Due in week${weeks.length === 1 ? "" : "s"} ${weeks.join(", ")}.` : "Not due in any week. Choose an earlier one."}</p>
      <button type="button" class="btn" data-save>Save</button>
      ${c ? `<button type="button" class="team-link plan-delete" data-drop>Delete check-in${has ? ` and its ${has} result${has === 1 ? "" : "s"}` : ""}</button>` : ""}`, { back });
    window.scrollTo(0, y);
    planOn("[data-kind]", (b) => { read(); d.kind = b.dataset.kind; draw(); });
    planOn("[data-n]", (b) => { read(); const [f, by] = b.dataset.n.split(":"); d[f] = Math.min(f === "from" ? plan.weeks : 26, Math.max(1, d[f] + Number(by))); draw(); form.querySelector(`[data-n="${b.dataset.n}"]`).focus({ preventScroll: true }); });
    planSaves("[data-save]", async () => {
      read();
      if (!validateFields([{ id: "ce-name", rule: { required: true, label: "Name" } }, ...(d.kind === "fast" ? [{ id: "ce-metres", rule: { int: true, min: 1, max: 1000000, label: "Distance" } }] : [])])) return;
      const timed = d.kind === "fast";
      const row = { ...c, ...d, id: c?.id || crypto.randomUUID(), sport: (timed && d.sport) || null, metres: (timed && Number(d.metres)) || null };
      if (await planCSave(plan, c ? plan.checkins.map(x => (x.id === c.id ? row : x)) : [...plan.checkins, row])) back();
    });
    planSaves("[data-drop]", async () => {
      if (!confirm(`Delete ${c.name}${has ? ` and its ${has} result${has === 1 ? "" : "s"}` : ""}? This can't be undone.`)) return;
      // The check-in first: if the results are then left behind, nothing shows them.
      if (!(await planCSave(plan, plan.checkins.filter(x => x.id !== c.id)))) return;
      const { error } = await supabaseClient.from("checkin_results").delete().eq("plan_id", plan.id).eq("checkin", c.id);
      if (error) console.error("Failed to delete a check-in's results:", error);
      else planState.results = planState.results.filter(x => x.checkin !== c.id);
      if (gone) gone(); else planClose();
    });
  };
  draw();
}
