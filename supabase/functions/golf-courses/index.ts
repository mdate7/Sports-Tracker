// Golf course search, via GolfCourseAPI (golfcourseapi.com).
//
// The app never sees the API key: it calls this function, which adds the key
// (Supabase secret GOLF_COURSE_API_KEY) and passes on only what the app needs.
//
// The free plan allows 35 requests a day, so every answer is kept in
// golf_api_cache (written here with the service role; no client policies):
// a search for 7 days (new courses are rare), a course for 90 days
// (scorecards change about once a season). A course anyone has opened
// before costs nothing to open again.
//
// POST { action: "search", query }  → { results: [{ id, club, course, place }] }
// POST { action: "course", id }     → { course: { id, club, course, place, tees: [...] } }
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const GOLF_COURSE_API_KEY = Deno.env.get("GOLF_COURSE_API_KEY") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const API = "https://api.golfcourseapi.com/v1";

const SEARCH_TTL_DAYS = 7;
const COURSE_TTL_DAYS = 90;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*", // tighten to myclubhouse.org with the security check-up
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "content-type": "application/json" } });

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

async function cached(key: string, ttlDays: number) {
  const { data } = await admin.from("golf_api_cache").select("body, fetched_at").eq("key", key).maybeSingle();
  if (!data) return null;
  const age = Date.now() - new Date(data.fetched_at).getTime();
  return age < ttlDays * 86400000 ? data.body : null;
}
async function remember(key: string, body: unknown) {
  const { error } = await admin.from("golf_api_cache")
    .upsert({ key, body, fetched_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) console.error("Cache write failed:", error);
}

// Throws { status, message } so the handler can pass a readable reason on.
async function callApi(path: string) {
  if (!GOLF_COURSE_API_KEY) throw { status: 500, message: "Course search isn't set up yet (no API key)." };
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${GOLF_COURSE_API_KEY}` } });
  if (res.status === 429) throw { status: 429, message: "Course search has hit today's limit. Try again tomorrow, or type the course in." };
  if (res.status === 404) throw { status: 404, message: "That course wasn't found." };
  if (!res.ok) {
    console.error("GolfCourseAPI error", res.status, await res.text());
    throw { status: 502, message: "Course search isn't responding. Try again in a bit." };
  }
  return res.json();
}

const place = (loc: any) => [loc?.city, loc?.state, loc?.country].filter(Boolean).join(", ");

// Only the fields the app uses, in the app's words. Women's tees are marked,
// since the same colour can have different par and stroke index.
function shapeCourse(c: any) {
  const tees: any[] = [];
  for (const [gender, list] of [["men", c?.tees?.male], ["women", c?.tees?.female]] as const) {
    for (const t of list || []) {
      const holes = (t.holes || []).map((h: any) => ({ par: h.par ?? null, si: h.handicap ?? null, yards: h.yardage ?? null }));
      if (!holes.length) continue;
      tees.push({
        name: t.tee_name || "Tee",
        gender,
        holes,
        yards: t.total_yards ?? holes.reduce((s: number, h: any) => s + (h.yards || 0), 0),
        par: t.par_total ?? holes.reduce((s: number, h: any) => s + (h.par || 0), 0),
        rating: t.course_rating ?? null,
        slope: t.slope_rating ?? null,
      });
    }
  }
  return { id: String(c.id), club: c.club_name || "", course: c.course_name || "", place: place(c.location), tees };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing auth header" }, 401);
    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return json({ error: "Unauthorized" }, 401);

    const { action, query, id } = await req.json();

    if (action === "search") {
      const q = String(query || "").trim().toLowerCase().replace(/\s+/g, " ");
      if (q.length < 3) return json({ error: "Type at least 3 letters." }, 400);
      const key = `search:${q}`;
      let body = await cached(key, SEARCH_TTL_DAYS);
      if (!body) {
        const data = await callApi(`/search?search_query=${encodeURIComponent(q)}`);
        body = {
          results: (data.courses || []).slice(0, 25).map((c: any) => ({
            id: String(c.id), club: c.club_name || "", course: c.course_name || "", place: place(c.location),
          })),
        };
        await remember(key, body);
      }
      return json(body);
    }

    if (action === "course") {
      if (!id) return json({ error: "No course id." }, 400);
      const key = `course:${id}`;
      let body = await cached(key, COURSE_TTL_DAYS);
      if (!body) {
        const data = await callApi(`/courses/${encodeURIComponent(String(id))}`);
        body = { course: shapeCourse(data.course || data) };
        await remember(key, body);
      }
      return json(body);
    }

    return json({ error: "Unknown action" }, 400);
  } catch (err: any) {
    if (err && err.status) return json({ error: err.message }, err.status);
    console.error("Unhandled error in golf-courses:", err);
    return json({ error: "Unexpected server error" }, 500);
  }
});
