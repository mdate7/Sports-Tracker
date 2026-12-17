// Garmin import: the card on the Me screen, the quiet sync when the app
// opens, and the note on an imported activity.
//
// The garmin-sync Edge Function does the work and holds the key. Garmin's
// personal key only covers its owner's own data, so one person is linked
// (garmin_links, added by hand); nobody else sees any of this.
//
// Imports start hidden from followers (matches.only_me), because Garmin's
// terms are for personal use and don't clearly cover showing the data to
// others. Each one can be shared from its own page.
//
// Loads after cardio.js, before script.js. Functions are prefixed `garmin`.

const GARMIN_SYNC_EVERY_MS = 3 * 3600 * 1000;
let garminLink = null;       // { import_from, last_synced_at, last_error } or null
let garminBusy = false;
let garminFrom = "year";     // the start picked on the card
let garminPreview = null;    // the last preview's counts, for garminFrom
let garminNote = "";         // what the last tap did

async function garminLoadLink() {
  const userId = await ensureSignedIn();
  if (!userId) return;
  const { data, error } = await supabaseClient.from("garmin_links").select("*").eq("user_id", userId).maybeSingle();
  // A missing table (migration not run) just means no Garmin card.
  if (error) console.error("Failed to load the Garmin link:", error);
  garminLink = data || null;
}

async function garminCall(body) {
  const { data, error } = await supabaseClient.functions.invoke("garmin-sync", { body });
  if (!error) return data;
  let message = "Couldn't reach the import. Try again in a bit.";
  try { message = (await error.context.json()).error || message; } catch (_) { /* no readable reason */ }
  throw new Error(message);
}

const garminAdded = (r) => Object.values(r?.added || {}).reduce((s, n) => s + n, 0);

// "12 runs, 3 rides and 1 swim", or "" for none.
function garminCounts(r) {
  const bits = Object.keys(CARDIO).filter(k => r.added?.[k])
    .map(k => `${r.added[k].toLocaleString("en-GB")} ${r.added[k] === 1 ? CARDIO[k].noun : CARDIO[k].plural}`);
  return bits.length > 1 ? `${bits.slice(0, -1).join(", ")} and ${bits[bits.length - 1]}` : bits[0] || "";
}

// After start-up: pull in anything new, at most every few hours. Nothing is
// shown unless something arrived.
async function garminAutoSync() {
  try {
    await garminLoadLink();
    if (!garminLink?.import_from || garminBusy) return;
    if (Date.now() - new Date(garminLink.last_synced_at || 0).getTime() < GARMIN_SYNC_EVERY_MS) return;
    garminBusy = true;
    const r = await garminCall({ action: "sync" });
    if (garminAdded(r)) await garminRefresh();
  } catch (err) {
    console.error("Garmin sync:", err); // the Me screen says what's wrong
  } finally {
    garminBusy = false;
  }
  await garminLoadLink();
}

// New activities are in: reload, and redraw the feed only if it's what's on
// screen, so it can't interrupt someone entering a result or reading a page.
async function garminRefresh() {
  matches = await loadMatchesFromSupabase();
  const idle = currentMode === "feed" && !navEntryScreenOpen() && !currentDetailMatchId && logSheet.hidden;
  if (!idle) return;
  const y = window.scrollY;
  renderView();
  window.scrollTo(0, y);
}

// --- The card on Me -----------------------------------------------------------------

const GARMIN_STARTS = [
  { id: "today", label: "From today", from: () => todayISODate() },
  { id: "year", label: "This year", from: () => `${todayISODate().slice(0, 4)}-01-01` },
  { id: "all", label: "Everything", from: () => "2000-01-01" }
];

function garminCardHtml() {
  if (!garminLink) return "";
  return `<div class="card" id="garmin-card">${garminCardBody()}</div>`;
}

