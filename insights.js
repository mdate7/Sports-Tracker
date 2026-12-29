// The Stats tab (called Insights until Dec 2026, and still in the code): streaks, weekly activity and per-sport stats, all computed in
// the browser from the person's own `matches`. No extra queries.
//
// Charts are hand-built SVG. Colours come from the --chart-* tokens (same
// hues as the sport accents, stepped so the four read as equal weight and stay
// distinct under colour-blindness; validated with the dataviz checker).
// Football and cricket are never adjacent in a stack: they're the closest pair.

// Squash, run, ride and swim go on top. Every pair among gym and those four
// was validated (ΔE ≥ 8.9 for colour-blind readers, both themes), so they
// can touch in any combination when some are missing from a week.
const INSIGHT_SPORTS = ["football", "golf", "cricket", "gym", "squash", "run", "ride", "swim"]; // stack order, bottom → top

// --- dates (all ISO "YYYY-MM-DD", local time) --------------------------------

function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function parseIso(s) { return new Date(s + "T00:00"); }
// Weeks start on Monday.
function weekStartIso(s) {
  const d = parseIso(s);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return isoDate(d);
}
function addDaysIso(s, n) { const d = parseIso(s); d.setDate(d.getDate() + n); return isoDate(d); }
const monthKey = (s) => s.slice(0, 7);
const shortDate = (s) => parseIso(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const monthName = (key) => new Date(key + "-01T00:00").toLocaleDateString("en-GB", { month: "short" });
const monthYear = (s) => parseIso(s.slice(0, 7) + "-01").toLocaleDateString("en-GB", { month: "short", year: "2-digit" });

// Consecutive weeks with at least one activity. The current week counts if it
// has something; if it doesn't yet, the streak is still alive from last week.
function weekStreaks(dates) {
  const weeks = new Set(dates.map(weekStartIso));
  const thisWeek = weekStartIso(todayISODate());
  let current = 0;
  let cursor = weeks.has(thisWeek) ? thisWeek : addDaysIso(thisWeek, -7);
  while (weeks.has(cursor)) { current++; cursor = addDaysIso(cursor, -7); }

  const sorted = [...weeks].sort();
  let best = 0, run = 0, prev = null;
  sorted.forEach(w => {
    run = prev && addDaysIso(prev, 7) === w ? run + 1 : 1;
    best = Math.max(best, run);
    prev = w;
  });
  return { current, best };
}

// --- period filter -----------------------------------------------------------

// Which stretch of time the tab covers. Saved per device, like the theme.
const INSIGHT_PERIODS = [
  { id: "month", label: "This month" },
  { id: "3m", label: "3 months" },
  { id: "season", label: "Season" },
  { id: "year", label: "This year" },
  { id: "all", label: "All time" },
  { id: "custom", label: "Custom" }
];
function loadInsightsPeriod() {
  try {
    const saved = JSON.parse(localStorage.getItem("insightsPeriod") || "null");
    if (saved && INSIGHT_PERIODS.some(p => p.id === saved.id)) return saved;
  } catch (err) { /* a bad saved value just falls back to All time */ }
  return { id: "all" };
}
let insightsPeriod = loadInsightsPeriod();
function saveInsightsPeriod() {
  try { localStorage.setItem("insightsPeriod", JSON.stringify(insightsPeriod)); } catch (err) { /* private mode */ }
}

// { from, to, label, short } as ISO dates (inclusive), or null for All time.
// The season runs August to July, as in the team view.
function insightsRange(period = insightsPeriod) {
  const today = todayISODate();
  const d = parseIso(today);
  if (period.id === "month") return { from: today.slice(0, 8) + "01", to: today, label: "this month", short: monthName(monthKey(today)) };
  if (period.id === "3m") {
    const from = new Date(d); from.setMonth(from.getMonth() - 3); from.setDate(from.getDate() + 1);
    return { from: isoDate(from), to: today, label: "the last 3 months", short: "3 months" };
  }
  if (period.id === "season") {
    const y = d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1;
    return { from: `${y}-08-01`, to: today, label: `the ${y}/${String(y + 1).slice(2)} season`, short: `${y}/${String(y + 1).slice(2)}` };
  }
  if (period.id === "year") return { from: today.slice(0, 4) + "-01-01", to: today, label: today.slice(0, 4), short: today.slice(0, 4) };
  if (period.id === "custom" && period.from && period.to) {
    const [from, to] = period.from <= period.to ? [period.from, period.to] : [period.to, period.from];
    return { from, to, label: `${shortDate(from)} – ${shortDate(to)}`, short: "this period" };
  }
  return null;
}
const inRange = (range) => (m) => !range || (m.date.slice(0, 10) >= range.from && m.date.slice(0, 10) <= range.to);

function periodPickerHtml() {
  const p = insightsPeriod;
  return `
    <div class="chips insights-period" role="group" aria-label="Time period">
      ${INSIGHT_PERIODS.map(o => `<button type="button" class="chip chip--sm" data-insights-period="${o.id}" aria-pressed="${o.id === p.id}">${o.label}</button>`).join("")}
    </div>
    ${p.id === "custom" ? `
      <div class="insights-custom">
        <div class="field"><label class="label" for="insights-from">From</label><input type="date" id="insights-from" value="${escapeHtml(p.from || "")}" max="${todayISODate()}"></div>
        <div class="field"><label class="label" for="insights-to">To</label><input type="date" id="insights-to" value="${escapeHtml(p.to || "")}" max="${todayISODate()}"></div>
      </div>` : ""}`;
}

// --- small building blocks -------------------------------------------------

function statTile(label, value, sub = "") {
  return `
    <div class="stat-tile">
      <p class="label">${label}</p>
      <p class="stat-tile__value">${value}</p>
      ${sub ? `<p class="stat-tile__sub">${sub}</p>` : ""}
    </div>`;
}

function niceMax(v) {
  if (v <= 4) return 4;
  const step = v <= 10 ? 2 : v <= 25 ? 5 : 10;
  return Math.ceil(v / step) * step;
}

const svgText = (s) => escapeHtml(s);

// One shared tooltip, positioned over whichever chart is being touched.
let insightsTip = null;
function showTip(target, html) {
  const wrap = target.closest(".chart");
  if (!insightsTip) {
    insightsTip = document.createElement("div");
    insightsTip.className = "chart-tip";
    insightsTip.setAttribute("role", "status");
  }
  wrap.appendChild(insightsTip);
  insightsTip.innerHTML = html;
  insightsTip.hidden = false;
  const box = target.getBoundingClientRect();
  const wrapBox = wrap.getBoundingClientRect();
  const tipW = insightsTip.offsetWidth;
  const x = Math.min(Math.max(box.left + box.width / 2 - wrapBox.left - tipW / 2, 0), wrapBox.width - tipW);
  insightsTip.style.left = `${x}px`;
  insightsTip.style.top = `${Math.max(box.top - wrapBox.top - insightsTip.offsetHeight - 8, 0)}px`;
}
function hideTip() { if (insightsTip) insightsTip.hidden = true; }

// --- charts ----------------------------------------------------------------

// Stacked columns: weeks × sports. `weeks` = [{ start, counts: {sport: n} }].
// With unit "month", each column is a calendar month starting on `start`.
function weeklyColumnsSvg(weeks, unit = "week") {
  const W = 340, H = 150, padL = 22, padB = 22, padT = 8;
  const plotW = W - padL, plotH = H - padB - padT;
  const totals = weeks.map(w => INSIGHT_SPORTS.reduce((s, k) => s + (w.counts[k] || 0), 0));
  const max = niceMax(Math.max(1, ...totals));
  const band = plotW / weeks.length;
  const barW = Math.min(16, band * 0.62);
  const y = (v) => padT + plotH - (v / max) * plotH;
  const ticks = [0, max / 2, max];

  const grid = ticks.map(t => `
    <line x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}" class="chart-grid"/>
    <text x="${padL - 6}" y="${y(t) + 3}" class="chart-tick" text-anchor="end">${t}</text>`).join("");

  const cols = weeks.map((w, i) => {
    const x = padL + band * i + (band - barW) / 2;
    let base = 0;
    const present = INSIGHT_SPORTS.filter(k => w.counts[k]);
    const segs = present.map((k, j) => {
      const v = w.counts[k];
      const top = y(base + v), bottom = y(base);
      base += v;
      // 2px surface gap between stacked segments; only the top segment is rounded.
      const h = Math.max(bottom - top - (j < present.length - 1 ? 2 : 0), 1);
      const isTop = j === present.length - 1;
      const r = Math.min(4, h, barW / 2);
      const path = isTop
        ? `M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${top + h} Z`
        : `M${x},${top} H${x + barW} V${top + h} H${x} Z`;
      return `<path d="${path}" style="fill:var(--chart-${k})"/>`;
    }).join("");
    const label = present.map(k => `${w.counts[k]} ${sportNames[k].toLowerCase()}`).join(", ") || "Nothing logged";
    const showDate = i === 0 || i === weeks.length - 1 || i === Math.floor(weeks.length / 2);
    return `
      <g>
        ${segs}
        ${showDate ? `<text x="${x + barW / 2}" y="${H - 6}" class="chart-tick" text-anchor="middle">${unit === "month" ? monthYear(w.start) : shortDate(w.start)}</text>` : ""}
        <rect class="chart-hit" x="${padL + band * i}" y="${padT}" width="${band}" height="${plotH}" tabindex="0"
          data-tip="${escapeHtml(`<strong>${unit === "month" ? monthYear(w.start) : `w/c ${shortDate(w.start)}`}</strong><br>${label}`)}"/>
      </g>`;
  }).join("");

  return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="Activities per ${unit} for ${weeks.length} ${unit}s, by sport">${grid}${cols}</svg>`;
}

// A single-series line with optional zero baseline (e.g. score vs par).
// points = [{ x: label, y: number, tip: html }], oldest → newest.
function lineChartSvg(points, { sport, baseline = null, format = (v) => v, invertNote = "" } = {}) {
  const W = 340, H = 150, padL = 30, padR = 30, padB = 22, padT = 14;
  const plotW = W - padL - padR, plotH = H - padB - padT;
  const dataLo = Math.min(...points.map(p => p.y)), dataHi = Math.max(...points.map(p => p.y));
  // Only show the baseline (e.g. par) when the data comes near it; forcing it
  // in for a +15 golfer squashes the whole trend into a strip.
  const reach = (dataHi - dataLo || 2) * 0.5;
  const near = baseline !== null && baseline >= dataLo - reach && baseline <= dataHi + reach;
  let lo = Math.min(dataLo, near ? baseline : dataLo), hi = Math.max(dataHi, near ? baseline : dataHi);
  if (lo === hi) { lo -= 1; hi += 1; }
  const span = hi - lo; lo -= span * 0.12; hi += span * 0.12;
  const x = (i) => padL + (points.length === 1 ? plotW / 2 : (plotW * i) / (points.length - 1));
  const y = (v) => padT + plotH - ((v - lo) / (hi - lo)) * plotH;
  // Ticks at the data's own extremes (rounded); the baseline labels itself.
  const tickVals = [...new Set([Math.round(dataHi), Math.round(dataLo)])].filter(t => !(near && t === baseline));
  const grid = tickVals.map(t => `
    <line x1="${padL}" x2="${W - padR}" y1="${y(t)}" y2="${y(t)}" class="chart-grid"/>
    <text x="${padL - 6}" y="${y(t) + 3}" class="chart-tick" text-anchor="end">${svgText(format(t))}</text>`).join("");
  const base = !near ? "" : `
    <line x1="${padL}" x2="${W - padR}" y1="${y(baseline)}" y2="${y(baseline)}" class="chart-baseline"/>
    <text x="${padL - 6}" y="${y(baseline) + 3}" class="chart-tick" text-anchor="end">${svgText(format(baseline))}</text>`;
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.y)}`).join(" ");
  const last = points[points.length - 1];
  const dots = points.map((p, i) => `
    <circle cx="${x(i)}" cy="${y(p.y)}" r="4" class="chart-dot" style="fill:var(--chart-${sport})"/>
    <rect class="chart-hit" x="${x(i) - Math.max(plotW / points.length, 24) / 2}" y="${padT}" width="${Math.max(plotW / points.length, 24)}" height="${plotH}" tabindex="0" data-tip="${escapeHtml(p.tip)}"/>`).join("");
  const firstLabel = `<text x="${x(0)}" y="${H - 6}" class="chart-tick" text-anchor="start">${svgText(points[0].x)}</text>`;
  const lastLabel = points.length > 1 ? `<text x="${x(points.length - 1)}" y="${H - 6}" class="chart-tick" text-anchor="end">${svgText(last.x)}</text>` : "";
  return `
    <svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="${escapeHtml(invertNote)}">
      ${grid}${base}
      <path d="${d}" class="chart-line" style="stroke:var(--chart-${sport})"/>
      ${dots}
      <text x="${x(points.length - 1) + 8}" y="${y(last.y) - 8}" class="chart-value" text-anchor="${points.length > 1 ? "end" : "start"}">${svgText(format(last.y))}</text>
      ${firstLabel}${lastLabel}
    </svg>`;
}

