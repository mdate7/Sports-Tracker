-- The Clubhouse database: a REFERENCE COPY, not a migration. Don't run it.
--
-- Most tables were made in the Supabase Dashboard, so supabase/migrations/
-- doesn't have the full picture. This does: every public table, constraint,
-- function and RLS policy, from a database export on 17 Dec 2026 with
-- 20261217000000_security_check_up.sql applied on top.
--
-- Later migrations aren't reflected until it's refreshed. Not included:
-- indexes and triggers. Array types marked (assumed) weren't in the export.

-- ── courses ─────────────────────────────────────────────────────
create table public.courses (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  course_name text not null,
  par_per_hole integer[] /* assumed */ not null,
  created_at timestamp with time zone default now(),
  stroke_index_per_hole integer[] /* assumed */,
  constraint "courses_pkey" PRIMARY KEY (id),
  constraint "courses_user_id_course_name_key" UNIQUE (user_id, course_name)
);
alter table public.courses enable row level security;
create policy "Users manage their own courses" on public.courses
  for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));

-- ── cricket_details ─────────────────────────────────────────────
create table public.cricket_details (
  match_id uuid not null,
  opponent text,
  runs_scored integer,
  balls_faced integer,
  batting_number integer,
  fours integer,
  sixes integer,
  wickets_taken integer,
  overs_bowled numeric,
  runs_conceded integer,
  catches integer,
  constraint "cricket_details_pkey" PRIMARY KEY (match_id),
  constraint "cricket_details_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
);
alter table public.cricket_details enable row level security;
create policy "Users manage their own cricket details" on public.cricket_details
  for all to public
  using ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = cricket_details.match_id) AND (matches.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = cricket_details.match_id) AND (matches.user_id = auth.uid())))));
create policy "cricket_details_select_followers" on public.cricket_details
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (matches m JOIN follows f ON ((f.followee_id = m.user_id))) WHERE ((m.id = cricket_details.match_id) AND (f.follower_id = auth.uid())))));

-- ── fixture_appearances ─────────────────────────────────────────
create table public.fixture_appearances (
  id uuid default gen_random_uuid() not null,
  fixture_id uuid not null,
  player_id uuid not null,
  goals integer default 0 not null,
  assists integer default 0 not null,
  "position" text,
  is_motm boolean default false not null,
  is_dotd boolean default false not null,
  matched_match_id uuid,
  created_at timestamp with time zone default now() not null,
  yellow_cards integer default 0 not null,
  red_card boolean default false not null,
  motm_votes integer default 0 not null,
  dotd_votes integer default 0 not null,
  played boolean default true not null,
  constraint "fixture_appearances_pkey" PRIMARY KEY (id),
  constraint "fixture_appearances_unique" UNIQUE (fixture_id, player_id),
  constraint "fixture_appearances_fixture_id_fkey" FOREIGN KEY (fixture_id) REFERENCES fixtures(id) ON DELETE CASCADE,
  constraint "fixture_appearances_player_id_fkey" FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
  constraint "fixture_appearances_matched_match_id_fkey" FOREIGN KEY (matched_match_id) REFERENCES matches(id) ON DELETE SET NULL,
  constraint "fixture_appearances_yellow_cards_check" CHECK ((yellow_cards >= 0)),
  constraint "fixture_appearances_motm_votes_check" CHECK ((motm_votes >= 0)),
  constraint "fixture_appearances_dotd_votes_check" CHECK ((dotd_votes >= 0))
);
alter table public.fixture_appearances enable row level security;
create policy "fixture_appearances_delete_team_members" on public.fixture_appearances
  for delete to public
  using ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = fixture_appearances.fixture_id) AND (team_members.user_id = auth.uid())))));
create policy "fixture_appearances_insert_team_members" on public.fixture_appearances
  for insert to public
  with check ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = fixture_appearances.fixture_id) AND (team_members.user_id = auth.uid())))));
create policy "fixture_appearances_select_team_members" on public.fixture_appearances
  for select to public
  using ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = fixture_appearances.fixture_id) AND (team_members.user_id = auth.uid())))));
create policy "fixture_appearances_update_team_members" on public.fixture_appearances
  for update to public
  using ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = fixture_appearances.fixture_id) AND (team_members.user_id = auth.uid())))));

-- ── fixture_goals ───────────────────────────────────────────────
create table public.fixture_goals (
  id uuid default gen_random_uuid() not null,
  fixture_id uuid not null,
  "position" integer not null,
  scorer_player_id uuid,
  assist_player_id uuid,
  own_goal boolean default false not null,
  created_at timestamp with time zone default now() not null,
  constraint "fixture_goals_position_check" CHECK (("position" >= 1)),
  constraint "fixture_goals_own_goal_check" CHECK (((NOT own_goal) OR ((scorer_player_id IS NULL) AND (assist_player_id IS NULL)))),
  constraint "fixture_goals_not_self_assist" CHECK (((assist_player_id IS NULL) OR (assist_player_id IS DISTINCT FROM scorer_player_id))),
  constraint "fixture_goals_pkey" PRIMARY KEY (id),
  constraint "fixture_goals_position_unique" UNIQUE (fixture_id, "position"),
  constraint "fixture_goals_fixture_id_fkey" FOREIGN KEY (fixture_id) REFERENCES fixtures(id) ON DELETE CASCADE,
  constraint "fixture_goals_scorer_player_id_fkey" FOREIGN KEY (scorer_player_id) REFERENCES players(id) ON DELETE SET NULL,
  constraint "fixture_goals_assist_player_id_fkey" FOREIGN KEY (assist_player_id) REFERENCES players(id) ON DELETE SET NULL
);
alter table public.fixture_goals enable row level security;
create policy "fixture_goals_delete_team_members" on public.fixture_goals
  for delete to authenticated
  using ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = fixture_goals.fixture_id) AND (team_members.user_id = auth.uid())))));
