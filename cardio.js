// Run, Ride and Swim: three sports, one set of code. Each is a `matches` row
// (sport = 'run' | 'ride' | 'swim') plus one cardio_details row: distance in
// metres, time in seconds, and a few optional extras.
//
// What differs is only how people talk about them: runs are km and min/km,
// rides km and km/h, swims metres and time per 100m. CARDIO holds that.
//
// Loaded after squash.js. Functions are prefixed `cardio`.

const CARDIO = {
  run: {
    noun: "run", plural: "runs", unit: "km", perUnit: 1000,
    kinds: [["road", "Road"], ["trail", "Trail"], ["track", "Track"], ["treadmill", "Treadmill"]],
    paceLabel: "Pace", elevation: true, maxDistance: 300, placeholder: "e.g. Parkrun"
  },
  ride: {
    noun: "ride", plural: "rides", unit: "km", perUnit: 1000,
    kinds: [["road", "Road"], ["gravel", "Gravel"], ["mountain", "Mountain"], ["indoor", "Indoor"]],
    paceLabel: "Speed", elevation: true, maxDistance: 1000, placeholder: "e.g. Richmond Park laps"
  },
  swim: {
    noun: "swim", plural: "swims", unit: "m", perUnit: 1,
    kinds: [["pool", "Pool"], ["open_water", "Open water"]],
    paceLabel: "Pace", elevation: false, maxDistance: 50000, placeholder: "e.g. Lunchtime lengths"
  }
};
const isCardio = (sport) => Object.hasOwn(CARDIO, sport);

// --- Numbers in words ------------------------------------------------------------

// "10.2 km", "1,500 m". `unit: false` leaves the unit off.
function cardioDistance(sport, metres, { unit = true } = {}) {
  if (!metres) return "";
  const c = CARDIO[sport];
  return `${(metres / c.perUnit).toLocaleString("en-GB", { maximumFractionDigits: 2 })}${unit ? ` ${c.unit}` : ""}`;
}

// "5:07 /km", "27.4 km/h", "1:52 /100m" (non-breaking space, so the unit never
// ends up alone on a line). "" unless there's both.
function cardioPace(sport, metres, seconds) {
  if (!metres || !seconds) return "";
  if (sport === "ride") return `${((metres / seconds) * 3.6).toFixed(1)}\u00a0km/h`;
  const per = sport === "swim" ? 100 : 1000;
  return `${formatDuration(Math.round(seconds / (metres / per)))}\u00a0/${sport === "swim" ? "100m" : "km"}`;
}

const cardioKindLabel = (sport, kind) => CARDIO[sport].kinds.find(k => k[0] === kind)?.[1] || "";
// "5k run" reads better than an untitled "Run", but only the person can name it.
const cardioTitle = (m) => m.name || sportNames[m.sport];

// A matches row's cardio_details → the app's fields (see flattenMatchRow).
// The *Label ones are ready to print on the detail page and friends' cards.
function cardioFlatten(sport, d) {
  return {
    name: d.name || "",
    kind: d.kind || "",
    distanceM: d.distance_m ?? null,
    durationS: d.duration_seconds ?? null,
    elevationM: d.elevation_m ?? null,
    heartRate: d.avg_heart_rate ?? null,
    distanceLabel: cardioDistance(sport, d.distance_m) || "–",
    durationLabel: d.duration_seconds ? formatDuration(d.duration_seconds) : "–",
    paceLabel: cardioPace(sport, d.distance_m, d.duration_seconds) || "–",
    kindLabel: cardioKindLabel(sport, d.kind),
    elevationLabel: d.elevation_m ? `${d.elevation_m.toLocaleString("en-GB")} m` : "",
    heartRateLabel: d.avg_heart_rate ? `${d.avg_heart_rate} bpm` : ""
  };
}

const cardioFields = (sport) => [
  { key: "distanceLabel", label: "Distance", type: "text", summary: true },
  { key: "durationLabel", label: "Time", type: "text", summary: true },
  { key: "paceLabel", label: CARDIO[sport].paceLabel, type: "text", summary: true },
  { key: "kindLabel", label: "Type", type: "text" },
  { key: "elevationLabel", label: "Climb", type: "text" },
  { key: "heartRateLabel", label: "Average heart rate", type: "text" }
];

// { result, sub, meta, chips } for a feed card: distance leads, else the time.
function cardioCardParts(m) {
  const distance = cardioDistance(m.sport, m.distanceM, { unit: false });
  const time = m.durationS ? formatDuration(m.durationS) : "";
  const pace = cardioPace(m.sport, m.distanceM, m.durationS);
  return {
    result: `<span class="feed-result num">${distance || time}</span>`,
    sub: distance ? `<span class="feed-result__sub">${CARDIO[m.sport].unit}</span>` : "",
    meta: [distance ? time : "", pace, m.kindLabel].filter(Boolean),
    chips: []
  };
}

