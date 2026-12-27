// Golf match play: singles, three-ball, four-ball, foursomes, plus Split
// Sixes (points between three) and scramble (team stroke play). Loaded after golf.js; uses its shotsReceived() and
// handicap helpers at run time only.
//
// A round's match, while entering (golfRound.match) and once saved
// (match.golfMatch), is:
//   { format, allowance, players: [{ name, side: "partner" | "opponent", playingHandicap, strokes: [per hole],
//                                    tee, pars, sis }] }
// tee, pars and sis (per hole) are only there for someone off different tees
// from you; anything empty means the same as the round's own holes.
// You are never in `players`: your score is the round's own holes. So:
//   singles    [opponent]
//   threeball  [opponent, opponent]          three singles matches at once: yours
//              against each of them, and theirs against each other
//   sixes      [opponent, opponent]          six points shared on every hole
//   fourball   [partner, opponent, opponent] best net ball of each side
//   foursomes  [partner, opponent, opponent] one ball a side: your holes are
//              your side's score, the first opponent's strokes are theirs
//   scramble   [partner × 1–3]               team stroke play, no opponents;
//              your holes are the team's score
// Foursomes and scramble rounds are a team's score, so Insights leaves them
// out of your own averages (match.teamScore).

const MATCH_FORMATS = [
  { id: "singles", label: "Singles", hint: "1 v 1", partners: 0, opponents: 1, allowance: 100 },
  { id: "fourball", label: "Four-ball", hint: "2 v 2, better ball", partners: 1, opponents: 2, allowance: 90 },
  { id: "threeball", label: "Three-ball", hint: "Three matches at once: everyone plays everyone", partners: 0, opponents: 2, allowance: 100 },
  { id: "sixes", label: "Split Sixes", hint: "Three players, 6 points a hole: 4–2–0, or 3–3–0, 4–1–1 and 2–2–2 for ties", partners: 0, opponents: 2, allowance: 100 },
  { id: "foursomes", label: "Foursomes", hint: "2 v 2, alternate shot (one ball a side)", partners: 1, opponents: 2, allowance: 50, teamScore: true },
  { id: "scramble", label: "Scramble", hint: "Team stroke play", partners: 1, opponents: 0, teamScore: true }
];
// Scramble team handicap (WHS): a share of each player's handicap, lowest first.
const SCRAMBLE_WEIGHTS = { 2: [35, 15], 3: [30, 20, 10], 4: [25, 20, 15, 10] };

function matchFormat(id) {
  return MATCH_FORMATS.find(f => f.id === id) || MATCH_FORMATS[0];
}
function matchIsTeamScore(match) {
  return !!(match && matchFormat(match.format).teamScore);
}
function matchAllowance(match) {
  return Number.isFinite(match?.allowance) ? match.allowance : matchFormat(match?.format).allowance;
}
const finiteOrNull = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

// --- Working it out --------------------------------------------------------------

// `n` shots placed on the holes by stroke index (null on a hole whose SI
// isn't known yet). On a full 18-hole card each SI ranks itself, so shots
// can be worked out hole by hole as SIs are typed in during the round.
function placeShots(holes, n) {
  if (!n) return holes.map(() => 0);
  if (holes.every(h => Number(h.si))) return shotsReceived(holes, n);
  if (holes.length === 18) {
    const abs = Math.abs(n), sign = Math.sign(n);
    return holes.map(h => (Number(h.si)
      ? sign * (Math.floor(abs / 18) + ((sign > 0 ? Number(h.si) <= abs % 18 : Number(h.si) > 18 - abs % 18) ? 1 : 0))
      : null));
  }
  return holes.map(() => null); // a 9-hole card needs every SI to rank them
}

// The holes as one player plays them: their own par and stroke index where
// they're off different tees, the round's otherwise.
function matchPlayerHoles(holes, match, key) {
  const p = key === "me" ? null : match?.players?.[key];
  if (!p || (!p.pars && !p.sis)) return holes;
  return holes.map((h, i) => ({ ...h, par: finiteOrNull(p.pars?.[i]) || h.par, si: finiteOrNull(p.sis?.[i]) || h.si }));
}

// How many more shots par is off their tees than off yours (minus if fewer).
function matchParGap(holes, match, key) {
  return matchPlayerHoles(holes, match, key).reduce((s, h, i) => (
    Number(h.par) && Number(holes[i].par) ? s + Number(h.par) - Number(holes[i].par) : s), 0);
}

// Shots for each player in one match, from the lowest: handicap × allowance,
// plus the difference in par, which WHS adds after the allowance (Rule 6.2b:
// off a higher par, a handicap to par is worth that many shots less). Null
// when a handicap is missing. Stableford needs no such change.
function matchShotsGiven(people, holes, match, pct) {
  const values = people.map(p => (p.hcp === null ? null : (p.hcp * pct + matchParGap(holes, match, p.key) * 100) / 100));
  if (values.some(v => v === null)) return null;
  const low = Math.min(...values);
  return values.map(v => Math.round(Number((v - low).toFixed(6)))); // toFixed: 4.499999 is 4.5
}

const netScores = (gross, shots) => gross.map((g, i) => (g === null ? null : g - (shots[i] || 0)));
const bestOf = (...rows) => rows[0].map((_, i) => {
  const vals = rows.map(r => r[i]).filter(v => v !== null);
  return vals.length ? Math.min(...vals) : null;
});

// One match from two sides' net scores per hole: each hole's result from your
// side (1 won, 0 halved, -1 lost, null not played / after it was decided),
// the lead, and the result once it's settled.
function matchFromNets(ours, theirs) {
  const n = ours.length;
  let lead = 0, thru = 0, decidedAt = null;
  const perHole = ours.map((o, i) => {
    const t = theirs[i];
    if (decidedAt !== null || o === null || t === null) return null;
    const r = Math.sign(t - o);
    lead += r;
    thru = i + 1;
    if (Math.abs(lead) > n - thru) decidedAt = thru; // more up than holes left
    return r;
  });
  const remaining = n - thru;
  const allIn = perHole.every((r, i) => r !== null || (decidedAt !== null && i >= decidedAt));
  const finished = decidedAt !== null || (allIn && thru === n);
  const up = Math.abs(lead);
  return {
    perHole, lead, thru, remaining, finished,
    dormie: !finished && up > 0 && up === remaining,
    result: finished ? (lead > 0 ? "won" : lead < 0 ? "lost" : "halved") : null,
    margin: finished ? (lead === 0 ? "AS" : remaining ? `${up}&${remaining}` : `${up} up`) : null
  };
}

