// Round analysis: a saved golf round in full, opened from its detail page.
// Loaded after golf-match.js, whose shots and results it reuses, so this
// screen can never disagree with the match result shown elsewhere. Nothing
// here is stored: it is all worked out from the round's holes and, for a
// match, the other players' scores. Functions prefixed `gra`.

// --- Working it out: the match -----------------------------------------------

// Whose ball is whose in a contest: keys are "me" or an index into players.
function graSides(contest, players) {
  // You first, then the others in playing order.
  const keys = Object.keys(contest.shots).map(k => (k === "me" ? k : Number(k))).sort((a, b) => (a === "me" ? -1 : b === "me" ? 1 : a - b));
  if (contest.others) {
    const [one, two] = keys;
    return { ours: [one], theirs: [two] };
  }
  const isOurs = (k) => k === "me" || players[k].side === "partner";
  return { ours: keys.filter(isOurs), theirs: keys.filter(k => !isOurs(k)) };
}

// One contest hole by hole, including holes played after it was decided
// (matchFromNets stops there): who won each and whose ball did it.
// r: 1 our side, -1 theirs, 0 halved, null not enough scores.
function graContest(match, contest) {
  const g = match.golfMatch;
  const { ours, theirs } = graSides(contest, g.players);
  const nets = {};
  [...ours, ...theirs].forEach(k => {
    const gross = match.holes.map((h, i) => finiteOrNull(k === "me" ? h.strokes : g.players[k].strokes?.[i]) || null);
    nets[k] = netScores(gross, contest.shots[k]);
  });
  let lead = 0;
  const holes = match.holes.map((_, i) => {
    const best = (side) => {
      const scores = side.map(k => nets[k][i]).filter(v => v !== null);
      return scores.length ? Math.min(...scores) : null;
    };
    const us = best(ours), them = best(theirs);
    const r = us === null || them === null ? null : Math.sign(them - us);
    const inMatch = contest.perHole[i] !== null;
    if (inMatch) lead += contest.perHole[i];
    const balls = (side, score) => (score === null ? [] : side.filter(k => nets[k][i] === score));
    return {
      r, inMatch, lead: inMatch ? lead : null,
      winners: r === 1 ? balls(ours, us) : r === -1 ? balls(theirs, them) : [],
      counted: [...balls(ours, us), ...balls(theirs, them)]
    };
  });
  return { ...contest, ours, theirs, holes };
}

// Each player's tally over one or more contests: holes won with the only best
// ball, holes won level with their partner, and holes their ball counted.
function graTally(contests) {
  const tally = {};
  const of = (k) => (tally[k] = tally[k] || { won: 0, shared: 0, counted: 0 });
  contests.forEach(c => {
    [...c.ours, ...c.theirs].forEach(of);
    c.holes.forEach(h => {
      h.winners.forEach(k => { of(k)[h.winners.length === 1 ? "won" : "shared"]++; });
      if (h.r !== null) h.counted.forEach(k => { of(k).counted++; });
    });
  });
  return tally;
}

// How the match swung: the biggest lead each way, how often the lead changed
// hands, and the most holes won in a row by either side.
function graSwing(contest) {
  const played = contest.holes.map((h, i) => ({ ...h, hole: i + 1 })).filter(h => h.inMatch);
  let ahead = 0, changes = 0, run = 0, best = { n: 0 };
  played.forEach(h => {
    const now = Math.sign(h.lead);
    if (now && ahead && now !== ahead) changes++;
    if (now) ahead = now;
    run = h.r === 0 ? 0 : Math.sign(run) === h.r ? run + h.r : h.r;
    if (Math.abs(run) > best.n) best = { n: Math.abs(run), side: h.r, to: h.hole };
  });
  const peak = (sign) => played.reduce((b, h) => (h.lead * sign > b.up ? { up: h.lead * sign, hole: h.hole } : b), { up: 0 });
  return { changes, run: best, up: peak(1), down: peak(-1) };
}

// --- Working it out: your own golf -------------------------------------------

// Holes with a score, a par and putts filled in. A round where every hole
// says 0 putts just didn't record them.
function graPuttHoles(holes) {
  const list = holes.filter(h => Number(h.strokes) && Number(h.par) && finiteOrNull(h.putts) !== null);
  return list.some(h => Number(h.putts) > 0) ? list : [];
}
const graVsPar = (h) => Number(h.strokes) - Number(h.par);
// On the green with two putts left for par, which the score and putts give away.
const graOnGreen = (h) => Number(h.strokes) - Number(h.putts) <= Number(h.par) - 2;
const graMean = (list, f) => (list.length ? list.reduce((s, x) => s + f(x), 0) / list.length : null);