// Horizontal bars, one hue (magnitude, not identity).
function rankedBarsHtml(rows, sport, unit) {
  const max = Math.max(...rows.map(r => r.value), 1);
  return `<div class="ranked">${rows.map(r => `
    <div class="ranked__row">
      <span class="ranked__name">${escapeHtml(r.name)}</span>
      <span class="ranked__track"><span class="ranked__bar" style="width:${Math.max((r.value / max) * 100, 3)}%;background:var(--chart-${sport})"></span></span>
      <span class="ranked__value num">${r.value}${unit ? ` ${unit}` : ""}</span>
    </div>`).join("")}</div>`;
}

const tableView = (summary, head, rows) => `
  <details class="chart-table">
    <summary>${summary}</summary>
    <table>
      <thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody>
    </table>
  </details>`;

// --- sections ----------------------------------------------------------------

// `all` is every activity (streaks always count all time: a streak is about
// now); `list` is the chosen period's.
function overviewHtml(all, list = all, range = null) {
  if (range) return periodOverviewHtml(all, list, range);
  const today = todayISODate();
  const thisMonth = monthKey(today);
  const lastMonthDate = parseIso(today); lastMonthDate.setDate(1); lastMonthDate.setMonth(lastMonthDate.getMonth() - 1);
  const lastMonth = monthKey(isoDate(lastMonthDate));
  const nThis = all.filter(m => monthKey(m.date) === thisMonth).length;
  const nLast = all.filter(m => monthKey(m.date) === lastMonth).length;
  const diff = nThis - nLast;
  const { current, best } = weekStreaks(all.map(m => m.date));
  const nYear = all.filter(m => m.date.slice(0, 4) === today.slice(0, 4)).length;

  // last 12 weeks, oldest → newest
  const thisWeek = weekStartIso(today);
  const weeks = Array.from({ length: 12 }, (_, i) => ({ start: addDaysIso(thisWeek, -7 * (11 - i)), counts: {} }));
  const byStart = new Map(weeks.map(w => [w.start, w]));
  all.forEach(m => {
    const w = byStart.get(weekStartIso(m.date));
    if (w && INSIGHT_SPORTS.includes(m.sport)) w.counts[m.sport] = (w.counts[m.sport] || 0) + 1;
  });
  const used = INSIGHT_SPORTS.filter(k => weeks.some(w => w.counts[k]));
  const totalsBySport = Object.fromEntries(used.map(k => [k, weeks.reduce((s, w) => s + (w.counts[k] || 0), 0)]));

  // Two blocks, so Insights can show, hide and order them separately.
  return {
    summary: `
    <div class="stat-grid">
      ${statTile("This month", nThis, diff === 0 ? `Same as ${monthName(lastMonth)}` : `${diff > 0 ? "+" : "−"}${Math.abs(diff)} vs ${monthName(lastMonth)}`)}
      ${statTile("Week streak", current, current ? `week${current === 1 ? "" : "s"} in a row` : "Log something to start one")}
      ${statTile("Best streak", best, `week${best === 1 ? "" : "s"}`)}
      ${statTile(`In ${today.slice(0, 4)}`, nYear, `activit${nYear === 1 ? "y" : "ies"}`)}
    </div>`,
    activity: `
    <div class="card chart">
      <div class="card-head">
        <p class="label">Last 12 weeks</p>
        <p class="label">Activities</p>
      </div>
      ${used.length ? `
        <div class="chart-legend">
          ${used.map(k => `<span><i style="background:var(--chart-${k})"></i>${sportNames[k]} <span class="num">${totalsBySport[k]}</span></span>`).join("")}
        </div>
        ${weeklyColumnsSvg(weeks)}
        ${tableView("Show as table", ["Week of", ...used.map(k => sportNames[k])], weeks.map(w => [shortDate(w.start), ...used.map(k => w.counts[k] || 0)]))}
      ` : `<p class="empty-state" style="padding:12px 8px;">Nothing in the last 12 weeks.</p>`}
    </div>`
  };
}