// Every match in the round (three-ball has three; Split Sixes and scramble
// none), each with the opponents' names, everyone's shots per hole and the
// match state. Three-ball's last one is the two opponents against each other:
// it has `others: [first name, second name]`, its state is from the first
// one's side, and it must be kept out of anything about your own results.
// shots: { me: [...], <player index>: [...] }. Without every handicap
// needed, a match is played level.
function matchContests(holes, myPH, match) {
  if (!match) return [];
  const f = matchFormat(match.format);
  const pct = matchAllowance(match);
  const P = match.players || [];
  const place = (key, n) => placeShots(matchPlayerHoles(holes, match, key), n);
  const gross = (i) => holes.map((h, k) => finiteOrNull(i === "me" ? h.strokes : P[i].strokes?.[k]) || null);
  const hcp = (i) => finiteOrNull(i === "me" ? myPH : P[i].playingHandicap);
  const zero = holes.map(() => 0);
  const idx = (side) => P.map((p, i) => (p.side === side ? i : -1)).filter(i => i >= 0);
  const opps = idx("opponent"), partners = idx("partner");
  const names = (list) => list.map(i => P[i].name).join(" & ");
  const unknownSi = (shots) => Object.values(shots).some(row => row.some(v => v === null));
  const contest = (opponents, ours, theirs, shots) => ({
    opponents, label: names(opponents), shots, noSi: unknownSi(shots), ...matchFromNets(ours, theirs)
  });

  if (f.id === "singles" || f.id === "threeball") {
    const single = (one, two) => {
      const given = matchShotsGiven([one, two].map(key => ({ key, hcp: hcp(key) })), holes, match, pct);
      const ones = given ? place(one, given[0]) : zero, twos = given ? place(two, given[1]) : zero;
      return contest([two], netScores(gross(one), ones), netScores(gross(two), twos), { [one]: ones, [two]: twos });
    };
    const yours = opps.map(o => single("me", o));
    if (f.id === "singles" || opps.length < 2) return yours;
    return [...yours, { ...single(opps[0], opps[1]), others: [P[opps[0]].name, P[opps[1]].name] }];
  }
  if (f.id === "fourball") {
    const everyone = ["me", ...partners, ...opps];
    const given = matchShotsGiven(everyone.map(key => ({ key, hcp: hcp(key) })), holes, match, pct);
    const shots = {};
    everyone.forEach((k, j) => { shots[k] = given ? place(k, given[j]) : zero; });
    const net = (k) => netScores(gross(k), shots[k]);
    return [contest(opps, bestOf(...["me", ...partners].map(net)), bestOf(...opps.map(net)), shots)];
  }
  if (f.id === "foursomes") {
    // Each side's handicap is a share (50%) of the pair's combined handicaps;
    // the higher side gets the difference.
    // One ball a side, so one set of tees a side: yours, and the first
    // opponent's for them.
    const side = (list) => (list.every(k => hcp(k) !== null) ? list.reduce((s, k) => s + hcp(k), 0) : null);
    const lead = opps[0];
    const given = matchShotsGiven([{ key: "me", hcp: side(["me", ...partners]) }, { key: lead, hcp: side(opps) }], holes, match, pct);
    const mine = given ? place("me", given[0]) : zero, theirs = given ? place(lead, given[1]) : zero;
    return [contest(opps, netScores(gross("me"), mine), netScores(gross(lead), theirs), { me: mine, [lead]: theirs })];
  }
  return [];
}

// Split Sixes: one hole's points from three net scores. First, second and
// third are worth 4, 2 and 0, and players who tie share the places they fill:
// 3–3–0 (tied for first), 4–1–1 (tied for last), 2–2–2 (all level).
function sixesPoints(nets) {
  return nets.map(n => {
    const ahead = nets.filter(x => x < n).length;
    const level = nets.filter(x => x === n).length;
    return [4, 2, 0].slice(ahead, ahead + level).reduce((s, v) => s + v, 0) / level;
  });
}

// The whole game: rows in playing order (you, then the other two), each with
// their points per hole and total. A hole counts once all three scores are
// in. Everyone gets shots from the lowest handicap; without all three
// handicaps it's played level.
function sixesGame(holes, myPH, match) {
  const people = [
    { key: "me", name: "You", hcp: finiteOrNull(myPH), gross: holes.map(h => finiteOrNull(h.strokes) || null) },
    ...(match.players || []).map((p, i) => ({
      key: i, name: p.name, hcp: finiteOrNull(p.playingHandicap), gross: holes.map((_, k) => finiteOrNull(p.strokes?.[k]) || null)
    }))
  ];
  const given = matchShotsGiven(people, holes, match, matchAllowance(match));
  people.forEach((p, j) => {
    p.shots = given ? placeShots(matchPlayerHoles(holes, match, p.key), given[j]) : holes.map(() => 0);
    p.net = netScores(p.gross, p.shots);
  });
  const perHole = holes.map((_, i) => (people.every(p => p.net[i] !== null) ? sixesPoints(people.map(p => p.net[i])) : null));
  const rows = people.map((p, j) => ({
    key: p.key, name: p.name, shots: p.shots,
    points: perHole.map(h => (h ? h[j] : null)),
    total: perHole.reduce((s, h) => s + (h ? h[j] : 0), 0)
  }));
  const holesIn = perHole.filter(Boolean).length;
  return { rows, holesIn, finished: holes.length > 0 && holesIn === holes.length };
}

// Scramble: the team's gross (your holes), its handicap from the weights
// above, and net. teamHcp / net are null until every handicap is in.
function scrambleTeam(holes, myPH, match) {
  const hs = [myPH, ...(match.players || []).map(p => p.playingHandicap)].map(finiteOrNull);
  const weights = SCRAMBLE_WEIGHTS[hs.length];
  const gross = holes.reduce((s, h) => s + (Number(h.strokes) || 0), 0);
  const scored = holes.filter(h => Number(h.strokes));
  const par = scored.reduce((s, h) => s + (Number(h.par) || 0), 0);
  let teamHcp = null;
  if (weights && hs.every(h => h !== null)) {
    const sorted = [...hs].sort((a, b) => a - b);
    teamHcp = Math.round(sorted.reduce((s, h, i) => s + h * weights[i] / 100, 0));
  }
  // Net once every hole is in (mid-round, a part-net would just confuse).
  const net = teamHcp === null || !holes.length || scored.length < holes.length ? null : gross - teamHcp;
  return { size: hs.length, weights, gross, par, teamHcp, net, holesIn: scored.length };
}

// --- Words ---------------------------------------------------------------------------

function matchStateText(st) {
  if (!st.thru) return "Not started";
  const up = Math.abs(st.lead);
  return st.lead === 0 ? "All square" : `${up} ${st.lead > 0 ? "UP" : "DOWN"}`;
}

// "Won 3&2 v Dave", "Halved v Dave", "Lost 1 up v Dave & Sam".
function matchResultText(result, margin, name) {
  const v = name ? ` v ${name}` : "";
  if (result === "won") return `Won ${margin}${v}`;
  if (result === "lost") return `Lost ${margin}${v}`;
  if (result === "halved") return `Halved${v}`;
  return "";
}

// A match's line, finished or not: "Won 3&2 v Dave" / "2 UP thru 14 v Dave".
function contestLine(c, withName = true) {
  if (c.others) return othersLine(c, withName);
  const v = withName ? ` v ${c.label}` : "";
  if (c.finished) return matchResultText(c.result, c.margin, withName ? c.label : "");
  return c.thru ? `${matchStateText(c)} thru ${c.thru}${v} (not finished)` : `Not started${v}`;
}

// The same for the two opponents' own match: "Dave beat Sam 3&2".
function othersLine(c, withName = true) {
  const [a, b] = c.others;
  if (c.finished) {
    if (c.result === "halved") return withName ? `${a} and ${b} halved` : "Halved";
    return c.result === "won" ? `${a} beat ${b} ${c.margin}` : `${b} beat ${a} ${c.margin}`;
  }
  const v = withName ? `${a} v ${b}: ` : "";
  return c.thru ? `${v}${othersStateText(c)} thru ${c.thru} (not finished)` : `${v}Not started`;
}
function othersStateText(c) {
  if (!c.thru) return "Not started";
  return c.lead === 0 ? "All square" : `${c.others[c.lead > 0 ? 0 : 1]} ${Math.abs(c.lead)} UP`;
}

// "You 42 · Dave 36 · Sam 30", most points first.
function sixesTotals(g) {
  return [...g.rows].sort((a, b) => b.total - a.total).map(r => `${r.name} ${r.total}`).join(" · ");
}
function sixesThru(g) {
  return g.finished ? "" : ` after ${g.holesIn} hole${g.holesIn === 1 ? "" : "s"}`;
}
// Where you came: "1st", "joint 2nd".
function sixesPlace(g) {
  const mine = g.rows[0].total;
  const place = ["1st", "2nd", "3rd"][g.rows.filter(r => r.total > mine).length];
  return `${g.rows.filter(r => r.total === mine).length > 1 ? "joint " : ""}${place}`;
}
function sixesLine(g) {
  return g.holesIn ? `Split Sixes · ${sixesTotals(g)}${sixesThru(g)}` : "Split Sixes · not started";
}

function scrambleLine(t) {
  const vsPar = t.par ? ` (${formatVsPar(t.gross - t.par)})` : "";
  return t.teamHcp === null
    ? `Team of ${t.size} · ${t.gross || "–"} gross${vsPar}`
    : `Team of ${t.size} · ${t.gross || "–"} gross${vsPar} · team handicap ${t.teamHcp}${t.net !== null ? ` · net ${t.net}` : ""}`;
}

