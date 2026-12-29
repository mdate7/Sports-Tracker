// "Year in sport": a Wrapped-style run of full-screen cards about one
// calendar year of your activities, opened from the banner at the top of
// Insights. Loads after insights.js and uses its date helpers, weekStreaks
// and the golf match record at run time. Functions are prefixed `yis`.
//
// Tap the right of the screen (or swipe left, or →) for the next card, the
// left for the previous; Esc or Close shuts it. Cards don't auto-advance, so
// there's time to read them, and every card is real text for screen readers.

const YIS_MIN_ACTIVITIES = 3; // fewer than this and there isn't a story to tell
let yisState = null;          // { year, cards, index, returnFocus }

// The year to offer: this one, except in January, when last year is the
// one worth looking back on (if it has enough in it).
function yisYear(list) {
  const today = todayISODate();
  const y = Number(today.slice(0, 4));
  const count = (yr) => list.filter(m => m.date.startsWith(String(yr))).length;
  if (today.slice(5, 7) === "01" && count(y - 1) >= YIS_MIN_ACTIVITIES) return y - 1;
  return count(y) >= YIS_MIN_ACTIVITIES ? y : null;
}

function yisBannerHtml(all) {
  const year = yisYear(all);
  if (!year) return "";
  return `
    <button type="button" class="card yis-banner" data-yis-open="${year}">
      <span class="yis-banner__year num">${year}</span>
      <span class="yis-banner__text"><span class="yis-banner__title">Your ${year} in sport</span>
      <span class="label">Your year, a card at a time</span></span>
      <span class="yis-banner__go" aria-hidden="true">▶</span>
    </button>`;
}

// --- The numbers ------------------------------------------------------------------

const yisPlural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

function yisTitleOf(m) {
  if (m.sport === "football") return m.opponent ? `v ${m.opponent}` : "Football";
  if (m.sport === "cricket" || m.sport === "squash") return m.opponent ? `v ${m.opponent}` : sportNames[m.sport];
  if (m.sport === "golf") return m.golfKind === "practice" ? "Golf practice" : (m.courseName || "Golf");
  if (isCardio(m.sport)) return cardioTitle(m);
  if (m.sport === "gym") return m.sessionName || (typeof gymTypeLabel === "function" ? gymTypeLabel(m.type) : "") || "Gym";
  return sportNames[m.sport] || "Activity";
}

