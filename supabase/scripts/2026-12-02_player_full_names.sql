-- Step 2 of the player-name tidy-up: give GCOBAFC players their full
-- names. Each row only changes if the name is still what it was when this
-- was written (so re-running it, or a name edited since, is harmless). The
-- old name is kept in `aliases` so chat imports still recognise it.
-- Members' rows (Mihir) aren't overwritten from profiles later:
-- ensurePlayersForTeam only inserts missing rows.
with fixes(id, old_name, new_name) as (values
  ('e7c0d70c-3822-40ff-8b2a-a334a92c6c8b', 'Tom',      'Tom Broadbridge'),
  ('af559a68-4fcd-417d-a001-629b6c086439', 'Dan',      'Dan Wilson'),
  ('13aba02c-e75b-47d7-8be8-df1d0d6e7205', 'Mihir',    'Mihir Date'),
  ('6d80eb42-8af1-4db9-ba6c-8586765f3eef', 'Dormor',   'Alex Dormor'),
  ('e819099b-4318-4701-9b29-3d4a561eb175', 'Ross',     'Ross Jenkins'),
  ('37fcc4e4-7852-4cbe-9b4b-3a35aa875639', 'Charlie',  'Charlie Thompson'),
  ('7d66a844-7ea4-470e-952d-d95fb3f140b3', 'Adam',     'Adam Cooper'),
  ('13fc8441-4e16-4e43-b36f-1f53ea93a89a', 'Rafe',     'Rafe Legg'),
  ('c4d2dcdf-4abb-404c-a049-6e687d0229eb', 'Philpott', 'James Philpott'),
  ('537f6f5e-43f3-4025-8cac-2184ec987f09', 'Sidwell',  'Ben Sidwell'),
  ('ebb22dff-e021-402b-af91-14fd28f2dac5', 'Finn',     'Finn Hayes'),
  ('0c82f776-d998-4b43-976d-467272ac9058', 'Robbie',   'Robbie Broderick-Clacy'),
  ('19c44301-1ca9-4467-96db-d8d3dfab4e5b', 'Sammy',    'Sammy Parr')
  -- Everyone else stays as one name for now: infrequent players, surname
  -- unknown. The app shows one-word names as they are.
)
update players p
set display_name = f.new_name,
    aliases = case when f.old_name = any(p.aliases) then p.aliases
                   else array_append(p.aliases, f.old_name) end
from fixes f
where p.id = f.id::uuid
  and p.display_name = f.old_name
returning p.id, f.old_name, p.display_name;
