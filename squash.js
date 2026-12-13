// Squash: the log/edit form and its save, plus the detail-page breakdown.
// Loaded after football.js. A squash match is a `matches` row (sport =
// 'squash') plus one squash_details row: opponent, games won and lost, the
// points in each game (optional, [[you, them], …]) and the venue.

let squashSubmitHandler = null;
let squashSubmitting = false;

function squashPast(key) {
  return [...new Set(matches.filter(m => m.sport === "squash" && m[key]).map(m => String(m[key]).trim()))];
}

function buildSquashForm(existing = null) {
  openScreen(existing ? "Edit match" : "Log a match");
  form.dataset.sport = "squash";
  form.style.display = "flex";
  const games = (existing?.games || []).map(g => [g[0], g[1]]);
  let won = existing?.gamesWon ?? 0;
  let lost = existing?.gamesLost ?? 0;

  form.innerHTML = `
    <p class="label" style="text-align:center;">Result</p>
    <div class="card" data-sport="squash" style="text-align:center;">
      <span class="verdict" id="squash-badge">–</span>
      <div style="display:flex;justify-content:space-around;margin-top:16px;">
        <div>
          <p class="label">Games won</p>
          <div class="stepper" style="justify-content:center;gap:12px;margin-top:6px;">
            <button type="button" data-sq-step="won:-1" aria-label="One fewer game won">−</button>
            <output id="sq-won">${won}</output>
            <button type="button" class="plus" data-sq-step="won:1" aria-label="One more game won">+</button>
          </div>
        </div>
        <div>
          <p class="label">Games lost</p>
          <div class="stepper" style="justify-content:center;gap:12px;margin-top:6px;">
            <button type="button" data-sq-step="lost:-1" aria-label="One fewer game lost">−</button>
            <output id="sq-lost">${lost}</output>
            <button type="button" class="plus" data-sq-step="lost:1" aria-label="One more game lost">+</button>
          </div>
        </div>
      </div>
      <p class="sc-note" id="sq-games-note" style="margin:12px 0 0;" hidden>Worked out from the points below.</p>
    </div>

    <p class="label" style="margin-top:16px;">Points per game <span style="text-transform:none;letter-spacing:0;">(optional)</span></p>
    <div id="sq-games" class="sq-games"></div>
    <button type="button" class="btn btn--ghost btn--sm" id="sq-add-game" style="margin-top:8px;">+ Add a game</button>

    <div class="field" style="margin-top:16px;">
      <label class="label" for="sq-opponent">Opponent</label>
      <input type="text" id="sq-opponent" maxlength="60" list="sq-opponents" autocomplete="off" value="${escapeHtml(existing?.opponent)}">
      <datalist id="sq-opponents">${squashPast("opponent").map(o => `<option value="${escapeHtml(o)}"></option>`).join("")}</datalist>
    </div>
    <div class="field">
      <label class="label" for="sq-venue">Venue (optional)</label>
      <input type="text" id="sq-venue" maxlength="80" list="sq-venues" autocomplete="off" value="${escapeHtml(existing?.venue)}">
      <datalist id="sq-venues">${squashPast("venue").map(o => `<option value="${escapeHtml(o)}"></option>`).join("")}</datalist>
    </div>
    <div class="field">
      <label class="label" for="sq-date">Date</label>
      <input type="date" id="sq-date" max="${todayISODate()}" value="${existing ? existing.date : todayISODate()}">
    </div>
    <p class="label" style="margin-top:8px;">Your rating <span style="text-transform:none;letter-spacing:0;">(optional, out of 10)</span></p>
    <div class="chips rating-chips" id="sq-rating" role="group" aria-label="Your rating out of 10">
      ${Array.from({ length: 10 }, (_, i) => i + 1).map(n => `<button type="button" class="chip" data-sport="squash" data-rating="${n}" aria-pressed="${Number(existing?.matchRating) === n}">${n}</button>`).join("")}
    </div>
    <div class="field" style="margin-top:16px;">
      <label class="label" for="sq-notes">Notes (optional)</label>
      <input type="text" id="sq-notes" value="${escapeHtml(existing?.notes)}">
    </div>
    <button type="submit" class="btn" style="margin-top:16px;">${existing ? "Save Changes" : "Save Match"}</button>`;

  const gamesBox = document.getElementById("sq-games");
  const drawGames = () => {
    gamesBox.innerHTML = games.map((g, i) => `
      <div class="sq-game">
        <span class="label">Game ${i + 1}</span>
        <input type="number" inputmode="numeric" min="0" max="99" data-sq-game="${i}:0" value="${g[0] ?? ""}" aria-label="Game ${i + 1}: your points" placeholder="You">
        <span aria-hidden="true">–</span>
        <input type="number" inputmode="numeric" min="0" max="99" data-sq-game="${i}:1" value="${g[1] ?? ""}" aria-label="Game ${i + 1}: their points" placeholder="Them">
        <button type="button" class="sq-game__remove" data-sq-remove="${i}" aria-label="Remove game ${i + 1}">✕</button>
      </div>`).join("");
    document.getElementById("sq-add-game").hidden = games.length >= 5;
  };
  // When every game has both scores, the games won/lost follow from them.
  const fromGames = () => {
    const done = games.filter(g => g[0] !== "" && g[1] !== "" && g[0] !== null && g[1] !== null && g[0] !== g[1]);
    const auto = games.length > 0 && done.length === games.length;
    if (auto) {
      won = done.filter(g => Number(g[0]) > Number(g[1])).length;
      lost = done.length - won;
    }
    document.getElementById("sq-games-note").hidden = !auto;
    paint();
  };
  const paint = () => {
    document.getElementById("sq-won").textContent = won;
    document.getElementById("sq-lost").textContent = lost;
    const badge = document.getElementById("squash-badge");
    badge.textContent = won === lost ? (won ? "LEVEL" : "–") : won > lost ? "WIN" : "LOSS";
    badge.className = `verdict${won === lost ? " verdict--draw" : won < lost ? " verdict--loss" : ""}`;
  };
  drawGames();
  paint();

  // The form is redrawn each time it opens, so these are fresh elements;
  // only the form's own submit listener needs swapping (see football.js).
  form.querySelector(".card").addEventListener("click", (event) => {
    const b = event.target.closest("[data-sq-step]");
    if (!b) return;
    const [which, d] = b.dataset.sqStep.split(":");
    if (which === "won") won = Math.max(0, Math.min(5, won + Number(d)));
    else lost = Math.max(0, Math.min(5, lost + Number(d)));
    paint();
  });
  document.getElementById("sq-add-game").addEventListener("click", () => {
    games.push(["", ""]);
    drawGames();
    gamesBox.querySelector(`[data-sq-game="${games.length - 1}:0"]`)?.focus();
    fromGames();
  });
  gamesBox.addEventListener("input", (event) => {
    const key = event.target.dataset.sqGame;
    if (!key) return;
    const [i, side] = key.split(":").map(Number);
    games[i][side] = event.target.value === "" ? "" : Number(event.target.value);
    fromGames();
  });
  gamesBox.addEventListener("click", (event) => {
    const r = event.target.closest("[data-sq-remove]");
    if (!r) return;
    games.splice(Number(r.dataset.sqRemove), 1);
    drawGames();
    fromGames();
  });
  document.getElementById("sq-rating").addEventListener("click", (event) => {
    const chip = event.target.closest("[data-rating]");
    if (!chip) return;
    const on = chip.getAttribute("aria-pressed") !== "true";
    document.querySelectorAll("#sq-rating .chip").forEach(c => c.setAttribute("aria-pressed", "false"));
    chip.setAttribute("aria-pressed", String(on));
  });

  if (squashSubmitHandler) form.removeEventListener("submit", squashSubmitHandler);
  squashSubmitHandler = async (event) => {
    event.preventDefault();
    if (currentView !== "squash" || squashSubmitting) return;
    const gameChecks = [...gamesBox.querySelectorAll("[data-sq-game]")].map(el => ({ el, rule: { int: true, min: 0, max: 99, label: "Points" } }));
    if (!validateFields([
      { id: "sq-opponent", rule: { required: true, label: "Opponent" } },
      { id: "sq-date", rule: "date" },
      ...gameChecks
    ])) return;
    const level = games.findIndex(g => g[0] !== "" && g[0] === g[1]);
    if (level !== -1) {
      showFieldError(gamesBox.querySelector(`[data-sq-game="${level}:1"]`), "A game can't end level.");
      return;
    }
    if (!won && !lost) {
      alert("Add the score: how many games did you win and lose?");
      return;
    }
    squashSubmitting = true;
    try {
      const userId = await ensureSignedIn();
      if (!userId) { alert("Couldn't verify your session. Try refreshing and saving again."); return; }
      const fields = {
        date: document.getElementById("sq-date").value,
        notes: document.getElementById("sq-notes").value.trim() || null,
        match_rating: Number(document.querySelector('#sq-rating .chip[aria-pressed="true"]')?.dataset.rating) || null
      };
      const detail = {
        opponent: document.getElementById("sq-opponent").value.trim(),
        venue: document.getElementById("sq-venue").value.trim() || null,
        games_won: won,
        games_lost: lost,
        // Only complete games are kept.
        game_scores: games.filter(g => g[0] !== "" && g[1] !== "").map(g => [Number(g[0]), Number(g[1])])
      };
      if (existing) {
        const { error: e1 } = await supabaseClient.from("matches").update(fields).eq("id", existing.id);
        if (e1) { console.error("Failed to update squash match:", e1); alert("Couldn't save your changes. Try again."); return; }
        const { data, error: e2 } = await supabaseClient.from("squash_details").update(detail).eq("match_id", existing.id).select();
        if (e2 || !data?.length) {
          console.error("Failed to update squash details:", e2 || "no row matched");
          alert("The date and notes saved, but the score didn't. Try saving again.");
          return;
        }
      } else {
        const { data: row, error: e1 } = await supabaseClient.from("matches")
          .insert({ user_id: userId, sport: "squash", ...fields }).select().single();
        if (e1) { console.error("Failed to save squash match:", e1); alert("Something went wrong saving this match. Your entries are still here; try again."); return; }
        const { error: e2 } = await supabaseClient.from("squash_details").insert({ match_id: row.id, ...detail });
        // No orphaned matches rows: undo the first half if the second fails.
        if (e2) {
          console.error("Failed to save squash details:", e2);
          await supabaseClient.from("matches").delete().eq("id", row.id);
          alert("Something went wrong saving this match, so nothing was saved. Your entries are still here; try again.");
          return;
        }
      }
      matches = await loadMatchesFromSupabase();
      renderView();
      closeEntryScreen();
    } catch (err) {
      console.error("Squash save threw:", err);
      alert("Something went wrong saving. Try again.");
    } finally {
      squashSubmitting = false;
    }
  };
  form.addEventListener("submit", squashSubmitHandler);
}

// Detail page: the games, one chip each ("11–7", lost ones marked).
function renderSquashDetailHtml(match) {
  const games = match.games || [];
  if (!games.length) return "";
  return `
    <p class="label" style="margin-top:12px;">Game by game</p>
    <div class="sq-chips">
      ${games.map((g, i) => `<span class="sq-chip${g[0] < g[1] ? " sq-chip--lost" : ""}" title="Game ${i + 1}"><span class="num">${g[0]}–${g[1]}</span></span>`).join("")}
    </div>`;
}