// Overview for a chosen period: how many, how that compares with the same
// length of time just before, how many of its weeks had something, and the
// activity chart across the period (weekly up to 16 weeks, monthly beyond).
function periodOverviewHtml(all, list, range) {
  const { current, best } = weekStreaks(all.map(m => m.date));
  const days = Math.round((parseIso(range.to) - parseIso(range.from)) / 86400000) + 1;
  const prevTo = addDaysIso(range.from, -1), prevFrom = addDaysIso(range.from, -days);
  const nPrev = all.filter(inRange({ from: prevFrom, to: prevTo })).length;
  const diff = list.length - nPrev;

  const firstWeek = weekStartIso(range.from), lastWeek = weekStartIso(range.to);
  const nWeeks = Math.round((parseIso(lastWeek) - parseIso(firstWeek)) / (7 * 86400000)) + 1;
  const activeWeeks = new Set(list.map(m => weekStartIso(m.date))).size;

  const unit = nWeeks > 16 ? "month" : "week";
  const cols = [];
  if (unit === "week") {
    for (let w = firstWeek; w <= lastWeek; w = addDaysIso(w, 7)) cols.push({ start: w, counts: {} });
  } else {
    const c = parseIso(range.from.slice(0, 7) + "-01");
    while (isoDate(c) <= range.to) { cols.push({ start: isoDate(c), counts: {} }); c.setMonth(c.getMonth() + 1); }
  }
  const keyOf = unit === "week" ? weekStartIso : (s) => s.slice(0, 7) + "-01";
  const byStart = new Map(cols.map(w => [w.start, w]));
  list.forEach(m => {
    const w = byStart.get(keyOf(m.date.slice(0, 10)));
    if (w && INSIGHT_SPORTS.includes(m.sport)) w.counts[m.sport] = (w.counts[m.sport] || 0) + 1;
  });
  const used = INSIGHT_SPORTS.filter(k => cols.some(w => w.counts[k]));
  const totalsBySport = Object.fromEntries(used.map(k => [k, cols.reduce((s, w) => s + (w.counts[k] || 0), 0)]));

  // Two blocks, so Insights can show, hide and order them separately.
  return {
    summary: `
    <div class="stat-grid">
      ${statTile("Activities", list.length, diff === 0 ? "Same as the period before" : `${diff > 0 ? "+" : "−"}${Math.abs(diff)} vs the period before`)}
      ${statTile("Active weeks", activeWeeks, `of ${nWeeks}`)}
      ${statTile("Week streak", current, current ? `week${current === 1 ? "" : "s"} in a row` : "Log something to start one")}
      ${statTile("Best streak", best, `week${best === 1 ? "" : "s"}, all time`)}
    </div>`,
    activity: `
    <div class="card chart">
      <div class="card-head">
        <p class="label">${unit === "week" ? "By week" : "By month"}</p>
        <p class="label">Activities</p>
      </div>
      ${used.length ? `
        <div class="chart-legend">
          ${used.map(k => `<span><i style="background:var(--chart-${k})"></i>${sportNames[k]} <span class="num">${totalsBySport[k]}</span></span>`).join("")}
        </div>
        ${weeklyColumnsSvg(cols, unit)}
        ${tableView("Show as table", [unit === "week" ? "Week of" : "Month", ...used.map(k => sportNames[k])], cols.map(w => [unit === "week" ? shortDate(w.start) : monthYear(w.start), ...used.map(k => w.counts[k] || 0)]))}
      ` : `<p class="empty-state" style="padding:12px 8px;">Nothing logged in ${escapeHtml(range.label)}.</p>`}
    </div>`
  };
}