create policy "fixture_goals_insert_team_members" on public.fixture_goals
  for insert to authenticated
  with check ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = fixture_goals.fixture_id) AND (team_members.user_id = auth.uid())))));
create policy "fixture_goals_select_team_members" on public.fixture_goals
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = fixture_goals.fixture_id) AND (team_members.user_id = auth.uid())))));
create policy "fixture_goals_update_team_members" on public.fixture_goals
  for update to authenticated
  using ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = fixture_goals.fixture_id) AND (team_members.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = fixture_goals.fixture_id) AND (team_members.user_id = auth.uid())))));

-- ── fixture_media ───────────────────────────────────────────────
create table public.fixture_media (
  id uuid default gen_random_uuid() not null,
  fixture_id uuid not null,
  team_id uuid not null,
  kind text not null,
  path text not null,
  thumb_path text,
  width integer,
  height integer,
  size_bytes bigint,
  uploaded_by uuid default auth.uid(),
  created_at timestamp with time zone default now() not null,
  constraint "fixture_media_kind_check" CHECK ((kind = ANY (ARRAY['photo'::text, 'video'::text]))),
  constraint "fixture_media_pkey" PRIMARY KEY (id),
  constraint "fixture_media_path_key" UNIQUE (path),
  constraint "fixture_media_fixture_id_fkey" FOREIGN KEY (fixture_id) REFERENCES fixtures(id) ON DELETE CASCADE,
  constraint "fixture_media_team_id_fkey" FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
);
alter table public.fixture_media enable row level security;
create policy "fixture_media_delete_team_members" on public.fixture_media
  for delete to authenticated
  using ((EXISTS ( SELECT 1 FROM team_members tm WHERE ((tm.team_id = fixture_media.team_id) AND (tm.user_id = auth.uid())))));
create policy "fixture_media_insert_team_members" on public.fixture_media
  for insert to authenticated
  with check (((uploaded_by = auth.uid()) AND (EXISTS ( SELECT 1 FROM (fixtures f JOIN team_members tm ON ((tm.team_id = f.team_id))) WHERE ((f.id = fixture_media.fixture_id) AND (f.team_id = fixture_media.team_id) AND (tm.user_id = auth.uid()))))));
create policy "fixture_media_select_all" on public.fixture_media
  for select to authenticated
  using (true);

-- ── fixture_social_players ──────────────────────────────────────
create table public.fixture_social_players (
  fixture_id uuid not null,
  player_id uuid not null,
  constraint "fixture_social_players_pkey" PRIMARY KEY (fixture_id, player_id),
  constraint "fixture_social_players_fixture_id_fkey" FOREIGN KEY (fixture_id) REFERENCES fixtures(id) ON DELETE CASCADE,
  constraint "fixture_social_players_player_id_fkey" FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
);
alter table public.fixture_social_players enable row level security;
create policy "fixture_social_players_delete_team_members" on public.fixture_social_players
  for delete to authenticated
  using ((EXISTS ( SELECT 1 FROM (fixtures f JOIN team_members tm ON ((tm.team_id = f.team_id))) WHERE ((f.id = fixture_social_players.fixture_id) AND (tm.user_id = auth.uid())))));
create policy "fixture_social_players_insert_team_members" on public.fixture_social_players
  for insert to authenticated
  with check ((EXISTS ( SELECT 1 FROM (fixtures f JOIN team_members tm ON ((tm.team_id = f.team_id))) WHERE ((f.id = fixture_social_players.fixture_id) AND (tm.user_id = auth.uid())))));
create policy "fixture_social_players_select_team_members" on public.fixture_social_players
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (fixtures f JOIN team_members tm ON ((tm.team_id = f.team_id))) WHERE ((f.id = fixture_social_players.fixture_id) AND (tm.user_id = auth.uid())))));

