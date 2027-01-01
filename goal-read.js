// Reads a description of a goal in order and turns it into the list of touches
// goalAnimMove() plays: who was on the ball, and how it got to the next
// person. It only looks for the squad's names, a few other people ("keeper",
// "their full back") and words for what they did. Anything else is skipped, so
// a replay can miss a touch or put it in the wrong place, and that's fine: it's
// for fun. Only the description is saved, so teaching this new words improves
// old goals too. Loads after goal-anim.js. Functions prefixed goalTell.

const GOAL_TELL_MAX = 600;      // characters in a description
const GOAL_TELL_TOUCHES = 14;   // longer than this is noise, not a move

const goalTellPlain = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’`]/g, "'");
const goalTellEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// players: [{ id, name, label, aliases }] → every way to write each name that
// can only mean one of them. Two Jacks: "Jack" on its own means neither.
function goalTellNames(players) {
  const ways = new Map();
  const add = (way, id) => {
    const key = goalTellPlain(way).trim();
    if (key.length < 2) return;
    if (!ways.has(key)) ways.set(key, new Set());
    ways.get(key).add(id);
  };
  players.forEach(p => {
    const words = String(p.name || "").trim().split(/\s+/);
    add(p.name, p.id);
    add(words[0], p.id);
    if (words.length > 1) { add(words[words.length - 1], p.id); add(words.slice(1).join(" "), p.id); }
    (p.aliases || []).forEach(a => add(a, p.id));
  });
  return [...ways].filter(([, ids]) => ids.size === 1).map(([way, ids]) => ({ way, id: [...ids][0] })).sort((a, b) => b.way.length - a.way.length);
}

// Everyone and everything that touches the ball, in the order they're written.
function goalTellMentions(text, names) {
  const t = goalTellPlain(text), found = [];
  const taken = (i, j) => found.some(m => i < m.end && j > m.at);
  const look = (re, make) => { for (const m of t.matchAll(re)) { const end = m.index + m[0].length; if (!taken(m.index, end)) { const x = make(m, t.slice(0, m.index), t.slice(end)); if (x) found.push({ at: m.index, end, ...x }); } } };
  // Surnames that are also words ("Long", "Cross") need their capital letter,
  // and not just from starting a sentence ("Long throw from…").
  const raw = String(text || "");
  // Winning a free kick or penalty isn't a touch in the move.
  const wonIt = (before, after) => /\b(won|earned|drawn) by $|\bfouls? on $|\bfouled $/.test(before.slice(-20))
    || /^ (is |was |gets |got |being )?(fouled|brought down|hacked|tripped|taken out|upended)\b|^ (wins?|won|earn(s|ed)?) (a|the|us a) (free|pen|spot)/.test(after);
  names.forEach(({ way, id }) => look(new RegExp(`(?<![a-z'-])${goalTellEsc(way)}(?![a-z-])`, "g"), (m) =>
    raw.length === t.length && (raw[m.index] === raw[m.index].toLowerCase() || (/^(long|cross|head|post|low|ball|goal|corner|high|short|pass|chip|best)$/.test(way) && /(^|[.!?]\s*)$/.test(raw.slice(0, m.index)))) && /^(long|cross|head|post|low|ball|goal|field|banks?|wing|young|little|white|brown|green|best|hand|foot|park|hill|wood|ford|shaw|may|will|mark|rob|drew|chip|pass|corner|keeper|short|high|power|swift|sharp|strong|wild|rich|frank|grant|dean|glen|cliff|miles|bill|jack|nick|pat|sonny|lane|rush|hunt|chase)$/.test(way)
      ? null : wonIt(t.slice(0, m.index), t.slice(m.index + m[0].length)) ? null : { who: id, team: "us" }));
  // Past, under or round someone isn't a touch by them.
  const beaten = (before) => /\b(under(neath)?|past|over|beyond|round|around|beat(s|en|ing)?|chip(s|ped)?|lob(s|bed)?|dink(s|ed)?( it over)?|nutmeg(s|ged)?|round(s|ed|ing)|send(s|ing)?|sent|leav(es|ing)|left|wrong[- ]foot(s|ed)?|through|between|on|ahead of|in front of) (the |their |a |an |his |one |two |three |four |five |\d )?([a-z]+ ){0,2}$/.test(before.slice(-45));
  const idle = (after) => /^('s (legs|near post)|s? (the wrong way|no chance|stranded|rooted|helpless|flat[- ]footed|off his line|for dead|trailing))/.test(after);
  const theirs = (before) => !/\bour (own )?([a-z]+ )?$/.test(before.slice(-20));
  // A scramble: the ball coming off several of them, or just pinging about.
  const bodies = "(defenders?|bodies|players|legs|shins|people|everyone|men)";
  look(new RegExp(`\\b(bounc|ping|ricochet|pinball|rebound|deflect|cannon|bobbl)[a-z]* (around|about|between|off|through)( and)?( off| between)?( [a-z]+){0,3} ${bodies.replace("defenders?", "defenders")}\\b`
    + `|\\b(bounc|ping|pinball|bobbl|ricochet)[a-z]* (around|about)\\b( (in )?the (box|area))?`
    + `|\\boff ((a few|several|some|both|two|three|four|a couple of|multiple|their|the) )?(defenders|bodies)\\b|\\b(a )?(goal ?mouth )?scrambles?\\b( in the box)?`, "g"),
    (m) => ({ scramble: "kick", hits: /\b(two|both|couple)\b/.test(m[0]) ? 2 : 3 }));
  look(/\b(goal ?keeper|keeper|keep|goalie)\b/g, (m, a, b) => {
    if (m[1] === "keep" && !/\b(their|the|our) $/.test(a)) return null;
    return beaten(a) || idle(b) ? null : { who: theirs(a) ? "_gk" : "_ourgk", team: theirs(a) ? "keeper" : "us" };
  });
  look(/\b(full ?-?back|right ?-?back|left ?-?back|cent(re|er)[- ](back|half)|defender|last man|opposition player|midfielder)\b/g, (m, a, b) => {
    if (beaten(a) || idle(b)) return null;
    const them = /back|half|defender|man|opposition/.test(m[1]) && theirs(a);
    return { who: `_${them ? "them" : "ours"}-${m[1].replace(/\W/g, "")}`, team: them ? "them" : "us" };
  });
  look(/\b(off|into|and|then|hits?|hitting) (then )?his (own )?(leg|shin|knee|face|back|backside|thigh|chest|arse|head)\b/g, () => ({ self: true }));
  look(/\b(lands?|drops?|falls?|bounces?|bobbles?|into the (ground|turf|floor))\b/g, (m, a, b) => /^ (kindly |perfectly |nicely )?(to|for)\b|^ (in )?off the (near |far )?(post|bar|crossbar)/.test(b) ? null : { bounce: true, down: /into/.test(m[0]) });
  look(/\b(head tennis|pinball|ping[- ]?pong)\b/g, (m) => ({ scramble: /head/.test(m[0]) ? "header" : "kick", hits: 3 }));
  return found.sort((a, b) => a.at - b.at);
}