function footballHtml(list) {
  const played = list.filter(m => Number.isFinite(m.goalsFor) && Number.isFinite(m.goalsAgainst));
  const w = played.filter(m => m.goalsFor > m.goalsAgainst).length;
  const d = played.filter(m => m.goalsFor === m.goalsAgainst).length;
  const l = played.length - w - d;
  const goals = list.reduce((s, m) => s + (Number(m.goals) || 0), 0);
  const assists = list.reduce((s, m) => s + (Number(m.assists) || 0), 0);
  const rated = list.filter(m => Number.isFinite(Number(m.matchRating)) && m.matchRating !== null && m.matchRating !== "");
  const avgRating = rated.length ? (rated.reduce((s, m) => s + Number(m.matchRating), 0) / rated.length).toFixed(1) : "–";
  const form = [...played].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5).reverse();
  const outcome = (m) => (m.goalsFor > m.goalsAgainst ? "W" : m.goalsFor < m.goalsAgainst ? "L" : "D");
  return `
    <section class="insight-section" data-sport="football">
      <p class="eyebrow">Football</p>
      <div class="stat-grid">
        ${statTile("Played", list.length)}
        ${statTile("Record", `${w}–${d}–${l}`, "W–D–L")}
        ${statTile("Goals", goals, `${list.length ? (goals / list.length).toFixed(2) : 0} a game`)}
        ${statTile("Assists", assists)}
      </div>
      <div class="card insight-row">
        <div><p class="label">Last ${form.length}</p>
          <div class="form-strip" style="margin-top:8px;">${form.map(m => `<span class="form-pip" data-outcome="${outcome(m)}" title="${escapeHtml(`${m.opponent || "Unknown"} ${m.goalsFor}–${m.goalsAgainst}`)}">${outcome(m)}</span>`).join("") || `<span class="label">No results yet</span>`}</div>
        </div>
        <div style="text-align:right;"><p class="label">Avg rating</p><p class="stat-tile__value">${avgRating}</p></div>
      </div>
    </section>`;
}