-- ── fixtures ────────────────────────────────────────────────────
create table public.fixtures (
  id uuid default gen_random_uuid() not null,
  team_id uuid not null,
  opponent text not null,
  date date not null,
  is_home boolean default true not null,
  competition text,
  created_by uuid not null,
  created_at timestamp with time zone default now(),
  goals_for integer,
  goals_against integer,
  venue text,
  kit text,
  result_tag text,
  social_result text,
  social_for integer,
  social_against integer,
  constraint "fixtures_pkey" PRIMARY KEY (id),
  constraint "fixtures_team_id_fkey" FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  constraint "fixtures_result_tag_check" CHECK (((result_tag IS NULL) OR (result_tag = ANY (ARRAY['won'::text, 'drawn'::text, 'lost'::text, 'abandoned'::text])))),
  constraint "fixtures_social_result_check" CHECK (((social_result IS NULL) OR (social_result = ANY (ARRAY['won'::text, 'drawn'::text, 'lost'::text])))),
  constraint "fixtures_social_score_check" CHECK ((((social_for IS NULL) OR (social_for >= 0)) AND ((social_against IS NULL) OR (social_against >= 0))))
);
alter table public.fixtures enable row level security;
create policy "Team members create fixtures for their team" on public.fixtures
  for insert to public
  with check (((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = fixtures.team_id) AND (team_members.user_id = auth.uid())))) AND (created_by = auth.uid())));
create policy "Team members view their team's fixtures" on public.fixtures
  for select to public
  using ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = fixtures.team_id) AND (team_members.user_id = auth.uid())))));
create policy "fixtures_update_team_members" on public.fixtures
  for update to public
  using ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = fixtures.team_id) AND (team_members.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = fixtures.team_id) AND (team_members.user_id = auth.uid())))));

-- ── follows ─────────────────────────────────────────────────────
create table public.follows (
  follower_id uuid not null,
  followee_id uuid not null,
  created_at timestamp with time zone default now() not null,
  constraint "follows_not_self" CHECK ((follower_id <> followee_id)),
  constraint "follows_pkey" PRIMARY KEY (follower_id, followee_id),
  constraint "follows_follower_id_fkey" FOREIGN KEY (follower_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  constraint "follows_followee_id_fkey" FOREIGN KEY (followee_id) REFERENCES auth.users(id) ON DELETE CASCADE
);
alter table public.follows enable row level security;
create policy "follows_delete_self" on public.follows
  for delete to authenticated
  using ((follower_id = auth.uid()));
create policy "follows_insert_self" on public.follows
  for insert to authenticated
  with check ((follower_id = auth.uid()));
create policy "follows_select_own" on public.follows
  for select to authenticated
  using (((follower_id = auth.uid()) OR (followee_id = auth.uid())));

-- ── football_details ────────────────────────────────────────────
create table public.football_details (
  match_id uuid not null,
  opponent text,
  goals_for integer,
  goals_against integer,
  goals integer,
  assists integer,
  "position" text,
  minutes_played integer,
  mom_votes integer,
  dod_votes integer,
  fixture_id uuid,
  constraint "football_details_pkey" PRIMARY KEY (match_id),
  constraint "football_details_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
  constraint "football_details_fixture_id_fkey" FOREIGN KEY (fixture_id) REFERENCES fixtures(id) ON DELETE SET NULL
);
alter table public.football_details enable row level security;
create policy "Users manage their own football details" on public.football_details
  for all to public
  using ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = football_details.match_id) AND (matches.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = football_details.match_id) AND (matches.user_id = auth.uid())))));
create policy "football_details_select_followers" on public.football_details
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (matches m JOIN follows f ON ((f.followee_id = m.user_id))) WHERE ((m.id = football_details.match_id) AND (f.follower_id = auth.uid())))));

-- ── golf_api_cache ──────────────────────────────────────────────
create table public.golf_api_cache (
  key text not null,
  body jsonb not null,
  fetched_at timestamp with time zone default now() not null,
  constraint "golf_api_cache_pkey" PRIMARY KEY (key)
);
alter table public.golf_api_cache enable row level security;


-- ── golf_details ────────────────────────────────────────────────
create table public.golf_details (
  match_id uuid not null,
  course_name text,
  played_with text,
  strokes integer,
  par integer,
  holes_played integer,
  playing_handicap integer,
  stableford_points integer,
  course_api_id text,
  tee_name text,
  tee_yards integer,
  course_rating numeric,
  slope_rating integer,
  match_format text,
  match_result text,
  match_margin text,
  match_allowance smallint,
  constraint "golf_details_pkey" PRIMARY KEY (match_id),
  constraint "golf_details_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
  constraint "golf_details_playing_handicap_check" CHECK (((playing_handicap IS NULL) OR ((playing_handicap >= '-10'::integer) AND (playing_handicap <= 54)))),
  constraint "golf_details_stableford_points_check" CHECK (((stableford_points IS NULL) OR ((stableford_points >= 0) AND (stableford_points <= 150)))),
  constraint "golf_details_match_allowance_check" CHECK (((match_allowance IS NULL) OR ((match_allowance >= 0) AND (match_allowance <= 100)))),
  constraint "golf_details_match_format_check" CHECK (((match_format IS NULL) OR (match_format = ANY (ARRAY['singles'::text, 'fourball'::text, 'foursomes'::text, 'threeball'::text, 'scramble'::text])))),
  constraint "golf_details_match_result_check" CHECK (((match_result IS NULL) OR (match_result = ANY (ARRAY['won'::text, 'lost'::text, 'halved'::text]))))
);
alter table public.golf_details enable row level security;
create policy "Users manage their own golf details" on public.golf_details
  for all to public
  using ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = golf_details.match_id) AND (matches.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = golf_details.match_id) AND (matches.user_id = auth.uid())))));