function yisCards(all, year) {
  const list = all.filter(m => m.date.startsWith(String(year))).sort((a, b) => a.date.localeCompare(b.date));
  const cards = [];
  const sports = INSIGHT_SPORTS.filter(s => list.some(m => m.sport === s));
  const days = new Set(list.map(m => m.date.slice(0, 10))).size;
  const weeks = new Set(list.map(m => weekStartIso(m.date.slice(0, 10)))).size;
  const streak = weekStreaks(list.map(m => m.date.slice(0, 10))).best;

  // 1. Intro
  cards.push({
    sport: sports.length === 1 ? sports[0] : "",
    html: `
      <p class="yis-kicker">Your year in sport</p>
      <p class="yis-mega num">${year}</p>
      <p class="yis-lead">${yisPlural(list.length, "activity", "activities")} across ${yisPlural(sports.length, "sport")}.</p>
      <p class="yis-hint">Tap the right side to go on</p>`
  });

  // 2. Showing up
  cards.push({
    sport: "",
    html: `
      <p class="yis-kicker">You showed up</p>
      <p class="yis-mega num">${days}</p>
      <p class="yis-lead">${days === 1 ? "day" : "different days"} with something logged, in ${yisPlural(weeks, "week")} of the year.</p>
      ${streak > 1 ? `<p class="yis-stat"><span class="num">${streak}</span> weeks in a row was your longest streak.</p>` : ""}`
  });

  // 3. Busiest month, with the whole year as a little bar chart
  const perMonth = Array.from({ length: 12 }, (_, i) => list.filter(m => Number(m.date.slice(5, 7)) === i + 1).length);
  const peak = Math.max(...perMonth);
  const peakIdx = perMonth.indexOf(peak);
  const monthLong = (i) => new Date(year, i, 1).toLocaleDateString("en-GB", { month: "long" });
  cards.push({
    sport: "",
    html: `
      <p class="yis-kicker">Busiest month</p>
      <p class="yis-big">${monthLong(peakIdx)}</p>
      <p class="yis-lead">${yisPlural(peak, "activity", "activities")}.</p>
      <div class="yis-months" role="img" aria-label="${perMonth.map((n, i) => `${monthLong(i)} ${n}`).join(", ")}">
        ${perMonth.map((n, i) => `<span class="yis-months__col${i === peakIdx ? " is-peak" : ""}"><i style="height:${peak ? Math.max(4, Math.round((n / peak) * 100)) : 4}%"></i><b>${monthLong(i).charAt(0)}</b></span>`).join("")}
      </div>`
  });

  // 4. Sport split (only when there's more than one)
  if (sports.length > 1) {
    const counts = sports.map(s => ({ s, n: list.filter(m => m.sport === s).length })).sort((a, b) => b.n - a.n);
    cards.push({
      sport: "",
      html: `
        <p class="yis-kicker">Your mix</p>
        <p class="yis-big">Mostly ${isCardio(counts[0].s) ? CARDIO[counts[0].s].plural : sportNames[counts[0].s].toLowerCase()}</p>
        <div class="yis-split">
          ${counts.map(c => `
            <div class="yis-split__row">
              <span>${sportNames[c.s]}</span>
              <span class="yis-split__bar"><i style="width:${Math.round((c.n / counts[0].n) * 100)}%;background:var(--chart-${c.s})"></i></span>
              <span class="num">${c.n}</span>
            </div>`).join("")}
        </div>`
    });
  }

  // 5. One card per sport
  const fb = list.filter(m => m.sport === "football" && Number.isFinite(m.goalsFor));
  if (fb.length) {
    const r = { w: 0, d: 0, l: 0 };
    fb.forEach(m => { r[m.goalsFor > m.goalsAgainst ? "w" : m.goalsFor < m.goalsAgainst ? "l" : "d"]++; });
    const goals = fb.reduce((s, m) => s + (Number(m.goals) || 0), 0);
    const assists = fb.reduce((s, m) => s + (Number(m.assists) || 0), 0);
    const best = fb.filter(m => Number.isFinite(m.matchRating) && m.matchRating > 0)
      .sort((a, b) => b.matchRating - a.matchRating || (b.goals || 0) - (a.goals || 0))[0];
    cards.push({
      sport: "football",
      html: `
        <p class="yis-kicker">Football</p>
        <p class="yis-mega num">${fb.length}</p>
        <p class="yis-lead">${fb.length === 1 ? "game" : "games"} · <span class="num">${r.w}–${r.d}–${r.l}</span> W–D–L</p>
        <div class="yis-pair">
          <p><span class="num">${goals}</span>${goals === 1 ? "goal" : "goals"}</p>
          <p><span class="num">${assists}</span>${assists === 1 ? "assist" : "assists"}</p>
        </div>
        ${best ? `<p class="yis-stat">Best game: ${escapeHtml(yisTitleOf(best))}, rated ${best.matchRating}/10${best.goals ? ` with ${yisPlural(best.goals, "goal")}` : ""}.</p>` : ""}`
    });
  }

  const golf = list.filter(m => m.sport === "golf");
  const rounds = golf.filter(m => m.golfKind !== "practice" && !m.teamScore && Number.isFinite(m.strokes) && m.par > 0);
  const practice = golf.filter(m => m.golfKind === "practice");
  if (rounds.length || practice.length) {
    const vs = (m) => m.strokes - m.par;
    const fmt = (v) => (v === 0 ? "E" : v > 0 ? `+${v}` : `${v}`);
    const best = rounds.length ? rounds.reduce((b, m) => (vs(m) < vs(b) ? m : b)) : null;
    const birdies = rounds.reduce((s, m) => s + (m.holes || []).filter(h => h.strokes && h.par && h.strokes < h.par).length, 0);
    const stb = rounds.filter(m => Number.isFinite(m.stablefordPoints)).sort((a, b) => b.stablefordPoints - a.stablefordPoints)[0];
    const record = typeof golfMatchRecord === "function" ? golfMatchRecord(golf) : [];
    const rec = (r) => record.filter(x => x.result === r).length;
    const balls = practice.reduce((s, m) => s + (Number(m.totalBalls) || 0), 0);
    cards.push({
      sport: "golf",
      html: `
        <p class="yis-kicker">Golf</p>
        ${rounds.length ? `
          <p class="yis-mega num">${rounds.length}</p>
          <p class="yis-lead">${rounds.length === 1 ? "round" : "rounds"}${practice.length ? ` and ${yisPlural(practice.length, "practice session")}` : ""}</p>
          <p class="yis-stat">Best round: <span class="num">${best.strokes} (${fmt(vs(best))})</span> at ${escapeHtml(best.courseName || "a course")}, ${shortDate(best.date)}.</p>
          ${birdies ? `<p class="yis-stat"><span class="num">${birdies}</span> birdie${birdies === 1 ? "" : "s"} or better.</p>` : ""}
          ${stb ? `<p class="yis-stat">Best Stableford: <span class="num">${stb.stablefordPoints}</span> points.</p>` : ""}
          ${record.length ? `<p class="yis-stat">Match play: <span class="num">${rec("won")}–${rec("halved")}–${rec("lost")}</span> W–H–L.</p>` : ""}`
        : `<p class="yis-mega num">${practice.length}</p><p class="yis-lead">practice session${practice.length === 1 ? "" : "s"}</p>`}
        ${balls ? `<p class="yis-stat"><span class="num">${balls.toLocaleString("en-GB")}</span> balls hit in practice.</p>` : ""}`
    });
  }

  const gym = list.filter(m => m.sport === "gym" && Array.isArray(m.sets));
  if (gym.length) {
    const sets = gym.flatMap(m => m.sets);
    const kg = sets.reduce((s, x) => s + (x.measure !== "time" ? (Number(x.weight) || 0) * (Number(x.reps) || 0) * (Number(x.rounds) || 1) : 0), 0);
    // Garmin times the whole session, so its sets aren't added on top.
    const seconds = gym.reduce((n, m) => n + (m.sessionSeconds || m.sets.reduce((s, x) => s + (x.measure === "time" ? Number(x.duration) || 0 : 0), 0)), 0);
    const setCount = gym.reduce((n, m) => n + gymCounts(m.sets).sets, 0);
    const byEx = new Map();
    sets.forEach(x => { const k = String(x.exercise || "").trim(); if (k && !isGymQuick(x.block)) byEx.set(k, (byEx.get(k) || 0) + 1); });
    const fav = [...byEx.entries()].sort((a, b) => b[1] - a[1])[0];
    const tonnes = kg >= 1000 ? `${(kg / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 })} tonnes` : `${Math.round(kg).toLocaleString("en-GB")} kg`;
    cards.push({
      sport: "gym",
      html: `
        <p class="yis-kicker">Gym</p>
        <p class="yis-mega num">${gym.length}</p>
        <p class="yis-lead">${gym.length === 1 ? "session" : "sessions"}${setCount || !gym.some(m => m.sessionSeconds) ? ` · ${yisPlural(setCount, "set")}` : ""}</p>
        ${kg ? `<p class="yis-stat">You lifted <span class="num">${tonnes}</span> in total.</p>` : ""}
        ${seconds >= 600 ? `<p class="yis-stat"><span class="num">${Math.round(seconds / 3600 * 10) / 10}</span> hours of timed work.</p>` : ""}
        ${fav ? `<p class="yis-stat">Most done: ${escapeHtml(fav[0])} (${yisPlural(fav[1], "set")}).</p>` : ""}`
    });
  }

  const cr = list.filter(m => m.sport === "cricket");
  if (cr.length) {
    const runs = cr.reduce((s, m) => s + (Number(m.runsScored) || 0), 0);
    const wkts = cr.reduce((s, m) => s + (Number(m.wicketsTaken) || 0), 0);
    const top = cr.slice().sort((a, b) => (b.runsScored || 0) - (a.runsScored || 0))[0];
    cards.push({
      sport: "cricket",
      html: `
        <p class="yis-kicker">Cricket</p>
        <p class="yis-mega num">${cr.length}</p>
        <p class="yis-lead">${cr.length === 1 ? "match" : "matches"}</p>
        <div class="yis-pair">
          <p><span class="num">${runs}</span>${runs === 1 ? "run" : "runs"}</p>
          <p><span class="num">${wkts}</span>${wkts === 1 ? "wicket" : "wickets"}</p>
        </div>
        ${top?.runsScored ? `<p class="yis-stat">Top score: <span class="num">${top.runsScored}</span> ${escapeHtml(yisTitleOf(top))}.</p>` : ""}`
    });
  }

  const sq = list.filter(m => m.sport === "squash");
  if (sq.length) {
    const w = sq.filter(m => m.gamesWon > m.gamesLost).length;
    const gw = sq.reduce((s, m) => s + (Number(m.gamesWon) || 0), 0);
    const gl = sq.reduce((s, m) => s + (Number(m.gamesLost) || 0), 0);
    const opp = new Map();
    sq.forEach(m => { const k = String(m.opponent || "").trim(); if (k) opp.set(k, (opp.get(k) || 0) + 1); });
    const rival = [...opp.entries()].sort((a, b) => b[1] - a[1])[0];
    cards.push({
      sport: "squash",
      html: `
        <p class="yis-kicker">Squash</p>
        <p class="yis-mega num">${sq.length}</p>
        <p class="yis-lead">${sq.length === 1 ? "match" : "matches"} · <span class="num">${w}–${sq.length - w}</span> W–L</p>
        <div class="yis-pair">
          <p><span class="num">${gw}</span>games won</p>
          <p><span class="num">${gl}</span>games lost</p>
        </div>
        ${rival && rival[1] > 1 ? `<p class="yis-stat">Most played: ${escapeHtml(rival[0])} (${yisPlural(rival[1], "match", "matches")}).</p>` : ""}`
    });
  }

  const cardio = Object.keys(CARDIO).map(k => [k, list.filter(m => m.sport === k)]).filter(([, l]) => l.length);
  cardio.forEach(([k, l]) => cards.push(cardioYearCard(k, l)));

  // 6. Top moment: the highest-rated activity (latest wins a tie)
  const rated = list.filter(m => Number.isFinite(m.matchRating) && m.matchRating > 0);
  if (rated.length) {
    const top = rated.reduce((b, m) => (m.matchRating >= b.matchRating ? m : b));
    cards.push({
      sport: top.sport,
      html: `
        <p class="yis-kicker">Your top-rated moment</p>
        <p class="yis-big">${escapeHtml(yisTitleOf(top))}</p>
        <p class="yis-lead">${sportNames[top.sport]} · ${parseIso(top.date.slice(0, 10)).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}</p>
        <p class="yis-mega num">${top.matchRating}<span class="yis-out">/10</span></p>
        ${top.notes ? `<p class="yis-stat">“${escapeHtml(String(top.notes).slice(0, 120))}”</p>` : ""}`
    });
  }

  // 7. Outro, with a shareable summary
  const share = [`My ${year} in sport (The Clubhouse):`, `${yisPlural(list.length, "activity", "activities")} on ${yisPlural(days, "day")}`]
    .concat(fb.length ? [`⚽ ${yisPlural(fb.length, "game")}, ${yisPlural(fb.reduce((s, m) => s + (Number(m.goals) || 0), 0), "goal")}`] : [])
    .concat(rounds.length ? [`⛳ ${yisPlural(rounds.length, "round")}`] : [])
    .concat(gym.length ? [`🏋️ ${yisPlural(gym.length, "gym session")}`] : [])
    .concat(sq.length ? [`🎾 ${yisPlural(sq.length, "squash match", "squash matches")}`] : [])
    .concat(cr.length ? [`🏏 ${yisPlural(cr.length, "cricket match", "cricket matches")}`] : [])
    .concat(cardio.map(([k, l]) => `${SPORTS.find(s => s.id === k).icon} ${yisPlural(l.length, CARDIO[k].noun, CARDIO[k].plural)}${cardioTotals(k, l).total ? `, ${cardioTotals(k, l).total}` : ""}`))
    .join("\n");
  cards.push({
    sport: "",
    share,
    html: `
      <p class="yis-kicker">That was ${year}</p>
      <p class="yis-big">Same again${year === Number(todayISODate().slice(0, 4)) ? " next year" : " this year"}?</p>
      <pre class="yis-summary">${escapeHtml(share)}</pre>
      <div class="yis-actions">
        <button type="button" class="btn" data-yis-share>Share</button>
        <button type="button" class="btn btn--ghost" data-yis-close>Done</button>
      </div>
      <p class="yis-hint" data-yis-shared hidden></p>`
  });
  return cards;
}

