// Goal replays: turns a few words about a goal ("header from a corner, far
// post") into a short animation on a pitch. Longer descriptions are read by
// goal-read.js and played by goalAnimMove(). No AI and nothing sent anywhere:
// goalAnimRead() picks out the words it knows, goalAnimScene() decides where
// everyone runs and the ball goes, and goalAnimMount() draws it on a canvas.
// It's an impression of the goal, not a record: what isn't described is made
// up in a sensible place.
//
// The pitch is in metres, looking at the goal being attacked: x is across
// (0 in the middle, minus is left), y is how far out from the goal line, h is
// height off the ground.

const GOAL_ANIM_YARD = 0.9144;

// The words we know, as facts. null when nothing was recognised, so callers
// can show no replay rather than a made-up one.
function goalAnimRead(text) {
  // "Left foot" is about the foot, not where on the pitch.
  const t = ` ${String(text || "").toLowerCase().replace(/[’']/g, "").replace(/\b(left|right|weak|wrong|strong)[ -]?(foot(ed|er)?|peg)\b/g, " ")} `;
  const has = (re) => re.test(t);
  const f = { build: null, finish: null, side: null, distance: null, height: null, aim: null, off: null, words: [] };
  const say = (w) => { if (!f.words.includes(w)) f.words.push(w); };

  // --- how it got there
  if (has(/\bpen(alty|o|s)?\b|from the spot\b|spot[ -]?kick|12 yards/)) { f.build = "penalty"; say("Penalty"); }
  else if (has(/free[ -]?kick|\bfk\b/)) { f.build = "freekick"; say("Free kick"); }
  else if (has(/from (a|the) corner|corner kick|(left|right|short|near|far|our|his|whipped|swinging) corner (kick|from|to|by|was|onto|and)|^ corner\b|off a corner|\b(?!(?:top|bottom|near|far|back|left|right|low|high|hand|the|into|this|that|same|other|opposite)\b)[a-z]+ corner\b|\bcorner (routine|swung|whipped|delivery|header|headed)/)) { f.build = "corner"; say("Corner"); }
  else if (has(/rebound|follow(ed|ing)?[ -]?up|parried|spilled|keeper (saved|dropped|fumbled)/)) { f.build = "rebound"; say("Rebound"); }
  else if (has(/cut[ -]?back|pulled (it )?back|squared|square ball|low cross/)) { f.build = "cutback"; say("Cut-back"); }
  else if (has(/\bcross(ed|es|ing)?\b|whipped (it )?in/)) { f.build = "cross"; say("Cross"); }
  else if (has(/long ball|over the top|route one|goal kick|hoof|punt/)) { f.build = "longball"; say("Long ball"); }
  else if (has(/through[ -]?ball|played (him |her |them )?(in|through)|slipped (him |her |them )?(in|through)|in behind|one[ -]on[ -]one|1 ?v ?1|counter|clean through/)) { f.build = "through"; say(has(/counter/) ? "Counter-attack" : "Through ball"); }
  else if (has(/solo|dribbl|beat (one|two|three|four|five|\d|a few|the|his|everyone)|mazy|ran (the length|from|past)|skinned|took on|went round/)) { f.build = "solo"; say("Solo run"); }
  else if (has(/scrambl|goalmouth|pinball|bundled/)) { f.build = "scramble"; say("Scramble"); }

  // --- how it was hit
  if (has(/overhead|bicycle|scissor/)) { f.finish = "overhead"; say("Overhead kick"); }
  else if (has(/\bhead(er|ed|s)?\b|nodded|glanc/)) { f.finish = "header"; say("Header"); }
  else if (has(/volley/)) { f.finish = "volley"; say("Volley"); }
  else if (has(/\bchip|\blob|dink|scoop|panenka/)) { f.finish = "chip"; say("Chip"); }
  else if (has(/taps?[ -]?(it )?in|tapped|open goal|empty net|bundled|six[ -]yard|poked/)) { f.finish = "tapin"; say("Tap-in"); }
  else if (has(/screamer|worldie|rocket|thunder|hammer|smash|blast|belter|banger|piledriver|lashed|rifled/)) { f.finish = "rocket"; say("Screamer"); }
  else if (has(/curl|bent|bend/) && f.build !== "corner" && f.build !== "cross") { f.finish = "curl"; say("Curled"); }
  else if (has(/slot|slid(es|ing)?\b|placed|passed it in|rolled|calm|cool|side[ -]?foot|finish/)) { f.finish = "placed"; say("Placed"); }
  if (has(/deflect/)) { f.off = "deflection"; say("Deflected"); }
  else if (has(/(off|hit|via|kissed|in off) the (cross)?bar|crossbar/)) { f.off = "bar"; say("In off the bar"); }
  else if (has(/(off|hit|via|kissed|in off) the (inside of the )?(left |right )?(post|upright|woodwork)|in off the (near |far )?post/)) { f.off = "post"; say("In off the post"); }

  // --- where from
  const dist = t.match(/(\d{1,2}) ?-?(yards?|yds?|yrds?|m|metres?|meters?)\b/);
  if (dist && f.build !== "penalty") {
    const metres = Number(dist[1]) * (/^m/.test(dist[2]) ? 1 : GOAL_ANIM_YARD);
    f.distance = Math.min(60, Math.max(2, metres));
    say(`${dist[1]} ${/^m/.test(dist[2]) ? "metres" : "yards"}`);
  } else if (has(/close to (the )?goal|close[ -]range|from close|point[ -]blank|on the line/)) { f.distance = 2.9; say("Close range"); }
  else if (has(/half ?way|own half/)) { f.distance = 52; say("Halfway line"); }
  else if (has(/long[ -]range|outside (of )?the (box|area)|from distance|way out|from range/)) { f.distance = 24; say("Outside the box"); }
  else if (has(/edge of the (box|area|d)\b/)) { f.distance = 17.5; say("Edge of the box"); }

  const side = t.match(/(?:from|on|down|up|in from|cut in from) (?:the |our |a )?(left|right)\b(?! (?:corner of|hand corner|post))/) || t.match(/\b(left|right)[ -]?(?:wing|flank|hand side|side|channel|back)\b/) || t.match(/\b(left|right) corner (?:kick|was|swung|whipped)/);
  if (side) { f.side = side[1] === "left" ? -1 : 1; say(`From the ${side[1]}`); }

  // --- where it went in
  if (has(/top|roof|postage stamp|upper|high into/)) { f.height = "top"; }
  else if (has(/bottom|\blow\b|along the (ground|floor|deck)/)) { f.height = "low"; }
  const spot = t.match(/(?:top|bottom|upper|lower|low|into the|to the keepers?|in the) ?-?(left|right)\b/);
  if (spot) f.aim = spot[1];
  else if (has(/near (post|corner)/)) f.aim = "near";
  else if (has(/(far|back) (post|corner|stick)/)) f.aim = "far";
  else if (has(/down the middle|straight down|legs|nutmeg|megged|through the keeper/)) f.aim = "middle";
  const place = { left: "left", right: "right", near: "near post", far: "far post", middle: "middle" }[f.aim];
  const high = { top: "Top", low: "Low" }[f.height];
  if (high && place) say(`${high}, ${place}`);
  else if (high) say(f.height === "top" ? (has(/corner|bin|stamp/) ? "Top corner" : "High") : (has(/corner/) ? "Bottom corner" : "Low"));
  else if (place) say(place[0].toUpperCase() + place.slice(1));

  return f.words.length ? f : null;
}

