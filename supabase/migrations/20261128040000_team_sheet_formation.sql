-- Formations on the team sheet (11-a-side).
--
-- team_sheets.formation: one of the five shapes the app offers.
-- team_sheet_selections.position_slot: where that player sits in it, 1–11
--   (1 is always the keeper, then defenders, midfielders and forwards in the
--   order the app draws them). Null = in the squad but not placed, or out.
--
-- No new policies: the app already updates team_sheets and upserts
-- team_sheet_selections, and those policies cover the new columns.
--
-- Run this BEFORE merging: saving a team sheet writes both columns.

alter table team_sheets add column if not exists formation text;
alter table team_sheets drop constraint if exists team_sheets_formation_check;
alter table team_sheets add constraint team_sheets_formation_check
  check (formation is null or formation in ('4-4-2', '4-3-3', '4-2-3-1', '3-5-2', '5-3-2'));

alter table team_sheet_selections add column if not exists position_slot integer;
alter table team_sheet_selections drop constraint if exists team_sheet_selections_position_slot_check;
alter table team_sheet_selections add constraint team_sheet_selections_position_slot_check
  check (position_slot is null or position_slot between 1 and 11);