// How the ball leaves someone, from the words between them and the next.
function goalTellLeg(words, from, to) {
  const has = (re) => re.test(words);
  if (to === "_gk" || (to || "").startsWith("_them")) { if (from === "us" && !has(/^('s)? corner\b|free[ -]?kick|\bcross|spray|pass(es|ed)? it|gives?|gave|finds?/)) return "shot"; }
  if (has(/free[ -]?kick/)) return "freekick";
  if (has(/\bcorner\b/) && !has(/(into|in|inside) the ((top|bottom|far|near|left|right|low|high)[- ]?(hand )?)*corner|(top|bottom|far|near) (left |right )?corner/)) return "corner";
  if (has(/\bcross|whip(s|ped)\b|swings? (it |one )?in|delivery|delivers|beckham/)) return "cross";
  if (has(/cut[ -]?back|cuts? it back|pull(s|ed)? (it )?back/)) return "cutback";
  if (has(/spray|switch|long ball|long pass|hoof|launch|punt|over the top|diagonal|goal kick/)) return "long";
  if (has(/squar|across (the )?(goal|box|face)/)) return "square";
  if (has(/\bclear|block|ricochet|charg(es|ed) down|loose ball|intercept|pounc|tackl|nick(s|ed)|robs?\b|steal|stole|w[oi]ns? (it|the ball)/)) return "loose";
  if (has(/header|heads|headed|nod(s|ded)|flick(s|ed)/)) return "nod";
  if (has(/cushion|touch(es|ed)|lay(s|ing)? (it )?off|laid (it )?off|one[- ]two|give[- ]and[- ]go|set(s)? (it )?back|knock(s|ed)|tees?|back to|politely/)) return "short";
  if (has(/through|slip(s|ped)|slot|thread|in behind|releas|play(s|ed) (him |her )?in/)) return "through";
  return "pass";
}

// → { move } for a whole move, { facts } for a simple one (drawn by
// goalAnimScene), or null when there's nothing to picture.
// goal: { scorer, assist } are player ids; ownGoal true for one of theirs.
function goalTell(text, players, goal = {}) {
  const said = String(text || "").slice(0, GOAL_TELL_MAX);
  if (!said.trim()) return null;
  // "Head tennis" isn't a headed goal, and "six yard box" isn't a distance.
  const numbers = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40 };
  const tidy = (s) => goalTellPlain(s).replace(/head tennis/g, " ").replace(/\b(six|6)[- ]yards? box|\b(18|eighteen)[- ]yards? box/g, " ")
    .replace(/'s corner\b/g, "'s corner kick")
    .replace(/\b(one|two|three|four|five|six|eight|ten|twelve|fifteen|twenty|thirty|forty)(?=[- ]?(yards?|yds?|met(re|er)s?)\b)/g, w => numbers[w]);
  const facts = goalAnimRead(tidy(said));
  const names = goalTellNames(players);
  const byId = new Map(players.map(p => [p.id, p]));
  const label = (id) => byId.get(id)?.label || byId.get(id)?.name || "";
  const mentions = goalTellMentions(said, names);
  const t = goalTellPlain(said);
  let scorerId = goal.ownGoal ? null : goal.scorer || null;
  // Nobody picked as the scorer yet: "headed in by A", "A scores", "A header from…".
  if (!scorerId && !goal.ownGoal) {
    scorerId = mentions.find(m => m.who && m.team === "us" && (
      /\b(headed|nodded|volleyed|tapped|slotted|scored|finished|fired|smashed|bundled|poked|header|volley|goal|penalty|finish)\b[^,.;]*\bby $/.test(t.slice(0, m.at).split(/\b(?:after|following|from)\b/).pop())
      || /^ (scores?|scored|header|volley|finish|tap[- ]?in)\b/.test(t.slice(m.end))))?.who || null;
  }

  // One touch per person in a row; what's said about them joins up.
  // What comes before a "by" belongs to the name after it: in "headed in by A
  // after a free kick by B", the free kick is B's. `split` is where that starts.
  const split = mentions.map((m, i) => {
    const start = i ? mentions[i - 1].end : 0, gap = t.slice(start, m.at);
    if (!m.who || !/\b(by|from)( the| their| our)? $/.test(gap)) return m.at;
    const cut = [...gap.matchAll(/\b(after|following|thanks to|courtesy of|then|when|as|and|off|from|via)\b|[,.;:]/g)]
      .filter(c => !/^from( the| their| our)? $/.test(gap.slice(c.index))).pop();
    return cut ? start + cut.index : i ? m.at : 0;
  });
  const list = [];
  mentions.forEach((m, i) => {
    const words = `${split[i] < m.at ? t.slice(split[i], m.at) : ""} ${t.slice(m.end, split[i + 1] ?? t.length)}`.replace(/^\s+/, " ");
    const last = list[list.length - 1];
    if (m.who && last && last.who === m.who) { last.words += ` ${words}`; return; }
    if (m.self) {
      const us = [...list].reverse().find(x => x.team === "us" && x.who);
      // Someone hitting it off themselves straight away isn't a second touch.
      if (us && last !== us) list.push({ who: us.who, team: "us", words, self: true, at: m.at });
      return;
    }
    list.push({ ...m, words });
  });
  // What's said before anyone's named belongs to the first of them.
  if (list.length) list[0].words = `${t.slice(0, split[0])} ${list[0].words}`;

  // "A scores after a scramble": the scramble came first.
  for (let i = 1; i < list.length; i++) {
    if (!list[i].scramble || list.slice(i + 1).some(m => m.team === "us" && m.who) || !list.slice(0, i).some(m => m.who === scorerId)) continue;
    const at = list.map(m => m.who).lastIndexOf(scorerId);
    if (at < i && /\b(after|following|from|amid|in)( the ball| it| some| a)?( [a-z]+)? $/.test(t.slice(0, list[i].at).slice(-30))) list.splice(at, 0, list.splice(i, 1)[0]);
  }

  // "A scramble from B's corner": the corner came first.
  const loose = list.findIndex(m => m.scramble), setUp = list.findIndex((m, i) => i > loose && m.team === "us" && m.who && m.who !== scorerId && ["corner", "cross", "freekick"].includes(goalTellLeg(m.words, m.team)));
  if (loose >= 0 && setUp > loose) list.splice(loose, 0, list.splice(setUp, 1)[0]);

  // "Keeper saves Luff's shot" is written backwards: the shot came first.
  for (let i = 0; i + 1 < list.length; i++) {
    const a = list[i], b = list[i + 1];
    if (a.team !== "us" && a.who && b.team === "us" && /^\s*(does well to |can only |somehow )?(saves?|saved|parr(y|ies|ied)|den(y|ies|ied)|tips|pushe[sd]|palm(s|ed)|spill(s|ed)|blocks?|blocked)\b/.test(t.slice(mentions.find(m => m.at === a.at)?.end ?? 0))) {
      b.leg = "shot";
      list.splice(i, 2, b, a);
      i++;
    }
  }
  if (goal.ownGoal) {
    const own = list.map(m => m.team === "them").lastIndexOf(true);
    if (own >= 0) list.push(list.splice(own, 1)[0]);
  }

  const busy = list.some(m => m.bounce || m.scramble || m.self) || list.some(m => m.who && m.team !== "us");
  const people = new Set(list.filter(m => m.team === "us").map(m => m.who));
  [scorerId, goal.assist].forEach(id => people.delete(id));
  // Nothing beyond the scorer, the assist and how it was hit: the ready-made
  // scenes do that better.
  // A free kick that's headed or volleyed in was put in by someone else. One
  // that's struck straight in keeps the ready-made scene.
  const delivered = facts?.build === "freekick" && !goal.ownGoal
    && (["header", "volley", "overhead", "tapin"].includes(facts.finish) || list.some(m => m.team === "us" && m.who !== scorerId && m.who !== undefined));
  if (delivered) {
    const taker = list.find(m => m.who && m.who !== scorerId && goalTellLeg(m.words, m.team) === "freekick")
      || list.find(m => m.who === goal.assist);
    if (taker) taker.leg = "freekick";
    else if (!list.some(m => m.who && m.team === "us" && m.who !== scorerId)) list.unshift({ who: goal.assist && byId.has(goal.assist) ? goal.assist : "_taker", team: "us", words: "", leg: "freekick" });
    if (list[0] !== taker && taker) list.unshift(list.splice(list.indexOf(taker), 1)[0]);
    list.forEach(m => { if (m.who === scorerId) delete m.leg; });
  }

  const touchesRead = list.filter(m => m.who).length;
  if (!delivered && !busy && people.size === 0 && (facts ? touchesRead < 3 : touchesRead < 2)) return facts ? { facts } : null;

  // The scorer has the last touch, whatever order it was written in
  // ("Smith heads in Jones's corner").
  if (!goal.ownGoal) {
    const id = scorerId || [...list].reverse().find(m => m.team === "us")?.who;
    if (!id) return facts ? { facts } : null;
    const lastUs = list.map(m => m.team === "us" && m.who).lastIndexOf(id);
    const lastAny = list.reduce((n, m, i) => (m.team === "us" ? i : n), -1);
    if (lastUs < 0) list.push({ who: id, team: "us", words: "" });
    else if (lastUs !== lastAny) {
      const first = list.findIndex(m => m.who === id);
      const onlyOnce = list.filter(m => m.who === id).length === 1;
      const moved = onlyOnce ? list.splice(first, 1)[0] : { who: id, team: "us", words: "" };
      list.push(moved);
    }
    // Anyone of theirs after the scorer's last touch was beaten by it.
    const end = list.map(m => m.team === "us" && m.who === id).lastIndexOf(true);
    for (let i = list.length - 1; i > end; i--) if (list[i].who) list.splice(i, 1);
  } else if (!list.length || list[list.length - 1].team === "us") list.push({ who: "_own", team: "them", words: "" });
  // An assister nobody mentioned still set it up.
  if (goal.assist && byId.has(goal.assist) && !list.some(m => m.who === goal.assist)) {
    const firstScramble = list.findIndex(m => m.scramble === "kick"), scorerAt = list.findIndex(m => m.who === (scorerId || ""));
    const at = firstScramble >= 0 && firstScramble < scorerAt ? firstScramble : scorerAt;
    list.splice(at < 0 ? list.length - 1 : at, 0, { who: goal.assist, team: "us", words: "" });
  }

  const final = list.reduce((n, m, i) => (m.who ? i : n), 0);
  return { move: goalTellPlace(list.slice(Math.max(0, final + 1 - GOAL_TELL_TOUCHES)), facts, label, tidy, said), facts };
}

// Puts the touches on the pitch. Nobody says where they were standing, so
// each way of moving the ball has a usual place to end up.
function goalTellPlace(list, whole, label, tidy, said) {
  const side = whole?.side || 1;
  const byTheBox = /side of the (box|area)|edge of the (box|area)/.test(goalTellPlain(said));
  const finalAt = list.reduce((n, m, i) => (m.who ? i : n), 0);
  const end = goalAnimRead(tidy(list.slice(finalAt).map(m => m.words).join(" ") || "")) || {};
  const finish = end.finish || (finalAt === 0 || !end.words ? whole?.finish : null);
  const height = end.height || whole?.height, aimWord = end.aim || whole?.aim;
  const close = end.distance && end.distance < 3;
  const dist = Math.min(40, end.distance || (finish === "rocket" ? 23 : 0));
  const touches = [], others = [];
  let scrambled = false, boxed = 0, lane = 1, extra = 0, usual = 29;
  const passes = list.filter(m => m.who).length;
  const down = Math.max(4, 20 / Math.max(2, passes));

  const put = (m, at, more = {}) => {
    const theirs = m.team !== "us";
    const by = m.bounce ? undefined : m.who.startsWith("_") ? m.who : label(m.who);
    const before = m.who && touches.some(x => x.by === by);
    touches.push({ by, team: m.team, at, say: m.at ?? 0, from: before || !m.who ? undefined : [at[0] + (theirs ? 1.5 : -3 * side), at[1] + (theirs ? 3 : 9)], ...more });
  };

  list.forEach((m, i) => {
    const prev = list[i - 1], isFinal = i === finalAt;
    const came = prev?.leg || null;
    const next = list.slice(i + 1).find(x => x.who);
    m.leg = m.who && !isFinal ? m.leg || goalTellLeg(m.words, m.team, next?.who) : null;
    // A keeper's first touch is a clearance unless it's a save.
    if (m.who === "_gk" && i === 0 && m.leg === "pass") m.leg = "loose";

    if (m.scramble === "kick") {
      // Tight in front of goal, each one a yard or two from the last.
      if (!touches.length) put({ who: "_feed", team: "us", at: 0 }, [6 * side, 15], { secs: 0.8, zoom: 0.3 });
      [[-1.6, 4.6], [1.9, 3.6], [-0.7, 2.7]].slice(0, m.hits).forEach((at, n) => touches.push({
        by: `_b${n}`, team: "them", at: [at[0] * side, at[1]], from: [at[0] * side * 1.5, at[1] + 2], h: 0.5, arc: n === 1 ? 1.1 : 0.5, secs: 0.55, zoom: 1.25, say: m.at
      }));
      boxed = Math.max(boxed, 1);
      scrambled = true;
      return;
    }
    if (m.scramble) {
      // A corner or cross with nobody named has to come from someone.
      if (!touches.length) { touches.push({ by: "_taker", at: [34 * side, 0.3], from: [36 * side, 2], arc: 6, curl: -2 * side, secs: 1.7, zoom: 0, say: 0 }); }
      const spots = [["them", [3, 7.5]], ["us", [-4.8, 10.5]], ["them", [2, 10.8]]];
      spots.forEach(([team, at], n) => touches.push({ by: `_s${n}`, team, at: [at[0] * side, at[1]], from: [at[0] * side, at[1] + 3], h: m.scramble === "header" ? 2.1 : 0, arc: m.scramble === "header" ? 2.6 : 0.4, how: m.scramble, secs: m.scramble === "header" ? 0.9 : 0.5, zoom: n ? 0.8 : 0.45, say: m.at }));
      boxed = Math.max(boxed, 1);
      return;
    }
    if (m.bounce) {
      // Only on the way in: a bounce in midfield changes nothing.
      if (i < finalAt || !touches.length) return;
      const from = touches[touches.length - 1].at;
      put(m, m.down ? [from[0] * 0.75, Math.max(0.5, from[1] * 0.4)] : [from[0] + (from[0] > 0 ? 1 : -1), 0.95], { secs: 0.55, arc: 0.1, zoom: 1.35 });
      return;
    }

    // --- where this touch is
    let at;
    const inBox = [[-7, 7.5], [-0.5, 7], [3.5, 8], [-2.5, 5.5], [1.5, 5]];
    const scrambleNext = list[i + 1]?.scramble === "kick";
    if (m.self) at = [1 * side, 4.2];
    // Whoever's on the ball when it breaks loose is already in the box.
    else if (scrambleNext && m.team === "us" && i > 0) at = [2.5 * side, 8.5];
    else if (m.who === "_gk") at = boxed || came === "shot" ? [-0.7 * side, 1.8] : [2 * side, 5];
    else if (came === "shot" || (m.team === "them" && boxed)) at = [-2.9 * side, 3.9];
    else if (boxed && !isFinal) at = inBox[(boxed++ - 1) % inBox.length].map((v, k) => (k ? v : v * side));
    else if (isFinal) {
      const y = dist || (finish === "tapin" ? 4 : finish === "header" || boxed ? 5.5 : 11);
      const wing = aimWord === "far" ? -3.4 : aimWord === "near" ? 3.4 : null;
      at = [boxed && wing !== null && (["header", "volley", "tapin"].includes(finish) || close) ? wing * side : boxed ? 0.3 * side : (came === "square" || came === "cutback" ? -1 : 3) * side, y];
      if (scrambled) at = [1.3 * side, Math.min(dist || 3.2, 6)];
      if (touches.length === 0) at = [3 * side, y];
    } else if (m.leg === "corner") at = [34 * side, 0.3];
    else if (m.leg === "freekick") at = byTheBox ? [19 * side, 17.5] : [20 * side, 24];
    else if (m.leg === "cross") at = [25 * side, 13];
    else if (m.leg === "cutback") at = [14 * side, 4];
    else if (m.leg === "square") at = [12 * side, 7.5];
    else if (came === "long") at = [24 * side, Math.min(24, usual)];
    else if (came === "short" || (prev && prev.leg !== "loose" && goalTellLeg(prev.words, prev.team) === "short")) {
      const p = touches[touches.length - 1]?.at || [0, usual]; at = [p[0] - 5 * side, p[1] + 2.5];
    } else { at = [(lane * 7 - 2) * side, usual]; lane = -lane; }
    if (!boxed && !["_gk"].includes(m.who)) usual = Math.max(13, Math.min(usual, at[1] > 6 ? at[1] : usual) - down);

    // Someone who wins it then crosses it has to get out there first.
    if (came === "loose" && ["cross", "cutback", "square"].includes(m.leg)) {
      put(m, [9 * side, 18], { h: 0.5, arc: 1, secs: 1.3, zoom: 0 });
    } else if (!touches.length && m.leg === "cross") {
      put(m, [at[0] - 3 * side, at[1] + 9], { secs: 1, zoom: 0, from: [at[0] - 4 * side, at[1] + 12] });
    } else if (!touches.length && isFinal && !boxed) put(m, [at[0] + 2 * side, at[1] + 9], { secs: 1, zoom: 0.1 });

    // --- how it leaves
    const L = {
      corner: { arc: 6, curl: -2 * side, secs: 1.6 }, cross: { arc: /loop|float|hang/.test(m.words) ? 7.5 : 4, curl: 3 * side, secs: 1.7 },
      freekick: { arc: 4, curl: 3 * side, secs: 1.5 }, cutback: { secs: 0.8 }, long: { arc: 5, secs: 1.5 }, square: { secs: 0.85 }, loose: { arc: m.team === "us" ? 1 : 2.5, secs: 1.1 },
      nod: { h: 2, arc: 1, how: "header", secs: 0.8 }, short: { h: came === "cross" ? 1 : 0, arc: 0.5, secs: 0.8 }, through: { secs: 1 }, pass: { secs: 0.95 }, shot: { secs: 0.5 }
    }[m.leg] || {};
    if (isFinal) Object.assign(L, { h: m.self ? 0.4 : finish === "header" ? 1.7 : finish === "volley" ? 0.9 : finish === "overhead" ? 1.8 : 0, how: finish === "header" ? "header" : finish === "overhead" ? "overhead" : "kick", arc: finish === "chip" ? 3.5 : m.self ? 1.5 : 0.2, curl: finish === "curl" ? 2 * side : 0, secs: m.self ? 0.8 : Math.max(0.45, at[1] / 20) });
    if (m.who === "_gk" && came === "shot") Object.assign(L, { h: 0.7, arc: 0.6, how: "save", secs: 0.65 });
    else if (came === "shot") Object.assign(L, { h: 0.5, arc: 0.8, secs: 0.65 });
    // The same two places in a row would leave the ball hanging still.
    const last = touches[touches.length - 1];
    if (last && Math.hypot(last.at[0] - at[0], last.at[1] - at[1]) < 1) at = [at[0] + 2.5 * side, at[1] + 1.5];
    const near = boxed || came === "shot" || m.leg === "shot";
    put(m, at, { ...L, zoom: isFinal ? (at[1] > 14 ? 0.5 : at[1] > 8 ? 1 : 1.3) : came === "shot" || m.leg === "shot" ? 1.2 : scrambleNext ? 0.9 : near ? 0.6 : 0 });
    if (m.leg === "freekick") {
      // A run-up, and a wall between the ball and the goal.
      touches[touches.length - 1].from = [at[0] + 2 * side, at[1] + 5];
      const k = 1 - 9.15 / Math.hypot(at[0], at[1]);
      [-0.5, 0.5].forEach(n => others.push({ team: "them", at: [at[0] * k + n, at[1] * k + n * side] }));
    }
    if (["cross", "corner", "cutback", "freekick"].includes(m.leg)) boxed = Math.max(boxed, 1);
    if (m.leg === "shot") boxed = Math.max(boxed, 2);
  });

  // --- where it goes in
  const from = touches[touches.length - 1].at;
  const far = from[0] > 0 ? -1 : 1;
  const aim = { left: -1, right: 1, middle: 0, near: from[0] > 0 ? 1 : -1, far: Math.abs(from[0]) > 3 ? Math.sign(from[0]) : far }[aimWord] ?? (scrambled ? side : far);
  const low = from[1] < 1.5 && height !== "top";
  const goal = [aim * 2.9, height === "top" ? 2.15 : height === "low" || low || finish === "tapin" ? 0.2 : finish === "rocket" ? 1.9 : 0.7];
  // Headed or poked in from next to a post goes in by that post.
  if (from[1] < 2 && Math.abs(from[0]) > 1.5 && !["left", "right"].includes(aimWord)) goal[0] = Math.sign(from[0]) * 2.3;

  // Enough of a crowd to look like a game.
  others.push({ team: "them", at: [6 * side, 15], to: [5 * side, 6.5] }, { team: "them", at: [-7 * side, 17], to: [-5 * side, 9] }, { team: "us", at: [-12 * side, 26], to: [-9 * side, 12] });
  const gkTouched = touches.some(x => x.by === "_gk"), gkSaved = touches.some(x => x.by === "_gk" && x.how === "save");
  if (!gkTouched) others.push({ team: "keeper", at: [0.8 * side, 1] });
  return { touches, goal, others, ...(gkSaved ? {} : { keeper: { at: [from[0] * 0.1, 1], dive: Math.sign(goal[0]) || 1 } }) };
}

// The text in sentences, each knowing where it starts, so the one being
// played can stand out.
function goalTellSentences(text) {
  const out = [];
  for (const m of String(text || "").matchAll(/[^.!?]+[.!?]*\s*/g)) out.push({ at: m.index, text: m[0] });
  return out;
}

// A replay with its words and a Replay button, in `el`. Returns false, and
// leaves `el` empty, when there's nothing to picture.
function goalTellShow(el, text, players, goal) {
  let told = null;
  // A description nobody foresaw must never take the screen down with it.
  try { told = goalTell(text, players, goal); } catch (err) { console.error("Couldn't picture the goal:", err); }
  el.replaceChildren();
  if (!told) return false;
  const said = String(text).slice(0, GOAL_TELL_MAX);
  const byId = new Map(players.map(p => [p.id, p.label || p.name]));
  el.innerHTML = `
    <div class="goal-replay__stage"></div>
    <p class="goal-replay__words">${goalTellSentences(said).map(s => `<span data-from="${s.at}">${escapeHtml(s.text)}</span>`).join("")}</p>
    <button type="button" class="btn btn--ghost btn--sm goal-replay__again">Replay</button>`;
  const spans = [...el.querySelectorAll("[data-from]")];
  const light = (on) => spans.forEach(s => s.toggleAttribute("data-now", s === on));
  const shown = goalAnimMount(el.querySelector(".goal-replay__stage"), told.facts, {
    move: told.move, label: said, ownGoal: !!goal.ownGoal,
    scorer: byId.get(goal.scorer) || "", assist: byId.get(goal.assist) || "",
    onFrame: (t, scene) => {
      if (!scene.beats) return;
      const beat = scene.beats.filter(b => b.t <= t).pop();
      light(beat && t < scene.end ? spans.filter(s => Number(s.dataset.from) <= beat.say).pop() : null);
    },
    onEnd: () => light(null)
  });
  el.querySelector(".goal-replay__again").addEventListener("click", () => shown.play());
  shown.play();
  return true;
}