function golfHtml(list) {
  // Practice sessions have no score, so they never enter round stats; they
  // get their own tiles at the end of the section instead.
  const practiceHtml = golfPracticeTilesHtml(list.filter(m => m.golfKind === "practice"));
  // Team scores (foursomes, scramble) would skew your own averages.
  const rounds = list.filter(m => m.golfKind !== "practice" && !m.teamScore && Number.isFinite(m.strokes) && Number.isFinite(m.par) && m.par > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const matchHtml = typeof golfMatchInsightsHtml === "function" ? golfMatchInsightsHtml(list) : "";
  if (!rounds.length) {
    return practiceHtml || matchHtml ? `<section class="insight-section" data-sport="golf"><p class="eyebrow">Golf</p>${matchHtml}${practiceHtml}</section>` : "";
  }
  const vs = (m) => m.strokes - m.par;
  const fmt = (v) => (v === 0 ? "E" : v > 0 ? `+${v}` : `${v}`);
  const best = rounds.reduce((b, m) => (vs(m) < vs(b) ? m : b));
  const avg = rounds.reduce((s, m) => s + vs(m), 0) / rounds.length;
  const recent = rounds.slice(-12);
  const recentAvg = recent.slice(-5).reduce((s, m) => s + vs(m), 0) / Math.min(5, recent.length);
  const birdies = rounds.reduce((s, m) => s + (m.holes || []).filter(h => h.strokes && h.par && h.strokes < h.par).length, 0);
  const withHoles = rounds.filter(m => (m.holes || []).length).length;
  const points = recent.map(m => ({
    x: shortDate(m.date), y: vs(m),
    tip: `<strong>${escapeHtml(m.courseName || "Round")}</strong><br>${shortDate(m.date)} · ${m.strokes} (${fmt(vs(m))})${m.holesPlayed && m.holesPlayed !== 18 ? ` · ${m.holesPlayed} holes` : ""}`
  }));
  return `
    <section class="insight-section" data-sport="golf">
      <p class="eyebrow">Golf</p>
      <div class="stat-grid">
        ${statTile("Rounds", rounds.length)}
        ${statTile("Average", fmt(Math.round(avg * 10) / 10), "vs par")}
        ${statTile("Last 5", fmt(Math.round(recentAvg * 10) / 10), recentAvg < avg ? "better than avg" : recentAvg > avg ? "worse than avg" : "on your avg")}
        ${statTile("Best", fmt(vs(best)), `${escapeHtml(best.courseName || "")}${best.courseName ? " · " : ""}${shortDate(best.date)}`)}
      </div>
      ${stablefordTilesHtml(rounds)}
      ${recent.length >= 2 ? `
        <div class="card chart">
          <div class="card-head"><p class="label">Score vs par · last ${recent.length} rounds</p><p class="label">Lower is better</p></div>
          ${lineChartSvg(points, { sport: "golf", baseline: 0, format: fmt, invertNote: `Score versus par for the last ${recent.length} rounds` })}
          ${tableView("Show as table", ["Date", "Course", "Score", "vs par"], [...recent].reverse().map(m => [shortDate(m.date), escapeHtml(m.courseName || ""), m.strokes, fmt(vs(m))]))}
        </div>` : ""}
      ${withHoles ? `<p class="insight-note">${birdies} birdie${birdies === 1 ? "" : "s"} or better across ${withHoles} round${withHoles === 1 ? "" : "s"} with hole-by-hole scores.</p>` : ""}
      ${matchHtml}
      ${practiceHtml}
    </section>`;
}

// Practice: how often, how many balls, and which clubs get the work.
function golfPracticeTilesHtml(sessions) {
  if (!sessions.length) return "";
  const thisMonth = monthKey(todayISODate());
  const monthCount = sessions.filter(m => monthKey(m.date) === thisMonth).length;
  const balls = sessions.reduce((s, m) => s + (Number.isFinite(m.totalBalls) ? m.totalBalls : 0), 0);
  const byClub = new Map();
  sessions.forEach(m => (m.clubs || []).forEach(c => {
    const key = String(c.club || "").trim();
    if (key) byClub.set(key, (byClub.get(key) || 0) + (Number(c.balls) || 0));
  }));
  const top = [...byClub.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  return `
      <p class="label" style="margin-top:16px;">Practice</p>
      <div class="stat-grid">
        ${statTile("Sessions", sessions.length, `${monthCount} this month`)}
        ${statTile("Balls hit", balls.toLocaleString("en-GB"))}
      </div>
      ${top.length ? `<p class="insight-note">Most practised: ${top.slice(0, 3).map(([club, n]) => `${escapeHtml(club)} (${n})`).join(", ")}.</p>` : ""}`;
}

// Stableford: 18-hole rounds only, so totals are comparable.
function stablefordTilesHtml(rounds) {
  const scored = rounds.filter(m => Number.isFinite(m.stablefordPoints) && (m.holesPlayed || (m.holes || []).length) === 18);
  if (!scored.length) return "";
  const avg = scored.reduce((s, m) => s + m.stablefordPoints, 0) / scored.length;
  const best = scored.reduce((b, m) => (m.stablefordPoints > b.stablefordPoints ? m : b));
  return `
      <div class="stat-grid">
        ${statTile("Stableford avg", (Math.round(avg * 10) / 10).toString(), `${scored.length} round${scored.length === 1 ? "" : "s"} of 18`)}
        ${statTile("Best Stableford", best.stablefordPoints, `${escapeHtml(best.courseName || "")}${best.courseName ? " · " : ""}${shortDate(best.date)}`)}
      </div>`;
}

function gymHtml(list) {
  const sessions = [...list].sort((a, b) => a.date.localeCompare(b.date));
  const sets = sessions.flatMap(m => (m.sets || []).map(s => ({ ...s, date: m.date })));
  const thisMonth = monthKey(todayISODate());
  const monthSessions = sessions.filter(m => monthKey(m.date) === thisMonth).length;
  // Counted the way the session page counts: one per row (rounds don't
  // multiply it), and a timer block isn't sets at all.
  const setCount = sessions.reduce((n, m) => n + gymCounts(m.sets).sets, 0);

  // muscle groups by number of sets (case-insensitive, keeps first spelling)
  const groups = new Map();
  sets.forEach(s => {
    const g = String(s.muscleGroup || "").trim();
    if (!g) return;
    const key = g.toLowerCase();
    const row = groups.get(key) || { name: g[0].toUpperCase() + g.slice(1), value: 0 };
    row.value++;
    groups.set(key, row);
  });
  const topGroups = [...groups.values()].sort((a, b) => b.value - a.value).slice(0, 5);

  // progress on the most-logged weighted exercise: heaviest set per session
  const byExercise = new Map();
  sets.filter(s => s.measure !== "time" && Number(s.weight) > 0 && s.exercise).forEach(s => {
    const key = s.exercise.trim().toLowerCase();
    const e = byExercise.get(key) || { name: s.exercise.trim(), days: new Map() };
    e.days.set(s.date, Math.max(e.days.get(s.date) || 0, Number(s.weight)));
    byExercise.set(key, e);
  });
  const top = [...byExercise.values()].sort((a, b) => b.days.size - a.days.size)[0];
  const progress = top && top.days.size >= 2
    ? [...top.days.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-12)
    : null;

  // Core and stretch have a tile of their own, so they aren't cardio time,
  // and don't drag down sets a session.
  const quick = sessions.flatMap(m => gymCounts(m.sets).quick);
  const quickSecs = quick.reduce((s, b) => s + (Number(b.work) || 0), 0);
  // Garmin sessions have a time but usually no sets, so they don't drag it
  // down either.
  const full = sessions.filter(m => !gymQuickOnly(m.sets) && !(m.sessionSeconds && !m.sets.length)).length;
  const garminSecs = sessions.reduce((s, m) => s + (m.sessionSeconds || 0), 0);
  const km = sets.reduce((s, x) => s + (x.measure === "time" ? Number(x.distance) || 0 : 0), 0);
  const secs = sets.reduce((s, x) => s + (x.measure === "time" && !isGymQuick(x.block) ? Number(x.duration) || 0 : 0), 0);

  return `
    <section class="insight-section" data-sport="gym">
      <p class="eyebrow">Gym</p>
      <div class="stat-grid">
        ${statTile("Sessions", sessions.length, `${monthSessions} this month`)}
        ${setCount || !garminSecs ? statTile("Sets", setCount, full ? `${(setCount / full).toFixed(1)} a session` : "") : ""}
        ${garminSecs ? statTile("Session time", formatDuration(garminSecs), "from Garmin") : ""}
        ${km ? statTile("Distance", km.toLocaleString("en-GB", { maximumFractionDigits: 1 }), "km logged") : ""}
        ${secs ? statTile("Cardio time", formatDuration(secs)) : ""}
        ${quickSecs ? statTile("Core & stretch", `${Math.round(quickSecs / 60)} min`, `${quick.length} time${quick.length === 1 ? "" : "s"}`) : ""}
      </div>
      ${topGroups.length ? `
        <div class="card">
          <div class="card-head"><p class="label">Most trained</p><p class="label">Sets</p></div>
          ${rankedBarsHtml(topGroups, "gym", "")}
        </div>` : ""}
      ${progress ? `
        <div class="card chart">
          <div class="card-head"><p class="label">${escapeHtml(top.name)} · heaviest set</p><p class="label">kg</p></div>
          ${lineChartSvg(progress.map(([date, w]) => ({ x: shortDate(date), y: w, tip: `<strong>${escapeHtml(top.name)}</strong><br>${shortDate(date)} · ${w} kg` })), { sport: "gym", format: (v) => `${v}`, invertNote: `Heaviest ${top.name} set per session` })}
          ${tableView("Show as table", ["Date", "Heaviest (kg)"], [...progress].reverse().map(([date, w]) => [shortDate(date), w]))}
        </div>` : ""}
    </section>`;
}

function cricketHtml(list) {
  const runs = list.reduce((s, m) => s + (Number(m.runsScored) || 0), 0);
  const wickets = list.reduce((s, m) => s + (Number(m.wicketsTaken) || 0), 0);
  const high = Math.max(0, ...list.map(m => Number(m.runsScored) || 0));
  return `
    <section class="insight-section" data-sport="cricket">
      <p class="eyebrow">Cricket</p>
      <div class="stat-grid">
        ${statTile("Matches", list.length)}
        ${statTile("Runs", runs, `high score ${high}`)}
        ${statTile("Wickets", wickets)}
      </div>
    </section>`;
}

// --- Personalise: which blocks show, in what order -------------------------
//
// Saved per device (like the period and theme). New blocks added to the app
// later slot in at the end, shown, so nobody misses them.

const INSIGHT_BLOCKS = [
  { id: "year", label: "Year in sport banner" },
  { id: "summary", label: "Summary tiles", hint: "This month, streaks, totals" },
  { id: "activity", label: "Activity chart", hint: "By week or month, by sport" },
  { id: "football", label: "Football" },
  { id: "golf", label: "Golf", hint: "Rounds, Stableford, match play, practice" },
  { id: "clubs", label: "Club distances", hint: "Average carry, all time" },
  { id: "gym", label: "Gym" },
  { id: "cricket", label: "Cricket" },
  { id: "squash", label: "Squash" },
  { id: "run", label: "Run" },
  { id: "ride", label: "Ride" },
  { id: "swim", label: "Swim" }
];
const INSIGHTS_LAYOUT_KEY = "insightsLayout";

function insightsLayout() {
  const ids = INSIGHT_BLOCKS.map(b => b.id);
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(INSIGHTS_LAYOUT_KEY) || "null"); } catch (_) { /* unreadable: defaults */ }
  const order = (saved?.order || []).filter(id => ids.includes(id));
  // A block added since the layout was saved goes where it would be by
  // default, after the block before it, not at the bottom out of sight.
  ids.forEach((id, i) => { if (!order.includes(id)) order.splice(i ? order.indexOf(ids[i - 1]) + 1 : 0, 0, id); });
  const hidden = (saved?.hidden || []).filter(id => ids.includes(id));
  return { order, hidden };
}
function saveInsightsLayout(layout) {
  try { localStorage.setItem(INSIGHTS_LAYOUT_KEY, JSON.stringify(layout)); } catch (_) { /* storage blocked: this visit only */ }
}

