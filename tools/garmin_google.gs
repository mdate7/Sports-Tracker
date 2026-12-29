/**
 * Brings your runs, rides and swims from Garmin Connect into The Clubhouse,
 * from your own Google account, so no computer needs to be awake.
 *
 * Everyone runs their own copy, in their own Google account, with their own
 * Garmin key. Never put someone else's key in yours: Garmin doesn't allow it,
 * and their runs would be saved as yours.
 *
 * Why Google: Garmin has refused tokens to most cloud servers, Supabase
 * included, since 4 Dec 2026, but has still answered Google. Garmin hasn't
 * said why, so this may stop working one day. (Mihir's fallback is the Mac:
 * python3 tools/garmin_sync.py setup.)
 *
 * Only the basics are sent on (type, name, date, distance, time, climb, heart
 * rate). No GPS or location. The Garmin key stays in this project's settings:
 * never paste it into this file, and don't share the project with anyone.
 *
 * SETTING UP (script.google.com, easiest on a laptop)
 *   1. Sign up at myclubhouse.org, if you haven't.
 *   2. Make your Garmin key: Garmin Connect on the web > Settings > Personal
 *      API Key.
 *   3. New Apps Script project. Replace what's in Code.gs with this file, and
 *      save.
 *   4. Project Settings > Script Properties. Add GARMIN_KEY, with your Garmin
 *      key as the value.
 *   5. Run testGarmin. Allow the access it asks for. Stop here if Garmin
 *      refuses. It ends by giving you a link code.
 *   6. Send Mihir the link code and the email you use for The Clubhouse. The
 *      code is safe to send. Your Garmin key and UPLOAD_TOKEN aren't: keep
 *      those to yourself. (He runs supabase/scripts/garmin_link_person.sql.)
 *   7. Once he's linked you, run preview, and check the counts look right.
 *   8. Run turnOn. It imports, then checks every 3 hours.
 *
 * Mihir's own copy is older and uses the Supabase secret GARMIN_UPLOAD_TOKEN
 * instead of a link code. It carries on working as it is.
 *
 * Gym sessions (strength, HIIT, Pilates, cardio) can come in too: ask Mihir to
 * turn them on. There's nothing to change here.
 *
 * To stop, run turnOff. Google emails you if the checks start failing.
 */

const GARMIN = "https://personal.connectapi.garmin.com";
const CLUBHOUSE = "https://saaiukdzwllatqtdqqhf.supabase.co/functions/v1/garmin-sync";
const EVERY_HOURS = 3;
const OVERLAP_DAYS = 7; // a watch can sync days after the run
const PAGE = 100;
const MAX_REQUESTS = 100;
const BATCH = 250;
// All that's ever sent on. Anything else Garmin returns is dropped here.
const FIELDS = ["activityId", "activityName", "startTimeLocal", "distance", "duration", "averageSpeed", "elevationGain", "averageHR"];

// --- Run these from the menu at the top ------------------------------------------

/** Will Garmin talk to Google? Imports nothing. */
function testGarmin() {
  const props = PropertiesService.getScriptProperties();
  // A token kept from earlier would make this pass without asking Garmin.
  CacheService.getScriptCache().remove("garmin-token");
  const token = garminToken_();
  console.log("Garmin accepted the key from Google.");
  const page = garminPage_(token, 0, today_().slice(0, 4) + "-01-01");
  console.log("Reading works too: " + (page.length ? "it sent back a list of activities." : "no activities yet this year."));
  if (!props.getProperty("UPLOAD_TOKEN")) {
    props.setProperty("UPLOAD_TOKEN", newToken_());
  }
  console.log("Your link code: " + linkCode_(props.getProperty("UPLOAD_TOKEN")));
  console.log("Next: send that code to Mihir, with the email you use for The Clubhouse. Once he's linked you, run preview.");
}

/** Counts what would come in. Saves nothing. */
function preview() {
  const since = startDate_(clubhouse_({ action: "status" }));
  const seen = send_("preview", since, garminActivities_(since));
  console.log("From " + since + ", to import: " + (inWords_(seen.added) || "nothing new") + ".");
  if (seen.linked) console.log("Left as they are, because you've logged them by hand: " + seen.linked + ".");
  if (seen.already) console.log("Already dealt with: " + seen.already + ".");
  if (seen.others) console.log("Left out (golf, walks and so on, and gym unless it's turned on for you): " + seen.others + ".");
  console.log("If that looks right, run turnOn.");
}

