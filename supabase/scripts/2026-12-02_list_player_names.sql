-- Step 1 of the player-name tidy-up: list every GCOBAFC player whose name
-- doesn't look like "First Last", with games played and any WhatsApp
-- aliases, so each can be matched to a full name. Read-only.
select
  p.id,
  p.display_name,
  p.user_id is not null as is_member,
  coalesce(array_to_string(p.aliases, ' | '), '') as aliases,
  count(a.*) filter (where a.played is not false) as apps,
  min(f.date) as first_game,
  max(f.date) as last_game
from players p
join teams t on t.id = p.team_id
left join fixture_appearances a on a.player_id = p.id
left join fixtures f on f.id = a.fixture_id
where t.name ilike '%GCOBAFC%'
  and (
    p.display_name !~ '\s'                       -- one word: "Dan", "Dormor"
    or p.display_name ~ '\s\S{1,2}\.?$'          -- initial for a surname: "Jimmy D"
    or p.display_name ~ '^\+?[0-9 ]+$'           -- a phone number
    or p.display_name <> initcap(p.display_name) -- odd casing: "Fred Cooper-rendu"
  )
group by p.id
order by apps desc, p.display_name;