let insightsSheet = null;
// `blocks`: what the tab has right now, so blocks with nothing to show yet
// can say so instead of looking broken when ticked.
function openInsightsCustomise(blocks) {
  let layout = insightsLayout();
  if (!insightsSheet) {
    insightsSheet = document.createElement("div");
    insightsSheet.className = "sheet";
    insightsSheet.hidden = true;
    insightsSheet.innerHTML = `
      <div class="sheet__backdrop" data-close-insights-sheet></div>
      <div class="sheet__panel" role="dialog" aria-modal="true" aria-labelledby="insights-sheet-title">
        <div class="sheet__head">
          <h2 id="insights-sheet-title" class="sheet__title">Customise Stats</h2>
          <button type="button" class="btn btn--sm" data-close-insights-sheet>Done</button>
        </div>
        <p class="insight-note" style="margin:0 0 8px;">Tick what to show; move things up or down. Saved on this device.</p>
        <ul class="ins-layout" role="list"></ul>
        <button type="button" class="btn btn--ghost btn--sm" data-insights-reset style="margin-top:12px;">Reset to default</button>
      </div>`;
    document.body.appendChild(insightsSheet);
    insightsSheet.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  }
  const list = insightsSheet.querySelector(".ins-layout");
  const paint = (focusSel) => {
    list.innerHTML = layout.order.map((id, i) => {
      const b = INSIGHT_BLOCKS.find(x => x.id === id);
      const shown = !layout.hidden.includes(id);
      const empty = !blocks[id];
      return `
        <li class="ins-layout__row${shown ? "" : " is-hidden"}">
          <label class="ins-layout__label">
            <input type="checkbox" data-ins-toggle="${id}" ${shown ? "checked" : ""}>
            <span><span class="ins-layout__name">${b.label}</span>${b.hint || empty ? `<span class="label">${empty ? "Nothing to show yet" : b.hint}</span>` : ""}</span>
          </label>
          <button type="button" class="ins-layout__move" data-ins-move="${id}:-1" aria-label="Move ${b.label} up" ${i === 0 ? "disabled" : ""}>↑</button>
          <button type="button" class="ins-layout__move" data-ins-move="${id}:1" aria-label="Move ${b.label} down" ${i === layout.order.length - 1 ? "disabled" : ""}>↓</button>
        </li>`;
    }).join("");
    if (focusSel) list.querySelector(focusSel)?.focus();
  };
  const commit = (focusSel) => { saveInsightsLayout(layout); paint(focusSel); renderInsights(); };
  const close = () => {
    insightsSheet.classList.remove("is-open");
    insightsSheet.hidden = true;
    matchList.querySelector("[data-insights-customise]")?.focus();
  };
  // Fresh handler each open (replacing the last), so taps never double up.
  insightsSheet.onclick = (event) => {
    if (event.target.closest("[data-close-insights-sheet]")) { close(); return; }
    if (event.target.closest("[data-insights-reset]")) {
      layout = { order: INSIGHT_BLOCKS.map(b => b.id), hidden: [] };
      commit();
      return;
    }
    const mv = event.target.closest("[data-ins-move]");
    if (mv) {
      const [id, d] = mv.dataset.insMove.split(":");
      const i = layout.order.indexOf(id), j = i + Number(d);
      if (j < 0 || j >= layout.order.length) return;
      [layout.order[i], layout.order[j]] = [layout.order[j], layout.order[i]];
      // Keep focus on the same button as it moves, unless it hit an end.
      const edge = j === 0 || j === layout.order.length - 1;
      commit(edge ? `[data-ins-move="${id}:${-Number(d)}"]` : `[data-ins-move="${id}:${d}"]`);
    }
  };
  insightsSheet.onchange = (event) => {
    const id = event.target.dataset.insToggle;
    if (!id) return;
    layout.hidden = event.target.checked ? layout.hidden.filter(x => x !== id) : [...layout.hidden, id];
    commit(`[data-ins-toggle="${id}"]`);
  };
  paint();
  insightsSheet.hidden = false;
  requestAnimationFrame(() => insightsSheet.classList.add("is-open"));
  list.querySelector("input")?.focus();
}

