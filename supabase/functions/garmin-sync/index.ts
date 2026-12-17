// Imports the linked person's runs, rides and swims from Garmin Connect.
//
// Uses Garmin's Personal API: the key (Supabase secret
// GARMIN_PERSONAL_API_KEY) is swapped for a 24-hour token, then activities
// are read page by page. The key only reads its owner's data, so only the
// person in garmin_links can call this.
//
// POST { action: "preview", from }  → what an import since `from` would add. Saves nothing.
// POST { action: "start", from }    → remembers `from` and imports everything since.
// POST { action: "sync" }           → imports anything new.
// Each answers { added: { run, ride, swim }, linked, already, failed, others }.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { mapActivity } from "./map.ts";

// Forgiving about how it was pasted: quotes, or the "ApiKey " from Garmin's example.
const GARMIN_KEY = (Deno.env.get("GARMIN_PERSONAL_API_KEY") ?? "").trim().replace(/^["']|["']$/g, "").replace(/^ApiKey\s+/i, "").trim();
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GARMIN = "https://personal.connectapi.garmin.com";

const PAGE = 100;
const MAX_REQUESTS = 100;
// Look back a week each time: a watch can sync days after the run.
const OVERLAP_DAYS = 7;

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://myclubhouse.org",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "content-type": "application/json" } });

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

// code is stored in garmin_links.last_error and shown on the Me screen. The
// step and status are in the message so a screenshot says what went wrong.
const garminError = (status: number, step: string) =>
  status === 401 || status === 403 ? { code: "key", message: `Garmin didn't accept the key (${step}, ${status}). It may have expired or been deleted.` }
  : status === 429 ? { code: "limit", message: "Garmin is asking us to slow down. Try again later." }
  : { code: "garmin", message: `Garmin sent back an error (${step}, ${status}). Try again later.` };

// One more go after a server hiccup, so a single bad moment isn't a failure.
async function garminFetch(path: string, init: RequestInit) {
  const res = await fetch(`${GARMIN}${path}`, init);
  if (res.status < 500) return res;
  await res.body?.cancel();
  await new Promise((r) => setTimeout(r, 1000));
  return fetch(`${GARMIN}${path}`, init);
}

async function garminToken() {
  if (!GARMIN_KEY) throw { code: "key", message: "There's no Garmin key saved yet." };
  const res = await garminFetch("/personalapitoken-service/personal-api/personal-api-key/token", {
    method: "POST",
    headers: { Authorization: `ApiKey ${GARMIN_KEY}`, Accept: "*/*" },
  });
  const body = (await res.text()).trim();
  if (!res.ok) {
    // The body is Garmin's reason. It never contains the key.
    console.error("Garmin token request failed:", res.status, body.slice(0, 300));
    throw garminError(res.status, "signing in");
  }
  // Normally the bare token; a quoted string or { access_token } also works.
  try {
    const parsed = JSON.parse(body);
    return typeof parsed === "string" ? parsed : parsed.access_token ?? parsed.accessToken ?? parsed.token;
  } catch {
    return body;
  }
}

async function garminActivities(from: string) {
  const token = await garminToken();
  const all: any[] = [];
  // Ask from where the last page ended until one comes back empty, which
  // works whatever page size Garmin actually allows.
  for (let request = 0; request < MAX_REQUESTS; request++) {
    const q = new URLSearchParams({ start: String(all.length), limit: String(PAGE), startDate: from });
    const res = await garminFetch(`/activitylist-service/activities/search/activities?${q}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    const body = (await res.text()).trim();
    if (!res.ok) {
      console.error("Garmin activity list failed:", res.status, "start", all.length, body.slice(0, 300));
      throw garminError(res.status, "reading activities");
    }
    let list: any;
    try { list = body ? JSON.parse(body) : []; } catch { list = undefined; }
    if (list === null) list = []; // "nothing (more)" isn't always an empty list
    if (!Array.isArray(list)) {
      console.error("Unexpected answer from Garmin:", res.status, res.headers.get("content-type"), body.slice(0, 300));
      throw { code: "garmin", message: "Garmin's answer wasn't a list of activities. The function's log has the details." };
    }
    if (!list.length) return all;
    all.push(...list);
  }
  // Better to import nothing than to quietly miss some.
  console.error("Gave up after", MAX_REQUESTS, "requests,", all.length, "activities");
  throw { code: "garmin", message: "That's more activities than one import can read. Start from a later date." };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  let person: string | null = null;
  let saving = false; // a preview mustn't touch the sync's recorded state
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing auth header" }, 401);
    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return json({ error: "Unauthorized" }, 401);

    const { data: link, error: linkError } = await admin.from("garmin_links").select("*").eq("user_id", user.id).maybeSingle();
    if (linkError) throw linkError;
    if (!link) return json({ error: "Garmin isn't linked to your account." }, 403);
    person = user.id;

    const { action, from: asked } = await req.json();
    let from: string;
    if (action === "preview" || action === "start") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(asked)) || Number.isNaN(Date.parse(asked))) return json({ error: "Pick a date to start from." }, 400);
      from = asked;
    } else if (action === "sync") {
      if (!link.import_from) return json({ error: "Choose where to start the import first." }, 400);
      const since = new Date(new Date(link.last_synced_at ?? link.import_from).getTime() - OVERLAP_DAYS * 86400000).toISOString().slice(0, 10);
      from = since > link.import_from ? since : link.import_from;
    } else return json({ error: "Unknown action" }, 400);
    saving = action !== "preview";

    const startedAt = new Date().toISOString();
    const all = await garminActivities(from);
    const items: any[] = [];
    let others = 0;
    for (const a of all) {
      const item = mapActivity(a);
      if (item && item.date >= from) items.push(item);
      else if (!item) others++;
    }
    const { data: result, error } = await admin.rpc("import_garmin_activities", { person, items, dry_run: !saving });
    if (error) throw error;

    if (saving) {
      const { error: saveError } = await admin.from("garmin_links")
        .update({ import_from: action === "start" ? from : link.import_from, last_synced_at: startedAt, last_error: null })
        .eq("user_id", person);
      if (saveError) throw saveError;
    }
    return json({ ...result, others });
  } catch (err: any) {
    if (err?.code && err.message && ["key", "limit", "garmin"].includes(err.code)) {
      if (person && saving) await admin.from("garmin_links").update({ last_error: err.code }).eq("user_id", person);
      // 502, not 401: it's Garmin that said no, not us to the person.
      return json({ error: err.message }, 502);
    }
    console.error("garmin-sync:", err);
    return json({ error: "Something went wrong with the import. Try again later." }, 500);
  }
});