// Who moves where and when. Times are seconds. Each actor has keys [t, x, y];
// each leg of the ball has a start, an end and how high it goes between.
// opts: { scorer, assist, ownGoal } — names are only labels.
function goalAnimScene(facts, opts = {}) {
  const f = facts;
  const assist = opts.ownGoal ? null : opts.assist || null;
  const side = f.side || (f.build === "cutback" || f.build === "through" ? -1 : 1);
  let build = f.build || (f.finish === "header" || f.finish === "overhead" ? "cross" : assist ? "pass" : "carry");
  let finish = f.finish || (build === "corner" ? "header" : build === "scramble" || build === "rebound" ? "tapin" : "shot");
  const headed = finish === "header";
  // An own goal from a corner or cross goes in off a defender by the goal.
  if (opts.ownGoal && !f.build) build = "cross";

  // Where the shot's from.
  const away = { corner: 6.5, cross: headed ? 7.5 : 9, cutback: 9, longball: 13, through: 12, solo: 11, scramble: 4, rebound: 6, freekick: 21, penalty: 11, pass: 15, carry: 16 }[build];
  let sy = f.distance || (finish === "tapin" ? Math.min(away, 4.5) : finish === "rocket" ? Math.max(away, 22) : finish === "chip" && build !== "penalty" ? Math.max(away, 14) : away);
  if (build === "penalty") sy = 11;
  let sx = { corner: -1.5, cross: -2, cutback: 1, longball: 2, through: 5, solo: 3, scramble: 1, rebound: -3, freekick: 6, penalty: 0, pass: 4, carry: 5 }[build] * side;
  if (sy > 30) sx *= 0.6;

  // Where it crosses the line.
  const far = -Math.sign(sx || side);
  // Crosses and corners come from `side`, so that's what near and far mean there.
  const wide = ["corner", "cross", "cutback"].includes(build);
  const nearSide = wide ? side : -far;
  const aim = f.aim === "left" ? -1 : f.aim === "right" ? 1 : f.aim === "near" ? nearSide : f.aim === "far" ? -nearSide : f.aim === "middle" ? 0 : far;
  let gx = aim * 2.9;
  let gh = f.height === "top" ? 2.1 : f.height === "low" ? 0.2 : finish === "rocket" ? 1.9 : finish === "header" || finish === "chip" ? 1.3 : finish === "tapin" ? 0.2 : build === "freekick" ? 2 : 0.7;
  if (wide && (f.aim === "near" || f.aim === "far")) sx = aim * 3.6; // met at that post

  const ball = [], actors = [];
  const A = (kind, keys, name) => { const a = { kind, keys, name: name || "" }; actors.push(a); return a; };
  const B = (t0, t1, a, b, apex = 0, more = {}) => ball.push({ t0, t1, a, b, apex, ...more });
  const contact = finish === "header" ? 1.9 : finish === "volley" ? 0.9 : finish === "overhead" ? 1.8 : 0;
  const scorerKind = opts.ownGoal ? "them" : "us";
  const scorer = opts.ownGoal ? "Own goal" : opts.scorer || "";
  let shot; // when it's struck

  if (build === "penalty") {
    shot = 1.5;
    B(0, shot, [0, 11, 0], [0, 11, 0]);
    A(scorerKind, [[0, -2.5 * side, 16], [0.5, -2.5 * side, 16], [shot, -0.3 * side, 11.5]], scorer);
  } else if (build === "freekick") {
    shot = 1.5;
    B(0, shot, [sx, sy, 0], [sx, sy, 0]);
    A(scorerKind, [[0, sx + 1.5 * side, sy + 4], [0.5, sx + 1.5 * side, sy + 4], [shot, sx + 0.3 * side, sy + 0.5]], scorer);
    const d = Math.hypot(sx, sy), k = Math.max(0.35, 1 - 9.15 / d);
    for (let i = -1.5; i <= 1.5; i++) A("them", [[0, sx * k + i * 0.9, sy * k]]);
  } else if (wide) {
    const from = build === "corner" ? [34 * side, 0.3, 0] : build === "cutback" ? [14 * side, 3, 0] : [25 * side, 13, 0];
    const lead = build === "corner" ? 0.9 : 1.2;
    shot = lead + (build === "cutback" ? 0.7 : 1.15);
    if (build === "corner") {
      B(0, lead, from, from);
      A("us", [[0, 36.5 * side, 2], [0.3, 36.5 * side, 2], [lead, 34.4 * side, 0.6]], assist);
    } else {
      const start = [from[0] + side * 2, from[1] + 17, 0];
      B(0, lead, start, from);
      A("us", [[0, start[0], start[1] + 0.6], [lead, from[0], from[1] + 0.6], [lead + 0.5, from[0], from[1]]], assist);
      A("them", [[0, start[0] - side * 4, start[1] - 6], [lead, from[0] - side * 2, from[1] + 2]]);
    }
    B(lead, shot, from, [sx, sy, contact], build === "cutback" ? 0 : 5, { curl: build === "cutback" ? 0 : 2 });
    A(scorerKind, [[0, sx - side * 4, sy + 10], [lead, sx - side * 2.5, sy + 5], [shot, sx, sy + 0.5]], scorer);
    A("us", [[0, sx + side * 5, sy + 8], [shot, sx + side * 4.5, sy + 1]]);
    A("them", [[0, sx - side * 1, sy + 4], [shot, sx + side * 1.6, sy - 1]]);
    A("them", [[0, sx + side * 5, sy + 4], [shot, sx + side * 5, sy - 0.5]]);
  } else if (build === "through" || build === "longball" || build === "pass") {
    const long = build === "longball", lead = 0.5;
    const from = long ? [-10 * side, Math.min(58, sy + 36), 0] : build === "pass" ? [-9 * side, sy + 5, 0] : [-6 * side, sy + 17, 0];
    const meet = build === "pass" ? [sx, sy, contact] : [sx * 1.3, sy + 6, 0];
    const arrive = lead + (long ? 1.5 : 0.9);
    B(0, lead, [from[0], from[1] + 1.5, 0], from);
    B(lead, arrive, from, meet, long ? 9 : finish === "volley" ? 3 : 0);
    shot = arrive;
    if (build !== "pass") { shot = arrive + 0.6; B(arrive, shot, meet, [sx, sy, 0]); }
    A("us", [[0, from[0], from[1] + 2.2], [lead, from[0], from[1] + 0.6]], assist);
    A(scorerKind, [[0, sx * 1.6, sy + (build === "pass" ? 5 : 19)], [arrive, meet[0], meet[1] + 0.6], [shot, sx, sy + 0.5]], scorer);
    A("them", [[0, sx * 0.5 - side, sy + 9], [arrive, sx - side * 3, sy + 7], [shot, sx - side * 2.4, sy + 2]]);
    A("them", [[0, sx + side * 4, sy + 10], [shot, sx + side * 3, sy + 4]]);
  } else if (build === "solo") {
    const p = [[sx + 8 * side, sy + 26], [sx + 2 * side, sy + 18], [sx + 7 * side, sy + 11], [sx + 1 * side, sy + 5], [sx, sy]];
    const step = 0.55;
    p.slice(1).forEach((q, i) => B(i * step, (i + 1) * step, [...p[i], 0], [...q, 0]));
    shot = (p.length - 1) * step;
    A(scorerKind, p.map((q, i) => [i * step, q[0] + 0.2, q[1] + 0.7]), scorer);
    // Each defender lunges at where the ball has just been.
    [1, 2, 3].forEach(i => A("them", [[0, p[i][0] - side * (i % 2 ? 1 : -1) * 0.5, p[i][1] - 5], [i * step, p[i][0] - side * (i % 2 ? 2 : -2), p[i][1] - 0.6], [i * step + 0.5, p[i][0] - side * (i % 2 ? 3.4 : -3.4), p[i][1] + 1]]));
  } else if (build === "rebound") {
    const first = [-6 * side, 17, 0];
    B(0, 0.6, [first[0] - side, first[1] + 3, 0], first);
    B(0.6, 1.05, first, [1.2 * side, 1.2, 0.8], 0.4);
    shot = 1.75;
    B(1.05, shot, [1.2 * side, 1.2, 0.8], [sx, sy, 0], 0.8);
    A("us", [[0, first[0] - side, first[1] + 3.8], [0.6, first[0], first[1] + 0.6]], assist);
    A(scorerKind, [[0, sx * 2, sy + 9], [1.05, sx * 1.4, sy + 3.5], [shot, sx, sy + 0.5]], scorer);
    A("them", [[0, sx, sy + 6], [shot, sx - side * 2, sy + 2]]);
    gx = f.aim ? gx : -1.8 * side;
  } else if (build === "scramble") {
    const p = [[9 * side, 9, 0], [-2 * side, 5, 0], [3 * side, 6.5, 0], [-1 * side, 3, 0], [sx, sy, 0]];
    p.slice(1).forEach((q, i) => B(i * 0.4, (i + 1) * 0.4, p[i], q, i % 2 ? 0.8 : 0.2));
    shot = 1.6;
    A("us", [[0, p[0][0], p[0][1] + 0.6]], assist);
    A(scorerKind, [[0, sx + 3, sy + 4], [shot, sx, sy + 0.5]], scorer);
    A("us", [[0, p[2][0], p[2][1] + 0.5]]);
    [[-2, 4.3], [0, 2.4], [4, 3.5]].forEach(q => A("them", [[0, q[0] * side, q[1] + 1], [shot, q[0] * side, q[1]]]));
  } else {
    shot = 1;
    B(0, shot, [sx * 1.5, sy + 9, 0], [sx, sy, 0]);
    A(scorerKind, [[0, sx * 1.5, sy + 9.7], [shot, sx, sy + 0.5]], scorer);
    A("them", [[0, sx - side * 3, sy], [shot, sx - side * 2, sy - 3]]);
    A("them", [[0, sx + side * 5, sy], [shot, sx + side * 4, sy - 2]]);
  }

  // The shot itself.
  const pace = { rocket: 34, tapin: 11, placed: 15, chip: 13, header: 15, curl: 19, overhead: 17 }[finish] || 22;
  const travel = Math.min(1.6, Math.max(0.35, Math.hypot(sx - gx, sy) / pace));
  const apex = finish === "chip" ? (build === "penalty" ? 1.6 : 4.5) : build === "freekick" ? 2.4 : sy > 40 ? 9 : finish === "overhead" ? 0.8 : 0.3;
  const curl = finish === "curl" || build === "freekick" ? (aim || 1) * 2.4 : 0;
  const from = [sx, sy, contact];
  let inAt = shot + travel, line = [gx, 0, gh];
  if (f.off === "bar") line = [gx * 0.7, 0, 2.44];
  if (f.off === "post") line = [(aim || far) * 3.66, 0, gh];
  if (f.off === "deflection") {
    const mid = [sx * 0.55 - (aim || 1) * 0.8, sy * 0.55, 0.5];
    B(shot, shot + travel * 0.45, from, mid, 0.1);
    B(shot + travel * 0.45, inAt + 0.1, mid, line, 1);
    inAt += 0.1;
    A("them", [[0, mid[0] - 1.5, mid[1] - 1], [shot + travel * 0.45, mid[0], mid[1] - 0.3]]);
  } else B(shot, inAt, from, line, apex, { curl });
  const net = [f.off === "post" ? line[0] - Math.sign(line[0]) * 1.6 : line[0] * 1.02, -1.7, f.off === "bar" ? 0.9 : Math.min(gh, 1.7)];
  const netAt = inAt + 0.13;
  B(inAt, netAt, line, net);
  B(netAt, netAt + 0.5, net, [net[0], -1.3, 0]);
  ball[ball.length - 1].drop = true;

  // The keeper: sent the wrong way for a penalty, otherwise just too late.
  const wrong = build === "penalty" || finish === "chip" || aim === 0;
  const dive = build === "penalty" ? -(aim || 1) * 2.4 : aim === 0 ? 1.4 : finish === "chip" ? gx * 0.2 : gx * 0.62;
  const stand = build === "rebound" ? [[0, -side, 1], [0.6, -side, 1], [1.05, 1.2 * side, 0.9]] : [[0, sx * 0.08, build === "penalty" ? 0.2 : 1]];
  if (finish === "chip" && build !== "penalty") stand.push([shot, sx * 0.3, Math.min(6, sy * 0.4)]);
  const last = stand[stand.length - 1];
  A("keeper", [...stand, [Math.max(shot + 0.08, last[0] + 0.05), last[1], last[2]], [inAt, dive, finish === "chip" && build !== "penalty" ? last[2] - 1 : 0.7]]);
  actors[actors.length - 1].dive = { t0: shot + 0.08, t1: inAt, dir: Math.sign(dive - last[1]) || 1, flat: !(finish === "chip" && wrong && build !== "penalty") };

  const hit = actors.find(a => a.kind === scorerKind && a.keys.length > 1 && a.name === scorer);
  if (hit) hit.strike = { t: shot, how: finish };
  const reach = Math.max(...ball.flatMap(b => [b.a[1], b.b[1]]), ...actors.flatMap(a => a.keys.map(k => k[2])));
  return { ball, actors, shot, inAt, netAt, net, reach, end: netAt + 1.3, shotFrom: [sx, sy] };
}