// --- The screen -----------------------------------------------------------------------

function yisOpen(year) {
  const all = matches.filter(m => typeof m.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(m.date));
  let cards;
  try { cards = yisCards(all, year); } catch (e) { console.error("Year in sport failed:", e); return; }
  yisState = { year, cards, index: 0, returnFocus: document.activeElement };
  let el = document.getElementById("yis");
  if (!el) {
    el = document.createElement("div");
    el.id = "yis";
    el.className = "yis";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "Your year in sport");
    document.body.appendChild(el);
    yisWire(el);
  }
  el.hidden = false;
  document.documentElement.classList.add("yis-open");
  // The phone's back gesture closes it rather than leaving the screen
  // behind it (nav.js ignores entries without its own snapshot keys).
  history.pushState({ ...(history.state || {}), yis: true }, "");
  yisPaint();
}

function yisPaint() {
  const el = document.getElementById("yis");
  const { cards, index } = yisState;
  const card = cards[index];
  el.dataset.sport = card.sport || "";
  el.innerHTML = `
    <div class="yis__bars" aria-hidden="true">${cards.map((_, i) => `<i class="${i < index ? "done" : i === index ? "now" : ""}"></i>`).join("")}</div>
    <button type="button" class="yis__close" data-yis-close aria-label="Close">✕</button>
    <div class="yis__card" aria-live="polite">
      <p class="sr-only">Card ${index + 1} of ${cards.length}</p>
      ${card.html}
    </div>
    <button type="button" class="yis__nav yis__nav--prev" data-yis-step="-1" aria-label="Previous card" ${index === 0 ? "disabled" : ""}></button>
    <button type="button" class="yis__nav yis__nav--next" data-yis-step="1" aria-label="Next card" ${index === cards.length - 1 ? "disabled" : ""}></button>`;
  (el.querySelector("[data-yis-share]") || el.querySelector(".yis__nav--next:not([disabled])") || el.querySelector(".yis__close")).focus({ preventScroll: true });
}