// --- Setup screen --------------------------------------------------------------------

// Names (and the handicap they last played off) from earlier matches.
function pastMatchPlayers() {
  const byName = new Map();
  matches
    .filter(m => m.sport === "golf" && m.golfMatch)
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
    .forEach(m => m.golfMatch.players.forEach(p => {
      if (p.name) byName.set(p.name.toLowerCase(), { name: p.name, playingHandicap: p.playingHandicap });
    }));
  return [...byName.values()];
}

function matchSetupHtml() {
  return `
    <p class="label">Playing a match?</p>
    <div class="rail" id="golf-match-format" role="group" aria-label="Match format" style="flex-wrap:wrap;margin-top:8px;">
      <button type="button" class="chip" data-match-format="" aria-pressed="true">No match</button>
      ${MATCH_FORMATS.map(f => `<button type="button" class="chip" data-match-format="${f.id}" aria-pressed="false">${f.label}</button>`).join("")}
    </div>
    <div id="golf-match-fields" class="mp-setup" hidden></div>
    <datalist id="golf-player-names">${pastMatchPlayers().map(o => `<option value="${escapeHtml(o.name)}"></option>`).join("")}</datalist>`;
}

let matchSetupSize = 4; // scramble team size

function renderMatchFields(formatId) {
  const box = document.getElementById("golf-match-fields");
  // Keep whatever's been typed when switching format.
  const typed = [...box.querySelectorAll("[data-mp-name]")].map(i => ({
    name: i.value, hcp: box.querySelector(`[data-mp-hcp="${i.dataset.mpName}"]`)?.value || "",
    tee: box.querySelector(`[data-mp-tee="${i.dataset.mpName}"]`)?.value || ""
  }));
  const teeOptions = matchSetupTees();
  box.hidden = !formatId;
  if (!formatId) { box.innerHTML = ""; return; }
  const f = matchFormat(formatId);
  const partners = f.id === "scramble" ? matchSetupSize - 1 : f.partners;
  let n = 0;
  // Whose own tees matter: not a scramble's (one team score), and in
  // foursomes one choice for the other side's one ball.
  const teeSelect = (i) => {
    if (f.id === "scramble" || (f.id === "foursomes" && i !== partners)) return "";
    const label = f.id === "foursomes" ? "Their tees" : "Tees";
    return `
      <label class="mp-tee"><span>${label}</span>
        <select data-mp-tee="${i}">${teeOptions.map(o => `<option value="${escapeHtml(o.value)}"${typed[i]?.tee === o.value ? " selected" : ""}>${escapeHtml(o.label)}</option>`).join("")}</select>
      </label>`;
  };
  const row = (placeholder) => {
    const i = n++;
    return `
      <div class="mp-player">
        <input type="text" data-mp-name="${i}" maxlength="60" list="golf-player-names" autocomplete="off" placeholder="${placeholder}" aria-label="${placeholder}" value="${escapeHtml(typed[i]?.name || "")}">
        <input type="text" inputmode="numeric" data-mp-hcp="${i}" placeholder="Hcp" aria-label="${placeholder}: handicap" value="${escapeHtml(typed[i]?.hcp || "")}">
        ${teeSelect(i)}
      </div>`;
  };
  const partnerRows = Array.from({ length: partners }, (_, k) => row(f.id === "scramble" ? `Teammate ${k + 1}` : "Your partner")).join("");
  const oppRows = Array.from({ length: f.opponents }, (_, k) => row(f.opponents > 1 ? `Opponent ${k + 1}` : "Opponent")).join("");
  box.innerHTML = `
    <p class="mp-setup__hint">${f.hint}</p>
    ${f.id === "scramble" ? `
      <p class="label">Team size</p>
      <div class="rail" id="golf-scramble-size" role="group" aria-label="Team size" style="margin-top:8px;">
        ${[2, 3, 4].map(s => `<button type="button" class="chip" data-scramble-size="${s}" aria-pressed="${s === matchSetupSize}">${s}</button>`).join("")}
      </div>` : ""}
    ${partners ? `<p class="label">${f.id === "scramble" ? "Your team" : "Your partner"}</p>${partnerRows}` : ""}
    ${f.opponents ? `<p class="label">${f.opponents > 1 ? "Opponents" : "Opponent"}</p>${oppRows}` : ""}
    ${f.id === "scramble"
      ? `<p class="mp-setup__note">Team handicap: ${SCRAMBLE_WEIGHTS[matchSetupSize].join("% / ")}% of each handicap, lowest first.</p>`
      : `<div class="mp-allowance">
          <label class="label" for="golf-match-allowance">Handicap allowance</label>
          <span><input type="number" inputmode="numeric" id="golf-match-allowance" min="0" max="100" value="${f.allowance}"> %</span>
        </div>
        <p class="mp-setup__note">${f.id === "foursomes" ? "Of each pair's combined handicaps; the higher pair gets the difference." : "Of the difference from the lowest handicap, who plays off 0."} ${f.id === "sixes" ? "Full difference is usual; change it if you play it another way." : "The WHS default; change it if your club uses another."}</p>
        <p class="mp-setup__note">Different tees: enter each handicap for the tees they're playing. If par is different too, the extra shots are added for you.</p>`}`;
}

// The tees someone else can be put on: the course's own when it came from
// course search, else just "different", which asks for their pars next.
function matchSetupTees() {
  const course = document.getElementById("golf-course-name") ? pickedCourse : null;
  return [
    { value: "", label: "Same as you" },
    ...(course?.tees || []).map((t, i) => ({ value: `${course.id}:${i}`, label: matchTeeLabel(t) })),
    { value: "other", label: course ? "Other tees" : "Different tees" }
  ];
}
const matchTeeName = (t) => (t.gender === "women" ? `${t.name} (W)` : t.name);
const matchTeeLabel = (t) => `${matchTeeName(t)} · par ${t.par}${t.yards ? ` · ${Number(t.yards).toLocaleString("en-GB")} yds` : ""}`;

// A tee's holes put on a player, for as many holes as the round has.
function matchPutTee(player, name, holes, numHoles) {
  player.tee = name ? String(name).slice(0, 60) : null;
  player.pars = Array.from({ length: numHoles }, (_, i) => finiteOrNull(holes[i]?.par) || null);
  player.sis = Array.from({ length: numHoles }, (_, i) => finiteOrNull(holes[i]?.si) || null);
}
function matchClearTee(player) {
  player.tee = null; player.pars = null; player.sis = null;
}
const matchHasTee = (p) => !!(p.tee || (p.pars || []).some(Boolean) || (p.sis || []).some(Boolean));

// The course or tee changed: offer its tees, keeping what's been typed.
function refreshMatchTees() {
  const format = document.querySelector("#golf-match-format [aria-pressed='true']")?.dataset.matchFormat;
  if (format) renderMatchFields(format);
}

function wireMatchSetup() {
  const rail = document.getElementById("golf-match-format");
  const box = document.getElementById("golf-match-fields");
  rail.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-match-format]");
    if (!chip) return;
    rail.querySelectorAll("[data-match-format]").forEach(c => c.setAttribute("aria-pressed", String(c === chip)));
    renderMatchFields(chip.dataset.matchFormat);
    box.querySelector("[data-mp-name]")?.focus();
  });
  box.addEventListener("click", (event) => {
    const size = event.target.closest("[data-scramble-size]");
    if (!size) return;
    matchSetupSize = Number(size.dataset.scrambleSize);
    renderMatchFields("scramble");
  });
  // Someone you've played with before: their last handicap fills in as soon
  // as the name matches (picked from the list or typed in full), and goes
  // again if the name changes. Only a handicap the app filled in is
  // touched; one typed by hand stays. Filled on input, not change: change
  // fires as you tap into the handicap box, so what you then typed was
  // added on to the filled-in number.
  box.addEventListener("input", (event) => {
    const t = event.target;
    if (t.dataset?.mpHcp !== undefined) { t.dataset.auto = ""; return; }
    if (t.dataset?.mpName === undefined) return;
    const hcp = box.querySelector(`[data-mp-hcp="${t.dataset.mpName}"]`);
    if (!hcp || (hcp.value && hcp.dataset.auto !== "1")) return;
    const known = pastMatchPlayers().find(o => o.name.toLowerCase() === t.value.trim().toLowerCase());
    const fill = known && finiteOrNull(known.playingHandicap) !== null ? handicapLabel(known.playingHandicap) : "";
    hcp.value = fill;
    hcp.dataset.auto = fill ? "1" : "";
  });
  // Tapping a filled-in handicap selects it, so typing replaces it.
  box.addEventListener("focusin", (event) => {
    if (event.target.dataset?.auto === "1") event.target.select();
  });
}

