// Change history: who changed what in a team, and when.
//
// Anyone in a team can edit it, so this is how you see what happened. The
// rows come from team_change_log, which database triggers write (migration
// 20261217200000): nothing here, or anywhere in the app, can add to or alter
// it. Shown as teamPage { kind: "history", fixtureId? }, opened from the
// bottom of Results (the whole team) or a match report (that game).
//
// One save touches many rows, so changes by one person to one game within a
// few minutes are shown as one entry, with each row's first and last values
// compared: a save that deletes and re-adds the same goals shows nothing.
//
// Loads after team-view.js. Functions are prefixed `th`.

const TH_PAGE = 300;
const TH_GAP_MS = 10 * 60 * 1000;
let thState = { key: null, rows: [], more: false, loading: false, failed: false };

const thKey = (team, fixtureId) => `${team.id}:${fixtureId || "all"}`;

function thPageHtml(team, fixtureId) {
  const key = thKey(team, fixtureId);
  if (thState.key !== key) {
    thState = { key, rows: [], more: false, loading: false, failed: false };
    thLoad(team, fixtureId);
  }
  const f = fixtureId && team.fixtures.find(x => x.id === fixtureId);
  const entries = thEntries(team, thState.rows);
  return `
    <button type="button" class="team-link" data-team-nav="back">← Back</button>
    <h3 class="team-section-head">Change history</h3>
    <p class="team-muted">${f ? `${formatFixtureDate(f.date, true)} v ${opponentName(f)}` : "Every change to results, squads, votes and team sheets, newest first."}</p>
    ${entries.map(e => thEntryHtml(team, e, !fixtureId)).join("")}
    ${thState.loading ? `<p class="empty-state" style="padding:8px;" role="status">Loading…</p>`
      : thState.failed ? `<div class="card"><p class="empty-state" style="padding:8px;">Couldn't load the history.</p><button type="button" class="btn btn--ghost btn--sm" data-history-more>Try again</button></div>`
      : thState.more ? `<button type="button" class="btn btn--ghost" data-history-more>Show older changes</button>`
      : `<p class="insight-note">${entries.length ? "That's everything." : "No changes yet."} Changes are recorded from December 2026.</p>`}
  `;
}

async function thLoad(team, fixtureId) {
  const key = thKey(team, fixtureId);
  thState.loading = true;
  thState.failed = false;
  let q = supabaseClient.from("team_change_log")
    .select("id, changed_at, fixture_id, user_id, actor_name, table_name, action, old_row, new_row")
    .eq("team_id", team.id);
  if (fixtureId) q = q.eq("fixture_id", fixtureId);
  const last = thState.rows[thState.rows.length - 1];
  if (last) q = q.lt("id", last.id);
  const { data, error } = await q.order("id", { ascending: false }).limit(TH_PAGE);
  if (thState.key !== key) return; // moved on to another history
  thState.loading = false;
  thState.failed = !!error;
  if (error) console.error("Failed to load the change history:", error);
  else {
    thState.rows = thState.rows.concat(data);
    thState.more = data.length === TH_PAGE;
  }
  if (teamPage?.kind === "history" && currentTeamDetail?.id === team.id) {
    const y = window.scrollY;
    paintTeamView();
    window.scrollTo(0, y);
  }
}

// --- From log rows to entries --------------------------------------------------

// What makes a row "the same thing" across a delete and re-insert, when its
// id changes. Everything else is identified by its id.
function thRowKey(r) {
  const x = r.new_row || r.old_row || {};
  const part = {
    fixture_goals: x.position,
    fixture_appearances: x.player_id,
    fixture_social_players: x.player_id,
    team_sheet_selections: x.player_id || x.user_id,
    player_season_votes: `${x.season_start}:${x.player_id}`,
    player_season_totals: `${x.season_start}:${x.player_id}`,
    team_season_records: x.season_start,
    team_members: x.user_id
  }[r.table_name] ?? x.id;
  return `${r.table_name}:${part}`;
}

const thSame = (a, b) => {
  // An empty column is the same as one that wasn't there yet.
  const strip = ({ id, ...rest }) => JSON.stringify(Object.entries(rest).filter(([, v]) => v !== null).sort((p, q) => p[0].localeCompare(q[0])));
  return !!a && !!b && strip(a) === strip(b);
};

// rows newest first → [{ at, who, fixtureId, lines }], newest first.
function thEntries(team, rows) {
  const groups = [];
  rows.forEach(r => {
    const at = new Date(r.changed_at).getTime();
    const g = groups.find(x => x.userId === r.user_id && x.fixtureId === r.fixture_id && x.oldest - at <= TH_GAP_MS);
    if (g) { g.rows.push(r); g.oldest = at; }
    else groups.push({ at, oldest: at, userId: r.user_id, who: r.actor_name, fixtureId: r.fixture_id, rows: [r] });
  });
  return groups.map(g => {
    const net = new Map();
    // Oldest first: keep each thing's first "before" and last "after".
    [...g.rows].reverse().forEach(r => {
      const k = thRowKey(r);
      const cur = net.get(k);
      if (cur) cur.after = r.new_row;
      else net.set(k, { table: r.table_name, before: r.old_row, after: r.new_row });
    });
    const changes = [...net.values()].filter(c => (c.before || c.after) && !thSame(c.before, c.after));
    let lines = [];
    try { lines = thLines(team, changes); } catch (err) { console.error("Couldn't describe a change:", g, err); lines = ["Something changed"]; }
    return { ...g, lines };
  }).filter(e => e.lines.length);
}

// --- In words --------------------------------------------------------------------

// Plain text, escaped once when drawn.
function thLines(team, changes) {
  const of = (t) => changes.filter(c => c.table === t);
  const row = (c) => c.after || c.before;
  const player = (id) => (id ? tvPlayerName(id) : "nobody");
  const picked = (x) => x.player_id ? player(x.player_id) : team.members.find(m => m.user_id === x.user_id)?.profiles?.display_name || "A member";
  const list = (names) => names.join(", ");
  const show = (v) => (v === null || v === undefined || v === "" ? "none" : v === true ? "yes" : v === false ? "no" : String(v));
  const diff = (c, labels) => Object.entries(labels)
    .filter(([k]) => show(c.before?.[k]) !== show(c.after?.[k]))
    .map(([k, label]) => `${label} ${show(c.before?.[k])} → ${show(c.after?.[k])}`);
  const out = [];
  const add = (text) => { if (text) out.push(text); };
  // "Added A, B" and "Removed C" for rows that only appear or disappear.
  const addRemove = (cs, name, added, removed) => {
    const a = cs.filter(c => !c.before).map(name), r = cs.filter(c => !c.after).map(name);
    add(a.length && `${added}: ${list(a)}`);
    add(r.length && `${removed}: ${list(r)}`);
  };

  of("fixtures").forEach(c => {
    if (!c.after) { add(`Deleted the game v ${c.before.opponent}`); return; }
    if (!c.before) add("Added the game");
    const score = (x) => (Number.isFinite(x?.goals_for) && Number.isFinite(x?.goals_against) ? `${x.goals_for}–${x.goals_against}` : null);
    const off = (x) => x?.social_result ? `${x.social_result}${Number.isFinite(x.social_for) ? ` ${x.social_for}–${x.social_against}` : ""}` : null;
    const pair = (label, a, b) => { if (a !== b) add(a ? `${label}: ${a} → ${b || "none"}` : `${label}: ${b}`); };
    pair("Score", score(c.before), score(c.after));
    pair("Off the pitch", off(c.before), off(c.after));
    if (c.before) {
      if (c.before.is_home !== c.after.is_home) add(c.after.is_home ? "Away → Home" : "Home → Away");
      diff(c, { opponent: "Opponent:", date: "Date:", competition: "Competition:", venue: "Venue:", kit: "Kit:" }).forEach(add);
      if (c.after.result_tag === "abandoned" || c.before.result_tag === "abandoned") diff(c, { result_tag: "Result:" }).forEach(add);
    }
  });

  const apps = of("fixture_appearances");
  addRemove(apps.filter(c => row(c).played !== false), c => player(row(c).player_id), "Added to the squad", "Removed from the squad");
  const APP = { goals: "goals", assists: "assists", yellow_cards: "yellow cards", motm_votes: "MOTM votes", dotd_votes: "DOTD votes" };
  apps.filter(c => c.after).forEach(c => {
    const bits = [];
    if (!c.before) {
      Object.entries(APP).forEach(([k, label]) => { if (c.after[k]) bits.push(`${label} ${c.after[k]}`); });
    } else bits.push(...diff(c, { ...APP, position: "position" }));
    [["red_card", "red card"], ["is_motm", "man of the match"], ["is_dotd", "DOTD"]].forEach(([k, label]) => {
      if (!!c.before?.[k] !== !!c.after[k]) bits.push(c.after[k] ? label : `no longer ${label}`);
    });
    if (c.before && c.before.played !== c.after.played) bits.push(c.after.played ? "now marked as playing" : "now marked as not playing");
    add(bits.length && `${player(c.after.player_id)}: ${list(bits)}`);
  });

  const goal = (x) => x.own_goal ? "own goal" : `${x.scorer_player_id ? player(x.scorer_player_id) : "scorer not recorded"}${x.assist_player_id ? ` (assist ${player(x.assist_player_id)})` : ""}`;
  of("fixture_goals").sort((a, b) => row(a).position - row(b).position).forEach(c => {
    const was = c.before && goal(c.before), now = c.after && goal(c.after);
    if (was !== now) add(`Goal ${row(c).position}: ${!was ? now : !now ? `${was} removed` : `${was} → ${now}`}`);
    // Saving a result rewrites every goal, so rows from before descriptions
    // existed have none at all: that's not a change.
    if (c.after && (c.before?.description || null) !== (c.after.description || null)) add(`Goal ${row(c).position}: ${c.after.description ? (c.before?.description ? "reworded how it was scored" : "described how it was scored") : "description removed"}`);
  });

  addRemove(of("fixture_social_players"), c => player(row(c).player_id), "Off the pitch, added", "Off the pitch, removed");
  of("fixture_media").forEach(c => add(c.after ? `Added a ${c.after.kind}` : `Removed a ${c.before.kind}`));

  of("team_sheets").forEach(c => {
    if (!c.before) add("Started the team sheet");
    else if (!c.after) add("Deleted the team sheet");
    if (c.before && c.after) diff(c, { status: "Team sheet:", formation: "Formation:" }).forEach(add);
    else if (c.after?.formation) add(`Formation: ${c.after.formation}`);
  });
  const sel = of("team_sheet_selections");
  const isIn = (x) => !!x?.is_in;
  const on = sel.filter(c => !isIn(c.before) && isIn(c.after)), offs = sel.filter(c => isIn(c.before) && !isIn(c.after));
  const moved = sel.filter(c => isIn(c.before) && isIn(c.after) && (c.before.position_slot !== c.after.position_slot || c.before.sub_role !== c.after.sub_role));
  add(on.length && `Picked: ${list(on.map(c => picked(c.after)))}`);
  add(offs.length && `Dropped: ${list(offs.map(c => picked(row(c))))}`);
  add(moved.length && `Changed position: ${list(moved.map(c => picked(c.after)))}`);

  of("players").forEach(c => {
    if (!c.before) { add(`Added player ${c.after.display_name}`); return; }
    if (!c.after) { add(`Deleted player ${c.before.display_name}`); return; }
    if (c.before.display_name !== c.after.display_name) add(`Renamed ${c.before.display_name} to ${c.after.display_name}`);
    const fresh = (c.after.aliases || []).filter(a => !(c.before.aliases || []).includes(a));
    const gone = (c.before.aliases || []).filter(a => !(c.after.aliases || []).includes(a));
    add(fresh.length && `${c.after.display_name} is also known as ${list(fresh)}`);
    add(gone.length && `${c.after.display_name} is no longer known as ${list(gone)}`);
    if (c.before.user_id !== c.after.user_id) add(`${c.after.display_name}: ${c.after.user_id ? "linked to an account" : "unlinked from their account"}`);
  });

  [["player_season_votes", "votes", { motm_votes: "MOTM", dotd_votes: "DOTD" }],
   ["player_season_totals", "totals", { apps: "apps", goals: "goals", assists: "assists", motm: "MOTM", dotd: "DOTD" }]].forEach(([t, noun, labels]) =>
    of(t).forEach(c => {
      const bits = c.before && c.after ? diff(c, labels)
        : Object.entries(labels).filter(([k]) => row(c)[k]).map(([k, l]) => `${l} ${row(c)[k]}`);
      add(bits.length && `${seasonLabel(row(c).season_start)} ${noun}, ${player(row(c).player_id)}: ${c.after ? "" : "removed "}${list(bits)}`);
    }));
  of("team_season_records").forEach(c => {
    const bits = c.before && c.after ? diff(c, { played: "played", won: "won", drawn: "drawn", lost: "lost", goals_for: "goals for", goals_against: "goals against" }) : [];
    add(`${seasonLabel(row(c).season_start)} club record: ${bits.length ? list(bits) : c.after ? "added" : "removed"}`);
  });

  of("team_members").forEach(c => {
    const who = picked({ user_id: row(c).user_id });
    add(!c.before ? `${who === "A member" ? "Someone" : who} joined the team` : !c.after ? `${who} left the team` : `${who}: ${list(diff(c, { role: "role" }))}`);
  });
  of("teams").forEach(c => {
    if (!c.before) add("Created the team");
    else if (c.after) add(list(diff(c, { name: "Name:", colour: "Colour:", badge_url: "Badge:", league_table_url: "League table link:", league_team_name: "League name:", stats_sheet_url: "Stats sheet link:" })));
  });
  return out;
}

function thWhen(ms) {
  const d = new Date(ms);
  return `${friendlyDate(isoDate(d))}, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