const goalAnimMix = (a, b, k) => a + (b - a) * k;
const goalAnimEase = (k) => { k = Math.min(1, Math.max(0, k)); return k * k * (3 - 2 * k); };

function goalAnimBallAt(leg, t) {
  const k = Math.min(1, Math.max(0, (t - leg.t0) / (leg.t1 - leg.t0)));
  const arc = 4 * k * (1 - k);
  // Curl bends across the line of flight.
  const dx = leg.b[0] - leg.a[0], dy = leg.b[1] - leg.a[1], len = Math.hypot(dx, dy) || 1;
  const bend = (leg.curl || 0) * arc;
  return [
    goalAnimMix(leg.a[0], leg.b[0], k) + (-dy / len) * -bend,
    goalAnimMix(leg.a[1], leg.b[1], k) + (dx / len) * -bend,
    (leg.drop ? leg.a[2] * (1 - k * k) : goalAnimMix(leg.a[2], leg.b[2], k)) + (leg.apex || 0) * arc
  ];
}

function goalAnimActorAt(a, t) {
  const ks = a.keys;
  let i = ks.findIndex(k => k[0] > t);
  if (i === 0) return [ks[0][1], ks[0][2]];
  if (i < 0) return [ks[ks.length - 1][1], ks[ks.length - 1][2]];
  const p = ks[i - 1], q = ks[i], k = (t - p[0]) / (q[0] - p[0]);
  return [goalAnimMix(p[1], q[1], k), goalAnimMix(p[2], q[2], k)];
}