function garminCardBody() {
  const l = garminLink;
  const p = (text) => `<p class="tiny" style="font:var(--t-body);color:var(--muted);margin:6px 0 0;">${text}</p>`;
  const note = `<p role="status" style="font:var(--t-body);margin:10px 0 0;" ${garminNote ? "" : "hidden"}>${escapeHtml(garminNote)}</p>`;
  const busy = garminBusy ? "disabled" : "";

  if (l.import_from) {
    const problem = {
      key: "Garmin didn't accept your key at the last try. Make a new one in Garmin Connect and save it in Supabase.",
      limit: "Garmin asked us to slow down at the last try. It'll try again later.",
      garmin: "Garmin didn't respond properly at the last try. It'll try again later."
    }[l.last_error];
    const last = l.last_synced_at ? new Date(l.last_synced_at) : null;
    const when = last ? `${friendlyDate(isoDate(last))}, ${last.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "never";
    return `
      <p class="label">Garmin</p>
      ${p("New runs, rides and swims come in when you open the app. Only you can see them unless you share one.")}
      ${p(`Last checked: ${escapeHtml(when)}.`)}
      ${problem && !garminNote ? `<p style="font:var(--t-body);margin:10px 0 0;">${problem}</p>` : ""}
      ${note}
      <button type="button" class="btn btn--ghost btn--sm" data-garmin="sync" style="margin-top:12px;" ${busy}>${garminBusy ? "Checking…" : "Check now"}</button>`;
  }

  const r = garminPreview;
  const n = garminAdded(r);
  const plural = (x, one, many) => `${x.toLocaleString("en-GB")} ${x === 1 ? one : many}`;
  const found = !r ? "" : `
    <p class="stat-value" style="margin:14px 0 0;">${n ? `${garminCounts(r)} to import` : "Nothing to import yet"}</p>
    ${r.linked ? p(`${plural(r.linked, "activity", "activities")} you've already logged by hand will be left as ${r.linked === 1 ? "it is" : "they are"}.`) : ""}
    ${r.others ? p(`${plural(r.others, "other activity", "other activities")} on Garmin left out (gym, golf, walks and so on).`) : ""}`;
  return `
    <p class="label">Garmin</p>
    ${p("Bring in your runs, rides and swims. Only you will see them unless you share one.")}
    <div class="rail" style="flex-wrap:wrap;margin-top:10px;" role="group" aria-label="Import from">
      ${GARMIN_STARTS.map(s => `<button type="button" class="chip" data-garmin-from="${s.id}" aria-pressed="${garminFrom === s.id}" ${busy}>${s.label}</button>`).join("")}
    </div>
    ${found}${note}
    <button type="button" class="btn${r ? "" : " btn--ghost"}" data-garmin="${r ? "start" : "preview"}" style="margin-top:12px;" ${busy}>
      ${garminBusy ? (r ? "Importing…" : "Looking…") : !r ? "See what's there" : n ? "Import" : "Turn on import"}</button>`;
}

function garminPaintCard() {
  const card = document.getElementById("garmin-card");
  if (card) card.innerHTML = garminCardBody();
}

// One permanent listener, so redraws of Me can't stack duplicates.
document.getElementById("match-list").addEventListener("click", async (event) => {
  const share = event.target.closest("[data-garmin-share]");
  if (share) { garminToggleShare(share); return; }
  if (!event.target.closest("#garmin-card") || garminBusy) return;
  const pick = event.target.closest("[data-garmin-from]");
  if (pick) {
    garminFrom = pick.dataset.garminFrom;
    garminPreview = null; // it was for a different start
    garminNote = "";
    garminPaintCard();
    return;
  }
  const action = event.target.closest("[data-garmin]")?.dataset.garmin;
  if (!action) return;
  garminBusy = true;
  garminNote = "";
  garminPaintCard();
  try {
    const from = GARMIN_STARTS.find(s => s.id === garminFrom).from();
    const r = await garminCall(action === "sync" ? { action } : { action, from });
    if (action === "preview") garminPreview = r;
    else {
      garminPreview = null;
      const n = garminAdded(r);
      garminNote = (n ? `Added ${garminCounts(r)}.` : action === "start" ? "Import is on." : "Nothing new.")
        + (r.failed ? ` ${r.failed} couldn't be read.` : "");
      if (n) await garminRefresh();
    }
  } catch (err) {
    garminNote = err.message;
  }
  await garminLoadLink();
  garminBusy = false;
  garminPaintCard();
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