create policy "golf_details_select_followers" on public.golf_details
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (matches m JOIN follows f ON ((f.followee_id = m.user_id))) WHERE ((m.id = golf_details.match_id) AND (f.follower_id = auth.uid())))));

-- ── golf_holes ──────────────────────────────────────────────────
create table public.golf_holes (
  id uuid default gen_random_uuid() not null,
  match_id uuid not null,
  hole_number integer not null,
  par integer,
  strokes integer,
  putts integer,
  stroke_index integer,
  yardage integer,
  constraint "golf_holes_pkey" PRIMARY KEY (id),
  constraint "golf_holes_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
  constraint "golf_holes_stroke_index_check" CHECK (((stroke_index IS NULL) OR ((stroke_index >= 1) AND (stroke_index <= 18))))
);
alter table public.golf_holes enable row level security;
create policy "Users manage their own golf holes" on public.golf_holes
  for all to public
  using ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = golf_holes.match_id) AND (matches.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = golf_holes.match_id) AND (matches.user_id = auth.uid())))));
create policy "golf_holes_select_followers" on public.golf_holes
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (matches m JOIN follows f ON ((f.followee_id = m.user_id))) WHERE ((m.id = golf_holes.match_id) AND (f.follower_id = auth.uid())))));

-- ── golf_match_players ──────────────────────────────────────────
create table public.golf_match_players (
  id uuid default gen_random_uuid() not null,
  match_id uuid not null,
  "position" integer not null,
  name text not null,
  side text not null,
  playing_handicap integer,
  strokes smallint[] default '{}'::smallint[] not null,
  created_at timestamp with time zone default now() not null,
  constraint "golf_match_players_side_check" CHECK ((side = ANY (ARRAY['partner'::text, 'opponent'::text]))),
  constraint "golf_match_players_handicap_check" CHECK (((playing_handicap IS NULL) OR ((playing_handicap >= '-10'::integer) AND (playing_handicap <= 54)))),
  constraint "golf_match_players_name_check" CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60))),
  constraint "golf_match_players_pkey" PRIMARY KEY (id),
  constraint "golf_match_players_position_unique" UNIQUE (match_id, "position"),
  constraint "golf_match_players_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
);
alter table public.golf_match_players enable row level security;
create policy "golf_match_players_owner_all" on public.golf_match_players
  for all to authenticated
  using ((EXISTS ( SELECT 1 FROM matches m WHERE ((m.id = golf_match_players.match_id) AND (m.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM matches m WHERE ((m.id = golf_match_players.match_id) AND (m.user_id = auth.uid())))));
create policy "golf_match_players_select_followers" on public.golf_match_players
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (matches m JOIN follows f ON ((f.followee_id = m.user_id))) WHERE ((m.id = golf_match_players.match_id) AND (f.follower_id = auth.uid())))));

-- ── golf_practice ───────────────────────────────────────────────
create table public.golf_practice (
  match_id uuid not null,
  practice_type text not null,
  focus text,
  venue text,
  total_balls integer,
  created_at timestamp with time zone default now() not null,
  constraint "golf_practice_type_check" CHECK ((practice_type = ANY (ARRAY['range'::text, 'short_game'::text, 'putting'::text, 'sim'::text]))),
  constraint "golf_practice_total_balls_check" CHECK (((total_balls IS NULL) OR ((total_balls >= 0) AND (total_balls <= 5000)))),
  constraint "golf_practice_pkey" PRIMARY KEY (match_id),
  constraint "golf_practice_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
);
alter table public.golf_practice enable row level security;
create policy "golf_practice_owner_all" on public.golf_practice
  for all to authenticated
  using ((EXISTS ( SELECT 1 FROM matches m WHERE ((m.id = golf_practice.match_id) AND (m.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM matches m WHERE ((m.id = golf_practice.match_id) AND (m.user_id = auth.uid())))));
create policy "golf_practice_select_followers" on public.golf_practice
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (matches m JOIN follows f ON ((f.followee_id = m.user_id))) WHERE ((m.id = golf_practice.match_id) AND (f.follower_id = auth.uid())))));

-- ── golf_practice_clubs ─────────────────────────────────────────
create table public.golf_practice_clubs (
  id uuid default gen_random_uuid() not null,
  match_id uuid not null,
  "position" integer not null,
  club text not null,
  balls integer,
  constraint "golf_practice_clubs_balls_check" CHECK (((balls IS NULL) OR ((balls >= 0) AND (balls <= 2000)))),
  constraint "golf_practice_clubs_pkey" PRIMARY KEY (id),
  constraint "golf_practice_clubs_position_unique" UNIQUE (match_id, "position"),
  constraint "golf_practice_clubs_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
);
alter table public.golf_practice_clubs enable row level security;
create policy "golf_practice_clubs_owner_all" on public.golf_practice_clubs
  for all to authenticated
  using ((EXISTS ( SELECT 1 FROM matches m WHERE ((m.id = golf_practice_clubs.match_id) AND (m.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM matches m WHERE ((m.id = golf_practice_clubs.match_id) AND (m.user_id = auth.uid())))));
create policy "golf_practice_clubs_select_followers" on public.golf_practice_clubs
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (matches m JOIN follows f ON ((f.followee_id = m.user_id))) WHERE ((m.id = golf_practice_clubs.match_id) AND (f.follower_id = auth.uid())))));