const TH_LINES = 6; // a whole result is a lot of lines: the rest fold away

function thEntryHtml(team, e, showGame) {
  const f = showGame && e.fixtureId && team.fixtures.find(x => x.id === e.fixtureId);
  const li = (l) => `<li>${escapeHtml(l)}</li>`;
  const extra = e.lines.slice(TH_LINES);
  return `
    <div class="card team-card history-entry">
      <p class="history-entry__who">${escapeHtml(e.userId ? e.who || "Someone" : "Outside the app")}</p>
      <p class="team-muted">${escapeHtml(thWhen(e.at))}${e.userId ? "" : " · changed directly in the database"}</p>
      ${f ? `<button type="button" class="team-link history-entry__game" data-match-report="${f.id}">v ${opponentName(f)}, ${formatFixtureDate(f.date, true)}</button>` : ""}
      <ul class="history-entry__lines">${e.lines.slice(0, TH_LINES).map(li).join("")}</ul>
      ${extra.length ? `<details class="history-entry__more"><summary>${extra.length} more</summary><ul class="history-entry__lines">${extra.map(li).join("")}</ul></details>` : ""}
    </div>`;
}

// One permanent listener, so redraws can't stack duplicates.
document.getElementById("match-list").addEventListener("click", (event) => {
  const team = currentTeamDetail;
  if (!team || !event.target.closest(".team-view")) return;
  const open = event.target.closest("[data-team-history]");
  if (open) {
    thState.key = null; // always fetch afresh: something may just have changed
    teamPage = { kind: "history", fixtureId: open.dataset.teamHistory || null };
    paintTeamView();
    window.scrollTo(0, 0);
    return;
  }
  if (event.target.closest("[data-history-more]") && !thState.loading) {
    thLoad(team, teamPage?.fixtureId);
    paintTeamView();
  }
});