/** Imports, then checks every few hours. Safe to run again. */
function turnOn() {
  const since = startDate_(clubhouse_({ action: "status" }));
  const done = send_("import", since, garminActivities_(since));
  removeTriggers_();
  ScriptApp.newTrigger("sync").timeBased().everyHours(EVERY_HOURS).create();
  console.log("Done. Added " + (inWords_(done.added) || "nothing new") + ".");
  if (done.failed) console.log(done.failed + " couldn't be saved.");
  console.log("Only you can see them in the app. Google will check every " + EVERY_HOURS + " hours.");
}

function turnOff() {
  removeTriggers_();
  console.log("Turned off. Imported activities stay in the app.");
}

/** What the schedule runs. Run it yourself to check now. */
function sync() {
  try {
    const state = clubhouse_({ action: "status" });
    let since = startDate_(state);
    if (state.last_synced_at) {
      const recent = new Date(Date.parse(state.last_synced_at) - OVERLAP_DAYS * 86400000).toISOString().slice(0, 10);
      if (recent > since) since = recent;
    }
    const result = send_("import", since, garminActivities_(since));
    const added = inWords_(result.added);
    console.log(added ? "Added " + added + "." : "Nothing new.");
  } catch (err) {
    // The app's card on Me shows this. Then fail, so Google emails about it.
    if (err.code) {
      try {
        clubhouse_({ action: "problem", code: err.code });
      } catch (ignored) {
        // The first problem is the one worth reporting.
      }
    }
    throw err;
  }
}

// --- Garmin -----------------------------------------------------------------------
// A name ending in _ keeps a function out of the Run menu.

