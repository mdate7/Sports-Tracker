import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

// Every photo costs money to read and anyone can sign up, so each person gets
// this many a day.
const DAILY_LIMIT = 5;
const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// A photo the model never read costs nothing, so it isn't counted.
async function giveBack(claim: number) {
  const { error } = await admin.from("scorecard_reads").delete().eq("id", claim);
  if (error) console.error("Couldn't give a scorecard read back:", error);
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://myclubhouse.org",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SCORECARD_PROMPT = `You are reading a photo of a golf scorecard and extracting structured data from it.

You may reason through what you see first. Once you've worked out the values, respond with the JSON object as the last thing in your response, with no other text after it.

If the scorecard shows multiple players, use the leftmost (or first-listed) player's column for every hole, and ignore the other players' scores entirely.

Shape:
{
  "courseName": string or null,
  "numHoles": number,
  "playingHandicap": number or null,
  "holes": [
    { "holeNumber": number, "par": number or null, "strokeIndex": number or null, "strokes": number or null, "putts": number or null }
  ]
}

Rules:
- If a value is unclear, smudged, cropped, or you are not confident, use null. Do NOT guess.
- "strokes" is the most important field — be especially conservative here, but only use null for values you genuinely can't read, not because multiple players makes the sheet visually busy.
- If you can't tell how many holes there are, default numHoles to the count of hole rows you can actually see.
- "strokeIndex" is the hole's stroke index (often labelled "SI", "S.I.", "Index", "Stroke" or "HCP"), a number from 1 to 18 printed for each hole, usually next to par. Read it from the card's printed row, not from any player's handwriting. If the card shows separate indexes for men and women, use the men's (or the first-listed) one.
- "playingHandicap" is the handicap written for that same first player, if the card has one (often a box labelled "H'cap", "HCP" or "Handicap" near the player's name). A plus handicap like "+2" should be returned as -2. Use null if there isn't one.
- End your response with the JSON object, and nothing after it.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing auth header" }), {
        status: 401,
        headers: { ...corsHeaders, "content-type": "application/json" },
      });
    }

    // Verify the caller is a real signed-in user (not just anyone with the anon key)
    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "content-type": "application/json" },
      });
    }

    const { imageBase64, mediaType } = await req.json();
    if (!imageBase64) {
      return new Response(JSON.stringify({ error: "No image provided" }), {
        status: 400,
        headers: { ...corsHeaders, "content-type": "application/json" },
      });
    }

    // If the count can't be checked, stop: a broken limit shouldn't mean no limit.
    const { data: claim, error: claimError } = await admin.rpc("claim_scorecard_read", { person: user.id, daily_limit: DAILY_LIMIT });
    if (claimError) throw claimError;
    if (claim === null) {
      return new Response(JSON.stringify({ error: `That's today's ${DAILY_LIMIT} scorecard photos used` }), {
        status: 429,
        headers: { ...corsHeaders, "content-type": "application/json" },
      });
    }

    const anthropicRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: 1500,
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType || "image/jpeg", data: imageBase64 } },
            { type: "text", text: SCORECARD_PROMPT },
          ],
        }],
      }),
    }).catch(async (err) => {
      await giveBack(claim);
      throw err;
    });

    if (!anthropicRes.ok) {
      await giveBack(claim);
      const errText = await anthropicRes.text();
      console.error("Anthropic API error:", errText);
      return new Response(JSON.stringify({ error: "Vision API request failed" }), {
        status: 502,
        headers: { ...corsHeaders, "content-type": "application/json" },
      });
    }

    const data = await anthropicRes.json();
    const textBlock = data.content?.find((b: any) => b.type === "text");
    const raw = textBlock?.text ?? "{}";
    const firstBrace = raw.indexOf("{");
    const lastBrace = raw.lastIndexOf("}");
    const cleaned = firstBrace !== -1 && lastBrace !== -1
    ? raw.slice(firstBrace, lastBrace + 1)
    : raw.replace(/```json|```/g, "").trim();

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (e) {
      console.error("Failed to parse model output as JSON:", cleaned);
      return new Response(JSON.stringify({ error: "Could not parse scorecard — try a clearer photo" }), {
        status: 502,
        headers: { ...corsHeaders, "content-type": "application/json" },
      });
    }

    return new Response(JSON.stringify(parsed), {
      headers: { ...corsHeaders, "content-type": "application/json" },
    });
  } catch (err) {
    console.error("Unhandled error in parse-scorecard:", err);
    return new Response(JSON.stringify({ error: "Unexpected server error" }), {
      status: 500,
      headers: { ...corsHeaders, "content-type": "application/json" },
    });
  }
});