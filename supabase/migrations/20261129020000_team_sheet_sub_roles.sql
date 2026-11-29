-- Positions for players picked but not in the starting eleven (subs).
--
-- team_sheet_selections.sub_role: 'gk', 'def', 'mid' or 'fwd' for a picked
-- player with no position_slot. Starters' positions still come from their
-- slot in the formation; this only covers the bench. Lets stats such as
-- clean sheets include a defender who came on.
--
-- No new policies: the app already writes team_sheet_selections.
--
-- Run this BEFORE merging: saving a team sheet writes this column, and the
-- team view reads it.

alter table team_sheet_selections add column if not exists sub_role text;
alter table team_sheet_selections drop constraint if exists team_sheet_selections_sub_role_check;
alter table team_sheet_selections add constraint team_sheet_selections_sub_role_check
  check (sub_role is null or sub_role in ('gk', 'def', 'mid', 'fwd'));
