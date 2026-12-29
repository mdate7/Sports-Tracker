// Takes in Garmin activities sent by tools/garmin_google.gs (Google) or
// tools/garmin_sync.py (Mac), and saves the runs, rides and swims, and gym
// sessions for anyone with garmin_links.include_gym. "The Mac"
// below means whichever of the two is set up.
//
// Garmin refuses to issue tokens to cloud servers (since 4 Dec 2026), so the
// linked person's Mac reads Garmin and posts the list here. Garmin keys never
// come here: each person runs their own script with their own key.
//
// The Mac isn't signed in as anyone: it sends a random token, made by its
// set-up. So this function must be deployed with --no-verify-jwt (see
// config.toml) and checks that itself. The token also says who it is: its hash
// is in that person's garmin_links row, or it's the secret GARMIN_UPLOAD_TOKEN,
// for the one row without a hash. All a token can do is add activities for its
// own person.
//
// POST { action: "status" }                          → { import_from, last_synced_at }
// POST { action: "preview", from, activities }       → what would be added. Saves nothing.
// POST { action: "import", from, activities, last }  → saves them. `last` marks the final
//                                                      batch, when the sync counts as done.
// POST { action: "problem", code }                   → shown on the Me screen.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { mapActivity } from "./map.ts";

const UPLOAD_TOKEN = (Deno.env.get("GARMIN_UPLOAD_TOKEN") ?? "").trim();
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const MAX_BATCH = 500;

// No CORS headers: nothing in a browser should be calling this.
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");

// Whose script is this? Undefined if the token is no good, null if it's the
// secret but nobody is linked to it. Only hashes are compared, so how long it
// takes says nothing about the token.
async function linkFor(given: string) {
  if (given.length < 32) return undefined;
  const hash = await sha256(given);
  const own = await admin.from("garmin_links").select("*").eq("token_hash", hash).maybeSingle();
  if (own.error) throw own.error;
  if (own.data) return own.data;
  // Never open up just because the secret hasn't been set.
  if (UPLOAD_TOKEN.length < 32 || hash !== (await sha256(UPLOAD_TOKEN))) return undefined;
  const shared = await admin.from("garmin_links").select("*").is("token_hash", null).maybeSingle();
  if (shared.error) throw shared.error;
  return shared.data;
}

Deno.serve(async (req) => {
  try {
    if (req.method !== "POST") return json({ error: "POST only" }, 405);
    const link = await linkFor((req.headers.get("x-garmin-upload") ?? "").trim());
    if (link === undefined) return json({ error: "Unauthorized" }, 401);
    if (!link) return json({ error: "No account is linked. Run the garmin_links SQL first." }, 409);
    const update = async (fields: Record<string, unknown>) => {
      const { error } = await admin.from("garmin_links").update(fields).eq("user_id", link.user_id);
      if (error) throw error;
    };

    const { action, from, activities, last, code } = await req.json();
    if (action === "status") return json({ import_from: link.import_from, last_synced_at: link.last_synced_at });
    if (action === "problem") {
      await update({ last_error: ["key", "limit", "garmin"].includes(code) ? code : "garmin" });
      return json({ ok: true });
    }
    if (action !== "preview" && action !== "import") return json({ error: "Unknown action" }, 400);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from)) || Number.isNaN(Date.parse(from))) return json({ error: "Bad start date" }, 400);
    if (!Array.isArray(activities) || activities.length > MAX_BATCH) return json({ error: `Send up to ${MAX_BATCH} activities` }, 400);

    const items: any[] = [];
    let others = 0;
    for (const a of activities) {
      const item = mapActivity(a, !!link.include_gym);
      if (!item) others++;
      else if (item.date >= from) items.push(item);
    }
    const { data: result, error } = await admin.rpc("import_garmin_activities", { person: link.user_id, items, dry_run: action === "preview" });
    if (error) throw error;
    if (action === "import" && last) {
      await update({ import_from: link.import_from ?? from, last_synced_at: new Date().toISOString(), last_error: null });
    }
    return json({ ...result, others });
  } catch (err) {
    console.error("garmin-sync:", err);
    return json({ error: "Something went wrong saving the activities" }, 500);
  }
});
