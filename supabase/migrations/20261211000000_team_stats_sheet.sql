-- Sync from the club's stats spreadsheet.
--
-- teams.stats_sheet_url: the published-to-web CSV link of the season's tab
-- in the captain's Google Sheet (File → Share → Publish to web → the tab →
-- CSV). When set, the Results tab shows "Sync from Jack's sheet", which
-- reads it in the browser (sheet-sync.js) and copies its scorers, assists,
-- MOTM and DOTD onto the matching games.
--
-- The link itself is set by hand in the SQL Editor, not here: the repo is
-- public and anyone with the link can read the sheet.
--
-- Safe to run before merging: the live app ignores the column.

alter table teams add column if not exists stats_sheet_url text;
