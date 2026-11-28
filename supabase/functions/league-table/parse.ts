// Turns a FA Full-Time page into league table rows.
//
// Kept separate from index.ts (and free of Deno APIs) so it can be tested
// on its own. It doesn't rely on Full-Time's class names, which can change:
// it looks at every <table> on the page, reads its header row, and takes the
// first one that has a team column and a points column.

export type LeagueRow = {
  pos: number;
  team: string;
  p: number | null;
  w: number | null;
  d: number | null;
  l: number | null;
  gf: number | null;
  ga: number | null;
  gd: number | null;
  pts: number;
};

const HEADERS: Record<string, string[]> = {
  pos: ["pos", "position", "#", "no"],
  team: ["team", "club", "name"],
  p: ["p", "pl", "pld", "played", "mp", "gp"],
  w: ["w", "won", "win", "wins"],
  d: ["d", "drawn", "draw", "draws"],
  l: ["l", "lost", "loss", "losses"],
  gf: ["f", "gf", "for", "goals for"],
  ga: ["a", "ga", "against", "goals against"],
  gd: ["gd", "+/-", "diff", "goal difference", "gdiff"],
  pts: ["pts", "points", "pt"],
};

function decode(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function cellText(html: string): string {
  return decode(html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function rowsOf(tableHtml: string): { header: boolean; cells: string[] }[] {
  const rows: { header: boolean; cells: string[] }[] = [];
  for (const tr of tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const cells = [...tr.matchAll(/<(t[hd])\b[^>]*>([\s\S]*?)<\/\1>/gi)];
    if (!cells.length) continue;
    rows.push({ header: cells.every((c) => c[1].toLowerCase() === "th"), cells: cells.map((c) => cellText(c[2])) });
  }
  return rows;
}

function toInt(text: string | undefined): number | null {
  if (text === undefined) return null;
  const m = text.replace(/−/g, "-").match(/[-+]?\d+/);
  return m ? Number(m[0]) : null;
}

export function parseLeagueTable(html: string): { rows: LeagueRow[]; division: string | null } | null {
  // Page titles read like "Division One | 2026-27 | Some League | FA Full-Time":
  // the first part is the division.
  const title = cellText((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || "");
  const division = title.split("|")[0].trim() || null;
  const tables = html.match(/<table[\s\S]*?<\/table>/gi) || [];

  for (const table of tables) {
    const rows = rowsOf(table);
    const headerIdx = rows.findIndex((r) =>
      r.cells.some((c) => HEADERS.pts.includes(c.toLowerCase())) &&
      r.cells.some((c) => HEADERS.team.includes(c.toLowerCase()))
    );
    if (headerIdx === -1) continue;

    // Column index for each field, from the header's wording.
    const header = rows[headerIdx].cells.map((c) => c.toLowerCase());
    const col: Record<string, number> = {};
    for (const [key, names] of Object.entries(HEADERS)) {
      const i = header.findIndex((h) => names.includes(h));
      if (i !== -1) col[key] = i;
    }
    if (col.team === undefined || col.pts === undefined) continue;

    const out: LeagueRow[] = [];
    for (const r of rows.slice(headerIdx + 1)) {
      // Body rows can carry a leading position cell the header labels as
      // blank; line up from the right when the counts differ.
      const shift = r.cells.length - header.length;
      const at = (key: string) => (col[key] === undefined ? undefined : r.cells[col[key] + Math.max(0, shift)]);
      const team = at("team");
      const pts = toInt(at("pts"));
      if (!team || pts === null) continue;
      const gf = toInt(at("gf"));
      const ga = toInt(at("ga"));
      out.push({
        pos: toInt(at("pos")) ?? out.length + 1,
        team,
        p: toInt(at("p")),
        w: toInt(at("w")),
        d: toInt(at("d")),
        l: toInt(at("l")),
        gf,
        ga,
        gd: toInt(at("gd")) ?? (gf !== null && ga !== null ? gf - ga : null),
        pts,
      });
    }
    if (out.length >= 2) return { rows: out, division };
  }
  return null;
}

// The link people copy from Full-Time is often the division's landing page
// (index.html). Its league table lives on table.html with the same query.
export function candidateUrls(url: string): string[] {
  const u = new URL(url);
  const urls = [u.toString()];
  if (!/table\.html$/i.test(u.pathname)) {
    const t = new URL(u.toString());
    t.pathname = "/table.html";
    urls.unshift(t.toString());
  }
  return urls;
}
