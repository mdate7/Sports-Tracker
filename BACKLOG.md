# Backlog

The running to-do list for The Clubhouse. Tick items off (or delete them) in the same PR that ships them. Put new ideas under the right heading. **Next up** is Mihir's own priority order.

## Next up

- [x] **Garmin import:** Mihir's runs, rides and swims from Garmin Connect into Run / Ride / Swim. A script on his Mac (`tools/garmin_sync.py`) checks every 3 hours and sends new ones to the `garmin-sync` function; it started as a cloud import, but Garmin stopped giving tokens to cloud servers on 4 Dec 2026. Nothing comes in twice, hand-logged ones are matched rather than repeated, deleted ones stay deleted, and imports are hidden from followers unless shared one by one. Now it can run from Google instead (`tools/garmin_google.gs`), so the Mac needn't be awake. Google still gets tokens as of Dec 2026, but Garmin may stop that too; the Mac script stays as the fallback.
- [x] **Garmin for a second person** (*DB step, and `garmin-sync` needs redeploying*): each person runs their own copy of `tools/garmin_google.gs` with their own key, and has their own upload token, so their activities only ever go into their own account. Linked by hand with `supabase/scripts/garmin_link_person.sql`.
- [x] **Gym sessions from Garmin** (*DB step, and `garmin-sync` needs redeploying*): strength, HIIT, Pilates and cardio, with time and heart rate but no exercises (they can be added). Off unless turned on for a person (`supabase/scripts/garmin_include_gym.sql`), so anyone logging sets by hand doesn't get sessions twice.

## Fixes and tidy-ups

