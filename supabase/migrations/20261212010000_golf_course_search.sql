-- Golf course search (golf-courses Edge Function + the course picker in golf.js).
--
-- 1. golf_api_cache: answers from GolfCourseAPI, kept so the free plan's 35
--    requests a day go a long way. Only the Edge Function (service role)
--    reads and writes it, so RLS is on with no client policies.
-- 2. Which tee a round was played off, its yardage, rating and slope, and the
--    API's course id, on golf_details; each hole's yardage on golf_holes. All
--    optional: typed-in rounds and older rounds leave them empty.
--
-- Run before merging: the new app code saves these columns, and a round
-- save would fail without them. Idempotent.

create table if not exists golf_api_cache (
  key        text primary key,      -- "search:<query>" or "course:<id>"
  body       jsonb not null,
  fetched_at timestamptz not null default now()
);
alter table golf_api_cache enable row level security;

alter table golf_details add column if not exists course_api_id text;
alter table golf_details add column if not exists tee_name      text;
alter table golf_details add column if not exists tee_yards     integer;
alter table golf_details add column if not exists course_rating numeric(4,1);
alter table golf_details add column if not exists slope_rating  integer;

alter table golf_holes add column if not exists yardage integer;