// Rates rather than totals, so 9- and 18-hole rounds compare.
function graStats(holes) {
  const scored = holes.filter(h => Number(h.strokes) && Number(h.par));
  const putted = graPuttHoles(holes);
  const hit = putted.filter(graOnGreen), missed = putted.filter(h => !graOnGreen(h));
  const byPar = (p) => graMean(scored.filter(h => Number(h.par) === p), h => Number(h.strokes));
  return {
    scored, putted, hit, missed,
    putts: putted.reduce((s, h) => s + Number(h.putts), 0),
    puttsPer18: putted.length ? graMean(putted, h => Number(h.putts)) * 18 : null,
    onePutts: putted.filter(h => Number(h.putts) <= 1).length,
    threePutts: putted.filter(h => Number(h.putts) >= 3).length,
    threePer18: putted.length ? putted.filter(h => Number(h.putts) >= 3).length / putted.length * 18 : null,
    greens: putted.length ? hit.length / putted.length : null,
    saved: missed.filter(h => graVsPar(h) <= 0).length,
    puttsOnGreen: graMean(hit, h => Number(h.putts)),
    par3: byPar(3), par4: byPar(4), par5: byPar(5)
  };
}

// Longest run of holes in a row passing `test`, as { n, from, to }.
function graRun(holes, test) {
  let n = 0, best = { n: 0 };
  holes.forEach((h, i) => {
    n = test(h) ? n + 1 : 0;
    if (n > best.n) best = { n, from: i + 2 - n, to: i + 1 };
  });
  return best;
}

// --- Drawing -------------------------------------------------------------------

const graS = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const graRound = (v, dp = 1) => (v === null ? "–" : String(Math.round(v * 10 ** dp) / 10 ** dp));
const graList = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

// Everyone with a column on the scorecard: { key, name, short, side }.
function graPeople(match) {
  const g = match.golfMatch;
  const players = g?.players || [];
  const f = g ? matchFormat(g.format) : null;
  const partners = players.filter(p => p.side === "partner").map(p => p.name);
  const mine = f?.id === "foursomes" ? { name: `You & ${partners.join(" & ")}`, short: "Us" }
    : f?.id === "scramble" ? { name: "Your team", short: "Team" } : { name: "You", short: "You" };
  const others = g && players.length ? matchStepperPlayers(g) : [];
  // First names, unless two people share one.
  const first = (n) => n.trim().split(/\s+/)[0];
  const clash = (n) => others.filter(o => first(o.label).toLowerCase() === first(n).toLowerCase()).length > 1;
  return [
    { key: "me", ...mine, side: "partner" },
    ...others.map(o => ({
      key: o.i, name: o.label, side: players[o.i].side,
      short: f.id === "foursomes" ? "Them" : clash(o.label) ? o.label : first(o.label)
    }))
  ];
}

const graGross = (match, key, i) => finiteOrNull(key === "me" ? match.holes[i].strokes : match.golfMatch.players[key].strokes?.[i]) || null;

function graPointsFor(match, key) {
  const holes = matchPlayerHoles(match.holes, match.golfMatch, key).map((h, i) => ({ ...h, strokes: graGross(match, key, i) }));
  const hcp = key === "me" ? match.playingHandicap : match.golfMatch.players[key].playingHandicap;
  return holes.some(h => h.strokes) ? stablefordFor(holes, hcp) : null;
}