- [x] **Security check-up (Dec 2026):** audited every RLS policy, grant and Edge Function against what the app does. Fixed: "Leave team" did nothing (no delete policy), self-assigned owner role, any member could delete players, signed-out visitors had table privileges. Edge Functions only accept browser calls from myclubhouse.org. Full schema in `supabase/schema.sql`. *DB step, and the functions need redeploying.*
- [x] Limit `parse-scorecard` to 5 photos per person per day (`scorecard_reads`; the number is `DAILY_LIMIT` in the function), because each one costs money and anyone can sign up. *DB step, then redeploy the function.*
- [ ] Undeploy `parse-team-chat` and `league-table`: the app no longer calls either.
- [x] **Change history for teams:** who changed what, and when, for results, squads, votes, team sheets, players and members. Open it from the bottom of Results (everything) or a match report (that game). Written by database triggers to `team_change_log`, so nobody can change or clear it from the app. *DB step.* Any member can still edit a team (Mihir's call, Dec 2026); revisit if it's ever abused.

## Football

- [x] Goal replays read "headed in by A after a free kick by B" the right way round, and know a headed or volleyed free kick was put in by someone else. Scrambles too: "bounces around off defenders".
- [x] Goal replays (`goal-anim.js`, `goal-read.js`, *DB step: one new column*): an optional "How was it scored?" under each goal, and a short animation of it on the match report. Read by rules, with no AI.
- [x] Cards on result entry tucked away: only cards given are listed, with "+ Add a yellow or red card" under the goals instead of a row per player.
- [x] Opponent suggestions: teams played before as tap-to-fill chips on New fixture and Edit result (most played first, narrowed as you type; fills last time's competition).
- [x] Edit a played game's opponent, date, home/away and competition from Edit result.
- [x] Backfill from Jack's spreadsheet: official season totals for 23/24–25/26 (`team_season_records`, `player_season_totals`) shown instead of counting games, and his scorers/assists/MOTM/DOTD written into the games the app has.
- [x] DOTD votes for anyone in the team's player list, not just the squad (`fixture_appearances.played = false` rows count for DOTD only), and a − on vote chips to take a mis-tapped vote off.
- [x] Positions for subs: on the team sheet, picked players not on the pitch get GK/DEF/MID/FWD (`team_sheet_selections.sub_role`); subs given GK or DEF who played get clean sheets, and the match report lists the bench under the pitch.
- [x] Awards tab in the team view: MOTM and DOTD won and votes received per player for the season (or all time), how many games had votes counted, and game by game winners. Match reports now show everyone who got votes, not just the winner.
- [x] Joint man of the match: result entry lets you confirm more than one MOTM, and match reports and the Awards tab show every winner.
- [x] Paste a squad from WhatsApp: on the team sheet and Edit result, paste the captain's squad message and the names are matched to players (surname or alias); anything unrecognised is picked by hand or added as a new player, and hand matches are saved as aliases.
- [x] Match extras on the match report, once a result is saved: photos and videos (shrunk photos, videos up to 50 MB, visible to anyone using the app) and the result off the pitch (won/drew/lost against the same opposition, optional score, who was there).
- [x] Team search: "Join a team" lets you find a team by name and join it straight away (invite codes still work).
- [x] DOTD and clean sheets per player: both in the Stats tab's player table and on player pages (tiles and by-season). Clean sheets go to the keeper and back line (by the formation's first number) in games we didn't concede that have a saved line-up, and only to those who played when the result lists the squad.
- [x] Team view v2: club header with badge and season dropdown, Overview / Results / Squad / Stats tabs, read-only match reports (goals in order, MOTM/DOTD, cards, squad) and player pages (last five, partnerships, by season). Club colour and crest are read from `teams.colour` / `teams.badge_url` once those columns exist.
- [x] Club colour and crest on teams (`teams.colour`, `teams.badge_url`), set for GCOBAFC by the migration.
- [x] League table: a link to the division's FA Full-Time page at the top of Stats. Reading the table into the app was tried (`league-table` Edge Function) but Full-Time answers 403 to server requests. If wanted later: Full-Time's official "Table" code snippet (Full-Time Admin → Media → Code Snippets, team admins only) loads in the browser and could be restyled in the app.
- [x] Formations on the team sheet (11-a-side): 4-4-2, 4-3-3, 4-2-3-1, 3-5-2, 5-3-2 on a pitch; tap a position then a player, tap two positions to swap; saved as `team_sheets.formation` and `team_sheet_selections.position_slot`. Past games too: the match report shows the line-up on a pitch, with "+ Add line-up" / Edit opening the team sheet (prefilled from who played).
- [x] Persist an "Abandoned" result tag. Saved in `fixtures.result_tag`; abandoned games show on the results list but are left out of the record, form, runs and player stats, and aren't added to personal records. Needs a `result_tag` column; Won/Drawn/Lost only survive because they're re-derived from the score.
- [x] Team stats: All time view (season rail), home/away records, clean sheets, biggest win and heaviest defeat, record against each opponent (all time).
- [x] Sync from Jack's Google Sheet: "Sync from Jack's sheet" on the Results tab (once `teams.stats_sheet_url` is set) reads his published 26/27 tab, pairs his games with the app's by score and opponent, previews the changes and applies his scorers, assists, MOTM and DOTD, plus the season's MOTM/DOTD vote totals (his "noms" columns, dated to the latest game his sheet covers). Names it can't place are chosen once and saved as aliases. Games he has that the app doesn't are listed, not created (his sheet has no dates). Later: run it nightly once the preview is reliably clean.
- [x] Squad-member feedback (Dec 2026): squad list sorts by apps, goals or assists; player pages show W–D–L, win rate, goals per game and longest scoring run; Stats tab adds clean sheets in a row, games scored in a row, and a per-player "Scoring runs" list; clean sheets are estimated for games without a line-up (players who usually play at the back, from saved line-ups).
- [x] Form tracking: current run ("Won 3 in a row", "Unbeaten in 5", "2 without a win"), most wins in a row and longest unbeaten run, per season or all time.
- [x] Goal-and-assist partnerships (built: `fixture_goals` table, saved on publish, restored on Edit result; top pairs per season and all time on the team view): "who sets up whom" stats (top pairs, per player and per season) on the team view. *DB step: result entry only saves per-player goal and assist totals, so which assist went with which goal is lost. Needs a `fixture_goals` table (fixture, scorer, assister, order) with team-member RLS. Only games entered after that will have the links.*
- [ ] Comms
- [x] League table screenshot: upload one on Stats beside the Full-Time link. It shows when it was uploaded (on the card and stamped on the image) and says to check Full-Time for the latest.

## Golf

- [x] **Round analysis** (`golf-round.js`): a button on a saved round opens every hole with everyone's scores, your putts, who won it and the state of the match, plus most holes won, the lead chart, player by player, putting, greens hit, par saves and how it compares with your usual. Works on past rounds, any format. *No DB step.*
- [x] **Different tees in a match:** anyone else can play off other tees, with their own par and stroke index per hole, picked from the course's tees or typed in ("Tees and pars" on the hole and finish screens, so saved rounds too). Their shots go on their own stroke indexes, and a higher par earns the difference in extra shots (WHS 6.2b). *DB step: three columns on `golf_match_players`.*
- [x] Match play, singles: pick "Singles (1 v 1)" when starting a round, enter the opponent's score each hole; handicap shots (full difference, by SI), live "2 UP" / dormie, result like "Won 3&2" on the finish screen, feed card and detail page (W/H/L per hole). *New table `golf_match_players` + `golf_details.match_*`: DB step.*
- [x] Match play, all formats: four-ball (better ball, 90%), three-ball (two singles at once), foursomes (one ball a side, 50% of combined) and scramble (team stroke play, 25/20/15/10 · 30/20/10 · 35/15 team handicap). WHS allowances by default, editable per match. Foursomes and scramble save the team's score, kept out of your Insights. Fixed: a remembered handicap filled in as you tapped the box, so typing added to it.
- [x] Three-ball: the two opponents' own match is scored too (hole screen, summary and detail page; never in your record). **Split Sixes:** three players, 6 points a hole (4–2–0, ties 3–3–0, 4–1–1, 2–2–2), shots from the lowest handicap at 100%, kept out of the W–H–L record. *DB step: allows `sixes` in `golf_details.match_format`.*
- [x] Match play follow-ups: "Add a match" on the finish screen (for scorecard-photo rounds and saved rounds), with everyone's scores on one scorecard grid; "Edit everyone's scores" / "Remove match"; a match-play record in Insights (W–H–L, win rate, biggest win, most played). Fixed "No appearances recorded in null/1" on a team with no games.
- [x] **Practice sessions:** a new golf session type. Free practice (total balls) or planned (balls per club), plus a name or focus ("Wedges inside 100"), a rating and notes. *New tables: DB step.* Built: type (range / short game / putting / sim), focus, where, clubs with ball counts logged as you go, rating, notes; practice tiles in Insights.
- [x] **Club distances:** add the carry of each measured shot under a club while logging a range or simulator session (`golf_practice_clubs.carries`). Insights shows each club's average, with a screen for its spread and progress between sessions, and says when clubs haven't been tested for three months. *DB step.*
- [ ] **Distance to the pin (GPS):** live yards to the green as you play, from the phone's location. *Trickier: needs green coordinates per hole (from a course data source, or tapped in once on a map and saved per course), the screen kept on, and battery care. Works in a web app over HTTPS.* Builds on course search.

## Gym

- [x] **Units on the calendar:** runs, rides and long swims end in K, short swims in m, and time-only ones in min. Golf shows the score against par, with the holes when it wasn't 18 ("+8 (9)"); a ball marks practice balls.
- [x] **Reuse a core or stretch routine in a session:** timed ones you've saved are listed (from the exercise picker, or Core or stretch on Session so far) with their times, rest and rounds. Pick one or more and they wait under Still to do, to run on the timer, change or mark as done. No new table: the list comes from saved sessions. Later, if the list gets messy: naming and removing routines (needs a small table).
- [x] **Core and stretch on the timer:** pick the exercises in order, a time each (or a different one for each), the rest between and the rounds, then run it on the workout timer or save it without. Next time starts from your last routine. "Just minutes" is still there.
- [x] **Discard an unfinished session:** on the Resume card (gym and golf practice, as golf rounds already had) and at the bottom of Session so far.
- [x] **Quick core and stretch** (`gym-quick.js`): minutes and, optionally, what you did, on one screen. Log one on its own or add it to a gym session. Shown as a slim card that leads with the minutes. Counts towards sessions and streaks, never as sets; Insights has a Core & stretch tile, and a stretch is "Flex" on the calendar.
- [x] **My exercises** (`gym-exercises.js`, table `gym_exercises`): a list of your exercises to choose from, filtered by body area, with last time's numbers. It starts from everything you've logged; Edit list takes ones off and New exercise adds one.
- [x] **Steady weight buttons:** weight, reps and rounds each have their own plus/minus, and weight always moves by the same amount (1, 2.5 or 5 kg, remembered for each exercise).
- [x] **Session so far:** a bar at the top while logging says how much is done and opens a list split into Done and Still to do. Only what's done is saved; Mark all as done covers writing up a session afterwards.
- [x] **Intervals easy to find again:** the button for intervals, AMRAP and stopwatch says "Intervals / timer" (it was just "Timer"), and is back on the session overview beside Add exercise.
- [x] **One exercise per screen** (`gym-entry.js`): logging works like golf holes. Pick an exercise from your usual ones, tap Log set. Last time's numbers are filled in, and one pair of plus/minus buttons changes whichever number you tap. The session so far is listed above your usual exercises, and one overview screen replaces the sets list and the review step. Repeating a session gives you last time's sets to log one by one, or save as they are.
- [x] **Body area on the calendar:** a gym day shows what it was mostly about (Chest, Back, Delts, Arms, Legs, Core, Push, Pull, Upper, Full) instead of the number of sets, or a dumbbell when no area is recorded.
- [x] Smarter new sets: typing an exercise fills in its usual muscle group and the weight from your most recent set of it (this session first, else your last session), shows "Last: 60kg × 8 · 12 Nov" under the name, and puts last time's numbers in empty boxes as placeholders.
- [x] **Intervals as one block, not loose sets:** a workout-timer run (Intervals or AMRAP) saves as one block (`gym_sets.block_id` + kind, work, rest, rounds) and shows as one card on the timer's result, the review step and the session page. Rounds can be reps-based: type the list as "Burpees 10, Squats 15". AMRAPs can list the exercises in a round too. Sessions saved before this keep their separate time sets.
- [x] **Timer blocks counted and shown as one thing:** each row counts as one set (a row logged "× 3 rounds" is still 1) and a timer block is never counted as sets or exercises (feed card, session page, review, resume card, friends' feed, Insights, Year in Sport). The block card shows its total time and drops the per-row value when every row is the same; no-rest intervals read "60s each". On the logging screen a timer run is one card with a short row per exercise instead of a "Set N" card each.

## New sports

- [x] **Run, Ride and Swim:** three sports sharing `cardio.js` and one `cardio_details` table. Distance and time with live pace (min/km, km/h or /100m), name, type, climb, heart rate, rating; feed cards, calendar, detail page, edit, friends' feed, Insights sections, Year in sport cards. New accents and validated chart colours. *DB step.*
- [x] **Squash:** a new sport everywhere: onboarding and Me sport chips, filter chip, Log sheet, its own form (games won/lost, optional points per game that work out the score, opponent and venue suggested from past matches, rating), feed card (score, WIN/LOSS, game chips), detail page, edit, Insights section (record, win rate, games, form, most played), Year in sport card, friends' feed. New `--squash` accent and validated `--chart-squash`. *New `squash_details` table with owner + follower policies: DB step.*

## Social

- [ ] Sport grouping

## Stats and insights

- [x] Positions on the player page: games in each position (from saved line-ups, subs by their sub position) for the season, and "Usually plays …" under the name.
- [x] "Year in sport" (`year-in-sport.js`): a banner at the top of Insights opens Wrapped-style full-screen cards for the year — activities and sports, days active and longest weekly streak, busiest month with a 12-month chart, sport mix, a card per sport (football W–D–L/goals/assists/best game; golf rounds/best round/birdies/Stableford/match record/practice balls; gym sessions/tonnes lifted/favourite exercise; cricket runs/wickets/top score), top-rated moment, and a shareable summary. In January it shows last year.
- [x] Personalise Insights: "Customise this page" at the bottom of Insights opens a panel to show/hide and reorder the blocks (Year in sport banner, summary tiles, activity chart, each sport), saved per device; "Reset to default". *Following you across devices would need a `profiles` column (DB step), not done.*

## Goals and training plans

Mockups: https://claude.ai/artifact/JCiZxHK3se2eL2xtWBCTQS. First use is a mixed doubles Hyrox on 15 April 2027, but nothing in the design is only for Hyrox.

- [x] New tabs and the profile button (Dec 2026).
- [x] Goals of three kinds: an event on a date, a number to reach, and habits (today's monthly and yearly goals).
- [x] Training plans (`plans.js`, *DB step: three new tables*): build one or start from a template (Hyrox or 10 km run); a flexible week of sessions, some optional; logged and Garmin activities tick sessions off, with undo; ask what to do with unfinished ones at the end of the week. One plan at first, but the tables should allow several.
- [x] Exercises in a planned gym session, with weights that build up from a starting weight, or one found in the first session (`plan-weights.js`, *DB step: one new column*). They go up only when every set is finished, and ease off before the event.
- [x] Check-ins (`plan-checkins.js`, *DB step: one new column and one table*): something repeated every few weeks, such as a 1 km run, with a reminder in its week, logged runs of that distance offered as the result, and a Progress screen.
- [x] Monthly and yearly goals say which month and year they're for.
- [x] Setting and changing the start date (`plan-start.js`, *DB step: one new function*): any week when making a plan, and later from Whole plan. The event stays put, so weeks come off or go on the front.
- [ ] Pause a plan (for a holiday or an injury). For now, skip the sessions at the end of the week.
- [x] What an event involves (`plan-event.js`, *DB step: one new column*): a Hyrox's stations, weights and estimated times by division, with your own times over the top; for a run, the pace a target takes and what your recent runs suggest. *Pro doubles and relay aren't in it yet.*
- [x] Where each Hyrox time puts you (`plan-event.js`): top 1%, 10%, 25%, average or slower for every station, running and moving between, and one tap to set a station to one of them. *No DB step. Below average is an estimate, as the source only publishes the faster half.*
- [x] Sharing a plan (`plan-share.js`, *DB step: one new table and a function*): a link anyone can look through, signing up to use it. They get their own copy, fitted to their date and starting weights; results are never shared.

## Profile

- [x] **Favourite sports (up to four):** the feed and calendar show only your favourites as filters, in the order you picked them, with the rest behind "More". They lead the Log panel too. Anyone with more than four from before gets their four most-logged until they choose. Uses the existing `profiles.sports_tracked`, so no DB step.
- [x] Stats tab: tap a column heading in the Players or Opponents table to sort by it (tap again to flip).
- [x] "Use The Clubhouse for" on Me: Me and my teams / Just me (no Teams tab) / Just my teams (no Feed, Insights or Log), saved on the profile (`profiles.app_mode`).
- [x] "Just my teams" gets its own layout: the bottom bar becomes the team's sections (Home, Results, Squad, Stats, Me) in the club colour, the header loses its tab row and "← Teams" link, Awards sits under Stats, and tapping the club name switches team (or joins/creates one).
- [ ] Sport-specific user attributes
- [x] ~~Delete or cancel matches waiting to be logged on your profile~~: the "waiting to be logged" prompts are gone. Team games reach personal records only from the team side (result entry → "Add this to my personal record").

## Integrations

- [ ] **More from Garmin:** steps and distance walked on golf rounds, heart rate and calories on gym sessions, training load or body battery in Insights. The Personal API has activities and daily health data, but not golf scorecards (business tier only). Offering Garmin to teammates in general needs the business tier.

## General

- [x] Install instructions: "Add to your home screen" steps on the Me tab (for the phone you're on, others folded away; one-tap Install where Chrome allows), and a one-time tip on the feed.
- [x] Smoother navigation: phone back gesture walks back through screens (with scroll position), Teams tab opens your team directly, the team view draws instantly from the last copy, Me → "Open the app on" (where I left off / my feed / my team), and team sheets and result entry survive the app being closed (restored at the same step).
- [x] Field validation (`validate.js`): impossible values are pointed out under the field instead of saved — future dates, ratings outside 1–10, 12 wickets, 4.7 overs, par 9, SI 25, more putts than shots, holes outside 1–18, bad handicaps, negative or silly gym numbers. Golf warns before saving a round with unscored holes. An empty golf/gym rating now saves as no rating rather than 0.
- [ ] Entering data on behalf of others
- [ ] Voice notes
- [ ] Scheduling

## Done recently

- [x] **Send a plan to someone in the app** (`share-people.js`, *DB step: `shared_sends`*): pick someone you follow from Share this plan and it's waiting at the top of their feed and Goals, and on Me. They can look, use it or clear it. No link involved, so it works the same on iPhone. *No phone notification: they see it next time they open the app.*

- [x] **Shared links, for anything** (`share.js`, *DB step: `shared_plans` becomes `shared_items`*): sharing by link no longer belongs to plans, so other things can use it later. "Open a shared link" on Goals, Me and the sign-in screen takes a pasted link, because iPhones never open one in the installed app. In a browser, a shared link offers to copy itself for the app. Links already sent still work.

- [x] **Icons on the calendar:** each day shows what you did as an icon with its number underneath (two on one day show as icons side by side, more as "+1"). Gym has its own icons for weights, HIIT, classes, cardio, core and stretch, and golf practice has a ball on a tee. The feed cards use the same set (`ACTIVITY_ICONS` in `sports.js`). Timed gym sessions, core and stretch show minutes. The season view keeps its coloured squares.

- [x] **New tabs:** Feed, Goals, Log, Stats, Teams. Goals has its own tab, Insights is now called Stats, and Me opens from the profile button at the top of every main screen ("Just me" and "Just my teams" keep a Me tab). First step of training plans. *No DB step.*

- [x] Calendar view: a Calendar button beside the feed's title (direction D of the Dec 2026 calendar mock-ups; the first version had four rows of controls, now one). The sport filters plus your team, where the colours become win/draw/loss. A team game you logged shows once; days show the result itself; tap a day for its cards, or the month's name for the whole season (Aug–Jul). *Not done: opening it from the team page, and the season lanes idea (direction B) for Insights.*

- [x] Feed cards redesign (direction A of the Dec 2026 feed mock-ups): the whole card opens the detail page (Edit/Delete live there), a sport icon tile, friendly dates (Today, Yesterday, Sat 5 Dec), and each sport leads with its real result: football score + W/D/L with goal/assist chips, golf vs par + shots with a hole-by-hole strip, practice balls, gym sets or time with muscle-group chips, cricket runs. Direction B (month summaries, weekly rows, photo cards) kept for later.

- [x] Cancel a golf round in progress: "Cancel round" under the hole buttons ("Discard changes" when editing a saved round), and Discard on the feed's Resume card. Also fixed the hole screen's Back button dropping the current hole's entries.

- [x] **Goals** (`goals.js`): how many activities to do each month and year, overall and by type, with gym sessions and core & stretch counted separately. A card on Insights shows progress and whether you're on pace. *New table `activity_goals`: DB step.*
- [x] Date filters on Insights: This month, 3 months, Season (Aug–Jul), This year, All time, Custom; saved per device. The overview shows activities vs the period before, active weeks and a weekly (up to 16 weeks) or monthly chart; streaks stay all time.
- [x] `players.aliases` recorded as a migration (it was added in the SQL Editor in Oct 2026 and is in use).
- [x] Golf course search: "Find your course" on the round setup searches GolfCourseAPI (via the `golf-courses` Edge Function, answers cached in `golf_api_cache`), then a tee choice fills par, SI and yards per hole. Rounds save the tee, its yards, rating and slope (`golf_details`) and each hole's yards (`golf_holes.yardage`); the hole screen shows the yardage and the round's details show the tees. Typing a course in still works.

- [x] Squad picker (team sheet and "Who played?" on results): the 15 players with the most appearances in the last year are shown first, plus anyone already picked. Everyone else is under "Other squad players (N)" with a search, and picking one moves them up. "+ New player" is a separate step, and it checks the name against the squad first, so typing an existing player's name picks them instead of creating a duplicate.
- [x] Gym workout timer (⏱ Timer on the sets screen), alongside the rest bar: **Intervals** (work/rest seconds × rounds, optional exercise list where a round is once through the list), **AMRAP** (countdown with a big tap-for-+1-round button) and **Stopwatch** (holds). 5s get-ready, beeps and buzzes on every switch, pause, survives locking the phone. When it ends the work is added as time sets (total time + rounds, e.g. Plank 3:00 · 4 rounds), editable before saving. Time sets now have a Rounds field too.
- [x] Scorecard photo loading screen: your photo, a spinner, what it's reading and a seconds counter, plus "Keep using the app". The read carries on in the background and waits at the top of your feed ("Scorecard ready to review" → Review / Dismiss). A failed read says so on the setup screen instead of a pop-up; if the app was closed mid-read the card says so with Try again.
- [x] Gym rest timer (one-tap 1:00/1:30/2:00/3:00, +15s, beep and vibrate, survives switching apps) and a review step before saving (title, totals incl. kg lifted, sets grouped by exercise, warnings for unfinished sets, back to sets).
- [x] Logging and feed: + is a bigger labelled "Log" button that opens a panel over the feed (sports, tracked ones first, plus team games waiting to be logged) instead of a picker at the bottom of the page; your feed is grouped by month with "Show older".
- [x] Likes, shown as 🍺 beers: beer button on Following cards with a count (tap again to take it back); your own cards show who sent one ("Harry, Priya and 1 other"). `likes` table: you can send a beer only for activities you can see and not your own.
- [x] Golf handicap & Stableford: playing handicap per round (pre-filled from the last round or the scorecard; "+2" for plus handicaps), stroke index per hole read from the photo and saved per course, Stableford points live per hole, per nine and per round, stored with the round, on the detail page and in Insights (18-hole average and best).
- [x] Bigger & clearer mode, labelled "OAP" (Me → Appearance: Off / On / Match phone, default Match phone): larger type, spacing and tap targets, stronger contrast, sentence-case labels; feed cards cut to what/when/result with Open → detail page; Insights one stat per row with charts folded. Detail page now has Edit and Delete for every sport. Stat rows wrap (football cards used to run off the edge).
- [x] Display names required: asked at onboarding, and once for existing accounts without one (pre-filled from their team-sheet name); can't be blanked on the Me screen. Until set, search falls back to the team-sheet name. One-off backfill: `supabase/scripts/2026-10-18_backfill_display_names.sql`.
- [x] Football rating: 1–10 rating chips on the personal football form (log and edit), so games added from a team result or the backfill can be rated afterwards. Fixed team results skipping your personal record when a followed teammate already had one for that fixture. Football saves now roll back a half-failed save like golf/gym.
- [x] Insights tab: this month vs last, weekly streak and best streak, activities this year; last-12-weeks chart by sport; football record/goals/form/avg rating; golf average, last-5 trend, best round, score-vs-par chart, birdies; gym sessions/sets, distance and cardio time, most-trained muscle groups, heaviest-set progress for the most-logged lift. Every chart has a tooltip and a table view.
- [x] Social feed with open following: You / Following switch on the feed (respects the sport filter), read-only cards for people you follow, People screen (search by name, teammate suggestions, following/followers lists), counts on the Me screen. `follows` table plus follower read-only RLS; name search via `search_people()` / `people_by_ids()` so `profiles` stays private.
- [x] Gym: optional session names ("Push day"); unnamed sessions are titled by muscle groups. Repeat list shows the latest of each named session.
- [x] Gym: repeat a recent session (from the setup screen or a session's detail page) and edit it; sets measured by reps or by time/distance, mixed freely in one session (covers "mixed sessions"); Cardio session type; + Add set copies the set above.
- [x] Team view redesign: next match pinned with team sheet/result buttons, season chips (Aug–Jul), season summary with W–D–L, goals, GD and a last-5 form strip, tappable results list, per-season player table (apps, goals, assists, MOTM). Members tucked into a collapsible section. (Built without access to the Claude Design files.)
- [x] Goal-by-goal result entry: Goal 1 → scorer / assist dropdowns from the squad, with own goals and "not sure"; cards as one compact line per player.
- [x] Golf scorecard review: front 9 / back 9 with Out/In subtotals and live totals, traditional score marks (circle birdie, double circle eagle, square bogey, filled square double+), missing holes marked and jumped to. Strip colours: par is now neutral so birdies stand out. (Answers the birdie/eagle question: shapes rather than more accent colours.)
- [x] Robustness fixes: one bad row no longer breaks the feed; user-typed text is escaped everywhere it's rendered (`escapeHtml()` in auth.js); half-failed golf/gym saves are rolled back with a message instead of leaving orphaned rows; dead duplicate `renderHoleStep()` removed.
- [x] Light mode: Dark / Light / Match phone setting on the Me screen, saved per device. Dark stays the default.
- [x] Football results entry: score, venue and kit; squad; goals, assists and cards; MOTM/DOTD vote tally; optional add to your personal record.
- [x] Ad-hoc (non-member) players on the team sheet and in result entry.
- [x] WhatsApp backfill of GCOBAFC history, Sep 2023 to Apr 2026 (done as a one-off).
- [x] Golf scorecard photo upload, using the `parse-scorecard` Edge Function and a review screen.
- [x] Fix for gym rows without details breaking the feed.

## Decided against (for now)

- Match rating on the golf and gym wizards. Football already captures one.