function readHandicapText(raw) {
  const t = String(raw ?? "").trim();
  if (t === "") return "";
  const n = Math.round(Number(t.replace(/^\+/, "-")));
  return Number.isFinite(n) && n >= -10 && n <= 54 ? n : "";
}

// The match from the setup screen: null for no match, or { missing: input }
// when a name is still empty.
function readMatchSetup(numHoles) {
  const format = document.querySelector("#golf-match-format [aria-pressed='true']")?.dataset.matchFormat;
  if (!format) return null;
  const f = matchFormat(format);
  const box = document.getElementById("golf-match-fields");
  const nameInputs = [...box.querySelectorAll("[data-mp-name]")];
  const empty = nameInputs.find(i => !i.value.trim());
  if (empty) return { missing: empty };
  const partners = f.id === "scramble" ? matchSetupSize - 1 : f.partners;
  const allowance = finiteOrNull(document.getElementById("golf-match-allowance")?.value);
  const teeOf = (i) => box.querySelector(`[data-mp-tee="${i}"]`)?.value || "";
  const withTee = (player, value) => {
    const t = value && value !== "other" ? pickedCourse?.tees[Number(value.split(":").pop())] : null;
    if (t) matchPutTee(player, matchTeeName(t), t.holes, numHoles);
    return player;
  };
  return {
    format,
    // Someone's pars still to be typed in: the tees screen comes next, on them.
    askTees: nameInputs.findIndex((_, i) => teeOf(i) === "other"),
    allowance: f.id === "scramble" ? null : Math.max(0, Math.min(100, allowance ?? f.allowance)),
    players: nameInputs.map((input, i) => withTee({
      name: input.value.trim(),
      side: i < partners ? "partner" : "opponent",
      playingHandicap: readHandicapText(box.querySelector(`[data-mp-hcp="${i}"]`).value),
      strokes: Array.from({ length: numHoles }, () => null)
    }, teeOf(i)))
  };
}

// --- Hole screen ------------------------------------------------------------------------

// Who gets a stepper on the hole screen: everyone whose own ball counts.
// Foursomes: just the other side's one ball (on the first opponent).
function matchStepperPlayers(match) {
  const f = matchFormat(match.format);
  if (f.id === "scramble") return [];
  if (f.id === "foursomes") {
    const opps = match.players.map((p, i) => (p.side === "opponent" ? i : -1)).filter(i => i >= 0);
    return [{ i: opps[0], label: opps.map(i => match.players[i].name).join(" & ") }];
  }
  return match.players.map((p, i) => ({ i, label: p.name, partner: p.side === "partner" }));
}

// Above your own stepper: whose score it is.
function matchMyScoreLabel(match) {
  if (!match) return "";
  const f = matchFormat(match.format);
  const text = f.id === "scramble" ? "Team score" : f.id === "foursomes" ? "Your side's score" : "Your score";
  return `<p class="label mp-mine">${text}<span id="mp-my-note"></span></p>`;
}

function matchHoleHtml(match, holeIndex) {
  if (!match) return "";
  const f = matchFormat(match.format);
  const rows = matchStepperPlayers(match).map(({ i, label, partner }) => {
    const v = match.players[i].strokes?.[holeIndex] || 0;
    return `
      <div class="mp-hole__row${partner ? " mp-hole__row--partner" : ""}">
        <div class="mp-hole__who">
          <p class="mp-hole__name">${escapeHtml(label)}${partner ? ` <span class="label">partner</span>` : ""}</p>
          <p class="label" data-mp-note="${i}"></p>
        </div>
        <div class="stepper">
          <button type="button" data-mp-step="${i}" data-d="-1" aria-label="One fewer for ${escapeHtml(label)}">−</button>
          <output data-mp-out="${i}" aria-label="${escapeHtml(label)}'s score">${v}</output>
          <button type="button" class="plus" data-mp-step="${i}" data-d="1" aria-label="One more for ${escapeHtml(label)}">+</button>
        </div>
      </div>`;
  }).join("");
  const states = f.id === "threeball" ? 3 : f.id === "sixes" ? 2 : 1;
  return `
    <div class="card mp-hole">
      ${rows}
      ${Array.from({ length: states }, (_, c) => `<p class="mp-hole__state" data-mp-state="${c}" aria-live="polite"></p>`).join("")}
      ${rows ? `<button type="button" class="btn btn--ghost btn--sm" id="mp-hole-tees">Tees and pars</button>` : ""}
    </div>`;
}

// The card's steppers. Wired on the card itself, which is new on every hole,
// so listeners can't pile up across holes.
function wireMatchHole(onChange) {
  const card = document.querySelector(".mp-hole");
  if (!card) return;
  card.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-mp-step]");
    if (!btn) return;
    const out = card.querySelector(`[data-mp-out="${btn.dataset.mpStep}"]`);
    out.textContent = Math.max(0, Number(out.textContent) + Number(btn.dataset.d));
    onChange();
  });
}

// This hole's unsaved numbers, written into a copy of the match.
function matchWithHole(match, i) {
  const outs = document.querySelectorAll("[data-mp-out]");
  if (!outs.length) return match;
  const players = match.players.map(p => ({ ...p, strokes: [...(p.strokes || [])] }));
  outs.forEach(o => { players[Number(o.dataset.mpOut)].strokes[i] = Number(o.textContent) || null; });
  return { ...match, players };
}

function shotNote(s, who) {
  if (s === null) return "Add this hole's SI for shots";
  if (!s) return who === "You" ? "" : "No shots here";
  const n = Math.abs(s);
  const what = n === 1 ? "a shot" : `${n} shots`;
  return s > 0 ? `${who === "You" ? "You get" : "Gets"} ${what} here` : `${who === "You" ? "You give" : "Gives"} ${what} back here`;
}

// "Par 5, SI 3 · " before someone's shots, when this hole is different for them.
function matchTeeNote(holes, match, key, i) {
  const own = matchPlayerHoles(holes, match, key)[i], yours = holes[i];
  const bits = [
    Number(own.par) !== Number(yours.par) ? `Par ${own.par}` : "",
    Number(own.si) !== Number(yours.si) ? `SI ${own.si}` : ""
  ].filter(Boolean);
  return bits.length ? `${bits.join(", ")} · ` : "";
}