// Squash: record, win rate, games, and who you play most.
function squashHtml(list) {
  const ms = [...list].sort((a, b) => a.date.localeCompare(b.date));
  const w = ms.filter(m => m.gamesWon > m.gamesLost).length;
  const l = ms.filter(m => m.gamesWon < m.gamesLost).length;
  const gw = ms.reduce((s, m) => s + (Number(m.gamesWon) || 0), 0);
  const gl = ms.reduce((s, m) => s + (Number(m.gamesLost) || 0), 0);
  const form = ms.slice(-5).map(m => (m.gamesWon > m.gamesLost ? "W" : m.gamesWon < m.gamesLost ? "L" : "D"));
  const byOpp = new Map();
  ms.forEach(m => {
    const k = String(m.opponent || "").trim();
    if (!k) return;
    const r = byOpp.get(k) || { name: k, w: 0, l: 0 };
    if (m.gamesWon > m.gamesLost) r.w++; else if (m.gamesWon < m.gamesLost) r.l++;
    byOpp.set(k, r);
  });
  const rivals = [...byOpp.values()].sort((a, b) => (b.w + b.l) - (a.w + a.l)).slice(0, 3);
  return `
    <section class="insight-section" data-sport="squash">
      <p class="eyebrow">Squash</p>
      <div class="stat-grid">
        ${statTile("Matches", ms.length)}
        ${statTile("Record", `${w}–${l}`, "W–L")}
        ${statTile("Win rate", `${Math.round((w / ms.length) * 100)}%`)}
        ${statTile("Games", `${gw}–${gl}`, "won–lost")}
      </div>
      ${form.length ? `<p class="insight-note">Last ${form.length}: ${form.join(" ")}.</p>` : ""}
      ${rivals.length ? `<p class="insight-note">Most played: ${rivals.map(r => `${escapeHtml(r.name)} ${r.w}–${r.l}`).join(" · ")}.</p>` : ""}
    </section>`;
}