function yisStep(d) {
  if (!yisState) return;
  const next = Math.max(0, Math.min(yisState.cards.length - 1, yisState.index + d));
  if (next === yisState.index) return;
  yisState.index = next;
  yisPaint();
}

function yisClose(fromHistory = false) {
  const el = document.getElementById("yis");
  if (!el || el.hidden) return;
  el.hidden = true;
  document.documentElement.classList.remove("yis-open");
  const focus = yisState?.returnFocus;
  yisState = null;
  if (!fromHistory && history.state?.yis) history.back();
  focus?.focus?.();
}

async function yisShare(btn) {
  const text = yisState.cards[yisState.index].share;
  const note = document.querySelector("[data-yis-shared]");
  try {
    if (navigator.share) { await navigator.share({ title: `My ${yisState.year} in sport`, text }); return; }
    await navigator.clipboard.writeText(text);
    note.textContent = "Copied, ready to paste.";
  } catch (e) {
    if (e?.name === "AbortError") return; // they closed the share sheet
    note.textContent = "Couldn't share from here. Select the text above to copy it.";
  }
  note.hidden = false;
}

function yisWire(el) {
  el.addEventListener("click", (event) => {
    if (event.target.closest("[data-yis-close]")) { yisClose(); return; }
    if (event.target.closest("[data-yis-share]")) { yisShare(event.target.closest("[data-yis-share]")); return; }
    const step = event.target.closest("[data-yis-step]");
    if (step) yisStep(Number(step.dataset.yisStep));
  });
  // Swipe: a clear sideways flick moves a card.
  let x0 = null, y0 = null;
  el.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  el.addEventListener("touchend", (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) yisStep(dx < 0 ? 1 : -1);
    x0 = null;
  });
  document.addEventListener("keydown", (e) => {
    if (!yisState) return;
    if (e.key === "Escape") yisClose();
    else if (e.key === "ArrowRight") yisStep(1);
    else if (e.key === "ArrowLeft") yisStep(-1);
  });
  window.addEventListener("popstate", () => { if (yisState) yisClose(true); });
}

// The banner is drawn with the Insights tab; one listener on the list opens it.
document.getElementById("match-list")?.addEventListener("click", (event) => {
  const open = event.target.closest("[data-yis-open]");
  if (open) yisOpen(Number(open.dataset.yisOpen));
});
