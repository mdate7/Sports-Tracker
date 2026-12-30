// The sports the app knows, in one place, and everyone's favourites.
//
// Loads first, so every other file can use SPORTS and sportNames. A new
// sport starts with a line here: the pickers, the filters and the Log panel
// are all drawn from it.
//
// Favourites: up to four sports each, saved on the profile
// (profiles.sports_tracked, in the order they were picked). They're the
// filters you see on the feed and calendar; the rest wait behind "More".

const SPORTS = [
  { id: "football", name: "Football", icon: "⚽" },
  { id: "golf", name: "Golf", icon: "⛳" },
  { id: "gym", name: "Gym", icon: "🏋️" },
  { id: "cricket", name: "Cricket", icon: "🏏" },
  { id: "squash", name: "Squash", icon: "🎾" },
  { id: "run", name: "Run", icon: "🏃" },
  { id: "ride", name: "Ride", icon: "🚴" },
  { id: "swim", name: "Swim", icon: "🏊" }
];
const sportNames = Object.fromEntries(SPORTS.map(s => [s.id, s.name]));

// --- Activity icons ---------------------------------------------------------------

// One icon per kind of activity, shared by the feed cards and the calendar.
// Bold and simple because the calendar draws them about 16px wide. Gym has
// one for each kind of session; golf practice has its own too.
const ACTIVITY_ICONS = {
  football: '<circle cx="12" cy="12" r="9.500"/><path d="M12 7.500l4.300 3.100-1.600 5h-5.400l-1.600-5z" fill="currentColor"/><path d="M12 7.500v-5M16.300 10.600l4.700-1.600M14.700 15.600l2.900 4M9.300 15.600l-2.900 4M7.700 10.600L3 9"/>',
  golf: '<path d="M8 21V3"/><path d="M8 3l10 4.500L8 12z" fill="currentColor"/><path d="M4 21h12"/>',
  // A ball on a tee.
  practice: '<circle cx="12" cy="10" r="5" fill="currentColor"/><path d="M8 17h8M12 17v5"/>',
  cricket: '<path d="M19.500 3.500l-4 4"/><path d="M13 6.500l4.500 4.500-8.500 8.500a2 2 0 0 1-2.800 0L4.500 17.800a2 2 0 0 1 0-2.800z" fill="currentColor"/><circle cx="19" cy="18.500" r="1.800" fill="currentColor"/>',
  squash: '<ellipse cx="9.500" cy="8.500" rx="5.500" ry="6.500" transform="rotate(-40 9.500 8.500)"/><path d="M13.800 13.500L20.500 21"/><circle cx="19.500" cy="7" r="1.700" fill="currentColor"/>',
  run: '<circle cx="15" cy="3.800" r="2" fill="currentColor"/><path d="M6.500 10.500L10 7.500l4 1.200-2.500 5.300 3.500 3-.5 5M11.500 14L9.500 17.500 4.500 18M14 8.700l2 3.300h3.500"/>',
  ride: '<circle cx="5.500" cy="16" r="4"/><circle cx="18.500" cy="16" r="4"/><path d="M5.500 16l4-7.500h6l3 7.500M9.500 8.500l3 7.500 3-7.500M7.500 8.500h3.500M15.500 8.500L14.500 5H17"/>',
  swim: '<circle cx="18" cy="8" r="2" fill="currentColor"/><path d="M5 13l5-4.500L7.500 6 12 4.500M10 8.500l5 4.500"/><path d="M2.500 18.500c1.600 1.600 3.200 1.600 4.800 0s3.200-1.600 4.800 0 3.200 1.600 4.800 0 3.200-1.600 4.600 0"/>',
  gym: '<path d="M7 6v12M17 6v12M3 9.500v5M21 9.500v5M7 12h10"/>',
  hiit: '<path d="M13.500 2.500L5 13.500h6l-1 8 9-11.500h-6z" fill="currentColor"/>',
  // Classes: a Pilates "hundred", on a mat.
  class: '<circle cx="4.500" cy="13" r="2" fill="currentColor"/><path d="M8.500 15.500l5 2L21 7M9 13l6-1.500M3 21.500h18"/>',
  cardio: '<path d="M12 20.500C6 16 3 12.500 3 8.800A4.600 4.600 0 0 1 12 7a4.600 4.600 0 0 1 9 1.800c0 3.700-3 7.200-9 11.700z" fill="currentColor"/>',
  // A six-pack.
  core: '<path d="M2.500 3c2 4.500 2.500 6 2.500 9.500S4.500 18 4 21.500M21.500 3c-2 4.500-2.500 6-2.500 9.500s.500 5.500 1 9"/><g fill="currentColor" stroke="none"><rect x="7.400" y="3.500" width="4" height="4.600" rx="1.500"/><rect x="12.600" y="3.500" width="4" height="4.600" rx="1.500"/><rect x="7.400" y="9.500" width="4" height="4.600" rx="1.500"/><rect x="12.600" y="9.500" width="4" height="4.600" rx="1.500"/><rect x="7.400" y="15.500" width="4" height="4.600" rx="1.500"/><rect x="12.600" y="15.500" width="4" height="4.600" rx="1.500"/></g>',
  stretch: '<circle cx="12" cy="4" r="2" fill="currentColor"/><path d="M12 8.500V14M4 6.500l8 3 8-3M12 14l-6 7M12 14l6 7"/>'
};