// The calendar's chip is a few characters wide: "10.2K", "1.5K", or
// "800m" for a short swim. With no distance it's the time, "45min", so that
// can't be mistaken for metres.
function cardioCalText(m) {
  if (m.distanceM) {
    if (m.sport === "swim") return m.distanceM >= 1000 ? `${Number((m.distanceM / 1000).toFixed(1))}K` : `${m.distanceM}m`;
    const km = m.distanceM / 1000;
    return `${Number(km.toFixed(km < 100 ? 1 : 0))}K`;
  }
  return m.durationS ? calMinutes(m.durationS) : "";
}

// A length of time short enough for a calendar day. Gym sessions use it too.
function calMinutes(seconds) {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 100) return `${mins}min`;
  // "120min" doesn't fit: "2h", "1h45".
  return `${Math.floor(mins / 60)}h${mins % 60 ? String(mins % 60).padStart(2, "0") : ""}`;
}

// --- The form ----------------------------------------------------------------------

let cardioSubmitHandler = null;
let cardioSubmitting = false;

function buildCardioForm(sport, existing = null) {
  const c = CARDIO[sport];
  openScreen(existing ? `Edit ${c.noun}` : `Log a ${c.noun}`);
  form.dataset.sport = sport;
  form.style.display = "flex";
  let kind = existing?.kind || "";
  const secs = existing?.durationS;
  const hms = secs ? [Math.floor(secs / 3600), Math.floor((secs % 3600) / 60), secs % 60] : ["", "", ""];
  const names = [...new Set(matches.filter(m => m.sport === sport && m.name).map(m => m.name))];
  const optional = `<span style="text-transform:none;letter-spacing:0;">(optional)</span>`;

  form.innerHTML = `
    <div class="card" data-sport="${sport}">
      <div class="field">
        <label class="label" for="cd-distance">Distance (${c.unit})</label>
        <input type="number" inputmode="decimal" step="any" min="0" id="cd-distance" class="cd-big num" placeholder="0" value="${existing?.distanceM ? existing.distanceM / c.perUnit : ""}">
      </div>
      <div class="field">
        <span class="label" id="cd-time-label">Time</span>
        <div class="cd-time" role="group" aria-labelledby="cd-time-label">
          ${[["h", "hr", "Hours"], ["m", "min", "Minutes"], ["s", "sec", "Seconds"]].map(([k, short, long], i) => `
            <label><input type="number" inputmode="numeric" min="0" id="cd-${k}" class="cd-big num" placeholder="0" value="${hms[i]}" aria-label="${long}"><span aria-hidden="true">${short}</span></label>`).join("")}
        </div>
      </div>
      <p class="cd-pace" aria-live="polite"><span class="label">${c.paceLabel}</span> <span class="num" id="cd-pace">–</span></p>
    </div>

    <div class="field" style="margin-top:16px;">
      <label class="label" for="cd-name">Name ${optional}</label>
      <input type="text" id="cd-name" maxlength="60" list="cd-names" autocomplete="off" placeholder="${c.placeholder}" value="${escapeHtml(existing?.name)}">
      <datalist id="cd-names">${names.map(n => `<option value="${escapeHtml(n)}"></option>`).join("")}</datalist>
    </div>
    <p class="label">Type ${optional}</p>
    <div class="chips" id="cd-kind" role="group" aria-label="Type">
      ${c.kinds.map(([id, label]) => `<button type="button" class="chip" data-kind="${id}" data-sport="${sport}" aria-pressed="${kind === id}">${label}</button>`).join("")}
    </div>
    <div class="field" style="margin-top:16px;">
      <label class="label" for="cd-date">Date</label>
      <input type="date" id="cd-date" max="${todayISODate()}" value="${existing ? existing.date : todayISODate()}">
    </div>
    ${c.elevation ? `
    <div class="field">
      <label class="label" for="cd-elevation">Climb in metres ${optional}</label>
      <input type="number" inputmode="numeric" min="0" id="cd-elevation" value="${existing?.elevationM ?? ""}">
    </div>` : ""}
    <div class="field">
      <label class="label" for="cd-hr">Average heart rate ${optional}</label>
      <input type="number" inputmode="numeric" min="0" id="cd-hr" value="${existing?.heartRate ?? ""}">
    </div>
    <p class="label" style="margin-top:8px;">Your rating <span style="text-transform:none;letter-spacing:0;">(optional, out of 10)</span></p>
    <div class="chips rating-chips" id="cd-rating" role="group" aria-label="Your rating out of 10">
      ${Array.from({ length: 10 }, (_, i) => i + 1).map(n => `<button type="button" class="chip" data-sport="${sport}" data-rating="${n}" aria-pressed="${Number(existing?.matchRating) === n}">${n}</button>`).join("")}
    </div>
    <div class="field" style="margin-top:16px;">
      <label class="label" for="cd-notes">Notes ${optional}</label>
      <input type="text" id="cd-notes" value="${escapeHtml(existing?.notes)}">
    </div>
    <button type="submit" class="btn" style="margin-top:16px;">${existing ? "Save changes" : `Save ${c.noun}`}</button>`;

  const el = (id) => document.getElementById(id);
  const metres = () => Math.round((Number(el("cd-distance").value) || 0) * c.perUnit) || null;
  const seconds = () => (Number(el("cd-h").value) || 0) * 3600 + (Number(el("cd-m").value) || 0) * 60 + (Number(el("cd-s").value) || 0) || null;
  const paintPace = () => { el("cd-pace").textContent = cardioPace(sport, metres(), seconds()) || "–"; };
  paintPace();

  // Fresh elements each time the form opens, so these can't pile up.
  form.querySelector(".card").addEventListener("input", paintPace);
  const oneOf = (box, attr) => box.addEventListener("click", (event) => {
    const chip = event.target.closest(`[${attr}]`);
    if (!chip) return;
    const on = chip.getAttribute("aria-pressed") !== "true"; // tapping it again clears it
    box.querySelectorAll(".chip").forEach(x => x.setAttribute("aria-pressed", String(on && x === chip)));
  });
  oneOf(el("cd-kind"), "data-kind");
  oneOf(el("cd-rating"), "data-rating");

  if (cardioSubmitHandler) form.removeEventListener("submit", cardioSubmitHandler);
  cardioSubmitHandler = async (event) => {
    event.preventDefault();
    if (currentView !== sport || cardioSubmitting) return;
    if (!validateFields([
      { id: "cd-distance", rule: { min: 0, max: c.maxDistance, label: "Distance" } },
      { id: "cd-h", rule: { int: true, min: 0, max: 99, label: "Hours" } },
      // 90 minutes with no hours is how plenty of people would say it.
      { id: "cd-m", rule: { int: true, min: 0, max: 999, label: "Minutes" } },
      { id: "cd-s", rule: { int: true, min: 0, max: 59, label: "Seconds" } },
      { id: "cd-date", rule: "date" },
      { id: "cd-elevation", rule: { int: true, min: 0, max: 20000, label: "Climb" } },
      { id: "cd-hr", rule: { int: true, min: 30, max: 250, label: "Heart rate" } }
    ])) return;
    if (!metres() && !seconds()) {
      showFieldError(el("cd-distance"), "Add a distance or a time.");
      el("cd-distance").focus();
      return;
    }
    const num = (id) => (el(id)?.value ? Number(el(id).value) : null);
    const fields = {
      date: el("cd-date").value,
      notes: el("cd-notes").value.trim() || null,
      match_rating: Number(form.querySelector('#cd-rating [aria-pressed="true"]')?.dataset.rating) || null
    };
    const detail = {
      name: el("cd-name").value.trim() || null,
      kind: form.querySelector('#cd-kind [aria-pressed="true"]')?.dataset.kind || null,
      distance_m: metres(),
      duration_seconds: seconds(),
      elevation_m: num("cd-elevation"),
      avg_heart_rate: num("cd-hr")
    };
    cardioSubmitting = true;
    try {
      const userId = await ensureSignedIn();
      if (!userId) { alert("Couldn't verify your session. Try refreshing and saving again."); return; }
      if (existing) {
        const { error: e1 } = await supabaseClient.from("matches").update(fields).eq("id", existing.id);
        if (e1) { console.error(`Failed to update ${c.noun}:`, e1); alert("Couldn't save your changes. Try again."); return; }
        const { data, error: e2 } = await supabaseClient.from("cardio_details").update(detail).eq("match_id", existing.id).select();
        if (e2 || !data?.length) {
          console.error(`Failed to update ${c.noun} details:`, e2 || "no row matched");
          alert("The date and notes saved, but the distance and time didn't. Try saving again.");
          return;
        }
      } else {
        const { data: row, error: e1 } = await supabaseClient.from("matches")
          .insert({ user_id: userId, sport, ...fields }).select().single();
        if (e1) { console.error(`Failed to save ${c.noun}:`, e1); alert(`Something went wrong saving this ${c.noun}. Your entries are still here; try again.`); return; }
        const { error: e2 } = await supabaseClient.from("cardio_details").insert({ match_id: row.id, ...detail });
        // No orphaned matches rows: undo the first half if the second fails.
        if (e2) {
          console.error(`Failed to save ${c.noun} details:`, e2);
          await supabaseClient.from("matches").delete().eq("id", row.id);
          alert(`Something went wrong saving this ${c.noun}, so nothing was saved. Your entries are still here; try again.`);
          return;
        }
      }
      matches = await loadMatchesFromSupabase();
      renderView();
      closeEntryScreen();
    } catch (err) {
      console.error("Cardio save threw:", err);
      alert("Something went wrong saving. Try again.");
    } finally {
      cardioSubmitting = false;
    }
  };
  form.addEventListener("submit", cardioSubmitHandler);
}