function problem_(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function garminProblem_(status, doing) {
  if (status === 401 || status === 403) return problem_("Garmin didn't accept the key while " + doing + " (" + status + "). It may be mistyped, expired or deleted.", "key");
  if (status === 429) return problem_("Garmin is asking us to slow down. Try again later.", "limit");
  return problem_("Garmin sent back an error while " + doing + " (" + status + "). If this is a 500 every time, Garmin may have started refusing Google too: tell Mihir.", "garmin");
}

function garminToken_() {
  // Garmin limits how often a token can be asked for, and doesn't say how
  // often. One lasts about a day, so keep it for up to 6 hours (the longest
  // Google allows).
  const cache = CacheService.getScriptCache();
  const kept = cache.get("garmin-token");
  if (kept) return kept;

  let key = (PropertiesService.getScriptProperties().getProperty("GARMIN_KEY") || "").trim().replace(/^["']|["']$/g, "");
  key = key.replace(/^apikey\s+/i, "");
  if (!key) throw problem_("Add your Garmin key first: Project Settings > Script Properties > GARMIN_KEY.", "key");
  const response = UrlFetchApp.fetch(GARMIN + "/personalapitoken-service/personal-api/personal-api-key/token", {
    method: "post",
    payload: "",
    headers: { Authorization: "ApiKey " + key, Accept: "*/*" },
    followRedirects: false,
    muteHttpExceptions: true
  });
  const token = response.getContentText().trim().replace(/^"|"$/g, "");
  if (response.getResponseCode() !== 200 || !token) throw garminProblem_(response.getResponseCode(), "signing in");
  cache.put("garmin-token", token, 21600);
  return token;
}

function garminPage_(token, start, since) {
  const response = UrlFetchApp.fetch(GARMIN + "/activitylist-service/activities/search/activities?start=" + start + "&limit=" + PAGE + "&startDate=" + since, {
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    followRedirects: false,
    muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  if (status !== 200 && status !== 204) {
    // Don't hold on to a token Garmin has turned down: the next try gets a new one.
    if (status === 401 || status === 403) CacheService.getScriptCache().remove("garmin-token");
    throw garminProblem_(status, "reading activities");
  }
  const text = response.getContentText().trim();
  let page = null;
  try {
    page = text ? JSON.parse(text) : [];
  } catch (err) {
    // Falls through to the message below.
  }
  if (!Array.isArray(page)) throw problem_("Garmin's answer wasn't a list of activities.", "garmin");
  return page;
}

function garminActivities_(since) {
  const kept = CacheService.getScriptCache().get("garmin-token");
  try {
    return readAll_(garminToken_(), since);
  } catch (err) {
    // A kept token may simply have run out. Try once with a new one.
    if (!kept || err.code !== "key") throw err;
    return readAll_(garminToken_(), since);
  }
}

function readAll_(token, since) {
  const found = [];
  // Ask from where the last page ended until there's nothing more, which
  // works whatever page size Garmin allows.
  for (let i = 0; i < MAX_REQUESTS; i++) {
    const page = garminPage_(token, found.length, since);
    if (!page.length) return found;
    page.forEach(a => found.push(trim_(a)));
    Utilities.sleep(300);
  }
  // Better to stop than to quietly miss some.
  throw problem_("That's more than " + found.length + " activities. Start from a later date.", "garmin");
}

function trim_(activity) {
  const out = {};
  FIELDS.forEach(k => { out[k] = activity[k] === undefined ? null : activity[k]; });
  out.activityType = { typeKey: (activity.activityType || {}).typeKey || null };
  return out;
}

// --- The Clubhouse --------------------------------------------------------------------

function clubhouse_(body) {
  const token = PropertiesService.getScriptProperties().getProperty("UPLOAD_TOKEN");
  if (!token) throw problem_("Run testGarmin first.");
  const response = UrlFetchApp.fetch(CLUBHOUSE, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(body),
    headers: { "x-garmin-upload": token },
    followRedirects: false,
    muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  if (status === 200) return JSON.parse(response.getContentText());
  if (status === 404) throw problem_("The garmin-sync function isn't deployed yet.");
  if (status === 401) throw problem_("The Clubhouse didn't accept this script. Mihir may not have linked you yet, or your link code has changed: run testGarmin and send him the code. (For Mihir: if this copy uses the Supabase secret GARMIN_UPLOAD_TOKEN, check it matches UPLOAD_TOKEN here, as setting up the Mac replaces it, and that garmin-sync was deployed with --no-verify-jwt.)");
  let reason = "";
  try {
    reason = JSON.parse(response.getContentText()).error || "";
  } catch (err) {
    // Not JSON, so there's only the status to go on.
  }
  throw problem_("The Clubhouse sent back an error (" + status + "). " + reason);
}

function send_(action, since, activities) {
  const total = { added: {}, linked: 0, already: 0, failed: 0, others: 0 };
  // At least one batch even when it's empty: the last one records the sync.
  for (let i = 0; i < Math.max(activities.length, 1); i += BATCH) {
    const result = clubhouse_({ action: action, from: since, activities: activities.slice(i, i + BATCH), last: i + BATCH >= activities.length });
    Object.keys(result.added || {}).forEach(sport => { total.added[sport] = (total.added[sport] || 0) + result.added[sport]; });
    ["linked", "already", "failed", "others"].forEach(k => { total[k] += result[k] || 0; });
  }
  return total;
}

// --- Bits and pieces --------------------------------------------------------------------

/**
 * Where to import from. Once there's been an import the app remembers. Before
 * that it's the start of this year, or a Script Property IMPORT_FROM.
 */
function startDate_(state) {
  if (state.import_from) return state.import_from;
  const chosen = (PropertiesService.getScriptProperties().getProperty("IMPORT_FROM") || "").trim();
  if (chosen && !/^\d{4}-\d{2}-\d{2}$/.test(chosen)) throw problem_("IMPORT_FROM should look like 2026-01-31.");
  return chosen || today_().slice(0, 4) + "-01-01";
}

function today_() {
  return Utilities.formatDate(new Date(), "Europe/London", "yyyy-MM-dd");
}

function newToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ""); // 64 characters
}

// The token's SHA-256: enough for the app to recognise it, but no use for
// uploading, so it can be sent in a message.
function linkCode_(token) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token, Utilities.Charset.UTF_8)
    .map(b => ("0" + (b & 0xff).toString(16)).slice(-2)).join("");
}

function removeTriggers_() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "sync").forEach(t => ScriptApp.deleteTrigger(t));
}

function inWords_(added) {
  const bits = [["run", "run", "runs"], ["ride", "ride", "rides"], ["swim", "swim", "swims"], ["gym", "gym session", "gym sessions"]]
    .filter(n => added[n[0]])
    .map(n => added[n[0]] + " " + (added[n[0]] === 1 ? n[1] : n[2]));
  return bits.length > 1 ? bits.slice(0, -1).join(", ") + " and " + bits[bits.length - 1] : bits.join("");
}