// Which icon an activity gets. A team game has only a sport.
function activityIconKey(match) {
  if (match.golfKind === "practice") return "practice";
  if (match.sport !== "gym") return match.sport;
  if (gymQuickOnly(match.sets)) return match.sets[0].block.kind;
  return ["hiit", "class", "cardio"].includes(match.type) ? match.type : "gym";
}

function activityIconSvg(key, size, stroke = 2.3) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ACTIVITY_ICONS[key] || ACTIVITY_ICONS.gym}</svg>`;
}

const MAX_FAVOURITES = 4;

// Nothing picked, or more than four picked before there was a limit: the
// ones logged most, so the filters are useful before anyone visits settings.
function favouriteSports() {
  const picked = (userProfile?.sports_tracked || []).filter(id => sportNames[id]);
  if (picked.length && picked.length <= MAX_FAVOURITES) return picked;
  const logged = (id) => matches.filter(m => m.sport === id).length;
  return (picked.length ? picked : SPORTS.map(s => s.id))
    .sort((a, b) => logged(b) - logged(a))
    .slice(0, MAX_FAVOURITES);
}

// Draws the favourites picker into `box` and returns a function giving the
// current choice. `note` is where it says you're at the limit.
function mountSportPicker(box, note, initial = []) {
  let picked = [...initial];
  box.innerHTML = SPORTS.map(s =>
    `<button type="button" class="chip" data-sport-option="${s.id}" data-sport="${s.id}" aria-pressed="${picked.includes(s.id)}">${s.icon} ${s.name}</button>`).join("");
  // onclick, not addEventListener: mounting again replaces it.
  box.onclick = (event) => {
    const chip = event.target.closest("[data-sport-option]");
    if (!chip) return;
    const id = chip.dataset.sportOption;
    note.textContent = "";
    if (picked.includes(id)) picked = picked.filter(x => x !== id);
    else if (picked.length >= MAX_FAVOURITES) {
      note.textContent = `You can have ${MAX_FAVOURITES} favourites. Take one off first.`;
      return;
    } else picked.push(id);
    chip.setAttribute("aria-pressed", String(picked.includes(id)));
  };
  return () => [...picked];
}

// --- The filter rail ------------------------------------------------------------

let railMoreOpen = false;

// "All", your favourites, then "More" for the rest. A sport that isn't a
// favourite but is the current filter (picked from More, or just logged)
// shows first, so it's always clear what you're looking at.
function paintSportRail(current) {
  const favourites = favouriteSports();
  const others = SPORTS.map(s => s.id).filter(id => !favourites.includes(id));
  const chip = (id) => `<button type="button" class="chip" data-sport-filter="${id}" data-sport="${id}" aria-pressed="${id === current}">${sportNames[id]}</button>`;
  const visitor = !railMoreOpen && others.includes(current) ? [current] : [];
  document.querySelector('[data-sport-filter="all"]').setAttribute("aria-pressed", String(current === "all"));
  document.getElementById("rail-sports").innerHTML =
    [...visitor, ...favourites, ...(railMoreOpen ? others : [])].map(chip).join("")
    + (others.length ? `<button type="button" class="chip rail-more" data-rail-more aria-expanded="${railMoreOpen}">${railMoreOpen ? "Less" : "More"}</button>` : "");
}
