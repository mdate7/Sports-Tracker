// Returns a team's league table, read from its FA Full-Time page.
//
// POST { teamId, refresh? } with the signed-in user's JWT.
// - The team is read with the CALLER's token, so RLS decides whether they can
//   see it: you only get tables for teams you're in.
// - The table is cached in league_tables (written with the service role key,
//   since no client can write that table) and re-read from Full-Time at most
//   every CACHE_HOURS, or when refresh is true (at most every 10 minutes).
// - If Full-Time can't be read or parsed, the last good table is returned
//   with stale: true rather than nothing.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { candidateUrls, parseLeagueTable } from "./parse.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const CACHE_HOURS = 6;
const REFRESH_MINUTES = 10;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*", // tighten to myclubhouse.org with the others
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "content-type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing auth header" }, 401);

    const asCaller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userError } = await asCaller.auth.getUser();
    if (userError || !user) return json({ error: "Unauthorized" }, 401);

    const { teamId, refresh } = await req.json();
    if (!teamId) return json({ error: "No teamId" }, 400);

    const { data: team, error: teamError } = await asCaller
      .from("teams").select("id, name, league_table_url, league_team_name").eq("id", teamId).maybeSingle();
    if (teamError) return json({ error: "Couldn't read the team" }, 500);
    if (!team) return json({ error: "Team not found" }, 404);
    if (!team.league_table_url) return json({ error: "No league table set for this team" }, 404);

    // Only ever fetch Full-Time: the URL is stored data, and this function
    // shouldn't become a way to make the server request arbitrary addresses.
    let source: URL;
    try {
      source = new URL(team.league_table_url);
    } catch {
      return json({ error: "The league table link isn't a valid address" }, 400);
    }
    if (source.protocol !== "https:" || source.hostname !== "fulltime.thefa.com") {
      return json({ error: "League tables can only come from https://fulltime.thefa.com" }, 400);
    }

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: cached } = await admin.from("league_tables").select("*").eq("team_id", team.id).maybeSingle();
    const ageMinutes = cached ? (Date.now() - new Date(cached.fetched_at).getTime()) / 60000 : Infinity;
    const sameSource = cached?.source_url === source.toString();
    const fresh = sameSource && ageMinutes < CACHE_HOURS * 60;
    const refreshAllowed = !sameSource || ageMinutes >= REFRESH_MINUTES;
    const reply = (row: { rows: unknown; division: string | null; fetched_at: string }, stale = false) =>
      json({ rows: row.rows, division: row.division, fetchedAt: row.fetched_at, sourceUrl: source.toString(), leagueTeamName: team.league_team_name, stale });

    if (cached && (fresh && !refresh || (refresh && !refreshAllowed))) return reply(cached);

    let parsed = null;
    let lastProblem = "";
    for (const url of candidateUrls(source.toString())) {
      try {
        const res = await fetch(url, { headers: { "user-agent": "TheClubhouse/1.0 (myclubhouse.org; league table for one team)" } });
        if (!res.ok) { lastProblem = `Full-Time answered ${res.status}`; continue; }
        parsed = parseLeagueTable(await res.text());
        if (parsed) break;
        lastProblem = "Couldn't find a league table on the page";
      } catch (e) {
        lastProblem = `Couldn't reach Full-Time (${e instanceof Error ? e.message : e})`;
      }
    }

    if (!parsed) {
      console.error("league-table:", team.id, lastProblem);
      if (cached && sameSource) return reply(cached, true);
      return json({ error: lastProblem || "Couldn't read the league table" }, 502);
    }

    const row = { team_id: team.id, source_url: source.toString(), division: parsed.division, rows: parsed.rows, fetched_at: new Date().toISOString() };
    const { error: saveError } = await admin.from("league_tables").upsert(row);
    if (saveError) console.error("league-table: couldn't cache:", saveError);
    return reply(row);
  } catch (e) {
    console.error("league-table:", e);
    return json({ error: "Something went wrong" }, 500);
  }
});