// The activities worth counting, for Stats and Goals.
function insightsActivities() {
  // One malformed row shouldn't take the whole tab down: anything without a
  // usable date is left out.
  // Rows whose detail row never saved (an old half-failed save) aren't real
  // activities, so they don't count towards streaks or totals either.
  const hasDetails = (m) =>
    m.sport === "gym" ? Array.isArray(m.sets)
    : m.sport === "golf" ? m.strokes !== undefined || m.golfKind === "practice"
    : m.sport === "squash" ? m.gamesWon !== undefined
    : isCardio(m.sport) ? m.durationLabel !== undefined
    : m.sport === "football" || m.sport === "cricket" ? m.opponent !== undefined || m.goalsFor !== undefined || m.runsScored !== undefined
    : true;
  return matches.filter(m => typeof m.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(m.date) && hasDetails(m));
}

function renderInsights() {
  viewLabel.textContent = "Stats";
  viewTitle.textContent = "Your stats";
  const all = insightsActivities();
  if (!all.length) {
    matchList.innerHTML = `<div class="card" style="text-align:center;"><p class="stat-value">Nothing to show yet</p>
      <p style="font:var(--t-body);color:var(--muted);margin-top:6px;">Log an activity with the + button and your stats will build up here.</p></div>`;
    return;
  }
  const range = insightsRange();
  const inPeriod = all.filter(inRange(range));
  const bySport = (k) => inPeriod.filter(m => m.sport === k);
  // Each sport section is a block of its own (see the layout below).
  const sportBlocks = {};
  [["football", footballHtml], ["golf", golfHtml], ["gym", gymHtml], ["cricket", cricketHtml], ["squash", squashHtml],
   ...Object.keys(CARDIO).map(k => [k, (l) => cardioInsightsHtml(k, l)])].forEach(([k, fn]) => {
    const list = bySport(k);
    if (!list.length) return;
    try { sportBlocks[k] = fn(list); } catch (err) { console.error(`Insights: ${k} section failed`, err); }
  });

  let overview = {};
  try { overview = overviewHtml(all, inPeriod, range); } catch (err) { console.error("Insights: overview failed", err); }
  const empty = range && !inPeriod.length
    ? `<p class="empty-state" style="padding:12px 8px;">No activities in ${escapeHtml(range.label)}. Try a longer period.</p>` : "";
  // "Your 2026 in sport" banner, whatever period is picked (it's about the year).
  let banner = "";
  try { banner = typeof yisBannerHtml === "function" ? yisBannerHtml(all) : ""; } catch (err) { console.error("Insights: year banner failed", err); }
  let clubs = "";
  try { clubs = clubsCardHtml(all); } catch (err) { console.error("Insights: club distances failed", err); }
  // Blocks in the order (and with the ones hidden) set under "Customise".
  const blocks = { clubs, year: banner, summary: overview.summary || "", activity: overview.activity || "", ...(empty ? {} : sportBlocks) };
  const layout = insightsLayout();
  const body = layout.order.filter(id => !layout.hidden.includes(id) && blocks[id]).map(id => blocks[id]).join("");
  const hiddenWithData = layout.hidden.filter(id => blocks[id]).length;
  matchList.innerHTML = `<div class="insights">
    <div class="insights-top">${periodPickerHtml()}</div>
    ${body}
    <div class="insights-customise">
      <button type="button" class="btn btn--ghost btn--sm" data-insights-customise>Customise this page</button>
      ${hiddenWithData ? `<p class="insight-note">${hiddenWithData} hidden.</p>` : ""}
    </div>
  </div>`;
  matchList.querySelector("[data-insights-customise]").addEventListener("click", () => openInsightsCustomise(blocks));
  clubsWireCard(all);

  // The picker is redrawn with the tab, so these are fresh elements each
  // time and can't pick up duplicate listeners.
  matchList.querySelectorAll("[data-insights-period]").forEach(btn => btn.addEventListener("click", () => {
    const id = btn.dataset.insightsPeriod;
    if (id === "custom") {
      // Start a custom range from whatever was showing, so it isn't blank.
      const r = insightsRange() || { from: addDaysIso(todayISODate(), -29), to: todayISODate() };
      insightsPeriod = { id, from: insightsPeriod.from || r.from, to: insightsPeriod.to || r.to };
    } else insightsPeriod = { ...insightsPeriod, id };
    saveInsightsPeriod();
    renderInsights();
  }));
  ["from", "to"].forEach(k => {
    const input = document.getElementById(`insights-${k}`);
    if (input) input.addEventListener("change", () => {
      if (!input.value) return;
      insightsPeriod = { ...insightsPeriod, [k]: input.value };
      saveInsightsPeriod();
      renderInsights();
    });
  });

  // Bigger & clearer: charts start folded behind "Show chart" so the screen
  // leads with a few big numbers.
  if (isClearMode()) {
    matchList.querySelectorAll(".card.chart").forEach(card => {
      const body = [...card.children].filter(el => !el.classList.contains("card-head"));
      if (!body.length) return;
      const fold = document.createElement("details");
      fold.className = "chart-collapse";
      fold.innerHTML = "<summary>Show chart</summary>";
      body.forEach(el => fold.appendChild(el));
      card.appendChild(fold);
      fold.addEventListener("toggle", () => {
        fold.querySelector("summary").textContent = fold.open ? "Hide chart" : "Show chart";
      });
    });
  }

  insightsWireTips(matchList);
}

// Tooltips: hover on desktop, tap on phones, focus for keyboards.
function insightsWireTips(root) {
  root.querySelectorAll(".chart-hit").forEach(el => {
    const show = () => showTip(el, el.dataset.tip);
    el.addEventListener("pointerenter", show);
    el.addEventListener("pointerdown", show);
    el.addEventListener("focus", show);
    el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hideTip(); });
    el.addEventListener("blur", hideTip);
  });
}