// Draws one moment. W × H are CSS pixels; col holds resolved token colours.
function goalAnimDraw(ctx, W, H, scene, t, col, still = false) {
  // The camera sits behind the attack and closes in on the goal as the shot
  // goes in. Lines are perspective-projected, so nearer things are bigger.
  const camY = scene.reach + 30;
  let zoom, pan = null;
  if (scene.cam) {
    const i = Math.max(1, scene.cam.findIndex(k => k[0] > t)), past = t >= scene.cam[scene.cam.length - 1][0];
    const a = scene.cam[i - 1], b = scene.cam[i], k = past ? 1 : goalAnimEase((t - a[0]) / (b[0] - a[0]));
    const from = past ? scene.cam[scene.cam.length - 1] : a, to = past ? from : b;
    zoom = still ? 0 : goalAnimMix(from[1], to[1], k);
    pan = still ? 0 : goalAnimMix(from[2], to[2], k);
  } else zoom = still ? 0 : goalAnimEase((t - scene.shot + 0.35) / (scene.inAt - scene.shot + 0.5));
  const f = goalAnimMix(camY * W / 74, camY * W / 24, zoom);
  const goalY = goalAnimMix(H * 0.25, H * 0.56, zoom);
  // High enough that the move fills the picture: steeper for a corner, where
  // everything happens near the goal line, flatter for one from halfway.
  const rise = (H * 0.58 * camY * (camY - scene.reach)) / ((camY * W / 74) * scene.reach);
  const camH = goalAnimMix(Math.min(50, Math.max(14, rise)), 25, zoom);
  const panX = pan ?? scene.net[0] * 0.35 * zoom;
  const P = (x, y, h = 0) => {
    const d = Math.max(4, camY - y);
    return [W / 2 + f * (x - panX) / d, goalY + f * (camH - h) / d - f * camH / camY, f / d];
  };
  const path = (pts, close) => { ctx.beginPath(); pts.forEach((p, i) => { const q = P(...p); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); if (close) ctx.closePath(); };
  const alpha = (a, fn) => { ctx.save(); ctx.globalAlpha = a; fn(); ctx.restore(); };

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = col.surface; ctx.fillRect(0, 0, W, H);
  // Mown stripes, in the accent at a whisper so both themes hold up.
  for (let y = -11; y < camY - 5; y += 11) {
    alpha((Math.round(y / 11) % 2) ? 0.15 : 0.09, () => { path([[-80, y], [80, y], [80, Math.min(y + 11, camY - 5)], [-80, Math.min(y + 11, camY - 5)]], true); ctx.fillStyle = col.grass; ctx.fill(); });
  }
  ctx.lineWidth = 1.4; ctx.strokeStyle = col.text; ctx.lineJoin = "round"; ctx.lineCap = "round";
  const near = Math.min(camY - 6, 52.5);
  const ring = (cx, cy, r, a0, a1) => Array.from({ length: 25 }, (_, i) => { const a = goalAnimMix(a0, a1, i / 24); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
  alpha(0.34, () => {
    path([[-34, near], [-34, 0], [34, 0], [34, near]]); ctx.stroke();
    path([[-20.16, 0], [-20.16, 16.5], [20.16, 16.5], [20.16, 0]]); ctx.stroke();
    path([[-9.16, 0], [-9.16, 5.5], [9.16, 5.5], [9.16, 0]]); ctx.stroke();
    path(ring(0, 11, 9.15, Math.PI * 0.205, Math.PI * 0.795)); ctx.stroke();
    path(ring(-34, 0, 1, 0, Math.PI / 2)); ctx.stroke();
    path(ring(34, 0, 1, Math.PI / 2, Math.PI)); ctx.stroke();
    if (near >= 52) { path([[-34, 52.4], [34, 52.4]]); ctx.stroke(); }
    const s = P(0, 11); ctx.beginPath(); ctx.ellipse(s[0], s[1], 2, 1.2, 0, 0, 7); ctx.fillStyle = col.text; ctx.fill();
  });

  // The net, pushed out where the ball hits it.
  const since = t - scene.netAt;
  const push = since > 0 ? 1.1 * Math.exp(-since * 2.2) * Math.abs(Math.cos(since * 9)) : 0;
  const back = (x, h) => {
    const d = Math.hypot(x - scene.net[0], h - scene.net[2]);
    return [x, -1.9 - push * Math.exp(-d * d / 1.3) + h * 0.35, h];
  };
  alpha(0.3, () => {
    ctx.lineWidth = 0.8;
    for (let i = 0; i <= 12; i++) { const x = -3.66 + 7.32 * i / 12; path([[x, 0, 2.44], back(x, 2.44), back(x, 1.8), back(x, 1.2), back(x, 0.6), back(x, 0)]); ctx.stroke(); }
    for (let j = 0; j <= 4; j++) { const h = 2.44 * j / 4; path([[-3.66, 0, h], ...Array.from({ length: 13 }, (_, i) => back(-3.66 + 7.32 * i / 12, h)), [3.66, 0, h]]); ctx.stroke(); }
  });

  // Where the ball has been. The shot stands out from the passes.
  const trail = (legs, colour, width, dash) => {
    const pts = [];
    legs.forEach(l => { if (t <= l.t0) return; for (let i = 0; i <= 18; i++) { const tt = l.t0 + (l.t1 - l.t0) * i / 18; if (tt > t) break; pts.push(goalAnimBallAt(l, tt)); } });
    if (pts.length < 2) return;
    path(pts); ctx.setLineDash(dash); ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.stroke(); ctx.setLineDash([]);
  };
  alpha(0.55, () => trail(scene.ball.filter(l => l.t1 <= scene.shot + 0.001), col.text, 1.4, [3, 5]));
  const shotLegs = scene.ball.filter(l => l.t0 >= scene.shot - 0.001 && l.t1 <= scene.netAt + 0.001);

  const figures = scene.actors.map(a => ({ a, p: goalAnimActorAt(a, t) })).map(o => ({ y: o.p[1], draw: () => {
    const { a, p } = o, base = P(p[0], p[1]), s = Math.max(base[2], W / 46), hgt = s * 2.1, w = s * 0.62;
    const fill = a.kind === "us" ? col.us : a.kind === "keeper" ? col.keeper : col.them;
    let lean = 0, lift = 0;
    if (a.dive && a.dive.flat) { const k = goalAnimEase((t - a.dive.t0) / (a.dive.t1 - a.dive.t0)); lean = a.dive.dir * k * 1.25; lift = Math.sin(Math.min(1, k) * Math.PI) * s * 0.6; }
    const strike = a.strikes ? a.strikes.find(x => Math.abs(t - x.t) < 0.38) : a.strike;
    if (strike) {
      const k = Math.max(0, 1 - Math.abs(t - strike.t) / 0.38);
      if (strike.how === "header") lift = k * s * 0.9;
      else if (strike.how === "save") lean = k * -1.1;
      else if (strike.how === "overhead") { lift = k * s * 1.2; lean = k * 2.3; }
      else lean = k * 0.22;
    }
    alpha(0.28, () => { ctx.beginPath(); ctx.ellipse(base[0], base[1], w * 1.1, w * 0.42, 0, 0, 7); ctx.fillStyle = "#000"; ctx.fill(); });
    ctx.save(); ctx.translate(base[0], base[1] - lift); ctx.rotate(lean);
    ctx.fillStyle = fill;
    ctx.beginPath(); ctx.moveTo(-w * 0.3, 0); ctx.lineTo(w * 0.3, 0); ctx.lineTo(w * 0.62, -hgt * 0.62); ctx.quadraticCurveTo(0, -hgt * 0.84, -w * 0.62, -hgt * 0.62); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(0, -hgt * 0.88, w * 0.44, 0, 7); ctx.fill();
    ctx.restore();
  } }));
  const leg = scene.ball.find(l => t <= l.t1) || scene.ball[scene.ball.length - 1];
  const b = goalAnimBallAt(leg, t);
  figures.push({ y: b[1] + 0.01, draw: () => {
    alpha(0.95, () => trail(shotLegs, col.us, 2.6, []));
    const g = P(b[0], b[1], 0), q = P(b[0], b[1], b[2] + 0.11), r = Math.max(3.2, q[2] * 0.3);
    alpha(0.35, () => { ctx.beginPath(); ctx.ellipse(g[0], g[1], r, r * 0.45, 0, 0, 7); ctx.fillStyle = "#000"; ctx.fill(); });
    ctx.beginPath(); ctx.arc(q[0], q[1] - r * 0.6, r, 0, 7); ctx.fillStyle = col.ball; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = col.outline; ctx.stroke();
  } });
  const posts = { y: 0, draw: () => { path([[-3.66, 0, 0], [-3.66, 0, 2.44], [3.66, 0, 2.44], [3.66, 0, 0]]); ctx.lineWidth = Math.max(2.2, P(0, 0)[2] * 0.14); ctx.strokeStyle = col.text; ctx.stroke(); } };
  [...figures, posts].sort((m, n) => m.y - n.y).forEach(x => x.draw());

  // Names last, so nobody runs across them.
  ctx.font = `600 12px ${col.font}`; ctx.textAlign = "center";
  const labels = [];
  scene.actors.filter(a => a.name).forEach(a => {
    const p = goalAnimActorAt(a, t), q = P(p[0], p[1]);
    if (q[1] > H + 6 || q[0] < -10 || q[0] > W + 10) return;
    const half = ctx.measureText(a.name).width / 2 + 6;
    const x = Math.min(W - half - 2, Math.max(half + 2, q[0]));
    let y = Math.min(H - 8, q[1] + 15);
    labels.forEach(l => { if (Math.abs(l.x - x) < l.half + half && Math.abs(l.y - y) < 18) y = l.y + (y >= l.y ? 18 : -18); });
    y = Math.min(H - 8, y);
    labels.push({ x, y, half });
    alpha(0.8, () => { ctx.fillStyle = col.bg; ctx.beginPath(); ctx.roundRect(x - half, y - 12, half * 2, 17, 5); ctx.fill(); });
    ctx.fillStyle = col.text; ctx.fillText(a.name, x, y + 1);
  });
}

// Puts a replay in `el`. Returns { play, stop }. Someone who has asked their
// phone for less motion gets the finished picture, with the ball's path.
function goalAnimMount(el, facts, opts = {}) {
  const scene = opts.move ? goalAnimMove(opts.move) : goalAnimScene(facts, opts);
  const canvas = document.createElement("canvas");
  canvas.className = "goal-anim";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `Replay of the goal: ${opts.label || facts.words.join(", ")}`);
  el.replaceChildren(canvas);
  const css = getComputedStyle(el), v = (n) => css.getPropertyValue(n).trim();
  const col = { bg: v("--bg"), surface: v("--surface"), text: v("--text"), us: v("--football"), grass: v("--football"), them: v("--muted"), keeper: v("--cricket"), ball: "#fff", outline: "#0A0C0E", font: v("--font-ui") || "sans-serif" };
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0, raf = 0, began = 0, now = scene.end;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const size = () => {
    W = el.clientWidth; H = Math.round(Math.min(W * 0.72, 340));
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = W * dpr; canvas.height = H * dpr; canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const draw = (t) => { now = t; goalAnimDraw(ctx, W, H, scene, t, col, calm); opts.onFrame?.(t, scene); };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  const tick = (ms) => {
    if (!canvas.isConnected) return stop();
    began = began || ms;
    const t = (ms - began) / 1000;
    draw(Math.min(t, scene.end));
    if (t < scene.end) raf = requestAnimationFrame(tick); else { raf = 0; opts.onEnd?.(); }
  };
  const play = (at = 0) => { stop(); began = at ? performance.now() - at * 1000 : 0; if (calm) { draw(scene.end); opts.onEnd?.(); } else raf = requestAnimationFrame(tick); };
  size(); draw(0);
  const ro = new ResizeObserver(() => { if (!canvas.isConnected) return ro.disconnect(); if (el.clientWidth !== W) { size(); draw(now); } });
  ro.observe(el);
  return { play, stop, draw, scene, get playing() { return !!raf; }, get now() { return now; } };
}

// --- Whole moves ------------------------------------------------------------
// A longer description is a list of touches, in order. Each one is where the
// ball is played from and by whom; the ball then travels to the next:
//   { by, team, at: [x, y], h, arc, curl, secs, from, how, say, zoom }
// by: a name, or a made-up id starting with "_" for someone unnamed.
// h: height of the touch; arc: how high the ball goes on its way to the next;
// secs: how long that takes; from: where the player was at the start;
// no `by` is a bounce. The last touch goes to `goal` [x, h].
// `others` stand around: { team, at, to }.
function goalAnimMove(move) {
  const ball = [], people = new Map(), beats = [], cam = [];
  const person = (id, team) => {
    if (!people.has(id)) people.set(id, { kind: team || "us", keys: [], name: id.startsWith("_") ? "" : id, strikes: [] });
    return people.get(id);
  };
  let t = 0.7;
  const times = move.touches.map((c, i) => {
    const at = t, next = move.touches[i + 1];
    const to = next ? next.at : [move.goal[0], 0];
    const dist = Math.hypot(to[0] - c.at[0], to[1] - c.at[1]);
    t += c.secs || Math.max(0.4, dist / (c.arc > 3 ? 17 : 20));
    return at;
  });
  const inAt = t, shot = times[times.length - 1];

  move.touches.forEach((c, i) => {
    const t0 = times[i], t1 = times[i + 1] ?? inAt, next = move.touches[i + 1];
    const a = [...c.at, c.h || 0], b = next ? [...next.at, next.h || 0] : [move.goal[0], 0, move.goal[1]];
    if (i === 0) ball.push({ t0: 0, t1: t0, a, b: a, apex: 0 });
    ball.push({ t0, t1, a, b, apex: c.arc || 0, curl: c.curl || 0 });
    if (c.by) {
      const p = person(c.by, c.team);
      if (!p.keys.length) p.keys.push([0, ...(c.from || [c.at[0], c.at[1] + 2])]);
      // Set off in time to get there, rather than drifting over from the last touch.
      const last = p.keys[p.keys.length - 1];
      const run = Math.hypot(c.at[0] - last[1], c.at[1] - last[2]) / 8;
      if (t0 - run > last[0] + 0.05) p.keys.push([t0 - run, last[1], last[2]]);
      p.keys.push([Math.max(t0, last[0] + 0.01), c.at[0], c.at[1] + (p.kind === "us" ? 0.5 : -0.4)]);
      p.strikes.push({ t: t0, how: c.how || "kick" });
    }
    if (c.say != null) beats.push({ t: i === 0 ? 0 : t0 - 0.15, say: c.say });
    const z = c.zoom || 0;
    cam.push([i === 0 ? 0 : t0, z, c.at[0] * 0.5 * Math.min(1, z * 1.5)]);
    // Stay wide while the first pass or a high ball sets off, so you see who played it.
    if (i === 0 || (c.arc || 0) > 3) cam.push([t0 + (t1 - t0) * 0.45, z, c.at[0] * 0.5 * Math.min(1, z * 1.5)]);
  });

  const net = [move.goal[0] * 1.02, -1.7, Math.min(move.goal[1], 1.7)], netAt = inAt + 0.14;
  ball.push({ t0: inAt, t1: netAt, a: [move.goal[0], 0, move.goal[1]], b: net, apex: 0 });
  ball.push({ t0: netAt, t1: netAt + 0.5, a: net, b: [net[0], -1.3, 0], apex: 0, drop: true });
  const actors = [...people.values()];
  (move.others || []).forEach(o => actors.push({ kind: o.team, name: "", keys: o.to ? [[0, ...o.at], [shot, ...o.to]] : [[0, ...o.at]] }));

  // `keeper`: where theirs has got back to for the finish, and the dive.
  const gk = move.keeper && actors.find(p => p.kind === "keeper");
  if (gk) {
    const { at, dive } = move.keeper, last = gk.keys[gk.keys.length - 1][0];
    gk.keys = gk.keys.filter(k => k[0] < shot);
    gk.keys.push([Math.max(shot, last > shot ? shot : last + 0.01), ...at], [inAt, at[0] + dive * 1.2, at[1]]);
    gk.dive = { t0: shot + 0.05, t1: inAt + 0.1, dir: Math.sign(dive), flat: true };
  }

  // Close on the finish, hold, then pull back to show the whole move.
  const tail = cam[cam.length - 1];
  cam.push([netAt + 1.1, tail[1], move.goal[0] * 0.4], [netAt + 2.2, 0, 0]);
  const reach = Math.max(...ball.flatMap(b => [b.a[1], b.b[1]]), ...actors.flatMap(a => a.keys.map(k => k[2])));
  return { ball, actors, beats, cam, shot, inAt, netAt, net, reach, end: netAt + 2.7 };
}
