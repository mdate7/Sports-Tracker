// Training plan templates, as data: phases, and the sessions of each week.
// Loads before plans.js, which turns one into a plan's rows.
//
// A template's build(weeks) returns:
//   phases   [{ name, note, weeks }], adding up to `weeks`
//   series   [{ name, type, optional, at(week) }], where at() gives that
//            week's { detail, optional? }, or null to leave the week out.
// Types are the ones in GOALS_TYPES (goals.js). The last week is always the
// week of the event.

// Splits the weeks over phases by share, easing off for the last one or two.
function planPhases(weeks, shares, ease) {
  const last = weeks >= 8 ? 2 : 1;
  const rest = Math.max(0, weeks - last);
  let left = rest;
  const phases = shares.map((s, i) => {
    const n = i === shares.length - 1 ? left : Math.min(left, Math.round(rest * s.share));
    left -= n;
    return { name: s.name, note: s.note, weeks: n };
  });
  return [...phases, { ...ease, weeks: Math.min(last, weeks) }];
}

// Which phase a week is in, and how far into it (from 0). Empty phases are
// kept so a template can go by the phase's number.
function planPhaseAt(phases, week) {
  let from = 1;
  for (let i = 0; i < phases.length; i++) {
    if (week < from + phases[i].weeks) return { i, n: week - from, from };
    from += phases[i].weeks;
  }
  return { i: phases.length - 1, n: 0, from };
}

const planSteps = (list, n) => list[Math.min(n, list.length - 1)];

const PLAN_TEMPLATES = [
  {
    id: "hyrox", name: "Hyrox", sub: "3 sessions a week and an optional run",
    build(weeks) {
      const phases = planPhases(weeks, [
        { name: "Build a base", note: "Steady running, learning the stations", share: 0.36 },
        { name: "Get stronger", note: "Heavier sleds and legs, longer intervals", share: 0.28 },
        { name: "Run on tired legs", note: "Running straight after stations", share: 0.36 }
      ], { name: "Ease off", note: "Less training, then the event" });
      const by = (fn) => (week) => (week === weeks ? null : { detail: fn(planPhaseAt(phases, week), week) });
      return {
        phases,
        series: [
          { name: "Strength", type: "gym", at: by(({ i }) => [
            "Squats, deadlifts, lunges and carries. Keep it light and get the movements right.",
            "Squats, deadlifts and sled work, heavier than before. 4 or 5 sets of 5 to 8.",
            "Squats and deadlifts, 3 heavy sets each. Finish with 10 minutes of lunges and carries.",
            "The same exercises, half the sets, nothing heavy."][i]) },
          { name: "Hyrox stations", type: "gym", at: by(({ i }) => [
            "SkiErg, sled push, sled pull, rowing and wall balls. Light weights, 3 short sets of each.",
            "All eight stations, 2 or 3 sets of each, building towards race weight.",
            "Run 1 km, then one station. Repeat 4 to 6 times with a different station each time.",
            "One light set at each station. Stop while it still feels easy."][i]) },
          { name: "Interval run", type: "run", at: by(({ i, n }) => [
            `${planSteps([4, 4, 5, 5, 5], n)} × 1 km, faster than easy, with 90 seconds of walking between.`,
            `${planSteps([5, 5, 6, 6], n)} × 1 km at the pace you want on the day, 90 seconds between.`,
            `${planSteps([5, 5, 6, 6, 7], n)} × 1 km at race pace, with 10 lunges or burpees before each one.`,
            "3 × 1 km at race pace, with a full rest between."][i]) },
          { name: "Easy run", type: "run", optional: true, at: by(({ i }, week) =>
            `${i === 3 ? 25 : Math.min(50, 30 + 5 * Math.floor((week - 1) / 3))} min, slow enough to talk.`) },
          { name: "Loosen up", type: "run", at: (week) => (week === weeks ? { detail: "20 min easy with four quick 20-second bursts, two or three days before." } : null) }
        ]
      };
    }
  },
  {
    id: "10k", name: "10 km run", sub: "3 runs a week",
    build(weeks) {
      const phases = planPhases(weeks, [
        { name: "Build a base", note: "Getting used to three runs a week", share: 0.45 },
        { name: "Get faster", note: "Longer intervals and a longer long run", share: 0.55 }
      ], { name: "Ease off", note: "Shorter runs, then the event" });
      const by = (fn) => (week) => (week === weeks ? null : { detail: fn(planPhaseAt(phases, week), week) });
      return {
        phases,
        series: [
          { name: "Intervals", type: "run", at: by(({ i, n }) => [
            `${planSteps([6, 6, 8, 8, 10], n)} × 400 m, quick but even, with 90 seconds between.`,
            `${planSteps([4, 4, 5, 5, 6], n)} × 1 km at your target pace, 2 minutes between.`,
            "3 × 1 km at your target pace, with a full rest between."][i]) },
          { name: "Easy run", type: "run", at: by(({ i }) => `${[30, 40, 25][i]} min, slow enough to talk.`) },
          { name: "Long run", type: "run", at: by(({ i }, week) => (i === 2 ? "6 km, easy." : `${Math.min(12, 5 + Math.floor((week - 1) * 0.75))} km, easy.`)) },
          { name: "Loosen up", type: "run", at: (week) => (week === weeks ? { detail: "20 min easy with four quick 20-second bursts, two or three days before." } : null) }
        ]
      };
    }
  }
];