-- ── gym_details ─────────────────────────────────────────────────
create table public.gym_details (
  match_id uuid not null,
  type text,
  name text,
  constraint "gym_details_pkey" PRIMARY KEY (match_id),
  constraint "gym_details_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
  constraint "gym_details_name_length_check" CHECK (((name IS NULL) OR (char_length(name) <= 60)))
);
alter table public.gym_details enable row level security;
create policy "Users manage their own gym details" on public.gym_details
  for all to public
  using ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = gym_details.match_id) AND (matches.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = gym_details.match_id) AND (matches.user_id = auth.uid())))));
create policy "gym_details_select_followers" on public.gym_details
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (matches m JOIN follows f ON ((f.followee_id = m.user_id))) WHERE ((m.id = gym_details.match_id) AND (f.follower_id = auth.uid())))));

-- ── gym_sets ────────────────────────────────────────────────────
create table public.gym_sets (
  id uuid default gen_random_uuid() not null,
  match_id uuid not null,
  set_number integer,
  exercise text,
  muscle_group text,
  weight numeric,
  reps integer,
  rounds integer,
  measure text default 'reps'::text not null,
  duration_seconds integer,
  distance_m integer,
  block_id uuid,
  block_kind text,
  block_work_seconds integer,
  block_rest_seconds integer,
  block_rounds integer,
  constraint "gym_sets_pkey" PRIMARY KEY (id),
  constraint "gym_sets_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
  constraint "gym_sets_measure_check" CHECK ((measure = ANY (ARRAY['reps'::text, 'time'::text]))),
  constraint "gym_sets_time_values_check" CHECK ((((duration_seconds IS NULL) OR (duration_seconds >= 0)) AND ((distance_m IS NULL) OR (distance_m >= 0)))),
  constraint "gym_sets_block_kind_check" CHECK (((block_kind IS NULL) OR (block_kind = ANY (ARRAY['intervals'::text, 'amrap'::text]))))
);
alter table public.gym_sets enable row level security;
create policy "Users manage their own gym sets" on public.gym_sets
  for all to public
  using ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = gym_sets.match_id) AND (matches.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM matches WHERE ((matches.id = gym_sets.match_id) AND (matches.user_id = auth.uid())))));
create policy "gym_sets_select_followers" on public.gym_sets
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (matches m JOIN follows f ON ((f.followee_id = m.user_id))) WHERE ((m.id = gym_sets.match_id) AND (f.follower_id = auth.uid())))));

-- ── league_tables ───────────────────────────────────────────────
create table public.league_tables (
  team_id uuid not null,
  source_url text not null,
  division text,
  rows jsonb not null,
  fetched_at timestamp with time zone default now() not null,
  constraint "league_tables_pkey" PRIMARY KEY (team_id),
  constraint "league_tables_team_id_fkey" FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
);
alter table public.league_tables enable row level security;
create policy "league_tables_select_team_members" on public.league_tables
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = league_tables.team_id) AND (team_members.user_id = auth.uid())))));

-- ── likes ───────────────────────────────────────────────────────
create table public.likes (
  user_id uuid not null,
  match_id uuid not null,
  created_at timestamp with time zone default now() not null,
  constraint "likes_pkey" PRIMARY KEY (user_id, match_id),
  constraint "likes_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  constraint "likes_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
);
alter table public.likes enable row level security;
create policy "likes_delete_own" on public.likes
  for delete to authenticated
  using ((user_id = auth.uid()));
create policy "likes_insert_own_on_visible" on public.likes
  for insert to authenticated
  with check (((user_id = auth.uid()) AND (EXISTS ( SELECT 1 FROM matches m WHERE ((m.id = likes.match_id) AND (m.user_id <> auth.uid()))))));
create policy "likes_select_visible" on public.likes
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM matches m WHERE (m.id = likes.match_id))));

-- ── matches ─────────────────────────────────────────────────────
create table public.matches (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  sport text not null,
  date date not null,
  match_rating integer,
  notes text,
  created_at timestamp with time zone default now(),
  constraint "matches_pkey" PRIMARY KEY (id)
);
alter table public.matches enable row level security;
create policy "Users manage their own matches" on public.matches
  for all to public
  using ((auth.uid() = user_id))
  with check ((auth.uid() = user_id));
create policy "matches_select_followers" on public.matches
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM follows f WHERE ((f.follower_id = auth.uid()) AND (f.followee_id = matches.user_id)))));

-- ── player_season_totals ────────────────────────────────────────
create table public.player_season_totals (
  team_id uuid not null,
  season_start integer not null,
  player_id uuid not null,
  apps integer default 0 not null,
  goals integer default 0 not null,
  assists integer default 0 not null,
  motm integer default 0 not null,
  dotd integer default 0 not null,
  constraint "player_season_totals_pkey" PRIMARY KEY (team_id, season_start, player_id),
  constraint "player_season_totals_team_id_fkey" FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  constraint "player_season_totals_player_id_fkey" FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
);
alter table public.player_season_totals enable row level security;
create policy "player_season_totals_select_team_members" on public.player_season_totals
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = player_season_totals.team_id) AND (team_members.user_id = auth.uid())))));