// --- Insights and Year in sport -------------------------------------------------------

function cardioTotals(sport, list) {
  const sum = (k) => list.reduce((s, m) => s + (Number(m[k]) || 0), 0);
  // Pace only from activities with both, or a distance-only run would skew it.
  const both = list.filter(m => m.distanceM && m.durationS);
  const metres = sum("distanceM");
  return {
    metres,
    seconds: sum("durationS"),
    longest: list.filter(m => m.distanceM).sort((a, b) => b.distanceM - a.distanceM)[0] || null,
    pace: cardioPace(sport, both.reduce((s, m) => s + m.distanceM, 0), both.reduce((s, m) => s + m.durationS, 0)),
    // A year of lengths is easier to take in as km than as 84,500 m.
    total: metres ? `${(metres / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 })} km` : ""
  };
}

function cardioInsightsHtml(sport, list) {
  const c = CARDIO[sport];
  const t = cardioTotals(sport, list);
  const trend = list.filter(m => m.distanceM).sort((a, b) => a.date.localeCompare(b.date)).slice(-12);
  const paceOf = (m) => cardioPace(sport, m.distanceM, m.durationS) || "–";
  // The unit goes underneath: two tiles across a phone have no room beside it.
  const tile = (label, text, extra = "") => {
    const [value, unit] = text.split(/[\s\u00a0]/);
    return statTile(label, value, [unit, extra].filter(Boolean).join(" · "));
  };
  return `
    <section class="insight-section" data-sport="${sport}">
      <p class="eyebrow">${sportNames[sport]}</p>
      <div class="stat-grid">
        ${statTile(sportNames[sport] + "s", list.length)}
        ${t.total ? tile("Distance", t.total) : ""}
        ${t.seconds ? statTile("Time", formatDuration(t.seconds)) : ""}
        ${t.pace ? tile(`Average ${c.paceLabel.toLowerCase()}`, t.pace) : ""}
        ${t.longest ? tile("Longest", cardioDistance(sport, t.longest.distanceM), shortDate(t.longest.date)) : ""}
      </div>
      ${trend.length >= 2 ? `
        <div class="card chart">
          <div class="card-head"><p class="label">Last ${trend.length} ${c.plural}</p><p class="label">${c.unit}</p></div>
          ${lineChartSvg(trend.map(m => ({
            x: shortDate(m.date), y: m.distanceM / c.perUnit,
            tip: `<strong>${cardioDistance(sport, m.distanceM)}</strong><br>${shortDate(m.date)}${m.durationS ? ` · ${paceOf(m)}` : ""}`
          })), { sport, format: (v) => v.toLocaleString("en-GB", { maximumFractionDigits: 1 }), invertNote: `Distance of your last ${trend.length} ${c.plural}` })}
          ${tableView("Show as table", ["Date", "Distance", "Time", c.paceLabel], [...trend].reverse().map(m => [shortDate(m.date), cardioDistance(sport, m.distanceM), m.durationS ? formatDuration(m.durationS) : "–", paceOf(m)]))}
        </div>` : ""}
    </section>`;
}

function cardioYearCard(sport, list) {
  const c = CARDIO[sport];
  const t = cardioTotals(sport, list);
  return {
    sport,
    html: `
      <p class="yis-kicker">${sportNames[sport]}</p>
      <p class="yis-mega num">${list.length}</p>
      <p class="yis-lead">${list.length === 1 ? c.noun : c.plural}${t.total ? ` · <span class="num">${t.total}</span>` : ""}</p>
      ${t.seconds ? `<p class="yis-stat"><span class="num">${formatDuration(t.seconds)}</span> on the move.</p>` : ""}
      ${t.longest ? `<p class="yis-stat">Longest: <span class="num">${cardioDistance(sport, t.longest.distanceM)}</span>, ${shortDate(t.longest.date)}.</p>` : ""}
      ${t.pace ? `<p class="yis-stat">Average ${c.paceLabel.toLowerCase()}: <span class="num">${t.pace}</span>.</p>` : ""}`
  };
}