function paintMatchHole(match, holesNow, i, myPH) {
  if (!match) return;
  const f = matchFormat(match.format);
  const m = matchWithHole(match, i);

  if (f.id === "scramble") {
    const t = scrambleTeam(holesNow, myPH, m);
    const el = document.querySelector('[data-mp-state="0"]');
    if (el) el.textContent = scrambleLine(t);
    return;
  }
  if (f.id === "sixes") {
    const g = sixesGame(holesNow, myPH, m);
    const shots = (key) => g.rows.find(r => r.key === key)?.shots[i] ?? null;
    document.querySelectorAll("[data-mp-note]").forEach(el => { el.textContent = matchTeeNote(holesNow, m, Number(el.dataset.mpNote), i) + shotNote(shots(Number(el.dataset.mpNote)), "Them"); });
    const note = shotNote(shots("me"), "You");
    const mine = document.getElementById("mp-my-note");
    if (mine) mine.textContent = note ? ` · ${note}` : "";
    const [hole, total] = [0, 1].map(k => document.querySelector(`[data-mp-state="${k}"]`));
    const inYet = g.rows[0].points[i] !== null;
    if (hole) hole.textContent = inYet ? `This hole: ${g.rows.map(r => `${r.name} ${r.points[i]}`).join(" · ")}` : "This hole: needs all three scores";
    if (total) total.textContent = g.holesIn ? `Total: ${sixesTotals(g)}${sixesThru(g)}` : "";
    return;
  }
  const contests = matchContests(holesNow, myPH, m);
  // Yours come first, so an opponent's note is about their match with you.
  const shotsFor = (k) => {
    const c = contests.find(c => c.shots[k] !== undefined);
    return c ? c.shots[k][i] : 0;
  };
  document.querySelectorAll("[data-mp-note]").forEach(el => { el.textContent = matchTeeNote(holesNow, m, Number(el.dataset.mpNote), i) + shotNote(shotsFor(Number(el.dataset.mpNote)), "Them"); });
  // Three-ball: your shots can differ per match, so say it per match below.
  const mine = document.getElementById("mp-my-note");
  if (mine) mine.textContent = f.id === "threeball" ? "" : (shotNote(shotsFor("me"), "You") ? ` · ${shotNote(shotsFor("me"), "You")}` : "");

  contests.forEach((c, k) => {
    const el = document.querySelector(`[data-mp-state="${k}"]`);
    if (!el) return;
    const r = c.perHole[i];
    if (c.others) {
      // Their shots against each other can differ from their shots against
      // you, which is what the notes by their names say, so spell them out.
      const [a, b] = Object.keys(c.shots).map(Number).sort((x, y) => x - y);
      const gets = [[a, c.others[0]], [b, c.others[1]]].filter(([j]) => c.shots[j][i]).map(([j, name]) => ` (${name} ${c.shots[j][i] > 0 ? "gets" : "gives back"} ${Math.abs(c.shots[j][i]) === 1 ? "a shot" : `${Math.abs(c.shots[j][i])} shots`})`).join("");
      const won = r === 1 ? `${c.others[0]} wins the hole · ` : r === -1 ? `${c.others[1]} wins the hole · ` : r === 0 ? "Hole halved · " : "";
      const line = c.finished && c.thru < i + 1 ? `Match over: ${contestLine(c, false)} after ${c.thru}`
        : c.finished ? `${won}${contestLine(c, false)}`
        : `${won}${othersStateText(c)}${c.dormie ? " (dormie)" : ""}${c.thru ? ` thru ${c.thru}` : ""}`;
      el.textContent = `${c.others.join(" v ")}${gets}: ${line}`;
      return;
    }
    const prefix = f.id === "threeball" ? `v ${c.label}: ` : "";
    const hole = r === 1 ? "you win the hole" : r === -1 ? `${f.id === "threeball" ? "they win" : `${c.label} win${c.opponents.length > 1 ? "" : "s"}`} the hole` : r === 0 ? "hole halved" : "";
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    let text;
    if (c.finished && c.thru < i + 1) text = `Match over: ${contestLine(c, false).toLowerCase()} after ${c.thru}`;
    else if (c.finished) text = `${cap(hole)} · ${contestLine(c, f.id !== "threeball")}`;
    else if (r === null) text = c.thru ? `${matchStateText(c)} thru ${c.thru}` : "Not started";
    else text = `${cap(hole)} · ${matchStateText(c)}${c.dormie ? " (dormie)" : ""} thru ${c.thru}`;
    el.textContent = prefix + text;
  });
}

function saveMatchHoleInputs(match, i) {
  if (!match) return;
  document.querySelectorAll("[data-mp-out]").forEach(o => {
    match.players[Number(o.dataset.mpOut)].strokes[i] = Number(o.textContent) || null;
  });
}

// --- Finish screen -------------------------------------------------------------------

function matchFinishFieldsHtml(match) {
  if (!match) return "";
  const f = matchFormat(match.format);
  return `
    <div class="mp-finish">
      <p class="label">${f.id === "scramble" ? "Your team's handicaps" : "Everyone's handicaps (for shots)"}</p>
      ${match.players.map((p, i) => `
        <div class="mp-player mp-player--readonly">
          <label for="mp-fin-hcp-${i}">${escapeHtml(p.name)}${p.side === "partner" && f.id !== "scramble" ? ` <span class="label">partner</span>` : ""}</label>
          <input type="text" inputmode="numeric" id="mp-fin-hcp-${i}" data-mp-fin-hcp="${i}" value="${escapeHtml(handicapLabel(p.playingHandicap ?? ""))}" placeholder="Hcp">
        </div>`).join("")}
      ${f.id === "scramble" ? "" : `
        <div class="mp-allowance">
          <label class="label" for="mp-fin-allowance">Handicap allowance</label>
          <span><input type="number" inputmode="numeric" id="mp-fin-allowance" min="0" max="100" value="${matchAllowance(match)}"> %</span>
        </div>`}
    </div>`;
}

// Reads the finish screen's handicap fields back into the match.
function readMatchFinish(match) {
  if (!match) return;
  document.querySelectorAll("[data-mp-fin-hcp]").forEach(input => {
    match.players[Number(input.dataset.mpFinHcp)].playingHandicap = readHandicapText(input.value);
  });
  const a = document.getElementById("mp-fin-allowance");
  if (a) match.allowance = Math.max(0, Math.min(100, finiteOrNull(a.value) ?? matchFormat(match.format).allowance));
}

// The lines under the score: one per match, or the scramble team's score.
function matchSummaryLines(holes, myPH, match) {
  if (!match) return [];
  if (match.format === "scramble") return [scrambleLine(scrambleTeam(holes, myPH, match))];
  if (match.format === "sixes") return [sixesLine(sixesGame(holes, myPH, match))];
  const f = matchFormat(match.format);
  return matchContests(holes, myPH, match).map(c => `${f.id === "singles" ? "" : `${f.label} · `}${contestLine(c)}`);
}

// --- Saving -----------------------------------------------------------------------------

// golf_details columns. Singles, four-ball and foursomes are one match, so
// their result is stored; three-ball (three results), Split Sixes and
// scramble are worked out from the scores when shown.
function matchColumnsFor(holes, myPH, match) {
  if (!match) return { match_format: null, match_result: null, match_margin: null, match_allowance: null };
  const one = ["singles", "fourball", "foursomes"].includes(match.format) ? matchContests(holes, myPH, match)[0] : null;
  return {
    match_format: match.format,
    match_result: one?.result ?? null,
    match_margin: one?.margin ?? null,
    match_allowance: match.format === "scramble" ? null : matchAllowance(match)
  };
}

function matchPlayerRowsFor(matchId, holes, match) {
  // The tee columns only go in when someone has their own tees, so every
  // other round saves even where the columns don't exist yet. All rows in one
  // insert need the same columns.
  const anyTee = (match?.players || []).some(matchHasTee);
  const perHole = (list) => (list?.some(Boolean) ? holes.map((_, i) => finiteOrNull(list[i]) || null) : null);
  return (match?.players || []).map((pl, index) => ({
    match_id: matchId, position: index + 1, name: pl.name, side: pl.side,
    playing_handicap: finiteOrNull(pl.playingHandicap),
    strokes: holes.map((_, i) => Number(pl.strokes?.[i]) || null),
    ...(anyTee ? { tee_name: pl.tee || null, pars: perHole(pl.pars), stroke_indexes: perHole(pl.sis) } : {})
  }));
}

// A saved round's match, ready to edit (scores padded to the round's holes).
function matchForEditing(saved, numHoles) {
  if (!saved) return null;
  return {
    format: saved.format,
    allowance: saved.allowance,
    players: saved.players.map(p => ({ ...p, strokes: Array.from({ length: numHoles }, (_, i) => p.strokes?.[i] ?? null) }))
  };
}

// --- Feed and detail page ------------------------------------------------------------------

