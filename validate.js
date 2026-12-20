// Field validation for the log forms. Loaded after auth.js.
//
// Each Save / Next button checks its fields against a rule before anything
// is saved. A field that's wrong gets a short message right under it (and
// aria-invalid for screen readers), the first one is scrolled to and
// focused, and the message clears as soon as it's edited. Rules are about
// what's impossible, not what's unusual: a 0–0 draw, a 0 rating left empty
// or a 120-shot round are all fine; a date next month, a rating of 47 or
// 300 goals are not.
//
// Rule fields: required, date (not in the future, not before 1950), int,
// min, max (with an optional maxMessage), overs (x.0–x.5), label (used in
// the message).

const VALIDATION_RULES = {
  date: { required: true, date: true, label: "Date" },
  rating: { int: true, min: 1, max: 10, label: "Rating" },
  // Football (generic form keys)
  goalsFor: { int: true, min: 0, max: 50, label: "Goals for" },
  goalsAgainst: { int: true, min: 0, max: 50, label: "Goals against" },
  goals: { int: true, min: 0, max: 20, label: "Your goals" },
  assists: { int: true, min: 0, max: 20, label: "Your assists" },
  minutesPlayed: { int: true, min: 0, max: 150, label: "Minutes played" },
  momVotes: { int: true, min: 0, max: 30, label: "MOM votes" },
  dodVotes: { int: true, min: 0, max: 30, label: "DOD votes" },
  // Cricket
  runsScored: { int: true, min: 0, max: 500, label: "Runs scored" },
  ballsFaced: { int: true, min: 0, max: 600, label: "Balls faced" },
  battingNumber: { int: true, min: 1, max: 11, label: "Batting number" },
  fours: { int: true, min: 0, max: 100, label: "Fours" },
  sixes: { int: true, min: 0, max: 100, label: "Sixes" },
  wicketsTaken: { int: true, min: 0, max: 10, label: "Wickets" },
  oversBowled: { min: 0, max: 50, overs: true, label: "Overs" },
  runsConceded: { int: true, min: 0, max: 400, label: "Runs conceded" },
  catches: { int: true, min: 0, max: 11, label: "Catches" },
  // Golf
  strokes: { int: true, min: 9, max: 250, label: "Total strokes" },
  par: { int: true, min: 27, max: 80, label: "Course par" },
  holesPlayed: { int: true, min: 1, max: 18, label: "Holes" },
  numHoles: { required: true, int: true, min: 1, max: 18, label: "Holes" },
  stablefordPoints: { int: true, min: 0, max: 80, label: "Stableford points" },
  holePar: { int: true, min: 3, max: 6, label: "Par" },
  si: { int: true, min: 1, max: 18, label: "SI" },
  putts: { int: true, min: 0, max: 10, label: "Putts" },
  // Gym
  weight: { min: 0, max: 1000, label: "Weight" },
  reps: { int: true, min: 0, max: 1000, label: "Reps" },
  rounds: { int: true, min: 1, max: 100, label: "Rounds" },
  distance: { min: 0, max: 500, label: "Distance" }
};

function isoToday() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// The message for one value, or "" if it's fine. Empty is fine unless required.
function validationMessage(raw, rule) {
  const v = String(raw ?? "").trim();
  const name = rule.label || "This";
  if (v === "") return rule.required ? `${name} is needed.` : "";
  if (rule.date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) return "That isn't a date.";
    if (v > isoToday()) return "That's in the future. Pick today or earlier.";
    if (v < "1950-01-01") return "That's a long time ago. Check the year.";
    return "";
  }
  // A text rule (just "required") has nothing more to check.
  const numeric = rule.int || rule.min !== undefined || rule.max !== undefined || rule.overs;
  if (!numeric) return "";
  const n = Number(v);
  if (!Number.isFinite(n)) return `${name} should be a number.`;
  if (rule.int && !Number.isInteger(n)) return rule.short ? "Whole numbers only." : `${name} should be a whole number.`;
  // Narrow boxes (par / SI / putts on the hole screen) get the range alone.
  if (rule.short && ((rule.min !== undefined && n < rule.min) || (rule.max !== undefined && n > rule.max))) {
    return rule.maxMessage && n > rule.max ? rule.maxMessage : `${rule.min} to ${rule.max}.`;
  }
  if (rule.min !== undefined && n < rule.min) return `${name} can't be below ${rule.min}.`;
  if (rule.max !== undefined && n > rule.max) return rule.maxMessage || `${name} can't be above ${rule.max}.`;
  // Overs: 4.3 is 4 overs and 3 balls, so the part after the point is 0–5.
  if (rule.overs && Math.round((n % 1) * 10) > 5) return "Overs go up to .5 (6 balls).";
  return "";
}

function showFieldError(input, message) {
  const holder = input.closest(".field, .gym-numbers") || input.parentElement;
  let el = holder.querySelector(`.field-error[data-for="${input.id || input.dataset.validateId}"]`);
  if (!message) {
    input.removeAttribute("aria-invalid");
    el?.remove();
    return;
  }
  if (!input.id && !input.dataset.validateId) input.dataset.validateId = `v${Math.random().toString(36).slice(2, 8)}`;
  const key = input.id || input.dataset.validateId;
  if (!el) {
    el = document.createElement("p");
    el.className = "field-error";
    el.dataset.for = key;
    el.id = `err-${key}`;
    el.setAttribute("role", "alert");
    holder.appendChild(el);
  }
  el.textContent = message;
  input.setAttribute("aria-invalid", "true");
  input.setAttribute("aria-describedby", el.id);
  // Clears as soon as it's changed, rather than waiting for the next Save.
  if (!input.dataset.validateWired) {
    input.dataset.validateWired = "1";
    input.addEventListener("input", () => showFieldError(input, ""));
  }
}

// checks: [{ el | id, rule (object or a VALIDATION_RULES key), label? }].
// Returns true when everything's fine; otherwise shows the messages and
// moves to the first problem.
function validateFields(checks) {
  let first = null;
  checks.forEach(c => {
    const el = c.el || document.getElementById(c.id);
    if (!el) return;
    const base = typeof c.rule === "string" ? VALIDATION_RULES[c.rule] : c.rule;
    const rule = c.label ? { ...base, label: c.label } : base;
    const msg = validationMessage(el.value, rule);
    showFieldError(el, msg);
    if (msg && !first) first = el;
  });
  if (first) {
    first.scrollIntoView({ block: "center", behavior: "smooth" });
    first.focus({ preventScroll: true });
  }
  return !first;
}

// A handicap box ("18", "+2"): empty is fine; otherwise -10 (+10) to 54.
function validateHandicapField(el) {
  if (!el) return true;
  const v = el.value.trim();
  const n = Number(v.replace(/^\+/, "-"));
  const msg = v === "" ? "" : !Number.isFinite(n) ? "Use a number, like 18, or +2 for a plus handicap."
    : n < -10 || n > 54 ? "Handicaps go from +10 to 54." : "";
  showFieldError(el, msg);
  if (msg) { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.focus({ preventScroll: true }); }
  return !msg;
}