-- ── player_season_votes ─────────────────────────────────────────
create table public.player_season_votes (
  team_id uuid not null,
  season_start integer not null,
  player_id uuid not null,
  motm_votes integer default 0 not null,
  dotd_votes integer default 0 not null,
  votes_up_to date,
  constraint "player_season_votes_motm_votes_check" CHECK ((motm_votes >= 0)),
  constraint "player_season_votes_dotd_votes_check" CHECK ((dotd_votes >= 0)),
  constraint "player_season_votes_pkey" PRIMARY KEY (team_id, season_start, player_id),
  constraint "player_season_votes_team_id_fkey" FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  constraint "player_season_votes_player_id_fkey" FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
);
alter table public.player_season_votes enable row level security;
create policy "player_season_votes_delete_team_members" on public.player_season_votes
  for delete to authenticated
  using ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = player_season_votes.team_id) AND (team_members.user_id = auth.uid())))));
create policy "player_season_votes_insert_team_members" on public.player_season_votes
  for insert to authenticated
  with check ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = player_season_votes.team_id) AND (team_members.user_id = auth.uid())))));
create policy "player_season_votes_select_team_members" on public.player_season_votes
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = player_season_votes.team_id) AND (team_members.user_id = auth.uid())))));
create policy "player_season_votes_update_team_members" on public.player_season_votes
  for update to authenticated
  using ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = player_season_votes.team_id) AND (team_members.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = player_season_votes.team_id) AND (team_members.user_id = auth.uid())))));

-- ── players ─────────────────────────────────────────────────────
create table public.players (
  id uuid default gen_random_uuid() not null,
  team_id uuid not null,
  user_id uuid,
  display_name text not null,
  created_at timestamp with time zone default now() not null,
  aliases text[] default '{}'::text[] not null,
  constraint "players_pkey" PRIMARY KEY (id),
  constraint "players_team_user_unique" UNIQUE (team_id, user_id),
  constraint "players_team_id_fkey" FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  constraint "players_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL
);
alter table public.players enable row level security;
create policy "players_insert_team_members" on public.players
  for insert to public
  with check ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = players.team_id) AND (team_members.user_id = auth.uid())))));
create policy "players_select_team_members" on public.players
  for select to public
  using ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = players.team_id) AND (team_members.user_id = auth.uid())))));
create policy "players_update_team_members" on public.players
  for update to public
  using ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = players.team_id) AND (team_members.user_id = auth.uid())))));

-- ── profiles ────────────────────────────────────────────────────
create table public.profiles (
  id uuid not null,
  sports_tracked text[] default '{}'::text[] not null,
  created_at timestamp with time zone default now(),
  display_name text,
  app_mode text default 'both'::text not null,
  constraint "profiles_pkey" PRIMARY KEY (id),
  constraint "profiles_id_fkey" FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE,
  constraint "profiles_app_mode_check" CHECK ((app_mode = ANY (ARRAY['both'::text, 'individual'::text, 'team'::text])))
);
alter table public.profiles enable row level security;
create policy "Users manage their own profile" on public.profiles
  for all to public
  using ((auth.uid() = id))
  with check ((auth.uid() = id));
create policy "Users view profiles of teammates" on public.profiles
  for select to public
  using ((EXISTS ( SELECT 1 FROM (team_members tm1 JOIN team_members tm2 ON ((tm1.team_id = tm2.team_id))) WHERE ((tm1.user_id = auth.uid()) AND (tm2.user_id = profiles.id)))));

-- ── squash_details ──────────────────────────────────────────────
create table public.squash_details (
  match_id uuid not null,
  opponent text not null,
  games_won smallint default 0 not null,
  games_lost smallint default 0 not null,
  game_scores jsonb default '[]'::jsonb not null,
  venue text,
  created_at timestamp with time zone default now() not null,
  constraint "squash_details_games_check" CHECK ((((games_won >= 0) AND (games_won <= 5)) AND ((games_lost >= 0) AND (games_lost <= 5)))),
  constraint "squash_details_opponent_check" CHECK (((char_length(opponent) >= 1) AND (char_length(opponent) <= 60))),
  constraint "squash_details_scores_check" CHECK ((jsonb_typeof(game_scores) = 'array'::text)),
  constraint "squash_details_pkey" PRIMARY KEY (match_id),
  constraint "squash_details_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
);
alter table public.squash_details enable row level security;
create policy "squash_details_owner_all" on public.squash_details
  for all to authenticated
  using ((EXISTS ( SELECT 1 FROM matches m WHERE ((m.id = squash_details.match_id) AND (m.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM matches m WHERE ((m.id = squash_details.match_id) AND (m.user_id = auth.uid())))));
create policy "squash_details_select_followers" on public.squash_details
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM (matches m JOIN follows f ON ((f.followee_id = m.user_id))) WHERE ((m.id = squash_details.match_id) AND (f.follower_id = auth.uid())))));