// Short lines for the feed card's chips.
function golfMatchChip(match) {
  const g = match.golfMatch;
  if (!g || !(g.players || []).length) return [];
  const f = matchFormat(g.format);
  if (f.id === "scramble") {
    const t = scrambleTeam(match.holes || [], match.playingHandicap, g);
    return [`Scramble · ${t.net !== null ? `net ${t.net}` : `team of ${t.size}`}`];
  }
  if (f.id === "sixes") {
    const s = sixesGame(match.holes || [], match.playingHandicap, g);
    return [s.holesIn ? `Split Sixes · ${s.rows[0].total} pts, ${sixesPlace(s)}` : "Split Sixes"];
  }
  // A stored result is what was saved; otherwise work it out from the scores.
  if (g.result && f.id !== "threeball") {
    const opps = g.players.filter(p => p.side === "opponent").map(p => p.name).join(" & ");
    return [`${f.id === "singles" ? "" : `${f.label} · `}${matchResultText(g.result, g.margin, opps)}`];
  }
  return matchContests(match.holes || [], match.playingHandicap, g).filter(c => !c.others).map(c => (c.finished ? matchResultText(c.result, c.margin, c.label) : `Match v ${c.label}`));
}

function golfMatchDetailHtml(match) {
  const g = match.golfMatch;
  if (!g || !(g.players || []).length) return "";
  const f = matchFormat(g.format);
  const partners = g.players.filter(p => p.side === "partner").map(p => p.name);
  const hcp = (p) => {
    const bits = [finiteOrNull(p.playingHandicap) !== null ? handicapLabel(p.playingHandicap) : "", p.tee ? `${p.tee} tees` : ""].filter(Boolean);
    return bits.length ? ` (${bits.join(", ")})` : "";
  };

  if (f.id === "scramble") {
    const t = scrambleTeam(match.holes, match.playingHandicap, g);
    return `
      <div class="mp-detail">
        <p class="label">Scramble · team score</p>
        <p class="mp-result mp-result--left">${t.net !== null ? `Net ${t.net}` : `${t.gross} gross`}</p>
        <p class="mp-detail__sub">With ${escapeHtml(g.players.map(p => `${p.name}${hcp(p)}`).join(", "))}${t.teamHcp !== null ? ` · team handicap ${t.teamHcp}` : ""}</p>
      </div>`;
  }

  const allowance = matchAllowance(g);
  const gaps = matchGapNotes(match.holes, match.playingHandicap, g);
  const allowanceNote = (allowance !== f.allowance ? `<p class="mp-detail__sub">${allowance}% handicap allowance</p>` : "")
    + (gaps ? `<p class="mp-detail__sub">${escapeHtml(gaps)}</p>` : "");
  const n = match.holes.length;

  if (f.id === "sixes") {
    const s = sixesGame(match.holes, match.playingHandicap, g);
    const pointPip = (v, i) => `<span class="form-pip" role="listitem" data-outcome="${v === null ? "none" : v >= 3 ? "W" : v === 2 ? "D" : "L"}" title="Hole ${i + 1}: ${v === null ? "not counted" : `${v} point${v === 1 ? "" : "s"}`}">${v === null ? "·" : v}</span>`;
    const points = (r, from, to) => `<div class="mp-pips" role="list" aria-label="${escapeHtml(r.name)}, points on holes ${from + 1} to ${to}">${r.points.slice(from, to).map((v, j) => pointPip(v, from + j)).join("")}</div>`;
    return `
      <div class="mp-detail">
        <p class="label">Split Sixes v ${escapeHtml(g.players.map(p => `${p.name}${hcp(p)}`).join(" & "))}</p>
        <p class="mp-result mp-result--left">${s.holesIn ? `${s.rows[0].total} points, ${sixesPlace(s)}${sixesThru(s)}` : "No holes with all three scores"}</p>
        ${allowanceNote}
        ${s.rows.map(r => `
          <p class="label" style="margin-top:var(--s-3);">${escapeHtml(r.name)} · ${r.total}</p>
          ${n > 9 ? points(r, 0, 9) + points(r, 9, n) : points(r, 0, n)}`).join("")}
      </div>`;
  }

  const pip = (r, i) => {
    const outcome = r === 1 ? "W" : r === -1 ? "L" : r === 0 ? "D" : "none";
    const word = r === 1 ? "won" : r === -1 ? "lost" : r === 0 ? "halved" : "not played";
    return `<span class="form-pip" data-outcome="${outcome}" title="Hole ${i + 1}: ${word}">${r === 1 ? "W" : r === -1 ? "L" : r === 0 ? "H" : "·"}</span>`;
  };
  const row = (c, from, to) => `<div class="mp-pips" role="list" aria-label="Holes ${from + 1} to ${to}">${c.perHole.slice(from, to).map((r, j) => pip(r, from + j)).join("")}</div>`;
  const contests = matchContests(match.holes, match.playingHandicap, g);
  return contests.map((c, k) => {
    if (c.others) {
      return `
      <div class="mp-detail">
        <p class="label">${f.label} · ${escapeHtml(c.others.join(" v "))}</p>
        <p class="mp-result mp-result--left">${escapeHtml(contestLine(c, false))}</p>
        <p class="mp-detail__sub">W and L are ${escapeHtml(c.others[0])}'s holes</p>
        ${n > 9 ? row(c, 0, 9) + row(c, 9, n) : row(c, 0, n)}
        ${allowanceNote}
      </div>`;
    }
    const opps = c.opponents.map(i => g.players[i]);
    // A stored result wins (what was saved); otherwise the worked-out one.
    const headline = g.result && f.id !== "threeball" ? matchResultText(g.result, g.margin, "") : contestLine(c, false);
    return `
      <div class="mp-detail">
        <p class="label">${f.label}${f.id === "threeball" ? ` · match ${k + 1}` : ""} v ${escapeHtml(opps.map(p => `${p.name}${hcp(p)}`).join(" & "))}</p>
        ${partners.length ? `<p class="mp-detail__sub">With ${escapeHtml(g.players.filter(p => p.side === "partner").map(p => `${p.name}${hcp(p)}`).join(", "))}${f.teamScore ? " · team score" : ""}</p>` : ""}
        <p class="mp-result mp-result--left">${escapeHtml(headline)}</p>
        ${n > 9 ? row(c, 0, 9) + row(c, 9, n) : row(c, 0, n)}
        ${allowanceNote}
      </div>`;
  }).join("");
}

// --- Adding or editing a match after the round ------------------------------------
//
// A round from a scorecard photo (or one saved without a match) can have a
// match added on the finish screen; a round with one can have everyone's
// scores edited. The others' scores go in on one scorecard-style grid
// rather than hole by hole, since your own are already in.

// "Priya's par is 74 to your 72, so 2 extra shots." "" when pars match.
function matchGapNotes(holes, myPH, match) {
  // Without every handicap the match is played level, extra shots included.
  const level = [myPH, ...match.players.map(p => p.playingHandicap)].some(h => finiteOrNull(h) === null);
  const total = (list) => list.reduce((s, h) => s + (Number(h.par) || 0), 0);
  return matchStepperPlayers(match).map(({ i, label }) => {
    const gap = matchParGap(holes, match, i);
    if (!gap) return "";
    const n = Math.abs(gap);
    const theirs = `${label}: par ${total(holes) + gap} to ${matchFormat(match.format).id === "foursomes" ? "your side's" : "your"} ${total(holes)}`;
    if (level) return `${theirs}. Add everyone's handicaps to allow for that.`;
    return `${theirs}, worth ${n} extra shot${n === 1 ? "" : "s"} to ${gap > 0 ? "them" : "you"}.`;
  }).filter(Boolean).join(" ");
}

function matchFinishActionsHtml(match) {
  if (match) {
    return `
      <div class="mp-actions">
        ${matchStepperPlayers(match).length ? `<button type="button" class="btn btn--ghost btn--sm" id="mp-edit-scores">Edit everyone's scores</button>
        <button type="button" class="btn btn--ghost btn--sm" id="mp-tees">Tees and pars</button>` : ""}
        <button type="button" class="btn btn--ghost btn--sm" id="mp-remove">Remove match</button>
      </div>`;
  }
  return `
    <button type="button" class="btn btn--ghost" id="mp-add-btn" style="margin-bottom:12px;">Add a match</button>
    <div id="mp-add-panel" class="card" hidden>
      ${matchSetupHtml()}
      <button type="button" class="btn" id="mp-add-continue">Enter their scores</button>
      <button type="button" class="btn btn--ghost btn--sm" id="mp-add-cancel" style="margin-top:8px;">Cancel</button>
    </div>`;
}

