-- Club colour and crest for the team view header.
--
-- colour: a #RRGGBB hex the team pages use as their accent (null = the
-- sport's usual accent). badge_url: a crest image, either a path in the
-- site (img/...) or an https URL (null = the team's initials).
--
-- Then sets GCOBAFC's red and crest. The crest file ships in the same PR
-- (img/crest-gcobafc.png), so merge it soon after running this.
--
-- Safe to run before merging: the current app ignores both columns.

alter table teams add column if not exists colour text;
alter table teams add column if not exists badge_url text;

alter table teams drop constraint if exists teams_colour_check;
alter table teams add constraint teams_colour_check
  check (colour is null or colour ~ '^#[0-9A-Fa-f]{6}$');

update teams
set colour = '#BE2B0A', badge_url = 'img/crest-gcobafc.png'
where name = 'GCOBAFC';
