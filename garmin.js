// Garmin import: the card on the Me screen, and the note on an imported
// activity.
//
// The importing happens elsewhere: a script in the linked person's Google
// account (tools/garmin_google.gs) or on their Mac (tools/garmin_sync.py)
// reads Garmin and sends the list to the garmin-sync Edge Function, because
// Garmin refuses Supabase. The app can't tell which one it is. New activities are simply there
// the next time the app loads. Garmin's personal key only covers its owner's
// own data, so each linked person runs their own script (garmin_links, added
// by hand); nobody else sees any of this.
//
// Imports start hidden from followers (matches.only_me), because Garmin's
// terms are for personal use and don't clearly cover showing the data to
// others. Each one can be shared from its own page.
//
// Loads after cardio.js, before script.js. Functions are prefixed `garmin`.

let garminLink = null; // { import_from, last_synced_at, last_error } or null

async function garminLoadLink() {
  const userId = await ensureSignedIn();
  if (!userId) return;
  const { data, error } = await supabaseClient.from("garmin_links").select("*").eq("user_id", userId).maybeSingle();
  // A missing table (migration not run) just means no Garmin card.
  if (error) console.error("Failed to load the Garmin link:", error);
  garminLink = data || null;
  const slot = document.getElementById("garmin-slot"); // Me may already be open
  if (slot) slot.innerHTML = garminCardHtml();
}

// --- The card on Me -----------------------------------------------------------------

const GARMIN_QUIET_DAYS = 4; // a few missed checks are normal, days of them aren't

function garminCardHtml() {
  const l = garminLink;
  if (!l) return "";
  const p = (text, style = "color:var(--muted);") => `<p class="tiny" style="font:var(--t-body);margin:6px 0 0;${style}">${text}</p>`;
  if (!l.last_synced_at) {
    return `<div class="card" id="garmin-card">
      <p class="label">Garmin</p>
      ${p("Not set up yet. Set up the import to bring in your runs, rides and swims.")}
    </div>`;
  }
  const last = new Date(l.last_synced_at);
  const when = `${friendlyDate(isoDate(last))}, ${last.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  const quiet = Math.floor((Date.now() - last.getTime()) / 86400000);
  const problem = {
    key: "Garmin didn't accept your key. Make a new one in Garmin Connect, then put it in the import script.",
    limit: "Garmin asked us to slow down. It will try again later.",
    garmin: "Garmin had a problem at the last try. It will try again later."
  }[l.last_error] || (quiet >= GARMIN_QUIET_DAYS ? `There hasn't been a check for ${quiet} days. The import may have been turned off.` : "");
  return `<div class="card" id="garmin-card">
    <p class="label">Garmin</p>
    ${p(`New runs, rides${l.include_gym ? ", swims and gym sessions" : " and swims"} come in by themselves. Only you can see them unless you share one.`)}
    ${p(`Last checked: ${escapeHtml(when)}.`)}
    ${problem ? p(problem, "color:var(--text);margin-top:10px;") : ""}
  </div>`;
}

// One permanent listener, so redraws can't stack duplicates.
document.getElementById("match-list").addEventListener("click", (event) => {
  const share = event.target.closest("[data-garmin-share]");
  if (share) garminToggleShare(share);
});

// --- On an imported activity's page -------------------------------------------------------

function garminDetailHtml(match) {
  if (match.source !== "garmin") return "";
  return `
    <div class="garmin-note">
      <p>From Garmin · ${match.onlyMe ? "Only you can see this" : "Followers can see this"}</p>
      <button type="button" class="team-link team-link--small" data-garmin-share="${match.id}">${match.onlyMe ? "Share with followers" : "Hide from followers"}</button>
    </div>`;
}

async function garminToggleShare(button) {
  const match = matches.find(m => m.id === button.dataset.garminShare);
  if (!match || button.disabled) return;
  button.disabled = true;
  const onlyMe = !match.onlyMe;
  const { data, error } = await supabaseClient.from("matches").update({ only_me: onlyMe }).eq("id", match.id).select("id");
  if (error || !data?.length) {
    console.error("Failed to change who can see it:", error || "no row matched");
    alert("Couldn't change that just now. Try again.");
    button.disabled = false;
    return;
  }
  match.onlyMe = onlyMe;
  button.closest(".garmin-note").outerHTML = garminDetailHtml(match);
}