// `stash` keeps what's been typed on the finish screen; `back` redraws it.
function wireMatchFinishActions(round, stash, back) {
  document.getElementById("mp-add-btn")?.addEventListener("click", (event) => {
    event.currentTarget.hidden = true;
    document.getElementById("mp-add-panel").hidden = false;
    wireMatchSetup();
    document.querySelector("#mp-add-panel [data-match-format='singles']")?.click();
  });
  document.getElementById("mp-add-cancel")?.addEventListener("click", () => {
    document.getElementById("mp-add-panel").hidden = true;
    document.getElementById("mp-add-btn").hidden = false;
  });
  document.getElementById("mp-add-continue")?.addEventListener("click", () => {
    const m = readMatchSetup(round.numHoles);
    if (!m) return;
    if (m.missing) { m.missing.focus(); return; }
    round.match = m;
    stash();
    if (!matchStepperPlayers(m).length) { back(); return; } // scramble: only the team's score, which is the round's
    matchAskTees(round, () => renderMatchScoresGrid(round, back));
  });
  document.getElementById("mp-tees")?.addEventListener("click", () => {
    stash();
    renderMatchTees(round, back);
  });
  document.getElementById("mp-edit-scores")?.addEventListener("click", () => {
    stash();
    renderMatchScoresGrid(round, back);
  });
  document.getElementById("mp-remove")?.addEventListener("click", () => {
    if (!confirm("Remove the match from this round? Your own score stays.")) return;
    round.match = null;
    stash();
    back();
  });
}