-- ── team_members ────────────────────────────────────────────────
create table public.team_members (
  id uuid default gen_random_uuid() not null,
  team_id uuid not null,
  user_id uuid not null,
  role text default 'member'::text not null,
  joined_at timestamp with time zone default now(),
  constraint "team_members_pkey" PRIMARY KEY (id),
  constraint "team_members_team_id_user_id_key" UNIQUE (team_id, user_id),
  constraint "team_members_team_id_fkey" FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  constraint "team_members_user_id_profiles_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
alter table public.team_members enable row level security;
create policy "team_members_delete_self" on public.team_members
  for delete to authenticated
  using ((user_id = auth.uid()));
create policy "Users join teams as themselves" on public.team_members
  for insert to authenticated
  with check (((user_id = auth.uid()) AND ((role = 'member'::text) OR ((role = 'owner'::text) AND (EXISTS ( SELECT 1 FROM teams t WHERE ((t.id = team_members.team_id) AND (t.created_by = auth.uid()))))))));
create policy "Team members view all members of shared teams" on public.team_members
  for select to public
  using ((team_id IN ( SELECT auth_user_team_ids() AS auth_user_team_ids)));
create policy "Users see their own memberships" on public.team_members
  for select to public
  using ((user_id = auth.uid()));

-- ── team_season_records ─────────────────────────────────────────
create table public.team_season_records (
  team_id uuid not null,
  season_start integer not null,
  played integer not null,
  won integer not null,
  drawn integer not null,
  lost integer not null,
  goals_for integer not null,
  goals_against integer not null,
  updated_at timestamp with time zone default now() not null,
  constraint "team_season_records_pkey" PRIMARY KEY (team_id, season_start),
  constraint "team_season_records_team_id_fkey" FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
);
alter table public.team_season_records enable row level security;
create policy "team_season_records_select_team_members" on public.team_season_records
  for select to authenticated
  using ((EXISTS ( SELECT 1 FROM team_members WHERE ((team_members.team_id = team_season_records.team_id) AND (team_members.user_id = auth.uid())))));

-- ── team_sheet_selections ───────────────────────────────────────
create table public.team_sheet_selections (
  id uuid default gen_random_uuid() not null,
  team_sheet_id uuid not null,
  user_id uuid,
  is_in boolean default false not null,
  match_id uuid,
  player_id uuid,
  position_slot integer,
  sub_role text,
  constraint "team_sheet_selections_sheet_player_unique" UNIQUE (team_sheet_id, player_id),
  constraint "team_sheet_selections_pkey" PRIMARY KEY (id),
  constraint "team_sheet_selections_team_sheet_id_user_id_key" UNIQUE (team_sheet_id, user_id),
  constraint "team_sheet_selections_team_sheet_id_fkey" FOREIGN KEY (team_sheet_id) REFERENCES team_sheets(id) ON DELETE CASCADE,
  constraint "team_sheet_selections_match_id_fkey" FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE SET NULL,
  constraint "team_sheet_selections_player_id_fkey" FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
  constraint "team_sheet_selections_position_slot_check" CHECK (((position_slot IS NULL) OR ((position_slot >= 1) AND (position_slot <= 11)))),
  constraint "team_sheet_selections_sub_role_check" CHECK (((sub_role IS NULL) OR (sub_role = ANY (ARRAY['gk'::text, 'def'::text, 'mid'::text, 'fwd'::text]))))
);
alter table public.team_sheet_selections enable row level security;
create policy "Team members manage selections" on public.team_sheet_selections
  for all to public
  using ((EXISTS ( SELECT 1 FROM ((team_sheets JOIN fixtures ON ((fixtures.id = team_sheets.fixture_id))) JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((team_sheets.id = team_sheet_selections.team_sheet_id) AND (team_members.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM ((team_sheets JOIN fixtures ON ((fixtures.id = team_sheets.fixture_id))) JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((team_sheets.id = team_sheet_selections.team_sheet_id) AND (team_members.user_id = auth.uid())))));
create policy "Team members view selections" on public.team_sheet_selections
  for select to public
  using ((EXISTS ( SELECT 1 FROM ((team_sheets JOIN fixtures ON ((fixtures.id = team_sheets.fixture_id))) JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((team_sheets.id = team_sheet_selections.team_sheet_id) AND (team_members.user_id = auth.uid())))));

-- ── team_sheets ─────────────────────────────────────────────────
create table public.team_sheets (
  id uuid default gen_random_uuid() not null,
  fixture_id uuid not null,
  status text default 'draft'::text not null,
  created_by uuid not null,
  created_at timestamp with time zone default now(),
  formation text,
  constraint "team_sheets_pkey" PRIMARY KEY (id),
  constraint "team_sheets_fixture_id_key" UNIQUE (fixture_id),
  constraint "team_sheets_fixture_id_fkey" FOREIGN KEY (fixture_id) REFERENCES fixtures(id) ON DELETE CASCADE,
  constraint "team_sheets_formation_check" CHECK (((formation IS NULL) OR (formation = ANY (ARRAY['4-4-2'::text, '4-3-3'::text, '4-2-3-1'::text, '3-5-2'::text, '5-3-2'::text]))))
);
alter table public.team_sheets enable row level security;
create policy "Team members manage their team's sheets" on public.team_sheets
  for all to public
  using ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = team_sheets.fixture_id) AND (team_members.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = team_sheets.fixture_id) AND (team_members.user_id = auth.uid())))));
create policy "Team members view their team's sheets" on public.team_sheets
  for select to public
  using ((EXISTS ( SELECT 1 FROM (fixtures JOIN team_members ON ((team_members.team_id = fixtures.team_id))) WHERE ((fixtures.id = team_sheets.fixture_id) AND (team_members.user_id = auth.uid())))));

-- ── teams ───────────────────────────────────────────────────────
create table public.teams (
  id uuid default gen_random_uuid() not null,
  name text not null,
  sport text not null,
  invite_code text not null,
  created_by uuid not null,
  created_at timestamp with time zone default now(),
  colour text,
  badge_url text,
  league_table_url text,
  league_team_name text,
  stats_sheet_url text,
  constraint "teams_pkey" PRIMARY KEY (id),
  constraint "teams_invite_code_key" UNIQUE (invite_code),
  constraint "teams_colour_check" CHECK (((colour IS NULL) OR (colour ~ '^#[0-9A-Fa-f]{6}$'::text)))
);
alter table public.teams enable row level security;
create policy "Users create teams as themselves" on public.teams
  for insert to public
  with check ((created_by = auth.uid()));
create policy "Any signed-in user can view teams" on public.teams
  for select to public
  using ((auth.uid() IS NOT NULL));

-- ── storage: league-tables (private) and match-media (public) buckets
create policy "league_tables_delete_team_members" on storage.objects
  for delete to authenticated
  using (((bucket_id = 'league-tables'::text) AND (EXISTS ( SELECT 1 FROM team_members tm WHERE (((tm.team_id)::text = (storage.foldername(objects.name))[1]) AND (tm.user_id = auth.uid()))))));
create policy "match_media_delete_team_members" on storage.objects
  for delete to authenticated
  using (((bucket_id = 'match-media'::text) AND (EXISTS ( SELECT 1 FROM team_members tm WHERE (((tm.team_id)::text = (storage.foldername(objects.name))[1]) AND (tm.user_id = auth.uid()))))));
create policy "league_tables_insert_team_members" on storage.objects
  for insert to authenticated
  with check (((bucket_id = 'league-tables'::text) AND (EXISTS ( SELECT 1 FROM team_members tm WHERE (((tm.team_id)::text = (storage.foldername(objects.name))[1]) AND (tm.user_id = auth.uid()))))));
create policy "match_media_insert_team_members" on storage.objects
  for insert to authenticated
  with check (((bucket_id = 'match-media'::text) AND (EXISTS ( SELECT 1 FROM team_members tm WHERE (((tm.team_id)::text = (storage.foldername(objects.name))[1]) AND (tm.user_id = auth.uid()))))));
create policy "league_tables_select_team_members" on storage.objects
  for select to authenticated
  using (((bucket_id = 'league-tables'::text) AND (EXISTS ( SELECT 1 FROM team_members tm WHERE (((tm.team_id)::text = (storage.foldername(objects.name))[1]) AND (tm.user_id = auth.uid()))))));
create policy "match_media_select_all" on storage.objects
  for select to authenticated
  using ((bucket_id = 'match-media'::text));
create policy "league_tables_update_team_members" on storage.objects
  for update to authenticated
  using (((bucket_id = 'league-tables'::text) AND (EXISTS ( SELECT 1 FROM team_members tm WHERE (((tm.team_id)::text = (storage.foldername(objects.name))[1]) AND (tm.user_id = auth.uid()))))))
  with check (((bucket_id = 'league-tables'::text) AND (EXISTS ( SELECT 1 FROM team_members tm WHERE (((tm.team_id)::text = (storage.foldername(objects.name))[1]) AND (tm.user_id = auth.uid()))))));

-- ── functions
CREATE OR REPLACE FUNCTION public.auth_user_team_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select team_id from team_members where user_id = auth.uid()
$function$;

CREATE OR REPLACE FUNCTION public.people_by_ids(ids uuid[])
 RETURNS TABLE(id uuid, display_name text, sports_tracked text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id, person_display_name(p.id), p.sports_tracked
  from profiles p
  where auth.uid() is not null
    and p.id = any(ids)
  limit 500
$function$;

CREATE OR REPLACE FUNCTION public.person_display_name(person uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    (select nullif(trim(p.display_name), '') from profiles p where p.id = person),
    (select nullif(trim(pl.display_name), '') from players pl
      where pl.user_id = person
      order by pl.created_at
      limit 1)
  )
$function$;

CREATE OR REPLACE FUNCTION public.search_people(q text)
 RETURNS TABLE(id uuid, display_name text, sports_tracked text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select * from (
    select p.id, person_display_name(p.id) as display_name, p.sports_tracked
    from profiles p
    where auth.uid() is not null
      and length(trim(q)) >= 2
      and p.id <> auth.uid()
  ) named
  where named.display_name ilike '%' || replace(replace(replace(trim(q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  order by named.display_name
  limit 20
$function$;
