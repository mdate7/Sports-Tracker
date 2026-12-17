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