function renderMatchScoresGrid(round, back) {
  const match = round.match;
  const f = matchFormat(match.format);
  const cols = matchStepperPlayers(match);
  const holes = round.holes;
  const nines = holes.length > 9 ? [[0, 9, "Out"], [9, holes.length, "In"]] : [[0, holes.length, "Total"]];
  const youLabel = f.id === "foursomes" ? "Us" : "You";
  form.dataset.sport = "golf";
  form.innerHTML = `
    <p class="label">${f.label} · everyone's scores</p>
    <p class="sc-note" style="margin-top:4px;">Your ${f.id === "foursomes" ? "side's " : ""}scores are from the round. Fill in the others; ${f.id === "sixes" ? "a hole only counts with all three scores, so if someone picked up, give them a score that puts them last." : "leave a box empty for a hole someone picked up on."}</p>
    ${nines.map(([from, to]) => `
      <div class="table-scroll">
        <table class="mp-grid">
          <thead><tr><th>Hole</th><th>Par</th><th>${youLabel}</th>${cols.map(c => `<th>${escapeHtml(c.label)}</th>`).join("")}<th aria-label="Result"></th></tr></thead>
          <tbody>
            ${holes.slice(from, to).map((h, j) => {
              const i = from + j;
              return `<tr>
                <td class="num">${i + 1}</td>
                <td class="num">${h.par || "–"}</td>
                <td class="num">${h.strokes || "–"}</td>
                ${cols.map(c => `<td><input type="number" inputmode="numeric" min="1" max="20" class="mp-grid__input" data-mp-grid="${c.i}:${i}" value="${match.players[c.i].strokes?.[i] ?? ""}" aria-label="${escapeHtml(c.label)}, hole ${i + 1}"></td>`).join("")}
                <td class="mp-grid__res" data-mp-res="${i}"></td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>`).join("")}
    <div id="mp-grid-summary" class="mp-result"></div>
    <button type="button" class="btn" id="mp-grid-done" style="margin-top:12px;">Done</button>`;

  // Someone off different tees: their par beside the box, where it isn't yours.
  form.querySelectorAll("[data-mp-grid]").forEach(input => {
    const [p, i] = input.dataset.mpGrid.split(":").map(Number);
    const par = matchPlayerHoles(holes, match, p)[i].par;
    if (Number(par) !== Number(holes[i].par)) input.insertAdjacentHTML("afterend", `<small class="mp-grid__par">par ${Number(par)}</small>`);
  });

  const paint = () => {
    // Your own matches only; the opponents' one is in the summary below.
    const contests = matchContests(holes, round.playingHandicap, match).filter(c => !c.others);
    const sixes = f.id === "sixes" ? sixesGame(holes, round.playingHandicap, match) : null;
    holes.forEach((_, i) => {
      const cell = form.querySelector(`[data-mp-res="${i}"]`);
      if (sixes) {
        cell.textContent = sixes.rows[0].points[i] === null ? "" : sixes.rows.map(r => r.points[i]).join("–");
        return;
      }
      cell.innerHTML = contests.map(c => {
        const r = c.perHole[i];
        return r === null ? "" : `<span class="form-pip" data-outcome="${r === 1 ? "W" : r === -1 ? "L" : "D"}">${r === 1 ? "W" : r === -1 ? "L" : "H"}</span>`;
      }).join("");
    });
    document.getElementById("mp-grid-summary").innerHTML = matchSummaryLines(holes, round.playingHandicap, match)
      .map(line => `<p>${escapeHtml(line)}</p>`).join("");
  };
  form.querySelectorAll("[data-mp-grid]").forEach(input => input.addEventListener("input", () => {
    const [p, i] = input.dataset.mpGrid.split(":").map(Number);
    const v = Math.round(Number(input.value));
    match.players[p].strokes[i] = v >= 1 && v <= 20 ? v : null;
    paint();
  }));
  paint();
  document.getElementById("mp-grid-done").addEventListener("click", back);
}

// --- Tees and pars -----------------------------------------------------------------
//
// Who's off different tees, and their par and stroke index per hole. Opened
// at the start ("Different tees"), from the hole screen, and from the finish
// screen, so a round already saved can be put right through Edit round.

// Straight to the tees screen if the setup said someone's pars are to come.
function matchAskTees(round, next) {
  const who = round.match?.askTees;
  if (round.match) delete round.match.askTees;
  if (who >= 0) renderMatchTees(round, next, who);
  else next();
}

// Tees used at this course before, by anyone, for courses typed in by hand.
function matchTeesPlayed(round) {
  const byName = new Map();
  const add = (name, holes) => {
    if (name && holes.length >= round.numHoles && holes.some(h => Number(h.par))) byName.set(name.toLowerCase(), { name, holes });
  };
  matches
    .filter(m => m.golfKind === "round" && (m.courseName || "").trim().toLowerCase() === (round.courseName || "").trim().toLowerCase())
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
    .forEach(m => {
      add(m.teeName, m.holes || []);
      (m.golfMatch?.players || []).forEach((p, k) => { if (p.tee) add(p.tee, matchPlayerHoles(m.holes || [], m.golfMatch, k)); });
    });
  return [...byName.values()];
}

function renderMatchTees(round, back, who = null) {
  const match = round.match;
  const people = matchStepperPlayers(match);
  const holes = round.holes;
  const foursomes = matchFormat(match.format).id === "foursomes";
  let current = people.some(p => p.i === who) ? who : people[0].i;
  let tees = matchTeesPlayed(round);
  const sum = (list) => list.reduce((s, h) => s + (Number(h.par) || 0), 0);

  // On their own, so the course's tees can appear without redrawing boxes
  // someone may be typing in.
  const chips = () => {
    const p = match.players[current], own = matchHasTee(p);
    return `
      <button type="button" class="chip" data-tee-pick="same" aria-pressed="${!own}">Same as ${foursomes ? "yours" : "you"}</button>
      ${tees.map((t, k) => `<button type="button" class="chip" data-tee-pick="${k}" aria-pressed="${own && p.tee === t.name}">${escapeHtml(t.name)} · par ${sum(t.holes.slice(0, holes.length))}</button>`).join("")}`;
  };

  const draw = () => {
    const p = match.players[current];
    const label = people.find(x => x.i === current).label;
    const nines = holes.length > 9 ? [[0, 9], [9, holes.length]] : [[0, holes.length]];
    form.dataset.sport = "golf";
    form.innerHTML = `
      <div>
        <h2 class="gym-heading">Tees and pars</h2>
        <p class="gym-sub">For anyone playing off different tees from ${foursomes ? "your side" : "you"}.</p>
      </div>
      ${people.length > 1 ? `
        <div class="chips" role="group" aria-label="Player">
          ${people.map(x => `<button type="button" class="chip" data-tee-who="${x.i}" aria-pressed="${x.i === current}">${escapeHtml(x.label)}</button>`).join("")}
        </div>` : ""}
      <p class="label">${escapeHtml(label)}'s tees</p>
      <div class="chips course-tees" id="mp-tee-chips" role="group" aria-label="${escapeHtml(label)}'s tees">${chips()}</div>
      <div class="field">
        <label class="label" for="mp-tee-name">Tee name (optional)</label>
        <input type="text" id="mp-tee-name" maxlength="60" placeholder="e.g. Red" value="${escapeHtml(p.tee || "")}">
      </div>
      <p class="sc-note">Only fill in the holes that are different. Empty boxes are the same as yours, shown in grey.</p>
      ${nines.map(([from, to]) => `
        <table class="mp-grid mp-grid--tees">
          <thead><tr><th>Hole</th><th>Your par</th><th>Their par</th><th>Their SI</th></tr></thead>
          <tbody>${holes.slice(from, to).map((h, j) => {
            const i = from + j;
            return `<tr>
              <td class="num">${i + 1}</td>
              <td class="num">${h.par || "–"}</td>
              <td><input type="number" inputmode="numeric" class="mp-grid__input" data-tee-par="${i}" value="${p.pars?.[i] ?? ""}" placeholder="${h.par || ""}" aria-label="${escapeHtml(label)}, hole ${i + 1} par"></td>
              <td><input type="number" inputmode="numeric" class="mp-grid__input" data-tee-si="${i}" value="${p.sis?.[i] ?? ""}" placeholder="${h.si || ""}" aria-label="${escapeHtml(label)}, hole ${i + 1} stroke index"></td>
            </tr>`;
          }).join("")}</tbody>
        </table>`).join("")}
      <p id="mp-tee-gap" class="mp-result" aria-live="polite"></p>
      <button type="button" class="btn" id="mp-tees-done" style="margin-top:12px;">Done</button>`;

    const gap = () => { document.getElementById("mp-tee-gap").textContent = matchGapNotes(holes, round.playingHandicap, match) || "Same par as you."; };
    const keep = () => { if (!round.editingMatchId) saveRoundProgress(); };
    const checks = () => holes.flatMap((_, i) => [
      { el: form.querySelector(`[data-tee-par="${i}"]`), rule: "holePar", label: `Hole ${i + 1} par` },
      { el: form.querySelector(`[data-tee-si="${i}"]`), rule: "si", label: `Hole ${i + 1} SI` }
    ]);
    form.querySelectorAll("[data-tee-par], [data-tee-si]").forEach(input => input.addEventListener("input", () => {
      const isPar = input.dataset.teePar !== undefined;
      const i = Number(isPar ? input.dataset.teePar : input.dataset.teeSi);
      const field = isPar ? "pars" : "sis";
      if (!p[field]) p[field] = holes.map(() => null);
      // Half-typed or impossible numbers aren't kept (Done points them out).
      p[field][i] = validationMessage(input.value, VALIDATION_RULES[isPar ? "holePar" : "si"]) ? null : finiteOrNull(input.value);
      gap(); keep();
    }));
    document.getElementById("mp-tee-name").addEventListener("input", (e) => { p.tee = e.target.value.trim() || null; keep(); });
    form.querySelectorAll("[data-tee-who]").forEach(b => b.addEventListener("click", () => {
      if (!validateFields(checks())) return;
      current = Number(b.dataset.teeWho);
      draw();
    }));
    document.getElementById("mp-tee-chips").addEventListener("click", (e) => {
      const b = e.target.closest("[data-tee-pick]");
      if (!b) return;
      if (b.dataset.teePick === "same") matchClearTee(p);
      else { const t = tees[Number(b.dataset.teePick)]; matchPutTee(p, t.name, t.holes, holes.length); }
      keep(); draw();
    });
    document.getElementById("mp-tees-done").addEventListener("click", () => {
      if (!validateFields(checks())) return;
      back();
      window.scrollTo(0, 0);
    });
    gap();
  };
  draw();
  window.scrollTo(0, 0);

  // A course from course search has every tee's scorecard. They arrive a
  // moment later; anything typed meanwhile is already on the player.
  const apiId = round.tee?.apiId || round.courseApiId;
  if (apiId) {
    golfCoursesCall({ action: "course", id: apiId }).then(({ course }) => {
      if (!document.getElementById("mp-tees-done") || golfRound !== round || !course?.tees?.length) return;
      tees = course.tees.map(t => ({ name: matchTeeName(t), holes: t.holes }));
      document.getElementById("mp-tee-chips").innerHTML = chips();
    }).catch(() => { /* typing the pars in still works */ });
  }
}

// --- Insights: your match-play record ----------------------------------------------

// Every finished match across your rounds (three-ball counts twice: your
// two, not the opponents' own), from your side. Split Sixes is a points game
// and scramble is stroke play, so neither is a match here.
function golfMatchRecord(list) {
  const out = [];
  list.filter(m => m.sport === "golf" && m.golfMatch && !["scramble", "sixes"].includes(m.golfMatch.format)).forEach(m => {
    const g = m.golfMatch, f = matchFormat(g.format);
    try {
      if (g.result && f.id !== "threeball") {
        out.push({ result: g.result, margin: g.margin, label: g.players.filter(p => p.side === "opponent").map(p => p.name).join(" & "), date: m.date, format: f.id });
      } else {
        matchContests(m.holes || [], m.playingHandicap, g).filter(c => c.finished && !c.others)
          .forEach(c => out.push({ result: c.result, margin: c.margin, label: c.label, date: m.date, format: f.id }));
      }
    } catch (e) { console.error("Skipped a match in Insights:", e); } // one bad round mustn't break the tab
  });
  return out;
}

function golfMatchInsightsHtml(list) {
  const all = golfMatchRecord(list);
  if (!all.length) return "";
  const count = (r) => all.filter(x => x.result === r).length;
  const w = count("won"), h = count("halved"), l = count("lost");
  // "6&5" is 6 up, "2 up" is 2: the size of the win.
  const upOf = (x) => Number(String(x.margin || "").match(/^\d+/)?.[0] || 0);
  const best = all.filter(x => x.result === "won").sort((a, b) => upOf(b) - upOf(a) || b.date.localeCompare(a.date))[0];
  const byOpp = new Map();
  all.forEach(x => {
    const r = byOpp.get(x.label) || { label: x.label, w: 0, h: 0, l: 0 };
    r[x.result === "won" ? "w" : x.result === "lost" ? "l" : "h"]++;
    byOpp.set(x.label, r);
  });
  const rivals = [...byOpp.values()].sort((a, b) => (b.w + b.h + b.l) - (a.w + a.h + a.l)).slice(0, 3);
  return `
      <p class="label" style="margin-top:16px;">Match play</p>
      <div class="stat-grid">
        ${statTile("Record", `${w}–${h}–${l}`, `W–H–L · ${all.length} match${all.length === 1 ? "" : "es"}`)}
        ${statTile("Win rate", `${Math.round((w / all.length) * 100)}%`, h ? `halves count as not won` : "")}
        ${best ? statTile("Biggest win", best.margin, `v ${escapeHtml(best.label)} · ${shortDate(best.date)}`) : ""}
      </div>
      ${rivals.length ? `<p class="insight-note">Most played: ${rivals.map(r => `${escapeHtml(r.label)} ${r.w}–${r.h}–${r.l}`).join(" · ")}.</p>` : ""}`;
}