function graMatchHtml(match, people, contests, sixes) {
  const g = match.golfMatch;
  if (!g || (!contests.length && !sixes)) return "";
  const f = matchFormat(g.format);
  const mine = contests.filter(c => !c.others);
  const nameOf = (k) => people.find(p => p.key === k)?.name || "";
  const names = (keys) => escapeHtml(graList(keys.map(nameOf)));
  const tally = sixes
    ? Object.fromEntries(sixes.rows.map(r => [r.key, { won: r.points.filter(p => p === 4).length, shared: 0, counted: 0 }]))
    : graTally(contests);
  const isTeam = f.id === "foursomes";
  const most = Math.max(...Object.values(tally).map(t => t.won));
  const top = people.filter(p => tally[p.key]?.won === most);
  const headline = (c) => (g.result && f.id !== "threeball" ? matchResultText(g.result, g.margin, c.label) : contestLine(c));
  const count = (c, r) => c.holes.filter(h => h.r === r).length;
  const extra = mine.reduce((s, c) => s + c.holes.filter(h => h.r !== null && !h.inMatch).length, 0);

  const tiles = [
    mine.length === 1 ? statTile("Holes won", `${count(mine[0], 1)}–${count(mine[0], -1)}`, `${f.partners ? "your side" : "you"} – them, ${count(mine[0], 0)} halved`) : "",
    !isTeam && most > 0 && top.length < people.length ? statTile("Most holes won", most, escapeHtml(graList(top.map(p => p.short)))) : ""
  ].join("");

  const row = (p) => {
    const t = tally[p.key] || { won: 0, shared: 0, counted: 0 };
    const scores = match.holes.map((_, i) => graGross(match, p.key, i)).filter(Boolean);
    const total = scores.reduce((s, x) => s + x, 0);
    const gap = matchParGap(match.holes, g, p.key);
    const tee = [p.key !== "me" && g.players[p.key].tee ? `${g.players[p.key].tee} tees` : "", gap ? `par ${match.holes.reduce((s, h) => s + (Number(h.par) || 0), 0) + gap}` : ""].filter(Boolean).join(", ");
    const points = graPointsFor(match, p.key);
    // A total with holes missing isn't a score, so say how many there were.
    const full = scores.length === match.holes.length;
    return `<tr data-side="${p.side}">
      <td>${escapeHtml(p.short)}${scores.length && !full ? `<small>${graS(scores.length, "hole")}</small>` : ""}${tee ? `<small>${escapeHtml(tee)}</small>` : ""}</td>
      <td class="num">${t.won}</td>
      ${f.id === "fourball" ? `<td class="num">${t.shared}</td><td class="num">${t.counted}</td>` : ""}
      ${sixes ? `<td class="num">${sixes.rows.find(r => r.key === p.key).total}</td>` : ""}
      <td class="num">${scores.length ? total : "–"}</td>
      <td class="num">${points ? points.total : "–"}</td>
    </tr>`;
  };
  const table = isTeam ? "" : `
    <div class="card">
      <p class="label">Player by player</p>
      <div class="table-scroll"><table class="season-table gra-players">
        <thead><tr><th>Player</th><th>Won</th>${f.id === "fourball" ? "<th>Shared</th><th>Used</th>" : ""}${sixes ? "<th>Sixes</th>" : ""}<th>Score</th><th>Stblfd</th></tr></thead>
        <tbody>${people.map(row).join("")}</tbody>
      </table></div>
      <p class="insight-note">${f.id === "fourball"
        ? "Won: holes won with the only best ball. Shared: won, level with their partner. Used: holes where theirs was their side's best net score, or level with it."
        : f.id === "threeball" ? "Won: holes won across the three matches, so one hole can count twice."
        : sixes ? "Won: holes won outright, for 4 points." : "Won: holes won after shots."}</p>
    </div>`;

  const swings = mine.map(c => {
    const s = graSwing(c);
    const facts = [
      s.up.up ? `Biggest lead: ${s.up.up} up after ${s.up.hole}` : "",
      s.down.up ? `Furthest behind: ${s.down.up} down after ${s.down.hole}` : "",
      s.run.n > 1 ? `Most in a row: ${s.run.side === 1 ? names(c.ours) : names(c.theirs)}, ${s.run.n} (holes ${s.run.to - s.run.n + 1} to ${s.run.to})` : "",
      s.changes ? `The lead changed hands ${s.changes === 1 ? "once" : `${s.changes} times`}` : ""
    ].filter(Boolean);
    return c.thru ? `
      <div class="card chart">
        <p class="label">How ${mine.length > 1 ? `the match v ${escapeHtml(c.label)}` : "the match"} went</p>
        ${graLeadSvg(c)}
        ${facts.length ? `<ul class="gra-facts">${facts.map(x => `<li>${x}</li>`).join("")}</ul>` : ""}
      </div>` : "";
  }).join("");

  return `
    <section class="insight-section">
      <h3 class="gra-heading">The match</h3>
      ${sixes ? `<p class="mp-result mp-result--left">${escapeHtml(sixesLine(sixes))}</p>` : contests.map(c => `<p class="mp-result mp-result--left">${escapeHtml(c.others ? contestLine(c) : headline(c))}</p>`).join("")}
      ${tiles ? `<div class="stat-grid">${tiles}</div>` : ""}
      ${extra ? `<p class="insight-note">Holes won include ${mine.length > 1 ? "holes" : graS(extra, "hole")} played after the match was decided.</p>` : ""}
      ${mine.some(c => c.noSi) ? `<p class="insight-note">Some stroke indexes are missing, so handicap shots on those holes aren't counted.</p>` : ""}
      ${matchGapNotes(match.holes, match.playingHandicap, g) ? `<p class="insight-note">${escapeHtml(matchGapNotes(match.holes, match.playingHandicap, g))}</p>` : ""}
      ${table}
      ${swings}
    </section>`;
}

// The lead after each hole: bars up when you're ahead, down when you're behind.
function graLeadSvg(contest) {
  const n = contest.holes.length, W = 340, H = 132, padL = 34, top = 8, plotH = 104;
  const max = Math.max(2, ...contest.holes.map(h => Math.abs(h.lead || 0)));
  const mid = top + plotH / 2, unit = plotH / 2 / max, step = (W - padL) / n, barW = Math.min(step - 3, 22);
  const said = (l) => (l === 0 ? "All square" : `${Math.abs(l)} ${l > 0 ? "up" : "down"}`);
  const bars = contest.holes.map((h, i) => {
    const x = padL + step * i + (step - barW) / 2;
    const label = n <= 9 || i % 3 === 2 || i === 0 ? `<text x="${x + barW / 2}" y="${H - 3}" text-anchor="middle" class="chart-tick">${i + 1}</text>` : "";
    if (h.lead === null) return label;
    const size = Math.max(Math.abs(h.lead) * unit, 3);
    const y = h.lead > 0 ? mid - size : h.lead < 0 ? mid : mid - 1.5;
    const fill = h.lead > 0 ? "var(--chart-golf)" : h.lead < 0 ? "var(--negative)" : "var(--muted)";
    return `${label}<rect x="${x}" y="${y}" width="${barW}" height="${size}" rx="2" style="fill:${fill}"></rect>
      <rect class="chart-hit" x="${padL + step * i}" y="${top}" width="${step}" height="${plotH}" fill="transparent" tabindex="0" role="img" aria-label="After hole ${i + 1}: ${said(h.lead)}" data-tip="${escapeHtml(`<strong>${said(h.lead)}</strong><br>after hole ${i + 1}`)}"></rect>`;
  }).join("");
  return `
    <svg class="gra-lead" viewBox="0 0 ${W} ${H}" role="group" aria-label="The match after each hole">
      <line x1="${padL}" x2="${W}" y1="${mid}" y2="${mid}" style="stroke:var(--line-strong)"></line>
      <text x="0" y="${top + 10}" class="chart-tick">${max} up</text>
      <text x="0" y="${mid + 4}" class="chart-tick">Level</text>
      <text x="0" y="${top + plotH}" class="chart-tick">${max} dn</text>
      ${bars}
    </svg>`;
}

// The scorecard: everyone's score, your putts, who won the hole, and the match.
function graCardHtml(match, people, contests, sixes) {
  const holes = match.holes;
  const mine = contests.filter(c => !c.others);
  const one = mine.length === 1 ? mine[0] : null; // a lead and winners' shading only make sense for one match
  const showPutts = graPuttHoles(holes).length > 0;
  const nameOf = (k) => people.find(p => p.key === k)?.short || "";
  const shotsFor = (key, i) => (sixes ? sixes.rows.find(r => r.key === key)?.shots[i] : one?.shots[key]?.[i]) || 0;

  const own = Object.fromEntries(people.map(p => [p.key, matchPlayerHoles(holes, match.golfMatch, p.key)]));
  const row = (h, i) => {
    const o = one?.holes[i];
    const sixTop = sixes?.rows.filter(r => r.points[i] === 4).map(r => r.key) || [];
    const winners = o ? o.winners : sixTop;
    const cells = people.map(p => {
      const s = graGross(match, p.key, i);
      const shots = shotsFor(p.key, i);
      const won = winners.includes(p.key);
      const par = Number(own[p.key][i].par), otherPar = par !== Number(h.par);
      const say = `${p.name}: ${s ?? "no score"}${otherPar ? ` on a par ${par}` : ""}${shots ? `, ${shots > 0 ? "gets" : "gives back"} ${graS(Math.abs(shots), "shot")}` : ""}${won ? ", won the hole" : ""}`;
      return `<td${won ? ` data-won="${p.side}"` : ""}><span class="gra-cell"><span class="score-mark gra-mark" data-mark="${s ? getScoreMark(s, par) : "par"}" role="img" aria-label="${escapeHtml(say)}">${s ?? "–"}</span>${shots ? `<i class="gra-shots" aria-hidden="true">${shots > 0 ? "•".repeat(Math.min(shots, 3)) : "+"}</i>` : ""}</span>${otherPar ? `<small aria-hidden="true">par ${par}</small>` : ""}</td>`;
    }).join("");
    const pip = (r) => (r === null ? "" : `<span class="form-pip" data-outcome="${r === 1 ? "W" : r === -1 ? "L" : "D"}">${r === 1 ? "W" : r === -1 ? "L" : "H"}</span>`);
    let result = "";
    if (sixes) {
      result = `<td class="gra-res num">${sixes.rows[0].points[i] === null ? "–" : sixes.rows.map(r => r.points[i]).join("–")}</td>`;
    } else if (one) {
      const state = !o.inMatch ? "" : one.finished && one.thru === i + 1 ? one.margin : o.lead === 0 ? "AS" : `${Math.abs(o.lead)} ${o.lead > 0 ? "UP" : "DN"}`;
      const who = o.r === null ? "" : o.r === 0 ? "Halved" : o.winners.length > 1 ? "Both" : o.winners.map(nameOf).join("");
      result = `<td class="gra-res">${pip(o.r)}<span><b>${escapeHtml(who)}</b><small>${state}</small></span></td>`;
    } else if (mine.length) {
      result = `<td class="gra-res">${mine.map(c => pip(c.holes[i].r)).join("")}</td>`;
    }
    return `<tr>
      <th scope="row"><b>${i + 1}</b><small>Par ${h.par || "–"}</small><small>${h.si ? `SI ${h.si}` : ""}</small></th>
      ${cells}
      ${showPutts ? `<td class="num gra-putts" data-putts="${finiteOrNull(h.putts) >= 3 ? "3" : ""}">${finiteOrNull(h.putts) ?? "–"}</td>` : ""}
      ${result}
    </tr>`;
  };

  const total = (label, from, to) => {
    const part = holes.slice(from, to);
    const sum = (f) => part.reduce((s, h, j) => s + (Number(f(h, from + j)) || 0), 0);
    let result = "";
    if (sixes) result = `<td class="gra-res num">${sixes.rows.map(r => r.points.slice(from, to).reduce((s, v) => s + (v || 0), 0)).join("–")}</td>`;
    else if (one) {
      const n = (r) => one.holes.slice(from, to).filter(h => h.r === r).length;
      result = `<td class="gra-res"><span><b>${n(1)}–${n(-1)}</b><small>${n(0)} halved</small></span></td>`;
    } else if (mine.length) result = "<td></td>";
    return `<tr class="gra-total">
      <th scope="row"><b>${label}</b><small>Par ${sum(h => h.par)}</small></th>
      ${people.map(p => `<td class="num">${sum((_, i) => graGross(match, p.key, i)) || "–"}</td>`).join("")}
      ${showPutts ? `<td class="num">${sum(h => h.putts)}</td>` : ""}${result}
    </tr>`;
  };

  const n = holes.length;
  const resultHead = sixes ? "Points" : mine.length ? "Won by" : "";
  return `
    <section class="insight-section">
      <h3 class="gra-heading">Hole by hole</h3>
      <div class="card table-scroll">
        <table class="gra-card" data-players="${people.length}">
          <thead><tr><th>Hole</th>${people.map(p => `<th title="${escapeHtml(p.name)}"><span>${escapeHtml(p.short)}</span></th>`).join("")}${showPutts ? "<th>Putts</th>" : ""}${resultHead ? `<th class="gra-res">${resultHead}</th>` : ""}</tr></thead>
          <tbody>
            ${holes.slice(0, 9).map((h, i) => row(h, i)).join("")}
            ${n > 9 ? total("Out", 0, 9) + holes.slice(9).map((h, j) => row(h, 9 + j)).join("") + total("In", 9, n) : ""}
            ${total("Total", 0, n)}
          </tbody>
        </table>
      </div>
      <div class="sc-legend" aria-hidden="true">
        <span><i class="score-mark" data-mark="eagle"></i>Eagle</span>
        <span><i class="score-mark" data-mark="birdie"></i>Birdie</span>
        <span><i class="score-mark" data-mark="bogey"></i>Bogey</span>
        <span><i class="score-mark" data-mark="double"></i>Double+</span>
        ${one || sixes ? `<span><i class="gra-shots">•</i>Gets a shot</span><span><i class="gra-swatch"></i>Won the hole</span>` : ""}
      </div>
      ${mine.length > 1 ? `<p class="insight-note">Your result on each hole, first v ${mine.map(c => escapeHtml(c.label)).join(", then v ")}.</p>` : ""}
      ${showPutts && people.length > 1 ? `<p class="insight-note">Putts are ${match.teamScore ? "your side's" : "yours"}; the app doesn't record anyone else's.</p>` : ""}
    </section>`;
}

function graYourRoundHtml(match, all) {
  const s = graStats(match.holes);
  if (!s.scored.length) return "";
  const pct = (a, b) => `${Math.round(100 * a / b)}%`;
  const missing = match.holes.length - s.putted.length;
  const putting = s.putted.length ? `
      <div class="stat-grid">
        ${statTile("Putts", s.putts, `${graRound(s.putts / s.putted.length, 2)} a hole`)}
        ${statTile("Three-putts", s.threePutts, `${graS(s.onePutts, "hole")} with one or none`)}
        ${statTile("Greens hit", `${s.hit.length}/${s.putted.length}`, s.hit.length ? `${graRound(s.puttsOnGreen)} putts on those` : "in regulation")}
        ${s.missed.length ? statTile("Par saves", `${s.saved}/${s.missed.length}`, "after missing the green") : ""}
      </div>
      <p class="insight-note">Greens are worked out from your score and putts: on the green with two putts left for par.${missing ? ` ${graS(missing, "hole")} without putts ${missing === 1 ? "is" : "are"} left out.` : ""}</p>`
    : `<p class="insight-note">No putts recorded for this round. Add them with Edit round to see putting and greens hit.</p>`;

  // Against your own other rounds. Team scores aren't yours, so neither side
  // of the comparison uses them.
  const others = match.teamScore ? [] : all.filter(m => m.id !== match.id && m.sport === "golf" && m.golfKind === "round" && !m.teamScore && (m.holes || []).some(h => Number(h.strokes)));
  const usual = others.length ? graStats(others.flatMap(m => (graPuttHoles(m.holes).length ? m.holes : m.holes.map(h => ({ ...h, putts: null }))))) : null;
  const share = (v) => (v === null ? null : v * 100);
  // [label, this round, usual, lower is better, unit]
  const lines = [
    ["Par 3 average", s.par3, usual?.par3 ?? null, true],
    ["Par 4 average", s.par4, usual?.par4 ?? null, true],
    ["Par 5 average", s.par5, usual?.par5 ?? null, true],
    ["Putts per 18", s.puttsPer18, usual?.puttsPer18 ?? null, true],
    ["Three-putts per 18", s.threePer18, usual?.threePer18 ?? null, true],
    ["Greens hit", share(s.greens), share(usual?.greens ?? null), false, "%"]
  ].filter(l => l[1] !== null);
  const show = (v, unit) => (v === null ? "–" : unit ? `${Math.round(v)}${unit}` : graRound(v));
  const verdict = (now, was, lower, unit) => {
    // A tenth of a putt isn't better or worse, so small gaps say nothing.
    if (was === null || Math.abs(now - was) < (unit ? 3 : 0.2)) return "";
    return (now < was) === lower ? "better" : "worse";
  };
  const compare = `
    <div class="card">
      <p class="label">${usual ? "This round against your usual" : "By type of hole"}</p>
      <table class="season-table gra-usual">
        <thead><tr><th></th><th>Round</th>${usual ? "<th>Usual</th><th></th>" : ""}</tr></thead>
        <tbody>${lines.map(([label, now, was, lower, unit]) => {
          const v = verdict(now, was, lower, unit);
          return `<tr><td>${label}</td><td class="num">${show(now, unit)}</td>${usual ? `<td class="num">${show(was, unit)}</td><td class="gra-verdict" data-v="${v}">${v}</td>` : ""}</tr>`;
        }).join("")}</tbody>
      </table>
      ${usual ? `<p class="insight-note">Usual is your average over ${graS(others.length, "other round")}.</p>` : ""}
    </div>`;

  // Best and toughest: by Stableford when there is one (it allows for shots).
  const points = match.teamScore ? null : stablefordFor(match.holes, match.playingHandicap);
  const scored = match.holes.map((h, i) => ({ h, hole: i + 1, pts: points?.perHole[i] })).filter(x => Number(x.h.strokes) && Number(x.h.par));
  const by = (x) => (points ? -x.pts : graVsPar(x.h));
  const pick = (sign) => scored.reduce((b, x) => (sign * by(x) < sign * by(b) ? x : b));
  const holeSay = (x) => `hole ${x.hole}, ${x.h.strokes} on a par ${x.h.par}${points ? ` (${graS(x.pts, "point")})` : ""}`;
  const good = graRun(match.holes, h => Number(h.strokes) && Number(h.par) && graVsPar(h) <= 0);
  const after = scored.filter((x, i) => i && scored[i - 1].hole === x.hole - 1 && graVsPar(scored[i - 1].h) > 0);
  const nine = (from, to) => {
    const part = match.holes.slice(from, to);
    return part.length && part.every(h => Number(h.strokes) && Number(h.par)) ? formatVsPar(part.reduce((t, h) => t + graVsPar(h), 0)) : null;
  };
  const front = nine(0, 9), back = match.holes.length > 9 ? nine(9, match.holes.length) : null;
  // Hardest and easiest thirds by stroke index; needs a full card of them.
  const third = Math.floor(match.holes.length / 3);
  const bySi = third && match.holes.every(h => Number(h.si)) && scored.length === match.holes.length
    ? [...match.holes].sort((a, b) => Number(a.si) - Number(b.si)) : null;
  const sum = (list) => formatVsPar(list.reduce((t, h) => t + graVsPar(h), 0));
  const facts = [
    front && back ? `Front nine ${front}, back nine ${back}` : "",
    `Best hole: ${holeSay(pick(1))}`,
    `Toughest hole: ${holeSay(pick(-1))}`,
    good.n > 1 ? `Best run: ${good.n} holes in a row at par or better (${good.from} to ${good.to})` : "",
    after.length ? `Bounced back with par or better after ${after.filter(x => graVsPar(x.h) <= 0).length} of ${graS(after.length, "bogey or worse", "bogeys or worse")}` : "",
    bySi ? `${sum(bySi.slice(0, third))} on the ${third} hardest holes, ${sum(bySi.slice(-third))} on the ${third} easiest` : ""
  ].filter(Boolean);

  return `
    <section class="insight-section">
      <h3 class="gra-heading">${match.teamScore ? "Your side's round" : "Your round"}</h3>
      ${putting}
      ${lines.length ? compare : ""}
      <div class="card"><p class="label">Worth knowing</p><ul class="gra-facts">${facts.map(x => `<li>${x}</li>`).join("")}</ul></div>
    </section>`;
}

// --- The screen ------------------------------------------------------------------

function graCanOpen(match) {
  return match.golfKind === "round" && (match.holes || []).some(h => Number(h.strokes));
}

function graOpen(match) {
  openScreen("Round analysis");
  graScreen(match, matches);
  window.scrollTo(0, 0);
}

function graScreen(match, all) {
  const g = match.golfMatch && (match.golfMatch.players || []).length ? match.golfMatch : null;
  const round = g ? match : { ...match, golfMatch: null };
  const people = graPeople(round);
  const contests = g ? matchContests(round.holes, round.playingHandicap, g).map(c => graContest(round, c)) : [];
  const sixes = g?.format === "sixes" ? sixesGame(round.holes, round.playingHandicap, g) : null;
  form.dataset.sport = "golf";
  form.innerHTML = `
    <div>
      <h2 class="gym-heading">${escapeHtml(match.courseName || "Round")}</h2>
      <p class="gym-sub">${escapeHtml(friendlyDate(match.date, { long: true }))} · ${match.strokes}${match.par ? ` (${formatVsPar(match.strokes - match.par)})` : ""}${Number.isFinite(match.stablefordPoints) ? ` · ${graS(match.stablefordPoints, "point")}` : ""}</p>
    </div>
    ${graMatchHtml(round, people, contests, sixes)}
    ${graCardHtml(round, people, contests, sixes)}
    ${graYourRoundHtml(round, all)}`;
  insightsWireTips(form);
}
